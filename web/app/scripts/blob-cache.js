/**
 * [INPUT]: 接收附件缓存键（sha256）与解密后的 Blob。
 * [OUTPUT]: 提供 IndexedDB 局部 LRU 缓存（上限 500 MB），元数据与二进制分表存储避免淘汰时全量加载内存，锁屏时一键销毁。
 * [POS]: web/app 浏览器本地附件缓存层。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
const DB_NAME = 'donote-web-blob-cache-v2';
const BLOB_STORE = 'blobs';
const META_STORE = 'meta';
const MAX_CACHE_BYTES = 500 * 1024 * 1024; // 500 MiB

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getCachedBlob(key) {
  if (!key) return null;
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction([BLOB_STORE, META_STORE], 'readwrite');
      const req = tx.objectStore(BLOB_STORE).get(key);
      req.onsuccess = () => {
        const entry = req.result;
        if (!entry?.blob) { resolve(null); return; }
        try {
          tx.objectStore(META_STORE).put({ key, size: entry.blob.size, lastAccess: Date.now() });
        } catch {}
        resolve(entry.blob);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putCachedBlob(key, blob) {
  if (!key || !blob || blob.size > MAX_CACHE_BYTES) return;
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction([BLOB_STORE, META_STORE], 'readwrite');
      const metaStore = tx.objectStore(META_STORE);
      const blobStore = tx.objectStore(BLOB_STORE);
      const allMetaReq = metaStore.getAll();
      allMetaReq.onsuccess = () => {
        const rows = (allMetaReq.result || []).filter((r) => r.key !== key);
        rows.sort((a, b) => (a.lastAccess || 0) - (b.lastAccess || 0));
        let total = rows.reduce((acc, r) => acc + (r.size || 0), 0);
        while (rows.length && total + blob.size > MAX_CACHE_BYTES) {
          const victim = rows.shift();
          total -= victim.size || 0;
          metaStore.delete(victim.key);
          blobStore.delete(victim.key);
        }
        metaStore.put({ key, size: blob.size, lastAccess: Date.now() });
        blobStore.put({ key, blob });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

export async function wipeBlobCache() {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction([BLOB_STORE, META_STORE], 'readwrite');
      tx.objectStore(BLOB_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
  // Clean up legacy v1 cache if present
  try { indexedDB.deleteDatabase('donote-web-blob-cache-v1'); } catch {}
}
