/**
 * [INPUT]: 依赖 window.DoNoteKnowledgeData、activeProfile、records、put、commitState、showDetail、openResource、openDropTriageWithFiles。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgeTree（open、close、refresh），提供双模态「思维树 / 关系图」画布、节点折叠、缩放平移、右侧检查器与在线关联。
 * [POS]: 「知识脉络 · 思维树工作台」交互与渲染层，承接左侧栏全局入口与记录详情页直达入口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const KIND_META = [
    { id: 'doc', label: 'MD/笔记', color: '#2563eb' },
    { id: 'literature', label: '文献', color: '#7c3aed' },
    { id: 'media', label: '视频', color: '#d96b43' },
    { id: 'web', label: '网站', color: '#0d9488' },
    { id: 'issue', label: '问题', color: '#dc2626' },
    { id: 'ghost', label: '待导入', color: '#64748b' }
  ];

  let dialog = null;
  let graph = null;
  let currentLayout = null;
  let mode = 'tree'; // 'tree' | 'graph'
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
  let contextMenu = null;

  function posStorageKey() {
    const pid = activeProfile()?.id || 'default';
    return 'donote-kt-pos:' + pid + ':' + mode + ':' + (mode === 'tree' ? (rootId || 'root') : 'global');
  }

  function loadCustomPositions() {
    customPositions = new Map();
    try {
      const raw = JSON.parse(localStorage.getItem(posStorageKey()) || '{}');
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) customPositions.set(k, { x: v.x, y: v.y });
        }
      }
    } catch {}
  }

  function saveCustomPositions() {
    try {
      if (!customPositions.size) localStorage.removeItem(posStorageKey());
      else localStorage.setItem(posStorageKey(), JSON.stringify(Object.fromEntries(customPositions)));
    } catch {}
    const btn = dialog?.querySelector('#ktResetLayout');
    if (btn) btn.hidden = customPositions.size === 0;
  }

  function closeContextMenu() {
    if (contextMenu) contextMenu.hidden = true;
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'knowledgeTreeDialog';
    dialog.className = 'kt-dialog';
    dialog.setAttribute('aria-labelledby', 'ktTitle');
    dialog.innerHTML =
      '<div class="kt-shell"><header class="kt-topbar"><div class="kt-brand"><span class="kt-brand-badge" aria-hidden="true">脉</span><div class="kt-brand-copy"><h2 id="ktTitle">知识脉络 · 思维树</h2><span id="ktSubtitle" class="kt-sub">正在解析关联结构…</span></div></div>' +
      '<div class="kt-controls"><div class="kt-segmented" role="tablist" aria-label="视图模式"><button type="button" id="ktModeTree" class="is-active" aria-selected="true">思维树</button><button type="button" id="ktModeGraph" aria-selected="false">关系图</button></div>' +
      '<select id="ktRootSelect" class="kt-root-select" aria-label="选择中心根节点或文件夹"></select><input type="search" id="ktSearch" class="kt-search" placeholder="定位节点…" aria-label="定位知识节点"><button type="button" id="ktToggleOrphans" class="kt-pill" hidden>隐藏孤立节点</button><button type="button" id="ktFitView" class="kt-pill" title="重置缩放并居中">居中</button><button type="button" id="ktCloseBtn" class="icon-button" aria-label="关闭知识脉络">✕</button></div></header>' +
      '<div class="kt-filterbar"><div id="ktKindPills" class="kt-kind-pills" role="group" aria-label="节点类型筛选"></div><div class="kt-zoom-tools"><button type="button" id="ktResetLayout" class="kt-mini-btn" hidden title="清除自定义拖拽坐标，恢复自动排版">重置布局</button><button type="button" id="ktExpandAll" class="kt-mini-btn">展开全部</button><button type="button" id="ktZoomOut" class="kt-mini-btn" aria-label="缩小">−</button><span id="ktZoomLabel" class="kt-zoom-label">100%</span><button type="button" id="ktZoomIn" class="kt-mini-btn" aria-label="放大">+</button></div></div>' +
      '<div class="kt-main"><div id="ktViewport" class="kt-viewport"><div id="ktStage" class="kt-stage"><svg id="ktEdges" class="kt-edges" aria-hidden="true"></svg><div id="ktNodes" class="kt-nodes"></div></div><div id="ktEmpty" class="kt-empty" hidden></div>' +
      '<div class="kt-legend" aria-hidden="true"><span><i class="kt-leg-inline"></i>正文互链</span><span><i class="kt-leg-res"></i>关联文献 / 视频</span><span><i class="kt-leg-web"></i>自动聚合外链</span><span><i class="kt-leg-ghost"></i>待导入子文档</span></div></div>' +
      '<aside id="ktInspector" class="kt-inspector" aria-label="节点详情检查器"></aside></div></div>';
    dialog.append(createContextMenu());
    document.body.append(dialog);
    bindDialogEvents();
    return dialog;
  }

  function createContextMenu() {
    contextMenu = document.createElement('div');
    contextMenu.id = 'ktContextMenu';
    contextMenu.className = 'kt-context-menu';
    contextMenu.setAttribute('role', 'menu');
    contextMenu.hidden = true;
    return contextMenu;
  }

  function applyTransform() {
    const stage = dialog?.querySelector('#ktStage');
    const label = dialog?.querySelector('#ktZoomLabel');
    if (stage) stage.style.transform = `translate(${Math.round(panX)}px, ${Math.round(panY)}px) scale(${zoom.toFixed(3)})`;
    if (label) label.textContent = Math.round(zoom * 100) + '%';
  }

  function fitCanvas() {
    const vp = dialog?.querySelector('#ktViewport');
    if (!vp || !currentLayout) return;
    const vw = vp.clientWidth || 900;
    const vh = (vp.clientHeight || 600) - 52; // 底部留出图例避让空间
    const scaleX = (vw - 48) / Math.max(1, currentLayout.width);
    const scaleY = (vh - 36) / Math.max(1, currentLayout.height);
    zoom = Math.max(0.55, Math.min(1, Math.min(scaleX, scaleY)));
    panX = Math.max(16, (vw - currentLayout.width * zoom) / 2);
    panY = Math.max(16, (vh - currentLayout.height * zoom) / 2);
    applyTransform();
  }

  function centerOnNode(nodeId) {
    const vp = dialog?.querySelector('#ktViewport');
    if (!vp || !currentLayout) return;
    const item = currentLayout.nodes.find(n => n.id === nodeId || n.renderId === nodeId);
    if (!item) return;
    const vw = vp.clientWidth || 900;
    const vh = vp.clientHeight || 600;
    panX = vw / 2 - (item.x + item.width / 2) * zoom;
    panY = vh / 2 - (item.y + item.height / 2) * zoom;
    applyTransform();
  }

  function bindDialogEvents() {
    dialog.querySelector('#ktCloseBtn').onclick = () => dialog.close();
    dialog.querySelector('#ktModeTree').onclick = () => {
      mode = 'tree';
      renderAll(true);
    };
    dialog.querySelector('#ktModeGraph').onclick = () => {
      mode = 'graph';
      renderAll(true);
    };
    dialog.querySelector('#ktRootSelect').onchange = e => {
      rootId = e.target.value || '';
      selectedId = rootId;
      collapsedIds.clear();
      linkPickerOpen = false;
      renderAll(true);
    };
    dialog.querySelector('#ktSearch').oninput = e => {
      searchQuery = e.target.value.trim().toLowerCase();
      renderCanvasOnly();
      if (searchQuery && currentLayout) {
        const hit = currentLayout.nodes.find(n => (n.node.title || '').toLowerCase().includes(searchQuery) || (n.node.sub || '').toLowerCase().includes(searchQuery));
        if (hit) {
          selectedId = hit.id;
          renderCanvasOnly();
          renderInspector();
          centerOnNode(hit.id);
        }
      }
    };
    dialog.querySelector('#ktToggleOrphans').onclick = () => {
      hideOrphans = !hideOrphans;
      renderAll(true);
    };
    dialog.querySelector('#ktFitView').onclick = fitCanvas;
    dialog.querySelector('#ktExpandAll').onclick = () => {
      collapsedIds.clear();
      renderAll(true);
    };
    dialog.querySelector('#ktResetLayout').onclick = () => {
      customPositions.clear();
      saveCustomPositions();
      renderAll(true);
      toast('已恢复自动排版布局');
    };
    dialog.addEventListener('click', ev => {
      if (!ev.target.closest('#ktContextMenu')) closeContextMenu();
    });
    dialog.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && contextMenu && !contextMenu.hidden) {
        ev.preventDefault();
        closeContextMenu();
      }
    });
    dialog.querySelector('#ktZoomIn').onclick = () => {
      zoom = Math.min(1.6, zoom + 0.12);
      applyTransform();
    };
    dialog.querySelector('#ktZoomOut').onclick = () => {
      zoom = Math.max(0.45, zoom - 0.12);
      applyTransform();
    };

    // 平移与滚轮缩放
    const vp = dialog.querySelector('#ktViewport');
    let dragging = false, startX = 0, startY = 0, origPanX = 0, origPanY = 0;
    vp.addEventListener('pointerdown', ev => {
      closeContextMenu();
      if (ev.button !== 0 || ev.target.closest('.kt-node, button, a, input, select')) return;
      dragging = true;
      startX = ev.clientX;
      startY = ev.clientY;
      origPanX = panX;
      origPanY = panY;
      vp.classList.add('is-panning');
      vp.setPointerCapture?.(ev.pointerId);
    });
    vp.addEventListener('pointermove', ev => {
      if (!dragging) return;
      panX = origPanX + (ev.clientX - startX);
      panY = origPanY + (ev.clientY - startY);
      applyTransform();
    });
    const endPan = () => {
      dragging = false;
      vp.classList.remove('is-panning');
    };
    vp.addEventListener('pointerup', endPan);
    vp.addEventListener('pointercancel', endPan);
    vp.addEventListener('wheel', ev => {
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 0.08 : -0.08;
      const nextZoom = Math.max(0.45, Math.min(1.6, zoom + delta));
      if (nextZoom === zoom) return;
      const rect = vp.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const ratio = nextZoom / zoom;
      panX = mx - (mx - panX) * ratio;
      panY = my - (my - panY) * ratio;
      zoom = nextZoom;
      applyTransform();
    }, { passive: false });
  }

  function populateRootSelect() {
    const sel = dialog.querySelector('#ktRootSelect');
    const prev = rootId;
    sel.replaceChildren();
    if (graph.hubs.length) {
      const grp = document.createElement('optgroup');
      grp.label = '推荐枢纽文档（按关联度排序）';
      for (const h of graph.hubs.slice(0, 40)) {
        const opt = document.createElement('option');
        opt.value = h.id;
        opt.textContent = (h.degree > 0 ? '[' + h.degree + '关联] ' : '') + h.title.slice(0, 36);
        grp.append(opt);
      }
      sel.append(grp);
    }
    if (graph.folderRoots.length) {
      const grp = document.createElement('optgroup');
      grp.label = '按文件夹展开课题树';
      for (const item of graph.folderRoots.slice(0, 30)) {
        const opt = document.createElement('option');
        opt.value = 'folder:' + item.folder.id;
        opt.textContent = '📁 ' + item.folder.name + ' (' + item.directCount + ')';
        grp.append(opt);
      }
      sel.append(grp);
    }
    if (!rootId || ![...sel.options].some(o => o.value === rootId)) {
      rootId = graph.hubs[0]?.id || (graph.folderRoots[0] ? 'folder:' + graph.folderRoots[0].folder.id : '');
    }
    if (prev && [...sel.options].some(o => o.value === prev)) rootId = prev;
    sel.value = rootId;
  }

  function renderKindPills() {
    const wrap = dialog.querySelector('#ktKindPills');
    wrap.replaceChildren();
    const counts = new Map();
    for (const n of graph.nodes.values()) counts.set(n.kind, (counts.get(n.kind) || 0) + 1);
    for (const meta of KIND_META) {
      const count = counts.get(meta.id) || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kt-pill' + (allowedKinds.has(meta.id) ? ' is-on' : '');
      btn.dataset.kind = meta.id;
      btn.setAttribute('aria-pressed', String(allowedKinds.has(meta.id)));
      btn.innerHTML = '<span class="kt-dot" style="background:' + meta.color + '"></span>' + esc(meta.label) + ' (' + count + ')';
      btn.onclick = () => {
        if (allowedKinds.has(meta.id) && allowedKinds.size > 1) allowedKinds.delete(meta.id);
        else allowedKinds.add(meta.id);
        renderAll(false);
      };
      wrap.append(btn);
    }
  }

  function edgeStrokeStyle(kind) {
    if (kind === 'inline' || kind === 'folder') return { color: '#2563eb', dash: '', width: '2' };
    if (kind === 'evidence' || kind === 'resource') return { color: '#7c3aed', dash: '5 4', width: '1.8' };
    if (kind === 'web') return { color: '#0d9488', dash: '2 4', width: '1.8' };
    if (kind === 'ghost') return { color: '#94a3b8', dash: '4 4', width: '1.6' };
    return { color: '#64748b', dash: '5 4', width: '1.7' };
  }

  function computeHighlightSet() {
    if (!selectedId || !currentLayout) return null;
    const set = new Set([selectedId]);
    for (const e of currentLayout.edges) {
      if (e.from.id === selectedId) set.add(e.to.id);
      if (e.to.id === selectedId) set.add(e.from.id);
    }
    if (mode === 'tree') {
      // 向上追溯到根，保证整条脉络清晰高亮
      const byId = new Map(currentLayout.nodes.map(n => [n.id, n]));
      let cur = byId.get(selectedId);
      let guard = 0;
      while (cur && cur.parentId && guard++ < 12) {
        set.add(cur.parentId);
        cur = byId.get(cur.parentId);
      }
    }
    return set;
  }

  function openNodeTarget(nodeData) {
    if (!nodeData) return;
    if (nodeData.kind === 'ghost') {
      dialog.close();
      if (typeof window.openDropTriageWithFiles === 'function') window.openDropTriageWithFiles([]);
      else $('existingFileInput')?.click();
      return;
    }
    if (nodeData.isExternalWeb && nodeData.urls?.[0]?.href) {
      window.open(nodeData.urls[0].href, '_blank', 'noopener,noreferrer');
      return;
    }
    if (nodeData.record) {
      dialog.close();
      if (nodeData.record.type === 'resource' && (nodeData.kind === 'literature' || nodeData.kind === 'media' || nodeData.kind === 'web')) {
        void openResource(nodeData.record.id);
      } else {
        showDetail(nodeData.record.id);
      }
    }
  }

  function updateEdgesSvg() {
    const svgEl = dialog?.querySelector('#ktEdges');
    if (!svgEl || !currentLayout) return;
    const hl = computeHighlightSet();
    const edgeMarkup = [];
    for (const e of currentLayout.edges) {
      const style = edgeStrokeStyle(e.kind);
      const isHot = !hl || (hl.has(e.from.id) && hl.has(e.to.id));
      const opacity = isHot ? '0.92' : '0.22';
      const sw = isHot && hl ? String(Number(style.width) + 0.5) : style.width;
      const dash = style.dash ? ` stroke-dasharray="${style.dash}"` : '';
      if (mode === 'tree') {
        const x1 = e.from.x + e.from.width;
        const y1 = e.from.y + e.from.height / 2;
        const x2 = e.to.x;
        const y2 = e.to.y + e.to.height / 2;
        const mx = Math.round((x1 + x2) / 2);
        edgeMarkup.push(`<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${style.color}" stroke-width="${sw}" opacity="${opacity}"${dash}/>`);
      } else {
        const x1 = Math.round(e.from.x + e.from.width / 2);
        const y1 = Math.round(e.from.y + e.from.height / 2);
        const x2 = Math.round(e.to.x + e.to.width / 2);
        const y2 = Math.round(e.to.y + e.to.height / 2);
        edgeMarkup.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${style.color}" stroke-width="${sw}" opacity="${opacity}"${dash}/>`);
      }
    }
    svgEl.innerHTML = edgeMarkup.join('');
  }

  function showNodeContextMenu(ev, item) {
    if (!contextMenu) return;
    const n = item.node;
    const posKey = item.renderId || item.id;
    const actions = [];
    if (n.record) {
      actions.push({ label: '打开阅读详情', run: () => openNodeTarget(n) });
      if (n.id !== rootId) actions.push({ label: '设为中心根节点', run: () => { rootId = n.id; mode = 'tree'; collapsedIds.clear(); renderAll(true); } });
      actions.push({ label: '+ 关联文档 / 文献', run: () => { selectedId = item.id; linkPickerOpen = true; renderCanvasOnly(); renderInspector(); } });
    } else if (n.kind === 'ghost') actions.push({ label: '导入补齐此文档', run: () => openNodeTarget(n) });
    else if (n.isExternalWeb && n.urls?.[0]) actions.push({ label: '访问主网站 ↗', run: () => openNodeTarget(n) });
    if (mode === 'tree' && (item.children?.length > 0 || item.hiddenChildrenCount > 0)) {
      const collapsed = collapsedIds.has(item.id);
      actions.push({ label: collapsed ? '展开分支' : '收起分支', run: () => { if (collapsed) collapsedIds.delete(item.id); else collapsedIds.add(item.id); renderAll(false); } });
    }
    actions.push({ label: n.isExternalWeb && n.urls?.[0] ? '复制网址' : '复制标题', run: () => { const text = n.isExternalWeb && n.urls?.[0] ? n.urls[0].href : n.title; navigator.clipboard?.writeText?.(text).catch(() => {}); toast('已复制：' + text.slice(0, 40)); } });
    if (customPositions.has(posKey)) actions.push({ label: '重置此节点位置', run: () => { customPositions.delete(posKey); saveCustomPositions(); renderAll(false); } });
    contextMenu.replaceChildren();
    for (const act of actions) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.setAttribute('role', 'menuitem'); btn.textContent = act.label;
      btn.onclick = () => { closeContextMenu(); act.run(); };
      contextMenu.append(btn);
    }
    contextMenu.hidden = false;
    contextMenu.style.left = Math.max(8, Math.min(ev.clientX, window.innerWidth - (contextMenu.offsetWidth || 170) - 12)) + 'px';
    contextMenu.style.top = Math.max(8, Math.min(ev.clientY, window.innerHeight - (contextMenu.offsetHeight || 160) - 12)) + 'px';
  }

  function renderCanvasOnly() {
    const stage = dialog.querySelector('#ktStage');
    const svgEl = dialog.querySelector('#ktEdges');
    const nodesEl = dialog.querySelector('#ktNodes');
    const emptyEl = dialog.querySelector('#ktEmpty');
    if (!currentLayout || !currentLayout.nodes.length) {
      svgEl.innerHTML = '';
      nodesEl.replaceChildren();
      emptyEl.hidden = false;
      emptyEl.innerHTML = '<strong>当前筛选条件下暂无可展示的知识节点</strong><span>可勾选更多类型胶囊，或先导入关联的 Markdown 与文献资料</span>';
      return;
    }
    emptyEl.hidden = true;
    stage.style.width = currentLayout.width + 'px';
    stage.style.height = currentLayout.height + 'px';
    svgEl.setAttribute('viewBox', `0 0 ${currentLayout.width} ${currentLayout.height}`);
    svgEl.setAttribute('width', String(currentLayout.width));
    svgEl.setAttribute('height', String(currentLayout.height));

    const hl = computeHighlightSet();
    updateEdgesSvg();

    nodesEl.replaceChildren();
    for (const item of currentLayout.nodes) {
      const n = item.node;
      const card = document.createElement('div');
      const isSelected = item.id === selectedId;
      const isRoot = mode === 'tree' && item.depth === 0;
      const isDim = hl && !hl.has(item.id);
      const isMatch = searchQuery && ((n.title || '').toLowerCase().includes(searchQuery) || (n.sub || '').toLowerCase().includes(searchQuery));
      card.className = 'kt-node kt-kind-' + n.kind +
        (isRoot ? ' is-root' : '') +
        (isSelected ? ' is-selected' : '') +
        (isDim ? ' is-dim' : '') +
        (isMatch ? ' is-match' : '');
      card.style.left = item.x + 'px';
      card.style.top = item.y + 'px';
      card.style.width = item.width + 'px';
      card.dataset.nodeId = item.id;
      card.tabIndex = 0;

      const rightChips = [];
      if (isRoot) rightChips.push('<span class="kt-mini-tag">根</span>');
      else if (n.citedByCount >= 2 && n.kind !== 'doc') rightChips.push('<span class="kt-mini-tag is-shared">被 ' + n.citedByCount + ' 篇引用</span>');
      else if (item.backLinkCount > 0) rightChips.push('<span class="kt-mini-tag">↩ 回链</span>');

      card.innerHTML =
        '<div class="kt-node-top">' +
          '<span class="kt-type-badge kt-b-' + n.kind + '">' + esc(n.badge) + '</span>' +
          rightChips.join('') +
        '</div>' +
        '<div class="kt-node-title">' + esc(n.title) + '</div>' +
        (n.sub ? '<div class="kt-node-sub">' + esc(n.sub) + '</div>' : '');

      // 节点自由拖拽摆放（超过 4px 才触发拖拽，不影响点击与双击）
      let dragMoved = false;
      card.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || ev.target.closest('.kt-collapse-btn')) return;
        closeContextMenu();
        ev.stopPropagation();
        dragMoved = false;
        const sx = ev.clientX, sy = ev.clientY, ox = item.x, oy = item.y;
        const onMove = mv => {
          const dx = (mv.clientX - sx) / zoom;
          const dy = (mv.clientY - sy) / zoom;
          if (!dragMoved && Math.hypot(mv.clientX - sx, mv.clientY - sy) < 4) return;
          dragMoved = true;
          card.classList.add('is-dragging');
          item.x = Math.max(8, Math.round(ox + dx));
          item.y = Math.max(8, Math.round(oy + dy));
          card.style.left = item.x + 'px';
          card.style.top = item.y + 'px';
          updateEdgesSvg();
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          card.classList.remove('is-dragging');
          if (dragMoved) {
            customPositions.set(item.renderId || item.id, { x: item.x, y: item.y });
            saveCustomPositions();
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      card.onclick = ev => {
        if (dragMoved || ev.target.closest('.kt-collapse-btn')) { dragMoved = false; return; }
        if (selectedId !== item.id) previewExpanded = false;
        selectedId = item.id;
        linkPickerOpen = false;
        renderCanvasOnly();
        renderInspector();
      };
      card.ondblclick = () => openNodeTarget(n);
      card.oncontextmenu = ev => {
        ev.preventDefault();
        ev.stopPropagation();
        selectedId = item.id;
        renderCanvasOnly();
        renderInspector();
        showNodeContextMenu(ev, item);
      };

      if (mode === 'tree' && (item.children?.length > 0 || item.hiddenChildrenCount > 0)) {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'kt-collapse-btn';
        const isCollapsed = collapsedIds.has(item.id);
        toggleBtn.textContent = isCollapsed ? '+' + item.hiddenChildrenCount : '−';
        toggleBtn.title = isCollapsed ? '展开 ' + item.hiddenChildrenCount + ' 个分支' : '收起分支';
        toggleBtn.onclick = ev => {
          ev.stopPropagation();
          if (collapsedIds.has(item.id)) collapsedIds.delete(item.id);
          else collapsedIds.add(item.id);
          renderAll(false);
        };
        card.append(toggleBtn);
      }
      nodesEl.append(card);
    }
  }

  async function linkRecordToTarget(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const next = structuredClone(appState);
    const p = next.profiles.find(item => item.id === next.activeId);
    const src = p.records.find(r => r.id === sourceId);
    const dst = p.records.find(r => r.id === targetId);
    if (!src || !dst) return;
    if (dst.type === 'resource') {
      const cur = Array.isArray(src.relatedResources) ? src.relatedResources : [];
      if (!cur.includes(dst.id)) src.relatedResources = [...cur, dst.id].slice(0, 100);
    } else {
      const sLinks = Array.isArray(src.researchLinks) ? src.researchLinks : [];
      if (!sLinks.includes(dst.id)) src.researchLinks = [...sLinks, dst.id].slice(0, 100);
      const dLinks = Array.isArray(dst.researchLinks) ? dst.researchLinks : [];
      if (!dLinks.includes(src.id)) dst.researchLinks = [...dLinks, src.id].slice(0, 100);
    }
    src.updatedAt = new Date().toISOString();
    await commitState(next);
    toast('已建立关联：' + src.title + ' ↔ ' + dst.title);
    linkPickerOpen = false;
    refresh(false);
  }

  async function unlinkRecordFromTarget(sourceId, targetId) {
    if (!sourceId || !targetId) return;
    const next = structuredClone(appState);
    const p = next.profiles.find(item => item.id === next.activeId);
    const src = p.records.find(r => r.id === sourceId);
    const dst = p.records.find(r => r.id === targetId);
    if (!src) return;
    if (Array.isArray(src.relatedResources)) src.relatedResources = src.relatedResources.filter(id => id !== targetId);
    if (Array.isArray(src.researchLinks)) src.researchLinks = src.researchLinks.filter(id => id !== targetId);
    if (dst && Array.isArray(dst.researchLinks)) dst.researchLinks = dst.researchLinks.filter(id => id !== sourceId);
    src.updatedAt = new Date().toISOString();
    await commitState(next);
    toast('已解除关联');
    refresh(false);
  }

  function renderInspector() {
    const panel = dialog.querySelector('#ktInspector');
    if (!panel || !window.DoNoteKnowledgeInspector) return;
    window.DoNoteKnowledgeInspector.render(panel, {
      graph,
      currentLayout,
      selectedId,
      rootId,
      linkPickerOpen,
      previewExpanded,
      callbacks: {
        onOpenNode: openNodeTarget,
        onSetRoot: id => {
          rootId = id;
          mode = 'tree';
          previewExpanded = false;
          collapsedIds.clear();
          renderAll(true);
        },
        onFocusNode: id => {
          if (selectedId !== id) previewExpanded = false;
          selectedId = id;
          renderCanvasOnly();
          renderInspector();
          centerOnNode(id);
        },
        onLink: (srcId, dstId) => void linkRecordToTarget(srcId, dstId),
        onUnlink: (srcId, dstId) => void unlinkRecordFromTarget(srcId, dstId),
        onToggleLinkPicker: () => {
          linkPickerOpen = !linkPickerOpen;
          renderInspector();
        },
        onTogglePreviewExpand: () => {
          previewExpanded = !previewExpanded;
          renderInspector();
        }
      }
    });
  }

  function renderAll(shouldFit = false) {
    if (!dialog || !graph) return;
    dialog.querySelector('#ktModeTree').classList.toggle('is-active', mode === 'tree');
    dialog.querySelector('#ktModeTree').setAttribute('aria-selected', String(mode === 'tree'));
    dialog.querySelector('#ktModeGraph').classList.toggle('is-active', mode === 'graph');
    dialog.querySelector('#ktModeGraph').setAttribute('aria-selected', String(mode === 'graph'));
    const orphanBtn = dialog.querySelector('#ktToggleOrphans');
    orphanBtn.hidden = mode !== 'graph';
    orphanBtn.classList.toggle('is-on', hideOrphans);
    dialog.querySelector('#ktExpandAll').hidden = mode !== 'tree';

    populateRootSelect();
    renderKindPills();

    if (mode === 'tree') {
      currentLayout = window.DoNoteKnowledgeData.buildMindTree(graph, rootId, { allowedKinds, collapsedIds });
      if (!selectedId || (!currentLayout.nodes.some(n => n.id === selectedId) && currentLayout.root)) {
        selectedId = currentLayout.root?.id || '';
      }
      const rootTitle = currentLayout.root?.node?.title || '未选择';
      dialog.querySelector('#ktSubtitle').textContent = '根节点：' + rootTitle + ' · 当前视图 ' + currentLayout.nodes.length + ' 个节点';
    } else {
      currentLayout = window.DoNoteKnowledgeData.buildClusterGraphLayout(graph, { allowedKinds, hideOrphans, rootId });
      dialog.querySelector('#ktSubtitle').textContent = '全局关系网络 · 共 ' + currentLayout.nodes.length + ' 个节点，' + currentLayout.edges.length + ' 条连线';
    }

    loadCustomPositions();
    for (const item of currentLayout.nodes) {
      const saved = customPositions.get(item.renderId || item.id);
      if (saved) {
        item.x = saved.x;
        item.y = saved.y;
        currentLayout.width = Math.max(currentLayout.width, item.x + item.width + 60);
        currentLayout.height = Math.max(currentLayout.height, item.y + item.height + 60);
      }
    }
    const resetBtn = dialog.querySelector('#ktResetLayout');
    if (resetBtn) resetBtn.hidden = customPositions.size === 0;

    renderCanvasOnly();
    renderInspector();
    if (shouldFit) requestAnimationFrame(fitCanvas);
  }

  function refresh(shouldFit = false) {
    if (!dialog?.open || !window.DoNoteKnowledgeData) return;
    graph = window.DoNoteKnowledgeData.buildKnowledgeGraph(activeProfile());
    renderAll(shouldFit);
  }

  function open(options = {}) {
    if (typeof ensureReady === 'function' && !ensureReady()) return;
    if (!window.DoNoteKnowledgeData) return;
    ensureDialog();
    graph = window.DoNoteKnowledgeData.buildKnowledgeGraph(activeProfile());
    mode = options.mode === 'graph' ? 'graph' : 'tree';
    rootId = options.rootId || graph.hubs[0]?.id || '';
    selectedId = rootId;
    searchQuery = '';
    collapsedIds.clear();
    linkPickerOpen = false;
    previewExpanded = false;
    dialog.querySelector('#ktSearch').value = '';
    if (!dialog.open) dialog.showModal();
    renderAll(true);
  }

  document.addEventListener('workspace-records-changed', () => {
    if (dialog?.open) refresh(false);
  });

  window.DoNoteKnowledgeTree = { open, close: () => dialog?.close(), refresh };
})();
