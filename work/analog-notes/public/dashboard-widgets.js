/**
 * [INPUT]: 读取工作台记录、计划日期、待办提醒与用户自定义的总览组件布局。
 * [OUTPUT]: 渲染可收起的行动导向栏目指标条、近7天/8周活跃足迹图、`<1480px` 自适应右侧抽屉（可固定）与倒计时编排弹窗。
 * [POS]: 总览仪表盘与右栏响应式抽屉控制器，默认移除重复新建卡片并将主视野让渡给继续阅读与记录列表。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const DASHBOARD_WIDGETS={
 paper:['文献阅读','book'],issue:['问题与课题','navDesign'],journal:['工作日志','navWork'],study:['学习日志','navStudy'],
 week:['本周新增记录','calendar'],activity:['记录的足迹','navOverview'],unread:['待读资料','navLibrary'],
 pending:['待推进问题','navDesign'],pinned:['置顶收藏','navPinned'],
 reminders:['临时提醒','calendar'],quick:['快速开始','plus'],
 plansActive:['进行中的计划','calendar'],planDeadline:['最近计划截止','calendar'],plansWeek:['本周计划','calendar'],
 tapeout:['里程碑倒计时','navDesign'],test:['节点 / 考核倒计时','calendar'],deadline:['自定义倒计时','calendar']
};
const DASHBOARD_ZONES={top:'总览上方',side:'右侧栏'};
const DASHBOARD_MAX=26;
const DASHBOARD_INTERACTIVE={reminders:'remindersWidget',quick:'quickStartWidget'};
const DASHBOARD_DEFAULT_SIDE=['reminders'];
let dashboardDraft=null,dashboardDragId=null,dashboardSaving=false;
let dashboardLayoutKey='';

function dashboardDefaults(){
 return ['paper','issue','journal','week','activity'].map(kind=>({id:'default-'+kind,kind,zone:kind==='activity'?'side':'top'}));
}
function dashboardWidgetsFor(profile){
 const widgets=profile.dashboardWidgets??dashboardDefaults();
 if(profile.dashboardWidgetLayoutVersion===1)return widgets;
 const used=new Set(widgets.map(widget=>widget.id));
 const added=DASHBOARD_DEFAULT_SIDE.filter(kind=>!widgets.some(widget=>widget.kind===kind)).map(kind=>{
  let id='default-'+kind;
  while(used.has(id))id+='-1';
  used.add(id);return {id,kind,zone:'side'};
 });
 return [...widgets.filter(w=>w.id!=='default-quick'),...added];
}
function isCountdown(kind){return ['tapeout','test','deadline'].includes(kind)}
function validWidgetDate(value){
 if(typeof value!=='string'||!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(value+'T00:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function validDashboardWidgets(value){
 return Array.isArray(value)&&value.length<=DASHBOARD_MAX&&new Set(value.map(widget=>widget?.id)).size===value.length
  &&Object.keys(DASHBOARD_INTERACTIVE).every(kind=>value.filter(widget=>widget?.kind===kind).length<=1)
  &&value.every(widget=>widget&&typeof widget.id==='string'&&/^[a-z\d-]{1,80}$/i.test(widget.id)&&Object.hasOwn(DASHBOARD_WIDGETS,widget.kind)
   &&Object.hasOwn(DASHBOARD_ZONES,widget.zone)&&(!isCountdown(widget.kind)||(typeof widget.title==='string'
    &&widget.title.trim().length>0&&widget.title.length<=60&&validWidgetDate(widget.date))));
}
function widgetTitle(widget){
 if(widget.kind==='paper')return names.resource||'文献与媒体库';
 return isCountdown(widget.kind)?widget.title:(activeCategory(widget.kind)?.name||DASHBOARD_WIDGETS[widget.kind][0]);
}
function widgetNavigable(kind){
 if(isCountdown(kind)||kind==='activity')return false;
 if(['paper','unread','pinned','week'].includes(kind))return true;
 if(['plansActive','plansWeek','planDeadline'].includes(kind))return !!activeCategory('plan');
 if(kind==='pending')return !!activeCategory('issue');
 return Object.hasOwn(names,kind);
}
function navigateDashboardWidget(kind){
 if(!ready||!widgetNavigable(kind))return;
 if(kind==='paper'){switchView('resource');return}
 if(kind==='unread'){
  switchView('resource');
  const sel=$('libraryStatus');
  if(sel){sel.value='待读';render()}
  return;
 }
 if(kind==='pending'){switchView('issue');return}
 if(kind==='pinned'){switchView('pinned');return}
 if(['plansActive','plansWeek','planDeadline'].includes(kind)){switchView('plan');return}
 if(kind==='week'){
  const allTab=document.querySelector('#tabs [data-tab="all"]');
  if(allTab&&!allTab.classList.contains('active'))allTab.click();
  $('listTitle')?.scrollIntoView({behavior:'smooth',block:'start'});
  return;
 }
 if(Object.hasOwn(names,kind))switchView(kind);
}
function countdownDays(date,day=today()){
 return Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000);
}
function countdownLabel(days){
 return days===0?'今天':days>0?days+' 天':'已过 '+(-days)+' 天';
}
let activityChartMode='bars';
function widgetActivity(counts,now){
 const usedDays=window.DoNoteUsage?.collectActiveDays?.(activeProfile())||new Set([today()]);
 const days=[];
 for(let offset=55;offset>=0;offset--){
  const date=today(new Date(now.getFullYear(),now.getMonth(),now.getDate()-offset));
  const recCount=counts.get(date)||0;
  const visited=usedDays.has(date)||recCount>0;
  days.push([date,recCount,visited]);
 }
 const recent7=days.slice(-7),max7=Math.max(3,...recent7.map(([,c,v])=>c||(v?1:0)));
 const weekNames=['日','一','二','三','四','五','六'];
 const tipFor=(date,count,visited)=>count>0?(date+' · 已活跃 · '+count+' 条记录'):visited?(date+' · 当日已打开使用工作台'):(date+' · 未打开');
 const bars='<div class="activity-bars"'+(activityChartMode==='heat'?' hidden':'')+' aria-label="近 7 天活跃柱状图">'+recent7.map(([date,count,visited],idx)=>{
  const effective=count>0?count:(visited?0.75:0);
  const pct=effective>0?Math.max(22,Math.round(effective/max7*100)):6;
  const dow=weekNames[new Date(date+'T00:00:00').getDay()];
  return '<div class="activity-bar-col'+(idx===6?' is-today':'')+'" title="'+tipFor(date,count,visited)+'">'
   +'<span class="activity-bar-track"><i class="activity-bar-fill'+(visited?' has-value':'')+(visited&&!count?' is-visit-only':'')+'" style="--bar-pct:'+pct+'%"></i></span>'
   +'<small>'+(idx===6?'今':dow)+'</small></div>';
 }).join('')+'</div>';
 const heat='<div class="activity"'+(activityChartMode==='bars'?' hidden':'')+' aria-label="近 8 周使用与记录足迹">'+days.map(([date,count,visited])=>{
  const lv=count>=3?'l3':count>=1?'l2':visited?'l1':'';
  return '<div class="cell '+lv+'" title="'+tipFor(date,count,visited)+'"></div>';
 }).join('')+'</div>';
 const switcher='<div class="activity-mode-switch" role="group" aria-label="视图切换">'
  +'<button type="button" data-activity-mode="bars" class="'+(activityChartMode==='bars'?'active':'')+'">7天</button>'
  +'<button type="button" data-activity-mode="heat" class="'+(activityChartMode==='heat'?'active':'')+'">8周</button></div>';
 const activeSpanDays=days.filter(([,,visited])=>visited).length;
 const recent7Active=recent7.filter(([,,visited])=>visited).length;
 return switcher+bars+heat+'<div class="heat-foot"><span>'
  +activeSpanDays+' 天留下足迹</span><span>近 7 天活跃 '+recent7Active+' 天</span></div>';
}
function widgetPlanLinks(plans){
 return '<div class="widget-plan-list">'+plans.slice(0,3).map(plan=>'<button type="button" data-widget-plan="'+esc(plan.id)+'" title="'+esc(plan.title)+'">'+esc(plan.title)+'</button>').join('')+'</div>';
}
function renderDashboardWidgets(){
 const shown=view==='all'&&!!activeProfile();
 $('dashboardWidgets').hidden=$('dashboardSide').hidden=!shown;
 if(!shown)return;
 const widgets=dashboardWidgetsFor(activeProfile()),now=new Date(),day=today(),counts=new Map();
 const activeRecords=records.filter(r=>!r.flashcardKind);
 for(const {date} of activeRecords)counts.set(date,(counts.get(date)||0)+1);
 const addedDay=record=>(record.createdAt||record.attachments?.[0]?.addedAt||record.date||'').slice(0,10);
 // 与左轨 categories.js 的滚动 7 天窗口保持一致，避免跨零点/时区时两处计数不同。
 const cutoff7d=Date.now()-7*24*60*60*1000;
 const recent7Records=activeRecords.filter(record=>{
  const added=Date.parse(record.createdAt||record.attachments?.[0]?.addedAt||(record.date+'T00:00:00'));
  return Number.isFinite(added)&&added>=cutoff7d&&added<=Date.now();
 });
 const currentWeek=getWeekKey(day),thisWeek=activeRecords.filter(record=>addedDay(record)<=day&&getWeekKey(addedDay(record))===currentWeek);
 const plans=activeRecords.filter(record=>record.type==='plan'&&validPlanDates(record.planStart,record.planEnd))
  .sort((a,b)=>a.planEnd.localeCompare(b.planEnd)||a.planStart.localeCompare(b.planStart));
 const weekStart=currentPlanMonday(),weekEnd=planEndFor(weekStart,'week');
 function renderWidget(widget){
  const {kind}=widget,titleText=esc(widgetTitle(widget)),iconSvg=svg(DASHBOARD_WIDGETS[kind][1]);
  if(kind==='activity'){
   return '<article class="dashboard-card widget-activity" data-widget="'+esc(widget.id)+'" data-widget-kind="activity">'
    +'<div class="widget-label">'+iconSvg+titleText+'</div>'+widgetActivity(counts,now)+'</article>';
  }
  const canJump=widgetNavigable(kind);
  const renderCompact=(value,foot,attrs='',extra='')=>'<div class="widget-compact-row">'
   +'<span class="widget-icon-box" aria-hidden="true">'+iconSvg+'</span>'
   +'<div class="widget-copy"><div class="widget-label">'+titleText+'</div><div class="widget-foot">'+foot+'</div></div>'
   +'<div class="widget-stat-end"><div class="widget-value" '+attrs+'>'+value+'</div>'
   +(canJump?'<span class="widget-jump-arrow" aria-hidden="true">›</span>':'')+'</div></div>'+extra;
  let body;
  if(isCountdown(kind))body=renderCompact(countdownLabel(countdownDays(widget.date)),esc(widget.date),'data-countdown="'+widget.date+'"');
  else if(kind==='week')body=renderCompact(thisWeek.length,new Set(thisWeek.map(addedDay)).size+' 天有新增');
  else if(kind==='plansActive'){
   const active=plans.filter(plan=>plan.status==='进行中');
   body=renderCompact(active.length,active.length?'项进行中':'暂无进行中计划','',widgetPlanLinks(active));
  }else if(kind==='plansWeek'){
   const weekly=plans.filter(plan=>plan.planStart<=weekEnd&&plan.planEnd>=weekStart);
   body=renderCompact(weekly.length,weekly.length?weekly.filter(plan=>plan.status==='已完成').length+' 项已完成':'本周无安排','',widgetPlanLinks(weekly));
  }else if(kind==='planDeadline'){
   const incomplete=plans.filter(plan=>plan.status!=='已完成');
   const next=incomplete.find(plan=>plan.planEnd>=day)||incomplete.at(-1);
   body=next?renderCompact(countdownLabel(countdownDays(next.planEnd)),esc(next.planEnd),'data-countdown="'+next.planEnd+'"',widgetPlanLinks([next])):renderCompact('—','暂无未完成计划');
  }else if(kind==='unread')body=renderCompact(activeRecords.filter(record=>record.type==='resource'&&record.status==='待读').length,'份待读资料');
  else if(kind==='pending')body=renderCompact(activeRecords.filter(record=>record.type==='issue'&&record.status!=='已解决').length,'项剩余未解决');
  else if(kind==='pinned')body=renderCompact(activeRecords.filter(record=>record.pinned).length,'条置顶收藏');
  else if(kind==='paper'){
   const recentDocs=recent7Records.filter(record=>record.type==='resource'||record.type==='paper');
   const inReading=activeRecords.filter(record=>(record.type==='resource'||record.type==='paper')&&record.status==='在读').length;
   body=renderCompact(recentDocs.length,'近 7 天新增'+(inReading?' · '+inReading+' 份在读':' · 点击进入'));
  }else if(kind==='issue'){
   const unresolved=activeRecords.filter(record=>record.type==='issue'&&record.status!=='已解决');
   body=renderCompact(unresolved.length,unresolved.length?'待解决 · 点击进入':'全部问题已解决');
  }else if(kind==='plan'){
   const running=activeRecords.filter(record=>record.type==='plan'&&record.status==='进行中');
   body=renderCompact(running.length,running.length?'进行中 · 点击进入':'暂无进行中计划');
  }else{
   const recentEntries=recent7Records.filter(record=>record.type===kind);
   body=renderCompact(recentEntries.length,'近 7 天记录 · 点击进入');
  }
  const statTone=kind==='paper'||kind==='unread'?'pdf':kind==='issue'||kind==='pending'?'issue':kind==='journal'?'journal':kind==='study'?'study':['week','plan','plansActive','plansWeek','planDeadline'].includes(kind)?'plan':'neutral';
  const navAttrs=canJump?' data-widget-nav="'+esc(kind)+'" role="button" tabindex="0" title="点击前往：'+titleText+'"':'';
  return '<article class="dashboard-card'+(canJump?' is-clickable':'')+'" data-stat-tone="'+statTone+'" data-widget="'+esc(widget.id)+'" data-widget-kind="'+esc(kind)+'"'+navAttrs+'>'+body+'</article>';
 }
 const key=JSON.stringify(widgets.map(({id,kind,zone})=>[id,kind,zone]));
 if(dashboardLayoutKey!==key){
  const parking=$('dashboardWidgetParking');
  for(const id of Object.values(DASHBOARD_INTERACTIVE))parking.append($(id));
  for(const [zone,id] of [['top','dashboardTop'],['side','dashboardSide']]){
   const container=$(id),items=widgets.filter(widget=>widget.zone===zone);
   container.innerHTML=items.map(widget=>Object.hasOwn(DASHBOARD_INTERACTIVE,widget.kind)
    ?'<div class="dashboard-interactive-slot" data-widget="'+esc(widget.id)+'"></div>':renderWidget(widget)).join('');
   for(const [index,widget] of items.entries()){
    if(Object.hasOwn(DASHBOARD_INTERACTIVE,widget.kind))container.children[index].append($(DASHBOARD_INTERACTIVE[widget.kind]));
   }
  }
  dashboardLayoutKey=key;
 }else{
  for(const widget of widgets){
   if(Object.hasOwn(DASHBOARD_INTERACTIVE,widget.kind))continue;
   const card=document.querySelector('.dashboard-card[data-widget="'+widget.id+'"]');
   if(card)card.outerHTML=renderWidget(widget);
  }
 }
 $('dashboardSide').hidden=!$('dashboardSide').childElementCount;
 syncWorkspaceAsideSummary();
 syncDashboardTopRibbonState();
}

const ASIDE_PIN_KEY='donote-aside-pinned';
const DASH_COLLAPSE_PREFIX='donote-dash-top-collapsed/';
let asideDrawerOpen=false;

function isWorkspaceAsidePinned(){
 try{
  const raw=localStorage.getItem(ASIDE_PIN_KEY);
  if(raw==='1')return true;
  if(raw==='0')return false;
 }catch{}
 return innerWidth>=1480;
}
function ensureWorkspaceAsideControls(){
 const actions=$('workspaceIntro')?.querySelector('.workspace-intro-actions');
 const aside=$('workspaceAside');
 if(actions&&!$('workspaceAsideToggle')){
  const btn=document.createElement('button');
  btn.type='button';
  btn.id='workspaceAsideToggle';
  btn.className='secondary workspace-aside-pill';
  btn.setAttribute('aria-controls','workspaceAside');
  btn.setAttribute('aria-expanded','false');
  btn.onclick=()=>{
   if(isWorkspaceAsidePinned()&&innerWidth>=1200){
    try{localStorage.setItem(ASIDE_PIN_KEY,'0')}catch{}
    asideDrawerOpen=false;
   }else{
    asideDrawerOpen=!asideDrawerOpen;
   }
   syncWorkspaceAsideSummary();
  };
  const customize=$('dashboardCustomize');
  if(customize?.parentElement)customize.before(btn);
  else actions.append(btn);
 }
 if(aside&&!$('workspaceAsideHead')){
  const head=document.createElement('div');
  head.id='workspaceAsideHead';
  head.className='workspace-aside-drawer-head';
  head.hidden=true;
  head.innerHTML='<strong>今日足迹与待办</strong><div class="workspace-aside-drawer-actions">'
   +'<button type="button" class="secondary" id="workspaceAsidePinBtn"></button>'
   +'<button type="button" class="icon-button" id="workspaceAsideCloseBtn" aria-label="收起侧栏">✕</button></div>';
  aside.prepend(head);
  $('workspaceAsidePinBtn').onclick=()=>{
   const next=!isWorkspaceAsidePinned();
   try{localStorage.setItem(ASIDE_PIN_KEY,next?'1':'0')}catch{}
   if(next)asideDrawerOpen=false;
   syncWorkspaceAsideSummary();
  };
  $('workspaceAsideCloseBtn').onclick=()=>{
   asideDrawerOpen=false;
   syncWorkspaceAsideSummary();
  };
  document.addEventListener('pointerdown',event=>{
   if(!asideDrawerOpen)return;
   if(aside.contains(event.target)||$('workspaceAsideToggle')?.contains(event.target))return;
   asideDrawerOpen=false;
   syncWorkspaceAsideSummary();
  });
  document.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&asideDrawerOpen){asideDrawerOpen=false;syncWorkspaceAsideSummary()}
  });
  window.addEventListener('resize',syncWorkspaceAsideSummary);
 }
 const widgetsSec=$('dashboardWidgets');
 if(widgetsSec&&!$('dashboardTopBar')){
  const bar=document.createElement('div');
  bar.id='dashboardTopBar';
  bar.className='dashboard-ribbon-head';
  bar.innerHTML='<button type="button" class="dashboard-ribbon-toggle" id="dashboardTopToggle" aria-expanded="true">收起指标 ▾</button>';
  widgetsSec.prepend(bar);
  $('dashboardTopToggle').onclick=()=>{
   const p=activeProfile();if(!p)return;
   const key=DASH_COLLAPSE_PREFIX+p.id;
   const next=widgetsSec.dataset.collapsed!=='true';
   try{localStorage.setItem(key,next?'1':'0')}catch{}
   syncDashboardTopRibbonState();
  };
 }
}
function syncDashboardTopRibbonState(){
 ensureWorkspaceAsideControls();
 const widgetsSec=$('dashboardWidgets'),toggle=$('dashboardTopToggle'),p=activeProfile();
 if(!widgetsSec||!toggle||!p)return;
 let collapsed=false;
 try{collapsed=localStorage.getItem(DASH_COLLAPSE_PREFIX+p.id)==='1'}catch{}
 widgetsSec.dataset.collapsed=String(collapsed);
 toggle.setAttribute('aria-expanded',String(!collapsed));
 toggle.textContent=collapsed?'展开概览指标 ▸':'收起指标 ▾';
}
function syncWorkspaceAsideSummary(){
 ensureWorkspaceAsideControls();
 const btn=$('workspaceAsideToggle'),aside=$('workspaceAside'),head=$('workspaceAsideHead'),shell=document.querySelector('.workspace');
 if(!btn||!aside||!shell)return;
 const hasAsideContent=!$('dashboardSide').hidden||!$('pendingBox').hidden;
 const shown=view==='all'&&!!activeProfile()&&hasAsideContent;
 btn.hidden=!shown;
 if(head)head.hidden=!shown;
 if(!shown){asideDrawerOpen=false;shell.dataset.asideMode='hidden';aside.dataset.drawerState='closed';return}
 const p=activeProfile();
 const usedDays=window.DoNoteUsage?.collectActiveDays?.(p)||new Set();
 const recent7Count=Array.from({length:7},(_,i)=>today(new Date(Date.now()-i*86400000))).filter(d=>usedDays.has(d)).length;
 const openReminders=(p.reminders||[]).filter(r=>!r.done).length;
 const pinned=isWorkspaceAsidePinned()&&innerWidth>=1200;
 shell.dataset.asideMode=pinned?'docked':asideDrawerOpen?'drawer-open':'drawer-closed';
 aside.dataset.drawerState=pinned?'docked':asideDrawerOpen?'open':'closed';
 btn.setAttribute('aria-expanded',String(pinned||asideDrawerOpen));
 btn.classList.toggle('is-active',pinned||asideDrawerOpen);
 btn.textContent='足迹 '+recent7Count+'/7 · 待办 '+openReminders;
 const pinBtn=$('workspaceAsidePinBtn');
 if(pinBtn){
  pinBtn.hidden=innerWidth<1200;
  pinBtn.textContent=pinned?'收为抽屉':'固定右侧';
 }
}
window.syncWorkspaceAsideSummary=syncWorkspaceAsideSummary;
function moveDashboardWidget(id,zone,before){
 if(!dashboardDraft||id===before||!Object.hasOwn(DASHBOARD_ZONES,zone))return;
 const index=dashboardDraft.widgets.findIndex(widget=>widget.id===id);
 if(index<0)return;
 const [widget]=dashboardDraft.widgets.splice(index,1);
 widget.zone=zone;
 const target=dashboardDraft.widgets.findIndex(entry=>entry.id===before);
 if(target<0)dashboardDraft.widgets.push(widget);else dashboardDraft.widgets.splice(target,0,widget);
 renderDashboardEditor();
}
function renderDashboardEditor(){
 const widgets=dashboardDraft.widgets;
 for(const [zone,container] of [['top',$('widgetEditTop')],['side',$('widgetEditSide')]]){
  const group=widgets.filter(widget=>widget.zone===zone);
  container.innerHTML=group.map((widget,index)=>{
   const title=esc(widgetTitle(widget));
   const fields=isCountdown(widget.kind)?'<div class="widget-date-fields"><label>名称 <input data-widget-title maxlength="60" required value="'+esc(widget.title)
    +'"></label><label>目标日期 <input type="date" data-widget-date required value="'+esc(widget.date)+'"></label></div>':'';
   return '<div class="widget-edit-row" data-edit-widget="'+esc(widget.id)+'"><div class="widget-edit-line">'
    +'<span class="widget-grip" draggable="true" title="拖动组件" aria-hidden="true">⠿</span><strong>'+title+'</strong>'
    +'<button type="button" class="icon-button" data-widget-action="up" aria-label="上移 '+title+'" '+(!index?'disabled':'')+'>↑</button>'
    +'<button type="button" class="icon-button" data-widget-action="down" aria-label="下移 '+title+'" '+(index===group.length-1?'disabled':'')+'>↓</button>'
    +'<button type="button" class="secondary" data-widget-action="zone">'+(zone==='top'?'移到右侧':'移到上方')+'</button>'
    +'<button type="button" class="danger" data-widget-action="remove" aria-label="移除 '+title+'">移除</button></div>'+fields+'</div>';
  }).join('')||'<p class="section-note">可以把组件拖到这里。</p>';
 }
 const picker=$('widgetKind');
 for(const option of picker.options)option.disabled=Object.hasOwn(DASHBOARD_INTERACTIVE,option.value)&&widgets.some(widget=>widget.kind===option.value);
 if(picker.selectedOptions[0]?.disabled)picker.value=[...picker.options].find(option=>!option.disabled).value;
 $('widgetAdd').disabled=widgets.length>=DASHBOARD_MAX;
}
function initializeDashboardWidgets(){
 const dialog=$('dashboardWidgetDialog'),form=$('dashboardWidgetForm');
 for(const id of ['dashboardTop','dashboardSide']){
  const zoneEl=$(id);
  zoneEl.addEventListener('click',event=>{
   const modeBtn=event.target.closest('[data-activity-mode]');
   if(modeBtn){activityChartMode=modeBtn.dataset.activityMode;renderDashboardWidgets();return}
   const plan=event.target.closest('[data-widget-plan]')?.dataset.widgetPlan;
   if(plan){showDetail(plan);return}
   const navCard=event.target.closest('.dashboard-card[data-widget-nav]');
   if(navCard)navigateDashboardWidget(navCard.dataset.widgetNav);
  });
  zoneEl.addEventListener('keydown',event=>{
   if(event.key!=='Enter'&&event.key!==' ')return;
   const navCard=event.target.closest('.dashboard-card[data-widget-nav]');
   if(navCard&&event.target===navCard){
    event.preventDefault();
    navigateDashboardWidget(navCard.dataset.widgetNav);
   }
  });
 }
 $('widgetKind').innerHTML=Object.entries(DASHBOARD_WIDGETS).map(([kind,[title]])=>'<option value="'+kind+'">'+(kind==='paper'?(names.resource||title):title)+'</option>').join('');
 const widgetFoot=form.querySelector('.modalfoot .right');
 if(widgetFoot&&!$('widgetResetDefault')){
  const resetBtn=document.createElement('button');
  resetBtn.type='button';resetBtn.id='widgetResetDefault';resetBtn.className='secondary';resetBtn.textContent='恢复默认布局';
  resetBtn.onclick=()=>{
   if(dashboardSaving)return;
   dashboardDraft.widgets=structuredClone(dashboardDefaults());
   renderDashboardEditor();
   $('widgetMessage').textContent='已恢复默认组件布局，点击保存生效。';
  };
  widgetFoot.prepend(resetBtn);
 }
 $('dashboardCustomize').onclick=()=>{
  if(!ensureReady())return;
  const profile=activeProfile();dashboardDraft={id:profile.id,widgets:structuredClone(dashboardWidgetsFor(profile))};
  $('widgetMessage').textContent='';renderDashboardEditor();dialog.showModal();
 };
 $('widgetAdd').onclick=()=>{
  if(dashboardSaving||dashboardDraft.widgets.length>=DASHBOARD_MAX)return;
  const kind=$('widgetKind').value,zone=$('widgetZone').value;
  if(Object.hasOwn(DASHBOARD_INTERACTIVE,kind)&&dashboardDraft.widgets.some(widget=>widget.kind===kind))return;
  const widget={id:crypto.randomUUID(),kind,zone};
  if(isCountdown(kind))Object.assign(widget,{title:DASHBOARD_WIDGETS[kind][0],date:''});
  dashboardDraft.widgets.push(widget);renderDashboardEditor();
  const row=form.querySelector('[data-edit-widget="'+widget.id+'"]');
  (row.querySelector('[data-widget-date]')||row.querySelector('[data-widget-action=zone]')).focus();
 };
 form.addEventListener('input',event=>{
  const row=event.target.closest('[data-edit-widget]');
  if(!row)return;
  const widget=dashboardDraft.widgets.find(entry=>entry.id===row.dataset.editWidget);
  if(event.target.matches('[data-widget-title]')){widget.title=event.target.value;row.querySelector('strong').textContent=widget.title}
  if(event.target.matches('[data-widget-date]'))widget.date=event.target.value;
 });
 form.addEventListener('click',event=>{
  const action=event.target.closest('[data-widget-action]')?.dataset.widgetAction;
  const id=event.target.closest('[data-edit-widget]')?.dataset.editWidget;
  if(!action||!id||dashboardSaving)return;
  const widgets=dashboardDraft.widgets,widget=widgets.find(entry=>entry.id===id);
  if(action==='remove'){dashboardDraft.widgets=widgets.filter(entry=>entry.id!==id);renderDashboardEditor();$('widgetAdd').focus();return}
  if(action==='zone')moveDashboardWidget(id,widget.zone==='top'?'side':'top');
  else{
   const group=widgets.filter(entry=>entry.zone===widget.zone),index=group.indexOf(widget);
   moveDashboardWidget(id,widget.zone,group[action==='up'?index-1:index+2]?.id);
  }
  form.querySelector('[data-edit-widget="'+id+'"] [data-widget-action=zone]')?.focus();
 });
 form.addEventListener('dragstart',event=>{
  const handle=event.target.closest('.widget-grip');
  if(!handle||dashboardSaving)return;
  dashboardDragId=handle.closest('[data-edit-widget]').dataset.editWidget;
  event.dataTransfer.setData('text/plain',dashboardDragId);event.dataTransfer.effectAllowed='move';
 });
 form.addEventListener('dragover',event=>{
  if(!dashboardDragId||!event.target.closest('[data-widget-zone]'))return;
  event.preventDefault();event.dataTransfer.dropEffect='move';
 });
 form.addEventListener('drop',event=>{
  const zone=event.target.closest('[data-widget-zone]');
  if(!zone||!dashboardDragId)return;
  event.preventDefault();
  const row=event.target.closest('[data-edit-widget]'),bounds=row?.getBoundingClientRect();
  const before=(bounds&&event.clientY>bounds.top+bounds.height/2?row.nextElementSibling:row)?.dataset.editWidget;
  moveDashboardWidget(dashboardDragId,zone.dataset.widgetZone,before);dashboardDragId=null;
 });
 form.addEventListener('dragend',()=>{dashboardDragId=null});
 form.onsubmit=async event=>{
  event.preventDefault();if(dashboardSaving)return;
  const message=$('widgetMessage'),button=$('widgetSave');
  if(!dashboardDraft||dashboardDraft.id!==appState.activeId){message.textContent='工作台已切换，请重新打开组件设置。';return}
  const widgets=dashboardDraft.widgets.map(widget=>isCountdown(widget.kind)?{...widget,title:widget.title.trim()}:widget);
  if(!validDashboardWidgets(widgets)){message.textContent='请填写倒计时名称和有效的目标日期。';return}
  dashboardSaving=true;button.disabled=true;
  try{
   const next=structuredClone(appState),profile=next.profiles.find(profile=>profile.id===next.activeId);
   profile.dashboardWidgets=widgets;profile.dashboardWidgetLayoutVersion=1;
   await commitState(next);dialog.close();renderDashboardWidgets();
  }catch(error){message.textContent=error.message}
  finally{dashboardSaving=false;button.disabled=false}
 };
 dialog.addEventListener('close',()=>{dashboardDraft=null;dashboardDragId=null});
 setInterval(()=>{for(const item of document.querySelectorAll('[data-countdown]'))item.textContent=countdownLabel(countdownDays(item.dataset.countdown))},60000);
}
initializeDashboardWidgets();
