/**
 * [INPUT]: 依赖 activeProfile()、window.DoNoteUsage、window.DoNoteAchievements、#workspaceRail .rail-profile-dock。
 * [OUTPUT]: 提供主程序公共成长引擎 window.DoNoteScholar，统一计算 6 维真实经验等级、渲染侧栏统一身份成长卡，并向 Theme SDK v1.1 暴露声明式插槽接口 setProfileCardSkin / clearProfileCardSkin / refreshProfileCard。
 * [POS]: PC 主程序身份与成长系统单一真相源，彻底消除原版账户卡与皮肤外挂成长卡的视觉和架构重复。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
(() => {
  'use strict';

  const GROWTH_PREF_KEY = 'donote-profile-growth-enabled';
  const EMBLEM_MODE_KEY = 'donote-profile-emblem-mode';
  const DEFAULT_TITLES_ZH = ['见习研者', '常驻学者', '资深研究员', '课题领衔', '博学宗师'];
  const DEFAULT_TITLES_EN = ['Apprentice', 'Resident', 'Researcher', 'Principal', 'Fellow'];

  let activeSkin = null;
  let rafId = 0;

  function isEnglish() {
    return document.documentElement.dataset.lang === 'en';
  }

  function isGrowthEnabled() {
    try {
      return localStorage.getItem(GROWTH_PREF_KEY) !== '0';
    } catch {
      return true;
    }
  }

  function setGrowthEnabled(enabled) {
    const next = !!enabled;
    try { localStorage.setItem(GROWTH_PREF_KEY, next ? '1' : '0'); } catch {}
    window.dispatchEvent(new CustomEvent('donote-profile-growth-change', { detail: { enabled: next } }));
    scheduleSync();
    return next;
  }

  function getEmblemMode() {
    try {
      return localStorage.getItem(EMBLEM_MODE_KEY) === 'avatar' ? 'avatar' : 'skin';
    } catch {
      return 'skin';
    }
  }

  function setEmblemMode(mode) {
    const next = mode === 'avatar' ? 'avatar' : 'skin';
    try { localStorage.setItem(EMBLEM_MODE_KEY, next); } catch {}
    window.dispatchEvent(new CustomEvent('donote-profile-emblem-change', { detail: { mode: next } }));
    scheduleSync();
    return next;
  }

  function getStats() {
    const profile = typeof window.activeProfile === 'function' ? window.activeProfile() : null;
    const allRecs = Array.isArray(profile?.records) ? profile.records.filter(r => !r.flashcardKind) : [];
    const resources = allRecs.filter(r => r.type === 'resource').length;
    const notes = allRecs.filter(r => r.type === 'paper' || r.pdfSource || r.webSource || (r.pdfEvidence && r.pdfEvidence.length)).length;
    const solved = allRecs.filter(r => r.type === 'issue' && r.status === '已解决').length;
    const activeDays = profile && window.DoNoteUsage?.collectActiveDays ? window.DoNoteUsage.collectActiveDays(profile).size : 1;
    const unlockedAch = window.DoNoteAchievements?.unlockedCount ? window.DoNoteAchievements.unlockedCount() : 0;
    const exp = allRecs.length * 15 + resources * 20 + notes * 30 + solved * 40 + activeDays * 10 + unlockedAch * 80;
    const level = Math.max(1, Math.floor(Math.sqrt(exp / 60)) + 1);
    const curFloor = (level - 1) * (level - 1) * 60;
    const nextCeil = level * level * 60;
    const pct = Math.max(0, Math.min(100, Math.round(((exp - curFloor) / Math.max(1, nextCeil - curFloor)) * 100)));
    const nextExpGap = Math.max(0, nextCeil - exp);
    const tierIndex = Math.min(4, Math.floor((level - 1) / 3));
    const defaultTitles = isEnglish() ? DEFAULT_TITLES_EN : DEFAULT_TITLES_ZH;
    const defaultTitle = defaultTitles[tierIndex] || defaultTitles[0];
    return {
      level, exp, curFloor, nextCeil, nextExpGap, pct, tierIndex, defaultTitle,
      records: allRecs.length, resources, notes, solved, activeDays, unlockedAch
    };
  }

  function formatTooltip(stats, title) {
    if (isEnglish()) {
      return `${title} · LV.${stats.level} (EXP ${stats.exp}, ${stats.nextExpGap} to next)\nRecords ${stats.records} · Resources ${stats.resources} · Deep Notes ${stats.notes} · Solved ${stats.solved} · Active ${stats.activeDays}d · Achievements ${stats.unlockedAch}`;
    }
    return `${title} · LV.${stats.level}（经验 ${stats.exp}，距下一级还差 ${stats.nextExpGap}）\n记录 ${stats.records} · 文献 ${stats.resources} · 精读 ${stats.notes} · 已解决 ${stats.solved} · 活跃 ${stats.activeDays} 天 · 成就 ${stats.unlockedAch} 枚`;
  }

  function openGrowthDestination() {
    try { activeSkin?.onClick?.(); } catch {}
    if (window.DoNoteAchievements?.openHall) {
      window.DoNoteAchievements.openHall();
      return;
    }
    const pinned = document.querySelector('#workspaceRail [data-rail-view="pinned"]');
    if (pinned) pinned.click();
  }

  function syncProfileDock() {
    rafId = 0;
    const rail = document.getElementById('workspaceRail');
    const dock = rail?.querySelector('.rail-profile-dock');
    if (!dock) return;

    const growthOn = isGrowthEnabled();
    const hasLegacyCard = !!document.getElementById('pgScholarCard');
    const skinEnabled = !!(activeSkin && (typeof activeSkin.enabled !== 'function' || activeSkin.enabled()));
    const emblemMode = getEmblemMode();
    const stats = getStats();

    const titles = skinEnabled && Array.isArray(activeSkin.titles) && activeSkin.titles.length
      ? activeSkin.titles
      : (isEnglish() ? DEFAULT_TITLES_EN : DEFAULT_TITLES_ZH);
    const title = titles[Math.min(titles.length - 1, stats.tierIndex)] || stats.defaultTitle;

    dock.dataset.growthEnabled = String(growthOn && !hasLegacyCard);
    dock.dataset.skinActive = String(skinEnabled && growthOn && !hasLegacyCard);
    dock.dataset.emblemMode = emblemMode;
    if (skinEnabled && activeSkin.themeId) dock.dataset.skinId = activeSkin.themeId;
    else delete dock.dataset.skinId;

    const avatarBtn = dock.querySelector('button.rail-avatar');
    const initialEl = dock.querySelector('.rail-initial');
    const skinEmblemEl = dock.querySelector('.rail-skin-emblem');
    const lvPillEl = dock.querySelector('.rail-lv-pill');
    const miniProgFill = dock.querySelector('.rail-mini-progress > i');
    const growthBtn = dock.querySelector('button.rail-growth-strip');
    const miniBadgeEl = dock.querySelector('.rail-growth-badge-mini');
    const meterEl = dock.querySelector('.rail-growth-meter');
    const titleEl = dock.querySelector('.rail-growth-title');

    if (lvPillEl) {
      lvPillEl.textContent = `LV.${stats.level}`;
      lvPillEl.hidden = !growthOn || hasLegacyCard;
    }
    if (miniProgFill) {
      miniProgFill.style.width = `${Math.max(stats.pct > 0 ? 8 : 0, stats.pct)}%`;
    }

    let emblemHtml = '';
    if (skinEnabled && growthOn && !hasLegacyCard && typeof activeSkin.renderEmblem === 'function') {
      try { emblemHtml = String(activeSkin.renderEmblem(stats) || ''); } catch {}
    }

    const useSkinAsMainEmblem = !!emblemHtml && emblemMode === 'skin';
    const useSkinAsMiniBadge = !!emblemHtml && emblemMode === 'avatar';

    if (initialEl) initialEl.hidden = useSkinAsMainEmblem;
    if (skinEmblemEl) {
      skinEmblemEl.hidden = !useSkinAsMainEmblem;
      if (useSkinAsMainEmblem) {
        if (skinEmblemEl.dataset.emblemSig !== emblemHtml) {
          skinEmblemEl.innerHTML = emblemHtml;
          skinEmblemEl.dataset.emblemSig = emblemHtml;
        }
      } else {
        skinEmblemEl.innerHTML = '';
        delete skinEmblemEl.dataset.emblemSig;
      }
    }
    if (miniBadgeEl) {
      miniBadgeEl.hidden = !useSkinAsMiniBadge;
      if (useSkinAsMiniBadge) {
        if (miniBadgeEl.dataset.emblemSig !== emblemHtml) {
          miniBadgeEl.innerHTML = emblemHtml;
          miniBadgeEl.dataset.emblemSig = emblemHtml;
        }
      } else {
        miniBadgeEl.innerHTML = '';
        delete miniBadgeEl.dataset.emblemSig;
      }
    }

    if (growthBtn) {
      growthBtn.hidden = !growthOn || hasLegacyCard;
      const tip = formatTooltip(stats, title);
      growthBtn.title = tip;
      growthBtn.setAttribute('aria-label', isEnglish()
        ? `Growth ${title} LV.${stats.level}, ${stats.pct}%. Open Achievements.`
        : `学者成长 ${title} LV.${stats.level}，当前进度 ${stats.pct}%，点击打开成就殿宇`);
      if (!growthBtn.dataset.boundGrowth) {
        growthBtn.dataset.boundGrowth = '1';
        growthBtn.addEventListener('click', openGrowthDestination);
      }
    }

    if (meterEl) {
      let customMeter = '';
      if (skinEnabled && typeof activeSkin.renderMeter === 'function') {
        try { customMeter = String(activeSkin.renderMeter(stats) || ''); } catch {}
      }
      if (customMeter) {
        meterEl.dataset.custom = '1';
        if (meterEl.dataset.meterSig !== customMeter) {
          meterEl.innerHTML = customMeter;
          meterEl.dataset.meterSig = customMeter;
        }
      } else {
        delete meterEl.dataset.custom;
        delete meterEl.dataset.meterSig;
        meterEl.innerHTML = `<i class="rail-growth-fill" style="width:${Math.max(stats.pct > 0 ? 4 : 0, stats.pct)}%"></i>`;
      }
    }

    if (titleEl) {
      let labelText = title;
      if (skinEnabled && typeof activeSkin.renderSubMeta === 'function') {
        try {
          const custom = activeSkin.renderSubMeta(stats);
          if (typeof custom === 'string' && custom.trim()) labelText = custom.trim();
        } catch {}
      }
      titleEl.textContent = labelText;
    }

    if (avatarBtn) {
      const profile = typeof window.activeProfile === 'function' ? window.activeProfile() : null;
      const name = profile?.name || '默认账户';
      const rolePart = profile?.role ? ` · ${profile.role}` : '';
      const growthPart = growthOn && !hasLegacyCard ? ` · LV.${stats.level} ${title} (${stats.pct}%)` : '';
      avatarBtn.title = isEnglish()
        ? `${name}${rolePart}${growthPart} (Click to switch workspace)`
        : `${name}${rolePart}${growthPart}（点击切换账户）`;
    }
  }

  function scheduleSync() {
    if (!rafId) rafId = requestAnimationFrame(syncProfileDock);
  }

  function setProfileCardSkin(spec) {
    activeSkin = spec && typeof spec === 'object' ? spec : null;
    scheduleSync();
  }

  function clearProfileCardSkin(themeId) {
    if (!themeId || !activeSkin || !activeSkin.themeId || activeSkin.themeId === themeId) {
      activeSkin = null;
      scheduleSync();
    }
  }

  document.addEventListener('workspace-records-changed', scheduleSync);
  window.addEventListener('donote-lang-changed', scheduleSync);
  window.addEventListener('donote-achievements-visibility', scheduleSync);
  window.addEventListener('DOMContentLoaded', scheduleSync);

  window.DoNoteScholar = {
    getStats,
    isGrowthEnabled,
    setGrowthEnabled,
    getEmblemMode,
    setEmblemMode,
    setProfileCardSkin,
    clearProfileCardSkin,
    syncProfileDock: scheduleSync,
    syncProfileDockNow: syncProfileDock
  };
})();
