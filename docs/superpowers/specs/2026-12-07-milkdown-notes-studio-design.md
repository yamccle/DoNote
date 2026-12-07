# DoNote × Milkdown Crepe 沉浸式所见即所得笔记写作台设计文档

> 日期：2026-12-07 | 状态：已确认（路线 B：Milkdown Crepe WYSIWYG）

## 1. 背景与目标

DoNote 目前在文献/PPT/视频/网页研读、知识脉络图谱、MindBraid 思维导图与课题研究工坊方面能力完整，但在**主动写作与长期知识沉淀**方面存在三大断点：
1. 新建记录依赖表单弹窗 + 轻量 `contentEditable`，缺乏沉浸式纸面写作体验；
2. `.md` 附件编辑仅提供裸 `<textarea>` 左右分栏，对不熟悉 Markdown 语法的用户门槛高；
3. 记录正文（`bodyHtml`）与 `.md` 附件双轨割裂，无法与 MindBraid、双链知识图谱和 PDF 反链自然互通。

本设计引入 MIT 协议高星开源引擎 **Milkdown Crepe（`@milkdown/crepe` 7.23.1）**，以**100% 离线懒加载引擎包 + 零语法门槛所见即所得写作台**形态深度嵌入 DoNote。

## 2. 选型与权衡

- **选用路线 B（Milkdown Crepe）**：面向大量不熟悉 Markdown 语法的用户，提供类似 Typora / Notion 的所见即所得（WYSIWYG）编辑体验，支持直观排版工具栏、`/` 斜杠插入菜单、选中文字浮动格式条、可视化表格编辑、KaTeX 公式即时预览、代码块语法高亮与本地图片块，同时底层严格输出标准 Markdown，确保与 MindBraid 和外部 `.md` 资料库完全互通。
- **对比放弃项**：
  - 路线 A（CodeMirror 6 Live Preview）：语法可见度更高，更偏极客，对非语法用户上手门槛高于 Crepe；
  - Tiptap / BlockNote：本质为富文本 JSON/HTML 模型，Markdown 往返有损或强依赖 React；
  - Vditor / Cherry Markdown：默认 CDN / 样式偏重 / 严格 CSP 冲突风险高。

## 3. 工程与合规约束

1. **零运行时依赖新增**：`@milkdown/crepe` 隔离安装在 `work/analog-notes/scripts/milkdown-build/`（`node_modules` 不入库），由 `scripts/build-milkdown.mjs` 编译为离线懒加载产物 `public/milkdown-engine.mjs` 与 `public/milkdown-engine.css`，不修改 `work/analog-notes/package.json`。
2. **严格 CSP 与 100% 离线**：构建阶段剥离所有外链 `@import`（如 Google Fonts），移除外部 CDN 字体请求，复写 CSS 变量映射到 DoNote 设计令牌，复用本地 `public/katex/` 样式与字体；零内联脚本、零 `eval`。
3. **单文件 ≤ 800 行 & GEB 协议**：所有自研 JS/CSS 按职责拆分，每个文件附带 `[INPUT]/[OUTPUT]/[POS]` L3 头并同步 `AGENTS.md`。
4. **向后兼容**：绝不破坏现有记录的 `bodyHtml`；旧记录打开时可无损查看或显式升级为 Markdown 笔记。

## 4. 系统架构与模块分工

### 4.1 离线引擎层
- `work/analog-notes/scripts/milkdown-build/package.json`：锁定 `@milkdown/crepe@7.24.0`。
- `work/analog-notes/scripts/milkdown-build/donote-milkdown-entry.ts`：封装 `createDoNoteMilkdownEditor(options)`，全中文化 Slash / Toolbar / Table / LinkTooltip / ImageBlock / Placeholder，暴露命令执行（供顶部新手工具栏调用）、本地图片 Blob 上传与 `proxyDomURL` 解析、`[[` 双链触发回调、站内 `donote://` 链接拦截、撤销/重做及选区文本读写。
- `work/analog-notes/scripts/build-milkdown.mjs`：通过 `esbuild` 输出 `public/milkdown-engine.mjs` 与净化后的 `public/milkdown-engine.css`（附完整 MIT 版权头）。

