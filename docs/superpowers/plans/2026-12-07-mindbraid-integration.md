# DoNote × MindBraid 双引擎融合与互通实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将开源项目 `Soren-ac/MindBraid` (`v0.1.12`, MIT) 以零功能阉割、全离线、严格 CSP 合规的方式本地嵌入 DoNote，实现「知识脉络」三视图（思维树 / 关系图 / MD 导图）与 `md-preview.js` 全屏阅读器一键往返切换及数据双向互通。

**Architecture:** 裁剪 MindBraid 纯 TS 源码子集到 `work/analog-notes/vendor/mindbraid/`，通过薄 Obsidian 浏览器 shim + `donote-engine-entry.ts` 由 `esbuild` 静态编译出懒加载 ES 模块 `mindbraid-engine.mjs` 与作用域 CSS `mindbraid-engine.css`；在 DoNote 侧新增 `mindbraid-host.js`（文档读写、防 `bodyHtml` 覆盖、双链跳转、KaTeX/hljs、备份重映射）与 `mindbraid-ui.js` / `mindbraid-host.css`（顶栏、主题/语言同步、Esc 隔离），并薄钩接入 `knowledge-tree-*` 与 `md-preview.js`。

**Tech Stack:** TypeScript 5.8 + esbuild + fflate (已安装在 `work/analog-notes/node_modules`)、DoNote 经典脚本 + ESM 懒加载、KaTeX + highlight.js、Node.js + Playwright 自动化验证。

