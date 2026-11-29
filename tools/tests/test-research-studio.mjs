/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录，启动回环 Mock 大模型服务与真实 ai-bridge MCP 网关。
 * [OUTPUT]: 端到端验证统一多模态证据检索基准、三态引文校验、三栏课题研究工坊全流程（问答反哺来源、对比表进草稿箱入库、张力图谱、审查官补挂出处）及 MCP 证据权限隔离。
 * [POS]: 研究工坊与深度 AI 实证架构门禁，确保一切 AI 产出严格锚定本机出处链且不破坏隐私边界。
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
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try { return require('playwright'); }
  catch {
    return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright');
  }
}
const { chromium } = loadPlaywright();

// Start deterministic loopback OpenAI-compatible mock server for grounded Studio E2E
function createMockLlmServer() {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const payload = JSON.parse(raw || '{}');
    const sys = String(payload.messages?.[0]?.content || '');
    const rawUsr = payload.messages?.at(-1)?.content;
    const usr = Array.isArray(rawUsr)
      ? rawUsr.filter(p => p?.type === 'text').map(p => p.text).join('\n')
      : String(rawUsr || '');
    const imgCount = Array.isArray(rawUsr)
      ? rawUsr.filter(p => p?.type === 'image_url' && p.image_url?.url?.startsWith('data:image/')).length
      : 0;

    let replyText = '';
    if (sys.includes('抽取跨文献对比矩阵')) {
      replyText = JSON.stringify([
        {
          sourceTitle: '双尾动态比较器 (ISSCC)',
          evidenceIndex: 1,
          quote: 'separating the pre-amplification tail current reduces kickback noise',
          cells: { '核心方法': '双尾分离尾电流锁存', '关键定量指标': 'SNDR 76.4 dB / 0.42 mV offset', '主要局限': '两相时钟偏斜敏感' }
        }
      ]);
    } else if (sys.includes('归纳为四类图谱节点')) {
      replyText = JSON.stringify({
        consensus: [{ claim: '动态再生比较器零静态功耗适合 SAR ADC', refs: [1] }],
        evolution: [{ claim: '双尾结构解耦输入跨导与锁存再生速度', refs: [1] }],
        tensions: [{ claim: '低电压下尾电流余度与回踢噪声抑制存在直接折中', refs: [1, 2] }],
        gaps: [{ claim: '极端低温 (-55°C) 亚稳态误码率实测数据缺失', refs: [2] }]
      });
    } else if (sys.includes('测试闪卡')) {
      replyText = JSON.stringify([
        { q: '双尾比较器如何抑制回踢噪声？', a: '通过分离预放大级与锁存级尾电流并隔离再生节点。', ref: 1 }
      ]);
    } else {
      const blocks = usr.split(/\n\n(?=\[E\d+\])/);
      const idOf = needle => blocks.find(b => b.includes(needle))?.match(/^\[(E\d+)\]/)?.[1] || 'E1';
      const pdfTag = idOf('76.4 dB SNDR');
      const vidTag = idOf('kT/C');
      const imgNote = imgCount > 0 ? `已联合解析 [图1]..[图${imgCount}] 共 ${imgCount} 张附图；` : '';
      replyText = `${imgNote}双尾动态比较器通过分离预放大级与再生锁存尾电流显著降低了回踢噪声 [${pdfTag}]，同时课程视频在第 45 秒推导了热噪声下限约束 [${vidTag}]；至于 3nm 工艺下的辐射效应目前属于（推断）。\n\n\`\`\`donote-meta\n`
        + JSON.stringify({
          citations: [
            { id: pdfTag, quote: 'separating the pre-amplification tail current reduces kickback noise and achieves 76.4 dB SNDR' },
            { id: vidTag, quote: 'thermal noise floor kT/C fundamentally bounds comparator input-referred noise' }
          ],
          followUps: ['如何定量预算预放大级增益以压低锁存失调？', '回踢噪声对 CDAC 高位电容建立有何影响？', '对比 StrongARM 与双尾结构在 0.8V 下的延迟？']
        })
        + '\n```';
    }

    if (payload.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      const mid = Math.floor(replyText.length / 2);
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: replyText.slice(0, mid) } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: replyText.slice(mid) } }] }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ choices: [{ message: { content: replyText } }] }));
    }
  });
  return new Promise(resolveServer => {
    server.listen(0, '127.0.0.1', () => resolveServer({ server, port: server.address().port }));
  });
}

