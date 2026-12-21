/**
 * [INPUT]: 依赖 scripts/crypto.js、scripts/blob-cache.js、scripts/sync-client.js、scripts/session-store.js、scripts/doc-stage.js、scripts/att-preview.js 与 scripts/ui-views.js。
 * [OUTPUT]: 驱动 DoNote 私人网页端工作台启动、三端学者成长同步展示、三档语义色彩切换、多标签导航、嵌套目录树、分页列表与 SSE 实时增量同步。
 * [POS]: web/app v2 主应用协调入口，拆分后精简至 ~530 行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { clearMasterKeys } from './crypto.js';
import { wipeBlobCache } from './blob-cache.js';
import { abortActivePreview } from './att-preview.js';
import { clearDocAutoSaveTimer, clearEditDrafts, createDocumentController } from './doc-stage.js';
import { closeAllModals, closeModal, openSpotlight, openStorageModal } from './workspace-modals.js';
import {
  clearStoredSession,
  COLOR_CODING_KEY,
  COLOR_CODING_LABELS,
  formatSyncError,
  loadColorCodingMode,
  loadValidSession,
  nextColorCodingMode,
  normalizeStorageStats,
  saveActiveSession,
  SESSION_TTL_MS,
  updateStoredActiveTab
} from './session-store.js';
import { createDemoClient, normalizeBaseUrl, SyncClient } from './sync-client.js';
import {
  buildFolderTree,
  COMPOSITE_TYPE_LABELS,
  escapeHtml,
  filterDashRecords,
  formatBytes,
  getFolderDescendantIds,
  getFolderTrail,
  getNormalRecords,
  renderDashboardHtml,
  renderPaginationHtml,
  renderRecordRowsHtml,
  renderScholarCardHtml,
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
  scholarProfile: null,
  scholarUsage: null,
  scholarAchievements: null,
  records: [],
  annotations: new Map(),
  mdAnnotations: new Map(),

  activeTabId: 'home',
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

let activePdfReader = null;
const $ = (id) => document.getElementById(id);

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
  showToast._t = setTimeout(() => el.classList.remove('show'), 3200);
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

function initThemeAndColorCoding() {
  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('donote-web-theme', theme);
  };
  applyTheme(localStorage.getItem('donote-web-theme') || 'light');
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    });
  });

  const applyColorMode = (mode) => {
    document.documentElement.dataset.colorCoding = mode;
    try { localStorage.setItem(COLOR_CODING_KEY, mode); } catch {}
    const btn = $('colorModeBtn');
    if (btn) btn.textContent = COLOR_CODING_LABELS[mode] || COLOR_CODING_LABELS.balanced;
  };
  applyColorMode(loadColorCodingMode());
  $('colorModeBtn')?.addEventListener('click', () => {
    const next = nextColorCodingMode(document.documentElement.dataset.colorCoding || 'balanced');
    applyColorMode(next);
    showToast(`已切换语义色彩强度：${COLOR_CODING_LABELS[next]}`);
  });
}

function setSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = !!collapsed;
  $('appShell').classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  $('expandSidebarBtn').hidden = !state.sidebarCollapsed;
  if (!state.sidebarCollapsed && window.innerWidth <= 1040) setInspectorOpen(false);
}

function syncInspectorDom() {
  const pane = $('inspectorPane');
  if (!pane) return;
  const hasDoc = state.activeTabId !== 'home' && state.activeTabId !== 'list' && state.records.some((r) => r.id === state.activeTabId);
  const show = hasDoc && state.inspectorOpen;
  pane.hidden = !show;
  pane.classList.toggle('mobile-open', show && window.innerWidth <= 1040);
  if (show && window.innerWidth <= 780 && !state.sidebarCollapsed) setSidebarCollapsed(true);
}

function setInspectorOpen(open) {
  state.inspectorOpen = !!open;
  syncInspectorDom();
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
  const scholarMount = $('scholarCardMount');
  if (scholarMount) scholarMount.innerHTML = renderScholarCardHtml(state);
  updateStorageWidget();
}

function openRecordTab(recordId, startEditing = false) {
  if (!recordId) return;
  docCtrl.flushBeforeLeave();
  if (!state.openTabs.includes(recordId)) state.openTabs.push(recordId);
  state.activeTabId = recordId;
  state.editingId = startEditing ? recordId : '';
  state.autoSaveState = '';
  state.activeAttKey = '';
  renderAll();
}

function openListView({ type = 'all', folder = '' }) {
  docCtrl.flushBeforeLeave();
  if (state.filterType !== type || state.filterFolder !== folder) state.listQuery = '';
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
  if (state.editingId === tabId) docCtrl.flushBeforeLeave({ persist: !state.records.find((r) => r.id === tabId)?._isDraft });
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
  $('listSearchInput')?.addEventListener('input', (e) => { state.listQuery = e.target.value; state.listPage = 1; updateListRowsOnly(); });
  $('listSortSelect')?.addEventListener('change', (e) => { state.listSort = e.target.value; state.listPage = 1; updateListRowsOnly(); });
  $('folderSubToggle')?.addEventListener('change', (e) => { state.folderIncludeSub = !!e.target.checked; state.listPage = 1; updateListRowsOnly(); });
}

function mergeDeltaIntoState(inc, excludeRecordId = '') {
  if (!inc) return { changed: false, activeDeleted: false };
  let changed = false;
  let activeDeleted = false;
  if (Array.isArray(inc.folders) && inc.folders.length) { state.folders = inc.folders; changed = true; }
  if (inc.reading && Object.keys(inc.reading).length) { state.reading = { ...state.reading, ...inc.reading }; changed = true; }
  if (inc.profile) { state.scholarProfile = inc.profile; changed = true; }
  if (inc.usage) { state.scholarUsage = inc.usage; changed = true; }
  if (inc.achievements) { state.scholarAchievements = inc.achievements; changed = true; }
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

const docCtrl = createDocumentController({
  state,
  showToast,
  renderAll,
  renderChrome,
  openRecordTab,
  mergeDeltaIntoState,
  destroyActivePdfReader,
  setActivePdfReader: (r) => { activePdfReader = r; },
  setSidebarCollapsed,
  setInspectorOpen,
  toggleInspector: () => setInspectorOpen(!state.inspectorOpen)
});

function renderAll() {
  abortActivePreview();
  destroyActivePdfReader();
  renderChrome();
  const isDocTab = state.activeTabId !== 'home' && state.activeTabId !== 'list';
  const activeRec = isDocTab ? state.records.find((r) => r.id === state.activeTabId) : null;

  $('toggleInspectorBtn').hidden = !activeRec;
  const badgeEl = $('inspectorBadge');
  if (badgeEl) {
    const attCount = activeRec?.attachments?.length || 0;
    badgeEl.hidden = !activeRec || attCount === 0;
    badgeEl.textContent = String(attCount > 99 ? '99+' : attCount);
  }
  syncInspectorDom();

  if (activeRec) {
    docCtrl.renderDocumentStage(activeRec);
    docCtrl.refreshInspector(activeRec);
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
  updateStoredActiveTab(state.activeTabId);
}

function createNewRecord(type = 'journal') {
  docCtrl.flushBeforeLeave();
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
  } catch (err) {
    if (err?.noRetry) showToast(formatSyncError(err));
  }
}

async function bootSession(client, opts = {}) {
  const result = await client.connectAndPull();
  state.client = client;
  state.status = result.status;
  state.profileId = result.profileId;
  state.topics = result.topics;
  state.folders = result.folders;
  state.reading = result.reading || {};
  state.scholarProfile = result.profile || null;
  state.scholarUsage = result.usage || null;
  state.scholarAchievements = result.achievements || null;
  state.records = result.records;
  state.annotations = result.annotations || new Map();
  state.mdAnnotations = result.mdAnnotations || new Map();
  state.activeTabId = 'home';
  state.openTabs = [];
  state.editingId = '';
  state.activeAttKey = '';
  state.listPage = 1;
  state.expandedFolders = new Set();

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
  saveActiveSession(client, state.activeTabId, resolvedExpiresAt);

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
  docCtrl.flushBeforeLeave({ persist: false });
  clearEditDrafts();
  clearDocAutoSaveTimer();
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
  state.scholarProfile = null;
  state.scholarUsage = null;
  state.scholarAchievements = null;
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
      errEl.textContent = formatSyncError(err, '登录失败，请检查账号密码及服务器状态。');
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
      errEl.textContent = formatSyncError(err, '连接失败，请确认令牌与 CORS 配置。');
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
    if (closeTabBtn) { e.stopPropagation(); closeTab(closeTabBtn.dataset.closeTab); return; }
    const tabPill = e.target.closest('[data-tab-id]');
    if (tabPill) { docCtrl.flushBeforeLeave(); state.activeTabId = tabPill.dataset.tabId; state.editingId = ''; state.activeAttKey = ''; renderAll(); return; }
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      const val = nav.dataset.nav;
      if (window.innerWidth <= 780) setSidebarCollapsed(true);
      if (val === 'home') { docCtrl.flushBeforeLeave(); state.activeTabId = 'home'; state.editingId = ''; state.activeAttKey = ''; renderAll(); }
      else if (val.startsWith('type:')) openListView({ type: val.slice(5) });
      else if (val.startsWith('folder:')) openListView({ folder: val.slice(7) });
      return;
    }
    const openRec = e.target.closest('[data-open-rec]');
    if (openRec) { openRecordTab(openRec.dataset.openRec, false); return; }
    const quickNew = e.target.closest('[data-quick-new]');
    if (quickNew) { if (window.innerWidth <= 780) setSidebarCollapsed(true); createNewRecord(quickNew.dataset.quickNew); return; }
    const dashF = e.target.closest('[data-dash-filter]');
    if (dashF) {
      state.dashFilter = dashF.dataset.dashFilter;
      document.querySelectorAll('[data-dash-filter]').forEach((el) => el.classList.toggle('active', el.dataset.dashFilter === state.dashFilter));
      const wrap = $('dashRowsWrap');
      if (wrap) wrap.innerHTML = renderRecordRowsHtml(filterDashRecords(state));
      return;
    }
    const spotHit = e.target.closest('[data-spot-id]');
    if (spotHit) { $('spotlightModal').hidden = true; openRecordTab(spotHit.dataset.spotId, false); }
  });

  $('newNoteBtn').addEventListener('click', () => { if (window.innerWidth <= 780) setSidebarCollapsed(true); createNewRecord('journal'); });
  $('collapseSidebarBtn').addEventListener('click', () => setSidebarCollapsed(true));
  $('expandSidebarBtn').addEventListener('click', () => setSidebarCollapsed(false));
  $('toggleInspectorBtn').addEventListener('click', () => setInspectorOpen(!state.inspectorOpen));
  $('closeInspectorBtn').addEventListener('click', () => setInspectorOpen(false));
  $('stageScroll').addEventListener('click', () => { if (window.innerWidth <= 780 && !state.sidebarCollapsed) setSidebarCollapsed(true); });
  window.addEventListener('resize', () => {
    if (window.innerWidth <= 780 && !state.sidebarCollapsed) setSidebarCollapsed(true);
    if (window.innerWidth <= 1040 && state.inspectorOpen && !$('inspectorPane')?.classList.contains('mobile-open')) state.inspectorOpen = false;
    syncInspectorDom();
  });

  $('spotlightBtn').addEventListener('click', () => openSpotlight(state, openRecordTab));
  $('storageWidget').addEventListener('click', () => openStorageModal(state));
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
      showToast(formatSyncError(err, '删除同步失败'));
    } finally {
      $('confirmDeleteBtn').disabled = false;
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => btn.addEventListener('click', () => closeModal(btn.closest('.modal-backdrop'))));
  document.querySelectorAll('.modal-backdrop').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModal(m); }));
  document.addEventListener('keydown', (e) => {
    if (!state.client) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSpotlight(state, openRecordTab); }
    else if (e.key === '[' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) setSidebarCollapsed(!state.sidebarCollapsed);
    else if (e.key === 'Escape') closeAllModals();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.client && !state.client.isDemo) applyIncrementalSync();
  });

  if (new URLSearchParams(location.search).get('demo') === '1') {
    bootSession(createDemoClient());
    return;
  }

  const cached = loadValidSession();
  if (cached) {
    const btn = $('accountSubmitBtn');
    const oldText = btn?.textContent || '登录并解锁工作台';
    if (btn) { btn.disabled = true; btn.textContent = '正在恢复 3 小时免密会话…'; }
    const client = new SyncClient({
      baseUrl: cached.baseUrl, token: cached.token, passphrase: cached.passphrase,
      profileId: cached.profileId || '', isWebSession: !!cached.isWebSession, sessionExpiresAt: Number(cached.expiresAt || 0)
    });
    bootSession(client, { restored: true, expiresAt: cached.expiresAt, restoreTabId: cached.activeTabId })
      .catch(() => {
        clearStoredSession();
        const errEl = $('unlockError');
        if (errEl) { errEl.textContent = '上次会话已失效，请重新输入账号密码解锁。'; errEl.hidden = false; }
      })
      .finally(() => { if (btn) { btn.disabled = false; btn.textContent = oldText; } });
  }
}

initThemeAndColorCoding();
wireEvents();
