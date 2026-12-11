/*
 * [INPUT]: 接收工作台私有云服务器同步消息（type="private-sync"），读取 Data/PrivateSync.bin 加密配置。
 * [OUTPUT]: 提供 DPAPI 加密凭据持久化与原生 HttpClient 同步请求代理，绕过 WebView2 对备案前公网 IP 的 CSP/CORS 限制。
 * [POS]: Windows 宿主私有云同步安全边界，与 sync-foundation.js、sync-realtime.js 协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed class PrivateSyncConfigData
{
    public string endpoint { get; set; }
    public string token { get; set; }
    public string passphrase { get; set; }
    public string deviceName { get; set; }
    public bool autoSync { get; set; }
    public string policyJson { get; set; }
}

internal sealed partial class WorkspaceWindow
{
    private static readonly byte[] PrivateSyncEntropy = Encoding.UTF8.GetBytes("DoNote.PrivateSync.v1");
    private static readonly HttpClient PrivateSyncHttp = CreatePrivateSyncHttpClient();
    private readonly JavaScriptSerializer privateSyncJson = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

    private string PrivateSyncConfigPath { get { return Path.Combine(dataRoot, "PrivateSync.bin"); } }

    private static HttpClient CreatePrivateSyncHttpClient()
    {
        var handler = new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false
        };
        var client = new HttpClient(handler);
        client.Timeout = TimeSpan.FromMinutes(15);
        return client;
    }

    private static string PsString(Dictionary<string, object> req, string key)
    {
        object val;
        return req.TryGetValue(key, out val) ? val as string : null;
    }

    private static bool PsBool(Dictionary<string, object> req, string key, bool fallback)
    {
        object val;
        if (!req.TryGetValue(key, out val) || val == null) return fallback;
        if (val is bool) return (bool)val;
        bool parsed;
        return bool.TryParse(Convert.ToString(val), out parsed) ? parsed : fallback;
    }

    private PrivateSyncConfigData ReadPrivateSyncConfig()
    {
        if (!File.Exists(PrivateSyncConfigPath))
            return new PrivateSyncConfigData();
        try
        {
            var raw = ProtectedData.Unprotect(
                File.ReadAllBytes(PrivateSyncConfigPath),
                PrivateSyncEntropy,
                DataProtectionScope.CurrentUser);
            var cfg = privateSyncJson.Deserialize<PrivateSyncConfigData>(Encoding.UTF8.GetString(raw));
            return cfg ?? new PrivateSyncConfigData();
        }
        catch
        {
            return new PrivateSyncConfigData();
        }
    }

    private void SavePrivateSyncConfig(PrivateSyncConfigData cfg)
    {
        Directory.CreateDirectory(dataRoot);
        var plain = Encoding.UTF8.GetBytes(privateSyncJson.Serialize(cfg ?? new PrivateSyncConfigData()));
        var encrypted = ProtectedData.Protect(plain, PrivateSyncEntropy, DataProtectionScope.CurrentUser);
        var temp = PrivateSyncConfigPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temp, encrypted);
            if (File.Exists(PrivateSyncConfigPath)) File.Replace(temp, PrivateSyncConfigPath, null);
            else File.Move(temp, PrivateSyncConfigPath);
        }
        finally
        {
            try { if (File.Exists(temp)) File.Delete(temp); }
            catch { }
        }
    }

    private static Uri ValidatePrivateSyncEndpoint(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        Uri uri;
        if (!Uri.TryCreate(raw.Trim(), UriKind.Absolute, out uri))
            throw new InvalidDataException("同步服务器地址格式无效。");
        if ((uri.Scheme != "http" && uri.Scheme != "https") || !string.IsNullOrEmpty(uri.UserInfo))
            throw new InvalidDataException("仅支持 http:// 或 https:// 服务器地址。");
        return new Uri(uri.GetLeftPart(UriPartial.Authority));
    }

    private void PostPrivateSyncReply(CoreWebView2 web, string id, bool ok, object data, string error)
    {
        if (web == null) return;
        var payload = new Dictionary<string, object>
        {
            { "type", "private-sync-reply" },
            { "id", id },
            { "ok", ok }
        };
        if (data != null) payload["data"] = data;
        if (!string.IsNullOrEmpty(error)) payload["error"] = error;
        web.PostWebMessageAsJson(privateSyncJson.Serialize(payload));
    }

    private async Task<bool> HandlePrivateSyncMessage(CoreWebView2 web, string requestJson)
    {
        if (requestJson.IndexOf("\"private-sync\"", StringComparison.Ordinal) < 0) return false;
        Dictionary<string, object> req;
        try { req = privateSyncJson.Deserialize<Dictionary<string, object>>(requestJson); }
        catch { return false; }
        if (req == null || PsString(req, "type") != "private-sync") return false;

        var id = PsString(req, "id") ?? "";
        var action = PsString(req, "action") ?? "";

        try
        {
            if (action == "load-config")
            {
                var cfg = ReadPrivateSyncConfig();
                PostPrivateSyncReply(web, id, true, new
                {
                    endpoint = cfg.endpoint ?? "",
                    token = cfg.token ?? "",
                    passphrase = cfg.passphrase ?? "",
                    deviceName = cfg.deviceName ?? "",
                    autoSync = cfg.autoSync,
                    policyJson = cfg.policyJson ?? "",
                    dpapiProtected = true
                }, null);
                return true;
            }

            if (action == "save-config")
            {
                var current = ReadPrivateSyncConfig();
                var rawEndpoint = PsString(req, "endpoint");
                var normalized = string.IsNullOrWhiteSpace(rawEndpoint) ? "" : ValidatePrivateSyncEndpoint(rawEndpoint).AbsoluteUri.TrimEnd('/');
                var next = new PrivateSyncConfigData
                {
                    endpoint = normalized,
                    token = (PsString(req, "token") ?? "").Trim(),
                    passphrase = (PsString(req, "passphrase") ?? "").Trim(),
                    deviceName = (PsString(req, "deviceName") ?? current.deviceName ?? "").Trim(),
                    autoSync = PsBool(req, "autoSync", current.autoSync),
                    policyJson = PsString(req, "policyJson") ?? current.policyJson ?? ""
                };
                SavePrivateSyncConfig(next);
                PostPrivateSyncReply(web, id, true, new
                {
                    endpoint = next.endpoint,
                    autoSync = next.autoSync,
                    dpapiProtected = true
                }, null);
                return true;
            }

            if (action == "request")
            {
                var cfg = ReadPrivateSyncConfig();
                var rawBase = PsString(req, "base");
                var baseUri = ValidatePrivateSyncEndpoint(string.IsNullOrWhiteSpace(rawBase) ? cfg.endpoint : rawBase);
                if (baseUri == null) throw new InvalidDataException("尚未配置私有云服务器地址。");
                var token = (PsString(req, "token") ?? cfg.token ?? "").Trim();
                if (string.IsNullOrEmpty(token)) throw new InvalidDataException("尚未配置同步访问令牌。");

                var route = PsString(req, "route") ?? "";
                if (!route.StartsWith("/api/sync/v1/", StringComparison.Ordinal))
                    throw new InvalidDataException("不支持的同步接口路径。");

                var methodName = (PsString(req, "method") ?? "GET").ToUpperInvariant();
                if (methodName != "GET" && methodName != "POST" && methodName != "PUT")
                    throw new InvalidDataException("不支持的请求方法。");

                var targetUri = new Uri(baseUri, route);
                using (var message = new HttpRequestMessage(new HttpMethod(methodName), targetUri))
                {
                    message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    var profileHeader = PsString(req, "profileId");
                    if (!string.IsNullOrEmpty(profileHeader))
                        message.Headers.TryAddWithoutValidation("X-Profile-Id", profileHeader);
                    var catHeader = PsString(req, "blobCategory");
                    if (!string.IsNullOrEmpty(catHeader))
                        message.Headers.TryAddWithoutValidation("X-Blob-Category", catHeader);

                    var contentType = PsString(req, "contentType") ?? "application/json";
                    var bodyBase64 = PsString(req, "bodyBase64");
                    var bodyText = PsString(req, "bodyText");
                    if (!string.IsNullOrEmpty(bodyBase64))
                    {
                        var bytes = Convert.FromBase64String(bodyBase64);
                        message.Content = new ByteArrayContent(bytes);
                        message.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(contentType);
                    }
                    else if (bodyText != null)
                    {
                        message.Content = new StringContent(bodyText, Encoding.UTF8, "application/json");
                    }

                    using (var cts = new CancellationTokenSource(TimeSpan.FromMinutes(10)))
                    using (var response = await PrivateSyncHttp.SendAsync(message, HttpCompletionOption.ResponseContentRead, cts.Token))
                    {
                        int status = (int)response.StatusCode;
                        bool binaryResponse = PsBool(req, "binaryResponse", false);
                        if (binaryResponse)
                        {
                            var bytes = await response.Content.ReadAsByteArrayAsync();
                            PostPrivateSyncReply(web, id, true, new
                            {
                                status = status,
                                ok = response.IsSuccessStatusCode,
                                bodyBase64 = Convert.ToBase64String(bytes),
                                contentType = response.Content.Headers.ContentType != null ? response.Content.Headers.ContentType.MediaType : "application/octet-stream"
                            }, null);
                        }
                        else
                        {
                            var text = await response.Content.ReadAsStringAsync();
                            PostPrivateSyncReply(web, id, true, new
                            {
                                status = status,
                                ok = response.IsSuccessStatusCode,
                                bodyText = text
                            }, null);
                        }
                    }
                }
                return true;
            }

            PostPrivateSyncReply(web, id, false, null, "未知的私有云同步操作：" + action);
            return true;
        }
        catch (Exception ex)
        {
            PostPrivateSyncReply(web, id, false, null, ex.Message);
            return true;
        }
    }
}
