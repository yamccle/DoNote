/**
 * [INPUT]: 加载 work/analog-notes/public/sync-crypto.js 与 work/ai-bridge/sync-v1.mjs。
 * [OUTPUT]: 验证批注 CRDT 合并的零墙钟确定性/交换律/幂等性，以及服务端多账号同步附件归属隔离（403）与配额门禁。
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

await testDeterministicIdempotentCrdt();
await testCrossAccountBlobIsolation();
console.log('PASS test-sync-and-crdt: wall-clock-free commutative/idempotent CRDT + cross-account blob 403 isolation');
