# DoNote 发布回归

> L2 | 项目规则来自根目录 AGENTS.md。

- `test-static-gate.mjs` 零构建侵入前置六重静态门禁：校验 `work/` 全量自研文件 `≤ 800` 行红线、全量自研文件 GEB L3 `[INPUT]/[OUTPUT]/[POS]` 契约头、全站自研 CSS 禁止 `< 12px` 过小字号、`notebook.html` 零内联脚本、跨经典脚本顶层 `let/const/class` 重名冲突、`ESLint 9`（`no-undef` 等）AST 规则，以及 `TypeScript --allowJs` 语法与绑定诊断。
- `test-release-consistency.mjs` 核验 `docs/releases/runtime-lock.json`、`docs/releases/README.md` 与 `docs/HANDOFF.md` 的最新发行修订号与三段版本号严格一致。
- `test-desktop-host.ps1` 与 `DesktopHostProbe.cs` 编译全量桌面宿主 C# 5 源码，验证全局崩溃日志落盘（`%LOCALAPPDATA%\DoNote\logs` 不污染 `Data`）以及真实 DNS 解析防 SSRF（拦截 `127.0.0.1.sslip.io`、RFC1918、Fake-IP、IPv6 映射地址）。
- `test-release-update.ps1` 调用桌面更新器，验证真实版本替换和中断回退。
- `test-update-chain.ps1` 编译 `UpdateChainProbe.cs`。验证最小下载路径、缺包桥接和多步回退。
- `test-setup-installer.ps1` 调用 `make-installer.ps1`，在隔离目录与测试注册表键下验证安装器自检、全新用户级安装、覆盖升级保留 `Data`/`models`、安全卸载保留资料与完全卸载清理。
- `test-translation-acceleration.py` 验证 GPU 自适应探测、多段 JSON 批译解析与 OpenAI-Compatible 并发回环调用。
- `UpdateChainProbe.cs` 使用合成安装目录检查失败后可从前一版本继续。
- `test-workspace.mjs` 在独立浏览器中验证工作台与阅读器。字幕测试覆盖从进行中和已完成任务打开原视频。
- `workspace-translation.mjs` 由 `test-workspace.mjs` 调用，在真实浏览器模拟宿主下端到端验证 `PdfMathTranslate` 整页桥、`BilingualBook` 双语排版桥与 `openai` 翻译源链路。
- `workspace-excerpts.mjs` 由 `test-workspace.mjs` 调用，验证网页摘录回跳与单进程并发抓取、PDF 摘录追加、页面反向引用角标、扫描页离线识字入索引、隔离空账户备份恢复、右侧三面板、PPT 逐页批注/导出讲义/全文检索、Bento 总览、画廊/看板双视图、`Ctrl+K` 指令面板与聚合设置中心。
- `workspace-r139.mjs` 由 `workspace-excerpts.mjs` 调用，验证成就殿宇 10 张里程碑卡牌、每日打开/使用活跃足迹、GitHub 在线自动更新、侧边栏微层次、精简版 AI 管理页、篮板式全局拖拽投递与分拣台、统一后台任务中心及 `/api/sync/v1` 多端增量同步。
- `workspace-r140.mjs` 由 `workspace-excerpts.mjs` 调用，端到端验证目录卡片 60px 等高、成就殿宇隐藏开关、文献库默认按最近打开排序、四栏自适应设置框、视频多模态 AI 助教问答、研究方向降噪治理、行动导向指标计数、撤销凭证彻底清理、启动静默更新圆点、PDF/PPT 批注 CRDT 合并，以及多端协同页的云盘目录、画廊仅用本机封面与单份附件按需打开。
- `test-real-pdf.mjs` 测量真实长 PDF 与双栏论文的首次可阅读、目录树、中段摘录反向引用、多标签切换、跳末页、浏览器进程树峰值内存和索引续跑。样本不在时记为待验证。
- `test-folder-sync-merge.mjs` 验证云盘文件夹对齐的更新时间、删除标记和目录合并，不启动桌面程序。
- `test-sync-and-crdt.mjs` 验证批注 CRDT 零墙钟确定性合并（交换律与重入幂等）以及 `/api/sync/v1` 多账号同步附件归属隔离（跨账号读取拦截 `403`）。
- `test-browser-audit.mjs` 在无 `bypassCSP` 的真实无头 Edge 中端到端核验严格 CSP 拦截内联脚本/属性事件、双会话批注乐观锁合并、`beforeunload` 同步草稿快照恢复与万级记录 DOM `< 50ms` 检索渲染。
- `test-research-studio.mjs` 在真实无头 Edge 与回环 `ai-bridge` 服务下端到端验证统一证据检索引擎、15 题金标三态引文校验基准、三栏课题研究工坊（先提问自动推荐来源、多源勾选、三分区回答卡、问答反哺新来源、对比矩阵进草稿确认入库、张力图谱、审查官无出处断言补搜挂接、点击引用开全文预览、笔记不进证据池）以及 MCP `get_research_context` / `search_evidence` 权限隔离与实证回传。
- `test-ag-ui-runtime.mjs` 在真实无头 Edge 与回环 `ai-bridge` 下端到端验证 AG-UI 1.0 SSE 事件流协议、权限与私网 SSRF 拦截、多步工具调用轨迹、Human-in-the-Loop 中断审批（修订批准 / 拒绝 / 跨助手防劫持）、RFC 6902 `STATE_DELTA` 状态补丁防原型污染及工作台一键撤销回滚。
- `test-dual-platform-upgrades.mjs` 在隔离回环同步服务与真实无头 Edge 中端到端验证双端升级：`/api/sync/v1` 密文指纹回填、设备撤销 `DEVICE_REVOKED` 与 `profile/usage/achievements` 元数据同步；PDF 多笔画无损透传与历史碎片按页折叠；MD/PPT 伴生配图隐藏；用户名/在线时长/登录天数/经验值/成就卡片幂等合并；空间工作台彻底移除与旧 `spatial` 偏好平滑回退。
- `repro-highlight.mjs` 用真实可检索 PDF 端到端验证点击引用后的原文句子高亮：首次高亮、返回清除、再次同页高亮、跨页高亮，以及悬浮条 `✕` 关闭并清除高亮。补足 `test-research-studio.mjs` 使用假 PDF 无法覆盖高亮的缺口。
- `test-md-preview.mjs` 在真实无头 Edge 中验证 `.md` 附件预览：前置元信息、标题锚点与目录、GFM 表格、highlight.js 代码高亮、任务列表、脚注、KaTeX 行内/块公式、外链 `rel=noopener` 与原始 HTML 脚本清除。
- `test-milkdown-engine-build.mjs` 与 `test-notes-studio.mjs` 分别验证 Milkdown Crepe 离线懒加载包（MIT 版权头与零外链 CDN）以及沉浸式所见即所得笔记写作台全链路（首屏懒加载零污染、模板新建、KaTeX/表格渲染、新手排版工具栏、多模态 PDF 页码双链自动同步 `pdfBacklinksFor` 与知识脉络图谱、MindBraid 同屏分屏导图及 `.md` 预览器所见即所得编辑）。
- `test-ppt-media.mjs` 在真实无头 Edge 中验证 PPT/PPTX 交互预览：内嵌视频原生 `<video controls src="blob:...">` 播放挂载、音视频不转 Base64、SVG 脚本净化、`slide:*` 页内跳转、`Ctrl+滚轮` 缩放、右侧 AI 精读页签、静态安全讲义导出与 500 MB 体积上限。
- `test-ambient-media.mjs` 在真实无头 Edge 中验证 `DoNoteAmbientMedia` 微动效渐进增强：空清单零 404 静默回退、成就卡悬停与 3D 预览静音循环播放、总览空状态插画挂载与偏好开关抑制。
- `README.md` 说明测试入口、依赖和覆盖范围。

[PROTOCOL]: Update this header on change, then check AGENTS.md

- test-web-capture-v2.mjs 使用合成图文、隔离浏览器、模拟响应与重建附件 ID 验证跨端网页协议、失败补图不写入和 v1 独立 PDF。

- test-desktop-host.ps1 -CaptureProbe 编译 WebCaptureProbe.cs 并在隔离的 WebView2 测试动态 DOM、合并静态配图和 PDF。可选 -CaptureUrl 连接公开站点，使用临时工作台和本机代理。
