# DoNote 外置皮肤包开发与热更新规范（Theme Pack SDK v1.2）

> 本文档为 DoNote 外置皮肤生态的长期契约（`schemaVersion: 1`，SDK v1.2 向后完全兼容所有既有 v1.0 / v1.1 皮肤包）。任何开发者或用户均可基于本规范创建、热调试并分享自己的 DoNote 皮肤包，**无需修改或重新编译主程序**。

---

## 1. 目录位置、安装入口与热更新机制

- **存放路径**：所有外置皮肤包存放于用户数据目录下的 **`Data\themes\<id>\`**（例如 `H:\DoNote\Data\themes\pixel-guild\`）。
- **升级安全**：`Data\` 目录受 DoNote 在线更新器与卸载器保护——软件热升级、覆盖安装或迁移移动硬盘时不会覆盖你的皮肤包。
- **安装方式（三选一）**：
  1. 在 **设置 → 外观与阅读 → 外置皮肤包（支持热更新）** 中，直接**拖入皮肤文件夹或 `.zip` / `.dntheme`**（也可点击「导入文件夹」/「导入 ZIP」）；
  2. 将包含 `theme.json` 的皮肤文件夹直接拖到 DoNote 主窗口任意空白处；
  3. 点击 **「打开目录」**，将皮肤文件夹直接放入 `Data\themes\`（若需重命名触发重载，可点卡片右上角 `↻` 刷新）。
- **实时热重载**：修改皮肤包内的 `theme.json`、`.css` 或 `.js` 并保存后，宿主通过 `FileSystemWatcher` 在 **280 ms** 防抖窗口内完成校验、**双缓冲加载新版 CSS**（先挂载新样式再移除旧样式，无闪烁），并自动执行脚本生命周期 `unmount() → cleanup() → mount(ctx)`；不重启软件、不丢失正在编辑的记录或阅读位置。
- **应急安全回退**：按 **`Ctrl + Shift + Alt + 0`** 可在任意时刻一键卸载外置皮肤并切回内置 `默认` 主题。

---

## 2. 标准皮肤包目录结构与文件白名单

```text
<theme-id>/
├── theme.json            # [必需] Schema v1 清单文件（<= 256 KB）
├── preview.png           # [可选] 预览图（.png / .jpg / .jpeg / .webp / .gif / .svg）
├── styles/
│   ├── tokens.css        # [必需] 日/夜 CSS 语义变量
│   ├── shell.css         # [可选] 侧栏、顶栏、卡片、设置中心样式
│   └── modules.css       # [可选] 阅读器、研究工坊、写作台样式
├── runtime.js            # [可选] 自定义交互脚本（使用 DoNoteThemeSDK 注册）
└── assets/               # [可选] 图片、SVG 图标或本地字体（.woff2 / .woff / .ttf / .otf）
```

### 文件与体量白名单（宿主硬强制）
- **允许的文件扩展名（共 15 种）**：`.json`、`.css`、`.js`、`.svg`、`.png`、`.jpg`、`.jpeg`、`.webp`、`.gif`、`.woff2`、`.woff`、`.ttf`、`.otf`、`.md`、`.txt`。其余扩展名（如 `.exe`、`.mp3`、`.html` 等）及以 `.` 开头的隐藏目录在导入、导出与云端同步时会被自动过滤。
- **体量上限**：`theme.json <= 256 KB`；单文件 `<= 4 MB`；整包总大小 `<= 32 MB`；整包文件总数 `<= 240`。

---

## 3. `theme.json` 严格校验规范（Schema v1）

> 机器可读 JSON Schema 位于 [theme-pack-v1.schema.json](./theme-pack-v1.schema.json)（随安装包输出至 `docs/theme-pack-v1.schema.json`），在 VS Code 中配置 `$schema` 后可获得实时自动补全与报错提示。

```json
{
  "$schema": "../../docs/theme-pack-v1.schema.json",
  "schemaVersion": 1,
  "id": "my-custom-skin",
  "name": "我的自定义皮肤",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "一句话说明你的皮肤风格",
  "minAppVersion": "26.1174.0",
  "preview": "preview.png",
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
    "duration": 2720,
    "festive": true,
    "subtitle": "标 语",
    "inkLight": ["#6b492c", "#8b623e", "#c55342", "#4b9468"],
    "inkDark":  ["#efe6d5", "#dfb866", "#e28472", "#57c4b3"],
    "goldLight": "#d4a64a",
    "goldDark": "#dfb866",
    "snowLight": "rgba(212, 166, 74, 0.44)",
    "snowDark": "rgba(223, 184, 102, 0.70)",
    "bokehLight": ["rgba(212,166,74,0.18)", "rgba(197,83,66,0.10)"],
    "bokehDark": ["rgba(223,184,102,0.16)", "rgba(87,196,179,0.12)"],
    "subLight": "#6b492c",
    "subDark": "#dfb866"
  },
  "options": [
    { "key": "mySwitch", "type": "toggle", "label": "皮肤自定义开关", "desc": "会自动出现在设置中心", "default": true }
  ]
}
```

### 硬校验规则
- `additionalProperties: false`：顶层仅允许 Schema 定义的字段，不可随意添加未声明属性。
- `schemaVersion` 必须为整数 `1`；`name` 为必填且 `<= 60` 字符；`version` 需符合 SemVer（如 `1.0.0`）。
- `id` 必须匹配 `/^[a-z0-9][a-z0-9-]{1,39}$/`（2–40 位小写字母/数字/连字符），**必须与 `Data\themes\<id>` 文件夹名完全一致**，且禁止占用内置保留名（`default` / `warm` / `mist` / `sage` / `sand`）。
- `styles` 为必填字符串数组（1–8 个已存在的本地 `.css` 相对路径）；`scripts` 为可选数组（0–4 个已存在的本地 `.js` 相对路径）；严禁绝对路径、`:` 协议前缀或 `..` 路径穿越；所有 `.css` 禁止 `@import url('http(s)://...')`。
- `chrome` 与 `swatch` 中所有颜色必须为 7 位 `#RRGGBB` 十六进制值（不可用 3 位 `#fff`）。原生标题栏按 `chrome[light|dark]` → CSS `--dn-chrome-bg` → `--paper` 顺序读取四色（背景/文字/强调/底部分割线）。
- `splash`（可选）：外置开场动画主题自动注册进「设置 → 通用 → 开场动画风格」，其中 `duration` 范围 `1800–4000` ms，`inkLight` / `inkDark` 需为 4 色数组，`bokehLight` / `bokehDark` 需为 2 色数组。
- 若校验失败，设置中心卡片会直接以红色提示展示具体原因，不会激活破损皮肤。

