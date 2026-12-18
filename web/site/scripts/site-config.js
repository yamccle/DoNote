/**
 * [INPUT]: 无外部输入，定义 donote.top 官网站点级配置与合规备案占位字段。
 * [OUTPUT]: 导出 SITE_CONFIG 常量，供 scripts/main.js 动态绑定网页端入口与备案页脚。
 * [POS]: web/site 官网单一配置真源；备案通过当天仅需填入 icpNumber 即可自动点亮合规页脚。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export const SITE_CONFIG = {
  brandName: 'DoNote',
  domain: 'donote.top',
  githubUrl: 'https://github.com/yamccle/DoNote',
  releasesPageUrl: 'https://github.com/yamccle/DoNote/releases',
  modelsReleaseUrl: 'https://github.com/yamccle/DoNote/releases/tag/models-2026-11-23',
  webAppUrl: 'https://app.donote.top',
  // 本地联调预览时若为 localhost，自动允许跳转到本地网页端端口
  localWebAppUrl: 'http://127.0.0.1:4174',
  copyrightYear: '2026',
  // ── ICP 与公安备案（备案通过后填入字符串，页脚自动渲染合规超链接）──
  icpNumber: '渝ICP备2026033706号-1',
  icpUrl: 'https://beian.miit.gov.cn/',
  mpsNumber: '',
  mpsCode: ''
};
