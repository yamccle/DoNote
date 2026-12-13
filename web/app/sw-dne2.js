/**
 * [INPUT]: 接收主线程通过 MessageChannel 注册的虚拟 DNE2 流描述符（仅含 plainSize/mime 与请求端口，绝不接触密钥或令牌）。
 * [OUTPUT]: 拦截 ./__dne2_stream__/<streamId>/* 请求，向 <video>/<audio> 返回标准 HTTP 206 Partial Content 零知识解密流。
 * [POS]: web/app 零知识 DNE2 音视频按块流式播放代理 Service Worker。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
const STREAM_PREFIX = '/__dne2_stream__/';
const MAX_OPEN_RANGE_BYTES = 1024 * 1024; // 每次开放 Range 最多返回 1 MiB，确保 3 Mbps 下几秒起播
const streams = new Map(); // streamId -> { port, plainSize, mime, nextReqId, pending: Map }
const rebindWaiters = new Map(); // streamId -> Array<resolve>

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'dne2-ping') {
    return;
  }
  if (data.type === 'register-dne2-stream' && data.streamId && event.ports?.[0]) {
    const port = event.ports[0];
    const entry = {
      port,
      plainSize: Number(data.plainSize) || 0,
      mime: String(data.mime || 'application/octet-stream'),
      nextReqId: 1,
      pending: new Map()
    };
    port.onmessage = (ev) => {
      const msg = ev.data || {};
      const waiter = entry.pending.get(msg.reqId);
      if (!waiter) return;
      entry.pending.delete(msg.reqId);
      if (msg.error) waiter.reject(new Error(msg.error));
      else waiter.resolve(new Uint8Array(msg.buffer));
    };
    streams.set(data.streamId, entry);
    const waiters = rebindWaiters.get(data.streamId);
    if (waiters) {
      rebindWaiters.delete(data.streamId);
      for (const resolve of waiters) resolve(entry);
    }
    if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage({ type: 'dne2-stream-ready', streamId: data.streamId });
    }
  } else if (data.type === 'revoke-dne2-stream' && data.streamId) {
    const entry = streams.get(data.streamId);
    if (entry) {
      for (const w of entry.pending.values()) w.reject(new Error('Stream revoked'));
      entry.pending.clear();
      try { entry.port.close(); } catch {}
      streams.delete(data.streamId);
    }
  } else if (data.type === 'revoke-all-dne2-streams') {
    for (const entry of streams.values()) {
      for (const w of entry.pending.values()) w.reject(new Error('Session locked'));
      entry.pending.clear();
      try { entry.port.close(); } catch {}
    }
    streams.clear();
  }
});

function requestDecryptedRange(entry, start, endExclusive) {
  return new Promise((resolve, reject) => {
    const reqId = entry.nextReqId++;
    const timer = setTimeout(() => {
      if (entry.pending.has(reqId)) {
        entry.pending.delete(reqId);
        reject(new Error('DNE2 流式分块解密超时'));
      }
    }, 60_000);
    entry.pending.set(reqId, {
      resolve: (bytes) => { clearTimeout(timer); resolve(bytes); },
      reject: (err) => { clearTimeout(timer); reject(err); }
    });
    entry.port.postMessage({ type: 'read-range', reqId, start, end: endExclusive });
  });
}

function parseRangeHeader(header, totalSize) {
  if (!header) return null;
  const m = String(header).trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) return null;
  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null && end !== null) {
    // Suffix range: last `end` bytes
    start = Math.max(0, totalSize - end);
    end = totalSize - 1;
  } else if (start !== null && end === null) {
    // Open-ended range (e.g. bytes=0-): cap window to 1 MiB for fast start & low memory
    end = Math.min(totalSize - 1, start + MAX_OPEN_RANGE_BYTES - 1);
  } else if (start !== null && end !== null) {
    end = Math.min(totalSize - 1, end, start + MAX_OPEN_RANGE_BYTES * 2 - 1);
  }
  if (start === null || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return null;
  }
  return { start, end };
}

async function resolveOrRebindStream(streamId) {
  const existing = streams.get(streamId);
  if (existing) return existing;
  const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!allClients.length) return null;
  const wait = new Promise((resolve) => {
    const list = rebindWaiters.get(streamId) || [];
    const timer = setTimeout(() => {
      const cur = rebindWaiters.get(streamId);
      if (cur) {
        const next = cur.filter((fn) => fn !== done);
        if (next.length) rebindWaiters.set(streamId, next);
        else rebindWaiters.delete(streamId);
      }
      resolve(streams.get(streamId) || null);
    }, 2000);
    const done = (entry) => { clearTimeout(timer); resolve(entry); };
    list.push(done);
    rebindWaiters.set(streamId, list);
  });
  for (const c of allClients) {
    try { c.postMessage({ type: 'rebind-dne2-stream', streamId }); } catch {}
  }
  return wait;
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const idx = url.pathname.indexOf(STREAM_PREFIX);
  if (idx < 0) return;

  const rest = url.pathname.slice(idx + STREAM_PREFIX.length);
  const streamId = rest.split('/')[0];

  event.respondWith((async () => {
    const entry = await resolveOrRebindStream(streamId);
    if (!entry) {
      return new Response('DNE2 stream not found', { status: 404 });
    }
    const total = entry.plainSize;
    const rangeHeader = event.request.headers.get('range');
    const parsed = rangeHeader ? parseRangeHeader(rangeHeader, total) : { start: 0, end: Math.min(total - 1, MAX_OPEN_RANGE_BYTES - 1) };

    if (rangeHeader && !parsed) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` }
      });
    }

    if (event.request.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: {
          'Content-Type': entry.mime,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store'
        }
      });
    }

    try {
      const { start, end } = parsed;
      const bytes = await requestDecryptedRange(entry, start, end + 1);
      const isFullNonRange = !rangeHeader && start === 0 && bytes.byteLength === total;
      return new Response(bytes, {
        status: isFullNonRange ? 200 : 206,
        headers: {
          'Content-Type': entry.mime,
          'Content-Length': String(bytes.byteLength),
          ...(isFullNonRange ? {} : { 'Content-Range': `bytes ${start}-${start + bytes.byteLength - 1}/${total}` }),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store'
        }
      });
    } catch (err) {
      return new Response(err?.message || 'DNE2 stream error', { status: 500 });
    }
  })());
});
