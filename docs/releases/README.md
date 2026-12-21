<!--
[INPUT]: 版本清单、源码标签和已验证包
[OUTPUT]: 正式版 r193 与历史版本索引
[POS]: Windows 发布与重建记录
[PROTOCOL]: 变更后核对 AGENTS.md 和版本一致性门禁
-->

# DoNote 发布与重建

## 恢复基线

`source-baseline-recovered` 记录开始整顿时工作区中的正式源码。其中已包含尚未发布的新建记录界面。现有目录没有可核验的历史 Git 提交，不能据此把旧 ZIP 归到某个提交。

r122 完整包的版本清单为 `26.1121.0068`。其文件名和 SHA-256 位于 [运行依赖锁定文件](runtime-lock.json)。保存该 ZIP 供离线重建。构建只从中读取 WebView2 DLL、Node、Python 及翻译运行依赖（含 `video-runtime/` 构建期资源；发布包不携带这些目录）。主程序、更新器、工作台、Python 工作脚本和 AI 桥逻辑从源码提交重新构建。

## 发布

使用 Windows x64、PowerShell 7、Git、Windows .NET Framework 编译器和 Edge。工作台检查需要 Playwright。可通过 `DONOTE_PLAYWRIGHT_MODULE` 指向 Playwright 模块。

从源码工作区根目录执行以下命令。将 `$outputs` 设为存放正式发布包的目录。r130 的独立工作区使用主工作区的 `..\..\outputs`。

```powershell
$outputs = '.\outputs'
$runtime = Join-Path $outputs 'DoNote-Windows-x64-2026-11-21-r122-交互优化.zip'
$previous = Join-Path $outputs 'r159\DoNote-Windows-x64-r159.zip'
pwsh -File tools/release.ps1 -Revision r160 -Version 26.1160.0106 `
  -RuntimeArchive $runtime -PreviousReleaseZip $previous -OutputDirectory $outputs
