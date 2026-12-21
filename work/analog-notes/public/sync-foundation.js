/**
 * [INPUT]: 读取本机 IndexedDB 记录状态、PDF/PPT 批注库、DoNoteSyncCrypto、DoNoteSyncTransport 与 DoNoteSyncAuth 认证会话层。
 * [OUTPUT]: 暴露 window.DoNoteSync 核心协议接口，实现增量记录同步、PDF/PPT 批注级细粒度 CRDT 合并、删除标记读取与批注包收集，并转发 DoNoteSyncAuth 认证接口。
 * [POS]: 文件夹对齐与私有云同步共用的记录、删除标记和批注包内核，依赖 sync-auth.js 提供有效凭据与单飞续签。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const ACCOUNT_ID_KEY = 'donote-account-id';
  const LAST_SYNC_KEY = 'donote-sync-last-summary';
  const PUSHED_DIGEST_PREFIX = 'donote-sync-pushed-digest:';
  const MAX_TOMBSTONES = 500;
  let syncing = false;
  let autoSyncPendingProfileId = '';
  let activeAbortController = null;
  let autoSyncTimer = null;
  let lastSyncState = { state: 'idle', message: '', percent: null, at: '' };
  let lastServerStatus = null;
  const transport = () => window.DoNoteSyncTransport;
  const auth = () => window.DoNoteSyncAuth;

  function emitSyncStatus(state, message = '', percent = null) {
    lastSyncState = { state, message, percent: typeof percent === 'number' ? Math.max(0, Math.min(100, Math.round(percent))) : null, at: new Date().toISOString() };
    try { window.dispatchEvent(new CustomEvent('donote:sync-status', { detail: lastSyncState })); } catch {}
  }

  const isAutoSyncEnabled = () => Boolean(auth()?.isAutoSyncEnabled?.());
  const setAutoSyncEnabled = enabled => Boolean(auth()?.setAutoSyncEnabled?.(enabled));
  const getSavedConfig = () => auth()?.getSavedConfig?.() || { endpoint: '', authMode: '', username: '', token: '', passphrase: '', sessionExpiresAt: '', autoSync: false, lastSummary: '', dpapiProtected: false };
  const isConfigured = () => Boolean(auth()?.isConfigured?.());
  const resolveRemoteProfileId = (fallback = appState?.activeId || 'default') => {
    try { return localStorage.getItem(ACCOUNT_ID_KEY) || fallback; } catch { return fallback; }
  };
  const saveConfig = patch => {
    const prevEp = getSavedConfig().endpoint;
    const next = auth()?.saveConfig?.(patch);
    if (next && next.endpoint !== prevEp) lastServerStatus = null;
    return next;
  };
  const hydrateHostConfig = () => auth()?.hydrateHostConfig?.();
  const getDeviceId = () => auth()?.getDeviceId?.() || 'dev-local';
  const getDeviceName = () => auth()?.getDeviceName?.() || '本机桌面工作台';
  const setDeviceName = name => auth()?.setDeviceName?.(name);
  const loginWithAccount = opts => auth()?.loginWithAccount?.(opts);
  const logoutAccount = async opts => {
    lastServerStatus = null;
    autoSyncPendingProfileId = '';
    if (autoSyncTimer) { clearTimeout(autoSyncTimer); autoSyncTimer = null; }
    return auth()?.logoutAccount?.(opts);
  };
  const probeServerHealth = rawUrl => auth()?.probeServerHealth?.(rawUrl);
  const refreshAccountSession = opts => auth()?.refreshAccountSession?.(opts);
  const resolveEffectiveConnection = (rawUrl, rawToken) => auth().resolveEffectiveConnection(rawUrl, rawToken);
  const ensureActiveConnection = (rawUrl, rawToken) => auth().ensureActiveConnection(rawUrl, rawToken);

  function scheduleAutoSync(delayMs = 5000) {
    if (!isAutoSyncEnabled() || !isConfigured()) return;
    const targetProfileId = typeof appState !== 'undefined' ? (appState?.activeId || '') : '';
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    emitSyncStatus('dirty', '检测到本地变更，即将自动同步…');
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      if (!isAutoSyncEnabled() || !isConfigured()) return;
      if (syncing) { autoSyncPendingProfileId = targetProfileId; return; }
      if (typeof appState !== 'undefined' && targetProfileId && appState?.activeId !== targetProfileId) return;
      syncNow().catch(err => {
        emitSyncStatus('error', err?.message || '自动同步失败');
      });
    }, Math.max(1500, delayMs));
  }

  const cursorStorageKey = profileId => 'donote-sync-cursor/' + profileId;
  const tombstoneStorageKey = profileId => 'donote-sync-tombstones/' + profileId;

  function readSyncCursor(profileId) {
    try { return Math.max(0, Number(localStorage.getItem(cursorStorageKey(profileId)) || 0) || 0); } catch { return 0; }
  }

  function writeSyncCursor(profileId, seq) {
    try { localStorage.setItem(cursorStorageKey(profileId), String(Math.max(0, Number(seq) || 0))); } catch {}
  }

  function readTombstones(profileId) {
    try {
      const parsed = JSON.parse(localStorage.getItem(tombstoneStorageKey(profileId)) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function recordTombstone(profileId, ids) {
    if (!profileId || !ids) return;
    const list = readTombstones(profileId);
    const now = new Date().toISOString();
    const deviceId = getDeviceId();
    for (const id of ids) {
      if (!id) continue;
      const existing = list.find(entry => entry.id === id);
      if (existing) {
        existing.deletedAt = now;
        existing.rev = (existing.rev || 1) + 1;
        existing.deviceId = deviceId;
      } else {
        list.push({ id, deletedAt: now, rev: 1, deviceId });
      }
    }
    try { localStorage.setItem(tombstoneStorageKey(profileId), JSON.stringify(list.slice(-MAX_TOMBSTONES))); } catch {}
    scheduleAutoSync();
  }

  function stampRecordMutation(saved, previous) {
    if (!saved || typeof saved !== 'object') return saved;
    const prevRev = Number(previous?.syncMeta?.rev || saved.syncMeta?.rev || 0) || 0;
    saved.syncMeta = {
      rev: prevRev + 1,
      deviceId: getDeviceId(),
      updatedAt: saved.updatedAt || new Date().toISOString()
    };
    scheduleAutoSync();
    return saved;
  }

  function getReadinessSummary(profile = typeof activeProfile === 'function' ? activeProfile() : null) {
    const e2eeEnabled = !!window.DoNoteSyncCrypto?.isE2eeEnabled?.();
    const realtimeConnected = !!window.DoNoteSync?.isRealtimeConnected?.();
    if (!profile) {
      return {
        deviceId: getDeviceId(), deviceName: getDeviceName(),
        totalRecords: 0, stampedRecords: 0, totalAttachments: 0, hashedAttachments: 0,
        remoteCursor: 0, e2eeEnabled, realtimeConnected
      };
    }
    const recs = profile.records || [];
    let stampedRecords = 0, totalAttachments = 0, hashedAttachments = 0;
    for (const r of recs) {
      if (r.syncMeta?.rev > 0) stampedRecords++;
      for (const a of r.attachments || []) {
        totalAttachments++;
        if (typeof a.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(a.sha256)) hashedAttachments++;
      }
    }
    return {
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      totalRecords: recs.length,
      stampedRecords,
      totalAttachments,
      hashedAttachments,
      remoteCursor: readSyncCursor(profile.id),
      e2eeEnabled,
      realtimeConnected
    };
  }

  async function ensureAttachmentHashes({ onProgress } = {}) {
    if (typeof ready === 'undefined' || !ready) return { updated: 0 };
    const profileId = appState.activeId;
    const p = activeProfile();
    if (!p) return { updated: 0 };

    const missing = [];
    for (const note of p.records) {
      for (const att of note.attachments || []) {
        if (!att.sha256 || !/^[a-f0-9]{64}$/i.test(att.sha256)) {
          missing.push({ noteId: note.id, attId: att.id, name: att.name });
        }
      }
    }
    if (!missing.length) {
      window.DoNoteSync.refreshSettingsCard?.();
      return { updated: 0 };
    }

    const computed = new Map();
    for (let i = 0; i < missing.length; i++) {
      if (appState.activeId !== profileId) throw new Error('工作台已切换，指纹计算已中止。');
      const item = missing[i];
      onProgress?.(i, missing.length, item.name);
      try {
        const blob = await readBlob(item.attId, profileId);
        const hash = await fileDigest(blob);
        computed.set(item.noteId + ':' + item.attId, hash);
      } catch {}
    }

    if (!computed.size) return { updated: 0 };
    const next = structuredClone(appState);
    const target = next.profiles.find(entry => entry.id === profileId);
    let updated = 0;
    for (const note of target.records) {
      if (!note.syncMeta) {
        note.syncMeta = { rev: 1, deviceId: getDeviceId(), updatedAt: note.updatedAt || note.date || new Date().toISOString() };
      }
      for (const att of note.attachments || []) {
        const hash = computed.get(note.id + ':' + att.id);
        if (hash) {
          att.sha256 = hash;
          updated++;
        }
      }
    }
    await commitState(next);
    window.DoNoteSync.refreshSettingsCard?.();
    return { updated };
  }

  async function syncFetchJson(base, token, route, opts = {}) {
    return transport().requestJson(base, token, route, opts);
  }

  async function probeNode(rawUrl, rawToken) {
    const { base, token } = await ensureActiveConnection(rawUrl, rawToken);
    const profileId = resolveRemoteProfileId();
    try {
      const status = await syncFetchJson(base, token, '/api/sync/v1/status?profileId=' + encodeURIComponent(profileId));
      lastServerStatus = status;
      window.DoNoteSync?.refreshSettingsCard?.();
      return status;
    } catch (err) {
      if (err?.code === 'DEVICE_REVOKED') auth()?.handleRemoteDeviceRevoked?.(err.message);
      throw err;
    }
  }

  async function revokeDevices({ deviceIds = [], pruneOlderThanDays = 0 } = {}) {
    const { base, token } = await ensureActiveConnection();
    const profileId = resolveRemoteProfileId();
    try {
      const res = await transport().revokeDevices(base, token, {
        profileId,
        actorDeviceId: getDeviceId(),
        deviceIds,
        pruneOlderThanDays
      });
      if (lastServerStatus && Array.isArray(res?.devices)) lastServerStatus = { ...lastServerStatus, devices: res.devices };
      else await probeNode(base, token).catch(() => {});
      transport()?.appendActivity?.({
        tone: 'warn',
        title: pruneOlderThanDays > 0 ? `已清理 ${pruneOlderThanDays} 天前离线设备` : '已移除远端设备',
        detail: `已下线 ${(res?.revokedDeviceIds || []).length} 台设备`
      });
      window.DoNoteSync?.refreshSettingsCard?.();
      return res;
    } catch (err) {
      if (err?.code === 'DEVICE_REVOKED') auth()?.handleRemoteDeviceRevoked?.(err.message);
      throw err;
    }
  }

  function isRemoteNewer(remoteRec, localRec) {
    if (!localRec) return true;
    const rTime = String(remoteRec.updatedAt || ''), lTime = String(localRec.updatedAt || '');
    if (rTime !== lTime) return rTime > lTime;
    const rRev = Number(remoteRec.syncMeta?.rev || 0), lRev = Number(localRec.syncMeta?.rev || 0);
    if (rRev !== lRev) return rRev > lRev;
    return String(remoteRec.syncMeta?.deviceId || '') > String(localRec.syncMeta?.deviceId || '');
  }

  async function readWorkspaceAnnotationMarks(profileId, fileId) {
    if (typeof database === 'undefined' || !database || typeof annotationKey !== 'function') return [];
    try {
      const raw = await reqResult(database.transaction('workspace').objectStore('workspace').get(annotationKey(profileId, fileId)));
      return Array.isArray(raw) ? checkedAnnotations(raw) : [];
    } catch {
      return [];
    }
  }

  function latestStamp(marks, tombstones) {
    let latest = '';
    for (const m of marks) { const t = String(m.updatedAt || m.createdAt || ''); if (t > latest) latest = t; }
    for (const tb of tombstones) { if (String(tb.deletedAt || '') > latest) latest = String(tb.deletedAt); }
    return latest || new Date().toISOString();
  }

  async function collectLocalAnnotationBundles(profile) {
    const fileIds = new Set();
    for (const note of profile.records || []) for (const att of note.attachments || []) if (att?.id) fileIds.add(att.id);
    const bundles = [];
    for (const fileId of fileIds) {
      const marks = await readWorkspaceAnnotationMarks(profile.id, fileId);
      const tombstones = window.DoNoteSyncCrypto?.readMarkTombstones?.(profile.id, fileId) || [];
      if (marks.length || tombstones.length) bundles.push({ fileId, updatedAt: latestStamp(marks, tombstones), marks, tombstones });
    }
    return bundles;
  }

  async function readWorkspaceMdMarks(profileId, fileId) {
    const core = window.DoNoteMdAnnotationsCore;
    if (typeof database === 'undefined' || !database || !core?.mdMarksKey || !core?.checkedMdAnnotations) return [];
    try {
      const raw = await reqResult(database.transaction('workspace').objectStore('workspace').get(core.mdMarksKey(profileId, fileId)));
      return Array.isArray(raw) ? core.checkedMdAnnotations(raw) : [];
    } catch { return []; }
  }

  async function collectLocalMdAnnotationBundles(profile) {
    const fileIds = new Set();
    for (const note of profile.records || []) {
      for (const att of note.attachments || []) {
        if (att?.id && (/\.md$/i.test(att.name || '') || String(att.mime || '').includes('markdown') || att.mime === 'text/plain')) fileIds.add(att.id);
      }
    }
    const bundles = [];
    for (const fileId of fileIds) {
      const marks = await readWorkspaceMdMarks(profile.id, fileId);
      const tombstones = window.DoNoteSyncCrypto?.readMarkTombstones?.(profile.id, 'md:' + fileId) || [];
      if (marks.length || tombstones.length) bundles.push({ fileId, updatedAt: latestStamp(marks, tombstones), marks, tombstones });
    }
    return bundles;
  }

  const mergeReadingMaps = (localReading = {}, remoteReading = {}) => window.DoNoteSyncProtocol?.mergeReadingMaps
    ? window.DoNoteSyncProtocol.mergeReadingMaps(localReading, remoteReading)
    : { reading: { ...(localReading || {}) }, changed: false };

  function readPushedDigests(profileId) {
    try {
      const raw = JSON.parse(localStorage.getItem(PUSHED_DIGEST_PREFIX + profileId) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  }

  function writePushedDigests(profileId, map) {
    try { localStorage.setItem(PUSHED_DIGEST_PREFIX + profileId, JSON.stringify(map || {})); } catch {}
  }

  function recordDigest(rec) {
    const blobs = (rec.attachments || []).map(a => (a.sha256 || '').slice(0, 12) + ':' + (a.e2eeBlob?.cipherSha256 || '').slice(0, 12) + ':' + (a.e2eeBlob?.format || '')).join(',');
    return `${rec.updatedAt || rec.date || ''}|${rec.syncMeta?.rev || 0}|${blobs}`;
  }

  function bundleDigest(b) {
    return `${b.updatedAt || ''}|${(b.marks || []).length}|${(b.tombstones || []).length}`;
  }

  function cancelSync() {
    autoSyncPendingProfileId = '';
    if (autoSyncTimer) { clearTimeout(autoSyncTimer); autoSyncTimer = null; }
    if (activeAbortController && !activeAbortController.signal.aborted) {
      activeAbortController.abort(Object.assign(new Error('用户暂停了同步'), { name: 'AbortError', code: 'SYNC_ABORTED' }));
      return true;
    }
    return false;
  }

  async function runOrphanGc({ dryRun = true, graceHours = 24 } = {}) {
    const { base, token } = await ensureActiveConnection();
    const p = activeProfile();
    const t = transport();
    const proto = window.DoNoteSyncProtocol;
    const cryptoApi = window.DoNoteSyncCrypto;
    const passphrase = cryptoApi?.getPassphrase?.() || '';
    const scopeKey = passphrase && t?.computeE2eeScope ? await t.computeE2eeScope(base, passphrase) : '';
    const remoteProfileId = resolveRemoteProfileId(p?.id || 'default');
    const makePull = pid => () => syncFetchJson(base, token, '/api/sync/v1/delta', {
      method: 'POST',
      body: { profileId: pid, deviceId: getDeviceId(), deviceName: getDeviceName(), sinceSeq: 0, records: [], annotations: [], mdAnnotations: [], tombstones: [] }
    });
    const status = await probeNode(base, token).catch(() => lastServerStatus);
    const extraProfiles = Array.isArray(status?.availableProfiles)
      ? status.availableProfiles.map(x => x?.profileId).filter(id => id && id !== remoteProfileId)
      : [];
    const safe = proto?.collectLiveBlobHashesSafe
      ? await proto.collectLiveBlobHashesSafe({
          records: p?.records || [], trashRecords: p?.trash || [], passphrase, transport: t, scopeKey,
          profileId: remoteProfileId, pullFullDelta: makePull(remoteProfileId), cryptoApi,
          extraProfilePullers: extraProfiles.map(pid => ({ profileId: pid, pull: makePull(pid) }))
        })
      : { liveHashes: [], unresolvedCount: Math.max(1, (p?.records || []).length), expectedCursors: {}, coveredProfiles: [] };
    if (safe.unresolvedCount > 0) {
      const msg = `检测到 ${safe.unresolvedCount} 个附件尚未同步或无法解密云端密文指纹，已暂停孤儿清理以防误删。请先完成一次「立即同步」。`;
      if (!dryRun) throw new Error(msg);
      return { ok: true, dryRun: true, blocked: true, unresolvedCount: safe.unresolvedCount, reclaimableCount: 0, reclaimableBytes: 0, message: msg };
    }
    const res = await t.runBlobGc(base, token, {
      liveHashes: safe.liveHashes, dryRun, graceHours,
      profileId: remoteProfileId, coveredProfiles: safe.coveredProfiles, expectedCursors: safe.expectedCursors
    });
    if (!dryRun && res?.storage) {
      await probeNode(base, token).catch(() => {});
      t?.appendActivity?.({ tone: 'ok', title: '清理云端孤儿空间', detail: `释放 ${res.deletedCount || 0} 个文件（${((res.freedBytes || 0) / 1048576).toFixed(1)} MB）` });
    }
    return res;
  }

  async function syncNow(rawUrl, rawToken) {
    if (syncing) throw new Error('正在执行多端同步，请稍候…');
    if (typeof ensureReady === 'function' && !ensureReady()) throw new Error('本地记录库尚未就绪。');
    syncing = true;
    autoSyncPendingProfileId = '';
    activeAbortController = new AbortController();
    const signal = activeAbortController.signal;
    emitSyncStatus('syncing', '正在同步…', 2);
    const profileId = appState.activeId;
    const remoteProfileId = resolveRemoteProfileId(profileId);
    const cryptoApi = window.DoNoteSyncCrypto;
    const passphrase = cryptoApi?.getPassphrase?.() || '';
    const useE2ee = passphrase.length > 0;
    if (remoteProfileId !== profileId && !useE2ee) { syncing = false; activeAbortController = null; throw new Error('账号同步只发送密文。请先设置加密口令。'); }

    const updateTask = (detail, percent, state = 'running') => {
      if (state === 'running') emitSyncStatus('syncing', detail, typeof percent === 'number' ? percent : null);
      window.DoNoteTasks?.upsert?.('multi-device-sync', {
        kind: 'sync', title: useE2ee ? '多端加密同步 (E2EE)' : '多端增量同步', detail, percent, state
      });
    };

    try {
      const { base, token } = await ensureActiveConnection(rawUrl, rawToken);
      const proto = window.DoNoteSyncProtocol;
      if (!Array.isArray(lastServerStatus?.capabilities)) {
        try { await probeNode(base, token); } catch (err) { if (err?.code === 'DEVICE_REVOKED') throw err; }
      }
      const useBaseSeq = Boolean(proto?.hasCapability?.(lastServerStatus, proto.CAP_ANNOTATION_BASE_SEQ));
      const annSeqMap = proto?.readAnnotationSeqMap ? proto.readAnnotationSeqMap(profileId) : {};
      updateTask('正在校验本机附件内容寻址指纹…', 6);
      await ensureAttachmentHashes({
        onProgress: (done, total, name) => updateTask('正在计算附件指纹 ' + (done + 1) + '/' + total + ' · ' + name, 6 + Math.round((done / Math.max(1, total)) * 8))
      });

      const p = activeProfile();
      const policy = transport()?.getSyncPolicy?.() || {};
      transport()?.invalidateE2eeBlobCache?.();
      const scopeKey = useE2ee && transport()?.computeE2eeScope ? await transport().computeE2eeScope(base, passphrase) : '';
      const remoteMetaById = new Map();
      const preparedRecords = p.records.map(r => {
        const clone = structuredClone(r);
        if (!clone.syncMeta) clone.syncMeta = { rev: 1, deviceId: getDeviceId(), updatedAt: clone.updatedAt || clone.date || new Date().toISOString() };
        if (useE2ee) {
          for (const att of clone.attachments || []) {
            const knownMeta = !att.e2eeBlob?.cipherSha256 ? transport()?.getE2eeBlobMeta?.(scopeKey, att.sha256) : null;
            if (knownMeta) att.e2eeBlob = knownMeta;
          }
        }
        return clone;
      });
      const preparedById = new Map(preparedRecords.map(r => [r.id, r]));
      const pullOnlyDelta = reqSinceSeq => syncFetchJson(base, token, '/api/sync/v1/delta', {
        method: 'POST', signal,
        body: { profileId: remoteProfileId, deviceId: getDeviceId(), deviceName: getDeviceName(), sinceSeq: reqSinceSeq, records: [], annotations: [], mdAnnotations: [], tombstones: [] }
      });
      // Phase 0: Hydrate missing E2EE cipher map BEFORE Phase 1 so dirty records never strip remote e2eeBlob
      if (useE2ee && proto?.hydrateE2eeIndexFromServer) {
        updateTask('正在校准云端密文索引以防重复上传…', 14);
        await proto.hydrateE2eeIndexFromServer({ pullFullDelta: () => pullOnlyDelta(0), records: preparedRecords, passphrase, cryptoApi, transport: transport(), scopeKey, remoteMetaById });
      }

      // Phase 1: Metadata-first commit (dirty records + dirty annotations + dirty meta)
      updateTask('阶段 1/2：正在同步笔记、批注、MD 6色高亮与阅读进度…', 16);
      const sinceSeq = readSyncCursor(profileId);
      const pushedDigests = sinceSeq > 0 ? readPushedDigests(profileId) : {};
      const dirtyRecords = sinceSeq === 0 ? preparedRecords : preparedRecords.filter(r => pushedDigests[r.id] !== recordDigest(r));

      const localAnnBundles = policy.annotations !== false ? await collectLocalAnnotationBundles(p) : [];
      const localMdBundles = policy.annotations !== false ? await collectLocalMdAnnotationBundles(p) : [];
      const dirtyAnnBundles = sinceSeq === 0 ? localAnnBundles : localAnnBundles.filter(b => pushedDigests['__ann:' + b.fileId] !== bundleDigest(b));
      const dirtyMdBundles = sinceSeq === 0 ? localMdBundles : localMdBundles.filter(b => pushedDigests['__mdann:' + b.fileId] !== bundleDigest(b));
      const metaSnapBefore = proto?.buildMetaSnapshot
        ? proto.buildMetaSnapshot(p, { policy, deviceId: getDeviceId(), usageApi: window.DoNoteUsage, achApi: window.DoNoteAchievements })
        : { payload: { topics: p.topics || [], folders: p.folders || [], categories: p.categories, reading: p.reading || {} }, sig: '', reading: p.reading || {}, profileOut: {}, usageOut: null, achOut: { unlocked: {} } };
      const localMetaSeq = proto?.readMetaSeq ? proto.readMetaSeq(profileId) : 0;
      const metaDirty = sinceSeq > 0 && pushedDigests.__meta !== metaSnapBefore.sig;
      const outboundRecords = useE2ee ? await Promise.all(dirtyRecords.map(r => cryptoApi.sealRecord(r, passphrase))) : dirtyRecords;
      const metaEnvelope = useE2ee && metaDirty
        ? { updatedAt: new Date().toISOString(), baseMetaSeq: localMetaSeq, e2ee: await cryptoApi.sealJson(metaSnapBefore.payload, passphrase, 'meta:' + remoteProfileId) }
        : null;
      const sendDeltaReq = (annOut, mdOut, reqSinceSeq = sinceSeq) => transport().withRetry(() => syncFetchJson(base, token, '/api/sync/v1/delta', {
        method: 'POST', signal,
        body: {
          profileId: remoteProfileId, profileName: useE2ee ? '[E2EE]' : p.name, deviceId: getDeviceId(), deviceName: getDeviceName(), sinceSeq: reqSinceSeq,
          ...(useE2ee ? (metaEnvelope ? { metaEnvelope } : {}) : (metaDirty ? { categories: p.categories, topics: p.topics, folders: p.folders || [], reading: metaSnapBefore.reading, profile: metaSnapBefore.profileOut, ...(metaSnapBefore.usageOut ? { usage: metaSnapBefore.usageOut } : {}), achievements: metaSnapBefore.achOut } : {})),
          records: outboundRecords, annotations: annOut, mdAnnotations: mdOut, tombstones: readTombstones(profileId)
        }
      }), { retries: 2, signal });
      const phase1 = proto?.executeDeltaWithConflictRetry
        ? await proto.executeDeltaWithConflictRetry({
            sendDelta: (a, m) => sendDeltaReq(a, m, sinceSeq), pullDelta: pullOnlyDelta, sinceSeq,
            localAnnBundles: dirtyAnnBundles, localMdBundles: dirtyMdBundles, seqMap: annSeqMap,
            useBaseSeq, useE2ee, passphrase, cryptoApi, deviceId: getDeviceId()
          })
        : { delta: await sendDeltaReq(dirtyAnnBundles, dirtyMdBundles, sinceSeq) };
      const delta = phase1.delta;
      if (proto?.writeAnnotationSeqMap) proto.writeAnnotationSeqMap(profileId, annSeqMap);

      let finalCursor = delta.cursor || sinceSeq;
      for (const rec of dirtyRecords) pushedDigests[rec.id] = recordDigest(rec);
      for (const b of (phase1.annBundles || dirtyAnnBundles)) pushedDigests['__ann:' + b.fileId] = bundleDigest(b);
      for (const b of (phase1.mdBundles || dirtyMdBundles)) pushedDigests['__mdann:' + b.fileId] = bundleDigest(b);
      if (metaDirty && delta.metaAccepted !== false) pushedDigests.__meta = metaSnapBefore.sig;
      // 游标与已推送指纹只在本地提交成功后才确认（见下方 confirmSyncProgress），避免失败后漏拉增量。
      if (appState.activeId !== profileId) throw new Error('工作台已切换，未写入远端变更。');
      const incomingRaw = Array.isArray(delta.records) ? delta.records : [];
      const incomingAnnRaw = Array.isArray(delta.annotations) ? delta.annotations : [];
      const incomingMdAnnRaw = Array.isArray(delta.mdAnnotations) ? delta.mdAnnotations : [];
      const remoteTombstones = Array.isArray(delta.tombstones) ? delta.tombstones : [];
      const writes = [];
      let pulledCount = 0, mergedAnnotationsCount = 0, mergedMdCount = 0;

      const next = structuredClone(appState);
      const target = next.profiles.find(entry => entry.id === profileId);
      let openedRemoteMeta = null;
      if (delta.metaEnvelope?.e2ee) {
        openedRemoteMeta = proto?.openMetaEnvelopeCompat
          ? await proto.openMetaEnvelopeCompat(delta.metaEnvelope.e2ee, passphrase, cryptoApi, remoteProfileId, profileId)
          : await cryptoApi.openJson(delta.metaEnvelope.e2ee, passphrase, 'meta:' + remoteProfileId);
      } else if (!useE2ee) {
        openedRemoteMeta = { topics: delta.topics || [], folders: delta.folders || [], reading: delta.reading || {}, profile: delta.profile || null, usage: delta.usage || null, achievements: delta.achievements || null };
      }
      const metaMerged = proto?.applyRemoteMetaIntoProfile
        ? proto.applyRemoteMetaIntoProfile(target, openedRemoteMeta || {}, { fallbackFolders: p.folders || [], maxTopics: MAX_TOPICS, validFolders: typeof validRecordFolders === 'function' ? validRecordFolders : null, usageApi: window.DoNoteUsage, achApi: window.DoNoteAchievements })
        : { profileMetaChanged: false, usageChanged: false, achChanged: false, readingChanged: false, topicsChanged: false, foldersChanged: false };
      const { profileMetaChanged, usageChanged, achChanged, readingChanged, topicsChanged, foldersChanged } = metaMerged;

      const localById = new Map(target.records.map(r => [r.id, r]));
      const existingHashes = new Map();
      const pendingBlobsBySha = new Map();
      for (const r of target.records) for (const a of r.attachments || []) if (a.sha256) existingHashes.set(a.sha256.toLowerCase(), a.id);

      const remoteCipherByAtt = new Map();
      let digestsTouched = false;
      for (const rawRec of incomingRaw) {
        if (!rawRec?.id) continue;
        const remoteRec = rawRec.e2ee ? await cryptoApi.openRecord(rawRec, passphrase) : rawRec;
        remoteMetaById.set(remoteRec.id, { updatedAt: String(remoteRec.updatedAt || ''), rev: Number(remoteRec.syncMeta?.rev || 0) });
        const localRec = localById.get(remoteRec.id);
        const prepRec = preparedById.get(remoteRec.id);
        for (const att of remoteRec.attachments || []) {
          const plainSha = String(att.sha256 || '').toLowerCase(), remoteCipher = String(att.e2eeBlob?.cipherSha256 || '').toLowerCase();
          if (/^[a-f0-9]{64}$/.test(plainSha) && /^[a-f0-9]{64}$/.test(remoteCipher)) {
            const remoteFmt = att.e2eeBlob?.format || (att.e2eeBlob?.v === 2 ? 'DNE2' : '');
            if (scopeKey) transport()?.rememberE2eeBlob?.(scopeKey, plainSha, remoteCipher, remoteFmt);
            remoteCipherByAtt.set(remoteRec.id + ':' + att.id, structuredClone(att.e2eeBlob));
            const prepAtt = prepRec?.attachments?.find(x => x.id === att.id || String(x.sha256 || '').toLowerCase() === plainSha);
            if (prepAtt) prepAtt.e2eeBlob = structuredClone(att.e2eeBlob);
          }
        }
        if (!isRemoteNewer(remoteRec, localRec)) {
          if (prepRec) { pushedDigests[remoteRec.id] = recordDigest(prepRec); digestsTouched = true; }
          continue;
        }
        for (const att of remoteRec.attachments || []) {
          const plainSha = String(att.sha256 || '').toLowerCase();
          if (localRec?.attachments?.some(x => x.id === att.id) || !/^[a-f0-9]{64}$/.test(plainSha)) continue;
          if (policy.onDemandBlobs && (Number(att.size) || 0) > 10 * 1024 * 1024) continue;
          let blob = null;
          const pendingBlob = pendingBlobsBySha.get(plainSha);
          if (pendingBlob) {
            blob = new Blob([pendingBlob], { type: att.mime || pendingBlob.type || 'application/octet-stream' });
          }
          if (!blob) {
            const donorId = existingHashes.get(plainSha);
            if (donorId) { try { blob = await readBlob(donorId, profileId); } catch { blob = null; } }
          }
          if (!blob && att.e2eeBlob?.cipherSha256) {
            updateTask('正在下载并解密远端附件 · ' + att.name, 22);
            const encBlob = await transport().getBlob(base, token, String(att.e2eeBlob.cipherSha256).toLowerCase(), 'application/octet-stream', { signal });
            blob = await cryptoApi.decryptBlob(encBlob, passphrase, att.mime || 'application/octet-stream');
            if ((await fileDigest(blob)) !== plainSha) throw new Error('解密后附件 SHA-256 校验不一致：' + att.name);
          } else if (!blob) {
            updateTask('正在拉取远端附件 · ' + att.name, 22);
            const raw = await transport().getBlob(base, token, plainSha, att.mime || 'application/octet-stream', { signal });
            if ((await fileDigest(raw)) !== plainSha) throw new Error('远端附件 SHA-256 校验失败：' + att.name);
            blob = new Blob([raw], { type: att.mime || 'application/octet-stream' });
          }
          pendingBlobsBySha.set(plainSha, blob);
          writes.push({ key: fileKey(profileId, att.id), blob });
          existingHashes.set(plainSha, att.id);
        }
        const cleanRec = structuredClone(remoteRec);
        for (const att of cleanRec.attachments || []) delete att.e2eeBlob;
        if (validate(cleanRec)) {
          localById.set(cleanRec.id, cleanRec);
          pushedDigests[cleanRec.id] = recordDigest(remoteRec);
          digestsTouched = true;
          pulledCount++;
        }
      }

      let deletedCount = 0;
      for (const tomb of remoteTombstones) {
        const cur = localById.get(tomb?.id);
        if (cur && String(tomb.deletedAt || '') > String(cur.updatedAt || '')) { localById.delete(tomb.id); deletedCount++; }
      }

      if (pulledCount > 0 || deletedCount > 0 || writes.length > 0 || readingChanged || profileMetaChanged || usageChanged || achChanged || topicsChanged || foldersChanged) {
        target.records = [...localById.values()];
        await commitState(next, writes, [], [], { expectedProfileId: profileId });
        if (profileMetaChanged && typeof updateIdentity === 'function') updateIdentity();
        render();
        window.DoNoteScholar?.syncProfileDock?.();
      }

      const repushBundles = [];
      for (const rawAnn of incomingAnnRaw) {
        if (!rawAnn?.fileId || !cryptoApi?.mergeAnnotationBundle) continue;
        const remotePlain = rawAnn.e2ee
          ? await cryptoApi.openJson(rawAnn.e2ee, passphrase, 'ann:' + rawAnn.fileId)
          : { marks: rawAnn.marks || [], tombstones: rawAnn.tombstones || [] };
        const localMarks = await readWorkspaceAnnotationMarks(profileId, rawAnn.fileId);
        const localTombs = cryptoApi.readMarkTombstones(profileId, rawAnn.fileId);
        const merged = cryptoApi.mergeAnnotationBundle({ marks: localMarks, tombstones: localTombs }, { marks: remotePlain.marks || [], tombstones: remotePlain.tombstones || [] });
        cryptoApi.writeMarkTombstones(profileId, rawAnn.fileId, merged.tombstones);
        if (merged.localChanged && typeof putWorkspaceForFile === 'function' && typeof annotationKey === 'function') {
          const validated = checkedAnnotations(merged.marks);
          if (await putWorkspaceForFile(profileId, rawAnn.fileId, annotationKey(profileId, rawAnn.fileId), validated)) {
            mergedAnnotationsCount++;
            if (typeof readingSession !== 'undefined' && readingSession?.file?.id === rawAnn.fileId && readingSession.profileId === profileId) {
              readingSession.annotations = structuredClone(validated);
              if (typeof renderPdfSidebar === 'function') renderPdfSidebar(readingSession);
              if (typeof renderPdfMarks === 'function' && readingSession.pageBox) renderPdfMarks(readingSession);
            }
          }
        }
        if (useE2ee && merged.remoteNeedsUpdate) {
          repushBundles.push({ fileId: rawAnn.fileId, updatedAt: new Date().toISOString(), rev: Number(rawAnn.syncMeta?.rev || 1) + 1, marks: merged.marks, tombstones: merged.tombstones });
        }
      }

      const mdCore = window.DoNoteMdAnnotationsCore;
      const repushMdBundles = [];
      for (const rawMd of incomingMdAnnRaw) {
        if (!rawMd?.fileId || !cryptoApi?.mergeAnnotationBundle || !mdCore?.mdMarksKey || !mdCore?.checkedMdAnnotations) continue;
        const remotePlain = rawMd.e2ee
          ? await cryptoApi.openJson(rawMd.e2ee, passphrase, 'mdann:' + rawMd.fileId)
          : { marks: rawMd.marks || [], tombstones: rawMd.tombstones || [] };
        const localMarks = await readWorkspaceMdMarks(profileId, rawMd.fileId);
        const localTombs = cryptoApi.readMarkTombstones(profileId, 'md:' + rawMd.fileId);
        const merged = cryptoApi.mergeAnnotationBundle({ marks: localMarks, tombstones: localTombs }, { marks: remotePlain.marks || [], tombstones: remotePlain.tombstones || [] });
        cryptoApi.writeMarkTombstones(profileId, 'md:' + rawMd.fileId, merged.tombstones);
        if (merged.localChanged && typeof putWorkspaceForFile === 'function') {
          const validated = mdCore.checkedMdAnnotations(merged.marks);
          if (await putWorkspaceForFile(profileId, rawMd.fileId, mdCore.mdMarksKey(profileId, rawMd.fileId), validated)) mergedMdCount++;
        }
        if (useE2ee && merged.remoteNeedsUpdate) {
          repushMdBundles.push({ fileId: rawMd.fileId, updatedAt: new Date().toISOString(), rev: Number(rawMd.syncMeta?.rev || 1) + 1, marks: merged.marks, tombstones: merged.tombstones });
        }
      }

      if (appState.activeId !== profileId) throw new Error('工作台已切换，同步进度未确认，下次将从原游标重试。');
      let latestMetaSeq = Number(delta.metaSeq || localMetaSeq || 0);
      const mergedMetaSnap = proto?.buildMetaSnapshot
        ? proto.buildMetaSnapshot(target, { policy, deviceId: getDeviceId(), usageApi: window.DoNoteUsage, achApi: window.DoNoteAchievements })
        : metaSnapBefore;
      const needFollowUpMetaPush = (sinceSeq === 0 || delta.metaAccepted === false) && (
        !openedRemoteMeta
        || (proto?.hasLocalOnlyMetaForInitialMerge ? proto.hasLocalOnlyMetaForInitialMerge(metaSnapBefore, openedRemoteMeta) : false)
      );
      if (needFollowUpMetaPush) {
        const metaBody = useE2ee
          ? { metaEnvelope: { updatedAt: new Date().toISOString(), baseMetaSeq: latestMetaSeq, e2ee: await cryptoApi.sealJson(mergedMetaSnap.payload, passphrase, 'meta:' + remoteProfileId) } }
          : { categories: target.categories, topics: target.topics || [], folders: target.folders || [], reading: mergedMetaSnap.reading, profile: mergedMetaSnap.profileOut, ...(mergedMetaSnap.usageOut ? { usage: mergedMetaSnap.usageOut } : {}), achievements: mergedMetaSnap.achOut };
        const metaRes = await transport().withRetry(() => syncFetchJson(base, token, '/api/sync/v1/delta', {
          method: 'POST', signal,
          body: { profileId: remoteProfileId, deviceId: getDeviceId(), deviceName: getDeviceName(), sinceSeq: finalCursor, ...metaBody, records: [], annotations: [], mdAnnotations: [], tombstones: [] }
        }), { retries: 2, signal });
        if (metaRes?.metaSeq !== undefined) latestMetaSeq = Number(metaRes.metaSeq || latestMetaSeq);
        const hasConcurrentMeta = (metaRes?.records?.length || metaRes?.annotations?.length || metaRes?.mdAnnotations?.length || metaRes?.tombstones?.length);
        if (!hasConcurrentMeta && appState.activeId === profileId) finalCursor = metaRes?.cursor || finalCursor;
      }
      pushedDigests.__meta = mergedMetaSnap.sig;
      if (proto?.writeMetaSeq) proto.writeMetaSeq(profileId, latestMetaSeq);
      writePushedDigests(profileId, pushedDigests);
      writeSyncCursor(profileId, finalCursor);

      if (repushBundles.length || repushMdBundles.length) {
        const repushOut = proto?.executeDeltaWithConflictRetry
          ? await proto.executeDeltaWithConflictRetry({
              sendDelta: (a, m) => syncFetchJson(base, token, '/api/sync/v1/delta', {
                method: 'POST', signal, body: { profileId: remoteProfileId, deviceId: getDeviceId(), deviceName: getDeviceName(), sinceSeq: finalCursor, records: [], annotations: a, mdAnnotations: m, tombstones: [] }
              }),
              pullDelta: pullOnlyDelta, sinceSeq: finalCursor, localAnnBundles: repushBundles, localMdBundles: repushMdBundles,
              seqMap: annSeqMap, useBaseSeq, useE2ee, passphrase, cryptoApi, deviceId: getDeviceId()
            })
          : null;
        const repushRes = repushOut?.delta;
        if (repushOut?.mergedFromConflict) {
          for (const b of repushOut.annBundles || []) {
            cryptoApi.writeMarkTombstones(profileId, b.fileId, b.tombstones || []);
            if (typeof putWorkspaceForFile === 'function' && typeof annotationKey === 'function') await putWorkspaceForFile(profileId, b.fileId, annotationKey(profileId, b.fileId), checkedAnnotations(b.marks || []));
          }
          for (const b of repushOut.mdBundles || []) {
            cryptoApi.writeMarkTombstones(profileId, 'md:' + b.fileId, b.tombstones || []);
            if (typeof putWorkspaceForFile === 'function' && mdCore?.mdMarksKey && mdCore?.checkedMdAnnotations) await putWorkspaceForFile(profileId, b.fileId, mdCore.mdMarksKey(profileId, b.fileId), mdCore.checkedMdAnnotations(b.marks || []));
          }
        }
        if (repushRes) {
          if (proto?.writeAnnotationSeqMap) proto.writeAnnotationSeqMap(profileId, annSeqMap);
          const hasConcurrent = (repushRes.records?.length || repushRes.annotations?.length || repushRes.mdAnnotations?.length || repushRes.tombstones?.length);
          if (!hasConcurrent && appState.activeId === profileId) {
            finalCursor = repushRes.cursor || finalCursor;
            writeSyncCursor(profileId, finalCursor);
          }
        }
      }

      // Phase 2: Rebuild upload queue from post-merge effective records, then stream chunked upload with concurrent-safe checkpoint
      const activePreparedRecords = proto?.rebuildPreparedRecords
        ? proto.rebuildPreparedRecords(target.records, { useE2ee, deviceId: getDeviceId(), scopeKey, transport: transport(), remoteCipherByAtt })
        : preparedRecords;
      const blobRes = await transport().uploadMissingBlobs({
        base, token, profileId: remoteProfileId, localProfileId: profileId, preparedRecords: activePreparedRecords, passphrase, policy, signal, readBlob, cryptoApi,
        onProgress: (detail, pct) => updateTask(detail, pct),
        onBatchCheckpoint: async (ids, uploadedByPlain) => {
          if (appState.activeId !== profileId || !proto?.mergeAndCommitCheckpointBatch) return;
          const cpOut = await proto.mergeAndCommitCheckpointBatch({
            ids, uploadedByPlain, getCursor: () => finalCursor, pullOnlyDelta,
            pushRecordsDelta: (sealed, reqSince) => transport().withRetry(() => syncFetchJson(base, token, '/api/sync/v1/delta', {
              method: 'POST', signal, body: { profileId: remoteProfileId, deviceId: getDeviceId(), deviceName: getDeviceName(), sinceSeq: reqSince, records: sealed, annotations: [], tombstones: [] }
            }), { retries: 2, signal }),
            getLocalRecord: rid => activeProfile()?.records?.find(r => r.id === rid) || null,
            applyRemoteUpdates: async ({ updates, deleteIds }) => {
              if (appState.activeId !== profileId) return;
              const nextCp = structuredClone(appState);
              const profCp = nextCp.profiles.find(entry => entry.id === profileId);
              if (!profCp) return;
              const mapCp = new Map(profCp.records.map(r => [r.id, r]));
              for (const u of updates || []) if (validate(u)) mapCp.set(u.id, u);
              for (const delId of deleteIds || []) mapCp.delete(delId);
              profCp.records = [...mapCp.values()];
              await commitState(nextCp, [], [], [], { expectedProfileId: profileId });
              render();
            },
            remoteMetaById, useE2ee, passphrase, cryptoApi, scopeKey, transport: transport(),
            deviceId: getDeviceId(), isProfileActive: () => appState.activeId === profileId, recordDigest, pushedDigests
          });
          if (appState.activeId !== profileId) return;
          writePushedDigests(profileId, pushedDigests);
          if (!cpOut.hasConcurrent && cpOut.cursor > finalCursor) {
            finalCursor = cpOut.cursor;
            writeSyncCursor(profileId, finalCursor);
          }
        }
      });

      const limitNote = blobRes.stoppedByStorageLimit ? ` · 已暂停续传（${blobRes.storageLimitMessage || '配额或磁盘空间不足'}）` : '';
      const failPart = blobRes.failed.length ? `，${blobRes.failed.length} 个附件待重试` : '';
      const uploadPart = blobRes.uploadedCount ? `，新传附件 ${blobRes.uploadedCount} 个` : '';
      const skipPart = blobRes.skippedCount ? `，秒过 ${blobRes.skippedCount} 个` : '';
      const summary = `同步完成 · 游标 #${finalCursor}${uploadPart}${skipPart}，拉取 ${pulledCount} 条`
        + (mergedAnnotationsCount ? `，PDF 批注 ${mergedAnnotationsCount} 份` : '')
        + (mergedMdCount ? `，MD 高亮 ${mergedMdCount} 份` : '')
        + failPart + (useE2ee ? '（E2EE）' : '') + limitNote;
      try { localStorage.setItem(LAST_SYNC_KEY, summary + ' · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false })); } catch {}
      transport()?.appendActivity?.({ tone: blobRes.stoppedByStorageLimit ? 'error' : (blobRes.failed.length ? 'warn' : 'ok'), title: blobRes.stoppedByStorageLimit ? '云端空间不足，已暂停重试' : (blobRes.failed.length ? '同步完成（部分附件跳过）' : (useE2ee ? '双向加密同步成功' : '双向增量同步成功')), detail: summary });
      void probeNode(base, token).catch(() => {});
      emitSyncStatus(blobRes.stoppedByStorageLimit ? 'error' : 'synced', summary, 100);
      window.DoNoteSync.refreshSettingsCard?.();
      updateTask(summary, 100, blobRes.stoppedByStorageLimit ? 'error' : 'done');
      if (blobRes.stoppedByStorageLimit) autoSyncPendingProfileId = '';
      return { cursor: finalCursor, pulledCount, deletedCount, uploadedCount: blobRes.uploadedCount, skippedCount: blobRes.skippedCount, failedCount: blobRes.failed.length, stoppedByStorageLimit: Boolean(blobRes.stoppedByStorageLimit), mergedAnnotationsCount, mergedMdCount, readingChanged, e2ee: useE2ee, serverRecords: delta.totalRecords || target.records.length };
    } catch (error) {
      if (transport()?.isAbortError?.(error)) {
        const pausedMsg = '同步已暂停（已上传分片与笔记进度已自动保存，下次一键续传）';
        transport()?.appendActivity?.({ tone: 'warn', title: '同步已暂停', detail: pausedMsg });
        emitSyncStatus('idle', pausedMsg, null);
        updateTask(pausedMsg, null, 'done');
        window.DoNoteSync.refreshSettingsCard?.();
        return { paused: true };
      }
      transport()?.appendActivity?.({ tone: 'error', title: '同步失败', detail: error.message || '网络或令牌异常' });
      emitSyncStatus('error', error.message || '同步失败', null);
      updateTask(error.message || '同步失败', null, 'error');
      if (error?.code === 'DEVICE_REVOKED') auth()?.handleRemoteDeviceRevoked?.(error.message);
      throw error;
    } finally {
      syncing = false;
      activeAbortController = null;
      const pendingPid = autoSyncPendingProfileId;
      autoSyncPendingProfileId = '';
      if (pendingPid && pendingPid === appState?.activeId && isAutoSyncEnabled() && isConfigured()) {
        scheduleAutoSync(1500);
      }
    }
  }

  window.DoNoteSync = {
    deviceId: getDeviceId, deviceName: getDeviceName, setDeviceName, readSyncCursor,
    isSyncing: () => syncing, isConfigured, getConfig: getSavedConfig, saveConfig, hydrateHostConfig,
    loginWithAccount, logoutAccount, probeServerHealth, refreshAccountSession,
    getSyncPolicy: () => transport()?.getSyncPolicy?.() || {},
    setSyncPolicy: patch => {
      const next = transport()?.setSyncPolicy?.(patch) || {};
      if (transport()?.hasDesktopHost?.()) saveConfig({ policy: next });
      else window.DoNoteSync?.refreshSettingsCard?.();
      return next;
    },
    getActivityLog: () => transport()?.getActivityLog?.() || [],
    clearActivityLog: () => { const res = transport()?.clearActivityLog?.() || []; window.DoNoteSync?.refreshSettingsCard?.(); return res; },
    getLastServerStatus: () => lastServerStatus, isAutoSyncEnabled, setAutoSyncEnabled, scheduleAutoSync,
    getLastStatus: () => lastSyncState, resolveEffectiveConnection, stampRecordMutation, recordTombstone,
    getReadinessSummary, readTombstones, collectAnnotationBundles: collectLocalAnnotationBundles,
    collectMdAnnotationBundles: collectLocalMdAnnotationBundles, ensureAttachmentHashes, probeNode, revokeDevices, syncNow, cancelSync, runOrphanGc
  };
})();
