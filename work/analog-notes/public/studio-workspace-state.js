/**
 * [INPUT]: 接收 AG-UI 事件流（STEP_*、TOOL_CALL_*、STATE_SNAPSHOT、STATE_DELTA、RUN_FINISHED）及研究工坊面板钩子。
 * [OUTPUT]: 挂载 window.DoNoteStudioState，提供 RFC 6902 JSON Patch 状态同步、20 步事务撤销回滚、多步轨迹视图与 HITL 审批卡片。
 * [POS]: 研究工坊的状态事务与人机协同安全闸门，确保一切 AI 结构化写入先经预览审批并支持一键回滚。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  const MAX_UNDO = 20;

  const KIND_LABELS = {
    'comparison-matrix': '对比矩阵',
    'tension-map': '张力图谱',
    'quiz': '溯源闪卡',
    'briefing': '组会简报',
    'record-draft': '研究草稿'
  };

  const KIND_TARGET_TAB = {
    'comparison-matrix': 'table',
    'tension-map': 'map',
    'quiz': 'brief',
    'briefing': 'drafts',
    'record-draft': 'drafts'
  };

  const STEP_LABELS = {
    workspace_grounding: '扫描课题快照',
    evidence_retrieval: '跨资料检索证据',
    context_grounding: '注入研究上下文',
    evidence_synthesis: '多源实证推演',
    workspace_patch_staging: '生成工坊变更提案',
    human_review_resolution: '应用人工审批结果'
  };

  function tr(text) {
    return window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(text) : text;
  }

  function initialState() {
    return {
      recommendedSourceKeys: [],
      comparisonMatrix: null,
      tensionMap: null,
      briefingOutline: '',
      flashcards: null,
      stagingProposals: [],
      approvedProposals: [],
      draftQueue: []
    };
  }

  let sharedState = initialState();
  const undoStack = [];
  let syncAdapter = null;

  function decodePointer(pointer) {
    if (typeof pointer !== 'string' || !pointer.startsWith('/')) throw new Error(`无效的 JSON Pointer: ${pointer}`);
    const parts = pointer.slice(1).split('/').map(s => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    for (const part of parts) {
      if (FORBIDDEN_KEYS.has(part)) throw new Error('拒绝访问受保护的对象原型键。');
    }
    return parts;
  }

  function applySingleOp(target, operation) {
    const { op, path, value } = operation || {};
    const parts = decodePointer(path);
    let cursor = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (cursor[key] === undefined || cursor[key] === null || typeof cursor[key] !== 'object') {
        cursor[key] = {};
      }
      cursor = cursor[key];
    }
    const leaf = parts[parts.length - 1];
    if (Array.isArray(cursor)) {
      if (op === 'add' && leaf === '-') {
        cursor.push(structuredClone(value));
        return;
      }
      const idx = Number(leaf);
      if (!Number.isInteger(idx) || idx < 0 || idx > cursor.length) throw new Error(`数组下标越界: ${leaf}`);
      if (op === 'add') cursor.splice(idx, 0, structuredClone(value));
      else if (op === 'replace') cursor[idx] = structuredClone(value);
      else if (op === 'remove') cursor.splice(idx, 1);
      else throw new Error(`不支持的补丁操作: ${op}`);
      return;
    }
    if (op === 'add' || op === 'replace') {
      cursor[leaf] = structuredClone(value);
    } else if (op === 'remove') {
      delete cursor[leaf];
    } else {
      throw new Error(`不支持的补丁操作: ${op}`);
    }
  }

  function applyJsonPatch(baseDoc, delta) {
    const next = structuredClone(baseDoc);
    for (const op of Array.isArray(delta) ? delta : []) {
      applySingleOp(next, op);
    }
    return next;
  }

  function registerSyncAdapter(adapter) {
    syncAdapter = adapter;
  }

  function applyCommittedProposalSideEffects(proposal) {
    if (!proposal) return { createdDraftId: null };
    let createdDraftId = null;
    if (proposal.kind === 'comparison-matrix') {
      syncAdapter?.applyMatrix?.(proposal);
    } else if (proposal.kind === 'tension-map') {
      syncAdapter?.applyTensionMap?.(proposal);
    } else if (proposal.kind === 'quiz') {
      syncAdapter?.applyFlashcards?.(proposal);
    } else if (proposal.kind === 'briefing' || proposal.kind === 'record-draft') {
      if (proposal.outline) syncAdapter?.applyOutline?.(proposal.outline);
      if (window.DoNoteEvidence?.saveDraft) {
        const links = window.DoNoteEvidence.toRecordEvidenceLinks?.((proposal.evidenceChunks || []).slice(0, 8)) || {};
        const saved = window.DoNoteEvidence.saveDraft({
          kind: proposal.kind,
          recordType: proposal.recordType || (proposal.kind === 'briefing' ? 'journal' : 'paper'),
          title: proposal.title || 'AI 协同研究草稿',
          body: proposal.body || '',
          tags: proposal.tags || ['研究工坊', 'Agent协同'],
          ...links
        });
        createdDraftId = saved?.id || null;
      }
      syncAdapter?.refreshDrafts?.();
    }
    return { createdDraftId };
  }

  function handleAgUiEvent(event) {
    if (!event || typeof event !== 'object') return sharedState;
    if (event.type === 'STATE_SNAPSHOT' && event.snapshot && typeof event.snapshot === 'object') {
      sharedState = { ...initialState(), ...structuredClone(event.snapshot) };
      return sharedState;
    }
    if (event.type === 'STATE_DELTA' && Array.isArray(event.delta)) {
      const prevSnapshot = structuredClone(sharedState);
      const prevApprovedLen = prevSnapshot.approvedProposals?.length || 0;
      const touchedRecommended = event.delta.some(op => op?.path === '/recommendedSourceKeys');
      sharedState = applyJsonPatch(sharedState, event.delta);

      if (touchedRecommended && Array.isArray(sharedState.recommendedSourceKeys) && sharedState.recommendedSourceKeys.length) {
        syncAdapter?.onRecommendSources?.(sharedState.recommendedSourceKeys);
      }

      const nextApproved = sharedState.approvedProposals || [];
      if (nextApproved.length > prevApprovedLen) {
        const latest = nextApproved[nextApproved.length - 1];
        const sideEffect = applyCommittedProposalSideEffects(latest);
        undoStack.push({
          id: latest.id || `undo_${Date.now()}`,
          title: latest.title || '工坊变更',
          kind: latest.kind,
          prevState: prevSnapshot,
          createdDraftId: sideEffect.createdDraftId
        });
        if (undoStack.length > MAX_UNDO) undoStack.shift();
      }
    }
    return sharedState;
  }

  function undoLastCommit(targetProposalId = '') {
    if (!undoStack.length) return false;
    let idx = undoStack.length - 1;
    if (targetProposalId) {
      const found = undoStack.findIndex(item => item.id === targetProposalId);
      if (found >= 0) idx = found;
    }
    const [entry] = undoStack.splice(idx, 1);
    sharedState = structuredClone(entry.prevState);

    if (entry.createdDraftId && window.DoNoteEvidence?.discardDraft) {
      try { window.DoNoteEvidence.discardDraft(entry.createdDraftId, typeof appState !== 'undefined' ? appState?.activeId : ''); } catch {}
    } else if (entry.createdDraftId && typeof localStorage !== 'undefined') {
      const pid = typeof appState !== 'undefined' ? appState?.activeId : '';
      const key = `donote-ai-drafts-v1:${pid || 'default'}`;
      try {
        const list = JSON.parse(localStorage.getItem(key) || '[]').filter(d => d.id !== entry.createdDraftId);
        localStorage.setItem(key, JSON.stringify(list));
      } catch {}
    }

    syncAdapter?.restoreState?.(sharedState, entry.kind);
    syncAdapter?.refreshDrafts?.();
    return true;
  }

  function createAgentRunView(hostEl, questionText) {
    const wrap = document.createElement('div');
    wrap.className = 'studio-exchange agui-run-exchange';

    const qEl = document.createElement('div');
    qEl.className = 'studio-user-q';
    qEl.textContent = questionText;

    const card = document.createElement('div');
    card.className = 'studio-answer-card agui-live-card';

    const traceBar = document.createElement('div');
    traceBar.className = 'agui-trace-bar';
    traceBar.setAttribute('aria-label', tr('Agent 执行步骤'));

    const toolDrawer = document.createElement('div');
    toolDrawer.className = 'agui-tool-drawer';
    toolDrawer.hidden = true;

    const reasonDetails = document.createElement('details');
    reasonDetails.className = 'agui-reasoning-box';
    reasonDetails.hidden = true;
    const reasonSummary = document.createElement('summary');
    reasonSummary.textContent = tr('查看推理过程');
    const reasonBody = document.createElement('div');
    reasonBody.className = 'agui-reasoning-body';
    reasonDetails.append(reasonSummary, reasonBody);

    const liveBody = document.createElement('div');
    liveBody.className = 'studio-answer-body rich-content';
    const initThinking = document.createElement('span');
    initThinking.className = 'ai-thinking';
    initThinking.textContent = tr('正在启动多步实证规划…');
    liveBody.append(initThinking);

    const hitlSlot = document.createElement('div');
    hitlSlot.className = 'agui-hitl-slot';

    card.append(traceBar, toolDrawer, reasonDetails, liveBody, hitlSlot);
    wrap.append(qEl, card);
    hostEl.append(wrap);
    wrap.scrollIntoView({ block: 'nearest' });

    const stepNodes = new Map();
    const toolCalls = new Map();
    let fullText = '';
    let fullReasoning = '';
    let paintTimer = 0;

    function upsertStep(stepName, status) {
      let chip = stepNodes.get(stepName);
      if (!chip) {
        chip = document.createElement('span');
        chip.className = 'agui-step-chip';
        stepNodes.set(stepName, chip);
        traceBar.append(chip);
      }
      chip.dataset.status = status;
      const prefix = status === 'done' ? '✓ ' : status === 'active' ? '● ' : '';
      chip.textContent = prefix + tr(STEP_LABELS[stepName] || stepName);
    }

    function renderToolBadge(tc) {
      let btn = traceBar.querySelector(`[data-tool-id="${tc.id}"]`);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'agui-tool-pill';
        btn.dataset.toolId = tc.id;
        btn.onclick = () => {
          const same = toolDrawer.dataset.activeTool === tc.id && !toolDrawer.hidden;
          toolDrawer.hidden = same;
          if (!same) {
            toolDrawer.dataset.activeTool = tc.id;
            toolDrawer.textContent = `${tc.name}(${tc.args || ''}) → ${tc.result || '...'}`;
          }
        };
        traceBar.append(btn);
      }
      btn.textContent = `⚙ ${tc.name}${tc.done ? ' ✓' : '…'}`;
    }

    function onEvent(ev) {
      handleAgUiEvent(ev);
      if (ev.type === 'STEP_STARTED') upsertStep(ev.stepName, 'active');
      else if (ev.type === 'STEP_FINISHED') upsertStep(ev.stepName, 'done');
      else if (ev.type === 'TOOL_CALL_START') {
        const tc = { id: ev.toolCallId, name: ev.toolCallName, args: '', result: '', done: false };
        toolCalls.set(ev.toolCallId, tc);
        renderToolBadge(tc);
      } else if (ev.type === 'TOOL_CALL_ARGS') {
        const tc = toolCalls.get(ev.toolCallId);
        if (tc) tc.args += ev.delta || '';
      } else if (ev.type === 'TOOL_CALL_RESULT') {
        const tc = toolCalls.get(ev.toolCallId);
        if (tc) { tc.result = ev.content || ''; tc.done = true; renderToolBadge(tc); }
      } else if (ev.type === 'REASONING_MESSAGE_CONTENT') {
        reasonDetails.hidden = false;
        fullReasoning += ev.delta || '';
        reasonBody.textContent = fullReasoning;
      } else if (ev.type === 'TEXT_MESSAGE_CONTENT') {
        fullText += ev.delta || '';
        if (!paintTimer) {
          paintTimer = setTimeout(() => {
            paintTimer = 0;
            const cleaned = fullText.replace(/```(?:donote-meta|donote-patch|json)[\s\S]*$/i, '');
            if (typeof renderAiAnswerRich === 'function') renderAiAnswerRich(liveBody, cleaned, [], null);
            else liveBody.textContent = cleaned;
          }, 85);
        }
      }
    }

    function detachTraceHeader() {
      clearTimeout(paintTimer);
      traceBar.remove();
      toolDrawer.remove();
      return { traceBar, toolDrawer, fullText, fullReasoning };
    }

    return { wrap, hitlSlot, onEvent, detachTraceHeader, getText: () => fullText, getReasoning: () => fullReasoning };
  }

  function renderHitlInterruptCard(container, interrupt, { onResolve }) {
    const proposal = interrupt?.proposal || {};
    const card = document.createElement('section');
    card.className = 'agui-hitl-card';
    card.dataset.proposalKind = proposal.kind || 'record-draft';
    card.setAttribute('aria-label', tr('待审批工作台变更'));

    const head = document.createElement('div');
    head.className = 'agui-hitl-head';
    const badge = document.createElement('span');
    badge.className = 'agui-hitl-badge';
    badge.textContent = `⏸ ${tr('待审批')} · ${tr(KIND_LABELS[proposal.kind] || '工作台变更')}`;
    const summaryEl = document.createElement('span');
    summaryEl.className = 'agui-hitl-summary';
    summaryEl.textContent = proposal.summary || '';
    head.append(badge, summaryEl);

    const titleWrap = document.createElement('label');
    titleWrap.className = 'agui-hitl-field';
    const titleLabel = document.createElement('span');
    titleLabel.textContent = tr('提案标题（可直接修订）');
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'agui-hitl-title-input';
    titleInput.value = proposal.title || '';
    titleWrap.append(titleLabel, titleInput);

    const previewBox = document.createElement('div');
    previewBox.className = 'agui-hitl-preview';
    let bodyEditor = null;
    let rowChecks = null;

    if (proposal.kind === 'comparison-matrix' && Array.isArray(proposal.rows)) {
      const cols = proposal.columns || [];
      const table = document.createElement('table');
      table.className = 'agui-hitl-mini-table';
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const c of [tr('保留'), tr('来源'), ...cols.slice(0, 4)]) {
        const th = document.createElement('th');
        th.textContent = c;
        hr.append(th);
      }
      thead.append(hr);
      const tbody = document.createElement('tbody');
      rowChecks = [];
      for (const row of proposal.rows) {
        const trRow = document.createElement('tr');
        const tdCb = document.createElement('td');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        tdCb.append(cb);
        const tdSrc = document.createElement('td');
        tdSrc.textContent = row.sourceTitle || '资料';
        trRow.append(tdCb, tdSrc);
        for (const col of cols.slice(0, 4)) {
          const td = document.createElement('td');
          td.textContent = String(row.cells?.[col] ?? '—');
          trRow.append(td);
        }
        tbody.append(trRow);
        rowChecks.push({ cb, row });
      }
      table.append(thead, tbody);
      previewBox.append(table);
    } else if (proposal.kind === 'tension-map' && proposal.map) {
      const list = document.createElement('ul');
      list.className = 'agui-hitl-list';
      for (const [k, label] of [['consensus', '共识'], ['evolution', '演进'], ['tensions', '张力'], ['gaps', '空白']]) {
        for (const item of proposal.map[k] || []) {
          const li = document.createElement('li');
          li.textContent = `[${tr(label)}] ${item.claim}`;
          list.append(li);
        }
      }
      previewBox.append(list);
    } else if (proposal.kind === 'quiz' && Array.isArray(proposal.cards)) {
      const list = document.createElement('ul');
      list.className = 'agui-hitl-list';
      for (const [i, c] of proposal.cards.entries()) {
        const li = document.createElement('li');
        li.textContent = `Q${i + 1}: ${c.q} → ${c.a}`;
        list.append(li);
      }
      previewBox.append(list);
    } else {
      bodyEditor = document.createElement('textarea');
      bodyEditor.className = 'agui-hitl-body-editor';
      bodyEditor.rows = 5;
      bodyEditor.value = proposal.body || '';
      previewBox.append(bodyEditor);
    }

    const actions = document.createElement('div');
    actions.className = 'agui-hitl-actions';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'primary agui-approve-btn';
    approveBtn.textContent = tr('批准并同步至工坊');

    const rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.className = 'secondary agui-reject-btn';
    rejectBtn.textContent = tr('拒绝变更');

    let edited = false;
    const markEdited = () => {
      edited = true;
      approveBtn.textContent = tr('保存修订并批准');
    };
    titleInput.addEventListener('input', markEdited);
    bodyEditor?.addEventListener('input', markEdited);
    if (rowChecks) {
      for (const item of rowChecks) item.cb.addEventListener('change', markEdited);
    }

    const resolveWith = async decisionKind => {
      if (decisionKind === 'approve' && rowChecks) {
        const kept = rowChecks.filter(r => r.cb.checked);
        if (!kept.length) {
          summaryEl.textContent = tr('请至少保留一行，或点击拒绝变更');
          return;
        }
      }
      approveBtn.disabled = true;
      rejectBtn.disabled = true;
      const finalDecision = decisionKind === 'approve' && edited ? 'edit' : decisionKind;
      const editedProposal = finalDecision === 'edit' ? {
        ...proposal,
        title: titleInput.value.trim() || proposal.title,
        ...(bodyEditor ? { body: bodyEditor.value } : {}),
        ...(rowChecks ? { rows: rowChecks.filter(r => r.cb.checked).map(r => r.row) } : {})
      } : proposal;

      try {
        await onResolve({ decision: finalDecision, editedProposal, interrupt });
        card.replaceChildren();
        card.classList.add('is-resolved');
        const resolvedBar = document.createElement('div');
        resolvedBar.className = 'agui-hitl-resolved';
        const statusSpan = document.createElement('span');
        if (decisionKind === 'reject') {
          statusSpan.textContent = `✕ ${tr('已拒绝变更提案，工作台保持原状')}`;
          resolvedBar.append(statusSpan);
        } else {
          statusSpan.textContent = `✓ ${tr('已同步至研究工坊')}：《${editedProposal.title}》`;
          const jumpBtn = document.createElement('button');
          jumpBtn.type = 'button';
          jumpBtn.className = 'link-button agui-jump-tab-btn';
          jumpBtn.textContent = tr('查看面板 ↗');
          jumpBtn.onclick = () => {
            const tab = KIND_TARGET_TAB[proposal.kind] || 'drafts';
            window.DoNoteStudioTools?.activateTab?.(tab);
            window.DoNoteStudioLayout?.openTools?.();
          };
          const undoBtn = document.createElement('button');
          undoBtn.type = 'button';
          undoBtn.className = 'secondary agui-undo-btn';
          undoBtn.textContent = tr('撤销此变更');
          undoBtn.onclick = () => {
            if (undoLastCommit(proposal.id)) {
              statusSpan.textContent = `↺ ${tr('已回滚该次工作台变更')}`;
              undoBtn.remove();
              jumpBtn.remove();
            }
          };
          resolvedBar.append(statusSpan, jumpBtn, undoBtn);
          const tab = KIND_TARGET_TAB[proposal.kind];
          if (tab) window.DoNoteStudioTools?.activateTab?.(tab);
        }
        card.append(resolvedBar);
      } catch (err) {
        approveBtn.disabled = false;
        rejectBtn.disabled = false;
        summaryEl.textContent = err.message || '审批提交失败';
      }
    };

    approveBtn.onclick = () => void resolveWith('approve');
    rejectBtn.onclick = () => void resolveWith('reject');
    actions.append(approveBtn, rejectBtn);

    card.append(head, titleWrap, previewBox, actions);
    container.append(card);
    return card;
  }

  window.DoNoteStudioState = {
    getState: () => structuredClone(sharedState),
    resetState: () => { sharedState = initialState(); undoStack.length = 0; },
    applyJsonPatch,
    handleAgUiEvent,
    undoLastCommit,
    canUndo: () => undoStack.length > 0,
    registerSyncAdapter,
    createAgentRunView,
    renderHitlInterruptCard
  };
})();
