<!--
[INPUT]: 本地构建、版本标签与发布门禁
[OUTPUT]: Windows r194 状态和下一版操作指引
[POS]: 维护者换手说明
[PROTOCOL]: 变更后核对 AGENTS.md 和版本一致性门禁
-->

# DoNote 接手说明

> 给接手这个项目的新 AI / 新维护者。先读 [QUICKSTART.md](QUICKSTART.md)（快速掌握总览），再读这份，最后读 `AGENTS.md` 和各目录的 `AGENTS.md`（L2 规则），发布流程以 [docs/releases/README.md](releases/README.md) 为准。
>
> 最新批次交接报告：[HANDOFF-r185-2026-12-17.md](HANDOFF-r185-2026-12-17.md) · 跨端追加日志：[HANDOVER_LOG.md](HANDOVER_LOG.md) · 服务器维护台账：[阿里云服务器维护-2026-12-17.md](阿里云服务器维护-2026-12-17.md)。

## 这是什么

DoNote：本地优先的跨学科知识精读、文献管理与课题研究工作台（WinForms + WebView2 桌面壳 + 本地网页工作台）。核心能力：文献/PPT/网页收藏与精读、Bento 总览与多列拖拽看板、PDF/PPT 批注与翻译、离线智能排版、OCR 识字、跨文档全文检索、回收站、多开阅读、计划与工作日志、视频字幕（识别时逐条同步翻译）等。

## 代码在哪

- 仓库根：`H:\WorkSpace\DoNote_work`（2026-12-03 自 `H:\WorkSpace\Codex\2026-11-03\sites-plugin-sites-openai-curated-remote-2` 迁移；开发分支 `work/r142-installer`，本地 `main` 已对齐 `origin/main`）
- GitHub 远程：`https://github.com/yamccle/DoNote`（public，只含源码；模型包、发布包、`Data/`、`models/` 不进 Git）
- 只纳入正式源码（见 `.gitignore`）。`outputs/`、`work/*stage*`、安装目录、`Data/`、`models/` 都在 Git 之外。

目录速览：

| 路径 | 作用 |
| --- | --- |
| `work/desktop/` | Windows 宿主（C#）、更新器、模型安装器、构建脚本、打包脚本 |
| `work/analog-notes/public/` | 工作台/编辑器/PDF/视频界面（原生 JS，无框架） |
| `work/analog-notes/scripts/` | `build-offline.mjs` 把 public 内联成单文件 HTML |
| `work/ai-bridge/` | 外部助手接口、MCP、本机授权 |
| `work/video-runtime-build/` | 视频识别/翻译运行依赖与源码（构建期资源，不在发布包里） |
| `tools/release.ps1` | 正式发布入口：从干净提交构建 + 校验 + 发布 |
| `tools/tests/` | 发布回归（工作台 / 升级回退 / 大 PDF） |
| `docs/releases/` | 发布手册、运行依赖锁定、发布记录、模型包记录 |

## 当前状态（换手时）

