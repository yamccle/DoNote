# DoNote 真·离线网页收藏架构设计与实施总方案（v2）

> 文档状态：架构终稿（已完成代码级复核与 12 项隐蔽风险排查）  
> 适用范围：DoNote Windows 桌面端（`DoNote_work`）为主，兼顾 Apple 端（`Donote_mac`）双端协议对齐  
> 设计基线：`r188`（`26.1218.003`）  
> 核心定位：**交互吸收 Cubox / Readwise（双视图 + 站点规则 + 离线状态明示 + 一键剪藏），底座坚持 DoNote 本地优先 + E2EE 盲同步 + Schema v2 去重附件仓**

---

## 1. 现状诊断与核心痛点（代码级实查结论）

当前版本（`r188`）的网页收藏属于**“正文离线、配图与公式高概率静默丢失”的半离线状态**，存在 7 项已证实的代码级瓶颈：

1. **单图体积硬上限 240 KB**：`work/desktop/web-fetch.mjs`（L14）限定 `maxImageBytes = 240 * 1024`，`work/analog-notes/public/web-capture.js`（L10）限定 Base64 ≤ `327,680` 字符。模拟 IC 电路图、MATLAB 波形图、高清截图超限即被丢弃，且 `<img>` 节点直接从正文删除。
2. **24 张数量上限 + 全页头部盲截**：`web-fetch.mjs`（L224-232）从原始 HTML 头部按正则盲扫 `<img`，未优先正文容器，导致 CSDN/博客侧边栏头像和广告耗尽配额；且 `web-capture.js`（L150）在 `preloadedAssets` 为真值时跳过 `#js_content` 补抓逻辑。
3. **防盗链 `Referer` 头错配**：`web-fetch.mjs`（L138）对图片发送 `Referer: 图片CDN域名/` 而非文章源域名，导致 CSDN（`i-blog.csdnimg.cn`）、微信（`mmbiz.qpic.cn`）、知乎等图床返回 403。
4. **矢量图与数学公式全军覆没**：`web-fetch.mjs`（L21/L207）丢弃 `.svg`，`web-capture.js`（L34）丢弃非 XHTML 命名空间节点（`<svg>`、`<math>`）。微信公众号公式（内联 `<svg>`）与 CSDN/知乎公式（KaTeX/MathJax）大面积丢失。
5. **6.5 秒总预算 + 静默丢图无补救**：单图 3.2s、总计 6.5s 超时即中止；失败图片不保留原 URL，阅读器顶栏（`web-reader.js` L330）恒定显示「已保存到本机」，无状态区分、无补抓入口。
6. **画廊网页封面被代码短路**：`library-gallery.js`（L76-103）已实现 `webCoverImage()`，但 L204 写成 `if(!web&&file)galleryObserver.observe(cover);`，导致所有 `WEB` 卡片全部显示地球占位图标。
7. **Windows 与 Apple 双端协议分裂**：Windows 存为 `type: 'resource'` + `webArticle` + 2 份内联 Base64 HTML；Apple 端（`AppViewModel+Features.swift` L703-713）存为 `type: 'paper'`（阅读笔记）+ Markdown 外链图，未将图片离线落盘，导致跨端同步后表现割裂。

---

## 2. 总体架构与核心取舍（为何不照搬 Cubox 云端抓取）

```mermaid
flowchart TD
    U["用户粘贴链接 / 浏览器剪藏 / 登录窗采集"] --> E{"采集调度器"}
    E -->|"默认优先 (3-8s)"| L1["L1 静态引擎 web-fetch.mjs v2\n站点正文容器优先 · 三维 Referer 重试 · 懒加载全属性"]
    E -->|"403 / SPA / 缺图>30% 自动兜底"| L2["L2 隐藏 WebView2 引擎 WebCaptureHost.cs\n独立静音 Profile · 有界滚屏 · 响应拦截直取原图"]
    E -->|"需登录 / 校园网 IEEE"| L3["L3 交互式原网页窗口 WebPageWindow.cs\n登录后一键采集当前 DOM / PrintToPdfAsync"]

    L1 -->|"NDJSON 实时进度 + 原始二进制落盘"| ST["临时隔离目录\n%LOCALAPPDATA%/DoNote/Temp/web-capture/jobId"]
    L2 --> ST
    L3 --> ST

    ST -->|"虚拟主机 https://capture.yams-one.example\n流式读取 Blob（零大 JSON IPC）"| PROC["前端净化与分级保真层 web-capture.js\nSVG 安全净化 · KaTeX 离线化 · PNG/JPG 分级保真 · SHA-256 去重"]

    PROC --> DB[("IndexedDB 本地附件仓\nSchema v2: article + snapshot + webRole:asset + 可选 pdf")]
    DB -->|"现有 E2EE 增量去重同步"| SYNC["阿里云 ECS（盲存密文，零爬虫压力）"]
    SYNC --> APPLE["iPad / Mac 客户端\nWKURLSchemeHandler 离线直读 asset"]
```

