/**
 * [INPUT]: 接收 sync-v1.mjs 委托的附件存储、4MB 分片断点续传与孤儿块垃圾回收请求。
 * [OUTPUT]: 暴露 createBlobStore、cleanupStaleStorage、computeStorageBreakdown 与 handleBlobRoutes，提供两级分桶 CAS、分片续传与安全 GC。
 * [POS]: 同步服务端二进制附件与生命周期管理层，与 sync-v1.mjs、server.mjs 协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { promises as fs, createWriteStream, createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAX_SYNC_BLOB = 2 * 1024 * 1024 * 1024; // 2 GiB
export const DEFAULT_ACCOUNT_BLOB_QUOTA = 32 * 1024 * 1024 * 1024; // 32 GiB
const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB per part cap
const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB default chunk
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SHA_RE = /^[a-f0-9]{64}$/;
const UPLOAD_ID_RE = /^[a-f0-9]{32}$/;
const ALLOWED_BLOB_CATEGORIES = new Set(['pdf', 'media', 'image', 'other']);

export function inferBlobCategory(categoryHeader, mime) {
  const explicit = String(categoryHeader || '').trim().toLowerCase();
  if (ALLOWED_BLOB_CATEGORIES.has(explicit)) return explicit;
  const m = String(mime || '').toLowerCase();
  if (m.includes('pdf')) return 'pdf';
  if (m.startsWith('video/') || m.startsWith('audio/')) return 'media';
  if (m.startsWith('image/')) return 'image';
  return 'other';
}

export function resolveBlobOwnerKey(who) {
  return who?.accountId ? 'acct:' + who.accountId : 'local-owner';
}

export function hasBlobOwnerAccess(meta, ownerKey) {
  if (!meta) return false;
  if (meta.owners && typeof meta.owners === 'object') return Boolean(meta.owners[ownerKey]);
  return ownerKey === 'local-owner';
}

export function computeAccountBlobBytes(syncBlobs, ownerKey, excludeSha = '') {
  let total = 0;
  for (const [sha, meta] of Object.entries(syncBlobs || {})) {
    if (sha === excludeSha || !meta) continue;
    if (hasBlobOwnerAccess(meta, ownerKey)) total += Number(meta.size) || 0;
  }
  return total;
}

export function computeStorageBreakdown(syncBlobs, ownerKey, quotaBytes) {
  const categories = { pdf: 0, media: 0, image: 0, other: 0 };
  let usedBytes = 0;
  let blobCount = 0;
  for (const meta of Object.values(syncBlobs || {})) {
    if (!meta || !hasBlobOwnerAccess(meta, ownerKey)) continue;
    const size = Number(meta.size) || 0;
    const cat = inferBlobCategory(meta.category, meta.mime);
    categories[cat] = (categories[cat] || 0) + size;
    usedBytes += size;
    blobCount++;
  }
  return { usedBytes, quotaBytes, blobCount, categories };
}

export function shardedBlobPath(blobsDir, sha) {
  return path.join(blobsDir, sha.slice(0, 2), sha.slice(2, 4), sha + '.blob');
}

export async function findBlobFile(blobsDir, sha) {
  const sharded = shardedBlobPath(blobsDir, sha);
  try { await fs.access(sharded); return sharded; } catch {}
  const legacy = path.join(blobsDir, sha + '.blob');
  try { await fs.access(legacy); return legacy; } catch {}
  return null;
}

async function sweepTmpFiles(dir, depth = 0) {
  if (depth > 3) return;
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) await sweepTmpFiles(full, depth + 1);
    else if (ent.name.endsWith('.tmp')) await fs.unlink(full).catch(() => {});
  }
}

export async function cleanupStaleStorage(syncDir, blobsDir) {
  await sweepTmpFiles(blobsDir);
  const uploadsDir = path.join(syncDir, 'uploads');
  let entries;
  try { entries = await fs.readdir(uploadsDir, { withFileTypes: true }); } catch { return; }
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(uploadsDir, ent.name);
    try {
      const st = await fs.stat(dir);
      if (st.mtimeMs < cutoff) await fs.rm(dir, { recursive: true, force: true });
    } catch {}
  }
}

async function saveBlobMeta(transact, log, expectedSha, { size, mime, category, ownerKey }) {
  await transact(s => {
    s.syncBlobs ??= {};
    const prev = s.syncBlobs[expectedSha];
    const owners = { ...(prev?.owners || {}), [ownerKey]: true };
    s.syncBlobs[expectedSha] = {
      sha256: expectedSha,
      size,
      mime: prev?.mime || mime,
      category: prev?.category || category,
      storedAt: prev?.storedAt || new Date().toISOString(),
      owners
    };
    log(s, 'owner', 'sync-blob-stored', { sha256: expectedSha.slice(0, 16), size, category, ownerKey });
  });
}

async function listUploadedParts(sessionDir) {
  let names = [];
  try { names = await fs.readdir(sessionDir); } catch { return []; }
  const indices = [];
  for (const name of names) {
    const m = name.match(/^part-(\d+)\.bin$/);
    if (m) indices.push(Number(m[1]));
  }
  return indices.sort((a, b) => a - b);
}

async function collectActiveUploadShas(uploadsDir) {
  const active = new Set();
  if (!uploadsDir) return active;
  let entries;
  try { entries = await fs.readdir(uploadsDir, { withFileTypes: true }); } catch { return active; }
  for (const ent of entries) {
    if (!ent.isDirectory() || !UPLOAD_ID_RE.test(ent.name)) continue;
    try {
      const meta = JSON.parse(await fs.readFile(path.join(uploadsDir, ent.name, 'meta.json'), 'utf8'));
      const sha = String(meta?.sha256 || '').toLowerCase();
      if (SHA_RE.test(sha)) active.add(sha);
    } catch {}
  }
  return active;
}

function collectRecordAttachmentHashes(rec, outSet) {
  if (!rec || rec.e2ee || !Array.isArray(rec.attachments)) return;
  for (const att of rec.attachments) {
    const plain = String(att?.sha256 || '').toLowerCase();
    if (SHA_RE.test(plain)) outSet.add(plain);
    const cipher = String(att?.e2eeBlob?.cipherSha256 || '').toLowerCase();
    if (SHA_RE.test(cipher)) outSet.add(cipher);
  }
}

function evaluateOwnerBlobGc(state, { ownerKey, accountId, body, activeUploadShas, dryRun, graceHours, nowMs }) {
  const protectedLive = new Set(activeUploadShas || []);
  for (const h of body.liveHashes || []) {
    const sha = String(h || '').toLowerCase();
    if (SHA_RE.test(sha)) protectedLive.add(sha);
  }
  const hasExplicitCursors = Boolean(body.expectedCursors && typeof body.expectedCursors === 'object' && !Array.isArray(body.expectedCursors));
  const expectedCursors = hasExplicitCursors ? body.expectedCursors : {};
  const coveredProfiles = new Set(Array.isArray(body.coveredProfiles) ? body.coveredProfiles.map(v => String(v || '').trim()).filter(Boolean) : []);
  for (const pid of Object.keys(expectedCursors)) if (pid) coveredProfiles.add(pid);

  const ownerSpaces = [];
  for (const [pid, space] of Object.entries(state?.syncSpaces || {})) {
    if (!space || typeof space !== 'object') continue;
    if (accountId && pid !== accountId) continue;
    ownerSpaces.push([pid, space]);
  }

  const uncoveredProfiles = [];
  const cursorMismatchProfiles = [];
  for (const [pid, space] of ownerSpaces) {
    const recs = Object.values(space.records || {});
    let hasE2eeRecords = false;
    for (const rec of recs) {
      if (rec?.e2ee) hasE2eeRecords = true;
      else collectRecordAttachmentHashes(rec, protectedLive);
    }
    const spaceCursor = Number(space.cursor || 0);
    const hasFreshSpaceRefs = Array.isArray(space.blobRefs?.hashes) && Number(space.blobRefs.cursor) === spaceCursor;
    if (hasFreshSpaceRefs) {
      for (const h of space.blobRefs.hashes) {
        const sha = String(h || '').toLowerCase();
        if (SHA_RE.test(sha)) protectedLive.add(sha);
      }
    }
    if (hasExplicitCursors && Object.hasOwn(expectedCursors, pid)) {
      if (Number(expectedCursors[pid]) !== spaceCursor) cursorMismatchProfiles.push(pid);
    }
    if (hasE2eeRecords) {
      const coveredWithCursor = coveredProfiles.has(pid) && hasExplicitCursors && Object.hasOwn(expectedCursors, pid) && Number(expectedCursors[pid]) === spaceCursor;
      if (!coveredWithCursor && !hasFreshSpaceRefs) uncoveredProfiles.push(pid);
    } else if (!dryRun && recs.length > 0 && (!hasExplicitCursors || !Object.hasOwn(expectedCursors, pid))) {
      uncoveredProfiles.push(pid);
    }
  }

  let blocked = false;
  let blockedReason = '';
  if (cursorMismatchProfiles.length > 0) {
    blocked = true;
    blockedReason = `扫描后云端空间版本已变更（${cursorMismatchProfiles.join(', ')}），已暂停孤儿清理以防误删。`;
  } else if (uncoveredProfiles.length > 0) {
    blocked = true;
    blockedReason = `存在未完整核对引用清单的空间（${uncoveredProfiles.join(', ')}），已暂停孤儿清理以防误删。`;
  } else if (!dryRun && !hasExplicitCursors && ownerSpaces.length > 0) {
    blocked = true;
    blockedReason = '拒绝范围不完整的真实清理请求，请升级客户端并完成全空间同步后再执行清理。';
  }

  const cutoffMs = graceHours > 0 ? nowMs - graceHours * 3600 * 1000 : Infinity;
  const candidates = [];
  let totalBytes = 0;
  let totalCount = 0;
  for (const [sha, meta] of Object.entries(state?.syncBlobs || {})) {
    if (!meta || !hasBlobOwnerAccess(meta, ownerKey)) continue;
    const size = Number(meta.size) || 0;
    totalBytes += size;
    totalCount++;
    if (blocked || protectedLive.has(sha)) continue;
    const storedMs = Date.parse(meta.storedAt || '') || 0;
    const unrefMs = Date.parse(meta.unreferencedAt || '') || 0;
    const refMs = Math.max(storedMs, unrefMs);
    if (graceHours > 0 && refMs > cutoffMs) continue;
    candidates.push({ sha, size });
  }
  return { candidates, totalBytes, totalCount, blocked, blockedReason, uncoveredProfiles, cursorMismatchProfiles };
}

export async function handleBlobRoutes({ req, res, route, who, ownerKey, maxAccountQuota, fail, bounded, jsonBody, transact, getState, log, syncStore, reply }) {
  const { syncDir, blobsDir } = syncStore;
  const uploadsDir = path.join(syncDir, 'uploads');

  if (route === '/api/sync/v1/blobs/check' && req.method === 'POST') {
    const body = await jsonBody(req, 2 * 1024 * 1024);
    if (!Array.isArray(body.hashes) || body.hashes.length > 5000) throw fail('附件哈希列表格式无效。');
    const known = getState().syncBlobs || {};
    const missing = [];
    for (const raw of body.hashes) {
      const sha = String(raw || '').toLowerCase();
      if (!SHA_RE.test(sha)) throw fail('无效的 SHA-256 指纹：' + raw);
      if (!known[sha] || !hasBlobOwnerAccess(known[sha], ownerKey) || !(await findBlobFile(blobsDir, sha))) {
        missing.push(sha);
      }
    }
    reply({ missing });
    return true;
  }

  if (route === '/api/sync/v1/blobs/gc' && req.method === 'POST') {
    const body = await jsonBody(req, 4 * 1024 * 1024);
    if (!Array.isArray(body.liveHashes) || body.liveHashes.length > 50000) throw fail('活跃哈希列表格式无效。');
    const dryRun = body.dryRun !== false;
    const graceHours = Math.max(0, Math.min(720, Number(body.graceHours ?? 24) || 0));
    const accountId = who?.accountId ? String(who.accountId) : '';
    const activeUploadShas = await collectActiveUploadShas(uploadsDir);
    const nowMs = Date.now();

    if (dryRun) {
      const evalRes = evaluateOwnerBlobGc(getState(), { ownerKey, accountId, body, activeUploadShas, dryRun: true, graceHours, nowMs });
      const reclaimableBytes = evalRes.candidates.reduce((acc, c) => acc + c.size, 0);
      reply({
        ok: true,
        dryRun: true,
        blocked: evalRes.blocked,
        ...(evalRes.blocked ? { message: evalRes.blockedReason, uncoveredProfiles: evalRes.uncoveredProfiles, cursorMismatchProfiles: evalRes.cursorMismatchProfiles } : {}),
        reclaimableCount: evalRes.candidates.length,
        reclaimableBytes,
        totalBlobCount: evalRes.totalCount,
        totalBytes: evalRes.totalBytes
      });
      return true;
    }

    const toUnlink = [];
    const summary = await transact(s => {
      const evalRes = evaluateOwnerBlobGc(s, { ownerKey, accountId, body, activeUploadShas, dryRun: false, graceHours, nowMs: Date.now() });
      if (evalRes.blocked) throw fail(evalRes.blockedReason || '孤儿清理范围校验未通过，已拒绝删除。', 409);
      let freedBytes = 0;
      let deletedCount = 0;
      for (const { sha, size } of evalRes.candidates) {
        const meta = s.syncBlobs?.[sha];
        if (!meta) continue;
        if (meta.owners && typeof meta.owners === 'object') {
          delete meta.owners[ownerKey];
          if (Object.keys(meta.owners).length === 0) {
            delete s.syncBlobs[sha];
            toUnlink.push(sha);
          }
        } else if (ownerKey === 'local-owner') {
          delete s.syncBlobs[sha];
          toUnlink.push(sha);
        }
        freedBytes += size;
        deletedCount++;
      }
      if (deletedCount > 0) log(s, 'owner', 'sync-blob-gc', { deletedCount, freedBytes, ownerKey });
      const remaining = computeStorageBreakdown(s.syncBlobs, ownerKey, maxAccountQuota);
      return { ok: true, dryRun: false, deletedCount, freedBytes, storage: remaining };
    });

    for (const sha of toUnlink) {
      await fs.unlink(shardedBlobPath(blobsDir, sha)).catch(() => {});
      await fs.unlink(path.join(blobsDir, sha + '.blob')).catch(() => {});
    }
    reply(summary);
    return true;
  }

  if (route === '/api/sync/v1/uploads' && req.method === 'POST') {
    const body = await jsonBody(req, 64 * 1024);
    const sha = String(body.sha256 || '').toLowerCase();
    const totalSize = Number(body.size || 0);
    const chunkSize = Math.max(256 * 1024, Math.min(MAX_CHUNK_BYTES, Number(body.chunkSize || DEFAULT_CHUNK_BYTES) || DEFAULT_CHUNK_BYTES));
    if (!SHA_RE.test(sha)) throw fail('无效的 SHA-256 指纹。');
    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_SYNC_BLOB) throw fail('附件大小超出上限（最大 2 GiB）。', 413);

    const existing = getState().syncBlobs?.[sha];
    if (existing && hasBlobOwnerAccess(existing, ownerKey) && (await findBlobFile(blobsDir, sha))) {
      reply({ ok: true, alreadyExists: true, sha256: sha, size: existing.size });
      return true;
    }
    const currentUsed = computeAccountBlobBytes(getState().syncBlobs, ownerKey, sha);
    if (currentUsed + totalSize > maxAccountQuota) throw fail('当前账号同步附件存储配额不足。', 413);

    const uploadId = crypto.createHash('sha256').update(ownerKey + ':' + sha).digest('hex').slice(0, 32);
    const sessionDir = path.join(uploadsDir, uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    await fs.mkdir(sessionDir, { recursive: true, mode: 0o700 });

    const totalParts = Math.ceil(totalSize / chunkSize);
    const mime = bounded(body.contentType, 150) ? body.contentType : 'application/octet-stream';
    const category = inferBlobCategory(body.blobCategory, mime);
    let sessionMeta = null;
    try {
      const prev = JSON.parse(await fs.readFile(metaPath, 'utf8'));
      if (prev.sha256 === sha && prev.size === totalSize && prev.chunkSize === chunkSize && prev.ownerKey === ownerKey) {
        sessionMeta = prev;
      }
    } catch {}
    if (!sessionMeta) {
      await fs.rm(sessionDir, { recursive: true, force: true });
      await fs.mkdir(sessionDir, { recursive: true, mode: 0o700 });
      sessionMeta = { uploadId, sha256: sha, size: totalSize, chunkSize, totalParts, mime, category, ownerKey, createdAt: new Date().toISOString() };
      await fs.writeFile(metaPath, JSON.stringify(sessionMeta), { mode: 0o600 });
    }
    const uploadedParts = await listUploadedParts(sessionDir);
    reply({ ok: true, alreadyExists: false, uploadId, chunkSize, totalParts, uploadedParts });
    return true;
  }

  const partMatch = route.match(/^\/api\/sync\/v1\/uploads\/([a-f0-9]{32})\/parts\/(\d+)$/);
  if (partMatch && req.method === 'PUT') {
    const uploadId = partMatch[1];
    const partIndex = Number(partMatch[2]);
    if (!UPLOAD_ID_RE.test(uploadId)) throw fail('无效的分片上传会话。');
    const sessionDir = path.join(uploadsDir, uploadId);
    let meta;
    try { meta = JSON.parse(await fs.readFile(path.join(sessionDir, 'meta.json'), 'utf8')); }
    catch { throw fail('分片上传会话不存在或已过期。', 404); }
    if (meta.ownerKey !== ownerKey) throw fail('无权写入该上传会话。', 403);
    if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex >= meta.totalParts) throw fail('分片序号超出范围。', 400);

    const partPath = path.join(sessionDir, `part-${partIndex}.bin`);
    const tempPath = partPath + '.' + crypto.randomUUID() + '.tmp';
    let written = 0;
    try {
      await pipeline(
        req,
        new Transform({
          transform(chunk, _enc, cb) {
            written += chunk.length;
            if (written > MAX_CHUNK_BYTES) return cb(fail('单个分片超过 16 MiB 上限。', 413));
            cb(null, chunk);
          }
        }),
        createWriteStream(tempPath, { flags: 'wx', mode: 0o600 })
      );
      await fs.rename(tempPath, partPath);
      reply({ ok: true, uploadId, partIndex, size: written });
    } catch (error) {
      await fs.unlink(tempPath).catch(() => {});
      throw error;
    }
    return true;
  }

  const completeMatch = route.match(/^\/api\/sync\/v1\/uploads\/([a-f0-9]{32})\/complete$/);
  if (completeMatch && req.method === 'POST') {
    const uploadId = completeMatch[1];
    const sessionDir = path.join(uploadsDir, uploadId);
    let meta;
    try { meta = JSON.parse(await fs.readFile(path.join(sessionDir, 'meta.json'), 'utf8')); }
    catch { throw fail('分片上传会话不存在或已过期。', 404); }
    if (meta.ownerKey !== ownerKey) throw fail('无权提交该上传会话。', 403);

    const targetPath = shardedBlobPath(blobsDir, meta.sha256);
    await fs.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    const tempPath = targetPath + '.' + crypto.randomUUID() + '.tmp';
    const hasher = crypto.createHash('sha256');
    let totalWritten = 0;
    const out = createWriteStream(tempPath, { flags: 'wx', mode: 0o600 });
    try {
      for (let i = 0; i < meta.totalParts; i++) {
        const partPath = path.join(sessionDir, `part-${i}.bin`);
        try { await fs.access(partPath); }
        catch { throw fail(`缺少第 ${i + 1}/${meta.totalParts} 个分片，请继续上传。`, 400); }
        await new Promise((resolve, reject) => {
          const rs = createReadStream(partPath);
          rs.on('data', chunk => {
            totalWritten += chunk.length;
            hasher.update(chunk);
            if (!out.write(chunk)) { rs.pause(); out.once('drain', () => rs.resume()); }
          });
          rs.on('error', reject);
          rs.on('end', resolve);
        });
      }
      await new Promise((resolve, reject) => { out.on('error', reject); out.end(resolve); });
      const actualSha = hasher.digest('hex');
      if (actualSha !== meta.sha256 || totalWritten !== meta.size) {
        throw fail('合并后附件 SHA-256 或体积校验不一致。', 400);
      }
      await fs.rename(tempPath, targetPath).catch(async err => {
        if (err.code === 'EEXIST') await fs.unlink(tempPath).catch(() => {});
        else throw err;
      });
      await saveBlobMeta(transact, log, meta.sha256, { size: totalWritten, mime: meta.mime, category: meta.category, ownerKey });
      await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
      reply({ ok: true, sha256: meta.sha256, size: totalWritten }, 201);
    } catch (error) {
      out.destroy();
      await fs.unlink(tempPath).catch(() => {});
      throw error;
    }
    return true;
  }

  const blobMatch = route.match(/^\/api\/sync\/v1\/blobs\/([a-fA-F0-9]{64})$/);
  if (blobMatch && req.method === 'PUT') {
    const expectedSha = blobMatch[1].toLowerCase();
    const declaredLen = Number(req.headers['content-length'] || 0);
    const currentUsed = computeAccountBlobBytes(getState().syncBlobs, ownerKey, expectedSha);
    if (declaredLen > 0 && currentUsed + declaredLen > maxAccountQuota) throw fail('当前账号同步附件存储配额不足。', 413);
    const targetPath = shardedBlobPath(blobsDir, expectedSha);
    await fs.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    const tempPath = targetPath + '.' + crypto.randomUUID() + '.tmp';
    const hasher = crypto.createHash('sha256');
    let size = 0;
    try {
      await pipeline(
        req,
        new Transform({
          transform(chunk, _enc, cb) {
            size += chunk.length;
            if (size > MAX_SYNC_BLOB) return cb(fail('单个同步附件超过 2 GiB 上限。', 413));
            if (currentUsed + size > maxAccountQuota) return cb(fail('当前账号同步附件存储配额不足。', 413));
            hasher.update(chunk);
            cb(null, chunk);
          }
        }),
        createWriteStream(tempPath, { flags: 'wx', mode: 0o600 })
      );
      if (hasher.digest('hex') !== expectedSha) throw fail('上传附件内容与声明的 SHA-256 指纹不一致。', 400);
      await fs.rename(tempPath, targetPath).catch(async err => {
        if (err.code === 'EEXIST') await fs.unlink(tempPath).catch(() => {});
        else throw err;
      });
      const mime = bounded(req.headers['content-type'], 150) ? req.headers['content-type'] : 'application/octet-stream';
      const category = inferBlobCategory(req.headers['x-blob-category'], mime);
      await saveBlobMeta(transact, log, expectedSha, { size, mime, category, ownerKey });
      reply({ ok: true, sha256: expectedSha, size }, 201);
    } catch (error) {
      await fs.unlink(tempPath).catch(() => {});
      throw error;
    }
    return true;
  }

  if (blobMatch && (req.method === 'GET' || req.method === 'HEAD')) {
    const sha = blobMatch[1].toLowerCase();
    const meta = getState().syncBlobs?.[sha];
    if (!meta) throw fail('远端不存在该 SHA-256 附件。', 404);
    if (!hasBlobOwnerAccess(meta, ownerKey)) throw fail('无权访问其他账号的同步附件。', 403);
    const targetPath = await findBlobFile(blobsDir, sha);
    if (!targetPath) throw fail('远端附件块文件缺失。', 404);
    const st = await fs.stat(targetPath);
    const total = st.size;
    const baseHeaders = {
      'Content-Type': meta.mime || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=31536000, immutable'
    };
    const range = String(req.headers.range || '');
    if (range.startsWith('bytes=')) {
      const m = range.match(/^bytes=(\d*)-(\d*)$/);
      if (m) {
        const start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2] || 0));
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
        if (start >= 0 && start <= end && end < total) {
          res.writeHead(206, {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(end - start + 1)
          });
          if (req.method === 'HEAD') { res.end(); return true; }
          await pipeline(createReadStream(targetPath, { start, end }), res);
          return true;
        }
      }
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return true;
    }
    res.writeHead(200, { ...baseHeaders, 'Content-Length': String(total) });
    if (req.method === 'HEAD') { res.end(); return true; }
    await pipeline(createReadStream(targetPath), res);
    return true;
  }

  return false;
}
