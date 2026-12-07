# DoNote 工作台构建

> L2 | 项目规则见仓库根部 AGENTS.md。

- `workspace-assets.mjs` 读取模板。只处理本地脚本和样式引用。
- `build-desktop-workspace.mjs` 作为桌面工作台单一真相构建入口，生成 WebView2 工作台并默认注入完整桌面壳层（CSP、设置面板、启动画与桌面扩展脚本），与 `work/desktop/build.ps1` 及热更新完全同源。
- `build-mindbraid.mjs` 与 `mindbraid-build/`（`obsidian-browser-shim.ts`、`donote-engine-entry.ts`）从 `vendor/mindbraid/` 离线构建懒加载 ESM 引擎 `mindbraid-engine.mjs` 与样式表 `mindbraid-engine.css`。
- `build-offline.mjs` 生成便携 HTML。该入口继续内联应用资源。

[PROTOCOL]: Update this header on change, then check AGENTS.md
