/**
 * [INPUT]: 读取用户选择的本地 Markdown / DOCX / PPTX / PDF 等文件及同批导入的配图与关联子文档。
 * [OUTPUT]: 提供 attachmentFromFile（登记导入相对路径 sourcePath）、parseMarkdown、Markdown 两阶段去重互链与历史占位链接回填、legacyPptxExcerpt 与既有文档批量入库流程。
 * [POS]: 工作台外部文档解析与结构化入库层，衔接 file-drop-triage.js、import-progress.js 与记录持久化。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';
$('importExisting').onclick=()=>$('existingFileInput').click();
function attachmentFromFile(file){return {id:crypto.randomUUID(),name:file.name,size:file.size,mime:inferredMime(file),addedAt:new Date().toISOString(),sourcePath:getFileRelPath(file)}}
function readXml(source){const doc=new DOMParser().parseFromString(source,'text/xml');if(doc.querySelector('parsererror'))throw new Error('文档内的 XML 格式无效。');return doc}
function safeDecodeUriPart(str){
 try{return decodeURIComponent(str)}catch{return str}
}
function normalizeRelPath(raw){
 const cleaned=safeDecodeUriPart(String(raw||'').trim().replace(/\\/g,'/').split(/[?#]/)[0]);
 const parts=cleaned.split('/'),stack=[];
 for(const part of parts){
  if(!part||part==='.')continue;
  if(part==='..'){if(stack.length&&stack[stack.length-1]!=='..')stack.pop();continue}
  stack.push(part);
 }
 return stack.join('/');
}
function getFileRelPath(file){
 return normalizeRelPath(file?._dropRelativePath||file?.webkitRelativePath||file?.name||'');
}
function resolveRelativeMdPath(baseFileRelPath,rawTarget){
 const str=String(rawTarget||'').trim();
 const hashIdx=str.indexOf('#');
 const pathRaw=hashIdx>=0?str.slice(0,hashIdx):str;
 const anchor=hashIdx>=0?safeDecodeUriPart(str.slice(hashIdx+1)).trim():'';
 const cleanTarget=safeDecodeUriPart(pathRaw.replace(/\\/g,'/').split('?')[0]).trim();
 const baseNorm=normalizeRelPath(baseFileRelPath);
 const baseDir=baseNorm.includes('/')?baseNorm.slice(0,baseNorm.lastIndexOf('/')):'';
 const joined=cleanTarget.startsWith('/')?cleanTarget.slice(1):(baseDir?baseDir+'/'+cleanTarget:cleanTarget);
 const resolvedPath=normalizeRelPath(joined);
 const fileName=resolvedPath.split('/').at(-1)||'';
 return {resolvedPath,fileName,anchor};
}
async function computeMdContentHash(text){
 const str=String(text||'');
 if(typeof crypto!=='undefined'&&crypto.subtle&&typeof TextEncoder!=='undefined'){
  try{
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str));
   return Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('');
  }catch{}
 }
 // 确定性 64-bit FNV-1a 降级指纹
 let h1=0x811c9dc5,h2=0x01000193;
 for(let i=0;i<str.length;i++){
  const c=str.charCodeAt(i);
  h1=Math.imul(h1^c,0x01000193)>>>0;
  h2=Math.imul(h2^(c>>>1)^i,0x85ebca6b)>>>0;
 }
 return h1.toString(16).padStart(8,'0')+h2.toString(16).padStart(8,'0');
}
function noteMdFileName(note){
 if(note?.importMeta?.fileName)return note.importMeta.fileName;
 const att=(note?.attachments||[]).find(a=>/\.(md|markdown)$/i.test(a?.name||''));
 return att?att.name:'';
}
function findExistingMdRecord(existingRecords,relPath,fileName,contentHash){
 const list=Array.isArray(existingRecords)?existingRecords:[];
 const normRel=normalizeRelPath(relPath).toLowerCase();
 const normName=String(fileName||'').trim().toLowerCase();
 if(normRel){
  const byExactRel=list.find(n=>n?.importMeta?.relPath&&normalizeRelPath(n.importMeta.relPath).toLowerCase()===normRel);
  if(byExactRel)return {record:byExactRel,matchKind:'relPath'};
 }
 if(contentHash){
  const byHash=list.find(n=>n?.importMeta?.contentHash&&n.importMeta.contentHash===contentHash);
  if(byHash)return {record:byHash,matchKind:'hash'};
 }
 if(normRel&&normRel.includes('/')){
  const bySuffix=list.find(n=>{
   const prevRel=normalizeRelPath(n?.importMeta?.relPath||'').toLowerCase();
   return prevRel&&(normRel.endsWith('/'+prevRel)||prevRel.endsWith('/'+normRel));
  });
  if(bySuffix)return {record:bySuffix,matchKind:'relSuffix'};
 }
 if(normName&&(!normRel||!normRel.includes('/'))){
  const byName=list.find(n=>{
   const prevRel=normalizeRelPath(n?.importMeta?.relPath||'');
   return !prevRel.includes('/')&&noteMdFileName(n).toLowerCase()===normName;
  });
  if(byName)return {record:byName,matchKind:'fileName'};
 }
 return null;
}
function stripFirstPathSegment(relPath){
 const norm=normalizeRelPath(relPath);
 const idx=norm.indexOf('/');
 return idx>=0?norm.slice(idx+1):'';
}
function buildMdLinkResolver(existingRecords,batchEntries=[]){
 const byPath=new Map(),byName=new Map(),byStem=new Map();
 function register(relPath,fileName,noteId){
  if(!noteId)return;
  const norm=normalizeRelPath(relPath).toLowerCase();
  if(norm){
   byPath.set(norm,noteId);
   const stripped=stripFirstPathSegment(norm);
   if(stripped&&!byPath.has(stripped))byPath.set(stripped,noteId);
  }
  const fn=String(fileName||norm.split('/').at(-1)||'').trim().toLowerCase();
  if(fn){
   if(!byName.has(fn))byName.set(fn,noteId);
   const stem=fn.replace(/\.(md|markdown)$/i,'');
   if(stem&&!byStem.has(stem))byStem.set(stem,noteId);
  }
 }
 for(const rec of (existingRecords||[])){
  const fn=noteMdFileName(rec);
  const rel=rec?.importMeta?.relPath||fn;
  if(rel||fn)register(rel,fn,rec.id);
 }
 // 同批导入优先覆盖同名旧项，确保指向本次归属 ID
 for(const entry of (batchEntries||[])){
  register(entry.relPath,entry.fileName,entry.noteId);
 }
 return {
  resolve(baseRelPath,rawTarget){
   const info=resolveRelativeMdPath(baseRelPath,rawTarget);
   const key=info.resolvedPath.toLowerCase();
   const stripped=stripFirstPathSegment(key);
   const fn=info.fileName.toLowerCase();
   const stem=fn.replace(/\.(md|markdown)$/i,'');
   let noteId=byPath.get(key)||null;
   if(!noteId&&stripped)noteId=byPath.get(stripped)||null;
   if(!noteId&&key){
    for(const [k,id] of byPath.entries()){
     if(k.endsWith('/'+key)||key.endsWith('/'+k)){noteId=id;break}
    }
   }
   if(!noteId&&fn)noteId=byName.get(fn)||null;
   if(!noteId&&stem)noteId=byStem.get(stem)||null;
   return {...info,noteId};
  }
 };
}
function linkBidirectionalResearch(allRecords,sourceId,targetIds){
 if(!sourceId||!Array.isArray(targetIds)||!targetIds.length)return;
 const source=allRecords.find(r=>r.id===sourceId);
 if(!source)return;
 const addLink=(rec,id)=>{
  if(!rec||!id||rec.id===id)return;
  const cur=Array.isArray(rec.researchLinks)?rec.researchLinks:[];
  if(!cur.includes(id)&&cur.length<100)rec.researchLinks=[...cur,id];
 };
 for(const tid of targetIds){
  addLink(source,tid);
  const target=allRecords.find(r=>r.id===tid);
  if(target)addLink(target,sourceId);
 }
}
function backfillPendingMdLinks(allRecords,resolver){
 if(!Array.isArray(allRecords)||!resolver)return 0;
 let backfilled=0;
 for(const rec of allRecords){
  if(!rec?.bodyHtml||!rec.bodyHtml.includes('pending-note-link'))continue;
  const tpl=document.createElement('template');
  tpl.innerHTML=rec.bodyHtml;
  const pendingNodes=[...tpl.content.querySelectorAll('span.pending-note-link[data-note-ref]')];
  if(!pendingNodes.length)continue;
  let changed=false;
  const newLinked=[];
  for(const span of pendingNodes){
   const ref=span.dataset.noteRef||'';
   const anchor=span.dataset.noteAnchor||'';
   const suffix=anchor?'#'+anchor:'';
   let hit=resolver.resolve('',ref+suffix);
   if(!hit.noteId&&rec.importMeta?.relPath)hit=resolver.resolve(rec.importMeta.relPath,ref+suffix);
   if(!hit.noteId||hit.noteId===rec.id)continue;
   const a=document.createElement('a');
   a.className='internal-note-link';
   a.setAttribute('href','#note-'+hit.noteId);
   a.dataset.noteId=hit.noteId;
   a.dataset.noteRef=hit.resolvedPath||ref;
   if(anchor)a.dataset.noteAnchor=anchor;
   while(span.firstChild)a.append(span.firstChild);
   span.replaceWith(a);
   newLinked.push(hit.noteId);
   changed=true;
   backfilled++;
  }
  if(changed){
   rec.bodyHtml=safeRichHtml(tpl.innerHTML);
   rec.body=richPlainText(rec.bodyHtml);
   rec.updatedAt=new Date().toISOString();
   linkBidirectionalResearch(allRecords,rec.id,newLinked);
  }
 }
 return backfilled;
}
function normalizeMdImgPath(raw){
 return safeDecodeUriPart(String(raw||'').trim().replace(/\\/g,'/').split(/[?#]/)[0]).replace(/^\.\//,'');
}
function decodeDataImageUrl(dataUrl,index){
 const m=String(dataUrl||'').match(/^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp));base64,([A-Za-z0-9+/=\s]+)$/i);
 if(!m)return null;
 const mime=m[1].toLowerCase()==='image/jpg'?'image/jpeg':m[1].toLowerCase();
 const ext=mime.split('/')[1]==='jpeg'?'jpg':mime.split('/')[1];
 const bin=atob(m[2].replace(/\s+/g,''));
 const bytes=new Uint8Array(bin.length);
 for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
 const blob=new Blob([bytes],{type:mime});
 return {blob,name:'内嵌图片-'+(index+1)+'.'+ext,mime,size:blob.size};
}
function preprocessMarkdownImages(text){
 // 1. 屏蔽围栏代码块与行内代码，避免代码里的 [[0]] 等语法被误改写
 // 2. 将 Obsidian 风格 ![[img.png|500]] 转为图片语法，将 [[doc#sec|别名]] / [[#节]] 转为标准链接
 // 3. 将标准 Markdown 图片/文档链接中的 Windows 反斜杠转为正斜杠
 const codeSlots=[];
 const stashCode=m=>{const k='@@DNPRECODE'+codeSlots.length+'@@';codeSlots.push(m);return k};
 const encodePath=p=>encodeURI(String(p||'').replace(/\\/g,'/')).replace(/\(/g,'%28').replace(/\)/g,'%29');
 const masked=String(text||'')
  .replace(/(^|\r?\n)(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?\r?\n\2[ \t]*(?=\r?\n|$)/g,stashCode)
  .replace(/`[^`\r\n]+`/g,stashCode);
 return masked
  .replace(/(!?)\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g,(full,bang,target,alias)=>{
   const clean=String(target||'').trim();
   if(bang==='!'){
    const imgPath=clean.split('#')[0].trim();
    if(!/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(imgPath))return full;
    const alt=(alias&&!/^\d+(?:x\d+)?$/i.test(alias.trim())?alias.trim():imgPath.split(/[\\/]/).at(-1));
    return `![${alt}](${encodePath(imgPath)})`;
   }
   if(!clean)return full;
   const [pathPart,anchorPart]=clean.split('#');
   if(!pathPart&&anchorPart){
    const label=(alias||anchorPart).trim();
    return `[${label}](#${encodePath(anchorPart)})`;
   }
   const mdTarget=/\.(md|markdown)$/i.test(pathPart)?pathPart:pathPart+'.md';
   const label=(alias||pathPart.split(/[\\/]/).at(-1)||clean).trim();
   const href=encodePath(mdTarget)+(anchorPart?'#'+encodePath(anchorPart):'');
   return `[${label}](${href})`;
  })
  .replace(/(!?)\[([^\]]*)\]\(([^)\n]+)\)/g,(full,bang,alt,dest)=>{
   if(!dest.includes('\\')||/^data:|^https?:/i.test(dest.trim()))return full;
   return `${bang}[${alt}](${dest.replace(/\\/g,'/')})`;
  })
  .replace(/@@DNPRECODE(\d+)@@/g,(_,idx)=>codeSlots[Number(idx)]??'');
}
function matchCompanionImage(companions,normPath,mdRelPath=''){
 const imageFiles=(companions||[]).filter(f=>fileIsImage({mime:f.type||inferredMime(f)}));
 // 0. 优先按当前 .md 所在目录解析后的完整相对路径精确匹配（避免多子目录同名 assets/fig1.png 冲突）
 if(mdRelPath){
  const resolved=resolveRelativeMdPath(mdRelPath,normPath).resolvedPath.toLowerCase();
  if(resolved){
   const byMdRel=imageFiles.find(f=>{
    const rel=getFileRelPath(f).toLowerCase();
    return rel&&(rel===resolved||rel.endsWith('/'+resolved)||resolved.endsWith('/'+rel));
   });
   if(byMdRel)return byMdRel;
  }
 }
 const lowerPath=normPath.toLowerCase();
 const base=normPath.split('/').at(-1)||'';
 const lowerBase=base.toLowerCase();
 // 1. 按相对路径后缀匹配
 if(lowerPath.includes('/')){
  const byRel=imageFiles.find(f=>{
   const rel=getFileRelPath(f).toLowerCase();
   return rel&&(rel===lowerPath||rel.endsWith('/'+lowerPath));
  });
  if(byRel)return byRel;
 }
 // 2. 回退按文件名精确/忽略大小写匹配
 return imageFiles.find(f=>f.name===base)||imageFiles.find(f=>f.name.toLowerCase()===lowerBase)||null;
}
async function parseMarkdown(file,companions,attachments,writes,profileId,stats=null,linkContext=null){
 const rawText=typeof linkContext?.rawText==='string'?linkContext.rawText:await file.text();
 if(rawText.length>600000)throw new Error('Markdown 内容过长，请拆分后导入。');
 const mdRelPath=linkContext?.relPath||getFileRelPath(file);
 const selfNoteId=linkContext?.selfNoteId||'';
 const resolver=linkContext?.resolver||null;
 const text=preprocessMarkdownImages(rawText);
 const root=document.createElement('template');root.innerHTML=marked.parse(text,{gfm:true,breaks:true});
 const ownerDocId=attachments.find(item=>/\.(md|markdown)$/i.test(item?.name||''))?.id||'';
 const saved=new Map();let embeddedIdx=0;
 for(const img of root.content.querySelectorAll('img')){
  const src=img.getAttribute('src')||'';
  if(/^data:image\//i.test(src)){
   const decoded=decodeDataImageUrl(src,embeddedIdx++);
   if(decoded&&decoded.size<=MAX_FILE){
    const a={id:crypto.randomUUID(),name:decoded.name,size:decoded.size,mime:decoded.mime,addedAt:new Date().toISOString(),inlineImage:true,...(ownerDocId?{companionOf:ownerDocId}:{})};
    attachments.push(a);writes.push({key:fileKey(profileId,a.id),blob:decoded.blob});
    const slot=document.createElement('span');slot.dataset.imageId=a.id;slot.dataset.width='70';slot.dataset.align='center';img.replaceWith(slot);
    continue;
   }
  }
  const normPath=normalizeMdImgPath(src);
  const match=matchCompanionImage(companions,normPath,mdRelPath);
  if(!match){
   if(stats&&!/^https?:\/\//i.test(src))stats.missingImages=(stats.missingImages||0)+1;
   const label=document.createElement('span');label.textContent='［图片：'+(img.getAttribute('alt')||normPath||src)+'，需附带原图导入］';img.replaceWith(label);continue;
  }
  const cacheKey=getFileRelPath(match)+':'+match.size;
  let a=saved.get(cacheKey);
  if(!a){if(match.size>MAX_FILE)throw new Error('图片过大：'+match.name);a=attachmentFromFile(match);a.inlineImage=true;if(ownerDocId)a.companionOf=ownerDocId;attachments.push(a);writes.push({key:fileKey(profileId,a.id),blob:match});saved.set(cacheKey,a)}
  const slot=document.createElement('span');slot.dataset.imageId=a.id;slot.dataset.width='70';slot.dataset.align='center';img.replaceWith(slot);
 }
 // 解析跨 .md 相对路径链接与小节锚点
 for(const a of [...root.content.querySelectorAll('a[href]')]){
  const href=(a.getAttribute('href')||'').trim();
  if(!href||/^(https?:|mailto:|#)/i.test(href))continue;
  const pathNoHash=href.split('#')[0].split('?')[0];
  if(!/\.(md|markdown)$/i.test(safeDecodeUriPart(pathNoHash)))continue;
  const resolved=resolver?resolver.resolve(mdRelPath,href):{...resolveRelativeMdPath(mdRelPath,href),noteId:null};
  if(resolved.noteId&&resolved.noteId!==selfNoteId){
   a.className='internal-note-link';
   a.setAttribute('href','#note-'+resolved.noteId);
   a.dataset.noteId=resolved.noteId;
   a.dataset.noteRef=resolved.resolvedPath;
   if(resolved.anchor)a.dataset.noteAnchor=resolved.anchor;
   if(stats){
    stats.linkedNoteIds=stats.linkedNoteIds||new Set();
    stats.linkedNoteIds.add(resolved.noteId);
   }
  }else if(!resolved.noteId){
   const pending=document.createElement('span');
   pending.className='pending-note-link';
   pending.dataset.noteRef=resolved.resolvedPath||normalizeRelPath(pathNoHash);
   if(resolved.anchor)pending.dataset.noteAnchor=resolved.anchor;
   pending.title='关联文档尚未导入，拖入所在文件夹后将自动关联';
   while(a.firstChild)pending.append(a.firstChild);
   a.replaceWith(pending);
   if(stats)stats.unresolvedMdLinks=(stats.unresolvedMdLinks||0)+1;
  }
 }
 return safeRichHtml(root.innerHTML);
}
const pptxExcerptIntros=[
 '已归档原始演示文稿。点击附件中的「预览 PPT」可逐页阅读。',
 '以下为 PPTX 中提取的文字和图片；原始排版请打开原件查看。',
 '以下为可编辑的文字和图片摘录。查看幻灯片原版式，请点击附件中的「预览 PPT」。'
];
function legacyPptxExcerpt(note){
 const file=note.attachments?.[0];
 return file&&/\.pptx$/i.test(file.name)&&pptxExcerptIntros.some(intro=>note.bodyHtml?.startsWith('<p>'+intro+'</p>'))?file:null;
}
async function hideLegacyPptxExcerpt(note,body,profileId){
 const file=legacyPptxExcerpt(note);if(!file)return;
 body.hidden=true;
 try{
  const zip=await JSZip.loadAsync(await readBlob(file.id,profileId));
  const slides=Object.keys(zip.files).filter(path=>/^ppt\/slides\/slide\d+\.xml$/.test(path)).sort((a,b)=>Number(a.match(/slide(\d+)/)[1])-Number(b.match(/slide(\d+)/)[1]));
  const headings=[...body.children].filter(node=>node.tagName==='H2'&&/^第 (\d+) 页(?:文字摘录)?$/.test(node.textContent));
  for(const heading of headings){
   const number=Number(heading.textContent.match(/\d+/)[0]),path=slides[number-1];
   if(!path)continue;
   const doc=readXml(await zip.file(path).async('string'));
   const originals=[...doc.getElementsByTagName('a:p')].map(p=>[...p.getElementsByTagName('a:t')].map(node=>node.textContent).join('')).filter(Boolean);
   const remaining=new Map();
   for(const text of originals)remaining.set(text,(remaining.get(text)||0)+1);
   // Remove only paragraphs still matching the source slide. Edits and added notes stay visible.
   for(let node=heading.nextElementSibling;node&&node.tagName!=='H2';){
    const next=node.nextElementSibling,text=node.textContent,count=remaining.get(text);
    if(node.tagName==='P'&&node.children.length===0&&count){node.remove();remaining.set(text,count-1)}
    node=next;
   }
   heading.remove();
  }
  body.firstElementChild?.remove();
 }catch{
  const disclosure=document.createElement('details'),label=document.createElement('summary');
  label.textContent='查看旧导入正文';disclosure.append(label,...body.childNodes);body.append(disclosure);
 }finally{body.hidden=false}
}
function fileIsDocx(file){return /\.docx$/i.test(file.name)||file.mime==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
async function readDocxHtml(file){
 const zip=await JSZip.loadAsync(file),entry=zip.file('word/document.xml');
 if(!entry)throw new Error('找不到 DOCX 正文。');
 const doc=readXml(await entry.async('string')),ns=doc.documentElement.namespaceURI;
 const body=doc.getElementsByTagNameNS(ns,'body')[0];
 if(!body)throw new Error('找不到 DOCX 正文。');
 const text=node=>[...node.getElementsByTagNameNS(ns,'t')].map(run=>run.textContent).join('');
 let html='';
 for(const node of body.children){
  if(node.localName==='p')html+='<p>'+esc(text(node))+'</p>';
  if(node.localName==='tbl'){
   const rows=[...node.children].filter(row=>row.localName==='tr');
   html+='<table><tbody>'+rows.map(row=>'<tr>'+[...row.children].filter(cell=>cell.localName==='tc').map(cell=>'<td>'+[...cell.getElementsByTagNameNS(ns,'p')].map(p=>esc(text(p))).join('<br>')+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  }
  if(html.length>120000)throw new Error('DOCX 正文过长，可从附件打开原件。');
 }
 return safeRichHtml(html);
}
$('existingFileInput').onchange=async e=>{
 const all=[...e.target.files],documents=all.filter(f=>/\.(docx|md|markdown|ppt|pptx|pdf|mp4|mp3)$/i.test(f.name));
 if(!documents.length){if(all.length)toast('请选择 DOCX、PPT、PPTX、PDF、MD、MP4 或 MP3 文件。');e.target.value='';return}
 $('importExisting').disabled=true;
 try{
  const type=activeCategory(view)?view:defaultRecordType(),writes=[],mdStats={missingImages:0,unresolvedMdLinks:0};
  if(documents.some(f=>f.size>MAX_FILE))throw new Error('单个文件不能超过 2 GB。');
  // 预读 .md 原文与哈希，避免在克隆 appState 后长时间 await 引发版本冲突
  const preReadMd=new Map();
  for(const file of documents){
   if(!/\.(md|markdown)$/i.test(file.name)||file.size>600000)continue;
   const rawText=await file.text();
   const contentHash=await computeMdContentHash(rawText);
   preReadMd.set(file,{rawText,contentHash,relPath:getFileRelPath(file)});
  }
  const next=structuredClone(appState),p=next.profiles.find(p=>p.id===next.activeId);
  // Pass 1: 预扫描 .md 文件，查重并分配最终 noteId
  const mdPlans=new Map();
  const batchEntries=[];
  for(const file of documents){
   const pre=preReadMd.get(file);
   if(!pre)continue;
   const {rawText,contentHash,relPath}=pre;
   const existing=findExistingMdRecord(p.records,relPath,file.name,contentHash);
   const action=existing?(existing.record.importMeta?.contentHash===contentHash?'reuse':'update'):'create';
   const noteId=existing?existing.record.id:crypto.randomUUID();
   mdPlans.set(file,{rawText,contentHash,relPath,existing:existing?.record||null,action,noteId});
   batchEntries.push({relPath,fileName:file.name,noteId});
  }
  const resolver=buildMdLinkResolver(p.records,batchEntries);
  let createdCount=0,reusedCount=0,updatedCount=0;
  // Pass 2: 解析正文、图片与互链
  for(const file of documents){
   const plan=mdPlans.get(file);
   if(plan){
    if(plan.action==='reuse'){
     if(plan.relPath&&(!plan.existing.importMeta?.relPath||plan.relPath.length>plan.existing.importMeta.relPath.length)){
      plan.existing.importMeta={relPath:plan.relPath,fileName:file.name,contentHash:plan.contentHash};
     }
     reusedCount++;
     continue;
    }
    const original=attachmentFromFile(file),attachments=[original];
    writes.push({key:fileKey(p.id,original.id),blob:file});
    const perStats={missingImages:0,unresolvedMdLinks:0,linkedNoteIds:new Set()};
    const html=await parseMarkdown(file,all,attachments,writes,p.id,perStats,{rawText:plan.rawText,relPath:plan.relPath,selfNoteId:plan.noteId,resolver});
    mdStats.missingImages+=perStats.missingImages;
    mdStats.unresolvedMdLinks+=perStats.unresolvedMdLinks;
    const importMeta={relPath:plan.relPath,fileName:file.name,contentHash:plan.contentHash};
    if(plan.action==='update'&&plan.existing){
     const updated=normalizeRichNote({...plan.existing,bodyHtml:html,attachments,importMeta,updatedAt:new Date().toISOString()});
     if(attachments.length>MAX_ATTACHMENTS||!validate(updated))throw new Error('导入内容或附件过多，请拆分文件。');
     Object.assign(plan.existing,updated);
     linkBidirectionalResearch(p.records,plan.existing.id,[...perStats.linkedNoteIds]);
     updatedCount++;
    }else{
     const note=normalizeRichNote({id:plan.noteId,type,title:file.name.replace(/\.[^.]+$/,'').slice(0,240)||'导入整理',date:today(),body:'',bodyHtml:html,author:'',reference:'',url:'',status:statusOptions[type][0],tags:['导入整理'],journalKind:'daily',pinned:false,attachments,importMeta,updatedAt:new Date().toISOString()});
     if(note.type==='plan'){note.planStart=today();note.planEnd=planEndFor(note.planStart,'week')}
     if(attachments.length>MAX_ATTACHMENTS||!validate(note))throw new Error('导入内容或附件过多，请拆分文件。');
     p.records.push(assignDefaultFolder(note));
     linkBidirectionalResearch(p.records,note.id,[...perStats.linkedNoteIds]);
     createdCount++;
    }
    continue;
   }
   const original=attachmentFromFile(file),attachments=[original];writes.push({key:fileKey(p.id,original.id),blob:file});let html='';
   if(fileIsDocx(original)&&!requiresExternalReader(original))html=await readDocxHtml(file).catch(()=> '');
   const note=normalizeRichNote({id:crypto.randomUUID(),type,title:file.name.replace(/\.[^.]+$/,'').slice(0,240)||'导入整理',date:today(),body:'',bodyHtml:html,author:'',reference:'',url:'',status:statusOptions[type][0],tags:['导入整理'],journalKind:'daily',pinned:false,attachments,updatedAt:new Date().toISOString()});
   if(note.type==='plan'){note.planStart=today();note.planEnd=planEndFor(note.planStart,'week')}
   if(attachments.length>MAX_ATTACHMENTS||!validate(note))throw new Error('导入内容或附件过多，请拆分文件。');p.records.push(assignDefaultFolder(note));
   createdCount++;
  }
  const backfilled=batchEntries.length?backfillPendingMdLinks(p.records,resolver):0;
  await commitState(next,writes);render();
  const summary=[];
  if(createdCount)summary.push('新增 '+createdCount+' 份');
  if(updatedCount)summary.push('更新 '+updatedCount+' 份');
  if(reusedCount)summary.push('复用关联 '+reusedCount+' 份已有文档');
  if(backfilled)summary.push('自动补齐 '+backfilled+' 处互链');
  let msg=summary.length?'导入完成：'+summary.join('，'):'已导入完成';
  if(mdStats.missingImages>0||mdStats.unresolvedMdLinks>0){
   const hints=[];
   if(mdStats.unresolvedMdLinks>0)hints.push(mdStats.unresolvedMdLinks+' 处未导入的子文档链接');
   if(mdStats.missingImages>0)hints.push(mdStats.missingImages+' 张未附带的本地配图');
   msg+='；另有 '+hints.join('、')+'，拖入所在文件夹即可自动补齐关联';
  }
  toast(msg);
 }catch(error){toast('导入未完成，原记录未修改。'+error.message)}finally{e.target.value='';$('importExisting').disabled=false}
};
