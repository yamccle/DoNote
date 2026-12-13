/**
 * [INPUT]: 接收 SyncClient、附件元数据、容器 DOM 与全屏切换回调，按需懒加载 ./vendor/pdfjs/pdf.mjs。
 * [OUTPUT]: 实现 DNE2 256 KiB 按块随机解密流式 PDF 阅读器（PDFDataRangeTransport）与 DNE1 缓存平滑降级。
 * [POS]: web/app 零知识 PDF 精读引擎，支持大 PDF 1 秒随机翻页、缩放、跳页与关闭释放 Worker 内存。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {
  decryptDne2Chunk,
  deriveDne2Key,
  DNE2_HEADER_BYTES,
  DNE2_TAG_BYTES,
  parseDne2Header
} from './crypto.js';
import { getCachedBlob, putCachedBlob } from './blob-cache.js';
import { escapeHtml, formatBytes } from './ui-views.js';

let pdfjsLibPromise = null;

async function loadPdfjs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const base = new URL('./vendor/pdfjs/', document.baseURI);
      const lib = await import(new URL('pdf.mjs', base).href);
      lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', base).href;
      return { lib, base };
    })().catch((err) => {
      pdfjsLibPromise = null;
      throw err;
    });
  }
  return pdfjsLibPromise;
}

export class Dne2ChunkSource {
  constructor(client, cipherSha, header, aesKey, onStats, signal = null) {
    this.client = client;
    this.cipherSha = cipherSha;
    this.header = header;
    this.aesKey = aesKey;
    this.onStats = onStats;
    this.signal = signal;
    this.chunkCache = new Map(); // chunkIdx -> Uint8Array (LRU max 48 chunks ~12 MB)
    this.inflight = new Map();
    this.fetchedBytes = DNE2_HEADER_BYTES;
  }

  async readRange(begin, end) {
    const h = this.header;
    const clampedEnd = Math.min(end, h.plainSize);
    if (begin >= clampedEnd) return new Uint8Array(0);
    const firstChunk = Math.floor(begin / h.chunkSize);
    const lastChunk = Math.floor((clampedEnd - 1) / h.chunkSize);

    const missing = [];
    for (let idx = firstChunk; idx <= lastChunk; idx++) {
      if (!this.chunkCache.has(idx) && !this.inflight.has(idx)) missing.push(idx);
    }

    if (missing.length) {
      // Group contiguous missing chunks into minimal HTTP Range requests
      const runs = [];
      for (const idx of missing) {
        const last = runs[runs.length - 1];
        if (last && last.end + 1 === idx && (idx - last.start) < 8) last.end = idx;
        else runs.push({ start: idx, end: idx });
      }
      for (const run of runs) {
        const cStart = DNE2_HEADER_BYTES + run.start * h.cipherStride;
        const lastPlainLen = run.end < h.totalChunks - 1
          ? h.chunkSize
          : Math.max(0, h.plainSize - run.end * h.chunkSize);
        const cEnd = DNE2_HEADER_BYTES + run.end * h.cipherStride + lastPlainLen + DNE2_TAG_BYTES - 1;

        const batchPromise = (async () => {
          const buf = await this.client.fetchBlobRange(this.cipherSha, cStart, cEnd, { signal: this.signal });
          this.fetchedBytes += buf.byteLength;
          this.onStats?.(this.fetchedBytes, h.plainSize);
          let offset = 0;
          for (let idx = run.start; idx <= run.end; idx++) {
            const pLen = idx < h.totalChunks - 1 ? h.chunkSize : Math.max(0, h.plainSize - idx * h.chunkSize);
            const cLen = pLen + DNE2_TAG_BYTES;
            const cipherSlice = buf.subarray(offset, offset + cLen);
            offset += cLen;
            const plainChunk = await decryptDne2Chunk(this.aesKey, h, idx, cipherSlice);
            this._putCache(idx, plainChunk);
          }
        })();
        for (let idx = run.start; idx <= run.end; idx++) {
          this.inflight.set(idx, batchPromise.finally(() => this.inflight.delete(idx)));
        }
      }
    }

    const waits = [];
    for (let idx = firstChunk; idx <= lastChunk; idx++) {
      if (this.inflight.has(idx)) waits.push(this.inflight.get(idx));
    }
    if (waits.length) await Promise.all(waits);

    const out = new Uint8Array(clampedEnd - begin);
    let outPos = 0;
    for (let idx = firstChunk; idx <= lastChunk; idx++) {
      const chunk = this.chunkCache.get(idx);
      const chunkStart = idx * h.chunkSize;
      const sliceStart = Math.max(0, begin - chunkStart);
      const sliceEnd = Math.min(chunk.length, clampedEnd - chunkStart);
      out.set(chunk.subarray(sliceStart, sliceEnd), outPos);
      outPos += sliceEnd - sliceStart;
    }
    return out;
  }

  _putCache(idx, bytes) {
    if (this.chunkCache.has(idx)) this.chunkCache.delete(idx);
    this.chunkCache.set(idx, bytes);
    while (this.chunkCache.size > 48) {
      const oldest = this.chunkCache.keys().next().value;
      this.chunkCache.delete(oldest);
    }
  }
}

export async function mountZeroKnowledgePdfReader({ container, client, att, onProgress, onToggleFullscreen, onClose, signal, preProbedHeader = null }) {
  const { lib, base } = await loadPdfjs();
  const cipherSha = String(att.e2eeBlob?.cipherSha256 || '').toLowerCase();
  const plainSha = String(att.sha256 || '').toLowerCase();
  const isCipher = /^[a-f0-9]{64}$/.test(cipherSha);

  let modeLabel = '';
  let pdfDoc = null;
  let fullBlobUrl = '';
  let statsEl = null;

  const pdfOptions = {
    isEvalSupported: false,
    useSystemFonts: true,
    cMapUrl: new URL('cmaps/', base).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', base).href,
    wasmUrl: new URL('wasm/', base).href
  };

  // 1. Try 64-byte Range probe for DNE2 chunked random-access!
  let dne2Header = preProbedHeader;
  if (!dne2Header && isCipher && !client.isDemo && typeof client.fetchBlobRange === 'function') {
    try {
      const head = await client.fetchBlobRange(cipherSha, 0, DNE2_HEADER_BYTES - 1, { signal });
      dne2Header = parseDne2Header(head);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  if (dne2Header) {
    modeLabel = 'DNE2 按块随机解密';
    const aesKey = await deriveDne2Key(client.passphrase, dne2Header.salt);
    const source = new Dne2ChunkSource(client, cipherSha, dne2Header, aesKey, (fetched, total) => {
      if (statsEl) statsEl.textContent = `DNE2 按块流式 · 已拉取 ${formatBytes(fetched)} / ${formatBytes(total)}`;
    }, signal);

    class Dne2RangeTransport extends lib.PDFDataRangeTransport {
      requestDataRange(begin, end) {
        source.readRange(begin, end)
          .then((bytes) => this.onDataRange(begin, bytes))
          .catch((err) => {
            if (err?.name === 'AbortError') return;
            console.error('[DNE2 Range]', err);
            if (statsEl) {
              statsEl.textContent = '分块拉取失败：' + (err?.message || '请检查网络或重新登录');
              statsEl.className = 'pill';
            }
          });
      }
    }
    const transport = new Dne2RangeTransport(dne2Header.plainSize, null, true);
    pdfDoc = await lib.getDocument({
      ...pdfOptions,
      range: transport,
      length: dne2Header.plainSize,
      rangeChunkSize: dne2Header.chunkSize,
      disableAutoFetch: true,
      disableStream: true
    }).promise;
  } else {
    // 2. Fallback for legacy DNE1 (or plaintext) with IndexedDB LRU cache!
    const cacheKey = (plainSha || cipherSha) ? `blob:${plainSha || cipherSha}` : '';
    let blob = cacheKey ? await getCachedBlob(cacheKey) : null;
    if (blob) {
      modeLabel = 'DNE1 本地缓存秒开';
    } else {
      modeLabel = isCipher ? 'DNE1 已解密（已缓存）' : '明文 PDF';
      blob = await client.fetchAttachmentBlob(att, onProgress, { signal });
      if (cacheKey) await putCachedBlob(cacheKey, blob);
    }
    fullBlobUrl = URL.createObjectURL(blob);
    const data = new Uint8Array(await blob.arrayBuffer());
    pdfDoc = await lib.getDocument({ ...pdfOptions, data }).promise;
  }

  // 3. Render clean interactive PDF viewer stage
  let currentPage = 1;
  let scale = 1.25;
  let renderTask = null;

  container.innerHTML = `
    <div class="att-viewer" id="pdfStageBox">
      <div class="att-viewer-head" style="flex-wrap:wrap;gap:8px">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(att.name || 'document.pdf')}</strong>
          <span id="pdfModeBadge" class="pill accent">${escapeHtml(modeLabel)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary" id="pdfPrevBtn" style="padding:4px 9px;font-size:0.78rem">上一页</button>
          <span style="font-family:var(--font-mono);font-size:0.8rem">
            <input id="pdfPageInput" type="number" min="1" max="${pdfDoc.numPages}" value="1" style="width:52px;padding:3px 6px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);text-align:center" />
            / ${pdfDoc.numPages}
          </span>
          <button type="button" class="btn btn-secondary" id="pdfNextBtn" style="padding:4px 9px;font-size:0.78rem">下一页</button>
          <select id="pdfZoomSelect" class="select" style="width:auto;padding:4px 8px;font-size:0.78rem" aria-label="缩放比例">
            <option value="0.85">85%</option>
            <option value="1">100%</option>
            <option value="1.25" selected>125%</option>
            <option value="1.5">150%</option>
            <option value="1.85">185%</option>
          </select>
          <button type="button" class="btn btn-secondary" id="pdfFocusBtn" style="padding:4px 9px;font-size:0.78rem">专注宽屏</button>
          ${fullBlobUrl ? `<button type="button" class="btn btn-secondary" id="pdfNewWinBtn" style="padding:4px 9px;font-size:0.78rem">新窗口打开</button>` : ''}
          ${fullBlobUrl
            ? `<a class="btn btn-primary" href="${fullBlobUrl}" download="${escapeHtml(att.name || 'document.pdf')}" style="padding:4px 9px;font-size:0.78rem">保存</a>`
            : `<button type="button" class="btn btn-primary" id="pdfDne2SaveBtn" style="padding:4px 9px;font-size:0.78rem">保存原文件</button>`}
          ${onClose ? `<button type="button" class="btn btn-ghost" id="pdfCloseBtn" style="padding:4px 8px;font-size:0.78rem">收起</button>` : ''}
        </div>
      </div>
      <div id="pdfCanvasWrap" style="padding:18px;overflow:auto;max-height:78vh;display:grid;place-items:start center;background:var(--paper)">
        <canvas id="pdfCanvas" style="box-shadow:0 8px 28px rgba(0,0,0,0.14);border-radius:4px;background:#ffffff;max-width:100%;height:auto"></canvas>
      </div>
    </div>`;

  statsEl = container.querySelector('#pdfModeBadge');
  const canvas = container.querySelector('#pdfCanvas');
  const ctx = canvas.getContext('2d');
  const pageInput = container.querySelector('#pdfPageInput');
  const prevBtn = container.querySelector('#pdfPrevBtn');
  const nextBtn = container.querySelector('#pdfNextBtn');
  const zoomSel = container.querySelector('#pdfZoomSelect');

  const renderPage = async (num) => {
    const target = Math.max(1, Math.min(pdfDoc.numPages, Number(num) || 1));
    currentPage = target;
    pageInput.value = String(target);
    prevBtn.disabled = target <= 1;
    nextBtn.disabled = target >= pdfDoc.numPages;

    if (renderTask) {
      try { renderTask.cancel(); } catch {}
    }
    const page = await pdfDoc.getPage(target);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale });
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = 'auto';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderTask = page.render({ canvasContext: ctx, viewport });
    try { await renderTask.promise; } catch {}
  };

  const hasBlockingModal = () => ['spotlightModal', 'storageModal', 'deleteModal', 'viewerLightboxModal']
    .some((id) => { const el = document.getElementById(id); return el && !el.hidden; });
  const onKeyDown = (ev) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (ev.altKey || ev.ctrlKey || ev.metaKey || hasBlockingModal()) return;
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown') {
      if (currentPage < pdfDoc.numPages) { ev.preventDefault(); void renderPage(currentPage + 1); }
    } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
      if (currentPage > 1) { ev.preventDefault(); void renderPage(currentPage - 1); }
    }
  };
  document.addEventListener('keydown', onKeyDown);

  prevBtn.addEventListener('click', () => renderPage(currentPage - 1));
  nextBtn.addEventListener('click', () => renderPage(currentPage + 1));
  pageInput.addEventListener('change', () => renderPage(pageInput.value));
  zoomSel.addEventListener('change', () => { scale = Number(zoomSel.value) || 1.25; renderPage(currentPage); });
  container.querySelector('#pdfFocusBtn')?.addEventListener('click', () => onToggleFullscreen?.());
  container.querySelector('#pdfCloseBtn')?.addEventListener('click', () => onClose?.());
  container.querySelector('#pdfNewWinBtn')?.addEventListener('click', () => {
    if (fullBlobUrl) window.open(fullBlobUrl, '_blank');
  });
  container.querySelector('#pdfDne2SaveBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '解密下载中…';
    try {
      const blob = await client.fetchAttachmentBlob(att, (loaded, total) => {
        if (total > 0) btn.textContent = `下载 ${Math.min(100, Math.round((loaded / total) * 100))}%`;
      });
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = att.name || 'document.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(dlUrl); } catch {} }, 60_000);
    } catch (err) {
      if (statsEl) statsEl.textContent = err?.message || '解密下载失败';
    } finally {
      btn.disabled = false;
      btn.textContent = '保存原文件';
    }
  });

  await renderPage(1);

  return {
    numPages: pdfDoc.numPages,
    mode: dne2Header ? 'dne2-range' : 'dne1-cached',
    renderPage,
    destroy() {
      document.removeEventListener('keydown', onKeyDown);
      if (renderTask) { try { renderTask.cancel(); } catch {} }
      if (pdfDoc) { try { pdfDoc.destroy(); } catch {} }
      if (fullBlobUrl) { try { URL.revokeObjectURL(fullBlobUrl); } catch {} }
    }
  };
}
