/**
 * [INPUT]: 接收来自 server.mjs 的已鉴权本地控制台 API 请求，依赖 ssh-runner.mjs。
 * [OUTPUT]: 实现总览采集、容器启停、零知识账号哈希更新、CORS/Token/配额治理、提取码与安装包上传、清理、官网/HTTPS 发布与快照备份 API。
 * [POS]: tools/cloud-console 运维核心业务层。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  loadConnectionConfig,
  readRemoteFileBuffer,
  runSshScript,
  saveConnectionConfig,
  scpUploadFile,
  syncLocalDirOverSsh
} from './ssh-runner.mjs';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const uploadJobs = new Map(); // jobId -> { id, fileName, totalBytes, status, message, createdAt }
const activeTmpFiles = new Set();

for (const sig of ['SIGINT', 'SIGTERM', 'exit']) {
  process.on(sig, () => {
    for (const f of activeTmpFiles) {
      try { fs.unlinkSync(f); } catch {}
    }
    activeTmpFiles.clear();
  });
}

function computeWebAuthVerifierLocal(username, passphrase) {
  const user = String(username || '').trim().toLowerCase();
  const pass = String(passphrase || '').trim();
  if (!user || !pass) throw new Error('用户名与口令均不能为空。');
  const masterKey = crypto.pbkdf2Sync(
    Buffer.from('donote-e2ee-pass-v1:' + pass, 'utf8'),
    Buffer.from('donote-e2ee-master-salt-v1', 'utf8'),
    210000,
    32,
    'sha256'
  );
  const authBits = crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from('donote-web-auth-salt-v1', 'utf8'),
    Buffer.from('donote-web-auth-v1:' + user, 'utf8'),
    32
  );
  const authHash = Buffer.from(authBits).toString('hex');
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(authHash, salt, 32);
  return { user, verifier: `scrypt:${salt.toString('hex')}:${derived.toString('hex')}` };
}

function shellSingleQuote(s) {
  return "'" + String(s || '').replace(/'/g, "'\\''") + "'";
}

export async function fetchOverview(conn) {
  const t0 = Date.now();
  const dir = conn.remoteDir;
  const probeJs = `
const fs = require('node:fs');
const path = require('node:path');
const dataDir = process.env.PROBE_DATA_DIR || '/data';
const dlDir = process.env.PROBE_DL_DIR || '/downloads';
const out = { spaces: [], blobs: { total: 0, dne1: 0, dne2: 0, other: 0, dne1Bytes: 0, dne2Bytes: 0, totalBytes: 0, categories: { pdf: 0, media: 0, image: 0, other: 0 } }, backups: [], downloads: [] };
try {
  const st = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
  for (const [id, sp] of Object.entries(st.syncSpaces || {})) {
    out.spaces.push({
      profileId: id,
      recordCount: Object.keys(sp.records || {}).length,
      cursor: Number(sp.cursor || 0),
      e2eeActive: !!sp.e2eeActive,
      devices: Object.values(sp.devices || {}).map(d => ({ deviceId: d.deviceId, deviceName: d.deviceName, lastSeenAt: d.lastSeenAt }))
    });
  }
  for (const meta of Object.values(st.syncBlobs || {})) {
    const cat = meta?.category || 'other';
    const sz = Number(meta?.size || 0);
    if (out.blobs.categories[cat] !== undefined) out.blobs.categories[cat] += sz;
    else out.blobs.categories.other += sz;
  }
} catch {}
function walk(d) {
  let ents = [];
  try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.blob')) {
      let sz = 0;
      try {
        sz = fs.statSync(p).size;
        const fd = fs.openSync(p, 'r');
        const h = Buffer.alloc(4);
        fs.readSync(fd, h, 0, 4, 0);
        fs.closeSync(fd);
        out.blobs.total++; out.blobs.totalBytes += sz;
        const magic = h.toString('ascii');
        if (magic === 'DNE2') { out.blobs.dne2++; out.blobs.dne2Bytes += sz; }
        else if (magic === 'DNE1') { out.blobs.dne1++; out.blobs.dne1Bytes += sz; }
        else out.blobs.other++;
      } catch {}
    }
  }
}
walk(path.join(dataDir, 'sync-v1', 'blobs'));
try {
  for (const name of fs.readdirSync(dataDir)) {
    if (name.startsWith('state.json.pre-dne2-bak.')) {
      const s = fs.statSync(path.join(dataDir, name));
      out.backups.push({ scope: 'data', name, size: s.size, mtime: s.mtime.toISOString() });
    }
  }
} catch {}
try {
  for (const name of fs.readdirSync(dlDir)) {
    if (name.startsWith('.')) continue;
    const p = path.join(dlDir, name);
    const s = fs.statSync(p);
    if (s.isFile()) out.downloads.push({ name, size: s.size, mtime: s.mtime.toISOString() });
  }
} catch {}
process.stdout.write(JSON.stringify(out));
`;
  const probeB64 = Buffer.from(probeJs, 'utf8').toString('base64');

  const script = `
set -uo pipefail
DIR=${shellSingleQuote(dir)}
HOST_UPTIME=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo 0)
CPU_CORES=$(nproc 2>/dev/null || echo 1)
LOAD_AVG=$(awk '{print $1","$2","$3}' /proc/loadavg 2>/dev/null || echo "0,0,0")
MEM_LINE=$(free -b 2>/dev/null | awk '/^Mem:/{print $2","$3","$7}' || echo "0,0,0")
DISK_LINE=$(df -B1 "$DIR" 2>/dev/null | tail -n 1 | awk '{print $2","$3","$4","$5}' || echo "0,0,0,0%")
DOCKER_PS=$(docker ps -a --filter "name=donote-" --format "{{.Names}}|{{.Status}}|{{.Ports}}" 2>/dev/null || true)
HEALTH_JSON=$(curl -sS --max-time 3 http://127.0.0.1:4318/health 2>/dev/null || echo '{"ok":false}')

ENV_FILE="$DIR/.env"
WEB_USER=$(grep -E '^DONOTE_WEB_USER=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
CORS_ORIGINS=$(grep -E '^DONOTE_SYNC_CORS_ORIGINS=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
QUOTA_BYTES=$(grep -E '^DONOTE_SYNC_ACCOUNT_QUOTA_BYTES=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
RAW_TOKEN=$(grep -E '^DONOTE_SYNC_TOKEN=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
TOKEN_MASK=""
if [ \${#RAW_TOKEN} -ge 10 ]; then
  TOKEN_MASK="\${RAW_TOKEN:0:6}...\${RAW_TOKEN: -4}"
elif [ -n "$RAW_TOKEN" ]; then
  TOKEN_MASK="***"
fi
HAS_VERIFIER=0
grep -qE '^DONOTE_WEB_AUTH_VERIFIER=scrypt:' "$ENV_FILE" 2>/dev/null && HAS_VERIFIER=1 || true

PASSCODE=""
if [ -f "$DIR/downloads/.passcode" ]; then
  PASSCODE=$(head -n 1 "$DIR/downloads/.passcode" | tr -d '\\r\\n' || true)
fi
CADDY_ENABLED=0
grep -qE '^  caddy:' "$DIR/docker-compose.yml" 2>/dev/null && CADDY_ENABLED=1 || true
SITE_EXISTS=0
[ -f "$DIR/site/index.html" ] && SITE_EXISTS=1 || true
WEBAPP_EXISTS=0
[ -f "$DIR/web-app/index.html" ] && WEBAPP_EXISTS=1 || true

PROBE_CODE=$(echo ${shellSingleQuote(probeB64)} | base64 -d)
if docker ps --filter "name=^donote-sync$" --filter "status=running" --format '{{.Names}}' | grep -q '^donote-sync$'; then
  DATA_JSON=$(printf '%s' "$PROBE_CODE" | docker exec -i donote-sync node - 2>/dev/null || echo '{}')
elif command -v node >/dev/null 2>&1; then
  DATA_JSON=$(printf '%s' "$PROBE_CODE" | PROBE_DATA_DIR="$DIR/data" PROBE_DL_DIR="$DIR/downloads" node - 2>/dev/null || echo '{}')
else
  DATA_JSON=$(printf '%s' "$PROBE_CODE" | docker run --rm -i -v "$DIR/data:/data:ro" -v "$DIR/downloads:/downloads:ro" node:22-alpine node - 2>/dev/null || echo '{}')
fi

ENV_BAKS=$(stat -c '%n|%s|%y' "$DIR"/.env.bak.* "$DIR"/docker-compose.yml.bak.* 2>/dev/null || true)

echo '<<<META>>>'
echo "HOST_UPTIME=$HOST_UPTIME"
echo "CPU_CORES=$CPU_CORES"
echo "LOAD_AVG=$LOAD_AVG"
echo "MEM_LINE=$MEM_LINE"
echo "DISK_LINE=$DISK_LINE"
echo "WEB_USER=$WEB_USER"
echo "CORS_ORIGINS=$CORS_ORIGINS"
echo "QUOTA_BYTES=$QUOTA_BYTES"
echo "TOKEN_MASK=$TOKEN_MASK"
echo "HAS_VERIFIER=$HAS_VERIFIER"
echo "PASSCODE=$PASSCODE"
echo "CADDY_ENABLED=$CADDY_ENABLED"
echo "SITE_EXISTS=$SITE_EXISTS"
echo "WEBAPP_EXISTS=$WEBAPP_EXISTS"
echo '<<<DOCKER>>>'
printf '%s\\n' "$DOCKER_PS"
echo '<<<HEALTH>>>'
printf '%s\\n' "$HEALTH_JSON"
echo '<<<DATA>>>'
printf '%s\\n' "$DATA_JSON"
echo '<<<ENVBAKS>>>'
printf '%s\\n' "$ENV_BAKS"
`;

  const { stdout } = await runSshScript(conn, script, { timeoutMs: 30000 });
  const latencyMs = Date.now() - t0;

  const section = (name, nextName) => {
    const startTag = `<<<${name}>>>\n`;
    const i = stdout.indexOf(startTag);
    if (i < 0) return '';
    const from = i + startTag.length;
    const end = nextName ? stdout.indexOf(`<<<${nextName}>>>`, from) : stdout.length;
    return (end >= 0 ? stdout.slice(from, end) : stdout.slice(from)).trim();
  };

  const meta = {};
  for (const line of section('META', 'DOCKER').split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) meta[line.slice(0, eq)] = line.slice(eq + 1);
  }

  const [load1, load5, load15] = (meta.LOAD_AVG || '0,0,0').split(',').map(Number);
  const [memTotal, memUsed, memAvail] = (meta.MEM_LINE || '0,0,0').split(',').map(Number);
  const [diskTotal, diskUsed, diskAvail, diskPctStr] = (meta.DISK_LINE || '0,0,0,0%').split(',');

  const containers = section('DOCKER', 'HEALTH').split('\n').filter(Boolean).map((line) => {
    const [name, status, ports] = line.split('|');
    return { name, status, ports: ports || '' };
  });

  let health = { ok: false };
  try { health = JSON.parse(section('HEALTH', 'DATA') || '{}'); } catch {}

  let data = { spaces: [], blobs: {}, backups: [], downloads: [] };
  try { data = JSON.parse(section('DATA', 'ENVBAKS') || '{}'); } catch {}

  const envBackups = section('ENVBAKS', null).split('\n').filter(Boolean).map((line) => {
    const [full, sz, mtime] = line.split('|');
    return { scope: 'root', name: path.posix.basename(full || ''), size: Number(sz) || 0, mtime: mtime || '' };
  });

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    latencyMs,
    connection: { host: conn.host, user: conn.user, port: conn.port, remoteDir: conn.remoteDir },
    host: {
      uptimeSec: Number(meta.HOST_UPTIME) || 0,
      cpuCores: Number(meta.CPU_CORES) || 1,
      load: [load1 || 0, load5 || 0, load15 || 0],
      mem: { total: memTotal || 0, used: memUsed || 0, avail: memAvail || 0 },
      disk: {
        total: Number(diskTotal) || 0,
        used: Number(diskUsed) || 0,
        avail: Number(diskAvail) || 0,
        pct: parseInt(diskPctStr || '0', 10) || 0
      }
    },
    containers,
    health,
    config: {
      webUser: meta.WEB_USER || '',
      hasVerifier: meta.HAS_VERIFIER === '1',
      corsOrigins: meta.CORS_ORIGINS || 'https://app.donote.top',
      quotaBytes: Number(meta.QUOTA_BYTES) || 34359738368,
      tokenMask: meta.TOKEN_MASK || '',
      passcode: meta.PASSCODE || '',
      caddyEnabled: meta.CADDY_ENABLED === '1',
      siteExists: meta.SITE_EXISTS === '1',
      webAppExists: meta.WEBAPP_EXISTS === '1'
    },
    spaces: data.spaces || [],
    blobs: data.blobs || {},
    downloads: data.downloads || [],
    backups: [...(data.backups || []), ...envBackups]
  };
}

async function updateRemoteEnvVars(conn, updates, recreate = true) {
  const dir = conn.remoteDir;
  const keysRegex = Object.keys(updates).map((k) => k.replace(/[^A-Z0-9_]/g, '')).join('|');
  const lines = Object.entries(updates)
    .map(([k, v]) => `${k}=${String(v ?? '').replace(/[\r\n]/g, '')}`)
    .join('\n');

  const script = `
set -euo pipefail
cd ${shellSingleQuote(dir)}
BAK=".env.bak.$(date +%Y%m%d%H%M%S)"
cp -a .env "$BAK"
chmod 600 "$BAK"
grep -vE '^(${keysRegex})=' .env > .env.tmp || true
if [ -s .env.tmp ] && [ "$(tail -c 1 .env.tmp | wc -l)" -eq 0 ]; then
  printf '\\n' >> .env.tmp
fi
cat <<'DONOTE_ENV_EOF' >> .env.tmp
${lines}
DONOTE_ENV_EOF
mv .env.tmp .env
chmod 600 .env
${recreate ? 'docker compose up -d --force-recreate donote-sync' : ''}
sleep 1
curl -sS --max-time 4 http://127.0.0.1:4318/health || true
`;
  const { stdout } = await runSshScript(conn, script, { timeoutMs: 45000 });
  return { ok: true, output: stdout.trim() };
}

export async function handleApiRequest(req, res, url, readJsonBody) {
  const conn = loadConnectionConfig();

  if (url.pathname === '/api/settings/connection' && req.method === 'GET') {
    return { ok: true, connection: conn };
  }
  if (url.pathname === '/api/settings/connection' && req.method === 'PUT') {
    const body = await readJsonBody(req);
    const saved = saveConnectionConfig(body);
    return { ok: true, connection: saved };
  }
  if (url.pathname === '/api/settings/test' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const probeConn = { ...conn, ...(body || {}) };
    const t0 = Date.now();
    const { stdout } = await runSshScript(probeConn, 'hostname && uname -r', { timeoutMs: 12000 });
    return { ok: true, latencyMs: Date.now() - t0, info: stdout.trim().replace(/\n/g, ' · ') };
  }

  if (url.pathname === '/api/overview' && req.method === 'GET') {
    return await fetchOverview(conn);
  }

  if (url.pathname === '/api/container/action' && req.method === 'POST') {
    const { action, service = 'donote-sync' } = await readJsonBody(req);
    const svc = ['donote-sync', 'caddy'].includes(service) ? service : 'donote-sync';
    const cmdMap = {
      restart: `docker compose restart ${svc}`,
      recreate: `docker compose up -d --force-recreate ${svc}`,
      start: `docker compose start ${svc}`,
      stop: `docker compose stop ${svc}`
    };
    if (!cmdMap[action]) throw new Error('不支持的容器操作类型。');
    const { stdout } = await runSshScript(conn, `set -euo pipefail\ncd ${shellSingleQuote(conn.remoteDir)}\n${cmdMap[action]}\ndocker ps --filter name=donote- --format "{{.Names}} {{.Status}}"`, { timeoutMs: 45000 });
    return { ok: true, output: stdout.trim() };
  }

  if (url.pathname === '/api/config/web-auth' && req.method === 'POST') {
    const { username, passphrase } = await readJsonBody(req);
    const { user, verifier } = computeWebAuthVerifierLocal(username, passphrase);
    await updateRemoteEnvVars(conn, { DONOTE_WEB_USER: user, DONOTE_WEB_AUTH_VERIFIER: verifier }, true);
    return { ok: true, webUser: user };
  }

  if (url.pathname === '/api/config/cors' && req.method === 'POST') {
    const { origins } = await readJsonBody(req);
    const clean = String(origins || '').split(',').map((s) => s.trim()).filter((s) => /^https?:\/\/[^,\s]+$/i.test(s)).join(',');
    if (!clean) throw new Error('请至少填写一个合法的 http:// 或 https:// 来源域名。');
    await updateRemoteEnvVars(conn, { DONOTE_SYNC_CORS_ORIGINS: clean }, true);
    return { ok: true, corsOrigins: clean };
  }

  if (url.pathname === '/api/config/quota' && req.method === 'POST') {
    const { quotaGiB } = await readJsonBody(req);
    const gib = Math.max(5, Math.min(2048, Number(quotaGiB) || 32));
    const bytes = Math.round(gib * 1024 * 1024 * 1024);
    await updateRemoteEnvVars(conn, { DONOTE_SYNC_ACCOUNT_QUOTA_BYTES: String(bytes) }, true);
    return { ok: true, quotaBytes: bytes, quotaGiB: gib };
  }

  if (url.pathname === '/api/config/rotate-token' && req.method === 'POST') {
    const newToken = crypto.randomBytes(32).toString('hex');
    await updateRemoteEnvVars(conn, { DONOTE_SYNC_TOKEN: newToken }, true);
    return { ok: true, newToken };
  }

  if (url.pathname === '/api/security/reset-ratelimit' && req.method === 'POST') {
    await runSshScript(conn, `set -euo pipefail\ncd ${shellSingleQuote(conn.remoteDir)}\ndocker compose restart donote-sync`, { timeoutMs: 30000 });
    return { ok: true, message: '已重启同步服务并清空全部内存限流与临时封禁表。' };
  }

  if (url.pathname === '/api/downloads/passcode' && req.method === 'POST') {
    const { passcode } = await readJsonBody(req);
    const clean = String(passcode || '').trim().replace(/[\r\n]/g, '');
    if (clean.length > 64) throw new Error('提取码不能超过 64 位。');
    const script = clean
      ? `set -euo pipefail\nmkdir -p ${shellSingleQuote(conn.remoteDir + '/downloads')}\nprintf '%s\\n' ${shellSingleQuote(clean)} > ${shellSingleQuote(conn.remoteDir + '/downloads/.passcode')}\nchmod 644 ${shellSingleQuote(conn.remoteDir + '/downloads/.passcode')}`
      : `set -euo pipefail\nrm -f ${shellSingleQuote(conn.remoteDir + '/downloads/.passcode')}`;
    await runSshScript(conn, script, { timeoutMs: 15000 });
    return { ok: true, passcode: clean, active: !!clean };
  }

  if (url.pathname === '/api/downloads/upload' && req.method === 'POST') {
    let rawName = 'package.bin';
    try { rawName = decodeURIComponent(req.headers['x-file-name'] || 'package.bin'); } catch {}
    const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!safeName || safeName.startsWith('.')) throw new Error('文件名不合法。');
    const totalBytes = Number(req.headers['content-length'] || 0);
    const tmpFile = path.join(os.tmpdir(), `donote-console-up-${Date.now()}-${safeName}`);
    activeTmpFiles.add(tmpFile);
    const ws = fs.createWriteStream(tmpFile);
    try {
      await new Promise((resolve, reject) => {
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

    const jobId = crypto.randomUUID().slice(0, 12);
    const job = { id: jobId, fileName: safeName, totalBytes: totalBytes || fs.statSync(tmpFile).size, status: 'uploading', message: '正在通过 SCP 上传到服务器…', createdAt: Date.now() };
    uploadJobs.set(jobId, job);

    (async () => {
      try {
        await runSshScript(conn, `mkdir -p ${shellSingleQuote(conn.remoteDir + '/downloads')}`);
        await scpUploadFile(conn, tmpFile, `${conn.remoteDir}/downloads/${safeName}`, {
          onProgress: (txt) => {
            const m = txt.match(/(\d+%)/);
            if (m) job.message = `正在通过 SCP 上传 ${safeName}（${m[1]}）…`;
          }
        });
        job.status = 'done';
        job.message = `已成功上传 ${safeName}`;
      } catch (err) {
        job.status = 'error';
        job.message = err?.message || '上传失败';
      } finally {
        activeTmpFiles.delete(tmpFile);
        await fsp.unlink(tmpFile).catch(() => {});
      }
    })();
    return { ok: true, jobId, fileName: safeName };
  }

  if (url.pathname.startsWith('/api/jobs/') && req.method === 'GET') {
    const id = url.pathname.slice('/api/jobs/'.length);
    const job = uploadJobs.get(id);
    if (!job) throw new Error('未找到上传任务。');
    return { ok: true, job };
  }

  if (url.pathname === '/api/downloads/file' && req.method === 'DELETE') {
    const { name } = await readJsonBody(req);
    const safeName = path.basename(String(name || ''));
    if (!safeName || safeName.startsWith('.') || !/^[a-zA-Z0-9._-]+$/.test(safeName)) throw new Error('无效的文件名。');
    await runSshScript(conn, `rm -f ${shellSingleQuote(conn.remoteDir + '/downloads/' + safeName)}`);
    return { ok: true, deleted: safeName };
  }

  if (url.pathname === '/api/storage/cleanup' && req.method === 'POST') {
    const { items } = await readJsonBody(req);
    if (!Array.isArray(items) || !items.length) throw new Error('请选择要清理的备份文件。');
    const cmds = ['set -euo pipefail'];
    for (const it of items) {
      const name = path.basename(String(it?.name || ''));
      if (it?.scope === 'data' && /^state\.json\.pre-dne2-bak\.[0-9]+$/.test(name)) {
        cmds.push(`rm -f ${shellSingleQuote(conn.remoteDir + '/data/' + name)}`);
      } else if (it?.scope === 'root' && /^(\.env|docker-compose\.yml)\.bak\.[0-9]+$/.test(name)) {
        cmds.push(`rm -f ${shellSingleQuote(conn.remoteDir + '/' + name)}`);
      }
    }
    await runSshScript(conn, cmds.join('\n'), { timeoutMs: 20000 });
    return { ok: true, cleaned: cmds.length - 1 };
  }

  if (url.pathname === '/api/snapshot/state' && req.method === 'GET') {
    const buf = await readRemoteFileBuffer(conn, `${conn.remoteDir}/data/state.json`);
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="donote-state-${stamp}.json"`,
      'Content-Length': buf.length
    });
    res.end(buf);
    return null;
  }

  if (url.pathname === '/api/deploy/web' && req.method === 'POST') {
    const { target = 'both' } = await readJsonBody(req);
    const deployed = [];
    if (target === 'site' || target === 'both') {
      const siteDir = path.join(REPO_ROOT, 'web', 'site');
      if (!fs.existsSync(path.join(siteDir, 'index.html'))) throw new Error('未找到本地官网目录 web/site。');
      await syncLocalDirOverSsh(conn, siteDir, `${conn.remoteDir}/site`);
      deployed.push('donote.top 官网 -> /site');
    }
    if (target === 'app' || target === 'both') {
      const appDir = path.join(REPO_ROOT, 'web', 'app');
      if (!fs.existsSync(path.join(appDir, 'index.html'))) throw new Error('未找到本地网页端目录 web/app。');
      await syncLocalDirOverSsh(conn, appDir, `${conn.remoteDir}/web-app`);
      deployed.push('app.donote.top 网页端 -> /web-app');
    }
    return { ok: true, deployed };
  }

  if (url.pathname === '/api/deploy/icp-https' && req.method === 'POST') {
    const { icpNumber = '', hideBarePort = true } = await readJsonBody(req);
    const cleanIcp = String(icpNumber || '').trim();
    if (cleanIcp) {
      const cfgPath = path.join(REPO_ROOT, 'web', 'site', 'scripts', 'site-config.js');
      if (fs.existsSync(cfgPath)) {
        const raw = await fsp.readFile(cfgPath, 'utf8');
        const updated = raw.replace(/icpNumber:\s*'[^']*'/, `icpNumber: '${cleanIcp.replace(/'/g, '')}'`);
        await fsp.writeFile(cfgPath, updated, 'utf8');
      }
    }
    // 1. Sync both site & web-app first
    await syncLocalDirOverSsh(conn, path.join(REPO_ROOT, 'web', 'site'), `${conn.remoteDir}/site`);
    await syncLocalDirOverSsh(conn, path.join(REPO_ROOT, 'web', 'app'), `${conn.remoteDir}/web-app`);

    // 2. Transform docker-compose.yml locally (remote host does NOT need node installed!) & sync Caddyfile
    const localComposePath = path.join(REPO_ROOT, 'deploy', 'sync-server', 'docker-compose.yml');
    const localCaddyPath = path.join(REPO_ROOT, 'deploy', 'sync-server', 'Caddyfile');
    let yml = fs.existsSync(localComposePath)
      ? await fsp.readFile(localComposePath, 'utf8')
      : (await readRemoteFileBuffer(conn, `${conn.remoteDir}/docker-compose.yml`)).toString('utf8');
    yml = yml.replace(/\r\n/g, '\n');
    const lines = yml.split('\n');
    let inCaddy = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^  #\s*caddy:/.test(lines[i])) {
        lines[i] = lines[i].replace(/^  #\s*/, '  ');
        inCaddy = true;
        continue;
      }
      if (/^  caddy:/.test(lines[i])) { inCaddy = true; continue; }
      if (inCaddy && /^  # /.test(lines[i])) lines[i] = lines[i].replace(/^  # /, '  ');
      else if (inCaddy && lines[i].trim() && !lines[i].startsWith('  ')) inCaddy = false;
    }
    yml = lines.join('\n');
    if (hideBarePort) {
      yml = yml.replace(/"4318:4318"/g, '"127.0.0.1:4318:4318"');
    }
    const ymlB64 = Buffer.from(yml, 'utf8').toString('base64');
    const caddyB64 = fs.existsSync(localCaddyPath)
      ? Buffer.from((await fsp.readFile(localCaddyPath, 'utf8')).replace(/\r\n/g, '\n'), 'utf8').toString('base64')
      : '';

    const script = `
set -euo pipefail
cd ${shellSingleQuote(conn.remoteDir)}
cp -a docker-compose.yml "docker-compose.yml.bak.$(date +%Y%m%d%H%M%S)"
echo ${shellSingleQuote(ymlB64)} | base64 -d > docker-compose.yml
${caddyB64 ? `echo ${shellSingleQuote(caddyB64)} | base64 -d > Caddyfile` : ''}
docker compose up -d --force-recreate
docker ps --filter name=donote- --format "{{.Names}} {{.Status}} {{.Ports}}"
`;
    const { stdout } = await runSshScript(conn, script, { timeoutMs: 90000 });
    return { ok: true, output: stdout.trim() };
  }

  if (url.pathname === '/api/logs' && req.method === 'GET') {
    const container = url.searchParams.get('container') || 'donote-sync';
    const tail = Math.max(20, Math.min(1000, Number(url.searchParams.get('tail')) || 150));
    const safeName = ['donote-sync', 'donote-caddy'].includes(container) ? container : 'donote-sync';
    const { stdout } = await runSshScript(conn, `docker logs --tail ${tail} ${safeName} 2>&1 || echo "容器 ${safeName} 尚未启动"`, { timeoutMs: 15000 });
    return { ok: true, container: safeName, logs: stdout };
  }

  throw Object.assign(new Error('接口不存在'), { status: 404 });
}