### 架构原则（与 Cubox / Readwise 的取舍边界）
* **吸收的精华**：纯净阅读 + 原网页快照双视图、站点定向规则表、正文与资源分离存储、离线完成度诚实提示、失败单图增量重抓、后续本地浏览器插件一键剪藏。
* **坚决不照搬的部分**：不把单台阿里云 ECS 当爬虫服务器（机房 IP 易触发微信/知乎/Cloudflare 风控、无头浏览器极易 OOM 拖垮同步服务、破坏 E2EE 端到端加密与本地优先原则）。

---

## 3. 核心模块详细设计

### 3.1 统一跨端数据协议：Web Archive Schema v2

将图片资源从 HTML 字符串拆分为独立去重二进制附件（`webRole: 'asset'`），正文 HTML 与快照 HTML **共用同一份二进制附件**，消除 Base64 +33% 膨胀、双份冗余以及 20 MB 单文件硬墙。

```json
{
  "id": "rec-uuid",
  "type": "resource",
  "title": "如何提高运放(OTA)的增益",
  "author": "ReThinkerZ",
  "url": "https://mp.weixin.qq.com/s/xxxx",
  "attachments": [
    {
      "id": "att-article-uuid",
      "name": "网页正文.html",
      "mime": "text/html",
      "size": 46200,
      "webRole": "article"
    },
    {
      "id": "att-snapshot-uuid",
      "name": "原网页快照.html",
      "mime": "text/html",
      "size": 88400,
      "webRole": "snapshot"
    },
    {
      "id": "att-asset-uuid-1",
      "name": "img-01.webp",
      "mime": "image/webp",
      "size": 82410,
      "webRole": "asset",
      "assetKey": "a94f3c8e12b07d61",
      "sha256": "a94f3c8e12b07d61...",
      "originUrl": "https://mmbiz.qpic.cn/...",
      "width": 1280,
      "height": 720
    },
    {
      "id": "att-pdf-uuid",
      "name": "离线精读版.pdf",
      "mime": "application/pdf",
      "size": 1480000,
      "webRole": "pdf"
    }
  ],
  "webArticle": {
    "schemaVersion": 2,
    "url": "https://mp.weixin.qq.com/s/xxxx",
    "capturedAt": "2026-12-18T05:30:00.000Z",
    "updatedAt": "2026-12-18T05:30:00.000Z",
    "engine": "static",
    "offlineStatus": "complete",
    "coverAssetKey": "a94f3c8e12b07d61",
    "assetStats": {
      "total": 18,
      "cached": 18,
      "failed": 0,
      "totalBytes": 2140000
    },
    "excerpt": "...",
    "searchText": "..."
  }
}
```

#### 关键契约约束
1. **不可变引用键（`assetKey`）**：HTML 中禁止引用易变的 `attachment.id`，统一使用基于内容哈希的前 16 位稳定键：
   * 已缓存图片：`<img data-web-asset="a94f3c8e12b07d61" alt="..." width="1280" height="720">`
   * 失败/跳过图片：`<figure class="web-missing-img" data-origin-src="https://..." data-alt="...">`
2. **向下兼容 v1**：`validWebArticle()` 同时通过 `schemaVersion === undefined`（v1：精确 2 个 HTML 附件）与 `schemaVersion === 2`（1 个必需 `article` + 0~1 个 `snapshot` + 0~200 个 `asset` + 0~1 个 `pdf`）；`article` 始终排在 `attachments[0]`。
3. **附件列表自动隐藏 `asset`**：Windows 端 `core.js` 的 `partitionRecordAttachments()` 与 Apple 端 `DoNoteAttachmentVisibility.swift` 统一将 `webRole === 'asset'` 归入 `companionImages`，防止 40 张配图刷屏记录详情页；`offlineIndex()` 静态导出页同样过滤 `asset` 原始链接。

