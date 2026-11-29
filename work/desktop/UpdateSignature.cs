/*
 * [INPUT]: 接收发行说明 JSON（revision、version、baseVersion、artifacts、signature）或待签名字段。
 * [OUTPUT]: 提供 BuildCanonicalPayload、SignManifestJson 与 VerifySignedReleaseArtifacts（RSA-2048 + SHA-256）。
 * [POS]: 在线自动更新与发布脚本共用的非对称签名验签模块，防止仓库 Token 泄露或中间人伪造更新包。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class UpdateSignature
{
    internal const string SignatureScheme = "RSA-SHA256";
    internal const string OfficialPublicKeyXml =
        "<RSAKeyValue><Modulus>3q+8XrKTRHRH28VO7OZJJph9Mob0X1dVjwJIc3szpMBEQ+XLyXEU22F6rFTuJGw6BbNMDrZR14Wf8C2CtOf43WBSxMDB3zceMizvXUX/xfmed7lvbPlp+wU4aQAffpYMhvWceezeeteiTPdJrXsvnn9dU4+kSFAMGCMompONkGx11CucaaewDMG9IrD88OXBum92vchPYhcFcbne88AbTflWSYwXcGg2daV/27YtRcTtwoyORvIrjJ72UdF8vwVpYlpecAYNiY4OcTSInb2NEQaDvQ7GIz260VngEYVoheD74bXbTAW+WU1hHacWvl4N8eA3Lhz5dRnHN0zlWwhHRQ==</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>";

    private static readonly Regex Sha256Hex = new Regex(@"\A[0-9a-fA-F]{64}\z");

    internal static string BuildCanonicalPayload(string revision, string version, string baseVersion, IDictionary<string, string> artifacts)
    {
        if (string.IsNullOrWhiteSpace(revision) || string.IsNullOrWhiteSpace(version) || artifacts == null || artifacts.Count == 0)
            throw new InvalidDataException("发布清单缺少版本号或构件哈希列表。");
        var keys = new List<string>(artifacts.Keys);
        keys.Sort(StringComparer.OrdinalIgnoreCase);
        var sb = new StringBuilder();
        sb.Append("donote-release-v1\n");
        sb.Append("revision=").Append(revision.Trim()).Append('\n');
        sb.Append("version=").Append(version.Trim()).Append('\n');
        sb.Append("baseVersion=").Append((baseVersion ?? "").Trim()).Append('\n');
        foreach (var name in keys)
        {
            var hash = artifacts[name];
            if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(hash) || !Sha256Hex.IsMatch(hash.Trim()))
                throw new InvalidDataException("发布清单包含无效的构件名称或 SHA-256：" + name);
            sb.Append("artifact:").Append(name.Trim().ToLowerInvariant()).Append('=').Append(hash.Trim().ToLowerInvariant()).Append('\n');
        }
        return sb.ToString();
    }

    internal static string SignPayload(string canonicalPayload, string privateKeyXml)
    {
        var data = Encoding.UTF8.GetBytes(canonicalPayload);
        using (var rsa = new RSACryptoServiceProvider())
        {
            rsa.PersistKeyInCsp = false;
            rsa.FromXmlString(privateKeyXml);
            var sig = rsa.SignData(data, CryptoConfig.MapNameToOID("SHA256"));
            return Convert.ToBase64String(sig);
        }
    }

    internal static bool VerifyPayload(string canonicalPayload, string signatureBase64, string publicKeyXml)
    {
        if (string.IsNullOrWhiteSpace(canonicalPayload) || string.IsNullOrWhiteSpace(signatureBase64) || string.IsNullOrWhiteSpace(publicKeyXml))
            return false;
        byte[] sigBytes;
        try { sigBytes = Convert.FromBase64String(signatureBase64.Trim()); }
        catch { return false; }
        var data = Encoding.UTF8.GetBytes(canonicalPayload);
        try
        {
            using (var rsa = new RSACryptoServiceProvider())
            {
                rsa.PersistKeyInCsp = false;
                rsa.FromXmlString(publicKeyXml);
                return rsa.VerifyData(data, CryptoConfig.MapNameToOID("SHA256"), sigBytes);
            }
        }
        catch
        {
            return false;
        }
    }

    internal static string ResolveEffectivePublicKeyXml()
    {
        var testKey = Environment.GetEnvironmentVariable("DONOTE_UPDATE_PUBLIC_KEY_XML");
        var customFeed = Environment.GetEnvironmentVariable("DONOTE_UPDATE_FEED_URL");
        if (!string.IsNullOrWhiteSpace(testKey) && !string.IsNullOrWhiteSpace(customFeed))
        {
            Uri feedUri;
            if (Uri.TryCreate(customFeed, UriKind.Absolute, out feedUri) && feedUri.IsLoopback)
                return testKey;
        }
        return OfficialPublicKeyXml;
    }

    internal static Dictionary<string, string> VerifySignedReleaseReport(string reportJson, string expectedTag, string expectedVersion, string publicKeyXml = null)
    {
        if (string.IsNullOrWhiteSpace(reportJson))
            throw new InvalidDataException("发布清单内容为空。");
        var serializer = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024, RecursionLimit = 12 };
        var report = serializer.Deserialize<Dictionary<string, object>>(reportJson);
        if (report == null)
            throw new InvalidDataException("发布清单 JSON 解析失败。");
        var revision = ReadStr(report, "revision");
        var version = ReadStr(report, "version");
        var baseVersion = ReadStr(report, "baseVersion");
        var scheme = ReadStr(report, "signatureAlgorithm");
        var signature = ReadStr(report, "signature");
        if (!string.IsNullOrEmpty(expectedTag) && !string.Equals(revision, expectedTag, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("发布清单标签不匹配：" + revision);
        if (!string.IsNullOrEmpty(expectedVersion) && !string.Equals(version, expectedVersion, StringComparison.Ordinal))
            throw new InvalidDataException("发布清单版本号不匹配：" + version);
        if (!string.Equals(scheme, SignatureScheme, StringComparison.Ordinal))
            throw new InvalidDataException("发布清单缺少受支持的签名算法（需为 RSA-SHA256）。");
        if (string.IsNullOrWhiteSpace(signature))
            throw new InvalidDataException("发布清单缺少数字签名。");

        object artifactsObj;
        if (!report.TryGetValue("artifacts", out artifactsObj) || !(artifactsObj is IList))
            throw new InvalidDataException("发布清单缺少构件列表。");
        var byName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in (IList)artifactsObj)
        {
            var entry = item as Dictionary<string, object>;
            if (entry == null) continue;
            var name = ReadStr(entry, "name");
            var sha = ReadStr(entry, "sha256");
            if (string.IsNullOrWhiteSpace(name) || !Sha256Hex.IsMatch(sha))
                throw new InvalidDataException("发布清单构件哈希无效：" + name);
            byName[name] = sha.ToLowerInvariant();
        }
        if (byName.Count == 0)
            throw new InvalidDataException("发布清单未包含任何有效构件。");

        var canonical = BuildCanonicalPayload(revision, version, baseVersion, byName);
        var keyXml = string.IsNullOrWhiteSpace(publicKeyXml) ? ResolveEffectivePublicKeyXml() : publicKeyXml;
        if (!VerifyPayload(canonical, signature, keyXml))
            throw new InvalidDataException("发布清单 RSA-SHA256 数字签名校验未通过，已拒绝加载该更新源。");
        return byName;
    }

    private static string ReadStr(Dictionary<string, object> dict, string key)
    {
        object val;
        return dict != null && dict.TryGetValue(key, out val) && val != null ? Convert.ToString(val).Trim() : "";
    }
}
