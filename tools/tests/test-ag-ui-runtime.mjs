/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录，启动真实 ai-bridge AG-UI 网关、回环 Mock LLM 流服务与无头 Edge 浏览器。
 * [OUTPUT]: 端到端验证 AG-UI 1.0 SSE 事件流、权限与 SSRF 防线、HITL 中断审批（编辑批准/拒绝/跨助手隔离）、RFC 6902 状态补丁及工坊一键撤销回滚。
 * [POS]: Agentic Workspace 内核门禁测试，确保多步科研 Agent 与工作台增量状态同步准确且受人类审批约束。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { createBridge } from '../../work/ai-bridge/server.mjs';

const workspaceDir = resolve(process.argv[2] || 'work/analog-notes/public');
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8'
};

const require = createRequire(import.meta.url);
function loadPlaywright() {
  const candidates = [
    process.env.DONOTE_PLAYWRIGHT_MODULE,
    process.env.DONOTE_LINT_MODULES ? join(process.env.DONOTE_LINT_MODULES, 'playwright') : '',
    resolve('work/analog-notes/node_modules/playwright')
  ].filter(Boolean);
  for (const p of candidates) {
    try { return require(p); } catch {}
  }
  try { return require('playwright'); } catch {
    return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright');
  }
}
const { chromium } = loadPlaywright();

function parseSseFrames(rawText) {
  const events = [];
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const body = trimmed.slice(5).trim();
    if (!body || body === '[DONE]') continue;
    events.push(JSON.parse(body));
  }
  return events;
}

function createMockAgUiLlmServer() {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    let raw = '';
    for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw || '{}');
    const lastMsg = String(payload.messages?.at(-1)?.content || '');

    const wantMatrix = /对比矩阵|comparison-matrix|生成对比表/i.test(lastMsg);
    const patchBlock = wantMatrix
      ? '\n\n```donote-patch\n' + JSON.stringify({
        kind: 'comparison-matrix',
        title: '双尾与 StrongARM 比较器实证对比',
        columns: ['核心方法', '关键定量指标', '主要局限'],
        rows: [
          {
            sourceTitle: 'Double-Tail Dynamic Comparator',
            evidenceIndex: 1,
            quote: 'separating the pre-amplification tail current reduces kickback noise and achieves 76.4 dB SNDR',
            cells: { '核心方法': '分离预放与锁存尾电流', '关键定量指标': '76.4 dB SNDR / 0.42 mV', '主要局限': '两相时钟偏斜敏感' }
          }
        ]
      }) + '\n```'
      : '';

    const metaBlock = '\n\n```donote-meta\n' + JSON.stringify({
      citations: [{ id: 'E1', quote: 'separating the pre-amplification tail current reduces kickback noise and achieves 76.4 dB SNDR' }],
      followUps: ['如何抑制时钟偏斜？', '0.8V 下再生时间常数如何建模？', '预放大级跨导效率如何优化？']
    }) + '\n```';

    const answer = `基于本机文献证据，双尾比较器分离尾电流有效降低了回踢噪声并取得 76.4 dB SNDR [E1]。${metaBlock}${patchBlock}`;

    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '先核对 [E1] 回踢噪声与 SNDR 指标，再构造对比矩阵提案。' } }] })}\n\n`);
    const mid = Math.floor(answer.length / 2);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer.slice(0, mid) } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer.slice(mid) } }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  return new Promise(resolveServer => {
    server.listen(0, '127.0.0.1', () => resolveServer({ server, port: server.address().port }));
  });
}

const tempBridgeDir = await mkdtemp(join(tmpdir(), 'donote-agui-test-'));
const adminToken = 'an_owner_agui_gate_secret_token_9876543210';
const bridge = await createBridge({
  dataDir: tempBridgeDir,
  adminToken,
  host: '127.0.0.1',
  port: 0,
  allowedOrigins: [ORIGIN]
});
const bridgeAddr = await bridge.listen();
const bridgeBase = `http://127.0.0.1:${bridgeAddr.port}`;
const mockLlm = await createMockAgUiLlmServer();
const llmBase = `http://127.0.0.1:${mockLlm.port}/v1`;

