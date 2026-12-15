/**
 * [INPUT]: 通过 window.DoNoteThemeSDK.register('ink-vermilion', hooks) 接入宿主生命周期上下文 ctx。
 * [OUTPUT]: 在松烟雅集书斋挂载期间注入 20 枚零重复东方木版套色图标、动态篆刻文房治印牌、研究工坊砚台三态研墨助手与可选柔和提示音；卸载或热重载时零残留清理。
 * [POS]: themes/ink-vermilion 外置皮肤包交互脚本。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
'use strict';

window.DoNoteThemeSDK?.register('ink-vermilion', {
  mount(ctx) {
    const ic = (id, size, body) =>
      `<svg data-ic="iv-${id}" class="dn-tp-svg" width="${size}" height="${size}" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

    const ICONS = {
      /* 侧栏 8 大视图（零重复） */
      all: ic('all', 18, '<rect x="3.5" y="2.5" width="11" height="13" rx="1"/><path d="M2 2.5H16M2 15.5H16"/><path d="M6.5 6.5H11.5M6.5 9.5H11.5"/><circle cx="11" cy="12.5" r="1.4" fill="var(--accent)" stroke="none"/>'),
      plan: ic('plan', 18, '<rect x="3" y="3.5" width="12" height="12" rx="1"/><path d="M6 2V5M12 2V5M3 7H15"/><path d="M6.5 10.5L8.2 12.2L11.8 8.8" stroke="var(--iv-bamboo)" stroke-width="1.6"/>'),
      journal: ic('journal', 18, '<rect x="2.5" y="4.5" width="13" height="10" rx="2"/><ellipse cx="9" cy="8.5" rx="3.8" ry="2.2" fill="var(--iv-indigo)" fill-opacity="0.35" stroke="var(--iv-indigo)"/><path d="M5.5 12H12.5"/>'),
      study: ic('study', 18, '<path d="M9 2V4M5.5 5H12.5L13.5 11H4.5L5.5 5Z"/><path d="M6.5 11V14.5H11.5V11"/><circle cx="9" cy="8" r="1.8" fill="var(--iv-gold)" stroke="none"/>'),
      issue: ic('issue', 18, '<path d="M3.5 3.5H14.5V12.5H9.5L6.5 15V12.5H3.5V3.5Z"/><path d="M9 6V9" stroke="var(--accent)" stroke-width="1.8"/><circle cx="9" cy="10.8" r="1" fill="var(--accent)" stroke="none"/>'),
      resource: ic('resource', 18, '<rect x="2.5" y="3.5" width="13" height="3.5" rx="0.8"/><rect x="2.5" y="7.5" width="13" height="3.5" rx="0.8"/><rect x="2.5" y="11.5" width="13" height="3.5" rx="0.8"/><rect x="11.5" y="4.5" width="2.2" height="1.5" fill="var(--accent)" stroke="none"/><rect x="11.5" y="8.5" width="2.2" height="1.5" fill="var(--iv-indigo)" stroke="none"/>'),
      paper: ic('paper', 18, '<path d="M3 4L7 2.8V14.2L3 15.4V4Z"/><path d="M7 2.8L11 4V15.4L7 14.2"/><path d="M11 4L15 2.8V14.2L11 15.4"/><rect x="8.2" y="6" width="1.6" height="4" fill="var(--accent)" stroke="none"/>'),
      pinned: ic('pinned', 18, '<path d="M7 3.5H11V6.5C11 7.6 10.2 8.2 9 8.2C7.8 8.2 7 7.6 7 6.5V3.5Z"/><rect x="4" y="8.5" width="10" height="6.5" rx="1" fill="var(--accent)" fill-opacity="0.18" stroke="var(--accent)"/><path d="M6.8 11.7H11.2" stroke="var(--accent)"/>'),

      /* 侧栏 3 大创作入口（零重复） */
      notes: ic('notes', 18, '<path d="M13.5 2.5L5.5 10.5L3.5 14.8L7.8 12.8L15.8 4.8L13.5 2.5Z"/><path d="M10.2 5.8L12.5 8.1" stroke="var(--accent)" stroke-width="1.8"/><path d="M3 16H15"/>'),
      studio: ic('studio', 18, '<path d="M5 11.5C5 13.8 6.8 15 9 15C11.2 15 13 13.8 13 11.5H5Z"/><path d="M4 9.5H14L13 11.5H5L4 9.5Z"/><path d="M7 7.5C7 6 8.2 5.5 8.2 4M10.8 7.5C10.8 6 12 5.2 12 3.8" stroke="var(--iv-indigo)"/>'),
      tree: ic('tree', 18, '<path d="M9 15.5V7"/><path d="M9 10.5L5.5 8M9 9L13 6.5"/><circle cx="5.2" cy="7.2" r="2.2" fill="var(--iv-bamboo)" fill-opacity="0.32" stroke="var(--iv-bamboo)"/><circle cx="12.8" cy="5.8" r="2.2" fill="var(--iv-bamboo)" fill-opacity="0.32" stroke="var(--iv-bamboo)"/><circle cx="9" cy="4.2" r="2" fill="var(--iv-bamboo)" fill-opacity="0.32" stroke="var(--iv-bamboo)"/>'),

      /* 设置中心 6 大分组（零重复） */
      general: ic('general', 16, '<rect x="2.5" y="2.5" width="13" height="13" rx="1"/><path d="M2.5 9H15.5M9 2.5V15.5"/><rect x="6.5" y="6.5" width="5" height="5" fill="var(--iv-indigo)" fill-opacity="0.22" stroke="var(--iv-indigo)"/>'),
      appearance: ic('appearance', 16, '<path d="M9 14.5L3 6.5C5.6 4.2 12.4 4.2 15 6.5L9 14.5Z"/><path d="M9 14.5V5.2M9 14.5L6.2 5.8M9 14.5L11.8 5.8"/><circle cx="11.2" cy="7.5" r="1.2" fill="var(--accent)" stroke="none"/>'),
      models: ic('models', 16, '<circle cx="9" cy="9" r="5.8"/><ellipse cx="9" cy="9" rx="5.8" ry="2.4" transform="rotate(-25 9 9)"/><circle cx="9" cy="9" r="1.6" fill="var(--iv-gold)" stroke="none"/>'),
      services: ic('services', 16, '<rect x="3" y="3" width="8" height="12" rx="1"/><path d="M5.5 6.5H8.5M5.5 9.5H8.5"/><path d="M13 5.5V12.5M15 7V11" stroke="var(--iv-bamboo)" stroke-width="1.6"/>'),
      sync: ic('sync', 16, '<path d="M4.5 11.5C3.2 11.5 2.5 10.5 2.5 9.4C2.5 8.2 3.5 7.4 4.7 7.4C5.2 5.6 6.8 4.4 8.8 4.4C11.1 4.4 13 6 13.3 8.2C14.5 8.3 15.5 9.2 15.5 10.3C15.5 11.1 14.8 11.5 13.8 11.5H4.5Z"/><path d="M7.5 14L9.2 12.4L11 14" stroke="var(--iv-indigo)"/>'),
      storage: ic('storage', 16, '<rect x="2.5" y="4.5" width="13" height="10" rx="1.2"/><path d="M2.5 8.5H15.5"/><rect x="7.5" y="7" width="3" height="3" rx="0.5" fill="var(--iv-gold)" stroke="currentColor"/>')
    };

    const STUDIO_ICONS = {
      idle: ic('st-idle', 20, '<rect x="3" y="5" width="12" height="9" rx="2"/><ellipse cx="9" cy="8.5" rx="3.4" ry="1.8" fill="var(--iv-indigo)" fill-opacity="0.35" stroke="var(--iv-indigo)"/>'),
      thinking: ic('st-think', 20, '<circle cx="6.5" cy="10" r="3.5" fill="var(--iv-indigo)" fill-opacity="0.24" stroke="var(--iv-indigo)"/><circle cx="11.5" cy="8.5" r="3.8" fill="var(--accent)" fill-opacity="0.16" stroke="currentColor"/><path d="M4 14.5H14"/>'),
      ready: ic('st-ready', 20, '<rect x="4" y="4" width="10" height="10" rx="1.5" fill="var(--accent)" fill-opacity="0.16" stroke="var(--accent)"/><path d="M6.8 9.2L8.5 10.9L11.8 7.4" stroke="var(--accent)" stroke-width="1.8"/>')
    };

    const NAV = {
      all: ICONS.all, plan: ICONS.plan, journal: ICONS.journal, study: ICONS.study,
      issue: ICONS.issue, resource: ICONS.resource, paper: ICONS.paper, pinned: ICONS.pinned
    };
    const SET = {
      general: ICONS.general, appearance: ICONS.appearance, models: ICONS.models,
      services: ICONS.services, sync: ICONS.sync, storage: ICONS.storage
    };
    const TIERS = [
      { title: '童生', glyph: '蒙' },
      { title: '秀才', glyph: '秀' },
      { title: '举人', glyph: '举' },
      { title: '翰林', glyph: '翰' },
      { title: '大儒', glyph: '儒' }
    ];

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

    function syncSealCard() {
      const rail = document.getElementById('workspaceRail');
      const existing = document.getElementById('ivSealCard');
      if (!ctx.getPref('sealBadge', true) || !rail) {
        existing?.remove();
        return;
      }
      const s = ctx.getScholarStats();
      const tier = TIERS[Math.min(TIERS.length - 1, Math.floor((s.level - 1) / 3))];
      let card = existing;
      if (!card) {
        card = document.createElement('button');
        card.type = 'button';
        card.id = 'ivSealCard';
        card.className = 'iv-seal-card';
        card.addEventListener('click', () => {
          if (ctx.getPref('audio', false)) ctx.playBlip('chime');
          if (window.DoNoteAchievements?.openHall) window.DoNoteAchievements.openHall();
          else document.querySelector('#workspaceRail [data-rail-view="pinned"]')?.click();
        });
      }
      const avatarBtn = rail.querySelector('button.rail-avatar');
      if (avatarBtn && card.nextElementSibling !== avatarBtn) rail.insertBefore(card, avatarBtn);
      else if (!avatarBtn && card.parentElement !== rail) rail.append(card);

      const filled = Math.max(s.pct > 0 ? 1 : 0, Math.round(s.pct / 10));
      let bar = '<div class="iv-bamboo-bar" aria-hidden="true">';
      for (let i = 0; i < 10; i++) bar += i < filled ? '<i></i>' : '<i class="off"></i>';
      bar += '</div>';

      card.title = `${tier.title} · LV.${s.level}（经验 ${s.exp}）\n记录 ${s.records} · 文献 ${s.resources} · 精读 ${s.notes} · 已解决 ${s.solved} · 活跃 ${s.activeDays} 天 · 成就 ${s.unlockedAch} 枚`;
      card.setAttribute('aria-label', `文房治印牌 ${tier.title} LV.${s.level}，进度 ${s.pct}%`);
      card.innerHTML =
        `<span class="iv-seal-stamp" aria-hidden="true">${tier.glyph}</span>` +
        `<span class="iv-seal-info"><span class="iv-seal-top"><strong>LV.${s.level}</strong><span>${tier.title}</span></span>${bar}</span>`;
    }

    function syncStudioInk() {
      const chatPane = document.getElementById('studioChatPane');
      const existing = document.getElementById('ivStudioInkBar');
      if (!ctx.getPref('sealBadge', true) || !chatPane) {
        existing?.remove();
        return;
      }
      const stopBtn = document.getElementById('studioStopBtn');
      const busy = !!(stopBtn && !stopBtn.hidden);
      const hasMsg = !!chatPane.querySelector('.studio-msg');
      const state = busy ? 'thinking' : (hasMsg ? 'ready' : 'idle');
      const tag = busy ? '墨云氤氲' : (hasMsg ? '朱批就绪' : '静砚待墨');
      const copy = busy ? '正在披阅所选卷帙并核验页码引文…'
        : hasMsg ? '朱批已就 · 点击回答中的 [E#] 夹注徽章对照原文出处'
        : '书斋静砚待命中 · 直接发问即自动甄选文献并溯源引文';

      let bar = existing;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'ivStudioInkBar';
        bar.className = 'iv-studio-ink-bar';
        const messages = document.getElementById('studioMessages');
        if (messages) chatPane.insertBefore(bar, messages);
        else chatPane.append(bar);
      }
      if (bar.dataset.state !== state) {
        bar.dataset.state = state;
        bar.innerHTML =
          `<span class="iv-ink-medallion" aria-hidden="true">${STUDIO_ICONS[state]}</span>` +
          `<div class="iv-ink-body"><span class="iv-ink-seal-tag">${tag}</span><span class="iv-ink-text">${copy}</span></div>`;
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
      syncSealCard();
      syncStudioInk();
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

    const onPref = e => { if (e.detail?.themeId === 'ink-vermilion') schedule(); };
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
      document.getElementById('ivSealCard')?.remove();
      document.getElementById('ivStudioInkBar')?.remove();
    });

    schedule();
  }
});
