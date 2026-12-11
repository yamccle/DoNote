# DoNote 三星 Galaxy S25 Edge 专属原生适配方案

> 目标机型：**Samsung Galaxy S25 Edge**（6.7" QHD+ 1–120Hz LTPO AMOLED、Snapdragon 8 Elite、12GB RAM、超薄机身无 S Pen、Android 15 / One UI 7）  
> 核心定位：**真原生 Jetpack Compose（S25 Edge）+ Kotlin Multiplatform (KMP) 共享内核**，在当前 Windows 电脑先落地 S25 Edge，后续回家用 Mac + Xcode 无缝接上同一份内核开发 iPad / iPhone 纯原生 SwiftUI 端  
> 同步骨干：**坚果云 WebDAV**（与 Windows `H:\DoNote` 基线 `r171` / `26.1171.0117` 字节级互通）  
> 关联总纲：[ANDROID-NATIVE-PLAN.md](ANDROID-NATIVE-PLAN.md) · [IOS-NATIVE-PLAN.md](IOS-NATIVE-PLAN.md)

---

## 一、针对 Galaxy S25 Edge 的核心取舍（为什么不套通用模板）

S25 Edge 的硬件特征非常鲜明：**顶级屏幕与性能 + 极致轻薄机身（约 5.8mm / 3900mAh）+ 无 S Pen + One UI 7（Android 15）**。因此适配方案必须做精准加减法，而不是硬塞平板或 Ultra 的功能：

| S25 Edge 硬件/系统特征 | 对 DoNote 架构的直接影响 | 适配决策 |
|---|---|---|
| **6.7" 修长屏（3120×1440）** | 单手握持时顶部 1/3 区域拇指难以触及 | **严格遵循 One UI 7 单手人因**：高频操作（导航、搜索、批注工具条、AI 提问、目录抽屉）全部**下沉到底部拇指区** |
| **1–120Hz LTPO Dynamic AMOLED 2X** | 静态阅读时屏幕可降至 1Hz 省电；纯黑像素不发光 | 1) 杜绝静止阅读页的无效 Compose 重组，让 LTPO 真正降频；2) 除浅色/深灰外，提供 **AMOLED 纯黑省电深色主题** |
| **超薄机身 + 3900mAh 电池** | 持续高负载（本地 OCR 批量扫描 / 本地 Whisper 转录）易发热掉电 | **手机端轻量化 + 算力回流 Windows**：手机端只做按需单页轻量 OCR；重算力任务（Whisper 字幕、MinerU PDF 重排）留给 Windows `H:\DoNote`，手机端只同步成果 |
| **无 S Pen** | 手写笔自由涂画不是主力场景 | **V1 直接砍掉 Jetpack Ink 手写模块**，把全部精力聚焦在**手指划词 6 色高亮、快速批注、语音/文字速记、AI 助教问答** |
| **Snapdragon 8 Elite + 12GB RAM** | 原生 C++ 渲染与本地检索性能极度充裕 | PDFium 启用大缓存瓦片预渲染（120Hz 丝滑缩放翻页）+ Room FTS5 万级笔记毫秒检索 |
| **超声波屏下指纹** | 解锁速度极快、盲操体验好 | `BiometricPrompt` 绑定 Android Keystore，一键指纹解锁 `ai-hub-portable.json` 中的 AI API Key 与 DNE1 同步主口令 |
| **Android 15 + One UI 7** | 强制 Edge-to-Edge 全面屏、预测性返回、激进后台杀进程、支持分屏/小窗/DeX | 严格适配 `WindowInsets`（顶部居中挖孔安全区）与预测性返回；同步采用「前台即拉 + 充电/Wi-Fi 兜底 + 一键引导电池无限制」；顺手支持 One UI 分屏与 Samsung DeX |

---

## 二、S25 Edge 专属交互与 UI 架构

