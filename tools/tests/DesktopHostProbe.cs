/*
 * [INPUT]: 接收临时测试日志目录与宿主机编译后的 DesktopDiagnostics 模块。
 * [OUTPUT]: 验证崩溃日志写入、公网/私有 IPv4/IPv6 地址分类与真实 DNS 防 SSRF 解析拦截。
 * [POS]: 桌面宿主稳定性与安全边界的自动化验证探针，由 test-desktop-host.ps1 编译运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.IO;
using System.Net;
using System.Threading.Tasks;

internal static class DesktopHostProbe
{
    private static int Main(string[] args)
    {
        if (args.Length < 1)
        {
            Console.Error.WriteLine("Usage: DesktopHostProbe.exe <tempRoot>");
            return 2;
        }
        var tempRoot = Path.GetFullPath(args[0]);
        var logDir = Path.Combine(tempRoot, "logs");
        var dataDir = Path.Combine(tempRoot, "Data");
        Directory.CreateDirectory(dataDir);
        Environment.SetEnvironmentVariable("DONOTE_LOG_DIR", logDir);

        // 1. Crash log writer must create crash-*.log inside logDir and never touch Data/
        var logged = DesktopDiagnostics.WriteCrashLog("FaultInjectionProbe", new InvalidOperationException("模拟宿主消息循环故障"));
        Assert(!string.IsNullOrEmpty(logged) && File.Exists(logged), "Crash log file should exist");
        Assert(logged.StartsWith(logDir, StringComparison.OrdinalIgnoreCase), "Crash log must reside inside DONOTE_LOG_DIR");
        Assert(Directory.GetFiles(dataDir).Length == 0, "Data directory must remain untouched");
        var text = File.ReadAllText(logged);
        Assert(text.IndexOf("FaultInjectionProbe", StringComparison.Ordinal) >= 0, "Crash log must contain source tag");
        Assert(text.IndexOf("InvalidOperationException", StringComparison.Ordinal) >= 0, "Crash log must contain exception type");
        Assert(text.IndexOf("模拟宿主消息循环故障", StringComparison.Ordinal) >= 0, "Crash log must contain message");

        // 2. Public vs private/loopback/Fake-IP/IPv6 classification
        string[] blockedIps = new[]
        {
            "0.0.0.0", "127.0.0.1", "127.255.255.254",
            "10.0.0.1", "10.255.0.8",
            "172.16.0.1", "172.31.255.254",
            "192.168.0.1", "192.168.123.45",
            "169.254.169.254", "100.64.0.1", "100.127.255.254",
            "198.18.0.2", "198.19.255.254",
            "224.0.0.1", "255.255.255.255",
            "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1",
            "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:192.168.1.1",
            "2002:7f00:0001::1", "2001:db8::1"
        };
        foreach (var raw in blockedIps)
        {
            var ip = IPAddress.Parse(raw);
            Assert(!DesktopDiagnostics.IsPublicIpAddress(ip), "Private/reserved IP should be blocked: " + raw);
        }

        string[] publicIps = new[]
        {
            "1.1.1.1", "8.8.8.8", "93.184.216.34", "172.15.255.254", "172.32.0.1",
            "2606:4700:4700::1111"
        };
        foreach (var raw in publicIps)
        {
            var ip = IPAddress.Parse(raw);
            Assert(DesktopDiagnostics.IsPublicIpAddress(ip), "Public IP should be allowed: " + raw);
        }

        // 3. Syntax & DNS resolution SSRF verification
        AssertRejectedAsync("http://localhost/").GetAwaiter().GetResult();
        AssertRejectedAsync("http://127.0.0.1/").GetAwaiter().GetResult();
        AssertRejectedAsync("https://yams-one.example/index.html").GetAwaiter().GetResult();
        AssertRejectedAsync("http://intranet.local/").GetAwaiter().GetResult();
        AssertRejectedAsync("https://example.com:8443/").GetAwaiter().GetResult();
        AssertRejectedAsync("http://127.0.0.1.sslip.io/").GetAwaiter().GetResult();
        AssertRejectedAsync("http://10.0.0.1.nip.io/").GetAwaiter().GetResult();
        Assert(!DesktopDiagnostics.CheckPublicHostCachedOrResolve("http://127.0.0.1.sslip.io/"),
            "Sync cache/resolve guard must reject 127.0.0.1.sslip.io");

        Console.WriteLine("DESKTOP_HOST_PROBE_OK");
        return 0;
    }

    private static async Task AssertRejectedAsync(string url)
    {
        bool rejected = false;
        try
        {
            await DesktopDiagnostics.VerifyPublicWebAddressAsync(url);
        }
        catch (Exception)
        {
            rejected = true;
        }
        Assert(rejected, "URL must be rejected by SSRF guard: " + url);
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException("Assertion failed: " + message);
    }
}