---

### 3.2 控制面与数据面分离管道（防 OOM + 实时进度）

彻底废除“通过 stdout 单次返回几十 MB Base64 JSON”的做法：

1. **宿主目录映射**：参照 `ThemePackHost.cs`（L50-58）既有范式，在 `Program.cs` 中建立临时虚拟主机 `https://capture.yams-one.example`，映射至 `Path.Combine(dataRoot, "web-capture-stage")`（`CoreWebView2HostResourceAccessKind.Allow`）。每次采集生成 128-bit 随机 `jobId` 子目录。
2. **流式控制面（NDJSON）**：`web-fetch.mjs` 与 `WebCaptureHost.cs` 仅通过 stdout/事件发送轻量进度行：
   * `{"type":"progress","jobId":"...","phase":"html|assets","done":12,"total":28,"failed":0}`
   * `{"type":"done","jobId":"...","manifestUrl":"https://capture.yams-one.example/<jobId>/manifest.json"}`
3. **零 Base64 数据面**：前端按 manifest 列表，以并发度 4 逐个 `fetch` 原生二进制 `Blob`、执行分级保真与 SHA-256 计算并写入 IndexedDB；入库（或取消/异常）后立即发送 `capture-cleanup` 指令让宿主删除 `<jobId>` 临时目录；软件启动时自动清理超过 24 小时的残留临时目录。

---

### 3.3 工科级图像与公式保真规范

| 资源类型 | 处理规则 | 备注与开关 |
| :--- | :--- | :--- |
| **小图（≤ 300 KB）、GIF 动图、AVIF** | **原始二进制直存，零重编码** | 保留动态波形 GIF，零额外耗时 |
| **大 PNG（> 300 KB，电路图/截屏/透明图）** | 默认按**宽度上限 1800px（仅限宽、不限高）**转编码为高保真 WebP（质量 `0.92`，线稿/小尺寸高对比 PNG 可选无损 WebP） | 彻底保护公众号 800×6000 长竖图与电路脚标；设置提供**「原图无损归档」**开关可跳过压缩 |
| **大 JPEG（> 300 KB，照片类）** | 按宽度上限 1800px 编码为 WebP（质量 `0.88`） | 体积缩减 50%~75%，肉眼无损 |
| **内联 `<svg>` / 外链 `.svg`** | 专用 `sanitizeSvg()` 白名单清洗：仅允许 `svg/g/path/rect/circle/ellipse/line/polyline/polygon/text/tspan/defs/clipPath/linearGradient/radialGradient/stop/use(仅站内#id)/symbol/title/desc`；剥离 `script/foreignObject/animate/set/on*`/外链 `href`；**重写全部 `id` 加上 `wsvg-<hash>-` 前缀防多图冲突**；检测纯黑单色公式 SVG 标记 `data-formula-svg="1"`，暗色阅读主题下 CSS 自动滤镜反色提亮 | 完美保留微信公众号公式与矢量电路框图，零 XSS、无夜间隐身 |
| **MathML / KaTeX / MathJax** | 放行标准 `<math>` 及子标签；采集阶段提取 `script[type="math/tex"]`、`.katex-mathml annotation[encoding="application/x-tex"]`、`data-formula` 源码，在正文中输出 `<span class="web-katex" data-tex="...">`，阅读器离线调用 DoNote 已内置的 `katex/katex.min.js` + `katex.min.css` 渲染 | CSDN、知乎、技术博客数学公式 100% 离线原生清晰显示 |

---

### 3.4 三层递进采集引擎

