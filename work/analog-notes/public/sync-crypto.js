/**
 * [INPUT]: 读取批注条目集合、删除墓碑以及用户在「多端协同」设置的端到端加密口令。
 * [OUTPUT]: 暴露 window.DoNoteSyncCrypto，提供 PDF/PPT 批注元素级 CRDT 合并、零知识账号认证哈希派生与 PBKDF2-HKDF-AES256GCM 端到端加解密。
 * [POS]: 多端同步安全与无冲突合并内核，供 pdf-annotations.js、presentation-preview.js 与 sync-foundation.js 调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const E2EE_STORAGE_KEY = 'donote-sync-e2ee-pass';
  const MARK_TOMB_PREFIX = 'donote-mark-tombs/';
  const MAX_MARK_TOMBS = 1000;
  const PBKDF2_ITERATIONS = 210000;
  const BLOB_MAGIC = new Uint8Array([0x44, 0x4e, 0x45, 0x31]); // "DNE1"
  const DNE2_MAGIC = new Uint8Array([0x44, 0x4e, 0x45, 0x32]); // "DNE2"
  const DNE2_HEADER_BYTES = 64;
  const DNE2_TAG_BYTES = 16;
  const DNE2_DEFAULT_CHUNK = 262144; // 256 KiB
  const DNE2_THRESHOLD_BYTES = 8 * 1024 * 1024; // >= 8 MiB 自动启用 DNE2 随机分块加密
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const masterKeyCache = new Map();
  let inMemoryPassphrase = '';

  function markTombKey(profileId, fileId) {
    return MARK_TOMB_PREFIX + profileId + '/' + fileId;
  }

  function readMarkTombstones(profileId, fileId) {
    if (!profileId || !fileId) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(markTombKey(profileId, fileId)) || '[]');
      return Array.isArray(raw) ? raw.filter(item => item && typeof item.id === 'string' && typeof item.deletedAt === 'string') : [];
    } catch {
      return [];
    }
  }

  function writeMarkTombstones(profileId, fileId, list) {
    if (!profileId || !fileId) return;
    try {
      const clean = (Array.isArray(list) ? list : [])
        .filter(item => item && typeof item.id === 'string' && typeof item.deletedAt === 'string')
        .slice(-MAX_MARK_TOMBS);
      if (clean.length) localStorage.setItem(markTombKey(profileId, fileId), JSON.stringify(clean));
      else localStorage.removeItem(markTombKey(profileId, fileId));
    } catch {}
  }

  function recordMarkTombstones(profileId, fileId, ids, deletedAt = new Date().toISOString()) {
    if (!profileId || !fileId || !Array.isArray(ids) || !ids.length) return;
    const list = readMarkTombstones(profileId, fileId);
    const byId = new Map(list.map(item => [item.id, item]));
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue;
      const prev = byId.get(id);
      if (!prev || deletedAt >= prev.deletedAt) {
        byId.set(id, { id, deletedAt });
      }
    }
    writeMarkTombstones(profileId, fileId, [...byId.values()]);
  }

  function markTimestamp(mark) {
    return String(mark?.updatedAt || mark?.createdAt || '');
  }

  function isPptSlideLevelComment(mark) {
    return mark?.kind === 'comment'
      && Array.isArray(mark.rects) && mark.rects.length === 0
      && Array.isArray(mark.points) && mark.points.length === 0;
  }

  // 元素级 LWW-Element-Set + PPT 同页离线并发批注无损归并
  function mergeAnnotationBundle(localBundle = {}, remoteBundle = {}) {
    const localMarks = Array.isArray(localBundle.marks) ? localBundle.marks : [];
    const remoteMarks = Array.isArray(remoteBundle.marks) ? remoteBundle.marks : [];
    const localTombs = Array.isArray(localBundle.tombstones) ? localBundle.tombstones : [];
    const remoteTombs = Array.isArray(remoteBundle.tombstones) ? remoteBundle.tombstones : [];

    const tombMap = new Map();
    for (const tomb of [...localTombs, ...remoteTombs]) {
      if (!tomb || typeof tomb.id !== 'string' || !tomb.deletedAt) continue;
      const cur = tombMap.get(tomb.id);
      if (!cur || String(tomb.deletedAt) > String(cur.deletedAt)) {
        tombMap.set(tomb.id, { id: tomb.id, deletedAt: String(tomb.deletedAt) });
      }
    }

    const markMap = new Map();
    for (const mark of localMarks) {
      if (mark?.id) markMap.set(mark.id, structuredClone(mark));
    }
    for (const rMark of remoteMarks) {
      if (!rMark?.id) continue;
      const lMark = markMap.get(rMark.id);
      if (!lMark || markTimestamp(rMark) > markTimestamp(lMark)
        || (markTimestamp(rMark) === markTimestamp(lMark) && JSON.stringify(rMark) > JSON.stringify(lMark))) {
        markMap.set(rMark.id, structuredClone(rMark));
      }
    }

    const surviving = [];
    for (const mark of markMap.values()) {
      const tomb = tombMap.get(mark.id);
      if (tomb && String(tomb.deletedAt) >= markTimestamp(mark)) continue;
      if (tomb && markTimestamp(mark) > String(tomb.deletedAt)) tombMap.delete(mark.id);
      surviving.push(mark);
    }

    // 若两台设备离线在同一页 PPT 新建了不同 ID 的页级批注，按确定性序（时间戳 + ID，零墙钟依赖）无损归并，保证交换律与幂等性
    const compareSlideCommentOrder = (a, b) => {
      const ta = markTimestamp(a);
      const tb = markTimestamp(b);
      if (ta !== tb) return ta.localeCompare(tb);
      return String(a.id || '').localeCompare(String(b.id || ''));
    };
    const slideGroups = new Map();
    const finalMarks = [];
    for (const mark of surviving) {
      if (!isPptSlideLevelComment(mark)) {
        finalMarks.push(mark);
        continue;
      }
      let group = slideGroups.get(mark.page);
      if (!group) {
        group = [];
        slideGroups.set(mark.page, group);
      }
      group.push(mark);
    }
    for (const group of slideGroups.values()) {
      group.sort((a, b) => compareSlideCommentOrder(b, a));
      const primary = structuredClone(group[0]);
      let maxStamp = markTimestamp(primary) || '1970-01-01T00:00:00.000Z';
      for (let i = 1; i < group.length; i++) {
        const secondary = group[i];
        const secStamp = markTimestamp(secondary);
        if (secStamp > maxStamp) maxStamp = secStamp;
        const pNote = String(primary.note || '').trim();
        const sNote = String(secondary.note || '').trim();
        if (sNote && !pNote.includes(sNote)) {
          primary.note = (pNote ? pNote + '\n\n---\n' + sNote : sNote).slice(0, 29000);
          primary.updatedAt = maxStamp;
        }
        const prevTomb = tombMap.get(secondary.id);
        if (!prevTomb || maxStamp > String(prevTomb.deletedAt)) {
          tombMap.set(secondary.id, { id: secondary.id, deletedAt: maxStamp });
        }
      }
      finalMarks.push(primary);
    }

    finalMarks.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
    const mergedTombs = [...tombMap.values()]
      .sort((a, b) => String(a.deletedAt || '').localeCompare(String(b.deletedAt || '')) || String(a.id).localeCompare(String(b.id)))
      .slice(-MAX_MARK_TOMBS);
    const localJson = JSON.stringify(localMarks);
    const mergedJson = JSON.stringify(finalMarks);
    const remoteJson = JSON.stringify(remoteMarks);
    return {
      marks: finalMarks,
      tombstones: mergedTombs,
      localChanged: localJson !== mergedJson,
      remoteNeedsUpdate: remoteJson !== mergedJson
    };
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function getPassphrase() {
    if (inMemoryPassphrase) return inMemoryPassphrase;
    try { return localStorage.getItem(E2EE_STORAGE_KEY) || ''; } catch { return ''; }
  }

  function setPassphrase(pass, opts = {}) {
    const clean = String(pass || '').trim();
    inMemoryPassphrase = clean;
    const memoryOnly = Boolean(opts?.memoryOnly || window.DoNoteSyncTransport?.hasDesktopHost?.());
    try {
      if (clean && !memoryOnly) localStorage.setItem(E2EE_STORAGE_KEY, clean);
      else localStorage.removeItem(E2EE_STORAGE_KEY);
    } catch {}
    return clean;
  }

  function isE2eeEnabled() {
    return getPassphrase().length > 0;
  }

  async function getHkdfMasterKey(passphrase) {
    const pass = String(passphrase || '').trim();
    if (!pass) throw new Error('未设置端到端加密口令。');
    if (masterKeyCache.has(pass)) return masterKeyCache.get(pass);

    const task = (async () => {
      const baseKey = await crypto.subtle.importKey(
        'raw',
        encoder.encode('donote-e2ee-pass-v1:' + pass),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: encoder.encode('donote-e2ee-master-salt-v1'),
          iterations: PBKDF2_ITERATIONS
        },
        baseKey,
        256
      );
      return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey', 'deriveBits']);
    })().catch(err => {
      masterKeyCache.delete(pass);
      throw err;
    });

    masterKeyCache.set(pass, task);
    return task;
  }

  async function deriveWebAuthHash(username, passphrase) {
    const user = String(username || '').trim().toLowerCase();
    if (!user) throw new Error('请输入登录账号。');
    const hkdfKey = await getHkdfMasterKey(passphrase);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: encoder.encode('donote-web-auth-salt-v1'),
        info: encoder.encode('donote-web-auth-v1:' + user)
      },
      hkdfKey,
      256
    );
    return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function deriveItemAesKey(passphrase, saltBytes, contextLabel) {
    const hkdfKey = await getHkdfMasterKey(passphrase);
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: saltBytes,
        info: encoder.encode('donote-e2ee-item-v1:' + contextLabel)
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function sealJson(payload, passphrase, contextLabel = 'json') {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aesKey = await deriveItemAesKey(passphrase, salt, contextLabel);
    const plaintext = encoder.encode(JSON.stringify(payload));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);
    return {
      v: 1,
      alg: 'PBKDF2-HKDF-AES256GCM',
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(cipherBuf))
    };
  }

  async function openJson(envelope, passphrase, contextLabel = 'json') {
    if (!envelope || envelope.v !== 1 || !envelope.salt || !envelope.iv || !envelope.ct) {
      throw new Error('端到端加密信封格式无效。');
    }
    if (!String(passphrase || '').trim()) {
      throw new Error('远端数据已启用端到端加密（E2EE），请先在「设置 → 多端协同」输入同步加密口令。');
    }
    try {
      const salt = base64ToBytes(envelope.salt);
      const iv = base64ToBytes(envelope.iv);
      const ct = base64ToBytes(envelope.ct);
      const aesKey = await deriveItemAesKey(passphrase, salt, contextLabel);
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
      return JSON.parse(decoder.decode(plainBuf));
    } catch {
      throw new Error('端到端解密失败：同步加密口令不匹配或密文已被篡改。');
    }
  }

  async function sealRecord(record, passphrase) {
    const updatedAt = record.updatedAt || record.date || new Date().toISOString();
    const e2ee = await sealJson(record, passphrase, 'record:' + record.id);
    return {
      id: record.id,
      title: '[E2EE 加密记录]',
      updatedAt,
      syncMeta: record.syncMeta,
      e2ee
    };
  }

  async function openRecord(envelopeRecord, passphrase) {
    if (!envelopeRecord?.e2ee) return envelopeRecord;
    return openJson(envelopeRecord.e2ee, passphrase, 'record:' + envelopeRecord.id);
  }

  async function deriveDeterministicBlobSaltIv(passphrase, plainSha256) {
    const hkdfKey = await getHkdfMasterKey(passphrase);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: encoder.encode('donote-e2ee-det-blob-v1'),
        info: encoder.encode('blob-nonce:' + String(plainSha256).toLowerCase())
      },
      hkdfKey,
      224
    );
    const arr = new Uint8Array(bits);
    return { salt: arr.slice(0, 16), iv: arr.slice(16, 28) };
  }

  function buildDne2Iv(noncePrefix, chunkIndex) {
    const iv = new Uint8Array(12);
    iv.set(noncePrefix, 0);
    new DataView(iv.buffer).setUint32(8, chunkIndex, false);
    return iv;
  }

  function buildDne2Aad(plainSize, chunkIndex, isLast) {
    const aad = new Uint8Array(17);
    aad.set(DNE2_MAGIC, 0);
    const view = new DataView(aad.buffer);
    view.setBigUint64(4, BigInt(plainSize), false);
    view.setUint32(12, chunkIndex, false);
    aad[16] = isLast ? 1 : 0;
    return aad;
  }

  async function encryptBlobDne2(blob, passphrase, plainSha256 = '', chunkSize = DNE2_DEFAULT_CHUNK) {
    let salt, noncePrefix;
    if (/^[a-f0-9]{64}$/i.test(String(plainSha256 || ''))) {
      const hkdfKey = await getHkdfMasterKey(passphrase);
      const bits = await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: encoder.encode('donote-e2ee-det-blob-v2'),
          info: encoder.encode('blob-dne2-nonce:' + String(plainSha256).toLowerCase())
        },
        hkdfKey,
        192
      );
      const arr = new Uint8Array(bits);
      salt = arr.slice(0, 16);
      noncePrefix = arr.slice(16, 24);
    } else {
      salt = crypto.getRandomValues(new Uint8Array(16));
      noncePrefix = crypto.getRandomValues(new Uint8Array(8));
    }
    const aesKey = await deriveItemAesKey(passphrase, salt, 'blob-v2');
    const plainSize = blob.size;
    const totalChunks = Math.max(1, Math.ceil(plainSize / chunkSize));
    const header = new Uint8Array(DNE2_HEADER_BYTES);
    header.set(DNE2_MAGIC, 0);
    const view = new DataView(header.buffer);
    view.setUint32(4, chunkSize, false);
    view.setBigUint64(8, BigInt(plainSize), false);
    header.set(salt, 16);
    header.set(noncePrefix, 32);

    const parts = [header];
    const streamHasher = (typeof window !== 'undefined' && typeof window.sha256?.create === 'function')
      ? window.sha256.create()
      : null;
    if (streamHasher) streamHasher.update(header);
    for (let i = 0; i < totalChunks; i++) {
      const start = i * chunkSize;
      const end = Math.min(plainSize, start + chunkSize);
      const sliceBuf = plainSize > 0 ? await blob.slice(start, end).arrayBuffer() : new ArrayBuffer(0);
      const iv = buildDne2Iv(noncePrefix, i);
      const aad = buildDne2Aad(plainSize, i, i === totalChunks - 1);
      const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, sliceBuf);
      const chunkArr = new Uint8Array(cipherBuf);
      parts.push(chunkArr);
      if (streamHasher) streamHasher.update(chunkArr);
    }
    const cipherBlob = new Blob(parts, { type: 'application/octet-stream' });
    let cipherSha256;
    if (streamHasher) {
      cipherSha256 = streamHasher.hex();
    } else {
      const hashBuf = await crypto.subtle.digest('SHA-256', await cipherBlob.arrayBuffer());
      cipherSha256 = [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return { cipherBlob, cipherSha256, format: 'DNE2' };
  }

  async function encryptBlob(blob, passphrase, plainSha256 = '', opts = {}) {
    if (opts?.chunked || (blob && blob.size >= DNE2_THRESHOLD_BYTES && opts?.chunked !== false)) {
      return encryptBlobDne2(blob, passphrase, plainSha256, opts?.chunkSize || DNE2_DEFAULT_CHUNK);
    }
    let salt, iv;
    if (/^[a-f0-9]{64}$/i.test(String(plainSha256 || ''))) {
      ({ salt, iv } = await deriveDeterministicBlobSaltIv(passphrase, plainSha256));
    } else {
      salt = crypto.getRandomValues(new Uint8Array(16));
      iv = crypto.getRandomValues(new Uint8Array(12));
    }
    const aesKey = await deriveItemAesKey(passphrase, salt, 'blob');
    const plainBytes = await blob.arrayBuffer();
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);
    const cipherArr = new Uint8Array(cipherBuf);
    const framed = new Uint8Array(4 + 16 + 12 + cipherArr.length);
    framed.set(BLOB_MAGIC, 0);
    framed.set(salt, 4);
    framed.set(iv, 20);
    framed.set(cipherArr, 32);
    const cipherBlob = new Blob([framed], { type: 'application/octet-stream' });
    const hashBuf = await crypto.subtle.digest('SHA-256', framed);
    const cipherSha256 = [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
    return { cipherBlob, cipherSha256, format: 'DNE1' };
  }

  async function decryptBlob(cipherBlob, passphrase, mime = 'application/octet-stream') {
    if (!String(passphrase || '').trim()) {
      throw new Error('远端附件已启用端到端加密（E2EE），请先输入同步加密口令。');
    }
    const head = new Uint8Array(await cipherBlob.slice(0, DNE2_HEADER_BYTES).arrayBuffer());
    if (head.length >= DNE2_HEADER_BYTES
      && head[0] === DNE2_MAGIC[0] && head[1] === DNE2_MAGIC[1]
      && head[2] === DNE2_MAGIC[2] && head[3] === DNE2_MAGIC[3]) {
      const view = new DataView(head.buffer, head.byteOffset, DNE2_HEADER_BYTES);
      const chunkSize = view.getUint32(4, false);
      const plainSize = Number(view.getBigUint64(8, false));
      if (chunkSize < 16384 || chunkSize > 4 * 1024 * 1024 || !Number.isSafeInteger(plainSize) || plainSize < 0) {
        throw new Error('DNE2 附件文件头参数无效。');
      }
      const salt = head.slice(16, 32);
      const noncePrefix = head.slice(32, 40);
      const totalChunks = Math.max(1, Math.ceil(plainSize / chunkSize));
      const stride = chunkSize + DNE2_TAG_BYTES;
      const expectedTotal = DNE2_HEADER_BYTES + (totalChunks - 1) * stride + Math.max(0, plainSize - (totalChunks - 1) * chunkSize) + DNE2_TAG_BYTES;
      if (cipherBlob.size !== expectedTotal) {
        throw new Error('DNE2 附件长度校验失败（密文可能被截断或损坏）。');
      }
      const aesKey = await deriveItemAesKey(passphrase, salt, 'blob-v2');
      const parts = [];
      try {
        for (let i = 0; i < totalChunks; i++) {
          const cStart = DNE2_HEADER_BYTES + i * stride;
          const expectedPlain = i < totalChunks - 1 ? chunkSize : Math.max(0, plainSize - i * chunkSize);
          const cEnd = cStart + expectedPlain + DNE2_TAG_BYTES;
          const chunkBytes = new Uint8Array(await cipherBlob.slice(cStart, cEnd).arrayBuffer());
          const iv = buildDne2Iv(noncePrefix, i);
          const aad = buildDne2Aad(plainSize, i, i === totalChunks - 1);
          const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, chunkBytes);
          parts.push(new Uint8Array(plainBuf));
        }
        return new Blob(parts, { type: mime });
      } catch {
        throw new Error('DNE2 附件端到端解密失败：加密口令不匹配或分块数据损坏。');
      }
    }
    const bytes = new Uint8Array(await cipherBlob.arrayBuffer());
    if (bytes.length < 48 || bytes[0] !== 0x44 || bytes[1] !== 0x4e || bytes[2] !== 0x45 || bytes[3] !== 0x31) {
      throw new Error('加密附件二进制帧头无效。');
    }
    const salt = bytes.subarray(4, 20);
    const iv = bytes.subarray(20, 32);
    const ct = bytes.subarray(32);
    try {
      const aesKey = await deriveItemAesKey(passphrase, salt, 'blob');
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
      return new Blob([plainBuf], { type: mime });
    } catch {
      throw new Error('附件端到端解密失败：加密口令不匹配或数据损坏。');
    }
  }

  window.DoNoteSyncCrypto = {
    readMarkTombstones,
    writeMarkTombstones,
    recordMarkTombstones,
    mergeAnnotationBundle,
    getPassphrase,
    setPassphrase,
    isE2eeEnabled,
    deriveWebAuthHash,
    sealJson,
    openJson,
    sealRecord,
    openRecord,
    encryptBlob,
    decryptBlob
  };
})();
