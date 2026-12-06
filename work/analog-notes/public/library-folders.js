/**
 * [INPUT]: 读取资料库文件夹、记录和当前浏览位置。
 * [OUTPUT]: 显示本层文件夹、路径和文件数量。
 * [POS]: 把资料库的创建、导航和卡片菜单转交给文件夹管理。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';
const LIBRARY_FOLDER_SCOPE='resource';
const FOLDER_ICON='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
function libraryNote(note){return note.type==='resource'||note.type==='paper'}
function libraryFolderSubCount(folderId,folders){return folders.filter(folder=>folder.parentId===folderId).length}
// 文件夹卡片显示“包含子文件夹在内”的文件总数，避免子文件夹里有资料却显示空文件夹。
function libraryFolderTotals(records,folders){
 const children=new Map(),totals=new Map();
 for(const folder of folders){
  if(!children.has(folder.parentId))children.set(folder.parentId,[]);
  children.get(folder.parentId).push(folder.id);
 }
 for(const note of records){
  if(!libraryNote(note)||!note.folderId)continue;
  totals.set(note.folderId,(totals.get(note.folderId)||0)+1);
 }
 const seen=new Set();
 const walk=id=>{
  if(seen.has(id))return 0;
  seen.add(id);
  let total=totals.get(id)||0;
  for(const child of children.get(id)||[])total+=walk(child);
  totals.set(id,total);
  return total;
 };
 for(const folder of folders)if(!folder.parentId)walk(folder.id);
 return totals;
}
// 资料库视图使用“只看本层”的匹配规则，避免进入父文件夹时把所有子文件摊平。
function libraryFolderMatcher(){
 const filter=activeFolderFilter(LIBRARY_FOLDER_SCOPE);
 if(filter===FOLDER_ALL)return ()=>true;
 if(!filter||filter===FOLDER_ROOT)return note=>!note.folderId;
 return note=>note.folderId===filter;
}

function libraryFolderTrail(filter,folders){
 const parts=[];
 let folder=folders.get(filter);
 while(folder&&parts.length<MAX_FOLDER_DEPTH){
  parts.unshift(folder);
  folder=folders.get(folder.parentId);
 }
 return parts;
}

function libraryFolderToolbar(filter,folders){
 const current=folders.get(filter);
 const crumb=(label,target,active)=>'<button type="button" class="library-crumb'+(active?' active':'')+
  '" data-folder-crumb="'+esc(target)+'" title="'+esc(label)+'"'+(active?' aria-current="location"':'')+'>'+esc(label)+'</button>';
 const separator='<span class="library-crumb-sep" aria-hidden="true">›</span>';
 const parts=[crumb(names.resource||'资料库','',!filter),...libraryFolderTrail(filter,folders).map(folder=>crumb(folder.name,folder.id,folder.id===filter))];
 if(filter===FOLDER_ROOT)parts.push(crumb('未归档',FOLDER_ROOT,true));
 if(filter===FOLDER_ALL)parts.push(crumb('全部文件',FOLDER_ALL,true));
 const tools=[
  current||filter===FOLDER_ROOT?'<button type="button" class="library-folder-action" data-folder-up="'+esc(current?.parentId||'')+'">↑ 上一级</button>':'',
  current?'<button type="button" class="icon-button" data-folder-more="'+esc(current.id)+'" title="当前文件夹操作" aria-label="当前文件夹操作" aria-haspopup="menu">…</button>':'',
  '<button type="button" class="library-folder-action" data-folder-create>＋ 新建文件夹</button>',
  '<button type="button" class="library-folder-action" data-folder-manage>管理文件夹</button>',
  filter===FOLDER_ALL?crumb('返回文件夹','',false):crumb('全部文件',FOLDER_ALL,false)
 ];
 return '<div class="library-folder-toolbar"><nav class="library-crumbs" aria-label="文件夹路径">'+parts.join(separator)+
  '</nav><div class="library-folder-tools">'+tools.join('')+'</div></div>';
}

function libraryFolderCard(folder,total,subfolders){
 const label=total?total+' 份文件':(subfolders?'暂无文件':'空文件夹');
 const meta=label+(subfolders?' · '+subfolders+' 个子文件夹':'');
 const title=esc(folder.name),id=esc(folder.id);
 return '<div class="library-folder-item" draggable="true" data-folder-card-id="'+id+'"><button type="button" class="library-folder-card" data-folder-open="'+id+
  '" title="打开 '+title+'（'+esc(meta)+' · 可拖动调整顺序或拖入其他文件夹）"><span class="folder-glyph">'+FOLDER_ICON+'</span><span class="folder-name">'+title+'</span><small>'+
  meta+'</small></button>'+
  '<button type="button" class="icon-button library-folder-more" data-folder-more="'+id+'" aria-haspopup="menu" aria-label="文件夹操作：'+title+
  '" title="文件夹操作">⋯</button></div>';
}

let cardDragState=null;
let recordCardDragId=null;
function bindLibraryFolderCardDrag(host,scope){
 if(host.dataset.cardDragBound)return;
 host.dataset.cardDragBound='1';
 const recHost=$('records');
 if(recHost&&!recHost.dataset.recordFolderDragBound){
  recHost.dataset.recordFolderDragBound='1';
  recHost.addEventListener('dragstart',event=>{
   const card=event.target.closest('.card[data-id]');
   if(!card||event.target.closest('button,a,input'))return;
   recordCardDragId=card.dataset.id;
   card.classList.add('is-dragging');
   event.dataTransfer.effectAllowed='move';
   try{event.dataTransfer.setData('application/x-donote-record',recordCardDragId)}catch{}
  });
  recHost.addEventListener('dragend',()=>{
   recordCardDragId=null;
   for(const el of recHost.querySelectorAll('.card.is-dragging'))el.classList.remove('is-dragging');
  });
 }
 const clearMarks=()=>{
  for(const el of host.querySelectorAll('.is-card-before,.is-card-into,.is-card-after,.is-dragging'))el.classList.remove('is-card-before','is-card-into','is-card-after','is-dragging');
 };
 host.addEventListener('dragstart',event=>{
  const item=event.target.closest('.library-folder-item[data-folder-card-id]');
  if(!item)return;
  const sourceId=item.dataset.folderCardId;
  cardDragState={scope,sourceId,descendants:folderDescendants(scope,sourceId)};
  item.classList.add('is-dragging');
  event.dataTransfer.effectAllowed='move';
  try{event.dataTransfer.setData('text/plain',sourceId)}catch{}
 });
 host.addEventListener('dragover',event=>{
  if(recordCardDragId){
   const crumb=event.target.closest('.library-crumb[data-folder-crumb]');
   const item=event.target.closest('.library-folder-item[data-folder-card-id]');
   const targetEl=item||crumb;
   if(targetEl){
    event.preventDefault();event.dataTransfer.dropEffect='move';
    clearMarks();targetEl.classList.add('is-card-into');
   }
   return;
  }
  if(!cardDragState)return;
  const crumb=event.target.closest('.library-crumb[data-folder-crumb]');
  if(crumb){
   const target=crumb.dataset.folderCrumb;
   if(target!==FOLDER_ALL&&target!==FOLDER_ROOT&&!cardDragState.descendants.has(target)){
    event.preventDefault();event.dataTransfer.dropEffect='move';
    clearMarks();crumb.classList.add('is-card-into');
    cardDragState.targetId=target;cardDragState.placement=target?'into':'root';
   }
   return;
  }
  const item=event.target.closest('.library-folder-item[data-folder-card-id]');
  if(!item)return;
  const targetId=item.dataset.folderCardId;
  if(cardDragState.descendants.has(targetId))return;
  event.preventDefault();event.dataTransfer.dropEffect='move';
  clearMarks();
  const rect=item.getBoundingClientRect(),ratio=(event.clientX-rect.left)/Math.max(1,rect.width);
  const placement=ratio<0.26?'before':ratio>0.74?'after':'into';
  item.classList.add('is-card-'+placement);
  cardDragState.targetId=targetId;cardDragState.placement=placement;
 });
 host.addEventListener('drop',async event=>{
  if(recordCardDragId){
   const item=event.target.closest('.library-folder-item[data-folder-card-id]');
   const crumb=event.target.closest('.library-crumb[data-folder-crumb]');
   const draggedId=recordCardDragId;
   recordCardDragId=null;clearMarks();
   if(!item&&!crumb)return;
   event.preventDefault();
   const rawTarget=item?item.dataset.folderCardId:crumb.dataset.folderCrumb;
   if(rawTarget===FOLDER_ALL)return;
   const targetFolderId=(!rawTarget||rawTarget===FOLDER_ROOT)?'':rawTarget;
   const rec=records.find(r=>r.id===draggedId);
   if(!rec||String(rec.folderId||'')===targetFolderId)return;
   const prevFolder=rec.folderId||'';
   rec.folderId=targetFolderId;rec.updatedAt=new Date().toISOString();
   try{
    await put(rec);render();
    const fname=targetFolderId?(recordFolders(scope).find(f=>f.id===targetFolderId)?.name||'目标文件夹'):'根目录';
    toast('已归档到「'+fname+'」',{label:'撤销',run:async()=>{rec.folderId=prevFolder;await put(rec);render();}});
   }catch(err){toast(err.message||'移动失败');}
   return;
  }
  if(!cardDragState)return;
  event.preventDefault();
  const {sourceId,targetId,placement}=cardDragState;
  clearMarks();cardDragState=null;
  if(placement&&typeof reorderOrMoveFolder==='function')void reorderOrMoveFolder({scope,sourceId,targetId,placement});
 });
 host.addEventListener('dragend',()=>{clearMarks();cardDragState=null;recordCardDragId=null});
}

function renderLibraryFolders(){
 const host=$('libraryFolders');if(!host)return;
 const scope=LIBRARY_FOLDER_SCOPE,enabled=view==='resource'&&!!activeProfile();
 host.hidden=!enabled;
 if(!enabled){host.replaceChildren();return}
 const filter=activeFolderFilter(scope),folders=recordFolders(scope),byId=new Map(folders.map(folder=>[folder.id,folder]));
 const cards=[];
 if(filter!==FOLDER_ALL&&filter!==FOLDER_ROOT){
  const totals=libraryFolderTotals(records,folders);
  for(const folder of folders.filter(item=>item.parentId===filter).sort(compareFolders)){
   cards.push(libraryFolderCard(folder,totals.get(folder.id)||0,libraryFolderSubCount(folder.id,folders)));
  }
  if(!filter){
   const loose=records.filter(note=>libraryNote(note)&&!note.folderId).length;
   if(loose)cards.push('<div class="library-folder-item"><button type="button" class="library-folder-card loose" data-folder-open="'+FOLDER_ROOT+'" title="查看未归档资料（'+loose+' 份文件）"><span class="folder-glyph">'+FOLDER_ICON+'</span><span class="folder-name">未归档</span><small>'+loose+' 份文件</small></button></div>');
  }
 }
 host.innerHTML=libraryFolderToolbar(filter,byId)+(cards.length?'<div class="library-folder-grid">'+cards.join('')+'</div>':'');
 bindLibraryFolderCardDrag(host,scope);
 const path=host.querySelector('.library-crumbs');
 if(filter)path.scrollLeft=path.scrollWidth;
 host.oncontextmenu=event=>{
  const card=event.target.closest('[data-folder-open],[data-folder-more]');
  if(!card)return;
  const folder=byId.get(card.dataset.folderOpen||card.dataset.folderMore);
  if(folder)showFolderContextMenu(event,folder,scope);
 };
 host.onclick=event=>{
  if(event.target.closest('[data-folder-create]')){
   openFolderAction('create',{scope,parentId:byId.get(filter)?.id||''});
   return;
  }
  if(event.target.closest('[data-folder-manage]')){openFolderManager({scope});return}
  const more=event.target.closest('[data-folder-more]');
  if(more){
   const folder=byId.get(more.dataset.folderMore);
   if(folder)showFolderContextMenu(event,folder,scope);
   return;
  }
  const location=event.target.closest('[data-folder-open],[data-folder-crumb],[data-folder-up]');
  if(!location)return;
  if(location.getAttribute('aria-current')==='location')return;
  revealFolderLocation(scope,location.dataset.folderOpen??location.dataset.folderCrumb??location.dataset.folderUp);
  host.querySelector('[aria-current="location"]')?.focus({preventScroll:true});
 };
}
