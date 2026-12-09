/**
 * [INPUT]: 依赖 window.DoNoteKnowledgeData、window.DoNoteKnowledgeInspector、window.DoNoteKnowledgeExtras、activeProfile、records、put、commitState、readBlob、showDetail、openResource。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgeTree（open、close、refresh），提供默认全屏双视图画布、空白取消选中、节点拖拽与拖线关联、右键新建可索引文本框/图片夹/分组框、自定义快捷键与迷你地图。
 * [POS]: 「知识脉络 · 思维树工作台」核心交互与渲染层。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const KIND_META = [
    { id: 'doc', label: 'MD/笔记', color: '#2563eb' },
    { id: 'literature', label: '文献', color: '#7c3aed' },
    { id: 'media', label: '视频/图集', color: '#d96b43' },
    { id: 'web', label: '网站', color: '#0d9488' },
    { id: 'issue', label: '问题', color: '#dc2626' },
    { id: 'ghost', label: '待导入', color: '#64748b' }
  ];

  let dialog = null;
  let graph = null;
  let currentLayout = null;
  let mode = 'tree'; // 'tree' | 'graph'
  let treeDirection = 'right'; // 'right' | 'both'
  let rootId = '';
  let selectedId = '';
  let hideOrphans = true;
  let searchQuery = '';
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let allowedKinds = new Set(KIND_META.map(k => k.id));
  let collapsedIds = new Set();
  let linkPickerOpen = false;
  let previewExpanded = false;
  let customPositions = new Map();
  let groups = [];
  let shortcuts = {};
  let contextMenu = null;
  let previewCtrl = null;
  let pendingInsertPos = null;
  let pendingExternalRefresh = false;
  const thumbUrls = [];

  function isCustomMapRoot() { return String(rootId || '').startsWith('map:'); }
  function activeCustomMap() { return isCustomMapRoot() ? window.DoNoteKnowledgeBoards?.getCustomMap(rootId) : null; }
  function scopeKey() { return (activeProfile()?.id || 'default') + ':' + (isCustomMapRoot() ? rootId : (mode + ':' + (mode === 'tree' ? (rootId || 'root') : 'global'))); }
  function captureSnapshot() {
    const cm = activeCustomMap();
    return { positions: Object.fromEntries(customPositions), groups: structuredClone(groups), mapNodeIds: cm ? [...(cm.nodeIds || [])] : null, extraNodeIds: window.DoNoteKnowledgeExtras?.loadBoardExtras(scopeKey()) || [] };
  }
  function syncHistoryButtons() {
    if (!dialog) return;
    const c = window.DoNoteKnowledgeBoards?.historyCounts(scopeKey()) || { undo: 0, redo: 0 };
    const u = dialog.querySelector('#ktUndoBtn'), r = dialog.querySelector('#ktRedoBtn');
    if (u) { u.disabled = c.undo === 0; u.title = c.undo ? '撤销上一步 (Ctrl+Z，可撤销 ' + c.undo + ' 步)' : '暂无可撤销操作'; }
    if (r) { r.disabled = c.redo === 0; r.title = c.redo ? '重做 (Ctrl+Y，可重做 ' + c.redo + ' 步)' : '暂无可重做操作'; }
  }
  function recordUndo() { window.DoNoteKnowledgeBoards?.pushUndo(scopeKey(), captureSnapshot()); syncHistoryButtons(); }
  function applyHistorySnapshot(snap, msg) {
    customPositions = new Map(Object.entries(snap.positions || {}));
    groups = structuredClone(snap.groups || []);
    if (Array.isArray(snap.mapNodeIds) && isCustomMapRoot()) window.DoNoteKnowledgeBoards?.updateCustomMap(rootId, { nodeIds: snap.mapNodeIds });
    if (Array.isArray(snap.extraNodeIds)) window.DoNoteKnowledgeExtras?.saveBoardExtras(scopeKey(), snap.extraNodeIds);
    saveCustomPositions();
    window.DoNoteKnowledgeExtras?.saveGroups(scopeKey(), groups);
    renderAll(false);
    if (selectedId && !currentLayout?.nodes?.some(n => n.id === selectedId)) { selectedId = ''; renderCanvasOnly(); renderInspector(); }
    syncHistoryButtons(); toast(msg);
  }
  function performUndo() {
    const snap = window.DoNoteKnowledgeBoards?.undo(scopeKey(), captureSnapshot());
    if (!snap) { toast('当前没有可撤销的画布操作'); return; }
    applyHistorySnapshot(snap, '已撤销上一步操作');
  }
  function performRedo() {
    const snap = window.DoNoteKnowledgeBoards?.redo(scopeKey(), captureSnapshot());
    if (!snap) { toast('当前没有可重做的画布操作'); return; }
    applyHistorySnapshot(snap, '已重做上一步操作');
  }
  function syncStageBounds() {
    if (!dialog || !currentLayout) return;
    let w = currentLayout.width || 960, h = currentLayout.height || 620;
    for (const n of currentLayout.nodes) { w = Math.max(w, n.x + n.width + 60); h = Math.max(h, n.y + n.height + 60); }
    for (const g of groups) { w = Math.max(w, (g.x || 0) + (g.width || 300) + 60); h = Math.max(h, (g.y || 0) + (g.height || 200) + 60); }
    currentLayout.width = w; currentLayout.height = h;
    const stage = dialog.querySelector('#ktStage'), svgEl = dialog.querySelector('#ktEdges');
    if (stage) { stage.style.width = w + 'px'; stage.style.height = h + 'px'; }
    if (svgEl) { svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`); svgEl.setAttribute('width', String(w)); svgEl.setAttribute('height', String(h)); }
  }
  function loadCustomPositions() { customPositions = window.DoNoteKnowledgeExtras ? window.DoNoteKnowledgeExtras.loadPositions(scopeKey()) : new Map(); }
  function saveCustomPositions() {
    window.DoNoteKnowledgeExtras?.savePositions(scopeKey(), customPositions);
    const btn = dialog?.querySelector('#ktResetLayout'); if (btn) btn.hidden = customPositions.size === 0;
  }
  function closeContextMenu() { if (contextMenu) contextMenu.hidden = true; }
  function clearThumbUrls() { while (thumbUrls.length) URL.revokeObjectURL(thumbUrls.pop()); }
  function screenToCanvas(clientX, clientY) {
    const vp = dialog?.querySelector('#ktViewport'); if (!vp) return { x: 120, y: 120 };
    const rect = vp.getBoundingClientRect();
    return { x: Math.max(16, Math.round((clientX - rect.left - panX) / zoom)), y: Math.max(16, Math.round((clientY - rect.top - panY) / zoom)) };
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'knowledgeTreeDialog';
    dialog.className = 'kt-dialog is-fullscreen';
    dialog.setAttribute('aria-labelledby', 'ktTitle');
    dialog.innerHTML = window.DoNoteKnowledgeBoards.buildDialogMarkup();
    contextMenu = document.createElement('div');
    contextMenu.id = 'ktContextMenu';
    contextMenu.className = 'kt-context-menu';
    contextMenu.setAttribute('role', 'menu');
    contextMenu.hidden = true;
    dialog.append(contextMenu);
    document.body.append(dialog);
    previewCtrl = window.DoNoteKnowledgePreview?.createController(dialog, {
      getGraph: () => graph,
      onResizeCanvas: () => refreshMinimap(),
      onSyncCanvasNode: id => {
        selectedId = id;
        renderCanvasOnly();
        centerOnNode(id);
      },
      onImportGhost: () => {
        if (typeof window.openDropTriageWithFiles === 'function') window.openDropTriageWithFiles([]);
        else $('existingFileInput')?.click();
      }
    }) || null;
    bindDialogEvents();
    return dialog;
  }

  function refreshMinimap() {
    const vp = dialog?.querySelector('#ktViewport'), mm = dialog?.querySelector('#ktMinimap');
    if (!vp || !mm || !window.DoNoteKnowledgeExtras) return;
    window.DoNoteKnowledgeExtras.renderMinimap(mm, currentLayout, { panX, panY, zoom, vpW: vp.clientWidth || 900, vpH: vp.clientHeight || 600 }, (cx, cy) => {
      panX = (vp.clientWidth || 900) / 2 - cx * zoom;
      panY = (vp.clientHeight || 600) / 2 - cy * zoom;
      applyTransform();
    });
  }

  function applyTransform() {
    const stage = dialog?.querySelector('#ktStage'), label = dialog?.querySelector('#ktZoomLabel');
    if (stage) {
      stage.style.transform = `translate(${Math.round(panX)}px, ${Math.round(panY)}px) scale(${zoom.toFixed(3)})`;
      // 画布缩放会把节点内的控件一起缩小（62% 时折叠钮只剩 15px），暴露成变量让控件反向缩放保持热区。
      stage.style.setProperty('--kt-zoom', zoom.toFixed(3));
    }
    if (label) label.textContent = Math.round(zoom * 100) + '%';
    refreshMinimap();
  }

  function fitCanvas() {
    const vp = dialog?.querySelector('#ktViewport');
    if (!vp || !currentLayout) return;
    const vw = vp.clientWidth || 900, vh = (vp.clientHeight || 600) - 52;
    zoom = Math.max(0.45, Math.min(1, Math.min((vw - 48) / Math.max(1, currentLayout.width), (vh - 36) / Math.max(1, currentLayout.height))));
    panX = Math.max(16, (vw - currentLayout.width * zoom) / 2);
    panY = Math.max(16, (vh - currentLayout.height * zoom) / 2);
    applyTransform();
  }

  function centerOnNode(nodeId) {
    const vp = dialog?.querySelector('#ktViewport'), item = currentLayout?.nodes.find(n => n.id === nodeId || n.renderId === nodeId);
    if (!vp || !item) return;
    panX = (vp.clientWidth || 900) / 2 - (item.x + item.width / 2) * zoom;
    panY = (vp.clientHeight || 600) / 2 - (item.y + item.height / 2) * zoom;
    applyTransform();
  }

  function defaultInsertCoords() {
    const vp = dialog?.querySelector('#ktViewport');
    if (!vp) return { x: 160, y: 140 };
    return { x: Math.max(24, Math.round(((vp.clientWidth || 900) / 2 - panX) / zoom - 110)), y: Math.max(24, Math.round(((vp.clientHeight || 600) / 2 - panY) / zoom - 50)) };
  }

  function createCanvasGroup(pos) {
    const pt = pos || defaultInsertCoords();
    let gx = Math.max(16, pt.x - 40), gy = Math.max(16, pt.y - 30), guard = 0;
    while (groups.some(g => Math.abs(g.x - gx) < 20 && Math.abs(g.y - gy) < 20) && guard++ < 12) { gx += 32; gy += 32; }
    recordUndo();
    groups.push({ id: 'grp-' + crypto.randomUUID().slice(0, 8), title: '新建分组 ' + (groups.length + 1), x: gx, y: gy, width: 340, height: 220, color: ['blue', 'teal', 'violet', 'amber'][groups.length % 4] });
    window.DoNoteKnowledgeExtras?.saveGroups(scopeKey(), groups); syncStageBounds(); renderGroupsLayer(); refreshMinimap();
    toast('已新建分组框，拖动标题栏或框内空白区可移动，双击标题可重命名');
  }

  function openAddDocsDialog() {
    const existing = (currentLayout?.nodes || []).map(n => n.id);
    window.DoNoteKnowledgeBoards?.openAddDocsPopover(dialog, graph, existing, ids => {
      recordUndo();
      if (isCustomMapRoot()) {
        window.DoNoteKnowledgeBoards.addNodesToCustomMap(rootId, ids);
      } else {
        for (const id of ids) window.DoNoteKnowledgeExtras?.addBoardExtra(scopeKey(), id);
      }
      renderAll(false);
      toast('已拉入 ' + ids.length + ' 篇文档，可拖动节点右侧「+」把手自由连线');
    });
  }

  async function createCanvasTextBox(pos, initialTitle = '', initialBody = '') {
    recordUndo();
    const anchorTarget = graph?.nodes.get(selectedId)?.record ? selectedId : (graph?.nodes.get(rootId)?.record ? rootId : '');
    const note = await window.DoNoteKnowledgeExtras?.createCanvasTextBoxRecord(scopeKey(), anchorTarget, initialTitle, initialBody);
    if (!note) return;
    if (isCustomMapRoot()) window.DoNoteKnowledgeBoards?.addNodesToCustomMap(rootId, [note.id]);
    const safePos = window.DoNoteKnowledgeExtras?.findNonOverlappingPos(pos || defaultInsertCoords(), currentLayout?.nodes) || pos;
    if (safePos) { customPositions.set(note.id, { x: Math.max(16, safePos.x), y: Math.max(16, safePos.y) }); saveCustomPositions(); }
    selectedId = note.id; toast('已添加可索引文本框：' + note.title); refresh(false);
  }

  async function createCanvasImages(files, pos) {
    recordUndo();
    const anchorTarget = graph?.nodes.get(selectedId)?.record ? selectedId : (graph?.nodes.get(rootId)?.record ? rootId : '');
    const note = await window.DoNoteKnowledgeExtras?.createCanvasImagesRecord(scopeKey(), anchorTarget, files);
    if (!note) return;
    if (isCustomMapRoot()) window.DoNoteKnowledgeBoards?.addNodesToCustomMap(rootId, [note.id]);
    const safePos = window.DoNoteKnowledgeExtras?.findNonOverlappingPos(pos || defaultInsertCoords(), currentLayout?.nodes) || pos;
    if (safePos) { customPositions.set(note.id, { x: Math.max(16, safePos.x), y: Math.max(16, safePos.y) }); saveCustomPositions(); }
    selectedId = note.id; toast(note.attachments.length > 1 ? '已插入图片夹（' + note.attachments.length + ' 张，支持全文检索）' : '已插入图片：' + note.title); refresh(false);
  }

  function triggerAction(act) {
    if (act === 'fit') fitCanvas();
    else if (act === 'toggleMode') { mode = mode === 'tree' ? 'graph' : 'tree'; renderAll(true); }
    else if (act === 'toggleDirection' && mode === 'tree') { treeDirection = treeDirection === 'right' ? 'both' : 'right'; renderAll(true); }
    else if (act === 'expandAll') { collapsedIds.clear(); renderAll(true); }
    else if (act === 'search') dialog.querySelector('#ktSearch')?.focus();
    else if (act === 'addText') void createCanvasTextBox(defaultInsertCoords());
    else if (act === 'addImage') { pendingInsertPos = defaultInsertCoords(); dialog.querySelector('#ktImagePicker')?.click(); }
    else if (act === 'addGroup') createCanvasGroup(defaultInsertCoords());
    else if (act === 'zoomIn') { zoom = Math.min(1.6, zoom + 0.12); applyTransform(); }
    else if (act === 'zoomOut') { zoom = Math.max(0.45, zoom - 0.12); applyTransform(); }
    else if (act === 'resetLayout') { recordUndo(); customPositions.clear(); saveCustomPositions(); renderAll(true); toast('已恢复自动排版布局'); }
    else if (act === 'exportPng') window.DoNoteKnowledgeExtras?.exportCanvasImage('png', currentLayout, groups, mode, activeCustomMap()?.title || '');
  }

  function showBlankContextMenu(ev) {
    if (!contextMenu) return;
    const canvasPt = screenToCanvas(ev.clientX, ev.clientY);
    const actions = [
      { label: '+ 拉入已有文档到画布', run: openAddDocsDialog },
      { label: '+ 新建可索引文本框', run: () => void createCanvasTextBox(canvasPt) },
      { label: '+ 插入图片 / 图片夹', run: () => { pendingInsertPos = canvasPt; dialog.querySelector('#ktImagePicker')?.click(); } },
      { label: '+ 新建分组框 (Group)', run: () => createCanvasGroup(canvasPt) },
      { label: '导出高清 PNG 图片', run: () => window.DoNoteKnowledgeExtras?.exportCanvasImage('png', currentLayout, groups, mode) },
      { label: '导出矢量 SVG', run: () => window.DoNoteKnowledgeExtras?.exportCanvasImage('svg', currentLayout, groups, mode) },
      { label: '快速居中适配', run: fitCanvas }
    ];
    if (customPositions.size > 0) actions.push({ label: '重置全部节点排版', run: () => triggerAction('resetLayout') });
    openContextMenuAt(ev, actions);
  }

  function openContextMenuAt(ev, actions) {
    contextMenu.replaceChildren();
    for (const act of actions) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.setAttribute('role', 'menuitem'); btn.textContent = act.label;
      btn.onclick = () => { closeContextMenu(); act.run(); };
      contextMenu.append(btn);
    }
    contextMenu.hidden = false;
    contextMenu.style.left = Math.max(8, Math.min(ev.clientX, window.innerWidth - (contextMenu.offsetWidth || 180) - 12)) + 'px';
    contextMenu.style.top = Math.max(8, Math.min(ev.clientY, window.innerHeight - (contextMenu.offsetHeight || 200) - 12)) + 'px';
  }

  function bindDialogEvents() {
    dialog.querySelector('#ktCloseBtn').onclick = () => dialog.close();
    dialog.addEventListener('close', () => window.DoNoteKnowledgeBoards?.destroyMindBraidMode?.());
    dialog.querySelector('#ktModeTree').onclick = () => { mode = 'tree'; refresh(true); };
    dialog.querySelector('#ktModeGraph').onclick = () => { mode = 'graph'; refresh(true); };
    dialog.querySelector('#ktModeMindBraid').onclick = () => { mode = 'mindbraid'; renderAll(false); };
    dialog.querySelector('#ktDirectionBtn').onclick = () => triggerAction('toggleDirection');
    dialog.querySelector('#ktToggleFullscreen').onclick = () => {
      const full = dialog.classList.toggle('is-fullscreen');
      dialog.querySelector('#ktToggleFullscreen').textContent = full ? '窗口化' : '全屏';
      requestAnimationFrame(fitCanvas);
    };
    dialog.querySelector('#ktExportBtn').onclick = () => triggerAction('exportPng');
    dialog.querySelector('#ktSendStudioTop').onclick = () => window.DoNoteKnowledgeExtras?.sendBranchToStudio(currentLayout, selectedId);
    dialog.querySelector('#ktShortcutsBtn').onclick = () => {
      window.DoNoteKnowledgeExtras?.openShortcutsPopover(dialog, shortcuts, nextMap => { shortcuts = { ...nextMap }; });
    };
    dialog.querySelector('#ktAddTextBtn').onclick = () => triggerAction('addText');
    dialog.querySelector('#ktAddImgBtn').onclick = () => triggerAction('addImage');
    dialog.querySelector('#ktAddGroupBtn').onclick = () => triggerAction('addGroup');
    dialog.querySelector('#ktUndoBtn').onclick = performUndo;
    dialog.querySelector('#ktRedoBtn').onclick = performRedo;
    dialog.querySelector('#ktAddDocsBtn').onclick = openAddDocsDialog;
    dialog.querySelector('#ktNewMapBtn').onclick = () => {
      window.DoNoteKnowledgeBoards?.openNewMapPopover(dialog, graph, created => {
        mode = 'tree'; rootId = 'map:' + created.id; selectedId = ''; collapsedIds.clear();
        renderAll(true); toast('已新建思维导图：' + created.title);
      });
    };
    dialog.querySelector('#ktDeleteMapBtn').onclick = async () => {
      const cm = activeCustomMap();
      if (!cm || !(await donoteConfirm('确定删除思维导图「' + cm.title + '」？（库内原文档不会被删除）', { title: '确认删除思维导图', confirmText: '删除', danger: true }))) return;
      window.DoNoteKnowledgeBoards?.deleteCustomMap(cm.id);
      rootId = graph.hubs[0]?.id || ''; selectedId = ''; renderAll(true);
      toast('已删除思维导图：' + cm.title + '（库内原文档未受影响）');
    };
    dialog.querySelector('#ktImagePicker').onchange = e => {
      const list = [...(e.target.files || [])]; e.target.value = '';
      if (list.length) void createCanvasImages(list, pendingInsertPos || defaultInsertCoords());
      pendingInsertPos = null;
    };
    dialog.querySelector('#ktRootSelect').onchange = e => {
      rootId = e.target.value || ''; selectedId = rootId; collapsedIds.clear(); linkPickerOpen = false; previewExpanded = false; renderAll(true);
    };
    dialog.querySelector('#ktSearch').oninput = e => {
      searchQuery = e.target.value.trim().toLowerCase();
      renderCanvasOnly();
      if (searchQuery && currentLayout) {
        const hit = currentLayout.nodes.find(n => (n.node.title || '').toLowerCase().includes(searchQuery) || (n.node.sub || '').toLowerCase().includes(searchQuery));
        if (hit) { selectedId = hit.id; renderCanvasOnly(); renderInspector(); centerOnNode(hit.id); }
      }
    };
    dialog.querySelector('#ktToggleOrphans').onclick = () => { hideOrphans = !hideOrphans; renderAll(true); };
    dialog.querySelector('#ktFitView').onclick = fitCanvas;
    dialog.querySelector('#ktExpandAll').onclick = () => triggerAction('expandAll');
    dialog.querySelector('#ktResetLayout').onclick = () => triggerAction('resetLayout');
    dialog.querySelector('#ktZoomIn').onclick = () => triggerAction('zoomIn');
    dialog.querySelector('#ktZoomOut').onclick = () => triggerAction('zoomOut');

    dialog.addEventListener('click', ev => { if (!ev.target.closest('#ktContextMenu')) closeContextMenu(); });
    dialog.addEventListener('focusout', () => {
      if (!pendingExternalRefresh) return;
      setTimeout(() => {
        if (pendingExternalRefresh && (!dialog?.contains(document.activeElement) || !document.activeElement?.matches?.('input, textarea, [contenteditable="true"]'))) {
          pendingExternalRefresh = false;
          refresh(false);
        }
      }, 40);
    });
    document.addEventListener('keydown', ev => {
      if (!dialog?.open || mode === 'mindbraid') return;
      const scModal = dialog.querySelector('#ktShortcutsModal');
      if (scModal && !scModal.hidden) return;
      if (ev.key === 'Escape') {
        const openPop = dialog.querySelector('.kt-board-pop:not([hidden])');
        if (openPop) { ev.preventDefault(); openPop.hidden = true; return; }
        if (contextMenu && !contextMenu.hidden) { ev.preventDefault(); closeContextMenu(); return; }
        if (selectedId) { ev.preventDefault(); selectedId = ''; previewExpanded = false; renderCanvasOnly(); renderInspector(); return; }
        return;
      }
      if (ev.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const k = ev.key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); if (ev.shiftKey) performRedo(); else performUndo(); return; }
      if ((ev.ctrlKey || ev.metaKey) && k === 'y') { ev.preventDefault(); performRedo(); return; }
      const act = window.DoNoteKnowledgeExtras?.matchShortcut(ev, shortcuts);
      if (act) { ev.preventDefault(); triggerAction(act); }
    });

    const vp = dialog.querySelector('#ktViewport');
    let dragging = false, panMoved = false, startX = 0, startY = 0, origPanX = 0, origPanY = 0;
    vp.addEventListener('pointerdown', ev => {
      closeContextMenu();
      if (ev.button !== 0 || ev.target.closest('.kt-node, .kt-group, .kt-minimap, button, a, input, select')) return;
      dragging = true; panMoved = false; startX = ev.clientX; startY = ev.clientY; origPanX = panX; origPanY = panY;
      vp.classList.add('is-panning');
      try { vp.setPointerCapture?.(ev.pointerId); } catch {}
    });
    vp.addEventListener('pointermove', ev => {
      if (!dragging) return;
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) panMoved = true;
      panX = origPanX + (ev.clientX - startX);
      panY = origPanY + (ev.clientY - startY);
      applyTransform();
    });
    const endPan = () => {
      if (dragging && !panMoved && selectedId) {
        selectedId = ''; linkPickerOpen = false;
        // 点空白仅取消节点高亮，不强行关闭已打开的右侧预览窗
        renderCanvasOnly(); renderInspector();
      }
      dragging = false; vp.classList.remove('is-panning');
    };
    vp.addEventListener('pointerup', endPan);
    vp.addEventListener('pointercancel', endPan);
    vp.addEventListener('contextmenu', ev => {
      if (ev.target.closest('.kt-node, .kt-group')) return;
      ev.preventDefault();
      showBlankContextMenu(ev);
    });
    dialog.addEventListener('close', () => { previewCtrl?.cleanup?.(); clearThumbUrls(); });
    vp.addEventListener('wheel', ev => {
      ev.preventDefault();
      const nextZoom = Math.max(0.45, Math.min(1.6, zoom + (ev.deltaY < 0 ? 0.08 : -0.08)));
      if (nextZoom === zoom) return;
      const rect = vp.getBoundingClientRect();
      const mx = ev.clientX - rect.left, my = ev.clientY - rect.top, ratio = nextZoom / zoom;
      panX = mx - (mx - panX) * ratio;
      panY = my - (my - panY) * ratio;
      zoom = nextZoom;
      applyTransform();
    }, { passive: false });
  }

  function populateRootSelect() {
    rootId = window.DoNoteKnowledgeBoards.populateRootSelect(dialog.querySelector('#ktRootSelect'), graph, rootId);
  }

  function renderKindPills(scopeCounts) {
    window.DoNoteKnowledgeBoards.renderKindPills(
      dialog.querySelector('#ktKindPills'), KIND_META, scopeCounts, allowedKinds,
      kindId => { if (allowedKinds.has(kindId) && allowedKinds.size > 1) allowedKinds.delete(kindId); else allowedKinds.add(kindId); renderAll(false); },
      () => { allowedKinds = new Set(KIND_META.map(k => k.id)); renderAll(false); }
    );
  }

  function computeHighlightSet() {
    if (!selectedId || !currentLayout) return null;
    const set = new Set([selectedId]);
    for (const e of currentLayout.edges) {
      if (e.from.id === selectedId) set.add(e.to.id);
      if (e.to.id === selectedId) set.add(e.from.id);
    }
    if (mode === 'tree') {
      const byId = new Map(currentLayout.nodes.map(n => [n.id, n]));
      let cur = byId.get(selectedId), guard = 0;
      while (cur && cur.parentId && guard++ < 12) { set.add(cur.parentId); cur = byId.get(cur.parentId); }
    }
    return set;
  }

  function openNodeTarget(nodeData, anchor = '') {
    if (!nodeData) return;
    if (nodeData.kind === 'ghost') {
      if (typeof window.openDropTriageWithFiles === 'function') window.openDropTriageWithFiles([]);
      else $('existingFileInput')?.click();
      return;
    }
    if (previewCtrl) {
      selectedId = nodeData.id;
      renderCanvasOnly();
      previewCtrl.openNode(nodeData.id, anchor);
      return;
    }
    if (nodeData.isExternalWeb && nodeData.urls?.[0]?.href) {
      window.open(nodeData.urls[0].href, '_blank', 'noopener,noreferrer');
    }
  }

  function updateEdgesSvg(tempLine = null) {
    const svgEl = dialog?.querySelector('#ktEdges');
    if (!svgEl || !currentLayout) return;
    svgEl.innerHTML = window.DoNoteKnowledgeBoards.buildEdgesMarkup(currentLayout, mode, computeHighlightSet(), tempLine);
  }

  function showNodeContextMenu(ev, item) {
    const n = item.node;
    const posKey = item.renderId || item.id;
    const actions = [];
    if (n.record) {
      actions.push({ label: '沉浸分栏预览', run: () => openNodeTarget(n) });
      if (n.id !== rootId) actions.push({ label: '设为中心根节点', run: () => { rootId = n.id; mode = 'tree'; collapsedIds.clear(); renderAll(true); } });
      actions.push({ label: '✦ 将此分支送入工坊', run: () => window.DoNoteKnowledgeExtras?.sendBranchToStudio(currentLayout, item.id) });
      actions.push({ label: '+ 关联文档 / 文献', run: () => { previewCtrl?.close(); selectedId = item.id; linkPickerOpen = true; renderCanvasOnly(); renderInspector(); } });
    } else if (n.kind === 'ghost') actions.push({ label: '导入补齐此文档', run: () => openNodeTarget(n) });
    else if (n.isExternalWeb && n.urls?.[0]) actions.push({ label: '访问主网站 ↗', run: () => openNodeTarget(n) });
    if (mode === 'tree' && (item.children?.length > 0 || item.hiddenChildrenCount > 0)) {
      const collapsed = collapsedIds.has(item.id);
      actions.push({ label: collapsed ? '展开分支' : '收起分支', run: () => { if (collapsed) collapsedIds.delete(item.id); else collapsedIds.add(item.id); renderAll(false); } });
    }
    actions.push({ label: n.isExternalWeb && n.urls?.[0] ? '复制网址' : '复制标题', run: () => { const text = n.isExternalWeb && n.urls?.[0] ? n.urls[0].href : n.title; navigator.clipboard?.writeText?.(text).catch(() => {}); toast('已复制：' + text.slice(0, 40)); } });
    if (customPositions.has(posKey)) actions.push({ label: '重置此节点位置', run: () => { recordUndo(); customPositions.delete(posKey); saveCustomPositions(); renderAll(false); } });
    if (isCustomMapRoot() && n.record) actions.push({ label: '从当前导图移出', run: () => { recordUndo(); window.DoNoteKnowledgeBoards?.removeNodeFromCustomMap(rootId, n.id); if (selectedId === n.id) selectedId = ''; renderAll(false); toast('已从当前导图移出'); } });
    if (n.record && ((n.record.tags || []).includes('画布便签') || (n.record.tags || []).includes('画布图集'))) {
      actions.push({ label: '删除此便签 / 图片夹', run: async () => { if (!(await donoteConfirm('确定永久删除此画布便签 / 图片夹？', { title: '确认永久删除', confirmText: '删除', danger: true }))) return; if (await window.DoNoteKnowledgeBoards?.deleteCanvasRecord(n.id)) { if (selectedId === n.id) selectedId = ''; toast('已删除画布便签'); refresh(false); } } });
    }
    openContextMenuAt(ev, actions);
  }

  function hydrateCardThumbnails(card, rec) {
    window.DoNoteKnowledgeBoards.hydrateCardThumbnails(card, rec, thumbUrls);
  }

  function renderGroupsLayer() {
    const layer = dialog?.querySelector('#ktGroups');
    if (!layer || !window.DoNoteKnowledgeExtras) return;
    window.DoNoteKnowledgeExtras.renderGroups(layer, groups, {
      getZoom: () => zoom,
      getNodes: () => currentLayout?.nodes || [],
      onBeforeMutate: () => recordUndo(),
      onGroupsChanged: () => { window.DoNoteKnowledgeExtras.saveGroups(scopeKey(), groups); syncStageBounds(); renderGroupsLayer(); refreshMinimap(); },
      onLiveMoveNodes: moved => {
        for (const item of moved) {
          const el = dialog.querySelector(`.kt-node[data-render-id="${CSS.escape(item.renderId || item.id)}"]`);
          if (el) { el.style.left = item.x + 'px'; el.style.top = item.y + 'px'; }
        }
        updateEdgesSvg();
      },
      onGroupMoveEnd: moved => {
        window.DoNoteKnowledgeExtras.saveGroups(scopeKey(), groups);
        for (const item of moved) customPositions.set(item.renderId || item.id, { x: item.x, y: item.y });
        if (moved.length) saveCustomPositions();
        syncStageBounds();
        refreshMinimap();
      }
    });
  }

  function renderCanvasOnly() {
    clearThumbUrls();
    const stage = dialog.querySelector('#ktStage');
    const svgEl = dialog.querySelector('#ktEdges');
    const nodesEl = dialog.querySelector('#ktNodes');
    const emptyEl = dialog.querySelector('#ktEmpty');
    if (!currentLayout || !currentLayout.nodes.length) {
      svgEl.innerHTML = ''; nodesEl.replaceChildren();
      emptyEl.hidden = false;
      emptyEl.innerHTML = '<strong>当前筛选条件下暂无可展示的知识节点</strong><span>可在空白处右键添加文本框/图片夹，或勾选更多类型胶囊</span>';
      return;
    }
    emptyEl.hidden = true;
    stage.style.width = currentLayout.width + 'px';
    stage.style.height = currentLayout.height + 'px';
    svgEl.setAttribute('viewBox', `0 0 ${currentLayout.width} ${currentLayout.height}`);
    svgEl.setAttribute('width', String(currentLayout.width));
    svgEl.setAttribute('height', String(currentLayout.height));

    const hl = computeHighlightSet();
    renderGroupsLayer();
    updateEdgesSvg();

    nodesEl.replaceChildren();
    for (const item of currentLayout.nodes) {
      const n = item.node;
      const card = document.createElement('div');
      const isSelected = item.id === selectedId;
      const isRoot = mode === 'tree' && item.depth === 0;
      const isDim = hl && !hl.has(item.id);
      const isMatch = searchQuery && ((n.title || '').toLowerCase().includes(searchQuery) || (n.sub || '').toLowerCase().includes(searchQuery));
      card.className = 'kt-node kt-kind-' + n.kind + (isRoot ? ' is-root' : '') + (isSelected ? ' is-selected' : '') + (isDim ? ' is-dim' : '') + (isMatch ? ' is-match' : '');
      card.style.left = item.x + 'px';
      card.style.top = item.y + 'px';
      card.style.width = item.width + 'px';
      card.dataset.nodeId = item.id;
      card.dataset.renderId = item.renderId || item.id;
      card.dataset.hasRecord = n.record ? '1' : '0';
      card.tabIndex = 0;

      const rightChips = [];
      if (isRoot) rightChips.push('<span class="kt-mini-tag">根</span>');
      else if (n.citedByCount >= 2 && n.kind !== 'doc') rightChips.push('<span class="kt-mini-tag is-shared">被 ' + n.citedByCount + ' 篇引用</span>');
      else if (item.backLinkCount > 0) rightChips.push('<span class="kt-mini-tag">↩ 回链</span>');

      card.innerHTML =
        '<div class="kt-node-top"><span class="kt-type-badge kt-b-' + n.kind + '">' + esc(n.badge) + '</span>' + rightChips.join('') + '</div>' +
        '<div class="kt-node-title">' + esc(n.title) + '</div>' +
        (n.sub ? '<div class="kt-node-sub">' + esc(n.sub) + '</div>' : '');
      hydrateCardThumbnails(card, n.record);

      let dragMoved = false;
      card.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || ev.target.closest('.kt-collapse-btn, .kt-connect-handle')) return;
        closeContextMenu(); ev.stopPropagation(); dragMoved = false;
        const sx = ev.clientX, sy = ev.clientY, ox = item.x, oy = item.y;
        const onMove = mv => {
          const dx = (mv.clientX - sx) / zoom, dy = (mv.clientY - sy) / zoom;
          if (!dragMoved && Math.hypot(mv.clientX - sx, mv.clientY - sy) < 4) return;
          if (!dragMoved) recordUndo();
          dragMoved = true; card.classList.add('is-dragging');
          item.x = Math.max(8, Math.round(ox + dx)); item.y = Math.max(8, Math.round(oy + dy));
          card.style.left = item.x + 'px'; card.style.top = item.y + 'px';
          updateEdgesSvg();
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); window.removeEventListener('blur', onUp);
          card.classList.remove('is-dragging');
          if (dragMoved) { customPositions.set(item.renderId || item.id, { x: item.x, y: item.y }); saveCustomPositions(); syncStageBounds(); refreshMinimap(); }
        };
        window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp); window.addEventListener('blur', onUp);
      });

      card.onclick = ev => {
        if (dragMoved || ev.target.closest('.kt-collapse-btn, .kt-connect-handle')) { dragMoved = false; return; }
        if (selectedId !== item.id) previewExpanded = false;
        selectedId = item.id; linkPickerOpen = false;
        renderCanvasOnly();
        if (previewCtrl?.isOpen() && n.kind !== 'ghost' && n.kind !== 'folder') {
          previewCtrl.openNode(item.id);
        } else {
          renderInspector();
        }
      };
      card.ondblclick = () => openNodeTarget(n);
      card.oncontextmenu = ev => {
        ev.preventDefault(); ev.stopPropagation();
        selectedId = item.id; renderCanvasOnly(); renderInspector();
        showNodeContextMenu(ev, item);
      };

      // 节点边缘「拖线关联」把手（拖向任意另一记录卡片即可连线）
      if (n.record) {
        const handle = document.createElement('button');
        handle.type = 'button'; handle.className = 'kt-connect-handle';
        handle.title = '拖拽连线到其他节点以建立关联'; handle.textContent = '+';
        handle.addEventListener('pointerdown', ev => {
          if (ev.button !== 0) return;
          ev.stopPropagation();
          const x1 = item.x + item.width, y1 = item.y + item.height / 2;
          let hoverNodeEl = null;
          const onMove = mv => {
            const pt = screenToCanvas(mv.clientX, mv.clientY);
            updateEdgesSvg({ x1, y1, x2: pt.x, y2: pt.y });
            const under = document.elementFromPoint(mv.clientX, mv.clientY)?.closest('.kt-node[data-has-record="1"]');
            if (hoverNodeEl && hoverNodeEl !== under) hoverNodeEl.classList.remove('is-drop-link');
            hoverNodeEl = under && under.dataset.nodeId !== item.id ? under : null;
            if (hoverNodeEl) hoverNodeEl.classList.add('is-drop-link');
          };
          const onUp = mv => {
            window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); window.removeEventListener('blur', onUp);
            if (hoverNodeEl) hoverNodeEl.classList.remove('is-drop-link');
            updateEdgesSvg();
            const targetEl = mv?.clientX != null ? document.elementFromPoint(mv.clientX, mv.clientY)?.closest('.kt-node[data-has-record="1"]') : null;
            if (targetEl && targetEl.dataset.nodeId && targetEl.dataset.nodeId !== item.id) {
              void linkRecordToTarget(item.id, targetEl.dataset.nodeId);
            }
          };
          window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp); window.addEventListener('blur', onUp);
        });
        card.append(handle);
      }

      if (mode === 'tree' && (item.children?.length > 0 || item.hiddenChildrenCount > 0)) {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button'; toggleBtn.className = 'kt-collapse-btn' + (item.side === -1 ? ' is-left' : '');
        const isCollapsed = collapsedIds.has(item.id);
        toggleBtn.textContent = isCollapsed ? '+' + item.hiddenChildrenCount : '−';
        toggleBtn.title = isCollapsed ? '展开 ' + item.hiddenChildrenCount + ' 个分支' : '收起分支';
        toggleBtn.onclick = ev => {
          ev.stopPropagation();
          if (collapsedIds.has(item.id)) collapsedIds.delete(item.id); else collapsedIds.add(item.id);
          renderAll(false);
        };
        card.append(toggleBtn);
      }
      nodesEl.append(card);
    }
    refreshMinimap();
  }

  async function linkRecordToTarget(sourceId, targetId) {
    const res = await window.DoNoteKnowledgeExtras?.linkRecords(sourceId, targetId);
    if (!res) return;
    toast('已建立关联：' + res.src.title + ' ↔ ' + res.dst.title);
    linkPickerOpen = false;
    refresh(false);
  }

  async function unlinkRecordFromTarget(sourceId, targetId) {
    const ok = await window.DoNoteKnowledgeExtras?.unlinkRecords(sourceId, targetId);
    if (!ok) return;
    toast('已解除关联');
    refresh(false);
  }

  function renderInspector() {
    const panel = dialog.querySelector('#ktInspector');
    if (!panel || !window.DoNoteKnowledgeInspector) return;
    window.DoNoteKnowledgeInspector.render(panel, {
      graph, currentLayout, selectedId, rootId, linkPickerOpen, previewExpanded,
      callbacks: {
        onOpenNode: openNodeTarget,
        onOpenInMindBraid: node => { if (node?.record) { selectedId = node.id; mode = 'mindbraid'; renderAll(false); } },
        onOpenMdAttachment: (att, rec) => { if (previewCtrl && rec) { selectedId = rec.id; renderCanvasOnly(); previewCtrl.openNode(rec.id, '', att.id); } },
        onSetRoot: id => { rootId = id; mode = 'tree'; previewExpanded = false; collapsedIds.clear(); renderAll(true); },
        onFocusNode: id => { if (selectedId !== id) previewExpanded = false; selectedId = id; renderCanvasOnly(); renderInspector(); centerOnNode(id); },
        onLink: (srcId, dstId) => void linkRecordToTarget(srcId, dstId),
        onUnlink: (srcId, dstId) => void unlinkRecordFromTarget(srcId, dstId),
        onToggleLinkPicker: () => { linkPickerOpen = !linkPickerOpen; renderInspector(); },
        onTogglePreviewExpand: () => { previewExpanded = !previewExpanded; renderInspector(); },
        onSendStudio: () => window.DoNoteKnowledgeExtras?.sendBranchToStudio(currentLayout, selectedId),
        onRemoveFromMap: id => {
          if (!isCustomMapRoot()) return;
          recordUndo();
          window.DoNoteKnowledgeBoards?.removeNodeFromCustomMap(rootId, id);
          if (selectedId === id) selectedId = '';
          renderAll(false);
          toast('已从当前导图移出（原文档已保留）');
        },
        onDeleteCanvasRecord: async id => {
          if (!(await donoteConfirm('确定永久删除此画布便签 / 图片夹？', { title: '确认永久删除', confirmText: '删除', danger: true }))) return;
          if (await window.DoNoteKnowledgeBoards?.deleteCanvasRecord(id)) {
            if (selectedId === id) selectedId = '';
            toast('已删除画布便签 / 图片夹');
            refresh(false);
          }
        },
        onQuickEditCanvasNote: async (recId, nextTitle, nextBody) => {
          const rec = records.find(r => r.id === recId);
          if (!rec) return;
          await put({ ...rec, title: nextTitle.slice(0, 240) || rec.title, body: nextBody, bodyHtml: '<p>' + esc(nextBody).replace(/\n/g, '<br>') + '</p>', updatedAt: new Date().toISOString() });
          toast('文本框内容已保存并更新索引');
          refresh(false);
        }
      }
    });
  }

  function renderAll(shouldFit = false, mbOpts = {}) {
    if (!dialog || !graph) return;
    dialog.querySelector('#ktModeTree').classList.toggle('is-active', mode === 'tree');
    dialog.querySelector('#ktModeTree').setAttribute('aria-selected', String(mode === 'tree'));
    dialog.querySelector('#ktModeGraph').classList.toggle('is-active', mode === 'graph');
    dialog.querySelector('#ktModeGraph').setAttribute('aria-selected', String(mode === 'graph'));
    if (mode === 'mindbraid') {
      const targetRecId = mbOpts.recordId || (graph.nodes.get(selectedId)?.record ? selectedId : (graph.nodes.get(rootId)?.record ? rootId : ''));
      window.DoNoteKnowledgeBoards?.syncMindBraidMode(dialog, true, {
        recordId: targetRecId, fileId: mbOpts.fileId || '',
        onBackToTree: recId => {
          mode = 'tree'; graph = window.DoNoteKnowledgeData.buildKnowledgeGraph(activeProfile());
          if (recId) { selectedId = recId; }
          renderAll(true);
          if (recId && !currentLayout?.nodes?.some(n => n.id === recId)) { rootId = recId; renderAll(true); }
          if (recId) centerOnNode(recId);
        }
      });
      return;
    }
    window.DoNoteKnowledgeBoards?.syncMindBraidMode(dialog, false);
    populateRootSelect();
    const isCMap = isCustomMapRoot();
    const cmObj = activeCustomMap();
    const dirBtn = dialog.querySelector('#ktDirectionBtn');
    dirBtn.hidden = mode !== 'tree' || isCMap;
    dirBtn.textContent = treeDirection === 'both' ? '左右平衡' : '向右导图';
    dirBtn.classList.toggle('is-on', treeDirection === 'both');
    const orphanBtn = dialog.querySelector('#ktToggleOrphans');
    orphanBtn.hidden = mode !== 'graph' || isCMap;
    orphanBtn.classList.toggle('is-on', hideOrphans);
    dialog.querySelector('#ktExpandAll').hidden = mode !== 'tree' || isCMap;
    dialog.querySelector('#ktDeleteMapBtn').hidden = !isCMap;

    const sKey = scopeKey();
    groups = window.DoNoteKnowledgeExtras ? window.DoNoteKnowledgeExtras.loadGroups(sKey) : [];
    const extraNodeIds = window.DoNoteKnowledgeExtras ? window.DoNoteKnowledgeExtras.loadBoardExtras(sKey) : [];
    const scopeCounts = window.DoNoteKnowledgeData.computeScopeKindCounts(graph, mode, rootId, { customMap: cmObj, direction: treeDirection, hideOrphans, extraNodeIds });
    renderKindPills(scopeCounts);

    const titleEl = dialog.querySelector('#ktTitle');
    if (titleEl) titleEl.textContent = cmObj ? '知识脉络 · 自定义导图' : (mode === 'tree' ? '知识脉络 · 思维树' : '知识脉络 · 关系图');
    if (cmObj) {
      currentLayout = window.DoNoteKnowledgeData.buildCustomMapLayout(graph, cmObj, { allowedKinds, extraNodeIds });
      dialog.querySelector('#ktSubtitle').textContent = '自定义思维导图：' + cmObj.title + ' · ' + currentLayout.nodes.length + ' 个节点，' + currentLayout.edges.length + ' 条连线';
    } else if (mode === 'tree') {
      currentLayout = window.DoNoteKnowledgeData.buildMindTree(graph, rootId, { allowedKinds, collapsedIds, direction: treeDirection, extraNodeIds });
      const rootTitle = currentLayout.root?.node?.title || '未选择';
      dialog.querySelector('#ktSubtitle').textContent = '根节点：' + rootTitle + ' · 当前视图 ' + currentLayout.nodes.length + ' 个节点';
    } else {
      currentLayout = window.DoNoteKnowledgeData.buildClusterGraphLayout(graph, { allowedKinds, hideOrphans, rootId, extraNodeIds });
      dialog.querySelector('#ktSubtitle').textContent = '全局关系网络 · 共 ' + currentLayout.nodes.length + ' 个节点，' + currentLayout.edges.length + ' 条连线';
    }

    loadCustomPositions();
    for (const item of currentLayout.nodes) { const saved = customPositions.get(item.renderId || item.id); if (saved) { item.x = saved.x; item.y = saved.y; } }
    syncStageBounds();
    const resetBtn = dialog.querySelector('#ktResetLayout');
    if (resetBtn) resetBtn.hidden = customPositions.size === 0;
    syncHistoryButtons(); renderCanvasOnly(); renderInspector();
    if (shouldFit) requestAnimationFrame(fitCanvas);
  }

  function refresh(shouldFit = false) {
    if (!dialog?.open || !window.DoNoteKnowledgeData) return;
    graph = window.DoNoteKnowledgeData.buildKnowledgeGraph(activeProfile());
    renderAll(shouldFit); previewCtrl?.refreshIfOpen?.();
  }

  function open(options = {}) {
    if ((typeof ensureReady === 'function' && !ensureReady()) || !window.DoNoteKnowledgeData) return;
    ensureDialog(); previewCtrl?.close?.();
    shortcuts = window.DoNoteKnowledgeExtras ? window.DoNoteKnowledgeExtras.loadShortcuts() : {};
    graph = window.DoNoteKnowledgeData.buildKnowledgeGraph(activeProfile());
    mode = options.mode === 'graph' ? 'graph' : (options.mode === 'mindbraid' ? 'mindbraid' : 'tree');
    rootId = options.rootId || graph.hubs[0]?.id || ''; selectedId = options.recordId || '';
    searchQuery = ''; collapsedIds.clear(); linkPickerOpen = false; previewExpanded = false;
    dialog.querySelector('#ktSearch').value = '';
    if (!dialog.open) dialog.showModal();
    renderAll(true, { recordId: options.recordId, fileId: options.fileId });
  }

  document.addEventListener('workspace-records-changed', () => {
    if (!dialog?.open) return;
    if (window.DoNoteKnowledgeBoards?.isInternalCommit?.() || window.DoNoteMindBraidHost?.isInternalCommit?.()) return;
    if (mode === 'mindbraid') { window.DoNoteKnowledgeBoards?.refreshMindBraidActiveSource?.(); return; }
    const active = document.activeElement;
    if (active && dialog.contains(active) && active.matches?.('input, textarea, [contenteditable="true"]')) {
      pendingExternalRefresh = true;
      return;
    }
    refresh(false);
  });
  window.DoNoteKnowledgeTree = { open, close: () => dialog?.close(), refresh };
})();
