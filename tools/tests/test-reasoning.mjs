/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录，启动回环 Mock 大模型服务（流式 reasoning_content）。
 * [OUTPUT]: 验证思考强度档位→请求参数装配（换模型 / reasoning_effort / enable_thinking）与 reasoning_content 流式捕获回调。
 * [POS]: AI 多模型与深度思考适配回归门禁，确保档位翻译与推理增量解析不漂移。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const workspaceDir = resolve(process.argv[2] || 'work/analog-notes/public');
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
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

const seenBodies = [];
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  let raw = '';
  for await (const c of req) raw += c;
  try { seenBodies.push(JSON.parse(raw || '{}')); } catch {}
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: '第一步推导' } }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: '第二步验证' } }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '最终结论' } }] }) + '\n\n');
  res.write('data: [DONE]\n\n');
  res.end();
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/v1`;

const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });
try {
  const context = await browser.newContext({ viewport: { width: 900, height: 700 }, serviceWorkers: 'block' });
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try {
      return route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body: await readFile(target) });
    } catch {
      return route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const page = await context.newPage();
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  const result = await page.evaluate(async ({ base }) => {
    const run = async (config, tier) => {
      let reasoning = '';
      const controller = new AbortController();
      const content = await requestAiChatStream({
        config, scene: 'reader', profileId: '', messages: [{ role: 'user', content: '测试' }],
        signal: controller.signal, tier, onReasoning: r => { reasoning = r; }
      });
      return { content, reasoning };
    };
    const modelSwitch = await run({ base, model: 'deepseek-chat', thinkingMode: 'model', deepModel: 'deepseek-reasoner' }, 'deep');
    const effort = await run({ base, model: 'o3', thinkingMode: 'effort' }, 'deep');
    const think = await run({ base, model: 'qwen3', thinkingMode: 'think' }, 'deep');
    const extract = extractReasoningPiece({ choices: [{ delta: { reasoning_content: 'abc' } }] });
    const extractReason = extractReasoningPiece({ choices: [{ delta: { reasoning: 'xyz' } }] });
    return { modelSwitch, effort, think, extract, extractReason };
  }, { base });

  assert.equal(result.modelSwitch.content, '最终结论');
  assert.equal(result.modelSwitch.reasoning, '第一步推导第二步验证');
  assert.equal(result.effort.reasoning, '第一步推导第二步验证');
  assert.equal(result.extract, 'abc');
  assert.equal(result.extractReason, 'xyz');

  assert.equal(seenBodies.length, 3, '应发出三次模型请求');
  assert.equal(seenBodies[0].model, 'deepseek-reasoner', 'model 档 deep 应换用 deepModel');
  assert.ok(!('reasoning_effort' in seenBodies[0]), 'model 档不应携带 reasoning_effort');
  assert.equal(seenBodies[1].model, 'o3', 'effort 档保持原模型');
  assert.equal(seenBodies[1].reasoning_effort, 'high', 'effort 档 deep 应发 reasoning_effort=high');
  assert.equal(seenBodies[2].enable_thinking, true, 'think 档 deep 应发 enable_thinking=true');

  console.log('PASS test-reasoning: tier→param mapping + reasoning_content streaming captured');
} finally {
  await browser.close();
  await new Promise(r => server.close(r));
}
