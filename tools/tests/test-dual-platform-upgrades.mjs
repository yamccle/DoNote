/**
 * [INPUT]: 加载 deploy/sync-server/sync-v1.mjs、work/analog-notes/public 核心脚本与无头 Edge 浏览器实例。
 * [OUTPUT]: 端到端验证五项双端升级：1) sync-v1 Phase 2 密文指纹回填 + callerDeviceId 真实拦截 + profile/usage/achievements 元数据同步；2) PDF 多笔画无损协议与历史 10 笔碎片按页折叠；3) MD/PPT 伴生配图隐藏与纯图/PDF 截图防误伤；4) 用户名/在线时长/登录天数/XP/成就卡片 CRDT 合并防重复累加；5) 空间工作台彻底移除与旧偏好平滑回退。
 * [POS]: 回归测试套件，保障 Windows 与 Apple 协议长期同构。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSyncStore, handleSyncV1 } from '../../deploy/sync-server/sync-v1.mjs';

const require = createRequire(import.meta.url);
function loadPlaywright() {
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try { return require('playwright'); }
  catch { return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright'); }
}
const { chromium } = loadPlaywright();

const ROOT = resolve(import.meta.dirname, '../..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2'
};

// ── 1. Verify sync-v1.mjs: Phase 2 backfill, callerDeviceId string fix, and profile/usage/achievements sync ──
async function testSyncV1Server() {
  const tmpDir = await mkdtemp(join(tmpdir(), 'donote-sync-v1-test-'));
  let server;
  try {
    const syncStore = await createSyncStore(tmpDir);
    const state = { syncSpaces: {}, logs: [] };
    const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
    const identifier = v => typeof v === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(v);
    const bounded = (v, max, nonEmpty = false) => typeof v === 'string' && v.length <= max && (!nonEmpty || v.trim().length > 0);
    const jsonBody = async req => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    };
    const transact = async fn => fn(state);
    const log = (s, actor, event, detail) => s.logs.push({ actor, event, detail });

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const reply = (data, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      };
      try {
        await handleSyncV1({
          req, res, url, route: url.pathname, who: { owner: true }, owner: () => {},
          fail, identifier, bounded, jsonBody, transact, getState: () => state, log, syncStore, reply
        });
      } catch (err) {
        reply({ ok: false, error: err.message }, err.status || 500);
      }
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, body, headers = {}) => fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
    }).then(async r => ({ status: r.status, body: await r.json() }));

    // 1a. Phase 1 record without cipherSha256, then Phase 2 same timestamp & same rev with cipherSha256
    const ts = '2026-12-17T08:00:00.000Z';
    const recP1 = { id: 'rec-sf-1', type: 'study', title: '源跟随器', updatedAt: ts, syncMeta: { rev: 1, deviceId: 'dev-win-1' }, attachments: [{ id: 'a1', name: 'fig01.png', sha256: 'a'.repeat(64) }] };
    const r1 = await post('/api/sync/v1/delta', { profileId: 'p1', deviceId: 'dev-win-1', deviceName: 'WinPC', sinceSeq: 0, records: [recP1] });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.accepted, 1);

    const recP2 = { ...recP1, attachments: [{ id: 'a1', name: 'fig01.png', sha256: 'a'.repeat(64), e2eeBlob: { v: 2, format: 'DNE2', cipherSha256: 'b'.repeat(64) } }] };
    const r2 = await post('/api/sync/v1/delta', { profileId: 'p1', deviceId: 'dev-win-1', deviceName: 'WinPC', sinceSeq: r1.body.cursor, records: [recP2] });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.accepted, 1, 'Same-device Phase 2 cipherSha256 backfill must be accepted (isNewerRevision >=)');
    assert.equal(state.syncSpaces.p1.records['rec-sf-1'].attachments[0].e2eeBlob.cipherSha256, 'b'.repeat(64));

    // 1b. Profile, usage, achievements sync in delta
    const r3 = await post('/api/sync/v1/delta', {
      profileId: 'p1', deviceId: 'dev-win-1', deviceName: 'WinPC', sinceSeq: 0,
      profile: { name: '洋仔', role: '模拟IC', updatedAt: ts },
      usage: { days: { '2026-12-16': 45 }, focusMinutes: 45, byDevice: { 'dev-win-1': { focusMinutes: 45, days: { '2026-12-16': 45 } } }, updatedAt: ts },
      achievements: { unlocked: { 'analog-v1': ts, 'scholar-first-doc': ts }, updatedAt: ts }
    });
    assert.equal(r3.body.profile?.name, '洋仔');
    assert.equal(r3.body.usage?.focusMinutes, 45);
    assert.equal(r3.body.achievements?.unlocked?.['analog-v1'], ts);

    // 1c. Revoke dev-ipad-1 and verify X-DoNote-Device-Id returns 401 DEVICE_REVOKED (callerDeviceId must return string, not boolean true!)
    const revRes = await post('/api/sync/v1/devices/revoke', { profileId: 'p1', deviceId: 'dev-ipad-1', actorDeviceId: 'dev-win-1' });
    assert.equal(revRes.status, 200);
    const kicked = await fetch(base + '/api/sync/v1/status?profileId=p1', { headers: { 'X-DoNote-Device-Id': 'dev-ipad-1' } });
    assert.equal(kicked.status, 401, 'Revoked device must receive 401 DEVICE_REVOKED (callerDeviceId string fix)');
    const kickedJson = await kicked.json();
    assert.equal(kickedJson.code, 'DEVICE_REVOKED');
    const healthy = await fetch(base + '/api/sync/v1/status?profileId=p1', { headers: { 'X-DoNote-Device-Id': 'dev-win-1' } });
    assert.equal(healthy.status, 200, 'Non-revoked device must remain 200');
  } finally {
    if (server) await new Promise(r => server.close(r));
    await rm(tmpDir, { recursive: true, force: true });
  }
}

// ── 2. Verify Windows desktop workspace E2E in real Edge browser ──
async function testWindowsWorkspaceE2E() {
  const workspaceDir = await mkdtemp(join(tmpdir(), 'donote-r185-ws-'));
  let browser;
  try {
    execFileSync(process.execPath, [join(ROOT, 'work/analog-notes/scripts/build-desktop-workspace.mjs'), workspaceDir], { cwd: ROOT, stdio: 'pipe' });
    browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });
    const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' });
    const ORIGIN = 'https://yams-one.example';
    await context.route(ORIGIN + '/**', async route => {
      const u = new URL(route.request().url());
      const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
      const target = resolve(workspaceDir, rel);
      if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
      try {
        await route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body: await readFile(target) });
      } catch {
        await route.fulfill({ status: 404, body: 'Not found' });
      }
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('donote-ui-style', 'spatial'); });
    await page.goto(ORIGIN + '/index.html');
    await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

    const res = await page.evaluate(() => {
      // A. Spatial removal & legacy fallback
      const uiStyle = document.documentElement.dataset.uiStyle;
      const hasSpatialShell = typeof window.DoNoteSpatialShell !== 'undefined';
      const hasUiStyleSelect = Boolean(document.getElementById('desktopUiStyle'));

      // B. PDF multi-stroke lossless preservation + legacy 10-stroke page aggregation
      const legacy10 = Array.from({ length: 10 }, (_, i) => ({
        id: `ann-leg-${i + 1}`, kind: 'pen', page: 9,
        quote: `Apple Pencil 笔迹 (P.9 · #${i + 1})`, note: '', color: '#f3a35c',
        rects: [], points: [[0.1, 0.1], [0.2, 0.2]], createdAt: '2026-12-17T01:00:00.000Z'
      }));
      const page12Multi = {
        id: 'pen-p12', kind: 'pen', page: 12, quote: '', note: '', color: '#7eb6f3',
        rects: [], points: [],
        strokes: [
          { color: '#7eb6f3', width: 2.8, points: [[0.2, 0.2], [0.4, 0.4]] },
          { color: '#f3a35c', width: 3.0, points: [[0.5, 0.5], [0.6, 0.6]] }
        ],
        strokeCount: 2, pkDrawingBase64: 'UEtEUkFX', pkCanvasWidth: 612, pkCanvasHeight: 792,
        createdAt: '2026-12-17T02:00:00.000Z'
      };
      const hl = {
        id: 'ann-hl-1', kind: 'highlight', page: 9, quote: 'PSRR improves by 20 dB', note: '关键结论', color: '#f4d03f',
        rects: [[0.1, 0.2, 0.3, 0.04]], points: [], createdAt: '2026-12-17T03:00:00.000Z'
      };
      const checked = checkedAnnotations([...legacy10, page12Multi, hl]);
      const p12Checked = checked.find(x => x.id === 'pen-p12');
      const aggDefault = aggregatePdfSidebarMarks(checked, '');
      const aggPenOnly = aggregatePdfSidebarMarks(checked, 'pen');

      // C. MD & PPT companion image hiding + pure image / PDF screenshot protection
      const mdRec = {
        id: 'r-md', type: 'study', title: '源跟随器对比',
        body: '![fig2](fig02.png)', bodyHtml: '',
        attachments: [
          { id: 'doc-md', name: '源跟随器对比.md', mime: 'text/markdown', size: 1200, sourcePath: 'sf/源跟随器对比.md' },
          { id: 'f1', name: 'fig01.png', mime: 'image/png', size: 1000, inlineImage: true, companionOf: 'doc-md', sourcePath: 'sf/fig01.png' },
          { id: 'f2', name: 'fig02.png', mime: 'image/png', size: 1000, sourcePath: 'sf/figs/fig02.png' }
        ]
      };
      const pptRec = {
        id: 'r-ppt', type: 'resource', title: 'LDO 讲义', body: '', bodyHtml: '',
        attachments: [
          { id: 'doc-ppt', name: 'ldo.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 5000, sourcePath: 'ldo/ldo.pptx' },
          { id: 'pimg1', name: 'slide1.png', mime: 'image/png', size: 900, inlineImage: true, companionOf: 'doc-ppt' }
        ]
      };
      const pureImgRec = {
        id: 'r-img', type: 'study', title: '原理图照片', body: '', bodyHtml: '',
        attachments: [{ id: 'solo', name: 'board.png', mime: 'image/png', size: 2048 }]
      };
      const pdfSnapRec = {
        id: 'r-pdf', type: 'paper', title: '论文摘录', body: '', bodyHtml: '',
        attachments: [
          { id: 'doc-pdf', name: 'paper.pdf', mime: 'application/pdf', size: 9000 },
          { id: 'snap', name: '第3页图表.png', mime: 'image/png', size: 2048 }
        ]
      };
      const pMd = partitionRecordAttachments(mdRec);
      const pPpt = partitionRecordAttachments(pptRec);
      const pPure = partitionRecordAttachments(pureImgRec);
      const pPdf = partitionRecordAttachments(pdfSnapRec);

      // D. Usage & Achievements CRDT sync
      const prof = activeProfile();
      window.DoNoteUsage.mergeFromSync(prof, {
        days: { '2026-12-15': 40, '2026-12-16': 60 },
        focusMinutes: 100,
        byDevice: { 'dev-win': { focusMinutes: 100, days: { '2026-12-15': 40, '2026-12-16': 60 } } }
      });
      window.DoNoteUsage.mergeFromSync(prof, {
        days: { '2026-12-16': 25, '2026-12-17': 30 },
        focusMinutes: 55,
        byDevice: { 'dev-ipad': { focusMinutes: 55, days: { '2026-12-16': 25, '2026-12-17': 30 } } }
      });
      const focusAfterTwo = window.DoNoteUsage.getTotalFocusMinutes(prof);
      // Re-merge same payloads: must NOT double count
      window.DoNoteUsage.mergeFromSync(prof, {
        days: { '2026-12-16': 25, '2026-12-17': 30 },
        focusMinutes: 55,
        byDevice: { 'dev-ipad': { focusMinutes: 55, days: { '2026-12-16': 25, '2026-12-17': 30 } } }
      });
      const focusAfterRemerge = window.DoNoteUsage.getTotalFocusMinutes(prof);
      const achAdded = window.DoNoteAchievements.mergeUnlockedFromSync(prof, {
        'analog-v1': '2026-12-01T00:00:00.000Z',
        'time-days-7': '2026-12-10T00:00:00.000Z'
      });
      const unlockedKeys = Object.keys(window.DoNoteAchievements.exportUnlockedMap(prof));
      const scholar = window.DoNoteScholar.getStats();

      return {
        uiStyle, hasSpatialShell, hasUiStyleSelect,
        p12Strokes: p12Checked?.strokes?.length, p12Pk: p12Checked?.pkDrawingBase64, p12W: p12Checked?.pkCanvasWidth,
        aggDefaultEntries: aggDefault.entries.length, aggDefaultHiddenPages: aggDefault.hiddenPenPages, aggDefaultHiddenStrokes: aggDefault.hiddenPenStrokes,
        aggPenEntries: aggPenOnly.entries.filter(e => e.isPenGroup).length,
        pMd: [pMd.primaryFiles.length, pMd.companionImages.length],
        pPpt: [pPpt.primaryFiles.length, pPpt.companionImages.length],
        pPure: [pPure.primaryFiles.length, pPure.companionImages.length],
        pPdf: [pPdf.primaryFiles.length, pPdf.companionImages.length],
        focusAfterTwo, focusAfterRemerge, achAdded, unlockedKeys, scholarExp: scholar.exp, scholarAch: scholar.unlockedAch
      };
    });

    assert.equal(res.uiStyle, 'classic', 'Old spatial preference must auto-fallback to classic');
    assert.equal(res.hasSpatialShell, false, 'DoNoteSpatialShell must be completely removed');
    assert.equal(res.hasUiStyleSelect, false, '#desktopUiStyle must be removed');
    assert.equal(res.p12Strokes, 2, 'checkedAnnotations must preserve strokes[]');
    assert.equal(res.p12Pk, 'UEtEUkFX', 'checkedAnnotations must preserve pkDrawingBase64');
    assert.equal(res.p12W, 612, 'checkedAnnotations must preserve pkCanvasWidth');
    assert.equal(res.aggDefaultEntries, 1, 'Default sidebar shows only 1 semantic highlight card, not 10 Pencil stroke cards');
    assert.equal(res.aggDefaultHiddenPages, 2, 'Pure pen marks on P.9 and P.12 folded into 2 pages');
    assert.equal(res.aggDefaultHiddenStrokes, 12, 'Folded count sums 10 legacy + 2 multi-stroke = 12 strokes');
    assert.equal(res.aggPenEntries, 2, 'Pen filter aggregates 10 legacy P.9 + P.12 into exactly 2 page cards');
    assert.deepEqual(res.pMd, [1, 2], 'MD hides both explicit inlineImage and legacy referenced/same-dir images');
    assert.deepEqual(res.pPpt, [1, 1], 'PPTX hides companion images');
    assert.deepEqual(res.pPure, [1, 0], 'Pure image record must NOT be hidden');
    assert.deepEqual(res.pPdf, [2, 0], 'PDF + screenshot attachment must NOT be hidden');
    assert.ok(res.focusAfterTwo >= 155, 'CRDT merge sums per-device minutes (100 + 55)');
    assert.equal(res.focusAfterRemerge, res.focusAfterTwo, 'Re-merging same device usage must be idempotent (zero double count)');
    assert.equal(res.achAdded, true);
    assert.ok(res.unlockedKeys.includes('analog-v1') && res.unlockedKeys.includes('time-days-7'));
    assert.ok(res.scholarAch >= 2 && res.scholarExp >= 160);
    assert.deepEqual(pageErrors, [], 'Zero uncaught page errors expected: ' + pageErrors.join('; '));
  } finally {
    if (browser) await browser.close();
    await rm(workspaceDir, { recursive: true, force: true });
  }
}

await testSyncV1Server();
await testWindowsWorkspaceE2E();
console.log('PASS test-dual-platform-upgrades: ALL 5 dual-platform workstreams verified end-to-end with 0 errors!');
