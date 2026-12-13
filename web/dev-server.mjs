/**
 * [INPUT]: 读取 web/site/ 与 web/app/ 静态文件目录，接收可选环境变量 SITE_PORT、APP_PORT。
 * [OUTPUT]: 启动零依赖双端口本地预览服务（4173 预览 donote.top 官网，4174 预览 app.donote.top 网页端）。
 * [POS]: web/ 本地开发与备案前视觉联调预览入口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.join(__dirname, 'site');
const APP_DIR = path.join(__dirname, 'app');
const SITE_PORT = Number(process.env.SITE_PORT || 4173);
const APP_PORT = Number(process.env.APP_PORT || 4174);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function createStaticServer(rootDir, label, spaFallback = false) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      const target = path.resolve(rootDir, rel);
      if (!target.startsWith(rootDir)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let filePath = target;
      try {
        const stat = await fs.stat(filePath);
        if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
      } catch {
        if (spaFallback) {
          filePath = path.join(rootDir, 'index.html');
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(`Not Found (${label})`);
          return;
        }
      }

      const data = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message || err));
    }
  });
}

const siteServer = createStaticServer(SITE_DIR, 'donote.top', false);
siteServer.listen(SITE_PORT, '127.0.0.1', () => {
  console.log(`[DoNote Web] donote.top  -> http://127.0.0.1:${SITE_PORT}`);
});

const appServer = createStaticServer(APP_DIR, 'app.donote.top', true);
appServer.listen(APP_PORT, '127.0.0.1', () => {
  console.log(`[DoNote Web] app.donote  -> http://127.0.0.1:${APP_PORT}`);
});
