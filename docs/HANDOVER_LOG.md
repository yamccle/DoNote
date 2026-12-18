# DoNote 跨端项目进度与交接总日志（追加式台账）

> **维护规则**：本文件为仓库内公开脱敏版跨端交接日志。每次重大改动、发版、联调或交接时，在下方「交接流水记录」最前追加一条记录并刷新状态看板。**严禁写入任何公网 IP、私密 Token、口令、签名私钥或本机绝对路径**。

---

## 当前状态看板（2026-12-18）

| 端 / 模块 | 当前基准 | 状态摘要 | 关键文档 |
| --- | --- | --- | --- |
| **Windows 桌面端** | `r187` (`26.1218.002`) | `r187` 已发布 GitHub Release（含悬浮托盘折叠拖拽、阅读位置冲突自愈与 SQLite 服务端对齐） | [HANDOFF.md](HANDOFF.md) · [releases/README.md](releases/README.md) |
| **Apple 原生端** | `build 184` (`26.1218.002`) | 53 项 `DoNoteCore` 测试 & 无签名通用 iOS 构建通过 | [Windows端修改意见-2026-12-18.md](Windows端修改意见-2026-12-18.md) |
| **云端服务端** | 2026-12-17 SQLite 生产版 | `deploy/sync-server/` 与 `tools/cloud-console/` 已合并入主仓并完成只读容器加固 | [阿里云服务器维护-2026-12-17.md](阿里云服务器维护-2026-12-17.md) |

### 当前跨端待办

1. **客户端适配批注版本条件写入与配额提示**：客户端适配 `annotation-base-seq-v1`（按空间 + 批注类型 + 文件 ID 持久化 `serverSeq`，提交携带 `baseSeq`，`409` 拉取解密合并后再有限重试），并友好处理 `413`（25 GiB 配额）与 `507`（5 GiB 物理磁盘写入保护）。
2. **备案通过后启用 Caddy HTTPS 与三端实机联调**：核实域名备案 → 通过 `tools/cloud-console/` 启用 Caddy HTTPS → 三端真机验证登录、SSE、分片上传、Range 下载及关闭公网 `4318`。
3. **Apple 184 真机与 Windows `r186` 双向联调**：在隔离账号实测跨设备时延、90 天会话、`profile/usage/achievements` 与 PDF 手写并发合并。

---

## 交接流水记录（最新在最前）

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
