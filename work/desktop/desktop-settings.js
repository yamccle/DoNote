/**
 * [INPUT]: 读取桌面设置控件、宿主偏好消息、默认翻译语向、语音识别与成就/更新偏好。
 * [OUTPUT]: 管理网页画质、设置中心与启动静默检查。显示整条更新路径和下载进度。
 * [POS]: 桌面设置控制器，消除旧版多级悬停子菜单与碎片弹窗，可在任意阅读浮窗上方呼出。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';
{
  const panel = document.getElementById('desktopSettings');
  const tabs = [...panel.querySelectorAll('[data-settings-group]')];
  const panes = [...panel.querySelectorAll('[data-settings-page]')];

  function activateSettingsTab(id, focusTab = false) {
    for (const tab of tabs) {
      const selected = tab.dataset.settingsGroup === id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) tab.focus({ preventScroll: true });
    }
    for (const pane of panes) {
      pane.hidden = pane.dataset.settingsPage !== id;
    }
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', event => {
      event.stopPropagation();
      activateSettingsTab(tab.dataset.settingsGroup);
    });
    tab.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1;
      const next = event.key === 'Home' ? 0
        : event.key === 'End' ? tabs.length - 1
        : (index + step + tabs.length) % tabs.length;
      activateSettingsTab(tabs[next].dataset.settingsGroup, true);
    });
  }
  activateSettingsTab('general');

  function syncVisualChoices() {
    const curPalette = document.documentElement.dataset.palette || 'default';
    panel.querySelectorAll('[data-seg-for]').forEach(group => {
      const sel = document.getElementById(group.dataset.segFor);
      if (!sel) return;
      const isExtPalette = group.dataset.segFor === 'desktopPalette' && curPalette.startsWith('ext:');
      group.querySelectorAll('[data-seg-value]').forEach(btn => {
        const active = !isExtPalette && btn.dataset.segValue === sel.value;
        btn.setAttribute('aria-pressed', String(active));
        btn.classList.toggle('is-active', active);
      });
      if (group.dataset.segFor === 'desktopPalette') {
        const desc = document.getElementById('settingsPaletteDesc');
        if (desc) {
          const msg = isExtPalette ? '当前由下方外置皮肤包接管，点击任意色板可一键切回内置方案' : '内置五套经典学术纸面色调与强调色';
          desc.textContent = window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(msg) : msg;
        }
      }
    });
  }

  panel.querySelectorAll('[data-seg-for]').forEach(group => {
    group.querySelectorAll('[data-seg-value]').forEach(btn => {
      btn.addEventListener('click', event => {
        event.stopPropagation();
        const sel = document.getElementById(group.dataset.segFor);
        if (!sel) return;
        const isExt = group.dataset.segFor === 'desktopPalette' && String(document.documentElement.dataset.palette || '').startsWith('ext:');
        if (!isExt && sel.value === btn.dataset.segValue) return;
        sel.value = btn.dataset.segValue;
        sel.dispatchEvent(new Event('change'));
        syncVisualChoices();
      });
    });
  });

  document.getElementById('desktopSettingsClose')?.addEventListener('click', () => {
    if (panel.matches(':popover-open')) panel.hidePopover();
  });

  const mode = document.getElementById('desktopThemeMode');
  mode.value = document.documentElement.dataset.themeMode || 'system';
  mode.onchange = () => { window.DoNoteAppearance.applyTheme(mode.value, true); syncVisualChoices(); };
  window.addEventListener('donote-theme-change', () => {
    mode.value = document.documentElement.dataset.themeMode || 'system';
    syncVisualChoices();
  });

  const palette = document.getElementById('desktopPalette');
  if (palette && window.DoNoteAppearance) {
    palette.value = document.documentElement.dataset.palette || 'default';
    palette.onchange = () => {
      window.DoNoteAppearance.applyPalette(palette.value, true);
      syncVisualChoices();
      if (typeof toast === 'function') {
        const label = palette.selectedOptions?.[0]?.textContent || palette.value;
        toast(`色彩方案已切换为：${label}`);
      }
    };
    window.addEventListener('donote-palette-change', () => {
      palette.value = document.documentElement.dataset.palette || 'default';
      syncVisualChoices();
    });
  }
  const density = document.getElementById('desktopDensity');
  if (density && window.DoNoteAppearance?.applyDensity) {
    density.value = document.documentElement.dataset.density || 'comfortable';
    density.onchange = () => { window.DoNoteAppearance.applyDensity(density.value, true); syncVisualChoices(); };
    window.addEventListener('donote-density-change', () => {
      density.value = document.documentElement.dataset.density || 'comfortable';
      syncVisualChoices();
    });
  }
  const colorCoding = document.getElementById('desktopColorCoding');
  if (colorCoding && window.DoNoteAppearance?.applyColorCoding) {
    colorCoding.value = document.documentElement.dataset.colorCoding || 'balanced';
    colorCoding.onchange = () => {
      window.DoNoteAppearance.applyColorCoding(colorCoding.value, true);
      syncVisualChoices();
      if (typeof toast === 'function') {
        const label = colorCoding.selectedOptions?.[0]?.textContent || colorCoding.value;
        toast(`语义色标强度已切换为：${label}`);
      }
    };
    window.addEventListener('donote-color-coding-change', () => {
      colorCoding.value = document.documentElement.dataset.colorCoding || 'balanced';
      syncVisualChoices();
    });
  }
  const secColorToggle = document.getElementById('desktopSectionColorToggle');
  const syncSecColorToggle = () => {
    if (secColorToggle) secColorToggle.setAttribute('aria-checked', String(document.documentElement.dataset.sectionColor !== 'off'));
  };
  if (secColorToggle && window.DoNoteAppearance?.applySectionColor) {
    syncSecColorToggle();
    secColorToggle.addEventListener('click', event => {
      event.stopPropagation();
      const next = document.documentElement.dataset.sectionColor === 'off';
      window.DoNoteAppearance.applySectionColor(next, true);
      syncSecColorToggle();
      if (typeof toast === 'function') toast(next ? '已开启栏目与文件夹身份着色' : '已关闭栏目与文件夹身份着色');
    });
    window.addEventListener('donote-section-color-change', syncSecColorToggle);
  }
  const fileColorToggle = document.getElementById('desktopFileColorToggle');
  const syncFileColorToggle = () => {
    if (fileColorToggle) fileColorToggle.setAttribute('aria-checked', String(document.documentElement.dataset.fileColor !== 'off'));
  };
  if (fileColorToggle && window.DoNoteAppearance?.applyFileColor) {
    syncFileColorToggle();
    fileColorToggle.addEventListener('click', event => {
      event.stopPropagation();
      const next = document.documentElement.dataset.fileColor === 'off';
      window.DoNoteAppearance.applyFileColor(next, true);
      syncFileColorToggle();
      if (typeof toast === 'function') toast(next ? '已开启文件格式与阅读标签着色' : '已关闭文件格式与阅读标签着色');
    });
    window.addEventListener('donote-file-color-change', syncFileColorToggle);
  }
  document.getElementById('desktopOpenCategoryColorsBtn')?.addEventListener('click', event => {
    event.stopPropagation();
    if (panel.matches(':popover-open')) panel.hidePopover();
    document.getElementById('categoriesBtn')?.click();
  });

  const achToggle = document.getElementById('desktopAchievementToggle');
  const syncAchievementToggle = () => {
    if (!achToggle || !window.DoNoteAchievements) return;
    achToggle.setAttribute('aria-checked', String(window.DoNoteAchievements.isEnabled()));
  };
  if (achToggle) {
    syncAchievementToggle();
    achToggle.addEventListener('click', event => {
      event.stopPropagation();
      if (!window.DoNoteAchievements) return;
      const next = !window.DoNoteAchievements.isEnabled();
      window.DoNoteAchievements.setEnabled(next);
      syncAchievementToggle();
      if (typeof toast === 'function') toast(next ? '已开启成就殿宇与里程碑提示' : '已隐藏成就殿宇（已收集卡牌保留）');
    });
    window.addEventListener('donote-achievements-visibility', syncAchievementToggle);
    setTimeout(syncAchievementToggle, 120);
  }

  const growthToggle = document.getElementById('desktopProfileGrowthToggle');
  const syncGrowthToggle = () => {
    if (!growthToggle || !window.DoNoteScholar) return;
    growthToggle.setAttribute('aria-checked', String(window.DoNoteScholar.isGrowthEnabled()));
  };
  if (growthToggle) {
    syncGrowthToggle();
    growthToggle.addEventListener('click', event => {
      event.stopPropagation();
      if (!window.DoNoteScholar) return;
      const next = window.DoNoteScholar.setGrowthEnabled(!window.DoNoteScholar.isGrowthEnabled());
      syncGrowthToggle();
      if (typeof toast === 'function') toast(next ? '已开启侧栏账户卡成长等级展示' : '已切换为精简账户卡');
    });
    window.addEventListener('donote-profile-growth-change', syncGrowthToggle);
  }
  const emblemModeSel = document.getElementById('desktopProfileEmblemMode');
  if (emblemModeSel && window.DoNoteScholar) {
    emblemModeSel.value = window.DoNoteScholar.getEmblemMode();
    emblemModeSel.addEventListener('change', () => {
      window.DoNoteScholar.setEmblemMode(emblemModeSel.value);
      syncVisualChoices();
    });
    window.addEventListener('donote-profile-emblem-change', () => {
      emblemModeSel.value = window.DoNoteScholar.getEmblemMode();
      syncVisualChoices();
    });
  }

  const langSel = document.getElementById('desktopLanguage');
  if (langSel && window.DoNoteI18n) {
    langSel.value = window.DoNoteI18n.getLang();
    langSel.addEventListener('change', () => {
      const next = window.DoNoteI18n.setLang(langSel.value);
      syncVisualChoices();
      if (typeof toast === 'function') toast(next === 'en' ? 'Language switched to English' : '已切换为简体中文');
    });
    window.addEventListener('donote-lang-changed', () => {
      langSel.value = window.DoNoteI18n.getLang();
      syncVisualChoices();
    });
  }
  syncVisualChoices();

  const splashStyleSel = document.getElementById('desktopSplashStyle');
  const splashPreviewBtn = document.getElementById('desktopSplashPreviewBtn');
  if (splashStyleSel && window.DoNoteStartupSplash) {
    splashStyleSel.value = window.DoNoteStartupSplash.getStyle();
    splashStyleSel.addEventListener('change', () => {
      const next = window.DoNoteStartupSplash.setStyle(splashStyleSel.value);
      const item = window.DoNoteStartupSplash.options.find(o => o.id === next);
      if (typeof toast === 'function') toast('开场动画已切换为：' + (item?.label || next));
    });
  }
  if (splashPreviewBtn) {
    splashPreviewBtn.addEventListener('click', event => {
      event.stopPropagation();
      const chosen = splashStyleSel?.value || window.DoNoteStartupSplash?.getStyle?.() || 'classic';
      window.DoNoteStartupSplash?.preview?.(chosen);
    });
  }

  const searchInput = document.getElementById('desktopSettingsSearch');
  const searchClear = document.getElementById('desktopSettingsSearchClear');
  const searchBanner = document.getElementById('desktopSettingsSearchBanner');
  const searchTitle = document.getElementById('desktopSettingsSearchTitle');
  const searchEmpty = document.getElementById('desktopSettingsSearchEmpty');
  const setSearchHidden = (el, hide) => {
    if (hide) {
      if (!el.hidden) { el.dataset.searchHidden = '1'; el.hidden = true; }
    } else if (el.dataset.searchHidden === '1') {
      delete el.dataset.searchHidden;
      el.hidden = false;
    }
  };
  const applySettingsSearch = () => {
    const q = (searchInput?.value || '').trim().toLowerCase();
    if (searchClear) searchClear.hidden = !q;
    const allPanes = [...panel.querySelectorAll('.settings-pane')];
    panel.classList.toggle('is-searching', !!q);
    if (searchBanner) searchBanner.hidden = !q;
    if (!q) {
      const activeGroup = panel.querySelector('[data-settings-group][aria-selected="true"]')?.dataset.settingsGroup || 'general';
      for (const pane of allPanes) {
        pane.hidden = pane.dataset.settingsPage !== activeGroup;
        for (const head of pane.querySelectorAll('.settings-page-head')) head.hidden = false;
        for (const el of pane.querySelectorAll('[data-search-hidden="1"]')) setSearchHidden(el, false);
      }
      if (searchEmpty) searchEmpty.hidden = true;
      return;
    }
    let totalHits = 0;
    for (const pane of allPanes) {
      let paneHits = 0;
      for (const hero of pane.querySelectorAll(':scope > .sync-hero-card, :scope > details.sync-fallback-fold')) {
        const matchHero = (hero.textContent || '').toLowerCase().includes(q);
        setSearchHidden(hero, !matchHero);
        if (matchHero) paneHits++;
      }
      for (const block of pane.querySelectorAll('.settings-group-block')) {
        let blockHits = 0;
        const choiceGrid = block.querySelector('.settings-choice-grid');
        if (choiceGrid) {
          const matchChoice = (block.textContent || '').toLowerCase().includes(q);
          setSearchHidden(choiceGrid, !matchChoice);
          if (matchChoice) blockHits++;
        }
        if (block.id === 'desktopThemePacksBlock') {
          const matchTheme = (block.textContent || '').toLowerCase().includes(q);
          if (matchTheme) blockHits++;
        } else {
          for (const card of block.querySelectorAll('.settings-card')) {
            const rows = [...card.querySelectorAll('.settings-row')];
            if (!rows.length) {
              const matchCard = (card.textContent || '').toLowerCase().includes(q);
              setSearchHidden(card, !matchCard);
              if (matchCard) blockHits++;
            } else {
              let cardHits = 0;
              for (const row of rows) {
                const match = (row.textContent || '').toLowerCase().includes(q);
                setSearchHidden(row, !match);
                if (match) cardHits++;
              }
              setSearchHidden(card, cardHits === 0);
              blockHits += cardHits;
            }
          }
        }
        setSearchHidden(block, blockHits === 0);
        paneHits += blockHits;
      }
      for (const head of pane.querySelectorAll('.settings-page-head')) head.hidden = true;
      pane.hidden = paneHits === 0;
      totalHits += paneHits;
    }
    if (searchTitle) searchTitle.textContent = `搜索 “${searchInput.value.trim()}” 的结果（${totalHits} 项）`;
    if (searchEmpty) searchEmpty.hidden = totalHits > 0;
  };
  searchInput?.addEventListener('input', applySettingsSearch);
  searchInput?.addEventListener('keydown', event => {
    if (event.key === 'Escape' && searchInput.value) {
      event.preventDefault();
      event.stopPropagation();
      searchInput.value = '';
      applySettingsSearch();
    }
  });
  searchClear?.addEventListener('click', event => {
    event.stopPropagation();
    if (!searchInput) return;
    searchInput.value = '';
    applySettingsSearch();
    searchInput.focus();
  });
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && searchInput && searchInput.value) {
      searchInput.value = '';
      applySettingsSearch();
    }
  });
}

{
  const version = document.getElementById('aboutVersion');
  let clicks = 0, lastClick = 0;
  if (version) {
    version.addEventListener('selectstart', event => event.preventDefault());
    version.addEventListener('click', event => {
      event.stopPropagation();
      const now = Date.now();
      clicks = now - lastClick > 4000 ? 1 : clicks + 1;
      lastClick = now;
      if (clicks >= 5) {
        clicks = 0;
        window.openAnalogFlashcard?.();
      }
    });
  }
}

{
  const host = location.origin === 'https://yams-one.example' && window.chrome?.webview;
  if (host) {
    const gear = document.getElementById('desktopSettingsButton');
    const panel = document.getElementById('desktopSettings');
    const splash = document.getElementById('desktopSplashToggle');
    const persist=document.getElementById('webPersistLogin'),clearLogin=document.getElementById('webClearLogin');
    persist.checked=localStorage.getItem('donote-web-login')==='1';
    persist.onchange=()=>localStorage.setItem('donote-web-login',persist.checked?'1':'0');
    clearLogin.onclick=()=>host.postMessage({type:'capture-clear-login'});
    host.addEventListener('message',e=>{
      if(e.data?.type==='capture-login-cleared')clearLogin.textContent=e.data.ok?'登录态已清除':'清除失败，请关闭采集窗口后重试';
    });
    const quality=document.getElementById('desktopWebQuality');
    quality.value=localStorage.getItem('donote-web-quality')||'smart';
    quality.onchange=()=>localStorage.setItem('donote-web-quality',quality.value);
    const invert = document.getElementById('desktopPdfInvertToggle');
    const themeValue = document.getElementById('desktopThemeValue');
    const about = document.getElementById('aboutDoNote');
    const speechDialog = document.getElementById('speechModelSettings');
    const speechSelect = document.getElementById('speechModelSelect');
    const inlineSpeechSelect = document.getElementById('settingsSpeechModelSelect');
    const speechPath = document.getElementById('speechModelPath');
    const speechLabels = { base: '轻量 · base', small: '轻量 · small', 'large-v3-turbo': '均衡 · large-v3-turbo', 'large-v3': '高准确 · large-v3' };
    const speechRoot = 'models\\asr';
    const currentAsrModel = () => {
      try { return localStorage.getItem('donote-asr-model') || 'small'; } catch { return 'small'; }
    };
    const refreshSpeechFields = () => {
      const val = currentAsrModel();
      speechSelect.value = val;
      if (inlineSpeechSelect) inlineSpeechSelect.value = val;
      speechPath.textContent = speechRoot + '\\' + val + '　·　' + speechLabels[val];
      const hint = document.getElementById('settingsAsrPathHint');
      if (hint) hint.textContent = '目录：' + speechRoot + '\\' + val + '（未预置时自动走国内镜像下载）';
    };

    const inlineSrcLang = document.getElementById('settingsSourceLang');
    const inlineTgtLang = document.getElementById('settingsTargetLang');
    const syncInlineLangs = () => {
      if (typeof storedTranslateLanguage !== 'function' || !inlineSrcLang || !inlineTgtLang) return;
      const { source, target } = storedTranslateLanguage();
      inlineSrcLang.value = source;
      inlineTgtLang.value = target;
    };
    document.addEventListener('translate-language-change', syncInlineLangs);
    const applyInlineLangChange = () => {
      if (!inlineSrcLang || !inlineTgtLang) return;
      if (inlineSrcLang.value === inlineTgtLang.value) {
        inlineTgtLang.value = inlineSrcLang.value === 'zh' ? 'en' : 'zh';
      }
      const srcSel = document.getElementById('pdfSourceLang'), tgtSel = document.getElementById('pdfTargetLang');
      if (srcSel && tgtSel) {
        srcSel.value = inlineSrcLang.value;
        tgtSel.value = inlineTgtLang.value;
        document.getElementById('translateLangSave')?.click();
      }
    };
    inlineSrcLang?.addEventListener('change', applyInlineLangChange);
    inlineTgtLang?.addEventListener('change', applyInlineLangChange);

    const captionDialog = document.getElementById('videoCaptionSettings');
    const captionKey = 'donote.video.subtitle.appearance.v1';
    const captionDefaults = { size: 24, opacity: 100, font: 'sans-serif', color: '#ffffff' };
    const captionValue = () => {
      try { return { ...captionDefaults, ...JSON.parse(localStorage.getItem(captionKey) || '{}') }; }
      catch { return { ...captionDefaults }; }
    };
    const refreshCaptionSummary = () => {
      const val = captionValue();
      const el = document.getElementById('settingsCaptionSummary');
      if (el) el.textContent = '当前 ' + val.size + 'px · 不透明度 ' + val.opacity + '%';
    };
    const refreshTranslationSummary = () => {
      const el = document.getElementById('settingsTranslationSummary');
      if (el && window.desktopTranslation?.label) {
        el.textContent = '当前引擎：' + window.desktopTranslation.label();
      }
      window.desktopAiHub?.ready?.().catch(() => {});
    };
    window.addEventListener('donote-translation-settings-change', refreshTranslationSummary);
    const setCaptionFields = () => {
      const value = captionValue();
      document.getElementById('captionSize').value = value.size;
      document.getElementById('captionOpacity').value = value.opacity;
      document.getElementById('captionFont').value = value.font;
      document.getElementById('captionColor').value = value.color;
      document.getElementById('captionSizeValue').textContent = value.size + 'px';
      document.getElementById('captionOpacityValue').textContent = value.opacity + '%';
      refreshCaptionSummary();
    };
    const saveCaptionFields = () => {
      const value = {
        size: Number(document.getElementById('captionSize').value),
        opacity: Number(document.getElementById('captionOpacity').value),
        font: document.getElementById('captionFont').value,
        color: document.getElementById('captionColor').value
      };
      try { localStorage.setItem(captionKey, JSON.stringify(value)); } catch {}
      setCaptionFields();
      window.dispatchEvent(new CustomEvent('donote-video-caption-change'));
    };

    const updateTheme = () => { themeValue.textContent = document.documentElement.dataset.theme === 'dark' ? '夜间' : '白天'; };
    let focusBeforeSettings;
    document.addEventListener('beforetoggle', event => {
      if (event.newState === 'closed' && event.target === panel.parentElement && panel.matches(':popover-open')) panel.hidePopover();
    }, true);

    gear.hidden = false;
    gear.addEventListener('click', event => {
      event.preventDefault();
      const parent = topWorkspaceModal() || document.body;
      if (panel.matches(':popover-open')) {
        panel.hidePopover();
        if (panel.parentElement === parent) return;
      }
      if (panel.parentElement !== parent) parent.append(panel);
      focusBeforeSettings = document.activeElement;
      panel.showPopover();
      panel.setAttribute('tabindex', '-1');
      panel.focus({ preventScroll: true });
    });

    panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      panel.hidePopover();
      if (focusBeforeSettings?.isConnected && focusBeforeSettings.getClientRects().length) {
        focusBeforeSettings.focus({ preventScroll: true });
      }
    });

    let returnToSettings = false;
    const subDialogIds = ['translationSettings', 'aiProviderHubDialog', 'videoCaptionSettings', 'aiManager', 'aboutDoNote', 'categoriesDialog', 'trashDialog', 'usersDialog'];
    for (const id of subDialogIds) {
      document.getElementById(id)?.addEventListener('close', () => {
        if (!returnToSettings) return;
        returnToSettings = false;
        setTimeout(() => {
          if (!document.querySelector('dialog[open]') && !panel.matches(':popover-open')) {
            try { panel.showPopover(); } catch {}
          }
        }, 60);
      });
    }

    panel.addEventListener('beforetoggle', event => {
      const open = event.newState === 'open';
      gear.setAttribute('aria-expanded', String(open));
      if (open) {
        updateTheme();
        refreshSpeechFields();
        syncInlineLangs();
        refreshCaptionSummary();
        refreshTranslationSummary();
      }
    });

    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.disabled || button.hasAttribute('data-settings-group') || button.hasAttribute('data-hub-scene') || button.id === 'desktopSettingsClose' || button.id === 'aboutVersion' || button.id === 'settingsOpenAsrFolder' || button.id === 'settingsCheckOnlineUpdate') return;
      const { control, command } = button.dataset;
      if (!control && !command) return;
      if (control === 'themeToggle') {
        document.getElementById(control).click();
        updateTheme();
      } else if (command === 'toggle-startup') {
        splash.disabled = true;
        host.postMessage(command);
      } else if (command === 'toggle-pdf-invert') {
        invert.disabled = true;
        host.postMessage(command);
      } else if (control === 'aboutDoNote') {
        returnToSettings = true;
        panel.hidePopover();
        about.showModal();
      } else {
        if (control && ['openTranslationSettings', 'openAiHubDialog', 'openAiManager', 'openVideoCaptionSettings', 'openTrash', 'usersBtn', 'categoriesBtn'].includes(control)) {
          returnToSettings = true;
        }
        panel.hidePopover();
        if (control) document.getElementById(control)?.click();
        else if (command) host.postMessage(command);
      }
    });

    inlineSpeechSelect?.addEventListener('change', () => {
      try { localStorage.setItem('donote-asr-model', inlineSpeechSelect.value); } catch {}
      refreshSpeechFields();
      toast('默认语音识别模型已切换为：' + speechLabels[inlineSpeechSelect.value]);
    });
    document.getElementById('settingsOpenAsrFolder')?.addEventListener('click', () => host.postMessage('models:open-asr'));

    document.getElementById('openSpeechModelSettings').onclick = () => {
      refreshSpeechFields();
      speechDialog.showModal();
    };
    speechSelect.onchange = () => {
      speechPath.textContent = speechRoot + '\\' + speechSelect.value + '　·　' + speechLabels[speechSelect.value];
    };
    document.getElementById('openAsrModelFolder').onclick = () => host.postMessage('models:open-asr');
    speechDialog.querySelectorAll('[data-close-speech-model]').forEach(button => button.addEventListener('click', () => speechDialog.close()));
    document.getElementById('speechModelSettingsForm').onsubmit = event => {
      event.preventDefault();
      try { localStorage.setItem('donote-asr-model', speechSelect.value); } catch {}
      refreshSpeechFields();
      speechDialog.close();
      toast('默认语音识别模型已保存：' + speechLabels[speechSelect.value]);
    };

    document.getElementById('openVideoCaptionSettings').onclick = () => { setCaptionFields(); captionDialog.showModal(); };
    captionDialog.querySelectorAll('[data-close-caption-settings]').forEach(button => button.addEventListener('click', () => captionDialog.close()));
    for (const id of ['captionSize', 'captionOpacity', 'captionFont', 'captionColor']) {
      document.getElementById(id).addEventListener('input', saveCaptionFields);
    }
    document.getElementById('captionReset').onclick = () => {
      try { localStorage.setItem(captionKey, JSON.stringify(captionDefaults)); } catch {}
      setCaptionFields();
      window.dispatchEvent(new CustomEvent('donote-video-caption-change'));
    };
    document.getElementById('videoCaptionSettingsForm').onsubmit = event => { event.preventDefault(); saveCaptionFields(); captionDialog.close(); };
    about.querySelectorAll('[data-close-about]').forEach(button => button.addEventListener('click', () => about.close()));

    // GitHub 自动在线更新检查、启动静默检测圆点提示、增量/完整包智能下载与 SHA-256 校验衔接
    const SILENT_UPDATE_KEY = 'donote-silent-update-check';
    const silentToggle = document.getElementById('desktopSilentUpdateToggle');
    const storageTabBtn = panel.querySelector('[data-settings-group="storage"]');
    const checkBtn = document.getElementById('settingsCheckOnlineUpdate');
    const updDialog = document.getElementById('onlineUpdateDialog');
    const updStatus = document.getElementById('onlineUpdateStatus');
    const updRemote = document.getElementById('onlineUpdateRemote');
    const updStrategy = document.getElementById('onlineUpdateStrategy');
    const updNotes = document.getElementById('onlineUpdateNotes');
    const updProg = document.getElementById('onlineUpdateProgress');
    const updAction = document.getElementById('onlineUpdateActionBtn');
    const updCancel = document.getElementById('onlineUpdateCancelBtn');
    const updRecheck = document.getElementById('onlineUpdateRecheck');
    let updCandidate = null, updState = 'idle', updReqId = '', silentReqId = '';

    const isSilentUpdateEnabled = () => {
      try { return localStorage.getItem(SILENT_UPDATE_KEY) !== 'off'; } catch { return true; }
    };
    const syncSilentToggle = () => {
      silentToggle?.setAttribute('aria-checked', String(isSilentUpdateEnabled()));
    };
    const setUpdateIndicator = (active, tag = '') => {
      const on = !!active;
      gear?.classList.toggle('has-update-dot', on);
      storageTabBtn?.classList.toggle('has-update-dot', on);
      if (checkBtn) checkBtn.textContent = on && tag ? '发现新版本 ' + tag : '检查在线更新';
      try { host.postMessage(on ? 'update-indicator:on' : 'update-indicator:off'); } catch {}
    };
    syncSilentToggle();
    silentToggle?.addEventListener('click', event => {
      event.stopPropagation();
      const next = !isSilentUpdateEnabled();
      try { localStorage.setItem(SILENT_UPDATE_KEY, next ? 'on' : 'off'); } catch {}
      syncSilentToggle();
      if (!next) setUpdateIndicator(false);
      else runSilentUpdateCheck();
    });

    function runSilentUpdateCheck() {
      if (!isSilentUpdateEnabled() || updState === 'downloading') return '';
      silentReqId = 'silent-' + crypto.randomUUID();
      host.postMessage({ type: 'online-update', action: 'check', id: silentReqId });
      return silentReqId;
    }
    window.DoNoteSilentUpdate = { checkNow: runSilentUpdateCheck, setIndicator: setUpdateIndicator, isEnabled: isSilentUpdateEnabled };
    setTimeout(() => { if (isSilentUpdateEnabled()) runSilentUpdateCheck(); }, 3500);

    function startOnlineCheck() {
      updState = 'checking';
      updCandidate = null;
      updReqId = crypto.randomUUID();
      updRemote.textContent = '正在查询…';
      updStrategy.textContent = '正在规划更新路径…';
      updStatus.textContent = '正在查询 GitHub Releases 最新正式版本…';
      updNotes.hidden = true;
      updProg.hidden = true;
      updAction.hidden = true;
      updCancel.hidden = true;
      updRecheck.disabled = true;
      host.postMessage({ type: 'online-update', action: 'check', id: updReqId });
    }

    checkBtn?.addEventListener('click', () => {
      if (panel.matches(':popover-open')) panel.hidePopover();
      if (!updDialog.open) updDialog.showModal();
      if (updState !== 'downloading' && updState !== 'ready-download') startOnlineCheck();
    });
    updDialog?.querySelectorAll('[data-close-online-update]').forEach(b => b.addEventListener('click', () => updDialog.close()));
    const localFallback = document.getElementById('onlineUpdateLocalFallback');
    localFallback?.addEventListener('click', () => {
      updDialog.close();
      host.postMessage('install-update');
    });
    updRecheck?.addEventListener('click', () => { if (updState !== 'downloading') startOnlineCheck(); });
    updCancel?.addEventListener('click', () => {
      updCancel.disabled = true;
      host.postMessage({ type: 'online-update', action: 'cancel', id: updReqId });
    });

    function updateSize(bytes) {
      return bytes < 1048576 ? (bytes / 1024).toFixed(0) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
    }

    updAction?.addEventListener('click', () => {
      if (updState !== 'ready-download' || !updCandidate) return;
      updState = 'downloading';
      updReqId = crypto.randomUUID();
      updProg.hidden = false;
      updProg.value = 0;
      updAction.disabled = true;
      updAction.textContent = '正在下载…';
      updCancel.hidden = false;
      updCancel.disabled = false;
      updRecheck.disabled = true;
      localFallback.disabled = true;
      updStatus.textContent = '正在下载更新包。下载和校验完成后将自动安装并重启。';
      window.DoNoteTasks?.upsert('online-update', {
        title: '更新到 ' + updCandidate.tag,
        detail: '正在下载更新包',
        percent: 0,
        state: 'running',
        onOpen: () => { if (!updDialog.open) updDialog.showModal(); }
      });
      host.postMessage({ type: 'online-update', action: 'download', id: updReqId, planId: updCandidate.id });
    });

    host.addEventListener('message', event => {
      const msg = event.data;
      if (msg?.type === 'online-update-prepare' && msg.id === updReqId && updState === 'downloading') {
        updStatus.textContent = '更新包已校验。正在暂存编辑内容…';
        void (async () => {
          let error = '';
          try {
            if (!await flushEditorDraft()) throw new Error('当前草稿暂存失败，请保存记录后重试。');
            await waitForReaderSaves();
          } catch (failure) { error = failure.message; }
          host.postMessage({ type: 'online-update', action: 'ready', id: msg.id, error });
        })();
        return;
      }
      if (msg?.type !== 'online-update-progress' && msg?.type !== 'online-update-result') return;
      if (msg.id === silentReqId && silentReqId) {
        silentReqId = '';
        if (!msg.error && !msg.cancelled) setUpdateIndicator(msg.hasUpdate, msg.tag || msg.remoteVersion);
        return;
      }
      if (msg.id !== updReqId) return;
      if (msg.type === 'online-update-progress') {
        const downloaded = updateSize(msg.received) + ' / ' + updateSize(msg.total);
        const details = '第 ' + msg.step + ' / ' + msg.steps + ' 包 · ' + msg.targetVersion + ' · ' + downloaded;
        updProg.value = msg.percent;
        updStatus.textContent = details + '。全部校验后自动安装并重启。';
        window.DoNoteTasks?.upsert('online-update', { detail: details, percent: msg.percent, state: 'running' });
        return;
      }
      updRecheck.disabled = false;
      updCancel.hidden = true;
      localFallback.disabled = false;
      if (msg.cancelled || msg.error) {
        updState = updCandidate ? 'ready-download' : 'idle';
        updProg.hidden = true;
        updAction.disabled = false;
        updAction.hidden = !updCandidate;
        updAction.textContent = '下载并自动更新';
        updStatus.textContent = msg.cancelled ? '已取消下载。' : msg.error;
        if (msg.cancelled) window.DoNoteTasks?.remove('online-update');
        else if (updCandidate) window.DoNoteTasks?.upsert('online-update', { title: '软件更新未完成', detail: msg.error, state: 'error' });
        return;
      }
      if (!msg.hasUpdate) {
        updState = 'up-to-date';
        setUpdateIndicator(false);
        updRemote.textContent = msg.remoteVersion + (msg.tag ? ' (' + msg.tag + ')' : '');
        updStrategy.textContent = '无需更新';
        updStatus.textContent = '当前已是最新正式版本（' + msg.currentVersion + '）。';
        return;
      }
      updState = 'ready-download';
      updCandidate = msg;
      const count = msg.versions.length;
      setUpdateIndicator(true, msg.tag || msg.remoteVersion);
      updRemote.textContent = msg.remoteVersion + ' (' + msg.tag + ')';
      const strategy = msg.downloadMode === 'patch' ? '增量更新' : count === 1 ? '完整更新包' : '完整包与增量包';
      updStrategy.textContent = strategy + ' · ' + count + ' 包 · ' + updateSize(msg.assetSize);
      updStatus.textContent = [msg.currentVersion, ...msg.versions].join(' → ') +
        '。请先保存正在编辑的记录。确认后将自动下载、校验、安装并重启。';
      updNotes.textContent = msg.releaseNotes || '';
      updNotes.hidden = !msg.releaseNotes;
      updAction.hidden = false;
      updAction.disabled = false;
      updAction.textContent = '下载并自动更新';
    });

    host.addEventListener('message', event => {
      if (event.data?.type === 'translation-settings') refreshTranslationSummary();
      if (event.data?.type !== 'yams-one-preferences') return;
      splash.setAttribute('aria-checked', String(event.data.splashEnabled));
      splash.disabled = false;
      invert.setAttribute('aria-checked', String(!!event.data.pdfInvert));
      document.documentElement.dataset.pdfInvert = event.data.pdfInvert ? 'on' : 'off';
      invert.disabled = false;
    });
    host.postMessage('startup-ready');
  }
}
