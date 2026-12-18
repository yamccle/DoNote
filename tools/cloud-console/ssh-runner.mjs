/**
 * [INPUT]: 接收目标主机 SSH 配置（host/user/port/identityFile）与待执行的远端脚本或本地文件路径。
 * [OUTPUT]: 提供防参数注入的免密 SSH 执行器、安全 stdin 管道、实时容器日志流、流式原子文件上传与原子目录同步。
 * [POS]: tools/cloud-console 底层安全通道层，复用本机 OpenSSH，公网零暴露管理端口。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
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

const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB/片：独立分片 + SHA-256 校验，杜绝僵尸 SSH 并发截断
const UPLOAD_CHUNK_RETRIES = 8;

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(filePath);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}

function readChunkBuffer(filePath, offset, length) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(length);
    let pos = 0;
    while (pos < length) {
      const n = fs.readSync(fd, buf, pos, length - pos, offset + pos);
      if (n <= 0) break;
      pos += n;
    }
    return pos === length ? buf : buf.subarray(0, pos);
  } finally {
    fs.closeSync(fd);
  }
}

function uploadImmutableChunkOverSsh(conn, chunkBuf, chunkSha, remoteChunkPath, { onChunkDelta, timeoutMs = 120000 }) {
  return new Promise((resolve, reject) => {
    let built;
    try { built = buildBaseSshArgs(conn); } catch (err) { return reject(err); }
    const remoteCmd = [
      'set -euo pipefail',
      `DEST=${shellSingleQuote(remoteChunkPath)}`,
      'TMP="${DEST}.tmp.$$"',
      'trap \'rm -f "$TMP"\' EXIT',
      'cat > "$TMP"',
      `ACTUAL=$(stat -c '%s' "$TMP")`,
      `if [ "$ACTUAL" -ne ${chunkBuf.length} ]; then echo "分片大小不匹配（期望 ${chunkBuf.length}，实际 $ACTUAL）" >&2; exit 1; fi`,
      'GOT_SHA=$(sha256sum "$TMP" | awk \'{print $1}\')',
      `if [ "$GOT_SHA" != ${shellSingleQuote(chunkSha)} ]; then echo "分片 SHA-256 校验失败" >&2; exit 1; fi`,
      'mv -f "$TMP" "$DEST"',
      'trap - EXIT'
    ].join('; ');

    const args = [...built.args, '-o', 'TCPKeepAlive=yes', '--', built.target, remoteCmd];
    const ssh = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

    let errText = '';
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try { ssh.kill(); } catch {}
        reject(err);
      } else {
        resolve();
      }
    };

    const timer = setTimeout(() => {
      finish(new Error(`分片上传超时（>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    ssh.stdin.on('error', () => {});
    ssh.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    ssh.on('error', (err) => finish(new Error(`无法启动 ssh 上传通道：${err.message}`)));
    ssh.on('close', (code) => {
      if (code === 0) finish(null);
      else finish(new Error(errText.trim() || `SSH 分片上传失败（退出码 ${code}）`));
    });

    const SLICE = 128 * 1024;
    let pos = 0;
    const pump = () => {
      while (pos < chunkBuf.length && !settled) {
        const end = Math.min(chunkBuf.length, pos + SLICE);
        const ok = ssh.stdin.write(chunkBuf.subarray(pos, end));
        pos = end;
        onChunkDelta?.(pos);
        if (!ok) {
          ssh.stdin.once('drain', pump);
          return;
        }
      }
      if (!settled) ssh.stdin.end();
    };
    pump();
  });
}

/**
 * 8 MiB 不可变分片 + 逐片与整包双层 SHA-256 校验 + 原子装配上传（零共享文件截断竞争，支持跨次断点续传）。
 */
