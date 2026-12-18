/**
 * [INPUT]: 临时 WebView2 环境、拦截的合成网页
 * [OUTPUT]: 验证动态 DOM、响应缓存、静态配图合并和真实 PDF 输出
 * [POS]: 桌面采集引擎隔离自测入口
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
internal sealed partial class WorkspaceWindow
{
    [STAThread]
    private static int Main(string[] args)
    {
        int status = 1;
        var form = new Form { Opacity=0, ShowInTaskbar=false, Width=900, Height=700 };
        var view = new WebView2 { Dock=DockStyle.Fill };
        form.Controls.Add(view);
        form.Shown += async (s,e) =>
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null,Path.Combine(args[0],"probe-profile"));
                var options = env.CreateCoreWebView2ControllerOptions();
                options.ProfileName="WebCaptureHidden";
                options.IsInPrivateModeEnabled=true;
                await view.EnsureCoreWebView2Async(env,options);
                var live = view.CoreWebView2;
                RestrictCapture(live);
                var images = new RenderedImages(live,args[0]);
                live.WebResourceRequested += (sender,request) =>
                {
                    bool image = request.Request.Uri.EndsWith("diagram.svg");
                    string body = image ? "<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100'><circle r='30'/></svg>"
                        : "<html><body><article></article><script>setTimeout(()=>document.querySelector('article').innerHTML='SPA_READY<img src=diagram.svg>',50)</script></body></html>";
                    request.Response=env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(body)),200,"OK",
                        "Content-Type: "+(image?"image/svg+xml":"text/html"));
                };
                var ready = new TaskCompletionSource<bool>();
                live.NavigationCompleted += (sender,eventArgs)=>ready.TrySetResult(eventArgs.IsSuccess);
                live.Navigate("https://example.com/qa");
                if (await Task.WhenAny(ready.Task,Task.Delay(15000))!=ready.Task || !await ready.Task) throw new Exception("navigation");
                await images.Export(live,args[0],true,true,CancellationToken.None);
                if (!File.ReadAllText(Path.Combine(args[0],"page.txt")).Contains("SPA_READY")) throw new Exception("DOM");
                if (!File.ReadAllText(Path.Combine(args[0],"manifest.json")).Contains("diagram.svg")) throw new Exception("image");
                if (new FileInfo(Path.Combine(args[0],"reading.pdf")).Length < 500) throw new Exception("PDF");
                string first = Directory.CreateDirectory(Path.Combine(args[0],"static")).FullName;
                File.WriteAllText(Path.Combine(first,"item-2.bin"),"cached");
                File.WriteAllText(Path.Combine(first,"manifest.json"),
                    @"{""assets"":[{""url"":""https://example.com/diagram.svg"",""kind"":""image"",""file"":""item-1.bin""},
                    {""url"":""https://example.com/b.png"",""kind"":""image"",""file"":""item-2.bin""}]}");
                MergeStaticAssets(first,args[0]);
                if (!File.ReadAllText(Path.Combine(args[0],"manifest.json")).Contains("b.png") ||
                    File.ReadAllText(Path.Combine(args[0],"item-2.bin")) != "cached") throw new Exception("merge");
                if (StripUrlFragment("https://mmbiz.qpic.cn/a/640?wx_fmt=png#imgIndex=0") != "https://mmbiz.qpic.cn/a/640?wx_fmt=png")
                    throw new Exception("strip-fragment");
                if (SniffImageMime("image/jpg", new byte[] { 0xFF, 0xD8, 0xFF, 0xE0 }, 4) != "image/jpeg")
                    throw new Exception("sniff-jpg");
                if (SniffImageMime("application/octet-stream", new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, 8) != "image/png")
                    throw new Exception("sniff-png");
                if (SniffImageMime("application/octet-stream", Encoding.UTF8.GetBytes("<html>blocked</html>"), 20) != null)
                    throw new Exception("sniff-reject-html");
                Console.WriteLine("WEB_CAPTURE_PROBE_OK");
                if (args.Length == 3)
                {
                    using (var owner = new WorkspaceWindow())
                    using (var client = new WebView2 { Dock=DockStyle.Fill })
                    {
                        form.Controls.Add(client);
                        await client.EnsureCoreWebView2Async(env);
                        var web = client.CoreWebView2;
                        owner.dataRoot = args[0];
                        owner.InitializeCaptureStage(web);
                        web.SetVirtualHostNameToFolderMapping(WorkspaceHost,args[2],CoreWebView2HostResourceAccessKind.Deny);
                        var done = new TaskCompletionSource<string>();
                        web.WebMessageReceived += async (sender,evt) =>
                        {
                            if (evt.Source!=WorkspaceUrl) return;
                            string message = evt.WebMessageAsJson;
                            if (message.StartsWith("{") && message.Contains("\"probeResult\"")) done.TrySetResult(message);
                            else if (message.StartsWith("{")) await owner.HandleWebCapture(web,message);
                        };
                        web.NavigationCompleted += async (sender,evt) =>
                        {
                            string script = @"(async()=>{
                              try {
                                const page=await captureWebArticle("+owner.json.Serialize(args[1])+@");
                                const rec=await storeWebPage(page,appState.activeId,canonicalWebArticleUrl(page.url));
                                await openSavedWebpage(rec);
                                webReaderSession.snapshotMode.click();
                                for(let i=0;i<100&&!webReaderSession.frame.srcdoc;i++)await new Promise(r=>setTimeout(r,100));
                                const images=[...webReaderSession.article.querySelectorAll('img')];
                                if(!images.length&&rec.webArticle.assetStats.cached)throw new Error('Article lost image nodes');
                                await Promise.all(images.map(n=>n.decode()));
                                chrome.webview.postMessage({probeResult:'ok',engine:page.engine,chars:rec.webArticle.searchText.length,
                                  missing:[...webReaderSession.article.querySelectorAll('.web-missing-img')].map(n=>{try{return new URL(n.dataset.originSrc).pathname.slice(-54)}catch{return 'no-origin'}}).slice(0,5),
                                  count:images.length,stats:rec.webArticle.assetStats,snapshot:webReaderSession.frame.srcdoc.includes('data:image/')});
                              }catch(err){chrome.webview.postMessage({probeResult:'error',error:err.message})}
                            })()";
                            await web.ExecuteScriptAsync(script);
                        };
                        web.Navigate(WorkspaceUrl);
                        if (await Task.WhenAny(done.Task,Task.Delay(110000))!=done.Task) throw new Exception("capture timeout");
                        string result = await done.Task;
                        Console.WriteLine(result);
                        if (!result.Contains("\"ok\"")) throw new Exception("live capture");
                    }
                }
                status=0;
            }
            catch (Exception ex) { Console.Error.WriteLine(ex); }
            finally { form.Close(); }
        };
        Application.Run(form);
        return status;
    }
}
