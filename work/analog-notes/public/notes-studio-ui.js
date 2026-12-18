/**
 * [INPUT]: 依赖 window.DoNoteNotesStudioHost、window.DoNoteNotesStudioPopovers、window.DoNoteMindBraidHost、window.DoNoteMindBraidUI、window.DoNoteStudio、records、recordFolders、folderScope、statusOptions 与 toast。
 * [OUTPUT]: 挂载 window.DoNoteNotesStudioUI（open、openRecord、createAndOpen、close、isOpen、attachToMdPreview），提供沉浸式三栏所见即所得笔记写作台、新手零门槛排版工具栏及大纲/反链/MindBraid 同屏联动。
 * [POS]: DoNote 主动写作与知识沉淀主力界面，适配经典学术（浅/护眼/暗）主题。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  let dialog = null, editorHandle = null, linkPop = null, aiPop = null;
  let activeRecordId = '', activeMarkdown = '', activeIsLegacy = false, dirty = false;
  let saveTimer = 0, sidebarOpen = true, rightPaneOpen = true, rightPaneManual = false, rightTab = 'outline';
  let mindMapMounted = null, mindMapSourcePath = '', suppressEditorChange = false, searchFilter = '', listKindFilter = 'all';

  const host = () => window.DoNoteNotesStudioHost;
  const notify = msg => { try { if (typeof toast === 'function') toast(String(msg)); } catch {} };
  const setBodyScrollLock = locked => {
    document.documentElement.classList.toggle('notes-studio-open', Boolean(locked));
  };
  const currentRecord = () => (activeRecordId && typeof records !== 'undefined' && Array.isArray(records) ? records.find(r => r.id === activeRecordId) || null : null);

  function setSaveBadge(state, label) {
    const el = dialog?.querySelector('#nsSaveBadge');
    if (el) { el.dataset.state = state; el.textContent = label; }
  }

  function ensureDialog() {
    if (dialog && dialog.isConnected) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'notesStudioDialog';
    dialog.className = 'notes-studio-dialog';
    dialog.setAttribute('aria-label', 'DoNote 沉浸式笔记写作台');
    dialog.innerHTML = `
      <header class="ns-topbar">
        <div class="ns-topbar-left">
          <button type="button" class="ns-btn" id="nsToggleSidebar" title="收起/展开笔记列表">☰ 笔记列表</button>
          <span class="ns-brand-title">写作台</span>
          <span class="ns-save-badge" id="nsSaveBadge" data-state="idle">就绪</span>
          <span class="ns-word-count" id="nsWordCount" aria-live="polite"></span>
        </div>
        <div class="ns-topbar-right">
          <button type="button" class="ns-btn" id="nsSaveNowBtn" title="立即保存 (Ctrl+S)">保存</button>
          <button type="button" class="ns-btn" id="nsMindMapBtn" title="在右侧同屏开启 MindBraid 思维导图">思维导图</button>
          <button type="button" class="ns-btn" id="nsSendStudioBtn" title="带着当前笔记进入课题研究工坊">课题工坊</button>
          <button type="button" class="ns-btn is-active" id="nsToggleRightBtn" title="切换右侧大纲与双链栏">大纲 / 反链</button>
          <button type="button" class="ns-btn" id="nsExportMdBtn" title="导出为标准 .md 文件">导出 .md</button>
          <button type="button" class="ns-btn" id="nsCloseBtn" aria-label="关闭写作台">关闭</button>
        </div>
      </header>
      <div class="ns-format-bar" id="nsFormatBar" role="toolbar" aria-label="所见即所得排版工具栏">
        <span class="ns-fmt-group"><select class="ns-fmt-select" id="nsHeadingSelect" aria-label="标题层级"><option value="p">正文段落</option><option value="h1">一级标题</option><option value="h2">二级标题</option><option value="h3">三级标题</option></select></span>
        <span class="ns-fmt-group">
          <button type="button" class="ns-fmt-btn" data-cmd="bold" title="加粗 (Ctrl+B)"><b>B</b></button>
          <button type="button" class="ns-fmt-btn" data-cmd="italic" title="斜体 (Ctrl+I)"><i>I</i></button>
          <button type="button" class="ns-fmt-btn" data-cmd="strike" title="删除线"><s>S</s></button>
          <button type="button" class="ns-fmt-btn" data-cmd="code" title="行内代码">&lt;/&gt;</button>
        </span>
        <span class="ns-fmt-group">
          <button type="button" class="ns-fmt-btn" data-cmd="bulletList" title="无序列表">• 列表</button>
          <button type="button" class="ns-fmt-btn" data-cmd="orderedList" title="有序列表">1. 编号</button>
          <button type="button" class="ns-fmt-btn" data-cmd="taskList" title="可勾选待办清单">☑ 待办</button>
          <button type="button" class="ns-fmt-btn" data-cmd="blockquote" title="引用块">❝ 引用</button>
          <button type="button" class="ns-fmt-btn" data-cmd="hr" title="分割线">―</button>
        </span>
        <span class="ns-fmt-group">
          <button type="button" class="ns-fmt-btn" data-cmd="table" title="插入可视化表格">表格</button>
          <button type="button" class="ns-fmt-btn" data-cmd="math" title="插入 LaTeX 数学公式">∑ 公式</button>
          <button type="button" class="ns-fmt-btn" data-cmd="codeBlock" title="插入代码块">代码块</button>
          <button type="button" class="ns-fmt-btn" data-cmd="image" title="插入本地图片（自动离线保存）">插图</button>
          <input type="file" id="nsImageInput" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml" hidden>
        </span>
        <span class="ns-fmt-group">
          <button type="button" class="ns-fmt-btn is-accent" id="nsInsertLinkBtn" title="关联笔记、PDF页码或视频时间（也可直接输入 [[）">[[ 插入双链</button>
          <button type="button" class="ns-fmt-btn is-accent" id="nsOpenAiBtn" title="调用本机 AI 润色、扩写、总结或推导公式">✦ AI 写作</button>
        </span>
        <span class="ns-fmt-group">
          <button type="button" class="ns-fmt-btn" data-cmd="undo" title="撤销 (Ctrl+Z)">↶ 撤销</button>
          <button type="button" class="ns-fmt-btn" data-cmd="redo" title="重做 (Ctrl+Y)">↷ 重做</button>
        </span>
      </div>
      <div class="ns-workspace">
        <aside class="ns-sidebar" id="nsSidebar" aria-label="笔记列表">
          <div class="ns-sidebar-head">
            <div class="ns-new-row">
              <button type="button" class="ns-btn is-primary" id="nsNewBlankBtn">+ 新建笔记</button>
              <button type="button" class="ns-btn" id="nsToggleTplBtn" title="使用科研或会议模板新建">模板 ▾</button>
            </div>
            <input type="search" class="ns-search-input" id="nsSearchInput" placeholder="搜索笔记标题、正文或标签…" aria-label="搜索笔记">
            <div class="ns-kind-tabs" id="nsKindTabs" role="tablist" aria-label="按笔记类型筛选">
              <button type="button" class="ns-kind-tab is-active" data-nkind="all">全部</button>
              <button type="button" class="ns-kind-tab" data-nkind="md">MD</button>
              <button type="button" class="ns-kind-tab" data-nkind="paper">笔记</button>
              <button type="button" class="ns-kind-tab" data-nkind="journal">日志</button>
              <button type="button" class="ns-kind-tab" data-nkind="plan">计划</button>
            </div>
          </div>
          <div class="ns-template-strip" id="nsTemplateStrip" hidden></div>
          <div class="ns-note-list" id="nsNoteList" role="listbox" aria-label="工作台笔记"></div>
        </aside>
        <div class="ns-main" role="main">
          <div class="ns-paper-scroll" id="nsPaperScroll">
            <div class="ns-empty-state" id="nsEmptyState" hidden>
              <h3>开始你的第一篇所见即所得笔记</h3>
              <p>无需记忆 Markdown 语法，点击上方工具栏或输入 <code>/</code> 插入标题、表格、公式与图片；键入 <code>[[</code> 即可一键关联库内 PDF 论文与视频时间戳。</p>
              <button type="button" class="ns-btn is-primary" id="nsEmptyCreateBtn">+ 创建空白笔记</button>
            </div>
            <article class="ns-paper-sheet" id="nsPaperSheet" hidden>
              <div class="ns-doc-header">
                <input type="text" class="ns-title-input" id="nsTitleInput" maxlength="200" placeholder="输入笔记标题…" aria-label="笔记标题">
                <div class="ns-doc-meta-row">
                  <select class="ns-meta-select" id="nsFolderSelect" aria-label="归档文件夹"></select>
                  <select class="ns-meta-select" id="nsStatusSelect" aria-label="笔记状态"></select>
                  <div class="ns-tag-list" id="nsTagList"></div>
                  <input type="text" class="ns-tag-input" id="nsTagInput" placeholder="+ 添加标签" aria-label="添加标签">
                </div>
              </div>
              <div class="ns-legacy-banner" id="nsLegacyBanner" hidden>
                <span>旧版富文本兼容预览：仅浏览不会修改原记录；修改并保存后将自动生成标准 Markdown 附件。</span>
              </div>
              <div class="ns-editor-mount donote-milkdown-host" id="nsEditorMount"></div>
            </article>
          </div>
        </div>
        <aside class="ns-right-pane" id="nsRightPane" aria-label="大纲、双链与导图">
          <div class="ns-right-tabs" role="tablist">
            <button type="button" class="ns-right-tab is-active" data-rtab="outline" role="tab">大纲</button>
            <button type="button" class="ns-right-tab" data-rtab="links" role="tab">双链与反链</button>
            <button type="button" class="ns-right-tab" data-rtab="mindmap" role="tab">思维导图</button>
          </div>
          <div class="ns-right-body" id="nsRightBody"></div>
        </aside>
      </div>
    `;
    document.body.append(dialog);
    linkPop = window.DoNoteNotesStudioPopovers.createLinkPopoverController(dialog, {
      getActiveRecordId: () => activeRecordId,
      onClose: () => editorHandle?.focus(),
      onSelect: (item, mode) => {
        if (!editorHandle || !item) return;
        editorHandle.insertLink(item.insertLabel, item.href, { stripLeadingBrackets: mode === 'bracket' });
        dirty = true;
        void flushSave(false);
      }
    });
    aiPop = window.DoNoteNotesStudioPopovers.createAiPanelController(dialog, {
      getActiveRecordId: () => activeRecordId,
      getSelectionText: () => editorHandle?.getSelectionText?.() || '',
      getFullMarkdown: () => activeMarkdown,
      onReplace: text => editorHandle?.replaceSelection(text),
      onInsert: text => editorHandle?.insertText('\n' + text + '\n')
    });
    wireDialogEvents();
    return dialog;
  }

  function wireDialogEvents() {
    dialog.addEventListener('cancel', ev => {
      ev.preventDefault();
      if (linkPop?.isOpen()) { linkPop.close(); return; }
      if (aiPop?.isOpen()) { aiPop.close(); return; }
      void close();
    });
    dialog.addEventListener('keydown', ev => {
      if ((ev.ctrlKey || ev.metaKey) && String(ev.key).toLowerCase() === 's') { ev.preventDefault(); void flushSave(true); }
    });
    dialog.addEventListener('close', () => {
      setBodyScrollLock(false);
    });
    dialog.querySelector('#nsCloseBtn').onclick = () => void close();
    dialog.querySelector('#nsSaveNowBtn').onclick = () => void flushSave(true);
    dialog.querySelector('#nsToggleSidebar').onclick = () => { sidebarOpen = !sidebarOpen; dialog.querySelector('#nsSidebar').hidden = !sidebarOpen; };
    dialog.querySelector('#nsToggleRightBtn').onclick = () => { rightPaneManual = true; rightPaneOpen = !rightPaneOpen; syncRightPaneUI(); };
    dialog.querySelector('#nsMindMapBtn').onclick = () => {
      rightPaneManual = true;
      if (rightPaneOpen && rightTab === 'mindmap') rightTab = 'outline';
      else { rightPaneOpen = true; rightTab = 'mindmap'; }
      syncRightPaneUI();
    };
    dialog.querySelector('#nsSendStudioBtn').onclick = async () => { await flushSave(false); await close(); window.DoNoteStudio?.open?.(); };
    dialog.querySelector('#nsExportMdBtn').onclick = () => exportCurrentMarkdown();

    const tplStrip = dialog.querySelector('#nsTemplateStrip');
    dialog.querySelector('#nsToggleTplBtn').onclick = () => { tplStrip.hidden = !tplStrip.hidden; };
    renderTemplates(tplStrip);
    dialog.querySelector('#nsNewBlankBtn').onclick = () => void createAndSelect('blank');
    dialog.querySelector('#nsEmptyCreateBtn').onclick = () => void createAndSelect('blank');
    dialog.querySelector('#nsSearchInput').addEventListener('input', ev => { searchFilter = ev.target.value; renderNoteList(); });
    dialog.querySelectorAll('#nsKindTabs [data-nkind]').forEach(btn => {
      btn.onclick = () => {
        listKindFilter = btn.dataset.nkind;
        dialog.querySelectorAll('#nsKindTabs [data-nkind]').forEach(b => b.classList.toggle('is-active', b === btn));
        renderNoteList();
      };
    });
    dialog.querySelector('#nsTitleInput').addEventListener('change', ev => {
      const val = ev.target.value.trim();
      if (val && activeRecordId) { dirty = true; void flushSave(false, { title: val }); }
    });
    dialog.querySelector('#nsFolderSelect').addEventListener('change', ev => { if (activeRecordId) void flushSave(false, { folderId: ev.target.value }); });
    dialog.querySelector('#nsStatusSelect').addEventListener('change', ev => { if (activeRecordId) void flushSave(false, { status: ev.target.value }); });
    dialog.querySelector('#nsTagInput').addEventListener('keydown', ev => {
      if (ev.key !== 'Enter') return; ev.preventDefault();
      const val = ev.target.value.trim().replace(/^#/, ''), rec = currentRecord();
      if (!val || !rec) return;
      ev.target.value = '';
      void flushSave(false, { tags: [...new Set([...(rec.tags || []), val])] }).then(() => renderDocMeta(currentRecord()));
    });
    dialog.querySelectorAll('.ns-right-tab').forEach(btn => { btn.onclick = () => { rightTab = btn.dataset.rtab; syncRightPaneUI(); }; });
    dialog.querySelector('#nsHeadingSelect').addEventListener('change', ev => {
      const v = ev.target.value;
      if (v === 'p') editorHandle?.execCommand('paragraph');
      else editorHandle?.execCommand('heading', Number(v.slice(1)));
      ev.target.value = 'p'; editorHandle?.focus();
    });
    const imgInput = dialog.querySelector('#nsImageInput');
    imgInput.addEventListener('change', async () => {
      const files = [...(imgInput.files || [])]; imgInput.value = '';
      for (const file of files) await handleLocalImageInsert(file);
    });
    dialog.addEventListener('pointerdown', ev => {
      const target = ev.target;
      if (tplStrip && !tplStrip.hidden && !tplStrip.contains(target) && !target.closest?.('#nsToggleTplBtn')) {
        tplStrip.hidden = true;
      }
      if (linkPop?.isOpen() && !target.closest?.('#nsLinkPopover') && !target.closest?.('#nsInsertLinkBtn')) {
        linkPop.close();
      }
    });
    dialog.querySelector('#nsFormatBar').addEventListener('mousedown', ev => {
      if (ev.target.closest('button')) ev.preventDefault();
    });
    dialog.querySelector('#nsFormatBar').addEventListener('click', ev => {
      const btn = ev.target.closest('button[data-cmd]');
      if (!btn || !editorHandle) return;
      if (btn.dataset.cmd === 'image') { imgInput.click(); return; }
      editorHandle.execCommand(btn.dataset.cmd); editorHandle.focus();
    });
    dialog.querySelector('#nsInsertLinkBtn').onclick = () => linkPop?.open('toolbar');
    dialog.querySelector('#nsOpenAiBtn').onclick = () => aiPop?.open();
  }

  function renderTemplates(container) {
    container.replaceChildren();
    for (const tpl of (host()?.NOTE_TEMPLATES || [])) {
      const card = document.createElement('button');
      card.type = 'button'; card.className = 'ns-tpl-card'; card.dataset.tplId = tpl.id;
      const strong = document.createElement('strong'); strong.textContent = tpl.name;
      const desc = document.createElement('span'); desc.textContent = tpl.desc;
      card.append(strong, desc);
      card.onclick = () => { container.hidden = true; void createAndSelect(tpl.id); };
      container.append(card);
    }
  }

  function renderNoteList() {
    if (!dialog) return;
    const listEl = dialog.querySelector('#nsNoteList'), items = host()?.listStudioNotes(searchFilter, listKindFilter) || [];
    listEl.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.style.cssText = 'padding:14px 10px;font-size:12px;color:var(--muted);margin:0;text-align:center;';
      empty.textContent = searchFilter ? '没有匹配的笔记' : '暂无笔记，点击上方「+ 新建笔记」开始';
      listEl.append(empty); return;
    }
    for (const rec of items) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'ns-note-item' + (rec.id === activeRecordId ? ' is-active' : '');
      btn.dataset.noteId = rec.id;
      const title = document.createElement('span'); title.className = 'ns-note-item-title';
      title.textContent = (rec.pinned ? '📌 ' : '') + (rec.title || '未命名笔记');
      const meta = document.createElement('span'); meta.className = 'ns-note-item-meta';
      const isMdNote = !!host().findPrimaryMarkdownAttachment(rec);
      const badge = document.createElement('span');
      badge.className = 'ns-note-type';
      if (isMdNote) badge.dataset.fileTone = 'md';
      else badge.dataset.catTone = typeof resolveCategoryTone === 'function' ? resolveCategoryTone(rec.type) : rec.type;
      badge.textContent = isMdNote ? 'MD 笔记' : ((typeof names !== 'undefined' && names[rec.type]) || '记录');
      const date = document.createElement('span'); date.textContent = rec.date || String(rec.updatedAt || '').slice(0, 10);
      meta.append(badge, date); btn.append(title, meta);
      btn.onclick = () => void selectRecord(rec.id);
      listEl.append(btn);
    }
  }

  function renderDocMeta(rec) {
    if (!dialog || !rec) return;
    dialog.querySelector('#nsTitleInput').value = rec.title || '';
    const fSel = dialog.querySelector('#nsFolderSelect');
    fSel.replaceChildren(new Option('根目录（未归档）', ''));
    if (typeof folderScope === 'function' && typeof recordFolders === 'function') {
      for (const f of (recordFolders(folderScope(rec.type)) || [])) fSel.append(new Option(f.name, f.id));
    }
    fSel.value = rec.folderId || '';
    const sSel = dialog.querySelector('#nsStatusSelect');
    sSel.replaceChildren();
    const opts = (typeof statusOptions !== 'undefined' && Array.isArray(statusOptions[rec.type])) ? statusOptions[rec.type] : ['记录中', '已完成'];
    for (const st of opts) sSel.append(new Option(st, st));
    sSel.value = opts.includes(rec.status) ? rec.status : opts[0];
    const tagList = dialog.querySelector('#nsTagList');
    tagList.replaceChildren();
    for (const tag of (rec.tags || [])) {
      const chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'ns-tag-chip'; chip.textContent = '#' + tag + ' ×'; chip.title = '点击移除标签';
      chip.onclick = () => { void flushSave(false, { tags: (rec.tags || []).filter(t => t !== tag) }).then(() => renderDocMeta(currentRecord())); };
      tagList.append(chip);
    }
    dialog.querySelector('#nsLegacyBanner').hidden = !activeIsLegacy;
  }

  function updateWordCount(md) {
    const el = dialog?.querySelector('#nsWordCount');
    if (!el) return;
    const plain = host().markdownToPlainSummary(md || '').replace(/\s+/g, '');
    el.textContent = plain.length ? plain.length + ' 字' : '';
  }

  async function mountEditor(markdown) {
    const mountEl = dialog.querySelector('#nsEditorMount');
    if (editorHandle) { try { await editorHandle.destroy(); } catch {} editorHandle = null; }
    mountEl.replaceChildren();
    updateWordCount(markdown);
    setSaveBadge('saving', '正在加载编辑器…');
    const mod = await host().ensureEngine();
    suppressEditorChange = true;
    editorHandle = await mod.createDoNoteMilkdownEditor({
      root: mountEl, defaultValue: markdown,
      onUploadImage: async file => host().uploadImageForNote(activeRecordId, file),
      resolveImageUrl: async src => host().resolveImageUrl(activeRecordId, src),
      onMarkdownChange: nextMd => {
        if (suppressEditorChange) return;
        activeMarkdown = nextMd; dirty = true; setSaveBadge('dirty', '未保存…');
        updateWordCount(nextMd);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => void flushSave(false), 1200);
        if (rightPaneOpen && rightTab !== 'mindmap') renderRightPaneContent();
      },
      onLinkClick: href => { void host().navigateDonoteLink(href, { onOpenNote: targetRec => void selectRecord(targetRec.id) }); },
      onBracketTrigger: () => linkPop?.open('bracket')
    });
    suppressEditorChange = false;
    setSaveBadge('idle', '已自动保存');
  }

  async function handleLocalImageInsert(file) {
    if (!activeRecordId || !editorHandle) return;
    try {
      const fileName = await host().uploadImageForNote(activeRecordId, file);
      editorHandle.insertImage(fileName, file.name || '插图');
      notify('图片已离线保存并插入笔记');
    } catch (err) { notify(err?.message || '插入图片失败'); }
  }

  async function flushSave(showToast = false, metaPatch = {}) {
    clearTimeout(saveTimer);
    if (!activeRecordId) return;
    if (!dirty && !Object.keys(metaPatch).length) { if (showToast) notify('当前已是最新内容'); return; }
    setSaveBadge('saving', '保存中…');
    try {
      activeMarkdown = editorHandle ? editorHandle.getMarkdown() : activeMarkdown;
      const patch = { ...metaPatch };
      const titleInputVal = dialog?.querySelector('#nsTitleInput')?.value?.trim();
      if (!patch.title && titleInputVal) patch.title = titleInputVal;
      await host().saveNoteMarkdown(activeRecordId, activeMarkdown, patch);
      dirty = false; activeIsLegacy = false;
      if (dialog) dialog.querySelector('#nsLegacyBanner').hidden = true;
      setSaveBadge('idle', '已自动保存');
      renderNoteList();
      if (rightPaneOpen) renderRightPaneContent();
      if (showToast) notify('笔记已保存');
    } catch (err) {
      setSaveBadge('dirty', '保存失败'); notify(err?.message || '保存笔记失败');
    }
  }

  async function selectRecord(recordId) {
    if (!recordId) return;
    if (activeRecordId && activeRecordId !== recordId) await flushSave(false);
    const rec = (typeof records !== 'undefined' && Array.isArray(records)) ? records.find(r => r.id === recordId) : null;
    if (!rec) return;
    activeRecordId = rec.id; dirty = false;
    const data = await host().readNoteMarkdown(rec);
    activeMarkdown = data.markdown; activeIsLegacy = data.isLegacyRich;
    dialog.querySelector('#nsEmptyState').hidden = true;
    dialog.querySelector('#nsPaperSheet').hidden = false;
    const scrollEl = dialog.querySelector('#nsPaperScroll');
    if (scrollEl) scrollEl.scrollTop = 0;
    renderNoteList(); renderDocMeta(rec);
    await mountEditor(activeMarkdown);
    if (scrollEl) scrollEl.scrollTop = 0;
    if (!rightPaneManual) {
      const hasOutline = host().extractOutline(activeMarkdown).length > 0;
      const { outgoing, incoming } = host().getLinkedAndBacklinks(activeRecordId, activeMarkdown);
      rightPaneOpen = hasOutline || outgoing.length > 0 || incoming.length > 0;
      if (!hasOutline && (outgoing.length > 0 || incoming.length > 0)) rightTab = 'links';
      else if (hasOutline && rightTab === 'links' && !outgoing.length && !incoming.length) rightTab = 'outline';
      syncRightPaneUI();
    } else if (rightPaneOpen) {
      renderRightPaneContent(true);
    }
  }

  async function createAndSelect(templateId = 'blank', options = {}) {
    await flushSave(false);
    try {
      if (listKindFilter !== 'all' && listKindFilter !== 'md') {
        listKindFilter = 'all';
        dialog?.querySelectorAll('#nsKindTabs [data-nkind]').forEach(b => b.classList.toggle('is-active', b.dataset.nkind === 'all'));
      }
      const created = await host().createStudioNote({ templateId, ...options });
      await selectRecord(created.record.id);
      const listEl = dialog?.querySelector('#nsNoteList');
      if (listEl) listEl.scrollTop = 0;
      const titleEl = dialog?.querySelector('#nsTitleInput');
      if (titleEl) { titleEl.focus(); titleEl.select(); }
    } catch (err) { notify(err?.message || '新建笔记失败'); }
  }

  function destroyMindMapPane() {
    if (mindMapMounted) { try { mindMapMounted.destroy?.(); } catch {} mindMapMounted = null; mindMapSourcePath = ''; }
  }

  function syncRightPaneUI() {
    if (!dialog) return;
    const pane = dialog.querySelector('#nsRightPane');
    pane.hidden = !rightPaneOpen;
    pane.classList.toggle('is-wide', rightPaneOpen && rightTab === 'mindmap');
    dialog.querySelector('#nsToggleRightBtn').classList.toggle('is-active', rightPaneOpen);
    dialog.querySelector('#nsMindMapBtn').classList.toggle('is-active', rightPaneOpen && rightTab === 'mindmap');
    dialog.querySelectorAll('.ns-right-tab').forEach(btn => btn.classList.toggle('is-active', btn.dataset.rtab === rightTab));
    if (!rightPaneOpen || rightTab !== 'mindmap') destroyMindMapPane();
    if (rightPaneOpen) renderRightPaneContent(true);
  }

  function renderRightPaneContent(forceMindMap = false) {
    if (!dialog || !rightPaneOpen) return;
    const bodyEl = dialog.querySelector('#nsRightBody');
    bodyEl.classList.toggle('is-mindmap', rightTab === 'mindmap');
    bodyEl.classList.toggle('is-outline', rightTab === 'outline');
    if (rightTab === 'outline') {
      destroyMindMapPane(); bodyEl.replaceChildren();
      const headings = host().extractOutline(activeMarkdown);
      if (!headings.length) {
        const box = document.createElement('div');
        box.className = 'ns-right-empty';
        box.innerHTML = '<p>当前笔记尚未添加一级/二级标题，使用顶部「标题层级」或输入 <code># 标题</code> 后将自动生成目录。</p>';
        const jumpMap = document.createElement('button');
        jumpMap.type = 'button'; jumpMap.className = 'ns-btn'; jumpMap.textContent = '切换至思维导图视图';
        jumpMap.onclick = () => { rightPaneManual = true; rightTab = 'mindmap'; syncRightPaneUI(); };
        box.append(jumpMap);
        bodyEl.append(box); return;
      }
      headings.forEach(h => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'ns-outline-item'; btn.dataset.level = String(h.level); btn.textContent = h.text; btn.title = h.text;
        btn.onclick = () => { dialog.querySelectorAll('#nsEditorMount h1,#nsEditorMount h2,#nsEditorMount h3,#nsEditorMount h4')[h.index]?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
        bodyEl.append(btn);
      });
      return;
    }
    if (rightTab === 'links') {
      destroyMindMapPane(); bodyEl.replaceChildren();
      const { outgoing, incoming } = host().getLinkedAndBacklinks(activeRecordId, activeMarkdown);
      const renderSec = (heading, list, emptyText) => {
        const sec = document.createElement('section');
        const h = document.createElement('h4'); h.className = 'ns-link-group-title'; h.textContent = `${heading} (${list.length})`;
        sec.append(h);
        if (!list.length) {
          const p = document.createElement('p'); p.style.cssText = 'font-size:12px;color:var(--muted);margin:0 0 8px;'; p.textContent = emptyText; sec.append(p);
        } else {
          for (const item of list) {
            const card = document.createElement('button'); card.type = 'button'; card.className = 'ns-link-card';
            const t = document.createElement('span'); t.className = 'ns-link-card-title'; t.textContent = item.title;
            const b = document.createElement('span'); b.className = 'ns-link-badge'; b.textContent = item.badge;
            card.append(t, b);
            card.onclick = () => { void host().navigateDonoteLink(item.href, { onOpenNote: targetRec => void selectRecord(targetRec.id) }); };
            sec.append(card);
          }
        }
        bodyEl.append(sec);
      };
      renderSec('本篇引用的资料与笔记', outgoing, '输入 [[ 或点击「插入双链」，即可关联库内 PDF 论文页码、视频时间点或其他笔记。');
      renderSec('引用本篇的反向链接', incoming, '暂无其他记录引用本篇笔记。');
      return;
    }
    if (rightTab === 'mindmap') void mountMindMapRightPane(bodyEl, forceMindMap);
  }

  async function mountMindMapRightPane(bodyEl, force) {
    const rec = currentRecord();
    if (!rec) return;
    await flushSave(false);
    const mdFile = host().findPrimaryMarkdownAttachment(rec);
    const sourcePath = mdFile ? `att:${rec.id}:${mdFile.id}` : `rec:${rec.id}`;
    if (!force && mindMapMounted && mindMapSourcePath === sourcePath) { await mindMapMounted.reloadActiveSource?.(); return; }
    destroyMindMapPane(); bodyEl.replaceChildren();
    if (!window.DoNoteMindBraidUI?.mount || !window.DoNoteMindBraidHost) {
      const p = document.createElement('p'); p.style.cssText = 'padding:16px;font-size:13px;color:var(--muted);'; p.textContent = 'MindBraid 思维导图引擎尚未加载。'; bodyEl.append(p); return;
    }
    mindMapSourcePath = sourcePath;
    const ctrl = window.DoNoteMindBraidUI.mount(bodyEl, { compact: true, initialPath: sourcePath });
    mindMapMounted = ctrl;
    const sources = window.DoNoteMindBraidHost.listMarkdownSources?.() || [];
    const target = sources.find(s => s.path === sourcePath);
    if (target) await ctrl.openSource(target);
    else {
      await ctrl.openInlineMarkdown({
        path: sourcePath, title: (rec.title || '思维导图') + '.md', markdown: activeMarkdown, editable: true,
        onWrite: async nextText => {
          if (typeof nextText === 'string' && nextText !== activeMarkdown && editorHandle) {
            suppressEditorChange = true; activeMarkdown = nextText; editorHandle.setMarkdown(nextText); suppressEditorChange = false;
            await host().saveNoteMarkdown(activeRecordId, nextText);
          }
        }
      });
    }
  }

  function exportCurrentMarkdown() {
    const rec = currentRecord(); if (!rec) return;
    const blob = new Blob([editorHandle ? editorHandle.getMarkdown() : activeMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = (rec.title || 'note').replace(/[\\/:*?"<>|]+/g, '_') + '.md';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function open(options = {}) {
    if (typeof ready !== 'undefined' && !ready) { notify('记录库未就绪，请先打开工作台。'); return; }
    ensureDialog();
    if (!dialog.open) {
      dialog.showModal();
      setBodyScrollLock(true);
    }
    syncRightPaneUI(); renderNoteList();
    if (options.createNew) { await createAndSelect(options.templateId || 'blank', options); return; }
    const list = host().listStudioNotes('', 'all');
    const chosen = ((options.recordId || activeRecordId) && list.find(r => r.id === (options.recordId || activeRecordId))) || list[0] || null;
    if (chosen) await selectRecord(chosen.id);
    else { activeRecordId = ''; dialog.querySelector('#nsEmptyState').hidden = false; dialog.querySelector('#nsPaperSheet').hidden = true; }
  }

  async function close() {
    if (!dialog || !dialog.open) return;
    await flushSave(false);
    linkPop?.close(); aiPop?.close(); destroyMindMapPane();
    if (editorHandle) { try { await editorHandle.destroy(); } catch {} editorHandle = null; }
    dialog.close();
    setBodyScrollLock(false);
  }

  document.addEventListener('keydown', ev => {
    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && String(ev.key).toLowerCase() === 'n' && !dialog?.open) {
      ev.preventDefault(); void open();
    }
  });

  window.DoNoteNotesStudioUI = {
    open, openRecord: recordId => open({ recordId }),
    createAndOpen: (templateId = 'blank', options = {}) => open({ createNew: true, templateId, ...options }),
    close, isOpen: () => Boolean(dialog?.open),
    attachToMdPreview: ctx => window.DoNoteNotesStudioPopovers?.attachToMdPreview?.(ctx, id => open({ recordId: id })) || null
  };
})();
