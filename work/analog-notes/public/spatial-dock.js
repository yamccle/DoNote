/**
 * [INPUT]: 依赖 window.DoNoteAgUi、window.DoNoteStudioState、window.DoNoteEvidence 与 window.DoNoteSpatialShell。
 * [OUTPUT]: 挂载 window.DoNoteSpatialDock，提供右侧停靠式 AI 协同抽屉（实时 AG-UI 推演、带计数徽章的 HITL 待审草稿收件箱、按标签自动显隐底部输入框）及阅读器划词直通工坊桥接。
 * [POS]: 新一代空间工作台的右半屏 Copilot 引擎，实现「左源文 + 右 AI 协同」同屏无遮挡工作流。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  let hostEl = null;
  let activeTab = 'agent';
  let activeController = null;
  let pinnedExcerpt = null;
  let dockHistory = [];

  function tr(text) {
    return window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(text) : text;
  }

  function mount(container) {
    hostEl = container;
    hostEl.replaceChildren();

    const head = document.createElement('div');
    head.className = 'spatial-dock-head';
    const tabs = document.createElement('div');
    tabs.className = 'spatial-dock-tabs';
    tabs.setAttribute('role', 'tablist');

    const agentTab = document.createElement('button');
    agentTab.type = 'button';
    agentTab.role = 'tab';
    agentTab.dataset.dockTab = 'agent';
    agentTab.setAttribute('aria-selected', 'true');
    agentTab.textContent = `✦ ${tr('Agent 推演')}`;
    agentTab.onclick = () => showTab('agent');

    const draftsTab = document.createElement('button');
    draftsTab.type = 'button';
    draftsTab.role = 'tab';
    draftsTab.dataset.dockTab = 'drafts';
    draftsTab.setAttribute('aria-selected', 'false');
    const draftsLabel = document.createElement('span');
    draftsLabel.textContent = tr('待审草稿');
    const draftsBadge = document.createElement('span');
    draftsBadge.id = 'spatialDockDraftsBadge';
    draftsBadge.className = 'spatial-dock-tab-badge';
    draftsBadge.hidden = true;
    draftsTab.append(draftsLabel, draftsBadge);
    draftsTab.onclick = () => showTab('drafts');

    tabs.append(agentTab, draftsTab);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.setAttribute('aria-label', tr('收起分屏协同栏'));
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => window.DoNoteSpatialShell?.setDockOpen?.(false);

    head.append(tabs, closeBtn);

    const body = document.createElement('div');
    body.className = 'spatial-dock-body';
    body.id = 'spatialDockBody';

    const agentFeed = document.createElement('div');
    agentFeed.id = 'spatialDockFeed';
    agentFeed.className = 'spatial-dock-feed';

    const emptyBox = document.createElement('div');
    emptyBox.id = 'spatialDockEmpty';
    emptyBox.className = 'spatial-dock-empty';
    const emptyTitle = document.createElement('strong');
    emptyTitle.textContent = `✦ ${tr('AG-UI 科研副驾驶')}`;
    const emptyDesc = document.createElement('p');
    emptyDesc.textContent = tr('边读边问：自动关联当前文献与资料库，生成带出处对比与草稿并经你审批入库。');
    const starters = document.createElement('div');
    starters.className = 'spatial-dock-starters';
    for (const [label, prompt] of [
      [tr('对比已收录文献的核心指标'), '/compare 请横向对比已收录文献的核心方法与关键定量指标'],
      [tr('沉淀为结构化研究草稿'), '/draft 请结合本机文献证据起草一份结构化研究笔记']
    ]) {
      const sb = document.createElement('button');
      sb.type = 'button';
      sb.className = 'spatial-dock-starter-btn';
      sb.textContent = `→ ${label}`;
      sb.onclick = () => void ask(prompt);
      starters.append(sb);
    }
    emptyBox.append(emptyTitle, emptyDesc, starters);
    agentFeed.append(emptyBox);

    const draftsHost = document.createElement('div');
    draftsHost.id = 'spatialDockDrafts';
    draftsHost.hidden = true;

    body.append(agentFeed, draftsHost);

    const composer = document.createElement('div');
    composer.className = 'spatial-dock-composer';

    const ctxSlot = document.createElement('div');
    ctxSlot.id = 'spatialDockContextSlot';
    ctxSlot.hidden = true;

    const textarea = document.createElement('textarea');
    textarea.id = 'spatialDockInput';
    textarea.rows = 2;
    textarea.placeholder = tr('针对当前资料提问，或输入 /compare、/tension 发起协同变更…');
    textarea.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void ask(textarea.value);
      }
    });

    const foot = document.createElement('div');
    foot.className = 'spatial-dock-composer-foot';
    const status = document.createElement('span');
    status.id = 'spatialDockStatus';
    status.className = 'spatial-bento-sub';
    status.textContent = tr('AG-UI 实时协同就绪');

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:6px';
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.id = 'spatialDockStopBtn';
    stopBtn.className = 'secondary';
    stopBtn.textContent = tr('停止');
    stopBtn.hidden = true;
    stopBtn.onclick = () => activeController?.abort();

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.id = 'spatialDockSendBtn';
    sendBtn.className = 'primary';
    sendBtn.textContent = tr('发送');
    sendBtn.onclick = () => void ask(textarea.value);

    btns.append(stopBtn, sendBtn);
    foot.append(status, btns);
    composer.append(ctxSlot, textarea, foot);

    hostEl.append(head, body, composer);
    installReaderSelectionBridge();
  }

  function showTab(tab) {
    activeTab = tab === 'drafts' ? 'drafts' : 'agent';
    if (!hostEl) return;
    for (const btn of hostEl.querySelectorAll('[data-dock-tab]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.dockTab === activeTab));
    }
    const feed = hostEl.querySelector('#spatialDockFeed');
    const drafts = hostEl.querySelector('#spatialDockDrafts');
    const composer = hostEl.querySelector('.spatial-dock-composer');
    if (feed) feed.hidden = activeTab !== 'agent';
    if (drafts) drafts.hidden = activeTab !== 'drafts';
    if (composer) composer.hidden = activeTab === 'drafts';
    if (activeTab === 'drafts') renderDrafts();
  }

  function syncDraftsBadge(count) {
    const badge = hostEl?.querySelector('#spatialDockDraftsBadge');
    if (!badge) return;
    const n = Math.max(0, Number(count) || 0);
    badge.hidden = n === 0;
    badge.textContent = n > 0 ? String(n) : '';
  }

  function renderDrafts() {
    const box = hostEl?.querySelector('#spatialDockDrafts');
    if (!box) return;
    if (window.DoNoteStudioDigest?.renderDraftsInbox) {
      window.DoNoteStudioDigest.renderDraftsInbox(box, {
        syncDraftBadge: () => {
          window.DoNoteSpatialShell?.syncHitlBadge?.();
          window.DoNoteSpatialHome?.render?.();
        }
      });
    } else {
      box.textContent = tr('暂无待审草稿。');
    }
  }

  function refreshContext() {
    const slot = hostEl?.querySelector('#spatialDockContextSlot');
    if (!slot) return;
    slot.replaceChildren();
    const activeDoc = typeof readingSession !== 'undefined' && readingSession?.file
      ? readingSession.file.name
      : '';
    if (!pinnedExcerpt && !activeDoc) {
      slot.hidden = true;
      return;
    }
    slot.hidden = false;
    const chip = document.createElement('div');
    chip.className = 'spatial-dock-context-chip';
    const label = document.createElement('span');
    label.textContent = pinnedExcerpt
      ? `📌 ${tr('已带入摘录')}：${pinnedExcerpt.text.slice(0, 38)}…`
      : `📄 ${tr('当前联动文档')}：${activeDoc.slice(0, 32)}`;
    chip.append(label);
    if (pinnedExcerpt) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'link-button';
      clear.textContent = '×';
      clear.onclick = () => { pinnedExcerpt = null; refreshContext(); };
      chip.append(clear);
    }
    slot.append(chip);
  }

  function sendExcerptToDock(text, meta = {}) {
    const clean = String(text || '').trim();
    if (!clean) return;
    pinnedExcerpt = { text: clean, ...meta };
    window.DoNoteSpatialShell?.setDockOpen?.(true);
    showTab('agent');
    refreshContext();
    const inp = hostEl?.querySelector('#spatialDockInput');
    if (inp) {
      inp.focus();
      if (!inp.value.trim()) inp.value = `请基于这段原文分析核心论点并核验出处：`;
    }
  }

  function installReaderSelectionBridge() {
    if (document.documentElement.dataset.spatialSelBridgeBound) return;
    document.documentElement.dataset.spatialSelBridgeBound = '1';
    const observer = new MutationObserver(() => {
      if (!window.DoNoteSpatialShell?.isActive?.()) return;
      const bar = document.querySelector('.pdf-selection-bar');
      if (bar && !bar.querySelector('#spatialSendSelectionBtn')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'spatialSendSelectionBtn';
        btn.className = 'pdf-mini-btn';
        btn.textContent = `✦ ${tr('送入工坊')}`;
        btn.onclick = () => {
          const sel = window.getSelection?.()?.toString?.() || '';
          if (sel.trim()) sendExcerptToDock(sel, { source: readingSession?.file?.name || 'PDF' });
        };
        bar.append(btn);
      }
    });
    if (document.body) observer.observe(document.body, { childList: true, subtree: true });
  }

  async function ask(rawPrompt) {
    if (!hostEl || activeController) return;
    const baseQ = String(rawPrompt || '').trim();
    if (!baseQ) return;
    showTab('agent');
    const question = pinnedExcerpt
      ? `${baseQ}\n\n【用户划选原文】\n${pinnedExcerpt.text.slice(0, 1200)}`
      : baseQ;

    const profileId = typeof appState !== 'undefined' ? appState?.activeId : '';
    const statusEl = hostEl.querySelector('#spatialDockStatus');
    const sendBtn = hostEl.querySelector('#spatialDockSendBtn');
    const stopBtn = hostEl.querySelector('#spatialDockStopBtn');
    const input = hostEl.querySelector('#spatialDockInput');
    const feed = hostEl.querySelector('#spatialDockFeed');

    let config;
    try { config = await getAiModelConfig(profileId, 'reader'); }
    catch (err) { if (statusEl) statusEl.textContent = err.message; return; }
    if (!config?.model) {
      if (statusEl) statusEl.textContent = tr('请先在设置中心配置问答模型。');
      if (typeof openAiModelSettings === 'function') openAiModelSettings('reader');
      return;
    }

    activeController = new AbortController();
    sendBtn.disabled = true;
    stopBtn.hidden = false;
    if (input) input.value = '';
    pinnedExcerpt = null;
    refreshContext();

    const emptyBox = hostEl.querySelector('#spatialDockEmpty');
    if (emptyBox) emptyBox.hidden = true;
    const runView = window.DoNoteStudioState.createAgentRunView(feed, baseQ);
    try {
      const sources = await window.DoNoteEvidence?.listSources?.(profileId) || [];
      const currentFileId = typeof readingSession !== 'undefined' ? readingSession?.file?.id : '';
      const scoped = currentFileId ? sources.filter(s => s.fileId === currentFileId).map(s => s.key) : [];

      const res = await window.DoNoteAgUi.runLocalWorkspaceAgent({
        question,
        checkedKeys: scoped,
        allSourcesCount: sources.length,
        chatHistory: dockHistory,
        profileId,
        config,
        scene: 'reader',
        requireApproval: true,
        signal: activeController.signal,
        onProgress: msg => { if (statusEl && msg) statusEl.textContent = msg; },
        onEvent: ev => runView.onEvent(ev)
      });

      dockHistory.push({ role: 'user', content: baseQ }, { role: 'assistant', content: res.rawAnswer });
      if (res.outcome?.outcome === 'interrupt' && res.outcome.interrupt) {
        window.DoNoteStudioState.renderHitlInterruptCard(runView.hitlSlot, res.outcome.interrupt, {
          onResolve: async ({ decision, editedProposal }) => {
            await window.DoNoteAgUi.resumeRun({
              transport: res.transport,
              runId: res.runId,
              interruptId: res.outcome.interrupt.id,
              decision,
              editedProposal,
              profileId,
              onEvent: ev => window.DoNoteStudioState.handleAgUiEvent(ev)
            });
            window.DoNoteSpatialShell?.syncHitlBadge?.();
            window.DoNoteSpatialHome?.render?.();
          }
        });
        if (statusEl) statusEl.textContent = tr('已生成待审提案，请在上方卡片审批');
      } else if (statusEl) {
        statusEl.textContent = tr('推演完成');
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = err?.name === 'AbortError' ? tr('已停止生成') : (err.message || '执行失败');
    } finally {
      activeController = null;
      sendBtn.disabled = false;
      stopBtn.hidden = true;
    }
  }

  window.DoNoteSpatialDock = { mount, showTab, refreshContext, sendExcerptToDock, ask, syncDraftsBadge };
})();
