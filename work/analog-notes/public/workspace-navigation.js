/**
 * [INPUT]: 读取当前栏目、账户、导航历史和输入方式。
 * [OUTPUT]: 更新快捷导航，处理栏目的切换和工作台快捷键。
 * [POS]: 工作台导航层，切换记录视图后提供短暂反馈。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';
const workspaceHistory=['all'];
let workspaceHistoryIndex=0;
function rememberWorkspaceView(next){
 workspaceHistory.splice(workspaceHistoryIndex+1,workspaceHistory.length,next);
 workspaceHistoryIndex=workspaceHistory.length-1;
}
function moveWorkspaceView(direction){
 for(let i=workspaceHistoryIndex+direction;i>=0&&i<workspaceHistory.length;i+=direction){
  const target=workspaceHistory[i];
  if(!Object.hasOwn(names,target)||target===view)continue;
  workspaceHistoryIndex=i;switchView(target,{fromHistory:true});return;
 }
}
$('navBack').onclick=()=>moveWorkspaceView(-1);
$('navForward').onclick=()=>moveWorkspaceView(1);
function renderWorkspaceRail(items){
 const rail=$('workspaceRail'),focused=document.activeElement?.dataset.railView;
 const profile=activeProfile(),label=profile?.name||'我的工作台';
 const signature=JSON.stringify([label,profile?.role,items.map(([id,icon,count,badge])=>[id,icon,count,badge||0,names[id],typeof resolveCategoryTone==='function'?resolveCategoryTone(id):id])]);
 if(rail.dataset.signature!==signature){
  hideWorkspaceRailTip();rail.replaceChildren();rail.dataset.signature=signature;
  for(const [id,icon,count,badge] of items){
   if(id==='resource'){
    const divider=document.createElement('div');divider.className='rail-divider';divider.setAttribute('role','separator');rail.append(divider);
    const sectionCap=document.createElement('span');sectionCap.className='rail-section-label';sectionCap.setAttribute('aria-hidden','true');sectionCap.textContent='资料与典藏';rail.append(sectionCap);
   }
   const button=document.createElement('button');button.type='button';button.className='icon-button';button.dataset.railView=id;button.dataset.nav=id;
   button.dataset.catTone=typeof resolveCategoryTone==='function'?resolveCategoryTone(id):id;
   button.setAttribute('aria-label',names[id]);
   if(badge>0)button.dataset.railBadge=String(badge>999?'999+':badge);
   bindWorkspaceRailTip(button,id,count);
   button.innerHTML=svg(icon);
   const labelNode=document.createElement('span');labelNode.className='rail-label';labelNode.textContent=names[id];
   button.append(labelNode);
   button.onclick=()=>{
    hideWorkspaceRailTip();
    if(id!==view)switchView(id);
   };
   rail.append(button);
  }
  const studioDivider=document.createElement('div');studioDivider.className='rail-divider';studioDivider.setAttribute('role','separator');rail.append(studioDivider);
  const studioCap=document.createElement('span');studioCap.className='rail-section-label';studioCap.setAttribute('aria-hidden','true');studioCap.textContent='创作与研究';rail.append(studioCap);
  const notesBtn=document.createElement('button');notesBtn.type='button';notesBtn.className='icon-button rail-notes-btn';notesBtn.id='railOpenNotesStudio';notesBtn.dataset.railNotes='true';
  notesBtn.setAttribute('aria-label','写作台');notesBtn.title='笔记写作台 · 所见即所得沉浸写作、多模态双链与 AI 助手 (Ctrl+Shift+N)';
  notesBtn.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg><span class="rail-label">写作台</span>';
  notesBtn.onclick=()=>{hideWorkspaceRailTip();void window.DoNoteNotesStudioUI?.open()};
  rail.append(notesBtn);
  const studioBtn=document.createElement('button');studioBtn.type='button';studioBtn.className='icon-button rail-studio-btn';studioBtn.id='railOpenStudio';studioBtn.dataset.railStudio='true';
  studioBtn.setAttribute('aria-label','研究工坊');studioBtn.title='课题研究工坊 · 多资料 AI 实证问答与对比 (Ctrl+Shift+S)';
  studioBtn.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/><path d="M5 16l.7 1.6L7.3 18.3l-1.6.7L5 20.6l-.7-1.6-1.6-.7 1.6-.7L5 16z"/></svg><span class="rail-label">研究工坊</span>';
  studioBtn.onclick=()=>{hideWorkspaceRailTip();window.DoNoteStudio?.open()};
  rail.append(studioBtn);
  const treeBtn=document.createElement('button');treeBtn.type='button';treeBtn.className='icon-button rail-tree-btn';treeBtn.id='railOpenKnowledgeTree';treeBtn.dataset.railTree='true';
  treeBtn.setAttribute('aria-label','知识脉络');treeBtn.title='知识脉络 · 思维树与文献/视频/网站关系网';
  treeBtn.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="2.2"/><circle cx="19" cy="6" r="2.2"/><circle cx="19" cy="12" r="2.2"/><circle cx="19" cy="18" r="2.2"/><path d="M7.2 12h4.2c1.8 0 2.2-6 5.4-6M7.2 12h9.6M7.2 12h4.2c1.8 0 2.2 6 5.4 6"/></svg><span class="rail-label">知识脉络</span>';
  treeBtn.onclick=()=>{hideWorkspaceRailTip();window.DoNoteKnowledgeTree?.open()};
  rail.append(treeBtn);
  const spacer=document.createElement('div');spacer.className='rail-spacer';rail.append(spacer);
  const dock=document.createElement('div');dock.className='rail-profile-dock';dock.dataset.railProfileDock='true';
  const avatar=document.createElement('button');avatar.type='button';avatar.className='icon-button rail-avatar';avatar.dataset.railView='account';
  const emblemSlot=document.createElement('span');emblemSlot.className='rail-emblem-slot';emblemSlot.setAttribute('aria-hidden','true');
  const initial=document.createElement('span');initial.className='rail-initial';initial.textContent=Array.from(label)[0]||'A';
  const skinEmblem=document.createElement('span');skinEmblem.className='rail-skin-emblem';skinEmblem.hidden=true;
  emblemSlot.append(initial,skinEmblem);
  const metaWrap=document.createElement('span');metaWrap.className='rail-user-meta';
  const userTop=document.createElement('span');userTop.className='rail-user-top';
  const accountName=document.createElement('span');accountName.className='rail-label';accountName.textContent=label;
  const lvPill=document.createElement('span');lvPill.className='rail-lv-pill';lvPill.textContent='LV.1';
  userTop.append(accountName,lvPill);
  const accountRole=document.createElement('small');accountRole.className='rail-sublabel';accountRole.textContent=profile?.role||'切换工作台';
  metaWrap.append(userTop,accountRole);
  const chevron=document.createElement('span');chevron.className='rail-chevron';chevron.setAttribute('aria-hidden','true');
  chevron.innerHTML='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5.5 4.5 3.5 3.5-3.5 3.5"/></svg>';
  const miniProg=document.createElement('span');miniProg.className='rail-mini-progress';miniProg.setAttribute('aria-hidden','true');
  miniProg.innerHTML='<i></i>';
  avatar.append(emblemSlot,metaWrap,chevron,miniProg);
  avatar.title=label+(profile?.role?' · '+profile.role:'')+'（点击切换账户）';
  avatar.setAttribute('aria-label','当前账户：'+label+'，点击切换账户');
  avatar.onclick=()=>{const users=$('usersBtn');if(users)users.click()};
  const growthBtn=document.createElement('button');growthBtn.type='button';growthBtn.className='rail-growth-strip';growthBtn.dataset.railGrowth='true';
  growthBtn.innerHTML='<span class="rail-growth-badge-mini" hidden aria-hidden="true"></span><span class="rail-growth-meter" aria-hidden="true"><i class="rail-growth-fill"></i></span><span class="rail-growth-title">见习研者</span>';
  dock.append(avatar,growthBtn);
  rail.append(dock);
  window.DoNoteScholar?.syncProfileDock?.();
 }
 for(const button of rail.querySelectorAll('[data-rail-view]')){
  if(button.dataset.railView===view)button.setAttribute('aria-current','page');
  else button.removeAttribute('aria-current');
  if(button.dataset.railView===focused)button.focus({preventScroll:true});
 }
 const valid=target=>target!==view&&Object.hasOwn(names,target);
 $('navBack').disabled=!workspaceHistory.slice(0,workspaceHistoryIndex).some(valid);
 $('navForward').disabled=!workspaceHistory.slice(workspaceHistoryIndex+1).some(valid);
 publishDesktopChrome();
}
const SIDEBAR_TOPIC_LIMIT=5;
function sidebarTopicHistoryKey(){return 'donote-recent-topics/'+activeProfile()?.id}
function readSidebarTopicHistory(){
 try{const history=JSON.parse(localStorage.getItem(sidebarTopicHistoryKey())||'[]');return Array.isArray(history)?history.filter(tag=>typeof tag==='string'):[]}
 catch{return []}
}
function writeSidebarTopicHistory(history){
 try{localStorage.setItem(sidebarTopicHistoryKey(),JSON.stringify([...new Set(history)].slice(0,SIDEBAR_TOPIC_LIMIT)))}catch{}
}
function chooseSidebarTopic(tag){
 if(tag===topic){topic='';render();return}
 topic=tag;writeSidebarTopicHistory([tag,...readSidebarTopicHistory()]);render();
}
function renderSidebarTopics(){
 const rawTags=activeProfile()?.topics||[];
 const tags=typeof window.isNoiseTopicTag==='function'?rawTags.filter(tag=>!window.isNoiseTopicTag(tag)):rawTags;
 const recent=readSidebarTopicHistory().filter(tag=>tags.includes(tag));
 const visible=[...new Set([...recent,...tags])].slice(0,SIDEBAR_TOPIC_LIMIT);
 const list=$('sideTags'),picker=$('allSidebarTopics'),focused=document.activeElement?.dataset.topic;
 list.replaceChildren();
 for(const tag of visible){
  const button=document.createElement('button');button.type='button';button.textContent=tag;button.dataset.topic=tag;
  button.classList.toggle('active',tag===topic);button.setAttribute('aria-pressed',String(tag===topic));
  button.onclick=()=>chooseSidebarTopic(tag);list.append(button);
  if(tag===focused)button.focus({preventScroll:true});
 }
 picker.hidden=tags.length<=SIDEBAR_TOPIC_LIMIT;
 picker.replaceChildren(new Option('更多研究方向',''),...tags.map(tag=>new Option(tag,tag)));
 picker.onchange=()=>{const tag=picker.value;if(tag)chooseSidebarTopic(tag)};
}
let workspaceRailTipTimer;
function hideWorkspaceRailTip(){
 clearTimeout(workspaceRailTipTimer);
 const tip=$('workspaceRailTip');
 if(tip.anchor)tip.anchor.removeAttribute('aria-describedby');
 tip.anchor=null;tip.hidden=true;
}
function isRailIconOnly(){
 return window.innerWidth<1120;
}
function bindWorkspaceRailTip(button,id,count){
 button.onpointerenter=()=>{
  if(isRailIconOnly())showWorkspaceRailTip(button,id,count,240);
 };
 button.onpointerleave=button.onblur=hideWorkspaceRailTip;
 button.onfocus=()=>{if(button.matches(':focus-visible')&&isRailIconOnly())showWorkspaceRailTip(button,id,count,0)};
}
function showWorkspaceRailTip(button,id,count,delay){
 hideWorkspaceRailTip();
 workspaceRailTipTimer=setTimeout(()=>{
  if(!button.isConnected)return;
  const tip=$('workspaceRailTip'),bounds=button.getBoundingClientRect();
  const name=document.createElement('strong');
  name.textContent=id==='all'?names[id]:id==='plan'?names[id]+' · '+count+' 项未完成':names[id]+' · 近14天新增 '+count;
  const description=navDescription(id);
  tip.replaceChildren(name);
  if(description){const line=document.createElement('span');line.textContent=description;tip.append(line)}
  tip.hidden=false;tip.style.left=Math.max(6,Math.min(bounds.right+9,innerWidth-tip.offsetWidth-6))+'px';
  tip.style.top=Math.max(6,Math.min(bounds.top+(bounds.height-tip.offsetHeight)/2,innerHeight-tip.offsetHeight-6))+'px';
  button.setAttribute('aria-describedby',tip.id);tip.anchor=button;
 },delay);
}
window.addEventListener('resize',hideWorkspaceRailTip);
const workspaceRail=$('workspaceRail');
workspaceRail.addEventListener('scroll',hideWorkspaceRailTip);
workspaceRail.addEventListener('keydown',event=>{
 if(event.altKey||event.ctrlKey||event.metaKey||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
 const buttons=[...workspaceRail.querySelectorAll('button:not([hidden])')].filter(b=>b.offsetParent!==null);
 const current=buttons.indexOf(event.target);
 if(current<0)return;
 event.preventDefault();
 const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:
  (current+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
 buttons[next].focus();
});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape')hideWorkspaceRailTip();
 if(event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.target?.closest?.('input,textarea,[contenteditable="true"]')){
  if(event.key==='ArrowLeft'){event.preventDefault();moveWorkspaceView(-1);}
  else if(event.key==='ArrowRight'){event.preventDefault();moveWorkspaceView(1);}
 }
});

let workspaceViewMotion;
function animateWorkspaceView(){
 workspaceViewMotion?.cancel();
 const heading=$('pageTitle');
 if(!heading||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 workspaceViewMotion=heading.animate([
  {opacity:.56,translate:'0 3px'},
  {opacity:1,translate:'0 0'}
 ],{duration:150,easing:'cubic-bezier(.2, 0, 0, 1)'});
}


function publishDesktopChromeFor(sectionText){
 const web=window.chrome?.webview;
 if(!web)return;
 const cs=getComputedStyle(document.documentElement);
 const mode=document.documentElement.dataset.theme==='dark'?'dark':'light';
 const ext=window.DoNoteThemePacks?.getActiveChromeColors?.(mode)||null;
 const isHex=v=>/^#[0-9a-f]{6}$/i.test(v||'');
 const rawBg=ext?.background||cs.getPropertyValue('--dn-chrome-bg').trim()||cs.getPropertyValue('--paper').trim();
 const bg=isHex(rawBg)?rawBg.toLowerCase():'';
 const fg=isHex(ext?.text)?ext.text.toLowerCase():'';
 const acc=isHex(ext?.accent)?ext.accent.toLowerCase():'';
 const div=isHex(ext?.divider)?ext.divider.toLowerCase():'';
 const rawText=typeof sectionText==='string'&&sectionText?sectionText:($('crumb')?.textContent||'');
 const text=window.DoNoteI18n?.translateText?window.DoNoteI18n.translateText(rawText):rawText;
 const tail=(fg||acc||div)?(':'+(fg||'')+':'+(acc||'')+':'+(div||'')):'';
 web.postMessage('chrome:'+mode+':'+encodeURIComponent(text)+(bg||tail?':'+bg+tail:''));
}
function publishDesktopChrome(){ publishDesktopChromeFor(''); }
new MutationObserver(publishDesktopChrome).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-palette','data-ui-style','data-lang']});
window.DoNoteDesktopChrome={ setSection: text=>publishDesktopChromeFor(text), sync: ()=>publishDesktopChromeFor('') };

// Keyboard entry points: Ctrl/Cmd+F jumps to search, Ctrl/Cmd+N starts a record,
// and "/" focuses search when the user is not typing somewhere else.
document.addEventListener('keydown',event=>{
 if(event.defaultPrevented||event.altKey)return;
 const target=event.target,typing=target&&(target.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(target.tagName));
 if(document.querySelector('dialog[open]')||$('desktopSettings')?.matches(':popover-open'))return;
 const primary=event.ctrlKey||event.metaKey,key=String(event.key).toLowerCase();
 if(primary&&key==='f'){event.preventDefault();const search=$('search');if(search){search.focus();search.select()}}
 else if(primary&&key==='n'){event.preventDefault();openNewWorkspaceRecord()}
 else if(!primary&&key==='/'){if(typing)return;event.preventDefault();$('search')?.focus()}
});
