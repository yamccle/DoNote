/**
 * [INPUT]: 接收工作台状态快照与渲染回调，依赖 session-store.js 与全局 markdownit / katex auto-render。
 * [OUTPUT]: 提供语义色彩格式推导、嵌套目录树导航、学者成长卡片、多标签栏、总览看板、分页列表、LaTeX 保护渲染与支持离线网页 v2 的附件/批注抽屉纯渲染函数。
 * [POS]: web/app v2 视图渲染层，与 scripts/app.js 状态控制解耦，支持纯 Node 单测导入。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computeScholarSummary } from './session-store.js';

export function isFlashcardRecord(rec) {
  return Boolean(rec?.flashcardKind || rec?.type === 'custom-achievement');
}

export function getNormalRecords(records) {
  return (records || []).filter((r) => r && !isFlashcardRecord(r) && !r._isDraft);
}

export const FILE_TONE_LABELS = {
  pdf: 'PDF', ppt: 'PPT', md: 'MD', doc: 'DOC',
  video: 'VIDEO', audio: 'AUDIO', image: 'IMG', web: 'WEB', note: 'NOTE'
};

export function detectAttachmentFileTone(att) {
  const mime = String(att?.mime || '').toLowerCase();
  const name = String(att?.name || '').toLowerCase();
  if (att?.webRole === 'article' || att?.webRole === 'snapshot') return 'web';
  if (mime.includes('pdf') || name.endsWith('.pdf')) return 'pdf';
  if (/\.pptx?$/i.test(name) || mime.includes('presentation') || mime.includes('powerpoint')) return 'ppt';
  if (/\.(md|markdown)$/i.test(name) || mime.includes('markdown')) return 'md';
  if (/\.(docx?|xlsx?|rtf)$/i.test(name) || mime.includes('wordprocessing') || mime.includes('msword') || mime.includes('spreadsheet')) return 'doc';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac)$/i.test(name)) return 'audio';
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(name)) return 'image';
  return 'note';
}

export function detectRecordFileTone(rec) {
  if (!rec) return 'note';
  if (rec.webArticle || (rec.attachments || []).some((a) => a?.webRole === 'article' || a?.webRole === 'snapshot')) return 'web';
  const primaryAtts = (rec.attachments || []).filter((a) => a?.webRole !== 'asset' && a?.inlineImage !== true);
  for (const att of primaryAtts) {
    const tone = detectAttachmentFileTone(att);
    if (tone !== 'note') return tone;
  }
  return 'note';
}

export function renderScholarCardHtml(state) {
  const s = computeScholarSummary({
    profile: state.scholarProfile,
    usage: state.scholarUsage,
    achievements: state.scholarAchievements,
    records: state.records
  });
  return `
    <div class="scholar-card" title="跨端同步成长档案 · ${escapeHtml(s.rankTitle)} LV.${s.level}（${s.xp} XP）">
      <div class="scholar-card-head">
        <span class="scholar-name">${escapeHtml(s.name)}</span>
        <span class="scholar-rank">LV.${s.level} · ${escapeHtml(s.rankTitle)}</span>
      </div>
      ${s.role ? `<div class="scholar-role">${escapeHtml(s.role)}</div>` : ''}
      <div class="scholar-stats">
        <div class="scholar-stat"><strong>${s.activeDays} 天</strong><span>活跃天数</span></div>
        <div class="scholar-stat"><strong>${escapeHtml(s.focusLabel)}</strong><span>专注时长</span></div>
        <div class="scholar-stat"><strong>${s.unlockedCount}/10</strong><span>典藏成就</span></div>
      </div>
    </div>`;
}

export const TYPE_META = {
  paper: { label: '文献与论文', short: '文献', color: 'var(--m-paper)' },
  issue: { label: '问题与课题', short: '课题', color: 'var(--m-issue)' },
  journal: { label: '工作日志', short: '日志', color: 'var(--m-journal)' },
  study: { label: '学习日志', short: '学习', color: 'var(--m-study)' },
  plan: { label: '近期计划', short: '计划', color: 'var(--m-plan)' },
  resource: { label: '资料库', short: '资料', color: 'var(--m-resource)' }
};

export const COMPOSITE_TYPE_LABELS = {
  all: '全部记录',
  library: '文献与媒体库',
  logs: '工作与学习日志'
};

const ANN_COLORS = {
  yellow: '#eab308', blue: '#3b82f6', green: '#22c55e',
  pink: '#ec4899', purple: '#a855f7', orange: '#f97316'
};

const ICONS = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect></svg>',
  all: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>',
  paper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>',
  issue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"></circle><path d="M12 8v4m0 4h.01"></path></svg>',
  journal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6"></path></svg>',
  study: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M22 10v6M2 10l10-5 10 5-10 5z"></path><path d="M6 12v5c3 3 9 3 12 0v-5"></path></svg>',
  plan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="18" rx="2"></rect><path d="M16 2v4M8 2v4M3 10h18"></path></svg>',
  resource: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"></path></svg>'
};

const md = globalThis.markdownit
  ? globalThis.markdownit({ html: false, linkify: true, typographer: true, breaks: false })
  : null;
if (md?.linkify?.set) md.linkify.set({ fuzzyLink: false });

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

export function formatShortDate(iso) {
  return iso ? String(iso).slice(0, 10) : '';
}

export function extractSafeHtmlText(html) {
  try {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    doc.body?.querySelectorAll('script, style, noscript, template').forEach((n) => n.remove());
    return String(doc.body?.textContent || '');
  } catch {
    return String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ');
  }
}

export function plainExcerpt(rec) {
  const raw = String(rec.body || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    .replace(/\\(?:text|mathrm|mathbf)\{([^}]*)\}/g, '$1')
    .replace(/\\(?:[a-zA-Z]+|[,;:!\s])/g, ' ')
    .replace(/[#>*`[\]()$|{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (raw) return raw.slice(0, 110);
  if (rec.bodyHtml) {
    return extractSafeHtmlText(rec.bodyHtml).replace(/\s+/g, ' ').trim().slice(0, 110);
  }
  return rec.attachments?.length ? `包含 ${rec.attachments.length} 个加密附件` : '（暂无正文摘要）';
}

export function formatFriendlyMime(att) {
  const mime = String(att?.mime || '').toLowerCase();
  const name = String(att?.name || '').toLowerCase();
  if (mime.includes('pdf') || name.endsWith('.pdf')) return 'PDF 文档';
  if (/\.pptx?$/i.test(name) || mime.includes('presentation') || mime.includes('powerpoint')) return 'PPTX 演示文稿';
  if (/\.docx?$/i.test(name) || mime.includes('wordprocessingml') || mime.includes('msword')) return 'Word 文档';
  if (/\.xlsx?$/i.test(name) || mime.includes('spreadsheetml') || mime.includes('excel')) return 'Excel 表格';
  if (/\.(md|markdown)$/i.test(name) || mime.includes('markdown')) return 'Markdown';
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(name)) {
    const ext = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase();
    return ext ? `${ext} 图片` : '图片';
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(name)) return '视频媒体';
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac)$/i.test(name)) return '音频媒体';
  if (mime.includes('zip') || /\.(zip|7z|rar|tar|gz)$/i.test(name)) return '压缩归档';
  if (mime.startsWith('text/')) return '纯文本';
  return mime.length > 28 ? (name.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase() || '二进制文件') : (mime || '二进制文件');
}

// ── 保护 LaTeX 公式不被 markdown-it 误把下划线 _ 转成斜体 <em> ──
const MATH_MARK = '@@DONOTEMATH';
function shieldMath(source) {
  const slots = [];
  const codeSlots = [];
  const stash = (match) => {
    const key = MATH_MARK + slots.length + '@@';
    slots.push(match);
    return key;
  };
  const stashCode = (match) => {
    const key = '@@DONOTECODE' + codeSlots.length + '@@';
    codeSlots.push(match);
    return key;
  };
  const masked = String(source || '')
    .replace(/(^|\r?\n)(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?\r?\n\2[ \t]*(?=\r?\n|$)/g, stashCode)
    .replace(/`[^`\r\n]+`/g, stashCode);
  const shielded = masked
    .replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, stash)
    .replace(/\\\([\s\S]+?\\\)|\$(?!\s)(?:\\.|[^$\r\n])+?(?<!\s)\$/g, stash)
    .replace(/@@DONOTECODE(\d+)@@/g, (_, idx) => codeSlots[Number(idx)] ?? '');
  return { shielded, slots };
}

function restoreMath(root, slots) {
  if (!slots.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const rx = new RegExp(MATH_MARK + '(\\d+)@@', 'g');
  for (const node of nodes) {
    if (!node.data.includes(MATH_MARK)) continue;
    node.data = node.data.replace(rx, (_, idx) => slots[Number(idx)] ?? '');
  }
}

export function renderMarkdownInto(container, text) {
  if (!container) return;
  const raw = String(text || '');
  if (md) {
    const { shielded, slots } = shieldMath(raw);
    container.innerHTML = md.render(shielded);
    restoreMath(container, slots);
    // Wrap tables in horizontal scroll wrapper to avoid page overflow
    for (const table of container.querySelectorAll('table')) {
      if (table.parentElement?.classList.contains('md-table-wrap')) continue;
      const wrap = document.createElement('div');
      wrap.className = 'md-table-wrap';
      table.replaceWith(wrap);
      wrap.appendChild(table);
    }
  } else {
    container.textContent = raw;
  }
  if (typeof window.renderMathInElement === 'function') {
    try {
      window.renderMathInElement(container, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false }
        ],
        throwOnError: false
      });
    } catch {}
  }
}

// ── 嵌套文件夹树工具（与桌面端 record-folders.js 100% 对齐）──
function compareFolders(a, b) {
  const ao = Number.isFinite(a?.order) ? a.order : Infinity;
  const bo = Number.isFinite(b?.order) ? b.order : Infinity;
  if (ao !== bo) return ao - bo;
  return String(a?.name || '').localeCompare(String(b?.name || ''), 'zh-CN');
}

export function buildFolderTree(folders, records) {
  const list = Array.isArray(folders) ? folders : [];
  const byId = new Map();
  for (const f of list) if (f?.id) byId.set(f.id, f);

  const childrenMap = new Map();
  for (const f of list) {
    if (!f?.id) continue;
    const pid = (f.parentId && byId.has(f.parentId) && f.parentId !== f.id) ? f.parentId : '';
    if (!childrenMap.has(pid)) childrenMap.set(pid, []);
    childrenMap.get(pid).push(f);
  }
  for (const arr of childrenMap.values()) arr.sort(compareFolders);

  const directCounts = new Map();
  for (const r of records || []) {
    if (r?.folderId) directCounts.set(r.folderId, (directCounts.get(r.folderId) || 0) + 1);
  }

  const totalCounts = new Map();
  const seenCalc = new Set();
  const calcTotal = (id) => {
    if (seenCalc.has(id)) return totalCounts.get(id) || 0;
    seenCalc.add(id);
    let sum = directCounts.get(id) || 0;
    for (const child of childrenMap.get(id) || []) sum += calcTotal(child.id);
    totalCounts.set(id, sum);
    return sum;
  };
  for (const f of list) if (f?.id) calcTotal(f.id);

  const rows = [];
  const visited = new Set();
  const walk = (parentId, depth, path) => {
    if (depth > 12) return;
    for (const f of childrenMap.get(parentId) || []) {
      if (visited.has(f.id)) continue;
      visited.add(f.id);
      const nextPath = [...path, f.name];
      const kids = childrenMap.get(f.id) || [];
      rows.push({
        folder: f,
        depth,
        path: nextPath,
        parentId: parentId,
        hasChildren: kids.length > 0,
        childCount: kids.length,
        directCount: directCounts.get(f.id) || 0,
        totalCount: totalCounts.get(f.id) || 0
      });
      walk(f.id, depth + 1, nextPath);
    }
  };
  walk('', 0, []);

  // Catch any orphaned/cyclic nodes just in case
  for (const f of list) {
    if (!f?.id || visited.has(f.id)) continue;
    rows.push({
      folder: f,
      depth: 0,
      path: [f.name],
      parentId: '',
      hasChildren: false,
      childCount: 0,
      directCount: directCounts.get(f.id) || 0,
      totalCount: totalCounts.get(f.id) || 0
    });
  }

  return { rows, byId, childrenMap, directCounts, totalCounts };
}

export function getFolderDescendantIds(folders, rootId) {
  const set = new Set([rootId]);
  const childrenMap = new Map();
  for (const f of folders || []) {
    if (!f?.id) continue;
    const pid = f.parentId || '';
    if (!childrenMap.has(pid)) childrenMap.set(pid, []);
    childrenMap.get(pid).push(f.id);
  }
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop();
    for (const cid of childrenMap.get(cur) || []) {
      if (!set.has(cid)) { set.add(cid); stack.push(cid); }
    }
  }
  return set;
}

export function getFolderTrail(folders, folderId) {
  const byId = new Map((folders || []).map((f) => [f.id, f]));
  const trail = [];
  const seen = new Set();
  let cur = byId.get(folderId);
  while (cur && !seen.has(cur.id) && trail.length < 12) {
    seen.add(cur.id);
    trail.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return trail;
}

export function renderFolderOptionsHtml(folders, selectedId = '') {
  const { rows } = buildFolderTree(folders, []);
  return '<option value="">未归档目录</option>' + rows
    .map(({ folder, path }) => `<option value="${escapeHtml(folder.id)}" ${selectedId === folder.id ? 'selected' : ''}>${escapeHtml(path.join(' › '))}</option>`)
    .join('');
}

export function renderSidebarHtml(state) {
  const normalRecs = getNormalRecords(state.records);
  const counts = { all: normalRecs.length };
  for (const r of normalRecs) counts[r.type] = (counts[r.type] || 0) + 1;

  const isHome = state.activeTabId === 'home';
  const primaryHtml = `
    <button type="button" class="nav-item ${isHome ? 'active' : ''}" data-nav="home">
      ${ICONS.home}<span class="nav-label">总览工作台</span>
    </button>
    <button type="button" class="nav-item ${state.activeTabId === 'list' && state.filterType === 'all' && !state.filterFolder ? 'active' : ''}" data-nav="type:all">
      ${ICONS.all}<span class="nav-label">全部记录</span><span class="nav-count">${counts.all}</span>
    </button>`;

  const typeHtml = Object.entries(TYPE_META).map(([k, meta]) => `
    <button type="button" class="nav-item ${state.activeTabId === 'list' && state.filterType === k && !state.filterFolder ? 'active' : ''}" data-nav="type:${k}" data-cat-tone="${k}">
      ${ICONS[k] || ICONS.all}<span class="nav-label">${meta.label}</span><span class="nav-count">${counts[k] || 0}</span>
    </button>`).join('');

  const { rows, byId } = buildFolderTree(state.folders, normalRecs);
  const expanded = state.expandedFolders || new Set();
  const visibleRows = rows.filter((row) => {
    let pid = row.parentId;
    const seen = new Set();
    while (pid) {
      if (seen.has(pid) || !expanded.has(pid)) return false;
      seen.add(pid);
      pid = byId.get(pid)?.parentId || '';
    }
    return true;
  });

  const folderHtml = visibleRows.length
    ? visibleRows.map((row) => {
        const f = row.folder;
        const isOpen = expanded.has(f.id);
        const isActive = state.activeTabId === 'list' && state.filterFolder === f.id;
        const indent = Math.min(row.depth, 6) * 14;
        const toggleBtn = row.hasChildren
          ? `<button type="button" class="tree-toggle ${isOpen ? 'open' : ''}" data-folder-toggle="${escapeHtml(f.id)}" aria-expanded="${isOpen}" title="${isOpen ? '折叠子目录' : '展开子目录'}">›</button>`
          : '<span class="tree-spacer" aria-hidden="true"></span>';
        return `
          <div class="nav-tree-row ${isActive ? 'active' : ''}" style="padding-left:${indent}px">
            ${toggleBtn}
            <button type="button" class="nav-item nav-folder-btn ${isActive ? 'active' : ''}" data-nav="folder:${escapeHtml(f.id)}" title="${escapeHtml(row.path.join(' › '))}（共 ${row.totalCount} 条）">
              ${ICONS.folder}<span class="nav-label">${escapeHtml(f.name)}</span><span class="nav-count">${row.totalCount}</span>
            </button>
          </div>`;
      }).join('')
    : '<div style="padding:4px 10px;font-size:0.78rem;color:var(--muted)">暂无目录</div>';

  return { primaryHtml, typeHtml, folderHtml };
}

export function renderTabsHtml(state) {
  const listLabel = state.filterFolder
    ? (state.folders.find((f) => f.id === state.filterFolder)?.name || '目录')
    : (COMPOSITE_TYPE_LABELS[state.filterType] || TYPE_META[state.filterType]?.label || '全部记录');
  const tabs = [
    { id: 'home', label: '总览', closable: false },
    ...(state.activeTabId === 'list' || state.openTabs.includes('list')
      ? [{ id: 'list', label: listLabel, closable: true }]
      : []),
    ...state.openTabs
      .filter((id) => id !== 'home' && id !== 'list')
      .map((id) => {
        const rec = state.records.find((r) => r.id === id);
        return rec ? { id, label: rec.title, tone: detectRecordFileTone(rec), closable: true } : null;
      })
      .filter(Boolean)
  ];

  return tabs.map((t) => `
    <div class="tab-pill ${state.activeTabId === t.id ? 'active' : ''}" role="tab" aria-selected="${state.activeTabId === t.id}" data-tab-id="${escapeHtml(t.id)}" ${t.tone ? `data-file-tone="${t.tone}"` : ''}>
      ${t.tone ? '<i class="tab-tone-dot" aria-hidden="true"></i>' : ''}
      <span class="tab-text">${escapeHtml(t.label)}</span>
      ${t.closable ? `<button type="button" class="tab-close" data-close-tab="${escapeHtml(t.id)}" aria-label="关闭标签">×</button>` : ''}
    </div>`).join('');
}

export function renderRecordRowsHtml(records) {
  if (!records.length) {
    return '<div style="padding:36px;text-align:center;color:var(--muted);font-size:0.88rem">暂无匹配的记录</div>';
  }
  return `<div class="record-rows">${records.map((r) => {
    const meta = TYPE_META[r.type] || { short: r.type, color: 'var(--muted)' };
    const tone = detectRecordFileTone(r);
    const visibleAtts = (r.attachments || []).filter((a) => a?.webRole !== 'asset' && a?.inlineImage !== true);
    const attCount = visibleAtts.length;
    return `
      <button type="button" class="rec-row" data-open-rec="${escapeHtml(r.id)}" data-file-tone="${tone}" data-cat-tone="${escapeHtml(r.type || 'resource')}">
        <span class="type-dot" style="background:var(--cat, ${meta.color})" title="${escapeHtml(meta.short)}"></span>
        <div style="min-width:0">
          <div class="rec-row-title">${escapeHtml(r.title)}</div>
          <div class="rec-row-sub">${escapeHtml(plainExcerpt(r))}</div>
        </div>
        <div class="rec-row-right">
          <span class="file-badge" data-file-tone="${tone}">${FILE_TONE_LABELS[tone] || 'NOTE'}</span>
          ${attCount ? `<span class="pill accent">${attCount} 附件</span>` : ''}
          <span class="pill">${escapeHtml(r.status || '已记录')}</span>
          <span style="font-family:var(--font-mono)">${escapeHtml(formatShortDate(r.updatedAt || r.date))}</span>
        </div>
      </button>`;
  }).join('')}</div>`;
}

export function renderPaginationHtml({ page, pageSize, total }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize && pageSize === 30) {
    return total > 0
      ? `<div class="pager-bar"><span class="pager-info">共 ${total} 条记录（已全部显示）</span></div>`
      : '';
  }
  const safePage = Math.max(1, Math.min(totalPages, page));
  const start = total ? (safePage - 1) * pageSize + 1 : 0;
  const end = Math.min(total, safePage * pageSize);

  // Build smart compact page number sequence
  const pages = [];
  const push = (p) => { if (!pages.includes(p)) pages.push(p); };
  push(1);
  for (let p = safePage - 2; p <= safePage + 2; p++) {
    if (p > 1 && p < totalPages) push(p);
  }
  if (totalPages > 1) push(totalPages);
  pages.sort((a, b) => a - b);

  let btns = '';
  let prev = 0;
  for (const p of pages) {
    if (prev && p - prev > 1) btns += '<span class="pager-ellipsis">…</span>';
    btns += `<button type="button" class="pager-btn ${p === safePage ? 'active' : ''}" data-page="${p}">${p}</button>`;
    prev = p;
  }

  return `
    <div class="pager-bar">
      <div class="pager-info">显示第 <strong>${start}–${end}</strong> 条 · 共 <strong>${total}</strong> 条（第 ${safePage} / ${totalPages} 页）</div>
      <div class="pager-controls">
        <button type="button" class="pager-btn" data-page="${safePage - 1}" ${safePage <= 1 ? 'disabled' : ''}>上一页</button>
        ${btns}
        <button type="button" class="pager-btn" data-page="${safePage + 1}" ${safePage >= totalPages ? 'disabled' : ''}>下一页</button>
        <select id="pageSizeSelect" class="select pager-size" aria-label="每页显示条数">
          ${[20, 30, 50, 100].map((n) => `<option value="${n}" ${n === pageSize ? 'selected' : ''}>${n} 条/页</option>`).join('')}
        </select>
      </div>
    </div>`;
}

export function renderDashboardHtml(state) {
  const normalRecs = getNormalRecords(state.records);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const todayStr = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
  const paperCount = normalRecs.filter((r) => r.type === 'paper' || r.type === 'resource').length;
  const openIssues = normalRecs.filter((r) => r.type === 'issue' && !/已完成|已解决|关闭/.test(String(r.status || ''))).length;
  const journalCount = normalRecs.filter((r) => r.type === 'journal' || r.type === 'study').length;
  const recent7d = normalRecs.filter((r) => String(r.updatedAt || r.date || '') >= weekAgo).length;

  const readingByRec = new Map();
  for (const [id, info] of Object.entries(state.reading || {})) {
    const rec = normalRecs.find((r) => r.id === id)
      || normalRecs.find((r) => (r.attachments || []).some((a) => a.id === id));
    if (!rec) continue;
    const prev = readingByRec.get(rec.id);
    const curTime = String(info?.lastOpened || info?.updatedAt || '');
    const prevTime = String(prev?.info?.lastOpened || prev?.info?.updatedAt || '');
    if (!prev || curTime > prevTime) readingByRec.set(rec.id, { rec, info });
  }
  const readingEntries = [...readingByRec.values()]
    .sort((a, b) => String(b.info?.lastOpened || b.info?.updatedAt || '').localeCompare(String(a.info?.lastOpened || a.info?.updatedAt || '')))
    .slice(0, 3);

  const continueList = readingEntries.length
    ? readingEntries
    : normalRecs.filter((r) => (r.attachments || []).length > 0).slice(0, 2).map((rec) => ({ rec, info: null }));

  const plans = normalRecs
    .filter((r) => r.type === 'plan' && !/已完成|已解决/.test(String(r.status || '')))
    .slice(0, 3);

  const dashFiltered = filterDashRecords(state);

  return `
    <div class="stage-inner">
      <div class="dash-head">
        <div>
          <div class="dash-greeting">${greeting} · ${todayStr}</div>
          <h1>工作台总览</h1>
        </div>
        <div class="dash-actions">
          <button type="button" class="btn btn-secondary" data-quick-new="issue">+ 记录课题问题</button>
          <button type="button" class="btn btn-primary" data-quick-new="journal">+ 新建笔记</button>
        </div>
      </div>

      <div class="dash-bento">
        <div class="panel-card">
          <div class="panel-title"><span>继续阅读</span><span style="font-size:0.75rem;color:var(--muted)">跨设备进度接力</span></div>
          ${continueList.length ? continueList.map(({ rec, info }) => {
            const pct = info?.progress ? `${Math.round(info.progress * 100)}%` : (info?.page ? `第 ${info.page} 页` : '按需解密');
            return `
              <button type="button" class="continue-item" data-open-rec="${escapeHtml(rec.id)}">
                <div style="min-width:0">
                  <div class="continue-title">${escapeHtml(rec.title)}</div>
                  <div class="continue-sub">${escapeHtml(rec.author || TYPE_META[rec.type]?.short || rec.type)} · ${escapeHtml(formatShortDate(info?.lastOpened || rec.updatedAt))}</div>
                </div>
                <span class="progress-pill">${escapeHtml(pct)}</span>
              </button>`;
          }).join('') : '<div style="font-size:0.84rem;color:var(--muted);padding:12px 0">打开任意 PDF 或 Markdown 文献后将自动在此接力续读。</div>'}
        </div>

        <div class="panel-card">
          <div class="panel-title"><span>近期计划</span><button type="button" class="btn btn-ghost" style="padding:2px 8px;font-size:0.78rem" data-quick-new="plan">+ 新建计划</button></div>
          ${plans.length ? plans.map((p) => `
            <button type="button" class="continue-item" data-open-rec="${escapeHtml(p.id)}">
              <div style="min-width:0">
                <div class="continue-title">${escapeHtml(p.title)}</div>
                <div class="continue-sub">${escapeHtml(plainExcerpt(p).slice(0, 48))}</div>
              </div>
              <span class="pill">${escapeHtml(p.status || '进行中')}</span>
            </button>`).join('') : '<div style="font-size:0.84rem;color:var(--muted);padding:12px 0">暂无进行中的阶段计划。</div>'}
        </div>
      </div>

      <div class="metric-grid">
        <button type="button" class="metric-card" data-nav="type:library">
          <div><div class="metric-label">文献与媒体库</div><div class="metric-sub">点击浏览全部</div></div>
          <div class="metric-val">${paperCount}</div>
        </button>
        <button type="button" class="metric-card" data-nav="type:issue">
          <div><div class="metric-label">待解决课题</div><div class="metric-sub">进行中排查项</div></div>
          <div class="metric-val">${openIssues}</div>
        </button>
        <button type="button" class="metric-card" data-nav="type:logs">
          <div><div class="metric-label">工作与学习日志</div><div class="metric-sub">日常推导沉淀</div></div>
          <div class="metric-val">${journalCount}</div>
        </button>
        <button type="button" class="metric-card" data-nav="type:all">
          <div><div class="metric-label">近 7 天活跃</div><div class="metric-sub">云端已同步</div></div>
          <div class="metric-val">${recent7d}</div>
        </button>
      </div>

      <div class="list-toolbar">
        <div class="filter-tabs">
          ${[['all', '最近全部'], ['library', '文献与资料'], ['issue', '课题'], ['logs', '日志'], ['plan', '计划']].map(([k, l]) => `
            <button type="button" class="filter-tab ${state.dashFilter === k ? 'active' : ''}" data-dash-filter="${k}">${l}</button>
          `).join('')}
        </div>
        <input id="dashSearchInput" class="input" type="search" value="${escapeHtml(state.dashQuery)}" placeholder="快速筛选最近记录…" style="max-width:260px" />
      </div>
      <div id="dashRowsWrap">${renderRecordRowsHtml(dashFiltered)}</div>
    </div>`;
}

export function filterDashRecords(state) {
  const q = String(state.dashQuery || '').trim().toLowerCase();
  return getNormalRecords(state.records)
    .filter((r) => {
      if (state.dashFilter === 'library' && r.type !== 'paper' && r.type !== 'resource') return false;
      else if (state.dashFilter === 'logs' && r.type !== 'journal' && r.type !== 'study') return false;
      else if (state.dashFilter !== 'all' && state.dashFilter !== 'library' && state.dashFilter !== 'logs' && r.type !== state.dashFilter) return false;
      if (!q) return true;
      return (r.title + ' ' + r.body + ' ' + (r.tags || []).join(' ')).toLowerCase().includes(q);
    })
    .sort((a, b) => String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || '')))
    .slice(0, 15);
}

export function partitionRecordAttachments(rec) {
  const atts = rec?.attachments || [];
  const isDocHost = (a) => /\.(md|markdown|pptx?)$/i.test(a?.name || '') || /markdown|presentation|powerpoint/i.test(a?.mime || '');
  const isImgAtt = (a) => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(a?.name || '');
  const docHosts = atts.filter(isDocHost);
  const docIds = new Set(docHosts.map((a) => a.id));
  const bodyHaystack = String(rec?.bodyHtml || '') + '\n' + String(rec?.body || '');
  const primaryEntries = [];
  const companionEntries = [];
  atts.forEach((att, idx) => {
    const entry = { att, idx };
    if (att?.webRole === 'asset') { companionEntries.push(entry); return; }
    if (!isImgAtt(att)) { primaryEntries.push(entry); return; }
    if (att.inlineImage === true || (att.companionOf && docIds.has(att.companionOf))) { companionEntries.push(entry); return; }
    if (docHosts.length > 0) {
      const nameLower = String(att.name || '').toLowerCase();
      if ((att.id && bodyHaystack.includes(att.id)) || (nameLower && bodyHaystack.toLowerCase().includes(nameLower)) || att.sourcePath) {
        companionEntries.push(entry);
        return;
      }
    }
    primaryEntries.push(entry);
  });
  return { atts, primaryEntries, companionEntries };
}

export function countRecordAnnotations(rec, state) {
  if (!rec) return 0;
  let total = 0;
  for (const att of rec.attachments || []) {
    const mdBundle = state?.mdAnnotations?.get(att.id);
    if (Array.isArray(mdBundle?.marks)) total += mdBundle.marks.length;
    const pdfBundle = state?.annotations?.get(att.id);
    if (Array.isArray(pdfBundle?.marks)) {
      for (const m of pdfBundle.marks) {
        if (m?.kind === 'pen' && !String(m.note || '').trim()) continue;
        total++;
      }
    }
  }
  for (const wa of rec.webAnnotations || []) {
    if (wa && (wa.quote || wa.note)) total++;
  }
  return total;
}

export function renderInspectorHtml(rec, state) {
  if (!rec) return '';
  const { atts, primaryEntries, companionEntries } = partitionRecordAttachments(rec);
  const imgAtts = atts.filter((a) => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(a?.name || ''));
  const unlockedImages = imgAtts.filter((a) => state.unlockedAttKeys?.has(String(a.id || a.sha256 || a.e2eeBlob?.cipherSha256 || a.name || ''))).length;

  const unlockAllBar = imgAtts.length > 1
    ? `<div style="margin-bottom:8px">
        <button type="button" id="unlockAllImgsBtn" class="btn btn-secondary" style="width:100%;padding:5px 10px;font-size:0.78rem">
          ${unlockedImages >= imgAtts.length ? `全部 ${imgAtts.length} 张配图已解锁` : `一键解锁全部 ${imgAtts.length} 张配图（已解锁 ${unlockedImages}）`}
        </button>
      </div>`
    : '';
  const renderAttMini = ({ att, idx }) => {
    const key = String(att.id || att.sha256 || att.e2eeBlob?.cipherSha256 || att.name || '');
    const isActive = state.activeAttKey === key;
    const isUnlocked = state.unlockedAttKeys?.has(key);
    const tone = detectAttachmentFileTone(att);
    const encTag = att.e2eeBlob?.cipherSha256
      ? (att.e2eeBlob?.format === 'DNE2' || att.e2eeBlob?.v === 2 ? ' · DNE2' : ' · E2EE')
      : '';
    const btnLabel = isActive
      ? '正在预览 · 点击定位'
      : (isUnlocked ? '已解锁 · 立即查看' : '按需解密预览');
    return `
      <div class="att-mini ${isActive ? 'is-active' : ''} ${isUnlocked ? 'is-unlocked' : ''}" data-file-tone="${tone}">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px">
          <div class="att-mini-name">${escapeHtml(att.name || '未命名附件')}</div>
          ${isActive ? '<span class="pill accent">预览中</span>' : (isUnlocked ? '<span class="pill ok">已解锁</span>' : '')}
        </div>
        <div class="att-mini-meta">${escapeHtml(formatFriendlyMime(att))} · ${formatBytes(att.size)}${encTag}</div>
        <button type="button" class="btn ${isActive ? 'btn-primary' : 'btn-secondary'}" style="width:100%;padding:5px 10px;font-size:0.8rem" data-open-att="${idx}">${btnLabel}</button>
      </div>`;
  };
  const companionBlock = companionEntries.length
    ? `<details style="margin-top:8px"><summary style="font-size:0.78rem;color:var(--muted);cursor:pointer;margin-bottom:6px">已隐藏 ${companionEntries.length} 张网页/文档内嵌配图（点此展开）</summary>${companionEntries.map(renderAttMini).join('')}</details>`
    : '';
  const attHtml = atts.length
    ? unlockAllBar + primaryEntries.map(renderAttMini).join('') + companionBlock
    : '<div style="font-size:0.82rem;color:var(--muted)">本记录暂无关联附件</div>';

  const marks = [];
  for (const att of atts) {
    const mdBundle = state.mdAnnotations.get(att.id);
    if (Array.isArray(mdBundle?.marks)) {
      for (const m of mdBundle.marks) marks.push({ ...m, source: att.name });
    }
    const pdfBundle = state.annotations.get(att.id);
    if (Array.isArray(pdfBundle?.marks)) {
      for (const m of pdfBundle.marks) {
        if (m?.kind === 'pen' && !String(m.note || '').trim()) continue;
        marks.push({ ...m, source: att.name });
      }
    }
  }

  for (const wa of rec.webAnnotations || []) {
    if (wa && (wa.quote || wa.note)) {
      marks.push({ color: 'blue', text: wa.quote || '', note: wa.note || '', source: '网页摘录' });
    }
  }

  const annHtml = marks.length
    ? marks.slice(0, 40).map((m) => `
        <div class="ann-card" style="border-left-color:${ANN_COLORS[m.color] || 'var(--accent)'}">
          ${m.text ? `<div class="ann-quote">${escapeHtml(String(m.text).slice(0, 120))}</div>` : ''}
          ${m.note ? `<div class="ann-note">${escapeHtml(String(m.note).slice(0, 200))}</div>` : ''}
          <div style="margin-top:4px;font-size:0.75rem;color:var(--muted)">${escapeHtml(m.source)}${m.page ? ` · P.${m.page}` : ''}</div>
        </div>`).join('')
    : '<div style="font-size:0.82rem;color:var(--muted)">暂无已同步的云端高亮或批注</div>';

  return `
    <div>
      <div class="insp-section-title">关联附件（${atts.length}）</div>
      ${attHtml}
    </div>
    <div>
      <div class="insp-section-title">已同步批注与高亮（${marks.length}）</div>
      ${annHtml}
    </div>`;
}
