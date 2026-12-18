/**
 * [INPUT]: 接收总览数据中的 DNE2/DNE1 统计、大附件待迁移计数、同步空间设备列表与历史备份清单。
 * [OUTPUT]: 渲染存储治理与 DNE2 加密体检视图，支持单条勾选清理、.env.bak.* 脱敏差异预览与一键回滚。
 * [POS]: tools/cloud-console/ui/views 存储与 DNE2 模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtBytes, fmtLocalTime, state } from '../state.js';
import { CONSOLE_TOKEN, api, showToast, withButtonBusy } from '../api.js';
import { askConfirm, showDiffModal } from '../modal.js';

function backupKey(bk) {
  return `${bk.scope}:${bk.name}`;
}

export function renderStorageView(d) {
  const b = d.blobs || {};
  const dne2Pct = b.total ? ((b.dne2 || 0) / b.total) * 100 : 0;
  const backups = d.backups || [];
  const sqliteBackups = d.maintenance?.sqliteBackups || [];
  const totalBakBytes = backups.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
  const totalSqBakBytes = sqliteBackups.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
  const selectedItems = backups.filter((bk) => state.selectedBackups.has(backupKey(bk)));
  const selectedBytes = selectedItems.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
  const pruneSafeCount = Math.max(0, backups.length - 3);
  const largeDne1 = Number(b.dne1LargeCount) || 0;

  return `
    <div class="stage-inner">
      ${largeDne1 > 0 ? `
        <div class="notice warn">
          检测到 <strong>${largeDne1}</strong> 个 ≥ 8 MiB 的存量 DNE1 大附件（共 ${fmtBytes(b.dne1LargeBytes)}），建议适时运行 <code class="mono">run-migrate-dne2.sh</code> 升级为 DNE2 流式格式以提升网页端随机翻页速度。
        </div>` : ''}

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">加密格式分布（DNE2 流式 vs DNE1）</h2>
              <p class="card-sub">≥ 8 MiB 的大 PDF / 视频升级为 DNE2 后，3 Mbps 带宽下可秒开随机翻页</p>
            </div>
            <span class="pill ${largeDne1 === 0 ? 'ok' : 'warn'}">${largeDne1 === 0 ? '大附件 100% DNE2' : `${largeDne1} 个待迁移`}</span>
          </div>
          <div class="bar" style="height:12px;margin:10px 0 12px">
            <i style="width:${dne2Pct.toFixed(1)}%;background:var(--ok)"></i>
            <i style="width:${(100 - dne2Pct).toFixed(1)}%;background:#94a3b8"></i>
          </div>
          <div class="row-list">
            <div class="row-item row-item-compact"><span>DNE2 按块流式加密</span><strong class="mono">${b.dne2 || 0} 个 · ${fmtBytes(b.dne2Bytes)}</strong></div>
            <div class="row-item row-item-compact"><span>DNE1 整块加密（小文件/存量）</span><strong class="mono">${b.dne1 || 0} 个 · ${fmtBytes(b.dne1Bytes)}</strong></div>
            <div class="row-item row-item-compact"><span>磁盘剩余可用空间</span><strong class="mono">${fmtBytes(d.host.disk.avail)} / ${fmtBytes(d.host.disk.total)}</strong></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">工作台空间与已接入设备</h2>
              <p class="card-sub">服务器当前激活的同步空间索引（时间已自动换算为本地时区）</p>
            </div>
          </div>
          <div class="row-list">
            ${(d.spaces || []).map((sp) => `
              <div class="row-item">
                <div>
                  <strong class="mono">${esc(sp.profileId)}</strong>
                  <small>${sp.recordCount} 条记录 · 游标 #${sp.cursor} · ${sp.e2eeActive ? 'E2EE 已启用' : '明文'}</small>
                  ${(sp.devices || []).map((dev) => `<small>设备：${esc(dev.deviceName || dev.deviceId)}（<span class="nowrap">${esc(fmtLocalTime(dev.lastSeenAt))}</span>）</small>`).join('')}
                </div>
                <span class="pill ok">活跃</span>
              </div>`).join('') || '<div class="stat-sub">暂无同步空间</div>'}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">SQLite 自动定时快照（${sqliteBackups.length} / 28 份 · 共 ${fmtBytes(totalSqBakBytes)}）</h2>
            <p class="card-sub">目录 <code class="mono">${esc(d.connection.remoteDir)}/backups/sqlite/</code> · 每 6 小时经 <code class="mono">PRAGMA quick_check</code> 与全量附件存在性校验后自动轮转</p>
          </div>
          <div class="row-actions">
            <button type="button" id="storageRunMaintBtn" class="btn btn-secondary btn-sm">立即触发巡检备份</button>
            ${sqliteBackups.length ? `<a class="btn btn-primary btn-sm" href="/api/snapshot/sqlite?token=${encodeURIComponent(CONSOLE_TOKEN)}">下载最新 .sqlite</a>` : ''}
          </div>
        </div>
        <div class="row-list">
          ${sqliteBackups.slice(0, 8).map((sb) => `
            <div class="row-item row-item-compact">
              <div>
                <strong class="mono">${esc(sb.name)}</strong>
                <small>${fmtBytes(sb.size)} · ${esc(fmtLocalTime(sb.mtime, true))}</small>
              </div>
              <a class="btn btn-secondary btn-sm" href="/api/snapshot/sqlite?name=${encodeURIComponent(sb.name)}&token=${encodeURIComponent(CONSOLE_TOKEN)}">下载副本</a>
            </div>`).join('') || '<div class="stat-sub">暂无自动 SQLite 备份，点击右上角可立即生成并校验。</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">历史配置备份治理（${backups.length} 份 · 共 ${fmtBytes(totalBakBytes)}）</h2>
            <p class="card-sub">支持单条勾选清理、保留最近 3 份安全清理、脱敏预览 <code class="mono">.env.bak.*</code> 差异与一键回滚配置</p>
          </div>
          <div class="row-actions">
            <button type="button" id="cleanSelectedBaksBtn" class="btn btn-secondary btn-sm" ${selectedItems.length ? '' : 'disabled'}>
              清理已选（${selectedItems.length} 份 · ${fmtBytes(selectedBytes)}）
            </button>
            <button type="button" id="pruneKeep3Btn" class="btn btn-secondary btn-sm" ${pruneSafeCount ? '' : 'disabled'}>
              安全清理（留最新 3 份）
            </button>
            <button type="button" id="cleanAllBaksBtn" class="btn btn-danger btn-sm" ${backups.length ? '' : 'disabled'}>
              一键清理全部
            </button>
          </div>
        </div>
        <div class="row-list">
          ${backups.map((bk) => {
            const key = backupKey(bk);
            const checked = state.selectedBackups.has(key);
            const isEnvBak = bk.scope === 'root' && /^\.env\.bak\.[0-9]+$/.test(bk.name);
            return `
              <div class="row-item">
                <label class="check-row">
                  <input type="checkbox" data-bak-check="${esc(key)}" ${checked ? 'checked' : ''} />
                  <div>
                    <strong class="mono">${esc(bk.name)}</strong>
                    <small>${bk.scope === 'data' ? `${esc(d.connection.remoteDir)}/data/` : `${esc(d.connection.remoteDir)}/`} · ${fmtBytes(bk.size)} · ${esc(fmtLocalTime(bk.mtime, true))}</small>
                  </div>
                </label>
                <div class="row-actions">
                  ${isEnvBak ? `<button type="button" class="btn btn-secondary btn-sm" data-diff-env="${esc(bk.name)}">脱敏对比</button>` : ''}
                  ${isEnvBak ? `<button type="button" class="btn btn-primary btn-sm" data-rollback-env="${esc(bk.name)}">回滚此配置</button>` : ''}
                </div>
              </div>`;
          }).join('') || '<div class="stat-sub">当前很干净，无历史备份残留。</div>'}
        </div>
      </div>
    </div>`;
}

export function wireStorageView(ctx) {
  document.querySelectorAll('[data-bak-check]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const key = chk.dataset.bakCheck;
      if (chk.checked) state.selectedBackups.add(key);
      else state.selectedBackups.delete(key);
      ctx.renderStage();
    });
  });

  const runCleanup = async (btn, items, desc) => {
    if (!items.length) return;
    const totalSz = items.reduce((s, it) => s + (Number(it.size) || 0), 0);
    if (!await askConfirm('清理历史备份文件', `确定删除这 ${items.length} 份备份（释放 ${fmtBytes(totalSz)}）？仅删 .bak 备份，不动现网数据。\n${desc}`, '确认清理', true)) return;
    await withButtonBusy(btn, '清理中…', async () => {
      try {
        const res = await api('/api/storage/cleanup', { method: 'POST', body: JSON.stringify({ items }) });
        state.selectedBackups.clear();
        showToast(`已清理 ${res.cleaned} 份历史备份`);
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  };

  $('cleanSelectedBaksBtn')?.addEventListener('click', () => {
    const items = (state.data?.backups || []).filter((bk) => state.selectedBackups.has(backupKey(bk)));
    runCleanup($('cleanSelectedBaksBtn'), items, items.map((i) => i.name).join('\n'));
  });

  $('pruneKeep3Btn')?.addEventListener('click', () => {
    const sorted = [...(state.data?.backups || [])].sort((a, b) => String(b.mtime || '').localeCompare(String(a.mtime || '')));
    const older = sorted.slice(3);
    runCleanup($('pruneKeep3Btn'), older, `保留最新 3 份可回滚备份，清理更早的 ${older.length} 份：\n` + older.map((i) => i.name).join('\n'));
  });

  $('storageRunMaintBtn')?.addEventListener('click', async () => {
    await withButtonBusy($('storageRunMaintBtn'), '巡检备份中…', async () => {
      try {
        const res = await api('/api/maintenance/run', { method: 'POST', body: '{}' });
        showToast(res.output ? `巡检完成：${res.output.split('\n').slice(-2).join(' · ')}` : 'SQLite 巡检与备份校验通过');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('cleanAllBaksBtn')?.addEventListener('click', () => {
    const items = state.data?.backups || [];
    runCleanup($('cleanAllBaksBtn'), items, '将清理列表中的全部历史备份文件。');
  });

  document.querySelectorAll('[data-diff-env]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.diffEnv;
      await withButtonBusy(btn, '读取中…', async () => {
        try {
          const res = await api(`/api/storage/backup-diff?name=${encodeURIComponent(name)}`);
          showDiffModal(`脱敏对比：现网 .env vs ${name}`, res.rows);
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });

  document.querySelectorAll('[data-rollback-env]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.rollbackEnv;
      if (!await askConfirm('回滚 .env 配置', `确定将服务器 .env 回滚到 ${name} 并重建 donote-sync 容器吗？回滚前会自动备份当前 .env，若健康检查未通过将自动恢复。`, '确认回滚', true)) return;
      await withButtonBusy(btn, '回滚校验中…', async () => {
        try {
          await api('/api/storage/rollback-env', { method: 'POST', body: JSON.stringify({ name }) });
          showToast(`已成功回滚至 ${name} 并通过健康检查`);
          await ctx.refreshOverview({ force: true });
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });
}
