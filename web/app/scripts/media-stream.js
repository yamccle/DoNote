/**
 * [INPUT]: 接收 SyncClient、DNE2 头部元数据与加密附件 SHA-256，依赖 scripts/crypto.js 与 scripts/pdf-reader.js 的 Dne2ChunkSource。
 * [OUTPUT]: 管理 Service Worker（sw-dne2.js）零知识 DNE2 音视频按块流式播放通道的注册、保活、重绑与释放。
 * [POS]: web/app 音视频 DNE2 流式解密传输层，从 att-preview.js 解耦，确保单个模块体量精炼。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { deriveDne2Key } from './crypto.js';
import { Dne2ChunkSource } from './pdf-reader.js';

let activeAbortCtrl = null;
let activeMediaStream = null; // { streamId, port, sw, source, plainSize, mime, pingTimer }
let swRegPromise = null;
let swRebindWired = false;

function registerStreamPortOnSw(sw, streamId, source, plainSize, mime) {
  const channel = new MessageChannel();
  channel.port1.onmessage = async (ev) => {
    const msg = ev.data || {};
    if (msg.type !== 'read-range') return;
    try {
      const bytes = await source.readRange(msg.start, msg.end);
      const copy = bytes.slice();
      channel.port1.postMessage({ reqId: msg.reqId, buffer: copy.buffer }, [copy.buffer]);
    } catch (err) {
      channel.port1.postMessage({ reqId: msg.reqId, error: err?.message || '分块解密失败' });
    }
  };
  sw.postMessage({ type: 'register-dne2-stream', streamId, plainSize, mime }, [channel.port2]);
  return channel.port1;
}

function wireSwRebindListener() {
  if (swRebindWired || !('serviceWorker' in navigator)) return;
  swRebindWired = true;
  navigator.serviceWorker.addEventListener('message', (ev) => {
    const msg = ev.data || {};
    if (msg.type !== 'rebind-dne2-stream' || !msg.streamId) return;
    if (!activeMediaStream || activeMediaStream.streamId !== msg.streamId) return;
    const sw = navigator.serviceWorker.controller || activeMediaStream.sw;
    if (!sw) return;
    try { activeMediaStream.port?.close(); } catch {}
    activeMediaStream.sw = sw;
    activeMediaStream.port = registerStreamPortOnSw(
      sw,
      activeMediaStream.streamId,
      activeMediaStream.source,
      activeMediaStream.plainSize,
      activeMediaStream.mime
    );
  });
}

async function ensureDne2ServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  wireSwRebindListener();
  if (!swRegPromise) {
    swRegPromise = (async () => {
      const reg = await navigator.serviceWorker.register('./sw-dne2.js', { scope: './' });
      await navigator.serviceWorker.ready;
      const sw = navigator.serviceWorker.controller || reg.active || reg.waiting || reg.installing;
      if (!navigator.serviceWorker.controller && sw) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 1500);
          navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      return navigator.serviceWorker.controller || reg.active || null;
    })().catch(() => {
      swRegPromise = null;
      return null;
    });
  }
  return swRegPromise;
}

export function setActiveAbortController(ctrl) {
  activeAbortCtrl = ctrl;
}

export function clearActiveAbortController(ctrl) {
  if (activeAbortCtrl === ctrl) activeAbortCtrl = null;
}

export function revokeActiveMediaStream() {
  if (!activeMediaStream) return;
  const { streamId, port, sw, pingTimer } = activeMediaStream;
  activeMediaStream = null;
  if (pingTimer) clearInterval(pingTimer);
  try { sw?.postMessage({ type: 'revoke-dne2-stream', streamId }); } catch {}
  try { port?.close(); } catch {}
}

export function abortActivePreview(wipeAllSwStreams = false) {
  if (activeAbortCtrl) {
    try { activeAbortCtrl.abort(); } catch {}
    activeAbortCtrl = null;
  }
  revokeActiveMediaStream();
  if (wipeAllSwStreams && navigator.serviceWorker?.controller) {
    try { navigator.serviceWorker.controller.postMessage({ type: 'revoke-all-dne2-streams' }); } catch {}
  }
}

export async function mountDne2MediaStream({ att, client, cipherSha, dne2Header, mime, signal, onStats }) {
  const sw = await ensureDne2ServiceWorker();
  if (!sw) return null;
  revokeActiveMediaStream();

  const aesKey = await deriveDne2Key(client.passphrase, dne2Header.salt);
  const source = new Dne2ChunkSource(client, cipherSha, dne2Header, aesKey, onStats, signal);
  const streamId = crypto.randomUUID();

  const readyPromise = new Promise((resolve) => {
    const timer = setTimeout(resolve, 600);
    const handler = (ev) => {
      if (ev.data?.type === 'dne2-stream-ready' && ev.data?.streamId === streamId) {
        clearTimeout(timer);
        navigator.serviceWorker.removeEventListener('message', handler);
        resolve();
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
  });

  const port = registerStreamPortOnSw(sw, streamId, source, dne2Header.plainSize, mime);
  await readyPromise;

  const pingTimer = setInterval(() => {
    try { (navigator.serviceWorker.controller || sw)?.postMessage({ type: 'dne2-ping' }); } catch {}
  }, 20_000);

  activeMediaStream = { streamId, port, sw, source, plainSize: dne2Header.plainSize, mime, pingTimer };
  return `./__dne2_stream__/${streamId}/${encodeURIComponent(att.name || 'media')}`;
}
