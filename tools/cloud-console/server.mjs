#!/usr/bin/env node
/**
 * [INPUT]: 监听本机 127.0.0.1 随机/指定端口，依赖 ops-api.mjs 与 ssh-runner.mjs。
 * [OUTPUT]: 启动 DoNote Cloud Console 本地控制后端与 Edge 独立无边框桌面应用窗口（公网 0 暴露、进程级随机 X-Console-Token 鉴权）。
 * [POS]: tools/cloud-console 桌面控制台入口服务。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { handleApiRequest } from './ops-api.mjs';
import { loadConnectionConfig, spawnRemoteLogs } from './ssh-runner.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const UI_DIR = path.join(HERE, 'ui');
const BRAND_ASSETS_DIR = path.resolve(HERE, '../../web/app/assets');
const SESSION_TOKEN = crypto.randomBytes(24).toString('hex');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) { req.destroy(); reject(new Error('请求体超出限制')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('JSON 格式无效')); }
    });
    req.on('error', reject);
  });
}

function isLocalOrigin(origin, hostHeader) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.host === hostHeader;
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden host');
    return;
  }
  if (!isLocalOrigin(req.headers.origin, host)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Cross-origin blocked');
    return;
  }

  const url = new URL(req.url || '/', `http://${host}`);

  // Live SSE container logs stream (uses query token for EventSource)
  if (url.pathname === '/api/logs/stream' && req.method === 'GET') {
    if (url.searchParams.get('token') !== SESSION_TOKEN) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '未授权访问' }));
      return;
    }
    const container = url.searchParams.get('container') || 'donote-sync';
    const tail = Number(url.searchParams.get('tail')) || 120;
    const conn = loadConnectionConfig();

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive'
    });
    res.write('event: ready\ndata: "connected"\n\n');

    const child = spawnRemoteLogs(conn, container, tail);
    let buf = '';
    const flushLines = (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        res.write(`data: ${JSON.stringify(line)}\n\n`);
      }
    };
    child.stdout.on('data', flushLines);
    child.stderr.on('data', flushLines);
    child.on('close', () => {
      if (buf) res.write(`data: ${JSON.stringify(buf)}\n\n`);
      res.write('event: closed\ndata: "ended"\n\n');
      res.end();
    });
    req.on('close', () => { try { child.kill(); } catch {} });
    return;
  }

  // Authenticated JSON / binary Console API
  if (url.pathname.startsWith('/api/')) {
    const token = req.headers['x-console-token'] || url.searchParams.get('token') || '';
    if (token !== SESSION_TOKEN) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: '无效的控制台会话令牌' }));
      return;
    }
    try {
      const payload = await handleApiRequest(req, res, url, readJsonBody);
      if (payload !== null && !res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(payload));
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '远端操作失败' }));
      }
    }
    return;
  }

  // Brand assets served from web/app/assets
  if (url.pathname.startsWith('/assets/')) {
    let rel = '';
    try { rel = path.basename(decodeURIComponent(url.pathname.slice('/assets/'.length))); } catch { res.writeHead(400); res.end('Bad path'); return; }
    const file = path.join(BRAND_ASSETS_DIR, rel);
    if (fs.existsSync(file)) {
      const data = await fsp.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
      res.end(data);
      return;
    }
  }

  // Static UI files
  let relPath = 'index.html';
  try { relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'; } catch { res.writeHead(400); res.end('Bad path'); return; }
  const filePath = path.resolve(UI_DIR, relPath);
  if (!filePath.startsWith(UI_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  try {
    let data = await fsp.readFile(filePath);
    const ext = path.extname(filePath);
    if (relPath === 'index.html') {
      const html = data.toString('utf8').replace('__CONSOLE_TOKEN__', SESSION_TOKEN);
      data = Buffer.from(html, 'utf8');
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
});

function launchDesktopWindow(appUrl) {
  const edgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  ];
  const browser = edgePaths.find((p) => fs.existsSync(p));
  if (!browser) {
    console.log(`[DoNote Cloud Console] 请在浏览器打开：${appUrl}`);
    return;
  }
  const child = spawn(browser, [
    `--app=${appUrl}`,
    '--window-size=1280,840',
    '--disable-features=TranslateUI'
  ], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

const args = process.argv.slice(2);
const portArgIdx = args.indexOf('--port');
const desiredPort = portArgIdx >= 0 ? Number(args[portArgIdx + 1]) : 4180;
const shouldOpen = !args.includes('--no-open');

server.requestTimeout = 0;
server.headersTimeout = 60_000;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && desiredPort !== 0) {
    server.listen(0, '127.0.0.1');
    return;
  }
  console.error('[DoNote Cloud Console] 启动失败:', err.message);
  process.exit(1);
});

server.listen(desiredPort, '127.0.0.1', () => {
  const actualPort = server.address().port;
  const appUrl = `http://127.0.0.1:${actualPort}/`;
  console.log(`[DoNote Cloud Console] Listening on ${appUrl} (loopback only, SSH zero-trust)`);
  if (shouldOpen) launchDesktopWindow(appUrl);
});
