# DoNote iOS / iPadOS 真原生客户端架构与实施规划（方案 B）

> 目标平台：iOS 17+（iPhone） & iPadOS 17+（iPad）  
> 核心原则：**100% 苹果原生体验（SwiftUI + PDFKit + PencilKit + Vision），100% 与 Windows DoNote 数据与协议字节级互通。**  
> 对应桌面基线：DoNote `r171`（`26.1171.0117`）

---

## 一、产品定位与双端形态差异

移动端不是桌面端的缩放版，而是按使用场景重新设计的原生终端：

| 维度 | iPhone（竖屏单手） | iPad（横/竖屏 + Pencil + 键鼠） | Windows 桌面端（参考） |
|---|---|---|---|
| **核心场景** | 碎片精读、微信/Safari 一键收藏、灵感速记、AI 速问 | **沉浸式 PDF/MD 精读、Apple Pencil 手写批注、双栏对照研究** | 重度长文写作、知识脉络画布、批量文献整理、离线视频字幕 |
| **导航骨架** | 底部原生 `TabView`（总览 / 资料库 / 笔记 / AI 研究 / 设置） | 原生 `NavigationSplitView` 三栏/双栏自适应 + 妙控键盘快捷键 | 左侧导轨 + 顶栏 + 多标签工作条 |
| **阅读器交互** | 全屏阅读 + 底部 Sheet 批注/AI 问答 + 原生右滑返回 | 左正文 + 右侧可调宽「批注 / 翻译 / AI 助教」检查器面板 | 模态阅读窗 / 独立阅读窗 |
| **系统级入口** | Share Extension 收藏、灵动岛/锁屏后台同步状态、Spotlight 搜索 | Split View 分屏、Stage Manager 台前调度、Apple Pencil 悬停/双击切橡皮 | 拖拽投递分拣台、全局 `Ctrl+K` |

---

## 二、原生技术栈选型

严格遵循“优先使用 Apple 官方原生框架、最少第三方依赖”原则：

| 层级 | 技术选型 | 选型理由 |
|---|---|---|
| **语言与并发** | Swift 5.10 / Swift 6（`async/await` + `actor`） | 严格数据竞争安全，适合同步引擎与并发索引 |
| **UI 框架** | SwiftUI（主体骨架） + UIKit `UIViewRepresentable`（阅读器/手写桥接） | 兼顾 SwiftUI 自适应双端开发效率与 UIKit 底层手势精度 |
| **本地数据库** | **GRDB.swift（SQLite + FTS5 全文索引）** | 比 CoreData/SwiftData 更透明可控，FTS5 秒级支撑万级记录与 PDF/MD 跨文档检索；附件文件直接落 App 沙盒 `Documents/blobs/` |
| **PDF 精读** | **PDFKit**（`PDFView` + `PDFDocument`） | 苹果系统级流式渲染，GB 级 PDF 内存极低、滚动 120Hz ProMotion 丝滑 |
| **手写批注** | **PencilKit**（`PKCanvasView` + `PKToolPicker`） | 零延迟压感、倾斜笔刷、系统级手掌防误触（Palm Rejection） |
| **Markdown 渲染与编辑** | `swift-markdown`（Apple 官方 AST 解析） + `TextKit 2` 原生排版 + 局部轻量公式渲染（`SwiftMath` 原生矢量渲染 KaTeX/LaTeX） | 彻底告别 `WKWebView` 白屏与键盘抖动，保留原生选中手柄与 6 色高亮 |
| **离线 OCR** | **Vision Framework**（`VNRecognizeTextRequest`） | 系统内置中英文高精度离线 OCR，零模型包体积，速度远超 Tesseract.js |
| **加密与安全** | **CryptoKit**（AES-256-GCM / HKDF / SHA-256 / HMAC）+ **CommonCrypto**（PBKDF2 / AES-256-CBC）+ **Keychain**（Face ID / Touch ID） | 与 Windows 端 `sync-crypto.js` 与 `AiPortableVault.cs` 算法完全字节对齐 |
| **网络与 AI 流式** | `URLSession` `bytes(for:)` 原生 SSE 流式解析 | 零 Node 中间层，直接对接 OpenAI / Anthropic / Gemini / DeepSeek 等兼容接口 |

---

## 三、Xcode 工程模块化分层（Swift Package 架构）

将业务逻辑拆分为独立 Swift Packages，保证核心层可脱离 UI 在 macOS 命令行跑 `swift test` 自动化单测：

