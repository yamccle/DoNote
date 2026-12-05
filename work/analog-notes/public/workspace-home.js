/**
 * [INPUT]: 读取当前工作台的计划、保存网页、附件阅读进度与空工作台引导状态。
 * [OUTPUT]: 渲染总览问候语、0记录四步科研闭环引导、继续阅读进度环卡片、近期计划列表及账户弹窗成就卡牌入口。
 * [POS]: 总览首屏核心交互层，复用阅读器与计划详情入口，阅读进度精确到单个附件。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const KIND_ICONS = {
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  ppt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4m-4 0h8M8 12l2.5-2.5 2 1.8L16 8"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10,9 10,15 15,12" fill="currentColor" stroke="none"/></svg>',
  web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17"/><ellipse cx="12" cy="12" rx="4" ry="9"/></svg>'
};

function cleanHomeText(value) {
  return String(value ?? '')
    .replace(/&(amp|#38);/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function recentHomeReadings(profile, limit = 4) {
  const reading = profile.reading || {};
  const items = [];
  function pushItem(record, file, openedAt, label, kindKey, pct) {
    const timestamp = Date.parse(openedAt);
    if (!Number.isFinite(timestamp)) return;
    const clamped = Math.max(4, Math.min(99, Math.round(Number(pct) || 12)));
    items.push({ record, file, timestamp, label, kindKey, pct: clamped });
  }
  for (const record of profile.records) {
    if (record.type !== 'resource') continue;
    const finished = record.status === '已读';
    if (record.webArticle) {
      if (finished) continue;
      const saved = getWebCheckpoint(record, profile.id);
      if (record.attachments?.some(file => file.webRole === 'article')) {
        const pct = Math.round((saved.scroll || 0) * 100);
        pushItem(record, null, saved.updatedAt, saved.mode === 'snapshot' ? '网页快照' : '网页 · 已读 ' + pct + '%', 'web', pct || 18);
      }
      continue;
    }
    const files = (record.attachments || []).filter(file => fileIsPdf(file) || fileIsVideo(file) || fileIsPresentation(file));
    if (!files.length || (finished && files.length === 1)) continue;
    const legacy = loadReadingCheckpoint(profile.id, record.id, reading[record.id] || record.readerProgress);
    const legacyFile = finished || record.attachments.some(file => reading[file.id]) ? null : legacyReadingAttachment(record, legacy);
    for (const file of files) {
      const saved = loadReadingCheckpoint(profile.id, file.id, reading[file.id]) || (legacyFile?.id === file.id ? legacy : null);
      if (!saved || saved.finished) continue;
      const isPpt = saved.kind === 'presentation' || fileIsPresentation(file);
      const isVideo = saved.kind === 'video';
      const kindLabel = isVideo ? '视频' : isPpt ? 'PPT' : 'PDF';
      const kindKey = isVideo ? 'video' : isPpt ? 'ppt' : 'pdf';
      const pct = isVideo
        ? (saved.duration > 0 ? (saved.time / saved.duration) * 100 : 20)
        : (saved.pages > 0 ? (saved.page / saved.pages) * 100 : 25);
      const label = [kindLabel, files.length > 1 ? cleanHomeText(file.name) : '', progressLabel(saved)].filter(Boolean).join(' · ');
      pushItem(record, file, saved.lastOpened, label, kindKey, pct);
    }
  }
  return items.sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
}

function renderProgressRing(pct) {
  const r = 13.5, c = +(2 * Math.PI * r).toFixed(2);
  const offset = +(c * (1 - pct / 100)).toFixed(2);
  return '<span class="bento-ring" aria-hidden="true"><svg viewBox="0 0 34 34">'
    + '<circle class="bento-ring-track" cx="17" cy="17" r="' + r + '"/>'
    + '<circle class="bento-ring-fill" cx="17" cy="17" r="' + r + '" stroke-dasharray="' + c + '" style="--ring-circumference:' + c + ';--ring-offset:' + offset + '"/>'
    + '</svg><b>' + pct + '%</b></span>';
}

function onboardingDismissedKey(profileId) {
  return 'donote-onboarding-dismissed/' + profileId;
}

function isOnboardingVisible(profile) {
  if (!profile) return false;
  const realCount = (profile.records || []).filter(r => !r.flashcardKind).length;
  if (realCount > 0) return false;
  try { return localStorage.getItem(onboardingDismissedKey(profile.id)) !== '1'; }
  catch { return true; }
}

function homeReadingMarkup(items, profile) {
  if (!items.length) {
    if (isOnboardingVisible(profile)) {
      return '<div class="bento-onboarding-card" role="region" aria-label="快速上手四步闭环">'
        + '<div class="bento-onboarding-head"><strong>四步走通「文献精读 → 出处回跳」核心工作流</strong>'
        + '<button type="button" class="home-link" data-home-dismiss-onboarding aria-label="关闭快速上手引导">收起引导</button></div>'
        + '<ol class="bento-onboarding-steps">'
        + '<li><span>1</span><div><b>拖入 PDF / 视频</b><small>任意界面直接拖入文件，自动清洗标题并归档到文件夹</small></div></li>'
        + '<li><span>2</span><div><b>划选对照精译</b><small>阅读时选中段落或公式，右侧自动对齐专业术语与译文</small></div></li>'
        + '<li><span>3</span><div><b>摘录归入课题</b><small>一键将关键结论或图表追加到设计问题 / 调研记录</small></div></li>'
        + '<li><span>4</span><div><b>点击角标回跳</b><small>从笔记引用链接直达原 PDF 页码与高亮位置，出处永不丢失</small></div></li>'
        + '</ol>'
        + '<div class="bento-empty-actions">'
        + '<button type="button" class="home-link bento-cta-pill" data-home-import-first>导入第一份文献 / 视频</button>'
        + '<button type="button" class="home-link bento-cta-ghost" data-home-capture-web>收藏公开网页</button>'
        + '</div></div>';
    }
    return '<div class="bento-empty-hero">'
      + '<span class="bento-empty-icon" aria-hidden="true">' + svg('book') + '</span>'
      + '<div class="bento-empty-copy"><p class="home-empty">暂无未读完的资料，导入论文 PDF、讲义 PPT 或公开网页即可自动记录精读位置。</p>'
      + '<div class="bento-empty-actions">'
      + '<button type="button" class="home-link bento-cta-pill" data-home-library>打开资料库 <span aria-hidden="true">→</span></button>'
      + '<button type="button" class="home-link bento-cta-ghost" data-home-capture-web>收藏网页</button>'
      + '</div></div></div>';
  }
  const cards = items.map((item, idx) => {
    const { record, file, label, kindKey, pct } = item;
    const displayTitle = esc(cleanHomeText(record.title));
    return '<button type="button" class="home-resume-entry bento-study-card" data-bento-tone="' + kindKey + '" style="--stagger-i:' + idx + '" title="' + displayTitle + '（' + esc(label) + '）" data-home-resume="' + esc(record.id) + '" data-home-file="' + esc(file?.id || '') + '">'
      + '<span class="bento-kind-badge" aria-hidden="true">' + (KIND_ICONS[kindKey] || KIND_ICONS.pdf) + '</span>'
      + '<span class="home-resume-text"><strong>' + displayTitle + '</strong><small>' + esc(label) + '</small></span>'
      + renderProgressRing(pct)
      + '</button>';
  });
  return '<div class="bento-study-grid count-' + items.length + '">' + cards.join('') + '</div>';
}

function homePlanMarkup(plans) {
  const day = today();
  const rows = plans.map(plan => {
    const remaining = countdownDays(plan.planEnd, day);
    const date = plan.planEnd.slice(5).replace('-', '/');
    const start = plan.planStart.slice(5).replace('-', '/');
    const deadline = remaining < 0 ? '已逾期' : remaining === 0 ? '今天截止' : date + ' 截止';
    const title = esc(cleanHomeText(plan.title));
    const tone = remaining < 0 ? 'overdue' : remaining === 0 ? 'today' : 'normal';
    return '<li><button type="button" class="home-plan-entry" data-plan-tone="' + tone + '" title="' + title + '" data-home-plan="' + esc(plan.id) + '">'
      + '<span class="home-plan-icon" aria-hidden="true">' + svg('calendar') + '</span>'
      + '<span class="home-plan-body"><span class="home-plan-name">' + title + '</span><small class="home-plan-range">' + esc(start + ' – ' + date) + '</small></span>'
      + '<time datetime="' + esc(plan.planEnd) + '"' + (remaining < 0 ? ' class="home-overdue"' : '') + '>' + deadline + '</time></button></li>';
  }).join('');
  const addRow = plans.length < 3
    ? '<li><button type="button" class="home-plan-add-row" data-home-create-plan>＋ 添加阶段计划</button></li>'
    : '';
  return '<ul class="home-plan-list">' + rows + addRow + '</ul>';
}

function syncHomeGreeting(profile) {
  const host = $('workspaceIntro')?.firstElementChild;
  if (!host) return;
  let greet = $('homeGreeting');
  if (view !== 'all' || !profile) {
    if (greet) greet.hidden = true;
    return;
  }
  if (!greet) {
    greet = document.createElement('p');
    greet.id = 'homeGreeting';
    greet.className = 'home-greeting-eyebrow';
    host.prepend(greet);
  }
  const hour = new Date().getHours();
  const period = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  greet.textContent = period + '，' + (profile.name || '研究者');
  greet.hidden = false;
}

function renderWorkspaceHome() {
  const home = $('workspaceHome'), profile = activeProfile();
  syncHomeGreeting(profile);
  home.hidden = view !== 'all' || !profile;
  if (home.hidden) return;
  const readings = recentHomeReadings(profile, 4);
  $('homeResume').innerHTML = '<div class="home-section-head"><h2>' + svg('book') + '继续阅读</h2>'
    + (readings.length ? '<button type="button" class="home-link" data-home-library>全部资料 <span aria-hidden="true">→</span></button>' : '')
    + '</div>' + homeReadingMarkup(readings, profile);
  const emptyHero = $('homeResume').querySelector('.bento-onboarding-card');
  if (emptyHero) window.DoNoteAmbientMedia?.mountEmptyBanner?.(emptyHero, 'home-onboarding');
  const upcoming = $('homePlans');
  upcoming.hidden = !activeCategory('plan');
  if (upcoming.hidden) return;
  const plans = profile.records.filter(plan => plan.type === 'plan' && !archivedPlan(plan) && validPlanDates(plan.planStart, plan.planEnd))
    .sort((a, b) => a.planEnd.localeCompare(b.planEnd) || a.planStart.localeCompare(b.planStart)).slice(0, 3);
  upcoming.innerHTML = '<div class="home-plan-heading"><h2>' + svg('calendar') + '近期计划</h2>'
    + (plans.length ? '<button type="button" class="home-link" data-home-all-plans>全部计划 <span aria-hidden="true">→</span></button>' : '')
    + '</div>' + (plans.length ? homePlanMarkup(plans) : '<div class="home-plan-empty"><p class="home-empty">暂无进行中的阶段计划。</p>'
      + '<button type="button" class="home-link bento-cta-ghost" data-home-create-plan>＋ 新建计划</button></div>');
}

$('workspaceHome').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || !ready) return;
  if (button.hasAttribute('data-home-dismiss-onboarding')) {
    const p = activeProfile();
    if (p) { try { localStorage.setItem(onboardingDismissedKey(p.id), '1'); } catch {} }
    renderWorkspaceHome();
    return;
  }
  if (button.hasAttribute('data-home-import-first')) {
    $('resourceFileInput')?.click();
    return;
  }
  if (button.hasAttribute('data-home-library')) { switchView('resource'); return; }
  if (button.hasAttribute('data-home-capture-web')) { $('captureWebPage')?.click(); return; }
  if (button.hasAttribute('data-home-all-plans')) { switchView('plan'); return; }
  if (button.hasAttribute('data-home-create-plan')) { openNewWorkspaceRecord('plan'); return; }
  if (button.dataset.homePlan) { showDetail(button.dataset.homePlan); return; }
  const record = records.find(note => note.id === button.dataset.homeResume && note.type === 'resource');
  if (!record) return;
  if (record.webArticle) { void openSavedWebpage(record); return; }
  const file = record.attachments?.find(item => item.id === button.dataset.homeFile);
  if (file) void openAttachment(file);
});

// 在账户弹窗顶部挂载「我的成就卡牌」快捷入口，使左下角头像可直接抵达成就殿宇
{
  const usersHead = $('usersDialog')?.querySelector('.modalhead');
  if (usersHead && !$('usersOpenAchievements')) {
    const achBtn = document.createElement('button');
    achBtn.type = 'button';
    achBtn.id = 'usersOpenAchievements';
    achBtn.className = 'secondary users-ach-entry';
    achBtn.textContent = '成就卡牌';
    achBtn.onclick = () => {
      $('usersDialog')?.close();
      window.DoNoteAchievements?.openHall?.();
    };
    const closeBtn = usersHead.querySelector('[data-close]');
    if (closeBtn?.parentElement) closeBtn.before(achBtn);
    else usersHead.append(achBtn);
    const syncAchBtn = () => { achBtn.hidden = !window.DoNoteAchievements?.isEnabled?.(); };
    $('usersBtn')?.addEventListener('click', syncAchBtn);
    window.addEventListener('donote-achievements-visibility', syncAchBtn);
    setTimeout(syncAchBtn, 60);
  }
}
if (ready) renderWorkspaceHome();
document.addEventListener('workspace-records-changed', () => {
  if (view === 'resource') {
    const emptyLib = $('records')?.querySelector('.empty');
    if (emptyLib) window.DoNoteAmbientMedia?.mountEmptyBanner?.(emptyLib, 'library-empty');
  }
});
