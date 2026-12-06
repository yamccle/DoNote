/**
 * [INPUT]: 读取 appState、records、window.DoNoteEvidence 与 window.DoNoteSpatialShell。
 * [OUTPUT]: 挂载 window.DoNoteSpatialHome，在 data-ui-style="spatial" 首页渲染三合一智能指令台（OmniBar）与三栏 Neo-Bento 工作台卡片。
 * [POS]: 新一代空间工作台首屏交互层，实现 Ask-First 科研入口、继续精读与首页 HITL 待审提案聚合。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  let rootEl = null;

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

  function tr(text) {
    return window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(text) : text;
  }

  function greetingText() {
    const h = new Date().getHours();
    if (h < 11) return tr('早上好，开启今日精读与推演');
    if (h < 14) return tr('中午好，继续推进当前课题');
    if (h < 19) return tr('下午好，专注跨文献实证分析');
    return tr('晚上好，沉淀今日研究灵感');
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
    return rootEl;
  }

  function unmount() {
    if (rootEl) rootEl.hidden = true;
  }

  function openRecordFromBento(rec, forceDetail = false) {
    if (!rec) return;
    const att = rec.attachments?.[0];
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
      title: rec.title || '未命名',
      icon: rec.type === 'resource' ? '📄' : '📝',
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
    const readingMap = profile?.reading || {};
    const lastOpenedOf = r => {
      const ids = [r.id, ...(r.attachments || []).map(a => a.id)];
      return ids.map(id => readingMap[id]?.lastOpened).filter(Boolean).sort().pop() || r.readerProgress?.lastOpened || r.webReading?.updatedAt || '';
    };
    const isReadableSource = r => r.type === 'resource' || Boolean(r.webArticle) || (r.attachments || []).length > 0 || r.type === 'paper';
    const readingPool = list.filter(isReadableSource);
    const recentDocs = [...(readingPool.length ? readingPool : list)]
      .sort((a, b) => {
        const la = lastOpenedOf(a), lb = lastOpenedOf(b);
        if (la !== lb) return String(lb).localeCompare(String(la));
        return String(b.updatedAt || b.date || '').localeCompare(String(a.updatedAt || a.date || ''));
      })
      .slice(0, 4);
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
    meta.textContent = `${list.length} ${tr('份资料与记录')} · ${drafts.length} ${tr('条待审提案')}`;
    heroHead.append(h2, meta);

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
        b.textContent = `${h.type === 'resource' ? '📄' : '📝'} ${h.title || tr('未命名记录')}`;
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

    const chips = document.createElement('div');
    chips.className = 'spatial-omni-chips';
    const starters = [
      [tr('对比核心文献指标'), '/compare 请横向对比资料库核心文献的方法与定量指标'],
      [tr('构建跨文献张力图谱'), '/tension 请梳理当前文献的方法演进与观点分歧'],
      [tr('起草阶段综述简报'), '/outline 请基于现有资料拟定阶段科研综述简报'],
      [tr('打开知识脉络思维树'), '__tree__']
    ];
    for (const [label, cmd] of starters) {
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
    hero.append(heroHead, form, suggestBox, chips);

    // 2. Three Modular Bento Cards
    const grid = document.createElement('div');
    grid.className = 'spatial-bento-grid';

    // Card A: Continue Reading
    const readCard = document.createElement('article');
    readCard.className = 'spatial-bento-card';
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
    if (!recentDocs.length) {
      const empty = document.createElement('p');
      empty.className = 'spatial-bento-empty';
      empty.textContent = tr('还没有导入文献或笔记，可直接拖拽 PDF/Markdown 到窗口投递。');
      readList.append(empty);
    } else {
      for (const rec of recentDocs) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spatial-bento-item';
        item.title = rec.title || '';
        const t = document.createElement('span');
        t.className = 'spatial-bento-item-title';
        t.textContent = rec.title || tr('未命名记录');
        const sub = document.createElement('span');
        sub.className = 'spatial-bento-sub';
        sub.textContent = rec.status || rec.type || '';
        item.append(t, sub);
        item.onclick = () => openRecordFromBento(rec);
        readList.append(item);
      }
    }
    readCard.append(readHead, readList);

    // Card B: HITL Agent Inbox
    const hitlCard = document.createElement('article');
    hitlCard.className = 'spatial-bento-card';
    const hitlHead = document.createElement('div');
    hitlHead.className = 'spatial-bento-card-head';
    const hitlTitle = document.createElement('h3');
    hitlTitle.textContent = tr('待审提案');
    if (drafts.length > 0) {
      const reviewBtn = document.createElement('button');
      reviewBtn.type = 'button';
      reviewBtn.className = 'link-button';
      reviewBtn.textContent = tr('去审批 →');
      reviewBtn.onclick = () => {
        window.DoNoteSpatialShell?.setDockOpen?.(true);
        window.DoNoteSpatialDock?.showTab?.('drafts');
      };
      hitlHead.append(hitlTitle, reviewBtn);
    } else {
      const badge = document.createElement('span');
      badge.className = 'spatial-bento-sub';
      badge.textContent = tr('0 条待审');
      hitlHead.append(hitlTitle, badge);
    }
    const hitlList = document.createElement('div');
    hitlList.className = 'spatial-bento-list';
    if (!drafts.length) {
      const empty = document.createElement('p');
      empty.className = 'spatial-bento-empty';
      empty.textContent = tr('暂无待审草稿。发起多步推演或 /compare 后，Agent 生成的变更将先在此等待你的审批。');
      hitlList.append(empty);
    } else {
      for (const d of drafts.slice(0, 4)) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spatial-bento-item';
        item.title = d.title || '';
        const t = document.createElement('span');
        t.className = 'spatial-bento-item-title';
        t.textContent = `⏸ ${d.title || tr('待审草稿')}`;
        const sub = document.createElement('span');
        sub.className = 'spatial-bento-sub';
        sub.textContent = tr(DRAFT_KIND_LABELS[d.kind] || d.kind || '草稿');
        item.append(t, sub);
        item.onclick = () => {
          window.DoNoteSpatialShell?.setDockOpen?.(true);
          window.DoNoteSpatialDock?.showTab?.('drafts');
        };
        hitlList.append(item);
      }
    }
    hitlCard.append(hitlHead, hitlList);

    // Card C: Active Topics, Issues & Plans
    const topicCard = document.createElement('article');
    topicCard.className = 'spatial-bento-card';
    const topicHead = document.createElement('div');
    topicHead.className = 'spatial-bento-card-head';
    const topicTitle = document.createElement('h3');
    topicTitle.textContent = tr('课题与待办');
    const allIssuesBtn = document.createElement('button');
    allIssuesBtn.type = 'button';
    allIssuesBtn.className = 'link-button';
    allIssuesBtn.textContent = tr('全部记录 →');
    allIssuesBtn.onclick = () => window.DoNoteSpatialShell?.openViewTab?.('issue');
    topicHead.append(topicTitle, allIssuesBtn);
    const topicList = document.createElement('div');
    topicList.className = 'spatial-bento-list';
    if (!openIssues.length) {
      const empty = document.createElement('p');
      empty.className = 'spatial-bento-empty';
      empty.textContent = tr('当前无待排查问题或进行中计划，所有课题均已闭环。');
      topicList.append(empty);
    } else {
      for (const iss of openIssues) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spatial-bento-item';
        item.title = iss.title || '';
        const t = document.createElement('span');
        t.className = 'spatial-bento-item-title';
        t.textContent = iss.title || tr('未命名记录');
        const sub = document.createElement('span');
        sub.className = 'spatial-bento-sub';
        sub.textContent = iss.status || (iss.type === 'plan' ? tr('计划') : tr('问题'));
        item.append(t, sub);
        item.onclick = () => openRecordFromBento(iss);
        topicList.append(item);
      }
    }
    topicCard.append(topicHead, topicList);

    grid.append(readCard, hitlCard, topicCard);
    host.append(hero, grid);
    window.DoNoteSpatialShell?.syncHitlBadge?.();
  }

  window.DoNoteSpatialHome = { render, unmount, handleOmniSubmit };
})();
