/**
 * [INPUT]: Existing state.json, or explicitly imported state.sqlite, and serialized edit callbacks.
 * [OUTPUT]: Durable per-entry transactions, bounded encrypted conflict history and JSON checkpoints.
 * [POS]: DoNote cloud sync storage and offline conversion tool. No attachment bytes or keys here.
 * [PROTOCOL]: Import offline only. Never initialize an empty database on read failure.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const collections = new Set(['records', 'recordSeq', 'annotations', 'annotationSeq',
  'mdAnnotations', 'mdAnnotationSeq', 'devices', 'revokedDevices', 'tombstones', 'reading']);
const isMap = x => x && typeof x === 'object' && !Array.isArray(x);

function validate(s) {
  if (!isMap(s) || !isMap(s.syncSpaces) || !isMap(s.syncBlobs) || !Array.isArray(s.audit))
    throw new Error('Invalid sync state. Refusing to start with an empty store.');
  for (const space of Object.values(s.syncSpaces)) {
    if (!isMap(space) || !isMap(space.records) || !Number.isSafeInteger(space.cursor) || space.cursor < 0)
      throw new Error('Invalid sync space or cursor');
  }
  return s;
}

async function exists(file) {
  try { await fs.stat(file); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

export async function writeSnapshot(file, value) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
    await fs.rename(tmp, file);
    const dir = await fs.open(path.dirname(file), 'r');
    try { await dir.sync(); } finally { await dir.close(); }
  } catch (e) {
    await fs.unlink(tmp).catch(() => {});
    throw e;
  }
}

// One SQLite row per record, attachment, annotation bundle or device. Retain all
// extension fields, including unknown fields and empty dictionaries, in the base row.
function encodeRows(state) {
  const rows = new Map();
  const base = { ...state, syncBlobs: {}, syncSpaces: Object.create(null) };
  for (const [hash, blob] of Object.entries(state.syncBlobs))
    rows.set(JSON.stringify(['syncBlobs',hash]), JSON.stringify(blob));
  for (const [id, space] of Object.entries(state.syncSpaces)) {
    const header = base.syncSpaces[id] = { ...space };
    for (const field of collections) {
      if (!isMap(space[field])) continue;
      header[field] = {};
      for (const [key, entry] of Object.entries(space[field]))
        rows.set(JSON.stringify(['syncSpaces',id,field,key]), JSON.stringify(entry));
    }
  }
  rows.set('base', JSON.stringify(base));
  return rows;
}

function decodeRows(rows) {
  const state = validate(JSON.parse(rows.get('base')));
  for (const [key, value] of rows) {
    if (key === 'base') continue;
    const keys = JSON.parse(key);
    let dict = state;
    for (const part of keys.slice(0,-1)) {
      if (!Object.hasOwn(dict,part) || !isMap(dict[part])) throw new Error('Malformed database path');
      dict = dict[part];
    }
    Object.defineProperty(dict,keys.at(-1),{ value: JSON.parse(value), enumerable:true, configurable:true, writable:true });
  }
  return validate(state);
}

async function connect(file, create = false, readOnly = false) {
  const { DatabaseSync } = await import('node:sqlite');
  if (!create && !await exists(file)) throw new Error('Missing state.sqlite. Check volume or run offline import.');
  const db = new DatabaseSync(file, { readOnly });
  db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;');
  if (!readOnly) db.exec('PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;');
  if (create) db.exec('CREATE TABLE entries(k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID; ' +
    'CREATE TABLE conflicts(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL); PRAGMA user_version=1;');
  if (db.prepare('PRAGMA user_version').get().user_version !== 1 ||
      db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Invalid state.sqlite');
  return db;
}
function readRows(db) {
  return new Map(db.prepare('SELECT k,v FROM entries').all().map(r=>[r.k,r.v]));
}
function persist(db, before, next, conflicts = []) {
  const put = db.prepare('INSERT OR REPLACE INTO entries(k,v) VALUES (?,?)');
  const del = db.prepare('DELETE FROM entries WHERE k=?');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const key of before.keys()) if (!next.has(key)) del.run(key);
    for (const [key,v] of next) if (before.get(key) !== v) put.run(key,v);
    if (conflicts.length) {
      const save = db.prepare('INSERT INTO conflicts(at,payload) VALUES (?,?)');
      for (const entry of conflicts) save.run(Date.now(), JSON.stringify(entry));
      // Bounded recovery history. Only envelopes already encrypted by clients are saved.
      db.exec('DELETE FROM conflicts WHERE id NOT IN (SELECT id FROM ' +
        '(SELECT id, sum(length(CAST(payload AS BLOB))) OVER (ORDER BY id DESC) AS total FROM conflicts) ' +
        'WHERE total <= 67108864 ORDER BY id DESC LIMIT 200)');
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

export async function importOffline(root) {
  const file = path.join(root,'state.sqlite');
  const state = validate(JSON.parse(await fs.readFile(path.join(root,'state.json'),'utf8')));
  if (await exists(file)) throw new Error('Refusing to overwrite state.sqlite');
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  const db = await connect(tmp,true);
  try {
    await fs.chmod(tmp,0o600);
    persist(db,new Map(),encodeRows(state));
    if (!isDeepStrictEqual(state,decodeRows(readRows(db)))) throw new Error('SQLite round-trip mismatch');
  } finally { db.close(); }
  await fs.link(tmp,file);
  await fs.unlink(tmp);
  await fs.writeFile(path.join(root,'.sqlite-required'),'1',{mode:0o600,flush:true});
}

export async function exportState(root) {
  const db = await connect(path.join(root,'state.sqlite'),false,true);
  try { return decodeRows(readRows(db)); } finally { db.close(); }
}

export async function openState(root, requireSQLite = false) {
  const sql = path.join(root,'state.sqlite'), file = path.join(root,'state.json');
  const db = requireSQLite || await exists(path.join(root,'.sqlite-required')) || await exists(sql) ? await connect(sql) : null;
  let previous = db ? readRows(db) : null;
  let state;
  if (db) state = decodeRows(previous);
  else if (await exists(file)) state = validate(JSON.parse(await fs.readFile(file,'utf8')));
  else {
    if ((await fs.readdir(root)).length) throw new Error('Missing state.json in a nonempty volume');
    state = { syncBlobs:{}, syncSpaces:{}, audit:[] };
    await writeSnapshot(file,state);
  }
  let tail = Promise.resolve(), dirty = false, timer;
  const enqueue = fn => {
    const run = tail.then(fn);
    tail = run.catch(()=>{});
    return run;
  };
  const checkpoint = () => enqueue(async () => {
    if (!dirty) return;
    await writeSnapshot(file,state);
    dirty = false;
  });
  if (db) {
    timer = setInterval(()=>checkpoint().catch(()=>console.error('JSON checkpoint failed')),60000);
    timer.unref();
  }
  return {
    getState: () => state,
    transact: fn => enqueue(async () => {
      const draft = structuredClone(state), conflicts = [];
      const result = await fn(draft, envelope => conflicts.push(envelope));
      validate(draft);
      if (db) {
        const rows = encodeRows(draft);
        persist(db,previous,rows,conflicts);
        previous = rows;
        dirty = true;
      } else await writeSnapshot(file,draft);
      state = draft;
      return result;
    }),
    async close() {
      clearInterval(timer);
      try { await checkpoint(); } finally { db?.close(); }
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.env.DATA_DIR || '/data';
  if (process.argv[2] === 'import') await importOffline(root);
  else if (process.argv[2] === 'export') await writeSnapshot(path.join(root,'state.json'),await exportState(root));
  else throw new Error('Use import or export on a stopped instance');
}
