/**
 * [INPUT]: 导入 config-utils.mjs 与 deploy/sync-server/gen-web-auth.mjs。
 * [OUTPUT]: 执行零网络依赖的自动化单元测试，覆盖 SSH 参数注入防御、目录前缀穿越防御、.env 自动回滚脚本、Compose HTTPS 转换、ICP 安全写入、脱敏 diff 与加密真源一致性。
 * [POS]: tools/cloud-console/tests 核心回归测试套件。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  MIN_FREE_DISK_BYTES,
  WARN_FREE_DISK_BYTES,
  buildEnvUpdateScript,
  computeBackendSyncDiff,
  computeEffectiveWritableBytes,
  diffMaskedEnv,
  evaluateDiskHealth,
  extractSiteConfigIcp,
  isSafeSubpath,
  maskSessionsForConsole,
  sanitizeContainerName,
  selectBackupsToPrune,
  transformComposeForHttps,
  updateSiteConfigIcp,
  validateConnectionConfig
} from '../config-utils.mjs';
import { computeWebAuthHash, createWebAuthVerifier } from '../../../deploy/sync-server/gen-web-auth.mjs';
import crypto from 'node:crypto';

test('validateConnectionConfig: 拦截 OpenSSH 参数注入与非法路径', () => {
  assert.throws(() => validateConnectionConfig({ host: '-oProxyCommand=calc', user: 'root' }), /服务器地址格式无效/);
  assert.throws(() => validateConnectionConfig({ host: '203.0.113.10', user: '-oProxyCommand=calc' }), /SSH 用户名格式无效/);
  assert.throws(() => validateConnectionConfig({ host: '203.0.113.10', user: 'root', port: 70000 }), /SSH 端口/);
  assert.throws(() => validateConnectionConfig({ host: '203.0.113.10', user: 'root', remoteDir: '/opt/../etc' }), /远端部署目录/);
  assert.throws(() => validateConnectionConfig({ host: '203.0.113.10', user: 'root', identityFile: '-oBatchMode=no' }), /私钥文件路径/);
  assert.throws(() => validateConnectionConfig({ host: '203.0.113.10', user: 'root', identityFile: 'C:\\nonexistent\\id_ed25519' }, undefined, { checkIdentityExists: true }), /私钥文件不存在/);

  const ok = validateConnectionConfig({ host: '203.0.113.10', user: 'root', port: '22', remoteDir: '/opt/donote-sync/' });
  assert.deepEqual(ok, { host: '203.0.113.10', user: 'root', port: 22, remoteDir: '/opt/donote-sync', identityFile: '' });
});

test('isSafeSubpath: 阻止经典同级前缀碰撞与上级穿越', () => {
  const base = path.resolve('/app/tools/cloud-console/ui');
  assert.equal(isSafeSubpath(base, path.join(base, 'index.html')), true);
  assert.equal(isSafeSubpath(base, path.join(base, 'views', 'overview.js')), true);
  assert.equal(isSafeSubpath(base, path.resolve('/app/tools/cloud-console/server.mjs')), false);
  // 前缀碰撞用例：ui-secret 以 ui 开头，但不是 ui 的子目录
  assert.equal(isSafeSubpath(base, path.resolve('/app/tools/cloud-console/ui-secret/leak.txt')), false);
});

test('sanitizeContainerName: 严格收窄至白名单容器', () => {
  assert.equal(sanitizeContainerName('donote-sync'), 'donote-sync');
  assert.equal(sanitizeContainerName('donote-caddy'), 'donote-caddy');
  assert.equal(sanitizeContainerName('other-container; rm -rf /'), 'donote-sync');
});

test('buildEnvUpdateScript: 生成带健康轮询与失败自动回滚的 .env 脚本', () => {
  const script = buildEnvUpdateScript('/opt/donote-sync', { DONOTE_SYNC_CORS_ORIGINS: 'https://app.donote.top' }, { recreate: true });
  assert.match(script, /rollback_env\(\)/);
  assert.match(script, /grep -vE '\^\(DONOTE_SYNC_CORS_ORIGINS\)='/);
  assert.match(script, /base64 -d >> \.env\.tmp/);
  assert.match(script, /"ok":true/);

  // 支持仅删除键（用于彻底清除 DONOTE_DOWNLOAD_PASSCODE）
  const rmScript = buildEnvUpdateScript('/opt/donote-sync', {}, { recreate: true, removeKeys: ['DONOTE_DOWNLOAD_PASSCODE'] });
  assert.match(rmScript, /DONOTE_DOWNLOAD_PASSCODE/);

  assert.throws(() => buildEnvUpdateScript('/opt/donote-sync', { 'bad-key': '1' }), /非法的环境变量名/);
});

test('transformComposeForHttps: 启用被注释的 caddy 块并收窄 4318 端口', () => {
  const sample = `services:
  donote-sync:
    ports:
      - "4318:4318"
  # caddy:
  #   image: caddy:2-alpine
  #   container_name: donote-caddy
  #   ports:
  #     - "80:80"
  #   volumes:
  #     - ./site:/srv/donote-site:ro
  #     - ./web-app:/srv/donote-web:ro
`;
  const out = transformComposeForHttps(sample, { hideBarePort: true });
  assert.match(out, /^  caddy:\s*$/m);
  assert.match(out, /^    image: caddy:2-alpine$/m);
  assert.match(out, /\.\/dl:\/srv\/donote-dl:ro/);
  assert.match(out, /"127\.0\.0\.1:4318:4318"/);
  assert.doesNotMatch(out, /-\s*"4318:4318"/);

  // 若远端 compose 缺少 caddy 块，自动从 fallback 补齐
  const bare = `services:\n  donote-sync:\n    ports:\n      - "4318:4318"\n`;
  const merged = transformComposeForHttps(bare, { hideBarePort: true, fallbackCompose: sample });
  assert.match(merged, /^  caddy:\s*$/m);
  assert.match(merged, /"127\.0\.0\.1:4318:4318"/);
});

test('updateSiteConfigIcp & extractSiteConfigIcp: 防 $& 替换注入并支持公安备案', () => {
  const raw = `export const SITE_CONFIG = {\n  icpNumber: '',\n  mpsNumber: '',\n  mpsCode: ''\n};\n`;
  const updated = updateSiteConfigIcp(raw, {
    icpNumber: '沪ICP备2026000001号-1',
    mpsNumber: '沪公网安备 31010102000001号',
    mpsCode: '31010102000001'
  });
  const parsed = extractSiteConfigIcp(updated);
  assert.equal(parsed.icpNumber, '沪ICP备2026000001号-1');
  assert.equal(parsed.mpsNumber, '沪公网安备 31010102000001号');
  assert.equal(parsed.mpsCode, '31010102000001');

  // 特殊替换符号 $& 不应被错误展开
  const tricky = updateSiteConfigIcp(raw, { icpNumber: "A$&B" });
  assert.equal(extractSiteConfigIcp(tricky).icpNumber, 'A$&B');
});

test('diffMaskedEnv: 高敏字段自动脱敏且准确标记变更行', () => {
  const cur = 'DONOTE_SYNC_TOKEN=abcdef1234567890abcdef1234567890\nDONOTE_SYNC_CORS_ORIGINS=https://app.donote.top\n';
  const bak = 'DONOTE_SYNC_TOKEN=abcdef1234567890abcdef1234567890\nDONOTE_SYNC_CORS_ORIGINS=https://app.donote.top,http://127.0.0.1:4174\n';
  const rows = diffMaskedEnv(cur, bak);
  const tokRow = rows.find((r) => r.key === 'DONOTE_SYNC_TOKEN');
  assert.ok(tokRow);
  assert.equal(tokRow.changed, false);
  assert.doesNotMatch(tokRow.current, /1234567890abcdef/);
  assert.match(tokRow.current, /^abcdef\.\.\.7890/);
  const corsRow = rows.find((r) => r.key === 'DONOTE_SYNC_CORS_ORIGINS');
  assert.equal(corsRow.changed, true);
});

test('computeBackendSyncDiff: 准确识别修改与缺失文件', () => {
  const diff = computeBackendSyncDiff(
    { 'server.mjs': 'aaaa11112222', 'Caddyfile': 'bbbb11112222' },
    { 'server.mjs': 'aaaa11112222' }
  );
  assert.equal(diff.inSync, false);
  assert.equal(diff.diffs.length, 1);
  assert.equal(diff.diffs[0].file, 'Caddyfile');
  assert.equal(diff.diffs[0].status, 'missing-remote');
});

test('createWebAuthVerifier 单一真源校验: 与 computeWebAuthHash 严格匹配', () => {
  const hash = computeWebAuthHash('Tester', 'my-secret-passphrase');
  const verifier = createWebAuthVerifier('Tester', 'my-secret-passphrase');
  const [alg, saltHex, expectedHex] = verifier.split(':');
  assert.equal(alg, 'scrypt');
  const derived = crypto.scryptSync(hash, Buffer.from(saltHex, 'hex'), 32).toString('hex');
  assert.equal(derived, expectedHex);
});

test('evaluateDiskHealth & computeEffectiveWritableBytes: 对齐服务端 5 GiB 写入保护与 8 GiB 巡检预警', () => {
  const GiB = 1024 ** 3;
  assert.equal(evaluateDiskHealth(3 * GiB).status, 'error');
  assert.equal(evaluateDiskHealth(6.5 * GiB).status, 'warn');
  assert.equal(evaluateDiskHealth(12 * GiB).status, 'ok');
  assert.equal(MIN_FREE_DISK_BYTES, 5 * GiB);
  assert.equal(WARN_FREE_DISK_BYTES, 8 * GiB);

  // 配额剩余 5 GiB，物理盘剩余 12 GiB（减 5 GiB 保护 = 7 GiB），实际可写取较小值 5 GiB
  assert.equal(computeEffectiveWritableBytes(25 * GiB, 20 * GiB, 12 * GiB), 5 * GiB);
  // 配额剩余 10 GiB，物理盘仅剩 6 GiB（减 5 GiB 保护 = 1 GiB），实际可写仅 1 GiB
  assert.equal(computeEffectiveWritableBytes(25 * GiB, 15 * GiB, 6 * GiB), 1 * GiB);
  // 低于 5 GiB 保护线时可写为 0
  assert.equal(computeEffectiveWritableBytes(25 * GiB, 15 * GiB, 4 * GiB), 0);
});

test('maskSessionsForConsole: 过滤过期会话并严格脱敏 tokenHash', () => {
  const now = 1_800_000_000_000;
  const fullHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const list = maskSessionsForConsole({
    sessions: [
      { tokenHash: fullHash, username: 'alice', clientType: 'web', deviceName: 'Chrome', createdAt: now - 1000, lastSeenAt: now - 500, expiresAt: now + 60_000 },
      { tokenHash: 'ffffffffffffffffffffffffffffffff', username: 'old', clientType: 'desktop', deviceName: 'Expired', createdAt: now - 9000, lastSeenAt: now - 5000, expiresAt: now - 10 }
    ]
  }, now);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, '0123456789ab');
  assert.equal('tokenHash' in list[0], false, '绝不可暴露完整 tokenHash');
  assert.equal(list[0].deviceName, 'Chrome');
});

test('selectBackupsToPrune: 按时间降序保留最新 N 份回滚备份', () => {
  const baks = [
    { name: '.env.bak.1', mtime: '2026-12-15T00:00:00Z' },
    { name: '.env.bak.4', mtime: '2026-12-18T00:00:00Z' },
    { name: '.env.bak.2', mtime: '2026-12-16T00:00:00Z' },
    { name: '.env.bak.5', mtime: '2026-12-18T12:00:00Z' },
    { name: '.env.bak.3', mtime: '2026-12-17T00:00:00Z' }
  ];
  const pruned = selectBackupsToPrune(baks, 3);
  assert.deepEqual(pruned.map((x) => x.name), ['.env.bak.2', '.env.bak.1']);
});
