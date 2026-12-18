/**
 * [INPUT]: 合成微信文章、内存图片与隔离 Edge 工作台
 * [OUTPUT]: Schema、净化、失败不写入、重复图共享、重试、重建 ID 和离线沙盒回归
 * [POS]: 网页 v2 专项测试
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { resolve,join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanArticle } from '../../work/desktop/site-adapters.mjs';
import { fetchImage } from '../../work/desktop/web-fetch.mjs';
const url='https://mp.weixin.qq.com/s/article';
const article='<title>QA</title><img src="ad"><div id="js_content"><p>测试正文</p>'+
 '<picture><source srcset="a 200w, b 900w"><img src="x"></picture><img data-src="b">'+
 '<div style="background-image:url(c)"></div><script type="math/tex">x^2</script>'+
 '<svg><defs><path id="x" d="M0 0"/></defs><use href="#x" onclick="alert(1)"/><foreignObject><script>bad()</script></foreignObject></svg>'.repeat(2)+
 '<math><mi>x</mi></math></div><img src="footer">';
assert.deepEqual(scanArticle(article,url).images,['b','b','c']);
const refs=[];
await fetchImage(new URL('https://cdn.example.com/a'),new URL(url),null,async (u,k,s,ref)=>{
 refs.push(ref);
 if(ref)throw Object.assign(new Error(),{statusCode:refs.length===1?403:418});
});
assert.deepEqual(refs,[url,'https://mp.weixin.qq.com/',undefined]);
const dir=resolve('outputs/web-v2-qa');
execFileSync(process.execPath,['work/analog-notes/scripts/build-desktop-workspace.mjs',dir,'--version','26.1218.004']);
const require=createRequire(import.meta.url);
let chromium;
try{chromium=require(process.env.DONOTE_PLAYWRIGHT_MODULE||'playwright').chromium}
catch{chromium=createRequire(join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/package.json'))('playwright').chromium}
const browser=await chromium.launch({channel:'msedge'});
try{
 const page=await browser.newPage();
 await page.addInitScript(()=>{
  const events=new EventTarget();
  window.chrome=window.chrome||{};
  window.chrome.webview={addEventListener:(...args)=>events.addEventListener(...args),removeEventListener:(...args)=>events.removeEventListener(...args),
   postMessage:m=>{
    if(m.type==='capture-cleanup')window.cleanupCount=(window.cleanupCount||0)+1;
    if(m.type!=='capture-web-article')return;
    window.qaBatch=m.assets;
    const jobId='b'.repeat(32),manifestUrl='https://capture.yams-one.example/'+jobId+'/manifest.json';
    queueMicrotask(()=>events.dispatchEvent(new MessageEvent('message',{data:{type:'done',id:m.id,jobId,manifestUrl}})));
   }};
 });
 page.on('pageerror',err=>console.error(err.message));
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin!=='https://yams-one.example')return route.abort();
  try{await route.fulfill({path:join(dir,decodeURIComponent(u.pathname))})}catch{await route.abort()}
 });
 await page.goto('https://yams-one.example/index.html');
 await page.waitForFunction(()=>typeof ready!=='undefined'&&ready);
 await page.context().setOffline(true);
 const result=await page.evaluate(async({url,article})=>{
  const check=(value,label)=>{if(!value)throw new Error(label)};
  const plan=webImagePlan(400000,'image/png',800,6000,false);
  check(plan.height===6000&&plan.width===800&&plan.quality===.92,'long image');
  check(!webImagePlan(400000,'image/gif',2400,6000,false)&&!webImagePlan(300000,'image/jpeg',3000,800,false),'byte preservation');
  const tall=document.createElement('canvas');
  tall.width=800;tall.height=6000;
  const pixels=tall.getContext('2d').createImageData(800,300);
  for(let i=0;i<pixels.data.length;i+=4){
   pixels.data[i]=(i*173)%251;pixels.data[i+1]=Math.floor(i/123)%235;pixels.data[i+2]=Math.floor(i/241)%197;pixels.data[i+3]=255;
  }
  for(let y=0;y<6000;y+=300)tall.getContext('2d').putImageData(pixels,0,y);
  const longBlob=await new Promise(r=>tall.toBlob(r));
  const converted=await webAssetFromBlob(longBlob,'https://cdn.example.org/long.png');
  check(longBlob.size>307200&&converted.file.mime==='image/webp'&&converted.file.width===800&&converted.file.height===6000,'real tall PNG conversion');
  const original=await webAssetFromBlob(longBlob,'https://cdn.example.org/long.png',true);
  check(original.blob===longBlob,'original quality');
  tall.width=0;
  const canvas=document.createElement('canvas');canvas.width=300;canvas.height=200;
  const distinct=[];
  for(let index=0;index<30;index++){
   const ctx=canvas.getContext('2d');
   ctx.fillStyle='rgb('+index+',105,32)';ctx.fillRect(0,0,300,200);
   const source=new URL('unique-'+index,url).href;
   distinct.push(await webAssetFromBlob(await new Promise(r=>canvas.toBlob(r)),source));
  }
  const many=parseCapturedWebArticle(url,'<article>电路图'+distinct.map(a=>'<img data-src="'+a.file.originUrl+'">').join('')+'</article>',
   {assets:Object.fromEntries(distinct.map(a=>[a.file.originUrl,a.file])),media:distinct});
  const manyNote=await storeWebPage(many,appState.activeId,url);
  check(validWebArticle(manyNote)&&partitionRecordAttachments(manyNote).companionImages.length===30,'30 unique images in storage');
  const doc=captureTemplate(await inlineWebImages(many.contentHtml,manyNote,appState.activeId));
  check(doc.content.querySelectorAll('img[src^="data:image/"]').length===30,'offline 30-image export');
  const blob=await new Promise(r=>canvas.toBlob(r));
  const asset=await webAssetFromBlob(blob,new URL('b',url).href);
  const assets={[new URL('b',url).href]:asset.file};
  const partial=parseCapturedWebArticle(url,article,{assets,media:[asset]});
  check(partial.missingImages===1&&partial.contentHtml.includes('data-origin-src='),'missing');
  assets[new URL('c',url).href]=asset.file;
  const page=parseCapturedWebArticle(url,article.replace('</div><img src="footer">','<img data-src="b">'.repeat(30)+'</div>'),{assets,media:[asset]});
  const html=safeCapturedHtml(page.contentHtml),root=captureTemplate(html).content;
  check(!/onclick|foreignObject|script|bad\(/i.test(html)&&root.querySelectorAll('svg[data-formula-svg]').length===2,'XSS');
  check(new Set([...root.querySelectorAll('path')].map(n=>n.id)).size===2&&[...root.querySelectorAll('use')].every(n=>n.getAttribute('href')==='#'+n.parentNode.querySelector('path').id),'SVG references');
  check(root.querySelector('math')&&root.querySelector('.web-katex')?.dataset.tex==='x^2','formula');
  const initial=await storeWebPage(partial,appState.activeId,url);
  const before=webRecord(initial.id);
  before.webReading={mode:'article',scroll:.35,updatedAt:new Date().toISOString()};
  before.attachments[0].e2eeBlob={cipherSha256:'a'.repeat(64)};
  const origFetch=window.fetch;
  const unchanged=JSON.stringify(before);
  window.fetch=async()=>Response.json({retry:true,url,assets:[]});
  let failed=false;
  try{await retryWebImages({id:initial.id,profileId:appState.activeId})}
  catch(error){failed=error.message.includes('未能取得缺图')}
  finally{window.fetch=origFetch}
  check(failed&&window.cleanupCount===1&&JSON.stringify(webRecord(initial.id))===unchanged,'failed repair keeps record');
  window.cleanupCount=0;
  window.fetch=async name=>name.endsWith('manifest.json')?Response.json({retry:true,url,assets:[
   {url:new URL('c',url).href,file:'item-1.bin',mime:blob.type}]}):new Response(blob);
  try{await retryWebImages({id:initial.id,profileId:appState.activeId})}finally{window.fetch=origFetch}
  const repaired=webRecord(initial.id);
  check(window.cleanupCount===1&&window.qaBatch.length===1&&window.qaBatch[0]===new URL('c',url).href,'only missing URL');
  check(repaired.webArticle.offlineStatus==='complete'&&repaired.webReading.scroll===.35&&!repaired.attachments[0].e2eeBlob,'repair metadata');
  check(repaired.attachments.length===3,'same content repair dedupe');
  const saved=await storeWebPage(page,appState.activeId,url);
  await storeWebPage({...page,pdfBlob:new Blob(['%PDF-test'])},appState.activeId,url,saved);
  check(webRecord(saved.id).attachments.at(-1).webRole==='pdf','PDF companion');
  check(validWebArticle(saved)&&saved.webArticle.assetStats.cached===1,'schema');
  const invalid=structuredClone(saved);invalid.attachments.push(invalid.attachments.at(-1));
  check(!validWebArticle(invalid),'duplicate key');
  const legacy=structuredClone(saved);legacy.attachments.pop();delete legacy.webArticle.schemaVersion;
  check(validWebArticle(legacy)&&safeCapturedHtml('<img src="'+canvas.toDataURL()+'">').includes('data:image'),'v1');
  const companion=await storeWebPage({...page,pdfBlob:new Blob(['%PDF-test'])},appState.activeId,url,legacy);
  check(companion.id!==legacy.id&&companion.attachments.length===1&&!companion.attachments[0].webRole,'v1 separate PDF');
  const {backup}=await collectBackup(true);
  backup.records=backup.records.filter(r=>r.id===saved.id);
  validateBackup(backup);
  const [entry]=await stageBackupRecords(backup.records,null,{...activeProfile(),records:[]},()=>{});
  check(entry.note.attachments.every((a,i)=>a.id!==backup.records[0].attachments[i].id)&&entry.note.attachments[2].assetKey===asset.file.assetKey,'restore');
  const next=structuredClone(appState);next.profiles.find(p=>p.id===next.activeId).records=[entry.note];
  await commitState(next,entry.writes);
  const note=entry.note;
  check(note.attachments.some(a=>a.webRole==='pdf'),'restored PDF');
  check(partitionRecordAttachments(note).companionImages.length===1,'hidden assets');
  check(await thumbnail(note.attachments[2],appState.activeId),'cover');
  await openSavedWebpage(note);
  check(webReaderSession&&!webReaderSession.frame.srcdoc,'lazy');
  const portable=exportWebArticle(note,await inlineWebImages(html,note,appState.activeId));
  check(!portable.includes('blob:')&&portable.includes('data:image/png;base64,'),'export');
  webReaderSession.snapshotMode.click();
  return note.webArticle.assetStats;
 },{url,article});
 await page.waitForFunction(()=>webReaderSession?.frame.srcdoc.includes('data:image/png;base64,')&&
   [...webReaderSession.article.querySelectorAll('img')].length===33&&[...webReaderSession.article.querySelectorAll('img')].every(i=>i.naturalWidth===300));
 assert.equal(await page.evaluate(()=>webReaderSession.urls.size),1);
 assert.equal(await page.locator('.web-reader-snapshot iframe').getAttribute('sandbox'),'');
 await page.frameLocator('.web-reader-snapshot iframe').locator('img[data-web-asset]').first().evaluate(i=>i.decode());
 if(process.argv[2]){
  const folder=resolve(process.argv[2]);
  const manifest=JSON.parse(await readFile(join(folder,'manifest.json'),'utf8'));
  const payload={};
  for(const name of ['manifest.json','page.txt',...manifest.assets.map(a=>a.file)]){
   assert.match(name,/^[\w-]+\.(?:json|txt|bin)$/);
   payload[name]=(await readFile(join(folder,name))).toString('base64');
  }
  const report=await page.evaluate(async files=>{
   const jobId='a'.repeat(32),manifestUrl='https://capture.yams-one.example/'+jobId+'/manifest.json';
   const orig=window.fetch;
   window.fetch=async url=>url.startsWith('data:')?orig(url):new Response(Uint8Array.from(atob(files[url.split('/').at(-1)]),c=>c.charCodeAt(0)));
   let stage;
   try{stage=await readWebStage({jobId,manifestUrl})}finally{window.fetch=orig}
   const captured=parseCapturedWebArticle(stage.url,stage.html,stage);
   const note=await storeWebPage(captured,appState.activeId,canonicalWebArticleUrl(stage.url));
   const html=await inlineWebImages(safeCapturedHtml(captured.contentHtml),note,appState.activeId);
   const snap=await inlineWebImages(safeCapturedHtml(captured.snapshotHtml,{snapshot:true}),note,appState.activeId,true);
   async function decode(input){
    const template=captureTemplate(input);
    const images=[...template.content.querySelectorAll('img[data-web-asset]')];
    for(const node of images){
     if(!node.src.startsWith('data:image/'))throw new Error('non-local source');
     const image=new Image();image.src=node.src;await image.decode();
    }
    return images.length;
   }
   return {article:await decode(html),snapshot:await decode(snap),...note.webArticle.assetStats};
  },payload);
  assert.ok(report.article>=manifest.assets.length&&report.snapshot>=manifest.assets.length&&report.failed===0);
  console.log('PASS offline public fixture',report);
 }
 console.log('PASS offline Schema v2: 30 distinct + 33 repeated references, real 800x6000 PNG, formulae, sandbox, cover, archive restore, single-file HTML',result);
}finally{await browser.close()}
