/**
 * [INPUT]: 已核验工作台消息、宿主数据根目录
 * [OUTPUT]: 随机任务目录、NDJSON 进度、合并静态配图、取消和延迟回收
 * [POS]: WorkspaceWindow 网页采集二进制传输层
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

internal sealed partial class WorkspaceWindow
{
    private string captureRoot, activeCapture;
    private void InitializeCaptureStage(CoreWebView2 web)
    {
        captureRoot = Path.Combine(dataRoot, "web-capture-stage");
        Directory.CreateDirectory(captureRoot);
        web.SetVirtualHostNameToFolderMapping("capture.yams-one.example", captureRoot, CoreWebView2HostResourceAccessKind.Allow);
        foreach (var dir in new DirectoryInfo(captureRoot).GetDirectories())
        {
            Guid id;
            if (Guid.TryParseExact(dir.Name, "N", out id) && dir.LastWriteTimeUtc < DateTime.UtcNow.AddDays(-1))
                CleanupCapture(dir.Name);
        }
    }

    private async void CleanupCapture(string jobId)
    {
        Guid id;
        if (!Guid.TryParseExact(jobId, "N", out id)) return;
        string path = Path.Combine(captureRoot, id.ToString("N"));
        foreach (int delay in new[] { 0, 100, 400, 1200 })
        {
            await Task.Delay(delay);
            try
            {
                await Task.Run(() => { if (Directory.Exists(path)) Directory.Delete(path, true); });
                return;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    private static void MergeStaticAssets(string source, string destination)
    {
        var json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024, RecursionLimit = 12 };
        string manifest = Path.Combine(destination, "manifest.json");
        var rendered = json.Deserialize<Dictionary<string,object>>(File.ReadAllText(manifest));
        var original = json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(source,"manifest.json")));
        var files = new List<object>();
        var urls = new HashSet<string>(StringComparer.Ordinal);
        foreach (Dictionary<string,object> item in (System.Collections.IEnumerable)rendered["assets"])
        {
            files.Add(item);
            urls.Add((string)item["url"]);
        }
        foreach (Dictionary<string,object> item in (System.Collections.IEnumerable)original["assets"])
        {
            if (files.Count >= 150) break;
            if ((string)item["kind"] != "image" || !urls.Add((string)item["url"])) continue;
            string name = (string)item["file"];
            if (!System.Text.RegularExpressions.Regex.IsMatch(name, @"\Aitem-[0-9]+\.bin\z")) continue;
            File.Copy(Path.Combine(source,name),Path.Combine(destination,name));
            files.Add(item);
        }
        rendered["assets"] = files;
        File.WriteAllText(manifest,json.Serialize(rendered),new UTF8Encoding(false));
    }

    private async Task HandleWebCapture(CoreWebView2 web, string requestJson)
    {
        if (requestJson.Length > 50000) return;
        Dictionary<string,object> request;
        var serializer = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 8 };
        try { request = serializer.Deserialize<Dictionary<string,object>>(requestJson); }
        catch (ArgumentException) { return; }
        catch (InvalidOperationException) { return; }
        object type, identifier, value;
        Guid id;
        if (request == null || !request.TryGetValue("type", out type)) return;
        if ((string)type == "capture-clear-login") { await ClearWebLogin(web); return; }
        if ((string)type == "capture-cleanup"  && request.TryGetValue("jobId", out value))
        {
            CleanupCapture(value as string);
            return;
        }
        if (!request.TryGetValue("id", out identifier) || !Guid.TryParse(identifier as string, out id)) return;
        if ((string)type == "capture-cancel" && activeCapture == id.ToString()) { if (captureCancellation != null) captureCancellation.Cancel(); StopWebCapture(); return; }
        if ((string)type != "capture-web-article") return;
        if (activeCapture != null)
        {
            PostWorkspaceMessage(web, new { type = "error", id = identifier, error = "另一个网页正在收藏。" });
            return;
        }
        activeCapture = id.ToString();
        captureCancellation = new System.Threading.CancellationTokenSource(90000);
        string jobId = Guid.NewGuid().ToString("N");
        bool delivered = false;
        try
        {
            string path = Directory.CreateDirectory(Path.Combine(captureRoot, jobId)).FullName;
            bool cache = !request.TryGetValue("cacheAssets",out value) || !Object.Equals(value,false);
            if (request.TryGetValue("render",out value) && Object.Equals(value,true))
            {
                PostWorkspaceMessage(web,new {type="progress",id=identifier,phase="browser",done=1,total=50,failed=0});
                await RenderCapture(web,(string)request["url"],path,cache,captureCancellation.Token,null,(done,total) =>
                    PostWorkspaceMessage(web,new {type="progress",id=identifier,phase="browser",done,total,failed=0}));
                PostWorkspaceMessage(web,new {type="done",id=identifier,jobId,manifestUrl="https://capture.yams-one.example/"+jobId+"/manifest.json"});
                delivered = true;
                return;
            }
            request["jobDir"] = path;
            request["jobId"] = jobId;
            string program = AppDomain.CurrentDomain.BaseDirectory;
            string worker = Path.Combine(program, "ai-bridge", "workers", "web-fetch.mjs");
            var info = new ProcessStartInfo(Path.Combine(program, "ai-bridge", "node.exe"), "\"" + worker + "\"")
            {
                WorkingDirectory = program, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
            };
            foreach (var variable in new[] { "NODE_OPTIONS", "NODE_PATH", "NODE_USE_ENV_PROXY", "NODE_TLS_REJECT_UNAUTHORIZED" })
                info.EnvironmentVariables.Remove(variable);
            using (var process = new Process { StartInfo = info })
            {
                captureProcess = process;
                try
                {
                    if (!process.Start()) throw new InvalidOperationException();
                    ProcessSupervisor.Attach(process);
                    var bytes = Encoding.UTF8.GetBytes(serializer.Serialize(request));
                    await process.StandardInput.BaseStream.WriteAsync(bytes, 0, bytes.Length);
                    process.StandardInput.Close();
                    var deadline = Task.Delay(49000);
                    while (!IsDisposed && !Disposing)
                    {
                        var read = process.StandardOutput.ReadLineAsync();
                        if (await Task.WhenAny(read, deadline) != read) throw new TimeoutException();
                        string line = await read;
                        if (String.IsNullOrEmpty(line) || line.Length > 50000) throw new IOException();
                        var message = serializer.Deserialize<Dictionary<string,object>>(line);
                        if (web.Source != WorkspaceUrl) return;
                        if (message.ContainsKey("fallbackRecommended") && (string)message["fallbackRecommended"]=="webview2")
                        {
                            string alternate = Guid.NewGuid().ToString("N");
                            try
                            {
                                string folder = Directory.CreateDirectory(Path.Combine(captureRoot,alternate)).FullName;
                                PostWorkspaceMessage(web,new {type="progress",id=identifier,phase="browser",done=1,total=50,failed=0});
                                var repair = request.TryGetValue("assets",out value) ? value as System.Collections.IEnumerable : null;
                                await RenderCapture(web,(string)request["url"],folder,cache,captureCancellation.Token,repair,(done,total) =>
                                    PostWorkspaceMessage(web,new {type="progress",id=identifier,phase="browser",done,total,failed=0}));
                                if (cache && (string)message["type"]=="done")
                                    await Task.Run(() => MergeStaticAssets(path,folder));
                                captureCancellation.Token.ThrowIfCancellationRequested();
                                PostWorkspaceMessage(web,new {type="done",id=identifier,jobId=alternate,manifestUrl="https://capture.yams-one.example/"+alternate+"/manifest.json"});
                                return;
                            }
                            catch (Exception ex)
                            {
                                CleanupCapture(alternate);
                                if ((string)message["type"]=="error" && !captureCancellation.IsCancellationRequested)
                                {
                                    PostWorkspaceMessage(web,new {type="error",id=identifier,error="浏览器采集失败。"+ex.Message});
                                    return;
                                }
                                captureCancellation.Token.ThrowIfCancellationRequested();
                                // An incomplete L1 archive is still usable if browser rendering failed.
                            }
                        }
                        web.PostWebMessageAsJson(line);
                        if ((string)message["type"] == "progress") continue;
                        delivered = (string)message["type"] == "done";
                        return;
                    }
                }
                finally { StopWebCapture(); captureProcess = null; }
            }
        }
        catch (Exception)
        {
            if (!IsDisposed && !Disposing)
                PostWorkspaceMessage(web, new { type = "error", id = identifier, error = "网页读取失败、取消或超时。" });
        }
        finally { captureCancellation.Dispose(); captureCancellation = null; activeCapture = null; if (!delivered) CleanupCapture(jobId); }
    }
}
