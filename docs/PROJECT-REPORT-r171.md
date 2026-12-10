# DoNote r171（26.1171.0117）项目交接报告

> 日期：2026-12-10  
> 基线：`r169`（`26.1169.0115`） → 目标：`r171`（`26.1171.0117`）  
> 源码提交：`d77ac1a`（分支 `work/r142-installer`）  
> 产物目录：`outputs/r171/`（本地 `H:\DoNote` 已同步至 `26.1171.0117`）

---

## 一、交付产物清单

| 产物 | 大小 | SHA-256 | 说明 |
|---|---:|---|---|
| `outputs/r171/DoNote-Update-26.1169.0115-to-r171.zip` | 840,900 B | `2fbb72de37a15a4cf52cc29421281d2a884dd3ab534c70fd93e4937f4ede9829` | **增量更新包**（49 个差异文件，直接由 `r169` 升级至 `r171`） |
| `outputs/r171/DoNote-r171-release.json` | 1,666 B | `8c86e8a122dfae8a6af5a0a2bf89f0b1d73b584bc68ebaa372640210d6049481` | RSA-2048 + SHA-256 签名发布清单 |
| `outputs/r171/SHA256SUMS.txt` | 382 B | — | 全产物校验和清单 |
| `outputs/r171/DoNote-Windows-x64-r171.zip` | 1,096,528,764 B | `c637295f93c471442165750424a6d07fba1451a9e3a6aa6f939dbc74f17fdc39` | 完整便携包（供后续版本作增量基线） |
| `outputs/r171/DoNote-Setup-x64-r171.exe` | 1,096,721,332 B | `b4f735ab8855837c9d0580860b9c32f4e1679e8eab7eaa570139bc1ea76783b6` | Windows 安装向导 |

---

## 二、本轮核心变更（`r169 → r171`）

### 1. 并入并加固 `ui-opt-r170`（提交 `c8592b6`）
- **Web 无障碍与主题修复**：
  - 修复空间工作台暗色模式默认配色覆盖暗色表面导致正文不可读（`spatial-shell.css` 追加 `:not([data-theme="dark"])`）。
  - 修复 `--ink-muted` / `--ink-soft` 死变量导致暗色 28 处对比度不足；Milkdown 主按钮与有序列表序号适配亮/暗对比度。
  - 修复任务托盘压住批注侧栏页脚、窄屏批注侧栏遮挡正文、英文模式缺失 18 条词条与导轨双行标签、PDF 工具栏与侧栏重名、首页双卡 `align-items: stretch` 过度留白。
  - 新增 `workspace-touch.css` 将 `<24px` 控件补齐至 `≥24px` 可点击热区（含透明伪元素外扩色点与自绘勾选框）。
  - 静态门禁 `tools/tests/test-static-gate.mjs` 补强 `font:` 简写解析与 `font-size:0` 数量审计（上限 12）。
- **全站交互动效**：
  - 新增 `workspace-transitions.css`（按压回弹、导轨指示条动画、弹出层/抽屉/侧栏过渡、完整 `prefers-reduced-motion` 降级）与 `workspace-exit-motion.js`（用户关闭浮窗与 Toast 130ms 退场动画）。
- **原生窗口外壳（`work/desktop/WindowChrome.cs`）**：
  - 引入 `GetDpiForWindow` P/Invoke 修复高 DPI 窗口初态缩放；边框厚度改读系统 `SM_CXSIZEFRAME + SM_CXPADDEDBORDER`；角落命中改为交集消除 `8×8` `HTCLIENT` 死核；标题栏关闭按钮启用 `SmoothingMode.AntiAlias` 并居中最小化横线；标题栏底色与 `--paper` 对齐。
- **并入回归修复**：
  - 在 `workspace-transitions.css` 中将 `.library-folder-more` 与 `.library-folder-card` 从 `:active { translate: 0 1px }` 排除，解决窄屏文件夹操作钮指针拦截。
  - 在 `workspace-exit-motion.js` 中监听 `beforetoggle`，在 popover 进入顶层前同步收尾退场中的模态浮窗，避免误关随后打开的设置面板/菜单；同步完善 `workspace-excerpts.mjs` 对 `#backup` 隐藏态等待。

### 2. 修复「研究工坊」点击数秒延迟（提交 `d77ac1a`）
- **根因**：`research-studio.js` 在 `openStudio()` 中先 `await refreshSources()` 再调用 `dialog.showModal()`；且 `evidence-engine.js` 的 `listSources()` 对每份 PDF/PPT/视频串行 `await inspectAttachmentReadiness()`，资料库文档较多时阻塞数秒。
- **修法**：
  - `research-studio.js`：立即执行 `dialog.showModal()`（首次列表为空时显示「正在读取资料清单…」），再异步刷新列表。
  - `evidence-engine.js`：`listSources()` 改为 **8 路并发批次**读取附件索引状态，保持原排序不变。
- **实测**：Playwright 下点击打开研究工坊耗时 `openedAt: 28.9ms`、`readyAt: 30.2ms`。

---

## 三、验证门禁结果

`tools/release.ps1`（`r171` / `26.1171.0117`）全量自动化门禁 **9/9 类全部通过**：
- `static-gate`：224 文件 ≤800 行，120 经典脚本 + 34 ES 模块通过 ESLint & TS
- `release-consistency` / `desktop-shell-integrity`
- `test-sync-and-crdt`、`test-browser-audit`、`test-research-studio`（10/10 检索 p95=9.2ms）、`repro-highlight`、`test-md-preview`、`test-reasoning`、`test-ppt-media`
- `test-workspace`（16 项全通）、`test-cloud-backup`（网盘 + WebDAV）、`test-translation-acceleration`
- `upgrade-and-rollback`（`26.1169.0115 → 26.1171.0117` 默认/自定义数据目录升级与失败回滚）、`online-update-chain`、`setup-installer`、`package-checksums`、`rsa-manifest-signature`

---

## 四、接手注意事项

1. **空间工作台强调色变化**：`ui-opt-r170` 将 104 处硬编码蓝统一到 `var(--accent)`，经典工作台仍为蓝色（`#365cc6`），空间工作台默认墨绿主题（`#235c47`）下原蓝色强调统一呈现墨绿。如后续需回退空间模式强调色，可针对空间相关选择器恢复蓝色令牌。
2. **安全与目录约束**：严禁提交或读取 `H:\WorkSpace\.donote-signing\release-signing-private.xml`；禁止触碰 `H:\DoNote\Data`、`H:\DoNote\models`、`H:\DoNote\video-runtime`。
3. **GitHub 发布提示**：如需发布至 GitHub Releases，按既定策略仅上传 `DoNote-Update-26.1169.0115-to-r171.zip`、`DoNote-r171-release.json` 与 `SHA256SUMS.txt`（跳过 1GB+ 完整包与安装器）。
