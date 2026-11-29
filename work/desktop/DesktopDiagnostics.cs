/**
 * [INPUT]: 接收未捕获的 UI 线程/后台任务异常、崩溃上下文标签与待访问的外部网页 URL。
 * [OUTPUT]: 提供 InstallGlobalHandlers、WriteCrashLog、IsPublicIpAddress 与 VerifyPublicWebAddressAsync。
 * [POS]: 桌面宿主全局异常兜底日志（写入 %LOCALAPPDATA%\DoNote\logs）与真实 DNS 解析防 SSRF 校验模块。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class DesktopDiagnostics
{
    private const string WorkspaceHost = "yams-one.example";
    private static readonly ConcurrentDictionary<string, Tuple<bool, long>> DnsSafetyCache =
        new ConcurrentDictionary<string, Tuple<bool, long>>(StringComparer.OrdinalIgnoreCase);
    private static int handlersInstalled;
    private static long lastDialogTicks;
    internal static Action<string, string> OnRecoverableError { get; set; }

    internal static string GetLogDirectory()
    {
        var overrideDir = Environment.GetEnvironmentVariable("DONOTE_LOG_DIR");
        if (!string.IsNullOrWhiteSpace(overrideDir))
            return Path.GetFullPath(overrideDir);
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrWhiteSpace(localAppData))
            localAppData = Path.GetTempPath();
        return Path.Combine(localAppData, "DoNote", "logs");
    }

    internal static void InstallGlobalHandlers()
    {
        if (Interlocked.Exchange(ref handlersInstalled, 1) != 0) return;
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (sender, args) =>
        {
            var path = WriteCrashLog("UIThreadException", args.Exception);
            NotifyRecoverableError(args.Exception != null ? args.Exception.Message : "界面操作发生未预期错误。", path);
        };
        AppDomain.CurrentDomain.UnhandledException += (sender, args) =>
        {
            var ex = args.ExceptionObject as Exception ?? new Exception(Convert.ToString(args.ExceptionObject));
            var path = WriteCrashLog(args.IsTerminating ? "AppDomainTerminating" : "AppDomainUnhandled", ex);
            if (!args.IsTerminating)
                NotifyRecoverableError(ex.Message, path);
        };
        TaskScheduler.UnobservedTaskException += (sender, args) =>
        {
            WriteCrashLog("UnobservedTaskException", args.Exception);
            args.SetObserved();
        };
    }

    private static void NotifyRecoverableError(string message, string logPath)
    {
        var callback = OnRecoverableError;
        if (callback != null)
        {
            try { callback(message, logPath); return; }
            catch { }
        }
        var now = DateTime.UtcNow.Ticks;
        var prev = Interlocked.Read(ref lastDialogTicks);
        if (now - prev < TimeSpan.FromSeconds(5).Ticks) return;
        Interlocked.Exchange(ref lastDialogTicks, now);
        try
        {
            MessageBox.Show(
                "DoNote 拦截了一次内部异常，当前窗口已保持运行。\n\n原因：" + message +
                (string.IsNullOrEmpty(logPath) ? "" : "\n诊断日志：" + logPath),
                "DoNote 异常保护",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning);
        }
        catch { }
    }

    internal static string WriteCrashLog(string source, Exception error)
    {
        try
        {
            var dir = GetLogDirectory();
            Directory.CreateDirectory(dir);
            PruneOldLogs(dir);
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff", CultureInfo.InvariantCulture);
            var filePath = Path.Combine(dir, "crash-" + stamp + "-" + Guid.NewGuid().ToString("N").Substring(0, 6) + ".log");
            var sb = new StringBuilder();
            sb.AppendLine("Timestamp: " + DateTime.Now.ToString("O", CultureInfo.InvariantCulture));
            sb.AppendLine("Source: " + (source ?? "Unknown"));
            sb.AppendLine("OS: " + Environment.OSVersion);
            sb.AppendLine("CLR: " + Environment.Version);
            if (error != null)
            {
                sb.AppendLine("ExceptionType: " + error.GetType().FullName);
                sb.AppendLine("Message: " + error.Message);
                sb.AppendLine("StackTrace:");
                sb.AppendLine(error.ToString());
            }
            File.WriteAllText(filePath, sb.ToString(), new UTF8Encoding(false));
            return filePath;
        }
        catch
        {
            return "";
        }
    }

    internal static string AppendAuditLog(string fileName, string line)
    {
        try
        {
            var dir = GetLogDirectory();
            Directory.CreateDirectory(dir);
            var path = Path.Combine(dir, fileName);
            var entry = DateTime.Now.ToString("O", CultureInfo.InvariantCulture) + " " + line + Environment.NewLine;
            File.AppendAllText(path, entry, new UTF8Encoding(false));
            return path;
        }
        catch
        {
            return "";
        }
    }

    private static void PruneOldLogs(string dir)
    {
        try
        {
            var files = Directory.GetFiles(dir, "crash-*.log");
            if (files.Length <= 40) return;
            Array.Sort(files, StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < files.Length - 40; i++)
            {
                try { File.Delete(files[i]); } catch { }
            }
        }
        catch { }
    }

    internal static bool IsPublicWebAddressSyntax(string value, out Uri uri)
    {
        uri = null;
        if (string.IsNullOrWhiteSpace(value) || value.Length > 2048 || !Uri.TryCreate(value, UriKind.Absolute, out uri) ||
            (uri.Scheme != "https" && uri.Scheme != "http") || uri.HostNameType != UriHostNameType.Dns ||
            !uri.IsDefaultPort || uri.UserInfo.Length != 0)
            return false;
        string host = uri.IdnHost.TrimEnd('.').ToLowerInvariant();
        int dot = host.LastIndexOf('.');
        if (dot <= 0 || dot == host.Length - 1) return false;
        string suffix = host.Substring(dot + 1);
        int numericTld;
        if (int.TryParse(suffix, out numericTld)) return false;
        return host != WorkspaceHost && !host.EndsWith(".home.arpa", StringComparison.Ordinal) &&
            suffix != "localhost" && suffix != "local" && suffix != "internal" && suffix != "lan" &&
            suffix != "test" && suffix != "onion" && suffix != "invalid" && suffix != "example";
    }

    internal static bool IsPublicIpAddress(IPAddress address)
    {
        if (address == null) return false;
        if (IPAddress.IsLoopback(address)) return false;
        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (address.Equals(IPAddress.IPv6None) || address.Equals(IPAddress.IPv6Any) ||
                address.IsIPv6LinkLocal || address.IsIPv6SiteLocal || address.IsIPv6Multicast || address.IsIPv6Teredo)
                return false;
            byte[] v6 = address.GetAddressBytes();
            // IPv4-mapped IPv6 ::ffff:a.b.c.d
            bool isV4Mapped = true;
            for (int i = 0; i < 10; i++) { if (v6[i] != 0) { isV4Mapped = false; break; } }
            if (isV4Mapped && v6[10] == 0xff && v6[11] == 0xff)
                return IsPublicIpv4Bytes(v6[12], v6[13], v6[14], v6[15]);
            // ::/128 or ::ffff:0:a.b.c.d
            if ((v6[0] & 0xfe) == 0xfc) return false; // fc00::/7 Unique Local
            if (v6[0] == 0x20 && v6[1] == 0x01 && v6[2] == 0x0d && v6[3] == 0xb8) return false; // 2001:db8::/32 doc
            if (v6[0] == 0x20 && v6[1] == 0x02) // 6to4 2002::/16 embeds IPv4 in bytes 2..5
                return IsPublicIpv4Bytes(v6[2], v6[3], v6[4], v6[5]);
            return true;
        }
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            byte[] b = address.GetAddressBytes();
            return IsPublicIpv4Bytes(b[0], b[1], b[2], b[3]);
        }
        return false;
    }

    private static bool IsPublicIpv4Bytes(byte b0, byte b1, byte b2, byte b3)
    {
        if (b0 == 0 || b0 == 10 || b0 == 127) return false;
        if (b0 == 100 && (b1 & 0xc0) == 64) return false;       // 100.64.0.0/10 CGNAT
        if (b0 == 169 && b1 == 254) return false;               // 169.254.0.0/16 Link-local / Cloud metadata
        if (b0 == 172 && b1 >= 16 && b1 <= 31) return false;    // 172.16.0.0/12 RFC1918
        if (b0 == 192 && b1 == 168) return false;               // 192.168.0.0/16 RFC1918
        if (b0 == 192 && b1 == 0 && (b2 == 0 || b2 == 2)) return false;
        if (b0 == 198 && (b1 == 18 || b1 == 19)) return false;  // 198.18.0.0/15 Benchmark / Fake-IP
        if (b0 == 198 && b1 == 51 && b2 == 100) return false;   // TEST-NET-2
        if (b0 == 203 && b1 == 0 && b2 == 113) return false;    // TEST-NET-3
        if (b0 >= 224) return false;                            // Multicast & Reserved (224..255)
        return true;
    }

    internal static async Task<Uri> VerifyPublicWebAddressAsync(string value)
    {
        Uri uri;
        if (!IsPublicWebAddressSyntax(value, out uri))
            throw new ArgumentException("网页地址无效，仅支持公开标准端口的 HTTP/HTTPS 域名。");
        string host = uri.IdnHost.TrimEnd('.').ToLowerInvariant();
        IPAddress[] addresses;
        try
        {
            var resolveTask = Dns.GetHostAddressesAsync(host);
            if (await Task.WhenAny(resolveTask, Task.Delay(5000)) != resolveTask)
                throw new IOException("域名解析超时，请检查网络连接。");
            addresses = await resolveTask;
        }
        catch (Exception ex)
        {
            DnsSafetyCache[host] = Tuple.Create(false, DateTime.UtcNow.AddSeconds(15).Ticks);
            if (ex is IOException) throw;
            throw new ArgumentException("无法解析目标网页域名。");
        }
        if (addresses == null || addresses.Length == 0)
        {
            DnsSafetyCache[host] = Tuple.Create(false, DateTime.UtcNow.AddSeconds(15).Ticks);
            throw new ArgumentException("目标网页域名未返回有效地址。");
        }
        foreach (var addr in addresses)
        {
            if (!IsPublicIpAddress(addr))
            {
                DnsSafetyCache[host] = Tuple.Create(false, DateTime.UtcNow.AddMinutes(2).Ticks);
                throw new ArgumentException("目标域名解析到了本机或内网私有地址，已拦截访问。");
            }
        }
        DnsSafetyCache[host] = Tuple.Create(true, DateTime.UtcNow.AddMinutes(2).Ticks);
        return uri;
    }

    internal static bool CheckPublicHostCachedOrResolve(string url)
    {
        Uri uri;
        if (!IsPublicWebAddressSyntax(url, out uri)) return false;
        string host = uri.IdnHost.TrimEnd('.').ToLowerInvariant();
        Tuple<bool, long> cached;
        var now = DateTime.UtcNow.Ticks;
        if (DnsSafetyCache.TryGetValue(host, out cached) && cached.Item2 > now)
            return cached.Item1;
        try
        {
            var addresses = Dns.GetHostAddresses(host);
            bool safe = addresses != null && addresses.Length > 0;
            if (safe)
            {
                foreach (var addr in addresses)
                {
                    if (!IsPublicIpAddress(addr)) { safe = false; break; }
                }
            }
            DnsSafetyCache[host] = Tuple.Create(safe, DateTime.UtcNow.AddSeconds(safe ? 90 : 30).Ticks);
            return safe;
        }
        catch
        {
            DnsSafetyCache[host] = Tuple.Create(false, DateTime.UtcNow.AddSeconds(15).Ticks);
            return false;
        }
    }
}
