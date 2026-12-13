/**
 * [INPUT]: 接收本地已解密的 PPT/PPTX Blob、附件元数据与容器 DOM，按需懒加载 ./vendor/ppt/ppt-preview-engine.mjs。
 * [OUTPUT]: 提供 mountZeroKnowledgePptxReader，支持浏览器零知识原生渲染幻灯片、胶片缩略图、键盘翻页、演讲者备注、全屏放映与内存释放。
 * [POS]: web/app 零知识演示文稿预览引擎，与 PC 桌面端 presentation-preview.js 同源引擎（@web-ppt/core）。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { escapeHtml } from './ui-views.js';

let pptEnginePromise = null;

async function loadPptEngine() {
  if (!pptEnginePromise) {
    const url = new URL('./vendor/ppt/ppt-preview-engine.mjs', document.baseURI).href;
    pptEnginePromise = import(url).catch((err) => {
      pptEnginePromise = null;
      throw err;
    });
  }
  return pptEnginePromise;
}

function ensureSvgDimensions(svg, width, height) {
  if (/\bwidth\s*=/.test(svg.slice(0, 220))) return svg;
  return svg.replace(/^<svg\b/, `<svg width="${Math.round(width || 960)}" height="${Math.round(height || 540)}"`);
}

async function embedSlideMedia(svg, mediaCache) {
  const tokenRe = /(<(?:video|audio)\b[^>]*?\bsrc\s*=\s*["']blob:[^\s"'()<>]+["'])|((?:\b(?:href|poster)\s*=\s*["']|\burl\(\s*["']?)(blob:[^\s"'()<>]+))/gi;
  const urls = [];
  const seen = new Set();
  for (const m of svg.matchAll(tokenRe)) {
    const u = m[3];
    if (u && !seen.has(u)) { seen.add(u); urls.push(u); }
  }
  if (!urls.length) return svg;
  await Promise.all(urls.map((u) => {
    if (!mediaCache.has(u)) {
      mediaCache.set(u, fetch(u).then(async (res) => {
        if (!res.ok) throw new Error('幻灯片内嵌媒体读取失败');
        const b = await res.blob();
        return await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result || ''));
          fr.onerror = () => reject(fr.error);
          fr.readAsDataURL(b);
        });
      }).catch(() => u));
    }
    return mediaCache.get(u);
  }));
  const resolved = new Map();
  for (const u of urls) resolved.set(u, await mediaCache.get(u));
  return svg.replace(tokenRe, (full, mediaSrc, refPrefixAndUrl, u) => {
    if (mediaSrc || !u) return full;
    return refPrefixAndUrl.slice(0, -u.length) + resolved.get(u);
  });
}

function sanitizeSlideSvg(svgEl) {
  for (const bad of [...svgEl.querySelectorAll('script, iframe, object, embed')]) bad.remove();
  for (const el of [svgEl, ...svgEl.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) { el.removeAttribute(attr.name); continue; }
      if ((name === 'href' || name === 'xlink:href' || name === 'src') && /^\s*(?:javascript|vbscript):/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return svgEl;
}

function mountSlideSvgInto(targetEl, svgMarkup, { onNavigateSlide, onZoomImage } = {}) {
  const xmlSafe = String(svgMarkup || '').replace(/<(video|audio)\b([^>]*)>/gi, (_, tag, attrs) =>
    `<${tag}${attrs.replace(/\s(controls|autoplay|loop|muted|playsinline)(?=[\s/]|$)/gi, ' $1=""')}>`
  );
  const doc = new DOMParser().parseFromString(xmlSafe, 'image/svg+xml');
  if (doc.querySelector('parsererror') || !doc.documentElement || doc.documentElement.localName !== 'svg') {
    const img = document.createElement('img');
    img.src = URL.createObjectURL(new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }));
    img.alt = '幻灯片';
    img.style.width = '100%';
    img.style.height = 'auto';
    img.style.display = 'block';
    targetEl.replaceChildren(img);
    return () => { try { URL.revokeObjectURL(img.src); } catch {} };
  }
  const svgEl = sanitizeSlideSvg(document.importNode(doc.documentElement, true));
  svgEl.classList.add('ppt-live-svg');
  svgEl.setAttribute('width', '100%');
  svgEl.setAttribute('height', '100%');
  svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  for (const v of svgEl.querySelectorAll('video')) {
    v.controls = true;
    v.playsInline = true;
    v.preload = 'metadata';
  }
  for (const a of svgEl.querySelectorAll('a')) {
    const href = a.getAttribute('href') || a.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
    if (!href) continue;
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (/^slide:/i.test(href)) {
        const m = href.match(/(\d+)/);
        if (m) onNavigateSlide?.(Number(m[1]) - 1);
      } else if (/^https?:\/\//i.test(href)) {
        window.open(href, '_blank', 'noopener,noreferrer');
      }
    });
  }
  if (onZoomImage) {
    svgEl.addEventListener('dblclick', (ev) => {
      const imgNode = ev.target?.closest?.('image');
      const href = imgNode?.getAttribute('href') || imgNode?.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
      if (/^data:image\//i.test(href)) {
        ev.preventDefault();
        onZoomImage(href);
      }
    });
  }
  targetEl.replaceChildren(svgEl);
  return null;
}

export async function mountZeroKnowledgePptxReader({
  container,
  blob,
  blobUrl,
  att,
  fromCache = false,
  onToggleFullscreen,
  onOpenImageLightbox,
  onClose
}) {
  const engine = await loadPptEngine();
  const presentation = await engine.parse(blob);
  const total = presentation?.slides?.length || 0;
  if (!total) {
    presentation?.dispose?.();
    throw new Error('该演示文稿中没有可解析的幻灯片页面。');
  }

  const ratio = (presentation.height && presentation.width)
    ? `${presentation.width} / ${presentation.height}`
    : '16 / 9';
  const mediaCache = new Map();
  const slideCache = new Map();
  const thumbUrls = new Map();
  let activeIndex = 0;
  let filmstripOpen = window.innerWidth >= 900;
  let activeCleanup = null;
  let fsCleanup = null;
  let destroyed = false;

  const isFullscreenOpen = () => {
    const modal = document.getElementById('viewerLightboxModal');
    return Boolean(modal && !modal.hidden && document.getElementById('pptFsSlideCanvas'));
  };

  const renderSlideSvg = async (idx) => {
    if (slideCache.has(idx)) return slideCache.get(idx);
    const task = (async () => {
      const slide = presentation.slides[idx];
      const raw = engine.renderSlideToSvg(presentation, slide, { textMode: 'html', media: 'player' });
      const embedded = await embedSlideMedia(raw, mediaCache);
      return ensureSvgDimensions(embedded, presentation.width, presentation.height);
    })();
    slideCache.set(idx, task);
    return task;
  };

  const renderThumbUrl = async (idx) => {
    if (thumbUrls.has(idx)) return thumbUrls.get(idx);
    const slide = presentation.slides[idx];
    const raw = engine.renderSlideToSvg(presentation, slide, { textMode: 'svg' });
    const embedded = await embedSlideMedia(raw, mediaCache);
    const sized = ensureSvgDimensions(embedded, presentation.width, presentation.height);
    const u = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml;charset=utf-8' }));
    thumbUrls.set(idx, u);
    return u;
  };

  container.innerHTML = `
    <div class="att-viewer att-viewer-flash" id="pptViewerBox">
      <div class="att-viewer-head" style="flex-wrap:wrap;gap:8px">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(att.name || 'presentation.pptx')}</strong>
          <span class="pill accent">${fromCache ? '本地缓存秒开' : 'PPTX 本地已解密'} · ${total} 页</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary" id="pptPrevBtn" style="padding:4px 9px;font-size:0.78rem">上一页</button>
          <span style="font-family:var(--font-mono);font-size:0.8rem">
            <input id="pptPageInput" type="number" min="1" max="${total}" value="1" style="width:50px;padding:3px 6px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);text-align:center" />
            / ${total}
          </span>
          <button type="button" class="btn btn-secondary" id="pptNextBtn" style="padding:4px 9px;font-size:0.78rem">下一页</button>
          <button type="button" class="btn btn-secondary" id="pptToggleThumbsBtn" style="padding:4px 9px;font-size:0.78rem">${filmstripOpen ? '隐藏缩略图' : '显示缩略图'}</button>
          <button type="button" class="btn btn-secondary" id="pptFocusBtn" style="padding:4px 9px;font-size:0.78rem">专注宽屏</button>
          <button type="button" class="btn btn-secondary" id="pptFullscreenBtn" style="padding:4px 9px;font-size:0.78rem">全屏放映</button>
          ${blobUrl ? `<a class="btn btn-primary" href="${blobUrl}" download="${escapeHtml(att.name || 'presentation.pptx')}" style="padding:4px 9px;font-size:0.78rem">下载原文件</a>` : ''}
          <button type="button" class="btn btn-ghost" id="pptCloseBtn" style="padding:4px 8px;font-size:0.78rem">收起</button>
        </div>
      </div>
      <div class="ppt-body-shell">
        <aside id="pptFilmstrip" class="ppt-filmstrip" aria-label="幻灯片缩略图" ${filmstripOpen ? '' : 'hidden'}>
          ${Array.from({ length: total }, (_, i) => `
            <button type="button" class="ppt-thumb-item ${i === 0 ? 'active' : ''}" data-ppt-idx="${i}">
              <span class="ppt-thumb-num">${i + 1}</span>
              <span class="ppt-thumb-box" style="aspect-ratio:${ratio}" data-ppt-thumb="${i}">加载中…</span>
            </button>`).join('')}
        </aside>
        <div class="ppt-stage-col">
          <div class="ppt-stage-frame">
            <div id="pptSlideCanvas" class="ppt-slide-canvas" style="aspect-ratio:${ratio}"></div>
          </div>
          <div id="pptNotesBar" class="ppt-notes-bar" hidden></div>
        </div>
      </div>
    </div>`;

  const prevBtn = container.querySelector('#pptPrevBtn');
  const nextBtn = container.querySelector('#pptNextBtn');
  const pageInput = container.querySelector('#pptPageInput');
  const filmstrip = container.querySelector('#pptFilmstrip');
  const toggleThumbsBtn = container.querySelector('#pptToggleThumbsBtn');
  const canvasEl = container.querySelector('#pptSlideCanvas');
  const notesBar = container.querySelector('#pptNotesBar');

  const syncFullscreenSlide = async () => {
    if (!isFullscreenOpen() || destroyed) return;
    const fsCanvas = document.getElementById('pptFsSlideCanvas');
    const fsCounter = document.getElementById('pptFsCounter');
    if (!fsCanvas) return;
    if (fsCounter) fsCounter.textContent = `${activeIndex + 1} / ${total}`;
    const svg = await renderSlideSvg(activeIndex);
    if (destroyed || !isFullscreenOpen()) return;
    fsCleanup?.();
    fsCleanup = mountSlideSvgInto(fsCanvas, svg, {
      onNavigateSlide: (target) => showSlide(target),
      onZoomImage: (src) => onOpenImageLightbox?.(src, `${att.name} · 第 ${activeIndex + 1} 页配图`)
    });
  };

  const showSlide = async (rawIdx) => {
    if (destroyed) return;
    const idx = Math.max(0, Math.min(total - 1, Number(rawIdx) || 0));
    activeIndex = idx;
    pageInput.value = String(idx + 1);
    prevBtn.disabled = idx <= 0;
    nextBtn.disabled = idx >= total - 1;
    filmstrip.querySelectorAll('.ppt-thumb-item').forEach((btn, i) => {
      const isCur = i === idx;
      btn.classList.toggle('active', isCur);
      if (isCur) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });

    canvasEl.innerHTML = '<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:0.86rem">正在渲染第 ' + (idx + 1) + ' 页…</div>';
    try {
      const svg = await renderSlideSvg(idx);
      if (destroyed || activeIndex !== idx) return;
      activeCleanup?.();
      activeCleanup = mountSlideSvgInto(canvasEl, svg, {
        onNavigateSlide: (target) => showSlide(target),
        onZoomImage: (src) => onOpenImageLightbox?.(src, `${att.name} · 第 ${idx + 1} 页配图`)
      });
      const slide = presentation.slides[idx];
      const noteText = String(slide?.notes || '').trim();
      if (noteText) {
        notesBar.hidden = false;
        notesBar.innerHTML = `<strong>演讲者备注（第 ${idx + 1} 页）：</strong>${escapeHtml(noteText)}`;
      } else {
        notesBar.hidden = true;
      }
      if (isFullscreenOpen()) void syncFullscreenSlide();
      // Prefetch next slide quietly
      if (idx + 1 < total) void renderSlideSvg(idx + 1).catch(() => {});
    } catch (err) {
      if (!destroyed) {
        canvasEl.innerHTML = `<div style="padding:24px;color:var(--danger);text-align:center">第 ${idx + 1} 页渲染失败：${escapeHtml(err?.message || '未知错误')}</div>`;
      }
    }
  };

  const openFullscreenDeck = () => {
    const modal = document.getElementById('viewerLightboxModal');
    const titleEl = document.getElementById('viewerLightboxTitle');
    const bodyEl = document.getElementById('viewerLightboxBody');
    const actionsEl = document.getElementById('viewerLightboxActions');
    if (!modal || !titleEl || !bodyEl || !actionsEl) return;
    titleEl.textContent = `${att.name} · 全屏放映`;
    actionsEl.innerHTML = `
      <button type="button" id="pptFsPrevBtn" class="btn btn-secondary" style="padding:5px 11px;font-size:0.8rem">← 上一页</button>
      <span id="pptFsCounter" style="font-family:var(--font-mono);font-size:0.84rem;padding:0 6px;display:inline-flex;align-items:center">${activeIndex + 1} / ${total}</span>
      <button type="button" id="pptFsNextBtn" class="btn btn-secondary" style="padding:5px 11px;font-size:0.8rem">下一页 →</button>
      ${blobUrl ? `<a class="btn btn-primary" href="${blobUrl}" download="${escapeHtml(att.name || 'presentation.pptx')}" style="padding:5px 11px;font-size:0.8rem">下载原文件</a>` : ''}`;
    bodyEl.classList.add('is-ppt-fs');
    bodyEl.innerHTML = `<div class="ppt-fs-stage"><div id="pptFsSlideCanvas" class="ppt-slide-canvas ppt-fs-canvas" style="aspect-ratio:${ratio}"></div></div>`;
    actionsEl.querySelector('#pptFsPrevBtn')?.addEventListener('click', () => showSlide(activeIndex - 1));
    actionsEl.querySelector('#pptFsNextBtn')?.addEventListener('click', () => showSlide(activeIndex + 1));
    modal.hidden = false;
    void syncFullscreenSlide();
  };

  const hasOtherModalOpen = () => ['spotlightModal', 'storageModal', 'deleteModal']
    .some((id) => { const el = document.getElementById(id); return el && !el.hidden; });

  const onKeyDown = (ev) => {
    if (destroyed) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (ev.altKey || ev.ctrlKey || ev.metaKey || hasOtherModalOpen()) return;
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown') {
      ev.preventDefault();
      void showSlide(activeIndex + 1);
    } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
      ev.preventDefault();
      void showSlide(activeIndex - 1);
    }
  };
  document.addEventListener('keydown', onKeyDown);

  prevBtn.addEventListener('click', () => showSlide(activeIndex - 1));
  nextBtn.addEventListener('click', () => showSlide(activeIndex + 1));
  pageInput.addEventListener('change', () => showSlide((Number(pageInput.value) || 1) - 1));
  toggleThumbsBtn.addEventListener('click', () => {
    filmstripOpen = !filmstripOpen;
    filmstrip.hidden = !filmstripOpen;
    toggleThumbsBtn.textContent = filmstripOpen ? '隐藏缩略图' : '显示缩略图';
  });
  container.querySelector('#pptFocusBtn')?.addEventListener('click', () => onToggleFullscreen?.());
  container.querySelector('#pptFullscreenBtn')?.addEventListener('click', openFullscreenDeck);
  container.querySelector('#pptCloseBtn')?.addEventListener('click', () => onClose?.());
  filmstrip.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-ppt-idx]');
    if (btn) void showSlide(Number(btn.dataset.pptIdx));
  });

  // Lazy-render visible thumbnails via IntersectionObserver
  const thumbBoxes = [...filmstrip.querySelectorAll('[data-ppt-thumb]')];
  const loadThumb = async (box) => {
    const idx = Number(box.dataset.pptThumb);
    if (box.dataset.loaded) return;
    box.dataset.loaded = '1';
    try {
      const u = await renderThumbUrl(idx);
      if (destroyed || !box.isConnected) return;
      box.innerHTML = `<img src="${u}" alt="第 ${idx + 1} 页缩略图" loading="lazy" />`;
    } catch {
      box.textContent = `P.${idx + 1}`;
    }
  };
  let thumbIo = null;
  if ('IntersectionObserver' in window) {
    thumbIo = new IntersectionObserver((entries) => {
      for (const ent of entries) {
        if (ent.isIntersecting) {
          thumbIo.unobserve(ent.target);
          void loadThumb(ent.target);
        }
      }
    }, { root: filmstrip, rootMargin: '120px' });
    thumbBoxes.forEach((b) => thumbIo.observe(b));
  } else {
    thumbBoxes.slice(0, 12).forEach((b) => void loadThumb(b));
  }

  await showSlide(0);

  return {
    numSlides: total,
    openFullscreen: openFullscreenDeck,
    destroy() {
      destroyed = true;
      document.removeEventListener('keydown', onKeyDown);
      thumbIo?.disconnect();
      activeCleanup?.();
      fsCleanup?.();
      for (const u of thumbUrls.values()) { try { URL.revokeObjectURL(u); } catch {} }
      thumbUrls.clear();
      slideCache.clear();
      mediaCache.clear();
      try { presentation.dispose?.(); } catch {}
    }
  };
}
