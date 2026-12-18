/**
 * [INPUT]: 接收总览数据中的站点部署状态、后端源码哈希比对、本地备案配置与上线前置体检结果。
 * [OUTPUT]: 渲染发布、后端同步升级与备案切 HTTPS 事务向导视图。
 * [POS]: tools/cloud-console/ui/views 发布与 HTTPS 模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtLocalTime, state } from '../state.js';
import { api, showToast, withButtonBusy } from '../api.js';
import { askConfirm } from '../modal.js';

export function renderDeployView(d) {
  const bSync = d.backendSync || { inSync: true, diffs: [] };
  const wSync = d.webSync || {};
  const icp = d.config.localIcp || {};
  const pf = state.preflight;
  const hasDevCors = /(127\.0\.0\.1|localhost)/i.test(d.config.corsOrigins || '');
  const siteStatusText = !d.config.siteExists
    ? '官网：未上传'
    : (wSync.siteInSync
      ? `官网：已对齐 (${wSync.localSiteTag})`
      : `官网：远端 ${wSync.remoteSiteTag || '未知'} → 本地 ${wSync.localSiteTag || '未知'}`);
  const appStatusText = !d.config.webAppExists
    ? '个人空间：未上传'
    : (wSync.appInSync ? '个人空间：已对齐' : '个人空间：有更新待发');
  const dlStatusText = !d.config.dlExists
    ? '下载站：未上传'
    : (wSync.dlInSync ? '下载站：已对齐' : '下载站：有更新待发');

  return `
    <div class="stage-inner">
      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">三站点前端零重启热发布</h2>
              <p class="card-sub">gzip 压缩管道保留目录 inode 同步至 <code class="mono">/site</code>、<code class="mono">/web-app</code> 与 <code class="mono">/dl</code>（源码：<code class="mono">${esc(d.localRepoRoot || '')}</code>）</p>
            </div>
            <div class="row-actions">
              <span class="pill ${wSync.siteInSync ? 'ok' : 'warn'}">${esc(siteStatusText)}</span>
              <span class="pill ${wSync.appInSync ? 'ok' : 'warn'}">${esc(appStatusText)}</span>
              <span class="pill ${wSync.dlInSync ? 'ok' : 'warn'}">${esc(dlStatusText)}</span>
            </div>
          </div>
          ${!d.isGitRepo ? '<div class="notice warn" style="margin-bottom:10px">当前运行在便携盘镜像目录（非 Git 仓）；若通过下方写入备案号，记得同步回主 Git 仓。</div>' : ''}
          <div class="row-actions">
            <button type="button" class="btn btn-primary" data-deploy="all">一键发布三站</button>
            <button type="button" class="btn btn-secondary" data-deploy="site">仅发博客</button>
            <button type="button" class="btn btn-secondary" data-deploy="app">仅发个人空间</button>
            <button type="button" class="btn btn-secondary" data-deploy="dl">仅发下载站</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">后端 sync-server 源码同步与升级</h2>
              <p class="card-sub">比对本地 <code class="mono">deploy/sync-server/</code> 核心文件 SHA-256（绝不动 .env / data / downloads）</p>
            </div>
            <span class="pill ${bSync.inSync ? 'ok' : 'warn'}">${bSync.inSync ? '版本一致' : `${bSync.diffs.length} 项差异`}</span>
          </div>
          ${bSync.diffs.length ? `
            <div class="row-list" style="margin-bottom:12px">
              ${bSync.diffs.map((it) => `
                <div class="row-item row-item-compact">
                  <span class="mono">${esc(it.file)}</span>
                  <span class="pill warn">${it.status === 'missing-remote' ? '远端缺失' : `${esc(it.remoteSha)} → ${esc(it.localSha)}`}</span>
                </div>`).join('')}
            </div>` : '<p class="stat-sub" style="margin:0 0 12px">阿里云线上后端核心脚本与本机仓库完全一致。</p>'}
          <button type="button" id="syncBackendBtn" class="btn ${bSync.inSync ? 'btn-secondary' : 'btn-primary'}">
            同步后端代码并重建校验
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">上线前置体检（DNS · Caddy 镜像 · 端口 · CORS）</h2>
            <p class="card-sub">切换正式 HTTPS 前先跑一遍体检，避免国内拉镜像超时或域名解析未生效导致中断</p>
          </div>
          <div class="row-actions">
            <button type="button" id="pullCaddyBtn" class="btn btn-secondary btn-sm">
              ${d.config.caddyImageReady ? '更新 Caddy 镜像' : '预拉取 Caddy 镜像'}
            </button>
            <button type="button" id="runPreflightBtn" class="btn btn-primary btn-sm">
              ${state.preflightLoading ? '体检中…' : '执行上线前置体检'}
            </button>
          </div>
        </div>

        ${pf ? `
          <div class="notice ${pf.ready ? 'ok' : 'warn'}">
            ${pf.ready ? '所有必需项均已通过，可执行正式 HTTPS 切换。' : '检测到阻断项（红色），建议先处理后再切换正式 HTTPS。'}
            <span style="float:right" class="mono">${esc(fmtLocalTime(pf.checkedAt, true))}</span>
          </div>
          <div class="row-list">
            ${(pf.checks || []).map((c) => `
              <div class="row-item">
                <div>
                  <strong>${esc(c.label)}</strong>
                  <small>${esc(c.detail)}</small>
                </div>
                <span class="pill ${c.status === 'ok' ? 'ok' : (c.status === 'warn' ? 'warn' : 'danger')}">
                  ${c.status === 'ok' ? '通过' : (c.status === 'warn' ? '提示' : '未就绪')}
                </span>
              </div>`).join('')}
          </div>
        ` : '<div class="stat-sub">尚未运行体检。点击右上角「执行上线前置体检」即可只读检测 DNS 解析、镜像缓存与 80/443 端口占用。</div>'}
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">ICP 备案通过 · 一键切换正式 HTTPS 向导</h2>
            <p class="card-sub">保留远端现有 compose 自定义项，启用 Caddy 80/443 自动申请证书；若启动或健康检查异常将自动回滚</p>
          </div>
          <span class="pill ${d.config.caddyEnabled ? 'ok' : 'warn'}">${d.config.caddyEnabled ? 'HTTPS 已启用' : '等待备案通过'}</span>
        </div>
        <form id="icpForm" style="max-width:560px">
          <div class="field">
            <label for="inIcpNo">ICP 备案号（写入 web/site/scripts/site-config.js 并同步发布）</label>
            <input id="inIcpNo" class="input" type="text" value="${esc(icp.icpNumber || '')}" placeholder="如：沪ICP备2026XXXXXX号-1" />
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="inMpsNo">公安备案号（选填）</label>
              <input id="inMpsNo" class="input" type="text" value="${esc(icp.mpsNumber || '')}" placeholder="如：沪公网安备 3101XXXXXXXXXX号" />
            </div>
            <div class="field">
              <label for="inMpsCode">公安备案编号（选填）</label>
              <input id="inMpsCode" class="input mono" type="text" value="${esc(icp.mpsCode || '')}" placeholder="如：3101XXXXXXXXXX" />
            </div>
          </div>
          <div class="field">
            <label class="check-row">
              <input id="inHide4318" type="checkbox" checked />
              <span>同时将 4318 裸端口收窄为仅监听 127.0.0.1（推荐）</span>
            </label>
          </div>
          <div class="field">
            <label class="check-row">
              <input id="inTightenCors" type="checkbox" ${hasDevCors ? 'checked' : ''} />
              <span>同步将 CORS 白名单收紧为仅 <code class="mono">https://app.donote.top</code></span>
            </label>
          </div>
          <button type="submit" id="icpSubmitBtn" class="btn btn-primary">备案已通过 · 一键启用 Caddy 自动 HTTPS</button>
        </form>
      </div>
    </div>`;
}

export function wireDeployView(ctx) {
  document.querySelectorAll('[data-deploy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.deploy;
      await withButtonBusy(btn, '打包同步中…', async () => {
        try {
          const res = await api('/api/deploy/web', { method: 'POST', body: JSON.stringify({ target }) });
          showToast('发布成功：' + res.deployed.join('，'));
          await ctx.refreshOverview({ force: true });
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });

  $('syncBackendBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('同步并重建后端 sync-server', '将把本机 deploy/sync-server/ 核心脚本覆盖到服务器并重新构建启动 donote-sync（不修改 .env 与数据目录；失败自动回滚）。')) return;
    await withButtonBusy($('syncBackendBtn'), '同步构建校验中…', async () => {
      try {
        const res = await api('/api/deploy/sync-server', { method: 'POST', body: '{}' });
        showToast(`后端同步并重建成功（共 ${res.files.length} 个文件）`);
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('runPreflightBtn')?.addEventListener('click', async () => {
    await withButtonBusy($('runPreflightBtn'), '体检中…', async () => {
      state.preflightLoading = true;
      try {
        state.preflight = await api('/api/deploy/preflight');
        showToast(state.preflight.ready ? '上线前置体检全部通过' : '体检完成，请查看未就绪项');
      } catch (err) {
        showToast(err.message);
      } finally {
        state.preflightLoading = false;
        ctx.renderStage();
      }
    });
  });

  $('pullCaddyBtn')?.addEventListener('click', async () => {
    await withButtonBusy($('pullCaddyBtn'), '拉取镜像中（最多 5 分钟）…', async () => {
      try {
        await api('/api/deploy/pull-caddy', { method: 'POST', body: '{}' });
        showToast('caddy:2-alpine 镜像已缓存就绪');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  $('icpForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const icpNumber = $('inIcpNo').value.trim();
    const mpsNumber = $('inMpsNo').value.trim();
    const mpsCode = $('inMpsCode').value.trim();
    const hideBarePort = $('inHide4318').checked;
    const tightenCors = $('inTightenCors').checked;
    if (!await askConfirm(
      '一键切换正式 HTTPS',
      '确认 ICP 备案已正式通过？此操作将发布官网与网页端、启用 Caddy 80/443 自动申请 HTTPS 证书；若异常将自动回滚至切换前配置。'
    )) return;
    await withButtonBusy($('icpSubmitBtn'), '切换并校验中…', async () => {
      try {
        const res = await api('/api/deploy/icp-https', {
          method: 'POST',
          body: JSON.stringify({ icpNumber, mpsNumber, mpsCode, hideBarePort, tightenCors })
        });
        showToast(res.updatedLocalSiteConfig
          ? 'Caddy HTTPS 已启用（已同步更新本地 site-config.js，记得 git commit）'
          : 'Caddy HTTPS 已启用并校验通过');
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}