**Spec:** [2026-12-07-mindbraid-integration-design.md](file:///H:/WorkSpace/DoNote_work/docs/superpowers/specs/2026-12-07-mindbraid-integration-design.md)

## Global Constraints

- **开源合规**：产物顶部必须保留 `Soren-ac`（MindBraid）与 `Arjun Barrett`（`fflate`）完整 MIT 版权头，并登记至 `docs/releases/THIRD_PARTY_NOTICES.md`。
- **代码体量与文档**：所有自研 `.js`/`.mjs`/`.css` 文件严格 `<= 800` 行，顶部具 GEB L3 `[INPUT]/[OUTPUT]/[POS]` 文件头，变更后同步对应 `AGENTS.md`（特别注意 `md-preview.js` 当前已有 779 行、`knowledge-tree-ui.js` 已有 789 行，新增逻辑必须下沉至 `mindbraid-ui.js` / `mindbraid-host.js`）。
- **CSP 与 CSS**：零内联 `<script>`、零内联事件属性、零 `eval`/`new Function`、零外网 CDN 请求；自研 CSS 字号全部 `>= 12px`。
- **运行时锁定与数据安全**：严禁修改 `docs/releases/runtime-lock.json`（锁定 `r122`）；严禁修改 `H:\DoNote\Data`；新建/导入/提取记录必须使用 `type: 'paper'`（符合 `core.js:179` 校验）。
- **设计基线**：以 `classic` 为第一性视觉基准，兼容 `spatial`、5 套配色、亮暗双模式与 `DoNoteI18n` 中英文。

## Review Focus

1. **`Esc` 分层冲突**：在 `#knowledgeTreeDialog` 或 `#reader` 内的 MindBraid 处于节点行内编辑、搜索下拉或 Quick Presentation / Deck 放映态时按 `Esc`，必须仅退出 MindBraid 内部态，绝不关闭外层 DoNote `<dialog>`（由 Task 3 与 Task 6 覆盖）。
2. **富文本记录零损保护**：打开无 `.md` 附件但含 `bodyHtml`（行内图片 / 站内链接）的普通笔记时，必须保持只读并保护原 `bodyHtml` 完好；仅点击「生成关联 `.md` 导图副本以编辑」才附加新 `.md` 附件（由 Task 2 与 Task 6 覆盖）。
3. **编辑态往返零脏覆盖**：在 `md-preview.js` 分栏编辑有未保存修改（`state.dirty === true`）时点击「思维导图」，必须先确认保存落盘再切换；在 MindBraid 编辑后切回「阅读/分栏编辑」，必须立即呈现更新后的 Markdown（由 Task 5 与 Task 6 覆盖）。
4. **备份恢复附件 UUID 重映射**：`notebook-v2.js` 的 `stageBackupRecords()` 恢复时会重生成附件 UUID，必须同步迁移 `profile.mindBraidStore` 中的 `att:<recordId>:<oldFileId>` 键，防止恢复后导图样式与演说 Deck 失联（由 Task 2 与 Task 6 覆盖）。
5. **非阻塞懒加载与 `file://` 降级**：页面首屏加载不得预先下载/解析 `mindbraid-engine.mjs`；在单文件离线 `file://` 环境下点击导图入口必须给出清晰提示而不抛未捕获异常（由 Task 2 与 Task 6 覆盖）。

---

## File Structure Map

- **Vendor & Build**
  - Create: `work/analog-notes/vendor/mindbraid/`（裁剪自上游 `v0.1.12` 的 `src/`、`styles.css`、`LICENSE`、`THIRD_PARTY_NOTICES.md`）
  - Create: `work/analog-notes/scripts/mindbraid/obsidian-browser-shim.ts`（`<= 260` 行）
  - Create: `work/analog-notes/scripts/mindbraid/donote-engine-entry.ts`（`<= 650` 行）
  - Create: `work/analog-notes/scripts/build-mindbraid.mjs`（`<= 140` 行）
  - Generated Vendor Artifacts: `work/analog-notes/public/mindbraid-engine.mjs`、`work/analog-notes/public/mindbraid-engine.css`
  - Create: `docs/releases/THIRD_PARTY_NOTICES.md`
  - Modify: `tools/tests/test-static-gate.mjs`（登记 `VENDOR_DIRS` 与 `VENDOR_PUBLIC_FILES`）
  - Modify: `work/analog-notes/scripts/build-desktop-workspace.mjs`（将懒加载引擎产物加入桌面构建拷贝清单）
- **DoNote Runtime Integration**
  - Create: `work/analog-notes/public/mindbraid-host.js`（`<= 620` 行）
  - Create: `work/analog-notes/public/mindbraid-ui.js`（`<= 650` 行）
  - Create: `work/analog-notes/public/mindbraid-host.css`（`<= 280` 行）
  - Modify: `work/analog-notes/public/notebook-v2.js`（`mindBraidStore` 备份/校验/合并/UUID 重映射）
  - Modify: `work/analog-notes/public/knowledge-tree-boards.js`、`knowledge-tree-ui.js`、`knowledge-tree-inspector.js`、`knowledge-tree-extras.css`
  - Modify: `work/analog-notes/public/md-preview.js`（薄钩 <= 18 行委托给 `mindbraid-ui.js`）
  - Modify: `work/analog-notes/public/notebook.html`、`index.html`、`AGENTS.md`
- **Tests**
  - Create: `tools/tests/test-mindbraid-engine-build.mjs`（引擎产物契约与导入/模板/路径迁移单测）
  - Create: `tools/tests/test-mindbraid.mjs`（Playwright 无头实机全链路 E2E + `classic`/`spatial` 截图验收）

---

### Task 1: Vendor MindBraid 纯源码并构建离线 `mindbraid-engine.mjs` / `mindbraid-engine.css`

**Files:**
- Create: `work/analog-notes/vendor/mindbraid/**`（从已克隆的 `Soren-ac/MindBraid` `v0.1.12` 拷贝 `src/`（排除 `src/tests/`）、`styles.css`、`LICENSE`、`THIRD_PARTY_NOTICES.md`）
- Create: `work/analog-notes/scripts/mindbraid/obsidian-browser-shim.ts`
- Create: `work/analog-notes/scripts/mindbraid/donote-engine-entry.ts`
- Create: `work/analog-notes/scripts/build-mindbraid.mjs`
- Create: `docs/releases/THIRD_PARTY_NOTICES.md`
- Modify: `tools/tests/test-static-gate.mjs:41-66`
- Modify: `work/analog-notes/scripts/build-desktop-workspace.mjs:16`
- Test: `tools/tests/test-mindbraid-engine-build.mjs`

**Interfaces:**
- Produces (`work/analog-notes/public/mindbraid-engine.mjs` ESM exports):
  - `createMindBraidSession(options: DoNoteMindBraidSessionOptions): DoNoteMindBraidSession`
    - `options`: `{ container: HTMLElement, language: 'zh-CN' | 'en', appearanceMode: 'light' | 'dark', initialStore: unknown, onPersistStore(nextStore): Promise<void>, onReadDocument(path): Promise<string | null>, onWriteDocument(path, content): Promise<void>, onCreateExtractedNote(title, markdown): Promise<{ path: string; linkText: string; linkTarget: string } | null>, onOpenLink(sourcePath, link): Promise<void>, onNavigateToSource(source): Promise<void>, onNotify(message): void, resolveLocalImageUrl(sourcePath, target): string | null, renderInlineMath(latex, el): boolean, renderBlockMath(latex, el): boolean, renderCodeBlock(code, lang, el): boolean }`
    - 返回对象：`{ openDocument(doc: { path: string; basename: string; name: string; content: string; readOnly?: boolean }): Promise<void>, refreshDocument(path: string, content: string): Promise<void>, setLanguage(lang: 'zh-CN' | 'en'): Promise<void>, setAppearanceMode(mode: 'light' | 'dark'): Promise<void>, getStoreSnapshot(): unknown, getActivePath(): string | null, hasActiveModalOrEdit(): boolean, destroy(): void }`
  - `listMindBraidTemplates(language: 'zh-CN' | 'en'): ReadonlyArray<{ id: string; title: string; description: string; category: string; markdown: string; initialAnnotation: unknown }>`
  - `createDemoMarkdown(language: 'zh-CN' | 'en'): string`
  - `previewMindMapImportFile(filename: string, bytes: Uint8Array): { format: string; title: string; nodeCount: number; markdown: string; warnings: string[] }`
  - `migrateMindBraidStorePaths(store: unknown, pathMap: Record<string, string>): unknown`

- [ ] **Step 1: 编写引擎产物契约测试 `tools/tests/test-mindbraid-engine-build.mjs`**

测试断言：
1. 动态导入 `work/analog-notes/public/mindbraid-engine.mjs`，验证 5 个导出函数均为 `function`；
2. 校验产物文件顶部包含 `MindBraid is licensed under the MIT License` 与 `fflate` 版权头，且 `mindbraid-engine.css` 存在且无非 `.obmind` 顶层选择器；
3. 调用 `listMindBraidTemplates('zh-CN')` 返回 `length >= 3` 且每项含非空 `title` / `markdown`；
4. 调用 `createDemoMarkdown('zh-CN')` 返回包含 `# ` 标题的有效 Markdown；
5. 调用 `previewMindMapImportFile('sample.md', new TextEncoder().encode('# 根主题\n- 分支A\n  - 子项1\n'))` 返回 `nodeCount >= 3` 且 `markdown` 含 `分支A`；
6. 调用 `migrateMindBraidStorePaths` 验证 `att:rec1:oldFile` 键在 `annotations` 与 `authoredDecks` 中被无损迁移到 `att:rec1:newFile`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node tools/tests/test-mindbraid-engine-build.mjs`
Expected: FAIL（`mindbraid-engine.mjs` 尚未构建）

- [ ] **Step 3: 裁剪拷贝 MindBraid 纯源码至 `work/analog-notes/vendor/mindbraid/` 并更新第三方声明与门禁白名单**

- 从 `scratch/mindbraid-src` 拷贝 `src/`（跳过 `src/tests/`）、`styles.css`、`LICENSE`、`THIRD_PARTY_NOTICES.md` 到 `work/analog-notes/vendor/mindbraid/`，附 `UPSTREAM.json` 记录 `repo`、`version: "0.1.12"` 与 `commit`。
- 创建 `docs/releases/THIRD_PARTY_NOTICES.md` 登记 MindBraid (`v0.1.12`, MIT) 与 `fflate` (`0.8.3`, MIT)。
- 在 `tools/tests/test-static-gate.mjs` 的 `VENDOR_PUBLIC_FILES` 加入 `'mindbraid-engine.mjs'`、`'mindbraid-engine.css'`，在 `VENDOR_DIRS` 加入 `'mindbraid'`。
- 在 `work/analog-notes/scripts/build-desktop-workspace.mjs` 第 16 行 `files` 集合加入 `'mindbraid-engine.mjs'`、`'mindbraid-engine.css'`。

- [ ] **Step 4: 实现 `obsidian-browser-shim.ts`、`donote-engine-entry.ts` 与 `build-mindbraid.mjs` 并编译产物**

- `obsidian-browser-shim.ts`：实现 `ItemView`（管理 `containerEl` / `contentEl` / `app` 轻量桩）、`Scope`（在容器内注册 hotkey，避免泄漏到 `window` 全局，且正确触发 `preventDefault()`/`stopPropagation()`）、`normalizePath`、`Notice`（可注入回调转交 DoNote `toast`）、`setIcon`（离线 DOM SVG Lucide 图标映射，零 `innerHTML`）。
- `donote-engine-entry.ts`：完整实现 `MindMapViewHost` 全部 33 个方法并装配 `MindMapView` + `MindMapController` + `BasicMindMapFrontend` + `BUILT_IN_MIND_MAP_LAYOUT_ENGINE_REGISTRY` + `annotations` / `presentation-persistence` / `slideshow-persistence` / `mutation-history` / `topic/mutation/*` / `import/built-in` / `templates`；当 `readOnly === true` 时拦截写源操作并提示只读状态。
- `build-mindbraid.mjs`：通过 `work/analog-notes/node_modules/esbuild` 将 `donote-engine-entry.ts` 编译为 ESM `work/analog-notes/public/mindbraid-engine.mjs`（启用 alias `"obsidian" -> obsidian-browser-shim.ts`，输出 MIT + fflate 版权头），并拷贝 `vendor/mindbraid/styles.css` 到 `work/analog-notes/public/mindbraid-engine.css`。

- [ ] **Step 5: 执行构建并验证契约测试与静态门禁全部通过**

Run:
```powershell
$env:DONOTE_LINT_MODULES = 'H:\WorkSpace\DoNote_work\work\analog-notes\node_modules'
node work/analog-notes/scripts/build-mindbraid.mjs
node tools/tests/test-mindbraid-engine-build.mjs
node tools/tests/test-static-gate.mjs
```
Expected: 构建产出 `mindbraid-engine.mjs` 与 `mindbraid-engine.css`，两个测试脚本均 `PASS`。

- [ ] **Step 6: 提交 Task 1**

`git add` 上述文件并 `git commit -m "feat(mindbraid): vendor MindBraid v0.1.12 core and build offline ESM engine"`

---

### Task 2: 实现 DoNote 宿主适配层（`mindbraid-host.js`）与备份恢复重映射（`notebook-v2.js`）

**Files:**
- Create: `work/analog-notes/public/mindbraid-host.js`（`<= 620` 行，带 GEB L3 头）
- Modify: `work/analog-notes/public/notebook-v2.js:410-490,507-595`
- Test: `tools/tests/test-mindbraid-engine-build.mjs`（追加备份 UUID 重映射与文档源解析断言）

**Interfaces:**
- Consumes: `work/analog-notes/public/mindbraid-engine.mjs`（动态 `import()`）、DoNote 全局 `appState`、`activeProfile`、`records`、`put`、`commitState`、`readBlob`、`fileKey`、`openAttachment`、`openResource`、`showDetail`、`toast`、`DoNoteMdPreview`、`DoNoteKnowledgeBoards`、`katex`、`hljs`。
- Produces (`window.DoNoteMindBraidHost`):
  - `ensureEngine(): Promise<MindBraidEngineModule>`（带单例缓存、自动注入 `<link id="donoteMindBraidCss" rel="stylesheet" href="mindbraid-engine.css">`、`file://` 友好报错提示）
  - `listMarkdownSources(): Array<{ path: string; recordId: string; fileId: string | null; title: string; subtitle: string; editable: boolean; hasMdAttachment: boolean; updatedAt: string }>`
  - `resolveSourceForRecord(recordId: string, preferredFileId?: string): SourceDescriptor | null`
  - `readSourceContent(path: string): Promise<{ path: string; basename: string; name: string; content: string; readOnly: boolean } | null>`
  - `writeSourceContent(path: string, content: string): Promise<void>`（严格只写 `.md` 附件 Blob；仅当记录 `bodyHtml` 为空时同步大纲纯文本到 `body`；带内部提交守卫）
  - `attachMarkdownCopyToRecord(recordId: string): Promise<SourceDescriptor>`（保护原 `bodyHtml`，将纯文本正文导出为新 `.md` 附件并挂到该记录）
  - `createMarkdownNoteRecord({ title, markdown, tags, initialAnnotation }): Promise<SourceDescriptor>`（使用 `type: 'paper'` + `['思维导图']` 标签）
  - `importMindMapFile(file: File): Promise<{ preview, commit(): Promise<SourceDescriptor> }>`
  - `createHostCallbacks(options: { onSourceChanged?, onOpenAnotherSource?, onNotify? }): DoNoteMindBraidSessionOptionsCallbacks`
  - `loadStore(): unknown` / `scheduleSaveStore(nextStore: unknown): void`（读写 `activeProfile().mindBraidStore`，400ms 防抖静默 `commitState` + 内部提交守卫）
  - `remapStoreFileIds(store: unknown, fileIdMap: Map<string, string>): Promise<unknown>`（供 `notebook-v2.js` 恢复阶段调用）

- [ ] **Step 1: 在 `test-mindbraid-engine-build.mjs` 中补充 `remapStoreFileIds` 路径重映射断言**

验证传入包含 `att:rec-a:old-uuid-1` 标注与 `authoredDecks` 的 store 及 `old-uuid-1 -> new-uuid-9` 映射表后，所有键均正确迁移且原非 `att:` 键不受影响。

- [ ] **Step 2: 编写 `work/analog-notes/public/mindbraid-host.js`**

实现上述完整接口，重点细节：
- `openMindMapLink(sourcePath, link)`：外部 `https?://` 安全打开；站内相对 `.md` 或 `[[标题]]` 先匹配库内 `.md` 附件（存在则调用 `onOpenAnotherSource` 切换或打开），否则按记录标题/文件名匹配 PDF/PPT/视频/网页并调用 `openAttachment`/`openResource`/`showDetail`。
- `extractBranchToNewNote` 回调：调用 `createMarkdownNoteRecord`，将新记录 ID 追加到源记录 `researchLinks`（去重），返回 `{ path, linkText: title, linkTarget: './' + safeFileName }`。
- `resolveLocalImageUrl`：复用同记录及同目录兄弟记录的图片附件匹配，管理 `blobUrlCache` 并在 session 销毁时统一 `URL.revokeObjectURL`。
- `renderInlineMath` / `renderBlockMath`：直调 `window.katex.render(latex, el, { displayMode, throwOnError: false })`；`renderCodeBlock`：直调 `window.hljs.highlight` 构造纯 DOM `<pre><code>`（零 `innerHTML`）。

- [ ] **Step 3: 改造 `work/analog-notes/public/notebook-v2.js` 接入 `mindBraidStore` 备份与恢复重映射**

- `collectBackup`（L413）：导出 `mindBraidStore: p.mindBraidStore || null`。
- `validateBackup`（L483 旁）：校验 `profile.mindBraidStore` 若存在则必须为普通对象或 `null`。
- `stageBackupRecords`（L507-558）：记录 `oldFileId -> newFileId` 映射并在返回值中透传 `fileIdMap`。
- `mergeBackupProfile`（L566 旁）：若 `source.mindBraidStore` 存在，先对其执行 `att:<recordId>:<oldFileId>` 键重映射（同步纯 JS 路径迁移器，无需依赖懒加载引擎），再合并写入 `profile.mindBraidStore`。

- [ ] **Step 4: 运行静态门禁与构建契约测试**

Run:
```powershell
$env:DONOTE_LINT_MODULES = 'H:\WorkSpace\DoNote_work\work\analog-notes\node_modules'
node tools/tests/test-mindbraid-engine-build.mjs
node tools/tests/test-static-gate.mjs
```
Expected: 全部 `PASS`，`mindbraid-host.js <= 800` 行。

- [ ] **Step 5: 提交 Task 2**

`git commit -m "feat(mindbraid): add DoNote host adapter and backup UUID remap"`

---

### Task 3: 实现 DoNote MindBraid 工作区 UI 与主题隔离层（`mindbraid-ui.js` + `mindbraid-host.css`）

**Files:**
- Create: `work/analog-notes/public/mindbraid-host.css`（`<= 280` 行，GEB L3，全部字号 `>= 12px`）
- Create: `work/analog-notes/public/mindbraid-ui.js`（`<= 650` 行，GEB L3）

**Interfaces:**
- Consumes: `window.DoNoteMindBraidHost`、`window.DoNoteI18n`、`window.DoNoteMdPreview`、`toast`。
- Produces (`window.DoNoteMindBraidUI`):
  - `mount(container: HTMLElement, options: { mode: 'knowledge-tree' | 'md-preview', initialSource?: SourceDescriptor | null, onBackToTree?(recordId: string): void, onOpenInMdPreview?(source: SourceDescriptor): void, onMarkdownMutated?(path: string, text: string): void }): DoNoteMindBraidController`
    - Controller 方法：`openSource(source)`, `openRecord(recordId, fileId?)`, `openInlineMarkdown({ title, markdown, file? })`, `refreshSourceList()`, `syncThemeAndLang()`, `getCurrentSource()`, `destroy()`
  - `attachToMdPreview(ctx: { panel, actions, body, edit, state, renderBody, save, info, sizeText }): { cleanup(): void }`（供 Task 5 的 `md-preview.js` 单行接入）

- [ ] **Step 1: 编写 `work/analog-notes/public/mindbraid-host.css`**

- 在 `.donote-mindbraid-host` 作用域内完整映射 47 个 Obsidian CSS 变量到 DoNote 的 `--surface`、`--panel`、`--panel-2`、`--line`、`--accent`、`--ink`、`--muted`、`--font-sans`、`--font-mono`，分别提供亮色与暗色（`[data-theme="dark"]` / `.theme-dark`）映射覆盖，保证 5 套配色与 `classic`/`spatial` 一致。
- 排版 DoNote 顶部轻量导图工具条（`.dmb-bar`）、文档选择器、模板/导入浮层（`.dmb-popover`）、只读转可编辑提示条（`.dmb-readonly-banner`）与全高度引擎画布容器（`.dmb-stage`），所有字号 `>= 12px`。

- [ ] **Step 2: 编写 `work/analog-notes/public/mindbraid-ui.js`**

- 渲染 DoNote 导图顶栏（在 `knowledge-tree` 模式显示完整文档选择器 + `+ 新建 / 模板` + `导入 XMind/MD` + `源码阅读` + `← 回到脉络定位`；在 `md-preview` 模式仅在需要时显示只读提示条，避免与阅读器顶栏重复）。
- 实现「新建导图 / 模板」浮层（支持空白导图与 `listMindBraidTemplates` 场景模板）和「导入导图」文件选择 + 预览确认浮层（`.xmind`/`.mmap`/`.mind`/`.md`）。
- 实现 `Esc` 分层保护：在 `.donote-mindbraid-host` 监听捕获/冒泡期 `keydown`，当 MindBraid 处理 `Esc`（退出节点编辑/搜索/Quick Presentation/Deck 放映）时调用 `event.stopPropagation()`，防止外层 `<dialog>` 响应关闭。
- 实现 `MutationObserver` 监听 DoNote 主题暗黑切换与语言变化，自动同步 `session.setAppearanceMode()` 与 `session.setLanguage()`。
- 实现 `attachToMdPreview(ctx)`：向 `md-preview.js` 顶栏插入 `思维导图` 切换按钮；切换前检测 `state.dirty` 并询问自动保存；在导图编辑后实时回写 `state.text`/`state.blob` 并更新 `info`；切换回阅读态时调用 `renderBody()` 重新渲染目录与正文；阅读器关闭时自动 `destroy()`。

- [ ] **Step 3: 验证静态门禁（含 CSS 字号 >= 12px、GEB L3、800 行限制）**

Run:
```powershell
$env:DONOTE_LINT_MODULES = 'H:\WorkSpace\DoNote_work\work\analog-notes\node_modules'
node tools/tests/test-static-gate.mjs
```
Expected: `PASS`

- [ ] **Step 4: 提交 Task 3**

`git commit -m "feat(mindbraid): add DoNote MindBraid UI shell, scoped theme CSS, and Esc isolation"`

---

### Task 4: 集成「知识脉络 · 思维树工作台」三模式双引擎与检查器直达

**Files:**
- Modify: `work/analog-notes/public/knowledge-tree-boards.js:280-305`
- Modify: `work/analog-notes/public/knowledge-tree-ui.js`（保持严格 `<= 800` 行）
- Modify: `work/analog-notes/public/knowledge-tree-inspector.js`
- Modify: `work/analog-notes/public/knowledge-tree-extras.css`

**Interfaces:**
- Consumes: `window.DoNoteMindBraidUI.mount`、`window.DoNoteMindBraidHost.resolveSourceForRecord`。
- Produces: `window.DoNoteKnowledgeTree.open({ rootId?, mode?: 'tree' | 'graph' | 'mindbraid', recordId?, fileId? })`。

- [ ] **Step 1: 扩展 `knowledge-tree-boards.js` 顶栏骨架**

- 在 `.kt-segmented` 增加第 3 个标签按钮 `<button type="button" id="ktModeMindBraid" aria-selected="false">MD 导图</button>`。
- 在 `.kt-shell` 内 `.kt-main` 同级新增 `<div id="ktMindBraidMount" class="kt-mindbraid-mount" hidden></div>`。

- [ ] **Step 2: 更新 `knowledge-tree-ui.js` 与 `knowledge-tree-extras.css` 支持三模式切换**

- 新增 `setMode(nextMode)` 统一管理 `'tree' | 'graph' | 'mindbraid'` 切换：
  - 进入 `'mindbraid'` 时隐藏 `.kt-filterbar`、`.kt-main` 及跨文档专属顶栏控件（`#ktDirectionBtn`、`#ktRootSelect`、`#ktNewMapBtn`、`#ktDeleteMapBtn`、`#ktSearch`、`#ktToggleOrphans`、`#ktFitView`、`#ktExportBtn`、`#ktShortcutsBtn`），显示 `#ktMindBraidMount`，按需挂载 `DoNoteMindBraidUI.mount(...)` 并优先打开当前选中的笔记节点（或上次打开的 Markdown 笔记）。
  - 从 `'mindbraid'` 切回 `'tree'` / `'graph'` 时隐藏 `#ktMindBraidMount`，恢复跨文档画布并刷新图谱（确保新建/提取的笔记立即出现在知识脉络中）。
  - 对话框 `close` 时调用 `mindBraidCtrl?.destroy()` 清理资源。
- 严格校验 `knowledge-tree-ui.js` 修改后仍 `<= 800` 行（当前 789 行，若超限则把模式可见性切换 helper 下沉至 `knowledge-tree-boards.js`）。

- [ ] **Step 3: 更新 `knowledge-tree-inspector.js` 添加「专业导图精编」快捷入口**

- 当选中节点为 `.md` 附件或普通笔记记录（非画布图集/外部网站/待导入）时，在检查器操作区增加 `#ktOpenInMindBraid` 按钮（`🗺 专业导图精编`），触发 `callbacks.onOpenInMindBraid(node)` 直接切换至 `MD 导图` 模式并加载该节点。

- [ ] **Step 4: 验证静态门禁**

Run:
```powershell
$env:DONOTE_LINT_MODULES = 'H:\WorkSpace\DoNote_work\work\analog-notes\node_modules'
node tools/tests/test-static-gate.mjs
```
Expected: `PASS`

- [ ] **Step 5: 提交 Task 4**

`git commit -m "feat(knowledge-tree): integrate MindBraid MD mind map as third workbench mode"`

---

### Task 5: 集成 `md-preview.js` 一键往返切换、挂载 `notebook.html` / `index.html` 与同步 GEB 文档

**Files:**
- Modify: `work/analog-notes/public/md-preview.js:580-660`（净增 <= 15 行，严守 `<= 800` 行）
- Modify: `work/analog-notes/public/notebook.html`（引入 `mindbraid-host.css`、`mindbraid-host.js`、`mindbraid-ui.js`）
- Modify: `work/analog-notes/public/index.html`（与 `notebook.html` 保持同步）
- Modify: `work/analog-notes/public/AGENTS.md`
- Modify: `work/analog-notes/scripts/AGENTS.md`（若存在）

- [ ] **Step 1: 在 `md-preview.js` 接入 `DoNoteMindBraidUI.attachToMdPreview(...)`**

- 在 `openAttachment` 初始化工具栏与 `cleanup` 后，调用 `const mindBraidBridge = window.DoNoteMindBraidUI?.attachToMdPreview?.({ panel, actions, body, edit, state, renderBody, save, info, sizeText, enterEdit, exitEdit, reader });`，并在 `cleanup()` 中调用 `mindBraidBridge?.cleanup?.()`。确保 `md-preview.js` 总行数 `<= 795` 行。

- [ ] **Step 2: 挂载静态入口脚本与样式至 `notebook.html` 并同步 `index.html`**

- 在 `notebook.html` `<head>` 添加 `<link rel="stylesheet" href="mindbraid-host.css">`（与 `knowledge-tree-preview.css` 同组）。
- 在 `notebook.html` 脚本尾部（`knowledge-tree-boards.js` 之前）挂载 `<script src="mindbraid-host.js"></script><script src="mindbraid-ui.js"></script>`（引擎 `.mjs` 与 `.css` 不写入 HTML，保持按需懒加载）。
- 同步更新 `work/analog-notes/public/index.html`。

- [ ] **Step 3: 同步 GEB L2 文档（`AGENTS.md`）**

- 在 `work/analog-notes/public/AGENTS.md` 记录 `mindbraid-host.js`、`mindbraid-ui.js`、`mindbraid-host.css` 与懒加载产物 `mindbraid-engine.mjs` / `mindbraid-engine.css` 的职责与边界，并更新 `md-preview.js` 与 `knowledge-tree-*` 条目。
- 同步更新 `work/analog-notes/scripts/AGENTS.md` 记录 `build-mindbraid.mjs` 与 `scripts/mindbraid/`。

- [ ] **Step 4: 验证静态门禁**

Run:
```powershell
$env:DONOTE_LINT_MODULES = 'H:\WorkSpace\DoNote_work\work\analog-notes\node_modules'
node tools/tests/test-static-gate.mjs
```
Expected: `PASS`

- [ ] **Step 5: 提交 Task 5**

`git commit -m "feat(md-preview): wire MindBraid toggle, notebook scripts, and GEB docs"`

---

### Task 6: 全链路自动化端到端测试（Playwright）、桌面热更新与视觉实机复核

**Files:**
- Create: `tools/tests/test-mindbraid.mjs`

- [ ] **Step 1: 编写 Playwright 实机 E2E 验收脚本 `tools/tests/test-mindbraid.mjs`**

启动本地 HTTP 静态服务指向通过 `build-desktop-workspace.mjs` 生成的桌面工作区目录，使用无头 Edge/Chromium 逐项验证：
1. **首屏零懒加载污染**：初始打开 DoNote，`document.querySelector('#donoteMindBraidCss') === null`，无 `mindbraid-engine.mjs` 请求，`pageErrors.length === 0`。
2. **知识脉络切入 `MD 导图` & 模板新建**：打开知识脉络 -> 点击 `MD 导图` -> 新建模板导图 -> 验证 `.obmind-canvas` 渲染出根节点与子节点，且 DoNote 库中生成 `type: 'paper'` + 标签 `思维导图` 记录。
3. **键盘流编辑双向写回**：选中根节点按 `Tab` 新增子节点并输入「相噪验证」按 `Enter` -> 验证 IndexedDB 对应 `.md` 附件文本实时包含 `相噪验证`。
4. **样式/布局持久化**：切换布局与配色方案 -> 关闭知识脉络重新打开 -> 验证 `profile.mindBraidStore` 恢复上次样式与布局。
5. **Quick Presentation 与 `Esc` 分层隔离**：启动快捷演说 -> 按 `Esc` -> 断言退出放映但 `#knowledgeTreeDialog.open === true`。
6. **富文本笔记只读保护**：打开无 `.md` 附件但含 `bodyHtml` 的笔记 -> 断言显示只读提示条、原 `bodyHtml` 未变 -> 点击「生成关联 `.md` 导图副本以编辑」-> 断言附加 `.md` 且原 `bodyHtml` 完好保留。
7. **`md-preview.js` 双向切换同步**：打开 `.md` 附件进入阅读器 -> 点击 `思维导图` -> 编辑节点 -> 切回阅读态 -> 断言更新后的标题立即出现在 `.md-preview` DOM 中；并测试 `state.dirty` 未保存切换保护。
8. **XMind / MD 文件导入**：通过文件输入导入最小 `.xmind`（由 `fflate` 动态构造）-> 确认预览弹窗 -> 断言生成新 `paper` 记录并渲染导图。
9. **`classic` 与 `spatial` 双模式视觉截图**：保存验收截图至 artifact 目录并通过 `read_file` 人工视觉复核排版、配色、中文字体与对比度。

- [ ] **Step 2: 运行全套回归门禁与实机验收**

Run:
```powershell
$env:DONOTE_LINT_MODULES = 'H:\WorkSpace\DoNote_work\work\analog-notes\node_modules'
node tools/tests/test-static-gate.mjs
node tools/tests/test-mindbraid-engine-build.mjs
node tools/tests/test-mindbraid.mjs
node tools/tests/test-spatial-shell.mjs "H:\DoNote\workspace"
node tools/tests/test-md-preview.mjs "H:\DoNote\workspace"
```
Expected: 全部 `PASS`，`PAGE_ERRORS: []`。

- [ ] **Step 3: 同步构建最新工作区到本机联调目录 `H:\DoNote\workspace\`（严禁触碰 `Data/`、`models/`、`video-runtime/`）并二次运行 `test-spatial-shell.mjs` & `test-md-preview.mjs`**

- [ ] **Step 4: 提交 Task 6**

`git commit -m "test(mindbraid): add end-to-end Playwright verification suite"`
