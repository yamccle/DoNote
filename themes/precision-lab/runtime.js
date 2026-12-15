/**
 * [INPUT]: 通过 window.DoNoteThemeSDK.register('precision-lab', hooks) 接入宿主生命周期上下文 ctx。
 * [OUTPUT]: 在瑞士精密仪器室皮肤挂载期间注入 20 枚零重复工程线框双色图标、科研遥测仪 LCD 真实数据挂件、研究工坊三态示波信号栏与可选轻柔提示音；卸载或热重载时零残留清理。
 * [POS]: themes/precision-lab 外置皮肤包交互脚本。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
'use strict';

window.DoNoteThemeSDK?.register('precision-lab', {
  mount(ctx) {
    const ic = (id, size, body) =>
      `<svg data-ic="pl-${id}" class="dn-tp-svg" width="${size}" height="${size}" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${body}</svg>`;

    const ICONS = {
      /* 侧栏 8 大视图（零重复） */
      all: ic('all', 18, '<rect x="2.5" y="2.5" width="5.5" height="5.5" fill="var(--accent)" stroke="var(--accent)"/><rect x="10" y="2.5" width="5.5" height="5.5"/><rect x="2.5" y="10" width="5.5" height="5.5"/><rect x="10" y="10" width="5.5" height="5.5"/>'),
      plan: ic('plan', 18, '<path d="M2.5 14.5H15.5"/><path d="M3 11.5H6V6H10V11.5H12.5V4.5H15"/><circle cx="6" cy="6" r="1.4" fill="var(--accent)" stroke="none"/><circle cx="12.5" cy="4.5" r="1.4" fill="var(--accent)" stroke="none"/>'),
      journal: ic('journal', 18, '<rect x="3.5" y="3.5" width="11" height="12"/><path d="M6.5 2V5M11.5 2V5"/><path d="M6 8.5H12M6 11.5H10"/><rect x="10.5" y="11" width="2" height="2" fill="var(--accent)" stroke="none"/>'),
      study: ic('study', 18, '<path d="M2.5 6.5H5.5M2.5 11.5H5.5M5.5 4.5V13.5H9.5C12 13.5 13.5 11.6 13.5 9C13.5 6.4 12 4.5 9.5 4.5H5.5Z"/><path d="M13.5 9H15.8"/><circle cx="15" cy="9" r="1.4" fill="var(--accent)" stroke="none"/>'),
      issue: ic('issue', 18, '<rect x="2.5" y="3" width="13" height="12"/><path d="M4.5 10.5H7L8.5 5.5L10.5 12.5L12 10.5H13.5"/><circle cx="8.5" cy="5.5" r="1.4" fill="var(--accent)" stroke="none"/>'),
      resource: ic('resource', 18, '<rect x="3" y="2.5" width="12" height="4"/><rect x="3" y="7" width="12" height="4"/><rect x="3" y="11.5" width="12" height="4"/><rect x="5" y="4" width="2" height="1" fill="var(--accent)" stroke="none"/><rect x="5" y="8.5" width="2" height="1" fill="var(--ok)" stroke="none"/><rect x="5" y="13" width="2" height="1" fill="currentColor" stroke="none"/>'),
      paper: ic('paper', 18, '<rect x="3" y="2.5" width="12" height="13"/><path d="M9 5.5V12.5M5.5 9H12.5"/><circle cx="9" cy="9" r="1.6" stroke="var(--accent)"/>'),
      pinned: ic('pinned', 18, '<path d="M5.5 3.5H12.5L11.5 8.5L13.5 10.5H4.5L6.5 8.5L5.5 3.5Z"/><path d="M9 10.5V15.5"/><rect x="7.5" y="5" width="3" height="2" fill="var(--accent)" stroke="none"/>'),

      /* 侧栏 3 大创作入口（零重复） */
      notes: ic('notes', 18, '<path d="M13.5 2.5L15.5 4.5L6.5 13.5L3 14.5L4 11L13.5 2.5Z"/><path d="M11 5L13 7" stroke="var(--accent)" stroke-width="2"/><path d="M3 16H15"/>'),
      studio: ic('studio', 18, '<rect x="2" y="3.5" width="14" height="11"/><path d="M4 9.5C5.5 5.5 7.5 5.5 9 9.5C10.5 13.5 12.5 13.5 14 9.5" stroke="var(--accent)"/>'),
      tree: ic('tree', 18, '<rect x="6" y="6" width="6" height="6"/><rect x="8" y="8" width="2" height="2" fill="var(--accent)" stroke="none"/><path d="M7.5 2.5V6M10.5 2.5V6M7.5 12V15.5M10.5 12V15.5M2.5 7.5H6M2.5 10.5H6M12 7.5H15.5M12 10.5H15.5"/>'),

      /* 设置中心 6 大分组（零重复） */
      general: ic('general', 16, '<circle cx="9" cy="9" r="5.5"/><path d="M9 9L12.5 5.5" stroke="var(--accent)" stroke-width="1.8"/><path d="M9 1.5V3M16.5 9H15M9 16.5V15M1.5 9H3"/>'),
      appearance: ic('appearance', 16, '<polygon points="9,2.5 15.5,14.5 2.5,14.5"/><path d="M9 7V12.5" stroke="var(--accent)" stroke-width="1.8"/>'),
      models: ic('models', 16, '<rect x="4" y="4" width="10" height="10"/><circle cx="9" cy="9" r="2" fill="var(--accent)" stroke="none"/><path d="M9 1.5V4M9 14V16.5M1.5 9H4M14 9H16.5"/>'),
      services: ic('services', 16, '<path d="M3.5 13V8.5M6.5 13V5M9.5 13V3.5M12.5 13V7M15.5 13V10"/><rect x="8.7" y="3" width="1.6" height="4" fill="var(--accent)" stroke="none"/>'),
      sync: ic('sync', 16, '<path d="M9 15V5M5.5 8.5L9 5L12.5 8.5"/><path d="M3.5 14.5H14.5"/><circle cx="9" cy="4.2" r="1.5" fill="var(--accent)" stroke="none"/>'),
      storage: ic('storage', 16, '<rect x="3" y="3" width="12" height="12"/><path d="M3 10.5H15"/><rect x="11.5" y="12" width="2" height="1.5" fill="var(--ok)" stroke="none"/><rect x="5" y="5.5" width="4" height="2" fill="var(--accent)" stroke="none"/>')
    };

    const WAVES = {
      idle: '<svg class="pl-wave-svg" width="60" height="24" viewBox="0 0 60 24" fill="none" aria-hidden="true"><path d="M2 12H58" stroke="var(--pl-lcd-muted)" stroke-width="1.4" stroke-dasharray="3 3"/><circle cx="30" cy="12" r="2.2" fill="var(--pl-led-warn)"/></svg>',
      thinking: '<svg class="pl-wave-svg" width="76" height="24" viewBox="0 0 76 24" fill="none" aria-hidden="true"><path d="M0 12 Q4 3 8 12 T16 12 T24 12 T32 12 T40 12 T48 12 T56 12 T64 12 T72 12" stroke="var(--accent)" stroke-width="1.6"/></svg>',
      ready: '<svg class="pl-wave-svg" width="60" height="24" viewBox="0 0 60 24" fill="none" aria-hidden="true"><path d="M2 16H12V7H24V16H36V7H48V16H58" stroke="var(--ok)" stroke-width="1.6"/></svg>'
    };

    const NAV = {
      all: ICONS.all, plan: ICONS.plan, journal: ICONS.journal, study: ICONS.study,
      issue: ICONS.issue, resource: ICONS.resource, paper: ICONS.paper, pinned: ICONS.pinned
    };
    const SET = {
      general: ICONS.general, appearance: ICONS.appearance, models: ICONS.models,
      services: ICONS.services, sync: ICONS.sync, storage: ICONS.storage
    };
    const RANKS = ['INTERN', 'ENG', 'SR.ENG', 'LEAD', 'FELLOW'];

    let raf = 0;
    let studioObs = null;

    function syncIcons() {
      const rail = document.getElementById('workspaceRail');
      if (rail) {
        rail.querySelectorAll('button[data-rail-view]').forEach(btn => {
          if (btn.dataset.railView !== 'account') ctx.swapIcon(btn, NAV[btn.dataset.railView] || ICONS.paper);
        });
        ctx.swapIcon(document.getElementById('railOpenNotesStudio'), ICONS.notes);
        ctx.swapIcon(document.getElementById('railOpenStudio'), ICONS.studio);
        ctx.swapIcon(document.getElementById('railOpenKnowledgeTree'), ICONS.tree);
      }
      const settings = document.getElementById('desktopSettings');
      if (settings) {
        settings.querySelectorAll('[data-settings-group]').forEach(tab => {
          if (SET[tab.dataset.settingsGroup]) ctx.swapIcon(tab, SET[tab.dataset.settingsGroup]);
        });
      }
    }

    function syncTelemetry() {
      const rail = document.getElementById('workspaceRail');
      const existing = document.getElementById('plTelemetryCard');
      if (!ctx.getPref('telemetryDeck', true) || !rail) {
        existing?.remove();
        return;
      }
      const s = ctx.getScholarStats();
      const rank = RANKS[Math.min(RANKS.length - 1, Math.floor((s.level - 1) / 3))];
      let card = existing;
      if (!card) {
        card = document.createElement('button');
        card.type = 'button';
        card.id = 'plTelemetryCard';
        card.className = 'pl-telemetry-card';
        card.addEventListener('click', () => {
          if (ctx.getPref('audio', false)) ctx.playBlip('chime');
          if (window.DoNoteAchievements?.openHall) window.DoNoteAchievements.openHall();
          else document.querySelector('#workspaceRail [data-rail-view="pinned"]')?.click();
        });
      }
      const avatarBtn = rail.querySelector('button.rail-avatar');
      if (avatarBtn && card.nextElementSibling !== avatarBtn) rail.insertBefore(card, avatarBtn);
      else if (!avatarBtn && card.parentElement !== rail) rail.append(card);

      const filled = Math.max(s.pct > 0 ? 1 : 0, Math.round((s.pct / 100) * 12));
      let vu = '<div class="pl-vu-bar" aria-hidden="true">';
      for (let i = 0; i < 12; i++) {
        const cls = i >= filled ? 'off' : (i >= 10 ? 'hi' : (i >= 7 ? 'mid' : ''));
        vu += `<i${cls ? ' class="' + cls + '"' : ''}></i>`;
      }
      vu += '</div>';

      card.title = `${rank} · LV.${s.level}（经验 ${s.exp}）\n记录 ${s.records} · 文献 ${s.resources} · 精读 ${s.notes} · 已解决 ${s.solved} · 活跃 ${s.activeDays} 天 · 成就 ${s.unlockedAch} 枚`;
      card.setAttribute('aria-label', `科研遥测仪 LV.${s.level} ${rank}，进度 ${s.pct}%`);
      card.innerHTML =
        `<div class="pl-tel-top"><span class="pl-tel-head"><i class="pl-tel-led" aria-hidden="true"></i><span class="pl-tel-lv">LV.${s.level}</span></span><span class="pl-tel-rank">${rank}</span></div>` +
        vu +
        `<div class="pl-tel-meta"><span>REC ${s.records}</span><span>D${s.activeDays}</span></div>`;
    }

    function syncStudioSignal() {
      const chatPane = document.getElementById('studioChatPane');
      const existing = document.getElementById('plStudioSignalBar');
      if (!ctx.getPref('telemetryDeck', true) || !chatPane) {
        existing?.remove();
        return;
      }
      const stopBtn = document.getElementById('studioStopBtn');
      const busy = !!(stopBtn && !stopBtn.hidden);
      const hasMsg = !!chatPane.querySelector('.studio-msg');
      const state = busy ? 'thinking' : (hasMsg ? 'ready' : 'idle');
      const badge = busy ? 'SAMPLING' : (hasMsg ? 'LOCKED' : 'STANDBY');
      const copy = busy ? '正在扫描已选文献并交叉核验页码引文…'
        : hasMsg ? '引文信号已锁定 · 点击 [E#] 铭牌对照原文出处'
        : '信号台待命中 · 直接输入研究问题自动匹配文献引文';

      let bar = existing;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'plStudioSignalBar';
        bar.className = 'pl-studio-signal-bar';
        const messages = document.getElementById('studioMessages');
        if (messages) chatPane.insertBefore(bar, messages);
        else chatPane.append(bar);
      }
      if (bar.dataset.state !== state) {
        bar.dataset.state = state;
        bar.innerHTML =
          `<span class="pl-signal-scope" aria-hidden="true">${WAVES[state]}</span>` +
          `<div class="pl-signal-info"><span class="pl-signal-badge">${badge}</span><span class="pl-signal-text">${copy}</span></div>`;
      }
    }

    function watchStudio() {
      const studio = document.getElementById('researchStudioDialog');
      if (studio && !studioObs) {
        studioObs = new MutationObserver(() => schedule());
        studioObs.observe(studio, { attributes: true, attributeFilter: ['open', 'hidden'], subtree: true, childList: true });
      }
    }

    function runSync() {
      raf = 0;
      watchStudio();
      syncIcons();
      syncTelemetry();
      syncStudioSignal();
    }

    function schedule() {
      if (!raf) raf = requestAnimationFrame(runSync);
    }

    const rail = document.getElementById('workspaceRail');
    const railObs = rail ? new MutationObserver(schedule) : null;
    railObs?.observe(rail, { childList: true });

    const bodyObs = new MutationObserver(() => {
      if (!studioObs && document.getElementById('researchStudioDialog')) schedule();
    });
    bodyObs.observe(document.body, { childList: true });

    const onPref = e => { if (e.detail?.themeId === 'precision-lab') schedule(); };
    const onClick = e => {
      if (!ctx.getPref('audio', false)) return;
      const btn = e.target?.closest?.('button, [role="tab"]');
      if (btn && !btn.disabled) ctx.playBlip('click');
    };

    window.addEventListener('donote-theme-pack-pref', onPref);
    document.addEventListener('workspace-records-changed', schedule);
    document.addEventListener('click', onClick, { passive: true });

    ctx.onCleanup(() => {
      if (raf) cancelAnimationFrame(raf);
      railObs?.disconnect();
      studioObs?.disconnect();
      bodyObs.disconnect();
      window.removeEventListener('donote-theme-pack-pref', onPref);
      document.removeEventListener('workspace-records-changed', schedule);
      document.removeEventListener('click', onClick);
      document.getElementById('plTelemetryCard')?.remove();
      document.getElementById('plStudioSignalBar')?.remove();
    });

    schedule();
  }
});
