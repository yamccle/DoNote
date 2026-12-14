# DoNote 快速掌握

> 原文写于 2026-12-03（r153 之后、目录迁移之后）。目标读者：接手维护的新 AI / 新维护者。读完这份能独立完成「改代码 → 自检 → 发布 → 热更新」全流程。细节以 `AGENTS.md`、`docs/HANDOFF.md`、`docs/releases/README.md` 为准。

## 1 · 一页速览

| 项 | 值 |
| --- | --- |
| 产品 | DoNote：本地优先的跨学科知识精读、文献管理与课题研究工作台 |
| 技术栈 | C# 5 WinForms 宿主 + WebView2 + 原生 JS（无框架）+ 内嵌 Python 3.12 |
| 仓库根 | `H:\WorkSpace\DoNote_work` |
| GitHub | `https://github.com/yamccle/DoNote`（public，只含源码） |
| 开发分支 | `work/r142-installer`（推送目标为 `origin/main`） |
| 最新发布 | **r153 / 26.1153.0099**（仅增量补丁）；上一完整版 r150 |
| 运行依赖锁 | r122 / 26.1121.0068（`docs/releases/runtime-lock.json`，不可改） |
| 本机安装目录 | `H:\DoNote`（已热更到 r153） |
| 签名私钥 | `H:\WorkSpace\.donote-signing\release-signing-private.xml`（仓库外，git 之外） |
| 工作树要求 | 必须干净；脏树会被 `release.ps1` 拒绝 |

## 2 · 目录地图

| 路径 | 职责 |
| --- | --- |
| `work/desktop/` | Windows 宿主（C#）、更新器、安装器、构建/打包脚本、AI 服务商中心宿主代理 |
| `work/analog-notes/public/` | 工作台前端全部源码（编辑器、PDF、PPT、视频、研究工坊、AI 侧栏） |
| `work/analog-notes/scripts/` | `build-desktop-workspace.mjs`（桌面分文件构建）、`build-offline.mjs`（便携单文件） |
| `work/ai-bridge/` | 外部助手 MCP、本机授权、多端同步服务（`/api/sync/v1`） |
| `work/video-runtime-build/` | 视频识别/翻译运行依赖源码（构建期资源，不进发布包） |
| `tools/release.ps1` | 正式发布入口：干净提交构建 + 全套门禁 + 三件套产物 + RSA 签名 |
| `tools/tests/` | 发布回归与门禁（见第 8 节） |
| `docs/releases/` | 发布手册、运行依赖锁、发布记录 |
| `outputs/` | 历史发布产物（r150–r153 等；git 之外） |
| `H:\WorkSpace\.donote-signing\` | 签名私钥与公钥（仓库外） |

2026-12-03 迁移说明：仓库从 `H:\WorkSpace\Codex\2026-11-03\sites-plugin-sites-openai-curated-remote-2` 移到现位置；原独立工作树已删除，开发直接在 `H:\WorkSpace\DoNote_work` 的 `work/r142-installer` 分支进行，本地 `main` 已对齐 `origin/main`。

## 3 · 本机工具链

PATH 里默认没有，需要显式引用：

```powershell
$git   = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\ucrt64\bin\git.exe"
$gitCmd= "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd"
$pwsh7 = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe"
$nodeBin="$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
$csc   = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$edge  = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
```

`release.ps1` 要求 PowerShell 7、git 在 PATH、node 在 PATH：

```powershell
$env:PATH = "$gitCmd;...\git\ucrt64\bin;$nodeBin;$env:PATH"
& $pwsh7 -File tools/release.ps1 -Revision r154 -Version 26.1154.0100 `
  -RuntimeArchive .\outputs\DoNote-Windows-x64-2026-11-21-r122-交互优化.zip `
  -PreviousReleaseZip .\outputs\r153\DoNote-Windows-x64-r153.zip `
  -OutputDirectory .\outputs
```

C# 宿主是 **C# 5 语法**，用 `csc` 编译，无 NuGet。源码清单是显式的：**新增 .cs 文件必须同时加入 `work/desktop/build.ps1` 与 `tools/tests/test-desktop-host.ps1` 的编译列表**（r152 新增 `AiReasoning.cs` 即如此）。

## 4 · 改完代码怎么验证

快速自检：

1. C# 改动：按 `build.ps1` 的 csc 命令重编 `DoNote.exe`（参考 `test-desktop-host.ps1` 的清单）。
2. 前端改动：`node work/analog-notes/scripts/build-desktop-workspace.mjs <stage>/workspace`，再在浏览器测试里指向该目录。
3. 有行为变化：跑相关测试；发版前 `release.ps1` 会自动跑全部门禁。

