# DoNote 双端「真·离线网页收藏（Schema v2）」开发交接文档（面向 ChatGPT 6.3）

> **交接日期**：2026-12-18  
> **接手目标**：依次完成 **Windows 桌面端（M1 + M2）** 与 **Apple 移动端/桌面端（M3，iOS / iPadOS / macOS）** 的真·离线网页收藏重构与双端协议统一，并完成双端验证。  
> **配套架构蓝图（必读）**：[`Donote_win/DoNote_work/docs/OFFLINE-WEB-CLIPPER-ARCH.md`](Donote_win/DoNote_work/docs/OFFLINE-WEB-CLIPPER-ARCH.md)  
> **全局规则总入口（必读）**：[`FIRST_READ.md`](FIRST_READ.md) · [`HANDOVER_LOG.md`](HANDOVER_LOG.md)

---

## 1. 冷启动必读与绝对红线（开工前逐条确认）

1. **物理隔离目录（严禁互相覆盖）**：
   * **Windows 端权威源码**：`Donote_win/DoNote_work/`（本机 NTFS 镜像与构建仓：`H:\WorkSpace\DoNote_work`，当前基准 `r188` / `26.1218.003` / commit `bdfe25a`）。
   * **Apple 端权威源码**：`Donote_mac/04-完整工程源码/DoNote/apps/apple/`（当前基准 `build 184+` / `26.1218.002` + 已同步语义色彩体系）。
   * **本次严禁修改**：`Server_Ops/` 及线上阿里云 ECS 服务端代码（新方案 100% 复用现有 E2EE 附件增量同步，**无需改动服务端**）。
2. **保护 Apple 未提交工作区**：
   * `Donote_mac/04-完整工程源码/DoNote/` 含有尚未 `git commit` 的 183/184 + 语义色彩改动，**严禁执行** `git reset --hard`、`git checkout -- .` 或 `git clean`。
   * 推送公开仓前切勿提交 `project.pbxproj` 中的 `DEVELOPMENT_TEAM` 个人签名 ID。
3. **代码与工程硬门禁**：
   * **单文件 ≤ 800 行**（Windows 有 `tools/tests/test-static-gate.mjs` 强制校验；功能复杂处务必模块化拆分，不要把逻辑硬塞进已有大文件）。
   * **GEB 文档同构**：所有新增/修改的业务源码保留/更新顶部 `[INPUT]/[OUTPUT]/[POS]/[PROTOCOL]` 注释，并同步更新所在目录 `AGENTS.md` / `GEMINI.md`。
   * **Windows 锁定项**：WebView2 虚拟主机来源锁定 `yams-one.example`，互斥锁名锁定 `YamsOne.Desktop`，运行依赖锁定 `r122`（`docs/releases/runtime-lock.json`），版本号格式 `YY.MMDD.NNN`。
   * **编译盘纪律**：不要在 exFAT 移动硬盘上直接跑重型 `Xcode DerivedData` 或完整安装包编译；Windows 请同步回 NTFS 仓 `H:\WorkSpace\DoNote_work` 构建与测试，Apple 请在 Mac APFS 盘跑 `swift test` 与 `xcodebuild`。

---

## 2. 问题背景与唯一跨端协议契约（Schema v2）

### 2.1 为什么要双端一起改？
* **Windows 当前痛点**：单图硬上限 `240 KB`、24 张盲截（被侧边栏广告占满）、防盗链 `Referer` 写反、`<svg>`/`<math>` 公式全删、6.5s 超时静默删图且无补救入口、`library-gallery.js:204` 的 `!web` 屏蔽了封面图、正文与快照各塞一份 Base64 导致体积翻倍。
* **Apple 当前痛点**：`AppViewModel+Features.swift`（L695-722）与 `WebArticleCaptureService.swift` 将收藏网页存为 `type: "paper"`（阅读笔记）+ 纯 Markdown 外链图 `![](https://mmbiz.qpic.cn/...)`，**完全未下载图片到本地**，且与 Windows 的 `type: "resource"` + `webArticle` 协议分裂。

### 2.2 双端统一数据协议（Windows ↔ Cloud E2EE ↔ Apple）

