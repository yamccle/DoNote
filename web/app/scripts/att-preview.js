/**
 * [INPUT]: 接收 SyncClient、当前记录与附件元数据，依赖 blob-cache.js、crypto.js、media-stream.js、md-resources.js、pdf-reader.js 与 pptx-reader.js。
 * [OUTPUT]: 导出 openAttachmentIntoSlot 防竞态附件预览引擎，并透传媒体流控制与 Markdown/离线网页资源解析能力。
 * [POS]: web/app 附件解密预览统一调度层，瘦身重构后严格控制在 450 行以内。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { getCachedBlob } from './blob-cache.js';
import { DNE2_HEADER_BYTES, parseDne2Header } from './crypto.js';
import {
  abortActivePreview,
  clearActiveAbortController,
  mountDne2MediaStream,
  revokeActiveMediaStream,
  setActiveAbortController
} from './media-stream.js';
import {
  attCacheKey,
  decryptAllRecordImages,
  getDecryptedAttachment,
  hydrateMarkdownResources,
  hydrateWebArticleAssets,
  isImageAttachment,
  openFullscreenViewer,
  openInNewWindowOrLightbox,
  sanitizeWebArticleFragment
} from './md-resources.js';
import { mountZeroKnowledgePdfReader } from './pdf-reader.js';
import { mountZeroKnowledgePptxReader } from './pptx-reader.js';
import { escapeHtml, formatBytes, renderMarkdownInto } from './ui-views.js';

export {
  abortActivePreview,
  attCacheKey,
  decryptAllRecordImages,
  getDecryptedAttachment,
  hydrateMarkdownResources,
  hydrateWebArticleAssets,
  openFullscreenViewer,
  revokeActiveMediaStream,
  sanitizeWebArticleFragment
};

const LARGE_DNE1_WARN_BYTES = 20 * 1024 * 1024;
let previewSeq = 0;

function formatDurationSec(sec) {
  const s = Math.max(1, Math.round(sec));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m} 分 ${rem} 秒` : `${m} 分钟`;
}

export async function openAttachmentIntoSlot({
  rec,
  att,
  slot,
  triggerBtn,
  state,
  destroyActivePdfReader,
  setActivePdfReader,
  onToggleFullscreen,
  onInspectorRefresh,
  onNavigateMd,
  showToast,
  skipLargeWarn = false
}) {
  if (!slot || !att || !state.client) return;
  const key = attCacheKey(att);
  const mime = String(att.mime || '').toLowerCase();
  const lower = String(att.name || '').toLowerCase();

  if (state.activeAttKey === key && slot.dataset.activeAttKey === key && slot.firstElementChild) {
    slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const box = slot.querySelector('.att-viewer');
    if (box) {
      box.classList.remove('att-viewer-flash');
      void box.offsetWidth;
      box.classList.add('att-viewer-flash');
    }
    showToast(`已定位至正在预览的附件：${att.name}`);
    return;
  }

  abortActivePreview();
  const mySeq = ++previewSeq;
  const ctrl = new AbortController();
  setActiveAbortController(ctrl);

  const isPdf = mime.includes('pdf') || lower.endsWith('.pdf');
  const isPptx = /\.pptx?$/i.test(lower) || mime.includes('presentation') || mime.includes('powerpoint');
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(lower);
  const isAudio = mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower);
  const isWebHtml = (att.webRole === 'article' || att.webRole === 'snapshot') && (mime.includes('html') || lower.endsWith('.html'));
  const cipherSha = String(att.e2eeBlob?.cipherSha256 || '').toLowerCase();
  const plainSha = String(att.sha256 || '').toLowerCase();
  const isCipher = /^[a-f0-9]{64}$/.test(cipherSha);
  const idbKey = (plainSha || cipherSha) ? `blob:${plainSha || cipherSha}` : '';

  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = '探测文件中…';
  }

  let dne2Header = null;
  let hasLocalCache = state.blobUrls.has(key);
  if (!hasLocalCache && !state.client.isDemo && idbKey) {
    try { hasLocalCache = Boolean(await getCachedBlob(idbKey)); } catch {}
  }
  if (!hasLocalCache && isCipher && !state.client.isDemo && typeof state.client.fetchBlobRange === 'function') {
    try {
      const head = await state.client.fetchBlobRange(cipherSha, 0, DNE2_HEADER_BYTES - 1, { signal: ctrl.signal });
      dne2Header = parseDne2Header(head);
    } catch (err) {
      if (err?.name === 'AbortError' || mySeq !== previewSeq) return;
    }
  }
  if (mySeq !== previewSeq) return;

  const estBytes = Number(att.size || 0);
  if (!skipLargeWarn && !hasLocalCache && !dne2Header && isCipher && estBytes >= LARGE_DNE1_WARN_BYTES) {
    const estSecAt3Mbps = Math.round(estBytes / (375 * 1024));
    slot.innerHTML = `
      <div class="att-viewer att-viewer-flash">
        <div class="att-viewer-head">
          <strong>${escapeHtml(att.name)} · 旧版 DNE1 整块加密（${formatBytes(estBytes)}）</strong>
          <button type="button" id="preflightCancelBtn" class="btn btn-ghost" style="padding:4px 8px;font-size:0.78rem">取消</button>
        </div>
        <div class="dl-preflight-card">
          <p style="margin:0 0 8px;font-weight:620;color:var(--ink)">此文件目前为旧版 DNE1 整块加密，需先完整下载密文后方可本机解密。</p>
          <p style="margin:0 0 14px;font-size:0.84rem;color:var(--muted)">
            文件体积 <strong>${formatBytes(estBytes)}</strong> · 在 3 Mbps 带宽下预计需约 <strong>${formatDurationSec(estSecAt3Mbps)}</strong>（完成后自动写入浏览器缓存，下次秒开）。
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" id="preflightProceedBtn" class="btn btn-primary">继续下载并本地缓存</button>
            <button type="button" id="preflightCloseBtn" class="btn btn-secondary">暂不加载</button>
          </div>
        </div>
      </div>`;
    slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (triggerBtn && triggerBtn.isConnected) triggerBtn.disabled = false;
    onInspectorRefresh?.();
    slot.querySelector('#preflightProceedBtn')?.addEventListener('click', () => {
      openAttachmentIntoSlot({
        rec, att, slot, triggerBtn, state, destroyActivePdfReader, setActivePdfReader,
        onToggleFullscreen, onInspectorRefresh, onNavigateMd, showToast, skipLargeWarn: true
      });
    });
    const cancelFn = () => { slot.innerHTML = ''; slot.dataset.activeAttKey = ''; state.activeAttKey = ''; onInspectorRefresh?.(); };
    slot.querySelector('#preflightCancelBtn')?.addEventListener('click', cancelFn);
    slot.querySelector('#preflightCloseBtn')?.addEventListener('click', cancelFn);
    return;
  }

  const startedAt = Date.now();
  slot.innerHTML = `
    <div class="att-viewer">
      <div class="att-viewer-head">
        <strong id="dlTitleText">${escapeHtml(att.name)} · ${dne2Header ? '正在建立 DNE2 流式通道…' : '正在拉取密文…'}</strong>
        <button type="button" id="dlCancelBtn" class="btn btn-danger" style="padding:4px 10px;font-size:0.78rem">取消加载</button>
      </div>
      <div class="dl-progress-card">
        <div class="dl-progress-row">
          <span id="dlStageText">准备拉取加密数据块…</span>
          <strong id="dlPctText" style="font-family:var(--font-mono)">0%</strong>
        </div>
        <div class="dl-progress-track"><div id="dlProgressFill" class="dl-progress-fill" style="width:0%"></div></div>
        <div id="dlStatsText" class="dl-stats-text">本机 WebCrypto AES-256-GCM 零知识解密，下载完成后自动缓存。</div>
      </div>
    </div>`;
  slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
  slot.querySelector('#dlCancelBtn')?.addEventListener('click', () => {
    ctrl.abort();
    slot.innerHTML = '';
    slot.dataset.activeAttKey = '';
    state.activeAttKey = '';
    showToast(`已取消加载：${att.name}`);
    onInspectorRefresh?.();
  });

  let lastUiUpdate = 0;
  const updateProgressUi = (loaded, total, stage = 'download') => {
    if (mySeq !== previewSeq) return;
    const now = Date.now();
    if (stage === 'download' && now - lastUiUpdate < 120 && loaded < total) return;
    lastUiUpdate = now;
    const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    const bps = loaded / Math.max(0.2, (now - startedAt) / 1000);
    const etaSec = (total > loaded && bps > 1024) ? (total - loaded) / bps : 0;
    const stageEl = slot.querySelector('#dlStageText');
    const pctEl = slot.querySelector('#dlPctText');
    const fillEl = slot.querySelector('#dlProgressFill');
    const statsEl = slot.querySelector('#dlStatsText');
    if (stage === 'decrypt') {
      if (stageEl) stageEl.textContent = '下载完成 · 正在本机 AES-256-GCM 解密…';
      if (pctEl) pctEl.textContent = '99%';
      if (fillEl) fillEl.style.width = '99%';
      if (triggerBtn) triggerBtn.textContent = '本机解密中…';
    } else if (stage === 'verify') {
      if (stageEl) stageEl.textContent = '正在校验 SHA-256 完整性指纹…';
      if (pctEl) pctEl.textContent = '100%';
      if (fillEl) fillEl.style.width = '100%';
      if (triggerBtn) triggerBtn.textContent = '校验指纹中…';
    } else {
      if (stageEl) stageEl.textContent = `下载密文中 · ${formatBytes(loaded)} / ${formatBytes(total || estBytes)}`;
      if (pctEl) pctEl.textContent = `${pct}%`;
      if (fillEl) fillEl.style.width = `${pct}%`;
      if (statsEl) statsEl.textContent = `实时速率 ${formatBytes(bps)}/s${etaSec > 0 ? ` · 预计剩余 ${formatDurationSec(etaSec)}` : ''} · 完成后自动缓存下次秒开`;
      if (triggerBtn) triggerBtn.textContent = `下载中 ${pct}%`;
    }
  };

  try {
    destroyActivePdfReader();

    if (isPdf) {
      const reader = await mountZeroKnowledgePdfReader({
        container: slot, client: state.client, att, signal: ctrl.signal, preProbedHeader: dne2Header,
        onProgress: updateProgressUi, onToggleFullscreen,
        onClose: () => {
          destroyActivePdfReader();
          slot.innerHTML = '';
          slot.dataset.activeAttKey = '';
          state.activeAttKey = '';
          onInspectorRefresh?.();
        }
      });
      if (mySeq !== previewSeq) { reader.destroy(); return; }
      setActivePdfReader(reader);
      state.activeAttKey = key;
      state.unlockedAttKeys.add(key);
      slot.dataset.activeAttKey = key;
      onInspectorRefresh?.();
      slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      showToast(reader.mode === 'dne2-range' ? `已开启 DNE2 按块流式阅读（${reader.numPages} 页）` : `已解密打开 PDF（${reader.numPages} 页）`);
      return;
    }

    if (dne2Header && (isVideo || isAudio)) {
      let mediaStatsEl = null;
      const streamUrl = await mountDne2MediaStream({
        att, client: state.client, cipherSha, dne2Header,
        mime: att.mime || (isVideo ? 'video/mp4' : 'audio/mpeg'),
        signal: ctrl.signal,
        onStats: (fetched, total) => {
          if (mediaStatsEl) mediaStatsEl.textContent = `DNE2 按块流式 · 已拉取 ${formatBytes(fetched)} / ${formatBytes(total)}`;
        }
      });
      if (mySeq !== previewSeq) return;
      if (streamUrl) {
        const tagHtml = isVideo
          ? `<video id="dne2MediaEl" src="${streamUrl}" controls playsinline preload="metadata"></video>`
          : `<audio id="dne2MediaEl" src="${streamUrl}" controls preload="metadata" style="width:100%"></audio>`;
        slot.innerHTML = `
          <div class="att-viewer att-viewer-flash">
            <div class="att-viewer-head" style="flex-wrap:wrap;gap:8px">
              <div style="display:flex;align-items:center;gap:8px;min-width:0">
                <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(att.name)}</strong>
                <span id="dne2MediaBadge" class="pill accent">DNE2 按块流式播放</span>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" id="dne2MediaDownloadBtn" class="btn btn-secondary" style="padding:4px 9px;font-size:0.78rem">保存原文件</button>
                <button type="button" id="attCloseViewerBtn" class="btn btn-ghost" style="padding:4px 8px;font-size:0.78rem">收起</button>
              </div>
            </div>
            <div class="att-viewer-media">${tagHtml}</div>
          </div>`;
        mediaStatsEl = slot.querySelector('#dne2MediaBadge');
        state.activeAttKey = key;
        state.unlockedAttKeys.add(key);
        slot.dataset.activeAttKey = key;
        slot.querySelector('#dne2MediaDownloadBtn')?.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = '解密下载中…';
          try {
            const blob = await state.client.fetchAttachmentBlob(att, (loaded, total) => {
              if (total > 0) btn.textContent = `下载 ${Math.min(100, Math.round((loaded / total) * 100))}%`;
            });
            const dlUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = dlUrl;
            a.download = att.name || 'media';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => { try { URL.revokeObjectURL(dlUrl); } catch {} }, 60_000);
            showToast(`已解密保存：${att.name}`);
          } catch (err) {
            showToast(err?.message || '解密下载失败');
          } finally {
            btn.disabled = false;
            btn.textContent = '保存原文件';
          }
        });
        slot.querySelector('#attCloseViewerBtn')?.addEventListener('click', () => {
          revokeActiveMediaStream();
          slot.innerHTML = '';
          slot.dataset.activeAttKey = '';
          state.activeAttKey = '';
          onInspectorRefresh?.();
        });
        onInspectorRefresh?.();
        slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
        showToast(`已开启 DNE2 按块流式播放：${att.name}`);
        return;
      }
    }

    const { blob, url, fromCache } = await getDecryptedAttachment(state.client, att, state, updateProgressUi, { signal: ctrl.signal });
    if (mySeq !== previewSeq) return;

    if (isPptx) {
      const pptReader = await mountZeroKnowledgePptxReader({
        container: slot, blob, blobUrl: url, att, fromCache, onToggleFullscreen,
        onOpenImageLightbox: (imgSrc, titleText) => openFullscreenViewer({ title: titleText || att.name, mediaUrl: imgSrc, mediaKind: 'image' }),
        onClose: () => {
          destroyActivePdfReader();
          slot.innerHTML = '';
          slot.dataset.activeAttKey = '';
          state.activeAttKey = '';
          onInspectorRefresh?.();
        }
      });
      if (mySeq !== previewSeq) { pptReader.destroy(); return; }
      setActivePdfReader(pptReader);
      state.activeAttKey = key;
      slot.dataset.activeAttKey = key;
      onInspectorRefresh?.();
      slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      showToast(`已解密并渲染 PPT（共 ${pptReader.numSlides} 页）`);
      return;
    }

    const resolvedMime = String(att.mime || blob.type || '').toLowerCase();
    let bodyHtml = '';
    let isMd = false;
    let mediaKind = '';
    if (isWebHtml) {
      bodyHtml = '<div id="attWebBody" class="att-viewer-md md-body web-article-body"></div>';
    } else if (resolvedMime.includes('markdown') || lower.endsWith('.md') || resolvedMime.startsWith('text/')) {
      isMd = true;
      bodyHtml = '<div id="attMdBody" class="att-viewer-md md-body"></div>';
    } else if (resolvedMime.startsWith('image/') || isImageAttachment(att)) {
      mediaKind = 'image';
      bodyHtml = `<div class="att-viewer-media"><img id="attPreviewImg" class="md-zoomable-img" src="${url}" alt="${escapeHtml(att.name)}" title="点击全屏放大" /></div>`;
    } else if (resolvedMime.startsWith('video/')) {
      mediaKind = 'video';
      bodyHtml = `<div class="att-viewer-media"><video src="${url}" controls playsinline></video></div>`;
    } else if (resolvedMime.startsWith('audio/')) {
      mediaKind = 'audio';
      bodyHtml = `<div class="att-viewer-media"><audio src="${url}" controls style="width:100%"></audio></div>`;
    } else {
      bodyHtml = `<div style="padding:28px;text-align:center;color:var(--muted)">已于本地完成解密与 SHA-256 校验（${formatBytes(blob.size)}），可点击右上角下载查看。</div>`;
    }

    slot.innerHTML = `
      <div class="att-viewer att-viewer-flash">
        <div class="att-viewer-head">
          <div style="display:flex;align-items:center;gap:8px;min-width:0">
            <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(att.name)}</strong>
            <span class="pill accent">${fromCache ? '本地缓存秒开' : '本地已解密'}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${(isMd || mediaKind) ? '<button type="button" id="attFullscreenBtn" class="btn btn-secondary" style="padding:4px 10px;font-size:0.78rem">全屏阅读</button>' : ''}
            ${(isMd || mediaKind) ? '<button type="button" id="attNewWinBtn" class="btn btn-secondary" style="padding:4px 10px;font-size:0.78rem">新窗口打开</button>' : ''}
            <a class="btn btn-primary" href="${url}" download="${escapeHtml(att.name || 'file')}" style="padding:4px 10px;font-size:0.78rem">下载原文件</a>
            <button type="button" id="attCloseViewerBtn" class="btn btn-ghost" style="padding:4px 8px;font-size:0.78rem" title="收起预览">收起</button>
          </div>
        </div>
        ${bodyHtml}
      </div>`;

    state.activeAttKey = key;
    slot.dataset.activeAttKey = key;

    let renderedMdEl = null;
    if (isWebHtml) {
      const target = slot.querySelector('#attWebBody');
      const rawHtml = await blob.text();
      const tpl = sanitizeWebArticleFragment(rawHtml);
      target.innerHTML = '';
      target.appendChild(tpl.content);
      const { unlockedCount } = await hydrateWebArticleAssets(target, { rec, state, onUnlocked: () => onInspectorRefresh?.() });
      showToast(unlockedCount > 0 ? `已解密离线网页并联动解锁 ${unlockedCount} 张配图` : `已解密打开：${att.name}`);
    } else if (isMd) {
      renderedMdEl = slot.querySelector('#attMdBody');
      renderMarkdownInto(renderedMdEl, await blob.text());
      const { unlockedCount } = await hydrateMarkdownResources(renderedMdEl, {
        ownerRecord: rec, ownerSourcePath: att.sourcePath || '', currentAttId: att.id || '',
        state, onUnlocked: () => onInspectorRefresh?.(), onNavigateMd
      });
      showToast(unlockedCount > 0 ? `已解密 ${att.name}，并自动联动解锁 ${unlockedCount} 张嵌套配图` : `已解密并校验：${att.name}`);
    } else {
      slot.querySelector('#attPreviewImg')?.addEventListener('click', () => {
        openFullscreenViewer({ title: att.name, mediaUrl: url, mediaKind: 'image', downloadName: att.name, downloadUrl: url });
      });
      showToast(`已解密并校验：${att.name}`);
    }

    slot.querySelector('#attFullscreenBtn')?.addEventListener('click', () => {
      if (isMd && renderedMdEl) {
        openFullscreenViewer({ title: att.name, html: renderedMdEl.innerHTML, downloadName: att.name, downloadUrl: url, ownerRecord: rec, ownerSourcePath: att.sourcePath || '', state });
      } else {
        openFullscreenViewer({ title: att.name, mediaUrl: url, mediaKind, downloadName: att.name, downloadUrl: url });
      }
    });
    slot.querySelector('#attNewWinBtn')?.addEventListener('click', () => {
      openInNewWindowOrLightbox({
        title: att.name, isMd, renderedEl: renderedMdEl, blobUrl: url, mediaKind,
        downloadName: att.name, ownerRecord: rec, ownerSourcePath: att.sourcePath || '', state, showToast
      });
    });
    slot.querySelector('#attCloseViewerBtn')?.addEventListener('click', () => {
      slot.innerHTML = '';
      slot.dataset.activeAttKey = '';
      state.activeAttKey = '';
      onInspectorRefresh?.();
    });

    onInspectorRefresh?.();
    slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    if (err?.name === 'AbortError' || mySeq !== previewSeq) return;
    slot.innerHTML = `
      <div class="att-viewer">
        <div class="att-viewer-head"><strong>${escapeHtml(att.name)} · 解密失败</strong></div>
        <div style="padding:20px;color:var(--danger);font-size:0.86rem">${escapeHtml(err?.message || '附件解密失败')}</div>
      </div>`;
    showToast(err?.message || '附件解密失败');
  } finally {
    clearActiveAbortController(ctrl);
    if (triggerBtn && triggerBtn.isConnected) triggerBtn.disabled = false;
    onInspectorRefresh?.();
  }
}
