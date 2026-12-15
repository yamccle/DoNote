/*
 * [INPUT]: 接收 GitHub 官方仓库路径、当前安装版本与取消令牌。
 * [OUTPUT]: 提供免 api.github.com 限流的最新版本探测（HEAD releases/latest + raw releases.json）与 CDN 签名清单多跳发现（DoNote-*-release.json + HEAD Content-Length）。
 * [POS]: LocalUpdate.cs 的免限流元数据与升级链发现助手，依赖 UpdateSignature.cs 执行 RSA-2048 验签。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed partial class WorkspaceWindow
{
    private const string RepoSlug = "yamccle/DoNote";
    private const string LatestRedirectUrl = "https://github.com/" + RepoSlug + "/releases/latest";
    private const string RawSiteReleasesUrl = "https://raw.githubusercontent.com/" + RepoSlug + "/main/web/site/releases.json";
    private const string ReleasesAtomUrl = "https://github.com/" + RepoSlug + "/releases.atom";
    private const string ReleaseTagPagePrefix = "https://github.com/" + RepoSlug + "/releases/tag/";
    private const int FallbackReleaseWindow = 32;

    private static async Task<string> ResolveLatestTagWithoutApiAsync(HttpClient client, CancellationToken token)
    {
        try
        {
            using (var req = new HttpRequestMessage(HttpMethod.Head, LatestRedirectUrl))
            using (var linked = CancellationTokenSource.CreateLinkedTokenSource(token))
            {
                linked.CancelAfter(TimeSpan.FromSeconds(15));
                using (var resp = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, linked.Token))
                {
                    var finalUri = resp.RequestMessage != null ? resp.RequestMessage.RequestUri : null;
                    if (finalUri != null)
                    {
                        var m = Regex.Match(finalUri.AbsolutePath, @"/releases/tag/(r[0-9]+)\z", RegexOptions.IgnoreCase);
                        if (m.Success) return m.Groups[1].Value;
                    }
                }
            }
        }
        catch (Exception ex)
        {
            DesktopDiagnostics.AppendAuditLog("update.log", "HEAD_LATEST_FALLBACK err=" + ex.Message);
        }

        try
        {
            var rawJson = await GetStringWithRetryAsync(client, RawSiteReleasesUrl, token, 2);
            var parsed = new JavaScriptSerializer { MaxJsonLength = 512 * 1024 }
                .Deserialize<Dictionary<string, object>>(rawJson);
            object tagObj;
            var tag = parsed != null && parsed.TryGetValue("latestTag", out tagObj) ? Convert.ToString(tagObj).Trim() : "";
            if (Regex.IsMatch(tag, @"\Ar[0-9]+\z")) return tag;
        }
        catch (Exception ex)
        {
            DesktopDiagnostics.AppendAuditLog("update.log", "RAW_RELEASES_FALLBACK err=" + ex.Message);
        }

        try
        {
            var atom = await GetStringWithRetryAsync(client, ReleasesAtomUrl, token, 2);
            var m = Regex.Match(atom, @"tag:github\.com,[^<]+/(r[0-9]+)<");
            if (m.Success) return m.Groups[1].Value;
        }
        catch (Exception ex)
        {
            DesktopDiagnostics.AppendAuditLog("update.log", "ATOM_LATEST_FALLBACK err=" + ex.Message);
        }

        return "";
    }

    private static async Task<Tuple<GitHubUpdateRelease, Dictionary<string, string>, string>> FetchVerifiedCdnReleaseAsync(
        HttpClient client, string tag, bool resolveSizes, CancellationToken token)
    {
        if (!Regex.IsMatch(tag ?? "", @"\Ar[0-9]+\z")) return null;
        var manifestUrl = AllowedDownloadPrefix + tag + "/DoNote-" + tag + "-release.json";
        string rawReport;
        try
        {
            rawReport = await GetStringWithRetryAsync(client, manifestUrl, token, 2);
        }
        catch (HttpRequestException ex)
        {
            if (ex.Message.IndexOf("404", StringComparison.Ordinal) >= 0) return null;
            throw;
        }

        var serializer = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024, RecursionLimit = 12 };
        var report = serializer.Deserialize<Dictionary<string, object>>(rawReport);
        if (report == null) return null;
        string version = ReadReportStr(report, "version");
        string baseVersion = ReadReportStr(report, "baseVersion");
        var verified = UpdateSignature.VerifySignedReleaseReport(rawReport, tag, version);

        var assets = new List<GitHubUpdateAsset>
        {
            new GitHubUpdateAsset
            {
                name = "DoNote-" + tag + "-release.json",
                browser_download_url = manifestUrl,
                size = rawReport.Length
            }
        };

        var packageNames = verified.Keys
            .Where(name => IsPackageArtifactName(name, tag))
            .ToList();

        Dictionary<string, long> sizes = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        if (resolveSizes && packageNames.Count > 0)
        {
            sizes = await ResolveAssetSizesByHeadAsync(client, tag, packageNames, token);
        }

        foreach (var pkgName in packageNames)
        {
            long sz;
            if (!sizes.TryGetValue(pkgName, out sz) || sz <= 0)
            {
                if (resolveSizes) continue;
                sz = 1;
            }
            assets.Add(new GitHubUpdateAsset
            {
                name = pkgName,
                browser_download_url = AllowedDownloadPrefix + tag + "/" + pkgName,
                size = sz,
                digest = "sha256:" + verified[pkgName]
            });
        }

        var release = new GitHubUpdateRelease
        {
            tag_name = tag,
            name = "DoNote " + tag + " (" + version + ")",
            body = "",
            draft = false,
            prerelease = false,
            assets = assets.ToArray()
        };
        return Tuple.Create(release, verified, baseVersion);
    }

    private static bool IsPackageArtifactName(string name, string tag)
    {
        if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(tag)) return false;
        if (string.Equals(name, "DoNote-Windows-x64-" + tag + ".zip", StringComparison.OrdinalIgnoreCase))
            return true;
        return Regex.IsMatch(name, @"\ADoNote-Update-\d+\.\d+\.\d+-to-" + Regex.Escape(tag) + @"\.zip\z", RegexOptions.IgnoreCase);
    }

    private static async Task<Dictionary<string, long>> ResolveAssetSizesByHeadAsync(
        HttpClient client, string tag, IEnumerable<string> assetNames, CancellationToken token)
    {
        var results = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
        var list = assetNames.ToList();
        var tasks = list.Select(async name =>
        {
            var url = AllowedDownloadPrefix + tag + "/" + name;
            try
            {
                using (var req = new HttpRequestMessage(HttpMethod.Head, url))
                using (var linked = CancellationTokenSource.CreateLinkedTokenSource(token))
                {
                    linked.CancelAfter(TimeSpan.FromSeconds(15));
                    using (var resp = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, linked.Token))
                    {
                        if (resp.IsSuccessStatusCode && resp.Content.Headers.ContentLength.HasValue)
                            return Tuple.Create(name, resp.Content.Headers.ContentLength.Value);
                    }
                }
            }
            catch { }
            return Tuple.Create(name, 0L);
        });

        var pairs = await Task.WhenAll(tasks);
        foreach (var pair in pairs) results[pair.Item1] = pair.Item2;
        return results;
    }

    private static async Task<string> FetchReleaseNotesSummaryAsync(HttpClient client, string tag, CancellationToken token)
    {
        try
        {
            var html = await GetStringWithRetryAsync(client, ReleaseTagPagePrefix + tag, token, 1);
            var m = Regex.Match(html, @"<div[^>]*data-pjax[^>]*markdown-body[^>]*>([\s\S]*?)</div>", RegexOptions.IgnoreCase);
            if (!m.Success) m = Regex.Match(html, @"<div[^>]*class=""[^""]*markdown-body[^""]*""[^>]*>([\s\S]*?)</div>", RegexOptions.IgnoreCase);
            if (!m.Success) return "";
            var text = Regex.Replace(m.Groups[1].Value, @"<br\s*/?>|</p>|</li>|</h[1-6]>", "\n", RegexOptions.IgnoreCase);
            text = Regex.Replace(text, @"<[^>]+>", "");
            text = System.Net.WebUtility.HtmlDecode(text);
            text = Regex.Replace(text, @"\n{3,}", "\n\n").Trim();
            return text;
        }
        catch
        {
            return "";
        }
    }

    private static async Task DiscoverReleasesFromCdnAsync(
        HttpClient client, string latestTag, Version current,
        List<GitHubUpdateRelease> releases,
        Dictionary<GitHubUpdateRelease, Dictionary<string, string>> checksums,
        CancellationToken token)
    {
        int latestNum;
        if (!Regex.IsMatch(latestTag ?? "", @"\Ar(\d+)\z") || !int.TryParse(latestTag.Substring(1), out latestNum))
            return;

        var candidateTags = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (int n = latestNum - 1; n >= Math.Max(140, latestNum - FallbackReleaseWindow); n--)
        {
            var t = "r" + n;
            if (seen.Add(t)) candidateTags.Add(t);
        }

        try
        {
            var atom = await GetStringWithRetryAsync(client, ReleasesAtomUrl, token, 1);
            foreach (Match m in Regex.Matches(atom, @"tag:github\.com,[^<]+/(r[0-9]+)<"))
            {
                var t = m.Groups[1].Value;
                if (!string.Equals(t, latestTag, StringComparison.OrdinalIgnoreCase) && seen.Add(t))
                    candidateTags.Add(t);
            }
        }
        catch { }

        if (seen.Add("r172")) candidateTags.Add("r172");

        const int batchSize = 4;
        for (int offset = 0; offset < candidateTags.Count; offset += batchSize)
        {
            var batch = candidateTags.Skip(offset).Take(batchSize).ToList();
            var fetched = await Task.WhenAll(batch.Select(async t =>
            {
                try { return await FetchVerifiedCdnReleaseAsync(client, t, true, token); }
                catch (Exception ex)
                {
                    DesktopDiagnostics.AppendAuditLog("update.log", "CDN_CHAIN_SKIP tag=" + t + " reason=" + ex.Message);
                    return null;
                }
            }));

            bool reachedCurrentBase = false;
            foreach (var item in fetched)
            {
                if (item == null) continue;
                releases.Add(item.Item1);
                checksums[item.Item1] = item.Item2;
                Version v;
                if (!string.IsNullOrWhiteSpace(item.Item3) && Version.TryParse(item.Item3, out v) && v <= current)
                    reachedCurrentBase = true;
            }
            if (reachedCurrentBase) break;
        }
    }

    private static string ReadReportStr(Dictionary<string, object> dict, string key)
    {
        object val;
        return dict != null && dict.TryGetValue(key, out val) && val != null ? Convert.ToString(val).Trim() : "";
    }
}