所有新收藏网页在双端统一存为 **`type: "resource"`**，正文与图片解耦存储，通过不可变内容哈希 **`assetKey`（SHA-256 前 16 位小写十六进制）** 关联：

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
    "assetStats": { "total": 18, "cached": 18, "failed": 0, "totalBytes": 2140000 },
    "excerpt": "...",
    "searchText": "..."
  }
}
```

#### 强约束（双端必须严格一致）
1. **不可变引用键 `assetKey`**：
   * HTML 正文/快照中已缓存图片统一写：`<img data-web-asset="<assetKey>" alt="..." width="..." height="...">`（**严禁写 `attachment.id`**，因为 Windows `notebook-v2.js:590` 与 `reliability.js:124` 备份恢复/冲突合并会重置所有 `attachment.id`）。
   * 下载失败或极速模式跳过的图片保留占位块：`<figure class="web-missing-img" data-origin-src="https://..." data-alt="...">`（永不静默删节点）。
   * 正文 `webRole: "article"` 始终位于 `attachments[0]`；`snapshot` 与 `pdf` 为可选（0~1 个）；`asset` 允许 0~200 个，记录内按 `assetKey` 幂等去重。
2. **向下兼容**：
   * 必须兼容旧版 Windows **v1** 网页（无 `schemaVersion`、精确 2 个内联 Base64 HTML 附件）。
   * 必须兼容历史 Apple 收藏的 `type: "paper"`（标签含 `网页收藏`）阅读笔记，并提供一键转为 Schema v2 离线 `WEB` 的升级入口。
3. **图像分级保真默认策略（工科电路图与公式特化）**：
   * `≤ 300 KB` 小图、动图 `GIF`、`AVIF`：**原样字节直存，零重编码**。
   * `> 300 KB` 大 PNG（电路图/波形/截屏）：**仅限宽度 ≤ 1800px，严禁按长边缩放**（保护 800×6000 公众号长竖图），编码为高保真 WebP（q=0.92）；设置项提供「原图无损归档」开关。
   * `> 300 KB` 大 JPEG：限宽 1800px 编码为 WebP（q=0.88）。
   * `<svg>` 与 `<math>`：白名单安全清洗（剥离 `script/foreignObject/animate/on*`/外链 `href`）+ **所有 `id`/`url(#...)`/`href="#..."` 加唯一前缀防多图碰撞** + 纯黑公式 SVG 标记 `data-formula-svg="1"` 供夜间主题反色；提取 KaTeX/MathJax 源码存入 `<span class="web-katex" data-tex="...">` 离线渲染。

---

## 3. Part A：Windows 桌面端实施任务书（先做 M1，再做 M2）

工作目录：`Donote_win/DoNote_work/`（编译测试同步至 `H:\WorkSpace\DoNote_work/`）

### 3.1 M1 · 核心止血 + Schema v2 + 防 OOM 流式管道
* **新增模块**：
  1. `work/desktop/site-adapters.mjs`：域名定向正文提取与噪点清洗（微信 `#js_content`、CSDN `#content_views`、知乎 `.Post-RichText`、掘金 `.markdown-body`、B 站 `.article-holder`、通用 `article/main`），并扫描有效正文容器内的 CSS `background-image: url(...)`。
  2. `work/analog-notes/public/web-capture-media.js`：SVG 白名单净化器（含 `id` 前缀防碰撞 & `data-formula-svg` 标记）、KaTeX/MathJax 源码提取、分级保真压缩、SHA-256 `assetKey` 计算。
  3. `tools/tests/test-web-capture-v2.mjs`：覆盖 Schema v2 校验、备份恢复 `assetKey` 不变性、SVG XSS/ID 碰撞、三维 Referer 重试、长竖图仅限宽压缩、重复图幂等去重。
* **重点改造文件与必避代码坑**：
  1. `work/desktop/web-fetch.mjs`：
     * 改为落盘到宿主传入的隔离临时目录 `jobDir` + stdout 逐行输出轻量 NDJSON 进度（禁止输出大 Base64 JSON）。
     * 先提取正文容器再抽图；支持 `data-src` / `data-actualsrc` / `data-original` / `data-lazy-src` / `data-echo` / `<picture><source srcset>` / `srcset` / `src`；限额扩至单图 `8 MB`、最多 `150 张`、单图 `8s`、总预算 `45s`、并发 `6` 路。
     * 三维防盗链重试矩阵：`Referer: 文章完整URL` → 失败(403/404/418)换 `Referer: 文章Origin/` → 再失败去 `Referer` 重试。
     * 遇 TUN Fake-IP（`198.18.0.0/15`）或反爬 `403/429/503` 返回明确结构化错误码 `fallbackRecommended: "webview2"` 供 M2 自动接管。
  2. `work/desktop/Program.cs`：
     * 参照 `ThemePackHost.cs`（L50-58）建立虚拟主机 `https://capture.yams-one.example` 映射到 `Path.Combine(dataRoot, "web-capture-stage")`（`CoreWebView2HostResourceAccessKind.Allow`）。
     * 转发 NDJSON 进度事件到前端任务中心；新增 `capture-cancel` 与 `capture-cleanup`（删除临时目录加 `100/400/1200ms` 退避重试防 Chromium 文件句柄短暂锁定，启动时清扫 >24h 残余目录）。
  3. `work/analog-notes/public/web-capture.js`：
     * **`safeCapturedHtml()` 必避坑（L42-67）**：显式白名单放行合法 `data-web-asset`（`/^[a-f0-9]{16,64}$/`）、`data-origin-src`（`http:`/`https:`）、`data-formula-svg`、`data-tex` 及安全清洗后的 `<svg>`/`<math>`，同时兼容 v1 `data:image/`。
  4. `work/analog-notes/public/web-library.js`：
     * 升级 `validWebArticle()` 兼容 v1 与 v2；从 `capture.yams-one.example/<jobId>/` 以并发度 4 流式 `fetch` 原生二进制 Blob 入库 IndexedDB，入库后通知宿主清理临时目录。
  5. `work/analog-notes/public/web-reader.js` & `web-reader.css`：
     * **正文视图（主 DOM）**：并发度 6 将 `data-web-asset` 水合为 `URL.createObjectURL(blob)`（跨端首次打开时通过 `readBlob(att.id, profileId, { fromSync: true })` 按需拉取，单图失败降级占位框不阻塞正文；关闭阅读器统一 `revokeObjectURL`）；调用本地内置 `katex` 渲染 `.web-katex`；暗色主题对 `[data-formula-svg="1"]` 自适应反色。
     * **离线快照视图（`<iframe>` 必避坑，L349）**：保持严格 `<iframe sandbox referrerpolicy="no-referrer">` 不降权；仅在切到「离线快照」标签时于内存按需把 `data-web-asset` 水合为 `data:` URI 后写入 `srcdoc`。
     * **顶栏状态与补救**：显示真实离线状态徽标（🟢 `完整离线 · N图` / 🟠 `缺 M 图` / ⚪ `仅正文离线`）；提供「**补抓缺失图片**」（通过 `webReaderSaveQueue` 串行提交并按 `assetKey` 幂等去重）与「**导出单文件 HTML**」（现场内联为 SingleFile HTML）。
  6. `work/analog-notes/public/library-gallery.js`：
     * **必修 Bug（L204）**：移除 `if(!web&&file)` 中的 `!web` 短路；v2 记录直接用 `webArticle.coverAssetKey` 读取对应 `asset` Blob 生成卡片封面，v1 回退走 `webCoverImage()`；卡片增加轻量离线状态指示。
  7. `work/analog-notes/public/core.js` & `notebook-v2.js`：
     * `core.js`（L175-213）`partitionRecordAttachments()` 中优先将 `att.webRole === 'asset'` 归入 `companionImages`（自动同步隐藏详情页与编辑器 `renderDraftAttachments` 中的几十张散图）；`notebook-v2.js`（L483）`offlineIndex()` 同样过滤 `webRole === 'asset'`。
  8. `work/desktop/desktop-settings.html` / `desktop-settings.js` & `i18n-dict-settings.js`：
     * 新增设置项「网页配图保存画质：高清智能保真（默认） / 原图无损归档」。

### 3.2 M2 · 隐藏 WebView2 渲染兜底 + 登录态采集 + 一键转离线 PDF
* **新增 `work/desktop/WebCaptureHost.cs`**：
  * 独立无痕静音 Profile（`WebCaptureHidden`，`IsMuted = true`），复用 `DesktopDiagnostics.VerifyPublicWebAddressAsync` 防 SSRF；
  * 当 L1 返回 `fallbackRecommended`（403/SPA/Fake-IP/缺图 >30%）或用户勾选「完整浏览器渲染」时自动接管；
  * 注入有界滚屏脚本（步进 `0.85 × 视口高度`，最多 `20 屏`、正文主容器底边进入视口或 `≤ 8s` 即停，防无限推荐流）；
  * 利用 `WebResourceResponseReceived` 捕获浏览器已加载的 `image/*` 原始二进制流直接写入 `<jobId>` 临时目录（零防盗链）。
* **升级 `work/desktop/WebPageWindow.cs`**：
  * 原网页窗口新增 2 个按钮：「**离线收藏当前页**」（支持独立持久化可选 Profile `WebCaptureSignedIn`，设置页提供一键清除登录态）与「**生成离线 PDF 精读版**」（调用 `PrintToPdfAsync` 存为 `webRole: "pdf"`，并在 `web-reader.js` 顶栏提供直达 PDF 精读器的按钮）。
* **PC 自动代工补图钩子**：当同步收到来自 iPad 的 `offlineStatus: "partial"` / `"text-only"` 且标记 `needsDesktopHydration: true` 的网页记录时，允许一键或后台自动补齐高清图与快照并同步回云端。

### 3.3 Windows 端必跑验证命令
```powershell
cd H:\WorkSpace\DoNote_work
node tools/build-desktop-workspace.mjs
node tools/tests/test-web-capture-v2.mjs
node tools/tests/test-static-gate.mjs
node tools/tests/test-desktop-shell-integrity.mjs
node tools/tests/test-dual-platform-upgrades.mjs
```
手工实测（必须断网验收）：采集微信公众号（含 `<svg>` 公式 + 30 张图）与 CSDN 64QAM 长文 → 断开本机网络 → 打开正文与离线快照确认 100% 图片与公式清晰、夜间模式公式可见、画廊显示头图封面、备份导出再恢复后图片不失联。

---

## 4. Part B：Apple 端（iOS / iPadOS / macOS）实施任务书（M3）

工作目录：`Donote_mac/04-完整工程源码/DoNote/apps/apple/`（注意：**严禁破坏未提交的 183/184 工作区**；Mac 上请先拷到 APFS 盘编译）

### 4.1 逐文件改造清单与必避坑

1. **`Packages/DoNoteCore/Sources/DoNoteModels/DoNoteModels.swift`**：
   * 现状优势：`DoNoteAttachment` 已有 `extraFields: [String: JSONValue]`（L119-165），`DoNoteRecord` 已有 `rawObject: [String: JSONValue]`，云端同步不会丢未知字段。
   * 改造：
     * 为 `DoNoteAttachment` 新增计算属性：`webRole: String?`、`assetKey: String?`、`originUrl: String?`、`imageWidth: Int?`、`imageHeight: Int?`（读写 `extraFields`）。
     * 新增结构体 `DoNoteWebArticleMeta`（映射 `schemaVersion`, `url`, `capturedAt`, `updatedAt`, `engine`, `offlineStatus`, `coverAssetKey`, `assetStats`, `excerpt`, `searchText`, `needsDesktopHydration`），并在 `DoNoteRecord` 提供类型安全的 `webArticle` 读写属性（底层序列化回 `rawObject["webArticle"]`，保持与旧版完全兼容）。
2. **`Packages/DoNoteCore/Sources/DoNoteModels/DoNoteAttachmentVisibility.swift`（高危必避坑！）**：
   * **关键坑点**：当前 L56 写着 `if !hasDocHost || att.id.hasPrefix("frm-") { primary.append(att); continue }`。网页收藏的主文件是 `text/html` 而不是 `.md`/`.pptx`，`hasDocHost` 为 `false`！
   * **正确改法**：必须在 L52–56 **最前面**插入：
     ```swift
     if att.webRole == "asset" {
         companions.append(att)
         continue
     }
     ```
     确保几十张网页配图在 iPad/iPhone 详情页自动隐藏折叠，与 Windows 1:1 对齐。
3. **`Packages/DoNoteCore/Sources/DoNoteSync/WebArticleCaptureService.swift`**：
   * 改造输出：不再只输出带外链图片 URL 的 `markdownBody`，改为输出 **Schema v2 离线包**（`cleanArticleHTML` + `snapshotHTML` + 并发下载的 `downloadedAssets: [CapturedWebAsset]` + `failedUrls` + `searchText` + `excerpt`）。
   * 抓取逻辑与 Windows 对齐：
     * 站点正文容器优先（微信 `#js_content`、CSDN `#content_views`、知乎 `.Post-RichText`、`article`/`main`）；
     * 多属性懒加载提取（`data-src` / `data-actualsrc` / `data-original` / `data-lazy-src` / `srcset`）；
     * 三维 Referer 防盗链重试 + 并发度 4 限流下载 + SHA-256 `assetKey` 计算（使用 `CryptoKit.SHA256`）；
     * 图像分级保真（`≤ 300 KB` / GIF 原样直存；大图用 `ImageIO` / `UIGraphicsImageRenderer` 按宽度上限 1800px 重编码，不限高）；
     * 安全清洗内联 `<svg>`（加 `id` 前缀、`data-formula-svg`）与保留 `<math>` / KaTeX 源码；
     * **iOS 后台挂起保护**：设置合理前台时间预算（默认 20s）；若超时或用户选「极速入库待 PC 补图」，先立即保存正文并标记 `offlineStatus = "partial"` + `needsDesktopHydration = true`，保留 `.web-missing-img` 占位与 `data-origin-src`，同步到 Windows 后可自动补图，也可在 iPad 阅读器里手动点「补抓缺失图片」。
4. **`DoNoteApp/App/AppViewModel+Features.swift`（L695-722）**：
   * 将 `captureWebArticle(urlString:)` 从创建 `type: "paper"` 改为创建统一 **`type: "resource"` + `webArticle` (v2) + `网页正文.html` (`webRole: "article"`) + `webRole: "asset"` 二进制附件**，通过本地附件仓落盘并触发增量 E2EE 上传。
   * 新增方法 `retryMissingWebAssets(for recordId:)`（增量补抓失败图片并原地回填 HTML）与 `upgradeLegacyWebNoteToOfflineWeb(recordId:)`（将历史 `type: "paper"` + `网页收藏` 标签的微信笔记一键升级为 Schema v2 真离线 `WEB`）。
5. **`DoNoteApp/Features/Reader/HybridAndMediaReaders.swift` & `RecordDetailWorkspaceView.swift`**：
   * 新增 `OfflineWebArticleReaderView`（复用该文件内已实现的 `WKWebView` + `WKURLSchemeHandler` 离线资源服务机制）：
     * 注册只读自定义协议（如 `donote-web-asset://<assetKey>`），拦截并直接返回本机已解密的 `webRole == "asset"` 图片二进制流（若本地尚未下载，异步触发 `fromSync` 拉取并回刷单图，不阻塞正文打开）；
     * 同样支持离线加载内置 `katex` 渲染 `.web-katex` 与暗色模式反色 `[data-formula-svg="1"]`；
     * 顶栏提供：正文/快照切换、离线完成度徽标、字号/背景切换、「补抓缺失图片」、以及若存在 `webRole == "pdf"` 伴随 PDF 时的一键「打开 PDF 手写精读」（直通 `PDFPrecisionReaderView` + Apple Pencil）。
   * 兼容打开 Windows 旧版 v1（Base64）与新版 v2（`data-web-asset`）网页。
6. **Apple 端资料库画廊封面与卡片识别**：
   * 在资料库卡片渲染层识别 `record.webArticle != nil`：归类为 `WEB` 语义色（对接已同步的 r188 语义色彩体系），优先读取 `coverAssetKey` 对应本地图片作为卡片封面缩略图，并在卡片角标显示离线完整度状态。

### 4.2 Apple 端必跑验证命令（Mac APFS 环境）
```bash
cd apps/apple/Packages/DoNoteCore
swift test

cd ../..
xcodebuild -project DoNote.xcodeproj -scheme DoNote -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```
> **Xcode 工程提示**：新增可复用纯逻辑/解析/模型文件优先放在 SPM 包 `Packages/DoNoteCore/Sources/...`（自动发现，无需改 `project.pbxproj`）；若在 `DoNoteApp/` 新增 `.swift` 文件，必须同步注册进 `DoNote.xcodeproj/project.pbxproj` 或复用已有同领域文件并控制 `<= 800` 行。
新增单元测试（放入 `DoNoteCore/Tests`）：
* `WebArticleSchemaV2Tests`：测试 Windows 导出的 Schema v2 JSON 在 Swift 解码→回编码往返无字段丢失、`partitionedAttachments()` 正确隐藏 `webRole == "asset"`、微信 `#js_content` + `data-src` + SVG 公式清洗提取、`assetKey` 去重。

---

## 5. 双端联调验收矩阵（全部通过方可视为完工）

| 场景 | Windows 端预期 | Apple 端（iPad/iPhone）预期 |
| :--- | :--- | :--- |
| Windows 收藏微信公众号（含公式 + 30 图）→ 同步 → 断网 | 正文/快照 100% 离线看图与公式；夜间公式可见；画廊有头图封面 | 同步后卡片显示为 `WEB` + 头图封面；断网打开图片与公式完整；详情页隐藏 30 张散图 |
| iPad 收藏 CSDN / 微信文章 → 同步 → 断网 | 同步后卡片同样为 `WEB`（非 `NOTE`）；断网看图完整；缺图时可自动/一键补齐 | 卡片为 `WEB` + 离线状态徽标；断网可完整看图；支持一键补抓缺图 |
| Windows 备份导出 → 清库恢复 | 所有 `attachment.id` 重置后，`assetKey` 关联依然 100% 正常显示 | 恢复后同步至 iPad 仍正常显示 |
| 历史旧记录兼容性 | 旧版 v1 `WEB` 与历史微信 `NOTE` 均正常可读，且 `NOTE` 可一键升级为 v2 `WEB` | 旧版 `paper` 微信笔记正常可读，且可一键升级为 v2 `WEB` |
| Windows L2 / L3 兜底与 PDF | 知乎/SPA 自动切 WebView2 抓取；登录窗可一键采集；一键转 PDF 精读 | Windows 生成的 `webRole: "pdf"` 伴随 PDF 同步到 iPad 后可直接 Apple Pencil 手写批注 |

---

## 6. 直接复制发给 ChatGPT 6.3 的启动指令（Prompt）

你可以直接把下面这段话发给 ChatGPT 6.3：

```text
请接手 DoNote 项目的双端「真·离线网页收藏（Schema v2）」升级开发任务。

1. 先按顺序阅读以下三份文档，严格遵守红线与协议契约：
   - I:\Donote_WS\FIRST_READ.md
   - I:\Donote_WS\HANDOVER-CHATGPT63-OFFLINE-WEB-CLIPPER.md
   - I:\Donote_WS\Donote_win\DoNote_work\docs\OFFLINE-WEB-CLIPPER-ARCH.md

2. 严格按文档里的顺序分阶段推进并逐阶段自测验收：
   - 第一阶段：完成 Windows 端 M1（Schema v2 去重离线存储 + 临时目录流式管道 + 站点优先/防盗链重试/SVG公式净化/分级无损压缩 + 画廊封面修复 + 离线状态与一键补图），跑通全部测试与静态门禁（≤800行/文件）。
   - 第二阶段：完成 Windows 端 M2（隐藏 WebView2 渲染兜底 + 登录态窗口一键采集 + 一键生成离线 PDF 精读版）。
   - 第三阶段：完成 Apple 端 M3（对齐统一 Schema v2、修正 DoNoteAttachmentVisibility 隐藏 webRole=asset 的顺序坑、升级 WebArticleCaptureService 与 WKURLSchemeHandler 离线阅读器、支持历史微信 NOTE 一键升级为真离线 WEB），并补齐 Swift 单元测试。

3. 特别注意：
   - 严禁触碰 Server_Ops 与线上阿里云服务端；
   - 严禁对 Donote_mac/04-完整工程源码/DoNote/ 执行 git reset --hard 或 checkout 覆盖未提交的 183/184 改动；
   - 所有新增/修改文件保持 ≤ 800 行并同步更新 GEB 文件头注释与 AGENTS.md；
   - 全部验证通过后，按模板向 I:\Donote_WS\HANDOVER_LOG.md 顶部追加本轮交接记录。

请先阅读上述三份文档，复述你对双端 Schema v2 关键约束（尤其是 assetKey 与沙盒 iframe / DoNoteAttachmentVisibility 的避坑点）的理解和实施顺序，然后开始第一阶段 Windows M1 的实现。
```

---

## 7. 收工交接要求（给 ChatGPT 6.3）

完成 Windows（M1+M2）与 Apple（M3）代码修改及验证后，请务必：
1. 在 `I:\Donote_WS\HANDOVER_LOG.md` 顶部「交接流水记录」按标准模板追加一条完整记录（含 Windows/Apple 改动文件清单、实跑测试输出、已验证项与待真机验证项）。
2. 如在 Windows 端进行了构建发版，同步确保 `I:\Donote_WS\Donote_win\DoNote_work\` 与 `H:\WorkSpace\DoNote_work\` 源码一致。
