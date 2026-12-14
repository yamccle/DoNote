/**
 * [INPUT]: 依赖 appState、ready、activeProfile、records、put、readBlob、fileKey、render、openAttachment、showDetail、toast、getAiModelConfig、requestAiChatStream 与懒加载模块 ./milkdown-engine.mjs。
 * [OUTPUT]: 挂载 window.DoNoteNotesStudioHost，提供 Milkdown Crepe 离线懒加载器、Markdown-First 统一读写（无损兼容旧 bodyHtml）、本地图片附件落库与解析、多模态双链检索/跳转/反链同步、大纲提取、场景模板及本机 AI 写作流式桥接。
 * [POS]: 沉浸式所见即所得笔记写作台（Notes Studio）的数据、双链与生态融合层，供 notes-studio-ui.js、notes-studio-popovers.js、pdf-backlinks.js 与 knowledge-tree-data.js 协同调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const CSS_LINK_ID = 'donoteMilkdownCss';
  const ENGINE_URL = './milkdown-engine.mjs';
  const CSS_URL = './milkdown-engine.css';
  const MD_EXT_RE = /\.(md|markdown)$/i;
  const IMG_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
  const PDF_EXT_RE = /\.pdf$/i;
  const PPT_EXT_RE = /\.pptx?$/i;
  const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)$/i;

  let enginePromise = null;
  const imgUrlCache = new Map();

  const NOTE_TEMPLATES = [
    { id: 'blank', name: '空白笔记', desc: '自由写作，点击工具栏或输入 / 插入模块', title: '未命名笔记', tags: ['笔记'], markdown: '# 未命名笔记\n\n在这里开始写作……\n' },
    { id: 'paper', name: '论文精读笔记', desc: '拆解动机、核心公式、实验对比与待办', title: '论文精读笔记', tags: ['论文精读', '笔记'], markdown: '# 论文标题\n\n> **出处链接**：按上方「插入双链」或输入 `[[` 关联库内 PDF 论文\n\n## 一、研究背景与核心问题\n- 核心瓶颈：\n- 现有局限：\n\n## 二、核心方法与关键公式\n$$\n\\mathcal{L} = \\mathcal{L}_{\\text{task}} + \\lambda \\mathcal{L}_{\\text{reg}}\n$$\n\n## 三、关键实验对比\n| 方法 | 核心指标 | 优势与局限 |\n| --- | --- | --- |\n| Baseline | — | — |\n| 本文方法 | — | — |\n\n## 四、启发与后续待办\n- [ ] 复现关键模块\n- [ ] 整理进知识脉络\n' },
    { id: 'experiment', name: '实验与仿真记录', desc: '记录目标、参数表、截图与问题排查', title: '实验记录', tags: ['实验记录', '笔记'], markdown: '# 实验与仿真记录\n\n## 1. 实验目标\n- 验证假设：\n\n## 2. 参数配置\n| 参数项 | 设定值 | 说明 |\n| --- | --- | --- |\n| 变量 A | — | — |\n| 变量 B | — | — |\n\n## 3. 结果与现象分析\n可直接粘贴或上传仿真截图到此处。\n\n## 4. 下一步改进\n- [ ] 调整参数复测\n' },
    { id: 'meeting', name: '会议与周报纪要', desc: '本周完成、阻塞讨论与下周计划', title: '组会与工作周报', tags: ['周报', '笔记'], markdown: '# 本周进展与纪要\n\n## 本周完成\n- [x] 完成事项一\n- [ ] 进行中事项二\n\n## 遇到的问题与结论\n> 记录关键讨论结论或风险点。\n\n## 下周计划\n1. 优先任务一\n2. 优先任务二\n' }
  ];

  const safeRecords = () => { try { return typeof records !== 'undefined' && Array.isArray(records) ? records : []; } catch { return []; } };
  const safeProfileId = () => { try { return typeof appState !== 'undefined' && appState ? String(appState.activeId || '') : ''; } catch { return ''; } };
  const notify = msg => { if (!msg) return; try { if (typeof toast === 'function') toast(String(msg)); } catch {} };
  const sanitizeFileName = (raw, fallback) => String(raw || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72) || fallback || '未命名笔记';
  const isMarkdownAttachment = file => Boolean(file && (MD_EXT_RE.test(file.name || '') || file.mime === 'text/markdown'));
  const isImageAttachment = file => Boolean(file && (/^image\//i.test(file.mime || '') || IMG_EXT_RE.test(file.name || '')));
  const findPrimaryMarkdownAttachment = rec => (rec && Array.isArray(rec.attachments) ? rec.attachments.find(isMarkdownAttachment) || null : null);
  const formatTimeSec = sec => { const n = Math.max(0, Math.floor(Number(sec) || 0)); return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); };

  function ensureStylesheet() {
    if (document.getElementById(CSS_LINK_ID)) return;
    const link = document.createElement('link');
    link.id = CSS_LINK_ID; link.rel = 'stylesheet'; link.href = CSS_URL;
    document.head.append(link);
  }

  async function ensureEngine() {
    if (location.protocol === 'file:') throw new Error('离线写作台需在桌面端或本地 HTTP 服务下加载，file:// 协议受浏览器安全策略限制。');
    ensureStylesheet();
    if (!enginePromise) enginePromise = import(ENGINE_URL).catch(err => { enginePromise = null; throw err; });
    return enginePromise;
  }

  function htmlToMarkdown(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) return node.data;
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName;
      const inner = () => [...node.childNodes].map(walk).join('');
      if (tag === 'BR') return '\n';
      if (tag === 'HR') return '\n---\n\n';
      if (/^H[1-6]$/.test(tag)) return '\n' + '#'.repeat(Number(tag[1])) + ' ' + inner().trim() + '\n\n';
      if (tag === 'STRONG' || tag === 'B') { const t = inner().trim(); return t ? `**${t}**` : ''; }
      if (tag === 'EM' || tag === 'I') { const t = inner().trim(); return t ? `*${t}*` : ''; }
      if (tag === 'DEL' || tag === 'S') { const t = inner().trim(); return t ? `~~${t}~~` : ''; }
      if (tag === 'CODE' && node.parentElement?.tagName !== 'PRE') return '`' + node.textContent + '`';
      if (tag === 'PRE') return '\n```\n' + (node.textContent || '').trimEnd() + '\n```\n\n';
      if (tag === 'BLOCKQUOTE') return '\n' + inner().trim().split('\n').map(l => '> ' + l).join('\n') + '\n\n';
      if (tag === 'A') {
        const nid = node.getAttribute('data-note-id');
        const label = inner().trim() || node.getAttribute('href') || '链接';
        if (nid) return `[${label}](#donote-note/${nid})`;
        const href = node.getAttribute('href') || '';
        return href ? `[${label}](${href})` : label;
      }
      if (tag === 'LI') {
        const checked = node.getAttribute('data-checked');
        return (checked === '1' ? '- [x] ' : checked === '0' ? '- [ ] ' : '- ') + inner().trim() + '\n';
      }
      if (tag === 'UL' || tag === 'OL') return '\n' + inner() + '\n';
      if (tag === 'P' || tag === 'DIV') { const t = inner().trim(); return t ? t + '\n\n' : ''; }
      return inner();
    };
    return walk(tpl.content).replace(/\n{3,}/g, '\n\n').trim();
  }

  function markdownToPlainSummary(md) {
    return String(md || '')
      .replace(/```[\s\S]*?```/g, m => m.replace(/```[^\n]*\n?|\n?```/g, ' '))
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '').replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
      .replace(/^\s*>\s?/gm, '').replace(/[*_~`]+/g, '').replace(/\n{3,}/g, '\n\n').trim();
  }

  function deriveHeadingTitle(md) {
    const m = String(md || '').match(/^\s*#\s+(.+?)\s*$/m);
    if (m && m[1]) return m[1].replace(/[*_`[\]()]+/g, '').trim().slice(0, 120);
    const first = markdownToPlainSummary(md).split(/\r?\n/).map(s => s.trim()).find(Boolean);
    return first ? first.slice(0, 48) : '';
  }

  function extractMarkdownSignals(md, allRecs) {
    const text = String(md || '').replace(/```[\s\S]*?```/g, '');
    const researchIds = new Set(), resourceIds = new Set(), citations = [], seenCite = new Set();
    const attOwnerMap = new Map(), titleMap = new Map();
    for (const r of allRecs) {
      const t = String(r.title || '').trim().toLowerCase();
      if (t && !titleMap.has(t)) titleMap.set(t, r);
      for (const a of (r.attachments || [])) { if (a?.id) attOwnerMap.set(a.id, { record: r, file: a }); }
    }
    const linkRe = /\[([^\]]*)\]\(((?:#donote-|donote:\/\/)[^)\s]+)\)/g;
    let m;
    while ((m = linkRe.exec(text)) !== null) {
      const label = (m[1] || '').trim();
      const rawRef = m[2].startsWith('#donote-') ? 'donote://' + m[2].slice('#donote-'.length) : m[2];
      try {
        const parsed = new URL(rawRef);
        if (parsed.hostname === 'note') {
          const rid = parsed.pathname.replace(/^\/+/, '');
          if (rid) researchIds.add(rid);
        } else if (parsed.hostname === 'att') {
          const fileId = parsed.pathname.replace(/^\/+/, '');
          const page = Number(parsed.searchParams.get('page') || 0) || 0;
          const time = Number(parsed.searchParams.get('t') || 0) || 0;
          const owner = attOwnerMap.get(fileId);
          if (owner?.record?.id) resourceIds.add(owner.record.id);
          const citeKey = `${fileId}:${page}:${time}`;
          if (fileId && !seenCite.has(citeKey)) {
            seenCite.add(citeKey);
            citations.push({ fileId, resourceId: owner?.record?.id || '', page: page > 0 ? page : 1, hasExplicitPage: page > 0, time: time > 0 ? time : 0, label: label || owner?.file?.name || owner?.record?.title || '' });
          }
        }
      } catch {}
    }
    const wikiRe = /\[\[([^[\]|#]+)(?:#([^[\]|]+))?(?:\|([^[\]]+))?\]\]/g;
    while ((m = wikiRe.exec(text)) !== null) {
      const hit = titleMap.get((m[1] || '').trim().toLowerCase());
      if (hit) (hit.type === 'resource' ? resourceIds : researchIds).add(hit.id);
    }
    const tags = new Set();
    const tagRe = /(?:^|\s)#([\u4e00-\u9fa5a-zA-Z][\u4e00-\u9fa5a-zA-Z0-9_-]{1,24})(?=$|[\s,，。；;])/g;
    while ((m = tagRe.exec(text)) !== null) { if (m[1]) tags.add(m[1]); }
    return { researchIds: [...researchIds], resourceIds: [...resourceIds], citations, tags: [...tags] };
  }

  function listStudioNotes(query = '', kindFilter = 'all') {
    const q = String(query || '').trim().toLowerCase();
    const all = safeRecords().filter(rec => {
      if (!rec || rec.flashcardKind) return false;
      const hasMd = Boolean(findPrimaryMarkdownAttachment(rec));
      if (rec.type === 'resource' && !hasMd) return false;
      if (kindFilter === 'md' && !hasMd) return false;
      if (kindFilter === 'paper' && rec.type !== 'paper') return false;
      if (kindFilter === 'journal' && rec.type !== 'journal' && rec.type !== 'study') return false;
      if (kindFilter === 'plan' && rec.type !== 'plan') return false;
      return true;
    });
    const filtered = q ? all.filter(r => String(r.title || '').toLowerCase().includes(q) || String(r.body || '').toLowerCase().includes(q) || (r.tags || []).some(t => String(t).toLowerCase().includes(q))) : all;
    return filtered.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      const am = findPrimaryMarkdownAttachment(a) ? 1 : 0, bm = findPrimaryMarkdownAttachment(b) ? 1 : 0;
      if (am !== bm && !q) return bm - am;
      return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
    });
  }

  async function readNoteMarkdown(rec) {
    if (!rec) return { markdown: '', file: null, isLegacyRich: false };
    const profileId = safeProfileId(), mdFile = findPrimaryMarkdownAttachment(rec);
    if (mdFile && profileId && typeof readBlob === 'function') {
      try {
        const blob = await readBlob(mdFile.id, profileId, { fromSync: true });
        if (blob) return { markdown: await blob.text(), file: mdFile, isLegacyRich: false };
      } catch {}
    }
    if (typeof rec.bodyHtml === 'string' && rec.bodyHtml.trim()) return { markdown: htmlToMarkdown(rec.bodyHtml), file: null, isLegacyRich: true };
    return { markdown: String(rec.body || ''), file: null, isLegacyRich: false };
  }

  async function createStudioNote({ templateId = 'blank', title = '', folderId = '', type = 'paper', tags = [] } = {}) {
    if (typeof put !== 'function' || typeof fileKey !== 'function') throw new Error('记录库尚未就绪，请先打开工作台。');
    const profileId = safeProfileId();
    if (!profileId) throw new Error('未找到活动工作台。');
    const tpl = NOTE_TEMPLATES.find(t => t.id === templateId) || NOTE_TEMPLATES[0];
    const now = new Date().toISOString();
    const finalTitle = String(title || '').trim() || tpl.title;
    const mdText = title ? tpl.markdown.replace(/^#\s+.+$/m, '# ' + finalTitle) : tpl.markdown;
    const blob = new Blob([mdText], { type: 'text/markdown;charset=utf-8' });
    const fileId = crypto.randomUUID(), recId = crypto.randomUUID();
    const validType = (typeof templates !== 'undefined' && Object.hasOwn(templates, type)) ? type : 'paper';
    const rec = {
      id: recId, type: validType, title: finalTitle, date: now.slice(0, 10),
      status: (typeof statusOptions !== 'undefined' && Array.isArray(statusOptions[validType])) ? statusOptions[validType][0] : '记录中',
      folderId: folderId || '', tags: [...new Set([...(tpl.tags || []), ...(tags || [])])].filter(Boolean),
      body: markdownToPlainSummary(mdText),
      attachments: [{ id: fileId, name: sanitizeFileName(finalTitle, '未命名笔记') + '.md', mime: 'text/markdown', size: blob.size, updatedAt: now }],
      researchLinks: [], relatedResources: [], markdownCitations: [], notesStudioManaged: true, createdAt: now, updatedAt: now
    };
    await put(rec, [{ key: fileKey(profileId, fileId), blob }]);
    if (typeof render === 'function') render({ listOnly: true });
    window.dispatchEvent(new CustomEvent('workspace-records-changed', { detail: { recordId: recId, source: 'notes-studio' } }));
    return { record: rec, file: rec.attachments[0], markdown: mdText };
  }

  async function saveNoteMarkdown(recordId, markdown, metaPatch = {}) {
    if (typeof put !== 'function' || typeof fileKey !== 'function') throw new Error('记录库尚未就绪。');
    const profileId = safeProfileId(), allRecs = safeRecords(), rec = allRecs.find(r => r.id === recordId);
    if (!rec || !profileId) throw new Error('目标笔记不存在。');
    const now = new Date().toISOString(), text = String(markdown ?? '');
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    let mdFile = findPrimaryMarkdownAttachment(rec);
    const nextAttachments = Array.isArray(rec.attachments) ? rec.attachments.map(a => ({ ...a })) : [];
    const explicitTitle = typeof metaPatch.title === 'string' ? metaPatch.title.trim() : '';
    const derived = deriveHeadingTitle(text);
    const nextTitle = explicitTitle || ((!rec.title || rec.title === '未命名笔记' || rec.title === '无标题记录') && derived ? derived : rec.title) || '未命名笔记';

    if (mdFile) {
      const idx = nextAttachments.findIndex(a => a.id === mdFile.id);
      if (idx >= 0) { nextAttachments[idx] = { ...nextAttachments[idx], size: blob.size, mime: 'text/markdown', updatedAt: now }; mdFile = nextAttachments[idx]; }
    } else {
      mdFile = { id: crypto.randomUUID(), name: sanitizeFileName(nextTitle, '未命名笔记') + '.md', mime: 'text/markdown', size: blob.size, updatedAt: now };
      nextAttachments.unshift(mdFile);
    }

    const sig = extractMarkdownSignals(text, allRecs);
    const prevAutoResearch = new Set(Array.isArray(rec.notesStudioAutoLinks) ? rec.notesStudioAutoLinks : []);
    const nextResearchLinks = [...new Set([...(rec.researchLinks || []).filter(id => !prevAutoResearch.has(id)), ...sig.researchIds])].filter(id => id !== rec.id);
    const prevAutoRes = new Set(Array.isArray(rec.notesStudioAutoResources) ? rec.notesStudioAutoResources : []);
    const nextRelatedResources = [...new Set([...(rec.relatedResources || []).filter(id => !prevAutoRes.has(id)), ...sig.resourceIds])].filter(id => id !== rec.id);
    const baseTags = Array.isArray(metaPatch.tags) ? metaPatch.tags : (Array.isArray(rec.tags) ? rec.tags : []);
    const nextRec = {
      ...rec, ...metaPatch, title: nextTitle, tags: [...new Set([...baseTags, ...sig.tags])].filter(Boolean),
      body: markdownToPlainSummary(text), attachments: nextAttachments,
      researchLinks: nextResearchLinks, relatedResources: nextRelatedResources, markdownCitations: sig.citations,
      notesStudioAutoLinks: sig.researchIds, notesStudioAutoResources: sig.resourceIds, notesStudioManaged: true, updatedAt: now
    };
    await put(nextRec, [{ key: fileKey(profileId, mdFile.id), blob }]);
    Object.assign(rec, nextRec);
    if (typeof render === 'function') render({ listOnly: true });
    window.dispatchEvent(new CustomEvent('workspace-records-changed', { detail: { recordId: rec.id, source: 'notes-studio' } }));
    return { record: rec, file: mdFile, blob };
  }

  async function uploadImageForNote(recordId, file) {
    if (!file || typeof put !== 'function' || typeof fileKey !== 'function') throw new Error('无法保存图片附件。');
    const profileId = safeProfileId(), rec = safeRecords().find(r => r.id === recordId);
    if (!rec || !profileId) throw new Error('请先选择或创建一篇笔记。');
    const extMatch = String(file.name || '').match(/\.(png|jpe?g|webp|gif|bmp|svg)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : (file.type === 'image/jpeg' ? 'jpg' : 'png');
    const fileId = crypto.randomUUID(), fileName = 'img-' + Date.now().toString(36) + '-' + fileId.slice(0, 6) + '.' + ext;
    const now = new Date().toISOString();
    const att = { id: fileId, name: fileName, mime: file.type || 'image/' + (ext === 'jpg' ? 'jpeg' : ext), size: file.size || 0, inlineImage: true, updatedAt: now };
    const nextRec = { ...rec, attachments: [...(rec.attachments || []), att], updatedAt: now };
    await put(nextRec, [{ key: fileKey(profileId, fileId), blob: file }]);
    Object.assign(rec, nextRec);
    imgUrlCache.set(`${profileId}:${fileId}`, URL.createObjectURL(file));
    return fileName;
  }

  async function resolveImageUrl(recordId, rawSrc) {
    const src = String(rawSrc || '').trim();
    if (!src || /^(https?:|data:|blob:)/i.test(src)) return src;
    const profileId = safeProfileId();
    if (!profileId || typeof readBlob !== 'function') return src;
    const cleanName = decodeURIComponent(src.split(/[?#]/)[0]).split('/').pop().toLowerCase();
    const allRecs = safeRecords(), owner = allRecs.find(r => r.id === recordId);
    let targetAtt = owner?.attachments?.find(a => isImageAttachment(a) && (a.name || '').toLowerCase() === cleanName);
    if (!targetAtt && owner?.folderId) {
      for (const r of allRecs) {
        if (r.folderId !== owner.folderId) continue;
        targetAtt = (r.attachments || []).find(a => isImageAttachment(a) && (a.name || '').toLowerCase() === cleanName);
        if (targetAtt) break;
      }
    }
    if (!targetAtt) return src;
    const cacheKey = `${profileId}:${targetAtt.id}`;
    if (imgUrlCache.has(cacheKey)) return imgUrlCache.get(cacheKey);
    try {
      const blob = await readBlob(targetAtt.id, profileId, { fromSync: true });
      if (!blob) return src;
      const url = URL.createObjectURL(blob);
      imgUrlCache.set(cacheKey, url);
      return url;
    } catch { return src; }
  }

  function searchLinkCandidates(query = '', filterKind = 'all', excludeRecordId = '') {
    const q = String(query || '').trim().toLowerCase(), items = [];
    for (const r of safeRecords()) {
      if (!r || r.flashcardKind || r.id === excludeRecordId) continue;
      const atts = Array.isArray(r.attachments) ? r.attachments : [];
      const pdfAtt = atts.find(a => PDF_EXT_RE.test(a.name || '') || a.mime === 'application/pdf');
      const videoAtt = atts.find(a => VIDEO_EXT_RE.test(a.name || '') || /^video\//i.test(a.mime || ''));
      const pptAtt = atts.find(a => PPT_EXT_RE.test(a.name || ''));
      let item;
      if (pdfAtt) {
        const page = Number(r.readerProgress?.page || 0);
        item = { kind: 'pdf', recordId: r.id, fileId: pdfAtt.id, title: r.title || pdfAtt.name, subtitle: page > 0 ? `PDF 文献 · 读至第 ${page} 页` : 'PDF 文献', badge: page > 0 ? `PDF · p.${page}` : 'PDF', href: `#donote-att/${pdfAtt.id}${page > 0 ? '?page=' + page : ''}`, insertLabel: page > 0 ? `${r.title || pdfAtt.name} (p.${page})` : (r.title || pdfAtt.name), searchBlob: `${r.title || ''} ${pdfAtt.name || ''} ${(r.tags || []).join(' ')} ${r.author || ''}`.toLowerCase() };
      } else if (videoAtt) {
        const t = Math.floor(Number(r.readerProgress?.time || 0));
        item = { kind: 'media', recordId: r.id, fileId: videoAtt.id, title: r.title || videoAtt.name, subtitle: t > 0 ? `视频 · 播至 ${formatTimeSec(t)}` : '课程视频', badge: t > 0 ? `视频 · ${formatTimeSec(t)}` : '视频', href: `#donote-att/${videoAtt.id}${t > 0 ? '?t=' + t : ''}`, insertLabel: t > 0 ? `${r.title || videoAtt.name} (${formatTimeSec(t)})` : (r.title || videoAtt.name), searchBlob: `${r.title || ''} ${videoAtt.name || ''} ${(r.tags || []).join(' ')}`.toLowerCase() };
      } else if (pptAtt) {
        item = { kind: 'media', recordId: r.id, fileId: pptAtt.id, title: r.title || pptAtt.name, subtitle: '讲义 PPT', badge: 'PPT', href: `#donote-att/${pptAtt.id}`, insertLabel: r.title || pptAtt.name, searchBlob: `${r.title || ''} ${pptAtt.name || ''} ${(r.tags || []).join(' ')}`.toLowerCase() };
      } else if (r.webArticle) {
        item = { kind: 'web', recordId: r.id, title: r.title || '网页收藏', subtitle: '离线网页收藏', badge: '网页', href: `#donote-note/${r.id}`, insertLabel: r.title || '网页收藏', searchBlob: `${r.title || ''} ${(r.tags || []).join(' ')}`.toLowerCase() };
      } else {
        const typeLabel = (typeof names !== 'undefined' && names[r.type]) || '笔记';
        item = { kind: 'note', recordId: r.id, title: r.title || '未命名笔记', subtitle: `${typeLabel}${r.date ? ' · ' + r.date : ''}`, badge: findPrimaryMarkdownAttachment(r) ? 'MD 笔记' : typeLabel, href: `#donote-note/${r.id}`, insertLabel: r.title || '未命名笔记', searchBlob: `${r.title || ''} ${(r.tags || []).join(' ')} ${String(r.body || '').slice(0, 200)}`.toLowerCase() };
      }
      if (filterKind !== 'all' && item.kind !== filterKind) continue;
      if (q && !item.searchBlob.includes(q)) continue;
      items.push(item);
    }
    return items.slice(0, 30);
  }

  async function navigateDonoteLink(href, { onOpenNote } = {}) {
    const raw = String(href || '').trim();
    if (!raw) return false;
    if (/^https?:\/\//i.test(raw)) { window.open(raw, '_blank', 'noopener,noreferrer'); return true; }
    if (!raw.startsWith('#donote-') && !raw.startsWith('donote://')) return false;
    const normalized = raw.startsWith('#donote-') ? 'donote://' + raw.slice('#donote-'.length) : raw;
    try {
      const parsed = new URL(normalized), allRecs = safeRecords();
      if (parsed.hostname === 'note') {
        const rec = allRecs.find(r => r.id === parsed.pathname.replace(/^\/+/, ''));
        if (!rec) { notify('目标笔记不存在或已移入回收站。'); return true; }
        if (rec.webArticle && typeof showDetail === 'function') { showDetail(rec.id); return true; }
        if (typeof onOpenNote === 'function') { onOpenNote(rec); return true; }
        if (typeof showDetail === 'function') showDetail(rec.id);
        return true;
      }
      if (parsed.hostname === 'att') {
        const fileId = parsed.pathname.replace(/^\/+/, ''), page = Number(parsed.searchParams.get('page') || 0) || 0, time = Number(parsed.searchParams.get('t') || 0) || 0;
        let found = null;
        for (const r of allRecs) { const f = (r.attachments || []).find(a => a.id === fileId); if (f) { found = { record: r, file: f }; break; } }
        if (!found) { notify('未找到关联附件，可能已被移除。'); return true; }
        if (window.DoNoteCompanionReader?.isActive?.() && page > 0) { window.DoNoteCompanionReader.focusCitation?.({ fileId, page }); return true; }
        if (typeof openAttachment === 'function') {
          await openAttachment(found.file);
          if (page > 0 && typeof readingSession !== 'undefined' && readingSession?.showPage) setTimeout(() => { void readingSession.showPage(page); }, 180);
          else if (time > 0) setTimeout(() => { const v = document.querySelector('#reader video'); if (v) v.currentTime = time; }, 260);
        }
        return true;
      }
    } catch {}
    return false;
  }

  function extractOutline(md) {
    const headings = []; let inFence = false, idx = 0;
    for (const line of String(md || '').split(/\r?\n/)) {
      if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const m = line.match(/^\s*(#{1,4})\s+(.+?)\s*$/);
      if (m) headings.push({ level: m[1].length, text: m[2].replace(/\*\*|__|[`~]+/g, '').replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$)/g, '$1').trim(), index: idx++ });
    }
    return headings;
  }

  function getLinkedAndBacklinks(recordId, currentMarkdown = '') {
    const allRecs = safeRecords(), byId = new Map(allRecs.map(r => [r.id, r])), rec = byId.get(recordId);
    const outgoing = [], incoming = [];
    if (!rec) return { outgoing, incoming };
    const sig = extractMarkdownSignals(currentMarkdown, allRecs), seenOut = new Set();
    for (const cite of sig.citations) {
      const key = 'att:' + cite.fileId + ':' + cite.page;
      if (seenOut.has(key)) continue; seenOut.add(key);
      const targetRec = byId.get(cite.resourceId);
      outgoing.push({ kind: cite.time > 0 ? 'media' : 'pdf', title: cite.label || targetRec?.title || '关联资料', badge: cite.time > 0 ? formatTimeSec(cite.time) : (cite.hasExplicitPage ? `p.${cite.page}` : '资料'), href: `#donote-att/${cite.fileId}${cite.hasExplicitPage ? '?page=' + cite.page : (cite.time > 0 ? '?t=' + cite.time : '')}` });
    }
    for (const rid of [...new Set([...sig.researchIds, ...(rec.researchLinks || [])])]) {
      const target = byId.get(rid);
      if (!target || seenOut.has('note:' + rid)) continue; seenOut.add('note:' + rid);
      outgoing.push({ kind: 'note', title: target.title || '未命名笔记', badge: (typeof names !== 'undefined' && names[target.type]) || '笔记', href: `#donote-note/${target.id}` });
    }
    for (const other of allRecs) {
      if (!other || other.id === recordId || other.flashcardKind) continue;
      if ((other.researchLinks || []).includes(recordId) || (other.relatedResources || []).includes(recordId) || (other.markdownCitations || []).some(c => c.resourceId === recordId)) {
        incoming.push({ recordId: other.id, title: other.title || '未命名记录', badge: (typeof names !== 'undefined' && names[other.type]) || '记录', date: other.date || '', href: `#donote-note/${other.id}` });
      }
    }
    return { outgoing, incoming };
  }

  const AI_PRESETS = {
    polish: '请用清晰、自然、学术且精炼的中文润色以下内容，保留原意与 Markdown/LaTeX 结构，直接输出润色后的 Markdown 正文：',
    expand: '请围绕以下段落进行有条理的学术扩写，补充逻辑论证与关键要点，直接输出 Markdown 正文：',
    summarize: '请为以下内容提炼清晰的结构化要点摘要（使用 Markdown 列表），控制在 5 条以内：',
    latex: '请将以下数学描述或公式转化为标准 Markdown + LaTeX（块公式用 $$...$$，行内用 $...$），并简要解释符号含义：',
    translate: '请将以下内容进行专业学术中英互译（中文译为地道英文，英文译为通顺中文），保留 Markdown 结构：'
  };

  async function runAiAssist({ action = 'polish', selectedText = '', fullMarkdown = '', customPrompt = '', onDelta, signal } = {}) {
    if (typeof getAiModelConfig !== 'function' || typeof requestAiChatStream !== 'function') throw new Error('AI 写作服务模块未加载。');
    const config = await getAiModelConfig(safeProfileId(), 'reader');
    if (!config?.model) {
      if (typeof openAiModelSettings === 'function') void openAiModelSettings('reader');
      throw new Error('尚未配置 AI 模型，请先在设置中配置文本模型。');
    }
    const instruction = customPrompt?.trim() || AI_PRESETS[action] || AI_PRESETS.polish;
    const targetText = String(selectedText || '').trim() || String(fullMarkdown || '').slice(0, 6000);
    if (!targetText) throw new Error('当前没有可处理的文本，请先输入或选中内容。');
    let acc = '';
    const finalText = await requestAiChatStream(config, [
      { role: 'system', content: '你是 DoNote 内置的专业学术写作助手。请直接输出干净的 Markdown 内容，不要包裹多余的外层解释废话。' },
      { role: 'user', content: instruction + '\n\n---\n' + targetText }
    ], { signal, onDelta: chunk => { acc += chunk; onDelta?.(acc); } });
    return finalText || acc;
  }

  window.DoNoteNotesStudioHost = {
    NOTE_TEMPLATES, ensureEngine, isMarkdownAttachment, findPrimaryMarkdownAttachment, listStudioNotes,
    readNoteMarkdown, createStudioNote, saveNoteMarkdown, uploadImageForNote, resolveImageUrl,
    searchLinkCandidates, navigateDonoteLink, extractOutline, extractMarkdownSignals,
    getLinkedAndBacklinks, runAiAssist, htmlToMarkdown, markdownToPlainSummary
  };
})();
