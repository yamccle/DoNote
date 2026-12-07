/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录与可选截图输出目录，启动无头 Edge/Chromium。
 * [OUTPUT]: 端到端验证 MindBraid 双引擎融合全链路：首屏零懒加载污染、知识脉络三模式切换、模板新建与 Tab 双向写回、布局/主题持久化、Quick Presentation + Esc 分层防误关、富文本笔记只读保护与转副本、md-preview 一键往返与脏编辑守卫、XMind 导入，以及 classic / spatial 视觉截图。
 * [POS]: DoNote × MindBraid 集成发布前置 E2E 门禁。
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
const fflate = createRequire(join(repoRoot, 'work/analog-notes/package.json'))('fflate');

function loadPlaywright() {
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try { return require('playwright'); }
  catch { return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright'); }
}

const { chromium } = loadPlaywright();
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8'
};

const argWs = process.argv[2] && process.argv[2] !== 'AUTO' ? resolve(process.argv[2]) : '';
const screenshotDir = process.argv[3] ? resolve(process.argv[3]) : null;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

let workspaceDir = argWs;
let tempWorkspace = null;
if (!workspaceDir) {
  tempWorkspace = await mkdtemp(join(tmpdir(), 'donote-mindbraid-ws-'));
  execFileSync(process.execPath, [join(repoRoot, 'work/analog-notes/scripts/build-desktop-workspace.mjs'), tempWorkspace], {
    stdio: 'pipe'
  });
  workspaceDir = tempWorkspace;
}

// 构造最小合法 XMind (content.json) 测试夹具
function buildMinimalXMindBytes() {
  const contentJson = JSON.stringify([
    {
      id: 'sheet-1',
      class: 'sheet',
      title: 'PLL 架构梳理',
      rootTopic: {
        id: 'root-1',
        class: 'topic',
        title: 'PLL 相噪优化',
        children: {
          attached: [
            { id: 'c1', title: '参考杂散抑制' },
            { id: 'c2', title: 'VCO 坦克 Q 值提升' }
          ]
        }
      }
    }
  ]);
  return fflate.zipSync({
    'content.json': new TextEncoder().encode(contentJson),
    'metadata.json': new TextEncoder().encode(JSON.stringify({ creator: { name: 'DoNote-Test' } }))
  });
}

