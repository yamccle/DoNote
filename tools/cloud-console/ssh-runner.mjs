/**
 * [INPUT]: 接收目标主机 SSH 配置（host/user/port/identityFile）与待执行的远端脚本或本地文件路径。
 * [OUTPUT]: 提供防参数注入的免密 SSH 执行器、安全 stdin 管道、实时容器日志流、流式原子文件上传与原子目录同步。
 * [POS]: tools/cloud-console 底层安全通道层，复用本机 OpenSSH，公网零暴露管理端口。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CONNECTION,
  sanitizeContainerName,
  shellSingleQuote,
  validateConnectionConfig
} from './config-utils.mjs';

export { DEFAULT_CONNECTION };

function configPath() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.config');
  return path.join(base, 'DoNote', 'cloud-console.json');
}

export function loadConnectionConfig() {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return validateConnectionConfig(parsed || {}, DEFAULT_CONNECTION);
  } catch {
    return { ...DEFAULT_CONNECTION };
  }
}

export function saveConnectionConfig(next) {
  const merged = validateConnectionConfig(next, DEFAULT_CONNECTION, { checkIdentityExists: true });
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function buildBaseSshArgs(conn) {
  const safe = validateConnectionConfig(conn, DEFAULT_CONNECTION);
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=8',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3'
  ];
  if (safe.port !== 22) args.push('-p', String(safe.port));
  if (safe.identityFile) args.push('-i', safe.identityFile);
  return { args, target: `${safe.user}@${safe.host}`, safe };
}

/**
 * 通过 stdin 安全执行远端 bash 脚本（强制统一 LF，杜绝 Windows CRLF 污染，并用 -- 隔断选项注入）。
 */
export function runSshScript(conn, bashScript, { timeoutMs = 30000, stdinData = null } = {}) {
  return new Promise((resolve, reject) => {
    let built;
    try { built = buildBaseSshArgs(conn); } catch (err) { return reject(err); }
    const args = [...built.args, '--', built.target, 'bash -s'];
    const child = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error(`SSH 执行超时（>${Math.round(timeoutMs / 1000)}s），请检查网络或服务器负载。`));
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法启动本机 ssh 命令：${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr, code });
      else reject(new Error((stderr || stdout || `SSH 返回退出码 ${code}`).trim()));
    });

    const cleanLf = String(bashScript || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    child.stdin.write(cleanLf + '\n');
    if (stdinData) child.stdin.write(stdinData);
    child.stdin.end();
  });
}

/**
 * 直接拉取远端单个文件二进制流（如 state.json 索引快照下载）。
 */
export function readRemoteFileBuffer(conn, remoteFilePath, { timeoutMs = 45000 } = {}) {
  return new Promise((resolve, reject) => {
    let built;
    try { built = buildBaseSshArgs(conn); } catch (err) { return reject(err); }
    const args = [...built.args, '--', built.target, `cat -- ${shellSingleQuote(remoteFilePath)}`];
    const child = spawn('ssh', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const chunks = [];
    let errText = '';
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill(); } catch {}
      reject(new Error('拉取远端文件超时'));
    }, timeoutMs);
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => { errText += c.toString('utf8'); });
    child.on('error', (err) => { if (!done) { done = true; clearTimeout(timer); reject(err); } });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(errText.trim() || `读取远端文件失败（退出码 ${code}）`));
    });
  });
}

const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB/片：弱网/双线代理断连仅重传单片，自动断点续传
const UPLOAD_CHUNK_RETRIES = 8;