```text
DoNoteApple/
├── Packages/
│   ├── DoNoteCore/            # 数据模型（Profile/Record/Folder/ReadingProgress）、GRDB SQLite + FTS5、Blob 沙盒管理
│   ├── DoNoteProtocol/        # 与 Windows 100% 对齐的 JSON 编解码、CRDT 合并、DNE1 端到端加密、AiPortableVault 解密
│   ├── DoNoteSync/            # WebDAV 异步同步客户端、iCloud Drive（NSFileCoordinator）双向对齐、增量快照与冲突解决
│   ├── DoNoteAI/              # 统一 AI 服务商调度、SSE 流式客户端、证据片段检索与引文校验（[E#]）
│   └── DoNoteReaderKit/       # PDFKit + PencilKit 批注协调器、Markdown 6 色高亮重锚定引擎、Vision 离线 OCR
├── DoNoteApp/                 # iOS / iPadOS 共用主工程（Adaptive SwiftUI Views、Keychain、Spotlight）
└── DoNoteShareExtension/      # 系统分享扩展（Safari 网页正文抓取 + 微信/文件 App PDF 一键入库，经 App Group 写入）
```

---

## 四、与 Windows DoNote 的字节级协议互通规范

这是方案 B 成败的关键：**绝不发明第二套私有格式**，所有数据严格对齐桌面端现有规范。

### 1. 工作区记录与阅读进度
- **记录与目录**：映射桌面端 `profile.records[]`、`profile.folders` 与 `trash`，保留未知字段（Swift `Codable` 通过 `unknownFields: [String: AnyCodable]` 透传，避免移动端保存时抹掉桌面端特有的 `mindBraidStore` / `videoSubtitles` / `pdfEvidence` 字段）。
- **阅读进度**：严格读写 `profile.reading[fileId]`（含 `page`、`scrollRatio`、`lastOpened`），实现「电脑看到第 87 页 → 拿起 iPad 自动续读第 87 页」。

### 2. Markdown 6 色高亮与批注（对齐 `md-annotations-core.js`）
- **存储键**：`md-marks/{profileId}/{fileId}`，单文档上限 1000 条。
- **统一 6 色色板**：
  - `yellow`（`#f4d03f` 重点）/ `green`（`#77cfa0` 结论）/ `blue`（`#7eb6f3` 概念）
  - `pink`（`#e8a0c4` 疑问）/ `orange`（`#f3a35c` 灵感）/ `purple`（`#bda0ed` 方法）
- **防编辑重锚定**：同步保存选中文本 `quote`、前后上下文指纹 `prefix`/`suffix` 与字符偏移；Markdown 文件在桌面端修改后，iOS 端按上下文指纹自动重新定位高亮区间。

### 3. PDF 批注与 Apple Pencil 手写双向兼容
- **文本高亮/框选/便签**：使用页面归一化坐标 `[0.0, 1.0]`（相对页面宽高），与桌面端 `pdf-annotations.js` 坐标体系无缝互通。
- **Apple Pencil 笔迹**：
  - 在 `PKCanvasView` 绘制后，将 `PKDrawing` 原始二进制存为可选扩展字段 `inkDataBase64`（供 iPad 二次擦除/编辑），同时自动采样导出标准 SVG 归一化折线点阵写入桌面端已有的 `pdf-ink` 矢量路径字段。
  - **效果**：iPad 用 Pencil 写的字，同步回 Windows DoNote 可以清晰显示；Windows 端标的高亮和批注，同步到 iPad 也能直接点击查看与编辑。

### 4. 批注 CRDT 合并与端到端加密（对齐 `sync-crypto.js`）
- **无墙钟元素级 CRDT**：在 `DoNoteProtocol` 中完整移植 `DoNoteSyncCrypto` 的确定性合并规则与删除墓碑（`donote-mark-tombs/{profileId}/{fileId}`，上限 1000 条），支持 iPad 离线批注 + Windows 同时批注后无冲突自动归并。
- **端到端加密格式**：严格兼容 `DNE1` 魔数头（`0x44, 0x4E, 0x45, 0x31`）与 `PBKDF2 (210,000 次) → HKDF → AES-256-GCM` 算法。

### 5. 便携 AI 凭证互通（对齐 `AiPortableVault.cs`）
- 直接支持读取同步目录中的 `Data/ai-hub-portable.json`（`PBKDF2 120,000 次 + AES-256-CBC + HMAC-SHA256`）。
- 用户在 iPhone / iPad 输入一次便携主口令即可自动导入全部桌面端配置好的 AI 服务商与 API Key，并安全转存至 **iOS Keychain（绑定 Face ID / Touch ID）**，后续免重输。