#### L1 · 升级版静态抓取引擎（`web-fetch.mjs` v2 + `site-adapters.mjs`）
* **站点正文优先规则（数据驱动）**：
  * `mp.weixin.qq.com` → `#js_content`（并提取 `msg_title` / `js_name` 作者与发布时间）
  * `blog.csdn.net` → `#content_views` / `article`（自动剥离代码块登录复制遮罩与推荐栏）
  * `zhuanlan.zhihu.com` / `www.zhihu.com` → `.Post-RichText` / `.RichContent-inner`
  * `juejin.cn` → `.markdown-body`
  * `www.bilibili.com/read` → `.article-holder`
  * 通用站点 → `article, main, [role="main"]` 优先，再回退全页 Readability。
* **全属性懒加载提取**：按优先级 `data-src` → `data-actualsrc` → `data-original` → `data-lazy-src` → `data-echo` → `<picture><source srcset>`（选最高宽度项）→ `srcset` → `src`。
* **三维防盗链重试矩阵**：
  1. 首次请求：`Referer: <文章完整 URL>`、`Sec-Fetch-Site: cross-site`、`Sec-Fetch-Dest: image`
  2. 若返回 `403 / 404 / 418`：改用 `Referer: <文章 Origin>/` 重试
  3. 若仍失败：去掉 `Referer` 头重试一次
* **放宽限额**：单图上限 `8 MB`、单篇上限 `150 张图`、单图超时 `8s`、总预算 `45s`、并发 `6` 路。
* **系统代理友好策略**：默认直连并保留严格 DNS 公网 IP 防 SSRF 校验；检测到 TUN Fake-IP（`198.18.0.0/15`）或用户启用代理时，不再硬报错死锁，而是给出明确回退路径——**自动无缝转交 L2 WebView2 引擎采集**（WebView2 原生遵守 Windows WinHTTP 系统代理且不暴露 SSRF 私网路径）。

#### L2 · 隐藏 WebView2 真浏览器引擎（`WebCaptureHost.cs`）
* **自动兜底触发条件**：L1 遇 HTTP `403/429/503` 或验证码拦截、提取纯文本 < 120 字（SPA 页面）、L1 图片失败率 > 30%、遇到 TUN Fake-IP 代理、或用户在弹窗勾选「浏览器完整渲染模式」。
* **安全与资源隔离**：
  * 使用独立无痕 Profile（`WebCaptureHidden`）+ `CoreWebView2.IsMuted = true`（强制静音）+ 屏蔽权限申请/弹窗/下载/统计广告域名。
  * 复用 `DesktopDiagnostics.VerifyPublicWebAddressAsync` 校验主 URL 与跳转目标（拦截私网/本机地址）。
* **有界滚屏懒加载脚本**：按 `0.85 × 视口高度` 步进滚动，触发全部 `IntersectionObserver`，设置 3 道硬闸防止无限推荐流死循环：**① 最多 20 屏**、**② 正文主容器底边已到达视口**、**③ 滚屏总计 ≤ 8 秒**。
* **响应拦截直取原图**：通过 `WebResourceResponseReceived` 捕获浏览器已成功加载的 `image/*` 原始二进制流写入 `<jobId>` 目录（天然绕过 JS 签名与防盗链），并同步序列化最终渲染 DOM。

#### L3 · 交互式登录态采集 + 一键离线 PDF（升级 `WebPageWindow.cs`）
* 原网页窗口新增 2 个按钮：
  1. **「离线收藏当前页面」**：用户在独立可选持久化 Profile（`WebCaptureSignedIn`，设置页提供一键清除登录态）登录知乎/IEEE/校园网论文库后，一键定格当前已渲染 DOM 与图片入库。
  2. **「另存为离线 PDF 精读版」**：调用 WebView2 原生 `PrintToPdfAsync`（A4、保留背景图形、自动页边距），将网页直接存为 `webRole: 'pdf'` 伴随 PDF 或独立 PDF 资料，无缝接入 DoNote 的 **PDF 批注、翻译、AI 问答与 iPad Apple Pencil 手写**。

---

### 3.5 阅读器渲染、离线快照安全与补救闭环

1. **正文视图渲染（`article`）**：
   * `safeCapturedHtml()` 升级白名单，显式放行合法格式的 `data-web-asset`（`/^[a-f0-9]{16,64}$/`）、`data-origin-src`（`http:`/`https:`）、`data-formula-svg`、`data-tex`。
   * 打开时以并发度 6 异步将 `data-web-asset` 水合为本地 `URL.createObjectURL(blob)`（带单图加载骨架；若跨端同步后某图尚未下载，使用 `readBlob(att.id, profileId, { fromSync: true })` 按需拉取，单图失败不拖垮整篇阅读），关闭阅读器时统一 `URL.revokeObjectURL()` 防内存泄漏。
