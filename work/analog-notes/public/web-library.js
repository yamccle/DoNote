/**
 * [INPUT]: 读取收藏网页弹窗输入、极速纯正文选项与Schema v2 清单和附件写入结果。
 * [OUTPUT]: 保护已有 HTML、PDF 与标注，提供 canonicalWebArticleUrl、validWebArticle、openLiveWebPage 与网页入库控制器。
 * [POS]: 文献与媒体库的网页离线收藏入口，衔接单进程并发抓取与阅读器打开。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

function canonicalWebArticleUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) {
    throw new Error('请输入有效的公开网页地址。');
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|fbclid|gclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

function validWebArticle(note) {
  const value = note.webArticle;
  if (value === undefined) {
    return !note.attachments?.some(file => file.webRole !== undefined) && note.webAnnotations === undefined && note.webReading === undefined;
  }
  try {
    if (note.type !== 'resource' || !value || canonicalWebArticleUrl(value.url) !== value.url ||
        typeof value.excerpt !== 'string' || value.excerpt.length > 1500 ||
        typeof value.searchText !== 'string' || value.searchText.length > 120000 ||
        typeof value.capturedAt !== 'string' || !Number.isFinite(Date.parse(value.capturedAt))) return false;
    const webFiles = note.attachments.filter(file => file.webRole !== undefined);
    const count=role=>webFiles.filter(a=>a.webRole===role).length;
    if ((note.webAnnotations!==undefined&&!validWebAnnotations(note.webAnnotations))||
        (note.webReading!==undefined&&!validWebReading(note.webReading))) return false;
    if(webFiles.some(a=>['article','snapshot'].includes(a.webRole)&&(a.mime!=='text/html'||a.size>20*1024**2)))return false;
    if(value.schemaVersion===undefined)return webFiles.length===2&&count('article')===1&&count('snapshot')===1;
    const assets=webFiles.filter(a=>a.webRole==='asset'),keys=new Set(assets.map(a=>a.assetKey));
    const stats=value.assetStats;
    return value.schemaVersion===2&&note.attachments[0]?.webRole==='article'&&count('article')===1&&count('snapshot')<=1&&
      count('pdf')<=1&&assets.length<=200&&keys.size===assets.length&&
      webFiles.every(a=>['article','snapshot','asset','pdf'].includes(a.webRole)&&(a.webRole!=='pdf'||a.mime==='application/pdf'))&&
      assets.every(a=>/^image\/(?:png|jpeg|gif|avif|webp|svg\+xml)$/.test(a.mime)&&/^[a-f0-9]{16}$/.test(a.assetKey)&&
        /^[a-f0-9]{64}$/.test(a.sha256)&&a.sha256.startsWith(a.assetKey))&&
      (!value.coverAssetKey||keys.has(value.coverAssetKey))&&['complete','partial','text-only'].includes(value.offlineStatus)&&
      stats?.cached===assets.length&&Number.isSafeInteger(stats.failed)&&stats.failed>=0&&stats.total===stats.cached+stats.failed;
  } catch {
    return false;
  }
}


function webAssetStats(attachments,failed){
 const media=attachments.filter(a=>a.webRole==='asset'),cached=media.length;
 return {assetStats:{total:cached+failed,cached,failed,totalBytes:media.reduce((n,a)=>n+a.size,0)},
  offlineStatus:failed?(cached?'partial':'text-only'):'complete',needsDesktopHydration:failed>0};
}
function webOfflineLabel(meta){
 if(!meta?.assetStats)return '旧版离线网页';
 return meta.offlineStatus==='complete'?'完整离线 · '+meta.assetStats.cached+'图':
  meta.offlineStatus==='text-only'?'仅正文离线':'缺 '+meta.assetStats.failed+' 图';
}
async function storeWebPage(page,profileId,canonical,existing=null){
  const now = new Date().toISOString(), writes = [];
  const attachments = [['article', '网页正文.html', page.contentHtml], ['snapshot', '原网页快照.html', page.snapshotHtml]].map(([webRole, name, html]) => {
    if (typeof html !== 'string' || !html.trim()) throw new Error('网页未能生成离线副本。');
    const blob = new Blob([html], { type: 'text/html' }), id = crypto.randomUUID();
    writes.push({ key: fileKey(profileId, id), blob });
    return { id, name, mime: blob.type, size: blob.size, addedAt: now, webRole };
  });
  for(const {file,blob} of page.media){
    attachments.push(file);writes.push({key:fileKey(profileId,file.id),blob});
  }
  if(page.pdfBlob){
    const id=crypto.randomUUID(),blob=page.pdfBlob.slice(0,page.pdfBlob.size,'application/pdf');
    if(!blob.size||blob.size>MAX_FILE)throw new Error('PDF 为空或超出附件大小限制。');
    attachments.push({id,name:'离线精读版.pdf',mime:blob.type,size:blob.size,addedAt:now,webRole:'pdf'});
    writes.push({key:fileKey(profileId,id),blob});
  }
  if(existing?.webArticle?.schemaVersion===undefined&&existing?.webArticle&&page.pdfBlob){
    // v1 permits exactly two web roles. Keep its original HTML and annotations untouched.
    const {webRole,...file}=attachments.at(-1);
    const pdf={id:crypto.randomUUID(),type:'resource',title:String(existing.title+' · 离线精读版').slice(0,240),
      date:today(),author:existing.author||'',url:canonical,reference:'',body:'',bodyHtml:'',tags:[],pinned:false,
      status:'待读',attachments:[file]};
    if(profileId!==appState.activeId)throw new Error('工作台已切换。');
    return put(assignDefaultFolder(pdf),[writes.at(-1)]);
  }
  const parsed = new DOMParser().parseFromString(page.contentHtml, 'text/html');
  const searchText = parsed.body.textContent.replace(/\s+/g, ' ').trim().slice(0, 120000);
  const title = String(page.title || new URL(canonical).hostname).trim().slice(0, 240) || new URL(canonical).hostname;
  const note = {
    id: crypto.randomUUID(), type: 'resource', title, date: today(),
    author: String(page.byline || '').trim().slice(0, 200),
    url: canonical, reference: '', body: '', bodyHtml: '', tags: [], pinned: false, status: '待读', attachments,
    webArticle: { ...webAssetStats(attachments,page.missingImages),schemaVersion:2,engine:page.engine,coverAssetKey:page.coverAssetKey,publishedAt:page.publishedAt,updatedAt:now,url: canonical, capturedAt: now, excerpt: String(page.excerpt || '').trim().slice(0, 1500), searchText }
  };
  if (!validWebArticle(note)) throw new Error('网页内容超过可保存范围。');
  if(profileId!==appState.activeId)throw new Error('工作台已切换。');
  if(existing?.webArticle){
    const deletions=[];
    await updateWebRecord(existing.id,profileId,current=>{
      if(current.webArticle.url!==canonical||(!page.pdfBlob&&current.attachments[0]?.id!==existing.attachments[0]?.id))
        throw new Error('网页已被更新，请重新打开后再试。');
      if(page.pdfBlob&&current.attachments.some(a=>a.webRole==='pdf'))throw new Error('此网页已有 PDF 精读版，为保留批注未覆盖。');
      // Adding a PDF must never invalidate highlights on the saved HTML.
      if(page.pdfBlob){
        current.attachments.push(attachments.at(-1));writes.splice(0,writes.length-1);
      }else{
        const old=current.attachments.filter(a=>['article','snapshot','asset'].includes(a.webRole));
        deletions.push(...old.map(a=>fileKey(profileId,a.id)));
        current.attachments=attachments.concat(current.attachments.filter(a=>!old.includes(a)));
        current.webArticle={...current.webArticle,...note.webArticle,capturedAt:current.webArticle.capturedAt};
      }
      if(!validWebArticle(current))throw new Error('网页附件结构无效。');
    },writes,deletions);
    return webRecord(existing.id);
  }
  if(existing){
    const live=records.find(n=>n.id===existing.id);
    if(!live||live.type!=='paper'||live.updatedAt!==existing.updatedAt)throw new Error('原笔记已更改，请重新打开。');
    const upgraded={...live,type:'resource',url:canonical,webArticle:note.webArticle,attachments:attachments.concat(live.attachments||[])};
    if(!validWebArticle(upgraded))throw new Error('旧笔记附件无效。');
    return put(upgraded,writes);
  }
  return put(assignDefaultFolder(note), writes);
}
function openLiveWebPage(note) {
  const host = location.origin === 'https://yams-one.example' ? window.chrome?.webview : null;
  if (!host || !note.webArticle) return;
  host.postMessage('open-live-webpage:' + JSON.stringify({ url: note.webArticle.url, recordId: note.id, profileId: appState.activeId,persist:localStorage.getItem('donote-web-login')||'0' }));
}

{
  const host = location.origin === 'https://yams-one.example' ? window.chrome?.webview : null;
  const dialog = $('captureWebDialog'), input = $('captureWebUrl'), submit = $('captureWebSubmit'), message = $('captureWebStatus');
  const fastCheck = $('captureWebFastMode');
  dialog.addEventListener('close',()=>{
    for(const task of pendingWebCaptures.values())if(task.kind==='bundle')task.cancel();
  });
  const fastPrefKey = 'donote-web-capture-fast';
  $('captureWebPage').hidden = !host;
  $('captureWebPage').onclick = () => {
    if (!ensureReady()) return;
    $('captureWebForm').reset();
    if (fastCheck) {
      try { fastCheck.checked = localStorage.getItem(fastPrefKey) === '1'; } catch {}
    }
    message.textContent = '';
    dialog.showModal();
    input.focus();
  };
  fastCheck?.addEventListener('change', () => {
    try { localStorage.setItem(fastPrefKey, fastCheck.checked ? '1' : '0'); } catch {}
  });
  $('captureWebLogin').onclick=()=>{
    try{openLiveWebPage({id:'new',webArticle:{url:canonicalWebArticleUrl(input.value.trim())}})}
    catch{message.textContent='请输入有效的网页地址。'}
  };
  $('captureWebForm').onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const profileId = appState.activeId;
    const fastOnly = !!fastCheck?.checked;
    const startedAt = performance.now();
    submit.disabled = true;
    const statusLine = fastOnly ? '正在极速提取网页正文…' : '正在并发抓取网页正文与配图…';
    message.textContent = statusLine;
    window.DoNoteTasks?.upsert?.('web-capture', {
      kind: 'capture',
      title: '网页离线收藏',
      detail: statusLine,
      percent: 25,
      state: 'running',
      onOpen: () => { if (!dialog.open) dialog.showModal(); }
    });
    try {
      const url = canonicalWebArticleUrl(input.value.trim());
      let saved = records.find(note => note.webArticle?.url === url);
      if (!saved) {
        const page = await captureWebArticle(url, { cacheAssets: !fastOnly,render:$('captureWebRender').checked });
        if (appState.activeId !== profileId || !dialog.open) throw new Error('收藏已取消，请在当前工作台重新操作。');
        const canonical = canonicalWebArticleUrl(page.url || url);
        saved = records.find(note => note.webArticle?.url === canonical);
        if (!saved) {
          saved=await storeWebPage(page,profileId,canonical);
          const sec = ((performance.now() - startedAt) / 1000).toFixed(1);
          toast(
            fastOnly ? '网页正文已极速保存（' + sec + ' 秒）。'
            : page.missingImages ? '网页已保存（' + sec + ' 秒），跳过 ' + page.missingImages + ' 张慢速或外链图片。'
            : '网页正文与快照已完整缓存（' + sec + ' 秒）。'
          );
        }
      }
      dialog.close();
      window.DoNoteTasks?.upsert?.('web-capture', {
        kind: 'capture',
        title: '网页离线收藏',
        detail: '已收藏：' + (saved?.title || url),
        percent: 100,
        state: 'done',
        onOpen: saved ? () => openSavedWebpage(saved) : null
      });
      if (view !== 'resource') switchView('resource'); else render();
      openSavedWebpage(saved);
    } catch (error) {
      window.DoNoteTasks?.upsert?.('web-capture', {
        kind: 'capture',
        title: '网页离线收藏',
        detail: error.message || '网页收藏失败',
        percent: null,
        state: 'error',
        onOpen: null
      });
      if (dialog.open) message.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  };
  host?.addEventListener('message', async event => {
    const data = event.data;
    if(data?.type==='capture-live-ready'){
      try{
        if(data.profileId!==appState.activeId){
          host.postMessage({type:'capture-cleanup',jobId:data.jobId});
          throw new Error('请切回原工作台再采集。');
        }
        const stage=await readWebStage(data),canonical=canonicalWebArticleUrl(stage.url);
        const page=parseCapturedWebArticle(stage.url,stage.html,stage);
        page.pdfBlob=stage.pdfBlob;
        if(data.profileId!==appState.activeId)throw new Error('工作台已切换。');
        const existing=records.find(n=>n.id===data.recordId&&n.webArticle?.url===canonical)||
          records.find(n=>n.webArticle?.url===canonical);
        if(existing&&!page.pdfBlob&&!(await confirmWebReplacement(existing)))return;
        const saved=await storeWebPage(page,data.profileId,canonical,existing);
        dialog.close();render();toast(page.pdfBlob?'已保存 PDF 精读版':'已离线收藏当前页面');
        if(!saved.webArticle){
          const open=()=>openAttachment(saved.attachments[0]);
          if(webReaderSession?.id===existing?.id&&webReaderSession){
            $('reader').addEventListener('close',open,{once:true});$('reader').close();
          }else if(!$('reader').open)open();
        }else if(webReaderSession?.id===saved.id){
          $('reader').addEventListener('close',()=>openSavedWebpage(saved),{once:true});$('reader').close();
        }else if(!$('reader').open)openSavedWebpage(saved);
      }catch(error){toast(error.message)}
      return;
    }
    if (data?.type !== 'yams-one-live-annotation') return;
    if (data.profileId !== appState?.activeId) { toast('请切回打开原网页时的工作台，再保存标注。'); return; }
    try { await addWebArticleAnnotation(data.recordId, { quote: data.quote, note: data.note }); toast('原网页标注已保存到对应收藏。'); }
    catch (error) { toast(error.message); }
  });
}

function confirmWebReplacement(note){
 return window.confirm('用当前页面更新「'+note.title+'」的正文与快照？原有标注会保留，正文变动可能影响定位。');
}
function offerLegacyWebUpgrade(note){
 if(note.type!=='paper'||!note.tags?.includes('网页收藏')||!webCaptureBridge)return;
 const link=note.url||note.body?.match(/https?:\/\/[^\s)]+/)?.[0];
 if(!webCaptureUrl(link))return;
 const button=document.createElement('button');
 button.className='primary';button.textContent='升级为离线 WEB';
 button.onclick=async()=>{
  button.disabled=true;
  window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title:'升级离线网页',detail:'正在升级为离线 WEB…',percent:10,state:'running'});
  try{
   const profileId=appState.activeId,page=await captureWebArticle(link);
   const saved=await storeWebPage(page,profileId,canonicalWebArticleUrl(page.url),note);
   window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title:'升级离线网页',detail:'已升级：'+(saved?.title||note.title),percent:100,state:'done',onOpen:saved?()=>openSavedWebpage(saved):null});
   $('detail').close();render();openSavedWebpage(saved);
  }catch(error){
   window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title:'升级离线网页',detail:error.message||'升级失败',percent:null,state:'error',onOpen:null});
   toast(error.message);
  }
  finally{button.disabled=false}
 };
 $('detailContent').prepend(button);
}
