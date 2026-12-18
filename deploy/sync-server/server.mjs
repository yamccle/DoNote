/**
 * [INPUT]: 读取环境变量 DONOTE_SYNC_TOKEN、PORT、DATA_DIR、DONOTE_SYNC_ACCOUNT_QUOTA_BYTES，加载同目录 sync-v1.mjs。
 * [OUTPUT]: 启动独立 DoNote 私有云同步 HTTP 服务，提供 /health 与鉴权保护的 /api/sync/v1/* 接口，SQLite 事务、原子兼容快照与去重附件。
 * [POS]: 自建 Linux / 阿里云 ECS 极轻量容器服务端入口，零第三方 npm 依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { openState, writeSnapshot } from './state-store.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createSyncStore, handleSyncV1 } from './sync-v1.mjs';

const PORT = Number(process.env.PORT || 4318);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/data');
const DOWNLOADS_DIR = path.resolve(process.env.DOWNLOADS_DIR || '/downloads');
const ENV_DOWNLOAD_PASSCODE = String(process.env.DONOTE_DOWNLOAD_PASSCODE || '').trim();
const DOWNLOAD_TICKET_TTL_MS = 60 * 60 * 1000;
const downloadTickets = new Map(); // ticket -> { fileName, expiresAt }
const SYNC_TOKEN = String(process.env.DONOTE_SYNC_TOKEN || '').trim();
const WEB_USER = String(process.env.DONOTE_WEB_USER || '').trim();
const WEB_AUTH_VERIFIER = String(process.env.DONOTE_WEB_AUTH_VERIFIER || '').trim();
const WEB_SESSION_TTL_MS = 3 * 60 * 60 * 1000;
const APP_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const APP_RENEW_THRESHOLD_MS = 45 * 24 * 60 * 60 * 1000;
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const authSessions = new Map(); // tokenHash -> { tokenHash, username, clientType, deviceId, deviceName, createdAt, lastSeenAt, expiresAt }
const CORS_ORIGINS = new Set(
  String(process.env.DONOTE_SYNC_CORS_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
);

function verifyWebAuthHash(authHash) {
  if (!WEB_USER || !WEB_AUTH_VERIFIER) return false;
  const parts = WEB_AUTH_VERIFIER.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, expectedHex] = parts;
  if (!/^[a-f0-9]{16,64}$/i.test(saltHex) || !/^[a-f0-9]{64}$/i.test(expectedHex)) return false;
  try {
    const derived = crypto.scryptSync(String(authHash || '').toLowerCase(), Buffer.from(saltHex, 'hex'), 32);
    const expected = Buffer.from(expectedHex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

function normalizeClientType(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'apple' || v === 'desktop') return v;
  return 'web';
}

function pruneExpiredSessions(now = Date.now()) {
  let changed = false;
  for (const [k, v] of authSessions) {
    if (!v || now > Number(v.expiresAt || 0)) {
      authSessions.delete(k);
      changed = true;
    }
  }
  return changed;
}

let sessionPersistTimer = null;
let sessionPersistQueue = Promise.resolve();

function persistSessionsNow() {
  if (sessionPersistTimer) {
    clearTimeout(sessionPersistTimer);
    sessionPersistTimer = null;
  }
  const snapshot = {
    version: 2,
    sessions: [...authSessions.values()].filter(s => Date.now() <= Number(s.expiresAt || 0))
  };
  const run = sessionPersistQueue.then(async () => {
    await writeSnapshot(SESSIONS_FILE, snapshot);
  });
  sessionPersistQueue = run.catch(() => {});
  return run;
}

function schedulePersistSessions() {
  if (sessionPersistTimer) return;
  sessionPersistTimer = setTimeout(() => {
    sessionPersistTimer = null;
    persistSessionsNow().catch(() => {});
  }, 1500);
}

function verifySession(token) {
  if (!token) return { valid: false, reason: 'invalid' };
  const hash = sha256Hex(token);
  const sess = authSessions.get(hash);
  const now = Date.now();
  if (!sess) {
    const isTypedPrefix = token.startsWith('ws_') || token.startsWith('as_');
    return { valid: false, reason: isTypedPrefix ? 'expired' : 'invalid' };
  }
  if (now > Number(sess.expiresAt || 0)) {
    authSessions.delete(hash);
    schedulePersistSessions();
    return { valid: false, reason: 'expired' };
  }
  sess.lastSeenAt = now;
  if (sess.clientType !== 'web' && (sess.expiresAt - now) < APP_RENEW_THRESHOLD_MS) {
    sess.expiresAt = now + APP_SESSION_TTL_MS;
    schedulePersistSessions();
  }
  return { valid: true, session: sess };
}

async function issueSession({ username, clientType, deviceId = '', deviceName = '' }) {
  const now = Date.now();
  pruneExpiredSessions(now);
  const cleanType = normalizeClientType(clientType);
  const cleanDevId = String(deviceId || '').trim().slice(0, 100);
  const cleanDevName = String(deviceName || '').trim().slice(0, 120);

  if (cleanType === 'web') {
    const webEntries = [...authSessions.entries()].filter(([, v]) => v.clientType === 'web');
    while (webEntries.length >= 50) {
      const [oldestKey] = webEntries.shift();
      authSessions.delete(oldestKey);
    }
  } else {
    if (cleanDevId) {
      for (const [k, v] of authSessions) {
        if (v.clientType === cleanType && v.deviceId === cleanDevId) {
          authSessions.delete(k);
        }
      }
    }
    const appEntries = [...authSessions.entries()].filter(([, v]) => v.clientType !== 'web');
    while (appEntries.length >= 120) {
      const [oldestKey] = appEntries.shift();
      authSessions.delete(oldestKey);
    }
  }

  const ttlMs = cleanType === 'web' ? WEB_SESSION_TTL_MS : APP_SESSION_TTL_MS;
  const sessionToken = (cleanType === 'web' ? 'ws_' : 'as_') + crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(sessionToken);
  const expiresAt = now + ttlMs;
  authSessions.set(tokenHash, {
    tokenHash,
    username,
    clientType: cleanType,
    deviceId: cleanDevId,
    deviceName: cleanDevName,
    createdAt: now,
    lastSeenAt: now,
    expiresAt
  });
  await persistSessionsNow();
  return { sessionToken, expiresAt, clientType: cleanType, ttlSeconds: Math.round(ttlMs / 1000) };
}

if (SYNC_TOKEN.length < 24) {
  console.error('[FATAL] 必须设置长度 >= 24 的环境变量 DONOTE_SYNC_TOKEN（可用 openssl rand -hex 32 生成）。');
  process.exit(1);
}

await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
const store = await openState(DATA_DIR, process.env.DONOTE_REQUIRE_SQLITE === '1');
const syncStore = await createSyncStore(DATA_DIR);
setInterval(() => syncStore.cleanupStale().catch(() => console.error('Upload cleanup failed')),
  6 * 60 * 60 * 1000).unref();
try {
  const rawSess = await fs.readFile(SESSIONS_FILE, 'utf8');
  const parsedSess = JSON.parse(rawSess);
  const list = Array.isArray(parsedSess?.sessions) ? parsedSess.sessions : [];
  const now = Date.now();
  for (const s of list) {
    if (s && typeof s.tokenHash === 'string' && s.tokenHash.length === 64 && now <= Number(s.expiresAt || 0)) {
      authSessions.set(s.tokenHash, {
        tokenHash: s.tokenHash,
        username: String(s.username || WEB_USER || ''),
        clientType: normalizeClientType(s.clientType),
        deviceId: String(s.deviceId || ''),
        deviceName: String(s.deviceName || ''),
        createdAt: Number(s.createdAt || now),
        lastSeenAt: Number(s.lastSeenAt || now),
        expiresAt: Number(s.expiresAt)
      });
    }
  }
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}

function safeTokenEquals(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function fail(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function identifier(value) {
  return typeof value === 'string' && !Object.hasOwn(Object.prototype,value) && /^[a-zA-Z0-9._:-]{1,80}$/.test(value);
}

function bounded(value, max, nonEmpty = false) {
  return typeof value === 'string' && value.length <= max && (!nonEmpty || value.trim().length > 0);
}

async function jsonBody(req, maxBytes = 48 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw fail('请求体超过上限。', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw fail('JSON 请求体格式无效。', 400);
  }
}

function logEvent(s, actor, action, detail) {
  s.audit ??= [];
  s.audit.push({ at: new Date().toISOString(), actor, action, detail });
  if (s.audit.length > 200) s.audit = s.audit.slice(-200);
}

const authFailures = new Map();
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_FAILS = 20;

const loginFailures = new Map();
const LOGIN_WINDOW_MS = 30 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const MAX_TRACKED_IPS = 4096;
const MAX_DOWNLOAD_TICKETS = 2048;

function isTrustedProxyAddr(addr) {
  const raw = String(addr || '').replace(/^::ffff:/, '');
  if (raw === '127.0.0.1' || raw === '::1') return true;
  if (raw.startsWith('10.') || raw.startsWith('192.168.')) return true;
  const m = raw.match(/^172\.(\d+)\./);
  return !!(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}

function clientIp(req) {
  const remote = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
  if (isTrustedProxyAddr(remote)) {
    const realIp = String(req.headers['x-real-ip'] || '').trim();
    if (realIp) return realIp;
    const fwdParts = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (fwdParts.length) return fwdParts[fwdParts.length - 1];
  }
  return remote || 'unknown';
}

function pruneFailMap(map, windowMs) {
  const now = Date.now();
  if (map.size < MAX_TRACKED_IPS) return;
  for (const [k, v] of map) {
    if (now - v.firstAt > windowMs) map.delete(k);
  }
  while (map.size >= MAX_TRACKED_IPS) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

function isAuthBlocked(ip) {
  const entry = authFailures.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > AUTH_WINDOW_MS) { authFailures.delete(ip); return false; }
  return entry.count >= AUTH_MAX_FAILS;
}

function noteAuthFail(ip) {
  pruneFailMap(authFailures, AUTH_WINDOW_MS);
  const now = Date.now();
  const entry = authFailures.get(ip);
  if (!entry || now - entry.firstAt > AUTH_WINDOW_MS) authFailures.set(ip, { count: 1, firstAt: now });
  else entry.count += 1;
}

function isLoginBlocked(ip) {
  const entry = loginFailures.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > LOGIN_WINDOW_MS) { loginFailures.delete(ip); return false; }
  return entry.count >= LOGIN_MAX_FAILS;
}

function noteLoginFail(ip) {
  pruneFailMap(loginFailures, LOGIN_WINDOW_MS);
  const now = Date.now();
  const entry = loginFailures.get(ip);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) loginFailures.set(ip, { count: 1, firstAt: now });
  else entry.count += 1;
}

function applyCorsHeaders(req, res) {
  const origin = String(req.headers.origin || '').trim();
  if (!origin || !CORS_ORIGINS.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range, X-DoNote-Device-Id');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Type, Content-Range, Accept-Ranges');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

async function readActiveDownloadPasscode() {
  try {
    const raw = await fs.readFile(path.join(DOWNLOADS_DIR, '.passcode'), 'utf8');
    const code = raw.split(/\r?\n/)[0].trim();
    if (code) return code;
  } catch {}
  return ENV_DOWNLOAD_PASSCODE;
}

function safeDownloadName(name) {
  return typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,140}$/.test(name) && !name.includes('..');
}

function issueDownloadTicket(fileName) {
  const now = Date.now();
  for (const [k, v] of downloadTickets) {
    if (now > v.expiresAt) downloadTickets.delete(k);
  }
  while (downloadTickets.size >= MAX_DOWNLOAD_TICKETS) {
    const oldest = downloadTickets.keys().next().value;
    if (!oldest) break;
    downloadTickets.delete(oldest);
  }
  const ticket = 'dl_' + crypto.randomBytes(24).toString('hex');
  downloadTickets.set(ticket, { fileName, expiresAt: now + DOWNLOAD_TICKET_TTL_MS });
  return ticket;
}

async function handleDownloadRoutes(req, res, url, route) {
  if (route === '/api/downloads/list' && req.method === 'POST') {
    const ip = clientIp(req);
    if (isAuthBlocked(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '600' });
      res.end(JSON.stringify({ error: '尝试次数过多，请 10 分钟后重试。' }));
      return true;
    }
    const activeCode = await readActiveDownloadPasscode();
    if (!activeCode) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '服务器直连下载通道暂未开放，请在控制台开启临时提取码。' }));
      return true;
    }
    try {
      const body = await jsonBody(req, 4 * 1024);
      const passcode = String(body.passcode || '').trim();
      if (!passcode || !safeTokenEquals(passcode, activeCode)) {
        noteAuthFail(ip);
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '临时提取码无效或已失效，请联系站长获取最新提取码。' }));
        return true;
      }
      authFailures.delete(ip);
      const files = [];
      try {
        for (const name of await fs.readdir(DOWNLOADS_DIR)) {
          if (name.startsWith('.') || !safeDownloadName(name)) continue;
          const full = path.join(DOWNLOADS_DIR, name);
          let st = null;
          try { st = await fs.stat(full); } catch {}
          if (st?.isFile()) {
            files.push({ name, size: st.size, mtime: st.mtime.toISOString() });
          }
        }
      } catch {}
      files.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)) || a.name.localeCompare(b.name));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, files }));
    } catch (err) {
      res.writeHead(err.status || 400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || '请求无效。' }));
    }
    return true;
  }

  if (route === '/api/downloads/ticket' && req.method === 'POST') {
    const ip = clientIp(req);
    if (isAuthBlocked(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '600' });
      res.end(JSON.stringify({ error: '尝试次数过多，请 10 分钟后重试。' }));
      return true;
    }
    const activeCode = await readActiveDownloadPasscode();
    if (!activeCode) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '服务器直连下载通道暂未开放，请使用 GitHub 官方通道下载。' }));
      return true;
    }
    try {
      const body = await jsonBody(req, 8 * 1024);
      const fileName = String(body.file || '').trim();
      const passcode = String(body.passcode || '').trim();
      if (!safeDownloadName(fileName)) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '无效的下载文件名。' }));
        return true;
      }
      if (!passcode || !safeTokenEquals(passcode, activeCode)) {
        noteAuthFail(ip);
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '临时提取码无效或已失效，请联系站长获取最新提取码。' }));
        return true;
      }
      const target = path.resolve(DOWNLOADS_DIR, fileName);
      if (target !== DOWNLOADS_DIR && !target.startsWith(DOWNLOADS_DIR + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '禁止访问该路径。' }));
        return true;
      }
      let st;
      try { st = await fs.stat(target); } catch {}
      if (!st?.isFile()) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `服务器尚未放置该安装包（${fileName}），请使用 GitHub 官方通道下载。` }));
        return true;
      }
      authFailures.delete(ip);
      const ticket = issueDownloadTicket(fileName);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        file: fileName,
        size: st.size,
        expiresInSec: Math.round(DOWNLOAD_TICKET_TTL_MS / 1000),
        url: `/api/downloads/file/${encodeURIComponent(fileName)}?ticket=${encodeURIComponent(ticket)}`
      }));
    } catch (err) {
      res.writeHead(err.status || 400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || '下载请求无效。' }));
    }
    return true;
  }

  if (route.startsWith('/api/downloads/file/') && (req.method === 'GET' || req.method === 'HEAD')) {
    let fileName = '';
    try {
      fileName = decodeURIComponent(route.slice('/api/downloads/file/'.length));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '无效的下载路径编码。' }));
      return true;
    }
    if (!safeDownloadName(fileName)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '无效的下载文件名。' }));
      return true;
    }
    const ticket = String(url.searchParams.get('ticket') || '').trim();
    const entry = downloadTickets.get(ticket);
    if (!entry || entry.fileName !== fileName || Date.now() > entry.expiresAt) {
      if (entry && Date.now() > entry.expiresAt) downloadTickets.delete(ticket);
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '下载凭证已过期或无效，请重新输入临时提取码。' }));
      return true;
    }
    const target = path.resolve(DOWNLOADS_DIR, fileName);
    let st;
    try { st = await fs.stat(target); } catch {}
    if (!target.startsWith(DOWNLOADS_DIR + path.sep) || !st?.isFile()) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '安装包不存在。' }));
      return true;
    }
    const total = st.size;
    const range = String(req.headers.range || '');
    const commonHeaders = {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    };
    const pipeSafe = (stream) => {
      stream.on('error', () => { if (!res.writableEnded) res.destroy(); });
      res.on('close', () => { stream.destroy(); });
      stream.pipe(res);
    };
    if (range.startsWith('bytes=')) {
      const m = range.match(/^bytes=(\d*)-(\d*)$/);
      if (m) {
        const start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2] || 0));
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
        if (start >= 0 && start <= end && end < total) {
          res.writeHead(206, {
            ...commonHeaders,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(end - start + 1)
          });
          if (req.method === 'HEAD') { res.end(); return true; }
          pipeSafe(createReadStream(target, { start, end }));
          return true;
        }
      }
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    res.writeHead(200, { ...commonHeaders, 'Content-Length': String(total) });
    if (req.method === 'HEAD') { res.end(); return true; }
    pipeSafe(createReadStream(target));
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '无效的请求 URL。' }));
      return;
    }
    const route = url.pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const corsAllowed = applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(corsAllowed ? 204 : 403);
    res.end();
    return;
  }

  if (route === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'donote-sync-server', webAuthEnabled: !!(WEB_USER && WEB_AUTH_VERIFIER), uptimeSec: Math.round(process.uptime()) }));
    return;
  }

  if (route === '/api/auth/login' && req.method === 'POST') {
    const ip = clientIp(req);
    if (isLoginBlocked(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '1800' });
      res.end(JSON.stringify({ error: '登录失败次数过多，请 30 分钟后重试。' }));
      return;
    }
    if (!WEB_USER || !WEB_AUTH_VERIFIER) {
      res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '服务器尚未配置网页端账号（DONOTE_WEB_USER / DONOTE_WEB_AUTH_VERIFIER），请先配置或切换为令牌登录。' }));
      return;
    }
    try {
      const body = await jsonBody(req, 16 * 1024);
      const user = String(body.username || '').trim();
      const authHash = String(body.authHash || '').trim().toLowerCase();
      const clientType = normalizeClientType(body.clientType);
      const deviceId = String(body.deviceId || '').trim();
      const deviceName = String(body.deviceName || '').trim();
      const userOk = safeTokenEquals(user.toLowerCase(), WEB_USER.toLowerCase());
      const hashOk = /^[a-f0-9]{64}$/.test(authHash) && verifyWebAuthHash(authHash);
      if (!userOk || !hashOk) {
        noteLoginFail(ip);
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '账号或密码不正确。', code: 'BAD_CREDENTIALS' }));
        return;
      }
      loginFailures.delete(ip);
      const { sessionToken, expiresAt, ttlSeconds } = await issueSession({ username: WEB_USER, clientType, deviceId, deviceName });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, token: sessionToken, username: WEB_USER, clientType, expiresAt: new Date(expiresAt).toISOString(), ttlSeconds }));
    } catch (err) {
      res.writeHead(err.status || 400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || '登录请求无效。' }));
    }
    return;
  }

  if (route === '/api/auth/refresh' && req.method === 'POST') {
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (safeTokenEquals(token, SYNC_TOKEN)) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, clientType: 'token', expiresAt: null, ttlSeconds: 0 }));
      return;
    }
    const check = verifySession(token);
    if (!check.valid) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: check.reason === 'expired' ? '会话凭证已过期，请重新登录。' : '访问令牌无效或已失效。',
        code: check.reason === 'expired' ? 'SESSION_EXPIRED' : 'TOKEN_INVALID'
      }));
      return;
    }
    if (check.session.clientType === 'web') {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '网页端会话固定为 3 小时有效，过期后需重新登录。', code: 'WEB_REFRESH_DISABLED' }));
      return;
    }
    check.session.expiresAt = Date.now() + APP_SESSION_TTL_MS;
    check.session.lastSeenAt = Date.now();
    await persistSessionsNow();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      clientType: check.session.clientType,
      expiresAt: new Date(check.session.expiresAt).toISOString(),
      ttlSeconds: Math.round(APP_SESSION_TTL_MS / 1000)
    }));
    return;
  }

  if (route === '/api/auth/logout' && req.method === 'POST') {
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (token && authSessions.delete(sha256Hex(token))) {
      await persistSessionsNow().catch(() => {});
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (route.startsWith('/api/downloads/')) {
    if (await handleDownloadRoutes(req, res, url, route)) return;
  }

  if (route.startsWith('/api/sync/v1/')) {
    const ip = clientIp(req);
    if (isAuthBlocked(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '600' });
      res.end(JSON.stringify({ error: '鉴权失败次数过多，请 10 分钟后重试。' }));
      return;
    }
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!safeTokenEquals(token, SYNC_TOKEN)) {
      const check = verifySession(token);
      if (!check.valid) {
        noteAuthFail(ip);
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          error: check.reason === 'expired' ? '会话凭证已过期，请重新登录。' : '访问令牌无效或未提供。',
          code: check.reason === 'expired' ? 'SESSION_EXPIRED' : 'TOKEN_INVALID'
        }));
        return;
      }
    }
    authFailures.delete(ip);

    try {
      await handleSyncV1({
        req,
        res,
        url,
        route,
        who: { role: 'owner' },
        owner: () => {},
        fail,
        identifier,
        bounded,
        jsonBody,
        transact: store.transact,
        getState: store.getState,
        log: logEvent,
        syncStore,
        reply: (data, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(data));
        }
      });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(err.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
        if (!err.status) console.error('Sync storage/request failure', err.code || err.name);
        res.end(JSON.stringify({ error: err.status ? err.message : '同步服务内部错误，请稍后重试。' }));
      }
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'Not Found' }));
  } catch (err) {
    console.error('[DoNote Sync] Unhandled request error:', err?.message || err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '服务器内部错误。' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.requestTimeout = 2 * 60 * 60 * 1000;
server.headersTimeout = 60_000;
server.keepAliveTimeout = 65_000;

server.listen(PORT, HOST, () => {
  console.log(`[DoNote Sync] Listening on http://${HOST}:${PORT} | dataDir=${DATA_DIR}`);
});

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    server.close(async () => {
      try {
        await Promise.all([store.close(),persistSessionsNow()]);
        process.exit(0);
      } catch { console.error('Shutdown checkpoint failed'); process.exit(1); }
    });
    for (const clients of syncStore.subscribers.values()) for (const res of clients) res.end();
  });
}
