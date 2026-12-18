/**
 * [INPUT]: 接收原始连接参数、路径、.env 变更键值、docker-compose.yml、site-config.js 与文件哈希清单。
 * [OUTPUT]: 导出无副作用的纯校验/转换工具函数（连接校验、路径穿越防护、安全脚本生成、Compose HTTPS 转换、ICP 安全写入、后端 SQLite 部署文件版本差异比对）。
 * [POS]: tools/cloud-console 纯逻辑与安全规则唯一真源，被 server.mjs、ssh-runner.mjs、ops-api.mjs 与单元测试共同消费。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_CONTAINERS = ['donote-sync', 'donote-caddy'];
export const ALLOWED_SERVICES = ['donote-sync', 'caddy'];

export const SYNC_SERVER_MANAGED_FILES = [
  'server.mjs',
  'state-store.mjs',
  '.dockerignore',
  'maintenance.py',
  'sync-v1.mjs',
  'sync-blobs.mjs',
  'gen-web-auth.mjs',
  'migrate-dne2.mjs',
  'run-migrate-dne2.sh',
  'Dockerfile',
  'Caddyfile'
];

export const DEFAULT_CONNECTION = {
  host: 'your-server-ip',
  user: 'root',
  port: 22,
  remoteDir: '/opt/donote-sync',
  identityFile: ''
};

export function shellSingleQuote(s) {
  return "'" + String(s ?? '').replace(/'/g, "'\\''") + "'";
}

export function isAllowedContainer(name) {
  return ALLOWED_CONTAINERS.includes(String(name || ''));
}

export function sanitizeContainerName(name) {
  const s = String(name || '');
  return ALLOWED_CONTAINERS.includes(s) ? s : 'donote-sync';
}

export function isSafeSubpath(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel === '') return true;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return true;
}

export function validateConnectionConfig(input, defaults = DEFAULT_CONNECTION, { checkIdentityExists = false } = {}) {
  const host = String(input?.host ?? defaults.host ?? '').trim();
  const user = String(input?.user ?? defaults.user ?? 'root').trim();
  const portRaw = input?.port ?? defaults.port ?? 22;
  const port = Number(portRaw);
  const remoteDirRaw = String(input?.remoteDir ?? defaults.remoteDir ?? '/opt/donote-sync').trim();
  const remoteDir = remoteDirRaw.replace(/\/+$/, '') || '/opt/donote-sync';
  const identityFile = String(input?.identityFile ?? defaults.identityFile ?? '').trim();

  if (!host || host.length > 253 || host.startsWith('-') || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(host)) {
    throw Object.assign(new Error('服务器地址格式无效（不允许以连字符开头或包含非法字符）。'), { status: 400 });
  }
  if (!user || user.length > 64 || user.startsWith('-') || !/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(user)) {
    throw Object.assign(new Error('SSH 用户名格式无效（不允许以连字符开头或包含非法字符）。'), { status: 400 });
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Object.assign(new Error('SSH 端口必须为 1 ~ 65535 之间的整数。'), { status: 400 });
  }
  if (!/^\/[a-zA-Z0-9._/-]+$/.test(remoteDir) || remoteDir.includes('..')) {
    throw Object.assign(new Error('远端部署目录必须为合法绝对路径且不可包含 ..。'), { status: 400 });
  }
  if (identityFile) {
    if (identityFile.startsWith('-') || /[\r\n\0]/.test(identityFile)) {
      throw Object.assign(new Error('私钥文件路径格式无效（禁止以连字符开头或包含换行符）。'), { status: 400 });
    }
    if (checkIdentityExists) {
      let st = null;
      try { st = fs.statSync(identityFile); } catch {}
      if (!st || !st.isFile()) {
        throw Object.assign(new Error(`指定的私钥文件不存在：${identityFile}`), { status: 400 });
      }
    }
  }
  return { host, user, port, remoteDir, identityFile };
}

/**
 * 生成带自动备份、健康检查轮询与失败自动回滚的 .env 远端更新脚本。
 */
