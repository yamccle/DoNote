<!--
[INPUT]: 源码目录与工具入口
[OUTPUT]: Windows 工程索引及离线网页验收入口
[POS]: 仓库根目录
[PROTOCOL]: 变更后核对 AGENTS.md 和版本一致性门禁
-->

# DoNote

DoNote 是本地优先的跨学科知识精读、文献管理与课题研究工作台。桌面端使用 C# WinForms、WebView2 和本地工作台。

- `work/desktop/` 提供 Windows 宿主、四栏自适应设置中心、GitHub 静默检查与在线自动更新、本地更新器和离线服务入口。
- `work/analog-notes/public/` 提供工作台、三栏课题研究工坊（源文本沙盒、三态引文核验、AG-UI 多步 Agent 协同与 HITL 审批、对比表/张力图/审查官/溯源闪卡与草稿箱）、篮板式拖拽分拣入库、后台任务中心、十张成就殿宇卡牌、研究方向降噪治理、编辑器、PDF、PPT 及视频双语字幕与多模态 AI 助教问答界面。
- `work/analog-notes/scripts/` 构建桌面工作台和便携 HTML。
- `work/ai-bridge/` 提供外部助手 MCP 接口（含研究上下文与按需证据检索/分页阅读/批注读取）、AG-UI 1.0 本地科研 Agent 实时事件流与 HITL 中断恢复（`/v1/ag-ui/*`）、本机授权与 `/api/sync/v1` 多端增量同步协议（含账号维度附件归属隔离、批注级确定性 CRDT 合并、SSE 实时推送及底层加解密协议原语）。
- `work/video-runtime-build/` 只纳入两个已修改的翻译源码目录。运行依赖按发布锁定文件读取。
- `web/` 提供 `donote.top` 官网与 `app.donote.top` 零知识 E2EE PWA 网页工作台（含三层语义色彩、离线网页 v2 阅读、学者成长同步、409/413/507 协议适配与双端口本地预览 `web/dev-server.mjs`，详见 `web/AGENTS.md`）。
- `tools/release.ps1` 从 Git 提交构建并核验发布包；`tools/sync-site-release.mjs` 联动刷新官网发布元数据。
- `tools/tests/` 使用隔离资料和合成附件检查关键流程（含 `test-static-gate.mjs` 静态门禁、`test-release-consistency.mjs` 与 `test-web-app.mjs`）。
- `docs/releases/` 记录恢复基线、构建方法和运行依赖。runtime-lock.json 中 r122 运行依赖与最新构建分别维护，离线网页专项测试见 tools/tests/test-web-capture-v2.mjs。
- `docs/HANDOFF.md` 是换手说明：当前版本与标签、本机工具路径、构建/发布/测试命令和硬性约定。
- `docs/QUICKSTART.md` 是快速掌握总览：目录地图、工具链、发布与热更新流程、测试门禁与硬性约定。

保持 WebView2 存储来源与更新互斥锁兼容。变更前要有迁移和升级验证。
编译产物、旧阶段目录、安装资料和模型留在 Git 之外。
