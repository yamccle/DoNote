/**
 * [INPUT]: 接收知识脉络画布布局、视口状态、缩放参数与回调。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgeExtras（自定义快捷键与录制面板、可联动分组框、右下角迷你导航地图、高清 SVG/PNG 导出与自由画布对象持久化）。
 * [POS]: 「知识脉络 · 思维树工作台」扩展能力层，与 knowledge-tree-ui.js 解耦，确保各文件职责单一且 <= 800 行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const SHORTCUT_KEY = 'donote-kt-shortcuts-v1';
  const DEFAULT_SHORTCUTS = {
    fit: { key: '0', label: '快速居中适配' },
    toggleMode: { key: 'v', label: '切换 思维树 / 关系图' },
    toggleDirection: { key: 'b', label: '切换 向右 / 左右平衡导图' },
    expandAll: { key: 'e', label: '展开全部节点' },
    search: { key: '/', label: '聚焦定位搜索' },
    addText: { key: 't', label: '新建可索引文本框' },
    addImage: { key: 'i', label: '插入图片 / 图片夹' },
    addGroup: { key: 'g', label: '新建分组框' },
    zoomIn: { key: '=', label: '画布放大' },
    zoomOut: { key: '-', label: '画布缩小' },
    resetLayout: { key: 'r', label: '重置自定义排版' },
    exportPng: { key: 'p', label: '导出高清 PNG' }
  };

  const GROUP_COLORS = [
    { id: 'blue', label: '浅蓝', stroke: '#3b82f6', fill: 'rgba(59, 130, 246, 0.06)' },
    { id: 'teal', label: '青碧', stroke: '#0d9488', fill: 'rgba(13, 148, 136, 0.06)' },
    { id: 'violet', label: '鸢紫', stroke: '#7c3aed', fill: 'rgba(124, 58, 237, 0.06)' },
    { id: 'amber', label: '琥珀', stroke: '#d97706', fill: 'rgba(217, 119, 6, 0.06)' },
    { id: 'slate', label: '雾灰', stroke: '#64748b', fill: 'rgba(100, 116, 139, 0.06)' }
  ];

  function schedulePersistBoards(mutator) {
    if (window.DoNoteKnowledgeBoards?.schedulePersistBoards) {
      window.DoNoteKnowledgeBoards.schedulePersistBoards(mutator);
    }
  }

  function loadShortcuts() {
    const map = {};
    for (const [k, v] of Object.entries(DEFAULT_SHORTCUTS)) map[k] = v.key;
    try {
      const fromProfile = activeProfile?.()?.knowledgeBoards?.shortcuts;
      const saved = fromProfile && Object.keys(fromProfile).length ? fromProfile : JSON.parse(localStorage.getItem(SHORTCUT_KEY) || '{}');
      if (saved && typeof saved === 'object') {
        for (const k of Object.keys(DEFAULT_SHORTCUTS)) {
          if (typeof saved[k] === 'string' && saved[k].trim()) map[k] = saved[k].trim();
        }
      }
    } catch {}
    return map;
  }

  function saveShortcuts(map) {
    try { localStorage.setItem(SHORTCUT_KEY, JSON.stringify(map)); } catch {}
    schedulePersistBoards(kb => { kb.shortcuts = { ...map }; });
  }

  function eventToCombo(ev) {
    const rawKey = ev.key === ' ' ? 'Space' : String(ev.key || '');
    if (!rawKey || ['Control', 'Shift', 'Alt', 'Meta'].includes(rawKey)) return '';
    const parts = [];
    if (ev.ctrlKey || ev.metaKey) parts.push('Ctrl');
    if (ev.altKey) parts.push('Alt');
    if (ev.shiftKey && rawKey.length > 1) parts.push('Shift');
    parts.push(rawKey.length === 1 ? rawKey.toLowerCase() : rawKey);
    return parts.join('+');
  }

  function matchShortcut(ev, shortcutMap) {
    const combo = eventToCombo(ev);
    if (!combo) return '';
    const lower = combo.toLowerCase();
    for (const [action, bound] of Object.entries(shortcutMap || {})) {
      if (String(bound || '').toLowerCase() === lower) return action;
    }
    return '';
  }

  function openShortcutsPopover(dialog, shortcutMap, onUpdate) {
    let pop = dialog.querySelector('#ktShortcutsModal');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'ktShortcutsModal';
      pop.className = 'kt-shortcuts-pop';
      pop.hidden = true;
      dialog.append(pop);
    }
    if (!pop.hidden) { pop.hidden = true; return; }
    let recordingAction = null;

    function renderList() {
      pop.innerHTML =
        '<div class="kt-sc-head"><strong>知识脉络自定义快捷键</strong><button type="button" class="icon-button" id="ktScClose" aria-label="关闭">✕</button></div>' +
        '<p class="kt-sc-hint">点击右侧按键胶囊后，直接按下你想绑定的单键或组合键（如 Space、Ctrl+0）</p>' +
        '<div class="kt-sc-list">' +
          Object.entries(DEFAULT_SHORTCUTS).map(([act, meta]) =>
            '<div class="kt-sc-row"><span>' + esc(meta.label) + '</span>' +
            '<button type="button" class="kt-sc-key' + (recordingAction === act ? ' is-recording' : '') + '" data-sc-act="' + act + '">' +
              esc(recordingAction === act ? '请按键…' : (shortcutMap[act] || meta.key).toUpperCase()) +
            '</button></div>'
          ).join('') +
        '</div>' +
        '<div class="kt-sc-foot"><button type="button" class="secondary kt-mini-btn" id="ktScReset">恢复默认</button></div>';

      pop.querySelector('#ktScClose').onclick = () => { pop.hidden = true; recordingAction = null; };
      pop.querySelector('#ktScReset').onclick = () => {
        for (const [k, v] of Object.entries(DEFAULT_SHORTCUTS)) shortcutMap[k] = v.key;
        saveShortcuts(shortcutMap);
        onUpdate(shortcutMap);
        recordingAction = null;
        renderList();
        toast('已恢复默认快捷键');
      };
      pop.querySelectorAll('[data-sc-act]').forEach(btn => {
        btn.onclick = () => {
          recordingAction = btn.dataset.scAct;
          renderList();
        };
      });
    }

    const onKeyDown = ev => {
      if (pop.hidden) return;
      if (!recordingAction) {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); pop.hidden = true; }
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Escape') { recordingAction = null; renderList(); return; }
      const combo = eventToCombo(ev);
      if (!combo) return;
      shortcutMap[recordingAction] = combo;
      saveShortcuts(shortcutMap);
      onUpdate(shortcutMap);
      recordingAction = null;
      renderList();
      toast('快捷键已更新为 ' + combo.toUpperCase());
    };
    pop.onkeydown = onKeyDown;
    window.addEventListener('keydown', onKeyDown, true);
    const cleanup = () => {
      window.removeEventListener('keydown', onKeyDown, true);
      dialog.removeEventListener('close', cleanup);
      cleanupObs.disconnect();
    };
    const cleanupObs = new MutationObserver(() => { if (pop.hidden) cleanup(); });
    cleanupObs.observe(pop, { attributes: true, attributeFilter: ['hidden'] });
    dialog.addEventListener('close', cleanup, { once: true });
    pop.hidden = false;
    renderList();
  }

  // --- 画布坐标、自由对象与分组框（双写 appState.knowledgeBoards 与 localStorage 兼容迁移） ---
  function loadPositions(scopeKey) {
    const map = new Map();
    try {
      const fromProfile = activeProfile?.()?.knowledgeBoards?.positions?.[scopeKey];
      const raw = fromProfile || JSON.parse(localStorage.getItem('donote-kt-pos:' + scopeKey) || '{}');
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) map.set(k, { x: v.x, y: v.y });
        }
      }
    } catch {}
    return map;
  }

  function savePositions(scopeKey, posMap) {
    const obj = Object.fromEntries(posMap);
    try {
      if (!posMap.size) localStorage.removeItem('donote-kt-pos:' + scopeKey);
      else localStorage.setItem('donote-kt-pos:' + scopeKey, JSON.stringify(obj));
    } catch {}
    schedulePersistBoards(kb => {
      if (!posMap.size) delete kb.positions[scopeKey];
      else kb.positions[scopeKey] = obj;
    });
  }

  function boardExtraKey(scopeKey) { return 'donote-kt-extras:' + scopeKey; }
  function loadBoardExtras(scopeKey) {
    try {
      const fromProfile = activeProfile?.()?.knowledgeBoards?.extras?.[scopeKey];
      const arr = Array.isArray(fromProfile) ? fromProfile : JSON.parse(localStorage.getItem(boardExtraKey(scopeKey)) || '[]');
      return Array.isArray(arr) ? arr.filter(id => typeof id === 'string') : [];
    } catch { return []; }
  }
  function saveBoardExtras(scopeKey, list) {
    const clean = [...new Set((Array.isArray(list) ? list : []).filter(Boolean))];
    try { localStorage.setItem(boardExtraKey(scopeKey), JSON.stringify(clean)); } catch {}
    schedulePersistBoards(kb => { kb.extras[scopeKey] = [...clean]; });
  }
  function addBoardExtra(scopeKey, recordId) {
    const list = loadBoardExtras(scopeKey);
    if (!list.includes(recordId)) { list.push(recordId); saveBoardExtras(scopeKey, list); }
  }
  function findNonOverlappingPos(pos, nodes) {
    const baseX = Math.max(16, pos?.x ?? 160), baseY = Math.max(16, pos?.y ?? 140);
    const list = Array.isArray(nodes) ? nodes : [];
    const W = 224, H = 92, GAP = 16;
    const hits = (tx, ty) => list.some(n => {
      const nx = n.x || 0, ny = n.y || 0, nw = n.width || 210, nh = n.height || 80;
      return tx < nx + nw + GAP && tx + W > nx - GAP && ty < ny + nh + GAP && ty + H > ny - GAP;
    });
    if (!hits(baseX, baseY)) return { x: baseX, y: baseY };
    for (let ring = 1; ring <= 8; ring++) {
      const candidates = [
        [baseX, baseY + ring * (H + GAP)],
        [baseX + ring * (W + GAP), baseY],
        [baseX + ring * 64, baseY + ring * (H + GAP)],
        [Math.max(16, baseX - ring * (W + GAP)), baseY],
        [baseX, Math.max(16, baseY - ring * (H + GAP))]
      ];
      for (const [cx, cy] of candidates) {
        if (!hits(cx, cy)) return { x: cx, y: cy };
      }
    }
    return { x: baseX + 260, y: baseY + 120 };
  }

  async function createCanvasTextBoxRecord(scopeKey, anchorTarget, initialTitle = '', initialBody = '') {
    const title = (initialTitle || '').trim() || '画布便签 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const bodyText = (initialBody || '').trim() || '在右侧预览区直接编辑补充说明，支持全库搜索检索。';
    const now = new Date().toISOString();
    const note = normalizeRichNote({
      id: crypto.randomUUID(),
      type: 'paper',
      title: title.slice(0, 240),
      date: today(),
      body: bodyText,
      bodyHtml: '<p>' + esc(bodyText).replace(/\n/g, '<br>') + '</p>',
      author: '', reference: '', url: '',
      status: statusOptions.paper?.[0] || '在读',
      tags: ['知识脉络', '画布便签'],
      journalKind: 'daily',
      pinned: false,
      attachments: [],
      researchLinks: anchorTarget ? [anchorTarget] : [],
      createdAt: now,
      updatedAt: now
    });
    const next = structuredClone(appState);
    const p = next.profiles.find(item => item.id === next.activeId);
    p.records.push(note);
    if (anchorTarget) {
      const targetRec = p.records.find(r => r.id === anchorTarget);
      if (targetRec) targetRec.researchLinks = [...new Set([...(targetRec.researchLinks || []), note.id])].slice(0, 100);
    }
    await commitState(next);
    addBoardExtra(scopeKey, note.id);
    return note;
  }

  async function createCanvasImagesRecord(scopeKey, anchorTarget, files) {
    const imgs = [...(files || [])].filter(f => /^image\//i.test(f.type || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name || ''));
    if (!imgs.length) return null;
    const now = new Date().toISOString();
    const profileId = appState.activeId;
    const attachments = [];
    const writes = [];
    for (const f of imgs.slice(0, 24)) {
      if (f.size > MAX_FILE) continue;
      const a = attachmentFromFile(f);
      a.inlineImage = true;
      attachments.push(a);
      writes.push({ key: fileKey(profileId, a.id), blob: f });
    }
    if (!attachments.length) return null;
    const title = attachments.length > 1
      ? (attachments[0].name.replace(/\.[^.]+$/, '') + ' 等 ' + attachments.length + ' 张图片夹')
      : attachments[0].name.replace(/\.[^.]+$/, '');
    const note = normalizeRichNote({
      id: crypto.randomUUID(),
      type: 'resource',
      title: title.slice(0, 240) || '画布图片夹',
      date: today(),
      body: attachments.map(a => a.name).join(' '),
      bodyHtml: attachments.map(a => '<p><span class="inline-media" data-image-id="' + a.id + '" data-width="85" data-align="center"></span></p>').join(''),
      author: '', reference: '', url: '',
      status: statusOptions.resource?.[0] || '待读',
      tags: ['知识脉络', '画布图集'],
      journalKind: 'daily',
      pinned: false,
      attachments,
      createdAt: now,
      updatedAt: now
    });
    const next = structuredClone(appState);
    const p = next.profiles.find(item => item.id === next.activeId);
    p.records.push(note);
    if (anchorTarget) {
      const targetRec = p.records.find(r => r.id === anchorTarget);
      if (targetRec) targetRec.relatedResources = [...new Set([...(targetRec.relatedResources || []), note.id])].slice(0, 100);
    }
    await commitState(next, writes);
    addBoardExtra(scopeKey, note.id);
    return note;
  }

  async function linkRecords(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return null;
    const next = structuredClone(appState);
    const p = next.profiles.find(item => item.id === next.activeId);
    const src = p.records.find(r => r.id === sourceId), dst = p.records.find(r => r.id === targetId);
    if (!src || !dst) return null;
    if (dst.type === 'resource') src.relatedResources = [...new Set([...(src.relatedResources || []), dst.id])].slice(0, 100);
    else {
      src.researchLinks = [...new Set([...(src.researchLinks || []), dst.id])].slice(0, 100);
      dst.researchLinks = [...new Set([...(dst.researchLinks || []), src.id])].slice(0, 100);
    }
    src.updatedAt = new Date().toISOString();
    await commitState(next);
    return { src, dst };
  }

  async function unlinkRecords(sourceId, targetId) {
    if (!sourceId || !targetId) return false;
    const next = structuredClone(appState);
    const p = next.profiles.find(item => item.id === next.activeId);
    const src = p.records.find(r => r.id === sourceId), dst = p.records.find(r => r.id === targetId);
    if (!src) return false;
    if (Array.isArray(src.relatedResources)) src.relatedResources = src.relatedResources.filter(id => id !== targetId);
    if (Array.isArray(src.researchLinks)) src.researchLinks = src.researchLinks.filter(id => id !== targetId);
    if (dst && Array.isArray(dst.researchLinks)) dst.researchLinks = dst.researchLinks.filter(id => id !== sourceId);
    src.updatedAt = new Date().toISOString();
    await commitState(next);
    return true;
  }

  // --- 分组框（Group Frames） ---
  function groupStorageKey(scopeKey) { return 'donote-kt-groups:' + scopeKey; }
  function loadGroups(scopeKey) {
    try {
      const fromProfile = activeProfile?.()?.knowledgeBoards?.groups?.[scopeKey];
      const arr = Array.isArray(fromProfile) ? fromProfile : JSON.parse(localStorage.getItem(groupStorageKey(scopeKey)) || '[]');
      return Array.isArray(arr) ? structuredClone(arr) : [];
    } catch { return []; }
  }
  function saveGroups(scopeKey, groups) {
    try {
      if (!groups.length) localStorage.removeItem(groupStorageKey(scopeKey));
      else localStorage.setItem(groupStorageKey(scopeKey), JSON.stringify(groups));
    } catch {}
    const copy = structuredClone(groups);
    schedulePersistBoards(kb => {
      if (!copy.length) delete kb.groups[scopeKey];
      else kb.groups[scopeKey] = copy;
    });
  }

  function collectSubtreeRecordIds(layout, startNodeId) {
    if (!layout?.nodes?.length) return [];
    if (!startNodeId) return [...new Set(layout.nodes.map(t => t.node?.record?.id).filter(Boolean))];
    const byId = new Map();
    for (const tn of layout.nodes) if (!byId.has(tn.id)) byId.set(tn.id, tn);
    const start = byId.get(startNodeId);
    if (!start) return [];
    const ids = new Set();
    const walk = item => {
      if (item.node?.record?.id) ids.add(item.node.record.id);
      for (const ch of (item.children || [])) walk(ch);
    };
    walk(start);
    if (ids.size <= 1) {
      // 在关系图模式或叶节点下，一并收集直接相邻的记录
      for (const e of (layout.edges || [])) {
        if (e.from.id === startNodeId && e.to.node?.record?.id) ids.add(e.to.node.record.id);
        if (e.to.id === startNodeId && e.from.node?.record?.id) ids.add(e.from.node.record.id);
      }
    }
    return [...ids];
  }

  function sendBranchToStudio(layout, selectedId) {
    const recIds = collectSubtreeRecordIds(layout, selectedId);
    if (!recIds.length) {
      toast('当前选区没有可送入研究工坊的文档或文献');
      return;
    }
    if (typeof window.DoNoteStudio?.open !== 'function') return;
    void window.DoNoteStudio.open({ preselectKeys: recIds });
    toast('已将当前分支 ' + recIds.length + ' 份资料送入研究工坊（关闭工坊可直接回到原思维树）');
  }

  function renderGroups(layerEl, groups, ctx) {
    layerEl.replaceChildren();
    for (const grp of groups) {
      const pal = GROUP_COLORS.find(c => c.id === grp.color) || GROUP_COLORS[0];
      const box = document.createElement('div');
      box.className = 'kt-group';
      box.dataset.groupId = grp.id;
      box.style.left = grp.x + 'px';
      box.style.top = grp.y + 'px';
      box.style.width = grp.width + 'px';
      box.style.height = grp.height + 'px';
      box.style.borderColor = pal.stroke;
      box.style.background = pal.fill;
      box.innerHTML =
        '<div class="kt-group-head">' +
          '<span class="kt-group-title" title="双击重命名分组">' + esc(grp.title || '新建分组') + '</span>' +
          '<div class="kt-group-tools">' +
            '<button type="button" class="kt-grp-btn" data-grp-rename title="重命名分组">✎</button>' +
            '<button type="button" class="kt-grp-btn" data-grp-color title="切换分组配色">●</button>' +
            '<button type="button" class="kt-grp-btn" data-grp-del title="删除分组框（不删除内部节点）">×</button>' +
          '</div>' +
        '</div>' +
        '<div class="kt-group-resize" title="拖拽缩放分组框"></div>';

      const head = box.querySelector('.kt-group-head');
      const titleEl = box.querySelector('.kt-group-title');
      titleEl.style.color = pal.stroke;
      box.querySelector('[data-grp-color]').style.color = pal.stroke;

      const startRename = ev => {
        ev.stopPropagation();
        if (head.querySelector('.kt-group-title-input')) return;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'kt-group-title-input';
        input.value = grp.title || '';
        input.maxLength = 60;
        let done = false;
        const commit = () => {
          if (done) return;
          done = true;
          const nextTitle = input.value.trim() || '未命名分组';
          if (nextTitle !== grp.title) ctx.onBeforeMutate?.();
          grp.title = nextTitle;
          ctx.onGroupsChanged();
        };
        input.onblur = commit;
        input.onkeydown = ke => {
          if (ke.key === 'Enter') { ke.preventDefault(); input.blur(); }
          else if (ke.key === 'Escape') { ke.preventDefault(); ke.stopPropagation(); done = true; ctx.onGroupsChanged(); }
        };
        titleEl.replaceWith(input);
        input.focus();
        input.select();
      };
      titleEl.ondblclick = startRename;
      box.querySelector('[data-grp-rename]').onclick = startRename;

      box.querySelector('[data-grp-color]').onclick = ev => {
        ev.stopPropagation();
        ctx.onBeforeMutate?.();
        const idx = GROUP_COLORS.findIndex(c => c.id === grp.color);
        grp.color = GROUP_COLORS[(idx + 1) % GROUP_COLORS.length].id;
        ctx.onGroupsChanged();
      };

      box.querySelector('[data-grp-del]').onclick = ev => {
        ev.stopPropagation();
        ctx.onBeforeMutate?.();
        const idx = groups.indexOf(grp);
        if (idx >= 0) groups.splice(idx, 1);
        ctx.onGroupsChanged();
      };

      // 拖动分组标题或框内空白区时，同步移动框内所有节点
      box.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || ev.target.closest('button, input, .kt-group-resize')) return;
        ev.stopPropagation();
        const sx = ev.clientX, sy = ev.clientY, ox = grp.x, oy = grp.y;
        const enclosed = (ctx.getNodes() || []).filter(n => {
          const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
          return cx >= grp.x && cx <= grp.x + grp.width && cy >= grp.y && cy <= grp.y + grp.height;
        }).map(n => ({ item: n, ox: n.x, oy: n.y }));
        let moved = false;
        const onMove = mv => {
          const dx = Math.round((mv.clientX - sx) / ctx.getZoom());
          const dy = Math.round((mv.clientY - sy) / ctx.getZoom());
          if (!moved && Math.hypot(mv.clientX - sx, mv.clientY - sy) < 3) return;
          if (!moved) ctx.onBeforeMutate?.();
          moved = true;
          grp.x = ox + dx;
          grp.y = oy + dy;
          box.style.left = grp.x + 'px';
          box.style.top = grp.y + 'px';
          for (const enc of enclosed) {
            enc.item.x = enc.ox + dx;
            enc.item.y = enc.oy + dy;
          }
          ctx.onLiveMoveNodes(enclosed.map(e => e.item));
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (moved) ctx.onGroupMoveEnd(enclosed.map(e => e.item));
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      // 右下角缩放把手
      box.querySelector('.kt-group-resize').addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        const sx = ev.clientX, sy = ev.clientY, ow = grp.width, oh = grp.height;
        let resized = false;
        const onMove = mv => {
          if (!resized && Math.hypot(mv.clientX - sx, mv.clientY - sy) < 3) return;
          if (!resized) ctx.onBeforeMutate?.();
          resized = true;
          grp.width = Math.max(200, Math.round(ow + (mv.clientX - sx) / ctx.getZoom()));
          grp.height = Math.max(120, Math.round(oh + (mv.clientY - sy) / ctx.getZoom()));
          box.style.width = grp.width + 'px';
          box.style.height = grp.height + 'px';
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (resized) ctx.onGroupsChanged();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      layerEl.append(box);
    }
  }

  // --- 无限画布四向包围盒（支持负坐标自由上/左拖拽）---
  function computeCanvasBounds(layout, groups = []) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of (layout?.nodes || [])) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + (n.width || 220));
      maxY = Math.max(maxY, n.y + (n.height || 86));
    }
    for (const g of (groups || [])) {
      minX = Math.min(minX, g.x || 0);
      minY = Math.min(minY, g.y || 0);
      maxX = Math.max(maxX, (g.x || 0) + (g.width || 300));
      maxY = Math.max(maxY, (g.y || 0) + (g.height || 200));
    }
    if (!Number.isFinite(minX)) {
      return { minX: 0, minY: 0, maxX: layout?.width || 960, maxY: layout?.height || 620, width: layout?.width || 960, height: layout?.height || 620 };
    }
    const pad = 60;
    const bx = Math.min(0, Math.floor(minX - pad));
    const by = Math.min(0, Math.floor(minY - pad));
    const ex = Math.max(layout?.width || 960, Math.ceil(maxX + pad));
    const ey = Math.max(layout?.height || 620, Math.ceil(maxY + pad));
    return {
      minX: Math.floor(minX - pad), minY: Math.floor(minY - pad),
      maxX: Math.ceil(maxX + pad), maxY: Math.ceil(maxY + pad),
      width: Math.max(1, Math.ceil(maxX + pad) - Math.floor(minX - pad)),
      height: Math.max(1, Math.ceil(maxY + pad) - Math.floor(minY - pad)),
      svgMinX: bx, svgMinY: by, svgWidth: Math.max(960, ex - bx), svgHeight: Math.max(620, ey - by)
    };
  }

  // --- 右下角迷你导航地图 ---
  function renderMinimap(containerEl, layout, vpState, onJump) {
    if (!containerEl || !layout || !layout.nodes.length) {
      if (containerEl) containerEl.hidden = true;
      return;
    }
    containerEl.hidden = false;
    const MW = 168, MH = 108;
    const b = computeCanvasBounds(layout, []);
    const scale = Math.min((MW - 12) / Math.max(1, b.width), (MH - 12) / Math.max(1, b.height));
    const ox = (MW - b.width * scale) / 2;
    const oy = (MH - b.height * scale) / 2;

    const kindColor = { doc: '#2563eb', folder: '#2563eb', literature: '#7c3aed', media: '#d96b43', web: '#0d9488', issue: '#dc2626', ghost: '#94a3b8' };
    const rects = layout.nodes.map(n => {
      const rx = (ox + (n.x - b.minX) * scale).toFixed(1);
      const ry = (oy + (n.y - b.minY) * scale).toFixed(1);
      const rw = Math.max(4, n.width * scale).toFixed(1);
      const rh = Math.max(3, n.height * scale).toFixed(1);
      const c = kindColor[n.node.kind] || '#64748b';
      return `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="1.5" fill="${c}" opacity="0.78"/>`;
    }).join('');

    const vx = (-vpState.panX / vpState.zoom - b.minX) * scale + ox;
    const vy = (-vpState.panY / vpState.zoom - b.minY) * scale + oy;
    const vw = (vpState.vpW / vpState.zoom) * scale;
    const vh = (vpState.vpH / vpState.zoom) * scale;

    containerEl.innerHTML =
      `<svg viewBox="0 0 ${MW} ${MH}" width="${MW}" height="${MH}">` +
        rects +
        `<rect x="${vx.toFixed(1)}" y="${vy.toFixed(1)}" width="${Math.max(12, vw).toFixed(1)}" height="${Math.max(10, vh).toFixed(1)}" rx="2" fill="rgba(37,99,235,0.12)" stroke="#2563eb" stroke-width="1.2"/>` +
      '</svg>';

    containerEl.onpointerdown = ev => {
      ev.stopPropagation();
      const jump = e => {
        const r = containerEl.getBoundingClientRect();
        const cx = (e.clientX - r.left - ox) / scale + b.minX;
        const cy = (e.clientY - r.top - oy) / scale + b.minY;
        onJump(cx, cy);
      };
      jump(ev);
      const onMove = mv => jump(mv);
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
  }

  // --- 高清 SVG / 2x PNG 导出 ---
  function xmlEsc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function exportCanvasImage(format, layout, groups, mode, mapTitle = '') {
    if (!layout || !layout.nodes.length) { toast('当前画布没有可导出的节点'); return; }
    const safeTitle = String(mapTitle || '知识脉络').replace(/[\\/:*?"<>|]+/g, '-').trim() || '知识脉络';
    const dark = document.documentElement.dataset.theme === 'dark';
    const bg = dark ? '#0f172a' : '#f5f7fa';
    const cardBg = dark ? '#1e293b' : '#ffffff';
    const ink = dark ? '#f8fafc' : '#0f172a';
    const muted = dark ? '#94a3b8' : '#64748b';
    const kindColor = { doc: '#2563eb', folder: '#2563eb', literature: '#7c3aed', media: '#d96b43', web: '#0d9488', issue: '#dc2626', ghost: '#94a3b8' };
    const b = computeCanvasBounds(layout, groups);
    const W = b.width, H = b.height;

    const grpSvg = (groups || []).map(g => {
      const pal = GROUP_COLORS.find(c => c.id === g.color) || GROUP_COLORS[0];
      return `<rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="14" fill="${pal.fill}" stroke="${pal.stroke}" stroke-width="1.5" stroke-dasharray="6 4"/>` +
        `<text x="${g.x + 12}" y="${g.y + 22}" font-size="13" font-weight="600" fill="${pal.stroke}" font-family="Segoe UI, PingFang SC, sans-serif">${xmlEsc(g.title)}</text>`;
    }).join('');

    const edgeSvg = layout.edges.map(e => {
      const c = e.kind === 'inline' || e.kind === 'folder' ? '#2563eb' : (e.kind === 'web' ? '#0d9488' : '#7c3aed');
      const dash = e.kind === 'inline' || e.kind === 'folder' ? '' : (e.kind === 'web' ? ' stroke-dasharray="2 4"' : ' stroke-dasharray="5 4"');
      if (mode === 'tree' && !layout.isCustomMap) {
        const leftSide = e.side === -1 || (e.to.x + e.to.width < e.from.x);
        const x1 = leftSide ? e.from.x : e.from.x + e.from.width;
        const y1 = e.from.y + e.from.height / 2;
        const x2 = leftSide ? e.to.x + e.to.width : e.to.x;
        const y2 = e.to.y + e.to.height / 2;
        const mx = Math.round((x1 + x2) / 2);
        return `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="${c}" stroke-width="2"${dash}/>`;
      }
      return `<line x1="${Math.round(e.from.x + e.from.width / 2)}" y1="${Math.round(e.from.y + e.from.height / 2)}" x2="${Math.round(e.to.x + e.to.width / 2)}" y2="${Math.round(e.to.y + e.to.height / 2)}" stroke="${c}" stroke-width="1.8"${dash}/>`;
    }).join('');

    const nodeSvg = layout.nodes.map(item => {
      const n = item.node;
      const c = kindColor[n.kind] || '#2563eb';
      const title = (n.title || '').slice(0, 26);
      const sub = (n.sub || '').slice(0, 32);
      return `<g transform="translate(${item.x},${item.y})">` +
        `<rect width="${item.width}" height="${item.height}" rx="12" fill="${cardBg}" stroke="${dark ? '#334155' : '#dbe2ea'}" stroke-width="1.2"/>` +
        `<rect width="4" height="${item.height - 12}" x="0" y="6" rx="2" fill="${c}"/>` +
        `<text x="14" y="22" font-size="11" font-weight="600" fill="${c}" font-family="Segoe UI, PingFang SC, sans-serif">${xmlEsc(n.badge)}</text>` +
        `<text x="14" y="44" font-size="13" font-weight="600" fill="${ink}" font-family="Segoe UI, PingFang SC, sans-serif">${xmlEsc(title)}</text>` +
        (sub ? `<text x="14" y="63" font-size="11.5" fill="${muted}" font-family="Segoe UI, PingFang SC, sans-serif">${xmlEsc(sub)}</text>` : '') +
      '</g>';
    }).join('');

    const svgStr = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${b.minX} ${b.minY} ${W} ${H}"><rect x="${b.minX}" y="${b.minY}" width="${W}" height="${H}" fill="${bg}"/>${grpSvg}${edgeSvg}${nodeSvg}</svg>`;
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'svg') {
      const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = 'DoNote-' + safeTitle + '-' + stamp + '.svg'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('已导出高清 SVG 矢量图');
      return;
    }
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
    img.onerror = () => { URL.revokeObjectURL(url); toast('导出 PNG 失败，请改用右键导出 SVG'); };
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(8192, W * scale);
      canvas.height = Math.min(8192, H * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(canvas.width / W, canvas.height / H);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob(blob => {
        if (!blob) return;
        const pUrl = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = pUrl; a.download = 'DoNote-' + safeTitle + '-' + stamp + '.png'; a.click();
        setTimeout(() => URL.revokeObjectURL(pUrl), 1500);
        toast('已导出 2x 高清 PNG 图片');
      }, 'image/png');
    };
    img.src = url;
  }

  window.DoNoteKnowledgeExtras = {
    DEFAULT_SHORTCUTS,
    loadShortcuts,
    saveShortcuts,
    matchShortcut,
    openShortcutsPopover,
    loadPositions,
    savePositions,
    loadBoardExtras,
    saveBoardExtras,
    addBoardExtra,
    findNonOverlappingPos,
    createCanvasTextBoxRecord,
    createCanvasImagesRecord,
    linkRecords,
    unlinkRecords,
    loadGroups,
    saveGroups,
    sendBranchToStudio,
    computeCanvasBounds,
    renderGroups,
    renderMinimap,
    exportCanvasImage
  };
})();
