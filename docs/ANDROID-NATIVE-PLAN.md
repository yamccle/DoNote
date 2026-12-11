# DoNote Android 真原生客户端架构与实施规划（手机 + 平板 + 折叠屏）

> 目标平台：Android 10+（API 29+），一套代码自适应 **手机 / 平板 / 折叠屏**  
> 核心原则：**100% 原生 Jetpack Compose + PDFium + Jetpack Ink 手写，直接在当前 Windows 电脑开发调试，100% 与 Windows DoNote 数据与协议字节级互通。**  
> 对应桌面基线：DoNote `r171`（`26.1171.0117`）

---

## 一、为什么安卓端对当前项目更容易落地？

与 iOS 方案对比，Android 在**开发环境、成本、分发和端侧能力**上优势明显：

| 对比项 | Android（真原生 Kotlin + Compose） | iOS / iPadOS（真原生 SwiftUI） |
|---|---|---|
| **开发环境** | **当前 Windows 电脑直接装 Android Studio 即可开发、真机调试、打包 APK** | 必须配备 macOS + Xcode |
| **开发与分发成本** | **\$0**（直接打包 `.apk` 装到手机/平板自用，无过期重签限制） | 自用需 7 天重签，TestFlight/上架需 \$99/年 |
| **文件与同步自由度** | 极高（支持 WebDAV、SAF 任意目录、Syncthing / 坚果云 / FolderSync 无缝配合） | 受沙盒限制，主要依赖 WebDAV 或 iCloud Drive |
| **端侧重算力** | 可直接集成 C++/JNI 原生库（如 `whisper.cpp`、PaddleOCR ONNX） | 内存与后台限制更严 |
| **平板手写生态** | 需兼容三星 S Pen / 小米 / 华为等触控笔（用 Jetpack Ink API 统一解决） | Apple Pencil + PencilKit 生态最统一 |

---

## 二、手机 / 平板 / 折叠屏自适应交互（Material 3 Adaptive）

基于 Google 官方 **Material 3 Adaptive**（`WindowSizeClass`），同一套 Compose 代码按屏幕宽度自动切换形态：

| 窗口规格 | 典型设备 | 导航骨架 | 阅读器交互 |
|---|---|---|---|
| **Compact**（`< 600dp`） | 安卓手机竖屏 | 底部 `NavigationBar`（总览 / 资料库 / 笔记 / AI 研究 / 设置） | 全屏阅读 + `ModalBottomSheet` 批注/AI 问答 + 系统预测性返回手势 |
| **Medium**（`600–840dp`） | 折叠屏展开 / 小尺寸平板 | 左侧 `NavigationRail` 窄导轨 | 单栏正文 + 可拉出侧栏抽屉 |
| **Expanded**（`≥ 840dp`） | 11"–14" 安卓平板横屏 | 左侧可折叠导轨 + `ListDetailPaneScaffold` 双栏/三栏 | **左 PDF/MD 正文 + 右侧常驻「批注 / 翻译 / AI 助教」面板** + 外接键盘快捷键 |

---

## 三、100% 真原生技术栈选型

