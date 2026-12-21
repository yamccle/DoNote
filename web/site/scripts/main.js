/**
 * [INPUT]: 读取 scripts/site-config.js、releases.json 与博客页面交互元素。
 * [OUTPUT]: 驱动明暗主题、笔记分类筛选、开源安装包 GitHub 获取弹窗、动态链接与备案合规页脚。
 * [POS]: web/site 个人学习博客（读咯学习笔记）主交互脚本，零第三方运行时依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SITE_CONFIG } from './site-config.js';

let releaseData = {
  latestTag: 'r191',
  latestVersion: '26.1221.001',
  latestReleaseUrl: 'https://github.com/yamccle/DoNote/releases/tag/r191',
  assets: {
    installer: {
      name: 'DoNote-Setup-x64-r172.exe',
      sizeLabel: '1.01 GB',
      url: 'https://github.com/yamccle/DoNote/releases/download/r172/DoNote-Setup-x64-r172.exe',
      sha256: '96d89741e3605229b338fdc0b9fc4db248087bf9099100584acb54c3186b4000',
      notes: '免管理员权限安装至用户目录，自动建快捷方式；安装后软件内点「检查在线更新」10 秒无损直达 v26.1221.001。'
    },
    portable: {
      name: 'DoNote-Windows-x64-r172.zip',
      sizeLabel: '1.01 GB',
      url: 'https://github.com/yamccle/DoNote/releases/download/r172/DoNote-Windows-x64-r172.zip',
      sha256: '0d276bfa13a06d1507af6a5c7b6b8dcd8305837e344662bce18fb11a3c2f5ffa',
      notes: '零系统写入，解压即用，Data/ 与 models/ 全量随目录携带，适合移动硬盘跨电脑使用。'
    }
  }
};

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2500);
}

function initTheme() {
  const root = document.documentElement;
  const btn = document.getElementById('themeToggle');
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

  apply(localStorage.getItem('donote-site-theme') || 'light');
  btn?.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('donote-site-theme', next);
    apply(next);
  });
}

function initCategoryFilter() {
  const chips = Array.from(document.querySelectorAll('.cat-chip'));
  const posts = Array.from(document.querySelectorAll('.post-item'));
  if (!chips.length || !posts.length) return;

  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const cat = chip.dataset.cat || 'all';
      chips.forEach((c) => c.setAttribute('aria-selected', String(c === chip)));
      posts.forEach((post) => {
        post.hidden = cat !== 'all' && post.dataset.cat !== cat;
      });
    });
  });
}

function initDownloadModal() {
  const modal = document.getElementById('downloadModal');
  const closeBtn = document.getElementById('dlModalClose');
  const segBtns = Array.from(document.querySelectorAll('.pkg-seg-btn'));
  const subEl = document.getElementById('dlModalSub');
  const notesEl = document.getElementById('dlPkgNotes');
  const ghLink = document.getElementById('dlGithubLink');
  const shaEl = document.getElementById('dlShaCode');
  const copyBtn = document.getElementById('dlShaCopy');
  if (!modal) return {};

  let activePkg = 'installer';

  const renderPkg = (pkgKey) => {
    activePkg = pkgKey;
    const asset = releaseData.assets?.[pkgKey] || releaseData.assets.installer;
    segBtns.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.pkg === pkgKey)));
    if (subEl) subEl.textContent = `${asset.name} · ${asset.sizeLabel}（最新增量版本 ${releaseData.latestTag}）`;
    if (notesEl) notesEl.textContent = asset.notes;
    if (ghLink) {
      ghLink.href = asset.url;
      ghLink.textContent = pkgKey === 'portable' ? '前往 GitHub Releases 获取 (.zip)' : '前往 GitHub Releases 获取 (.exe)';
    }
    if (shaEl) shaEl.textContent = asset.sha256;
    if (copyBtn) copyBtn.dataset.copyText = `Get-FileHash .\\${asset.name} -Algorithm SHA256  # Expected: ${asset.sha256}`;
  };

  const open = () => {
    renderPkg(activePkg);
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    closeBtn?.focus();
  };

  const close = () => {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  };

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-download]')) open();
  });
  segBtns.forEach((btn) => btn.addEventListener('click', () => renderPkg(btn.dataset.pkg)));
  closeBtn?.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) close();
  });

  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(copyBtn.dataset.copyText || '');
      showToast('已复制 SHA-256 校验命令');
    } catch {
      showToast('复制失败，请手动选中复制');
    }
  });

  return { renderPkg };
}

function initSiteLinks() {
  const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  const webAppHref = isLocal ? SITE_CONFIG.localWebAppUrl : SITE_CONFIG.webAppUrl;
  document.querySelectorAll('[data-webapp-link]').forEach((a) => a.setAttribute('href', webAppHref));
  document.querySelectorAll('[data-github-link]').forEach((a) => a.setAttribute('href', SITE_CONFIG.githubUrl));
  document.querySelectorAll('[data-models-link]').forEach((a) => a.setAttribute('href', SITE_CONFIG.modelsReleaseUrl));

  const yearEl = document.getElementById('copyrightYear');
  if (yearEl) yearEl.textContent = SITE_CONFIG.copyrightYear;

  const comp = document.getElementById('complianceLinks');
  if (!comp) return;
  comp.textContent = '';
  const addLink = (href, text) => {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    comp.appendChild(a);
  };
  if (SITE_CONFIG.icpNumber) {
    addLink(SITE_CONFIG.icpUrl, SITE_CONFIG.icpNumber);
  }
  if (SITE_CONFIG.mpsNumber && SITE_CONFIG.mpsCode) {
    addLink(`https://beian.mps.gov.cn/#/query/webSearch?code=${encodeURIComponent(SITE_CONFIG.mpsCode)}`, SITE_CONFIG.mpsNumber);
  }
  if (!comp.children.length) {
    const span = document.createElement('span');
    span.textContent = 'donote.top · 个人非经营性静态博客';
    comp.appendChild(span);
  }
}

function initMobileMenu() {
  const toggle = document.getElementById('mobileMenuBtn');
  const drawer = document.getElementById('mobileDrawer');
  if (!toggle || !drawer) return;
  toggle.addEventListener('click', () => {
    const open = drawer.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  drawer.addEventListener('click', (e) => {
    if (e.target.closest('a, button')) {
      drawer.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    }
  });
}

async function hydrateReleases(dlModal) {
  try {
    const res = await fetch('./releases.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const data = await res.json();
    releaseData = { ...releaseData, ...data };
    const foot = document.getElementById('heroFootnote');
    if (foot) foot.textContent = `Windows 10/11 x64 · 最新开源版 ${data.latestTag} (v${data.latestVersion})`;
    const patchLinks = [document.getElementById('dlPatchLink'), document.getElementById('footerPatchLink')];
    for (const a of patchLinks) {
      if (a && data.latestReleaseUrl) a.href = data.latestReleaseUrl;
    }
    dlModal?.renderPkg?.('installer');
  } catch {}
}

initTheme();
initCategoryFilter();
const dlModal = initDownloadModal();
initSiteLinks();
initMobileMenu();
hydrateReleases(dlModal);
