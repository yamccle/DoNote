# DoNote · 本地优先的多模态知识精读与课题研究工作台

[![Latest Release](https://img.shields.io/badge/Release-r194%20(v26.1221.004)-2e5984?style=flat-square)](https://github.com/yamccle/DoNote/releases/tag/r194)
[![Base Installer](https://img.shields.io/badge/Full%20Installer-r172-35639c?style=flat-square)](https://github.com/yamccle/DoNote/releases/tag/r172)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20x64-1f6f54?style=flat-square)](https://github.com/yamccle/DoNote/releases/latest)
[![Architecture](https://img.shields.io/badge/Stack-WinForms%20%2B%20WebView2%20%2B%20Node%20%2B%20Python-475569?style=flat-square)](#系统架构与仓库导览)
[![Verification](https://img.shields.io/badge/QA%20Gates-9%2F9%20Passed%20%2B%20RSA--2048-6d529e?style=flat-square)](#从源码构建与发布校验)

**DoNote** 是一款面向跨学科文献精读、课程学习与工程科研攻关的 **Windows 桌面端本地优先知识工作台**。项目源于模拟与混合信号集成电路（IC）论文推导与设计问题排查场景，现已演进为覆盖理工科研、方法学综述、知识图谱构建与沉浸写作的通用研究平台。

它将 **PDF 论文、Markdown 文档、课程讲义 PPT/PPTX、学术研讨视频与离线网页** 统一纳入本机自主可控资料库，构建完整研究闭环：

> **拖拽分拣入库 → 多模态精读与多引擎公式保真翻译 → 6 色高亮批注与原文选区双向回跳 → 思维导图 / 知识脉络与沉浸式写作 → 实证驱动的 AI 课题研究工坊 → 加密备份与跨设备接力**

---

## 最新版本亮点：`r194`（`v26.1221.004` · 全端数据完整性深度修护 · 12 项审计缺陷全量清零 · 附件查表 243× 提速）

> **[r194 · v26.1221.004](https://github.com/yamccle/DoNote/releases/tag/r194)** 已发布 `r193 → r194` 增量补丁（701 KB；完整基线安装包见 **[r172](https://github.com/yamccle/DoNote/releases/tag/r172)**），已安装 `r172`–`r193` 用户可在软件内「设置 → 存储与更新 → 检查在线更新」自动按链无损热升级。

- **全端数据完整性深度修护与 243× 查表提速（`r194`）**：全面清零独立审查发现的 12 项跨端与本地数据完整性缺陷——服务端与客户端双层加固云端孤儿清理范围（`blob-gc-scoped-v2` 跨空间保护、活跃分片上传与本地回收站保护、`unreferencedAt` 24h 宽限期、空库强制全拉及旧版拒删）；Phase 1 合并后重建上传队列并新增上传中途并发编辑/删除检查点安全合并；新增 `meta-base-seq-v1` 阻断新设备首次同步盲覆云端主题与阅读进度；同批重复附件复用内存缓存且支持本地缺失回源；`/blobs/check` 按 1,500 项自动分批突破 5,000 上限；Windows 伴随窗强绑定原用户、跨窗切用户自动暂存草稿至原用户并关窗，IDB 事务层 `expectedProfileId` 彻底阻断跨用户写入；修复改标题保视频字幕与 JSON 备份按 ID/SHA-256 无损恢复；Web 端实现按会话不可变快照隔离自动保存、`accepted=0` 冲突留稿与正文未改逐字节保留桌面富文本 `bodyHtml`；将 E2EE 附件查表升级为纯内存批缓存（1,000 项查表 `292.2ms → 1.2ms`）并修复官网发布摘要提取门禁。

- **多端同步全链路 8 项深度加固与跨端同源修护（`r193`）**：上传前新增确定性密文预检 `resolveExistingEncryptedBlob`（含 `>= 8 MiB` 文件 `DNE2 → 旧 DNE1` 回退，云端已存在时 0 字节秒过并自动回写自愈服务端 `e2eeBlob`）；将 `hydrateE2eeIndexFromServer` 提前至 Phase 0、支持批量单次 `localStorage` 刷盘并在全量口令解密失败时速错；`onBatchCheckpoint` 自动对齐远端 `updatedAt`/`rev` 并接入取消信号与重试；严格分离 `localProfileId` 与 `remoteProfileId`（兼容存量 `metaEnvelope`）；`409` 批注合并重试同步回写本地库与摘要；分离真实网络速率统计并修复「已跳过」计数横跳、`25.0 GB` 配额兜底与换节点清缓存；同步修补 Web 端（`app.donote.top`）与 Apple 端同源孤儿 GC fail-closed 及 `409` 拉取游标边界。

- **E2EE 密文索引解耦与防误删孤儿 GC 门禁（`r192`）**：修复切换节点地址（如 `http://IP:端口` → `https://域名`）或换机冷启动后本地 `cipherSha256` 映射丢失导致的重复加密上传与误判大量有效云端附件为孤儿的严重缺陷——作用域仅绑定加密口令；在上传与孤儿扫描前自动向服务端零写入回填权威密文指纹；孤儿清理增加 24 小时宽限期并在仍有未解析附件时 fail-closed 拦截删除。

- **批注并发条件写入与存储限额非循环停传（`r191`）**：新增独立协议层 `sync-protocol.js`，全面对齐服务端 `annotation-base-seq-v1` 能力——按空间与批注类型持久化 `serverSeq`/`baseSeq`，遇并发 `409` 自动拉取远端最新修订并做确定性 CRDT 合并后有限重试（同步补齐 Markdown 批注重推）；遇账号配额不足（`413`）或服务器磁盘写入保护（`507`）立即停止重试与剩余队列上传，保留本机原件与已传检查点并给出明确提示（单文件超 `2 GiB` 仍支持跳过继续）；同步合入数字纸墨交互动效与焦点环/字号门禁精修。

- **真·离线网页收藏（Schema v2）全栈升级与微信/代理全图修复（`r190`）**：全新内容寻址离线媒体架构（按最终图片字节 SHA-256 前 16 位 `assetKey` 存储去重、正文与沙盒快照零重复冗余、兼容 SVG/MathML/KaTeX 离线公式渲染、资料库画廊自动取封面图、支持按需「补抓缺失图片」、独立登录窗采集需鉴权页面及一键导出 A4 离线 PDF 精读版）；根治微信公众号 `img.currentSrc` 末尾带 `#imgIndex=N` 锚点导致 WebView2 采集全量丢图、补图页被拦截、老图床非标 MIME（`image/jpg`/`pjpeg`/`x-png`/`application/octet-stream`）误丢及补图/升级后后台任务永久卡在 `5%` 的缺陷（支持三策略 Referer 自动轮换与魔数嗅探，实测微信 15 图技术长文首抓与补图均 15/15 完整离线）。

- **全站三层语义色彩体系 · 三档色标强度 · 栏目自选色与 Theme Pack SDK v1.2（`r188`）**：对标 Microsoft Fluent 2、Atlassian、Apple HIG 与 Linear 色彩规范，新增单一真源语义色彩层 `semantic-colors.css` / `semantic-tones.js`，统一 **8 类文件格式色**（PDF 绯红 / PPT 珊瑚橙 / MD 学者靛蓝 / Word 钴蓝 / 视频紫罗兰 / 音频玫红 / 图片翡翠绿 / 网页海洋青）与 **7 大栏目 + 创作三台 + 8 组自定义栏目色**（亮/暗双模式全量满足 WCAG AA `>=4.5:1`），消除历史跨页硬编码撞色，贯通资料库画廊与列表（含 8 类专属占位 SVG 图标）、总览继续阅读、侧栏主导航、栏目顶栏色标、文件夹栏目色继承、阅读器多开标签、写作台列表、课题研究工坊来源芯片与详情附件行；在「设置 → 外观与阅读」提供 **语义色标强度（克制微光 / 清晰直觉 / 高辨识色条）**、**栏目与文件夹身份着色**、**文件格式与阅读标签着色** 三项可选设置及 **栏目管理器 8 色自定义取色点**（含完整中英双语）；同步将外置皮肤规范演进至向后兼容 `schemaVersion: 1` 的 **Theme Pack SDK v1.2**（开放 `--ft-*` / `--cat-*` 可覆写令牌契约与防 `!important` 劫持自动化门禁）。

- **底部悬浮托盘可折叠/拖拽 · 根治阅读位置修订冲突反复弹窗 · SQLite 服务端合入（`r187`）**：底部悬浮托盘（「研读笔记板」「独立阅读窗」等）新增 `⋮⋮` 自由拖拽手柄（视口安全夹紧、窗口缩放自适应、双击复位）与 `›` 一键折叠为紧凑图标并记忆状态，彻底避免遮挡阅读器侧栏底部按钮；在 `notebook-v2.js` 与 `reader-session.js` 新增 `BroadcastChannel` 跨窗口状态修订同步与 `commitStatePatch` 冲突自动重读合并重试，根除跨窗或并发写入导致的「阅读位置未存档：另一个窗口已修改资料」反复弹窗；同步合入 2026-12-17 阿里云 SQLite 生产服务端（`state-store.mjs`、定时备份维护与 `annotation-base-seq-v1` 条件写入）与 SQLite 适配版桌面运维控制台。
- **同步游标事务收敛 · 跨端时长防重复累计 · 知识脉络大图适配（`r186`）**：在 `sync-foundation.js` 将游标与指纹写入延后至工作台校验、解密及本地提交完成后确认，并将自动同步改为按会话排队忙时补跑；修复 `achievement-cards.js` 零分钟不虚增与跨设备分钟数严格按设备桶幂等求和；优化 `knowledge-tree-ui.js` 大图 `fitCanvas` 缩放下限，解决超大关系图裁切问题。
- **跨端成长同步 · 彻底移除空间工作台 · 双端回归门禁（`r185`）**：`/api/sync/v1` 元数据新增 `profile` / `usage` / `achievements`，通过每设备 G-Counter 与只增集合合并，让桌面端与 Apple 端同步用户名、在线时长、登录天数、经验值与解锁成就闪卡且重入幂等不重复累加；彻底删除「新一代空间工作台」（`spatial-shell/home/dock` 及其样式、设置切换项、双语文案与官网宣传），旧 `spatial` / `atelier-glass` 偏好自动回退 `classic`；同步补齐 Apple 仓 Web 侧 `scholar-sync.js` 适配层与文档；新增 `test-dual-platform-upgrades.mjs` 回归门禁覆盖同步协议、PDF 多笔画透传、伴生配图折叠、成长合并与空间工作台移除。
- **文件夹拖拽入库修复 · AI 接口 2048 MiB 上限 · 多端 90 天会话与设备下线同步（`r184`）**：修复拖拽普通文件夹在连接 AI 助手或异步主题包校验后 `DataTransfer` 进入保护模式被清空导致静默无响应的问题（在 `file-drop-triage.js` 与 `theme-packs.js` 的 `drop` 事件首帧同步捕获文件与目录句柄，并对深度 0/1 `theme.json` 快速剪枝）；将 AI 接入接口（`work/ai-bridge/server.mjs`、`openapi.json`、`AI接入指南.md`、`ai-management.js`）单文件上传与流式拉取上限从 `100 MiB` 提升至 `2048 MiB`（`1800s` 超时）；同步 Apple 端与私有云服务端最新体验，升级桌面端发送 `clientType: "desktop"` 接入 **90 天持久化 `as_` 会话**、`/api/auth/refresh` 滑动续签、代理放行 `DELETE` 与 `X-DoNote-Device-Id`，并在「设置 → 多端协同」新增单设备强制下线移除与清理 30 天前离线设备，同时修正 `sync-v1.mjs` 中 `callerDeviceId()` 返回布尔值的潜在校验缺陷。
- **统一身份成长卡与 Theme SDK v1.1 插槽融合（`r183`）**：将左下角原版账户卡与 6 维真实经验成长等级原生合二为一（新增公共成长服务 `scholar-progress.js`，支持展开态分区交互、56px 折叠态 3px 迷你进度条、设置中开关成长等级与「皮肤徽章 / 保留头像」切换）；向外置皮肤开放声明式插槽 `ctx.setProfileCardSkin`，彻底消除双卡重复；随包首发并全量接入新插槽的 4 套昼夜双态外置皮肤：**像素书院 2.0 (`pixel-guild-v2`)**、**瑞士精密仪器室 (`precision-lab`)**、**松烟雅集书斋 (`ink-vermilion`)**、**晨露玻璃花房 (`solarpunk-conservatory`)**（每套均含 20 枚零重复定制图标、专属成长徽章/进度条与研究工坊三态助手）。

- **彻底根治 GitHub 更新检查 `403 (rate limit exceeded)`（`r182`）**：新增免 API 限流发现模块 `OnlineUpdateFeed.cs` 与 `LocalUpdate.cs` 双轨升级策略——检查最新正式版与单跳增量升级优先走 `HEAD /releases/latest`、`raw.githubusercontent.com`、`releases.atom` 与 Releases CDN 签名清单 `DoNote-*-release.json`（**0 次**消耗 `api.github.com` 60 次/小时配额），多跳升级链自动通过 CDN 签名清单 + `HEAD Content-Length` 并行回溯规划且强制通过 `UpdateSignature.cs` RSA-2048 验签；对 403/429 限流立即熔断不空耗重试。
- **PC 端多端协同零知识账号登录与单飞自动续签（`r181`）**：在「设置 → 多端协同」新增「账号密码登录（推荐）| 访问令牌（Bearer Token）」双模式切换器（明文密码永不上传，零知识派生同时驱动本地 E2EE 端到端加密，并兼容存量 Bearer Token 配置）；新增独立认证层 `sync-auth.js` 与 Windows C# 宿主 `auth-login / auth-logout / probe-health` 代理，支持 12 小时提前续签、多路并发 401 单飞自动恢复与改密/限流即时熔断；修复 `ThemePackSync.cs` 云端皮肤同步接口路径并接入自动续签；服务端 `server.mjs` 将会话按 SHA-256 摘要随 `state.json` 持久化，重启容器三端均不掉线。
- **写作台大纲与知识脉络无限画布修复（`r180`）**：修复长文档写作台右侧大纲被 Flexbox 挤压成细线的问题（`flex: 0 0 auto` + 清晰 H1–H4 层级 + 完整悬停提示，并保留信号名下划线）；移除知识脉络节点/分组框向上向左拖拽的 `x>=8/y>=8` 上限，连线 SVG、居中适配、迷你地图与高清导出全面支持四向负坐标无限画布。
- **外置皮肤包 WebView2 跨源加载修复与防重挂载（`r179`）**：将 `ThemePackHost.cs` 中外置皮肤虚拟主机 `https://themes.yams-one.example` 权限由 `Deny` 修正为 `Allow`，根治外置皮肤 `runtime.js` / CSS / `@font-face` 加载失败问题；在 `theme-packs.js` 引入单调 `mountToken` 消除启用皮肤时并发双挂载竞态并显式提示样式加载错误。
- **开源协议合规加固与全仓零泄露脱敏（`r178`）**：为 3 个直接导入 `PyMuPDF`/`pdf2zh`/`BabelDOC` 的隔离 Python 子进程脚本补齐显式 AGPL-3.0 协议头与上游 `MODIFICATIONS.md`；将 35 份完整开源许可证文本（含 FFmpeg/x264/x265 GPL-2.0、思源宋体 SIL OFL 1.1、`THIRD-PARTY-SOURCES.md` 对应源码索引）纳入构建自动打包；关于弹窗升级为 32 项拆清协议与 AS-IS/用户文献版权声明；全仓彻底清理公网 IP、个人路径与设备名残留。
- **新版「关于 DoNote」与日期版本号规范（`r177`）**：启用 `vYY.MMDD.NNN` 日期版本号规则，重构无顶栏一体化圆角「关于 DoNote」卡片（一键复制诊断信息、Logo 灵感闪卡彩蛋、直达本地 `docs\licenses\` 目录）与官网个人非商业合规声明。
- **高危安全加固、Job Object 进程托管与包体瘦身（`r176`）**：根治 DPAPI 空令牌覆盖隐患；封堵外置皮肤包按 ID 伪造跳过脚本信任弹窗的绕过路径；加固富文本/Markdown 防 XSS；新增 `ProcessSupervisor.cs`（Job Object 托管后台子进程 + 自动清理历史热更备份）；退场旧 WebDAV 并保留自洽「网盘文件夹对齐（`FolderSync`）」；裁剪 `ocr/` 与 `katex/` 使桌面工作台瘦身 26%。
- **外置热更新皮肤包引擎与全站 100% 英文覆盖（`r175`）**：受更新器保护的 `Data\themes\` 只读虚拟主机、双缓冲热重载、Style Settings 四类参数实时微调、示范皮肤「像素书院 · Pixel Guild」及三域模块化中英双语覆盖与六栏设置中心重构。
- **DNE2 256 KiB 分块加密、零知识网页端与私有云运维控制台（`r172–r174`）**：支持 Windows DPAPI 凭据加密与 4 MB 分片断点续传、HTTP `Range/206` 流式秒开、`web/app` 零知识网页端及本地零信任 SSH 运维控制台。

---

## 目录

1. [核心能力全景矩阵](#核心能力全景矩阵)
2. [核心工作流与界面预览](#核心工作流与界面预览)
3. [下载、安装与在线自动升级](#下载安装与在线自动升级)
4. [多级容灾备份与跨设备协同配置](#多级容灾备份与跨设备协同配置)
5. [离线语音识别与本地大模型翻译配置](#离线语音识别与本地大模型翻译配置)
6. [系统架构与仓库导览](#系统架构与仓库导览)
7. [开源致谢与许可证声明](#开源致谢与许可证声明)

---

## 核心能力全景矩阵

| 能力域 | 关键特性摘要 |
| --- | --- |
| **经典学术工作台与总览** | 克制舒展的学术纸感单一经典工作台：四色继续阅读进度环、行动导向指标、每日使用足迹、`Ctrl+K` 聚光灯检索与多列拖拽看板。 |
| **批量入库与治理** | 篮板式全局拖拽投递与「投递归档分拣台」（一键清洗文件名冗余前后缀、自动折叠 Markdown 伴随配图、按本地子目录自动建多级文件夹、两阶段 Markdown 去重互链入库）；严格 `60px` 等高目录卡片与研究方向降噪治理。 |
| **PDF 深度精读与翻译** | 多标签并行阅读、`1 GB+` 超长文档区间流式读取、MinerU 混合矢量护航智能单栏重排（ONNX `DocLayout-YOLO` + XY-Cut + 数学符号解码）、PDFMathTranslate 整页公式保护双语对照（支持百度标准/高级 QPS + 云端词库、微软 Azure 批量、OpenAI 并发、本地 Qwen3 GGUF 级联批译 + Vulkan GPU 加速）、离线扫描页框选 OCR、六色批注、**「被引用 N」反向穿梭角标** 与流式 KaTeX AI 问答。 |
| **Markdown 精读、写作台与导图** | `.md` 附件全屏阅读（目录锚点重映射、GFM 表格、脚注、任务列表、代码高亮、KaTeX 公式、本地配图与子文档内链返回栈）、**6 色划词高亮与防编辑重锚定批注侧栏**；一键切换离线 **Milkdown Crepe 所见即所得写作台**（`/` 斜杠菜单、`[[` 多模态双链直达 PDF 页码/视频时间点）与 **MindBraid 专业思维导图**（8 布局、13 风格 × 14 配色、双向实时写回 `.md` 与演说放映）。 |
| **知识脉络 · 思维树工作台** | 默认全屏三视图双引擎（思维树 / 关系图 / MindBraid 导图）、自定义导图 CRUD、30 步可见撤销/重做、拖线关联、联动分组框、可索引画布便签与图片夹、快捷键录制、迷你导航地图、高清 PNG/SVG 导出及可拖拽分栏内置多格式预览。 |
| **视频多模态学习** | 本地 `faster-whisper` 分段语音识别与「识别时同步离线翻译」边看边出双语字幕、画面双语叠加与可编辑时间轴、框选定格批注，以及 **「✦ AI 助教问答」多模态面板**（当前视频帧 + 上下文双语字幕、KaTeX 推导、`[MM:SS]` 时间码跳播与一键沉淀笔记）。 |
| **PPT 讲义与网页收藏** | PPT / PPTX 受控内联 SVG 舞台（支持内嵌视频原生 `<video>` 播放与音频切换、`slide:*` 跳页、选字与 `Ctrl+滚轮` 缩放、密码解锁、逐页批注、「AI 精读」侧栏与双栏图文讲义导出）；单进程 8 路并发防 SSRF 极速网页收藏与离线摘录回跳。 |
| **课题研究工坊 & AG-UI** | 「先提问后选源」自动全库检索推荐（证据仅锚定原始资料）、三态确定性引文核验（原文已核验 / OCR 近似 / 推断）、点击 `[E#]` 直达原文高亮与 `Shift+点击` 同屏对照、对比矩阵 / 张力图谱 / 审查官 / 简报闪卡；内置 **AG-UI 1.0** 本地科研 Agent 协议运行时（HITL 审批卡片、RFC 6902 JSON Patch 与 20 步撤销栈）。 |
| **AI 枢纽、MCP 与安全体系** | 统一 **「AI 大模型服务商中心」**（支持本机 DPAPI 或便携主口令 `PBKDF2 + AES-256-CBC + HMAC-SHA256` 跨电脑加密同步，按场景分配模型与快/均衡/深度思考强度档位）与独立「翻译服务设置」正交解耦；内置 **MCP** 外部助手授权网关（8 项细粒度权限与 4 项证据只读工具）；RSA-2048 强制验签更新链与全站无 `yams-one` 内置确认弹窗。 |

---

## 核心工作流与界面预览

### 1. 莫兰迪 Bento 总览、行动导向指标与 `Ctrl+K` 快捷指令

打开软件即进入克制舒展的学术纸感「总览」首屏：
- **继续阅读（低饱和类型色相区分）**：精确恢复最近未读完的 PDF 页码、视频时间码、PPT 幻灯片页或离线网页位置，以低饱和莫兰迪色柔和区分资料形态。
- **行动导向指标与每日使用足迹**：计划仅统计进行中项、问题仅统计未解决项、文献仅统计近 7 天新增；右侧足迹图自动记录每日活跃陪伴。
- **顶栏常驻 `快捷指令 Ctrl+K` 与后台任务入口**：一键全库聚光灯检索（覆盖记录、PDF 正文/OCR、PPT 讲义与视频字幕）并统一追踪后台识别、翻译、备份与更新进度。

![经典学术模式总览：低饱和莫兰迪继续阅读、行动导向指标与每日足迹](docs/screenshots/workspace.png)

| 课题研究工坊（`Ctrl+Shift+S` · 秒开实证问答） |
| --- |
| ![课题研究工坊](docs/screenshots/research-studio.png) |

### 2. PDF 深度精读、智能重排对照与双向选区回跳

- **无嵌套顺向翻译与专业术语胶囊**：划选段落或对扫描页运行离线「框选识字」后，右侧按「原文 → 专业术语胶囊 → 译文」顺向呈现；支持 MinerU 混合矢量护航智能排版与 PDFMathTranslate 整页公式保护对照。
- **双向证据链与原出处选区回跳**：摘录文字、框选图表或 AI 推导解析可直接 **「追加到已有记录」**；记录详情点击「引用资料」直达原 PDF 页并闪烁高亮选区，PDF 页面右上角同步显示 **「被引用 N」** 角标供反向穿梭。

![PDF 阅读器：多标签精读、术语胶囊翻译与追加到已有课题记录](docs/screenshots/pdf-reader.png)

| 课题问题详情：截取图表与「引用资料」精准回跳 | PDF 智能排版：双栏论文结构化重排与段落双语对照 |
| --- | --- |
| ![课题问题详情与 PDF 引用资料回跳](docs/screenshots/pdf-excerpt-jumpback.png) | ![PDF 智能排版与双语对照翻译](docs/screenshots/pdf-reflow.png) |

### 3. 视频双语同步字幕与多模态 AI 助教问答

- **边识别边翻译的双语字幕流**：本地 `faster-whisper` 分段提取英文字幕并同步调用内置离线翻译模型生成中文，后台任务持续运行并支持随时点任务条返回原视频。
- **「定格批注 | ✦ AI 助教问答」双页签面板**：暂停视频提问时自动附带当前画面帧与附近双语字幕上下文，渲染 KaTeX 公式推导，点击 `[MM:SS]` 时间码胶囊一键跳播或沉淀笔记。

![视频多模态 AI 助教问答：当前画面帧解析、KaTeX 公式推导与时间码胶囊跳播](docs/screenshots/video-ai-qa.png)

![视频双语字幕：识别时同步离线翻译、画面双语叠加与时间轴校对](docs/screenshots/video-subtitles.png)

### 4. 篮板式拖拽分拣、多级目录治理与网页离线收藏

- 外部拖入 PDF、PPTX、DOCX、Markdown 或音视频即唤起「投递归档分拣台」，支持自动清洗标题、折叠 Markdown 伴随配图、按本地子目录建夹与两阶段去重互链入库。
- 单进程 8 路并发防 SSRF 极速收藏公开网页（支持极速纯正文模式），离线批注后可从研究笔记一键回跳原句位置。

| 篮板式拖拽分拣台：一键清洗标题、新建子目录与批量打标 | 多级目录与网页离线摘录回跳 |
| --- | --- |
| ![拖拽归档分拣工作台](docs/screenshots/drop-triage.png) | ![网页离线阅读与原文摘录回跳](docs/screenshots/web-excerpt.png) |

### 5. 私有云服务器同步、Markdown 6 色高亮与成就殿宇

- **私有云服务器全量增量同步**：直连自建阿里云 ECS / `/api/sync/v1` 节点，支持 **Windows DPAPI** 加密保存凭据与 `DNE1`（AES-256-GCM）端到端加密，全量同步笔记、阅读进度、PDF 批注、**Markdown 6 色高亮**及含视频课件在内的全资料库附件，并配有 iCloud 风格空间水位条与活动日志。
- **Markdown 6 色高亮批注与课题研究工坊（`Ctrl+Shift+S`）**：划词即现 6 色浮动条与防编辑重锚定批注侧栏；研究工坊秒级开启，先提问自动推荐相关原始资料，支持三态引文核验与 `[E#]` 点击直达高亮。
- **成就殿宇与 MCP 连接器**：10 张 3D 翻面里程碑卡牌（第 01 卡致敬模拟 IC 初心，未解锁卡牌严格隐藏）与 8 项细粒度权限的本机 MCP 授权网关。

| 重构后的「多端协同」设置中心（Hero 状态卡 + 云端空间水位条） | Markdown 6 色高亮与批注侧栏 |
| --- | --- |
| ![重构后的设置中心多端协同页](docs/screenshots/multi-device-sync.png) | ![Markdown 6 色高亮与批注侧栏](docs/screenshots/md-annotations.png) |

![成就殿宇：十张里程碑典藏卡牌与活跃进度统计](docs/screenshots/achievement-hall.png)

---

## 下载、安装与在线自动升级

### 快速获取路径

- **全新安装 / 较早版本升级**：下载下方最新完整基线 **[r172（`26.1172.0118`）](https://github.com/yamccle/DoNote/releases/tag/r172)** 安装向导或便携压缩包，直接一步到位；已安装旧版（如 `r167`～`r171`）亦可在软件内「设置 → 存储与更新 → **检查在线更新**」一键无损升至 **`r172`**。
- **已安装 `r171`（`26.1171.0117`）**：直接在软件内点「检查在线更新」，或下载下方 `r171 → r172` 增量补丁（仅 **617 KB**）选择本地 ZIP 安装。
- **离线模型分卷**：按需从 [模型包发行页 `models-2026-11-23`](https://github.com/yamccle/DoNote/releases/tag/models-2026-11-23) 单独下载。

### 最新完整版与增量补丁：`r172`（`26.1172.0118`）

| 文件 | 用途 | 大小 | SHA-256 |
| --- | --- | ---: | --- |
| [Windows x64 安装向导](https://github.com/yamccle/DoNote/releases/download/r172/DoNote-Setup-x64-r172.exe) | **推荐首次安装**（免管理员权限，自动建快捷方式与注册卸载项） | 1,081,598,179 字节 | `96d89741e3605229b338fdc0b9fc4db248087bf9099100584acb54c3186b4000` |
| [Windows x64 便携完整包](https://github.com/yamccle/DoNote/releases/download/r172/DoNote-Windows-x64-r172.zip) | 绿色免安装解压即用（适合移动硬盘或自定义路径） | 1,081,405,611 字节 | `0d276bfa13a06d1507af6a5c7b6b8dcd8305837e344662bce18fb11a3c2f5ffa` |
| [r171 → r172 增量补丁](https://github.com/yamccle/DoNote/releases/download/r172/DoNote-Update-26.1171.0117-to-r172.zip) | 本机已安装 `r171`（亦可软件内自动检查更新） | 631,710 字节 | `cfcbe629a7c0461eb3b9971bd9085cf5ec939e7e278121b32902e05fcb88fcf3` |
| [r172 发布记录](https://github.com/yamccle/DoNote/releases/download/r172/DoNote-r172-release.json) | 源码提交、依赖锁、RSA-2048 签名与 9/9 全量门禁记录 | 2,208 字节 | `af4ec0985e3a21edc794fed89a0ddbd5d5ad84d4afe77de71e592b73f00296ef` |
| [SHA256SUMS.txt](https://github.com/yamccle/DoNote/releases/download/r172/SHA256SUMS.txt) | 发行产物公开 SHA-256 校验文本 | 382 字节 | 核对下载指纹 |

### 安装校验与无损升级说明

1. **方式 A · 用户级安装向导（推荐）**：在 Windows 10 / 11 x64 双击 `DoNote-Setup-x64-r167.exe`，默认安装至 `%LocalAppData%\Programs\DoNote`（无需管理员权限），覆盖升级与默认卸载均完整保留 `Data/` 与 `models/`。
   - **SmartScreen 提示与校验**：安装包暂未接入商业代码签名，首次运行如遇 Windows SmartScreen 拦截，点击 **「更多信息」→「仍要运行」**；安装前可通过 `Get-FileHash .\DoNote-Setup-x64-r167.exe -Algorithm SHA256` 核对上表指纹。
2. **方式 B · 便携绿色压缩包**：解压至任意可写目录，双击 `DoNote.exe` 运行（依赖系统内置 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)）。
3. **软件内一键在线升级**：打开「设置 → 资料与系统 → 检查在线更新」，更新器强制核验 `RSA-SHA256` 清单签名、自动计算最短多步路径（如 `r167 → r168 → r169`）、支持 HTTP `Range` 断点续传与失败自动回滚，全程保护 `Data/` 与 `models/`。

---

## 多级容灾备份与跨设备协同配置

### 1. 本机流式大目录备份与云端版本化快照

打开「设置 → 资料与系统 → **备份与恢复**」（或顶栏备份按钮）：
- **流式备份到文件夹（推荐 · 不限容量）**：分块流式写入移动硬盘或 NAS，导出前检查磁盘剩余空间，逐附件校验 SHA-256 并附带应急只读版 `离线阅读.html`。
- **云端版本化快照（Google Drive / WebDAV）**：绑定 [Google 云端硬盘同步目录](https://support.google.com/drive/answer/13401938?hl=zh-Hans) 或 HTTPS WebDAV（可搭配 [rclone serve webdav](https://rclone.org/commands/rclone_serve_webdav/)），自动保留最近 `3 / 5 / 10 / 20` 份快照。
- **轻量单文件导出与增量无损恢复**：总附件 `500 MB` 内支持 ZIP / JSON 导出；导入恢复时自动按记录编号与内容指纹去重并重映射 PDF / Markdown 批注与引用，绝不覆盖既有笔记。

### 2. 在另一台电脑继续阅读与跨机加密 AI 凭证

1. 在两台电脑使用同一云盘客户端（Google Drive / 坚果云 / Nextcloud）同步同一目录，或在移动硬盘中直接运行便携版。
2. 若需跨电脑携带 AI 服务商密钥，在「设置 → AI 与翻译」启用 **便携 / 主口令加密模式**（写入 `Data\ai-hub-portable.json`，新电脑输入一次主口令即可本地信任缓存免重输）。
3. 在「设置 → 多端协同」选择云盘同步目录并点击「立即对齐」，即可跨机接力阅读。

---

## 离线语音识别与本地大模型翻译配置

**不下载额外模型亦可完整使用 DoNote 核心功能**：日常记录、PDF/Markdown/PPT 精读批注、思维导图、网页收藏、离线 OCR、全文检索、云端 AI 问答及**随包内置快速离线英译中模型**（`Helsinki-NLP opus-mt-en-zh` INT8）均开箱即用。需要**本地视频语音转写**或**本地 Qwen3 大模型深度翻译**时可按需选配：

> **GitHub 离线模型整合包分卷（[`models-2026-11-23` Release](https://github.com/yamccle/DoNote/releases/tag/models-2026-11-23)）**：  
> 内含全部 4 档 Whisper 识别模型与 3 档 Qwen3 GGUF 翻译模型（`Models.z01`～`Models.z12` + `Models.zip` + `SHA256SUMS.txt`）。下载至同一目录后可在 PowerShell 一键拼接还原：
> ```powershell
> $all = @(Get-ChildItem Models.z* | Sort-Object Name) + @(Get-Item Models.zip)
> $out = [IO.File]::Create("Models.zip.full")
> foreach ($f in $all) { $s = $f.OpenRead(); $s.CopyTo($out); $s.Dispose() }
> $out.Dispose()
> # 拼接后大小 9,253,612,302 字节，SHA-256: e1b8957884885cc41e67a1fc722bf045b18259dff3a5273e4eebbc6cc56371f4
> # 改名为 Models.zip 解压得到 DoNote-Models-x64-2026-11-23.zip，退出 DoNote 后双击「安装模型.cmd」自动安装。
> ```

### 1. 视频语音识别模型（`faster-whisper`，按需选装一档）

点击视频「生成英文字幕」默认通过国内镜像 `hf-mirror.com` 自动下载并缓存（可设环境变量 `DONOTE_HF_ENDPOINT=official` 切官方源），也可手动放入 `models\asr\<目录名>\`：

| 软件内档位 | 本地存放路径 | 国内镜像文件页 | Hugging Face 官方页 | `model.bin` 字节数与 SHA-256 |
| --- | --- | --- | --- | --- |
| 轻量 · `base` | `models\asr\base` | [hf-mirror · base](https://hf-mirror.com/Systran/faster-whisper-base/tree/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66) | [HF · base](https://huggingface.co/Systran/faster-whisper-base/tree/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66) | 145,217,532 字节<br>`d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9` |
| 轻量 · `small`（默认） | `models\asr\small` | [hf-mirror · small](https://hf-mirror.com/Systran/faster-whisper-small/tree/536b0662742c02347bc0e980a01041f333bce120) | [HF · small](https://huggingface.co/Systran/faster-whisper-small/tree/536b0662742c02347bc0e980a01041f333bce120) | 483,546,902 字节<br>`3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671` |
| 均衡 · `large-v3-turbo` | `models\asr\large-v3-turbo` | [hf-mirror · turbo](https://hf-mirror.com/dropbox-dash/faster-whisper-large-v3-turbo/tree/0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf) | [HF · turbo](https://huggingface.co/dropbox-dash/faster-whisper-large-v3-turbo/tree/0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf) | 1,617,884,929 字节<br>`e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da` |
| 高准确 · `large-v3` | `models\asr\large-v3` | [hf-mirror · large-v3](https://hf-mirror.com/Systran/faster-whisper-large-v3/tree/edaa852ec7e145841d8ffdb056a99866b5f0a478) | [HF · large-v3](https://huggingface.co/Systran/faster-whisper-large-v3/tree/edaa852ec7e145841d8ffdb056a99866b5f0a478) | 3,087,284,237 字节<br>`69f74147e3334731bc3a76048724833325d2ec74642fb52620eda87352e3d4f1` |

### 2. 本地 Qwen3 GGUF 翻译模型与可选 Vulkan GPU 加速

安装包已内置 `llama.cpp` 推理后端，将 GGUF 权重放入 `models\translation\` 即可在「设置 → AI 与翻译」切换为「本地大模型」；亦可执行 `pwsh -File .\tools\enable-vulkan-gpu.ps1 -InstallDir <安装目录>` 启用 AMD / NVIDIA / Intel GPU 加速（`-Disable` 一键回退 CPU）：

| 档位与定位 | 保存目标路径与文件名 | 国内镜像直链 | Hugging Face 直链 |
| --- | --- | --- | --- |
| **高质量（4B）** · 长段落专业消歧 | `models\translation\Qwen3-4B-Instruct-2507-Q4_K_M.gguf`（约 2.33 GiB） | [hf-mirror 下载](https://hf-mirror.com/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf) | [HF 下载](https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf) |
| **轻量（1.7B）** · 日常精读均衡之选 | `models\translation\Qwen3-1.7B-Q4_K_M.gguf`（约 1.19 GiB） | [hf-mirror 下载](https://hf-mirror.com/bartowski/Qwen_Qwen3-1.7B-GGUF/resolve/main/Qwen_Qwen3-1.7B-Q4_K_M.gguf) | [HF 下载](https://huggingface.co/bartowski/Qwen_Qwen3-1.7B-GGUF/resolve/main/Qwen_Qwen3-1.7B-Q4_K_M.gguf) |
| **极速（0.6B）** · 低占用快速浏览 | `models\translation\Qwen3-0.6B-Q8_0.gguf`（约 610 MiB） | [hf-mirror 下载](https://hf-mirror.com/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) | [HF 下载](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf) |

详见随包说明：[视频模型下载说明](work/desktop/视频模型下载说明.md) · [本地离线翻译模型说明](work/desktop/本地离线翻译模型说明.md) · [模型目录说明](work/desktop/模型目录说明.md) · [MinerU 智能排版说明](work/desktop/MinerU智能排版说明.md)。

---

## 系统架构与仓库导览

```text
DoNote/
├── work/desktop/              # Windows 桌面宿主 (C# WinForms + WebView2)、自绘可缩放窗框、双栏设置中心、便携加密保险箱、RSA 验签更新器与安装向导
├── work/analog-notes/public/  # 零构建前端核心：经典/空间双轨工作台、PDF/Markdown(6色高亮批注)/PPT/视频/网页阅读器、Milkdown 写作台、MindBraid 导图、知识脉络与 AG-UI 研究工坊
├── work/analog-notes/scripts/ # 单一真相桌面工作台构建脚本 (build-desktop-workspace.mjs) 与离线便携 HTML 打包脚本
├── work/ai-bridge/            # 本机与自建节点服务：MCP 外部助手授权网关、AG-UI 1.0 运行时与 /api/sync/v1 内容寻址同步服务
├── work/video-runtime-build/  # 定制双语排版与文献翻译 Python 源码子模块（运行时由锁定 r122 归档提供）
├── tools/                     # 确定性发布流水线 tools/release.ps1 与 34 个隔离自动化回归测试套件 tools/tests/
└── docs/                      # 发布溯源与依赖锁 (docs/releases/)、工程交接指南 (docs/HANDOFF.md)、项目报告与界面截图
```

### 从源码构建与发布校验

构建环境需 Windows x64、PowerShell 7、.NET Framework 4.x `csc.exe`、Node.js（≥ 22）、Git、Microsoft Edge Stable 与 Playwright，并放置 [docs/releases/runtime-lock.json](docs/releases/runtime-lock.json) 锁定的 `r122` 运行依赖归档：

```powershell
# 1. 运行四重静态门禁（<=800行 / GEB L3 契约 / >=12px 字号 / 词法重名 + ESLint no-undef + TypeScript allowJs）与核心回归
node tools/tests/test-static-gate.mjs
node tools/tests/test-release-consistency.mjs
node tools/tests/test-md-preview.mjs <候选构建目录>/workspace
node tools/tests/test-workspace.mjs <候选构建目录>/workspace
pwsh -File tools/tests/test-update-chain.ps1
pwsh -File tools/tests/test-setup-installer.ps1

# 2. 确定性正式构建与签名（同步产出安装向导 .exe + 便携 .zip + 增量补丁 + RSA-2048 发布记录 + SHA256SUMS.txt）
pwsh -File tools/release.ps1 -Revision r169 -Version 26.1169.0115 `
  -RuntimeArchive .\outputs\DoNote-Windows-x64-2026-11-21-r122-交互优化.zip `
  -PreviousReleaseZip .\outputs\r168\DoNote-Windows-x64-r168.zip `
  -OutputDirectory .\outputs
```

工程架构规范、发布细则与阶段报告请参阅 [AGENTS.md](AGENTS.md)、[docs/HANDOFF.md](docs/HANDOFF.md)、[docs/releases/README.md](docs/releases/README.md) 与 [docs/PROJECT-REPORT-r169.md](docs/PROJECT-REPORT-r169.md)。

---

## 开源致谢与许可证声明

DoNote 基于以下优秀的开源软件与公开模型权重构建（各组件完整许可证文本随发布包附于 `docs/licenses/`、`ai-bridge/Node-LICENSE.txt`、`video-runtime/LICENSE.txt` 及 `workspace/` 对应目录）：

### 1. 桌面宿主、协议规范与内嵌运行时
- **Microsoft Edge WebView2 SDK**（[developer.microsoft.com](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)）：Microsoft Edge WebView2 SDK License
- **Node.js `v24.22.1`**（[github.com/nodejs/node](https://github.com/nodejs/node)）：MIT License
- **Python `3.12.10`**（[github.com/python/cpython](https://github.com/python/cpython)）：PSF-2.0
- **AG-UI Protocol (`AG-UI 1.0`)**（[github.com/ag-ui-protocol/ag-ui](https://github.com/ag-ui-protocol/ag-ui)）：MIT License（本地科研 Agent 流式事件与 HITL/JSON Patch 运行时遵循其协议规范）
- **Model Context Protocol (`MCP`)**（[github.com/modelcontextprotocol](https://github.com/modelcontextprotocol)）：MIT License（AI 助手连接器与课题研究工坊工具遵循其协议规范）

### 2. 工作台、写作台、思维导图、OCR 与多格式阅读器组件
- **PDF.js `5.6.205`**（[github.com/mozilla/pdf.js](https://github.com/mozilla/pdf.js)）：Apache-2.0（含解码器与标准字体对应 BSD / GPLv2 with Font Exception）
- **Milkdown Crepe (`@milkdown/crepe` `7.23.1`)**（[github.com/Milkdown/milkdown](https://github.com/Milkdown/milkdown)）· **MindBraid `v0.1.12`**（[github.com/Soren-ac/MindBraid](https://github.com/Soren-ac/MindBraid)）：MIT License
- **pdf-lib** · **KaTeX**（含 KaTeX 数学字体）· **Marked** · **MiniSearch** · **`@web-ppt/core 0.6.0` & `fflate 0.8.2`** · **js-sha256**：MIT License
- **Citation.js（含 `moo`）**：MIT License（`moo` 为 BSD-3-Clause）
- **markdown-it** · **markdown-it-footnote**：MIT License；**markdown-it-task-lists**：ISC License；**highlight.js**：BSD-3-Clause
- **JSZip**：MIT / GPL-3.0 双重许可（本项目按 MIT 使用）
- **Tesseract.js `7.0.0` & `tesseract.js-core 7.0.0`**（[github.com/naptha/tesseract.js](https://github.com/naptha/tesseract.js)）：Apache-2.0；**`@tesseract.js-data/eng` & `@tesseract.js-data/chi_sim 1.0.0`**（Tesseract 4.0.0 离线中英文识别数据）：MIT License
- **Mozilla Readability**（[github.com/mozilla/readability](https://github.com/mozilla/readability)）：Apache-2.0

### 3. 版面解析、离线语音、翻译推理与字体
- **MinerU `4.2.1`**（[github.com/opendatalab/MinerU](https://github.com/opendatalab/MinerU)）：MinerU Open Source License（基于 Apache-2.0；本地免费使用合规，对外提供在线服务须显著标识 MinerU）
- **PDFMathTranslate (`pdf2zh` `1.9.11`) & BabelDOC `0.2.33`**（修改版源码位于 `work/video-runtime-build/pdfmathtranslate-src/`，变更说明见 `MODIFICATIONS.md`）：AGPL-3.0
- **DocLayout-YOLO & ONNX Runtime**：Apache-2.0 / MIT
- **PyMuPDF (`fitz`)**：AGPL-3.0（仅由独立隔离的 Python 子进程脚本调用）
- **bilingual_book_maker & EbookLib `0.21`**（源码位于 `work/video-runtime-build/bilingual-book-maker-src/`）：MIT / AGPL-3.0-or-later
- **faster-whisper `1.2.1`、CTranslate2 `4.9.0` & PyAV `19.0.2`**：MIT / BSD-3-Clause（随附 `av.libs` 中的 FFmpeg / `libx264` / `libx265` 动态库适用 **GPL-2.0+**，许可证全文与上游源码指引见 `docs/licenses/THIRD-PARTY-SOURCES.md`）
- **Helsinki-NLP `opus-mt-en-zh` & SentencePiece**：CC-BY-4.0 / Apache-2.0
- **llama-cpp-python / llama.cpp**（MIT）、**Whisper**（MIT）、**Qwen3**（Apache-2.0）、**Noto Sans SC & 思源宋体 Source Han Serif**（SIL OFL 1.1）

### 4. DoNote 自身权利、AGPL 隔离边界与合规免责声明
- **原创代码权利**：DoNote 桌面宿主（C# WinForms）、前端工作台、本地桥接与同步服务源码当前尚未单独授予开源许可证，在维护者补充仓库级 `LICENSE` 前默认保留所有权利；DoNote 为**个人非商业学习与学术研究项目**，免费分享，按“现状（AS-IS）”提供，不附带任何明示或默示担保。
- **AGPL-3.0 / GPL 组件边界**：DoNote 主程序通过**独立子进程**调用离线文档排版与翻译引擎。直接导入 `PyMuPDF` / `pdf2zh` / `BabelDOC` 的 Python 桥接脚本（`work/desktop/mineru-reflow.py`、`work/desktop/pdfmathtranslate.py`、`work/desktop/pdf_gguf_translation.py`）及修改版 `work/video-runtime-build/pdfmathtranslate-src/` 均遵循 **AGPL-3.0** 协议并公开完整对应源码；随包 FFmpeg / `libx264` / `libx265` 动态库遵循 **GPL-2.0+**，对应上游源码清单见 [docs/licenses/THIRD-PARTY-SOURCES.md](docs/licenses/THIRD-PARTY-SOURCES.md)。
- **用户内容与权利反馈**：DoNote 仅作为本地阅读、笔记与研究整理工具，不提供任何绕过付费墙或版权保护的功能；用户应自行遵守其所导入文献、电子书、音视频及离线网页的著作权规定。如认为项目中的任何内容侵犯了您的合法权利，请通过 [GitHub Issues](https://github.com/yamccle/DoNote/issues) 联系维护者，核实后会第一时间更正或移除。