---

## 4. 稳定 CSS 作用域、级联层与官方变量契约

启用皮肤 `<id>` 时，根节点 `<html>` 会自动挂载以下属性：
- `data-theme-pack="<id>"`
- `data-palette="ext:<id>"`
- `data-theme="light" | "dark"`
- `data-ui-style="classic"`
- `data-density="comfortable" | "compact"`
- `data-color-coding="subtle" | "balanced" | "vivid"`（用户语义色标强度：克制微光 / 清晰直觉 / 高辨识色条）
- `data-section-color="on" | "off"`（栏目与文件夹身份着色开关）
- `data-file-color="on" | "off"`（文件格式与阅读标签着色开关）

**强制约定**：所有样式规则必须以 `:root[data-theme-pack="<id>"]` 开头（夜间覆盖使用 `:root[data-theme="dark"][data-theme-pack="<id>"]`），确保与其他皮肤、内置主题及日夜切换完全隔离、零残留卸载。

### 官方级联层与 CSP 安全边界
- **CSS 级联层序**：`@layer donote.base, donote.theme-pack, donote.sanctuary;`
  - 未显式包入 `@layer` 的外置皮肤规则默认位于匿名最高业务层，天然优于 `donote.base`，无需滥用 `!important`；
  - `donote.sanctuary` 末尾护航层锁定阅读正文（`.pdf-page canvas` / `.textLayer` / `.katex` / `.md-preview-body` / `.milkdown` / `pre` / `code`）与设置关闭钮（`#desktopSettingsClose`）的可达性。
- **虚拟主机与 CSP**：工作台运行于 `https://yams-one.example`，外置皮肤资源通过只读虚拟主机 `https://themes.yams-one.example/<id>/` 加载。外部 `http(s)://` 脚本、字体与 `@import` 会被宿主校验或 WebView2 CSP 拦截，所有字体/图片请使用包内相对路径（或 `ctx.assetUrl(...)`）。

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

### 语义文件格式与栏目身份令牌表（SDK v1.2 新增，可选覆写）

