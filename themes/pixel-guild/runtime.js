/**
 * [INPUT]: 通过 window.DoNoteThemeSDK.register('pixel-guild', hooks) 接入宿主生命周期上下文 ctx。
 * [OUTPUT]: 在像素书院皮肤挂载期间注入 16×16 全彩像素 SVG 图标、真实数据学者猫头鹰卡、研究工坊三态猫头鹰助手与可选 8-bit 轻柔音效；卸载或热重载时通过 ctx.onCleanup 零残留清理。
 * [POS]: themes/pixel-guild 外置皮肤包交互脚本（官方 Theme SDK v1 示范实现）。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
'use strict';

window.DoNoteThemeSDK?.register('pixel-guild', {
  mount(ctx) {
    const PX = {
      scroll: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="10" height="12" fill="#f7e6bf"/><rect x="2" y="2" width="1" height="12" fill="#6b492c"/><rect x="13" y="2" width="1" height="12" fill="#6b492c"/><rect x="3" y="1" width="10" height="1" fill="#6b492c"/><rect x="3" y="14" width="10" height="1" fill="#6b492c"/><rect x="5" y="4" width="6" height="1" fill="#8b623e"/><rect x="5" y="7" width="6" height="1" fill="#8b623e"/><rect x="5" y="10" width="4" height="1" fill="#c55342"/></svg>',
      books: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="4" height="11" fill="#c55342"/><rect x="3" y="4" width="2" height="2" fill="#f2cc73"/><rect x="6" y="2" width="4" height="12" fill="#34629c"/><rect x="7" y="4" width="2" height="2" fill="#9bd0f5"/><rect x="10" y="4" width="4" height="10" fill="#4b9468"/><rect x="1" y="14" width="14" height="1" fill="#5c3d24"/></svg>',
      tome: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="10" height="12" fill="#c55342"/><rect x="2" y="2" width="1" height="12" fill="#5c3d24"/><rect x="13" y="2" width="1" height="12" fill="#5c3d24"/><rect x="3" y="1" width="10" height="1" fill="#5c3d24"/><rect x="3" y="14" width="10" height="1" fill="#5c3d24"/><rect x="5" y="4" width="6" height="3" fill="#f5d57a"/><rect x="4" y="2" width="1" height="12" fill="#8e3427"/></svg>',
      issue: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="2" width="8" height="12" fill="#e5b84b"/><rect x="2" y="4" width="12" height="8" fill="#e5b84b"/><rect x="4" y="4" width="8" height="8" fill="#fffdf7"/><rect x="7" y="5" width="2" height="4" fill="#c55342"/><rect x="7" y="10" width="2" height="2" fill="#6b492c"/></svg>',
      journal: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="9" height="12" fill="#f5e6c4"/><rect x="2" y="2" width="1" height="12" fill="#6b492c"/><rect x="12" y="2" width="1" height="12" fill="#6b492c"/><rect x="3" y="1" width="9" height="1" fill="#6b492c"/><rect x="3" y="14" width="9" height="1" fill="#6b492c"/><rect x="10" y="3" width="4" height="2" fill="#c55342"/><rect x="9" y="5" width="3" height="2" fill="#e07a66"/><rect x="8" y="7" width="2" height="2" fill="#d4a64a"/><rect x="5" y="6" width="3" height="1" fill="#8b623e"/><rect x="5" y="9" width="5" height="1" fill="#8b623e"/></svg>',
      plan: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="11" fill="#fffdf7"/><rect x="2" y="3" width="12" height="3" fill="#c55342"/><rect x="4" y="1" width="2" height="3" fill="#6b492c"/><rect x="10" y="1" width="2" height="3" fill="#6b492c"/><rect x="1" y="3" width="1" height="11" fill="#6b492c"/><rect x="14" y="3" width="1" height="11" fill="#6b492c"/><rect x="2" y="14" width="12" height="1" fill="#6b492c"/><rect x="4" y="8" width="2" height="2" fill="#4b9468"/><rect x="7" y="8" width="5" height="1" fill="#8b623e"/><rect x="4" y="11" width="2" height="2" fill="#d4a64a"/><rect x="7" y="11" width="4" height="1" fill="#8b623e"/></svg>',
      chest: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="4" width="12" height="9" fill="#8b5a2b"/><rect x="2" y="3" width="12" height="2" fill="#d4a64a"/><rect x="2" y="8" width="12" height="1" fill="#5c3d24"/><rect x="7" y="7" width="2" height="3" fill="#f4cf6a"/><rect x="1" y="4" width="1" height="9" fill="#5c3d24"/><rect x="14" y="4" width="1" height="9" fill="#5c3d24"/><rect x="2" y="13" width="12" height="1" fill="#5c3d24"/></svg>',
      flask: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="6" y="1" width="4" height="2" fill="#d4a64a"/><rect x="6" y="3" width="4" height="3" fill="#d9eef0"/><rect x="4" y="6" width="8" height="7" fill="#4b9468"/><rect x="5" y="7" width="3" height="2" fill="#9de3b6"/><rect x="3" y="8" width="1" height="5" fill="#5c3d24"/><rect x="12" y="8" width="1" height="5" fill="#5c3d24"/><rect x="4" y="13" width="8" height="1" fill="#5c3d24"/></svg>',
      compass: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="2" width="8" height="12" fill="#d4a64a"/><rect x="2" y="4" width="12" height="8" fill="#d4a64a"/><rect x="4" y="4" width="8" height="8" fill="#fffdf7"/><rect x="8" y="5" width="2" height="3" fill="#c55342"/><rect x="6" y="8" width="2" height="3" fill="#34629c"/><rect x="7" y="7" width="2" height="2" fill="#5c3d24"/></svg>',
      crystal: '<svg class="dn-tp-svg" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="6" y="2" width="4" height="2" fill="#7fd8d0"/><rect x="4" y="4" width="8" height="6" fill="#46a8a3"/><rect x="6" y="4" width="3" height="3" fill="#bcf5ef"/><rect x="5" y="10" width="6" height="2" fill="#347b7d"/><rect x="7" y="12" width="2" height="2" fill="#275c5e"/></svg>',
      gear: '<svg class="dn-tp-svg" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="6" y="1" width="4" height="2" fill="#8b623e"/><rect x="6" y="13" width="4" height="2" fill="#8b623e"/><rect x="1" y="6" width="2" height="4" fill="#8b623e"/><rect x="13" y="6" width="2" height="4" fill="#8b623e"/><rect x="3" y="3" width="10" height="10" fill="#d4a64a"/><rect x="6" y="6" width="4" height="4" fill="#fffdf7"/><rect x="7" y="7" width="2" height="2" fill="#6b492c"/></svg>',
      spark: '<svg class="dn-tp-svg" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="7" y="1" width="2" height="14" fill="#d4a64a"/><rect x="1" y="7" width="14" height="2" fill="#d4a64a"/><rect x="5" y="5" width="6" height="6" fill="#f6dc93"/><rect x="7" y="7" width="2" height="2" fill="#fffdf7"/></svg>',
      owl: '<svg class="dn-tp-svg pg-owl-svg" width="26" height="26" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="1" width="10" height="2" fill="#2c3e55"/><rect x="5" y="3" width="6" height="1" fill="#1e2b3c"/><rect x="12" y="2" width="1" height="3" fill="#e5b84b"/><rect x="4" y="4" width="8" height="9" fill="#a8794d"/><rect x="5" y="5" width="6" height="4" fill="#f3dfc0"/><rect x="5" y="6" width="2" height="2" fill="#2c2016"/><rect x="9" y="6" width="2" height="2" fill="#2c2016"/><rect x="6" y="6" width="1" height="1" fill="#ffffff"/><rect x="10" y="6" width="1" height="1" fill="#ffffff"/><rect x="7" y="8" width="2" height="2" fill="#e5a23c"/><rect x="5" y="10" width="6" height="3" fill="#d4b48a"/><rect x="3" y="7" width="1" height="4" fill="#7d5634"/><rect x="12" y="7" width="1" height="4" fill="#7d5634"/><rect x="5" y="13" width="2" height="2" fill="#e5a23c"/><rect x="9" y="13" width="2" height="2" fill="#e5a23c"/></svg>'
    };
    const NAV = { all: PX.scroll, resource: PX.books, paper: PX.tome, issue: PX.issue, journal: PX.journal, study: PX.journal, plan: PX.plan, pinned: PX.chest };
    const SET = { general: PX.gear, appearance: PX.tome, models: PX.spark, services: PX.journal, sync: PX.crystal, storage: PX.chest };
    const TITLES = ['见习学徒', '抄本学者', '典籍研究员', '书院博学者', '大图书馆长'];

    let raf = 0;
    let studioObs = null;

    function syncIcons() {
      const rail = document.getElementById('workspaceRail');
      if (rail) {
        rail.querySelectorAll('button[data-rail-view]').forEach(btn => {
          if (btn.dataset.railView !== 'account') ctx.swapIcon(btn, NAV[btn.dataset.railView] || PX.tome);
        });
        ctx.swapIcon(document.getElementById('railOpenNotesStudio'), PX.journal);
        ctx.swapIcon(document.getElementById('railOpenStudio'), PX.flask);
        ctx.swapIcon(document.getElementById('railOpenKnowledgeTree'), PX.compass);
      }
      const settings = document.getElementById('desktopSettings');
      if (settings) {
        settings.querySelectorAll('[data-settings-group]').forEach(tab => {
          if (SET[tab.dataset.settingsGroup]) ctx.swapIcon(tab, SET[tab.dataset.settingsGroup]);
        });
      }
    }

    function syncScholarCard() {
      const rail = document.getElementById('workspaceRail');
      const existing = document.getElementById('pgScholarCard');
      if (!ctx.getPref('familiar', true) || !rail) { existing?.remove(); return; }
      const s = ctx.getScholarStats();
      const title = TITLES[Math.min(TITLES.length - 1, Math.floor((s.level - 1) / 3))];
      let card = existing;
      if (!card) {
        card = document.createElement('button');
        card.type = 'button';
        card.id = 'pgScholarCard';
        card.className = 'pg-scholar-card';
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
      let bar = '<div class="pg-bar" aria-hidden="true">';
      for (let i = 0; i < 10; i++) bar += i < filled ? '<i></i>' : '<i class="off"></i>';
      bar += '</div>';
      card.title = `${title} · LV.${s.level}（经验 ${s.exp}）\n记录 ${s.records} · 文献 ${s.resources} · 精读 ${s.notes} · 活跃 ${s.activeDays} 天 · 成就 ${s.unlockedAch} 枚`;
      card.setAttribute('aria-label', `学者等级 ${s.level}，${title}，当前进度 ${s.pct}%`);
      card.innerHTML = `<span class="pg-owl-frame" aria-hidden="true">${PX.owl}</span><span class="pg-scholar-info"><span class="pg-scholar-top"><strong>LV.${s.level}</strong><span>${title}</span></span>${bar}</span>`;
    }

    function syncStudioOwl() {
      const chatPane = document.getElementById('studioChatPane');
      const existing = document.getElementById('pgStudioOwlBar');
      if (!ctx.getPref('familiar', true) || !chatPane) { existing?.remove(); return; }
      const stopBtn = document.getElementById('studioStopBtn');
      const busy = !!(stopBtn && !stopBtn.hidden);
      const hasMsg = !!chatPane.querySelector('.studio-msg');
      const state = busy ? 'thinking' : (hasMsg ? 'ready' : 'idle');
      const copy = busy ? '猫头鹰助手正在翻阅所选文献并核验页码引文…'
        : hasMsg ? '已就绪 · 点击回答中的 [E#] 徽章可在左栏对照原文出处'
        : '书院猫头鹰待命中 · 直接提问将自动推荐相关文献并溯源引文';
      let bar = existing;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'pgStudioOwlBar';
        bar.className = 'pg-studio-owl-bar';
        const messages = document.getElementById('studioMessages');
        if (messages) chatPane.insertBefore(bar, messages);
        else chatPane.append(bar);
      }
      if (bar.dataset.state !== state) {
        bar.dataset.state = state;
        bar.innerHTML = `<span class="pg-owl-frame pg-studio-owl-avatar" aria-hidden="true">${PX.owl}</span><div class="pg-owl-bubble"><span class="pg-owl-badge">${busy ? '推演中' : (hasMsg ? '溯源就绪' : '学者助手')}</span><span class="pg-owl-text">${copy}</span></div>`;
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
      syncScholarCard();
      syncStudioOwl();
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

    const onPref = e => { if (e.detail?.themeId === 'pixel-guild') schedule(); };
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
      document.getElementById('pgScholarCard')?.remove();
      document.getElementById('pgStudioOwlBar')?.remove();
    });

    schedule();
  }
});
