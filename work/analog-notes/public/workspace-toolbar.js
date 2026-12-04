/**
 * [INPUT]: 读取现有搜索、筛选和栏目操作控件。
 * [OUTPUT]: 在同一工具栏布置统一高度的苹果风幽灵控件、紧凑分组「···」菜单、搜索框全文直达与已应用筛选计数。
 * [POS]: 保留控件的 ID 和事件，复用资料库的原生浮层。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const workspaceToolbar=document.querySelector('.searchrow');
const workspaceToolbarButtons=document.createElement('div');
const workspaceToolbarPopovers=new Map();
let workspaceToolbarView;

const TOOLBAR_MORE_SVG='<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><circle cx="3.2" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.8" cy="8" r="1.25"/></svg>';
const TOOLBAR_MENU_ICONS={
 openPdfSearch:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>',
 importGrokPlan:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 6h5M5.5 9h3.5"/></svg>',
 importExisting:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7.5m-2.8-2.8L8 10l2.8-2.8M3 12.5h10"/></svg>',
 weeklyBtn:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M5.5 2v2.5M10.5 2v2.5M2.5 6.8h11"/></svg>',
 createRecordFolder:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 4.5a1.5 1.5 0 0 1 1.5-1.5h2.6l1.3 1.5h4.7a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H3.7a1.5 1.5 0 0 1-1.5-1.5V4.5Z"/><path d="M8 7.2v3.6M6.2 9h3.6"/></svg>',
 openFolderManager:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 4.5a1.5 1.5 0 0 1 1.5-1.5h2.6l1.3 1.5h4.7a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H3.7a1.5 1.5 0 0 1-1.5-1.5V4.5Z"/></svg>',
 openLiteratureMatrix:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M2.5 6.5h11M6.5 6.5v7"/></svg>',
 openTrash:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6 4.5V3.2h4v1.3M4.5 4.5l.6 8.3a1.2 1.2 0 0 0 1.2 1.1h3.4a1.2 1.2 0 0 0 1.2-1.1l.6-8.3"/></svg>',
 openCitationManager:'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.5h9M3.5 8.5h9M3.5 11.5h5.5"/></svg>'
};

function decorateMenuAction(button){
 if(!button||button.dataset.menuDecorated)return button;
 const icon=TOOLBAR_MENU_ICONS[button.id];
 if(icon){
  const badge=document.createElement('span');
  badge.className='toolbar-menu-ico';
  badge.setAttribute('aria-hidden','true');
  badge.innerHTML=icon;
  button.prepend(badge);
 }
 button.dataset.menuDecorated='1';
 return button;
}

function makeMoreIconButton(button){
 if(!button)return;
 button.classList.add('toolbar-more-icon-btn');
 button.setAttribute('aria-label','更多操作');
 button.title='更多操作';
 button.innerHTML=TOOLBAR_MORE_SVG;
}

function syncMenuDividers(panel){
 if(!panel)return;
 for(const div of panel.querySelectorAll('.toolbar-menu-divider')){
  let prev=div.previousElementSibling,next=div.nextElementSibling,hasPrev=false,hasNext=false;
  while(prev){if(!prev.classList.contains('toolbar-menu-divider')&&!prev.hidden){hasPrev=true;break}prev=prev.previousElementSibling}
  while(next){if(!next.classList.contains('toolbar-menu-divider')&&!next.hidden){hasNext=true;break}next=next.nextElementSibling}
  div.hidden=!(hasPrev&&hasNext);
 }
}

function positionToolbarPopover(button,panel){
 const anchor=button.getBoundingClientRect(),gap=6,margin=8;
 const below=innerHeight-anchor.bottom-gap-margin,above=anchor.top-gap-margin;
 panel.style.maxHeight='';
 const opensBelow=below>=panel.getBoundingClientRect().height||below>=above;
 panel.style.maxHeight=Math.max(32,Math.min(430,opensBelow?below:above))+'px';
 const {width,height}=panel.getBoundingClientRect();
 const preferredLeft=anchor.right-width>=margin?anchor.right-width:anchor.left;
 panel.style.left=Math.max(margin,Math.min(preferredLeft,innerWidth-width-margin))+'px';
 panel.style.top=Math.max(margin,opensBelow?anchor.bottom+gap:anchor.top-height-gap)+'px';
}

function bindToolbarPopover(button,panel){
 workspaceToolbarPopovers.set(button,panel);
 panel.addEventListener('toggle',event=>{
  if(event.newState==='open'&&panel.matches(':popover-open'))positionToolbarPopover(button,panel);
 });
}

function addToolbarPopover(id,label){
 const button=document.createElement('button'),panel=document.createElement('div');
 button.type='button';button.id=id+'Toggle';button.className='secondary';
 button.textContent=label+' ▾';button.setAttribute('popovertarget',id);
 panel.id=id;panel.className='library-toolbar-popup';panel.setAttribute('popover','');
 panel.setAttribute('aria-label',label);
 workspaceToolbarButtons.append(button,panel);
 bindToolbarPopover(button,panel);
 return panel;
}

function makeToolbarFilter(label,control){
 const field=document.createElement('label');
 field.className='workspace-toolbar-field';field.textContent=label;
 if(control)field.append(control);
 return field;
}

function styleToolbarMenuItem(button){
 button.classList.remove('primary','secondary');
 button.classList.add('library-toolbar-action');
 return decorateMenuAction(button);
}

workspaceToolbar.classList.add('workspace-toolbar');
workspaceToolbar.setAttribute('role','group');
workspaceToolbar.setAttribute('aria-label','记录工具');
workspaceToolbarButtons.className='workspace-toolbar-buttons';
workspaceToolbar.append(workspaceToolbarButtons,$('libraryControls'));
workspaceToolbar.after($('libraryBatchActions'));
$('records').before($('resultCount'));
for(const id of ['recordTools','recordFolderBar'])$(id).classList.add('workspace-toolbar-source');

const searchBoxWrap=workspaceToolbar.querySelector('.searchbox');
if(searchBoxWrap&&!$('searchFulltextShortcut')){
 const fullBtn=document.createElement('button');
 fullBtn.type='button';
 fullBtn.id='searchFulltextShortcut';
 fullBtn.className='searchbox-fulltext-btn';
 fullBtn.title='在 PDF / PPT / 视频正文中全文检索（按 Enter 直达）';
 fullBtn.setAttribute('aria-label','全库全文检索');
 fullBtn.innerHTML='<span>全文</span>';
 fullBtn.onclick=event=>{
  event.preventDefault();
  event.stopPropagation();
  const q=$('search')?.value.trim()||'';
  if(typeof window.openWorkspaceFulltextSearch==='function')window.openWorkspaceFulltextSearch(q);
  else $('openPdfSearch')?.click();
 };
 searchBoxWrap.append(fullBtn);
 $('search')?.addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.isComposing)return;
  const q=$('search').value.trim();
  if(!q)return;
  event.preventDefault();
  if(typeof window.openWorkspaceFulltextSearch==='function')window.openWorkspaceFulltextSearch(q);
  else $('openPdfSearch')?.click();
 });
}

const workspaceFiltersPanel=addToolbarPopover('workspaceFilters','筛选');
const workspaceSortField=makeToolbarFilter('排序',$('sort'));
const librarySortField=makeToolbarFilter('排序');
const workspaceFolderField=makeToolbarFilter('文件夹',$('recordFolderFilter'));
const workspaceWeekField=makeToolbarFilter('周次',$('meetingWeek'));
const workspaceIssueField=makeToolbarFilter('问题归属',$('issueTrackFilter'));
const workspaceWeeklyOnly=$('weeklyFilterLabel');
workspaceWeeklyOnly.classList.add('workspace-toolbar-checkbox');
workspaceFiltersPanel.append(workspaceFolderField,workspaceWeekField,workspaceWeeklyOnly,workspaceIssueField,workspaceSortField);
$('libraryFilters').insertBefore(librarySortField,$('workspaceTopics'));
for(const id of ['workWeeklyBtn','studyWeeklyBtn','currentRecordFolderActions']){
 workspaceToolbarButtons.append($(id));
}

const workspaceMorePanel=addToolbarPopover('workspaceMore','更多');
makeMoreIconButton($('workspaceMoreToggle'));
makeMoreIconButton($('libraryMoreToggle'));
const workspaceSearchAction=styleToolbarMenuItem($('openPdfSearch'));
const makeMenuDivider=()=>{const d=document.createElement('div');d.className='toolbar-menu-divider';d.setAttribute('role','separator');return d};
workspaceMorePanel.append(
 workspaceSearchAction,
 makeMenuDivider(),
 ...['importGrokPlan','importExisting','weeklyBtn'].map(id=>styleToolbarMenuItem($(id))),
 makeMenuDivider(),
 ...['createRecordFolder','openFolderManager'].map(id=>styleToolbarMenuItem($(id)))
);
workspaceMorePanel.addEventListener('click',event=>{
 if(event.target.closest('button')&&workspaceMorePanel.matches(':popover-open'))workspaceMorePanel.hidePopover();
});
$('libraryMore').prepend(styleToolbarMenuItem(researchEntry));
for(const btn of $('libraryMore').querySelectorAll('button'))decorateMenuAction(btn);
for(const id of ['libraryAdd','libraryFilters','libraryMore'])bindToolbarPopover($(id+'Toggle'),$(id));

function repositionToolbarPopovers(){
 for(const [button,panel] of workspaceToolbarPopovers){
  if(!panel.matches(':popover-open'))continue;
  const anchor=button.getBoundingClientRect();
  if(anchor.bottom<=0||anchor.top>=innerHeight)panel.hidePopover();
  else positionToolbarPopover(button,panel);
 }
}
window.addEventListener('resize',repositionToolbarPopovers);
document.addEventListener('scroll',repositionToolbarPopovers,{passive:true});

function renderToolbarFilterStatus(toggle,controls){
 const count=controls.filter(Boolean).length;
 const label=count?'筛选 · '+count:'筛选';
 toggle.textContent=label+' ▾';
 toggle.setAttribute('aria-label',count?'筛选，已应用 '+count+' 项':'筛选');
 toggle.dataset.activeFilters=String(count);
}

function renderWorkspaceToolbar(){
 const achievement=view==='pinned'&&tab==='achievements';
 workspaceToolbar.hidden=achievement;
 $('resultCount').hidden=achievement;
 const location=view+'/'+tab;
 if(workspaceToolbarView!==location){
  for(const panel of workspaceToolbarPopovers.values())if(panel.matches(':popover-open'))panel.hidePopover();
  workspaceToolbarView=location;
 }
 const archive=$('planArchiveToggle');
 if(archive&&archive.parentElement!==workspaceToolbarButtons)workspaceToolbarButtons.insertBefore(archive,$('workspaceMoreToggle'));
 const library=view==='resource',hasFolders=!$('recordFolderBar').hidden;
 workspaceToolbarButtons.hidden=library;
 workspaceFolderField.hidden=!hasFolders;
 workspaceWeekField.hidden=$('meetingWeek').hidden;
 workspaceIssueField.hidden=$('issueTrackFilter').hidden;
 for(const id of ['importExisting','createRecordFolder','openFolderManager'])$(id).hidden=!hasFolders;
 const sortField=library?librarySortField:workspaceSortField;
 if($('sort').parentElement!==sortField)sortField.append($('sort'));
 const morePanel=library?$('libraryMore'):workspaceMorePanel;
 if(workspaceSearchAction.parentElement!==morePanel)morePanel.prepend(workspaceSearchAction);
 syncMenuDividers(workspaceMorePanel);
 syncMenuDividers($('libraryMore'));
 if(library){
  renderToolbarFilterStatus($('libraryFiltersToggle'),[
   $('libraryKind').value,$('libraryStatus').value,$('readingListFilter')?.value,topic,$('sort').value!=='recent-open'
  ]);
 }else{
  renderToolbarFilterStatus($('workspaceFiltersToggle'),[
   hasFolders&&$('recordFolderFilter').value,!workspaceWeekField.hidden&&$('meetingWeek').value,
   !workspaceWeeklyOnly.hidden&&$('weeklyOnly').checked,!workspaceIssueField.hidden&&$('issueTrackFilter').value,
   $('sort').value!=='date'
  ]);
 }
}

renderWorkspaceToolbar();
