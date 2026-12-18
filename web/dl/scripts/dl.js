/**
 * [INPUT]: 调用同源 /api/downloads/list 与 /api/downloads/ticket 接口（由 Caddy 反代至 donote-sync）。
 * [OUTPUT]: 驱动提取码验证、动态文件列表渲染、60 分钟签名票据直连下载与明暗主题切换。
 * [POS]: web/dl 私有下载中转站主脚本，零第三方运行时依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

const $ = (id) => document.getElementById(id);

let activePasscode = '';

function fmtBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GB`;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function classifyPackage(name) {
  const s = String(name || '');
  if (/Setup.*\.exe$/i.test(s)) return 'Windows 安装向导 (.exe)';
  if (/Update.*\.zip$/i.test(s)) return '增量更新补丁 (.zip)';
  if (/Windows.*\.zip$/i.test(s)) return '绿色便携包 (.zip)';
  return '直连安装包';
}

function showStatus(msg, kind = '') {
  const box = $('statusBox');
  if (!box) return;
  if (!msg) {
    box.hidden = true;
    box.textContent = '';
    box.className = 'dl-notice';
    return;
  }
  box.textContent = msg;
  box.className = `dl-notice${kind ? ` ${kind}` : ''}`;
  box.hidden = false;
}

function initTheme() {
  const root = document.documentElement;
  const btn = $('themeToggle');
  const sun = btn?.querySelector('[data-icon="sun"]');
  const moon = btn?.querySelector('[data-icon="moon"]');
  const apply = (theme) => {
    root.dataset.theme = theme;
    if (sun && moon) {
      sun.style.display = theme === 'dark' ? 'block' : 'none';
      moon.style.display = theme === 'dark' ? 'none' : 'block';
    }
    btn?.setAttribute('aria-label', theme === 'dark' ? '切换为浅色模式' : '切换为暗色模式');
  };
  apply(localStorage.getItem('donote-dl-theme') || 'light');
  btn?.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('donote-dl-theme', next);
    apply(next);
  });
}

async function fetchDownloadList(passcode) {
  const res = await fetch('/api/downloads/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode })
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `验证失败（HTTP ${res.status}）`);
  }
  return Array.isArray(data.files) ? data.files : [];
}

async function startFileDownload(fileName, btn) {
  if (!activePasscode) {
    showStatus('提取码会话已清空，请重新输入提取码。', 'err');
    return;
  }
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '签发链接中…';
  try {
    const res = await fetch('/api/downloads/ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: fileName, passcode: activePasscode })
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!res.ok || !data?.url) {
      throw new Error(data?.error || `无法签发下载凭证（HTTP ${res.status}）`);
    }
    const ttlMin = Math.max(1, Math.round((Number(data.expiresInSec) || 3600) / 60));
    showStatus(`已签发 ${ttlMin} 分钟直连凭证，正在下载 ${fileName}（${fmtBytes(data.size)}，支持断点续传）…`, 'ok');
    const a = document.createElement('a');
    a.href = data.url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (err) {
    showStatus(err?.message || '下载失败，请稍后重试。', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function renderFiles(files) {
  const list = $('fileList');
  const summary = $('filesSummary');
  if (!list) return;
  list.textContent = '';

  if (summary) {
    summary.textContent = `已验证提取码 · 服务器当前共 ${files.length} 个可直连文件`;
  }
  if (!files.length) {
    const empty = document.createElement('div');
    empty.className = 'file-empty';
    empty.textContent = '服务器下载目录暂无安装包，请在私有云控制台上传后再刷新。';
    list.appendChild(empty);
    return;
  }

  for (const file of files) {
    const row = document.createElement('div');
    row.className = 'file-row';

    const info = document.createElement('div');
    info.className = 'file-info';

    const title = document.createElement('div');
    title.className = 'file-title';
    const nameEl = document.createElement('span');
    nameEl.className = 'file-name';
    nameEl.textContent = file.name;
    const kindEl = document.createElement('span');
    kindEl.className = 'file-kind';
    kindEl.textContent = classifyPackage(file.name);
    title.append(nameEl, kindEl);

    const meta = document.createElement('div');
    meta.className = 'file-meta';
    meta.textContent = `${fmtBytes(file.size)} · 上传于 ${fmtTime(file.mtime)}`;
    info.append(title, meta);

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'btn btn-primary btn-sm';
    dlBtn.textContent = '高速直连下载';
    dlBtn.addEventListener('click', () => startFileDownload(file.name, dlBtn));

    row.append(info, dlBtn);
    list.appendChild(row);
  }
}

async function unlockWithPasscode(code) {
  const unlockBtn = $('unlockBtn');
  const clean = String(code || '').trim();
  if (!clean) return;
  showStatus('');
  if (unlockBtn) {
    unlockBtn.disabled = true;
    unlockBtn.textContent = '正在验证提取码…';
  }
  try {
    const files = await fetchDownloadList(clean);
    activePasscode = clean;
    $('passcodeForm').hidden = true;
    $('filesSection').hidden = false;
    renderFiles(files);
    showStatus('提取码验证通过，点击下方文件即可从国内服务器高速直连下载。', 'ok');
  } catch (err) {
    activePasscode = '';
    $('passcodeForm').hidden = false;
    $('filesSection').hidden = true;
    showStatus(err?.message || '提取码验证失败。', 'err');
  } finally {
    if (unlockBtn) {
      unlockBtn.disabled = false;
      unlockBtn.textContent = '验证提取码并查看可下载文件';
    }
  }
}

function initGate() {
  const form = $('passcodeForm');
  const input = $('passcodeInput');
  const toggleBtn = $('togglePassVis');

  toggleBtn?.addEventListener('click', () => {
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggleBtn.textContent = show ? '隐藏' : '显示';
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    unlockWithPasscode(input?.value || '');
  });

  $('refreshListBtn')?.addEventListener('click', async () => {
    if (!activePasscode) return;
    try {
      const files = await fetchDownloadList(activePasscode);
      renderFiles(files);
      showStatus('已刷新服务器文件列表。', 'ok');
    } catch (err) {
      showStatus(err?.message || '刷新失败。', 'err');
    }
  });

  $('lockBtn')?.addEventListener('click', () => {
    activePasscode = '';
    if (input) input.value = '';
    $('filesSection').hidden = true;
    $('passcodeForm').hidden = false;
    showStatus('已锁定退出，请重新输入提取码。');
    input?.focus();
  });

  const url = new URL(location.href);
  const prefill = (url.searchParams.get('code') || '').trim();
  if (prefill && input) {
    input.value = prefill;
    url.searchParams.delete('code');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    unlockWithPasscode(prefill);
  }
}

initTheme();
initGate();
