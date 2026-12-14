# DoNote 外置皮肤包开发与热更新规范（Theme Pack SDK v1）

> 本文档为 DoNote 外置皮肤生态的长期契约（`schemaVersion: 1`）。任何开发者或用户均可基于本规范创建、热调试并分享自己的 DoNote 皮肤包，**无需修改或重新编译主程序**。

---

## 1. 目录位置与热更新机制

- 所有外置皮肤包存放于用户数据目录下的 **`Data\themes\<id>\`**（例如 `H:\DoNote\Data\themes\pixel-guild\`）。
- `Data\` 受 DoNote 在线更新器与卸载器保护：软件升级不会覆盖你的皮肤包，且可随移动硬盘跨电脑携带。
- **安装方式（三选一）**：
  1. 在 **设置 → 通用 → 外置皮肤包** 中，直接**拖入皮肤文件夹或 `.zip` / `.dntheme`**；
  2. 将包含 `theme.json` 的皮肤文件夹直接拖到 DoNote 主窗口任意空白处；
  3. 点击 **「打开皮肤目录」**，直接把文件夹放进 `Data\themes\`。
- **实时热重载**：修改皮肤包内的 `theme.json`、`.css` 或 `.js` 并保存后，宿主会在 280ms 内自动完成校验、双缓冲刷新 CSS 并重新执行脚本 `unmount() → mount(ctx)`，无需重启软件、不丢失正在编辑的记录或 PDF 阅读位置。
- **应急安全回退**：按 **`Ctrl + Shift + Alt + 0`** 可在任意时刻一键卸载外置皮肤并切回内置 `默认` 主题。

---

## 2. 标准皮肤包目录结构

```text
<theme-id>/
├── theme.json            # [必需] Schema v1 清单文件（<= 256 KB）
├── preview.png           # [可选] 预览图（.png / .jpg / .webp / .svg）
├── styles/
│   ├── tokens.css        # [必需] 日/夜 CSS 语义变量
│   ├── shell.css         # [可选] 侧栏、顶栏、卡片、设置中心样式
│   └── modules.css       # [可选] 阅读器、研究工坊、空间工作台样式
├── runtime.js            # [可选] 自定义交互脚本（使用 DoNoteThemeSDK 注册）
└── assets/               # [可选] 图片、SVG 图标或本地字体（.woff2 / .ttf）
```

---

## 3. `theme.json` 严格校验规范（Schema v1）

> 机器可读 JSON Schema 已内置在 [theme-pack-v1.schema.json](./theme-pack-v1.schema.json)（随安装包输出至 `docs/theme-pack-v1.schema.json`），在 VS Code 中编辑 `theme.json` 时可获得实时自动补全与报错提示。

```json
{
  "schemaVersion": 1,
  "id": "my-custom-skin",
  "name": "我的自定义皮肤",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "一句话说明你的皮肤风格",
  "minAppVersion": "26.1174.0",
  "styles": ["styles/tokens.css", "styles/shell.css"],
  "scripts": ["runtime.js"],
  "swatch": {
    "primary": "#c55342",
    "accent": "#d4a64a",
    "surface": "#f8f1e2",
    "shape": "pixel"
  },
  "chrome": {
    "light": { "background": "#efe4cc", "text": "#2c2016", "accent": "#c55342", "divider": "#6b492c" },
    "dark":  { "background": "#161b2b", "text": "#efe6d5", "accent": "#dfb866", "divider": "#8e7244" }
  },
  "splash": {
    "label": "自定义开场动画名",
    "subtitle": "标 语",
    "inkLight": ["#6b492c", "#8b623e", "#c55342", "#4b9468"],
    "inkDark":  ["#efe6d5", "#dfb866", "#e28472", "#57c4b3"]
  },
  "options": [
    { "key": "mySwitch", "type": "toggle", "label": "皮肤自定义开关", "desc": "会自动出现在设置中心", "default": true }
  ]
}
```

### 硬校验规则
- `schemaVersion` 必须为整数 `1`。
- `id` 必须匹配 `/^[a-z0-9][a-z0-9-]{1,39}$/`，**必须与文件夹名完全一致**，且禁止占用内置名（`default` / `warm` / `mist` / `sage` / `sand`）。
- `styles` 为必填字符串数组（1–8 个相对 `.css` 路径），`scripts` 为可选数组（0–4 个相对 `.js` 路径）；严禁 `..` 路径穿越或绝对路径；单文件上限 4 MB，整包上限 32 MB、240 文件。
- `chrome` 中所有颜色必须为 7 位 `#RRGGBB` 十六进制值，用于同步 Windows 自绘标题栏。
- 若校验失败，设置中心卡片会直接显示红色报错原因，方便你即时修复。

---

## 4. 稳定 CSS 作用域与官方变量契约

启用皮肤 `<id>` 时，根节点 `<html>` 会自动挂载：
- `data-theme-pack="<id>"`
- `data-palette="ext:<id>"`
- `data-theme="light" | "dark"`
- `data-ui-style="classic" | "spatial"`

**强烈建议所有样式规则均以 `:root[data-theme-pack="<id>"]` 为前缀**，确保与内置主题和日夜切换完全正交。

### 核心语义变量表（长期向后兼容）

