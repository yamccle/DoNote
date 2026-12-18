/**
 * [INPUT]: 协调 state.js、api.js、modal.js 与六大视图子模块，监听导航、主题、定时静默刷新与后台任务轮询。
 * [OUTPUT]: 驱动 DoNote Cloud Console 完整前端生命周期。
 * [POS]: tools/cloud-console/ui 主控路由入口。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, VIEW_TITLES, esc, state } from './state.js';
import { api, showToast, withButtonBusy } from './api.js';
import { askConfirm, openConnModal, wireGlobalModals } from './modal.js';
import { renderOverviewView, wireOverviewView } from './views/overview.js';
import { renderSecurityView, wireSecurityView } from './views/security.js';
import { renderDownloadsView, wireDownloadsView } from './views/downloads.js';
import { renderStorageView, wireStorageView } from './views/storage.js';
import { renderDeployView, wireDeployView } from './views/deploy.js';
import { closeLogStream, renderLogsView, wireLogsView } from './views/logs.js';

let jobPollTimer = null;
let autoRefreshTimer = null;

function setSidebarOpen(open) {
  const shell = $('appShell');
  const backdrop = $('sidebarBackdrop');
  shell.classList.toggle('sidebar-open', !!open);
  backdrop.hidden = !open;
}

function isUserEditingForm() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && !!el.closest('#stage');
}

function updateTopChrome() {
  $('pageTitle').textContent = VIEW_TITLES[state.view] || '总览仪表盘';
  document.querySelectorAll('#navList .nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === state.view);
  });

  const d = state.data;
  const dot = $('connDot');
  const pill = $('statusPill');
  if (state.loading && !d) {
    dot.className = 'dot';
    pill.className = 'pill';
    pill.textContent = '正在通过 SSH 采集…';
    return;
  }
  if (state.error || !d) {
    dot.className = 'dot err';
    pill.className = 'pill danger';
    pill.textContent = 'SSH 连接异常';
    return;
  }
  $('connHostLabel').textContent = d.connection.host;
  $('connMetaLabel').textContent = `${d.connection.user}@${d.connection.host} · ${d.latencyMs} ms`;
  const repoBadge = $('repoRootBadge');
  if (repoBadge && d.localRepoRoot) {
    repoBadge.hidden = false;
    repoBadge.textContent = `${d.isGitRepo ? 'Git' : '镜像'} · ${d.localRepoRoot}`;
    repoBadge.title = `当前发布源码目录：${d.localRepoRoot}`;
  }
  if (d.health?.ok) {
    dot.className = 'dot ok';
    pill.className = 'pill ok';
    pill.textContent = `● 同步服务正常 · ${d.latencyMs} ms`;
  } else {
    dot.className = 'dot err';
    pill.className = 'pill danger';
    pill.textContent = '● 同步服务未响应';
  }
  $('lastSyncLabel').textContent = '更新于 ' + new Date(d.checkedAt).toLocaleTimeString('zh-CN', { hour12: false });
}

function updateJobBanner() {
  const banner = $('globalJobBanner');
  const job = state.activeUploadJob;
  if (!job || job.status !== 'uploading' || state.view === 'downloads') {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.innerHTML = `
    <span>后台上传进行中：${esc(job.message)}</span>
    <button type="button" class="btn btn-secondary btn-sm" id="jumpToDownloadsBtn">查看上传进度</button>`;
  $('jumpToDownloadsBtn')?.addEventListener('click', () => {
    state.view = 'downloads';
    renderStage();
  });
}

function startJobPolling(jobId) {
  clearTimeout(jobPollTimer);
  const poll = async () => {
    try {
      const st = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
      state.activeUploadJob = st.job;
      updateJobBanner();
      if (state.view === 'downloads') renderStage();
      if (st.job.status === 'done') {
        showToast(st.job.message);
        await refreshOverview({ force: true });
      } else if (st.job.status === 'error') {
        showToast(st.job.message);
      } else {
        jobPollTimer = setTimeout(poll, 800);
      }
    } catch (err) {
      if (state.activeUploadJob) {
        state.activeUploadJob.status = 'error';
        state.activeUploadJob.message = err.message;
      }
      updateJobBanner();
      if (state.view === 'downloads') renderStage();
    }
  };
  jobPollTimer = setTimeout(poll, 600);
}

const ctx = {
  renderStage,
  refreshOverview,
  updateJobBanner,
  startJobPolling
};

function renderStage() {
  updateTopChrome();
  updateJobBanner();
  if (state.view !== 'logs') closeLogStream();

  if (!state.data && state.error) {
    $('stage').innerHTML = `
      <div class="stage-inner">
        <div class="card">
          <h2 class="card-title" style="color:var(--danger)">无法连接到服务器</h2>
          <p class="card-sub" style="margin-bottom:14px">${esc(state.error)}</p>
          <div class="row-actions">
            <button type="button" id="retryBtn" class="btn btn-primary">重试连接</button>
            <button type="button" id="editConnFromErrBtn" class="btn btn-secondary">检查 SSH 主机配置</button>
          </div>
        </div>
      </div>`;
    $('retryBtn')?.addEventListener('click', () => refreshOverview({ force: true }));
    $('editConnFromErrBtn')?.addEventListener('click', openConnModal);
    return;
  }

  if (!state.data) {
    $('stage').innerHTML = '<div class="stage-inner"><div class="card">正在通过免密 SSH 采集阿里云服务器状态…</div></div>';
    return;
  }

  const d = state.data;
  if (state.view === 'overview') {
    $('stage').innerHTML = renderOverviewView(d);
    wireOverviewView(ctx);
  } else if (state.view === 'security') {
    $('stage').innerHTML = renderSecurityView(d);
    wireSecurityView(ctx);
  } else if (state.view === 'downloads') {
    $('stage').innerHTML = renderDownloadsView(d);
    wireDownloadsView(ctx);
  } else if (state.view === 'storage') {
    $('stage').innerHTML = renderStorageView(d);
    wireStorageView(ctx);
  } else if (state.view === 'deploy') {
    $('stage').innerHTML = renderDeployView(d);
    wireDeployView(ctx);
  } else if (state.view === 'logs') {
    $('stage').innerHTML = renderLogsView(d);
    wireLogsView(ctx);
  }
}

async function refreshOverview({ silent = false, force = false } = {}) {
  if (silent && (state.loading || isUserEditingForm() || state.view === 'logs')) return;
  state.loading = true;
  if (!silent) state.error = '';
  updateTopChrome();
  try {
    state.data = await api('/api/overview');
    state.error = '';
    const running = (state.data.activeJobs || []).find((j) => j.status === 'uploading');
    if (running && (!state.activeUploadJob || state.activeUploadJob.id !== running.id)) {
      state.activeUploadJob = running;
      startJobPolling(running.id);
    }
  } catch (err) {
    if (!silent || !state.data) state.error = err.message;
  } finally {
    state.loading = false;
    if (force || !silent || (!isUserEditingForm() && state.view !== 'logs')) {
      renderStage();
    } else {
      updateTopChrome();
    }
  }
}

function toggleTheme() {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  try { localStorage.setItem('donote-console-theme', next); } catch {}
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
}

function init() {
  $('navList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    state.view = btn.dataset.view;
    setSidebarOpen(false);
    renderStage();
  });

  $('menuToggleBtn')?.addEventListener('click', () => {
    setSidebarOpen(!$('appShell').classList.contains('sidebar-open'));
  });
  $('sidebarBackdrop')?.addEventListener('click', () => setSidebarOpen(false));

  $('refreshBtn').addEventListener('click', () => {
    withButtonBusy($('refreshBtn'), '刷新中…', () => refreshOverview({ force: true }));
  });

  $('themeBtn').addEventListener('click', toggleTheme);
  $('openConnModalBtn').addEventListener('click', () => { setSidebarOpen(false); openConnModal(); });

  $('autoRefreshChk')?.addEventListener('change', (e) => {
    state.autoRefresh = !!e.target.checked;
    clearInterval(autoRefreshTimer);
    if (state.autoRefresh) {
      autoRefreshTimer = setInterval(() => refreshOverview({ silent: true }), 30000);
      showToast('已开启 30 秒静默自动刷新');
    } else {
      showToast('已关闭自动刷新');
    }
  });

  $('shutdownBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('退出本地控制台服务', '确认关闭后台运行的 DoNote Cloud Console 进程吗？不会影响阿里云服务器上的任何容器。', '安全退出', true)) return;
    try {
      await api('/api/system/shutdown', { method: 'POST', body: '{}' });
      showToast('本地控制台服务已安全关闭，可直接关闭此窗口');
      setTimeout(() => { try { window.close(); } catch {} }, 400);
    } catch (err) {
      showToast(err.message);
    }
  });

  wireGlobalModals(() => refreshOverview({ force: true }));
  refreshOverview({ force: true });
}

init();