```

脚本读取干净的 Git 提交，并导出独立源码目录。通过工作台、升级回退和 ZIP 校验后，三个文件一起进入本次修订的目录。每次发布递增修订号和版本号，`-PreviousReleaseZip` 选择上一版完整包。运行依赖继续使用锁定的 r122 完整包。构建失败时，可用 `-KeepStage` 保留临时构建目录。

增量包、完整包和发布记录都包含源码提交和运行依赖校验值。发布记录也包含上一版完整包和两个新 ZIP 的 SHA-256。保持检查通过的提交与发行标签对应。Windows 编译器版本和 ZIP 时间戳会影响整个包的字节值，重建以相同源码和依赖为准。

## GitHub 在线自动更新资产规范

在「设置 → 资料与系统 → 检查在线更新」查询正式版。新更新器列出可校验的发行资产，按下载总量选择通往最新正式版的路径。路径可以包含多份增量包，或由完整包接续增量包。

1. Release 标签使用修订号，例如 `r177`（保持 `\Ar[0-9]+\z` 以兼容在线更新链）。三段版本号自 `r176`（`26.1176.0122`）之后统一采用 **`YY.MMDD.NNN`**（年份后两位.月日四位.当天三位序号，例如 `26.1214.001`，界面展示为 `v26.1214.001`），标题包含该版本号（如 `DoNote r177 (26.1214.001)`）。最新正式版标记为 `Latest`。
2. **三件套标准资产命名**（均由 `tools/release.ps1` 自动生成并校验）：
   - 发布元数据清单：`DoNote-<tag>-release.json`（含 `version`、`baseVersion` 与 `artifacts[].sha256`）
   - 增量包 `DoNote-Update-<基础版本号>-to-<tag>.zip` 需要与待更新版本精确匹配。
   - 完整包 `DoNote-Windows-x64-<tag>.zip` 可以从较低版本直接安装。
3. 每份包通过 SHA-256、大小和版本校验，再交给独立更新器。更新器逐步备份与安装，只在整条路径结束时重启 DoNote。某一步失败后，更新器尝试回退该步。保留安装目录内的资料和用户模型。

## 发布记录

| 修订 | 版本 | 标签 / 提交 | 日期 | 备注 |
| --- | --- | --- | --- | --- |
| r194 | 26.1221.004 | tag `r194` → `f563ccf` | 2026-12-21 | **仅发布增量补丁（`r193 → r194`，701 KB；本地同步产出完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r194-release.json` 与 `SHA256SUMS.txt`）**：**全端数据完整性深度修护（12 项独立审计缺陷全量清零 + 附件查表 243× 批缓存提速 + 服务端/Web 已同步上线）**——服务端与客户端双层加固云端孤儿清理范围（`blob-gc-scoped-v2` 跨空间保护、活跃分片上传保护、`unreferencedAt` 24h 宽限期、空库强制全拉与回收站保护及旧版拒删）；Phase 1 合并后重建 Phase 2 上传队列并新增上传中途并发编辑/删除检查点安全合并；新增 `meta-base-seq-v1` 阻断新设备首次加密同步盲覆云端元数据；同批重复附件复用待写缓存与缺失回源；`/blobs/check` 按 1,500 项自动分批突破 5,000 上限；Windows 伴随窗绑定原用户会话、跨窗切用户自动暂存草稿并关窗，IDB 事务层 `expectedProfileId` 拦截跨用户写入；修复改标题保视频字幕（`commitStatePatch`）与 JSON 空库备份按 ID/SHA-256 完整恢复；Web 端实现按会话不可变快照隔离自动保存、`accepted=0` 版本冲突草稿留存与正文未改逐字节保留桌面富文本 `bodyHtml`；修复官网发布摘要 5 列解析并补齐摘要非日期门禁；将 E2EE 附件查表升级为内存批缓存（1,000 项 `292.2ms → 1.2ms`）并同步补齐 Apple 端快照回退与离线目录保真源码。基于 r193（26.1221.003） |
| r193 | 26.1221.003 | tag `r193` → `cfec652` | 2026-12-21 | **仅发布增量补丁（`r192 → r193`，674 KB；本地同步产出完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r193-release.json` 与 `SHA256SUMS.txt`）**：**多端同步全链路深度加固（8 项实测修复 + Web/Apple 同源补齐）**——新增 `resolveExistingEncryptedBlob` 上传前确定性密文预检（含 `DNE2 → 旧 DNE1` 回退，0 字节秒过并自愈服务端缺失的 `e2eeBlob`）；将 `hydrateE2eeIndexFromServer` 提前至 Phase 0、批量单次写盘 `localStorage` 并对全量口令解密失败立即抛出 `E2EE_PASSPHRASE_MISMATCH`；`onBatchCheckpoint` 通过 `bumpRecordRevisionForCheckpoint` 对齐远端 `updatedAt`/`rev` 并接入 `signal`/`withRetry` 且不静默吞错；严格分离 `localProfileId` 与 `remoteProfileId`（兼容旧 `metaEnvelope` AAD）；`409` 批注合并重试同步刷新 `pushedDigests` 并回写本地；分离真实网络速率统计、修复 `skipTag()` 横跳、对齐 `25.0 GB` 配额与切换节点清缓存；同步修复 Web `sync-client.js`（已热发布至 `app.donote.top`）与 Apple `LocalSQLiteStore` / `AppViewModel` 孤儿 GC fail-closed 与 `409` 拉取游标。基于 r192（26.1221.002） |
| r192 | 26.1221.002 | tag `r192` → `4517bfe` | 2026-12-21 | **仅发布增量补丁（`r191 → r192`，651 KB；本地同步产出完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r192-release.json` 与 `SHA256SUMS.txt`）**：**紧急修复切换节点 URL 后 E2EE 密文索引丢失导致误判孤儿附件与全量重传的严重缺陷**——将 `computeE2eeScope` 改为仅绑定加密口令（不再绑定节点 URL）；在 `sync-protocol.js` 新增 `hydrateE2eeIndexFromServer` 与 `collectLiveBlobHashesSafe`，在上传附件和孤儿扫描前自动向服务端零写入回填权威 `cipherSha256` 映射（回填失败中断上传以防盲目重传）；孤儿清理默认保留 24 小时宽限期并对未解析附件 fail-closed 拦截误删。基于 r191（26.1221.001） |
| r191 | 26.1221.001 | tag `r191` → `5ff35c3` | 2026-12-21 | **仅发布增量补丁（`r190 → r191`，645 KB；本地同步产出完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r191-release.json` 与 `SHA256SUMS.txt`）**：**Windows 端补齐 `annotation-base-seq-v1` 条件写入、`409` CRDT 合并重试、`413`/`507` 非循环停传与 12-19~12-21 合规及交互动效修护**——新增 `sync-protocol.js`，按空间与批注类型持久化 `serverSeq`/`baseSeq`，遇 `409` 自动拉取并做 CRDT 合并后有限重试（同步补齐 MD 批注重推）；遇账号配额 `413` 或磁盘保护 `507` 立即停传并保留本地原件（不再重试 3 次或循环压垮剩余队列，仍支持单文件超 `2 GiB` 跳过）；合入 `donote.top` 静态备案直出与三站 `robots.txt`、`web/app/styles/controls.css` 与 `workspace-transitions.css` 数字纸墨交互动效；修复 3 处 `<12px` 字号门禁、复合搜索框双圈焦点环与 Spotlight 鼠标聚焦外框。基于 r190（26.1218.005） |
| r190 | 26.1218.005 | tag `r190` → `2f9d093` | 2026-12-18 | **仅发布增量补丁（`r188 → r190`，720 KB；本地同步产出完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r190-release.json` 与 `SHA256SUMS.txt`）**：**真·离线网页收藏（Schema v2）全栈上线与微信/代理环境深度修复**——支持内容寻址配图去重（SHA-256 前 16 位 `assetKey`）、SVG/MathML/KaTeX 离线公式保真、画廊真实封面、独立 WebView2 渲染兜底、独立登录窗口采集与 A4 PDF 精读版；并根治微信公众号 `img.currentSrc` 末尾带 `#imgIndex=N` 锚点导致全量丢图、WebView2 `repair` 补图页被拦截、老图床非标 MIME（`image/jpg`/`pjpeg`/`x-png`/`application/octet-stream`）误丢及补图/升级后后台任务永久卡在 `5%` 的缺陷（实测微信 15 图长文首抓与补图均为 `15/15`、0 缺图）。基于 r188（26.1218.003） |
| r189 | 26.1218.004 | tag `r189` → `159c170` | 2026-12-18 | 本机覆盖，未推送。离线网页 Schema v2、配图去重与补图、公式、封面、浏览器兜底、登录采集与 PDF 精读。r188 增量包 732,400 字节，另含便携包、安装器、RSA-SHA256 签名清单和校验和。运行依赖锁仍为 r122。 |
| r188 | 26.1218.003 | tag `r188` → `40509c6` | 2026-12-18 | **仅发布增量补丁（`r187 → r188`，750 KB；便携完整包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r188-release.json` 与 `SHA256SUMS.txt`）**：**全站三层语义色彩体系、三档可选强度（克制微光 / 清晰直觉 / 高辨识色条）、三项外观设置、栏目自选识别色与外置皮肤包 SDK v1.2**——新增全站单一真源语义色彩层 `semantic-colors.css` 与 `semantic-tones.js`，统一 8 类文件格式令牌（`--ft-pdf`..`--ft-web`）与 7 大栏目 + 创作三台 + 8 组自定义栏目自动哈希槽（`--cat-*`），全量通过亮/暗四底色 WCAG AA `>=4.5:1` 校验；消除 `workspace-polish.css`、`workspace-home.css`、`knowledge-tree.css` 与 `knowledge-tree-extras.css` 历史硬编码跨页撞色，贯通资料库画廊/列表（含 8 类专属占位 SVG 图标）、总览继续阅读、侧栏主导航、栏目顶栏色标、文件夹栏目色继承、阅读器多开标签、写作台列表、研究工坊来源芯片与记录详情附件行；在「设置 → 外观与阅读」新增「语义色标强度」「栏目与文件夹身份着色」「文件格式与阅读标签着色」及「自定义栏目识别色」快捷入口（支持在栏目管理器为任意栏目挑选 8 色/自动默认色点并完成双语覆盖）；将外置皮肤规范演进至向后兼容 `schemaVersion: 1` 的 **Theme Pack SDK v1.2**（`docs/THEME-SDK.md`、`create-theme-pack.mjs` 与 `test-theme-packs.mjs` 防 `!important` 劫持守卫）。基于 r187（26.1218.002） |
| r187 | 26.1218.002 | tag `r187` → `35beabf` | 2026-12-18 | **仅发布增量补丁（`r186 → r187`，642 KB；便携完整包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r187-release.json` 与 `SHA256SUMS.txt`）**：**底部悬浮托盘支持一键折叠与自由拖拽定位、根治阅读位置修订冲突反复弹窗，并合入 2026-12-17 阿里云 SQLite 生产服务端与运维控制台源码**——在 `window-tray.js` / `workspace-windows.css` / `i18n-dict.js` 为底部悬浮托盘（「研读笔记板」「独立阅读窗」等）新增 `⋮⋮` 自由拖拽手柄（视口安全夹紧、窗口缩放自适应、双击复位）与 `›` 一键折叠为紧凑圆形图标并持久化至 `localStorage`，不再遮挡阅读器侧栏底部按钮；在 `notebook-v2.js` 与 `reader-session.js` 新增 `BroadcastChannel('donote-state-sync-v1')` 跨窗口状态修订同步与 `commitStatePatch` 冲突自动重读合并重试，根除跨窗或并发写入导致「阅读位置未存档：另一个窗口已修改资料」反复弹窗；同步合入 `deploy/sync-server/`（`state-store.mjs`、`maintenance.py`、systemd 定时备份与 `annotation-base-seq-v1` 条件写入支持）与 SQLite 适配版 `tools/cloud-console/`。基于 r186（26.1218.001） |
| r186 | 26.1218.001 | tag `r186` → `5114442` | 2026-12-18 | **完整发布（`r185 → r186` 增量补丁 633 KB、便携完整包 933 MB、安装向导 933 MB、RSA-2048 签名记录 `DoNote-r186-release.json` 与 `SHA256SUMS.txt`）**：**承接 2026-12-18 跨端审计清单，修复同步游标提前提交、设备分钟数重复累计、忙时漏同步与知识脉络大图裁切**——在 `sync-foundation.js` 将 `writePushedDigests` 与 `writeSyncCursor` 延后至工作台校验、解密及本地提交完成后确认，且对 `repushBundles`/`onBatchCheckpoint` 并发到达的增量不越界推进游标；将 `scheduleAutoSync` 改为按会话 `autoSyncPendingProfileId` 排队并在取消/退出登录时清理；在 `achievement-cards.js` 修复 `markTodayActive(0)` 与 `exportForSync` 不再初始化/回写全局总数并移除 `daysCount * 5` 估算，保证 `60+10` 跨端幂等汇总为 `70`；在 `knowledge-tree-ui.js` 让 `fitCanvas()` 基于 `computeCanvasBounds` 自适应缩放至 `0.1` 下限并同步滚轮/按钮缩放下限 `0.15`。基于 r185（26.1217.001） |
| r185 | 26.1217.001 | tag `r185` → `ec11893` | 2026-12-17 | **仅发布增量补丁（`r184 → r185`，777 KB；RSA-2048 签名记录 `DoNote-r185-release.json` 与 `SHA256SUMS.txt`）**：完整便携包与安装向导（934 MB）已在 `outputs/r185` 本地生成，GitHub 资产待补传。**修复桌面端与 Apple 端用户名、在线时长、登录天数、经验值与成就闪卡跨端同步，彻底移除「新一代空间工作台」并补齐双端回归门禁**——`/api/sync/v1` 元数据新增 `profile` / `usage` / `achievements`，通过每设备 G-Counter 与只增集合合并实现幂等同步，桌面端 `achievement-cards.js` 新增 `exportForSync` / `mergeFromSync` / `exportUnlockedMap` / `mergeUnlockedFromSync`，Apple 原生端由 `ScholarSyncProtocol.swift` 与 `AppViewModel+SessionLifecycle.swift` 对齐并在 Apple 仓 Web 侧新增 `scholar-sync.js` 适配层；彻底删除 `spatial-shell/home/dock` 及其样式、设置切换项、双语文案、测试与官网宣传，旧 `spatial` / `atelier-glass` 偏好自动回退 `classic`；新增 `tools/tests/test-dual-platform-upgrades.mjs` 门禁并登记至 `docs/HANDOFF.md`。基于 r184（26.1216.001） |
| r184 | 26.1216.001 | tag `r184` → `668d527` | 2026-12-16 | **仅发布增量补丁（`r183 → r184`，536 KB）**：**修复文件夹拖拽入库无响应、AI 接入单文件上限扩至 2048 MiB，并对齐 Apple 端 90 天会话与设备下线协议**——在 `file-drop-triage.js` 与 `theme-packs.js` 的 `drop` 事件首帧同步捕获文件与目录句柄，彻底解决异步主题校验清空 `DataTransfer` 导致普通文件夹拖入无反应问题；将 `work/ai-bridge/server.mjs`（含 `openapi.json`、`AI接入指南.md`、`ai-management.js`）单文件上限由 `100 MiB` 升至 `2048 MiB` 并放宽流式传输超时至 `1800s`；同步 `deploy/sync-server/`、`web/app/` 与 Windows `PrivateSyncHost.cs`/`sync-*.js` 支持 `clientType: "desktop"` 90 天 `as_` 会话、`/api/auth/refresh` 滑动续期、`DELETE` 与 `X-DoNote-Device-Id` 透传，在「设置 → 多端协同」新增单设备强制下线及清理 30 天前离线设备，并修复 `sync-v1.mjs` 中 `callerDeviceId()` 返回布尔值的缺陷。基于 r183（26.1215.003） |
| r183 | 26.1215.003 | tag `r183` → `14fb0ed` | 2026-12-15 | **仅发布增量补丁（`r182 → r183`，745 KB）**：**软件层「统一身份成长卡 × Theme SDK v1.1 插槽」原生融合与四套旗舰外置皮肤包（像素书院 2.0 / 瑞士精密仪器室 / 松烟雅集书斋 / 晨露玻璃花房）全量随包首发**——新增公共成长引擎 `scholar-progress.js`（`window.DoNoteScholar`），将「个人账户卡（名称/方向/切换入口）」与「6 维真实经验等级、进度条、称号与成就殿宇直达入口」原生融合于左下角统一卡 `.rail-profile-dock`（含 56px 折叠态 3px 迷你进度条、`#pgScholarCard` 旧皮肤自动防重保护，并在设置中心「通用」提供成长等级开关与「皮肤徽章 / 保留头像」切换及完整双语字典）；升级 `theme-packs.js` 与 `docs/THEME-SDK.md` 暴露声明式插槽 `ctx.setProfileCardSkin / refreshProfileCard` 并补全 `test-theme-packs.mjs` 安全与体量门禁；随包首发并全部接入统一卡插槽的四套全新昼夜双态外置皮肤（`pixel-guild-v2` 9-Slice 阶梯切角+20 枚零重复像素图标+眨眼提灯猫头鹰、`precision-lab` 光学实验室/示波暗室+12 段 VU 遥测、`ink-vermilion` 生宣朱丝栏/松烟描金+动态篆刻印章+四眼线装针脚、`solarpunk-conservatory` 晨露磨砂玻璃/荧光生态舱+5 阶段成长生态瓶）。基于 r182（26.1215.002） |
| r182 | 26.1215.002 | tag `r182` → `440c0a2` | 2026-12-15 | **仅发布增量补丁（`r181 → r182`，433 KB）**：**彻底修复在线更新检查触发 GitHub API `403 (rate limit exceeded)` 失败问题**——新增 `OnlineUpdateFeed.cs` 并升级 `LocalUpdate.cs` 与 `build.ps1`，优先通过 `HEAD /releases/latest`、`raw.githubusercontent.com`、`releases.atom` 与 Releases CDN 的 RSA-2048 签名清单（`DoNote-*-release.json`）及 `HEAD Content-Length` 规划单跳/多跳更新路径（0 次消耗 `api.github.com` 60 次/小时共享配额），对 `403/429` 限流立即快速失败并给出明确中文提示不再空耗重试。基于 r181（26.1215.001） |
| r181 | 26.1215.001 | tag `r181` → `9cb14ae` | 2026-12-15 | **仅发布增量补丁（`r180 → r181`，484 KB）**：**PC 端多端协同零知识账号密码登录、单飞 401 自动续签与服务端会话持久化**——在「设置 → 多端协同」新增「账号密码登录（推荐）\| 访问令牌（Bearer Token）」双模式切换器与完整中英双语覆盖（新设备默认账号模式、存量 Bearer Token 老设备零破坏回显）；新建 `sync-auth.js` 认证边界层并在 `sync-crypto.js` 导出与 Web/服务端逐字节一致的 `deriveWebAuthHash`，在 `sync-transport.js` 接入 12 小时提前续签、多路并发 401 单飞自动恢复与改密/限流即时熔断；扩展 `PrivateSyncHost.cs` DPAPI 配置与 `auth-login / auth-logout / probe-health` 原生代理及 C# 侧 PBKDF2-HMAC-SHA256 续签，修复 `ThemePackSync.cs` 云端皮肤同步路由（`/api/sync/v1/*`）与字段（`sinceSeq`）；升级 `deploy/sync-server/server.mjs` 仅存 `SHA-256` 会话摘要至 `state.json`，重启容器三端不掉线。基于 r180（26.1214.004） |
| r180 | 26.1214.004 | tag `r180` → `7fbc226` | 2026-12-14 | **仅发布增量补丁（`r179 → r180`，468 KB）**：**修复写作台长文档大纲纵向挤压成细线与知识脉络关系图向上/向左拖拽撞墙上限**——为 `notes-studio.css` 的 `.ns-outline-item`、`.ns-note-item`、`.ns-link-card` 与 `.ns-right-empty` 补齐 `flex: 0 0 auto` 与 `min-height: 30px`，大纲视图改用紧凑 `2px` 间距、清晰 H1–H4 层级、完整 `title` 悬停提示，并修正 `extractOutline` 误删标识符下划线（如 `CLOCK_DCC_BK`）；移除 `knowledge-tree-ui.js` 与 `knowledge-tree-extras.js` 拖拽节点/分组框与右键插入的 `x>=8 / y>=8` 下限，新增四向无限画布 `computeCanvasBounds`，同步升级连线 SVG 动态负坐标 `viewBox`、`fitCanvas()` 居中适配、迷你导航地图与高清 PNG/SVG 导出。基于 r179（26.1214.003） |
| r179 | 26.1214.003 | tag `r179` → `d8daa67` | 2026-12-14 | **仅发布增量补丁（`r178 → r179`，622 KB）**：**修复外置皮肤包跨源脚本/样式被 WebView2 拦截及并发双挂载竞态**——将 `ThemePackHost.cs` 中皮肤虚拟主机 `https://themes.yams-one.example` 访问权限由 `CoreWebView2HostResourceAccessKind.Deny` 修正为 `Allow`（解决 `https://yams-one.example` 跨源加载外置皮肤 `runtime.js` / CSS / `@font-face` 报「脚本加载失败」的宿主缺陷）；为 `theme-packs.js` 引入单调 `mountToken` 消除启用皮肤时并发两次挂载脚本的竞态并显式暴露样式加载错误；在 `test-theme-packs.mjs` 增加 `CoreWebView2HostResourceAccessKind.Allow` 自动化回归守卫。基于 r178（26.1214.002） |
| r178 | 26.1214.002 | tag `r178` → `1f68d81` | 2026-12-14 | **仅发布增量补丁（`r177 → r178`，686 KB）**：**开源协议合规加固、完整 35 份随包许可证与公有仓库全仓脱敏**——为直接导入 `PyMuPDF`/`pdf2zh`/`BabelDOC` 的 3 个隔离 Python 桥接脚本补充显式 AGPL-3.0 协议头，新增 `pdfmathtranslate-src/MODIFICATIONS.md` 与 `bilingual-book-maker-src/MODIFICATIONS.md`；将 15 份缺失上游许可证（FFmpeg/x264/x265 GPL-2.0、PyAV BSD-3、BabelDOC/EbookLib AGPL-3.0、PyMuPDF 声明、思源宋体 SIL OFL 1.1、Milkdown/MindBraid/faster-whisper/llama.cpp/KaTeX/Inference MIT、Tesseract Apache-2.0、Helsinki-NLP CC-BY-4.0 与 `THIRD-PARTY-SOURCES.md` 对应源码索引）纳入 `docs/licenses/` 并接入 `build.ps1` 自动随包打包（共 35 份）及同步落盘 `video-runtime/fonts/OFL.txt`；完善关于弹窗（32 项拆清 DocLayout-YOLO 与 GPL-2.0+）及官网 AS-IS 与用户文献版权边界声明；全仓脱敏移除所有公网 IP、个人本机用户名路径与私人设备名占位符（0 泄露）。基于 r177（26.1214.001） |
| r177 | 26.1214.001 | tag `r177` → `bfd7cbf` | 2026-12-14 | **仅发布增量补丁（`r176 → r177`，617 KB）**：**启用新日期版本号规范（`vYY.MMDD.NNN`）、新版「关于 DoNote」弹窗（完整 31 项开源致谢与协议）及官网非商业合规声明**——重构 `#aboutDoNote` 为无顶栏一体化圆角卡片（Logo 灵感闪卡彩蛋、可一键复制环境诊断信息的 `v26.1214.001 · Windows x64` 胶囊、等高胶囊快捷入口「检查更新 / 更新日志 / 官方网站」），新增 `desktop-about.js` 完整呈现全部 31 项核心开源组件致谢、上游仓库链接、许可证徽章与合规声明并支持中英/暗色无缝切换，`Program.cs` 新增 `open-licenses-dir` 直达 `docs\licenses\`；同步完善 `web/site/index.html` 个人非商业学习研究免责声明与 31 项完整开源致谢入口。基于 r176（26.1176.0122） |
| r176 | 26.1176.0122 | tag `r176` → `077a028` | 2026-12-14 | **仅发布增量补丁（`r175 → r176`，645 KB）**：**安全加固、宿主进程托管、废弃旧云备份退场与包体瘦身**——根治 DPAPI 空令牌覆盖隐患（`PrivateSyncHost.cs` + `sync-foundation.js` + `sync-realtime.js`：「刷新状态」只读不写盘，同地址非显式清空保留旧令牌）；封堵外置皮肤 `pixel-guild` 仅按 ID 字符串自动信任绕过（`ThemePackHost.cs` 实时比对官方脚本 SHA-256 下发 `officialBundledVerified`）；加固 `safeRichHtml` / `richPlainText` / `md-preview.js` 防 XSS 并为本地图片 URL 缓存增加 200 条上限防内存泄漏；新增 `ProcessSupervisor.cs`（Windows Job Object `KILL_ON_JOB_CLOSE` 托管全量 Python/Node/LLM 后台子进程、消除裸 `async void` 崩溃风险并自动清理历史热更新备份）并重构 `Program.cs` 消息分发路由；正式退场旧版 WebDAV / Google Drive 云备份（删 `CloudBackup*`、`desktop-cloud-backup.js` 与孤立模型脚本，净减 1,449 行），完整保留并自洽内聚「网盘文件夹对齐（`FolderSync`）」；裁剪 `ocr/` 15 个非 LSTM 冗余变体与 `katex/` 未压缩脚本/旧字体（桌面 `workspace/` 由 `132.4 MB → 98.1 MB`），并在 `stage-runtime.ps1` 跳过无用 `gradio` 与第三方 `tests/`（运行期清单由 `49,539 → 39,078` 项，干净阶段运行时减重 `~779 MB`）。基于 r175（26.1175.0121） |
| r175 | 26.1175.0121 | tag `r175` → `ebefc20` | 2026-12-14 | **仅发布增量补丁（`r174 → r175`）**：**外置热更新皮肤包引擎（Theme Pack SDK v1）、全站 100% 英文国际化覆盖与六栏设置中心重构**——新增受更新保护的 `Data\themes\` 只读虚拟主机与热重载引擎（`ThemePackHost.cs`、`ThemePackSync.cs`、`theme-packs.js`/`theme-packs.css`：`@layer` 级联保护、拖拽文件夹/`.zip`/`.dntheme` 原子热安装、双缓冲 CSS 热重载、Style Settings 四类富参数微调、脚本 `scriptsSha256` 哈希信任、私有云皮肤同步、社区静态索引 SHA-256 验签安装、`Ctrl+Shift+Alt+0` 应急逃生、通用四色原生标题栏同步，附官方示范皮肤 `bundled-themes/pixel-guild/` 与脚手架 `tools/create-theme-pack.mjs` / `docs/THEME-SDK.md`）；重构分域双语词典（`i18n.js` + `i18n-dict*.js`）并修复 `<textarea>` 属性漏译、动态属性回滚、原生顶栏 `chrome:` 栏目与 Tooltip 同步及全部实机数据态英文覆盖（Playwright 1,042 → 0 残留）；修复研究工坊窄屏顶部模型胶囊与底部提问栏重叠；重构设置中心「通用」与「外观与阅读」信息架构、外置皮肤包导入与动作分层、5 枚色板英文单行齐平、设置搜索清空键与防掀开隐藏面板修复及「退出软件」防误触独立行。基于 r174（26.1174.0120） |
| r174 | 26.1174.0120 | tag `r174` → `ac50544` | 2026-12-13 | **仅发布增量补丁（`r173 → r174`）**：**DNE2 按块随机读取加密全栈升级、私人零知识网页端与私有云运维控制台**——桌面端同步引擎新增 **DNE2 256 KiB 分块随机加密**（`sync-crypto.js`、`sync-foundation.js`、`sync-transport.js`：持久化 `DNE2` 元数据防重复推送降级、将 `metaEnvelope` 与批注纳入脏摘要防空游标膨胀、DPAPI 启用后口令仅驻留内存清除 `localStorage` 明文）；服务端 `sync-v1.mjs` / `deploy/sync-server/` 全面加固（严格防 `X-Forwarded-For` 伪造、畸形 URI 400 防崩、空拉取零写盘、HTTP `Range/206` 按块读取、单人账号防爆破限流、临时提取码下载与存量 DNE2 迁移工具）；新增 **`donote.top` 官网与 `app.donote.top` 私人零知识网页端**（DNE2 流式 PDF/音视频、原生零知识 PPTX 渲染与全屏放映、Markdown 嵌套配图并发解密、60 分钟免密刷新、分屏 KaTeX 编辑与多端响应式优化）；新增 **本地零信任 SSH 私有云桌面运维控制台**（`tools/cloud-console/`）。基于 r173（26.1173.0119） |
| r173 | 26.1173.0119 | tag `r173` → `1cede1f` | 2026-12-11 | **仅发布增量补丁（`r172 → r173`）**：**私有云同步引擎与大文件传输全面升级**——新增服务端 **4 MB 分片断点续传**（`/api/sync/v1/uploads`）、两级分桶 CAS (`blobs/ab/cd/`)、启动清扫残留 `.tmp`、**安全孤儿附件垃圾回收（`/blobs/gc`）**与 `401` 防爆破限流（`sync-blobs.mjs`）；Windows C# 宿主 `PrivateSyncHost.cs` 新增仅监听 `127.0.0.1` 随机端口的**零 Base64 本地流式二进制代理**，解除 48MB JSON 上限并消除大视频 3–4× 内存膨胀；客户端升级 **密钥绑定确定性 E2EE（`DNE1` 兼容）**实现跨设备秒级去重、**两阶段解耦提交**（先秒传笔记/批注/MD 6 色高亮/阅读进度，再后台按小文件优先流式传附件并分批落盘检查点）、仅推脏记录、单分片 3 次指数退避重试与失败隔离；重构同步健康 Hero 卡新增**零溢出实时进度条、前置速率（KB/s）与 ETA、暂停按钮、内置「清理孤儿空间」交互栏与「大文件按需拉取」策略开关**；**彻底修复重启后 DPAPI 访问令牌因冷启动死锁未能自动回填的问题**。基于 r172（26.1172.0118） |
| r172 | 26.1172.0118 | tag `r172` → `2d90e03` | 2026-12-11 | **重大完整发布（安装向导 + 便携完整包 + `r171 → r172` 增量补丁）**：新增 **私有云服务器增量同步与 C# DPAPI 安全代理**（`PrivateSyncHost.cs` + `sync-transport.js`：Windows DPAPI 加密存储服务器地址/令牌/E2EE 口令并由宿主原生代理穿透 CSP/CORS，资料库默认**全量同步**含 PDF/视频/音频/图片/MD 6 色高亮/阅读进度，单文件默认上限 `2048 MB`，支持编辑 5s 后自动增量推送与近 20 条可追溯活动日志）；**重构「设置中心 → 多端协同」UI**（Obsidian Sync × Linear × Apple iCloud 风格 Hero 状态卡、4 色云端空间水位条、折叠式连接与 E2EE 卡片、全量开关矩阵、已连接设备列表，并为设置侧栏 6 大分类配齐线性 SVG 图标与同步状态微点，清理 `#backup` 重复入口）；升级 `work/ai-bridge/sync-v1.mjs` 支持 `mdAnnotations`、`reading`、32 GiB 默认配额与分类型存储统计；修复 `test-setup-installer.ps1` 在 PS 5.1 下生成反斜杠 ZIP 条目的兼容性问题。基于 r171（26.1171.0117） |
| r171 | 26.1171.0117 | `d77ac1a` | 2026-12-10 | **仅打包增量补丁（`r169 → r171`）**：合入 `ui-opt-r170` 全量无障碍与动效优化（空间暗色可读性 P0 修复、点击热区 ≥24px、字号 ≥12px、暗色对比度 ≥4.5:1、英文模式译文/双行导轨补齐、Milkdown 对比度与 `--muted` 序号、按压/导轨/退场交互动效、任务托盘与窄屏批注侧栏避让、`WindowChrome.cs` `GetDpiForWindow` DPI 缩放/消角死区/抗锯齿关闭按钮与 `--paper` 标题栏同色）；修复窄屏文件夹卡片操作钮 `:active` 指针拦截与模态退场期间 popover 阻塞；**修复研究工坊点击延迟数秒问题**（`openStudio()` 立即 `showModal()` 并发 8 路读取资料索引，实测弹出降至 ~29ms）。基于 r169（26.1169.0115） |
| r169 | 26.1169.0115 | tag `r169` → `c7d072e` | 2026-12-08 | **仅发布增量补丁**：新增 **Markdown 阅读 6 色高亮与批注系统**（划词浮条一键 6 色高亮、原地批注与点击换色气泡、防编辑上下文重锚定、保护 KaTeX 公式、右侧可折叠按色/仅批注过滤侧栏、一键沉淀研究笔记与导出批注 Markdown，并完整接入备份恢复与回收站清理）；**全站内置主题确认弹窗 `donoteConfirm`** 替换全部 18 处原生 `confirm()` 并新增 WebView2 `ScriptDialogOpening` 宿主兜底拦截（彻底消除 `yams-one.example` 弹窗）；**无边框桌面窗口 8 方向自由拖拽缩放**（常态 5px DPI 隐形热区 + 14px 四角捕获区 + 1px 主题描边 + 最大化 0px 贴边）；修复经典窄屏左侧导航栏双滚动条、分割线坍缩与图标悬停提示；修复成就闪卡「上一张/下一张」越界看到未解锁卡牌并优化底栏胶囊导航。基于 r168（26.1168.0114） |
| r168 | 26.1168.0114 | tag `r168` → `c85cbd6` | 2026-12-08 | **仅发布增量补丁**：新增**便携/主口令加密模式**（`PBKDF2 120k + AES-256-CBC + HMAC-SHA256` 将 AI 服务商与凭证写入随移动硬盘同步的 `Data\ai-hub-portable.json`，支持明文密码备注、本机 DPAPI 信任免重输、跨电脑输入一次口令解锁与「仅清空 AI 凭证」安全重置）；全新重构 **Antigravity 风格双栏设置中心**（6 分组、2 卡片界面布局选择、多分辨率自适应、全局底部 Toast 防遮挡弹窗关闭按钮）；**新一代空间工作台（Spatial Shell）全面打磨**（浮层 `@` 联想、Container-Query 响应式 3 卡 Neo-Bento、按需 HITL 横条、恢复阅读进度环与类型图标、侧栏去重与线性 SVG 多标签条，严格隔离零影响经典学术模式）。基于 r167（26.1167.0113） |
| r167 | 26.1167.0113 | tag `r167` → `dad14c5` | 2026-12-07 | **完整发布（便携包 + 安装向导）+ 增量补丁**：新增离线 **Milkdown Crepe 写作台**（所见即所得、新手格式栏、`/` 快捷插入、KaTeX、双链与 PDF 页码直达、`md-preview` 内联切换与实时字数、滚轮与窄屏自适应）；侧边栏「创作与研究」三色协调分组并清理重复顶栏按钮；**桌面端与更新器深度加固**（4 路并发清单、严格区分断网与验签失败、权限/空间预检、HTTP `Range` 断点续传 + 45s 停滞超时、350ms 句柄宽限 + 6 次重试、只读解除、回退 `%LOCALAPPDATA%\DoNote\Backups`、共享备份链与 `update.log` 诊断日志）。基于 r166（26.1166.0112） |
| r166 | 26.1166.0112 | tag `r166` → `7d21ac4` | 2026-12-06 | **仅发布增量补丁**：全软件 UI 深度复核与 6 大交互窗口（下线 `atelier-glass`、精细化 `Esc`、`Ctrl+K` 跨模态呼出、Markdown `Ctrl+S` 原地保存、PDF 划词 4 色胶囊、研究工坊 `[E#]` 语义统一与空态净化、非模态检视抽屉、伴随独立阅读窗等）。基于 r165（26.1165.0111） |
| r165 | 26.1165.0111 | tag `r165` | 2026-12-06 | **仅发布增量补丁**：多档界面架构（经典书房 / 新一代空间工作台）、动态多标签工作条、56px 极简侧栏导轨、Neo-Bento 首页、右侧停靠式 AG-UI Copilot 与 5 套配色亮暗双模式。基于 r164（26.1164.0110） |
| r164 | 26.1164.0110 | tag `r164` | 2026-12-06 | **仅发布增量补丁**：AG-UI 1.0 本地科研 Agent 协议运行时（`/v1/ag-ui/*`、SSRF 防护、HITL 中断恢复、JSON Patch 与 20 步撤销栈）。基于 r163（26.1163.0109） |
| r163 | 26.1163.0109 | tag `r163` | 2026-12-06 | **仅发布增量补丁**：全站英文界面国际化（可逆 DOM 翻译运行时与原生顶栏语言即时同步）。基于 r162（26.1162.0108） |
| r162 | 26.1162.0108 | tag `r162` | 2026-12-06 | **仅发布增量补丁**：新增 3 款圣诞手写启动画面与设置中心即时预览。基于 r161（26.1161.0107） |
| r161 | 26.1161.0107 | tag `r161` | 2026-12-06 | **仅发布增量补丁**：更新桌面端与工作台应用图标。基于 r160（26.1160.0106） |
| r160 | 26.1160.0106 | tag `r160` | 2026-12-06 | **仅发布增量补丁**：界面细节打磨与增量更新链路验证。基于 r159（26.1159.0105） |
| r159 | 26.1159.0105 | tag `r159` → `964cf63` | 2026-12-05 | **仅发布增量补丁**：Markdown 预览禁用模糊域名链接、公式与 Obsidian 语法屏蔽代码块/行内代码、本地图片与子文档精确目录匹配优先、行内代码 `.md` 排除外链并支持含空格路径、`h4`–`h6` 锚点与编辑/返回栈/下载状态同步、窄屏分栏高度与全屏布局修复；知识脉络修复默认关系图拉入文档与撤销栈、检查器与分栏打通 `.md` 附件预览与原地互链跳转、去重对称上下游关联、快捷键 `Esc` 关闭、新建便签包围盒防重叠、导出中文文件名与 720px 窄屏响应式适配。基于 r158（26.1158.0104） |
| r158 | 26.1158.0104 | tag `r158` → `0f9dfed` | 2026-12-04 | **仅发布增量补丁**：Markdown 预览本地图片按附件解析（`sourcePath` / 当前记录 / 同文件夹 / 全库唯一名，存量数据兼容；未导入显示可诊断占位且不再发起 404 请求）；子 Markdown 内链与行内代码写明的 `.md` 路径可点击跳转（原地打开 + 锚点定位 + 「上一文档」返回栈）；非 Markdown 本地链接阻止整页跳转；Obsidian `[[文档]]` / `![[图片]]` 预览层与导入层对齐；导入附件登记 `sourcePath`。基于 r157（26.1157.0103） |
| r157 | 26.1157.0103 | tag `r157` → `f765528` | 2026-12-04 | **仅发布增量补丁**：全局禁用 Esc 关闭弹窗改用显式关闭按钮；知识脉络 V4（自定义导图与「新建导图」、库内拉入文档、30 步撤销/重做 `Ctrl+Z`/`Ctrl+Y`、分组框拖动/重命名/改色/缩放/删除且新建不重叠、编辑文本框不被自动刷新打断、可拖拽分栏无缝预览窗（MD/PDF 翻页/音视频/图集/网页快照 + 历史栈）、删除画布便签与图片夹、推荐枢纽文档净化、类型筛选胶囊按当前视图统计并自动隐藏 0 计数与「全部显示」）。基于 r156（26.1156.0102） |
| r156 | 26.1156.0102 | tag `r156` → `8098f5d` | 2026-12-04 | **本地增量安装包**：知识脉络 V2 全面升级（左轨「研究工坊 / 知识脉络」双核专属色彩、默认 100% 全屏沉浸与窗口切换、点击空白画布取消选中全亮、空白右键新建可索引文本框/图片/图片夹与联动分组框、节点边缘 `+` 拖线直接关联、向右/左右平衡双侧导图切换、自定义快捷键录制弹窗、右下角迷你导航地图与一键导出高清 PNG/SVG）。基于 r155（26.1155.0101） |
| r155 | 26.1155.0101 | tag `r155` → `c832133` | 2026-12-04 | **完整发布 + 增量补丁**：苹果风极简 UI 全面精修（顶栏去重、毛玻璃粘性工具栏、直进极速笔记与 1.5s 自动保存、统一搜索与分段筛选）、单行图标富文本编辑器（Markdown 行首即时触发、`/` 斜杠菜单、可勾选待办、图片宽度预设）、文献库筛选防溢出与研究方向降噪治理、研究工坊草稿箱来源胶囊与内联展开、嵌套 Markdown 两阶段去重互链/配图折叠/子目录自动建夹与 `#小节锚点` 跳转、Finder 风格拖拽树形文件夹管理、成就殿宇/空状态氛围动态媒体，以及全新「知识脉络 · 思维树工作台」（思维树/关系图双视图、6 类节点自动聚合、环路消解、节点自由拖拽记忆、右键菜单与右侧点击即时正文/进度预览）。基于 r154（26.1154.0100） |
| r154 | 26.1154.0100 | tag `r154` → `68b9db1` | 2026-12-03 | **仅发布增量补丁**：课题研究工坊引文严谨核验（未附引文句降级、保留普通 JSON 代码块、纯附图客观徽章、`Shift+点击` 左栏同屏对照）、反哺参考笔记独立上下文与轻量会话恢复、视觉模型自动路由与右栏 5 工具模型/档位透传及先提问自动推荐；PPT 预览升级受控内联 SVG 舞台支持内嵌视频原生 `<video controls>` 播放与音频切换（音视频不转 Base64）、超链接与 `slide:*` 页内跳转、舞台选字与 `Ctrl+滚轮` 平滑缩放、右侧「AI 精读」页签、密码弹窗解锁、LRU 缓存、静态安全讲义导出与 500 MB 体积放宽；新增 `test-ppt-media.mjs` 纳入发布门禁。基于 r153（26.1153.0099） |
| r153 | 26.1153.0099 | tag `r153` → `124e263` | 2026-12-01 | **仅发布增量补丁**：修复 Markdown 预览文档自带目录锚点点击不跳转（锚点 slug 与标题对不上时按链接文字重映射；内部锚点统一显式 `scrollIntoView`，修复中文 fragment 在嵌套滚动容器中默认锚点导航失效）；`docs/HANDOFF.md` 补齐 r152 记录。基于 r152（26.1152.0098） |
| r152 | 26.1152.0098 | tag `r152` → `5b0f5aa` | 2026-12-01 | **仅发布增量补丁**：AI 多模型选择与思考强度档位（fast/balanced/deep 三档适配 DeepSeek 换模型 / OpenAI reasoning_effort / 通义 enable_thinking）；宿主流式捕获 reasoning_content；提问窗跨服务商模型下拉 + 思考强度三段控件；回答卡/PDF 侧栏折叠渲染模型思考过程；设置中心深度思考方式与默认档位。基于 r151（26.1151.0097） |
| r151 | 26.1151.0097 | tag `r151` → `88720ba` | 2026-12-01 | **仅发布增量补丁**：研究工坊查看器支持 PPT 幻灯片渲染、翻页与页码跳页；笔记预览改为 Markdown 渲染；查看器标签化并加宽左栏；PDF/MD 全屏保留原生标题栏；修复保存按钮误显示、目录锚点死链、pdf.js 偶发加载失败；仪表盘与左轨「近 7 天」口径统一为滚动窗口。基于 r150（26.1150.0096） |
| r150 | 26.1150.0096 | tag `r150` → `bfaf553` | 2026-11-30 | **完整发布**：Markdown 附件预览（打开即全屏、左目录 + 右正文、分栏编辑与保存回附件、GitHub 风格排版、目录/脚注/任务列表/代码高亮/KaTeX、单工具栏与滚动锁定、宿主原生标题栏显隐）；记录详情附件区置顶；延续 r147–r149 研究工坊与 MCP `index_library`。基于 r149（26.1149.0095） |
| r149 | 26.1149.0095 | tag `r149` → `a93274c` | 2026-11-30 | **仅发布增量补丁**：新增 MCP `index_library` 分批索引工具（外部助手可按 scope/limit 建索引，返回 indexed/remaining/total）；全库检索不再触发整库建索引（未指定来源时最多现场建 6 份）；同步队列新增进度条（同步 i/n、索引 i/n、发布快照）；安装器覆盖测试因 DoNote 运行被显式跳过，发布记录 `checks` 如实省略 `setup-installer`。基于 r148（26.1148.0094） |
| r148 | 26.1148.0094 | tag `r148` → `63349e4` | 2026-11-30 | **仅发布增量补丁**：修复 AI 助手连接器「立即同步」无反馈——手动同步时按钮显示「同步中…」，无待写入任务也会 toast 与状态栏时间提示，正在同步/未连接/编辑器占用均明确提示；新增手动同步回归断言。基于 r147（26.1147.0093） |
| r147 | 26.1147.0093 | tag `r147` → `d9c7ef1` | 2026-11-30 | 研究工坊改为「先提问后选源」：打开不再自动勾选资料，未选来源时全库检索并自动推荐相关来源（最多 4 份）；证据只锚定文章原文（PDF/视频/PPT/网页/批注），笔记仅作参考、不再进入证据池；点击 [E#] 直接打开文章预览并定位到引用位置，真实 PDF 命中句子高亮、返回时清除，修复阅读器顶部返回悬浮条 ✕ 无法关闭；首屏文案改为「直接提问」、「补全索引」收进更多菜单；新增真实 PDF 高亮回归测试并纳入发布门禁。基于 r146（26.1146.0092） |
| r146 | 26.1146.0092 | tag `r146` → `1651209` | 2026-11-29 | 全新「课题研究工坊（Notebook Studio）」：原生顶栏/侧轨/资料库四处醒目入口、默认 100% 全屏沉浸与左右拖拽分栏、双行完整标题、多图粘贴/拖拽/上传联合视觉提问、三态确定性引文核验与左栏同屏 PDF/视频原文检视、阅读器双向悬浮返回与一键截屏送回提问、四大科研工坊（对比表/张力图/审查官/简报闪卡）及 4 项 MCP 证据只读工具；同步完成 24 项安全与稳定性审计加固、全站视觉与信息密度打磨。基于 r144（26.1144.0090） |
| r145 | 26.1145.0091 | tag `r145` → `c7c4e2e` | 2026-11-29 | 重制 PDF 智能排版与整页对照工作台：内置混合矢量护航版面引擎（ONNX `DocLayout-YOLO` + 分栏优先递归 XY-Cut + PostScript `/Differences`/Advent 3B2/Wingdings 字形解码器，消除学术文献乱码）、原生 C++ 字库子集化与旋转页自适应归一化、双栏对照可选词 `TextLayer` 与四模式平滑切换；修复文献库默认排序下误亮 `筛选 · 1` 角标。基于 r144（26.1144.0090） |
| r144 | 26.1144.0090 | tag `r144` → `cc8b31d` | 2026-11-28 | 正交解耦「文献与划词翻译设置」与「AI 大模型服务商中心」（单一真实数据源持久化，支持一键复用大模型密钥与跨域名防密钥串台校验）；全面打通百度翻译 API（含标准版 QPS=1 自动节流、高级/尊享版 QPS=10 多批并发与 `action=1` 云端词库）及微软 Translator 在划词、整页保公式对照与智能排版双语中的高速批量翻译；打通「专业术语词库」全模式自动提示词注入与保公式预对齐；引入零构建侵入四重静态门禁（`<=800` 行、词法冲突、`ESLint no-undef`、`TypeScript allowJs`）并拆分重型阅读模块。基于 r143（26.1143.0089） |
| r143 | 26.1143.0089 | tag `r143` → `c9ed00f` | 2026-11-28 | 新增免管理员用户级安装向导 `DoNote-Setup-x64-r143.exe` 与便携 ZIP 双轨分发；实现文献翻译三级加速（极短标题轻模型级联、`@@id@@` 流式多段批译与进程常驻免卸载、可选 Vulkan GPU 卸载、以及带连接测试与跨视图热切换的 OpenAI 兼容并发 API）；完善退出页 `±5` 页后台预译、排版模式向上回滚与任意跳页、以及按文档聚合的任务中心进度卡片。基于 r142（26.1142.0088） |
| r142 | 26.1142.0088 | tag `r142` → `9ac136f` | 2026-11-26 | 完善一次确认的多段在线更新规划与回退、云盘同步文件夹目录对齐与按需校验读取，以及后台视频字幕任务直达原视频。基于 r141（26.1141.0087） |
| r141 | 26.1141.0087 | tag `r141` → `878f853` | 2026-11-25 | 修复未选择云盘仅打开查看「云端备份」设置时后台任务中心残留「正在读取设置…」常驻任务的问题（将只读状态查询与真实快照上传/下载任务严格解耦），加固本地备份任务结束收敛，并在 `LocalUpdate.cs` 支持纯补丁 GitHub Release 逐级桥接检索。基于 r140（26.1140.0086，GitHub 仅上传增量补丁包） |
| r140 | 26.1140.0086 | tag `r140` → `73c6897` | 2026-11-25 | 视频多模态 AI 助教问答（画面帧快照 + 双语字幕上下文 + KaTeX + 时间码跳播）、四栏自适应偏好设置与成就殿宇显隐开关、启动静默新版本圆点提示、目录卡片严格 `60px` 等高与文献库默认最近打开排序、研究方向降噪治理工作台、全站低饱和莫兰迪色相与行动导向指标计数、撤销凭证彻底删除，以及 PDF/PPT 批注级 CRDT 无冲突合并、SSE 实时推送与 `PBKDF2 + AES-256-GCM` 端到端加密同步。基于 r139（26.1139.0085） |
| r139 | 26.1139.0085 | tag `r139` → `edf6c32` | 2026-11-25 | 完善成就殿宇十张里程碑卡牌（保留 001 模拟 IC 初心并覆盖即时入库与跨日长期坚持目标）、每日打开/使用自动留痕活跃图表、GitHub Releases 在线自动检查与增量优选更新、侧边栏宁缺毋滥微层次、精简版 AI 助手连接器、篮板式全局拖拽投递与归档分拣工作台、统一后台任务进度中心，以及面向多端协同的 `/api/sync/v1` 内容寻址去重增量同步底座。基于 r138（26.1138.0084） |
| r138 | 26.1138.0084 | tag `r138` → `5bd3dd1` | 2026-11-25 | 全站视觉比例收敛与低饱和学术纸感升级（首屏纵向压缩 45%、12px 统一圆角、自动解码标题实体）、全栏目顶栏常驻显眼 `快捷指令 Ctrl+K` 搜索栏、总览统计卡片真实计数与点击直达，以及面向数十 GB 资料库重构的四层「备份与恢复中心」。基于 r137（26.1137.0083） |
| r137 | 26.1137.0083 | tag `r137` → `295d8b3` | 2026-11-25 | 全站新世代 UI 变革（四色 Bento 总览进度环、7 天动态活跃柱状图、视觉封面画廊、多列拖拽看板、`Ctrl+K` 聚光灯指令面板与内缩胶囊账户卡），全站跨学科中性化改造，并打通 PPT 全库全文检索与一键导出双栏图文复习讲义。基于 r136（26.1136.0082） |
| r136 | 26.1136.0082 | tag `r136` → `41f909b` | 2026-11-25 | 升级 PPT/PPTX 知识讲义工作台（胶片目录、网格总览、沉浸全屏放映、原片讲义提取、逐页批注与沉淀回跳），重构三栏聚合设置中心，打磨全站栏目 UI 并实现单进程极速收藏网页。基于 r135（26.1135.0081） |
| r135 | 26.1135.0081 | tag `r135` → `2378705` | 2026-11-24 | 重构 PDF 右侧翻译、批注与 AI 问答界面：顺向无嵌套翻译卡与电路术语胶囊、紧凑批注与当前页筛选、SSE 流式与 KaTeX 公式渲染问答。基于 r134（26.1134.0080） |
| r134 | 26.1134.0080 | tag `r134` → `33ebc83` | 2026-11-24 | 新增 PDF 页面反向引用与无重载穿梭、扫描页离线识字入全文索引及云端快照保留份数清理；加固增量备份引用重映射。基于 r133（26.1133.0079） |
| r133 | 26.1133.0079 | tag `r133` → `b6278e6` | 2026-11-24 | 新增 Google Drive 同步目录与 WebDAV 版本化云端备份（含完成标记与 SHA-256 校验恢复）。基于 r132（26.1132.0078） |
| r132 | 26.1132.0078 | tag `r132` → `eb4c918` | 2026-11-24 | 文件夹管理默认折叠。点 › 展开下一层，搜索仍能找到深层文件夹。基于 r131（26.1131.0077） |
| r131 | 26.1131.0077 | tag `r131` → `5929076` | 2026-11-24 | 网页摘录可形成记录并回到原文。PDF 选区可追加到设计问题或仿真记录，并回到同一页和选区。基于 r130（26.1130.0076） |
| r130 | 26.1130.0076 | tag `r130` → `eb3b047` | 2026-11-24 | 主页显示继续阅读和近期计划。栏目压缩工具栏，保留原操作。基于 r129（26.1129.0075） |
| r129 | 26.1129.0075 | tag `r129` → `5507f04` | 2026-11-23 | 统一文件夹新建/导航/移动流程；长路径不挤出按钮、位置行可滚动、选择器输入框样式统一；基于 r128（26.1128.0074） |
| r128 | 26.1128.0074 | tag `r128` → `69512f2` | 2026-11-23 | 总览新建时选择记录类型。附件和关联资料移到正文前。保留切换类型前的输入，修复夜间整页编辑。基于 r127（26.1127.0073） |
| r127 | 26.1127.0073 | tag `r127` → `e3165af` | 2026-11-23 | 语音模型默认走 hf-mirror 在线下载；模型安装器加固（占用/权限/半写入）；模型说明按实测校正；基于 r126（26.1126.0072） |
| r126 | 26.1126.0072 | tag `r126` → `feb837d` | 2026-11-23 | 修复同步翻译漏掉重新识别后的第一批字幕；基于 r125（26.1125.0071） |
| r125 | 26.1125.0071 | tag `r125` → `e02edda` | 2026-11-23 | 字幕识别时逐条同步翻译（边识别边翻译）；基于 r124（26.1124.0070） |
| r124 | 26.1124.0070 | tag `r124` → `0d35f83` | 2026-11-23 | 按新发布流程重建；基于 r123（26.1123.0069） |
| r123 | 26.1123.0069 | tag `r123` → `3eba4d6` | 2026-11-23 | 交互优化与工程化整理；基于 r122（26.1121.0068） |

### r141（GitHub 纯补丁发布）

- 增量包（已上传 GitHub `r141`）`outputs/r141/DoNote-Update-26.1140.0086-to-r141.zip`
  `1e179901127fc930cf1b6ed3a81cba414e9b0fd00ae9c9093eafae11c0fefab3`
- 本地基线完整包 `outputs/r141/DoNote-Windows-x64-r141.zip`
  `276282b757335603e2e8b88704db8da3df839864b474c09c5d536e6339d260ad`
- 发布记录 `outputs/r141/DoNote-r141-release.json`（`c97ad12cf30bb9d18aa4046d5b0c6ed7bbeaa0229bfad0e6f40c9d2623fe22df`），检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r140

- 完整包 `outputs/r140/DoNote-Windows-x64-r140.zip`
  `e1dea0697fb71cb4736f4e25b4f4bc9bce7e088e814a6a1b59e29768cf0be7ca`
- 增量包 `outputs/r140/DoNote-Update-26.1139.0085-to-r140.zip`
  `35382a14b7e61fae216d71b432d41f06b8dcf52b30cef4d25bb0719ea01b2698`
- 发布记录 `outputs/r140/DoNote-r140-release.json`（`90f2b0a1ed5cb46f69f8a9f2a2fab1deb63fa5f172cf2f4831ebe7ffdf8f83f7`），检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r139

- 完整包 `outputs/r139/DoNote-Windows-x64-r139.zip`
  `19866f6cb4b8d310654bd9ad1db6935bd492589671863b77f996d9a45bc74dea`
- 增量包 `outputs/r139/DoNote-Update-26.1138.0084-to-r139.zip`
  `92361a82ce729fad5d9cbf7526ded784896068cfa8a7ed0a105627241c3732f0`
- 发布记录 `outputs/r139/DoNote-r139-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r138

- 完整包 `outputs/r138/DoNote-Windows-x64-r138.zip`
  `667cacfaf13eec7e1590394d6f50c9f7abf07c09b11cae6bc730d2672eab9a2f`
- 增量包 `outputs/r138/DoNote-Update-26.1137.0083-to-r138.zip`
  `90215956d1a5e982a3215af6770caff62b9cf888cfdadaa3327437c02948943f`
- 发布记录 `outputs/r138/DoNote-r138-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r137

- 完整包 `outputs/r137/DoNote-Windows-x64-r137.zip`
  `4a3a5db5a5dd257d3a49d0e403d6e02be47b5771bdacf50ef64a4626e551749f`
- 增量包 `outputs/r137/DoNote-Update-26.1136.0082-to-r137.zip`
  `3f4672c5949f1a8a5c182f145c7c7881748c2a11e895fec67e97c80f614c8ceb`
- 发布记录 `outputs/r137/DoNote-r137-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r136

- 完整包 `outputs/r136/DoNote-Windows-x64-r136.zip`
  `bd5d2ce6922941869f9f991c995cb200ce1d150a9a632dfc00806c5666deab58`
- 增量包 `outputs/r136/DoNote-Update-26.1135.0081-to-r136.zip`
  `4cb1e3518533e65d64f2dc849161aee0193c4a1c2d16e587d16bdff8a9af8620`
- 发布记录 `outputs/r136/DoNote-r136-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r135

- 完整包 `outputs/r135/DoNote-Windows-x64-r135.zip`
  `cffd5fd64486ccb42fd80161692008fc645e77bf317afe32f2ed127ca5c9c759`
- 增量包 `outputs/r135/DoNote-Update-26.1134.0080-to-r135.zip`
  `7110f472036e8da4a65adb9c2280e08efde7d3d565a449e61436d1e0fe6c588b`
- 发布记录 `outputs/r135/DoNote-r135-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r134

- 完整包 `outputs/r134/DoNote-Windows-x64-r134.zip`
  `703880b1bf047ce75a0b13b1cb8eb6dbeb4649734a6cb1d8eae6172b06a45a9e`
- 增量包 `outputs/r134/DoNote-Update-26.1133.0079-to-r134.zip`
  `d13af26559bfa7b484ef7f017ff6fd59441c2b17afb78a2b2ba2a40b56c4a642`
- 发布记录 `outputs/r134/DoNote-r134-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r133

- 完整包 `outputs/r133/DoNote-Windows-x64-r133.zip`
  `d36c3035fdc88d34d1747d2f46a79a1ec19f73c1c8f2bd31037bc711cf73486c`
- 增量包 `outputs/r133/DoNote-Update-26.1132.0078-to-r133.zip`
  `046314d2d813ebd943bb13b23c166de3cc4316d1a30bd27c1a271b0638f07f3a`
- 发布记录 `outputs/r133/DoNote-r133-release.json`，检查项：`workspace`、`cloud-backup-transport`、`upgrade-and-rollback`、`package-checksums`。

### r132

- 完整包 `outputs/r132/DoNote-Windows-x64-r132.zip`
  `c49cb53bec388fdf6a8639b64a0c2c8b86799727cde2677ad43b672e6d2ee26b`
- 增量包 `outputs/r132/DoNote-Update-26.1131.0077-to-r132.zip`
  `304b00e188837c6de207ac093f0658a790e06ca4ce2019286c8c3f6285c93fc3`
- 发布记录 `outputs/r132/DoNote-r132-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r131

- 完整包 `outputs/r131/DoNote-Windows-x64-r131.zip`
  `46a1b9329a30dbb0b400ffe5eb8c03cb8ea7e4cdcf7ae5c14fa0f4464475296a`
- 增量包 `outputs/r131/DoNote-Update-26.1130.0076-to-r131.zip`
  `c3e4f2d050f53350212cfe3238a07b7f16afd3a5d20c63eecab0cd2fc16b97af`
- 发布记录 `outputs/r131/DoNote-r131-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r130

- 完整包 `outputs/r130/DoNote-Windows-x64-r130.zip`
  `463412108e1d78cabd3e7cff43eeb7b705ded77640df1ef0178dd09aa8c39034`
- 增量包 `outputs/r130/DoNote-Update-26.1129.0075-to-r130.zip`
  `15f48c13722e4f5398838e64d31a49ec956b78600e075b8fe013e8bf56a8c5bf`
- 发布记录 `outputs/r130/DoNote-r130-release.json` 包含工作台回归、升级与回退、归档校验结果。

### r129

- 完整包 `outputs/r129/DoNote-Windows-x64-r129.zip`
  `ce08006ea7270bdf20622371a520d4ea9aa557ef3afc4c49d0cff1e23c28b0fd`
- 增量包 `outputs/r129/DoNote-Update-26.1128.0074-to-r129.zip`
  `50cfccccee15948e791782fecdb94efdd23d6676ac1e52ee6456455128f7be50`
- 发布记录 `outputs/r129/DoNote-r129-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r128

- 完整包 `outputs/r128/DoNote-Windows-x64-r128.zip`
  `d35a4c6a6c66ea9e6ab5b7bc73e72c276df6b623043eb179f2f758c8d4a51ece`
- 增量包 `outputs/r128/DoNote-Update-26.1127.0073-to-r128.zip`
  `230c32355c92d0e372753ba4312faf66be25a2980eefe11bad31acb82de27dfe`
- 发布记录 `outputs/r128/DoNote-r128-release.json` 包含工作台、增量升级与回退、归档校验结果。

### r127

- 完整包 `outputs/r127/DoNote-Windows-x64-r127.zip`
  `9c7e47d8e35766ca33cdbd0c34b4d1de5069d589e09a88b82f34079e919f766f`
- 增量包 `outputs/r127/DoNote-Update-26.1126.0072-to-r127.zip`
  `94eefecdd095a0013f7b1a2311d36721ad0170af580a7eed66a31a8b5ec72e9b`
- 发布记录 `outputs/r127/DoNote-r127-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r126

- 完整包 `outputs/r126/DoNote-Windows-x64-r126.zip`
  `7f9fb8c3beb872eaf8c28ff1ae45f7358d34b1825b65071c664cf1a04cf25f46`
- 增量包 `outputs/r126/DoNote-Update-26.1125.0071-to-r126.zip`
  `f36d17ba60c46c1bfc2518a1497369621ecfe8da5fc1adbc450176d04ff96761`
- 发布记录 `outputs/r126/DoNote-r126-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r125

- 完整包 `outputs/r125/DoNote-Windows-x64-r125.zip`
  `d5b5eef43edf9c9e30a2550aebf5b39bd7ce6787d284e85db3e730729fdf73d4`
- 增量包 `outputs/r125/DoNote-Update-26.1124.0070-to-r125.zip`
  `01b32d93e9847edca21a5a0506c0f4a0388bf818d4fb341181306da71162eb0f`
- 发布记录 `outputs/r125/DoNote-r125-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r124

- 完整包 `outputs/r124/DoNote-Windows-x64-r124.zip`
  `123a1356c877c5508a9baeca1bd1f6977ef61f808833d503326dbea88746a6fc`
- 增量包 `outputs/r124/DoNote-Update-26.1123.0069-to-r124.zip`
  `2c299c35f519b3b89425bb75850ae71a18c1c288221967fc5aa54af7f7e0a7b1`
- 发布记录 `outputs/r124/DoNote-r124-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

### r123

- 完整包 `outputs/r123/DoNote-Windows-x64-r123.zip`
  `37052fda3571caf5b22ba3a3acf1b98d65134af5108c584ff718128d6d317739`
- 增量包 `outputs/r123/DoNote-Update-26.1121.0068-to-r123.zip`
  `edcabf0bd83496e2c4fe2cb3e76cb12642f5c1063875acac149bc58fe6017089`
- 发布记录 `outputs/r123/DoNote-r123-release.json`，检查项：`workspace`、`upgrade-and-rollback`、`package-checksums`。

## 模型包

模型与程序分开发布，不放进 Git。当前已验证的模型包：

| 文件 | 大小 | SHA-256 |
|---|---:|---|
| `outputs/DoNote-Models-x64-2026-11-23.zip`（修复版安装器） | 9,252,198,099 | `ca4eb5cee6006923ef27a76074f3676116cfa7c40978b180258b90509f847cb6` |
| `outputs/DoNote-Models-x64-2026-11-14.zip`（原版） | 9,755,837,626 | `0ce9a023a1243fe115638ba0de4522ede603064297b6fd54e81321d705dc72a4` |
| `outputs/DoNote-Models-Installer-Fix-2026-11-23.zip`（只替换安装器的小修复包） | 3,364 | `f98647c300847bb75c6ce897f1c959cb853abe0d3e44b5066195652c42ab753f` |

模型包内容：4 个 faster-whisper（base、small、large-v3-turbo、large-v3）和 3 个 Qwen3 GGUF（4B-Q4_K_M、1.7B-Q4_K_M、0.6B-Q8_0）。已验证：ZIP 全量 CRC 通过，4 个 `model.bin` 与文档固定版本 SHA-256 一致，GGUF 文件头为 `GGUF`，应用可用 `models/asr/base` 实际完成识别。

没有模型包时，语音识别会在首次使用时从 `hf-mirror.com` 在线下载（`DONOTE_HF_ENDPOINT` 可覆盖，`official` 表示改用 huggingface.co），缓存在 `%USERPROFILE%\.cache\huggingface`；本地翻译 GGUF 需按 `本地离线翻译模型说明.md` 手动下载或安装模型包。

## 兼容边界

- WebView2 来源保留 `yams-one.example`，供现有 IndexedDB 访问。
- Windows 宿主与更新器继续共用 `YamsOne.Desktop` 互斥锁。
- 应用更新保护 `Data` 和模型文件。完整包只携带模型空目录占位文件。
- 桌面工作台从本地分文件加载代码、CSS 和 PDF worker。便携 HTML 使用独立的内联构建入口。
