#!/usr/bin/env node
/**
 * [INPUT]: 读取本地同步数据目录（默认 /opt/donote-sync/data）中的 state.json 与 DNE1 加密附件块，交互式安全读取用户 E2EE 口令。
 * [OUTPUT]: 以流式低内存（< 30 MB 峰值，支持 1.2 GiB+ 超大文件）将 >= minMb 的旧版 DNE1 附件无损升级为 DNE2 256 KiB 分块随机读取加密格式，原子更新记录并即时回收旧块空间。
 * [POS]: deploy/sync-server 存量附件无损升级工具，零第三方依赖，口令仅驻留进程内存且绝不落盘。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const PBKDF2_ITERATIONS = 210000;
const DNE1_MAGIC = Buffer.from('DNE1', 'ascii');
const DNE2_MAGIC = Buffer.from('DNE2', 'ascii');
const DNE2_HEADER_BYTES = 64;
const DNE2_TAG_BYTES = 16;
const DNE2_CHUNK_SIZE = 262144; // 256 KiB

function deriveMasterKey(passphrase) {
  const pass = String(passphrase || '').trim();
  if (!pass) throw new Error('E2EE 口令不能为空。');
  return crypto.pbkdf2Sync(
    Buffer.from('donote-e2ee-pass-v1:' + pass, 'utf8'),
    Buffer.from('donote-e2ee-master-salt-v1', 'utf8'),
    PBKDF2_ITERATIONS,
    32,
    'sha256'
  );
}

function deriveItemKey(masterKey, salt, label) {
  return Buffer.from(crypto.hkdfSync('sha256', masterKey, salt, Buffer.from('donote-e2ee-item-v1:' + label, 'utf8'), 32));
}

function openJson(masterKey, env, label) {
  const salt = Buffer.from(env.salt, 'base64');
  const iv = Buffer.from(env.iv, 'base64');
  const ctAll = Buffer.from(env.ct, 'base64');
  const tag = ctAll.subarray(ctAll.length - 16);
  const ct = ctAll.subarray(0, ctAll.length - 16);
  const key = deriveItemKey(masterKey, salt, label);
  const dec = crypto.createDecipheriv('aes-256-gcm', key, iv);
  dec.setAuthTag(tag);
  const plain = Buffer.concat([dec.update(ct), dec.final()]);
  return JSON.parse(plain.toString('utf8'));
}

function sealJson(masterKey, payload, label) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveItemKey(masterKey, salt, label);
  const enc = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([enc.update(Buffer.from(JSON.stringify(payload), 'utf8')), enc.final(), enc.getAuthTag()]);
  return {
    v: 1,
    alg: 'PBKDF2-HKDF-AES256GCM',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64')
  };
}

function shardedBlobPath(blobsDir, sha) {
  const clean = String(sha || '').toLowerCase();
  return path.join(blobsDir, clean.slice(0, 2), clean.slice(2, 4), clean + '.blob');
}

function resolveBlobPath(blobsDir, sha) {
  const sharded = shardedBlobPath(blobsDir, sha);
  if (fs.existsSync(sharded)) return sharded;
  const flat = path.join(blobsDir, String(sha).toLowerCase() + '.blob');
  if (fs.existsSync(flat)) return flat;
  return null;
}

async function readMagic(filePath) {
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(4);
    const { bytesRead } = await fh.read(buf, 0, 4, 0);
    return bytesRead === 4 ? buf.toString('ascii') : '';
  } finally {
    await fh.close();
  }
}

function buildDne2Iv(noncePrefix, chunkIdx) {
  const iv = Buffer.alloc(12);
  noncePrefix.copy(iv, 0);
  iv.writeUInt32BE(chunkIdx, 8);
  return iv;
}

function buildDne2Aad(plainSize, chunkIdx, isLast) {
  const aad = Buffer.alloc(17);
  DNE2_MAGIC.copy(aad, 0);
  aad.writeBigUInt64BE(BigInt(plainSize), 4);
  aad.writeUInt32BE(chunkIdx, 12);
  aad[16] = isLast ? 1 : 0;
  return aad;
}

/**
 * 流式把单个 DNE1 文件无损重加密为 DNE2（峰值内存 < 20 MB，支持 1.2 GiB+ 超大文件）。
 */