主程序通过 `semantic-colors.css` 统一提供文件类型与栏目身份语义色，默认通过 `color-mix(..., var(--surface))` 自动吸附外置皮肤纸面。皮肤作者可**按需在日/夜 `tokens.css` 中覆写以下令牌**以贴合皮肤气质（例如水墨皮肤改用矿物朱砂/石绿/群青），无需重写业务选择器：

| 令牌组 | 标准变量名（成对定义：主体色 + `-fg` 高对比文字色） | 适用范围 |
|---|---|---|
| **8 类文件格式** | `--ft-pdf` / `--ft-ppt` / `--ft-md` / `--ft-doc` / `--ft-video` / `--ft-audio` / `--ft-image` / `--ft-web`（及各自 `-fg`） | 资料库画廊与列表格式标/占位封面、总览继续阅读、阅读器多开标签、写作台、研究工坊来源芯片、知识脉络与记录附件行 |
| **7 大栏目 + 创作三台** | `--cat-all` / `--cat-issue` / `--cat-journal` / `--cat-study` / `--cat-plan` / `--cat-resource` / `--cat-pinned` / `--cat-notes` / `--cat-studio` / `--cat-tree`（及 `-fg`） | 左侧主导航栏、栏目页顶栏色标、文件夹图标继承、记录卡片 `.kind` 与看板卡片 |
| **8 组自定义栏目槽** | `--cat-custom-0` ~ `--cat-custom-7`（及各自 `-fg`） | 用户新建自定义栏目的自动哈希色与手动自选识别色 |
| **语义混色强度** | `--sc-tint-mix`（浅 11% / 深 16%）· `--sc-border-mix`（浅 24% / 深 30%）· `--sc-cover-mix`（浅 9% / 深 14%） | 统一调节徽章淡底、描边与占位封面渐变融合比例 |

### 稳定关键 DOM 槽位与防破坏红线
1. **布局红线**：导航侧栏 `#workspaceRail` **严禁覆盖 `position: fixed`**（禁止改为 `relative` 或 `static`），否则会破坏全站主区流式排版。
2. **阅读净土红线**：PDF 页面（`.pdf-page` / `.textLayer`）、Markdown 预览（`.md-preview-body`）、Milkdown 编辑器（`.milkdown`）、KaTeX 公式（`.katex`）与代码块（`pre` / `code`）必须保留清晰可读的常规字体与 `>= 4.5:1` 对比度。
3. **无障碍红线**：正文字号与控件标签 **严禁小于 `12px`**，所有可交互控件点击热区应 **`>= 24px × 24px`**，禁止使用 `<button>` / `<a>` 之外不可聚焦的 `div` 充当按钮。
4. **语义色标协同红线（SDK v1.2）**：严禁对 `[data-file-tone]`、`[data-cat-tone]` 或 `.cover-format-pill` 使用 `!important` 暴力涂成单色，以免破坏用户的 `data-color-coding`（A/B/C 三档）与 `data-file-color` / `data-section-color` 开关；若覆写 `--ft-*` / `--cat-*`，必须同时提供浅色与深色两套值且文字对比度 `>= 4.5:1`。

---

## 5. Style Settings 富参数化（无需改 CSS 实时微调）

`theme.json` 的 `options` 数组（最多 16 项）支持四种标准控件，启用皮肤后自动呈现在「外观与阅读 → 外置皮肤包」下方并附带「恢复默认参数」按钮。所有 `key`（`^[a-zA-Z0-9_-]{1,32}$`）都会经 camelCase → kebab-case 转换（例如 `cardShadow` → `card-shadow`）映射至 `<html>`：

| `type` | 渲染控件 | 自动映射至 `<html>` | 细节约束 |
|---|---|---|---|
| `toggle` | 开关 | `data-tp-opt-<kebab>="true\|false"` | `default` 缺省时默认 `true` |
| `select` | 下拉选择（需 `choices`，`<=12` 项） | `data-tp-opt-<kebab>` 与 `--tp-opt-<kebab>` | 同时设置属性与 CSS 变量 |
| `range` | 滑块（需 `min` / `max` / `step` / `unit`） | `--tp-opt-<kebab>: <值><unit>` | 运行时自动 clamp 到 `[min, max]` |
| `color` | 取色器 | `--tp-opt-<kebab>: <#rrggbb>` | 必须为 `#RRGGBB` 6 位十六进制 |

