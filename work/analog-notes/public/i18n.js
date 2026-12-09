/**
 * [INPUT]: 依赖 window.DoNoteI18nDict 与本地 localStorage 语言偏好，读取 DOM 界面节点。
 * [OUTPUT]: 挂载 window.DoNoteI18n，提供中/英双语即时无刷新切换、可逆 DOM 翻译、Toast 翻译与桌面宿主顶栏语言同步。
 * [POS]: 国际化运行时引擎，严守 CSP 且跳过用户正文/代码/公式区，避免误改用户数据。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const STORAGE_KEY = 'donote-lang';
  const SUPPORTED = new Set(['zh-CN', 'en']);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'PRE', 'CODE', 'TEXTAREA', 'SVG', 'MATH']);
  const SKIP_SELECTOR = '.rich-content, .md-body, .md-edit-source, .katex, .card-title, .card-excerpt, .kt-node-title, .kt-doc-content, .agui-reasoning-body, .agui-tool-drawer, [contenteditable="true"], [data-no-i18n]';
  const ATTRS = ['placeholder', 'title', 'aria-label', 'label'];

  const textOriginals = new WeakMap();
  const attrOriginals = new WeakMap();
  let currentLang = readSavedLang();
  let observer = null;
  let applying = false;
  let pendingNodes = new Set();
  let rafId = 0;

  function readSavedLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && SUPPORTED.has(saved)) return saved;
    } catch {}
    return 'zh-CN';
  }

  function translateText(raw) {
    const dict = window.DoNoteI18nDict;
    if (!dict || currentLang !== 'en') return raw;
    const str = String(raw || '');
    const trimmed = str.trim();
    if (!trimmed) return str;
    const lead = str.slice(0, str.indexOf(trimmed));
    const tail = str.slice(str.indexOf(trimmed) + trimmed.length);
    if (Object.prototype.hasOwnProperty.call(dict.EXACT, trimmed)) {
      return lead + dict.EXACT[trimmed] + tail;
    }
    for (const [re, rep] of dict.PATTERNS) {
      if (re.test(trimmed)) {
        const out = typeof rep === 'function' ? trimmed.replace(re, rep) : trimmed.replace(re, rep);
        return lead + out + tail;
      }
    }
    return str;
  }

  function shouldSkipElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    try { return Boolean(el.closest(SKIP_SELECTOR)); } catch { return false; }
  }

  function processElementAttrs(el) {
    if (!el || el.nodeType !== 1 || SKIP_TAGS.has(el.tagName)) return;
    if (el.closest?.('[data-no-i18n]')) return;
    let map = attrOriginals.get(el);
    for (const attr of ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      const val = el.getAttribute(attr);
      if (currentLang === 'en') {
        if (!map) { map = {}; attrOriginals.set(el, map); }
        if (!(attr in map)) map[attr] = val;
        const translated = translateText(map[attr]);
        if (translated !== val) el.setAttribute(attr, translated);
      } else if (map && attr in map) {
        if (val !== map[attr]) el.setAttribute(attr, map[attr]);
      }
    }
  }

  function processTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    const parent = node.parentElement;
    if (!parent || shouldSkipElement(parent)) return;
    const cur = node.nodeValue || '';
    if (currentLang === 'en') {
      if (!textOriginals.has(node)) {
        if (!/[\u4e00-\u9fff]/.test(cur)) return;
        textOriginals.set(node, cur);
      }
      const orig = textOriginals.get(node);
      const translated = translateText(orig);
      if (translated !== cur) node.nodeValue = translated;
    } else if (textOriginals.has(node)) {
      const orig = textOriginals.get(node);
      if (cur !== orig) node.nodeValue = orig;
    }
  }

  function applyToTree(root) {
    if (!root) return;
    applying = true;
    try {
      if (root.nodeType === 3) {
        processTextNode(root);
        return;
      }
      if (root.nodeType === 1) processElementAttrs(root);
      const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let el = elWalker.nextNode();
      while (el) {
        processElementAttrs(el);
        el = elWalker.nextNode();
      }
      const txtWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let txt = txtWalker.nextNode();
      while (txt) {
        processTextNode(txt);
        txt = txtWalker.nextNode();
      }
    } finally {
      applying = false;
    }
  }

  function scheduleFlush() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      const batch = [...pendingNodes];
      pendingNodes.clear();
      for (const n of batch) {
        if (n.isConnected) applyToTree(n);
      }
    });
  }

  function ensureObserver() {
    if (observer || !document.body) return;
    observer = new MutationObserver(mutations => {
      if (applying || currentLang !== 'en') return;
      for (const m of mutations) {
        if (m.type === 'characterData' && m.target) {
          if (textOriginals.has(m.target) && m.target.nodeValue !== translateText(textOriginals.get(m.target))) {
            if (/[\u4e00-\u9fff]/.test(m.target.nodeValue || '')) textOriginals.set(m.target, m.target.nodeValue);
          }
          pendingNodes.add(m.target);
        } else if (m.type === 'childList') {
          for (const added of m.addedNodes) pendingNodes.add(added);
        } else if (m.type === 'attributes' && m.target) {
          pendingNodes.add(m.target);
        }
      }
      if (pendingNodes.size) scheduleFlush();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS
    });
  }

  function syncHostLanguage(lang) {
    try {
      if (location.origin === 'https://yams-one.example' && window.chrome?.webview) {
        window.chrome.webview.postMessage('ui-lang:' + lang);
      }
    } catch {}
  }

  function wrapToast() {
    if (typeof window.toast === 'function' && !window.toast.__i18nWrapped) {
      const origToast = window.toast;
      const wrapped = function (message, ...rest) {
        return origToast.call(this, currentLang === 'en' ? translateText(message) : message, ...rest);
      };
      wrapped.__i18nWrapped = true;
      window.toast = wrapped;
    }
  }

  // 导轨头像首字在构建时取自中文账户名，翻译后必须跟着换成译文首字，否则英文模式残留「默」。
  function syncRailInitial() {
    for (const avatar of document.querySelectorAll('#workspaceRail .rail-avatar')) {
      const name = avatar.querySelector('.rail-label');
      const initial = avatar.querySelector('.rail-initial');
      if (!name || !initial) continue;
      const first = Array.from(name.textContent.trim())[0];
      if (first) initial.textContent = first;
    }
  }

  function applyLanguage(lang, { persist = true } = {}) {
    const next = SUPPORTED.has(lang) ? lang : 'zh-CN';
    currentLang = next;
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, next); } catch {}
    }
    document.documentElement.lang = next;
    document.documentElement.dataset.lang = next;
    syncHostLanguage(next);
    wrapToast();
    if (document.body) {
      ensureObserver();
      applyToTree(document.body);
      syncRailInitial();
    }
    window.dispatchEvent(new CustomEvent('donote-lang-changed', { detail: { lang: next } }));
    return next;
  }

  const init = () => {
    wrapToast();
    document.documentElement.lang = currentLang;
    document.documentElement.dataset.lang = currentLang;
    syncHostLanguage(currentLang);
    if (currentLang === 'en') {
      ensureObserver();
      applyToTree(document.body);
      syncRailInitial();
      setTimeout(() => { applyToTree(document.body); syncRailInitial(); }, 350);
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  window.DoNoteI18n = {
    getLang: () => currentLang,
    setLang: lang => applyLanguage(lang, { persist: true }),
    isEn: () => currentLang === 'en',
    translateText,
    applyToTree
  };
})();
