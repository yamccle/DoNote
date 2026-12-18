/**
 * [INPUT]: 接收来自工作台的 open-live-webpage 命令、目标 URL 及记录/账户标识。
 * [OUTPUT]: 创建带独立登录偏好的 WebView2 采集与 PDF 打印窗口、独立伴随阅读窗，并提供 WebView2 ScriptDialogOpening 宿主兜底拦截（以 DoNote 为标题接管脚本弹窗）。
 * [POS]: WorkspaceWindow 的原网页阅读与划线摘录分部类，与 DesktopDiagnostics 防 SSRF 校验协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class WorkspaceWindow
{
    private async Task<bool> HandleLivePageCommand(CoreWebView2 web, CoreWebView2WebMessageReceivedEventArgs args)
    {
        string command;
        try { command = args.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
        const string prefix = "open-live-webpage:";
        if (command == null || !command.StartsWith(prefix, StringComparison.Ordinal)) return false;

        try
        {
            var request = json.Deserialize<Dictionary<string, string>>(command.Substring(prefix.Length));
            string url, recordId, profileId;
            if (request == null || !request.TryGetValue("url", out url)
                || !request.TryGetValue("recordId", out recordId) || !IsValidWebRecordId(recordId)
                || !request.TryGetValue("profileId", out profileId) || !IsValidWebRecordId(profileId))
                throw new ArgumentException("网页地址或记录编号无效。");
            var source = await VerifyCaptureAddress(url);
            if (IsDisposed || Disposing) return true;
            string persist;
            OpenLivePage(web, source, recordId, profileId, request.TryGetValue("persist",out persist) && persist=="1");
        }
        catch (Exception error)
        {
            if (!IsDisposed && !Disposing)
                MessageBox.Show(this, "无法打开原网页。\n" + error.Message, Text);
        }
        return true;
    }

    private static bool IsValidWebRecordId(string value)
    {
        return value != null && Regex.IsMatch(value, @"\A[a-zA-Z0-9-]{1,80}\z");
    }

    private async void OpenLivePage(CoreWebView2 workspace, Uri source, string recordId, string profileId, bool persist)
    {
        var window = new Form
        {
            Text = "原网页标注 · " + source.IdnHost,
            Icon = Icon,
            Size = new Size(1140, 850),
            MinimumSize = new Size(570, 450),
            StartPosition = FormStartPosition.CenterParent,
        };
        var view = new WebView2 { Dock = DockStyle.Fill };
        var toolbar = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 5, Padding = new Padding(8) };
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        toolbar.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        var label = new Label { Text = "选中文字后添加备注（可选）", AutoSize = true, Anchor = AnchorStyles.Left };
        var note = new TextBox { MaxLength = 1200, Dock = DockStyle.Fill, AccessibleName = "备注" };
        var save = new Button { Text = "保存所选文字", AutoSize = true, Enabled = false };
        toolbar.Controls.Add(label, 0, 0);
        toolbar.Controls.Add(note, 1, 0);
        toolbar.Controls.Add(save, 2, 0);
        var capture = new Button { Text="离线收藏当前页", AutoSize=true, Enabled=false };
        var print = new Button { Text="生成离线 PDF 精读版", AutoSize=true, Enabled=false };
        toolbar.Controls.Add(capture,3,0);
        toolbar.Controls.Add(print,4,0);
        window.Controls.Add(view);
        window.Controls.Add(toolbar);
        window.Show(this);
        try
        {
            var environment = workspace.Environment;
            var options = environment.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "WebCaptureSignedIn";
            options.IsInPrivateModeEnabled = !persist;
            await view.EnsureCoreWebView2Async(environment, options);
            if (window.IsDisposed) return;
            var live = view.CoreWebView2;
            RestrictCapture(live);
            string staging = Guid.NewGuid().ToString("N");
            string path = System.IO.Directory.CreateDirectory(System.IO.Path.Combine(captureRoot,staging)).FullName;
            var images = new RenderedImages(live,path);
            var lifetime = new System.Threading.CancellationTokenSource();
            window.FormClosed += (s,e) => { lifetime.Cancel(); CleanupCapture(staging); };
            EventHandler export = async (s,e) =>
            {
                print.Enabled = capture.Enabled = false;
                string jobId = Guid.NewGuid().ToString("N");
                try
                {
                    string target = System.IO.Directory.CreateDirectory(System.IO.Path.Combine(captureRoot,jobId)).FullName;
                    await images.Export(live,target,s==print,true,lifetime.Token);
                    PostWorkspaceMessage(workspace,new {type="capture-live-ready",recordId,profileId,jobId,
                        manifestUrl="https://capture.yams-one.example/"+jobId+"/manifest.json"});
                    label.Text = "已发送到工作台";
                }
                catch (Exception ex) { CleanupCapture(jobId); if (!window.IsDisposed) MessageBox.Show(window,ex.Message,Text); }
                finally { if (!window.IsDisposed) print.Enabled = capture.Enabled = true; }
            };
            capture.Click += export;
            print.Click += export;
            live.NavigationCompleted += (sender, args) =>
            {
                capture.Enabled = print.Enabled = args.IsSuccess;
                save.Enabled = args.IsSuccess && recordId != "new" && live.Source == source.AbsoluteUri;
                if (!args.IsSuccess && args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    MessageBox.Show(window, "原网页当前无法加载。可以返回工作台阅读已存快照。", Text);
            };
            save.Click += async (sender, args) =>
            {
                save.Enabled = false;
                try
                {
                    string result = await live.ExecuteScriptAsync("String(window.getSelection()).trim().slice(0, 2000)");
                    if (window.IsDisposed) return;
                    var selection = new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 32000 };
                    string quote = selection.Deserialize<string>(result);
                    if (string.IsNullOrWhiteSpace(quote))
                    {
                        MessageBox.Show(window, "请先在网页上选中文字。", Text);
                        return;
                    }
                    PostWorkspaceMessage(workspace, new { type = "yams-one-live-annotation", recordId, profileId, quote, note = note.Text.Trim() });
                    note.Clear();
                    label.Text = "摘录已发送 · 返回工作台查看";
                }
                catch (Exception error) { if (!window.IsDisposed) MessageBox.Show(window, error.Message, Text); }
                finally { if (!window.IsDisposed) save.Enabled = true; }
            };
            live.Navigate(source.AbsoluteUri);
        }
        catch (Exception error)
        {
            DesktopDiagnostics.WriteCrashLog("OpenLivePage", error);
            if (!window.IsDisposed)
            {
                MessageBox.Show(window, "无法加载原网页。可以返回工作台阅读已存快照。\n" + error.Message, Text);
                window.Close();
            }
        }
    }

    private Form companionReaderWindow;

    private bool HandleCompanionReaderCommand(CoreWebView2 web, CoreWebView2WebMessageReceivedEventArgs args)
    {
        string command;
        try { command = args.TryGetWebMessageAsString(); }
        catch { return false; }
        const string prefix = "open-companion-reader:";
        if (command == null || !command.StartsWith(prefix, StringComparison.Ordinal)) return false;

        try
        {
            var req = json.Deserialize<Dictionary<string, object>>(command.Substring(prefix.Length));
            string fileId = req != null && req.ContainsKey("fileId") ? Convert.ToString(req["fileId"]) : null;
            if (!IsValidWebRecordId(fileId)) return true;
            int page = 1;
            if (req != null && req.ContainsKey("page")) int.TryParse(Convert.ToString(req["page"]), out page);
            if (page < 1) page = 1;
            string title = req != null && req.ContainsKey("title") ? Convert.ToString(req["title"]) : "伴随阅读器";
            OpenCompanionReaderWindow(web, fileId, page, title);
        }
        catch (Exception error)
        {
            DesktopDiagnostics.WriteCrashLog("OpenCompanionReader", error);
        }
        return true;
    }

    private async void OpenCompanionReaderWindow(CoreWebView2 workspace, string fileId, int page, string title)
    {
        if (companionReaderWindow != null && !companionReaderWindow.IsDisposed)
        {
            companionReaderWindow.Activate();
            if (companionReaderWindow.WindowState == FormWindowState.Minimized)
                companionReaderWindow.WindowState = FormWindowState.Normal;
            return;
        }
        var win = new Form
        {
            Text = "DoNote 伴随阅读窗 · " + (string.IsNullOrWhiteSpace(title) ? "文献阅读" : title.Trim()),
            Icon = Icon,
            Size = new Size(1060, 840),
            MinimumSize = new Size(540, 440),
            StartPosition = FormStartPosition.CenterScreen
        };
        companionReaderWindow = win;
        var view = new WebView2 { Dock = DockStyle.Fill };
        win.Controls.Add(view);
        win.FormClosed += (s, e) => { if (ReferenceEquals(companionReaderWindow, win)) companionReaderWindow = null; };
        win.Show();
        try
        {
            await view.EnsureCoreWebView2Async(workspace.Environment);
            if (win.IsDisposed) return;
            var cw = view.CoreWebView2;
            cw.Settings.AreDevToolsEnabled = false;
            cw.Settings.IsStatusBarEnabled = false;
            cw.Settings.AreHostObjectsAllowed = false;
            cw.Settings.IsWebMessageEnabled = false;
            AttachScriptDialogGuard(win, cw);
            string workspaceAssets = System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "workspace");
            cw.SetVirtualHostNameToFolderMapping(WorkspaceHost, workspaceAssets, CoreWebView2HostResourceAccessKind.Deny);
            cw.NewWindowRequested += (s, e) => { e.Handled = true; };
            cw.NavigationStarting += (s, e) =>
            {
                Uri nav;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out nav)
                    && string.Equals(nav.Host, WorkspaceHost, StringComparison.OrdinalIgnoreCase))
                    return;
                e.Cancel = true;
            };
            string targetUrl = WorkspaceUrl + "?companion=1&fileId=" + Uri.EscapeDataString(fileId) + "&page=" + page;
            cw.Navigate(targetUrl);
        }
        catch (Exception error)
        {
            DesktopDiagnostics.WriteCrashLog("OpenCompanionReaderWindow", error);
            if (!win.IsDisposed) win.Close();
        }
    }

    private static void AttachScriptDialogGuard(Form owner, CoreWebView2 web)
    {
        web.Settings.AreDefaultScriptDialogsEnabled = false;
        web.ScriptDialogOpening += (s, e) =>
        {
            var deferral = e.GetDeferral();
            Action show = () =>
            {
                try
                {
                    if (e.Kind == CoreWebView2ScriptDialogKind.Confirm || e.Kind == CoreWebView2ScriptDialogKind.Beforeunload)
                    {
                        if (MessageBox.Show(owner, e.Message, "DoNote", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) == DialogResult.OK)
                            e.Accept();
                    }
                    else
                    {
                        MessageBox.Show(owner, e.Message, "DoNote", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        e.Accept();
                    }
                }
                finally { deferral.Complete(); }
            };
            if (!owner.IsDisposed && owner.IsHandleCreated) owner.BeginInvoke(show);
            else show();
        };
    }
}
