/**
 * [INPUT]: 接收工作台 WebView2 发起的 donote-ai-chat 流式问答请求，并从本机 DPAPI 存储解析模型密钥。
 * [OUTPUT]: 在宿主进程内代持 Authorization 密钥完成 SSE 流式对话，向渲染端推送增量文本与完成状态。
 * [POS]: WorkspaceWindow 大模型对话隔离代理分部类，确保明文 API Key 永不进入 WebView2 渲染进程内存。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed partial class WorkspaceWindow
{
    private static HttpClient CreateAiChatHttpClient()
    {
        try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; } catch { }
        return new HttpClient(new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false
        }) { Timeout = TimeSpan.FromMinutes(3) };
    }

    private static readonly HttpClient aiChatClient = CreateAiChatHttpClient();
    private readonly JavaScriptSerializer aiChatJson = new JavaScriptSerializer { MaxJsonLength = 36 * 1024 * 1024, RecursionLimit = 28 };
    private readonly ConcurrentDictionary<string, CancellationTokenSource> activeAiChats =
        new ConcurrentDictionary<string, CancellationTokenSource>(StringComparer.Ordinal);

    private bool ResolveHostAiChatCredentials(string scene, string profileId, out string baseUrl, out string model, out string apiKey)
    {
        baseUrl = "";
        model = "";
        apiKey = "";
        var resolved = ResolveHubScenarioConfigInternal(LoadAiHubSettings(), string.IsNullOrEmpty(scene) ? "reader" : scene, true);
        if (resolved != null)
        {
            baseUrl = Convert.ToString(resolved["baseUrl"]) ?? "";
            model = Convert.ToString(resolved["model"]) ?? "";
            apiKey = Convert.ToString(resolved["key"]) ?? "";
            if (!string.IsNullOrWhiteSpace(baseUrl) && !string.IsNullOrWhiteSpace(model))
                return true;
        }
        Guid parsedProfile;
        if (!string.IsNullOrEmpty(profileId) && Guid.TryParse(profileId, out parsedProfile))
        {
            var path = Path.Combine(dataRoot, "AiModelServices", parsedProfile.ToString("D") + ".bin");
            if (File.Exists(path))
            {
                var clear = ProtectedData.Unprotect(File.ReadAllBytes(path), ModelCredentialEntropy, DataProtectionScope.CurrentUser);
                var cfg = new JavaScriptSerializer { MaxJsonLength = 16000, RecursionLimit = 8 }
                    .Deserialize<AiModelServiceConfig>(Encoding.UTF8.GetString(clear));
                ValidateAiModelConfig(cfg);
                baseUrl = cfg.baseUrl;
                model = cfg.model;
                apiKey = cfg.key ?? "";
                return true;
            }
        }
        return false;
    }

    private bool HandleAiChatMessage(CoreWebView2 web, string rawJson)
    {
        if (rawJson.IndexOf("\"donote-ai-chat\"", StringComparison.Ordinal) < 0) return false;
        Dictionary<string, object> req;
        try { req = aiChatJson.Deserialize<Dictionary<string, object>>(rawJson); }
        catch { return false; }
        if (req == null || ReadObjString(req, "type") != "donote-ai-chat") return false;
        Guid parsedId;
        var id = ReadObjString(req, "id");
        if (!Guid.TryParse(id, out parsedId)) return true;
        var action = ReadObjString(req, "action");
        if (action == "cancel")
        {
            CancellationTokenSource existing;
            if (activeAiChats.TryRemove(id, out existing))
            {
                try { existing.Cancel(); } catch { }
                existing.Dispose();
            }
            return true;
        }
        if (action != "start") return true;

        var scene = ReadObjString(req, "scene");
        var profileId = ReadObjString(req, "profileId");
        object messagesObj;
        if (!req.TryGetValue("messages", out messagesObj) || !(messagesObj is ArrayList))
        {
            PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = 400, error = "对话消息格式无效。" });
            return true;
        }
        var cts = new CancellationTokenSource(TimeSpan.FromSeconds(130));
        CancellationTokenSource prev;
        if (activeAiChats.TryRemove(id, out prev))
        {
            try { prev.Cancel(); } catch { }
            prev.Dispose();
        }
        activeAiChats[id] = cts;
        var unused = StreamAiChatAsync(web, id, scene, profileId, (ArrayList)messagesObj, cts);
        return true;
    }

    private async Task StreamAiChatAsync(CoreWebView2 web, string id, string scene, string profileId, ArrayList messages, CancellationTokenSource cts)
    {
        try
        {
            string baseUrl, model, apiKey;
            if (!ResolveHostAiChatCredentials(scene, profileId, out baseUrl, out model, out apiKey))
            {
                PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = 400, error = "请先在 AI 服务商中心配置模型与密钥。" });
                return;
            }
            Uri parsedUri;
            if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out parsedUri) ||
                (parsedUri.Scheme != "https" && (parsedUri.Scheme != "http" || !parsedUri.IsLoopback)) ||
                parsedUri.UserInfo.Length != 0)
            {
                PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = 400, error = "AI 服务地址无效；远程地址须使用 HTTPS。" });
                return;
            }
            var endpoint = NormalizeOpenAiChatUrl(baseUrl);
            using (var httpReq = new HttpRequestMessage(HttpMethod.Post, endpoint))
            {
                httpReq.Headers.TryAddWithoutValidation("User-Agent", "DoNote-Desktop/1.0");
                if (!string.IsNullOrEmpty(apiKey) && apiKey != "local")
                    httpReq.Headers.Add("Authorization", "Bearer " + apiKey);
                var bodyJson = aiChatJson.Serialize(new
                {
                    model = model,
                    stream = true,
                    messages = messages
                });
                httpReq.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");

                using (var response = await aiChatClient.SendAsync(httpReq, HttpCompletionOption.ResponseHeadersRead, cts.Token))
                {
                    var code = (int)response.StatusCode;
                    if (!response.IsSuccessStatusCode)
                    {
                        PostWorkspaceMessage(web, new
                        {
                            type = "donote-ai-chat-done",
                            id,
                            status = code,
                            error = "服务返回 HTTP " + code + "，请检查地址、模型、额度或密钥。"
                        });
                        return;
                    }
                    var mediaType = response.Content.Headers.ContentType != null
                        ? (response.Content.Headers.ContentType.MediaType ?? "")
                        : "";
                    if (mediaType.IndexOf("text/event-stream", StringComparison.OrdinalIgnoreCase) < 0)
                    {
                        var plainJson = await response.Content.ReadAsStringAsync();
                        var singleContent = ExtractChatPiece(plainJson, false);
                        PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = code, content = singleContent });
                        return;
                    }
                    var full = new StringBuilder();
                    var lastPushTicks = 0L;
                    using (var stream = await response.Content.ReadAsStreamAsync())
                    using (var reader = new StreamReader(stream, Encoding.UTF8))
                    {
                        while (!reader.EndOfStream)
                        {
                            cts.Token.ThrowIfCancellationRequested();
                            var line = await reader.ReadLineAsync();
                            if (line == null) break;
                            var trimmed = line.Trim();
                            if (!trimmed.StartsWith("data:", StringComparison.Ordinal)) continue;
                            var payload = trimmed.Substring(5).Trim();
                            if (payload.Length == 0 || payload == "[DONE]") continue;
                            var piece = ExtractChatPiece(payload, true);
                            if (!string.IsNullOrEmpty(piece))
                            {
                                full.Append(piece);
                                var nowTicks = DateTime.UtcNow.Ticks;
                                if (nowTicks - lastPushTicks >= TimeSpan.FromMilliseconds(45).Ticks)
                                {
                                    lastPushTicks = nowTicks;
                                    PostWorkspaceMessage(web, new { type = "donote-ai-chat-delta", id, content = full.ToString() });
                                }
                            }
                        }
                    }
                    PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = code, content = full.ToString() });
                }
            }
        }
        catch (OperationCanceledException)
        {
            PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = 499, cancelled = true, error = "请求已停止或超时。" });
        }
        catch (Exception ex)
        {
            PostWorkspaceMessage(web, new { type = "donote-ai-chat-done", id, status = 502, error = "连接失败：" + ex.Message });
        }
        finally
        {
            CancellationTokenSource removed;
            if (activeAiChats.TryRemove(id, out removed) && ReferenceEquals(removed, cts))
                cts.Dispose();
        }
    }

    private string ExtractChatPiece(string jsonText, bool preferDelta)
    {
        try
        {
            var root = aiChatJson.Deserialize<Dictionary<string, object>>(jsonText);
            if (root == null || !root.ContainsKey("choices")) return "";
            var choices = root["choices"] as ArrayList;
            if (choices == null || choices.Count == 0) return "";
            var first = choices[0] as Dictionary<string, object>;
            if (first == null) return "";
            Dictionary<string, object> holder = null;
            if (preferDelta && first.ContainsKey("delta"))
                holder = first["delta"] as Dictionary<string, object>;
            if (holder == null && first.ContainsKey("message"))
                holder = first["message"] as Dictionary<string, object>;
            if (holder == null || !holder.ContainsKey("content") || holder["content"] == null) return "";
            return Convert.ToString(holder["content"]) ?? "";
        }
        catch
        {
            return "";
        }
    }
}
