/**
 * [INPUT]: 依赖 scripts/crypto.js、scripts/sync-client.js、scripts/ui-views.js 与 scripts/att-preview.js。
 * [OUTPUT]: 驱动 DoNote 私人网页端多标签工作台、嵌套目录树、分页列表、Markdown 嵌套配图一键解密、分屏 KaTeX 编辑、墓碑删除与 SSE 实时同步。
 * [POS]: web/app v2 主状态与交互控制器。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { clearMasterKeys } from './crypto.js';
import { wipeBlobCache } from './blob-cache.js';
import {
  abortActivePreview,
  decryptAllRecordImages,
  hydrateMarkdownResources,
  openAttachmentIntoSlot
} from './att-preview.js';
import { createDemoClient, normalizeBaseUrl, SyncClient } from './sync-client.js';
import {
  buildFolderTree,
  COMPOSITE_TYPE_LABELS,
  escapeHtml,
  extractSafeHtmlText,
  filterDashRecords,
  formatBytes,
  formatShortDate,
  getFolderDescendantIds,
  getFolderTrail,
  getNormalRecords,
  plainExcerpt,
  renderDashboardHtml,
  renderFolderOptionsHtml,
  renderInspectorHtml,
  renderMarkdownInto,
  renderPaginationHtml,
  renderRecordRowsHtml,
  renderSidebarHtml,
  renderTabsHtml,
  TYPE_META
} from './ui-views.js';

const state = {
  client: null,
  status: null,
  profileId: '',
  topics: [],
  folders: [],
  reading: {},
  records: [],
  annotations: new Map(),
  mdAnnotations: new Map(),

  activeTabId: 'home', // 'home' | 'list' | <recordId>
  openTabs: [],
  filterType: 'all',
  filterFolder: '',
  folderIncludeSub: true,
  expandedFolders: new Set(),
  listQuery: '',
  listSort: 'updatedAt',
  listPage: 1,
  listPageSize: 30,
  dashFilter: 'all',
  dashQuery: '',

  sidebarCollapsed: window.innerWidth <= 780,
  inspectorOpen: window.innerWidth > 1040,
  editingId: '',
  splitPreview: true,
  autoSaveState: '',
  pendingDeleteId: '',
  activeAttKey: '',
  unlockedAttKeys: new Set(),
  blobUrls: new Map(),
  blobObjects: new Map()
};

const SESSION_STORAGE_KEY = 'donote-web-session-v1';
const SESSION_TTL_MS = 3 * 60 * 60 * 1000; // 网页端 3 小时有效期，过期后需重新登录

let autoSaveTimer = null;
let activePdfReader = null;
const $ = (id) => document.getElementById(id);

function saveActiveSession(client, expiresAt = Date.now() + SESSION_TTL_MS) {
  if (!client || client.isDemo) return;
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
      baseUrl: client.baseUrl,
      token: client.token,
      passphrase: client.passphrase,
      profileId: client.profileId || state.profileId || '',
      isWebSession: !!client.isWebSession,
      expiresAt,
      activeTabId: state.activeTabId || 'home'
    }));
  } catch {}
}

function updateStoredActiveTab() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || Date.now() >= Number(data.expiresAt || 0)) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    data.activeTabId = state.activeTabId || 'home';
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

function loadValidSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.baseUrl || !data?.token || !data?.expiresAt || Date.now() >= Number(data.expiresAt)) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return data;
  } catch {
    try { sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch {}
    return null;
  }
}

function clearStoredSession() {
  try { sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch {}
}

function destroyActivePdfReader() {
  if (activePdfReader) {
    try { activePdfReader.destroy(); } catch {}
    activePdfReader = null;
  }
}

function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

function revokeAllBlobUrls() {
  for (const url of state.blobUrls.values()) {
    try { URL.revokeObjectURL(url); } catch {}
  }
  state.blobUrls.clear();
  state.blobObjects.clear();
  state.unlockedAttKeys.clear();
  state.activeAttKey = '';
}

function initTheme() {
  const apply = (theme) => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('donote-web-theme', theme);
  };
  apply(localStorage.getItem('donote-web-theme') || 'light');
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      apply(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    });
  });
}

function setSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = !!collapsed;
  $('appShell').classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  $('expandSidebarBtn').hidden = !state.sidebarCollapsed;
  if (!state.sidebarCollapsed && window.innerWidth <= 1040) {
    setInspectorOpen(false);
  }
}

function syncInspectorDom() {
  const pane = $('inspectorPane');
  if (!pane) return;
  const hasDoc = state.activeTabId !== 'home' && state.activeTabId !== 'list' && state.records.some((r) => r.id === state.activeTabId);
  const show = hasDoc && state.inspectorOpen;
  pane.hidden = !show;
  pane.classList.toggle('mobile-open', show && window.innerWidth <= 1040);
  if (show && window.innerWidth <= 780 && !state.sidebarCollapsed) {
    setSidebarCollapsed(true);
  }
}

function setInspectorOpen(open) {
  state.inspectorOpen = !!open;
  syncInspectorDom();
}

function closeModal(modal) {
  if (!modal) return;
  if (modal.id === 'viewerLightboxModal') {
    modal.querySelectorAll('video, audio').forEach((m) => {
      try { m.pause(); m.removeAttribute('src'); m.load?.(); } catch {}
    });
    const bodyEl = $('viewerLightboxBody');
    const actionsEl = $('viewerLightboxActions');
    if (bodyEl) {
      bodyEl.innerHTML = '';
      bodyEl.classList.remove('is-ppt-fs');
    }
    if (actionsEl) actionsEl.innerHTML = '';
  }
  modal.hidden = true;
}

function closeAllModals() {
  for (const id of ['spotlightModal', 'storageModal', 'deleteModal', 'viewerLightboxModal']) {
    closeModal($(id));
  }
}

function normalizeStorageStats(st) {
  if (!st) return { used: 0, quota: 1, blobCount: 0, cats: { pdf: 0, media: 0, image: 0, other: 0 }, counts: {} };
  const used = Number(st.usedBytes ?? st.totalBytes ?? 0);
  const quota = Math.max(1, Number(st.quotaBytes || 1));
  const rawCats = st.categories || {};
  const byCat = st.byCategory || {};
  const pickBytes = (k) => Number(rawCats[k] ?? byCat[k]?.bytes ?? 0);
  const pickCount = (k) => Number(byCat[k]?.count ?? 0);
  return {
    used,
    quota,
    blobCount: Number(st.blobCount || 0),
    cats: { pdf: pickBytes('pdf'), media: pickBytes('media'), image: pickBytes('image'), other: pickBytes('other') },
    counts: { pdf: pickCount('pdf'), media: pickCount('media'), image: pickCount('image'), other: pickCount('other') }
  };
}

function updateStorageWidget() {
  const st = state.status?.storage;
  if (!st) return;
  const info = normalizeStorageStats(st);
  const pct = Math.min(100, (info.used / info.quota) * 100);
  $('storageSummaryText').textContent = `${formatBytes(info.used)} / ${formatBytes(info.quota)}`;
  $('storagePctText').textContent = `${pct.toFixed(0)}%`;
  const segs = [
    ['#365cc6', info.cats.pdf],
    ['#8b5cf6', info.cats.media],
    ['#10b981', info.cats.image],
    ['#f59e0b', info.cats.other]
  ];
  $('storageBarFill').innerHTML = segs
    .map(([color, b]) => `<i style="width:${Math.min(100, (b / info.quota) * 100).toFixed(2)}%;background:${color}"></i>`)
    .join('');
}

function expandFolderAncestors(folderId) {
  if (!folderId) return;
  const trail = getFolderTrail(state.folders, folderId);
  for (let i = 0; i < trail.length - 1; i++) state.expandedFolders.add(trail[i].id);
}

function renderChrome() {
  const { primaryHtml, typeHtml, folderHtml } = renderSidebarHtml(state);
  $('primaryNav').innerHTML = primaryHtml;
  $('typeNav').innerHTML = typeHtml;
  $('folderNav').innerHTML = folderHtml;
  $('tabStrip').innerHTML = renderTabsHtml(state);
  updateStorageWidget();
}

function openRecordTab(recordId, startEditing = false) {
  if (!recordId) return;
  if (!state.openTabs.includes(recordId)) state.openTabs.push(recordId);
  state.activeTabId = recordId;
  state.editingId = startEditing ? recordId : '';
  state.autoSaveState = '';
  state.activeAttKey = '';
  renderAll();
}

function openListView({ type = 'all', folder = '' }) {
  if (state.filterType !== type || state.filterFolder !== folder) {
    state.listQuery = '';
  }
  state.filterType = type;
  state.filterFolder = folder;
  state.listPage = 1;
  if (folder) expandFolderAncestors(folder);
  if (!state.openTabs.includes('list')) state.openTabs.unshift('list');
  state.activeTabId = 'list';
  state.editingId = '';
  state.activeAttKey = '';
  renderAll();
}

function discardUnsavedDraft(tabId) {
  const idx = state.records.findIndex((r) => r.id === tabId && r._isDraft);
  if (idx >= 0) {
    state.records.splice(idx, 1);
    state.openTabs = state.openTabs.filter((id) => id !== tabId);
  }
}

function closeTab(tabId) {
  discardUnsavedDraft(tabId);
  state.openTabs = state.openTabs.filter((id) => id !== tabId);
  if (state.editingId === tabId) state.editingId = '';
  if (state.activeTabId === tabId) {
    state.activeTabId = state.openTabs[state.openTabs.length - 1] || 'home';
    state.activeAttKey = '';
  }
  renderAll();
}

function getFilteredListRecords() {
  const q = state.listQuery.trim().toLowerCase();
  const allowedFolders = state.filterFolder
    ? (state.folderIncludeSub ? getFolderDescendantIds(state.folders, state.filterFolder) : new Set([state.filterFolder]))
    : null;

  return getNormalRecords(state.records)
    .filter((r) => {
      if (allowedFolders && !allowedFolders.has(r.folderId)) return false;
      if (!allowedFolders) {
        if (state.filterType === 'library' && r.type !== 'paper' && r.type !== 'resource') return false;
        else if (state.filterType === 'logs' && r.type !== 'journal' && r.type !== 'study') return false;
        else if (state.filterType !== 'all' && state.filterType !== 'library' && state.filterType !== 'logs' && r.type !== state.filterType) return false;
      }
      if (!q) return true;
      return (r.title + ' ' + r.body + ' ' + (r.tags || []).join(' ') + ' ' + (r.attachments || []).map((a) => a.name).join(' ')).toLowerCase().includes(q);
    })
    .sort((a, b) => String(b[state.listSort] || b.date || '').localeCompare(String(a[state.listSort] || a.date || '')));
}

function updateListRowsOnly() {
  const all = getFilteredListRecords();
  const totalPages = Math.max(1, Math.ceil(all.length / state.listPageSize));
  state.listPage = Math.max(1, Math.min(totalPages, state.listPage));
  const startIdx = (state.listPage - 1) * state.listPageSize;
  const pageItems = all.slice(startIdx, startIdx + state.listPageSize);

  const countEl = $('listCountLabel');
  if (countEl) {
    countEl.textContent = all.length > state.listPageSize
      ? `共 ${all.length} 条记录 · 第 ${state.listPage} / ${totalPages} 页`
      : `共 ${all.length} 条记录`;
  }
  const rowsEl = $('listRowsWrap');
  if (rowsEl) rowsEl.innerHTML = renderRecordRowsHtml(pageItems);
  const pagerEl = $('listPagerWrap');
  if (pagerEl) {
    pagerEl.innerHTML = renderPaginationHtml({ page: state.listPage, pageSize: state.listPageSize, total: all.length });
    $('pageSizeSelect')?.addEventListener('change', (e) => {
      state.listPageSize = Number(e.target.value) || 30;
      state.listPage = 1;
      updateListRowsOnly();
    });
  }
}

function renderListStage() {
  const heading = state.filterFolder
    ? (state.folders.find((f) => f.id === state.filterFolder)?.name || '自定义目录')
    : (COMPOSITE_TYPE_LABELS[state.filterType] || TYPE_META[state.filterType]?.label || '全部记录');

  let folderMetaHtml = '';
  if (state.filterFolder) {
    const trail = getFolderTrail(state.folders, state.filterFolder);
    const tree = buildFolderTree(state.folders, getNormalRecords(state.records));
    const directKids = tree.childrenMap.get(state.filterFolder) || [];
    const crumbHtml = `
      <nav class="folder-crumbs" aria-label="目录路径">
        <button type="button" class="crumb-btn" data-nav="type:all">全部记录</button>
        ${trail.map((f, idx) => `
          <span class="crumb-sep">›</span>
          <button type="button" class="crumb-btn ${idx === trail.length - 1 ? 'active' : ''}" data-nav="folder:${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>
        `).join('')}
        ${directKids.length ? `
          <label class="sub-toggle">
            <input type="checkbox" id="folderSubToggle" ${state.folderIncludeSub ? 'checked' : ''} />
            <span>包含子目录</span>
          </label>` : ''}
      </nav>`;
    const kidsHtml = directKids.length
      ? `<div class="subfolder-chips">${directKids.map((kid) => {
          const total = tree.totalCounts.get(kid.id) || 0;
          return `<button type="button" class="subfolder-chip" data-nav="folder:${escapeHtml(kid.id)}">📁 ${escapeHtml(kid.name)} <span class="nav-count">${total}</span></button>`;
        }).join('')}</div>`
      : '';
    folderMetaHtml = crumbHtml + kidsHtml;
  }

  $('stageScroll').innerHTML = `
    <div class="stage-inner">
      <div class="dash-head">
        <div>
          <div id="listCountLabel" class="dash-greeting">正在加载…</div>
          <h1>${escapeHtml(heading)}</h1>
        </div>
        <div class="dash-actions">
          <input id="listSearchInput" class="input" type="search" value="${escapeHtml(state.listQuery)}" placeholder="筛选标题、正文、标签或附件…" style="width:240px" />
          <select id="listSortSelect" class="select" style="width:auto">
            <option value="updatedAt" ${state.listSort === 'updatedAt' ? 'selected' : ''}>按最近更新</option>
            <option value="date" ${state.listSort === 'date' ? 'selected' : ''}>按记录日期</option>
          </select>
        </div>
      </div>
      ${folderMetaHtml}
      <div id="listRowsWrap"></div>
      <div id="listPagerWrap"></div>
    </div>`;

  updateListRowsOnly();

  $('listSearchInput')?.addEventListener('input', (e) => {
    state.listQuery = e.target.value;
    state.listPage = 1;
    updateListRowsOnly();
  });
  $('listSortSelect')?.addEventListener('change', (e) => {
    state.listSort = e.target.value;
    state.listPage = 1;
    updateListRowsOnly();
  });
  $('folderSubToggle')?.addEventListener('change', (e) => {
    state.folderIncludeSub = !!e.target.checked;
    state.listPage = 1;
    updateListRowsOnly();
  });
}

function refreshInspector(rec) {
  if (!rec) return;
  $('inspectorBody').innerHTML = renderInspectorHtml(rec, state);
  $('inspectorBody').querySelectorAll('[data-open-att]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const att = rec.attachments?.[Number(btn.dataset.openAtt)];
      if (!att) return;
      if (state.editingId === rec.id) {
        state.editingId = '';
        renderDocumentStage(rec);
      }
      openAttachmentIntoSlot({
        rec,
        att,
        slot: $('attViewerSlot'),
        triggerBtn: btn,
        state,
        destroyActivePdfReader,
        setActivePdfReader: (r) => { activePdfReader = r; },
        onToggleFullscreen: () => {
          const next = !state.sidebarCollapsed;
          setSidebarCollapsed(next);
          setInspectorOpen(!next);
        },
        onInspectorRefresh: () => refreshInspector(rec),
        onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt),
        showToast
      });
    });
  });

  $('unlockAllImgsBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '正在批量解密配图…';
    const count = await decryptAllRecordImages(rec, state, () => refreshInspector(rec), showToast);
    if (count > 0) {
      showToast(`已一次性本地解密 ${count} 张配图`);
      // Re-hydrate visible Markdown views if any placeholder remained
      for (const id of ['mdRenderTarget', 'attMdBody']) {
        const el = $(id);
        if (el) {
          hydrateMarkdownResources(el, {
            ownerRecord: rec,
            state,
            onUnlocked: () => refreshInspector(rec),
            onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt)
          });
        }
      }
    }
    refreshInspector(rec);
  });
}

function navigateToLinkedMd(targetRec, targetAtt) {
  if (!targetRec) return;
  if (targetRec.id !== state.activeTabId) {
    openRecordTab(targetRec.id, false);
  }
  if (targetAtt) {
    setTimeout(() => {
      const slot = $('attViewerSlot');
      if (!slot) return;
      openAttachmentIntoSlot({
        rec: targetRec,
        att: targetAtt,
        slot,
        triggerBtn: null,
        state,
        destroyActivePdfReader,
        setActivePdfReader: (r) => { activePdfReader = r; },
        onToggleFullscreen: () => {
          const next = !state.sidebarCollapsed;
          setSidebarCollapsed(next);
          setInspectorOpen(!next);
        },
        onInspectorRefresh: () => refreshInspector(targetRec),
        onNavigateMd: (r2, a2) => navigateToLinkedMd(r2, a2),
        showToast
      });
    }, 30);
  }
}

function renderDocumentStage(rec) {
  const isEditing = state.editingId === rec.id;
  const folderOptions = renderFolderOptionsHtml(state.folders, rec.folderId || '');

  if (isEditing) {
    $('stageScroll').innerHTML = `
      <div class="stage-inner">
        <div class="doc-toolbar">
          <div class="doc-toolbar-left">
            <select id="editType" class="select">
              ${Object.entries(TYPE_META).map(([k, m]) => `<option value="${k}" ${rec.type === k ? 'selected' : ''}>${m.label}</option>`).join('')}
            </select>
            <input id="editStatus" class="input" value="${escapeHtml(rec.status || '进行中')}" style="width:110px;padding:5px 9px;font-size:0.8rem" maxlength="30" />
            <select id="editFolder" class="select">${folderOptions}</select>
          </div>
          <div class="doc-toolbar-right">
            <span id="autoSaveNote" class="autosave-note">${escapeHtml(state.autoSaveState || '停顿 3 秒自动加密保存')}</span>
            <button id="toggleSplitBtn" type="button" class="btn btn-secondary">${state.splitPreview ? '切为纯写' : '开启分屏预览'}</button>
            <button id="saveNowBtn" type="button" class="btn btn-primary">立即保存并完成</button>
          </div>
        </div>

        <div class="field">
          <input id="editTitle" class="input" value="${escapeHtml(rec.title)}" maxlength="240" placeholder="记录标题" style="font-size:1.15rem;font-weight:700" />
        </div>
        <div class="field">
          <input id="editTags" class="input" value="${escapeHtml((rec.tags || []).join(', '))}" placeholder="标签（逗号分隔，如：模拟IC, 噪声分析）" />
        </div>

        <div class="editor-bar">
          <div class="editor-tools">
            <button type="button" class="tool-btn" data-md-insert="## ">H2</button>
            <button type="button" class="tool-btn" data-md-wrap="**">加粗</button>
            <button type="button" class="tool-btn" data-md-wrap="$">行内公式</button>
            <button type="button" class="tool-btn" data-md-insert="\n$$\n\n$$\n">公式块</button>
            <button type="button" class="tool-btn" data-md-insert="\n- [ ] ">待办</button>
            <button type="button" class="tool-btn" data-md-insert="\n> ">引用</button>
            <button type="button" class="tool-btn" data-md-insert="\n\`\`\`\n\n\`\`\`\n">代码块</button>
          </div>
          <span style="font-size:0.75rem;color:var(--muted)">Markdown + KaTeX 实时渲染</span>
        </div>

        <div class="split-editor ${state.splitPreview ? '' : 'write-only'}">
          <textarea id="editBody" class="textarea" placeholder="在此输入 Markdown 正文与公式…">${escapeHtml(rec.body || '')}</textarea>
          ${state.splitPreview ? '<div id="livePreview" class="split-preview md-body"></div>' : ''}
        </div>
      </div>`;

    const bodyInput = $('editBody');
    const previewEl = $('livePreview');
    const syncPreview = () => {
      if (!previewEl) return;
      renderMarkdownInto(previewEl, bodyInput.value);
      hydrateMarkdownResources(previewEl, { ownerRecord: rec, state, onUnlocked: () => refreshInspector(rec) });
    };
    syncPreview();

    const scheduleAutoSave = () => {
      syncPreview();
      clearTimeout(autoSaveTimer);
      state.autoSaveState = '有未保存修改…';
      if ($('autoSaveNote')) $('autoSaveNote').textContent = state.autoSaveState;
      autoSaveTimer = setTimeout(() => persistEditor(rec, false), 3000);
    };

    ['editTitle', 'editStatus', 'editTags', 'editBody'].forEach((id) => {
      $(id)?.addEventListener('input', scheduleAutoSave);
    });
    ['editType', 'editFolder'].forEach((id) => {
      $(id)?.addEventListener('change', scheduleAutoSave);
    });

    $('toggleSplitBtn')?.addEventListener('click', () => {
      rec.title = $('editTitle').value;
      rec.body = $('editBody').value;
      state.splitPreview = !state.splitPreview;
      renderDocumentStage(rec);
    });
    $('saveNowBtn')?.addEventListener('click', () => persistEditor(rec, true));

    document.querySelectorAll('[data-md-insert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const start = bodyInput.selectionStart;
        const val = bodyInput.value;
        const ins = btn.dataset.mdInsert;
        bodyInput.value = val.slice(0, start) + ins + val.slice(bodyInput.selectionEnd);
        bodyInput.focus();
        bodyInput.setSelectionRange(start + ins.length, start + ins.length);
        scheduleAutoSave();
      });
    });
    document.querySelectorAll('[data-md-wrap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = bodyInput.selectionStart;
        const e = bodyInput.selectionEnd;
        const w = btn.dataset.mdWrap;
        const sel = bodyInput.value.slice(s, e) || '内容';
        bodyInput.value = bodyInput.value.slice(0, s) + w + sel + w + bodyInput.value.slice(e);
        bodyInput.focus();
        bodyInput.setSelectionRange(s + w.length, s + w.length + sel.length);
        scheduleAutoSave();
      });
    });
    return;
  }

  const meta = TYPE_META[rec.type] || { short: rec.type, color: 'var(--muted)' };
  const folderTrail = rec.folderId ? getFolderTrail(state.folders, rec.folderId) : [];
  $('stageScroll').innerHTML = `
    <div class="stage-inner">
      <div class="doc-toolbar">
        <div class="doc-toolbar-left">
          <span class="pill" style="display:inline-flex;align-items:center;gap:6px"><i class="type-dot" style="background:${meta.color}"></i>${escapeHtml(meta.short)}</span>
          <select id="quickStatusSelect" class="select" aria-label="快捷切换状态">
            ${['进行中', '精读中', '待解决', '已记录', '已完成'].map((s) => `<option value="${s}" ${rec.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            ${!['进行中', '精读中', '待解决', '已记录', '已完成'].includes(rec.status) && rec.status ? `<option value="${escapeHtml(rec.status)}" selected>${escapeHtml(rec.status)}</option>` : ''}
          </select>
          <select id="quickFolderSelect" class="select" aria-label="快捷切换目录">${folderOptions}</select>
        </div>
        <div class="doc-toolbar-right">
          <button id="enterEditBtn" type="button" class="btn btn-primary">分屏编辑</button>
          <button id="deleteRecBtn" type="button" class="btn btn-danger">删除</button>
        </div>
      </div>

      <article class="doc-read-wrap">
        <h1 class="doc-title">${escapeHtml(rec.title)}</h1>
        <div id="docMetaBar" class="doc-meta">
          <span>更新：${escapeHtml(formatShortDate(rec.updatedAt || rec.date))}</span>
          ${rec.author ? `<span>作者：${escapeHtml(rec.author)}</span>` : ''}
          ${folderTrail.length ? `<span>目录：${escapeHtml(folderTrail.map((f) => f.name).join(' › '))}</span>` : ''}
          ${(rec.tags || []).map((t) => `<span class="pill">#${escapeHtml(t)}</span>`).join('')}
        </div>
        <div id="mdRenderTarget" class="md-body"></div>
        <div id="attViewerSlot"></div>
      </article>
    </div>`;

  const mdTarget = $('mdRenderTarget');
  const firstMdAtt = (rec.attachments || []).find((a) => /\.(md|markdown)$/i.test(a?.name || '') || /markdown/i.test(a?.mime || ''));
  if (rec.body && rec.body.trim()) {
    renderMarkdownInto(mdTarget, rec.body);
    hydrateMarkdownResources(mdTarget, {
      ownerRecord: rec,
      ownerSourcePath: firstMdAtt?.sourcePath || '',
      state,
      onUnlocked: (n) => {
        refreshInspector(rec);
        showToast(`已自动联动解锁正文内 ${n} 张嵌套配图`);
      },
      onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt)
    });
  } else if (rec.bodyHtml) {
    renderMarkdownInto(mdTarget, extractSafeHtmlText(rec.bodyHtml));
  } else {
    mdTarget.innerHTML = '<p style="color:var(--muted)">（暂无文字正文，可点击右上角「分屏编辑」补充，或在右侧抽屉按需解密预览附件。）</p>';
  }

  const getLatestRec = () => state.records.find((r) => r.id === rec.id) || rec;
  $('enterEditBtn')?.addEventListener('click', () => { state.editingId = rec.id; renderAll(); });
  $('deleteRecBtn')?.addEventListener('click', () => {
    const cur = getLatestRec();
    state.pendingDeleteId = cur.id;
    $('deleteModalText').textContent = `确定要删除「${cur.title}」吗？删除墓碑将加密同步至私有云与其他设备。`;
    $('deleteModal').hidden = false;
  });
  $('quickStatusSelect')?.addEventListener('change', async (e) => {
    const next = structuredClone(getLatestRec());
    next.status = e.target.value;
    await quickPushRecord(next, `状态已更新为「${next.status}」`);
  });
  $('quickFolderSelect')?.addEventListener('change', async (e) => {
    const next = structuredClone(getLatestRec());
    if (e.target.value) next.folderId = e.target.value;
    else delete next.folderId;
    await quickPushRecord(next, '目录已更新并同步');
  });
}

function mergeDeltaIntoState(inc, excludeRecordId = '') {
  if (!inc) return { changed: false, activeDeleted: false };
  let changed = false;
  let activeDeleted = false;
  if (Array.isArray(inc.folders) && inc.folders.length) { state.folders = inc.folders; changed = true; }
  if (inc.reading && Object.keys(inc.reading).length) { state.reading = { ...state.reading, ...inc.reading }; changed = true; }
  for (const r of inc.records || []) {
    if (!r?.id || r.id === excludeRecordId) continue;
    const idx = state.records.findIndex((x) => x.id === r.id);
    if (idx >= 0) state.records[idx] = r;
    else state.records.unshift(r);
    changed = true;
  }
  for (const t of inc.tombstones || []) {
    const before = state.records.length;
    state.records = state.records.filter((r) => r.id !== t.id);
    if (state.records.length !== before) {
      state.openTabs = state.openTabs.filter((id) => id !== t.id);
      if (state.activeTabId === t.id) { state.activeTabId = 'home'; activeDeleted = true; }
      changed = true;
    }
  }
  for (const [k, v] of inc.annotations || []) { state.annotations.set(k, v); changed = true; }
  for (const [k, v] of inc.mdAnnotations || []) { state.mdAnnotations.set(k, v); changed = true; }
  return { changed, activeDeleted };
}

async function quickPushRecord(updated, successMsg) {
  try {
    delete updated._isDraft;
    const { record, delta } = await state.client.pushRecord(updated);
    const idx = state.records.findIndex((r) => r.id === record.id);
    if (idx >= 0) state.records[idx] = record;
    mergeDeltaIntoState(delta, record.id);
    renderChrome();
    const metaBar = $('docMetaBar');
    if (metaBar && state.activeTabId === record.id) {
      const trail = record.folderId ? getFolderTrail(state.folders, record.folderId) : [];
      metaBar.innerHTML = `
        <span>更新：${escapeHtml(formatShortDate(record.updatedAt || record.date))}</span>
        ${record.author ? `<span>作者：${escapeHtml(record.author)}</span>` : ''}
        ${trail.length ? `<span>目录：${escapeHtml(trail.map((f) => f.name).join(' › '))}</span>` : ''}
        ${(record.tags || []).map((t) => `<span class="pill">#${escapeHtml(t)}</span>`).join('')}`;
    }
    showToast(successMsg);
  } catch (err) {
    showToast(err?.message || '同步更新失败');
  }
}

async function persistEditor(originalRec, exitAfter) {
  clearTimeout(autoSaveTimer);
  const title = $('editTitle')?.value.trim();
  if (!title) { if (exitAfter) showToast('标题不能为空'); return; }
  const noteEl = $('autoSaveNote');
  if (noteEl) noteEl.textContent = '正在加密同步…';
  try {
    const latestRec = state.records.find((r) => r.id === originalRec.id) || originalRec;
    const updated = structuredClone(latestRec);
    delete updated._isDraft;
    updated.title = title;
    updated.type = $('editType')?.value || updated.type || 'journal';
    updated.status = $('editStatus')?.value.trim() || '进行中';
    const fld = $('editFolder')?.value || '';
    if (fld) updated.folderId = fld;
    else delete updated.folderId;
    updated.tags = ($('editTags')?.value || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean).slice(0, 30);
    updated.body = $('editBody')?.value ?? '';
    delete updated.bodyHtml;

    const { record, delta } = await state.client.pushRecord(updated);
    const idx = state.records.findIndex((r) => r.id === record.id);
    if (idx >= 0) state.records[idx] = record;
    else state.records.unshift(record);
    mergeDeltaIntoState(delta, record.id);

    state.autoSaveState = '已加密同步 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (noteEl) noteEl.textContent = state.autoSaveState;
    if (exitAfter) {
      state.editingId = '';
      renderAll();
      showToast('已加密并推送至私有云');
    } else {
      renderChrome();
    }
  } catch (err) {
    if (noteEl) noteEl.textContent = '自动保存失败，请点击立即保存重试';
    if (exitAfter) showToast(err?.message || '保存同步失败');
  }
}

function renderAll() {
  abortActivePreview();
  destroyActivePdfReader();
  renderChrome();
  const isDocTab = state.activeTabId !== 'home' && state.activeTabId !== 'list';
  const activeRec = isDocTab ? state.records.find((r) => r.id === state.activeTabId) : null;

  $('toggleInspectorBtn').hidden = !activeRec;
  syncInspectorDom();

  if (activeRec) {
    renderDocumentStage(activeRec);
    refreshInspector(activeRec);
  } else if (state.activeTabId === 'list') {
    renderListStage();
  } else {
    state.activeTabId = 'home';
    $('stageScroll').innerHTML = renderDashboardHtml(state);
    $('dashSearchInput')?.addEventListener('input', (e) => {
      state.dashQuery = e.target.value;
      const wrap = $('dashRowsWrap');
      if (wrap) wrap.innerHTML = renderRecordRowsHtml(filterDashRecords(state));
    });
  }
  updateStoredActiveTab();
}

function createNewRecord(type = 'journal') {
  const today = new Date().toISOString().slice(0, 10);
  const draft = {
    id: 'web-' + crypto.randomUUID().slice(0, 12),
    type,
    title: type === 'issue' ? '未命名课题问题' : (type === 'plan' ? '未命名阶段计划' : '未命名网页笔记'),
    status: type === 'issue' ? '待解决' : '进行中',
    date: today,
    updatedAt: new Date().toISOString(),
    tags: [],
    body: '',
    attachments: [],
    syncMeta: { rev: 0, deviceId: state.client?.deviceId || 'web' },
    _isDraft: true
  };
  state.records.unshift(draft);
  openRecordTab(draft.id, true);
}

async function applyIncrementalSync() {
  if (!state.client) return;
  try {
    const inc = await state.client.pullIncremental();
    const { changed, activeDeleted } = mergeDeltaIntoState(inc);
    if (changed) {
      if ((state.editingId || activePdfReader || state.activeAttKey) && !activeDeleted) {
        renderChrome();
        showToast('后台已同步远端变更（未打断当前阅读/编辑）');
      } else {
        renderAll();
        showToast('已通过实时同步更新远端变更');
      }
    }
  } catch {}
}

async function bootSession(client, opts = {}) {
  const result = await client.connectAndPull();
  state.client = client;
  state.status = result.status;
  state.profileId = result.profileId;
  state.topics = result.topics;
  state.folders = result.folders;
  state.reading = result.reading || {};
  state.records = result.records;
  state.annotations = result.annotations || new Map();
  state.mdAnnotations = result.mdAnnotations || new Map();
  state.activeTabId = 'home';
  state.openTabs = [];
  state.editingId = '';
  state.activeAttKey = '';
  state.listPage = 1;
  state.expandedFolders = new Set();

  // Restore previously viewed record/list tab when reloading within 60-min session
  if (opts.restoreTabId && opts.restoreTabId !== 'home') {
    if (opts.restoreTabId === 'list') {
      state.openTabs = ['list'];
      state.activeTabId = 'list';
    } else if (state.records.some((r) => r.id === opts.restoreTabId)) {
      state.openTabs = [opts.restoreTabId];
      state.activeTabId = opts.restoreTabId;
    }
  }

  const resolvedExpiresAt = opts.expiresAt || client.sessionExpiresAt || (Date.now() + SESSION_TTL_MS);
  saveActiveSession(client, resolvedExpiresAt);

  $('unlockScreen').hidden = true;
  $('appShell').hidden = false;
  setSidebarCollapsed(window.innerWidth <= 780);
  state.inspectorOpen = window.innerWidth > 1040;
  renderAll();

  client.connectEvents(
    () => applyIncrementalSync(),
    (mode) => {
      $('sseDot').classList.toggle('live', mode === 'live');
      if (mode === 'auth_expired') {
        $('sseLabel').textContent = '会话已过期（请重新登录）';
        showToast('网页端 3 小时会话已过期，请点击右上角锁屏重新登录');
      } else {
        $('sseLabel').textContent = mode === 'live' ? '实时同步已连接' : '已同步';
      }
    }
  );
  const minsLeft = Math.max(1, Math.round((resolvedExpiresAt - Date.now()) / 60000));
  showToast(opts.restored
    ? `已自动恢复会话（剩余 ${minsLeft} 分钟免密）· 共 ${getNormalRecords(state.records).length} 条记录`
    : `已解锁私人工作台（网页端 3 小时有效）· 共 ${getNormalRecords(state.records).length} 条记录`);
}

async function lockAndWipe() {
  clearTimeout(autoSaveTimer);
  closeAllModals();
  abortActivePreview(true);
  destroyActivePdfReader();
  clearStoredSession();
  if (state.client?.logout) await state.client.logout();
  revokeAllBlobUrls();
  clearMasterKeys();
  await wipeBlobCache();
  state.client = null;
  state.records = [];
  state.folders = [];
  state.openTabs = [];
  state.activeTabId = 'home';
  state.editingId = '';
  if ($('passwordInput')) $('passwordInput').value = '';
  if ($('tokenInput')) $('tokenInput').value = '';
  if ($('passInput')) $('passInput').value = '';
  $('appShell').hidden = true;
  $('unlockScreen').hidden = false;
  showToast('已安全锁定并清空内存密钥与缓存');
}

function openSpotlight() {
  const modal = $('spotlightModal');
  const input = $('spotlightInput');
  const results = $('spotlightResults');
  modal.hidden = false;
  input.value = '';
  input.focus();

  let selectedIdx = 0;
  let currentHits = [];

  const highlightSelection = () => {
    const items = results.querySelectorAll('.spotlight-item');
    items.forEach((el, i) => {
      el.classList.toggle('is-selected', i === selectedIdx);
      if (i === selectedIdx) el.scrollIntoView({ block: 'nearest' });
    });
  };

  const renderHits = () => {
    const q = input.value.trim().toLowerCase();
    currentHits = getNormalRecords(state.records)
      .filter((r) => !q || (r.title + ' ' + r.body + ' ' + (r.tags || []).join(' ') + ' ' + (r.attachments || []).map((a) => a.name).join(' ')).toLowerCase().includes(q))
      .slice(0, 24);
    selectedIdx = 0;
    results.innerHTML = currentHits.length
      ? currentHits.map((r, idx) => `
          <button type="button" class="spotlight-item ${idx === 0 ? 'is-selected' : ''}" data-spot-id="${escapeHtml(r.id)}">
            <strong>${escapeHtml(r.title)}</strong>
            <span>${escapeHtml(TYPE_META[r.type]?.short || r.type)} · ${escapeHtml(formatShortDate(r.updatedAt || r.date))} · ${escapeHtml(plainExcerpt(r).slice(0, 64))}</span>
          </button>`).join('')
      : '<div style="padding:20px;text-align:center;color:var(--muted)">未找到匹配记录</div>';
  };
  input.oninput = renderHits;
  input.onkeydown = (e) => {
    if (!currentHits.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % currentHits.length;
      highlightSelection();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + currentHits.length) % currentHits.length;
      highlightSelection();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const hit = currentHits[selectedIdx];
      if (hit) {
        closeModal(modal);
        openRecordTab(hit.id, false);
      }
    }
  };
  renderHits();
}

function openStorageModal() {
  const st = state.status;
  if (!st) return;
  const info = normalizeStorageStats(st.storage);
  const devices = st.devices || [];
  const fmtCat = (bytes, count) => count ? `${formatBytes(bytes)} (${count})` : formatBytes(bytes);
  $('storageModalBody').innerHTML = `
    <div style="margin-bottom:14px">
      <div style="font-size:0.82rem;color:var(--muted);margin-bottom:4px">空间 ID：<code style="font-family:var(--font-mono)">${escapeHtml(state.profileId)}</code> · 游标 #${state.client?.cursor || st.cursor || 0}</div>
      <div style="font-size:1.1rem;font-weight:720">${formatBytes(info.used)} / ${formatBytes(info.quota)}（${info.blobCount || st.blobCount || 0} 个加密附件块）</div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:16px">
      <div class="device-row"><span>PDF 文献</span><strong>${fmtCat(info.cats.pdf, info.counts.pdf)}</strong></div>
      <div class="device-row"><span>视频 / 音频</span><strong>${fmtCat(info.cats.media, info.counts.media)}</strong></div>
      <div class="device-row"><span>图片</span><strong>${fmtCat(info.cats.image, info.counts.image)}</strong></div>
      <div class="device-row"><span>其他附件</span><strong>${fmtCat(info.cats.other, info.counts.other)}</strong></div>
    </div>
    <h4 style="margin:0 0 8px;font-size:0.88rem">已接入设备（${devices.length}）</h4>
    ${devices.map((d) => `
      <div class="device-row">
        <strong>${escapeHtml(d.deviceName || d.deviceId)}</strong>
        <span style="color:var(--muted);font-family:var(--font-mono)">${escapeHtml(formatShortDate(d.lastSeenAt))}</span>
      </div>`).join('') || '<div style="color:var(--muted);font-size:0.84rem">暂无设备记录</div>'}
  `;
  $('storageModal').hidden = false;
}

function wireEvents() {
  const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  const defaultUrl = localStorage.getItem('donote-web-sync-url') || (isLocal ? 'http://127.0.0.1:4318' : 'https://sync.donote.top');
  $('serverUrlInput').value = defaultUrl;
  $('tokenServerUrlInput').value = defaultUrl;
  $('usernameInput').value = localStorage.getItem('donote-web-username') || '';

  $('switchToTokenBtn').addEventListener('click', () => {
    $('unlockError').hidden = true;
    $('tokenServerUrlInput').value = $('serverUrlInput').value;
    $('accountLoginForm').hidden = true;
    $('tokenLoginForm').hidden = false;
  });
  $('switchToAccountBtn').addEventListener('click', () => {
    $('unlockError').hidden = true;
    $('serverUrlInput').value = $('tokenServerUrlInput').value;
    $('tokenLoginForm').hidden = true;
    $('accountLoginForm').hidden = false;
  });

  $('accountLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('unlockError');
    errEl.hidden = true;
    const baseUrl = normalizeBaseUrl($('serverUrlInput').value);
    const username = $('usernameInput').value.trim();
    const passphrase = $('passwordInput').value.trim();
    const profileId = $('profileIdInput').value.trim();
    const btn = $('accountSubmitBtn');
    btn.disabled = true;
    btn.textContent = '派生密钥并登录解密中…';
    try {
      localStorage.setItem('donote-web-sync-url', baseUrl);
      localStorage.setItem('donote-web-username', username);
      const client = await SyncClient.loginWithPassword({ baseUrl, username, passphrase, profileId });
      await bootSession(client);
    } catch (err) {
      errEl.textContent = err?.message || '登录失败，请检查账号密码及服务器状态。';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '登录并解锁工作台';
    }
  });

  $('tokenLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('unlockError');
    errEl.hidden = true;
    const baseUrl = normalizeBaseUrl($('tokenServerUrlInput').value);
    const token = $('tokenInput').value.trim();
    const passphrase = $('passInput').value.trim();
    const profileId = $('profileIdInput').value.trim();
    const btn = $('tokenSubmitBtn');
    btn.disabled = true;
    btn.textContent = '连接并本地解密中…';
    try {
      localStorage.setItem('donote-web-sync-url', baseUrl);
      const client = new SyncClient({ baseUrl, token, passphrase, profileId });
      await bootSession(client);
    } catch (err) {
      errEl.textContent = err?.message || '连接失败，请确认令牌与 CORS 配置。';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = '使用令牌连接并解锁';
    }
  });

  document.addEventListener('click', (e) => {
    const folderToggle = e.target.closest('[data-folder-toggle]');
    if (folderToggle) {
      e.stopPropagation();
      const fid = folderToggle.dataset.folderToggle;
      if (state.expandedFolders.has(fid)) state.expandedFolders.delete(fid);
      else state.expandedFolders.add(fid);
      renderChrome();
      return;
    }
    const pageBtn = e.target.closest('[data-page]');
    if (pageBtn && !pageBtn.disabled) {
      const targetPage = Number(pageBtn.dataset.page);
      if (Number.isFinite(targetPage) && targetPage >= 1) {
        state.listPage = targetPage;
        updateListRowsOnly();
        $('stageScroll')?.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    const closeTabBtn = e.target.closest('[data-close-tab]');
    if (closeTabBtn) {
      e.stopPropagation();
      closeTab(closeTabBtn.dataset.closeTab);
      return;
    }
    const tabPill = e.target.closest('[data-tab-id]');
    if (tabPill) {
      state.activeTabId = tabPill.dataset.tabId;
      state.editingId = '';
      state.activeAttKey = '';
      renderAll();
      return;
    }
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      const val = nav.dataset.nav;
      if (window.innerWidth <= 780) setSidebarCollapsed(true);
      if (val === 'home') { state.activeTabId = 'home'; state.editingId = ''; state.activeAttKey = ''; renderAll(); }
      else if (val.startsWith('type:')) openListView({ type: val.slice(5) });
      else if (val.startsWith('folder:')) openListView({ folder: val.slice(7) });
      return;
    }
    const openRec = e.target.closest('[data-open-rec]');
    if (openRec) { openRecordTab(openRec.dataset.openRec, false); return; }

    const quickNew = e.target.closest('[data-quick-new]');
    if (quickNew) {
      if (window.innerWidth <= 780) setSidebarCollapsed(true);
      createNewRecord(quickNew.dataset.quickNew);
      return;
    }

    const dashF = e.target.closest('[data-dash-filter]');
    if (dashF) {
      state.dashFilter = dashF.dataset.dashFilter;
      document.querySelectorAll('[data-dash-filter]').forEach((el) => el.classList.toggle('active', el.dataset.dashFilter === state.dashFilter));
      const wrap = $('dashRowsWrap');
      if (wrap) wrap.innerHTML = renderRecordRowsHtml(filterDashRecords(state));
      return;
    }

    const spotHit = e.target.closest('[data-spot-id]');
    if (spotHit) {
      $('spotlightModal').hidden = true;
      openRecordTab(spotHit.dataset.spotId, false);
    }
  });

  $('newNoteBtn').addEventListener('click', () => {
    if (window.innerWidth <= 780) setSidebarCollapsed(true);
    createNewRecord('journal');
  });
  $('collapseSidebarBtn').addEventListener('click', () => setSidebarCollapsed(true));
  $('expandSidebarBtn').addEventListener('click', () => setSidebarCollapsed(false));

  // Toggle Inspector WITHOUT calling renderAll() so active PDF / attachment preview stays intact!
  $('toggleInspectorBtn').addEventListener('click', () => {
    setInspectorOpen(!state.inspectorOpen);
  });
  $('closeInspectorBtn').addEventListener('click', () => {
    setInspectorOpen(false);
  });
  $('stageScroll').addEventListener('click', () => {
    if (window.innerWidth <= 780 && !state.sidebarCollapsed) setSidebarCollapsed(true);
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth <= 780 && !state.sidebarCollapsed) setSidebarCollapsed(true);
    if (window.innerWidth <= 1040 && state.inspectorOpen && !$('inspectorPane')?.classList.contains('mobile-open')) {
      state.inspectorOpen = false;
    }
    syncInspectorDom();
  });

  $('spotlightBtn').addEventListener('click', openSpotlight);
  $('storageWidget').addEventListener('click', openStorageModal);
  $('refreshSyncBtn').addEventListener('click', () => applyIncrementalSync().then(() => showToast('已完成增量对齐')));
  $('lockBtn').addEventListener('click', lockAndWipe);

  $('confirmDeleteBtn').addEventListener('click', async () => {
    const id = state.pendingDeleteId;
    if (!id || !state.client) return;
    $('confirmDeleteBtn').disabled = true;
    try {
      const { delta } = await state.client.deleteRecord(id);
      state.records = state.records.filter((r) => r.id !== id);
      state.openTabs = state.openTabs.filter((t) => t !== id);
      if (state.activeTabId === id) state.activeTabId = state.openTabs[state.openTabs.length - 1] || 'home';
      state.pendingDeleteId = '';
      mergeDeltaIntoState(delta);
      $('deleteModal').hidden = true;
      renderAll();
      showToast('已删除并同步墓碑至私有云');
    } catch (err) {
      showToast(err?.message || '删除同步失败');
    } finally {
      $('confirmDeleteBtn').disabled = false;
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.closest('.modal-backdrop')));
  });
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m) closeModal(m); });
  });

  document.addEventListener('keydown', (e) => {
    if (!state.client) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSpotlight();
    } else if (e.key === '[' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
      setSidebarCollapsed(!state.sidebarCollapsed);
    } else if (e.key === 'Escape') {
      closeAllModals();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.client && !state.client.isDemo) {
      applyIncrementalSync();
    }
  });

  if (new URLSearchParams(location.search).get('demo') === '1') {
    bootSession(createDemoClient());
    return;
  }

  // 3 小时内刷新页面自动免密恢复会话
  const cached = loadValidSession();
  if (cached) {
    const btn = $('accountSubmitBtn');
    const oldText = btn?.textContent || '登录并解锁工作台';
    if (btn) { btn.disabled = true; btn.textContent = '正在恢复 3 小时免密会话…'; }
    const client = new SyncClient({
      baseUrl: cached.baseUrl,
      token: cached.token,
      passphrase: cached.passphrase,
      profileId: cached.profileId || '',
      isWebSession: !!cached.isWebSession,
      sessionExpiresAt: Number(cached.expiresAt || 0)
    });
    bootSession(client, { restored: true, expiresAt: cached.expiresAt, restoreTabId: cached.activeTabId })
      .catch(() => {
        clearStoredSession();
        const errEl = $('unlockError');
        if (errEl) {
          errEl.textContent = '上次会话已失效，请重新输入账号密码解锁。';
          errEl.hidden = false;
        }
      })
      .finally(() => {
        if (btn) { btn.disabled = false; btn.textContent = oldText; }
      });
  }
}

initTheme();
wireEvents();
