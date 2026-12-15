/*
 * [INPUT]: 接收 themes:sync-now、themes:fetch-index 与 themes:install-remote 消息，复用 PrivateSyncHost 配置与 DesktopDiagnostics 公网防 SSRF 校验。
 * [OUTPUT]: 提供跨设备私有云皮肤包去重同步（复用 sync-v1 /blobs 与 /delta，零服务端改动）及强制 SHA-256 验签的静态社区皮肤索引拉取与安全安装。
 * [POS]: WorkspaceWindow 的外置皮肤云同步与社区索引分部类，与 ThemePackHost.cs 协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed partial class WorkspaceWindow
{
    private const string ThemeSyncProfileId = "donote-themes-v1";
    private const long MaxThemeIndexBytes = 512 * 1024;
    private static readonly Regex Sha256HexRegex = new Regex("^[0-9a-fA-F]{64}$", RegexOptions.Compiled);

    private async Task<bool> HandleThemePackRemoteMessage(CoreWebView2 web, string type, string reqId, Dictionary<string, object> msg)
    {
        if (type == "themes:sync-now")
        {
            await SyncThemePacksViaPrivateCloudAsync(web, reqId);
            return true;
        }
        if (type == "themes:fetch-index")
        {
            await FetchRemoteThemeIndexAsync(web, reqId, ReadString(msg, "url", ""));
            return true;
        }
        if (type == "themes:install-remote")
        {
            await InstallRemoteThemePackAsync(web, reqId, ReadString(msg, "url", ""), ReadString(msg, "sha256", ""), ReadString(msg, "themeId", ""));
            return true;
        }
        return false;
    }

    private async Task SyncThemePacksViaPrivateCloudAsync(CoreWebView2 web, string reqId)
    {
        int uploaded = 0, downloaded = 0;
        try
        {
            var cfg = ReadPrivateSyncConfig();
            var baseUri = ValidatePrivateSyncEndpoint(cfg.endpoint);
            if (baseUri == null)
                throw new InvalidDataException("尚未配置私有云服务器，请先在「设置 → 多端协同」完成连接配置。");
            string activeToken = (cfg.token ?? "").Trim();
            if (string.IsNullOrWhiteSpace(activeToken) || IsAccountSessionExpiringSoon(cfg))
            {
                string refreshed = await TryRefreshAccountSessionTokenAsync(cfg);
                if (!string.IsNullOrWhiteSpace(refreshed)) activeToken = refreshed;
            }
            if (string.IsNullOrWhiteSpace(activeToken))
                throw new InvalidDataException("尚未配置私有云登录凭据，请先在「设置 → 多端协同」登录或填写访问令牌。");

            var serializer = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
            var localPacks = ScanAllThemePacks();
            var localHashById = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var outgoingRecords = new List<Dictionary<string, object>>();

            foreach (var pack in localPacks)
            {
                if (!(bool)pack["valid"]) continue;
                string id = pack["id"] as string;
                string srcDir = Path.Combine(ThemesRootPath, id);
                if (!Directory.Exists(srcDir)) continue;
                byte[] zipBytes = CreateDeterministicThemeZipBytes(srcDir);
                string sha = ComputeBytesSha256(zipBytes);
                localHashById[id] = sha;

                bool existed = await HeadSyncBlobAsync(baseUri, activeToken, sha);
                if (!existed)
                {
                    bool putUnauth = false;
                    try { await PutSyncBlobAsync(baseUri, activeToken, sha, zipBytes); }
                    catch (UnauthorizedAccessException) { putUnauth = true; }
                    if (putUnauth)
                    {
                        string retried = await TryRefreshAccountSessionTokenAsync(cfg);
                        if (string.IsNullOrWhiteSpace(retried)) throw new InvalidDataException("云端会话已失效，请在「设置 → 多端协同」重新登录。");
                        activeToken = retried;
                        await PutSyncBlobAsync(baseUri, activeToken, sha, zipBytes);
                    }
                    uploaded++;
                }
                var rec = new Dictionary<string, object>();
                rec["id"] = "theme-" + id;
                rec["title"] = (pack["name"] as string) ?? id;
                rec["updatedAt"] = DateTime.UtcNow.ToString("o");
                rec["themeId"] = id;
                rec["version"] = (pack["version"] as string) ?? "1.0.0";
                rec["sha256"] = sha;
                outgoingRecords.Add(rec);
            }

            var deltaReq = new Dictionary<string, object>();
            deltaReq["profileId"] = ThemeSyncProfileId;
            deltaReq["deviceId"] = string.IsNullOrWhiteSpace(cfg.deviceName) ? Environment.MachineName : cfg.deviceName;
            deltaReq["sinceSeq"] = 0;
            deltaReq["records"] = outgoingRecords;
            deltaReq["tombstones"] = new ArrayList();

            string deltaJson = null;
            bool deltaUnauth = false;
            try { deltaJson = await PostSyncDeltaAsync(baseUri, activeToken, serializer.Serialize(deltaReq)); }
            catch (UnauthorizedAccessException) { deltaUnauth = true; }
            if (deltaUnauth)
            {
                string retried = await TryRefreshAccountSessionTokenAsync(cfg);
                if (string.IsNullOrWhiteSpace(retried)) throw new InvalidDataException("云端会话已失效，请在「设置 → 多端协同」重新登录。");
                activeToken = retried;
                deltaJson = await PostSyncDeltaAsync(baseUri, activeToken, serializer.Serialize(deltaReq));
            }
            var deltaResp = serializer.Deserialize<Dictionary<string, object>>(deltaJson);
            var remoteRecords = deltaResp != null && deltaResp.ContainsKey("records") ? deltaResp["records"] as ArrayList : null;

            if (remoteRecords != null)
            {
                foreach (object item in remoteRecords)
                {
                    var rec = item as Dictionary<string, object>;
                    if (rec == null) continue;
                    string themeId = ReadString(rec, "themeId", "");
                    string remoteSha = ReadString(rec, "sha256", "").ToLowerInvariant();
                    if (!ThemeIdRegex.IsMatch(themeId) || ReservedThemeIds.Contains(themeId) || !Sha256HexRegex.IsMatch(remoteSha))
                        continue;
                    string localSha;
                    if (localHashById.TryGetValue(themeId, out localSha) && string.Equals(localSha, remoteSha, StringComparison.OrdinalIgnoreCase))
                        continue;

                    byte[] blobBytes = await GetSyncBlobAsync(baseUri, activeToken, remoteSha);
                    if (blobBytes == null || blobBytes.Length == 0) continue;
                    if (!string.Equals(ComputeBytesSha256(blobBytes), remoteSha, StringComparison.OrdinalIgnoreCase))
                        continue;

                    string tempZip = Path.Combine(Path.GetTempPath(), "donote-sync-theme-" + Guid.NewGuid().ToString("N") + ".zip");
                    try
                    {
                        File.WriteAllBytes(tempZip, blobBytes);
                        string installedId;
                        string err = InstallThemeFromZipFile(tempZip, out installedId);
                        if (string.IsNullOrEmpty(err)) downloaded++;
                    }
                    finally { try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch { } }
                }
            }

            if (downloaded > 0) PublishThemeCatalog(web, "sync");
            PostWorkspaceMessage(web, new { type = "themes:sync-result", id = reqId, ok = true, uploaded = uploaded, downloaded = downloaded });
        }
        catch (Exception ex)
        {
            PostWorkspaceMessage(web, new { type = "themes:sync-result", id = reqId, ok = false, error = "私有云皮肤同步失败：" + ex.Message });
        }
    }

    private async Task FetchRemoteThemeIndexAsync(CoreWebView2 web, string reqId, string rawUrl)
    {
        try
        {
            Uri uri = await DesktopDiagnostics.VerifyPublicWebAddressAsync(rawUrl);
            if (!string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("社区皮肤索引仅允许 HTTPS 安全地址。");

            using (var req = new HttpRequestMessage(HttpMethod.Get, uri))
            using (var resp = await PrivateSyncHttp.SendAsync(req))
            {
                if (!resp.IsSuccessStatusCode) throw new IOException("HTTP " + (int)resp.StatusCode);
                byte[] body = await resp.Content.ReadAsByteArrayAsync();
                if (body.Length > MaxThemeIndexBytes) throw new InvalidDataException("皮肤索引文件超过 512 KB 上限。");
                var raw = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(body));
                if (raw == null || ReadInt(raw, "schemaVersion", 0) != 1)
                    throw new InvalidDataException("皮肤索引格式无效（需要 schemaVersion: 1）。");
                var items = raw.ContainsKey("themes") ? raw["themes"] as ArrayList : null;
                var clean = new List<Dictionary<string, object>>();
                if (items != null)
                {
                    foreach (object entryObj in items)
                    {
                        var entry = entryObj as Dictionary<string, object>;
                        if (entry == null) continue;
                        string id = ReadString(entry, "id", "");
                        string dl = ReadString(entry, "downloadUrl", "");
                        string sha = ReadString(entry, "sha256", "");
                        if (!ThemeIdRegex.IsMatch(id) || ReservedThemeIds.Contains(id)) continue;
                        if (!dl.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || !Sha256HexRegex.IsMatch(sha)) continue;
                        var item = new Dictionary<string, object>();
                        item["id"] = id;
                        item["name"] = ReadString(entry, "name", id);
                        item["version"] = ReadString(entry, "version", "1.0.0");
                        item["author"] = ReadString(entry, "author", "");
                        item["description"] = ReadString(entry, "description", "");
                        item["hasScripts"] = entry.ContainsKey("hasScripts") && entry["hasScripts"] is bool && (bool)entry["hasScripts"];
                        item["downloadUrl"] = dl;
                        item["sha256"] = sha.ToLowerInvariant();
                        clean.Add(item);
                    }
                }
                PostWorkspaceMessage(web, new { type = "themes:index-result", id = reqId, ok = true, themes = clean });
            }
        }
        catch (Exception ex)
        {
            PostWorkspaceMessage(web, new { type = "themes:index-result", id = reqId, ok = false, error = "读取皮肤索引失败：" + ex.Message });
        }
    }

    private async Task InstallRemoteThemePackAsync(CoreWebView2 web, string reqId, string rawUrl, string expectedSha256, string expectedId)
    {
        string tempZip = Path.Combine(Path.GetTempPath(), "donote-remote-theme-" + Guid.NewGuid().ToString("N") + ".zip");
        try
        {
            if (!Sha256HexRegex.IsMatch(expectedSha256))
                throw new InvalidDataException("皮肤索引缺少合法的 SHA-256 校验值，已拒绝下载。");
            Uri uri = await DesktopDiagnostics.VerifyPublicWebAddressAsync(rawUrl);
            if (!string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("仅允许通过 HTTPS 下载皮肤包。");

            using (var req = new HttpRequestMessage(HttpMethod.Get, uri))
            using (var resp = await PrivateSyncHttp.SendAsync(req))
            {
                if (!resp.IsSuccessStatusCode) throw new IOException("下载失败（HTTP " + (int)resp.StatusCode + "）");
                byte[] bytes = await resp.Content.ReadAsByteArrayAsync();
                if (bytes.Length == 0 || bytes.Length > MaxThemeTotalBytes)
                    throw new InvalidDataException("皮肤包体积无效或超过 32 MB 上限。");
                string actualSha = ComputeBytesSha256(bytes);
                if (!string.Equals(actualSha, expectedSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("SHA-256 校验不匹配，安装包可能被篡改，已拒绝安装。");
                File.WriteAllBytes(tempZip, bytes);
            }

            string installedId;
            string err = InstallThemeFromZipFile(tempZip, out installedId);
            if (!string.IsNullOrEmpty(err)) throw new InvalidDataException(err);
            if (!string.IsNullOrEmpty(expectedId) && !string.Equals(installedId, expectedId, StringComparison.Ordinal))
                throw new InvalidDataException("安装后的皮肤编号与索引声明不一致。");

            PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = true, themeId = installedId });
            PublishThemeCatalog(web, "import");
        }
        catch (Exception ex)
        {
            PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = false, error = ex.Message });
        }
        finally { try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch { } }
    }

    private static byte[] CreateDeterministicThemeZipBytes(string sourceDir)
    {
        using (var ms = new MemoryStream())
        {
            using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, true))
            {
                string rootFull = Path.GetFullPath(sourceDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                string[] allFiles = Directory.GetFiles(sourceDir, "*", SearchOption.AllDirectories);
                Array.Sort(allFiles, StringComparer.OrdinalIgnoreCase);
                foreach (string full in allFiles)
                {
                    if (!AllowedThemeExtensions.Contains(Path.GetExtension(full))) continue;
                    string rel = full.Substring(rootFull.Length).Replace('\\', '/');
                    if (rel.StartsWith(".", StringComparison.Ordinal)) continue;
                    var entry = archive.CreateEntry(rel, CompressionLevel.Optimal);
                    entry.LastWriteTime = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
                    using (var es = entry.Open())
                    {
                        byte[] data = File.ReadAllBytes(full);
                        es.Write(data, 0, data.Length);
                    }
                }
            }
            return ms.ToArray();
        }
    }

    private static string ComputeBytesSha256(byte[] data)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "").ToLowerInvariant();
    }

    private static bool IsAccountSessionExpiringSoon(PrivateSyncConfigData cfg)
    {
        if (cfg == null || ResolveEffectiveAuthMode(cfg) != "account") return false;
        if (string.IsNullOrWhiteSpace(cfg.sessionExpiresAt)) return false;
        DateTimeOffset exp;
        if (!DateTimeOffset.TryParse(cfg.sessionExpiresAt, out exp)) return false;
        return exp <= DateTimeOffset.UtcNow.AddHours(12);
    }

    private static async Task<bool> HeadSyncBlobAsync(Uri baseUri, string token, string sha256)
    {
        var url = new Uri(baseUri, "/api/sync/v1/blobs/" + sha256 + "?profileId=" + Uri.EscapeDataString(ThemeSyncProfileId));
        using (var req = new HttpRequestMessage(HttpMethod.Head, url))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using (var resp = await PrivateSyncHttp.SendAsync(req)) return resp.IsSuccessStatusCode;
        }
    }

    private static async Task PutSyncBlobAsync(Uri baseUri, string token, string sha256, byte[] bytes)
    {
        var url = new Uri(baseUri, "/api/sync/v1/blobs/" + sha256 + "?profileId=" + Uri.EscapeDataString(ThemeSyncProfileId));
        using (var req = new HttpRequestMessage(HttpMethod.Put, url))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            req.Headers.TryAddWithoutValidation("X-Profile-Id", ThemeSyncProfileId);
            req.Headers.TryAddWithoutValidation("X-Blob-Category", "other");
            req.Content = new ByteArrayContent(bytes);
            req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            using (var resp = await PrivateSyncHttp.SendAsync(req))
            {
                if ((int)resp.StatusCode == 401) throw new UnauthorizedAccessException("HTTP 401");
                if (!resp.IsSuccessStatusCode) throw new IOException("上传皮肤包失败（HTTP " + (int)resp.StatusCode + "）");
            }
        }
    }

    private static async Task<byte[]> GetSyncBlobAsync(Uri baseUri, string token, string sha256)
    {
        var url = new Uri(baseUri, "/api/sync/v1/blobs/" + sha256 + "?profileId=" + Uri.EscapeDataString(ThemeSyncProfileId));
        using (var req = new HttpRequestMessage(HttpMethod.Get, url))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using (var resp = await PrivateSyncHttp.SendAsync(req))
                return resp.IsSuccessStatusCode ? await resp.Content.ReadAsByteArrayAsync() : null;
        }
    }

    private static async Task<string> PostSyncDeltaAsync(Uri baseUri, string token, string bodyJson)
    {
        var url = new Uri(baseUri, "/api/sync/v1/delta");
        using (var req = new HttpRequestMessage(HttpMethod.Post, url))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
            using (var resp = await PrivateSyncHttp.SendAsync(req))
            {
                string text = await resp.Content.ReadAsStringAsync();
                if ((int)resp.StatusCode == 401) throw new UnauthorizedAccessException("HTTP 401");
                if (!resp.IsSuccessStatusCode) throw new IOException("皮肤清单同步失败（HTTP " + (int)resp.StatusCode + "）");
                return text;
            }
        }
    }
}
