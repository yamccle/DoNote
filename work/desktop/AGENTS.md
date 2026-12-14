# DoNote Windows 桌面端

> L2 | 项目规则来自工作区 AGENTS.md。

## 构建与更新

- `build.ps1` 构建桌面宿主和工作台，并写入发布清单。
- `stage-runtime.ps1` 按运行依赖锁定文件核验旧包，只提取发布所需依赖。
- `make-update-patch.ps1` 比较两个完整清单，生成已验证的增量 ZIP。
- `UpdatePackage.cs` 校验包内容、版本和基础版本。保护资料与模型路径。
- `OnlineUpdatePlan.cs` 计算从本机到最新正式版的更新路径。按总下载量比较增量包和完整包。
- `LocalUpdate.cs` 查询 GitHub Releases，并发重试并经 `UpdateSignature.cs` 强制核验 `DoNote-*-release.json` 的 RSA-2048 数字签名（严格区分网络故障与签名非法），执行安装目录写权限与磁盘空间预检，支持 HTTP Range 断点续传与流停滞重试下载并校验 SHA-256，完成后启动独立更新器。
- `UpdateSignature.cs` 内嵌官方 RSA-2048 公钥，对在线发行清单执行 `RSA-SHA256` 非对称签名验签，拦截未签名、哈希被篡改或伪造密钥的更新源。
- `UpdateHost.cs` 持有单实例锁逐包安装（抗文件锁退避重试、自动清除只读属性、备份目录安全降级、多步链共享备份与日志落盘）。单步失败时回退该步，安装结束后重新打开 DoNote。
- `SetupPackage.cs` 读取 `DNSETUP1` 自解压尾部并流式校验内嵌完整包，执行用户级安装/覆盖升级、写出纯卸载器、创建快捷方式、注册 `HKCU` 卸载项以及默认保留 `Data`/`models` 的安全卸载。
- `SetupHost.cs` 提供中文用户级安装向导与安全卸载 WinForms 界面，同时支持 `--verify-only`、`--silent`、`--uninstall` 命令行模式。
- `make-installer.ps1` 编译 `SetupHost.cs` + `SetupPackage.cs` + `UpdatePackage.cs` 为纯壳，流式拼接便携完整包与 `DNSETUP1` 校验尾，生成并自检 `DoNote-Setup-x64-*.exe`。
- `Program.cs` 为已验证来源的工作台消息选择 Windows 宿主服务，捕获消息循环异常并支持 WebView2 渲染进程崩溃自动退避恢复。
- `DesktopDiagnostics.cs` 安装宿主全局异常钩子并将崩溃与审计日志写入 `%LOCALAPPDATA%\DoNote\logs`，同时提供公网 IP 分类与真实 DNS 解析防 SSRF 校验。
- `WebPageWindow.cs` 承载受限外部网页阅读窗口，在打开与每次资源请求前执行真实 DNS 公网地址核验并禁止下载与存储持久化。

## 云备份

- `LargeBackup.cs` 写入本机备份，并把已完成的快照交给云备份。
- `CloudBackup.cs` 绑定系统选取的同步目录，保存 Windows 用户加密设置及保留份数策略，并在新快照上传完成后触发旧快照清理。
- `CloudBackupTransport.cs` 传输版本化 ZIP 和完成标记，按先删标记再删归档顺序清理超限旧快照，验证下载后解包。

## 文件夹对齐

- `FolderSync.cs` 记住云盘客户端已经在同步的文件夹，监视 `DoNote` 子目录的外部增删改，预先标记本机写入抑制自回声，并按块读写记录与附件。云盘客户端负责外网传输。
- `folder-sync-merge.js` 按更新时间比较记录和删除标记，不读写磁盘。
- `folder-sync.js` 在设置页选择文件夹后对齐记录目录。本机已有的附件写回文件夹。打开某一份时再读取那一份，对齐时不把缺的附件拉进本机。

## 开场动画

