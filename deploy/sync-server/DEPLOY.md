# DoNote 私有云同步服务端部署指南（阿里云 ECS `47.102.62.49`）

## 阶段 A：备案审核期间（今天就能立刻用起来）

### 1. 在阿里云安全组临时放行 `4318` 端口
进入阿里云控制台 → `donote-sync` →「安全组 → 配置规则 → 手动添加」：
- 协议类型：`自定义 TCP`
- 端口范围：`4318/4318`
- 授权对象：`0.0.0.0/0`（备完案切 HTTPS 后可删除此条，只留 80/443）

### 2. 把本目录上传到服务器并一键启动
在 Windows PowerShell 执行（将 `deploy/sync-server` 传到服务器 `/opt/donote-sync`）：
```powershell
scp -r H:\WorkSpace\DoNote_work\deploy\sync-server root@47.102.62.49:/opt/donote-sync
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
- **服务器地址**：`http://47.102.62.49:4318`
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
