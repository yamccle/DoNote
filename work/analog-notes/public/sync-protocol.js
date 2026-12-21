/**
 * [INPUT]: 依赖 localStorage、cryptoApi（mergeAnnotationBundle / sealJson / openJson / readMarkTombstones / writeMarkTombstones）与私有云 /api/sync/v1 响应契约。
 * [OUTPUT]: 暴露 window.DoNoteSyncProtocol，统一管理同步能力检测（annotation-base-seq-v1）、按空间与批注类型持久化的 serverSeq/baseSeq 映射、409/413/507 错误分类（含 noRetry 判定）、批注并发冲突 CRDT 合并重试助手、URL 无关 E2EE 索引回填与防误删 GC 门禁。
 * [POS]: Windows 桌面端私有云同步协议辅助层（位于 sync-crypto.js 与 sync-transport.js 之间），解耦协议边界与传输/编排层并保持各文件 <= 800 行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const CAP_ANNOTATION_BASE_SEQ = 'annotation-base-seq-v1';
  const ANN_SEQ_PREFIX = 'donote-sync-ann-seq/';
  const SINGLE_FILE_413_RE = /单个同步附件超过|附件大小超出上限|请求体超过上限/;

  const seqKey = (kind, fileId) => (kind === 'md' ? 'mdann:' : 'ann:') + fileId;

  function parseJsonSafe(raw) {
    if (raw && typeof raw === 'object') return raw;
    try { return JSON.parse(String(raw || '{}')); } catch { return {}; }
  }

  function parseSyncError(rawOrObj, status, fallbackPrefix = '同步服务返回 HTTP ') {
    const codeNum = Number(status || 0);
    const data = parseJsonSafe(rawOrObj);
    const serverMsg = typeof data?.error === 'string' ? data.error.trim() : '';
    let msg = serverMsg || (fallbackPrefix + codeNum);
    let code = typeof data?.code === 'string' ? data.code : '';
    let noRetry = false;
    let fileTooLarge = false;

    if (codeNum === 413) {
      if (SINGLE_FILE_413_RE.test(serverMsg)) {
        fileTooLarge = true;
        code = code || 'FILE_TOO_LARGE';
      } else {
        noRetry = true;
        code = code || 'QUOTA_EXCEEDED';
        if (!serverMsg) msg = '当前账号同步附件存储配额不足（25 GiB 上限），已保留本地原件并暂停重试。';
      }
    } else if (codeNum === 507) {
      noRetry = true;
      code = code || 'INSUFFICIENT_STORAGE';
      if (!serverMsg) msg = '服务器剩余空间不足（< 5 GiB 写入保护），已保留本地原件并暂停重试，请稍后重试。';
    } else if (codeNum === 409) {
      code = code || 'CONFLICT';
      if (!serverMsg) msg = '批注版本已更新，请先拉取并合并后重试。';
    }

    return Object.assign(new Error(msg), { status: codeNum, code, noRetry, fileTooLarge });
  }

  function isStorageLimitError(err) {
    if (!err) return false;
    const status = Number(err.status || 0);
    if (err.noRetry === true || status === 507) return true;
    return status === 413 && !err.fileTooLarge;
  }

  function isRetryableSyncError(err) {
    if (!err) return true;
    if (err.noRetry === true || isStorageLimitError(err)) return false;
    const status = Number(err.status || 0);
    if (status === 409 || status === 413 || status === 507) return false;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) return false;
    return true;
  }

  function hasCapability(serverStatus, name) {
    return Array.isArray(serverStatus?.capabilities) && serverStatus.capabilities.includes(name);
  }

  function readAnnotationSeqMap(profileId) {
    if (!profileId) return {};
    try {
      const parsed = JSON.parse(localStorage.getItem(ANN_SEQ_PREFIX + profileId) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeAnnotationSeqMap(profileId, map) {
    if (!profileId) return;
    try { localStorage.setItem(ANN_SEQ_PREFIX + profileId, JSON.stringify(map || {})); } catch {}
  }

  function recordAnnotationSeqs(seqMap, annotations, mdAnnotations) {
    if (!seqMap || typeof seqMap !== 'object') return false;
    let changed = false;
    const recordList = (kind, list) => {
      for (const item of Array.isArray(list) ? list : []) {
        if (!item?.fileId) continue;
        const seq = Number(item.serverSeq ?? item.seq);
        if (Number.isFinite(seq) && seq >= 0) {
          const k = seqKey(kind, item.fileId);
          if (seqMap[k] !== seq) { seqMap[k] = seq; changed = true; }
        }
      }
    };
    recordList('pdf', annotations);
    recordList('md', mdAnnotations);
    return changed;
  }

  function attachBaseSeq(entry, kind, seqMap, enabled) {
    if (!enabled || !entry?.fileId || !seqMap) return entry;
    const seq = Number(seqMap[seqKey(kind, entry.fileId)]);
    if (Number.isFinite(seq) && seq >= 0) entry.baseSeq = seq;
    return entry;
  }

  async function buildOutboundAnnotations(bundles, kind, { useE2ee, passphrase, cryptoApi, deviceId, seqMap, useBaseSeq, rev = 1 }) {
    const out = [];
    for (const b of bundles || []) {
      const updatedAt = b.updatedAt || new Date().toISOString();
      const entry = useE2ee
        ? {
            fileId: b.fileId,
            updatedAt,
            syncMeta: { rev: Number(b.rev || rev || 1), deviceId, updatedAt },
            e2ee: await cryptoApi.sealJson({ marks: b.marks || [], tombstones: b.tombstones || [] }, passphrase, seqKey(kind, b.fileId))
          }
        : {
            fileId: b.fileId,
            updatedAt,
            marks: b.marks || [],
            tombstones: b.tombstones || []
          };
      out.push(attachBaseSeq(entry, kind, seqMap, useBaseSeq));
    }
    return out;
  }

  function minSentBaseSeq(annEntries, mdEntries) {
    let min = Infinity;
    for (const item of [...(annEntries || []), ...(mdEntries || [])]) {
      const seq = Number(item?.baseSeq);
      if (item?.baseSeq !== undefined && Number.isFinite(seq) && seq >= 0 && seq < min) min = seq;
    }
    return Number.isFinite(min) ? min : null;
  }

  async function mergeRemoteIntoBundles(localBundles, remoteRawList, kind, { passphrase, cryptoApi, seqMap, deviceId }) {
    const byId = new Map((localBundles || []).map(b => [b.fileId, structuredClone(b)]));
    for (const raw of Array.isArray(remoteRawList) ? remoteRawList : []) {
      if (!raw?.fileId) continue;
      recordAnnotationSeqs(seqMap, kind === 'pdf' ? [raw] : [], kind === 'md' ? [raw] : []);
      const cur = byId.get(raw.fileId);
      if (!cur) continue;
      const remotePlain = raw.e2ee
        ? await cryptoApi.openJson(raw.e2ee, passphrase, seqKey(kind, raw.fileId))
        : { marks: raw.marks || [], tombstones: raw.tombstones || [] };
      const merged = cryptoApi.mergeAnnotationBundle(
        { marks: cur.marks || [], tombstones: cur.tombstones || [] },
        { marks: remotePlain.marks || [], tombstones: remotePlain.tombstones || [] }
      );
      byId.set(raw.fileId, {
        fileId: raw.fileId,
        updatedAt: new Date().toISOString(),
        rev: Number(raw.syncMeta?.rev || cur.rev || 1) + 1,
        deviceId,
        marks: merged.marks,
        tombstones: merged.tombstones
      });
    }
    return [...byId.values()];
  }

  async function executeDeltaWithConflictRetry({
    sendDelta,
    pullDelta,
    sinceSeq,
    localAnnBundles,
    localMdBundles,
    seqMap,
    useBaseSeq,
    useE2ee,
    passphrase,
    cryptoApi,
    deviceId,
    maxRetries = 2
  }) {
    let annBundles = Array.isArray(localAnnBundles) ? localAnnBundles : [];
    let mdBundles = Array.isArray(localMdBundles) ? localMdBundles : [];

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const outboundAnn = await buildOutboundAnnotations(annBundles, 'pdf', { useE2ee, passphrase, cryptoApi, deviceId, seqMap, useBaseSeq });
      const outboundMd = await buildOutboundAnnotations(mdBundles, 'md', { useE2ee, passphrase, cryptoApi, deviceId, seqMap, useBaseSeq });
      try {
        const delta = await sendDelta(outboundAnn, outboundMd);
        recordAnnotationSeqs(seqMap, delta?.annotations, delta?.mdAnnotations);
        return { delta, annBundles, mdBundles };
      } catch (err) {
        if (Number(err?.status) !== 409 || attempt >= maxRetries) throw err;
        const minBase = minSentBaseSeq(outboundAnn, outboundMd);
        const pullSince = minBase !== null ? Math.min(Number(sinceSeq || 0), minBase) : Number(sinceSeq || 0);
        const latest = await pullDelta(pullSince);
        recordAnnotationSeqs(seqMap, latest?.annotations, latest?.mdAnnotations);
        annBundles = await mergeRemoteIntoBundles(annBundles, latest?.annotations, 'pdf', { passphrase, cryptoApi, seqMap, deviceId });
        mdBundles = await mergeRemoteIntoBundles(mdBundles, latest?.mdAnnotations, 'md', { passphrase, cryptoApi, seqMap, deviceId });
      }
    }
    throw new Error('批注并发冲突重试次数已达上限，请刷新后重试。');
  }

  function countUnresolvedE2eeAttachments(records, savedMap) {
    let missing = 0;
    for (const note of Array.isArray(records) ? records : []) {
      for (const att of note?.attachments || []) {
        const plain = String(att?.sha256 || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(plain)) continue;
        const cipher = String(att?.e2eeBlob?.cipherSha256 || savedMap?.[plain] || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(cipher)) missing++;
      }
    }
    return missing;
  }

  async function hydrateE2eeIndexFromServer({ pullFullDelta, records, passphrase, cryptoApi, transport, scopeKey }) {
    if (!passphrase || !transport?.rememberE2eeBlob || !cryptoApi?.openRecord) return 0;
    const savedMap = transport.getE2eeBlobMap ? transport.getE2eeBlobMap(scopeKey) : {};
    if (countUnresolvedE2eeAttachments(records, savedMap) === 0) return 0;
    const full = await pullFullDelta();
    const rawRecords = Array.isArray(full?.records) ? full.records : [];
    const byPlain = new Map();
    let learned = 0;
    for (const raw of rawRecords) {
      if (!raw?.id) continue;
      let opened = raw;
      if (raw.e2ee) {
        try { opened = await cryptoApi.openRecord(raw, passphrase); } catch { continue; }
      }
      for (const att of opened?.attachments || []) {
        const plain = String(att?.sha256 || '').toLowerCase();
        const cipher = String(att?.e2eeBlob?.cipherSha256 || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(plain) || !/^[a-f0-9]{64}$/.test(cipher)) continue;
        const fmt = att.e2eeBlob?.format || (att.e2eeBlob?.v === 2 ? 'DNE2' : '');
        transport.rememberE2eeBlob(scopeKey, plain, cipher, fmt);
        byPlain.set(plain, fmt === 'DNE2' ? { v: 2, format: 'DNE2', cipherSha256: cipher } : { v: 1, cipherSha256: cipher });
        learned++;
      }
    }
    for (const note of Array.isArray(records) ? records : []) {
      for (const att of note?.attachments || []) {
        const plain = String(att?.sha256 || '').toLowerCase();
        const meta = byPlain.get(plain);
        if (meta && !att?.e2eeBlob?.cipherSha256) att.e2eeBlob = structuredClone(meta);
      }
    }
    return learned;
  }

  async function collectLiveBlobHashesSafe({ records, passphrase, transport, scopeKey, pullFullDelta, cryptoApi }) {
    if (!passphrase) {
      const hashes = new Set();
      for (const note of Array.isArray(records) ? records : []) {
        for (const att of note?.attachments || []) {
          const plain = String(att?.sha256 || '').toLowerCase();
          if (/^[a-f0-9]{64}$/.test(plain)) hashes.add(plain);
        }
      }
      return { liveHashes: [...hashes], unresolvedCount: 0 };
    }
    await hydrateE2eeIndexFromServer({ pullFullDelta, records, passphrase, cryptoApi, transport, scopeKey });
    const savedMap = transport?.getE2eeBlobMap ? transport.getE2eeBlobMap(scopeKey) : {};
    const hashes = new Set();
    let unresolvedCount = 0;
    for (const note of Array.isArray(records) ? records : []) {
      for (const att of note?.attachments || []) {
        const plain = String(att?.sha256 || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(plain)) continue;
        const cipher = String(att?.e2eeBlob?.cipherSha256 || savedMap[plain] || '').toLowerCase();
        if (/^[a-f0-9]{64}$/.test(cipher)) hashes.add(cipher);
        else unresolvedCount++;
      }
    }
    return { liveHashes: [...hashes], unresolvedCount };
  }

  window.DoNoteSyncProtocol = {
    CAP_ANNOTATION_BASE_SEQ,
    parseSyncError,
    isStorageLimitError,
    isRetryableSyncError,
    hasCapability,
    readAnnotationSeqMap,
    writeAnnotationSeqMap,
    recordAnnotationSeqs,
    attachBaseSeq,
    buildOutboundAnnotations,
    executeDeltaWithConflictRetry,
    countUnresolvedE2eeAttachments,
    hydrateE2eeIndexFromServer,
    collectLiveBlobHashesSafe
  };
})();