| 层级 | 技术选型 | 选型理由 |
|---|---|---|
| **语言与并发** | Kotlin 2.x + Coroutines + `StateFlow` | 现代简洁、空安全，异步同步与流式 AI 极顺手 |
| **UI 框架** | **Jetpack Compose + Material 3 Adaptive** | 声明式原生 UI、120Hz 高刷丝滑、动态取色（Material You）与深色模式原生支持 |
| **本地数据库** | **Room（SQLite + FTS5 全文索引）** + `DataStore` | 成熟稳定、支持万级记录与全文毫秒检索；大附件直接落 App 私有目录或 SAF 外部目录 |
| **PDF 精读** | **PDFium Android**（Chrome/Edge 同源原生渲染引擎） | 原生 C++ 流式渲染，GB 级 PDF 低内存秒开，完整支持文字选区坐标提取与大纲目录 |
| **平板手写批注** | **Jetpack Ink API（`androidx.ink`）** + `FrontBufferedRenderer` 低延迟渲染 | Google 官方低延迟手写框架，支持压感、倾斜、手掌防误触，统一兼容三星 S Pen / 小米 / 华为等主流手写笔 |
| **Markdown 渲染与编辑** | `commonmark-java` / `Markwon` + 原生 `TextView` / Compose 文本层 + `JLatexMath` 原生公式绘制 | 无 WebView 白屏与键盘抖动，保留原生选中手柄与 6 色高亮 |
| **离线 OCR** | **ML Kit Text Recognition v2（中文+拉丁文离线版）** 或 **PaddleOCR ONNX** | 离线中英文识别率高，扫描版 PDF 框选识字毫秒出结果 |
| **加密与安全** | `javax.crypto`（`PBKDF2WithHmacSHA256`、`AES/GCM/NoPadding`、`AES/CBC/PKCS5Padding`、`HmacSHA256`）+ **Android Keystore（指纹/人脸解锁）** | 与 Windows 端 `sync-crypto.js` 及 `AiPortableVault.cs` 算法字节级完全一致 |
| **网络与 AI 流式** | **OkHttp 4 + `okhttp-sse`** | 原生高效 SSE 流式问答，直连云端大模型，无需 Node `ai-bridge` |
| **后台同步** | **WorkManager** | 满足 Wi-Fi / 充电等约束时在后台可靠执行增量同步，不掉线不丢数据 |

---

## 四、Gradle 多模块工程结构

```text
DoNoteAndroid/
├── core/
│   ├── model/             # Profile / Record / Folder / ReadingProgress（保留未知字段透传）
│   ├── protocol/          # 与 Windows 字节级对齐：JSON 编解码、CRDT 合并、DNE1 加密、AiPortableVault 解密
│   ├── database/          # Room SQLite + FTS5 全文检索 + Blob 文件存储管理
│   ├── sync/              # WebDAV 客户端、SAF 本地/网盘文件夹对齐、WorkManager 后台调度
│   └── ai/                # 统一 AI 服务商调度、OkHttp SSE 流式、证据片段检索与 [E#] 引文校验
├── feature/
│   ├── workspace/         # 总览（继续阅读/计划）、资料库与文件夹树、全局搜索、设置中心
│   ├── reader-pdf/        # PDFium 渲染器 + Jetpack Ink 手写画布 + 文本高亮 + 侧栏 AI 问答
│   ├── reader-md/         # Markdown 原生阅读 + 6 色高亮重锚定 + 轻量笔记编辑器
│   └── research-studio/   # 移动端课题研究工坊（多文档证据检索与引文跳页）
└── app/                   # 入口壳、Material 3 Adaptive 导航、Android Keystore、系统分享接收（ACTION_SEND）
```

> **架构远见（如果未来 Android + iOS 都要做）**：  
> `core/model`、`core/protocol`、`core/sync`、`core/ai` 这四个纯逻辑模块非常适合用 **Kotlin Multiplatform (KMP)** 编写。Android 直接原生引用，未来做 iOS 时只需一键编译成 `XCFramework` 给 SwiftUI 调用——**两端 UI 保持 100% 各自纯原生（Compose vs SwiftUI），但最容易出错的加密、CRDT 合并、同步状态机只需写一遍！**

---

## 五、与 Windows DoNote 的字节级协议互通规范

与 [IOS-NATIVE-PLAN.md](IOS-NATIVE-PLAN.md) 共用同一套桌面端协议规范：

1. **记录与阅读进度**：读写 `profile.records[]`、`profile.folders` 与 `profile.reading[fileId]`；所有数据类用 `kotlinx.serialization` 的 `JsonObject` 透传未识别字段，确保移动端写回时绝不破坏桌面端专有字段（`mindBraidStore`、`videoSubtitles` 等）。
2. **Markdown 6 色高亮与批注**：严格对齐 `md-marks/{profileId}/{fileId}`、6 色色板（`yellow` / `green` / `blue` / `pink` / `orange` / `purple`）及 `quote` + `prefix`/`suffix` 上下文指纹重锚定。
3. **PDF 批注与手写笔迹**：
   - 高亮、框选与文字批注采用页面归一化坐标 `[0.0, 1.0]`。
   - Jetpack Ink 绘制的笔迹同时保存原生 `Stroke` 数据（供平板二次擦除）与归一化折线路径写入桌面端 `pdf-ink`，实现「平板手写 → Windows 清晰展示」。
