/**
 * [INPUT]: 依赖 window.DoNoteEvidence、window.DoNoteStudio、records、readBlob、pdfLibrary、localPdfTask 与 readingSession。
 * [OUTPUT]: 挂载 window.DoNoteStudioInspector，提供工坊内可加宽的标签式原文查看器（PDF 页 / 视频时间轴 / PPT 幻灯片翻页 / 渲染后的 Markdown 笔记），以及全屏阅读器与研究工坊的双向无缝往返桥（含一键截屏送回提问）。
 * [POS]: 打通「研究工坊 ↔ PDF/视频/网页阅读器」一体化的同屏对照与双向跳转枢纽，消除模块割裂感。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  let activeObjectUrl = null;
  let activePdfTask = null;
  let activePptResource = null;
  let returnBridgeState = null;
  let bridgeBarEl = null;
  let viewerTabs = [];
  let activeViewerKey = null;

  function cleanupInspectorMedia() {
    const host = document.getElementById('studioInspectorBody');
    host?.querySelector('video')?.pause?.();
    if (activeObjectUrl) {
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = null;
    }
    if (activePdfTask) {
      try { activePdfTask.destroy?.(); } catch {}
      activePdfTask = null;
    }
    if (activePptResource) {
      for (const url of activePptResource.blobUrls) URL.revokeObjectURL(url);
      try { activePptResource.parsed?.dispose?.(); } catch {}
      activePptResource = null;
    }
  }

  function closeViewer() {
    cleanupInspectorMedia();
    activeViewerKey = null;
    const dialog = document.getElementById('researchStudioDialog');
    if (!dialog) return;
    const grid = dialog.querySelector('#studioGrid');
    grid?.classList.remove('viewer-open');
    window.DoNoteStudioLayout?.relayout?.();
    const listWrap = dialog.querySelector('#studioSourcesListWrap');
    const inspWrap = dialog.querySelector('#studioSourceInspector');
    if (inspWrap) inspWrap.hidden = true;
    if (listWrap) listWrap.hidden = false;
  }

  function captureCanvasDataUrl(sourceEl) {
    if (!sourceEl) return null;
    const rawW = sourceEl.videoWidth || sourceEl.width || 0;
    const rawH = sourceEl.videoHeight || sourceEl.height || 0;
    if (!rawW || !rawH) return null;
    const scale = Math.min(1, 1560 / Math.max(rawW, rawH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sourceEl, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.88);
  }

  async function renderPdfInspector(bodyEl, note, file, item) {
    const profileId = appState?.activeId;
    const toolbar = document.createElement('div');
    toolbar.className = 'studio-insp-subbar';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'secondary';
    prevBtn.textContent = '‹ 上一页';
    const pageInfo = document.createElement('span');
    pageInfo.className = 'studio-insp-page';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'secondary';
    nextBtn.textContent = '下一页 ›';
    const snapBtn = document.createElement('button');
    snapBtn.type = 'button';
    snapBtn.className = 'secondary';
    snapBtn.textContent = '截取本页入提问';
    toolbar.append(prevBtn, pageInfo, nextBtn, snapBtn);

    const stage = document.createElement('div');
    stage.className = 'studio-insp-canvas-wrap';
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    overlay.className = 'studio-insp-rects';
    stage.append(canvas, overlay);

    const quoteBox = document.createElement('blockquote');
    quoteBox.className = 'studio-insp-quote';
    quoteBox.textContent = item.quote || item.text || '';
    bodyEl.append(toolbar, stage, ...(quoteBox.textContent ? [quoteBox] : []));

    try {
      const lib = await pdfLibrary();
      const blob = await readBlob(file.id, profileId);
      if (!blob) throw new Error('本机尚未下载该 PDF 附件。');
      activePdfTask = await localPdfTask(lib, blob);
      const pdf = await activePdfTask.promise;
      let curPage = Math.min(pdf.numPages, Math.max(1, Number(item.page) || 1));

      const paintPage = async n => {
        curPage = Math.min(pdf.numPages, Math.max(1, n));
        pageInfo.textContent = `P.${curPage} / ${pdf.numPages}`;
        prevBtn.disabled = curPage <= 1;
        nextBtn.disabled = curPage >= pdf.numPages;
        const page = await pdf.getPage(curPage);
        const baseVp = page.getViewport({ scale: 1 });
        const hostW = Math.max(280, (bodyEl.clientWidth || 340) - 24);
        const dpr = Math.min(2, window.devicePixelRatio || 1.5);
        const scale = (hostW / Math.max(1, baseVp.width)) * dpr;
        const vp = page.getViewport({ scale });
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        canvas.style.width = `${Math.round(vp.width / dpr)}px`;
        canvas.style.height = `${Math.round(vp.height / dpr)}px`;
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        overlay.replaceChildren();
        if (curPage === item.page && Array.isArray(item.rects) && item.rects.length) {
          for (const [rx, ry, rw, rh] of item.rects) {
            const box = document.createElement('div');
            box.className = 'studio-insp-rect-mark';
            box.style.left = `${rx * 100}%`;
            box.style.top = `${ry * 100}%`;
            box.style.width = `${rw * 100}%`;
            box.style.height = `${rh * 100}%`;
            overlay.append(box);
          }
        }
      };

      prevBtn.onclick = () => void paintPage(curPage - 1);
      nextBtn.onclick = () => void paintPage(curPage + 1);
      snapBtn.onclick = () => {
        const dataUrl = captureCanvasDataUrl(canvas);
        if (dataUrl && window.DoNoteStudio?.attachImageDataUrl?.(dataUrl, `${note.title}-P${curPage}.jpg`)) {
          toast(`已将 P.${curPage} 页面截图加入提问框`);
          document.getElementById('studioPromptInput')?.focus();
        }
      };
      await paintPage(curPage);
    } catch (err) {
      toolbar.hidden = true;
      const msg = document.createElement('p');
      msg.className = 'studio-muted-note';
      msg.textContent = `预览提示：${err.message}（上方摘录仍可直接对照，也可点右上角在阅读器打开）。`;
      stage.replaceWith(msg);
    }
  }

  async function renderVideoInspector(bodyEl, note, file, item) {
    const profileId = appState?.activeId;
    const videoWrap = document.createElement('div');
    videoWrap.className = 'studio-insp-video-wrap';
    const video = document.createElement('video');
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    const snapBar = document.createElement('div');
    snapBar.className = 'studio-insp-subbar';
    const snapBtn = document.createElement('button');
    snapBtn.type = 'button';
    snapBtn.className = 'secondary';
    snapBtn.textContent = '截取当前视频帧入提问';
    snapBtn.onclick = () => {
      const dataUrl = captureCanvasDataUrl(video);
      if (!dataUrl) { toast('请等待视频画面加载完成后再截取。'); return; }
      const stamp = window.DoNoteEvidence.formatStamp(video.currentTime);
      if (window.DoNoteStudio?.attachImageDataUrl?.(dataUrl, `${note.title}-${stamp.replace(/:/g, '-')}.jpg`)) {
        toast(`已将 ${stamp} 视频画面加入提问框`);
        document.getElementById('studioPromptInput')?.focus();
      }
    };
    snapBar.append(snapBtn);
    videoWrap.append(video, snapBar);
    bodyEl.append(videoWrap);

    try {
      const blob = await readBlob(file.id, profileId);
      if (blob) {
        activeObjectUrl = URL.createObjectURL(blob);
        video.src = activeObjectUrl;
        const targetSec = Math.max(0, Number(item.timecode) || 0);
        const seekTo = () => { video.currentTime = targetSec; };
        if (video.readyState >= 1) seekTo();
        else video.addEventListener('loadedmetadata', seekTo, { once: true });
      }
    } catch {}

    const subs = Array.isArray(note.videoSubtitles?.[file.id]) ? note.videoSubtitles[file.id] : [];
    const cueList = document.createElement('div');
    cueList.className = 'studio-insp-cues';
    if (subs.length) {
      let activeRow = null;
      const targetSec = Number(item.timecode) || 0;
      for (const cue of subs) {
        const row = document.createElement('button');
        row.type = 'button';
        const isHit = Math.abs((Number(cue.start) || 0) - targetSec) <= 16;
        row.className = 'studio-insp-cue' + (isHit && !activeRow ? ' is-active-cite' : '');
        if (isHit && !activeRow) activeRow = row;
        const stamp = window.DoNoteEvidence.formatStamp(cue.start);
        row.innerHTML = `<span class="studio-cue-time">${esc(stamp)}</span><span class="studio-cue-text">${esc([cue.en, cue.zh].filter(Boolean).join(' / '))}</span>`;
        row.onclick = () => {
          video.currentTime = Math.max(0, Number(cue.start) || 0);
          void video.play().catch(() => {});
        };
        cueList.append(row);
      }
      bodyEl.append(cueList);
      requestAnimationFrame(() => activeRow?.scrollIntoView({ block: 'center' }));
    } else if (item.quote || item.text) {
      const quoteBox = document.createElement('blockquote');
      quoteBox.className = 'studio-insp-quote';
      quoteBox.textContent = item.quote || item.text;
      bodyEl.append(quoteBox);
    }
  }

  const viewerKeyOf = item => `${item.recordId || ''}|${item.fileId || 'note'}`;

  function activeViewerItem() {
    const tab = viewerTabs.find(t => t.key === activeViewerKey);
    return tab ? tab.item : null;
  }

  function syncViewerTabs() {
    const dialog = document.getElementById('researchStudioDialog');
    if (!dialog) return;
    const tabHost = dialog.querySelector('#studioViewerTabs');
    const bodyEl = dialog.querySelector('#studioInspectorBody');
    if (!tabHost || !bodyEl) return;
    tabHost.replaceChildren();
    for (const tab of viewerTabs) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'studio-viewer-tab';
      button.dataset.viewerKey = tab.key;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(tab.key === activeViewerKey));
      const label = document.createElement('span');
      label.className = 'studio-viewer-tab-label';
      label.textContent = tab.title;
      label.title = tab.title;
      const close = document.createElement('span');
      close.className = 'studio-viewer-tab-close';
      close.textContent = '×';
      close.setAttribute('aria-label', '关闭 ' + tab.title);
      close.onclick = event => { event.stopPropagation(); closeViewerTab(tab.key); };
      button.append(label, close);
      button.onclick = () => activateViewerTab(tab.key);
      tabHost.append(button);
    }
    for (const tab of viewerTabs) tab.pane.hidden = tab.key !== activeViewerKey;
  }

  function activateViewerTab(key) {
    if (activeViewerKey === key) return;
    cleanupInspectorMedia();
    activeViewerKey = key;
    syncViewerTabs();
    const active = viewerTabs.find(t => t.key === key);
    if (active?.item && active?.pane) void renderViewerPane(active.pane, active.item);
  }

  function closeViewerTab(key) {
    const index = viewerTabs.findIndex(t => t.key === key);
    if (index < 0) return;
    const removed = viewerTabs.splice(index, 1)[0];
    removed.pane.remove();
    if (activeViewerKey === key) {
      const next = viewerTabs[index] || viewerTabs[index - 1];
      if (next) { activeViewerKey = next.key; }
      else { closeViewer(); return; }
    }
    syncViewerTabs();
  }

  function renderNotePane(pane, note) {
    pane.classList.add('studio-viewer-md');
    const source = note.body || '';
    if (source && typeof window.DoNoteMdPreview?.mount === 'function') {
      window.DoNoteMdPreview.mount(pane, source, { toc: false });
      return;
    }
    const p = document.createElement('p');
    p.className = 'studio-muted-note';
    p.textContent = source ? '无法渲染此笔记。' : '这条笔记没有正文。';
    pane.append(p);
  }

  function renderPassagePane(pane, note, item) {
    const passage = document.createElement('div');
    passage.className = 'studio-insp-passage';
    if (item.quote) {
      const hl = document.createElement('blockquote');
      hl.className = 'studio-insp-quote';
      hl.textContent = item.quote;
      passage.append(hl);
    }
    const fullText = note.body || note.webArticle?.searchText || item.text || '';
    if (fullText) {
      const p = document.createElement('div');
      p.className = 'studio-insp-note-body';
      p.textContent = fullText.slice(0, 6000);
      passage.append(p);
    }
    pane.append(passage);
  }

  async function renderPptPane(pane, note, file, item) {
    const profileId = appState?.activeId;
    pane.classList.add('studio-insp-ppt');
    const toolbar = document.createElement('div');
    toolbar.className = 'studio-insp-subbar';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'secondary';
    prevBtn.textContent = '‹ 上一页';
    const pageInput = document.createElement('input');
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.value = '1';
    pageInput.className = 'studio-ppt-page-input';
    pageInput.setAttribute('aria-label', '跳转到页码');
    const pageInfo = document.createElement('span');
    pageInfo.className = 'studio-insp-page';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'secondary';
    nextBtn.textContent = '下一页 ›';
    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'secondary';
    zoomBtn.textContent = '150%';
    zoomBtn.title = '切换适应宽度 / 150% 放大';
    toolbar.append(prevBtn, pageInput, pageInfo, nextBtn, zoomBtn);
    const sheet = document.createElement('div');
    sheet.className = 'studio-ppt-sheet';
    const notesBox = document.createElement('details');
    notesBox.className = 'studio-ppt-notes';
    notesBox.hidden = true;
    notesBox.innerHTML = '<summary>原片讲义备注</summary><pre></pre>';
    pane.append(toolbar, sheet, notesBox);

    let parsed = null;
    let revision = 0;
    let zoomed = false;
    const mediaCache = new Map();
    const blobUrls = new Set();
    activePptResource = { parsed, blobUrls };

    zoomBtn.onclick = () => {
      zoomed = !zoomed;
      sheet.classList.toggle('is-zoomed', zoomed);
      zoomBtn.textContent = zoomed ? '适应' : '150%';
    };

    try {
      const engine = await presentationEngine();
      const blob = await readBlob(file.id, profileId);
      parsed = await engine.parse(blob);
      if (!parsed?.slides?.length) throw new Error('文件中没有可预览的幻灯片。');
      activePptResource.parsed = parsed;
      const total = parsed.slides.length;
      pageInput.max = String(total);
      pageInfo.textContent = '/ ' + total + ' 页';

      const renderSlide = async index => {
        const version = ++revision;
        if (typeof pauseSlideMedia === 'function') pauseSlideMedia(sheet);
        sheet.setAttribute('aria-busy', 'true');
        try {
          const rawSvg = await embedPresentationMediaCached(
            engine.renderSlideToSvg(parsed, parsed.slides[index], { textMode: 'html', media: 'player' }),
            mediaCache
          );
          const svg = ensureSvgDimensions(rawSvg, parsed.width, parsed.height);
          if (revision !== version) return;
          const mounted = typeof mountInteractiveSlideSvg === 'function'
            ? mountInteractiveSlideSvg(sheet, svg, {
              onNavigateSlide: href => {
                const tok = String(href || '').replace(/^slide:/i, '').trim().toLowerCase();
                if (tok === 'next') go(index + 1);
                else if (tok === 'previous' || tok === 'prev') go(index - 1);
                else if (tok === 'first') go(0);
                else if (tok === 'last') go(total - 1);
                else if (/^\d+$/.test(tok)) go(Number(tok) - 1);
              },
              onOpenPicture: (src, title) => openPresentationPicture?.(src, title),
              slideTitle: `${file.name} · 第 ${index + 1} 页配图`
            })
            : null;
          if (!mounted) {
            const staticSvg = typeof stripSvgMediaForStatic === 'function' ? stripSvgMediaForStatic(svg) : svg;
            const url = URL.createObjectURL(new Blob([staticSvg], { type: 'image/svg+xml;charset=utf-8' }));
            blobUrls.add(url);
            const image = new Image();
            image.alt = file.name + ' · 第 ' + (index + 1) + ' 页';
            image.src = url;
            await image.decode();
            if (revision !== version) { URL.revokeObjectURL(url); return; }
            sheet.replaceChildren(image);
          }
          const meta = typeof extractSlideMetadata === 'function' ? extractSlideMetadata(parsed.slides[index], index) : null;
          notesBox.hidden = !meta?.speakerNotes;
          if (meta?.speakerNotes) notesBox.querySelector('pre').textContent = meta.speakerNotes;
          pageInput.value = String(index + 1);
          prevBtn.disabled = index === 0;
          nextBtn.disabled = index === total - 1;
        } catch {
          if (revision === version) sheet.replaceChildren();
        } finally {
          if (revision === version) sheet.removeAttribute('aria-busy');
        }
      };

      const go = index => void renderSlide(Math.max(0, Math.min(total - 1, index)));
      prevBtn.onclick = () => go(Number(pageInput.value) - 2);
      nextBtn.onclick = () => go(Number(pageInput.value));
      pageInput.onchange = () => go((Math.round(Number(pageInput.value)) || 1) - 1);
      pageInput.onkeydown = event => {
        if (event.key === 'Enter') { event.preventDefault(); pageInput.blur(); }
      };

      await renderSlide(Math.max(0, Math.min(total - 1, (item.page || 1) - 1)));
    } catch (error) {
      sheet.textContent = '无法预览此演示文稿：' + error.message;
    }
  }

  async function renderViewerPane(pane, item) {
    pane.className = 'studio-viewer-pane';
    pane.replaceChildren();
    const note = records.find(r => r.id === item.recordId);
    if (!note) {
      pane.innerHTML = '<p class="studio-muted-note">原记录已被移动或删除。</p>';
      return;
    }
    const file = item.fileId ? (note.attachments || []).find(f => f.id === item.fileId) : null;
    const isPdf = (item.sourceType === 'pdf' || item.originMedia === 'pdf') && file;
    const isVideo = item.sourceType === 'video' && file;
    const isPpt = !!file && typeof fileIsPresentation === 'function' && fileIsPresentation(file);
    const isNote = item.sourceType === 'note' || (!file && !note.webArticle && note.type !== 'resource');

    if (isPdf) await renderPdfInspector(pane, note, file, item);
    else if (isVideo) await renderVideoInspector(pane, note, file, item);
    else if (isPpt) await renderPptPane(pane, note, file, item);
    else if (isNote) renderNotePane(pane, note);
    else renderPassagePane(pane, note, item);
  }

  async function openInViewer(item) {
    if (!item) return;
    const dialog = document.getElementById('researchStudioDialog');
    if (!dialog || !dialog.open) {
      await jumpToFullOrigin(item);
      return;
    }
    const grid = dialog.querySelector('#studioGrid');
    if (grid.classList.contains('hide-left')) {
      grid.classList.remove('hide-left');
      dialog.querySelector('#studioToggleLeft')?.setAttribute('aria-pressed', 'true');
    }
    const listWrap = dialog.querySelector('#studioSourcesListWrap');
    const inspWrap = dialog.querySelector('#studioSourceInspector');
    const bodyEl = dialog.querySelector('#studioInspectorBody');
    const popBtn = dialog.querySelector('#studioInspectorPopout');
    if (!inspWrap || !bodyEl) return;

    cleanupInspectorMedia();
    const key = viewerKeyOf(item);
    let tab = viewerTabs.find(t => t.key === key);
    if (!tab) {
      tab = { key, item, pane: document.createElement('div'), title: item.title || '资料' };
      tab.pane.className = 'studio-viewer-pane';
      bodyEl.append(tab.pane);
      viewerTabs.push(tab);
    }
    tab.item = item;
    tab.title = item.title || tab.title;

    listWrap.hidden = true;
    inspWrap.hidden = false;
    grid.classList.add('viewer-open');
    window.DoNoteStudioLayout?.relayout?.();
    activeViewerKey = key;
    popBtn.onclick = () => void jumpToFullOrigin(activeViewerItem() || item);

    await renderViewerPane(tab.pane, item);
    syncViewerTabs();
  }

  function ensureReturnBridgeBar() {
    if (bridgeBarEl) return bridgeBarEl;
    bridgeBarEl = document.createElement('div');
    bridgeBarEl.id = 'studioReaderBridgeBar';
    bridgeBarEl.className = 'studio-reader-bridge';
    bridgeBarEl.hidden = true;
    bridgeBarEl.innerHTML = `
      <span class="studio-bridge-tag">✦ 来自课题研究工坊</span>
      <button type="button" class="primary studio-bridge-back" id="studioBridgeReturnBtn" title="回到刚才的研究工坊对话位置 (Alt + ←)">← 返回研究工坊</button>
      <button type="button" class="secondary" id="studioBridgeCaptureBtn" title="截取当前阅读页或视频画面，直接带回研究工坊提问框">截取当前画面入工坊</button>
      <button type="button" class="icon-button" id="studioBridgeDismissBtn" aria-label="结束联动提示" title="隐藏返回条">✕</button>`;

    bridgeBarEl.querySelector('#studioBridgeReturnBtn').onclick = () => resumeStudioFromReader();
    bridgeBarEl.querySelector('#studioBridgeCaptureBtn').onclick = () => captureActiveReaderToStudio();
    bridgeBarEl.querySelector('#studioBridgeDismissBtn').onclick = () => hideReturnBridgeBar();
    return bridgeBarEl;
  }

  function hideReturnBridgeBar() {
    returnBridgeState = null;
    if (typeof clearPdfEvidenceFocus === 'function') clearPdfEvidenceFocus();
    if (bridgeBarEl) bridgeBarEl.hidden = true;
  }

  function mountBridgeBarIntoOpenTarget() {
    const bar = ensureReturnBridgeBar();
    const host = ($('reader')?.open && $('reader'))
      || ($('webReader')?.open && $('webReader'))
      || ($('detail')?.open && $('detail'))
      || document.body;
    if (bar.parentElement !== host) host.prepend(bar);
    const canCapture = !!($('reader')?.open && (readingSession?.video || readingSession?.pageBox));
    bar.querySelector('#studioBridgeCaptureBtn').hidden = !canCapture;
    bar.hidden = false;
  }

  async function jumpToFullOrigin(item) {
    if (!item) return;
    const dialog = document.getElementById('researchStudioDialog');
    const msgBox = dialog?.querySelector('#studioMessages');
    returnBridgeState = {
      scrollTop: msgBox ? msgBox.scrollTop : 0,
      at: Date.now()
    };
    await window.DoNoteEvidence.openOrigin(item, () => {
      cleanupInspectorMedia();
      if (dialog?.open) dialog.close();
    });
    mountBridgeBarIntoOpenTarget();
  }

  async function resumeStudioFromReader(extraImage = null) {
    const savedScroll = returnBridgeState?.scrollTop ?? null;
    hideReturnBridgeBar();
    if (typeof clearPdfEvidenceFocus === 'function') clearPdfEvidenceFocus();
    if ($('reader')?.open && readingSession?.video) {
      try { readingSession.video.pause(); } catch {}
    }
    await window.DoNoteStudio?.open();
    const dialog = document.getElementById('researchStudioDialog');
    if (savedScroll !== null && dialog) {
      const msgBox = dialog.querySelector('#studioMessages');
      if (msgBox) msgBox.scrollTop = savedScroll;
    }
    if (extraImage) {
      window.DoNoteStudio?.attachImageDataUrl?.(extraImage.dataUrl, extraImage.name);
      dialog?.querySelector('#studioPromptInput')?.focus();
    }
  }

  async function captureActiveReaderToStudio() {
    if (!$('reader')?.open || !readingSession) {
      await resumeStudioFromReader();
      return;
    }
    let sourceCanvasOrVideo = null;
    let label = readingSession.file?.name || '阅读截图';
    if (readingSession.video) {
      sourceCanvasOrVideo = readingSession.video;
      label += `-${window.DoNoteEvidence.formatStamp(readingSession.video.currentTime).replace(/:/g, '-')}.jpg`;
    } else {
      sourceCanvasOrVideo = readingSession.pageBox?.querySelector('canvas')
        || document.querySelector(`.pdf-compare-row[data-compare-page="${readingSession.page}"] [data-source] canvas`)
        || document.querySelector('#reader canvas');
      label += `-P${readingSession.page || 1}.jpg`;
    }
    const dataUrl = captureCanvasDataUrl(sourceCanvasOrVideo);
    if (!dataUrl) {
      toast('当前画面尚未渲染就绪，请稍后再试。');
      return;
    }
    await resumeStudioFromReader({ dataUrl, name: label });
    toast('已截取当前画面并放入研究工坊提问框');
  }

  async function openStudioFromActiveReader({ captureCurrent = false } = {}) {
    const fileId = readingSession?.file?.id || '';
    if (readingSession?.video) {
      try { readingSession.video.pause(); } catch {}
    }
    let captured = null;
    if (captureCurrent && readingSession) {
      const target = readingSession.video
        || readingSession.pageBox?.querySelector('canvas')
        || document.querySelector('#reader canvas');
      const dataUrl = captureCanvasDataUrl(target);
      if (dataUrl) {
        const suffix = readingSession.video
          ? window.DoNoteEvidence.formatStamp(readingSession.video.currentTime).replace(/:/g, '-')
          : `P${readingSession.page || 1}`;
        captured = { dataUrl, name: `${readingSession.file?.name || '资料'}-${suffix}.jpg` };
      }
    }
    await window.DoNoteStudio?.open(fileId ? { addKeys: [fileId] } : {});
    if (captured) {
      window.DoNoteStudio?.attachImageDataUrl?.(captured.dataUrl, captured.name);
      toast('已将当前资料与画面带入研究工坊');
    }
  }

  function inspectCitation(item, event) {
    if (event?.shiftKey) {
      void jumpToFullOrigin(item);
      return;
    }
    void openInViewer(item);
  }

  document.addEventListener('keydown', event => {
    if (event.altKey && event.key === 'ArrowLeft' && returnBridgeState) {
      const studioOpen = document.getElementById('researchStudioDialog')?.open;
      if (!studioOpen) {
        event.preventDefault();
        void resumeStudioFromReader();
      }
    }
  });

  window.DoNoteStudioInspector = {
    inspectCitation,
    openInViewer,
    closeViewer,
    jumpToFullOrigin,
    resumeStudioFromReader,
    captureActiveReaderToStudio,
    openStudioFromActiveReader,
    cleanupInspectorMedia
  };
})();
