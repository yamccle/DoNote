/**
 * [INPUT]: 接收来自 /api/overview 的完整服务器指标与容器状态。
 * [OUTPUT]: 渲染总览仪表盘视图（含 40G 硬盘、内存/Swap 水位、DNE2 资料库、容器启停与后端版本同步状态）并绑定事件。
 * [POS]: tools/cloud-console/ui/views 总览仪表盘模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { esc, fmtBytes, fmtUptime } from '../state.js';
import { api, showToast, withButtonBusy } from '../api.js';
import { askConfirm } from '../modal.js';

export function renderOverviewView(d) {
  const disk = d.host.disk;
  const mem = d.host.mem;
  const swap = d.host.swap || { total: 0, used: 0 };
  const memPct = mem.total ? Math.round((mem.used / mem.total) * 100) : 0;
  const swapPct = swap.total ? Math.round((swap.used / swap.total) * 100) : 0;
  const blobs = d.blobs || {};
  const dne2Pct = blobs.total ? Math.round(((blobs.dne2 || 0) / blobs.total) * 100) : 0;
  const totalRecords = (d.spaces || []).reduce((acc, s) => acc + (s.recordCount || 0), 0);
  const diskColor = disk.pct >= 90 ? 'var(--danger)' : (disk.pct >= 80 ? 'var(--warn)' : 'var(--accent)');
  const cats = blobs.categories || {};
  const quota = Math.max(1, d.config.quotaBytes || 1);
  const backendInSync = d.backendSync ? d.backendSync.inSync : true;
  const backendDiffCount = d.backendSync?.diffs?.length || 0;

  return `
    <div class="stage-inner">
      <div class="grid-4">
        <div class="card">
          <div class="stat-label">同步容器状态</div>
          <div class="stat-val" style="color:${d.health?.ok ? 'var(--ok)' : 'var(--danger)'}">${d.health?.ok ? '运行中' : '已停止'}</div>
          <div class="stat-sub">运行时长 ${fmtUptime(d.health?.uptimeSec || 0)} · 网页登录 ${d.health?.webAuthEnabled ? '已启用' : '未启用'}</div>
        </div>
        <div class="card">
          <div class="stat-label">40G 硬盘水位</div>
          <div class="stat-val">${disk.pct}%</div>
          <div class="bar"><i style="width:${Math.min(100, disk.pct)}%;background:${diskColor}"></i></div>
          <div class="stat-sub">剩余 <span class="nowrap">${fmtBytes(disk.avail)}</span> / 共 <span class="nowrap">${fmtBytes(disk.total)}</span></div>
        </div>
        <div class="card">
          <div class="stat-label">内存与 Swap 负载</div>
          <div class="stat-val">${memPct}%</div>
          <div class="bar"><i style="width:${memPct}%;background:var(--accent)"></i></div>
          <div class="stat-sub">${d.host.cpuCores} 核负载 ${d.host.load[0].toFixed(2)} · Swap ${swap.total ? `${swapPct}%（${fmtBytes(swap.used)}/${fmtBytes(swap.total)}）` : '未启用'}</div>
        </div>
        <div class="card">
          <div class="stat-label">云端零知识资料库</div>
          <div class="stat-val">${totalRecords} <span style="font-size:0.85rem;font-weight:500">条</span></div>
          <div class="bar">
            <i style="width:${dne2Pct}%;background:var(--ok)" title="DNE2"></i>
            <i style="width:${100 - dne2Pct}%;background:#94a3b8" title="DNE1"></i>
          </div>
          <div class="stat-sub">DNE2 ${blobs.dne2 || 0} / 总附件 ${blobs.total || 0}（<span class="nowrap">${fmtBytes(blobs.totalBytes)}</span>）</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">容器与服务控制</h2>
              <p class="card-sub">所有操作走免密 SSH 串行写锁通道，不暴露任何公网后台</p>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-docker-action="restart">重启服务</button>
              <button type="button" class="btn btn-primary btn-sm" data-docker-action="recreate">重载 .env</button>
            </div>
          </div>
          <div class="row-list">
            ${(d.containers || []).map((c) => `
              <div class="row-item">
                <div>
                  <strong class="mono">${esc(c.name)}</strong>
                  <small>${esc(c.status)}${c.ports ? ` · <span class="mono">${esc(c.ports)}</span>` : ''}</small>
                </div>
                <span class="pill ${/^Up/i.test(c.status) ? 'ok' : 'danger'}">${/^Up/i.test(c.status) ? '在线' : '离线'}</span>
              </div>`).join('') || '<div class="stat-sub">未检测到 donote-* 容器</div>'}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">存储配额与分类分布</h2>
              <p class="card-sub">配额上限 ${fmtBytes(quota)}（已用 ${fmtBytes(blobs.totalBytes)}）</p>
            </div>
            <span class="pill accent">${Math.min(100, Math.round(((blobs.totalBytes || 0) / quota) * 100))}%</span>
          </div>
          <div class="bar" style="height:10px;margin:10px 0 14px">
            <i style="width:${Math.min(100, ((cats.pdf || 0) / quota) * 100).toFixed(2)}%;background:#365cc6" title="PDF"></i>
            <i style="width:${Math.min(100, ((cats.media || 0) / quota) * 100).toFixed(2)}%;background:#8b5cf6" title="音视频"></i>
            <i style="width:${Math.min(100, ((cats.image || 0) / quota) * 100).toFixed(2)}%;background:#10b981" title="图片"></i>
            <i style="width:${Math.min(100, ((cats.other || 0) / quota) * 100).toFixed(2)}%;background:#f59e0b" title="其他"></i>
          </div>
          <div class="grid-2" style="gap:8px">
            <div class="row-item row-item-compact"><span>PDF 文献</span><strong class="mono">${fmtBytes(cats.pdf)}</strong></div>
            <div class="row-item row-item-compact"><span>音视频</span><strong class="mono">${fmtBytes(cats.media)}</strong></div>
            <div class="row-item row-item-compact"><span>图片配图</span><strong class="mono">${fmtBytes(cats.image)}</strong></div>
            <div class="row-item row-item-compact"><span>其他附件</span><strong class="mono">${fmtBytes(cats.other)}</strong></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">快捷状态摘要</h2>
            <p class="card-sub">主机运行时长 ${fmtUptime(d.host.uptimeSec)} · 部署目录 <code class="mono">${esc(d.connection.remoteDir)}</code></p>
          </div>
        </div>
        <div class="grid-4">
          <div class="row-item row-item-compact"><span>网页登录账号</span><strong class="mono">${esc(d.config.webUser || '未配置')}</strong></div>
          <div class="row-item row-item-compact"><span>下载临时提取码</span><span class="pill ${d.config.passcode ? 'ok' : ''}">${d.config.passcode ? (d.config.passcodeSource === 'env' ? '.env 生效中' : '已开启') : '未开启'}</span></div>
          <div class="row-item row-item-compact"><span>Caddy HTTPS</span><span class="pill ${d.config.caddyEnabled ? 'ok' : 'warn'}">${d.config.caddyEnabled ? '已启用' : '待备案切换'}</span></div>
          <div class="row-item row-item-compact"><span>后端源码版本</span><span class="pill ${backendInSync ? 'ok' : 'warn'}">${backendInSync ? '与本地一致' : `${backendDiffCount} 个文件待同步`}</span></div>
        </div>
      </div>
    </div>`;
}

export function wireOverviewView(ctx) {
  document.querySelectorAll('[data-docker-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.dockerAction;
      const label = action === 'recreate' ? '重载 .env 并重建容器' : '重启同步容器';
      if (!await askConfirm(label, `确定要执行「${label}」吗？期间同步会短暂中断约 2 秒。`)) return;
      await withButtonBusy(btn, '执行中…', async () => {
        try {
          await api('/api/container/action', { method: 'POST', body: JSON.stringify({ action }) });
          showToast(`${label}成功`);
          await ctx.refreshOverview({ force: true });
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });
}
