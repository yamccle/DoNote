/**
 * [INPUT]: 读取工作台模板、应用资源、本地第三方库，以及 work/desktop/ 桌面壳层资源（CSP、设置面板、启动画与桌面扩展脚本）。
 * [OUTPUT]: 生成完整桌面 WebView2 工作台目录（默认注入完整桌面壳层，保证热更新与正式打包同源一致，绝不丢失 .desktop-host 单顶栏与设置面板）。
 * [POS]: 桌面工作台单一真相构建入口，供 work/desktop/build.ps1、热更新脚本与自动化测试统一调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapWorkspaceAssets, publicDir, readAsset } from './workspace-assets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '../../desktop');

const args = process.argv.slice(2);
const target = args.find(arg => !arg.startsWith('--'));
if (!target) throw new Error('Provide the destination workspace directory.');
const webOnly = args.includes('--web-only');
const versionIdx = args.indexOf('--version');
let releaseVersion = versionIdx >= 0 && args[versionIdx + 1] ? args[versionIdx + 1] : '';

const destination = path.resolve(target);
mkdirSync(destination, { recursive: true });

if (!releaseVersion) {
  try {
    const manifestPath = path.join(path.dirname(destination), 'release-manifest.json');
    if (existsSync(manifestPath)) {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) releaseVersion = parsed.version.trim();
    }
  } catch {}
}
if (!releaseVersion) releaseVersion = 'dev';

const files = new Set(['brand-logo.png', 'NotoSansSC.ttf', 'ppt-preview-engine.mjs', 'mindbraid-engine.mjs', 'mindbraid-engine.css', 'milkdown-engine.mjs', 'milkdown-engine.css']);
let html = mapWorkspaceAssets(readAsset('notebook.html', 'utf8'), (name, type, element) => {
  if (name === 'pdf-assets.js' && type === 'script') return '';
  files.add(name);
  return element;
});
const vendorDirectories = ['katex', 'ocr', 'pdfjs'];
for (const directory of vendorDirectories) {
  cpSync(path.join(publicDir, directory), path.join(destination, directory), { recursive: true });
}
const mediaDir = path.join(publicDir, 'media');
if (existsSync(mediaDir)) {
  cpSync(mediaDir, path.join(destination, 'media'), { recursive: true });
}
for (const name of files) {
  if (vendorDirectories.includes(name.split('/')[0])) continue;
  const output = path.join(destination, name);
  mkdirSync(path.dirname(output), { recursive: true });
  copyFileSync(path.join(publicDir, name), output);
}

// 旧 HTML 构建继续使用源码中的字符串。桌面构建只解包，不执行这些声明。
const embeddedPdf = readAsset('pdf-assets.js', 'utf8').trim().split(/\r?\n/);
for (const [binding, filename] of [['PDFJS_SOURCE', 'pdf.mjs'], ['PDFJS_WORKER_SOURCE', 'pdf.worker.mjs']]) {
  const prefix = 'const ' + binding + '=';
  const line = embeddedPdf.find(entry => entry.startsWith(prefix));
  if (!line?.endsWith(';')) throw new Error('Missing bundled PDF.js source: ' + binding);
  const source = JSON.parse(line.slice(prefix.length, -1));
  if (typeof source !== 'string' || !source.trim()) throw new Error('Invalid bundled PDF.js source: ' + binding);
  writeFileSync(path.join(destination, 'pdfjs', filename), source);
}

// ── 单一真相桌面壳层注入：确保热更新与正式打包永不剥离 desktop-settings.css / CSP / 桌面脚本 ──
if (!webOnly && existsSync(path.join(desktopDir, 'desktop-settings.html'))) {
  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'wasm-unsafe-eval\' https://themes.yams-one.example; style-src \'self\' \'unsafe-inline\' https://themes.yams-one.example; img-src \'self\' https://themes.yams-one.example data: blob: https:; media-src \'self\' https://themes.yams-one.example blob:; font-src \'self\' https://themes.yams-one.example data:; connect-src \'self\' https://themes.yams-one.example blob: data: https: http://127.0.0.1:* http://localhost:*; worker-src \'self\' blob:; frame-src \'self\' blob: data:; object-src \'none\'; base-uri \'none\'">';
  const headInject = cspMeta + '<link rel="stylesheet" href="startup-splash.css"><link rel="stylesheet" href="desktop-settings.css"><link rel="stylesheet" href="desktop-sync.css">';
  const settingsHtml = readFileSync(path.join(desktopDir, 'desktop-settings.html'), 'utf8').replaceAll('{{DONOTE_VERSION}}', releaseVersion);
  const desktopScripts = [
    'startup-wordmark.js',
    'startup-splash.js',
    'desktop-settings.js',
    'desktop-translation.js',
    'desktop-ai-hub.js',
    'desktop-large-backup.js',
    'desktop-cloud-backup.js',
    'folder-sync-merge.js',
    'folder-sync.js'
  ];
  const bodyInject = settingsHtml + desktopScripts.map(src => `<script src="${src}"></script>`).join('');
  const headPos = html.indexOf('</head>');
  if (headPos >= 0) html = html.slice(0, headPos) + headInject + html.slice(headPos);
  const bodyPos = html.lastIndexOf('</body>');
  if (bodyPos >= 0) html = html.slice(0, bodyPos) + bodyInject + html.slice(bodyPos);

  const desktopFiles = [
    'startup-splash.css',
    'desktop-settings.css',
    'desktop-sync.css',
    'analog-flashcard.png',
    ...desktopScripts
  ];
  for (const name of desktopFiles) {
    const srcPath = path.join(desktopDir, name);
    if (existsSync(srcPath)) copyFileSync(srcPath, path.join(destination, name));
  }
  const aiFace = path.join(desktopDir, 'ai-face.gif');
  if (existsSync(aiFace)) {
    const assetsDir = path.join(destination, 'assets');
    mkdirSync(assetsDir, { recursive: true });
    copyFileSync(aiFace, path.join(assetsDir, 'ai-face.gif'));
  }
}

writeFileSync(path.join(destination, 'index.html'), html);
console.log('Desktop workspace created: ' + destination + (webOnly ? ' (web-only)' : ' (desktop shell v' + releaseVersion + ')'));
