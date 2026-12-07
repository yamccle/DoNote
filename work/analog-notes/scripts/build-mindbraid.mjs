/**
 * [INPUT]: 读取 work/analog-notes/vendor/mindbraid 源码与 scripts/mindbraid-build 适配入口，依赖 work/analog-notes/node_modules/esbuild 与 fflate。
 * [OUTPUT]: 编译生成懒加载离线引擎 work/analog-notes/public/mindbraid-engine.mjs 与样式表 work/analog-notes/public/mindbraid-engine.css。
 * [POS]: 离线可复现构建脚本，保障零运行时依赖新增与 MIT 版权头完整保留。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const publicDir = path.join(appRoot, 'public');
const vendorDir = path.join(appRoot, 'vendor', 'mindbraid');
const entryFile = path.join(__dirname, 'mindbraid-build', 'donote-engine-entry.ts');
const shimFile = path.join(__dirname, 'mindbraid-build', 'obsidian-browser-shim.ts');
const fflateShimFile = path.join(__dirname, 'mindbraid-build', 'fflate-compat-shim.ts');
const outJs = path.join(publicDir, 'mindbraid-engine.mjs');
const outCss = path.join(publicDir, 'mindbraid-engine.css');

if (!existsSync(vendorDir)) {
  throw new Error(`Missing vendored MindBraid source at ${vendorDir}`);
}

const require = createRequire(path.join(appRoot, 'package.json'));
const esbuild = require('esbuild');

const legalBanner = `/*!
 * MindBraid is licensed under the MIT License.
 * Copyright (c) 2026 Soren-ac
 *
 * Bundled third-party software:
 * fflate 0.8.3 - Copyright (c) 2026 Arjun Barrett - MIT License
 *
 * DoNote offline ESM bundle built from vendored MindBraid v0.1.12 source.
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
  banner: { js: legalBanner },
  loader: {
    '.md': 'text',
    '.svg': 'text',
  },
  nodePaths: [path.join(appRoot, 'node_modules')],
  alias: {
    obsidian: shimFile,
  },
  plugins: [
    {
      name: 'fflate-07-compat',
      setup(build) {
        build.onResolve({ filter: /^fflate$/ }, (args) => {
          if (path.resolve(args.importer) === path.resolve(fflateShimFile)) return null;
          return { path: fflateShimFile };
        });
      },
    },
  ],
  logLevel: 'info',
});

copyFileSync(path.join(vendorDir, 'styles.css'), outCss);

const jsKb = (statSync(outJs).size / 1024).toFixed(1);
const cssKb = (statSync(outCss).size / 1024).toFixed(1);
console.log(`Built MindBraid engine: mindbraid-engine.mjs (${jsKb} KB), mindbraid-engine.css (${cssKb} KB)`);
