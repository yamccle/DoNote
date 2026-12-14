/**
 * [INPUT]: 读取 scripts/site-config.js、releases.json 与页面交互元素。
 * [OUTPUT]: 驱动明暗主题、Hero 4 视图切换、场景用法切换、统一双通道下载弹窗（GitHub + 临时提取码直连）、Lightbox 与合规页脚。
 * [POS]: web/site 官网 v2 主交互脚本，零第三方运行时依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SITE_CONFIG } from './site-config.js';

const HERO_VIEWS = [
  {
    src: './assets/shots/workspace.webp',
    alt: 'DoNote 学术总览工作台：继续阅读进度环、近期计划与每日活跃足迹'
  },
  {
    src: './assets/shots/pdf-reader.webp',
    alt: 'DoNote PDF 阅读器：多标签精读、术语胶囊翻译与双向选区回跳'
  },
  {
    src: './assets/shots/research-studio.webp',
    alt: 'DoNote 课题研究工坊：先提问后选源与三态引文核验'
  },
  {
    src: './assets/shots/spatial-workspace.webp',
    alt: 'DoNote 新一代空间工作台：多标签并行与停靠式 Copilot'
  }
];

const USECASES = [
  {
    title: '6 色划词批注、长文写作与双向思维导图',
    desc: '在 Markdown 文献中划选段落即刻弹出 6 色批注条，编辑原文也不会丢失锚点；随时切入离线所见即所得写作台或双向思维导图，用双链直达 PDF 页码与视频时间点。',
    points: [
      '上下文指纹防重锚定，批注按色汇总导出',
      '内置离线 Milkdown 写作台与 MindBraid 8 布局导图',
      '支持 KaTeX 数学公式、代码块与本地配图'
    ],
    src: './assets/shots/md-annotations.webp',
    alt: 'Markdown 6 色高亮浮动条与批注侧栏'
  },
  {
    title: '拖入整夹资料，自动洗名、建夹与去重',
    desc: '把散落的 PDF、PPTX、Markdown 与音视频一股脑拖进窗口，投递归档分拣台自动清洗冗余文件名、折叠伴随配图、按本地目录重建文件夹结构并完成两阶段去重。',
    points: [
      '支持跨格式批量投递与一键规范标题',
      'Markdown 伴随图片自动归并，零断图烦恼',
      '目录卡片等高排布，资料库再大依然井然有序'
    ],
    src: './assets/shots/drop-triage.webp',
    alt: '篮板式拖拽归档分拣工作台'
  },
  {
    title: '网页离线收藏与 PPT 讲义逐页批注',
    desc: '遇到好文章一键抓取正文与配图离线永久保存，摘录后可从研究笔记直跳原句；课程 PPTX 原生内联呈现，支持内嵌音视频播放、逐页批注与双栏讲义导出。',
    points: [
      '公开网页极速离线归档，不再担心原链接失效',
      'PPTX 逐页选字缩放与 AI 精读侧栏',
      '所有格式统一纳入 Ctrl+K 全文聚光灯检索'
    ],
    src: './assets/shots/web-excerpt.webp',
    alt: '网页离线收藏与原文摘录回跳'
  },
  {
    title: '成就殿宇陪伴与本机 MCP 开放连接',
    desc: '10 张 3D 翻面典藏里程碑卡牌默默记录你的长期研究足迹；同时内置细粒度权限的本机 MCP 网关，让你安全地把个人资料库授权给外部 AI 助手只读检索。',
    points: [
      '成就殿宇致敬科研初心，记录每一次深度精读',
      '8 项细粒度权限掌控，证据只读不泄密',
      '经典学术模式与空间工作台双轨自由切换'
    ],
    src: './assets/shots/achievement-hall.webp',
    alt: 'DoNote 成就殿宇十张典藏里程碑卡牌'
  }
];

let releaseData = {
  latestTag: 'r177',
  latestVersion: '26.1214.001',
  latestReleaseUrl: 'https://github.com/yamccle/DoNote/releases/tag/r177',
  assets: {
    installer: {
      name: 'DoNote-Setup-x64-r172.exe',
      sizeLabel: '1.01 GB',
      url: 'https://github.com/yamccle/DoNote/releases/download/r172/DoNote-Setup-x64-r172.exe',
      sha256: '96d89741e3605229b338fdc0b9fc4db248087bf9099100584acb54c3186b4000',
      notes: '免管理员权限安装至用户目录，自动建快捷方式；安装后软件内点「检查在线更新」10 秒无损直达 v26.1214.001。'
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

function initHeroSwitcher() {
  const cards = Array.from(document.querySelectorAll('.switch-card'));
  const img = document.getElementById('stageImg');
  if (!cards.length || !img) return;

  cards.forEach((card, idx) => {
    card.addEventListener('click', () => {
      const view = HERO_VIEWS[idx] || HERO_VIEWS[0];
      cards.forEach((c, i) => c.setAttribute('aria-selected', String(i === idx)));
      img.style.opacity = '0.3';
      requestAnimationFrame(() => {
        img.src = view.src;
        img.alt = view.alt;
        img.onload = () => { img.style.opacity = '1'; };
        if (img.complete) img.style.opacity = '1';
      });
    });
  });
}

function initUsecaseTabs() {
  const tabs = Array.from(document.querySelectorAll('.pill-tab'));
  const titleEl = document.getElementById('ucTitle');
  const descEl = document.getElementById('ucDesc');
  const pointsEl = document.getElementById('ucPoints');
  const img = document.getElementById('ucImg');
  if (!tabs.length || !img) return;

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      const item = USECASES[idx] || USECASES[0];
      tabs.forEach((t, i) => t.setAttribute('aria-selected', String(i === idx)));
      if (titleEl) titleEl.textContent = item.title;
      if (descEl) descEl.textContent = item.desc;
      if (pointsEl) pointsEl.innerHTML = item.points.map((p) => `<li>${p}</li>`).join('');
      img.src = item.src;
      img.alt = item.alt;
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
  const form = document.getElementById('dlPasscodeForm');
  const passInput = document.getElementById('dlPasscodeInput');
  const submitBtn = document.getElementById('dlPasscodeSubmit');
  const statusEl = document.getElementById('dlServerStatus');
  if (!modal) return;

  let activePkg = 'installer';

  const renderPkg = (pkgKey) => {
    activePkg = pkgKey;
    const asset = releaseData.assets?.[pkgKey] || releaseData.assets.installer;
    segBtns.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.pkg === pkgKey)));
    if (subEl) subEl.textContent = `${asset.name} · ${asset.sizeLabel}（最新增量版本 ${releaseData.latestTag}）`;
    if (notesEl) notesEl.textContent = asset.notes;
    if (ghLink) {
      ghLink.href = asset.url;
      ghLink.textContent = pkgKey === 'portable' ? '从 GitHub 下载 (.zip)' : '从 GitHub 下载 (.exe)';
    }
    if (shaEl) shaEl.textContent = asset.sha256;
    if (copyBtn) copyBtn.dataset.copyText = `Get-FileHash .\\${asset.name} -Algorithm SHA256  # Expected: ${asset.sha256}`;
    if (statusEl) statusEl.hidden = true;
  };

  const open = () => {
    renderPkg(activePkg);
    if (passInput) passInput.value = '';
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

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const asset = releaseData.assets?.[activePkg] || releaseData.assets.installer;
    const passcode = passInput.value.trim();
    if (!passcode || !asset?.name) return;
    statusEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '验证中…';
    try {
      const res = await fetch('/api/downloads/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: asset.name, passcode })
      });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}
      if (!res.ok || !data?.url) {
        throw new Error(data?.error || (res.status === 404
          ? '当前处于本地静态预览，部署到服务器后将实时校验临时提取码。'
          : `提取码验证失败（HTTP ${res.status}）`));
      }
      statusEl.textContent = '验证通过，已开始通过私有服务器断点续传下载…';
      statusEl.className = 'dl-status ok';
      statusEl.hidden = false;
      const a = document.createElement('a');
      a.href = data.url;
      a.download = asset.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(`已开始下载 ${asset.name}`);
    } catch (err) {
      statusEl.textContent = err?.message || '临时提取码无效或已失效，请检查或改用 GitHub 通道。';
      statusEl.className = 'dl-status error';
      statusEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '下载';
    }
  });

  return { renderPkg };
}

function initLightbox() {
  const modal = document.getElementById('lightbox');
  const modalImg = document.getElementById('lightboxImg');
  const modalCaption = document.getElementById('lightboxCaption');
  const closeBtn = document.getElementById('lightboxClose');
  if (!modal || !modalImg) return;

  const close = () => {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  };

  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-zoomable]');
    if (!target) return;
    const img = target.tagName === 'IMG' ? target : target.querySelector('img');
    if (!img?.src) return;
    modalImg.src = img.src;
    modalImg.alt = img.alt || 'DoNote 界面预览';
    if (modalCaption) modalCaption.textContent = img.alt || '';
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    closeBtn?.focus();
  });

  closeBtn?.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) close();
  });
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
  const parts = [];
  if (SITE_CONFIG.icpNumber) {
    parts.push(`<a href="${SITE_CONFIG.icpUrl}" target="_blank" rel="noopener noreferrer">${SITE_CONFIG.icpNumber}</a>`);
  }
  if (SITE_CONFIG.mpsNumber && SITE_CONFIG.mpsCode) {
    parts.push(`<a href="https://beian.mps.gov.cn/#/query/webSearch?code=${encodeURIComponent(SITE_CONFIG.mpsCode)}" target="_blank" rel="noopener noreferrer">${SITE_CONFIG.mpsNumber}</a>`);
  }
  comp.innerHTML = parts.length ? parts.join('') : '<span>donote.top · 个人非经营性开源工具站</span>';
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

function initScrollReveal() {
  const nodes = document.querySelectorAll('.reveal');
  if (!nodes.length || !('IntersectionObserver' in window)) {
    nodes.forEach((n) => n.classList.add('visible'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        io.unobserve(entry.target);
      }
    }
  }, { rootMargin: '0px 0px -50px 0px', threshold: 0.04 });
  nodes.forEach((n) => io.observe(n));
}

async function hydrateReleases(dlModal) {
  try {
    const res = await fetch('./releases.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const data = await res.json();
    releaseData = { ...releaseData, ...data };
    const foot = document.getElementById('heroFootnote');
    if (foot) foot.textContent = `Windows 10 / 11 x64 · 最新版本 ${data.latestTag} (${data.latestVersion}) · 支持 GitHub 与提取码直连`;
    const patchLinks = [document.getElementById('dlPatchLink'), document.getElementById('footerPatchLink')];
    for (const a of patchLinks) {
      if (a && data.latestReleaseUrl) a.href = data.latestReleaseUrl;
    }
    dlModal?.renderPkg?.('installer');
  } catch {}
}

initTheme();
initHeroSwitcher();
initUsecaseTabs();
const dlModal = initDownloadModal();
initLightbox();
initSiteLinks();
initMobileMenu();
initScrollReveal();
hydrateReleases(dlModal);
