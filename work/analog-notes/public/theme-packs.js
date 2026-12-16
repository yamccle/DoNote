/**
 * [INPUT]: 接收 C# ThemePackHost/ThemePackSync 推送的皮肤清单、导入/导出/云同步/索引结果，以及用户拖放与 Style Settings 调参交互。
 * [OUTPUT]: 提供 window.DoNoteThemePacks 引擎（双缓冲热重载、Style Settings 富参数 --tp-opt-* 映射、脚本哈希信任、私有云同步、静态索引下载与 Ctrl+Shift+Alt+0 安全回退）及 window.DoNoteThemeSDK。
 * [POS]: DoNote 外置热更新皮肤包前端核心引擎，彻底解耦皮肤资产与主程序。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const TRUSTED_SCRIPTS_KEY = 'donote-trusted-theme-scripts-v1';
  const REGISTRY_URL_KEY = 'donote-theme-registry-url-v1';
  const DEFAULT_REGISTRY_URL = 'https://donote.top/themes-index.json';
  const PREF_PREFIX = 'donote-theme-pref/';
  const host = location.origin === 'https://yams-one.example' && window.chrome?.webview ? window.chrome.webview : null;

  let catalog = [];
  let catalogLoaded = false;
  let hostOrigin = 'https://themes.yams-one.example';
  let catalogRevision = 0;
  let activePackId = '';
  let activePackRev = 0;
  let mountToken = 0;
  let activeCleanups = [];
  let activeSplashId = '';
  let audioCtx = null;
  let appliedOptionVars = [];
  let appliedOptionAttrs = [];
  let registryItems = [];

  const registeredScripts = new Map();
  const runtimeErrors = new Map();

  const escHtml = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const toKebab = key => String(key || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9-]/g, '-').toLowerCase();
  const showToast = msg => { if (typeof window.toast === 'function') window.toast(msg); };

  function currentRequestedPackId() {
    const pal = String(document.documentElement.dataset.palette || '');
    return pal.startsWith('ext:') ? pal.slice(4) : '';
  }

  function findPack(id) {
    return catalog.find(item => item && item.id === id) || null;
  }

  function readTrustedMap() {
    try {
      const parsed = JSON.parse(localStorage.getItem(TRUSTED_SCRIPTS_KEY) || '{}');
      if (Array.isArray(parsed)) {
        const m = {};
        for (const id of parsed) if (typeof id === 'string') m[id] = '*';
        return m;
      }
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch { return {}; }
  }

  function isScriptTrusted(pack) {
    if (!pack || !pack.hasScripts) return true;
    const map = readTrustedMap();
    if (pack.officialBundledVerified === true && !Object.hasOwn(map, pack.id)) return true;
    if (!Object.hasOwn(map, pack.id)) return false;
    const stored = map[pack.id];
    return stored === '*' || !pack.scriptsSha256 || stored === pack.scriptsSha256;
  }

  function trustThemeScript(pack) {
    const map = readTrustedMap();
    map[pack.id] = pack.scriptsSha256 || '*';
    try { localStorage.setItem(TRUSTED_SCRIPTS_KEY, JSON.stringify(map)); } catch {}
  }

  function getThemePref(themeId, key, fallback) {
    try {
      const raw = localStorage.getItem(`${PREF_PREFIX}${themeId}/${key}`);
      if (raw === null) return fallback;
      if (typeof fallback === 'boolean') return raw === 'true';
      if (typeof fallback === 'number') {
        const n = Number(raw);
        return Number.isFinite(n) ? n : fallback;
      }
      return raw;
    } catch { return fallback; }
  }

  function setThemePref(themeId, key, value) {
    try { localStorage.setItem(`${PREF_PREFIX}${themeId}/${key}`, String(value)); } catch {}
    const pack = findPack(themeId);
    if (pack && activePackId === themeId) applyStyleSettingsToRoot(pack);
    window.dispatchEvent(new CustomEvent('donote-theme-pack-pref', { detail: { themeId, key, value } }));
  }

  /* ── Phase 2B: Style Settings 富参数映射到 :root (--tp-opt-* & data-tp-opt-*) ── */
  function clearStyleSettingsFromRoot() {
    const root = document.documentElement;
    for (const prop of appliedOptionVars) root.style.removeProperty(prop);
    for (const attr of appliedOptionAttrs) root.removeAttribute(attr);
    appliedOptionVars = [];
    appliedOptionAttrs = [];
  }

  function applyStyleSettingsToRoot(pack) {
    clearStyleSettingsFromRoot();
    const options = Array.isArray(pack?.options) ? pack.options : [];
    if (!options.length) return;
    const root = document.documentElement;
    for (const opt of options) {
      if (!opt || !opt.key) continue;
      const kebab = toKebab(opt.key);
      const cssVar = `--tp-opt-${kebab}`;
      const dataAttr = `data-tp-opt-${kebab}`;
      if (opt.type === 'toggle') {
        const v = Boolean(getThemePref(pack.id, opt.key, opt.default !== false));
        root.setAttribute(dataAttr, String(v));
        appliedOptionAttrs.push(dataAttr);
      } else if (opt.type === 'select') {
        const v = String(getThemePref(pack.id, opt.key, opt.default ?? opt.choices?.[0]?.value ?? ''));
        root.setAttribute(dataAttr, v);
        root.style.setProperty(cssVar, v);
        appliedOptionAttrs.push(dataAttr);
        appliedOptionVars.push(cssVar);
      } else if (opt.type === 'range') {
        const min = Number.isFinite(Number(opt.min)) ? Number(opt.min) : 0;
        const max = Number.isFinite(Number(opt.max)) ? Number(opt.max) : 100;
        const raw = Number(getThemePref(pack.id, opt.key, Number(opt.default ?? min)));
        const clamped = Math.max(min, Math.min(max, Number.isFinite(raw) ? raw : min));
        const unit = typeof opt.unit === 'string' ? opt.unit : '';
        root.style.setProperty(cssVar, `${clamped}${unit}`);
        appliedOptionVars.push(cssVar);
      } else if (opt.type === 'color') {
        const fallback = /^#[0-9a-f]{6}$/i.test(opt.default || '') ? opt.default : '#c55342';
        const val = String(getThemePref(pack.id, opt.key, fallback));
        const safeHex = /^#[0-9a-f]{6}$/i.test(val) ? val : fallback;
        root.style.setProperty(cssVar, safeHex);
        appliedOptionVars.push(cssVar);
      }
    }
  }

  function resetThemeOptions(pack) {
    if (!pack || !Array.isArray(pack.options)) return;
    for (const opt of pack.options) {
      if (!opt?.key) continue;
      try { localStorage.removeItem(`${PREF_PREFIX}${pack.id}/${opt.key}`); } catch {}
    }
    applyStyleSettingsToRoot(pack);
    renderSettingsThemePacks();
    window.dispatchEvent(new CustomEvent('donote-theme-pack-pref', { detail: { themeId: pack.id, key: '*', value: null } }));
    showToast(`已恢复「${pack.name}」默认参数`);
  }

  function playBlip(kind) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') void audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = kind === 'chime' ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(kind === 'chime' ? 660 : 420, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'chime' ? 880 : 320, now + 0.045);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(kind === 'chime' ? 0.028 : 0.018, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
    } catch {}
  }

  function computeScholarStats() {
    if (window.DoNoteScholar?.getStats) return window.DoNoteScholar.getStats();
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
    return { level, exp, pct, records: allRecs.length, resources, notes, solved, activeDays, unlockedAch };
  }

  function swapIconLossless(container, svgMarkup) {
    if (!container || !svgMarkup) return;
    const origSvg = container.querySelector(':scope > svg:not(.dn-tp-svg), :scope > .settings-nav-item > svg:not(.dn-tp-svg)');
    if (!origSvg || !origSvg.parentElement) return;
    const parent = origSvg.parentElement;
    let slot = parent.querySelector(':scope > .dn-tp-icon-slot');
    if (!slot) {
      slot = document.createElement('span');
      slot.className = 'dn-tp-icon-slot';
      slot.setAttribute('aria-hidden', 'true');
      parent.insertBefore(slot, origSvg);
    }
    const sig = svgMarkup.slice(0, 56);
    if (slot.dataset.tpSig !== sig) { slot.innerHTML = svgMarkup; slot.dataset.tpSig = sig; }
    origSvg.classList.add('dn-tp-orig-hidden');
  }

  function restoreSwappedIcons() {
    document.querySelectorAll('.dn-tp-icon-slot').forEach(el => el.remove());
    document.querySelectorAll('.dn-tp-orig-hidden').forEach(el => el.classList.remove('dn-tp-orig-hidden'));
  }

  function unmountActiveScript() {
    if (activePackId && registeredScripts.has(activePackId)) {
      try { registeredScripts.get(activePackId)?.unmount?.(); } catch {}
    }
    while (activeCleanups.length) { try { activeCleanups.pop()(); } catch {} }
    window.DoNoteScholar?.clearProfileCardSkin?.(activePackId);
    restoreSwappedIcons();
    document.querySelectorAll('script[data-donote-theme-script]').forEach(el => el.remove());
  }

  function unloadAllThemePacks() {
    unmountActiveScript();
    clearStyleSettingsFromRoot();
    if (activeSplashId) {
      window.DoNoteStartupSplash?.unregisterExternalStyle?.(activeSplashId);
      activeSplashId = '';
    }
    document.querySelectorAll('link[data-donote-theme-pack]').forEach(el => el.remove());
    activePackId = '';
    activePackRev = 0;
    window.DoNoteDesktopChrome?.sync?.();
  }

  function buildSdkContext(pack, rev) {
    const base = `${hostOrigin}/${encodeURIComponent(pack.id)}`;
    return {
      id: pack.id, revision: rev, origin: base, manifest: pack,
      assetUrl: rel => `${base}/${String(rel || '').replace(/^\/+/, '')}?v=${rev}`,
      onCleanup: fn => { if (typeof fn === 'function') activeCleanups.push(fn); },
      getPref: (key, fallback) => getThemePref(pack.id, key, fallback),
      setPref: (key, val) => setThemePref(pack.id, key, val),
      swapIcon: swapIconLossless, restoreIcons: restoreSwappedIcons,
      playBlip, getScholarStats: computeScholarStats, toast: showToast,
      setProfileCardSkin: spec => window.DoNoteScholar?.setProfileCardSkin?.(spec ? { ...spec, themeId: pack.id } : null),
      refreshProfileCard: () => window.DoNoteScholar?.syncProfileDock?.()
    };
  }

  function loadStylesDoubleBuffered(pack, rev) {
    const oldLinks = [...document.querySelectorAll('link[data-donote-theme-pack]')];
    const styles = Array.isArray(pack.styles) ? pack.styles : [];
    if (!styles.length) { oldLinks.forEach(l => l.remove()); return Promise.resolve(); }
    const base = `${hostOrigin}/${encodeURIComponent(pack.id)}`;
    return Promise.all(styles.map(rel => new Promise(resolve => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `${base}/${rel.replace(/^\/+/, '')}?v=${rev}`;
      link.dataset.donoteThemePack = pack.id;
      link.dataset.donoteThemeRev = String(rev);
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(); } };
      link.onload = done;
      link.onerror = () => {
        if (!runtimeErrors.has(pack.id)) runtimeErrors.set(pack.id, `样式加载失败：${rel}`);
        done();
      };
      setTimeout(done, 1200);
      document.head.append(link);
    }))).then(() => oldLinks.forEach(l => l.remove()));
  }

  async function loadPackScripts(pack, rev, token) {
    const scripts = Array.isArray(pack.scripts) ? pack.scripts : [];
    if (!scripts.length || !isScriptTrusted(pack)) return;
    const base = `${hostOrigin}/${encodeURIComponent(pack.id)}`;
    registeredScripts.delete(pack.id);
    for (const rel of scripts) {
      if (token !== mountToken) return;
      await new Promise(resolve => {
        const sc = document.createElement('script');
        sc.src = `${base}/${rel.replace(/^\/+/, '')}?v=${rev}`;
        sc.dataset.donoteThemeScript = pack.id;
        sc.onload = resolve;
        sc.onerror = () => { runtimeErrors.set(pack.id, `脚本加载失败：${rel}`); resolve(); };
        document.body.append(sc);
      });
      if (token !== mountToken) return;
    }
    if (token === mountToken && activePackId === pack.id && activePackRev === rev) {
      const hooks = registeredScripts.get(pack.id);
      if (hooks && typeof hooks.mount === 'function') {
        try { hooks.mount(buildSdkContext(pack, rev)); }
        catch (err) { runtimeErrors.set(pack.id, `脚本运行异常：${err?.message || err}`); }
      }
    }
  }

  async function mountThemePack(pack, rev, forceReload) {
    if (!pack || !pack.valid) return;
    if (!forceReload && activePackId === pack.id && activePackRev === rev) return;
    const token = ++mountToken;
    unmountActiveScript();
    if (activeSplashId && activeSplashId !== pack.id) {
      window.DoNoteStartupSplash?.unregisterExternalStyle?.(activeSplashId);
      activeSplashId = '';
    }
    activePackId = pack.id;
    activePackRev = rev;
    runtimeErrors.delete(pack.id);
    applyStyleSettingsToRoot(pack);
    await loadStylesDoubleBuffered(pack, rev);
    if (token !== mountToken || activePackId !== pack.id || activePackRev !== rev) return;
    if (pack.splash && window.DoNoteStartupSplash?.registerExternalStyle) {
      window.DoNoteStartupSplash.unregisterExternalStyle(pack.id);
      window.DoNoteStartupSplash.registerExternalStyle(pack.id, pack.splash);
      activeSplashId = pack.id;
    }
    await loadPackScripts(pack, rev, token);
    if (token !== mountToken) return;
    window.DoNoteDesktopChrome?.sync?.();
    renderSettingsThemePacks();
  }

  async function activateThemePack(id, opts = {}) {
    const pack = findPack(id);
    if (!pack || !pack.valid) { showToast('皮肤包校验未通过，无法启用。'); return false; }
    if (pack.hasScripts && !isScriptTrusted(pack)) {
      const ok = typeof window.donoteConfirm === 'function'
        ? await window.donoteConfirm({
            title: '启用包含脚本的外置皮肤',
            message: `皮肤包「${pack.name}」包含自定义脚本（${(pack.scripts || []).join(', ')}）。\n如为更新导入，其脚本内容已变更；请仅在你信任该来源时启用。`,
            confirmText: '信任并启用', cancelText: '取消'
          })
        : true;
      if (!ok) return false;
      trustThemeScript(pack);
    }
    window.DoNoteAppearance?.applyPalette('ext:' + pack.id, true);
    await mountThemePack(pack, catalogRevision || 1, true);
    if (!opts.silent) showToast(`已启用外置皮肤：${pack.name}`);
    return true;
  }

  function syncWithPalette(forceReload = false) {
    const reqId = currentRequestedPackId();
    if (!reqId) { if (activePackId) unloadAllThemePacks(); renderSettingsThemePacks(); return; }
    const pack = findPack(reqId);
    if (!pack) {
      if (catalogLoaded) {
        unloadAllThemePacks();
        window.DoNoteAppearance?.applyPalette('default', true);
        showToast('原外置皮肤包已移除，已自动切回默认色彩方案。');
      }
      renderSettingsThemePacks();
      return;
    }
    if (!pack.valid) {
      unloadAllThemePacks();
      window.DoNoteAppearance?.applyPalette('default', true);
      showToast(`皮肤包「${pack.name}」校验报错，已安全回退默认主题。`);
      renderSettingsThemePacks();
      return;
    }
    void mountThemePack(pack, catalogRevision || 1, forceReload);
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => { const s = String(reader.result || ''); const i = s.indexOf(','); resolve(i >= 0 ? s.slice(i + 1) : s); };
      reader.onerror = () => reject(reader.error || new Error('read failed'));
      reader.readAsDataURL(file);
    });
  }

  async function collectDroppedFolderFiles(entries) {
    const collected = [];
    async function walk(entry, prefix) {
      if (collected.length >= 240) return;
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej)).catch(() => null);
        if (file) collected.push({ path: prefix + entry.name, file });
      } else if (entry.isDirectory && !/^(\.git|node_modules|__pycache__)$/i.test(entry.name || '')) {
        const reader = entry.createReader();
        let batch = [];
        do {
          batch = await new Promise(res => reader.readEntries(res, () => res([])));
          for (const child of batch) await walk(child, prefix + entry.name + '/');
        } while (batch.length > 0 && collected.length < 240);
      }
    }
    for (const entry of entries || []) await walk(entry, '');
    return collected;
  }

  async function hasThemeManifestCandidate(entries) {
    if ((entries || []).some(e => e?.isFile && /^theme\.json$/i.test(e.name || ''))) return true;
    const dirs = (entries || []).filter(e => e?.isDirectory && !/^(\.git|node_modules|__pycache__)$/i.test(e.name || ''));
    if (dirs.length !== 1) return false;
    const reader = dirs[0].createReader();
    let batch = [];
    do {
      batch = await new Promise(res => reader.readEntries(res, () => res([])));
      if (batch.some(child => child?.isFile && /^theme\.json$/i.test(child.name || ''))) return true;
    } while (batch.length > 0);
    return false;
  }

  async function tryHandleDrop(source, allowGenericZip = false) {
    if (!host || !source) return false;
    // Synchronously capture files & FileSystemEntry handles before any await (WebView2 clears DataTransfer after sync turn)
    const rawFiles = Array.isArray(source.files) ? source.files : Array.from(source.files || []);
    const entries = Array.isArray(source.entries)
      ? source.entries
      : Array.from(source.items || []).map(it => typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null).filter(Boolean);
    if (rawFiles.length === 1 && (/\.dntheme$/i.test(rawFiles[0].name) || (allowGenericZip && /\.zip$/i.test(rawFiles[0].name)))) {
      try {
        const zipBase64 = await fileToBase64(rawFiles[0]);
        host.postMessage({ type: 'themes:import-files', id: 'drop-' + Date.now(), zipBase64 });
        showToast('正在校验并安装皮肤包…');
        return true;
      } catch { return false; }
    }
    const hasDir = entries.some(e => e.isDirectory);
    if (!hasDir && !allowGenericZip) return false;
    if (!allowGenericZip && !(await hasThemeManifestCandidate(entries))) return false;
    const files = await collectDroppedFolderFiles(entries);
    if (!files.some(f => /(^|\/)theme\.json$/i.test(f.path) && f.path.split('/').length <= 2)) {
      if (allowGenericZip) showToast('未在拖入内容中检测到 theme.json 清单文件。');
      return false;
    }
    const payloadFiles = [];
    for (const item of files) {
      if (item.file.size > 4 * 1024 * 1024) continue;
      const base64 = await fileToBase64(item.file).catch(() => '');
      if (base64) payloadFiles.push({ path: item.path, base64 });
    }
    host.postMessage({ type: 'themes:import-files', id: 'drop-' + Date.now(), files: payloadFiles });
    showToast('检测到 DoNote 皮肤包，正在校验并热安装…');
    return true;
  }

  function renderOptionRow(packId, opt) {
    const k = escHtml(opt.key), tid = escHtml(packId), lbl = escHtml(opt.label || opt.key), desc = escHtml(opt.desc || '');
    if (opt.type === 'select') {
      const choices = Array.isArray(opt.choices) ? opt.choices : [];
      const cur = String(getThemePref(packId, opt.key, opt.default ?? choices[0]?.value ?? ''));
      const optsHtml = choices.map(c => `<option value="${escHtml(c.value)}"${String(c.value) === cur ? ' selected' : ''}>${escHtml(c.label || c.value)}</option>`).join('');
      return `<div class="settings-row"><span class="settings-row-text"><strong>${lbl}</strong><small>${desc}</small></span><select class="settings-pill-select" data-tp-opt-select="${k}" data-tp-opt-theme="${tid}" aria-label="${lbl}">${optsHtml}</select></div>`;
    }
    if (opt.type === 'range') {
      const min = Number(opt.min ?? 0), max = Number(opt.max ?? 100), step = Number(opt.step ?? 1), unit = escHtml(opt.unit || '');
      const cur = Number(getThemePref(packId, opt.key, Number(opt.default ?? min)));
      return `<div class="settings-row"><span class="settings-row-text"><strong>${lbl}</strong><small>${desc}</small></span><span class="tp-opt-range-wrap"><input type="range" min="${min}" max="${max}" step="${step}" value="${cur}" data-tp-opt-range="${k}" data-tp-opt-unit="${unit}" data-tp-opt-theme="${tid}" aria-label="${lbl}"><span class="tp-opt-range-val">${cur}${unit}</span></span></div>`;
    }
    if (opt.type === 'color') {
      const cur = String(getThemePref(packId, opt.key, opt.default || '#c55342'));
      return `<div class="settings-row"><span class="settings-row-text"><strong>${lbl}</strong><small>${desc}</small></span><span class="tp-opt-color-wrap"><input type="color" value="${escHtml(cur)}" data-tp-opt-color="${k}" data-tp-opt-theme="${tid}" aria-label="${lbl}"><span class="tp-opt-color-hex">${escHtml(cur)}</span></span></div>`;
    }
    const val = Boolean(getThemePref(packId, opt.key, opt.default !== false));
    return `<button type="button" class="settings-row settings-switch-row" role="switch" aria-checked="${String(val)}" data-tp-opt-theme="${tid}" data-tp-opt-key="${k}"><span class="settings-row-text"><strong>${lbl}</strong><small>${desc}</small></span><span class="desktop-switch" aria-hidden="true"></span></button>`;
  }

  function renderRegistryList() {
    const listEl = document.getElementById('desktopThemeRegistryList');
    if (!listEl) return;
    if (!registryItems.length) {
      listEl.innerHTML = '<div class="theme-pack-empty">填写 HTTPS 静态皮肤索引地址（如 <code>https://donote.top/themes-index.json</code>）并点击「读取索引」，即可校验 SHA-256 一键安装社区皮肤。</div>';
      return;
    }
    listEl.innerHTML = registryItems.map(item => {
      const installed = !!findPack(item.id);
      return (
        `<div class="theme-pack-registry-item">` +
          `<div class="theme-pack-registry-meta"><strong>${escHtml(item.name || item.id)} <small>v${escHtml(item.version || '1.0.0')}</small></strong><small>${escHtml(item.description || '')}${item.hasScripts ? ' · 含脚本' : ' · 纯样式'}</small></div>` +
          `<button type="button" class="settings-pill-action ${installed ? '' : 'primary'}" data-tp-reg-install="${escHtml(item.id)}">${installed ? '更新覆盖' : '校验并安装'}</button>` +
        `</div>`
      );
    }).join('');
  }

  function renderSettingsThemePacks() {
    const grid = document.getElementById('desktopThemePacksGrid');
    const optsWrap = document.getElementById('desktopThemePackOptions');
    if (!grid) return;
    const activeId = currentRequestedPackId();
    document.querySelectorAll('[data-seg-for="desktopPalette"] [data-seg-value]').forEach(btn => {
      if (activeId) { btn.setAttribute('aria-pressed', 'false'); btn.classList.remove('is-active'); }
    });

    if (!catalog.length) {
      grid.innerHTML = '<div class="theme-pack-empty">尚未安装外置皮肤包。将包含 <code>theme.json</code> 的皮肤文件夹或 <code>.zip</code> 直接拖入上方即可热更新使用。</div>';
    } else {
      grid.innerHTML = catalog.map(pack => {
        const isOn = pack.valid && activeId === pack.id;
        const primary = pack.swatch?.primary || '#c55342', accent = pack.swatch?.accent || '#d4a64a';
        const shapeCls = pack.swatch?.shape === 'pixel' ? 'is-pixel' : '';
        const errList = (!pack.valid && Array.isArray(pack.errors) ? pack.errors : []).concat(runtimeErrors.has(pack.id) ? [runtimeErrors.get(pack.id)] : []);
        const errHtml = errList.length ? `<p class="theme-pack-errors">${escHtml(errList.join('；'))}</p>` : '';
        const previewHtml = pack.preview ? `<img class="theme-pack-preview" src="${escHtml(`${hostOrigin}/${encodeURIComponent(pack.id)}/${String(pack.preview).replace(/^\/+/, '')}?v=${catalogRevision || 1}`)}" alt="${escHtml(pack.name || pack.id)} 预览" loading="lazy">` : '';
        return (
          `<article class="theme-pack-card ${isOn ? 'is-active' : ''} ${pack.valid ? '' : 'is-invalid'}" data-theme-card="${escHtml(pack.id)}">` +
            previewHtml +
            `<div class="theme-pack-top"><div class="theme-pack-title"><span class="theme-pack-swatch ${shapeCls}" style="background:${escHtml(primary)};--tp-accent:${escHtml(accent)}" aria-hidden="true"></span><div class="theme-pack-meta"><strong>${escHtml(pack.name || pack.id)}</strong><small>v${escHtml(pack.version || '1.0.0')}${pack.author ? ' · ' + escHtml(pack.author) : ''}</small></div></div>` +
            `<div class="theme-pack-badges">${isOn ? '<span class="theme-pack-badge is-active">使用中</span>' : ''}${pack.hasScripts ? '<span class="theme-pack-badge is-script">含脚本</span>' : '<span class="theme-pack-badge">纯样式</span>'}${!pack.valid ? '<span class="theme-pack-badge is-error">校验失败</span>' : ''}</div></div>` +
            (pack.description ? `<p class="theme-pack-desc">${escHtml(pack.description)}</p>` : '') + errHtml +
            `<div class="theme-pack-foot"><div class="theme-pack-foot-left">${pack.valid ? `<button type="button" class="${isOn ? 'secondary' : 'primary'} settings-pill-action" data-tp-action="${isOn ? 'disable' : 'enable'}" data-tp-id="${escHtml(pack.id)}">${isOn ? '切回默认' : '启用皮肤'}</button>` : ''}${isOn ? `<button type="button" class="settings-pill-action" data-tp-action="reload" data-tp-id="${escHtml(pack.id)}">重载</button>` : ''}</div>` +
            `<div class="theme-pack-foot-right"><button type="button" class="settings-pill-action" data-tp-action="open" data-tp-id="${escHtml(pack.id)}">打开目录</button>${pack.valid ? `<button type="button" class="settings-pill-action" data-tp-action="export" data-tp-id="${escHtml(pack.id)}">导出</button>` : ''}<button type="button" class="settings-pill-action" data-tp-action="delete" data-tp-id="${escHtml(pack.id)}">删除</button></div></div>` +
          `</article>`
        );
      }).join('');
    }

    if (optsWrap) {
      const activePack = activeId ? findPack(activeId) : null;
      const options = Array.isArray(activePack?.options) ? activePack.options : [];
      if (!activePack || !activePack.valid || !options.length) {
        optsWrap.hidden = true; optsWrap.innerHTML = '';
      } else {
        optsWrap.hidden = false;
        optsWrap.innerHTML =
          `<div class="theme-pack-options-head"><strong>${escHtml(activePack.name)} · 皮肤参数微调</strong><button type="button" class="settings-pill-action" data-tp-reset-opts="${escHtml(activePack.id)}">恢复默认参数</button></div>` +
          options.map(opt => renderOptionRow(activePack.id, opt)).join('');
      }
    }
    renderRegistryList();
  }

  function bindSettingsUi() {
    const block = document.getElementById('desktopThemePacksBlock');
    if (!block || block.dataset.boundTp) return;
    block.dataset.boundTp = '1';

    document.getElementById('desktopThemeImportFolder')?.addEventListener('click', e => { e.stopPropagation(); host?.postMessage({ type: 'themes:import-folder', id: 'imp-' + Date.now() }); });
    document.getElementById('desktopThemeImportZip')?.addEventListener('click', e => { e.stopPropagation(); host?.postMessage({ type: 'themes:import-zip', id: 'zip-' + Date.now() }); });
    document.getElementById('desktopThemeOpenDir')?.addEventListener('click', e => { e.stopPropagation(); host?.postMessage({ type: 'themes:open-dir', themeId: '' }); });
    document.getElementById('desktopThemeRefresh')?.addEventListener('click', e => { e.stopPropagation(); host?.postMessage({ type: 'themes:list' }); showToast('已重新扫描外置皮肤目录'); });
    document.getElementById('desktopThemeCloudSync')?.addEventListener('click', e => { e.stopPropagation(); host?.postMessage({ type: 'themes:sync-now', id: 'sync-' + Date.now() }); showToast('正在通过私有云同步外置皮肤包…'); });

    const regCard = document.getElementById('desktopThemeRegistryCard');
    const regInput = document.getElementById('desktopThemeRegistryUrl');
    if (regInput) {
      try { regInput.value = localStorage.getItem(REGISTRY_URL_KEY) || DEFAULT_REGISTRY_URL; } catch { regInput.value = DEFAULT_REGISTRY_URL; }
    }
    document.getElementById('desktopThemeRegistryToggle')?.addEventListener('click', e => {
      e.stopPropagation();
      if (regCard) regCard.hidden = !regCard.hidden;
    });
    document.getElementById('desktopThemeRegistryFetch')?.addEventListener('click', e => {
      e.stopPropagation();
      const url = (regInput?.value || '').trim();
      if (!url) return;
      try { localStorage.setItem(REGISTRY_URL_KEY, url); } catch {}
      host?.postMessage({ type: 'themes:fetch-index', id: 'idx-' + Date.now(), url });
      showToast('正在读取皮肤索引…');
    });

    const dz = document.getElementById('desktopThemeDropzone');
    if (dz) {
      dz.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); dz.classList.add('is-dragover'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
      dz.addEventListener('drop', async e => { e.preventDefault(); e.stopPropagation(); dz.classList.remove('is-dragover'); await tryHandleDrop(e.dataTransfer, true); });
    }

    block.addEventListener('input', e => {
      const rng = e.target.closest('[data-tp-opt-range]');
      if (rng) {
        const val = Number(rng.value);
        const unit = rng.dataset.tpOptUnit || '';
        const readout = rng.parentElement?.querySelector('.tp-opt-range-val');
        if (readout) readout.textContent = `${val}${unit}`;
        setThemePref(rng.dataset.tpOptTheme, rng.dataset.tpOptRange, val);
        return;
      }
      const clr = e.target.closest('[data-tp-opt-color]');
      if (clr) {
        const hexEl = clr.parentElement?.querySelector('.tp-opt-color-hex');
        if (hexEl) hexEl.textContent = clr.value;
        setThemePref(clr.dataset.tpOptTheme, clr.dataset.tpOptColor, clr.value);
      }
    });
    block.addEventListener('change', e => {
      const sel = e.target.closest('[data-tp-opt-select]');
      if (sel) setThemePref(sel.dataset.tpOptTheme, sel.dataset.tpOptSelect, sel.value);
    });

    block.addEventListener('click', async e => {
      const resetBtn = e.target.closest('[data-tp-reset-opts]');
      if (resetBtn) { e.stopPropagation(); resetThemeOptions(findPack(resetBtn.dataset.tpResetOpts)); return; }
      const regBtn = e.target.closest('[data-tp-reg-install]');
      if (regBtn) {
        e.stopPropagation();
        const item = registryItems.find(x => x.id === regBtn.dataset.tpRegInstall);
        if (item && host) {
          host.postMessage({ type: 'themes:install-remote', id: 'rem-' + Date.now(), url: item.downloadUrl, sha256: item.sha256, themeId: item.id });
          showToast(`正在下载并校验 SHA-256：${item.name || item.id}…`);
        }
        return;
      }
      const optBtn = e.target.closest('[data-tp-opt-key]');
      if (optBtn) {
        e.stopPropagation();
        const next = optBtn.getAttribute('aria-checked') !== 'true';
        setThemePref(optBtn.dataset.tpOptTheme, optBtn.dataset.tpOptKey, next);
        optBtn.setAttribute('aria-checked', String(next));
        return;
      }
      const btn = e.target.closest('[data-tp-action]');
      if (!btn) return;
      e.stopPropagation();
      const action = btn.dataset.tpAction, tid = btn.dataset.tpId;
      if (action === 'enable') await activateThemePack(tid);
      else if (action === 'disable') { window.DoNoteAppearance?.applyPalette('default', true); showToast('已切回内置默认色彩方案'); }
      else if (action === 'reload') {
        const pack = findPack(tid);
        if (pack) {
          if (pack.hasScripts && Object.hasOwn(readTrustedMap(), pack.id)) trustThemeScript(pack);
          catalogRevision++;
          await mountThemePack(pack, catalogRevision, true);
          showToast(`已重载皮肤：${pack.name}`);
        }
      } else if (action === 'open') host?.postMessage({ type: 'themes:open-dir', themeId: tid });
      else if (action === 'export') host?.postMessage({ type: 'themes:export-zip', id: 'exp-' + Date.now(), themeId: tid });
      else if (action === 'delete') {
        const pack = findPack(tid);
        const ok = typeof window.donoteConfirm === 'function'
          ? await window.donoteConfirm({ title: '移除外置皮肤包', message: `确定从 Data\\themes 中移除「${pack?.name || tid}」吗？`, confirmText: '确认移除', cancelText: '取消', danger: true })
          : true;
        if (ok) host?.postMessage({ type: 'themes:delete', id: 'del-' + Date.now(), themeId: tid });
      }
    });
  }

  if (host) {
    host.addEventListener('message', event => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'themes:catalog') {
        const prevRev = catalogRevision;
        catalog = Array.isArray(msg.themes) ? msg.themes : [];
        catalogLoaded = true;
        if (typeof msg.hostOrigin === 'string' && msg.hostOrigin) hostOrigin = msg.hostOrigin;
        catalogRevision = Number(msg.revision) || (catalogRevision + 1);
        const isHot = msg.reason === 'hot-reload' && prevRev > 0;
        if (isHot && activePackId) {
          const hotPack = findPack(activePackId);
          if (hotPack?.hasScripts && Object.hasOwn(readTrustedMap(), activePackId)) trustThemeScript(hotPack);
        }
        renderSettingsThemePacks();
        syncWithPalette(isHot);
        if (isHot && activePackId) showToast(`皮肤「${findPack(activePackId)?.name || activePackId}」已热更新`);
      } else if (msg.type === 'themes:import-result') {
        if (!msg.cancelled && msg.ok && msg.themeId) setTimeout(() => { void activateThemePack(msg.themeId); }, 120);
        else if (!msg.cancelled && msg.error) showToast(msg.error);
      } else if (msg.type === 'themes:export-result') {
        if (!msg.cancelled) showToast(msg.ok ? '皮肤包已导出：' + (msg.path || '') : (msg.error || '导出失败'));
      } else if (msg.type === 'themes:delete-result') {
        showToast(msg.ok ? '已移除外置皮肤包' : (msg.error || '删除失败'));
      } else if (msg.type === 'themes:sync-result') {
        showToast(msg.ok ? `私有云皮肤同步完成：上传 ${msg.uploaded || 0} 套，拉取 ${msg.downloaded || 0} 套` : (msg.error || '皮肤同步失败'));
      } else if (msg.type === 'themes:index-result') {
        if (msg.ok && Array.isArray(msg.themes)) {
          registryItems = msg.themes;
          renderRegistryList();
          showToast(`已读取皮肤索引：共 ${registryItems.length} 套可选`);
        } else showToast(msg.error || '读取皮肤索引失败');
      }
    });
  }

  window.addEventListener('donote-palette-change', () => syncWithPalette(false));
  window.addEventListener('keydown', event => {
    if (event.ctrlKey && event.shiftKey && event.altKey && (event.key === '0' || event.code === 'Digit0')) {
      if (currentRequestedPackId()) {
        event.preventDefault();
        window.DoNoteAppearance?.applyPalette('default', true);
        showToast('安全模式：已一键切回内置默认主题');
      }
    }
  });

  function init() {
    bindSettingsUi();
    renderSettingsThemePacks();
    if (host) host.postMessage({ type: 'themes:list' });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  window.DoNoteThemeSDK = { version: 1, register(themeId, hooks) { if (themeId && hooks) registeredScripts.set(String(themeId), hooks); } };
  window.DoNoteThemePacks = {
    list: () => catalog.slice(),
    getActiveId: () => activePackId,
    getActiveChromeColors: mode => (activePackId ? findPack(activePackId)?.chrome?.[mode === 'dark' ? 'dark' : 'light'] || null : null),
    activate: activateThemePack,
    tryHandleDrop,
    loadVirtualCatalog(mockCatalog, originOverride) {
      catalog = Array.isArray(mockCatalog) ? mockCatalog : [];
      catalogLoaded = true;
      if (originOverride) hostOrigin = originOverride;
      catalogRevision++;
      renderSettingsThemePacks();
      syncWithPalette(true);
    },
    loadVirtualRegistry(items) {
      registryItems = Array.isArray(items) ? items : [];
      renderRegistryList();
    }
  };
})();
