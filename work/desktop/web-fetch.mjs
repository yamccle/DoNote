/**
 * [INPUT]: 从标准输入读取网页抓取请求（kind: page | assets | bundle）。
 * [OUTPUT]: 校验公网 IP 防护 SSRF，复用 TLS Keep-Alive 与 gzip/br 流式限额解压，单进程并发抓取正文与配图样式并输出 JSON。
 * [POS]: 桌面端网页离线收藏工作进程（ai-bridge/workers/web-fetch.mjs），消除双进程冷启动与慢图队头阻塞。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import zlib from 'node:zlib';

const maxHtmlBytes = 100 * 1024 * 1024;
const maxImageBytes = 240 * 1024;
const maxStyleBytes = 90 * 1024;
const perAssetTimeoutMs = 3200;
const totalAssetsBudgetMs = 6500;
const assetConcurrency = 8;
const localSuffix = /(?:^|\.)(?:localhost|local|internal|lan|test|onion|invalid|home\.arpa)$/i;
const trackerHostPattern = /(?:^|\.)(?:google-analytics\.com|googletagmanager\.com|doubleclick\.net|hm\.baidu\.com|cnzz\.com|facebook\.net|hotjar\.com|clarity\.ms)$/i;
const imageType = /^image\/(?:png|jpeg|gif|webp|avif)$/i;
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

async function fetchPublic(url, kind, signal, redirects = 0) {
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
    'Sec-Fetch-Site': 'none',
    'Referer': url.origin + '/',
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
      return fetchPublic(publicAddress(new URL(response.headers.location, url).href), kind, signal, redirects + 1);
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
        (kind === 'image' && !imageType.test(mime)) || (kind === 'style' && mime !== 'text/css')) {
      response.destroy();
      throw new Error('服务器没有返回支持的网页内容。');
    }
    if (Number(response.headers['content-length']) > maxBytes) {
      response.destroy();
      throw new Error('网页内容过大。');
    }
    const bytes = await readBoundedResponse(response, maxBytes, signal);
    return { url: url.href, mime, contentType, bytes };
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

function decodeHtmlAttr(raw) {
  return String(raw || '').replace(/&amp;/gi, '&').replace(/&#38;/g, '&').trim();
}

function extractBundleCandidates(html, baseHref) {
  const requested = [], seen = new Set();
  const pushUrl = (raw, kind) => {
    const cleaned = decodeHtmlAttr(raw);
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('javascript:')) return false;
    try {
      const resolved = publicAddress(new URL(cleaned, baseHref).href);
      if (trackerHostPattern.test(resolved.hostname)) return false;
      if (kind === 'image' && /\.(?:svg|ico)(?:$|\?)/i.test(resolved.pathname)) return false;
      if (seen.has(resolved.href)) return false;
      seen.add(resolved.href);
      requested.push({ url: resolved.href, kind });
      return true;
    } catch {
      return false;
    }
  };
  let styles = 0;
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/\brel\s*=\s*["']?[^"'>]*\bstylesheet\b/i.test(tag)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    if (href && pushUrl(href[1] || href[2] || href[3], 'style') && ++styles >= 3) break;
  }
  let images = 0;
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const pick = attr => {
      const m = new RegExp('\\b' + attr + '\\s*=\\s*(?:"([^"]+)"|\'([^\']+)\'|([^\\s>]+))', 'i').exec(tag);
      return m ? (m[1] || m[2] || m[3] || '') : '';
    };
    const srcsetFirst = (pick('srcset') || '').trim().split(/\s|,/)[0];
    const candidate = pick('data-src') || pick('data-original') || pick('src') || srcsetFirst;
    if (candidate && pushUrl(candidate, 'image') && ++images >= 24) break;
  }
  return requested;
}

async function fetchAssetsPool(list, budgetMs = totalAssetsBudgetMs) {
  const assets = {};
  const queue = list.filter(item => item && (item.kind === 'image' || item.kind === 'style')).slice(0, 27);
  if (!queue.length) return assets;
  const budgetSignal = AbortSignal.timeout(budgetMs);
  let cursor = 0;
  const workerCount = Math.min(assetConcurrency, queue.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < queue.length && !budgetSignal.aborted) {
      const item = queue[cursor++];
      const itemSignal = AbortSignal.any([budgetSignal, AbortSignal.timeout(perAssetTimeoutMs)]);
      try {
        const result = await fetchPublic(publicAddress(item.url), item.kind, itemSignal);
        assets[item.url] = item.kind === 'image'
          ? 'data:' + result.mime + ';base64,' + result.bytes.toString('base64')
          : decodeText(result.bytes, result.contentType);
      } catch {}
    }
  }));
  return assets;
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

async function run(input) {
  if (input.kind === 'assets') {
    const assets = await fetchAssetsPool(input.assets || []);
    return { assets };
  }
  const result = await fetchPageWithRetry(input.url, AbortSignal.timeout(18000));
  const html = decodeText(result.bytes, result.contentType);
  if (input.kind === 'bundle') {
    const assets = input.cacheAssets === false
      ? {}
      : await fetchAssetsPool(extractBundleCandidates(html, result.url));
    return { url: result.url, html, assets };
  }
  return { url: result.url, html };
}

let input;
try {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 32000) throw new Error('网页请求过大。');
    chunks.push(chunk);
  }
  input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const result = await run(input);
  process.stdout.write(JSON.stringify({ type: 'yams-one-web-capture', id: input.id, ...result }));
} catch (error) {
  httpAgent.destroy();
  httpsAgent.destroy();
  const blocked = /HTTP (?:403|429|503|521|522|523)/.exec(error.message || '');
  const message = ['AbortError', 'TimeoutError'].includes(error.name)
    ? '读取网页超时，站点可能较慢，请稍后重试。'
    : blocked
      ? '站点拒绝了自动抓取（' + blocked[0] + '），通常是防爬或需要登录。可以稍后重试，或在浏览器打开后复制正文。'
      : /[\u4e00-\u9fff]/u.test(error.message) ? error.message : '无法读取此网页，请检查网络及网页访问权限。';
  process.stdout.write(JSON.stringify({ type: 'yams-one-web-capture', id: input?.id, error: message }));
} finally {
  httpAgent.destroy();
  httpsAgent.destroy();
}
