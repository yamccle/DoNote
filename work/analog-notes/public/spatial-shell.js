/**
 * [INPUT]: 监听 donote-ui-style-change、工作台视图切换与阅读器状态，读取 appState 与 window.DoNoteEvidence。
 * [OUTPUT]: 挂载 window.DoNoteSpatialShell，在 data-ui-style="spatial" 下提供顶部多标签工作条、可拖拽左右分屏停靠框架与一键无损切回经典模式能力。
 * [POS]: 新一代空间工作台（Spatial Agentic Workspace）的核心布局外壳，与经典模式完全正交解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const DOCK_WIDTH_KEY = 'donote-spatial-dock-w-v1';
  const RAIL_COLLAPSE_KEY = 'donote-spatial-rail-collapsed-v1';
  const JOURNAL_VIEWS = ['issue', 'journal', 'study', 'plan'];
  const VIEW_TAB_META = {
    resource: { title: '文献与媒体库', icon: '📚' },
    paper: { title: '文献笔记', icon: '📝' },
    issue: { title: '问题与课题', icon: '🧭' },
    journal: { title: '工作日志', icon: '💼' },
    study: { title: '学习日志', icon: '🎓' },
    plan: { title: '计划', icon: '📅' },
    pinned: { title: '置顶收藏', icon: '📌' }
  };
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
      splitBtn.textContent = `◫ ${tr('分屏协同')}`;
      splitBtn.title = tr('开启或收起右侧停靠式 AI 研究协同分屏');
      splitBtn.onclick = () => setDockOpen(!dockOpen);

      const studioBtn = document.createElement('button');
      studioBtn.type = 'button';
      studioBtn.id = 'spatialFullStudioBtn';
      studioBtn.className = 'spatial-strip-pill';
      studioBtn.textContent = `✦ ${tr('全屏工坊')}`;
      studioBtn.onclick = () => window.DoNoteStudio?.open?.();

      rightTools.append(hitlBtn, splitBtn, studioBtn);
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
    if (!btn) return;
    const pid = typeof appState !== 'undefined' ? appState?.activeId : '';
    const pendingDrafts = window.DoNoteEvidence?.listDrafts?.(pid)?.filter(d => d.state === 'pending')?.length || 0;
    const staging = window.DoNoteStudioState?.getState?.()?.stagingProposals?.length || 0;
    const total = pendingDrafts + staging;
    btn.hidden = total === 0;
    if (total > 0) btn.textContent = `⏸ ${tr('待审')} ${total}`;
  }

  function registerTab({ id, title, icon = '📄', kind = 'doc', onActivate }) {
    if (!id) return;
    const existing = dynamicTabs.find(t => t.id === id);
    if (existing) {
      existing.title = title || existing.title;
      existing.icon = icon || existing.icon;
      existing.onActivate = onActivate || existing.onActivate;
    } else {
      dynamicTabs.push({ id, title: title || '文档', icon, kind, onActivate });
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

  function renderJournalBar(currentView) {
    if (!isSpatialActive() || !JOURNAL_VIEWS.includes(currentView)) {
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
    const meta = VIEW_TAB_META[targetView] || { title: targetView, icon: '📄' };
    const isJournal = JOURNAL_VIEWS.includes(targetView);
    const tabId = isJournal ? 'view:journal-hub' : `view:${targetView}`;
    const tabTitle = isJournal ? tr(meta.title) : tr(meta.title);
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
      icon: meta.icon,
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
    homeBtn.textContent = `✦ ${tr('空间首页')}`;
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
      btn.textContent = `${tab.icon} ${tab.title.slice(0, 22)}${tab.title.length > 22 ? '…' : ''}`;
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
  }

  function syncJournalGroupActive(currentView) {
    const grp = document.getElementById('spatialJournalGroupBtn');
    if (!grp) return;
    const isJ = JOURNAL_VIEWS.includes(currentView);
    grp.classList.toggle('is-active', isJ);
    if (isJ) grp.setAttribute('aria-current', 'page');
    else grp.removeAttribute('aria-current');
  }

  function enhanceSpatialRail() {
    const rail = document.getElementById('workspaceRail');
    if (!rail) return;
    if (!isSpatialActive()) {
      rail.querySelector('#spatialJournalGroupBtn')?.remove();
      rail.querySelector('#spatialRailCollapseBtn')?.remove();
      document.documentElement.classList.remove('spatial-rail-collapsed', 'spatial-journal-expanded');
      return;
    }

    // 1. Group issue/journal/study/plan under a clean collapsible "研究记录" entry
    const firstJournal = rail.querySelector('[data-rail-view="issue"], [data-rail-view="journal"], [data-rail-view="study"], [data-rail-view="plan"]');
    if (firstJournal && !rail.querySelector('#spatialJournalGroupBtn')) {
      let totalCount = 0;
      for (const v of JOURNAL_VIEWS) {
        const b = rail.querySelector(`[data-rail-view="${v}"]`);
        if (b) {
          b.dataset.spatialJournalItem = '1';
          const cnt = Number(b.dataset.railBadge || 0);
          if (Number.isFinite(cnt)) totalCount += cnt;
        }
      }
      const grp = document.createElement('button');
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
      if (totalCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'rail-count';
        badge.textContent = String(totalCount);
        right.append(badge);
      }
      const chev = document.createElement('span');
      chev.className = 'spatial-group-chev';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = journalExpanded ? '▾' : '▸';
      chev.onclick = ev => {
        ev.stopPropagation();
        journalExpanded = !journalExpanded;
        document.documentElement.classList.toggle('spatial-journal-expanded', journalExpanded);
        chev.textContent = journalExpanded ? '▾' : '▸';
      };
      right.append(chev);
      grp.append(ico, lbl, right);
      grp.onclick = () => openViewTab(lastJournalView);
      firstJournal.before(grp);
    } else {
      for (const v of JOURNAL_VIEWS) {
        const b = rail.querySelector(`[data-rail-view="${v}"]`);
        if (b) b.dataset.spatialJournalItem = '1';
      }
    }
    document.documentElement.classList.toggle('spatial-journal-expanded', journalExpanded);

    // 2. Inject Rail Collapse Toggle button above the account avatar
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
      const avatar = rail.querySelector('.rail-avatar');
      if (avatar) avatar.before(btn);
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

    // Track workspace rail navigation to sync Spatial Home vs Archive view & dynamic tabs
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
