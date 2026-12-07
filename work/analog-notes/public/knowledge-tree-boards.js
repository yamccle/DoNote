/**
 * [INPUT]: 依赖 appState、ready、activeProfile、records、commitState、esc、toast。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgeBoards（防重绘竞态持久化、30步撤销/重做栈、自定义思维导图 CRUD、新建导图与拉入已有文档弹窗、画布便签删除）。
 * [POS]: 「知识脉络 · 思维树工作台」画布状态、历史栈与自定义导图管理层，与 UI 渲染层解耦以保证各模块 <= 800 行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const MAX_HISTORY = 30;
  let boardSaveTimer = null;
  let internalCommitDepth = 0;
  const historyByScope = new Map(); // scopeKey -> { undo: [], redo: [] }

  function ensureProfileBoards(p) {
    if (!p) return { positions: {}, groups: {}, extras: {}, shortcuts: {}, customMaps: [] };
    if (!p.knowledgeBoards || typeof p.knowledgeBoards !== 'object') {
      p.knowledgeBoards = { positions: {}, groups: {}, extras: {}, shortcuts: {}, customMaps: [] };
    }
    p.knowledgeBoards.positions ??= {};
    p.knowledgeBoards.groups ??= {};
    p.knowledgeBoards.extras ??= {};
    p.knowledgeBoards.shortcuts ??= {};
    if (!Array.isArray(p.knowledgeBoards.customMaps)) p.knowledgeBoards.customMaps = [];
    return p.knowledgeBoards;
  }

  function isInternalCommit() { return internalCommitDepth > 0; }

  const pendingMutators = [];
  function schedulePersistBoards(mutator) {
    const live = activeProfile?.();
    if (!live) return;
    mutator(ensureProfileBoards(live));
    pendingMutators.push(mutator);
    clearTimeout(boardSaveTimer);
    boardSaveTimer = setTimeout(async () => {
      if (typeof appState === 'undefined' || !ready) return;
      const batch = pendingMutators.splice(0, pendingMutators.length);
      if (!batch.length) return;
      internalCommitDepth++;
      try {
        const next = structuredClone(appState);
        const p = next.profiles.find(x => x.id === next.activeId);
        const kb = ensureProfileBoards(p);
        for (const fn of batch) fn(kb);
        await commitState(next);
      } catch {} finally {
        setTimeout(() => { internalCommitDepth = Math.max(0, internalCommitDepth - 1); }, 30);
      }
    }, 240);
  }

  // --- 30 步撤销 / 重做栈 ---
  function getScopeHistory(scopeKey) {
    if (!historyByScope.has(scopeKey)) historyByScope.set(scopeKey, { undo: [], redo: [] });
    return historyByScope.get(scopeKey);
  }

  function pushUndo(scopeKey, snapshot) {
    if (!scopeKey || !snapshot) return;
    const h = getScopeHistory(scopeKey);
    h.undo.push(structuredClone(snapshot));
    if (h.undo.length > MAX_HISTORY) h.undo.shift();
    h.redo.length = 0;
  }

  function undo(scopeKey, currentSnapshot) {
    const h = getScopeHistory(scopeKey);
    if (!h.undo.length) return null;
    if (currentSnapshot) {
      h.redo.push(structuredClone(currentSnapshot));
      if (h.redo.length > MAX_HISTORY) h.redo.shift();
    }
    return h.undo.pop();
  }

  function redo(scopeKey, currentSnapshot) {
    const h = getScopeHistory(scopeKey);
    if (!h.redo.length) return null;
    if (currentSnapshot) {
      h.undo.push(structuredClone(currentSnapshot));
      if (h.undo.length > MAX_HISTORY) h.undo.shift();
    }
    return h.redo.pop();
  }

  function historyCounts(scopeKey) {
    const h = getScopeHistory(scopeKey);
    return { undo: h.undo.length, redo: h.redo.length };
  }

  // --- 自定义思维导图 CRUD ---
  function listCustomMaps() {
    const kb = ensureProfileBoards(activeProfile?.());
    return kb.customMaps.filter(m => m && m.id && m.title);
  }

  function getCustomMap(mapId) {
    const rawId = String(mapId || '').replace(/^map:/, '');
    return listCustomMaps().find(m => m.id === rawId) || null;
  }

  function createCustomMap(title, initialNodeIds = []) {
    const cleanTitle = String(title || '').trim() || '未命名思维导图';
    const now = new Date().toISOString();
    const mapObj = {
      id: 'm-' + crypto.randomUUID().slice(0, 8),
      title: cleanTitle.slice(0, 80),
      nodeIds: [...new Set((initialNodeIds || []).filter(Boolean))],
      createdAt: now,
      updatedAt: now
    };
    schedulePersistBoards(kb => {
      kb.customMaps = [...(kb.customMaps || []).filter(m => m.id !== mapObj.id), structuredClone(mapObj)];
    });
    return mapObj;
  }

  function updateCustomMap(mapId, patch) {
    const rawId = String(mapId || '').replace(/^map:/, '');
    let updated = null;
    schedulePersistBoards(kb => {
      const idx = (kb.customMaps || []).findIndex(m => m.id === rawId);
      if (idx < 0) return;
      kb.customMaps[idx] = { ...kb.customMaps[idx], ...patch, updatedAt: new Date().toISOString() };
      updated = structuredClone(kb.customMaps[idx]);
    });
    return updated;
  }

  function deleteCustomMap(mapId) {
    const rawId = String(mapId || '').replace(/^map:/, '');
    schedulePersistBoards(kb => {
      kb.customMaps = (kb.customMaps || []).filter(m => m.id !== rawId);
    });
  }

  function addNodesToCustomMap(mapId, recordIds) {
    const cur = getCustomMap(mapId);
    if (!cur) return null;
    const merged = [...new Set([...(cur.nodeIds || []), ...(recordIds || []).filter(Boolean)])];
    return updateCustomMap(cur.id, { nodeIds: merged });
  }

  function removeNodeFromCustomMap(mapId, recordId) {
    const cur = getCustomMap(mapId);
    if (!cur) return null;
    return updateCustomMap(cur.id, { nodeIds: (cur.nodeIds || []).filter(id => id !== recordId) });
  }

  // --- 删除画布便签 / 图片夹记录 ---
  async function deleteCanvasRecord(recId) {
    if (!recId || typeof appState === 'undefined' || !ready) return false;
    const next = structuredClone(appState);
    const p = next.profiles.find(x => x.id === next.activeId);
    if (!p) return false;
    const beforeLen = p.records.length;
    p.records = p.records.filter(r => r.id !== recId);
    if (p.records.length === beforeLen) return false;
    for (const r of p.records) {
      if (Array.isArray(r.researchLinks)) r.researchLinks = r.researchLinks.filter(id => id !== recId);
      if (Array.isArray(r.relatedResources)) r.relatedResources = r.relatedResources.filter(id => id !== recId);
    }
    const kb = ensureProfileBoards(p);
    for (const k of Object.keys(kb.extras || {})) {
      kb.extras[k] = (kb.extras[k] || []).filter(id => id !== recId);
    }
    for (const m of (kb.customMaps || [])) {
      if (Array.isArray(m.nodeIds)) m.nodeIds = m.nodeIds.filter(id => id !== recId);
    }
    await commitState(next);
    return true;
  }

  // --- 新建思维导图 / 拉入已有文档浮层 ---
  function ensurePopover(dialog, id) {
    dialog.querySelectorAll('.kt-board-pop').forEach(el => { if (el.id !== id) el.hidden = true; });
    let pop = dialog.querySelector('#' + id);
    if (!pop) {
      pop = document.createElement('div');
      pop.id = id;
      pop.className = 'kt-board-pop';
      pop.hidden = true;
      dialog.append(pop);
    }
    return pop;
  }

  function renderRecordCandidates(listEl, graph, excludeSet, query, selectedSet, onChange) {
    const q = (query || '').trim().toLowerCase();
    const candidates = [...(graph?.nodes?.values() || [])]
      .filter(n => n.record && !excludeSet.has(n.id))
      .filter(n => !q || (n.title || '').toLowerCase().includes(q) || (n.sub || '').toLowerCase().includes(q) || (n.badge || '').toLowerCase().includes(q))
      .slice(0, 60);
    if (!candidates.length) {
      listEl.innerHTML = '<p class="kt-sc-hint">未找到匹配的库内文档</p>';
      return;
    }
    listEl.innerHTML = candidates.map(n => {
      const checked = selectedSet.has(n.id) ? ' checked' : '';
      return '<label class="kt-pick-row">' +
        '<input type="checkbox" value="' + esc(n.id) + '"' + checked + '>' +
        '<span class="kt-type-badge kt-b-' + n.kind + '">' + esc(n.badge) + '</span>' +
        '<span class="kt-pick-title">' + esc(n.title) + '</span>' +
      '</label>';
    }).join('');
    listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => {
      cb.onchange = () => {
        if (cb.checked) selectedSet.add(cb.value);
        else selectedSet.delete(cb.value);
        onChange();
      };
    });
  }

  function openNewMapPopover(dialog, graph, onCreated) {
    const pop = ensurePopover(dialog, 'ktNewMapPop');
    if (!pop.hidden) { pop.hidden = true; return; }
    const picked = new Set();
    pop.innerHTML =
      '<div class="kt-sc-head"><strong>新建自定义思维导图</strong><button type="button" class="icon-button" id="ktNmClose" aria-label="关闭">✕</button></div>' +
      '<p class="kt-sc-hint">创建独立画布，自由拉入库中任意无关联的文档并拖线建立关系。</p>' +
      '<input type="text" id="ktNmTitle" class="kt-board-input" maxlength="80" placeholder="输入导图名称，如：PLL 相噪专题梳理…">' +
      '<input type="search" id="ktNmSearch" class="kt-board-input" placeholder="可选：搜索并勾选要初始放入的文档…">' +
      '<div id="ktNmList" class="kt-pick-list"></div>' +
      '<div class="kt-sc-foot"><span id="ktNmCount" class="kt-sc-hint">已选 0 篇（可先建空白导图）</span><button type="button" class="primary kt-btn" id="ktNmCreate">创建导图</button></div>';
    pop.hidden = false;
    const titleInput = pop.querySelector('#ktNmTitle');
    const searchInput = pop.querySelector('#ktNmSearch');
    const listEl = pop.querySelector('#ktNmList');
    const countEl = pop.querySelector('#ktNmCount');
    const updateCount = () => { countEl.textContent = picked.size ? '已选 ' + picked.size + ' 篇初始文档' : '已选 0 篇（可先建空白导图）'; };
    renderRecordCandidates(listEl, graph, new Set(), '', picked, updateCount);
    searchInput.oninput = () => renderRecordCandidates(listEl, graph, new Set(), searchInput.value, picked, updateCount);
    pop.querySelector('#ktNmClose').onclick = () => { pop.hidden = true; };
    const submit = () => {
      const title = titleInput.value.trim() || ('自定义导图 ' + new Date().toLocaleDateString('zh-CN'));
      const created = createCustomMap(title, [...picked]);
      pop.hidden = true;
      onCreated(created);
    };
    pop.querySelector('#ktNmCreate').onclick = submit;
    titleInput.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } };
    titleInput.focus();
  }

  function openAddDocsPopover(dialog, graph, existingIds, onConfirm) {
    const pop = ensurePopover(dialog, 'ktAddDocsPop');
    if (!pop.hidden) { pop.hidden = true; return; }
    const excludeSet = new Set(existingIds || []);
    const picked = new Set();
    pop.innerHTML =
      '<div class="kt-sc-head"><strong>拉入已有文档到当前画布</strong><button type="button" class="icon-button" id="ktAdClose" aria-label="关闭">✕</button></div>' +
      '<p class="kt-sc-hint">勾选任意原本无关联的文档放入画布，再用节点右侧「+」把手拖线建立真实关联。</p>' +
      '<input type="search" id="ktAdSearch" class="kt-board-input" placeholder="按标题、标签或类型搜索文档 / PDF / 视频…">' +
      '<div id="ktAdList" class="kt-pick-list"></div>' +
      '<div class="kt-sc-foot"><span id="ktAdCount" class="kt-sc-hint">已选 0 篇</span><button type="button" class="primary kt-btn" id="ktAdApply" disabled>添加到画布</button></div>';
    pop.hidden = false;
    const searchInput = pop.querySelector('#ktAdSearch');
    const listEl = pop.querySelector('#ktAdList');
    const countEl = pop.querySelector('#ktAdCount');
    const applyBtn = pop.querySelector('#ktAdApply');
    const updateCount = () => {
      countEl.textContent = '已选 ' + picked.size + ' 篇';
      applyBtn.disabled = picked.size === 0;
    };
    renderRecordCandidates(listEl, graph, excludeSet, '', picked, updateCount);
    searchInput.oninput = () => renderRecordCandidates(listEl, graph, excludeSet, searchInput.value, picked, updateCount);
    pop.querySelector('#ktAdClose').onclick = () => { pop.hidden = true; };
    applyBtn.onclick = () => {
      const ids = [...picked];
      pop.hidden = true;
      if (ids.length) onConfirm(ids);
    };
    searchInput.focus();
  }

  // --- 画布骨架、根选择器、当前视图筛选胶囊、SVG 连线与卡片缩略图 ---
  function buildDialogMarkup() {
    return (
      '<div class="kt-shell"><header class="kt-topbar"><div class="kt-brand"><span class="kt-brand-badge" aria-hidden="true">脉</span><div class="kt-brand-copy"><h2 id="ktTitle">知识脉络 · 思维树</h2><span id="ktSubtitle" class="kt-sub">正在解析关联结构…</span></div></div>' +
      '<div class="kt-controls"><div class="kt-segmented" role="tablist" aria-label="视图模式"><button type="button" id="ktModeTree" class="is-active" aria-selected="true">思维树</button><button type="button" id="ktModeGraph" aria-selected="false">关系图</button><button type="button" id="ktModeMindBraid" aria-selected="false">MD 导图</button></div>' +
      '<button type="button" id="ktDirectionBtn" class="kt-pill" title="切换向右展开 / 左右平衡导图">向右导图</button>' +
      '<select id="ktRootSelect" class="kt-root-select" aria-label="选择思维导图、推荐枢纽或文件夹"></select>' +
      '<button type="button" id="ktNewMapBtn" class="kt-pill kt-pill-accent" title="新建自定义思维导图，自由拉入无关联文档">+ 新建导图</button>' +
      '<button type="button" id="ktDeleteMapBtn" class="kt-pill kt-btn-danger" hidden title="删除当前自定义思维导图（不删除原文档）">删除导图</button>' +
      '<input type="search" id="ktSearch" class="kt-search" placeholder="定位节点…" aria-label="定位知识节点">' +
      '<button type="button" id="ktToggleOrphans" class="kt-pill" hidden>隐藏孤立节点</button><button type="button" id="ktFitView" class="kt-pill" title="重置缩放并居中">居中</button>' +
      '<button type="button" id="ktSendStudioTop" class="kt-pill kt-pill-studio" title="将当前选中分支或整棵树送入研究工坊分析">✦ 送入工坊</button>' +
      '<button type="button" id="ktExportBtn" class="kt-pill" title="导出高清 PNG 图片">导出</button><button type="button" id="ktShortcutsBtn" class="kt-pill" title="自定义快捷键">⌨ 快捷键</button>' +
      '<button type="button" id="ktToggleFullscreen" class="kt-pill" title="切换全屏 / 窗口模式">窗口化</button><button type="button" id="ktCloseBtn" class="icon-button" aria-label="关闭知识脉络">✕</button></div></header>' +
      '<div class="kt-filterbar"><div id="ktKindPills" class="kt-kind-pills" role="group" aria-label="当前视图节点类型筛选"></div><div class="kt-zoom-tools">' +
      '<button type="button" id="ktUndoBtn" class="kt-mini-btn" disabled title="撤销 (Ctrl+Z)">↶ 撤销</button><button type="button" id="ktRedoBtn" class="kt-mini-btn" disabled title="重做 (Ctrl+Y)">↷ 重做</button>' +
      '<button type="button" id="ktAddDocsBtn" class="kt-mini-btn" title="从库中搜索并拉入任意已有文档到当前画布">+ 拉入文档</button>' +
      '<button type="button" id="ktAddTextBtn" class="kt-mini-btn" title="在画布添加可检索文本框">+ 文本框</button><button type="button" id="ktAddImgBtn" class="kt-mini-btn" title="插入单张图片或图片夹">+ 图片/夹</button><button type="button" id="ktAddGroupBtn" class="kt-mini-btn" title="新建可联动分组框">+ 分组框</button>' +
      '<button type="button" id="ktResetLayout" class="kt-mini-btn" hidden title="清除自定义拖拽坐标，恢复自动排版">重置布局</button><button type="button" id="ktExpandAll" class="kt-mini-btn">展开全部</button>' +
      '<button type="button" id="ktZoomOut" class="kt-mini-btn" aria-label="缩小">−</button><span id="ktZoomLabel" class="kt-zoom-label">100%</span><button type="button" id="ktZoomIn" class="kt-mini-btn" aria-label="放大">+</button></div></div>' +
      '<div class="kt-main"><div id="ktViewport" class="kt-viewport"><div id="ktStage" class="kt-stage"><div id="ktGroups" class="kt-groups"></div><svg id="ktEdges" class="kt-edges" aria-hidden="true"></svg><div id="ktNodes" class="kt-nodes"></div></div>' +
      '<div id="ktEmpty" class="kt-empty" hidden></div><div id="ktMinimap" class="kt-minimap" hidden aria-label="画布迷你地图"></div>' +
      '<div class="kt-legend" aria-hidden="true"><span><i class="kt-leg-inline"></i>正文互链</span><span><i class="kt-leg-res"></i>关联文献 / 视频</span><span><i class="kt-leg-web"></i>自动聚合外链</span><span><i class="kt-leg-ghost"></i>待导入子文档</span></div></div>' +
      '<aside id="ktInspector" class="kt-inspector" aria-label="节点详情检查器"></aside></div>' +
      '<div id="ktMindBraidMount" class="kt-mindbraid-mount" hidden></div>' +
      '<input type="file" id="ktImagePicker" class="kt-sr-file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple tabindex="-1"></div>'
    );
  }

  function populateRootSelect(sel, graph, currentRootId) {
    sel.replaceChildren();
    const customMaps = listCustomMaps();
    if (customMaps.length) {
      const grp = document.createElement('optgroup'); grp.label = '我的自定义思维导图';
      for (const m of customMaps) {
        const opt = document.createElement('option'); opt.value = 'map:' + m.id;
        opt.textContent = '🗺 ' + m.title + ' (' + (m.nodeIds?.length || 0) + ')';
        grp.append(opt);
      }
      sel.append(grp);
    }
    if (graph.hubs.length) {
      const grp = document.createElement('optgroup'); grp.label = '推荐枢纽文档（高关联优先）';
      for (const h of graph.hubs.slice(0, 30)) {
        const opt = document.createElement('option'); opt.value = h.id;
        opt.textContent = (h.degree > 0 ? '[' + h.degree + '关联] ' : '') + h.title;
        grp.append(opt);
      }
      sel.append(grp);
    }
    if (graph.folderRoots.length) {
      const grp = document.createElement('optgroup'); grp.label = '按文件夹展开课题树';
      for (const item of graph.folderRoots.slice(0, 30)) {
        const opt = document.createElement('option'); opt.value = 'folder:' + item.folder.id;
        opt.textContent = '📁 ' + item.folder.name + ' (' + item.directCount + ')';
        grp.append(opt);
      }
      sel.append(grp);
    }
    let nextRoot = currentRootId;
    if (!nextRoot || ![...sel.options].some(o => o.value === nextRoot)) {
      nextRoot = customMaps[0] ? 'map:' + customMaps[0].id : (graph.hubs[0]?.id || (graph.folderRoots[0] ? 'folder:' + graph.folderRoots[0].folder.id : ''));
    }
    sel.value = nextRoot;
    return nextRoot;
  }

  function renderKindPills(wrap, kindMeta, scopeCounts, allowedKinds, onToggle, onResetAll) {
    wrap.replaceChildren();
    const counts = scopeCounts || new Map();
    const hasOff = kindMeta.some(m => (counts.get(m.id) || 0) > 0 && !allowedKinds.has(m.id));
    if (hasOff) {
      const allBtn = document.createElement('button');
      allBtn.type = 'button'; allBtn.className = 'kt-pill'; allBtn.textContent = '全部显示';
      allBtn.onclick = onResetAll;
      wrap.append(allBtn);
    }
    for (const meta of kindMeta) {
      const cnt = counts.get(meta.id) || 0;
      const isOn = allowedKinds.has(meta.id);
      if (cnt === 0 && isOn) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kt-pill' + (isOn ? ' is-on' : ' is-off');
      btn.dataset.kind = meta.id;
      btn.setAttribute('aria-pressed', String(isOn));
      btn.innerHTML = '<span class="kt-dot" style="background:' + meta.color + '"></span>' + esc(meta.label) + (isOn ? ' (' + cnt + ')' : ' (已隐藏 ' + cnt + ')');
      btn.onclick = () => onToggle(meta.id);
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

  function buildEdgesMarkup(layout, mode, hl, tempLine) {
    const out = [];
    const curved = mode === 'tree' && !layout?.isCustomMap;
    for (const e of (layout?.edges || [])) {
      const style = edgeStrokeStyle(e.kind);
      const isHot = !hl || (hl.has(e.from.id) && hl.has(e.to.id));
      const opacity = isHot ? '0.92' : '0.22';
      const sw = isHot && hl ? String(Number(style.width) + 0.5) : style.width;
      const dash = style.dash ? ` stroke-dasharray="${style.dash}"` : '';
      if (curved) {
        const leftSide = e.side === -1 || (e.to.x + e.to.width < e.from.x);
        const x1 = leftSide ? e.from.x : e.from.x + e.from.width;
        const y1 = e.from.y + e.from.height / 2;
        const x2 = leftSide ? e.to.x + e.to.width : e.to.x;
        const y2 = e.to.y + e.to.height / 2;
        const mx = Math.round((x1 + x2) / 2);
        out.push(`<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${style.color}" stroke-width="${sw}" opacity="${opacity}"${dash}/>`);
      } else {
        out.push(`<line x1="${Math.round(e.from.x + e.from.width / 2)}" y1="${Math.round(e.from.y + e.from.height / 2)}" x2="${Math.round(e.to.x + e.to.width / 2)}" y2="${Math.round(e.to.y + e.to.height / 2)}" stroke="${style.color}" stroke-width="${sw}" opacity="${opacity}"${dash}/>`);
      }
    }
    if (tempLine) {
      const mx = Math.round((tempLine.x1 + tempLine.x2) / 2);
      out.push(`<path d="M ${tempLine.x1} ${tempLine.y1} C ${mx} ${tempLine.y1}, ${mx} ${tempLine.y2}, ${tempLine.x2} ${tempLine.y2}" fill="none" stroke="#2563eb" stroke-width="2.4" stroke-dasharray="6 4"/>`);
    }
    return out.join('');
  }

  function hydrateCardThumbnails(card, rec, thumbUrls) {
    if (!rec || typeof readBlob !== 'function') return;
    const imgs = (rec.attachments || []).filter(a => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a?.name || '')).slice(0, 4);
    if (!imgs.length || !((rec.tags || []).includes('画布图集') || imgs.length === (rec.attachments || []).length)) return;
    const strip = document.createElement('div');
    strip.className = 'kt-card-thumbs' + (imgs.length === 1 ? ' is-single' : '');
    card.append(strip);
    const pid = appState.activeId;
    imgs.forEach(att => {
      void readBlob(att.id, pid).then(blob => {
        if (!blob || !strip.isConnected) return;
        const url = URL.createObjectURL(blob);
        thumbUrls.push(url);
        const im = document.createElement('img');
        im.src = url; im.alt = att.name;
        strip.append(im);
      }).catch(() => {});
    });
  }

  let ktMindBraidCtrl = null;
  function syncMindBraidMode(dialog, active, opts = {}) {
    const crossDocSelectors = ['#ktDirectionBtn', '#ktRootSelect', '#ktNewMapBtn', '#ktDeleteMapBtn', '#ktSearch', '#ktToggleOrphans', '#ktFitView', '#ktSendStudioTop', '#ktExportBtn', '#ktShortcutsBtn'];
    const alwaysShowWhenBack = new Set(['#ktRootSelect', '#ktNewMapBtn', '#ktSearch', '#ktFitView', '#ktSendStudioTop', '#ktExportBtn', '#ktShortcutsBtn']);
    const filterBar = dialog.querySelector('.kt-filterbar');
    const mainEl = dialog.querySelector('.kt-main');
    const mountEl = dialog.querySelector('#ktMindBraidMount');
    const mbBtn = dialog.querySelector('#ktModeMindBraid');
    if (mbBtn) { mbBtn.classList.toggle('is-active', active); mbBtn.setAttribute('aria-selected', String(active)); }
    if (filterBar) filterBar.hidden = active;
    if (mainEl) mainEl.hidden = active;
    if (mountEl) mountEl.hidden = !active;
    for (const sel of crossDocSelectors) {
      const el = dialog.querySelector(sel);
      if (el && active) el.hidden = true;
      else if (el && !active && alwaysShowWhenBack.has(sel)) el.hidden = false;
    }
    if (!active) return;
    const titleEl = dialog.querySelector('#ktTitle'), subEl = dialog.querySelector('#ktSubtitle');
    if (titleEl) titleEl.textContent = '知识脉络 · Markdown 专业导图';
    if (subEl) subEl.textContent = 'MindBraid 引擎 · 双向同步 Markdown / 8 种布局 / 演说放映 / XMind 导入导出';
    if (!window.DoNoteMindBraidUI || !mountEl) return;
    const preferredSrc = opts.recordId ? window.DoNoteMindBraidHost?.resolveSourceForRecord(opts.recordId, opts.fileId) : null;
    if (!ktMindBraidCtrl) {
      ktMindBraidCtrl = window.DoNoteMindBraidUI.mount(mountEl, {
        mode: 'knowledge-tree',
        initialSource: preferredSrc,
        onBackToTree: recId => opts.onBackToTree?.(recId),
        onOpenInMdPreview: async src => {
          if (!src?.fileId || typeof readBlob !== 'function' || typeof window.DoNoteMdPreview?.openAttachment !== 'function') return;
          const rec = (typeof records !== 'undefined' ? records : []).find(r => r.id === src.recordId);
          const att = rec?.attachments?.find(a => a.id === src.fileId);
          if (!att) return;
          const blob = await readBlob(att.id, appState.activeId, { fromSync: true });
          if (blob) await window.DoNoteMdPreview.openAttachment(att, blob);
        }
      });
    } else {
      ktMindBraidCtrl.refreshSourceList(preferredSrc?.path);
      if (preferredSrc) void ktMindBraidCtrl.openSource(preferredSrc);
      else void ktMindBraidCtrl.reloadActiveSource?.();
    }
  }
  function refreshMindBraidActiveSource() {
    if (!ktMindBraidCtrl) return;
    ktMindBraidCtrl.refreshSourceList();
    void ktMindBraidCtrl.reloadActiveSource?.();
  }
  function destroyMindBraidMode() {
    try { ktMindBraidCtrl?.destroy?.(); } catch {}
    ktMindBraidCtrl = null;
  }

  window.DoNoteKnowledgeBoards = {
    ensureProfileBoards,
    isInternalCommit,
    schedulePersistBoards,
    pushUndo,
    undo,
    redo,
    historyCounts,
    listCustomMaps,
    getCustomMap,
    createCustomMap,
    updateCustomMap,
    deleteCustomMap,
    addNodesToCustomMap,
    removeNodeFromCustomMap,
    deleteCanvasRecord,
    openNewMapPopover,
    openAddDocsPopover,
    buildDialogMarkup,
    populateRootSelect,
    renderKindPills,
    buildEdgesMarkup,
    hydrateCardThumbnails,
    syncMindBraidMode,
    refreshMindBraidActiveSource,
    destroyMindBraidMode
  };
})();
