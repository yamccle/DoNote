/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录与可选截图输出目录，启动无头 Edge/Chromium。
 * [OUTPUT]: 端到端验证 Milkdown Crepe 沉浸式笔记写作台全链路：首屏懒加载零污染、左轨直达、场景模板新建、KaTeX/表格所见即所得渲染、新手工具栏操作、多模态 PDF 页码双链自动同步 pdfBacklinksFor 与知识脉络图谱、MindBraid 同屏分屏导图、md-preview 所见即所得编辑，以及浅色/暗色/空间三场景截图。
 * [POS]: DoNote × Milkdown Notes Studio 发布前置 E2E 门禁。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function loadPlaywright() {
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try { return require('playwright'); }
  catch { return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright'); }
}

const { chromium } = loadPlaywright();
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json; charset=utf-8'
};

const argWs = process.argv[2] && process.argv[2] !== 'AUTO' ? resolve(process.argv[2]) : '';
const screenshotDir = process.argv[3] ? resolve(process.argv[3]) : null;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

let workspaceDir = argWs;
let tempWorkspace = null;
if (!workspaceDir) {
  tempWorkspace = await mkdtemp(join(tmpdir(), 'donote-notes-studio-ws-'));
  execFileSync(process.execPath, [join(repoRoot, 'work/analog-notes/scripts/build-desktop-workspace.mjs'), tempWorkspace], { stdio: 'pipe' });
  workspaceDir = tempWorkspace;
}

