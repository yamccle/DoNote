/**
 * [INPUT]: 依赖 window.DoNoteSyncCrypto、window.DoNoteSyncTransport 与本地 localStorage / Windows DPAPI 宿主配置。
 * [OUTPUT]: 暴露 window.DoNoteSyncAuth，统一管理私有云双模式（账号密码 / Bearer 令牌）配置持久化、零知识登录/登出、健康探测与 401 单飞自动续签熔断。
 * [POS]: 私有云同步认证与会话生命周期边界层，位于 sync-transport.js 之上、sync-foundation.js 与 sync-realtime.js 之下。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const DEVICE_ID_KEY = 'donote-sync-device-id';
  const DEVICE_NAME_KEY = 'donote-sync-device-name';
  const ENDPOINT_KEY = 'donote-sync-endpoint';
  const AUTH_MODE_KEY = 'donote-sync-auth-mode';
  const USERNAME_KEY = 'donote-sync-username';
  const SESSION_EXP_KEY = 'donote-sync-session-exp';
  const DEVICE_TOKEN_KEY = 'donote-sync-device-token';
  const AUTO_SYNC_KEY = 'donote-sync-auto-enabled';
  const LAST_SYNC_KEY = 'donote-sync-last-summary';
  const SESSION_REFRESH_WINDOW_MS = 12 * 3600 * 1000;
  const APP_SESSION_REFRESH_WINDOW_MS = 30 * 86400 * 1000;

  let inMemoryHostToken = '';
  let dpapiProtected = false;
  let refreshInFlight = null;
  let authRefreshBlocked = false;

  const transport = () => window.DoNoteSyncTransport;

  function setLs(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {}
  }

  function getLs(key) {
    try { return localStorage.getItem(key) || ''; } catch { return ''; }
  }

  function normalizeSyncUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) throw new Error('请填写同步服务地址（例如 https://sync.donote.top）。');
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('同步服务地址格式无效。');
    }
    return url.origin;
  }

  function resolveAuthMode(rawMode, username, token) {
    const m = String(rawMode || '').trim().toLowerCase();
    if (m === 'account' || m === 'token') return m;
    if (String(username || '').trim()) return 'account';
    if (String(token || '').trim()) return 'token';
    return '';
  }

  function isSessionExpiringSoon(iso, token = '') {
    const ts = Date.parse(String(iso || ''));
    const windowMs = String(token || '').startsWith('as_') ? APP_SESSION_REFRESH_WINDOW_MS : SESSION_REFRESH_WINDOW_MS;
    return Number.isFinite(ts) && ts - Date.now() <= windowMs;
  }

  function rotateDeviceId() {
    const nextId = 'dev-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    setLs(DEVICE_ID_KEY, nextId);
    return nextId;
  }

  function isAutoSyncEnabled() {
    return getLs(AUTO_SYNC_KEY) === '1';
  }

  function setAutoSyncEnabled(enabled) {
    setLs(AUTO_SYNC_KEY, enabled ? '1' : '');
    window.DoNoteSync?.refreshSettingsCard?.();
    return !!enabled;
  }

  function getDeviceId() {
    let id = getLs(DEVICE_ID_KEY);
    if (!id || !/^dev-[a-z0-9]{8,32}$/i.test(id)) {
      id = 'dev-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
      setLs(DEVICE_ID_KEY, id);
    }
    return id || 'dev-local';
  }

  function getDeviceName() {
    return getLs(DEVICE_NAME_KEY).trim() || '本机桌面工作台';
  }

  function setDeviceName(name) {
    const clean = String(name || '').trim().slice(0, 40) || '本机桌面工作台';
    setLs(DEVICE_NAME_KEY, clean);
    window.DoNoteSync?.refreshSettingsCard?.();
    return clean;
  }

  function getSavedConfig() {
    const endpoint = getLs(ENDPOINT_KEY).trim();
    const token = (inMemoryHostToken || getLs(DEVICE_TOKEN_KEY)).trim();
    const username = getLs(USERNAME_KEY).trim();
    const authMode = resolveAuthMode(getLs(AUTH_MODE_KEY), username, token);
    return {
      endpoint,
      authMode,
      username,
      token,
      passphrase: window.DoNoteSyncCrypto?.getPassphrase?.() || '',
      sessionExpiresAt: getLs(SESSION_EXP_KEY).trim(),
      autoSync: isAutoSyncEnabled(),
      lastSummary: getLs(LAST_SYNC_KEY),
      dpapiProtected,
      authRefreshBlocked
    };
  }

  function isConfigured() {
    const cfg = getSavedConfig();
    if (!cfg.endpoint) return false;
    return Boolean(cfg.token || (cfg.authMode === 'account' && cfg.username && cfg.passphrase));
  }

  function emitAuthStatus(state, message = '') {
    try {
      window.dispatchEvent(new CustomEvent('donote:sync-status', {
        detail: { state, message, percent: null, at: new Date().toISOString() }
      }));
    } catch {}
  }

  function saveConfig(patch = {}) {
    const prev = getSavedConfig();
    const { endpoint, authMode, username, token, passphrase, sessionExpiresAt, autoSync, deviceName, policy, clearToken } = patch;
    const rawEp = String(endpoint === undefined ? prev.endpoint : endpoint || '').trim();
    const normalized = rawEp ? normalizeSyncUrl(rawEp) : '';
    const sameEp = Boolean(normalized && normalized === prev.endpoint);
    const rawToken = String(token === undefined ? prev.token : token || '').trim();
    const cleanToken = rawToken || (clearToken || !normalized ? '' : (sameEp ? prev.token : ''));
    const cleanUser = username === undefined ? (sameEp ? prev.username : '') : String(username || '').trim();
    const cleanMode = normalized ? resolveAuthMode(authMode === undefined ? prev.authMode : authMode, cleanUser, cleanToken) : '';
    const cleanExp = cleanToken
      ? (sessionExpiresAt === undefined ? (sameEp ? prev.sessionExpiresAt : '') : String(sessionExpiresAt || '').trim())
      : '';
    const useHost = !!transport()?.hasDesktopHost?.();

    setLs(ENDPOINT_KEY, normalized);
    setLs(AUTH_MODE_KEY, cleanMode);
    setLs(USERNAME_KEY, normalized ? cleanUser : '');
    setLs(SESSION_EXP_KEY, cleanExp);
    setLs(DEVICE_TOKEN_KEY, !useHost ? cleanToken : '');
    if (useHost) inMemoryHostToken = cleanToken;
    if (typeof passphrase === 'string') window.DoNoteSyncCrypto?.setPassphrase?.(passphrase);
    if (typeof autoSync === 'boolean') setAutoSyncEnabled(autoSync);
    if (typeof deviceName === 'string' && deviceName.trim()) setDeviceName(deviceName.trim());

    const effectivePolicy = policy ? transport()?.setSyncPolicy?.(policy) : transport()?.getSyncPolicy?.();
    if (useHost) {
      void transport().saveHostConfig({
        endpoint: normalized,
        authMode: cleanMode,
        username: normalized ? cleanUser : '',
        token: cleanToken,
        clearToken: Boolean(clearToken || !normalized),
        sessionExpiresAt: cleanExp,
        passphrase: typeof passphrase === 'string' ? passphrase : (window.DoNoteSyncCrypto?.getPassphrase?.() || ''),
        deviceId: getDeviceId(),
        deviceName: getDeviceName(),
        autoSync: isAutoSyncEnabled(),
        policyJson: JSON.stringify(effectivePolicy || {})
      });
    }
    emitAuthStatus(normalized && cleanToken ? 'idle' : 'unconfigured', '');
    window.DoNoteSync?.refreshSettingsCard?.();
    return getSavedConfig();
  }

  async function hydrateHostConfig() {
    const t = transport();
    if (!t?.loadHostConfig) return getSavedConfig();
    const hostCfg = await t.loadHostConfig();
    if (!hostCfg) return getSavedConfig();
    dpapiProtected = !!hostCfg.dpapiProtected;
    if (hostCfg.endpoint) setLs(ENDPOINT_KEY, hostCfg.endpoint);
    if (typeof hostCfg.authMode === 'string' && hostCfg.authMode) setLs(AUTH_MODE_KEY, hostCfg.authMode);
    if (typeof hostCfg.username === 'string') setLs(USERNAME_KEY, hostCfg.username.trim());
    if (typeof hostCfg.sessionExpiresAt === 'string') setLs(SESSION_EXP_KEY, hostCfg.sessionExpiresAt.trim());
    if (typeof hostCfg.token === 'string') {
      inMemoryHostToken = hostCfg.token.trim();
      setLs(DEVICE_TOKEN_KEY, '');
    }
    if (typeof hostCfg.passphrase === 'string' && hostCfg.passphrase) window.DoNoteSyncCrypto?.setPassphrase?.(hostCfg.passphrase);
    if (typeof hostCfg.deviceName === 'string' && hostCfg.deviceName.trim()) setLs(DEVICE_NAME_KEY, hostCfg.deviceName.trim().slice(0, 40));
    if (typeof hostCfg.autoSync === 'boolean') setLs(AUTO_SYNC_KEY, hostCfg.autoSync ? '1' : '');
    if (hostCfg.policyJson) { try { t.setSyncPolicy(JSON.parse(hostCfg.policyJson)); } catch {} }
    window.DoNoteSync?.refreshSettingsCard?.(true);
    return getSavedConfig();
  }

  async function loginWithAccount({ endpoint, username, passphrase, deviceName, autoSync } = {}) {
    const base = normalizeSyncUrl(endpoint);
    const cleanUser = String(username || '').trim();
    const cleanPass = String(passphrase || '').trim();
    if (!cleanUser) throw new Error('请输入登录账号。');
    if (!cleanPass) throw new Error('请输入登录密码（同时作为 E2EE 端到端加密口令）。');
    const authHash = await window.DoNoteSyncCrypto.deriveWebAuthHash(cleanUser, cleanPass);
    const devId = getDeviceId();
    const devName = typeof deviceName === 'string' && deviceName.trim() ? deviceName.trim().slice(0, 40) : getDeviceName();
    const res = await transport().loginAccount(base, { username: cleanUser, authHash, clientType: 'desktop', deviceId: devId, deviceName: devName });
    authRefreshBlocked = false;
    const saved = saveConfig({
      endpoint: base,
      authMode: 'account',
      username: res.username || cleanUser,
      token: res.token,
      passphrase: cleanPass,
      sessionExpiresAt: res.expiresAt || '',
      deviceName,
      autoSync
    });
    transport()?.appendActivity?.({ tone: 'ok', title: '账号登录成功', detail: `${saved.username} 已连接 ${base}` });
    return { ...res, config: saved };
  }

  async function logoutAccount({ clearPassphrase = false } = {}) {
    const cfg = getSavedConfig();
    if (cfg.endpoint && cfg.token) {
      await transport()?.logoutAccount?.(cfg.endpoint, cfg.token, { clearPassphrase });
    }
    authRefreshBlocked = false;
    inMemoryHostToken = '';
    const saved = saveConfig({
      endpoint: cfg.endpoint,
      authMode: 'account',
      username: cfg.username,
      token: '',
      clearToken: true,
      sessionExpiresAt: '',
      ...(clearPassphrase ? { passphrase: '' } : {})
    });
    transport()?.appendActivity?.({ tone: 'warn', title: '已退出云端账号', detail: cfg.username || cfg.endpoint || '' });
    return saved;
  }

  function handleRemoteDeviceRevoked(reason = '') {
    const cfg = getSavedConfig();
    if (!cfg.token && authRefreshBlocked) return '';
    const msg = reason || '当前设备已被其他终端移除登录，请前往「设置 → 多端协同」重新登录。';
    authRefreshBlocked = true;
    inMemoryHostToken = '';
    rotateDeviceId();
    saveConfig({
      endpoint: cfg.endpoint,
      authMode: cfg.authMode || 'account',
      username: cfg.username,
      token: '',
      clearToken: true,
      sessionExpiresAt: ''
    });
    transport()?.appendActivity?.({ tone: 'error', title: '设备已被远程移除', detail: msg });
    emitAuthStatus('error', msg);
    if (typeof window.toast === 'function') window.toast(msg);
    return msg;
  }

  async function refreshAccountSession({ base, failedToken, code = '', force = false } = {}) {
    const cfg = getSavedConfig();
    if (code === 'DEVICE_REVOKED') {
      const msg = handleRemoteDeviceRevoked();
      throw Object.assign(new Error(msg), { status: 401, code: 'DEVICE_REVOKED' });
    }
    if (authRefreshBlocked || cfg.authMode !== 'account' || !cfg.endpoint) return '';
    if (base && normalizeSyncUrl(base) !== cfg.endpoint) return '';
    if (!force && failedToken && cfg.token && cfg.token !== failedToken) return cfg.token;
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      try {
        if (cfg.token && transport()?.refreshSession) {
          try {
            const refreshed = await transport().refreshSession(cfg.endpoint, cfg.token);
            if (refreshed?.expiresAt) {
              saveConfig({
                endpoint: cfg.endpoint,
                authMode: 'account',
                username: cfg.username,
                token: cfg.token,
                sessionExpiresAt: refreshed.expiresAt
              });
              transport()?.appendActivity?.({ tone: 'ok', title: '90 天会话已自动续期', detail: `${cfg.username || '当前设备'} 有效期顺延至 ${refreshed.expiresAt.slice(0, 10)}` });
              return cfg.token;
            }
          } catch (refErr) {
            if (refErr?.code === 'DEVICE_REVOKED') {
              const msg = handleRemoteDeviceRevoked(refErr.message);
              throw Object.assign(new Error(msg), { status: 401, code: 'DEVICE_REVOKED' });
            }
            if (Number(refErr?.status) === 429) throw refErr;
          }
        }
        if (!cfg.username || !cfg.passphrase) return '';
        const authHash = await window.DoNoteSyncCrypto.deriveWebAuthHash(cfg.username, cfg.passphrase);
        const res = await transport().loginAccount(cfg.endpoint, {
          username: cfg.username, authHash, clientType: 'desktop', deviceId: getDeviceId(), deviceName: getDeviceName()
        });
        saveConfig({
          endpoint: cfg.endpoint,
          authMode: 'account',
          username: res.username || cfg.username,
          token: res.token,
          passphrase: cfg.passphrase,
          sessionExpiresAt: res.expiresAt || ''
        });
        transport()?.appendActivity?.({ tone: 'ok', title: '会话自动续签成功', detail: `${cfg.username} 已静默刷新云端登录态` });
        return res.token;
      } catch (err) {
        if (err?.code === 'DEVICE_REVOKED') throw err;
        if ([401, 429, 501].includes(Number(err?.status))) {
          authRefreshBlocked = true;
          const msg = Number(err.status) === 429
            ? '登录尝试过多被临时限流，请稍后重新登录。'
            : '账号凭据已失效（服务端可能修改了密码），请前往「设置 → 多端协同」重新登录。';
          transport()?.appendActivity?.({ tone: 'error', title: '自动续签熔断', detail: msg });
          emitAuthStatus('error', msg);
          throw Object.assign(new Error(msg), { status: err.status });
        }
        return '';
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  function resolveEffectiveConnection(rawUrl, rawToken) {
    const cfg = getSavedConfig();
    const fallbackConn = typeof bridgeConnection !== 'undefined' ? bridgeConnection : null;
    const base = normalizeSyncUrl(rawUrl || cfg.endpoint || fallbackConn?.base || document.getElementById('bridgeUrl')?.value || 'http://127.0.0.1:4318');
    const token = String(rawToken || cfg.token || fallbackConn?.token || document.getElementById('bridgeAdminToken')?.value || '').trim();
    if (!token) throw new Error('尚未登录私有云或未填写访问令牌。');
    return { base, token };
  }

  async function ensureActiveConnection(rawUrl, rawToken) {
    const cfg = getSavedConfig();
    if (!rawToken && cfg.authMode === 'account' && (!rawUrl || normalizeSyncUrl(rawUrl) === cfg.endpoint)) {
      if (!cfg.token || isSessionExpiringSoon(cfg.sessionExpiresAt, cfg.token)) {
        const refreshed = await refreshAccountSession({ base: cfg.endpoint, force: true });
        if (refreshed) return { base: cfg.endpoint, token: refreshed };
      }
    }
    return resolveEffectiveConnection(rawUrl, rawToken);
  }

  async function probeServerHealth(rawUrl) {
    const base = normalizeSyncUrl(rawUrl || getSavedConfig().endpoint);
    return transport().probeHealth(base);
  }

  transport()?.setAuthRefreshHandler?.(refreshAccountSession);

  window.DoNoteSyncAuth = {
    LAST_SYNC_KEY,
    normalizeSyncUrl,
    resolveAuthMode,
    isSessionExpiringSoon,
    isAutoSyncEnabled,
    setAutoSyncEnabled,
    getDeviceId,
    getDeviceName,
    setDeviceName,
    getSavedConfig,
    isConfigured,
    saveConfig,
    hydrateHostConfig,
    loginWithAccount,
    logoutAccount,
    refreshAccountSession,
    handleRemoteDeviceRevoked,
    rotateDeviceId,
    resolveEffectiveConnection,
    ensureActiveConnection,
    probeServerHealth
  };
})();
