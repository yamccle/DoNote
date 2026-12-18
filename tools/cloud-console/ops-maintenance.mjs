/**
 * [INPUT]: 接收来自 ops-api.mjs 的维护/备份/会话/校验请求、SSH 连接配置与写锁回调。
 * [OUTPUT]: 提供立即执行 SQLite 巡检备份（maintenance.py）、读取 systemd 巡检日志、下载最新校验过的 state.sqlite 原始备份、脱敏吊销活跃会话及安装包 SHA-256 校验接口。
 * [POS]: tools/cloud-console SQLite 生产维护与会话治理扩展模块，从 ops-api.mjs 解耦保持单文件 <= 650 行。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import path from 'node:path';
import { shellSingleQuote } from './config-utils.mjs';
import { readRemoteFileBuffer, runSshScript } from './ssh-runner.mjs';

export async function handleMaintenanceApi(req, res, url, readJsonBody, { conn, withRemoteWriteLock }) {
  // 1. 立即执行一次 maintenance.py 巡检与热备份校验
  if (url.pathname === '/api/maintenance/run' && req.method === 'POST') {
    return await withRemoteWriteLock('执行 SQLite 巡检与备份校验', async () => {
      const script = `
set -uo pipefail
cd ${shellSingleQuote(conn.remoteDir)}
if [ ! -f maintenance.py ]; then
  echo "远端未找到 maintenance.py，请先同步后端核心脚本。" >&2
  exit 1
fi
python3 maintenance.py 2>&1
`;
      const { stdout } = await runSshScript(conn, script, { timeoutMs: 120000 });
      return { ok: true, output: stdout.trim() };
    });
  }

  // 2. 读取宿主机 donote-maintenance.service 巡检/自动备份 systemd 日志
  if (url.pathname === '/api/maintenance/logs' && req.method === 'GET') {
    const lines = Math.max(20, Math.min(300, Number(url.searchParams.get('lines')) || 80));
    const script = `
set -uo pipefail
echo "=== Timer Status ==="
systemctl list-timers donote-maintenance.timer --no-pager 2>&1 || true
echo ""
echo "=== Recent Journal (last ${lines} lines) ==="
journalctl -u donote-maintenance.service -n ${lines} --no-pager 2>&1 || echo "未找到 donote-maintenance.service 日志"
`;
    const { stdout } = await runSshScript(conn, script, { timeoutMs: 15000 });
    return { ok: true, logs: stdout };
  }

  // 3. 下载最新（或指定文件名）经 inspect() 校验过的 SQLite 原始备份文件
  if (url.pathname === '/api/snapshot/sqlite' && req.method === 'GET') {
    const reqName = path.basename(String(url.searchParams.get('name') || ''));
    if (reqName && !/^donote-[0-9]{8}T[0-9]{6}Z\.sqlite$/.test(reqName)) {
      throw Object.assign(new Error('无效的 SQLite 备份文件名。'), { status: 400 });
    }
    const resolveScript = reqName
      ? `printf '%s' ${shellSingleQuote(conn.remoteDir + '/backups/sqlite/' + reqName)}`
      : `ls -1t ${shellSingleQuote(conn.remoteDir + '/backups/sqlite')}/donote-*.sqlite 2>/dev/null | head -n 1 || true`;
    const { stdout: targetPathRaw } = await runSshScript(conn, resolveScript, { timeoutMs: 10000 });
    const targetPath = targetPathRaw.trim();
    if (!targetPath) {
      throw Object.assign(new Error('服务器 backups/sqlite/ 暂无自动备份，请先点击「立即巡检并备份」。'), { status: 404 });
    }
    const buf = await readRemoteFileBuffer(conn, targetPath, { timeoutMs: 90000 });
    if (buf.length < 16 || buf.subarray(0, 15).toString('ascii') !== 'SQLite format 3') {
      throw Object.assign(new Error('读取的文件不是有效的 SQLite 3 数据库。'), { status: 500 });
    }
    const fileName = path.posix.basename(targetPath);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.sqlite3',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': buf.length
    });
    res.end(buf);
    return null;
  }

  // 4. 吊销活跃会话（单个设备按 12 位指纹前缀，或清空全部会话并重载容器使内存会话立即失效）
  if (url.pathname === '/api/sessions/revoke' && req.method === 'POST') {
    const { sessionId = '', all = false } = await readJsonBody(req);
    const cleanPrefix = String(sessionId || '').trim().toLowerCase();
    if (!all && !/^[0-9a-f]{12}$/.test(cleanPrefix)) {
      throw Object.assign(new Error('无效的会话指纹 ID。'), { status: 400 });
    }
    return await withRemoteWriteLock(all ? '强制下线全部会话' : `下线会话 ${cleanPrefix}`, async () => {
      const mutateJs = `
const fs = require('node:fs');
const file = '/data/sessions.json';
if (!fs.existsSync(file)) { console.log(JSON.stringify({ removed: 0, remaining: 0 })); process.exit(0); }
const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
const list = Array.isArray(parsed?.sessions) ? parsed.sessions : [];
const allFlag = process.env.REVOKE_ALL === '1';
const prefix = String(process.env.REVOKE_PREFIX || '');
const next = allFlag ? [] : list.filter((s) => !String(s?.tokenHash || '').toLowerCase().startsWith(prefix));
const removed = list.length - next.length;
const tmp = file + '.tmp.' + Date.now();
fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), sessions: next }), { mode: 0o600 });
fs.renameSync(tmp, file);
console.log(JSON.stringify({ removed, remaining: next.length }));
`;
      const b64 = Buffer.from(mutateJs, 'utf8').toString('base64');
      const script = `
set -euo pipefail
cd ${shellSingleQuote(conn.remoteDir)}
RES=$(echo ${shellSingleQuote(b64)} | base64 -d | docker exec -i -e REVOKE_ALL=${all ? '1' : '0'} -e REVOKE_PREFIX=${shellSingleQuote(cleanPrefix)} donote-sync node -)
docker compose restart donote-sync >/dev/null
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -sS --max-time 2 http://127.0.0.1:4318/health 2>/dev/null | grep -q '"ok":true'; then
    printf '%s\\n' "$RES"
    exit 0
  fi
  sleep 1
done
echo "重启后健康检查未通过" >&2
exit 1
`;
      const { stdout } = await runSshScript(conn, script, { timeoutMs: 45000 });
      let stats = { removed: 0, remaining: 0 };
      try { stats = JSON.parse(stdout.trim().split('\n').pop() || '{}'); } catch {}
      return { ok: true, ...stats };
    });
  }

  // 5. 计算远端安装包 SHA-256 指纹
  if (url.pathname === '/api/downloads/checksum' && req.method === 'GET') {
    const safeName = path.basename(String(url.searchParams.get('name') || ''));
    if (!safeName || safeName.startsWith('.') || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      throw Object.assign(new Error('无效的文件名。'), { status: 400 });
    }
    const target = `${conn.remoteDir}/downloads/${safeName}`;
    const script = `
set -euo pipefail
F=${shellSingleQuote(target)}
[ -f "$F" ] || { echo "文件不存在" >&2; exit 1; }
SHA=$(sha256sum "$F" | awk '{print $1}')
SZ=$(stat -c '%s' "$F")
printf '%s|%s\\n' "$SHA" "$SZ"
`;
    const { stdout } = await runSshScript(conn, script, { timeoutMs: 60000 });
    const [sha256, sz] = stdout.trim().split('|');
    return { ok: true, name: safeName, sha256: sha256 || '', size: Number(sz) || 0 };
  }

  return undefined;
}
