/**
 * [INPUT]: 依赖 IndexedDB workspace 存取接口（database / reqResult / putWorkspaceForFile / readWorkspaceKeyWithRev）与 Markdown 渲染后的 .md-body DOM。
 * [OUTPUT]: 挂载 window.DoNoteMdAnnotationsCore，提供 6 色高亮色板、mdMarksKey、checkedMdAnnotations、fileMdAnnotations、persistMdAnnotations、waitForSave、选区偏移捕获、上下文指纹重锚定、跨节点安全高亮渲染与 Markdown 批注汇总生成。
 * [POS]: Markdown 高亮与批注底层数据与 DOM 锚定引擎，供 md-annotations.js 与备份/恢复/回收站调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const MD_ANNOTATION_LIMIT = 1000;
  const COLOR_PREF_KEY = 'donote-md-mark-color';
  const PALETTE = [
    { id: 'yellow', hex: '#f4d03f', label: '暖黄', hint: '暖黄 · 重点' },
    { id: 'green',  hex: '#77cfa0', label: '青绿', hint: '青绿 · 结论' },
    { id: 'blue',   hex: '#7eb6f3', label: '湖蓝', hint: '湖蓝 · 概念' },
    { id: 'pink',   hex: '#e8a0c4', label: '柔粉', hint: '柔粉 · 疑问' },
    { id: 'orange', hex: '#f3a35c', label: '琥珀', hint: '琥珀 · 灵感' },
    { id: 'purple', hex: '#bda0ed', label: '鸢紫', hint: '鸢紫 · 方法' }
  ];
  const PALETTE_MAP = new Map(PALETTE.map(c => [c.id, c]));
  let saveQueue = Promise.resolve();

  function mdMarksKey(profileId, fileId) {
    return 'md-marks/' + profileId + '/' + fileId;
  }

  function recoveryKey(profileId, fileId) {
    return 'donote-recover/' + mdMarksKey(profileId, fileId);
  }

  function validColor(id) {
    return PALETTE_MAP.has(id) ? id : 'yellow';
  }

  function readPreferredColor() {
    try {
      const saved = localStorage.getItem(COLOR_PREF_KEY);
      if (saved && PALETTE_MAP.has(saved)) return saved;
    } catch {}
    return 'yellow';
  }

  function writePreferredColor(colorId) {
    try { localStorage.setItem(COLOR_PREF_KEY, validColor(colorId)); } catch {}
  }

  function checkedMdAnnotations(value) {
    if (!Array.isArray(value) || value.length > MD_ANNOTATION_LIMIT) {
      throw new Error('Markdown 批注数据无效或超出上限。');
    }
    const ids = new Set();
    return value.map(item => {
      if (!item || typeof item !== 'object') throw new Error('Markdown 批注格式无效。');
      const { id, color, quote, note, start, end, before, after, heading, createdAt, updatedAt } = item;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(id) || ids.has(id)) {
        throw new Error('Markdown 批注编号无效。');
      }
      if (typeof quote !== 'string' || !quote.trim() || quote.length > 4000) {
        throw new Error('Markdown 高亮摘录无效。');
      }
      if (typeof note !== 'string' || note.length > 8000) {
        throw new Error('Markdown 批注内容无效。');
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > 5_000_000) {
        throw new Error('Markdown 高亮位置无效。');
      }
      const cleanCreated = typeof createdAt === 'string' && createdAt.length <= 40 ? createdAt : new Date().toISOString();
      const cleanUpdated = typeof updatedAt === 'string' && updatedAt.length <= 40 ? updatedAt : cleanCreated;
      ids.add(id);
      return {
        id,
        color: validColor(color),
        quote,
        note,
        start,
        end,
        before: typeof before === 'string' ? before.slice(0, 64) : '',
        after: typeof after === 'string' ? after.slice(0, 64) : '',
        heading: typeof heading === 'string' ? heading.slice(0, 120) : '',
        createdAt: cleanCreated,
        updatedAt: cleanUpdated
      };
    });
  }

  async function fileMdAnnotations(profileId, file) {
    if (!profileId || !file?.id || typeof database === 'undefined') return [];
    const storeKey = mdMarksKey(profileId, file.id);
    const { value: stored, rev } = typeof readWorkspaceKeyWithRev === 'function'
      ? await readWorkspaceKeyWithRev(storeKey)
      : { value: await reqResult(database.transaction('workspace').objectStore('workspace').get(storeKey)), rev: 0 };
    let pending = null;
    try {
      const raw = localStorage.getItem(recoveryKey(profileId, file.id));
      if (raw) pending = checkedMdAnnotations(JSON.parse(raw));
    } catch {}
    if (pending) {
      try {
        const outResult = {};
        if (await putWorkspaceForFile(profileId, file.id, storeKey, pending, { expectedRev: rev, outResult })) {
          localStorage.removeItem(recoveryKey(profileId, file.id));
          return outResult.value || pending;
        }
      } catch {}
      return pending;
    }
    try {
      return checkedMdAnnotations(stored ?? file.mdAnnotations ?? []);
    } catch {
      return [];
    }
  }

  function persistMdAnnotations(profileId, fileId, marks, onStatus) {
    if (!profileId || !fileId || typeof putWorkspaceForFile !== 'function') {
      onStatus?.('临时预览模式 · 仅本次有效');
      return Promise.resolve();
    }
    const snapshot = checkedMdAnnotations(structuredClone(marks));
    const recKey = recoveryKey(profileId, fileId);
    let recovery = null;
    try { recovery = JSON.stringify(snapshot); localStorage.setItem(recKey, recovery); } catch {}
    onStatus?.('正在保存批注…');
    const op = saveQueue.catch(() => {}).then(async () => {
      const ok = await putWorkspaceForFile(profileId, fileId, mdMarksKey(profileId, fileId), snapshot);
      if (!ok) throw new Error('原 Markdown 附件已移除。');
      try { if (recovery && localStorage.getItem(recKey) === recovery) localStorage.removeItem(recKey); } catch {}
      onStatus?.('高亮与批注已保存到本机');
      window.DoNoteSync?.scheduleAutoSync?.();
    }).catch(error => {
      onStatus?.('保存失败，已本地暂存');
      if (typeof toast === 'function') toast(error?.message || '批注保存失败');
    });
    saveQueue = op;
    return op;
  }

  // ── 文本节点坐标系（跳过 .katex-mathml 避免双份文本，保护公式 DOM） ──
  function isIgnoredTextNode(node) {
    const parent = node.parentElement;
    if (!parent) return true;
    return !!parent.closest('script, style, noscript, .katex-mathml, .md-missing-image');
  }

  function collectTextIndex(article) {
    const nodes = [];
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let node;
    let offset = 0;
    const parts = [];
    while ((node = walker.nextNode())) {
      if (!node.length || isIgnoredTextNode(node)) continue;
      nodes.push({ node, start: offset, end: offset + node.length });
      parts.push(node.data);
      offset += node.length;
    }
    return { nodes, text: parts.join(''), total: offset };
  }

  function findNearestHeading(article, node) {
    const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    if (!el) return '';
    const headings = [...article.querySelectorAll('h1, h2, h3, h4')];
    let matched = '';
    for (const h of headings) {
      const rel = h.compareDocumentPosition(el);
      if (rel === 0 || (rel & Node.DOCUMENT_POSITION_FOLLOWING) || (rel & Node.DOCUMENT_POSITION_CONTAINED_BY)) {
        matched = (h.textContent || '').trim().slice(0, 120);
      } else {
        break;
      }
    }
    return matched;
  }

  function captureArticleSelection(article) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!article.contains(range.startContainer) || !article.contains(range.endContainer)) return null;
    const { nodes, text } = collectTextIndex(article);
    if (!nodes.length) return null;

    let start = -1;
    let end = -1;
    for (const entry of nodes) {
      if (!range.intersectsNode(entry.node)) continue;
      const segStart = entry.node === range.startContainer ? Math.max(0, Math.min(entry.node.length, range.startOffset)) : 0;
      const segEnd = entry.node === range.endContainer ? Math.max(0, Math.min(entry.node.length, range.endOffset)) : entry.node.length;
      if (segEnd <= segStart) continue;
      if (start < 0) start = entry.start + segStart;
      end = entry.start + segEnd;
    }
    if (start < 0 || end <= start) return null;
    const rawQuote = text.slice(start, end);
    if (!rawQuote.trim()) return null;
    start += rawQuote.length - rawQuote.trimStart().length;
    end -= rawQuote.length - rawQuote.trimEnd().length;
    const quote = text.slice(start, end);
    if (!quote.trim()) return null;
    if (quote.length > 4000) return { tooLong: true };

    const rect = range.getBoundingClientRect();
    const firstRect = range.getClientRects()[0] || rect;
    return {
      quote,
      start,
      end,
      before: text.slice(Math.max(0, start - 64), start),
      after: text.slice(end, end + 64),
      heading: findNearestHeading(article, range.startContainer),
      rect: rect.width || rect.height ? rect : firstRect
    };
  }

  function scoreContext(text, pos, len, before, after) {
    let score = 0;
    if (before) {
      const actualBefore = text.slice(Math.max(0, pos - before.length), pos);
      for (let i = 1; i <= Math.min(before.length, actualBefore.length); i++) {
        if (actualBefore[actualBefore.length - i] === before[before.length - i]) score++;
        else break;
      }
    }
    if (after) {
      const actualAfter = text.slice(pos + len, pos + len + after.length);
      for (let i = 0; i < Math.min(after.length, actualAfter.length); i++) {
        if (actualAfter[i] === after[i]) score++;
        else break;
      }
    }
    return score;
  }

  function resolveMarkSpan(text, mark) {
    const q = mark.quote;
    if (!q) return null;
    if (mark.end > mark.start && text.slice(mark.start, mark.end) === q) {
      return [mark.start, mark.end];
    }
    let idx = text.indexOf(q);
    if (idx < 0) return null;
    if (text.indexOf(q, idx + 1) < 0) return [idx, idx + q.length];
    let best = null;
    while (idx !== -1) {
      const ctxScore = scoreContext(text, idx, q.length, mark.before, mark.after);
      const dist = Math.abs(idx - mark.start);
      if (!best || ctxScore > best.ctxScore || (ctxScore === best.ctxScore && dist < best.dist)) {
        best = { start: idx, end: idx + q.length, ctxScore, dist };
      }
      idx = text.indexOf(q, idx + 1);
    }
    return best ? [best.start, best.end] : null;
  }

  function unwrapAllHighlights(article) {
    for (const el of article.querySelectorAll('.katex.md-hl-katex')) {
      el.classList.remove('md-hl-katex', 'is-active', 'is-flash', 'has-note');
      delete el.dataset.mdMarkId;
      delete el.dataset.color;
    }
    for (const mark of [...article.querySelectorAll('mark.md-hl')]) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      mark.remove();
      parent.normalize();
    }
  }

  function paintHighlights(article, marks) {
    unwrapAllHighlights(article);
    const anchoredIds = new Set();
    if (!marks.length) return anchoredIds;

    const { text } = collectTextIndex(article);
    const resolved = [];
    for (const mark of marks) {
      const span = resolveMarkSpan(text, mark);
      if (span) {
        resolved.push({ mark, start: span[0], end: span[1] });
        anchoredIds.add(mark.id);
      }
    }
    resolved.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    for (const item of resolved) {
      const { nodes } = collectTextIndex(article);
      const slices = [];
      for (const entry of nodes) {
        if (entry.end <= item.start) continue;
        if (entry.start >= item.end) break;
        const localStart = Math.max(0, item.start - entry.start);
        const localEnd = Math.min(entry.node.length, item.end - entry.start);
        if (localEnd <= localStart) continue;
        slices.push({ node: entry.node, localStart, localEnd });
      }
      const created = [];
      const katexHits = new Set();
      for (const slice of slices) {
        const katexEl = slice.node.parentElement?.closest('.katex');
        if (katexEl) { katexHits.add(katexEl); continue; }
        let target = slice.node;
        if (slice.localEnd < target.length) target.splitText(slice.localEnd);
        if (slice.localStart > 0) target = target.splitText(slice.localStart);
        if (!target.data) continue;
        const wrap = document.createElement('mark');
        wrap.className = 'md-hl' + (item.mark.note.trim() ? ' has-note' : '');
        wrap.dataset.mdMarkId = item.mark.id;
        wrap.dataset.color = item.mark.color;
        if (item.mark.note.trim()) wrap.title = item.mark.note.trim().slice(0, 140);
        target.parentNode.insertBefore(wrap, target);
        wrap.appendChild(target);
        created.push(wrap);
      }
      if (created.length) created[created.length - 1].classList.add('is-tail');
      for (const kEl of katexHits) {
        kEl.classList.add('md-hl-katex');
        if (item.mark.note.trim()) kEl.classList.add('has-note');
        kEl.dataset.mdMarkId = item.mark.id;
        kEl.dataset.color = item.mark.color;
      }
    }
    return anchoredIds;
  }

  function formatMarkTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function buildExportMarkdown(title, marks) {
    const lines = [`# ${title || 'Markdown 文档'} · 高亮与批注汇总`, ''];
    lines.push(`> 导出时间：${new Date().toLocaleString()} · 共 ${marks.length} 条记录`, '');
    const ordered = [...marks].sort((a, b) => a.start - b.start);
    let lastHeading = null;
    for (const m of ordered) {
      const h = m.heading || '正文';
      if (h !== lastHeading) { lines.push(`## ${h}`, ''); lastHeading = h; }
      const colorInfo = PALETTE_MAP.get(m.color) || PALETTE[0];
      lines.push(`- **[${colorInfo.hint}]** ${m.quote.replace(/\r?\n+/g, ' ')}`);
      if (m.note.trim()) {
        for (const nl of m.note.trim().split(/\r?\n/)) lines.push(`  > ${nl}`);
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  window.DoNoteMdAnnotationsCore = {
    MD_ANNOTATION_LIMIT,
    PALETTE,
    PALETTE_MAP,
    mdMarksKey,
    validColor,
    readPreferredColor,
    writePreferredColor,
    checkedMdAnnotations,
    fileMdAnnotations,
    persistMdAnnotations,
    waitForSave: () => saveQueue.catch(() => {}),
    captureArticleSelection,
    paintHighlights,
    formatMarkTime,
    buildExportMarkdown
  };
})();
