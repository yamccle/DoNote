/**
 * [INPUT]: 依赖 dataRoot 下的 ai-hub-portable.json 与本机 %LOCALAPPDATA%\DoNote\portable-vault\ 信任设备缓存。
 * [OUTPUT]: 提供便携主口令 PBKDF2 + AES-256-CBC + HMAC-SHA256 加密解密、密码备注读取、信任电脑 DPAPI 免重输缓存与安全重置能力。
 * [POS]: WorkspaceWindow AI 服务商中心跨电脑便携密钥库组件，与 AiModelServices.cs 协同，使移动硬盘上的 API 配置可随主口令跨机通用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal sealed class PortableVaultEnvelope
{
    public int version { get; set; }
    public string hint { get; set; }
    public string salt { get; set; }
    public int iterations { get; set; }
    public string iv { get; set; }
    public string ciphertext { get; set; }
    public string mac { get; set; }
    public string updatedAt { get; set; }
}

internal sealed class PortableVaultStatus
{
    public bool enabled { get; set; }
    public bool locked { get; set; }
    public string hint { get; set; }
    public bool remembered { get; set; }
}

internal static class AiPortableVault
{
    private const int DefaultIterations = 120000;
    private static readonly byte[] DeviceCacheEntropy = Encoding.UTF8.GetBytes("DoNote.PortableVaultCache.v1");
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 262144, RecursionLimit = 8 };

    internal static string VaultFilePath(string dataRoot)
    {
        return Path.Combine(dataRoot, "ai-hub-portable.json");
    }

    internal static bool Exists(string dataRoot)
    {
        return !string.IsNullOrEmpty(dataRoot) && File.Exists(VaultFilePath(dataRoot));
    }

    private static string DeviceCacheDirectory()
    {
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(localAppData, "DoNote", "portable-vault");
    }

    private static string ComputeVaultId(byte[] salt)
    {
        using (var sha = SHA256.Create())
        {
            var hash = sha.ComputeHash(salt);
            return BitConverter.ToString(hash, 0, 16).Replace("-", "").ToLowerInvariant();
        }
    }

    private static string DeviceCachePath(string vaultId)
    {
        return Path.Combine(DeviceCacheDirectory(), vaultId + ".key");
    }

    internal static PortableVaultEnvelope ReadEnvelope(string dataRoot)
    {
        var path = VaultFilePath(dataRoot);
        if (!File.Exists(path)) return null;
        try
        {
            var env = Json.Deserialize<PortableVaultEnvelope>(File.ReadAllText(path, Encoding.UTF8));
            if (env == null || string.IsNullOrEmpty(env.salt) || string.IsNullOrEmpty(env.iv) ||
                string.IsNullOrEmpty(env.ciphertext) || string.IsNullOrEmpty(env.mac))
                return null;
            return env;
        }
        catch { return null; }
    }

    private static byte[] DeriveKey(string passphrase, byte[] salt, int iterations)
    {
        using (var kdf = new Rfc2898DeriveBytes(passphrase, salt, Math.Max(10000, iterations)))
        {
            return kdf.GetBytes(64);
        }
    }

    private static byte[] ComputeMac(byte[] macKey, PortableVaultEnvelope env)
    {
        var payload = string.Format(
            "donote-portable-v{0}|{1}|{2}|{3}|{4}",
            env.version, env.salt, env.iterations, env.iv, env.ciphertext);
        using (var hmac = new HMACSHA256(macKey))
        {
            return hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
        }
    }

    private static bool FixedTimeEquals(byte[] a, byte[] b)
    {
        if (a == null || b == null || a.Length != b.Length) return false;
        int diff = 0;
        for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
        return diff == 0;
    }

    private static string DecryptWithDerivedKey(PortableVaultEnvelope env, byte[] derived64)
    {
        if (derived64 == null || derived64.Length != 64) return null;
        var encKey = new byte[32];
        var macKey = new byte[32];
        Buffer.BlockCopy(derived64, 0, encKey, 0, 32);
        Buffer.BlockCopy(derived64, 32, macKey, 0, 32);

        byte[] expectedMac = ComputeMac(macKey, env);
        byte[] actualMac;
        try { actualMac = Convert.FromBase64String(env.mac); }
        catch { return null; }
        if (!FixedTimeEquals(expectedMac, actualMac)) return null;

        byte[] iv = Convert.FromBase64String(env.iv);
        byte[] cipher = Convert.FromBase64String(env.ciphertext);
        using (var aes = new AesCryptoServiceProvider())
        {
            aes.KeySize = 256;
            aes.Mode = CipherMode.CBC;
            aes.Padding = PaddingMode.PKCS7;
            aes.Key = encKey;
            aes.IV = iv;
            using (var dec = aes.CreateDecryptor())
            {
                var plain = dec.TransformFinalBlock(cipher, 0, cipher.Length);
                return Encoding.UTF8.GetString(plain);
            }
        }
    }

    private static PortableVaultEnvelope EncryptWithDerivedKey(string jsonText, byte[] derived64, byte[] salt, int iterations, string hint)
    {
        var encKey = new byte[32];
        var macKey = new byte[32];
        Buffer.BlockCopy(derived64, 0, encKey, 0, 32);
        Buffer.BlockCopy(derived64, 32, macKey, 0, 32);

        var iv = new byte[16];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(iv);

        byte[] cipher;
        var plainBytes = Encoding.UTF8.GetBytes(jsonText ?? "{}");
        using (var aes = new AesCryptoServiceProvider())
        {
            aes.KeySize = 256;
            aes.Mode = CipherMode.CBC;
            aes.Padding = PaddingMode.PKCS7;
            aes.Key = encKey;
            aes.IV = iv;
            using (var enc = aes.CreateEncryptor())
            {
                cipher = enc.TransformFinalBlock(plainBytes, 0, plainBytes.Length);
            }
        }

        var env = new PortableVaultEnvelope
        {
            version = 1,
            hint = NormalizeHint(hint),
            salt = Convert.ToBase64String(salt),
            iterations = iterations,
            iv = Convert.ToBase64String(iv),
            ciphertext = Convert.ToBase64String(cipher),
            updatedAt = DateTime.UtcNow.ToString("o")
        };
        env.mac = Convert.ToBase64String(ComputeMac(macKey, env));
        return env;
    }

    internal static string NormalizeHint(string hint)
    {
        var clean = (hint ?? "").Trim();
        return clean.Length > 120 ? clean.Substring(0, 120) : clean;
    }

    private static void AtomicWriteEnvelope(string dataRoot, PortableVaultEnvelope env)
    {
        Directory.CreateDirectory(dataRoot);
        var path = VaultFilePath(dataRoot);
        var temp = path + ".new";
        File.WriteAllText(temp, Json.Serialize(env), new UTF8Encoding(false));
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
    }

    private static void SaveDeviceCache(string vaultId, byte[] derived64)
    {
        if (string.IsNullOrEmpty(vaultId) || derived64 == null || derived64.Length != 64) return;
        try
        {
            var dir = DeviceCacheDirectory();
            Directory.CreateDirectory(dir);
            var cachePath = DeviceCachePath(vaultId);
            var protectedBytes = ProtectedData.Protect(derived64, DeviceCacheEntropy, DataProtectionScope.CurrentUser);
            var temp = cachePath + ".new";
            File.WriteAllBytes(temp, protectedBytes);
            if (File.Exists(cachePath)) File.Replace(temp, cachePath, null);
            else File.Move(temp, cachePath);
        }
        catch { }
    }

    private static byte[] TryReadDeviceCache(string vaultId)
    {
        if (string.IsNullOrEmpty(vaultId)) return null;
        try
        {
            var cachePath = DeviceCachePath(vaultId);
            if (!File.Exists(cachePath)) return null;
            var raw = ProtectedData.Unprotect(File.ReadAllBytes(cachePath), DeviceCacheEntropy, DataProtectionScope.CurrentUser);
            return raw != null && raw.Length == 64 ? raw : null;
        }
        catch { return null; }
    }

    private static void DeleteDeviceCache(string vaultId)
    {
        if (string.IsNullOrEmpty(vaultId)) return;
        try
        {
            var cachePath = DeviceCachePath(vaultId);
            if (File.Exists(cachePath)) File.Delete(cachePath);
        }
        catch { }
    }

    internal static PortableVaultStatus TryLoadJson(
        string dataRoot,
        ref byte[] sessionKey,
        ref string sessionVaultId,
        out string jsonText)
    {
        jsonText = null;
        var env = ReadEnvelope(dataRoot);
        if (env == null)
        {
            return new PortableVaultStatus { enabled = false, locked = false, hint = "", remembered = false };
        }
        byte[] salt;
        try { salt = Convert.FromBase64String(env.salt); }
        catch { return new PortableVaultStatus { enabled = false, locked = false, hint = "", remembered = false }; }
        var vaultId = ComputeVaultId(salt);

        if (sessionKey != null && sessionVaultId == vaultId)
        {
            var clear = DecryptWithDerivedKey(env, sessionKey);
            if (clear != null)
            {
                jsonText = clear;
                return new PortableVaultStatus
                {
                    enabled = true,
                    locked = false,
                    hint = env.hint ?? "",
                    remembered = File.Exists(DeviceCachePath(vaultId))
                };
            }
        }

        var cached = TryReadDeviceCache(vaultId);
        if (cached != null)
        {
            var clear = DecryptWithDerivedKey(env, cached);
            if (clear != null)
            {
                sessionKey = cached;
                sessionVaultId = vaultId;
                jsonText = clear;
                return new PortableVaultStatus
                {
                    enabled = true,
                    locked = false,
                    hint = env.hint ?? "",
                    remembered = true
                };
            }
        }

        return new PortableVaultStatus
        {
            enabled = true,
            locked = true,
            hint = env.hint ?? "",
            remembered = false
        };
    }

    internal static void EnableOrUpdatePassphrase(
        string dataRoot,
        string jsonText,
        string passphrase,
        string hint,
        bool rememberDevice,
        ref byte[] sessionKey,
        ref string sessionVaultId)
    {
        if (string.IsNullOrWhiteSpace(passphrase) || passphrase.Length < 4 || passphrase.Length > 256)
            throw new InvalidOperationException("请设置 4~256 位的便携主口令。");

        if (!string.IsNullOrEmpty(sessionVaultId)) DeleteDeviceCache(sessionVaultId);

        var salt = new byte[16];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(salt);
        var derived = DeriveKey(passphrase, salt, DefaultIterations);
        var env = EncryptWithDerivedKey(jsonText, derived, salt, DefaultIterations, hint);
        AtomicWriteEnvelope(dataRoot, env);

        var vaultId = ComputeVaultId(salt);
        sessionKey = derived;
        sessionVaultId = vaultId;
        if (rememberDevice) SaveDeviceCache(vaultId, derived);
    }

    internal static void PersistUnlocked(
        string dataRoot,
        string jsonText,
        byte[] sessionKey,
        string sessionVaultId)
    {
        var env = ReadEnvelope(dataRoot);
        if (env == null) throw new InvalidOperationException("未找到便携加密配置文件。");
        var salt = Convert.FromBase64String(env.salt);
        var vaultId = ComputeVaultId(salt);
        if (sessionKey == null || sessionVaultId != vaultId)
            throw new InvalidOperationException("便携 AI 配置尚未解锁，请先输入主口令后再保存。");
        var updated = EncryptWithDerivedKey(jsonText, sessionKey, salt, env.iterations > 0 ? env.iterations : DefaultIterations, env.hint);
        AtomicWriteEnvelope(dataRoot, updated);
    }

    internal static string Unlock(
        string dataRoot,
        string passphrase,
        bool rememberDevice,
        ref byte[] sessionKey,
        ref string sessionVaultId)
    {
        if (string.IsNullOrEmpty(passphrase))
            throw new InvalidOperationException("请输入便携主口令。");
        var env = ReadEnvelope(dataRoot);
        if (env == null)
            throw new InvalidOperationException("未检测到便携 AI 配置文件。");
        var salt = Convert.FromBase64String(env.salt);
        var vaultId = ComputeVaultId(salt);
        var derived = DeriveKey(passphrase, salt, env.iterations > 0 ? env.iterations : DefaultIterations);
        var clear = DecryptWithDerivedKey(env, derived);
        if (clear == null)
            throw new InvalidOperationException("便携主口令不正确，请核对备注提示后重试。");

        sessionKey = derived;
        sessionVaultId = vaultId;
        if (rememberDevice) SaveDeviceCache(vaultId, derived);
        else DeleteDeviceCache(vaultId);
        return clear;
    }

    internal static void RemoveVault(string dataRoot, ref byte[] sessionKey, ref string sessionVaultId)
    {
        var env = ReadEnvelope(dataRoot);
        if (env != null)
        {
            try { DeleteDeviceCache(ComputeVaultId(Convert.FromBase64String(env.salt))); }
            catch { }
        }
        if (!string.IsNullOrEmpty(sessionVaultId)) DeleteDeviceCache(sessionVaultId);
        sessionKey = null;
        sessionVaultId = null;
        var path = VaultFilePath(dataRoot);
        if (File.Exists(path)) File.Delete(path);
    }
}

internal sealed partial class WorkspaceWindow
{
    private bool HandlePortableVaultMessage(Microsoft.Web.WebView2.Core.CoreWebView2 web, string action, string id, System.Collections.Generic.Dictionary<string, object> req)
    {
        if (action == "unlock-portable")
        {
            var passphrase = ReadObjString(req, "passphrase");
            var remember = !req.ContainsKey("rememberDevice") || Convert.ToBoolean(req["rememberDevice"]);
            AiPortableVault.Unlock(dataRoot, passphrase, remember, ref portableSessionKey, ref portableSessionVaultId);
            var unlockedHub = LoadAiHubSettings();
            SaveAiHubAndSyncTranslation(unlockedHub);
            SendTranslationSettings(web);
            var state = BuildClientAiHubState(unlockedHub);
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-state", state });
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-result", id, state });
            return true;
        }
        if (action == "reset-portable")
        {
            AiPortableVault.RemoveVault(dataRoot, ref portableSessionKey, ref portableSessionVaultId);
            try { if (File.Exists(AiHubSettingsPath)) File.Delete(AiHubSettingsPath); } catch { }
            try { if (File.Exists(TranslationSettingsPath)) File.Delete(TranslationSettingsPath); } catch { }
            var emptyHub = NormalizeAiHubSettings(new AiHubSettings());
            PersistAiHubSettingsOnly(emptyHub);
            SendTranslationSettings(web);
            var state = BuildClientAiHubState(emptyHub);
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-state", state });
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-result", id, state });
            return true;
        }
        if (action == "enable-portable")
        {
            var pStatus = GetPortableStatus();
            if (pStatus.enabled && pStatus.locked)
                throw new InvalidOperationException("请先输入当前便携主口令解锁，再修改口令或备注。");
            var hub = LoadAiHubSettings();
            var passphrase = ReadObjString(req, "passphrase");
            var hint = ReadObjString(req, "hint");
            var remember = !req.ContainsKey("rememberDevice") || Convert.ToBoolean(req["rememberDevice"]);
            var serialized = aiHubJson.Serialize(NormalizeAiHubSettings(hub));
            AiPortableVault.EnableOrUpdatePassphrase(dataRoot, serialized, passphrase, hint, remember, ref portableSessionKey, ref portableSessionVaultId);
            try { if (File.Exists(AiHubSettingsPath)) File.Delete(AiHubSettingsPath); } catch { }
            var state = BuildClientAiHubState(hub);
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-state", state });
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-result", id, state });
            return true;
        }
        if (action == "disable-portable")
        {
            var pStatus = GetPortableStatus();
            if (pStatus.enabled && pStatus.locked)
                throw new InvalidOperationException("请先解锁便携配置后再关闭便携模式。");
            var hub = LoadAiHubSettings();
            AiPortableVault.RemoveVault(dataRoot, ref portableSessionKey, ref portableSessionVaultId);
            SaveAiHubAndSyncTranslation(hub);
            var state = BuildClientAiHubState(hub);
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-state", state });
            PostWorkspaceMessage(web, new { type = "donote-ai-hub-result", id, state });
            return true;
        }
        return false;
    }
}
