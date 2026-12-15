/**
 * [INPUT]: 通过 window.DoNoteThemeSDK.register('pixel-guild-v2', hooks) 接入宿主生命周期上下文 ctx。
 * [OUTPUT]: 在像素书院 2.0 挂载期间注入 20 枚零重复 16×16 全彩像素图标、带眨眼帧的真实数据学者猫头鹰证、研究工坊三态提灯猫头鹰助手与可选 8-bit 轻柔音效；卸载或热重载时零残留清理。
 * [POS]: themes/pixel-guild-v2 外置皮肤包交互脚本（Theme SDK v1 旗舰示范实现）。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
'use strict';

window.DoNoteThemeSDK?.register('pixel-guild-v2', {
  mount(ctx) {
    let sid = 0;
    const svg = (size, cls, body) =>
      `<svg data-ic="pg2-${++sid}" class="dn-tp-svg${cls ? ' ' + cls : ''}" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${body}</svg>`;

    const PX = {
      /* ---------------- 侧栏 8 大视图图标（零重复） ---------------- */
      scroll: svg(18, '',
        '<rect x="3" y="2" width="10" height="12" fill="#f7e8c6"/>' +
        '<rect x="2" y="1" width="12" height="1" fill="#5a3a22"/><rect x="2" y="14" width="12" height="1" fill="#5a3a22"/>' +
        '<rect x="2" y="2" width="1" height="12" fill="#5a3a22"/><rect x="13" y="2" width="1" height="12" fill="#5a3a22"/>' +
        '<rect x="3" y="2" width="10" height="1" fill="#fffdf7"/>' +
        '<rect x="5" y="4" width="6" height="1" fill="#8b623e"/><rect x="5" y="6" width="6" height="1" fill="#8b623e"/>' +
        '<rect x="5" y="8" width="4" height="1" fill="#8b623e"/>' +
        '<rect x="9" y="10" width="3" height="3" fill="#b84335"/><rect x="10" y="11" width="1" height="1" fill="#f0c86e"/>'
      ),
      plan: svg(18, '',
        '<rect x="2" y="3" width="12" height="11" fill="#fffdf7"/>' +
        '<rect x="2" y="3" width="12" height="3" fill="#b84335"/><rect x="2" y="5" width="12" height="1" fill="#8e2f23"/>' +
        '<rect x="4" y="1" width="2" height="3" fill="#5a3a22"/><rect x="10" y="1" width="2" height="3" fill="#5a3a22"/>' +
        '<rect x="1" y="3" width="1" height="11" fill="#5a3a22"/><rect x="14" y="3" width="1" height="11" fill="#5a3a22"/>' +
        '<rect x="2" y="14" width="12" height="1" fill="#5a3a22"/>' +
        '<rect x="4" y="8" width="1" height="1" fill="#3f875d"/><rect x="5" y="9" width="1" height="1" fill="#3f875d"/><rect x="6" y="7" width="1" height="2" fill="#3f875d"/>' +
        '<rect x="8" y="8" width="4" height="1" fill="#8b623e"/>' +
        '<rect x="4" y="11" width="2" height="2" fill="#dfb866"/><rect x="8" y="11" width="4" height="1" fill="#8b623e"/>'
      ),
      workLog: svg(18, '',
        '<rect x="2" y="2" width="10" height="12" fill="#e8d2a6"/>' +
        '<rect x="2" y="2" width="2" height="12" fill="#8b5a2b"/>' +
        '<rect x="1" y="2" width="1" height="12" fill="#5a3a22"/><rect x="12" y="2" width="1" height="12" fill="#5a3a22"/>' +
        '<rect x="2" y="1" width="10" height="1" fill="#5a3a22"/><rect x="2" y="14" width="10" height="1" fill="#5a3a22"/>' +
        '<rect x="5" y="4" width="6" height="1" fill="#6b492c"/><rect x="5" y="6" width="5" height="1" fill="#8b623e"/>' +
        '<rect x="9" y="8" width="6" height="6" fill="#dfb866"/>' +
        '<rect x="11" y="7" width="2" height="1" fill="#8b623e"/><rect x="11" y="14" width="2" height="1" fill="#8b623e"/>' +
        '<rect x="8" y="10" width="1" height="2" fill="#8b623e"/><rect x="15" y="10" width="1" height="2" fill="#8b623e"/>' +
        '<rect x="11" y="10" width="2" height="2" fill="#5a3a22"/>'
      ),
      studyLamp: svg(18, '',
        '<rect x="4" y="2" width="8" height="4" fill="#3f875d"/><rect x="5" y="1" width="6" height="1" fill="#2b6141"/>' +
        '<rect x="5" y="3" width="2" height="1" fill="#7dd6a0"/>' +
        '<rect x="4" y="6" width="8" height="2" fill="#fce8a6"/><rect x="6" y="6" width="4" height="1" fill="#fffdf7"/>' +
        '<rect x="7" y="8" width="2" height="3" fill="#c79a44"/>' +
        '<rect x="2" y="11" width="12" height="3" fill="#f7e8c6"/><rect x="7" y="11" width="2" height="3" fill="#b8986b"/>' +
        '<rect x="1" y="11" width="1" height="3" fill="#5a3a22"/><rect x="14" y="11" width="1" height="3" fill="#5a3a22"/>' +
        '<rect x="2" y="14" width="12" height="1" fill="#5a3a22"/>'
      ),
      issueShield: svg(18, '',
        '<rect x="3" y="2" width="10" height="8" fill="#dfb866"/><rect x="4" y="10" width="8" height="2" fill="#dfb866"/>' +
        '<rect x="6" y="12" width="4" height="2" fill="#c79a44"/>' +
        '<rect x="2" y="2" width="1" height="8" fill="#5a3a22"/><rect x="13" y="2" width="1" height="8" fill="#5a3a22"/>' +
        '<rect x="3" y="1" width="10" height="1" fill="#5a3a22"/><rect x="6" y="14" width="4" height="1" fill="#5a3a22"/>' +
        '<rect x="4" y="3" width="8" height="7" fill="#fffdf7"/>' +
        '<rect x="7" y="4" width="2" height="4" fill="#b84335"/><rect x="7" y="9" width="2" height="1" fill="#5a3a22"/>'
      ),
      bookshelf: svg(18, '',
        '<rect x="2" y="3" width="4" height="10" fill="#b84335"/><rect x="3" y="5" width="2" height="2" fill="#f0c86e"/>' +
        '<rect x="6" y="2" width="4" height="11" fill="#2f6699"/><rect x="7" y="4" width="2" height="2" fill="#9bd0f5"/>' +
        '<rect x="10" y="4" width="4" height="9" fill="#3f875d"/><rect x="11" y="6" width="2" height="2" fill="#a8e6c1"/>' +
        '<rect x="1" y="13" width="14" height="2" fill="#6b492c"/><rect x="1" y="13" width="14" height="1" fill="#9a7248"/>'
      ),
      tome: svg(18, '',
        '<rect x="3" y="2" width="10" height="12" fill="#a83b2e"/><rect x="4" y="2" width="1" height="12" fill="#7a251c"/>' +
        '<rect x="2" y="2" width="1" height="12" fill="#5a3a22"/><rect x="13" y="2" width="1" height="12" fill="#5a3a22"/>' +
        '<rect x="3" y="1" width="10" height="1" fill="#5a3a22"/><rect x="3" y="14" width="10" height="1" fill="#5a3a22"/>' +
        '<rect x="6" y="4" width="5" height="4" fill="#f0c86e"/><rect x="7" y="5" width="3" height="2" fill="#fffdf7"/>'
      ),
      rubyChest: svg(18, '',
        '<rect x="2" y="4" width="12" height="9" fill="#8b5a2b"/><rect x="2" y="3" width="12" height="2" fill="#dfb866"/>' +
        '<rect x="2" y="8" width="12" height="1" fill="#5a3a22"/>' +
        '<rect x="1" y="4" width="1" height="9" fill="#5a3a22"/><rect x="14" y="4" width="1" height="9" fill="#5a3a22"/>' +
        '<rect x="2" y="13" width="12" height="1" fill="#5a3a22"/>' +
        '<rect x="6" y="6" width="4" height="4" fill="#f0c86e"/><rect x="7" y="7" width="2" height="2" fill="#d9423a"/>'
      ),

      /* ---------------- 侧栏 3 大创作与研究入口（零重复） ---------------- */
      quillInk: svg(18, '',
        '<rect x="10" y="1" width="4" height="2" fill="#fffdf7"/><rect x="8" y="3" width="5" height="2" fill="#f2d59b"/>' +
        '<rect x="7" y="5" width="4" height="2" fill="#dfb866"/><rect x="6" y="7" width="2" height="2" fill="#8b623e"/>' +
        '<rect x="3" y="8" width="6" height="6" fill="#2f6699"/><rect x="4" y="7" width="4" height="1" fill="#5a3a22"/>' +
        '<rect x="2" y="9" width="1" height="5" fill="#5a3a22"/><rect x="9" y="9" width="1" height="5" fill="#5a3a22"/>' +
        '<rect x="3" y="14" width="6" height="1" fill="#5a3a22"/><rect x="4" y="10" width="2" height="2" fill="#8bc7f5"/>'
      ),
      alchemyFlask: svg(18, '',
        '<rect x="6" y="1" width="4" height="2" fill="#dfb866"/><rect x="6" y="3" width="4" height="3" fill="#d9eef0"/>' +
        '<rect x="4" y="6" width="8" height="7" fill="#3f875d"/><rect x="5" y="7" width="3" height="2" fill="#9de3b6"/>' +
        '<rect x="9" y="10" width="2" height="2" fill="#2b6141"/><rect x="7" y="4" width="1" height="1" fill="#9de3b6"/>' +
        '<rect x="3" y="8" width="1" height="5" fill="#5a3a22"/><rect x="12" y="8" width="1" height="5" fill="#5a3a22"/>' +
        '<rect x="4" y="13" width="8" height="1" fill="#5a3a22"/>'
      ),
      astrolabe: svg(18, '',
        '<rect x="4" y="2" width="8" height="12" fill="#dfb866"/><rect x="2" y="4" width="12" height="8" fill="#dfb866"/>' +
        '<rect x="4" y="4" width="8" height="8" fill="#1d2842"/>' +
        '<rect x="7" y="5" width="2" height="6" fill="#f0c86e"/><rect x="5" y="7" width="6" height="2" fill="#f0c86e"/>' +
        '<rect x="7" y="7" width="2" height="2" fill="#57c4b3"/><rect x="5" y="5" width="1" height="1" fill="#fffdf7"/>' +
        '<rect x="10" y="10" width="1" height="1" fill="#fffdf7"/>'
      ),

      /* ---------------- 设置页 6 大分组标签（零重复） ---------------- */
      gear: svg(16, '',
        '<rect x="6" y="1" width="4" height="2" fill="#8b623e"/><rect x="6" y="13" width="4" height="2" fill="#8b623e"/>' +
        '<rect x="1" y="6" width="2" height="4" fill="#8b623e"/><rect x="13" y="6" width="2" height="4" fill="#8b623e"/>' +
        '<rect x="3" y="3" width="10" height="10" fill="#dfb866"/><rect x="6" y="6" width="4" height="4" fill="#fffdf7"/>' +
        '<rect x="7" y="7" width="2" height="2" fill="#5a3a22"/>'
      ),
      palette: svg(16, '',
        '<rect x="3" y="3" width="10" height="10" fill="#d9b382"/><rect x="2" y="5" width="12" height="6" fill="#d9b382"/>' +
        '<rect x="3" y="2" width="10" height="1" fill="#5a3a22"/><rect x="3" y="13" width="10" height="1" fill="#5a3a22"/>' +
        '<rect x="4" y="5" width="2" height="2" fill="#b84335"/><rect x="8" y="4" width="2" height="2" fill="#2f6699"/>' +
        '<rect x="11" y="7" width="2" height="2" fill="#3f875d"/><rect x="5" y="9" width="2" height="2" fill="#f0c86e"/>' +
        '<rect x="9" y="10" width="2" height="2" fill="#5a3a22"/>'
      ),
      starCrystal: svg(16, '',
        '<rect x="7" y="1" width="2" height="14" fill="#dfb866"/><rect x="1" y="7" width="14" height="2" fill="#dfb866"/>' +
        '<rect x="5" y="5" width="6" height="6" fill="#57c4b3"/><rect x="6" y="6" width="4" height="4" fill="#b5f2e8"/>' +
        '<rect x="7" y="7" width="2" height="2" fill="#fffdf7"/>'
      ),
      runeVoice: svg(16, '',
        '<rect x="2" y="3" width="7" height="10" fill="#f7e8c6"/><rect x="1" y="3" width="1" height="10" fill="#5a3a22"/>' +
        '<rect x="9" y="3" width="1" height="10" fill="#5a3a22"/><rect x="2" y="2" width="7" height="1" fill="#5a3a22"/>' +
        '<rect x="2" y="13" width="7" height="1" fill="#5a3a22"/>' +
        '<rect x="4" y="5" width="3" height="1" fill="#b84335"/><rect x="4" y="7" width="3" height="1" fill="#2f6699"/>' +
        '<rect x="4" y="9" width="2" height="2" fill="#5a3a22"/>' +
        '<rect x="11" y="6" width="1" height="4" fill="#dfb866"/><rect x="13" y="4" width="1" height="8" fill="#dfb866"/>'
      ),
      cloudTower: svg(16, '',
        '<rect x="4" y="2" width="8" height="3" fill="#8fd6d1"/><rect x="2" y="4" width="12" height="3" fill="#57c4b3"/>' +
        '<rect x="6" y="7" width="4" height="6" fill="#2f6699"/><rect x="7" y="8" width="2" height="2" fill="#f0c86e"/>' +
        '<rect x="4" y="13" width="8" height="2" fill="#5a3a22"/>'
      ),
      archiveBox: svg(16, '',
        '<rect x="2" y="2" width="12" height="5" fill="#9a7248"/><rect x="2" y="8" width="12" height="6" fill="#7d5634"/>' +
        '<rect x="1" y="2" width="1" height="12" fill="#5a3a22"/><rect x="14" y="2" width="1" height="12" fill="#5a3a22"/>' +
        '<rect x="2" y="1" width="12" height="1" fill="#5a3a22"/><rect x="2" y="7" width="12" height="1" fill="#5a3a22"/>' +
        '<rect x="2" y="14" width="12" height="1" fill="#5a3a22"/>' +
        '<rect x="6" y="4" width="4" height="1" fill="#f0c86e"/><rect x="6" y="10" width="4" height="1" fill="#f0c86e"/>'
      ),

      /* ---------------- 三态提灯猫头鹰（睁眼 / 眨眼 / 翻书 / 提灯） ---------------- */
      owlIdle: svg(28, 'pg2-owl-svg',
        '<rect x="3" y="1" width="10" height="2" fill="#24354c"/><rect x="5" y="3" width="6" height="1" fill="#182436"/>' +
        '<rect x="12" y="2" width="1" height="3" fill="#f0c86e"/>' +
        '<rect x="4" y="4" width="8" height="9" fill="#9e6d43"/><rect x="5" y="5" width="6" height="4" fill="#f5e2c4"/>' +
        '<rect x="5" y="6" width="2" height="2" fill="#241810"/><rect x="9" y="6" width="2" height="2" fill="#241810"/>' +
        '<rect x="6" y="6" width="1" height="1" fill="#ffffff"/><rect x="10" y="6" width="1" height="1" fill="#ffffff"/>' +
        '<rect x="7" y="8" width="2" height="2" fill="#e5a23c"/><rect x="5" y="10" width="6" height="3" fill="#d8b98e"/>' +
        '<rect x="3" y="7" width="1" height="4" fill="#744d2d"/><rect x="12" y="7" width="1" height="4" fill="#744d2d"/>' +
        '<rect x="5" y="13" width="2" height="2" fill="#e5a23c"/><rect x="9" y="13" width="2" height="2" fill="#e5a23c"/>'
      ),
      owlBlink: svg(28, 'pg2-owl-svg',
        '<rect x="3" y="1" width="10" height="2" fill="#24354c"/><rect x="5" y="3" width="6" height="1" fill="#182436"/>' +
        '<rect x="12" y="2" width="1" height="3" fill="#f0c86e"/>' +
        '<rect x="4" y="4" width="8" height="9" fill="#9e6d43"/><rect x="5" y="5" width="6" height="4" fill="#f5e2c4"/>' +
        '<rect x="5" y="7" width="2" height="1" fill="#5a3a22"/><rect x="9" y="7" width="2" height="1" fill="#5a3a22"/>' +
        '<rect x="7" y="8" width="2" height="2" fill="#e5a23c"/><rect x="5" y="10" width="6" height="3" fill="#d8b98e"/>' +
        '<rect x="3" y="7" width="1" height="4" fill="#744d2d"/><rect x="12" y="7" width="1" height="4" fill="#744d2d"/>' +
        '<rect x="5" y="13" width="2" height="2" fill="#e5a23c"/><rect x="9" y="13" width="2" height="2" fill="#e5a23c"/>'
      ),
      owlBook: svg(28, 'pg2-owl-svg',
        '<rect x="3" y="1" width="10" height="2" fill="#24354c"/><rect x="12" y="2" width="1" height="3" fill="#f0c86e"/>' +
        '<rect x="4" y="3" width="8" height="7" fill="#9e6d43"/><rect x="5" y="4" width="6" height="4" fill="#f5e2c4"/>' +
        '<rect x="5" y="5" width="2" height="2" fill="#241810"/><rect x="9" y="5" width="2" height="2" fill="#241810"/>' +
        '<rect x="7" y="7" width="2" height="2" fill="#e5a23c"/>' +
        '<rect x="2" y="10" width="12" height="4" fill="#fffdf7"/><rect x="7" y="10" width="2" height="4" fill="#b84335"/>' +
        '<rect x="1" y="10" width="1" height="4" fill="#5a3a22"/><rect x="14" y="10" width="1" height="4" fill="#5a3a22"/>' +
        '<rect x="2" y="14" width="12" height="1" fill="#5a3a22"/>'
      ),
      owlLantern: svg(28, 'pg2-owl-svg',
        '<rect x="2" y="1" width="9" height="2" fill="#24354c"/><rect x="3" y="3" width="7" height="9" fill="#9e6d43"/>' +
        '<rect x="4" y="4" width="5" height="4" fill="#f5e2c4"/>' +
        '<rect x="4" y="5" width="2" height="2" fill="#241810"/><rect x="7" y="5" width="2" height="2" fill="#241810"/>' +
        '<rect x="5" y="5" width="1" height="1" fill="#ffffff"/><rect x="8" y="5" width="1" height="1" fill="#ffffff"/>' +
        '<rect x="6" y="7" width="1" height="2" fill="#e5a23c"/><rect x="4" y="9" width="5" height="3" fill="#d8b98e"/>' +
        '<rect x="4" y="12" width="2" height="2" fill="#e5a23c"/><rect x="7" y="12" width="2" height="2" fill="#e5a23c"/>' +
        '<rect x="11" y="4" width="4" height="1" fill="#5a3a22"/><rect x="12" y="5" width="2" height="1" fill="#dfb866"/>' +
        '<rect x="11" y="6" width="4" height="4" fill="#fce8a6"/><rect x="12" y="7" width="2" height="2" fill="#fffdf7"/>' +
        '<rect x="11" y="10" width="4" height="1" fill="#5a3a22"/>'
      )
    };

    const NAV = {
      all: PX.scroll,
      plan: PX.plan,
      journal: PX.workLog,
      study: PX.studyLamp,
      issue: PX.issueShield,
      resource: PX.bookshelf,
      paper: PX.tome,
      pinned: PX.rubyChest
    };
    const SET = {
      general: PX.gear,
      appearance: PX.palette,
      models: PX.starCrystal,
      services: PX.runeVoice,
      sync: PX.cloudTower,
      storage: PX.archiveBox
    };
    const TITLES = ['见习学徒', '抄本学者', '典籍研究员', '星穹博学者', '大图书馆长'];

    let raf = 0;
    let studioObs = null;
    let blinkTimer = 0;
    let blinkResetTimer = 0;

    function syncIcons() {
      const rail = document.getElementById('workspaceRail');
      if (rail) {
        rail.querySelectorAll('button[data-rail-view]').forEach(btn => {
          if (btn.dataset.railView !== 'account') ctx.swapIcon(btn, NAV[btn.dataset.railView] || PX.tome);
        });
        ctx.swapIcon(document.getElementById('railOpenNotesStudio'), PX.quillInk);
        ctx.swapIcon(document.getElementById('railOpenStudio'), PX.alchemyFlask);
        ctx.swapIcon(document.getElementById('railOpenKnowledgeTree'), PX.astrolabe);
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
      const existing = document.getElementById('pg2ScholarCard');
      if (!ctx.getPref('familiar', true) || !rail) {
        existing?.remove();
        return;
      }
      const s = ctx.getScholarStats();
      const title = TITLES[Math.min(TITLES.length - 1, Math.floor((s.level - 1) / 3))];
      let card = existing;
      if (!card) {
        card = document.createElement('button');
        card.type = 'button';
        card.id = 'pg2ScholarCard';
        card.className = 'pg2-scholar-card';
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
      let bar = '<div class="pg2-bar" aria-hidden="true">';
      for (let i = 0; i < 10; i++) bar += i < filled ? '<i></i>' : '<i class="off"></i>';
      bar += '</div>';
      card.title = `${title} · LV.${s.level}（经验 ${s.exp}）\n记录 ${s.records} · 文献 ${s.resources} · 精读 ${s.notes} · 活跃 ${s.activeDays} 天 · 成就 ${s.unlockedAch} 枚`;
      card.setAttribute('aria-label', `学者等级 ${s.level}，${title}，当前进度 ${s.pct}%`);
      card.innerHTML = `<span class="pg2-owl-frame" aria-hidden="true">${PX.owlIdle}</span><span class="pg2-scholar-info"><span class="pg2-scholar-top"><strong>LV.${s.level}</strong><span>${title}</span></span>${bar}</span>`;
    }

    function syncStudioOwl() {
      const chatPane = document.getElementById('studioChatPane');
      const existing = document.getElementById('pg2StudioOwlBar');
      if (!ctx.getPref('familiar', true) || !chatPane) {
        existing?.remove();
        return;
      }
      const stopBtn = document.getElementById('studioStopBtn');
      const busy = !!(stopBtn && !stopBtn.hidden);
      const hasMsg = !!chatPane.querySelector('.studio-msg');
      const state = busy ? 'thinking' : (hasMsg ? 'ready' : 'idle');
      const owlIcon = busy ? PX.owlBook : (hasMsg ? PX.owlLantern : PX.owlIdle);
      const badge = busy ? '翻阅推演' : (hasMsg ? '提灯溯源' : '提灯助手');
      const copy = busy ? '猫头鹰助手正在翻阅所选文献并核验页码引文…'
        : hasMsg ? '已就绪 · 点击回答中的 [E#] 徽章可在左栏对照原文出处'
        : '书院提灯猫头鹰待命中 · 直接提问将自动推荐相关文献并溯源引文';

      let bar = existing;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'pg2StudioOwlBar';
        bar.className = 'pg2-studio-owl-bar';
        const messages = document.getElementById('studioMessages');
        if (messages) chatPane.insertBefore(bar, messages);
        else chatPane.append(bar);
      }
      if (bar.dataset.state !== state) {
        bar.dataset.state = state;
        bar.innerHTML = `<span class="pg2-owl-frame pg2-studio-owl-avatar" aria-hidden="true">${owlIcon}</span><div class="pg2-owl-bubble"><span class="pg2-owl-badge">${badge}</span><span class="pg2-owl-text">${copy}</span></div>`;
      }
    }

    function startBlinkLoop() {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      blinkTimer = window.setInterval(() => {
        if (!ctx.getPref('familiar', true)) return;
        const frame = document.querySelector('#pg2ScholarCard .pg2-owl-frame');
        if (!frame) return;
        frame.innerHTML = PX.owlBlink;
        blinkResetTimer = window.setTimeout(() => {
          const cur = document.querySelector('#pg2ScholarCard .pg2-owl-frame');
          if (cur) cur.innerHTML = PX.owlIdle;
        }, 160);
      }, 4200);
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

    const onPref = e => { if (e.detail?.themeId === 'pixel-guild-v2') schedule(); };
    const onClick = e => {
      if (!ctx.getPref('audio', false)) return;
      const btn = e.target?.closest?.('button, [role="tab"]');
      if (btn && !btn.disabled) ctx.playBlip('click');
    };

    window.addEventListener('donote-theme-pack-pref', onPref);
    document.addEventListener('workspace-records-changed', schedule);
    document.addEventListener('click', onClick, { passive: true });
    startBlinkLoop();

    ctx.onCleanup(() => {
      if (raf) cancelAnimationFrame(raf);
      if (blinkTimer) clearInterval(blinkTimer);
      if (blinkResetTimer) clearTimeout(blinkResetTimer);
      railObs?.disconnect();
      studioObs?.disconnect();
      bodyObs.disconnect();
      window.removeEventListener('donote-theme-pack-pref', onPref);
      document.removeEventListener('workspace-records-changed', schedule);
      document.removeEventListener('click', onClick);
      document.getElementById('pg2ScholarCard')?.remove();
      document.getElementById('pg2StudioOwlBar')?.remove();
    });

    schedule();
  }
});
