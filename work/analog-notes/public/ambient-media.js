/**
 * [INPUT]: 读取 media/manifest.json 静态清单、系统 prefers-reduced-motion 偏好与本地动态封面开关。
 * [OUTPUT]: 挂载 window.DoNoteAmbientMedia，为成就殿宇卡牌与空状态引导提供零 404 渐进增强微动效视频播放与自动省电暂停。
 * [POS]: 衔接 Flow 导出的轻量循环微动效素材与前端成就卡/空状态层；未放置素材或开启减弱动效时静默回退为静态图。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const PREF_KEY = 'donote-ambient-media';
  const EMPTY_MANIFEST = { cards: {}, empty: {} };
  let manifestData = null;
  let manifestPromise = null;

  function prefersReducedMotion() {
    try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches; }
    catch { return false; }
  }

  function isEnabled() {
    if (prefersReducedMotion()) return false;
    try { return localStorage.getItem(PREF_KEY) !== 'off'; }
    catch { return true; }
  }

  function pauseAllAmbientVideos() {
    for (const v of document.querySelectorAll('video.ambient-card-video, video.ambient-empty-video')) {
      try { v.pause(); } catch {}
      v.closest('.has-ambient-playing')?.classList.remove('has-ambient-playing');
    }
  }

  function setEnabled(enabled) {
    try { localStorage.setItem(PREF_KEY, enabled ? 'on' : 'off'); } catch {}
    if (!enabled) pauseAllAmbientVideos();
    window.dispatchEvent(new CustomEvent('donote-ambient-media-change', { detail: { enabled: !!enabled } }));
  }

  async function loadManifest() {
    if (manifestData) return manifestData;
    if (!manifestPromise) {
      manifestPromise = fetch('./media/manifest.json', { cache: 'no-cache' })
        .then(res => (res.ok ? res.json() : EMPTY_MANIFEST))
        .then(json => ({
          cards: json && typeof json.cards === 'object' && !Array.isArray(json.cards) ? json.cards : {},
          empty: json && typeof json.empty === 'object' && !Array.isArray(json.empty) ? json.empty : {}
        }))
        .catch(() => EMPTY_MANIFEST)
        .then(data => { manifestData = data; return data; });
    }
    return manifestPromise;
  }

  function resolveMediaUrl(relPath) {
    const clean = String(relPath || '').trim().replace(/^\/+/, '');
    if (!clean || clean.includes('..')) return '';
    return './media/' + clean;
  }

  function getCardVideo(kind) {
    if (!isEnabled() || !manifestData) return '';
    return resolveMediaUrl(manifestData.cards?.[kind]);
  }

  function getEmptyVideo(slot) {
    if (!isEnabled() || !manifestData) return '';
    return resolveMediaUrl(manifestData.empty?.[slot]);
  }

  function createAmbientVideo(src, cls, poster = '', autoplay = false) {
    const v = document.createElement('video');
    v.className = cls;
    v.src = src;
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = autoplay ? 'auto' : 'metadata';
    v.setAttribute('aria-hidden', 'true');
    if (poster) v.poster = poster;
    if (autoplay) v.autoplay = true;
    v.addEventListener('error', () => {
      v.closest('.has-ambient-playing')?.classList.remove('has-ambient-playing');
      v.remove();
    }, { once: true });
    return v;
  }

  function withManifest(fn) {
    if (manifestData) { fn(manifestData); return; }
    void loadManifest().then(fn);
  }

  function attachCardTile(tileEl, kind, poster = '') {
    if (!tileEl || !kind) return;
    withManifest(() => {
      if (!tileEl.isConnected) return;
      const src = getCardVideo(kind);
      const wrap = tileEl.querySelector('.achievement-art-wrap');
      if (!src || !wrap || wrap.querySelector('video.ambient-card-video')) return;
      const video = createAmbientVideo(src, 'ambient-card-video', poster, false);
      wrap.append(video);
      const play = () => {
        if (!isEnabled()) return;
        video.play().then(() => wrap.classList.add('has-ambient-playing')).catch(() => {});
      };
      const stop = () => {
        try { video.pause(); } catch {}
        wrap.classList.remove('has-ambient-playing');
      };
      tileEl.addEventListener('pointerenter', play);
      tileEl.addEventListener('focus', play);
      tileEl.addEventListener('pointerleave', stop);
      tileEl.addEventListener('blur', stop);
    });
  }

  function attachPreviewCard(flipEl, kind, poster = '') {
    if (!flipEl) return;
    const front = flipEl.querySelector('.analog-flashcard-front');
    if (!front) return;
    for (const old of front.querySelectorAll('video.ambient-card-video')) {
      try { old.pause(); } catch {}
      old.remove();
    }
    front.classList.remove('has-ambient-playing');
    if (!kind) return;
    withManifest(() => {
      if (!front.isConnected) return;
      const src = getCardVideo(kind);
      if (!src) return;
      const video = createAmbientVideo(src, 'ambient-card-video is-preview', poster, true);
      front.append(video);
      const syncPlay = () => {
        const dialog = flipEl.closest('dialog');
        const showingFront = flipEl.getAttribute('aria-pressed') !== 'true';
        if (dialog?.open && showingFront && isEnabled()) {
          video.play().then(() => front.classList.add('has-ambient-playing')).catch(() => {});
        } else {
          try { video.pause(); } catch {}
          front.classList.remove('has-ambient-playing');
        }
      };
      syncPlay();
      if (!flipEl.dataset.ambientSyncBound) {
        flipEl.dataset.ambientSyncBound = '1';
        flipEl.addEventListener('click', () => setTimeout(() => {
          const v = flipEl.querySelector('video.ambient-card-video');
          if (!v) return;
          if (flipEl.getAttribute('aria-pressed') === 'true') {
            try { v.pause(); } catch {}
            front.classList.remove('has-ambient-playing');
          } else if (isEnabled()) {
            v.play().then(() => front.classList.add('has-ambient-playing')).catch(() => {});
          }
        }, 0));
        flipEl.closest('dialog')?.addEventListener('close', () => {
          const v = flipEl.querySelector('video.ambient-card-video');
          if (v) { try { v.pause(); } catch {} }
          front.classList.remove('has-ambient-playing');
        });
      }
    });
  }

  function mountEmptyBanner(hostEl, slot) {
    if (!hostEl || !slot) return;
    withManifest(() => {
      if (!hostEl.isConnected) return;
      const existing = hostEl.querySelector(':scope > .ambient-empty-stage');
      const src = getEmptyVideo(slot);
      if (!src) {
        if (existing) existing.remove();
        return;
      }
      if (existing && existing.dataset.ambientSrc === src) return;
      if (existing) existing.remove();
      const stage = document.createElement('div');
      stage.className = 'ambient-empty-stage';
      stage.dataset.ambientSlot = slot;
      stage.dataset.ambientSrc = src;
      const video = createAmbientVideo(src, 'ambient-empty-video', '', true);
      stage.append(video);
      hostEl.prepend(stage);
    });
  }

  window.DoNoteAmbientMedia = {
    ready: loadManifest,
    isEnabled,
    setEnabled,
    getCardVideo,
    getEmptyVideo,
    attachCardTile,
    attachPreviewCard,
    mountEmptyBanner,
    pauseAll: pauseAllAmbientVideos,
    setManifestForTest: data => { manifestData = data || EMPTY_MANIFEST; }
  };

  void loadManifest();
})();