2. **离线快照视图渲染（`snapshot` — 严格沙盒安全）**：
   * 保持 `<iframe sandbox referrerpolicy="no-referrer">` 零脚本隔离（不放开 `allow-same-origin` 与 `allow-scripts`）。
   * 仅在用户点击「离线快照」标签时懒加载，在内存中将快照 HTML 内的 `data-web-asset` 替换为 `data:` URI 后赋给 `iframe.srcdoc`（CSP：`default-src 'none'; img-src data:; style-src 'unsafe-inline'`），**磁盘只存 ~80 KB 轻量快照 HTML，同时彻底规避 Chromium 沙盒 iframe 拦截 `blob:` URL 的坑**。
3. **离线状态徽标与一键补图**：
   * 画廊卡片与阅读器顶栏明确显示：`完整离线 · 18图`（绿）/ `缺 3 图 · 点此补抓`（橙）/ `仅正文离线`（灰）。
   * 「补抓缺失图片」仅向采集器发送失败的 `originUrl` 列表，新抓到的图追加为 `webRole: 'asset'` 并原地替换 HTML 中的 `.web-missing-img` 占位块，**保留原有划线标注与阅读进度，云同步仅增量上传新增的几张小图**。
4. **画廊封面修复**：
   * 移除 `library-gallery.js` L204 的 `!web` 屏蔽；v2 记录直接按 `webArticle.coverAssetKey` 读取对应 `asset` Blob 生成封面（零 HTML 二次解析），v1 记录回退走原有 `webCoverImage()`。

---

## 4. 方案复核与深度排查报告（12 项关键风险与闭环对策）

在起草本方案期间，逐行核查了 Windows 与 Apple 端关联源码，提前定位并闭环了以下 **12 个极易在实施后爆雷的隐蔽问题**：