注意：轻量构建（`build-desktop-workspace.mjs`）**不注入 CSP 与桌面脚本**；完整构建由 `build.ps1` 在 `index.html` 里插入 CSP、内联 `desktop-settings.html` 并补 `<script>` 标签。用轻量目录跑浏览器测试时，手动补 `desktop/analog-flashcard.png` 可避免一个 404 控制台错误。

## 5 · 发布流程（六步）

1. **提交**：功能修复提交到 `work/r142-installer`，工作树干净。
2. **构建**：运行 `tools/release.ps1`，参数见第 3 节；自动跑全部门禁，产出 `outputs/rN/` 三件套 + 发布记录 + `SHA256SUMS.txt`。
3. **打标签**：`git tag -a rN -m 'DoNote rN (版本号) — 摘要' <构建记录的 sourceCommit>`。
4. **回写文档**（三处必须一致，门禁会查）：
   - `docs/releases/runtime-lock.json` 的 `latestRelease`
   - `docs/releases/README.md` 发布记录表首行 + 下一版命令示例
   - `docs/HANDOFF.md` 的「最新发布」与「近期改动」表
5. **推送**：`git push origin work/r142-installer:main`，再 `git push origin rN`。
6. **GitHub 发布**（仅上传增量补丁）：
   ```powershell
   gh release create rN --repo yamccle/DoNote --title "DoNote rN · 版本号" `
     --notes-file <说明.md> --latest `
     "DoNote-Update-<上一版版本号>-to-rN.zip" "DoNote-rN-release.json" "SHA256SUMS.txt"
   ```
   之后下载补丁复算 SHA-256，与发布记录比对；确认 `gh api repos/yamccle/DoNote/releases/latest` 指向 rN。

常见坑：发布一致性门禁会核对三处文档，漏改 `HANDOFF.md` 会直接失败（r153 首次构建即如此）；`gh` 的 `make_latest` 在 `gh release create --latest` 下正常，裸 API 上传时会要求字符串 `"true"`；大文件上传用 `--upload-file`，不要 `--data-binary`。

## 6 · 本机热更新（不等正式包）

适用：只改前端与/或宿主 exe，希望本机 `H:\DoNote` 立即生效。

