/**
 * [INPUT]: 读取仓库 themes/ 下的所有外置皮肤包清单、样式表与脚本，以及 docs/theme-pack-v1.schema.json。
 * [OUTPUT]: 对齐 C# ThemePackHost.cs 的 Schema v1 校验规则、离线 CSS 安全规范、布局防破坏红线（禁止覆盖 #workspaceRail fixed 定位、禁止 <12px 字号）并验证反向拦截用例。
 * [POS]: 外置皮肤生态自动化校验测试入口，供开发自检与发布门禁调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const themesDir = path.join(repoRoot, 'themes');
const schemaPath = path.join(repoRoot, 'docs', 'theme-pack-v1.schema.json');

const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const PREVIEW_RE = /^(?!\/)(?!.*\.\.)[^:]+\.(png|jpg|jpeg|webp|gif|svg)$/i;
const RESERVED_IDS = new Set(['default', 'warm', 'mist', 'sage', 'sand']);
const REMOTE_IMPORT_RE = /@import\s+(?:url\s*\(\s*)?['"]?\s*https?:\/\//i;
const SUB_12PX_RE = /font-size\s*:\s*([0-9]+(?:\.[0-9]+)?)px/gi;

export function validateThemePackDir(dirPath, folderName) {
  const errors = [];
  const manifestFile = path.join(dirPath, 'theme.json');
  if (!existsSync(manifestFile)) return ['缺少 theme.json'];
  if (statSync(manifestFile).size > 256 * 1024) errors.push('theme.json 超过 256 KB');

  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); }
  catch (err) { return ['theme.json 解析失败: ' + err.message]; }

  if (manifest.schemaVersion !== 1) errors.push('schemaVersion 必须为 1');
  if (!ID_RE.test(String(manifest.id || ''))) errors.push('id 格式无效');
  else if (RESERVED_IDS.has(manifest.id)) errors.push('id 占用内置保留名');
  else if (manifest.id !== folderName) errors.push(`id (${manifest.id}) 必须等于文件夹名 (${folderName})`);

  if (!manifest.name || typeof manifest.name !== 'string' || manifest.name.length > 60) errors.push('name 必填且 <= 60 字');
  if (!Array.isArray(manifest.styles) || manifest.styles.length === 0 || manifest.styles.length > 8) errors.push('styles 必须为 1–8 个 CSS 路径');

  const safeCheck = (rel, ext) => {
    if (typeof rel !== 'string' || !rel || rel.startsWith('/') || rel.includes('..') || rel.includes(':')) return false;
    if (ext && !rel.toLowerCase().endsWith(ext)) return false;
    const full = path.resolve(dirPath, rel);
    return full.startsWith(path.resolve(dirPath) + path.sep) && existsSync(full);
  };

  for (const cssRel of manifest.styles || []) {
    if (!safeCheck(cssRel, '.css')) { errors.push(`无效或缺失样式: ${cssRel}`); continue; }
    const css = readFileSync(path.join(dirPath, cssRel), 'utf8');
    if (REMOTE_IMPORT_RE.test(css)) errors.push(`禁止远程 @import: ${cssRel}`);
    let m;
    while ((m = SUB_12PX_RE.exec(css)) !== null) {
      if (Number(m[1]) < 12) errors.push(`禁止小于 12px 字号 (${m[0]}): ${cssRel}`);
    }
    if (/#workspaceRail\s*\{[^}]*position\s*:\s*(?:relative|static)/i.test(css)) {
      errors.push(`禁止覆写 #workspaceRail 的 fixed 定位: ${cssRel}`);
    }
    if (/\[data-(?:file|cat)-tone[^\]]*\][^{]*\{[^}]*(?:color|background)\s*:[^;]*!important/i.test(css)) {
      errors.push(`禁止用 !important 强行覆盖语义文件/栏目色标属性: ${cssRel}`);
    }
  }

  for (const jsRel of manifest.scripts || []) {
    if (!safeCheck(jsRel, '.js')) { errors.push(`无效或缺失脚本: ${jsRel}`); continue; }
    const code = readFileSync(path.join(dirPath, jsRel), 'utf8');
    try { new vm.Script(code, { filename: jsRel }); }
    catch (err) { errors.push(`脚本语法错误 (${jsRel}): ${err.message}`); }
    if (!code.includes('DoNoteThemeSDK')) errors.push(`脚本必须通过 DoNoteThemeSDK.register 注册: ${jsRel}`);
  }

  if (manifest.preview && (!PREVIEW_RE.test(manifest.preview) || !safeCheck(manifest.preview, null))) {
    errors.push(`preview 预览图路径或格式无效: ${manifest.preview}`);
  }
  if (manifest.swatch) {
    for (const field of ['primary', 'accent', 'surface']) {
      if (manifest.swatch[field] && !HEX_RE.test(manifest.swatch[field])) errors.push(`swatch.${field} 必须为 #RRGGBB`);
    }
  }
  if (manifest.chrome) {
    for (const mode of ['light', 'dark']) {
      const spec = manifest.chrome[mode];
      if (!spec) continue;
      for (const field of ['background', 'text', 'accent', 'divider']) {
        if (spec[field] && !HEX_RE.test(spec[field])) errors.push(`chrome.${mode}.${field} 必须为 #RRGGBB`);
      }
    }
  }
  if (Array.isArray(manifest.options)) {
    const allowedTypes = new Set(['toggle', 'select', 'range', 'color']);
    for (const opt of manifest.options) {
      if (!opt || !opt.key || !allowedTypes.has(opt.type)) errors.push(`无效的 option 配置: ${opt?.key || '(空)'}`);
      if (opt?.type === 'select' && (!Array.isArray(opt.choices) || opt.choices.length === 0)) errors.push(`select 选项缺少 choices: ${opt.key}`);
      if (opt?.type === 'color' && opt.default && !HEX_RE.test(opt.default)) errors.push(`color 默认值必须为 #RRGGBB: ${opt.key}`);
    }
  }
  return errors;
}

// 1. 验证机器可读 Schema JSON 与 SDK 文档路径一致性
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
assert.equal(schema.properties.schemaVersion.const, 1);
assert.deepEqual(schema.properties.options.items.properties.type.enum, ['toggle', 'select', 'range', 'color']);
assert.ok(schema.properties.preview.pattern.includes('gif'), 'schema preview pattern must match C# AllowedThemeExtensions (include gif)');
const themeSdkDoc = readFileSync(path.join(repoRoot, 'docs', 'THEME-SDK.md'), 'utf8');
assert.ok(themeSdkDoc.includes('设置 → 外观与阅读'), 'THEME-SDK.md must point to 外观与阅读 (not outdated 通用)');
assert.ok(!themeSdkDoc.includes('设置 → 通用 → 外置皮肤包'), 'THEME-SDK.md must not retain stale 通用 path');
assert.ok(themeSdkDoc.includes('data-color-coding'), 'THEME-SDK.md must document data-color-coding attribute');
assert.ok(themeSdkDoc.includes('--ft-pdf') && themeSdkDoc.includes('--cat-issue'), 'THEME-SDK.md must document --ft-* and --cat-* semantic tokens');

// 2. 验证仓库 themes/ 下所有官方皮肤包
assert.ok(existsSync(themesDir), 'themes/ directory must exist');
const packs = readdirSync(themesDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
assert.ok(packs.includes('pixel-guild'), 'official starter pack pixel-guild must exist');

for (const name of packs) {
  const errs = validateThemePackDir(path.join(themesDir, name), name);
  assert.deepEqual(errs, [], `Theme pack "${name}" failed validation:\n  ${errs.join('\n  ')}`);
}

// 3. 验证安全与卫生反向拦截用例
assert.ok(RESERVED_IDS.has('default'));
assert.ok(REMOTE_IMPORT_RE.test('@import url("https://evil.example/a.css");'));
assert.ok(!REMOTE_IMPORT_RE.test('@import "./local.css";'));
assert.ok(!ID_RE.test('../escape'));
assert.ok(!ID_RE.test('UpperCase'));
assert.ok(HEX_RE.test('#efe4cc'));
assert.ok(!HEX_RE.test('#fff'));

// 4. 验证外置皮肤脚本信任模型：禁止仅凭 pack.id 字符串自动放行，必须核对宿主官方哈希标志
const themePacksJs = readFileSync(path.join(repoRoot, 'work', 'analog-notes', 'public', 'theme-packs.js'), 'utf8');
assert.ok(!/pack\.id\s*===\s*['"]pixel-guild['"]/.test(themePacksJs), 'theme-packs.js must not auto-trust scripts by raw pack.id string');
assert.ok(themePacksJs.includes('pack.officialBundledVerified === true'), 'theme-packs.js must require host-verified officialBundledVerified flag');
const themeHostCs = readFileSync(path.join(repoRoot, 'work', 'desktop', 'ThemePackHost.cs'), 'utf8');
assert.ok(themeHostCs.includes('IsOfficialBundledScriptsMatch'), 'ThemePackHost.cs must verify bundled scripts SHA-256');
assert.ok(
  /SetVirtualHostNameToFolderMapping\s*\(\s*ThemesHost\s*,\s*ThemesRootPath\s*,\s*CoreWebView2HostResourceAccessKind\.Allow\s*\)/.test(themeHostCs),
  'ThemePackHost.cs must map ThemesHost with CoreWebView2HostResourceAccessKind.Allow so https://yams-one.example can load cross-origin theme CSS/JS/fonts'
);

// 5. 回归守卫：防止 drop 事件中在 await 之后读取已失效的 event.dataTransfer，导致拖入普通文件夹吞掉无反应
const dropTriageJs = readFileSync(path.join(repoRoot, 'work', 'analog-notes', 'public', 'file-drop-triage.js'), 'utf8');
assert.ok(
  dropTriageJs.includes('tryHandleDrop?.({ files: rawFiles, entries: rawEntries }'),
  'file-drop-triage.js must capture dataTransfer files & entries synchronously BEFORE await tryHandleDrop'
);
assert.ok(themePacksJs.includes('hasThemeManifestCandidate'), 'theme-packs.js must short-circuit non-theme directories via top-level theme.json check');

console.log(`PASS theme-packs gate: ${packs.length} pack(s) verified [${packs.join(', ')}], schema & security guards OK`);
