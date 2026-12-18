/**
 * [INPUT]: 接收来自 /api/overview 的完整服务器指标与容器状态。
 * [OUTPUT]: 渲染总览仪表盘视图（含 40G 硬盘、内存/Swap 水位、DNE2 资料库、容器启停与后端版本同步状态）并绑定事件。
 * [POS]: tools/cloud-console/ui/views 总览仪表盘模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtBytes, fmtUptime } from '../state.js';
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
  const diskColor = disk.status === 'error' ? 'var(--danger)' : (disk.status === 'warn' ? 'var(--warn)' : 'var(--accent)');
  const cats = blobs.categories || {};
  const quota = Math.max(1, d.config.quotaBytes || 1);
  const backendInSync = d.backendSync ? d.backendSync.inSync : true;
  const backendDiffCount = d.backendSync?.diffs?.length || 0;
  const sq = d.sqlite || {};
  const mt = d.maintenance || {};
  const sqOk = sq.engine === 'sqlite' && sq.quickCheck === 'ok';
  const latestBak = (mt.sqliteBackups || [])[0] || null;
  const effWritable = d.host?.effectiveWritableBytes ?? 0;

  return `
    <div class="stage-inner">
      <div class="grid-4">
        <div class="card">
          <div class="stat-label">同步容器状态</div>
          <div class="stat-val" style="color:${d.health?.ok ? 'var(--ok)' : 'var(--danger)'}">${d.health?.ok ? '运行中' : '已停止'}</div>
          <div class="stat-sub">运行时长 ${fmtUptime(d.health?.uptimeSec || 0)} · 网页登录 ${d.health?.webAuthEnabled ? '已启用' : '未启用'}</div>
        </div>
        <div class="card">
          <div class="stat-label">40G 硬盘水位（5G 保护 / 8G 告警）</div>
          <div class="stat-val" style="color:${diskColor}">${disk.pct}% <span style="font-size:0.82rem;font-weight:600">${esc(disk.statusLabel || '')}</span></div>
          <div class="bar"><i style="width:${Math.min(100, disk.pct)}%;background:${diskColor}"></i></div>
          <div class="stat-sub">剩余 <span class="nowrap">${fmtBytes(disk.avail)}</span> · 真实可写 <span class="nowrap">${fmtBytes(effWritable)}</span></div>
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
            <h2 class="card-title">SQLite 生产引擎 &amp; 自动巡检守护</h2>
            <p class="card-sub">单容器 SQLite 事务存储 · 每 10 分钟健康巡检 · 每 6 小时在线快照并保留最近 28 份</p>
          </div>
          <div class="row-actions">
            <span class="pill ${sqOk ? 'ok' : 'danger'}">${sq.engine === 'sqlite' ? `SQLite · ${esc(sq.quickCheck || '未知')}` : 'JSON 模式'}</span>
            <span class="pill ${mt.timerActive ? 'ok' : 'warn'}">定时器：${mt.timerActive ? '运行中' : esc(mt.timerState || '未启用')}</span>
            <button type="button" id="runMaintNowBtn" class="btn btn-primary btn-sm">立即巡检并备份</button>
          </div>
        </div>
        <div class="grid-4">
          <div class="row-item row-item-compact"><span>索引体积 / 强约束</span><strong class="mono">${fmtBytes(sq.dbSizeBytes || 0)} · ${sq.requireSqlite ? '锁定 SQLite' : '未锁定'}</strong></div>
          <div class="row-item row-item-compact"><span>冲突保留表 (conflicts)</span><strong class="mono">${sq.conflictsCount || 0} 条 · ${fmtBytes(sq.conflictsBytes || 0)}</strong></div>
          <div class="row-item row-item-compact"><span>自动快照（上限 28 份）</span><strong class="mono">${(mt.sqliteBackups || []).length} 份${latestBak ? ` · ${fmtBytes(latestBak.size)}` : ''}</strong></div>
          <div class="row-item row-item-compact"><span>活跃登录会话</span><strong class="mono">${(d.sessions || []).length} 台设备在线</strong></div>
        </div>
        ${mt.timerLast || mt.timerNext ? `<div class="stat-sub" style="margin-top:8px">上次巡检：<span class="mono">${esc(mt.timerLast || '—')}</span> · 下次触发：<span class="mono">${esc(mt.timerNext || '—')}</span></div>` : ''}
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

  $('runMaintNowBtn')?.addEventListener('click', async () => {
    const btn = $('runMaintNowBtn');
    await withButtonBusy(btn, '巡检备份中…', async () => {
      try {
        const res = await api('/api/maintenance/run', { method: 'POST', body: '{}' });
        showToast(res.output ? `巡检完成：${res.output.split('\n').slice(-2).join(' · ')}` : '巡检与快照校验通过');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}
