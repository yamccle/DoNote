/**
 * [INPUT]: 不可信 SVG、MathML、TeX 和原始图片 Blob
 * [OUTPUT]: 白名单矢量图、本地公式与按最终字节寻址的图片
 * [POS]: 网页采集和离线回读共用的媒体边界
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

'use strict';
const webVectorTags=new Set('svg g path rect circle ellipse line polyline polygon text tspan defs clipPath linearGradient radialGradient stop use symbol title desc'.split(' '));
const webMathTags=new Set('math mrow mi mn mo mtext mspace ms mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd semantics'.split(' '));
const webVectorAttributes=new Set(('viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry d points width height transform opacity fill-opacity stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-dasharray fill-rule clip-rule font-family font-size text-anchor offset gradientUnits gradientTransform').split(' '));
function sanitizeSvg(root,scope=crypto.randomUUID().slice(0,12)){
 const math=root.localName==='math',allowed=math?webMathTags:webVectorTags;
 const ns=math?'http://www.w3.org/1998/Math/MathML':'http://www.w3.org/2000/svg';
 const prefix='wsvg-'+scope+'-';
 let black=true;
 for(const node of [root,...root.querySelectorAll('*')]){
  if(node.namespaceURI!==ns||!allowed.has(node.localName)){node.remove();continue}
  for(const {name,value} of [...node.attributes]){
   node.removeAttribute(name);
   if(math){
    if(['display','mathvariant','stretchy','columnalign','rowspan','columnspan'].includes(name)&&/^[\w -]+$/.test(value))node.setAttribute(name,value);
    continue;
   }
   if(name==='id'&&/^[\w.:-]+$/.test(value))node.id=prefix+value;
   else if(['href','xlink:href'].includes(name)&&node.localName==='use'&&/^#[\w.:-]+$/.test(value))node.setAttribute('href','#'+prefix+value.slice(1));
   else if(['fill','stroke','stop-color','color','clip-path'].includes(name)){
    const ref=/^url\(\s*#([\w.:-]+)\s*\)$/.exec(value);
    if(ref)node.setAttribute(name,'url(#'+prefix+ref[1]+')');
    else if(/^(?:#[\da-f]{3,8}|[a-z]+|rgba?\([\d., %]+\))$/i.test(value)){
     node.setAttribute(name,value);
     if(!/^(?:none|currentColor|black|#000(?:000)?|rgb\(0,0,0\))$/i.test(value.replace(/\s/g,'')))black=false;
    }
   }else if(webVectorAttributes.has(name)&&!/[\\<>{};]|url\s*\(/i.test(value))node.setAttribute(name,value);
  }
 }
 if(!math&&black)root.setAttribute('data-formula-svg','1');
 return root;
}
function webCaptureFormulae(fragment){
 for(const node of fragment.querySelectorAll('script[type^="math/tex"],annotation[encoding="application/x-tex"],[data-formula]')){
  const tex=(node.getAttribute('data-formula')||node.textContent).trim().slice(0,12000);
  if(!tex)continue;
  const span=document.createElement('span');
  span.className='web-katex';span.dataset.tex=tex;span.textContent=tex;
  (node.closest('.katex,math')||node).replaceWith(span);
 }
}
function renderWebFormulae(root,portable=false){
 for(const node of root.querySelectorAll('.web-katex[data-tex]')){
  try{window.katex?.render(node.dataset.tex,node,{trust:false,throwOnError:false,maxExpand:500,maxSize:30,output:portable?'mathml':'htmlAndMathml'})}catch{}
 }
}
function webImagePlan(size,mime,width,height,original){
 if(original||size<=300*1024||!['image/png','image/jpeg'].includes(mime))return null;
 const w=Math.min(1800,width);
 return {width:w,height:Math.max(1,Math.round(height*w/width)),quality:mime==='image/png'?.92:.88};
}
async function webAssetFromBlob(blob,originUrl,original=false){
 let width=0,height=0,formulaSvg=false;
 if(!blob.size||blob.size>8*1024**2||!/^image\/(?:jpeg|png|gif|avif|webp|svg\+xml)$/.test(blob.type))throw new Error('图片格式或大小不支持');
 if(blob.type==='image/svg+xml'){
  const svg=captureTemplate(await blob.text()).content.querySelector('svg');
  if(!svg)throw new Error('SVG 无效');
  sanitizeSvg(svg,'asset');
  formulaSvg=svg.getAttribute('data-formula-svg')==='1';
  svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
  blob=new Blob([svg.outerHTML],{type:blob.type});
 }else{
  const bitmap=await createImageBitmap(blob);
  try{
   width=bitmap.width;height=bitmap.height;
   const plan=webImagePlan(blob.size,blob.type,width,height,original);
   if(plan&&plan.width*plan.height<=40000000){
    const canvas=document.createElement('canvas');
    canvas.width=plan.width;canvas.height=plan.height;
    canvas.getContext('2d').drawImage(bitmap,0,0,plan.width,plan.height);
    const compressed=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',plan.quality));
    if(compressed?.size&&compressed.size<=8*1024**2){blob=compressed;width=plan.width;height=plan.height}
    canvas.width=0;
   }
  }finally{bitmap.close()}
 }
 const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
 const sha256=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
 const assetKey=sha256.slice(0,16),mime=blob.type;
 return {blob,file:{id:crypto.randomUUID(),name:'img-'+assetKey+'.'+mime.split('/')[1].split('+')[0],mime,
  size:blob.size,webRole:'asset',assetKey,sha256,originUrl,width,height,formulaSvg,addedAt:new Date().toISOString()}};
}
async function webPool(items,limit,action){
 let next=0;
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
  while(next<items.length)await action(items[next++]);
 }));
}
