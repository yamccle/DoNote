/**
 * [INPUT]: 依赖 window.DoNoteAgUi、window.DoNoteStudioState、window.DoNoteStudioTools 与 window.renderStudioAnswerCard。
 * [OUTPUT]: 挂载 window.DoNoteStudioAgent，为课题研究工坊注入「Agent 协同」开关、多步 AG-UI 编排执行与 HITL 审批恢复闭环。
 * [POS]: 课题研究工坊的 Agentic Workspace 协同控制层，打通对话区流式轨迹与右侧产出工具栏的增量同步。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const PREF_KEY = 'donote-studio-agent-mode-v1';
  const BARE_SLASH = new Set(['/compare', '/tension', '/audit', '/outline', '/quiz']);
  let agentModeEnabled = readInitialMode();
  let customEndpoint = '';

  function readInitialMode() {
    try {
      const saved = localStorage.getItem(PREF_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  }

  function saveMode(val) {
    agentModeEnabled = Boolean(val);
    try { localStorage.setItem(PREF_KEY, agentModeEnabled ? '1' : '0'); } catch {}
  }

  function tr(text) {
    return window.DoNoteI18n?.translateText ? window.DoNoteI18n.translateText(text) : text;
  }

  window.DoNoteStudioState?.registerSyncAdapter({
    onRecommendSources: keys => {
      for (const k of keys) window.DoNoteStudio?.addCheckedSourceKey?.(k);
    },
    applyMatrix: proposal => window.DoNoteStudioTools?.applyAgentMatrix?.(proposal),
    applyTensionMap: proposal => window.DoNoteStudioTools?.applyAgentTensionMap?.(proposal),
    applyFlashcards: proposal => window.DoNoteStudioTools?.applyAgentFlashcards?.(proposal),
    applyOutline: text => window.DoNoteStudioTools?.applyAgentOutline?.(text),
    refreshDrafts: () => {
      window.DoNoteStudioTools?.syncDraftBadge?.();
      window.DoNoteStudioTools?.renderDraftsInbox?.();
    },
    restoreState: (snapshot, revertedKind) => {
      window.DoNoteStudioTools?.restoreToolState?.(snapshot, revertedKind);
    }
  });

  function installControls(dialog) {
    const leftBar = dialog?.querySelector('.studio-composer-left');
    if (!leftBar || leftBar.querySelector('#studioAgentModeBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'studioAgentModeBtn';
    btn.className = 'studio-agent-pill';
    btn.setAttribute('aria-pressed', String(agentModeEnabled));
    btn.title = tr('开启多步科研 Agent 协同（实时展示工具轨迹，并在修改工作台前发起人工审批）');

    const dot = document.createElement('span');
    dot.className = 'studio-agent-dot';
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = tr('Agent 协同');
    btn.append(dot, label);

    btn.onclick = () => {
      saveMode(!agentModeEnabled);
      btn.setAttribute('aria-pressed', String(agentModeEnabled));
      const statusEl = dialog.querySelector('#studioChatStatus');
      if (statusEl) {
        statusEl.textContent = agentModeEnabled
          ? tr('已开启 Agent 多步协同与工作台变更审批 (AG-UI)')
          : tr('已切换为标准单轮实证问答');
      }
    };
    leftBar.prepend(btn);
    const clearBtn = dialog.querySelector('#studioClearChat');
    if (clearBtn && !clearBtn.dataset.aguiClearBound) {
      clearBtn.dataset.aguiClearBound = '1';
      clearBtn.addEventListener('click', () => {
        window.DoNoteStudioState?.resetState?.();
        window.DoNoteAgUi?.clearSuspended?.();
      });
    }
  }

  function shouldHandle(question) {
    const q = String(question || '').trim();
    if (!q || BARE_SLASH.has(q.toLowerCase())) return false;
    if (/^\/agent\b/i.test(q)) return true;
    return agentModeEnabled;
  }

  function resolveSseConnection(config) {
    if (customEndpoint) {
      return { endpoint: customEndpoint, token: '' };
    }
    if (typeof bridgeConnection !== 'undefined' && bridgeConnection?.base && bridgeConnection?.token && config && !config.hostProxy) {
      return { endpoint: bridgeConnection.base, token: bridgeConnection.token };
    }
    return null;
  }

  async function executeAgentQuestion(ctx) {
    const {
      dialog, question, attachedImages, imageCtrl, checkedKeys, excludedChunkIds,
      allSources, chatHistory, setController, clearController, refreshSources, renderSourceList, updatePreview
    } = ctx;

    const profileId = typeof appState !== 'undefined' ? appState?.activeId : '';
    const targetScene = attachedImages.length > 0 ? 'vision' : 'reader';
    const statusEl = dialog.querySelector('#studioChatStatus');
    let config;
    try {
      config = await getAiModelConfig(profileId, targetScene);
      if (!config?.model && targetScene === 'vision') config = await getAiModelConfig(profileId, 'reader');
    } catch (err) {
      statusEl.textContent = err.message;
      return;
    }
    if (!config?.model && !customEndpoint) {
      statusEl.textContent = attachedImages.length ? '请先配置支持多模态视觉的大模型。' : '请先配置问答大模型。';
      openAiModelSettings(targetScene);
      return;
    }

    const sendBtn = dialog.querySelector('#studioSendBtn');
    const stopBtn = dialog.querySelector('#studioStopBtn');
    const ac = new AbortController();
    setController(ac);
    sendBtn.disabled = true;
    stopBtn.hidden = false;
    dialog.querySelector('#studioChatEmpty').hidden = true;

    const messagesHost = dialog.querySelector('#studioMessages');
    const runView = window.DoNoteStudioState.createAgentRunView(messagesHost, question);

    try {
      const selection = window.DoNoteStudioComposer?.getModelSelection?.(targetScene) || null;
      const effectiveModel = selection?.modelId || config?.model || 'AG-UI Agent';
      const colsRaw = dialog.querySelector('#studioTableCols')?.value || '';
      const columns = colsRaw ? colsRaw.split(/[,，、]/).map(s => s.trim()).filter(Boolean).slice(0, 8) : null;
      const sseConn = resolveSseConnection(config);

      let result;
      if (sseConn && attachedImages.length === 0) {
        const workflow = window.DoNoteAgUi.detectWorkflow(question, 'auto');
        const cleanQ = question.replace(/^\/(?:compare|tension|quiz|outline|draft|agent)\s*/i, '').trim() || question;
        const preRetrieval = window.DoNoteEvidence?.searchEvidence
          ? await window.DoNoteEvidence.searchEvidence({
            query: cleanQ,
            sourceKeys: checkedKeys.size ? [...checkedKeys] : null,
            limit: 12,
            profileId,
            autoIndex: true,
            onProgress: msg => { if (statusEl && msg) statusEl.textContent = msg; },
            signal: ac.signal
          })
          : { chunks: [], sourceCount: checkedKeys.size };
        const activeChunks = preRetrieval.chunks.filter(c => !excludedChunkIds.has(c.id));
        if (!checkedKeys.size && activeChunks.length) {
          for (const k of [...new Set(activeChunks.map(c => c.sourceKey))].slice(0, 4)) checkedKeys.add(k);
          renderSourceList();
        }
        updatePreview?.(preRetrieval.chunks);

        const sseRes = await window.DoNoteAgUi.runSseAgent({
          endpoint: sseConn.endpoint,
          token: sseConn.token,
          signal: ac.signal,
          onEvent: ev => runView.onEvent(ev),
          payload: {
            profileId,
            messages: [...chatHistory.slice(-6), { role: 'user', content: cleanQ }],
            state: window.DoNoteStudioState.getState(),
            forwardedProps: {
              workflow,
              columns,
              requireApproval: true,
              evidenceChunks: activeChunks.map(c => ({ title: c.title, locLabel: c.locLabel, text: c.text })),
              llm: config?.base ? {
                baseUrl: config.base,
                apiKey: config.key || '',
                model: effectiveModel,
                tier: selection?.tier || ''
              } : undefined
            }
          }
        });
        const rawText = window.DoNoteAgUi.cleanDisplayAnswer(runView.getText());
        result = {
          transport: 'sse',
          runsUrl: sseRes.runsUrl,
          token: sseRes.token,
          runId: sseRes.outcome?.runId || '',
          rawAnswer: rawText || '已完成工作台变更提案规划，请在下方审阅后确认。',
          reasoning: runView.getReasoning(),
          activeChunks,
          retrieval: preRetrieval,
          outcome: sseRes.outcome
        };
      } else {
        result = await window.DoNoteAgUi.runLocalWorkspaceAgent({
          question,
          checkedKeys: [...checkedKeys],
          excludedChunkIds,
          allSourcesCount: allSources.length,
          attachedImages,
          chatHistory,
          profileId,
          config,
          scene: targetScene,
          selection,
          columns,
          requireApproval: true,
          signal: ac.signal,
          onProgress: msg => { if (statusEl && msg) statusEl.textContent = msg; },
          onEvent: ev => runView.onEvent(ev)
        });
        updatePreview?.(result.retrieval?.chunks || []);
      }

      const { traceBar, toolDrawer, fullReasoning } = runView.detachTraceHeader();
      runView.wrap.remove();

      const consumedImages = imageCtrl ? imageCtrl.consumeImages() : attachedImages;
      const historyUserText = consumedImages.length
        ? `${question}\n[本轮附带 ${consumedImages.length} 张图：${consumedImages.map(i => i.name).join('、')}]`
        : question;
      chatHistory.push({ role: 'user', content: historyUserText }, { role: 'assistant', content: result.rawAnswer });
      window.DoNoteStudioDigest?.saveSession?.(profileId, { chatHistory, checkedKeys });

      window.renderStudioAnswerCard({
        dialog,
        question,
        images: consumedImages,
        rawAnswer: result.rawAnswer,
        reasoning: fullReasoning || result.reasoning || '',
        evidenceList: result.activeChunks || [],
        retrievalMeta: result.retrieval || { chunks: [], sourceCount: checkedKeys.size },
        modelName: effectiveModel,
        onFollowUp: fq => {
          dialog.querySelector('#studioPromptInput').value = fq;
          void window.DoNoteStudio.ask(fq);
        },
        onNoteCreated: () => refreshSources(),
        onAddSourceKey: async newKey => {
          checkedKeys.add(newKey);
          await refreshSources();
        }
      });

      const allCards = messagesHost.querySelectorAll('.studio-exchange .studio-answer-card');
      const finalCard = allCards[allCards.length - 1];
      if (finalCard && traceBar.childNodes.length > 0) {
        finalCard.prepend(traceBar, toolDrawer);
      }

      if (result.outcome?.outcome === 'interrupt' && result.outcome.interrupt && finalCard) {
        const enrichedInterrupt = {
          ...result.outcome.interrupt,
          proposal: {
            ...result.outcome.interrupt.proposal,
            evidenceChunks: result.outcome.interrupt.proposal?.evidenceChunks || result.activeChunks || []
          }
        };
        window.DoNoteStudioState.renderHitlInterruptCard(finalCard, enrichedInterrupt, {
          onResolve: async ({ decision, editedProposal }) => {
            await window.DoNoteAgUi.resumeRun({
              transport: result.transport,
              runsUrl: result.runsUrl,
              token: result.token,
              runId: result.runId,
              interruptId: enrichedInterrupt.id,
              decision,
              editedProposal,
              profileId,
              onEvent: ev => window.DoNoteStudioState.handleAgUiEvent(ev)
            });
          }
        });
        statusEl.textContent = tr('Agent 已生成工坊变更提案 · 请在卡片中审阅并选择「批准」或「拒绝」');
      } else {
        statusEl.textContent = '已完成实证回答 · 点击 [E#] 定位并高亮原文（Shift+点击在左栏同屏对照）';
      }

      dialog.querySelector('#studioPromptInput').value = '';
      await renderSourceList();
    } catch (err) {
      runView.wrap?.remove();
      if (!messagesHost.querySelector('.studio-exchange')) {
        const emptyEl = dialog.querySelector('#studioChatEmpty');
        if (emptyEl) emptyEl.hidden = false;
      }
      statusEl.textContent = err?.name === 'AbortError' ? '已停止本次生成。' : `提问未完成：${err.message}`;
    } finally {
      clearController();
      sendBtn.disabled = false;
      stopBtn.hidden = true;
    }
  }

  window.DoNoteStudioAgent = {
    installControls,
    shouldHandle,
    executeAgentQuestion,
    isEnabled: () => agentModeEnabled,
    setEnabled: val => saveMode(val),
    setCustomEndpoint: url => { customEndpoint = String(url || '').trim(); }
  };
})();