---

## 6. 自定义脚本生命周期、安全信任与分发生态

### 6.1 脚本注册与零泄漏清理：`window.DoNoteThemeSDK`
声明了 `"scripts": ["runtime.js"]` 的皮肤包须严格使用 `DoNoteThemeSDK.register` 注册，并在 `ctx.onCleanup` 中回收所有观察者、定时器、事件监听与注入节点，否则热重载会引发事件叠加与内存泄漏：

```js
window.DoNoteThemeSDK?.register('my-custom-skin', {
  mount(ctx) {
    // ctx.id                 当前皮肤 id
    // ctx.revision           当前热重载修订号
    // ctx.origin             虚拟主机根地址（https://themes.yams-one.example/<id>）
    // ctx.manifest           已校验的 theme.json 清单对象
    // ctx.assetUrl(rel)      生成带 ?v=<rev> 防缓存版本号的包内资源 URL
    // ctx.getPref(k, def)    读取该皮肤的 options 偏好值
    // ctx.setPref(k, val)    写入偏好并触发 donote-theme-pack-pref 事件
    // ctx.swapIcon(el, svg)  无损替换图标（卸载时自动隐藏替代槽并恢复原图标）
    // ctx.restoreIcons()     手动恢复被 swapIcon 替换的全部图标
    // ctx.playBlip(kind)     播放内置轻柔 8-bit 合成音效（'click' | 'chime'，自动遵循系统减少动态偏好）
    // ctx.getScholarStats()        返回 { level, exp, curFloor, nextCeil, nextExpGap, pct, tierIndex, defaultTitle, records, resources, notes, solved, activeDays, unlockedAch }
    // ctx.setProfileCardSkin(spec) 声明式接管主程序左下角「统一身份成长卡」插槽（{ titles, renderEmblem, renderMeter, renderSubMeta, enabled, onClick }），卸载时宿主自动还原原版，禁止另起第二张重复卡片
    // ctx.refreshProfileCard()     当皮肤 Style Settings 变更时手动触发统一身份成长卡重绘
    // ctx.toast(msg)               调用主工作台底部轻量提示
    // ctx.onCleanup(fn)      注册卸载 / 热重载时必执行的清理回调

    const onPref = e => { if (e.detail?.themeId === ctx.id) { /* 响应设置开关 */ } };
    window.addEventListener('donote-theme-pack-pref', onPref);
    ctx.onCleanup(() => window.removeEventListener('donote-theme-pack-pref', onPref));
  },
  unmount() {
    // 可选：补充同步清理逻辑（大多数场景直接用 ctx.onCleanup 即可）
  }
});
```

### 6.2 脚本哈希信任模型（`scriptsSha256`）
- 宿主对声明的 `scripts` 拼接计算确定性 SHA-256（`scriptsSha256`）。
- **官方随包皮肤**：首次释放至 `Data\themes\` 时宿主实时比对安装包 `bundled-themes\<id>\` 的脚本哈希一致才签发 `officialBundledVerified: true`（不以 `id` 字符串直接放行）。
- **社区 / 自制脚本皮肤**：首次启用或导入新版导致 `scriptsSha256` 变化时，会弹出一次安全确认窗；在 `Data\themes\` 本地热编辑已信任皮肤时自动延续当前窗口信任以支持高频调试。

### 6.3 脚手架、云同步与静态社区索引
- **3 秒生成骨架**：
  ```bash
  node tools/create-theme-pack.mjs my-theme --name "我的书房" --author "YourName" --with-script --install
  ```
- **发布前自动化门禁校验**：
  ```bash
  node tools/tests/test-theme-packs.mjs
  ```
- **跨设备云同步**：点击「设置 → 外观与阅读 → 云端同步」，宿主通过已登录/已配置的私有云服务器（`donote-themes-v1` 独立命名空间，确定性 ZIP + SHA-256 去重，支持账号会话 12 小时提前续签与 401 自动恢复）同步 `Data\themes\` 下的有效皮肤包。
- **静态社区索引**：点击「社区索引」读取仅限 `HTTPS` 的索引 JSON（格式见 [themes-index.example.json](./themes-index.example.json)），宿主强制执行公网 DNS 防 SSRF 核验与下载包 **SHA-256 强制校验** 后方可执行原子替换安装。

参考官方完整示范：`themes/pixel-guild/`。
