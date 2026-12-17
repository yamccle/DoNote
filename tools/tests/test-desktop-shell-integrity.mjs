/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录（或传 AUTO 自动用 build-desktop-workspace.mjs 现构建）与可选截图路径。
 * [OUTPUT]: 验证桌面工作区 index.html 必须包含完整桌面壳层注入（CSP、desktop-settings.css/html/js、AI/同步脚本），并在模拟 WebView2 宿主下于 classic 模式（含旧 spatial 偏好回退）断言 .topbar 严格隐藏（display:none 且高度为 0），彻底杜绝双层顶栏回归。
 * [POS]: 桌面端壳层完整性与单顶栏永久防回归门禁。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function loadPlaywright() {
  if (process.env.DONOTE_PLAYWRIGHT_MODULE) return require(resolve(process.env.DONOTE_PLAYWRIGHT_MODULE));
  try { return require('playwright'); }
  catch { return createRequire(join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright'); }
}

const { chromium } = loadPlaywright();
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8'
};

const argWs = process.argv[2] && process.argv[2] !== 'AUTO' ? resolve(process.argv[2]) : '';
const screenshotPath = process.argv[3] ? resolve(process.argv[3]) : null;
if (screenshotPath) await mkdir(resolve(screenshotPath, '..'), { recursive: true });

let workspaceDir = argWs;
let tempWorkspace = null;
if (!workspaceDir) {
  tempWorkspace = await mkdtemp(join(tmpdir(), 'donote-desktop-shell-'));
  execFileSync(process.execPath, [join(repoRoot, 'work/analog-notes/scripts/build-desktop-workspace.mjs'), tempWorkspace], {
    stdio: 'pipe'
  });
  workspaceDir = tempWorkspace;
}

try {
  // 1. 静态校验：index.html 必须包含完整桌面壳层，且所有桌面资产均已落盘
  const indexHtml = await readFile(join(workspaceDir, 'index.html'), 'utf8');
  for (const requiredToken of [
    'Content-Security-Policy',
    'startup-splash.css',
    'desktop-settings.css',
    'id="desktopSettings"',
    'desktop-settings.js',
    'desktop-translation.js',
    'desktop-ai-hub.js',
    'desktop-large-backup.js',
    'folder-sync.js'
  ]) {
    assert.ok(indexHtml.includes(requiredToken), `Desktop index.html missing required shell token: ${requiredToken}`);
  }
  for (const requiredFile of [
    'desktop-settings.css',
    'desktop-settings.js',
    'desktop-ai-hub.js',
    'startup-splash.css',
    'startup-splash.js',
    'mindbraid-engine.mjs',
    'mindbraid-engine.css'
  ]) {
    assert.ok(existsSync(join(workspaceDir, requiredFile)), `Desktop workspace missing file: ${requiredFile}`);
  }

  // 2. 动态校验：模拟 WebView2 宿主环境，验证 classic（及旧 spatial 偏好自动回退）下 Web .topbar 严格消失
  const browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--disable-features=LocalNetworkAccessChecks']
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' });
    await context.addInitScript(() => {
      window.chrome = window.chrome || {};
      window.chrome.webview = {
        postMessage() {},
        addEventListener() {},
        removeEventListener() {}
      };
    });
    await context.route(ORIGIN + '/**', async route => {
      const u = new URL(route.request().url());
      const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
      const target = resolve(workspaceDir, rel);
      if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
      try {
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' },
          body: await readFile(target)
        });
      } catch {
        await route.fulfill({ status: 404, body: 'Not found' });
      }
    });

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(ORIGIN + '/index.html');
    await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

    for (const styleMode of ['classic', 'spatial']) {
      await page.evaluate(mode => {
        window.DoNoteAppearance?.applyUiStyle?.(mode, false);
      }, styleMode);
      await page.waitForTimeout(150);
      const check = await page.evaluate(() => {
        const topbar = document.querySelector('.topbar');
        const cs = topbar ? getComputedStyle(topbar) : null;
        return {
          resolvedStyle: document.documentElement.dataset.uiStyle,
          hasDesktopHost: document.documentElement.classList.contains('desktop-host'),
          topbarDisplay: cs ? cs.display : 'missing',
          topbarHeight: topbar ? Math.round(topbar.getBoundingClientRect().height) : 0,
          hasSettingsPanel: Boolean(document.getElementById('desktopSettings')),
          hasRemovedSpatialSelect: Boolean(document.getElementById('desktopUiStyle')),
          workspaceTopVar: getComputedStyle(document.documentElement).getPropertyValue('--workspace-top').trim()
        };
      });
      assert.equal(check.resolvedStyle, 'classic', `[${styleMode}] spatial mode must cleanly fall back to classic`);
      assert.equal(check.hasRemovedSpatialSelect, false, `[${styleMode}] #desktopUiStyle spatial switcher must be removed`);
      assert.equal(check.hasDesktopHost, true, `[${styleMode}] html must have .desktop-host in WebView2`);
      assert.equal(check.topbarDisplay, 'none', `[${styleMode}] web .topbar must be display:none in desktop host`);
      assert.equal(check.topbarHeight, 0, `[${styleMode}] web .topbar height must be 0 in desktop host`);
      assert.equal(check.hasSettingsPanel, true, `[${styleMode}] #desktopSettings panel must exist`);
      assert.equal(check.workspaceTopVar, '0px', `[${styleMode}] --workspace-top must be 0px in desktop host`);
    }

    if (screenshotPath) {
      await page.evaluate(() => window.DoNoteAppearance?.applyUiStyle?.('classic', false));
      await page.waitForTimeout(150);
      await page.screenshot({ path: screenshotPath, fullPage: false });
    }

    assert.deepEqual(pageErrors, [], 'Expected 0 page errors in desktop host mode, got: ' + pageErrors.join('; '));
    console.log('PASS test-desktop-shell-integrity: desktop shell assets + classic single-topbar & spatial removal verified with 0 errors');
  } finally {
    await browser.close();
  }
} finally {
  if (tempWorkspace) await rm(tempWorkspace, { recursive: true, force: true });
}