export function buildEnvUpdateScript(remoteDir, updates, { recreate = true, removeKeys = [] } = {}) {
  const allKeys = [...Object.keys(updates || {}), ...removeKeys];
  if (!allKeys.length) throw Object.assign(new Error('未指定要更新的环境变量。'), { status: 400 });
  for (const k of allKeys) {
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(k)) {
      throw Object.assign(new Error(`非法的环境变量名：${k}`), { status: 400 });
    }
  }
  const cleanEntries = Object.entries(updates || {}).map(([k, v]) => {
    const val = String(v ?? '').replace(/[\r\n\0]/g, '');
    return `${k}=${val}`;
  });
  const payloadB64 = Buffer.from(cleanEntries.join('\n') + (cleanEntries.length ? '\n' : ''), 'utf8').toString('base64');
  const keysRegex = allKeys.join('|');

  return `
set -euo pipefail
cd ${shellSingleQuote(remoteDir)}
[ -f .env ] || touch .env
BAK=".env.bak.$(date +%Y%m%d%H%M%S)"
cp -a .env "$BAK"
chmod 600 "$BAK"

rollback_env() {
  cp -a "$BAK" .env
  chmod 600 .env
  ${recreate ? 'docker compose up -d --force-recreate donote-sync >/dev/null 2>&1 || true' : ''}
}

grep -vE '^(${keysRegex})=' .env > .env.tmp || true
if [ -s .env.tmp ] && [ "$(tail -c 1 .env.tmp | wc -l)" -eq 0 ]; then
  printf '\\n' >> .env.tmp
fi
${cleanEntries.length ? `printf '%s' ${shellSingleQuote(payloadB64)} | base64 -d >> .env.tmp` : ''}
mv .env.tmp .env
chmod 600 .env

${recreate ? `
if ! docker compose up -d --force-recreate donote-sync; then
  rollback_env
  echo "容器重建失败，已自动回滚至 $BAK" >&2
  exit 1
fi
HEALTH_OK=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  RESP=$(curl -sS --max-time 2 http://127.0.0.1:4318/health 2>/dev/null || true)
  if printf '%s' "$RESP" | grep -q '"ok":true'; then
    HEALTH_OK=1
    printf '%s\\n' "$RESP"
    break
  fi
  sleep 1
done
if [ "$HEALTH_OK" -ne 1 ]; then
  rollback_env
  echo "同步服务健康检查未通过，已自动回滚至 $BAK" >&2
  exit 1
fi
` : 'echo "ENV_UPDATED_NO_RECREATE"'}
`.trim();
}

/**
 * 健壮启用 docker-compose.yml 中的 caddy 服务块，可选收窄 4318 裸端口。
 * 若原文件完全缺失 caddy 服务块，则从 fallbackCompose 中提取并追加。
 */
