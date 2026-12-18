/**
 * [INPUT]: 通过 EventSource 订阅 /api/logs/stream 实时容器日志，并读取 state.data.audit 审计事件列表。
 * [OUTPUT]: 渲染实时日志流与审计记录双 Tab 视图，监听 event: closed 彻底阻止未启动容器重连风暴。
 * [POS]: tools/cloud-console/ui/views 日志审计与快照模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtLocalTime, state } from '../state.js';
import { CONSOLE_TOKEN, api, showToast, withButtonBusy } from '../api.js';

export function closeLogStream() {
  if (state.logEs) {
    state.logClosedIntentionally = true;
    try { state.logEs.close(); } catch {}
    state.logEs = null;
  }
}

export function renderLogLines() {
  const term = $('logTerminal');
  if (!term) return;
  const q = state.logFilter.trim().toLowerCase();
  const filtered = q ? state.logLines.filter((l) => l.toLowerCase().includes(q)) : state.logLines;
  term.textContent = filtered.length ? filtered.join('\n') : '（暂无匹配日志）';
  if (state.logAutoScroll) term.scrollTop = term.scrollHeight;
}

export function connectLogStream() {
  closeLogStream();
  state.logLines = [];
  state.logClosedIntentionally = false;
  renderLogLines();

  const url = `/api/logs/stream?container=${encodeURIComponent(state.logContainer)}&tail=150&token=${encodeURIComponent(CONSOLE_TOKEN)}`;
  const es = new EventSource(url);
  state.logEs = es;

  es.onmessage = (ev) => {
    try { state.logLines.push(JSON.parse(ev.data)); } catch { state.logLines.push(ev.data); }
    if (state.logLines.length > 1000) state.logLines.splice(0, state.logLines.length - 1000);
    renderLogLines();
  };

  // 关键修复：服务端流正常结束（例如目标容器尚未启动）时主动关闭 EventSource，彻底杜绝 3s 无限重连 SSH 风暴
  es.addEventListener('closed', () => {
    state.logClosedIntentionally = true;
    try { es.close(); } catch {}
    if (state.logEs === es) state.logEs = null;
    state.logLines.push(`[提示] 容器 ${state.logContainer} 日志流已结束（若尚未启动，启动后可点击「重新拉取日志」）。`);
    renderLogLines();
  });

  es.onerror = () => {
    if (state.logClosedIntentionally) return;
    state.logClosedIntentionally = true;
    try { es.close(); } catch {}
    if (state.logEs === es) state.logEs = null;
    state.logLines.push('[提示] 日志流连接中断，已停止自动重连；可点击「重新拉取日志」手动恢复。');
    renderLogLines();
  };
}

export function renderLogsView(d) {
  const audit = d.audit || [];
  return `
    <div class="stage-inner">
      <div class="card">
        <div class="logs-toolbar">
          <div class="logs-toolbar-group">
            <div class="tab-bar" role="tablist">
              <button type="button" class="tab-btn ${state.logTab === 'stream' ? 'active' : ''}" data-log-tab="stream">实时容器日志</button>
              <button type="button" class="tab-btn ${state.logTab === 'maintenance' ? 'active' : ''}" data-log-tab="maintenance">巡检与备份日志</button>
              <button type="button" class="tab-btn ${state.logTab === 'audit' ? 'active' : ''}" data-log-tab="audit">同步审计记录（${audit.length}）</button>
            </div>
            ${state.logTab === 'stream' ? `
              <select id="logContainerSel" class="select" style="width:auto">
                <option value="donote-sync" ${state.logContainer === 'donote-sync' ? 'selected' : ''}>donote-sync（同步主服务）</option>
                <option value="donote-caddy" ${state.logContainer === 'donote-caddy' ? 'selected' : ''}>donote-caddy（HTTPS 网关）</option>
              </select>
              <input id="logFilterInput" class="input" type="search" value="${esc(state.logFilter)}" placeholder="关键词过滤（如 401 / 429 / login）…" style="width:200px" />
              <label class="auto-refresh-toggle" title="新日志到达时自动滚到底部"><input id="logAutoScrollChk" type="checkbox" ${state.logAutoScroll ? 'checked' : ''} /><span>自动滚底</span></label>
              <button type="button" id="clearLogBtn" class="btn btn-secondary btn-sm">清空</button>
              <button type="button" id="exportLogBtn" class="btn btn-secondary btn-sm">导出 .log</button>
              <button type="button" id="reconnectLogBtn" class="btn btn-secondary btn-sm">重连</button>
            ` : (state.logTab === 'maintenance' ? '<button type="button" id="refreshMaintLogsBtn" class="btn btn-secondary btn-sm">刷新巡检日志</button>' : '')}
          </div>
          <div class="row-actions">
            <a id="downloadSqliteLink" class="btn btn-secondary" href="/api/snapshot/sqlite?token=${encodeURIComponent(CONSOLE_TOKEN)}">下载最新 state.sqlite</a>
            <a id="downloadStateLink" class="btn btn-primary" href="/api/snapshot/state?token=${encodeURIComponent(CONSOLE_TOKEN)}">下载 state.json 索引</a>
          </div>
        </div>

        ${state.logTab === 'stream' ? `
          <pre id="logTerminal" class="terminal">正在连接实时日志流…</pre>
        ` : (state.logTab === 'maintenance' ? `
          <pre id="maintLogTerminal" class="terminal">${esc(state.maintLogs || (state.maintLoading ? '正在拉取 donote-maintenance.service 巡检与备份日志…' : '（暂无巡检日志）'))}</pre>
        ` : `
          <div class="table-wrap">
            <table class="audit-table">
              <thead><tr><th>本地时间</th><th>主体</th><th>动作</th><th>详情</th></tr></thead>
              <tbody>
                ${audit.map((ev) => `
                  <tr>
                    <td class="mono nowrap">${esc(fmtLocalTime(ev.at, true))}</td>
                    <td class="mono">${esc(ev.actor || '—')}</td>
                    <td><span class="pill">${esc(ev.action || '—')}</span></td>
                    <td class="mono" style="overflow-wrap:anywhere">${esc(typeof ev.detail === 'string' ? ev.detail : JSON.stringify(ev.detail ?? ''))}</td>
                  </tr>`).join('') || '<tr><td colspan="4" class="stat-sub">暂无审计事件记录</td></tr>'}
              </tbody>
            </table>
          </div>
        `)}
      </div>
    </div>`;
}

export function wireLogsView(ctx) {
  const loadMaintLogs = async (btn = null) => {
    const run = async () => {
      state.maintLoading = true;
      try {
        const res = await api('/api/maintenance/logs?lines=100');
        state.maintLogs = res.logs || '（暂无巡检日志）';
      } catch (err) {
        state.maintLogs = `[拉取失败] ${err.message}`;
      } finally {
        state.maintLoading = false;
        const term = $('maintLogTerminal');
        if (term) term.textContent = state.maintLogs;
      }
    };
    if (btn) await withButtonBusy(btn, '刷新中…', run);
    else await run();
  };

  document.querySelectorAll('[data-log-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.logTab = btn.dataset.logTab;
      if (state.logTab !== 'stream') closeLogStream();
      ctx.renderStage();
    });
  });

  if (state.logTab === 'stream') {
    $('logContainerSel')?.addEventListener('change', (e) => {
      state.logContainer = e.target.value;
      connectLogStream();
    });
    $('logFilterInput')?.addEventListener('input', (e) => {
      state.logFilter = e.target.value;
      renderLogLines();
    });
    $('logAutoScrollChk')?.addEventListener('change', (e) => {
      state.logAutoScroll = !!e.target.checked;
      if (state.logAutoScroll) renderLogLines();
    });
    $('clearLogBtn')?.addEventListener('click', () => {
      state.logLines = [];
      renderLogLines();
    });
    $('exportLogBtn')?.addEventListener('click', () => {
      const q = state.logFilter.trim().toLowerCase();
      const lines = q ? state.logLines.filter((l) => l.toLowerCase().includes(q)) : state.logLines;
      const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = `${state.logContainer}-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)}.log`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(u); } catch {} }, 30000);
      showToast(`已导出 ${lines.length} 行日志`);
    });
    $('reconnectLogBtn')?.addEventListener('click', connectLogStream);
    connectLogStream();
  } else if (state.logTab === 'maintenance') {
    $('refreshMaintLogsBtn')?.addEventListener('click', () => loadMaintLogs($('refreshMaintLogsBtn')));
    loadMaintLogs();
  }
}
