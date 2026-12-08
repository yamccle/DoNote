# DoNote 项目阶段性工程与产品报告（截至 `r169` / `26.1169.0115`）

> **报告日期**：2026-12-08  
> **当前正式版本**：`r169`（`26.1169.0115`，源码提交 `c7d072e`）  
> **基准完整安装包**：`r167`（`26.1167.0113`） · **增量更新路径**：`r167 → r168 (638 KB) → r169 (759 KB)`  
> **代码仓库**：`H:\WorkSpace\DoNote_work` / `https://github.com/yamccle/DoNote`

---

## 1. 项目定位与演进全景

**DoNote** 是一款本地优先（Local-First）的 Windows 桌面端多模态知识精读与课题研究工作台。项目发轫于模拟集成电路（IC）学术论文推导与问题追踪，经过连续数十个正式修订版本的体系化迭代，已成长为打通 **「多格式资料管理 → 深度精读与公式级翻译 → 批注高亮与双向回跳 → 思维导图与所见即所得写作 → 实证驱动的 AI 研究工坊 → 加密备份与跨机协同」** 全链路的桌面知识操作系统。

### 核心架构特征
- **零构建前端 + 原生桌面壳**：前端工作台全部采用原生 ES / 经典模块化脚本与 CSS 变量令牌（无重型前端打包构建黑盒），桌面端以 C# WinForms + Microsoft Edge WebView2 为宿主，内嵌独立 Node.js（`v24.22.1`）本地桥与 Python（`3.12.10`）离线语音/排版翻译运行时。
- **单一真相构建体系**：桌面工作台经 `work/analog-notes/scripts/build-desktop-workspace.mjs` 统一装配，所有静态资源、严格 CSP 策略、桌面扩展脚本与版本号均保持单一数据源，消除热更新与正式安装包之间的壳层漂移。
- **强数据主权与加密安全**：核心资料、附件与批注完全存于本机 IndexedDB 与用户目录；AI 凭证永不进入渲染进程，支持本机 Windows DPAPI 与跨电脑便携主口令保险箱（`PBKDF2 120k + AES-256-CBC + HMAC-SHA256`）；在线更新清单强制经离线 RSA-2048 私钥签名、宿主内嵌公钥验签。

---

## 2. 代码库体量与模块分布（实测统计）

截至 `r169`（不含第三方 vendor/引擎打包文件），全仓库自研源码与自动化测试分布如下：

| 模块目录 | 职责定位 | 自研文件数 | 代码总行数 | 质量约束 |
| --- | --- | ---: | ---: | --- |
| `work/analog-notes/public/` | 工作台 UI、双轨布局、多格式阅读器、高亮批注、写作台、导图、知识脉络与 AG-UI 研究工坊 | 145 | 53,267 | 单文件 `<= 800` 行 · 字号 `>= 12px` |
| `work/desktop/` | WinForms + WebView2 宿主、自绘可缩放窗框、设置中心、便携加密保险箱、更新器与安装向导 | 61 | 19,556 | C# 5 / .NET 4.x `csc` 零警告编译 |
| `tools/tests/` | 静态门禁、工作台回归、浏览器安全审计、研究工坊、MD/PPT、云备份、更新链与安装器验证 | 34 | 8,434 | 隔离临时目录运行，零污染用户数据 |
| `work/ai-bridge/` | MCP 外部助手授权网关、AG-UI 1.0 运行时与 `/api/sync/v1` 内容寻址同步服务 | 8 | 1,986 | 细粒度权限与防 SSRF 校验 |
| `work/analog-notes/scripts/` | 桌面工作台统一构建脚本与离线单文件 HTML 打包脚本 | 5 | 331 | 确定性构建 |
| **合计** | **全链路桌面应用 + 自动化测试体系** | **253** | **83,574** | **221 个 `work/` 文件 100% 满足 GEB L3 契约与 `<= 800` 行红线** |

---

## 3. 本阶段（`r167 → r169`）核心交付与关键根因修复

在最近的连续迭代周期中，项目重点攻克了 **创作闭环、安全便携、空间工作台与原生桌面质感** 四大维度：

### 3.1 `r169`（`26.1169.0115`，本次发布）核心成果
1. **Markdown 精读 6 色高亮与批注系统**（`ebdf93f`）
   - 采用 SRP 双文件分层：`md-annotations-core.js`（368 行，数据与 DOM 锚定引擎）+ `md-annotations.js`（688 行，浮窗与侧栏控制器）+ `md-annotations.css`（520 行），通过桥接点挂载至 `md-preview.js`（保持 `<= 800` 行）。
   - 支持 **6 种语义色板**（暖黄·重点 / 青绿·结论 / 湖蓝·概念 / 柔粉·疑问 / 琥珀·灵感 / 鸢紫·方法）、划词即现毛玻璃浮条、点击正文高亮原地换色/编辑批注、避开 `.katex-mathml` 的文本偏移索引与 KaTeX 公式保护、上下文指纹防编辑重锚定、右侧可折叠按色/仅批注过滤侧栏、一键沉淀研究笔记与导出批注 Markdown。
   - 完整接入 IndexedDB `md-marks/{profileId}/{fileId}`、崩溃暂存恢复、完整备份导入导出与回收站彻底删除清理闭环。
