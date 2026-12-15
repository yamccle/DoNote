/**
 * [INPUT]: 通过 window.DoNoteThemeSDK.register('solarpunk-conservatory', hooks) 接入宿主生命周期上下文 ctx。
 * [OUTPUT]: 在晨露玻璃花房挂载期间注入 20 枚零重复植物标本与玻璃器皿图标、5 阶段真实成长知识生态瓶盆栽、研究工坊萤火虫三态向导与可选露珠轻音；卸载或热重载时零残留清理。
 * [POS]: themes/solarpunk-conservatory 外置皮肤包交互脚本。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
'use strict';

window.DoNoteThemeSDK?.register('solarpunk-conservatory', {
  mount(ctx) {
    const ic = (id, size, body) =>
      `<svg data-ic="sc-${id}" class="dn-tp-svg" width="${size}" height="${size}" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

    const ICONS = {
      /* 侧栏 8 大视图（零重复） */
      all: ic('all', 18, '<path d="M3 13.5H15V9.5C15 6 12.3 3.5 9 3.5C5.7 3.5 3 6 3 9.5V13.5Z"/><path d="M9 3.5V13.5M4.5 9.5H13.5"/><circle cx="12.5" cy="6.2" r="1.4" fill="var(--sc-amber)" stroke="none"/>'),
      plan: ic('plan', 18, '<circle cx="9" cy="9.5" r="5.5"/><path d="M9 4V2.5M9 9.5L12.2 6.8" stroke="var(--sc-amber)" stroke-width="1.7"/><path d="M5 15H13"/>'),
      journal: ic('journal', 18, '<rect x="3" y="2.5" width="12" height="13" rx="2"/><path d="M9 12.5C9 9.5 11 7.2 12.6 5.8C10 6 7.4 7.5 6.8 10.5C6.5 11.7 7.6 12.6 9 12.5Z" fill="var(--strong)" fill-opacity="0.24" stroke="var(--strong)"/>'),
      study: ic('study', 18, '<ellipse cx="9" cy="11.5" rx="6" ry="3.2"/><path d="M9 11.5V6.5"/><path d="M9 7.8C7.2 7.5 6 6.2 6.2 4.8C7.6 4.8 8.8 5.8 9 7.8Z" fill="var(--strong)" fill-opacity="0.28" stroke="var(--strong)"/><path d="M9 7.2C10.8 6.8 12 5.4 11.8 4C10.4 4 9.2 5.2 9 7.2Z" fill="var(--strong)" fill-opacity="0.28" stroke="var(--strong)"/>'),
      issue: ic('issue', 18, '<circle cx="8" cy="8" r="4.8"/><path d="M11.6 11.6L15.2 15.2"/><path d="M8 5.8C9 7 9.4 8 9.4 8.6C9.4 9.5 8.8 10.2 8 10.2C7.2 10.2 6.6 9.5 6.6 8.6C6.6 8 7 7 8 5.8Z" fill="var(--sc-amber)" stroke="var(--sc-amber)"/>'),
      resource: ic('resource', 18, '<rect x="2.5" y="5" width="3.8" height="9.5" rx="1.2"/><rect x="7.1" y="3.5" width="3.8" height="11" rx="1.2"/><rect x="11.7" y="6" width="3.8" height="8.5" rx="1.2"/><rect x="3.4" y="10" width="2" height="3.2" fill="var(--strong)" stroke="none"/><rect x="8" y="8.5" width="2" height="4.8" fill="var(--info)" stroke="none"/><rect x="12.6" y="10.2" width="2" height="3" fill="var(--sc-amber)" stroke="none"/>'),
      paper: ic('paper', 18, '<path d="M3 4C5 3 7.5 3.3 9 4.5C10.5 3.3 13 3 15 4V14C13 13 10.5 13.3 9 14.5C7.5 13.3 5 13 3 14V4Z"/><path d="M9 4.5V14.5"/><circle cx="12" cy="8.5" r="1.4" fill="var(--strong)" stroke="none"/>'),
      pinned: ic('pinned', 18, '<path d="M9 2.8L13.8 7.6L9 15.2L4.2 7.6L9 2.8Z" fill="var(--sc-amber)" fill-opacity="0.22" stroke="var(--sc-amber)"/><circle cx="9" cy="8.2" r="1.8" fill="var(--sc-amber)" stroke="none"/>'),

      /* 侧栏 3 大创作入口（零重复） */
      notes: ic('notes', 18, '<path d="M14.5 3C10.5 3.4 7.2 6.2 5.6 10.2L3.8 14.5L8.2 12.6C12 11 14.4 7.4 14.5 3Z" fill="var(--strong)" fill-opacity="0.2" stroke="var(--strong)"/><path d="M4.2 14.2L11.5 6.8"/>'),
      studio: ic('studio', 18, '<path d="M7 2.5H11M8 2.5V6.2L4.2 13C3.7 13.9 4.4 15 5.4 15H12.6C13.6 15 14.3 13.9 13.8 13L10 6.2V2.5"/><path d="M5.8 11.2H12.2" stroke="var(--strong)"/><circle cx="8" cy="12.8" r="1" fill="var(--strong)" stroke="none"/><circle cx="10.6" cy="9.2" r="1" fill="var(--sc-amber)" stroke="none"/>'),
      tree: ic('tree', 18, '<path d="M9 15.5V9M9 11L5.8 8.5M9 10L12.5 7.5"/><path d="M9 2.5C6.2 2.5 4.2 4.6 4.5 7.2C5.2 9 7.2 9.8 9 9.8C10.8 9.8 12.8 9 13.5 7.2C13.8 4.6 11.8 2.5 9 2.5Z" fill="var(--strong)" fill-opacity="0.22" stroke="var(--strong)"/>'),

      /* 设置中心 6 大分组（零重复） */
      general: ic('general', 16, '<rect x="7" y="2.5" width="4" height="9.2" rx="2"/><circle cx="9" cy="12.5" r="2.8" fill="var(--sc-amber)" fill-opacity="0.3" stroke="var(--sc-amber)"/><path d="M9 6.5V12.5" stroke="var(--sc-amber)" stroke-width="1.6"/>'),
      appearance: ic('appearance', 16, '<polygon points="9,2.8 15,14 3,14"/><path d="M12.5 8.5L16 7M13.5 10.5L16.2 10" stroke="var(--sc-amber)"/><path d="M12 12L15.8 12.5" stroke="var(--strong)"/>'),
      models: ic('models', 16, '<circle cx="9" cy="9" r="3" fill="var(--strong)" fill-opacity="0.28" stroke="var(--strong)"/><path d="M9 2V4.5M9 13.5V16M2 9H4.5M13.5 9H16M4.2 4.2L5.8 5.8M12.2 12.2L13.8 13.8"/>'),
      services: ic('services', 16, '<path d="M9 3C6.8 6 5.4 8.2 5.4 10.4C5.4 12.5 7 14.2 9 14.2C11 14.2 12.6 12.5 12.6 10.4C12.6 8.2 11.2 6 9 3Z" fill="var(--strong)" fill-opacity="0.22" stroke="var(--strong)"/><path d="M3 10.5C3 13 4.8 15 7 15.5M15 10.5C15 13 13.2 15 11 15.5" stroke="var(--sc-amber)"/>'),
      sync: ic('sync', 16, '<path d="M4.5 9A4.5 4.5 0 0 1 12.8 6.5M13.5 9A4.5 4.5 0 0 1 5.2 11.5"/><path d="M12.8 3.8V6.6H10M5.2 14.2V11.4H8" stroke="var(--strong)"/>'),
      storage: ic('storage', 16, '<rect x="4" y="2.8" width="10" height="12.4" rx="5"/><path d="M4 9H14"/><circle cx="9" cy="6.2" r="1.4" fill="var(--sc-amber)" stroke="none"/>')
    };

    const JAR_SHELL = '<path d="M7 24V10C7 5.5 17 5.5 17 10V24C17 25.2 16 26 14.8 26H9.2C8 26 7 25.2 7 24Z" fill="var(--surface-soft)" fill-opacity="0.65" stroke="var(--strong)" stroke-width="1.3"/><path d="M9.5 4.5H14.5" stroke="var(--strong)" stroke-width="1.6" stroke-linecap="round"/><rect x="8.2" y="22" width="7.6" height="2.8" rx="1" fill="#70543e"/>';

    const TERRARIUM_STAGES = [
      {
        label: '萌芽',
        svg: `<svg width="26" height="28" viewBox="0 0 24 28" fill="none" aria-hidden="true">${JAR_SHELL}<ellipse cx="12" cy="21" rx="2.1" ry="1.4" fill="var(--sc-amber)"/><circle cx="12" cy="18.2" r="1" fill="var(--strong)"/></svg>`
      },
      {
        label: '抽芽',
        svg: `<svg width="26" height="28" viewBox="0 0 24 28" fill="none" aria-hidden="true">${JAR_SHELL}<path d="M12 22V15.5" stroke="var(--strong)" stroke-width="1.5" stroke-linecap="round"/><path d="M12 17C9.6 16.4 8.8 14.8 9.6 13.8C10.8 13.8 11.8 15.2 12 17Z" fill="var(--strong)"/><path d="M12 16.5C14.4 15.8 15.2 14.2 14.4 13.2C13.2 13.2 12.2 14.6 12 16.5Z" fill="var(--strong)"/></svg>`
      },
      {
        label: '展叶',
        svg: `<svg width="26" height="28" viewBox="0 0 24 28" fill="none" aria-hidden="true">${JAR_SHELL}<path d="M12 22V11.5" stroke="var(--strong)" stroke-width="1.5" stroke-linecap="round"/><path d="M12 18L9 15.2M12 16.5L15 13.8M12 14L9.2 11.6M12 12.8L14.8 10.6" stroke="var(--strong)" stroke-width="1.5" stroke-linecap="round"/><circle cx="12" cy="10.2" r="1.4" fill="var(--strong)"/></svg>`
      },
      {
        label: '绽放',
        svg: `<svg width="26" height="28" viewBox="0 0 24 28" fill="none" aria-hidden="true">${JAR_SHELL}<path d="M12 22V11.5M12 17L9.2 14.2M12 15.5L14.8 12.6" stroke="var(--strong)" stroke-width="1.5" stroke-linecap="round"/><circle cx="12" cy="10.2" r="2.1" fill="var(--sc-amber)"/><circle cx="15" cy="12.2" r="1.5" fill="var(--sc-amber)"/><circle cx="9.2" cy="14" r="1.3" fill="var(--strong)"/></svg>`
      },
      {
        label: '古树',
        svg: `<svg width="26" height="28" viewBox="0 0 24 28" fill="none" aria-hidden="true">${JAR_SHELL}<path d="M12 22V13.5M12 16.5L9.5 14M12 15.5L14.5 13" stroke="#7d5b40" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="11.2" r="3.4" fill="var(--strong)" fill-opacity="0.88"/><circle cx="9.2" cy="13" r="2.1" fill="var(--strong)"/><circle cx="14.8" cy="12.8" r="2.1" fill="var(--strong)"/><circle cx="11" cy="9.8" r="1.1" fill="var(--sc-amber)"/><circle cx="14.2" cy="11.5" r="0.9" fill="#ffffff"/></svg>`
      }
    ];

    const FIREFLY_ICONS = {
      idle: ic('ff-idle', 20, '<path d="M4 13.5C6.5 9.5 10.5 8 14.5 9.5C12 13 8 14.5 4 13.5Z" fill="var(--strong)" fill-opacity="0.24" stroke="var(--strong)"/><circle cx="11.5" cy="7" r="2" fill="var(--sc-amber)" stroke="none"/>'),
      thinking: ic('ff-think', 20, '<circle cx="9" cy="9.5" r="2.4" fill="var(--sc-amber)" stroke="none"/><path d="M5 7C6.5 5.5 8 6 8.5 7.5M13 7C11.5 5.5 10 6 9.5 7.5" stroke="var(--strong)"/><circle cx="4.5" cy="12.5" r="1" fill="var(--strong)" stroke="none"/><circle cx="14" cy="12" r="1.2" fill="var(--sc-amber)" stroke="none"/>'),
      ready: ic('ff-ready', 20, '<path d="M9 15V9.5" stroke="var(--strong)" stroke-width="1.6"/><circle cx="9" cy="7.2" r="2.8" fill="var(--sc-amber)" fill-opacity="0.34" stroke="var(--sc-amber)"/><circle cx="9" cy="7.2" r="1.2" fill="var(--sc-amber)" stroke="none"/><path d="M9 12.5C7 12.2 6 11 6.2 9.8M9 12C11 11.7 12 10.5 11.8 9.3" stroke="var(--strong)"/>')
    };

    const NAV = {
      all: ICONS.all, plan: ICONS.plan, journal: ICONS.journal, study: ICONS.study,
      issue: ICONS.issue, resource: ICONS.resource, paper: ICONS.paper, pinned: ICONS.pinned
    };
    const SET = {
      general: ICONS.general, appearance: ICONS.appearance, models: ICONS.models,
      services: ICONS.services, sync: ICONS.sync, storage: ICONS.storage
    };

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

    function pickStage(level) {
      if (level <= 2) return TERRARIUM_STAGES[0];
      if (level <= 5) return TERRARIUM_STAGES[1];
      if (level <= 8) return TERRARIUM_STAGES[2];
      if (level <= 11) return TERRARIUM_STAGES[3];
      return TERRARIUM_STAGES[4];
    }

    function syncTerrarium() {
      const rail = document.getElementById('workspaceRail');
      const existing = document.getElementById('scTerrariumCard');
      if (!ctx.getPref('terrarium', true) || !rail) {
        existing?.remove();
        return;
      }
      const s = ctx.getScholarStats();
      const stage = pickStage(s.level);
      let card = existing;
      if (!card) {
        card = document.createElement('button');
        card.type = 'button';
        card.id = 'scTerrariumCard';
        card.className = 'sc-terrarium-card';
        card.addEventListener('click', () => {
          if (ctx.getPref('audio', false)) ctx.playBlip('chime');
          if (window.DoNoteAchievements?.openHall) window.DoNoteAchievements.openHall();
          else document.querySelector('#workspaceRail [data-rail-view="pinned"]')?.click();
        });
      }
      const avatarBtn = rail.querySelector('button.rail-avatar');
      if (avatarBtn && card.nextElementSibling !== avatarBtn) rail.insertBefore(card, avatarBtn);
      else if (!avatarBtn && card.parentElement !== rail) rail.append(card);

      const widthPct = Math.max(s.pct > 0 ? 10 : 0, Math.min(100, s.pct));
      card.title = `知识生态瓶 · ${stage.label}期 · LV.${s.level}（经验 ${s.exp}）\n记录 ${s.records} · 文献 ${s.resources} · 精读 ${s.notes} · 已解决 ${s.solved} · 活跃 ${s.activeDays} 天 · 成就 ${s.unlockedAch} 枚`;
      card.setAttribute('aria-label', `知识生态瓶 ${stage.label}期 LV.${s.level}，成长进度 ${s.pct}%`);
      card.innerHTML =
        `<span class="sc-jar-frame" aria-hidden="true">${stage.svg}</span>` +
        `<span class="sc-ter-info"><span class="sc-ter-top"><strong>LV.${s.level}</strong><span>${stage.label}</span></span>` +
        `<span class="sc-vein-track" aria-hidden="true"><i class="sc-vein-fill" style="width:${widthPct}%"></i></span></span>`;
    }

    function syncStudioFirefly() {
      const chatPane = document.getElementById('studioChatPane');
      const existing = document.getElementById('scStudioFireflyBar');
      if (!ctx.getPref('terrarium', true) || !chatPane) {
        existing?.remove();
        return;
      }
      const stopBtn = document.getElementById('studioStopBtn');
      const busy = !!(stopBtn && !stopBtn.hidden);
      const hasMsg = !!chatPane.querySelector('.studio-msg');
      const state = busy ? 'thinking' : (hasMsg ? 'ready' : 'idle');
      const badge = busy ? '林间采光' : (hasMsg ? '花苞点亮' : '萤火停憩');
      const copy = busy ? '萤火虫向导正在检索所选文献并核验页码引文…'
        : hasMsg ? '花苞已点亮 · 点击回答中的 [E#] 标本徽章对照原文出处'
        : '生态向导待命中 · 直接提问将自动推荐相关文献并溯源引文';

      let bar = existing;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'scStudioFireflyBar';
        bar.className = 'sc-studio-firefly-bar';
        const messages = document.getElementById('studioMessages');
        if (messages) chatPane.insertBefore(bar, messages);
        else chatPane.append(bar);
      }
      if (bar.dataset.state !== state) {
        bar.dataset.state = state;
        bar.innerHTML =
          `<span class="sc-firefly-orb" aria-hidden="true">${FIREFLY_ICONS[state]}</span>` +
          `<div class="sc-firefly-body"><span class="sc-firefly-badge">${badge}</span><span class="sc-firefly-text">${copy}</span></div>`;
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
      syncTerrarium();
      syncStudioFirefly();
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

    const onPref = e => { if (e.detail?.themeId === 'solarpunk-conservatory') schedule(); };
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
      document.getElementById('scTerrariumCard')?.remove();
      document.getElementById('scStudioFireflyBar')?.remove();
    });

    schedule();
  }
});