### 1. 屏幕与安全区适配（Android 15 `targetSdk 35`）
- **全面屏 Edge-to-Edge**：全局启用 `enableEdgeToEdge()`，状态栏与底部手势条透明沉浸。
- **挖孔与极窄边框防误触**：顶部居中摄像头挖孔区通过 `WindowInsets.displayCutout` 与 `statusBars` 避让；阅读器左右边缘预留 `16dp` 物理防误触缓冲，避免与 One UI 侧滑返回手势冲突。
- **预测性返回手势（Predictive Back）**：从阅读器、批注底抽屉、AI 对话滑返时呈现原生跟手缩放过渡动画。

### 2. 底部拇指区优先布局（One UI 风格）
- **底部 4 Tab 极简导航**（砍掉桌面端复杂侧栏，直奔手机高频场景）：
  1. **总览**：继续阅读卡片（同步自 `profile.reading[fileId]`，点一下直接回到 Windows 上次读到的页码/滚动位置）+ 近期计划 + 置顶收藏。
  2. **资料库**：文件夹树 + PDF/MD/笔记筛选 + 底部悬浮「全局搜索」胶囊按钮（单手大拇指直接点，不必够屏幕右上角）。
  3. **速记**：快速新建学习日志/工作日志/设计问题卡片，支持一键调用三星/系统语音输入转文字。
  4. **设置与同步**：同步状态指示灯、一键立即同步、AI 凭证指纹管理、AMOLED 主题切换。
- **全屏阅读沉浸模式（PDF & Markdown）**：
  - 单击正文自动隐藏顶栏与底栏，满屏展示文献（充分利用 6.7" QHD+ 高 PPI，双栏 IEEE/ACM 论文也能清晰直读，支持双击智能切边放大单栏）。
  - 划词后在选区上方/底部拇指区弹出 **6 色高亮条**（严格对齐桌面端 `yellow` `#f4d03f`、`green` `#77cfa0`、`blue` `#7eb6f3`、`pink` `#e8a0c4`、`orange` `#f3a35c`、`purple` `#bda0ed`）+「批注」+「问 AI」+「复制」。
  - 批注列表与 AI 助教问答使用 **`ModalBottomSheet`（半屏/全屏可拖拽底抽屉）**，边看论文边拉起 AI 追问，单手向下轻扫即收起。

### 3. One UI 多窗口与 Samsung DeX 顺手增益
- 代码骨架采用 Material 3 `WindowSizeClass`：
  - **S25 Edge 竖屏（Compact `< 600dp`）**：单栏 + 底部导航 + 底抽屉。
  - **One UI 上下分屏 / 小窗浮窗**：阅读器自动收紧边距，方便上屏看 B 站/网课、下屏开 DoNote 记笔记。
  - **Samsung DeX 外接显示器（Expanded `≥ 840dp`）**：自动切换为「左侧目录 + 中间 PDF/MD 正文 + 右侧常驻批注/AI 栏」，手机插根 Type-C 线秒变轻办公桌面端。

---

## 三、Windows `H:\DoNote` ↔ S25 Edge ↔ 未来 iPad/iPhone：坚果云 WebDAV 同步架构

手机端、Windows 端与未来 Apple 端 100% 复用 `r171` 数据协议（`profile.records[]`、`profile.reading`、`md-marks`、`donote-mark-tombs`、`pdf-ink`、`DNE1` E2EE 加密、`Data/ai-hub-portable.json`），以 **坚果云 WebDAV** 作为唯一主力同步骨干：