2. **全站内置确认弹窗与 WebView2 脚本弹窗兜底**（`ca0ca7d`）
   - 彻底解决桌面端原生 `window.confirm()` 显示 `yams-one.example 显示` 的视觉割裂问题：在 `workspace-motion.js` 实现贴合日/夜主题的 `<dialog id="donoteConfirmDialog">`，将全站 10 个模块共 **18 处**原生 `confirm()` 全部无损替换（零残余 `confirm/alert/prompt`）。
   - 在 `Program.cs` 与 `WebPageWindow.cs` 增设宿主级 `AttachScriptDialogGuard`（关闭默认脚本弹窗并通过 `ScriptDialogOpening` 以 `"DoNote"` 标题接管），构筑前端 + 宿主双层防线。
3. **无边框桌面窗口 8 方向自由拖拽缩放**（`2fb136f`）
   - **根因诊断**：`WindowChrome.cs` 原先 `Padding` 为 `0`，顶部 `chromePanel` 与下方 `WebView2` 子窗口严丝合缝盖满 `0px` 边缘，吃掉了 Win32 `WM_NCHITTEST` 消息，导致鼠标悬停边角无法触发缩放。
   - **根治方案**：新增 `SyncResizePadding()`，常态留出 DPI 自适应 `5px` 同色隐形缩放热区并绘制 `1px` 主题细外框；将四角捕获热区扩大至 `14px` 提升抓握灵敏度；最大化时自动归零 `Padding.Empty` 确保零边距贴边。经 9 点真机 Win32 `WM_NCHITTEST` 实测全部精准命中 `HT_*`（10–17）。
4. **窄屏左侧导航栏根治优化**（`7eb63d0`）
   - **根因诊断**：`theme.css` 的 `#workspaceRail` 使用 `overflow: auto` 未隐藏原生滚动条，窄矮窗触发 `17px` 竖向粗滚动条挤压 `52px` 窄轨，连锁触发底部横向滚动条；同时 `.rail-divider` 在居中 flex 下宽度坍缩为 `0px`，且经典窄屏纯图标态未启用悬停 Tooltip。
   - **根治方案**：统一 `overflow-y: auto; overflow-x: hidden; scrollbar-width: none`，增加窄矮屏（`<=700px` 高度）紧凑节奏、恢复 `22px` 居中细分割线并新增 `isRailIconOnly()` 全场景启用悬停说明浮窗。经 `960×640` / `960×500` / `1440×860` 三分辨率实测，横向溢出与滚动条占用均为 `0px`。
5. **成就闪卡解锁隔离与应用图标校验修复**（`e7877b5`）
   - `achievement-cards.js` 新增 `getUnlockedDeck()` 严格限制「上一张/下一张」与方向键仅在已解锁卡牌间切换，将分页胶囊移入底栏统一排版。
   - 排查并修复本机热更新编译漏传 `/win32icon` 导致的图标丢失，并核验 `r169` 增量包内 `DoNote.exe` 内嵌 Win32 图标数 = `1`。

### 3.2 `r167 – r168` 关键里程碑回顾
- **`r168`（`26.1168.0114`）**：落地 `AiPortableVault.cs` 移动硬盘跨电脑主口令加密保险箱、Antigravity 风格 6 分区双栏设置中心，以及新一代空间工作台（Spatial Shell）深度重构（浮层 `@` 联想、Container-Query 响应式 3 卡 Bento、线性 SVG 多标签条，零影响经典学术模式）。
- **`r167`（`26.1167.0113`）**：集成离线 Milkdown Crepe 所见即所得写作台、左轨「创作与研究」三色分组、以及桌面端与更新器 10+ 项可靠性加固（4 路并发拉取清单、HTTP `Range` 断点续传、文件锁退避重试与 `update.log` 诊断日志）。

---

## 4. 质量工程与 `r169` 发布门禁实测结果

本次 `r169` 经 `tools/release.ps1` 在完全隔离的临时目录中从干净提交 `c7d072e` 重新构建并跑通全部 **9 项发布级门禁**（无跳过项）：

