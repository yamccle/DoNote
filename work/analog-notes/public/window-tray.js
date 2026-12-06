/**
 * [INPUT]: 读取 workspace-dialogs.js 最小化弹窗栈、DoNoteScratchpad 与 DoNoteTasks 运行态任务。
 * [OUTPUT]: 挂载 window.DoNoteWindowTray（W5 多窗口挂起与随手笔记/后台任务悬浮托盘），替代孤立的 ↗ 恢复按钮。
 * [POS]: 底部轻量常驻交互托盘，支持在多个最小化窗口、研读笔记板与可取消长任务间一键切换。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  let trayEl = null;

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
    if (typeof minimizedWorkspaceDialogs !== 'undefined' && minimizedWorkspaceDialogs.size > 0) {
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
    for (const c of chips) host.append(c);
    // Hide legacy single ↗ button when tray is displaying minimized chips
    const legacyResume = $('resumeWorkspaceDialog');
    if (legacyResume && minimizedWorkspaceDialogs?.size > 0) legacyResume.hidden = true;
  }

  document.addEventListener('beforetoggle', () => setTimeout(renderTray, 30), true);
  window.addEventListener('donote-tray-refresh', renderTray);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(renderTray, 200), { once: true });
  else setTimeout(renderTray, 200);

  window.DoNoteWindowTray = { refresh: renderTray };
})();
