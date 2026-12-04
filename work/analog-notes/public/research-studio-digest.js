/**
 * [INPUT]: 读取工坊已选资料来源、全部来源、会话历史与对话框节点。
 * [OUTPUT]: 挂载 window.DoNoteStudioDigest，渲染左栏已选摘要、首屏资料速览、「先提问」建议问题，并提供参考笔记提示词拼装与按工作台隔离的轻量会话持久化。
 * [POS]: 研究工坊「先提问后选源」首屏与会话恢复层；不直接发起模型请求，与主会话编排解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const SESSION_PREFIX = 'donote-studio-session-v1:';
  const TYPE_LABELS = { pdf: 'PDF', video: '视频', ppt: 'PPT', web: '网页', note: '参考笔记' };
  const DEFAULT_PROMPTS = [
    ['提炼核心创新与前提假设', '请基于勾选资料，提炼各文献的核心方法创新、关键理论假设与适用边界，每一条结论必须标注 [E#] 引用编号。'],
    ['横向对比架构与实证指标', '请横向对比勾选资料中的系统架构、关键实证参数、测试条件与优劣取舍，用表格与要点呈现并逐项标注 [E#]。'],
    ['排查跨文献分歧与研究空白', '请找出勾选资料之间存在观点张力、实验结论不一致或尚未解决的研究空白，并逐项给出 [E#] 原文依据。'],
    ['梳理工科/科研可复用设计准则', '请从勾选资料与我的批注中提炼可直接指导后续实验或电路/系统设计的定量经验法则，并附上 [E#] 出处。']
  ];
  const ASK_FIRST_PROMPTS = [
    ['整理资料库的核心结论', '请从资料库中检索与我当前研究最相关的文献，提炼核心方法、关键结论与适用边界，并标注 [E#] 出处。'],
    ['找出跨文献的分歧与空白', '请跨资料库检索，找出存在观点张力或结论不一致的文献，并逐项给出 [E#] 原文依据。'],
    ['哪些结论缺少原文出处', '请审查资料库中与我研究相关的定量指标与结论，列出缺少可核验原文出处、或仅为推断的条目。'],
    ['汇总文献与视频的推导脉络', '请结合资料库中的文献与视频字幕，梳理关键推导、公式与结论，并标注 [E#] 与时间码出处。']
  ];

  const sum = (sources, key) => sources.reduce((total, src) => total + (Number(src[key]) || 0), 0);

  function typeCounts(sources) {
    const counts = {};
    for (const src of sources) counts[src.sourceType] = (counts[src.sourceType] || 0) + 1;
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }

  function statText(sources, withCount = true) {
    const parts = withCount ? [`${sources.length} 份`] : [];
    const pages = sum(sources, 'pageCount');
    const marks = sum(sources, 'markCount');
    if (pages) parts.push(`${pages} 页`);
    if (marks) parts.push(`${marks} 条批注`);
    return parts.join(' · ');
  }

  function renderSummary(dialog, sources) {
    const host = dialog.querySelector('#studioSourceSummary');
    const badge = dialog.querySelector('#studioCheckedBadge');
    if (badge) badge.textContent = `已选 ${sources.length}`;
    if (!host) return;
    host.replaceChildren();
    if (!sources.length) {
      host.textContent = '尚未选择资料';
      return;
    }
    const line = document.createElement('strong');
    line.textContent = statText(sources);
    host.append(line);
    for (const [type, count] of typeCounts(sources)) {
      const chip = document.createElement('span');
      chip.className = `studio-type-chip is-${type}`;
      chip.textContent = `${TYPE_LABELS[type] || type} ${count}`;
      host.append(chip);
    }
  }

  function promptsFor(sources) {
    if (!sources.length) return ASK_FIRST_PROMPTS;
    const pdf = sources.filter(src => src.sourceType === 'pdf').length;
    const video = sources.filter(src => src.sourceType === 'video').length;
    const out = [];
    if (pdf > 1) out.push(['对比这几篇 PDF 的方法与指标', '请横向对比勾选 PDF 中的系统架构、关键实证参数、测试条件与优劣取舍，用表格与要点呈现并逐项标注 [E#]。']);
    if (sources.length > 1) out.push(['找出这些资料的结论分歧', '请找出勾选资料之间存在观点张力、实验结论不一致或尚未解决的研究空白，并逐项给出 [E#] 原文依据。']);
    if (pdf) out.push(['哪些结论缺少原文出处？', '请审查勾选资料中定量指标与结论是否有可核验的原文出处，列出缺少依据或仅为推断的条目。']);
    if (video) out.push(['总结视频里的关键推导与时间码', '请总结勾选视频中的关键推导、公式与结论，并标注 [MM:SS] 时间码与 [E#] 依据。']);
    for (const item of DEFAULT_PROMPTS) {
      if (out.length >= 4) break;
      if (!out.some(entry => entry[0] === item[0])) out.push(item);
    }
    return out.slice(0, 4);
  }

  function renderDigest(dialog, sources, onAsk, onSelectAll) {
    const host = dialog.querySelector('#studioSourceDigest');
    const starterHost = dialog.querySelector('#studioStarterChips');
    if (!host || !starterHost) return;
    host.replaceChildren();
    if (!sources.length) {
      const title = document.createElement('strong');
      title.textContent = '直接提问，自动推荐来源';
      const hint = document.createElement('p');
      hint.textContent = '也可以先在左栏勾选，或点下方「全选当前」。';
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'secondary';
      select.textContent = '全选当前';
      select.onclick = () => onSelectAll?.();
      host.append(title, hint, select);
    } else {
      const head = document.createElement('div');
      head.className = 'studio-digest-head';
      const title = document.createElement('strong');
      title.textContent = `已选 ${sources.length} 份资料`;
      const stats = document.createElement('span');
      stats.textContent = statText(sources, false) || `${sources.length} 份资料`;
      head.append(title, stats);
      const titles = document.createElement('div');
      titles.className = 'studio-digest-titles';
      for (const src of sources.slice(0, 3)) {
        const item = document.createElement('span');
        item.className = 'studio-digest-title';
        item.textContent = src.title;
        item.title = src.title;
        titles.append(item);
      }
      if (sources.length > 3) {
        const more = document.createElement('span');
        more.className = 'studio-digest-title is-more';
        more.textContent = `+${sources.length - 3}`;
        titles.append(more);
      }
      host.append(head, titles);
    }
    starterHost.replaceChildren();
    for (const [label, prompt] of promptsFor(sources)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'studio-starter-chip';
      chip.textContent = label;
      chip.onclick = () => onAsk?.(prompt);
      starterHost.append(chip);
    }
  }

  function formatReferenceNotes(notes) {
    if (!Array.isArray(notes) || !notes.length) return '';
    const lines = notes.map((n, i) => `[R${i + 1}] 《${n.title}》\n${n.body}`);
    return `【用户勾选的参考笔记（仅作观点与阶段结论参考，不可冒充 [E#] 文章原文出处）】\n${lines.join('\n\n')}`;
  }

  function loadSession(profileId) {
    if (!profileId) return { chatHistory: [], checkedKeys: [] };
    try {
      const raw = JSON.parse(sessionStorage.getItem(SESSION_PREFIX + profileId) || 'null');
      return {
        chatHistory: Array.isArray(raw?.chatHistory) ? raw.chatHistory.slice(-12) : [],
        checkedKeys: Array.isArray(raw?.checkedKeys) ? raw.checkedKeys.slice(0, 60) : []
      };
    } catch { return { chatHistory: [], checkedKeys: [] }; }
  }

  function saveSession(profileId, { chatHistory = [], checkedKeys = [] } = {}) {
    if (!profileId) return;
    try {
      sessionStorage.setItem(SESSION_PREFIX + profileId, JSON.stringify({
        chatHistory: chatHistory.slice(-12).map(m => ({ role: m.role, content: String(m.content || '').slice(0, 4000) })),
        checkedKeys: [...checkedKeys].slice(0, 60)
      }));
    } catch {}
  }

  function clearSession(profileId) {
    if (!profileId) return;
    try { sessionStorage.removeItem(SESSION_PREFIX + profileId); } catch {}
  }

  function renderRestoredHistory(dialog, chatHistory) {
    const host = dialog?.querySelector('#studioMessages');
    if (!host || !Array.isArray(chatHistory) || !chatHistory.length) return;
    if (host.querySelector('.studio-exchange')) return;
    const emptyEl = dialog.querySelector('#studioChatEmpty');
    if (emptyEl) emptyEl.hidden = true;
    for (let i = 0; i < chatHistory.length; i += 2) {
      const u = chatHistory[i];
      const a = chatHistory[i + 1];
      if (!u || u.role !== 'user') continue;
      const wrap = document.createElement('article');
      wrap.className = 'studio-exchange is-restored';
      const qRow = document.createElement('div');
      qRow.className = 'studio-user-q';
      qRow.textContent = u.content;
      const card = document.createElement('div');
      card.className = 'studio-answer-card';
      const head = document.createElement('header');
      head.className = 'studio-card-meta';
      head.innerHTML = '<span class="studio-token-tag">已恢复会话</span>';
      const body = document.createElement('div');
      body.className = 'studio-answer-body rich-content';
      const cleanA = String(a?.content || '').replace(/```donote-meta[\s\S]*?```\s*$/i, '').trim();
      if (typeof renderAiAnswerRich === 'function') renderAiAnswerRich(body, cleanA, [], null);
      else body.textContent = cleanA;
      card.append(head, body);
      wrap.append(qRow, card);
      host.append(wrap);
    }
  }

  function render({ dialog, allSources, checkedKeys, onAsk, onSelectAll }) {
    if (!dialog) return;
    const sources = (allSources || []).filter(src => checkedKeys?.has(src.key));
    renderSummary(dialog, sources);
    renderDigest(dialog, sources, onAsk, onSelectAll);
    const emptyBox = dialog.querySelector('#studioChatEmpty');
    if (emptyBox && !emptyBox.hidden) window.DoNoteAmbientMedia?.mountEmptyBanner?.(emptyBox, 'studio-welcome');
  }

  function renderAuditDrawer(dialog) {
    const listEl = dialog?.querySelector('#studioAuditList');
    if (!listEl) return;
    const logs = window.DoNoteEvidence.getAuditLogs(appState?.activeId);
    listEl.replaceChildren();
    if (!logs.length) {
      const p = document.createElement('p');
      p.className = 'studio-muted-note';
      p.textContent = '暂无外部模型请求记录。';
      listEl.append(p);
      return;
    }
    for (const item of logs.slice(0, 30)) {
      const row = document.createElement('div');
      row.className = 'studio-audit-row';
      row.textContent = `${new Date(item.at).toLocaleString('zh-CN')} · [${item.workflow}] · 模型 ${item.model} · 涉及 ${item.sourceCount} 份资料 / ${item.chunkCount} 段切片 · 约 ${item.estimatedTokens} tokens`;
      listEl.append(row);
    }
  }

  function summarizeDraftBody(rawBody) {
    const text = String(rawBody || '').trim();
    if (!text) return { question: '', analysis: '' };
    const qMatch = text.match(/###\s*研究提问\s*\n+([\s\S]*?)(?=\n+###\s*|$)/);
    const aMatch = text.match(/###\s*实证分析\s*\n+([\s\S]*)$/);
    const question = qMatch ? qMatch[1].replace(/\s+/g, ' ').trim() : '';
    const analysisRaw = aMatch ? aMatch[1] : text.replace(/###\s*研究提问[\s\S]*?(?=\n+###\s*|$)/, '');
    const analysis = analysisRaw
      .replace(/```donote-meta[\s\S]*?```/gi, '')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { question, analysis: analysis || text.replace(/\s+/g, ' ').trim() };
  }

  function extractDraftSources(draft) {
    const profile = appState?.profiles?.find(p => p.id === appState?.activeId);
    const recMap = new Map((profile?.records || []).map(r => [r.id, r]));
    const byRec = new Map();
    for (const ev of draft.pdfEvidence || []) {
      const rid = ev.recordId || ev.fileId || ev.title || '';
      if (!rid) continue;
      const rec = recMap.get(ev.recordId);
      const title = rec?.title || ev.title || ev.fileName || '未命名文献';
      let entry = byRec.get(rid);
      if (!entry) {
        entry = { recordId: ev.recordId || '', fileId: ev.fileId || '', title, pages: new Set() };
        byRec.set(rid, entry);
      }
      if (Number.isFinite(Number(ev.page)) && Number(ev.page) > 0) entry.pages.add(Number(ev.page));
    }
    return [...byRec.values()].map(item => ({
      ...item,
      pagesList: [...item.pages].sort((a, b) => a - b)
    }));
  }

  function renderDraftsInbox(pane, { syncDraftBadge } = {}) {
    if (!pane) return;
    syncDraftBadge?.();
    const pending = window.DoNoteEvidence.listDrafts(appState?.activeId).filter(d => d.state === 'pending');
    pane.replaceChildren();
    const intro = document.createElement('p');
    intro.className = 'studio-muted-note';
    intro.textContent = 'AI 生成的对比表、综述与简报均暂存在此，可先核对来源文档与完整结论，再确认写入记录库。';
    pane.append(intro);

    if (!pending.length) {
      const empty = document.createElement('div');
      empty.className = 'studio-tool-box';
      empty.textContent = '当前没有待确认的 AI 草稿。';
      pane.append(empty);
      return;
    }

    for (const d of pending) {
      const card = document.createElement('article');
      card.className = 'studio-draft-card';
      card.dataset.draftId = d.id;

      const titleInp = document.createElement('input');
      titleInp.className = 'studio-draft-title-input';
      titleInp.value = d.title;
      titleInp.setAttribute('aria-label', '草稿标题');

      const sources = extractDraftSources(d);
      const sourceRow = document.createElement('div');
      sourceRow.className = 'studio-draft-sources';
      if (sources.length) {
        for (const src of sources.slice(0, 3)) {
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'studio-draft-source-pill';
          const pageSuffix = src.pagesList.length ? ` · p.${src.pagesList.slice(0, 3).join(',')}${src.pagesList.length > 3 ? '…' : ''}` : '';
          pill.title = `${src.title}${pageSuffix}（点击核对原文）`;
          pill.textContent = `📄 ${src.title.slice(0, 18)}${src.title.length > 18 ? '…' : ''}${pageSuffix}`;
          pill.onclick = () => {
            if (src.recordId && window.DoNoteStudioInspector?.openByRecordId) {
              window.DoNoteStudioInspector.openByRecordId(src.recordId, src.fileId, src.pagesList[0] || 1);
            } else if (src.recordId) {
              showDetail(src.recordId);
            }
          };
          sourceRow.append(pill);
        }
        if (sources.length > 3) {
          const more = document.createElement('span');
          more.className = 'studio-draft-source-more';
          more.textContent = `+${sources.length - 3} 篇`;
          sourceRow.append(more);
        }
      } else {
        const none = document.createElement('span');
        none.className = 'studio-muted-note';
        none.textContent = '未绑定特定原文页码';
        sourceRow.append(none);
      }

      const typeSel = document.createElement('select');
      typeSel.className = 'studio-draft-type-select';
      for (const [k, label] of [['paper', '文献阅读笔记'], ['issue', '问题与课题'], ['journal', '工作日志'], ['study', '学习日志']]) {
        if (statusOptions?.[k]) typeSel.add(new Option(`归入：${label}`, k, false, d.recordType === k));
      }

      const { question, analysis } = summarizeDraftBody(d.body);
      const summaryBox = document.createElement('div');
      summaryBox.className = 'studio-draft-summary';
      if (question) {
        const qLine = document.createElement('div');
        qLine.className = 'studio-draft-question';
        qLine.textContent = `提问：${question.slice(0, 68)}${question.length > 68 ? '…' : ''}`;
        summaryBox.append(qLine);
      }
      const aLine = document.createElement('div');
      aLine.className = 'studio-draft-excerpt';
      aLine.textContent = analysis.slice(0, 180) + (analysis.length > 180 ? '…' : '');
      summaryBox.append(aLine);

      const fullBody = document.createElement('div');
      fullBody.className = 'studio-draft-full rich-content';
      fullBody.hidden = true;

      const meta = document.createElement('span');
      meta.className = 'studio-muted-note';
      meta.textContent = `涉及 ${sources.length} 篇文档 · ${d.pdfEvidence?.length || 0} 处原文引用`;

      const row = document.createElement('div');
      row.className = 'studio-draft-actions';
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'studio-draft-expand-btn';
      expandBtn.textContent = '展开全文';
      expandBtn.onclick = () => {
        const opening = fullBody.hidden;
        if (opening && !fullBody.dataset.rendered) {
          const clean = String(d.body || '').replace(/```donote-meta[\s\S]*?```\s*$/i, '').trim();
          if (typeof renderAiAnswerRich === 'function') renderAiAnswerRich(fullBody, clean, [], null);
          else fullBody.textContent = clean;
          fullBody.dataset.rendered = '1';
        }
        fullBody.hidden = !opening;
        summaryBox.hidden = opening;
        expandBtn.textContent = opening ? '收起全文' : '展开全文';
      };

      const rightBtns = document.createElement('div');
      rightBtns.className = 'studio-draft-actions-right';
      const discardBtn = document.createElement('button');
      discardBtn.type = 'button';
      discardBtn.className = 'secondary';
      discardBtn.textContent = '丢弃';
      discardBtn.onclick = () => {
        window.DoNoteEvidence.rejectDraft(d.id);
        renderDraftsInbox(pane, { syncDraftBadge });
      };
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'primary';
      acceptBtn.textContent = '确认写入记录库';
      acceptBtn.onclick = async () => {
        try {
          window.DoNoteEvidence.saveDraft({ ...d, title: titleInp.value.trim() || d.title, recordType: typeSel.value });
          const saved = await window.DoNoteEvidence.acceptDraft(d.id);
          await window.DoNoteStudio?.refreshSources?.();
          renderDraftsInbox(pane, { syncDraftBadge });
          toast('已确认写入记录库并建立出处回跳', {
            label: '查看记录',
            run: () => { $('researchStudioDialog')?.close(); showDetail(saved.id); }
          });
        } catch (err) { toast(err.message); }
      };
      rightBtns.append(discardBtn, acceptBtn);
      row.append(expandBtn, rightBtns);
      card.append(titleInp, sourceRow, typeSel, summaryBox, fullBody, meta, row);
      pane.append(card);
    }
  }

  window.DoNoteStudioDigest = {
    render,
    renderAuditDrawer,
    renderDraftsInbox,
    formatReferenceNotes,
    loadSession,
    saveSession,
    clearSession,
    renderRestoredHistory
  };
})();
