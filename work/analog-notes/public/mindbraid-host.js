/**
 * [INPUT]: 依赖 appState、ready、activeProfile、records、put、commitState、readBlob、fileKey、openAttachment、openResource、showDetail、toast、katex、hljs 与懒加载模块 ./mindbraid-engine.mjs。
 * [OUTPUT]: 挂载 window.DoNoteMindBraidHost，提供 MindBraid 懒加载器、DoNote 文档源统一读写（保护富文本 bodyHtml）、新建/模板/导入（type:'paper'）、分支提取互链、双链路由、本地图片与 KaTeX/hljs 富内容适配、profile.mindBraidStore 防抖持久化及备份 UUID 重映射。
 * [POS]: MindBraid 双引擎融合的 DoNote 数据与宿主适配层，隔离底层存储细节，供 mindbraid-ui.js、knowledge-tree-ui.js、md-preview.js 与 notebook-v2.js 调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const CSS_LINK_ID = 'donoteMindBraidCss';
  const ENGINE_URL = './mindbraid-engine.mjs';
  const CSS_URL = './mindbraid-engine.css';
  const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
  const MD_EXT_RE = /\.(md|markdown)$/i;

  let enginePromise = null;
  let internalCommitDepth = 0;
  let storeSaveTimer = 0;
  let pendingStoreSnapshot = null;

  function isInternalCommit() {
    return internalCommitDepth > 0;
  }

  function safeRecords() {
    try {
      return typeof records !== 'undefined' && Array.isArray(records) ? records : [];
    } catch {
      return [];
    }
  }

  function safeProfile() {
    try {
      return typeof activeProfile === 'function' ? activeProfile() : null;
    } catch {
      return null;
    }
  }

  function safeProfileId() {
    try {
      return typeof appState !== 'undefined' && appState ? String(appState.activeId || '') : '';
    } catch {
      return '';
    }
  }

  function notify(msg) {
    if (!msg) return;
    try {
      if (typeof toast === 'function') toast(String(msg));
    } catch {}
  }

  function isMarkdownAttachment(file) {
    if (!file) return false;
    return MD_EXT_RE.test(file.name || '') || file.mime === 'text/markdown';
  }

  function isImageAttachment(file) {
    if (!file) return false;
    return /^image\//i.test(file.mime || '') || IMAGE_EXT_RE.test(file.name || '');
  }

  function sanitizeFileName(raw, fallback) {
    const cleaned = String(raw || '')
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    return cleaned || fallback || '思维导图';
  }

  function makeAttachmentPath(recordId, fileId) {
    return 'att:' + recordId + ':' + fileId;
  }

  function makeRecordPath(recordId) {
    return 'rec:' + recordId;
  }

  function parseLogicalPath(sourcePath) {
    const p = String(sourcePath || '');
    if (p.startsWith('att:')) {
      const rest = p.slice(4);
      const sep = rest.indexOf(':');
      if (sep > 0) {
        return { kind: 'att', recordId: rest.slice(0, sep), fileId: rest.slice(sep + 1) };
      }
    }
    if (p.startsWith('rec:')) {
      return { kind: 'rec', recordId: p.slice(4), fileId: null };
    }
    if (p.startsWith('mem:')) {
      return { kind: 'mem', recordId: null, fileId: null, memId: p.slice(4) };
    }
    return { kind: 'unknown', recordId: null, fileId: null };
  }

  function extractPlainOutline(markdown) {
    const lines = String(markdown || '')
      .split(/\r?\n/)
      .map(line => line.replace(/^#{1,6}\s+/, '').replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, '').trim())
      .filter(Boolean);
    return lines.join('\n').slice(0, 4000);
  }

  function recordPlainText(rec) {
    if (!rec) return '';
    if (typeof rec.body === 'string' && rec.body.trim()) return rec.body.trim();
    if (rec.bodyHtml && typeof richPlainText === 'function' && typeof safeRichHtml === 'function') {
      try {
        return String(richPlainText(safeRichHtml(rec.bodyHtml)) || '').trim();
      } catch {}
    }
    return '';
  }

  function recordTextToMarkdown(rec) {
    const title = (rec?.title || '未命名笔记').trim();
    const raw = recordPlainText(rec);
    if (!raw) return '# ' + title + '\n\n- 要点 1\n- 要点 2\n';
    if (/^\s*#\s+/m.test(raw)) return raw;
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const bodyLines = lines.map(l => (/^[-*+]\s+|^#{1,6}\s+|^\d+\.\s+/.test(l) ? l : '- ' + l));
    return '# ' + title + '\n\n' + bodyLines.join('\n') + '\n';
  }

  // ── 懒加载 MindBraid 离线引擎与作用域样式表 ──
  function ensureStylesheet() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById(CSS_LINK_ID)) return;
    const link = document.createElement('link');
    link.id = CSS_LINK_ID;
    link.rel = 'stylesheet';
    link.href = CSS_URL;
    document.head.append(link);
  }

  async function ensureEngine() {
    if (typeof location !== 'undefined' && location.protocol === 'file:') {
      const msg = '单文件离线 HTML（file://）模式未内嵌 MindBraid 引擎，请在 DoNote 桌面端或本地 HTTP 服务中使用专业思维导图。';
      notify(msg);
      throw new Error(msg);
    }
    ensureStylesheet();
    if (!enginePromise) {
      enginePromise = import(ENGINE_URL).catch(err => {
        enginePromise = null;
        throw err;
      });
    }
    return enginePromise;
  }

  // ── 文档源列举与统一解析 ──
  function listMarkdownSources() {
    const list = [];
    for (const rec of safeRecords()) {
      if (!rec || !rec.id) continue;
      const tags = Array.isArray(rec.tags) ? rec.tags : [];
      if (tags.includes('画布图集')) continue;
      const mdAtts = (rec.attachments || []).filter(isMarkdownAttachment);
      if (mdAtts.length) {
        for (const att of mdAtts) {
          list.push({
            path: makeAttachmentPath(rec.id, att.id),
            recordId: rec.id,
            fileId: att.id,
            title: mdAtts.length > 1 ? (rec.title || att.name) + ' · ' + att.name : (rec.title || att.name.replace(MD_EXT_RE, '')),
            name: att.name || (sanitizeFileName(rec.title) + '.md'),
            subtitle: tags.includes('思维导图') ? '思维导图 · MD' : 'MD 附件',
            editable: true,
            hasMdAttachment: true,
            updatedAt: att.updatedAt || rec.updatedAt || rec.createdAt || ''
          });
        }
      } else if (rec.type !== 'resource' && !rec.webArticle) {
        const text = recordPlainText(rec);
        if (text || tags.includes('思维导图')) {
          list.push({
            path: makeRecordPath(rec.id),
            recordId: rec.id,
            fileId: null,
            title: rec.title || '未命名笔记',
            name: sanitizeFileName(rec.title, '笔记') + '.md',
            subtitle: '富文本笔记（只读预览）',
            editable: false,
            hasMdAttachment: false,
            updatedAt: rec.updatedAt || rec.createdAt || ''
          });
        }
      }
    }
    list.sort((a, b) => {
      if (a.hasMdAttachment !== b.hasMdAttachment) return a.hasMdAttachment ? -1 : 1;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    return list;
  }

  function resolveSourceForRecord(recordId, preferredFileId) {
    if (!recordId) return null;
    const rec = safeRecords().find(r => r.id === recordId);
    if (!rec) return null;
    const mdAtts = (rec.attachments || []).filter(isMarkdownAttachment);
    const chosen = (preferredFileId && mdAtts.find(a => a.id === preferredFileId)) || mdAtts[0] || null;
    if (chosen) {
      return {
        path: makeAttachmentPath(rec.id, chosen.id),
        recordId: rec.id,
        fileId: chosen.id,
        title: rec.title || chosen.name.replace(MD_EXT_RE, ''),
        name: chosen.name || (sanitizeFileName(rec.title) + '.md'),
        subtitle: 'MD 附件',
        editable: true,
        hasMdAttachment: true,
        updatedAt: chosen.updatedAt || rec.updatedAt || ''
      };
    }
    return {
      path: makeRecordPath(rec.id),
      recordId: rec.id,
      fileId: null,
      title: rec.title || '未命名笔记',
      name: sanitizeFileName(rec.title, '笔记') + '.md',
      subtitle: '富文本笔记（只读预览）',
      editable: false,
      hasMdAttachment: false,
      updatedAt: rec.updatedAt || ''
    };
  }

  async function readSourceContent(sourcePath) {
    const parsed = parseLogicalPath(sourcePath);
    const pid = safeProfileId();
    if (parsed.kind === 'att') {
      const rec = safeRecords().find(r => r.id === parsed.recordId);
      const att = rec?.attachments?.find(a => a.id === parsed.fileId);
      if (!rec || !att) return null;
      const blob = typeof readBlob === 'function' ? await readBlob(att.id, pid, { fromSync: true }) : null;
      const content = blob ? await blob.text() : '# ' + (rec.title || '未命名导图') + '\n';
      const base = (att.name || rec.title || '导图').replace(MD_EXT_RE, '');
      return {
        path: sourcePath,
        basename: base,
        name: att.name || base + '.md',
        content,
        readOnly: false
      };
    }
    if (parsed.kind === 'rec') {
      const rec = safeRecords().find(r => r.id === parsed.recordId);
      if (!rec) return null;
      const base = sanitizeFileName(rec.title, '笔记');
      return {
        path: sourcePath,
        basename: base,
        name: base + '.md',
        content: recordTextToMarkdown(rec),
        readOnly: true
      };
    }
    return null;
  }

  // ── 原子写回（严格保护已有富文本 bodyHtml） ──
  async function writeSourceContent(sourcePath, content) {
    const parsed = parseLogicalPath(sourcePath);
    const pid = safeProfileId();
    if (!pid || parsed.kind !== 'att') {
      throw new Error('当前文档处于只读保护模式，请先生成关联 .md 导图副本。');
    }
    const rec = safeRecords().find(r => r.id === parsed.recordId);
    const att = rec?.attachments?.find(a => a.id === parsed.fileId);
    if (!rec || !att || typeof put !== 'function' || typeof fileKey !== 'function') {
      throw new Error('记录或附件不存在，无法保存。');
    }
    const blob = new Blob([String(content)], { type: 'text/markdown' });
    const now = new Date().toISOString();
    const updated = {
      ...rec,
      updatedAt: now,
      attachments: rec.attachments.map(a =>
        a.id === att.id ? { ...a, size: blob.size, mime: 'text/markdown', updatedAt: now } : a
      )
    };
    // 仅当原记录无富文本 bodyHtml 且为 MindBraid 专建导图记录（带「思维导图」标签且未手写独立长正文）时同步纯文本大纲供检索
    const isMindMapOwned = typeof rec.bodyHtml !== 'string' && Array.isArray(rec.tags) && rec.tags.includes('思维导图');
    if (isMindMapOwned) {
      updated.body = extractPlainOutline(content);
    }
    internalCommitDepth++;
    try {
      await put(updated, [{ key: fileKey(pid, att.id), blob }]);
    } finally {
      setTimeout(() => { internalCommitDepth = Math.max(0, internalCommitDepth - 1); }, 40);
    }
  }

  // ── 富文本笔记安全转可编辑：仅附加 .md 副本，原 bodyHtml 完好无损 ──
  async function attachMarkdownCopyToRecord(recordId) {
    const pid = safeProfileId();
    const rec = safeRecords().find(r => r.id === recordId);
    if (!pid || !rec || typeof put !== 'function' || typeof fileKey !== 'function') {
      throw new Error('无法找到目标笔记记录。');
    }
    const existingMd = (rec.attachments || []).find(isMarkdownAttachment);
    if (existingMd) return resolveSourceForRecord(rec.id, existingMd.id);

    const mdContent = recordTextToMarkdown(rec);
    const blob = new Blob([mdContent], { type: 'text/markdown' });
    const fileId = crypto.randomUUID();
    const fileName = sanitizeFileName(rec.title, '思维导图') + '.md';
    const now = new Date().toISOString();
    const nextTags = Array.isArray(rec.tags) ? [...rec.tags] : [];
    if (!nextTags.includes('思维导图')) nextTags.push('思维导图');

    const updated = {
      ...rec,
      tags: nextTags,
      updatedAt: now,
      attachments: [
        ...(rec.attachments || []),
        { id: fileId, name: fileName, mime: 'text/markdown', size: blob.size, addedAt: now, updatedAt: now }
      ]
    };
    internalCommitDepth++;
    try {
      await put(updated, [{ key: fileKey(pid, fileId), blob }]);
    } finally {
      setTimeout(() => { internalCommitDepth = Math.max(0, internalCommitDepth - 1); }, 40);
    }
    return resolveSourceForRecord(rec.id, fileId);
  }

  // ── 新建导图记录（严格使用合法 type:'paper'，兼容校验/备份/同步） ──
  async function createMarkdownNoteRecord({ title, markdown, tags, folderId, initialAnnotation } = {}) {
    const pid = safeProfileId();
    if (!pid || typeof put !== 'function' || typeof fileKey !== 'function') {
      throw new Error('记录库尚未就绪。');
    }
    const cleanTitle = sanitizeFileName(title, '新建思维导图');
    const mdText = String(markdown || ('# ' + cleanTitle + '\n\n## 核心分支 1\n- 要点 A\n- 要点 B\n\n## 核心分支 2\n- 要点 C\n'));
    const blob = new Blob([mdText], { type: 'text/markdown' });
    const recId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const fileName = cleanTitle + '.md';
    const now = new Date().toISOString();
    const dateStr = typeof today === 'function' ? today() : now.slice(0, 10);
    const defaultStatus = (typeof statusOptions !== 'undefined' && Array.isArray(statusOptions?.paper) && statusOptions.paper[0]) || '待整理';
    const mergedTags = Array.from(new Set(['思维导图', ...(Array.isArray(tags) ? tags : [])]));

    const newRec = {
      id: recId,
      type: 'paper',
      title: cleanTitle,
      body: extractPlainOutline(mdText),
      date: dateStr,
      status: defaultStatus,
      pinned: false,
      tags: mergedTags,
      folderId: folderId || undefined,
      attachments: [
        { id: fileId, name: fileName, mime: 'text/markdown', size: blob.size, addedAt: now, updatedAt: now }
      ],
      createdAt: now,
      updatedAt: now
    };

    const sourcePath = makeAttachmentPath(recId, fileId);
    if (initialAnnotation && typeof initialAnnotation === 'object') {
      const store = loadStore() || { version: 3 };
      const nextStore = structuredClone(store);
      nextStore.annotations = nextStore.annotations || { version: 2, documents: {} };
      nextStore.annotations.documents = nextStore.annotations.documents || {};
      nextStore.annotations.documents[sourcePath] = { ...structuredClone(initialAnnotation), path: sourcePath };
      scheduleSaveStore(nextStore);
    }

    internalCommitDepth++;
    try {
      await put(newRec, [{ key: fileKey(pid, fileId), blob }]);
    } finally {
      setTimeout(() => { internalCommitDepth = Math.max(0, internalCommitDepth - 1); }, 40);
    }
    return {
      path: sourcePath,
      recordId: recId,
      fileId,
      title: cleanTitle,
      name: fileName,
      subtitle: '思维导图 · MD',
      editable: true,
      hasMdAttachment: true,
      updatedAt: now
    };
  }

  async function importMindMapFile(file) {
    const engine = await ensureEngine();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const preview = engine.previewMindMapImportFile(file.name, bytes);
    return {
      preview,
      async commit(customTitle) {
        return createMarkdownNoteRecord({
          title: customTitle || preview.title,
          markdown: preview.markdown,
          tags: ['思维导图', '导入导图']
        });
      }
    };
  }

  // ── 分支提取为新笔记（标准相对 MD 链接 + researchLinks 持久关联） ──
  async function createExtractedBranchNote(targetPath, content, sourcePath) {
    const rawName = String(targetPath || '提取分支.md').split('/').pop() || '提取分支.md';
    const baseTitle = sanitizeFileName(rawName.replace(MD_EXT_RE, ''), '提取分支');
    const parsedSource = parseLogicalPath(sourcePath);
    const sourceRec = parsedSource.recordId ? safeRecords().find(r => r.id === parsedSource.recordId) : null;
    const safeFolderId =
      sourceRec?.folderId && typeof scopedFolderId === 'function'
        ? scopedFolderId('paper', sourceRec.folderId) || undefined
        : undefined;
    const created = await createMarkdownNoteRecord({
      title: baseTitle,
      markdown: content,
      folderId: safeFolderId,
      tags: ['思维导图', '分支提取']
    });
    if (sourceRec && typeof put === 'function') {
      const links = Array.isArray(sourceRec.researchLinks) ? [...sourceRec.researchLinks] : [];
      if (!links.includes(created.recordId)) {
        links.push(created.recordId);
        internalCommitDepth++;
        try {
          await put({ ...sourceRec, researchLinks: links, updatedAt: new Date().toISOString() });
        } finally {
          setTimeout(() => { internalCommitDepth = Math.max(0, internalCommitDepth - 1); }, 40);
        }
      }
    }
    return { path: created.path, basename: created.title, name: created.name };
  }

  // ── 站内双链 / 相对路径路由回 DoNote ──
  function normalizeLookup(text) {
    return String(text || '')
      .trim()
      .replace(/^(\.\/|\/)+/, '')
      .replace(/#.*$/, '')
      .replace(MD_EXT_RE, '')
      .toLowerCase();
  }

  async function resolveAndOpenLink(sourcePath, rawTarget, onOpenAnotherSource) {
    const target = String(rawTarget || '').trim();
    if (!target) return;
    if (/^https?:\/\//i.test(target)) {
      window.open(target, '_blank', 'noopener,noreferrer');
      return;
    }
    const key = normalizeLookup(target);
    if (!key) return;
    const allRecs = safeRecords();

    // 1. 优先匹配 .md 附件（按附件文件名或记录标题）
    for (const rec of allRecs) {
      const mdAtt = (rec.attachments || []).find(
        a => isMarkdownAttachment(a) && normalizeLookup(a.name) === key
      );
      if (mdAtt) {
        const src = resolveSourceForRecord(rec.id, mdAtt.id);
        if (src && onOpenAnotherSource) {
          await onOpenAnotherSource(src);
          return;
        }
        if (typeof openAttachment === 'function') {
          await openAttachment(mdAtt);
          return;
        }
      }
    }
    // 2. 按记录标题匹配任意文档/文献/视频/网页
    const recMatch =
      allRecs.find(r => normalizeLookup(r.title) === key) ||
      allRecs.find(r => (r.attachments || []).some(a => normalizeLookup(a.name) === key));
    if (recMatch) {
      const mdAtt = (recMatch.attachments || []).find(isMarkdownAttachment);
      if (mdAtt && onOpenAnotherSource) {
        const src = resolveSourceForRecord(recMatch.id, mdAtt.id);
        if (src) {
          await onOpenAnotherSource(src);
          return;
        }
      }
      if (recMatch.type === 'resource' && typeof openResource === 'function') {
        await openResource(recMatch.id);
        return;
      }
      if (typeof showDetail === 'function') {
        showDetail(recMatch.id);
        return;
      }
    }
    notify('未在当前记录库中找到链接目标：' + target);
  }

  // ── 本地图片 Blob 缓存与离线 KaTeX / hljs 渲染 ──
  function createImageUrlResolver() {
    const urlMap = new Map();
    const loading = new Set();

    function findImageAttachment(sourcePath, rawTarget) {
      const targetName = String(rawTarget || '').split(/[?#]/)[0].split(/[\\/]/).pop()?.toLowerCase();
      if (!targetName) return null;
      const parsed = parseLogicalPath(sourcePath);
      const allRecs = safeRecords();
      const owner = parsed.recordId ? allRecs.find(r => r.id === parsed.recordId) : null;
      const candidates = [];
      if (owner) candidates.push(owner);
      if (owner?.folderId) {
        for (const r of allRecs) if (r.id !== owner.id && r.folderId === owner.folderId) candidates.push(r);
      }
      for (const r of candidates) {
        const found = (r.attachments || []).find(
          a => isImageAttachment(a) && String(a.name || '').toLowerCase() === targetName
        );
        if (found) return found;
      }
      for (const r of allRecs) {
        const found = (r.attachments || []).find(
          a => isImageAttachment(a) && String(a.name || '').toLowerCase() === targetName
        );
        if (found) return found;
      }
      return null;
    }

    return {
      resolve(sourcePath, target, onReady) {
        const att = findImageAttachment(sourcePath, target);
        if (!att) return null;
        if (urlMap.has(att.id)) return urlMap.get(att.id);
        const pid = safeProfileId();
        if (!loading.has(att.id) && typeof readBlob === 'function' && pid) {
          loading.add(att.id);
          void readBlob(att.id, pid, { fromSync: true })
            .then(blob => {
              if (!blob) return;
              const u = URL.createObjectURL(blob);
              urlMap.set(att.id, u);
              onReady?.();
            })
            .catch(() => {})
            .finally(() => loading.delete(att.id));
        }
        return null;
      },
      dispose() {
        for (const u of urlMap.values()) URL.revokeObjectURL(u);
        urlMap.clear();
      }
    };
  }

  function renderMathWithKatex(latex, el, displayMode) {
    if (typeof katex === 'undefined' || typeof katex.render !== 'function') return false;
    try {
      katex.render(String(latex || ''), el, { displayMode: !!displayMode, throwOnError: false });
      return true;
    } catch {
      return false;
    }
  }

  function renderCodeWithHljs(code, lang, el) {
    const doc = el.ownerDocument || document;
    const pre = doc.createElement('pre');
    pre.className = 'hljs';
    const codeEl = doc.createElement('code');
    if (lang) codeEl.className = 'language-' + lang;
    // 严格遵守零 innerHTML，用文本节点保底并在 hljs 可用时仅做安全 DOM 片段解析
    if (typeof hljs !== 'undefined' && typeof hljs.highlight === 'function' && lang && hljs.getLanguage?.(lang)) {
      try {
        const highlighted = hljs.highlight(String(code || ''), { language: lang, ignoreIllegals: true }).value;
        const parsed = new DOMParser().parseFromString('<code>' + highlighted + '</code>', 'text/html');
        const safeCode = parsed.body.firstElementChild;
        if (safeCode) {
          for (const node of [...safeCode.childNodes]) codeEl.append(doc.importNode(node, true));
          pre.append(codeEl);
          el.replaceChildren(pre);
          return true;
        }
      } catch {}
    }
    codeEl.textContent = String(code || '');
    pre.append(codeEl);
    el.replaceChildren(pre);
    return true;
  }

  // ── Profile 级 mindBraidStore 持久化（400ms 防抖 + 自提交守卫） ──
  function loadStore() {
    const p = safeProfile();
    if (!p || !p.mindBraidStore || typeof p.mindBraidStore !== 'object') return null;
    return structuredClone(p.mindBraidStore);
  }

  function scheduleSaveStore(nextStore) {
    const live = safeProfile();
    const targetProfileId = safeProfileId();
    if (!live || !targetProfileId) return;
    live.mindBraidStore = nextStore ? structuredClone(nextStore) : null;
    pendingStoreSnapshot = { profileId: targetProfileId, store: live.mindBraidStore };
    clearTimeout(storeSaveTimer);
    storeSaveTimer = setTimeout(async () => {
      if (typeof appState === 'undefined' || typeof ready === 'undefined' || !ready || typeof commitState !== 'function') return;
      const snap = pendingStoreSnapshot;
      pendingStoreSnapshot = null;
      if (!snap?.profileId) return;
      internalCommitDepth++;
      try {
        const next = structuredClone(appState);
        const p = next.profiles.find(x => x.id === snap.profileId);
        if (p) {
          p.mindBraidStore = snap.store ? structuredClone(snap.store) : null;
          await commitState(next);
        }
      } catch {} finally {
        setTimeout(() => { internalCommitDepth = Math.max(0, internalCommitDepth - 1); }, 40);
      }
    }, 400);
  }

  // ── 同步备份恢复 UUID 路径重映射（严格按 stagedEntries 过滤跳过记录，合并自定义样式库与演说 Deck） ──
  function filterAndRemapDict(dict, allowedRecIds, pathMap) {
    if (!dict || typeof dict !== 'object') return null;
    const out = {};
    for (const [key, val] of Object.entries(dict)) {
      const parsed = parseLogicalPath(key);
      if (parsed.recordId && !allowedRecIds.has(parsed.recordId)) continue;
      const mappedKey = Object.prototype.hasOwnProperty.call(pathMap, key) ? pathMap[key] : key;
      out[mappedKey] = val && typeof val === 'object' && 'path' in val ? { ...val, path: mappedKey } : val;
    }
    return out;
  }

  function mergeLibraryItems(existing, incoming) {
    const base = Array.isArray(existing) ? [...existing] : [];
    const seen = new Set(base.map(item => item?.id).filter(Boolean));
    for (const item of Array.isArray(incoming) ? incoming : []) {
      if (item?.id && !seen.has(item.id)) {
        seen.add(item.id);
        base.push(item);
      }
    }
    return base;
  }

  function mergeFromBackup(profile, source, stagedEntries) {
    if (!profile || !source?.mindBraidStore || typeof source.mindBraidStore !== 'object') return;
    const incoming = structuredClone(source.mindBraidStore);
    const allowedRecIds = new Set();
    const pathMap = {};
    for (const entry of stagedEntries || []) {
      const recId = entry?.note?.id;
      if (!recId) continue;
      allowedRecIds.add(recId);
      const map = entry?.attachmentIds;
      if (!map || typeof map.entries !== 'function') continue;
      for (const [oldId, newId] of map.entries()) {
        if (oldId && newId && oldId !== newId) {
          pathMap[makeAttachmentPath(recId, oldId)] = makeAttachmentPath(recId, newId);
        }
      }
    }

    const annDocs = filterAndRemapDict(incoming.annotations?.documents, allowedRecIds, pathMap);
    const legacyAnnDocs = filterAndRemapDict(incoming.documentAnnotations, allowedRecIds, pathMap);
    const deckDocs = filterAndRemapDict(incoming.deckStore?.documents, allowedRecIds, pathMap);
    const slideDocs = filterAndRemapDict(incoming.slideshowDecks?.documents, allowedRecIds, pathMap);
    const authoredDocs = filterAndRemapDict(incoming.authoredDecks?.documents, allowedRecIds, pathMap);

    if (!profile.mindBraidStore || typeof profile.mindBraidStore !== 'object') {
      if (incoming.annotations?.documents && annDocs) incoming.annotations.documents = annDocs;
      if (incoming.documentAnnotations && legacyAnnDocs) incoming.documentAnnotations = legacyAnnDocs;
      if (incoming.deckStore?.documents && deckDocs) incoming.deckStore.documents = deckDocs;
      if (incoming.slideshowDecks?.documents && slideDocs) incoming.slideshowDecks.documents = slideDocs;
      if (incoming.authoredDecks?.documents && authoredDocs) incoming.authoredDecks.documents = authoredDocs;
      profile.mindBraidStore = incoming;
      return;
    }

    const target = profile.mindBraidStore;
    if (annDocs && Object.keys(annDocs).length) {
      target.annotations = target.annotations || { version: incoming.annotations?.version || 2, documents: {} };
      target.annotations.documents = { ...(target.annotations.documents || {}), ...annDocs };
    }
    if (legacyAnnDocs && Object.keys(legacyAnnDocs).length) {
      target.documentAnnotations = { ...(target.documentAnnotations || {}), ...legacyAnnDocs };
    }
    if (deckDocs && Object.keys(deckDocs).length) {
      target.deckStore = target.deckStore || { version: incoming.deckStore?.version || 1, documents: {} };
      target.deckStore.documents = { ...(target.deckStore.documents || {}), ...deckDocs };
    }
    if (slideDocs && Object.keys(slideDocs).length) {
      target.slideshowDecks = target.slideshowDecks || { version: incoming.slideshowDecks?.version || 1, documents: {} };
      target.slideshowDecks.documents = { ...(target.slideshowDecks.documents || {}), ...slideDocs };
    }
    if (authoredDocs && Object.keys(authoredDocs).length) {
      target.authoredDecks = target.authoredDecks || { version: incoming.authoredDecks?.version || 1, documents: {} };
      target.authoredDecks.documents = { ...(target.authoredDecks.documents || {}), ...authoredDocs };
    }
    if (incoming.presentationLibrary && typeof incoming.presentationLibrary === 'object') {
      if (!target.presentationLibrary || typeof target.presentationLibrary !== 'object') {
        target.presentationLibrary = incoming.presentationLibrary;
      } else {
        target.presentationLibrary = {
          ...target.presentationLibrary,
          styles: mergeLibraryItems(target.presentationLibrary.styles, incoming.presentationLibrary.styles),
          palettes: mergeLibraryItems(target.presentationLibrary.palettes, incoming.presentationLibrary.palettes)
        };
      }
    }
  }

  function createHostCallbacks({ onMarkdownMutated, onOpenAnotherSource, onNavigateToSource, onImageReady } = {}) {
    const imgResolver = createImageUrlResolver();
    return {
      initialStore: loadStore(),
      onPersistStore: nextStore => scheduleSaveStore(nextStore),
      onReadDocument: async path => {
        const loaded = await readSourceContent(path);
        return loaded ? loaded.content : null;
      },
      onWriteDocument: async (path, content) => {
        await writeSourceContent(path, content);
        onMarkdownMutated?.(path, content);
      },
      onCreateExtractedNote: (targetPath, content, sourcePath) =>
        createExtractedBranchNote(targetPath, content, sourcePath),
      onOpenLink: (sourcePath, target) => resolveAndOpenLink(sourcePath, target, onOpenAnotherSource),
      onNavigateToSource: source => onNavigateToSource?.(source),
      onNotify: msg => notify(msg),
      resolveLocalImageUrl: (sourcePath, target) => imgResolver.resolve(sourcePath, target, onImageReady),
      renderInlineMath: (latex, el) => renderMathWithKatex(latex, el, false),
      renderBlockMath: (latex, el) => renderMathWithKatex(latex, el, true),
      renderCodeBlock: (code, lang, el) => renderCodeWithHljs(code, lang, el),
      disposeImages: () => imgResolver.dispose()
    };
  }

  window.DoNoteMindBraidHost = {
    ensureEngine,
    isInternalCommit,
    listMarkdownSources,
    resolveSourceForRecord,
    readSourceContent,
    writeSourceContent,
    attachMarkdownCopyToRecord,
    createMarkdownNoteRecord,
    importMindMapFile,
    createHostCallbacks,
    loadStore,
    scheduleSaveStore,
    mergeFromBackup,
    makeAttachmentPath,
    makeRecordPath,
    parseLogicalPath
  };
})();
