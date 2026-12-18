/**
 * [INPUT]: 读取 workspace-dialogs.js 最小化弹窗栈、DoNoteScratchpad 与 DoNoteCompanionReader 状态，持久化托盘折叠与坐标至 localStorage。
 * [OUTPUT]: 挂载 window.DoNoteWindowTray（W5 多窗口挂起与随手笔记/独立阅读窗悬浮托盘），支持一键折叠、自由拖拽定位与双击复位。
 * [POS]: 底部轻量常驻交互托盘，兼顾多窗口快速切换与不遮挡阅读器侧栏操作按钮的自由避让体验。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const STORAGE_KEY = 'donote-window-tray-state-v1';
  const MARGIN = 8;
  const DRAG_THRESHOLD = 4;
  let trayEl = null;
  let suppressClickUntil = 0;

  function loadTrayState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          collapsed: Boolean(raw.collapsed),
          left: Number.isFinite(raw.left) ? raw.left : null,
          top: Number.isFinite(raw.top) ? raw.top : null
        };
      }
    } catch {}
    return { collapsed: false, left: null, top: null };
  }

  let trayState = loadTrayState();

  function saveTrayState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(trayState)); } catch {}
  }

  function applyPosition(el) {
    if (!el || el.hidden) return;
    if (Number.isFinite(trayState.left) && Number.isFinite(trayState.top)) {
      const rect = el.getBoundingClientRect();
      const width = rect.width || (trayState.collapsed ? 36 : 220);
      const height = rect.height || 38;
      const maxLeft = Math.max(MARGIN, window.innerWidth - width - MARGIN);
      const maxTop = Math.max(MARGIN, window.innerHeight - height - MARGIN);
      const left = Math.round(Math.max(MARGIN, Math.min(maxLeft, trayState.left)));
      const top = Math.round(Math.max(MARGIN, Math.min(maxTop, trayState.top)));
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    } else {
      el.style.left = '';
      el.style.top = '';
      el.style.right = '';
      el.style.bottom = '';
    }
  }

  function bindDrag(triggerEl, hostEl) {
    triggerEl.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      const rect = hostEl.getBoundingClientRect();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const ox = startX - rect.left;
      const oy = startY - rect.top;
      let moved = false;
      try { triggerEl.setPointerCapture(ev.pointerId); } catch {}

      const onMove = mv => {
        if (!moved && Math.hypot(mv.clientX - startX, mv.clientY - startY) < DRAG_THRESHOLD) return;
        if (!moved) {
          moved = true;
          hostEl.classList.add('is-dragging');
        }
        const curRect = hostEl.getBoundingClientRect();
        const maxLeft = Math.max(MARGIN, window.innerWidth - curRect.width - MARGIN);
        const maxTop = Math.max(MARGIN, window.innerHeight - curRect.height - MARGIN);
        trayState.left = Math.round(Math.max(MARGIN, Math.min(maxLeft, mv.clientX - ox)));
        trayState.top = Math.round(Math.max(MARGIN, Math.min(maxTop, mv.clientY - oy)));
        hostEl.style.left = trayState.left + 'px';
        hostEl.style.top = trayState.top + 'px';
        hostEl.style.right = 'auto';
        hostEl.style.bottom = 'auto';
      };

      const onEnd = () => {
        triggerEl.removeEventListener('pointermove', onMove);
        triggerEl.removeEventListener('pointerup', onEnd);
        triggerEl.removeEventListener('pointercancel', onEnd);
        hostEl.classList.remove('is-dragging');
        if (moved) {
          suppressClickUntil = Date.now() + 260;
          saveTrayState();
        }
      };

      triggerEl.addEventListener('pointermove', onMove);
      triggerEl.addEventListener('pointerup', onEnd);
      triggerEl.addEventListener('pointercancel', onEnd);
    });
  }

  function setCollapsed(next) {
    trayState.collapsed = Boolean(next);
    saveTrayState();
    renderTray();
  }

  function resetPosition() {
    trayState.left = null;
    trayState.top = null;
    saveTrayState();
    applyPosition(trayEl);
  }

  function ensureTray() {
    if (trayEl && trayEl.isConnected) return trayEl;
    trayEl = document.createElement('div');
    trayEl.id = 'donoteWindowTray';
    trayEl.className = 'donote-window-tray';
    trayEl.setAttribute('aria-label', '活动窗口与随手笔记托盘');
    document.body.append(trayEl);
    return trayEl;
  }

  function syncParent() {
    if (!trayEl) return;
    const parent = (typeof topWorkspaceModal === 'function' ? topWorkspaceModal() : null) || document.body;
    if (trayEl.parentElement !== parent) parent.append(trayEl);
  }

  function renderTray() {
    const host = ensureTray();
    syncParent();
    host.replaceChildren();

    const chips = [];
    // 1. Minimized dialogs chips (from workspace-dialogs.js)
    const minimizedCount = typeof minimizedWorkspaceDialogs !== 'undefined' ? minimizedWorkspaceDialogs.size : 0;
    if (minimizedCount > 0) {
      for (const [dialog, state] of minimizedWorkspaceDialogs.entries()) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'donote-tray-chip';
        chip.title = '恢复窗口：' + (state.title || dialog.id);
        const label = document.createElement('span');
        label.textContent = '↗ ' + (state.title || dialog.id);
        chip.append(label);
        chip.onclick = () => {
          if (typeof resumeWorkspaceDialog === 'function') resumeWorkspaceDialog(dialog);
          else $('resumeWorkspaceDialog')?.click();
          renderTray();
        };
        chips.push(chip);
      }
    }

    // 2. Quick Scratchpad chip when inside reader/studio or when scratchpad is open
    const inDeepWork = Boolean($('reader')?.open || $('researchStudioDialog')?.open || $('knowledgeTreeDialog')?.open);
    if (inDeepWork || window.DoNoteScratchpad?.isOpen?.()) {
      const spBtn = document.createElement('button');
      spBtn.type = 'button';
      spBtn.className = 'donote-tray-chip is-scratchpad';
      spBtn.title = '打开或收起悬浮随手研读笔记板';
      const label = document.createElement('span');
      label.textContent = window.DoNoteScratchpad?.isOpen?.() ? '✎ 收起笔记板' : '✎ 研读笔记板';
      spBtn.append(label);
      spBtn.onclick = () => {
        window.DoNoteScratchpad?.toggle?.();
        renderTray();
      };
      chips.push(spBtn);
    }

    // 3. Detach Companion Reader button when #reader is open
    if ($('reader')?.open && window.DoNoteCompanionReader?.canDetach?.()) {
      const detBtn = document.createElement('button');
      detBtn.type = 'button';
      detBtn.className = 'donote-tray-chip';
      detBtn.title = '将当前阅读文档分离到独立伴随窗口（双屏对照 / 与研究工坊实时联动）';
      const label = document.createElement('span');
      label.textContent = '⧉ 独立阅读窗';
      detBtn.append(label);
      detBtn.onclick = () => window.DoNoteCompanionReader?.detachActive?.();
      chips.push(detBtn);
    }

    if (!chips.length) {
      host.hidden = true;
      return;
    }

    host.hidden = false;
    host.classList.toggle('is-collapsed', trayState.collapsed);

    if (trayState.collapsed) {
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'donote-tray-expand-btn';
      expandBtn.title = '展开研读笔记板与独立阅读窗（按住可拖动位置，双击复位）';
      expandBtn.setAttribute('aria-label', '展开悬浮托盘');
      expandBtn.textContent = minimizedCount > 0 ? `✎ ${minimizedCount}` : '✎';
      bindDrag(expandBtn, host);
      expandBtn.onclick = () => {
        if (Date.now() < suppressClickUntil) return;
        setCollapsed(false);
      };
      expandBtn.ondblclick = ev => {
        ev.preventDefault();
        resetPosition();
      };
      host.append(expandBtn);
    } else {
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'donote-tray-handle';
      handle.title = '按住拖动悬浮栏位置（双击复位默认位置）';
      handle.setAttribute('aria-label', '拖动悬浮托盘位置');
      handle.textContent = '⋮⋮';
      bindDrag(handle, host);
      handle.ondblclick = ev => {
        ev.preventDefault();
        resetPosition();
      };

      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'donote-tray-toggle';
      collapseBtn.title = '折叠悬浮栏';
      collapseBtn.setAttribute('aria-label', '折叠悬浮托盘');
      collapseBtn.textContent = '›';
      collapseBtn.onclick = () => setCollapsed(true);

      host.append(handle, ...chips, collapseBtn);
    }

    applyPosition(host);
    requestAnimationFrame(() => applyPosition(host));

    // Hide legacy single ↗ button when tray is displaying minimized chips
    const legacyResume = $('resumeWorkspaceDialog');
    if (legacyResume && minimizedCount > 0) legacyResume.hidden = true;
  }

  document.addEventListener('beforetoggle', () => setTimeout(renderTray, 30), true);
  window.addEventListener('donote-tray-refresh', renderTray);
  window.addEventListener('resize', () => applyPosition(trayEl));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(renderTray, 200), { once: true });
  else setTimeout(renderTray, 200);

  window.DoNoteWindowTray = {
    refresh: renderTray,
    setCollapsed,
    resetPosition,
    isCollapsed: () => trayState.collapsed
  };
})();
