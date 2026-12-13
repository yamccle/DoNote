/**
 * [INPUT]: 接收 SyncClient、当前记录、全局记录池与附件元数据，依赖 blob-cache.js、pdf-reader.js 与 ui-views.js。
 * [OUTPUT]: 提供 Markdown 内嵌相对路径图片一键并发解密、本地 .md 内链跳转、新窗口/全屏预览兜底与防竞态附件预览引擎。
 * [POS]: web/app 附件解密预览与媒体灯箱模块，与 app.js 状态管理解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { getCachedBlob, putCachedBlob } from './blob-cache.js';
import { deriveDne2Key, DNE2_HEADER_BYTES, parseDne2Header } from './crypto.js';
import { Dne2ChunkSource, mountZeroKnowledgePdfReader } from './pdf-reader.js';
import { mountZeroKnowledgePptxReader } from './pptx-reader.js';
import { escapeHtml, formatBytes, renderMarkdownInto } from './ui-views.js';

const LARGE_DNE1_WARN_BYTES = 20 * 1024 * 1024; // >= 20 MiB 的旧版 DNE1 弹预警确认
let previewSeq = 0;
let activeAbortCtrl = null;
let activeMediaStream = null; // { streamId, port, sw, source, plainSize, mime, pingTimer }
let swRegPromise = null;
let swRebindWired = false;

function registerStreamPortOnSw(sw, streamId, source, plainSize, mime) {
  const channel = new MessageChannel();
  channel.port1.onmessage = async (ev) => {
    const msg = ev.data || {};
    if (msg.type !== 'read-range') return;
    try {
      const bytes = await source.readRange(msg.start, msg.end);
      const copy = bytes.slice();
      channel.port1.postMessage({ reqId: msg.reqId, buffer: copy.buffer }, [copy.buffer]);
    } catch (err) {
      channel.port1.postMessage({ reqId: msg.reqId, error: err?.message || '分块解密失败' });
    }
  };
  sw.postMessage({ type: 'register-dne2-stream', streamId, plainSize, mime }, [channel.port2]);
  return channel.port1;
}

function wireSwRebindListener() {
  if (swRebindWired || !('serviceWorker' in navigator)) return;
  swRebindWired = true;
  navigator.serviceWorker.addEventListener('message', (ev) => {
    const msg = ev.data || {};
    if (msg.type !== 'rebind-dne2-stream' || !msg.streamId) return;
    if (!activeMediaStream || activeMediaStream.streamId !== msg.streamId) return;
    const sw = navigator.serviceWorker.controller || activeMediaStream.sw;
    if (!sw) return;
    try { activeMediaStream.port?.close(); } catch {}
    activeMediaStream.sw = sw;
    activeMediaStream.port = registerStreamPortOnSw(
      sw,
      activeMediaStream.streamId,
      activeMediaStream.source,
      activeMediaStream.plainSize,
      activeMediaStream.mime
    );
  });
}

async function ensureDne2ServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  wireSwRebindListener();
  if (!swRegPromise) {
    swRegPromise = (async () => {
      const reg = await navigator.serviceWorker.register('./sw-dne2.js', { scope: './' });
      await navigator.serviceWorker.ready;
      const sw = navigator.serviceWorker.controller || reg.active || reg.waiting || reg.installing;
      if (!navigator.serviceWorker.controller && sw) {
        // Wait briefly for clients.claim() on first install
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 1500);
          navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      return navigator.serviceWorker.controller || reg.active || null;
    })().catch(() => {
      swRegPromise = null;
      return null;
    });
  }
  return swRegPromise;
}

export function revokeActiveMediaStream() {
  if (!activeMediaStream) return;
  const { streamId, port, sw, pingTimer } = activeMediaStream;
  activeMediaStream = null;
  if (pingTimer) clearInterval(pingTimer);
  try { sw?.postMessage({ type: 'revoke-dne2-stream', streamId }); } catch {}
  try { port?.close(); } catch {}
}

export function abortActivePreview(wipeAllSwStreams = false) {
  if (activeAbortCtrl) {
    try { activeAbortCtrl.abort(); } catch {}
    activeAbortCtrl = null;
  }
  revokeActiveMediaStream();
  if (wipeAllSwStreams && navigator.serviceWorker?.controller) {
    try { navigator.serviceWorker.controller.postMessage({ type: 'revoke-all-dne2-streams' }); } catch {}
  }
}

function formatDurationSec(sec) {
  const s = Math.max(1, Math.round(sec));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m} 分 ${rem} 秒` : `${m} 分钟`;
}

async function mountDne2MediaStream({ att, client, cipherSha, dne2Header, mime, signal, onStats }) {
  const sw = await ensureDne2ServiceWorker();
  if (!sw) return null;
  revokeActiveMediaStream();

  const aesKey = await deriveDne2Key(client.passphrase, dne2Header.salt);
  const source = new Dne2ChunkSource(client, cipherSha, dne2Header, aesKey, onStats, signal);
  const streamId = crypto.randomUUID();

  const readyPromise = new Promise((resolve) => {
    const timer = setTimeout(resolve, 600);
    const handler = (ev) => {
      if (ev.data?.type === 'dne2-stream-ready' && ev.data?.streamId === streamId) {
        clearTimeout(timer);
        navigator.serviceWorker.removeEventListener('message', handler);
        resolve();
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
  });

  const port = registerStreamPortOnSw(sw, streamId, source, dne2Header.plainSize, mime);
  await readyPromise;

  // Keep Service Worker warm during video pause/playback so idle eviction doesn't drop stream state
  const pingTimer = setInterval(() => {
    try { (navigator.serviceWorker.controller || sw)?.postMessage({ type: 'dne2-ping' }); } catch {}
  }, 20_000);

  activeMediaStream = { streamId, port, sw, source, plainSize: dne2Header.plainSize, mime, pingTimer };
  return `./__dne2_stream__/${streamId}/${encodeURIComponent(att.name || 'media')}`;
}

export function attCacheKey(att) {
  return String(att?.id || att?.sha256 || att?.e2eeBlob?.cipherSha256 || att?.name || '');
}

export function normalizeDocPath(raw) {
  let value = String(raw || '').trim();
  try { value = decodeURIComponent(value); } catch {}
  value = value.replace(/\\/g, '/').split(/[?#]/)[0].replace(/^\.\//, '');
  const parts = [];
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

export function docBasename(path) {
  return String(path || '').split('/').filter(Boolean).pop() || '';
}

function resolveRelativePath(ownerSourcePath, refPath) {
  const cleanRef = normalizeDocPath(refPath);
  const owner = normalizeDocPath(ownerSourcePath);
  if (!owner || !owner.includes('/') || !refPath) return cleanRef;
  if (/^\//.test(String(refPath))) return cleanRef;
  const dir = owner.split('/').slice(0, -1).join('/');
  return normalizeDocPath(dir ? `${dir}/${refPath}` : refPath);
}

export function isImageAttachment(att) {
  return /^image\//i.test(att?.mime || '') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(att?.name || '');
}

export function isMarkdownAttachment(att) {
  return /\.(md|markdown)$/i.test(att?.name || '') || /markdown/i.test(att?.mime || '');
}

function sourcePathMatches(attSourcePath, target) {
  const sp = normalizeDocPath(attSourcePath).toLowerCase();
  const want = normalizeDocPath(target).toLowerCase();
  if (!sp || !want) return false;
  return sp === want || sp.endsWith('/' + want);
}

export function findImageAttachmentForRef(refPath, ownerRecord, ownerSourcePath, allRecords) {
  const resolved = ownerSourcePath ? resolveRelativePath(ownerSourcePath, refPath) : normalizeDocPath(refPath);
  const wantExact = normalizeDocPath(resolved).toLowerCase();
  const base = docBasename(refPath).toLowerCase();
  if (!base) return null;

  // 1. Exact sourcePath match across library
  if (wantExact.includes('/')) {
    for (const rec of allRecords) {
      for (const att of rec.attachments || []) {
        if (isImageAttachment(att) && normalizeDocPath(att.sourcePath).toLowerCase() === wantExact) {
          return { record: rec, att };
        }
      }
    }
  }
  // 2. Current record attachments (companion images)
  if (ownerRecord) {
    const own = (ownerRecord.attachments || []).find((a) =>
      isImageAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || String(a.name || '').toLowerCase() === base)
    );
    if (own) return { record: ownerRecord, att: own };
  }
  // 3. Same-folder sibling records
  if (ownerRecord?.folderId) {
    for (const rec of allRecords) {
      if (rec.id === ownerRecord.id || rec.folderId !== ownerRecord.folderId) continue;
      const hit = (rec.attachments || []).find((a) =>
        isImageAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || String(a.name || '').toLowerCase() === base)
      );
      if (hit) return { record: rec, att: hit };
    }
  }
  // 4. Cross-record sourcePath suffix match
  if (wantExact.includes('/')) {
    for (const rec of allRecords) {
      for (const att of rec.attachments || []) {
        if (isImageAttachment(att) && sourcePathMatches(att.sourcePath, resolved)) {
          return { record: rec, att };
        }
      }
    }
  }
  // 5. Unique filename fallback across library
  const hits = [];
  for (const rec of allRecords) {
    const hit = (rec.attachments || []).find((a) => isImageAttachment(a) && String(a.name || '').toLowerCase() === base);
    if (hit) hits.push({ record: rec, att: hit });
  }
  return hits.length === 1 ? hits[0] : null;
}

function findMdTargetForRef(refPath, ownerRecord, ownerSourcePath, allRecords, currentAttId) {
  const resolved = ownerSourcePath ? resolveRelativePath(ownerSourcePath, refPath) : normalizeDocPath(refPath);
  const wantExact = normalizeDocPath(resolved).toLowerCase();
  const base = docBasename(refPath).toLowerCase();
  if (!base) return null;

  if (wantExact.includes('/')) {
    for (const rec of allRecords) {
      for (const att of rec.attachments || []) {
        if (isMarkdownAttachment(att) && normalizeDocPath(att.sourcePath).toLowerCase() === wantExact) {
          return { record: rec, att };
        }
      }
    }
  }
  if (ownerRecord) {
    const own = (ownerRecord.attachments || []).find((a) =>
      isMarkdownAttachment(a) && a.id !== currentAttId
      && (sourcePathMatches(a.sourcePath, resolved) || String(a.name || '').toLowerCase() === base)
    );
    if (own) return { record: ownerRecord, att: own };
  }
  const sameFolder = ownerRecord?.folderId
    ? allRecords.filter((r) => r.id !== ownerRecord.id && r.folderId === ownerRecord.folderId)
    : [];
  for (const rec of sameFolder) {
    const hit = (rec.attachments || []).find((a) =>
      isMarkdownAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || String(a.name || '').toLowerCase() === base)
    );
    if (hit) return { record: rec, att: hit };
  }
  const stem = base.replace(/\.(md|markdown)$/i, '');
  const byTitle = sameFolder.find((r) => String(r.title || '').trim().toLowerCase() === stem);
  if (byTitle) return { record: byTitle, att: (byTitle.attachments || []).find(isMarkdownAttachment) || null };

  const unique = [];
  for (const rec of allRecords) {
    const hit = (rec.attachments || []).find((a) => isMarkdownAttachment(a) && a.id !== currentAttId && String(a.name || '').toLowerCase() === base);
    if (hit) unique.push({ record: rec, att: hit });
  }
  return unique.length === 1 ? unique[0] : null;
}

export async function getDecryptedAttachment(client, att, state, onProgress, opts = {}) {
  const key = attCacheKey(att);
  const memUrl = state.blobUrls.get(key);
  const memBlob = state.blobObjects.get(key);
  if (memUrl && memBlob) {
    return { blob: memBlob, url: memUrl, fromCache: true };
  }

  const shaKey = att?.sha256 || att?.e2eeBlob?.cipherSha256;
  const idbKey = shaKey ? `blob:${String(shaKey).toLowerCase()}` : '';
  let blob = (!client.isDemo && idbKey) ? await getCachedBlob(idbKey) : null;
  let fromCache = !!blob;
  if (!blob) {
    blob = await client.fetchAttachmentBlob(att, onProgress, opts);
    if (!client.isDemo && idbKey) await putCachedBlob(idbKey, blob);
  }
  if (state.blobUrls.has(key)) {
    try { URL.revokeObjectURL(state.blobUrls.get(key)); } catch {}
  }
  const url = URL.createObjectURL(blob);
  state.blobUrls.set(key, url);
  state.blobObjects.set(key, blob);
  state.unlockedAttKeys.add(key);
  return { blob, url, fromCache };
}

let lightboxPrevDoc = null;

export function openFullscreenViewer({ title, html = '', mediaUrl = '', mediaKind = '', downloadName = '', downloadUrl = '', ownerRecord = null, ownerSourcePath = '', state = null, backToDoc = null }) {
  const modal = document.getElementById('viewerLightboxModal');
  const titleEl = document.getElementById('viewerLightboxTitle');
  const bodyEl = document.getElementById('viewerLightboxBody');
  const actionsEl = document.getElementById('viewerLightboxActions');
  if (!modal || !titleEl || !bodyEl || !actionsEl) return;

  lightboxPrevDoc = backToDoc || null;
  bodyEl.classList.remove('is-ppt-fs');
  titleEl.textContent = title || '全屏阅读';
  const backBtnHtml = lightboxPrevDoc
    ? `<button type="button" id="lightboxBackDocBtn" class="btn btn-secondary" style="padding:5px 11px;font-size:0.8rem">← 返回文档</button>`
    : '';
  const dlHtml = downloadUrl
    ? `<a class="btn btn-primary" href="${downloadUrl}" download="${escapeHtml(downloadName || 'file')}" style="padding:5px 11px;font-size:0.8rem">下载原文件</a>`
    : '';
  actionsEl.innerHTML = backBtnHtml + dlHtml;
  actionsEl.querySelector('#lightboxBackDocBtn')?.addEventListener('click', () => {
    const prev = lightboxPrevDoc;
    if (prev) openFullscreenViewer(prev);
  });

  if (mediaKind === 'image' && mediaUrl) {
    bodyEl.innerHTML = `<div class="lightbox-media"><img src="${mediaUrl}" alt="${escapeHtml(title)}" /></div>`;
  } else if (mediaKind === 'video' && mediaUrl) {
    bodyEl.innerHTML = `<div class="lightbox-media"><video src="${mediaUrl}" controls autoplay playsinline></video></div>`;
  } else if (mediaKind === 'audio' && mediaUrl) {
    bodyEl.innerHTML = `<div class="lightbox-media"><audio src="${mediaUrl}" controls style="width:min(540px,100%)"></audio></div>`;
  } else if (mediaKind === 'pdf' && mediaUrl) {
    bodyEl.innerHTML = `<iframe class="lightbox-frame" src="${mediaUrl}" title="${escapeHtml(title)}"></iframe>`;
  } else {
    bodyEl.innerHTML = `<div class="lightbox-doc md-body">${html}</div>`;
    const docArgs = { title, html, downloadName, downloadUrl, ownerRecord, ownerSourcePath, state };
    const docEl = bodyEl.querySelector('.lightbox-doc');
    // Re-bind zoom clicks on images & local image code links inside fullscreen document
    docEl?.querySelectorAll('img').forEach((img) => {
      img.classList.add('md-zoomable-img');
      img.addEventListener('click', () => {
        openFullscreenViewer({ title: img.alt || '配图放大', mediaUrl: img.src, mediaKind: 'image', backToDoc: docArgs });
      });
    });
    if (state && ownerRecord) {
      docEl?.querySelectorAll('a.md-local-link').forEach((a) => {
        const text = (a.textContent || '').trim();
        if (!/\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(text)) return;
        const found = findImageAttachmentForRef(text, ownerRecord, ownerSourcePath, state.records);
        if (!found) return;
        a.addEventListener('click', async (e) => {
          e.preventDefault();
          try {
            const { url } = await getDecryptedAttachment(state.client, found.att, state);
            openFullscreenViewer({
              title: found.att.name,
              mediaUrl: url,
              mediaKind: 'image',
              downloadName: found.att.name,
              downloadUrl: url,
              backToDoc: docArgs
            });
          } catch {}
        });
      });
    }
  }
  bodyEl.scrollTop = 0;
  modal.hidden = false;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsDataURL(blob);
  });
}

async function openMarkdownInNewWindow(title, renderedEl, blobObjectsByUrl) {
  const clone = renderedEl.cloneNode(true);
  // Inline decrypted blob: images as data URLs so standalone window works even across isolated contexts
  const imgs = [...clone.querySelectorAll('img[src^="blob:"]')];
  for (const img of imgs) {
    const blob = blobObjectsByUrl.get(img.getAttribute('src'));
    if (blob) {
      try { img.setAttribute('src', await blobToDataUrl(blob)); } catch {}
    }
  }
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const katexHref = new URL('./vendor/katex/katex.min.css', document.baseURI).href;
  const appCssHref = new URL('./styles/app.css', document.baseURI).href;
  const htmlDoc = `<!doctype html>
<html lang="zh-CN" data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — DoNote</title>
  <link rel="stylesheet" href="${katexHref}" />
  <link rel="stylesheet" href="${appCssHref}" />
  <style>
    body { margin: 0; padding: 32px 24px 64px; background: var(--canvas); color: var(--ink); height: auto; overflow-y: auto; }
    .standalone-wrap { max-width: 860px; margin: 0 auto; }
    .standalone-head { display:flex; align-items:center; justify-content:space-between; padding-bottom:14px; margin-bottom:22px; border-bottom:1px solid var(--line); }
    .standalone-head strong { font-size: 0.92rem; color: var(--muted); }
  </style>
</head>
<body>
  <main class="standalone-wrap">
    <div class="standalone-head">
      <strong>${escapeHtml(title)} · DoNote 本地已解密预览</strong>
      <button type="button" id="standalonePrintBtn" class="btn btn-secondary" style="padding:4px 10px;font-size:0.78rem">打印 / 导出 PDF</button>
    </div>
    <article class="md-body">${clone.innerHTML}</article>
  </main>
  <script>document.getElementById('standalonePrintBtn')?.addEventListener('click',function(){window.print();});</script>
</body>
</html>`;

  const htmlBlob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
  const htmlUrl = URL.createObjectURL(htmlBlob);
  const win = window.open(htmlUrl, '_blank');
  if (win) {
    setTimeout(() => { try { URL.revokeObjectURL(htmlUrl); } catch {} }, 60_000);
    return true;
  }
  URL.revokeObjectURL(htmlUrl);
  return false;
}

export async function openInNewWindowOrLightbox({ title, isMd, renderedEl, blobUrl, mediaKind, downloadName, ownerRecord, ownerSourcePath, state, showToast }) {
  if (isMd && renderedEl) {
    const byUrl = new Map();
    for (const [k, u] of state.blobUrls.entries()) {
      const b = state.blobObjects.get(k);
      if (b) byUrl.set(u, b);
    }
    const opened = await openMarkdownInNewWindow(title, renderedEl, byUrl);
    if (opened) return;
    openFullscreenViewer({ title, html: renderedEl.innerHTML, downloadName, downloadUrl: blobUrl, ownerRecord, ownerSourcePath, state });
    showToast('当前浏览环境限制弹窗，已自动切换为全屏独立阅读模式');
    return;
  }

  // Note: intentionally omit 'noopener' so same-origin blob: URL remains readable in the new tab
  const win = blobUrl ? window.open(blobUrl, '_blank') : null;
  if (win) return;
  openFullscreenViewer({ title, mediaUrl: blobUrl, mediaKind, downloadName, downloadUrl: blobUrl });
  showToast('当前浏览环境限制新标签页弹窗，已为您打开全屏预览窗口');
}

export async function hydrateMarkdownResources(container, { ownerRecord, ownerSourcePath = '', currentAttId = '', state, onUnlocked, onNavigateMd }) {
  if (!container || !state?.client) return { unlockedCount: 0, totalMatched: 0 };

  // 1. Wire relative .md links and inline code .md references
  for (const anchor of container.querySelectorAll('a[href]')) {
    const href = (anchor.getAttribute('href') || '').trim();
    if (!href || href.startsWith('#') || /^(https?:|mailto:|data:|blob:|javascript:)/i.test(href)) continue;
    const pathPart = href.split('#')[0];
    if (!/\.(md|markdown)$/i.test(pathPart)) continue;
    const target = findMdTargetForRef(pathPart, ownerRecord, ownerSourcePath, state.records, currentAttId);
    if (!target) continue;
    anchor.classList.add('md-local-link');
    anchor.addEventListener('click', (e) => {
      e.preventDefault();
      onNavigateMd?.(target.record, target.att);
    });
  }

  // 1b. Wire inline code references to local .md or image attachments (e.g. `img/buffer.png` in summary tables)
  for (const code of container.querySelectorAll('code')) {
    if (code.closest('pre') || code.closest('a')) continue;
    const text = (code.textContent || '').trim();
    if (!text || /[\r\n\s]/.test(text) || /^(https?:|mailto:|data:|blob:|javascript:)/i.test(text)) continue;
    if (/\.(md|markdown)$/i.test(text)) {
      const target = findMdTargetForRef(text, ownerRecord, ownerSourcePath, state.records, currentAttId);
      if (!target) continue;
      const link = document.createElement('a');
      link.className = 'md-local-link';
      link.href = '#';
      link.title = `打开 ${target.att?.name || target.record?.title || text}`;
      code.replaceWith(link);
      link.append(code);
      link.addEventListener('click', (e) => { e.preventDefault(); onNavigateMd?.(target.record, target.att); });
    } else if (/\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(text)) {
      const found = findImageAttachmentForRef(text, ownerRecord, ownerSourcePath, state.records);
      if (!found) continue;
      const link = document.createElement('a');
      link.className = 'md-local-link';
      link.href = '#';
      link.title = `点击本地解密查看配图：${found.att.name}`;
      code.replaceWith(link);
      link.append(code);
      link.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          const { url } = await getDecryptedAttachment(state.client, found.att, state);
          onUnlocked?.(1);
          openFullscreenViewer({
            title: found.att.name,
            mediaUrl: url,
            mediaKind: 'image',
            downloadName: found.att.name,
            downloadUrl: url
          });
        } catch {}
      });
    }
  }

  // 2. Discover & batch-decrypt all relative image attachments
  const imgs = [...container.querySelectorAll('img')];
  const tasks = [];
  for (const img of imgs) {
    const raw = (img.getAttribute('src') || '').trim();
    if (!raw || /^(https?:|data:|blob:|mailto:)/i.test(raw)) {
      if (raw) {
        img.classList.add('md-zoomable-img');
        img.addEventListener('click', () => openFullscreenViewer({ title: img.alt || '图片预览', mediaUrl: img.src, mediaKind: 'image' }));
      }
      continue;
    }
    const found = findImageAttachmentForRef(raw, ownerRecord, ownerSourcePath, state.records);
    if (!found) {
      const span = document.createElement('span');
      span.className = 'md-missing-image';
      const alt = (img.getAttribute('alt') || '').trim();
      const base = docBasename(raw);
      span.textContent = `［配图：${alt && alt !== base ? `${alt} · ${base}` : (base || alt || raw)}，未在云端附件中找到］`;
      img.replaceWith(span);
      continue;
    }

    const altText = img.getAttribute('alt') || found.att.name || '';
    const key = attCacheKey(found.att);
    const cachedUrl = state.blobUrls.get(key);
    if (cachedUrl) {
      img.src = cachedUrl;
      img.alt = altText;
      img.classList.add('md-zoomable-img');
      img.addEventListener('click', () => openFullscreenViewer({
        title: found.att.name || altText,
        mediaUrl: cachedUrl,
        mediaKind: 'image',
        downloadName: found.att.name,
        downloadUrl: cachedUrl
      }));
      continue;
    }

    // Replace broken relative src immediately to stop 404 requests and show loading state
    const placeholder = document.createElement('span');
    placeholder.className = 'md-img-loading';
    placeholder.textContent = `正在本地解密配图：${found.att.name}…`;
    img.replaceWith(placeholder);
    tasks.push({ placeholder, att: found.att, altText, raw });
  }

  if (!tasks.length) return { unlockedCount: 0, totalMatched: 0 };

  // Deduplicate decryption per attachment key with concurrency limit = 4
  const uniqueAtts = new Map();
  for (const t of tasks) uniqueAtts.set(attCacheKey(t.att), t.att);
  const queue = [...uniqueAtts.values()];
  const results = new Map();

  const worker = async () => {
    while (queue.length) {
      const att = queue.shift();
      const key = attCacheKey(att);
      try {
        const res = await getDecryptedAttachment(state.client, att, state);
        results.set(key, { ok: true, ...res });
      } catch (err) {
        results.set(key, { ok: false, error: err?.message || '解密失败' });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()));

  let unlockedCount = 0;
  for (const t of tasks) {
    if (!t.placeholder.isConnected) continue;
    const key = attCacheKey(t.att);
    const res = results.get(key);
    if (res?.ok && res.url) {
      const el = document.createElement('img');
      el.src = res.url;
      el.alt = t.altText;
      el.loading = 'lazy';
      el.className = 'md-zoomable-img';
      el.title = `${t.att.name}（点击放大查看）`;
      el.addEventListener('click', () => openFullscreenViewer({
        title: t.att.name || t.altText,
        mediaUrl: res.url,
        mediaKind: 'image',
        downloadName: t.att.name,
        downloadUrl: res.url
      }));
      t.placeholder.replaceWith(el);
      unlockedCount++;
    } else {
      const fail = document.createElement('span');
      fail.className = 'md-missing-image';
      fail.textContent = `［配图 ${t.att.name} 解密失败：${res?.error || '请稍后重试'}］`;
      t.placeholder.replaceWith(fail);
    }
  }
  if (unlockedCount > 0) onUnlocked?.(unlockedCount);
  return { unlockedCount, totalMatched: tasks.length };
}

export async function decryptAllRecordImages(rec, state, onUnlocked, showToast) {
  if (!rec || !state?.client) return 0;
  const imgAtts = (rec.attachments || []).filter((a) => isImageAttachment(a));
  if (!imgAtts.length) return 0;
  const pending = imgAtts.filter((a) => !state.blobUrls.has(attCacheKey(a)));
  if (!pending.length) {
    showToast(`本记录全部 ${imgAtts.length} 张配图均已本地解密`);
    return 0;
  }
  const queue = [...pending];
  let okCount = 0;
  const worker = async () => {
    while (queue.length) {
      const att = queue.shift();
      try {
        await getDecryptedAttachment(state.client, att, state);
        okCount++;
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()));
  if (okCount > 0) onUnlocked?.(okCount);
  return okCount;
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

  // If this attachment is ALREADY currently rendered in the slot, jump right to it with visual pulse!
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

  // Abort any previous in-flight download or media stream immediately
  abortActivePreview();
  const mySeq = ++previewSeq;
  const ctrl = new AbortController();
  activeAbortCtrl = ctrl;

  const isPdf = mime.includes('pdf') || lower.endsWith('.pdf');
  const isPptx = /\.pptx?$/i.test(lower) || mime.includes('presentation') || mime.includes('powerpoint');
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(lower);
  const isAudio = mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac)$/i.test(lower);
  const cipherSha = String(att.e2eeBlob?.cipherSha256 || '').toLowerCase();
  const plainSha = String(att.sha256 || '').toLowerCase();
  const isCipher = /^[a-f0-9]{64}$/.test(cipherSha);
  const idbKey = (plainSha || cipherSha) ? `blob:${plainSha || cipherSha}` : '';

  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = '探测文件中…';
  }

  // Fast 64-byte Range probe for encrypted attachments (detects DNE2 streaming vs legacy DNE1)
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

  // Pre-flight confirmation for large legacy DNE1 files (>= 20 MiB) not yet in local cache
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
            文件体积 <strong>${formatBytes(estBytes)}</strong> · 在 3 Mbps 带宽下预计需约 <strong>${formatDurationSec(estSecAt3Mbps)}</strong>（下载解密完成后会自动写入浏览器本地缓存，下次秒开；升级为 DNE2 后可实现按块秒开）。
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

  // Render live progress card with speed, ETA & Cancel button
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
    const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
    const bps = loaded / elapsedSec;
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
      if (statsEl) {
        statsEl.textContent = `实时速率 ${formatBytes(bps)}/s${etaSec > 0 ? ` · 预计剩余 ${formatDurationSec(etaSec)}` : ''} · 完成后自动缓存下次秒开`;
      }
      if (triggerBtn) triggerBtn.textContent = `下载中 ${pct}%`;
    }
  };

  try {
    destroyActivePdfReader();

    if (isPdf) {
      const reader = await mountZeroKnowledgePdfReader({
        container: slot,
        client: state.client,
        att,
        signal: ctrl.signal,
        preProbedHeader: dne2Header,
        onProgress: updateProgressUi,
        onToggleFullscreen,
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
      showToast(reader.mode === 'dne2-range'
        ? `已开启 DNE2 按块流式阅读（${reader.numPages} 页）`
        : `已解密打开 PDF（${reader.numPages} 页）`);
      return;
    }

    // DNE2 Video / Audio -> zero-knowledge Service Worker 206 streaming (instant playback & seeking!)
    if (dne2Header && (isVideo || isAudio)) {
      let mediaStatsEl = null;
      const resolvedMediaMime = att.mime || (isVideo ? 'video/mp4' : 'audio/mpeg');
      const streamUrl = await mountDne2MediaStream({
        att,
        client: state.client,
        cipherSha,
        dne2Header,
        mime: resolvedMediaMime,
        signal: ctrl.signal,
        onStats: (fetched, total) => {
          if (mediaStatsEl) {
            mediaStatsEl.textContent = `DNE2 按块流式 · 已拉取 ${formatBytes(fetched)} / ${formatBytes(total)}`;
          }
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

    const { blob, url, fromCache } = await getDecryptedAttachment(
      state.client,
      att,
      state,
      updateProgressUi,
      { signal: ctrl.signal }
    );
    if (mySeq !== previewSeq) return;

    if (isPptx) {
      const pptReader = await mountZeroKnowledgePptxReader({
        container: slot,
        blob,
        blobUrl: url,
        att,
        fromCache,
        onToggleFullscreen,
        onOpenImageLightbox: (imgSrc, titleText) => {
          openFullscreenViewer({ title: titleText || att.name, mediaUrl: imgSrc, mediaKind: 'image' });
        },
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
    if (resolvedMime.includes('markdown') || lower.endsWith('.md') || resolvedMime.startsWith('text/')) {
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
    if (isMd) {
      renderedMdEl = slot.querySelector('#attMdBody');
      renderMarkdownInto(renderedMdEl, await blob.text());
      const { unlockedCount } = await hydrateMarkdownResources(renderedMdEl, {
        ownerRecord: rec,
        ownerSourcePath: att.sourcePath || '',
        currentAttId: att.id || '',
        state,
        onUnlocked: () => onInspectorRefresh?.(),
        onNavigateMd
      });
      if (unlockedCount > 0) {
        showToast(`已解密 ${att.name}，并自动联动解锁 ${unlockedCount} 张嵌套配图`);
      } else {
        showToast(`已解密并校验：${att.name}`);
      }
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
        title: att.name,
        isMd,
        renderedEl: renderedMdEl,
        blobUrl: url,
        mediaKind,
        downloadName: att.name,
        ownerRecord: rec,
        ownerSourcePath: att.sourcePath || '',
        state,
        showToast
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
    if (activeAbortCtrl === ctrl) activeAbortCtrl = null;
    if (triggerBtn && triggerBtn.isConnected) triggerBtn.disabled = false;
    onInspectorRefresh?.();
  }
}
