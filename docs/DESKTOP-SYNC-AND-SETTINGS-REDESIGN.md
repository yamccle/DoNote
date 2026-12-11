# DoNote 桌面端私有云同步架构与设置中心 UI 重构方案

> 对应桌面基线：`r171` → `r172`  
> 目标服务器：阿里云 ECS `donote-sync`（`47.102.62.49`，Ubuntu 24.04，2核2G，3M 固定带宽，40GB ESSD，不限流量）  
> 核心原则：**资料库全量同步（含 PDF / 视频 / 音频 / PPT / 图片 / Markdown），不因人工设限阻断学习；全程支持 DNE1（AES-256-GCM）端到端加密与 Windows DPAPI 凭据保护；参考 Obsidian Sync × Linear × Apple iCloud 重构「设置 → 多端协同」。**

---

## 一、服务器数据分层：存哪些、上传哪些、绝不传哪些

| 层级 | 数据内容 | 默认策略 | 存储与加密形态 |
|---|---|---|---|
| **1 · 核心增量元数据（始终同步）** | `profile.records[]`（笔记、计划、日志、设计问题、文献卡片）、`folders` 目录树、`topics` 标签、`categories` 栏目、`profile.reading` 阅读页码与滚动位置、**PDF/PPT 批注与手写**、**Markdown 6 色高亮**、知识脉络/脑图、视频双语字幕 JSON、删除墓碑 | **始终开启** | 开启 E2EE 后全量 `DNE1`（PBKDF2-SHA256 + HKDF + AES-256-GCM）密文存储，按单调递增 `cursor` 增量拉推 |
| **2 · 全量资料库附件（SHA-256 去重）** | **PDF 文献、视频/音频文献、PPT/Office 文档、Markdown 附件、图片** | **全部默认开启**（单文件上限默认 **2048 MB**，匹配服务端 2 GiB 上限；支持按需在设置页精细开关） | 内容寻址 `blobs/{sha256}.blob` 严格去重，E2EE 模式下上传前本机加密；支持随时在线扩容阿里云云盘 |
| **3 · 便携 AI 密钥库（可选）** | `Data/ai-hub-portable.json`（本身已被主口令 `PBKDF2-SHA1 + AES-256-CBC + HMAC-SHA256` 加密） | **默认关闭，按需勾选** | 仅同步密文信封，跨机输一次主口令解锁 |
| **4 · 绝对不上传（纯本机）** | `H:\DoNote\models`（本地 Whisper/OCR/LLM 权重）、`H:\DoNote\video-runtime`（Python 环境）、WebView2 缓存、本地全文搜索倒排索引、`CloudTransfer/` 临时目录、未加密本机 DPAPI 凭据 | **绝不上传** | 永远留在本地，保护带宽、隐私与服务器磁盘 |

---

## 二、40GB 阿里云 ESSD 容量规划与容灾

- **系统与容器基础**：Ubuntu + Docker + Caddy ≈ `6 GB`
- **同步状态库 + 每日滚动本地快照（近 7 天）**：≈ `1 GB`
- **内容寻址去重附件库（`blobs/`）**：默认配额上限 **`32 GiB`**（可通过环境变量 `DONOTE_SYNC_ACCOUNT_QUOTA_BYTES` 随时按新扩容云盘调大），客户端内置 **Apple iCloud 风格云端空间水位条**，实时分色显示 `PDF 与文档` / `视频与音频` / `图片与其他` / `剩余可用`。
- **双保险容灾**：阿里云负责多端实时同步，本地继续保留一键备份到 `H:\DoNote-Backups` 移动硬盘冷备。

---

## 三、软件内部安全与协议升级（消除所有底层隐患）

1. **C# 桌面宿主安全同步代理（`work/desktop/PrivateSyncHost.cs`）**：
   - 解决打包版 WebView2 CSP 拦截公网 IP `http://47.102.62.49` 的问题：所有私有云 HTTP 请求由 C# 宿主直接发出，**备案前直连 IP、备案后切换 HTTPS 均零拦截、零 CORS 问题**，无需放宽 WebView2 CSP！
   - 凭据安全升级：服务器地址、访问令牌（Token）、E2EE 加密口令统一使用 **Windows DPAPI（`ProtectedData`）** 加密保存至 `Data/PrivateSync.bin`，彻底告别 `localStorage` 明文存储。
2. **服务端协议对称升级（`work/ai-bridge/sync-v1.mjs`）**：
   - 补齐 `mdAnnotations`（Markdown 6 色高亮 + CRDT 合并）与 `reading`（阅读进度）持久化与增量下发；
   - `/api/sync/v1/status` 返回实时 **分类型云端存储统计**（`storage.usedBytes`、`quotaBytes`、`categories: { pdf, media, image, other }`）与 `devices[]`；
   - 默认单账号配额提升至 `32 GiB`（不因保守配额限制资料库视频与大 PDF 上传）。
3. **客户端同步引擎升级（`sync-foundation.js`）**：
   - 支持 C# `PrivateSyncHost` 宿主通道（桌面端自动走 DPAPI + 宿主 HTTP）与浏览器回退通道（方便 Playwright 测试）；
   - 新增 **选择性同步策略（`syncPolicy`）**：默认全部资料库类型开启 + `maxFileMb = 2048`；
   - 新增 **近 20 条可追溯同步活动日志**与 **SSE 实时推送订阅**（`/api/sync/v1/events`）。

---

## 四、设置中心 UI 重构（Obsidian Sync × Linear × Apple iCloud）

1. **「备份与恢复中心（`#backup`）」回归纯粹容灾备份**：移除临时塞入的私有云卡片，避免双入口割裂。
2. **「偏好设置 → 多端协同（`#desktopSettingsPage-sync`）」全面重构为主殿堂**：
   - **同步健康 Hero 卡片（Obsidian Sync × Linear）**：大状态呼吸灯 + 一句话摘要 + 主按钮「立即同步」+ 次按钮「活动日志」；
   - **云端空间水位条（Apple iCloud）**：彩色分段条直观展示 `PDF 与文档` / `视频与音频` / `图片与其他` / `剩余可用` 及精确字节数；
   - **连接与端到端加密卡片（折叠式防干扰）**：已配置时收起为清爽摘要（地址 + `AES-256-GCM 已保护` + `DPAPI 加密` 锁徽章 + `编辑连接`）；展开后支持地址/设备名/Token/E2EE 口令编辑与一键「保存并测试连接」；
   - **同步内容精细开关（全量默认开启）**：笔记与目录（必选）、阅读进度、PDF 批注与 MD 6 色高亮、PDF 与文档、视频与音频文献、图片与附件、单文件上限（默认 2048 MB）、编辑后 5 秒自动同步；
   - **已连接设备列表 + 最近同步活动流**：展示所有连接过服务器的设备状态与近 20 条详细同步轨迹；
   - **原「云盘文件夹对齐」折叠为底部「备选同步方式」**：完整保留零回归。
3. **全局设置中心侧栏统一视觉升维（`desktop-settings.html` / `desktop-settings.css`）**：
   - 左侧 6 个分类 Tab 统一配齐 16px 精致线性 SVG 图标，「多端协同」Tab 旁增加实时同步状态微点；
   - 严格通过 `test-static-gate.mjs`（全部文件 ≤ 800 行、字号 ≥ 12px），100% 兼容 **经典学术模式 / 新一代空间工作台 / 白天 / 夜间**。
