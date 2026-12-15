/**
 * [INPUT]: 监听 donote-ui-style-change、工作台视图切换与阅读器状态，读取 appState、records 与 window.DoNoteEvidence。
 * [OUTPUT]: 挂载 window.DoNoteSpatialShell，在 data-ui-style="spatial" 下提供线性 SVG 多标签工作条、首页快捷指令入口、去重研究记录分组、可拖拽分屏停靠框架与无损切回经典模式。
 * [POS]: 新一代空间工作台（Spatial Agentic Workspace）的核心布局外壳，严格隔离在 data-ui-style="spatial" 内，对经典学术模式零副作用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const DOCK_WIDTH_KEY = 'donote-spatial-dock-w-v1';
  const RAIL_COLLAPSE_KEY = 'donote-spatial-rail-collapsed-v1';
  const JOURNAL_VIEWS = ['issue', 'journal', 'study', 'plan'];
  const TAB_ICONS = {
    home: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2 9.4 6l3.8 1.4-3.8 1.4L8 12.6 6.6 8.8 2.8 7.4 6.6 6Z"/></svg>',
    resource: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h4v10H3zM9 3h4v10H9z"/><path d="M7 5h2"/></svg>',
    paper: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5.5L13 6v7.5H4z"/><path d="M9.5 2.5V6H13M6.2 9h4.6M6.2 11.4h3.2"/></svg>',
    issue: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="m10.4 5.6-1.5 3.6-3.3 1.2 1.5-3.6z"/></svg>',
    journal: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="4" width="10.4" height="9" rx="1.8"/><path d="M6 4V2.8h4V4M2.8 7.6h10.4"/></svg>',
    study: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6.2 8 3.2l6 3-6 3z"/><path d="M4.2 7.4v3.4c0 1.2 1.7 2 3.8 2s3.8-.8 3.8-2V7.4"/></svg>',
    plan: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="11" height="10" rx="1.8"/><path d="M5.5 2v2.4M10.5 2v2.4M2.5 6.8h11"/></svg>',
    pinned: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 3h5l-.8 3.8 2.1 2.2H4.2l2.1-2.2zM8 9v4.5"/></svg>',
    doc: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5.5L13 6v7.5H4z"/><path d="M9.5 2.5V6H13"/></svg>',
    search: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.2" cy="7.2" r="4.5"/><path d="m10.8 10.8 2.8 2.8"/></svg>',
    split: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="3" width="11.6" height="10" rx="2"/><path d="M9.5 3v10"/></svg>',
    chev: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 3.5 8.8 7 5.2 10.5"/></svg>'
  };
  const VIEW_TAB_META = {
    resource: { title: '文献与媒体库', iconKey: 'resource' },
    paper: { title: '文献笔记', iconKey: 'paper' },
    issue: { title: '问题与课题', iconKey: 'issue' },
    journal: { title: '工作日志', iconKey: 'journal' },
    study: { title: '学习日志', iconKey: 'study' },
    plan: { title: '计划', iconKey: 'plan' },
    pinned: { title: '置顶收藏', iconKey: 'pinned' }
  };
  const EMOJI_TO_ICON = { '📚': 'resource', '📝': 'paper', '🧭': 'issue', '💼': 'journal', '🎓': 'study', '📅': 'plan', '📌': 'pinned', '📄': 'doc' };

  let stripEl = null;
  let dockEl = null;
  let splitterEl = null;
  let journalBarEl = null;
  let dockOpen = false;
  let dockWidth = readDockWidth();
  let railCollapsed = readRailCollapsed();
  let autoCollapsedByDock = false;
  let journalExpanded = false;
  let lastJournalView = 'issue';
  const dynamicTabs = [];
  let activeTabId = 'home';

  function tr(text) {
    return window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(text) : text;
  }

  function isSpatialActive() {
    return document.documentElement.dataset.uiStyle === 'spatial';
  }

  function makeIcon(key, cls = 'spatial-tab-ico') {
    const span = document.createElement('span');
    span.className = cls;
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = TAB_ICONS[key] || TAB_ICONS.doc;
    return span;
  }

  function readDockWidth() {
    try {
      const n = Number(localStorage.getItem(DOCK_WIDTH_KEY));
      if (Number.isFinite(n) && n >= 320 && n <= 680) return n;
    } catch {}
    return 400;
  }

  function readRailCollapsed() {
    try { return localStorage.getItem(RAIL_COLLAPSE_KEY) === '1'; }
    catch { return false; }
  }

  function saveDockWidth(w) {
    dockWidth = Math.min(680, Math.max(320, Math.round(w)));
    document.documentElement.style.setProperty('--spatial-dock-w', `${dockWidth}px`);
    try { localStorage.setItem(DOCK_WIDTH_KEY, String(dockWidth)); } catch {}
  }

  function syncLayoutMetrics() {
    const topbar = document.querySelector('.topbar');
    const rail = document.getElementById('workspaceRail');
    const isDesktop = document.documentElement.classList.contains('desktop-host');
    const topVisible = !isDesktop && topbar && getComputedStyle(topbar).display !== 'none';
    const topH = topVisible ? Math.round(topbar.getBoundingClientRect().height) : 0;
    const fallbackRailW = railCollapsed ? 56 : 176;
    const railW = rail ? Math.round(rail.getBoundingClientRect().width) : fallbackRailW;
    document.documentElement.style.setProperty('--spatial-topbar-h', `${Math.max(0, topH)}px`);
    if (railW >= 0) document.documentElement.style.setProperty('--spatial-rail-w', `${railW}px`);
  }

  function setRailCollapsed(collapsed, { manual = true } = {}) {
    const next = Boolean(collapsed) && isSpatialActive();
    railCollapsed = next;
    document.documentElement.classList.toggle('spatial-rail-collapsed', next);
    if (manual) {
      autoCollapsedByDock = false;
      try { localStorage.setItem(RAIL_COLLAPSE_KEY, next ? '1' : '0'); } catch {}
    }
    const btn = document.getElementById('spatialRailCollapseBtn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(next));
      btn.title = tr(next ? '展开侧栏' : '收起侧栏为图标导轨');
      const lbl = btn.querySelector('.rail-label');
      if (lbl) lbl.textContent = tr(next ? '展开侧栏' : '收起侧栏');
    }
    requestAnimationFrame(syncLayoutMetrics);
  }

  function ensureShellDom() {
    syncLayoutMetrics();
    if (!stripEl) {
      stripEl = document.createElement('div');
      stripEl.id = 'spatialTabStrip';
      stripEl.className = 'spatial-tab-strip';
      stripEl.setAttribute('role', 'tablist');
      stripEl.setAttribute('aria-label', tr('空间工作台标签栏'));
      stripEl.hidden = true;

      const tabsHost = document.createElement('div');
      tabsHost.className = 'spatial-tabs-list';
      tabsHost.id = 'spatialTabsList';

      const rightTools = document.createElement('div');
      rightTools.className = 'spatial-strip-actions';

      const cmdBtn = document.createElement('button');
      cmdBtn.type = 'button';
      cmdBtn.id = 'spatialCmdBtn';
      cmdBtn.className = 'spatial-strip-pill spatial-cmd-pill';
      cmdBtn.title = tr('打开全局快捷指令与搜索（Ctrl+K）');
      const cmdLabel = document.createElement('span');
      cmdLabel.textContent = tr('快捷指令');
      const cmdKbd = document.createElement('kbd');
      cmdKbd.className = 'spatial-strip-kbd';
      cmdKbd.textContent = 'Ctrl K';
      cmdBtn.append(makeIcon('search'), cmdLabel, cmdKbd);
      cmdBtn.onclick = () => window.openCommandPalette?.();

      const hitlBtn = document.createElement('button');
      hitlBtn.type = 'button';
      hitlBtn.id = 'spatialHitlBadgeBtn';
      hitlBtn.className = 'spatial-strip-pill is-hitl';
      hitlBtn.hidden = true;
      hitlBtn.onclick = () => {
        setDockOpen(true);
        window.DoNoteSpatialDock?.showTab?.('drafts');
      };

      const splitBtn = document.createElement('button');
      splitBtn.type = 'button';
      splitBtn.id = 'spatialSplitBtn';
      splitBtn.className = 'spatial-strip-pill';
      splitBtn.setAttribute('aria-pressed', 'false');
      const splitLabel = document.createElement('span');
      splitLabel.textContent = tr('分屏协同');
      splitBtn.append(makeIcon('split'), splitLabel);
      splitBtn.title = tr('开启或收起右侧停靠式 AI 研究协同分屏');
      splitBtn.onclick = () => setDockOpen(!dockOpen);

      const studioBtn = document.createElement('button');
      studioBtn.type = 'button';
      studioBtn.id = 'spatialFullStudioBtn';
      studioBtn.className = 'spatial-strip-pill';
      const studioLabel = document.createElement('span');
      studioLabel.textContent = tr('全屏工坊');
      studioBtn.append(makeIcon('home'), studioLabel);
      studioBtn.onclick = () => window.DoNoteStudio?.open?.();

      rightTools.append(cmdBtn, hitlBtn, splitBtn, studioBtn);
      stripEl.append(tabsHost, rightTools);

      const topbar = document.querySelector('.topbar');
      if (topbar) topbar.after(stripEl);
      else document.body.prepend(stripEl);
    }

    if (!dockEl) {
      splitterEl = document.createElement('div');
      splitterEl.id = 'spatialDockSplitter';
      splitterEl.className = 'spatial-dock-splitter';
      splitterEl.setAttribute('role', 'separator');
      splitterEl.setAttribute('aria-orientation', 'vertical');
      splitterEl.title = tr('左右拖动调整停靠协同栏宽度');
      splitterEl.hidden = true;

      dockEl = document.createElement('aside');
      dockEl.id = 'spatialDockPane';
      dockEl.className = 'spatial-dock-pane';
      dockEl.setAttribute('aria-label', tr('停靠式 AI 协同工作区'));
      dockEl.hidden = true;

      document.body.append(splitterEl, dockEl);
      bindSplitter();
      window.DoNoteSpatialDock?.mount?.(dockEl);
    }
    document.documentElement.style.setProperty('--spatial-dock-w', `${dockWidth}px`);
  }

  function bindSplitter() {
    if (!splitterEl) return;
    splitterEl.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      splitterEl.setPointerCapture(event.pointerId);
      splitterEl.classList.add('is-dragging');
      const startX = event.clientX;
      const startW = dockWidth;
      const onMove = ev => saveDockWidth(startW + (startX - ev.clientX));
      const onUp = () => {
        splitterEl.classList.remove('is-dragging');
        splitterEl.removeEventListener('pointermove', onMove);
        splitterEl.removeEventListener('pointerup', onUp);
      };
      splitterEl.addEventListener('pointermove', onMove);
      splitterEl.addEventListener('pointerup', onUp);
    });
  }

  function setDockOpen(open) {
    ensureShellDom();
    dockOpen = Boolean(open) && isSpatialActive();
    document.documentElement.classList.toggle('spatial-dock-open', dockOpen);
    if (dockOpen) {
      const suggest = document.querySelector('.spatial-omni-suggest');
      if (suggest) suggest.hidden = true;
    }
    if (dockEl) {
      if (dockOpen && !dockEl.hasChildNodes()) window.DoNoteSpatialDock?.mount?.(dockEl);
      dockEl.hidden = !dockOpen;
    }
    if (splitterEl) splitterEl.hidden = !dockOpen;
    const btn = stripEl?.querySelector('#spatialSplitBtn');
    if (btn) btn.setAttribute('aria-pressed', String(dockOpen));
    if (dockOpen && window.innerWidth < 1560 && !railCollapsed) {
      autoCollapsedByDock = true;
      setRailCollapsed(true, { manual: false });
    } else if (!dockOpen && autoCollapsedByDock) {
      autoCollapsedByDock = false;
      setRailCollapsed(false, { manual: false });
    }
    if (dockOpen) window.DoNoteSpatialDock?.refreshContext?.();
  }

  function syncHitlBadge() {
    const btn = stripEl?.querySelector('#spatialHitlBadgeBtn');
    const pid = typeof appState !== 'undefined' ? appState?.activeId : '';
    const pendingDrafts = window.DoNoteEvidence?.listDrafts?.(pid)?.filter(d => d.state === 'pending')?.length || 0;
    const staging = window.DoNoteStudioState?.getState?.()?.stagingProposals?.length || 0;
    const total = pendingDrafts + staging;
    if (btn) {
      btn.hidden = total === 0;
      if (total > 0) btn.textContent = `⏸ ${tr('待审')} ${total}`;
    }
    window.DoNoteSpatialDock?.syncDraftsBadge?.(total);
  }

  function registerTab({ id, title, icon = '', iconKey = '', kind = 'doc', onActivate }) {
    if (!id) return;
    const resolvedIcon = iconKey || EMOJI_TO_ICON[icon] || 'doc';
    const existing = dynamicTabs.find(t => t.id === id);
    if (existing) {
      existing.title = title || existing.title;
      existing.iconKey = resolvedIcon || existing.iconKey;
      existing.onActivate = onActivate || existing.onActivate;
    } else {
      dynamicTabs.push({ id, title: title || '文档', iconKey: resolvedIcon, kind, onActivate });
      if (dynamicTabs.length > 8) dynamicTabs.shift();
    }
    activeTabId = id;
    renderTabs();
  }

  function closeTab(id) {
    const idx = dynamicTabs.findIndex(t => t.id === id);
    if (idx < 0) return;
    dynamicTabs.splice(idx, 1);
    if (activeTabId === id) {
      activeTabId = 'home';
      activateBuiltinTab('home');
    } else {
      renderTabs();
    }
  }

  function closeOtherTabs() {
    if (activeTabId === 'home') {
      dynamicTabs.length = 0;
    } else {
      const keep = dynamicTabs.find(t => t.id === activeTabId);
      dynamicTabs.length = 0;
      if (keep) dynamicTabs.push(keep);
    }
    renderTabs();
  }

  function renderJournalBar(currentView) {
    const isArchive = document.documentElement.dataset.spatialView === 'archive';
    if (!isSpatialActive() || !isArchive || !JOURNAL_VIEWS.includes(currentView) || journalExpanded) {
      if (journalBarEl) journalBarEl.hidden = true;
      return;
    }
    lastJournalView = currentView;
    const intro = document.getElementById('workspaceIntro');
    if (!intro) return;
    if (!journalBarEl || !journalBarEl.isConnected) {
      journalBarEl = document.createElement('div');
      journalBarEl.id = 'spatialJournalBar';
      journalBarEl.className = 'spatial-journal-bar';
      journalBarEl.setAttribute('role', 'tablist');
      journalBarEl.setAttribute('aria-label', tr('研究记录分类'));
      intro.after(journalBarEl);
    }
    journalBarEl.hidden = false;
    journalBarEl.replaceChildren();
    for (const v of JOURNAL_VIEWS) {
      const meta = VIEW_TAB_META[v];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'spatial-journal-pill' + (currentView === v ? ' is-active' : '');
      btn.setAttribute('aria-selected', String(currentView === v));
      btn.textContent = tr(meta.title);
      btn.onclick = () => openViewTab(v);
      journalBarEl.append(btn);
    }
  }

  function openViewTab(targetView, { skipSwitch = false } = {}) {
    if (!targetView || targetView === 'all') {
      activateBuiltinTab('home');
      return;
    }
    const meta = VIEW_TAB_META[targetView] || { title: targetView, iconKey: 'doc' };
    const isJournal = JOURNAL_VIEWS.includes(targetView);
    const tabId = isJournal ? 'view:journal-hub' : `view:${targetView}`;
    const tabTitle = tr(meta.title);
    const reader = document.getElementById('reader');
    if (reader?.open) reader.close();
    const studio = document.getElementById('researchStudioDialog');
    if (studio?.open) studio.close();
    document.documentElement.dataset.spatialView = 'archive';
    window.DoNoteSpatialHome?.unmount?.();
    if (!skipSwitch && typeof switchView === 'function') switchView(targetView);
    registerTab({
      id: tabId,
      title: tabTitle,
      iconKey: meta.iconKey,
      kind: 'view',
      onActivate: () => openViewTab(targetView)
    });
    renderJournalBar(targetView);
    syncJournalGroupActive(targetView);
  }

  function activateBuiltinTab(tabId) {
    const reader = document.getElementById('reader');
    if (reader?.open) reader.close();
    const studio = document.getElementById('researchStudioDialog');
    if (studio?.open) studio.close();
    if (tabId === 'home') {
      activeTabId = 'home';
      if (typeof switchView === 'function') switchView('all');
      document.documentElement.dataset.spatialView = 'home';
      if (journalBarEl) journalBarEl.hidden = true;
      window.DoNoteSpatialHome?.render?.();
      syncJournalGroupActive('all');
      renderTabs();
    } else if (tabId === 'archive') {
      openViewTab('resource');
    } else if (tabId === 'notes') {
      openViewTab('paper');
    }
  }

  function renderTabs() {
    const list = stripEl?.querySelector('#spatialTabsList');
    if (!list) return;
    list.replaceChildren();
    const homeBtn = document.createElement('button');
    homeBtn.type = 'button';
    homeBtn.role = 'tab';
    homeBtn.className = 'spatial-tab' + (activeTabId === 'home' ? ' is-active' : '');
    homeBtn.setAttribute('aria-selected', String(activeTabId === 'home'));
    homeBtn.dataset.spatialTab = 'home';
    const homeText = document.createElement('span');
    homeText.textContent = tr('空间首页');
    homeBtn.append(makeIcon('home'), homeText);
    homeBtn.onclick = () => activateBuiltinTab('home');
    list.append(homeBtn);

    for (const tab of dynamicTabs) {
      const wrap = document.createElement('div');
      wrap.className = 'spatial-tab is-dynamic' + (activeTabId === tab.id ? ' is-active' : '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'spatial-tab-main';
      btn.setAttribute('aria-selected', String(activeTabId === tab.id));
      const labelSpan = document.createElement('span');
      labelSpan.className = 'spatial-tab-title';
      labelSpan.textContent = tab.title.length > 22 ? `${tab.title.slice(0, 22)}…` : tab.title;
      btn.append(makeIcon(tab.iconKey || 'doc'), labelSpan);
      btn.title = tab.title;
      btn.onclick = () => {
        activeTabId = tab.id;
        tab.onActivate?.();
        renderTabs();
      };
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'spatial-tab-close';
      closeBtn.setAttribute('aria-label', tr('关闭标签'));
      closeBtn.textContent = '×';
      closeBtn.onclick = e => { e.stopPropagation(); closeTab(tab.id); };
      wrap.append(btn, closeBtn);
      list.append(wrap);
    }

    if (dynamicTabs.length >= 2) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'spatial-tabs-clear-btn';
      clearBtn.title = tr('关闭其他标签页');
      clearBtn.textContent = tr('清空其他');
      clearBtn.onclick = closeOtherTabs;
      list.append(clearBtn);
    }
  }

  function syncJournalGroupActive(currentView) {
    const grp = document.getElementById('spatialJournalGroupBtn');
    if (!grp) return;
    const isJ = JOURNAL_VIEWS.includes(currentView);
    grp.classList.toggle('is-active', isJ && !journalExpanded);
    grp.classList.toggle('has-active-child', isJ && journalExpanded);
    if (isJ && !journalExpanded) grp.setAttribute('aria-current', 'page');
    else grp.removeAttribute('aria-current');
  }

  function computeJournalCount(rail) {
    if (typeof records !== 'undefined' && Array.isArray(records)) {
      return records.filter(r => !r.flashcardKind && JOURNAL_VIEWS.includes(r.type) && !(r.type === 'plan' && r.status === '已完成')).length;
    }
    let total = 0;
    for (const v of JOURNAL_VIEWS) {
      const txt = rail.querySelector(`[data-rail-view="${v}"] .rail-count`)?.textContent?.trim();
      const cnt = Number(txt || 0);
      if (Number.isFinite(cnt)) total += cnt;
    }
    return total;
  }

  function enhanceSpatialRail() {
    const rail = document.getElementById('workspaceRail');
    if (!rail) return;
    if (!isSpatialActive()) {
      rail.querySelector('#spatialJournalGroupBtn')?.remove();
      rail.querySelector('#spatialRailCollapseBtn')?.remove();
      for (const b of rail.querySelectorAll('[data-spatial-journal-item]')) {
        delete b.dataset.spatialJournalItem;
      }
      document.documentElement.classList.remove('spatial-rail-collapsed', 'spatial-journal-expanded', 'spatial-dock-open');
      return;
    }

    const totalCount = computeJournalCount(rail);
    const firstJournal = rail.querySelector('[data-rail-view="issue"], [data-rail-view="journal"], [data-rail-view="study"], [data-rail-view="plan"]');
    let grp = rail.querySelector('#spatialJournalGroupBtn');

    if (firstJournal && !grp) {
      for (const v of JOURNAL_VIEWS) {
        const b = rail.querySelector(`[data-rail-view="${v}"]`);
        if (b) b.dataset.spatialJournalItem = '1';
      }
      grp = document.createElement('button');
      grp.type = 'button';
      grp.id = 'spatialJournalGroupBtn';
      grp.className = 'rail-btn spatial-journal-group-btn';
      grp.title = tr('研究记录与计划（问题、工作/学习日志、计划）');
      const ico = document.createElement('span');
      ico.className = 'rail-icon';
      ico.setAttribute('aria-hidden', 'true');
      ico.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="13" height="13" rx="2.5"/><path d="M7 7.5h6M7 10.5h6M7 13.5h3.5"/></svg>';
      const lbl = document.createElement('span');
      lbl.className = 'rail-label';
      lbl.textContent = tr('研究记录');
      const right = document.createElement('span');
      right.className = 'spatial-group-meta';
      const badge = document.createElement('span');
      badge.className = 'spatial-journal-count';
      badge.hidden = totalCount <= 0;
      badge.textContent = totalCount > 0 ? String(totalCount) : '';
      const chev = document.createElement('span');
      chev.className = 'spatial-group-chev';
      chev.setAttribute('role', 'button');
      chev.setAttribute('aria-label', tr('展开或收起研究记录分类'));
      chev.setAttribute('aria-expanded', String(journalExpanded));
      chev.innerHTML = TAB_ICONS.chev;
      chev.onclick = ev => {
        ev.stopPropagation();
        journalExpanded = !journalExpanded;
        document.documentElement.classList.toggle('spatial-journal-expanded', journalExpanded);
        chev.setAttribute('aria-expanded', String(journalExpanded));
        const cur = typeof view !== 'undefined' ? view : '';
        renderJournalBar(cur);
        syncJournalGroupActive(cur);
      };
      right.append(badge, chev);
      grp.append(ico, lbl, right);
      grp.onclick = () => openViewTab(lastJournalView);
      firstJournal.before(grp);
    } else {
      for (const v of JOURNAL_VIEWS) {
        const b = rail.querySelector(`[data-rail-view="${v}"]`);
        if (b) b.dataset.spatialJournalItem = '1';
      }
      const badge = grp?.querySelector('.spatial-journal-count');
      if (badge) {
        badge.hidden = totalCount <= 0;
        badge.textContent = totalCount > 0 ? String(totalCount) : '';
      }
    }
    document.documentElement.classList.toggle('spatial-journal-expanded', journalExpanded);

    if (!rail.querySelector('#spatialRailCollapseBtn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'spatialRailCollapseBtn';
      btn.className = 'rail-btn spatial-rail-collapse-btn';
      btn.setAttribute('aria-pressed', String(railCollapsed));
      btn.title = tr(railCollapsed ? '展开侧栏' : '收起侧栏为图标导轨');
      const ico = document.createElement('span');
      ico.className = 'rail-icon';
      ico.setAttribute('aria-hidden', 'true');
      ico.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="14" height="12" rx="2.5"/><path d="M8 4v12"/></svg>';
      const lbl = document.createElement('span');
      lbl.className = 'rail-label';
      lbl.textContent = tr(railCollapsed ? '展开侧栏' : '收起侧栏');
      btn.append(ico, lbl);
      btn.onclick = () => setRailCollapsed(!railCollapsed, { manual: true });
      const anchor = rail.querySelector('.rail-profile-dock') || rail.querySelector('.rail-avatar');
      if (anchor) anchor.before(btn);
      else rail.append(btn);
    }
    if (typeof view !== 'undefined') syncJournalGroupActive(view);
  }

  function syncMode() {
    ensureShellDom();
    const active = isSpatialActive();
    stripEl.hidden = !active;
    if (!active) {
      setDockOpen(false);
      delete document.documentElement.dataset.spatialView;
      if (journalBarEl) journalBarEl.hidden = true;
      enhanceSpatialRail();
      window.DoNoteSpatialHome?.unmount?.();
      return;
    }
    document.documentElement.classList.toggle('spatial-rail-collapsed', railCollapsed);
    enhanceSpatialRail();
    if (!document.documentElement.dataset.spatialView) {
      document.documentElement.dataset.spatialView = (typeof view !== 'undefined' && view !== 'all') ? 'archive' : 'home';
    }
    renderTabs();
    syncHitlBadge();
    syncLayoutMetrics();
    window.DoNoteSpatialHome?.render?.();
  }

  function installObservers() {
    window.addEventListener('donote-ui-style-change', syncMode);
    window.addEventListener('resize', () => { if (isSpatialActive()) syncLayoutMetrics(); });
    const railEl = document.getElementById('workspaceRail');
    if (railEl && typeof ResizeObserver === 'function') {
      new ResizeObserver(() => { if (isSpatialActive()) syncLayoutMetrics(); }).observe(railEl);
    }
    if (railEl && typeof MutationObserver === 'function') {
      let railScheduled = false;
      new MutationObserver(() => {
        if (!isSpatialActive() || railScheduled) return;
        railScheduled = true;
        requestAnimationFrame(() => {
          railScheduled = false;
          enhanceSpatialRail();
          syncLayoutMetrics();
        });
      }).observe(railEl, { childList: true });
    }
    window.addEventListener('donote-ai-drafts-change', syncHitlBadge);
    window.addEventListener('donote-lang-changed', () => {
      if (isSpatialActive()) {
        enhanceSpatialRail();
        renderTabs();
        syncHitlBadge();
        window.DoNoteSpatialHome?.render?.();
      }
    });
    window.DoNoteAgUi?.subscribe?.(ev => {
      if (ev.type === 'STATE_DELTA' || ev.type === 'RUN_FINISHED') syncHitlBadge();
    });

    document.addEventListener('click', event => {
      if (!isSpatialActive()) return;
      const railBtn = event.target?.closest?.('#workspaceRail [data-rail-view]');
      if (!railBtn) return;
      const targetView = railBtn.dataset.railView;
      if (targetView === 'all') {
        activeTabId = 'home';
        document.documentElement.dataset.spatialView = 'home';
        if (journalBarEl) journalBarEl.hidden = true;
        syncJournalGroupActive('all');
        setTimeout(() => { window.DoNoteSpatialHome?.render?.(); renderTabs(); }, 0);
      } else if (targetView && targetView !== 'account') {
        setTimeout(() => openViewTab(targetView, { skipSwitch: true }), 0);
      }
    }, true);
  }

  const boot = () => {
    installObservers();
    syncMode();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  window.DoNoteSpatialShell = {
    isActive: isSpatialActive,
    syncMode,
    setDockOpen,
    isDockOpen: () => dockOpen,
    setRailCollapsed,
    isRailCollapsed: () => railCollapsed,
    openViewTab,
    registerTab,
    closeTab,
    activateTab: activateBuiltinTab,
    syncHitlBadge
  };
})();