| 变量名 | 用途 | 变量名 | 用途 |
|---|---|---|---|
| `--paper` / `--bg` | 主工作台画布底色 | `--surface` | 顶层卡片、弹窗表面 |
| `--surface-soft` | 次级底板、输入槽 | `--surface-hover` | 悬停态表面 |
| `--ink` / `--text` | 主正文文字（对比度 `>= 4.5:1`） | `--text-soft` / `--muted` | 次级与辅助说明文字 |
| `--line` / `--field-border` | 分割线与控件边框 | `--strong` / `--on-strong` | 主按钮背景与前景文字 |
| `--accent` / `--ok` / `--warn` / `--danger-ink` | 强调、成功、警示、错误语义色 | `--radius-control` / `--radius-card` / `--radius-float` | 控件、卡片、浮窗圆角 |
| `--shadow-card` / `--shadow-float` | 卡片与弹窗阴影 | `--dn-chrome-bg` | 标题栏底色兜底 |
| `#desktopSettings` 内 `--st-*` | 设置中心侧栏/主区/卡片/分割线令牌 | `--heat-1` / `--heat-2` / `--heat-3` | 活跃热力图三级阶梯 |

### 稳定关键 DOM 槽位
- 导航侧栏：`#workspaceRail`（**切勿覆盖其 `position: fixed`**，否则会破坏主区排版）
- 顶栏与原版标志：`.topbar`、`.workspace-brand-mark`
- 首页卡片：`#homeResume`、`#homePlans`、`.box`、`.spatial-bento-card`
- 设置中心：`#desktopSettings`、`.settings-sidebar`、`.settings-card`
- 阅读器与研究工坊：`#reader.reader-enhanced`、`#researchStudioDialog`、`#studioChatPane`

### 阅读净土设计红线
1. PDF 页面（`.pdf-page` / `.textLayer`）、Markdown 预览（`.md-preview-body`）、Milkdown 编辑器（`.milkdown`）、KaTeX 公式（`.katex`）与代码块（`pre` / `code`）**应保留清晰可读的常规字体与高对比度**。
2. 全站字号应遵循 `>= 12px` 规范，交互热区 `>= 24px`。

---

## 5. Style Settings 富参数化（无需改 CSS 实时微调）

`theme.json` 的 `options` 数组支持四种标准控件，启用皮肤后自动呈现在设置中心并带一键「恢复默认参数」按钮：

| `type` | 渲染控件 | 自动映射至 `<html>` | 示例用法 |
|---|---|---|---|
| `toggle` | 开关 | `data-tp-opt-<kebab>="true\|false"` | 控制附加组件或音效 |
| `select` | 下拉选择（需 `choices`） | `data-tp-opt-<kebab>` 与 `--tp-opt-<kebab>` | 切换木纹强度、边框风格 |
| `range` | 滑块（需 `min`/`max`/`step`/`unit`） | `--tp-opt-<kebab>: <值><unit>` | 实时调节圆角、硬阴影深度 |
| `color` | 取色器（`#RRGGBB`） | `--tp-opt-<kebab>: <#hex>` | 用户自由替换主题强调色 |

## 6. CSS 级联层序与脚手架工具

- 主程序声明了官方级联层序 `@layer donote.base, donote.theme-pack, donote.sanctuary;`；未分层的外置皮肤 CSS 天然拥有高于 `donote.base` 的优先级，而 `donote.sanctuary` 守护 PDF/KaTeX/代码块清晰度与设置关闭按钮可达性。
- **3 秒生成新皮肤骨架**：
  ```bash
  node tools/create-theme-pack.mjs my-theme --name "我的书房" --author "YourName" --with-script --install
  ```
- **跨设备云同步与静态社区索引**：
  - 点击「云端同步」自动通过已配置的私有云服务器（`donote-themes-v1` 独立命名空间）去重同步 `Data\themes\` 下的皮肤包；
  - 点击「社区索引」可读取静态 HTTPS 索引 JSON（格式见 `docs/themes-index.example.json`），宿主强制执行公网防 SSRF 与 SHA-256 哈希校验后再安装。

## 7. 自定义脚本生命周期：`window.DoNoteThemeSDK`

如果皮肤包在 `theme.json` 中声明了 `"scripts": ["runtime.js"]`，首次启用时会向用户弹出一次信任确认。脚本必须通过 `DoNoteThemeSDK.register` 注册，并将所有副作用交给 `ctx.onCleanup` 回收，以支持无泄漏热重载：

```js
window.DoNoteThemeSDK?.register('my-custom-skin', {
  mount(ctx) {
    // ctx.id            当前皮肤 id
    // ctx.manifest      已校验的 theme.json 对象
    // ctx.assetUrl(rel) 生成带防缓存版本号的包内资源 URL
    // ctx.getPref(k, d) / ctx.setPref(k, v) 读写该皮肤的 options 开关状态
    // ctx.swapIcon(el, svgMarkup) 无损替换图标（卸载时自动还原原图标）
    // ctx.playBlip('click' | 'chime') 内置轻柔 8-bit 合成音效
    // ctx.getScholarStats() 获取基于真实记录的学者统计数据
    // ctx.onCleanup(fn) 注册卸载与热重载时自动执行的清理回调

    const onPref = e => { if (e.detail?.themeId === ctx.id) { /* 响应设置开关 */ } };
    window.addEventListener('donote-theme-pack-pref', onPref);
    ctx.onCleanup(() => window.removeEventListener('donote-theme-pack-pref', onPref));
  }
});
```

参考官方完整示范：`themes/pixel-guild/`。
