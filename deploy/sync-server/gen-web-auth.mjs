/**
 * [INPUT]: 通过命令行参数或交互输入读取网页端用户名与 E2EE 口令。
 * [OUTPUT]: 输出可写入 /opt/donote-sync/.env 的 DONOTE_WEB_USER 与零知识 DONOTE_WEB_AUTH_VERIFIER（scrypt 加盐哈希）。
 * [POS]: deploy/sync-server 网页端零知识账号配置辅助脚本，零第三方依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

export function computeWebAuthHash(username, passphrase) {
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
  return Buffer.from(authBits).toString('hex');
}

export function createWebAuthVerifier(username, passphrase) {
  const authHash = computeWebAuthHash(username, passphrase);
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(authHash, salt, 32);
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  let username = process.argv[2] || '';
  let passphrase = process.argv[3] || '';
  if (!username || !passphrase) {
    const rl = readline.createInterface({ input, output });
    try {
      if (!username) username = (await rl.question('请输入网页端登录账号（如 yamccle）: ')).trim();
      if (!passphrase) passphrase = (await rl.question('请输入你现有的 E2EE 加密口令: ')).trim();
    } finally {
      rl.close();
    }
  }
  const verifier = createWebAuthVerifier(username, passphrase);
  console.log('\n将以下两行追加到服务器 /opt/donote-sync/.env 后执行 docker compose up -d --force-recreate：\n');
  console.log(`DONOTE_WEB_USER=${username}`);
  console.log(`DONOTE_WEB_AUTH_VERIFIER=${verifier}`);
}
