/**
 * [INPUT]: 读取当前栏目、记录类型、已有记录和附件。
 * [OUTPUT]: 提供免选类型直开写、顶部类型胶囊、标题自动推导、1.5s 防抖真自动保存与编辑器开关。
 * [POS]: 连接工作台的新建入口、编辑表单与自动保存落库链路。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const editorDialog=$('editor');
const recordForm=$('noteForm');
const recordTypePicker=$('recordTypePicker');
const recordTypeChoices=$('recordTypeChoices');
const editorTypePills=$('editorTypePills');
const referenceRecordType=type=>type==='paper'||type==='resource';
let editorRecordType, defaultRecordBody, planFieldsInitialized, autoSaveTimer, editorBaselineSig='', editorProfileId=null, editorBaseRev=0;
const editorTypeFields=new Map();
const editorFolders=new Map();

function lastRecordTypeKey(){return 'donote-last-record-type/'+(activeProfile()?.id||'default')}
function readLastRecordType(){
 try{const v=localStorage.getItem(lastRecordTypeKey());return v&&Object.hasOwn(templates,v)?v:''}
 catch{return ''}
}
function rememberLastRecordType(type){
 if(!type||!Object.hasOwn(templates,type))return;
 try{localStorage.setItem(lastRecordTypeKey(),type)}catch{}
}

function deriveAutoTitle(bodyText,attachments){
 const lines=String(bodyText||'').split(/\r?\n/).map(line=>line.replace(/^[\s#>*\-•·\d.、]+/,'').trim()).filter(Boolean);
 if(lines.length)return lines[0].slice(0,36);
 const firstFile=attachments?.[0]?.name;
 if(firstFile)return String(firstFile).replace(/\.[^.]{1,12}$/,'').slice(0,36);
 return '';
}

function renderEditorTypePills(){
 if(!editorTypePills)return;
 const select=$('type'),current=select.value;
 editorTypePills.hidden=select.disabled;
 editorTypePills.replaceChildren(...[...select.options].map(opt=>{
  const btn=document.createElement('button');
  btn.type='button';
  btn.dataset.editorType=opt.value;
  btn.textContent=opt.textContent;
  btn.setAttribute('aria-pressed',String(opt.value===current));
  btn.onclick=()=>{
   if(select.disabled||select.value===opt.value)return;
   select.value=opt.value;
   select.dispatchEvent(new Event('change',{bubbles:true}));
  };
  return btn;
 }));
}

function showRecordTypePicker(){
 const categories=[...categoryList(),{id:'resource',icon:'navLibrary'}];
 recordTypeChoices.replaceChildren(...categories.map(category=>{
  const button=document.createElement('button');
  button.type='button';
  button.className='secondary';
  button.dataset.recordType=category.id;
  const icon=document.createElement('span');
  icon.className='picker-icon-badge';
  icon.setAttribute('aria-hidden','true');
  icon.innerHTML=svg(categoryIcon(category));
  const copy=document.createElement('span');
  copy.className='picker-choice-copy';
  const nameNode=document.createElement('b');
  nameNode.textContent=recordTypeName(category.id);
  const descNode=document.createElement('small');
  descNode.textContent=navDescription(category.id);
  copy.append(nameNode,descNode);
  button.append(icon,copy);
  return button;
 }));
 recordTypePicker.showModal();
 recordTypeChoices.firstElementChild.focus({preventScroll:true});
}

function openNewWorkspaceRecord(preferredType){
 if(!ready){toast('记录库未连接，请先连接或登录。');return}
 if(editorDialog.open||resumeWorkspaceDialog(editorDialog)||recordTypePicker.open)return;
 const section=activeCategory(view)||view==='resource'?view:tab;
 const resolved=preferredType??(section==='resource'&&activeCategory('paper')?'paper':section);
 const fallback=readLastRecordType()||defaultRecordType();
 openEditor(Object.hasOwn(templates,resolved)?resolved:fallback);
}

recordTypeChoices.onclick=event=>{
 const button=event.target.closest('button[data-record-type]');
 if(!button)return;
 recordTypePicker.close();
 openEditor(button.dataset.recordType);
};

function updateRecordTypeFields(type,{status,journalKind}={}){
 const statuses=statusOptions[type];
 $('status').replaceChildren(...statuses.map(value=>new Option(value,value)));
 if(statuses.includes(status))$('status').value=status;
 $('referenceFields').hidden=!referenceRecordType(type);
 $('url').disabled=!referenceRecordType(type);
 updateLibraryEditorType();
 if(journalKind)$('journalKind').value=journalKind;
}

function openEditor(type='paper',note=null){
 if(!ready){toast('记录库未连接，请先连接或登录。');return}
 discardMinimizedWorkspaceDialog('editor');
 if(!statusOptions[type])type=defaultRecordType();
 editing=note?.id||null;
 editorProfileId=appState.activeId;
 editorBaseRev=Number(note?.syncMeta?.rev||0);
 recordForm.reset();
 for(const id of ['editorMetadata','editorResources','editorFormatting'])$(id).open=false;
 $('type').value=note?.type||type;
 $('type').disabled=!!note?.webArticle;
 editorRecordType=$('type').value;
 planFieldsInitialized=editorRecordType==='plan';
 editorTypeFields.clear();
 editorFolders.clear();
 updateRecordTypeFields(editorRecordType,{status:note?.status});
 setupPlanFields(editorRecordType,note);
 const scope=folderScope(editorRecordType);
 setEditorFolder(editorRecordType,note?note.folderId:scope===folderScope(view)?activeFolderFilter(scope):'');
 $('date').value=note?.date||today();
 $('title').value=note?.title||'';
 $('reference').value=note?.reference||'';
 $('url').value=note?.url||'';
 $('tagsInput').value=note?.tags.join(', ')||topic;
 $('body').value=note?.body??templates[editorRecordType];
 $('pinned').checked=!!note?.pinned;
 resetAttachments(note);
 loadLibraryEditorFields(note);
 loadRichBody(note);
 defaultRecordBody=note?null:getRichHtml();
 $('formMessage').textContent='';
 $('editorTitle').textContent=note?'编辑记录':'新建记录';
 renderEditorTypePills();
 setEditorMode(false);
 editorDialog.showModal();
 editorDialog.querySelector('.editor-body').scrollTop=0;
 if(!note){
  richEditor.focus({preventScroll:true});
 }else{
  $('title').focus({preventScroll:true});
 }
 clearTimeout(autoSaveTimer);
 beginDraftSession();
 editorBaselineSig=draftSignature(captureEditorDraft());
 $('saveHint').textContent=note?'编辑后自动保存':'直接开写 · 自动保存';
}

function buildEditorNote({allowAutoTitle=true}={}){
 const boundProfileId=editorProfileId||appState.activeId;
 if(boundProfileId!==appState.activeId){
  const err=new Error('当前用户已切换，未向新用户写入记录。');
  err.code='PROFILE_CHANGED';
  throw err;
 }
 syncRichBody();
 const type=$('type').value;
 const previous=records.find(record=>record.id===editing);
 const hasReference=referenceRecordType(type);
 const rawTitle=$('title').value.trim();
 const bodyText=$('body').value;
 const finalTitle=rawTitle||(allowAutoTitle?deriveAutoTitle(bodyText,draftAttachments):'');
 const note={
  id:editing||crypto.randomUUID(),
  type,
  title:finalTitle,
  date:$('date').value,
  status:$('status').value,
  body:bodyText,
  bodyHtml:getRichHtml(),
  tags:[...new Set($('tagsInput').value.split(/[,，]/).map(tag=>tag.trim()).filter(Boolean))],
  reference:hasReference?$('reference').value:previous?.reference||'',
  url:hasReference?$('url').value:previous?.url||'',
  pinned:$('pinned').checked,
  attachments:draftAttachments,
  author:$('author').value.trim(),
  relatedResources:[...selectedResourceLinks],
  journalKind:$('journalKind').value||'daily'
 };
 if(note.type==='plan'){
  note.planStart=$('planStart').value;
  note.planEnd=$('planEnd').value;
  note.planTrack=$('planTrack').value;
  note.date=note.planStart;
  if(!validPlanDates(note.planStart,note.planEnd))throw new Error('请填写有效日期，结束日期须在开始日期当日或之后。');
 }
 const folderId=$('recordFolder').value;
 if(folderId)note.folderId=folderId;
 if(note.type==='issue')note.issueTrack=$('issueTrack').value;
 if(hasReference&&note.url&&!/^https?:\/\//i.test(note.url)){
  $('editorMetadata').open=true;
  $('url').focus();
  throw new Error('文献链接须以 http:// 或 https:// 开头。');
 }
 if(weeklyJournal(previous||{})||weeklyJournal(note)){
  note.tags=note.tags.filter(tag=>!/^\d{4}-W\d{2}$/.test(tag)&&tag!==WEEKLY_LOGS[previous?.journalKind]?.tag);
 }
 if(weeklyJournal(note)){
  const format=WEEKLY_LOGS[note.journalKind],week=getWeekKey(note.date);
  note.tags=[...new Set([...note.tags,format.tag,week])];
  if(!note.title||autoWeeklyTitle(note.title))note.title=week+' '+format.label;
 }
 validateInlineReferences(note);
 if(!validate(note))throw new Error('请检查标题、日期、标签或文献链接。');
 return {note,previous};
}

function hasSubstantiveEditorChange(){
 const currentSig=draftSignature(captureEditorDraft());
 if(currentSig===editorBaselineSig)return false;
 if(editing)return true;
 const hasTitle=$('title').value.trim().length>0;
 const hasFiles=draftAttachments.length>0||selectedResourceLinks.size>0;
 const html=getRichHtml();
 const bodyChanged=defaultRecordBody===null||html!==defaultRecordBody;
 const hasText=richPlainText(html).trim().length>0;
 return hasTitle||hasFiles||(bodyChanged&&hasText);
}

async function autoSaveRecord(){
 clearTimeout(autoSaveTimer);
 if(busy||!ready||!editorDialog.open||!editorProfileId||editorProfileId!==appState.activeId||!hasSubstantiveEditorChange())return false;
 const targetProfileId=editorProfileId;
 let built;
 try{
  built=buildEditorNote({allowAutoTitle:true});
 }catch{
  $('saveHint').textContent='完善信息后自动保存';
  return false;
 }
 busy=true;
 try{
  const {note,previous}=built;
  const deletions=(previous?.attachments||[])
   .filter(attachment=>!draftAttachments.some(draft=>draft.id===attachment.id))
   .map(attachment=>fileKey(targetProfileId,attachment.id));
  const writes=[...stagedFiles].map(([id,blob])=>({key:fileKey(targetProfileId,id),blob}));
  await put(note,writes,deletions,{expectedProfileId:targetProfileId});
  editing=note.id;
  editorBaseRev=Number(note?.syncMeta?.rev||editorBaseRev+1);
  rememberLastRecordType(note.type);
  stagedFiles.clear();
  defaultRecordBody=null;
  if(!$('title').value.trim()&&note.title)$('title').value=note.title;
  $('editorTitle').textContent='编辑记录';
  await clearSavedDraft(targetProfileId);
  beginDraftSession();
  editorBaselineSig=draftSignature(captureEditorDraft(targetProfileId));
  if(!editorDialog.open)render();
  else window.__donoteEditorNeedsRender=true;
  const hhmm=new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
  $('saveHint').textContent='✓ 已自动保存 · '+hhmm;
  $('formMessage').textContent='';
  return true;
 }catch(error){
  $('saveHint').textContent=error?.code==='PROFILE_CHANGED'?'用户已切换，自动保存已中止':'自动保存暂缓，可手动点击保存';
  return false;
 }finally{
  busy=false;
 }
}

function scheduleEditorAutoSave(){
 clearTimeout(autoSaveTimer);
 if(!ready||!editorDialog.open||busy||!editorProfileId||editorProfileId!==appState.activeId)return;
 if(!hasSubstantiveEditorChange())return;
 autoSaveTimer=setTimeout(()=>{void autoSaveRecord()},1500);
}

async function saveRecordEditor(event){
 event.preventDefault();
 clearTimeout(autoSaveTimer);
 if(busy)return;
 if(!editorProfileId||editorProfileId!==appState.activeId){
  $('formMessage').textContent='当前用户已切换，已阻止向其他用户保存。请切回原用户恢复草稿。';
  if(editorDialog.open)editorDialog.close();
  editorProfileId=null;
  return;
 }
 const targetProfileId=editorProfileId;
 busy=true;
 $('saveBtn').disabled=true;
 try{
  const {note,previous}=buildEditorNote({allowAutoTitle:true});
  const deletions=(previous?.attachments||[])
   .filter(attachment=>!draftAttachments.some(draft=>draft.id===attachment.id))
   .map(attachment=>fileKey(targetProfileId,attachment.id));
  const writes=[...stagedFiles].map(([id,blob])=>({key:fileKey(targetProfileId,id),blob}));
  await put(note,writes,deletions,{expectedProfileId:targetProfileId});
  rememberLastRecordType(note.type);
  await clearSavedDraft(targetProfileId);
  editorProfileId=null;
  editorDialog.close();
  stagedFiles.clear();
  render();
  toast('记录与附件已保存');
 }catch(error){
  $('formMessage').textContent=error.message;
 }finally{
  busy=false;
  $('saveBtn').disabled=false;
 }
}

async function closeRecordEditor(){
 clearTimeout(autoSaveTimer);
 if(busy)return;
 if(editorProfileId&&editorProfileId===appState.activeId&&hasSubstantiveEditorChange()){
  const saved=await autoSaveRecord();
  if(!saved&&!await flushEditorDraft()){toast('草稿尚未保存，请先保存记录。');return}
 }
 if(!busy&&editorDialog.open)editorDialog.close();
 editorProfileId=null;
 if(window.__donoteEditorNeedsRender){window.__donoteEditorNeedsRender=false;render();}
}

window.handleExternalProfileSwitch=function handleExternalProfileSwitch(prevProfileId,nextProfileId){
 clearTimeout(autoSaveTimer);
 if(!editorDialog.open||!editorProfileId||editorProfileId===nextProfileId)return;
 const originProfileId=editorProfileId||prevProfileId;
 try{
  if(hasSubstantiveEditorChange()){
   const snap=captureEditorDraft(originProfileId);
   writeEmergencyDraftSync(snap);
   if(typeof saveDraftSnapshotNow==='function')void saveDraftSnapshotNow(snap);
  }
 }catch{}
 editorProfileId=null;
 editing=null;
 stagedFiles.clear();
 window.__donoteEditorNeedsRender=false;
 editorDialog.close();
 toast('其他窗口已切换用户，原编辑草稿已暂存至原用户并关闭表单。');
};

$('type').onchange=()=>{
 const type=$('type').value;
 editorTypeFields.set(editorRecordType,{status:$('status').value,journalKind:$('journalKind').value});
 editorFolders.set(folderScope(editorRecordType),$('recordFolder').value);
 updateRecordTypeFields(type,editorTypeFields.get(type));
 setupPlanFields(type,null,{keepValues:planFieldsInitialized});
 if(type==='plan')planFieldsInitialized=true;
 setEditorFolder(type,editorFolders.get(folderScope(type)));
 editorRecordType=type;
 renderEditorTypePills();
 if(defaultRecordBody!==null&&getRichHtml()===defaultRecordBody){
  $('body').value=templates[type];
  loadRichBody(null);
  defaultRecordBody=getRichHtml();
 }else defaultRecordBody=null;
 scheduleEditorAutoSave();
};
$('newBtn').onclick=$('quickStartNewRecord').onclick=()=>openNewWorkspaceRecord();
if($('quickStartImportFiles'))$('quickStartImportFiles').onclick=()=>{if(ensureReady())$('resourceFileInput')?.click()};
if($('quickStartCaptureWeb'))$('quickStartCaptureWeb').onclick=()=>{if(ensureReady())$('captureWebPage')?.click()};
editorDialog.querySelectorAll('[data-close="editor"]').forEach(button=>{
 button.onclick=closeRecordEditor;
});
if($('editorOpenNotesStudioBtn'))$('editorOpenNotesStudioBtn').onclick=async()=>{
 const currentTitle=$('title')?.value?.trim()||'';
 const currentType=$('type')?.value||'paper';
 const currentFolder=$('recordFolder')?.value||'';
 await closeRecordEditor();
 if(editing){void window.DoNoteNotesStudioUI?.openRecord?.(editing);}
 else{void window.DoNoteNotesStudioUI?.createAndOpen?.('blank',{title:currentTitle,type:currentType,folderId:currentFolder});}
};
recordForm.onsubmit=saveRecordEditor;
recordForm.addEventListener('invalid',event=>{
 const details=event.target.closest('details');
 if(details)details.open=true;
},true);
recordForm.addEventListener('input',event=>{
 if(!richEditor.contains(event.target))queueDraft();
 scheduleEditorAutoSave();
});
recordForm.addEventListener('change',()=>{queueDraft();scheduleEditorAutoSave()});
richEditor.addEventListener('input',scheduleEditorAutoSave);
editorDialog.addEventListener('cancel',event=>{
 event.preventDefault();
 event.stopPropagation();
 void closeRecordEditor();
});