const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const requestedPaths = [];
  const pageErrors = [];
  const externalRequests = [];

  await context.route('**/*', async route => {
    const reqUrl = route.request().url();
    if (!reqUrl.startsWith(ORIGIN + '/')) {
      if (/^https?:\/\//i.test(reqUrl)) externalRequests.push(reqUrl);
      await route.abort();
      return;
    }
    const rel = decodeURIComponent(reqUrl.slice(ORIGIN.length + 1).split(/[?#]/)[0]) || 'index.html';
    requestedPaths.push(rel);
    try {
      const buf = await readFile(join(workspaceDir, rel));
      await route.fulfill({ status: 200, contentType: MIME[extname(rel).toLowerCase()] || 'application/octet-stream', body: buf });
    } catch {
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' });
    }
  });

  const page = await context.newPage();
  const consoleMsgs = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(m.type() + ': ' + m.text()); });

  await page.goto(ORIGIN + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true, { timeout: 15000 });

  // T1: 懒加载零首屏污染
  assert.ok(!requestedPaths.some(p => p.includes('milkdown-engine')), 'Home boot must NOT eagerly load milkdown-engine');

  // 注入模拟 PDF 文献记录（用于验证多模态双链、PDF 反链角标与知识图谱实证连线）
  const seedPdf = await page.evaluate(async () => {
    const pdfRecId = 'seed-pdf-rec-001';
    const pdfFileId = 'seed-pdf-file-001';
    const now = new Date().toISOString();
    const rec = {
      id: pdfRecId, type: 'resource', title: 'Terahertz Planar Antenna Design', date: now.slice(0, 10),
      status: '在读', tags: ['射频', '天线'], body: 'THz planar antenna paper',
      readerProgress: { page: 95 },
      attachments: [{ id: pdfFileId, name: 'Terahertz_Planar_Antenna.pdf', mime: 'application/pdf', size: 2048, updatedAt: now }],
      createdAt: now, updatedAt: now
    };
    await put(rec, [{ key: fileKey(appState.activeId, pdfFileId), blob: new Blob(['%PDF-1.4\n'], { type: 'application/pdf' }) }]);
    render({ listOnly: true });
    return { pdfRecId, pdfFileId };
  });

  // T2: 点击左侧导航轨「写作台」入口
  await page.click('#railOpenNotesStudio');
  await page.waitForSelector('#notesStudioDialog[open]', { timeout: 10000 });

  // T3: 模板新建「论文精读笔记」，验证 Milkdown Crepe 挂载 + KaTeX + 表格 + 大纲
  await page.click('#nsToggleTplBtn');
  await page.click('[data-tpl-id="paper"]');
  await page.waitForSelector('#nsEditorMount .ProseMirror', { timeout: 15000 });
  await page.locator('#nsEditorMount .milkdown-code-block').first().scrollIntoViewIfNeeded();
  await page.waitForSelector('#nsEditorMount .katex', { timeout: 10000 });
  await page.locator('#nsEditorMount .milkdown-table-block').first().scrollIntoViewIfNeeded();
  await page.locator('#nsEditorMount table').locator('visible=true').first().waitFor({ state: 'visible', timeout: 10000 });

  const outlineCount = await page.locator('#nsRightBody .ns-outline-item').count();
  assert.ok(outlineCount >= 4, `Expected >=4 outline headings from paper template, got ${outlineCount}`);

  // T4: 改标题 + 新手工具栏操作 + 立即保存
  await page.fill('#nsTitleInput', '太赫兹天线精读笔记');
  await page.locator('#nsTitleInput').dispatchEvent('change');
  await page.click('#nsFormatBar button[data-cmd="hr"]');
  await page.click('#nsSaveNowBtn');
  await page.waitForFunction(() => document.querySelector('#nsSaveBadge')?.dataset.state === 'idle', { timeout: 10000 });

  // T5: 多模态双链（关联 PDF p.95）+ 验证自动反链 & 知识图谱实证边
  await page.click('#nsInsertLinkBtn');
  await page.waitForSelector('#nsLinkPopover:not([hidden])', { timeout: 5000 });
  await page.click('#nsLinkPopover [data-lkind="pdf"]');
  await page.waitForSelector('#nsLinkCandList .ns-cand-item', { timeout: 5000 });
  await page.click('#nsLinkCandList .ns-cand-item');
  await page.waitForSelector('#nsEditorMount a[href^="#donote-att/"]', { timeout: 5000 });
  await page.click('#nsSaveNowBtn');
  await page.waitForFunction(() => document.querySelector('#nsSaveBadge')?.dataset.state === 'idle', { timeout: 10000 });

  // 切换到右侧「双链与反链」页签
  await page.click('.ns-right-tab[data-rtab="links"]');
  const linkCardText = await page.locator('#nsRightBody .ns-link-card').first().textContent();
  assert.ok(linkCardText.includes('Terahertz') && linkCardText.includes('p.95'), `Expected PDF p.95 outgoing link card, got: ${linkCardText}`);

  // 验证 pdfBacklinksFor 与 KnowledgeTree 图谱已实时打通
  const ecoCheck = await page.evaluate(({ pdfRecId, pdfFileId }) => {
    const backlinks = pdfBacklinksFor(pdfFileId);
    const graph = window.DoNoteKnowledgeData.buildKnowledgeGraph(activeProfile());
    const evidenceEdge = graph.edges.find(e => e.to === pdfRecId && e.kind === 'evidence');
    return {
      backlinkCount: backlinks.length,
      backlinkPage: backlinks[0]?.page || 0,
      hasGraphEdge: Boolean(evidenceEdge),
      graphEdgeLabel: evidenceEdge?.label || ''
    };
  }, seedPdf);
  assert.ok(ecoCheck.backlinkCount >= 1 && ecoCheck.backlinkPage === 95, `PDF backlink sync failed: ${JSON.stringify(ecoCheck)}`);
  assert.ok(ecoCheck.hasGraphEdge, `Knowledge graph evidence edge missing: ${JSON.stringify(ecoCheck)}`);

  // 截图 1：经典浅色模式写作台（含大纲/双链/KaTeX/表格/双链芯片）
  await page.click('.ns-right-tab[data-rtab="outline"]');
  await page.waitForTimeout(200);
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-notes-studio-classic.png') });
  }

  // T6: 右侧一键开启 MindBraid 同屏实时导图
  await page.click('#nsMindMapBtn');
  await page.waitForSelector('#nsRightBody.is-mindmap svg', { timeout: 15000 });
  await page.waitForTimeout(350);
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-notes-studio-mindmap-split.png') });
  }

  // 暗色主题验证 + 截图 3
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(250);
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-notes-studio-dark.png') });
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  // T7: 验证关闭写作台并在 md-preview.js 中启用「所见即所得编辑」
  await page.click('#nsCloseBtn');
  await page.waitForFunction(() => !document.querySelector('#notesStudioDialog')?.open, { timeout: 5000 });

  await page.evaluate(async () => {
    const note = records.find(r => r.title === '太赫兹天线精读笔记');
    const mdFile = note.attachments.find(a => /\.md$/i.test(a.name));
    const blob = await readBlob(mdFile.id, appState.activeId, { fromSync: true });
    await window.DoNoteMdPreview.openAttachment(mdFile, blob);
  });
  await page.waitForSelector('#reader[open] .md-preview-panel', { timeout: 10000 });
  await page.getByRole('button', { name: '所见即所得', exact: true }).click();
  await page.waitForSelector('.md-wysiwyg-stage:not([hidden]) .ProseMirror', { timeout: 10000 });

  // T8: 长文真实鼠标滚轮下滑、三栏顶部钉死不卷飞、类型筛选胶囊与浮层点外收起
  const longRecId = await page.evaluate(async () => {
    const now = new Date().toISOString();
    const lines = Array.from({ length: 45 }, (_, i) => `- 第 ${i + 1} 条仿真记录：pss + pnoise 扫描 Q 与偏置电流，对照 Leeson 公式记录相噪。`).join('\n');
    const md = '# W3 · 相噪理论对照 + 理想 LC 仿真（长文滚轮验证）\n\n' + lines + '\n\n## 结尾章节\n底部最终验证文本。\n';
    const fid = 'e2e-long-md-file';
    const rid = 'e2e-long-md-rec';
    await put({
      id: rid, type: 'plan', title: 'W3 · 相噪理论对照 + 理想 LC 仿真（长文滚轮验证）', date: '2026-11-16',
      status: '进行中', tags: ['相噪'], body: md,
      attachments: [{ id: fid, name: 'W3-long.md', mime: 'text/markdown', size: md.length, updatedAt: now }],
      createdAt: now, updatedAt: now
    }, [{ key: fileKey(appState.activeId, fid), blob: new Blob([md], { type: 'text/markdown' }) }]);
    render({ listOnly: true });
    return rid;
  });
  await page.evaluate(rid => window.DoNoteNotesStudioUI.openRecord(rid), longRecId);
  await page.waitForSelector('#nsEditorMount .ProseMirror', { timeout: 15000 });
  await page.waitForTimeout(200);

  // 验证浮层点击外部自动收起
  await page.click('#nsToggleTplBtn');
  await page.waitForSelector('#nsTemplateStrip:not([hidden])', { timeout: 3000 });
  await page.mouse.click(720, 420);
  await page.waitForFunction(() => document.querySelector('#nsTemplateStrip')?.hidden === true, { timeout: 3000 });

  // 验证左栏筛选胶囊（切到「计划」仅见该计划，切回「全部」恢复）
  await page.click('#nsKindTabs [data-nkind="plan"]');
  const planCount = await page.locator('#nsNoteList .ns-note-item').count();
  assert.equal(planCount, 1, `Expected 1 plan note under plan filter, got ${planCount}`);
  await page.click('#nsKindTabs [data-nkind="all"]');

  // 验证长文初始布局 + 真实滚轮下滑 + 三栏头部纹丝不动
  const scrollBefore = await page.evaluate(() => {
    const ws = document.querySelector('.ns-workspace');
    const sc = document.querySelector('#nsPaperScroll');
    const sbHead = document.querySelector('.ns-sidebar-head');
    const title = document.querySelector('#nsTitleInput');
    return {
      wsScrollTop: ws.scrollTop,
      scHeight: sc.clientHeight,
      scScrollHeight: sc.scrollHeight,
      scScrollTop: sc.scrollTop,
      sbHeadTop: Math.round(sbHead.getBoundingClientRect().top),
      titleTop: Math.round(title.getBoundingClientRect().top),
      wordCount: document.querySelector('#nsWordCount')?.textContent || ''
    };
  });
  assert.equal(scrollBefore.wsScrollTop, 0, 'Workspace outer frame must never scroll');
  assert.ok(scrollBefore.scScrollHeight > scrollBefore.scHeight + 200, `Paper scroll must overflow: ${JSON.stringify(scrollBefore)}`);
  assert.ok(scrollBefore.sbHeadTop >= 70 && scrollBefore.sbHeadTop <= 130, `Sidebar head clipped/shifted: ${scrollBefore.sbHeadTop}`);
  assert.ok(scrollBefore.titleTop >= 90 && scrollBefore.titleTop <= 220, `Title input clipped/shifted: ${scrollBefore.titleTop}`);
  assert.ok(scrollBefore.wordCount.includes('字'), `Expected live word count, got: ${scrollBefore.wordCount}`);

  // 真实鼠标滚轮向下滚动 700px
  await page.mouse.move(720, 460);
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(250);
  const scrollAfter = await page.evaluate(() => ({
    wsScrollTop: document.querySelector('.ns-workspace').scrollTop,
    scScrollTop: Math.round(document.querySelector('#nsPaperScroll').scrollTop),
    sbHeadTop: Math.round(document.querySelector('.ns-sidebar-head').getBoundingClientRect().top)
  }));
  assert.equal(scrollAfter.wsScrollTop, 0, 'Workspace outer frame must stay pinned after wheel');
  assert.ok(scrollAfter.scScrollTop >= 250, `Mouse wheel failed to scroll paper! scrollTop=${scrollAfter.scScrollTop}`);
  assert.equal(scrollAfter.sbHeadTop, scrollBefore.sbHeadTop, 'Sidebar head shifted during center wheel');
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-notes-studio-long-scroll.png') });
  }
  await page.click('#nsCloseBtn');
  await page.waitForFunction(() => !document.querySelector('#notesStudioDialog')?.open, { timeout: 5000 });

  // 最终零报错、零外链请求检查
  assert.equal(externalRequests.length, 0, `Unexpected external network requests: ${externalRequests.join(', ')}`);
  assert.equal(pageErrors.length, 0, `Page errors occurred: ${pageErrors.join(' | ')}`);
  assert.ok(requestedPaths.some(p => p.includes('milkdown-engine.mjs')), 'milkdown-engine.mjs should have loaded on demand');

  console.log('PASS notes studio E2E (8/8 scenarios incl. real mouse-wheel scroll, 0 page errors, 0 external requests)');
} finally {
  await browser.close();
  if (tempWorkspace) await rm(tempWorkspace, { recursive: true, force: true });
}
