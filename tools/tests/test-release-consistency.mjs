/**
 * [INPUT]: 读取 docs/releases/runtime-lock.json、docs/releases/README.md、docs/HANDOFF.md 与 web/site 发布元数据。
 * [OUTPUT]: 校验最新正式版修订号（rN）与三段版本号在运行依赖锁文件、发布记录表、接手文档和官网元数据中严格一致。
 * [POS]: 发布元数据一致性门禁脚本，防止发版后文档、锁文件与官网下载页版本漂移（P1-9）。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const runtimeLock = JSON.parse(readFileSync(path.join(repoRoot, 'docs/releases/runtime-lock.json'), 'utf8'));
assert.equal(runtimeLock.version, '26.1121.0068', 'Base runtime archive version must stay locked to r122 (26.1121.0068)');
assert.match(runtimeLock.sha256 || '', /^[0-9a-f]{64}$/, 'Base runtime sha256 invalid');

const latest = runtimeLock.latestRelease;
assert.ok(latest && typeof latest === 'object', 'latestRelease missing in runtime-lock.json');
assert.match(latest.revision || '', /^r[1-9]\d*$/, 'latestRelease.revision invalid');
assert.match(latest.version || '', /^\d+\.\d+\.\d+$/, 'latestRelease.version invalid');
assert.equal(latest.archive, `DoNote-Windows-x64-${latest.revision}.zip`, 'latestRelease.archive mismatch');
assert.match(latest.sha256 || '', /^[0-9a-f]{64}$/, 'latestRelease.sha256 invalid');

const releasesReadme = readFileSync(path.join(repoRoot, 'docs/releases/README.md'), 'utf8');
const tableRowMatch = releasesReadme.match(/\|\s*(r\d+)\s*\|\s*(\d+\.\d+\.\d+)\s*\|/);
assert.ok(tableRowMatch, 'Could not find top release row in docs/releases/README.md');
assert.equal(
  tableRowMatch[1],
  latest.revision,
  `docs/releases/README.md top revision (${tableRowMatch[1]}) != runtime-lock.json latestRelease.revision (${latest.revision})`
);
assert.equal(
  tableRowMatch[2],
  latest.version,
  `docs/releases/README.md top version (${tableRowMatch[2]}) != runtime-lock.json latestRelease.version (${latest.version})`
);

const handoff = readFileSync(path.join(repoRoot, 'docs/HANDOFF.md'), 'utf8');
assert.ok(
  handoff.includes(`${latest.revision} / ${latest.version}`),
  `docs/HANDOFF.md must mention current latest release "${latest.revision} / ${latest.version}"`
);

const siteReleases = JSON.parse(readFileSync(path.join(repoRoot, 'web/site/releases.json'), 'utf8'));
assert.equal(
  siteReleases.latestTag,
  latest.revision,
  `web/site/releases.json latestTag (${siteReleases.latestTag}) != runtime-lock.json (${latest.revision}); run: node tools/sync-site-release.mjs`
);
assert.equal(
  siteReleases.latestVersion,
  latest.version,
  `web/site/releases.json latestVersion (${siteReleases.latestVersion}) != runtime-lock.json (${latest.version}); run: node tools/sync-site-release.mjs`
);
assert.match(siteReleases.latestDate || '', /^\d{4}-\d{2}-\d{2}$/, 'web/site/releases.json latestDate must be YYYY-MM-DD');
assert.ok(
  typeof siteReleases.latestSummary === 'string' && siteReleases.latestSummary.trim().length > 0,
  'web/site/releases.json latestSummary must be non-empty'
);
assert.notEqual(
  siteReleases.latestSummary.trim(),
  siteReleases.latestDate,
  'web/site/releases.json latestSummary must not equal latestDate'
);
assert.doesNotMatch(
  siteReleases.latestSummary.trim(),
  /^\d{4}-\d{2}-\d{2}$/,
  'web/site/releases.json latestSummary must describe the release, not a bare ISO date'
);
const siteHtml = readFileSync(path.join(repoRoot, 'web/site/index.html'), 'utf8');
assert.ok(
  siteHtml.includes(`/releases/tag/${latest.revision}`) && siteHtml.includes(`v${latest.version}`),
  `web/site/index.html fallback links must match ${latest.revision} (v${latest.version})`
);
const siteMainJs = readFileSync(path.join(repoRoot, 'web/site/scripts/main.js'), 'utf8');
assert.ok(
  siteMainJs.includes(`latestTag: '${latest.revision}'`) && siteMainJs.includes(`latestVersion: '${latest.version}'`),
  `web/site/scripts/main.js fallback releaseData must match ${latest.revision} (v${latest.version})`
);

console.log(`PASS release consistency: latestRelease=${latest.revision} (${latest.version}) [docs + web/site aligned]`);
