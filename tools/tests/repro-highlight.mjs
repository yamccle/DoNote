/**
 * [INPUT]: 接收构建后的 workspace 目录，用真实可检索 PDF 验证「点击引用高亮」与返回悬浮条。
 * [OUTPUT]: 依次验证首次高亮、返回清除、再次同页高亮、跨页高亮、✕ 关闭悬浮条并清除高亮。
 * [POS]: 研究工坊引用高亮回归测试，弥补 test-research-studio.mjs 用假 PDF 无法覆盖高亮的缺口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { writeLargePdf, FIRST_PAGE_TEXT, LAST_PAGE_TEXT } from './large-pdf.mjs';

const workspaceDir = resolve(process.argv[2]);
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.gif': 'image/gif', '.ttf': 'font/ttf',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json; charset=utf-8'
};

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try { return require('playwright'); }
  catch {
    return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright');
  }
}
const { chromium } = loadPlaywright();

const pdfPath = join(tmpdir(), 'donote-repro-' + Date.now() + '.pdf');
await writeLargePdf(pdfPath, 2, 64);
const pdfBytes = await readFile(pdfPath);

const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' });
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try {
      const body = await readFile(target);
      await route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body });
    } catch { await route.fulfill({ status: 404, body: 'Not found' }); }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  const seed = await page.evaluate(async bytes => {
    const pid = appState.activeId;
    const fileId = crypto.randomUUID();
    const recId = crypto.randomUUID();
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    await put({
      id: recId, type: 'resource', title: 'Repro PDF', author: '', reference: '', url: '', body: '',
      date: today(), tags: [], status: '在读', pinned: false,
      attachments: [{ id: fileId, name: 'repro.pdf', mime: 'application/pdf', size: blob.size, addedAt: new Date().toISOString() }]
    }, [{ key: fileKey(pid, fileId), blob }]);
    return { fileId, recId };
  }, Array.from(pdfBytes));

  const jump = (pageNum, quote) => page.evaluate(async ({ fileId, recId, pageNum, quote }) => {
    const item = { sourceType: 'pdf', recordId: recId, fileId, page: pageNum, quote };
    await window.DoNoteStudioInspector.jumpToFullOrigin(item);
    await new Promise(r => setTimeout(r, 900));
    const layer = document.querySelector('#pdfScroll [data-pdf-page="' + pageNum + '"] .pdf-note-source-focus');
    return { hasLayer: !!layer, marks: layer ? layer.querySelectorAll('span').length : 0, readerOpen: $('reader').open, studioOpen: document.getElementById('researchStudioDialog')?.open };
  }, { fileId: seed.fileId, recId: seed.recId, pageNum, quote });

  const goBack = () => page.evaluate(async () => {
    await window.DoNoteStudioInspector.resumeStudioFromReader();
    await new Promise(r => setTimeout(r, 300));
  });

  const first = await jump(1, FIRST_PAGE_TEXT);
  console.log('1st (page 1):', JSON.stringify(first));
  assert.ok(first.readerOpen, 'reader should open');
  assert.ok(first.hasLayer && first.marks >= 1, 'first highlight should show');

  await goBack();
  const afterClear = await page.evaluate(() => document.querySelectorAll('#pdfScroll .pdf-note-source-focus').length);
  console.log('after return:', afterClear);
  assert.equal(afterClear, 0, 'return must clear highlight');

  const second = await jump(1, FIRST_PAGE_TEXT);
  console.log('2nd (page 1 again):', JSON.stringify(second));
  assert.ok(second.hasLayer && second.marks >= 1, 'second highlight (same page) should show');

  await goBack();
  const third = await jump(2, LAST_PAGE_TEXT);
  console.log('3rd (page 2):', JSON.stringify(third));
  assert.ok(third.hasLayer && third.marks >= 1, 'third highlight (different page) should show');

  // The ✕ dismiss button must hide the bridge bar (CSS [hidden]) AND clear the highlight.
  const dismissState = await page.evaluate(async () => {
    document.getElementById('studioBridgeDismissBtn')?.click();
    await new Promise(r => setTimeout(r, 100));
    const bar = document.getElementById('studioReaderBridgeBar');
    return {
      barHidden: bar?.hidden === true,
      barDisplay: bar ? getComputedStyle(bar).display : '',
      highlightCount: document.querySelectorAll('#pdfScroll .pdf-note-source-focus').length
    };
  });
  console.log('dismiss:', JSON.stringify(dismissState));
  assert.equal(dismissState.barHidden, true, 'dismiss ✕ must hide the bridge bar');
  assert.equal(dismissState.barDisplay, 'none', 'dismiss ✕ must set display:none via the CSS [hidden] rule');
  assert.equal(dismissState.highlightCount, 0, 'dismiss ✕ must clear the highlight');

  assert.deepEqual(pageErrors, [], 'no page errors');
  console.log('PASS repro-highlight: highlight + bridge bar dismiss verified');
} finally {
  await browser.close().catch(() => {});
  await rm(pdfPath, { force: true }).catch(() => {});
}
