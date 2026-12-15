/*
 * [INPUT]: 接收本地 ZIP 更新请求或 WebView2 在线检查/下载 GitHub Releases 消息。
 * [OUTPUT]: 优先通过免 API 限流通道（OnlineUpdateFeed）探测版本并规划最优更新路径；支持 Range 断点续传、空间与写权限预检、RSA-2048 验签后交给更新器。
 * [POS]: 桌面端本地与在线自动更新入口，与 OnlineUpdateFeed.cs 协同工作，严格保护用户 Data/ 与 models/ 目录。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal sealed partial class WorkspaceWindow
{
    private const string DefaultReleaseApiUrl = "https://api.github.com/repos/yamccle/DoNote/releases/latest";
    private const string AllowedDownloadPrefix = "https://github.com/yamccle/DoNote/releases/download/";
    private const int MetadataMaxConcurrency = 4;
    private const int MetadataMaxAttempts = 4;
    private const int DownloadMaxAttempts = 5;
    private static readonly TimeSpan MetadataRequestTimeout = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan DownloadStallTimeout = TimeSpan.FromSeconds(45);

    private bool updateChecking;
    private CancellationTokenSource onlineUpdateCancel;
    private string offeredUpdateId, downloadingUpdateId;
    private List<OnlineUpdateStep> offeredUpdate;
    private TaskCompletionSource<string> workspaceReadyForUpdate;

    private string ReadInstalledVersion(string installDirectory)
    {
        var manifestPath = Path.Combine(installDirectory, "release-manifest.json");
        if (!File.Exists(manifestPath)) return "26.1105.0001";
        try
        {
            var manifest = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 }
                .Deserialize<ReleaseManifest>(File.ReadAllText(manifestPath));
            return manifest != null && !string.IsNullOrWhiteSpace(manifest.version) ? manifest.version : "26.1105.0001";
        }
        catch { return "26.1105.0001"; }
    }

    private static void EnsureInstallDirectoryWritable(string installDirectory)
    {
        var probe = Path.Combine(installDirectory, ".donote-write-probe-" + Guid.NewGuid().ToString("N"));
        try
        {
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
        }
        catch (UnauthorizedAccessException)
        {
            throw new IOException("安装目录没有写入权限：" + installDirectory + "。请右键以管理员身份运行 DoNote，或下载安装器覆盖安装（自动保留资料）。");
        }
        catch (IOException ex)
        {
            throw new IOException("无法写入安装目录（" + installDirectory + "）：" + ex.Message, ex);
        }
        finally
        {
            try { if (File.Exists(probe)) File.Delete(probe); } catch { }
        }
    }

    private static string CreateDownloadRootWithSpaceCheck(string installDirectory, long requiredBytes)
    {
        long needed = Math.Max(requiredBytes * 2L + 256L * 1024L * 1024L, 128L * 1024L * 1024L);
        var candidates = new List<string>();
        var tempRoot = Path.GetTempPath();
        if (!string.IsNullOrWhiteSpace(tempRoot)) candidates.Add(tempRoot);
        var installParent = Path.GetDirectoryName(installDirectory);
        if (!string.IsNullOrWhiteSpace(installParent)) candidates.Add(installParent);
        var localApp = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DoNote");
        if (!string.IsNullOrWhiteSpace(localApp)) candidates.Add(localApp);

        string bestFallback = null;
        long bestAvailable = -1;
        foreach (var baseDir in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                var rootPath = Path.GetPathRoot(Path.GetFullPath(baseDir));
                if (string.IsNullOrEmpty(rootPath)) continue;
                var drive = new DriveInfo(rootPath);
                if (!drive.IsReady) continue;
                long avail = drive.AvailableFreeSpace;
                if (avail > bestAvailable)
                {
                    bestAvailable = avail;
                    bestFallback = baseDir;
                }
                if (avail >= needed)
                {
                    var dir = Path.Combine(baseDir, "DoNote-Update-" + Guid.NewGuid().ToString("N"));
                    Directory.CreateDirectory(dir);
                    return dir;
                }
            }
            catch { }
        }
        if (bestFallback != null && bestAvailable >= 0)
        {
            throw new IOException("磁盘剩余空间不足，无法下载并解压更新包。需要约 " +
                Math.Ceiling(needed / 1048576.0) + " MB，当前可用仅 " +
                Math.Floor(bestAvailable / 1048576.0) + " MB。请清理磁盘空间后重试。");
        }
        var fallback = Path.Combine(Path.GetTempPath(), "DoNote-Update-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(fallback);
        return fallback;
    }

    private void LaunchUpdaterAndExit(string package, string installDirectory, bool chain = false)
    {
        var helper = Path.Combine(installDirectory, "DoNoteUpdater.exe");
        if (!File.Exists(helper)) throw new FileNotFoundException("当前版本没有更新助手，请先覆盖安装支持更新的版本。");
        var temporary = chain ? Path.GetDirectoryName(package) : Path.Combine(Path.GetTempPath(), "DoNote-Update-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temporary);
        var copiedHelper = Path.Combine(temporary, "DoNoteUpdater.exe");
        File.Copy(helper, copiedHelper, true);
        Process.Start(new ProcessStartInfo(copiedHelper)
        {
            Arguments = Quote(package) + " " + Quote(installDirectory) + " " + Quote(dataRoot) + " " + Process.GetCurrentProcess().Id + (chain ? " --chain" : ""),
            UseShellExecute = false,
            WorkingDirectory = temporary
        });
        CloseWithoutExitPrompt();
    }

    private async void BeginLocalUpdate()
    {
        if (updateChecking || onlineUpdateCancel != null) return;
        updateChecking = true;
        try
        {
            string package;
            using (var picker = new OpenFileDialog { Title = "选择 DoNote 更新包", Filter = "DoNote 更新包 (*.zip)|*.zip", CheckFileExists = true })
            {
                if (picker.ShowDialog(this) != DialogResult.OK) return;
                package = picker.FileName;
            }
            var installDirectory = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            EnsureInstallDirectoryWritable(installDirectory);
            var preflight = await Task.Run(() =>
            {
                var manifest = UpdatePackage.Read(package, false);
                return Tuple.Create(manifest, UpdatePackage.CheckVersion(manifest, installDirectory));
            });
            if (IsDisposed || Disposing) return;
            var incoming = preflight.Item1;
            var current = preflight.Item2;
            var patch = !String.IsNullOrWhiteSpace(incoming.baseVersion);
            string message = "当前版本：" + current + "\n目标版本：" + incoming.version
                + "\n更新方式：" + (patch ? "增量补丁（仅变化文件）" : "完整包")
                + "\n\n更新助手将先备份被替换的程序文件，安装失败会自动恢复。请先保存正在编辑的内容。现在开始吗？";
            if (MessageBox.Show(this, message, "安装 DoNote 更新", MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
            LaunchUpdaterAndExit(package, installDirectory);
        }
        catch (Exception error)
        {
            DesktopDiagnostics.WriteCrashLog("BeginLocalUpdate", error);
            if (!IsDisposed && !Disposing)
                MessageBox.Show(this, error.Message, "无法安装更新", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally { updateChecking = false; }
    }

    private void StopOnlineUpdateDownload()
    {
        var cts = onlineUpdateCancel;
        onlineUpdateCancel = null;
        if (cts != null)
        {
            try { cts.Cancel(); } catch { }
        }
    }

    private static HttpClient CreateUpdateHttpClient(TimeSpan timeout)
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        if (ServicePointManager.DefaultConnectionLimit < 8) ServicePointManager.DefaultConnectionLimit = 8;
        var handler = new HttpClientHandler { AllowAutoRedirect = true };
        var client = new HttpClient(handler) { Timeout = timeout };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("DoNote-Desktop-Updater/1.0");
        client.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        return client;
    }

    private static async Task<string> GetStringWithRetryAsync(HttpClient client, string url, CancellationToken outerToken, int maxAttempts = MetadataMaxAttempts)
    {
        Exception lastError = null;
        for (int attempt = 1; attempt <= maxAttempts; attempt++)
        {
            outerToken.ThrowIfCancellationRequested();
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(outerToken))
            {
                linked.CancelAfter(MetadataRequestTimeout);
                try
                {
                    using (var response = await client.GetAsync(url, HttpCompletionOption.ResponseContentRead, linked.Token))
                    {
                        int code = (int)response.StatusCode;
                        if (code == 404 || code == 403 || code == 429)
                            throw new HttpRequestException("HTTP " + code + " " + response.ReasonPhrase);
                        response.EnsureSuccessStatusCode();
                        return await response.Content.ReadAsStringAsync();
                    }
                }
                catch (OperationCanceledException ex)
                {
                    if (outerToken.IsCancellationRequested) throw;
                    lastError = new TimeoutException("请求超时（超过 " + (int)MetadataRequestTimeout.TotalSeconds + " 秒）", ex);
                }
                catch (HttpRequestException ex)
                {
                    if (ex.Message.StartsWith("HTTP 404", StringComparison.Ordinal)
                        || ex.Message.StartsWith("HTTP 403", StringComparison.Ordinal)
                        || ex.Message.StartsWith("HTTP 429", StringComparison.Ordinal))
                        throw;
                    lastError = ex;
                }
                catch (IOException ex)
                {
                    lastError = ex;
                }
            }
            if (attempt < maxAttempts)
                await Task.Delay(attempt == 1 ? 600 : (attempt == 2 ? 1500 : 3000), outerToken);
        }
        throw new IOException("网络不稳定，读取更新元数据失败：" + (lastError != null ? lastError.Message : "未知网络错误"), lastError);
    }

    private static bool IsAllowedUpdateUrl(string url)
    {
        if (string.IsNullOrWhiteSpace(url)) return false;
        string customFeed = Environment.GetEnvironmentVariable("DONOTE_UPDATE_FEED_URL");
        if (!string.IsNullOrWhiteSpace(customFeed))
        {
            Uri feedUri, targetUri;
            if (Uri.TryCreate(customFeed, UriKind.Absolute, out feedUri) && Uri.TryCreate(url, UriKind.Absolute, out targetUri)
                && string.Equals(feedUri.Host, targetUri.Host, StringComparison.OrdinalIgnoreCase) && feedUri.Port == targetUri.Port)
                return true;
        }
        return url.StartsWith(AllowedDownloadPrefix, StringComparison.OrdinalIgnoreCase);
    }

    private async Task<bool> HandleOnlineUpdateMessage(CoreWebView2 web, string requestJson)
    {
        if (requestJson.Length > 32768 || requestJson.IndexOf("\"online-update\"", StringComparison.Ordinal) < 0) return false;
        Dictionary<string, object> request;
        try { request = new JavaScriptSerializer { MaxJsonLength = 32768, RecursionLimit = 6 }.Deserialize<Dictionary<string, object>>(requestJson); }
        catch { return false; }
        if (GetUpdateString(request, "type") != "online-update") return false;
        var action = GetUpdateString(request, "action");
        var id = GetUpdateString(request, "id");
        var installDirectory = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
        if (action == "check")
        {
            var silent = id.StartsWith("silent-", StringComparison.Ordinal);
            if (!silent) { offeredUpdateId = id; offeredUpdate = null; }
            try { await OfferOnlineUpdate(web, id, installDirectory, silent); }
            catch (Exception error)
            {
                DesktopDiagnostics.AppendAuditLog("update.log", "CHECK_ERROR id=" + id + " error=" + error.Message);
                PostWorkspaceMessage(web, new { type = "online-update-result", id, error = "检查更新失败：" + error.Message });
            }
        }
        else if (action == "download")
        {
            if (updateChecking || onlineUpdateCancel != null)
                PostWorkspaceMessage(web, new { type = "online-update-result", id, error = "已有更新任务正在进行。" });
            else if (GetUpdateString(request, "planId") != offeredUpdateId || offeredUpdate == null)
                PostWorkspaceMessage(web, new { type = "online-update-result", id, error = "更新方案已失效，请重新检查。" });
            else await DownloadAndInstallOnlineUpdate(web, id, installDirectory, offeredUpdate);
        }
        else if (action == "cancel" && id == downloadingUpdateId && onlineUpdateCancel != null)
            onlineUpdateCancel.Cancel();
        else if (action == "ready" && id == downloadingUpdateId && workspaceReadyForUpdate != null)
            workspaceReadyForUpdate.TrySetResult(GetUpdateString(request, "error"));
        return true;
    }

    private async Task OfferOnlineUpdate(CoreWebView2 web, string id, string installDirectory, bool silent)
    {
        var currentText = ReadInstalledVersion(installDirectory);
        var current = Version.Parse(currentText);
        var feedUrl = Environment.GetEnvironmentVariable("DONOTE_UPDATE_FEED_URL");
        var official = String.IsNullOrWhiteSpace(feedUrl) || String.Equals(feedUrl, DefaultReleaseApiUrl, StringComparison.OrdinalIgnoreCase);
        var serializer = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        using (var client = CreateUpdateHttpClient(Timeout.InfiniteTimeSpan))
        {
            if (official)
            {
                await OfferOfficialOnlineUpdateAsync(web, id, currentText, current, silent, client, serializer);
                return;
            }
            var payload = await GetStringWithRetryAsync(client, feedUrl, CancellationToken.None, 3);
            var releases = payload.TrimStart().StartsWith("[", StringComparison.Ordinal)
                ? new List<GitHubUpdateRelease>(serializer.Deserialize<GitHubUpdateRelease[]>(payload))
                : new List<GitHubUpdateRelease> { serializer.Deserialize<GitHubUpdateRelease>(payload) };
            var latest = releases.Where(release => release != null && release.ReadVersion() != null)
                .OrderByDescending(release => release.ReadVersion()).FirstOrDefault();
            if (latest == null) throw new InvalidDataException("发行版缺少有效的版本号。");
            var target = latest.ReadVersion();
            if (target <= current || silent)
            {
                PostWorkspaceMessage(web, new
                {
                    type = "online-update-result", id, hasUpdate = target > current, currentVersion = currentText,
                    remoteVersion = latest.VersionText(), tag = latest.tag_name
                });
                return;
            }
            await BuildAndPostUpdateOfferAsync(web, id, currentText, current, latest, releases,
                new Dictionary<GitHubUpdateRelease, Dictionary<string, string>>(), client);
        }
    }

    private async Task OfferOfficialOnlineUpdateAsync(CoreWebView2 web, string id, string currentText, Version current,
        bool silent, HttpClient client, JavaScriptSerializer serializer)
    {
        var releases = new List<GitHubUpdateRelease>();
        var checksums = new Dictionary<GitHubUpdateRelease, Dictionary<string, string>>();
        GitHubUpdateRelease latest = null;
        string latestBaseVersion = "";

        // 1. 优先使用免 api.github.com 限流通道（HEAD /releases/latest + raw + atom -> CDN 签名清单），彻底避免共享出口 IP 触发 403 rate limit
        var latestTag = await ResolveLatestTagWithoutApiAsync(client, CancellationToken.None);
        if (!string.IsNullOrEmpty(latestTag))
        {
            try
            {
                var verifiedLatest = await FetchVerifiedCdnReleaseAsync(client, latestTag, !silent, CancellationToken.None);
                if (verifiedLatest != null)
                {
                    latest = verifiedLatest.Item1;
                    checksums[latest] = verifiedLatest.Item2;
                    latestBaseVersion = verifiedLatest.Item3;
                    releases.Add(latest);
                }
            }
            catch (InvalidDataException) { throw; }
            catch (Exception ex)
            {
                DesktopDiagnostics.AppendAuditLog("update.log", "CDN_LATEST_FALLBACK tag=" + latestTag + " err=" + ex.Message);
            }
        }

        // 2. 仅当免限流通道未取到结果时，才退回 api.github.com（不重复重试 403/429）
        if (latest == null)
        {
            try
            {
                var payload = await GetStringWithRetryAsync(client, DefaultReleaseApiUrl, CancellationToken.None, 2);
                var parsed = serializer.Deserialize<GitHubUpdateRelease>(payload);
                if (parsed != null && parsed.ReadVersion() != null)
                {
                    latest = parsed;
                    releases.Add(latest);
                }
            }
            catch (HttpRequestException ex)
            {
                if (ex.Message.StartsWith("HTTP 403", StringComparison.Ordinal) || ex.Message.StartsWith("HTTP 429", StringComparison.Ordinal))
                    throw new IOException("GitHub 接口访问受限（" + ex.Message + "），请检查当前网络/代理连通性后重试，或点击左侧「选择本地 ZIP」手动更新。", ex);
                throw;
            }
        }

        if (latest == null || latest.ReadVersion() == null)
            throw new InvalidDataException("发行版缺少有效的版本号。");

        var target = latest.ReadVersion();
        if (target <= current || silent)
        {
            PostWorkspaceMessage(web, new
            {
                type = "online-update-result", id, hasUpdate = target > current, currentVersion = currentText,
                remoteVersion = latest.VersionText(), tag = latest.tag_name
            });
            return;
        }

        // 3. 若最新版本恰好与本机仅差 1 跳（baseVersion == current），零 API 调用即可直达升级
        Version latestBase;
        bool singleHopReady = Version.TryParse(latestBaseVersion, out latestBase)
            && latestBase == current
            && OnlineUpdatePlan.Find(current, target, releases, asset => IsAllowedUpdateUrl(asset.browser_download_url)) != null;

        if (!singleHopReady)
        {
            bool apiLoaded = false;
            try
            {
                for (int page = 1; ; page++)
                {
                    var listUrl = "https://api.github.com/repos/" + RepoSlug + "/releases?per_page=100&page=" + page;
                    var batch = serializer.Deserialize<GitHubUpdateRelease[]>(await GetStringWithRetryAsync(client, listUrl, CancellationToken.None, 1));
                    if (batch == null) break;
                    foreach (var rel in batch)
                    {
                        if (rel != null && !string.Equals(rel.tag_name, latest.tag_name, StringComparison.OrdinalIgnoreCase))
                            releases.Add(rel);
                    }
                    apiLoaded = true;
                    if (batch.Length < 100) break;
                }
            }
            catch (Exception ex)
            {
                DesktopDiagnostics.AppendAuditLog("update.log", "API_LIST_FALLBACK err=" + ex.Message);
            }

            if (!apiLoaded)
            {
                await DiscoverReleasesFromCdnAsync(client, latest.tag_name, current, releases, checksums, CancellationToken.None);
            }
        }

        if (string.IsNullOrWhiteSpace(latest.body) && !string.IsNullOrWhiteSpace(latest.tag_name))
        {
            latest.body = await FetchReleaseNotesSummaryAsync(client, latest.tag_name, CancellationToken.None);
        }

        await BuildAndPostUpdateOfferAsync(web, id, currentText, current, latest, releases, checksums, client);
    }

    private async Task BuildAndPostUpdateOfferAsync(CoreWebView2 web, string id, string currentText, Version current,
        GitHubUpdateRelease latest, List<GitHubUpdateRelease> releases,
        Dictionary<GitHubUpdateRelease, Dictionary<string, string>> checksums, HttpClient client)
    {
        var target = latest.ReadVersion();
        var rejected = new HashSet<GitHubUpdateAsset>();
        List<OnlineUpdateStep> plan;
        while (true)
        {
            plan = OnlineUpdatePlan.Find(current, target, releases,
                asset => IsAllowedUpdateUrl(asset.browser_download_url) && !rejected.Contains(asset));
            if (plan == null)
                throw new InvalidOperationException("找不到可校验且能升级到 " + latest.VersionText() + " 的更新路径。");
            await PrefetchVerifiedChecksumsAsync(client, plan, checksums, CancellationToken.None);
            foreach (var step in plan)
            {
                step.Sha256 = ResolveVerifiedAssetHash(step, checksums);
                if (!Regex.IsMatch(step.Sha256, @"\A[0-9a-fA-F]{64}\z")) rejected.Add(step.Asset);
            }
            if (plan.All(step => !rejected.Contains(step.Asset))) break;
        }
        if (id != offeredUpdateId) return;
        offeredUpdate = plan;
        var notes = latest.body ?? "";
        PostWorkspaceMessage(web, new
        {
            type = "online-update-result", id, hasUpdate = true, currentVersion = currentText,
            remoteVersion = latest.VersionText(), tag = latest.tag_name,
            downloadMode = plan.All(step => step.BaseVersion != null) ? "patch" : "full",
            assetSize = plan.Sum(step => step.Asset.size),
            versions = plan.Select(step => step.Release.VersionText()).ToArray(),
            releaseNotes = notes.Length > 2400 ? notes.Substring(0, 2400) + "…" : notes
        });
    }

    private static async Task PrefetchVerifiedChecksumsAsync(HttpClient client, List<OnlineUpdateStep> plan,
        Dictionary<GitHubUpdateRelease, Dictionary<string, string>> checksums, CancellationToken token)
    {
        var pending = plan.Select(step => step.Release).Distinct().Where(rel => !checksums.ContainsKey(rel)).ToList();
        if (pending.Count == 0) return;
        using (var gate = new SemaphoreSlim(MetadataMaxConcurrency))
        {
            var tasks = pending.Select(rel => FetchSingleReleaseManifestAsync(client, rel, gate, token)).ToArray();
            var results = await Task.WhenAll(tasks);
            foreach (var pair in results)
            {
                if (pair.Item3 != null)
                    throw new IOException("拉取 " + (pair.Item1.tag_name ?? "?") + " 版本校验清单时网络异常，请检查网络或代理后重试：" + pair.Item3.Message, pair.Item3);
                checksums[pair.Item1] = pair.Item2;
            }
        }
    }

    private static async Task<Tuple<GitHubUpdateRelease, Dictionary<string, string>, Exception>> FetchSingleReleaseManifestAsync(
        HttpClient client, GitHubUpdateRelease release, SemaphoreSlim gate, CancellationToken token)
    {
        await gate.WaitAsync(token);
        try
        {
            var byName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var meta = (release.assets ?? new GitHubUpdateAsset[0]).FirstOrDefault(asset => asset != null &&
                String.Equals(asset.name, "DoNote-" + release.tag_name + "-release.json", StringComparison.OrdinalIgnoreCase));
            if (meta == null || !IsAllowedUpdateUrl(meta.browser_download_url))
            {
                DesktopDiagnostics.AppendAuditLog("update.log",
                    "REJECT release=" + (release.tag_name ?? "?") + " reason=missing DoNote-*-release.json");
                return Tuple.Create(release, byName, (Exception)null);
            }
            string rawReport;
            try
            {
                rawReport = await GetStringWithRetryAsync(client, meta.browser_download_url, token, MetadataMaxAttempts);
            }
            catch (HttpRequestException ex)
            {
                if (ex.Message.IndexOf("404", StringComparison.Ordinal) >= 0)
                {
                    DesktopDiagnostics.AppendAuditLog("update.log", "REJECT release=" + (release.tag_name ?? "?") + " reason=404");
                    return Tuple.Create(release, byName, (Exception)null);
                }
                return Tuple.Create(release, byName, (Exception)ex);
            }
            catch (Exception netEx)
            {
                // 网络抖动绝不能被静默伪装成“签名失效”从而迫使用户回退 1GB 完整包
                DesktopDiagnostics.AppendAuditLog("update.log",
                    "NET_FAIL release=" + (release.tag_name ?? "?") + " reason=" + netEx.Message);
                return Tuple.Create(release, byName, netEx);
            }
            try
            {
                var verified = UpdateSignature.VerifySignedReleaseReport(rawReport, release.tag_name, release.VersionText());
                foreach (var pair in verified) byName[pair.Key] = pair.Value;
            }
            catch (Exception sigEx)
            {
                DesktopDiagnostics.AppendAuditLog("update.log",
                    "REJECT release=" + (release.tag_name ?? "?") + " reason=" + sigEx.Message);
            }
            return Tuple.Create(release, byName, (Exception)null);
        }
        finally { gate.Release(); }
    }

    private static string ResolveVerifiedAssetHash(OnlineUpdateStep step,
        Dictionary<GitHubUpdateRelease, Dictionary<string, string>> checksums)
    {
        Dictionary<string, string> byName;
        string signedHash;
        if (!checksums.TryGetValue(step.Release, out byName) || !byName.TryGetValue(step.Asset.name, out signedHash) || string.IsNullOrEmpty(signedHash))
            return "";
        var digest = step.Asset.digest ?? "";
        if (digest.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
        {
            var apiSha = digest.Substring(7).Trim();
            if (!String.Equals(apiSha, signedHash, StringComparison.OrdinalIgnoreCase))
            {
                DesktopDiagnostics.AppendAuditLog("update.log",
                    "REJECT asset=" + step.Asset.name + " reason=API digest mismatch vs signed manifest");
                return "";
            }
        }
        return signedHash;
    }

    private async Task DownloadAndInstallOnlineUpdate(CoreWebView2 web, string id, string installDirectory, List<OnlineUpdateStep> plan)
    {
        var cts = new CancellationTokenSource();
        onlineUpdateCancel = cts;
        downloadingUpdateId = id;
        string root = null;
        var handedOff = false;
        var total = plan.Sum(step => step.Asset.size);
        var progress = new Progress<Tuple<int, long>>(value =>
        {
            if (onlineUpdateCancel != cts || cts.IsCancellationRequested || IsDisposed || Disposing) return;
            var index = value.Item1;
            var pct = total > 0 ? Math.Min(100, (int)(value.Item2 * 100.0 / total)) : 0;
            PostWorkspaceMessage(web, new
            {
                type = "online-update-progress", id, step = index + 1, steps = plan.Count,
                targetVersion = plan[index].Release.VersionText(),
                received = value.Item2, total, percent = pct
            });
        });
        try
        {
            EnsureInstallDirectoryWritable(installDirectory);
            root = CreateDownloadRootWithSpaceCheck(installDirectory, total);
            var current = ReadInstalledVersion(installDirectory);
            await Task.Run(() => DownloadUpdatePlan(root, current, plan, progress, cts.Token));
            cts.Token.ThrowIfCancellationRequested();
            await WaitForWorkspaceBeforeUpdate(web, id, cts.Token);
            cts.Token.ThrowIfCancellationRequested();
            LaunchUpdaterAndExit(Path.Combine(root, "chain.json"), installDirectory, true);
            handedOff = true;
        }
        catch (Exception error)
        {
            DesktopDiagnostics.AppendAuditLog("update.log", "DOWNLOAD_ERROR id=" + id + " error=" + error.Message);
            if (cts.IsCancellationRequested)
                PostWorkspaceMessage(web, new { type = "online-update-result", id, cancelled = true });
            else
                PostWorkspaceMessage(web, new { type = "online-update-result", id, error = "无法开始安装：" + error.Message });
        }
        finally
        {
            onlineUpdateCancel = null;
            downloadingUpdateId = null;
            cts.Dispose();
            if (!handedOff && !string.IsNullOrEmpty(root))
                try { if (Directory.Exists(root)) Directory.Delete(root, true); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
        }
    }

    private async Task WaitForWorkspaceBeforeUpdate(CoreWebView2 web, string id, CancellationToken token)
    {
        var ready = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        workspaceReadyForUpdate = ready;
        try
        {
            PostWorkspaceMessage(web, new { type = "online-update-prepare", id });
            var finished = await Task.WhenAny(ready.Task, Task.Delay(TimeSpan.FromMinutes(2), token));
            token.ThrowIfCancellationRequested();
            if (finished != ready.Task) throw new TimeoutException("等待编辑内容暂存超时。");
            var error = await ready.Task;
            if (!String.IsNullOrWhiteSpace(error)) throw new IOException(error);
        }
        finally { workspaceReadyForUpdate = null; }
    }

    private static async Task DownloadUpdatePlan(string root, string current, List<OnlineUpdateStep> plan,
        IProgress<Tuple<int, long>> progress, CancellationToken token)
    {
        long completed = 0;
        var names = new string[plan.Count];
        using (var client = CreateUpdateHttpClient(Timeout.InfiniteTimeSpan))
        {
            for (var index = 0; index < plan.Count; index++)
            {
                var step = plan[index];
                if (step.BaseVersion != null && step.BaseVersion != Version.Parse(current))
                    throw new InvalidDataException("本机版本已变化，请重新检查更新。");
                names[index] = (index + 1).ToString("D3") + ".zip";
                var zip = Path.Combine(root, names[index]);
                progress.Report(Tuple.Create(index, completed));
                var stepIndex = index;
                await DownloadUpdateAssetWithResume(client, step, zip, received =>
                    progress.Report(Tuple.Create(stepIndex, completed + received)), token);
                var manifest = UpdatePackage.Read(zip, false);
                UpdatePackage.CheckVersionFrom(manifest, current);
                if (Version.Parse(manifest.version) != step.Version ||
                    (String.IsNullOrWhiteSpace(manifest.baseVersion) ? null : Version.Parse(manifest.baseVersion)) != step.BaseVersion)
                    throw new InvalidDataException("更新包版本与确认的更新路径不一致：" + step.Asset.name);
                current = manifest.version;
                completed += step.Asset.size;
            }
        }
        File.WriteAllText(Path.Combine(root, "chain.json"), new JavaScriptSerializer().Serialize(names));
    }

    private static async Task DownloadUpdateAssetWithResume(HttpClient client, OnlineUpdateStep step, string path,
        Action<long> progress, CancellationToken token)
    {
        Exception lastError = null;
        for (int attempt = 1; attempt <= DownloadMaxAttempts; attempt++)
        {
            token.ThrowIfCancellationRequested();
            long existingSize = File.Exists(path) ? new FileInfo(path).Length : 0;
            if (existingSize > step.Asset.size)
            {
                try { File.Delete(path); } catch { }
                existingSize = 0;
            }
            if (existingSize == step.Asset.size && VerifyDownloadedFileSha256(path, step.Sha256))
            {
                progress(existingSize);
                return;
            }
            try
            {
                using (var req = new HttpRequestMessage(HttpMethod.Get, step.Asset.browser_download_url))
                {
                    if (existingSize > 0) req.Headers.Range = new RangeHeaderValue(existingSize, null);
                    using (var headerTimeout = CancellationTokenSource.CreateLinkedTokenSource(token))
                    {
                        headerTimeout.CancelAfter(DownloadStallTimeout);
                        using (var response = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, headerTimeout.Token))
                        {
                            if (existingSize > 0 && response.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable)
                            {
                                try { File.Delete(path); } catch { }
                                existingSize = 0;
                                continue;
                            }
                            response.EnsureSuccessStatusCode();
                            bool resume = existingSize > 0 && response.StatusCode == HttpStatusCode.PartialContent;
                            long size = resume ? existingSize : 0;
                            var fileMode = resume ? FileMode.Append : FileMode.Create;
                            using (var input = await response.Content.ReadAsStreamAsync())
                            using (var output = new FileStream(path, fileMode, FileAccess.Write, FileShare.None, 65536))
                            {
                                var buffer = new byte[65536];
                                var clock = Stopwatch.StartNew();
                                while (true)
                                {
                                    int read;
                                    using (var readTimeout = CancellationTokenSource.CreateLinkedTokenSource(token))
                                    {
                                        readTimeout.CancelAfter(DownloadStallTimeout);
                                        using (readTimeout.Token.Register(() => { try { input.Dispose(); } catch { } }))
                                        {
                                            read = await input.ReadAsync(buffer, 0, buffer.Length, readTimeout.Token);
                                        }
                                    }
                                    if (read <= 0) break;
                                    size += read;
                                    if (size > step.Asset.size) throw new InvalidDataException("更新包超出声明大小。");
                                    output.Write(buffer, 0, read);
                                    if (clock.ElapsedMilliseconds >= 160 || size == step.Asset.size)
                                    {
                                        progress(size);
                                        clock.Restart();
                                    }
                                }
                            }
                            if (size != step.Asset.size)
                                throw new IOException("连接提前断开（已收 " + size + " / " + step.Asset.size + " 字节）");
                        }
                    }
                }
                if (!VerifyDownloadedFileSha256(path, step.Sha256))
                {
                    try { File.Delete(path); } catch { }
                    throw new InvalidDataException("更新包 SHA-256 校验未通过：" + step.Asset.name);
                }
                return;
            }
            catch (OperationCanceledException ex)
            {
                if (token.IsCancellationRequested) throw;
                lastError = new TimeoutException("下载 " + step.Asset.name + " 数据流停滞超时", ex);
            }
            catch (InvalidDataException)
            {
                throw;
            }
            catch (Exception ex)
            {
                lastError = ex;
            }
            if (attempt < DownloadMaxAttempts)
                await Task.Delay(attempt * 1200, token);
        }
        throw new IOException("下载 " + step.Asset.name + " 连续 " + DownloadMaxAttempts + " 次失败：" +
            (lastError != null ? lastError.Message : "网络中断"), lastError);
    }

    private static bool VerifyDownloadedFileSha256(string path, string expectedSha256)
    {
        if (!File.Exists(path) || string.IsNullOrWhiteSpace(expectedSha256)) return false;
        using (var input = File.OpenRead(path))
        using (var sha = SHA256.Create())
        {
            var actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
            return String.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase);
        }
    }

    private static string GetUpdateString(Dictionary<string, object> request, string key)
    {
        object value;
        return request != null && request.TryGetValue(key, out value) ? value as string ?? "" : "";
    }

    private static string Quote(string path) { return "\"" + path.Replace("\"", "") + "\""; }
}
