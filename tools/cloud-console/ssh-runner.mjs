/**
 * [INPUT]: 接收目标主机 SSH 配置（host/user/port/identityFile）与待执行的远端脚本或 SCP 文件路径。
 * [OUTPUT]: 提供零密钥泄露的免密 SSH 执行器、安全 stdin 管道（自动清洗 CRLF）、实时日志流与 SCP 上传进度封装。
 * [POS]: tools/cloud-console 底层安全通道层，完全复用本机 OpenSSH，公网不额外暴露任何管理端口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_CONNECTION = {
  host: '47.102.62.49',
  user: 'root',
  port: 22,
  remoteDir: '/opt/donote-sync',
  identityFile: ''
};

function configPath() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.config');
  return path.join(base, 'DoNote', 'cloud-console.json');
}

export function loadConnectionConfig() {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONNECTION, ...(parsed || {}) };
  } catch {
    return { ...DEFAULT_CONNECTION };
  }
}

export function saveConnectionConfig(next) {
  const merged = {
    host: String(next?.host || DEFAULT_CONNECTION.host).trim(),
    user: String(next?.user || DEFAULT_CONNECTION.user).trim() || 'root',
    port: Math.max(1, Math.min(65535, Number(next?.port) || 22)),
    remoteDir: String(next?.remoteDir || DEFAULT_CONNECTION.remoteDir).trim().replace(/\/+$/, '') || '/opt/donote-sync',
    identityFile: String(next?.identityFile || '').trim()
  };
  if (!/^[a-zA-Z0-9._-]+$/.test(merged.host)) throw new Error('服务器地址格式无效。');
  if (!/^[a-zA-Z0-9._-]+$/.test(merged.user)) throw new Error('SSH 用户名格式无效。');
  if (!/^\/[a-zA-Z0-9._/-]+$/.test(merged.remoteDir)) throw new Error('远端目录路径格式无效。');
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function buildBaseSshArgs(conn, isScp = false) {
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=8',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ServerAliveInterval=15'
  ];
  const port = Number(conn.port) || 22;
  if (port !== 22) args.push(isScp ? '-P' : '-p', String(port));
  if (conn.identityFile) args.push('-i', conn.identityFile);
  return args;
}

/**
 * 通过 stdin 安全执行远端 bash 脚本（强制统一 LF，杜绝 Windows CRLF 污染远端配置文件）。
 */
export function runSshScript(conn, bashScript, { timeoutMs = 30000, stdinData = null } = {}) {
  return new Promise((resolve, reject) => {
    const target = `${conn.user}@${conn.host}`;
    const args = [...buildBaseSshArgs(conn, false), target, 'bash -s'];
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
    const target = `${conn.user}@${conn.host}`;
    const args = [...buildBaseSshArgs(conn, false), target, `cat "${remoteFilePath.replace(/"/g, '')}"`];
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

/**
 * 通过 SCP 上传本地文件到远端指定路径。
 */
export function scpUploadFile(conn, localFile, remoteDestPath, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const target = `${conn.user}@${conn.host}:${remoteDestPath}`;
    const args = [...buildBaseSshArgs(conn, true), localFile, target];
    const child = spawn('scp', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (d) => {
      const txt = d.toString('utf8');
      stderr += txt;
      onProgress?.(txt);
    });
    child.on('error', (err) => reject(new Error(`无法启动 scp：${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve({ ok: true });
      else reject(new Error(stderr.trim() || `SCP 上传失败（退出码 ${code}）`));
    });
  });
}

/**
 * 打包本地静态目录并通过 SSH 管道高速增量同步到远端（无需远端装 rsync）。
 */
export function syncLocalDirOverSsh(conn, localDir, remoteTargetDir) {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-cf', '-', '-C', localDir, '.'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const target = `${conn.user}@${conn.host}`;
    const safeDir = remoteTargetDir.replace(/[^a-zA-Z0-9._/-]/g, '');
    const remoteCmd = `mkdir -p "${safeDir}.incoming" && rm -rf "${safeDir}.incoming"/* && tar -xf - -C "${safeDir}.incoming" && rm -rf "${safeDir}.prev" && (test -d "${safeDir}" && mv "${safeDir}" "${safeDir}.prev" || true) && mv "${safeDir}.incoming" "${safeDir}" && rm -rf "${safeDir}.prev"`;
    const ssh = spawn('ssh', [...buildBaseSshArgs(conn, false), target, remoteCmd], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

    tar.stdout.pipe(ssh.stdin);
    let errText = '';
    tar.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    ssh.stderr.on('data', (d) => { errText += d.toString('utf8'); });

    let finished = false;
    ssh.on('error', (err) => { if (!finished) { finished = true; reject(err); } });
    tar.on('error', (err) => { if (!finished) { finished = true; reject(err); } });
    ssh.on('close', (code) => {
      if (finished) return;
      finished = true;
      if (code === 0) resolve({ ok: true });
      else reject(new Error(errText.trim() || `目录同步失败（退出码 ${code}）`));
    });
  });
}

/**
 * 启动远端实时容器日志流子进程（供 SSE 推送）。
 */
export function spawnRemoteLogs(conn, container = 'donote-sync', tail = 120) {
  const safeName = /^[a-zA-Z0-9_-]+$/.test(container) ? container : 'donote-sync';
  const safeTail = Math.max(10, Math.min(2000, Number(tail) || 120));
  const target = `${conn.user}@${conn.host}`;
  const args = [...buildBaseSshArgs(conn, false), target, `docker logs -f --tail ${safeTail} ${safeName} 2>&1`];
  return spawn('ssh', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
