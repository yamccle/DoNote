/**
 * [INPUT]: 接收桌面工作台目录，启动回环 Mock LLM 流服务与无头 Edge 浏览器。
 * [OUTPUT]: 端到端验证新一代空间工作台（Spatial Workspace）：两档风格架构切换与旧 atelier-glass 平滑回退、顶部多标签条、Neo-Bento 首页、OmniBar 直发 AG-UI 停靠分屏与 HITL 审批、划词直通工坊及无损切回经典模式。
 * [POS]: 空间工作台架构与 UI 革新专项回归门禁。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const workspaceDir = resolve(process.argv[2] || 'work/analog-notes/public');
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8'
};

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try { return require('playwright'); }
  catch {
    return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright');
  }
}
const { chromium } = loadPlaywright();

function createMockLlm() {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    for await (const _ of req) { /* drain */ }
    const reply = '空间工作台多步实证对比已完成 [E1]。\n\n```donote-patch\n' + JSON.stringify({
      kind: 'record-draft',
      title: '空间工作台对比摘要',
      body: '基于 [E1] 提炼的双尾比较器低回踢噪声特性。',
      tags: ['空间工作台']
    }) + '\n```';
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  return new Promise(resolveServer => {
    server.listen(0, '127.0.0.1', () => resolveServer({ server, port: server.address().port }));
  });
}

const mockLlm = await createMockLlm();
const llmBase = `http://127.0.0.1:${mockLlm.port}/v1`;
const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });

try {
  const ctx = await browser.newContext({ viewport: { width: 1380, height: 880 }, serviceWorkers: 'block' });
  await ctx.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try {
      const body = await readFile(target);
      await route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body });
    } catch {
      if (rel === 'index.html') {
        try {
          const fallback = await readFile(resolve(workspaceDir, 'notebook.html'));
          await route.fulfill({ status: 200, headers: { 'Content-Type': MIME['.html'] }, body: fallback });
          return;
        } catch {}
      }
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // Seed a sample document & configure mock LLM
  await page.evaluate(async ({ llmBaseUrl }) => {
    const pid = appState.activeId;
    const pdfFileId = crypto.randomUUID();
    const pdfRecId = crypto.randomUUID();
    const now = new Date().toISOString();
    const pdfBlob = new Blob(['%PDF-1.4\n%spatial'], { type: 'application/pdf' });
    await put({
      id: pdfRecId, type: 'resource', title: 'Spatial Workbench Test Paper',
      author: 'DoNote Lab', reference: 'ISSCC', url: '', body: '',
      date: today(), tags: ['ADC'], status: '在读', pinned: false,
      attachments: [{ id: pdfFileId, name: 'spatial-test.pdf', mime: 'application/pdf', size: pdfBlob.size, addedAt: now }]
    }, [{ key: fileKey(pid, pdfFileId), blob: pdfBlob }]);
    await putWorkspaceForFile(pid, pdfFileId, pdfIndexPrefix(pid, pdfFileId) + '00000001', {
      start: 1, end: 1, totalPages: 1, failedPages: [], emptyPages: [],
      pages: [{ n: 1, text: 'Double-tail dynamic comparator reduces kickback noise and achieves 76.4 dB SNDR.' }]
    });
    aiCredentials.set(pid, { base: llmBaseUrl, model: 'mock-spatial', key: 'k', hasKey: true, hostProxy: false });
  }, { llmBaseUrl: llmBase });

  // 0. Verify legacy 'atelier-glass' smoothly migrates to 'classic'
  await page.evaluate(() => {
    localStorage.setItem('donote-ui-style', 'atelier-glass');
    window.DoNoteAppearance.applyUiStyle('atelier-glass', false);
  });
  const migratedStyle = await page.evaluate(() => ({
    attr: document.documentElement.dataset.uiStyle,
    stored: localStorage.getItem('donote-ui-style')
  }));
  assert.equal(migratedStyle.attr, 'classic');
  assert.equal(migratedStyle.stored, 'classic');

  // 1. Switch to Spatial Workspace mode
  await page.evaluate(() => window.DoNoteAppearance.applyUiStyle('spatial', true));
  await page.waitForSelector('#spatialTabStrip:not([hidden])');
  await page.waitForSelector('#spatialHomeRoot:not([hidden])');
  const bentoCount = await page.locator('#spatialHomeRoot .spatial-bento-card').count();
  assert.equal(bentoCount, 3, 'Spatial Home must render 3 Neo-Bento cards');

  // 2. Submit research prompt in OmniBar -> opens right docked Copilot pane + runs AG-UI + HITL card
  await page.fill('#spatialOmniInput', '/draft 请总结空间工作台测试论文要点');
  await page.click('#spatialOmniSubmit');
  await page.waitForSelector('#spatialDockPane:not([hidden])');
  await page.waitForSelector('#spatialDockFeed .agui-hitl-card');

  // Approve the HITL proposal inside the docked pane
  await page.click('#spatialDockFeed .agui-approve-btn');
  await page.waitForSelector('#spatialDockFeed .agui-hitl-card.is-resolved');

  // 3. Test excerpt-to-dock bridge
  await page.evaluate(() => window.DoNoteSpatialDock.sendExcerptToDock('Double-tail dynamic comparator reduces kickback noise.'));
  await page.waitForSelector('#spatialDockContextSlot .spatial-dock-context-chip');

  // 4. Switch back to Classic mode losslessly
  await page.evaluate(() => window.DoNoteAppearance.applyUiStyle('classic', true));
  const classicCheck = await page.evaluate(() => ({
    stripHidden: document.getElementById('spatialTabStrip')?.hidden,
    homeHidden: document.getElementById('spatialHomeRoot')?.hidden,
    dockHidden: document.getElementById('spatialDockPane')?.hidden
  }));
  assert.equal(classicCheck.stripHidden, true);
  assert.equal(classicCheck.homeHidden, true);
  assert.equal(classicCheck.dockHidden, true);
  assert.deepEqual(pageErrors, [], 'Spatial Workspace E2E must have zero uncaught errors');

  console.log('PASS test-spatial-shell: 2-tier switch, atelier-glass fallback, Tab Strip, Bento Home + OmniBar, Docked AG-UI HITL, Excerpt Bridge & Classic restore all verified.');
} finally {
  await browser.close().catch(() => {});
  await new Promise(r => mockLlm.server.close(r));
}