- `Program.cs` 读取当前资料目录的开场设置。WebView2 开始播放后，宿主隐藏标题栏。播放退出、页面切换或超时后，宿主恢复标题栏。
- `startup-splash.js` 在画布上绘制约 2.5 秒的运笔和光迹，并提供 `registerExternalStyle` / `unregisterExternalStyle` 供外置皮肤包动态注册开场主题。它通过 `startup-splash-enter` 和 `startup-splash-exit` 通知宿主。
- `startup-splash.css` 保持画布宽高比，并使用工作台主题色铺满窗口。
- `startup-wordmark.js` 提供由签名照描摹的矢量轮廓。
- `build.ps1` 将开场脚本、样式和画面放入安装包的 `workspace` 目录。
- `开始使用.md` 记录云盘文件夹对齐、开场设置、键盘操作和减少动态效果的行为。

## 设置中心与网页收藏

- `ThemePackHost.cs` 与 `ThemePackSync.cs` 将受更新器保护的 `Data\themes\` 映射为只读虚拟主机 `https://themes.yams-one.example`，负责首启示范皮肤释放（`.seeded.json`）、`theme.json`（Schema v1）与离线 CSS 严格校验、`scriptsSha256` 哈希计算、原子替换导入与一键导出 `.dntheme`、64KB 防抖 `FileSystemWatcher` 热重载，以及私有云跨设备皮肤包去重同步（`donote-themes-v1`）与强制 SHA-256 校验的社区静态索引下载；`WindowChrome.cs` 配套支持任意皮肤包通用的四色标题栏同步协议。
- `desktop-settings.html`、`desktop-settings.js`、`desktop-settings.css`、`desktop-ai-hub.js`、`AiModelServices.cs`、`AiPortableVault.cs`、`AiChatProxy.cs`、`desktop-translation.js`、`TranslationProviders.cs`、`DocumentTranslation.cs` 与 `WindowChrome.cs` 提供「通用 · 外观与阅读（含明暗/密度/色彩方案/外置热更新皮肤包） · AI 模型 · 翻译与语音 · 多端协同 · 存储与更新」六栏设置中心（支持带清空键与 `data-search-hidden` 保护的全局设置检索），将「文献与划词翻译设置」与「AI 大模型服务商中心」正交解耦；所有明文 API Key 由宿主侧 DPAPI 或便携主口令（`AiPortableVault.cs`，`PBKDF2 + AES-256-CBC + HMAC-SHA256` 加密 `Data\ai-hub-portable.json`，支持密码备注、每机 `%LOCALAPPDATA%\DoNote\portable-vault\` DPAPI 信任缓存免重输，以及仅清空 API 配置的安全重置）保管，并经 `AiChatProxy.cs`（`donote-ai-chat`）代理 SSE 流式对话，永不向 WebView2 渲染进程暴露明文密钥。
- `pdf_gguf_translation.py`、`pdfmathtranslate.py`、`bilingual-book-worker.py` 与 `enable-vulkan-gpu.ps1` 实现文献翻译多引擎加速与学科术语表直通：可选 `vulkan-dependencies` + GPU 自适应（`llama_supports_gpu_offload`）+ `n_batch=512`、极速轻模型级联与 GGUF `@@id@@` 流式多段批译、OpenAI-Compatible 并发池、百度 QPS 自适应并发 / 微软批量专用翻译 API、原生 C++ 字库子集化，以及跨划词、整页与排版模式的保公式学科术语表注入与预对齐。
- `MinerUReflow.cs`、`mineru-reflow.py` 与 `pdf_font_decoder.py` 构成混合矢量护航智能排版引擎：基于常驻 ONNX `DocLayout-YOLO` 与分栏优先递归 XY-Cut 算法精准识别行间公式、图表与多栏阅读序，解码 PostScript `/Differences`、Advent 3B2 自定义数学编码及 Wingdings/Symbol 私用区码位，消除学术文献智能排版乱码。
- `web-fetch.mjs` 执行公网 IP 校验防 SSRF（默认拦截系统代理 Fake-IP 而不向第三方 DoH 泄露域名），复用 TLS Keep-Alive 连接与 `gzip/deflate/br` 流式限额解压，单进程 8 路并发限时抓取网页正文与配图样式。

## 云端备份

- `desktop-large-backup.js` 为本地备份和云端快照暂存复用按块写入。
- `desktop-cloud-backup.js` 配置备份目标与保留版本数并显示传输进度（仅在实际上传/下载快照传输期间接入后台任务中心，纯查看设置或刷新列表不产生常驻任务）。下载完成后使用原有文件夹恢复。

[PROTOCOL]: Update this header on change, then check AGENTS.md
