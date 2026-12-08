/**
 * [INPUT]: 依赖 window.DoNoteMindBraidHost、window.DoNoteI18n、window.DoNoteMdPreview、readBlob、toast 与 mindbraid-host.css。
 * [OUTPUT]: 挂载 window.DoNoteMindBraidUI（mount 与 attachToMdPreview），提供 MindBraid 顶部工具条、模板新建/XMind 导入浮层、富文本只读保护条、Esc 分层隔离、主题与语言实时同步，以及 md-preview 一键往返切换桥接。
 * [POS]: MindBraid 双引擎融合的 UI 编排层，被 knowledge-tree-ui.js（MD 导图模式）与 md-preview.js（阅读器切换按钮）共用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  function currentAppearanceMode() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function currentLanguage() {
    const lang = window.DoNoteI18n?.getLang?.() || document.documentElement.lang || 'zh-CN';
    return String(lang).toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function mount(container, options = {}) {
    const hostApi = window.DoNoteMindBraidHost;
    if (!container || !hostApi) {
      throw new Error('MindBraid host adapter is not ready.');
    }

    const mode = options.mode || 'knowledge-tree';
    const root = el('div', 'donote-mindbraid-host');
    container.replaceChildren(root);

    let bar = null;
    let docSelect = null;
    let openSourceBtn = null;
    let backTreeBtn = null;
    let statusPill = null;

    if (mode === 'knowledge-tree') {
      bar = el('div', 'dmb-bar');
      docSelect = el('select', 'dmb-doc-select');
      docSelect.setAttribute('aria-label', '选择 Markdown 思维导图笔记');
      const newBtn = el('button', 'dmb-btn dmb-btn-accent', '+ 新建 / 模板');
      newBtn.type = 'button';
      newBtn.id = 'dmbNewBtn';
      const importBtn = el('button', 'dmb-btn', '导入 XMind / MD');
      importBtn.type = 'button';
      importBtn.id = 'dmbImportBtn';
      openSourceBtn = el('button', 'dmb-btn', '源码阅读');
      openSourceBtn.type = 'button';
      openSourceBtn.id = 'dmbOpenMdBtn';
      backTreeBtn = el('button', 'dmb-btn', '← 回到脉络定位');
      backTreeBtn.type = 'button';
      backTreeBtn.id = 'dmbBackTreeBtn';
      const spacer = el('span', 'dmb-spacer');
      statusPill = el('span', 'dmb-status-pill', 'MindBraid 双引擎 · 离线本地');
      bar.append(docSelect, newBtn, importBtn, openSourceBtn, backTreeBtn, spacer, statusPill);
      root.append(bar);

      newBtn.onclick = () => void toggleNewPopover();
      importBtn.onclick = () => fileInput.click();
      openSourceBtn.onclick = () => {
        if (currentSource) options.onOpenInMdPreview?.(currentSource);
      };
      backTreeBtn.onclick = () => {
        if (currentSource?.recordId) options.onBackToTree?.(currentSource.recordId);
        else options.onBackToTree?.('');
      };
      docSelect.onchange = () => {
        const chosen = sources.find(s => s.path === docSelect.value);
        if (chosen) void openSource(chosen);
      };
    }

    // 富文本笔记只读保护横幅
    const readonlyBanner = el('div', 'dmb-readonly-banner');
    readonlyBanner.hidden = true;
    const readonlyText = el('span', '', '当前为普通富文本笔记，已开启只读保护（绝不覆盖原正文、插图与互链）。');
    const attachCopyBtn = el('button', 'dmb-btn dmb-btn-accent', '生成关联 .md 导图副本以编辑');
    attachCopyBtn.type = 'button';
    attachCopyBtn.id = 'dmbAttachCopyBtn';
    readonlyBanner.append(readonlyText, attachCopyBtn);
    root.append(readonlyBanner);

    // 引擎画布舞台 + 载入/空状态浮层
    const stageWrap = el('div', 'dmb-stage');
    const engineHost = el('div', 'dmb-stage');
    const loadingEl = el('div', 'dmb-loading', '正在加载 MindBraid 专业思维导图引擎…');
    loadingEl.hidden = true;
    const emptyEl = el('div', 'dmb-empty');
    emptyEl.hidden = true;
    const emptyTitle = el('h3', '', '还没有 Markdown 思维导图笔记');
    const emptyDesc = el('p', '', '你可以从场景模板一键新建，或直接导入 XMind / MindManager / Markdown 文件。');
    const emptyActions = el('div', 'dmb-empty-actions');
    const emptyCreateBtn = el('button', 'dmb-btn dmb-btn-accent', '+ 新建空白 / 模板导图');
    emptyCreateBtn.type = 'button';
    const emptyImportBtn = el('button', 'dmb-btn', '导入 .xmind / .md');
    emptyImportBtn.type = 'button';
    emptyActions.append(emptyCreateBtn, emptyImportBtn);
    emptyEl.append(emptyTitle, emptyDesc, emptyActions);
    stageWrap.append(engineHost, loadingEl, emptyEl);
    root.append(stageWrap);

    const popover = el('div', 'dmb-popover');
    popover.hidden = true;
    root.append(popover);

    const fileInput = el('input', 'dmb-sr-file');
    fileInput.type = 'file';
    fileInput.id = 'dmbImportFileInput';
    fileInput.accept = '.xmind,.mmap,.mind,.md,.markdown';
    root.append(fileInput);

    emptyCreateBtn.onclick = () => void toggleNewPopover();
    emptyImportBtn.onclick = () => fileInput.click();

    let session = null;
    let sessionPromise = null;
    let hostCallbacks = null;
    let engineMod = null;
    let sources = [];
    let currentSource = null;
    let destroyed = false;
    let inlineModeDoc = null;

    function updateReadOnlyBanner() {
      const isRichReadOnly = Boolean(currentSource && !currentSource.editable && currentSource.recordId);
      const isMemReadOnly = Boolean(inlineModeDoc && !inlineModeDoc.editable);
      if (isRichReadOnly) {
        readonlyText.textContent = '当前为普通富文本笔记，已开启只读保护（绝不覆盖原正文、插图与互链）。';
        attachCopyBtn.textContent = '生成关联 .md 导图副本以编辑';
        attachCopyBtn.hidden = false;
        readonlyBanner.hidden = false;
      } else if (isMemReadOnly) {
        readonlyText.textContent = '当前为临时内存 Markdown 预览（只读）。';
        attachCopyBtn.textContent = '存为新导图笔记';
        attachCopyBtn.hidden = false;
        readonlyBanner.hidden = false;
      } else {
        readonlyBanner.hidden = true;
      }
      if (openSourceBtn) openSourceBtn.hidden = !currentSource?.hasMdAttachment;
      if (backTreeBtn) backTreeBtn.hidden = !currentSource?.recordId;
    }

    attachCopyBtn.onclick = async () => {
      attachCopyBtn.disabled = true;
      try {
        if (currentSource && !currentSource.editable && currentSource.recordId) {
          const createdSrc = await hostApi.attachMarkdownCopyToRecord(currentSource.recordId);
          refreshSourceList(createdSrc.path);
          await openSource(createdSrc);
          if (typeof toast === 'function') toast('已生成关联 .md 导图副本，原富文本正文已完好保留');
        } else if (inlineModeDoc && !inlineModeDoc.editable) {
          const created = await hostApi.createMarkdownNoteRecord({
            title: inlineModeDoc.basename || '导图笔记',
            markdown: inlineModeDoc.content
          });
          inlineModeDoc = null;
          refreshSourceList(created.path);
          await openSource(created);
          if (typeof toast === 'function') toast('已保存为新的 Markdown 导图笔记');
        }
      } catch (err) {
        if (typeof toast === 'function') toast(err?.message || '操作失败');
      } finally {
        attachCopyBtn.disabled = false;
      }
    };

    function refreshSourceList(selectPath) {
      sources = hostApi.listMarkdownSources();
      if (!docSelect) return sources;
      const keep = selectPath || currentSource?.path || '';
      docSelect.replaceChildren();
      if (!sources.length) {
        const opt = el('option', '', '（暂无 Markdown 笔记，请先新建或导入）');
        opt.value = '';
        docSelect.append(opt);
        return sources;
      }
      for (const s of sources) {
        const opt = el('option', '', (s.hasMdAttachment ? '🗺 ' : '📄 ') + s.title);
        opt.value = s.path;
        if (s.path === keep) opt.selected = true;
        docSelect.append(opt);
      }
      return sources;
    }

    async function ensureSession() {
      if (session) return session;
      if (sessionPromise) return sessionPromise;
      loadingEl.hidden = false;
      sessionPromise = (async () => {
        try {
          engineMod = await hostApi.ensureEngine();
          if (destroyed) return null;
          hostCallbacks = hostApi.createHostCallbacks({
            onMarkdownMutated: (path, text) => {
              if (statusPill) statusPill.textContent = '已同步保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
              options.onMarkdownMutated?.(path, text);
            },
            onOpenAnotherSource: async targetSource => {
              if (typeof options.onOpenAnotherSource === 'function') {
                await options.onOpenAnotherSource(targetSource);
                return;
              }
              refreshSourceList(targetSource.path);
              await openSource(targetSource);
            },
            onNavigateToSource: async source => {
              if (currentSource) options.onOpenInMdPreview?.(currentSource, source?.line);
            },
            onImageReady: () => {
              if (session && currentSource) {
                void hostApi.readSourceContent(currentSource.path).then(loaded => {
                  if (loaded && session && !destroyed) void session.refreshDocument(loaded.path, loaded.content);
                });
              }
            }
          });
          const created = await engineMod.createMindBraidSession({
            container: engineHost,
            language: currentLanguage(),
            appearanceMode: currentAppearanceMode(),
            ...hostCallbacks
          });
          if (destroyed) {
            try { created.destroy(); } catch {}
            return null;
          }
          session = created;
          return session;
        } finally {
          loadingEl.hidden = true;
          sessionPromise = null;
        }
      })();
      return sessionPromise;
    }

    async function openSource(source) {
      if (destroyed) return false;
      popover.hidden = true;
      inlineModeDoc = null;
      if (!source) {
        currentSource = null;
        emptyEl.hidden = false;
        updateReadOnlyBanner();
        return false;
      }
      currentSource = source;
      emptyEl.hidden = true;
      updateReadOnlyBanner();
      if (docSelect) docSelect.value = source.path;
      try {
        const loaded = await hostApi.readSourceContent(source.path);
        if (!loaded || destroyed) {
          emptyEl.hidden = false;
          return false;
        }
        const s = await ensureSession();
        if (!s || destroyed) {
          emptyEl.hidden = false;
          return false;
        }
        await s.openDocument(loaded);
        if (statusPill) statusPill.textContent = source.hasMdAttachment ? '双向同步中 · Markdown' : '只读预览模式';
        return true;
      } catch (err) {
        if (!destroyed) emptyEl.hidden = false;
        if (options.rethrowErrors) throw err;
        return false;
      }
    }

    async function reloadActiveSource() {
      if (destroyed || !currentSource || !session) return;
      try {
        const loaded = await hostApi.readSourceContent(currentSource.path);
        if (loaded && session && !destroyed) await session.refreshDocument(loaded.path, loaded.content);
      } catch {}
    }

    async function openInlineMarkdown({ path, title, markdown, editable = false, onWrite }) {
      if (destroyed) return;
      popover.hidden = true;
      emptyEl.hidden = true;
      const cleanName = String(title || 'Markdown.md');
      const base = cleanName.replace(/\.(md|markdown)$/i, '') || 'Markdown';
      inlineModeDoc = {
        path: path || ('mem:' + base),
        basename: base,
        name: cleanName.endsWith('.md') ? cleanName : cleanName + '.md',
        content: String(markdown || ''),
        editable: Boolean(editable)
      };
      currentSource = null;
      updateReadOnlyBanner();
      const s = await ensureSession();
      if (!s || destroyed) return;
      if (editable && typeof onWrite === 'function' && hostCallbacks) {
        const origWrite = hostCallbacks.onWriteDocument;
        hostCallbacks.onWriteDocument = async (p, content) => {
          if (p === inlineModeDoc?.path) {
            inlineModeDoc.content = content;
            await onWrite(content);
            options.onMarkdownMutated?.(p, content);
            return;
          }
          return origWrite(p, content);
        };
      }
      await s.openDocument({
        path: inlineModeDoc.path,
        basename: inlineModeDoc.basename,
        name: inlineModeDoc.name,
        content: inlineModeDoc.content,
        readOnly: !inlineModeDoc.editable
      });
    }

    // ── 新建空白 / 模板导图浮层 ──
    async function toggleNewPopover() {
      if (!popover.hidden && popover.dataset.kind === 'new') {
        popover.hidden = true;
        return;
      }
      let mod = engineMod;
      if (!mod) {
        try {
          mod = await hostApi.ensureEngine();
        } catch {
          return;
        }
      }
      engineMod = mod;
      const lang = currentLanguage();
      const templates = mod.listMindBraidTemplates(lang);
      popover.dataset.kind = 'new';
      popover.replaceChildren();

      const head = el('div', 'dmb-pop-head');
      head.append(el('strong', '', '新建 Markdown 专业思维导图'));
      const closeBtn = el('button', 'dmb-btn', '✕');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', '关闭');
      closeBtn.onclick = () => { popover.hidden = true; };
      head.append(closeBtn);

      const titleInput = el('input', 'dmb-input');
      titleInput.type = 'text';
      titleInput.id = 'dmbNewTitleInput';
      titleInput.placeholder = '输入导图名称（留空则使用所选模板默认标题）…';

      let selectedTpl = null;
      const grid = el('div', 'dmb-tpl-grid');

      const blankCard = el('button', 'dmb-tpl-card is-selected');
      blankCard.type = 'button';
      blankCard.append(el('strong', '', '空白导图'), el('span', '', '标准 Markdown 树结构，支持 Tab/Enter 快速起草'));
      const allCards = [blankCard];
      blankCard.onclick = () => {
        selectedTpl = null;
        allCards.forEach(c => c.classList.remove('is-selected'));
        blankCard.classList.add('is-selected');
      };
      grid.append(blankCard);

      for (const tpl of templates) {
        const card = el('button', 'dmb-tpl-card');
        card.type = 'button';
        card.dataset.tplId = tpl.id;
        card.append(el('strong', '', tpl.title), el('span', '', tpl.description));
        card.onclick = () => {
          selectedTpl = tpl;
          allCards.forEach(c => c.classList.remove('is-selected'));
          card.classList.add('is-selected');
          if (!titleInput.value.trim()) titleInput.placeholder = tpl.defaultNoteTitle || tpl.title;
        };
        allCards.push(card);
        grid.append(card);
      }

      const foot = el('div', 'dmb-pop-foot');
      const createBtn = el('button', 'dmb-btn dmb-btn-accent', '创建并打开');
      createBtn.type = 'button';
      createBtn.id = 'dmbConfirmCreateBtn';
      createBtn.onclick = async () => {
        createBtn.disabled = true;
        try {
          const title = titleInput.value.trim() || selectedTpl?.defaultNoteTitle || selectedTpl?.title || '新建思维导图';
          const created = await hostApi.createMarkdownNoteRecord({
            title,
            markdown: selectedTpl ? selectedTpl.markdown : undefined,
            initialAnnotation: selectedTpl ? selectedTpl.initialAnnotation : undefined
          });
          popover.hidden = true;
          if (selectedTpl) {
            const s = await ensureSession();
            if (s?.applyTemplateAnnotation) await s.applyTemplateAnnotation(created.path, selectedTpl.id);
          }
          refreshSourceList(created.path);
          await openSource(created);
          if (typeof toast === 'function') toast('已创建专业思维导图：' + created.title);
        } catch (err) {
          if (typeof toast === 'function') toast(err?.message || '创建失败');
        } finally {
          createBtn.disabled = false;
        }
      };
      foot.append(createBtn);
      popover.append(head, titleInput, grid, foot);
      popover.hidden = false;
      titleInput.focus();
    }

    // ── 外部文件导入预览与确认（.xmind / .mmap / .mind / .md） ──
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        const staged = await hostApi.importMindMapFile(file);
        popover.dataset.kind = 'import';
        popover.replaceChildren();
        const head = el('div', 'dmb-pop-head');
        head.append(el('strong', '', '确认导入思维导图'));
        const closeBtn = el('button', 'dmb-btn', '✕');
        closeBtn.type = 'button';
        closeBtn.onclick = () => { popover.hidden = true; };
        head.append(closeBtn);

        const summary = el(
          'div',
          '',
          `格式：${staged.preview.format} · 识别到 ${staged.preview.nodeCount} 个主题节点`
        );
        const titleInput = el('input', 'dmb-input');
        titleInput.type = 'text';
        titleInput.id = 'dmbImportTitleInput';
        titleInput.value = staged.preview.title || file.name.replace(/\.[^.]+$/, '');

        const foot = el('div', 'dmb-pop-foot');
        const cancelBtn = el('button', 'dmb-btn', '取消');
        cancelBtn.type = 'button';
        cancelBtn.onclick = () => { popover.hidden = true; };
        const confirmBtn = el('button', 'dmb-btn dmb-btn-accent', '确认导入为笔记');
        confirmBtn.type = 'button';
        confirmBtn.id = 'dmbConfirmImportBtn';
        confirmBtn.onclick = async () => {
          confirmBtn.disabled = true;
          try {
            const created = await staged.commit(titleInput.value.trim());
            popover.hidden = true;
            refreshSourceList(created.path);
            await openSource(created);
            if (typeof toast === 'function') toast('已导入思维导图：' + created.title);
          } catch (err) {
            if (typeof toast === 'function') toast(err?.message || '导入失败');
          } finally {
            confirmBtn.disabled = false;
          }
        };
        foot.append(cancelBtn, confirmBtn);
        popover.append(head, summary, titleInput, foot);
        popover.hidden = false;
        titleInput.focus();
      } catch (err) {
        if (typeof toast === 'function') toast(err?.message || '无法解析所选导图文件');
      }
    };

    // ── Esc 分层隔离（捕获阶段优先关闭浮层，阻断冒泡以防误关外层 dialog） ──
    const onEscapeGuard = event => {
      if (event.key !== 'Escape' || destroyed || !root.isConnected) return;
      const modals = [...document.querySelectorAll('dialog:modal')];
      const topModal = modals.length ? modals[modals.length - 1] : null;
      if (topModal && !topModal.contains(root)) return;
      if (!popover.hidden) {
        popover.hidden = true;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (root.contains(event.target) || session?.hasActiveModalOrEdit?.()) {
        event.stopPropagation();
      }
    };
    document.addEventListener('keydown', onEscapeGuard, true);

    // ── 实时监听 DoNote 暗黑主题与中英文切换 ──
    let lastAppearance = currentAppearanceMode();
    let lastLang = currentLanguage();
    const syncThemeAndLang = () => {
      if (!session || destroyed) return;
      const nextAppearance = currentAppearanceMode();
      const nextLang = currentLanguage();
      if (nextAppearance !== lastAppearance) {
        lastAppearance = nextAppearance;
        void session.setAppearanceMode(nextAppearance);
      }
      if (nextLang !== lastLang) {
        lastLang = nextLang;
        void session.setLanguage(nextLang);
      }
    };
    const observer = new MutationObserver(syncThemeAndLang);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'lang'] });

    const controller = {
      openSource,
      openRecord: async (recordId, fileId) => {
        refreshSourceList();
        const resolved = hostApi.resolveSourceForRecord(recordId, fileId) || sources[0] || null;
        await openSource(resolved);
      },
      openInlineMarkdown,
      reloadActiveSource,
      refreshSourceList,
      syncThemeAndLang,
      getCurrentSource: () => currentSource,
      getSession: () => session,
      destroy: () => {
        if (destroyed) return;
        destroyed = true;
        observer.disconnect();
        document.removeEventListener('keydown', onEscapeGuard, true);
        try { session?.destroy?.(); } catch {}
        try { hostCallbacks?.disposeImages?.(); } catch {}
        session = null;
        hostCallbacks = null;
        root.remove();
      }
    };

    if (mode === 'knowledge-tree') {
      refreshSourceList(options.initialSource?.path);
      const init = options.initialSource || sources[0] || null;
      void openSource(init);
    }

    return controller;
  }

  // ── 供 md-preview.js 单行接入的「思维导图」一键往返切换桥接 ──
  function attachToMdPreview(ctx) {
    const { panel, actions, body, edit, state, renderBody, save, info, sizeText, exitEdit, reader, onBlobSynced, onNavigateFile } = ctx || {};
    const hostApi = window.DoNoteMindBraidHost;
    if (!panel || !actions || !hostApi) return { cleanup() {} };

    const mapBtn = el('button', 'secondary', '思维导图');
    mapBtn.type = 'button';
    mapBtn.id = 'mdPreviewMindBraidBtn';
    mapBtn.setAttribute('aria-pressed', 'false');
    mapBtn.title = '在专业思维导图（MindBraid）与 Markdown 阅读器间无缝切换';
    const editBtn = actions.querySelector('button:nth-of-type(3)');
    if (editBtn && editBtn.nextSibling) actions.insertBefore(mapBtn, editBtn.nextSibling);
    else actions.append(mapBtn);

    const mapPane = el('div', 'md-mindbraid-pane');
    mapPane.hidden = true;
    panel.append(mapPane);

    let active = false;
    let ctrl = null;
    let boundSourcePath = '';

    const findOwningRecord = () => {
      if (!state?.file?.id) return null;
      try {
        return (typeof records !== 'undefined' ? records : []).find(
          r => (r.attachments || []).some(a => a.id === state.file.id)
        ) || null;
      } catch {
        return null;
      }
    };

    const enterMap = async () => {
      if (state.editing) {
        if (state.dirty) {
          if (!(await donoteConfirm('当前 Markdown 编辑区有未保存的修改，是否先保存再切换到思维导图？', { title: '保存修改', confirmText: '保存并切换' }))) return;
          await save();
          if (state.dirty) return;
        }
        exitEdit();
      }
      active = true;
      mapBtn.setAttribute('aria-pressed', 'true');
      mapBtn.textContent = '返回阅读';
      body.hidden = true;
      edit.hidden = true;
      mapPane.hidden = false;

      const owner = findOwningRecord();
      boundSourcePath = owner && state.file?.id ? hostApi.makeAttachmentPath(owner.id, state.file.id) : '';

      if (!ctrl) {
        ctrl = mount(mapPane, {
          mode: 'md-preview',
          rethrowErrors: true,
          onMarkdownMutated: (mutatedPath, text) => {
            // 严格校验路径归属，杜绝跨文档链接误覆写原 Markdown
            if (boundSourcePath && mutatedPath !== boundSourcePath) return;
            state.text = text;
            state.blob = new Blob([text], { type: 'text/markdown' });
            if (state.file) state.file.size = state.blob.size;
            onBlobSynced?.(state.blob);
            if (info && typeof sizeText === 'function') {
              info.textContent = sizeText(state.blob) + ' · 导图已同步';
            }
          },
          onOpenAnotherSource: async targetSource => {
            if (!targetSource?.fileId) return;
            const targetRec = (typeof records !== 'undefined' ? records : []).find(r => r.id === targetSource.recordId);
            const targetAtt = targetRec?.attachments?.find(a => a.id === targetSource.fileId);
            if (targetAtt && typeof onNavigateFile === 'function') {
              await onNavigateFile(targetAtt);
            }
          }
        });
      }
      try {
        if (owner && state.file?.id) {
          const src = hostApi.resolveSourceForRecord(owner.id, state.file.id);
          const ok = await ctrl.openSource(src);
          if (!ok) exitMap();
        } else {
          await ctrl.openInlineMarkdown({
            path: 'mem:' + (state.file?.name || 'preview.md'),
            title: state.file?.name || 'Markdown.md',
            markdown: state.text || '',
            editable: false
          });
        }
      } catch {
        exitMap();
      }
    };

    const exitMap = () => {
      if (!active) return;
      active = false;
      mapBtn.setAttribute('aria-pressed', 'false');
      mapBtn.textContent = '思维导图';
      mapPane.hidden = true;
      renderBody();
    };

    mapBtn.onclick = () => {
      if (!active) void enterMap();
      else exitMap();
    };

    // 若用户在导图态点击编辑按钮，先平滑退出导图态
    actions.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn || btn === mapBtn || !active) return;
      if (btn.textContent === '编辑' || btn.textContent === '完成编辑') {
        active = false;
        mapBtn.setAttribute('aria-pressed', 'false');
        mapBtn.textContent = '思维导图';
        mapPane.hidden = true;
      }
    }, true);

    // 防止 MindBraid 内部按 Esc 时被 #reader 的 native cancel 意外关闭
    const onReaderCancel = ev => {
      if (active) {
        ev.preventDefault();
      }
    };
    reader?.addEventListener('cancel', onReaderCancel);

    return {
      cleanup() {
        reader?.removeEventListener('cancel', onReaderCancel);
        try { ctrl?.destroy?.(); } catch {}
        ctrl = null;
        mapPane.remove();
        mapBtn.remove();
      }
    };
  }

  window.DoNoteMindBraidUI = { mount, attachToMdPreview };
})();
