/**
 * [INPUT]: 依赖 records、readBlob、noteBodyHtml、hydrateDocumentImages、safeRichHtml、pdfLibrary、openResource、openEditor。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgePreview（createController），提供知识脉络内置可拖拽分栏无缝预览窗（MD/笔记/PDF翻页/音视频/图集轮播/网页快照 + 历史栈）。
 * [POS]: 「知识脉络 · 思维树工作台」深度集成阅读层，消除从画布到预览文件的断层与返回重开问题。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  function slugHeading(text) {
    return String(text || '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  }

  function createController(dialog, callbacks) {
    let isOpen = false;
    let isMaximized = false;
    let splitRatio = 0.48; // 预览窗占主区域宽度比例
    let history = [];
    let historyIdx = -1;
    let activeBlobUrls = [];
    let activePdfDoc = null;
    let renderToken = 0;

    const pane = document.createElement('section');
    pane.id = 'ktPreviewPane';
    pane.className = 'kt-preview-pane';
    pane.hidden = true;
    pane.setAttribute('aria-label', '知识脉络内置无缝预览窗');
    pane.innerHTML =
      '<div class="kt-split-resizer" id="ktSplitResizer" title="左右拖拽调整画布与预览窗宽度"></div>' +
      '<div class="kt-pv-shell">' +
        '<header class="kt-pv-bar">' +
          '<div class="kt-pv-nav">' +
            '<button type="button" class="kt-mini-btn" id="ktPvBack" title="上一篇预览" disabled>←</button>' +
            '<button type="button" class="kt-mini-btn" id="ktPvForward" title="下一篇预览" disabled>→</button>' +
            '<span class="kt-type-badge" id="ktPvBadge">文档</span>' +
            '<strong class="kt-pv-title" id="ktPvTitle">预览</strong>' +
          '</div>' +
          '<div class="kt-pv-actions">' +
            '<button type="button" class="kt-mini-btn" id="ktPvDeepAction" hidden></button>' +
            '<button type="button" class="kt-mini-btn" id="ktPvMaxBtn" title="切换宽屏阅读 / 分栏对照">宽屏</button>' +
            '<button type="button" class="icon-button" id="ktPvCloseBtn" title="收起预览窗，返回画布" aria-label="收起预览窗">✕</button>' +
          '</div>' +
        '</header>' +
        '<div class="kt-pv-toc" id="ktPvToc" hidden></div>' +
        '<div class="kt-pv-body" id="ktPvBody"></div>' +
      '</div>';

    function cleanupMedia() {
      pane.querySelectorAll('video, audio').forEach(m => { try { m.pause(); m.removeAttribute('src'); m.load(); } catch {} });
      while (activeBlobUrls.length) URL.revokeObjectURL(activeBlobUrls.pop());
      if (activePdfDoc) {
        try { void activePdfDoc.destroy(); } catch {}
        activePdfDoc = null;
      }
    }

    function syncLayoutGrid() {
      const main = dialog.querySelector('.kt-main');
      const inspector = dialog.querySelector('#ktInspector');
      if (!main) return;
      if (!isOpen) {
        pane.hidden = true;
        main.classList.remove('has-preview-pane', 'is-preview-max');
        main.style.removeProperty('--kt-pv-width');
        if (inspector) inspector.hidden = false;
        return;
      }
      pane.hidden = false;
      if (inspector) inspector.hidden = true;
      main.classList.add('has-preview-pane');
      main.classList.toggle('is-preview-max', isMaximized);
      main.style.setProperty('--kt-pv-width', Math.round(splitRatio * 100) + '%');
      pane.querySelector('#ktPvMaxBtn').textContent = isMaximized ? '分栏对照' : '宽屏阅读';
      callbacks.onResizeCanvas?.();
    }

    function bindEvents() {
      pane.querySelector('#ktPvCloseBtn').onclick = () => close();
      pane.querySelector('#ktPvMaxBtn').onclick = () => {
        isMaximized = !isMaximized;
        syncLayoutGrid();
      };
      pane.querySelector('#ktPvBack').onclick = () => {
        if (historyIdx > 0) {
          historyIdx--;
          const item = history[historyIdx];
          void renderEntry(item.nodeId, item.anchor, false, item.mdFileId || '');
          callbacks.onSyncCanvasNode?.(item.nodeId);
        }
      };
      pane.querySelector('#ktPvForward').onclick = () => {
        if (historyIdx < history.length - 1) {
          historyIdx++;
          const item = history[historyIdx];
          void renderEntry(item.nodeId, item.anchor, false, item.mdFileId || '');
          callbacks.onSyncCanvasNode?.(item.nodeId);
        }
      };

      const resizer = pane.querySelector('#ktSplitResizer');
      resizer.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || isMaximized) return;
        ev.preventDefault();
        const main = dialog.querySelector('.kt-main');
        const rect = main.getBoundingClientRect();
        const onMove = mv => {
          const rightWidth = rect.right - mv.clientX;
          splitRatio = Math.max(0.30, Math.min(0.72, rightWidth / Math.max(1, rect.width)));
          main.style.setProperty('--kt-pv-width', (splitRatio * 100).toFixed(1) + '%');
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          callbacks.onResizeCanvas?.();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    }

    function syncNavButtons() {
      pane.querySelector('#ktPvBack').disabled = historyIdx <= 0;
      pane.querySelector('#ktPvForward').disabled = historyIdx >= history.length - 1;
    }

    async function renderPdfInline(bodyEl, rec, att, token) {
      bodyEl.innerHTML =
        '<div class="kt-pdf-viewer">' +
          '<div class="kt-pdf-toolbar">' +
            '<button type="button" class="kt-mini-btn" id="ktPdfPrev">上一页</button>' +
            '<span class="kt-pdf-page-info">第 <input type="number" id="ktPdfPageInput" min="1" value="1"> / <b id="ktPdfTotal">—</b> 页</span>' +
            '<button type="button" class="kt-mini-btn" id="ktPdfNext">下一页</button>' +
            '<span class="kt-pdf-status" id="ktPdfStatus">正在加载 PDF…</span>' +
          '</div>' +
          '<div class="kt-pdf-stage" id="ktPdfStage"><canvas id="ktPdfCanvas"></canvas></div>' +
        '</div>';
      try {
        const blob = await readBlob(att.id, appState.activeId);
        if (!blob || token !== renderToken) return;
        const pdfjs = await pdfLibrary();
        if (token !== renderToken) return;
        const buf = await blob.arrayBuffer();
        const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
        if (token !== renderToken) { void doc.destroy(); return; }
        activePdfDoc = doc;
        const total = doc.numPages || 1;
        let curPage = Math.max(1, Math.min(total, Number(rec.readerProgress?.page) || 1));
        const totalEl = bodyEl.querySelector('#ktPdfTotal');
        const inputEl = bodyEl.querySelector('#ktPdfPageInput');
        const statusEl = bodyEl.querySelector('#ktPdfStatus');
        const canvas = bodyEl.querySelector('#ktPdfCanvas');
        const stage = bodyEl.querySelector('#ktPdfStage');
        totalEl.textContent = String(total);
        inputEl.max = String(total);

        const drawPage = async num => {
          curPage = Math.max(1, Math.min(total, num));
          inputEl.value = String(curPage);
          statusEl.textContent = '渲染中…';
          const page = await doc.getPage(curPage);
          if (token !== renderToken) return;
          const baseVp = page.getViewport({ scale: 1 });
          const availW = Math.max(320, (stage.clientWidth || 560) - 32);
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const scale = (availW / baseVp.width) * dpr;
          const vp = page.getViewport({ scale });
          canvas.width = Math.round(vp.width);
          canvas.height = Math.round(vp.height);
          canvas.style.width = Math.round(vp.width / dpr) + 'px';
          canvas.style.height = Math.round(vp.height / dpr) + 'px';
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
          statusEl.textContent = '';
          stage.scrollTop = 0;
        };
        await drawPage(curPage);
        bodyEl.querySelector('#ktPdfPrev').onclick = () => { if (curPage > 1) void drawPage(curPage - 1); };
        bodyEl.querySelector('#ktPdfNext').onclick = () => { if (curPage < total) void drawPage(curPage + 1); };
        inputEl.onchange = () => void drawPage(Number(inputEl.value) || 1);
      } catch (err) {
        bodyEl.innerHTML = '<div class="kt-pv-empty">PDF 内置渲染未就绪（' + esc(err?.message || '可点击右上角进入完整阅读器') + '）</div>';
      }
    }

    async function renderMediaInline(bodyEl, att, token) {
      const blob = await readBlob(att.id, appState.activeId);
      if (!blob || token !== renderToken) return;
      const url = URL.createObjectURL(blob);
      activeBlobUrls.push(url);
      const isAudio = /\.mp3$|\.wav$|\.m4a$/i.test(att.name || '') || /^audio\//i.test(att.mime || '');
      bodyEl.innerHTML =
        '<div class="kt-media-box">' +
          (isAudio
            ? '<audio controls autoplay src="' + url + '" class="kt-audio-player"></audio>'
            : '<video controls autoplay src="' + url + '" class="kt-video-player"></video>') +
          '<p class="kt-pv-caption">' + esc(att.name) + '</p>' +
        '</div>';
    }

    async function renderGalleryInline(bodyEl, imgs, token) {
      const urls = [];
      for (const att of imgs) {
        const blob = await readBlob(att.id, appState.activeId).catch(() => null);
        if (token !== renderToken) return;
        if (!blob) continue;
        const u = URL.createObjectURL(blob);
        activeBlobUrls.push(u);
        urls.push({ url: u, name: att.name });
      }
      if (!urls.length) {
        bodyEl.innerHTML = '<div class="kt-pv-empty">暂无可读取的图片附件</div>';
        return;
      }
      let idx = 0;
      bodyEl.innerHTML =
        '<div class="kt-lightbox">' +
          '<div class="kt-lb-stage"><img id="ktLbMainImg" alt=""></div>' +
          (urls.length > 1
            ? '<div class="kt-lb-bar"><button type="button" class="kt-mini-btn" id="ktLbPrev">上一张</button><span id="ktLbCount"></span><button type="button" class="kt-mini-btn" id="ktLbNext">下一张</button></div>' +
              '<div class="kt-lb-strip" id="ktLbStrip"></div>'
            : '<p class="kt-pv-caption" id="ktLbCount"></p>') +
        '</div>';
      const mainImg = bodyEl.querySelector('#ktLbMainImg');
      const countEl = bodyEl.querySelector('#ktLbCount');
      const strip = bodyEl.querySelector('#ktLbStrip');
      const syncSlide = nextIdx => {
        idx = (nextIdx + urls.length) % urls.length;
        mainImg.src = urls[idx].url;
        mainImg.alt = urls[idx].name;
        countEl.textContent = urls.length > 1 ? (idx + 1) + ' / ' + urls.length + ' · ' + urls[idx].name : urls[idx].name;
        if (strip) {
          [...strip.children].forEach((b, i) => b.classList.toggle('is-active', i === idx));
        }
      };
      if (strip) {
        urls.forEach((item, i) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'kt-lb-thumb';
          b.innerHTML = '<img src="' + item.url + '" alt="">';
          b.onclick = () => syncSlide(i);
          strip.append(b);
        });
        bodyEl.querySelector('#ktLbPrev').onclick = () => syncSlide(idx - 1);
        bodyEl.querySelector('#ktLbNext').onclick = () => syncSlide(idx + 1);
      }
      syncSlide(0);
    }

    function renderRichDocInline(bodyEl, tocEl, rec, anchor) {
      const metaLine = [rec.date, rec.author, rec.status, ...(rec.tags || []).map(t => '#' + t)].filter(Boolean).join(' · ');
      const html = rec.bodyHtml ? noteBodyHtml(rec) : '<p>' + esc(rec.body || '暂无正文内容').replace(/\n/g, '<br>') + '</p>';
      bodyEl.innerHTML =
        '<article class="kt-doc-article">' +
          '<header class="kt-doc-head">' +
            '<h1>' + esc(rec.title) + '</h1>' +
            (metaLine ? '<p class="kt-doc-meta">' + esc(metaLine) + '</p>' : '') +
          '</header>' +
          '<div class="kt-doc-content rich-content" id="ktDocRich">' + html + '</div>' +
        '</article>';
      const rich = bodyEl.querySelector('#ktDocRich');
      if (typeof hydrateDocumentImages === 'function') hydrateDocumentImages(rich, rec, false);
      if (typeof window.renderMathInElement === 'function') {
        try { window.renderMathInElement(rich, { delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }] }); } catch {}
      }
      if (typeof window.hljs?.highlightElement === 'function') {
        rich.querySelectorAll('pre code').forEach(block => { try { window.hljs.highlightElement(block); } catch {} });
      }

      // 构建顶部小节目录胶囊（TOC）
      const headings = [...rich.querySelectorAll('h1, h2, h3')];
      if (headings.length >= 2) {
        tocEl.hidden = false;
        tocEl.replaceChildren();
        headings.forEach(h => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'kt-toc-pill';
          btn.textContent = h.textContent.trim().slice(0, 28);
          btn.onclick = () => {
            h.scrollIntoView({ behavior: 'smooth', block: 'start' });
            h.classList.add('anchor-target-flash');
            setTimeout(() => h.classList.remove('anchor-target-flash'), 1400);
          };
          tocEl.append(btn);
        });
      }

      // 正文内点击跨 .md 链接 -> 无缝在当前预览窗切换并联动左侧思维树
      rich.addEventListener('click', ev => {
        const link = ev.target.closest('a.internal-note-link[data-note-id]');
        if (!link) return;
        ev.preventDefault();
        const tid = link.dataset.noteId;
        const tAnchor = link.dataset.noteAnchor || '';
        openNode(tid, tAnchor);
        callbacks.onSyncCanvasNode?.(tid);
      });

      if (anchor) {
        const targetSlug = slugHeading(anchor);
        const hit = [...rich.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h => {
          const raw = h.textContent.trim().toLowerCase();
          return raw === anchor.toLowerCase() || slugHeading(raw) === targetSlug;
        });
        if (hit) {
          requestAnimationFrame(() => {
            hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
            hit.classList.add('anchor-target-flash');
            setTimeout(() => hit.classList.remove('anchor-target-flash'), 1500);
          });
        }
      }
    }

    async function renderMdAttachmentInline(bodyEl, rec, mdAtts, activeMdId, anchor, token) {
      const targetFile = mdAtts.find(a => a.id === activeMdId) || mdAtts[0];
      if (!targetFile || typeof readBlob !== 'function' || !window.DoNoteMdPreview?.mount) {
        renderRichDocInline(bodyEl, pane.querySelector('#ktPvToc'), rec, anchor);
        return;
      }
      const bar = document.createElement('div');
      bar.className = 'kt-md-att-bar';
      const bodyBtn = document.createElement('button');
      bodyBtn.type = 'button';
      bodyBtn.className = 'kt-toc-pill';
      bodyBtn.textContent = '记录正文';
      bodyBtn.onclick = () => renderRichDocInline(bodyEl, pane.querySelector('#ktPvToc'), rec, '');
      bar.append(bodyBtn);
      for (const att of mdAtts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'kt-toc-pill' + (att.id === targetFile.id ? ' is-active' : '');
        b.textContent = att.name || 'Markdown';
        b.onclick = () => void renderEntry(rec.id, '', true, att.id);
        bar.append(b);
      }
      const host = document.createElement('div');
      host.className = 'kt-md-att-host';
      bodyEl.replaceChildren(bar, host);
      const blob = await readBlob(targetFile.id, appState.activeId, { fromSync: true });
      if (token !== renderToken) return;
      if (!blob) { host.innerHTML = '<div class="kt-pv-empty">未找到 Markdown 附件内容</div>'; return; }
      const text = await blob.text();
      if (token !== renderToken) return;
      window.DoNoteMdPreview.mount(host, text, {
        toc: false,
        file: targetFile,
        onNavigate: (targetRec, nextFile, nextAnchor) => {
          if (targetRec && nextFile) {
            void renderEntry(targetRec.id, nextAnchor || '', true, nextFile.id);
            callbacks.onSyncCanvasNode?.(targetRec.id);
          }
        }
      });
      if (anchor) {
        const wanted = slugHeading(anchor);
        const hit = [...host.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h => h.id === anchor || slugHeading(h.textContent) === wanted);
        if (hit) requestAnimationFrame(() => hit.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      }
    }

    async function renderEntry(nodeId, anchor = '', pushHistory = true, mdFileId = '') {
      const graph = callbacks.getGraph?.();
      const node = graph?.nodes.get(nodeId);
      if (!node) return;

      if (node.kind === 'ghost') {
        callbacks.onImportGhost?.(node);
        return;
      }

      isOpen = true;
      syncLayoutGrid();
      cleanupMedia();
      const token = ++renderToken;

      if (pushHistory) {
        const cur = history[historyIdx];
        if (!cur || cur.nodeId !== nodeId || cur.anchor !== anchor || (cur.mdFileId || '') !== (mdFileId || '')) {
          history = history.slice(0, historyIdx + 1);
          history.push({ nodeId, anchor, mdFileId: mdFileId || '' });
          historyIdx = history.length - 1;
        }
      }
      syncNavButtons();

      const badgeEl = pane.querySelector('#ktPvBadge');
      const titleEl = pane.querySelector('#ktPvTitle');
      const deepBtn = pane.querySelector('#ktPvDeepAction');
      const tocEl = pane.querySelector('#ktPvToc');
      const bodyEl = pane.querySelector('#ktPvBody');

      badgeEl.className = 'kt-type-badge kt-b-' + node.kind;
      badgeEl.textContent = node.badge;
      titleEl.textContent = node.title;
      tocEl.hidden = true;
      tocEl.replaceChildren();
      deepBtn.hidden = true;
      bodyEl.scrollTop = 0;

      if (node.isExternalWeb) {
        bodyEl.innerHTML =
          '<div class="kt-doc-article"><header class="kt-doc-head"><h1>' + esc(node.title) + '</h1><p class="kt-doc-meta">外部参考网站 · 共 ' + (node.urls?.length || 0) + ' 条聚合链接</p></header>' +
          '<div class="kt-rel-list">' + (node.urls || []).map(u => '<a class="kt-rel-item" href="' + esc(u.href) + '" target="_blank" rel="noopener noreferrer"><span>' + esc(u.label) + '</span><small>' + esc(u.href.slice(0, 48)) + ' ↗</small></a>').join('') + '</div></div>';
        return;
      }

      const rec = node.record;
      if (!rec) return;

      // 叠层打开深度阅读器或编辑器（不关闭知识脉络，退出后直接留在当前画布视野）
      const atts = rec.attachments || [];
      const mdAtts = atts.filter(a => /\.(md|markdown)$/i.test(a?.name || '') || a?.mime === 'text/markdown');
      const pdfAtt = atts.find(a => /\.pdf$/i.test(a?.name || '') || a?.mime === 'application/pdf');
      const mediaAtt = atts.find(a => /\.(mp4|webm|mov|m4v|ogv|mp3|wav|m4a)$/i.test(a?.name || '') || /^(video|audio)\//i.test(a?.mime || ''));
      const imgAtts = atts.filter(a => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a?.name || ''));
      const isGallery = (rec.tags || []).includes('画布图集') || (rec.type === 'resource' && imgAtts.length > 0 && imgAtts.length === atts.length);

      if (rec.type === 'resource' && !isGallery) {
        deepBtn.hidden = false;
        deepBtn.textContent = '批注/翻译精读 ↗';
        deepBtn.onclick = () => { cleanupMedia(); void openResource(rec.id); };
      } else {
        deepBtn.hidden = false;
        deepBtn.textContent = '编辑记录 ↗';
        deepBtn.onclick = () => openEditor(rec.type, rec);
      }

      if (mdFileId && mdAtts.length) {
        await renderMdAttachmentInline(bodyEl, rec, mdAtts, mdFileId, anchor, token);
      } else if (isGallery && imgAtts.length) {
        await renderGalleryInline(bodyEl, imgAtts, token);
      } else if (pdfAtt && rec.type === 'resource') {
        await renderPdfInline(bodyEl, rec, pdfAtt, token);
      } else if (mediaAtt && rec.type === 'resource') {
        await renderMediaInline(bodyEl, mediaAtt, token);
      } else if (rec.webArticle?.contentHtml) {
        bodyEl.innerHTML =
          '<article class="kt-doc-article"><header class="kt-doc-head"><h1>' + esc(rec.title) + '</h1>' +
          (rec.url ? '<p class="kt-doc-meta"><a href="' + esc(rec.url) + '" target="_blank" rel="noopener noreferrer">访问原网页 ↗</a></p>' : '') +
          '</header><div class="kt-doc-content rich-content">' + safeRichHtml(rec.webArticle.contentHtml) + '</div></article>';
      } else if (mdAtts.length && !(rec.body || '').trim()) {
        await renderMdAttachmentInline(bodyEl, rec, mdAtts, mdAtts[0].id, anchor, token);
      } else {
        renderRichDocInline(bodyEl, tocEl, rec, anchor);
        if (mdAtts.length) {
          const bar = document.createElement('div');
          bar.className = 'kt-md-att-bar';
          for (const att of mdAtts) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'kt-toc-pill';
            b.textContent = '📄 ' + (att.name || 'Markdown');
            b.onclick = () => void renderEntry(rec.id, '', true, att.id);
            bar.append(b);
          }
          bodyEl.prepend(bar);
        }
      }
    }

    function openNode(nodeId, anchor = '', mdFileId = '') {
      void renderEntry(nodeId, anchor, true, mdFileId);
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      isMaximized = false;
      cleanupMedia();
      syncLayoutGrid();
    }

    function refreshIfOpen() {
      if (!isOpen || historyIdx < 0 || !history[historyIdx]) return;
      const playing = pane.querySelector('video, audio');
      if (playing && !playing.paused) return;
      if (pane.querySelector('.kt-pdf-stage')) return;
      const cur = history[historyIdx];
      void renderEntry(cur.nodeId, cur.anchor, false, cur.mdFileId || '');
    }

    dialog.querySelector('.kt-main')?.append(pane);
    bindEvents();

    return {
      openNode,
      close,
      isOpen: () => isOpen,
      refreshIfOpen,
      cleanup: cleanupMedia
    };
  }

  window.DoNoteKnowledgePreview = { createController };
})();
