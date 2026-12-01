/**
 * [INPUT]: 依赖全局 markdownit / markdownitFootnote / markdownitTaskLists / hljs、KaTeX auto-render 与 #reader 对话框。
 * [OUTPUT]: 挂载 window.DoNoteMdPreview，提供 isMarkdown、render 与 openAttachment，把 .md 附件渲染为带目录、脚注、任务列表、代码高亮与公式的预览，并支持全屏、分栏编辑与保存回附件。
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
    if (typeof markdownitFootnote === 'function') md.use(markdownitFootnote);
    if (typeof markdownitTaskLists === 'function') md.use(markdownitTaskLists, { enabled: true, label: false });
    renderer = md;
    return md;
  }

  function shieldMath(source) {
    const slots = [];
    const stash = match => {
      const key = MARK + slots.length + '@@';
      slots.push(match);
      return key;
    };
    const shielded = String(source || '')
      .replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, stash)
      .replace(/\\\([\s\S]+?\\\)|\$(?!\s)(?:\\.|[^$\r\n])+?(?<!\s)\$/g, stash);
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

  function stripFrontMatter(source) {
    const match = String(source || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!match) return { body: String(source || ''), meta: [] };
    const meta = match[1].split(/\r?\n/).map(line => line.match(/^([\w-]+)\s*:\s*(.+)$/)).filter(Boolean)
      .map(item => [item[1], item[2].trim().replace(/^["']|["']$/g, '')]);
    return { body: String(source || '').slice(match[0].length), meta };
  }

  function decorate(root, headings) {
    const used = new Set();
    for (const heading of root.querySelectorAll('h1, h2, h3')) {
      const id = slugify(heading.textContent, used);
      heading.id = id;
      headings.push({ level: Number(heading.tagName.slice(1)), text: heading.textContent, id });
    }
    // 修正文档自带目录里来自其他生成器的锚点：按标题文本归一化匹配到本页标题。
    const byNormalized = new Map();
    for (const heading of headings) byNormalized.set(normalizeSlug(heading.text), heading.id);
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
    const { body, meta } = stripFrontMatter(source);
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

  function mount(container, source, { toc: withToc = true } = {}) {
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
  }

  async function openAttachment(file, blob) {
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
    actions.append(fullButton, editButton, saveButton, downloadButton, closeButton);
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
    fullButton.textContent = '还原';
    fullButton.setAttribute('aria-pressed', 'true');

    const state = { file, blob, text: '', dirty: false, editing: false };
    state.text = await blob.text();
    const renderBody = () => {
      body.hidden = false;
      mount(body, state.text);
    };
    renderBody();

    let liveTimer = 0;
    const renderLive = () => mount(live, source.value, { toc: false });

    const enterEdit = () => {
      state.editing = true;
      state.dirty = false;
      body.hidden = true;
      edit.hidden = false;
      source.value = state.text;
      saveButton.hidden = false;
      editButton.textContent = '取消';
      renderLive();
      source.focus();
    };
    const exitEdit = () => {
      state.editing = false;
      state.dirty = false;
      edit.hidden = true;
      saveButton.hidden = true;
      editButton.textContent = '编辑';
      renderBody();
    };

    const save = async () => {
      if (!state.editing || saveButton.disabled) return;
      saveButton.disabled = true;
      try {
        const text = source.value;
        if (text === state.text) {
          exitEdit();
          toast('没有需要保存的修改。');
          return;
        }
        await writeMarkdown(state, text);
        state.text = text;
        state.dirty = false;
        info.textContent = sizeText(state.blob);
        exitEdit();
        toast('Markdown 已保存');
      } catch (error) {
        toast(error.message);
      } finally {
        saveButton.disabled = false;
      }
    };

    fullButton.onclick = () => {
      const on = reader.classList.toggle('md-preview-full');
      fullButton.textContent = on ? '还原' : '全屏';
      fullButton.setAttribute('aria-pressed', String(on));
    };
    downloadButton.onclick = () => { const dl = document.getElementById('readerDownload'); if (dl) dl.click(); };
    closeButton.onclick = () => reader.close();
    editButton.onclick = () => {
      if (!state.editing) {
        enterEdit();
        return;
      }
      if (state.dirty && !confirm('放弃未保存的修改？')) return;
      exitEdit();
    };
    saveButton.onclick = () => void save();
    source.addEventListener('input', () => {
      state.dirty = true;
      clearTimeout(liveTimer);
      liveTimer = setTimeout(renderLive, 220);
    });
    source.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    });

    const guardClick = event => {
      if (!state.dirty) return;
      const close = event.target.closest?.('[data-close="reader"]');
      if (!close) return;
      event.preventDefault();
      event.stopPropagation();
      if (confirm('有未保存的修改，确定关闭？')) {
        state.dirty = false;
        close.click();
      }
    };
    const guardCancel = event => {
      if (!state.dirty) return;
      event.preventDefault();
      if (confirm('有未保存的修改，确定关闭？')) {
        state.dirty = false;
        reader.close();
      }
    };
    const cleanup = () => {
      clearTimeout(liveTimer);
      reader.classList.remove('md-preview-full', 'md-preview-mode');
      lockBodyScroll(false);
      reader.removeEventListener('click', guardClick, true);
      reader.removeEventListener('cancel', guardCancel);
      reader.removeEventListener('close', cleanup);
    };
    reader.addEventListener('click', guardClick, true);
    reader.addEventListener('cancel', guardCancel);
    reader.addEventListener('close', cleanup);
  }

  function open({ title = 'Markdown', markdown = '' } = {}) {
    return openAttachment({ name: title, size: new Blob([String(markdown)]).size }, new Blob([String(markdown)], { type: 'text/markdown' }));
  }

  window.DoNoteMdPreview = { isMarkdown, render, mount, openAttachment, open };
})();