function uploadSingleChunkOverSsh(conn, localFile, tmpRemote, offset, length, totalBytes, { onChunkBytes, timeoutMs = 120000 }) {
  return new Promise((resolve, reject) => {
    let built;
    try { built = buildBaseSshArgs(conn); } catch (err) { return reject(err); }
    const remoteCmd = [
      'set -euo pipefail',
      `TMP=${shellSingleQuote(tmpRemote)}`,
      `CUR=$([ -f "$TMP" ] && stat -c '%s' "$TMP" || echo 0)`,
      `if [ "$CUR" -gt ${offset} ]; then truncate -s ${offset} "$TMP"; elif [ "$CUR" -lt ${offset} ]; then echo "远端偏移滞后（$CUR < ${offset}）" >&2; exit 2; fi`,
      'cat >> "$TMP"',
      `AFTER=$(stat -c '%s' "$TMP")`,
      `if [ "$AFTER" -ne ${offset + length} ]; then truncate -s ${offset} "$TMP"; echo "分片写入不完整（期望 ${offset + length}，实际 $AFTER）" >&2; exit 1; fi`
    ].join('; ');

    const args = [...built.args, '-o', 'TCPKeepAlive=yes', '--', built.target, remoteCmd];
    const ssh = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const rs = fs.createReadStream(localFile, {
      start: offset,
      end: offset + length - 1,
      highWaterMark: 128 * 1024
    });

    let chunkSent = 0;
    let errText = '';
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { rs.destroy(); } catch {}
      if (err) {
        try { ssh.kill(); } catch {}
        reject(err);
      } else {
        resolve();
      }
    };

    const timer = setTimeout(() => {
      finish(new Error(`分片上传超时（offset=${offset}，>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    rs.on('data', (chunk) => {
      chunkSent += chunk.length;
      onChunkBytes?.(offset + Math.min(chunkSent, length), totalBytes);
    });
    rs.on('error', (err) => finish(new Error(`读取本地文件分片失败：${err.message}`)));
    ssh.stdin.on('error', () => {});
    ssh.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    ssh.on('error', (err) => finish(new Error(`无法启动 ssh 上传通道：${err.message}`)));
    ssh.on('close', (code) => {
      if (code === 0) finish(null);
      else finish(new Error(errText.trim() || `SSH 分片上传失败（退出码 ${code}）`));
    });

    rs.pipe(ssh.stdin);
  });
}

/**
 * 16 MiB 分片断点续传 + 原子重命名上传本地大文件（单次连接断开自动重试该分片，支持跨次续传且不破坏在线同名包）。
 */
export async function streamUploadFileOverSsh(conn, localFile, remoteDestPath, { onProgress, timeoutMs = 20 * 60 * 1000 } = {}) {
  const stat = fs.statSync(localFile);
  const totalBytes = stat.size;
  const remoteDir = path.posix.dirname(remoteDestPath);
  const baseName = path.posix.basename(remoteDestPath);
  const tmpRemote = `${remoteDir}/.uploading-${baseName}.part`;
  const metaRemote = `${remoteDir}/.uploading-${baseName}.meta`;
  const fileSig = `${totalBytes}:${Math.floor(stat.mtimeMs)}`;
  const deadline = Date.now() + timeoutMs;

  // 1. 探测已有断点（若为同一文件且体积有效则直接续传，否则重置）
  const initScript = `
set -euo pipefail
mkdir -p ${shellSingleQuote(remoteDir)}
TMP=${shellSingleQuote(tmpRemote)}
META=${shellSingleQuote(metaRemote)}
SIG=${shellSingleQuote(fileSig)}
rm -f ${shellSingleQuote(remoteDir)}/.uploading-[0-9]*-${shellSingleQuote(baseName)} 2>/dev/null || true
CUR=0
if [ -f "$TMP" ] && [ -f "$META" ] && [ "$(cat "$META" 2>/dev/null || true)" = "$SIG" ]; then
  CUR=$(stat -c '%s' "$TMP" 2>/dev/null || echo 0)
  if [ "$CUR" -gt ${totalBytes} ]; then
    rm -f "$TMP" "$META"
    CUR=0
  fi
else
  rm -f "$TMP" "$META"
  printf '%s' "$SIG" > "$META"
  : > "$TMP"
fi
printf '%s\\n' "$CUR"
`;
  const initRes = await runSshScript(conn, initScript, { timeoutMs: 20000 });
  let offset = Math.max(0, Math.min(totalBytes, Number(initRes.stdout.trim()) || 0));
  const resumedFrom = offset;
  const startedAt = Date.now();
  let lastEmit = 0;

  const emitProgress = (sentNow) => {
    const now = Date.now();
    if (!onProgress || (now - lastEmit < 250 && sentNow < totalBytes)) return;
    lastEmit = now;
    const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
    const newlySent = Math.max(0, sentNow - resumedFrom);
    const speedBps = Math.round(newlySent / elapsedSec);
    const percent = totalBytes > 0 ? Math.min(99, Math.floor((sentNow / totalBytes) * 100)) : 100;
    const etaSec = speedBps > 0 ? Math.max(0, Math.round((totalBytes - sentNow) / speedBps)) : 0;
    onProgress({ sentBytes: sentNow, totalBytes, percent, speedBps, etaSec });
  };

  if (offset > 0) emitProgress(offset);

  // 2. 按 16 MiB 分片顺序上传，单片失败自动指数退避重试
  while (offset < totalBytes) {
    if (Date.now() > deadline) {
      throw new Error(`文件上传总耗时超时（>${Math.round(timeoutMs / 1000)}s），已保留断点，重新上传可自动续传。`);
    }
    const len = Math.min(UPLOAD_CHUNK_BYTES, totalBytes - offset);
    let lastErr = null;
    for (let attempt = 1; attempt <= UPLOAD_CHUNK_RETRIES; attempt++) {
      try {
        await uploadSingleChunkOverSsh(conn, localFile, tmpRemote, offset, len, totalBytes, {
          onChunkBytes: emitProgress,
          timeoutMs: Math.min(180000, Math.max(45000, deadline - Date.now()))
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < UPLOAD_CHUNK_RETRIES) {
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
    }
    if (lastErr) throw lastErr;
    offset += len;
    emitProgress(offset);
  }

  // 3. 最终字节核验并原子切换至正式文件名
  const finalizeScript = `
set -euo pipefail
TMP=${shellSingleQuote(tmpRemote)}
META=${shellSingleQuote(metaRemote)}
DEST=${shellSingleQuote(remoteDestPath)}
ACTUAL=$(stat -c '%s' "$TMP")
if [ "$ACTUAL" -ne ${totalBytes} ]; then
  echo "远端最终体积不匹配（期望 ${totalBytes}，实际 $ACTUAL）" >&2
  exit 1
fi
chmod 644 "$TMP"
mv -f "$TMP" "$DEST"
rm -f "$META"
`;
  await runSshScript(conn, finalizeScript, { timeoutMs: 20000 });
  onProgress?.({ sentBytes: totalBytes, totalBytes, percent: 100, speedBps: 0, etaSec: 0 });
  return { ok: true, totalBytes, resumedFrom };
}

/**
 * 打包本地静态目录并通过 SSH 管道原子同步到远端（带超时、双进程退出码校验与权限规范化）。
 */
export function syncLocalDirOverSsh(conn, localDir, remoteTargetDir, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    let built;
    try { built = buildBaseSshArgs(conn); } catch (err) { return reject(err); }
    const safeDir = String(remoteTargetDir || '').replace(/[^a-zA-Z0-9._/-]/g, '');
    if (!safeDir.startsWith('/') || safeDir.includes('..')) {
      return reject(new Error('远端目标目录路径不合法。'));
    }

    const tar = spawn('tar', ['-czf', '-', '--exclude=AGENTS.md', '-C', localDir, '.'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const remoteCmd = [
      'set -euo pipefail',
      `INCOMING=${shellSingleQuote(safeDir + '.incoming')}`,
      `TARGET=${shellSingleQuote(safeDir)}`,
      'rm -rf "$INCOMING" && mkdir -p "$INCOMING" "$TARGET"',
      'tar -xzf - -C "$INCOMING"',
      'chmod -R a+rX "$INCOMING"',
      // 保留 $TARGET 目录自身 inode，确保运行中的 Docker bind mount（如 donote-caddy）无需重启即可实时看到最新文件
      'if command -v rsync >/dev/null 2>&1; then rsync -a --delete "$INCOMING"/ "$TARGET"/; else find "$TARGET" -mindepth 1 -maxdepth 1 -exec rm -rf {} + && cp -a "$INCOMING"/. "$TARGET"/; fi',
      'chmod a+rx "$TARGET"',
      'rm -rf "$INCOMING"'
    ].join(' && ');

    const ssh = spawn('ssh', [...built.args, '--', built.target, remoteCmd], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    tar.stdout.pipe(ssh.stdin);

    let errText = '';
    let tarCode = null;
    let sshCode = null;
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try { tar.kill(); } catch {}
        try { ssh.kill(); } catch {}
        reject(err);
      } else {
        resolve({ ok: true });
      }
    };

    const maybeDone = () => {
      if (tarCode === null || sshCode === null) return;
      if (tarCode === 0 && sshCode === 0) finish(null);
      else finish(new Error(errText.trim() || `目录同步失败（tar=${tarCode}, ssh=${sshCode}）`));
    };

    const timer = setTimeout(() => {
      finish(new Error(`目录同步超时（>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    tar.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    ssh.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    ssh.stdin.on('error', () => {});
    tar.on('error', (err) => finish(new Error(`无法启动本地 tar：${err.message}`)));
    ssh.on('error', (err) => finish(new Error(`无法启动本地 ssh：${err.message}`)));
    tar.on('close', (code) => { tarCode = code; maybeDone(); });
    ssh.on('close', (code) => { sshCode = code; maybeDone(); });
  });
}

/**
 * 启动远端实时容器日志流子进程（供 SSE 推送，严格容器白名单）。
 */
export function spawnRemoteLogs(conn, container = 'donote-sync', tail = 120) {
  const safeName = sanitizeContainerName(container);
  const safeTail = Math.max(10, Math.min(2000, Number(tail) || 120));
  const built = buildBaseSshArgs(conn);
  const args = [...built.args, '--', built.target, `docker logs -f --tail ${safeTail} ${safeName} 2>&1`];
  return spawn('ssh', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
