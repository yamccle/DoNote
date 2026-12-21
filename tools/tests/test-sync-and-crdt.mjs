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
}

await testDeterministicIdempotentCrdt();
await testCrossAccountBlobIsolation();
await testBaseSeqAndStorageLimits();
await testE2eeScopeAndSafeOrphanGc();
console.log('PASS test-sync-and-crdt: CRDT + 403 isolation + baseSeq-409 + 413/507 + URL-independent E2EE GC guard verified');
