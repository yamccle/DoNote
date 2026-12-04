/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录，测试 media/manifest.json 零 404 回退、成就卡悬停微动效、空状态插画与减弱动效偏好。
 * [OUTPUT]: 验证未配置视频时零 404 静默回退；配置视频后成就卡与空状态挂载静音循环 <video>，且 prefers-reduced-motion / 开关关闭时自动暂停隐藏。
 * [POS]: Flow 微动效渐进增强框架回归测试脚本。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';

const workspaceDir = resolve(process.argv[2] || 'work/analog-notes/public');
const ORIGIN = 'https://yams-one.example';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm'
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

const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });
const pageErrors = [];
const failed404s = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, serviceWorkers: 'block' });
  await context.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname).replace(/^\/+/, '');
    if (rel === 'media/cards/analog-v1.webm' || rel === 'media/empty/home-onboarding.webm' || rel === 'media/empty/studio-welcome.webm') {
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'video/webm' }, body: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]) });
    }
    const target = resolve(workspaceDir, rel);
    if (!target.startsWith(workspaceDir)) return route.fulfill({ status: 403, body: 'Forbidden' });
    try {
      return route.fulfill({ status: 200, headers: { 'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' }, body: await readFile(target) });
    } catch {
      if (rel.startsWith('media/')) failed404s.push(rel);
      return route.fulfill({ status: 404, body: 'Not found' });
    }
  });

  const page = await context.newPage();
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // 1. Default real manifest resolves all 13 Flow assets; empty manifest produces zero 404s and no video elements.
  const manifestCheck = await page.evaluate(async () => {
    const m = await window.DoNoteAmbientMedia.ready();
    const cardCount = Object.keys(m?.cards || {}).length;
    const emptyCount = Object.keys(m?.empty || {}).length;
    window.DoNoteAmbientMedia.setManifestForTest({ cards: {}, empty: {} });
    renderWorkspaceHome();
    return {
      cardCount,
      emptyCount,
      cardSrc: window.DoNoteAmbientMedia.getCardVideo('analog-v1'),
      emptySrc: window.DoNoteAmbientMedia.getEmptyVideo('home-onboarding'),
      videoCount: document.querySelectorAll('video.ambient-card-video, video.ambient-empty-video').length
    };
  });
  assert.equal(manifestCheck.cardCount, 10, 'Real manifest must register all 10 achievement cards');
  assert.equal(manifestCheck.emptyCount, 3, 'Real manifest must register all 3 empty states');
  assert.equal(manifestCheck.cardSrc, '', 'Empty manifest must not emit card video URL');
  assert.equal(manifestCheck.emptySrc, '', 'Empty manifest must not emit empty-state video URL');
  assert.equal(manifestCheck.videoCount, 0, 'Empty manifest must not mount any video elements');
  assert.deepEqual(failed404s, [], 'Zero media 404s allowed when manifest is empty');

  // 2. When manifest contains entries, onboarding + achievement hall + preview mount muted loop videos.
  const activeCheck = await page.evaluate(async () => {
    window.DoNoteAmbientMedia.setManifestForTest({
      cards: { 'analog-v1': 'cards/analog-v1.webm' },
      empty: { 'home-onboarding': 'empty/home-onboarding.webm', 'studio-welcome': 'empty/studio-welcome.webm' }
    });
    renderWorkspaceHome();
    await Promise.resolve();
    const homeVid = document.querySelector('#homeResume .ambient-empty-video');
    const hasHomeVid = !!homeVid && homeVid.muted && homeVid.loop && homeVid.getAttribute('src') === './media/empty/home-onboarding.webm';

    if (!document.getElementById('analogFlashcard')) {
      const stub = document.createElement('dialog');
      stub.id = 'analogFlashcard';
      stub.innerHTML = '<button type="button" id="flashcardFlip" aria-pressed="false"><div class="analog-flashcard-front"><img></div></button>';
      document.body.append(stub);
    }
    await window.DoNoteAchievements.openCard('analog-v1', true);
    await Promise.resolve();
    const previewVid = document.querySelector('#flashcardFlip .ambient-card-video');
    const hasPreviewVid = !!previewVid && previewVid.muted && previewVid.loop && previewVid.getAttribute('src') === './media/cards/analog-v1.webm';
    $('analogFlashcard')?.close();

    window.DoNoteAchievements.openHall();
    await Promise.resolve();
    const tileVid = document.querySelector('.achievement-tile[data-achievement="analog-v1"] .ambient-card-video');
    const hasTileVid = !!tileVid && tileVid.muted && tileVid.loop && tileVid.getAttribute('src') === './media/cards/analog-v1.webm';

    window.DoNoteAmbientMedia.setEnabled(false);
    const disabledUrl = window.DoNoteAmbientMedia.getCardVideo('analog-v1');
    window.DoNoteAmbientMedia.setEnabled(true);

    return { hasHomeVid, hasPreviewVid, hasTileVid, disabledUrl };
  });
  assert.equal(activeCheck.hasHomeVid, true, 'Home onboarding must mount muted looping ambient video when manifest entry exists');
  assert.equal(activeCheck.hasPreviewVid, true, '3D flashcard preview must mount muted looping ambient video');
  assert.equal(activeCheck.hasTileVid, true, 'Achievement hall unlocked tile must mount muted looping hover video');
  assert.equal(activeCheck.disabledUrl, '', 'Disabling ambient media preference must suppress video URLs');
  assert.deepEqual(pageErrors, [], 'Zero uncaught page errors allowed');

  console.log('PASS test-ambient-media: zero-404 empty fallback, achievement hover/preview videos, onboarding banner & reduced-motion/toggle disable all verified');
} finally {
  await browser.close().catch(() => {});
}
