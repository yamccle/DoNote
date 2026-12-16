/*
 * [INPUT]: 接收工作台私有云服务器同步消息（type="private-sync"），读取 Data/PrivateSync.bin 加密配置。
 * [OUTPUT]: 提供 DPAPI 加密凭据持久化（支持账号密码会话与 Bearer 令牌双模式）、零知识登录/登出与健康探测代理、原生 HttpClient 同步代理及 C# 侧会话自动续签助手。
 * [POS]: Windows 宿主私有云同步安全边界，与 sync-foundation.js、sync-realtime.js 及 ThemePackSync.cs 协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed class PrivateSyncConfigData
{
    public string endpoint { get; set; }
    public string authMode { get; set; }
    public string username { get; set; }
    public string token { get; set; }
    public string passphrase { get; set; }
    public string sessionExpiresAt { get; set; }
    public string deviceId { get; set; }
    public string deviceName { get; set; }
    public bool autoSync { get; set; }
    public string policyJson { get; set; }
}

internal sealed partial class WorkspaceWindow
{
    private static readonly byte[] PrivateSyncEntropy = Encoding.UTF8.GetBytes("DoNote.PrivateSync.v1");
    private static readonly HttpClient PrivateSyncHttp = CreatePrivateSyncHttpClient();
    private readonly JavaScriptSerializer privateSyncJson = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    private readonly object privateSyncProxyLock = new object();
    private HttpListener privateSyncProxy;
    private string privateSyncProxyUrl;
    private string privateSyncProxyKey;

    private void EnsurePrivateSyncProxy(out string url, out string key)
    {
        lock (privateSyncProxyLock)
        {
            if (privateSyncProxy != null && privateSyncProxy.IsListening)
            {
                url = privateSyncProxyUrl;
                key = privateSyncProxyKey;
                return;
            }
            int port;
            var probe = new TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            port = ((IPEndPoint)probe.LocalEndpoint).Port;
            probe.Stop();

            var bytes = new byte[24];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            var sb = new StringBuilder(bytes.Length * 2);
            for (int i = 0; i < bytes.Length; i++) sb.Append(bytes[i].ToString("x2"));

            privateSyncProxyKey = sb.ToString();
            privateSyncProxyUrl = "http://127.0.0.1:" + port;
            privateSyncProxy = new HttpListener();
            privateSyncProxy.Prefixes.Add(privateSyncProxyUrl + "/");
            privateSyncProxy.Start();
            Task.Run(() => RunPrivateSyncProxyLoop(privateSyncProxy));
            url = privateSyncProxyUrl;
            key = privateSyncProxyKey;
        }
    }

    private void StopPrivateSyncProxy()
    {
        lock (privateSyncProxyLock)
        {
            if (privateSyncProxy == null) return;
            try { privateSyncProxy.Stop(); privateSyncProxy.Close(); }
            catch { }
            privateSyncProxy = null;
            privateSyncProxyUrl = null;
        }
    }

    private async Task RunPrivateSyncProxyLoop(HttpListener listener)
    {
        while (listener != null && listener.IsListening)
        {
            HttpListenerContext ctx;
            try { ctx = await listener.GetContextAsync(); }
            catch { break; }
            var captured = ctx;
            var _ = Task.Run(() => HandlePrivateSyncProxyRequest(captured));
        }
    }

    private static void WriteProxyCorsHeaders(HttpListenerRequest req, HttpListenerResponse resp)
    {
        var origin = req.Headers["Origin"];
        if (origin == "https://" + WorkspaceHost || (origin != null && (origin.StartsWith("http://127.0.0.1:", StringComparison.Ordinal) || origin.StartsWith("http://localhost:", StringComparison.Ordinal))))
        {
            resp.Headers["Access-Control-Allow-Origin"] = origin;
            resp.Headers["Vary"] = "Origin";
        }
        resp.Headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS";
        resp.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-DoNote-Proxy-Key, X-DoNote-Target-Base, X-DoNote-Sync-Token, X-Profile-Id, X-Blob-Category, X-DoNote-Device-Id";
        resp.Headers["Access-Control-Max-Age"] = "600";
    }

    private async Task HandlePrivateSyncProxyRequest(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var resp = ctx.Response;
        WriteProxyCorsHeaders(req, resp);
        try
        {
            if (string.Equals(req.HttpMethod, "OPTIONS", StringComparison.OrdinalIgnoreCase))
            {
                resp.StatusCode = 204;
                resp.Close();
                return;
            }
            var providedKey = req.Headers["X-DoNote-Proxy-Key"] ?? "";
            if (string.IsNullOrEmpty(privateSyncProxyKey) || !string.Equals(providedKey, privateSyncProxyKey, StringComparison.Ordinal))
            {
                resp.StatusCode = 403;
                resp.Close();
                return;
            }
            var route = req.Url != null ? req.Url.PathAndQuery : "";
            if (!route.StartsWith("/api/sync/v1/", StringComparison.Ordinal))
            {
                resp.StatusCode = 400;
                resp.Close();
                return;
            }
            var cfg = ReadPrivateSyncConfig();
            var rawBase = req.Headers["X-DoNote-Target-Base"];
            var baseUri = ValidatePrivateSyncEndpoint(string.IsNullOrWhiteSpace(rawBase) ? cfg.endpoint : rawBase);
            var token = (req.Headers["X-DoNote-Sync-Token"] ?? cfg.token ?? "").Trim();
            if (baseUri == null || string.IsNullOrEmpty(token))
            {
                resp.StatusCode = 400;
                var errBytes = Encoding.UTF8.GetBytes("{\"error\":\"尚未配置私有云服务器地址或令牌。\"}");
                resp.ContentType = "application/json; charset=utf-8";
                resp.ContentLength64 = errBytes.Length;
                await resp.OutputStream.WriteAsync(errBytes, 0, errBytes.Length);
                resp.Close();
                return;
            }

            var targetUri = new Uri(baseUri, route);
            using (var msg = new HttpRequestMessage(new HttpMethod(req.HttpMethod.ToUpperInvariant()), targetUri))
            {
                msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                var profileHeader = req.Headers["X-Profile-Id"];
                if (!string.IsNullOrEmpty(profileHeader)) msg.Headers.TryAddWithoutValidation("X-Profile-Id", profileHeader);
                var catHeader = req.Headers["X-Blob-Category"];
                if (!string.IsNullOrEmpty(catHeader)) msg.Headers.TryAddWithoutValidation("X-Blob-Category", catHeader);
                var devHeader = (req.Headers["X-DoNote-Device-Id"] ?? cfg.deviceId ?? "").Trim();
                if (!string.IsNullOrEmpty(devHeader)) msg.Headers.TryAddWithoutValidation("X-DoNote-Device-Id", devHeader);

                if (req.HasEntityBody)
                {
                    var streamContent = new StreamContent(req.InputStream, 65536);
                    var ct = string.IsNullOrWhiteSpace(req.ContentType) ? "application/octet-stream" : req.ContentType;
                    MediaTypeHeaderValue parsedCt;
                    if (MediaTypeHeaderValue.TryParse(ct, out parsedCt)) streamContent.Headers.ContentType = parsedCt;
                    if (req.ContentLength64 >= 0) streamContent.Headers.ContentLength = req.ContentLength64;
                    msg.Content = streamContent;
                }

                using (var cts = new CancellationTokenSource(TimeSpan.FromMinutes(30)))
                using (var upstream = await PrivateSyncHttp.SendAsync(msg, HttpCompletionOption.ResponseHeadersRead, cts.Token))
                {
                    resp.StatusCode = (int)upstream.StatusCode;
                    if (upstream.Content != null)
                    {
                        if (upstream.Content.Headers.ContentType != null)
                            resp.ContentType = upstream.Content.Headers.ContentType.ToString();
                        if (upstream.Content.Headers.ContentLength.HasValue)
                            resp.ContentLength64 = upstream.Content.Headers.ContentLength.Value;
                        await upstream.Content.CopyToAsync(resp.OutputStream);
                    }
                }
            }
            resp.Close();
        }
        catch (Exception ex)
        {
            try
            {
                resp.StatusCode = 502;
                resp.ContentType = "application/json; charset=utf-8";
                var payload = Encoding.UTF8.GetBytes(privateSyncJson.Serialize(new { error = ex.Message }));
                resp.ContentLength64 = payload.Length;
                resp.OutputStream.Write(payload, 0, payload.Length);
                resp.Close();
            }
            catch { }
        }
    }

    private string PrivateSyncConfigPath { get { return Path.Combine(dataRoot, "PrivateSync.bin"); } }

    private static HttpClient CreatePrivateSyncHttpClient()
    {
        var handler = new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false
        };
        var client = new HttpClient(handler);
        client.Timeout = TimeSpan.FromMinutes(30);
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

    private static string ResolveEffectiveAuthMode(PrivateSyncConfigData cfg)
    {
        if (cfg == null) return "";
        var mode = (cfg.authMode ?? "").Trim().ToLowerInvariant();
        if (mode == "account" || mode == "token") return mode;
        if (!string.IsNullOrWhiteSpace(cfg.username)) return "account";
        if (!string.IsNullOrWhiteSpace(cfg.token)) return "token";
        return "";
    }

    private static bool IsHex64(string value)
    {
        if (string.IsNullOrEmpty(value) || value.Length != 64) return false;
        for (int i = 0; i < value.Length; i++)
        {
            char c = value[i];
            bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
            if (!ok) return false;
        }
        return true;
    }

    private static byte[] Pbkdf2Sha256(byte[] password, byte[] salt, int iterations, int dkLen)
    {
        int hashLen = 32;
        int blockCount = (dkLen + hashLen - 1) / hashLen;
        byte[] output = new byte[blockCount * hashLen];
        using (var hmac = new HMACSHA256(password))
        {
            byte[] saltAndIndex = new byte[salt.Length + 4];
            Buffer.BlockCopy(salt, 0, saltAndIndex, 0, salt.Length);
            for (int block = 1; block <= blockCount; block++)
            {
                saltAndIndex[salt.Length] = (byte)(block >> 24);
                saltAndIndex[salt.Length + 1] = (byte)(block >> 16);
                saltAndIndex[salt.Length + 2] = (byte)(block >> 8);
                saltAndIndex[salt.Length + 3] = (byte)block;
                byte[] u = hmac.ComputeHash(saltAndIndex);
                byte[] t = new byte[hashLen];
                Buffer.BlockCopy(u, 0, t, 0, hashLen);
                for (int i = 2; i <= iterations; i++)
                {
                    u = hmac.ComputeHash(u);
                    for (int j = 0; j < hashLen; j++) t[j] ^= u[j];
                }
                Buffer.BlockCopy(t, 0, output, (block - 1) * hashLen, hashLen);
            }
        }
        if (output.Length == dkLen) return output;
        byte[] trimmed = new byte[dkLen];
        Buffer.BlockCopy(output, 0, trimmed, 0, dkLen);
        return trimmed;
    }

    private static string ComputeWebAuthHashHex(string username, string passphrase)
    {
        string user = (username ?? "").Trim().ToLowerInvariant();
        string pass = (passphrase ?? "").Trim();
        if (string.IsNullOrEmpty(user) || string.IsNullOrEmpty(pass)) return "";
        byte[] masterKey = Pbkdf2Sha256(
            Encoding.UTF8.GetBytes("donote-e2ee-pass-v1:" + pass),
            Encoding.UTF8.GetBytes("donote-e2ee-master-salt-v1"),
            210000,
            32);
        byte[] prk;
        using (var extract = new HMACSHA256(Encoding.UTF8.GetBytes("donote-web-auth-salt-v1")))
        {
            prk = extract.ComputeHash(masterKey);
        }
        byte[] info = Encoding.UTF8.GetBytes("donote-web-auth-v1:" + user);
        byte[] expandInput = new byte[info.Length + 1];
        Buffer.BlockCopy(info, 0, expandInput, 0, info.Length);
        expandInput[info.Length] = 1;
        byte[] okm;
        using (var expand = new HMACSHA256(prk))
        {
            okm = expand.ComputeHash(expandInput);
        }
        return BitConverter.ToString(okm).Replace("-", "").ToLowerInvariant();
    }

    private async Task<string> TryRefreshAccountSessionTokenAsync(PrivateSyncConfigData cfg)
    {
        if (cfg == null) return "";
        if (ResolveEffectiveAuthMode(cfg) != "account") return "";
        if (string.IsNullOrWhiteSpace(cfg.endpoint)) return "";
        Uri baseUri = ValidatePrivateSyncEndpoint(cfg.endpoint);
        if (baseUri == null) return "";
        if (!string.IsNullOrWhiteSpace(cfg.token))
        {
            using (var rMsg = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "/api/auth/refresh")))
            {
                rMsg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", cfg.token.Trim());
                using (var rCts = new CancellationTokenSource(TimeSpan.FromSeconds(15)))
                using (var rResp = await PrivateSyncHttp.SendAsync(rMsg, HttpCompletionOption.ResponseContentRead, rCts.Token))
                {
                    string rText = await rResp.Content.ReadAsStringAsync();
                    if (rResp.IsSuccessStatusCode)
                    {
                        var rParsed = privateSyncJson.Deserialize<Dictionary<string, object>>(rText);
                        string nextExp = (PsString(rParsed, "expiresAt") ?? "").Trim();
                        if (!string.IsNullOrEmpty(nextExp))
                        {
                            cfg.sessionExpiresAt = nextExp;
                            SavePrivateSyncConfig(cfg);
                        }
                        return cfg.token.Trim();
                    }
                    if (rText.IndexOf("DEVICE_REVOKED", StringComparison.Ordinal) >= 0) return "";
                }
            }
        }
        if (string.IsNullOrWhiteSpace(cfg.username) || string.IsNullOrWhiteSpace(cfg.passphrase)) return "";
        string authHash = ComputeWebAuthHashHex(cfg.username, cfg.passphrase);
        if (!IsHex64(authHash)) return "";
        string payload = privateSyncJson.Serialize(new
        {
            username = cfg.username.Trim(),
            authHash = authHash,
            clientType = "desktop",
            deviceId = (cfg.deviceId ?? "").Trim(),
            deviceName = string.IsNullOrWhiteSpace(cfg.deviceName) ? "本机桌面工作台" : cfg.deviceName.Trim()
        });
        using (var msg = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "/api/auth/login")))
        {
            msg.Content = new StringContent(payload, Encoding.UTF8, "application/json");
            using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20)))
            using (var resp = await PrivateSyncHttp.SendAsync(msg, HttpCompletionOption.ResponseContentRead, cts.Token))
            {
                if (!resp.IsSuccessStatusCode) return "";
                string text = await resp.Content.ReadAsStringAsync();
                var parsed = privateSyncJson.Deserialize<Dictionary<string, object>>(text);
                if (parsed == null) return "";
                string newToken = (PsString(parsed, "token") ?? "").Trim();
                if (string.IsNullOrEmpty(newToken)) return "";
                cfg.token = newToken;
                cfg.sessionExpiresAt = (PsString(parsed, "expiresAt") ?? "").Trim();
                SavePrivateSyncConfig(cfg);
                return newToken;
            }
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
            if (action == "get-proxy")
            {
                string proxyUrl, proxyKey;
                EnsurePrivateSyncProxy(out proxyUrl, out proxyKey);
                PostPrivateSyncReply(web, id, true, new { proxyUrl = proxyUrl, proxyKey = proxyKey }, null);
                return true;
            }

            if (action == "load-config")
            {
                var cfg = ReadPrivateSyncConfig();
                PostPrivateSyncReply(web, id, true, new
                {
                    endpoint = cfg.endpoint ?? "",
                    authMode = ResolveEffectiveAuthMode(cfg),
                    username = cfg.username ?? "",
                    token = cfg.token ?? "",
                    passphrase = cfg.passphrase ?? "",
                    sessionExpiresAt = cfg.sessionExpiresAt ?? "",
                    deviceId = cfg.deviceId ?? "",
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
                var clearToken = PsBool(req, "clearToken", false);
                var incomingToken = (PsString(req, "token") ?? "").Trim();
                var sameEndpoint = !string.IsNullOrEmpty(normalized) && string.Equals(normalized, current.endpoint ?? "", StringComparison.OrdinalIgnoreCase);
                var effectiveToken = !string.IsNullOrEmpty(incomingToken)
                    ? incomingToken
                    : ((clearToken || string.IsNullOrEmpty(normalized)) ? "" : (sameEndpoint ? (current.token ?? "") : ""));
                var rawMode = req.ContainsKey("authMode") ? (PsString(req, "authMode") ?? "").Trim().ToLowerInvariant() : ResolveEffectiveAuthMode(current);
                if (rawMode != "account" && rawMode != "token") rawMode = string.IsNullOrEmpty(normalized) ? "" : ResolveEffectiveAuthMode(current);
                var incomingUser = req.ContainsKey("username") ? (PsString(req, "username") ?? "").Trim() : (sameEndpoint ? (current.username ?? "") : "");
                var incomingExpires = req.ContainsKey("sessionExpiresAt")
                    ? (PsString(req, "sessionExpiresAt") ?? "").Trim()
                    : ((clearToken || string.IsNullOrEmpty(effectiveToken)) ? "" : (sameEndpoint ? (current.sessionExpiresAt ?? "") : ""));
                var next = new PrivateSyncConfigData
                {
                    endpoint = normalized,
                    authMode = rawMode,
                    username = string.IsNullOrEmpty(normalized) ? "" : incomingUser,
                    token = effectiveToken,
                    passphrase = req.ContainsKey("passphrase") ? (PsString(req, "passphrase") ?? "").Trim() : (current.passphrase ?? ""),
                    sessionExpiresAt = string.IsNullOrEmpty(effectiveToken) ? "" : incomingExpires,
                    deviceId = (PsString(req, "deviceId") ?? current.deviceId ?? "").Trim(),
                    deviceName = (PsString(req, "deviceName") ?? current.deviceName ?? "").Trim(),
                    autoSync = PsBool(req, "autoSync", current.autoSync),
                    policyJson = PsString(req, "policyJson") ?? current.policyJson ?? ""
                };
                SavePrivateSyncConfig(next);
                PostPrivateSyncReply(web, id, true, new
                {
                    endpoint = next.endpoint,
                    authMode = ResolveEffectiveAuthMode(next),
                    username = next.username,
                    hasToken = !string.IsNullOrEmpty(next.token),
                    sessionExpiresAt = next.sessionExpiresAt,
                    autoSync = next.autoSync,
                    dpapiProtected = true
                }, null);
                return true;
            }

            if (action == "probe-health")
            {
                var cfg = ReadPrivateSyncConfig();
                var rawBase = PsString(req, "base");
                var baseUri = ValidatePrivateSyncEndpoint(string.IsNullOrWhiteSpace(rawBase) ? cfg.endpoint : rawBase);
                if (baseUri == null) throw new InvalidDataException("尚未配置私有云服务器地址。");
                using (var msg = new HttpRequestMessage(HttpMethod.Get, new Uri(baseUri, "/health")))
                using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10)))
                using (var response = await PrivateSyncHttp.SendAsync(msg, HttpCompletionOption.ResponseContentRead, cts.Token))
                {
                    var text = await response.Content.ReadAsStringAsync();
                    PostPrivateSyncReply(web, id, true, new
                    {
                        status = (int)response.StatusCode,
                        ok = response.IsSuccessStatusCode,
                        bodyText = text
                    }, null);
                }
                return true;
            }

            if (action == "auth-login")
            {
                var cfg = ReadPrivateSyncConfig();
                var rawBase = PsString(req, "base");
                var baseUri = ValidatePrivateSyncEndpoint(string.IsNullOrWhiteSpace(rawBase) ? cfg.endpoint : rawBase);
                if (baseUri == null) throw new InvalidDataException("尚未配置私有云服务器地址。");
                var username = (PsString(req, "username") ?? "").Trim();
                var authHash = (PsString(req, "authHash") ?? "").Trim().ToLowerInvariant();
                if (string.IsNullOrEmpty(username)) throw new InvalidDataException("请输入登录账号。");
                if (!IsHex64(authHash)) throw new InvalidDataException("零知识认证哈希格式无效。");
                var devId = (PsString(req, "deviceId") ?? cfg.deviceId ?? "").Trim();
                var devName = (PsString(req, "deviceName") ?? cfg.deviceName ?? "本机桌面工作台").Trim();
                var payload = privateSyncJson.Serialize(new { username = username, authHash = authHash, clientType = "desktop", deviceId = devId, deviceName = devName });
                using (var msg = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "/api/auth/login")))
                {
                    msg.Content = new StringContent(payload, Encoding.UTF8, "application/json");
                    using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20)))
                    using (var response = await PrivateSyncHttp.SendAsync(msg, HttpCompletionOption.ResponseContentRead, cts.Token))
                    {
                        var text = await response.Content.ReadAsStringAsync();
                        PostPrivateSyncReply(web, id, true, new
                        {
                            status = (int)response.StatusCode,
                            ok = response.IsSuccessStatusCode,
                            bodyText = text
                        }, null);
                    }
                }
                return true;
            }

            if (action == "auth-refresh")
            {
                var cfg = ReadPrivateSyncConfig();
                var rawBase = PsString(req, "base");
                var baseUri = ValidatePrivateSyncEndpoint(string.IsNullOrWhiteSpace(rawBase) ? cfg.endpoint : rawBase);
                if (baseUri == null) throw new InvalidDataException("尚未配置私有云服务器地址。");
                var token = (PsString(req, "token") ?? cfg.token ?? "").Trim();
                if (string.IsNullOrEmpty(token)) throw new InvalidDataException("尚未配置访问令牌。");
                using (var msg = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "/api/auth/refresh")))
                {
                    msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15)))
                    using (var response = await PrivateSyncHttp.SendAsync(msg, HttpCompletionOption.ResponseContentRead, cts.Token))
                    {
                        var text = await response.Content.ReadAsStringAsync();
                        PostPrivateSyncReply(web, id, true, new
                        {
                            status = (int)response.StatusCode,
                            ok = response.IsSuccessStatusCode,
                            bodyText = text
                        }, null);
                    }
                }
                return true;
            }

            if (action == "auth-logout")
            {
                var cfg = ReadPrivateSyncConfig();
                var rawBase = PsString(req, "base");
                var token = (PsString(req, "token") ?? cfg.token ?? "").Trim();
                Uri baseUri = null;
                try { baseUri = ValidatePrivateSyncEndpoint(string.IsNullOrWhiteSpace(rawBase) ? cfg.endpoint : rawBase); }
                catch { }
                if (baseUri != null && !string.IsNullOrEmpty(token) && (token.StartsWith("ws_", StringComparison.Ordinal) || token.StartsWith("as_", StringComparison.Ordinal)))
                {
                    try
                    {
                        using (var msg = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, "/api/auth/logout")))
                        {
                            msg.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                            using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5)))
                            using (var _ = await PrivateSyncHttp.SendAsync(msg, HttpCompletionOption.ResponseHeadersRead, cts.Token)) { }
                        }
                    }
                    catch { }
                }
                cfg.token = "";
                cfg.sessionExpiresAt = "";
                if (PsBool(req, "clearPassphrase", false)) cfg.passphrase = "";
                SavePrivateSyncConfig(cfg);
                PostPrivateSyncReply(web, id, true, new { ok = true }, null);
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
                if (methodName != "GET" && methodName != "POST" && methodName != "PUT" && methodName != "DELETE")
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
                    var devHeader = (PsString(req, "deviceId") ?? cfg.deviceId ?? "").Trim();
                    if (!string.IsNullOrEmpty(devHeader))
                        message.Headers.TryAddWithoutValidation("X-DoNote-Device-Id", devHeader);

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

                    using (var cts = new CancellationTokenSource(TimeSpan.FromMinutes(30)))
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
