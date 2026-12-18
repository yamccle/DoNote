/**
 * [INPUT]: 依赖 DOM 骨架节点与后续工作台模块提供的目录、画廊、统计和持久化函数。
 * [OUTPUT]: 隐藏网页配图、提供全局图标集、选择器/转义工具、记录校验 validate、增量缓存搜索索引 getRecordSearchText、主列表渲染 render 与详情弹窗 showDetail。
 * [POS]: 工作台核心状态与渲染引导层，替代原 notebook.html 内联脚本并为严格 CSP 扫清内联执行依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  book: '<path d="M12 5v16M12 5C9 3 5 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-3-1-7-1-10 1Z"/>',
  circuit: '<circle cx="12" cy="12" r="8.5"/><polygon points="15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5"/>',
  pen: '<path d="m16 3 5 5-12 12-6 1 1-6L16 3Zm-3 3 5 5M3 21h18"/>',
  pin: '<path d="m15 3 6 6-4 1-4 6-3-2-6 7 5-8-2-3 6-4 2-3Z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6m10-6v6M3 11h18m-12 4h3"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5"/>',
  navOverview: '<rect x="3.25" y="3.25" width="17.5" height="17.5" rx="3.5"/><path d="M3.25 9h17.5m-11 0v11.75"/>',
  navDesign: '<circle cx="12" cy="12" r="8.75"/><polygon points="15.8,8.2 13.6,13.6 8.2,15.8 10.4,10.4"/>',
  navWork: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 12.5a23 23 0 0 0 18 0m-9 .6v2"/>',
  navStudy: '<path d="M2.5 9.25 12 4l9.5 5.25L12 14.5 2.5 9.25Zm4 2.25v4.75a9.6 9.6 0 0 0 11 0V11.5M21.5 9.25v6"/>',
  navLibrary: '<rect x="3.25" y="4" width="4.25" height="15.5" rx="1"/><rect x="9" y="4" width="4.25" height="15.5" rx="1"/><path d="m15.2 5.7 3.6-.9 3.25 13.9-3.6.9-3.25-13.9ZM3.25 8h4.25M9 8h4.25"/>',
  navPinned: '<path d="m14.5 3.5 6 6-2.75.75-3.5 3.5-.5 3-2.8-2.8L5 20l5.95-6.05-2.8-2.8 3-.5 3.35-3.4V3.5Z"/>'
};

const svg = name =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  (icons[name] || icons.pen) +
  '</svg>';
document.querySelectorAll('[data-icon]').forEach(el => {
  el.outerHTML = svg(el.dataset.icon);
});

const $ = id => document.getElementById(id);
const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const key = 'analog-notes-v1';
const names = {
  all: '总览',
  paper: '文献阅读',
  issue: '问题与课题',
  journal: '工作学习日志',
  pinned: '置顶收藏'
};
const statusOptions = {
  paper: ['待读', '在读', '已读'],
  issue: ['待排查', '进行中', '已解决'],
  journal: ['已记录', '进行中']
};
const templates = {
  paper: '研究问题与背景\n\n核心方法 / 理论框架\n\n关键数据与实验条件\n\n我的理解与疑问\n\n对当前课题的启发\n\n下一步\n',
  issue: '问题现象与背景\n\n环境 / 前置条件\n\n可能原因与假设\n\n分析过程与验证结果\n\n解决方案与结论\n\n下一步\n',
  journal: '今日目标\n\n完成的工作 / 学习内容\n\n关键发现与思考\n\n遇到的问题\n\n下一步计划\n'
};

let records = [];
let view = 'all';
let tab = 'all';
let topic = '';
let editing = null;
let current = null;
let ready = false;
let busy = false;
let searchDebounceTimer = 0;

const zhCollator = new Intl.Collator('zh-Hans-CN');
const recordSearchCache = new WeakMap();

const today = (d = new Date()) =>
  d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

$('dateLabel').textContent = new Date().toLocaleDateString('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long'
});

function toast(text, action) {
  const prev = document.querySelector('.toast');
  if (prev) {
    try { prev.hidePopover?.(); } catch {}
    prev.remove();
  }
  const el = document.createElement('div');
  el.className = 'toast';
  el.role = 'status';
  el.setAttribute('popover', 'manual');
  el.append(text);
  const dismiss = () => {
    const done = () => {
      try { el.hidePopover?.(); } catch {}
      el.remove();
    };
    if (window.DoNoteMotion) window.DoNoteMotion.fadeOutToast(el, done);
    else done();
  };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.onclick = () => {
      dismiss();
      Promise.resolve(action.run()).catch(e => toast(e.message));
    };
    el.append(b);
  }
  // 挂载到最顶层打开的模态 dialog 内并用 popover="manual" 升入 Top Layer，既不被遮挡也不被 dialog inert 拦截点击
  const topDialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  (topDialog || document.body).append(el);
  try { el.showPopover?.(); } catch {}
  if (topDialog) {
    topDialog.addEventListener('close', () => {
      if (!el.isConnected) return;
      document.body.append(el);
      try { el.showPopover?.(); } catch {}
    }, { once: true });
  }
  setTimeout(dismiss, action ? 7000 : 4200);
}

if (location.origin === 'https://yams-one.example' && window.chrome?.webview) {
  window.chrome.webview.addEventListener('message', event => {
    const payload = event?.data;
    if (payload && payload.type === 'donote-error' && typeof payload.message === 'string' && payload.message) {
      toast(payload.message);
    }
  });
}

function recordSearchStamp(r) {
  return (
    (r.updatedAt || '') + '\u0001' +
    (r.title || '') + '\u0001' +
    (r.author || '') + '\u0001' +
    (r.body ? r.body.length : 0) + '\u0001' +
    (r.reference || '') + '\u0001' +
    (r.tags ? r.tags.join('\u0002') : '') + '\u0001' +
    (r.attachments ? r.attachments.length : 0) + '\u0001' +
    (r.webArticle?.searchText ? r.webArticle.searchText.length : 0) + '\u0001' +
    (r.literature ? Object.values(r.literature).join('\u0002') : '')
  );
}

function getRecordSearchText(r) {
  const stamp = recordSearchStamp(r);
  const cached = recordSearchCache.get(r);
  if (cached && cached.stamp === stamp) return cached.text;
  const text = [
    r.title,
    r.author || '',
    r.body,
    r.reference,
    ...Object.values(r.literature || {}),
    r.webArticle?.searchText,
    ...(r.tags || []),
    ...(r.attachments || []).map(a => a.name)
  ].join(' ').toLowerCase();
  recordSearchCache.set(r, { stamp, text });
  return text;
}

function validImportMeta(m) {
  if (m === undefined) return true;
  if (!m || typeof m !== 'object') return false;
  return (
    (m.relPath === undefined || (typeof m.relPath === 'string' && m.relPath.length <= 400)) &&
    (m.fileName === undefined || (typeof m.fileName === 'string' && m.fileName.length <= 260)) &&
    (m.contentHash === undefined || (typeof m.contentHash === 'string' && /^[a-f0-9]{16,64}$/i.test(m.contentHash)))
  );
}

function partitionRecordAttachments(note) {
  const attachments = Array.isArray(note?.attachments) ? note.attachments : [];
  if (!attachments.length) return { primaryFiles: [], companionImages: [] };
  const isDocHost = a => /\.(md|markdown|pptx?)$/i.test(String(a?.name || ''))
    || /markdown|presentation|powerpoint/i.test(String(a?.mime || ''));
  const isImg = a => /^image\//i.test(String(a?.mime || ''))
    || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(String(a?.name || ''));
  const docHosts = attachments.filter(isDocHost);
  const docIds = new Set(docHosts.map(a => a.id));
  const docDirs = docHosts.map(a => {
    const sp = String(a.sourcePath || '').replace(/\\/g, '/').toLowerCase();
    const idx = sp.lastIndexOf('/');
    return idx >= 0 ? sp.slice(0, idx) : '';
  });
  const bodyHaystack = String(note?.bodyHtml || '') + '\n' + String(note?.body || '');
  const hasDocHost = docHosts.length > 0;
  const primaryFiles = [];
  const companionImages = [];
  for (const att of attachments) {
    if (att.webRole === 'asset') { companionImages.push(att); continue; }
    if (!isImg(att)) { primaryFiles.push(att); continue; }
    if (att.inlineImage === true) { companionImages.push(att); continue; }
    if (att.companionOf && docIds.has(att.companionOf)) { companionImages.push(att); continue; }
    if (hasDocHost) {
      const nameLower = String(att.name || '').toLowerCase();
      const spNorm = String(att.sourcePath || '').replace(/\\/g, '/').toLowerCase();
      const referencedInBody = (att.id && bodyHaystack.includes(att.id))
        || (nameLower && bodyHaystack.toLowerCase().includes(nameLower));
      const sameBundleDir = spNorm && docDirs.some(dir =>
        dir ? (spNorm.startsWith(dir + '/')) : (spNorm.includes('/') || !spNorm.includes('/'))
      );
      if (referencedInBody || (spNorm && sameBundleDir)) {
        companionImages.push(att);
        continue;
      }
    }
    primaryFiles.push(att);
  }
  return { primaryFiles, companionImages };
}

function validate(n) {
  return (
    n &&
    typeof n.id === 'string' &&
    /^[a-zA-Z0-9-]{1,80}$/.test(n.id) &&
    typeof n.title === 'string' &&
    n.title.trim() &&
    n.title.length <= 240 &&
    /^(paper|issue|journal|study|plan|resource|custom-[a-zA-Z0-9-]{1,64})$/.test(n.type) &&
    (n.type !== 'plan' || (validPlanDates(n.planStart, n.planEnd) && validPlanTrack(n.planTrack))) &&
    validLiteratureData(n.literature) &&
    validCitationRecord(n.citation) &&
    validPdfNoteSource(n.pdfSource) &&
    validWebNoteSource(n.webSource) &&
    validImportMeta(n.importMeta) &&
    (n.acceptsEvidence === undefined || typeof n.acceptsEvidence === 'boolean') &&
    (n.pdfEvidence === undefined ||
      (Array.isArray(n.pdfEvidence) &&
        n.pdfEvidence.length <= 240 &&
        n.pdfEvidence.every(source => source && validPdfNoteSource(source)))) &&
    (n.researchLinks === undefined ||
      (Array.isArray(n.researchLinks) &&
        n.researchLinks.length <= 100 &&
        n.researchLinks.every(id => typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id)))) &&
    Array.isArray(n.tags) &&
    n.tags.length <= 30 &&
    n.tags.every(t => typeof t === 'string' && t.length < 100) &&
    typeof n.body === 'string' &&
    n.body.length <= 150000 &&
    (n.bodyHtml === undefined || (typeof n.bodyHtml === 'string' && n.bodyHtml.length <= 600000)) &&
    /^\d{4}-\d{2}-\d{2}$/.test(n.date) &&
    !isNaN(new Date(n.date + 'T00:00:00').getTime()) &&
    typeof n.status === 'string' &&
    n.status.length > 0 &&
    n.status.length <= 30 &&
    (!n.url || (typeof n.url === 'string' && /^https?:\/\//i.test(n.url))) &&
    (!n.reference || typeof n.reference === 'string') &&
    (!n.author || typeof n.author === 'string') &&
    (!n.relatedResources ||
      (Array.isArray(n.relatedResources) &&
        n.relatedResources.length <= 100 &&
        n.relatedResources.every(id => typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id))))
  );
}

function computeLastOpenedAt(n, profile, readingMap) {
  const webCp =
    n.webArticle && typeof getWebCheckpoint === 'function' ? getWebCheckpoint(n, profile?.id)?.updatedAt : '';
  let best = String(readingMap[n.id]?.lastOpened || n.readerProgress?.lastOpened || webCp || n.webReading?.updatedAt || '');
  const ownerCp =
    typeof loadReadingCheckpoint === 'function'
      ? loadReadingCheckpoint(profile?.id, n.id, readingMap[n.id] || n.readerProgress)
      : null;
  if (ownerCp?.lastOpened && ownerCp.lastOpened > best) best = ownerCp.lastOpened;
  for (const a of n.attachments || []) {
    const cp =
      typeof loadReadingCheckpoint === 'function'
        ? loadReadingCheckpoint(profile?.id, a.id, readingMap[a.id])
        : readingMap[a.id];
    if (cp?.lastOpened && cp.lastOpened > best) best = cp.lastOpened;
  }
  return best;
}

function render(options) {
  clearTimeout(searchDebounceTimer);
  const listOnly = Boolean(options && typeof options === 'object' && !(options instanceof Event) && options.listOnly);
  document.querySelector('main').dataset.view = view;
  if (typeof syncMainSectionTone === 'function') syncMainSectionTone(view);
  let folderFilter;
  if (!listOnly) {
    renderCategoryNavigation();
    renderReminders();
    renderDashboardWidgets();
    if (view === 'all' && names.all === '总览') {
      $('pageTitle').textContent = activeProfile()?.navLabels?.workspace || '工作台';
    }
    if (typeof renderWorkspaceHome === 'function') renderWorkspaceHome();
    folderFilter = renderRecordFolderBar();
    if (typeof renderLibraryFolders === 'function') renderLibraryFolders();
    renderSidebarTopics();
    renderPlanArchiveControl();
    renderJournalPlans();
  } else {
    folderFilter = activeFolderFilter(folderScope(view));
  }
  const folderMatch =
    view === 'resource' && typeof libraryFolderMatcher === 'function'
      ? libraryFolderMatcher()
      : recordFolderMatcher(folderScope(view), folderFilter);

  const q = $('search').value.trim().toLowerCase();
  let list = records.filter(
    r =>
      !r.flashcardKind &&
      (view === 'all' || (view === 'pinned' && r.pinned) || r.type === view || (view === 'resource' && r.type === 'paper')) &&
      (tab === 'all' || r.type === tab || (tab === 'resource' && r.type === 'paper')) &&
      (!topic || r.tags.includes(topic)) &&
      (!q || getRecordSearchText(r).includes(q))
  );
  list = list.filter(r => (view === 'plan' ? archivedPlan(r) === planArchiveMode : !archivedPlan(r)));
  if (view === 'issue' && $('issueTrackFilter').value) {
    const filter = $('issueTrackFilter').value;
    list = list.filter(r => (issueTrack(r) || 'unclassified') === filter);
  }
  if (view === 'resource') {
    const ls = $('libraryStatus').value;
    const kind = $('libraryKind').value;
    list = list.filter(
      r => (!kind || (kind === 'web' ? !!r.webArticle : r.type === kind)) && matchesReadingList(r.id) && (!ls || r.status === ls)
    );
  }
  if (['journal', 'study'].includes(view)) {
    if ($('weeklyOnly').checked) list = list.filter(weeklyJournal);
    if ($('meetingWeek').value) list = list.filter(r => getWeekKey(r.date) === $('meetingWeek').value);
  }
  list = list.filter(folderMatch);

  const sort = $('sort').value;
  let openedAtById = null;
  if (sort === 'recent-open' && list.length > 1) {
    const p = activeProfile();
    const rd = p?.reading || {};
    openedAtById = new Map();
    for (let i = 0; i < list.length; i++) {
      openedAtById.set(list[i].id, computeLastOpenedAt(list[i], p, rd));
    }
  }
  list.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (sort === 'recent-open'
        ? (openedAtById.get(b.id) || '').localeCompare(openedAtById.get(a.id) || '') ||
          (b.updatedAt || b.createdAt || b.date || '').localeCompare(a.updatedAt || a.createdAt || a.date || '')
        : sort === 'old'
          ? recordTimelineDate(a).localeCompare(recordTimelineDate(b))
          : sort === 'updated'
            ? (b.updatedAt || '').localeCompare(a.updatedAt || '')
            : sort === 'title'
              ? zhCollator.compare(String(a.title), String(b.title))
              : sort === 'author'
                ? zhCollator.compare(String(a.author || ''), String(b.author || ''))
                : recordTimelineDate(b).localeCompare(recordTimelineDate(a)))
  );

  $('activeFilter').innerHTML = topic
    ? '当前标签：' + esc(topic) + ' <button class="icon-button" id="clearTopic" style="display:inline;font-size:10px">清除 ×</button>'
    : '';
  $('clearTopic')?.addEventListener('click', () => {
    topic = '';
    render();
  });

  const recentTotal = list.length;
  const visibleList = view === 'all' ? list.slice(0, 10) : list;
  const page = libraryPageSlice(visibleList);
  const from = page.items.length ? (libraryPage - 1) * libraryPageSize() + 1 : 0;
  $('resultCount').textContent =
    view === 'all'
      ? '最近 ' + page.items.length + ' 条 / 共 ' + recentTotal + ' 条'
      : page.total > libraryPageSize()
        ? '第 ' + from + '–' + (from + page.items.length - 1) + ' 条 / 共 ' + page.total + ' 条'
        : '共 ' + page.total + ' 条记录';

  const hasActiveFilter = Boolean(
    q ||
      topic ||
      tab !== 'all' ||
      folderFilter ||
      (view === 'issue' && $('issueTrackFilter').value) ||
      (view === 'resource' &&
        ($('libraryStatus').value || $('libraryKind').value || (typeof currentReadingList === 'function' && currentReadingList()))) ||
      (['journal', 'study'].includes(view) && ($('weeklyOnly').checked || $('meetingWeek').value)) ||
      (view === 'plan' && planArchiveMode)
  );
  const emptyHeading = !ready
    ? '暂时无法读取记录'
    : hasActiveFilter
      ? '没有匹配结果'
      : !records.length
        ? '暂无记录'
        : view === 'pinned'
          ? '还没有置顶收藏的记录'
          : '当前栏目暂无记录';
  const emptySub = !ready
    ? '<p>请重新打开工作台。</p>'
    : hasActiveFilter
      ? '<p>试试其他关键词，或调整筛选条件。</p>'
      : view === 'pinned'
        ? '<p>在任意记录详情中点击「置顶收藏」，即可固定在此快速访问。</p>'
        : view === 'resource'
          ? '<p>拖入 PDF、PPTX、MP4 文件，或点击下方按钮导入第一份资料。</p>'
          : '<p>记录当下进展、关键问题或阅读思考。</p>';

  $('records').innerHTML = page.items.length
    ? page.items
        .map(
          r => {
            const catTone = typeof resolveCategoryTone === 'function' ? resolveCategoryTone(r.type) : r.type;
            const pFiles = partitionRecordAttachments(r).primaryFiles;
            const fMeta = pFiles.length && typeof resolveFileTone === 'function' ? resolveFileTone(pFiles[0], r) : null;
            const fileBadge = fMeta
              ? '<span class="card-file-chip" data-file-tone="' + esc(fMeta.tone) + '">' + esc(fMeta.shortLabel) + (pFiles.length > 1 ? ' ×' + pFiles.length : '') + '</span>'
              : (pFiles.length ? '<span class="tiny"> · ' + pFiles.length + ' 个附件</span>' : '');
            return '<article class="card" role="button" tabindex="0" data-id="' +
              esc(r.id) +
              '" data-cat-tone="' +
              esc(catTone) +
              '" aria-label="查看 ' +
              esc(r.title) +
              '"><div class="card-meta"><span class="kind ' +
              r.type +
              '" data-cat-tone="' +
              esc(catTone) +
              '">' +
              svg(r.type === 'paper' ? 'book' : r.type === 'issue' ? 'circuit' : 'pen') +
              names[r.type] +
              '</span>' +
              fileBadge +
              journalBadge(r) +
              planBadge(r) +
              issueTrackBadge(r) +
              (r.pinned ? '<span class="pin">★ 已置顶</span>' : '') +
              (r.type === 'plan' ? '' : '<time class="card-date">' + esc(r.date.replaceAll('-', '.')) + '</time>') +
              '</div><h3>' +
              esc(r.title) +
              '</h3>' +
              (r.author ? '<p class="tiny" style="margin:0 0 10px">作者 / 主讲人：' + esc(r.author) + '</p>' : '') +
              '<p class="card-excerpt">' +
              (legacyPptxExcerpt(r) ? '' : esc(r.body.slice(0, 100) + (r.body.length > 100 ? '…' : ''))) +
              '</p><div class="card-bottom"><div class="tags">' +
              r.tags
                .slice(0, 4)
                .map(t => '<span class="tag">' + esc(t) + '</span>')
                .join('') +
              '</div><span class="status ' +
              (['已读', '已解决', '已记录'].includes(r.status) ? 'done' : '') +
              '" data-status="' +
              esc(r.status) +
              '">' +
              esc(r.status) +
              (r.readerProgress ? ' · ' + esc(progressLabel(r.readerProgress)) : '') +
              '</span></div></article>';
          }
        )
        .join('')
    : '<div class="empty"><h3>' +
      emptyHeading +
      '</h3>' +
      emptySub +
      (ready && view !== 'pinned'
        ? '<button type="button" class="primary" id="firstNote">' + (view === 'resource' ? '导入文件' : '新建记录') + '</button>'
        : '') +
      '</div>';

  $('firstNote')?.addEventListener('click', () => {
    if (view === 'resource') {
      $('resourceFileInput').click();
      return;
    }
    openNewWorkspaceRecord();
  });
  $('records')
    .querySelectorAll('.card')
    .forEach(el => {
      el.onclick = () => showDetail(el.dataset.id);
      el.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          showDetail(el.dataset.id);
        }
      };
    });

  if (!listOnly) renderPendingIssues();
  renderLibraryGallery(page.items, visibleList);
  renderLibraryPager(page.total);
  if (typeof renderWorkspaceToolbar === 'function') renderWorkspaceToolbar();
  window.enhanceWorkspaceViews?.(visibleList, page);
  if (!listOnly) window.renderAchievementHall?.();
}

const ISSUE_TRACK_LABELS = { work: '工作问题', study: '学习问题', '': '未分类' };
function issueTrack(note) {
  return ['work', 'study'].includes(note?.issueTrack) ? note.issueTrack : '';
}
function issueTrackBadge(note) {
  return note.type === 'issue' ? '<span class="meeting-badge">' + ISSUE_TRACK_LABELS[issueTrack(note)] + '</span>' : '';
}

function renderPendingIssues() {
  $('pendingBox').hidden = view !== 'all';
  if (view !== 'all') return;
  const pending = records.filter(r => r.type === 'issue' && r.status !== '已解决').sort((a, b) => b.date.localeCompare(a.date));
  $('pendingBox').hidden = !pending.length;
  $('pending').innerHTML = pending.length
    ? ['work', 'study', '']
        .map(track => {
          const group = pending.filter(r => issueTrack(r) === track);
          return group.length
            ? '<div class="pending-group"><strong>' +
                ISSUE_TRACK_LABELS[track] +
                ' · ' +
                group.length +
                '</strong>' +
                group
                  .slice(0, 4)
                  .map(r => '<button data-id="' + esc(r.id) + '">' + esc(r.title) + ' <span class="tiny">↗</span></button>')
                  .join('') +
                '</div>'
            : '';
        })
        .join('')
    : '暂无待排查的问题。';
  $('pending')
    .querySelectorAll('button')
    .forEach(b => {
      b.onclick = () => showDetail(b.dataset.id);
    });
}

let librarySortPref = 'recent-open';
let recordSortPref = 'date';

function switchView(next, { fromHistory = false } = {}) {
  if (next === 'paper' || next === 'library') next = 'resource';
  if (next !== 'all' && next !== 'pinned' && next !== 'resource' && !activeCategory(next)) next = 'all';
  const changed = view !== next;
  if (changed && !fromHistory) rememberWorkspaceView(next);
  if (changed) {
    $('weeklyOnly').checked = false;
    $('meetingWeek').value = '';
    $('issueTrackFilter').value = '';
    const targetSort = next === 'resource' ? librarySortPref : recordSortPref;
    if ($('sort') && [...$('sort').options].some(o => o.value === targetSort)) $('sort').value = targetSort;
  }
  view = next;
  tab = 'all';
  topic = '';
  $('search').value = '';
  $('crumb').textContent = names[next];
  $('listTitle').textContent = next === 'all' ? '最近记录' : names[next];
  $('pageTitle').textContent = names[next];
  document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('active', b.dataset.nav === next));
  $('tabs').style.display = next === 'all' || next === 'pinned' ? 'flex' : 'none';
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === 'all'));
  if (changed) document.scrollingElement.scrollTop = 0;
  render();
  if (changed) animateWorkspaceView();
}

document.querySelectorAll('[data-nav]').forEach(b => {
  b.onclick = () => switchView(b.dataset.nav);
});
document.querySelectorAll('[data-tab]').forEach(b => {
  b.onclick = () => {
    tab = b.dataset.tab;
    document.querySelectorAll('[data-tab]').forEach(a => a.classList.toggle('active', a === b));
    render();
  };
});

function handleSearchInput(e) {
  clearTimeout(searchDebounceTimer);
  if (e?.isComposing) return;
  const raw = $('search').value;
  if (raw === '' || raw.endsWith(' ') || records.length <= 1500) {
    render({ listOnly: true });
    return;
  }
  searchDebounceTimer = setTimeout(() => render({ listOnly: true }), 90);
}

$('search').oninput = handleSearchInput;
$('search').addEventListener('compositionend', () => {
  clearTimeout(searchDebounceTimer);
  render({ listOnly: true });
});
$('search').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    clearTimeout(searchDebounceTimer);
    render({ listOnly: true });
  }
});

$('sort').onchange = () => {
  if (view === 'resource') librarySortPref = $('sort').value;
  else recordSortPref = $('sort').value;
  render();
};

document.querySelectorAll('[data-close]:not([data-close="editor"])').forEach(button => {
  button.onclick = () => {
    if (!busy) window.DoNoteMotion?.closeDialog($(button.dataset.close));
  };
});

function slugifyMdHeading(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function showDetail(id, anchor = '') {
  const n = records.find(r => r.id === id);
  if (!n) return;
  discardMinimizedWorkspaceDialog('detail');
  $('detailDeleteError').textContent = '';
  current = id;
  $('deleteBtn').textContent = n.type === 'resource' ? '删除资料' : '删除记录';
  const detailCatTone = typeof resolveCategoryTone === 'function' ? resolveCategoryTone(n.type) : n.type;
  $('detailContent').innerHTML =
    '<div class="card-meta"><span class="kind ' +
    n.type +
    '" data-cat-tone="' +
    esc(detailCatTone) +
    '">' +
    esc(names[n.type]) +
    '</span>' +
    (n.type === 'plan' ? '' : '<span>' + esc(n.date) + '</span>') +
    '<span class="status" data-status="' +
    esc(n.status) +
    '">' +
    esc(n.status) +
    '</span>' +
    journalBadge(n) +
    planBadge(n) +
    issueTrackBadge(n) +
    '</div><h2 class="detail-title" id="detailTitle">' +
    esc(n.title) +
    '</h2><div class="tags">' +
    n.tags.map(t => '<span class="tag">' + esc(t) + '</span>').join('') +
    '</div>' +
    (n.aiSource?.agentName ? '<p class="detail-ref">AI 助手 · ' + esc(n.aiSource.agentName) + '</p>' : '') +
    (n.author ? '<p class="detail-ref">作者 / 主讲人：' + esc(n.author) + '</p>' : '') +
    (n.reference ? '<p class="detail-ref">' + esc(n.reference) + '</p>' : '') +
    (n.url && /^https?:\/\//i.test(n.url)
      ? '<a style="display:inline-block;margin-top:15px;font-size:12px" href="' +
        esc(n.url) +
        '" target="_blank" rel="noopener noreferrer">打开文献链接 ↗</a>'
      : '') +
    '<div class="detail-body rich-content">' +
    noteBodyHtml(n) +
    '</div>';
  offerLegacyWebUpgrade(n);
  const metaBar = $('detailContent').querySelector('.meta');
  if (metaBar && typeof statusOptions !== 'undefined' && Array.isArray(statusOptions[n.type])) {
    const stSel = document.createElement('select');
    stSel.id = 'detailQuickStatus';
    stSel.className = 'detail-quick-select';
    stSel.setAttribute('aria-label', '快速切换状态');
    for (const st of statusOptions[n.type]) stSel.append(new Option(st, st, false, st === n.status));
    stSel.onchange = async () => {
      const nextSt = stSel.value;
      const prevTop = $('detailContent').scrollTop;
      try {
        await put({ ...n, status: nextSt, updatedAt: new Date().toISOString() });
        n.status = nextSt;
        const badge = metaBar.querySelector('.status');
        if (badge) { badge.textContent = nextSt; badge.dataset.status = nextSt; }
        render();
        $('detailContent').scrollTop = prevTop;
        toast('状态已更新为「' + nextSt + '」');
      } catch (err) { toast(err.message); }
    };
    metaBar.append(stSel);
  }
  $('pinBtn').textContent = n.pinned ? '取消置顶' : '置顶收藏';
  renderDetailAttachments(n);
  renderResourceLinks(n);
  renderLiteratureDetails(n);
  renderPdfSourceLinks(n);
  renderWebSourceLink(n);
  const body = $('detailContent').querySelector('.detail-body');
  if (body) {
    body.addEventListener('click', ev => {
      const link = ev.target.closest('a.internal-note-link[data-note-id]');
      if (!link) return;
      ev.preventDefault();
      const targetId = link.dataset.noteId;
      const targetAnchor = link.dataset.noteAnchor || '';
      if (records.some(r => r.id === targetId)) {
        showDetail(targetId, targetAnchor);
      } else {
        toast('关联的文档记录已被删除或移出当前资料库');
      }
    });
  }
  hideLegacyPptxExcerpt(n, body, appState.activeId).then(() => {
    if (body.isConnected) hydrateDocumentImages(body, n, false);
    if (anchor && body.isConnected) {
      const targetSlug = slugifyMdHeading(anchor);
      const heading = [...body.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h => {
        const raw = h.textContent.trim().toLowerCase();
        return raw === anchor.toLowerCase() || slugifyMdHeading(raw) === targetSlug;
      });
      if (heading) {
        heading.scrollIntoView({ behavior: 'smooth', block: 'center' });
        heading.classList.add('anchor-target-flash');
        setTimeout(() => heading.classList.remove('anchor-target-flash'), 1600);
      }
    }
  });
  if (!$('detail').open) $('detail').showModal();
  refreshWorkspaceLauncher();
}

$('editBtn').onclick = () => {
  const n = records.find(r => r.id === current);
  $('detail').close();
  openEditor(n.type, n);
};

if ($('detailKnowledgeTreeBtn')) {
  $('detailKnowledgeTreeBtn').onclick = () => {
    const id = current;
    $('detail').close();
    window.DoNoteKnowledgeTree?.open({ rootId: id });
  };
}

$('pinBtn').onclick = async () => {
  const n = records.find(r => r.id === current);
  if (!n) return;
  const prevTop = $('detailContent').scrollTop;
  $('pinBtn').disabled = true;
  try {
    const nextPinned = !n.pinned;
    await put({ ...n, pinned: nextPinned });
    n.pinned = nextPinned;
    $('pinBtn').textContent = nextPinned ? '取消置顶' : '置顶收藏';
    render();
    $('detailContent').scrollTop = prevTop;
  } catch (e) {
    toast(e.message);
  } finally {
    $('pinBtn').disabled = false;
  }
};

$('backupBtn').onclick = () => $('backup').showModal();

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
