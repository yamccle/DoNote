# DoNote × MindBraid 双引擎融合与互通设计文档

- **日期**：2026-12-07
- **版本基线**：DoNote `r166 (26.1166.0112)`（`work/r142-installer`）
- **上游引擎**：[Soren-ac/MindBraid](https://github.com/Soren-ac/MindBraid) `v0.1.12`（MIT License，唯一运行时依赖 `fflate ^0.8.3`）
- **状态**：已批准（Approved — 2026-12-07）

---

## 1. 意图与背景（Why）

DoNote 现有的「知识脉络 · 思维树工作台」（`knowledge-tree-*`）定位为**跨文档关系图谱与资料白板**，擅长将库内 PDF、Markdown 笔记、网站、视频、PPT、画布便签与分组框编织为多文档关联网络，并在右侧分屏直接预览原文档。但在**单篇笔记深度拆解、专业思维导图排版、键盘流头脑风暴、视觉美化、多格式导入导出与演说汇报**方面仍有明显短板。

开源项目 **MindBraid**（MIT 协议）是一个架构高度解耦的 Markdown 原生思维导图与演说引擎：其 159 个 TypeScript 源码文件中，核心渲染器（`renderer.ts`）、完整工作台 UI（`basic-frontend.ts`）、8 种布局引擎、13 风格 × 14 配色、节点附注、幻灯片演说与 XMind/OPML/PDF/SVG 导入导出 **零 Obsidian API 依赖、零 `innerHTML`、零网络外发且自带简体中文**；仅 `src/obsidian/` 下的 8 个文件与宿主耦合，且核心控制器 `MindMapView` 通过纯接口 `MindMapViewHost` 与宿主交互。

本设计的目标是将 MindBraid **以零功能阉割、全离线、严格 CSP 合规的方式本地深度嵌入 DoNote**，并与现有「知识脉络」和「Markdown 预览/编辑器」打通，形成 **「跨文档宏观脉络」+「单篇专业导图与演说」** 的双引擎互补工作流。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
1. **双引擎无缝融合**：在「知识脉络」顶栏新增一级视图模式 `Markdown 导图`，与现有 `思维树`、`关系图` 并列切换；同时在 `md-preview.js` 顶栏新增一键 `思维导图` 视图切换，使任意 `.md` 附件可在「阅读 / 分栏编辑 / 专业思维导图」间无损往返。
2. **完整保留 MindBraid 成熟能力**：完整可用 8 种专业布局（双向平衡、四向单侧树、组织架构、放射状、鱼骨图、时间线、矩阵、大括号树）、13 风格 × 14 配色 + 自定义样式/配色库、键盘流节点编排（`Tab`/`Enter`/`F2`/拖拽重排/任务勾选/撤销重做）、节点附注阅读（含 KaTeX 公式、代码高亮与本地图片）、快捷演说与可保存演说 Deck（聚光灯、激光笔、演讲者备注、导出 PDF/PNG/WebM）、内置模板、`.xmind`/`.mmap`/`.mind`/`.md` 导入以及 SVG/PNG/JPEG/PDF/HTML/OPML/XMind 导出。
3. **与 DoNote 数据层双向互通**：
   - 导图编辑直接双向写回 DoNote 本地记录（`.md` 附件 Blob 或普通文本笔记 `body`），并同步纯文本摘要供全局 MiniSearch 检索。
   - 导图节点中的双链（`[[...]]`）与 Markdown 内链（`[...](...)`）可直接定位或打开 DoNote 库内对应记录、PDF、网页或子 Markdown 文档。
   - 支持「提取分支为新笔记」自动在 DoNote 库中生成新 Markdown 笔记并建立互链。
   - MindBraid 的单文档样式覆盖、折叠状态、视口、自定义样式/配色库与演说 Deck 存入 DoNote 当前 Profile 数据（`profile.mindBraidStore`），随 DoNote 本地保存与备份自动留存。
4. **原生融合体验**：自动跟随 DoNote `classic`（默认）与 `spatial` 双轨工作台、5 套配色主题、亮暗双模式与中英文界面（`DoNoteI18n`），并且按需懒加载引擎，**零首屏启动开销**。

### 非目标（Non-Goals）
- 不改造或取代现有「知识脉络」的跨文档图谱、分组框、画布便签、自定义多文档导图和分屏多格式预览功能。
- 不将 MindBraid 作为独立子进程或外部 Electron/Obsidian 插件加载。
- 不修改 `docs/releases/runtime-lock.json`（保持锁定 `r122`）。
- 不引入任何云端服务、在线字体 CDN 或遥测上报。

### 反目标（Anti-Goals，出现即视为失败）
- **交互冲突**：在 MindBraid 内按 `Esc` 退出节点编辑或退出放映时，误关 DoNote 外层 `<dialog>`；或拖拽/保存导图样式触发 DoNote 全页重绘导致焦点丢失。
- **数据丢失/脏覆盖**：在 `md-preview.js` 分栏编辑与 MindBraid 导图之间切换时发生未保存内容覆盖或双边内容不同步。
- **样式污染**：MindBraid 的 CSS 规则泄漏影响 DoNote 主工作台、侧栏、阅读器或弹窗排版。
- **合规违规**：丢失 MIT 版权声明、触发静态门禁（800 行红线、严格 CSP、自研 CSS 字号 `< 12px`、缺 GEB L3 文件头）。

---

## 3. 硬性约束

| 维度 | 约束细则 |
| :--- | :--- |
| **开源合规** | 遵循 MIT License：打包产物顶部保留 `Soren-ac`（MindBraid）与 `Arjun Barrett`（`fflate`）完整 MIT 版权头，并在 `docs/releases/THIRD_PARTY_NOTICES.md` 登记。 |
| **静态门禁** | 所有自研 `.js`/`.css`/`.mjs` 单文件严格 `<= 800` 行，具 GEB L3 `[INPUT]/[OUTPUT]/[POS]` 文件头，同步更新对应 `AGENTS.md`；自研 CSS 禁止 `< 12px` 字号；零内联 `<script>` 与内联事件属性。 |
| **Vendor 隔离** | 精简后的 MindBraid 上游 MIT 纯源码（仅 `src/`、`styles.css`、`LICENSE`、`THIRD_PARTY_NOTICES.md`，不含测试快照与图片）放入 `work/analog-notes/vendor/mindbraid/`（在 `test-static-gate.mjs` 的 `VENDOR_DIRS` 白名单登记，与 `pdfmathtranslate-src` 一致），保证 100% 离线可复现构建；编译生成的 `mindbraid-engine.mjs` 与 `mindbraid-engine.css` 在 `VENDOR_PUBLIC_FILES` 白名单登记（与 `ppt-preview-engine.mjs`、`citation-engine.js` 一致）。 |
| **构建目标范围** | *[架构决策]* 面向 **Desktop WebView2 工作区（`build-desktop-workspace.mjs`）与 HTTP Web 端**，通过相对路径懒加载 `mindbraid-engine.mjs` / `mindbraid-engine.css`；`build-offline.mjs` 单文件便携 HTML 不额外塞入 1–2 MB 引擎包（`file://` 独立单文件下点击时给出友好提示）。 |
| **构建工具链** | 复用 `work/analog-notes/node_modules` 已安装的 `esbuild`、`fflate`、`typescript`，不新增运行时外部依赖。 |
| **设计基线** | 以 `classic`（经典学术）为第一性设计基准，兼顾 `spatial` 模式兼容与亮暗双色适配。 |

---

## 4. 方案对比与决策（Approaches）

| 方案 | 描述 | 权衡与取舍 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A（已选）** | **双引擎融合 + 互通**：保留「知识脉络」负责跨文档关系图谱，在其内新增「Markdown 专业导图（MindBraid）」一级模式；同时在 `md-preview.js` 增加「导图视图」一键切换，并打通记录读写、双链跳转、提取新笔记与备份持久化。 | 需设计双入口生命周期同步与 `Esc`/编辑态保护，但将「跨文档脉络」与「单篇专业导图/演说」深度融合，体验最闭环。 | **采用** |
| **方案 B** | 仅作为独立「思维导图工作台」整体嵌入（不接入 `md-preview.js` 阅读器）。 | 工程边界更窄，但用户在阅读 Markdown 笔记时无法一键切换导图精读与编排，仍存在割裂感。 | 放弃 |
| **方案 C** | 用 MindBraid 彻底替换现有「知识脉络」。 | MindBraid 仅面向单篇 Markdown 树结构，替换会直接丧失跨 PDF/视频/网站/便签的网状关联与分组白板能力。 | 放弃 |

---

## 5. 核心架构设计

### 5.1 总体分层图

```text
┌────────────────────────────────────────────────────────────────────┐
│                       DoNote 前端入口层                             │
│  ┌──────────────────────────────┐   ┌────────────────────────────┐ │
│  │ 知识脉络 (knowledge-tree-ui)  │   │ Markdown 预览 (md-preview)  │ │
│  │ [思维树 | 关系图 | MD 导图]    │   │ [阅读 | 分栏编辑 | 思维导图] │ │
│  └──────────────┬───────────────┘   └─────────────┬──────────────┘ │
│                 └────────────────┬────────────────┘                │
│                                  ▼                                 │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ mindbraid-ui.js + mindbraid-host.css（DoNote 顶栏/切文档/主题）│  │
│  └──────────────────────────────┬───────────────────────────────┘  │
│                                 ▼                                  │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ mindbraid-host.js（DoNote 数据层/双链/KaTeX/持久化/导入适配器）│  │
│  └──────────────────────────────┬───────────────────────────────┘  │
│                          动态 import() 懒加载                        │
│                                 ▼                                  │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ mindbraid-engine.mjs + mindbraid-engine.css（esbuild 静态包）  │  │
│  │  ├─ MindMapView (复用 5,026 行完整编排器 + Browser Obsidian Shim)│ │
│  │  ├─ MindMapController + MindMapViewSession + Slideshow       │  │
│  │  ├─ BasicMindMapFrontend + DomSvgRenderer (零 innerHTML)      │  │
│  │  └─ 8 Layouts / 13×14 Styles / Import(fflate) / Export / i18n│  │
│  └──────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────┘
```

### 5.2 引擎构建方案（复现可控、零手工重写状态机）

1. **上游源码构建方式**：
   - 将构建所需的薄适配层保存在 `work/analog-notes/scripts/mindbraid/`（仅包含 3 个精简 TS 文件 + 1 个构建脚本 `build-mindbraid.mjs`）：
     - `obsidian-browser-shim.ts`：向 `esbuild` 别名替换 `"obsidian"` 模块，提供纯浏览器实现：`ItemView`（管理 `containerEl`/`contentEl`/`scope`）、`Scope`（将 MindBraid 快捷键作用域绑定到挂载容器内部）、`normalizePath`、`Notice`（透传给 DoNote `toast()`）、`setIcon`（内置 MindBraid 所需离线 Lucide SVG 路径映射）。
     - `donote-engine-entry.ts`：对外仅导出统一 API `createMindBraidEngine(options)`、`listMindBraidTemplates(lang)`、`previewMindMapImportFile(name, bytes)`、`commitMindMapImport(preview)` 与 `createDemoMarkdown(lang)`。内部完整装配 `MindMapController`、`MindMapView`、`BasicMindMapFrontend`、`BUILT_IN_MIND_MAP_LAYOUT_ENGINE_REGISTRY`、以及 `src/application/persistence/*`（annotations / presentation-library / slideshow-persistence）和 `src/topic/mutation/*`（所有编辑/移动/转换/撤销重做/提取分支命令）。
   - `work/analog-notes/scripts/build-mindbraid.mjs` 通过 `esbuild` 将 MindBraid 上游 `src/` + 上述入口打包为单文件 ES Module：
     - `work/analog-notes/public/mindbraid-engine.mjs`（含完整 MIT + fflate 法律声明头，ESM 格式供 `import('./mindbraid-engine.mjs')` 懒加载）。
     - `work/analog-notes/public/mindbraid-engine.css`（直接同步上游 `styles.css`，实测全部选择器均带 `.obmind-*` 前缀，零全局泄漏）。
   - **上游源码存放（*架构决策*）**：将 `Soren-ac/MindBraid` `v0.1.12`（固定提交 SHA）裁剪为纯源码子集（仅 `src/`、`styles.css`、`LICENSE`、`THIRD_PARTY_NOTICES.md`，约 1.2 MB，剔除测试快照/宣传图/`.git`）存放在 `work/analog-notes/vendor/mindbraid/`，让 `build-mindbraid.mjs` 随时可 **100% 离线、确定性复现构建** `mindbraid-engine.mjs` 与 `mindbraid-engine.css`，无需联网或依赖本机临时目录。

### 5.3 DoNote 宿主适配层（`mindbraid-host.js`）

`mindbraid-host.js` 挂载 `window.DoNoteMindBraidHost`，负责对接 DoNote 既有底层能力：

1. **文档源统一抽象与零数据丢失写入策略（*架构决策*）**：
   - 每个打开的文档拥有唯一逻辑路径 `sourcePath`：
     - `.md` 附件：`att:<recordId>:<fileId>`（主模式：读取 `readBlob(fileId, profileId)`，写入完全复用与 `md-preview.js` 一致的原子 `put()` 更新附件 Blob 与 `updatedAt`）。
     - **防 `bodyHtml` 覆盖与检索同步**：DoNote 的 `put()` 会通过 `normalizeRichNote()` 从 `bodyHtml` 覆盖 `body`，且 `bodyHtml` 承载行内图片与站内互链。因此：
       - 对于用户已有富文本内容的记录，编辑其 `.md` 附件时**绝不覆盖 `record.bodyHtml` 或 `record.body`**，严格只更新 `.md` 附件 Blob。
       - 仅对由 MindBraid 新建/导入且尚无富文本的导图记录（`bodyHtml` 为空），同步写入纯文本大纲摘要到 `record.body`（不写 `bodyHtml`），让 MiniSearch 全局检索立即可搜到导图主题。
     - 无 `.md` 附件的普通笔记记录（`rec:<recordId>`）：**默认以只读模式在 MindBraid 预览其正文结构**，绝不直接清空其 `bodyHtml`；顶部提供一键按钮 **「生成关联 .md 导图副本以编辑」**，点击后在不改动原富文本正文的前提下，为该记录附加一个 `<标题>.md` 附件并切换为可编辑 `att:<recordId>:<fileId>`。
     - 未落库的临时 Markdown（如从 `DoNoteMdPreview.open({ markdown })` 打开的内存预览）：`mem:<id>`（只读，提供「存为新导图笔记」按钮）。
   - **写入防重绘竞态**：所有由 MindBraid 触发的 `put()` / `commitState()` 均包裹自提交守卫（复用 `DoNoteKnowledgeBoards` 内部提交深度标记），避免触发「知识脉络」或画廊全页刷新打断正在进行的导图节点编辑。
2. **新建、模板与外部导入（XMind / MindManager / MindMeister / MD）**：
   - `createMarkdownNoteRecord({ title, markdown, tags, folderId, initialAnnotation })`（*架构决策*）：严格遵循 `core.js` `validate()` 合法类型集合，创建 **`type: 'paper'`** 记录（与 `knowledge-tree-extras.js` 画布笔记一致，零 schema 迁移风险，默认标签 `['思维导图']`），写入 `<sanitizedTitle>.md` 附件 Blob 与纯文本大纲 `body`（不写 `bodyHtml`），落库后立即在 MindBraid 打开。
   - 支持一键选用 MindBraid 内置场景模板（`listMindBraidTemplates`），应用模板自带的初始布局与风格标注。
   - 支持导入 `.xmind` / `.mmap` / `.mind` / `.md` 文件：经 `previewMindMapImportFile` 只读解析校验并向用户确认标题/节点数后，创建新 DoNote `paper` 记录（含 `.md` 附件）并打开。
   - 支持 MindBraid 的「提取分支为新笔记（`extractBranchToNewNote`）」（*架构决策*）：将选中子树自动生成新 DoNote `paper` 记录（含 `<新标题>.md` 附件），在原节点处写入**标准可移植相对 Markdown 链接** `[新笔记标题](./新笔记标题.md)`（兼容 `md-preview.js` 现有 `wireLocalLinks` 与外部编辑器），并同步将新记录 ID 写入源记录的 `researchLinks` 数组，确保跨文档脉络关联即使重命名也持久不断链。
3. **双链与富内容回调**：
   - `openMindMapLink(sourcePath, link)`：
     - 外部 `http(s)://` 链接：交由 DoNote 安全外链打开机制。
     - 站内相对 `.md` 路径或 `[[笔记名]]` 链接：按标题/文件名匹配 DoNote 库内记录与附件——若目标为 `.md` 则可直接在 MindBraid 切换打开（压入返回栈）或在侧栏预览；若目标为 PDF / PPT / 视频 / 网站，则调用 DoNote 既有 `openAttachment()` / `openResource()` / `showDetail()` 打开！
   - `resolveLocalImageUrl(sourcePath, target)`：复用 `md-preview.js` 的同记录/同目录图片附件匹配逻辑，将 Markdown 中的本地图片解析为带缓存的 `blob:` URL（卸载时统一 `URL.revokeObjectURL` 防泄漏）。
   - `renderInlineMath` / `renderBlockMath`：直连 DoNote 已打包的离线 `window.katex.render(..., { throwOnError: false })`。
   - `renderCodeBlock`：直连 DoNote 已打包的离线 `window.hljs.highlight`。
4. **持久化与备份恢复（`profile.mindBraidStore`，*架构决策*）**：
   - 将 MindBraid 的 `SerializedObMindPluginDataStore`（含单文档样式覆盖、折叠节点、视口记忆、用户自定义 Style/Palette 库、已保存演说 Deck 与默认设置）存于当前 Profile 的 `profile.mindBraidStore` 字段中，采用 400ms 防抖静默 `commitState` 写盘（带自提交守卫）。
   - **完整备份与恢复适配（`notebook-v2.js`）**：将 `mindBraidStore` 加入 `collectBackup`、`validateBackup` 与 `mergeBackupProfile` 白名单；并在 `stageBackupRecords()` 恢复重生成附件 UUID 时，同步将 `mindBraidStore` 中的 `att:<recordId>:<oldFileId>` 键重映射为新 `fileId`（复用 MindBraid 内置路径迁移工具），防止恢复后样式与演说 Deck 失联。
   - **桌面多端文件夹同步边界**：首期与现有 `knowledgeBoards` 保持同一层级（暂不改动 `FolderSync.cs` 桌面同步协议，Markdown 导图正文 `.md` 附件与 `researchLinks` 仍天然随记录全量同步；后续如需跨设备同步样式与演说 Deck 可作为独立增量需求扩展）。

### 5.4 双入口融合交互设计（`mindbraid-ui.js` + 入口改造）

#### 入口一：「知识脉络 · 思维树工作台」升级为三模式双引擎
- 顶栏 `.kt-segmented` 扩展为三个清晰页签：
  - `思维树`（现有跨文档思维树，保持不变）
  - `关系图`（现有跨文档力导向/自由关系图，保持不变）
  - `MD 导图`（MindBraid 专业单篇导图引擎）
- 切换到 `MD 导图` 模式时：
  - 隐藏跨文档画布专属控件（孤立节点开关、分类胶囊、+文本框/图片夹/分组框等），无缝展示全尺寸 `.donote-mindbraid-host` 工作区，以及一条极简的 **DoNote 文档切换条**：
    - Markdown 文档下拉/快速检索选择器（自动列出当前 Profile 所有含 `.md` 附件的记录与文本笔记；若切入前在「思维树/关系图」选中了某篇笔记节点，**自动以该笔记作为当前导图源**！）
    - `+ 新建导图`（空白导图 / 内置场景模板快速选择）
    - `导入导图`（支持 `.xmind` / `.mmap` / `.mind` / `.md`）
    - `源码阅读`（一键在 `md-preview.js` 打开当前文档源码/分栏编辑）
    - `← 回到脉络定位`（若当前文档已在知识脉络中，切回「思维树」并自动选中/居中该节点）
- 在跨文档「思维树 / 关系图」右侧检查器（`knowledge-tree-inspector.js`）中，当选中文档为 `.md` 或文本笔记时，增加一个 `🗺 专业导图精编` 快捷按钮，一键切到 `MD 导图` 模式并加载该文档。

#### 入口二：`md-preview.js` 全屏 Markdown 阅读器一键切换
- 在 `md-preview.js` 顶部 `.md-preview-actions` 工具栏中（`编辑` 按钮旁）新增 `思维导图` 切换按钮（`aria-pressed`）：
  - **进入导图**：若处于 `分栏编辑` 且有未保存修改（`state.dirty === true`），先提示「先保存再切换到思维导图」并自动落盘，再隐藏预览/编辑区域，在 `#reader` 内全尺寸挂载 MindBraid 工作台并加载当前 `.md` 附件。
  - **编辑双向同步**：在导图模式中修改节点/新增子节点/拖拽重排后，实时写回附件 Blob 并同步更新 `md-preview.js` 的 `state.text`、`state.blob` 与顶栏文件大小标签；点回「阅读」或「分栏编辑」时立即呈现最新 Markdown 内容与目录。
  - **清理生命周期**：关闭 `#reader` 或点击「← 上一文档」切换历史栈时，正确销毁 MindBraid 视图实例、撤销本地图片 ObjectURL，不遗留事件监听或定时器。

#### 关键交互细节：键盘、Esc 与视觉隔离
- **Esc 分层保护**：
  - DoNote 全局禁用 `Esc` 误关外层 `<dialog>`。
  - MindBraid 内部的快捷演说（Quick Presentation）、保存 Deck 放映、节点行内编辑、搜索下拉和装饰浮层均依赖 `Esc` 退出。
  - 在 `.donote-mindbraid-host` 容器的冒泡/捕获边界上，当 MindBraid 处于内部活跃交互态时允许 MindBraid 的 `Scope` 消费 `Esc` 并调用 `event.preventDefault(); event.stopPropagation();`，确保绝不会冒泡关闭 `#knowledgeTreeDialog` 或 `#reader`。
- **主题与暗黑模式映射（`mindbraid-host.css`）**：
  - 全部 47 个 Obsidian CSS 变量（`--background-primary`、`--background-secondary`、`--background-modifier-border`、`--interactive-accent`、`--text-normal`、`--text-muted`、`--font-interface`、`--font-monospace`、`--radius-s/m`、`--size-2-*/4-*` 等）全部限定定义在 `.donote-mindbraid-host` 作用域内，映射到 DoNote 既有主题变量（`--surface`、`--panel`、`--line`、`--accent`、`--ink`、`--muted`），亮暗模式与 5 套配色自动同步。
  - 监听 DoNote 主题/暗黑属性变化和 `DoNoteI18n` 语言切换，动态调用 MindBraid 的 `setAppearanceMode('light' | 'dark')` 和 `setMindMapLanguage('zh-CN' | 'en')`。
- **无障碍与自研 CSS 规范**：
  - `mindbraid-host.css` 中所有自研字号严格 `>= 12px`；所有按钮带清晰 `aria-label`/`title` 与键盘可达性。

---

## 6. 交付边界与留给实现计划（Builder）的事项

以下工程细化交由下一阶段 `writing-plans` 与实现阶段敲定：
1. `work/analog-notes/scripts/mindbraid/obsidian-browser-shim.ts` 中约 25–35 个 Lucide 图标的具体内联 SVG path 清单与 `Scope` 按键标准化细节。
2. `donote-engine-entry.ts` 对 `MindMapViewHost` 全部 33 个接口方法的精简实现与对 `src/obsidian/main.ts` 纯业务逻辑（`annotations`、`presentation-persistence`、`slideshow-persistence`、`mutation-history`、`topic/mutation/*`）的复用拆分。
3. `notebook.html` 与 `index.html` 的脚本挂载顺序（`mindbraid-host.js`、`mindbraid-ui.js` 在 `knowledge-tree-ui.js` 之前或协同加载，引擎本体 `.mjs`/`.css` 坚持按需懒加载）。
4. 自动化验收脚本 `tools/tests/test-mindbraid.mjs`（Playwright 无头实机测试）：覆盖静态门禁、懒加载零报错、知识脉络切入 `MD 导图`、新建模板导图、导入 `.xmind`、`Tab`/`Enter` 新增节点双向写回 Markdown、切换布局与风格配色持久化、Quick Presentation 启动与 `Esc` 退出不关弹窗、`md-preview.js` 双向切换同步、以及 `classic` / `spatial` 双模式视觉截图验收。