### 坚果云 WebDAV 专项防坑与优化（必须前置设计）
坚果云 WebDAV 对请求频率有严格限流（免费版约 600 次/30 分钟，付费版约 1500 次/30 分钟，超限返回 `429`/`503`），且必须使用**应用密码**而非登录密码：
1. **清单优先（1 次请求判更新）**：打开 App 先只拉取单个 `manifest.json`（或比对 `ETag`），若版本哈希一致直接结束，**零多余请求**。
2. **增量去重附件（Content-Addressed Blobs）**：PDF / 图片按 SHA-256 哈希去重，已存在于坚果云的附件永不重复上传或下载；本地按需懒加载大 PDF。
3. **写操作防抖合并**：阅读翻页、高亮、改笔记先落本地 SQLite，采用 **5–10 秒防抖 + 退后台/关闭文档时合并成一次快照提交**，绝不每次按键都发 WebDAV 请求。
4. **限流退避与断网队列**：遇到 `429`/`503` 自动按 `Retry-After` 指数退避重试；离线编辑写入本地待同步队列，联网后自动 CRDT 无冲突合并。
5. **One UI 后台防杀**：以「打开 App 自动轻量拉取 + 退出/修改防抖推送」为主，辅以 `WorkManager`（仅 Wi-Fi + 非低电量）兜底，并在设置页提供一键跳转三星「应用电池用量 → 不受限制」与「坚果云应用密码配置引导」。

### 系统级快捷收集（Android `ACTION_SEND`）
- 注册系统分享菜单：在微信、Chrome、Samsung Internet、知乎、ArXiv 看到好文章或 PDF，点「分享 → DoNote」，自动以链接/正文/附件形式入库到待读列表，合并推送到坚果云后，Windows 和未来 iPad/iPhone 自动可见。

---

## 四、KMP 共享内核 + 双端真原生工程结构（Windows 先做安卓，Mac 接手做苹果）

因为你明确后续会补齐 **iPad / iPhone**，且目前主力开发机是 Windows（Mac 在家），最佳架构是 **单仓 KMP（Kotlin Multiplatform）**：
- **在 Windows 上**：编写并验证 100% 共享业务内核 `shared/` + S25 Edge 纯原生 Jetpack Compose 壳 `androidApp/`，直接无线调试装到 S25 Edge 日用。
- **回家用 Mac 时**：拉取同一个 Git 仓库，Gradle 一键将 `shared/` 编译为 `DoNoteCore.xcframework`，在 Xcode 中只需写纯原生 **SwiftUI + PDFKit + PencilKit（iPad Apple Pencil 手写）** 的 `iosApp/` 界面层——**坚果云 WebDAV、DNE1 加密、CRDT 合并、AI 流式引擎、便携凭证解密一行都不用重写！**

```text
DoNoteMobile/                    # 单仓 KMP 工程（Windows 与 Mac 共用）
├── shared/                      # 【100% 跨 Android + iOS 共享内核（Kotlin Multiplatform）】
│   ├── core-model/              # Profile / Record / Folder / ReadingProgress / PdfInk（JsonObject 未知字段透传）
│   ├── core-protocol/           # 桌面字节级互通：CRDT 合并、墓碑集合、DNE1 加解密、AiPortableVault 解密
│   ├── core-sync-webdav/        # 坚果云 WebDAV 引擎（Ktor Client + 限流退避 + 清单优先 + 增量 Blob）
│   ├── core-storage/            # SQLDelight / Room KMP（SQLite + FTS5 全文检索 + 离线队列）
│   └── core-ai/                 # Ktor SSE 流式问答 + 多模型配置读取（零额外后端）
├── androidApp/                  # 【当前在 Windows 开发：三星 S25 Edge 纯原生 Jetpack Compose】
│   ├── workspace/               # 总览（继续阅读/计划/置顶）、资料库、全局搜索、速记、设置与坚果云状态
│   ├── reader-pdf/              # PDFium 原生 120Hz 渲染 + 双栏切边 + 划词高亮/批注 + 只读展示 iPad 手写笔迹
│   ├── reader-md/               # Markwon + JLatexMath 原生公式 + 6 色高亮重锚定 + 轻量编辑
│   └── app/                     # Edge-to-Edge（AMOLED 纯黑）、超声波指纹 Keystore、系统分享接收
└── iosApp/                      # 【后续回家在 Mac + Xcode 开发：iPad / iPhone 纯原生 SwiftUI】
    └── (引用 shared 编译出的 DoNoteCore.xcframework，专注 SwiftUI + PDFKit + PencilKit)
```

