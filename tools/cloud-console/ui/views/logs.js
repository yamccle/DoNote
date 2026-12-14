/**
 * [INPUT]: 通过 EventSource 订阅 /api/logs/stream 实时容器日志，并读取 state.data.audit 审计事件列表。
 * [OUTPUT]: 渲染实时日志流与审计记录双 Tab 视图，监听 event: closed 彻底阻止未启动容器重连风暴。
 * [POS]: tools/cloud-console/ui/views 日志审计与快照模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtLocalTime, state } from '../state.js';
import { CONSOLE_TOKEN } from '../api.js';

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
  term.scrollTop = term.scrollHeight;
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
              <button type="button" class="tab-btn ${state.logTab === 'audit' ? 'active' : ''}" data-log-tab="audit">同步审计记录（${audit.length}）</button>
            </div>
            ${state.logTab === 'stream' ? `
              <select id="logContainerSel" class="select" style="width:auto">
                <option value="donote-sync" ${state.logContainer === 'donote-sync' ? 'selected' : ''}>donote-sync（同步主服务）</option>
                <option value="donote-caddy" ${state.logContainer === 'donote-caddy' ? 'selected' : ''}>donote-caddy（HTTPS 网关）</option>
              </select>
              <input id="logFilterInput" class="input" type="search" value="${esc(state.logFilter)}" placeholder="关键词过滤（如 401 / 429 / login）…" style="width:220px" />
              <button type="button" id="reconnectLogBtn" class="btn btn-secondary">重新拉取日志</button>
            ` : ''}
          </div>
          <a id="downloadStateLink" class="btn btn-primary" href="/api/snapshot/state?token=${encodeURIComponent(CONSOLE_TOKEN)}">下载 state.json 索引快照</a>
        </div>

        ${state.logTab === 'stream' ? `
          <pre id="logTerminal" class="terminal">正在连接实时日志流…</pre>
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
        `}
      </div>
    </div>`;
}

export function wireLogsView(ctx) {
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
    $('reconnectLogBtn')?.addEventListener('click', connectLogStream);
    connectLogStream();
  }
}
