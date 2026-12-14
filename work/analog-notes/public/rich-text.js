/**
 * [INPUT]: 读取正文 DOM、选区、格式工具与键盘输入事件。
 * [OUTPUT]: 提供安全富文本清洗、单行苹果风排版工具栏、Markdown 行首即时触发、`/` 斜杠插入菜单与可勾选待办清单。
 * [POS]: 负责正文的富文本编辑、快捷输入与安全序列化。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';
const RICH_PALETTE=['#202932','#c43c39','#c36a23','#28745b','#2768b3','#7952b3'];
const richEditor=$('richBody');
const defaultRichFontSize=()=>String(Math.round(parseFloat(getComputedStyle(richEditor).fontSize)));
let savedBodyRange=null;
function cssColor(value){const node=document.createElement('span');node.style.color=value;return node.style.color.toLowerCase()}
const richColors=new Map(RICH_PALETTE.map(color=>[cssColor(color),color]));
function safeRichHtml(source){
 // Rebuild supported document markup; only validated styles and image references survive.
 const parsed=document.createElement('template'),output=document.createElement('div');parsed.innerHTML=String(source);
 const allowed=new Set(['SPAN','DIV','P','BR','B','STRONG','I','EM','U','S','DEL','SUB','SUP','SMALL','FONT','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','PRE','CODE','TABLE','THEAD','TBODY','TR','TH','TD','HR','A']);
 const discard=new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','IMG','VIDEO','AUDIO','LINK','META','TEMPLATE','INPUT','BUTTON','TEXTAREA','SELECT','NOSCRIPT','TITLE','XMP','FORM','BASE','FRAME','FRAMESET','APPLET','PORTAL']);
 function append(node,parent){
  if(node.nodeType===Node.TEXT_NODE){parent.append(document.createTextNode(node.data.replace(/\u200b/g,'')));return}
  if(node.nodeType!==Node.ELEMENT_NODE||discard.has(node.tagName))return;
  const imageId=node.getAttribute('data-image-id');
  if(node.tagName==='SPAN'&&imageId&&/^[a-zA-Z0-9-]{1,80}$/.test(imageId)){
   const slot=document.createElement('span');slot.className='inline-media';slot.dataset.imageId=imageId;
   slot.dataset.width=String(Math.min(100,Math.max(10,Number(node.getAttribute('data-width'))||70)));
   slot.dataset.align=['left','right','center'].includes(node.getAttribute('data-align'))?node.getAttribute('data-align'):'center';
   parent.append(slot);return;
  }
  const noteRef=node.getAttribute('data-note-ref');
  if(node.tagName==='SPAN'&&noteRef&&noteRef.length<=260&&node.classList.contains('pending-note-link')){
   const pending=document.createElement('span');pending.className='pending-note-link';pending.dataset.noteRef=noteRef;
   const anchor=(node.getAttribute('data-note-anchor')||'').slice(0,160);if(anchor)pending.dataset.noteAnchor=anchor;
   pending.title='关联文档尚未导入，拖入所在文件夹后将自动关联';
   for(const child of node.childNodes)append(child,pending);
   parent.append(pending);return;
  }
  if(!allowed.has(node.tagName)){for(const child of node.childNodes)append(child,parent);return}
  const target=document.createElement(node.tagName==='FONT'?'span':node.tagName.toLowerCase());
  if(node.tagName==='UL'&&node.classList.contains('rich-checklist'))target.className='rich-checklist';
  if(node.tagName==='LI'&&['0','1'].includes(node.getAttribute('data-checked')||''))target.dataset.checked=node.getAttribute('data-checked');
  if(node.tagName==='A'){
   const noteId=node.getAttribute('data-note-id')||'';
   if(noteId&&/^[a-zA-Z0-9-]{1,80}$/.test(noteId)){
    target.className='internal-note-link';target.setAttribute('href','#note-'+noteId);target.dataset.noteId=noteId;
    const anchor=(node.getAttribute('data-note-anchor')||'').slice(0,160);if(anchor)target.dataset.noteAnchor=anchor;
    const ref=(node.getAttribute('data-note-ref')||'').slice(0,260);if(ref)target.dataset.noteRef=ref;
   }else{
    let url;try{url=new URL(node.getAttribute('href')||'')}catch{}
    if(!url||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href.length>4000){
     for(const child of node.childNodes)append(child,parent);return;
    }
    target.href=url.href;target.target='_blank';target.rel='noopener noreferrer';
   }
  }
  if(node.tagName==='OL'&&/^\d{1,6}$/.test(node.getAttribute('start')||''))target.setAttribute('start',node.getAttribute('start'));
  const style=node.style;
  const rawSize=style.fontSize;
  if(/^\d+(?:\.\d+)?px$/.test(rawSize)){const px=Number.parseFloat(rawSize);if(px>=10&&px<=72)target.style.fontSize=px+'px'}
  if(style.fontWeight==='bold'||style.fontWeight==='700')target.style.fontWeight='700';
  if(style.fontWeight==='normal'||style.fontWeight==='400')target.style.fontWeight='400';
  if(['italic','normal'].includes(style.fontStyle))target.style.fontStyle=style.fontStyle;
  const color=richColors.get(cssColor(style.color||node.getAttribute('color')||''));if(color)target.style.color=color;
  for(const child of node.childNodes)append(child,target);
  parent.append(target);
 }
 for(const node of parsed.content.childNodes)append(node,output);
 return output.innerHTML;
}
function richPlainText(html){
 // Use the browser's rendered paragraph rules, including explicit blank lines.
 const root=document.createElement('div');root.className='rich-content';root.setAttribute('aria-hidden','true');
 root.style.cssText='position:fixed;left:-100000px;top:0;pointer-events:none;width:1000px;white-space:pre-wrap';
 root.innerHTML=safeRichHtml(html);document.body.append(root);const text=root.innerText;root.remove();
 return text.replace(/\u00a0/g,' ').replace(/\u200b/g,'');
}
function noteBodyHtml(note){return typeof note.bodyHtml==='string'?safeRichHtml(note.bodyHtml):esc(note.body||'').replace(/\n/g,'<br>')}
function normalizeRichNote(note){
 if(typeof note.bodyHtml!=='string')return note;
 const bodyHtml=safeRichHtml(note.bodyHtml);return {...note,bodyHtml,body:richPlainText(bodyHtml)};
}
function getRichHtml(){return safeRichHtml(richEditor.innerHTML)}
function syncRichBody(){
 $('body').value=richPlainText(getRichHtml());
 queueDraft();
}
function loadRichBody(note){
 richEditor.innerHTML=note?noteBodyHtml(note):esc($('body').value).replace(/\n/g,'<br>');
 savedBodyRange=null;$('fontSize').value=defaultRichFontSize();$('richBold').setAttribute('aria-pressed','false');$('richItalic').setAttribute('aria-pressed','false');
 document.querySelectorAll('[data-color]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.color===RICH_PALETTE[0])));
 syncRichBody();
 if(typeof hydrateDocumentImages==='function')hydrateDocumentImages(richEditor,note,true);
}
function bodyRange(){const selection=window.getSelection();if(!selection||!selection.rangeCount)return null;const range=selection.getRangeAt(0);return richEditor.contains(range.startContainer)&&richEditor.contains(range.endContainer)?range:null}
function rememberBodyRange(){const range=bodyRange();if(range)savedBodyRange=range.cloneRange()}
function restoreBodyRange(){
 richEditor.focus();const selection=window.getSelection();let range=savedBodyRange;
 if(!range||!richEditor.contains(range.startContainer)||!richEditor.contains(range.endContainer)){range=document.createRange();range.selectNodeContents(richEditor);range.collapse(false)}
 selection.removeAllRanges();selection.addRange(range);return range;
}
function updateRichToolbar(){
 const range=bodyRange();if(!range)return;
 $('richBold').setAttribute('aria-pressed',String(document.queryCommandState('bold')));$('richItalic').setAttribute('aria-pressed',String(document.queryCommandState('italic')));
 const parent=range.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer:range.startContainer.parentElement;
 const style=getComputedStyle(parent);
 if(document.activeElement!==$('fontSize'))$('fontSize').value=String(Math.round(parseFloat(style.fontSize)||Number(defaultRichFontSize())));
 const color=richColors.get(cssColor(style.color));document.querySelectorAll('[data-color]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.color===color)));
}
document.addEventListener('selectionchange',()=>{if(!$('editor').open)return;rememberBodyRange();updateRichToolbar()});
richEditor.addEventListener('input',()=>{syncRichBody();rememberBodyRange();updateRichToolbar()});
richEditor.addEventListener('blur',rememberBodyRange);
function applyRichCommand(command,value=null){
 restoreBodyRange();document.execCommand('styleWithCSS',false,true);document.execCommand(command,false,value);syncRichBody();rememberBodyRange();updateRichToolbar();
}
function setRichFontSize(){
 const size=Number($('fontSize').value);
 if(!Number.isInteger(size)||size<10||size>72){toast('字号请输入 10–72 之间的整数。');return}
 const range=restoreBodyRange();
 if(range.collapsed){
  const token='rich-caret-'+crypto.randomUUID();
  document.execCommand('insertHTML',false,'<span id="'+token+'" style="font-size:'+size+'px">&#8203;</span>');
  const node=$(token);if(node){node.removeAttribute('id');const caret=document.createRange();caret.selectNodeContents(node);caret.collapse(false);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(caret)}
 }else{
  // fontSize creates a native editable selection; convert its temporary marker to px.
  document.execCommand('styleWithCSS',false,false);document.execCommand('fontSize',false,'7');
  richEditor.querySelectorAll('font[size="7"]').forEach(font=>{font.removeAttribute('size');font.style.fontSize=size+'px'});
 }
 document.execCommand('styleWithCSS',false,true);syncRichBody();rememberBodyRange();updateRichToolbar();
}
for(const button of document.querySelectorAll('.rich-toolbar button'))button.addEventListener('mousedown',e=>{rememberBodyRange();e.preventDefault()});
$('fontSize').addEventListener('pointerdown',rememberBodyRange);
$('fontSize').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();setRichFontSize()}});
$('applyFontSize').onclick=setRichFontSize;
$('richBold').onclick=()=>applyRichCommand('bold');$('richItalic').onclick=()=>applyRichCommand('italic');
document.querySelectorAll('[data-color]').forEach(button=>button.onclick=()=>applyRichCommand('foreColor',button.dataset.color));
$('clearRich').onclick=()=>{applyRichCommand('removeFormat');$('fontSize').value=defaultRichFontSize()};
richEditor.addEventListener('paste',e=>{
 if(e.clipboardData?.files.length)return;
 e.preventDefault();const html=e.clipboardData?.getData('text/html'),text=e.clipboardData?.getData('text/plain')||'';
 if((html?.length||0)>600000||text.length>150000){toast('粘贴内容过长，请分段粘贴。');return}
 const clean=html?safeRichHtml(html):esc(text).replace(/\n/g,'<br>');
 document.execCommand('insertHTML',false,clean);syncRichBody();rememberBodyRange();
});
richEditor.addEventListener('drop',e=>{if(!e.dataTransfer?.files.length){e.preventDefault();toast('可使用图片排版栏调整位置和文字环绕。')}});

// ── 富文本增强：单行苹果风图标工具栏 + Markdown 即时触发 + `/` 斜杠插入菜单 + 待办清单 ──
richEditor.dataset.placeholder='输入正文，支持 # 标题、- 列表、[] 待办、/ 插入或 Ctrl+V 粘贴截图…';

function insertRichBlock(kind){
 restoreBodyRange();
 if(kind==='h1'||kind==='h2'||kind==='h3'){
  document.execCommand('formatBlock',false,kind);
 }else if(kind==='p'){
  document.execCommand('formatBlock',false,'div');
 }else if(kind==='ul'){
  document.execCommand('insertUnorderedList',false,null);
 }else if(kind==='ol'){
  document.execCommand('insertOrderedList',false,null);
 }else if(kind==='todo'){
  document.execCommand('insertHTML',false,'<ul class="rich-checklist"><li data-checked="0">&#8203;</li></ul>');
 }else if(kind==='quote'){
  document.execCommand('formatBlock',false,'blockquote');
 }else if(kind==='code'){
  document.execCommand('insertHTML',false,'<pre><code>&#8203;</code></pre><div><br></div>');
 }else if(kind==='hr'){
  document.execCommand('insertHTML',false,'<hr><div><br></div>');
 }else if(kind==='image'){
  $('insertInlineImage')?.click();
  return;
 }
 syncRichBody();rememberBodyRange();updateRichToolbar();
 richEditor.dispatchEvent(new Event('input',{bubbles:true}));
}

// 1. 扩充工具栏高频图标（保持原按钮与 ID 完整）
(()=>{
 const bar=document.querySelector('.editor-toolbar');
 const imgBtn=$('insertInlineImage');
 if(!bar||!imgBtn||bar.dataset.richEnhanced)return;
 bar.dataset.richEnhanced='1';
 imgBtn.title='插入图片（支持直接 Ctrl+V 粘贴截图或拖入本地图片）';
 const extras=[
  {id:'richH2',label:'H2',title:'二级标题 (行首输入 ## + 空格)',run:()=>insertRichBlock('h2')},
  {id:'richUnderline',label:'<u>U</u>',title:'下划线 (Ctrl+U)',run:()=>applyRichCommand('underline')},
  {id:'richStrike',label:'<s>S</s>',title:'删除线',run:()=>applyRichCommand('strikeThrough')},
  {sep:true},
  {id:'richUl',label:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="3" cy="4.5" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="3" cy="11.5" r="1" fill="currentColor" stroke="none"/><path d="M6 4.5h7.5M6 8h7.5M6 11.5h7.5"/></svg>',title:'无序列表 (行首输入 - + 空格)',run:()=>insertRichBlock('ul')},
  {id:'richOl',label:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6.5 4.5h7M6.5 8h7M6.5 11.5h7M2.6 4.5h1.2M3.2 3.2v2.6M2.5 8.6h1.6M2.5 11.8h1.6"/></svg>',title:'有序列表 (行首输入 1. + 空格)',run:()=>insertRichBlock('ol')},
  {id:'richTodo',label:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="m5.6 8.2 1.7 1.7 3.4-3.6"/></svg>',title:'待办清单 (行首输入 [] + 空格)',run:()=>insertRichBlock('todo')},
  {id:'richQuote',label:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 3.5v9M6.5 5.5h6.5M6.5 8.5h6.5M6.5 11.5h4.5"/></svg>',title:'引用块 (行首输入 > + 空格)',run:()=>insertRichBlock('quote')},
  {id:'richCode',label:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m5.5 5-3 3 3 3M10.5 5l3 3-3 3M8.8 3.5l-1.6 9"/></svg>',title:'代码块 (输入 ``` + 回车)',run:()=>insertRichBlock('code')},
  {id:'richHr',label:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 8h11"/></svg>',title:'分割线 (输入 --- + 回车)',run:()=>insertRichBlock('hr')}
 ];
 for(const item of extras){
  if(item.sep){
   const sep=document.createElement('span');sep.className='rich-tool-sep';sep.setAttribute('aria-hidden','true');
   bar.insertBefore(sep,imgBtn);continue;
  }
  const btn=document.createElement('button');
  btn.type='button';btn.id=item.id;btn.className='rich-tool';btn.title=item.title;btn.setAttribute('aria-label',item.title);
  btn.innerHTML=item.label;
  btn.addEventListener('mousedown',e=>{rememberBodyRange();e.preventDefault()});
  btn.onclick=item.run;
  bar.insertBefore(btn,imgBtn);
 }
})();

// 2. 待办清单勾选交互（编辑态直接点击切换）
richEditor.addEventListener('click',e=>{
 const li=e.target.closest('li[data-checked]');
 if(!li)return;
 const rect=li.getBoundingClientRect();
 if(e.clientX<=rect.left+26){
  e.preventDefault();
  li.dataset.checked=li.dataset.checked==='1'?'0':'1';
  syncRichBody();
  richEditor.dispatchEvent(new Event('input',{bubbles:true}));
 }
});

// 3. Markdown 行首即时触发 + `/` 斜杠快捷菜单
const SLASH_ITEMS=[
 {id:'h1',title:'一级标题',hint:'#',keys:'h1 biaoti 标题'},
 {id:'h2',title:'二级标题',hint:'##',keys:'h2 biaoti 标题'},
 {id:'ul',title:'无序列表',hint:'-',keys:'ul list 列表'},
 {id:'ol',title:'有序列表',hint:'1.',keys:'ol list 列表'},
 {id:'todo',title:'待办清单',hint:'[]',keys:'todo task 待办 清单'},
 {id:'quote',title:'引用块',hint:'>',keys:'quote yinyong 引用'},
 {id:'code',title:'代码块',hint:'```',keys:'code daima 代码'},
 {id:'hr',title:'分割线',hint:'---',keys:'hr line 分割线'},
 {id:'image',title:'插入图片',hint:'Ctrl+V',keys:'img image tupian 图片'}
];
let slashMenu=null,slashActive=0,slashFiltered=SLASH_ITEMS,slashRange=null;
function ensureSlashMenu(){
 if(slashMenu)return slashMenu;
 slashMenu=document.createElement('div');
 slashMenu.id='richSlashMenu';
 slashMenu.className='rich-slash-menu';
 slashMenu.setAttribute('role','listbox');
 slashMenu.hidden=true;
 $('editor').append(slashMenu);
 return slashMenu;
}
function hideSlashMenu(){if(slashMenu)slashMenu.hidden=true;slashRange=null}
function renderSlashMenu(filter=''){
 const menu=ensureSlashMenu();
 const q=filter.trim().toLowerCase();
 slashFiltered=q?SLASH_ITEMS.filter(it=>it.title.includes(q)||it.keys.includes(q)||it.hint.toLowerCase().includes(q)):SLASH_ITEMS;
 if(!slashFiltered.length){hideSlashMenu();return}
 slashActive=Math.max(0,Math.min(slashActive,slashFiltered.length-1));
 menu.replaceChildren(...slashFiltered.map((it,idx)=>{
  const btn=document.createElement('button');
  btn.type='button';btn.className='rich-slash-item'+(idx===slashActive?' is-active':'');
  btn.setAttribute('role','option');btn.setAttribute('aria-selected',String(idx===slashActive));
  btn.innerHTML='<span>'+esc(it.title)+'</span><kbd>'+esc(it.hint)+'</kbd>';
  btn.onpointerenter=()=>{slashActive=idx;renderSlashMenu(filter)};
  btn.onmousedown=e=>{e.preventDefault();applySlashSelection(it)};
  return btn;
 }));
 menu.hidden=false;
 const rect=bodyRange()?.getBoundingClientRect();
 const hostRect=$('editor').getBoundingClientRect();
 if(rect&&rect.height>0){
  const left=Math.max(12,Math.min(rect.left-hostRect.left,hostRect.width-210));
  const top=Math.min(rect.bottom-hostRect.top+6,hostRect.height-260);
  menu.style.left=left+'px';menu.style.top=Math.max(48,top)+'px';
 }
}
function applySlashSelection(item){
 if(slashRange){
  const sel=window.getSelection();sel.removeAllRanges();sel.addRange(slashRange);
  document.execCommand('delete',false,null);
 }
 hideSlashMenu();
 insertRichBlock(item.id);
}

richEditor.addEventListener('keydown',e=>{
 if(slashMenu&&!slashMenu.hidden){
  if(e.key==='ArrowDown'){e.preventDefault();slashActive=(slashActive+1)%slashFiltered.length;renderSlashMenu(slashRange?.toString().slice(1)||'');return}
  if(e.key==='ArrowUp'){e.preventDefault();slashActive=(slashActive-1+slashFiltered.length)%slashFiltered.length;renderSlashMenu(slashRange?.toString().slice(1)||'');return}
  if(e.key==='Enter'){e.preventDefault();applySlashSelection(slashFiltered[slashActive]);return}
  if(e.key==='Escape'){e.preventDefault();hideSlashMenu();return}
 }
 if(e.isComposing)return;
 const range=bodyRange();
 if(!range||!range.collapsed||range.startContainer.nodeType!==Node.TEXT_NODE)return;
 const node=range.startContainer,before=node.data.slice(0,range.startOffset);
 if(e.key===' '){
  const mdMap={'#':'h1','##':'h2','###':'h3','-':'ul','*':'ul','1.':'ol','[]':'todo','[ ]':'todo','>':'quote'};
  const hit=mdMap[before.trim()];
  if(hit&&before.trimStart()===before){
   e.preventDefault();
   const del=document.createRange();del.setStart(node,0);del.setEnd(node,range.startOffset);
   const sel=window.getSelection();sel.removeAllRanges();sel.addRange(del);
   document.execCommand('delete',false,null);
   insertRichBlock(hit);
  }
 }else if(e.key==='Enter'){
  const trimmed=before.trim();
  if(trimmed==='---'||trimmed==='```'){
   e.preventDefault();
   const del=document.createRange();del.setStart(node,0);del.setEnd(node,range.startOffset);
   const sel=window.getSelection();sel.removeAllRanges();sel.addRange(del);
   document.execCommand('delete',false,null);
   insertRichBlock(trimmed==='---'?'hr':'code');
  }
 }
});

richEditor.addEventListener('input',()=>{
 const range=bodyRange();
 if(!range||!range.collapsed||range.startContainer.nodeType!==Node.TEXT_NODE){hideSlashMenu();return}
 const node=range.startContainer,before=node.data.slice(0,range.startOffset);
 const match=before.match(/(?:^|\s)(\/[^\s/]{0,12})$/);
 if(match){
  const token=match[1],start=range.startOffset-token.length;
  slashRange=document.createRange();slashRange.setStart(node,start);slashRange.setEnd(node,range.startOffset);
  slashActive=0;renderSlashMenu(token.slice(1));
 }else{
  hideSlashMenu();
 }
});
$('editor').addEventListener('close',hideSlashMenu);
document.addEventListener('pointerdown',e=>{if(slashMenu&&!slashMenu.hidden&&!slashMenu.contains(e.target))hideSlashMenu()});
