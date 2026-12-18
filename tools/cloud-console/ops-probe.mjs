/**
 * [INPUT]: 接收连接配置与本地仓库路径，依赖 config-utils.mjs 与 ssh-runner.mjs。
 * [OUTPUT]: 提供 SQLite/JSON 只读状态采集 fetchOverview、上线前置体检 runDeployPreflight、本地同步哈希计算与备案读取。
 * [POS]: tools/cloud-console 只读探针与体检模块（与写操作 ops-api.mjs 解耦）。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  SYNC_SERVER_MANAGED_FILES,
  computeBackendSyncDiff,
  extractSiteConfigIcp,
  shellSingleQuote
} from './config-utils.mjs';
import { runSshScript } from './ssh-runner.mjs';

const execFileAsync = promisify(execFile);

export async function computeLocalSyncHashes(repoRoot) {
  const base = path.join(repoRoot, 'deploy', 'sync-server');
  const hashes = {};
  for (const name of SYNC_SERVER_MANAGED_FILES) {
    const p = path.join(base, name);
    if (!fs.existsSync(p)) continue;
    const raw = (await fsp.readFile(p, 'utf8')).replace(/\r\n/g, '\n');
    hashes[name] = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  }
  return hashes;
}

export async function readLocalSiteIcp(repoRoot) {
  const cfgPath = path.join(repoRoot, 'web', 'site', 'scripts', 'site-config.js');
  try {
    const raw = await fsp.readFile(cfgPath, 'utf8');
    return extractSiteConfigIcp(raw);
  } catch {
    return { icpNumber: '', mpsNumber: '', mpsCode: '' };
  }
}

export async function fetchOverview(conn, { repoRoot, activeJobs = [] }) {
  const t0 = Date.now();
  const dir = conn.remoteDir;
  const probeJs = `
const fs = require('node:fs');
const path = require('node:path');
const dataDir = process.env.PROBE_DATA_DIR || '/data';
const dlDir = process.env.PROBE_DL_DIR || '/downloads';
const LARGE_THRESHOLD = 8 * 1024 * 1024;
(async () => {
const out = {
  configuredQuota: Number(process.env.DONOTE_SYNC_ACCOUNT_QUOTA_BYTES) || 0,
  spaces: [],
  audit: [],
  blobs: {
    total: 0, dne1: 0, dne2: 0, other: 0,
    dne1Bytes: 0, dne2Bytes: 0, totalBytes: 0,
    dne1LargeCount: 0, dne1LargeBytes: 0,
    categories: { pdf: 0, media: 0, image: 0, other: 0 }
  },
  backups: [],
  downloads: []
};
try {
  const st = fs.existsSync(path.join(dataDir,'state.sqlite')) && fs.existsSync('/app/state-store.mjs')
    ? await (await import('/app/state-store.mjs')).exportState(dataDir)
    : JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
  for (const [id, sp] of Object.entries(st.syncSpaces || {})) {
    out.spaces.push({
      profileId: id,
      recordCount: Object.keys(sp.records || {}).length,
      cursor: Number(sp.cursor || 0),
      e2eeActive: !!sp.e2eeActive,
      devices: Object.values(sp.devices || {}).map(d => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        lastSeenAt: d.lastSeenAt
      }))
    });
  }
  for (const meta of Object.values(st.syncBlobs || {})) {
    const cat = meta?.category || 'other';
    const sz = Number(meta?.size || 0);
    if (out.blobs.categories[cat] !== undefined) out.blobs.categories[cat] += sz;
    else out.blobs.categories.other += sz;
  }
  if (Array.isArray(st.audit)) {
    out.audit = st.audit.slice(-50).reverse();
  }
} catch {}
function walk(d) {
  let ents = [];
  try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.blob')) {
      try {
        const sz = fs.statSync(p).size;
        const fd = fs.openSync(p, 'r');
        const h = Buffer.alloc(4);
        fs.readSync(fd, h, 0, 4, 0);
        fs.closeSync(fd);
        out.blobs.total++; out.blobs.totalBytes += sz;
        const magic = h.toString('ascii');
        if (magic === 'DNE2') { out.blobs.dne2++; out.blobs.dne2Bytes += sz; }
        else if (magic === 'DNE1') {
          out.blobs.dne1++; out.blobs.dne1Bytes += sz;
          if (sz >= LARGE_THRESHOLD) { out.blobs.dne1LargeCount++; out.blobs.dne1LargeBytes += sz; }
        } else out.blobs.other++;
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
})().catch(() => process.exit(1));
`;
  const probeB64 = Buffer.from(probeJs, 'utf8').toString('base64');
  const hashFilesArgs = SYNC_SERVER_MANAGED_FILES.map((f) => shellSingleQuote(f)).join(' ');

  const script = `
set -uo pipefail
DIR=${shellSingleQuote(dir)}
HOST_UPTIME=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo 0)
CPU_CORES=$(nproc 2>/dev/null || echo 1)
LOAD_AVG=$(awk '{print $1","$2","$3}' /proc/loadavg 2>/dev/null || echo "0,0,0")
MEM_LINE=$(free -b 2>/dev/null | awk '/^Mem:/{print $2","$3","$7}' || echo "0,0,0")
SWAP_LINE=$(free -b 2>/dev/null | awk '/^Swap:/{print $2","$3","$4}' || echo "0,0,0")
DISK_LINE=$(df -B1 "$DIR" 2>/dev/null | tail -n 1 | awk '{print $2","$3","$4","$5}' || echo "0,0,0,0%")
DOCKER_PS=$(docker ps -a --filter "name=donote-" --format "{{.Names}}|{{.Status}}|{{.Ports}}" 2>/dev/null || true)
HEALTH_JSON=$(curl -sS --max-time 3 http://127.0.0.1:4318/health 2>/dev/null || echo '{"ok":false}')

ENV_FILE="$DIR/.env"
WEB_USER=$(grep -E '^DONOTE_WEB_USER=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
CORS_ORIGINS=$(grep -E '^DONOTE_SYNC_CORS_ORIGINS=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
QUOTA_BYTES=$(grep -E '^DONOTE_SYNC_ACCOUNT_QUOTA_BYTES=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
ENV_PASSCODE=$(grep -E '^DONOTE_DOWNLOAD_PASSCODE=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
RAW_TOKEN=$(grep -E '^DONOTE_SYNC_TOKEN=' "$ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
TOKEN_MASK=""
if [ \${#RAW_TOKEN} -ge 10 ]; then
  TOKEN_MASK="\${RAW_TOKEN:0:6}...\${RAW_TOKEN: -4}"
elif [ -n "$RAW_TOKEN" ]; then
  TOKEN_MASK="***"
fi
HAS_VERIFIER=0
grep -qE '^DONOTE_WEB_AUTH_VERIFIER=scrypt:' "$ENV_FILE" 2>/dev/null && HAS_VERIFIER=1 || true

FILE_PASSCODE=""
if [ -f "$DIR/downloads/.passcode" ]; then
  FILE_PASSCODE=$(head -n 1 "$DIR/downloads/.passcode" | tr -d '\\r\\n' || true)
fi
CADDY_ENABLED=0
grep -qE '^  caddy:' "$DIR/docker-compose.yml" 2>/dev/null && CADDY_ENABLED=1 || true
SITE_EXISTS=0
[ -f "$DIR/site/index.html" ] && SITE_EXISTS=1 || true
WEBAPP_EXISTS=0
[ -f "$DIR/web-app/index.html" ] && WEBAPP_EXISTS=1 || true
CADDY_IMAGE_READY=0
docker image inspect caddy:2-alpine >/dev/null 2>&1 && CADDY_IMAGE_READY=1 || true

PROBE_CODE=$(echo ${shellSingleQuote(probeB64)} | base64 -d)
if docker ps --filter "name=^donote-sync$" --filter "status=running" --format '{{.Names}}' | grep -q '^donote-sync$'; then
  DATA_JSON=$(printf '%s' "$PROBE_CODE" | docker exec -i donote-sync node - 2>/dev/null || echo '{}')
elif command -v node >/dev/null 2>&1; then
  DATA_JSON=$(printf '%s' "$PROBE_CODE" | PROBE_DATA_DIR="$DIR/data" PROBE_DL_DIR="$DIR/downloads" node - 2>/dev/null || echo '{}')
else
  DATA_JSON=$(printf '%s' "$PROBE_CODE" | docker run --rm -i -v "$DIR/data:/data:ro" -v "$DIR/downloads:/downloads:ro" node:22-alpine node - 2>/dev/null || echo '{}')
fi

ENV_BAKS=$(stat -c '%n|%s|%Y' "$DIR"/.env.bak.* "$DIR"/docker-compose.yml.bak.* 2>/dev/null || true)

REMOTE_HASHES=""
for f in ${hashFilesArgs}; do
  if [ -f "$DIR/$f" ]; then
    h=$(tr -d '\\r' < "$DIR/$f" | sha256sum | awk '{print $1}')
    REMOTE_HASHES="\${REMOTE_HASHES}\${f}|\${h}
"
  fi
done

echo '<<<META>>>'
echo "HOST_UPTIME=$HOST_UPTIME"
echo "CPU_CORES=$CPU_CORES"
echo "LOAD_AVG=$LOAD_AVG"
echo "MEM_LINE=$MEM_LINE"
echo "SWAP_LINE=$SWAP_LINE"
echo "DISK_LINE=$DISK_LINE"
echo "WEB_USER=$WEB_USER"
echo "CORS_ORIGINS=$CORS_ORIGINS"
echo "QUOTA_BYTES=$QUOTA_BYTES"
echo "TOKEN_MASK=$TOKEN_MASK"
echo "HAS_VERIFIER=$HAS_VERIFIER"
echo "FILE_PASSCODE=$FILE_PASSCODE"
echo "ENV_PASSCODE=$ENV_PASSCODE"
echo "CADDY_ENABLED=$CADDY_ENABLED"
echo "CADDY_IMAGE_READY=$CADDY_IMAGE_READY"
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
echo '<<<HASHES>>>'
printf '%s' "$REMOTE_HASHES"
`;

  const [{ stdout }, localHashes, localIcp] = await Promise.all([
    runSshScript(conn, script, { timeoutMs: 30000 }),
    computeLocalSyncHashes(repoRoot),
    readLocalSiteIcp(repoRoot)
  ]);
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
  const [swapTotal, swapUsed, swapFree] = (meta.SWAP_LINE || '0,0,0').split(',').map(Number);
  const [diskTotal, diskUsed, diskAvail, diskPctStr] = (meta.DISK_LINE || '0,0,0,0%').split(',');

  const containers = section('DOCKER', 'HEALTH').split('\n').filter(Boolean).map((line) => {
    const [name, status, ports] = line.split('|');
    return { name, status, ports: ports || '' };
  });

  let health = { ok: false };
  try { health = JSON.parse(section('HEALTH', 'DATA') || '{}'); } catch {}

  let data = { spaces: [], audit: [], blobs: {}, backups: [], downloads: [] };
  try { data = JSON.parse(section('DATA', 'ENVBAKS') || '{}'); } catch {}

  const envBackups = section('ENVBAKS', 'HASHES').split('\n').filter(Boolean).map((line) => {
    const [full, sz, epochSec] = line.split('|');
    const sec = Number(epochSec) || 0;
    return {
      scope: 'root',
      name: path.posix.basename(full || ''),
      size: Number(sz) || 0,
      mtime: sec ? new Date(sec * 1000).toISOString() : ''
    };
  });

  const remoteHashes = {};
  for (const line of section('HASHES', null).split('\n').filter(Boolean)) {
    const [f, h] = line.split('|');
    if (f && h) remoteHashes[f] = h;
  }

  const filePass = (meta.FILE_PASSCODE || '').trim();
  const envPass = (meta.ENV_PASSCODE || '').trim();
  const effectivePasscode = filePass || envPass;
  const passcodeSource = filePass ? 'file' : (envPass ? 'env' : 'none');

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
      swap: { total: swapTotal || 0, used: swapUsed || 0, free: swapFree || 0 },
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
      quotaBytes: Number(data.configuredQuota) || Number(meta.QUOTA_BYTES) || 26843545600,
      tokenMask: meta.TOKEN_MASK || '',
      passcode: effectivePasscode,
      passcodeSource,
      envPasscodeSet: !!envPass,
      caddyEnabled: meta.CADDY_ENABLED === '1',
      caddyImageReady: meta.CADDY_IMAGE_READY === '1',
      siteExists: meta.SITE_EXISTS === '1',
      webAppExists: meta.WEBAPP_EXISTS === '1',
      localIcp
    },
    backendSync: computeBackendSyncDiff(localHashes, remoteHashes),
    spaces: data.spaces || [],
    audit: data.audit || [],
    blobs: data.blobs || {},
    downloads: data.downloads || [],
    backups: [...(data.backups || []), ...envBackups].sort((a, b) => String(b.mtime || '').localeCompare(String(a.mtime || ''))),
    activeJobs
  };
}

export async function runDeployPreflight(conn, repoRoot) {
  const domains = ['donote.top', 'app.donote.top', 'sync.donote.top'];
  const dnsBash = domains.map((d) => `printf '%s|%s\\n' ${shellSingleQuote(d)} "$(getent ahostsv4 ${shellSingleQuote(d)} 2>/dev/null | awk '{print $1}' | sort -u | paste -sd ',' - || true)"`).join('\n');

  const remoteScript = `
set -uo pipefail
DIR=${shellSingleQuote(conn.remoteDir)}
CADDY_IMG=0; docker image inspect caddy:2-alpine >/dev/null 2>&1 && CADDY_IMG=1 || true
PORT80=$(ss -tlnp 2>/dev/null | grep -E ':80\\b' | head -n 1 || true)
PORT443=$(ss -tlnp 2>/dev/null | grep -E ':443\\b' | head -n 1 || true)
CORS=$(grep -E '^DONOTE_SYNC_CORS_ORIGINS=' "$DIR/.env" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\\r' || true)
DISK_AVAIL=$(df -B1 "$DIR" 2>/dev/null | tail -n 1 | awk '{print $4}' || echo 0)
echo "CADDY_IMG=$CADDY_IMG"
echo "PORT80=$PORT80"
echo "PORT443=$PORT443"
echo "CORS=$CORS"
echo "DISK_AVAIL=$DISK_AVAIL"
echo "<<<DNS>>>"
${dnsBash}
`;
  const [{ stdout }, localIcp] = await Promise.all([
    runSshScript(conn, remoteScript, { timeoutMs: 15000 }),
    readLocalSiteIcp(repoRoot)
  ]);

  const dnsIdx = stdout.indexOf('<<<DNS>>>');
  const kvText = dnsIdx >= 0 ? stdout.slice(0, dnsIdx) : stdout;
  const dnsText = dnsIdx >= 0 ? stdout.slice(dnsIdx + '<<<DNS>>>'.length) : '';

  const kv = {};
  for (const line of kvText.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) kv[line.slice(0, i)] = line.slice(i + 1).trim();
  }

  const dnsMap = new Map();
  for (const line of dnsText.split('\n')) {
    const [d, ipsStr] = line.split('|');
    if (d) dnsMap.set(d.trim(), (ipsStr || '').split(',').map((s) => s.trim()).filter(Boolean));
  }
  const dnsResults = domains.map((domain) => {
    const ips = dnsMap.get(domain) || [];
    return { domain, ips, matched: ips.includes(conn.host) };
  });

  let gitDirtySiteConfig = false;
  try {
    const { stdout: gs } = await execFileAsync('git', ['-C', repoRoot, 'status', '--porcelain', 'web/site/scripts/site-config.js'], { timeout: 5000 });
    gitDirtySiteConfig = !!gs.trim();
  } catch {}

  const cors = kv.CORS || '';
  const hasDevCors = /(127\.0\.0\.1|localhost)/i.test(cors);
  const diskAvail = Number(kv.DISK_AVAIL) || 0;
  const caddyReady = kv.CADDY_IMG === '1';

  const checks = [
    ...dnsResults.map((d) => ({
      id: `dns-${d.domain}`,
      label: `DNS A 记录：${d.domain}`,
      status: d.matched ? 'ok' : 'error',
      detail: d.matched ? `指向 ${conn.host}` : (d.ips.length ? `当前解析为 ${d.ips.join(', ')}（期望 ${conn.host}）` : `未解析（${d.error || 'NXDOMAIN'}）`)
    })),
    {
      id: 'caddy-image',
      label: '远端 Caddy 镜像（caddy:2-alpine）',
      status: caddyReady ? 'ok' : 'warn',
      detail: caddyReady ? '已缓存就绪，切换时秒级启动' : '尚未拉取，建议先点击「预拉取 Caddy 镜像」避免切换超时'
    },
    {
      id: 'ports-80-443',
      label: '宿主机 80 / 443 端口占用检查',
      status: (!kv.PORT80 && !kv.PORT443) || /docker-proxy/i.test(kv.PORT80 + kv.PORT443) ? 'ok' : 'error',
      detail: (!kv.PORT80 && !kv.PORT443) ? '80 与 443 空闲，可供 Caddy 绑定' : `当前监听：${[kv.PORT80, kv.PORT443].filter(Boolean).join(' ; ')}`
    },
    {
      id: 'cors-prod',
      label: '生产 CORS 白名单检查',
      status: hasDevCors ? 'warn' : 'ok',
      detail: hasDevCors ? `当前仍包含本地测试源（${cors}），切换时可勾选自动收紧` : `已收紧为 ${cors || 'https://app.donote.top'}`
    },
    {
      id: 'disk-space',
      label: '服务器可用磁盘空间',
      status: diskAvail >= 2 * 1024 * 1024 * 1024 ? 'ok' : 'warn',
      detail: `剩余 ${(diskAvail / 1073741824).toFixed(2)} GB`
    }
  ];

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    ready: checks.every((c) => c.status !== 'error'),
    checks,
    localIcp,
    gitDirtySiteConfig
  };
}
