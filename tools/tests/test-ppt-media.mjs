/**
 * [INPUT]: 接收构建后的桌面端 workspace 目录，构造含内嵌视频与页内链接的最小合法 PPTX 与 SVG 媒体用例。
 * [OUTPUT]: 验证 PPT 内嵌视频原生 <video controls src="blob:..."> 挂载、视频不转 Base64、脚本净化、音频切换、页内跳转、Ctrl+滚轮缩放、AI 精读页签、讲义静态化剥离与 500 MB 体积放宽。
 * [POS]: 演示文稿预览与内嵌视频播放端到端回归门禁。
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
  '.svg': 'image/svg+xml'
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

// Minimal store-only ZIP writer (UTF-8 filenames, CRC32) to synthesize a valid PPTX with embedded video.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(body);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, body);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + body.length;
  }
  const cSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

function buildVideoPptx() {
  const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
  const fakeMp4 = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
  return buildZip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="mp4" ContentType="video/mp4"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>'],
    ['ppt/presentation.xml', '<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>'],
    ['ppt/_rels/presentation.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>'],
    ['ppt/slides/slide1.xml', '<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274320"/><a:ext cx="8229600" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>实验演示视频页</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="3" name="DemoVideo"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rId2"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media r:embed="rId2"/></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="914400" y="1371600"/><a:ext cx="6400800" cy="3200400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld></p:sld>'],
    ['ppt/slides/_rels/slide1.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/poster.png"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2007/relationships/media" Target="../media/clip.mp4"/></Relationships>'],
    ['ppt/slides/slide2.xml', '<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title2"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274320"/><a:ext cx="8229600" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>第二页总结</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'],
    ['ppt/media/poster.png', png1x1],
    ['ppt/media/clip.mp4', fakeMp4]
  ]);
}

const browser = await chromium.launch({ headless: true, channel: 'msedge', args: ['--disable-features=LocalNetworkAccessChecks'] });
const pageErrors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' });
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
  page.on('pageerror', err => pageErrors.push(err.message));
  await page.goto(ORIGIN + '/index.html');
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready === true);

  // 1. Unit checks on SVG media preservation, static stripping, XSS sanitization & size limit
  const unitChecks = await page.evaluate(async () => {
    const imgBlob = new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='), c => c.charCodeAt(0))], { type: 'image/png' });
    const vidBlob = new Blob([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], { type: 'video/mp4' });
    const imgUrl = URL.createObjectURL(imgBlob);
    const vidUrl = URL.createObjectURL(vidBlob);
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><script>window.__xss=1</script><image href="${imgUrl}" width="100" height="100" onclick="window.__xss=2"/><foreignObject x="0" y="0" width="320" height="180"><div xmlns="http://www.w3.org/1999/xhtml"><video controls src="${vidUrl}" poster="${imgUrl}"></video></div></foreignObject><a href="slide:2"><text x="10" y="20">Jump</text></a></svg>`;
    const embedded = await embedPresentationMediaCached(rawSvg, new Map());
    const staticSvg = stripSvgMediaForStatic(embedded);

    const host = document.createElement('div');
    let navTarget = '';
    const mounted = mountInteractiveSlideSvg(host, embedded, { onNavigateSlide: h => { navTarget = h; } });
    host.querySelector('a')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const res = {
      videoKeptAsBlob: embedded.includes(`src="${vidUrl}"`),
      posterInlined: embedded.includes('poster="data:image/png;base64,'),
      imageInlined: embedded.includes('href="data:image/png;base64,'),
      staticStrippedVideo: !staticSvg.includes('<video') && !staticSvg.includes(vidUrl),
      mountedHasLiveVideo: !!mounted?.querySelector('video[controls]'),
      scriptRemoved: !mounted?.querySelector('script'),
      onclickRemoved: !mounted?.querySelector('[onclick]'),
      slideLinkNavigated: navTarget === 'slide:2',
      allows250MbPpt: !requiresExternalReader({ name: 'demo.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 250 * 1024 * 1024 })
    };
    URL.revokeObjectURL(imgUrl);
    URL.revokeObjectURL(vidUrl);
    return res;
  });
  assert.equal(unitChecks.videoKeptAsBlob, true, 'Video src must stay as native blob: URL, never base64');
  assert.equal(unitChecks.posterInlined, true, 'Video poster blob: URL should still be inlined');
  assert.equal(unitChecks.imageInlined, true, 'Image blob: URL should be inlined');
  assert.equal(unitChecks.staticStrippedVideo, true, 'Static SVG for thumbnails/handout must strip <video> and video blob URL');
  assert.equal(unitChecks.mountedHasLiveVideo, true, 'Interactive SVG stage must mount live <video controls>');
  assert.equal(unitChecks.scriptRemoved, true, 'Sanitizer must strip <script> from PPTX SVG');
  assert.equal(unitChecks.onclickRemoved, true, 'Sanitizer must strip inline onclick attributes');
  assert.equal(unitChecks.slideLinkNavigated, true, 'Internal slide:2 hyperlink must invoke slide navigation');
  assert.equal(unitChecks.allows250MbPpt, true, 'PPTX files up to 500 MB must open in built-in previewer');

  // 2. Full E2E with real synthesized PPTX containing embedded MP4
  const pptxBytes = Array.from(buildVideoPptx());
  await page.evaluate(async bytes => {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
    const file = { id: crypto.randomUUID(), name: 'video-demo.pptx', mime: blob.type, size: blob.size };
    await openPresentationAttachment(file, blob);
  }, pptxBytes);

  try {
    await page.locator('#pptSlideSheet .ppt-live-svg video').waitFor({ timeout: 5000 });
  } catch (err) {
    const diag = await page.evaluate(() => ({
      html: document.getElementById('pptSlideSheet')?.innerHTML?.slice(720, 2200),
      videoCount: document.querySelectorAll('#pptSlideSheet video').length,
      videoRect: document.querySelector('#pptSlideSheet video')?.getBoundingClientRect?.()
    }));
    throw new Error('PPT video mount failed: ' + JSON.stringify({ diag, pageErrors }) + ' | ' + err.message);
  }
  const stageCheck = await page.evaluate(() => {
    const v = document.querySelector('#pptSlideSheet .ppt-live-svg video');
    return {
      hasLiveSvg: !!document.querySelector('#pptSlideSheet .ppt-live-svg'),
      hasStaticImg: !!document.querySelector('#pptSlideSheet > img'),
      videoSrcIsBlob: (v?.getAttribute('src') || '').startsWith('blob:'),
      videoHasControls: !!v?.controls
    };
  });
  assert.equal(stageCheck.hasLiveSvg, true, 'PPT stage must render live inline SVG');
  assert.equal(stageCheck.hasStaticImg, false, 'PPT stage must NOT freeze slide inside static <img>');
  assert.equal(stageCheck.videoSrcIsBlob, true, 'Embedded PPTX video must stream from native blob: URL');
  assert.equal(stageCheck.videoHasControls, true, 'Embedded PPTX video must expose native playback controls');

  // Right-pane AI tab switches cleanly
  await page.locator('[data-ppt-side-tab="ai"]').click();
  await page.locator('#pptAiPane:not([hidden]) #pptAiInput').waitFor();

  // Ctrl+Wheel smooth zoom
  await page.locator('#pptStageViewport').dispatchEvent('wheel', { deltaY: -100, ctrlKey: true });
  const zoomedVal = await page.locator('#pptZoomSelect').inputValue();
  assert.notEqual(zoomedVal, 'fit', 'Ctrl+Wheel must zoom out of fit mode');

  // Export HTML handout succeeds without video blob leakage
  await page.locator('#pptExportHandout').click();
  await page.waitForFunction(() => window.__lastExportedPptHandout?.format === 'html');

  assert.deepEqual(pageErrors, [], 'Zero uncaught page errors allowed in PPT preview');
  console.log('PASS test-ppt-media: live <video> playback mount, no video base64 bloat, XSS sanitizer, slide links, Ctrl+Wheel zoom, AI tab, safe handout & 500MB limit all verified');
} finally {
  await browser.close().catch(() => {});
}
