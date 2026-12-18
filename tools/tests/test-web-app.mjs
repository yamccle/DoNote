/**
 * [INPUT]: 导入 web/app/scripts/{crypto,sync-client,session-store,ui-views,md-resources}.js 与 web/site/releases.json。
 * [OUTPUT]: 验证零知识加解密、metaEnvelope 学者成长同步、annotation-base-seq-v1 409 合并重试、413/507 非重试限额拦截、离线网页 v2 配图解析与三层语义色彩归类。
 * [POS]: tools/tests/ Web 端专属回归门禁测试脚本，零外部依赖可直接经 Node 22 运行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

// Minimal browser globals for pure-Node execution of web/app ESM modules
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => { memStorage.set(k, String(v)); },
  removeItem: (k) => { memStorage.delete(k); }
};
globalThis.sessionStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};
if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { value: { platform: 'NodeTest' }, configurable: true });

const cryptoMod = await import('../../web/app/scripts/crypto.js');
const syncMod = await import('../../web/app/scripts/sync-client.js');
const storeMod = await import('../../web/app/scripts/session-store.js');
const viewsMod = await import('../../web/app/scripts/ui-views.js');
const mdResMod = await import('../../web/app/scripts/md-resources.js');

// 1. Crypto E2EE round-trip (record + metaEnvelope + DNE2 header)
const pass = 'DoNote-Test-Passphrase-2026!';
const sampleRec = { id: 'r-web-1', type: 'resource', title: 'SINAD 与 ENOB 笔记', body: 'Hello $V_{in}$' };
const sealedRec = await cryptoMod.sealRecord(sampleRec, pass);
assert.ok(sealedRec.e2ee && !sealedRec.body, 'sealRecord must encrypt body');
const openedRec = await cryptoMod.openRecord(sealedRec, pass);
assert.equal(openedRec.title, sampleRec.title);
assert.equal(openedRec.body, sampleRec.body);

const authHash = await cryptoMod.deriveWebAuthHash('alice', pass);
assert.match(authHash, /^[0-9a-f]{64}$/, 'deriveWebAuthHash must return 64-hex SHA-256');

const plainBytes = new TextEncoder().encode('DNE2 streaming verification payload'.repeat(32));
const plainBlob = new Blob([plainBytes], { type: 'text/plain' });
const plainSha = await cryptoMod.sha256Hex(plainBlob);
const dne2Res = await cryptoMod.encryptBlobDne2(plainBlob, pass, plainSha);
const dne2Head = cryptoMod.parseDne2Header(new Uint8Array(await dne2Res.cipherBlob.slice(0, cryptoMod.DNE2_HEADER_BYTES).arrayBuffer()));
assert.ok(dne2Head && dne2Head.plainSize === plainBytes.byteLength, 'DNE2 header round-trip must preserve plainSize');
const decBlob = await cryptoMod.decryptBlob(dne2Res.cipherBlob, pass, 'text/plain');
assert.equal(await decBlob.text(), new TextDecoder().decode(plainBytes));

// 2. SyncClient: metaEnvelope scholar growth + annotation-base-seq-v1 409 retry + 413/507 handling
const sealedMeta = await cryptoMod.sealJson({
  topics: ['模拟IC'],
  folders: [{ id: 'f1', name: 'ADC' }],
  reading: {},
  profile: { name: '洋', role: '模拟IC设计', updatedAt: '2026-12-18T10:00:00Z' },
  usage: { days: { '2026-12-17': 1, '2026-12-18': 1 }, focusMinutes: 185, byDevice: { win: { focusMinutes: 240, days: { '2026-12-16': 1 } } } },
  achievements: { unlocked: { 'scholar-first-doc': '2026-12-16', 'scholar-annotator': '2026-12-18' } }
}, pass, 'meta:p1');

const sealedRemoteAnn = await cryptoMod.sealJson({
  marks: [{ id: 'm-remote', text: '远端高亮', color: 'yellow' }],
  tombstones: []
}, pass, 'ann:file-1');

let annPushCount = 0;
let lastPushedBaseSeq = null;
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const s = String(url);
  if (s.includes('/api/sync/v1/status')) {
    return new Response(JSON.stringify({
      ok: true, profileId: 'p1', e2eeActive: true,
      capabilities: ['delta-v1', 'annotation-base-seq-v1']
    }), { status: 200 });
  }
  if (s.includes('/api/sync/v1/delta')) {
    const body = JSON.parse(init.body || '{}');
    if (body.annotations?.length) {
      annPushCount++;
      lastPushedBaseSeq = body.annotations[0].baseSeq;
      if (annPushCount === 1) {
        return new Response(JSON.stringify({ error: '批注版本已更新，请先拉取并合并后重试。' }), { status: 409 });
      }
      return new Response(JSON.stringify({
        cursor: 12,
        annotations: [{ fileId: 'file-1', serverSeq: 9, e2ee: body.annotations[0].e2ee }]
      }), { status: 200 });
    }
    if (body.sinceSeq === 0) {
      return new Response(JSON.stringify({
        cursor: 10,
        e2eeActive: true,
        metaEnvelope: { e2ee: sealedMeta },
        records: [sealedRec],
        annotations: [{ fileId: 'file-1', serverSeq: 7, e2ee: sealedRemoteAnn }],
        mdAnnotations: [],
        tombstones: []
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      cursor: 11,
      records: [],
      annotations: [{ fileId: 'file-1', serverSeq: 8, e2ee: sealedRemoteAnn }],
      mdAnnotations: [],
      tombstones: []
    }), { status: 200 });
  }
  return new Response('Not Found', { status: 404 });
};

try {
  const client = new syncMod.SyncClient({ baseUrl: 'https://sync.donote.top', token: 'tok', passphrase: pass, profileId: 'p1' });
  const initRes = await client.connectAndPull();
  assert.equal(initRes.profile?.name, '洋');
  assert.equal(client.annotationSeqs.get('ann:file-1'), 7);

  const summary = storeMod.computeScholarSummary({
    profile: initRes.profile, usage: initRes.usage, achievements: initRes.achievements, records: initRes.records
  });
  assert.equal(summary.activeDays, 3, 'Must merge active days across usage.days and byDevice');
  assert.equal(summary.focusMinutes, 240, 'Must take max of focusMinutes and byDevice sum');
  assert.equal(summary.unlockedCount, 2);

  // Trigger 409 -> pull -> merge -> retry with updated baseSeq = 8
  const pushRes = await client.pushAnnotationBundle('pdf', 'file-1', {
    marks: [{ id: 'm-local', text: '本地批注', color: 'blue' }],
    tombstones: []
  });
  assert.equal(annPushCount, 2, '409 must trigger pull-merge-retry once');
  assert.equal(lastPushedBaseSeq, 8, 'Retry must carry refreshed serverSeq=8 as baseSeq');
  assert.equal(pushRes.bundle.marks.length, 2, 'Merged bundle must preserve both remote and local marks');
  assert.equal(client.annotationSeqs.get('ann:file-1'), 9);

  // Test 413 and 507 noRetry semantics
  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 413 });
  await assert.rejects(
    () => client.pushRecord(sampleRec),
    (err) => err.status === 413 && err.noRetry === true && storeMod.formatSyncError(err).includes('25 GiB')
  );
  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 507 });
  await assert.rejects(
    () => client.pushRecord(sampleRec),
    (err) => err.status === 507 && err.noRetry === true && storeMod.formatSyncError(err).includes('5 GiB')
  );
} finally {
  globalThis.fetch = origFetch;
}

// 3. Semantic file tones, scholar card, offline Web v2 asset visibility & assetKey parsing
const webRec = {
  id: 'rec-web-v2',
  type: 'resource',
  title: '了解 SINAD 与 ENOB',
  webArticle: { schemaVersion: 2, url: 'https://mp.weixin.qq.com/s/demo', offlineStatus: 'complete' },
  webAnnotations: [{ id: 'wa-1', quote: 'ENOB = (SINAD - 1.76) / 6.02', note: '核心公式' }],
  attachments: [
    { id: 'att-art', name: '网页正文.html', mime: 'text/html', size: 12000, webRole: 'article' },
    { id: 'att-snap', name: '原网页快照.html', mime: 'text/html', size: 22000, webRole: 'snapshot' },
    { id: 'att-img1', name: 'img-a1.png', mime: 'image/png', size: 9000, webRole: 'asset', assetKey: '0123456789abcdef' }
  ]
};
assert.equal(viewsMod.detectRecordFileTone(webRec), 'web');
assert.equal(viewsMod.detectRecordFileTone({ attachments: [{ name: 'paper.pdf', mime: 'application/pdf' }] }), 'pdf');
assert.equal(viewsMod.detectRecordFileTone({ attachments: [{ name: 'deck.pptx' }] }), 'ppt');
assert.equal(viewsMod.detectRecordFileTone({ attachments: [{ name: 'notes.md' }] }), 'md');
assert.equal(viewsMod.detectRecordFileTone({ attachments: [{ name: 'clip.mp4' }] }), 'video');
assert.equal(viewsMod.detectRecordFileTone({ body: 'plain' }), 'note');

const inspHtml = viewsMod.renderInspectorHtml(webRec, {
  activeAttKey: '', unlockedAttKeys: new Set(), annotations: new Map(), mdAnnotations: new Map()
});
assert.ok(inspHtml.includes('已隐藏 1 张网页/文档内嵌配图'), 'webRole=asset image must fold into hidden companion block');
assert.ok(inspHtml.includes('ENOB = (SINAD - 1.76) / 6.02'), 'webAnnotations must display in synced annotations panel');

const part = viewsMod.partitionRecordAttachments(webRec);
assert.equal(part.primaryEntries.length, 2, 'article and snapshot must stay in primaryEntries');
assert.equal(part.companionEntries.length, 1, 'webRole=asset must be partitioned into companionEntries');
assert.equal(viewsMod.countRecordAnnotations(webRec, { annotations: new Map(), mdAnnotations: new Map() }), 1);

const assetKeys = mdResMod.collectWebAssetKeys('<p><img data-web-asset="0123456789abcdef"><img data-web-asset="fedcba9876543210"><img data-web-asset="0123456789abcdef"></p>');
assert.deepEqual(assetKeys, ['0123456789abcdef', 'fedcba9876543210']);

assert.equal(storeMod.nextColorCodingMode('subtle'), 'balanced');
assert.equal(storeMod.nextColorCodingMode('balanced'), 'vivid');
assert.equal(storeMod.nextColorCodingMode('vivid'), 'subtle');

// 4. Verify web/site/releases.json matches runtime-lock.json
const lock = JSON.parse(readFileSync(path.join(repoRoot, 'docs/releases/runtime-lock.json'), 'utf8'));
const siteRel = JSON.parse(readFileSync(path.join(repoRoot, 'web/site/releases.json'), 'utf8'));
assert.equal(siteRel.latestTag, lock.latestRelease.revision);
assert.equal(siteRel.latestVersion, lock.latestRelease.version);

console.log('PASS web-app regression: crypto, scholar-sync, baseSeq-409, 413/507, webArticle-v2 & semantic-colors verified');