| 序号 | 复核排查出的隐蔽问题 | 涉及真实代码位置 | 引发的严重后果 | 方案内的闭环对策 |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **备份恢复 / 冲突合并会重置所有 `attachment.id`** | `notebook-v2.js` L590-609、`reliability.js` L124 | 若 HTML 里存的是 `attachment.id`，备份恢复后全部网页图片永久失联 | 改用不可变内容哈希 **`assetKey`**（`sha256` 前 16 位）关联图片与 `coverAssetKey`，与 `attachment.id` 彻底解耦 |
| **2** | **`<iframe sandbox>` 无法跨不透明源加载父页 `blob:` URL** | `web-reader.js` L349 | 若快照 iframe 直接用 `blob:https://yams-one.example/...`，Chromium 会拦截导致快照全白 | 正文（主 DOM）用 `blob:` 零开销渲染；快照仅在切换时于内存按需水合为 `data:` URI，保留 `sandbox=""` 最高安全级 |
| **3** | **`safeCapturedHtml()` 会把 v2 自定义属性全部剥光** | `web-capture.js` L42-49、L59-67 | 打开 v2 网页时 `data-web-asset` / `data-origin-src` / `data-tex` 被当未知属性删掉，图片全消失 | 在 `safeCapturedHtml()` 显式白名单校验这三个属性，并保留 v1 `data:image/` 兼容分支 |
| **4** | **独立 `asset` 附件会刷屏「记录详情」和离线导出页** | `core.js` L175-213、`notebook-v2.js` L331 & L483、`DoNoteAttachmentVisibility.swift` | 一篇 40 图网页在详情页和导出索引里冒出 40 行散图附件 | Windows `partitionRecordAttachments()`、`offlineIndex()` 与 Apple `DoNoteAttachmentVisibility` 统一隐藏 `webRole === 'asset'`（编辑器与详情页同步生效，且删除记录时自动随回收站完整回收，无孤儿 Blob） |
| **5** | **`Program.cs` 单次 JSON 序列化上限 64 KB 且剥离了代理环境变量** | `Program.cs` L45、L512、L541 | 传大图片包必 OOM/截断；开代理（Clash/TUN）时 L1 静态抓取直接报错不可用 | 改走临时目录 + 虚拟主机流式拉取（控制面 JSON < 50 KB）；L1 遇 Fake-IP 自动无缝转交 L2 WebView2 |
| **6** | **跨端同步后按需拉图可能因单图失败导致整篇打不开** | `web-reader.js` L315-319 | 在 iPad 或新电脑上首次打开网页时若某张图尚未同步完成，整体抛错无法阅读正文 | 正文 HTML 优先立刻渲染，图片异步并发按需拉取（`fromSync: true`），单图失败降级为可重试占位框 |
| **7** | **内联 SVG 的 `id` 碰撞与夜间模式黑字隐身** | `web-capture.js`（新增 SVG 支持） | 公众号多个公式共用 `id="a"` 互相覆盖；硬编码 `#000` 在夜间模式看不见 | `sanitizeSvg()` 强制给所有 `id` / `url(#...)` / `href="#..."` 加唯一前缀；对纯黑公式 SVG 加暗色反色适配 |
| **8** | **超长竖图与动态 GIF 压缩失真** | 图像压缩管线 | 按长边缩放会把 800×6000 公众号长图压成马赛克；GIF 过 Canvas 变静图 | GIF/AVIF/≤300KB 原样直存；大 PNG/JPG **只限宽（1800px）不限高**，并开放「原图无损」设置项 |
| **9** | **Windows 与 Apple 同步字段保真与单文件 ≤800 行门禁** | `DoNoteModels.swift` L119-165、`test-static-gate.mjs` | Apple 端已具备附件 `extraFields` 保真，但 `DoNoteRecord` 需在 M3 确认保留 `webArticle` 完整字段；`web-reader.js`（483行）+ `web-capture.js`（180行）直接堆功能会超 800 行 | 将 SVG/KaTeX 净化与图片保真拆为独立模块 `web-capture-media.js`、站点规则拆为 `site-adapters.mjs`，严格保持所有文件 ≤ 800 行 |
| **10** | **公众号 CSS `background-image` 配图漏抓** | `web-fetch.mjs`、`web-capture.js` | 部分微信公众号排版将头图/配图写在 `style="background-image:url(...)"` 而非 `<img>`，离线后变成大片白块 | L1/L2 同步扫描有效内容容器的 `background-image: url(...)`，纳入去重资产下载并在正文/快照内替换为本地 `assetKey` |
| **11** | **WebView2 临时目录文件句柄短暂锁定导致删除失败** | `Program.cs` 临时目录清理 | 前端刚 `fetch` 完临时目录图片立刻通知宿主删目录时，Chromium 可能尚未释放句柄，导致 `Directory.Delete` 抛 `IOException` | 宿主清理采用异步退避重试（100ms / 400ms / 1200ms）+ 捕获异常不中断主流程 + 软件每次启动自动清扫超过 24 小时的残留临时目录 |
| **12** | **重复图片与并发「补抓缺失图片」产生重复附件或写冲突** | `web-reader.js` L9、`web-library.js` | 同一文章多处引用同图 URL，或用户连续点击补抓按钮，可能写入重复 `asset` 附件或触发状态覆盖 | 入库与补抓均按 `sha256`（`assetKey`）在记录级幂等去重；补抓按钮置灰并通过 `webReaderSaveQueue` 串行提交 |

---

## 5. 分阶段可执行施工计划（Milestone 1 ~ 4）

### M1 · Windows 核心止血与 Schema v2 地基（优先实施）
* **新建文件**：
  * `work/desktop/site-adapters.mjs`（微信/CSDN/知乎/掘金/B站/通用正文提取与噪点清洗规则）
  * `work/analog-notes/public/web-capture-media.js`（SVG 安全净化器、KaTeX 公式提取、分级保真压缩、SHA-256 `assetKey` 计算）
  * `tools/tests/test-web-capture-v2.mjs`（单元测试：Schema v2 校验、备份恢复 `assetKey` 不变性、SVG XSS/ID 碰撞净化、防盗链重试、长图仅限宽压缩）
