/**
 * [INPUT]: 读取隔离的任务清单和流式二进制、内置 Readability 与安全白名单规则。
 * [OUTPUT]: 仅保留正文或快照引用的资源，提供 safeCapturedHtml、parseCapturedWebArticle 与 captureWebArticle。
 * [POS]: 网页离线收藏净化与解析层，支持单进程预取资源直通与按需补齐缺失配图。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const WEB_CAPTURE_MAX_HTML=100*1024*1024;
const WEB_CAPTURE_IMAGE=/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]{1,327680}$/i;
const WEB_CAPTURE_TAGS=new Set(('a abbr address article aside b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark menu nav ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr').split(' '));
const WEB_CAPTURE_DROP=new Set('audio canvas embed frame frameset iframe input link meta noscript object option script select source style template textarea title track video'.split(' '));

function webCaptureUrl(value,base){
 try{
  const url=new URL(value,base);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
  return url;
 }catch{return null}
}
function captureTemplate(html){
 const template=document.createElement('template');
 template.innerHTML=html;
 return template;
}
function inlineCaptureCss(styles){
 return styles.slice(0,15).join('\n').slice(0,300000).replaceAll('<','\\3c ');
}

function sanitizeCaptureFragment(fragment,{base,assets={},snapshot=false,forParser=false,trustedKeys=true}={}){
 webCaptureFormulae(fragment);
 for(const root of fragment.querySelectorAll('svg,math')){
  if(!root.parentElement?.closest('svg,math'))sanitizeSvg(root);
 }
 for(const node of fragment.querySelectorAll('*')){
  if(!fragment.contains(node))continue;
  if(node.closest('svg,math'))continue;
  const tag=node.localName;
  if(node.namespaceURI!=='http://www.w3.org/1999/xhtml'||WEB_CAPTURE_DROP.has(tag)){
   node.remove();continue;
  }
  if(!WEB_CAPTURE_TAGS.has(tag)){
   node.replaceWith(...node.childNodes);continue;
  }
  const key=trustedKeys&&node.getAttribute('data-web-asset');
  const originalHref=node.getAttribute('href')||'';
  const src=tag==='img'?imageCaptureSource(node,base):'';
  for(const {name,value} of [...node.attributes]){
   const common=['alt','title','lang','dir'].includes(name);
   const layout=(tag==='td'||tag==='th')&&['colspan','rowspan'].includes(name)&&/^\d{1,3}$/.test(value);
   const dimensions=tag==='img'&&['width','height'].includes(name)&&/^\d{1,4}$/.test(value);
   const classes=(snapshot||forParser)&&['class','id'].includes(name);
   const styling=snapshot&&name==='style';
   if(tag==='img'&&trustedKeys&&name==='data-formula-svg'&&value==='1')continue;
   if(tag==='figure'&&name==='data-origin-src'&&webCaptureUrl(value))continue;
   if(tag==='figure'&&(name==='data-alt'||(name==='class'&&value==='web-missing-img')))continue;
   if(tag==='span'&&((name==='data-tex'&&value.length<=12000)||(name==='class'&&value==='web-katex')))continue;
   if(!(common||layout||dimensions||classes||styling))node.removeAttribute(name);
  }
  if(tag==='a'){
   if(originalHref.startsWith('#')&&snapshot)node.setAttribute('href',originalHref);
   if(!snapshot){
    const href=webCaptureUrl(originalHref,base);
    if(originalHref&&href){
     node.setAttribute('href',href.href);node.setAttribute('target','_blank');node.setAttribute('rel','noopener noreferrer');
    }
   }
  }
  if(tag==='img'){
   const file=assets[src];
   if(file?.assetKey||key&&/^[a-f0-9]{16,64}$/.test(key)){
    node.dataset.webAsset=file?.assetKey||key;
    if(file?.formulaSvg)node.dataset.formulaSvg="1";
    if(file?.width){node.width=file.width;node.height=file.height}
   }else if(WEB_CAPTURE_IMAGE.test(src)){
    node.setAttribute('src',src);
   }else{
    const figure=document.createElement('figure');
    figure.className='web-missing-img';
    if(webCaptureUrl(src))figure.dataset.originSrc=src;
    figure.dataset.alt=node.alt||'';
    figure.textContent=node.alt||'图片暂未缓存';
    node.replaceWith(figure);
   }
  }
 }
}
function bestWebSrcset(set){
 return (set||'').split(',').map(s=>s.trim().split(/\s+/)).sort((a,b)=>(parseFloat(b[1])||1)-(parseFloat(a[1])||1))[0][0];
}
function imageCaptureSource(node,base){
 const raw=['data-src','data-actualsrc','data-original','data-lazy-src','data-echo'].map(k=>node.getAttribute(k)).find(Boolean)||
  node.dataset.capturePicture||bestWebSrcset(node.getAttribute('srcset'))||node.getAttribute('src');
 if(!raw)return '';
 if(WEB_CAPTURE_IMAGE.test(raw))return raw;
 const url=webCaptureUrl(raw,base);if(!url)return '';
 url.hash='';return url.href;
}
function prepareWebMedia(fragment){
 for(const image of fragment.querySelectorAll('picture img')){
  image.dataset.capturePicture=bestWebSrcset(image.closest('picture').querySelector('source[srcset]')?.getAttribute('srcset'));
 }
 for(const node of fragment.querySelectorAll('[style]')){
  const src=/background(?:-image)?\s*:[^;]*?url\(\s*['"]?([^'")]+)/i.exec(node.getAttribute('style'))?.[1];
  if(src){
   const img=document.createElement('img');img.setAttribute('src',src);node.prepend(img);
   node.style.removeProperty('background-image');
  }
 }
}
function captureStyles(fragment){
 return [...fragment.querySelectorAll('style')].slice(0,12).map(style=>style.textContent);
}
function snapshotDocument(template,styles,title='网页快照'){
 const policy="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
 return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>'+esc(title)+'</title><style>body{margin:16px;overflow-wrap:anywhere}img{max-width:100%;height:auto}'+inlineCaptureCss(styles)+'</style></head><body>'+template.innerHTML+'</body></html>';
}
function safeCapturedHtml(html,{snapshot=false}={}){
 const value=String(html||'');
 if(value.length>20*1024*1024)throw new Error('保存的网页内容超过可读取范围。');
 const template=captureTemplate(value);
 const styles=snapshot?captureStyles(template.content):[];
 sanitizeCaptureFragment(template.content,{snapshot});
 return snapshot?snapshotDocument(template,styles):template.innerHTML;
}

const pendingWebCaptures=new Map();
const webCaptureBridge=location.origin==='https://yams-one.example'?window.chrome?.webview:null;

function webCaptureStripHash(value){
 const s=String(value||''),h=s.indexOf('#');
 return h>=0?s.slice(0,h):s;
}
webCaptureBridge?.addEventListener('message',event=>{
 const m=event.data,pending=pendingWebCaptures.get(m?.id);
 if(!pending||!['progress','done','error'].includes(m.type))return;
 if(m.type==='progress'){
  const done=Number(m.done)||0,total=Number(m.total)||0;
  const ratio=total>0?Math.max(0,Math.min(1,done/total)):0;
  const percent=Math.round(5+85*ratio);
  const detail=m.phase==='assets'?'正在缓存配图 '+done+'/'+total+' · 失败 '+(Number(m.failed)||0)
   :m.phase==='browser'?(total>1?'正在浏览器渲染并缓存配图（'+percent+'%）…':'正在启动浏览器渲染网页…')
   :'正在读取网页…';
  if($('captureWebDialog')?.open&&$('captureWebStatus'))$('captureWebStatus').textContent=detail;
  window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title:pending.title||'网页离线收藏',detail,state:'running',percent});
  return;
 }
 clearTimeout(pending.timer);pendingWebCaptures.delete(m.id);
 if(m.error){
  window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title:pending.title||'网页离线收藏',detail:m.error||'网页读取失败',percent:null,state:'error',onOpen:null});
  pending.reject(new Error(m.error));
 }else pending.resolve(m);
});
function fetchCaptureData(fields){
 if(!webCaptureBridge)return Promise.reject(new Error('请在 DoNote Windows 桌面版使用网页收藏。'));
 const id=crypto.randomUUID();
 const title=fields.kind==='assets'?'补抓网页配图':'网页离线收藏';
 return new Promise((resolve,reject)=>{
  const cancel=()=>{
   pendingWebCaptures.delete(id);clearTimeout(timer);
   webCaptureBridge.postMessage({type:'capture-cancel',id});
   window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title,detail:'网页读取已取消或超时。',percent:null,state:'error',onOpen:null});
   reject(new Error('网页读取已取消或超时。'));
  };
  const timer=setTimeout(cancel,100000);
  pendingWebCaptures.set(id,{resolve,reject,timer,cancel,kind:fields.kind,title});
  try{webCaptureBridge.postMessage({type:'capture-web-article',id,...fields})}
  catch(error){
   clearTimeout(timer);pendingWebCaptures.delete(id);
   window.DoNoteTasks?.upsert?.('web-capture',{kind:'capture',title,detail:error.message||'网页读取失败',percent:null,state:'error',onOpen:null});
   reject(error);
  }
 });
}
async function readWebStage(result){
 const base='https://capture.yams-one.example/'+result.jobId+'/';
 if(!/^[a-f0-9]{32}$/.test(result.jobId)||result.manifestUrl!==base+'manifest.json')throw new Error('采集清单地址无效');
 const load=async name=>{
  if(!/^[\w-]+\.(?:txt|json|bin|pdf)$/.test(name))throw new Error('采集路径无效');
  const response=await fetch(base+name,{cache:'no-store',credentials:'omit'});
  if(!response.ok)throw new Error('读取临时资源失败');
  return response;
 };
 try{
  const manifest=await (await load('manifest.json')).json();
  let html=manifest.retry?'':await (await load('page.txt')).text();
  const assets=Object.create(null),unique=new Map(),styles=[];
  const original=localStorage.getItem('donote-web-quality')==='original';
  await webPool(manifest.assets,4,async item=>{
   try{
    const response=await load(item.file);
    if(item.kind==='style'){styles.push(await response.text());return}
    const blob=await response.blob();
    const asset=await webAssetFromBlob(blob.slice(0,blob.size,item.mime),webCaptureStripHash(item.url),original);
    const key=asset.file.assetKey;
    if(!unique.has(key))unique.set(key,asset);
    const savedFile=unique.get(key).file;
    assets[item.url]=savedFile;
    assets[webCaptureStripHash(item.url)]=savedFile;
    if(item.currentUrl){
     assets[item.currentUrl]=savedFile;
     assets[webCaptureStripHash(item.currentUrl)]=savedFile;
    }
   }catch{ /* The original node becomes a retryable placeholder. */ }
  });
  if(html.includes('data:image/')){
   const template=captureTemplate(html);
   const inline=new Map();
   for(const node of template.content.querySelectorAll('img[src^="data:image/"]')){
    const src=node.getAttribute('src');
    if(!/^data:image\/(?:jpeg|png|webp|gif|avif);base64,/i.test(src)||src.length>11200000)continue;
    if(!inline.has(src)&&inline.size+unique.size<200)inline.set(src,[]);
    inline.get(src)?.push(node);
   }
   await webPool([...inline],4,async ([src,nodes])=>{
    try{
     const asset=await webAssetFromBlob(await (await fetch(src)).blob(),'',original),key=asset.file.assetKey;
     if(!unique.has(key))unique.set(key,asset);
     const local='https://capture.yams-one.example/'+result.jobId+'/inline-'+key;
     assets[local]=unique.get(key).file;
     for(const node of nodes)node.setAttribute('src',local);
    }catch{}
   });
   html=template.innerHTML;
  }
  const pdfBlob=manifest.pdf?await (await load('reading.pdf')).blob():null;
  return {...manifest,pdfBlob,html,styles,assets,media:[...unique.values()]};
 }finally{webCaptureBridge?.postMessage({type:'capture-cleanup',jobId:result.jobId})}
}
function parseCapturedWebArticle(url,html,{assets={},styles=[],selector,media=[],engine='static'}={}){
 const page=webCaptureUrl(url);
 if(!page||typeof html!=='string'||html.length>WEB_CAPTURE_MAX_HTML)throw new Error('网页内容无效或超出收藏大小。');
 const original=captureTemplate(html),fragment=original.content;
 const meta=name=>fragment.querySelector('meta[name="'+name+'"],meta[property="'+name+'"]')?.content?.trim()||'';
 const text=query=>fragment.querySelector(query)?.textContent.trim()||'';
 const fallbackTitle=text('#activity-name')||meta('og:title')||text('title')||text('h1')||page.hostname;
 const fallbackByline=text('#js_name')||meta('author')||meta('article:author');
 const publishedAt=text('#publish_time')||meta('article:published_time');
 styles=styles.concat(captureStyles(fragment));
 prepareWebMedia(fragment);
 const main=(selector&&fragment.querySelector(selector))||fragment.querySelector('#js_content,#content_views,.Post-RichText,.RichContent-inner,.markdown-body,.article-holder,article,main,[role=main]');
 const input=captureTemplate(main?.innerHTML||original.innerHTML);
 input.content.querySelectorAll('nav,aside,footer,.recommend-box,.recommend-item-box,.article-bar-top,.passport-login-container,.hide-article-box,.advertisement').forEach(n=>n.remove());
 sanitizeCaptureFragment(input.content,{base:page.href,assets,forParser:true,trustedKeys:false});
 let article;
 if(!main){
  const doc=document.implementation.createHTMLDocument(fallbackTitle);
  doc.body.append(input.content.cloneNode(true));
  try{article=new Readability(doc,{charThreshold:180,maxElemsToParse:16000}).parse()}catch{}
 }
 let content=captureTemplate(article?.content||input.innerHTML);
 // Readability may discard all src-less images, MathML and placeholder figures.
 const mediaSelector='img[data-web-asset],figure.web-missing-img,svg,math,.web-katex';
 if(article&&content.content.querySelectorAll(mediaSelector).length<input.content.querySelectorAll(mediaSelector).length)
  content=captureTemplate(input.innerHTML);
 sanitizeCaptureFragment(content.content,{base:page.href,assets});
 if(!content.content.textContent.trim()&&!content.content.querySelector('img,svg,math'))throw new Error('未找到正文，请使用原网页窗口登录并收藏。');
 sanitizeCaptureFragment(fragment,{base:page.href,assets,snapshot:true,trustedKeys:false});
 const title=(article?.title||fallbackTitle).trim().slice(0,180);
 const missingImages=new Set([...content.content.querySelectorAll('.web-missing-img')].map(n=>n.dataset.originSrc||n)).size;
 const used=new Set([content.content,fragment].flatMap(root=>
  [...root.querySelectorAll('img[data-web-asset]')].map(img=>img.dataset.webAsset)));
 media=media.filter(item=>used.has(item.file.assetKey));
 const coverAssetKey=content.content.querySelector('img[data-web-asset]')?.dataset.webAsset;
 return {url:page.href,title,byline:(article?.byline||fallbackByline).trim().slice(0,150),publishedAt,
  excerpt:(article?.excerpt||meta('description')||content.content.textContent.trim()).replace(/\s+/g,' ').trim().slice(0,500),
  contentHtml:content.innerHTML,snapshotHtml:snapshotDocument(original,styles,title),missingImages,coverAssetKey,media,engine};
}
async function captureWebArticle(url,{cacheAssets=true,render=false}={}){
 const page=webCaptureUrl(String(url||'').trim());
 if(!page)throw new Error('请输入完整的 HTTP / HTTPS 网页地址。');
 const stage=await readWebStage(await fetchCaptureData({kind:'bundle',url:page.href,cacheAssets,render}));
 return parseCapturedWebArticle(stage.url,stage.html,stage);
}
