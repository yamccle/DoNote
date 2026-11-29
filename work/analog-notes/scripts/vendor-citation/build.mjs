/**
 * [INPUT]: 读取同目录 entry.mjs 与 @citation-js/* 离线解析插件，调用 esbuild 打包器。
 * [OUTPUT]: 生成浏览器可直接加载且完全剥离网络请求的 public/citation-engine.js 单文件 IIFE。
 * [POS]: 离线引文解析引擎的预构建脚本，拦截并禁用 sync-fetch-undici 在线请求能力。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const directory = fileURLToPath(new URL('.', import.meta.url));

await build({
  absWorkingDir: directory,
  entryPoints: ['entry.mjs'],
  outfile: path.join(directory, '../../public/citation-engine.js'),
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  banner: { js: '/*! Citation.js 0.9.0 and bundled dependencies. See CitationJS-LICENSES.txt. */' },
  plugins: [{
    name: 'offline-citation-import',
    setup(builder) {
      // Local BibTeX and RIS parsing never requires the core Node HTTP client.
      builder.onResolve({ filter: /^sync-fetch-undici$/ }, () => ({
        path: 'sync-fetch-undici', namespace: 'offline-citation-import',
      }));
      builder.onLoad({ filter: /.*/, namespace: 'offline-citation-import' }, () => ({
        contents: 'module.exports = () => { throw new Error("Citation HTTP is unavailable in DoNote"); };',
      }));
    },
  }],
});