### 6. 跨端同步双通道
1. **WebDAV 版本化快照（通用首选）**：直连坚果云 / 群晖 NAS / Alist，复用现有「清单最后写入 + SHA-256 校验 + 保留份数清理 + 增量附件去重」协议，三端开箱即通。
2. **iCloud Drive 文件夹对齐（苹果生态无缝）**：iPhone / iPad 通过 `FileManager.url(forUbiquityContainerIdentifier:)` + `NSFileCoordinator` 自动同步；Windows 端安装官方 iCloud for Windows，将 DoNote 现有「云盘同步文件夹」指向同一目录即可全自动双向同步。

---

## 五、重算力功能的移动端边界划分

| 能力 | 移动端处理方式 |
|---|---|
| 扫描版 PDF 识字 | 调用 iOS 原生 **Vision Framework**，结果写入统一搜索索引格式并可同步回桌面端 |
| AI 问答 / 流式推理 / 多模态视觉 | `URLSession` 直连已配置的云端大模型 API（支持附带当前 PDF 页面截图） |
| 划词/段落翻译 | 直连 OpenAI / 百度 / 兼容翻译 API，或调用 iOS 18+ 原生离线 `Translation` 框架 |
| 视频离线 Whisper 字幕 / MinerU 深度重排 | 移动端不捆绑 Python 体积；通过 **Bonjour 局域网发现**，在家连同一 Wi-Fi 时可一键委托运行中的 Windows DoNote `ai-bridge` 执行并自动回传结果 |

---

## 六、分阶段工程实施路线图

### Phase 0：协议冻结与测试夹具（1 周，可在 Windows 现有仓库完成）
- 在 `docs/protocol/` 固化 v1 JSON Schema（Record、ReadingProgress、PDF/MD Marks、CRDT Merge、DNE1、AiPortableVault）。
- 导出 1 套标准跨端 Golden Test Vectors（由桌面端生成加密包、CRDT 冲突用例、6 色 MD 批注样本），供 Swift 端 `swift test` 做 100% 字节级回归校验。

### Phase 1：V1 MVP — 原生核心闭环（4–5 周，macOS + Xcode）
- 搭建 `DoNoteCore` + `DoNoteProtocol` + `DoNoteSync`（全部 Golden Test 通过）。
- 实现 iPhone（底部 5 Tab）与 iPad（三栏 `NavigationSplitView`）自适应主界面：总览继续阅读、资料库/文件夹树、FTS5 全局搜索、设置中心（含主口令导入 AI 凭证）。
- 实现 **PDFKit 原生阅读器**（目录、高亮、文字批注、双栏/抽屉 AI 助教问答）与 **Markdown 原生阅读 + 6 色高亮批注 + 轻量笔记编辑**。
- 打通 **WebDAV & iCloud Drive 双向同步**，通过 **TestFlight** 上真机日常使用。

### Phase 2：V2 — 苹果生态王牌体验（3–4 周）
- **Apple Pencil 深度集成**：`PencilKit` 透明图层叠加 `PDFView` + 矢量路径双向同步。
- **Share Extension**：Safari 网页离线正文抓取、微信/ArXiv/文件 App 一键收藏入库。
- **Vision 离线 OCR** + **移动端研究工坊**（多文档证据检索、引文 `[E#]` 点击直跳 PDF 原页）。

### Phase 3：V3 — 打磨与分发（2 周）
- 桌面端 Bonjour 局域网算力协同（委托 Whisper 字幕 / MinerU）。
- iOS Widget（桌面小组件：继续阅读 & 近期计划）、Spotlight 系统搜索接入。
- 隐私清单（`PrivacyInfo.xcprivacy`）、App Store 审核合规与正式上架。

---

## 七、前置条件与关键风险控制

1. **硬件与账号**：开发与编译需 **Apple Silicon Mac + Xcode 16+**；长期稳定真机使用（TestFlight 90 天免重签）或上架 App Store 需 Apple Developer 账号（\$99/年）。
2. **字段丢失防线**：桌面端迭代频繁，Swift 端所有 `Codable` 模型必须强制保留未识别字段（unknown-field passthrough），绝不覆盖桌面端新字段。
3. **跨端同步防毁损**：严格沿用 DoNote 现有「先写临时文件 → SHA-256 校验 → 原子替换 → 清单最后落盘」规则，并保留本地自动备份快照。
4. **隐私与安全**：同步加密口令与 API Key 仅存 iOS Keychain（`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`），绝不写入 `UserDefaults` 或未加密日志。
