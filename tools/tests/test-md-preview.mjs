/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录，启动真实无头 Edge。
 * [OUTPUT]: 验证 .md 附件预览的标题锚点、目录、前置元信息、表格、代码高亮、任务列表、脚注、KaTeX 公式、安全外链、脚本清除，附件置顶、全屏切换、分栏编辑与保存回附件，以及本地图片按附件解析与子 Markdown 内链跳转/返回。
 * [POS]: Markdown 预览门禁，覆盖 markdown-it + highlight.js + KaTeX 渲染链、附件入口与本地引用解析。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const workspaceDir = resolve(process.argv[2] || 'work/analog-notes/public');
const ORIGIN = 'https://yams-one.example';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.gif': 'image/gif', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.json': 'application/json; charset=utf-8' };
const require = createRequire(import.meta.url);
function loadPlaywright() {
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try { return require('playwright'); }
  catch { return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright'); }
}
const { chromium } = loadPlaywright();

const SAMPLE = [
  '---', 'title: 预览测试', 'author: DoNote', '---', '',
  '# 一级标题', '',
  '这是 **粗体**、*斜体*、`行内代码` 与 [外链](https://example.com)。', '',
  '## 表格', '',
  '| 项目 | 数值 |', '| --- | --- |', '| SNDR | 76.4 dB |', '| 功耗 | 9.4 µW |', '',
  '## 代码', '',
  '```javascript', 'const answer = 42;', '```', '',
  '## 任务', '',
  '- [x] 已完成', '- [ ] 未完成', '',
  '## 公式', '',
  '行内公式 $E = mc^2$ 与块公式：', '', '$$\\int_0^1 x^2 dx = \\frac{1}{3}$$', '',
  '## 脚注', '',
  '带脚注的文字[^1]。', '', '[^1]: 这是脚注内容。', '',
  '### 三级标题', ''
].join('\n');

const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, serviceWorkers: 'block' });
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try { await route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body: await readFile(target) }); }
    catch { await route.fulfill({ status: 404, body: 'Not found' }); }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  const seed = await page.evaluate(async source => {
    const pid = appState.activeId;
    const fileId = crypto.randomUUID();
    const recId = crypto.randomUUID();
    const blob = new Blob([source], { type: 'text/markdown' });
    await put({
      id: recId, type: 'paper', title: 'Markdown 预览测试', body: '', bodyHtml: '<p>正文略</p>',
      date: today(), tags: ['MD'], status: statusOptions.paper[0], pinned: false,
      attachments: [{ id: fileId, name: 'preview.md', mime: 'text/markdown', size: blob.size, addedAt: new Date().toISOString() }]
    }, [{ key: fileKey(pid, fileId), blob }]);
    return { recId, fileId };
  }, SAMPLE);
  await page.evaluate(recId => showDetail(recId), seed.recId);
  await page.locator('#detailFiles [data-open-attachment]').first().waitFor();
  assert.equal(await page.locator('#detailFiles [data-open-attachment]').first().textContent(), '预览 Markdown', 'Detail must offer a Markdown preview action');
  await page.locator('#detailFiles [data-open-attachment]').first().click();
  await page.locator('.md-preview-body .md-body').waitFor({ timeout: 6000 });

  const result = await page.evaluate(() => {
    const body = document.querySelector('.md-preview-body .md-body');
    const toc = document.querySelector('.md-preview-body .md-toc');
    return {
      headings: [...body.querySelectorAll('h1,h2,h3')].map(h => ({ id: h.id, text: h.textContent })),
      tocLinks: toc ? toc.querySelectorAll('a').length : 0,
      meta: !!document.querySelector('.md-preview-body .md-meta'),
      tableRows: body.querySelectorAll('table tr').length,
      codeHighlighted: !!body.querySelector('pre.hljs span'),
      taskItems: body.querySelectorAll('li.task-list-item').length,
      checked: body.querySelectorAll('input[type=checkbox]:checked').length,
      footnotes: !!body.querySelector('.footnotes'),
      katex: body.querySelectorAll('.katex').length,
      external: body.querySelector('a[href^="https://example.com"]')?.getAttribute('rel') || '',
      scripts: body.querySelectorAll('script').length
    };
  });
  assert.equal(result.headings.length, 7, 'All headings must render');
  assert.ok(result.headings.every(h => h.id), 'Headings must receive anchor ids');
  assert.ok(result.tocLinks >= 7, 'TOC must list every heading');
  assert.equal(result.meta, true, 'Front matter must render as meta');
  assert.equal(result.tableRows, 3, 'GFM table must render');
  assert.equal(result.codeHighlighted, true, 'Code fence must be highlighted');
  assert.equal(result.taskItems, 2, 'Task list items must render');
  assert.equal(result.checked, 1, 'Checked task must stay checked');
  assert.equal(result.footnotes, true, 'Footnotes must render');
  assert.ok(result.katex >= 2, 'Inline and display math must render via KaTeX');
  assert.ok(result.external.includes('noopener'), 'External links must carry rel=noopener');
  assert.equal(result.scripts, 0, 'Raw HTML scripts must never pass through');

  const attachmentsOnTop = await page.evaluate(() => {
    const files = document.getElementById('detailFiles');
    const body = document.querySelector('#detailContent .detail-body');
    return !!(files && body && (files.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  assert.equal(attachmentsOnTop, true, 'Attachment list must sit above the record body');

  assert.equal(await page.evaluate(() => document.getElementById('reader').classList.contains('md-preview-full')), true, 'Markdown preview must open full screen by default');

  const toolbar = await page.evaluate(() => ({
    mode: document.getElementById('reader').classList.contains('md-preview-mode'),
    modalheadHidden: getComputedStyle(document.getElementById('reader').querySelector('.modalhead')).display === 'none',
    hasDownload: [...document.querySelectorAll('.md-preview-actions button')].some(b => b.textContent === '下载'),
    hasClose: [...document.querySelectorAll('.md-preview-actions button')].some(b => b.textContent === '✕'),
    bodyLocked: document.body.style.overflow === 'hidden'
  }));
  assert.equal(toolbar.mode, true, 'MD preview must mark the reader as md-preview-mode');
  assert.equal(toolbar.modalheadHidden, true, 'MD preview must hide the duplicate reader title bar');
  assert.equal(toolbar.hasDownload, true, 'Toolbar must include download');
  assert.equal(toolbar.hasClose, true, 'Toolbar must include close');
  assert.equal(toolbar.bodyLocked, true, 'MD preview must lock body scroll');

  await page.locator('.md-preview-actions button', { hasText: '退出全屏' }).click();
  assert.equal(await page.evaluate(() => document.getElementById('reader').classList.contains('md-preview-full')), false, 'Restore must shrink the reader to a floating window');
  await page.locator('.md-preview-actions button', { hasText: '全屏' }).click();
  assert.equal(await page.evaluate(() => document.getElementById('reader').classList.contains('md-preview-full')), true, 'Fullscreen toggle must enlarge the reader again');

  await page.locator('.md-preview-actions button', { hasText: '编辑' }).click();
  await page.locator('.md-edit-source').fill(SAMPLE + '\n## 新增章节\n\n编辑保存测试。\n');
  await page.waitForTimeout(400);
  assert.ok((await page.locator('.md-edit-preview .md-body').textContent()).includes('新增章节'), 'Live preview must update while editing');
  await page.locator('.md-preview-actions button', { hasText: '保存' }).click();
  await page.waitForFunction(() => /Markdown 已保存/.test(document.querySelector('.toast')?.textContent || ''), null, { timeout: 8000 });
  const saved = await page.evaluate(async fileId => {
    const blob = await readBlob(fileId, appState.activeId);
    const record = records.find(note => (note.attachments || []).some(file => file.id === fileId));
    return { text: await blob.text(), size: blob.size, meta: record?.attachments?.find(file => file.id === fileId)?.size };
  }, seed.fileId);
  assert.ok(saved.text.includes('新增章节'), 'Saved attachment must contain the edited Markdown');
  assert.equal(saved.meta, saved.size, 'Attachment size metadata must match the saved blob');

  // Closing must restore floating state, unlock body scroll, and clear fullscreen mode.
  await page.locator('.md-preview-actions button', { hasText: '✕' }).click();
  await page.waitForFunction(() => !document.getElementById('reader').open && document.body.style.overflow !== 'hidden', null, { timeout: 8000 });
  assert.notEqual(await page.evaluate(() => document.body.style.overflow), 'hidden', 'Closing must unlock body scroll');
  assert.equal(await page.evaluate(() => document.getElementById('reader').classList.contains('md-preview-full')), false, 'Closing must clear the fullscreen class');

  // A document with its own "目录" heading must not render a second auto TOC, and its anchors must jump.
  const tocSeed = await page.evaluate(async () => {
    const pid = appState.activeId; const fileId = crypto.randomUUID(); const recId = crypto.randomUUID();
    const pad = '正文。'.repeat(150);
    const md = '# 自建目录\n\n## 目录\n\n- [第一节](#first-section)\n- [第二节](#second-section)\n- [第三节](#third-section)\n\n## 第一节\n\n' + pad + '\n\n## 第二节\n\n' + pad + '\n\n## 第三节\n\n' + pad + '\n';
    const blob = new Blob([md], { type: 'text/markdown' });
    await put({ id: recId, type: 'paper', title: '自建目录', body: '', bodyHtml: '<p>x</p>', date: today(), tags: [], status: statusOptions.paper[0], pinned: false, attachments: [{ id: fileId, name: 'toc.md', mime: 'text/markdown', size: blob.size, addedAt: new Date().toISOString() }] }, [{ key: fileKey(pid, fileId), blob }]);
    return { recId };
  });
  await page.evaluate(recId => showDetail(recId), tocSeed.recId);
  await page.locator('#detailFiles [data-open-attachment]').first().click();
  await page.locator('.md-preview-body .md-body').waitFor();
  const ownToc = await page.evaluate(() => ({
    autoToc: !!document.querySelector('.md-preview-body .md-toc'),
    ownHeading: [...document.querySelectorAll('.md-preview-body .md-body h2')].some(h => h.textContent === '目录'),
    anchors: [...document.querySelectorAll('.md-preview-body .md-body a[href^="#"]')].map(a => a.getAttribute('href'))
  }));
  assert.equal(ownToc.autoToc, false, 'Doc with its own 目录 heading must not render an auto TOC');
  assert.equal(ownToc.ownHeading, true, 'The authored 目录 heading must remain in the body');
  assert.deepEqual(ownToc.anchors, ['#第一节', '#第二节', '#第三节'], 'Own-TOC anchors must remap to heading ids');
  await page.locator('.md-preview-body .md-body a[href^="#"]').first().click();
  await page.waitForTimeout(600);
  const jumped = await page.evaluate(() => document.querySelector('.md-preview-body')?.scrollTop || 0);
  assert.ok(jumped > 0, `Own-TOC anchor click must scroll the body (got ${jumped})`);
  await page.locator('.md-preview-actions button', { hasText: '✕' }).click();

  // 本地图片解析 + 子 Markdown 内链跳转与返回栈
  const fixtureDir = await mkdtemp(join(tmpdir(), 'donote-md-refs-'));
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await mkdir(join(fixtureDir, 'assets'), { recursive: true });
  await writeFile(join(fixtureDir, 'assets', 'fig1.png'), pngBytes);
  await writeFile(join(fixtureDir, 'assets', 'fig2.png'), pngBytes);
  await writeFile(join(fixtureDir, 'main.md'), [
    '# 主文档', '',
    '[进入子文档](sub.md#第二节)', '',
    'Obsidian 链接：[[sub]]', '',
    '| 文档 | 说明 |', '| --- | --- |',
    '| `sub.md` | 行内代码书写的文档路径 |', '',
    '![图一](assets/fig1.png)', '',
    '![反斜杠图](assets\\fig2.png)', '',
    '![未导入图](C:\\Users\\Nobody\\Pictures\\missing.png)', ''
  ].join('\n'));
  await writeFile(join(fixtureDir, 'sub.md'), [
    '# 子文档', '', '## 第一节', '', '正文甲。'.repeat(600), '',
    '## 第二节', '', '正文乙。'.repeat(600), '',
    '## 第三节', '', '正文丙。'.repeat(600), ''
  ].join('\n'));
  await page.setInputFiles('#existingFileInput', [
    join(fixtureDir, 'main.md'), join(fixtureDir, 'sub.md'),
    join(fixtureDir, 'assets', 'fig1.png'), join(fixtureDir, 'assets', 'fig2.png')
  ]);
  await page.waitForFunction(() => records.some(r => r.title === 'main'), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    const rec = records.find(r => r.title === 'main');
    const md = rec.attachments.find(a => /\.md$/i.test(a.name));
    await openAttachment(md);
  });
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('.md-preview-body .md-body img')];
    return imgs.length === 2 && imgs.every(img => img.naturalWidth > 0);
  }, null, { timeout: 10000 });
  const mdLocal = await page.evaluate(() => ({
    images: [...document.querySelectorAll('.md-preview-body .md-body img')].map(img => ({ blob: img.src.startsWith('blob:'), w: img.naturalWidth })),
    missing: [...document.querySelectorAll('.md-preview-body .md-missing-image')].map(el => el.textContent),
    obsidianLink: [...document.querySelectorAll('.md-preview-body .md-body a')].some(a => a.textContent.trim() === 'sub')
  }));
  assert.equal(mdLocal.images.length, 2, 'Both local images must render');
  assert.ok(mdLocal.images.every(img => img.blob && img.w > 0), 'Local images must resolve to blob URLs');
  assert.equal(mdLocal.missing.length, 1, 'Unimported image must show a diagnostic placeholder');
  assert.match(mdLocal.missing[0], /missing\.png/, 'Placeholder must name the missing image');
  assert.equal(mdLocal.obsidianLink, true, 'Obsidian [[sub]] link must render as a link');
  const codeRef = await page.evaluate(() => {
    const link = document.querySelector('.md-preview-body .md-body a.md-code-link code');
    return { exists: !!link, text: link?.textContent || '' };
  });
  assert.equal(codeRef.exists, true, 'Inline-code document path must become a clickable link');
  assert.equal(codeRef.text, 'sub.md', 'Inline-code link must keep the original path text');
  await page.evaluate(() => document.querySelector('.md-preview-body .md-body a.md-code-link').click());
  await page.waitForFunction(() => document.querySelector('.md-preview-body .md-body h1')?.textContent === '子文档', null, { timeout: 8000 });
  await page.evaluate(() => {
    [...document.querySelectorAll('.md-preview-actions button')].find(b => /上一文档/.test(b.textContent))?.click();
  });
  await page.waitForFunction(() => document.querySelector('.md-preview-body .md-body h1')?.textContent === '主文档', null, { timeout: 8000 });
  await page.evaluate(() => {
    const link = [...document.querySelectorAll('.md-preview-body .md-body a[href]')].find(a => /sub\.md/.test(a.getAttribute('href')));
    link.click();
  });
  await page.waitForFunction(() => document.querySelector('.md-preview-body .md-body h1')?.textContent === '子文档', null, { timeout: 8000 });
  await page.waitForTimeout(500);
  const nested = await page.evaluate(() => ({
    scrollTop: document.querySelector('.md-preview-body')?.scrollTop || 0,
    backVisible: [...document.querySelectorAll('.md-preview-actions button')].some(b => /上一文档/.test(b.textContent) && !b.hidden)
  }));
  assert.ok(nested.scrollTop > 0, `Navigating to #第二节 must scroll the sub document (got ${nested.scrollTop})`);
  assert.equal(nested.backVisible, true, 'Back button must appear after navigating to a sub document');
  await page.evaluate(() => {
    [...document.querySelectorAll('.md-preview-actions button')].find(b => /上一文档/.test(b.textContent))?.click();
  });
  await page.waitForFunction(() => document.querySelector('.md-preview-body .md-body h1')?.textContent === '主文档', null, { timeout: 8000 });
  await page.locator('.md-preview-actions button', { hasText: '✕' }).click();
  await rm(fixtureDir, { recursive: true, force: true });

  // 多色高亮与批注：划词 6 色高亮、写批注、换色、筛选、持久重开、编辑后重锚定与内置删除确认
  await page.evaluate(recId => showDetail(recId), seed.recId);
  await page.locator('#detailFiles [data-open-attachment]').first().click();
  await page.locator('.md-preview-body .md-body').waitFor({ timeout: 6000 });
  const selectSnippet = async snippet => {
    await page.evaluate(text => {
      const article = document.querySelector('.md-preview-body .md-body');
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const idx = node.data.indexOf(text);
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + text.length);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          article.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
          return true;
        }
      }
      return false;
    }, snippet);
    await page.locator('.md-hl-popover:not([hidden])').waitFor({ timeout: 4000 });
  };
  await selectSnippet('粗体');
  assert.equal(await page.locator('.md-hl-popover .md-hl-swatch').count(), 6, 'Highlight popover must offer 6 colors');
  await page.locator('.md-hl-popover .md-hl-swatch[data-md-color="green"]').click();
  await page.locator('.md-preview-body mark.md-hl[data-color="green"]').waitFor({ timeout: 4000 });

  await selectSnippet('行内代码');
  await page.locator('.md-hl-popover .md-hl-pop-btn', { hasText: /^批注$/ }).click();
  await page.locator('.md-hl-popover .md-hl-swatch[data-md-color="blue"]').click();
  await page.locator('.md-hl-popover .md-hl-pop-textarea').fill('检查代码块的边界条件');
  await page.locator('.md-hl-popover .md-hl-pop-btn', { hasText: /^保存批注$/ }).click();
  await page.locator('.md-preview-body mark.md-hl.has-note[data-color="blue"]').waitFor({ timeout: 4000 });
  assert.equal(await page.locator('.md-annot-sidebar:not([hidden]) .md-annot-card').count(), 2, 'Sidebar must open with 2 highlights');

  // 点击正文高亮换色为紫色
  await page.locator('.md-preview-body mark.md-hl[data-color="blue"]').first().click();
  await page.locator('.md-hl-popover:not([hidden]) .md-hl-swatch[data-md-color="purple"]').click();
  await page.locator('.md-preview-body mark.md-hl[data-color="purple"]').waitFor({ timeout: 4000 });
  await page.keyboard.press('Escape');

  // 侧栏颜色过滤与仅看批注过滤
  await page.locator('.md-annot-sidebar [data-filter-color="purple"]').click();
  assert.equal(await page.locator('.md-annot-sidebar .md-annot-card').count(), 1, 'Color filter must show only purple marks');
  await page.locator('.md-annot-sidebar [data-filter-color="all"]').click();
  await page.locator('.md-annot-sidebar [data-filter-noted]').click();
  assert.equal(await page.locator('.md-annot-sidebar .md-annot-card').count(), 1, 'Noted-only filter must show only annotated marks');
  await page.locator('.md-annot-sidebar [data-filter-noted]').click();

  // 关闭后重新打开，验证持久化与重锚定
  await page.evaluate(() => window.DoNoteMdAnnotations?.waitForSave?.());
  await page.locator('.md-preview-actions button', { hasText: '✕' }).click();
  await page.waitForFunction(() => !document.getElementById('reader').open, null, { timeout: 6000 });
  await page.locator('#detailFiles [data-open-attachment]').first().click();
  await page.locator('.md-preview-body mark.md-hl[data-color="green"]').waitFor({ timeout: 6000 });
  await page.locator('.md-preview-body mark.md-hl.has-note[data-color="purple"]').waitFor({ timeout: 6000 });

  // 删除带批注高亮时走内置 #donoteConfirmDialog 确认弹窗
  await page.locator('.md-preview-actions .md-annot-toggle').click();
  await page.locator('.md-annot-sidebar .md-annot-card').nth(1).locator('button', { hasText: '删除' }).click();
  await page.locator('#donoteConfirmDialog[open]').waitFor({ timeout: 4000 });
  await page.locator('#donoteConfirmOk').click();
  await page.waitForFunction(() => document.querySelectorAll('.md-preview-body mark.md-hl').length === 1, null, { timeout: 6000 });
  await page.locator('.md-preview-actions button', { hasText: '✕' }).click();

  assert.deepEqual(errors, [], 'Zero page errors allowed');
  console.log('PASS test-md-preview: preview, TOC, GFM table, hljs, tasks, footnotes, KaTeX, safe links, attachments on top, fullscreen, single toolbar, scroll lock, edit & save, local images, nested md navigation, multi-color highlights & annotations');
} finally {
  await browser.close().catch(() => {});
}
