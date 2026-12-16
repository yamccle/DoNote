# DoNote AI 桥接与多端同步网关

> L2 | Parent: /AGENTS.md

Member list
- `account-v1.mjs`: 账号注册与登录。签发设备令牌，不保存明文口令。
- `server.mjs`: HTTP 接入主服务，提供工作台快照管理、助手令牌鉴权（撤销即彻底清除不留冗余记录）、2048 MiB 单附件流式读写、异步任务队列与 CORS 安全边界。
- `mcp.mjs`: Model Context Protocol (MCP) 协议层，向已授权外部 AI 助手暴露研究上下文、多模态证据检索/页面精读/批注读取（需 `records:read` + `files:read` 双权限）、文献元数据检索、记录读写与字幕翻译工具。
- `ag-ui.mjs`: AG-UI 1.0 (Agent-User Interaction Protocol) 实时事件流与本地科研 Agent 运行时（`/v1/ag-ui/info`、`/v1/ag-ui/runs`、`/v1/ag-ui/runs/:id/resume`），支持多步工具调用轨迹、RFC 6902 `STATE_DELTA` 状态补丁、Human-in-the-Loop 中断审批及外部 AG-UI 服务流式代理。
- `sync-v1.mjs`: 多端在线同步协议层 (`/api/sync/v1/*`)，负责增量记录、PDF/PPT/MD 批注合并、阅读进度、设备下线撤销 (`/devices/revoke`) 与 SSE 实时变更广播 (`/events`)。
- `sync-blobs.mjs`: 同步二进制附件存储与生命周期层，提供两级分桶 CAS (`blobs/ab/cd/`)、4 MiB 分片断点续传 (`/uploads`)、孤儿块安全 GC (`/blobs/gc`) 与启动临时文件清扫。
- `openapi.json`: REST 接口规范定义。
- `adapter.py`: Python 侧本地与远程调用适配器示例。
- `AI接入指南.md`: 面向用户与外部助手的接入与权限说明文档。
- `Dockerfile` / `.dockerignore`: 容器化自建同步与桥接节点镜像定义。
- `Start-Local.cmd`: Windows 本机独立启动入口脚本。
- `stage-desktop.ps1`: 桌面发布构建脚本，校验 Node.js 运行依赖并将网关、同步和账号模块打包入 `ai-bridge/`。

[PROTOCOL]: Update this header on change, then check AGENTS.md
