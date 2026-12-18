/**
 * [INPUT]: 解析命令行参数 <skin-id> [--name 名称] [--author 作者] [--with-script] [--out 目录] [--install 桌面Data路径]。
 * [OUTPUT]: 一键在 themes/<skin-id>/ 生成符合 Schema v1 的完整外置皮肤包骨架（含 theme.json、日夜 tokens.css、shell.css、可选 runtime.js 与 README.md），支持直接热安装到 Data\themes。
 * [POS]: 面向社区与个人皮肤创作者的零依赖脚手架工具，3 秒起步热调试新皮肤。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const RESERVED = new Set(['default', 'warm', 'mist', 'sage', 'sand']);

function parseArgs(argv) {
  const args = { id: '', name: '', author: 'Community Author', withScript: false, outDir: '', installRoot: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name' && argv[i + 1]) args.name = argv[++i];
    else if (a === '--author' && argv[i + 1]) args.author = argv[++i];
    else if (a === '--out' && argv[i + 1]) args.outDir = argv[++i];
    else if (a === '--with-script') args.withScript = true;
    else if (a === '--install') args.installRoot = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'H:/DoNote/Data/themes';
    else if (!a.startsWith('--') && !args.id) args.id = a.trim().toLowerCase();
  }
  return args;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.id || !ID_RE.test(opts.id) || RESERVED.has(opts.id)) {
  console.error('用法: node tools/create-theme-pack.mjs <skin-id> [--name "皮肤名"] [--author "作者"] [--with-script] [--install]');
  console.error('说明: <skin-id> 仅允许 2–40 位小写字母、数字和连字符，且不可占用 default/warm/mist/sage/sand。');
  process.exit(1);
}

const targetDir = opts.outDir ? path.resolve(opts.outDir, opts.id) : path.join(repoRoot, 'themes', opts.id);
if (existsSync(targetDir)) {
  console.error(`目标目录已存在：${targetDir}`);
  process.exit(1);
}

const displayName = opts.name || opts.id.replace(/(^|-)([a-z])/g, (_, p, c) => (p ? ' ' : '') + c.toUpperCase());
mkdirSync(path.join(targetDir, 'styles'), { recursive: true });

const manifest = {
  $schema: '../../docs/theme-pack-v1.schema.json',
  schemaVersion: 1,
  id: opts.id,
  name: displayName,
  version: '1.0.0',
  author: opts.author,
  description: `${displayName} 自定义外置皮肤包（基于 DoNote Theme Pack SDK v1 创建）`,
  minAppVersion: '26.1174.0',
  styles: ['styles/tokens.css', 'styles/shell.css'],
  ...(opts.withScript ? { scripts: ['runtime.js'] } : {}),
  swatch: { primary: '#3b6ea5', accent: '#d4a64a', surface: '#f6f8fb', shape: 'rounded' },
  chrome: {
    light: { background: '#eef2f7', text: '#17212b', accent: '#3b6ea5', divider: '#cfd8e3' },
    dark: { background: '#141a24', text: '#ebf0f6', accent: '#79b2ec', divider: '#2a3547' }
  },
  options: [
    { key: 'accentColor', type: 'color', label: '自定义主题强调色', desc: '实时调整按钮与高亮强调色', default: '#3b6ea5' },
    { key: 'cardRadius', type: 'range', label: '卡片圆角', desc: '调整工作台卡片圆角大小', min: 2, max: 18, step: 2, unit: 'px', default: 10 }
  ]
};

const tokensCss = `/**
 * [INPUT]: 依赖 html[data-theme-pack="${opts.id}"]、data-theme 与 Style Settings --tp-opt-* 变量。
 * [OUTPUT]: 定义 ${displayName} 日夜语义色板与圆角令牌。
 * [POS]: themes/${opts.id} 外置皮肤包令牌层。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
:root[data-theme-pack="${opts.id}"] {
  --dn-chrome-bg: #eef2f7;
  --paper: #f6f8fb;
  --bg: #f6f8fb;
  --surface: #ffffff;
  --surface-soft: #edf1f7;
  --surface-hover: #e2e8f0;
  --ink: #17212b;
  --text-soft: #334155;
  --muted: #5b6878;
  --line: #d4dce6;
  --strong: var(--tp-opt-accent-color, #3b6ea5);
  --accent: var(--tp-opt-accent-color, #3b6ea5);
  --on-strong: #ffffff;
  --radius-card: var(--tp-opt-card-radius, 10px);
  /* 可选（SDK v1.2）：按需微调文件类型与栏目语义色（须同时提供深色配对且满足 WCAG AA >= 4.5:1） */
  /* --ft-pdf: #dc3545; --ft-pdf-fg: #b92b3a; --cat-issue: #d45240; --cat-issue-fg: #b53f2f; */
}
:root[data-theme="dark"][data-theme-pack="${opts.id}"] {
  --dn-chrome-bg: #141a24;
  --paper: #10151e;
  --bg: #10151e;
  --surface: #18202c;
  --surface-soft: #202a3a;
  --surface-hover: #29364a;
  --ink: #ebf0f6;
  --text-soft: #cbd5e1;
  --muted: #94a3b8;
  --line: #2d3a4e;
  --strong: var(--tp-opt-accent-color, #79b2ec);
  --accent: var(--tp-opt-accent-color, #79b2ec);
  --on-strong: #0d141e;
  /* --ft-pdf: #f26b7a; --ft-pdf-fg: #f68692; --cat-issue: #e87666; --cat-issue-fg: #f29285; */
}
`;

const shellCss = `/**
 * [INPUT]: 依赖 styles/tokens.css 与 html[data-theme-pack="${opts.id}"]。
 * [OUTPUT]: 定义 ${displayName} 外壳卡片与控件精修样式（切勿覆写 #workspaceRail 的 fixed 定位）。
 * [POS]: themes/${opts.id} 外置皮肤包外壳样式层。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
:root[data-theme-pack="${opts.id}"] .box,
:root[data-theme-pack="${opts.id}"] #homeResume,
:root[data-theme-pack="${opts.id}"] #homePlans {
  border-radius: var(--radius-card);
  border-color: var(--line);
}
`;

writeFileSync(path.join(targetDir, 'theme.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
writeFileSync(path.join(targetDir, 'styles', 'tokens.css'), tokensCss, 'utf8');
writeFileSync(path.join(targetDir, 'styles', 'shell.css'), shellCss, 'utf8');
if (opts.withScript) {
  const runtimeJs = `/**
 * [INPUT]: 通过 window.DoNoteThemeSDK.register('${opts.id}', hooks) 接入宿主生命周期。
 * [OUTPUT]: ${displayName} 自定义交互扩展，卸载时经 ctx.onCleanup 零残留清理。
 * [POS]: themes/${opts.id} 外置皮肤包可选脚本。
 * [PROTOCOL]: Update this header on change, then check docs/THEME-SDK.md
 */
'use strict';

window.DoNoteThemeSDK?.register('${opts.id}', {
  mount(ctx) {
    const onPref = e => { if (e.detail?.themeId === ctx.id) { /* 响应参数变化 */ } };
    window.addEventListener('donote-theme-pack-pref', onPref);
    ctx.onCleanup(() => window.removeEventListener('donote-theme-pack-pref', onPref));
  }
});
`;
  writeFileSync(path.join(targetDir, 'runtime.js'), runtimeJs, 'utf8');
}
writeFileSync(
  path.join(targetDir, 'README.md'),
  `# ${displayName}\n\n- 皮肤编号：\`${opts.id}\`\n- 安装方式：将本文件夹拖入 DoNote「设置 → 外观与阅读 → 外置皮肤包」即可热更新使用。\n- 规范文档：参见 \`docs/THEME-SDK.md\`。\n`,
  'utf8'
);

console.log(`Created theme pack: ${targetDir}`);
if (opts.installRoot) {
  const installTarget = path.join(path.resolve(opts.installRoot), opts.id);
  mkdirSync(path.dirname(installTarget), { recursive: true });
  cpSync(targetDir, installTarget, { recursive: true, force: true });
  console.log(`Installed to live Data\\themes: ${installTarget}`);
}
