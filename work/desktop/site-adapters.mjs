/**
 * [INPUT]: 公开页面 HTML、文章地址
 * [OUTPUT]: 正文优先的图片、样式队列及动态页面信号
 * [POS]: 桌面静态采集站点规则
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

const rules = [
  [/^mp\.weixin\.qq\.com$/, ['#js_content']],
  [/^blog\.csdn\.net$/, ['#content_views']],
  [/(^|\.)zhihu\.com$/, ['.Post-RichText', '.RichContent-inner']],
  [/(^|\.)juejin\.cn$/, ['.markdown-body']],
  [/(^|\.)bilibili\.com$/, ['.article-holder']]
];
const attrs = tag => Object.fromEntries([...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
  .map(m => [m[1].toLowerCase(), (m[2] || m[3] || m[4] || '').replace(/&(?:amp|#38);/gi, '&').trim()]));
function best(set) {
  return (set || '').split(',').map(s => s.trim().split(/\s+/)).sort((a,b) => (parseFloat(b[1])||1)-(parseFloat(a[1])||1))[0][0];
}
export function scanArticle(html, url) {
  const selectors = [...(rules.find(([host]) => host.test(new URL(url).hostname))?.[1] || []), 'article','main','@main','body'];
  const clean = html.replace(/<!--[\s\S]*?-->|<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const stack = [], roots = new Map(), styles = [], all = { images: [], text: '' };
  let picture = '', last = 0;
  for (const match of clean.matchAll(/<(\/?)([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const tag = match[2].toLowerCase(), parent = stack.at(-1);
    const text = clean.slice(last, match.index).trim();
    last = match.index + match[0].length;
    if (!parent?.skip && text) {
      all.text += text;
      for (const root of parent?.roots || []) root.text += text;
    }
    if (match[1]) {
      if (tag === 'picture') picture = '';
      const index = stack.findLastIndex(e => e.tag === tag);
      if (index >= 0) stack.length = index;
      continue;
    }
    const a = attrs(match[0]);
    const skip = parent?.skip || ['nav','aside','footer'].includes(tag) ||
      /(?:^|\s)(?:recommend-box|recommend-item-box|article-bar-top|passport-login-container|hide-article-box|advertisement)(?:\s|$)/.test(a.class);
    const active = parent?.roots || [];
    let current = active;
    if (!skip) {
      const key = selectors.find(s => s === tag || s === '#'+a.id || s === '@'+a.role ||
        (s.startsWith('.') && a.class?.split(/\s+/).includes(s.slice(1))));
      if (key && !roots.has(key)) {
        const root = { images: [], text: '' };
        roots.set(key, root);
        current = active.concat(root);
      }
      if (tag === 'link' && /stylesheet/i.test(a.rel) && styles.length<3 && a.href) styles.push(a.href);
      if (tag === 'source' && !picture) picture = best(a.srcset);
      const image = tag === 'img' && (a['data-src'] || a['data-actualsrc'] || a['data-original'] ||
        a['data-lazy-src'] || a['data-echo'] || picture || best(a.srcset) || a.src);
      const bg = /background(?:-image)?\s*:[^;]*?url\(\s*['"]?([^'")]+)/i.exec(a.style)?.[1];
      for (const src of [image,bg]) if (src && !/^data:/i.test(src)) {
        all.images.push(src);
        for (const root of current) root.images.push(src);
      }
    }
    if (!/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(tag) &&
        !match[0].endsWith('/>') && stack.length < 512) stack.push({tag,skip,roots:current});
  }
  const key = selectors.find(k => roots.has(k));
  const root = roots.get(key) || all;
  return { images: root.images, styles, selector: key === '@main' ? '[role="main"]' : key === 'body' ? '' : key,
    dynamic: root.text.length < 120 || /安全验证|验证码验证|verify you are human/i.test(root.text.slice(0,500)) };
}
