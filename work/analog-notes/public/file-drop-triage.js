/**
 * [INPUT]: 监听窗口外部文件拖拽事件或分拣导入按钮触发，读取当前工作台栏目、文件夹与研究方向配置。
 * [OUTPUT]: 提供篮板式全局拖拽投递浮层 #globalDropOverlay、投递归档分拣台 #dropTriageDialog 与 window.openDropTriageWithFiles。
 * [POS]: 文件入库前站，串联原件归档、Markdown/DOCX 正文解析、即时新建文件夹、标签打标与后台任务进度汇报。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const SUPPORTED_EXT = /\.(pdf|pptx|ppt|docx|md|markdown|mp4|webm|mov|m4v|ogv|mp3|png|jpe?g|webp|gif|bmp)$/i;
  const IGNORED_DROP_DIRS = /^(\.git|\.svn|\.hg|\.venv|venv|env|node_modules|__pycache__|\.pytest_cache|\.mypy_cache|\.idea|\.vscode|dist|build|\.next|target|bin|obj)$/i;
  const IS_MD_FILE = f => /\.(md|markdown)$/i.test(f?.name || '');
  const IS_IMG_FILE = f => /\.(png|jpe?g|webp|gif|bmp)$/i.test(f?.name || '') || /^image\//i.test(f?.type || '');
  let overlay = null;
  let dialog = null;
  let dragDepth = 0;
  let stagedItems = [];
  let companionPool = [];
  let selectedTopics = new Set();
  let importing = false;

  function formatBadgeFor(file) {
    const ext = (String(file.name || '').split('.').pop() || '').toUpperCase();
    if (['PDF', 'PPTX', 'PPT', 'DOCX', 'MP4', 'MP3'].includes(ext)) return ext;
    if (ext === 'MD' || ext === 'MARKDOWN') return 'MD';
    if (/^(PNG|JPE?G|WEBP|GIF|BMP)$/.test(ext) || /^image\//i.test(file.type || '')) return 'IMG';
    if (/^(WEBM|MOV|M4V|OGV)$/.test(ext) || /^video\//i.test(file.type || '')) return 'VIDEO';
    return ext.slice(0, 5) || 'FILE';
  }

  function baseTitleFromFileName(name) {
    return String(name || '').replace(/\.[^.]+$/, '').trim().slice(0, 240) || '未命名资料';
  }

  function cleanAcademicTitle(raw) {
    let text = String(raw || '').trim();
    text = text.replace(/^(?:\[\d{4}[a-z]?\]|\(\d{4}\))\s*/i, '');
    text = text.replace(/\s*\(\d+\)$/, '');
    text = text.replace(/(?:[_-](?:final|v\d+|rev\d+|copy|副本))+$/i, '');
    text = text.replace(/_+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return text.slice(0, 240) || raw;
  }

  function libraryTotalCount() {
    if (typeof records === 'undefined' || !Array.isArray(records)) return 0;
    return records.filter(n => !n.flashcardKind && (n.type === 'resource' || n.type === 'paper')).length;
  }

  function hasExternalFiles(event) {
    if (typeof categoryDragTarget !== 'undefined' && categoryDragTarget) return false;
    if (event.target?.closest?.('#widgetEditTop, #widgetEditSide, #desktopSettings')) return false;
    if ($('editor')?.open && event.target?.closest?.('#editor')) return false;
    const types = Array.from(event.dataTransfer?.types || []);
    return types.includes('Files');
  }

  function ensureDropUi() {
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'globalDropOverlay';
      overlay.className = 'global-drop-overlay';
      overlay.hidden = true;
      overlay.innerHTML =
        '<div class="drop-backboard-card" id="dropBackboardCard">' +
          '<div class="drop-backboard-top">' +
            '<span class="drop-eyebrow">DROP &amp; TRIAGE · 快速投递</span>' +
            '<span class="drop-score-pill" id="dropScorePill">已收录 0 份资料</span>' +
          '</div>' +
          '<div class="drop-hoop-stage" aria-hidden="true">' +
            '<svg class="drop-hoop-svg" viewBox="0 0 180 128" fill="none">' +
              '<rect x="46" y="14" width="88" height="58" rx="10" stroke="currentColor" stroke-width="2" stroke-dasharray="5 5" opacity="0.55"/>' +
              '<rect x="68" y="32" width="44" height="30" rx="4" stroke="currentColor" stroke-width="2.2"/>' +
              '<ellipse cx="90" cy="66" rx="28" ry="7" stroke="var(--drop-rim, #d96b43)" stroke-width="3.2"/>' +
              '<path d="M65 68 L72 104 M77 72 L81 106 M90 73 L90 107 M103 72 L99 106 M115 68 L108 104" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.45"/>' +
              '<path d="M68 82 Q90 90 112 82 M71 95 Q90 102 109 95" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity="0.35"/>' +
            '</svg>' +
            '<span class="drop-score-pop" id="dropScorePop" hidden>+1</span>' +
          '</div>' +
          '<h2>松手投递文件，进入归档分拣台</h2>' +
          '<p>支持 PDF、PPTX、DOCX、Markdown、课程视频、音频与图片 · 可一键改名、选目录、建新文件夹并打标</p>' +
        '</div>';
      document.body.append(overlay);
    }

    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'dropTriageDialog';
      dialog.className = 'drop-triage-dialog';
      dialog.setAttribute('aria-labelledby', 'dropTriageTitle');
      dialog.innerHTML =
        '<form id="dropTriageForm">' +
          '<div class="modalhead">' +
            '<div>' +
              '<h2 id="dropTriageTitle">投递归档分拣台</h2>' +
              '<p class="tiny" id="dropTriageSub">入库前集中确认标题、目标栏目、归档文件夹与研究标签</p>' +
            '</div>' +
            '<div class="drop-head-right">' +
              '<span class="drop-score-pill" id="dropTriageScore">待归档 0 份</span>' +
              '<button type="button" class="icon-button" id="dropTriageClose" aria-label="关闭">✕</button>' +
            '</div>' +
          '</div>' +
          '<div class="modalbody drop-triage-body">' +
            '<section class="drop-files-pane" aria-label="待入库文件清单">' +
              '<div class="drop-pane-bar">' +
                '<strong>待入库文件</strong>' +
                '<div class="drop-pane-actions">' +
                  '<button type="button" class="secondary settings-mini-btn" id="dropCleanTitlesBtn" title="去除下划线、括号年份与冗余后缀">智能清理标题</button>' +
                  '<button type="button" class="secondary settings-mini-btn" id="dropAddMoreBtn">+ 继续添加</button>' +
                  '<input type="file" id="dropAddMoreInput" multiple hidden>' +
                '</div>' +
              '</div>' +
              '<div class="drop-file-list" id="dropTriageList"></div>' +
            '</section>' +
            '<section class="drop-org-pane" aria-label="归档与分类设置">' +
              '<div class="field-row">' +
                '<div class="field"><label for="dropTargetType">归入栏目</label><select id="dropTargetType"></select></div>' +
                '<div class="field"><label for="dropTargetStatus">初始状态</label><select id="dropTargetStatus"></select></div>' +
              '</div>' +
              '<label class="drop-inline-check" id="dropMergeRow" hidden>' +
                '<input type="checkbox" id="dropMergeSingle"> 将以上文件合并为同一条记录的多个附件' +
              '</label>' +
              '<label class="drop-inline-check" id="dropPreserveFoldersRow" hidden>' +
                '<input type="checkbox" id="dropPreserveFolders" checked> 按本地子目录自动创建归档文件夹' +
              '</label>' +
              '<div class="field-row">' +
                '<div class="field"><label for="dropTargetFolder">归档文件夹</label><select id="dropTargetFolder"></select></div>' +
                '<div class="field"><label for="dropNewFolder">新建子目录（可选）</label><input id="dropNewFolder" maxlength="120" placeholder="如：2026 春季文献 / 精读"></div>' +
              '</div>' +
              '<div class="field">' +
                '<label>点击套用研究方向标签</label>' +
                '<div class="drop-topic-pills" id="dropTopicPills"></div>' +
                '<input id="dropCustomTags" maxlength="180" placeholder="补充自定义标签，用逗号分隔（可选）">' +
              '</div>' +
              '<label class="drop-inline-check">' +
                '<input type="checkbox" id="dropAutoOpen"> 归档完成后立即打开第一份文件阅读' +
              '</label>' +
              '<div class="drop-upload-card" id="dropUploadCard" hidden role="status" aria-live="polite">' +
                '<div class="drop-upload-row"><strong id="dropUploadLabel">正在归档…</strong><span id="dropUploadPercent">0%</span></div>' +
                '<div class="drop-upload-track"><span id="dropUploadFill" style="width:0%"></span></div>' +
              '</div>' +
              '<p class="form-message" id="dropTriageError" role="alert"></p>' +
            '</section>' +
          '</div>' +
          '<div class="modalfoot">' +
            '<span class="tiny">原件完整保存在本机资料库，PDF 入库后自动识别标题与 DOI 元数据</span>' +
            '<div class="right">' +
              '<button type="button" class="secondary" id="dropTriageCancel">取消</button>' +
              '<button type="submit" class="primary" id="dropTriageSubmit">确认归档入库</button>' +
            '</div>' +
          '</div>' +
        '</form>';
      document.body.append(dialog);

      dialog.querySelector('#dropTriageClose').onclick = () => {
        if (importing) toast('已转入后台继续导入，可在任务中心查看进度');
        dialog.close();
      };
      dialog.querySelector('#dropTriageCancel').onclick = () => {
        if (importing) toast('已转入后台继续导入，可在任务中心查看进度');
        dialog.close();
      };
      dialog.querySelector('#dropCleanTitlesBtn').onclick = () => {
        stagedItems.forEach(item => { item.title = cleanAcademicTitle(item.title); });
        renderFileRows();
      };
      dialog.querySelector('#dropAddMoreBtn').onclick = () => dialog.querySelector('#dropAddMoreInput').click();
      dialog.querySelector('#dropAddMoreInput').onchange = e => {
        const extra = [...(e.target.files || [])];
        e.target.value = '';
        if (extra.length) appendFilesToStage(extra);
      };
      dialog.querySelector('#dropTargetType').onchange = () => syncTypeDependentSelectors();
      dialog.querySelector('#dropTriageForm').onsubmit = e => {
        e.preventDefault();
        void executeTriageImport();
      };
    }

    const folderBtn = document.getElementById('importResourceFolder');
    if (folderBtn && !document.getElementById('openDropTriageBtn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'openDropTriageBtn';
      btn.className = folderBtn.classList.contains('library-toolbar-action') ? 'library-toolbar-action' : 'secondary';
      btn.textContent = '分拣导入';
      btn.title = '打开投递归档分拣台，支持拖拽文件、批量清洗标题、新建文件夹与打标签';
      btn.onclick = () => openDropTriageWithFiles([]);
      folderBtn.after(btn);
    }
  }

  function syncTypeDependentSelectors() {
    const typeSelect = dialog.querySelector('#dropTargetType');
    const statusSelect = dialog.querySelector('#dropTargetStatus');
    const folderSelect = dialog.querySelector('#dropTargetFolder');
    const chosenType = typeSelect.value || 'resource';
    const statuses = statusOptions[chosenType] || ['待读', '在读', '已读'];
    statusSelect.replaceChildren(...statuses.map(s => new Option(s, s)));

    const scope = folderScope(chosenType);
    folderSelect.innerHTML = '<option value="">未归档（根目录）</option>' + recordFolderOptions(scope);
    const activeFilter = activeFolderFilter(scope);
    if (activeFilter && activeFilter !== FOLDER_ROOT && activeFilter !== FOLDER_ALL && scopedFolderId(chosenType, activeFilter)) {
      folderSelect.value = activeFilter;
    }
  }

  function renderTopicPills() {
    const wrap = dialog.querySelector('#dropTopicPills');
    const topics = activeProfile()?.topics || [];
    wrap.replaceChildren();
    for (const tag of topics.slice(0, 48)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drop-topic-pill' + (selectedTopics.has(tag) ? ' is-selected' : '');
      btn.dataset.dropTopic = tag;
      btn.setAttribute('aria-pressed', String(selectedTopics.has(tag)));
      btn.textContent = tag;
      btn.onclick = () => {
        if (selectedTopics.has(tag)) selectedTopics.delete(tag);
        else selectedTopics.add(tag);
        btn.classList.toggle('is-selected', selectedTopics.has(tag));
        btn.setAttribute('aria-pressed', String(selectedTopics.has(tag)));
      };
      wrap.append(btn);
    }
  }

  function renderFileRows() {
    const list = dialog.querySelector('#dropTriageList');
    const score = dialog.querySelector('#dropTriageScore');
    const mergeRow = dialog.querySelector('#dropMergeRow');
    const preserveRow = dialog.querySelector('#dropPreserveFoldersRow');
    const submitBtn = dialog.querySelector('#dropTriageSubmit');
    const hasMd = stagedItems.some(it => IS_MD_FILE(it.file));
    const companionCount = hasMd ? companionPool.length : 0;
    score.textContent = '待归档 ' + stagedItems.length + ' 份' + (companionCount ? ' · 含 ' + companionCount + ' 张配图自动内嵌' : '');
    mergeRow.hidden = stagedItems.length <= 1;
    if (preserveRow) {
      const hasSubdirs = stagedItems.some(it => getFileRelPath(it.file).includes('/'));
      preserveRow.hidden = !hasSubdirs;
    }
    submitBtn.disabled = importing || stagedItems.length === 0;
    submitBtn.textContent = stagedItems.length > 1
      ? '归档全部 ' + stagedItems.length + ' 份文件'
      : '确认归档入库';

    list.replaceChildren();
    if (!stagedItems.length) {
      const empty = document.createElement('div');
      empty.className = 'drop-empty-hint';
      empty.innerHTML = '<strong>直接将桌面或资源管理器中的文件拖入此处</strong><span>或点击右上角「+ 继续添加」选取 PDF、PPTX、DOCX、视频或图片</span>';
      list.append(empty);
      return;
    }

    stagedItems.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'drop-file-row';
      const badge = document.createElement('span');
      badge.className = 'drop-file-ext';
      badge.dataset.ext = item.badge;
      badge.textContent = item.badge;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'drop-file-title';
      input.maxLength = 240;
      input.value = item.title;
      input.setAttribute('aria-label', '文件标题 ' + (index + 1));
      input.oninput = () => { item.title = input.value; };

      const size = document.createElement('small');
      size.className = 'drop-file-size';
      size.textContent = sizeLabel(item.file.size);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'icon-button drop-file-remove';
      removeBtn.setAttribute('aria-label', '移除 ' + item.file.name);
      removeBtn.textContent = '✕';
      removeBtn.onclick = () => {
        if (importing) return;
        stagedItems.splice(index, 1);
        renderFileRows();
      };
      row.append(badge, input, size, removeBtn);
      list.append(row);
    });
  }

  function appendFilesToStage(rawFiles) {
    const errEl = dialog.querySelector('#dropTriageError');
    errEl.textContent = '';
    const rejected = [];
    const incomingSupported = [];
    for (const file of rawFiles) {
      if (!file || (!SUPPORTED_EXT.test(file.name || '') && !/^(application\/pdf|image\/|video\/|audio\/)/i.test(file.type || ''))) {
        rejected.push(file?.name || '未知文件');
        continue;
      }
      if (file.size > MAX_FILE) {
        rejected.push(file.name + '（超过 2 GB）');
        continue;
      }
      incomingSupported.push(file);
    }
    const willHaveMd = stagedItems.some(it => IS_MD_FILE(it.file)) || incomingSupported.some(IS_MD_FILE);
    if (willHaveMd) {
      // 将之前已暂存的散图也折叠进配图池，避免随 .md 整包拖入时产生大量孤立图片卡片
      const keep = [];
      for (const it of stagedItems) {
        if (IS_IMG_FILE(it.file)) companionPool.push(it.file);
        else keep.push(it);
      }
      stagedItems = keep;
    }
    for (const file of incomingSupported) {
      if (willHaveMd && IS_IMG_FILE(file)) {
        companionPool.push(file);
        continue;
      }
      stagedItems.push({
        id: crypto.randomUUID(),
        file,
        badge: formatBadgeFor(file),
        title: baseTitleFromFileName(file.name)
      });
    }
    if (rejected.length) {
      errEl.textContent = '已跳过不支持或超限文件：' + rejected.slice(0, 3).join('、') + (rejected.length > 3 ? ' 等' : '');
    }
    renderFileRows();
  }

  function openDropTriageWithFiles(files, options = {}) {
    if (typeof ensureReady === 'function' && !ensureReady()) return;
    ensureDropUi();
    importing = false;
    stagedItems = [];
    companionPool = [];
    selectedTopics = new Set(typeof topic === 'string' && topic ? [topic] : []);

    const cats = categoryList();
    const typeSelect = dialog.querySelector('#dropTargetType');
    typeSelect.replaceChildren(
      new Option((names.resource || '文献与媒体库') + '（原始资料 · 推荐）', 'resource'),
      ...cats.map(c => new Option(recordTypeName(c.id), c.id))
    );
    const defaultType = options.defaultType || (activeCategory(view) && view !== 'plan' ? view : 'resource');
    typeSelect.value = [...typeSelect.options].some(o => o.value === defaultType) ? defaultType : 'resource';
    syncTypeDependentSelectors();
    renderTopicPills();

    dialog.querySelector('#dropNewFolder').value = '';
    dialog.querySelector('#dropCustomTags').value = '';
    dialog.querySelector('#dropMergeSingle').checked = false;
    dialog.querySelector('#dropUploadCard').hidden = true;
    dialog.querySelector('#dropUploadCard').classList.remove('is-complete');
    dialog.querySelector('#dropTriageError').textContent = '';

    const list = Array.from(files || []);
    if (list.length) appendFilesToStage(list);
    else renderFileRows();
    dialog.querySelector('#dropAutoOpen').checked = stagedItems.length === 1;

    if (!dialog.open) dialog.showModal();
  }

  async function executeTriageImport() {
    if (importing || !stagedItems.length || !ensureReady()) return;
    importing = true;
    const errEl = dialog.querySelector('#dropTriageError');
    const submitBtn = dialog.querySelector('#dropTriageSubmit');
    const card = dialog.querySelector('#dropUploadCard');
    const cardLabel = dialog.querySelector('#dropUploadLabel');
    const cardPct = dialog.querySelector('#dropUploadPercent');
    const cardFill = dialog.querySelector('#dropUploadFill');
    errEl.textContent = '';
    submitBtn.disabled = true;
    card.hidden = false;
    card.classList.remove('is-complete');

    const targetType = dialog.querySelector('#dropTargetType').value || 'resource';
    const targetStatus = dialog.querySelector('#dropTargetStatus').value || (statusOptions[targetType]?.[0] || '待读');
    const baseFolderId = dialog.querySelector('#dropTargetFolder').value || '';
    const newFolderRaw = dialog.querySelector('#dropNewFolder').value.trim();
    const mergeSingle = stagedItems.length > 1 && dialog.querySelector('#dropMergeSingle').checked;
    const autoOpen = dialog.querySelector('#dropAutoOpen').checked;
    const extraTags = dialog.querySelector('#dropCustomTags').value
      .split(/[,，]/)
      .map(s => s.trim())
      .filter(Boolean);
    const allTags = [...new Set([...selectedTopics, ...extraTags])].slice(0, 30);

    const total = stagedItems.length;
    const setProgress = (done, label, complete = false) => {
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 100;
      cardLabel.textContent = label;
      cardPct.textContent = complete ? '✓ 已完成' : pct + '%';
      cardFill.style.width = pct + '%';
      card.classList.toggle('is-complete', complete);
      window.DoNoteTasks?.upsert?.('drop-triage-import', {
        kind: 'import',
        title: '拖拽分拣入库',
        detail: label,
        percent: pct,
        state: complete ? 'done' : 'running'
      });
    };

    try {
      setProgress(0, '正在预读文档并计算指纹…');
      const preReadMd = new Map();
      for (let i = 0; i < stagedItems.length; i++) {
        const item = stagedItems[i];
        if (!IS_MD_FILE(item.file) || item.file.size > 600000) continue;
        const rawText = await item.file.text();
        const contentHash = await computeMdContentHash(rawText);
        preReadMd.set(item, { rawText, contentHash, relPath: getFileRelPath(item.file) });
        if (i % 8 === 7) await new Promise(r => requestAnimationFrame(r));
      }
      setProgress(0, '正在准备归档目录与校验文件…');
      const profileId = appState.activeId;
      const next = structuredClone(appState);
      const p = next.profiles.find(item => item.id === profileId);
      const scope = folderScope(targetType);
      let resolvedFolderId = scopedFolderId(targetType, baseFolderId, p) || '';
      if (newFolderRaw) {
        const parts = newFolderRaw.split(/[\/\\›>]+/).map(s => s.trim()).filter(Boolean);
        if (parts.length) {
          resolvedFolderId = folderFromImportPath(p, scope, parts, resolvedFolderId) || resolvedFolderId;
          if (!validRecordFolders(p.folders)) throw new Error('文件夹层级或数量超出上限，请精简目录路径。');
        }
      }

      const writes = [];
      const createdNotes = [];
      const touchedNotes = [];
      const allRawFiles = [...stagedItems.map(entry => entry.file), ...companionPool];
      const preserveFolders = Boolean(dialog.querySelector('#dropPreserveFolders')?.checked && !dialog.querySelector('#dropPreserveFoldersRow')?.hidden);
      const mdStats = { missingImages: 0, unresolvedMdLinks: 0 };
      let reusedCount = 0;
      let updatedCount = 0;
      let backfilledLinks = 0;
      const now = new Date().toISOString();

      if (mergeSingle) {
        const attachments = [];
        let mergedHtml = '';
        for (let i = 0; i < stagedItems.length; i++) {
          const { file } = stagedItems[i];
          setProgress(i, '正在封装附件 ' + (i + 1) + ' / ' + total + ' · ' + file.name);
          const att = attachmentFromFile(file);
          attachments.push(att);
          writes.push({ key: fileKey(p.id, att.id), blob: file });
          if (!mergedHtml && IS_MD_FILE(file) && file.size <= 600000) {
            mergedHtml = await parseMarkdown(file, allRawFiles, attachments, writes, p.id, mdStats);
          } else if (!mergedHtml && fileIsDocx(att) && !requiresExternalReader(att)) {
            mergedHtml = await readDocxHtml(file).catch(() => '');
          }
        }
        const mergedDocHost = attachments.find(a => /\.(md|markdown|pptx?)$/i.test(a.name || ''));
        if (mergedDocHost) {
          for (const a of attachments) {
            if (a.id !== mergedDocHost.id && (/^image\//i.test(a.mime || '') || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(a.name || ''))) {
              a.inlineImage = true;
              if (!a.companionOf) a.companionOf = mergedDocHost.id;
            }
          }
        }
        const firstTitle = (stagedItems[0].title || '').trim() || baseTitleFromFileName(stagedItems[0].file.name);
        const note = normalizeRichNote({
          id: crypto.randomUUID(),
          type: targetType,
          title: firstTitle.slice(0, 240),
          date: today(),
          body: '',
          bodyHtml: mergedHtml,
          author: '',
          reference: '',
          url: '',
          status: targetStatus,
          tags: allTags,
          journalKind: 'daily',
          pinned: false,
          attachments,
          createdAt: now,
          updatedAt: now
        });
        if (targetType === 'plan') {
          note.planStart = today();
          note.planEnd = planEndFor(note.planStart, 'week');
        }
        if (resolvedFolderId) note.folderId = resolvedFolderId;
        window.DoNoteSync?.stampRecordMutation?.(note, null);
        if (!validate(note)) throw new Error('合并后的记录字段超出限制，请拆分后导入。');
        addNewTopicTags(p, allTags);
        p.records.push(note);
        createdNotes.push(note);
        touchedNotes.push(note);
      } else {
        // Pass 1: 预扫描 .md 文件，查重并分配最终 noteId，建立跨文档链接索引
        const mdPlans = new Map();
        const batchEntries = [];
        for (const item of stagedItems) {
          const pre = preReadMd.get(item);
          if (!pre) continue;
          const { file } = item;
          const { rawText, contentHash, relPath } = pre;
          const existing = findExistingMdRecord(p.records, relPath, file.name, contentHash);
          const action = existing ? (existing.record.importMeta?.contentHash === contentHash ? 'reuse' : 'update') : 'create';
          const noteId = existing ? existing.record.id : crypto.randomUUID();
          mdPlans.set(item, { rawText, contentHash, relPath, existing: existing?.record || null, action, noteId });
          batchEntries.push({ relPath, fileName: file.name, noteId });
        }
        const resolver = batchEntries.length ? buildMdLinkResolver(p.records, batchEntries) : null;

        // Pass 2: 解析文档、配图、互链并按需建子文件夹
        for (let i = 0; i < stagedItems.length; i++) {
          const item = stagedItems[i];
          const { file } = item;
          setProgress(i, '正在归档 ' + (i + 1) + ' / ' + total + ' · ' + file.name);
          let itemFolderId = resolvedFolderId;
          if (preserveFolders) {
            const rel = getFileRelPath(file);
            const dirParts = rel.includes('/') ? rel.split('/').slice(0, -1).filter(Boolean) : [];
            if (dirParts.length) {
              itemFolderId = folderFromImportPath(p, scope, dirParts, resolvedFolderId) || resolvedFolderId;
              if (!validRecordFolders(p.folders)) throw new Error('文件夹层级或数量超出上限，请关闭「按子目录创建文件夹」后重试。');
            }
          }
          const plan = mdPlans.get(item);
          if (plan) {
            if (plan.action === 'reuse' && plan.existing) {
              if (plan.relPath && (!plan.existing.importMeta?.relPath || plan.relPath.length > plan.existing.importMeta.relPath.length)) {
                plan.existing.importMeta = { relPath: plan.relPath, fileName: file.name, contentHash: plan.contentHash };
              }
              reusedCount++;
              touchedNotes.push(plan.existing);
              continue;
            }
            const att = attachmentFromFile(file);
            const attachments = [att];
            writes.push({ key: fileKey(p.id, att.id), blob: file });
            const perStats = { missingImages: 0, unresolvedMdLinks: 0, linkedNoteIds: new Set() };
            const html = await parseMarkdown(file, allRawFiles, attachments, writes, p.id, perStats, {
              rawText: plan.rawText,
              relPath: plan.relPath,
              selfNoteId: plan.noteId,
              resolver
            });
            mdStats.missingImages += perStats.missingImages;
            mdStats.unresolvedMdLinks += perStats.unresolvedMdLinks;
            const importMeta = { relPath: plan.relPath, fileName: file.name, contentHash: plan.contentHash };
            if (plan.action === 'update' && plan.existing) {
              const updated = normalizeRichNote({ ...plan.existing, bodyHtml: html, attachments, importMeta, updatedAt: now });
              if (attachments.length > MAX_ATTACHMENTS || !validate(updated)) throw new Error('文件「' + file.name + '」字段不合法。');
              Object.assign(plan.existing, updated);
              linkBidirectionalResearch(p.records, plan.existing.id, [...perStats.linkedNoteIds]);
              updatedCount++;
              touchedNotes.push(plan.existing);
            } else {
              const cleanTitle = (item.title || '').trim().slice(0, 240) || baseTitleFromFileName(file.name);
              const note = normalizeRichNote({
                id: plan.noteId,
                type: targetType,
                title: cleanTitle,
                date: today(),
                body: '',
                bodyHtml: html,
                author: '',
                reference: '',
                url: '',
                status: targetStatus,
                tags: allTags,
                journalKind: 'daily',
                pinned: false,
                attachments,
                importMeta,
                createdAt: now,
                updatedAt: now
              });
              if (targetType === 'plan') {
                note.planStart = today();
                note.planEnd = planEndFor(note.planStart, 'week');
              }
              if (itemFolderId) note.folderId = itemFolderId;
              window.DoNoteSync?.stampRecordMutation?.(note, null);
              if (attachments.length > MAX_ATTACHMENTS || !validate(note)) throw new Error('文件「' + file.name + '」字段不合法。');
              p.records.push(note);
              linkBidirectionalResearch(p.records, note.id, [...perStats.linkedNoteIds]);
              createdNotes.push(note);
              touchedNotes.push(note);
            }
            continue;
          }
          const att = attachmentFromFile(file);
          const attachments = [att];
          writes.push({ key: fileKey(p.id, att.id), blob: file });
          let html = '';
          if (targetType !== 'resource' && fileIsDocx(att) && !requiresExternalReader(att)) {
            html = await readDocxHtml(file).catch(() => '');
          }
          const cleanTitle = (item.title || '').trim().slice(0, 240) || baseTitleFromFileName(file.name);
          const note = normalizeRichNote({
            id: crypto.randomUUID(),
            type: targetType,
            title: cleanTitle,
            date: today(),
            body: '',
            bodyHtml: html,
            author: '',
            reference: '',
            url: '',
            status: targetStatus,
            tags: allTags,
            journalKind: 'daily',
            pinned: false,
            attachments,
            createdAt: now,
            updatedAt: now
          });
          if (targetType === 'plan') {
            note.planStart = today();
            note.planEnd = planEndFor(note.planStart, 'week');
          }
          if (itemFolderId) note.folderId = itemFolderId;
          window.DoNoteSync?.stampRecordMutation?.(note, null);
          if (!validate(note)) throw new Error('文件「' + file.name + '」字段不合法。');
          p.records.push(note);
          createdNotes.push(note);
          touchedNotes.push(note);
        }
        if (resolver) backfilledLinks = backfillPendingMdLinks(p.records, resolver);
        addNewTopicTags(p, allTags);
      }

      await commitState(next, writes);
      const resourceNotes = createdNotes.filter(n => n.type === 'resource');
      if (resourceNotes.length && typeof queueLiteratureRecognition === 'function') {
        queueLiteratureRecognition(resourceNotes, p.id);
      }
      const parts = [];
      if (createdNotes.length) parts.push('新增 ' + createdNotes.length + ' 份');
      if (updatedCount) parts.push('更新 ' + updatedCount + ' 份');
      if (reusedCount) parts.push('复用关联 ' + reusedCount + ' 份已有文档');
      if (backfilledLinks) parts.push('自动补齐 ' + backfilledLinks + ' 处互链');
      const doneSummary = parts.length ? parts.join('，') : '已归档 ' + touchedNotes.length + ' 条记录';
      setProgress(total, '✓ ' + doneSummary, true);
      if (view !== targetType && targetType === 'resource') {
        if (resolvedFolderId) revealFolderLocation('resource', resolvedFolderId);
        else render();
      } else {
        render();
      }
      let toastMsg = '归档完成：' + doneSummary;
      if (mdStats.missingImages > 0 || mdStats.unresolvedMdLinks > 0) {
        const hints = [];
        if (mdStats.unresolvedMdLinks > 0) hints.push(mdStats.unresolvedMdLinks + ' 处未导入子文档');
        if (mdStats.missingImages > 0) hints.push(mdStats.missingImages + ' 张未附带配图');
        toastMsg += '；另有 ' + hints.join('、') + '，拖入所在文件夹即可自动补齐';
      }
      toast(toastMsg);

      const firstNote = touchedNotes[0] || createdNotes[0];
      const firstAtt = firstNote?.attachments?.[0];
      setTimeout(() => {
        importing = false;
        if (dialog.open) dialog.close();
        if (autoOpen && firstNote) {
          if (firstNote.type === 'resource' && !IS_MD_FILE(firstAtt)) void openResource(firstNote.id);
          else if (firstNote.bodyHtml) showDetail(firstNote.id);
          else if (firstAtt) void openAttachment(firstAtt);
          else showDetail(firstNote.id);
        }
      }, 420);
    } catch (error) {
      importing = false;
      submitBtn.disabled = false;
      errEl.textContent = error.message || '归档失败，请重试。';
      window.DoNoteTasks?.upsert?.('drop-triage-import', {
        kind: 'import',
        title: '拖拽分拣入库',
        detail: error.message || '归档失败',
        percent: null,
        state: 'error'
      });
    }
  }

  function hideOverlay() {
    dragDepth = 0;
    if (!overlay) return;
    overlay.hidden = true;
    overlay.classList.remove('is-aiming');
  }

  function bindGlobalDragEvents() {
    ensureDropUi();
    window.addEventListener('dragenter', event => {
      if (document.getElementById('researchStudioDialog')?.open) return;
      if (!hasExternalFiles(event)) return;
      event.preventDefault();
      dragDepth++;
      const pill = document.getElementById('dropScorePill');
      if (pill) pill.textContent = '已收录 ' + libraryTotalCount() + ' 份资料';
      overlay.hidden = false;
    });

    window.addEventListener('dragover', event => {
      if (document.getElementById('researchStudioDialog')?.open) return;
      if (!hasExternalFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      if (overlay.hidden) overlay.hidden = false;
      const card = document.getElementById('dropBackboardCard');
      const rect = card?.getBoundingClientRect();
      const inside = rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      overlay.classList.toggle('is-aiming', !!inside);
    });

    window.addEventListener('dragleave', event => {
      if (overlay.hidden) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 || (!event.relatedTarget && event.clientX <= 0 && event.clientY <= 0)) {
        hideOverlay();
      }
    });

    window.addEventListener('blur', hideOverlay);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && overlay && !overlay.hidden) hideOverlay();
    });

    async function readDroppedEntries(entries, rawFiles) {
      if (!entries.some(e => e.isDirectory)) return rawFiles;
      const collected = [];
      async function walk(entry, prefix) {
        if (collected.length >= 2000) return;
        if (entry.isFile) {
          if (!SUPPORTED_EXT.test(entry.name || '')) return;
          const file = await new Promise((res, rej) => entry.file(res, rej)).catch(() => null);
          if (file) {
            try { Object.defineProperty(file, '_dropRelativePath', { value: prefix + file.name, configurable: true }); } catch {}
            collected.push(file);
          }
        } else if (entry.isDirectory && !IGNORED_DROP_DIRS.test(entry.name || '')) {
          const reader = entry.createReader();
          let batch = [];
          do {
            batch = await new Promise(res => reader.readEntries(res, () => res([])));
            for (const child of batch) await walk(child, prefix + entry.name + '/');
          } while (batch.length > 0 && collected.length < 2000);
        }
      }
      for (const entry of entries) await walk(entry, '');
      return collected;
    }

    window.addEventListener('drop', async event => {
      if (document.getElementById('researchStudioDialog')?.open || !hasExternalFiles(event)) return;
      event.preventDefault();
      // 同步抽取 entries 与 files，防止 await 之后 WebView2 清空 DataTransfer
      const rawFiles = Array.from(event.dataTransfer?.files || []);
      const rawEntries = Array.from(event.dataTransfer?.items || []).map(it => typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null).filter(Boolean);
      const hasDir = rawEntries.some(e => e.isDirectory);
      try {
        if (await window.DoNoteThemePacks?.tryHandleDrop?.({ files: rawFiles, entries: rawEntries }, false)) { hideOverlay(); return; }
        const files = await readDroppedEntries(rawEntries, rawFiles);
        if (!files.length) {
          hideOverlay();
          if (hasDir && typeof toast === 'function') toast('该文件夹中未找到可导入的文件（支持 PDF、PPTX、DOCX、Markdown、音视频与图片）。');
          return;
        }
        if (dialog?.open && !importing) { hideOverlay(); appendFilesToStage(files); return; }
        const pop = document.getElementById('dropScorePop');
        if (pop && overlay && !overlay.hidden) {
          pop.textContent = '+' + files.length; pop.hidden = false; pop.classList.add('is-popping');
          setTimeout(() => { pop.hidden = true; pop.classList.remove('is-popping'); hideOverlay(); openDropTriageWithFiles(files); }, 220);
        } else { hideOverlay(); openDropTriageWithFiles(files); }
      } catch (err) {
        hideOverlay();
        if (typeof toast === 'function') toast(err?.message || '读取拖入文件夹失败，请重试。');
      }
    });
  }

  window.openDropTriageWithFiles = openDropTriageWithFiles;
  window.cleanAcademicTitle = cleanAcademicTitle;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindGlobalDragEvents, { once: true });
  } else {
    bindGlobalDragEvents();
  }
})();
