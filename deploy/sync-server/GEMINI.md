# sync-server/
> L2 | Parent: ../../AGENTS.md

## 定位与运行模式
DoNote 私有云零知识多端增量同步服务端容器工程（`/opt/donote-sync`）。以 Node 22.24 内置 SQLite（`data/state.sqlite`）作为权威索引存储，配合只读根文件系统、CAS 附件存储（`data/sync-v1/blobs/ab/cd/`）与 systemd 定时巡检备份。

## 成员列表
- `DEPLOY.md`: 私有云部署、离线 SQLite 迁移与备案切 Caddy HTTPS 指南。
- `Dockerfile` / `.dockerignore` / `docker-compose.yml`: 容器镜像、只读根文件系统加固与 Caddy 反向代理编排。
- `server.mjs`: HTTP/SSE 服务端主入口，含零知识账号登录、90 天桌面会话、`sessions.json` 持久化与优雅退出。
- `state-store.mjs`: SQLite 权威状态存储（单容器按条目事务、`conflicts` 冲突密文留存与 JSON 兼容快照导出）。
- `sync-v1.mjs`: `/api/sync/v1` 多端增量同步协议实现（含 `annotation-base-seq-v1`、`meta-base-seq-v1` 首拉防盲覆、`blob-gc-scoped-v2`、`profile/usage/achievements` 合并与设备管理）。
- `sync-blobs.mjs`: 4 MB 分片断点续传、HTTP Range 读取、`25 GiB` 账号配额与 `>= 5 GiB` 物理磁盘保护，以及全所有者跨空间范围核验、活跃上传保护与解除引用宽限期的 fail-closed 孤儿垃圾回收。
- `gen-web-auth.mjs`: scrypt 零知识登录口令哈希派生（与 `tools/cloud-console` 共用单一真源）。
- `migrate-dne2.mjs` / `run-migrate-dne2.sh`: 存量附件向 DNE2 分块加密的离线迁移脚本。
- `maintenance.py` / `donote-maintenance.service` / `donote-maintenance.timer`: 宿主机每 10 分钟健康探针与每 6 小时 SQLite 在线备份巡检（保留最近 28 份）。
- `test-maintenance.mjs`: Linux/容器环境下的 SQLite 迁移、配额、并发上传与冲突写入回归套件。
- `Caddyfile`: 域名备案完成后全自动 HTTPS 与静态站点托管配置。

[PROTOCOL]: Update this header on change, then check AGENTS.md
