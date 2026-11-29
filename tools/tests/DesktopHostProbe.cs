/*
 * [INPUT]: 接收临时测试日志目录与宿主机编译后的 DesktopDiagnostics 模块。
 * [OUTPUT]: 验证崩溃日志写入、公网/私有 IPv4/IPv6 地址分类与真实 DNS 防 SSRF 解析拦截。
 * [POS]: 桌面宿主稳定性与安全边界的自动化验证探针，由 test-desktop-host.ps1 编译运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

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

        // 4. RSA-2048 release manifest signing & rejection of unsigned / tampered / wrong-key manifests
        VerifyUpdateSignatureCases();

        // 5. Atomic file replacement (including read-only overwrite & locked-file rollback safety)
        VerifyAtomicFileReplacement(tempRoot);

        Console.WriteLine("DESKTOP_HOST_PROBE_OK");
        return 0;
    }

    private static void VerifyUpdateSignatureCases()
    {
        string testPrivXml, testPubXml, attackerPrivXml;
        using (var rsa1 = new RSACryptoServiceProvider(2048))
        {
            rsa1.PersistKeyInCsp = false;
            testPrivXml = rsa1.ToXmlString(true);
            testPubXml = rsa1.ToXmlString(false);
        }
        using (var rsa2 = new RSACryptoServiceProvider(2048))
        {
            rsa2.PersistKeyInCsp = false;
            attackerPrivXml = rsa2.ToXmlString(true);
        }
        var shaA = new string('a', 64);
        var shaB = new string('b', 64);
        var artifacts = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { "DoNote-Windows-x64-r146.zip", shaA },
            { "DoNote-Update-26.1145.0091-to-r146.zip", shaB }
        };
        var canonical = UpdateSignature.BuildCanonicalPayload("r146", "26.1146.0092", "26.1145.0091", artifacts);
        var goodSig = UpdateSignature.SignPayload(canonical, testPrivXml);
        var serializer = new JavaScriptSerializer();
        var validJson = serializer.Serialize(new
        {
            revision = "r146",
            version = "26.1146.0092",
            baseVersion = "26.1145.0091",
            signatureAlgorithm = "RSA-SHA256",
            signature = goodSig,
            artifacts = new object[]
            {
                new { name = "DoNote-Windows-x64-r146.zip", sha256 = shaA },
                new { name = "DoNote-Update-26.1145.0091-to-r146.zip", sha256 = shaB }
            }
        });
        var verified = UpdateSignature.VerifySignedReleaseReport(validJson, "r146", "26.1146.0092", testPubXml);
        Assert(verified["DoNote-Windows-x64-r146.zip"] == shaA, "Signed artifact hash mismatch");

        // Reject unsigned manifest
        var unsignedJson = serializer.Serialize(new
        {
            revision = "r146",
            version = "26.1146.0092",
            baseVersion = "26.1145.0091",
            artifacts = new object[] { new { name = "DoNote-Windows-x64-r146.zip", sha256 = shaA } }
        });
        AssertThrows(delegate { UpdateSignature.VerifySignedReleaseReport(unsignedJson, "r146", "26.1146.0092", testPubXml); },
            "Unsigned release manifest must be rejected");

        // Reject tampered hash with original signature
        var tamperedJson = validJson.Replace(shaA, new string('c', 64));
        AssertThrows(delegate { UpdateSignature.VerifySignedReleaseReport(tamperedJson, "r146", "26.1146.0092", testPubXml); },
            "Tampered artifact hash must be rejected");

        // Reject manifest signed by attacker private key
        var attackerSig = UpdateSignature.SignPayload(canonical, attackerPrivXml);
        var attackerJson = validJson.Replace(goodSig, attackerSig);
        AssertThrows(delegate { UpdateSignature.VerifySignedReleaseReport(attackerJson, "r146", "26.1146.0092", testPubXml); },
            "Wrong-key signed manifest must be rejected");
    }

    private static void VerifyAtomicFileReplacement(string tempRoot)
    {
        var atomicDir = Path.Combine(tempRoot, "atomic");
        Directory.CreateDirectory(atomicDir);
        var target = Path.Combine(atomicDir, "DoNote.dll");
        File.WriteAllText(target, "ORIGINAL-V1");
        File.SetAttributes(target, FileAttributes.ReadOnly);

        var incoming1 = Path.Combine(tempRoot, "incoming-v2.tmp");
        File.WriteAllText(incoming1, "UPDATED-V2");
        SetupPackage.ReplaceFileAtomically(incoming1, target);
        Assert(File.ReadAllText(target) == "UPDATED-V2", "Atomic replace must update read-only target");
        Assert(Directory.GetFiles(atomicDir).Length == 1, "Atomic replace must clean up temporary staging/backup files");

        // Simulate failure during replace (locked target): original V2 content MUST survive intact!
        var incoming2 = Path.Combine(tempRoot, "incoming-v3.tmp");
        File.WriteAllText(incoming2, "BROKEN-V3");
        using (var lockStream = new FileStream(target, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            AssertThrows(delegate { SetupPackage.ReplaceFileAtomically(incoming2, target); },
                "Locked target replace should throw IOException");
        }
        Assert(File.ReadAllText(target) == "UPDATED-V2", "Original target must remain intact when atomic replace fails");
        Assert(Directory.GetFiles(atomicDir).Length == 1, "Failed atomic replace must clean up staged file");
    }

    private static void AssertThrows(Action action, string message)
    {
        bool threw = false;
        try { action(); }
        catch { threw = true; }
        Assert(threw, message);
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
