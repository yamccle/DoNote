/**
 * [INPUT]: 读取 docs/releases/runtime-lock.json、docs/releases/README.md 与可选命令行参数（--summary/--prev-tag/--patch-size/--date）。
 * [OUTPUT]: 将最新正式版修订号（rN）与版本号同步写入 web/site/releases.json、web/site/index.html 与 web/site/scripts/main.js。
 * [POS]: tools/ 官网发布元数据自动联动工具，消除 Windows 发版后官网下载页版本滞后漂移。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const key = k.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = 'true';
    }
  }
  return out;
}

function dateFromVersion(version) {
  const m = String(version || '').match(/^(\d{2})\.(\d{2})(\d{2})\.\d+$/);
  if (!m) return '';
  const [, yy, mm, dd] = m;
  const mon = Number(mm);
  const day = Number(dd);
  if (mon < 1 || mon > 12 || day < 1 || day > 31) return '';
  return `20${yy}-${mm}-${dd}`;
}

function parseLatestReadmeRow(readmeText, revision) {
  const lines = String(readmeText || '').split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map(c => c.trim());
    if (cells.length < 4 || cells[0] !== revision) continue;
    const ver = cells[1];
    if (!/^\d+\.\d+\.\d+$/.test(ver)) continue;
    let isoDate = '';
    let rawSummary = '';
    if (cells.length >= 5) {
      isoDate = /^\d{4}-\d{2}-\d{2}$/.test(cells[3]) ? cells[3] : dateFromVersion(ver);
      rawSummary = cells.slice(4).join(' | ').trim();
    } else {
      isoDate = /^\d{4}-\d{2}-\d{2}$/.test(cells[2]) ? cells[2] : dateFromVersion(ver);
      rawSummary = cells[3].trim();
    }
    const cleanSummary = rawSummary.replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1').trim();
    const summary = cleanSummary && !/^\d{4}-\d{2}-\d{2}$/.test(cleanSummary) ? cleanSummary : '';
    return { version: ver, date: isoDate, summary };
  }
  return null;
}

function previousRevisionFromReadme(readmeText, revision) {
  const rows = [...readmeText.matchAll(/\|\s*(r\d+)\s*\|\s*(\d+\.\d+\.\d+)\s*\|/g)].map(m => m[1]);
  const idx = rows.indexOf(revision);
  return idx >= 0 && rows[idx + 1] ? rows[idx + 1] : '';
}

const args = parseArgs(process.argv.slice(2));
const lock = JSON.parse(readFileSync(path.join(repoRoot, 'docs/releases/runtime-lock.json'), 'utf8'));
const latest = lock.latestRelease;
if (!latest?.revision || !latest?.version) {
  throw new Error('docs/releases/runtime-lock.json 缺少 latestRelease.revision/version');
}

const readmeText = readFileSync(path.join(repoRoot, 'docs/releases/README.md'), 'utf8');
const readmeRow = parseLatestReadmeRow(readmeText, latest.revision);
const tag = latest.revision;
const version = latest.version;
const date = args.date || readmeRow?.date || new Date().toISOString().slice(0, 10);
const rawSummary = String(args.summary || readmeRow?.summary || `发布 ${tag} (v${version}) 正式版更新。`).trim();
if (!rawSummary || rawSummary === date || /^\d{4}-\d{2}-\d{2}$/.test(rawSummary)) {
  throw new Error(`无效的发布摘要（不能留空或为日期）：${rawSummary}`);
}
const summary = rawSummary.length > 220 ? rawSummary.slice(0, 219).trimEnd() + '…' : rawSummary;
const prevTag = args['prev-tag'] || previousRevisionFromReadme(readmeText, tag) || `r${Math.max(1, Number(tag.slice(1)) - 1)}`;
const patchSize = args['patch-size'] || '';
const releaseUrl = `https://github.com/yamccle/DoNote/releases/tag/${tag}`;

// 1. Update web/site/releases.json
const releasesPath = path.join(repoRoot, 'web/site/releases.json');
const releases = JSON.parse(readFileSync(releasesPath, 'utf8'));
releases.latestTag = tag;
releases.latestVersion = version;
releases.latestDate = date;
releases.latestSummary = summary;
releases.latestReleaseUrl = releaseUrl;
if (releases.assets?.installer) {
  releases.assets.installer.notes =
    `免管理员权限安装至用户目录，自动建快捷方式；安装后软件内点「检查在线更新」10 秒无损直达 v${version}。`;
}
if (releases.assets?.patch) {
  releases.assets.patch.name = `${prevTag} → ${tag} (v${version}) 增量补丁`;
  if (patchSize) releases.assets.patch.sizeLabel = patchSize;
  releases.assets.patch.url = releaseUrl;
  releases.assets.patch.notes =
    `已安装 ${releases.fullBaselineTag || 'r172'}–${prevTag} 可直接在「设置 → 存储与更新」一键 RSA-2048 验签热升级。`;
}
writeFileSync(releasesPath, JSON.stringify(releases, null, 2) + '\n', 'utf8');

// 2. Update web/site/index.html fallback copy
const indexPath = path.join(repoRoot, 'web/site/index.html');
let indexHtml = readFileSync(indexPath, 'utf8');
indexHtml = indexHtml.replace(
  /(<a id="footerPatchLink" href=")https:\/\/github\.com\/yamccle\/DoNote\/releases\/tag\/r\d+("[^>]*>)r\d+( 增量更新补丁<\/a>)/,
  `$1${releaseUrl}$2${tag}$3`
);
indexHtml = indexHtml.replace(
  /(<p id="dlModalSub" class="dl-modal-sub">[^<]*?一键升级至 v)[0-9]+\.[0-9]+\.[0-9]+(）<\/p>)/,
  `$1${version}$2`
);
indexHtml = indexHtml.replace(
  /(<a id="dlPatchLink" href=")https:\/\/github\.com\/yamccle\/DoNote\/releases\/tag\/r\d+("[^>]*>查看 )r\d+（v[0-9]+\.[0-9]+\.[0-9]+）(增量补丁 →<\/a>)/,
  `$1${releaseUrl}$2${tag}（v${version}）$3`
);
writeFileSync(indexPath, indexHtml, 'utf8');

// 3. Update web/site/scripts/main.js inline fallback object
const mainJsPath = path.join(repoRoot, 'web/site/scripts/main.js');
let mainJs = readFileSync(mainJsPath, 'utf8');
mainJs = mainJs
  .replace(/latestTag:\s*'r\d+'/, `latestTag: '${tag}'`)
  .replace(/latestVersion:\s*'[0-9]+\.[0-9]+\.[0-9]+'/, `latestVersion: '${version}'`)
  .replace(
    /latestReleaseUrl:\s*'https:\/\/github\.com\/yamccle\/DoNote\/releases\/tag\/r\d+'/,
    `latestReleaseUrl: '${releaseUrl}'`
  )
  .replace(
    /(10 秒无损直达 v)[0-9]+\.[0-9]+\.[0-9]+(。')/,
    `$1${version}$2`
  );
writeFileSync(mainJsPath, mainJs, 'utf8');

console.log(`Synced web/site release metadata -> ${tag} (v${version}, prev=${prevTag}, date=${date})`);