export async function streamConvertDne1ToDne2({ masterKey, srcPath, tmpOutPath, expectedPlainSha = '' }) {
  const stat = await fsp.stat(srcPath);
  if (stat.size < 48) throw new Error('DNE1 文件体积异常（< 48 字节）。');
  const plainSize = stat.size - 48;

  const inFh = await fsp.open(srcPath, 'r');
  let outFh = null;
  try {
    const headerBuf = Buffer.alloc(32);
    await inFh.read(headerBuf, 0, 32, 0);
    if (!headerBuf.subarray(0, 4).equals(DNE1_MAGIC)) {
      throw new Error('源文件不是 DNE1 格式。');
    }
    const dne1Salt = headerBuf.subarray(4, 20);
    const dne1Iv = headerBuf.subarray(20, 32);
    const dne1Tag = Buffer.alloc(16);
    await inFh.read(dne1Tag, 0, 16, stat.size - 16);

    const dne1Key = deriveItemKey(masterKey, dne1Salt, 'blob');
    const decipher = crypto.createDecipheriv('aes-256-gcm', dne1Key, dne1Iv);
    decipher.setAuthTag(dne1Tag);

    // Deterministic DNE2 salt & noncePrefix when plainSha256 is known (matches sync-crypto.js)
    const cleanExpected = String(expectedPlainSha || '').toLowerCase();
    let dne2Salt, noncePrefix;
    if (/^[a-f0-9]{64}$/.test(cleanExpected)) {
      const det = Buffer.from(crypto.hkdfSync(
        'sha256',
        masterKey,
        Buffer.from('donote-e2ee-det-blob-v2', 'utf8'),
        Buffer.from('blob-dne2-nonce:' + cleanExpected, 'utf8'),
        24
      ));
      dne2Salt = det.subarray(0, 16);
      noncePrefix = det.subarray(16, 24);
    } else {
      dne2Salt = crypto.randomBytes(16);
      noncePrefix = crypto.randomBytes(8);
    }
    const dne2Key = deriveItemKey(masterKey, dne2Salt, 'blob-v2');

    const totalChunks = Math.max(1, Math.ceil(plainSize / DNE2_CHUNK_SIZE));
    const dne2Header = Buffer.alloc(DNE2_HEADER_BYTES);
    DNE2_MAGIC.copy(dne2Header, 0);
    dne2Header.writeUInt32BE(DNE2_CHUNK_SIZE, 4);
    dne2Header.writeBigUInt64BE(BigInt(plainSize), 8);
    dne2Salt.copy(dne2Header, 16);
    noncePrefix.copy(dne2Header, 32);

    await fsp.mkdir(path.dirname(tmpOutPath), { recursive: true });
    outFh = await fsp.open(tmpOutPath, 'w');

    const plainHasher = crypto.createHash('sha256');
    const cipherHasher = crypto.createHash('sha256');

    await outFh.write(dne2Header);
    cipherHasher.update(dne2Header);

    const readBuf = Buffer.alloc(DNE2_CHUNK_SIZE);
    let cipherBytesRemaining = plainSize;
    let filePos = 32;
    let firstPlainSample = null;
    let lastPlainSample = null;

    for (let idx = 0; idx < totalChunks; idx++) {
      const want = Math.min(DNE2_CHUNK_SIZE, cipherBytesRemaining);
      let plainChunk;
      if (want > 0) {
        let filled = 0;
        while (filled < want) {
          const { bytesRead } = await inFh.read(readBuf, filled, want - filled, filePos + filled);
          if (bytesRead <= 0) throw new Error('读取 DNE1 密文提前结束。');
          filled += bytesRead;
        }
        filePos += want;
        cipherBytesRemaining -= want;
        plainChunk = decipher.update(readBuf.subarray(0, want));
      } else {
        plainChunk = Buffer.alloc(0);
      }

      plainHasher.update(plainChunk);
      if (idx === 0) firstPlainSample = Buffer.from(plainChunk);
      if (idx === totalChunks - 1) lastPlainSample = Buffer.from(plainChunk);

      const iv = buildDne2Iv(noncePrefix, idx);
      const aad = buildDne2Aad(plainSize, idx, idx === totalChunks - 1);
      const enc = crypto.createCipheriv('aes-256-gcm', dne2Key, iv);
      enc.setAAD(aad);
      const outChunk = Buffer.concat([enc.update(plainChunk), enc.final(), enc.getAuthTag()]);
      await outFh.write(outChunk);
      cipherHasher.update(outChunk);
    }

    // Verify full DNE1 128-bit GCM AuthTag!
    const tail = decipher.final();
    if (tail.length) throw new Error('DNE1 解密尾块异常。');

    const actualPlainSha = plainHasher.digest('hex');
    if (/^[a-f0-9]{64}$/.test(cleanExpected) && actualPlainSha !== cleanExpected) {
      throw new Error(`明文 SHA-256 校验不一致（期望 ${cleanExpected.slice(0, 12)}，实际 ${actualPlainSha.slice(0, 12)}）`);
    }

    await outFh.sync();
    await outFh.close();
    outFh = null;

    // Self-verify chunk #0 and last chunk from the written DNE2 file before committing!
    const verifyFh = await fsp.open(tmpOutPath, 'r');
    try {
      const stride = DNE2_CHUNK_SIZE + DNE2_TAG_BYTES;
      for (const checkIdx of [0, totalChunks - 1]) {
        const expectedBuf = checkIdx === 0 ? firstPlainSample : lastPlainSample;
        const cLen = expectedBuf.length + DNE2_TAG_BYTES;
        const cBuf = Buffer.alloc(cLen);
        await verifyFh.read(cBuf, 0, cLen, DNE2_HEADER_BYTES + checkIdx * stride);
        const dec = crypto.createDecipheriv('aes-256-gcm', dne2Key, buildDne2Iv(noncePrefix, checkIdx));
        dec.setAAD(buildDne2Aad(plainSize, checkIdx, checkIdx === totalChunks - 1));
        dec.setAuthTag(cBuf.subarray(cBuf.length - DNE2_TAG_BYTES));
        const decPlain = Buffer.concat([dec.update(cBuf.subarray(0, cBuf.length - DNE2_TAG_BYTES)), dec.final()]);
        if (!decPlain.equals(expectedBuf)) {
          throw new Error(`DNE2 自检失败（分块 #${checkIdx} 明文不一致）`);
        }
      }
    } finally {
      await verifyFh.close();
    }

    const outStat = await fsp.stat(tmpOutPath);
    return {
      plainSize,
      plainSha256: actualPlainSha,
      cipherSha256: cipherHasher.digest('hex'),
      cipherSize: outStat.size
    };
  } catch (err) {
    if (outFh) { try { await outFh.close(); } catch {} }
    await fsp.unlink(tmpOutPath).catch(() => {});
    throw err;
  } finally {
    await inFh.close();
  }
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

async function promptHidden(question) {
  process.stdout.write(question);
  if (!process.stdin.isTTY) {
    let data = '';
    for await (const chunk of process.stdin) data += chunk;
    return data.trim();
  }
  return new Promise((resolve) => {
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value.trim());
      } else if (ch === '\u0003') {
        stdin.setRawMode(false);
        process.stdout.write('\n已取消。\n');
        process.exit(130);
      } else if (ch === '\u007f' || ch === '\b') {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function atomicSaveState(statePath, stateObj) {
  const tmp = statePath + '.migrating.tmp';
  await fsp.writeFile(tmp, JSON.stringify(stateObj));
  await fsp.rename(tmp, statePath);
}

export async function runMigration({ dataDir, passphrase, minMb = 8, dryRun = false, limit = Infinity }) {
  for (const name of ['state.sqlite', '.sqlite-required']) {
    try { await fsp.stat(path.join(dataDir, name)); }
    catch (err) { if (err.code === 'ENOENT') continue; throw err; }
    throw new Error('SQLite active: migrate only an isolated offline export.');
  }
  const statePath = path.join(dataDir, 'state.json');
  const blobsDir = path.join(dataDir, 'sync-v1', 'blobs');
  const stateObj = JSON.parse(await fsp.readFile(statePath, 'utf8'));
  const masterKey = deriveMasterKey(passphrase);
  const minBytes = Math.max(1, Number(minMb) || 8) * 1024 * 1024;

  // 1. Decrypt all records in memory and index all blob references
  const decodedBySpace = new Map(); // spaceId -> Map(recId -> plainRecord)
  const blobRefCount = new Map();   // cipherSha -> number of attachment refs across all records
  const candidatesBySha = new Map(); // oldCipherSha -> { oldSha, size, expectedPlainSha, attName, refs: [{spaceId, recId, attIdx}] }

  for (const [spaceId, space] of Object.entries(stateObj.syncSpaces || {})) {
    const recMap = new Map();
    decodedBySpace.set(spaceId, recMap);
    for (const [recId, envRec] of Object.entries(space.records || {})) {
      if (!envRec?.e2ee) continue;
      let plain;
      try {
        plain = openJson(masterKey, envRec.e2ee, 'record:' + envRec.id);
      } catch {
        throw new Error(`解密记录 ${recId} 失败：E2EE 口令不正确！请检查后重试。`);
      }
      recMap.set(recId, { envRec, plain });
      for (let i = 0; i < (plain.attachments || []).length; i++) {
        const att = plain.attachments[i];
        const sha = String(att?.e2eeBlob?.cipherSha256 || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(sha)) continue;
        blobRefCount.set(sha, (blobRefCount.get(sha) || 0) + 1);
        const blobPath = resolveBlobPath(blobsDir, sha);
        if (!blobPath) continue;
        const sz = fs.statSync(blobPath).size;
        if (sz < minBytes) continue;
        const magic = await readMagic(blobPath);
        if (magic !== 'DNE1') continue;
        if (!candidatesBySha.has(sha)) {
          candidatesBySha.set(sha, {
            oldSha: sha,
            blobPath,
            size: sz,
            expectedPlainSha: String(att.sha256 || '').toLowerCase(),
            attName: att.name || sha.slice(0, 12),
            refs: []
          });
        }
        candidatesBySha.get(sha).refs.push({ spaceId, recId, attIdx: i });
      }
    }
  }

  // Sort LARGEST FIRST so 1.2 GiB PDF & 245 MB videos upgrade in the first few seconds!
  const queue = [...candidatesBySha.values()].sort((a, b) => b.size - a.size);
  const totalBytes = queue.reduce((acc, x) => acc + x.size, 0);
  console.log(`\n扫描完成：共发现 ${queue.length} 个 >= ${minMb} MiB 的旧版 DNE1 附件（合计 ${fmtSize(totalBytes)}）。`);

  if (dryRun || queue.length === 0) {
    for (const item of queue.slice(0, 15)) {
      console.log(`  - ${fmtSize(item.size).padStart(9)} | ${item.attName}`);
    }
    if (queue.length > 15) console.log(`  … 其余 ${queue.length - 15} 个文件`);
    return { converted: 0, totalCandidates: queue.length, totalBytes };
  }

  // Pre-migration backup of state.json
  const bakPath = `${statePath}.pre-dne2-bak.${Date.now()}`;
  await fsp.copyFile(statePath, bakPath);
  console.log(`已自动备份状态索引：${bakPath}`);

  let converted = 0;
  let convertedBytes = 0;
  const t0 = Date.now();
  const maxItems = Math.min(queue.length, limit);

  for (let i = 0; i < maxItems; i++) {
    const item = queue[i];
    const tmpOut = path.join(blobsDir, `.dne2-tmp-${process.pid}-${i}.blob`);
    const itemStart = Date.now();
    process.stdout.write(`[${i + 1}/${maxItems}] 转换 ${item.attName} (${fmtSize(item.size)}) … `);

    const res = await streamConvertDne1ToDne2({
      masterKey,
      srcPath: item.blobPath,
      tmpOutPath: tmpOut,
      expectedPlainSha: item.expectedPlainSha
    });

    const finalPath = shardedBlobPath(blobsDir, res.cipherSha256);
    await fsp.mkdir(path.dirname(finalPath), { recursive: true });
    await fsp.rename(tmpOut, finalPath);

    // Update syncBlobs metadata (preserving category & owners)
    const oldMeta = stateObj.syncBlobs?.[item.oldSha] || {};
    if (!stateObj.syncBlobs) stateObj.syncBlobs = {};
    stateObj.syncBlobs[res.cipherSha256] = {
      ...oldMeta,
      sha256: res.cipherSha256,
      size: res.cipherSize,
      storedAt: new Date().toISOString()
    };

    // Update every record referencing this old DNE1 blob and re-seal e2ee envelope
    const touchedRecords = new Set();
    for (const ref of item.refs) {
      const space = stateObj.syncSpaces[ref.spaceId];
      const recEntry = decodedBySpace.get(ref.spaceId).get(ref.recId);
      const att = recEntry.plain.attachments[ref.attIdx];
      att.e2eeBlob = {
        v: 2,
        format: 'DNE2',
        cipherSha256: res.cipherSha256,
        cipherSize: res.cipherSize
      };
      if (!att.sha256 && res.plainSha256) att.sha256 = res.plainSha256;
      touchedRecords.add(`${ref.spaceId}::${ref.recId}`);
    }

    for (const key of touchedRecords) {
      const [spaceId, recId] = key.split('::');
      const space = stateObj.syncSpaces[spaceId];
      const recEntry = decodedBySpace.get(spaceId).get(recId);
      const prevIso = String(recEntry.plain.updatedAt || '');
      const nowIso = new Date().toISOString();
      const prevMs = Date.parse(prevIso);
      recEntry.plain.updatedAt = (!prevIso || nowIso > prevIso)
        ? nowIso
        : new Date((Number.isFinite(prevMs) ? prevMs : Date.now()) + 1000).toISOString();
      recEntry.plain.syncMeta = {
        rev: Number(recEntry.plain.syncMeta?.rev || recEntry.envRec.syncMeta?.rev || 0) + 1,
        deviceId: 'dne2-migrator'
      };
      const newEnv = {
        id: recEntry.plain.id,
        title: '[E2EE 加密记录]',
        updatedAt: recEntry.plain.updatedAt,
        syncMeta: recEntry.plain.syncMeta,
        e2ee: sealJson(masterKey, recEntry.plain, 'record:' + recEntry.plain.id)
      };
      space.cursor = (Number(space.cursor) || 0) + 1;
      if (!space.recordSeq) space.recordSeq = {};
      space.recordSeq[recId] = space.cursor;
      space.records[recId] = newEnv;
      recEntry.envRec = newEnv;
    }

    // Remove old DNE1 metadata & commit state.json atomically BEFORE unlinking old file
    const remainingRefs = (blobRefCount.get(item.oldSha) || 0) - item.refs.length;
    if (remainingRefs <= 0 && item.oldSha !== res.cipherSha256) {
      delete stateObj.syncBlobs[item.oldSha];
    }
    await atomicSaveState(statePath, stateObj);

    // Safe to reclaim old DNE1 disk space immediately!
    if (remainingRefs <= 0 && item.oldSha !== res.cipherSha256) {
      await fsp.unlink(item.blobPath).catch(() => {});
    }

    converted++;
    convertedBytes += item.size;
    const sec = ((Date.now() - itemStart) / 1000).toFixed(1);
    console.log(`完成 (${sec}s, 累计 ${fmtSize(convertedBytes)} / ${fmtSize(totalBytes)})`);
  }

  const totalSec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n全部升级完成！共无损升级 ${converted} 个大文件（${fmtSize(convertedBytes)}），总耗时 ${totalSec}s。`);
  return { converted, totalCandidates: queue.length, convertedBytes };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const dataDir = getArg('--data-dir', '/data');
  const minMb = Number(getArg('--min-mb', '8'));
  const limit = args.includes('--limit') ? Number(getArg('--limit', '0')) : Infinity;
  const dryRun = args.includes('--dry-run');

  console.log(`DoNote DNE1 → DNE2 流式无损升级工具 | dataDir=${dataDir} | 阈值 >= ${minMb} MiB${dryRun ? ' [预览模式]' : ''}`);
  const passphrase = await promptHidden('请输入你的 E2EE 端到端加密口令（输入不回显，仅驻留本次内存）: ');
  await runMigration({ dataDir, passphrase, minMb, dryRun, limit });
}
