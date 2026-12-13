/**
 * [INPUT]: 接收用户端到端加密口令、远端密文信封（PBKDF2-HKDF-AES256GCM）与 DNE1 二进制密文块。
 * [OUTPUT]: 导出与桌面端 sync-crypto.js 100% 字节兼容的浏览器端 WebCrypto 加解密原语。
 * [POS]: app.donote.top 零知识安全内核，口令与派生主密钥仅驻留内存并在锁屏时清除。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
const PBKDF2_ITERATIONS = 210000;
const BLOB_MAGIC = new Uint8Array([0x44, 0x4e, 0x45, 0x31]); // "DNE1"
export const DNE2_MAGIC = new Uint8Array([0x44, 0x4e, 0x45, 0x32]); // "DNE2"
export const DNE2_HEADER_BYTES = 64;
export const DNE2_TAG_BYTES = 16;
export const DNE2_DEFAULT_CHUNK = 262144; // 256 KiB
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const masterKeyCache = new Map();

export function clearMasterKeys() {
  masterKeyCache.clear();
}

function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(bufferOrBlob) {
  const buf = bufferOrBlob instanceof Blob ? await bufferOrBlob.arrayBuffer() : bufferOrBlob;
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getHkdfMasterKey(passphrase) {
  const pass = String(passphrase || '').trim();
  if (!pass) throw new Error('请输入端到端加密（E2EE）口令。');
  if (masterKeyCache.has(pass)) return masterKeyCache.get(pass);

  const task = (async () => {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode('donote-e2ee-pass-v1:' + pass),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: encoder.encode('donote-e2ee-master-salt-v1'),
        iterations: PBKDF2_ITERATIONS
      },
      baseKey,
      256
    );
    return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey', 'deriveBits']);
  })().catch((err) => {
    masterKeyCache.delete(pass);
    throw err;
  });

  masterKeyCache.set(pass, task);
  return task;
}

export async function deriveWebAuthHash(username, passphrase) {
  const user = String(username || '').trim().toLowerCase();
  if (!user) throw new Error('请输入登录账号。');
  const hkdfKey = await getHkdfMasterKey(passphrase);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('donote-web-auth-salt-v1'),
      info: encoder.encode('donote-web-auth-v1:' + user)
    },
    hkdfKey,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveItemAesKey(passphrase, saltBytes, contextLabel) {
  const hkdfKey = await getHkdfMasterKey(passphrase);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: saltBytes,
      info: encoder.encode('donote-e2ee-item-v1:' + contextLabel)
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function sealJson(payload, passphrase, contextLabel = 'json') {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveItemAesKey(passphrase, salt, contextLabel);
  const plaintext = encoder.encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext);
  return {
    v: 1,
    alg: 'PBKDF2-HKDF-AES256GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf))
  };
}

export async function openJson(envelope, passphrase, contextLabel = 'json') {
  if (!envelope || envelope.v !== 1 || !envelope.salt || !envelope.iv || !envelope.ct) {
    throw new Error('端到端加密信封格式无效。');
  }
  if (!String(passphrase || '').trim()) {
    throw new Error('远端数据已启用端到端加密（E2EE），请输入您的加密口令。');
  }
  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const aesKey = await deriveItemAesKey(passphrase, salt, contextLabel);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
    return JSON.parse(decoder.decode(plainBuf));
  } catch {
    throw new Error('端到端解密失败：请检查 E2EE 口令是否正确。');
  }
}

export async function sealRecord(record, passphrase) {
  const updatedAt = record.updatedAt || record.date || new Date().toISOString();
  const e2ee = await sealJson(record, passphrase, 'record:' + record.id);
  return {
    id: record.id,
    title: '[E2EE 加密记录]',
    updatedAt,
    syncMeta: record.syncMeta,
    e2ee
  };
}

export async function openRecord(envelopeRecord, passphrase) {
  if (!envelopeRecord?.e2ee) return envelopeRecord;
  return openJson(envelopeRecord.e2ee, passphrase, 'record:' + envelopeRecord.id);
}

export function parseDne2Header(headerBytes) {
  const bytes = headerBytes instanceof Uint8Array ? headerBytes : new Uint8Array(headerBytes);
  if (bytes.length < DNE2_HEADER_BYTES
    || bytes[0] !== DNE2_MAGIC[0] || bytes[1] !== DNE2_MAGIC[1]
    || bytes[2] !== DNE2_MAGIC[2] || bytes[3] !== DNE2_MAGIC[3]) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, DNE2_HEADER_BYTES);
  const chunkSize = view.getUint32(4, false);
  const plainSizeBig = view.getBigUint64(8, false);
  const plainSize = Number(plainSizeBig);
  if (chunkSize < 16384 || chunkSize > 4 * 1024 * 1024 || !Number.isSafeInteger(plainSize) || plainSize < 0) {
    throw new Error('DNE2 文件头参数无效。');
  }
  const salt = bytes.slice(16, 32);
  const noncePrefix = bytes.slice(32, 40);
  const totalChunks = Math.max(1, Math.ceil(plainSize / chunkSize));
  const cipherStride = chunkSize + DNE2_TAG_BYTES;
  return { chunkSize, plainSize, salt, noncePrefix, totalChunks, cipherStride };
}

function buildDne2ChunkIv(noncePrefix, chunkIndex) {
  const iv = new Uint8Array(12);
  iv.set(noncePrefix, 0);
  new DataView(iv.buffer).setUint32(8, chunkIndex, false);
  return iv;
}

function buildDne2ChunkAad(plainSize, chunkIndex, isLast) {
  const aad = new Uint8Array(17);
  aad.set(DNE2_MAGIC, 0);
  const view = new DataView(aad.buffer);
  view.setBigUint64(4, BigInt(plainSize), false);
  view.setUint32(12, chunkIndex, false);
  aad[16] = isLast ? 1 : 0;
  return aad;
}

export async function deriveDne2Key(passphrase, salt) {
  return deriveItemAesKey(passphrase, salt, 'blob-v2');
}

export async function decryptDne2Chunk(aesKey, header, chunkIndex, cipherBytes) {
  const iv = buildDne2ChunkIv(header.noncePrefix, chunkIndex);
  const isLast = chunkIndex === header.totalChunks - 1;
  const aad = buildDne2ChunkAad(header.plainSize, chunkIndex, isLast);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      aesKey,
      cipherBytes
    );
    return new Uint8Array(plainBuf);
  } catch {
    throw new Error(`DNE2 分块 #${chunkIndex} 解密校验失败（口令错误、块调序或密文损坏）。`);
  }
}

export async function encryptBlobDne2(blob, passphrase, plainSha256 = '', chunkSize = DNE2_DEFAULT_CHUNK) {
  let salt, noncePrefix;
  if (/^[a-f0-9]{64}$/i.test(String(plainSha256 || ''))) {
    const hkdfKey = await getHkdfMasterKey(passphrase);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: encoder.encode('donote-e2ee-det-blob-v2'),
        info: encoder.encode('blob-dne2-nonce:' + String(plainSha256).toLowerCase())
      },
      hkdfKey,
      192
    );
    const arr = new Uint8Array(bits);
    salt = arr.slice(0, 16);
    noncePrefix = arr.slice(16, 24);
  } else {
    salt = crypto.getRandomValues(new Uint8Array(16));
    noncePrefix = crypto.getRandomValues(new Uint8Array(8));
  }
  const aesKey = await deriveDne2Key(passphrase, salt);
  const plainSize = blob.size;
  const totalChunks = Math.max(1, Math.ceil(plainSize / chunkSize));
  const header = new Uint8Array(DNE2_HEADER_BYTES);
  header.set(DNE2_MAGIC, 0);
  const view = new DataView(header.buffer);
  view.setUint32(4, chunkSize, false);
  view.setBigUint64(8, BigInt(plainSize), false);
  header.set(salt, 16);
  header.set(noncePrefix, 32);

  const parts = [header];
  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(plainSize, start + chunkSize);
    const sliceBuf = plainSize > 0 ? await blob.slice(start, end).arrayBuffer() : new ArrayBuffer(0);
    const iv = buildDne2ChunkIv(noncePrefix, i);
    const aad = buildDne2ChunkAad(plainSize, i, i === totalChunks - 1);
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, sliceBuf);
    parts.push(new Uint8Array(cipherBuf));
  }
  const cipherBlob = new Blob(parts, { type: 'application/octet-stream' });
  const cipherSha256 = await sha256Hex(cipherBlob);
  return { cipherBlob, cipherSha256 };
}

export async function decryptBlob(cipherBlob, passphrase, mime = 'application/octet-stream') {
  if (!String(passphrase || '').trim()) {
    throw new Error('附件已启用端到端加密（E2EE），请先提供加密口令。');
  }
  const headBytes = new Uint8Array(await cipherBlob.slice(0, DNE2_HEADER_BYTES).arrayBuffer());
  const dne2 = parseDne2Header(headBytes);
  if (dne2) {
    const aesKey = await deriveDne2Key(passphrase, dne2.salt);
    const outParts = [];
    for (let i = 0; i < dne2.totalChunks; i++) {
      const cStart = DNE2_HEADER_BYTES + i * dne2.cipherStride;
      const expectedPlain = i < dne2.totalChunks - 1 ? dne2.chunkSize : Math.max(0, dne2.plainSize - i * dne2.chunkSize);
      const cEnd = cStart + expectedPlain + DNE2_TAG_BYTES;
      const chunkBytes = new Uint8Array(await cipherBlob.slice(cStart, cEnd).arrayBuffer());
      outParts.push(await decryptDne2Chunk(aesKey, dne2, i, chunkBytes));
    }
    return new Blob(outParts, { type: mime });
  }

  const bytes = new Uint8Array(await cipherBlob.arrayBuffer());
  if (bytes.length < 48
    || bytes[0] !== BLOB_MAGIC[0]
    || bytes[1] !== BLOB_MAGIC[1]
    || bytes[2] !== BLOB_MAGIC[2]
    || bytes[3] !== BLOB_MAGIC[3]) {
    throw new Error('加密附件二进制帧头无效（非 DNE1/DNE2 格式）。');
  }
  const salt = bytes.subarray(4, 20);
  const iv = bytes.subarray(20, 32);
  const ct = bytes.subarray(32);
  try {
    const aesKey = await deriveItemAesKey(passphrase, salt, 'blob');
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
    return new Blob([plainBuf], { type: mime });
  } catch {
    throw new Error('附件端到端解密失败：加密口令不匹配或密文损坏。');
  }
}
