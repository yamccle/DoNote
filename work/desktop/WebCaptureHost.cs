/**
 * [INPUT]: 公网 URL、工作台环境、隔离任务目录与可选进度回调
 * [OUTPUT]: 静音无痕渲染、登录窗口响应缓存、URL 锚点归一化、MIME 魔数嗅探、多策略 Referer 补图与 A4 PDF 清单
 * [POS]: WorkspaceWindow WebView2 采集引擎
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class WorkspaceWindow
{
    private CancellationTokenSource captureCancellation;
    private static readonly UTF8Encoding CaptureUtf8 = new UTF8Encoding(false);

    internal static string StripUrlFragment(string url)
    {
        if (string.IsNullOrEmpty(url)) return "";
        int hash = url.IndexOf('#');
        return hash >= 0 ? url.Substring(0, hash) : url;
    }

    internal static string SniffImageMime(string rawMime, byte[] buffer, int count)
    {
        string mime = (rawMime ?? "").Split(';')[0].Trim().ToLowerInvariant();
        if (mime == "image/jpg" || mime == "image/pjpeg") mime = "image/jpeg";
        else if (mime == "image/x-png") mime = "image/png";
        if (Regex.IsMatch(mime, @"^image/(?:jpeg|png|gif|avif|webp|svg\+xml)$")) return mime;
        if (buffer == null || count < 4) return null;
        if (count >= 8 && buffer[0] == 0x89 && buffer[1] == 0x50 && buffer[2] == 0x4E && buffer[3] == 0x47
            && buffer[4] == 0x0D && buffer[5] == 0x0A && buffer[6] == 0x1A && buffer[7] == 0x0A) return "image/png";
        if (buffer[0] == 0xFF && buffer[1] == 0xD8 && buffer[2] == 0xFF) return "image/jpeg";
        if (buffer[0] == 0x47 && buffer[1] == 0x49 && buffer[2] == 0x46 && buffer[3] == 0x38) return "image/gif";
        if (count >= 12 && buffer[0] == 0x52 && buffer[1] == 0x49 && buffer[2] == 0x46 && buffer[3] == 0x46
            && buffer[8] == 0x57 && buffer[9] == 0x45 && buffer[10] == 0x42 && buffer[11] == 0x50) return "image/webp";
        if (count >= 12 && buffer[4] == 0x66 && buffer[5] == 0x74 && buffer[6] == 0x79 && buffer[7] == 0x70)
        {
            string brand = Encoding.ASCII.GetString(buffer, 8, 4);
            if (brand == "avif" || brand == "avis" || brand == "mif1") return "image/avif";
        }
        int headLen = Math.Min(count, 512);
        string text = Encoding.UTF8.GetString(buffer, 0, headLen).TrimStart('\uFEFF', ' ', '\t', '\r', '\n');
        if (text.StartsWith("<svg", StringComparison.OrdinalIgnoreCase)
            || (text.StartsWith("<?xml", StringComparison.OrdinalIgnoreCase) && text.IndexOf("<svg", StringComparison.OrdinalIgnoreCase) >= 0))
            return "image/svg+xml";
        return null;
    }

    private static bool MaybeImageContentType(string rawMime)
    {
        string mime = (rawMime ?? "").Split(';')[0].Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(mime) || mime == "application/octet-stream" || mime == "binary/octet-stream") return true;
        return mime.StartsWith("image/", StringComparison.Ordinal);
    }

    // Only WebView2 inherits Windows proxy settings. Never allow these IPs in direct HTTP clients.
    private static bool ProxyVirtualHost(string url)
    {
        Uri uri;
        if (!DesktopDiagnostics.IsPublicWebAddressSyntax(url, out uri)) return false;
        try
        {
            var host = uri.IdnHost.TrimEnd('.');
            if (Regex.IsMatch(host, @"(^|\.)(sslip\.io|nip\.io|localtest\.me|lvh\.me)$", RegexOptions.IgnoreCase)) return false;
            var proxy = WebRequest.GetSystemWebProxy();
            if (proxy.IsBypassed(uri) || !proxy.GetProxy(uri).IsLoopback) return false;
            var entries = Dns.GetHostAddresses(host);
            foreach (var ip in entries)
            {
                var b = ip.GetAddressBytes();
                if (b.Length != 4 || b[0] != 198 || (b[1] != 18 && b[1] != 19)) return false;
            }
            return entries.Length > 0;
        }
        catch (Exception) { return false; }
    }
    private static async Task<Uri> VerifyCaptureAddress(string url)
    {
        try { return await DesktopDiagnostics.VerifyPublicWebAddressAsync(url); }
        catch (ArgumentException)
        {
            if (ProxyVirtualHost(url)) return new Uri(url);
            throw;
        }
    }
    private static bool CaptureHostAllowed(string url)
    {
        return DesktopDiagnostics.CheckPublicHostCachedOrResolve(url) || ProxyVirtualHost(url);
    }
    private static void RestrictCapture(CoreWebView2 live, bool allowInlineDocument = false)
    {
        live.IsMuted = true;
        live.Settings.IsWebMessageEnabled = false;
        live.Settings.AreHostObjectsAllowed = false;
        live.Settings.AreDevToolsEnabled = false;
        live.Settings.IsPasswordAutosaveEnabled = false;
        live.Settings.IsGeneralAutofillEnabled = false;
        live.Settings.AreDefaultScriptDialogsEnabled = false;
        live.ScriptDialogOpening += (s, e) => { };
        live.NewWindowRequested += (s, e) => { e.Handled = true; };
        live.PermissionRequested += (s, e) => { e.State = CoreWebView2PermissionState.Deny; };
        live.DownloadStarting += (s, e) => { e.Cancel = true; e.Handled = true; };
        live.NavigationStarting += (s, e) =>
        {
            if (e.Uri == "about:blank") return;
            if (allowInlineDocument && e.Uri.StartsWith("data:text/html", StringComparison.OrdinalIgnoreCase)) return;
            if (!CaptureHostAllowed(e.Uri)) e.Cancel = true;
        };
        live.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        live.WebResourceRequested += async (s, e) =>
        {
            string url = e.Request.Uri;
            if (url.StartsWith("data:", StringComparison.OrdinalIgnoreCase) || url.StartsWith("blob:", StringComparison.OrdinalIgnoreCase)) return;
            using (var deferral = e.GetDeferral())
            {
                try
                {
                    bool allowed = await Task.Run(() => CaptureHostAllowed(url));
                    if (!allowed || Regex.IsMatch(url, @"^https?://(?:[^/]+\.)?(?:doubleclick\.net|googletagmanager\.com|google-analytics\.com|hm\.baidu\.com)/", RegexOptions.IgnoreCase))
                        e.Response = live.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "");
                }
                catch (ObjectDisposedException) { }
                catch (InvalidOperationException) { }
                catch (System.Runtime.InteropServices.COMException) { }
            }
        };
    }

    private sealed class RenderedImages
    {
        private readonly string folder;
        private readonly Dictionary<string, Task<string[]>> responses = new Dictionary<string, Task<string[]>>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> redirects = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly SemaphoreSlim slots = new SemaphoreSlim(12);
        internal RenderedImages(CoreWebView2 live, string path)
        {
            folder = path;
            live.WebResourceResponseReceived += (s, e) =>
            {
                try
                {
                    string rawUrl = e.Request.Uri;
                    if (!rawUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                        && !rawUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return;
                    string url = StripUrlFragment(rawUrl);
                    if (e.Response.StatusCode >= 300 && e.Response.StatusCode < 400 && redirects.Count < 800)
                    {
                        if (e.Response.Headers.Contains("Location"))
                        {
                            Uri target;
                            if (Uri.TryCreate(new Uri(url), e.Response.Headers.GetHeader("Location"), out target))
                                redirects[url] = StripUrlFragment(target.AbsoluteUri);
                        }
                        return;
                    }
                    if (responses.Count >= 400 || responses.ContainsKey(url) || e.Response.StatusCode != 200) return;
                    string rawMime = e.Response.Headers.Contains("Content-Type") ? e.Response.Headers.GetHeader("Content-Type") : "";
                    if (!MaybeImageContentType(rawMime)) return;
                    var contentTask = e.Response.GetContentAsync();
                    responses[url] = Save(contentTask, rawMime);
                }
                catch (Exception) { }
            };
        }
        private async Task<string[]> Save(Task<Stream> contentTask, string rawMime)
        {
            string file = Guid.NewGuid().ToString("N") + ".bin";
            string fullPath = Path.Combine(folder, file);
            await slots.WaitAsync();
            try
            {
                using (var input = await contentTask)
                {
                    if (input == null) return null;
                    var buffer = new byte[65536];
                    int firstRead = await input.ReadAsync(buffer, 0, buffer.Length);
                    if (firstRead <= 0) return null;
                    string mime = SniffImageMime(rawMime, buffer, firstRead);
                    if (mime == null) return null;
                    using (var output = new FileStream(fullPath, FileMode.CreateNew, FileAccess.Write, FileShare.Read, 65536, true))
                    {
                        await output.WriteAsync(buffer, 0, firstRead);
                        int length;
                        while ((length = await input.ReadAsync(buffer, 0, buffer.Length)) > 0)
                        {
                            if (output.Length + length > 8 * 1024 * 1024)
                            {
                                output.Close();
                                TryDeleteFile(fullPath);
                                return null;
                            }
                            await output.WriteAsync(buffer, 0, length);
                        }
                    }
                    return new[] { file, mime };
                }
            }
            catch (Exception)
            {
                TryDeleteFile(fullPath);
                return null;
            }
            finally { slots.Release(); }
        }
        private static void TryDeleteFile(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch (Exception) { }
        }

        internal async Task Export(CoreWebView2 live, string destination, bool pdf, bool cache, CancellationToken token, string repairPage = null, Action<int, int> onProgress = null)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 110 * 1024 * 1024 };
            var source = await VerifyCaptureAddress(repairPage ?? live.Source);
            const string selector = "#js_content,#content_views,.Post-RichText,.RichContent-inner,.markdown-body,.article-holder,article,main,[role=main]";
            string scroll = "0";
            if (repairPage != null)
            {
                var repairUntil = DateTime.UtcNow.AddSeconds(14);
                while (DateTime.UtcNow < repairUntil && !token.IsCancellationRequested)
                {
                    string status = await live.ExecuteScriptAsync("window.__dnRepairState ? JSON.stringify(window.__dnRepairState) : '{\"done\":0,\"total\":1,\"finished\":false}'");
                    try
                    {
                        var st = serializer.Deserialize<Dictionary<string, object>>(serializer.Deserialize<string>(status));
                        int doneCount = Convert.ToInt32(st["done"]);
                        int totalCount = Math.Max(1, Convert.ToInt32(st["total"]));
                        if (onProgress != null) onProgress(doneCount, totalCount);
                        if (Convert.ToBoolean(st["finished"])) break;
                    }
                    catch (Exception) { }
                    await Task.Delay(250, token);
                }
                await Task.Delay(300, token);
            }
            else
            {
                var until = DateTime.UtcNow.AddSeconds(14);
                scroll = await live.ExecuteScriptAsync("window.scrollY");
                await live.ExecuteScriptAsync("window.scrollTo(0,0)");
                for (int i = 0; i < 45 && DateTime.UtcNow < until; i++)
                {
                    if (onProgress != null) onProgress(Math.Min(i + 1, 45), 50);
                    await Task.Delay(240, token);
                    string end = await live.ExecuteScriptAsync("(()=>{const el=document.querySelector('" + selector +
                        "')||document.body;if(el.getBoundingClientRect().bottom<=innerHeight+2)return true;scrollBy(0,Math.max(360,innerHeight*.85));return false})()");
                    if (end == "true") break;
                }
                await live.ExecuteScriptAsync(@"(()=>{
                  const root=document.querySelector('" + selector + @"')||document.body;
                  for(const img of root.querySelectorAll('img')){
                    const ds=img.getAttribute('data-src')||img.getAttribute('data-actualsrc')||img.getAttribute('data-original')||img.getAttribute('data-lazy-src')||img.getAttribute('data-echo');
                    if(ds&&/^https?:\/\//i.test(ds)&&(!img.currentSrc||/^data:/i.test(img.currentSrc)||(!img.complete&&!img.src))){
                      img.removeAttribute('loading');img.src=ds;
                    }
                  }
                })()");
                var settleUntil = DateTime.UtcNow.AddSeconds(3.5);
                while (DateTime.UtcNow < settleUntil && !token.IsCancellationRequested)
                {
                    string pendingImgs = await live.ExecuteScriptAsync("(()=>{const root=document.querySelector('" + selector +
                        "')||document.body;return [...root.querySelectorAll('img')].filter(i=>/^https?:/.test(i.currentSrc||i.src||'')&&!i.complete).length})()");
                    if (pendingImgs == "0") break;
                    await Task.Delay(250, token);
                }
                if (onProgress != null) onProgress(48, 50);
            }
            string script = @"(()=>{
              const strip=u=>{const s=String(u||'');const h=s.indexOf('#');return h>=0?s.slice(0,h):s};
              const root=document.querySelector('" + selector + @"')||document.body;
              const copy=document.documentElement.cloneNode(true), nodes=[...copy.querySelectorAll('*')], pairs=[];
              document.documentElement.querySelectorAll('*').forEach((n,i)=>{
               if(!root.contains(n)||!nodes[i])return;
               const item=nodes[i];
               if(n.tagName==='IMG'){
                const raw=n.currentSrc||n.getAttribute('src')||n.getAttribute('data-src')||n.getAttribute('data-actualsrc')||n.getAttribute('data-original')||n.getAttribute('data-lazy-src')||n.getAttribute('data-echo')||'';
                const clean=strip(raw);
                if(/^https?:/.test(clean)){
                 const orig=strip(n.getAttribute('data-origin')||clean);
                 for(const a of ['data-src','data-actualsrc','data-original','data-lazy-src','data-echo','srcset'])item.removeAttribute(a);
                 item.setAttribute('data-src',clean);
                 pairs.push(orig+'\t'+clean);
                }
               }
               const bg=/^url\(['""]?(https?:[^'"")]+)/.exec(getComputedStyle(n).backgroundImage);
               if(bg){const cleanBg=strip(bg[1]);item.style.backgroundImage='url('+JSON.stringify(cleanBg)+')';pairs.push(cleanBg+'\t'+cleanBg)}
              });
              copy.querySelectorAll('script:not([type^=""math/tex""]),iframe').forEach(n=>n.remove());
              return [copy.outerHTML.slice(0,20000000),...new Set(pairs.slice(0,600))];
            })()";
            var doc = serializer.Deserialize<string[]>(await live.ExecuteScriptAsync(script));
            if (doc == null || doc.Length == 0 || doc[0].Length >= 20000000) throw new IOException("渲染页面无效或过大。");
            var files = new List<object>();
            var seenUrls = new HashSet<string>(StringComparer.Ordinal);
            var timeout = Task.Delay(6000, token);
            for (int i = 1; cache && i < doc.Length && files.Count < 150; i++)
            {
                string entry = doc[i];
                int tab = entry.IndexOf('\t');
                string originUrl = StripUrlFragment(tab >= 0 ? entry.Substring(0, tab) : entry);
                string actualUrl = StripUrlFragment(tab >= 0 ? entry.Substring(tab + 1) : entry);
                if (string.IsNullOrEmpty(actualUrl) || !seenUrls.Add(originUrl)) continue;
                Task<string[]> pending;
                string resolved = actualUrl, next;
                for (int hop = 0; hop < 5 && redirects.TryGetValue(resolved, out next); hop++) resolved = next;
                if (!responses.TryGetValue(resolved, out pending))
                {
                    string originResolved = originUrl;
                    for (int hop = 0; hop < 5 && redirects.TryGetValue(originResolved, out next); hop++) originResolved = next;
                    if (!responses.TryGetValue(originResolved, out pending)) continue;
                }
                if (await Task.WhenAny(pending, timeout) != pending) continue;
                var item = await pending;
                if (item == null) continue;
                if (folder != destination && !File.Exists(Path.Combine(destination, item[0]))) File.Copy(Path.Combine(folder, item[0]), Path.Combine(destination, item[0]));
                if (originUrl == actualUrl)
                    files.Add(new { url = originUrl, file = item[0], mime = item[1], kind = "image" });
                else
                    files.Add(new { url = originUrl, currentUrl = actualUrl, file = item[0], mime = item[1], kind = "image" });
            }
            token.ThrowIfCancellationRequested();
            if (pdf)
            {
                var settings = live.Environment.CreatePrintSettings();
                settings.PageWidth = 210 / 25.4;
                settings.PageHeight = 297 / 25.4;
                settings.ShouldPrintBackgrounds = true;
                if (!await live.PrintToPdfAsync(Path.Combine(destination, "reading.pdf"), settings)) throw new IOException("PDF 生成失败。");
            }
            if (repairPage == null && StripUrlFragment(source.AbsoluteUri) != StripUrlFragment(new Uri(live.Source).AbsoluteUri)) throw new IOException("页面已跳转，请重试。");
            if (repairPage == null && Regex.IsMatch(scroll, @"^\d+(\.\d+)?$")) await live.ExecuteScriptAsync("scrollTo(0," + scroll + ")");
            string manifest = serializer.Serialize(new { url = source.AbsoluteUri, engine = "webview2", assets = files, pdf, retry = repairPage != null });
            await Task.Run(() =>
            {
                File.WriteAllText(Path.Combine(destination, "page.txt"), doc[0], CaptureUtf8);
                File.WriteAllText(Path.Combine(destination, "manifest.json"), manifest, CaptureUtf8);
            });
        }
    }

    private async Task RenderCapture(CoreWebView2 web, string url, string path, bool cache, CancellationToken token, System.Collections.IEnumerable repair = null, Action<int, int> onProgress = null)
    {
        var source = await VerifyCaptureAddress(url);
        using (var form = new Form { Width = 1280, Height = 920, ShowInTaskbar = false, Opacity = 0, FormBorderStyle = FormBorderStyle.None })
        using (var view = new WebView2 { Dock = DockStyle.Fill })
        {
            form.Controls.Add(view);
            form.Show(this);
            var options = web.Environment.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "WebCaptureHidden";
            options.IsInPrivateModeEnabled = true;
            await view.EnsureCoreWebView2Async(web.Environment, options);
            var live = view.CoreWebView2;
            RestrictCapture(live, repair != null);
            var images = new RenderedImages(live, path);
            var ready = new TaskCompletionSource<bool>();
            live.NavigationCompleted += async (s, e) =>
            {
                if (e.IsSuccess) { ready.TrySetResult(true); return; }
                // A challenge response may initiate a second top-level navigation.
                if (e.HttpStatusCode == 521 || e.HttpStatusCode == 503 || e.HttpStatusCode == 403)
                    await Task.Delay(4500);
                ready.TrySetResult(false);
            };
            if (repair == null) live.Navigate(source.AbsoluteUri);
            else
            {
                var serializer = new JavaScriptSerializer { MaxJsonLength = 256 * 1024 };
                var list = new List<string>();
                foreach (object item in repair)
                {
                    Uri image;
                    if (list.Count >= 150) break;
                    string clean = StripUrlFragment(item as string);
                    if (DesktopDiagnostics.IsPublicWebAddressSyntax(clean, out image))
                        list.Add(image.AbsoluteUri);
                }
                var attempts = new Dictionary<string, int>(StringComparer.Ordinal);
                string originRef = source.GetLeftPart(UriPartial.Authority) + "/";
                live.WebResourceRequested += (s, e) =>
                {
                    string reqUrl = StripUrlFragment(e.Request.Uri);
                    if (!reqUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                        && !reqUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return;
                    int count;
                    attempts.TryGetValue(reqUrl, out count);
                    attempts[reqUrl] = count + 1;
                    // Rotate Referer strategies across retries: none -> full article URL -> site origin.
                    if (count == 0)
                    {
                        if (e.Request.Headers.Contains("Referer")) e.Request.Headers.RemoveHeader("Referer");
                    }
                    else if (count == 1)
                    {
                        e.Request.Headers.SetHeader("Referer", source.AbsoluteUri);
                    }
                    else
                    {
                        e.Request.Headers.SetHeader("Referer", originRef);
                    }
                };
                string urlsJson = serializer.Serialize(list).Replace("<", "\\u003c");
                string html = "<!doctype html><meta charset=\"utf-8\"><article id=\"r\"></article><script>" +
                    "const urls=" + urlsJson + ";" +
                    "const root=document.getElementById('r');" +
                    "window.__dnRepairState={done:0,total:urls.length||1,finished:urls.length===0};" +
                    "let next=0;" +
                    "async function loadOne(u){" +
                    "  const img=document.createElement('img');img.setAttribute('data-origin',u);img.referrerPolicy='no-referrer';root.appendChild(img);" +
                    "  const tryImg=()=>new Promise(res=>{img.onload=()=>res(true);img.onerror=()=>res(false);img.src=u;});" +
                    "  if(await tryImg())return;" +
                    "  for(let k=0;k<2;k++){try{await fetch(u,{mode:'no-cors',cache:'reload',credentials:'omit'})}catch{}}" +
                    "}" +
                    "async function worker(){while(next<urls.length){const u=urls[next++];try{await loadOne(u)}catch{}window.__dnRepairState.done++;}}" +
                    "Promise.all(Array.from({length:Math.min(6,urls.length)},worker)).finally(()=>{window.__dnRepairState.finished=true;});" +
                    "</script>";
                live.NavigateToString(html);
            }
            if (await Task.WhenAny(ready.Task, Task.Delay(20000, token)) != ready.Task || !await ready.Task)
                throw new IOException("渲染失败，请通过登录窗口重试。");
            await images.Export(live, path, false, cache, token, repair == null ? null : source.AbsoluteUri, onProgress);
        }
    }

    private async Task ClearWebLogin(CoreWebView2 workspace)
    {
        using (var view = new WebView2 { Visible = false })
        {
            Controls.Add(view);
            try
            {
                var options = workspace.Environment.CreateCoreWebView2ControllerOptions();
                options.ProfileName = "WebCaptureSignedIn";
                options.IsInPrivateModeEnabled = false;
                await view.EnsureCoreWebView2Async(workspace.Environment, options);
                await view.CoreWebView2.Profile.ClearBrowsingDataAsync();
                PostWorkspaceMessage(workspace, new { type = "capture-login-cleared", ok = true });
            }
            catch (Exception) { PostWorkspaceMessage(workspace, new { type = "capture-login-cleared", ok = false }); }
            finally { Controls.Remove(view); }
        }
    }
}
