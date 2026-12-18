#!/usr/bin/env bash
set -euo pipefail
cd /opt/donote-sync
if [[ -e data/state.sqlite || -e data/.sqlite-required ]]; then
  echo "SQLite 已启用。禁止直接改写 JSON 快照，请先做离线导出并在独立目录迁移。" >&2
  exit 1
fi
cleanup() {
  echo ""
  echo "正在恢复启动 donote-sync 服务容器..."
  docker compose start donote-sync >/dev/null 2>&1 || docker compose up -d donote-sync
  docker ps --filter name=donote-sync --format "table {{.Names}}\t{{.Status}}"
}
trap cleanup EXIT
echo "正在短暂暂停 donote-sync 容器以独占安全写入 state.json..."
docker compose stop donote-sync
docker run --rm -it \
  -v /opt/donote-sync/data:/data \
  -v /opt/donote-sync/migrate-dne2.mjs:/app/migrate-dne2.mjs:ro \
  node:22-alpine node /app/migrate-dne2.mjs --data-dir /data "$@"
