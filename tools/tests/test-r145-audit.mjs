/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录路径，在真实无头 Edge 浏览器中加载 https://yams-one.example。
 * [OUTPUT]: 逐项验证严格 CSP 拦截内联脚本、真实 DOM 万级记录 <50ms 检索渲染、双会话批注乐观锁合并与 beforeunload 同步草稿快照。
 * [POS]: 面向 r145 全量审计清单（Section 8 验收标准）的端到端浏览器核验门禁。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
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
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8'
};

const require = createRequire(import.meta.url);
function loadPlaywright() {
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try {
    return require('playwright');
  } catch {
    return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright');
  }
}
const { chromium } = loadPlaywright();

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  const context = await browser.newContext();
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) {
      await route.fulfill({ status: 403, body: 'Forbidden' });
      return;
    }
    try {
      const body = await readFile(target);
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' },
        body
      });
    } catch {
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const page = await context.newPage();
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // 1. P0-3: Strict CSP blocks inline <script> and inline event handler attributes
  const cspCheck = await page.evaluate(async () => {
    const violations = [];
    document.addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective));
    const injected = document.createElement('script');
    injected.textContent = 'window.__cspInlineBypass = true;';
    document.body.append(injected);
    const holder = document.createElement('div');
    holder.innerHTML = '<img src="data:image/gif;base64,invalid" onerror="window.__cspAttrBypass = true">';
    document.body.append(holder);
    await new Promise(r => setTimeout(r, 120));
    injected.remove();
    holder.remove();
    return {
      inlineExecuted: Boolean(window.__cspInlineBypass),
      attrExecuted: Boolean(window.__cspAttrBypass),
      violations
    };
  });
  assert.equal(cspCheck.inlineExecuted, false, 'CSP must block injected inline <script>');
  assert.equal(cspCheck.attrExecuted, false, 'CSP must block injected inline onerror handler');
  assert.ok(cspCheck.violations.length >= 1, 'CSP securitypolicyviolation event must fire');

  // 2. P0-5: Two concurrent sessions writing annotations with stale expectedRev must merge atomically without data loss
  const concResult = await page.evaluate(async () => {
    const pid = appState.activeId;
    const fid = crypto.randomUUID();
    const tx = database.transaction('files', 'readwrite');
    tx.objectStore('files').put(new Blob(['%PDF-1.4']), fileKey(pid, fid));
    await transactionDone(tx);

    const k = annotationKey(pid, fid);
    const baseMark = {
      id: 'mark-base', kind: 'highlight', page: 1, quote: 'Base', note: '',
      color: MARK_COLORS[0], rects: [[0.1, 0.1, 0.2, 0.03]], points: [],
      createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z'
    };
    const initOut = {};
    await putWorkspaceForFile(pid, fid, k, [baseMark], { outResult: initOut });

    // Both Tab A and Tab B observed rev = initOut.rev
    const staleRev = initOut.rev;
    const markA = { ...baseMark, id: 'mark-tab-a', quote: 'From Tab A', createdAt: '2026-11-29T00:01:00.000Z', updatedAt: '2026-11-29T00:01:00.000Z' };
    const markB = { ...baseMark, id: 'mark-tab-b', quote: 'From Tab B', createdAt: '2026-11-29T00:02:00.000Z', updatedAt: '2026-11-29T00:02:00.000Z' };

    const outA = {};
    await putWorkspaceForFile(pid, fid, k, [baseMark, markA], {
      expectedRev: staleRev,
      mergeConcurrent: (cur, inc) => mergeConcurrentPdfMarks(pid, fid, cur, inc),
      outResult: outA
    });
    const outB = {};
    await putWorkspaceForFile(pid, fid, k, [baseMark, markB], {
      expectedRev: staleRev,
      mergeConcurrent: (cur, inc) => mergeConcurrentPdfMarks(pid, fid, cur, inc),
      outResult: outB
    });

    const finalRead = await readWorkspaceKeyWithRev(k);
    return {
      mergedOnB: outB.merged,
      finalRev: finalRead.rev,
      ids: finalRead.value.map(m => m.id).sort()
    };
  });
  assert.equal(concResult.mergedOnB, true, 'Second stale-rev write must trigger concurrent merge');
  assert.deepEqual(concResult.ids, ['mark-base', 'mark-tab-a', 'mark-tab-b'], 'All concurrent annotations must survive');

  // 3. P2-9: Synchronous beforeunload emergency draft snapshot & recovery
  const draftCheck = await page.evaluate(async () => {
    openEditor('issue');
    $('title').value = '紧急关闭窗口前的电路失调推导草稿';
    richEditor.innerHTML = '<p>同步落盘正文 ΔVos = 0.85 mV</p>';
    syncRichBody();
    const captured = captureEmergencyDraftOnUnload();
    const rawSync = localStorage.getItem('donote-emergency-draft/' + appState.activeId);
    const combined = await loadLatestCombinedDraft(appState.activeId);
    $('editor').close();
    await clearSavedDraft();
    return {
      captured,
      hasSyncSnapshot: Boolean(rawSync),
      restoredTitle: combined?.fields?.title || ''
    };
  });
  assert.equal(draftCheck.captured, true, 'captureEmergencyDraftOnUnload must capture dirty open editor');
  assert.equal(draftCheck.hasSyncSnapshot, true, 'Emergency draft must exist synchronously in localStorage');
  assert.equal(draftCheck.restoredTitle, '紧急关闭窗口前的电路失调推导草稿');

  // 4. P0-2: Live browser DOM 10,000-record search render({ listOnly: true }) < 50ms
  const searchBench = await page.evaluate(() => {
    const synthetic = Array.from({ length: 10000 }, (_, i) => ({
      id: 'bench-rec-' + i,
      type: i % 3 === 0 ? 'paper' : i % 3 === 1 ? 'issue' : 'journal',
      title: 'Terahertz Planar Antenna & SAR ADC #' + i,
      author: 'Researcher ' + (i % 60),
      body: 'High-speed comparator regeneration and mismatch analysis row ' + i + '. '.repeat(12),
      reference: 'ISSCC 2026 #' + i,
      tags: ['ADC', i % 25 === 0 ? '毫米波相控阵' : '模拟设计'],
      date: '2026-11-28',
      status: i % 3 === 0 ? '在读' : '进行中',
      pinned: i === 7,
      attachments: [],
      updatedAt: '2026-11-28T10:00:00.000Z'
    }));
    const savedRecords = records;
    try {
      records = synthetic;
      for (const r of records) getRecordSearchText(r);
      switchView('all');
      $('search').value = '毫米波相控阵';
      const t0 = performance.now();
      render({ listOnly: true });
      const elapsedMs = performance.now() - t0;
      const countText = $('resultCount').textContent;
      return { elapsedMs, countText };
    } finally {
      records = savedRecords;
      $('search').value = '';
      render();
    }
  });
  assert.ok(searchBench.elapsedMs < 50, `Live DOM 10k search render exceeded 50ms: ${searchBench.elapsedMs.toFixed(2)}ms`);
  assert.match(searchBench.countText, /400/, 'Expected 400 matching records in resultCount');

  // 5. UI Refinement Audit: compact Ctrl+K pill, <1480px full-width responsive aside drawer, density switch & searchable excerpt popover
  const uiPolish = await page.evaluate(async () => {
    switchView('all');
    const cmdkRect = $('introCommandTrigger')?.getBoundingClientRect();
    const shell = document.querySelector('.workspace');
    const asideModeAt1280 = shell?.dataset.asideMode;
    const hasDefaultQuickCard = Boolean(document.querySelector('#dashboardSide [data-widget="default-quick"]'));

    const cardSeed = await put({
      id: crypto.randomUUID(), type: 'issue', title: '时钟馈通尖峰抑制课题',
      body: '评估自举开关衬底偏置', date: today(), status: '待排查', tags: ['SAR ADC'], attachments: []
    });
    render();
    const cardEl = document.querySelector(`#records .card[data-id="${cardSeed.id}"]`);
    const padComfort = parseFloat(getComputedStyle(cardEl).paddingTop);
    window.DoNoteAppearance.applyDensity('compact', true);
    const padCompact = parseFloat(getComputedStyle(cardEl).paddingTop);
    window.DoNoteAppearance.applyDensity('comfortable', true);

    const anchorFake = { left: 260, top: 220, bottom: 244, width: 80, height: 24 };
    const askPromise = askPdfExcerptTarget(anchorFake);
    const popover = document.querySelector('.pdf-excerpt-target-popover');
    const popLeft = parseFloat(popover.style.left);
    const searchInput = popover.querySelector('.pdf-excerpt-target-search');
    searchInput.value = '时钟馈通尖峰';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    const filteredCount = popover.querySelectorAll('.pdf-excerpt-target-option').length;
    popover.querySelector('.pdf-excerpt-target-actions button.primary').click();
    const chosenId = await askPromise;

    return {
      cmdkWidth: Math.round(cmdkRect?.width || 0),
      asideModeAt1280,
      hasDefaultQuickCard,
      padComfort,
      padCompact,
      popLeft,
      filteredCount,
      matchedSeed: chosenId === cardSeed.id
    };
  });
  assert.ok(uiPolish.cmdkWidth > 60 && uiPolish.cmdkWidth <= 240, `Expected compact Ctrl+K pill (<=240px), got ${uiPolish.cmdkWidth}px`);
  assert.equal(uiPolish.asideModeAt1280, 'drawer-closed', 'Expected <1480px viewport to default aside to closed drawer for full-width list');
  assert.equal(uiPolish.hasDefaultQuickCard, false, 'Redundant default quick-start card must be removed');
  assert.ok(uiPolish.padCompact < uiPolish.padComfort, `Compact density should tighten card padding (${uiPolish.padCompact} < ${uiPolish.padComfort})`);
  assert.ok(uiPolish.popLeft >= 200, `Excerpt popover should anchor near trigger instead of hardcoded 16px, got ${uiPolish.popLeft}`);
  assert.equal(uiPolish.filteredCount, 1, 'Excerpt target search should filter down to matching issue');
  assert.equal(uiPolish.matchedSeed, true, 'Excerpt target popover should resolve selected issue ID');

  console.log(
    `PASS test-r145-audit: CSP blocked inline/attr XSS, 2-tab concurrent annotations merged, ` +
    `sync unload draft recovered, 10k DOM search rendered in ${searchBench.elapsedMs.toFixed(2)}ms, UI polish & density verified`
  );
} finally {
  await browser.close();
}