> **跨端笔迹兼容性前瞻**：虽然 S25 Edge 无 S Pen 不画手写笔迹，但 `shared/core-model` 在 Phase 0 就预留 `pdf-ink` 归一化折线模型，将来你在 iPad 上用 Apple Pencil 做的批注，通过坚果云同步后，在 S25 Edge 和 Windows 上都能清晰显示。

---

## 五、在当前 Windows 电脑上的落地步骤（\$0 成本直连真机）

你的开发环境已经齐备（当前 Windows 电脑 + 一台 S25 Edge 手机），**不需要任何 Mac 或 \$99 开发者年费**：

### 准备阶段（1 天）
1. Windows 安装 **Android Studio**（内置 JDK 17 + Android SDK Platform 35）。
2. S25 Edge 开启「开发者选项 → **无线调试**」（Android 15 原生支持 Wi-Fi ADB，连插线都省了；首次大文件传输可用 USB-C 3.2 直连）。

### Phase 0：协议冻结与 Golden Test Vectors（3–5 天）
- 在 `H:\WorkSpace\DoNote_work\docs\protocol\` 固化 DoNote `r171` 协议契约。
- 用 Node 脚本从现有桌面代码导出标准测试夹具（`DNE1` 密文、CRDT 合并用例、`ai-hub-portable.json` 密文、6 色 MD 批注样本），确保 Android 端单元测试 100% 字节级通过后再写 UI。

### Phase 1：KMP 共享内核 + S25 Edge 骨架 + 坚果云同步（1–1.5 周）
- 创建 `DoNoteMobile` KMP 工程并直连 S25 Edge 无线调试跑通首个安装测试。
- 在 `shared/` 跑通 `core-protocol` 全部 Golden Tests 与**坚果云 WebDAV 客户端**（含限流退避、清单优先、增量 Blob 拉取）。
- 实现**超声波指纹解锁导入 `ai-hub-portable.json`** + 总览继续阅读 + 资料库浏览 + FTS5 秒搜 + AMOLED 纯黑主题。

### Phase 2：S25 Edge 核心阅读体验（1.5–2 周）
- **Markdown 精读器**：原生渲染 + LaTeX 公式（适合你的模拟 IC 笔记）+ **6 色高亮与批注**（与 Windows 双向完全一致）。
- **PDF 精读器**：PDFium 原生流式渲染 + 双击切边适配 6.7" 竖屏 + 划词高亮/批注 + 阅读页码自动回传桌面端。

### Phase 3：AI 助教 + 快捷收集 + 打包自用（1 周）
- 阅读器底抽屉「AI 助教问答」（流式输出，支持选中段落直接追问）。
- 系统「分享 → DoNote」快捷收集（微信/浏览器/PDF 一键入库）。
- 打出正式签名的 Release `.apk` 直接安装到 S25 Edge 日常使用（支持后续增量更新覆盖安装）。

---

## 六、风险与防坑清单

1. **绝不破坏 Windows 端数据**：所有同步模型必须保留未知 JSON 字段透传（如 `mindBraidStore`、`videoSubtitles`、`pdfEvidence`），并在写入前做只读演练（Dry-Run）与快照备份。
2. **One UI 后台杀进程**：绝不依赖「纯后台静默同步」作为唯一途径；采用「打开 App 即增量拉取 + 修改后防抖推送 + 充电/Wi-Fi 定时兜底」。
3. **超薄机身发热控制**：PDF 预渲染窗口严格限制在「当前页 ± 2 页」，搜索索引在首次导入时分批限速构建，避免触发 Snapdragon 8 Elite 温控降频。
