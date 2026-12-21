/**
 * [INPUT]: 加载 work/analog-notes/public/sync-crypto.js、sync-protocol.js 与 work/ai-bridge/sync-v1.mjs。
 * [OUTPUT]: 验证批注 CRDT 合并的零墙钟确定性/交换律/幂等性、服务端多账号同步附件归属隔离（403）与配额门禁，以及 Windows 端 annotation-base-seq-v1 (409 合并重试) 与 413/507 非循环停传判定。
 * [POS]: 多端同步与并发批注安全性的独立单元回归门禁，无需启动浏览器即可在 CI 中运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createSyncStore, handleSyncV1 } from '../../work/ai-bridge/sync-v1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

async function testDeterministicIdempotentCrdt() {
  const code = await fs.readFile(path.join(repoRoot, 'work/analog-notes/public/sync-crypto.js'), 'utf8');
  let fakeClockMs = 1700000000000;
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeClockMs += 99999);
      else super(...args);
    }
    static now() { return (fakeClockMs += 99999); }
  }
  const win = { crypto: globalThis.crypto, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  vm.runInNewContext(code, {
    window: win,
    crypto: globalThis.crypto,
    localStorage: win.localStorage,
    structuredClone: globalThis.structuredClone,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Array,
    Map,
    Set,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    Math,
    Date: FakeDate,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary')
  });

  const api = win.DoNoteSyncCrypto;
  assert.ok(api?.mergeAnnotationBundle, 'DoNoteSyncCrypto.mergeAnnotationBundle missing');

  const bundleA = {
    marks: [
      { id: 'ppt-slide3-devA', kind: 'comment', page: 3, quote: '', note: '设备 A 对第 3 页的推导批注', color: '#f4d03f', rects: [], points: [], createdAt: '2026-11-28T08:00:00.000Z', updatedAt: '2026-11-28T08:05:00.000Z' },
      { id: 'pdf-hl-1', kind: 'highlight', page: 1, quote: 'SAR ADC', note: '', color: '#77cfa0', rects: [[0.1, 0.2, 0.3, 0.04]], points: [], createdAt: '2026-11-28T07:00:00.000Z', updatedAt: '2026-11-28T07:00:00.000Z' }
    ],
    tombstones: []
  };
  const bundleB = {
    marks: [
      { id: 'ppt-slide3-devB', kind: 'comment', page: 3, quote: '', note: '设备 B 对第 3 页的实验补充', color: '#7eb6f3', rects: [], points: [], createdAt: '2026-11-28T08:01:00.000Z', updatedAt: '2026-11-28T08:05:00.000Z' },
      { id: 'pdf-hl-2', kind: 'underline', page: 2, quote: 'Noise Limit', note: '', color: '#f3a35c', rects: [[0.2, 0.3, 0.4, 0.04]], points: [], createdAt: '2026-11-28T07:30:00.000Z', updatedAt: '2026-11-28T07:30:00.000Z' }
    ],
    tombstones: []
  };

  const ab = api.mergeAnnotationBundle(bundleA, bundleB);
  const ba = api.mergeAnnotationBundle(bundleB, bundleA);

  // 1. Commutativity: merge(A, B) === merge(B, A) even with advancing wall clock and identical timestamps
  assert.deepEqual(ab.marks, ba.marks, 'CRDT merge must be commutative on marks');
  assert.deepEqual(ab.tombstones, ba.tombstones, 'CRDT merge must be commutative on tombstones');
  assert.equal(ab.marks.length, 3, 'Both PDF marks + 1 coalesced PPT slide comment must survive');
  const slide3 = ab.marks.find(m => m.page === 3);
  assert.match(slide3.note, /设备 A 对第 3 页的推导批注/);
  assert.match(slide3.note, /设备 B 对第 3 页的实验补充/);
  assert.equal(slide3.updatedAt, '2026-11-28T08:05:00.000Z', 'Merged timestamp must not use wall clock');

  // 2. Idempotency: re-merging produces zero further mutations (no infinite sync ping-pong)
  const again = api.mergeAnnotationBundle({ marks: ab.marks, tombstones: ab.tombstones }, bundleB);
  assert.equal(again.localChanged, false, 'Re-merging an already-merged bundle must be idempotent (localChanged=false)');
  assert.deepEqual(again.marks, ab.marks);
}

async function testCrossAccountBlobIsolation() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'donote-sync-blob-test-'));
  let state = { syncBlobs: {}, syncSpaces: {} };
  const syncStore = await createSyncStore(tempDir);

  const server = http.createServer(async (req, res) => {
    const accountId = req.headers['x-test-account'] || '';
    const url = new URL(req.url, 'http://127.0.0.1');
    const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
    const reply = (obj, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const jsonBody = async r => {
      const chunks = [];
      for await (const c of r) chunks.push(c);
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    };
    try {
      await handleSyncV1({
        req,
        res,
        route: url.pathname,
        url,
        syncStore,
        getState: () => state,
        transact: async fn => fn(state),
        jsonBody,
        reply,
        fail,
        identifier: s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(s),
        bounded: (s, n) => typeof s === 'string' && s.length > 0 && s.length <= n,
        log: () => {},
        who: { role: 'owner', accountId: String(accountId) }
      });
    } catch (err) {
      reply({ error: err.message }, err.status || 500);
    }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const secretPayload = Buffer.from('CONFIDENTIAL-IC-SCHEMATIC-ACCOUNT-A');
    const sha = crypto.createHash('sha256').update(secretPayload).digest('hex');

    // Account A uploads secret blob
    const putRes = await fetch(`${base}/api/sync/v1/blobs/${sha}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf', 'x-test-account': 'alice' },
      body: secretPayload
    });
    assert.equal(putRes.status, 201);

    // Account A can download its own blob
    const getAlice = await fetch(`${base}/api/sync/v1/blobs/${sha}`, {
      headers: { 'x-test-account': 'alice' }
    });
    assert.equal(getAlice.status, 200);
    assert.deepEqual(Buffer.from(await getAlice.arrayBuffer()), secretPayload);

    // Account B checks known SHA -> must report missing (no cross-account oracle)
    const checkBob = await fetch(`${base}/api/sync/v1/blobs/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-account': 'bob' },
      body: JSON.stringify({ hashes: [sha] })
    });
    assert.equal(checkBob.status, 200);
    const checkData = await checkBob.json();
    assert.deepEqual(checkData.missing, [sha], 'Account B must not observe Account A blob via /blobs/check');

    // Account B attempts direct GET with known SHA -> must be rejected with 403!
    const getBob = await fetch(`${base}/api/sync/v1/blobs/${sha}`, {
      headers: { 'x-test-account': 'bob' }
    });
    assert.equal(getBob.status, 403, 'Account B direct GET of Account A blob must return 403');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function testBaseSeqAndStorageLimits() {
  const cryptoCode = await fs.readFile(path.join(repoRoot, 'work/analog-notes/public/sync-crypto.js'), 'utf8');
  const protoCode = await fs.readFile(path.join(repoRoot, 'work/analog-notes/public/sync-protocol.js'), 'utf8');
  const store = new Map();
  const win = {
    crypto: globalThis.crypto,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    }
  };
  const ctx = {
    window: win, crypto: globalThis.crypto, localStorage: win.localStorage,
    structuredClone: globalThis.structuredClone, TextEncoder, TextDecoder,
    Uint8Array, Array, Map, Set, Object, String, Number, Boolean, JSON, Math, Date,
    setTimeout, clearTimeout, AbortController, AbortSignal,
    fetch: (...a) => ctx.mockFetch(...a),
    mockFetch: () => { throw new Error('unexpected fetch'); },
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary')
  };
  vm.runInNewContext(cryptoCode, ctx);
  vm.runInNewContext(protoCode, ctx);

  const proto = win.DoNoteSyncProtocol;
  assert.ok(proto?.executeDeltaWithConflictRetry, 'DoNoteSyncProtocol missing');
  assert.equal(proto.hasCapability({ capabilities: ['delta-v1', 'annotation-base-seq-v1'] }, proto.CAP_ANNOTATION_BASE_SEQ), true);
  assert.equal(proto.hasCapability({ capabilities: ['delta-v1'] }, proto.CAP_ANNOTATION_BASE_SEQ), false);

  const errQuota = proto.parseSyncError(JSON.stringify({ error: '当前账号同步附件存储配额不足。' }), 413);
  assert.equal(errQuota.noRetry, true);
  assert.equal(proto.isStorageLimitError(errQuota), true);
  assert.equal(proto.isRetryableSyncError(errQuota), false);

  const errSingleFile = proto.parseSyncError(JSON.stringify({ error: '单个同步附件超过 2 GiB 上限。' }), 413);
  assert.equal(errSingleFile.fileTooLarge, true);
  assert.equal(errSingleFile.noRetry, false);
  assert.equal(proto.isStorageLimitError(errSingleFile), false);

  const errDisk = proto.parseSyncError(JSON.stringify({ error: '服务器剩余空间不足，已保留原文件，请稍后重试。' }), 507);
  assert.equal(errDisk.noRetry, true);
  assert.equal(proto.isStorageLimitError(errDisk), true);
  assert.equal(proto.isRetryableSyncError(errDisk), false);

  assert.equal(proto.isRetryableSyncError({ status: 409 }), false);
  assert.equal(proto.isRetryableSyncError({ status: 429 }), true);
  assert.equal(proto.isRetryableSyncError({ status: 503 }), true);

  // Verify baseSeq optimistic conflict loop: 409 -> pull -> CRDT merge -> retry with fresh baseSeq
  const seqMap = {};
  proto.recordAnnotationSeqs(seqMap, [{ fileId: 'pdf-1', serverSeq: 1 }], []);
  const sentBaseSeqs = [];
  let pulledSince = null;
  let attempts = 0;
  const localMark = { id: 'm-local', kind: 'highlight', page: 1, quote: 'L', note: '', color: '#77cfa0', rects: [], points: [], createdAt: '2026-12-21T01:00:00.000Z', updatedAt: '2026-12-21T01:00:00.000Z' };
  const remoteMark = { id: 'm-remote', kind: 'underline', page: 2, quote: 'R', note: '', color: '#7eb6f3', rects: [], points: [], createdAt: '2026-12-21T01:01:00.000Z', updatedAt: '2026-12-21T01:01:00.000Z' };

  const res = await proto.executeDeltaWithConflictRetry({
    sendDelta: async annOut => {
      attempts++;
      sentBaseSeqs.push(annOut[0].baseSeq);
      if (attempts === 1) throw proto.parseSyncError('{}', 409);
      assert.equal(annOut[0].marks.length, 2, '409 retry must CRDT-merge local + remote marks');
      return { cursor: 6, annotations: [{ fileId: 'pdf-1', serverSeq: 6, marks: annOut[0].marks, tombstones: [] }], mdAnnotations: [] };
    },
    pullDelta: async reqSince => {
      pulledSince = reqSince;
      return { cursor: 5, annotations: [{ fileId: 'pdf-1', serverSeq: 5, marks: [remoteMark], tombstones: [] }], mdAnnotations: [] };
    },
    sinceSeq: 4,
    localAnnBundles: [{ fileId: 'pdf-1', updatedAt: '2026-12-21T01:00:00.000Z', marks: [localMark], tombstones: [] }],
    localMdBundles: [],
    seqMap,
    useBaseSeq: true,
    useE2ee: false,
    passphrase: '',
    cryptoApi: win.DoNoteSyncCrypto,
    deviceId: 'win-test'
  });

  assert.equal(attempts, 2);
  assert.deepEqual(sentBaseSeqs, [1, 5], 'Must send initial baseSeq=1 then merged baseSeq=5');
  assert.equal(pulledSince, 1, 'Must pull from min(sinceSeq, minSentBaseSeq) to guarantee seeing conflicting seq');
  assert.equal(seqMap['ann:pdf-1'], 6, 'Must persist returned serverSeq=6');
  assert.equal(res.delta.cursor, 6);
  proto.writeAnnotationSeqMap('prof-a', seqMap);
  assert.equal(proto.readAnnotationSeqMap('prof-a')['ann:pdf-1'], 6);
}

async function testE2eeScopeAndSafeOrphanGc() {
  const cryptoCode = await fs.readFile(path.join(repoRoot, 'work/analog-notes/public/sync-crypto.js'), 'utf8');
  const protoCode = await fs.readFile(path.join(repoRoot, 'work/analog-notes/public/sync-protocol.js'), 'utf8');
  const transCode = await fs.readFile(path.join(repoRoot, 'work/analog-notes/public/sync-transport.js'), 'utf8');
  const store = new Map();
  const win = {
    crypto: globalThis.crypto,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    }
  };
  const ctx = {
    window: win, crypto: globalThis.crypto, localStorage: win.localStorage,
    structuredClone: globalThis.structuredClone, TextEncoder, TextDecoder,
    Uint8Array, Array, Map, Set, Object, String, Number, Boolean, JSON, Math, Date,
    setTimeout, clearTimeout, AbortController, AbortSignal,
    fetch: (...a) => ctx.mockFetch(...a),
    mockFetch: () => { throw new Error('unexpected fetch'); },
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary')
  };
  vm.runInNewContext(cryptoCode, ctx);
  vm.runInNewContext(protoCode, ctx);
  vm.runInNewContext(transCode, ctx);

  const cryptoApi = win.DoNoteSyncCrypto;
  const proto = win.DoNoteSyncProtocol;
  const trans = win.DoNoteSyncTransport;
  const pass = 'test-passphrase-123';

  // 1. URL switch must yield the exact same E2EE blob-map scopeKey
  const scopeHttp = await trans.computeE2eeScope('http://47.102.62.49:4318', pass);
  const scopeHttps = await trans.computeE2eeScope('https://sync.donote.top', pass);
  assert.equal(scopeHttp, scopeHttps, 'E2EE scopeKey must be independent of server URL');
  const scopeOther = await trans.computeE2eeScope('https://sync.donote.top', 'other-pass');
  assert.notEqual(scopeHttps, scopeOther, 'Different passphrases must isolate E2EE scopeKey');

  // 2. Cold localStorage + server has cipherSha256 -> must self-heal and report 0 unresolved
  const plainSha = 'a'.repeat(64);
  const cipherSha = 'b'.repeat(64);
  const localRecords = [{ id: 'rec-1', updatedAt: '2026-12-21T00:00:00.000Z', attachments: [{ id: 'att-1', sha256: plainSha }] }];
  const remotePlainRec = { id: 'rec-1', updatedAt: '2026-12-21T00:00:00.000Z', attachments: [{ id: 'att-1', sha256: plainSha, e2eeBlob: { v: 2, format: 'DNE2', cipherSha256: cipherSha } }] };
  const sealedRemote = await cryptoApi.sealRecord(remotePlainRec, pass);
  let pullCount = 0;
  const safeRes = await proto.collectLiveBlobHashesSafe({
    records: localRecords,
    passphrase: pass,
    transport: trans,
    scopeKey: scopeHttps,
    cryptoApi,
    pullFullDelta: async () => { pullCount++; return { records: [sealedRemote] }; }
  });
  assert.equal(pullCount, 1, 'Must hydrate missing E2EE cipher map from server');
  assert.equal(safeRes.unresolvedCount, 0);
  assert.deepEqual([...safeRes.liveHashes], [cipherSha]);
  assert.equal(trans.getE2eeBlobMeta(scopeHttps, plainSha)?.cipherSha256, cipherSha);
  assert.equal(trans.getE2eeBlobMeta(scopeHttps, plainSha)?.format, 'DNE2');

  // 3. Un-synced local attachment lacking remote cipherSha256 -> must fail closed (unresolvedCount=1)
  const localWithUnsynced = [{ id: 'rec-2', updatedAt: '2026-12-21T00:00:00.000Z', attachments: [{ id: 'att-2', sha256: 'c'.repeat(64) }] }];
  const blocked = await proto.collectLiveBlobHashesSafe({
    records: localWithUnsynced,
    passphrase: pass,
    transport: trans,
    scopeKey: scopeHttps,
    cryptoApi,
    pullFullDelta: async () => ({ records: [sealedRemote] })
  });
  assert.equal(blocked.unresolvedCount, 1, 'Must report unresolved attachment so GC refuses to delete');

  // 4. Pre-upload deterministic cipher dedup: direct DNE1 hit & DNE2 -> legacy DNE1 fallback
  const checkedBatches = [];
  const directHit = await proto.resolveExistingEncryptedBlob({
    rawBlob: { size: 1024 },
    enc: { cipherSha256: cipherSha, format: '', cipherBlob: 'blob1' },
    itemPlain: plainSha,
    passphrase: pass,
    cryptoApi,
    checkMissingHashes: async hs => { checkedBatches.push(hs); return new Set(); }
  });
  assert.equal(directHit.exists, true);
  assert.equal(directHit.uploadHash, cipherSha);

  const legacySha = 'd'.repeat(64);
  const legacyHit = await proto.resolveExistingEncryptedBlob({
    rawBlob: { size: 9 * 1024 * 1024 },
    enc: { cipherSha256: 'e'.repeat(64), format: 'DNE2', cipherBlob: 'dne2-blob' },
    itemPlain: plainSha,
    passphrase: pass,
    cryptoApi: { encryptBlob: async (_b, _p, _pl, opts) => ({ cipherSha256: opts?.chunked === false ? legacySha : 'e'.repeat(64), format: '', cipherBlob: 'dne1-blob' }) },
    checkMissingHashes: async hs => hs[0] === legacySha ? new Set() : new Set(hs)
  });
  assert.equal(legacyHit.exists, true, 'Must fall back to legacy DNE1 hash before re-uploading >= 8 MiB file');
  assert.equal(legacyHit.uploadHash, legacySha);
  assert.equal(legacyHit.uploadFormat, '');

  // 5. Fix #1: bumpRecordRevisionForCheckpoint beats remote rev & aligns remote updatedAt
  const recCp = { id: 'rec-cp', updatedAt: '2026-12-20T01:00:00.000Z', syncMeta: { rev: 1 } };
  proto.bumpRecordRevisionForCheckpoint(recCp, { updatedAt: '2026-12-21T02:00:00.000Z', rev: 7 }, 'win-dev');
  assert.equal(recCp.syncMeta.rev, 8, 'Checkpoint rev must advance past remote rev');
  assert.equal(recCp.updatedAt, '2026-12-21T02:00:00.000Z', 'Checkpoint updatedAt must not trail remote updatedAt');

  // 6. Fix #2: openMetaEnvelopeCompat decrypts remoteProfileId first and falls back to legacy localProfileId
  const metaLegacy = await cryptoApi.sealJson({ topics: ['ADC'] }, pass, 'meta:local-id');
  const openedLegacy = await proto.openMetaEnvelopeCompat(metaLegacy, pass, cryptoApi, 'remote-id', 'local-id');
  assert.deepEqual([...openedLegacy.topics], ['ADC']);
  const metaRemote = await cryptoApi.sealJson({ topics: ['PLL'] }, pass, 'meta:remote-id');
  const openedRemote = await proto.openMetaEnvelopeCompat(metaRemote, pass, cryptoApi, 'remote-id', 'local-id');
  assert.deepEqual([...openedRemote.topics], ['PLL']);

  // 7. Fix #3: Wrong E2EE passphrase in hydrateE2eeIndexFromServer must fail fast (not silently swallow!)
  await assert.rejects(
    () => proto.hydrateE2eeIndexFromServer({
      pullFullDelta: async () => ({ records: [sealedRemote] }),
      records: [{ id: 'rec-1', attachments: [{ id: 'a1', sha256: plainSha }] }],
      passphrase: 'WRONG-PASSPHRASE',
      cryptoApi,
      transport: trans,
      scopeKey: 'scope-wrong'
    }),
    err => err?.code === 'E2EE_PASSPHRASE_MISMATCH',
    'Must throw E2EE_PASSPHRASE_MISMATCH when all E2EE records fail decryption'
  );

  // 8. Fix #7: rememberE2eeBlobsBatch persists multiple mappings in a single localStorage write
  let lsWrites = 0;
  const origSet = win.localStorage.setItem;
  win.localStorage.setItem = (k, v) => { lsWrites++; return origSet(k, v); };
  trans.rememberE2eeBlobsBatch('scope-batch', [
    { plain: '1'.repeat(64), cipher: '2'.repeat(64), format: 'DNE2' },
    { plain: '3'.repeat(64), cipher: '4'.repeat(64), format: '' }
  ]);
  win.localStorage.setItem = origSet;
  assert.equal(lsWrites, 1, 'Batch persist must flush localStorage exactly once');
  assert.equal(trans.getE2eeBlobMeta('scope-batch', '1'.repeat(64))?.format, 'DNE2');
  assert.equal(trans.getE2eeBlobMeta('scope-batch', '3'.repeat(64))?.cipherSha256, '4'.repeat(64));

  // 9. r194-01: Empty local DB + remote E2EE record & local trash protection
  const trashSha = 'f'.repeat(64);
  const trashCipher = '9'.repeat(64);
  trans.rememberE2eeBlob(scopeHttps, trashSha, trashCipher, '');
  let emptyPulls = 0;
  const emptySafe = await proto.collectLiveBlobHashesSafe({
    records: [],
    trashRecords: [{ id: 'rec-trash', attachments: [{ id: 'att-t', sha256: trashSha }] }],
    passphrase: pass,
    transport: trans,
    scopeKey: scopeHttps,
    profileId: 'prof-main',
    cryptoApi,
    pullFullDelta: async () => { emptyPulls++; return { cursor: 12, records: [sealedRemote] }; }
  });
  assert.equal(emptyPulls, 1, 'Empty local library must still force pullFullDelta during GC');
  assert.equal(emptySafe.unresolvedCount, 0);
  assert.equal(emptySafe.expectedCursors['prof-main'], 12);
  assert.ok(emptySafe.liveHashes.includes(cipherSha), 'Must protect unpulled remote E2EE attachment');
  assert.ok(emptySafe.liveHashes.includes(trashCipher), 'Must protect local trash attachment');

  // 10. r194-02: Checkpoint concurrent merge preserves remote edits, drops removed attachments, and never resurrects deleted records
  const pushedPayloads = [];
  const appliedLocal = [];
  const attSha = '7'.repeat(64);
  const attCipher = '8'.repeat(64);
  const uploadedByPlain = new Map([[attSha, { v: 1, cipherSha256: attCipher }]]);
  const remoteMetaById = new Map([['r-edit', { updatedAt: '2026-12-21T01:00:00.000Z', rev: 2 }]]);
  const localMap = new Map([
    ['r-edit', { id: 'r-edit', title: 'OLD', body: 'OLD', updatedAt: '2026-12-21T01:00:00.000Z', syncMeta: { rev: 1 }, attachments: [{ id: 'a1', sha256: attSha }] }],
    ['r-del', { id: 'r-del', title: 'DEL', body: 'DEL', updatedAt: '2026-12-21T01:00:00.000Z', syncMeta: { rev: 1 }, attachments: [{ id: 'a2', sha256: attSha }] }]
  ]);
  const pushedDigests = {};
  const cpOut = await proto.mergeAndCommitCheckpointBatch({
    ids: ['r-edit', 'r-del'],
    uploadedByPlain,
    getCursor: () => 5,
    pullOnlyDelta: async () => ({
      cursor: 7,
      records: [{ id: 'r-edit', title: 'REMOTE-NEW', body: 'REMOTE-NEW', updatedAt: '2026-12-21T02:00:00.000Z', syncMeta: { rev: 3, deviceId: 'other' }, attachments: [{ id: 'a1', sha256: attSha }] }],
      tombstones: [{ id: 'r-del', deletedAt: '2026-12-21T02:05:00.000Z', seq: 7 }]
    }),
    pushRecordsDelta: async sealed => { pushedPayloads.push(...sealed); return { cursor: 8, records: [], annotations: [], mdAnnotations: [], tombstones: [] }; },
    getLocalRecord: id => localMap.get(id) || null,
    applyRemoteUpdates: async payload => appliedLocal.push(payload),
    remoteMetaById,
    useE2ee: false,
    passphrase: '',
    cryptoApi,
    scopeKey: '',
    transport: trans,
    deviceId: 'win-dev',
    isProfileActive: () => true,
    recordDigest: r => r.id + ':' + r.title,
    pushedDigests
  });
  assert.equal(cpOut.cursor, 8);
  assert.equal(pushedPayloads.length, 1, 'Deleted record must not be resurrected by checkpoint');
  assert.equal(pushedPayloads[0].title, 'REMOTE-NEW', 'Checkpoint must preserve concurrent remote body/title');
  assert.equal(pushedPayloads[0].attachments[0].e2eeBlob?.cipherSha256, attCipher, 'Checkpoint must merge e2eeBlob into kept attachment');
  assert.deepEqual([...appliedLocal[0].deleteIds], ['r-del'], 'Concurrent deletion must propagate locally');

  // 11. r194-05: hasLocalOnlyMetaForInitialMerge distinguishes empty default device vs real local edits
  const emptySnap = proto.buildMetaSnapshot({ name: '默认用户', role: '', topics: ['文献精读', '核心方法'], folders: [], reading: {} });
  assert.equal(proto.hasLocalOnlyMetaForInitialMerge(emptySnap, { topics: ['fixtureTopic'], folders: [], reading: { f: { page: 7, lastOpened: '2026-10-01T00:00:00Z' } } }), false);
  const richSnap = proto.buildMetaSnapshot({ name: '默认用户', role: '', topics: ['文献精读', 'CustomTopic'], folders: [], reading: { f2: { page: 3, lastOpened: '2026-12-21T00:00:00Z' } } });
  assert.equal(proto.hasLocalOnlyMetaForInitialMerge(richSnap, { topics: ['fixtureTopic'], folders: [], reading: {} }), true);

  // 12. r195-07: checkMissingBlobsBatched splits 4999 / 5000 / 5001 / 10001 hashes safely and aborts cleanly on mid-batch failure
  const makeHashes = n => Array.from({ length: n }, (_, i) => (i + 1).toString(16).padStart(64, '0'));
  for (const count of [4999, 5000, 5001, 10001]) {
    const batchSizes = [];
    ctx.mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.ok(body.hashes.length <= 5000, 'Every /blobs/check batch must stay <= 5000');
      batchSizes.push(body.hashes.length);
      const data = { missing: [body.hashes[0]] };
      return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
    };
    const missing = await trans.checkMissingBlobsBatched('https://mock.invalid', 'tok', 'p1', makeHashes(count));
    assert.equal(batchSizes.reduce((a, b) => a + b, 0), count);
    assert.equal(missing.size, batchSizes.length, `Must merge missing hashes across all batches for n=${count}`);
  }
  let callsBeforeFail = 0;
  ctx.mockFetch = async (_url, _init) => {
    callsBeforeFail++;
    if (callsBeforeFail >= 2) {
      const errObj = { error: 'mid-batch-fail' };
      return { ok: false, status: 400, json: async () => errObj, text: async () => JSON.stringify(errObj) };
    }
    return { ok: true, status: 200, json: async () => ({ missing: [] }), text: async () => JSON.stringify({ missing: [] }) };
  };
  await assert.rejects(
    () => trans.checkMissingBlobsBatched('https://mock.invalid', 'tok', 'p1', makeHashes(3500)),
    err => err.message.includes('mid-batch-fail')
  );

  // 13. Perf lookup cache invalidates when external localStorage value changes
  const extPlain = '5'.repeat(64);
  const extCipher1 = '6'.repeat(64);
  const extCipher2 = '7'.repeat(64);
  trans.rememberE2eeBlob('scope-cache', extPlain, extCipher1, '');
  assert.equal(trans.getE2eeBlobMeta('scope-cache', extPlain)?.cipherSha256, extCipher1);
  const mutated = JSON.parse(win.localStorage.getItem('donote-e2ee-blob-map-v1'));
  mutated['scope-cache'][extPlain] = extCipher2;
  win.localStorage.setItem('donote-e2ee-blob-map-v1', JSON.stringify(mutated));
  trans.invalidateE2eeBlobCache();
  assert.equal(trans.getE2eeBlobMeta('scope-cache', extPlain)?.cipherSha256, extCipher2, 'Cache must reload after invalidation');
}

async function testServerGcAndMetaGuards() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'donote-r194-srv-'));
  const syncStore = await createSyncStore(tempDir);
  const oldIso = new Date(Date.now() - 48 * 3600_000).toISOString();
  const recentIso = new Date().toISOString();
  const shaLiveB = '1'.repeat(64);
  const shaOrphan = '2'.repeat(64);
  const shaUnrefRecent = '3'.repeat(64);
  const shaUploading = '4'.repeat(64);
  const state = {
    syncSpaces: {
      'space-A': { profileId: 'space-A', cursor: 2, records: {}, recordSeq: {}, tombstones: {}, devices: {} },
      'space-B': { profileId: 'space-B', cursor: 3, records: { 'rec-b': { id: 'rec-b', updatedAt: oldIso, e2ee: { v: 1, salt: 's', iv: 'i', ct: 'cipher' } } }, recordSeq: { 'rec-b': 3 }, tombstones: {}, devices: {} }
    },
    syncBlobs: {
      [shaLiveB]: { sha256: shaLiveB, size: 100, storedAt: oldIso, owners: { 'local-owner': true } },
      [shaOrphan]: { sha256: shaOrphan, size: 200, storedAt: oldIso, owners: { 'local-owner': true } },
      [shaUnrefRecent]: { sha256: shaUnrefRecent, size: 300, storedAt: oldIso, unreferencedAt: recentIso, owners: { 'local-owner': true } },
      [shaUploading]: { sha256: shaUploading, size: 400, storedAt: oldIso, owners: { 'local-owner': true } }
    }
  };
  const uploadSessionDir = path.join(syncStore.syncDir, 'uploads', 'a'.repeat(32));
  await fs.mkdir(uploadSessionDir, { recursive: true });
  await fs.writeFile(path.join(uploadSessionDir, 'meta.json'), JSON.stringify({ sha256: shaUploading }));

  const callRoute = async (route, body, who = { role: 'owner' }) => {
    let replyData;
    await handleSyncV1({
      req: { method: 'POST', headers: {} }, res: {}, url: new URL('http://127.0.0.1' + route), route, who,
      owner: () => {}, fail: (msg, status = 400) => Object.assign(new Error(msg), { status }),
      identifier: s => typeof s === 'string' && s.length > 0, bounded: (s, n) => typeof s === 'string' && s.length <= n,
      jsonBody: async () => body, transact: async fn => fn(state), getState: () => state, log: () => {}, syncStore,
      reply: data => { replyData = data; }
    });
    return replyData;
  };

  try {
    // 1. Uncovered E2EE space-B -> dryRun blocked & real delete rejected with 409
    const dryBlocked = await callRoute('/api/sync/v1/blobs/gc', { liveHashes: [], dryRun: true, graceHours: 24, coveredProfiles: ['space-A'], expectedCursors: { 'space-A': 2 } });
    assert.equal(dryBlocked.blocked, true);
    assert.equal(dryBlocked.reclaimableCount, 0);
    await assert.rejects(() => callRoute('/api/sync/v1/blobs/gc', { liveHashes: [], dryRun: false, graceHours: 24 }), err => err.status === 409);

    // 2. Stale cursor -> blocked
    const staleCursor = await callRoute('/api/sync/v1/blobs/gc', { liveHashes: [shaLiveB], dryRun: true, graceHours: 24, coveredProfiles: ['space-A', 'space-B'], expectedCursors: { 'space-A': 2, 'space-B': 1 } });
    assert.equal(staleCursor.blocked, true);

    // 3. Complete valid scope -> protects shaLiveB, shaUploading, shaUnrefRecent; reclaims only shaOrphan
    const fullDry = await callRoute('/api/sync/v1/blobs/gc', { liveHashes: [shaLiveB], dryRun: true, graceHours: 24, coveredProfiles: ['space-A', 'space-B'], expectedCursors: { 'space-A': 2, 'space-B': 3 } });
    assert.equal(fullDry.blocked, false);
    assert.equal(fullDry.reclaimableCount, 1);
    assert.equal(fullDry.reclaimableBytes, 200);

    const fullDel = await callRoute('/api/sync/v1/blobs/gc', { liveHashes: [shaLiveB], dryRun: false, graceHours: 24, coveredProfiles: ['space-A', 'space-B'], expectedCursors: { 'space-A': 2, 'space-B': 3 } });
    assert.equal(fullDel.deletedCount, 1);
    assert.equal(Boolean(state.syncBlobs[shaOrphan]), false);
    assert.equal(Boolean(state.syncBlobs[shaLiveB]), true);
    assert.equal(Boolean(state.syncBlobs[shaUnrefRecent]), true);
    assert.equal(Boolean(state.syncBlobs[shaUploading]), true);

    // 4. Server metaEnvelope guard: sinceSeq=0 cannot blind-overwrite existing cloud metaEnvelope
    const env1 = { v: 1, salt: 's1', iv: 'i1', ct: 'cloud-meta-v1' };
    const env2 = { v: 1, salt: 's2', iv: 'i2', ct: 'empty-client-overwrite' };
    const env3 = { v: 1, salt: 's3', iv: 'i3', ct: 'merged-meta-v2' };
    const r1 = await callRoute('/api/sync/v1/delta', { profileId: 'space-M', deviceId: 'dev1', deviceName: 'D1', sinceSeq: 0, metaEnvelope: { updatedAt: '2026-10-01T00:00:00Z', e2ee: env1 } });
    assert.equal(r1.metaAccepted, true);
    assert.equal(r1.metaSeq, 1);

    const r2 = await callRoute('/api/sync/v1/delta', { profileId: 'space-M', deviceId: 'dev2', deviceName: 'D2', sinceSeq: 0, metaEnvelope: { updatedAt: '2026-12-21T00:00:00Z', e2ee: env2 } });
    assert.equal(r2.metaAccepted, false, 'sinceSeq=0 must not blind-overwrite existing cloud metaEnvelope');
    assert.deepEqual(r2.metaEnvelope.e2ee, env1, 'Server must return original cloud metaEnvelope');

    const r3 = await callRoute('/api/sync/v1/delta', { profileId: 'space-M', deviceId: 'dev2', deviceName: 'D2', sinceSeq: 1, metaEnvelope: { updatedAt: '2026-12-21T00:01:00Z', baseMetaSeq: 1, e2ee: env3 } });
    assert.equal(r3.metaAccepted, true, 'Merged meta with matching baseMetaSeq must succeed');
    assert.deepEqual(state.syncSpaces['space-M'].metaEnvelope.e2ee, env3);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

await testDeterministicIdempotentCrdt();
await testCrossAccountBlobIsolation();
await testBaseSeqAndStorageLimits();
await testE2eeScopeAndSafeOrphanGc();
await testServerGcAndMetaGuards();
console.log('PASS test-sync-and-crdt: CRDT + 403 isolation + baseSeq-409 + 413/507 + r194 GC/checkpoint/meta guards verified');