export async function streamUploadFileOverSsh(conn, localFile, remoteDestPath, { onProgress, timeoutMs = 30 * 60 * 1000 } = {}) {
  const stat = fs.statSync(localFile);
  const totalBytes = stat.size;
  const fullSha = await computeFileSha256(localFile);
  const remoteDir = path.posix.dirname(remoteDestPath);
  const baseName = path.posix.basename(remoteDestPath);
  const chunkDir = `${remoteDir}/.uploading-${baseName}.chunks`;
  const metaRemote = `${chunkDir}/meta`;
  const fileSig = `${totalBytes}:${fullSha}`;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / UPLOAD_CHUNK_BYTES));
  const deadline = Date.now() + timeoutMs;

  // 1. 初始化分片暂存目录并查询已落盘且校验通过的断点分片清单
  const initScript = `
set -euo pipefail
mkdir -p ${shellSingleQuote(remoteDir)}
CDIR=${shellSingleQuote(chunkDir)}
META=${shellSingleQuote(metaRemote)}
SIG=${shellSingleQuote(fileSig)}
rm -f ${shellSingleQuote(remoteDir)}/.uploading-*${shellSingleQuote(baseName)}.part ${shellSingleQuote(remoteDir)}/.uploading-*${shellSingleQuote(baseName)}.meta 2>/dev/null || true
if [ -d "$CDIR" ] && [ -f "$META" ] && [ "$(cat "$META" 2>/dev/null || true)" = "$SIG" ]; then
  rm -f "$CDIR"/*.tmp.* 2>/dev/null || true
  for f in "$CDIR"/chunk-*.bin; do
    [ -f "$f" ] || continue
    printf '%s|%s\\n' "$(basename "$f")" "$(stat -c '%s' "$f")"
  done
else
  rm -rf "$CDIR"
  mkdir -p "$CDIR"
  printf '%s' "$SIG" > "$META"
fi
`;
  const initRes = await runSshScript(conn, initScript, { timeoutMs: 20000 });
  const existing = new Map();
  for (const line of initRes.stdout.trim().split('\n').filter(Boolean)) {
    const [name, sz] = line.split('|');
    if (name) existing.set(name.trim(), Number(sz) || 0);
  }

  let committedBytes = 0;
  for (let i = 0; i < totalChunks; i++) {
    const expectedLen = Math.min(UPLOAD_CHUNK_BYTES, totalBytes - i * UPLOAD_CHUNK_BYTES);
    const cname = `chunk-${String(i).padStart(5, '0')}.bin`;
    if (existing.get(cname) === expectedLen) committedBytes += expectedLen;
  }

  const resumedFrom = committedBytes;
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

  if (committedBytes > 0) emitProgress(committedBytes);

  // 2. 逐片上传缺失分片（每片独立 PID 临时文件 + 远端 sha256sum 校验通过后原子提交）
  for (let i = 0; i < totalChunks; i++) {
    const offset = i * UPLOAD_CHUNK_BYTES;
    const len = Math.min(UPLOAD_CHUNK_BYTES, totalBytes - offset);
    const cname = `chunk-${String(i).padStart(5, '0')}.bin`;
    if (existing.get(cname) === len) continue;

    if (Date.now() > deadline) {
      throw new Error(`文件上传总耗时超时（>${Math.round(timeoutMs / 1000)}s），已保留断点分片，重新上传可自动续传。`);
    }
    const chunkBuf = readChunkBuffer(localFile, offset, len);
    const chunkSha = crypto.createHash('sha256').update(chunkBuf).digest('hex');
    const remoteChunkPath = `${chunkDir}/${cname}`;

    let lastErr = null;
    for (let attempt = 1; attempt <= UPLOAD_CHUNK_RETRIES; attempt++) {
      try {
        await uploadImmutableChunkOverSsh(conn, chunkBuf, chunkSha, remoteChunkPath, {
          onChunkDelta: (chunkPos) => emitProgress(committedBytes + Math.min(chunkPos, len)),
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
    committedBytes += len;
    emitProgress(committedBytes);
  }

  // 3. 远端顺序装配整包并做最终 SHA-256 校验，通过后原子替换正式文件
  const finalizeScript = `
set -euo pipefail
CDIR=${shellSingleQuote(chunkDir)}
DEST=${shellSingleQuote(remoteDestPath)}
FINAL_TMP="${remoteDir}/.assemble-${baseName}.$$"
trap 'rm -f "$FINAL_TMP"' EXIT
cat "$CDIR"/chunk-*.bin > "$FINAL_TMP"
ACTUAL=$(stat -c '%s' "$FINAL_TMP")
if [ "$ACTUAL" -ne ${totalBytes} ]; then
  echo "装配后体积不匹配（期望 ${totalBytes}，实际 $ACTUAL）" >&2
  exit 1
fi
GOT_SHA=$(sha256sum "$FINAL_TMP" | awk '{print $1}')
if [ "$GOT_SHA" != ${shellSingleQuote(fullSha)} ]; then
  echo "整包最终 SHA-256 校验失败（期望 ${fullSha}，实际 $GOT_SHA）" >&2
  exit 1
fi
chmod 644 "$FINAL_TMP"
mv -f "$FINAL_TMP" "$DEST"
trap - EXIT
rm -rf "$CDIR"
`;
  await runSshScript(conn, finalizeScript, { timeoutMs: 120000 });
  onProgress?.({ sentBytes: totalBytes, totalBytes, percent: 100, speedBps: 0, etaSec: 0 });
  return { ok: true, totalBytes, sha256: fullSha, resumedFrom };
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
