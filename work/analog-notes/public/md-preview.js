/**
 * [INPUT]: 依赖全局 markdownit / markdownitFootnote / markdownitTaskLists / hljs、KaTeX auto-render 与 #reader 对话框。
 * [OUTPUT]: 挂载 window.DoNoteMdPreview，提供 isMarkdown、render 与 openAttachment，把 .md 附件渲染为带目录、脚注、任务列表、代码高亮与公式的预览，并支持全屏、分栏编辑与保存回附件、本地图片按附件解析、子 Markdown 内链跳转与返回栈。
 * [POS]: Markdown 预览层，供附件打开与后续任意 MD 视图复用；只读渲染，不修改记录或附件。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const MARK = '@@DONOTEMD';
  let renderer = null;

  function escapeHtml(text) {
    return String(text || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function isMarkdown(file) {
    return !!file && (/\.(md|markdown)$/i.test(file.name || '') || file.mime === 'text/markdown');
  }

  function ensureRenderer() {
    if (renderer) return renderer;
    if (typeof markdownit !== 'function') return null;
    const md = markdownit({
      html: false,
      linkify: true,
      typographer: true,
      breaks: false,
      highlight(code, lang) {
        if (typeof hljs !== 'undefined' && lang && hljs.getLanguage(lang)) {
          try {
            return '<pre class="hljs"><code class="language-' + escapeHtml(lang) + '">'
              + hljs.highlight(code, { language: lang, ignoreIllegals: true }).value + '</code></pre>';
          } catch {}
        }
        return '<pre class="hljs"><code>' + escapeHtml(code) + '</code></pre>';
      }
    });
    if (md.linkify && typeof md.linkify.set === 'function') md.linkify.set({ fuzzyLink: false });
    if (typeof markdownitFootnote === 'function') md.use(markdownitFootnote);
    if (typeof markdownitTaskLists === 'function') md.use(markdownitTaskLists, { enabled: true, label: false });
    renderer = md;
    return md;
  }

  function shieldMath(source) {
    const slots = [];
    const codeSlots = [];
    const stash = match => {
      const key = MARK + slots.length + '@@';
      slots.push(match);
      return key;
    };
    const stashCode = match => {
      const key = '@@DONOTECODE' + codeSlots.length + '@@';
      codeSlots.push(match);
      return key;
    };
    const masked = String(source || '')
      .replace(/(^|\r?\n)(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?\r?\n\2[ \t]*(?=\r?\n|$)/g, stashCode)
      .replace(/`[^`\r\n]+`/g, stashCode);
    const shielded = masked
      .replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, stash)
      .replace(/\\\([\s\S]+?\\\)|\$(?!\s)(?:\\.|[^$\r\n])+?(?<!\s)\$/g, stash)
      .replace(/@@DONOTECODE(\d+)@@/g, (_, idx) => codeSlots[Number(idx)] ?? '');
    return { shielded, slots };
  }

  function restoreMath(root, slots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (!node.data.includes(MARK)) continue;
      node.data = node.data.replace(new RegExp(MARK + '(\\d+)@@', 'g'), (_, index) => slots[Number(index)] ?? '');
    }
  }

  function slugify(text, used) {
    const base = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
    let slug = base;
    let suffix = 2;
    while (used.has(slug)) slug = base + '-' + suffix++;
    used.add(slug);
    return slug;
  }

  function normalizeSlug(text) {
    return String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  }

  // ── 本地引用解析：把 Markdown 里的相对路径映射回已入库附件 ──
  let activePreview = null;
  const previewHistory = [];

  function normalizeDocPath(raw) {
    let value = String(raw || '').trim();
    try { value = decodeURIComponent(value); } catch {}
    value = value.replace(/\\/g, '/').split(/[?#]/)[0].replace(/^\.\//, '');
    const parts = [];
    for (const part of value.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') parts.pop();
      else parts.push(part);
    }
    return parts.join('/');
  }

  function docBasename(path) {
    return String(path || '').split('/').filter(Boolean).pop() || '';
  }

  function currentRecords() {
    try { return typeof records !== 'undefined' && Array.isArray(records) ? records : []; } catch { return []; }
  }

  function recordOfFile(fileId) {
    if (!fileId) return null;
    return currentRecords().find(r => (r.attachments || []).some(a => a.id === fileId)) || null;
  }

  function isImageAttachment(att) {
    return /^image\//i.test(att?.mime || '') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(att?.name || '');
  }

  function sourcePathMatches(attSourcePath, target) {
    const sp = normalizeDocPath(attSourcePath).toLowerCase();
    if (!sp || !target) return false;
    const want = normalizeDocPath(target).toLowerCase();
    return sp === want || sp.endsWith('/' + want);
  }

  function findImageForRef(refPath, ownerRecord, ownerSourcePath) {
    const resolved = (ownerSourcePath && typeof resolveRelativeMdPath === 'function')
      ? resolveRelativeMdPath(ownerSourcePath, refPath).resolvedPath
      : normalizeDocPath(refPath);
    const wantExact = normalizeDocPath(resolved).toLowerCase();
    const base = docBasename(refPath).toLowerCase();
    // 1. 有目录上下文时优先全库精确匹配 sourcePath
    if (wantExact.includes('/')) {
      for (const rec of currentRecords()) {
        for (const att of (rec.attachments || [])) {
          if (isImageAttachment(att) && normalizeDocPath(att.sourcePath).toLowerCase() === wantExact) return { record: rec, att };
        }
      }
    }
    // 2. 当前记录内优先匹配（伴随配图）
    if (ownerRecord) {
      const own = (ownerRecord.attachments || []).find(a => isImageAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || (a.name || '').toLowerCase() === base));
      if (own) return { record: ownerRecord, att: own };
    }
    // 3. 同文件夹兄弟记录匹配（「选择文件夹导入」场景）
    if (ownerRecord && ownerRecord.folderId) {
      for (const rec of currentRecords()) {
        if (rec === ownerRecord || rec.folderId !== ownerRecord.folderId) continue;
        const hit = (rec.attachments || []).find(a => isImageAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || (a.name || '').toLowerCase() === base));
        if (hit) return { record: rec, att: hit };
      }
    }
    // 4. 跨记录按带目录的 sourcePath 后缀匹配
    if (wantExact.includes('/')) {
      for (const rec of currentRecords()) {
        for (const att of (rec.attachments || [])) {
          if (isImageAttachment(att) && sourcePathMatches(att.sourcePath, resolved)) return { record: rec, att };
        }
      }
    }
    // 5. 存量数据按全库唯一文件名兜底；同名多份时宁可不配也不配错。
    const candidates = [];
    for (const rec of currentRecords()) {
      const hit = (rec.attachments || []).find(a => isImageAttachment(a) && (a.name || '').toLowerCase() === base);
      if (hit) candidates.push({ record: rec, att: hit });
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  function findNoteForPath(path, ctx) {
    const resolved = (ctx.ownerSourcePath && typeof resolveRelativeMdPath === 'function')
      ? resolveRelativeMdPath(ctx.ownerSourcePath, path).resolvedPath
      : normalizeDocPath(path);
    const wantExact = normalizeDocPath(resolved).toLowerCase();
    const base = docBasename(path).toLowerCase();
    const isMd = a => /\.(md|markdown)$/i.test(a?.name || '');
    // 1. 有目录上下文时优先全库精确匹配 sourcePath
    if (wantExact.includes('/')) {
      for (const rec of currentRecords()) {
        for (const att of (rec.attachments || [])) {
          if (isMd(att) && normalizeDocPath(att.sourcePath).toLowerCase() === wantExact) return { record: rec, file: att };
        }
      }
    }
    // 2. 当前记录内优先匹配（同记录含多份嵌套 .md 附件场景）
    if (ctx.ownerRecord) {
      const own = (ctx.ownerRecord.attachments || []).find(a => isMd(a) && a.id !== ctx.file?.id && (sourcePathMatches(a.sourcePath, resolved) || (a.name || '').toLowerCase() === base));
      if (own) return { record: ctx.ownerRecord, file: own };
    }
    // 3. 同文件夹按附件文件名或标题匹配
    const sameFolder = ctx.ownerRecord?.folderId
      ? currentRecords().filter(r => r !== ctx.ownerRecord && r.folderId === ctx.ownerRecord.folderId)
      : [];
    for (const rec of sameFolder) {
      const hit = (rec.attachments || []).find(a => isMd(a) && (sourcePathMatches(a.sourcePath, resolved) || (a.name || '').toLowerCase() === base));
      if (hit) return { record: rec, file: hit };
    }
    const stem = base.replace(/\.(md|markdown)$/i, '');
    const byTitle = sameFolder.find(rec => String(rec.title || '').trim().toLowerCase() === stem);
    if (byTitle) {
      const file = (byTitle.attachments || []).find(isMd);
      if (file) return { record: byTitle, file };
    }
    // 4. 跨记录按带目录的 sourcePath 后缀匹配
    if (wantExact.includes('/')) {
      for (const rec of currentRecords()) {
        for (const att of (rec.attachments || [])) {
          if (isMd(att) && sourcePathMatches(att.sourcePath, resolved)) return { record: rec, file: att };
        }
      }
    }
    // 5. 全库唯一同名 md 视为目标
    const matches = [];
    for (const rec of currentRecords()) {
      const hit = (rec.attachments || []).find(a => isMd(a) && a.id !== ctx.file?.id && (a.name || '').toLowerCase() === base);
      if (hit) matches.push({ record: rec, file: hit });
    }
    return matches.length === 1 ? matches[0] : null;
  }

  function splitLocalHref(href) {
    const raw = String(href || '');
    const hashIndex = raw.indexOf('#');
    const pathRaw = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
    const anchor = hashIndex >= 0 ? raw.slice(hashIndex + 1) : '';
    let decoded = pathRaw;
    try { decoded = decodeURIComponent(pathRaw); } catch {}
    return { path: decoded.replace(/\\/g, '/'), anchor };
  }

  function revokeContainerUrls(container) {
    const urls = container?.__mdObjectUrls;
    if (Array.isArray(urls)) for (const url of urls) { try { URL.revokeObjectURL(url); } catch {} }
    if (container) container.__mdObjectUrls = null;
  }

  function markMissingImage(img, raw) {
    const span = document.createElement('span');
    span.className = 'md-missing-image';
    const alt = (img.getAttribute('alt') || '').trim();
    const base = docBasename(raw);
    const label = alt && alt !== base ? alt + ' · ' + base : (base || alt);
    span.textContent = '［图片：' + label + '，未随 Markdown 导入］';
    img.replaceWith(span);
  }

  const mdImgUrlCache = new Map();
  function resolvePreviewImages(article, ownerRecord, ownerSourcePath) {
    if (typeof readBlob !== 'function' || typeof appState === 'undefined') return;
    const profileId = appState.activeId;
    const urls = [];
    for (const img of [...article.querySelectorAll('img')]) {
      const raw = img.getAttribute('src') || '';
      if (!raw || /^(https?:|data:|blob:|mailto:)/i.test(raw)) continue;
      img.removeAttribute('src');
      const found = findImageForRef(raw, ownerRecord, ownerSourcePath);
      if (!found) { markMissingImage(img, raw); continue; }
      const cacheKey = `${profileId}:${found.att.id}`;
      const cached = mdImgUrlCache.get(cacheKey);
      if (cached) { img.classList.remove('is-broken'); img.src = cached; continue; }
      readBlob(found.att.id, profileId, { fromSync: true }).then(blob => {
        if (!blob) { if (img.isConnected) markMissingImage(img, raw); return; }
        const url = URL.createObjectURL(blob);
        if (mdImgUrlCache.size > 200) { const firstKey = mdImgUrlCache.keys().next().value; try { URL.revokeObjectURL(mdImgUrlCache.get(firstKey)); } catch {} mdImgUrlCache.delete(firstKey); }
        mdImgUrlCache.set(cacheKey, url);
        if (!img.isConnected) return;
        img.classList.remove('is-broken');
        img.src = url;
      }).catch(() => { if (img.isConnected) markMissingImage(img, raw); });
    }
    article.__mdObjectUrls = urls;
  }

  function wireLocalLinks(article, ctx) {
    for (const anchor of article.querySelectorAll('a[href]')) {
      const href = (anchor.getAttribute('href') || '').trim();
      if (/^(javascript|vbscript|data):/i.test(href)) { anchor.removeAttribute('href'); continue; }
      if (!href || href.startsWith('#') || /^(https?:|mailto:)/i.test(href)) continue;
      const { path, anchor: fragment } = splitLocalHref(href);
      if (!path) continue;
      anchor.classList.add('md-local-link');
      anchor.addEventListener('click', event => {
        event.preventDefault();
        if (!/\.(md|markdown)$/i.test(path)) {
          if (typeof toast === 'function') toast('本地文件链接：请在资料库中打开「' + docBasename(path) + '」');
          return;
        }
        const target = findNoteForPath(path, ctx);
        if (!target) {
          if (typeof toast === 'function') toast('「' + path + '」尚未导入，请先导入所在文件夹。');
          return;
        }
        ctx.onNavigate?.(target.record, target.file, fragment);
      });
    }
  }

  function wireCodeDocRefs(article, ctx) {
    // 表格与正文常用行内代码书写文档路径（如 `../prng_teaching/xxx.md`）；指向已导入文档时变为可点击链接。
    for (const code of article.querySelectorAll('code')) {
      if (code.closest('pre') || code.closest('a')) continue;
      const text = (code.textContent || '').trim();
      if (!text || /[\r\n]/.test(text) || /^(https?:|mailto:|data:|javascript:)/i.test(text)) continue;
      const { path, anchor } = splitLocalHref(text);
      if (!/\.(md|markdown)$/i.test(path)) continue;
      const target = findNoteForPath(path, ctx);
      if (!target) continue;
      const link = document.createElement('a');
      link.className = 'md-local-link md-code-link';
      link.href = '#';
      link.title = '打开《' + (target.file?.name || target.record?.title || path) + '》';
      code.replaceWith(link);
      link.append(code);
      link.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        ctx.onNavigate?.(target.record, target.file, anchor);
      });
    }
  }

  function scrollToAnchor(container, anchor) {
    let fragment = String(anchor || '').trim();
    try { fragment = decodeURIComponent(fragment); } catch {}
    if (!fragment) return;
    const direct = container.querySelector('#' + CSS.escape(fragment));
    if (direct) { direct.scrollIntoView({ block: 'start' }); return; }
    const wanted = normalizeSlug(fragment);
    for (const heading of container.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (normalizeSlug(heading.textContent) === wanted) { heading.scrollIntoView({ block: 'start' }); return; }
    }
  }

  function stripFrontMatter(source) {
    const match = String(source || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!match) return { body: String(source || ''), meta: [] };
    const meta = match[1].split(/\r?\n/).map(line => line.match(/^([\w-]+)\s*:\s*(.+)$/)).filter(Boolean)
      .map(item => [item[1], item[2].trim().replace(/^["']|["']$/g, '')]);
    return { body: String(source || '').slice(match[0].length), meta };
  }

  function decorate(root, headings) {
    const used = new Set();
    for (const heading of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const id = slugify(heading.textContent, used);
      heading.id = id;
      const level = Number(heading.tagName.slice(1));
      if (level <= 3) headings.push({ level, text: heading.textContent, id });
    }
    // 修正文档自带目录里来自其他生成器的锚点：按标题文本归一化匹配到本页标题。
    const byNormalized = new Map();
    for (const heading of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const key = normalizeSlug(heading.textContent);
      if (key && !byNormalized.has(key)) byNormalized.set(key, heading.id);
    }
    for (const anchor of root.querySelectorAll('a[href^="#"]')) {
      const raw = anchor.getAttribute('href').slice(1);
      let fragment = '';
      try { fragment = decodeURIComponent(raw); } catch { fragment = raw; }
      if (!fragment || root.querySelector('#' + CSS.escape(fragment))) continue;
      let targetId = byNormalized.get(normalizeSlug(fragment));
      // 锚点 slug 与标题文本对不上（如英文 slug 指向中文标题）时，改用链接文字匹配标题。
      if (!targetId) targetId = byNormalized.get(normalizeSlug(anchor.textContent));
      if (targetId) anchor.setAttribute('href', '#' + targetId);
    }
    for (const anchor of root.querySelectorAll('a[href]')) {
      try {
        const url = new URL(anchor.getAttribute('href'), location.href);
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
        }
      } catch {
        anchor.removeAttribute('href');
      }
    }
    for (const image of root.querySelectorAll('img')) {
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.classList.add('is-broken'), { once: true });
    }
  }

  function render(source) {
    const md = ensureRenderer();
    if (!md) return { html: '<pre>' + escapeHtml(source) + '</pre>', headings: [], meta: [] };
    // 复用导入层的 Obsidian 语法转换（[[doc]] / ![[img.png|宽]]），保持导入与预览一致。
    const prepared = typeof preprocessMarkdownImages === 'function' ? preprocessMarkdownImages(source) : source;
    const { body, meta } = stripFrontMatter(prepared);
    const { shielded, slots } = shieldMath(body);
    const template = document.createElement('template');
    template.innerHTML = md.render(shielded);
    restoreMath(template.content, slots);
    const headings = [];
    decorate(template.content, headings);
    return { html: template.innerHTML, headings, meta };
  }

  function buildMeta(meta) {
    const box = document.createElement('dl');
    box.className = 'md-meta';
    for (const [key, value] of meta) {
      const term = document.createElement('dt');
      term.textContent = key;
      const detail = document.createElement('dd');
      detail.textContent = value;
      box.append(term, detail);
    }
    return box;
  }

  function buildToc(headings) {
    if (headings.length < 3) return null;
    // 文档自带的「目录」章节优先，避免与自动目录重复。
    if (headings.some(h => /^(目录|目 录|contents|table of contents|toc)$/i.test(h.text.trim()))) return null;
    const details = document.createElement('details');
    details.className = 'md-toc';
    details.open = headings.length <= 8;
    const summary = document.createElement('summary');
    summary.textContent = '目录 · ' + headings.length + ' 节';
    details.append(summary);
    const nav = document.createElement('nav');
    for (const heading of headings) {
      const link = document.createElement('a');
      link.href = '#' + heading.id;
      link.textContent = heading.text;
      link.dataset.mdToc = heading.id;
      link.style.paddingLeft = (heading.level - 1) * 14 + 'px';
      nav.append(link);
    }
    details.append(nav);
    return details;
  }

  function mount(container, source, { toc: withToc = true, file = null, onNavigate = null } = {}) {
    revokeContainerUrls(container);
    const { html, headings, meta } = render(source);
    container.replaceChildren();
    container.classList.add('md-preview');
    const layout = document.createElement('div');
    layout.className = 'md-preview-layout';
    const article = document.createElement('article');
    article.className = 'md-body';
    article.innerHTML = html;
    if (meta.length) article.prepend(buildMeta(meta));
    const toc = withToc ? buildToc(headings) : null;
    if (toc) layout.append(toc);
    layout.classList.toggle('has-toc', !!toc);
    layout.append(article);
    // 本地图片在挂载前解析（此时 article 尚未连接，不会触发相对路径请求）。
    const ownerRecord = file ? recordOfFile(file.id) : null;
    const ownerSourcePath = normalizeDocPath(
      file?.sourcePath
      || (ownerRecord && (ownerRecord.attachments || []).find(a => a.id === file?.id)?.sourcePath)
      || file?.name
      || ''
    );
    resolvePreviewImages(article, ownerRecord, ownerSourcePath);
    wireLocalLinks(article, { file, ownerRecord, ownerSourcePath, onNavigate });
    wireCodeDocRefs(article, { file, ownerRecord, ownerSourcePath, onNavigate });
    container.append(layout);
    if (typeof renderMathInElement === 'function') {
      try {
        renderMathInElement(article, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '\\[', right: '\\]', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\(', right: '\\)', display: false }
          ],
          throwOnError: false
        });
      } catch {}
    }
    container.querySelectorAll('a[href^="#"]').forEach(anchor => {
      anchor.addEventListener('click', event => {
        const raw = anchor.getAttribute('href').slice(1);
        let fragment = '';
        try { fragment = decodeURIComponent(raw); } catch { fragment = raw; }
        if (!fragment) return;
        const target = container.querySelector('#' + CSS.escape(fragment));
        if (!target) return;
        event.preventDefault();
        target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
    });
    return article;
  }

  function sizeText(blob) {
    return (Number(blob?.size) / 1024).toFixed(1) + ' KB · Markdown';
  }

  function makeButton(label, cls = 'secondary') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = cls;
    button.textContent = label;
    return button;
  }

  let scrollLocked = null;
  function lockBodyScroll(on) {
    if (on) {
      if (scrollLocked) return;
      scrollLocked = {
        html: document.documentElement.style.overflow,
        body: document.body.style.overflow
      };
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
    } else {
      if (!scrollLocked) return;
      document.documentElement.style.overflow = scrollLocked.html;
      document.body.style.overflow = scrollLocked.body;
      scrollLocked = null;
    }
  }

  function owningRecord(fileId) {
    try {
      return (typeof records !== 'undefined' ? records : []).find(record => (record.attachments || []).some(file => file.id === fileId)) || null;
    } catch {
      return null;
    }
  }

  async function writeMarkdown(state, text) {
    const profileId = typeof appState !== 'undefined' ? appState.activeId : '';
    if (!profileId) throw new Error('记录库尚未就绪。');
    const blob = new Blob([text], { type: 'text/markdown' });
    const record = owningRecord(state.file.id);
    if (record && typeof put === 'function') {
      const now = new Date().toISOString();
      await put({
        ...record,
        attachments: record.attachments.map(file => file.id === state.file.id ? { ...file, size: blob.size, mime: 'text/markdown', updatedAt: now } : file)
      }, [{ key: fileKey(profileId, state.file.id), blob }]);
    } else {
      if (typeof database === 'undefined') throw new Error('记录库尚未就绪。');
      const tx = database.transaction('files', 'readwrite');
      tx.objectStore('files').put(blob, fileKey(profileId, state.file.id));
      await transactionDone(tx);
    }
    state.file.size = blob.size;
    state.blob = blob;
    if (activePreview && activePreview.file?.id === state.file.id) activePreview.blob = blob;
  }

  async function openAttachment(file, blob, options = {}) {
    if (options.viaNavigation) {
      if (activePreview && options.pushHistory !== false) {
        previewHistory.push({ file: activePreview.file, blob: activePreview.blob, scrollTop: activePreview.getScrollTop?.() || 0 });
      }
    } else {
      previewHistory.length = 0;
    }
    if (activePreview) {
      try { activePreview.cleanup(); } catch {}
      activePreview = null;
    }
    const reader = document.getElementById('reader');
    const panel = document.createElement('div');
    panel.className = 'modalbody md-preview-panel';
    const head = document.createElement('div');
    head.className = 'md-preview-head';
    const meta = document.createElement('div');
    meta.className = 'md-preview-meta';
    const name = document.createElement('strong');
    name.textContent = file.name || 'Markdown';
    const info = document.createElement('span');
    info.textContent = sizeText(blob);
    meta.append(name, info);
    const actions = document.createElement('div');
    actions.className = 'md-preview-actions';
    const fullButton = makeButton('全屏');
    const editButton = makeButton('编辑');
    const saveButton = makeButton('保存', 'primary');
    saveButton.hidden = true;
    const downloadButton = makeButton('下载');
    downloadButton.title = '下载原文件';
    const closeButton = makeButton('✕', 'icon-button');
    closeButton.title = '关闭预览';
    const backButton = makeButton('← 上一文档');
    backButton.title = '返回上一份 Markdown';
    backButton.hidden = previewHistory.length === 0;
    actions.append(backButton, fullButton, editButton, saveButton, downloadButton, closeButton);
    head.append(meta, actions);

    const body = document.createElement('div');
    body.className = 'md-preview-body';
    const edit = document.createElement('div');
    edit.className = 'md-edit-grid';
    edit.hidden = true;
    const source = document.createElement('textarea');
    source.className = 'md-edit-source';
    source.spellcheck = false;
    source.setAttribute('aria-label', 'Markdown 源文');
    const live = document.createElement('div');
    live.className = 'md-edit-preview md-preview';
    edit.append(source, live);
    panel.append(head, body, edit);

    document.getElementById('readerTitle').textContent = file.name || 'Markdown';
    document.getElementById('readerContent').replaceChildren(panel);
    if (!reader.open) reader.showModal();
    reader.classList.add('md-preview-full', 'md-preview-mode');
    lockBodyScroll(true);
    fullButton.textContent = '退出全屏';
    fullButton.setAttribute('aria-pressed', 'true');

    const state = { file, blob, text: '', dirty: false, editing: false };
    let liveTimer = 0;
    const guardClick = async event => {
      if (!state.dirty) return;
      const close = event.target.closest?.('[data-close="reader"]');
      if (!close) return;
      event.preventDefault();
      event.stopPropagation();
      if (await donoteConfirm('有未保存的修改，确定关闭？', { title: '未保存的修改', confirmText: '确定关闭', danger: true })) {
        state.dirty = false;
        close.click();
      }
    };
    const guardCancel = async event => {
      if (!state.dirty) return;
      event.preventDefault();
      if (await donoteConfirm('有未保存的修改，确定关闭？', { title: '未保存的修改', confirmText: '确定关闭', danger: true })) {
        state.dirty = false;
        reader.close();
      }
    };
    let mindBraidBridge = null, notesStudioBridge = null, annotationsBridge = null;
    const cleanup = () => {
      try { mindBraidBridge?.cleanup?.(); } catch {}
      try { notesStudioBridge?.cleanup?.(); } catch {}
      try { annotationsBridge?.cleanup?.(); } catch {}
      mindBraidBridge = notesStudioBridge = annotationsBridge = null;
      clearTimeout(liveTimer);
      revokeContainerUrls(body);
      revokeContainerUrls(live);
      reader.classList.remove('md-preview-full', 'md-preview-mode');
      lockBodyScroll(false);
      reader.removeEventListener('click', guardClick, true);
      reader.removeEventListener('cancel', guardCancel);
      reader.removeEventListener('close', cleanup);
      if (!reader.open) previewHistory.length = 0;
      if (activePreview && activePreview.cleanup === cleanup) activePreview = null;
    };
    reader.addEventListener('click', guardClick, true);
    reader.addEventListener('cancel', guardCancel);
    reader.addEventListener('close', cleanup);
    activePreview = { file, blob, cleanup, getScrollTop: () => body.scrollTop };

    state.text = await blob.text();
    if (!reader.open || !panel.isConnected) return;
    const navigate = async (record, targetFile, anchor) => {
      if (state.dirty && !(await donoteConfirm('当前有未保存的修改，仍要跳转？', { title: '未保存的修改', confirmText: '仍要跳转', danger: true }))) return;
      state.dirty = false;
      void openNestedMarkdown(targetFile, anchor);
    };
    const renderBody = () => {
      body.hidden = false;
      mount(body, state.text, { file: state.file, onNavigate: navigate });
      annotationsBridge?.refresh?.();
    };
    renderBody();
    if (options.anchor) setTimeout(() => scrollToAnchor(body, options.anchor), 60);
    else if (options.scrollTop) requestAnimationFrame(() => { body.scrollTop = options.scrollTop; });

    const renderLive = () => mount(live, source.value, { toc: false, file: state.file, onNavigate: navigate });

    const enterEdit = () => {
      const ratio = body.scrollHeight > body.clientHeight ? body.scrollTop / (body.scrollHeight - body.clientHeight) : 0;
      state.editing = true; state.dirty = false;
      body.hidden = true; edit.hidden = false;
      source.value = state.text; saveButton.hidden = false; editButton.textContent = '完成编辑';
      renderLive(); source.focus();
      requestAnimationFrame(() => {
        source.scrollTop = Math.round(ratio * Math.max(0, source.scrollHeight - source.clientHeight));
        live.scrollTop = Math.round(ratio * Math.max(0, live.scrollHeight - live.clientHeight));
      });
    };
    source.addEventListener('scroll', () => {
      if (!state.editing || live.scrollHeight <= live.clientHeight) return;
      const r = source.scrollHeight > source.clientHeight ? source.scrollTop / (source.scrollHeight - source.clientHeight) : 0;
      live.scrollTop = Math.round(r * (live.scrollHeight - live.clientHeight));
    }, { passive: true });
    const exitEdit = () => {
      const ratio = source.scrollHeight > source.clientHeight ? source.scrollTop / (source.scrollHeight - source.clientHeight) : 0;
      state.editing = false; state.dirty = false;
      edit.hidden = true; saveButton.hidden = true; editButton.textContent = '编辑';
      renderBody();
      requestAnimationFrame(() => { body.scrollTop = Math.round(ratio * Math.max(0, body.scrollHeight - body.clientHeight)); });
    };

    const save = async () => {
      if (!state.editing || saveButton.disabled) return;
      saveButton.disabled = true;
      try {
        const text = source.value;
        if (text === state.text) { toast('当前已是最新内容'); return; }
        await writeMarkdown(state, text);
        state.text = text; state.dirty = false;
        info.textContent = sizeText(state.blob) + ' · 已保存';
        toast('Markdown 已保存（保留编辑位置）');
      } catch (error) { toast(error.message); }
      finally { saveButton.disabled = false; }
    };

    fullButton.onclick = () => {
      const on = reader.classList.toggle('md-preview-full');
      fullButton.textContent = on ? '退出全屏' : '全屏';
      fullButton.setAttribute('aria-pressed', String(on));
    };
    downloadButton.onclick = () => {
      const url = URL.createObjectURL(state.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = state.file?.name || 'document.md';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    closeButton.onclick = () => reader.close();
    backButton.onclick = async () => {
      if (state.dirty && !(await donoteConfirm('当前有未保存的修改，仍要返回？', { title: '未保存的修改', confirmText: '仍要返回', danger: true }))) return;
      state.dirty = false;
      goBackMarkdown();
    };
    editButton.onclick = async () => {
      if (!state.editing) {
        enterEdit();
        return;
      }
      if (state.dirty && !(await donoteConfirm('放弃未保存的修改？', { title: '未保存的修改', confirmText: '放弃修改', danger: true }))) return;
      exitEdit();
    };
    saveButton.onclick = () => void save();
    source.addEventListener('input', () => {
      state.dirty = source.value !== state.text;
      clearTimeout(liveTimer);
      liveTimer = setTimeout(renderLive, 220);
    });
    source.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    });
    mindBraidBridge = window.DoNoteMindBraidUI?.attachToMdPreview?.({
      panel, actions, body, edit, state, renderBody, save, info, sizeText, enterEdit, exitEdit, reader,
      onBlobSynced: nextBlob => { if (activePreview && activePreview.file?.id === state.file.id) activePreview.blob = nextBlob; },
      onNavigateFile: targetFile => openNestedMarkdown(targetFile)
    }) || null;
    notesStudioBridge = window.DoNoteNotesStudioUI?.attachToMdPreview?.({
      panel, actions, body, edit, source, saveButton, state, renderBody, save, enterEdit, exitEdit, reader
    }) || null;
    annotationsBridge = window.DoNoteMdAnnotations?.attachToMdPreview?.({
      panel, actions, body, edit, state, reader
    }) || null;
  }

  async function openNestedMarkdown(file, anchor) {
    const profileId = typeof appState !== 'undefined' ? appState.activeId : '';
    if (!profileId || typeof readBlob !== 'function') {
      if (typeof toast === 'function') toast('无法读取目标文档。');
      return;
    }
    try {
      const blob = await readBlob(file.id, profileId, { fromSync: true });
      if (!blob) throw new Error('目标文档为空。');
      await openAttachment(file, blob, { viaNavigation: true, anchor });
    } catch (error) {
      if (typeof toast === 'function') toast(error?.message || '无法打开目标文档。');
    }
  }

  function goBackMarkdown() {
    const prev = previewHistory.pop();
    if (!prev) return;
    void openAttachment(prev.file, prev.blob, { viaNavigation: true, pushHistory: false, scrollTop: prev.scrollTop || 0 });
  }

  function open({ title = 'Markdown', markdown = '' } = {}) {
    return openAttachment({ name: title, size: new Blob([String(markdown)]).size }, new Blob([String(markdown)], { type: 'text/markdown' }));
  }

  window.DoNoteMdPreview = { isMarkdown, render, mount, openAttachment, open };
})();
