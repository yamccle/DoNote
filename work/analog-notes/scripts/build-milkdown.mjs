/**
 * [INPUT]: 读取 scripts/milkdown-build/donote-milkdown-entry.ts 与隔离安装的 @milkdown/crepe@7.23.1，依赖 work/analog-notes/node_modules/esbuild。
 * [OUTPUT]: 编译生成懒加载离线引擎 work/analog-notes/public/milkdown-engine.mjs 与净化样式表 work/analog-notes/public/milkdown-engine.css。
 * [POS]: 离线可复现构建脚本，保障零运行时依赖新增、零外链字体/CDN 请求与完整 MIT 版权头。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const publicDir = path.join(appRoot, 'public');
const buildRoot = path.join(__dirname, 'milkdown-build');
const entryFile = path.join(buildRoot, 'donote-milkdown-entry.ts');
const outJs = path.join(publicDir, 'milkdown-engine.mjs');
const outCss = path.join(publicDir, 'milkdown-engine.css');

if (!existsSync(path.join(buildRoot, 'node_modules', '@milkdown', 'crepe'))) {
  throw new Error(`Missing @milkdown/crepe in ${buildRoot}. Run npm install in scripts/milkdown-build first.`);
}

const require = createRequire(path.join(appRoot, 'package.json'));
const esbuild = require('esbuild');

const legalBanner = `/*!
 * Milkdown Crepe v7.23.1 is licensed under the MIT License.
 * Copyright (c) 2021-present, Mirone & Milkdown Contributors
 *
 * DoNote offline ESM WYSIWYG Markdown engine bundle.
 */`;

await esbuild.build({
  entryPoints: [entryFile],
  outfile: outJs,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022', 'chrome114'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  banner: {
    js: legalBanner,
    css: legalBanner,
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  nodePaths: [path.join(buildRoot, 'node_modules')],
  plugins: [
    {
      name: 'skip-duplicate-katex-css',
      setup(build) {
        // DoNote 已在 notebook.html 预置完整本地字体版 katex/katex.min.css，跳过重复打包避免相对字体路径断裂
        build.onResolve({ filter: /^katex\/dist\/katex\.min\.css$/ }, () => ({
          path: 'donote-external-katex-css',
          namespace: 'donote-noop-css',
        }));
        build.onLoad({ filter: /.*/, namespace: 'donote-noop-css' }, () => ({
          contents: '/* KaTeX CSS provided locally by DoNote public/katex/katex.min.css */',
          loader: 'css',
        }));
      },
    },
  ],
  logLevel: 'info',
});

// 净化检查：剥离任何潜在的远程 Google Fonts / CDN @import，确保严格 CSP 100% 离线安全
if (existsSync(outCss)) {
  const rawCss = readFileSync(outCss, 'utf8');
  const cleanedCss = rawCss.replace(/@import\s+url\(\s*['"]?https?:\/\/[^)]+\)\s*;?/gi, '');
  if (cleanedCss !== rawCss) {
    writeFileSync(outCss, cleanedCss, 'utf8');
  }
}

const jsKb = (statSync(outJs).size / 1024).toFixed(1);
const cssKb = existsSync(outCss) ? (statSync(outCss).size / 1024).toFixed(1) : '0';
console.log(`Built Milkdown Crepe engine: milkdown-engine.mjs (${jsKb} KB), milkdown-engine.css (${cssKb} KB)`);
