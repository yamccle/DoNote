# cloud-console/
> L2 | Parent: ../../GEMINI.md

## 定位与安全模型
本地零信任私有云可视化运维控制台。仅绑定 `127.0.0.1` 回环端口，通过进程级随机 `X-Console-Token` + 严格 CSP（`script-src 'self'`）保护本地界面，复用本机 OpenSSH 免密通道直管阿里云 ECS，公网零暴露管理端口。

## 成员列表
- `server.mjs`: HTTP 入口与桌面窗口启动器，提供静态 UI 托管、严格 CSP、路径穿越校验、SSE 实时日志流与优雅退出。
- `config-utils.mjs`: 纯函数校验与转换真源，集中承载 SSH 连接参数防注入校验、路径安全校验、带自动回滚的 `.env` 脚本生成、Compose HTTPS 转换、ICP 安全替换、脱敏 diff 与后端版本比对。
- `ssh-runner.mjs`: 底层免密 SSH 执行器，强制 `--` 参数终结符，提供安全 stdin 脚本执行、流式原子文件上传（实时字节进度与速率）、原子目录同步与白名单日志流。
- `ops-probe.mjs`: 只读探针与体检模块，负责 `fetchOverview`（含 Swap、DNE1 大附件告警、审计事件、远端文件哈希比对）与 `runDeployPreflight`（DNS/Caddy 镜像/80·443 端口/CORS 检查）。
- `ops-api.mjs`: 控制台写操作与路由分发核心层，内置进程级串行写锁 `withRemoteWriteLock`，复用 `deploy/sync-server/gen-web-auth.mjs` 单一真源，提供容器控制、零知识账号、流式原子上传、提取码双源治理、SQLite 实时索引导出、备份 diff 与回滚、后端同步升级及备案切 HTTPS 事务。
- `启动 DoNote 私有云控制台.cmd`: Windows 一键双击启动脚本。
- `ui/index.html`: 控制台单页外壳与三大模态框（连接配置、二次确认、脱敏差异对比）。
- `ui/theme-init.js`: 首屏主题防闪烁外置初始化脚本（消除 inline script 以满足严格 CSP）。
- `ui/styles.css`: 亮暗双主题与响应式抽屉布局样式表（`<= 860px` 自动折叠侧边栏）。
- `ui/state.js`: 全局状态与格式化工具（含本地时区 `fmtLocalTime`、字节/速率/时长格式化）。
- `ui/api.js`: 带令牌的 `api()` 封装、`showToast()` 与防双击 `withButtonBusy()`。
- `ui/modal.js`: 零 Promise 泄漏的 `askConfirm()`、脱敏对比弹窗与 SSH 连接弹窗控制。
- `ui/app.js`: 前端主控路由、30 秒静默自动刷新（避开表单编辑态）与后台上传悬浮条协调。
- `ui/views/overview.js`: 总览仪表盘（硬盘/内存/Swap/DNE2/容器控制/后端版本一致性）。
- `ui/views/security.js`: 网页端零知识账号、CORS 白名单、Token 轮换、配额与限流解封。
- `ui/views/downloads.js`: 双源提取码治理（`.passcode` + `.env` 同步作废）与流式原子安装包上传。
- `ui/views/storage.js`: DNE2 体检（大附件 DNE1 告警）、设备本地时间、备份勾选清理与 `.env` 脱敏对比/回滚。
- `ui/views/deploy.js`: 前端原子发布、后端 `sync-server` 差异同步升级、上线前置体检与备案切 HTTPS 事务向导。
- `ui/views/logs.js`: 实时容器日志（监听 `event: closed` 阻止重连风暴）、同步审计记录 Tab 与索引快照下载。
- `tests/cloud-console.test.mjs`: 基于 `node:test` 的零网络依赖单元测试套件。

[PROTOCOL]: Update this header on change, then check GEMINI.md
