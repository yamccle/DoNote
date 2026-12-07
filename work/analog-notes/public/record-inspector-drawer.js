/**
 * [INPUT]: 读取 records、appState、statusOptions、recordFolders 与 put/render/openAttachment/openEditor 工作台上下文。
 * [OUTPUT]: 挂载 window.DoNoteInspectorDrawer（W2 非模态右侧记录检视与快编抽屉），支持行内改状态/文件夹/标签/置顶、原地快编正文与一键展开整页。
 * [POS]: 面向经典学术与空间工作台共用的非模态检视抽屉，消除列表 ↔ 详情 ↔ 编辑弹窗乒乓与缩略图闪烁。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const WIDTH_KEY = 'donote-inspector-drawer-w-v1';
  let drawerEl = null;
  let activeRecordId = '';
  let inlineEditing = false;

  function readWidth() {
    try {
      const n = Number(localStorage.getItem(WIDTH_KEY));
      if (Number.isFinite(n) && n >= 360 && n <= 680) return n;
    } catch {}
    return 460;
  }

  function ensureDrawer() {
    if (drawerEl && drawerEl.isConnected) return drawerEl;
    drawerEl = document.createElement('aside');
    drawerEl.id = 'recordInspectorDrawer';
    drawerEl.className = 'donote-inspector-drawer';
    drawerEl.setAttribute('aria-label', '记录右侧检视与快编抽屉');
    drawerEl.hidden = true;
    drawerEl.style.setProperty('--inspector-drawer-w', `${readWidth()}px`);

    const resizer = document.createElement('div');
    resizer.className = 'donote-inspector-resize';
    resizer.title = '左右拖动调整检视抽屉宽度';
    resizer.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      resizer.setPointerCapture(ev.pointerId);
      const startX = ev.clientX;
      const startW = drawerEl.getBoundingClientRect().width;
      const onMove = mv => {
        const w = Math.min(680, Math.max(360, Math.round(startW + (startX - mv.clientX))));
        drawerEl.style.setProperty('--inspector-drawer-w', `${w}px`);
        try { localStorage.setItem(WIDTH_KEY, String(w)); } catch {}
      };
      const onUp = () => {
        resizer.removeEventListener('pointermove', onMove);
        resizer.removeEventListener('pointerup', onUp);
      };
      resizer.addEventListener('pointermove', onMove);
      resizer.addEventListener('pointerup', onUp);
    });
    drawerEl.append(resizer);
    document.body.append(drawerEl);
    return drawerEl;
  }

  function close() {
    inlineEditing = false;
    activeRecordId = '';
    if (drawerEl) drawerEl.hidden = true;
  }

  async function savePatch(rec, patch, message) {
    const next = { ...rec, ...patch, updatedAt: new Date().toISOString() };
    await put(next);
    Object.assign(rec, next);
    render({ listOnly: true });
    if (message) toast(message);
  }

  function renderDrawer() {
    const host = ensureDrawer();
    const rec = typeof records !== 'undefined' ? records.find(r => r.id === activeRecordId) : null;
    if (!rec) { close(); return; }
    const resizer = host.querySelector('.donote-inspector-resize');
    host.replaceChildren(resizer);

    const head = document.createElement('div');
    head.className = 'donote-inspector-head';
    const typeTag = document.createElement('span');
    typeTag.className = 'pill ' + rec.type;
    typeTag.textContent = (typeof names !== 'undefined' && names[rec.type]) || rec.type;

    const actions = document.createElement('div');
    actions.className = 'donote-inspector-head-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = inlineEditing ? 'primary' : 'secondary';
    editBtn.textContent = inlineEditing ? '保存正文' : '快编正文';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'secondary';
    pinBtn.textContent = rec.pinned ? '已置顶' : '置顶';
    pinBtn.onclick = async () => {
      await savePatch(rec, { pinned: !rec.pinned }, rec.pinned ? '已取消置顶' : '已置顶收藏');
      renderDrawer();
    };

    const studioWriteBtn = document.createElement('button');
    studioWriteBtn.type = 'button';
    studioWriteBtn.className = 'secondary';
    studioWriteBtn.textContent = '写作台';
    studioWriteBtn.title = '在所见即所得笔记写作台打开';
    studioWriteBtn.onclick = () => {
      close();
      void window.DoNoteNotesStudioUI?.openRecord?.(rec.id);
    };

    const fullBtn = document.createElement('button');
    fullBtn.type = 'button';
    fullBtn.className = 'secondary';
    fullBtn.textContent = '完整编辑';
    fullBtn.onclick = () => {
      close();
      if (typeof openEditor === 'function') openEditor(rec.type, rec);
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.setAttribute('aria-label', '关闭检视抽屉');
    closeBtn.textContent = '✕';
    closeBtn.onclick = close;

    actions.append(editBtn, studioWriteBtn, pinBtn, fullBtn, closeBtn);
    head.append(typeTag, actions);

    // Inline quick-edit meta bar: Status + Folder
    const meta = document.createElement('div');
    meta.className = 'donote-inspector-meta';
    if (typeof statusOptions !== 'undefined' && Array.isArray(statusOptions[rec.type])) {
      const stSel = document.createElement('select');
      stSel.className = 'detail-quick-select';
      stSel.setAttribute('aria-label', '快速修改状态');
      for (const st of statusOptions[rec.type]) stSel.append(new Option(st, st, false, st === rec.status));
      stSel.onchange = () => void savePatch(rec, { status: stSel.value }, '状态已更新为「' + stSel.value + '」');
      meta.append(stSel);
    }
    if (typeof folderScope === 'function' && typeof recordFolders === 'function') {
      const scope = folderScope(rec.type);
      const folders = recordFolders(scope) || [];
      const fSel = document.createElement('select');
      fSel.className = 'detail-quick-select';
      fSel.setAttribute('aria-label', '快速切换文件夹');
      fSel.append(new Option('根目录（未归档）', '', false, !rec.folderId));
      for (const f of folders) fSel.append(new Option(f.name, f.id, false, f.id === rec.folderId));
      fSel.onchange = () => void savePatch(rec, { folderId: fSel.value }, '已更新所属文件夹');
      meta.append(fSel);
    }
    if (rec.date) {
      const dateSpan = document.createElement('span');
      dateSpan.style.color = 'var(--muted)';
      dateSpan.textContent = rec.date;
      meta.append(dateSpan);
    }

    const body = document.createElement('div');
    body.className = 'donote-inspector-body';

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'donote-inspector-title-input';
    titleInput.value = rec.title || '';
    titleInput.setAttribute('aria-label', '记录标题');
    titleInput.onchange = () => {
      const val = titleInput.value.trim();
      if (val && val !== rec.title) void savePatch(rec, { title: val }, '标题已保存');
    };

    // Inline Tags with + add input
    const tagRow = document.createElement('div');
    tagRow.className = 'donote-inspector-tags';
    for (const tag of rec.tags || []) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tag';
      chip.title = '点击移除标签「' + tag + '」';
      chip.textContent = tag + ' ×';
      chip.onclick = async () => {
        await savePatch(rec, { tags: (rec.tags || []).filter(t => t !== tag) });
        renderDrawer();
      };
      tagRow.append(chip);
    }
    const tagInput = document.createElement('input');
    tagInput.type = 'text';
    tagInput.className = 'donote-inspector-tag-input';
    tagInput.placeholder = '+ 添加标签…';
    tagInput.addEventListener('keydown', async ev => {
      if (ev.key !== 'Enter' || ev.isComposing) return;
      ev.preventDefault();
      const t = tagInput.value.trim();
      if (!t) return;
      const nextTags = [...new Set([...(rec.tags || []), t])];
      await savePatch(rec, { tags: nextTags });
      renderDrawer();
    });
    tagRow.append(tagInput);
    body.append(titleInput, tagRow);

    // Attachments quick-open
    if ((rec.attachments || []).length || rec.webArticle) {
      const attWrap = document.createElement('div');
      attWrap.className = 'donote-inspector-att-list';
      if (rec.webArticle && typeof openSavedWebpage === 'function') {
        const wb = document.createElement('button');
        wb.type = 'button';
        wb.className = 'donote-inspector-att-btn';
        wb.innerHTML = '<span>🌐 打开离线网页快照</span><small>阅读 ↗</small>';
        wb.onclick = () => void openSavedWebpage(rec);
        attWrap.append(wb);
      }
      for (const att of rec.attachments || []) {
        const ab = document.createElement('button');
        ab.type = 'button';
        ab.className = 'donote-inspector-att-btn';
        const nm = document.createElement('span');
        nm.textContent = '📄 ' + att.name;
        const go = document.createElement('small');
        go.textContent = '打开 ↗';
        ab.append(nm, go);
        ab.onclick = () => { if (typeof openAttachment === 'function') void openAttachment(att); };
        attWrap.append(ab);
      }
      body.append(attWrap);
    }

    if (inlineEditing) {
      const ta = document.createElement('textarea');
      ta.className = 'donote-inspector-editor';
      ta.value = rec.body || '';
      ta.setAttribute('aria-label', '快速编辑正文');
      const commitBody = async () => {
        await savePatch(rec, { body: ta.value, richBody: '' }, '正文已保存');
        inlineEditing = false;
        renderDrawer();
      };
      ta.addEventListener('keydown', ev => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
          ev.preventDefault();
          void commitBody();
        }
      });
      editBtn.onclick = () => void commitBody();
      body.append(ta);
      requestAnimationFrame(() => ta.focus());
    } else {
      const rich = document.createElement('div');
      rich.className = 'detail-body rich-content';
      rich.innerHTML = typeof noteBodyHtml === 'function' ? noteBodyHtml(rec) : esc(rec.body || '暂无正文，点击上方「快编正文」直接撰写。');
      body.append(rich);
      editBtn.onclick = () => { inlineEditing = true; renderDrawer(); };
    }

    host.append(head, meta, body);
    host.hidden = false;
  }

  function open(recordId) {
    if (!recordId) return;
    activeRecordId = recordId;
    inlineEditing = false;
    renderDrawer();
  }

  // Alt+Click 任意记录卡片或在抽屉打开时单击卡片直接原地切换检视抽屉
  document.addEventListener('click', ev => {
    const card = ev.target?.closest?.('#records .card[data-id]');
    if (!card || ev.target.closest('button, a, input, select')) return;
    if (ev.altKey || (drawerEl && !drawerEl.hidden)) {
      ev.preventDefault();
      ev.stopPropagation();
      open(card.dataset.id);
    }
  }, true);

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && drawerEl && !drawerEl.hidden && !document.querySelector('dialog[open]')) {
      close();
    }
  });

  window.DoNoteInspectorDrawer = {
    open,
    close,
    isOpen: () => Boolean(drawerEl && !drawerEl.hidden),
    getActiveId: () => activeRecordId
  };
})();
