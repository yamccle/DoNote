/**
 * [INPUT]: 接收总览数据中的安全配置（webUser、corsOrigins、tokenMask、quotaBytes）。
 * [OUTPUT]: 渲染安全与配置视图，全部写操作统一通过 withButtonBusy 防双击并在服务端自动健康校验与回滚。
 * [POS]: tools/cloud-console/ui/views 安全与配置模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtBytes, fmtLocalTime, state } from '../state.js';
import { api, showToast, withButtonBusy } from '../api.js';
import { askConfirm } from '../modal.js';

export function renderSecurityView(d) {
  const sessions = d.sessions || [];
  const minFreeGib = ((d.config.minFreeBytes || 5368709120) / 1073741824).toFixed(0);
  const effWritable = d.host?.effectiveWritableBytes ?? 0;
  return `
    <div class="stage-inner">
      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">私人网页端零知识登录账号</h2>
              <p class="card-sub">口令在本机复用服务端同源算法离线计算不可逆 scrypt 哈希，明文绝不上传</p>
            </div>
            <span class="pill ${d.config.hasVerifier ? 'ok' : 'warn'}">${d.config.hasVerifier ? '已配置' : '未配置'}</span>
          </div>
          <form id="webAuthForm">
            <div class="field">
              <label for="inWebUser">登录账号</label>
              <input id="inWebUser" class="input" type="text" required value="${esc(d.config.webUser)}" placeholder="如 admin 或手机号" />
            </div>
            <div class="field">
              <label for="inWebPass">E2EE 端到端加密口令（须与桌面端一致）</label>
              <input id="inWebPass" class="input" type="password" required placeholder="输入新口令以重新派生哈希" autocomplete="off" />
            </div>
            <button type="submit" id="webAuthSubmitBtn" class="btn btn-primary">本机计算哈希并热更新服务器</button>
          </form>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">CORS 允许来源白名单</h2>
              <p class="card-sub">多个来源用英文逗号分隔，备案通过后可一键收紧为仅正式域名</p>
            </div>
          </div>
          <form id="corsForm">
            <div class="field">
              <label for="inCors">DONOTE_SYNC_CORS_ORIGINS</label>
              <textarea id="inCors" class="textarea mono" rows="3" required spellcheck="false">${esc(d.config.corsOrigins)}</textarea>
            </div>
            <div class="row-actions">
              <button type="submit" id="corsSubmitBtn" class="btn btn-primary">保存白名单并生效</button>
              <button type="button" id="presetDevCorsBtn" class="btn btn-secondary">+ 追加本地联调源 (4174)</button>
              <button type="button" id="presetProdCorsBtn" class="btn btn-secondary">收紧为仅正式域名</button>
            </div>
          </form>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">访问令牌（Bearer Token）与配额</h2>
              <p class="card-sub">当前令牌指纹：<code class="mono">${esc(d.config.tokenMask || '未设置')}</code></p>
            </div>
          </div>
          <div class="row-actions" style="margin-bottom:16px">
            <button type="button" id="rotateTokenBtn" class="btn btn-danger">一键轮换 64 位新令牌</button>
          </div>
          <div id="newTokenReveal" class="notice ok" ${state.lastRotatedToken ? '' : 'hidden'}>
            ${state.lastRotatedToken ? `
              <div style="margin-bottom:8px">新令牌已生效（请立刻复制到 PC 端设置中）：</div>
              <code class="mono" style="display:block;word-break:break-all;user-select:all;margin-bottom:10px">${esc(state.lastRotatedToken)}</code>
              <div class="row-actions">
                <button type="button" id="copyRotatedTokenBtn" class="btn btn-primary btn-sm">复制新令牌</button>
                <button type="button" id="dismissRotatedTokenBtn" class="btn btn-secondary btn-sm">我已保存，隐藏</button>
              </div>` : ''}
          </div>

          <form id="quotaForm" style="padding-top:12px;border-top:1px solid var(--line)">
            <div class="field">
              <label for="inQuota">单账号云端存储配额（GiB）</label>
              <div class="row-actions">
                <input id="inQuota" class="input mono" type="number" min="5" max="2048" value="${Math.round((d.config.quotaBytes || 26843545600) / 1073741824)}" style="max-width:140px" />
                <button type="submit" id="quotaSubmitBtn" class="btn btn-secondary">更新配额</button>
              </div>
              <div class="stat-sub" style="margin-top:6px">
                磁盘写入保护硬线：<strong>${minFreeGib} GiB</strong>（低于此值服务端返 507）· 当前综合真实可写余量：<strong class="mono">${fmtBytes(effWritable)}</strong>
              </div>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">防爆破限流与紧急解封</h2>
              <p class="card-sub">登录接口默认「同 IP 输错 5 次锁定 30 分钟」；同步接口「10 分钟 20 次 401 封禁 10 分钟」</p>
            </div>
          </div>
          <p style="margin:0 0 14px;font-size:0.84rem;color:var(--muted)">
            若因手误连续输错密码被锁，或更换网络后需要立刻清空内存拦截表，点击下方按钮 1 秒解封（不影响任何资料与磁盘数据）。
          </p>
          <button type="button" id="resetRateBtn" class="btn btn-secondary">立即重置防爆破限流表</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">已登录活跃会话治理（${sessions.length} 台设备在线）</h2>
            <p class="card-sub">来自持久化 <code class="mono">data/sessions.json</code>（Web 3 小时 / PC &amp; Apple 90 天；仅显示脱敏指纹，支持随时强制下线）</p>
          </div>
          <button type="button" id="revokeAllSessBtn" class="btn btn-danger btn-sm" ${sessions.length ? '' : 'disabled'}>全部强制下线</button>
        </div>
        <div class="row-list">
          ${sessions.map((s) => `
            <div class="row-item">
              <div>
                <strong>${esc(s.deviceName)}</strong> <span class="pill accent">${esc(s.clientType)}</span>
                <small>账号：<span class="mono">${esc(s.username || '—')}</span> · 指纹 <span class="mono">${esc(s.id)}</span> · 最近活跃 ${esc(fmtLocalTime(s.lastSeenAt, true))} · 到期 ${esc(fmtLocalTime(s.expiresAt))}</small>
              </div>
              <button type="button" class="btn btn-danger btn-sm" data-revoke-sess="${esc(s.id)}">强制下线</button>
            </div>`).join('') || '<div class="stat-sub">当前暂无未过期的持久化登录会话。</div>'}
        </div>
      </div>
    </div>`;
}

export function wireSecurityView(ctx) {
  $('webAuthForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('inWebUser').value.trim();
    const passphrase = $('inWebPass').value.trim();
    if (!await askConfirm('更新网页端登录账号', `将在本机离线计算账号「${username}」的零知识 scrypt 哈希并重载容器，明文口令不上传。若重启异常将自动回滚。`)) return;
    await withButtonBusy($('webAuthSubmitBtn'), '计算并热更新中…', async () => {
      try {
        await api('/api/config/web-auth', { method: 'POST', body: JSON.stringify({ username, passphrase }) });
        $('inWebPass').value = '';
        showToast('网页端账号哈希已更新并校验通过');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('corsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await withButtonBusy($('corsSubmitBtn'), '保存并校验中…', async () => {
      try {
        await api('/api/config/cors', { method: 'POST', body: JSON.stringify({ origins: $('inCors').value }) });
        showToast('CORS 白名单已更新并校验生效');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('presetProdCorsBtn')?.addEventListener('click', () => {
    $('inCors').value = 'https://app.donote.top';
  });

  $('presetDevCorsBtn')?.addEventListener('click', () => {
    const existing = $('inCors').value.split(',').map((s) => s.trim()).filter(Boolean);
    for (const devOrigin of ['https://app.donote.top', 'http://127.0.0.1:4174', 'http://localhost:4174']) {
      if (!existing.includes(devOrigin)) existing.push(devOrigin);
    }
    $('inCors').value = existing.join(',');
  });

  document.querySelectorAll('[data-revoke-sess]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.revokeSess;
      if (!await askConfirm('强制下线设备', `确定吊销指纹为 ${id} 的登录会话吗？容器将平滑重启使该设备立即失效。`, '确认下线', true)) return;
      await withButtonBusy(btn, '下线中…', async () => {
        try {
          const res = await api('/api/sessions/revoke', { method: 'POST', body: JSON.stringify({ sessionId: id }) });
          showToast(`已吊销 ${res.removed || 1} 个会话，剩余 ${res.remaining ?? 0} 个在线`);
          await ctx.refreshOverview({ force: true });
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });

  $('revokeAllSessBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('全部强制下线', '将清空全部 Web / PC / Apple 持久化会话并重启同步容器，所有端均需重新登录。确认执行？', '全部下线', true)) return;
    await withButtonBusy($('revokeAllSessBtn'), '清空中…', async () => {
      try {
        const res = await api('/api/sessions/revoke', { method: 'POST', body: JSON.stringify({ all: true }) });
        showToast(`已强制下线全部 ${res.removed || 0} 个活跃会话`);
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('rotateTokenBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('轮换 Bearer Token', '生成新令牌后，原令牌立即失效，你需要把新令牌粘贴回 PC 端 DoNote 设置中。确认轮换？', '确认轮换', true)) return;
    await withButtonBusy($('rotateTokenBtn'), '轮换并重启中…', async () => {
      try {
        const res = await api('/api/config/rotate-token', { method: 'POST', body: '{}' });
        state.lastRotatedToken = res.newToken || '';
        showToast('已轮换新令牌，请复制并更新到 PC 端配置');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('copyRotatedTokenBtn')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.lastRotatedToken || '');
      showToast('已复制新令牌到剪贴板');
    } catch {
      showToast('复制失败，请手动选中复制');
    }
  });

  $('dismissRotatedTokenBtn')?.addEventListener('click', () => {
    state.lastRotatedToken = '';
    ctx.renderStage();
  });

  $('quotaForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const quotaGiB = Number($('inQuota').value);
    await withButtonBusy($('quotaSubmitBtn'), '更新中…', async () => {
      try {
        await api('/api/config/quota', { method: 'POST', body: JSON.stringify({ quotaGiB }) });
        showToast(`云端配额已调整为 ${quotaGiB} GiB`);
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('resetRateBtn')?.addEventListener('click', async () => {
    await withButtonBusy($('resetRateBtn'), '重置中…', async () => {
      try {
        const res = await api('/api/security/reset-ratelimit', { method: 'POST', body: '{}' });
        showToast(res.message);
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}
