/**
 * [INPUT]: 读取 localStorage 中的 donote-console-theme 主题偏好。
 * [OUTPUT]: 在首屏渲染前同步写入 documentElement.dataset.theme，替代内联脚本以满足严格 CSP (script-src 'self')。
 * [POS]: tools/cloud-console/ui 主题防闪烁初始化脚本。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
(function () {
  try {
    var t = localStorage.getItem('donote-console-theme') || 'light';
    document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light';
  } catch {
    document.documentElement.dataset.theme = 'light';
  }
})();
