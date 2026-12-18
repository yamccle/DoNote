/**
 * [INPUT]: 接收总览数据中的提取码双源状态、私有下载站 dl.donote.top 部署状态、本机 outputs/ 候选构建与服务器安装包列表。
 * [OUTPUT]: 渲染私有直连下载站（dl.donote.top）管控、双源提取码与直达链接、本机磁盘零中转直传、拖拽上传及远端 SHA-256 校验视图。
 * [POS]: tools/cloud-console/ui/views 私有下载站与安装包分发中心模块。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc, fmtBytes, fmtLocalTime, state } from '../state.js';
import { CONSOLE_TOKEN, api, showToast, withButtonBusy } from '../api.js';
import { askConfirm } from '../modal.js';

export function renderDownloadsView(d) {
  const pass = d.config.passcode || '';
  const sourceLabel = d.config.passcodeSource === 'env'
    ? '来自 .env 兜底（作废时将自动清除）'
    : (d.config.passcodeSource === 'file' ? '热文件 .passcode 生效中' : '当前已关闭');
  const wSync = d.webSync || {};
  const dlReady = Boolean(d.config.dlExists);
  const dlBadgeClass = !dlReady ? 'warn' : (wSync.dlInSync ? 'ok' : 'warn');
  const dlBadgeText = !dlReady
    ? 'dl.donote.top 未发布'
    : (wSync.dlInSync ? 'dl.donote.top 已对齐' : 'dl.donote.top 有更新待发');
  const job = state.activeUploadJob;
  const disk = d.host?.disk || {};
  const candidates = Array.isArray(state.localCandidates) ? state.localCandidates : [];

  return `
    <div class="stage-inner">
      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">私有直连下载站（https://dl.donote.top）与临时提取码</h2>
            <p class="card-sub">独立子域名与博客主站隔离；热写入 <code class="mono">${esc(d.connection.remoteDir)}/downloads/.passcode</code> 秒级生效，无提取码不暴露任何文件名</p>
          </div>
          <div class="row-actions">
            <span class="pill ${dlBadgeClass}">${esc(dlBadgeText)}</span>
            <span class="pill ${pass ? 'ok' : ''}">${esc(sourceLabel)}</span>
          </div>
        </div>

        <div class="passcode-box" style="margin-bottom:14px">
          <span class="passcode-val" id="currentPassDisplay">${pass ? esc(pass) : '（未开启提取码）'}</span>
          <div class="row-actions">
            <a class="btn btn-secondary" href="https://dl.donote.top" target="_blank" rel="noopener noreferrer">打开下载站 ↗</a>
            <button type="button" id="publishDlBtn" class="btn btn-secondary">热发布下载页</button>
            <button type="button" id="copyDirectLinkBtn" class="btn btn-secondary" ${pass ? '' : 'disabled'}>复制含码直达链接</button>
            <button type="button" id="copyPassShareBtn" class="btn btn-secondary" ${pass ? '' : 'disabled'}>复制分享话术</button>
            <button type="button" id="genRandomPassBtn" class="btn btn-primary">随机生成并生效</button>
            <button type="button" id="disablePassBtn" class="btn btn-danger" ${pass ? '' : 'disabled'}>立即作废</button>
          </div>
        </div>

        <form id="customPassForm" class="row-actions" style="max-width:480px">
          <input id="inCustomPass" class="input mono" style="flex:1 1 240px" type="text" maxlength="64" placeholder="或手动输入自定义提取码（如 DONOTE-2026）" value="${esc(pass)}" />
          <button type="submit" id="customPassBtn" class="btn btn-secondary">设置提取码</button>
        </form>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">本机最新构建一键直传（零浏览器中转）</h2>
            <p class="card-sub">直接从本机 <code class="mono">outputs/</code> 经 SSH 原子流式传输到 ECS，不经浏览器内存，零临时文件冗余（服务器当前剩余 ${fmtBytes(disk.avail || 0)}）</p>
          </div>
          <button type="button" id="refreshCandidatesBtn" class="btn btn-secondary btn-sm">
            ${state.localCandidatesLoading ? '扫描中…' : '刷新本机构建'}
          </button>
        </div>

        <div class="row-list">
          ${state.localCandidates === null
            ? '<div class="stat-sub">正在扫描本机 outputs/ 最新构建…</div>'
            : (candidates.length
              ? candidates.slice(0, 6).map((c) => {
                  const uploaded = (d.downloads || []).some((f) => f.name === c.name && f.size === c.size);
                  return `
                  <div class="row-item">
                    <div>
                      <strong class="mono">${esc(c.name)}</strong>
                      <small>${fmtBytes(c.size)} · 本机生成于 ${esc(fmtLocalTime(c.mtime))} · <span class="mono">${esc(c.relPath)}</span></small>
                    </div>
                    <div class="row-actions">
                      ${uploaded ? '<span class="pill ok">服务器已有同体积版本</span>' : ''}
                      <button type="button" class="btn ${uploaded ? 'btn-secondary' : 'btn-primary'} btn-sm" data-upload-local="${esc(c.relPath)}" ${job?.status === 'uploading' ? 'disabled' : ''}>
                        ${uploaded ? '重新覆盖直传' : '一键直传到服务器'}
                      </button>
                    </div>
                  </div>`;
                }).join('')
              : '<div class="stat-sub">本机 outputs/ 暂未发现 DoNote-*.exe / .zip 安装包，可使用下方拖拽区上传任意文件。</div>')}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">服务器安装包列表（${(d.downloads || []).length} 个文件）</h2>
            <p class="card-sub">上传后 <code class="mono">https://dl.donote.top</code> 凭提取码自动读取最新列表；原子替换不中断下载中访客，保留 ≥ 1 GB 磁盘余量</p>
          </div>
        </div>

        <div id="uploadDropzone" class="dropzone" style="margin-bottom:14px">
          <p>或点击选择 / 拖拽任意安装包到此处上传</p>
          <small>支持 DoNote-Setup-x64-*.exe / DoNote-Windows-x64-*.zip / DoNote-Update-*.zip（单文件上限 2 GiB）</small>
          <input id="uploadFileInput" type="file" hidden />
        </div>

        <div id="uploadStatusNotice" class="notice ${job?.status === 'done' ? 'ok' : (job?.status === 'error' ? 'err' : '')}" ${job ? '' : 'hidden'}>
          ${job ? `
            <div>${esc(job.message)}</div>
            ${job.status === 'uploading' ? `<div class="bar" style="margin-top:8px"><i style="width:${Math.min(100, job.percent || 0)}%;background:var(--accent)"></i></div>` : ''}
          ` : ''}
        </div>

        <div class="row-list">
          ${(d.downloads || []).map((f) => {
            const sha = state.dlChecksums?.[f.name] || '';
            return `
            <div class="row-item">
              <div>
                <strong class="mono">${esc(f.name)}</strong>
                <small>${fmtBytes(f.size)} · 上传于 ${esc(fmtLocalTime(f.mtime, true))}</small>
                ${sha ? `<small class="mono" style="user-select:all;color:var(--ok)">SHA-256: ${esc(sha)}</small>` : ''}
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-sha-dl="${esc(f.name)}">${sha ? '复制 SHA' : '校验 SHA-256'}</button>
                <button type="button" class="btn btn-danger btn-sm" data-del-dl="${esc(f.name)}">删除</button>
              </div>
            </div>`;
          }).join('') || '<div class="stat-sub">服务器 /downloads 目录暂无安装包，点击上方「一键直传到服务器」即可立即生效。</div>'}
        </div>
      </div>
    </div>`;
}

export function wireDownloadsView(ctx) {
  const loadCandidates = async () => {
    if (state.localCandidatesLoading) return;
    state.localCandidatesLoading = true;
    try {
      const res = await api('/api/downloads/local-candidates');
      state.localCandidates = res.candidates || [];
    } catch {
      state.localCandidates = [];
    } finally {
      state.localCandidatesLoading = false;
      if (state.view === 'downloads') ctx.renderStage();
    }
  };
  if (state.localCandidates === null && !state.localCandidatesLoading) {
    loadCandidates();
  }

  $('refreshCandidatesBtn')?.addEventListener('click', () => loadCandidates());

  $('publishDlBtn')?.addEventListener('click', async () => {
    await withButtonBusy($('publishDlBtn'), '发布中…', async () => {
      try {
        const res = await api('/api/deploy/web', { method: 'POST', body: JSON.stringify({ target: 'dl' }) });
        showToast('发布成功：' + (res.deployed || []).join('，'));
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  const setPass = async (btn, passcode, okMsg) => {
    await withButtonBusy(btn, '生效中…', async () => {
      try {
        await api('/api/downloads/passcode', { method: 'POST', body: JSON.stringify({ passcode }) });
        showToast(okMsg);
        await ctx.refreshOverview({ force: true });
      } catch (err) {
        showToast(err.message);
      }
    });
  };

  $('genRandomPassBtn')?.addEventListener('click', () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'DN-';
    const arr = crypto.getRandomValues(new Uint8Array(6));
    for (const b of arr) code += chars[b % chars.length];
    setPass($('genRandomPassBtn'), code, `新提取码 ${code} 已秒级生效`);
  });

  $('disablePassBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('作废临时提取码', '作废后外部访客将无法再通过 https://dl.donote.top 浏览或下载安装包（若 .env 含旧兜底提取码也将一并清除）。', '立即作废', true)) return;
    await setPass($('disablePassBtn'), '', '已彻底作废临时提取码');
  });

  $('copyDirectLinkBtn')?.addEventListener('click', async () => {
    const pass = state.data?.config?.passcode || '';
    const link = `https://dl.donote.top/?code=${encodeURIComponent(pass)}`;
    try {
      await navigator.clipboard.writeText(link);
      showToast('已复制含提取码直达链接（打开即自动验证）');
    } catch {
      showToast('复制失败，请手动复制链接');
    }
  });

  $('copyPassShareBtn')?.addEventListener('click', async () => {
    const pass = state.data?.config?.passcode || '';
    const txt = `读咯学习笔记（DoNote）国内服务器高速直连下载：\n地址：https://dl.donote.top\n临时提取码：${pass}\n打开链接输入提取码即可选择最新版安装包高速下载（支持断点续传）。`;
    try {
      await navigator.clipboard.writeText(txt);
      showToast('已复制分享话术与提取码');
    } catch {
      showToast('复制失败，请手动选中提取码复制');
    }
  });

  $('customPassForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('inCustomPass').value.trim();
    setPass($('customPassBtn'), val, val ? `提取码 ${val} 已秒级生效` : '已关闭提取码');
  });

  document.querySelectorAll('[data-upload-local]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const relPath = btn.dataset.uploadLocal;
      if (!relPath) return;
      if (state.activeUploadJob?.status === 'uploading') {
        showToast('已有文件正在上传中，请稍候完成再上传下一个');
        return;
      }
      await withButtonBusy(btn, '启动中…', async () => {
        try {
          const json = await api('/api/downloads/upload-local', {
            method: 'POST',
            body: JSON.stringify({ relPath })
          });
          state.activeUploadJob = {
            id: json.jobId,
            fileName: json.fileName,
            percent: 0,
            status: 'uploading',
            message: `已进入本机磁盘直传通道：${json.fileName}…`
          };
          ctx.updateJobBanner();
          ctx.renderStage();
          ctx.startJobPolling(json.jobId);
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });

  const dz = $('uploadDropzone');
  const fi = $('uploadFileInput');
  const startUpload = async (file) => {
    if (!file) return;
    if (state.activeUploadJob?.status === 'uploading') {
      showToast('已有文件正在上传中，请稍候完成再上传下一个');
      return;
    }
    state.activeUploadJob = {
      id: '',
      fileName: file.name,
      percent: 0,
      status: 'uploading',
      message: `正在接收 ${file.name}（${fmtBytes(file.size)}）并检查服务器磁盘空间…`
    };
    ctx.updateJobBanner();
    ctx.renderStage();

    try {
      const res = await fetch('/api/downloads/upload', {
        method: 'POST',
        headers: { 'X-Console-Token': CONSOLE_TOKEN, 'X-File-Name': encodeURIComponent(file.name) },
        body: file
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      if (!res.ok || !json?.ok) throw new Error(json?.error || `上传失败（HTTP ${res.status}）`);
      state.activeUploadJob.id = json.jobId;
      state.activeUploadJob.message = `已进入原子流式传输通道：${json.fileName}…`;
      ctx.startJobPolling(json.jobId);
    } catch (err) {
      state.activeUploadJob = {
        id: '',
        fileName: file.name,
        percent: 0,
        status: 'error',
        message: err.message
      };
      ctx.updateJobBanner();
      ctx.renderStage();
    }
  };

  dz?.addEventListener('click', () => fi?.click());
  fi?.addEventListener('change', () => { const f = fi.files?.[0]; fi.value = ''; startUpload(f); });
  dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
  dz?.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz?.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); startUpload(e.dataTransfer?.files?.[0]); });

  document.querySelectorAll('[data-sha-dl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.shaDl;
      if (state.dlChecksums?.[name]) {
        try {
          await navigator.clipboard.writeText(state.dlChecksums[name]);
          showToast(`已复制 ${name} 的 SHA-256`);
        } catch { showToast('复制失败，请手动选中复制'); }
        return;
      }
      await withButtonBusy(btn, '计算中…', async () => {
        try {
          const res = await api(`/api/downloads/checksum?name=${encodeURIComponent(name)}`);
          state.dlChecksums[name] = res.sha256 || '';
          showToast(`SHA-256 校验完成：${(res.sha256 || '').slice(0, 16)}…`);
          ctx.renderStage();
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });

  document.querySelectorAll('[data-del-dl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.delDl;
      if (!await askConfirm('删除服务器安装包', `确定删除 ${name} 吗？删除后立即释放服务器磁盘空间。`, '确认删除', true)) return;
      await withButtonBusy(btn, '删除中…', async () => {
        try {
          await api('/api/downloads/file', { method: 'DELETE', body: JSON.stringify({ name }) });
          showToast(`已删除 ${name}`);
          await ctx.refreshOverview({ force: true });
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  });
}
