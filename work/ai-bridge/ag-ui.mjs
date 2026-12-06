/**
 * [INPUT]: 接收经鉴权的 HTTP 请求、工作台快照查询接口、任务入队接口及可选上游模型/AG-UI 端点配置。
 * [OUTPUT]: 暴露 createAgUiRuntime，实现 AG-UI 1.0 标准 SSE 事件流（/v1/ag-ui/info、/v1/ag-ui/runs、/v1/ag-ui/runs/:id/resume）。
 * [POS]: ai-bridge 的本地科研 Agent 运行时与前端实时协同协议层，衔接 MCP 数据能力、STATE_DELTA 增量补丁与 HITL 中断审批。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import crypto from 'node:crypto';

export const AG_UI_EVENTS = Object.freeze([
  'RUN_STARTED', 'STEP_STARTED', 'STEP_FINISHED', 'RUN_FINISHED', 'RUN_ERROR',
  'REASONING_START', 'REASONING_MESSAGE_CONTENT', 'REASONING_END',
  'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END',
  'TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END', 'TOOL_CALL_RESULT',
  'STATE_SNAPSHOT', 'STATE_DELTA'
]);

const WORKFLOWS = new Set(['auto', 'chat', 'matrix', 'tension-map', 'briefing', 'quiz', 'record-proposal']);
const SUSPENDED_TTL_MS = 15 * 60 * 1000;
const MAX_SUSPENDED = 128;

function validateEndpointUrl(raw, label, fail) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { throw fail(`${label} 地址格式无效。`); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw fail(`${label} 仅支持不含凭据的 HTTP/HTTPS 地址。`);
  }
  const host = url.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (url.protocol === 'http:' && !isLoopback) {
    throw fail(`${label} 远程地址必须使用 HTTPS，本机回环可使用 HTTP。`);
  }
  if (!isLoopback && /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
    throw fail(`${label} 不允许访问非回环私有网段地址。`);
  }
  return url.href.replace(/\/+$/, '');
}

function resolveChatCompletionsUrl(baseUrl, fail) {
  const clean = validateEndpointUrl(baseUrl, '模型服务', fail);
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/(?:v\d+|compatible-mode\/v\d+)$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function stripJsonFence(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/```(?:donote-patch|json)?\s*([\s\S]*?)```/i);
  const body = match ? match[1].trim() : text;
  const start = body.search(/[\[{]/);
  return start > 0 ? body.slice(start) : body;
}

function extractInlinePatch(answerText) {
  const match = String(answerText || '').match(/```donote-patch\s*([\s\S]*?)```/i);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1].trim());
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function openSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  return (type, payload = {}) => {
    if (res.writableEnded || res.destroyed) return false;
    const frame = { type, timestamp: Date.now(), ...payload };
    res.write(`data: ${JSON.stringify(frame)}\n\n`);
    return true;
  };
}

function actorKey(who, profileId) {
  return `${who.owner ? 'owner' : who.id}:${profileId || who.profileId || ''}`;
}

function extractUserPrompt(messages) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content.trim();
    if (Array.isArray(m.content)) {
      return m.content.filter(p => p?.type === 'text').map(p => p.text || '').join('\n').trim();
    }
  }
  return '';
}

function buildWorkflowPrompt(workflow, basePrompt, contextBlock, props = {}) {
  const sections = [
    '你是 DoNote 科研工作台内置的多步实证 Agent。请严格依据提供的课题上下文、文献记录与实证切片作答，杜绝编造出处。',
    contextBlock
  ];
  if (workflow === 'matrix') {
    const cols = Array.isArray(props.columns) && props.columns.length
      ? props.columns
      : ['核心方法', '关键假设', '实验条件', '核心定量指标', '主要局限'];
    sections.push(
      `请先给出简明对比洞察（标注 [E#]），并在回答末尾附带一个 \`\`\`donote-patch 代码块，JSON 结构严格为：`,
      `{"kind":"comparison-matrix","title":"跨文献实证对比矩阵","columns":${JSON.stringify(cols)},"rows":[{"sourceTitle":"文献名","evidenceIndex":1,"quote":"原文关键句","cells":{"${cols[0]}":"..."}}]}`
    );
  } else if (workflow === 'tension-map') {
    sections.push(
      '请先概述跨资料核心张力，并在末尾附带 ```donote-patch 代码块，JSON 结构为：',
      '{"kind":"tension-map","title":"文献张力与证据图谱","map":{"consensus":[{"claim":"...","refs":[1]}],"evolution":[],"tensions":[],"gaps":[]}}'
    );
  } else if (workflow === 'briefing') {
    sections.push(
      '请撰写带 [E#] 出处的结构化综述/简报正文，并在末尾附带 ```donote-patch 代码块：',
      '{"kind":"briefing","title":"阶段课题简报","outline":"章节提纲要点","body":"完整 Markdown 简报正文","tags":["组会简报","Agent协同"]}'
    );
  } else if (workflow === 'quiz') {
    sections.push(
      '请梳理核心考点，并在末尾附带 ```donote-patch 代码块：',
      '{"kind":"quiz","title":"溯源主动回忆闪卡","cards":[{"q":"问题","a":"解答","ref":1}]}'
    );
  } else if (workflow === 'record-proposal') {
    sections.push(
      '请在回答后附带 ```donote-patch 代码块以提议新建研究笔记草稿：',
      '{"kind":"record-draft","title":"研究笔记标题","recordType":"paper","body":"带 [E#] 引用的结构化正文","tags":["研究工坊"]}'
    );
  } else {
    sections.push(
      '若用户明确要求生成对比表、张力图谱、简报草稿、闪卡或沉淀研究笔记，可在末尾额外附带 ```donote-patch JSON 代码块（kind 取 comparison-matrix / tension-map / briefing / quiz / record-draft），系统将自动挂起并交由用户审批后写入工作台。',
      basePrompt || ''
    );
  }
  return sections.filter(Boolean).join('\n\n');
}

function buildProposalFromResult(workflow, rawAnswer, props = {}) {
  const inline = extractInlinePatch(rawAnswer);
  const rawObj = inline || (() => {
    if (!['matrix', 'tension-map', 'briefing', 'quiz', 'record-proposal'].includes(workflow)) return null;
    try { return JSON.parse(stripJsonFence(rawAnswer)); } catch { return null; }
  })();
  if (!rawObj) return null;

  const id = `prop_${crypto.randomUUID().slice(0, 12)}`;
  if (rawObj.kind === 'comparison-matrix' || (workflow === 'matrix' && Array.isArray(rawObj))) {
    const rows = Array.isArray(rawObj) ? rawObj : (Array.isArray(rawObj.rows) ? rawObj.rows : []);
    if (!rows.length) return null;
    const columns = Array.isArray(rawObj.columns) && rawObj.columns.length
      ? rawObj.columns
      : (props.columns || Object.keys(rows[0]?.cells || {}));
    return {
      id,
      kind: 'comparison-matrix',
      title: String(rawObj.title || '跨文献实证对比矩阵').slice(0, 160),
      summary: `提取 ${rows.length} 行 × ${columns.length} 列实证对比指标`,
      columns,
      rows: rows.slice(0, 24)
    };
  }
  if (rawObj.kind === 'tension-map' || (workflow === 'tension-map' && (rawObj.consensus || rawObj.tensions))) {
    const map = rawObj.map || rawObj;
    return {
      id,
      kind: 'tension-map',
      title: String(rawObj.title || '文献张力与证据图谱').slice(0, 160),
      summary: '包含共识基石、方法演进、观点张力与研究空白四维节点',
      map
    };
  }
  if (rawObj.kind === 'quiz' || (workflow === 'quiz' && Array.isArray(rawObj))) {
    const cards = Array.isArray(rawObj) ? rawObj : (Array.isArray(rawObj.cards) ? rawObj.cards : []);
    if (!cards.length) return null;
    return {
      id,
      kind: 'quiz',
      title: String(rawObj.title || '溯源主动回忆闪卡').slice(0, 160),
      summary: `生成 ${cards.length} 张带出处核验的主动回忆闪卡`,
      cards: cards.slice(0, 10)
    };
  }
  if (rawObj.kind === 'briefing' || rawObj.kind === 'record-draft' || workflow === 'briefing' || workflow === 'record-proposal') {
    const body = String(rawObj.body || rawAnswer || '').replace(/```donote-patch[\s\S]*?```/gi, '').trim();
    if (!body) return null;
    return {
      id,
      kind: rawObj.kind === 'briefing' || workflow === 'briefing' ? 'briefing' : 'record-draft',
      title: String(rawObj.title || props.title || 'AI 协同研究草稿').slice(0, 200),
      recordType: String(rawObj.recordType || 'paper'),
      outline: String(rawObj.outline || ''),
      body: body.slice(0, 120000),
      tags: Array.isArray(rawObj.tags) ? rawObj.tags.slice(0, 10) : ['研究工坊', 'AG-UI'],
      summary: `提议写入研究草稿《${String(rawObj.title || 'AI 协同研究草稿').slice(0, 48)}》`
    };
  }
  return null;
}

function commitDeltaForProposal(proposal) {
  const ops = [{ op: 'add', path: '/approvedProposals/-', value: { ...proposal, approvedAt: new Date().toISOString() } }];
  if (proposal.kind === 'comparison-matrix') {
    ops.push({ op: 'replace', path: '/comparisonMatrix', value: { title: proposal.title, columns: proposal.columns, rows: proposal.rows } });
  } else if (proposal.kind === 'tension-map') {
    ops.push({ op: 'replace', path: '/tensionMap', value: { title: proposal.title, map: proposal.map } });
  } else if (proposal.kind === 'quiz') {
    ops.push({ op: 'replace', path: '/flashcards', value: proposal.cards });
  } else if (proposal.kind === 'briefing') {
    if (proposal.outline) ops.push({ op: 'replace', path: '/briefingOutline', value: proposal.outline });
    ops.push({ op: 'add', path: '/draftQueue/-', value: proposal });
  } else {
    ops.push({ op: 'add', path: '/draftQueue/-', value: proposal });
  }
  return ops;
}

async function streamOpenAiCompatible({ endpoint, apiKey, model, tier, messages, signal, onReasoning, onContent }) {
  const body = { model, stream: true, messages };
  if (tier === 'deep') body.reasoning_effort = 'high';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    },
    body: JSON.stringify(body),
    signal
  });
  if (!res.ok) {
    throw Object.assign(new Error(`上游模型服务返回 HTTP ${res.status}`), { status: 502 });
  }
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/event-stream') || !res.body) {
    const json = await res.json();
    const msg = json?.choices?.[0]?.message || {};
    const r = msg.reasoning_content || msg.reasoning || '';
    const c = msg.content || '';
    if (r) onReasoning(r);
    if (c) onContent(c);
    return { fullText: c, fullReasoning: r };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', fullText = '', fullReasoning = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed?.choices?.[0]?.delta || parsed?.choices?.[0]?.message || {};
        const rPiece = delta.reasoning_content ?? delta.reasoning ?? '';
        const cPiece = delta.content ?? '';
        if (rPiece) { fullReasoning += rPiece; onReasoning(rPiece); }
        if (cPiece) { fullText += cPiece; onContent(cPiece); }
      } catch {}
    }
  }
  return { fullText, fullReasoning };
}

export function createAgUiRuntime({ version, fail, identifier, bounded, jsonBody, getState, enqueueTask, log }) {
  const suspendedRuns = new Map();

  function pruneSuspended() {
    const now = Date.now();
    for (const [id, entry] of suspendedRuns) {
      if (entry.expiresAt <= now) suspendedRuns.delete(id);
    }
    while (suspendedRuns.size > MAX_SUSPENDED) {
      suspendedRuns.delete(suspendedRuns.keys().next().value);
    }
  }

  function resolveProfile(who, requestedProfileId) {
    if (!who.owner && !who.scopes?.includes('records:read')) {
      throw fail('此助手需要 records:read 权限以运行 AG-UI 会话。', 403);
    }
    const state = getState();
    const pid = who.owner ? (requestedProfileId || Object.keys(state.profiles)[0] || '') : who.profileId;
    return { profileId: pid, profile: pid ? state.profiles[pid] || null : null };
  }

  function emitToolStep(emit, runMeta, name, args, resultObj) {
    const toolCallId = `tc_${crypto.randomUUID().slice(0, 10)}`;
    emit('TOOL_CALL_START', { ...runMeta, toolCallId, toolCallName: name });
    emit('TOOL_CALL_ARGS', { ...runMeta, toolCallId, delta: JSON.stringify(args) });
    emit('TOOL_CALL_END', { ...runMeta, toolCallId });
    emit('TOOL_CALL_RESULT', { ...runMeta, toolCallId, content: JSON.stringify(resultObj) });
  }

  async function proxyUpstreamAgUi(req, res, upstreamUrl, input, runMeta, failFn) {
    const validUrl = validateEndpointUrl(upstreamUrl, '外部 AG-UI 服务', failFn);
    const ac = new AbortController();
    req.on('close', () => ac.abort());
    const upstream = await fetch(validUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ ...input, ...runMeta }),
      signal: ac.signal
    });
    if (!upstream.ok || !upstream.body) {
      throw failFn(`外部 AG-UI 服务响应异常 (HTTP ${upstream.status})`, 502);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive'
    });
    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || res.writableEnded || res.destroyed) break;
      res.write(Buffer.from(value));
    }
    if (!res.writableEnded) res.end();
  }

  async function handleStartRun(req, res, who) {
    const input = await jsonBody(req, 4 * 1024 * 1024);
    const props = input?.forwardedProps && typeof input.forwardedProps === 'object' ? input.forwardedProps : {};
    const workflow = WORKFLOWS.has(props.workflow) ? props.workflow : 'auto';
    const threadId = bounded(input?.threadId, 100) && input.threadId ? input.threadId : `th_${crypto.randomUUID().slice(0, 12)}`;
    const runId = bounded(input?.runId, 100) && input.runId ? input.runId : `run_${crypto.randomUUID().slice(0, 12)}`;
    const { profileId, profile } = resolveProfile(who, input?.profileId || props.profileId);

    if (props.upstreamAgUiUrl) {
      await proxyUpstreamAgUi(req, res, props.upstreamAgUiUrl, input, { threadId, runId }, fail);
      return true;
    }

    const llm = props.llm && typeof props.llm === 'object' ? props.llm : null;
    const chatEndpoint = llm?.baseUrl ? resolveChatCompletionsUrl(llm.baseUrl, fail) : '';
    if (llm?.baseUrl && !bounded(llm.model, 160, true)) throw fail('缺少有效的模型名称 (llm.model)。');

    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const emit = openSse(res);
    const meta = { threadId, runId };

    try {
      emit('RUN_STARTED', meta);
      emit('STATE_SNAPSHOT', {
        ...meta,
        snapshot: {
          comparisonMatrix: null,
          tensionMap: null,
          briefingOutline: '',
          flashcards: [],
          stagingProposals: [],
          approvedProposals: [],
          draftQueue: [],
          ...(input?.state && typeof input.state === 'object' ? input.state : {})
        }
      });

      // Step 1: Grounding against workspace snapshot & client-supplied evidence chunks
      emit('STEP_STARTED', { ...meta, stepName: 'workspace_grounding' });
      const query = extractUserPrompt(input?.messages).slice(0, 200);
      const matchedRecords = [];
      let topicSummary = [];
      if (profile) {
        topicSummary = (profile.topics || []).slice(0, 12);
        const needle = query.toLowerCase();
        for (const r of profile.records || []) {
          if (matchedRecords.length >= 8) break;
          const hay = `${r.title || ''} ${r.author || ''} ${(r.tags || []).join(' ')}`.toLowerCase();
          if (!needle || hay.includes(needle.slice(0, 24))) {
            matchedRecords.push({ id: r.id, type: r.type, title: r.title, status: r.status, updatedAt: r.updatedAt });
          }
        }
      }
      const clientChunks = Array.isArray(props.evidenceChunks) ? props.evidenceChunks.slice(0, 16) : [];
      emitToolStep(emit, meta, 'inspect_research_workspace', { profileId, query: query.slice(0, 80) }, {
        hasSnapshot: Boolean(profile),
        topics: topicSummary,
        matchedRecordCount: matchedRecords.length,
        clientEvidenceCount: clientChunks.length
      });
      emit('STEP_FINISHED', { ...meta, stepName: 'workspace_grounding' });

      // Step 2: LLM Synthesis or direct structured proposal staging
      let fullAnswer = '';
      if (chatEndpoint) {
        emit('STEP_STARTED', { ...meta, stepName: 'evidence_synthesis' });
        const contextLines = [];
        if (topicSummary.length) contextLines.push(`当前研究主题：${topicSummary.join('、')}`);
        if (matchedRecords.length) {
          contextLines.push('工作台相关记录：\n' + matchedRecords.map(r => `- [${r.type}] 《${r.title}》 (${r.status || ''})`).join('\n'));
        }
        if (clientChunks.length) {
          contextLines.push('本机实证片段：\n' + clientChunks.map((c, i) => `[E${i + 1}] 《${c.title || '资料'}》(${c.locLabel || ''}):\n${String(c.text || '').slice(0, 900)}`).join('\n\n'));
        }
        const incomingMsgs = Array.isArray(input?.messages) ? input.messages : [];
        const baseSys = incomingMsgs[0]?.role === 'system' ? String(incomingMsgs[0].content || '') : '';
        const restMsgs = incomingMsgs[0]?.role === 'system' ? incomingMsgs.slice(1) : incomingMsgs;
        const sysContent = buildWorkflowPrompt(workflow, baseSys, contextLines.join('\n\n'), props);

        const msgId = `msg_${crypto.randomUUID().slice(0, 12)}`;
        let reasoningOpened = false;
        let textOpened = false;

        const { fullText } = await streamOpenAiCompatible({
          endpoint: chatEndpoint,
          apiKey: llm.apiKey || '',
          model: llm.model,
          tier: llm.tier || '',
          messages: [{ role: 'system', content: sysContent }, ...restMsgs],
          signal: ac.signal,
          onReasoning: delta => {
            if (!reasoningOpened) {
              reasoningOpened = true;
              emit('REASONING_START', { ...meta, messageId: msgId });
            }
            emit('REASONING_MESSAGE_CONTENT', { ...meta, messageId: msgId, delta });
          },
          onContent: delta => {
            if (reasoningOpened) {
              reasoningOpened = false;
              emit('REASONING_END', { ...meta, messageId: msgId });
            }
            if (!textOpened) {
              textOpened = true;
              emit('TEXT_MESSAGE_START', { ...meta, messageId: msgId, role: 'assistant' });
            }
            emit('TEXT_MESSAGE_CONTENT', { ...meta, messageId: msgId, delta });
          }
        });
        if (reasoningOpened) emit('REASONING_END', { ...meta, messageId: msgId });
        if (textOpened) emit('TEXT_MESSAGE_END', { ...meta, messageId: msgId });
        fullAnswer = fullText;
        emit('STEP_FINISHED', { ...meta, stepName: 'evidence_synthesis' });
      } else if (props.directProposal && typeof props.directProposal === 'object') {
        fullAnswer = '```donote-patch\n' + JSON.stringify(props.directProposal) + '\n```';
      } else {
        throw fail('请提供 llm 模型配置、directProposal 或 upstreamAgUiUrl。', 400);
      }

      // Step 3: Check for workspace state patch & Human-in-the-Loop interrupt
      const proposal = buildProposalFromResult(workflow, fullAnswer, props);
      if (proposal) {
        emit('STEP_STARTED', { ...meta, stepName: 'workspace_patch_staging' });
        emitToolStep(emit, meta, 'propose_workspace_patch', { kind: proposal.kind, title: proposal.title }, {
          proposalId: proposal.id,
          summary: proposal.summary,
          requiresApproval: props.requireApproval !== false
        });
        if (props.requireApproval !== false) {
          pruneSuspended();
          const interruptId = `int_${crypto.randomUUID().slice(0, 12)}`;
          emit('STATE_DELTA', {
            ...meta,
            delta: [{ op: 'add', path: '/stagingProposals/-', value: { ...proposal, interruptId, status: 'pending' } }]
          });
          emit('STEP_FINISHED', { ...meta, stepName: 'workspace_patch_staging' });
          suspendedRuns.set(runId, {
            runId,
            threadId,
            interruptId,
            actor: actorKey(who, profileId),
            profileId,
            proposal,
            expiresAt: Date.now() + SUSPENDED_TTL_MS
          });
          emit('RUN_FINISHED', {
            ...meta,
            outcome: 'interrupt',
            interrupt: {
              id: interruptId,
              reason: 'workspace_write_approval',
              proposal
            }
          });
          res.end();
          return true;
        }
        emit('STATE_DELTA', { ...meta, delta: commitDeltaForProposal(proposal) });
        emit('STEP_FINISHED', { ...meta, stepName: 'workspace_patch_staging' });
      }

      emit('RUN_FINISHED', { ...meta, outcome: 'success' });
      res.end();
      return true;
    } catch (err) {
      if (ac.signal.aborted) {
        emit('RUN_FINISHED', { ...meta, outcome: 'cancelled' });
      } else {
        emit('RUN_ERROR', { ...meta, message: err.message || 'AG-UI 运行异常', code: String(err.status || 500) });
      }
      if (!res.writableEnded) res.end();
      return true;
    }
  }

  async function handleResumeRun(req, res, who, runId) {
    pruneSuspended();
    const suspended = suspendedRuns.get(runId);
    if (!suspended) throw fail('待审批的 Agent 运行不存在或已过期。', 404);
    const input = await jsonBody(req, 512 * 1024);
    const expectedActor = actorKey(who, suspended.profileId || input?.profileId);
    if (suspended.actor !== expectedActor) throw fail('无权恢复其他会话的审批中断。', 403);
    if (input?.interruptId && input.interruptId !== suspended.interruptId) {
      throw fail('interruptId 不匹配。', 409);
    }
    const decision = String(input?.decision || '').toLowerCase();
    if (!['approve', 'edit', 'reject'].includes(decision)) {
      throw fail('decision 必须是 approve、edit 或 reject。', 400);
    }
    suspendedRuns.delete(runId);

    const emit = openSse(res);
    const meta = { threadId: suspended.threadId, runId };
    emit('RUN_STARTED', { ...meta, resumedFromInterrupt: suspended.interruptId });
    emit('STEP_STARTED', { ...meta, stepName: 'human_review_resolution' });

    const finalProposal = decision === 'edit' && input.editedProposal && typeof input.editedProposal === 'object'
      ? {
        ...suspended.proposal,
        title: bounded(input.editedProposal.title, 200, true) ? input.editedProposal.title.trim() : suspended.proposal.title,
        body: typeof input.editedProposal.body === 'string' ? input.editedProposal.body.slice(0, 120000) : suspended.proposal.body,
        outline: typeof input.editedProposal.outline === 'string' ? input.editedProposal.outline.slice(0, 20000) : suspended.proposal.outline,
        columns: Array.isArray(input.editedProposal.columns) ? input.editedProposal.columns : suspended.proposal.columns,
        rows: Array.isArray(input.editedProposal.rows) ? input.editedProposal.rows : suspended.proposal.rows
      }
      : suspended.proposal;

    let queuedTask = null;
    if (decision !== 'reject' && input?.enqueueRecordTask && !who.owner && who.scopes?.includes('records:create')) {
      const state = getState();
      const firstCat = state.profiles[who.profileId]?.categories?.[0]?.id || 'paper';
      queuedTask = await enqueueTask(who, {
        operation: 'create',
        requestId: `agui_${suspended.interruptId}`,
        record: {
          type: firstCat,
          title: finalProposal.title || 'AG-UI 审批笔记',
          body: finalProposal.body || finalProposal.summary || '',
          tags: finalProposal.tags || ['AG-UI']
        }
      });
    }

    const msgId = `msg_${crypto.randomUUID().slice(0, 12)}`;
    emit('TEXT_MESSAGE_START', { ...meta, messageId: msgId, role: 'assistant' });
    if (decision === 'reject') {
      emit('STATE_DELTA', { ...meta, delta: [{ op: 'replace', path: '/stagingProposals', value: [] }] });
      emit('TEXT_MESSAGE_CONTENT', { ...meta, messageId: msgId, delta: `已按你的决定拒绝变更提案「${finalProposal.title}」，未对工作台进行任何修改。` });
    } else {
      const ops = [
        { op: 'replace', path: '/stagingProposals', value: [] },
        ...commitDeltaForProposal(finalProposal)
      ];
      emit('STATE_DELTA', { ...meta, delta: ops });
      const modeLabel = decision === 'edit' ? '审订并批准' : '批准';
      emit('TEXT_MESSAGE_CONTENT', {
        ...meta,
        messageId: msgId,
        delta: `已${modeLabel}提案「${finalProposal.title}」，增量状态补丁已同步至研究工坊${queuedTask ? `（桥接队列任务 ${queuedTask.id}）` : ''}。`
      });
    }
    emit('TEXT_MESSAGE_END', { ...meta, messageId: msgId });
    emit('STEP_FINISHED', { ...meta, stepName: 'human_review_resolution' });

    const state = getState();
    log?.(state, who.id || 'owner', `agui-hitl-${decision}`, { runId, proposalKind: finalProposal.kind });
    emit('RUN_FINISHED', { ...meta, outcome: 'success', resolution: decision, queuedTaskId: queuedTask?.id || null });
    res.end();
    return true;
  }

  async function handle({ req, res, route, who, reply }) {
    if (route === '/v1/ag-ui/info' && req.method === 'GET') {
      if (!who.owner && !who.scopes?.includes('records:read')) throw fail('需要 records:read 权限。', 403);
      reply({
        protocol: 'ag-ui/1.0',
        service: 'donote-ai-bridge',
        version,
        events: AG_UI_EVENTS,
        workflows: [...WORKFLOWS],
        capabilities: {
          streaming: true,
          reasoning: true,
          stateDelta: 'rfc6902-json-patch',
          humanInTheLoop: true,
          upstreamProxy: true
        }
      });
      return true;
    }
    if (route === '/v1/ag-ui/runs' && req.method === 'POST') {
      return handleStartRun(req, res, who);
    }
    const resumeMatch = route.match(/^\/v1\/ag-ui\/runs\/([A-Za-z0-9_-]{1,100})\/resume$/);
    if (resumeMatch && req.method === 'POST') {
      if (!identifier(resumeMatch[1])) throw fail('runId 格式无效。');
      return handleResumeRun(req, res, who, resumeMatch[1]);
    }
    return false;
  }

  return { handle };
}