* **修改文件**：
  * `work/desktop/web-fetch.mjs`（升级为临时目录落盘 + NDJSON 流式进度 + 三维 Referer 重试 + 8 MB/150 图/45s + 正文优先提图）
  * `work/desktop/Program.cs`（新增 `capture.yams-one.example` 临时目录映射、流式进度转发、取消/清理机制、启动垃圾回收）
  * `work/analog-notes/public/web-capture.js`、`web-library.js`、`web-reader.js`、`web-reader.css`（支持 Schema v2、`data-web-asset` 渲染与导出内联、离线完整度徽标、一键补抓缺失图片）
  * `work/analog-notes/public/library-gallery.js`（修复 L204 `!web` 封面短路，直读 `coverAssetKey`）
  * `work/analog-notes/public/core.js`、`notebook-v2.js`（隐藏 `webRole: 'asset'` 附件、`offlineIndex()` 过滤）
  * `work/desktop/desktop-settings.html` / `desktop-settings.js`（新增「网页配图保存画质：高清智能保真 / 原图无损」开关）
* **验收标准（DoD）**：
  1. 实测采集 CSDN 64QAM 与微信公众号模拟 IC（含公式 + 30 张图）文章，**断网后 100% 图片与公式清晰可读**；
  2. 切换夜间阅读模式，公众号 SVG 公式清晰可见且无图形错乱；
  3. 画廊 `WEB` 卡片正常显示文章头图封面与离线状态徽标；
  4. 导出一份备份再恢复，验证重置 `attachment.id` 后网页图片 100% 完好；
  5. 导出的单文件 HTML 用系统浏览器断网打开图片完整；
  6. 全部自动化测试 + `test-static-gate.mjs`（≤800 行）+ `build-desktop-workspace.mjs` 通过。

### M2 · 隐藏 WebView2 真渲染兜底 + 登录态采集 + 一键转 PDF
* **新建文件**：`work/desktop/WebCaptureHost.cs`（独立静音无痕 WebView2、有界滚屏懒加载、`WebResourceResponseReceived` 原图直采、自动兜底调度）
* **修改文件**：`work/desktop/WebPageWindow.cs`（新增「离线收藏当前页」与「生成离线 PDF 精读版」按钮、独立 `WebCaptureSignedIn` Profile）、`work/analog-notes/public/web-library.js`、`web-reader.js`、`desktop-settings.js`（一键清除采集登录态）
* **验收标准（DoD）**：知乎/SPA 页面自动走 WebView2 抓出完整图文；登录态窗口可一键收藏需登录网页；一键生成离线 PDF 并可在 PDF 阅读器内划线批注。

### M3 · 双端协议统一（Apple `Donote_mac`）+ 旧版微信 `NOTE` 一键升级
* **修改范围**：升级 `Donote_mac` 的 `WebArticleCaptureService.swift`、`AppViewModel+Features.swift`、`DoNoteAttachmentVisibility.swift` 与 `HybridAndMediaReaders.swift`（用 `WKURLSchemeHandler` 离线加载 `webRole: 'asset'`）；Windows 端新增「PC 自动为 iPad 待补图网页静默补全配图」与「将旧版微信 `NOTE` 一键升级为真离线 `WEB`」。
* **验收标准（DoD）**：Windows 与 iPad 双向同步的网页收藏在两端均表现为统一 `WEB` 离线卡片，断网可完整看图。

### M4 · 知识沉淀、本地浏览器一键剪藏与空间治理
* 网页正文与标注并入 `pdf-search.js` 统一全文检索；网页阅读器接入右侧 AI 问答面板；富文本编辑器粘贴网页内容时自动本地化外链图片；设置页新增「网页缓存空间明细 / 一键清理冗余快照 / 全库缺图一键体检修复」；配套提供轻量 Chrome/Edge 本地剪藏扩展（直连 `127.0.0.1`，零云端中转）。

---

## 6. 配套文档与 GEB 同步要求
* 本方案实施各阶段时，同步更新 `work/analog-notes/public/AGENTS.md`、`work/desktop/AGENTS.md`（若存在）及每个新增/修改文件的 L3 头部 `[INPUT]/[OUTPUT]/[POS]/[PROTOCOL]` 注释。
* 实施路径：优先在 `I:\Donote_WS\Donote_win\DoNote_work` 执行并测试，通过后同步 `H:\WorkSpace\DoNote_work` 并更新 `I:\Donote_WS\HANDOVER_LOG.md`。
