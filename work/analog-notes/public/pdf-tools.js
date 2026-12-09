'use strict';

/**
 * [INPUT]: PDF 阅读会话和阅读器控件。
 * [OUTPUT]: 安装精简工具栏、选中即现轻量浮动操作条、扫描页按需识字胶囊、右侧栏一键收起及批注/反向引用入口。
 * [POS]: 连接 PDF 阅读器的控件与当前会话。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
function installPdfToolbarPopover(popup,toggle,signal){
 const open=()=>popup.matches(':popover-open');
 const commands=()=>[...popup.querySelectorAll('button:not([disabled]):not([hidden])')];
 function position(){
  const bounds=toggle.getBoundingClientRect(),gap=6,margin=8;
  const below=innerHeight-bounds.bottom-gap-margin;
  const above=bounds.top-gap-margin;
  const placeAbove=below<170&&above>below;
  popup.style.left=Math.max(margin,Math.min(bounds.left,innerWidth-270-margin))+'px';
  popup.style.top=placeAbove?'auto':bounds.bottom+gap+'px';
  popup.style.bottom=placeAbove?innerHeight-bounds.top+gap+'px':'auto';
  popup.style.maxHeight=Math.max(0,placeAbove?above:below)+'px';
  popup.dataset.placement=placeAbove?'above':'below';
 }
 popup.addEventListener('beforetoggle',event=>{
  if(event.newState==='open')position();
 });
 window.addEventListener('resize',()=>{if(open())position()},{signal});
 toggle.addEventListener('keydown',event=>{
  if(!['ArrowDown','ArrowUp','Escape'].includes(event.key)||event.key==='Escape'&&!open())return;
  event.preventDefault();
  event.stopPropagation();
  if(event.key==='Escape'){
   popup.hidePopover();
   return;
  }
  if(!open())popup.showPopover();
  const items=commands();
  (event.key==='ArrowDown'?items[0]:items.at(-1))?.focus();
 });
 popup.addEventListener('keydown',event=>{
  const items=commands();
  if(event.key==='Escape'){
   event.preventDefault();
   event.stopPropagation();
   popup.hidePopover();
   toggle.focus({preventScroll:true});
   return;
  }
  if(!items.length||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
  event.preventDefault();
  const index=items.indexOf(document.activeElement),step=event.key==='ArrowUp'?-1:1;
  const next=event.key==='Home'?0:event.key==='End'?items.length-1:
   index<0?(step<0?items.length-1:0):(index+step+items.length)%items.length;
  items[next].focus();
 });
}

function installPdfTabs(tabs,activate){
 tabs.forEach((tab,index)=>{
  tab.onclick=()=>activate(tab);
  tab.onkeydown=event=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
   event.preventDefault();
   const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:
    (index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
   tabs[next].click();
   tabs[next].focus({preventScroll:true});
  };
 });
}

function installPdfSelectionMenu(session,scroller,actions){
 const reader=$('reader'),menu=document.createElement('div'),{signal}=session.controller;
 menu.className='pdf-selection-menu';menu.hidden=true;
 menu.setAttribute('role','menu');menu.setAttribute('aria-label','PDF 所选文字操作');
 reader.append(menu);
 const close=()=>{menu.hidden=true};
 const buttons=[
  ['翻译',picked=>actions.translate(picked)],
  ['高亮',()=>actions.mark('highlight'),'highlight'],
  ['下划线',()=>actions.mark('underline'),'underline'],
  ['删除线',()=>actions.mark('strike'),'strike'],
  ['添加批注',()=>actions.mark('comment')],
  ['保存为研究笔记',picked=>savePdfExcerpt(session,picked)],
  ['追加到已有记录',async picked=>{const id=await askPdfExcerptTarget(menu);if(id)await appendPdfExcerpt(session,picked,id)}],
  ['复制',async picked=>{await navigator.clipboard.writeText(picked.quote);toast('已复制所选文字')}],
  ['询问 AI',picked=>actions.ask(picked)]
 ];
 scroller.addEventListener('contextmenu',event=>{
  const selection=getSelection();
  if(session.drawMode!=='select'||!selection?.rangeCount||selection.isCollapsed)return;
  const range=selection.getRangeAt(0),node=range.startContainer;
  const layer=(node.nodeType===Node.ELEMENT_NODE?node:node.parentElement)?.closest('.pdf-text-layer');
  if(!layer||!scroller.contains(layer)||!layer.contains(range.endContainer))return;
  const page=layer.closest('[data-pdf-page]');
  if(!page)return;
  session.activatePage?.(Number(page.dataset.pdfPage));
  const picked=capturePdfSelection(session);
  if(!picked?.rects.length)return;
  event.preventDefault();session.selectingText=false;
  menu.replaceChildren();
  for(const [label,run,kind] of buttons){
   const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');
   button.textContent=kind&&matchingPdfTextMarks(session,kind,picked).length?'取消'+label:label;
   button.onpointerdown=e=>e.preventDefault();
   button.onclick=async()=>{
    close();session.activatePage?.(picked.page);session.picked=picked;
    try{await run(picked)}catch(error){toast(error.message||'无法完成所选操作。')}
   };
   menu.append(button);
  }
  const rect=range.getBoundingClientRect(),keyboard=event.clientX===0&&event.clientY===0;
  menu.hidden=false;
  menu.style.left=Math.max(8,Math.min(keyboard?rect.left:event.clientX,innerWidth-menu.offsetWidth-8))+'px';
  menu.style.top=Math.max(8,Math.min(keyboard?rect.bottom:event.clientY,innerHeight-menu.offsetHeight-8))+'px';
  if(keyboard)menu.firstElementChild.focus({preventScroll:true});
 },{signal});
 reader.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))close()},{signal});
 reader.addEventListener('keydown',event=>{
  if(menu.hidden)return;
  if(event.key==='Escape'){event.preventDefault();const focused=menu.contains(document.activeElement);close();if(focused)scroller.focus({preventScroll:true});return}
  const items=[...menu.children],index=items.indexOf(document.activeElement);
  if(event.key==='Tab'){close();return}
  if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
  event.preventDefault();
  const next=event.key==='Home'?0:event.key==='End'?items.length-1:index<0?(event.key==='ArrowUp'?items.length-1:0):(index+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;
  items[next].focus({preventScroll:true});
 },{signal});
 scroller.tabIndex=0;
 scroller.addEventListener('scroll',close,{signal});
 window.addEventListener('resize',close,{signal});
 signal.addEventListener('abort',()=>menu.remove(),{once:true});
}
function installPdfSidebarResize(session,layout,scroller){
 const {signal}=session.controller;
 const reader=$('reader');
 const panels=[
  {name:'outline',id:'pdfOutline',label:'调整目录栏宽度',initial:200,minimum:144,direction:1,hidden:'hide-outline'},
  {name:'side',id:'pdfSide',label:'调整右侧阅读栏宽度',initial:330,minimum:240,direction:-1,hidden:'hide-notes'},
 ];
 let drag=null,fitTimer,lastViewport=scroller.clientWidth;

 async function fitWidth(picked=capturePdfSelection(session)){
  if(readingSession!==session||!reader.open||drag||!scroller.clientWidth||lastViewport===scroller.clientWidth)return;
  lastViewport=scroller.clientWidth;
  if($('pdfZoom').value!=='fit')return;
  const {page,scroll}=session.pdfPosition();
  await session.showPage(page,scroll);
  if(readingSession===session&&session.page===page){session.picked??=picked;syncPdfTextMarkButtons(session)}
 }
 function scheduleFit(){
  clearTimeout(fitTimer);fitTimer=setTimeout(()=>fitWidth().catch(()=>{}),90);
 }
 function limits(panel){
  const {clientWidth:available}=layout;
  const other=panels.find(candidate=>candidate!==panel);
  const visible=!layout.classList.contains(other.hidden)&&!layout.classList.contains('pdf-focus-mode');
  const remaining=compactPdfLayout.matches?available-42:available-(visible?other.width||other.initial:0)-248;
  const maximum=Math.max(96,Math.min(available*.78,remaining));
  return {minimum:Math.min(panel.minimum,maximum),maximum};
 }
 function setWidth(panel,value,{minimum,maximum}=limits(panel)){
  panel.width=Math.round(Math.max(minimum,Math.min(maximum,value)));
  layout.style.setProperty('--pdf-'+panel.name+'-width',panel.width+'px');
  const divider=panel.divider;
  divider.setAttribute('aria-valuemin',String(Math.round(minimum)));
  divider.setAttribute('aria-valuemax',String(Math.round(maximum)));
  divider.setAttribute('aria-valuenow',String(panel.width));
 }
 function persist(panel){
  panel.preferred=panel.width;
  try{localStorage.setItem(panel.key,String(panel.width))}catch{}
 }
 function syncWidths(){
  for(const panel of panels)setWidth(panel,panel.preferred);
 }
 for(const panel of panels){
  panel.key='pdf-'+panel.name+'-width/'+session.profileId;
  try{panel.preferred=Number(localStorage.getItem(panel.key))||panel.initial}catch{panel.preferred=panel.initial}
  const divider=panel.divider=document.createElement('div');
  divider.className='pdf-panel-divider pdf-'+panel.name+'-divider';
  divider.tabIndex=0;
  divider.setAttribute('role','separator');
  divider.setAttribute('aria-orientation','vertical');
  divider.setAttribute('aria-controls',panel.id);
  divider.setAttribute('aria-label',panel.label);
  layout.append(divider);
  divider.onpointerdown=event=>{
   if(event.button!==0||drag)return;
   event.preventDefault();divider.focus({preventScroll:true});divider.setPointerCapture(event.pointerId);
   drag={panel,id:event.pointerId,x:event.clientX,width:panel.width,limits:limits(panel)};
   layout.classList.add('is-resizing-side');
  };
  divider.onpointermove=event=>{
   if(drag?.panel===panel&&drag.id===event.pointerId)
    setWidth(panel,drag.width+(event.clientX-drag.x)*panel.direction,drag.limits);
  };
  function finishDrag(event){
   if(drag?.panel!==panel||drag.id!==event.pointerId)return;
   const changed=drag.width!==panel.width;
   drag=null;
   layout.classList.remove('is-resizing-side');
   if(changed)persist(panel);
   scheduleFit();
  }
  divider.onpointerup=finishDrag;divider.onpointercancel=finishDrag;divider.onlostpointercapture=finishDrag;
  divider.onkeydown=event=>{
   const {minimum,maximum}=limits(panel),step=(event.shiftKey?8:24)*panel.direction;
   const values={ArrowLeft:panel.width-step,ArrowRight:panel.width+step,Home:minimum,End:maximum};
   if(!Object.hasOwn(values,event.key))return;
   event.preventDefault();setWidth(panel,values[event.key]);persist(panel);scheduleFit();
  };
 }
 let lastLayoutWidth=layout.clientWidth;
 const observer=new ResizeObserver(()=>{
  if(!reader.open||!layout.clientWidth)return;
  if(!drag&&lastLayoutWidth!==layout.clientWidth){lastLayoutWidth=layout.clientWidth;syncWidths()}
  scheduleFit();
 });
 syncWidths();lastViewport=scroller.clientWidth;
 observer.observe(layout);observer.observe(scroller);
 signal.addEventListener('abort',()=>{observer.disconnect();clearTimeout(fitTimer)},{once:true});
 return picked=>{syncWidths();return fitWidth(picked)};
}
const compactPdfLayout = matchMedia('(max-width: 850px)');

async function enhancePdfReader(session, bar, scroller) {
 session.annotations = await fileAnnotations(session.profileId, session.file);
 if (readingSession !== session) return;
 const {signal} = session.controller;
 $('reader').classList.add('reader-enhanced');
 session.markColor = MARK_COLORS[0];

 const panels = $('pdfReaderPanels').content.cloneNode(true);
 const tools = panels.querySelector('.pdf-tools');
 const layout = panels.querySelector('#pdfWorkspace');
 const outline = layout.querySelector('#pdfOutline');
 const outlineToggle = tools.querySelector('#togglePdfOutline');
 const focusButton = document.createElement('button');
 focusButton.type = 'button';
 focusButton.id = 'pdfFocusMode';
 focusButton.textContent = '专注';
 focusButton.title = '隐藏两侧栏，按 F 切换';
 focusButton.setAttribute('aria-pressed', 'false');
 outlineToggle.before(focusButton);
 const side = layout.querySelector('#pdfSide');
 outlineToggle.textContent = '目录';
 outlineToggle.title = '打开或收起目录、书签和查找';
 tools.querySelector('#pdfOcrMode').textContent = '识字';
 tools.querySelector('#openReaderAi').textContent = 'AI 面板';
 const navigationTools = document.createElement('div');
 navigationTools.className = 'pdf-toolbar-group pdf-navigation-tools';
 navigationTools.setAttribute('role', 'group');
 navigationTools.setAttribute('aria-label', '阅读导航');
 navigationTools.append(outlineToggle);
 const ocrButton = tools.querySelector('#pdfOcrMode');
 const scanBanner = document.createElement('button');
 scanBanner.type = 'button';
 scanBanner.id = 'pdfScanHintBtn';
 scanBanner.className = 'pdf-scan-hint-pill';
 scanBanner.hidden = true;
 scanBanner.textContent = '扫描页 · 框选识字';
 scanBanner.title = '当前页未检测到内嵌文字层，点击开启离线框选识字';
 scanBanner.onclick = () => ocrButton.click();
 const annotationTools = document.createElement('div');
 annotationTools.className = 'pdf-toolbar-group pdf-annotation-tools';
 annotationTools.setAttribute('role', 'group');
 annotationTools.setAttribute('aria-label', '标注和识字');
 annotationTools.append(tools.querySelector('#pdfMarkToolsToggle'), tools.querySelector('#pdfMarkTools'), scanBanner);
 const assistantTools = document.createElement('div');
 assistantTools.className = 'pdf-toolbar-group pdf-assistant-tools';
 assistantTools.setAttribute('role', 'group');
 assistantTools.setAttribute('aria-label', '阅读辅助');
 assistantTools.append(tools.querySelector('#togglePdfTranslation'), tools.querySelector('#togglePdfNotes'), tools.querySelector('#openReaderAi'));
 tools.replaceChildren(navigationTools, annotationTools, assistantTools);
 const toolbar = document.createElement('div');
 toolbar.className = 'pdf-unified-toolbar';
 bar.before(toolbar);
 toolbar.append(bar, tools);
 scroller.replaceWith(layout);
 outline.after(scroller);
 if (innerWidth < 1000) layout.classList.add('hide-outline', 'hide-notes');

 const navigationTabs = [...outline.querySelectorAll('[data-pdf-nav]')];
 const navigationPanes = [...outline.querySelectorAll('.pdf-nav-pane')];
 session.showPdfNavigation = name => {
  for (const tab of navigationTabs) {
   const active = tab.dataset.pdfNav === name;
   tab.setAttribute('aria-selected', String(active));
   tab.tabIndex = active ? 0 : -1;
  }
  for (const pane of navigationPanes) {
   pane.hidden = pane.id !== ({outline: 'pdfOutlinePane', bookmarks: 'pdfBookmarksPane', find: 'pdfFindPane'})[name];
  }
 };
 installPdfTabs(navigationTabs, tab => session.showPdfNavigation(tab.dataset.pdfNav));
 session.showPdfNavigation('outline');
 installPdfFind(session, outline);
 installReaderAi(session);
 installPdfReflow(session, bar, tools, layout);
 const moreMenu = toolbar.querySelector('#pdfReaderMore');
 if (moreMenu) {
  focusButton.textContent = '专注阅读模式 (F)';
  ocrButton.textContent = '扫描页框选识字';
  moreMenu.prepend(focusButton, ocrButton);
 } else {
  navigationTools.append(focusButton);
  annotationTools.append(ocrButton);
 }
 const collapseSideBtn = document.createElement('button');
 collapseSideBtn.type = 'button';
 collapseSideBtn.id = 'collapsePdfSide';
 collapseSideBtn.className = 'pdf-collapse-side-btn';
 collapseSideBtn.title = '收起右侧辅助栏';
 collapseSideBtn.setAttribute('aria-label', '收起右侧辅助栏');
 collapseSideBtn.textContent = '⇥';
 side.querySelector('.reader-panel-tabs')?.append(collapseSideBtn);

 const syncSidebarWidth = installPdfSidebarResize(session, layout, scroller);
 const tabs = [...side.querySelectorAll('[data-pdf-panel-tab]')];
 const sections = side.querySelectorAll('[data-pdf-panel]');
 const panelButtons = tools.querySelectorAll('[data-pdf-panel-toggle]');
 const translation = installPdfTranslationPanel(session, side.querySelector('#pdfTranslationZone'), showPanel);
 let currentPanel = 'translation';
 let focusMode = false;

 function setFocusMode(enabled, picked = capturePdfSelection(session), refit = true) {
  focusMode = enabled;
  layout.classList.toggle('pdf-focus-mode', enabled);
  focusButton.setAttribute('aria-pressed', String(enabled));
  focusButton.textContent = enabled ? '退出专注' : '专注';
  if (refit) syncSidebarWidth(picked).catch(() => {});
 }
 focusButton.onclick = () => setFocusMode(!focusMode);
 $('reader').addEventListener('keydown', event => {
  if (layout.hidden || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.target.closest('input,textarea,select,[contenteditable="true"]') ||
      document.querySelector(':popover-open, .pdf-selection-menu:not([hidden]), dialog[open]:not(#reader):not(#detail)')) return;
  if (event.key.toLowerCase() === 'f' || (event.key === 'Escape' && focusMode)) {
   event.preventDefault();
   if (!focusMode && (outline.contains(document.activeElement) || side.contains(document.activeElement))) {
    focusButton.focus({preventScroll:true});
   }
   setFocusMode(event.key === 'Escape' ? false : !focusMode);
  }
 }, {signal});

 function updatePanelControls() {
  const visible = !layout.classList.contains('hide-notes');
  outlineToggle.setAttribute('aria-expanded', String(!layout.classList.contains('hide-outline')));
  for (const section of sections) section.hidden = section.dataset.pdfPanel !== currentPanel;
  for (const tab of tabs) {
   const active = tab.dataset.pdfPanelTab === currentPanel;
   tab.classList.toggle('active', active);
   tab.setAttribute('aria-selected', String(active));
   tab.tabIndex = active ? 0 : -1;
  }
  for (const button of panelButtons) {
   button.setAttribute('aria-expanded', String(visible && button.dataset.pdfPanelToggle === currentPanel));
  }
 }

 const panelScrollPos = new Map();
 async function showPanel(mode, toggle = false, picked = capturePdfSelection(session)) {
  if (focusMode) {
   setFocusMode(false, picked, false);
   toggle = false;
  }
  const closing = toggle && mode === currentPanel && !layout.classList.contains('hide-notes');
  if (currentPanel !== mode) {
   const prevEl = side.querySelector('[data-pdf-panel="' + currentPanel + '"] .pdf-panel-scroll') || side;
   panelScrollPos.set(currentPanel, prevEl.scrollTop);
  }
  currentPanel = mode;
  layout.classList.toggle('hide-notes', closing);
  if (!closing && compactPdfLayout.matches) layout.classList.add('hide-outline');
  updatePanelControls();
  if (!closing && panelScrollPos.has(mode)) {
   const nextEl = side.querySelector('[data-pdf-panel="' + mode + '"] .pdf-panel-scroll') || side;
   requestAnimationFrame(() => { nextEl.scrollTop = panelScrollPos.get(mode) || 0; });
  }
  if (closing || mode !== 'translation') translation.cancelQueued();
  else translation.queueSelection(picked);
  await syncSidebarWidth(picked);
 }

 session.showPdfPanel = mode => showPanel(mode, false);
 session.editTextMark = async mark => { (session.expandedAnnotationIds ??= new Set()).add(mark.id); renderPdfSidebar(session);
  await showPanel('annotations');
  if (!signal.aborted) side.querySelector('[data-annotation-id="' + mark.id + '"] textarea')?.focus();
 };
 session.queueTranslation = picked => {
  if (focusMode || !translation.automaticEnabled || !picked?.quote) return;
  // 仅当右侧栏当前处于翻译页签且未收起时自动触发，绝不强抢批注/引用/AI 问答焦点
  if (currentPanel === 'translation' && !layout.classList.contains('hide-notes')) {
   translation.queueSelection(picked);
  }
 };

 installPdfTabs(tabs, tab => showPanel(tab.dataset.pdfPanelTab));
 for (const button of panelButtons) {
  button.onmousedown = event => {
   capturePdfSelection(session);
   event.preventDefault();
  };
  button.onclick = () => showPanel(button.dataset.pdfPanelToggle, true);
 }
 outlineToggle.onclick = () => {
  const picked = capturePdfSelection(session);
  const wasFocused = focusMode;
  if (wasFocused) setFocusMode(false, picked, false);
  const hidden = wasFocused ? (layout.classList.remove('hide-outline'), false) : layout.classList.toggle('hide-outline');
  if (!hidden && compactPdfLayout.matches) layout.classList.add('hide-notes');
  updatePanelControls();
  syncSidebarWidth(picked).catch(() => {});
 };
 updatePanelControls();
 compactPdfLayout.addEventListener('change', () => {
  if (!compactPdfLayout.matches || layout.classList.contains('hide-outline') || layout.classList.contains('hide-notes')) return;
  layout.classList.add('hide-outline');
  updatePanelControls();
  syncSidebarWidth().catch(() => {});
 }, {signal});

 collapseSideBtn.onclick = () => {
  layout.classList.add('hide-notes');
  translation.cancelQueued();
  updatePanelControls();
  syncSidebarWidth().catch(() => {});
 };

 const syncScanHint = () => {
  if (ocrButton.getAttribute('aria-pressed') === 'true') {
   scanBanner.hidden = false;
   scanBanner.textContent = '正在框选识字 · 点击退出';
   scanBanner.classList.add('is-active');
   return;
  }
  scanBanner.classList.remove('is-active');
  scanBanner.textContent = '扫描页 · 框选识字';
  const layer = session.pageBox?.querySelector('.pdf-text-layer');
  scanBanner.hidden = !layer || layer.textContent.trim().length >= 30;
 };
 document.addEventListener('pdf-page-change', event => {
  if (event.detail?.session === session) setTimeout(syncScanHint, 180);
 }, {signal});
 new MutationObserver(syncScanHint).observe(ocrButton, {attributes: true, attributeFilter: ['aria-pressed']});
 setTimeout(syncScanHint, 320);

 // 选中文字即现轻量浮动操作条（内嵌 4 色高亮色点 + 批注/翻译/复制/存笔记/追加/问 AI）
 const floatBar = document.createElement('div');
 floatBar.id = 'pdfSelectionFloatBar';
 floatBar.className = 'pdf-selection-floatbar';
 floatBar.hidden = true;
 floatBar.setAttribute('role', 'toolbar');
 floatBar.setAttribute('aria-label', '所选文字快捷操作');
 $('reader').append(floatBar);
 signal.addEventListener('abort', () => floatBar.remove(), {once: true});
 const hideFloatBar = () => { floatBar.hidden = true; };
 const swatchRow = document.createElement('span');
 swatchRow.className = 'pdf-float-swatches';
 for (const [colorKey, hex, cname] of [['yellow','#fde047','黄'],['green','#86efac','绿'],['blue','#93c5fd','蓝'],['pink','#f9a8d4','粉']]) {
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.className = 'pdf-float-dot';
  dot.style.background = hex;
  dot.title = '用' + cname + '色高亮';
  dot.setAttribute('aria-label', '用' + cname + '色高亮');
  dot.onpointerdown = e => e.preventDefault();
  dot.onclick = async () => {
   const picked = session.picked || capturePdfSelection(session);
   if (!picked) { hideFloatBar(); return; }
   session.markColor = colorKey;
   if (typeof addPdfMark === 'function') await addPdfMark(session, 'highlight', picked);
   else tools.querySelector('[data-pdf-mark="highlight"]')?.click();
   hideFloatBar();
  };
  swatchRow.append(dot);
 }
 floatBar.append(swatchRow);
 const floatActions = [
  ['复制', async picked => { try { await navigator.clipboard.writeText(picked.quote || ''); toast('已复制所选原文'); } catch {} }],
  ['翻译', async picked => { await showPanel('translation', false, picked); translation.openSelection(picked); }],
  ['存笔记', async picked => {
   if (window.DoNoteScratchpad?.isOpen?.()) { window.DoNoteScratchpad.appendExcerpt(picked, session); }
   else await savePdfExcerpt(session, picked);
  }],
  ['追加', async picked => { const id = await askPdfExcerptTarget(floatBar); if (id) await appendPdfExcerpt(session, picked, id); }],
  ['问 AI', async picked => {
   await showPanel('ai');
   if (signal.aborted) return;
   session.picked = picked;
   $('readerAiContext').value = 'selection';
   $('readerAiQuestion').focus();
  }]
 ];
 for (const [label, run] of floatActions) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.onpointerdown = e => e.preventDefault();
  b.onclick = async () => {
   const picked = session.picked || capturePdfSelection(session);
   if (!picked) { hideFloatBar(); return; }
   if (label !== '追加') hideFloatBar();
   try { await run(picked); } catch (err) { toast(err.message || '无法执行所选操作。'); }
   hideFloatBar();
  };
  floatBar.append(b);
 }
 function showFloatBarForSelection(picked) {
  const sel = getSelection();
  if (!picked?.quote || session.drawMode !== 'select' || !sel?.rangeCount || sel.isCollapsed) {
   hideFloatBar();
   return;
  }
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (!rect.width && !rect.height) { hideFloatBar(); return; }
  floatBar.hidden = false;
  const bw = floatBar.offsetWidth || 250, bh = floatBar.offsetHeight || 34, gap = 8, margin = 8;
  const left = Math.max(margin, Math.min(Math.round(rect.left + (rect.width - bw) / 2), innerWidth - bw - margin));
  const below = rect.bottom + gap;
  const top = below + bh <= innerHeight - margin ? below : Math.max(margin, Math.round(rect.top - bh - gap));
  floatBar.style.left = left + 'px';
  floatBar.style.top = top + 'px';
 }
 scroller.addEventListener('scroll', hideFloatBar, {signal});
 window.addEventListener('resize', hideFloatBar, {signal});
 $('reader').addEventListener('pointerdown', event => { if (!floatBar.contains(event.target)) hideFloatBar(); }, {signal});
 $('reader').addEventListener('keydown', event => { if (event.key === 'Escape' && !floatBar.hidden) hideFloatBar(); }, {signal});

 installPdfAnnotationTools(session, toolbar);
 installPdfSelectionMenu(session, scroller, {
  translate: translation.openSelection,
  ask: async picked => {
   await showPanel('ai');
   if (signal.aborted) return;
   session.picked = picked;
   $('readerAiContext').value = 'selection';
   $('readerAiQuestion').focus();
  },
  mark: kind => tools.querySelector('[data-pdf-mark="' + kind + '"]').click()
 });

 scroller.addEventListener('pointerdown', event => {
  const page = event.target.closest('.pdf-page');
  if (event.button !== 0 || !page || session.drawMode !== 'select') return;
  session.activatePage?.(Number(page.dataset.pdfPage));
  session.selectingText = true;
  session.picked = null;
  hideFloatBar();
  translation.cancelQueued();
  syncPdfTextMarkButtons(session);
 }, {signal});
 document.addEventListener('selectionchange', () => {
  if (!$('reader').open) return;
  const previous = session.picked;
  const picked = capturePdfSelection(session);
  syncPdfTextMarkButtons(session);
  if (!picked) hideFloatBar();
  if (!session.selectingText && picked && picked !== previous) session.queueTranslation(picked);
 }, {signal});
 document.addEventListener('pointerup', () => {
  if (!session.selectingText) return;
  session.selectingText = false;
  const picked = capturePdfSelection(session);
  showFloatBarForSelection(picked);
  session.queueTranslation(picked);
 }, {signal});
 document.addEventListener('pointercancel', () => {
  session.selectingText = false;
 }, {signal});

 renderPdfSidebar(session); installPdfBacklinks(session, side);
 void loadPdfOutline(session, outline.querySelector('#pdfOutlineList'));
}

async function loadPdfOutline(session, host) {
 const {signal} = session.controller;
 function clearActive() {
  const current = host.querySelector('.pdf-outline-entry.active');
  current?.classList.remove('active');
  current?.removeAttribute('aria-current');
 }
 document.addEventListener('pdf-page-change', event => {
  if (event.detail?.session === session) clearActive();
 }, {signal});

 function addEntries(nodes, parent = host, depth = 0) {
  for (const item of nodes) {
   const group = document.createElement('div');
   group.className = 'pdf-outline-group';
   const row = document.createElement('div');
   row.className = 'pdf-outline-row';
   row.style.paddingInlineStart = (4 + Math.min(depth, 8) * 12) + 'px';
   const button = document.createElement('button');
   button.type = 'button';
   button.className = 'pdf-outline-entry';
   button.textContent = item.title || '未命名章节';
   const hasChildren = !!item.items?.length;
   let toggle;
   if (hasChildren) {
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pdf-outline-expand';
    toggle.setAttribute('aria-label', '展开 ' + (item.title || '未命名章节'));
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = '›';
    row.append(toggle);
   } else {
    const spacer = document.createElement('span');
    spacer.className = 'pdf-outline-spacer';
    row.append(spacer);
   }
   row.append(button);
   group.append(row);
   if (hasChildren) {
    const children = document.createElement('div');
    children.className = 'pdf-outline-children';
    children.hidden = true;
    toggle.onclick = () => {
     children.hidden = !children.hidden;
     toggle.setAttribute('aria-expanded', String(!children.hidden));
     toggle.setAttribute('aria-label', (children.hidden ? '展开 ' : '折叠 ') + (item.title || '未命名章节'));
    };
    addEntries(item.items, children, depth + 1);
    group.append(children);
   }
   button.onclick = async () => {
    if (!item.dest && toggle) { toggle.click(); return; }
    if (!item.dest || !await session.followPdfDestination(item.dest) || signal.aborted) return;
    clearActive();
    button.classList.add('active');
    button.setAttribute('aria-current', 'location');
   };
   parent.append(group);
  }
 }

 try {
  const outline = await session.pdf.getOutline();
  if (signal.aborted) return;
  host.replaceChildren();
  if (outline?.length) {
   addEntries(outline);
   return;
  }
  host.textContent = '此 PDF 未内嵌目录，可按页码跳转：';
  for (let page = 1; page <= Math.min(500, session.pdf.numPages); page++) {
   const button = document.createElement('button');
   button.textContent = '第 ' + page + ' 页';
   button.onclick = () => session.showPage(page);
   host.append(button);
  }
 } catch {
  if (!signal.aborted) host.textContent = '目录暂不可用，请使用页码跳转。';
 }
}

$('reader').addEventListener('close', () => $('reader').classList.remove('reader-enhanced'));
