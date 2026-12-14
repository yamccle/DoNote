/*
 * [INPUT]: 接收 WebView2 发来的外置皮肤管理指令（themes:list / import-folder / import-zip / import-files / export-zip / open-dir / delete）与 Data\themes 文件系统变更事件。
 * [OUTPUT]: 将 Data\themes 映射为只读虚拟主机 https://themes.yams-one.example，执行首启预置释放、Schema v1 与离线 CSS 安全校验、scriptsSha256 计算、原子替换导入、一键导出 .dntheme 与 64KB 缓冲区防抖热重载推送。
 * [POS]: WorkspaceWindow 的外置热更新皮肤宿主管线分部类，与前端 theme-packs.js 协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal sealed partial class WorkspaceWindow
{
    private const string ThemesHost = "themes.yams-one.example";
    private const long MaxThemeManifestBytes = 256 * 1024;
    private const long MaxThemeAssetBytes = 4 * 1024 * 1024;
    private const long MaxThemeTotalBytes = 32 * 1024 * 1024;
    private const int MaxThemeFileCount = 240;

    private static readonly Regex ThemeIdRegex = new Regex("^[a-z0-9][a-z0-9-]{1,39}$", RegexOptions.Compiled);
    private static readonly Regex HexColorRegex = new Regex("^#[0-9a-fA-F]{6}$", RegexOptions.Compiled);
    private static readonly Regex RemoteCssImportRegex = new Regex("@import\\s+(?:url\\s*\\(\\s*)?['\"]?\\s*https?://", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly HashSet<string> ReservedThemeIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "default", "warm", "mist", "sage", "sand"
    };
    private static readonly HashSet<string> AllowedThemeExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        ".json", ".css", ".js", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".woff2", ".woff", ".ttf", ".otf", ".md", ".txt"
    };

    private FileSystemWatcher themePackWatcher;
    private Timer themeReloadTimer;
    private long themeCatalogRevision;
    private bool themeWatcherPaused;
    private bool themeFormCloseBound;

    private string ThemesRootPath { get { return Path.Combine(dataRoot, "themes"); } }
    private string BundledThemesRootPath { get { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "bundled-themes"); } }

    private void InitThemePackHost(CoreWebView2 web)
    {
        Directory.CreateDirectory(ThemesRootPath);
        SeedBundledStarterThemes();
        // Workspace 运行在 https://yams-one.example，跨源加载 https://themes.yams-one.example 的 CSS/JS/字体；
        // WebView2 的 Deny 会拦截一切跨源 <script>/<link>，DenyCors 会拦截 @font-face；WorkspaceWindow 已禁止导航到外站，此处需 Allow。
        web.SetVirtualHostNameToFolderMapping(ThemesHost, ThemesRootPath, CoreWebView2HostResourceAccessKind.Allow);
        SetupThemePackWatcher();
    }

    // 首次启动时将随包附带的示范皮肤释放到 Data\themes\；记录在 .seeded.json，用户手动删除后不再强行恢复。
    private void SeedBundledStarterThemes()
    {
        if (!Directory.Exists(BundledThemesRootPath)) return;
        string markerPath = Path.Combine(ThemesRootPath, ".seeded.json");
        var seeded = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (File.Exists(markerPath))
        {
            try
            {
                var list = new JavaScriptSerializer().Deserialize<ArrayList>(File.ReadAllText(markerPath, Encoding.UTF8));
                if (list != null) foreach (object item in list) if (item is string) seeded.Add((string)item);
            }
            catch { }
        }
        bool changed = false;
        try
        {
            foreach (string srcDir in Directory.GetDirectories(BundledThemesRootPath))
            {
                string id = Path.GetFileName(srcDir);
                if (string.IsNullOrEmpty(id) || !ThemeIdRegex.IsMatch(id) || seeded.Contains(id)) continue;
                string dstDir = Path.Combine(ThemesRootPath, id);
                if (!Directory.Exists(dstDir) && File.Exists(Path.Combine(srcDir, "theme.json")))
                {
                    CopyThemeDirectoryFiltered(srcDir, dstDir);
                }
                seeded.Add(id);
                changed = true;
            }
            if (changed)
            {
                var arr = new List<string>(seeded);
                arr.Sort(StringComparer.OrdinalIgnoreCase);
                File.WriteAllText(markerPath, new JavaScriptSerializer().Serialize(arr), Encoding.UTF8);
            }
        }
        catch { }
    }

    private void SetupThemePackWatcher()
    {
        DisposeThemePackWatcher();
        try
        {
            themeReloadTimer = new Timer { Interval = 280 };
            themeReloadTimer.Tick += (s, e) =>
            {
                themeReloadTimer.Stop();
                if (!IsDisposed && !Disposing && browser != null && browser.CoreWebView2 != null)
                    PublishThemeCatalog(browser.CoreWebView2, "hot-reload");
            };
            themePackWatcher = new FileSystemWatcher(ThemesRootPath)
            {
                IncludeSubdirectories = true,
                InternalBufferSize = 65536,
                NotifyFilter = NotifyFilters.DirectoryName | NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size,
                EnableRaisingEvents = true
            };
            FileSystemEventHandler onFs = (s, e) => { if (!themeWatcherPaused) ScheduleThemeCatalogPush(); };
            RenamedEventHandler onRen = (s, e) => { if (!themeWatcherPaused) ScheduleThemeCatalogPush(); };
            themePackWatcher.Changed += onFs;
            themePackWatcher.Created += onFs;
            themePackWatcher.Deleted += onFs;
            themePackWatcher.Renamed += onRen;
            themePackWatcher.Error += (s, e) =>
            {
                if (IsDisposed || Disposing) return;
                try { BeginInvoke((Action)delegate { SetupThemePackWatcher(); ScheduleThemeCatalogPush(); }); } catch { }
            };
            if (!themeFormCloseBound)
            {
                themeFormCloseBound = true;
                FormClosed += (s, e) => DisposeThemePackWatcher();
            }
        }
        catch { }
    }

    private void DisposeThemePackWatcher()
    {
        if (themePackWatcher != null)
        {
            try { themePackWatcher.EnableRaisingEvents = false; themePackWatcher.Dispose(); } catch { }
            themePackWatcher = null;
        }
        if (themeReloadTimer != null)
        {
            try { themeReloadTimer.Stop(); themeReloadTimer.Dispose(); } catch { }
            themeReloadTimer = null;
        }
    }

    private void ScheduleThemeCatalogPush()
    {
        if (IsDisposed || Disposing || themeReloadTimer == null) return;
        Action kick = () =>
        {
            if (IsDisposed || Disposing || themeReloadTimer == null) return;
            themeReloadTimer.Stop();
            themeReloadTimer.Start();
        };
        try
        {
            if (InvokeRequired) BeginInvoke(kick);
            else kick();
        }
        catch { }
    }

    private async Task<bool> HandleThemePackMessage(CoreWebView2 web, string json)
    {
        if (json.IndexOf("\"themes:", StringComparison.Ordinal) < 0)
            return false;
        Dictionary<string, object> msg;
        try
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
            msg = serializer.Deserialize<Dictionary<string, object>>(json);
        }
        catch { return false; }
        if (msg == null || !msg.ContainsKey("type")) return false;
        string type = msg["type"] as string;
        if (string.IsNullOrEmpty(type) || !type.StartsWith("themes:", StringComparison.Ordinal))
            return false;

        string reqId = msg.ContainsKey("id") ? (msg["id"] as string ?? "") : "";
        if (type == "themes:list") { PublishThemeCatalog(web, "list"); return true; }
        if (type == "themes:open-dir") { OpenThemeDirectory(ReadString(msg, "themeId", "")); return true; }
        if (type == "themes:delete")
        {
            string themeId = ReadString(msg, "themeId", "");
            string error = DeleteThemePack(themeId);
            PostWorkspaceMessage(web, new { type = "themes:delete-result", id = reqId, themeId = themeId, ok = string.IsNullOrEmpty(error), error = error });
            PublishThemeCatalog(web, "delete");
            return true;
        }
        if (type == "themes:export-zip") { ExportThemePackDialog(web, reqId, ReadString(msg, "themeId", "")); return true; }
        if (type == "themes:import-folder") { ImportThemeFromFolderDialog(web, reqId); return true; }
        if (type == "themes:import-zip") { ImportThemeFromZipDialog(web, reqId); return true; }
        if (type == "themes:import-files") { ImportThemeFromDroppedPayload(web, reqId, msg); return true; }
        return await HandleThemePackRemoteMessage(web, type, reqId, msg);
    }

    private void PublishThemeCatalog(CoreWebView2 web, string reason)
    {
        themeCatalogRevision++;
        PostWorkspaceMessage(web, new
        {
            type = "themes:catalog",
            reason = reason,
            revision = themeCatalogRevision,
            hostOrigin = "https://" + ThemesHost,
            themesDir = ThemesRootPath,
            themes = ScanAllThemePacks()
        });
    }

    private List<Dictionary<string, object>> ScanAllThemePacks()
    {
        var list = new List<Dictionary<string, object>>();
        Directory.CreateDirectory(ThemesRootPath);
        string[] dirs;
        try { dirs = Directory.GetDirectories(ThemesRootPath); }
        catch { return list; }
        Array.Sort(dirs, StringComparer.OrdinalIgnoreCase);
        foreach (string dir in dirs)
        {
            string folderName = Path.GetFileName(dir);
            if (string.IsNullOrEmpty(folderName) || folderName.StartsWith(".", StringComparison.Ordinal) || folderName.EndsWith(".bak", StringComparison.OrdinalIgnoreCase) || folderName.EndsWith(".staging", StringComparison.OrdinalIgnoreCase))
                continue;
            list.Add(ValidateThemePackDirectory(dir, folderName));
        }
        return list;
    }

    private Dictionary<string, object> ValidateThemePackDirectory(string dir, string folderName)
    {
        var errors = new List<string>();
        var result = new Dictionary<string, object>();
        result["folder"] = folderName;
        result["id"] = folderName;
        result["valid"] = false;
        result["errors"] = errors;
        result["hasScripts"] = false;
        result["scriptsSha256"] = "";

        string manifestPath = Path.Combine(dir, "theme.json");
        if (!File.Exists(manifestPath)) { errors.Add("缺少必需的清单文件 theme.json"); return result; }
        if (new FileInfo(manifestPath).Length > MaxThemeManifestBytes) { errors.Add("theme.json 体积超过 256 KB 上限"); return result; }

        Dictionary<string, object> raw;
        try { raw = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(manifestPath, Encoding.UTF8)); }
        catch (Exception ex) { errors.Add("theme.json 解析失败：" + ex.Message); return result; }
        if (raw == null) { errors.Add("theme.json 必须是 JSON 对象"); return result; }

        int schemaVersion = ReadInt(raw, "schemaVersion", 0);
        if (schemaVersion != 1) errors.Add("schemaVersion 必须为 1（当前值：" + schemaVersion + "）");

        string id = ReadString(raw, "id", "");
        if (!ThemeIdRegex.IsMatch(id)) errors.Add("id 仅允许 2–40 位小写字母、数字和连字符");
        else if (ReservedThemeIds.Contains(id)) errors.Add("id 不可占用内置保留色板名称：" + id);
        else if (!string.Equals(id, folderName, StringComparison.Ordinal)) errors.Add("id（" + id + "）必须与文件夹名称（" + folderName + "）完全一致");

        string name = ReadString(raw, "name", "");
        if (string.IsNullOrWhiteSpace(name) || name.Length > 60) errors.Add("name 为必填项且不超过 60 字");

        var styles = ReadValidatedAssetList(dir, raw, "styles", ".css", 8, errors, true);
        foreach (string cssRel in styles)
        {
            try
            {
                string cssFull = Path.Combine(dir, cssRel.Replace('/', Path.DirectorySeparatorChar));
                if (RemoteCssImportRegex.IsMatch(File.ReadAllText(cssFull, Encoding.UTF8)))
                    errors.Add("样式文件禁止引用远程 @import（仅允许离线本地资源）：" + cssRel);
            }
            catch { }
        }
        var scripts = ReadValidatedAssetList(dir, raw, "scripts", ".js", 4, errors, false);
        string preview = ReadString(raw, "preview", "");
        if (!string.IsNullOrEmpty(preview) && !IsSafeExistingAsset(dir, preview, null))
        {
            errors.Add("preview 预览图路径无效或文件不存在：" + preview);
            preview = "";
        }

        result["id"] = string.IsNullOrEmpty(id) ? folderName : id;
        result["schemaVersion"] = schemaVersion;
        result["name"] = string.IsNullOrEmpty(name) ? folderName : name;
        result["version"] = ReadString(raw, "version", "1.0.0");
        result["author"] = ReadString(raw, "author", "");
        result["description"] = ReadString(raw, "description", "");
        result["minAppVersion"] = ReadString(raw, "minAppVersion", "");
        result["styles"] = styles;
        result["scripts"] = scripts;
        result["hasScripts"] = scripts.Count > 0;
        string scriptsHash = scripts.Count > 0 ? ComputeFilesSha256(dir, scripts) : "";
        result["scriptsSha256"] = scriptsHash;
        result["officialBundledVerified"] = scripts.Count > 0 && IsOfficialBundledScriptsMatch(id, scriptsHash);
        result["preview"] = preview;
        result["swatch"] = raw.ContainsKey("swatch") ? raw["swatch"] : null;
        result["chrome"] = ParseChromeSpec(raw, errors);
        result["splash"] = raw.ContainsKey("splash") ? raw["splash"] : null;
        result["options"] = raw.ContainsKey("options") ? raw["options"] : null;
        result["valid"] = errors.Count == 0;
        return result;
    }

    private bool IsOfficialBundledScriptsMatch(string id, string scriptsSha256)
    {
        if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(scriptsSha256) || !ThemeIdRegex.IsMatch(id)) return false;
        string bundledDir = Path.Combine(BundledThemesRootPath, id);
        string manifestPath = Path.Combine(bundledDir, "theme.json");
        if (!File.Exists(manifestPath)) return false;
        try
        {
            var raw = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(manifestPath, Encoding.UTF8));
            if (raw == null) return false;
            var checkErrors = new List<string>();
            var bundledScripts = ReadValidatedAssetList(bundledDir, raw, "scripts", ".js", 4, checkErrors, false);
            if (checkErrors.Count > 0 || bundledScripts.Count == 0) return false;
            string expectedHash = ComputeFilesSha256(bundledDir, bundledScripts);
            return !string.IsNullOrEmpty(expectedHash) && string.Equals(scriptsSha256, expectedHash, StringComparison.Ordinal);
        }
        catch { return false; }
    }

    private static string ComputeFilesSha256(string baseDir, List<string> relPaths)
    {
        try
        {
            using (var sha = SHA256.Create())
            using (var ms = new MemoryStream())
            {
                foreach (string rel in relPaths)
                {
                    byte[] header = Encoding.UTF8.GetBytes(rel + "\n");
                    ms.Write(header, 0, header.Length);
                    byte[] body = File.ReadAllBytes(Path.Combine(baseDir, rel.Replace('/', Path.DirectorySeparatorChar)));
                    ms.Write(body, 0, body.Length);
                }
                byte[] digest = sha.ComputeHash(ms.ToArray());
                return BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant();
            }
        }
        catch { return ""; }
    }

    private static List<string> ReadValidatedAssetList(string dir, Dictionary<string, object> raw, string key, string expectedExt, int maxItems, List<string> errors, bool required)
    {
        var output = new List<string>();
        if (!raw.ContainsKey(key) || raw[key] == null) { if (required) errors.Add("缺少必需字段 " + key); return output; }
        var items = raw[key] as ArrayList;
        if (items == null) { errors.Add(key + " 必须是字符串数组"); return output; }
        if (required && items.Count == 0) errors.Add(key + " 至少包含 1 个文件");
        if (items.Count > maxItems) errors.Add(key + " 数量不能超过 " + maxItems + " 个");
        for (int i = 0; i < items.Count && i < maxItems; i++)
        {
            string rel = items[i] as string;
            if (!IsSafeExistingAsset(dir, rel, expectedExt)) errors.Add(key + " 包含无效或缺失路径：" + (rel ?? "(空)"));
            else output.Add(rel.Replace('\\', '/'));
        }
        return output;
    }

    private static bool IsSafeExistingAsset(string baseDir, string relPath, string expectedExt)
    {
        if (string.IsNullOrWhiteSpace(relPath)) return false;
        string normalized = relPath.Replace('\\', '/');
        if (normalized.StartsWith("/", StringComparison.Ordinal) || normalized.Contains(":") || normalized.Contains("..")) return false;
        if (expectedExt != null && !normalized.EndsWith(expectedExt, StringComparison.OrdinalIgnoreCase)) return false;
        string fullRoot = Path.GetFullPath(baseDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string fullTarget = Path.GetFullPath(Path.Combine(baseDir, normalized.Replace('/', Path.DirectorySeparatorChar)));
        if (!fullTarget.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullTarget)) return false;
        return new FileInfo(fullTarget).Length <= MaxThemeAssetBytes;
    }

    private static Dictionary<string, object> ParseChromeSpec(Dictionary<string, object> raw, List<string> errors)
    {
        if (!raw.ContainsKey("chrome") || raw["chrome"] == null) return null;
        var chromeObj = raw["chrome"] as Dictionary<string, object>;
        if (chromeObj == null) { errors.Add("chrome 必须是包含 light/dark 的对象"); return null; }
        var cleaned = new Dictionary<string, object>();
        foreach (string mode in new[] { "light", "dark" })
        {
            if (!chromeObj.ContainsKey(mode) || chromeObj[mode] == null) continue;
            var spec = chromeObj[mode] as Dictionary<string, object>;
            if (spec == null) { errors.Add("chrome." + mode + " 格式无效"); continue; }
            var m = new Dictionary<string, string>();
            foreach (string field in new[] { "background", "text", "accent", "divider" })
            {
                string hex = ReadString(spec, field, "");
                if (!string.IsNullOrEmpty(hex))
                {
                    if (!HexColorRegex.IsMatch(hex)) errors.Add("chrome." + mode + "." + field + " 必须为 #RRGGBB");
                    else m[field] = hex.ToLowerInvariant();
                }
            }
            if (m.Count > 0) cleaned[mode] = m;
        }
        return cleaned.Count > 0 ? cleaned : null;
    }

    private void OpenThemeDirectory(string themeId)
    {
        Directory.CreateDirectory(ThemesRootPath);
        string target = ThemesRootPath;
        if (!string.IsNullOrEmpty(themeId) && ThemeIdRegex.IsMatch(themeId))
        {
            string candidate = Path.Combine(ThemesRootPath, themeId);
            if (Directory.Exists(candidate)) target = candidate;
        }
        try { Process.Start("explorer.exe", "\"" + target + "\""); } catch { }
    }

    private string DeleteThemePack(string themeId)
    {
        if (string.IsNullOrEmpty(themeId) || !ThemeIdRegex.IsMatch(themeId) || ReservedThemeIds.Contains(themeId)) return "皮肤包编号无效。";
        string fullRoot = Path.GetFullPath(ThemesRootPath).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string target = Path.GetFullPath(Path.Combine(ThemesRootPath, themeId));
        if (!target.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase) || !Directory.Exists(target)) return "未找到该皮肤包目录。";
        themeWatcherPaused = true;
        try { Directory.Delete(target, true); return ""; }
        catch (Exception ex) { return "删除皮肤包失败：" + ex.Message; }
        finally { themeWatcherPaused = false; }
    }

    private void ExportThemePackDialog(CoreWebView2 web, string reqId, string themeId)
    {
        if (string.IsNullOrEmpty(themeId) || !ThemeIdRegex.IsMatch(themeId))
        {
            PostWorkspaceMessage(web, new { type = "themes:export-result", id = reqId, ok = false, error = "皮肤包编号无效。" });
            return;
        }
        string srcDir = Path.Combine(ThemesRootPath, themeId);
        if (!Directory.Exists(srcDir))
        {
            PostWorkspaceMessage(web, new { type = "themes:export-result", id = reqId, ok = false, error = "未找到该皮肤包目录。" });
            return;
        }
        using (var dialog = new SaveFileDialog())
        {
            dialog.Title = "导出 DoNote 皮肤包以分享";
            dialog.Filter = "DoNote 皮肤包 (*.dntheme)|*.dntheme|ZIP 压缩包 (*.zip)|*.zip";
            dialog.FileName = themeId + ".dntheme";
            if (dialog.ShowDialog(this) != DialogResult.OK || string.IsNullOrWhiteSpace(dialog.FileName))
            {
                PostWorkspaceMessage(web, new { type = "themes:export-result", id = reqId, ok = false, cancelled = true });
                return;
            }
            try
            {
                if (File.Exists(dialog.FileName)) File.Delete(dialog.FileName);
                ZipFile.CreateFromDirectory(srcDir, dialog.FileName, CompressionLevel.Optimal, true);
                PostWorkspaceMessage(web, new { type = "themes:export-result", id = reqId, ok = true, path = dialog.FileName });
            }
            catch (Exception ex)
            {
                PostWorkspaceMessage(web, new { type = "themes:export-result", id = reqId, ok = false, error = "导出失败：" + ex.Message });
            }
        }
    }

    private void ImportThemeFromFolderDialog(CoreWebView2 web, string reqId)
    {
        using (var dialog = new FolderBrowserDialog { Description = "选择包含 theme.json 的 DoNote 皮肤包文件夹", ShowNewFolderButton = false })
        {
            if (dialog.ShowDialog(this) != DialogResult.OK || string.IsNullOrWhiteSpace(dialog.SelectedPath))
            {
                PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = false, cancelled = true });
                return;
            }
            string installedId;
            string error = InstallThemeFromDirectory(dialog.SelectedPath, out installedId);
            PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = string.IsNullOrEmpty(error), themeId = installedId, error = error });
            if (string.IsNullOrEmpty(error)) PublishThemeCatalog(web, "import");
        }
    }

    private void ImportThemeFromZipDialog(CoreWebView2 web, string reqId)
    {
        using (var dialog = new OpenFileDialog { Title = "选择 DoNote 皮肤包压缩文件（.zip / .dntheme）", Filter = "DoNote 皮肤包 (*.zip;*.dntheme)|*.zip;*.dntheme|所有文件 (*.*)|*.*" })
        {
            if (dialog.ShowDialog(this) != DialogResult.OK || string.IsNullOrWhiteSpace(dialog.FileName))
            {
                PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = false, cancelled = true });
                return;
            }
            string installedId;
            string error = InstallThemeFromZipFile(dialog.FileName, out installedId);
            PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = string.IsNullOrEmpty(error), themeId = installedId, error = error });
            if (string.IsNullOrEmpty(error)) PublishThemeCatalog(web, "import");
        }
    }

    private void ImportThemeFromDroppedPayload(CoreWebView2 web, string reqId, Dictionary<string, object> msg)
    {
        string installedId = "", error = "";
        string tempStage = Path.Combine(Path.GetTempPath(), "donote-theme-stage-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(tempStage);
            string zipBase64 = ReadString(msg, "zipBase64", "");
            if (!string.IsNullOrEmpty(zipBase64))
            {
                byte[] bytes = Convert.FromBase64String(zipBase64);
                if (bytes.Length > MaxThemeTotalBytes) throw new InvalidDataException("皮肤包压缩文件超过 32 MB 上限。");
                string tempZip = Path.Combine(tempStage, "pack.zip");
                File.WriteAllBytes(tempZip, bytes);
                error = InstallThemeFromZipFile(tempZip, out installedId);
            }
            else
            {
                var files = msg.ContainsKey("files") ? msg["files"] as ArrayList : null;
                if (files == null || files.Count == 0) throw new InvalidDataException("拖入内容为空。");
                if (files.Count > MaxThemeFileCount) throw new InvalidDataException("皮肤包文件数超过 240 上限。");
                long totalBytes = 0;
                foreach (object item in files)
                {
                    var entry = item as Dictionary<string, object>;
                    if (entry == null) continue;
                    string rel = ReadString(entry, "path", "").Replace('\\', '/').TrimStart('/');
                    if (string.IsNullOrEmpty(rel) || rel.Contains("..") || rel.Contains(":")) continue;
                    if (!AllowedThemeExtensions.Contains(Path.GetExtension(rel))) continue;
                    byte[] data = Convert.FromBase64String(ReadString(entry, "base64", ""));
                    if (data.Length > MaxThemeAssetBytes) throw new InvalidDataException("单个文件超过 4 MB 上限：" + rel);
                    totalBytes += data.Length;
                    if (totalBytes > MaxThemeTotalBytes) throw new InvalidDataException("皮肤包总大小超过 32 MB 上限。");
                    string dest = Path.GetFullPath(Path.Combine(tempStage, rel.Replace('/', Path.DirectorySeparatorChar)));
                    if (!dest.StartsWith(tempStage, StringComparison.OrdinalIgnoreCase)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    File.WriteAllBytes(dest, data);
                }
                string sourceRoot = ResolveManifestRoot(tempStage);
                error = string.IsNullOrEmpty(sourceRoot) ? "拖入的文件夹中未找到 theme.json 清单文件。" : InstallThemeFromDirectory(sourceRoot, out installedId);
            }
        }
        catch (Exception ex) { error = "导入皮肤包失败：" + ex.Message; }
        finally { try { if (Directory.Exists(tempStage)) Directory.Delete(tempStage, true); } catch { } }
        PostWorkspaceMessage(web, new { type = "themes:import-result", id = reqId, ok = string.IsNullOrEmpty(error), themeId = installedId, error = error });
        if (string.IsNullOrEmpty(error)) PublishThemeCatalog(web, "import");
    }

    private string InstallThemeFromZipFile(string zipPath, out string installedId)
    {
        installedId = "";
        string tempStage = Path.Combine(Path.GetTempPath(), "donote-theme-zip-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(tempStage);
            long totalBytes = 0;
            int fileCount = 0;
            using (var archive = ZipFile.OpenRead(zipPath))
            {
                foreach (var entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    string rel = entry.FullName.Replace('\\', '/').TrimStart('/');
                    if (rel.Contains("..") || rel.Contains(":")) continue;
                    if (!AllowedThemeExtensions.Contains(Path.GetExtension(rel))) continue;
                    if (++fileCount > MaxThemeFileCount) return "皮肤包文件数超过 240 上限。";
                    if (entry.Length > MaxThemeAssetBytes) return "皮肤包内单个文件超过 4 MB：" + rel;
                    totalBytes += entry.Length;
                    if (totalBytes > MaxThemeTotalBytes) return "皮肤包总大小超过 32 MB 上限。";
                    string dest = Path.GetFullPath(Path.Combine(tempStage, rel.Replace('/', Path.DirectorySeparatorChar)));
                    if (!dest.StartsWith(tempStage, StringComparison.OrdinalIgnoreCase)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    entry.ExtractToFile(dest, true);
                }
            }
            string sourceRoot = ResolveManifestRoot(tempStage);
            return string.IsNullOrEmpty(sourceRoot) ? "压缩包内未找到 theme.json 清单文件。" : InstallThemeFromDirectory(sourceRoot, out installedId);
        }
        catch (Exception ex) { return "解压皮肤包失败：" + ex.Message; }
        finally { try { if (Directory.Exists(tempStage)) Directory.Delete(tempStage, true); } catch { } }
    }

    private static string ResolveManifestRoot(string stageDir)
    {
        if (File.Exists(Path.Combine(stageDir, "theme.json"))) return stageDir;
        string[] subDirs = Directory.GetDirectories(stageDir);
        if (subDirs.Length == 1 && File.Exists(Path.Combine(subDirs[0], "theme.json"))) return subDirs[0];
        return "";
    }

    // 原子替换安装：先复制到同卷 .staging，再移走旧版至 .bak、切换新目录、清理 .bak，异常时回滚旧皮肤。
    private string InstallThemeFromDirectory(string sourceDir, out string installedId)
    {
        installedId = "";
        string manifestPath = Path.Combine(sourceDir, "theme.json");
        if (!File.Exists(manifestPath)) return "所选目录缺少必需的 theme.json 文件。";
        Dictionary<string, object> raw;
        try { raw = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(manifestPath, Encoding.UTF8)); }
        catch (Exception ex) { return "theme.json 格式错误：" + ex.Message; }
        string id = raw != null ? ReadString(raw, "id", "") : "";
        if (!ThemeIdRegex.IsMatch(id) || ReservedThemeIds.Contains(id))
            return "theme.json 中的 id 无效（仅允许 2–40 位小写字母/数字/连字符，且不可占用内置名）。";

        var preCheck = ValidateThemePackDirectory(sourceDir, id);
        if (!(bool)preCheck["valid"])
        {
            var errs = preCheck["errors"] as List<string>;
            return "皮肤包校验未通过：" + (errs != null && errs.Count > 0 ? string.Join("；", errs) : "结构无效");
        }

        Directory.CreateDirectory(ThemesRootPath);
        string destDir = Path.Combine(ThemesRootPath, id);
        string fullSrc = Path.GetFullPath(sourceDir).TrimEnd(Path.DirectorySeparatorChar);
        string fullDst = Path.GetFullPath(destDir).TrimEnd(Path.DirectorySeparatorChar);
        if (!string.Equals(fullSrc, fullDst, StringComparison.OrdinalIgnoreCase))
        {
            string staging = destDir + "." + Guid.NewGuid().ToString("N").Substring(0, 6) + ".staging";
            string backup = destDir + "." + Guid.NewGuid().ToString("N").Substring(0, 6) + ".bak";
            themeWatcherPaused = true;
            try
            {
                CopyThemeDirectoryFiltered(sourceDir, staging);
                if (Directory.Exists(destDir)) Directory.Move(destDir, backup);
                try
                {
                    Directory.Move(staging, destDir);
                    if (Directory.Exists(backup)) Directory.Delete(backup, true);
                }
                catch
                {
                    if (!Directory.Exists(destDir) && Directory.Exists(backup)) Directory.Move(backup, destDir);
                    throw;
                }
            }
            catch (Exception ex) { return "写入皮肤包失败：" + ex.Message; }
            finally
            {
                try { if (Directory.Exists(staging)) Directory.Delete(staging, true); } catch { }
                themeWatcherPaused = false;
            }
        }
        installedId = id;
        return "";
    }

    private static void CopyThemeDirectoryFiltered(string src, string dst)
    {
        Directory.CreateDirectory(dst);
        foreach (string file in Directory.GetFiles(src))
        {
            if (!AllowedThemeExtensions.Contains(Path.GetExtension(file))) continue;
            if (new FileInfo(file).Length > MaxThemeAssetBytes) continue;
            File.Copy(file, Path.Combine(dst, Path.GetFileName(file)), true);
        }
        foreach (string sub in Directory.GetDirectories(src))
        {
            string name = Path.GetFileName(sub);
            if (string.IsNullOrEmpty(name) || name.StartsWith(".", StringComparison.Ordinal)) continue;
            CopyThemeDirectoryFiltered(sub, Path.Combine(dst, name));
        }
    }

    private static string ReadString(Dictionary<string, object> dict, string key, string fallback)
    {
        if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return fallback;
        string val = dict[key] as string;
        return val != null ? val.Trim() : fallback;
    }

    private static int ReadInt(Dictionary<string, object> dict, string key, int fallback)
    {
        if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return fallback;
        try { return Convert.ToInt32(dict[key]); }
        catch { return fallback; }
    }
}
