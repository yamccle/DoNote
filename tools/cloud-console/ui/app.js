/**
 * [INPUT]: 通过本机 127.0.0.1 API（携带 X-Console-Token）与 server.mjs / ops-api.mjs 交互。
 * [OUTPUT]: 渲染总览仪表盘、安全与配置、安装包与提取码、存储与 DNE2、官网与 HTTPS 发布、实时日志与快照六大视图。
 * [POS]: tools/cloud-console 前端状态与视图控制器。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
const CONSOLE_TOKEN = document.querySelector('meta[name="console-token"]')?.content || '';
const $ = (id) => document.getElementById(id);

const VIEW_TITLES = {
  overview: '总览仪表盘',
  security: '安全与配置',
  downloads: '安装包与提取码分发中心',
  storage: '存储治理与 DNE2 加密体检',
  deploy: '官网发布与备案 HTTPS 切换',
  logs: '实时容器日志与索引快照'
};

const state = {
  view: 'overview',
  data: null,
  loading: false,
  error: '',
  lastRotatedToken: '',
  logContainer: 'donote-sync',
  logFilter: '',
  logLines: [],
  logEs: null
};

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtBytes(b) {
  const n = Number(b) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

function fmtUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分 ${s % 60} 秒`;
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      'X-Console-Token': CONSOLE_TOKEN,
      ...(opts.body && !(opts.body instanceof ArrayBuffer) && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    }
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

function askConfirm(title, body, okLabel = '确认执行', danger = false) {
  return new Promise((resolve) => {
    $('confirmTitle').textContent = title;
    $('confirmBody').textContent = body;
    const btn = $('confirmOkBtn');
    btn.textContent = okLabel;
    btn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    $('confirmModal').hidden = false;

    const cleanup = (ans) => {
      $('confirmModal').hidden = true;
      btn.onclick = null;
      resolve(ans);
    };
    btn.onclick = () => cleanup(true);
    $('confirmModal').querySelectorAll('[data-close-modal]').forEach((el) => {
      el.onclick = () => cleanup(false);
    });
  });
}

function closeLogStream() {
  if (state.logEs) {
    try { state.logEs.close(); } catch {}
    state.logEs = null;
  }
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

function renderOverviewView(d) {
  const disk = d.host.disk;
  const mem = d.host.mem;
  const memPct = mem.total ? Math.round((mem.used / mem.total) * 100) : 0;
  const blobs = d.blobs || {};
  const dne2Pct = blobs.total ? Math.round(((blobs.dne2 || 0) / blobs.total) * 100) : 0;
  const totalRecords = (d.spaces || []).reduce((acc, s) => acc + (s.recordCount || 0), 0);
  const diskColor = disk.pct >= 90 ? 'var(--danger)' : (disk.pct >= 80 ? 'var(--warn)' : 'var(--accent)');
  const cats = blobs.categories || {};
  const quota = Math.max(1, d.config.quotaBytes || 1);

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
          <div class="stat-sub">剩余 ${fmtBytes(disk.avail)} / 共 ${fmtBytes(disk.total)}</div>
        </div>
        <div class="card">
          <div class="stat-label">CPU / 内存负载</div>
          <div class="stat-val">${memPct}%</div>
          <div class="bar"><i style="width:${memPct}%;background:var(--accent)"></i></div>
          <div class="stat-sub">${d.host.cpuCores} 核负载 ${d.host.load[0].toFixed(2)} · 内存 ${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}</div>
        </div>
        <div class="card">
          <div class="stat-label">云端零知识资料库</div>
          <div class="stat-val">${totalRecords} <span style="font-size:0.85rem;font-weight:500">条</span></div>
          <div class="bar">
            <i style="width:${dne2Pct}%;background:var(--ok)" title="DNE2"></i>
            <i style="width:${100 - dne2Pct}%;background:#94a3b8" title="DNE1"></i>
          </div>
          <div class="stat-sub">DNE2 流式 ${blobs.dne2 || 0} / 总附件 ${blobs.total || 0}（${fmtBytes(blobs.totalBytes)}）</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">容器与服务控制</h2>
              <p class="card-sub">所有操作走免密 SSH 通道，不暴露任何公网后台</p>
            </div>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-secondary" data-docker-action="restart">重启服务</button>
              <button type="button" class="btn btn-primary" data-docker-action="recreate">重载 .env</button>
            </div>
          </div>
          <div class="row-list">
            ${(d.containers || []).map((c) => `
              <div class="row-item">
                <div>
                  <strong class="mono">${esc(c.name)}</strong>
                  <small>${esc(c.status)}${c.ports ? ' · ' + esc(c.ports) : ''}</small>
                </div>
                <span class="pill ${/^Up/i.test(c.status) ? 'ok' : 'danger'}">${/^Up/i.test(c.status) ? '在线' : '离线'}</span>
              </div>`).join('') || '<div class="stat-sub">未检测到 donote-* 容器</div>'}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">存储配额与分类分布</h2>
              <p class="card-sub">当前配额上限 ${fmtBytes(quota)}（已用 ${fmtBytes(blobs.totalBytes)}）</p>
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
            <div class="row-item"><span>PDF 文献</span><strong class="mono">${fmtBytes(cats.pdf)}</strong></div>
            <div class="row-item"><span>视频 / 音频</span><strong class="mono">${fmtBytes(cats.media)}</strong></div>
            <div class="row-item"><span>图片配图</span><strong class="mono">${fmtBytes(cats.image)}</strong></div>
            <div class="row-item"><span>其他附件</span><strong class="mono">${fmtBytes(cats.other)}</strong></div>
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
          <div class="row-item"><span>网页登录账号</span><strong class="mono">${esc(d.config.webUser || '未配置')}</strong></div>
          <div class="row-item"><span>下载临时提取码</span><span class="pill ${d.config.passcode ? 'ok' : ''}">${d.config.passcode ? '已开启' : '未开启'}</span></div>
          <div class="row-item"><span>Caddy HTTPS</span><span class="pill ${d.config.caddyEnabled ? 'ok' : 'warn'}">${d.config.caddyEnabled ? '已启用' : '待备案切换'}</span></div>
          <div class="row-item"><span>可清理旧备份</span><strong class="mono">${(d.backups || []).length} 份</strong></div>
        </div>
      </div>
    </div>`;
}

function renderSecurityView(d) {
  return `
    <div class="stage-inner">
      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">私人网页端零知识登录账号</h2>
              <p class="card-sub">口令仅在本机离线计算不可逆 scrypt 哈希，明文绝不上传服务器</p>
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
            <button type="submit" class="btn btn-primary">本机计算哈希并热更新服务器</button>
          </form>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">CORS 允许来源白名单</h2>
              <p class="card-sub">多个来源用英文逗号分隔，备案通过后可移除 127.0.0.1 测试来源</p>
            </div>
          </div>
          <form id="corsForm">
            <div class="field">
              <label for="inCors">DONOTE_SYNC_CORS_ORIGINS</label>
              <textarea id="inCors" class="textarea mono" rows="3" required>${esc(d.config.corsOrigins)}</textarea>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="submit" class="btn btn-primary">保存白名单并生效</button>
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
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
            <button type="button" id="rotateTokenBtn" class="btn btn-danger">一键轮换 64 位新令牌</button>
          </div>
          <div id="newTokenReveal" class="notice ok" ${state.lastRotatedToken ? '' : 'hidden'}>
            ${state.lastRotatedToken ? `
              <div style="margin-bottom:8px">新令牌已生效（请立刻复制到 PC 端设置中）：</div>
              <code class="mono" style="display:block;word-break:break-all;user-select:all;margin-bottom:10px">${esc(state.lastRotatedToken)}</code>
              <div style="display:flex;gap:8px">
                <button type="button" id="copyRotatedTokenBtn" class="btn btn-primary" style="padding:4px 10px;font-size:0.78rem">复制新令牌</button>
                <button type="button" id="dismissRotatedTokenBtn" class="btn btn-secondary" style="padding:4px 10px;font-size:0.78rem">我已保存，隐藏</button>
              </div>` : ''}
          </div>

          <form id="quotaForm" style="padding-top:12px;border-top:1px solid var(--line)">
            <div class="field">
              <label for="inQuota">单账号云端存储配额（GiB）</label>
              <div style="display:flex;gap:8px">
                <input id="inQuota" class="input mono" type="number" min="5" max="2048" value="${Math.round((d.config.quotaBytes || 34359738368) / 1073741824)}" style="max-width:140px" />
                <button type="submit" class="btn btn-secondary">更新配额</button>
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
            若因你自己手误连续输错密码被锁，或更换网络后需要立刻清空内存拦截表，点击下方按钮 1 秒解封（不影响任何资料与磁盘数据）。
          </p>
          <button type="button" id="resetRateBtn" class="btn btn-secondary">立即重置防爆破限流表</button>
        </div>
      </div>
    </div>`;
}

function renderDownloadsView(d) {
  const pass = d.config.passcode || '';
  return `
    <div class="stage-inner">
      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">官网「国内服务器直连」临时提取码</h2>
            <p class="card-sub">热写入 <code class="mono">/opt/donote-sync/downloads/.passcode</code>，1 秒即时生效，无需重启容器</p>
          </div>
          <span class="pill ${pass ? 'ok' : ''}">${pass ? '直连通道已开启' : '当前已关闭'}</span>
        </div>

        <div class="passcode-box" style="margin-bottom:14px">
          <span class="passcode-val" id="currentPassDisplay">${pass ? esc(pass) : '（未开启提取码）'}</span>
          <button type="button" id="copyPassShareBtn" class="btn btn-secondary" ${pass ? '' : 'disabled'}>复制分享话术</button>
          <button type="button" id="genRandomPassBtn" class="btn btn-primary">随机生成并立即生效</button>
          <button type="button" id="disablePassBtn" class="btn btn-danger" ${pass ? '' : 'disabled'}>立即作废</button>
        </div>

        <form id="customPassForm" style="display:flex;gap:8px;max-width:460px">
          <input id="inCustomPass" class="input mono" type="text" maxlength="64" placeholder="或手动输入自定义提取码（如 DONOTE-2026）" value="${esc(pass)}" />
          <button type="submit" class="btn btn-secondary">设置提取码</button>
        </form>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">服务器安装包列表（${(d.downloads || []).length} 个文件）</h2>
            <p class="card-sub">支持拖拽本机 <code class="mono">outputs/</code> 下的安装包直接 SCP 上传</p>
          </div>
        </div>

        <div id="uploadDropzone" class="dropzone" style="margin-bottom:14px">
          <p>点击选择或拖拽安装包到此处上传</p>
          <small>支持 DoNote-Setup-x64-*.exe / DoNote-Windows-x64-*.zip / DoNote-Update-*.zip，自动断点续传下载</small>
          <input id="uploadFileInput" type="file" hidden />
        </div>
        <div id="uploadStatusNotice" class="notice" hidden></div>

        <div class="row-list">
          ${(d.downloads || []).map((f) => `
            <div class="row-item">
              <div>
                <strong class="mono">${esc(f.name)}</strong>
                <small>${fmtBytes(f.size)} · 上传于 ${esc(String(f.mtime || '').slice(0, 19).replace('T', ' '))}</small>
              </div>
              <button type="button" class="btn btn-danger" data-del-dl="${esc(f.name)}" style="padding:5px 10px;font-size:0.78rem">删除</button>
            </div>`).join('') || '<div class="stat-sub">服务器 /downloads 目录暂无安装包，上传后即可供官网凭提取码直连下载。</div>'}
        </div>
      </div>
    </div>`;
}

function renderStorageView(d) {
  const b = d.blobs || {};
  const dne2Pct = b.total ? ((b.dne2 || 0) / b.total) * 100 : 0;
  return `
    <div class="stage-inner">
      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">加密格式分布（DNE2 流式 vs DNE1）</h2>
              <p class="card-sub">>= 8 MiB 的大 PDF / 视频升级为 DNE2 后，网页端 3 Mbps 下可 3 秒随机翻页</p>
            </div>
          </div>
          <div class="bar" style="height:12px;margin:10px 0 12px">
            <i style="width:${dne2Pct.toFixed(1)}%;background:var(--ok)"></i>
            <i style="width:${(100 - dne2Pct).toFixed(1)}%;background:#94a3b8"></i>
          </div>
          <div class="row-list">
            <div class="row-item"><span>DNE2 按块流式加密</span><strong class="mono">${b.dne2 || 0} 个 · ${fmtBytes(b.dne2Bytes)}</strong></div>
            <div class="row-item"><span>DNE1 整块加密（小文件/存量）</span><strong class="mono">${b.dne1 || 0} 个 · ${fmtBytes(b.dne1Bytes)}</strong></div>
            <div class="row-item"><span>磁盘剩余可用空间</span><strong class="mono">${fmtBytes(d.host.disk.avail)} / ${fmtBytes(d.host.disk.total)}</strong></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div>
              <h2 class="card-title">工作台空间与已接入设备</h2>
              <p class="card-sub">服务器当前激活的同步空间索引</p>
            </div>
          </div>
          <div class="row-list">
            ${(d.spaces || []).map((sp) => `
              <div class="row-item">
                <div>
                  <strong class="mono">${esc(sp.profileId)}</strong>
                  <small>${sp.recordCount} 条记录 · 游标 #${sp.cursor} · ${sp.e2eeActive ? 'E2EE 已启用' : '明文'}</small>
                  ${(sp.devices || []).map((dev) => `<small>设备：${esc(dev.deviceName || dev.deviceId)}（${esc(String(dev.lastSeenAt || '').slice(0, 16).replace('T', ' '))}）</small>`).join('')}
                </div>
                <span class="pill ok">活跃</span>
              </div>`).join('') || '<div class="stat-sub">暂无同步空间</div>'}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">可清理的历史备份文件（${(d.backups || []).length} 份）</h2>
            <p class="card-sub">升级迁移或改配置前自动留下的安全备份，确认线上稳定后可一键释放空间</p>
          </div>
          <button type="button" id="cleanAllBaksBtn" class="btn btn-danger" ${(d.backups || []).length ? '' : 'disabled'}>一键清理全部旧备份</button>
        </div>
        <div class="row-list">
          ${(d.backups || []).map((bk) => `
            <div class="row-item">
              <div>
                <strong class="mono">${esc(bk.name)}</strong>
                <small>${bk.scope === 'data' ? '/data/' : '/opt/donote-sync/'} · ${fmtBytes(bk.size)} · ${esc(String(bk.mtime || '').slice(0, 19).replace('T', ' '))}</small>
              </div>
              <span class="pill">备份</span>
            </div>`).join('') || '<div class="stat-sub">当前很干净，无历史备份残留。</div>'}
        </div>
      </div>
    </div>`;
}

function renderDeployView(d) {
  return `
    <div class="stage-inner">
      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">一键发布本地官网与私人网页端</h2>
            <p class="card-sub">将本机 <code class="mono">web/site</code> 与 <code class="mono">web/app</code> 原子打包同步到服务器</p>
          </div>
          <div style="display:flex;gap:6px">
            <span class="pill ${d.config.siteExists ? 'ok' : ''}">官网：${d.config.siteExists ? '已上传' : '未上传'}</span>
            <span class="pill ${d.config.webAppExists ? 'ok' : ''}">网页端：${d.config.webAppExists ? '已上传' : '未上传'}</span>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary" data-deploy="both">一键发布官网 + 网页端</button>
          <button type="button" class="btn btn-secondary" data-deploy="site">仅发布 donote.top 官网</button>
          <button type="button" class="btn btn-secondary" data-deploy="app">仅发布 app.donote.top 网页端</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">ICP 备案通过 · 一键切换正式 HTTPS 向导</h2>
            <p class="card-sub">备案未通过前请暂勿启用 80/443；收到备案通过短信后，填好备案号点一下自动全量切换</p>
          </div>
          <span class="pill ${d.config.caddyEnabled ? 'ok' : 'warn'}">${d.config.caddyEnabled ? 'HTTPS 已启用' : '等待备案通过'}</span>
        </div>
        <form id="icpForm" style="max-width:520px">
          <div class="field">
            <label for="inIcpNo">ICP 备案号（将自动写入官网页脚并重新发布）</label>
            <input id="inIcpNo" class="input" type="text" placeholder="如：沪ICP备2026XXXXXX号-1" />
          </div>
          <div class="field" style="display:flex;align-items:center;gap:8px">
            <input id="inHide4318" type="checkbox" checked style="width:auto" />
            <label for="inHide4318" style="margin:0;cursor:pointer">同时将 4318 裸端口收窄为仅监听 127.0.0.1（推荐）</label>
          </div>
          <button type="submit" class="btn btn-primary">备案已通过 · 一键启用 Caddy 自动 HTTPS</button>
        </form>
      </div>
    </div>`;
}

function renderLogsView() {
  return `
    <div class="stage-inner">
      <div class="card">
        <div class="card-head" style="flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <select id="logContainerSel" class="select" style="width:auto">
              <option value="donote-sync" ${state.logContainer === 'donote-sync' ? 'selected' : ''}>donote-sync（同步主服务）</option>
              <option value="donote-caddy" ${state.logContainer === 'donote-caddy' ? 'selected' : ''}>donote-caddy（HTTPS 网关）</option>
            </select>
            <input id="logFilterInput" class="input" type="search" value="${esc(state.logFilter)}" placeholder="关键词过滤（如 401 / 429 / login）…" style="width:240px" />
            <button type="button" id="reconnectLogBtn" class="btn btn-secondary">重新拉取日志</button>
          </div>
          <a id="downloadStateLink" class="btn btn-primary" href="/api/snapshot/state?token=${encodeURIComponent(CONSOLE_TOKEN)}">下载 state.json 索引快照</a>
        </div>
        <pre id="logTerminal" class="terminal">正在连接实时日志流…</pre>
      </div>
    </div>`;
}

function renderLogLines() {
  const term = $('logTerminal');
  if (!term) return;
  const q = state.logFilter.trim().toLowerCase();
  const filtered = q ? state.logLines.filter((l) => l.toLowerCase().includes(q)) : state.logLines;
  term.textContent = filtered.length ? filtered.join('\n') : '（暂无匹配日志）';
  term.scrollTop = term.scrollHeight;
}

function connectLogStream() {
  closeLogStream();
  state.logLines = [];
  renderLogLines();
  const es = new EventSource(`/api/logs/stream?container=${encodeURIComponent(state.logContainer)}&tail=150&token=${encodeURIComponent(CONSOLE_TOKEN)}`);
  state.logEs = es;
  es.onmessage = (ev) => {
    try { state.logLines.push(JSON.parse(ev.data)); } catch { state.logLines.push(ev.data); }
    if (state.logLines.length > 1000) state.logLines.splice(0, state.logLines.length - 1000);
    renderLogLines();
  };
  es.onerror = () => {
    if (state.logLines.length === 0) {
      state.logLines.push('[提示] 日志流连接中断或目标容器尚未启动。');
      renderLogLines();
    }
  };
}

function renderStage() {
  updateTopChrome();
  if (state.view !== 'logs') closeLogStream();

  if (!state.data && state.error) {
    $('stage').innerHTML = `
      <div class="stage-inner">
        <div class="card">
          <h2 class="card-title" style="color:var(--danger)">无法连接到服务器</h2>
          <p class="card-sub" style="margin-bottom:14px">${esc(state.error)}</p>
          <div style="display:flex;gap:8px">
            <button type="button" id="retryBtn" class="btn btn-primary">重试连接</button>
            <button type="button" id="editConnFromErrBtn" class="btn btn-secondary">检查 SSH 主机配置</button>
          </div>
        </div>
      </div>`;
    $('retryBtn')?.addEventListener('click', () => refreshOverview());
    $('editConnFromErrBtn')?.addEventListener('click', openConnModal);
    return;
  }
  if (!state.data) {
    $('stage').innerHTML = '<div class="stage-inner"><div class="card">正在通过免密 SSH 采集阿里云服务器状态…</div></div>';
    return;
  }

  const d = state.data;
  if (state.view === 'overview') $('stage').innerHTML = renderOverviewView(d);
  else if (state.view === 'security') $('stage').innerHTML = renderSecurityView(d);
  else if (state.view === 'downloads') $('stage').innerHTML = renderDownloadsView(d);
  else if (state.view === 'storage') $('stage').innerHTML = renderStorageView(d);
  else if (state.view === 'deploy') $('stage').innerHTML = renderDeployView(d);
  else if (state.view === 'logs') {
    $('stage').innerHTML = renderLogsView();
    connectLogStream();
  }
  wireStageEvents();
}

function wireStageEvents() {
  // Overview container actions
  document.querySelectorAll('[data-docker-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.dockerAction;
      const label = action === 'recreate' ? '重载 .env 并重建容器' : '重启同步容器';
      if (!await askConfirm(label, `确定要执行「${label}」吗？期间同步会短暂中断约 2 秒。`)) return;
      btn.disabled = true;
      try {
        await api('/api/container/action', { method: 'POST', body: JSON.stringify({ action }) });
        showToast(`${label}成功`);
        await refreshOverview();
      } catch (err) { showToast(err.message); } finally { btn.disabled = false; }
    });
  });

  // Security forms
  $('webAuthForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('inWebUser').value.trim();
    const passphrase = $('inWebPass').value.trim();
    if (!await askConfirm('更新网页端登录账号', `将在本机离线计算账号「${username}」的零知识 scrypt 哈希并重载容器，明文口令不上传。`)) return;
    try {
      await api('/api/config/web-auth', { method: 'POST', body: JSON.stringify({ username, passphrase }) });
      $('inWebPass').value = '';
      showToast('网页端账号哈希已更新并生效');
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });

  $('corsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/config/cors', { method: 'POST', body: JSON.stringify({ origins: $('inCors').value }) });
      showToast('CORS 白名单已更新并重载生效');
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });
  $('presetProdCorsBtn')?.addEventListener('click', () => { $('inCors').value = 'https://app.donote.top'; });

  $('rotateTokenBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('轮换 Bearer Token', '生成新令牌后，原令牌立即失效，你需要把新令牌粘贴回 PC 端 DoNote 设置中。确认轮换？', '确认轮换', true)) return;
    try {
      const res = await api('/api/config/rotate-token', { method: 'POST', body: '{}' });
      state.lastRotatedToken = res.newToken || '';
      showToast('已轮换新令牌，请复制并更新到 PC 端配置');
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });
  $('copyRotatedTokenBtn')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.lastRotatedToken || '');
      showToast('已复制新令牌到剪贴板');
    } catch { showToast('复制失败，请手动选中复制'); }
  });
  $('dismissRotatedTokenBtn')?.addEventListener('click', () => {
    state.lastRotatedToken = '';
    renderStage();
  });

  $('quotaForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const quotaGiB = Number($('inQuota').value);
    try {
      await api('/api/config/quota', { method: 'POST', body: JSON.stringify({ quotaGiB }) });
      showToast(`云端配额已调整为 ${quotaGiB} GiB`);
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });

  $('resetRateBtn')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/security/reset-ratelimit', { method: 'POST', body: '{}' });
      showToast(res.message);
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });

  // Downloads & Passcode
  const setPass = async (passcode, okMsg) => {
    try {
      await api('/api/downloads/passcode', { method: 'POST', body: JSON.stringify({ passcode }) });
      showToast(okMsg);
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  };
  $('genRandomPassBtn')?.addEventListener('click', () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'DN-';
    const arr = crypto.getRandomValues(new Uint8Array(6));
    for (const b of arr) code += chars[b % chars.length];
    setPass(code, `新提取码 ${code} 已秒级生效`);
  });
  $('disablePassBtn')?.addEventListener('click', async () => {
    if (!await askConfirm('作废临时提取码', '作废后外部访客将无法再通过国内服务器直连下载安装包（随时可重新开启）。', '立即作废', true)) return;
    await setPass('', '已作废临时提取码');
  });
  $('copyPassShareBtn')?.addEventListener('click', async () => {
    const pass = state.data?.config?.passcode || '';
    const txt = `DoNote 国内服务器直连下载提取码：${pass}\n打开官网 https://donote.top 点击「免费下载」→ 切换到「国内服务器直连」输入提取码即可高速下载。`;
    try {
      await navigator.clipboard.writeText(txt);
      showToast('已复制分享话术与提取码');
    } catch { showToast('复制失败，请手动选中提取码复制'); }
  });
  $('customPassForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('inCustomPass').value.trim();
    setPass(val, val ? `提取码 ${val} 已秒级生效` : '已关闭提取码');
  });

  // Drag & drop SCP upload
  const dz = $('uploadDropzone');
  const fi = $('uploadFileInput');
  const startUpload = async (file) => {
    if (!file) return;
    const notice = $('uploadStatusNotice');
    notice.hidden = false;
    notice.className = 'notice';
    notice.textContent = `正在接收 ${file.name}（${fmtBytes(file.size)}）并启动 SCP 上传…`;
    try {
      const res = await fetch('/api/downloads/upload', {
        method: 'POST',
        headers: { 'X-Console-Token': CONSOLE_TOKEN, 'X-File-Name': encodeURIComponent(file.name) },
        body: file
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || '上传失败');
      notice.textContent = `已进入 SCP 传输队列：${json.fileName}，正在上传到阿里云…`;
      const poll = async () => {
        const st = await api(`/api/jobs/${json.jobId}`);
        if (st.job.status === 'done') {
          notice.className = 'notice ok';
          notice.textContent = st.job.message;
          showToast(st.job.message);
          await refreshOverview();
        } else if (st.job.status === 'error') {
          notice.className = 'notice err';
          notice.textContent = st.job.message;
        } else {
          setTimeout(poll, 1200);
        }
      };
      setTimeout(poll, 1000);
    } catch (err) {
      notice.className = 'notice err';
      notice.textContent = err.message;
    }
  };
  dz?.addEventListener('click', () => fi?.click());
  fi?.addEventListener('change', () => startUpload(fi.files?.[0]));
  dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
  dz?.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz?.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); startUpload(e.dataTransfer?.files?.[0]); });

  document.querySelectorAll('[data-del-dl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.delDl;
      if (!await askConfirm('删除服务器安装包', `确定删除 ${name} 吗？删除后立即释放服务器磁盘空间。`, '确认删除', true)) return;
      try {
        await api('/api/downloads/file', { method: 'DELETE', body: JSON.stringify({ name }) });
        showToast(`已删除 ${name}`);
        await refreshOverview();
      } catch (err) { showToast(err.message); }
    });
  });

  // Storage cleanup
  $('cleanAllBaksBtn')?.addEventListener('click', async () => {
    const items = state.data?.backups || [];
    if (!items.length) return;
    if (!await askConfirm('清理历史备份文件', `确定删除服务器上这 ${items.length} 份历史备份文件（仅删 .bak 备份，不动现网数据）？`, '确认清理', true)) return;
    try {
      await api('/api/storage/cleanup', { method: 'POST', body: JSON.stringify({ items }) });
      showToast('已清理历史备份文件');
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });

  // Deploy & ICP
  document.querySelectorAll('[data-deploy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.deploy;
      btn.disabled = true;
      try {
        const res = await api('/api/deploy/web', { method: 'POST', body: JSON.stringify({ target }) });
        showToast('发布成功：' + res.deployed.join('，'));
        await refreshOverview();
      } catch (err) { showToast(err.message); } finally { btn.disabled = false; }
    });
  });

  $('icpForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const icpNumber = $('inIcpNo').value.trim();
    const hideBarePort = $('inHide4318').checked;
    if (!await askConfirm('一键切换正式 HTTPS', '确认 ICP 备案已正式通过？此操作将发布官网与网页端、启用 Caddy 80/443 自动申请 HTTPS 证书。')) return;
    try {
      await api('/api/deploy/icp-https', { method: 'POST', body: JSON.stringify({ icpNumber, hideBarePort }) });
      showToast('Caddy HTTPS 已启用并同步完成');
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });

  // Logs controls
  $('logContainerSel')?.addEventListener('change', (e) => { state.logContainer = e.target.value; connectLogStream(); });
  $('logFilterInput')?.addEventListener('input', (e) => { state.logFilter = e.target.value; renderLogLines(); });
  $('reconnectLogBtn')?.addEventListener('click', connectLogStream);
}

async function refreshOverview() {
  state.loading = true;
  state.error = '';
  updateTopChrome();
  try {
    state.data = await api('/api/overview');
  } catch (err) {
    state.error = err.message;
  } finally {
    state.loading = false;
    renderStage();
  }
}

async function openConnModal() {
  try {
    const res = await api('/api/settings/connection');
    const c = res.connection;
    $('cfgHost').value = c.host || '';
    $('cfgUser').value = c.user || 'root';
    $('cfgPort').value = c.port || 22;
    $('cfgRemoteDir').value = c.remoteDir || '/opt/donote-sync';
    $('cfgKey').value = c.identityFile || '';
    $('connTestResult').hidden = true;
    $('connModal').hidden = false;
  } catch (err) { showToast(err.message); }
}

function init() {
  $('navList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    state.view = btn.dataset.view;
    renderStage();
  });
  $('refreshBtn').addEventListener('click', refreshOverview);
  $('themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('donote-console-theme', next);
  });
  $('openConnModalBtn').addEventListener('click', openConnModal);

  $('testConnBtn').addEventListener('click', async () => {
    const box = $('connTestResult');
    box.hidden = false;
    box.className = 'notice';
    box.textContent = '正在测试免密 SSH 连通性…';
    try {
      const res = await api('/api/settings/test', {
        method: 'POST',
        body: JSON.stringify({
          host: $('cfgHost').value,
          user: $('cfgUser').value,
          port: Number($('cfgPort').value) || 22,
          remoteDir: $('cfgRemoteDir').value,
          identityFile: $('cfgKey').value
        })
      });
      box.className = 'notice ok';
      box.textContent = `连接成功（${res.latencyMs} ms）· ${res.info}`;
    } catch (err) {
      box.className = 'notice err';
      box.textContent = err.message;
    }
  });

  $('connForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings/connection', {
        method: 'PUT',
        body: JSON.stringify({
          host: $('cfgHost').value,
          user: $('cfgUser').value,
          port: Number($('cfgPort').value) || 22,
          remoteDir: $('cfgRemoteDir').value,
          identityFile: $('cfgKey').value
        })
      });
      $('connModal').hidden = true;
      showToast('主机连接配置已保存');
      await refreshOverview();
    } catch (err) { showToast(err.message); }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => { const m = btn.closest('.modal-backdrop'); if (m) m.hidden = true; });
  });
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m) m.hidden = true; });
  });

  refreshOverview();
}

init();
