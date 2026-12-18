/**
 * [INPUT]: 公网 URL、工作台环境、隔离任务目录
 * [OUTPUT]: 静音无痕渲染、登录窗口响应缓存、正文 DOM 和 A4 PDF 清单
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

    // Only WebView2 inherits Windows proxy settings. Never allow these IPs in direct HTTP clients.
    private static bool ProxyVirtualHost(string url)
    {
        Uri uri;
        if (!DesktopDiagnostics.IsPublicWebAddressSyntax(url, out uri)) return false;
        try
        {
            var host = uri.IdnHost.TrimEnd('.');
            if (Regex.IsMatch(host, @"(^|\.)(sslip\.io|nip\.io|localtest\.me|lvh\.me)$",RegexOptions.IgnoreCase)) return false;
            var proxy = WebRequest.GetSystemWebProxy();
            if (proxy.IsBypassed(uri) || !proxy.GetProxy(uri).IsLoopback) return false;
            var entries = Dns.GetHostAddresses(host);
            foreach (var ip in entries)
            {
                var b = ip.GetAddressBytes();
                if (b.Length != 4 || b[0]!=198 || (b[1]!=18 && b[1]!=19)) return false;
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
    private static void RestrictCapture(CoreWebView2 live)
    {
        live.IsMuted = true;
        live.Settings.IsWebMessageEnabled = false;
        live.Settings.AreHostObjectsAllowed = false;
        live.Settings.AreDevToolsEnabled = false;
        live.Settings.IsPasswordAutosaveEnabled = false;
        live.Settings.IsGeneralAutofillEnabled = false;
        live.Settings.AreDefaultScriptDialogsEnabled = false;
        live.ScriptDialogOpening += (s,e) => { };
        live.NewWindowRequested += (s,e) => { e.Handled = true; };
        live.PermissionRequested += (s,e) => { e.State = CoreWebView2PermissionState.Deny; };
        live.DownloadStarting += (s,e) => { e.Cancel = true; e.Handled = true; };
        live.NavigationStarting += (s,e) => { if (e.Uri != "about:blank" && !CaptureHostAllowed(e.Uri)) e.Cancel = true; };
        live.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        live.WebResourceRequested += async (s,e) =>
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
        private readonly Dictionary<string,Task<string[]>> responses = new Dictionary<string,Task<string[]>>();
        private readonly Dictionary<string,string> redirects = new Dictionary<string,string>();
        private readonly SemaphoreSlim slots = new SemaphoreSlim(6);
        internal RenderedImages(CoreWebView2 live, string path)
        {
            folder = path;
            live.WebResourceResponseReceived += (s,e) =>
            {
                try
                {
                    string url = e.Request.Uri;
                    if (e.Response.StatusCode >= 300 && e.Response.StatusCode < 400 && redirects.Count < 600)
                    {
                        Uri target;
                        if (Uri.TryCreate(new Uri(url),e.Response.Headers.GetHeader("Location"),out target))
                            redirects[url] = target.AbsoluteUri;
                        return;
                    }
                    string mime = e.Response.Headers.GetHeader("Content-Type").Split(';')[0].Trim().ToLowerInvariant();
                    if (responses.Count >= 300 || responses.ContainsKey(url) || e.Response.StatusCode != 200 ||
                        !Regex.IsMatch(mime, @"^image/(?:jpeg|png|gif|avif|webp|svg\+xml)$")) return;
                    responses[url] = Save(e.Response, mime);
                }
                catch (Exception) { }
            };
        }
        private async Task<string[]> Save(CoreWebView2WebResourceResponseView response, string mime)
        {
            string file = Guid.NewGuid().ToString("N") + ".bin";
            await slots.WaitAsync();
            try
            {
                using (var input = await response.GetContentAsync())
                using (var output = new FileStream(Path.Combine(folder,file),FileMode.CreateNew,FileAccess.Write,FileShare.Read,65536,true))
                {
                    var buffer = new byte[65536];
                    int length;
                    while ((length = await input.ReadAsync(buffer,0,buffer.Length)) > 0)
                    {
                        if (output.Length + length > 8 * 1024 * 1024) return null;
                        await output.WriteAsync(buffer,0,length);
                    }
                    if (output.Length == 0) return null;
                }
                return new[] { file, mime };
            }
            catch (Exception) { return null; }
            finally { slots.Release(); }
        }

        internal async Task Export(CoreWebView2 live, string destination, bool pdf, bool cache, CancellationToken token, string repairPage = null)
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 110 * 1024 * 1024 };
            var source = await VerifyCaptureAddress(repairPage ?? live.Source);
            const string selector = "#js_content,#content_views,.Post-RichText,.RichContent-inner,.markdown-body,.article-holder,article,main,[role=main]";
            var until = DateTime.UtcNow.AddSeconds(8);
            string scroll = await live.ExecuteScriptAsync("window.scrollY");
            await live.ExecuteScriptAsync("window.scrollTo(0,0)");
            for (int i=0; i<20 && DateTime.UtcNow<until; i++)
            {
                await Task.Delay(260, token);
                string end = await live.ExecuteScriptAsync("(()=>{const el=document.querySelector('" + selector +
                    "')||document.body;if(el.getBoundingClientRect().bottom<=innerHeight+1)return true;scrollBy(0,innerHeight*.85);return false})()");
                if (end == "true") break;
            }
            await Task.Delay(400,token);
            string script = @"(()=>{
              const root=document.querySelector('" + selector + @"')||document.body;
              const copy=document.documentElement.cloneNode(true), nodes=[...copy.querySelectorAll('*')], urls=[];
              document.documentElement.querySelectorAll('*').forEach((n,i)=>{
               if(!root.contains(n)||!nodes[i])return;
               const item=nodes[i];
               if(n.tagName==='IMG'&&/^https?:/.test(n.currentSrc)){
                for(const a of ['data-src','data-actualsrc','data-original','data-lazy-src','data-echo','srcset'])item.removeAttribute(a);
                item.setAttribute('data-src',n.currentSrc);urls.push(n.currentSrc);
               }
               const bg=/^url\(['""]?(https?:[^'"")]+)/.exec(getComputedStyle(n).backgroundImage);
               if(bg){item.style.backgroundImage='url('+JSON.stringify(bg[1])+')';urls.push(bg[1])}
              });
              copy.querySelectorAll('script:not([type^=""math/tex""]),iframe').forEach(n=>n.remove());
              return [copy.outerHTML.slice(0,20000000),...new Set(urls.slice(0,600))];
            })()";
            var doc = serializer.Deserialize<string[]>(await live.ExecuteScriptAsync(script));
            if (doc == null || doc.Length == 0 || doc[0].Length >= 20000000) throw new IOException("渲染页面无效或过大。");
            var files = new List<object>();
            var timeout = Task.Delay(3500,token);
            for (int i=1; cache && i<doc.Length && files.Count<150; i++)
            {
                Task<string[]> pending;
                string resolved = doc[i], next;
                for (int hop=0; hop<5 && redirects.TryGetValue(resolved,out next); hop++) resolved=next;
                if (!responses.TryGetValue(resolved,out pending) || await Task.WhenAny(pending,timeout)!=pending) continue;
                var item = await pending;
                if (item == null) continue;
                if (folder != destination && !File.Exists(Path.Combine(destination,item[0]))) File.Copy(Path.Combine(folder,item[0]),Path.Combine(destination,item[0]));
                files.Add(new {url=doc[i],file=item[0],mime=item[1],kind="image"});
            }
            token.ThrowIfCancellationRequested();
            if (pdf)
            {
                var settings = live.Environment.CreatePrintSettings();
                settings.PageWidth = 210 / 25.4;
                settings.PageHeight = 297 / 25.4;
                settings.ShouldPrintBackgrounds = true;
                if (!await live.PrintToPdfAsync(Path.Combine(destination,"reading.pdf"),settings)) throw new IOException("PDF 生成失败。");
            }
            if (repairPage == null && source.AbsoluteUri != new Uri(live.Source).AbsoluteUri) throw new IOException("页面已跳转，请重试。");
            if (Regex.IsMatch(scroll, @"^\d+(\.\d+)?$")) await live.ExecuteScriptAsync("scrollTo(0,"+scroll+")");
            string manifest = serializer.Serialize(new {url=source.AbsoluteUri,engine="webview2",assets=files,pdf,retry=repairPage!=null});
            await Task.Run(() => {
                File.WriteAllText(Path.Combine(destination,"page.txt"),doc[0],CaptureUtf8);
                File.WriteAllText(Path.Combine(destination,"manifest.json"),manifest,CaptureUtf8);
            });
        }
    }

    private async Task RenderCapture(CoreWebView2 web, string url, string path, bool cache, CancellationToken token, System.Collections.IEnumerable repair = null)
    {
        var source = await VerifyCaptureAddress(url);
        using (var form = new Form { Width=1280,Height=920,ShowInTaskbar=false,Opacity=0,FormBorderStyle=FormBorderStyle.None })
        using (var view = new WebView2 { Dock=DockStyle.Fill })
        {
            form.Controls.Add(view);
            form.Show(this);
            var options = web.Environment.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "WebCaptureHidden";
            options.IsInPrivateModeEnabled = true;
            await view.EnsureCoreWebView2Async(web.Environment,options);
            var live = view.CoreWebView2;
            RestrictCapture(live);
            var images = new RenderedImages(live,path);
            var ready = new TaskCompletionSource<bool>();
            live.NavigationCompleted += async (s,e) =>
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
                var html = new StringBuilder("<!doctype html><article>");
                int count=0;
                foreach (object item in repair)
                {
                    Uri image;
                    if (++count>150) break;
                    if (DesktopDiagnostics.IsPublicWebAddressSyntax(item as string,out image))
                        html.Append("<img src=\"").Append(WebUtility.HtmlEncode(image.AbsoluteUri)).Append("\">");
                }
                live.WebResourceRequested += (s,e) =>
                {
                    if (e.ResourceContext==CoreWebView2WebResourceContext.Image)
                        e.Request.Headers.SetHeader("Referer",source.AbsoluteUri);
                };
                live.NavigateToString(html.Append("</article>").ToString());
            }
            if (await Task.WhenAny(ready.Task,Task.Delay(20000,token))!=ready.Task || !await ready.Task)
                throw new IOException("渲染失败，请通过登录窗口重试。");
            await images.Export(live,path,false,cache,token,repair==null?null:source.AbsoluteUri);
        }
    }

    private async Task ClearWebLogin(CoreWebView2 workspace)
    {
        using (var view = new WebView2 { Visible=false })
        {
            Controls.Add(view);
            try
            {
                var options = workspace.Environment.CreateCoreWebView2ControllerOptions();
                options.ProfileName = "WebCaptureSignedIn";
                options.IsInPrivateModeEnabled = false;
                await view.EnsureCoreWebView2Async(workspace.Environment,options);
                await view.CoreWebView2.Profile.ClearBrowsingDataAsync();
                PostWorkspaceMessage(workspace,new {type="capture-login-cleared",ok=true});
            }
            catch (Exception) { PostWorkspaceMessage(workspace,new {type="capture-login-cleared",ok=false}); }
            finally { Controls.Remove(view); }
        }
    }
}