- 正式最新版 **r194 / 26.1221.004**（`outputs/r194/`，tag `r194` 指向 `f563ccf`，以 `r193` 为增量基线生成 701 KB 增量包，完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt` 全绿）。一次性完成 Codex 独立审查全部 12 项缺陷清零与 243× 查表提速：服务端 + 客户端双层孤儿 GC 范围保护（`blob-gc-scoped-v2`）、上传队列重建与并发检查点合并、新设备首次同步防盲覆元数据（`meta-base-seq-v1`）、同批重复附件缓存复用、1,500 项分批预检、Windows 伴随窗跨用户三道防线、改标题保视频字幕、JSON 空库按 ID/SHA-256 完整恢复、Web 编辑会话不可变快照隔离与 `accepted=0` 冲突留稿及保留富文本 `bodyHtml`、官网发布摘要 5 列解析修复；生产服务端与 `https://app.donote.top` 已同步上线验活，Apple 端 2 项风险与 GC 对齐源码已补齐（待回 Mac 编译验收）。
- 上一版 **r193 / 26.1221.003**（`outputs/r193/`，tag `r193` 指向 `cfec652`，以 `r192` 为增量基线生成 674 KB 增量包，完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt` 全绿）。完成多端同步全链路 8 项深度加固（上传前确定性密文预检含 `DNE2 → 旧 DNE1` 回退、Phase 0 密文索引回填 + 批量单次写盘 + 口令错配速错、`onBatchCheckpoint` 远端版本对齐与重试、`localProfileId`/`remoteProfileId` 分离与 `metaEnvelope` 兼容、`409` 合并回写本地、真实网络速率统计、`25.0 GB` 配额与换节点清缓存），并同步修复 Web 端（已热发布至 `app.donote.top`）与 Apple 端同源隐患。
- 上一版 **r192 / 26.1221.002**（`outputs/r192/`，tag `r192` 指向 `4517bfe`，以 `r191` 为增量基线生成 651 KB 增量包，完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt` 全绿）。紧急修复切换同步节点 URL 后 E2EE 密文映射丢失导致全量重传与孤儿 GC 误判 19.60 GB 有效附件的严重缺陷（`computeE2eeScope` 解耦节点 URL、服务端权威索引自动回填、孤儿清理 24 小时宽限期与 fail-closed 防误删门禁）。
- 上一版 **r191 / 26.1221.001**（`outputs/r191/`，tag `r191` 指向 `5ff35c3`，以 `r190` 为增量基线生成 645 KB 增量包，完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt` 全绿）。新增 `sync-protocol.js` 补齐 `annotation-base-seq-v1` 条件写入、`409` CRDT 合并重试与 `413`/`507` 非循环停传（并补齐 MD 批注重推）；合入 12-19~12-21 合规、三站 `robots.txt` 与数字纸墨交互动效（`web/app/styles/controls.css` 已热发布至 `https://app.donote.top`），修复 3 处 `<12px` 门禁、复合搜索框双圈焦点环与 Spotlight 聚焦外框。
- 上一版 **r190 / 26.1218.005**（`outputs/r190/`，tag `r190` 指向 `2f9d093`，以 `r188` 为增量基线生成 720 KB 增量包，完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt` 全绿）。上线真·离线网页收藏 Schema v2，并根治微信公众号 `#imgIndex=N` 锚点全量丢图、WebView2 补图拦截与三策略 Referer 自适应、图片 MIME 归一化与魔数嗅探，以及补图/升级后台任务永久卡 5%。已推送 GitHub Release `r190` 并覆盖本机 `H:\DoNote`，Apple 端同步加固 `WebAssetDownloader.swift`（待回 Mac 编译与真机验收）。
- 历史本地版 **r189 / 26.1218.004**（`outputs/r189/`，本地标签 `r189` 指向 `159c170`，未推送远程，由 `r190` 完整接替）。
- 上一版 **r188 / 26.1218.003**（`outputs/r188/`；包含 `r187 → r188` 增量补丁 750 KB、完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt`；落地全站三层语义色彩体系 `semantic-colors.css` / `semantic-tones.js`，统一 8 类文件格式色与 7 大栏目 + 8 组自定义栏目色，全站贯通资料库/侧栏/文件夹/阅读器多标签/写作台/研究工坊/知识脉络/详情附件；新增 A/B/C 三档语义色标强度与两项独立着色开关及栏目管理器 8 色自选器；将外置皮肤包规范演进至向后兼容 Schema v1 的 Theme Pack SDK v1.2）。
- 历史版本 **r187 / 26.1218.002**（`outputs/r187/`；包含 `r186 → r187` 增量补丁 642 KB、完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt`；改造底部悬浮托盘支持一键折叠、自由拖拽定位、双击复位与状态持久化；新增跨窗口 `BroadcastChannel` 状态修订同步与 `commitStatePatch` 冲突自愈重试，根治阅读位置修订冲突反复弹窗；同步并入 2026-12-17 SQLite 生产服务端与运维控制台源码）。
- 历史版本 **r186 / 26.1218.001**（`outputs/r186/`；包含 `r185 → r186` 增量补丁 633 KB、完整便携包 933 MB、安装向导 933 MB、RSA-2048 签名记录与 `SHA256SUMS.txt`；修复 `sync-foundation.js` 游标与指纹提前落盘、按会话 `autoSyncPendingProfileId` 忙时补跑与退出/取消清理；修复 `achievement-cards.js` 零分钟不虚增、设备桶独立求和不重复累计；修复 `knowledge-tree-ui.js` 大图 `fitCanvas` 自适应缩放与手动缩放下限）。
- 历史版本 **r185 / 26.1217.001**（`outputs/r185/`；**仅发布 `r184 → r185` 增量补丁（777 KB）**，完整便携包与安装向导（934 MB）已在本地生成、GitHub 资产待补传；修复桌面端与 Apple 端用户名、在线时长、登录天数、经验值与成就闪卡跨端同步，`profile` / `usage` / `achievements` 元数据以每设备 G-Counter 与只增集合幂等合并；彻底移除「新一代空间工作台」并自动回退旧 `spatial` / `atelier-glass` 偏好；新增 `tools/tests/test-dual-platform-upgrades.mjs` 回归门禁并同步清理 Apple 仓代码与文档，附 RSA-2048 签名发布记录与 `SHA256SUMS.txt`）。
- 上一版本 **r184 / 26.1216.001**（`outputs/r184/`；**仅发布 `r183 → r184` 增量补丁**，修复连接 AI 助手时拖拽普通文件夹因异步主题校验触发 `DataTransfer` 保护模式清空导致的无响应缺陷；将 AI 接入接口 `/v1/files` 单文件上限从 `100 MiB` 提升至 `2048 MiB` 并放宽流式超时至 30 分钟；同步 Apple 端与服务端 90 天桌面会话、`sessions.json` 持久化、`/api/auth/refresh` 滑动续期、设备下线 `DEVICE_REVOKED`（并修复 `sync-v1.mjs` 中 `callerDeviceId` 返回布尔值缺陷）及设置页多端设备移除/清理入口，附 RSA-2048 签名发布记录与 `SHA256SUMS.txt`）。
- 历史版本 **r183 / 26.1215.003**（`outputs/r183/`；**仅发布 `r182 → r183` 增量补丁**，将 PC 原版侧栏账户卡与 6 维真实经验成长系统原生融为统一身份成长卡 `scholar-progress.js` / `window.DoNoteScholar`，向 `DoNoteThemeSDK` 开放 `setProfileCardSkin` 声明式插槽并在设置「通用」支持成长等级与徽章模式切换；随包首发并全量接入新插槽的 4 套昼夜双态旗舰外置皮肤包：`pixel-guild-v2` 像素书院 2.0、`precision-lab` 瑞士精密仪器室、`ink-vermilion` 松烟雅集书斋、`solarpunk-conservatory` 晨露玻璃花房，附 RSA-2048 签名发布记录与 `SHA256SUMS.txt`）。
- 历史版本 **r181 / 26.1215.001**（`outputs/r181/`；为 PC 端「设置 → 多端协同」新增「账号密码登录（推荐）| 访问令牌」双模式零知识登录与单飞 401 自动续签/熔断保护，扩展 C# 宿主 DPAPI 凭据结构与 `/api/auth/*` 原生代理，修复 `ThemePackSync.cs` 皮肤云同步路由，并升级服务端 `server.mjs` 将会话 SHA-256 摘要持久化至 `state.json`）。
- 恢复基线 `source-baseline-recovered` 指向 `7913398`。
- 在线更新清单由仓库外离线私钥（默认 `..\.donote-signing\release-signing-private.xml` 或环境变量 `DONOTE_RELEASE_SIGNING_KEY`）执行 `RSA-2048 + SHA-256` 签名，宿主内嵌公钥强制验签。
- 签名私钥已于 2026-12-03 恢复并置于 `H:\WorkSpace\.donote-signing\`（仓库外，默认路径直接可用）；已核验 Modulus/Exponent 与宿主内嵌公钥一致。**严禁**复制进仓库或提交。
- 多端协同：本地/云端加密快照为主力备份方案；「云盘文件夹对齐」定位为实验性功能（设置页显著标出提示），`/api/sync/v1` 提供账号级附件归属隔离与确定性无墙钟批注 CRDT。
- 运行依赖锁定：`docs/releases/runtime-lock.json` 锁定 **r122**（`26.1121.0068`，SHA `6c4da1cf…`），**不要**改成 r123 及以后：发布包不含 `video-runtime/` 构建期资源，改了会构不出来
- **版本号命名规范（自 r176 之后正式启用）**：三段版本号统一采用 **`YY.MMDD.NNN`**（界面展示加 `v` 前缀，如 `v26.1214.001` 表示 2026 年 12 月 14 日第 1 版，当天第二版为 `v26.1214.002`，跨年如 `v27.0101.001`）；GitHub Release 标签保持 `rN`（`r177`、`r178`…）以兼容现有 `OnlineUpdatePlan.cs` 在线更新链。
- 工作树应为干净；脏树会被 `release.ps1` 直接拒绝

### 近期改动

| 版本 | 内容 |
| --- | --- |
| r185 | 新增跨端成长同步（`/api/sync/v1` 支持 `profile` / `usage` / `achievements` 元数据与每设备 G-Counter 幂等合并，桌面端与 Apple 端同步用户名、在线时长、登录天数、经验值与解锁成就闪卡）；彻底移除「新一代空间工作台」并回退旧偏好，清理文档、官网与 Apple 仓残留；新增 `test-dual-platform-upgrades.mjs` 回归门禁。发布 `r184 → r185` 增量补丁与完整便携包/安装向导。 |
| r184 | 修复连接 AI 助手时普通文件夹拖入无响应；AI 接口单文件上限升至 2048 MiB；对齐 90 天桌面会话与多端设备下线管理。 |
| r169 | 新增 **Markdown 预览 6 色高亮与批注系统**（`md-annotations-core.js` / `md-annotations.js` / `md-annotations.css`：划词浮条、点击换色与批注气泡、上下文指纹防编辑重锚定、KaTeX 公式保护、右侧可折叠过滤批注侧栏、一键沉淀研究笔记与导出汇总，纳入备份恢复与回收站清理）；全站 18 处原生 `confirm()` 统一替换为内置主题弹窗 `#donoteConfirmDialog` 并加固 WebView2 `ScriptDialogOpening` 宿主拦截；修复无边框窗口 8 方向（含 14px 四角热区）自由拖拽缩放与最大化 0px 贴边；修复经典窄屏左侧栏双滚动条、分割线坍缩与图标悬停提示；修复成就闪卡越界翻看未解锁卡牌并优化底栏分页胶囊。GitHub 仅发布 `r168 → r169` 增量补丁。 |
| r168 | 新增**便携/主口令加密模式**（`AiPortableVault`：`PBKDF2 120k + AES-256-CBC + HMAC-SHA256` 存入随移动硬盘携带的 `Data\ai-hub-portable.json`，支持明文密码备注、本机 DPAPI 信任免重输、仅重置 AI 凭证不丢文献）；全新 **Antigravity 风格双栏设置中心**（6 栏分组、多分辨率自适应、底部 Toast 避让弹窗关闭按钮）；**新一代空间工作台全面重构优化**（浮层 `@` 联想、Container-Query 响应式 3 卡 Neo-Bento、按需 HITL 横条、恢复阅读进度环与类型图标、侧栏去重与线性 SVG 多标签条，严格隔离零影响经典学术模式）。GitHub 仅发布 `r167 → r168` 增量补丁。 |
| r167 | 新增离线 **Milkdown Crepe 写作台**（所见即所得、零语法门槛新手格式栏、`/` 快捷插入、KaTeX 公式、双链与 PDF 页码直达、`md-preview` 内联切换编辑与实时字数、鼠标滚轮与窄屏自适应）；侧边栏「创作与研究」三色协调分组（写作台琥珀 / 研究工坊靛紫 / 知识脉络翠绿）并清理重复顶栏按钮；**桌面端与更新器深度加固**（4 路并发拉取清单、严格区分断网与验签失败、磁盘空间与写权限预检、HTTP `Range` 断点续传 + 45s 停滞超时、主程序退出后 350ms 句柄宽限 + 6 次重试、只读文件自动解除、备份自动回退 `%LOCALAPPDATA%\DoNote\Backups`、共享备份链与 `%LOCALAPPDATA%\DoNote\logs\update.log` 诊断日志）。**完整发布（便携包 + 安装向导）+ `r166 → r167` 增量补丁**。 |
| r166 | 全软件 UI 深度复核与交互流畅度跃升：下线 `atelier-glass`（旧配置平滑回退 `classic`），确立「经典学术（默认）+ 新一代空间工作台」双轨基线；修复 10+ 高频交互断层（精细化 `Esc`、`Ctrl+K` 跨模态呼出与前缀过滤、Markdown `Ctrl+S` 原地保存与图片缓存防闪、编辑器自动保存不闪画廊、PDF 划词 4 色胶囊与防自动翻译抢焦点、卡片直拖入文件夹、`#readerTabs` 全模态与证据跳转保标签、研究工坊 `[E#]` 语义统一与空态净化、知识脉络点空白保预览、视频字幕自动跟随与任务中心取消）；新增 6 大交互窗口（W1 设置实时搜索与子弹窗返回、W2 非模态右侧检视快编抽屉、W3 悬浮随手研读笔记板、W4 宽画布对比矩阵与 HITL 统一审批台、W5 多窗口挂起托盘与可取消流式备份、W6 基于共享 `WebView2.Environment` 的原生独立伴随阅读窗及跨窗 `[E#]` 实时高亮）。GitHub 仅发布增量补丁。 |
| r165 | 推出三档可选界面架构（`经典书房` / `温润玻璃书房` / `新一代空间工作台`）：动态多标签工作条、56px 可折叠极简侧栏导轨与分组收拢、Neo-Bento 首页与 OmniBar（分屏开启自动折叠去重）、320–680px 可拖拽右侧停靠式 AG-UI Copilot 与划词直通、以及 5 套配色（默认墨绿/暖灰/雾蓝/鼠尾草绿/柔沙棕）亮暗双模式全适配。GitHub 仅发布增量补丁。 |
| r164 | 内核级渐进式升级至 **AG-UI 1.0** 本地科研 Agent 协议运行时（`/v1/ag-ui/*`、SSRF 防护、HITL 中断恢复、RFC 6902 JSON Patch 与 20 步撤销栈），修复研究工坊微任务死循环并补充回归门禁。GitHub 仅发布增量补丁。 |
| r163 | 全站英文界面国际化（可逆 DOM 翻译运行时与原生 WinForms 顶栏语言即时同步）。GitHub 仅发布增量补丁。 |
| r162 | 新增 3 款圣诞手写启动画面与设置中心即时预览。GitHub 仅发布增量补丁。 |
| r161 | 更新桌面端与工作台应用图标。GitHub 仅发布增量补丁。 |
| r160 | 界面细节打磨与增量更新链路验证。GitHub 仅发布增量补丁。 |
| r159 | Markdown 预览与嵌套 MD 加固（禁用模糊域名链接、代码块屏蔽公式与 Obsidian 语法、精确目录匹配优先、`h4`–`h6` 锚点、编辑保存/返回栈/下载状态同步、窄屏分栏与全屏布局修复）；知识脉络优化（关系图拉入文档与撤销栈、检查器与分栏打通 `.md` 附件预览及原地互链跳转、对称上下游去重、快捷键 `Esc` 关闭、新建便签防重叠、导出中文文件名与窄屏响应式适配）。GitHub 仅发布增量补丁。 |
| r158 | Markdown 预览本地图片按附件解析（`sourcePath` / 当前记录 / 同文件夹 / 全库唯一名，存量数据兼容；未导入显示占位）；子 Markdown 内链与行内代码写明的 `.md` 路径可点击跳转（原地打开 + 锚点 + 「上一文档」返回栈）；非 Markdown 本地链接阻止整页跳转；Obsidian `[[文档]]` / `![[图片]]` 预览层与导入层对齐；导入附件登记 `sourcePath`。GitHub 仅发布增量补丁。 |
| r157 | 全局禁用 Esc 关闭弹窗；知识脉络 V4：自定义导图与新建导图、30 步撤销/重做、分组框拖动/重命名/改色/缩放/删除且新建不重叠、编辑不被自动刷新打断、可拖拽分栏无缝预览窗（MD/PDF 翻页/音视频/图集/网页快照 + 历史栈）、删除便签与图片夹、推荐枢纽文档净化、类型筛选胶囊当前视图统计与「全部显示」。GitHub 仅发布增量补丁。 |
| r156 | 知识脉络 V2 升级：左轨双核专属配色、默认 100% 全屏沉浸、空白点击取消选中全亮、右键新建可索引文本框/图片夹/联动分组框、节点拖线关联、左右平衡导图、自定义快捷键录制、迷你导航地图与高清 PNG/SVG 导出。**本地增量安装包**。 |
| r155 | 苹果风极简 UI 精修、单行富文本与 `/` 斜杠菜单、文献筛选与研究方向降噪、研究工坊草稿箱来源胶囊与展开预览、嵌套 Markdown 两阶段去重互链与配图/子目录导入、Finder 风格拖拽树形文件夹管理、氛围动态媒体，以及全新「知识脉络 · 思维树工作台」（双视图、6 类节点自动聚合、节点拖拽记忆、右键菜单与右侧点击即时正文/进度预览）。**完整发布 + 增量补丁**。 |
| r154 | 课题研究工坊引文严谨核验、反哺参考笔记独立上下文、视觉路由与右栏工具模型/档位透传及先提问自动推荐、轻量会话恢复；PPT 预览升级内联 SVG 舞台支持内嵌视频原生播放与音频切换、页内超链接、可选文字与 `Ctrl+滚轮` 缩放、右侧「AI 精读」页签、密码弹窗解锁、LRU 缓存、静态安全讲义导出与 500 MB 体积放宽；新增 `test-ppt-media.mjs` 门禁。GitHub 仅发布增量补丁。 |
| r153 | 修复 Markdown 预览文档自带目录锚点点击不跳转：锚点 slug 与标题对不上时按链接文字重映射，内部锚点统一显式 `scrollIntoView`（中文 fragment 默认锚点导航在嵌套滚动容器中失效）。GitHub 仅发布增量补丁。 |
| r152 | AI 多模型选择与思考强度档位（fast/balanced/deep 三档适配 DeepSeek 换模型 / OpenAI `reasoning_effort` / 通义 `enable_thinking`）；宿主流式捕获 `reasoning_content`；提问窗跨服务商模型下拉 + 思考强度三段控件；回答卡/PDF 侧栏折叠「模型思考过程」；设置中心深度思考方式与默认档位。GitHub 仅发布增量补丁。 |
| r151 | 查看器支持 PPT 幻灯片渲染/翻页/页码跳转；笔记预览改为 Markdown；标签式查看器与加宽左栏；PDF/MD 全屏保留原生标题栏；修复保存按钮、目录锚点与 pdf.js 加载重试；仪表盘近 7 天口径统一。GitHub 仅发布增量补丁。 |
| r150 | Markdown 附件预览（全屏两栏、分栏编辑保存、代码高亮/脚注/KaTeX、单工具栏与滚动锁定、原生标题栏显隐）；附件区置顶。**完整发布**。 |
| r149 | 新增 MCP `index_library` 分批索引工具（scope/limit，返回 indexed/remaining/total）；全库检索不再整库建索引（未指定来源最多 6 份）；同步队列新增进度条；安装器测试按调用方要求跳过（记录如实省略）。GitHub 仅发布增量补丁。 |
| r148 | AI 助手连接器「立即同步」始终给出可见反馈：按钮「同步中…」、无任务也 toast 与状态栏时间戳；正在同步/未连接/编辑器占用明确提示。GitHub 仅发布增量补丁。 |
| r147 | 研究工坊「先提问后选源」（打开不再自动勾选资料，未选来源时全库检索并自动推荐最多 4 份相关来源）；证据只锚定文章原文，笔记不再进入证据池；点击 [E#] 直接打开文章预览并定位，真实 PDF 命中句子高亮、返回时清除；修复阅读器顶部返回悬浮条 ✕ 无法关闭；新增真实 PDF 高亮回归测试并纳入发布门禁。 |
| r146 | 推出融合 NotebookLM 源文本沙盒与 LobeHub 三分区回答卡的全屏可拖拽「课题研究工坊」（原生顶栏/侧轨/资料库四处醒目入口、多图粘贴/拖拽/上传视觉提问、三态确定性引文核验、左栏同屏 PDF/视频原文检视、阅读器双向悬浮返回与一键截屏入工坊、对比表/张力图/审查官/大纲简报闪卡与 4 项 MCP 证据只读工具），同步落地全站 `>=12px` 字号与信息密度切换、24 项安全与稳定性审计修护。 |
| r145 | 重制 PDF 智能排版与整页双栏对照引擎（ONNX `DocLayout-YOLO` 矢量公式图表护航、分栏优先 XY-Cut 阅读序、PostScript `/Differences` 与 Advent 3B2 字形解码器、原生 C++ 字库子集化、旋转页自适应归一化、四模式无感切换），并全面加固宿主稳定性、CSP 密钥隔离、RSA-2048 更新签名、万级搜索 `<30ms` 缓存与全量 GEB L3 契约门禁。 |
| r144 | 正交解耦「文献与划词翻译设置」与「AI 大模型服务商中心」（单一数据源持久化，支持大模型一键复用密钥与跨域名防串台校验）；全面打通百度翻译 API（含标准/高级 QPS 并发档位与 `action=1` 云端词库）及微软 Translator 在划词、整页保公式对照与智能排版双语中的高速批量翻译；实现阅读器「专业术语词库」跨全模式自动注入与保公式预对齐；引入零构建侵入四重静态门禁（`<=800` 行 / 词法重名 / `ESLint no-undef` / `TypeScript allowJs`）并拆分重型阅读模块。 |
| r143 | 新增免管理员用户级安装向导 `.exe` 与便携 `.zip` 双轨分发；实现文献翻译三级加速（轻模型级联、`@@id@@` 流式多段批译、可选 Vulkan GPU 与 OpenAI 兼容并发 API）；完善退出页 `±5` 页后台预译与排版模式双向滚动跳页。 |
| r142 | 完善一次确认的多段在线更新规划与回退、云盘同步文件夹目录对齐与按需校验读取，以及后台视频字幕任务直达原视频。 |
| r141 | 修复查看「云端备份」设置（`正在读取设置…`）时后台任务中心误登记并常驻运行态任务的问题；加固本地备份任务结束收敛；支持纯补丁 GitHub Release 逐级桥接检索。 |
| r140 | 视频阅读器多模态 AI 助教问答（当前帧视觉快照 + 双语字幕上下文 + KaTeX 公式 + `[MM:SS]` 跳播与存定格批注）、四栏自适应设置框与成就殿宇显隐开关、启动静默新版本圆点提示、目录卡片 60px 等高与文献库默认最近打开排序、研究方向降噪治理、低饱和莫兰迪色相、行动导向指标计数、撤销凭证即刻删除，以及 PDF/PPT 批注级 CRDT 细粒度合并、SSE 实时推送与 `PBKDF2 + AES-256-GCM` 端到端加密同步。 |
| r139 | 完善成就殿宇 10 张里程碑卡牌（保留 001 模拟集成电路起源卡，涵盖即时入库与跨日长期坚持目标）、每日打开/使用自动留痕活跃图表、GitHub Releases 在线自动检查与增量优选更新、侧边栏微层次优化、精简版 AI 助手连接器、篮板式全局拖拽投递与归档分拣工作台、统一后台任务进度中心，以及 `/api/sync/v1` 多端内容寻址去重增量同步底座。 |
| r138 | 全站视觉比例协调性收敛与低饱和学术风升级（首屏纵向高度压缩 45%、12px 统一圆角、宽屏黄金视宽、标题 HTML 实体自动解码）、全栏目顶栏常驻显眼 `快捷指令 Ctrl+K` 搜索栏、总览栏目统计卡真实计数与点击直达，以及面向数十 GB 资料库重构的四层「备份与恢复中心」（三维健康栏、流式/云端双主卡、超 500MB 智能提醒、独立增量恢复区与草稿检测）。 |
| r137 | 全站新世代 UI 变革（四色 Bento 总览进度环、7 天动态活跃柱状图、文献视觉封面画廊、问题/计划多列拖拽看板、`Ctrl+K` 聚光灯指令面板）、全站跨学科中性化改造，以及 PPT 全库全文检索与一键导出双栏图文复习讲义。 |
| r136 | 升级 PPT/PPTX 资料库级精读工作台（胶片目录、网格总览、沉浸全屏放映、原片讲义提取、逐页批注自动保存与沉淀回跳 + 资料库首页封面缩略图），重构三栏聚合偏好设置中心，统一打磨全站栏目 UI（修复工作日志四列挤压与导航条伪影），并新增单进程极速收藏网页与纯正文模式。 |
| r135 | 重构 PDF 阅读器右侧栏（翻译 · 批注 · AI 问答）：「原文 → 电路术语胶囊 → 译文」无嵌套顺向排版与语向互换、高密度渐进式批注与当前页筛选、SSE 流式回答 + KaTeX 公式防转义渲染 + 页码胶囊回跳与存为笔记闭环。 |
| r134 | 新增 PDF 页面「被引用」角标与反向引用侧栏穿梭、扫描页离线识字直转摘录并入全文检索索引、云端快照保留份数自动清理，以及跨目录增量备份引用重映射与真机压测。 |
| r133 | 新增 Google Drive 同步目录与 WebDAV 版本化云端备份，传输带完成标记与 SHA-256 校验并复用备份文件夹恢复。 |
| r132 | 文件夹管理默认折叠，点 › 展开下一层；搜索仍能找到深层文件夹。 |
| r131 | 网页摘录可形成记录并跳回原文；PDF 选区可追加到设计问题或仿真记录，回到同一页与选区。 |
| r130 | 主页显示继续阅读和近期计划；栏目压缩工具栏，保留原操作。 |
| r129 | 统一文件夹新建/导航/移动流程；长路径不挤出按钮、位置行可滚动、选择器输入框样式统一。 |
| r128 | 总览新建时选择记录类型，栏目内直接新建。附件和关联资料移到正文前。切换类型保留输入，修复窄窗和夜间整页编辑。 |
| r127 | 语音模型在线下载默认走 `hf-mirror.com`（原默认直连 huggingface.co，国内超时）；模型安装器加固（文件被占用不再中断）；模型说明按实测校正 |
| r126 | 修复同步翻译漏掉**重新识别后的第一批**字幕（旧字幕条数把新字幕的入队下标带偏） |
| r125 | 视频字幕「识别时同步翻译」：识别一条翻一条，边看边有中文字幕；默认开，可在字幕面板关闭 |

### 模型包（不在 Git，发布用）

> GitHub Release：`models-2026-11-23`（13 个分卷，每个约 700 MB，含拼接说明与 SHA256SUMS.txt）。内层 `DoNote-Models-x64-2026-11-23.zip` 的 SHA-256 为 `ca4eb5ce…c7cb6`。

| 文件 | 说明 |
| --- | --- |
| `outputs/DoNote-Models-x64-2026-11-23.zip`（9.25 GB） | 修复版安装器，模型文件与旧包一致 |
| `outputs/DoNote-Models-Installer-Fix-2026-11-23.zip`（3 KB） | 只替换安装器，给已下旧包的用户 |
| GitHub `models-2026-11-23` Release | 13 个分卷（`Models.z01`～`Models.z12` + `Models.zip`）+ `SHA256SUMS.txt`，14 个链接已全部 HTTP 200 核验 |


模型包内容：4 个 faster-whisper（base/small/large-v3-turbo/large-v3）+ 3 个 Qwen3 GGUF（4B/1.7B/0.6B）。已验证：ZIP 全量 CRC 通过、7 个模型文件 SHA-256 与文档一致、应用可用 `models/asr/base` 实际识别。安装器源码在 `work/desktop/Install-DoNote-Models.ps1` + `安装模型.cmd`，改完安装器需重打模型包或发小修复包。

## 本机工具路径（PATH 里没有，需要显式加）

```powershell
$git   = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\ucrt64\bin\git.exe"
$gitCmd= "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd"
$pwsh7 = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
$nodeBin="$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
$csc   = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$edge  = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

`release.ps1` 内部直接调用 `git`（需在 PATH），并要求 PowerShell 7：
先把 `$gitCmd`、`$gitBin`、`$nodeBin` 加进 `PATH`，再用 `$pwsh7 -File tools/release.ps1 …` 运行。

## 改代码之后的验证

快速自检（不改发布流程）：

1. C# 改动：`work/desktop/build.ps1` 重编（C# 5 语法，`csc` 编译，无 NuGet）。
2. 网页改动：`node work/analog-notes/scripts/build-offline.mjs <输出 index.html>`。
3. 有行为变化就跑相关测试，再跑发布级检查（见下）。

发布级与自动化门禁检查：

```powershell
# 1. 四重静态门禁（<=800 行 / GEB L3 / 字号>=12px / ESLint / TypeScript）
node tools/tests/test-static-gate.mjs
# 2. 外置皮肤包 Schema v1 / 安全红线 / WebView2 跨源访问回归
node tools/tests/test-theme-packs.mjs
# 3. 发布元数据一致性（runtime-lock.json / releases/README.md / HANDOFF.md）
node tools/tests/test-release-consistency.mjs
# 4. 本地运维控制台单元测试
node --test tools/cloud-console/tests/cloud-console.test.mjs
# 5. 工作台集成检查（321 页 / 约 1.01 GiB 合成 PDF、后台字幕、研究工坊、云端备份）
node tools/tests/test-workspace.mjs <候选 stage>/workspace
# 本地快速试跑可加 128（把填充降到 128 MiB）
node tools/tests/test-workspace.mjs <候选 stage>/workspace 128
# 6. 升级 / 自选资料目录 / 中断回退
& tools/tests/test-release-update.ps1 -PreviousReleaseZip <上一版完整包> -UpdateZip <候选增量包>
# 7. 双端升级回归（profile/usage/achievements 元数据同步、设备撤销、空间工作台移除与旧偏好回退）
node tools/tests/test-dual-platform-upgrades.mjs
```

字幕相关改动的额外自检：`tools/tests/test-workspace.mjs` 的 `testBackgroundSubtitles` 用模拟宿主（`qaRelease.post`）回放识别消息，并模拟 `subtitle-local:*` 离线翻译；改动消息契约或翻译流程时必须同步更新该测试。

## 发布下一版

```powershell
$runtime  = '.\outputs\DoNote-Windows-x64-2026-11-21-r122-交互优化.zip'   # 运行依赖锁
$previous = '.\outputs\r189\DoNote-Windows-x64-r189.zip'                   # 最新完整包基线
& $pwsh7 -NoProfile -ExecutionPolicy Bypass -File tools/release.ps1 `
  -Revision r190 -Version 26.1219.001 `
  -RuntimeArchive $runtime -PreviousReleaseZip $previous -OutputDirectory outputs
```

命令中的包路径从源码工作区解析。独立工作区使用主工作区的 `outputs` 路径。发布后按以下四步更新发布记录：

1. 打标签 `git tag -a r189 -m 'DoNote r189 (26.1218.004)' <本次构建用的提交>`。目标提交用发布记录里的 `sourceCommit`。
2. 更新 `docs/releases/runtime-lock.json` 的 `latestRelease`（运行依赖那段保持 r122 不动）。
3. 更新 `docs/releases/README.md` 的发布记录表与本文件 `## 当前状态（换手时）`。
4. 确认 `node tools/tests/test-release-consistency.mjs` 与 `git status` 干净，然后提交并同步推送 `main` 与 `work/r142-installer`。

手工复核单个包（可选）：

```powershell
& $csc /nologo /target:exe /platform:x64 /codepage:65001 /main:UpdateProbe /out:$env:TEMP\UpdateProbe.exe `
  /reference:System.Web.Extensions.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll `
  work/desktop/UpdateProbe.cs work/desktop/UpdatePackage.cs work/desktop/UpdateHost.cs
& $env:TEMP\UpdateProbe.exe .\outputs\r183\DoNote-Update-26.1215.002-to-r183.zip   # 输出 Verified package …
```

## 硬性约定（别踩）

- **WebView2 来源必须是 `yams-one.example`**，否则现有 IndexedDB 打不开；外置皮肤包虚拟主机 `https://themes.yams-one.example` 必须保持 `CoreWebView2HostResourceAccessKind.Allow`（`ThemePackHost.cs`），禁止改回 `Deny` / `DenyCors`。
- **互斥锁名 `YamsOne.Desktop`** 由宿主和更新器共用，升级时必须兼容。
- **脚本安全信任红线**：`theme-packs.js` 脚本免弹窗仅依据宿主计算的 `pack.officialBundledVerified === true`（实时比对 `bundled-themes\<id>\` SHA-256），禁止按皮肤 ID 字符串白名单放行。
- 发布包**不含** `Data/` 与模型实体（只占位空目录）；更新器负责保护用户资料、`Data\themes\` 与模型。
- `tools/release.ps1` 要求**工作树干净**，且 `-Version` 必须**大于**上一版基线版本（采用 `YY.MMDD.NNN`），`-Revision` 形如 `r184`。
- `-RuntimeArchive` 只能传锁定文件里那个 r122 包（发布包不含构建期运行依赖）。
- `work/desktop/*.ps1` 必须保存为 **UTF-8 带 BOM**：Windows PowerShell 5.1 读无 BOM 文件会把中文路径读成乱码（曾因此构建失败）。
- 打 ZIP 必须用正斜杠条目（`package-release.ps1`）；用 `Compress-Archive` 会写反斜杠，更新器 `GetEntry` 找不到文件（r36 事故）。
- 语音模型在线下载默认 `hf-mirror.com`（`DONOTE_HF_ENDPOINT` 可覆盖，`official` 切回官方）；缓存目录 `%USERPROFILE%\.cache\huggingface`。模型包内 `models\asr` 优先于缓存。
- 模型安装器：安装前先退出 DoNote；文件被占用会提示并继续，失败时退出码 3；找不到目录退出码 2。
- **公有仓库零泄露红线**：严禁向仓库提交任何真实公网 IP、手机号、Bearer Token、E2EE 口令、API Key、本机绝对用户名路径、Apple `DEVELOPMENT_TEAM` 或 RSA 签名私钥。不要改 `outputs/`、`work/*-stage/` 里的历史产物；不要提交 `Data/`、`models/`。

## 当前产品与跨端架构状态（2026-12-15）

- **离线本地优先是根基**：不联网、未登录私有云时所有阅读、批注、写作台、知识脉络与研究工坊能力均 100% 可用；同步是可选增量备份与跨端协同能力。
- **私有云零知识多端协同（PC + Web + 服务端已同步至最新）**：
  - 设置 → 多端协同支持 **「账号密码登录（推荐）| 访问令牌（Bearer Token）」** 双模式，支持 `12h` 提前续签、并发 `401` 单飞自动恢复、DPAPI 凭据保护与服务端 `state.json` SHA-256 会话持久化（重启容器三端不掉线）；保留「网盘文件夹对齐（`FolderSync`）」作为实验性可选方案。
  - 官网（`web/site/`）与零知识 Web 端（`app.donote.top`）已内置完整 AS-IS / 非商业学习研究声明与开源致谢；阿里云 ECS 等待 ICP 备案通过后即可通过运维控制台一键启用 Caddy HTTPS 并切换 `https://sync.donote.top`。
- **外置皮肤包生态（Theme Pack SDK v1.1）**：
  - 随包提供 5 套外置皮肤：`pixel-guild`（原版保留）、`pixel-guild-v2`（像素书院 2.0）、`precision-lab`（瑞士精密仪器室）、`ink-vermilion`（松烟雅集书斋）、`solarpunk-conservatory`（晨露玻璃花房），全部接入左下角统一身份成长卡 declarative slot（`ctx.setProfileCardSkin`）。
- **Apple 原生端（独立镜像目录 `I:\Anti_mac\04-完整工程源码\DoNote\apps\apple\`）**：
  - 已完成 15 项双端协议对齐整改与 Local-First 重构，与 Windows 主工程目录物理隔离；待回到 Mac 环境实跑 `swift test` 与 `xcodebuild` 验收。

## 下一步可以做的

1. **阿里云 ICP 备案通过后上线 HTTPS**：使用 `tools/cloud-console` 或 ECS `/opt/donote-sync/docker-compose.yml` 启用 Caddy 自动 HTTPS（`donote.top` / `app.donote.top` / `sync.donote.top`），收窄 `4318` 裸端口并写入工信部/公安网安备案号。
2. **Apple 端回 Mac 编译验收**：在 Mac 上执行 `swift test`（22 组单元测试）与真机重装，配合已升级会话持久化的 ECS 验证账号密码长期免重登与大附件并发 Range 下载。
3. **继续做稳产品主线**：「阅读 → 摘录 → 形成记录 → 找回出处」与「研究工坊 [E#] 溯源」核心链路。
4. **发布收尾自动化与端侧体验**：将打 tag、回写 `runtime-lock.json` 与 `releases/README.md` 自动化进 `release.ps1`；继续优化本地 GGUF 翻译模型设置页直下体验。
5. 用户明确说过：**不需要**把发布包复制/分卷到 `OUT/`；旧版 WebDAV / Google Drive 云备份已正式退场，勿再加回。

## 换手时先做这几件事

```powershell
cd H:\WorkSpace\DoNote_work
git log --oneline -10
git tag -l | Select-Object -Last 8
git status --porcelain
Get-ChildItem outputs\r183
Get-ChildItem outputs -Filter 'DoNote-Models*'
Get-Content docs\releases\runtime-lock.json
git remote -v
```

然后读 `AGENTS.md`、`work/desktop/AGENTS.md`、`work/analog-notes/public/AGENTS.md`、`docs/THEME-SDK.md`、`tools/tests/AGENTS.md`、`docs/releases/README.md`。