4. **CRDT 与端到端加密**：完整实现无墙钟元素级 CRDT 合并、墓碑集合（`donote-mark-tombs/{profileId}/{fileId}`）以及 `DNE1` + `PBKDF2 (210,000) → HKDF → AES-256-GCM`。
5. **便携 AI 凭证互通**：直接解密同步目录中的 `Data/ai-hub-portable.json`（`PBKDF2 120,000 + AES-256-CBC + HMAC-SHA256`），输入一次主口令即自动导入全部 AI 服务商与 API Key，并存入 **Android Keystore**（绑定指纹/人脸解锁）。
6. **跨端同步双通道**：
   - **WebDAV 版本化快照**：直连坚果云 / NAS / Alist，复用「清单最后写入 + SHA-256 校验 + 增量附件去重」。
   - **SAF 同步文件夹对齐**：通过 Android Storage Access Framework 指向本机同步目录（可搭配 Syncthing / 坚果云 / FolderSync 与 Windows 实时无感互传）。
7. **系统级快捷入库**：注册 Android `Intent.ACTION_SEND` / `ACTION_SEND_MULTIPLE`，在微信、浏览器、知乎、ArXiv 中点「分享 → DoNote」直接收藏网页正文或导入 PDF。

---

## 六、分阶段实施路线图（当前 Windows 即可直接开工）

### Phase 0：跨端协议冻结与 Golden Test Vectors（1 周）
- 在现有仓库 `docs/protocol/` 固化 v1 JSON Schema，并用 Node 脚本从桌面端导出标准测试夹具（DNE1 密文、CRDT 合并用例、`ai-hub-portable.json` 密文、6 色 MD 批注样本），供 Android（及未来 iOS）做自动化单元测试验真。

### Phase 1：V1 MVP — 原生核心闭环（3–4 周）
- 在当前 Windows 电脑搭建 Gradle 多模块工程，跑通 `core/protocol` 全部 Golden Tests。
- 实现手机/平板自适应主界面（总览继续阅读、资料库/文件夹、FTS5 全局搜索、便携主口令导入 AI 凭证）。
- 实现 **PDFium 原生阅读 + 文本高亮/批注 + AI 助教问答** 与 **Markdown 6 色高亮阅读 + 轻量记笔记**。
- 打通 **WebDAV & SAF 文件夹同步** + 系统分享收藏，直接编译 `.apk` 安装到你的安卓手机/平板真机使用。

### Phase 2：V2 — 平板手写与科研增强（2–3 周）
- 接入 **Jetpack Ink API** 低延迟手写笔批注与 `pdf-ink` 双向同步。
- 接入离线 OCR（ML Kit / PaddleOCR ONNX）与移动端「研究工坊」（多文档检索问答 + `[E#]` 点击跳页）。

### Phase 3：V3 — 算力协同与体验打磨（2 周）
- 局域网 `NsdManager` 自动发现运行中的 Windows DoNote 节点（委托 Whisper 字幕 / MinerU 重排），或按需集成端侧 `whisper.cpp` JNI。
- 桌面小组件（Glance Widget：继续阅读 & 近期计划）、GitHub Releases 自动检查 APK 更新。

---

## 七、建议的落地顺序

1. **如果你手头以 Windows + 安卓手机/平板为主**：直接启动 **Android 方案**最划算——零额外硬件和年费成本，3–4 周就能用上真正丝滑的原生 APK。
2. **如果你同时有 iPhone/iPad 和安卓设备**：强烈建议从 **Phase 0 + Kotlin Multiplatform（KMP）共享内核**起手，先把 Android 端做出来用起来，后续再在 Mac 上用 SwiftUI 接上同一份 KMP 内核，两套端都是 100% 真原生且零重复造轮子。
