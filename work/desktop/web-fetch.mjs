/**
 * [INPUT]: 从标准输入读取网页抓取请求（kind: page | assets | bundle）。
 * [OUTPUT]: 校验公网 IP 防护 SSRF，复用 TLS Keep-Alive 与 gzip/br 流式限额解压，单进程并发抓取正文与配图样式落盘，输出 NDJSON 进度与清单地址。
 * [POS]: 桌面端网页离线收藏工作进程（ai-bridge/workers/web-fetch.mjs），消除双进程冷启动与慢图队头阻塞。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scanArticle } from './site-adapters.mjs';
import zlib from 'node:zlib';

const maxHtmlBytes = 100 * 1024 * 1024;
const maxImageBytes = 8 * 1024 ** 2;
const maxStyleBytes = 90 * 1024;
const perAssetTimeoutMs = 8000;
const totalAssetsBudgetMs = 45000;
const assetConcurrency = 6;
const localSuffix = /(?:^|\.)(?:localhost|local|internal|lan|test|onion|invalid|home\.arpa)$/i;
const trackerHostPattern = /(?:^|\.)(?:google-analytics\.com|googletagmanager\.com|doubleclick\.net|hm\.baidu\.com|cnzz\.com|facebook\.net|hotjar\.com|clarity\.ms)$/i;
const imageType = /^image\/(?:png|jpeg|gif|webp|avif|svg\+xml)$/i;

function sniffImageMime(rawMime, bytes) {
  let mime = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg') mime = 'image/jpeg';
  else if (mime === 'image/x-png') mime = 'image/png';
  if (imageType.test(mime)) return mime;
  if (!bytes || bytes.length < 4) return null;
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
      && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A) return 'image/png';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') return 'image/avif';
  }
  const head = bytes.subarray(0, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^<svg\b/i.test(head) || (/^<\?xml\b/i.test(head) && /<svg\b/i.test(head))) return 'image/svg+xml';
  return null;
}

function maybeImageMime(mime) {
  return !mime || mime.startsWith('image/') || mime === 'application/octet-stream' || mime === 'binary/octet-stream';
}
const addressesByHost = new Map();
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 12, timeout: 10000 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 12, timeout: 10000 });

function publicAddress(value) {
  let url;
  try { url = new URL(value); } catch {}
  const host = url?.hostname.replace(/\.$/, '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.port || value.length > 2048 || !host.includes('.') || isIP(host) ||
      localSuffix.test(host)) {
    throw new Error('仅支持公开的 HTTP / HTTPS 网页地址。');
  }
  url.hash = '';
  return url;
}

function publicIp(address) {
  if (isIP(address) === 6) {
    if (!/^[23][\da-f]{3}:/i.test(address) || /^(?:2002|2001:db8|3fff):/i.test(address)) return false;
    const [first, second] = address.split(':');
    return first !== '2001' || parseInt(second || '0', 16) > 0x1ff;
  }
  const [a, b, c] = address.split('.').map(Number);
  return isIP(address) === 4 && a > 0 && a < 224 && ![10, 127].includes(a) &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && [0, 2].includes(c)) || (b === 88 && c === 99))) &&
    !(a === 198 && ([18, 19].includes(b) || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

async function resolvePublicAddresses(host, signal) {
  const entries = await lookup(host, { all: true });
  if (!entries.length || !entries.every(entry => /^198\.(?:18|19)\./.test(entry.address))) return entries;
  if (process.env.DONOTE_ALLOW_DOH_FALLBACK !== '1') {
    throw new Error('检测到系统代理返回虚拟内网地址（Fake-IP），为保护隐私未向第三方 DNS 发送域名；请关闭代理 TUN Fake-IP 模式后重试。');
  }
  const dnsSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  for (const [type, family] of [[1, 4], [28, 6]]) {
    const query = new URLSearchParams({ name: host, type: String(type), edns_client_subnet: '0.0.0.0/0' });
    const response = await fetch('https://dns.google/resolve?' + query, { redirect: 'error', signal: dnsSignal });
    if (!response.ok) break;
    const data = await response.json();
    if (data.Status !== 0 || data.TC) break;
    const resolved = (data.Answer || []).filter(record => record.type === type)
      .map(record => ({ address: record.data, family }));
    if (resolved.length) return resolved;
  }
  return [];
}

function decoderStreamFor(encoding) {
  const normalized = String(encoding || 'identity').trim().toLowerCase();
  if (!normalized || normalized === 'identity') return null;
  if (normalized === 'gzip' || normalized === 'x-gzip') return zlib.createGunzip();
  if (normalized === 'deflate') return zlib.createInflate();
  if (normalized === 'br') return zlib.createBrotliDecompress();
  throw new Error('网页服务器返回了无法处理的内容编码。');
}

async function readBoundedResponse(response, maxBytes, signal) {
  const decoder = decoderStreamFor(response.headers['content-encoding']);
  const source = decoder ? response.pipe(decoder) : response;
  let length = 0;
  const chunks = [];
  const onAbort = () => {
    response.destroy(signal.reason || new Error('Aborted'));
    decoder?.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for await (const chunk of source) {
      length += chunk.length;
      if (length > maxBytes) {
        response.destroy();
        decoder?.destroy();
        throw new Error('网页内容过大。');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

async function fetchPublic(url, kind, signal, referer, redirects = 0) {
  let addresses = addressesByHost.get(url.hostname);
  if (!addresses) {
    addresses = resolvePublicAddresses(url.hostname, signal).catch(error => {
      addressesByHost.delete(url.hostname);
      throw error;
    });
    addressesByHost.set(url.hostname, addresses);
  }
  const entries = await addresses;
  if (!entries.length || entries.some(entry => !publicIp(entry.address))) {
    throw new Error('网页解析到本机或内网地址，无法收藏。');
  }
  const chosen = entries.find(entry => entry.family === 4) ?? entries[0];
  const isHttps = url.protocol === 'https:';
  const request = isHttps ? https.request : http.request;
  const maxBytes = kind === 'page' ? maxHtmlBytes : kind === 'image' ? maxImageBytes : maxStyleBytes;
  const browserHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    'Accept': kind === 'page'
      ? 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
      : kind === 'image' ? 'image/avif,image/webp,image/*,*/*;q=0.8' : 'text/css,*/*;q=0.1',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    'Cache-Control': 'no-cache',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': kind === 'page' ? 'document' : kind === 'image' ? 'image' : 'style',
    'Sec-Fetch-Mode': kind === 'page' ? 'navigate' : 'no-cors',
    'Sec-Fetch-Site': kind === 'page' ? 'none' : 'cross-site',
    ...(referer ? { Referer: referer } : {}),
  };
  const options = {
    agent: isHttps ? httpsAgent : httpAgent,
    autoSelectFamily: false,
    signal,
    lookup: (_host, _options, callback) => callback(null, chosen.address, chosen.family),
    headers: browserHeaders,
  };
  const response = await new Promise((resolve, reject) => {
    const connection = request(url, options, resolve);
    connection.once('error', reject);
    connection.end();
  });
  try {
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
      if (redirects >= 5) throw new Error('网页跳转次数过多。');
      response.resume();
      return fetchPublic(publicAddress(new URL(response.headers.location, url).href), kind, signal, referer, redirects + 1);
    }
    if (response.statusCode !== 200) {
      response.resume();
      const error = new Error('网页暂时无法读取（HTTP ' + response.statusCode + '）。');
      error.retryable = response.statusCode >= 500;
      error.statusCode = response.statusCode;
      throw error;
    }
    const contentType = response.headers['content-type'] || '';
    const mime = contentType.split(';')[0].trim().toLowerCase();
    if (kind === 'page' && mime === 'application/pdf') {
      response.destroy();
      throw new Error('这是一个 PDF 文件链接，请用「导入文件」把它加入资料库。');
    }
    if ((kind === 'page' && !['text/html', 'application/xhtml+xml'].includes(mime)) ||
        (kind === 'image' && !maybeImageMime(mime)) || (kind === 'style' && mime !== 'text/css')) {
      response.destroy();
      const error = new Error('服务器没有返回支持的网页内容。');
      error.wrongContentType = true;
      throw error;
    }
    if (Number(response.headers['content-length']) > maxBytes) {
      response.destroy();
      throw new Error('网页内容过大。');
    }
    const bytes = await readBoundedResponse(response, maxBytes, signal);
    let finalMime = mime;
    if (kind === 'image') {
      finalMime = sniffImageMime(mime, bytes);
      if (!finalMime) {
        const error = new Error('服务器没有返回支持的图片内容。');
        error.wrongContentType = true;
        throw error;
      }
    }
    return { url: url.href, mime: finalMime, contentType, bytes };
  } catch (error) {
    response.destroy();
    throw error;
  }
}

function decodeText(bytes, contentType) {
  const head = bytes.subarray(0, 8192).toString('ascii');
  const encoding = /charset\s*=\s*["']?([\w.-]+)/i.exec(contentType)?.[1] ||
    /<meta\b[^>]*charset\s*=\s*["']?([\w.-]+)/i.exec(head)?.[1] || 'utf-8';
  try { return new TextDecoder(encoding).decode(bytes); } catch { return bytes.toString('utf8'); }
}


export async function fetchImage(url, page, signal, request = fetchPublic) {
  for (const ref of [page.href, page.origin + '/', undefined]) {
    try { return await request(url, 'image', signal, ref); }
    catch (error) {
      if (!ref || (![403,404,418].includes(error.statusCode) && !error.wrongContentType)) throw error;
    }
  }
}
async function fetchAssetsPool(input, page, scan, budget, emit) {
  const queue = [], seen = new Set(), assets = [];
  let images = 0, cursor = 0, failed = 0, done = 0;
  for (const [kind, list] of [['image', scan.images], ['style', scan.styles]]) {
    for (const raw of list) {
      if (kind === 'image' && images >= 150) break;
      try {
        const url = publicAddress(new URL(raw, page).href);
        if (seen.has(url.href) || trackerHostPattern.test(url.hostname)) continue;
        seen.add(url.href);
        if (kind === 'image') images++;
        queue.push({url,kind});
      } catch {}
    }
  }
  await Promise.all(Array.from({length:assetConcurrency}, async () => {
    while (cursor < queue.length && !budget.aborted) {
      const index = cursor++, {url,kind} = queue[index];
      const signal = AbortSignal.any([budget, AbortSignal.timeout(perAssetTimeoutMs)]);
      try {
        const result = kind === 'image' ? await fetchImage(url,page,signal) : await fetchPublic(url,kind,signal,page.href);
        const file = 'item-' + index + '.bin';
        await writeFile(join(input.jobDir,file), kind === 'image' ? result.bytes : decodeText(result.bytes,result.contentType));
        assets.push({url:url.href,kind,file,mime:result.mime});
      } catch { if (kind === 'image') failed++; }
      emit({type:'progress',phase:'assets',done:++done,total:queue.length,failed});
    }
  }));
  return {assets, incomplete:images > 0 && assets.filter(a=>a.kind==='image').length < images * .7};
}

async function fetchPageWithRetry(rawUrl, signal) {
  let lastError;
  const delays = [0, 350, 900];
  for (let attempt = 0; attempt < delays.length; attempt++) {
    if (delays[attempt]) await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    if (signal.aborted) break;
    try {
      const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
      return await fetchPublic(publicAddress(rawUrl), 'page', attemptSignal);
    } catch (error) {
      lastError = error;
      const transient = error.retryable || ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'EPIPE'].includes(error.code);
      if (!transient) break;
    }
  }
  throw lastError;
}


export async function run(input, emit) {
  const signal = AbortSignal.timeout(totalAssetsBudgetMs);
  const retry = input.kind === 'assets';
  let url = publicAddress(input.url), scan = {images:input.assets || [],styles:[]};
  if (!retry) {
    emit({type:'progress',phase:'html',done:0,total:1,failed:0});
    const result = await fetchPageWithRetry(input.url, signal);
    url = publicAddress(result.url);
    const html = decodeText(result.bytes,result.contentType);
    await writeFile(join(input.jobDir,'page.txt'),html);
    scan = scanArticle(html,url);
  }
  const pool = input.cacheAssets === false ? {assets:[]} : await fetchAssetsPool(input,url,scan,signal,emit);
  const manifest = {retry,url:url.href,engine:'static',selector:scan.selector,assets:pool.assets};
  await writeFile(join(input.jobDir,'manifest.json'),JSON.stringify(manifest));
  emit({type:'done',manifestUrl:'https://capture.yams-one.example/'+input.jobId+'/manifest.json',
    fallbackRecommended:(scan.dynamic || pool.incomplete) ? 'webview2' : undefined});
}

if (process.argv[1] && /web-fetch\.mjs$/i.test(process.argv[1])) {
  let input;
  const emit = fields => process.stdout.write(JSON.stringify({id:input?.id,jobId:input?.jobId,...fields})+'\n');
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      if ((length += chunk.length) > 64000) throw new Error('网页请求过大。');
      chunks.push(chunk);
    }
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    await run(input,emit);
  } catch (error) {
    const fallback = [403,429,503,521,522,523].includes(error.statusCode) || /Fake-IP/.test(error.message);
    emit({type:'error',error:/[\u4e00-\u9fff]/u.test(error.message) ? error.message : '网页读取失败或超时。',
      fallbackRecommended:fallback ? 'webview2' : undefined});
  } finally {
    httpAgent.destroy();
    httpsAgent.destroy();
  }
}