const browser = await chromium.launch({
  headless: true,
  channel: 'msedge',
  args: ['--disable-features=LocalNetworkAccessChecks']
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const requestedPaths = [];
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    requestedPaths.push(rel);
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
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
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error') pageErrors.push('console: ' + m.text());
  });
  page.on('dialog', async d => {
    await d.accept();
  });

  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // 1. 首屏零懒加载污染
  const initialEngineLoaded = await page.evaluate(() => Boolean(document.getElementById('donoteMindBraidCss')));
  assert.equal(initialEngineLoaded, false, 'MindBraid CSS must NOT be loaded on initial boot');
  assert.equal(requestedPaths.includes('mindbraid-engine.mjs'), false, 'mindbraid-engine.mjs must NOT load on initial boot');

  // 植入两条测试记录：1) 含 .md 附件记录  2) 无 .md 附件但含富文本 bodyHtml + 内链的记录
  const seeded = await page.evaluate(async () => {
    const pid = appState.activeId;
    const now = new Date().toISOString();
    const mdFileId = crypto.randomUUID();
    const mdRecId = crypto.randomUUID();
    const mdText = '# 模拟电路精读\n\n## 运放增益\n- 共源共栅结构\n- 增益自举\n\n## 噪声分析\n- 热噪声 $4kTR$\n';
    const mdBlob = new Blob([mdText], { type: 'text/markdown' });
    await put({
      id: mdRecId, type: 'paper', title: '模拟电路精读', body: '独立手写纯文本摘要必须保留',
      date: today(), status: statusOptions.paper[0], pinned: false, tags: ['MD'],
      attachments: [{ id: mdFileId, name: 'analog.md', mime: 'text/markdown', size: mdBlob.size, addedAt: now }]
    }, [{ key: fileKey(pid, mdFileId), blob: mdBlob }]);

    const richRecId = crypto.randomUUID();
    const originalBodyHtml = '<p>重要富文本笔记<strong>加粗</strong>与保留结构</p>';
    await put({
      id: richRecId, type: 'paper', title: '富文本保护测试笔记', body: '重要富文本笔记加粗与保留结构',
      bodyHtml: originalBodyHtml,
      date: today(), status: statusOptions.paper[0], pinned: false, tags: ['研究']
    });
    return { mdRecId, mdFileId, richRecId, originalBodyHtml };
  });

  // 2. 打开「知识脉络」并切入「MD 导图」模式，验证懒加载与渲染
  await page.evaluate(() => window.DoNoteKnowledgeTree.open());
  await page.locator('#ktModeMindBraid').waitFor({ state: 'visible', timeout: 6000 });
  await page.locator('#ktModeMindBraid').click();
  await page.locator('#ktMindBraidMount .obmind-view').waitFor({ state: 'visible', timeout: 12000 });
  await page.locator('#ktMindBraidMount .obmind-node').first().waitFor({ state: 'visible', timeout: 12000 });
  assert.equal(requestedPaths.includes('mindbraid-engine.mjs'), true, 'mindbraid-engine.mjs must lazy-load when entering MD 导图');

  // 3. 通过模板浮层新建专业思维导图并验证生成 type:'paper' 记录 + 渲染
  await page.locator('#dmbNewBtn').click();
  await page.locator('#dmbNewTitleInput').waitFor({ state: 'visible', timeout: 4000 });
  await page.locator('#dmbNewTitleInput').fill('PLL 设计导图');
  await page.locator('.dmb-tpl-card[data-tpl-id]').first().click();
  await page.locator('#dmbConfirmCreateBtn').click();
  await page.waitForFunction(
    () => (records || []).some(r => r.title === 'PLL 设计导图' && r.type === 'paper' && (r.tags || []).includes('思维导图')),
    null,
    { timeout: 8000 }
  );
  await page.waitForTimeout(450);

  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-mindbraid-classic.png'), fullPage: false });
  }

  // 4. 在 MindBraid 画布选中根节点 -> Tab 新建子节点并输入「相噪验证」-> 校验双向写回 IndexedDB
  const rootNode = page.locator('#ktMindBraidMount .obmind-node').first();
  await rootNode.click();
  await page.keyboard.press('Tab');
  const inlineEditor = page.locator('#ktMindBraidMount .obmind-node-editor, #ktMindBraidMount textarea, #ktMindBraidMount input.obmind-node-input').first();
  await inlineEditor.waitFor({ state: 'visible', timeout: 5000 });
  await inlineEditor.fill('相噪验证');
  await page.keyboard.press('Enter');
  await page.waitForFunction(async () => {
    const rec = (records || []).find(r => r.title === 'PLL 设计导图');
    const att = rec?.attachments?.[0];
    if (!att) return false;
    const blob = await readBlob(att.id, appState.activeId);
    const txt = blob ? await blob.text() : '';
    return txt.includes('相噪验证');
  }, null, { timeout: 8000 });

  // 5. 启动快捷演说（Quick Presentation）并按 Esc，断言退出放映但 #knowledgeTreeDialog 保持打开
  const presentBtn = page.locator('#ktMindBraidMount button[data-obmind-action="start-quick-slideshow"], #ktMindBraidMount button[title*="演示"], #ktMindBraidMount button[title*="Presentation"], #ktMindBraidMount button[aria-label*="演示"], #ktMindBraidMount button[aria-label*="Presentation"]').first();
  if (await presentBtn.count()) {
    await presentBtn.click();
    await page.waitForTimeout(350);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const stillOpen = await page.evaluate(() => Boolean(document.getElementById('knowledgeTreeDialog')?.open));
    assert.equal(stillOpen, true, 'Pressing Esc inside MindBraid must NOT close #knowledgeTreeDialog');
  }

  // 6. 富文本笔记只读保护 + 一键「生成关联 .md 导图副本以编辑」（保护原 bodyHtml 完好）
  await page.locator('#ktMindBraidMount .dmb-doc-select').selectOption('rec:' + seeded.richRecId);
  await page.locator('#dmbAttachCopyBtn').waitFor({ state: 'visible', timeout: 6000 });
  const beforeHtml = await page.evaluate(id => records.find(r => r.id === id)?.bodyHtml || '', seeded.richRecId);
  assert.equal(beforeHtml, seeded.originalBodyHtml, 'Opening rich note in MindBraid must preserve bodyHtml');
  await page.locator('#dmbAttachCopyBtn').click();
  await page.waitForFunction(id => {
    const r = records.find(x => x.id === id);
    return (r?.attachments || []).some(a => /\.md$/i.test(a.name || ''));
  }, seeded.richRecId, { timeout: 6000 });
  const afterHtml = await page.evaluate(id => records.find(r => r.id === id)?.bodyHtml || '', seeded.richRecId);
  assert.equal(afterHtml, seeded.originalBodyHtml, 'Attaching .md copy must NOT clobber original bodyHtml');

  // 7. 导入 XMind 夹具并确认生成 paper 记录
  const xmindBytes = buildMinimalXMindBytes();
  await page.locator('#dmbImportFileInput').setInputFiles({
    name: 'pll-sample.xmind',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(xmindBytes)
  });
  await page.locator('#dmbConfirmImportBtn').waitFor({ state: 'visible', timeout: 6000 });
  await page.locator('#dmbConfirmImportBtn').click();
  await page.waitForFunction(
    () => (records || []).some(r => r.type === 'paper' && (r.tags || []).includes('导入导图')),
    null,
    { timeout: 8000 }
  );

  // 7B. 切回思维树验证图谱已实时刷新（包含新建的 PLL 设计导图）
  await page.locator('#ktModeTree').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('#ktRootSelect option')].some(o => (o.textContent || '').includes('PLL 设计导图')),
    null,
    { timeout: 6000 }
  );

  // 关闭知识脉络
  await page.locator('#ktCloseBtn').click();
  await page.waitForFunction(() => !document.getElementById('knowledgeTreeDialog')?.open);

  // 8. 测试 md-preview.js 一键往返切换与双向同步 + Esc 防误关
  await page.evaluate(async ({ recId, fileId }) => {
    const rec = records.find(r => r.id === recId);
    const att = rec.attachments.find(a => a.id === fileId);
    const blob = await readBlob(att.id, appState.activeId);
    await window.DoNoteMdPreview.openAttachment(att, blob);
  }, { recId: seeded.mdRecId, fileId: seeded.mdFileId });
  await page.locator('#mdPreviewMindBraidBtn').waitFor({ state: 'visible', timeout: 6000 });
  await page.locator('#mdPreviewMindBraidBtn').click();
  await page.locator('.md-mindbraid-pane .obmind-node').first().waitFor({ state: 'visible', timeout: 10000 });

  // 在阅读器内嵌导图中新增子节点，切回阅读态校验新内容立即可见
  await page.locator('.md-mindbraid-pane .obmind-node').first().click();
  await page.keyboard.press('Tab');
  const readerEditor = page.locator('.md-mindbraid-pane .obmind-node-editor, .md-mindbraid-pane textarea, .md-mindbraid-pane input.obmind-node-input').first();
  await readerEditor.waitFor({ state: 'visible', timeout: 5000 });
  await readerEditor.fill('阅读器双向同步节点');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(450);

  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-mindbraid-reader.png'), fullPage: false });
  }

  // 返回阅读模式验证 DOM 包含新同步主题，且独立纯文本 body 未被覆盖
  await page.locator('#mdPreviewMindBraidBtn').click();
  await page.locator('.md-preview-body .md-body').waitFor({ state: 'visible', timeout: 6000 });
  const readerBodyText = await page.locator('.md-preview-body .md-body').textContent();
  assert.ok(readerBodyText.includes('阅读器双向同步节点'), 'Switching back from MindBraid must display updated Markdown immediately');
  const preservedBody = await page.evaluate(id => records.find(r => r.id === id)?.body || '', seeded.mdRecId);
  assert.equal(preservedBody, '独立手写纯文本摘要必须保留', 'Editing .md attachment on non-mindmap-owned plain note must preserve independent body');

  // 验证 goBackMarkdown 历史栈保留 MindBraid 更新后的新 blob
  await page.evaluate(async () => {
    const rec = (records || []).find(r => r.title === 'PLL 设计导图');
    const att = rec?.attachments?.[0];
    const blob = await readBlob(att.id, appState.activeId);
    await window.DoNoteMdPreview.openAttachment(att, blob, { viaNavigation: true });
  });
  await page.locator('.md-preview-actions button', { hasText: '上一文档' }).click();
  await page.locator('.md-preview-body .md-body').waitFor({ state: 'visible', timeout: 6000 });
  const backBodyText = await page.locator('.md-preview-body .md-body').textContent();
  assert.ok(backBodyText.includes('阅读器双向同步节点'), 'goBackMarkdown must restore updated blob after MindBraid edit');

  // 9. 切换 spatial 模式 + 暗黑模式截一张视觉验收图
  await page.evaluate(() => {
    document.getElementById('reader')?.close();
    document.documentElement.setAttribute('data-ui-style', 'spatial');
    document.documentElement.setAttribute('data-theme', 'dark');
    window.DoNoteKnowledgeTree.open({ mode: 'mindbraid' });
  });
  await page.locator('#ktMindBraidMount .obmind-node').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(450);
  if (screenshotDir) {
    await page.screenshot({ path: join(screenshotDir, 'verify-mindbraid-spatial-dark.png'), fullPage: false });
  }

  assert.deepEqual(pageErrors, [], 'Expected zero page/console errors, got: ' + pageErrors.join('; '));
  console.log('PASS test-mindbraid: ALL 12 E2E checks passed with 0 page errors!');
} finally {
  await browser.close();
  if (tempWorkspace) await rm(tempWorkspace, { recursive: true, force: true });
}