export function transformComposeForHttps(ymlText, { hideBarePort = true, fallbackCompose = '' } = {}) {
  let yml = String(ymlText || '').replace(/\r\n/g, '\n');
  const lines = yml.split('\n');
  let foundCaddy = false;
  let inCaddy = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^  #\s*caddy:\s*$/.test(line)) {
      lines[i] = '  caddy:';
      foundCaddy = true;
      inCaddy = true;
      continue;
    }
    if (/^  caddy:\s*$/.test(line)) {
      foundCaddy = true;
      inCaddy = true;
      continue;
    }
    if (inCaddy) {
      if (/^  # ?(.*)$/.test(line)) {
        lines[i] = line.replace(/^  # ?/, '  ');
      } else if (line.trim() === '') {
        continue;
      } else if (/^  [a-zA-Z0-9_-]+:/.test(line) && !/^    /.test(line)) {
        inCaddy = false;
      } else if (!line.startsWith('  ')) {
        inCaddy = false;
      }
    }
  }

  yml = lines.join('\n');

  if (!foundCaddy && fallbackCompose) {
    const fallbackEnabled = transformComposeForHttps(fallbackCompose, { hideBarePort: false, fallbackCompose: '' });
    const caddyIdx = fallbackEnabled.indexOf('\n  caddy:');
    if (caddyIdx >= 0) {
      yml = yml.trimEnd() + '\n\n' + fallbackEnabled.slice(caddyIdx + 1);
      foundCaddy = true;
    }
  }

  if (!foundCaddy || !/^  caddy:\s*$/m.test(yml)) {
    throw Object.assign(new Error('docker-compose.yml 中未找到有效的 caddy 服务定义，无法切换 HTTPS。'), { status: 400 });
  }

  if (hideBarePort) {
    yml = yml.replace(/(["']?)4318:4318\1/g, '"127.0.0.1:4318:4318"');
  }
  return yml.trimEnd() + '\n';
}

/**
 * 安全写入 web/site/scripts/site-config.js 中的备案号字段（杜绝 String.replace 特殊替换序列注入）。
 */
export function updateSiteConfigIcp(rawJs, { icpNumber = '', mpsNumber = '', mpsCode = '' } = {}) {
  const escapeSingle = (val) => String(val ?? '').trim().replace(/[\r\n]/g, '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  let out = String(rawJs || '');
  if (icpNumber !== undefined && icpNumber !== null && String(icpNumber).trim() !== '') {
    const safe = escapeSingle(icpNumber);
    out = out.replace(/icpNumber:\s*'[^']*'/, () => `icpNumber: '${safe}'`);
  }
  if (mpsNumber !== undefined && mpsNumber !== null && String(mpsNumber).trim() !== '') {
    const safe = escapeSingle(mpsNumber);
    out = out.replace(/mpsNumber:\s*'[^']*'/, () => `mpsNumber: '${safe}'`);
  }
  if (mpsCode !== undefined && mpsCode !== null && String(mpsCode).trim() !== '') {
    const safe = escapeSingle(mpsCode);
    out = out.replace(/mpsCode:\s*'[^']*'/, () => `mpsCode: '${safe}'`);
  }
  return out;
}

export function extractSiteConfigIcp(rawJs) {
  const text = String(rawJs || '');
  const pick = (key) => {
    const m = text.match(new RegExp(`${key}:\\s*'([^']*)'`));
    return m ? m[1] : '';
  };
  return {
    icpNumber: pick('icpNumber'),
    mpsNumber: pick('mpsNumber'),
    mpsCode: pick('mpsCode')
  };
}

/**
 * 脱敏解析 .env 内容为键值映射，并对高敏字段自动打码（用于备份 diff 预览）。
 */
export function parseEnvMasked(rawText) {
  const map = {};
  const SENSITIVE = new Set(['DONOTE_SYNC_TOKEN', 'DONOTE_WEB_AUTH_VERIFIER']);
  for (const line of String(rawText || '').replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1);
    if (SENSITIVE.has(key)) {
      map[key] = val.length >= 12 ? `${val.slice(0, 6)}...${val.slice(-4)} (len:${val.length})` : (val ? '***' : '');
    } else {
      map[key] = val;
    }
  }
  return map;
}

export function diffMaskedEnv(currentRaw, backupRaw) {
  const cur = parseEnvMasked(currentRaw);
  const bak = parseEnvMasked(backupRaw);
  const keys = Array.from(new Set([...Object.keys(cur), ...Object.keys(bak)])).sort();
  return keys.map((key) => ({
    key,
    current: cur[key] ?? '',
    backup: bak[key] ?? '',
    changed: (cur[key] ?? '') !== (bak[key] ?? '')
  }));
}

export function computeBackendSyncDiff(localHashes, remoteHashes) {
  const diffs = [];
  for (const name of SYNC_SERVER_MANAGED_FILES) {
    const localSha = localHashes?.[name] || '';
    const remoteSha = remoteHashes?.[name] || '';
    if (!localSha) continue;
    if (localSha !== remoteSha) {
      diffs.push({
        file: name,
        status: remoteSha ? 'modified' : 'missing-remote',
        localSha: localSha.slice(0, 10),
        remoteSha: remoteSha ? remoteSha.slice(0, 10) : ''
      });
    }
  }
  return {
    inSync: diffs.length === 0,
    diffs
  };
}
