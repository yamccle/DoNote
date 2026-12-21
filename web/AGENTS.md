# web/
> L2 | Parent: ../AGENTS.md

## 成员清单
- dev-server.mjs: 零依赖双端口本地预览服务（4173 预览 `site/` 官网，4174 预览 `app/` 零知识网页端并支持 SPA 回退）
- site/index.html: `donote.top` 个人静态学习博客（读咯学习笔记 + 靠边开源工具附栏，静态直出备案号，零表单交互；已按公安备案要求暂收 `app.donote.top` 入口）
- site/robots.txt: 公开博客爬虫协议（`Allow: /`）
- site/releases.json: 博客附栏版本元数据真源（由 `tools/sync-site-release.mjs` 与 `docs/releases/runtime-lock.json` 同步并受 `test-release-consistency.mjs` 强制校验）
- site/scripts/site-config.js: 博客站点级单一配置真源（域名、GitHub/Release 入口与 ICP/公安备案字段）
- site/scripts/main.js: 博客交互主控（明暗主题、笔记分类筛选、开源安装包 GitHub 弹窗与合规页脚渲染）
- site/styles/tokens.css: 站点设计令牌（明暗色板、字号与圆角）
- site/styles/site.css: 个人学习博客双栏响应式视觉样式
- dl/index.html: `dl.donote.top` 私有直连下载站入口（`noindex, nofollow`，仅凭提取码验证后动态列出并高速下载服务器安装包）
- dl/styles/dl.css: 私有下载站极简明暗双主题样式表（全站 `>= 12px` 字号门禁）
- dl/scripts/dl.js: 私有下载站前端脚本（调用 `/api/downloads/list` 与 `/api/downloads/ticket` 签发 60 分钟断点续传链接，支持 `?code=` 自动填入并立即清除地址栏参数）
- dl/robots.txt: 私有下载站防索引爬虫协议（`Disallow: /`）
- app/index.html: `app.donote.top` 零知识 PWA 入口（账号密码/令牌双模式解锁、三档语义色切换按钮、学者成长卡挂点与多标签工作台）
- app/robots.txt: 私有个人空间防索引爬虫协议（`Disallow: /`）
- app/manifest.webmanifest: PWA 清单（`standalone` 模式与图标定义）
- app/sw-dne2.js: 零知识 DNE2 音视频按块流式解密代理 Service Worker（拦截 `/__dne2_stream__/*` 返回 HTTP 206，不接触密钥与令牌）
- app/styles/app.css: 网页端明暗工作台核心样式（全站 `>= 12px` 字号门禁）
- app/styles/semantic-colors.css: 与 Windows/Apple 同源的三层语义色彩（9 类文件格式、6 类栏目、3 档色度）、学者成长卡与离线网页 v2 阅读器样式
- app/styles/controls.css: Uiverse × 数字纸墨控件补完样式（统一圆角/动效令牌、焦点环、按压手感、定制复选框、骨架屏、Spotlight 按键提示与减弱动效兜底）
- app/scripts/crypto.js: 浏览器端 WebCrypto 加解密内核（PBKDF2-HKDF-AES-256-GCM、DNE1/DNE2 密文头解析与 256 KiB 分块解密）
- app/scripts/sync-client.js: 私有云协议客户端（零知识登录、`metaEnvelope` 学者成长解码、`annotation-base-seq-v1` 409 合并重试、`413/507` 非重试限额拦截与 SSE 增量流）
- app/scripts/session-store.js: 3 小时会话存储、主题与三档语义色偏好、`409/413/507` 错误友好映射与学者成长汇总（零 DOM 耦合）
- app/scripts/blob-cache.js: IndexedDB 500 MiB LRU 附件缓存层（元数据与二进制分表存储，锁屏一键销毁）
- app/scripts/media-stream.js: DNE2 音视频 Service Worker 通道注册、保活、重绑与取消控制
- app/scripts/md-resources.js: 附件解密缓存、Markdown 内嵌图/内链解析、离线网页 Schema v2（`data-web-asset`）并发解密与全屏灯箱/新窗口导出
- app/scripts/att-preview.js: 防竞态附件预览统一调度层（DNE2 Range 探测、DNE1 大文件预警、PDF/PPTX/DNE2 音视频/Markdown/离线网页 HTML 预览）
- app/scripts/pdf-reader.js: 基于 `PDFDataRangeTransport` 的 DNE2 256 KiB 流式 PDF 阅读器
- app/scripts/pptx-reader.js: 懒加载同源 `@web-ppt/core` 的零知识 PPTX 阅读器
- app/scripts/ui-views.js: 纯渲染视图层（9 类文件语义色、学者成长卡、嵌套目录树、多标签、总览看板与隐藏 `webRole=asset` 内嵌配图的抽屉）
- app/scripts/doc-stage.js: 文档阅读与分屏 KaTeX 编辑器控制器，内置离线网页 Schema v2 纯净正文与沙盒快照切换、按空间/记录/令牌隔离的不可变快照自动保存与离开前草稿冲刷、基于 `accepted` 校验的版本冲突草稿留存，以及正文未改时逐字节保留桌面富文本 `bodyHtml`
- app/scripts/workspace-modals.js: Ctrl+K 聚光灯检索与云端空间/设备/能力状态弹窗
- app/scripts/app.js: 网页端主状态与交互协调入口（全部切页/新建/登出路径均先收口编辑会话并隔离草稿）

[PROTOCOL]: Update this header on change, then check ../AGENTS.md
