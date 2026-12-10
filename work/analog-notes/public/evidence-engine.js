/**
 * [INPUT]: 读取 records、pdf-search.js 分段页面索引、pdf-annotations.js 批注、视频双语字幕/定格批注与网页快照。
 * [OUTPUT]: 挂载 window.DoNoteEvidence，提供多模态重叠切片检索（证据只锚定文章原文，笔记仅作参考、不进入证据池）、三态确定性引文校验、分页读取与研究上下文聚合。
 * [POS]: 支撑「课题研究工坊 (Studio)」、单文档精读问答与 ai-bridge MCP 只读工具的统一检索与引文核验核心（回跳与草稿见 evidence-provenance.js）。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const CHUNK_SIZE = 540;
  const CHUNK_OVERLAP = 88;
  const indexMetaCache = new Map();
  const BILINGUAL_LEXICON = [
    ['abstract', '摘要'], ['introduction', '引言'], ['conclusion', '结论'],
    ['method', '方法'], ['architecture', '架构'], ['innovation', '创新'],
    ['assumption', '假设'], ['limitation', '局限'], ['experiment', '实验'],
    ['simulation', '仿真'], ['kickback', '回踢'], ['latch', '锁存'],
    ['comparator', '比较器'], ['power', '功耗'], ['noise', '噪声'],
    ['offset', '失调'], ['calibration', '校准'], ['linearity', '线性'],
    ['bandwidth', '带宽'], ['gain', '增益'], ['delay', '延迟'],
    ['algorithm', '算法'], ['model', '模型'], ['dataset', '数据集'],
    ['benchmark', '基准'], ['latency', '时延'], ['throughput', '吞吐'],
    ['accuracy', '准确率'], ['efficiency', '效率'], ['ablation', '消融'],
    ['quantization', '量化'], ['optimization', '优化'], ['stability', '稳定性'],
    ['convergence', '收敛'], ['thermal', '热'], ['voltage', '电压'],
    ['current', '电流'], ['frequency', '频率']
  ];

  function expandBilingualQuery(rawQuery, profileId) {
    const q = String(rawQuery || '').trim();
    if (!q) return '';
    const lower = q.toLowerCase();
    const extra = [];
    const pairs = typeof circuitGlossary === 'function'
      ? [...circuitGlossary(profileId), ...BILINGUAL_LEXICON]
      : BILINGUAL_LEXICON;
    for (const row of pairs) {
      const en = Array.isArray(row) ? row[0] : row?.en;
      const zh = Array.isArray(row) ? row[1] : row?.zh;
      if (!en || !zh) continue;
      if (q.includes(zh) && !lower.includes(en.toLowerCase())) extra.push(en);
      else if (lower.includes(en.toLowerCase()) && !q.includes(zh)) extra.push(zh);
    }
    return extra.length ? `${q} ${extra.join(' ')}` : q;
  }

  function formatStamp(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function estimateTokens(text) {
    const str = String(text || '');
    if (!str) return 0;
    let cjk = 0;
    for (const ch of str) {
      const code = ch.codePointAt(0);
      if (code >= 0x2e80 && code <= 0x9fff) cjk++;
    }
    const rest = Math.max(0, str.length - cjk);
    return Math.ceil(cjk * 0.68 + rest / 3.8);
  }

  function normalizeForMatch(text) {
    return String(text || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\u00ad/g, '')
      .replace(/([a-z])-\s+([a-z])/g, '$1$2')
      .replace(/[\s\p{P}\p{S}]+/gu, '');
  }

  function tokenizeText(text, forField = false) {
    const tokens = [];
    const normalized = String(text || '').normalize('NFKC').toLowerCase();
    const words = normalized.match(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}\p{M}_.+-])+/gu) || [];
    for (const word of words) {
      if (!/^\p{Script=Han}/u.test(word)) {
        if (word.length >= 1) tokens.push(word);
        continue;
      }
      const chars = [...word];
      for (let i = 0; i < chars.length; i++) {
        if (forField || chars.length === 1) tokens.push(chars[i]);
        if (i + 1 < chars.length) tokens.push(chars[i] + chars[i + 1]);
      }
    }
    return tokens;
  }

  function chunkText(rawText, maxLen = CHUNK_SIZE, overlap = CHUNK_OVERLAP) {
    const clean = String(rawText || '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];
    const paragraphs = clean.split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
    const chunks = [];
    let buf = '';
    const pushSplit = block => {
      let cursor = 0;
      while (cursor < block.length) {
        let end = Math.min(block.length, cursor + maxLen);
        if (end < block.length) {
          const cut = Math.max(
            block.lastIndexOf('。', end),
            block.lastIndexOf('. ', end),
            block.lastIndexOf('；', end),
            block.lastIndexOf('; ', end),
            block.lastIndexOf(' ', end)
          );
          if (cut > cursor + Math.floor(maxLen * 0.55)) end = cut + 1;
        }
        const piece = block.slice(cursor, end).trim();
        if (piece) chunks.push(piece);
        if (end >= block.length) break;
        cursor = Math.max(cursor + 1, end - overlap);
      }
    };
    for (const para of paragraphs) {
      if (para.length > maxLen) {
        if (buf) { chunks.push(buf); buf = ''; }
        pushSplit(para);
        continue;
      }
      if (!buf) {
        buf = para;
      } else if (buf.length + 2 + para.length <= maxLen) {
        buf += '\n\n' + para;
      } else {
        chunks.push(buf);
        const tail = buf.length > overlap ? buf.slice(-overlap).trim() : '';
        buf = tail && tail.length + 2 + para.length <= maxLen ? tail + '\n' + para : para;
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  }

  function sourceKeyOf(recordId, fileId = '') {
    return fileId ? `file:${recordId}:${fileId}` : `note:${recordId}`;
  }

  function notePlainBody(note) {
    if (!note) return '';
    if (note.body && note.body.trim()) return note.body.trim();
    if (note.bodyHtml && typeof richPlainText === 'function' && typeof safeRichHtml === 'function') {
      return richPlainText(safeRichHtml(note.bodyHtml)).trim();
    }
    return '';
  }

  async function inspectAttachmentReadiness(profileId, note, file) {
    const cacheKey = `${profileId}/${file.id}/${file.size}/${note.updatedAt || ''}`;
    const hit = indexMetaCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 15000) return hit.value;
    let statusLabel = '可检索', indexed = true, pageCount = 0, scannedPages = 0, markCount = 0;
    try {
      if (fileIsPdf(file) || (typeof fileIsPresentation === 'function' && fileIsPresentation(file))) {
        const [idx, marks] = await Promise.all([
          typeof readSearchIndex === 'function' ? readSearchIndex(file.id, profileId).catch(() => null) : null,
          typeof fileAnnotations === 'function' ? fileAnnotations(profileId, file).catch(() => []) : []
        ]);
        markCount = Array.isArray(marks) ? marks.length : 0;
        if (idx && idx.totalPages > 0) {
          pageCount = idx.totalPages;
          scannedPages = idx.scannedPages || 0;
          indexed = scannedPages >= pageCount && idx.pages?.length > 0;
          if (indexed) statusLabel = `已索引 ${idx.pages.length}/${pageCount} 页` + (markCount ? ` · 批注 ${markCount}` : '');
          else if (scannedPages > 0) statusLabel = `部分索引 ${scannedPages}/${pageCount} 页`;
          else statusLabel = `扫描页待 OCR` + (markCount ? ` · 批注 ${markCount}` : '');
        } else {
          indexed = false;
          statusLabel = '首次提问自动建索引' + (markCount ? ` · 批注 ${markCount}` : '');
        }
      } else if (fileIsVideo(file)) {
        const subs = Array.isArray(note.videoSubtitles?.[file.id]) ? note.videoSubtitles[file.id] : [];
        const frames = typeof fileVideoFrameNotes === 'function' ? await fileVideoFrameNotes(profileId, file).catch(() => []) : [];
        markCount = frames.length;
        indexed = subs.length > 0 || frames.length > 0;
        statusLabel = subs.length
          ? `字幕 ${subs.length} 条` + (markCount ? ` · 定格 ${markCount}` : '')
          : markCount ? `定格批注 ${markCount} 条` : '待生成字幕';
      }
    } catch {}
    const value = { indexed, pageCount, scannedPages, markCount, statusLabel };
    if (indexMetaCache.size > 400) indexMetaCache.clear();
    indexMetaCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  async function listSources(profileId = appState?.activeId) {
    const profile = appState?.profiles?.find(p => p.id === profileId);
    if (!profile) return [];
    const reading = profile.reading || {};
    const lastOpenedOf = (...ids) => ids.map(id => reading[id]?.lastOpened).filter(Boolean).sort().pop() || '';
    const list = [];
    const ordered = [...(profile.records || [])]
      .filter(r => !r.flashcardKind)
      .sort((a, b) => String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || '')));

    const pendingInspections = [];
    for (const note of ordered) {
      const folderStr = typeof folderPath === 'function' && note.folderId
        ? folderPath(note.folderId, typeof folderScope === 'function' ? folderScope(note.type) : note.type)
        : '';
      if (note.webArticle) {
        const textLen = (note.webArticle.searchText || note.body || '').length;
        list.push({
          key: sourceKeyOf(note.id, ''),
          sourceType: 'web',
          recordId: note.id,
          fileId: '',
          title: note.title,
          subtitle: note.reference || note.webArticle.url || '已收藏网页',
          folderId: note.folderId || '',
          folderPath: folderStr,
          recordType: note.type,
          tags: note.tags || [],
          indexed: textLen > 0,
          statusLabel: textLen > 0 ? `网页正文 · ${(note.webAnnotations || []).length} 处标注` : '空网页',
          updatedAt: note.updatedAt || note.date || '',
          lastOpenedAt: lastOpenedOf(note.id) || note.webReading?.updatedAt || ''
        });
        continue;
      }
      const mediaFiles = (note.attachments || []).filter(
        f => fileIsPdf(f) || (typeof fileIsPresentation === 'function' && fileIsPresentation(f)) || fileIsVideo(f)
      );
      for (const file of mediaFiles) {
        const kind = fileIsPdf(file) ? 'pdf' : fileIsVideo(file) ? 'video' : 'ppt';
        const slotIndex = list.length;
        list.push(null);
        pendingInspections.push(async () => {
          const meta = await inspectAttachmentReadiness(profileId, note, file);
          list[slotIndex] = {
            key: sourceKeyOf(note.id, file.id),
            sourceType: kind,
            recordId: note.id,
            fileId: file.id,
            fileName: file.name,
            title: mediaFiles.length > 1 ? `${note.title} · ${file.name}` : note.title,
            subtitle: file.name,
            folderId: note.folderId || '',
            folderPath: folderStr,
            recordType: note.type,
            tags: note.tags || [],
            ...meta,
            updatedAt: note.updatedAt || file.addedAt || note.date || '',
            lastOpenedAt: lastOpenedOf(file.id, note.id) || note.readerProgress?.lastOpened || ''
          };
        });
      }
      const plain = notePlainBody(note);
      if (note.type !== 'resource' && (plain.length > 0 || note.pdfEvidence?.length || note.pdfSource)) {
        list.push({
          key: sourceKeyOf(note.id, ''),
          sourceType: 'note',
          recordId: note.id,
          fileId: '',
          title: note.title,
          subtitle: `${names?.[note.type] || note.type} · ${note.status || ''}`,
          folderId: note.folderId || '',
          folderPath: folderStr,
          recordType: note.type,
          tags: note.tags || [],
          indexed: true,
          statusLabel: `${plain.length} 字` + ((note.pdfEvidence?.length || 0) ? ` · 引用 ${note.pdfEvidence.length}` : ''),
          updatedAt: note.updatedAt || note.date || '',
          lastOpenedAt: lastOpenedOf(note.id) || ''
        });
      }
    }
    for (let i = 0; i < pendingInspections.length; i += 8) {
      await Promise.all(pendingInspections.slice(i, i + 8).map(fn => fn()));
    }
    return list.filter(Boolean);
  }

  async function extractSourceChunks(profileId, src, { autoIndex = true, onProgress, signal } = {}) {
    const profile = appState?.profiles?.find(p => p.id === profileId);
    const note = profile?.records?.find(r => r.id === src.recordId);
    if (!note) return [];
    const chunks = [];

    if (src.sourceType === 'pdf' || src.sourceType === 'ppt') {
      const file = (note.attachments || []).find(f => f.id === src.fileId);
      if (!file) return [];
      let idx = typeof readSearchIndex === 'function' ? await readSearchIndex(file.id, profileId).catch(() => null) : null;
      if (autoIndex && (!idx || idx.scannedPages < idx.totalPages)) {
        if (src.sourceType === 'pdf' && typeof buildPdfSearchIndex === 'function') {
          onProgress?.(`正在建立索引：${file.name}`);
          idx = await buildPdfSearchIndex(file, { profileId, signal }).catch(() => idx);
          indexMetaCache.clear();
        }
      }
      const marks = typeof fileAnnotations === 'function' ? await fileAnnotations(profileId, file).catch(() => []) : [];
      const pages = idx?.pages || [];
      for (let pIdx = 0; pIdx < pages.length; pIdx++) {
        const page = pages[pIdx];
        const prevText = pIdx > 0 ? String(pages[pIdx - 1]?.text || '').trim() : '';
        const prevTail = prevText && !/[。！？.!?\n]$/.test(prevText) ? prevText.slice(-110) : '';
        const parts = chunkText(page.text);
        parts.forEach((piece, cIdx) => {
          const textWithBridge = cIdx === 0 && prevTail ? `${prevTail} ${piece}` : piece;
          chunks.push({
            id: `${src.sourceType}:${file.id}:p${page.n}:c${cIdx}`,
            sourceKey: src.key,
            sourceType: src.sourceType,
            recordId: note.id,
            fileId: file.id,
            fileName: file.name,
            title: note.title,
            page: page.n,
            rects: [],
            quote: piece,
            text: textWithBridge,
            isAnnotation: false,
            ocrApprox: Array.isArray(idx?.emptyPages) && idx.emptyPages.includes(page.n),
            locLabel: `P.${page.n}`
          });
        });
      }
      for (const mark of marks || []) {
        const combined = [mark.quote, mark.note ? `【批注】${mark.note}` : ''].filter(Boolean).join('\n').trim();
        if (!combined || !Number.isInteger(mark.page)) continue;
        chunks.push({
          id: `mark:${file.id}:${mark.id}`,
          sourceKey: src.key,
          sourceType: 'annotation',
          originMedia: src.sourceType,
          recordId: note.id,
          fileId: file.id,
          fileName: file.name,
          title: note.title,
          page: mark.page,
          rects: Array.isArray(mark.rects) ? mark.rects : [],
          quote: mark.quote || combined,
          text: combined,
          isAnnotation: true,
          locLabel: `P.${mark.page} 批注`
        });
      }
      return chunks;
    }

    if (src.sourceType === 'video') {
      const file = (note.attachments || []).find(f => f.id === src.fileId);
      if (!file) return [];
      const subs = Array.isArray(note.videoSubtitles?.[file.id]) ? note.videoSubtitles[file.id] : [];
      let bucket = [], startSec = 0;
      const flushWindow = idx => {
        if (!bucket.length) return;
        const text = bucket.map(c => [c.en, c.zh].filter(Boolean).join(' / ')).join(' ');
        const stamp = formatStamp(startSec);
        chunks.push({
          id: `video:${file.id}:w${idx}`,
          sourceKey: src.key,
          sourceType: 'video',
          recordId: note.id,
          fileId: file.id,
          fileName: file.name,
          title: note.title,
          timecode: startSec,
          quote: text.slice(0, 900),
          text: text.slice(0, 1200),
          isAnnotation: false,
          locLabel: stamp
        });
        bucket = [];
      };
      subs.forEach((cue, idx) => {
        if (!bucket.length) startSec = Number(cue.start) || 0;
        bucket.push(cue);
        const span = (Number(cue.end || cue.start) || 0) - startSec;
        if (span >= 26 || bucket.length >= 8) flushWindow(idx);
      });
      flushWindow(subs.length);

      const frames = typeof fileVideoFrameNotes === 'function' ? await fileVideoFrameNotes(profileId, file).catch(() => []) : [];
      for (const f of frames) {
        if (!f.text?.trim()) continue;
        const stamp = formatStamp(f.time);
        chunks.push({
          id: `vframe:${file.id}:${f.id}`,
          sourceKey: src.key,
          sourceType: 'video',
          recordId: note.id,
          fileId: file.id,
          fileName: file.name,
          title: note.title,
          timecode: Number(f.time) || 0,
          quote: f.text.trim(),
          text: `【视频定格批注 ${stamp}】${f.text.trim()}`,
          isAnnotation: true,
          locLabel: `${stamp} 定格`
        });
      }
      return chunks;
    }

    if (src.sourceType === 'web') {
      const webText = [note.webArticle?.searchText, notePlainBody(note)].filter(Boolean).join('\n\n');
      chunkText(webText).forEach((piece, idx) => {
        chunks.push({
          id: `web:${note.id}:c${idx}`,
          sourceKey: src.key,
          sourceType: 'web',
          recordId: note.id,
          fileId: '',
          title: note.title,
          quote: piece,
          text: piece,
          url: note.webArticle?.url || note.url || '',
          isAnnotation: false,
          locLabel: '网页段落'
        });
      });
      return chunks;
    }

    if (src.sourceType === 'note') {
      const body = [notePlainBody(note), ...(Object.values(note.literature || {}).filter(v => typeof v === 'string'))].filter(Boolean).join('\n\n');
      chunkText(body).forEach((piece, idx) => {
        chunks.push({
          id: `note:${note.id}:c${idx}`,
          sourceKey: src.key,
          sourceType: 'note',
          recordId: note.id,
          fileId: '',
          title: note.title,
          quote: piece,
          text: piece,
          isAnnotation: false,
          locLabel: names?.[note.type] || '笔记'
        });
      });
    }
    return chunks;
  }

  async function searchEvidence({
    query = '',
    sourceKeys = null,
    scope = 'all',
    limit = 10,
    profileId = appState?.activeId,
    autoIndex = true,
    onProgress,
    signal
  } = {}) {
    const t0 = performance.now();
    const allSources = await listSources(profileId);
    const keySet = Array.isArray(sourceKeys) && sourceKeys.length ? new Set(sourceKeys) : null;
    const activeSources = allSources.filter(s => {
      if (s.sourceType === 'note') return false; // 笔记仅作参考，不作为索引证据；证据必须锚定文章原文
      if (keySet && !keySet.has(s.key) && !keySet.has(s.recordId) && !keySet.has(s.fileId)) return false;
      if (scope !== 'all' && s.sourceType !== scope) return false;
      return true;
    });

    const cleanQuery = String(query || '').trim();
    const indexMetaCacheRef = cleanQuery ? expandBilingualQuery(cleanQuery, profileId) : '';
    const orderedSources = !keySet && cleanQuery
      ? (() => {
        const qTokens = tokenizeText(indexMetaCacheRef).filter(t => t.length >= 2);
        const titleScore = s => {
          if (!qTokens.length) return 0;
          const hay = `${s.title || ''} ${(s.tags || []).join(' ')} ${s.folderPath || ''}`.toLowerCase();
          return qTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        };
        return [...activeSources].sort((a, b) => (Number(!!b.indexed) - Number(!!a.indexed)) || (titleScore(b) - titleScore(a)));
      })()
      : activeSources;

    const pool = [];
    // 全库检索时限制自动建索引的数量，并优先为标题/标签命中的未索引文献建索引。
    let indexBudget = keySet ? Number.POSITIVE_INFINITY : 6;
    for (const src of orderedSources) {
      signal?.throwIfAborted?.();
      let allowIndex = autoIndex;
      if (autoIndex && !keySet && !src.indexed) {
        if (indexBudget > 0) indexBudget--;
        else allowIndex = false;
      }
      const items = await extractSourceChunks(profileId, src, { autoIndex: allowIndex, onProgress, signal });
      pool.push(...items);
    }

    if (!cleanQuery || pool.length === 0) {
      const top = pool.slice(0, Math.max(1, Math.min(40, limit)));
      return {
        chunks: top,
        scannedChunks: pool.length,
        sourceCount: activeSources.length,
        elapsedMs: +(performance.now() - t0).toFixed(1)
      };
    }

    let ranked = [];
    if (typeof MiniSearch === 'function') {
      const mini = new MiniSearch({
        fields: ['title', 'text'],
        storeFields: ['id'],
        tokenize: tokenizeText,
        searchOptions: {
          boost: { title: 2.2, text: 1 },
          combineWith: 'OR',
          prefix: term => term.length >= 2 && !/\p{Script=Han}/u.test(term),
          fuzzy: term => term.length >= 5 && /^\p{Script=Latin}+$/u.test(term) ? 0.18 : false
        }
      });
      mini.addAll(pool.map(item => ({ id: item.id, title: item.title, text: item.text })));
      const byId = new Map(pool.map(item => [item.id, item]));
      const qNorm = cleanQuery.toLowerCase();
      const origTerms = [...new Set(tokenizeText(cleanQuery, false))];
      const allTerms = [...new Set(tokenizeText(indexMetaCacheRef, false))];
      const literalMap = new Map(mini.search(cleanQuery).map(h => [h.id, h.score]));
      const expandedHits = mini.search(indexMetaCacheRef);
      for (const hit of expandedHits) {
        const chunk = byId.get(hit.id);
        if (!chunk) continue;
        const lower = chunk.text.toLowerCase();
        const litScore = literalMap.get(hit.id) || 0;
        const baseScore = litScore > 0 ? litScore + (hit.score - litScore) * 0.28 : hit.score * 0.45;
        let bonus = chunk.isAnnotation ? 1.28 : 1;
        if (lower.includes(qNorm)) bonus *= 1.45;
        if (/\b\d+(?:\.\d+)?\s*(?:db|dbc|mw|uw|nw|ps|fs|ghz|mhz|khz|bits?|nm|mv|fom)\b/i.test(chunk.text)) bonus *= 1.08;
        const origCov = origTerms.length ? origTerms.filter(t => lower.includes(t)).length / origTerms.length : 0;
        const synCov = allTerms.length ? allTerms.filter(t => lower.includes(t)).length / allTerms.length : 0;
        ranked.push({ chunk, score: baseScore * bonus * (0.55 + 0.85 * origCov + 0.25 * synCov) });
      }
    }

    if (!ranked.length) {
      const qTerms = [...new Set(tokenizeText(indexMetaCacheRef, false))];
      for (const chunk of pool) {
        const lower = `${chunk.title} ${chunk.text}`.toLowerCase();
        const matched = qTerms.filter(t => lower.includes(t)).length;
        if (matched > 0) ranked.push({ chunk, score: matched * (chunk.isAnnotation ? 1.3 : 1) });
      }
    }

    ranked.sort((a, b) => b.score - a.score);
    // Diversify slightly so one huge PDF doesn't monopolize all slots when multiple sources match
    const selected = [];
    const perSourceCap = Math.max(3, Math.ceil(limit * 0.6));
    const sourceHits = new Map();
    const overflow = [];
    for (const item of ranked) {
      const used = sourceHits.get(item.chunk.sourceKey) || 0;
      if (used < perSourceCap) {
        selected.push({ ...item.chunk, score: +item.score.toFixed(3) });
        sourceHits.set(item.chunk.sourceKey, used + 1);
        if (selected.length >= limit) break;
      } else {
        overflow.push(item);
      }
    }
    for (const item of overflow) {
      if (selected.length >= limit) break;
      selected.push({ ...item.chunk, score: +item.score.toFixed(3) });
    }

    // NotebookLM sandbox parity: if user explicitly checked sources, ensure each checked source contributes >=1 anchor chunk
    if (keySet && activeSources.length <= limit) {
      const covered = new Set(selected.map(c => c.sourceKey));
      for (const src of activeSources) {
        if (covered.has(src.key)) continue;
        const anchor = pool.find(c => c.sourceKey === src.key && !c.isAnnotation) || pool.find(c => c.sourceKey === src.key);
        if (!anchor) continue;
        if (selected.length >= limit) {
          const counts = new Map();
          selected.forEach(c => counts.set(c.sourceKey, (counts.get(c.sourceKey) || 0) + 1));
          let dropIdx = -1;
          for (let i = selected.length - 1; i >= 0; i--) {
            if ((counts.get(selected[i].sourceKey) || 0) > 1) { dropIdx = i; break; }
          }
          if (dropIdx >= 0) selected.splice(dropIdx, 1);
        }
        if (selected.length < limit) {
          selected.push({ ...anchor, score: 0.1 });
          covered.add(src.key);
        }
      }
    }

    return {
      chunks: selected,
      scannedChunks: pool.length,
      sourceCount: activeSources.length,
      elapsedMs: +(performance.now() - t0).toFixed(1)
    };
  }

  function verifyCitation(quote, evidenceItem) {
    const rawQuote = String(quote || '').trim();
    if (!evidenceItem || !rawQuote) {
      return { status: 'inferred', badge: '推断 · 待核', score: 0 };
    }
    const normQuote = normalizeForMatch(rawQuote);
    const normSource = normalizeForMatch(evidenceItem.text || evidenceItem.quote || '');
    if (normQuote.length >= 6 && normSource.includes(normQuote)) {
      return {
        status: evidenceItem.ocrApprox ? 'approx' : 'verified',
        badge: evidenceItem.ocrApprox ? 'OCR 近似核验' : '原文已核验',
        score: 1
      };
    }
    // Check significant sliding substring (at least 14 normalized chars)
    if (normQuote.length >= 16) {
      const probeLen = Math.min(24, Math.floor(normQuote.length * 0.72));
      const midStart = Math.floor((normQuote.length - probeLen) / 2);
      if (normSource.includes(normQuote.slice(0, probeLen)) || normSource.includes(normQuote.slice(midStart, midStart + probeLen))) {
        return {
          status: evidenceItem.ocrApprox ? 'approx' : 'verified',
          badge: evidenceItem.ocrApprox ? 'OCR 近似核验' : '原文已核验',
          score: 0.9
        };
      }
    }
    const qTokens = [...new Set(tokenizeText(rawQuote, false))].filter(t => t.length >= 2);
    const sTokens = new Set(tokenizeText(evidenceItem.text || evidenceItem.quote || '', false));
    if (qTokens.length > 0) {
      const hitCount = qTokens.filter(t => sTokens.has(t)).length;
      const coverage = hitCount / qTokens.length;
      if (coverage >= 0.68) {
        return { status: 'approx', badge: '近似匹配 · 建议核对', score: +coverage.toFixed(2) };
      }
    }
    return { status: 'inferred', badge: '未命中原文 · 推断', score: 0 };
  }

  async function readDocumentPages({
    recordId,
    fileId,
    pageStart = 1,
    pageEnd = 5,
    profileId = appState?.activeId,
    autoIndex = true,
    signal
  } = {}) {
    const profile = appState?.profiles?.find(p => p.id === profileId);
    const note = profile?.records?.find(r => r.id === recordId);
    const file = (note?.attachments || []).find(f => f.id === fileId);
    if (!note || !file) throw new Error('找不到指定的文献或附件。');
    let idx = typeof readSearchIndex === 'function' ? await readSearchIndex(file.id, profileId).catch(() => null) : null;
    if (autoIndex && (!idx || idx.scannedPages < Math.min(pageEnd, idx.totalPages || pageEnd)) && fileIsPdf(file) && typeof buildPdfSearchIndex === 'function') {
      idx = await buildPdfSearchIndex(file, { profileId, signal });
    }
    const from = Math.max(1, Number(pageStart) || 1);
    const to = Math.min(from + 19, Math.max(from, Number(pageEnd) || from));
    const pages = (idx?.pages || [])
      .filter(p => p.n >= from && p.n <= to)
      .map(p => ({ page: p.n, text: p.text.slice(0, 12000) }));
    return {
      recordId: note.id,
      fileId: file.id,
      title: note.title,
      fileName: file.name,
      totalPages: idx?.totalPages || 0,
      pages
    };
  }

  async function listAnnotations({ recordId = '', fileId = '', since = '', profileId = appState?.activeId } = {}) {
    const profile = appState?.profiles?.find(p => p.id === profileId);
    if (!profile) return { annotations: [] };
    const sinceMs = since ? Date.parse(since) : 0;
    const rows = [];
    for (const note of profile.records || []) {
      if (note.flashcardKind || (recordId && note.id !== recordId)) continue;
      for (const file of note.attachments || []) {
        if (fileId && file.id !== fileId) continue;
        if ((fileIsPdf(file) || (typeof fileIsPresentation === 'function' && fileIsPresentation(file))) && typeof fileAnnotations === 'function') {
          const marks = await fileAnnotations(profileId, file).catch(() => []);
          for (const m of marks || []) {
            const ts = Date.parse(m.updatedAt || m.createdAt || '') || 0;
            if (sinceMs && ts && ts < sinceMs) continue;
            rows.push({
              id: m.id,
              sourceType: fileIsPdf(file) ? 'pdf' : 'ppt',
              recordId: note.id,
              fileId: file.id,
              title: note.title,
              fileName: file.name,
              kind: m.kind,
              page: m.page,
              quote: m.quote || '',
              note: m.note || '',
              rects: m.rects || [],
              updatedAt: m.updatedAt || m.createdAt || ''
            });
          }
        } else if (fileIsVideo(file) && typeof fileVideoFrameNotes === 'function') {
          const frames = await fileVideoFrameNotes(profileId, file).catch(() => []);
          for (const f of frames || []) {
            rows.push({
              id: f.id,
              sourceType: 'video',
              recordId: note.id,
              fileId: file.id,
              title: note.title,
              fileName: file.name,
              kind: 'frame-note',
              timecode: f.time,
              quote: '',
              note: f.text || '',
              updatedAt: f.updatedAt || f.createdAt || ''
            });
          }
        }
      }
    }
    return { annotations: rows.slice(0, 200), total: rows.length };
  }

  function getResearchContext(profileId = appState?.activeId) {
    const profile = appState?.profiles?.find(p => p.id === profileId);
    if (!profile) return { topics: [], openIssues: [], activePlans: [], glossary: [] };
    const active = (profile.records || []).filter(r => !r.flashcardKind);
    const openIssues = active
      .filter(r => r.type === 'issue' && r.status !== '已解决')
      .slice(0, 12)
      .map(r => ({ id: r.id, title: r.title, status: r.status, tags: r.tags || [] }));
    const activePlans = active
      .filter(r => r.type === 'plan' && r.status === '进行中')
      .slice(0, 8)
      .map(r => ({ id: r.id, title: r.title, planStart: r.planStart, planEnd: r.planEnd }));
    let glossary = [];
    try {
      if (typeof circuitGlossary === 'function') {
        glossary = circuitGlossary(profileId).slice(0, 36).map(([en, zh]) => ({ en, zh }));
      } else {
        const raw = JSON.parse(localStorage.getItem('donote-custom-glossary/' + profileId) || '[]');
        if (Array.isArray(raw)) glossary = raw.slice(0, 36);
      }
    } catch {}
    return {
      workspaceName: profile.name || '研究工作台',
      role: profile.role || '',
      topics: (profile.topics || []).slice(0, 25),
      openIssues,
      activePlans,
      glossary
    };
  }

  function formatContextSystemPrompt(profileId = appState?.activeId) {
    const ctx = getResearchContext(profileId);
    const parts = [];
    if (ctx.role) parts.push(`研究领域：${ctx.role}`);
    if (ctx.topics.length) parts.push(`关注方向：${ctx.topics.slice(0, 10).join('、')}`);
    if (ctx.openIssues.length) parts.push(`当前待攻克课题：${ctx.openIssues.slice(0, 5).map(i => i.title).join('；')}`);
    if (ctx.glossary.length) {
      parts.push(`自定义专业术语对齐：${ctx.glossary.slice(0, 18).map(g => `${g.en}=${g.zh}`).join('，')}`);
    }
    return parts.join('\n');
  }

  function collectReferenceNotes(sourceKeys, profileId = appState?.activeId) {
    if (!Array.isArray(sourceKeys) || !sourceKeys.length) return [];
    const profile = appState?.profiles?.find(p => p.id === profileId);
    const keySet = new Set(sourceKeys);
    const notes = [];
    for (const r of profile?.records || []) {
      if (r.deletedAt || r.type === 'resource') continue;
      const noteKey = sourceKeyOf(r.id, '');
      if (!keySet.has(noteKey) && !keySet.has(r.id)) continue;
      const body = notePlainBody(r);
      if (!body) continue;
      notes.push({ id: r.id, key: noteKey, title: r.title || '未命名笔记', body: body.slice(0, 900) });
      if (notes.length >= 6) break;
    }
    return notes;
  }

  window.DoNoteEvidence = Object.assign(window.DoNoteEvidence || {}, {
    formatStamp,
    estimateTokens,
    normalizeForMatch,
    tokenizeText,
    chunkText,
    sourceKeyOf,
    listSources,
    searchEvidence,
    collectReferenceNotes,
    verifyCitation,
    readDocumentPages,
    listAnnotations,
    getResearchContext,
    formatContextSystemPrompt
  });
})();
