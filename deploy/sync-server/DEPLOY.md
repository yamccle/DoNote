# DoNote 私有云同步服务端部署指南（自建 Linux / 阿里云 ECS）

**现有上海生产实例已完成 SQLite 迁移。请先读 [维护和恢复记录](../../docs/阿里云服务器维护-2026-12-17.md)。下方旧版初始化步骤不得用于已有实例，会覆盖配置与登录凭证。** Apple 181 要求直接使用有效 HTTPS 地址。不要在公网 HTTP 连接中传输凭据。

## 新实例与离线迁移

Docker 构建需包含 `state-store.mjs`。对旧库做完整备份并确认无写入后，使用新的服务镜像在独立副本执行 `node state-store.mjs import`，验证导出内容和附件，再在维护窗口对停写后的正式索引执行相同步骤。工具拒绝覆盖已有 SQLite 文件。将 `DONOTE_REQUIRE_SQLITE=1` 放入迁移后的环境配置，保留保护标记。启用定时器前先创建仅管理员可读的 backups 目录并验证主机路径。默认 JSON 新实例需在空数据目录启动，之后再安排离线导入。

## 历史直连部署说明（仅供识别已有配置）

### 1. 在阿里云安全组临时放行 `4318` 端口
进入阿里云控制台 → `donote-sync` →「安全组 → 配置规则 → 手动添加」：
- 协议类型：`自定义 TCP`
- 端口范围：`4318/4318`
- 授权对象：`0.0.0.0/0`（备完案切 HTTPS 后可删除此条，只留 80/443）

### 2. 把本目录上传到服务器并一键启动
在 Windows PowerShell 执行（将 `deploy/sync-server` 传到服务器 `/opt/donote-sync`）：
```powershell
scp -r .\deploy\sync-server root@YOUR_SERVER_IP:/opt/donote-sync
```

然后 SSH 登录服务器（或点阿里云控制台的「远程连接」）：
```bash
cd /opt/donote-sync
# 生成高强度 64 位随机访问令牌并写入 .env（记下这串 Token，填入 DoNote 设置页！）
echo "DONOTE_SYNC_TOKEN=$(openssl rand -hex 32)" > .env
cat .env
# 启动 Docker 容器
docker compose up -d --build
# 验证健康检查
curl http://127.0.0.1:4318/health
```

### 3. 在 DoNote 桌面端「设置 → 多端协同」填入
- **服务器地址**：`http://YOUR_SERVER_IP:4318`
- **访问令牌**：填入上面 `cat .env` 显示的 64 位随机字符串
- **端到端加密口令（E2EE）**：自定义一个你记得住的强口令（本机 AES-256-GCM 加密，服务器仅存密文）
- 点「保存配置」→「测试连接」→「立即同步」！

---

## 阶段 B：`donote.top` 备案通过后（1 分钟切换全自动免费 HTTPS）

1. 编辑 `/opt/donote-sync/docker-compose.yml`：
   - 取消 `caddy:` 整段注释；
   - 把 `donote-sync` 的 `"4318:4318"` 改为 `"127.0.0.1:4318:4318"`。
2. 执行：
   ```bash
   cd /opt/donote-sync && docker compose up -d
   ```
3. Caddy 会自动为 **`https://sync.donote.top`** 签发并永久自动续期免费 SSL 证书！
4. 在 DoNote（以及未来手机端）把服务器地址改成 **`https://sync.donote.top`** 即可，数据零迁移！
