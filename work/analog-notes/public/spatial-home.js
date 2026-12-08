/**
 * [INPUT]: 读取 appState、records、activeProfile、recentHomeReadings、KIND_ICONS、window.DoNoteEvidence 与 window.DoNoteSpatialShell。
 * [OUTPUT]: 挂载 window.DoNoteSpatialHome，在 data-ui-style="spatial" 首页渲染浮层式智能指令台（OmniBar）、按需 HITL 待审横条与 3 张响应式 Neo-Bento 卡片（继续精读、课题与待办、最近研究动态）。
 * [POS]: 新一代空间工作台首屏交互层，严格仅在 data-ui-style="spatial" 生效，不修改经典学术模式首页。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  let rootEl = null;
  let feedFilter = 'all';
  let outsideClickBound = false;

  const DRAFT_KIND_LABELS = {
    'comparison-matrix': '对比矩阵',
    'tension-map': '张力图谱',
    'briefing': '组会简报',
    'quiz': '溯源闪卡',
    'record-draft': '研究草稿',
    'qa-synthesis': '实证推演',
    'research-note': '研究笔记',
    'audit': '证据审查'
  };

  const TYPE_LABELS = {
    resource: '文献',
    paper: '文献笔记',
    issue: '问题',
    design: '设计',
    journal: '工作日志',
    study: '学习日志',
    plan: '计划'
  };

  const FALLBACK_ICONS = {
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
    ppt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4m-4 0h8M8 12l2.5-2.5 2 1.8L16 8"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10,9 10,15 15,12" fill="currentColor" stroke="none"/></svg>',
    web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17"/><ellipse cx="12" cy="12" rx="4" ry="9"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h9l5 5v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/><path d="M15 4v5h5M9 13h6M9 17h4"/></svg>'
  };

  function tr(text) {
    return window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(text) : text;
  }

  function cleanText(value) {
    if (typeof cleanHomeText === 'function') return cleanHomeText(value);
    return String(value ?? '').replace(/&(amp|#38);/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
  }

  function greetingText() {
    const h = new Date().getHours();
    if (h < 11) return tr('早上好，开启今日精读与推演');
    if (h < 14) return tr('中午好，继续推进当前课题');
    if (h < 19) return tr('下午好，专注跨文献实证分析');
    return tr('晚上好，沉淀今日研究灵感');
  }

  function formatMmSs(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function shortDate(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const m = raw.match(/\d{4}-(\d{2}-\d{2})/);
    return m ? m[1] : raw.slice(0, 10);
  }

  function inferMedia(rec) {
    if (rec.webArticle) return { key: 'web', label: tr('网页'), file: null };
    const atts = Array.isArray(rec.attachments) ? rec.attachments : [];
    const primary = atts[0] || null;
    const name = String(primary?.name || rec.title || '').toLowerCase();
    const mime = String(primary?.type || primary?.mime || '').toLowerCase();
    if ((typeof fileIsVideo === 'function' && primary && fileIsVideo(primary)) || mime.startsWith('video/') || /\.(mp4|webm|mkv|mov|m4v)$/.test(name)) {
      return { key: 'video', label: tr('视频'), file: primary };
    }
    if ((typeof fileIsPresentation === 'function' && primary && fileIsPresentation(primary)) || /\.(pptx?|key|odp)$/.test(name)) {
      return { key: 'ppt', label: 'PPT', file: primary };
    }
    if ((typeof fileIsPdf === 'function' && primary && fileIsPdf(primary)) || mime === 'application/pdf' || /\.pdf$/.test(name)) {
      return { key: 'pdf', label: 'PDF', file: primary };
    }
    return { key: 'note', label: tr(TYPE_LABELS[rec.type] || '记录'), file: primary };
  }

  function extractCheckpointMeta(rec, file, readingMap) {
    const saved = (file && readingMap?.[file.id]) || readingMap?.[rec.id] || rec.readerProgress || null;
    if (!saved) return null;
    const dur = Number(saved.duration || 0);
    const cur = Number(saved.time ?? saved.currentTime ?? 0);
    if (dur > 0 && cur > 0) {
      const pct = Math.max(4, Math.min(99, Math.round((cur / dur) * 100)));
      return { pct, detail: `${formatMmSs(cur)} / ${formatMmSs(dur)}` };
    }
    const pages = Number(saved.pages ?? saved.total ?? 0);
    const page = Number(saved.page || 0);
    if (pages > 0 && page > 0) {
      const pct = Math.max(4, Math.min(99, Math.round((page / pages) * 100)));
      return { pct, detail: `${tr('第')} ${page} / ${pages} ${tr('页')}` };
    }
    return null;
  }

  function collectReadingEntries(profile, list) {
    const readingMap = profile?.reading || {};
    const entries = [];
    const seenIds = new Set();

    if (profile && typeof recentHomeReadings === 'function') {
      try {
        for (const item of recentHomeReadings(profile, 4)) {
          if (!item?.record || seenIds.has(item.record.id)) continue;
          seenIds.add(item.record.id);
          entries.push({
            rec: item.record,
            file: item.file || null,
            kindKey: item.kindKey || 'pdf',
            subtitle: item.label || tr('继续精读'),
            pct: Number.isFinite(item.pct) ? item.pct : null
          });
        }
      } catch {}
    }

    const lastOpenedOf = r => {
      const ids = [r.id, ...(r.attachments || []).map(a => a.id)];
      return ids.map(id => readingMap[id]?.lastOpened).filter(Boolean).sort().pop() || r.readerProgress?.lastOpened || r.webReading?.updatedAt || '';
    };
    const readable = list
      .filter(r => r.type === 'resource' || Boolean(r.webArticle) || (r.attachments || []).length > 0 || r.type === 'paper')
      .sort((a, b) => {
        const la = lastOpenedOf(a), lb = lastOpenedOf(b);
        if (la !== lb) return String(lb).localeCompare(String(la));
        return String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || ''));
      });

    for (const rec of readable) {
      if (entries.length >= 4) break;
      if (seenIds.has(rec.id)) continue;
      seenIds.add(rec.id);
      const media = inferMedia(rec);
      const cp = extractCheckpointMeta(rec, media.file, readingMap);
      const statusHint = rec.status && rec.status !== 'resource' ? tr(rec.status) : shortDate(rec.updatedAt || rec.date);
      const subtitle = cp ? `${media.label} · ${cp.detail}` : [media.label, statusHint].filter(Boolean).join(' · ');
      entries.push({ rec, file: media.file, kindKey: media.key, subtitle, pct: cp ? cp.pct : null });
    }
    return entries;
  }

  function makeProgressRingEl(pct) {
    const r = 13.5;
    const c = +(2 * Math.PI * r).toFixed(2);
    const offset = +(c * (1 - pct / 100)).toFixed(2);
    const wrap = document.createElement('span');
    wrap.className = 'spatial-ring';
    wrap.setAttribute('aria-label', `${pct}%`);
    wrap.innerHTML = `<svg viewBox="0 0 34 34" aria-hidden="true"><circle class="spatial-ring-track" cx="17" cy="17" r="${r}"/><circle class="spatial-ring-fill" cx="17" cy="17" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${offset}"/></svg><b>${pct}%</b>`;
    return wrap;
  }

  function ensureRoot() {
    if (rootEl && rootEl.isConnected) return rootEl;
    const main = document.querySelector('.shell main');
    if (!main) return null;
    rootEl = document.createElement('section');
    rootEl.id = 'spatialHomeRoot';
    rootEl.className = 'spatial-home-root';
    rootEl.setAttribute('aria-label', tr('空间工作台首页'));
    main.prepend(rootEl);
    if (!outsideClickBound) {
      outsideClickBound = true;
      document.addEventListener('click', ev => {
        const box = rootEl?.querySelector('.spatial-omni-suggest');
        if (box && !box.hidden && !ev.target?.closest?.('.spatial-omni-wrap')) box.hidden = true;
      });
    }
    return rootEl;
  }

  function unmount() {
    if (rootEl) rootEl.hidden = true;
  }

  function openRecordFromBento(rec, forceDetail = false, specificFile = null) {
    if (!rec) return;
    const att = specificFile || rec.attachments?.[0];
    const openDirectly = () => {
      if (!forceDetail && rec.type === 'resource' && rec.webArticle && typeof openSavedWebpage === 'function') {
        void openSavedWebpage(rec);
        return;
      }
      if (!forceDetail && rec.type === 'resource' && att && typeof openAttachment === 'function') {
        void openAttachment(att);
        return;
      }
      if (typeof showDetail === 'function') showDetail(rec.id);
    };
    window.DoNoteSpatialShell?.registerTab?.({
      id: `rec:${rec.id}`,
      title: cleanText(rec.title || '未命名'),
      iconKey: rec.type === 'resource' ? 'doc' : (rec.type === 'plan' ? 'plan' : 'paper'),
      onActivate: openDirectly
    });
    openDirectly();
  }

  function handleOmniSubmit(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) return;
    if (q.startsWith('@')) {
      const needle = q.slice(1).trim().toLowerCase();
      const list = typeof records !== 'undefined' && Array.isArray(records) ? records : [];
      const hit = list.find(r => (r.title || '').toLowerCase().includes(needle));
      if (hit) {
        openRecordFromBento(hit);
        return;
      }
      window.DoNoteSpatialShell?.activateTab?.('archive');
      const searchEl = document.getElementById('search');
      if (searchEl) {
        searchEl.value = q.slice(1).trim();
        searchEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    window.DoNoteSpatialShell?.setDockOpen?.(true);
    window.DoNoteSpatialDock?.ask?.(q);
  }

  function stripExcerpt(raw) {
    return cleanText(raw || '').replace(/[#*_`>\[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function matchesFeedFilter(rec) {
    if (feedFilter === 'resource') return rec.type === 'resource' || Boolean(rec.webArticle);
    if (feedFilter === 'log') return ['journal', 'study', 'paper'].includes(rec.type);
    if (feedFilter === 'topic') return ['plan', 'issue', 'design'].includes(rec.type);
    return true;
  }

  function render() {
    if (!window.DoNoteSpatialShell?.isActive?.()) {
      unmount();
      return;
    }
    const host = ensureRoot();
    if (!host) return;
    const isHomeView = document.documentElement.dataset.spatialView !== 'archive';
    host.hidden = !isHomeView;
    if (!isHomeView) return;

    const list = typeof records !== 'undefined' && Array.isArray(records) ? records.filter(r => !r.flashcardKind) : [];
    const pid = typeof appState !== 'undefined' ? appState?.activeId : '';
    const drafts = window.DoNoteEvidence?.listDrafts?.(pid)?.filter(d => d.state === 'pending') || [];
    const profile = typeof activeProfile === 'function' ? activeProfile() : null;
    const readingEntries = collectReadingEntries(profile, list);
    const openIssues = list
      .filter(r => ((r.type === 'issue' || r.type === 'design') && r.status !== '已解决') || (r.type === 'plan' && r.status !== '已完成'))
      .sort((a, b) => String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || '')))
      .slice(0, 4);

    host.replaceChildren();

    // 1. Hero OmniBar Bento
    const hero = document.createElement('section');
    hero.className = 'spatial-hero-bento';
    const heroHead = document.createElement('div');
    heroHead.className = 'spatial-hero-head';
    const h2 = document.createElement('h2');
    h2.className = 'spatial-hero-title';
    h2.textContent = greetingText();
    const meta = document.createElement('span');
    meta.className = 'spatial-hero-meta';
    meta.textContent = drafts.length > 0
      ? `${list.length} ${tr('份资料与记录')} · ${drafts.length} ${tr('条待审提案')}`
      : `${list.length} ${tr('份资料与记录')}`;
    heroHead.append(h2, meta);

    const omniWrap = document.createElement('div');
    omniWrap.className = 'spatial-omni-wrap';
    const form = document.createElement('form');
    form.className = 'spatial-omnibar';
    const input = document.createElement('input');
    input.type = 'search';
    input.id = 'spatialOmniInput';
    input.autocomplete = 'off';
    input.placeholder = tr('直接提问启动 AG-UI 多步研究，输入 /compare 构建对比矩阵，或 @ 速跳文献…');
    input.setAttribute('aria-label', tr('三合一智能指令台'));
    const goBtn = document.createElement('button');
    goBtn.type = 'submit';
    goBtn.className = 'primary';
    goBtn.id = 'spatialOmniSubmit';
    goBtn.textContent = `✦ ${tr('开始推演')}`;
    form.append(input, goBtn);

    const suggestBox = document.createElement('div');
    suggestBox.className = 'spatial-omni-suggest';
    suggestBox.hidden = true;
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { suggestBox.hidden = true; }
    });
    input.addEventListener('input', () => {
      const v = input.value.trim();
      if (!v.startsWith('@')) { suggestBox.hidden = true; return; }
      const needle = v.slice(1).trim().toLowerCase();
      const hits = list.filter(r => !needle || (r.title || '').toLowerCase().includes(needle)).slice(0, 6);
      suggestBox.replaceChildren();
      if (!hits.length) { suggestBox.hidden = true; return; }
      for (const h of hits) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'spatial-omni-suggest-item';
        const kindPill = document.createElement('span');
        kindPill.className = 'spatial-suggest-tag';
        kindPill.textContent = inferMedia(h).label;
        const titleEl = document.createElement('span');
        titleEl.className = 'spatial-suggest-title';
        titleEl.textContent = cleanText(h.title || tr('未命名记录'));
        b.append(kindPill, titleEl);
        b.onclick = () => { suggestBox.hidden = true; input.value = ''; openRecordFromBento(h); };
        suggestBox.append(b);
      }
      suggestBox.hidden = false;
    });
    form.onsubmit = e => {
      e.preventDefault();
      suggestBox.hidden = true;
      handleOmniSubmit(input.value);
      input.value = '';
    };
    omniWrap.append(form, suggestBox);

    const chips = document.createElement('div');
    chips.className = 'spatial-omni-chips';
    for (const [label, cmd] of [
      [tr('对比核心文献指标'), '/compare 请横向对比资料库核心文献的方法与定量指标'],
      [tr('构建跨文献张力图谱'), '/tension 请梳理当前文献的方法演进与观点分歧'],
      [tr('起草阶段综述简报'), '/outline 请基于现有资料拟定阶段科研综述简报'],
      [tr('打开知识脉络思维树'), '__tree__']
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spatial-omni-chip';
      btn.textContent = label;
      btn.onclick = () => {
        if (cmd === '__tree__') window.DoNoteKnowledgeTree?.open?.();
        else handleOmniSubmit(cmd);
      };
      chips.append(btn);
    }
    hero.append(heroHead, omniWrap, chips);
    host.append(hero);

    // 2. On-demand HITL Pending Banner (only visible when pending drafts exist)
    if (drafts.length > 0) {
      const banner = document.createElement('section');
      banner.className = 'spatial-hitl-banner';
      banner.setAttribute('aria-label', tr('待审提案提示'));
      const left = document.createElement('div');
      left.className = 'spatial-hitl-banner-main';
      const pill = document.createElement('span');
      pill.className = 'spatial-hitl-pill';
      pill.textContent = `⏸ ${tr('待审提案')} · ${drafts.length}`;
      const latest = drafts[0];
      const title = document.createElement('strong');
      title.className = 'spatial-hitl-title';
      title.textContent = cleanText(latest.title || tr('AI 研究草稿等待确认'));
      const kind = document.createElement('span');
      kind.className = 'spatial-bento-badge';
      kind.textContent = tr(DRAFT_KIND_LABELS[latest.kind] || latest.kind || '草稿');
      left.append(pill, title, kind);
      const act = document.createElement('button');
      act.type = 'button';
      act.className = 'spatial-hitl-action';
      act.textContent = tr('去分屏审批 →');
      act.onclick = () => {
        window.DoNoteSpatialShell?.setDockOpen?.(true);
        window.DoNoteSpatialDock?.showTab?.('drafts');
      };
      banner.append(left, act);
      host.append(banner);
    }

    // 3. Three Asymmetric Responsive Neo-Bento Cards (Reading + Topics + Recent Feed)
    const grid = document.createElement('div');
    grid.className = 'spatial-bento-grid';

    // Card 1: Continue Reading (Primary Left)
    const readCard = document.createElement('article');
    readCard.className = 'spatial-bento-card spatial-bento-card--reading';
    const readHead = document.createElement('div');
    readHead.className = 'spatial-bento-card-head';
    const readTitle = document.createElement('h3');
    readTitle.textContent = tr('继续精读');
    const allLibBtn = document.createElement('button');
    allLibBtn.type = 'button';
    allLibBtn.className = 'link-button';
    allLibBtn.textContent = tr('全部资料 →');
    allLibBtn.onclick = () => window.DoNoteSpatialShell?.activateTab?.('archive');
    readHead.append(readTitle, allLibBtn);
    const readList = document.createElement('div');
    readList.className = 'spatial-bento-list';
    if (!readingEntries.length) {
      const empty = document.createElement('p');
      empty.className = 'spatial-bento-empty';
      empty.textContent = tr('还没有导入文献或笔记，可直接拖拽 PDF / 视频 / Markdown 到窗口投递。');
      readList.append(empty);
    } else {
      const iconLib = typeof KIND_ICONS !== 'undefined' ? KIND_ICONS : FALLBACK_ICONS;
      for (const entry of readingEntries) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spatial-bento-row';
        item.dataset.tone = entry.kindKey;
        item.title = `${cleanText(entry.rec.title || '')}（${entry.subtitle}）`;
        const iconBox = document.createElement('span');
        iconBox.className = `spatial-media-ico is-${entry.kindKey}`;
        iconBox.setAttribute('aria-hidden', 'true');
        iconBox.innerHTML = iconLib[entry.kindKey] || FALLBACK_ICONS.note;
        const copy = document.createElement('span');
        copy.className = 'spatial-row-copy';
        const t = document.createElement('strong');
        t.className = 'spatial-bento-item-title';
        t.textContent = cleanText(entry.rec.title || tr('未命名记录'));
        const sub = document.createElement('small');
        sub.className = 'spatial-row-sub';
        sub.textContent = entry.subtitle;
        copy.append(t, sub);
        item.append(iconBox, copy);
        if (entry.pct !== null) {
          item.append(makeProgressRingEl(entry.pct));
        } else {
          const badge = document.createElement('span');
          badge.className = 'spatial-bento-badge';
          badge.textContent = entry.rec.status && entry.rec.status !== 'resource' ? tr(entry.rec.status) : tr('打开');
          item.append(badge);
        }
        item.onclick = () => openRecordFromBento(entry.rec, false, entry.file);
        readList.append(item);
      }
    }
    readCard.append(readHead, readList);

    // Card 2: Active Topics & Plans (Right)
    const topicCard = document.createElement('article');
    topicCard.className = 'spatial-bento-card spatial-bento-card--topics';
    const topicHead = document.createElement('div');
    topicHead.className = 'spatial-bento-card-head';
    const topicTitle = document.createElement('h3');
    topicTitle.textContent = tr('课题与待办');
    const topicActions = document.createElement('div');
    topicActions.className = 'spatial-card-head-actions';
    const addPlanBtn = document.createElement('button');
    addPlanBtn.type = 'button';
    addPlanBtn.className = 'spatial-mini-btn';
    addPlanBtn.textContent = `+ ${tr('新建')}`;
    addPlanBtn.onclick = () => { if (typeof openEditor === 'function') openEditor('plan'); };
    const allIssuesBtn = document.createElement('button');
    allIssuesBtn.type = 'button';
    allIssuesBtn.className = 'link-button';
    allIssuesBtn.textContent = tr('全部记录 →');
    allIssuesBtn.onclick = () => window.DoNoteSpatialShell?.openViewTab?.('issue');
    topicActions.append(addPlanBtn, allIssuesBtn);
    topicHead.append(topicTitle, topicActions);

    const topicList = document.createElement('div');
    topicList.className = 'spatial-bento-list';
    if (!openIssues.length) {
      const empty = document.createElement('p');
      empty.className = 'spatial-bento-empty';
      empty.textContent = tr('当前无待排查问题或进行中计划，点击右上角新建下一阶段课题。');
      topicList.append(empty);
    } else {
      for (const iss of openIssues) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spatial-bento-row spatial-topic-row';
        item.title = cleanText(iss.title || '');
        const dot = document.createElement('span');
        dot.className = `spatial-topic-dot ${iss.type === 'plan' ? 'is-plan' : 'is-issue'}`;
        dot.setAttribute('aria-hidden', 'true');
        const copy = document.createElement('span');
        copy.className = 'spatial-row-copy';
        const t = document.createElement('strong');
        t.className = 'spatial-bento-item-title';
        t.textContent = cleanText(iss.title || tr('未命名记录'));
        const sub = document.createElement('small');
        sub.className = 'spatial-row-sub';
        const range = iss.type === 'plan' && iss.planStart && iss.planEnd
          ? `${shortDate(iss.planStart)} – ${shortDate(iss.planEnd)}`
          : shortDate(iss.updatedAt || iss.date);
        sub.textContent = [tr(TYPE_LABELS[iss.type] || '课题'), range].filter(Boolean).join(' · ');
        copy.append(t, sub);
        const badge = document.createElement('span');
        badge.className = `spatial-bento-badge ${iss.status === '进行中' ? 'is-progress' : ''}`;
        badge.textContent = tr(iss.status || (iss.type === 'plan' ? '计划' : '待排查'));
        item.append(dot, copy, badge);
        item.onclick = () => openRecordFromBento(iss, true);
        topicList.append(item);
      }
    }
    topicCard.append(topicHead, topicList);

    // Card 3: Recent Research Feed (Full-width bottom Bento card)
    const feedCard = document.createElement('article');
    feedCard.className = 'spatial-bento-card spatial-bento-card--feed';
    const feedHead = document.createElement('div');
    feedHead.className = 'spatial-bento-card-head spatial-feed-head';
    const feedLeft = document.createElement('div');
    feedLeft.className = 'spatial-feed-title-group';
    const feedTitle = document.createElement('h3');
    feedTitle.textContent = tr('最近研究动态');
    const filterBar = document.createElement('div');
    filterBar.className = 'spatial-feed-filters';
    filterBar.setAttribute('role', 'tablist');
    for (const [key, label] of [
      ['all', tr('全部')],
      ['resource', tr('文献资料')],
      ['log', tr('日志与笔记')],
      ['topic', tr('课题与计划')]
    ]) {
      const fb = document.createElement('button');
      fb.type = 'button';
      fb.role = 'tab';
      fb.className = 'spatial-feed-filter' + (feedFilter === key ? ' is-active' : '');
      fb.setAttribute('aria-selected', String(feedFilter === key));
      fb.textContent = label;
      fb.onclick = () => { feedFilter = key; render(); };
      filterBar.append(fb);
    }
    feedLeft.append(feedTitle, filterBar);

    const feedRight = document.createElement('div');
    feedRight.className = 'spatial-card-head-actions';
    const newRecBtn = document.createElement('button');
    newRecBtn.type = 'button';
    newRecBtn.className = 'spatial-mini-btn';
    newRecBtn.textContent = `+ ${tr('新建记录')}`;
    newRecBtn.onclick = () => { if (typeof openEditor === 'function') openEditor(); };
    feedRight.append(newRecBtn);
    feedHead.append(feedLeft, feedRight);

    const feedItems = [...list]
      .filter(matchesFeedFilter)
      .sort((a, b) => String(b.updatedAt || b.createdAt || b.date || '').localeCompare(String(a.updatedAt || a.createdAt || a.date || '')))
      .slice(0, 6);

    const feedGrid = document.createElement('div');
    feedGrid.className = 'spatial-feed-grid';
    if (!feedItems.length) {
      const empty = document.createElement('p');
      empty.className = 'spatial-bento-empty';
      empty.textContent = tr('该分类暂无研究记录，可点击右上角新建或直接拖入文献。');
      feedGrid.append(empty);
    } else {
      for (const rec of feedItems) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'spatial-feed-item';
        const top = document.createElement('div');
        top.className = 'spatial-feed-item-top';
        const kind = document.createElement('span');
        const media = inferMedia(rec);
        kind.className = `spatial-feed-kind is-${media.key}`;
        kind.textContent = rec.type === 'resource' ? media.label : tr(TYPE_LABELS[rec.type] || '记录');
        const dt = document.createElement('span');
        dt.className = 'spatial-feed-date';
        dt.textContent = shortDate(rec.updatedAt || rec.date);
        top.append(kind, dt);

        const title = document.createElement('strong');
        title.className = 'spatial-feed-item-title';
        title.textContent = cleanText(rec.title || tr('未命名记录'));

        const excerpt = document.createElement('p');
        excerpt.className = 'spatial-feed-excerpt';
        excerpt.textContent = stripExcerpt(rec.summary || rec.body || '') || tr('点击查看详情或展开精读');

        card.append(top, title, excerpt);
        const tags = Array.isArray(rec.tags) ? rec.tags.filter(Boolean).slice(0, 2) : [];
        if (tags.length) {
          const tagRow = document.createElement('div');
          tagRow.className = 'spatial-feed-tags';
          for (const tg of tags) {
            const chip = document.createElement('span');
            chip.className = 'spatial-feed-tag';
            chip.textContent = tg;
            tagRow.append(chip);
          }
          card.append(tagRow);
        }
        card.onclick = () => openRecordFromBento(rec);
        feedGrid.append(card);
      }
    }
    feedCard.append(feedHead, feedGrid);

    grid.append(readCard, topicCard, feedCard);
    host.append(grid);
    window.DoNoteSpatialShell?.syncHitlBadge?.();
  }

  window.DoNoteSpatialHome = { render, unmount, handleOmniSubmit };
})();
