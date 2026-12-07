/**
 * [INPUT]: 桥接 work/analog-notes/node_modules/fflate (0.7.4) 与 MindBraid 上游所使用的 fflate 0.8.x API。
 * [OUTPUT]: 导出兼容 0.8.x `{ out?: Uint8Array }` 选项对象的 inflateSync / unzlibSync 及透传其余 fflate 导出。
 * [POS]: 供 build-mindbraid.mjs 打包时通过 esbuild 插件替换 vendor/mindbraid 内的 fflate 导入，免升级 package.json 依赖。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import * as rawFflate from 'fflate';

export { strToU8, zip, zipSync, zlibSync } from 'fflate';

export function inflateSync(
  data: Uint8Array,
  opts?: Uint8Array | { out?: Uint8Array }
): Uint8Array {
  const out = opts instanceof Uint8Array ? opts : opts?.out;
  return out ? rawFflate.inflateSync(data, out) : rawFflate.inflateSync(data);
}

export function unzlibSync(
  data: Uint8Array,
  opts?: Uint8Array | { out?: Uint8Array }
): Uint8Array {
  const out = opts instanceof Uint8Array ? opts : opts?.out;
  return out ? rawFflate.unzlibSync(data, out) : rawFflate.unzlibSync(data);
}
