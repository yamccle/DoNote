# DoNote 工作台前端（`work/analog-notes`）

本目录承载 DoNote 本地优先工作台与多模态阅读器的纯原生前端源码（零运行时框架依赖）：

- `public/`：工作台 HTML 骨架（`notebook.html`）、样式系统与各业务模块（见 `public/AGENTS.md`）。
- `scripts/build-desktop-workspace.mjs`：供桌面端 `work/desktop/build.ps1` 调用，生成同源静态 `workspace/` 目录。
- `scripts/build-offline.mjs`：生成内联脚本与样式的便携单文件离线 HTML。
- `scripts/workspace-assets.mjs`：桌面端与单文件构建共享的本地资源遍历器。
