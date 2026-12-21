/**
 * [INPUT]: 接收经过管理令牌鉴权的 HTTP 请求、持久化状态目录与原子事务函数。
 * [OUTPUT]: 提供 handleSyncV1，实现 /status、/events(SSE 实时推送)、/blobs/check、/blobs/:sha256、安全范围 /blobs/gc 与 /delta（含 PDF/PPT 批注合并、E2EE 密文信封、metaEnvelope baseMetaSeq 与首拉防盲覆保护）。
 * [POS]: 多端在线工作台服务端同步层，支持零信任端到端加密信封存储、批注级细粒度合并与密文冲突留存、条件写入与变更广播。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT_BLOB_QUOTA,
  cleanupStaleStorage,
  computeStorageBreakdown,
  handleBlobRoutes,
  resolveBlobOwnerKey
} from './sync-blobs.mjs';

// New clients may supply baseSeq (last known bundle sequence). Legacy clients
// still get the v1 response. Preserve the losing encrypted branch when racing.
function guardAnnotation({ ann, current, seq, sinceSeq, deviceId, profileId, kind, retain, fail }) {
  if (ann.baseSeq !== undefined && ann.baseSeq !== seq) throw fail('批注版本已更新，请先拉取并合并后重试。', 409);
  if (!current?.e2ee) return;
  if (!validE2eeEnvelope(ann.e2ee)) throw fail('不能用明文覆盖加密批注。', 409);
  if (JSON.stringify(ann.e2ee) === JSON.stringify(current.e2ee)) return;
  if (seq > sinceSeq || !isNewerRevision(ann,current)) {
    const losing = isNewerRevision(ann,current) ? current : ann;
    retain?.({ profileId, kind, fileId:ann.fileId, seq, deviceId, e2ee:losing.e2ee, updatedAt:losing.updatedAt });
  }
}

const PROTOCOL_VERSION = 'donote-sync-v1';

export async function createSyncStore(rootDir) {
  const syncDir = path.join(rootDir, 'sync-v1');
  const blobsDir = path.join(syncDir, 'blobs');
  await fs.mkdir(blobsDir, { recursive: true, mode: 0o700 });
  await cleanupStaleStorage(syncDir, blobsDir);
  return {
    syncDir,
    blobsDir,
    subscribers: new Map(), // profileId -> Set<res>
    cleanupStale: () => cleanupStaleStorage(syncDir, blobsDir, false)
  };
}

function broadcastSyncEvent(syncStore, profileId, payload) {
  const subs = syncStore.subscribers?.get(profileId);
  if (!subs?.size) return;
  const frame = `event: sync-change\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of [...subs]) {
    try {
      client.write(frame);
    } catch {
      subs.delete(client);
    }
  }
}

function isNewerRevision(incoming, existing) {
  if (!existing) return true;
  const inTime = String(incoming.updatedAt || '');
  const exTime = String(existing.updatedAt || '');
  if (inTime !== exTime) return inTime > exTime;
  const inRev = Number(incoming.syncMeta?.rev || 0);
  const exRev = Number(existing.syncMeta?.rev || 0);
  if (inRev !== exRev) return inRev > exRev;
  return String(incoming.syncMeta?.deviceId || '') >= String(existing.syncMeta?.deviceId || '');
}

function validE2eeEnvelope(env) {
  return !!env && typeof env === 'object' && env.v === 1
    && typeof env.salt === 'string' && env.salt.length <= 128
    && typeof env.iv === 'string' && env.iv.length <= 128
    && typeof env.ct === 'string' && env.ct.length > 0 && env.ct.length <= 24 * 1024 * 1024;
}

function markTime(m) {
  return String(m?.updatedAt || m?.createdAt || '');
}

function mergeServerPlainAnnotations(existing = {}, incoming = {}) {
  const tombMap = new Map();
  for (const t of [...(existing.tombstones || []), ...(incoming.tombstones || [])]) {
    if (!t || typeof t.id !== 'string' || !t.deletedAt) continue;
    const prev = tombMap.get(t.id);
    if (!prev || String(t.deletedAt) > String(prev.deletedAt)) {
      tombMap.set(t.id, { id: t.id, deletedAt: String(t.deletedAt) });
    }
  }
  const markMap = new Map();
  for (const m of existing.marks || []) {
    if (m?.id) markMap.set(m.id, m);
  }
  for (const m of incoming.marks || []) {
    if (!m?.id) continue;
    const cur = markMap.get(m.id);
    if (!cur || markTime(m) >= markTime(cur)) markMap.set(m.id, m);
  }
  const marks = [];
  for (const m of markMap.values()) {
    const tomb = tombMap.get(m.id);
    if (tomb && String(tomb.deletedAt) >= markTime(m)) continue;
    if (tomb && markTime(m) > String(tomb.deletedAt)) tombMap.delete(m.id);
    marks.push(m);
  }
  marks.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
  const tombstones = [...tombMap.values()].slice(-1000);
  const changed = JSON.stringify(marks) !== JSON.stringify(existing.marks || [])
    || JSON.stringify(tombstones) !== JSON.stringify(existing.tombstones || []);
  return { marks, tombstones, changed };
}

export async function handleSyncV1({ req, res, url, route, who, owner, fail, identifier, bounded, jsonBody, transact, getState, log, syncStore, reply }) {
  if (!route.startsWith('/api/sync/v1/')) return false;
  if (who.accountId) {
    if (!identifier(who.accountId)) throw fail('账号无效。', 401);
  } else {
    owner(who);
  }

  function accountProfile(requested) {
    if (!who.accountId) return requested || 'default';
    if (requested && requested !== who.accountId) throw fail('不能访问其他账号的同步空间。', 403);
    return who.accountId;
  }

  const ownerKey = resolveBlobOwnerKey(who);
  const maxAccountQuota = Number(process.env.DONOTE_SYNC_ACCOUNT_QUOTA_BYTES) > 0
    ? Number(process.env.DONOTE_SYNC_ACCOUNT_QUOTA_BYTES)
    : DEFAULT_ACCOUNT_BLOB_QUOTA;

  function callerDeviceId(fallback = '') {
    const hdr = String(req.headers?.['x-donote-device-id'] || url.searchParams.get('deviceId') || fallback || '').trim();
    return (hdr && bounded(hdr, 80, true)) ? hdr : '';
  }

  function rejectIfRevoked(state, profileId, devId) {
    if (!devId) return false;
    const revokedAt = state.syncSpaces?.[profileId]?.revokedDevices?.[devId];
    if (!revokedAt) return false;
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: false,
      code: 'DEVICE_REVOKED',
      revokedAt,
      error: '当前设备已被其他终端移除登录，请重新登录。'
    }));
    return true;
  }

  if (route === '/api/sync/v1/status' && req.method === 'GET') {
    const profileId = accountProfile(url.searchParams.get('profileId'));
    const state = getState();
    if (rejectIfRevoked(state, profileId, callerDeviceId())) return true;
    const space = state.syncSpaces?.[profileId];
    const storage = computeStorageBreakdown(state.syncBlobs, ownerKey, maxAccountQuota);
    reply({
      ok: true,
      protocol: PROTOCOL_VERSION,
      capabilities: ['delta-v1', 'crdt-annotations', 'md-annotations-v1', 'reading-v1', 'sse-events', 'e2ee-v1', 'chunked-uploads-v1', 'blob-gc-v1', 'blob-gc-scoped-v2', 'sharded-cas-v1', 'device-revoke-v1', 'annotation-base-seq-v1', 'meta-base-seq-v1'],
      profileId,
      cursor: space?.cursor || 0,
      recordCount: Object.keys(space?.records || {}).length,
      totalRecords: Object.keys(space?.records || {}).length,
      annotationBundleCount: Object.keys(space?.annotations || {}).length,
      mdAnnotationBundleCount: Object.keys(space?.mdAnnotations || {}).length,
      tombstoneCount: Object.keys(space?.tombstones || {}).length,
      blobCount: storage.blobCount,
      storage,
      e2eeActive: !!space?.e2eeActive,
      realtimeSubscribers: syncStore.subscribers?.get(profileId)?.size || 0,
      devices: Object.values(space?.devices || {}),
      ...(!who.accountId ? {
        availableProfiles: Object.entries(state.syncSpaces || {}).map(([id, sp]) => ({
          profileId: id,
          recordCount: Object.keys(sp?.records || {}).length,
          cursor: sp?.cursor || 0,
          e2eeActive: !!sp?.e2eeActive
        }))
      } : {})
    });
    return true;
  }

  if (route === '/api/sync/v1/events' && req.method === 'GET') {
    const profileId = accountProfile(url.searchParams.get('profileId'));
    if (!identifier(profileId)) throw fail('无效的工作台 profileId。');
    if (rejectIfRevoked(getState(), profileId, callerDeviceId())) return true;
    const cursor = getState().syncSpaces?.[profileId]?.cursor || 0;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(`event: ready\ndata: ${JSON.stringify({ profileId, cursor, protocol: PROTOCOL_VERSION })}\n\n`);

    let set = syncStore.subscribers.get(profileId);
    if (!set) {
      set = new Set();
      syncStore.subscribers.set(profileId, set);
    }
    set.add(res);

    const heartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch {}
    }, 18000);
    heartbeat.unref?.();

    const cleanup = () => {
      clearInterval(heartbeat);
      set.delete(res);
      if (!set.size) syncStore.subscribers.delete(profileId);
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
    return true;
  }

  if (await handleBlobRoutes({ req, res, route, who, ownerKey, maxAccountQuota, fail, bounded, jsonBody, transact, getState, log, syncStore, reply })) {
    return true;
  }

  if (route === '/api/sync/v1/delta' && req.method === 'POST') {
    const input = await jsonBody(req, 48 * 1024 * 1024);
    if (!identifier(input.profileId)) throw fail('无效的工作台 profileId。');
    input.profileId = accountProfile(input.profileId);
    const sinceSeq = Math.max(0, Number(input.sinceSeq || 0) || 0);
    const deviceId = bounded(input.deviceId, 64) ? input.deviceId : 'dev-unknown';
    const deviceName = bounded(input.deviceName, 60) ? input.deviceName : '工作台节点';
    const incomingRecords = Array.isArray(input.records) ? input.records : [];
    const incomingTombstones = Array.isArray(input.tombstones) ? input.tombstones : [];
    const incomingAnnotations = Array.isArray(input.annotations) ? input.annotations : [];
    const incomingMdAnnotations = Array.isArray(input.mdAnnotations) ? input.mdAnnotations : [];
    if (incomingRecords.length > 50000 || incomingAnnotations.length > 20000 || incomingMdAnnotations.length > 20000) {
      throw fail('单次同步条目数量超出上限。');
    }
    if (who.accountId) {
      if (incomingRecords.some(rec => !validE2eeEnvelope(rec?.e2ee))) throw fail('账号中转只接受密文记录。');
      if (incomingAnnotations.some(ann => !validE2eeEnvelope(ann?.e2ee))) throw fail('账号中转只接受密文批注。');
      if (incomingMdAnnotations.some(ann => !validE2eeEnvelope(ann?.e2ee))) throw fail('账号中转只接受密文 Markdown 批注。');
      if (input.topics || input.folders || input.categories || input.reading || input.profile || input.usage || input.achievements) throw fail('账号中转不接受明文目录。');
    }

    const hasInboundMutations = incomingRecords.length > 0
      || incomingTombstones.length > 0
      || incomingAnnotations.length > 0
      || incomingMdAnnotations.length > 0
      || !!(input.metaEnvelope && validE2eeEnvelope(input.metaEnvelope.e2ee))
      || Array.isArray(input.topics)
      || Array.isArray(input.folders)
      || !!(input.reading && typeof input.reading === 'object' && Object.keys(input.reading).length > 0)
      || !!(input.profile && typeof input.profile === 'object')
      || !!(input.usage && typeof input.usage === 'object')
      || !!(input.achievements && typeof input.achievements === 'object');

    const existingSpace = getState().syncSpaces?.[input.profileId];
    if (rejectIfRevoked(getState(), input.profileId, callerDeviceId(deviceId))) return true;
    const prevDev = existingSpace?.devices?.[deviceId];
    const devSeenMs = Date.parse(prevDev?.lastSeenAt || '') || 0;
    const deviceStale = !prevDev || prevDev.deviceName !== deviceName || (Date.now() - devSeenMs > 10 * 60 * 1000);

    if (!hasInboundMutations && existingSpace && !deviceStale) {
      const deltaRecords = Object.values(existingSpace.records || {}).filter(r => (existingSpace.recordSeq?.[r.id] || 0) > sinceSeq);
      const deltaAnnotations = Object.values(existingSpace.annotations || {}).filter(a => (existingSpace.annotationSeq?.[a.fileId] || 0) > sinceSeq).map(a => ({ ...a, serverSeq: existingSpace.annotationSeq[a.fileId] }));
      const deltaMdAnnotations = Object.values(existingSpace.mdAnnotations || {}).filter(a => (existingSpace.mdAnnotationSeq?.[a.fileId] || 0) > sinceSeq).map(a => ({ ...a, serverSeq: existingSpace.mdAnnotationSeq[a.fileId] }));
      const deltaTombstones = Object.values(existingSpace.tombstones || {}).filter(t => (t.seq || 0) > sinceSeq);
      reply({
        protocol: PROTOCOL_VERSION,
        cursor: existingSpace.cursor || 0,
        accepted: 0,
        acceptedAnnotations: 0,
        acceptedMdAnnotations: 0,
        e2eeActive: !!existingSpace.e2eeActive,
        totalRecords: Object.keys(existingSpace.records || {}).length,
        topics: existingSpace.topics || [],
        folders: existingSpace.folders || [],
        reading: existingSpace.reading || {},
        profile: existingSpace.profile || null,
        usage: existingSpace.usage || null,
        achievements: existingSpace.achievements || null,
        metaEnvelope: (existingSpace.metaSeq || 0) > sinceSeq ? existingSpace.metaEnvelope : null,
        metaSeq: existingSpace.metaSeq || 0,
        metaAccepted: true,
        records: deltaRecords,
        annotations: deltaAnnotations,
        mdAnnotations: deltaMdAnnotations,
        tombstones: deltaTombstones
      });
      return true;
    }

    let changedCursor = 0;
    const result = await transact((s, retain) => {
      s.syncSpaces ??= {};
      const space = (s.syncSpaces[input.profileId] ??= {
        profileId: input.profileId,
        cursor: 0,
        topics: [],
        folders: [],
        reading: {},
        metaEnvelope: null,
        metaSeq: 0,
        e2eeActive: false,
        records: {},
        recordSeq: {},
        annotations: {},
        annotationSeq: {},
        mdAnnotations: {},
        mdAnnotationSeq: {},
        tombstones: {},
        devices: {}
      });
      space.annotations ??= {};
      space.annotationSeq ??= {};
      space.mdAnnotations ??= {};
      space.mdAnnotationSeq ??= {};
      space.reading ??= {};

      const cursorBefore = space.cursor;
      let metaChanged = false;
      space.devices[deviceId] = {
        deviceId,
        deviceName,
        lastSeenAt: new Date().toISOString()
      };

      let metaAccepted = true;
      if (input.metaEnvelope && validE2eeEnvelope(input.metaEnvelope.e2ee)) {
        const prevMetaTime = String(space.metaEnvelope?.updatedAt || '');
        const nextMetaTime = String(input.metaEnvelope.updatedAt || new Date().toISOString());
        const hasBaseMetaSeq = Number.isInteger(input.metaEnvelope.baseMetaSeq) && input.metaEnvelope.baseMetaSeq >= 0;
        const curMetaSeq = space.metaSeq || 0;
        const canAcceptMeta = !space.metaEnvelope
          ? (!hasBaseMetaSeq || input.metaEnvelope.baseMetaSeq === curMetaSeq)
          : (hasBaseMetaSeq
              ? input.metaEnvelope.baseMetaSeq === curMetaSeq
              : (sinceSeq > 0 && nextMetaTime >= prevMetaTime));
        if (!canAcceptMeta) {
          metaAccepted = false;
        } else if (!space.metaEnvelope || JSON.stringify(input.metaEnvelope.e2ee) !== JSON.stringify(space.metaEnvelope.e2ee)) {
          space.metaEnvelope = { updatedAt: nextMetaTime, e2ee: input.metaEnvelope.e2ee };
          space.e2eeActive = true;
          space.topics = [];
          space.folders = [];
          metaChanged = true;
        }
      } else {
        if (Array.isArray(input.topics)) {
          const mergedTopics = [...new Set([...(space.topics || []), ...input.topics.filter(t => bounded(t, 60, true))])].slice(0, 100);
          if (JSON.stringify(mergedTopics) !== JSON.stringify(space.topics || [])) {
            space.topics = mergedTopics;
            metaChanged = true;
          }
        }
        if (Array.isArray(input.folders)) {
          const byId = new Map((space.folders || []).map(f => [f.id, f]));
          for (const f of input.folders) {
            if (f && identifier(f.id) && bounded(f.name, 60, true)) byId.set(f.id, f);
          }
          const nextFolders = [...byId.values()].slice(0, 300);
          if (JSON.stringify(nextFolders) !== JSON.stringify(space.folders || [])) {
            space.folders = nextFolders;
            metaChanged = true;
          }
        }
        if (input.reading && typeof input.reading === 'object' && !Array.isArray(input.reading)) {
          for (const [fileId, entry] of Object.entries(input.reading)) {
            if (!identifier(fileId) || !entry || typeof entry !== 'object') continue;
            const prev = space.reading[fileId];
            const inTime = String(entry.lastOpened || entry.updatedAt || '');
            const prevTime = String(prev?.lastOpened || prev?.updatedAt || '');
            if (!prev || (inTime && inTime > prevTime)) {
              space.reading[fileId] = entry;
              metaChanged = true;
            }
          }
        }
        if (input.profile && typeof input.profile === 'object' && !Array.isArray(input.profile)) {
          const prevTime = String(space.profile?.updatedAt || '');
          const inTime = String(input.profile.updatedAt || '');
          if (!space.profile || (inTime >= prevTime && JSON.stringify(input.profile) !== JSON.stringify(space.profile))) {
            space.profile = {
              name: bounded(input.profile.name, 80) ? input.profile.name : (space.profile?.name || ''),
              role: bounded(input.profile.role, 80) ? input.profile.role : (space.profile?.role || ''),
              updatedAt: inTime || new Date().toISOString()
            };
            metaChanged = true;
          }
        }
        if (input.usage && typeof input.usage === 'object' && !Array.isArray(input.usage)) {
          const curDays = { ...(space.usage?.days || {}) };
          for (const [d, mins] of Object.entries(input.usage.days || {})) {
            if (/^\d{4}-\d{2}-\d{2}$/.test(d)) curDays[d] = Math.max(Number(curDays[d]) || 0, Math.max(0, Math.floor(Number(mins) || 0)));
          }
          const curByDev = { ...(space.usage?.byDevice || {}) };
          for (const [devKey, devVal] of Object.entries(input.usage.byDevice || {})) {
            if (!bounded(devKey, 80, true) || !devVal || typeof devVal !== 'object') continue;
            const prevDev = curByDev[devKey] || { focusMinutes: 0, days: {} };
            const devDays = { ...(prevDev.days || {}) };
            for (const [d, mins] of Object.entries(devVal.days || {})) {
              if (/^\d{4}-\d{2}-\d{2}$/.test(d)) devDays[d] = Math.max(Number(devDays[d]) || 0, Math.max(0, Math.floor(Number(mins) || 0)));
            }
            curByDev[devKey] = {
              focusMinutes: Math.max(Number(prevDev.focusMinutes) || 0, Math.max(0, Math.floor(Number(devVal.focusMinutes) || 0))),
              days: devDays
            };
          }
          const devSum = Object.values(curByDev).reduce((acc, v) => acc + (Number(v?.focusMinutes) || 0), 0);
          const nextUsage = {
            days: curDays,
            focusMinutes: Math.max(Number(space.usage?.focusMinutes) || 0, Math.max(0, Math.floor(Number(input.usage.focusMinutes) || 0)), devSum),
            byDevice: curByDev,
            updatedAt: String(input.usage.updatedAt || new Date().toISOString())
          };
          if (JSON.stringify(nextUsage) !== JSON.stringify(space.usage || null)) {
            space.usage = nextUsage;
            metaChanged = true;
          }
        }
        if (input.achievements && typeof input.achievements === 'object' && !Array.isArray(input.achievements)) {
          const unlocked = { ...(space.achievements?.unlocked || {}) };
          for (const [kind, stamp] of Object.entries(input.achievements.unlocked || {})) {
            if (!bounded(kind, 64, true)) continue;
            const s = typeof stamp === 'string' && stamp ? stamp : new Date().toISOString();
            if (!unlocked[kind] || s < unlocked[kind]) unlocked[kind] = s;
          }
          const nextAch = { unlocked, updatedAt: String(input.achievements.updatedAt || new Date().toISOString()) };
          if (JSON.stringify(nextAch) !== JSON.stringify(space.achievements || null)) {
            space.achievements = nextAch;
            metaChanged = true;
          }
        }
      }

      const markDetachedPlainBlobs = (prevRec, nextRec, stamp) => {
        if (!prevRec || prevRec.e2ee || !Array.isArray(prevRec.attachments) || !s.syncBlobs) return;
        const kept = new Set();
        if (nextRec && !nextRec.e2ee && Array.isArray(nextRec.attachments)) {
          for (const a of nextRec.attachments) {
            if (a?.sha256) kept.add(String(a.sha256).toLowerCase());
            if (a?.e2eeBlob?.cipherSha256) kept.add(String(a.e2eeBlob.cipherSha256).toLowerCase());
          }
        }
        for (const a of prevRec.attachments) {
          for (const h of [a?.sha256, a?.e2eeBlob?.cipherSha256]) {
            const sha = String(h || '').toLowerCase();
            if (sha && !kept.has(sha) && s.syncBlobs[sha]) s.syncBlobs[sha].unreferencedAt = stamp;
          }
        }
      };

      const nowIso = new Date().toISOString();
      let accepted = 0;
      for (const rec of incomingRecords) {
        if (!rec || !identifier(rec.id)) continue;
        const hasE2ee = validE2eeEnvelope(rec.e2ee);
        if (!hasE2ee && !bounded(rec.title, 240, true)) continue;
        if (hasE2ee) space.e2eeActive = true;
        const tomb = space.tombstones[rec.id];
        if (tomb && String(tomb.deletedAt || '') > String(rec.updatedAt || '')) continue;
        const existing = space.records[rec.id];
        if (!existing || isNewerRevision(rec, existing) && JSON.stringify(rec) !== JSON.stringify(existing)) {
          markDetachedPlainBlobs(existing, rec, nowIso);
          if (!hasE2ee && Array.isArray(rec.attachments) && s.syncBlobs) {
            for (const a of rec.attachments) {
              for (const h of [a?.sha256, a?.e2eeBlob?.cipherSha256]) {
                const sha = String(h || '').toLowerCase();
                if (sha && s.syncBlobs[sha]?.unreferencedAt) delete s.syncBlobs[sha].unreferencedAt;
              }
            }
          }
          space.cursor += 1;
          space.records[rec.id] = rec;
          space.recordSeq[rec.id] = space.cursor;
          delete space.tombstones[rec.id];
          accepted++;
        }
      }

      for (const tomb of incomingTombstones) {
        if (!tomb || !identifier(tomb.id) || !bounded(tomb.deletedAt, 80, true)) continue;
        const curRec = space.records[tomb.id];
        if (!curRec || String(tomb.deletedAt) > String(curRec.updatedAt || '')) {
          if (curRec || !space.tombstones[tomb.id]) {
            markDetachedPlainBlobs(curRec, null, nowIso);
            delete space.records[tomb.id];
            space.cursor += 1;
            space.tombstones[tomb.id] = { id: tomb.id, deletedAt: tomb.deletedAt, seq: space.cursor, deviceId };
          }
        }
      }

      let acceptedAnnotations = 0;
      for (const ann of incomingAnnotations) {
        if (!ann || !identifier(ann.fileId)) continue;
        const curAnn = space.annotations[ann.fileId];
        guardAnnotation({ ann, current:curAnn, seq:space.annotationSeq[ann.fileId] || 0, sinceSeq,
          deviceId, profileId:input.profileId, kind:'pdf', retain, fail });
        if (validE2eeEnvelope(ann.e2ee)) {
          space.e2eeActive = true;
          if (!curAnn || !curAnn.e2ee || isNewerRevision(ann, curAnn) && JSON.stringify(ann.e2ee) !== JSON.stringify(curAnn.e2ee)) {
            space.cursor += 1;
            space.annotations[ann.fileId] = {
              fileId: ann.fileId,
              updatedAt: String(ann.updatedAt || new Date().toISOString()),
              syncMeta: ann.syncMeta || { rev: 1, deviceId },
              e2ee: ann.e2ee
            };
            space.annotationSeq[ann.fileId] = space.cursor;
            acceptedAnnotations++;
          }
        } else if (Array.isArray(ann.marks)) {
          const merged = mergeServerPlainAnnotations(curAnn?.e2ee ? {} : curAnn, ann);
          if (!curAnn || curAnn.e2ee || merged.changed) {
            space.cursor += 1;
            space.annotations[ann.fileId] = {
              fileId: ann.fileId,
              updatedAt: String(ann.updatedAt || new Date().toISOString()),
              marks: merged.marks.slice(0, 5000),
              tombstones: merged.tombstones
            };
            space.annotationSeq[ann.fileId] = space.cursor;
            acceptedAnnotations++;
          }
        }
      }

      let acceptedMdAnnotations = 0;
      for (const ann of incomingMdAnnotations) {
        if (!ann || !identifier(ann.fileId)) continue;
        const curAnn = space.mdAnnotations[ann.fileId];
        guardAnnotation({ ann, current:curAnn, seq:space.mdAnnotationSeq[ann.fileId] || 0, sinceSeq,
          deviceId, profileId:input.profileId, kind:'md', retain, fail });
        if (validE2eeEnvelope(ann.e2ee)) {
          space.e2eeActive = true;
          if (!curAnn || !curAnn.e2ee || isNewerRevision(ann, curAnn) && JSON.stringify(ann.e2ee) !== JSON.stringify(curAnn.e2ee)) {
            space.cursor += 1;
            space.mdAnnotations[ann.fileId] = {
              fileId: ann.fileId,
              updatedAt: String(ann.updatedAt || new Date().toISOString()),
              syncMeta: ann.syncMeta || { rev: 1, deviceId },
              e2ee: ann.e2ee
            };
            space.mdAnnotationSeq[ann.fileId] = space.cursor;
            acceptedMdAnnotations++;
          }
        } else if (Array.isArray(ann.marks)) {
          const merged = mergeServerPlainAnnotations(curAnn?.e2ee ? {} : curAnn, ann);
          if (!curAnn || curAnn.e2ee || merged.changed) {
            space.cursor += 1;
            space.mdAnnotations[ann.fileId] = {
              fileId: ann.fileId,
              updatedAt: String(ann.updatedAt || new Date().toISOString()),
              marks: merged.marks.slice(0, 1000),
              tombstones: merged.tombstones
            };
            space.mdAnnotationSeq[ann.fileId] = space.cursor;
            acceptedMdAnnotations++;
          }
        }
      }

      if (metaChanged) {
        if (space.cursor === cursorBefore) space.cursor += 1;
        space.metaSeq = space.cursor;
      }

      if (space.cursor > cursorBefore) {
        changedCursor = space.cursor;
        log(s, 'owner', 'sync-delta', {
          profileId: input.profileId,
          deviceId,
          accepted,
          acceptedAnnotations,
          acceptedMdAnnotations,
          e2ee: !!space.e2eeActive,
          cursor: space.cursor
        });
      }

      const deltaRecords = Object.values(space.records).filter(r => (space.recordSeq[r.id] || 0) > sinceSeq);
      const deltaAnnotations = Object.values(space.annotations).filter(a => (space.annotationSeq[a.fileId] || 0) > sinceSeq).map(a => ({ ...a, serverSeq: space.annotationSeq[a.fileId] }));
      const deltaMdAnnotations = Object.values(space.mdAnnotations).filter(a => (space.mdAnnotationSeq[a.fileId] || 0) > sinceSeq).map(a => ({ ...a, serverSeq: space.mdAnnotationSeq[a.fileId] }));
      const deltaTombstones = Object.values(space.tombstones).filter(t => (t.seq || 0) > sinceSeq);
      return {
        protocol: PROTOCOL_VERSION,
        cursor: space.cursor,
        accepted,
        acceptedAnnotations,
        acceptedMdAnnotations,
        e2eeActive: !!space.e2eeActive,
        totalRecords: Object.keys(space.records).length,
        topics: space.topics,
        folders: space.folders,
        reading: space.reading,
        profile: space.profile || null,
        usage: space.usage || null,
        achievements: space.achievements || null,
        metaEnvelope: ((space.metaSeq || 0) > sinceSeq || !metaAccepted) ? space.metaEnvelope : null,
        metaSeq: space.metaSeq || 0,
        metaAccepted,
        records: deltaRecords,
        annotations: deltaAnnotations,
        mdAnnotations: deltaMdAnnotations,
        tombstones: deltaTombstones
      };
    });

    if (changedCursor > 0) {
      broadcastSyncEvent(syncStore, input.profileId, {
        profileId: input.profileId,
        cursor: changedCursor,
        sourceDeviceId: deviceId,
        updatedAt: new Date().toISOString()
      });
    }

    reply(result);
    return true;
  }

  // Device management: DELETE /api/sync/v1/devices/:deviceId or POST /api/sync/v1/devices/revoke
  if ((route.startsWith('/api/sync/v1/devices/') && req.method === 'DELETE') || (route === '/api/sync/v1/devices/revoke' && req.method === 'POST')) {
    const body = req.method === 'POST' ? await jsonBody(req, 64 * 1024) : {};
    const profileId = accountProfile(body.profileId || url.searchParams.get('profileId'));
    if (!identifier(profileId)) throw fail('无效的工作台 profileId。');
    const actorDevId = callerDeviceId(body.actorDeviceId || '');
    if (rejectIfRevoked(getState(), profileId, actorDevId)) return true;

    const pathDevId = req.method === 'DELETE'
      ? decodeURIComponent(route.slice('/api/sync/v1/devices/'.length)).trim()
      : '';
    const requestedIds = Array.isArray(body.deviceIds)
      ? body.deviceIds.map(v => String(v || '').trim()).filter(Boolean)
      : (pathDevId || String(body.deviceId || '').trim() ? [pathDevId || String(body.deviceId || '').trim()] : []);
    const pruneOlderThanDays = Number(body.pruneOlderThanDays || 0);
    const nowIso = new Date().toISOString();

    const outcome = await transact(s => {
      const space = s.syncSpaces?.[profileId];
      if (!space) return { revokedDeviceIds: [], devices: [] };
      space.devices ??= {};
      space.revokedDevices ??= {};

      const targets = new Set(requestedIds);
      if (pruneOlderThanDays > 0) {
        const cutoffMs = Date.now() - pruneOlderThanDays * 86400 * 1000;
        for (const dev of Object.values(space.devices)) {
          if (!dev?.deviceId || dev.deviceId === actorDevId) continue;
          const seenMs = Date.parse(dev.lastSeenAt || '') || 0;
          if (seenMs < cutoffMs) targets.add(dev.deviceId);
        }
      }

      const revokedDeviceIds = [];
      for (const id of targets) {
        if (!id || id === actorDevId) continue;
        if (space.devices[id]) delete space.devices[id];
        space.revokedDevices[id] = nowIso;
        revokedDeviceIds.push(id);
      }

      const revokedEntries = Object.entries(space.revokedDevices);
      if (revokedEntries.length > 200) {
        revokedEntries.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
        space.revokedDevices = Object.fromEntries(revokedEntries.slice(-200));
      }

      if (revokedDeviceIds.length > 0) {
        log(s, 'owner', 'sync-device-revoked', { profileId, actorDeviceId: actorDevId, revokedDeviceIds });
      }
      return { revokedDeviceIds, devices: Object.values(space.devices) };
    });

    if (outcome.revokedDeviceIds.length > 0) {
      broadcastSyncEvent(syncStore, profileId, {
        type: 'device-revoked',
        profileId,
        revokedDeviceId: outcome.revokedDeviceIds[0],
        revokedDeviceIds: outcome.revokedDeviceIds,
        sourceDeviceId: actorDevId,
        updatedAt: nowIso
      });
    }

    reply({ ok: true, ...outcome });
    return true;
  }

  throw fail('未知的同步接口路径。', 404);
}