### 4.2 数据与生态融合层（`public/notes-studio-host.js`）
- **懒加载**：首次进入写作台或点击 `.md` 所见即所得编辑时按需加载 `milkdown-engine.mjs` 与 `milkdown-engine.css`。
- **Markdown-First 统一读写**：
  - 新建笔记创建标准 `type: 'paper'` 记录并挂载 `.md` 主附件（唯一真相源），保存时同步更新纯文本摘要到 `rec.body`、从首行 `# H1` 自动推导标题（未手动命名时）、提取正文 `#标签` 合并到 `rec.tags`。
  - 本地图片上传/粘贴直接落盘至当前记录附件 Blob，Markdown 写入相对文件名并通过 `proxyDomURL` 动态渲染 ObjectURL，离线与流式备份无断链。
- **多模态科研双链与自动反链**：
  - 支持在编辑器内键入 `[[` 或点击工具栏「插入双链」，检索全库笔记、PDF 文献、PPT 讲义、课程视频与网页收藏，自动附带 PDF 当前阅读页码（`?page=N`）或视频时间戳（`?t=S`）。
  - 插入标准可点击 Markdown 链接（`[标题](donote://note/<id>)` 或 `[资料 · p.N](donote://att/<fileId>?page=N)`），不懂语法的用户看到的是整洁的蓝色链接。
  - 保存时自动解析文档双链，同步写入 `rec.researchLinks`、`rec.relatedResources`、`rec.markdownCitations`，驱动：
    - `pdf-backlinks.js`：PDF 阅读器右上角「被引用 N」角标与侧栏自动计入笔记双链引用；
    - `knowledge-tree-data.js`：知识脉络思维树与关系图自动连线；
    - `workspace-search.js`：纯文本正文实时进入全局亚 50ms 检索。
- **本机 AI 写作助手**：复用 `reader-ai.js` 的 `getAiModelConfig` 与 `requestAiChatStream`，支持对选区或全文执行润色、扩写、提炼大纲、公式推导与中英互译。

### 4.3 沉浸式写作台 UI 层（`public/notes-studio-ui.js` + `public/notes-studio.css`）
- **三栏可折叠学术写作台**：
  - **顶栏**：标题直改、自动保存状态、**新手友好 WYSIWYG 排版工具栏**（标题/粗体/斜体/删除线/行内代码/列表/待办/引用/表格/公式/图片/插入双链/AI 助手/撤销重做）、右侧联动按钮（`思维导图`、`课题工坊`、`大纲与反链`、`导出 .md`）。
  - **左栏（可折叠）**：新建笔记与 4 套场景模板（空白 / 论文精读 / 实验记录 / 会议周报）、搜索过滤与笔记列表。
  - **中栏**：居中黄金行宽纸面画布 + Milkdown Crepe 编辑器 + `[[` 双链悬浮补全器 + AI 写作浮层。
  - **右栏（可切换）**：① 实时大纲 TOC（点击滚动定位）；② 本篇引用 & 反向链接（点击直跳伴随阅读器 PDF 页码/视频时间点）；③ MindBraid 实时导图分屏联动。
- **全站入口深度整合**：
  1. 左侧导航轨（`workspace-navigation.js`）新增「写作台」入口（快捷键 `Ctrl+Shift+N`）；
  2. `.md` 附件预览器（`md-preview.js`）编辑模式默认升级为 Milkdown 所见即所得，并保留「源码分栏」切换；
  3. 记录编辑器弹窗（`record-editor.js`）与右侧检视抽屉（`record-inspector-drawer.js`）提供「在写作台打开」直达入口；
  4. 完美适配经典学术（浅/护眼/暗色）与空间工作台双风格，遵守 `font-size >= 12px` 与 `Esc` 防误关守卫。

## 5. 验证计划
- 静态门禁：`test-static-gate.mjs`（行数 `<=800`、ESLint、TypeScript、CSP 零违规）
- 引擎构建自测：`test-milkdown-engine-build.mjs`
- 全链路 Playwright E2E + 多主题截图视觉验收：`test-notes-studio.mjs`
- 全量回归：`test-desktop-shell-integrity.mjs`、`test-mindbraid.mjs`、`test-md-preview.mjs`、`test-spatial-shell.mjs`
- 桌面端热更新至 `H:\DoNote\workspace\` 并复核完整性。
