/**
 * [INPUT]: 依赖桌面 WebView2 宿主 PrivateSyncHost.cs（存在时）或标准 fetch API、localStorage。
 * [OUTPUT]: 暴露 window.DoNoteSyncTransport，提供全量资料库同步策略（默认含 PDF/视频/图片，上限 2048MB）、零知识账号登录/登出代理、401 单飞自动续签重试、附件分类器、近 20 条同步活动日志与 DPAPI/HTTP 宿主代理。
 * [POS]: 私有云同步传输与策略边界层，解耦 sync-foundation.js 与底层宿主/浏览器传输差异。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const POLICY_KEY = 'donote-sync-policy-v1';
  const LOG_KEY = 'donote-sync-activity-log';
  const E2EE_BLOB_MAP_KEY = 'donote-e2ee-blob-map-v1';
  const MAX_LOG_ITEMS = 20;
  const DEFAULT_POLICY = Object.freeze({
    reading: true,
    annotations: true,
    pdf: true,
    media: true,
    images: true,
    onDemandBlobs: false,
    maxFileMb: 2048
  });
  const CHUNK_SIZE = 4 * 1024 * 1024;
  const RETRY_DELAYS = [1000, 3000, 8000];

  const pending = new Map();
  let bridgeListening = false;
  let hostCapable = null;
  let hostProbePromise = null;
  let streamProxy = null;
  let streamProxyPromise = null;
  let authRefreshHandler = null;

  function setAuthRefreshHandler(fn) {
    authRefreshHandler = typeof fn === 'function' ? fn : null;
  }

  const resolveDeviceId = () => window.DoNoteSyncAuth?.getDeviceId?.() || '';
  const proto = () => window.DoNoteSyncProtocol;
  const parseHttpErr = (raw, status, prefix) => proto()?.parseSyncError ? proto().parseSyncError(raw, status, prefix) : Object.assign(new Error(prefix + status), { status: Number(status || 0) });

  async function runWithAuthRetry(base, token, execFn) {
    try { return await execFn(token); } catch (err) {
      if (Number(err?.status) === 401 && typeof authRefreshHandler === 'function') {
        const nextToken = await authRefreshHandler({ base, failedToken: token, code: err?.code || '' });
        if (nextToken && nextToken !== token) return execFn(nextToken);
      }
      throw err;
    }
  }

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
      onDemandBlobs: src.onDemandBlobs === true,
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

  async function computeE2eeScope(_base, passphrase) {
    // 作用域仅绑定加密口令（不绑定节点 URL），避免 http://ip:port 切换 https://域名 后丢失全部 cipherSha256 映射引发全量重传与误判孤儿
    const raw = new TextEncoder().encode('donote-e2ee-pass-v2|' + String(passphrase || ''));
    const digest = await crypto.subtle.digest('SHA-256', raw);
    const hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 20);
  }

  let cachedE2eeObj = null;
  function invalidateE2eeBlobCache() { cachedE2eeObj = null; }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', ev => { if (!ev?.key || ev.key === E2EE_BLOB_MAP_KEY) invalidateE2eeBlobCache(); });
  }

  function readAllE2eeMaps() {
    if (cachedE2eeObj) return cachedE2eeObj;
    try {
      const parsed = JSON.parse(localStorage.getItem(E2EE_BLOB_MAP_KEY) || '{}');
      cachedE2eeObj = parsed && typeof parsed === 'object' ? parsed : {};
      return cachedE2eeObj;
    } catch { cachedE2eeObj = {}; return cachedE2eeObj; }
  }

  function getE2eeBlobMap(scopeKey) {
    if (!scopeKey) return {};
    const bucket = readAllE2eeMaps()[scopeKey];
    return bucket && typeof bucket === 'object' ? { ...bucket } : {};
  }

  function getE2eeBlobMeta(scopeKey, plainSha256) {
    const plain = String(plainSha256 || '').toLowerCase();
    if (!scopeKey || !/^[a-f0-9]{64}$/.test(plain)) return null;
    const all = readAllE2eeMaps();
    const cipher = String(all[scopeKey]?.[plain] || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(cipher)) return null;
    const fmt = String(all[scopeKey + ':fmt']?.[plain] || '').toUpperCase();
    return fmt === 'DNE2' ? { v: 2, format: 'DNE2', cipherSha256: cipher } : { v: 1, cipherSha256: cipher };
  }

  function rememberE2eeBlobsBatch(scopeKey, entries) {
    if (!scopeKey || !Array.isArray(entries) || !entries.length) return;
    const all = structuredClone(readAllE2eeMaps());
    if (!all[scopeKey] || typeof all[scopeKey] !== 'object') all[scopeKey] = {};
    const fmtKey = scopeKey + ':fmt';
    let touched = false;
    for (const item of entries) {
      const plain = String(item?.plain || '').toLowerCase(), cipher = String(item?.cipher || '').toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(plain) || !/^[a-f0-9]{64}$/.test(cipher)) continue;
      all[scopeKey][plain] = cipher;
      const fmt = String(item?.format || '').toUpperCase();
      if (fmt === 'DNE2') {
        if (!all[fmtKey] || typeof all[fmtKey] !== 'object') all[fmtKey] = {};
        all[fmtKey][plain] = 'DNE2';
      } else if (all[fmtKey] && typeof all[fmtKey] === 'object' && item?.format !== undefined && item?.format !== '') {
        delete all[fmtKey][plain];
      }
      touched = true;
    }
    if (touched) {
      try { localStorage.setItem(E2EE_BLOB_MAP_KEY, JSON.stringify(all)); cachedE2eeObj = all; } catch {}
    }
  }

  function rememberE2eeBlob(scopeKey, plainSha256, cipherSha256, format = '') {
    rememberE2eeBlobsBatch(scopeKey, [{ plain: plainSha256, cipher: cipherSha256, format }]);
  }

  function blobTransferTimeoutMs(byteSize) {
    const size = Math.max(0, Number(byteSize) || 0);
    return Math.min(1800000, Math.max(300000, Math.ceil(size / 100000) * 1000 + 120000));
  }

  function makeCombinedSignal(timeoutMs, userSignal) {
    const signals = [];
    if (typeof AbortSignal?.timeout === 'function' && timeoutMs > 0) signals.push(AbortSignal.timeout(timeoutMs));
    if (userSignal) signals.push(userSignal);
    if (!signals.length) return undefined;
    if (signals.length === 1) return signals[0];
    if (typeof AbortSignal?.any === 'function') return AbortSignal.any(signals);
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort(userSignal?.reason || new Error('已中止请求'));
    for (const s of signals) {
      if (s.aborted) { onAbort(); break; }
      s.addEventListener('abort', onAbort, { once: true });
    }
    return ctrl.signal;
  }

  function isAbortError(err) {
    return err?.name === 'AbortError' || err?.code === 'SYNC_ABORTED';
  }

  function sleepAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(Object.assign(new Error('同步已暂停'), { name: 'AbortError', code: 'SYNC_ABORTED' }));
      const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
      const onAbort = () => { clearTimeout(timer); cleanup(); reject(Object.assign(new Error('同步已暂停'), { name: 'AbortError', code: 'SYNC_ABORTED' })); };
      const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
      signal?.addEventListener?.('abort', onAbort, { once: true });
    });
  }

  async function withRetry(fn, { retries = 3, signal } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal?.aborted) throw Object.assign(new Error('同步已暂停'), { name: 'AbortError', code: 'SYNC_ABORTED' });
      try {
        return await fn(attempt);
      } catch (err) {
        lastErr = err;
        if (isAbortError(err)) throw err;
        const canRetry = proto()?.isRetryableSyncError ? proto().isRetryableSyncError(err) : !(Number(err?.status) === 507 || (Number(err?.status) >= 400 && Number(err?.status) < 500 && Number(err?.status) !== 408 && Number(err?.status) !== 429));
        if (!canRetry || attempt >= retries) break;
        await sleepAbortable(RETRY_DELAYS[attempt] || 8000, signal);
      }
    }
    throw lastErr;
  }

  const formatSpeedEta = (bps, rem) => proto()?.formatSpeedEta ? proto().formatSpeedEta(bps, rem) : '';

  async function ensureStreamProxy() {
    if (!hasDesktopHost()) return null;
    if (streamProxy) return streamProxy;
    if (streamProxyPromise) return streamProxyPromise;
    streamProxyPromise = (async () => {
      try {
        const res = await callDesktopHost({ action: 'get-proxy' }, 3000);
        if (res?.proxyUrl && res?.proxyKey) {
          streamProxy = { proxyUrl: res.proxyUrl, proxyKey: res.proxyKey };
          return streamProxy;
        }
      } catch {}
      streamProxyPromise = null;
      return null;
    })();
    return streamProxyPromise;
  }

  async function fetchSyncRaw(base, token, route, { method = 'GET', headers = {}, body, signal, timeoutMs = 120000 } = {}) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    const proxy = await ensureStreamProxy();
    const combinedSignal = makeCombinedSignal(timeoutMs, signal);
    const devId = resolveDeviceId();
    const devHdr = devId ? { 'X-DoNote-Device-Id': devId } : {};
    if (proxy) {
      return fetch(proxy.proxyUrl + route, {
        method,
        headers: {
          'X-DoNote-Proxy-Key': proxy.proxyKey,
          'X-DoNote-Target-Base': base,
          'X-DoNote-Sync-Token': token,
          ...devHdr,
          ...headers
        },
        ...(body !== undefined ? { body } : {}),
        signal: combinedSignal
      });
    }
    return fetch(base + route, {
      method,
      headers: { Authorization: 'Bearer ' + token, ...devHdr, ...headers },
      ...(body !== undefined ? { body } : {}),
      redirect: 'error',
      signal: combinedSignal
    });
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

  async function requestJson(base, token, route, { method = 'GET', body, signal, timeoutMs = 120000 } = {}) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    const proxy = await ensureStreamProxy();
    return runWithAuthRetry(base, token, async activeToken => {
      if (proxy || !hasDesktopHost()) {
        const res = await fetchSyncRaw(base, activeToken, route, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal,
          timeoutMs
        });
        if (!res.ok) throw parseHttpErr(await res.text().catch(() => ''), res.status, '同步服务返回 HTTP ');
        return res.json();
      }
      const reply = await callDesktopHost({
        action: 'request', base, token: activeToken, route, method, deviceId: resolveDeviceId(),
        bodyText: body !== undefined ? JSON.stringify(body) : null, binaryResponse: false
      }, timeoutMs);
      if (!reply.ok) throw parseHttpErr(reply.bodyText, reply.status, '同步服务返回 HTTP ');
      return JSON.parse(reply.bodyText || '{}');
    });
  }

  async function putSingleBlob(base, token, hash, blob, { profileId, contentType, blobCategory, signal } = {}) {
    const timeoutMs = blobTransferTimeoutMs(blob?.size);
    const proxy = await ensureStreamProxy();
    return runWithAuthRetry(base, token, async activeToken => {
      if (proxy || !hasDesktopHost()) {
        const res = await fetchSyncRaw(base, activeToken, '/api/sync/v1/blobs/' + hash, {
          method: 'PUT',
          headers: {
            'Content-Type': contentType || 'application/octet-stream',
            'X-Profile-Id': profileId || '',
            'X-Blob-Category': blobCategory || 'other'
          },
          body: blob,
          signal,
          timeoutMs
        });
        if (!res.ok) throw parseHttpErr(await res.text().catch(() => ''), res.status, '附件上传失败 HTTP ');
        return;
      }
      const reply = await callDesktopHost({
        action: 'request', base, token: activeToken, route: '/api/sync/v1/blobs/' + hash, method: 'PUT',
        profileId: profileId || '', contentType: contentType || 'application/octet-stream',
        blobCategory: blobCategory || 'other', bodyBase64: await bytesToBase64(blob), binaryResponse: false
      }, timeoutMs);
      if (!reply.ok) throw parseHttpErr(reply.bodyText, reply.status, '附件上传失败 HTTP ');
    });
  }

  async function putBlob(base, token, hash, blob, { profileId, contentType, blobCategory, signal, onChunkProgress } = {}) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    const totalSize = Number(blob?.size || 0);
    if (totalSize <= CHUNK_SIZE) { await withRetry(() => putSingleBlob(base, token, hash, blob, { profileId, contentType, blobCategory, signal }), { retries: 3, signal }); onChunkProgress?.(totalSize, totalSize, 1, 1); return; }

    let init;
    try {
      init = await withRetry(() => requestJson(base, token, '/api/sync/v1/uploads', {
        method: 'POST',
        body: { sha256: hash, size: totalSize, chunkSize: CHUNK_SIZE, contentType: contentType || 'application/octet-stream', blobCategory: blobCategory || 'other', profileId: profileId || '' },
        signal,
        timeoutMs: 45000
      }), { retries: 2, signal });
    } catch (err) {
      if (err?.status === 404) {
        await withRetry(() => putSingleBlob(base, token, hash, blob, { profileId, contentType, blobCategory, signal }), { retries: 3, signal });
        onChunkProgress?.(totalSize, totalSize, 1, 1);
        return;
      }
      throw err;
    }

    if (init.alreadyExists) {
      onChunkProgress?.(totalSize, totalSize, 1, 1);
      return;
    }

    const chunkSize = Number(init.chunkSize) || CHUNK_SIZE;
    const totalParts = Number(init.totalParts) || Math.ceil(totalSize / chunkSize);
    const uploadedSet = new Set(Array.isArray(init.uploadedParts) ? init.uploadedParts : []);
    let sentBytes = 0;
    for (let idx = 0; idx < totalParts; idx++) {
      const start = idx * chunkSize;
      const end = Math.min(totalSize, start + chunkSize);
      if (uploadedSet.has(idx)) sentBytes += (end - start);
    }
    if (sentBytes > 0) onChunkProgress?.(sentBytes, totalSize, uploadedSet.size, totalParts);

    const proxy = await ensureStreamProxy();
    for (let idx = 0; idx < totalParts; idx++) {
      if (uploadedSet.has(idx)) continue;
      const start = idx * chunkSize;
      const end = Math.min(totalSize, start + chunkSize);
      const partBlob = blob.slice(start, end);
      const partRoute = `/api/sync/v1/uploads/${init.uploadId}/parts/${idx}`;
      await withRetry(() => runWithAuthRetry(base, token, async activeToken => {
        if (proxy || !hasDesktopHost()) {
          const res = await fetchSyncRaw(base, activeToken, partRoute, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: partBlob,
            signal,
            timeoutMs: 180000
          });
          if (!res.ok) throw parseHttpErr(await res.text().catch(() => ''), res.status, `分片 ${idx + 1}/${totalParts} 上传失败 HTTP `);
        } else {
          const reply = await callDesktopHost({
            action: 'request', base, token: activeToken, route: partRoute, method: 'PUT',
            contentType: 'application/octet-stream', bodyBase64: await bytesToBase64(partBlob), binaryResponse: false
          }, 180000);
          if (!reply.ok) throw parseHttpErr(reply.bodyText, reply.status, `分片 ${idx + 1}/${totalParts} 上传失败 HTTP `);
        }
      }), { retries: 3, signal });
      sentBytes += (end - start);
      onChunkProgress?.(sentBytes, totalSize, idx + 1, totalParts);
    }

    await withRetry(() => requestJson(base, token, `/api/sync/v1/uploads/${init.uploadId}/complete`, {
      method: 'POST', body: {}, signal, timeoutMs: 180000
    }), { retries: 2, signal });
  }

  async function getBlob(base, token, hash, mime = 'application/octet-stream', { signal } = {}) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    const proxy = await ensureStreamProxy();
    return runWithAuthRetry(base, token, async activeToken => {
      if (proxy || !hasDesktopHost()) {
        const res = await fetchSyncRaw(base, activeToken, '/api/sync/v1/blobs/' + hash, { method: 'GET', signal, timeoutMs: 300000 });
        if (!res.ok) throw Object.assign(new Error('拉取远端附件失败 HTTP ' + res.status), { status: res.status });
        const raw = await res.blob();
        return mime && raw.type !== mime ? new Blob([raw], { type: mime }) : raw;
      }
      const reply = await callDesktopHost({
        action: 'request', base, token: activeToken, route: '/api/sync/v1/blobs/' + hash, method: 'GET', binaryResponse: true
      }, 300000);
      if (!reply.ok) throw Object.assign(new Error('拉取远端附件失败 HTTP ' + reply.status), { status: reply.status });
      return base64ToBlob(reply.bodyBase64, mime || reply.contentType);
    });
  }

  const BLOB_CHECK_BATCH_SIZE = 1500;

  async function checkMissingBlobsBatched(base, token, profileId, hashes, { signal, batchSize = BLOB_CHECK_BATCH_SIZE } = {}) {
    const uniq = [...new Set((Array.isArray(hashes) ? hashes : []).map(h => String(h || '').toLowerCase()).filter(h => /^[a-f0-9]{64}$/.test(h)))];
    const missingSet = new Set();
    const step = Math.max(1, Math.min(4000, Number(batchSize) || BLOB_CHECK_BATCH_SIZE));
    for (let i = 0; i < uniq.length; i += step) {
      if (signal?.aborted) throw Object.assign(new Error('同步已暂停'), { name: 'AbortError', code: 'SYNC_ABORTED' });
      const slice = uniq.slice(i, i + step);
      const { missing = [] } = await withRetry(() => requestJson(base, token, '/api/sync/v1/blobs/check', {
        method: 'POST', body: { profileId, hashes: slice }, signal
      }), { retries: 2, signal });
      for (const h of missing) missingSet.add(String(h || '').toLowerCase());
    }
    return missingSet;
  }

  async function uploadMissingBlobs({
    base, token, profileId, localProfileId, preparedRecords, passphrase, policy, signal, readBlob, cryptoApi, onProgress, onBatchCheckpoint
  }) {
    const readProfileId = localProfileId || profileId;
    const byPlain = new Map();
    for (const note of preparedRecords) {
      for (const att of note.attachments || []) {
        const plain = String(att.sha256 || '').toLowerCase();
        if (!shouldUploadAttachment(att, policy) || !/^[a-f0-9]{64}$/.test(plain)) continue;
        if (!byPlain.has(plain)) byPlain.set(plain, { plain, att, refs: [att], recordIds: new Set([note.id]) });
        else {
          const entry = byPlain.get(plain);
          entry.refs.push(att);
          entry.recordIds.add(note.id);
        }
      }
    }
    if (!byPlain.size) return { uploadedCount: 0, skippedCount: 0, failed: [], uploadedBytes: 0 };

    const items = [...byPlain.values()].sort((a, b) => (Number(a.att.size) || 0) - (Number(b.att.size) || 0));
    const scopeKey = passphrase ? await computeE2eeScope(base, passphrase) : '';
    invalidateE2eeBlobCache();
    const savedMap = passphrase ? getE2eeBlobMap(scopeKey) : {};

    let toUpload = [];
    let skippedCount = 0;
    if (passphrase) {
      const knownCiphers = new Map();
      for (const item of items) {
        const known = (item.att.e2eeBlob?.cipherSha256 && /^[a-f0-9]{64}$/i.test(item.att.e2eeBlob.cipherSha256)
          ? item.att.e2eeBlob.cipherSha256.toLowerCase() : savedMap[item.plain]) || '';
        if (known) { item.cipherSha256 = known; knownCiphers.set(known, item); }
      }
      let missingKnown = new Set();
      if (knownCiphers.size) {
        onProgress?.('正在预检云端已上传的加密附件…', 28);
        missingKnown = await checkMissingBlobsBatched(base, token, profileId, [...knownCiphers.keys()], { signal });
      }
      for (const item of items) {
        if (item.cipherSha256 && !missingKnown.has(item.cipherSha256)) {
          const savedMeta = getE2eeBlobMeta(scopeKey, item.plain);
          for (const ref of item.refs) {
            const isDne2 = ref.e2eeBlob?.format === 'DNE2' || ref.e2eeBlob?.v === 2 || savedMeta?.format === 'DNE2';
            ref.e2eeBlob = isDne2
              ? { v: 2, format: 'DNE2', cipherSha256: item.cipherSha256 }
              : { v: 1, cipherSha256: item.cipherSha256 };
          }
          skippedCount++;
        } else {
          toUpload.push(item);
        }
      }
    } else {
      onProgress?.('正在比对远端去重附件库…', 28);
      const missingSet = await checkMissingBlobsBatched(base, token, profileId, items.map(x => x.plain), { signal });
      toUpload = items.filter(x => missingSet.has(x.plain));
      skippedCount = items.length - toUpload.length;
    }

    if (!toUpload.length) return { uploadedCount: 0, skippedCount, failed: [], uploadedBytes: 0 };

    const totalQueueBytes = toUpload.reduce((sum, x) => sum + Math.max(1, Number(x.att.size) || 0), 0);
    let uploadStartAt = 0;
    let doneBytes = 0;
    let uploadedBytes = 0;
    let uploadedCount = 0;
    let batchCount = 0;
    let batchBytes = 0;
    const touchedIds = new Set();
    const touchedPlainMeta = new Map();
    let stoppedByStorageLimit = false;
    let storageLimitMessage = '';
    const failed = [];
    const skipTag = () => (skippedCount ? `已跳过 ${skippedCount} 个 · ` : '');

    for (let i = 0; i < toUpload.length; i++) {
      if (signal?.aborted) throw Object.assign(new Error('同步已暂停'), { name: 'AbortError', code: 'SYNC_ABORTED' });
      const item = toUpload[i];
      const name = item.att.name || '附件';
      const fileBytes = Math.max(1, Number(item.att.size) || 0);
      const sizeMb = item.att.size ? ` (${(item.att.size / 1048576).toFixed(1)} MB)` : '';
      const calcSpeed = currentSent => {
        if (!uploadStartAt) return '';
        const elapsedSec = Math.max(0.5, (Date.now() - uploadStartAt) / 1000);
        const sentNet = uploadedBytes + currentSent;
        if (sentNet <= 0) return '';
        return formatSpeedEta(sentNet / elapsedSec, Math.max(0, totalQueueBytes - doneBytes - currentSent));
      };
      const basePct = currentSent => 30 + Math.round(((doneBytes + currentSent) / Math.max(1, totalQueueBytes)) * 64);

      try {
        let uploadHash = item.plain, uploadFormat = '', payloadBlob, contentType = item.att.mime || 'application/octet-stream', existsOnServer = false;
        if (passphrase) {
          onProgress?.(`${skipTag()}加密 (${i + 1}/${toUpload.length}) · ${name}${sizeMb}`, basePct(0));
          const rawBlob = await readBlob(item.att.id, readProfileId);
          const enc = await cryptoApi.encryptBlob(rawBlob, passphrase, item.plain);
          const checkMissingHashes = async hs => {
            const r = await withRetry(() => requestJson(base, token, '/api/sync/v1/blobs/check', { method: 'POST', body: { profileId, hashes: hs }, signal }), { retries: 2, signal });
            return new Set((r?.missing || []).map(h => String(h || '').toLowerCase()));
          };
          const resolved = proto()?.resolveExistingEncryptedBlob
            ? await proto().resolveExistingEncryptedBlob({ rawBlob, enc, itemPlain: item.plain, passphrase, cryptoApi, checkMissingHashes })
            : { exists: false, uploadHash: enc.cipherSha256, uploadFormat: enc.format || '', payloadBlob: enc.cipherBlob };
          existsOnServer = resolved.exists; uploadHash = resolved.uploadHash; uploadFormat = resolved.uploadFormat; payloadBlob = resolved.payloadBlob; contentType = 'application/octet-stream';
        } else {
          payloadBlob = await readBlob(item.att.id, readProfileId);
        }
        if (existsOnServer) {
          doneBytes += fileBytes; skippedCount++; batchCount++;
          onProgress?.(`${skipTag()}去重命中 (${i + 1}/${toUpload.length}) · ${name}${sizeMb}`, basePct(0));
        } else {
          if (!uploadStartAt) uploadStartAt = Date.now();
          const speed0 = calcSpeed(0);
          onProgress?.(`${skipTag()}上传 (${i + 1}/${toUpload.length}) · ${speed0 ? speed0 + ' · ' : ''}${name}${sizeMb}`, basePct(0));
          await putBlob(base, token, uploadHash, payloadBlob, {
            profileId, contentType, blobCategory: classifyAttachment(item.att), signal,
            onChunkProgress: (sent, _t, partDone, partTotal) => {
              const sp = calcSpeed(sent);
              onProgress?.(`${skipTag()}上传 (${i + 1}/${toUpload.length})${partTotal > 1 ? ` [${partDone}/${partTotal}片]` : ''}${sp ? ` · ${sp}` : ''} · ${name}${sizeMb}`, basePct(sent));
            }
          });
          doneBytes += fileBytes; uploadedBytes += fileBytes; uploadedCount++; batchCount++; batchBytes += fileBytes;
        }
        if (passphrase) {
          const nextMeta = uploadFormat === 'DNE2' ? { v: 2, format: 'DNE2', cipherSha256: uploadHash } : { v: 1, cipherSha256: uploadHash };
          for (const ref of item.refs) ref.e2eeBlob = structuredClone(nextMeta);
          rememberE2eeBlob(scopeKey, item.plain, uploadHash, uploadFormat);
          touchedPlainMeta.set(item.plain, nextMeta);
          for (const rid of item.recordIds) touchedIds.add(rid);
        }
        if (onBatchCheckpoint && touchedIds.size && (batchCount >= 15 || batchBytes >= 25 * 1024 * 1024)) {
          await onBatchCheckpoint([...touchedIds], new Map(touchedPlainMeta)); touchedIds.clear(); touchedPlainMeta.clear(); batchCount = 0; batchBytes = 0;
        }
      } catch (err) {
        if (isAbortError(err)) {
          if (onBatchCheckpoint && touchedIds.size) await onBatchCheckpoint([...touchedIds], new Map(touchedPlainMeta)).catch(() => {});
          throw err;
        }
        failed.push({ name, error: err?.message || '上传失败', status: Number(err?.status || 0), noRetry: Boolean(err?.noRetry) });
        if (proto()?.isStorageLimitError?.(err)) {
          stoppedByStorageLimit = true;
          storageLimitMessage = err?.message || '云端存储配额或磁盘空间不足，已保留本地原件并暂停重试。';
          appendActivity({ tone: 'error', title: '存储空间受限，已停止续传', detail: `${name}：${storageLimitMessage}` });
          break;
        }
        appendActivity({ tone: 'error', title: '单文件上传跳过', detail: `${name}：${err?.message || '上传失败'}` });
      }
    }

    if (onBatchCheckpoint && touchedIds.size) {
      try {
        await onBatchCheckpoint([...touchedIds], new Map(touchedPlainMeta));
      } catch (err) {
        if (isAbortError(err)) throw err;
        failed.push({ name: '云端记录元数据回写', error: err?.message || '检查点回写失败', status: Number(err?.status || 0) });
        appendActivity({ tone: 'error', title: '元数据检查点写入失败', detail: err?.message || '检查点回写失败' });
      }
    }
    return { uploadedCount, skippedCount, failed, uploadedBytes, stoppedByStorageLimit, storageLimitMessage };
  }

  async function runBlobGc(base, token, { liveHashes = [], dryRun = true, graceHours = 24, profileId = '', coveredProfiles = null, expectedCursors = null, signal } = {}) {
    const body = { liveHashes, dryRun, graceHours, ...(profileId ? { profileId } : {}), ...(Array.isArray(coveredProfiles) ? { coveredProfiles } : {}), ...(expectedCursors && typeof expectedCursors === 'object' ? { expectedCursors } : {}) };
    return requestJson(base, token, '/api/sync/v1/blobs/gc', { method: 'POST', body, signal, timeoutMs: 60000 });
  }

  async function probeHealth(base) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    if (hasDesktopHost()) {
      const reply = await callDesktopHost({ action: 'probe-health', base }, 12000);
      let data = {};
      try { data = JSON.parse(reply.bodyText || '{}'); } catch {}
      if (!reply.ok) throw Object.assign(new Error(data?.error || ('健康检查失败 HTTP ' + reply.status)), { status: reply.status });
      return data;
    }
    const res = await fetch(base + '/health', { method: 'GET', redirect: 'error', signal: makeCombinedSignal(10000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data?.error || ('健康检查失败 HTTP ' + res.status)), { status: res.status });
    return data;
  }

  async function loginAccount(base, { username, authHash, clientType = 'desktop', deviceId = '', deviceName = '' }) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    const devId = deviceId || resolveDeviceId();
    if (hasDesktopHost()) {
      const reply = await callDesktopHost({ action: 'auth-login', base, username, authHash, clientType, deviceId: devId, deviceName }, 22000);
      let data = {};
      try { data = JSON.parse(reply.bodyText || '{}'); } catch {}
      if (!reply.ok || !data?.token) throw Object.assign(new Error(data?.error || ('登录失败 HTTP ' + reply.status)), { status: reply.status, code: data?.code || '' });
      return data;
    }
    const res = await fetch(base + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, authHash, clientType, deviceId: devId, deviceName }), redirect: 'error', signal: makeCombinedSignal(20000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token) throw Object.assign(new Error(data?.error || ('登录失败 HTTP ' + res.status)), { status: res.status, code: data?.code || '' });
    return data;
  }

  async function refreshSession(base, token) {
    if (!base || !token) return null;
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    if (hasDesktopHost()) {
      const reply = await callDesktopHost({ action: 'auth-refresh', base, token }, 15000);
      let data = {};
      try { data = JSON.parse(reply.bodyText || '{}'); } catch {}
      if (!reply.ok) throw Object.assign(new Error(data?.error || ('会话续签失败 HTTP ' + reply.status)), { status: reply.status, code: data?.code || '' });
      return data;
    }
    const res = await fetch(base + '/api/auth/refresh', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: makeCombinedSignal(15000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data?.error || ('会话续签失败 HTTP ' + res.status)), { status: res.status, code: data?.code || '' });
    return data;
  }

  async function revokeDevices(base, token, { profileId = 'default', actorDeviceId = '', deviceIds = [], pruneOlderThanDays = 0 } = {}) {
    return requestJson(base, token, '/api/sync/v1/devices/revoke', {
      method: 'POST',
      body: { profileId, actorDeviceId: actorDeviceId || resolveDeviceId(), ...(deviceIds.length ? { deviceIds } : {}), ...(pruneOlderThanDays > 0 ? { pruneOlderThanDays } : {}) },
      timeoutMs: 20000
    });
  }

  async function logoutAccount(base, token, { clearPassphrase = false } = {}) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    if (hasDesktopHost()) {
      try { await callDesktopHost({ action: 'auth-logout', base, token, clearPassphrase }, 8000); } catch {}
      return;
    }
    if (base && token && /^(ws_|as_)/.test(String(token))) {
      try { await fetch(base + '/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: makeCombinedSignal(5000) }); } catch {}
    }
  }

  async function loadHostConfig() {
    if (!hasWebviewBridge()) {
      hostCapable = false;
      return null;
    }
    if (hostProbePromise) return hostProbePromise;
    hostProbePromise = (async () => {
      try {
        const res = await callDesktopHost({ action: 'load-config' }, 5000);
        hostCapable = !!res?.dpapiProtected;
        return res;
      } catch {
        hostCapable = null;
        hostProbePromise = null;
        return null;
      }
    })();
    return hostProbePromise;
  }

  async function saveHostConfig(cfg) {
    if (hostCapable === null && hasWebviewBridge()) await loadHostConfig();
    if (!hasDesktopHost()) return null;
    try { return await callDesktopHost({ action: 'save-config', ...cfg }, 8000); } catch { return null; }
  }

  window.DoNoteSyncTransport = {
    DEFAULT_POLICY, hasDesktopHost, getSyncPolicy, setSyncPolicy,
    classifyAttachment, shouldUploadAttachment, getActivityLog, appendActivity, clearActivityLog,
    computeE2eeScope, getE2eeBlobMap, getE2eeBlobMeta, rememberE2eeBlob, rememberE2eeBlobsBatch, invalidateE2eeBlobCache,
    withRetry, isAbortError, formatSpeedEta, checkMissingBlobsBatched, uploadMissingBlobs, runBlobGc,
    setAuthRefreshHandler, probeHealth, loginAccount, refreshSession, revokeDevices, logoutAccount,
    requestJson, putBlob, getBlob, loadHostConfig, saveHostConfig
  };
})();
