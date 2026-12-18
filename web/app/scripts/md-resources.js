/**
 * [INPUT]: 接收 SyncClient、当前记录、全局记录池与附件元数据，依赖 blob-cache.js 与 ui-views.js。
 * [OUTPUT]: 提供附件缓存解密、Markdown 相对路径配图/内链解析、离线网页 Schema v2（data-web-asset）并发解密与沙盒快照渲染、全屏灯箱及新窗口预览。
 * [POS]: web/app 富文本资源解析与全屏阅读支撑层，从 att-preview.js 解耦，兼顾 Markdown 与离线网页收藏 v2。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { getCachedBlob, putCachedBlob } from './blob-cache.js';
import { escapeHtml } from './ui-views.js';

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

  if (wantExact.includes('/')) {
    for (const rec of allRecords) {
      for (const att of rec.attachments || []) {
        if (isImageAttachment(att) && normalizeDocPath(att.sourcePath).toLowerCase() === wantExact) {
          return { record: rec, att };
        }
      }
    }
  }
  if (ownerRecord) {
    const own = (ownerRecord.attachments || []).find((a) =>
      isImageAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || String(a.name || '').toLowerCase() === base)
    );
    if (own) return { record: ownerRecord, att: own };
  }
  if (ownerRecord?.folderId) {
    for (const rec of allRecords) {
      if (rec.id === ownerRecord.id || rec.folderId !== ownerRecord.folderId) continue;
      const hit = (rec.attachments || []).find((a) =>
        isImageAttachment(a) && (sourcePathMatches(a.sourcePath, resolved) || String(a.name || '').toLowerCase() === base)
      );
      if (hit) return { record: rec, att: hit };
    }
  }
  if (wantExact.includes('/')) {
    for (const rec of allRecords) {
      for (const att of rec.attachments || []) {
        if (isImageAttachment(att) && sourcePathMatches(att.sourcePath, resolved)) {
          return { record: rec, att };
        }
      }
    }
  }
  const hits = [];
  for (const rec of allRecords) {
    const hit = (rec.attachments || []).find((a) => isImageAttachment(a) && String(a.name || '').toLowerCase() === base);
    if (hit) hits.push({ record: rec, att: hit });
  }
  return hits.length === 1 ? hits[0] : null;
}

export function findMdTargetForRef(refPath, ownerRecord, ownerSourcePath, allRecords, currentAttId) {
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
  if (memUrl && memBlob) return { blob: memBlob, url: memUrl, fromCache: true };

  const shaKey = att?.sha256 || att?.e2eeBlob?.cipherSha256;
  const idbKey = shaKey ? `blob:${String(shaKey).toLowerCase()}` : '';
  let blob = (!client.isDemo && idbKey) ? await getCachedBlob(idbKey) : null;
  const fromCache = !!blob;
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
              title: found.att.name, mediaUrl: url, mediaKind: 'image',
              downloadName: found.att.name, downloadUrl: url, backToDoc: docArgs
            });
          } catch {}
        });
      });
    }
  }
  bodyEl.scrollTop = 0;
  modal.hidden = false;
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsDataURL(blob);
  });
}

async function openMarkdownInNewWindow(title, renderedEl, blobObjectsByUrl) {
  const clone = renderedEl.cloneNode(true);
  for (const img of [...clone.querySelectorAll('img[src^="blob:"]')]) {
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
  const win = blobUrl ? window.open(blobUrl, '_blank') : null;
  if (win) return;
  openFullscreenViewer({ title, mediaUrl: blobUrl, mediaKind, downloadName, downloadUrl: blobUrl });
  showToast('当前浏览环境限制新标签页弹窗，已为您打开全屏预览窗口');
}

export async function hydrateMarkdownResources(container, { ownerRecord, ownerSourcePath = '', currentAttId = '', state, onUnlocked, onNavigateMd }) {
  if (!container || !state?.client) return { unlockedCount: 0, totalMatched: 0 };

  for (const anchor of container.querySelectorAll('a[href]')) {
    const href = (anchor.getAttribute('href') || '').trim();
    if (!href || href.startsWith('#') || /^(https?:|mailto:|data:|blob:|javascript:)/i.test(href)) continue;
    const pathPart = href.split('#')[0];
    if (!/\.(md|markdown)$/i.test(pathPart)) continue;
    const target = findMdTargetForRef(pathPart, ownerRecord, ownerSourcePath, state.records, currentAttId);
    if (!target) continue;
    anchor.classList.add('md-local-link');
    anchor.addEventListener('click', (e) => { e.preventDefault(); onNavigateMd?.(target.record, target.att); });
  }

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
            title: found.att.name, mediaUrl: url, mediaKind: 'image',
            downloadName: found.att.name, downloadUrl: url
          });
        } catch {}
      });
    }
  }

  const tasks = [];
  for (const img of [...container.querySelectorAll('img')]) {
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
    const cachedUrl = state.blobUrls.get(attCacheKey(found.att));
    if (cachedUrl) {
      img.src = cachedUrl;
      img.alt = altText;
      img.classList.add('md-zoomable-img');
      img.addEventListener('click', () => openFullscreenViewer({
        title: found.att.name || altText, mediaUrl: cachedUrl, mediaKind: 'image',
        downloadName: found.att.name, downloadUrl: cachedUrl
      }));
      continue;
    }
    const placeholder = document.createElement('span');
    placeholder.className = 'md-img-loading';
    placeholder.textContent = `正在本地解密配图：${found.att.name}…`;
    img.replaceWith(placeholder);
    tasks.push({ placeholder, att: found.att, altText });
  }

  if (!tasks.length) return { unlockedCount: 0, totalMatched: 0 };

  const uniqueAtts = new Map();
  for (const t of tasks) uniqueAtts.set(attCacheKey(t.att), t.att);
  const queue = [...uniqueAtts.values()];
  const results = new Map();
  const worker = async () => {
    while (queue.length) {
      const att = queue.shift();
      const key = attCacheKey(att);
      try {
        results.set(key, { ok: true, ...(await getDecryptedAttachment(state.client, att, state)) });
      } catch (err) {
        results.set(key, { ok: false, error: err?.message || '解密失败' });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()));

  let unlockedCount = 0;
  for (const t of tasks) {
    if (!t.placeholder.isConnected) continue;
    const res = results.get(attCacheKey(t.att));
    if (res?.ok && res.url) {
      const el = document.createElement('img');
      el.src = res.url;
      el.alt = t.altText;
      el.loading = 'lazy';
      el.className = 'md-zoomable-img';
      el.title = `${t.att.name}（点击放大查看）`;
      el.addEventListener('click', () => openFullscreenViewer({
        title: t.att.name || t.altText, mediaUrl: res.url, mediaKind: 'image',
        downloadName: t.att.name, downloadUrl: res.url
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
      try { await getDecryptedAttachment(state.client, att, state); okCount++; } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()));
  if (okCount > 0) onUnlocked?.(okCount);
  return okCount;
}

// ── 离线网页收藏 Schema v2（data-web-asset）纯解析与零知识解密渲染 ──
export function collectWebAssetKeys(html) {
  const keys = [];
  const seen = new Set();
  for (const m of String(html || '').matchAll(/data-web-asset\s*=\s*["']([a-f0-9]{16,64})["']/gi)) {
    const k = m[1].toLowerCase();
    if (!seen.has(k)) { seen.add(k); keys.push(k); }
  }
  return keys;
}

export function sanitizeWebArticleFragment(rawHtml) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(rawHtml || '');
  tpl.content.querySelectorAll('script, iframe, object, embed, form, meta, base, link').forEach((n) => n.remove());
  for (const el of tpl.content.querySelectorAll('*')) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || (name === 'href' && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return tpl;
}

export async function hydrateWebArticleAssets(container, { rec, state, inlineDataUrls = false, onUnlocked }) {
  if (!container || !rec || !state?.client) return { unlockedCount: 0, missingCount: 0 };
  const assetByKey = new Map();
  for (const att of rec.attachments || []) {
    if (att?.webRole === 'asset' && att.assetKey) assetByKey.set(String(att.assetKey).toLowerCase(), att);
  }
  const groups = new Map();
  for (const img of container.querySelectorAll('img[data-web-asset]')) {
    const k = String(img.getAttribute('data-web-asset') || '').toLowerCase();
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(img);
  }

  let unlockedCount = 0;
  let missingCount = 0;
  const entries = [...groups.entries()];
  const queue = [...entries];
  const worker = async () => {
    while (queue.length) {
      const [key, imgs] = queue.shift();
      const att = assetByKey.get(key);
      if (!att) {
        missingCount++;
        for (const img of imgs) {
          const span = document.createElement('span');
          span.className = 'web-missing-img';
          span.textContent = `［离线配图 ${key.slice(0, 8)} 未同步］`;
          img.replaceWith(span);
        }
        continue;
      }
      try {
        const { blob, url } = await getDecryptedAttachment(state.client, att, state);
        const finalSrc = inlineDataUrls ? await blobToDataUrl(blob) : url;
        for (const img of imgs) {
          img.src = finalSrc;
          if (!inlineDataUrls) {
            img.loading = 'lazy';
            img.addEventListener('click', () => openFullscreenViewer({
              title: att.name || img.alt || '网页配图', mediaUrl: url, mediaKind: 'image',
              downloadName: att.name, downloadUrl: url
            }));
          }
        }
        unlockedCount++;
      } catch {
        missingCount++;
        for (const img of imgs) {
          const span = document.createElement('span');
          span.className = 'web-missing-img';
          span.textContent = `［配图 ${att.name || key.slice(0, 8)} 解密失败］`;
          img.replaceWith(span);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()));
  if (typeof window.katex?.render === 'function') {
    for (const node of container.querySelectorAll('.web-katex[data-tex]')) {
      try {
        window.katex.render(node.dataset.tex || '', node, { trust: false, throwOnError: false, displayMode: node.dataset.display === '1' });
      } catch {}
    }
  }
  if (unlockedCount > 0) onUnlocked?.(unlockedCount);
  return { unlockedCount, missingCount };
}
