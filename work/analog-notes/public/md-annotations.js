/**
 * [INPUT]: 依赖 window.DoNoteMdAnnotationsCore、md-preview.js 阅读面板上下文及全局 donoteConfirm / toast / put。
 * [OUTPUT]: 挂载 window.DoNoteMdAnnotations，提供 attachToMdPreview（划词多色高亮浮条、正文高亮点击换色与批注编辑气泡、右侧可折叠过滤批注侧栏、沉淀研究笔记与导出汇总），并透传核心存储接口。
 * [POS]: Markdown 预览器高亮与批注交互控制器，与 md-annotations-core.js 组成双文件分层架构。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const core = window.DoNoteMdAnnotationsCore;
  if (!core) return;
  const {
    MD_ANNOTATION_LIMIT, PALETTE, PALETTE_MAP, mdMarksKey, validColor,
    readPreferredColor, writePreferredColor, checkedMdAnnotations,
    fileMdAnnotations, persistMdAnnotations, waitForSave,
    captureArticleSelection, paintHighlights, formatMarkTime, buildExportMarkdown
  } = core;

  function positionPopover(popover, anchorRect) {
    popover.hidden = false;
    const popRect = popover.getBoundingClientRect();
    const margin = 12;
    let left = anchorRect.left + anchorRect.width / 2 - popRect.width / 2;
    left = Math.max(margin, Math.min(window.innerWidth - popRect.width - margin, left));
    let top = anchorRect.top - popRect.height - 10;
    if (top < margin) top = Math.min(window.innerHeight - popRect.height - margin, anchorRect.bottom + 10);
    top = Math.max(margin, top);
    popover.style.left = Math.round(left) + 'px';
    popover.style.top = Math.round(top) + 'px';
  }

  function makeBtn(label, cls = 'md-hl-pop-btn') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    return b;
  }

  function buildSwatchButtons(activeColor, titlePrefix, onPick) {
    const wrap = document.createElement('div');
    wrap.className = 'md-hl-swatches';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', '选择高亮颜色');
    const buttons = PALETTE.map(c => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'md-hl-swatch';
      b.dataset.mdColor = c.id;
      b.style.setProperty('--swatch', c.hex);
      b.title = titlePrefix ? titlePrefix + c.label : c.hint;
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', String(c.id === activeColor));
      b.onclick = () => onPick(c, buttons);
      wrap.append(b);
      return b;
    });
    return { wrap, buttons };
  }

  function attachToMdPreview(ctx) {
    const { panel, actions, body, state, reader } = ctx || {};
    if (!panel || !actions || !body) return { cleanup() {} };

    const profileId = typeof appState !== 'undefined' ? appState.activeId : '';
    const fileId = state?.file?.id || '';
    let marks = [];
    let anchoredIds = new Set();
    let preferredColor = readPreferredColor();
    let sidebarOpen = false;
    let filterColor = 'all';
    let filterNotedOnly = false;
    let selectedMarkId = '';
    let editingCardId = '';
    let inspectingMarkId = '';
    let destroyed = false;

    // 1. 阅读舞台包裹 body + 右侧批注栏（同步 body.hidden 兼容编辑/导图/WYSIWYG）
    const stage = document.createElement('div');
    stage.className = 'md-reading-stage';
    body.parentNode.insertBefore(stage, body);
    stage.append(body);

    const sidebar = document.createElement('aside');
    sidebar.className = 'md-annot-sidebar';
    sidebar.setAttribute('aria-label', 'Markdown 高亮与批注');
    sidebar.hidden = true;
    sidebar.innerHTML = `
      <header class="md-annot-side-head">
        <div class="md-annot-side-title">
          <h3>高亮与批注</h3>
          <span class="md-annot-side-count" data-annot-count>0 条</span>
        </div>
        <div class="md-annot-head-actions">
          <button type="button" class="secondary md-annot-head-btn" data-annot-copy title="复制批注汇总到剪贴板">复制</button>
          <button type="button" class="secondary md-annot-head-btn" data-annot-export title="导出 Markdown 批注汇总">导出</button>
          <button type="button" class="icon-button" data-annot-close title="收起批注栏" aria-label="收起批注栏">✕</button>
        </div>
      </header>
      <div class="md-annot-side-filters">
        <div class="md-annot-color-filter" role="group" aria-label="按颜色筛选">
          <button type="button" class="md-annot-filter-all" data-filter-color="all" aria-pressed="true">全部</button>
          ${PALETTE.map(c => `<button type="button" class="md-annot-filter-dot" data-filter-color="${c.id}" aria-pressed="false" title="${c.hint}" aria-label="仅看${c.label}" style="--swatch:${c.hex}"></button>`).join('')}
        </div>
        <button type="button" class="md-annot-filter-noted" data-filter-noted aria-pressed="false">仅看批注</button>
      </div>
      <div class="md-annot-list" data-annot-list></div>
      <footer class="md-annot-side-foot">
        <span class="md-annot-side-status" data-annot-status role="status">划选正文文字即可多色高亮与批注</span>
      </footer>`;
    stage.append(sidebar);

    // 2. 顶栏「批注」开关按钮
    const toggleBtn = makeBtn('批注', 'secondary md-annot-toggle');
    toggleBtn.title = '展开或收起高亮与批注侧栏';
    toggleBtn.setAttribute('aria-pressed', 'false');
    const downloadBtn = [...actions.querySelectorAll('button')].find(b => b.textContent.trim() === '下载');
    const closeBtn = [...actions.querySelectorAll('button')].find(b => b.textContent.trim() === '✕');
    if (downloadBtn) actions.insertBefore(toggleBtn, downloadBtn);
    else if (closeBtn) actions.insertBefore(toggleBtn, closeBtn);
    else actions.append(toggleBtn);

    // 3. 浮动选区/高亮操作气泡
    const popover = document.createElement('div');
    popover.className = 'md-hl-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', '高亮与批注工具');
    popover.hidden = true;
    panel.append(popover);

    const countEl = sidebar.querySelector('[data-annot-count]');
    const listEl = sidebar.querySelector('[data-annot-list]');
    const statusEl = sidebar.querySelector('[data-annot-status]');
    const notedFilterBtn = sidebar.querySelector('[data-filter-noted]');

    const setStatus = text => { if (statusEl) statusEl.textContent = text; };
    const currentArticle = () => body.querySelector('.md-body');

    function updateToggleBadge() {
      toggleBtn.textContent = marks.length ? `批注 · ${marks.length}` : '批注';
      toggleBtn.setAttribute('aria-pressed', String(sidebarOpen));
      if (countEl) countEl.textContent = `${marks.length} 条`;
    }

    function setSidebarOpen(open) {
      sidebarOpen = Boolean(open);
      sidebar.hidden = !sidebarOpen || body.hidden;
      updateToggleBadge();
    }

    function clearActiveMarkHighlight() {
      for (const el of body.querySelectorAll('.md-hl.is-active, .md-hl-katex.is-active')) {
        el.classList.remove('is-active');
      }
    }

    function closePopover() {
      popover.hidden = true;
      popover.replaceChildren();
      inspectingMarkId = '';
      clearActiveMarkHighlight();
    }

    function repaint() {
      const article = currentArticle();
      if (!article) return;
      anchoredIds = paintHighlights(article, marks);
      renderSidebar();
      updateToggleBadge();
    }

    async function saveMarks() {
      repaint();
      await persistMdAnnotations(profileId, fileId, marks, setStatus);
    }

    function addMark(selection, colorId, noteText = '') {
      if (marks.length >= MD_ANNOTATION_LIMIT) {
        if (typeof toast === 'function') toast('当前文档的高亮数量已达上限。');
        return null;
      }
      const now = new Date().toISOString();
      const color = validColor(colorId);
      preferredColor = color;
      writePreferredColor(color);
      const entry = {
        id: crypto.randomUUID(),
        color,
        quote: selection.quote,
        note: String(noteText || '').trim().slice(0, 8000),
        start: selection.start,
        end: selection.end,
        before: selection.before || '',
        after: selection.after || '',
        heading: selection.heading || '',
        createdAt: now,
        updatedAt: now
      };
      marks = [...marks, entry];
      selectedMarkId = entry.id;
      void saveMarks();
      return entry;
    }

    function updateMark(id, patch) {
      const now = new Date().toISOString();
      marks = marks.map(m => m.id === id ? { ...m, ...patch, updatedAt: now } : m);
      if (patch.color) {
        preferredColor = validColor(patch.color);
        writePreferredColor(preferredColor);
      }
      void saveMarks();
    }

    async function removeMark(id) {
      const target = marks.find(m => m.id === id);
      if (!target) return;
      if (target.note.trim() && typeof donoteConfirm === 'function') {
        const ok = await donoteConfirm('这条高亮包含批注内容，确定删除？', { title: '删除批注', confirmText: '确定删除', danger: true });
        if (!ok) return;
      }
      marks = marks.filter(m => m.id !== id);
      if (selectedMarkId === id) selectedMarkId = '';
      if (editingCardId === id) editingCardId = '';
      if (inspectingMarkId === id) closePopover();
      void saveMarks();
      if (typeof toast === 'function') toast('已移除高亮');
    }

    function scrollToMark(id) {
      selectedMarkId = id;
      const target = body.querySelector(`[data-md-mark-id="${CSS.escape(id)}"]`);
      if (!target) {
        if (typeof toast === 'function') toast('原文已变动，未在当前正文中找到该片段。');
        return;
      }
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
      for (const el of body.querySelectorAll(`[data-md-mark-id="${CSS.escape(id)}"]`)) {
        el.classList.remove('is-flash');
        void el.offsetWidth;
        el.classList.add('is-flash');
      }
      renderSidebar();
    }

    async function saveMarkAsResearchNote(mark) {
      if (typeof put !== 'function' || typeof today !== 'function' || typeof statusOptions === 'undefined') {
        if (typeof toast === 'function') toast('当前环境暂不支持存为研究笔记。');
        return;
      }
      const owner = (typeof records !== 'undefined' && Array.isArray(records) && fileId)
        ? records.find(r => (r.attachments || []).some(a => a.id === fileId)) : null;
      const docName = state?.file?.name || owner?.title || 'Markdown 文档';
      const colorInfo = PALETTE_MAP.get(mark.color) || PALETTE[0];
      const sections = [
        `出处：${docName}${mark.heading ? ' · ' + mark.heading : ''}（${colorInfo.hint}）`,
        '> ' + mark.quote.replace(/\r?\n/g, '\n> ')
      ];
      if (mark.note.trim()) sections.push('批注：\n' + mark.note.trim());
      const note = {
        id: crypto.randomUUID(),
        type: 'paper',
        title: `${docName.replace(/\.(md|markdown)$/i, '')} · 摘录`.slice(0, 240),
        body: sections.join('\n\n'),
        tags: ['Markdown摘录'],
        date: today(),
        status: statusOptions.paper?.[0] || '待读',
        pinned: false,
        relatedResources: owner ? [owner.id] : [],
        attachments: []
      };
      try {
        await put(note);
        if (typeof toast === 'function') {
          toast('已沉淀为研究笔记', typeof showDetail === 'function' ? { label: '查看笔记', run: () => { reader?.close?.(); showDetail(note.id); } } : undefined);
        }
      } catch (err) {
        if (typeof toast === 'function') toast(err?.message || '保存笔记失败');
      }
    }

    // ── 划词浮动操作条 ──
    function openSelectionPopover(selection, startWithNote = false) {
      inspectingMarkId = '';
      clearActiveMarkHighlight();
      let activeColor = preferredColor;
      popover.replaceChildren();

      const editor = document.createElement('div');
      editor.className = 'md-hl-pop-editor';
      editor.hidden = !startWithNote;
      const quoteBox = document.createElement('p');
      quoteBox.className = 'md-hl-pop-quote';
      quoteBox.textContent = selection.quote;
      quoteBox.style.setProperty('--swatch', PALETTE_MAP.get(activeColor).hex);
      const textarea = document.createElement('textarea');
      textarea.className = 'md-hl-pop-textarea';
      textarea.maxLength = 8000;
      textarea.placeholder = '写下你的批注思考…';

      const { wrap: swatches } = buildSwatchButtons(activeColor, '', (c, buttons) => {
        activeColor = c.id;
        preferredColor = c.id;
        writePreferredColor(c.id);
        if (editor.hidden) {
          addMark(selection, c.id, '');
          window.getSelection()?.removeAllRanges();
          closePopover();
          if (typeof toast === 'function') toast(`已添加${c.label}高亮`);
        } else {
          quoteBox.style.setProperty('--swatch', c.hex);
          buttons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.mdColor === activeColor)));
          textarea.focus();
        }
      });

      const sep = document.createElement('span');
      sep.className = 'md-hl-sep';
      const noteBtn = makeBtn('批注');
      noteBtn.onclick = () => {
        editor.hidden = false;
        positionPopover(popover, selection.rect);
        textarea.focus();
      };
      const copyBtn = makeBtn('复制');
      copyBtn.onclick = async () => {
        try { await navigator.clipboard.writeText(selection.quote); } catch {}
        closePopover();
        if (typeof toast === 'function') toast('已复制选中文字');
      };
      const row = document.createElement('div');
      row.className = 'md-hl-pop-row';
      row.append(swatches, sep, noteBtn, copyBtn);

      const foot = document.createElement('div');
      foot.className = 'md-hl-pop-foot';
      const hint = document.createElement('span');
      hint.className = 'md-hl-pop-hint';
      hint.textContent = 'Ctrl+Enter 保存';
      const footActions = document.createElement('div');
      footActions.className = 'md-hl-pop-foot-actions';
      const cancelBtn = makeBtn('取消');
      cancelBtn.onclick = closePopover;
      const saveBtn = makeBtn('保存批注', 'md-hl-pop-btn is-primary');
      const commitNote = () => {
        addMark(selection, activeColor, textarea.value);
        window.getSelection()?.removeAllRanges();
        closePopover();
        setSidebarOpen(true);
        if (typeof toast === 'function') toast('高亮与批注已保存');
      };
      saveBtn.onclick = commitNote;
      textarea.addEventListener('keydown', ev => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); commitNote(); }
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePopover(); }
      });
      footActions.append(cancelBtn, saveBtn);
      foot.append(hint, footActions);
      editor.append(quoteBox, textarea, foot);
      popover.append(row, editor);
      positionPopover(popover, selection.rect);
      if (startWithNote) textarea.focus();
    }

    // ── 点击已有高亮的气泡（换色 / 编辑批注 / 侧栏定位 / 删除） ──
    function openMarkPopover(markId, anchorEl) {
      const mark = marks.find(m => m.id === markId);
      if (!mark) return;
      inspectingMarkId = markId;
      selectedMarkId = markId;
      clearActiveMarkHighlight();
      for (const el of body.querySelectorAll(`[data-md-mark-id="${CSS.escape(markId)}"]`)) el.classList.add('is-active');
      popover.replaceChildren();

      const quoteBox = document.createElement('p');
      quoteBox.className = 'md-hl-pop-quote';
      quoteBox.textContent = mark.quote;
      quoteBox.style.setProperty('--swatch', (PALETTE_MAP.get(mark.color) || PALETTE[0]).hex);

      const { wrap: swatches } = buildSwatchButtons(mark.color, '换为', (c, buttons) => {
        updateMark(markId, { color: c.id });
        buttons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.mdColor === c.id)));
        quoteBox.style.setProperty('--swatch', c.hex);
      });

      const sep = document.createElement('span');
      sep.className = 'md-hl-sep';
      const sideBtn = makeBtn('侧栏');
      sideBtn.title = '在右侧批注栏中定位';
      sideBtn.onclick = () => {
        setSidebarOpen(true);
        selectedMarkId = markId;
        renderSidebar();
        sidebar.querySelector(`[data-card-id="${CSS.escape(markId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
      const delBtn = makeBtn('删除', 'md-hl-pop-btn is-danger');
      delBtn.onclick = () => void removeMark(markId);
      const row = document.createElement('div');
      row.className = 'md-hl-pop-row';
      row.append(swatches, sep, sideBtn, delBtn);

      const editor = document.createElement('div');
      editor.className = 'md-hl-pop-editor';
      const textarea = document.createElement('textarea');
      textarea.className = 'md-hl-pop-textarea';
      textarea.maxLength = 8000;
      textarea.value = mark.note || '';
      textarea.placeholder = '为这段高亮补充批注…';

      const foot = document.createElement('div');
      foot.className = 'md-hl-pop-foot';
      const toNoteBtn = makeBtn('存为笔记');
      toNoteBtn.onclick = () => {
        const latest = marks.find(m => m.id === markId) || mark;
        void saveMarkAsResearchNote({ ...latest, note: textarea.value.trim() });
      };
      const footActions = document.createElement('div');
      footActions.className = 'md-hl-pop-foot-actions';
      const saveBtn = makeBtn('保存', 'md-hl-pop-btn is-primary');
      const commit = () => {
        updateMark(markId, { note: textarea.value.trim().slice(0, 8000) });
        closePopover();
        if (typeof toast === 'function') toast('批注已更新');
      };
      saveBtn.onclick = commit;
      textarea.addEventListener('keydown', ev => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); commit(); }
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePopover(); }
      });
      footActions.append(saveBtn);
      foot.append(toNoteBtn, footActions);
      editor.append(quoteBox, textarea, foot);
      popover.append(row, editor);
      positionPopover(popover, anchorEl.getBoundingClientRect());
    }

    // ── 右侧批注列表渲染 ──
    function renderSidebar() {
      listEl.replaceChildren();
      const filtered = marks
        .filter(m => filterColor === 'all' || m.color === filterColor)
        .filter(m => !filterNotedOnly || Boolean(m.note.trim()))
        .sort((a, b) => a.start - b.start);

      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'md-annot-empty';
        empty.textContent = marks.length
          ? '当前筛选条件下没有匹配的高亮或批注。'
          : '在正文里拖选任意文字，即可使用 6 种颜色高亮并写下批注。';
        listEl.append(empty);
        return;
      }

      for (const mark of filtered) {
        const colorInfo = PALETTE_MAP.get(mark.color) || PALETTE[0];
        const card = document.createElement('article');
        card.className = 'md-annot-card' + (mark.id === selectedMarkId ? ' is-selected' : '');
        card.dataset.cardId = mark.id;
        card.style.setProperty('--card-swatch', colorInfo.hex);

        const top = document.createElement('div');
        top.className = 'md-annot-card-top';
        const headingSpan = document.createElement('span');
        headingSpan.className = 'md-annot-card-heading';
        headingSpan.textContent = mark.heading ? `§ ${mark.heading}` : colorInfo.hint;
        headingSpan.title = headingSpan.textContent;
        top.append(headingSpan);
        const metaRight = document.createElement('span');
        if (!anchoredIds.has(mark.id)) {
          metaRight.className = 'md-annot-orphan-tag';
          metaRight.textContent = '原文已变动';
        } else {
          metaRight.textContent = formatMarkTime(mark.updatedAt || mark.createdAt);
        }
        top.append(metaRight);

        const quoteBtn = makeBtn(mark.quote, 'md-annot-quote-btn');
        quoteBtn.title = '点击定位到正文对应高亮';
        quoteBtn.onclick = () => scrollToMark(mark.id);
        card.append(top, quoteBtn);

        if (editingCardId === mark.id) {
          const editBox = document.createElement('div');
          editBox.className = 'md-annot-card-editor';
          const ta = document.createElement('textarea');
          ta.className = 'md-hl-pop-textarea';
          ta.maxLength = 8000;
          ta.value = mark.note || '';
          ta.placeholder = '输入批注内容…';
          const editFoot = document.createElement('div');
          editFoot.className = 'md-hl-pop-foot-actions';
          const cancel = makeBtn('取消');
          cancel.onclick = () => { editingCardId = ''; renderSidebar(); };
          const save = makeBtn('保存', 'md-hl-pop-btn is-primary');
          const commitEdit = () => { editingCardId = ''; updateMark(mark.id, { note: ta.value.trim().slice(0, 8000) }); };
          save.onclick = commitEdit;
          ta.addEventListener('keydown', ev => {
            if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); commitEdit(); }
            if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); editingCardId = ''; renderSidebar(); }
          });
          editFoot.append(cancel, save);
          editBox.append(ta, editFoot);
          card.append(editBox);
          requestAnimationFrame(() => ta.focus());
        } else if (mark.note.trim()) {
          const noteEl = document.createElement('p');
          noteEl.className = 'md-annot-note-body';
          noteEl.textContent = mark.note;
          noteEl.title = '点击编辑批注';
          noteEl.onclick = () => { editingCardId = mark.id; renderSidebar(); };
          card.append(noteEl);
        }

        const bottom = document.createElement('div');
        bottom.className = 'md-annot-card-actions';
        const miniSwatches = document.createElement('div');
        miniSwatches.className = 'md-annot-mini-swatches';
        for (const c of PALETTE) {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'md-annot-mini-dot';
          dot.style.setProperty('--swatch', c.hex);
          dot.title = '换为' + c.label;
          dot.setAttribute('aria-label', '换为' + c.label);
          dot.setAttribute('aria-pressed', String(c.id === mark.color));
          dot.onclick = () => updateMark(mark.id, { color: c.id });
          miniSwatches.append(dot);
        }
        const btns = document.createElement('div');
        btns.className = 'md-annot-card-btns';
        const editNoteBtn = makeBtn(mark.note.trim() ? '编辑' : '+ 批注', 'secondary');
        editNoteBtn.onclick = () => { editingCardId = mark.id; renderSidebar(); };
        const toNoteBtn = makeBtn('存笔记', 'secondary');
        toNoteBtn.title = '保存为研究笔记';
        toNoteBtn.onclick = () => void saveMarkAsResearchNote(mark);
        const delBtn = makeBtn('删除', 'danger');
        delBtn.onclick = () => void removeMark(mark.id);
        btns.append(editNoteBtn, toNoteBtn, delBtn);
        bottom.append(miniSwatches, btns);
        card.append(bottom);
        listEl.append(card);
      }
    }

    // ── 事件接线 ──
    toggleBtn.onclick = () => setSidebarOpen(!sidebarOpen);
    sidebar.querySelector('[data-annot-close]').onclick = () => setSidebarOpen(false);
    sidebar.querySelectorAll('[data-filter-color]').forEach(btn => {
      btn.onclick = () => {
        filterColor = btn.dataset.filterColor;
        sidebar.querySelectorAll('[data-filter-color]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        renderSidebar();
      };
    });
    notedFilterBtn.onclick = () => {
      filterNotedOnly = !filterNotedOnly;
      notedFilterBtn.setAttribute('aria-pressed', String(filterNotedOnly));
      renderSidebar();
    };
    sidebar.querySelector('[data-annot-copy]').onclick = async () => {
      if (!marks.length) { if (typeof toast === 'function') toast('当前还没有高亮或批注'); return; }
      try {
        await navigator.clipboard.writeText(buildExportMarkdown(state?.file?.name, marks));
        if (typeof toast === 'function') toast('批注汇总已复制到剪贴板');
      } catch {
        if (typeof toast === 'function') toast('复制失败，请使用导出功能');
      }
    };
    sidebar.querySelector('[data-annot-export]').onclick = () => {
      if (!marks.length) { if (typeof toast === 'function') toast('当前还没有高亮或批注'); return; }
      const content = buildExportMarkdown(state?.file?.name, marks);
      const base = (state?.file?.name || 'document').replace(/\.(md|markdown)$/i, '');
      const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${base}-批注汇总.md`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (typeof toast === 'function') toast('已导出 Markdown 批注汇总');
    };

    const handleSelectionRelease = () => {
      if (destroyed || body.hidden) return;
      const article = currentArticle();
      if (!article) return;
      const sel = captureArticleSelection(article);
      if (!sel) return;
      if (sel.tooLong) { if (typeof toast === 'function') toast('单次高亮请控制在 4,000 字以内'); return; }
      openSelectionPopover(sel, false);
    };

    const onBodyMouseUp = event => {
      if (event.button !== 0 || popover.contains(event.target)) return;
      requestAnimationFrame(() => {
        const s = window.getSelection();
        if (s && !s.isCollapsed) handleSelectionRelease();
      });
    };
    const onBodyKeyUp = event => {
      if (event.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        handleSelectionRelease();
      }
    };
    const onBodyClick = event => {
      if (destroyed || body.hidden) return;
      const s = window.getSelection();
      if (s && !s.isCollapsed) return;
      const markEl = event.target.closest?.('mark.md-hl, .katex.md-hl-katex');
      if (markEl && body.contains(markEl)) {
        if (event.target.closest('a[href]')) return;
        event.stopPropagation();
        openMarkPopover(markEl.dataset.mdMarkId, markEl);
        return;
      }
      if (!popover.hidden && !popover.contains(event.target)) closePopover();
    };
    const onPanelPointerDown = event => {
      if (popover.hidden || popover.contains(event.target) || event.target.closest?.('mark.md-hl, .katex.md-hl-katex')) return;
      closePopover();
    };
    const onBodyScroll = () => {
      if (!popover.hidden && !popover.querySelector('textarea:focus')) closePopover();
    };
    const onEscape = event => {
      if (event.key !== 'Escape' || destroyed || popover.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      closePopover();
    };

    body.addEventListener('mouseup', onBodyMouseUp);
    body.addEventListener('keyup', onBodyKeyUp);
    body.addEventListener('click', onBodyClick);
    body.addEventListener('scroll', onBodyScroll, { passive: true });
    panel.addEventListener('mousedown', onPanelPointerDown);
    document.addEventListener('keydown', onEscape, true);

    const hiddenObserver = new MutationObserver(() => {
      const hidden = body.hidden;
      stage.hidden = hidden;
      sidebar.hidden = hidden || !sidebarOpen;
      toggleBtn.hidden = hidden;
      if (hidden) closePopover();
    });
    hiddenObserver.observe(body, { attributes: true, attributeFilter: ['hidden'] });

    void (async () => {
      try { marks = await fileMdAnnotations(profileId, state?.file); } catch { marks = []; }
      if (destroyed) return;
      repaint();
      if (marks.length) setStatus(`已载入 ${marks.length} 条本机批注`);
    })();

    return {
      refresh: () => { if (!destroyed) { closePopover(); repaint(); } },
      getMarks: () => marks,
      openSidebar: () => setSidebarOpen(true),
      cleanup: () => {
        destroyed = true;
        hiddenObserver.disconnect();
        body.removeEventListener('mouseup', onBodyMouseUp);
        body.removeEventListener('keyup', onBodyKeyUp);
        body.removeEventListener('click', onBodyClick);
        body.removeEventListener('scroll', onBodyScroll);
        panel.removeEventListener('mousedown', onPanelPointerDown);
        document.removeEventListener('keydown', onEscape, true);
        closePopover();
        toggleBtn.remove();
        sidebar.remove();
        popover.remove();
      }
    };
  }

  window.DoNoteMdAnnotations = {
    PALETTE,
    mdMarksKey,
    checkedMdAnnotations,
    fileMdAnnotations,
    waitForSave,
    attachToMdPreview
  };
})();
