/**
 * [INPUT]: Local Node runtime, temporary directories, synthetic uploads and encrypted envelopes.
 * [OUTPUT]: Offline migration, transaction, quota, resume, concurrency and conflict tests.
 * [POS]: Standalone cloud server regressions, not included in the production image.
 * [PROTOCOL]: Never use a production directory, service URL or user token.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { importOffline, exportState, openState } from './state-store.mjs';
import { reserveDisk } from './sync-blobs.mjs';

async function fixture(t, beforeCleanup) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'donote-test-'));
  t.after(async()=>{
    try { await beforeCleanup?.(); }
    finally { await fs.rm(root,{recursive:true,force:true}); }
  });
  const initial = {audit:[],syncBlobs:{},syncSpaces:{p:{records:{},cursor:0,recordSeq:{},devices:{},tombstones:{},extra:[1,2]}}};
  await fs.writeFile(path.join(root,'state.json'),JSON.stringify(initial));
  return {root,initial};
}
test('import preserves extensions, refuses replacement and missing SQLite',async t=>{
  const {root,initial}=await fixture(t);
  await importOffline(root);
  assert.deepEqual(await exportState(root),initial);
  await assert.rejects(importOffline(root));
  await fs.rename(path.join(root,'state.sqlite'),path.join(root,'offline'));
  await assert.rejects(openState(root),/Missing/);
});
test('damaged or missing JSON never starts over',async t=>{
  const {root}=await fixture(t);
  const file=path.join(root,'state.json');
  await fs.writeFile(file,'{');
  await assert.rejects(openState(root));
  await fs.rename(file,file+'.safe');
  await assert.rejects(openState(root),/Missing/);
});
test('real SQLite write failure leaves memory and disk identical; queue recovers',async t=>{
  const {root,initial}=await fixture(t);
  await importOffline(root);
  const store=await openState(root,true);
  const db=new DatabaseSync(path.join(root,'state.sqlite'));
  db.exec("CREATE TRIGGER reject BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  await assert.rejects(store.transact(s=>{ s.syncSpaces.p.cursor++; }),/fixture/);
  assert.deepEqual(store.getState(),initial);
  assert.deepEqual(await exportState(root),initial);
  db.exec('DROP TRIGGER reject');
  db.close();
  await Promise.all([1,2,3].map(()=>store.transact(s=>{s.syncSpaces.p.cursor++;})));
  await store.close();
  assert.equal((await exportState(root)).syncSpaces.p.cursor,3);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'state.json'),'utf8')),await exportState(root));
});
test('reserve physical capacity across simultaneous uploads',async t=>{
  const {root}=await fixture(t);
  const st=await fs.statfs(root);
  const previous=process.env.DONOTE_MIN_FREE_BYTES;
  process.env.DONOTE_MIN_FREE_BYTES='0';
  const n=Math.floor(st.bavail * st.bsize * .7);
  const release=await reserveDisk(root,n,Error);
  await assert.rejects(reserveDisk(root,n,Error));
  release();
  (await reserveDisk(root,n,Error))();
  if (previous==null) delete process.env.DONOTE_MIN_FREE_BYTES;
  else process.env.DONOTE_MIN_FREE_BYTES=previous;
});

const sha = data=>crypto.createHash('sha256').update(data).digest('hex');
async function launch(t,quota=1024*1024,floor=0) {
  let stop;
  const {root}=await fixture(t,()=>stop?.());
  await importOffline(root);
  const socket=net.createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  socket.close();
  await once(socket,'close');
  const token=crypto.randomBytes(24).toString('hex');
  const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{
    HOST:'127.0.0.1',PORT:String(port),DATA_DIR:root,DONOTE_SYNC_TOKEN:token,DONOTE_REQUIRE_SQLITE:'1',
    DONOTE_MIN_FREE_BYTES:String(floor),DONOTE_SYNC_ACCOUNT_QUOTA_BYTES:String(quota)
  },stdio:['ignore','ignore','inherit']});
  const end=once(proc,'exit');
  stop=async()=>{proc.kill('SIGTERM');assert.equal((await end)[0],0);};
  const base='http://127.0.0.1:'+port;
  for(let i=0;i<100;i++){
    if(proc.exitCode!=null) throw new Error('test server stopped');
    if(await fetch(base+'/health').then(r=>r.ok).catch(()=>false)) break;
    await wait(30);
  }
  const api=(url,obj,method=obj?'POST':'GET',extra={})=>fetch(base+'/api/sync/v1/'+url,{
    method,body:Buffer.isBuffer(obj)?obj:JSON.stringify(obj),
    headers:{Authorization:'Bearer '+token,...extra}
  });
  return {api,root};
}
test('multipart short part rejected, resume, partial read and digest',async t=>{
  const {api}=await launch(t);
  const file=Buffer.alloc(300000,7), hash=sha(file);
  const start=async()=> (await api('uploads',{sha256:hash,size:file.length,chunkSize:262144})).json();
  const {uploadId}=await start();
  const url='uploads/'+uploadId;
  assert.equal((await api(url+'/parts/0',file.subarray(0,7),'PUT')).status,400);
  assert.equal((await api(url+'/parts/0',file.subarray(0,262144),'PUT')).status,200);
  assert.equal((await api(url+'/complete',{})).status,400);
  assert.deepEqual((await start()).uploadedParts,[0]);
  assert.equal((await api(url+'/parts/1',file.subarray(262144),'PUT')).status,200);
  assert.equal((await api(url+'/complete',{})).status,201);
  const r=await api('blobs/'+hash,undefined,'GET',{Range:'bytes=10-22'});
  assert.equal(r.status,206);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),file.subarray(10,23));
  assert.equal(sha(Buffer.from(await (await api('blobs/'+hash)).arrayBuffer())),hash);
  assert.equal((await start()).alreadyExists,true);
});
test('competing direct uploads cannot exceed the quota',async t=>{
  const {api}=await launch(t,16000);
  const replies=await Promise.all([3,9].map(x=>{
    const data=Buffer.alloc(14000,x);
    return api('blobs/'+sha(data),data,'PUT');
  }));
  assert.deepEqual(replies.map(r=>r.status).sort(),[201,413]);
  const st=await (await api('status')).json();
  assert.equal(st.storage.usedBytes,14000);
});
test('real HTTP low disk refusal leaves no index entry',async t=>{
  const {api}=await launch(t,1024,Number.MAX_SAFE_INTEGER);
  const data=Buffer.from('fixture');
  assert.equal((await api('blobs/'+sha(data),data,'PUT')).status,507);
  assert.equal((await (await api('status')).json()).blobCount,0);
});
test('stale encrypted conditional write is rejected atomically, v1 loser retained',async t=>{
  const {api,root}=await launch(t);
  const post=(id,ct,baseSeq)=>api('delta',{profileId:'qa',deviceId:id,sinceSeq:0,annotations:[{
    fileId:'pdf',updatedAt:'2026-12-17T12:00:0'+id+'Z',e2ee:{v:1,salt:'s',iv:'i',ct},baseSeq}]});
  const first=await (await post('1','first',0)).json();
  assert.equal(first.annotations[0].serverSeq,1);
  assert.equal((await post('2','second',0)).status,409);
  assert.equal((await exportState(root)).syncSpaces.qa.cursor,1);
  const newer=await (await post('2','second')).json();
  assert.equal(newer.annotations[0].e2ee.ct,'second');
  const db=new DatabaseSync(path.join(root,'state.sqlite'),{readOnly:true});
  assert.equal(JSON.parse(db.prepare('SELECT payload FROM conflicts').get().payload).e2ee.ct,'first');
  db.close();
  assert.equal((await post('3','third',2)).status,200);
});
