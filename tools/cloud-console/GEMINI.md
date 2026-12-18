# cloud-console/
> L2 | Parent: ../../GEMINI.md

## 定位与安全模型
本地零信任私有云可视化运维控制台。仅绑定 `127.0.0.1` 回环端口，通过进程级随机 `X-Console-Token` + 严格 CSP（`script-src 'self'`）保护本地界面，复用本机 OpenSSH 免密通道直管阿里云 ECS，公网零暴露管理端口。

## 成员列表
- `server.mjs`: HTTP 入口与桌面窗口启动器，提供静态 UI 托管、严格 CSP、路径穿越校验、SSE 实时日志流与优雅退出。
- `config-utils.mjs`: 纯函数校验与转换真源，集中承载 SSH 参数防注入、路径穿越防护、5G/8G 磁盘水位与真实可写余量计算、会话脱敏、`keepLatest` 安全备份筛选、带自动回滚的 `.env` 脚本、Compose HTTPS 转换、ICP 安全替换、脱敏 diff 与后端版本比对。
- `ssh-runner.mjs`: 底层免密 SSH 执行器，强制 `--` 参数终结符，提供安全 stdin 脚本、流式原子文件上传（实时字节进度与速率）、gzip 压缩原子目录同步（自动排除 `AGENTS.md`）与白名单日志流。
- `ops-probe.mjs`: 只读探针与体检模块，负责 `fetchOverview`（含 SQLite `quick_check`/冲突表、systemd 定时备份清单、脱敏活跃会话、博客/个人空间/私有下载站三端版本对照、5G/8G 磁盘水位与真实可写余量）与 `runDeployPreflight`（4 域名含 `dl.donote.top` DNS 建议/SQLite 完整性/Caddy 镜像/端口/CORS/5G·8G 磁盘检查）。
- `ops-maintenance.mjs`: SQLite 生产维护与会话治理扩展模块，提供立即执行 `maintenance.py` 巡检备份、读取宿主机 systemd 巡检日志、下载最新校验过的 `state.sqlite` 原始备份、脱敏吊销单个/全部活跃会话与安装包 SHA-256 校验。
- `ops-api.mjs`: 控制台写操作与路由分发核心层，内置进程级串行写锁 `withRemoteWriteLock`，委托维护接口至 `ops-maintenance.mjs`，提供容器控制、零知识账号、本机 `outputs/` 零中转直传与拖拽流式原子上传、提取码双源治理、SQLite 实时索引导出、备份 diff 与回滚、三站点零重启热发布、后端同步升级及备案切 HTTPS 事务。
- `启动 DoNote 私有云控制台.cmd`: Windows 一键双击启动脚本。
- `ui/index.html`: 控制台单页外壳与三大模态框（连接配置、二次确认、脱敏差异对比）。
- `ui/theme-init.js`: 首屏主题防闪烁外置初始化脚本（消除 inline script 以满足严格 CSP）。
- `ui/styles.css`: 亮暗双主题与响应式抽屉布局样式表（`<= 860px` 自动折叠侧边栏）。
- `ui/state.js`: 全局状态与格式化工具（含本地时区 `fmtLocalTime`、字节/速率/时长格式化）。
- `ui/api.js`: 带令牌的 `api()` 封装、`showToast()` 与防双击 `withButtonBusy()`。
- `ui/modal.js`: 零 Promise 泄漏的 `askConfirm()`、脱敏对比弹窗与 SSH 连接弹窗控制。
- `ui/app.js`: 前端主控路由、30 秒静默自动刷新（避开表单编辑态）与后台上传悬浮条协调。
- `ui/views/overview.js`: 总览仪表盘（SQLite 引擎与自动巡检守护卡、5G/8G 硬盘水位与真实可写余量、内存/Swap/DNE2/容器控制与立即巡检备份）。
- `ui/views/security.js`: 网页端零知识账号、CORS 白名单（含一键追加 4174 本地联调源）、Token 轮换、配额与 5G 保护展示、防爆破限流解封及活跃登录会话强制下线治理。
- `ui/views/downloads.js`: 私有下载站 `dl.donote.top` 状态与一键热发布、含提取码直达链接/话术复制、双源提取码治理、本机 `outputs/` 最新构建零中转直传、拖拽流式上传与远端 SHA-256 一键校验。
- `ui/views/storage.js`: DNE2 体检、SQLite 自动定时快照列表与 `.sqlite` 下载、历史配置备份「留最新 3 份」安全清理与 `.env` 脱敏对比/回滚。
- `ui/views/deploy.js`: 博客/个人空间/私有下载站三端版本对照与保留 inode 零重启热发布、后端 `sync-server` 差异同步升级、上线前置体检（含 `dl.donote.top` DNS）与备案切 HTTPS 事务向导。
- `ui/views/logs.js`: 实时容器日志（含自动滚底开关、清空与 `.log` 导出）、宿主机 systemd 巡检与备份日志 Tab、同步审计记录 Tab 与 `state.sqlite` / `state.json` 双快照下载。
- `tests/cloud-console.test.mjs`: 基于 `node:test` 的零网络依赖单元测试套件。

[PROTOCOL]: Update this header on change, then check GEMINI.md
