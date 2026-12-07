/**
 * [INPUT]: 读取编译产物 work/analog-notes/public/milkdown-engine.mjs 与 milkdown-engine.css。
 * [OUTPUT]: 验证 Milkdown Crepe 离线产物完整性、MIT 版权头、零远程 CDN @import 及核心导出函数签名。
 * [POS]: Milkdown 离线编译门禁测试。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const outJs = path.join(repoRoot, 'work/analog-notes/public/milkdown-engine.mjs');
const outCss = path.join(repoRoot, 'work/analog-notes/public/milkdown-engine.css');

assert.ok(existsSync(outJs), 'milkdown-engine.mjs must exist');
assert.ok(existsSync(outCss), 'milkdown-engine.css must exist');

const jsSize = statSync(outJs).size;
const cssSize = statSync(outCss).size;
assert.ok(jsSize > 500 * 1024, `milkdown-engine.mjs unexpectedly small: ${jsSize}`);
assert.ok(cssSize > 10 * 1024, `milkdown-engine.css unexpectedly small: ${cssSize}`);

const jsHead = readFileSync(outJs, 'utf8').slice(0, 600);
assert.match(jsHead, /MIT License/, 'milkdown-engine.mjs must preserve MIT license banner');
assert.match(jsHead, /Milkdown Crepe v7\.23\.1/, 'milkdown-engine.mjs must carry exact version banner');

const jsText = readFileSync(outJs, 'utf8');
assert.match(jsText, /createDoNoteMilkdownEditor/, 'must export createDoNoteMilkdownEditor');
assert.match(jsText, /MILKDOWN_CREPE_VERSION/, 'must export MILKDOWN_CREPE_VERSION');
assert.ok(!/https?:\/\/fonts\.googleapis\.com/i.test(jsText), 'bundle must not reference Google Fonts CDN');

const cssText = readFileSync(outCss, 'utf8');
assert.match(cssText.slice(0, 500), /MIT License/, 'milkdown-engine.css must preserve MIT license banner');
assert.ok(!/@import\s+url\(\s*['"]?https?:\/\//i.test(cssText), 'CSS must not contain remote @import URLs');
assert.ok(!/fonts\.googleapis\.com/i.test(cssText), 'CSS must not reference Google Fonts');

console.log(`PASS milkdown engine build check: js=${(jsSize / 1024).toFixed(1)}KB css=${(cssSize / 1024).toFixed(1)}KB`);