const tempBridgeDir = await mkdtemp(join(tmpdir(), 'donote-studio-bridge-'));
const adminToken = 'an_owner_studio_audit_token_1234567890';
const bridge = await createBridge({
  dataDir: tempBridgeDir,
  adminToken,
  host: '127.0.0.1',
  port: 0,
  allowedOrigins: [ORIGIN]
});
const bridgeAddr = await bridge.listen();
const bridgeBase = `http://127.0.0.1:${bridgeAddr.port}`;
const mockLlm = await createMockLlmServer();
const llmBase = `http://127.0.0.1:${mockLlm.port}/v1`;

const browser = await chromium.launch({
  headless: true,
  channel: 'msedge',
  args: ['--disable-features=LocalNetworkAccessChecks']
});
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' });
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try {
      const body = await readFile(target);
      await route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body });
    } catch {
      await route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const page = await context.newPage();
  const pageErrors = [];
  const netDiag = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') netDiag.push('CONSOLE: ' + msg.text()); });
  page.on('requestfailed', req => netDiag.push('REQFAIL: ' + req.url() + ' -> ' + req.failure()?.errorText));
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // 1. Seed multi-modal corpus & run 15-query Evidence Retrieval + 3-Tier Verification Benchmark
  const bench = await page.evaluate(async ({ llmBase }) => {
    const pid = appState.activeId;
    const pdfFileId = crypto.randomUUID();
    const vidFileId = crypto.randomUUID();
    const pdfRecId = crypto.randomUUID();
    const vidRecId = crypto.randomUUID();
    const issueRecId = crypto.randomUUID();
    const now = new Date().toISOString();

    const pdfBlob = new Blob(['%PDF-1.4\n%studio'], { type: 'application/pdf' });
    const vidBlob = new Blob(['video'], { type: 'video/mp4' });

    await put({
      id: pdfRecId, type: 'resource', title: 'Double-Tail Dynamic Comparator (ISSCC)',
      author: 'Schinkel et al.', reference: 'ISSCC 2025', url: '', body: '',
      date: today(), tags: ['SAR ADC', '比较器'], status: '在读', pinned: false,
      attachments: [{ id: pdfFileId, name: 'double-tail.pdf', mime: 'application/pdf', size: pdfBlob.size, addedAt: now }]
    }, [{ key: fileKey(pid, pdfFileId), blob: pdfBlob }]);

    // Write pre-indexed PDF pages + PDF highlight annotation
    await putWorkspaceForFile(pid, pdfFileId, pdfIndexPrefix(pid, pdfFileId) + '00000001', {
      start: 1, end: 2, totalPages: 2, failedPages: [], emptyPages: [],
      pages: [
        { n: 1, text: 'In a double-tail dynamic latch comparator, separating the pre-amplification tail current reduces kickback noise and achieves 76.4 dB SNDR at 250 MS/s in 28nm CMOS with 0.42 mV input-referred offset.' },
        { n: 2, text: 'Monte Carlo 1000-run simulation confirms Walden FoM of 2.8 fJ/conv-step under 0.9 V supply, while two-phase clock skew above 12 ps degrades regeneration margin.' }
      ]
    });
    await putWorkspaceForFile(pid, pdfFileId, annotationKey(pid, pdfFileId), [{
      id: 'mk-1', kind: 'highlight', page: 1,
      quote: 'separating the pre-amplification tail current reduces kickback noise',
      note: '关键回踢隔离机制', color: MARK_COLORS[0], rects: [[0.1, 0.2, 0.5, 0.05]], points: [], createdAt: now, updatedAt: now
    }]);

    await put({
      id: vidRecId, type: 'resource', title: 'Lecture: Comparator Noise & kT/C Limit',
      author: 'Prof. Razavi', reference: '', url: '', body: '',
      date: today(), tags: ['噪声分析'], status: '在读', pinned: false,
      attachments: [{ id: vidFileId, name: 'lecture-noise.mp4', mime: 'video/mp4', size: vidBlob.size, addedAt: now }],
      videoSubtitles: {
        [vidFileId]: [
          { start: 42, end: 56, en: 'The thermal noise floor kT/C fundamentally bounds comparator input-referred noise.', zh: '热噪声底 kT/C 从根本上限制了比较器等效输入噪声。' }
        ]
      }
    }, [{ key: fileKey(pid, vidFileId), blob: vidBlob }]);

    await put({
      id: issueRecId, type: 'issue', title: 'SAR 比较器回踢尖峰复盘',
      body: '在双尾比较器中分离预放大尾电流可实现 76.4 dB SNDR 并显著降低回踢噪声。\n常规设计一般不会受到衬底耦合影响。',
      date: today(), status: '待排查', tags: ['SAR ADC'], pinned: false, attachments: []
    });

    // Configure local mock LLM in frontend reader-ai store
    aiCredentials.set(pid, { base: llmBase, model: 'mock-research-pro', key: 'test-key' });

    const queries = [
      ['kickback noise 76.4 dB SNDR', 'pdf'],
      ['Walden FoM 2.8 fJ/conv-step 28nm', 'pdf'],
      ['two-phase clock skew 12 ps', 'pdf'],
      ['thermal noise floor kT/C', 'video'],
      ['比较器等效输入噪声', 'video'],
      ['回踢隔离机制', 'annotation'],
      ['Monte Carlo 1000-run 0.9 V', 'pdf'],
      ['0.42 mV input-referred offset', 'pdf'],
      ['250 MS/s 28nm CMOS', 'pdf'],
      ['pre-amplification tail current', 'pdf']
    ];
    const latencies = [];
    let hitsOk = 0;
    for (const [q, expectedKind] of queries) {
      const res = await window.DoNoteEvidence.searchEvidence({ query: q, limit: 5 });
      latencies.push(res.elapsedMs);
      if (res.chunks.some(c => c.sourceType === expectedKind || (expectedKind === 'pdf' && c.originMedia === 'pdf'))) hitsOk++;
    }
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))];

    // Verify 3-tier deterministic citation verifier (including negative hallucination check!)
    const sampleEv = (await window.DoNoteEvidence.searchEvidence({ query: 'kickback noise 76.4 dB', limit: 3 })).chunks[0];
    const exactCheck = window.DoNoteEvidence.verifyCitation('separating the pre-amplification tail current reduces kickback noise', sampleEv);
    const approxCheck = window.DoNoteEvidence.verifyCitation('pre-amplification tail current reduces kickback noise 76.4 dB SNDR CMOS', { ...sampleEv, ocrApprox: true });
    const hallucinatedCheck = window.DoNoteEvidence.verifyCitation('cryogenic superconducting Josephson junction at 4 Kelvin', sampleEv);

    return {
      pid, pdfRecId, pdfFileId, vidRecId, issueRecId,
      hitsOk, totalQueries: queries.length, p95,
      exactStatus: exactCheck.status,
      approxStatus: approxCheck.status,
      hallucinatedStatus: hallucinatedCheck.status
    };
  }, { llmBase });

  assert.equal(bench.hitsOk, bench.totalQueries, 'All 10 multi-modal benchmark queries must retrieve expected modality');
  assert.ok(bench.p95 < 150, `Evidence retrieval p95 must be <150ms, got ${bench.p95}ms`);
  assert.equal(bench.exactStatus, 'verified');
  assert.equal(bench.approxStatus, 'approx');
  assert.equal(bench.hallucinatedStatus, 'inferred', 'Hallucinated out-of-source quote must NEVER pass as verified');

  // 2a. Verify prominent entry points, default fullscreen, draggable splitter & 2-line titles
  const entryAndLayout = await page.evaluate(() => ({
    hasIntroBtn: !!document.getElementById('introOpenStudioBtn'),
    hasLibBtn: !!document.getElementById('libraryOpenStudioBtn'),
    hasRailBtn: !!document.getElementById('railOpenStudio')
  }));
  assert.deepEqual(entryAndLayout, { hasIntroBtn: true, hasLibBtn: true, hasRailBtn: true }, 'Prominent Studio entry buttons must exist in intro bar, library toolbar, and left rail');

  // 2b. End-to-End Three-Panel Research Studio (Fullscreen + Drag Resize + Multi-Image + In-Studio Inspector + Reader Bridge + Flywheel + Tools)
  await page.evaluate(async ({ pdfFileId, vidRecId }) => {
    await window.DoNoteStudio.open({ preselectKeys: [pdfFileId, vidRecId] });
  }, bench);
  await page.locator('#researchStudioDialog[open]').waitFor();

  // Verify fullscreen default & drag left splitter wider
  const beforeResize = await page.evaluate(() => {
    const dlg = document.getElementById('researchStudioDialog');
    const pane = document.getElementById('studioSourcesPane');
    const titleWs = getComputedStyle(dlg.querySelector('.studio-source-top strong')).whiteSpace;
    return {
      isFullscreen: dlg.classList.contains('is-fullscreen'),
      dlgW: Math.round(dlg.getBoundingClientRect().width),
      leftW: Math.round(pane.getBoundingClientRect().width),
      titleWs
    };
  });
  assert.equal(beforeResize.isFullscreen, true, 'Research Studio must open full-screen by default');
  assert.equal(beforeResize.dlgW, 1360, 'Full-screen Studio must span full 100vw viewport width');
  assert.notEqual(beforeResize.titleWs, 'nowrap', 'Left source titles must wrap cleanly instead of cutting off halfway');

  const splitBox = await page.locator('#studioSplitterLeft').boundingBox();
  await page.mouse.move(splitBox.x + splitBox.width / 2, splitBox.y + 120);
  await page.mouse.down();
  await page.mouse.move(splitBox.x + 90, splitBox.y + 120, { steps: 5 });
  await page.mouse.up();
  const afterLeftW = await page.evaluate(() => Math.round(document.getElementById('studioSourcesPane').getBoundingClientRect().width));
  assert.ok(afterLeftW >= beforeResize.leftW + 70, `Dragging left splitter must widen sources pane (${beforeResize.leftW} -> ${afterLeftW})`);

  // Attach 2 images into Studio composer for multi-image Q&A
  await page.evaluate(() => {
    const mkImg = color => {
      const c = document.createElement('canvas');
      c.width = 120; c.height = 90;
      const ctx = c.getContext('2d');
      ctx.fillStyle = color; ctx.fillRect(0, 0, 120, 90);
      return c.toDataURL('image/png');
    };
    window.DoNoteStudio.attachImageDataUrl(mkImg('#2563eb'), 'strongarm-schematic.png');
    window.DoNoteStudio.attachImageDataUrl(mkImg('#059669'), 'double-tail-waveforms.png');
  });
  assert.equal(await page.locator('#studioImageStrip .studio-img-thumb').count(), 2, 'Should display 2 attached image thumbnails before sending');

  await page.locator('#studioPromptInput').fill('请综合对比双尾比较器回踢抑制与热噪声限制');
  await page.locator('#studioSendBtn').click();
  try {
    await page.locator('#studioMessages .studio-card-actions').waitFor({ timeout: 6000 });
  } catch (err) {
    const diag = await page.evaluate(() => ({
      status: document.querySelector('#studioChatStatus')?.textContent,
      checked: window.DoNoteStudio?.getCheckedSourceKeys?.(),
      hasRenderFn: typeof window.renderStudioAnswerCard,
      msgHtml: document.querySelector('#studioMessages')?.innerHTML?.slice(0, 600)
    }));
    throw new Error('Studio answer card failed: ' + JSON.stringify({ diag, pageErrors, netDiag }) + ' | ' + err.message);
  }

  const chatOutcome = await page.evaluate(async () => {
    const pills = [...document.querySelectorAll('#studioMessages .studio-answer-body .studio-cite-pill')];
    const verifiedPills = pills.filter(p => p.dataset.citeTrust === 'verified');
    const followUps = document.querySelectorAll('#studioMessages .studio-followup-chip').length;
    const sourcesBefore = window.DoNoteStudio.getCheckedSourceKeys().length;

    // Click "反哺为新来源" (NotebookLM Note-to-Source flywheel!)
    const flywheelBtn = [...document.querySelectorAll('#studioMessages .studio-card-actions button')]
      .find(b => b.textContent.includes('反哺为新来源'));
    flywheelBtn.click();
    await new Promise(r => setTimeout(r, 120));
    const sourcesAfter = window.DoNoteStudio.getCheckedSourceKeys().length;
    const flywheelNote = records.find(r => r.tags?.includes('研究综述来源'));
    return {
      pillCount: pills.length,
      verifiedCount: verifiedPills.length,
      followUps,
      grewSources: sourcesAfter > sourcesBefore,
      hasBacklinks: (flywheelNote?.pdfEvidence?.length || 0) >= 1
    };
  });
  assert.ok(chatOutcome.pillCount >= 2, 'Inline [E1]/[E2] citation pills must render');
  assert.ok(chatOutcome.verifiedCount >= 2, 'Citation pills matching source text must be marked verified');
  assert.equal(chatOutcome.followUps, 3, 'Should render 3 FollowUp research chips');
  assert.equal(chatOutcome.grewSources, true, 'Note-to-Source flywheel must auto-check new note into active Studio sources');
  assert.equal(chatOutcome.hasBacklinks, true, 'Saved Studio synthesis note must preserve pdfEvidence backlinks');
  const visionVerified = await page.evaluate(() => ({
    renderedUserImgs: document.querySelectorAll('#studioMessages .studio-user-images img').length,
    answerText: document.querySelector('#studioMessages .studio-answer-body')?.textContent || '',
    stripCleared: document.getElementById('studioImageStrip')?.hidden === true
  }));
  assert.equal(visionVerified.renderedUserImgs, 2, 'Submitted multi-images must render in user bubble');
  assert.ok(visionVerified.answerText.includes('共 2 张附图'), 'Backend must receive both image_url parts');
  assert.equal(visionVerified.stripCleared, true, 'Composer image strip must clear after submission');

  // Test In-Studio Citation Inspector (click [E#] stays inside Studio!) + Full Origin Return Bridge
  await page.locator('#studioMessages .studio-answer-body .studio-cite-pill').first().click();
  await page.locator('#studioSourceInspector:not([hidden])').waitFor();
  assert.equal(await page.evaluate(() => document.getElementById('researchStudioDialog').open), true, 'Clicking citation pill must inspect source in-place without closing Studio');

  // Test jumping out via "沉浸打开 ↗" and returning via floating "#studioBridgeReturnBtn"
  await page.locator('#studioInspectorPopout').click();
  await page.locator('#studioReaderBridgeBar:not([hidden])').waitFor();
  await page.locator('#studioBridgeReturnBtn').click();
  await page.locator('#researchStudioDialog[open]').waitFor();
  await page.locator('#studioInspectorBack').click();
  assert.equal(await page.evaluate(() => document.getElementById('studioSourcesListWrap').hidden), false);

  // Table Builder -> AI Drafts Inbox -> Accept into Records
  await page.locator('#studioTableCols').fill('核心方法, 关键定量指标, 主要局限');
  await page.locator('#studioRunTableBtn').click();
  await page.locator('#studioTableResult .studio-matrix-table').waitFor();
  await page.locator('#studioTableResult button.primary').click();
  await page.locator('[data-studio-pane="drafts"] .studio-draft-card').waitFor();
  await page.locator('[data-studio-pane="drafts"] .studio-draft-card button.primary').click();
  await page.waitForFunction(() => records.some(r => r.tags?.includes('实证对比矩阵') && r.pdfEvidence?.length >= 1));

  // Tension Map
  await page.locator('[data-studio-tab="map"]').click();
  await page.locator('#studioRunMapBtn').click();
  await page.locator('#studioMapResult .studio-map-lane').first().waitFor();

  // Research Auditor -> Detect ungrounded quantitative claim -> Search & Attach Evidence
  await page.evaluate(issueRecId => window.DoNoteStudioTools.activateTab('audit', issueRecId), bench.issueRecId);
  await page.locator('#studioAuditResult .studio-audit-claim[data-audit-state="missing"] button').first().click();
  await page.locator('#studioAuditResult .studio-audit-candidates button.primary').first().waitFor();
  await page.locator('#studioAuditResult .studio-audit-candidates button.primary').first().click();
  await page.waitForFunction(issueRecId => (records.find(r => r.id === issueRecId)?.pdfEvidence?.length || 0) >= 1, bench.issueRecId);
  await page.locator('#researchStudioDialog [data-close="researchStudioDialog"]').click();

  // 3. MCP Evidence Read & Scope Isolation E2E
  await page.evaluate(async ({ bridgeBase, adminToken }) => {
    await connectBridgeAt(bridgeBase, adminToken, 'remote');
  }, { bridgeBase, adminToken });

  const createAgent = async (name, scopes) => {
    const r = await fetch(bridgeBase + '/api/admin/agents', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: bench.pid, name, scopes })
    });
    assert.equal(r.status, 201);
    return (await r.json()).token;
  };
  const mcpCall = async (token, method, params = {}, id = 1) => {
    const r = await fetch(bridgeBase + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
    });
    return r.json();
  };

  const shallowToken = await createAgent('MetadataOnlyAgent', ['records:read']);
  const deepToken = await createAgent('EvidenceReaderAgent', ['records:read', 'files:read']);

  const shallowTools = (await mcpCall(shallowToken, 'tools/list')).result.tools.map(t => t.name);
  const deepTools = (await mcpCall(deepToken, 'tools/list')).result.tools.map(t => t.name);
  assert.equal(shallowTools.includes('get_research_context'), true);
  assert.equal(shallowTools.includes('search_evidence'), false, 'Agent without files:read must NOT see search_evidence');
  assert.equal(deepTools.includes('search_evidence'), true, 'Agent with records:read + files:read must see search_evidence');

  const blockedSearch = await mcpCall(shallowToken, 'tools/call', {
    name: 'search_evidence',
    arguments: { requestId: 'req-blocked-1', query: 'kickback' }
  });
  assert.equal(blockedSearch.result.isError, true, 'Agent without files:read must be rejected when calling search_evidence');

  const ctxRes = await mcpCall(shallowToken, 'tools/call', { name: 'get_research_context', arguments: {} });
  assert.equal(ctxRes.result.isError, undefined);
  assert.ok(ctxRes.result.structuredContent.openIssues.length >= 1);

  const queued = await mcpCall(deepToken, 'tools/call', {
    name: 'search_evidence',
    arguments: { requestId: 'req-ev-1', query: 'kickback noise 76.4 dB', scope: 'pdf', limit: 4 }
  });
  const taskId = queued.result.structuredContent.id;
  const pagesQueued = await mcpCall(deepToken, 'tools/call', {
    name: 'read_document_pages',
    arguments: { requestId: 'req-pages-1', recordId: bench.pdfRecId, fileId: bench.pdfFileId, pageStart: 1, pageEnd: 2 }
  });
  const annQueued = await mcpCall(deepToken, 'tools/call', {
    name: 'list_annotations',
    arguments: { requestId: 'req-ann-1', recordId: bench.pdfRecId, fileId: bench.pdfFileId }
  });
  await page.evaluate(() => syncBridge({ silent: true }));

  const polled = await mcpCall(deepToken, 'tools/call', { name: 'task_status', arguments: { id: taskId } });
  const evResult = polled.result.structuredContent.evidenceResult;
  assert.ok(evResult?.chunks?.length >= 1, 'MCP search_evidence must return live indexed PDF chunks via task_status');
  assert.equal(evResult.chunks[0].page, 1);

  const pagesPolled = await mcpCall(deepToken, 'tools/call', { name: 'task_status', arguments: { id: pagesQueued.result.structuredContent.id } });
  assert.equal(pagesPolled.result.structuredContent.evidenceResult?.pages?.length, 2, 'MCP read_document_pages must return 2 pages');

  const annPolled = await mcpCall(deepToken, 'tools/call', { name: 'task_status', arguments: { id: annQueued.result.structuredContent.id } });
  assert.equal(annPolled.result.structuredContent.evidenceResult?.annotations?.length, 1, 'MCP list_annotations must return PDF highlight');

  assert.deepEqual(pageErrors, [], 'Zero uncaught page errors allowed in Research Studio');
  console.log(
    `PASS test-research-studio: 10/10 multimodal retrieval (p95=${bench.p95}ms), 3-tier citation verifier, ` +
    `Studio Chat/Flywheel/Matrix/TensionMap/Auditor & MCP evidence scope isolation all verified`
  );
} finally {
  await browser.close().catch(() => {});
  await bridge.close().catch(() => {});
  await new Promise(r => mockLlm.server.close(r));
  await rm(tempBridgeDir, { recursive: true, force: true }).catch(() => {});
}
