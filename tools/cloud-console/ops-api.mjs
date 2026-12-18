/**
 * [INPUT]: 接收来自 server.mjs 的已鉴权本地控制台 API 请求，依赖 config-utils.mjs、ops-probe.mjs、ssh-runner.mjs 与 deploy/sync-server/gen-web-auth.mjs。
 * [OUTPUT]: 实现并发串行写锁、容器控制、零知识账号哈希更新、CORS/Token/配额治理、流式原子安装包上传、提取码双源治理、SQLite 实时索引导出、备份 diff 与回滚、后端同步升级与备案 HTTPS 事务化切换 API。
 * [POS]: tools/cloud-console 运维写操作与路由分发核心层。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWebAuthVerifier } from '../../deploy/sync-server/gen-web-auth.mjs';
import {
  ALLOWED_SERVICES,
  SYNC_SERVER_MANAGED_FILES,
  buildEnvUpdateScript,
  diffMaskedEnv,
  isSafeSubpath,
  sanitizeContainerName,
  shellSingleQuote,
  transformComposeForHttps,
  updateSiteConfigIcp,
  validateConnectionConfig
} from './config-utils.mjs';
import { fetchOverview, runDeployPreflight } from './ops-probe.mjs';
import { handleMaintenanceApi } from './ops-maintenance.mjs';
import {
  DEFAULT_CONNECTION,
  loadConnectionConfig,
  readRemoteFileBuffer,
  runSshScript,
  saveConnectionConfig,
  streamUploadFileOverSsh,
  syncLocalDirOverSsh
} from './ssh-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const MIN_FREE_DISK_RESERVE = 1024 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;

const uploadJobs = new Map();
const activeTmpFiles = new Set();

for (const sig of ['SIGINT', 'SIGTERM', 'exit']) {
  process.on(sig, () => {
    for (const f of activeTmpFiles) {
      try { fs.unlinkSync(f); } catch {}
    }
    activeTmpFiles.clear();
  });
}

let activeWriteLabel = '';
let writeChain = Promise.resolve();

function withRemoteWriteLock(label, fn) {
  if (activeWriteLabel) {
    return Promise.reject(Object.assign(
      new Error(`当前正在执行「${activeWriteLabel}」，请等待该操作完成后再试。`),
      { status: 409 }
    ));
  }
  activeWriteLabel = label;
  const task = writeChain.then(async () => {
    try { return await fn(); }
    finally { activeWriteLabel = ''; }
  });
  writeChain = task.catch(() => {});
  return task;
}

function pruneExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of uploadJobs) {
    if (job.status !== 'uploading' && now - (job.updatedAt || job.createdAt) > JOB_TTL_MS) {
      uploadJobs.delete(id);
    }
  }
}

async function updateRemoteEnvVars(conn, updates, { recreate = true, removeKeys = [] } = {}) {
  const script = buildEnvUpdateScript(conn.remoteDir, updates, { recreate, removeKeys });
  const { stdout } = await runSshScript(conn, script, { timeoutMs: 60000 });
  return { ok: true, output: stdout.trim() };
}

export async function handleApiRequest(req, res, url, readJsonBody, hooks = {}) {
  const conn = loadConnectionConfig();

  if (url.pathname === '/api/settings/connection' && req.method === 'GET') {
    return { ok: true, connection: conn };
  }
  if (url.pathname === '/api/settings/connection' && req.method === 'PUT') {
    const body = await readJsonBody(req);
    return { ok: true, connection: saveConnectionConfig(body) };
  }
  if (url.pathname === '/api/settings/test' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const probeConn = validateConnectionConfig({ ...conn, ...(body || {}) }, DEFAULT_CONNECTION, { checkIdentityExists: true });
    const t0 = Date.now();
    const { stdout } = await runSshScript(probeConn, 'hostname && uname -r', { timeoutMs: 12000 });
    return { ok: true, latencyMs: Date.now() - t0, info: stdout.trim().replace(/\n/g, ' · ') };
  }

  if (url.pathname === '/api/overview' && req.method === 'GET') {
    pruneExpiredJobs();
    const activeJobs = Array.from(uploadJobs.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
    return await fetchOverview(conn, { repoRoot: REPO_ROOT, activeJobs });
  }

  if (url.pathname === '/api/system/shutdown' && req.method === 'POST') {
    if (typeof hooks.requestShutdown === 'function') hooks.requestShutdown();
    return { ok: true, message: '控制台后端服务正在安全关闭…' };
  }

  if (url.pathname === '/api/container/action' && req.method === 'POST') {
    const { action, service = 'donote-sync' } = await readJsonBody(req);
    const svc = ALLOWED_SERVICES.includes(service) ? service : 'donote-sync';
    const cmdMap = {
      restart: `docker compose restart ${svc}`,
      recreate: `docker compose up -d --force-recreate ${svc}`,
      start: `docker compose start ${svc}`,
      stop: `docker compose stop ${svc}`
    };
    if (!cmdMap[action]) throw Object.assign(new Error('不支持的容器操作类型。'), { status: 400 });
    return await withRemoteWriteLock(`容器操作 (${action} ${svc})`, async () => {
      const { stdout } = await runSshScript(
        conn,
        `set -euo pipefail\ncd ${shellSingleQuote(conn.remoteDir)}\n${cmdMap[action]}\ndocker ps --filter name=donote- --format "{{.Names}} {{.Status}}"`,
        { timeoutMs: 45000 }
      );
      return { ok: true, output: stdout.trim() };
    });
  }

  if (url.pathname === '/api/config/web-auth' && req.method === 'POST') {
    const { username, passphrase } = await readJsonBody(req);
    const user = String(username || '').trim().toLowerCase();
    const pass = String(passphrase || '').trim();
    if (!user || !pass) throw Object.assign(new Error('用户名与口令均不能为空。'), { status: 400 });
    const verifier = createWebAuthVerifier(user, pass);
    return await withRemoteWriteLock('更新网页端登录账号', async () => {
      await updateRemoteEnvVars(conn, { DONOTE_WEB_USER: user, DONOTE_WEB_AUTH_VERIFIER: verifier }, { recreate: true });
      return { ok: true, webUser: user };
    });
  }

  if (url.pathname === '/api/config/cors' && req.method === 'POST') {
    const { origins } = await readJsonBody(req);
    const clean = String(origins || '').split(',').map((s) => s.trim()).filter((s) => /^https?:\/\/[^,\s]+$/i.test(s)).join(',');
    if (!clean) throw Object.assign(new Error('请至少填写一个合法的 http:// 或 https:// 来源域名。'), { status: 400 });
    return await withRemoteWriteLock('更新 CORS 白名单', async () => {
      await updateRemoteEnvVars(conn, { DONOTE_SYNC_CORS_ORIGINS: clean }, { recreate: true });
      return { ok: true, corsOrigins: clean };
    });
  }

  if (url.pathname === '/api/config/quota' && req.method === 'POST') {
    const { quotaGiB } = await readJsonBody(req);
    const gib = Math.max(5, Math.min(2048, Number(quotaGiB) || 32));
    const bytes = Math.round(gib * 1024 * 1024 * 1024);
    return await withRemoteWriteLock('更新云端存储配额', async () => {
      await updateRemoteEnvVars(conn, { DONOTE_SYNC_ACCOUNT_QUOTA_BYTES: String(bytes) }, { recreate: true });
      return { ok: true, quotaBytes: bytes, quotaGiB: gib };
    });
  }

  if (url.pathname === '/api/config/rotate-token' && req.method === 'POST') {
    const newToken = crypto.randomBytes(32).toString('hex');
    return await withRemoteWriteLock('轮换 Bearer Token', async () => {
      await updateRemoteEnvVars(conn, { DONOTE_SYNC_TOKEN: newToken }, { recreate: true });
      return { ok: true, newToken };
    });
  }

  if (url.pathname === '/api/security/reset-ratelimit' && req.method === 'POST') {
    return await withRemoteWriteLock('重置限流拦截表', async () => {
      await runSshScript(conn, `set -euo pipefail\ncd ${shellSingleQuote(conn.remoteDir)}\ndocker compose restart donote-sync`, { timeoutMs: 30000 });
      return { ok: true, message: '已重启同步服务并清空全部内存限流与临时封禁表。' };
    });
  }

  if (url.pathname === '/api/downloads/passcode' && req.method === 'POST') {
    const { passcode } = await readJsonBody(req);
    const clean = String(passcode || '').trim().replace(/[\r\n]/g, '');
    if (clean.length > 64) throw Object.assign(new Error('提取码不能超过 64 位。'), { status: 400 });
    return await withRemoteWriteLock(clean ? '设置临时提取码' : '作废临时提取码', async () => {
      if (clean) {
        const script = `set -euo pipefail\nmkdir -p ${shellSingleQuote(conn.remoteDir + '/downloads')}\nprintf '%s\\n' ${shellSingleQuote(clean)} > ${shellSingleQuote(conn.remoteDir + '/downloads/.passcode')}\nchmod 644 ${shellSingleQuote(conn.remoteDir + '/downloads/.passcode')}`;
        await runSshScript(conn, script, { timeoutMs: 15000 });
        return { ok: true, passcode: clean, active: true };
      }
      const { stdout: hasEnvPass } = await runSshScript(
        conn,
        `grep -E '^DONOTE_DOWNLOAD_PASSCODE=.+' ${shellSingleQuote(conn.remoteDir + '/.env')} >/dev/null 2>&1 && echo 1 || echo 0`,
        { timeoutMs: 10000 }
      );
      await runSshScript(conn, `rm -f ${shellSingleQuote(conn.remoteDir + '/downloads/.passcode')}`, { timeoutMs: 10000 });
      if (hasEnvPass.trim() === '1') {
        await updateRemoteEnvVars(conn, {}, { recreate: true, removeKeys: ['DONOTE_DOWNLOAD_PASSCODE'] });
      }
      return { ok: true, passcode: '', active: false, clearedEnvFallback: hasEnvPass.trim() === '1' };
    });
  }

  if (url.pathname === '/api/downloads/local-candidates' && req.method === 'GET') {
    const outDir = path.join(REPO_ROOT, 'outputs');
    const candidates = [];
    if (fs.existsSync(outDir)) {
      const scan = (dir, depth = 0) => {
        if (depth > 2) return;
        let ents = [];
        try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) scan(full, depth + 1);
          else if (/\.(exe|zip)$/i.test(e.name) && /^DoNote-/i.test(e.name)) {
            try {
              const st = fs.statSync(full);
              if (!st.isFile() || st.size > MAX_UPLOAD_BYTES) continue;
              const relPath = path.relative(outDir, full).replace(/\\/g, '/');
              const revMatch = e.name.match(/-(r\d+)\.(exe|zip)$/i);
              candidates.push({
                relPath,
                name: e.name,
                size: st.size,
                mtime: st.mtime.toISOString(),
                revision: revMatch ? revMatch[1] : ''
              });
            } catch {}
          }
        }
      };
      scan(outDir, 0);
    }
    candidates.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
    return { ok: true, candidates: candidates.slice(0, 12) };
  }

  if (url.pathname === '/api/downloads/upload-local' && req.method === 'POST') {
    const { relPath } = await readJsonBody(req);
    const outDir = path.join(REPO_ROOT, 'outputs');
    const cleanRel = String(relPath || '').trim().replace(/\\/g, '/');
    const absPath = path.resolve(outDir, cleanRel);
    if (!cleanRel || !isSafeSubpath(outDir, absPath) || !fs.existsSync(absPath)) {
      throw Object.assign(new Error('未找到指定的本机构建安装包。'), { status: 404 });
    }
    const st = fs.statSync(absPath);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_UPLOAD_BYTES) {
      throw Object.assign(new Error('本机文件体积不合法或超出 2 GiB 上限。'), { status: 400 });
    }
    const safeName = path.basename(absPath).replace(/[^a-zA-Z0-9._-]/g, '_');
    const { stdout: freeOut } = await runSshScript(
      conn,
      `df -B1 ${shellSingleQuote(conn.remoteDir)} | tail -n 1 | awk '{print $4}'`,
      { timeoutMs: 10000 }
    );
    const remoteAvail = Number(freeOut.trim()) || 0;
    if (remoteAvail > 0 && remoteAvail < st.size + MIN_FREE_DISK_RESERVE) {
      throw Object.assign(
        new Error(`服务器剩余空间不足（剩余 ${(remoteAvail / 1073741824).toFixed(2)} GB，需至少预留文件体积 + 1 GB 安全余量）。`),
        { status: 507 }
      );
    }

    pruneExpiredJobs();
    const jobId = crypto.randomUUID().slice(0, 12);
    const job = {
      id: jobId,
      fileName: safeName,
      totalBytes: st.size,
      sentBytes: 0,
      percent: 0,
      speedBps: 0,
      etaSec: 0,
      status: 'uploading',
      message: `正在从本机磁盘直传 ${safeName}（0%）…`,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    uploadJobs.set(jobId, job);

    (async () => {
      try {
        await streamUploadFileOverSsh(conn, absPath, `${conn.remoteDir}/downloads/${safeName}`, {
          onProgress: ({ sentBytes, totalBytes, percent, speedBps, etaSec }) => {
            job.sentBytes = sentBytes;
            job.totalBytes = totalBytes;
            job.percent = percent;
            job.speedBps = speedBps;
            job.etaSec = etaSec;
            job.updatedAt = Date.now();
            const spd = speedBps >= 1048576 ? `${(speedBps / 1048576).toFixed(2)} MB/s` : `${(speedBps / 1024).toFixed(0)} KB/s`;
            job.message = percent >= 100
              ? `正在校验并原子落盘 ${safeName}…`
              : `正在直传 ${safeName}：${percent}% · ${spd}${etaSec > 0 ? ` · 约剩 ${etaSec}s` : ''}`;
          }
        });
        job.status = 'done';
        job.percent = 100;
        job.updatedAt = Date.now();
        job.message = `已原子直传并校验完成：${safeName}`;
      } catch (err) {
        job.status = 'error';
        job.updatedAt = Date.now();
        job.message = err?.message || '直传失败';
      }
    })();
    return { ok: true, jobId, fileName: safeName };
  }

  if (url.pathname === '/api/downloads/upload' && req.method === 'POST') {
    let rawName = 'package.bin';
    try { rawName = decodeURIComponent(req.headers['x-file-name'] || 'package.bin'); } catch {}
    const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!safeName || safeName.startsWith('.')) throw Object.assign(new Error('文件名不合法。'), { status: 400 });

    const declaredBytes = Number(req.headers['content-length'] || 0);
    if (declaredBytes > MAX_UPLOAD_BYTES) throw Object.assign(new Error('单文件体积不能超过 2 GiB。'), { status: 413 });

    const { stdout: freeOut } = await runSshScript(
      conn,
      `df -B1 ${shellSingleQuote(conn.remoteDir)} | tail -n 1 | awk '{print $4}'`,
      { timeoutMs: 10000 }
    );
    const remoteAvail = Number(freeOut.trim()) || 0;
    if (declaredBytes > 0 && remoteAvail > 0 && remoteAvail < declaredBytes + MIN_FREE_DISK_RESERVE) {
      throw Object.assign(
        new Error(`服务器剩余空间不足（剩余 ${(remoteAvail / 1073741824).toFixed(2)} GB，需要至少预留文件体积 + 1 GB 安全余量）。`),
        { status: 507 }
      );
    }

    const tmpFile = path.join(os.tmpdir(), `donote-console-up-${Date.now()}-${safeName}`);
    activeTmpFiles.add(tmpFile);
    let receivedBytes = 0;
    const ws = fs.createWriteStream(tmpFile);
    try {
      await new Promise((resolve, reject) => {
        req.on('data', (chunk) => {
          receivedBytes += chunk.length;
          if (receivedBytes > MAX_UPLOAD_BYTES) {
            req.destroy();
            ws.destroy();
            reject(Object.assign(new Error('文件体积超出 2 GiB 限制'), { status: 413 }));
          }
        });
        req.pipe(ws);
        ws.on('finish', resolve);
        ws.on('error', reject);
        req.on('error', reject);
        req.on('aborted', () => reject(new Error('客户端中断了上传')));
      });
    } catch (err) {
      activeTmpFiles.delete(tmpFile);
      await fsp.unlink(tmpFile).catch(() => {});
      throw err;
    }

    pruneExpiredJobs();
    const actualSize = fs.statSync(tmpFile).size;
    const jobId = crypto.randomUUID().slice(0, 12);
    const job = {
      id: jobId,
      fileName: safeName,
      totalBytes: actualSize,
      sentBytes: 0,
      percent: 0,
      speedBps: 0,
      etaSec: 0,
      status: 'uploading',
      message: `正在流式上传 ${safeName}（0%）…`,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    uploadJobs.set(jobId, job);

    (async () => {
      try {
        await streamUploadFileOverSsh(conn, tmpFile, `${conn.remoteDir}/downloads/${safeName}`, {
          onProgress: ({ sentBytes, totalBytes, percent, speedBps, etaSec }) => {
            job.sentBytes = sentBytes;
            job.totalBytes = totalBytes;
            job.percent = percent;
            job.speedBps = speedBps;
            job.etaSec = etaSec;
            job.updatedAt = Date.now();
            const spd = speedBps >= 1048576 ? `${(speedBps / 1048576).toFixed(2)} MB/s` : `${(speedBps / 1024).toFixed(0)} KB/s`;
            job.message = percent >= 100
              ? `正在校验并原子落盘 ${safeName}…`
              : `正在上传 ${safeName}：${percent}% · ${spd}${etaSec > 0 ? ` · 约剩 ${etaSec}s` : ''}`;
          }
        });
        job.status = 'done';
        job.percent = 100;
        job.updatedAt = Date.now();
        job.message = `已原子上传并校验完成：${safeName}`;
      } catch (err) {
        job.status = 'error';
        job.updatedAt = Date.now();
        job.message = err?.message || '上传失败';
      } finally {
        activeTmpFiles.delete(tmpFile);
        await fsp.unlink(tmpFile).catch(() => {});
      }
    })();
    return { ok: true, jobId, fileName: safeName };
  }

  if (url.pathname === '/api/jobs' && req.method === 'GET') {
    pruneExpiredJobs();
    return { ok: true, jobs: Array.from(uploadJobs.values()).sort((a, b) => b.createdAt - a.createdAt) };
  }

  if (url.pathname.startsWith('/api/jobs/') && req.method === 'GET') {
    pruneExpiredJobs();
    const id = url.pathname.slice('/api/jobs/'.length);
    const job = uploadJobs.get(id);
    if (!job) throw Object.assign(new Error('未找到上传任务。'), { status: 404 });
    return { ok: true, job };
  }

  if (url.pathname === '/api/downloads/file' && req.method === 'DELETE') {
    const { name } = await readJsonBody(req);
    const safeName = path.basename(String(name || ''));
    if (!safeName || safeName.startsWith('.') || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
      throw Object.assign(new Error('无效的文件名。'), { status: 400 });
    }
    return await withRemoteWriteLock(`删除安装包 ${safeName}`, async () => {
      await runSshScript(conn, `rm -f ${shellSingleQuote(conn.remoteDir + '/downloads/' + safeName)}`);
      return { ok: true, deleted: safeName };
    });
  }

  if (url.pathname === '/api/storage/cleanup' && req.method === 'POST') {
    const { items } = await readJsonBody(req);
    if (!Array.isArray(items) || !items.length) throw Object.assign(new Error('请选择要清理的备份文件。'), { status: 400 });
    const cmds = ['set -euo pipefail'];
    for (const it of items) {
      const name = path.basename(String(it?.name || ''));
      if (it?.scope === 'data' && /^state\.json\.pre-dne2-bak\.[0-9]+$/.test(name)) {
        cmds.push(`rm -f ${shellSingleQuote(conn.remoteDir + '/data/' + name)}`);
      } else if (it?.scope === 'root' && /^(\.env|docker-compose\.yml)\.bak\.[0-9]+$/.test(name)) {
        cmds.push(`rm -f ${shellSingleQuote(conn.remoteDir + '/' + name)}`);
      }
    }
    if (cmds.length === 1) throw Object.assign(new Error('没有符合白名单规则的可清理备份文件。'), { status: 400 });
    return await withRemoteWriteLock('清理历史备份', async () => {
      await runSshScript(conn, cmds.join('\n'), { timeoutMs: 20000 });
      return { ok: true, cleaned: cmds.length - 1 };
    });
  }

  if (url.pathname === '/api/storage/backup-diff' && req.method === 'GET') {
    const name = path.basename(String(url.searchParams.get('name') || ''));
    if (!/^\.env\.bak\.[0-9]+$/.test(name)) {
      throw Object.assign(new Error('仅支持对比 .env.bak.* 配置文件备份。'), { status: 400 });
    }
    const [curBuf, bakBuf] = await Promise.all([
      readRemoteFileBuffer(conn, `${conn.remoteDir}/.env`),
      readRemoteFileBuffer(conn, `${conn.remoteDir}/${name}`)
    ]);
    return { ok: true, name, rows: diffMaskedEnv(curBuf.toString('utf8'), bakBuf.toString('utf8')) };
  }

  if (url.pathname === '/api/storage/rollback-env' && req.method === 'POST') {
    const { name } = await readJsonBody(req);
    const safeName = path.basename(String(name || ''));
    if (!/^\.env\.bak\.[0-9]+$/.test(safeName)) {
      throw Object.assign(new Error('无效的 .env 备份文件名。'), { status: 400 });
    }
    return await withRemoteWriteLock(`回滚配置 ${safeName}`, async () => {
      const script = `
set -euo pipefail
cd ${shellSingleQuote(conn.remoteDir)}
[ -f ${shellSingleQuote(safeName)} ] || { echo "备份文件不存在" >&2; exit 1; }
PRE=".env.bak.$(date +%Y%m%d%H%M%S)"
cp -a .env "$PRE"
chmod 600 "$PRE"
cp -a ${shellSingleQuote(safeName)} .env
chmod 600 .env
if ! docker compose up -d --force-recreate donote-sync; then
  cp -a "$PRE" .env && chmod 600 .env
  docker compose up -d --force-recreate donote-sync >/dev/null 2>&1 || true
  echo "回滚后容器重启失败，已恢复原配置" >&2
  exit 1
fi
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -sS --max-time 2 http://127.0.0.1:4318/health 2>/dev/null | grep -q '"ok":true'; then
    echo "ROLLBACK_OK"
    exit 0
  fi
  sleep 1
done
cp -a "$PRE" .env && chmod 600 .env
docker compose up -d --force-recreate donote-sync >/dev/null 2>&1 || true
echo "回滚后健康检查未通过，已恢复原配置" >&2
exit 1
`;
      await runSshScript(conn, script, { timeoutMs: 60000 });
      return { ok: true, rolledBackTo: safeName };
    });
  }

  if (url.pathname === '/api/snapshot/state' && req.method === 'GET') {
    // Use a single read transaction from the running service image. The on-disk
    // JSON checkpoint may lag live edits, and SSH text chunks may split UTF-8.
    const exportJs = "import {exportState} from '/app/state-store.mjs'; process.stdout.write(JSON.stringify(await exportState('/data')));";
    const command = [
      'set -euo pipefail',
      'cd ' + shellSingleQuote(conn.remoteDir),
      'if [ -e data/state.sqlite ] || [ -e data/.sqlite-required ]; then',
      '  docker exec donote-sync node --input-type=module -e ' + shellSingleQuote(exportJs) + ' | base64 -w0',
      'else',
      '  base64 -w0 data/state.json',
      'fi'
    ].join('\n');
    const { stdout } = await runSshScript(conn,command,{ timeoutMs: 90000 });
    const buf = Buffer.from(stdout.trim(),'base64');
    if (!JSON.parse(buf.toString('utf8'))?.syncSpaces) throw new Error('导出索引不完整');
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="donote-state-${stamp}.json"`,
      'Content-Length': buf.length
    });
    res.end(buf);
    return null;
  }

  if (url.pathname === '/api/deploy/preflight' && req.method === 'GET') {
    return await runDeployPreflight(conn, REPO_ROOT);
  }

  if (url.pathname === '/api/deploy/pull-caddy' && req.method === 'POST') {
    return await withRemoteWriteLock('预拉取 Caddy 镜像', async () => {
      const { stdout } = await runSshScript(conn, 'set -euo pipefail\ndocker pull caddy:2-alpine\ndocker image inspect caddy:2-alpine --format "{{.Id}}"', { timeoutMs: 300000 });
      return { ok: true, output: stdout.trim() };
    });
  }

  if (url.pathname === '/api/deploy/sync-server' && req.method === 'POST') {
    return await withRemoteWriteLock('同步并重建后端 sync-server', async () => {
      const localDir = path.join(REPO_ROOT, 'deploy', 'sync-server');
      const entries = [];
      for (const name of SYNC_SERVER_MANAGED_FILES) {
        const p = path.join(localDir, name);
        if (!fs.existsSync(p)) continue;
        const content = (await fsp.readFile(p, 'utf8')).replace(/\r\n/g, '\n');
        entries.push({ name, b64: Buffer.from(content, 'utf8').toString('base64'), exec: name.endsWith('.sh') });
      }
      if (!entries.length) throw Object.assign(new Error('本地未找到 deploy/sync-server 核心源码。'), { status: 400 });

      const writeCmds = entries.map((e) => (
        `printf '%s' ${shellSingleQuote(e.b64)} | base64 -d > ${shellSingleQuote(e.name)}` +
        (e.exec ? ` && chmod 755 ${shellSingleQuote(e.name)}` : ` && chmod 644 ${shellSingleQuote(e.name)}`)
      )).join('\n');

      const script = `
set -euo pipefail
cd ${shellSingleQuote(conn.remoteDir)}
SNAP=".sync-src-bak.$(date +%Y%m%d%H%M%S)"
mkdir -p "$SNAP"
for f in ${entries.map((e) => shellSingleQuote(e.name)).join(' ')}; do
  [ -f "$f" ] && cp -a "$f" "$SNAP/$f" || true
done

rollback_src() {
  cp -a "$SNAP"/. . 2>/dev/null || true
  rm -rf "$SNAP"
  docker compose up -d --build donote-sync >/dev/null 2>&1 || true
}

${writeCmds}

if ! docker compose up -d --build donote-sync; then
  rollback_src
  echo "后端镜像构建或启动失败，已自动回滚源码" >&2
  exit 1
fi

HEALTH_OK=0
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -sS --max-time 2 http://127.0.0.1:4318/health 2>/dev/null | grep -q '"ok":true'; then
    HEALTH_OK=1
    break
  fi
  sleep 1
done
if [ "$HEALTH_OK" -ne 1 ]; then
  rollback_src
  echo "后端服务升级后健康检查未通过，已自动回滚源码" >&2
  exit 1
fi
rm -rf "$SNAP"
docker ps --filter name=donote- --format "{{.Names}} {{.Status}}"
`;
      const { stdout } = await runSshScript(conn, script, { timeoutMs: 180000 });
      return { ok: true, files: entries.map((e) => e.name), output: stdout.trim() };
    });
  }

  if (url.pathname === '/api/deploy/web' && req.method === 'POST') {
    const { target = 'all' } = await readJsonBody(req);
    return await withRemoteWriteLock(`发布前端 (${target})`, async () => {
      const deployed = [];
      if (target === 'site' || target === 'both' || target === 'all') {
        const siteDir = path.join(REPO_ROOT, 'web', 'site');
        if (!fs.existsSync(path.join(siteDir, 'index.html'))) throw Object.assign(new Error('未找到本地博客目录 web/site。'), { status: 400 });
        await syncLocalDirOverSsh(conn, siteDir, `${conn.remoteDir}/site`);
        deployed.push('donote.top 博客 -> /site');
      }
      if (target === 'app' || target === 'both' || target === 'all') {
        const appDir = path.join(REPO_ROOT, 'web', 'app');
        if (!fs.existsSync(path.join(appDir, 'index.html'))) throw Object.assign(new Error('未找到本地个人空间目录 web/app。'), { status: 400 });
        await syncLocalDirOverSsh(conn, appDir, `${conn.remoteDir}/web-app`);
        deployed.push('app.donote.top 个人空间 -> /web-app');
      }
      if (target === 'dl' || target === 'all') {
        const dlDir = path.join(REPO_ROOT, 'web', 'dl');
        if (fs.existsSync(path.join(dlDir, 'index.html'))) {
          await syncLocalDirOverSsh(conn, dlDir, `${conn.remoteDir}/dl`);
          deployed.push('dl.donote.top 私有下载站 -> /dl');
        } else if (target === 'dl') {
          throw Object.assign(new Error('未找到本地私有下载站目录 web/dl。'), { status: 400 });
        }
      }
      return { ok: true, deployed };
    });
  }

  if (url.pathname === '/api/deploy/icp-https' && req.method === 'POST') {
    const { icpNumber = '', mpsNumber = '', mpsCode = '', hideBarePort = true, tightenCors = false } = await readJsonBody(req);
    return await withRemoteWriteLock('备案通过切换正式 HTTPS', async () => {
      let updatedLocalSiteConfig = false;
      const cfgPath = path.join(REPO_ROOT, 'web', 'site', 'scripts', 'site-config.js');
      if ((icpNumber || mpsNumber || mpsCode) && fs.existsSync(cfgPath)) {
        const raw = await fsp.readFile(cfgPath, 'utf8');
        const next = updateSiteConfigIcp(raw, { icpNumber, mpsNumber, mpsCode });
        if (next !== raw) {
          await fsp.writeFile(cfgPath, next, 'utf8');
          updatedLocalSiteConfig = true;
        }
      }

      await syncLocalDirOverSsh(conn, path.join(REPO_ROOT, 'web', 'site'), `${conn.remoteDir}/site`);
      await syncLocalDirOverSsh(conn, path.join(REPO_ROOT, 'web', 'app'), `${conn.remoteDir}/web-app`);
      if (fs.existsSync(path.join(REPO_ROOT, 'web', 'dl', 'index.html'))) {
        await syncLocalDirOverSsh(conn, path.join(REPO_ROOT, 'web', 'dl'), `${conn.remoteDir}/dl`);
      }

      const localComposePath = path.join(REPO_ROOT, 'deploy', 'sync-server', 'docker-compose.yml');
      const localCaddyPath = path.join(REPO_ROOT, 'deploy', 'sync-server', 'Caddyfile');
      const fallbackCompose = fs.existsSync(localComposePath) ? await fsp.readFile(localComposePath, 'utf8') : '';
      let remoteCompose = '';
      try {
        remoteCompose = (await readRemoteFileBuffer(conn, `${conn.remoteDir}/docker-compose.yml`)).toString('utf8');
      } catch {
        remoteCompose = fallbackCompose;
      }
      const nextYml = transformComposeForHttps(remoteCompose, { hideBarePort: !!hideBarePort, fallbackCompose });
      const ymlB64 = Buffer.from(nextYml, 'utf8').toString('base64');
      const caddyB64 = fs.existsSync(localCaddyPath)
        ? Buffer.from((await fsp.readFile(localCaddyPath, 'utf8')).replace(/\r\n/g, '\n'), 'utf8').toString('base64')
        : '';

      if (tightenCors) {
        await updateRemoteEnvVars(conn, { DONOTE_SYNC_CORS_ORIGINS: 'https://app.donote.top' }, { recreate: false });
      }

      const script = `
set -euo pipefail
cd ${shellSingleQuote(conn.remoteDir)}
BAK="docker-compose.yml.bak.$(date +%Y%m%d%H%M%S)"
cp -a docker-compose.yml "$BAK"

rollback_compose() {
  cp -a "$BAK" docker-compose.yml
  docker compose up -d --force-recreate donote-sync >/dev/null 2>&1 || true
  docker compose stop caddy >/dev/null 2>&1 || true
}

printf '%s' ${shellSingleQuote(ymlB64)} | base64 -d > docker-compose.yml
${caddyB64 ? `printf '%s' ${shellSingleQuote(caddyB64)} | base64 -d > Caddyfile` : ''}

if ! docker compose up -d --force-recreate; then
  rollback_compose
  echo "Caddy HTTPS 启动失败，已自动回滚至 $BAK" >&2
  exit 1
fi

SYNC_OK=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -sS --max-time 2 http://127.0.0.1:4318/health 2>/dev/null | grep -q '"ok":true'; then
    SYNC_OK=1
    break
  fi
  sleep 1
done
CADDY_UP=$(docker ps --filter "name=^donote-caddy$" --filter "status=running" --format '{{.Names}}' || true)
if [ "$SYNC_OK" -ne 1 ] || [ "$CADDY_UP" != "donote-caddy" ]; then
  rollback_compose
  echo "切换后服务状态异常（sync=$SYNC_OK, caddy=$CADDY_UP），已自动回滚至 $BAK" >&2
  exit 1
fi
docker ps --filter name=donote- --format "{{.Names}} {{.Status}}"
`;
      const { stdout } = await runSshScript(conn, script, { timeoutMs: 240000 });
      return { ok: true, updatedLocalSiteConfig, output: stdout.trim() };
    });
  }

  if (url.pathname === '/api/logs' && req.method === 'GET') {
    const container = sanitizeContainerName(url.searchParams.get('container') || 'donote-sync');
    const tail = Math.max(20, Math.min(1000, Number(url.searchParams.get('tail')) || 150));
    const { stdout } = await runSshScript(conn, `docker logs --tail ${tail} ${container} 2>&1 || echo "容器 ${container} 尚未启动"`, { timeoutMs: 15000 });
    return { ok: true, container, logs: stdout };
  }

  const maintResult = await handleMaintenanceApi(req, res, url, readJsonBody, { conn, withRemoteWriteLock });
  if (maintResult !== undefined) return maintResult;

  throw Object.assign(new Error('接口不存在'), { status: 404 });
}
