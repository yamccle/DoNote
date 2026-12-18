# DoNote 跨端项目进度与交接总日志（追加式台账）

> **维护规则**：本文件为仓库内公开脱敏版跨端交接日志。每次重大改动、发版、联调或交接时，在下方「交接流水记录」最前追加一条记录并刷新状态看板。**严禁写入任何公网 IP、私密 Token、口令、签名私钥或本机绝对路径**。

---

## 当前状态看板（2026-12-18）

| 端 / 模块 | 当前基准 | 状态摘要 | 关键文档 |
| --- | --- | --- | --- |
| **Windows 桌面端** | **`r190` (`26.1218.005`)** | `r190` 已发布 GitHub Release（真·离线网页收藏 Schema v2 全栈上线，并根治微信公众号 `#imgIndex=N` 丢图、WebView2 补图被拦、非标 MIME 误丢与后台任务卡 5%） | [HANDOFF.md](HANDOFF.md) · [releases/README.md](releases/README.md) · [OFFLINE-WEB-CLIPPER-ARCH.md](OFFLINE-WEB-CLIPPER-ARCH.md) |
| **Apple 原生端** | `build 184+` | 已同步三层语义色彩、离线网页 Schema v2 与 `WebAssetDownloader` 锚点剥离/魔数嗅探加固，待在 Mac 环境跑 `swift test` 与真机验收 | [OFFLINE-WEB-CLIPPER-VALIDATION.md](OFFLINE-WEB-CLIPPER-VALIDATION.md) · [Windows端修改意见-2026-12-18.md](Windows端修改意见-2026-12-18.md) |
| **云端服务端** | 2026-12-17 SQLite 生产版 | `deploy/sync-server/` 与 `tools/cloud-console/` 已合并入主仓并完成只读容器加固 | [阿里云服务器维护-2026-12-17.md](阿里云服务器维护-2026-12-17.md) |

### 当前跨端待办

1. **客户端适配批注版本条件写入与配额提示**：客户端适配 `annotation-base-seq-v1`（按空间 + 批注类型 + 文件 ID 持久化 `serverSeq`，提交携带 `baseSeq`，`409` 拉取解密合并后再有限重试），并友好处理 `413`（25 GiB 配额）与 `507`（5 GiB 物理磁盘写入保护）。
2. **备案通过后启用 Caddy HTTPS 与三端实机联调**：核实域名备案 → 通过 `tools/cloud-console/` 启用 Caddy HTTPS → 三端真机验证登录、SSE、分片上传、Range 下载及关闭公网 `4318`。
3. **Apple 184+ 真机与 Windows `r190` 双向联调**：在隔离账号实测跨设备时延、90 天会话、`profile/usage/achievements`、离线网页 Schema v2 双向同步与 PDF 手写并发合并。

---

## 交接流水记录（最新在最前）

### [2026-12-18] Windows + Apple · 真·离线网页收藏 Schema v2 全栈发布与微信/代理全图修复（`r190`）
- **变更基准**：Windows `r190` / `26.1218.005`（tag `r190` → `2f9d093`，基于 `r188` 生成 720 KB 增量包，发布记录 `a5ce3b1`）；Apple `build 184+` 同步接入 Schema v2 与下载器加固。
- **核心改动**：
  - **离线网页收藏 Schema v2 全栈上线**（原本地 `r189` 合入 `r190` 统一发布）：引入内容寻址图片键（最终字节 SHA-256 前 16 位 `assetKey`）去重共享、SVG/MathML/KaTeX 离线公式渲染、画廊封面展示、WebView2 无痕渲染兜底、独立登录窗口采集、按需「补抓缺失图片」及 A4 离线 PDF 精读版；沉淀架构与验收文档 `docs/OFFLINE-WEB-CLIPPER-ARCH.md`、`docs/OFFLINE-WEB-CLIPPER-VALIDATION.md`。
  - **深度修复微信长文丢图、补图失效与后台任务卡 5%**：
    - `WebCaptureHost.cs` / `WebCaptureStage.cs` / `web-fetch.mjs`：新增 `StripUrlFragment()` 统一剥离 `#imgIndex=N` 等 URL 锚点；过滤 `data:`/`blob:` 非网络响应；先触发 `GetContentAsync()` 再并发落盘；新增 `SniffImageMime()` 归一化 `image/jpg`/`pjpeg`/`x-png` 并对 `application/octet-stream` 执行字节魔数嗅探；放行 WebView2 `repair` 补图页主文档导航并支持 **无 Referer → 原文 URL → 站点 Origin** 三策略自动轮换与绕过负缓存；补齐长文滚屏上限与浏览器阶段实时进度推送。
    - `web-capture.js` / `web-reader.js` / `web-library.js`：统一剥离 `#fragment` 匹配资源；完善 `DoNoteTasks('web-capture')` 状态机并在 `error`/`cancel`/补图/升级收尾时强制收敛，彻底消除左下角永久卡在 `5%`。
  - **Apple 端同步防同类坑**：在 `WebAssetDownloader.swift` 与 `WebArchiveHTML.swift` 补齐 `stripFragment(_:)`、`sniffImageMime(_:data:)` 与非图片防盗链回退无 `Referer`，并新增 `WebArticleSchemaV2Tests.testAssetFragmentStripAndMimeSniff()`。