1. 确认 `H:\DoNote` 未运行（`tasklist | findstr DoNote`）。
2. 备份：`H:\DoNote\.hotupdate-backup-<时间戳>\` 下保存将被替换的文件。
3. 替换：宿主 `DoNote.exe`（重编）+ 改动的 `workspace/*`（前端文件与 `index.html`）。
4. **绝不触碰** `Data/`、`models/`、`video-runtime/`、`release-manifest.json`。
5. 逐文件 SHA-256 校验；重启 DoNote 生效。

热更新与正式发布是两条线：热更新只服务本机，GitHub 增量包服务所有用户。两者都要做时，先热更新验证，再发版。

## 7 · 签名私钥与安全红线

- 私钥位置：`H:\WorkSpace\.donote-signing\release-signing-private.xml`；`release.ps1` 默认读 `仓库父目录/.donote-signing/`，可用环境变量 `DONOTE_RELEASE_SIGNING_KEY` 覆盖。
- 宿主内嵌公钥（`work/desktop/UpdateSignature.cs`）强制验签。私钥丢失 = 老用户无法在线升级，只能手动装完整包。
- 私钥**严禁**复制进仓库、提交、粘贴到任何外部服务。仓库 `.gitignore` 已忽略 `.donote-signing`，但优先放仓库外。
- GitHub token（`gh auth`）泄露需立即吊销。

## 8 · 测试与门禁（`tools/tests/`）

`release.ps1` 自动执行的关键门禁：

| 脚本 | 覆盖 |
| --- | --- |
| `test-static-gate.mjs` | ≤800 行、GEB L3 契约头、CSS ≥12px、ESLint no-undef、TS allowJs |
| `test-release-consistency.mjs` | 锁文件 / 发布记录 / HANDOFF 版本一致 |
| `test-workspace.mjs` | 工作台与阅读器全流程（约 1 GiB 合成 PDF） |
| `test-desktop-host.ps1` | 全量宿主 C# 编译、崩溃日志、SSRF 拦截 |
| `test-cloud-backup.mjs` | 云备份往返与保留份数 |
| `test-translation-acceleration.py` | 翻译加速与并发 |
| `test-research-studio.mjs` | 研究工坊：检索、三态引文核验、回答卡、查看器、MCP 权限 |
| `repro-highlight.mjs` | 真实 PDF 引文句子高亮与返回清除 |
| `test-md-preview.mjs` | Markdown 预览：目录/锚点跳转、表格、脚注、KaTeX、编辑保存 |
| `test-reasoning.mjs` | 思考档位→请求参数映射 + `reasoning_content` 流式捕获 |
| `test-browser-audit.mjs` | 严格 CSP、万级 DOM 检索、草稿恢复 |
| `test-sync-and-crdt.mjs` | CRDT 合并与账号隔离 |
| `test-folder-sync-merge.mjs` | 云盘文件夹对齐合并规则 |
| `test-release-update.ps1` / `test-update-chain.ps1` / `test-setup-installer.ps1` | 更新覆盖与回退、多步链、安装器 |

增量功能必须同步补测试，并把新脚本挂进 `release.ps1`（r152 的 `test-reasoning.mjs` 即如此）。

## 9 · 关键子系统速查

**研究工坊（r146–r149）**
- 入口：顶栏 / 侧轨 / 资料库 / 阅读器；`research-studio.js` 会话编排，`-composer.js` 布局与输入，`-inspector.js` 查看器，`-card.js` 回答卡。
- 证据只锚定文章原文，笔记不进证据池；未选来源时全库检索并推荐最多 4 份。
- 点击 `[E#]` 打开原文预览并高亮命中句，返回时清除。

**AI 多模型与思考强度（r152）**
- 宿主：`AiModelServices.cs`（DPAPI 加密的服务商/场景/默认档位）、`AiChatProxy.cs`（密钥代持 + SSE 转发 + `reasoning_content` 捕获）、`AiReasoning.cs`（档位适配）。
- 档位 `fast / balanced / deep` 按服务商翻译：DeepSeek/SiliconFlow/Kimi 换深度模型、OpenAI 用 `reasoning_effort`、通义用 `enable_thinking`、不支持则置灰。
- 前端：`reader-ai.js` 流式解析与 `requestAiChatStream`、`desktop-ai-hub.js` 设置中心、`research-studio-composer.js` 模型下拉与档位控件；思考过程折叠渲染在回答卡与 PDF 侧栏。
- 明文 API Key 永不出宿主进程。

**Markdown 预览（r150、r153）**
- `md-preview.js`：markdown-it + 脚注 + 任务列表 + highlight.js + KaTeX，全屏两栏、编辑保存回附件。
- r153 修复：文档自带目录的锚点按「链接文字」重映射到标题 id；所有内部 `#锚点` 绑定 `scrollIntoView`（中文 fragment 的默认锚点导航在嵌套滚动容器里失效）。

**查看器（r151）**
- 标签式原文查看，PPT 渲染幻灯片并支持翻页/页码跳转，笔记以 Markdown 渲染。

## 10 · 硬性约定速查

- WebView2 来源必须是 `https://yams-one.example`，否则既有 IndexedDB 打不开。
- 宿主与更新器共用互斥锁 `YamsOne.Desktop`。
- 发布包不含 `Data/`、`models/`（仅空目录占位）；更新器保护用户资料与模型。
- `work/desktop/*.ps1` 必须 UTF-8 **带 BOM**（PowerShell 5.1 读无 BOM 会乱码中文路径）。
- ZIP 必须用正斜杠条目（`package-release.ps1`），`Compress-Archive` 会写反斜杠导致更新器找不到文件。
- 语音模型下载默认 `hf-mirror.com`（`DONOTE_HF_ENDPOINT` 可覆盖）；缓存 `%USERPROFILE%\.cache\huggingface`。
- 不要改 `outputs/`、`work/*-stage*` 的历史产物；不要提交 `Data/`、`models/`。
- 前端文件改动遵守 GEB：三层 CLAUDE/AGENTS 文档与 L3 `[INPUT]/[OUTPUT]/[POS]` 头同步更新。

## 11 · 常见故障排查

| 现象 | 排查 |
| --- | --- |
| 构建第一步就失败 | 工作树脏；先提交或丢弃改动 |
| 「未找到发布签名私钥」 | 检查 `H:\WorkSpace\.donote-signing\` 或 `DONOTE_RELEASE_SIGNING_KEY` |
| 发布一致性失败 | 三处文档的修订号/版本号不一致 |
| 浏览器测试 404 控制台错误 | 轻量构建缺 `analog-flashcard.png`，手动补 |
| 在线更新失败 | 资产命名/版本号不匹配；`latest` 标记；SHA-256 不符 |
| 前端改动不生效 | 未重建 `workspace` 或未替换 `H:\DoNote\workspace` 下文件 |

## 12 · 已知缺口与下一步

1. 多端同步：配对已改为「云盘文件夹对齐」，定位实验性；云端备份仍是独立快照，未做两台电脑真机对齐。
2. 发布收尾四步（tag / 回写文档 / 推送 / GitHub）仍靠手工，可自动化进 `release.ps1`。
3. 本地翻译 GGUF 缺内置下载器（当前依赖 9 GB 模型包或手动下载）。
4. 模型包（9.25 GB）建议放对象存储/网盘并做国内镜像。
5. 用户明确说过：**不需要**把发布包复制/分卷到 `OUT/`。
