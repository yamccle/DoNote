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
import { writeLargePdf } from './large-pdf.mjs';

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

    const mdNoteId = crypto.randomUUID();
    await put({
      id: mdNoteId, type: 'paper', title: 'EMIR 学习笔记',
      body: '# EMIR 学习笔记\n\n## 目录\n\n- [一句话定位](#1-一句话定位)\n\n## 1. 一句话定位\n\n**电迁移**与**电压降**是金属互连的两类可靠性签核指标。\n',
      date: today(), status: '在读', tags: ['EMIR'], pinned: false, attachments: []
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
      pid, pdfRecId, pdfFileId, vidRecId, issueRecId, mdNoteId,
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

  // Notes are reference material, never evidence: a note-body query must return no note chunks.
  const noteFreeEvidence = await page.evaluate(async () => {
    const res = await window.DoNoteEvidence.searchEvidence({ query: '衬底耦合 回踢尖峰复盘', limit: 20 });
    return { anyNote: res.chunks.some(c => c.sourceType === 'note'), total: res.chunks.length };
  });
  assert.equal(noteFreeEvidence.anyNote, false, 'Evidence retrieval must exclude note-type sources; only articles serve as indexed evidence');

  // Seed a real, unindexed PDF so the index_library batch tool has work to do.
  const pdfPath = join(tmpdir(), 'donote-index-target-' + Date.now() + '.pdf');
  await writeLargePdf(pdfPath, 1, 64);
  const pdfBytes = await readFile(pdfPath);
  await page.evaluate(async bytes => {
    const pid = appState.activeId;
    const fileId = crypto.randomUUID();
    const recId = crypto.randomUUID();
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    await put({
      id: recId, type: 'resource', title: 'Index Target (real PDF)', author: '', reference: '', url: '', body: '',
      date: today(), tags: [], status: '在读', pinned: false,
      attachments: [{ id: fileId, name: 'index-target.pdf', mime: 'application/pdf', size: blob.size, addedAt: new Date().toISOString() }]
    }, [{ key: fileKey(pid, fileId), blob }]);
    return { recId, fileId };
  }, Array.from(pdfBytes));
  await rm(pdfPath, { force: true }).catch(() => {});

  // pdfQuoteRects maps a matched phrase back to its text items and returns normalized rects.
  const quoteRects = await page.evaluate(() => pdfQuoteRects([
    { str: 'In a double-tail ', transform: [12, 0, 0, 12, 50, 700], width: 150, height: 12, hasEOL: false },
    { str: 'comparator', transform: [12, 0, 0, 12, 200, 700], width: 100, height: 12, hasEOL: false },
    { str: ' the tail current', transform: [12, 0, 0, 12, 300, 700], width: 140, height: 12, hasEOL: false }
  ], 612, 792, 'double-tail comparator'));
  assert.equal(quoteRects.length, 2, 'pdfQuoteRects must highlight exactly the items covering the matched phrase');

  // Signature matching must survive a hyphenated word split across two text items.
  const hyphenRects = await page.evaluate(() => pdfQuoteRects([
    { str: 'pre-amplifica', transform: [12, 0, 0, 12, 50, 700], width: 100, height: 12, hasEOL: true },
    { str: 'tion reduces kickback', transform: [12, 0, 0, 12, 150, 700], width: 160, height: 12, hasEOL: false }
  ], 612, 792, 'pre-amplification reduces kickback'));
  assert.equal(hyphenRects.length, 2, 'pdfQuoteRects must join a hyphenated word split across text items');

  // 2a. Entry consolidation: only top bar + left rail remain
  const entryAndLayout = await page.evaluate(() => ({
    hasTopBtn: !!document.getElementById('topOpenStudioBtn'),
    hasIntroBtn: !!document.getElementById('introOpenStudioBtn'),
    hasLibBtn: !!document.getElementById('libraryOpenStudioBtn'),
    hasRailBtn: !!document.getElementById('railOpenStudio')
  }));
  assert.deepEqual(entryAndLayout, { hasTopBtn: true, hasIntroBtn: false, hasLibBtn: false, hasRailBtn: true }, 'Studio must expose exactly two global entries: top bar and left rail');
  const railMetrics = await page.evaluate(() => {
    const styleOf = el => {
      const s = getComputedStyle(el);
      return { display: s.display, paddingLeft: s.paddingLeft, gap: s.gap, alignItems: s.alignItems };
    };
    return {
      normal: styleOf(document.querySelector('#workspaceRail button[data-rail-view]')),
      studio: styleOf(document.getElementById('railOpenStudio'))
    };
  });
  assert.deepEqual(railMetrics.studio, railMetrics.normal, 'Studio rail item must share the same flex box as other navigation items');

  // 2b. End-to-End Three-Panel Research Studio (Fullscreen + Drag Resize + Multi-Image + In-Studio Inspector + Reader Bridge + Flywheel + Tools)
  await page.evaluate(() => document.documentElement.classList.add('desktop-host'));
  await page.evaluate(async ({ pdfFileId, vidRecId }) => {
    await window.DoNoteStudio.open({ preselectKeys: [pdfFileId, vidRecId] });
  }, bench);
  await page.locator('#researchStudioDialog[open]').waitFor();
  const digestState = await page.evaluate(() => ({
    summary: document.getElementById('studioSourceSummary')?.textContent || '',
    digest: document.getElementById('studioSourceDigest')?.textContent || '',
    starters: document.querySelectorAll('#studioStarterChips .studio-starter-chip').length,
    facts: document.querySelectorAll('#studioSourceList .studio-source-fact').length
  }));
  assert.match(digestState.summary, /2 份/, 'Source summary must show the selected source count');
  assert.match(digestState.digest, /已选 2 份资料/, 'Empty state must summarize the selected sources');
  assert.equal(digestState.starters, 4, 'Empty state must render four source-aware starter questions');
  assert.ok(digestState.facts >= 2, 'Source cards must show page/index/annotation facts');

  // Viewer: a note "预览" opens a widened tabbed viewer and renders Markdown (not raw source).
  await page.evaluate(mdNoteId => {
    const key = 'note:' + mdNoteId;
    const row = document.querySelector(`#studioSourceList input[data-source-key="${key}"]`)?.closest('.studio-source-item');
    row?.querySelector('.studio-source-peek')?.click();
  }, bench.mdNoteId);
  await page.waitForFunction(() => document.getElementById('studioGrid')?.classList.contains('viewer-open'));
  const viewerNote = await page.evaluate(() => {
    const pane = document.querySelector('#studioInspectorBody .studio-viewer-pane:not([hidden])');
    return {
      viewerOpen: document.getElementById('studioGrid').classList.contains('viewer-open'),
      tabs: document.querySelectorAll('#studioViewerTabs .studio-viewer-tab').length,
      leftW: Math.round(document.getElementById('studioSourcesPane').getBoundingClientRect().width),
      h1: pane?.querySelector('.md-body h1')?.textContent || '',
      h2count: pane?.querySelectorAll('.md-body h2').length || 0,
      hasRawMarkdown: pane ? /##\s/.test(pane.textContent) : true
    };
  });
  assert.equal(viewerNote.viewerOpen, true, 'Opening a preview must mark the grid as viewer-open');
  assert.equal(viewerNote.tabs, 1, 'Opening a preview must create one viewer tab');
  assert.equal(viewerNote.h1, 'EMIR 学习笔记', 'Note body must render as a Markdown heading');
  assert.ok(viewerNote.h2count >= 2, 'Note body must render its sections');
  assert.ok(viewerNote.leftW >= 300, `Viewer must widen the left pane (got ${viewerNote.leftW}px)`);
  assert.equal(viewerNote.hasRawMarkdown, false, 'Note preview must not show raw Markdown source');

  await page.locator('#studioInspectorBack').click();
  await page.waitForFunction(() => !document.getElementById('studioGrid').classList.contains('viewer-open'));
  assert.equal(await page.evaluate(() => document.getElementById('studioSourcesListWrap').hidden), false, 'Closing the viewer must restore the source list');

  // PPT viewer: renders slides with prev/next + a page-number jump (mock engine, 30 slides).
  await page.evaluate(() => {
    window.presentationEngine = async () => ({
      parse: async () => ({ slides: Array.from({ length: 30 }, (_, n) => ({ n })), width: 960, height: 540, dispose() {} }),
      renderSlideToSvg: (parsed, slide) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><rect width="960" height="540" fill="#fff"/><text x="40" y="70" font-size="30">第 ${slide.n + 1} 页</text></svg>`
    });
  });
  const pptSeed = await page.evaluate(async () => {
    const pid = appState.activeId;
    const pptId = crypto.randomUUID();
    const recId = crypto.randomUUID();
    const blob = new Blob(['fake-pptx'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
    await put({ id: recId, type: 'resource', title: '课程讲义 PPT', body: '', date: today(), tags: [], status: '在读', pinned: false, attachments: [{ id: pptId, name: 'lecture.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: blob.size, addedAt: new Date().toISOString() }] }, [{ key: fileKey(pid, pptId), blob }]);
    return { recId, pptId };
  });
  await page.evaluate(s => window.DoNoteStudioInspector.openInViewer({ sourceType: 'ppt', recordId: s.recId, fileId: s.pptId, title: '课程讲义 PPT', page: 1 }), pptSeed);
  await page.waitForFunction(() => !!document.querySelector('#studioInspectorBody .studio-ppt-sheet .ppt-live-svg, #studioInspectorBody .studio-ppt-sheet img'));
  assert.equal(await page.evaluate(() => document.querySelector('.studio-ppt-page-input').value), '1', 'PPT viewer must start at page 1');
  await page.locator('.studio-ppt-page-input').fill('25');
  await page.locator('.studio-ppt-page-input').blur();
  await page.waitForFunction(() => document.querySelector('.studio-ppt-page-input')?.value === '25');
  assert.equal(await page.evaluate(() => document.querySelector('.studio-ppt-page-input').value), '25', 'PPT page input must jump to page 25');
  await page.locator('#studioInspectorBack').click();

  const desktopChrome = await page.evaluate(() => ({
    api: typeof window.DoNoteDesktopChrome?.setSection,
    titleDisplay: getComputedStyle(document.querySelector('#researchStudioDialog .studio-head')).display,
    closeText: document.querySelector('[data-close="researchStudioDialog"]')?.textContent.trim()
  }));
  assert.equal(desktopChrome.api, 'function', 'Desktop chrome section sync must be available');
  assert.equal(desktopChrome.titleDisplay, 'none', 'Desktop Studio must not duplicate its own title under the native chrome');
  assert.equal(desktopChrome.closeText, '退出工坊', 'Desktop Studio close action must read as a section exit');
  await page.evaluate(() => document.documentElement.classList.remove('desktop-host'));

  await page.evaluate(id => {
    const profile = activeProfile();
    profile.reading = profile.reading || {};
    profile.reading[id] = { lastOpened: new Date().toISOString() };
  }, bench.pdfFileId);
  await page.evaluate(() => window.DoNoteStudio.refreshSources());
  await page.selectOption('#studioSourceScope', 'recent');
  await page.waitForFunction(() => document.querySelectorAll('#studioSourceList .studio-source-item').length === 1);
  await page.selectOption('#studioSourceScope', 'all');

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

  // Plain click opens the in-pane inspector viewer without closing Studio; closing it restores source list.
  await page.locator('#studioMessages .studio-answer-body .studio-cite-pill').first().click();
  await page.locator('#studioViewerTabs .studio-viewer-tab').first().waitFor();
  assert.equal(await page.evaluate(() => document.getElementById('researchStudioDialog').open), true, 'Plain clicking a citation must keep Studio open in split viewer mode');
  await page.locator('#studioInspectorBack').click();
  assert.equal(await page.evaluate(() => document.getElementById('studioSourcesListWrap').hidden), false, 'Closing the in-pane viewer must restore the source list');

  // Shift+click opens the full reader with a return bridge.
  await page.locator('#studioMessages .studio-answer-body .studio-cite-pill').first().click({ modifiers: ['Shift'] });
  await page.locator('#studioReaderBridgeBar:not([hidden])').waitFor();
  assert.equal(await page.evaluate(() => document.getElementById('researchStudioDialog').open), false, 'Shift+clicking a citation must open the article preview and close Studio');

  // Return to the Studio via the bridge button.
  await page.locator('#studioBridgeReturnBtn').click();
  await page.locator('#researchStudioDialog[open]').waitFor();
  assert.equal(await page.evaluate(() => document.getElementById('studioSourcesListWrap').hidden), false, 'Returning from the article preview must restore the source list');

  // Table Builder -> AI Drafts Inbox -> Accept into Records
  await page.locator('#studioTableCols').fill('核心方法, 关键定量指标, 主要局限');
  await page.locator('#studioRunTableBtn').click();
  await page.locator('#studioTableResult .studio-matrix-table').waitFor();
  await page.locator('#studioTableResult button.primary').click();
  await page.locator('[data-studio-pane="drafts"] .studio-draft-card').waitFor();
  await page.locator('[data-studio-pane="drafts"] .studio-draft-card button.primary').click();
  await page.waitForFunction(() => records.some(r => r.tags?.includes('实证对比矩阵') && r.pdfEvidence?.length >= 1));

  // Tension Map
  await page.locator('[data-studio-group-switch="analysis"]').click();
  await page.locator('[data-studio-tab="map"]').click();
  await page.locator('#studioRunMapBtn').click();
  await page.locator('#studioMapResult .studio-map-lane').first().waitFor();

  // Research Auditor -> Detect ungrounded quantitative claim -> Search & Attach Evidence
  await page.evaluate(issueRecId => window.DoNoteStudioTools.activateTab('audit', issueRecId), bench.issueRecId);
  await page.locator('#studioAuditResult .studio-audit-claim[data-audit-state="missing"] button').first().click();
  await page.locator('#studioAuditResult .studio-audit-candidates button.primary').first().waitFor();
  await page.locator('#studioAuditResult .studio-audit-candidates button.primary').first().click();
  await page.waitForFunction(issueRecId => (records.find(r => r.id === issueRecId)?.pdfEvidence?.length || 0) >= 1, bench.issueRecId);

  // 2b-extra. Regression guards for citation rigor, JSON fence preservation, flywheel ref notes, Shift+Click in-place viewer, ask-first right tools & session persistence
  const rigorChecks = await page.evaluate(async () => {
    const dlg = document.getElementById('researchStudioDialog');
    const ev = (await window.DoNoteEvidence.searchEvidence({ query: 'kickback noise 76.4 dB', limit: 2 })).chunks;
    const beforeCount = dlg.querySelectorAll('#studioMessages .studio-exchange').length;
    window.renderStudioAnswerCard({
      dialog: dlg, question: '测试引文严谨性与 JSON 代码块保留',
      rawAnswer: '结论见 [E1]。\n\n```json\n{"example": 42}\n```',
      evidenceList: ev, retrievalMeta: { sourceCount: 1, scannedChunks: 2, elapsedMs: 1 }, modelName: 'mock-model'
    });
    const unquotedCard = dlg.querySelectorAll('#studioMessages .studio-exchange')[beforeCount];
    const unquotedTrust = unquotedCard.querySelector('.studio-answer-body .studio-cite-pill')?.dataset.citeTrust;
    const jsonPreserved = unquotedCard.querySelector('.studio-answer-body pre')?.textContent?.includes('"example"') || false;

    window.renderStudioAnswerCard({
      dialog: dlg, question: '仅看图测试',
      images: [{ name: 'only.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=' }],
      rawAnswer: '图中显示一条直线。',
      evidenceList: [], retrievalMeta: { sourceCount: 0, scannedChunks: 0, elapsedMs: 1 }, modelName: 'mock-vision'
    });
    const visionCard = dlg.querySelectorAll('#studioMessages .studio-exchange')[beforeCount + 1];
    const visionBadge = visionCard.querySelector('.studio-trust-tag');
    const visionGrounded = visionBadge?.classList.contains('is-grounded');
    const visionText = visionBadge?.textContent || '';

    const checked = window.DoNoteStudio.getCheckedSourceKeys();
    const refNotes = window.DoNoteEvidence.collectReferenceNotes(checked, appState.activeId);
    const savedSess = window.DoNoteStudioDigest.loadSession(appState.activeId);
    unquotedCard.remove();
    visionCard.remove();
    return { unquotedTrust, jsonPreserved, visionGrounded, visionText, refNoteCount: refNotes.length, savedTurns: savedSess.chatHistory.length };
  });
  assert.equal(rigorChecks.unquotedTrust, 'approx', 'Unquoted [E#] without donote-meta citation must be downgraded to approx, never false verified');
  assert.equal(rigorChecks.jsonPreserved, true, 'Ordinary trailing ```json code block without citations/followUps must NOT be stripped');
  assert.equal(rigorChecks.visionGrounded, false, 'Vision-only answer with 0 literature citations must NOT show is-grounded');
  assert.match(rigorChecks.visionText, /仅基于附图分析/, 'Vision-only trust badge must state image-only basis');
  assert.ok(rigorChecks.refNoteCount >= 1, 'Checked flywheel note must be collected as reference note context');
  assert.ok(rigorChecks.savedTurns >= 2, 'Studio session persistence must store recent Q&A turns');

  // Plain click on a citation pill opens the left-pane in-place viewer without closing Studio.
  await page.locator('#studioMessages .studio-answer-body .studio-cite-pill').first().click();
  await page.locator('#studioSourceInspector:not([hidden])').waitFor();
  assert.equal(await page.evaluate(() => document.getElementById('researchStudioDialog').open), true, 'Plain click on citation must keep Studio open and show in-place viewer');
  await page.locator('#studioInspectorBack').click();
  await page.locator('#studioSourcesListWrap:not([hidden])').waitFor();

  // Ask-first parity in right-pane tools: clearing checked sources still allows Tension Map via auto-recommend.
  await page.locator('#studioClearChecked').click();
  await page.locator('[data-studio-group-switch="analysis"]').click();
  await page.locator('[data-studio-tab="map"]').click();
  await page.evaluate(() => { const el = document.getElementById('studioMapResult'); if (el) el.replaceChildren(); });
  await page.locator('#studioRunMapBtn').click();
  await page.locator('#studioMapResult .studio-map-lane').first().waitFor({ timeout: 10000 });
  assert.ok(await page.evaluate(() => window.DoNoteStudio.getCheckedSourceKeys().length >= 1), 'Right-pane tool in ask-first mode must auto-recommend sources');

  // 2c. Narrow window: right tools collapse to a 48px icon strip, drawer must not cover chat
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForFunction(() => document.getElementById('studioGrid')?.classList.contains('is-compact'));
  const compactState = await page.evaluate(() => {
    const grid = document.getElementById('studioGrid');
    const chat = document.getElementById('studioChatPane').getBoundingClientRect();
    const tools = document.getElementById('studioToolsPane').getBoundingClientRect();
    return {
      toolsOpen: grid.classList.contains('tools-open'),
      toolsWidth: Math.round(tools.width),
      chatRight: Math.round(chat.right),
      toolsLeft: Math.round(tools.left),
      groups: document.querySelectorAll('[data-studio-group-switch]').length
    };
  });
  assert.equal(compactState.toolsOpen, false, 'Compact Studio must start with the tools drawer closed');
  assert.ok(compactState.toolsWidth <= 50, `Collapsed tools strip must be ~48px, got ${compactState.toolsWidth}px`);
  assert.ok(compactState.chatRight <= compactState.toolsLeft + 1, 'Collapsed tools strip must not cover the chat pane');
  assert.equal(compactState.groups, 2, 'Tools must keep analysis/output group switches');

  await page.locator('#studioToolsPane [data-studio-tab="table"]').click();
  await page.waitForFunction(() => document.getElementById('studioGrid')?.classList.contains('tools-open'));
  await page.waitForTimeout(220);
  const drawer = await page.evaluate(() => {
    const chat = document.getElementById('studioChatPane').getBoundingClientRect();
    const tools = document.getElementById('studioToolsPane').getBoundingClientRect();
    const sources = document.getElementById('studioSourcesPane').getBoundingClientRect();
    return {
      width: Math.round(tools.width),
      chatVisible: chat.width > 0,
      chatLeft: Math.round(chat.left),
      chatRight: Math.round(chat.right),
      toolsLeft: Math.round(tools.left),
      sourcesVisible: sources.width > 0,
      sourcesRight: Math.round(sources.right)
    };
  });
  assert.ok(drawer.width >= 300, `Open tools drawer must expand, got ${drawer.width}px`);
  assert.equal(drawer.sourcesVisible, true, 'Compact Studio must keep the sources pane visible beside the tools pane');
  assert.ok(drawer.sourcesRight <= drawer.chatLeft + 1, 'Sources pane must not overlap the chat pane');
  assert.equal(drawer.chatVisible, true, 'Open tools must keep the chat pane visible');
  assert.ok(drawer.chatRight <= drawer.toolsLeft + 1, 'Open tools must not overlap the chat pane');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('studioGrid').classList.contains('tools-open'));
  assert.equal(await page.evaluate(() => document.getElementById('researchStudioDialog').open), true, 'Escape must close the tools drawer, not the Studio dialog');

  await page.setViewportSize({ width: 1360, height: 860 });
  await page.waitForFunction(() => !document.getElementById('studioGrid').classList.contains('is-compact'));

  await page.locator('#researchStudioDialog [data-close="researchStudioDialog"]').click();

  // 2d. Ask-first: opening with no pre-selected source must not auto-select an arbitrary batch,
  // and a first question must auto-recommend relevant sources from the whole library.
  await page.evaluate(() => document.documentElement.classList.add('desktop-host'));
  await page.evaluate(() => window.DoNoteStudio.open());
  await page.locator('#researchStudioDialog[open]').waitFor();
  await page.locator('#studioClearChecked').click();
  await page.locator('#researchStudioDialog [data-close="researchStudioDialog"]').click();
  // Close any lingering reader session so an ask-first open selects nothing at all.
  await page.evaluate(() => { if (typeof closeReadingSession === 'function') closeReadingSession(); });
  await page.evaluate(() => window.DoNoteStudio.open());
  await page.locator('#researchStudioDialog[open]').waitFor();
  const noPreselect = await page.evaluate(() => ({
    checked: window.DoNoteStudio.getCheckedSourceKeys().length,
    digestHidden: document.getElementById('studioSourceDigest')?.hidden === true
  }));
  assert.equal(noPreselect.checked, 0, 'Opening Studio without preselect must not auto-select an arbitrary batch');
  assert.equal(noPreselect.digestHidden, true, 'Empty source digest must stay hidden when 0 sources are checked');

  await page.locator('#studioClearChat').click();
  await page.locator('#studioPromptInput').fill('双尾比较器如何抑制回踢噪声？');
  await page.locator('#studioSendBtn').click();
  await page.waitForFunction(() => window.DoNoteStudio.getCheckedSourceKeys().length >= 1, null, { timeout: 8000 });
  await page.locator('#studioMessages .studio-card-actions').waitFor({ timeout: 8000 });
  const askFirst = await page.evaluate(() => ({
    checked: window.DoNoteStudio.getCheckedSourceKeys().length,
    pills: document.querySelectorAll('#studioMessages .studio-answer-body .studio-cite-pill').length
  }));
  assert.ok(askFirst.checked >= 1, 'A question with no pre-selected source must auto-recommend at least one source');
  assert.ok(askFirst.pills >= 1, 'Ask-first answer must render inline citation pills');
  await page.locator('#researchStudioDialog [data-close="researchStudioDialog"]').click();
  await page.evaluate(() => document.documentElement.classList.remove('desktop-host'));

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
  assert.equal(deepTools.includes('index_library'), true, 'Agent with files:read must see index_library');
  assert.equal(shallowTools.includes('index_library'), false, 'Agent without files:read must NOT see index_library');

  // index_library builds indexes in bounded batches and reports remaining work.
  const idxQueued = await mcpCall(deepToken, 'tools/call', {
    name: 'index_library',
    arguments: { requestId: 'req-idx-1', limit: 5 }
  });
  await page.evaluate(() => syncBridge({ silent: true }));
  const idxPolled = await mcpCall(deepToken, 'tools/call', { name: 'task_status', arguments: { id: idxQueued.result.structuredContent.id } });
  const idxResult = idxPolled.result.structuredContent.evidenceResult;
  assert.ok(idxResult, 'index_library must return evidenceResult');
  assert.ok(idxResult.indexed >= 1, 'index_library must index at least the seeded unindexed PDF');
  assert.equal(idxResult.remaining, 0, 'A single batch must leave no remaining index work for this corpus');
  assert.equal(idxResult.total, idxResult.indexed, 'All pending documents must be counted as indexed');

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

  // Manual sync must always give visible feedback (status timestamp + toast) even with zero pending tasks.
  await page.evaluate(() => { if (!document.getElementById('aiManager').open) document.getElementById('openAiManager').click(); });
  await page.locator('#aiManager[open]').waitFor();
  await page.locator('#bridgeSync').click();
  await page.waitForFunction(() => /同步/.test(document.querySelector('.toast')?.textContent || ''), null, { timeout: 8000 });
  const manualSync = await page.evaluate(() => ({
    toast: document.querySelector('.toast')?.textContent || '',
    status: document.getElementById('bridgeStatus').textContent,
    disabled: document.getElementById('bridgeSync').disabled
  }));
  assert.match(manualSync.toast, /同步/, 'Manual sync must toast a result');
  assert.match(manualSync.status, /连接正常 ·/, 'Manual sync must leave a visible status line');
  assert.equal(manualSync.disabled, false, 'Sync button must return to enabled state');
  const progressUi = await page.evaluate(() => ({
    exists: !!document.getElementById('bridgeSyncProgress'),
    hiddenAfter: document.getElementById('bridgeSyncProgress')?.hidden === true
  }));
  assert.equal(progressUi.exists, true, 'Sync queue must expose a progress bar');
  assert.equal(progressUi.hiddenAfter, true, 'Progress bar must hide after sync finishes');

  assert.deepEqual(pageErrors, [], 'Zero uncaught page errors allowed in Research Studio');
  console.log(
    `PASS test-research-studio: 10/10 multimodal retrieval (p95=${bench.p95}ms), 3-tier citation verifier, ` +
    `ask-first auto source recommendation, Studio Chat/Flywheel/Matrix/TensionMap/Auditor & MCP evidence scope isolation all verified`
  );
} finally {
  await browser.close().catch(() => {});
  await bridge.close().catch(() => {});
  await new Promise(r => mockLlm.server.close(r));
  await rm(tempBridgeDir, { recursive: true, force: true }).catch(() => {});
}
