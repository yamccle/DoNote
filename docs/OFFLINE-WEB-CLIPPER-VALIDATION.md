<!--
[INPUT]: r189 签名包、本地 Apple 184+ 与隔离采集回归输出
[OUTPUT]: Windows 本机验收记录与待 Mac 验证的项目
[POS]: Windows docs 与跨端离线收藏交接
[PROTOCOL]: 与根目录 HANDOVER_LOG.md 一并维护，区分 Windows 验收和 Mac 待验项目
-->

### 2026-12-18 Windows r189 本机验收

- 从本地标签 `r189` 的 `159c170` 构建，版本 `26.1218.004`。发布记录提交 `90cb7e9`。仅本机交付，运行依赖沿用 r122。
- 复核修复了重复图片占用多个 URL、补图全失败时仍重写附件、浏览器兜底丢失静态配图、v1 追加 PDF 破坏旧契约的问题。Apple 增加容量边界、异常键与 KaTeX 用例，按文件隔离快照和正文，读取图片时检查完整摘要。
- 正式 tools/release.ps1 门禁通过，包括 1030 MiB PDF、研究工坊、备份恢复、升级、回滚、安装器。另跑静态门禁、合成动态 DOM 和 PDF 探针、离线 v2、桌面壳层、双端协议回归。构建完成后将版号、校验和与当前状态写入发布文档并重跑一致性检查。
- 增量包共 15 项，恰为升级前本机相对完整包的所有差异。覆盖后从 H:/DoNote/workspace 和 ai-bridge/workers 加载实际安装文件，在隔离 Edge 中断网复跑离线专项，样本正文和快照分别解码 5/5 张。程序备份位于 H:/DoNote-Backups/update-20261218-150756-4ee012/Program。
- 官方公钥验签通过。完整包 SHA-256 为 `ed224e0d3328a77068b45461e1efb0234794b59557b49edba1799a6d5a5d6138`。两个磁盘的五项产物 SHA-256 一致。Apple 仅做语法与工程文件静态核对，尚未用 Swift 工具链验证。

### [2026-12-18 14:34] 开发阶段首次回归记录（基于 r188，早于本机升级）

- **操作人 / 环境**  Codex，Windows、Node 26.13.1、.NET Framework C# 5、Edge 与 WebView2。H 盘 NTFS 构建，I 盘权威源码按文件核对。
- **变更基准**  Windows r188 / 26.1218.003 / bdfe25a。Apple 工作区 HEAD eb4fd0f，保留 183/184 和语义色未提交改动。未发版、未提交、未操作服务端，运行依赖仍为 r122。
- **核心改动**
  - Windows work/desktop 下的 web-fetch.mjs、site-adapters.mjs、Program.cs、WebCaptureStage.cs、WebCaptureHost.cs、WebPageWindow.cs、desktop-settings.html/js、build.ps1 实现静态采集、按正文挑图、三种 Referer、隔离目录、进度和取消、浏览器兜底、独立登录与 PDF 打印。
  - Windows work/analog-notes/public 下的 notebook.html、web-capture-media.js、web-capture.js、web-library.js、web-reader.js/css、library-gallery.js、core.js、notebook-v2.js、i18n-dict-settings.js 负责内容寻址、公式、画质、正文与沙盒快照、封面、补图、旧笔记升级及 PDF 入口。Windows 补图由用户点击触发，避免后台自动访问历史来源。
  - Windows tools/tests 下的 test-web-capture-v2.mjs、WebCaptureProbe.cs、test-desktop-host.ps1、workspace-excerpts.mjs 覆盖隔离回归，并补齐宿主探针漏编的 OnlineUpdateFeed.cs。三个相关目录均更新 AGENTS.md。
  - Apple DoNoteModels.swift、DoNoteAttachmentVisibility.swift、DoNoteWebArticle.swift、WebArticleCaptureService.swift、WebArchiveHTML.swift、WebAssetDownloader.swift、WebArticleSchemaV2Tests.swift 负责 v1/v2 兼容、附件分流、媒体管道与单元测试。ImageIO 没有 WebP 编码器时回退 PNG 或 JPEG。
  - Apple AppViewModel+Features.swift、AppViewModel+WebArchive.swift、RootWorkspaceView.swift、WorkflowAndLibraryViews.swift、HybridAndMediaReaders.swift、OfflineWebArticleReaderView.swift、RecordDetailWorkspaceView.swift 和 project.pbxproj 已接入本机附件仓、待同步队列、极速模式、历史 NOTE 原位升级、WKURLSchemeHandler 和 PDF 精读。同步更新各模块 AGENTS.md。
- **验证证据**
  - Windows 实际构建入口为 node work/analog-notes/scripts/build-desktop-workspace.mjs outputs/web-v2-qa --version 26.1218.003。静态门禁 PASS，237 个文件、125 个经典脚本和 36 个 ES 模块。Windows 26 个源码、测试及目录索引文件在 H/I 两份工作区的 SHA-256 一致。
  - Windows tools/tests 的 21 个 test-*.mjs 入口分别取得通过结果。test-workspace 使用 105 MiB 合成 PDF。test-research-studio 首次在固定 120ms 后检查新来源时失败，单独复跑及最终回归均通过。test-real-pdf 使用 15 页技术论文，首次可读 1044ms，末页 504ms。4 个 test-*.ps1 及 test-translation-acceleration.py 均通过。安装升级测试使用合成包和既有 r187 至 r188 产物。
  - 离线 Edge 测试含 30 张不同配图、33 个同图引用、800×6000 实图转码、v1、SVG/TeX、只补缺失 URL、清除旧密文引用、单文件内联、PDF 伴随附件、备份重建附件 ID。真实 WebView2 探针验证动态 DOM、图片响应、PDF 原生输出。W3C 页面自动回退后 27 个图片位置对应 13 份资源，缺失 0。公开 CSDN 64QAM 相关样本用系统 HTTP 取得页面及 5 张正文图后离线回放，正文与快照各解码 5 张。直接 WebView2 采集曾收到 HTTP 521，未通过该站全流程验收。
  - Apple 的 14 个 Swift 文件通过 Tree-sitter 语法解析，最长 797 行。OpenStep 解析验证新增两个 App 文件各进入主 target 一次。Apple 测试夹具的附件和元数据通过 Windows 校验，WK 内嵌脚本在离线 Edge 用 Apple 内置 KaTeX 验证了公式、只读协议地址和危险属性清理。以上未执行 Swift 类型检查或真正的 WKWebView。
- **遗留与交接给下一棒**
  - 在 Mac APFS 工作副本的 apps/apple/Packages/DoNoteCore 运行 swift test。之后从 apps/apple 运行 xcodebuild -project DoNote.xcodeproj -scheme DoNote -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build。检查保留的 183/184 变更，避免任何工作区还原操作。
  - 实测真实微信含 SVG 与 30 图长文、CSDN 站点、需要登录的页面、清除登录态、夜间阅读及断网单文件。使用隔离环境做 Windows 与 iPad 双向加密同步、历史微信升级、补图、备份恢复、PDF 手写和离线回读。未执行线上联调。
  - 本文为阶段记录。验证通过后再按根目录模板登记，不能以本文件替代验收。
