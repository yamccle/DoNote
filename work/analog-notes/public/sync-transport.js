/**
 * [INPUT]: 依赖桌面 WebView2 宿主 PrivateSyncHost.cs（存在时）或标准 fetch API、localStorage。
 * [OUTPUT]: 暴露 window.DoNoteSyncTransport，提供全量资料库同步策略（默认含 PDF/视频/图片，上限 2048MB）、附件分类器、近 20 条同步活动日志与 DPAPI/HTTP 宿主代理。
 * [POS]: 私有云同步传输与策略边界层，解耦 sync-foundation.js 与底层宿主/浏览器传输差异。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const POLICY_KEY = 'donote-sync-policy-v1';
  const LOG_KEY = 'donote-sync-activity-log';
  const MAX_LOG_ITEMS = 20;
  const DEFAULT_POLICY = Object.freeze({
    reading: true,
    annotations: true,
    pdf: true,
    media: true,
    images: true,
    maxFileMb: 2048
  });

  const pending = new Map();
  let bridgeListening = false;
  let hostCapable = null;
  let hostProbePromise = null;

  function hasWebviewBridge() {
    return typeof window !== 'undefined'
      && typeof window.chrome?.webview?.postMessage === 'function'
      && typeof window.chrome?.webview?.addEventListener === 'function';
  }

  function hasDesktopHost() {
    return hostCapable === true && hasWebviewBridge();
  }

  function ensureBridgeListener() {
    if (bridgeListening || !hasWebviewBridge()) return;
    bridgeListening = true;
    window.chrome.webview.addEventListener('message', event => {
      const msg = event?.data;
      if (!msg || msg.type !== 'private-sync-reply' || !msg.id) return;
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.ok) waiter.resolve(msg.data);
      else waiter.reject(new Error(msg.error || '宿主私有云同步请求失败。'));
    });
  }

  function callDesktopHost(payload, timeoutMs = 180000) {
    ensureBridgeListener();
    return new Promise((resolve, reject) => {
      const id = 'ps-' + crypto.randomUUID();
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('私有云同步请求超时，请检查网络或服务器状态。'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        window.chrome.webview.postMessage({ type: 'private-sync', id, ...payload });
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  function normalizePolicy(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const parsedMax = Number(src.maxFileMb);
    return {
      reading: src.reading !== false,
      annotations: src.annotations !== false,
      pdf: src.pdf !== false,
      media: src.media !== false,
      images: src.images !== false,
      maxFileMb: Number.isFinite(parsedMax) && parsedMax >= 10 && parsedMax <= 2048 ? Math.round(parsedMax) : DEFAULT_POLICY.maxFileMb
    };
  }

  function getSyncPolicy() {
    try {
      const raw = JSON.parse(localStorage.getItem(POLICY_KEY) || 'null');
      return normalizePolicy(raw);
    } catch {
      return { ...DEFAULT_POLICY };
    }
  }

  function setSyncPolicy(patch) {
    const next = normalizePolicy({ ...getSyncPolicy(), ...(patch || {}) });
    try { localStorage.setItem(POLICY_KEY, JSON.stringify(next)); } catch {}
    return next;
  }

  function classifyAttachment(att) {
    const mime = String(att?.mime || '').toLowerCase();
    const name = String(att?.name || '').toLowerCase();
    if (mime.includes('pdf') || name.endsWith('.pdf')) return 'pdf';
    if (mime.startsWith('video/') || mime.startsWith('audio/') || /\.(mp4|mkv|webm|mov|avi|mp3|wav|m4a|flac|ogg)$/.test(name)) return 'media';
    if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(name)) return 'image';
    return 'other';
  }

  function shouldUploadAttachment(att, policy = getSyncPolicy()) {
    if (!att) return false;
    const cat = classifyAttachment(att);
    if (cat === 'pdf' && !policy.pdf) return false;
    if (cat === 'media' && !policy.media) return false;
    if (cat === 'image' && !policy.images) return false;
    const size = Number(att.size || 0);
    const maxBytes = (policy.maxFileMb || DEFAULT_POLICY.maxFileMb) * 1024 * 1024;
    if (size > 0 && size > maxBytes) return false;
    return true;
  }

  function getActivityLog() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function appendActivity(entry) {
    const list = getActivityLog();
    list.unshift({
      at: new Date().toISOString(),
      tone: entry?.tone || 'ok',
      title: String(entry?.title || '同步事件').slice(0, 80),
      detail: String(entry?.detail || '').slice(0, 240)
    });
    const trimmed = list.slice(0, MAX_LOG_ITEMS);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(trimmed)); } catch {}
    return trimmed;
  }

  function clearActivityLog() {
    try { localStorage.removeItem(LOG_KEY); } catch {}
    return [];
  }

  async function bytesToBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBlob(b64, mime = 'application/octet-stream') {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return new Blob([out], { type: mime });
  }

  async function requestJson(base, token, route, { method = 'GET', body } = {}) {
    if (hostCapable === null && hasWebviewBridge()) {
      await loadHostConfig();
    }
    if (hasDesktopHost()) {
      const reply = await callDesktopHost({
        action: 'request',
        base,
        token,
        route,
        method,
        bodyText: body !== undefined ? JSON.stringify(body) : null,
        binaryResponse: false
      }, 60000);
      if (!reply.ok) {
        let msg = '同步服务返回 HTTP ' + reply.status;
        try { msg = JSON.parse(reply.bodyText || '{}').error || msg; } catch {}
        throw new Error(msg);
      }
      return JSON.parse(reply.bodyText || '{}');
    }

    const res = await fetch(base + route, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(45000)
    });
    if (!res.ok) {
      let msg = '同步服务返回 HTTP ' + res.status;
      try { msg = (await res.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    return res.json();
  }

  async function putBlob(base, token, hash, blob, { profileId, contentType, blobCategory } = {}) {
    if (hasDesktopHost()) {
      const reply = await callDesktopHost({
        action: 'request',
        base,
        token,
        route: '/api/sync/v1/blobs/' + hash,
        method: 'PUT',
        profileId: profileId || '',
        contentType: contentType || 'application/octet-stream',
        blobCategory: blobCategory || 'other',
        bodyBase64: await bytesToBase64(blob),
        binaryResponse: false
      }, 300000);
      if (!reply.ok) throw new Error('附件上传失败 HTTP ' + reply.status);
      return;
    }

    const res = await fetch(base + '/api/sync/v1/blobs/' + hash, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': contentType || 'application/octet-stream',
        'X-Profile-Id': profileId || '',
        'X-Blob-Category': blobCategory || 'other'
      },
      body: blob,
      signal: AbortSignal.timeout(180000)
    });
    if (!res.ok) throw new Error('附件上传失败 HTTP ' + res.status);
  }

  async function getBlob(base, token, hash, mime = 'application/octet-stream') {
    if (hasDesktopHost()) {
      const reply = await callDesktopHost({
        action: 'request',
        base,
        token,
        route: '/api/sync/v1/blobs/' + hash,
        method: 'GET',
        binaryResponse: true
      }, 300000);
      if (!reply.ok) throw new Error('拉取远端附件失败 HTTP ' + reply.status);
      return base64ToBlob(reply.bodyBase64, mime || reply.contentType);
    }

    const res = await fetch(base + '/api/sync/v1/blobs/' + hash, {
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(180000)
    });
    if (!res.ok) throw new Error('拉取远端附件失败 HTTP ' + res.status);
    return res.blob();
  }

  async function loadHostConfig() {
    if (!hasWebviewBridge()) {
      hostCapable = false;
      return null;
    }
    if (hostProbePromise) return hostProbePromise;
    hostProbePromise = (async () => {
      try {
        const res = await callDesktopHost({ action: 'load-config' }, 600);
        hostCapable = !!res?.dpapiProtected;
        return res;
      } catch {
        hostCapable = false;
        return null;
      }
    })();
    return hostProbePromise;
  }

  async function saveHostConfig(cfg) {
    if (!hasDesktopHost()) return null;
    try { return await callDesktopHost({ action: 'save-config', ...cfg }, 8000); } catch { return null; }
  }

  window.DoNoteSyncTransport = {
    DEFAULT_POLICY,
    hasDesktopHost,
    getSyncPolicy,
    setSyncPolicy,
    classifyAttachment,
    shouldUploadAttachment,
    getActivityLog,
    appendActivity,
    clearActivityLog,
    requestJson,
    putBlob,
    getBlob,
    loadHostConfig,
    saveHostConfig
  };
})();