let browser = null;
try {
  // ── Part 1: ai-bridge AG-UI 1.0 Server Protocol, Security & HITL Verification ──
  const healthRes = await fetch(`${bridgeBase}/health`);
  const health = await healthRes.json();
  assert.equal(health.agUi, '/v1/ag-ui/runs', 'Bridge /health must advertise AG-UI endpoint');

  // Publish workspace snapshot
  await fetch(`${bridgeBase}/api/admin/profiles`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'prof_agui',
      name: 'AG-UI 科研工作台',
      categories: [{ id: 'paper', name: '文献阅读', statuses: ['在读', '已读'] }],
      topics: ['SAR ADC', '动态比较器'],
      includeBody: true,
      records: [{
        id: 'rec_1', type: 'paper', title: 'Double-Tail Dynamic Comparator',
        author: 'Schinkel', status: '在读', tags: ['比较器'],
        updatedAt: new Date().toISOString(), body: '76.4 dB SNDR low kickback.'
      }]
    })
  });

  // Create two agents: one with records:read, one without records:read (only files:write)
  const readAgentRes = await fetch(`${bridgeBase}/api/admin/agents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId: 'prof_agui', name: 'ResearchAgent', scopes: ['records:read', 'records:create'] })
  });
  const readAgent = await readAgentRes.json();

  const noReadAgentRes = await fetch(`${bridgeBase}/api/admin/agents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId: 'prof_agui', name: 'UploadOnlyAgent', scopes: ['files:write'] })
  });
  const noReadAgent = await noReadAgentRes.json();

  // Verify scope isolation on /v1/ag-ui/info
  const deniedInfo = await fetch(`${bridgeBase}/v1/ag-ui/info`, {
    headers: { Authorization: `Bearer ${noReadAgent.token}` }
  });
  assert.equal(deniedInfo.status, 403, 'Agent without records:read must be rejected from AG-UI');

  const okInfoRes = await fetch(`${bridgeBase}/v1/ag-ui/info`, {
    headers: { Authorization: `Bearer ${readAgent.token}` }
  });
  assert.equal(okInfoRes.status, 200);
  const okInfo = await okInfoRes.json();
  assert.equal(okInfo.protocol, 'ag-ui/1.0');
  assert.ok(okInfo.events.includes('STATE_DELTA') && okInfo.events.includes('RUN_FINISHED'));

  // Verify SSRF block on private RFC1918 non-loopback endpoint
  const ssrfRes = await fetch(`${bridgeBase}/v1/ag-ui/runs`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${readAgent.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'test' }],
      forwardedProps: { llm: { baseUrl: 'https://192.168.1.88/v1', model: 'mock-gpt' } }
    })
  });
  assert.equal(ssrfRes.status, 400, 'Private network non-loopback LLM URL must be blocked');

  // Run streaming multi-step synthesis + HITL interrupt over SSE
  const runRes = await fetch(`${bridgeBase}/v1/ag-ui/runs`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${readAgent.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      threadId: 'th_gate_1',
      runId: 'run_gate_1',
      messages: [{ role: 'user', content: '请生成对比矩阵并同步工作台' }],
      forwardedProps: {
        workflow: 'matrix',
        requireApproval: true,
        llm: { baseUrl: llmBase, model: 'mock-research-v1', tier: 'deep' }
      }
    })
  });
  assert.equal(runRes.status, 200);
  const runEvents = parseSseFrames(await runRes.text());
  const eventTypes = runEvents.map(e => e.type);
  for (const expected of [
    'RUN_STARTED', 'STATE_SNAPSHOT', 'STEP_STARTED', 'TOOL_CALL_START', 'TOOL_CALL_RESULT',
    'REASONING_START', 'REASONING_MESSAGE_CONTENT', 'REASONING_END',
    'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END',
    'STATE_DELTA', 'RUN_FINISHED'
  ]) {
    assert.ok(eventTypes.includes(expected), `SSE stream missing expected AG-UI event: ${expected}`);
  }
  const finishEvt = runEvents.at(-1);
  assert.equal(finishEvt.outcome, 'interrupt', 'Matrix write proposal must pause with HITL interrupt');
  assert.ok(finishEvt.interrupt?.id && finishEvt.interrupt?.proposal?.kind === 'comparison-matrix');

  // Verify cross-actor hijack protection on /resume
  const hijackRes = await fetch(`${bridgeBase}/v1/ag-ui/runs/run_gate_1/resume`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ interruptId: finishEvt.interrupt.id, decision: 'approve', profileId: 'prof_agui' })
  });
  assert.equal(hijackRes.status, 403, 'Different actor must not hijack suspended HITL run');

  // Resume with 'edit' decision + enqueue record task
  const resumeRes = await fetch(`${bridgeBase}/v1/ag-ui/runs/run_gate_1/resume`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${readAgent.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      interruptId: finishEvt.interrupt.id,
      decision: 'edit',
      editedProposal: { title: '经人工审校的比较器对比表' },
      enqueueRecordTask: true
    })
  });
  assert.equal(resumeRes.status, 200);
  const resumeEvents = parseSseFrames(await resumeRes.text());
  const resumeFinish = resumeEvents.at(-1);
  assert.equal(resumeFinish.outcome, 'success');
  assert.equal(resumeFinish.resolution, 'edit');
  assert.ok(resumeFinish.queuedTaskId, 'Approved HITL with enqueueRecordTask should create durable bridge task');
  const commitDeltaEvt = resumeEvents.find(e => e.type === 'STATE_DELTA');
  assert.ok(commitDeltaEvt.delta.some(op => op.path === '/comparisonMatrix' && op.value?.title === '经人工审校的比较器对比表'));

  // ── Part 2: Browser E2E — Research Studio Multi-Step Trace, HITL Review Card & Undo Rollback ──
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--disable-features=LocalNetworkAccessChecks']
  });
  const context = await browser.newContext({ viewport: { width: 1380, height: 880 }, serviceWorkers: 'block' });
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try {
      const body = await readFile(target);
      await route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body });
    } catch {
      if (rel === 'index.html') {
        try {
          const fallback = await readFile(resolve(workspaceDir, 'notebook.html'));
          await route.fulfill({ status: 200, headers: { 'Content-Type': MIME['.html'] }, body: fallback });
          return;
        } catch {}
      }
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // Verify JSON Patch prototype-pollution guard & passive bus broadcast
  const unitCheck = await page.evaluate(async ({ llmBaseUrl }) => {
    let blockedProto = false;
    try {
      window.DoNoteStudioState.applyJsonPatch({}, [{ op: 'add', path: '/__proto__/polluted', value: true }]);
    } catch {
      blockedProto = true;
    }

    const passiveTypes = [];
    const unsub = window.DoNoteAgUi.subscribe(ev => {
      if (ev.passive) passiveTypes.push(ev.type);
    });

    const pid = appState.activeId;
    const pdfFileId = crypto.randomUUID();
    const pdfRecId = crypto.randomUUID();
    const now = new Date().toISOString();
    const pdfBlob = new Blob(['%PDF-1.4\n%agui'], { type: 'application/pdf' });
    await put({
      id: pdfRecId, type: 'resource', title: 'Double-Tail Dynamic Comparator (ISSCC)',
      author: 'Schinkel et al.', reference: 'ISSCC', url: '', body: '',
      date: today(), tags: ['比较器'], status: '在读', pinned: false,
      attachments: [{ id: pdfFileId, name: 'double-tail.pdf', mime: 'application/pdf', size: pdfBlob.size, addedAt: now }]
    }, [{ key: fileKey(pid, pdfFileId), blob: pdfBlob }]);

    await putWorkspaceForFile(pid, pdfFileId, pdfIndexPrefix(pid, pdfFileId) + '00000001', {
      start: 1, end: 1, totalPages: 1, failedPages: [], emptyPages: [],
      pages: [{
        n: 1,
        text: 'In a double-tail dynamic latch comparator, separating the pre-amplification tail current reduces kickback noise and achieves 76.4 dB SNDR at 250 MS/s in 28nm CMOS with 0.42 mV offset.'
      }]
    });

    // Configure local mock LLM for browser runtime
    localStorage.setItem('analog-ai-settings/' + pid, JSON.stringify({ base: llmBaseUrl, model: 'mock-research-v1' }));
    aiCredentials.set(pid, { base: llmBaseUrl, model: 'mock-research-v1', key: 'test-key', hasKey: true, hostProxy: false });

    // Trigger a passive stream call via requestAiChatStream
    await requestAiChatStream({
      config: aiCredentials.get(pid),
      scene: 'reader',
      profileId: pid,
      messages: [{ role: 'user', content: '简要总结本页' }]
    });
    unsub();

    return { blockedProto, passiveTypes };
  }, { llmBaseUrl: llmBase });

  assert.equal(unitCheck.blockedProto, true, 'JSON Patch must block __proto__ pollution');
  assert.ok(
    unitCheck.passiveTypes.includes('RUN_STARTED') && unitCheck.passiveTypes.includes('TEXT_MESSAGE_CONTENT') && unitCheck.passiveTypes.includes('RUN_FINISHED'),
    'requestAiChatStream must broadcast passive AG-UI lifecycle events'
  );

  // Regression guard: desktopAiHub with resolved ready() + empty providers[] must NOT microtask-freeze Studio open
  const freezeGuard = await page.evaluate(async () => {
    let readyCalls = 0;
    const prevHub = window.desktopAiHub;
    window.desktopAiHub = {
      getState: () => ({ providers: [], reader: {}, vision: {} }),
      ready: () => { readyCalls++; return Promise.resolve({ providers: [] }); },
      summaryLabel: () => '配置问答模型'
    };
    await window.DoNoteStudio.open();
    await new Promise(r => setTimeout(r, 60));
    window.desktopAiHub = prevHub;
    return { open: Boolean(document.querySelector('#researchStudioDialog')?.open), readyCalls };
  });
  assert.equal(freezeGuard.open, true, 'Research Studio must open cleanly when desktopAiHub has empty providers[]');
  assert.ok(freezeGuard.readyCalls <= 1, `installModelSelector must not loop on resolved ready(), got ${freezeGuard.readyCalls} calls`);
  await page.waitForSelector('#studioAgentModeBtn[aria-pressed="true"]');

  await page.fill('#studioPromptInput', '请分析比较器文献并生成对比矩阵同步到工坊');
  await page.click('#studioSendBtn');

  // Wait for multi-step trace header + HITL review card
  await page.waitForSelector('.studio-answer-card .agui-trace-bar .agui-step-chip[data-status="done"]');
  await page.waitForSelector('.studio-answer-card .agui-hitl-card');

  // Before approval, right-pane comparison table must still be empty (no silent write!)
  const rowsBeforeApprove = await page.locator('#studioTableResult table tbody tr').count();
  assert.equal(rowsBeforeApprove, 0, 'Workspace matrix must NOT be mutated before HITL user approval');

  // Edit title in HITL card and click Save Edits & Approve
  await page.fill('.agui-hitl-title-input', '审校后比较器实证矩阵');
  const btnLabelAfterEdit = await page.textContent('.agui-approve-btn');
  assert.ok(btnLabelAfterEdit.includes('修订') || btnLabelAfterEdit.includes('Save'), 'Approve button should reflect edited state');
  await page.click('.agui-approve-btn');

  // Wait for resolved banner & verify right-pane matrix was populated with citation verification pill
  await page.waitForSelector('.agui-hitl-card.is-resolved .agui-undo-btn');
  const rowsAfterApprove = await page.locator('#studioTableResult table tbody tr').count();
  assert.equal(rowsAfterApprove, 1, 'Approved HITL patch must populate Research Studio comparison matrix');
  const citeTrust = await page.getAttribute('#studioTableResult .studio-cite-pill', 'data-cite-trust');
  assert.equal(citeTrust, 'verified', 'Synced matrix row must carry deterministic verified citation badge');

  // Test 1-click Undo Rollback
  await page.click('.agui-undo-btn');
  const rowsAfterUndo = await page.locator('#studioTableResult table tbody tr').count();
  assert.equal(rowsAfterUndo, 0, 'Clicking Undo Change must cleanly rollback the workspace matrix state');

  assert.deepEqual(pageErrors, [], 'Browser E2E must have zero uncaught page errors');
  console.log('PASS: AG-UI 1.0 protocol, SSRF & scope guards, multi-step trace, HITL approval & Undo rollback verified.');
} finally {
  await browser?.close().catch(() => {});
  await bridge.close().catch(() => {});
  await new Promise(r => mockLlm.server.close(r));
  await rm(tempBridgeDir, { recursive: true, force: true }).catch(() => {});
}