- **验证证据**：`tools/release.ps1` 全套门禁通过（静态门禁 237 文件 `<=800` 行、一致性校验、CRDT、CSP/10k DOM、研究工坊、PDF/PPT/MD/推理/工作台 1030 MiB PDF、翻译加速、`r188 → r190` 升级与回滚、多步在线更新链、用户级安装器覆盖与安全卸载、RSA-2048 签名）；真实代理 Fake-IP 环境下实测 15 图微信公众号长文，首次采集与「补抓缺失图片」均达到 **15/15 完整离线（0 缺图）** 且任务终态正确收敛；GitHub Release `r190` 已发布。

### [2026-12-18] Windows · 全站三层语义色彩体系、三档可选强度、栏目自选色与 Theme Pack SDK v1.2（`r188`）
- **变更基准**：`r188` / `26.1218.003`（tag `r188` → `40509c6`）
- **核心改动**：
  - 新增 `semantic-colors.css` 与 `semantic-tones.js` 单一真源语义色彩层，统一 8 类文件格式色（PDF/PPT/MD/DOCX/视频/音频/图片/网页）与 7 大栏目 + 创作三台 + 8 组自定义栏目哈希槽，全部满足亮/暗模式 WCAG AA `>=4.5:1`，采用低权重 `:where(...)` 选择器零冲突兼容外置皮肤包。
  - 消除历史跨页硬编码撞色，全站贯通资料库画廊/列表（8 类专属占位 SVG 图标）、总览继续阅读、侧栏主导航、栏目顶栏色标、文件夹继承色、阅读器多开标签、写作台列表、研究工坊来源芯片与详情附件行。
  - 在「设置 → 外观与阅读」落地 A/B/C 三档「语义色标强度（克制微光 / 清晰直觉 / 高辨识色条）」、两项独立着色开关与栏目管理器 8 色自定义选择器（含完整中英双语），并将外置皮肤包规范迭代至向后兼容 `schemaVersion: 1` 的 Theme Pack SDK v1.2。
- **验证证据**：`tools/release.ps1` 全套门禁（静态门禁 233 文件 `<=800` 行、5 套官包 + SDK v1.2 门禁、CRDT、CSP/10k DOM、研究工坊、PDF/PPT/MD/视频/工作台/升级回滚/安装器、RSA-2048 签名）全绿通过，并完成 Playwright 多模式视觉截图复核与本机升级 SHA-256 校验。

### [2026-12-18] Windows · 悬浮托盘支持折叠与拖拽定位、根治阅读位置修订冲突反复弹窗
- **核心改动**：
  - `window-tray.js` / `workspace-windows.css` / `i18n-dict.js`：底部悬浮托盘（「研读笔记板」「独立阅读窗」等）新增 `⋮⋮` 自由拖拽手柄（支持双击复位、视口安全夹紧与缩放自适应）及 `›` 一键折叠为紧凑圆形图标按钮，状态持久化至 `localStorage`，避免遮挡阅读器侧栏底部按钮。
  - `notebook-v2.js` / `reader-session.js`：新增 `BroadcastChannel('donote-state-sync-v1')` 跨窗口状态修订同步与 `commitStatePatch` 冲突自动重读合并重试；`persistReading` 遇并发或跨窗（如独立伴随阅读窗 / 后台同步）导致的 `revision` 滞后时自动拉齐最新状态并无损合入阅读位置，彻底消除「阅读位置未存档：另一个窗口已修改资料」反复弹窗。

### [2026-12-18] Sync · 合并 SQLite 生产服务端与跨端交接日志至 Windows 主仓
- **变更内容**：
  - 将 2026-12-17 晚生产迁移版 `deploy/sync-server/`（含 `state-store.mjs`、`maintenance.py`、`donote-maintenance.*`、`test-maintenance.mjs` 及更新版 `sync-v1.mjs`/`sync-blobs.mjs`/`server.mjs`）与 `tools/cloud-console/` 并入主仓，消除双端仓库分叉；
  - 新增 `docs/阿里云服务器维护-2026-12-17.md`、`docs/Windows端修改意见-2026-12-17.md`、`docs/Windows端修改意见-2026-12-18.md`、`docs/HANDOVER_LOG.md` 与 `deploy/sync-server/GEMINI.md`；
  - 精简 `outputs/` 仅保留运行依赖基线 `r122`、最新正式版 `r186` 与离线模型包 `DoNote-Models-x64-2026-11-23.zip`。

### [2026-12-18] Windows · 发布 `r186` (`26.1218.001`)
- **变更基准**：提交 `5114442`（tag `r186`）、文档提交 `85f4d2b`
- **核心改动**：在 `sync-foundation.js` 延后游标与指纹落盘并改为按会话排队忙时补跑；在 `achievement-cards.js` 修复零分钟初始化与设备桶重复累计；在 `knowledge-tree-ui.js` 修复大图 `fitCanvas` 缩限裁切；完成全门禁、本机覆盖更新与 GitHub Release `r186` 发布。

### [2026-12-17 晚] Server · 阿里云 ECS 完成 SQLite 迁移与容器加固
- **变更内容**：生产索引由 JSON 迁移至 `data/state.sqlite`（2 空间 / 775 记录 / 803 附件 / 21.05 GB 零差异核验）；完成 34 项系统更新重启；启用只读容器根文件系统、每 10 分钟健康探针与每 6 小时 SQLite 在线备份（保留 28 份）；详情见 [阿里云服务器维护-2026-12-17.md](阿里云服务器维护-2026-12-17.md)。