| 门禁项 | 验证核心内容 | `r169` 实测结果 |
| --- | --- | --- |
| `static-gate` | 221 个文件 `<= 800` 行、GEB L3 契约头、`>= 12px` 字号、跨脚本词法重名、ESLint `no-undef`、TypeScript `allowJs` | **PASS**（0 错误） |
| `release-consistency` | `runtime-lock.json` / `docs/releases/README.md` / `docs/HANDOFF.md` 版本元数据一致性 | **PASS** |
| `sync-and-crdt` & `browser-audit` | 无墙钟批注 CRDT 交换律/幂等性、跨账号 403 隔离、CSP 防 XSS、万级记录检索性能 | **PASS**（10k DOM 搜索 `20.20 ms`） |
| `research-studio` & `repro-highlight` | 10/10 多模态检索（`p95 = 10 ms`）、三态引文核验、真实 PDF 引用高亮与返回清除 | **PASS** |
| `md-preview` & `ppt-media` & `reasoning` | MD 渲染/本地配图/内链/**6 色高亮批注与持久化**、PPT 原生视频播放、AI 思考档位流式增量 | **PASS** |
| `workspace`（16 大子套件） | 超大 PDF（1030 MiB 区间流式读）、记录编辑器、草稿内置弹窗恢复、目录树、视频字幕、端到端备份恢复演练 | **PASS**（16/16 全绿） |
| `cloud-backup-transport` & `translation-acceleration` | 网盘同步目录与 WebDAV 逐字节往返、百度/OpenAI/GGUF 翻译加速与术语对齐 | **PASS** |
| `upgrade-and-rollback` & `online-update-chain` | `26.1168.0114 → 26.1169.0115` 真实覆盖升级、中断自动回滚、多步更新规划与资料/模型零损保护 | **PASS** |
| `setup-installer` & `rsa-manifest-signature` | 安装向导全新安装/覆盖升级/安全卸载验证 + 离线 RSA-2048 清单数字签名 | **PASS** |

### `r169` 正式产出物校验清单
- **增量补丁（GitHub 发布）**：`DoNote-Update-26.1168.0114-to-r169.zip`（`776,961` 字节，27 文件）  
  SHA-256: `2af1060529456a41793bb55f0188f549dca1374e77415b495e8d0bf961a80386`
- **签名发布记录（GitHub 发布）**：`DoNote-r169-release.json`（`1,666` 字节，RSA-SHA256 已签）  
  SHA-256: `10937cc68579dea97628d87f3875a854b767c42546050aa18da2f57fa7b6b914`
- **本地基线便携包（留存本地供 `r170` 差分）**：`DoNote-Windows-x64-r169.zip`（`1,096,541,001` 字节）  
  SHA-256: `48a382a312777e07905024ded47b2ec0a723f5618b1b22aaaae6d2ac72fecaf0`
- **本地安装向导（留存本地）**：`DoNote-Setup-x64-r169.exe`（`1,096,733,569` 字节）  
  SHA-256: `50d02af06f7685774b4291cf94249c6bcadfdf1fa1fcaa69b50cc963844bd2fa`

---

## 5. 架构健康度评估与下一阶段建议

### 当前优势
- **极高的可维护性纪律**：221 个核心代码文件严格维持在 `<= 800` 行，配合 GEB 三层分形文档（`AGENTS.md` + 文件 L3 头），新功能能够以插件桥接方式无痛生长（如 `md-annotations`、`mindbraid`、`notes-studio`）。
- **轻量高效的迭代分发**：借助 `r122` 运行依赖锁定与确定性差分补丁机制，每次包含前后端与 C# 宿主的综合更新仅需 `~600–800 KB`，用户软件内数秒即可完成安全升级。

### 建议后续演进方向
1. **Markdown 高亮批注深度打通全库检索与研究工坊**：当前 MD 高亮与批注已实现本机持久化、导出汇总、一键沉淀笔记及备份恢复；下一阶段可将 `md-marks/` 纳入 `workspace-search.js` 全文检索与 `evidence-engine.js` 研究工坊证据池，实现与 PDF/视频批注同等的一等公民检索体验。
2. **记住窗口尺寸与位置**：当前无边框窗口已支持 8 方向自由拖拽缩放，可在 `WindowChrome.cs` 增补关闭时持久化窗口 `Bounds` 与最大化状态（并在多屏显示器变更时自动钳制在可见工作区内），让下次启动直接恢复用户习惯的窗口几何尺寸。
3. **定期刷新完整安装包基线**：目前完整包基线为 `r167`（增量链仅 2 步 `r167 → r168 → r169`，非常短）；当后续累积到 4–5 个纯补丁版本或大依赖升级时，再统一发布一版完整安装包以保持首次安装后的在线升级链精简。
4. **补充仓库级开源/使用许可证文件与更新界面截图**：建议在后续版本中补拍新版空间工作台、Milkdown 写作台、MindBraid 导图与 Markdown 6 色高亮批注实景图放入 `docs/screenshots/`，进一步丰富仓库首页视觉呈现。
