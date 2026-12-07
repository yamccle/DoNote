/**
 * [INPUT]: 动态导入构建产物 work/analog-notes/public/mindbraid-engine.mjs 并检查 mindbraid-engine.css 与 MIT 版权声明。
 * [OUTPUT]: 验证 MindBraid 离线 ESM 引擎的导出契约、模板列表、示例文档、导入解析与路径迁移逻辑。
 * [POS]: Task 1 与 Task 2 的快速离线契约单测，供开发与回归门禁调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const enginePath = path.join(repoRoot, 'work/analog-notes/public/mindbraid-engine.mjs');
const cssPath = path.join(repoRoot, 'work/analog-notes/public/mindbraid-engine.css');

assert.ok(existsSync(enginePath), `Missing built MindBraid engine: ${enginePath}`);
assert.ok(existsSync(cssPath), `Missing built MindBraid CSS: ${cssPath}`);

const engineText = readFileSync(enginePath, 'utf8');
assert.ok(engineText.includes('MindBraid is licensed under the MIT License'), 'Engine bundle must preserve MindBraid MIT banner');
assert.ok(engineText.includes('fflate'), 'Engine bundle must preserve fflate third-party notice');

const cssText = readFileSync(cssPath, 'utf8');
assert.ok(cssText.includes('.obmind-'), 'CSS bundle must include .obmind-* selectors');

const mod = await import(pathToFileURL(enginePath).href);
for (const fn of [
  'createMindBraidSession',
  'listMindBraidTemplates',
  'createDemoMarkdown',
  'previewMindMapImportFile',
  'migrateMindBraidStorePaths'
]) {
  assert.equal(typeof mod[fn], 'function', `Expected export ${fn} to be a function`);
}

const templatesZh = mod.listMindBraidTemplates('zh-CN');
assert.ok(Array.isArray(templatesZh) && templatesZh.length >= 3, 'Expected >= 3 zh-CN templates');
for (const tpl of templatesZh) {
  assert.ok(typeof tpl.id === 'string' && tpl.id.length > 0, 'Template id required');
  assert.ok(typeof tpl.title === 'string' && tpl.title.length > 0, 'Template title required');
  assert.ok(typeof tpl.markdown === 'string' && tpl.markdown.includes('# '), 'Template markdown required');
}

const demoMd = mod.createDemoMarkdown('zh-CN');
assert.ok(typeof demoMd === 'string' && demoMd.includes('# '), 'Demo markdown must include heading');

const preview = mod.previewMindMapImportFile(
  'sample.md',
  new TextEncoder().encode('# 根主题\n- 分支A\n  - 子项1\n- 分支B\n')
);
assert.ok(preview.nodeCount >= 4, `Expected >= 4 nodes, got ${preview.nodeCount}`);
assert.ok(preview.markdown.includes('分支A'), 'Preview markdown must preserve topic text');

const migrated = mod.migrateMindBraidStorePaths(
  {
    version: 3,
    documentAnnotations: {
      'att:rec1:old-file': { version: 2, updatedAt: 1, collapsedNodeIds: [], presentation: {} },
      'rec:other': { version: 2, updatedAt: 1, collapsedNodeIds: [], presentation: {} }
    },
    authoredDecks: {
      version: 1,
      documents: {
        'att:rec1:old-file': { revision: 1, decks: [{ id: 'd1', title: 'Deck 1', slides: [] }] }
      }
    }
  },
  { 'att:rec1:old-file': 'att:rec1:new-file' }
);
assert.ok(migrated.documentAnnotations['att:rec1:new-file'], 'Annotation path must be migrated');
assert.equal(migrated.documentAnnotations['att:rec1:old-file'], undefined, 'Old annotation path must be removed');
assert.ok(migrated.documentAnnotations['rec:other'], 'Unrelated annotation must be preserved');
assert.ok(migrated.authoredDecks.documents['att:rec1:new-file'], 'Authored deck path must be migrated');
assert.equal(migrated.authoredDecks.documents['att:rec1:old-file'], undefined, 'Old authored deck path must be removed');

// Task 2: Verify DoNoteMindBraidHost backup UUID remap works synchronously without loading ESM engine
const hostPath = path.join(repoRoot, 'work/analog-notes/public/mindbraid-host.js');
assert.ok(existsSync(hostPath), `Missing MindBraid host adapter: ${hostPath}`);
const { default: vm } = await import('node:vm');
const sandbox = { window: {}, document: {}, location: { protocol: 'http:' }, console, structuredClone };
vm.runInNewContext(readFileSync(hostPath, 'utf8'), sandbox, { filename: 'mindbraid-host.js' });
assert.equal(typeof sandbox.window.DoNoteMindBraidHost?.mergeFromBackup, 'function', 'mergeFromBackup must be exposed');
const targetProfile = { mindBraidStore: null };
const backupSource = {
  mindBraidStore: {
    version: 3,
    annotations: { version: 2, documents: { 'att:rec-a:old-uuid-1': { path: 'att:rec-a:old-uuid-1', collapsedNodeIds: ['n1'] } } },
    deckStore: { version: 1, documents: { 'att:rec-a:old-uuid-1': { revision: 1, decks: [{ id: 'd1', title: 'S1', slides: [] }] } } }
  }
};
sandbox.window.DoNoteMindBraidHost.mergeFromBackup(targetProfile, backupSource, [
  { note: { id: 'rec-a' }, attachmentIds: new Map([['old-uuid-1', 'new-uuid-9']]) }
]);
assert.ok(targetProfile.mindBraidStore?.annotations?.documents?.['att:rec-a:new-uuid-9'], 'Backup remap must migrate annotations key');
assert.equal(targetProfile.mindBraidStore?.annotations?.documents?.['att:rec-a:old-uuid-1'], undefined, 'Old annotations key must be removed');
assert.ok(targetProfile.mindBraidStore?.deckStore?.documents?.['att:rec-a:new-uuid-9'], 'Backup remap must migrate deckStore key');

// Review Fix #4 RED test: skip unmapped duplicate records and merge presentationLibrary + documentAnnotations
const existingProfile = {
  mindBraidStore: {
    version: 3,
    annotations: { version: 2, documents: { 'att:rec-dup:live-id': { path: 'att:rec-dup:live-id', collapsedNodeIds: ['keep-me'] } } },
    presentationLibrary: { version: 1, styles: [{ id: 'custom-a', label: 'A' }], palettes: [] }
  }
};
const secondBackup = {
  mindBraidStore: {
    version: 3,
    annotations: {
      version: 2,
      documents: {
        'att:rec-dup:live-id': { path: 'att:rec-dup:live-id', collapsedNodeIds: ['should-not-overwrite'] },
        'att:rec-dup:stale-id': { path: 'att:rec-dup:stale-id', collapsedNodeIds: ['dangling'] },
        'att:rec-new:old-new': { path: 'att:rec-new:old-new', collapsedNodeIds: ['n2'] }
      }
    },
    presentationLibrary: { version: 1, styles: [{ id: 'custom-b', label: 'B' }], palettes: [{ id: 'pal-b', label: 'PB' }] }
  }
};
sandbox.window.DoNoteMindBraidHost.mergeFromBackup(existingProfile, secondBackup, [
  { note: { id: 'rec-new' }, attachmentIds: new Map([['old-new', 'new-uuid-2']]) }
]);
assert.deepEqual(
  existingProfile.mindBraidStore.annotations.documents['att:rec-dup:live-id'].collapsedNodeIds,
  ['keep-me'],
  'Skipped duplicate record must NOT overwrite existing annotation'
);
assert.equal(
  existingProfile.mindBraidStore.annotations.documents['att:rec-dup:stale-id'],
  undefined,
  'Skipped duplicate record must NOT leak dangling annotation key'
);
assert.ok(
  existingProfile.mindBraidStore.annotations.documents['att:rec-new:new-uuid-2'],
  'Newly imported record annotation must be migrated'
);
assert.equal(
  existingProfile.mindBraidStore.presentationLibrary.styles.length,
  2,
  'Custom styles in presentationLibrary must merge when target already has presentationLibrary'
);

console.log('PASS test-mindbraid-engine-build: 5 exports, MIT banner, templates=' + templatesZh.length + ', import + store path migration + host backup remap verified');
