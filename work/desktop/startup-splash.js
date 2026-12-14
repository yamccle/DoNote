/**
 * [INPUT]: 读取桌面启动消息、签名字形、当前主题与本地保存的开场动画风格偏好。
 * [OUTPUT]: 实时绘制经典及三款圣诞节手写体 DoNote 签名开场动画，挂载 window.DoNoteStartupSplash 供设置中心切换与即时预览，并通知宿主恢复标题栏。
 * [POS]: 桌面开场控制器，负责运笔、光迹、圣诞雪花星芒氛围与退出。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';
{
 const host=location.origin==='https://yams-one.example'&&window.chrome?.webview;
 const STYLE_KEY='donote-startup-splash-style';
 const brushStart=90;
 const markWidth=1000;
 const markHeight=326;
 const sceneWidth=1140;
 const sceneHeight=480;

 const STYLES={
  classic:{
   id:'classic',label:'经典运笔签名（原版）',duration:2540,festive:false,
   subtitle:'',
   inkLight:['#10324d','#10324d','#46494b','#94703f'],
   inkDark:['#a9c4e4','#a9c0dd','#c5b9b0','#e8c187'],
   goldLight:'#ae7937',goldDark:'#eac18b'
  },
  'christmas-study':{
   id:'christmas-study',label:'圣诞冬夜 · 雪落书窗（松绿暖金）',duration:2860,festive:true,
   subtitle:'雪 落 书 窗  ·  万 象 成 脉',
   inkLight:['#1b4d3e','#246352','#9e7335','#8f333e'],
   inkDark:['#7fd1b4','#a8e0c9','#e9c383','#eb939e'],
   goldLight:'#b88235',goldDark:'#f2cc8f',
   snowLight:'rgba(76, 114, 108, 0.42)',snowDark:'rgba(235, 246, 244, 0.72)',
   bokehLight:['rgba(210,162,86,0.16)','rgba(46,120,96,0.12)'],
   bokehDark:['rgba(242,204,143,0.14)','rgba(110,204,172,0.10)'],
   subLight:'#526b62',subDark:'#c9d9d2'
  },
  'christmas-warm':{
   id:'christmas-warm',label:'圣诞安暖 · 初雪如约（酒红暖金）',duration:2860,festive:true,
   subtitle:'初 雪 如 约  ·  圣 诞 快 乐',
   inkLight:['#7d2633','#9e3440','#b87f34','#8c622b'],
   inkDark:['#f09aa6','#e8b384','#f3d194','#f7e1b5'],
   goldLight:'#c08230',goldDark:'#f5cf86',
   snowLight:'rgba(146, 86, 78, 0.34)',snowDark:'rgba(255, 242, 232, 0.72)',
   bokehLight:['rgba(222,154,84,0.18)','rgba(176,66,78,0.11)'],
   bokehDark:['rgba(245,198,118,0.15)','rgba(228,116,128,0.11)'],
   subLight:'#7a4b49',subDark:'#e5c9be'
  },
  'christmas-editorial':{
   id:'christmas-editorial',label:'圣诞极简 · Winter Edition（冰蓝银雪）',duration:2860,festive:true,
   subtitle:'MERRY CHRISTMAS  ·  WINTER EDITION',
   inkLight:['#1f3f6e','#365cc6','#587db8','#a98245'],
   inkDark:['#8cb4f5','#b4cffc','#d2dff5','#ebd09a'],
   goldLight:'#b38742',goldDark:'#efd296',
   snowLight:'rgba(74, 108, 166, 0.38)',snowDark:'rgba(226, 238, 255, 0.78)',
   bokehLight:['rgba(84,132,214,0.14)','rgba(214,174,104,0.14)'],
   bokehDark:['rgba(130,178,250,0.14)','rgba(239,210,150,0.12)'],
   subLight:'#4e6385',subDark:'#c4d3ea'
  }
 };

 function getStyle(){
  try{
   const saved=localStorage.getItem(STYLE_KEY)||'classic';
   return STYLES[saved]?saved:'classic';
  }catch{return 'classic';}
 }

 function setStyle(id){
  const next=STYLES[id]?id:'classic';
  try{localStorage.setItem(STYLE_KEY,next);}catch{}
  return next;
 }

 function stroke(from,to,width,origin,...segments){
  const path=new Path2D();
  const points=[{x:origin[0],y:origin[1],length:0}];
  path.moveTo(...origin);
  for(const [ax,ay,bx,by,cx,cy] of segments){
   path.bezierCurveTo(ax,ay,bx,by,cx,cy);
   const start=points.at(-1);
   for(let n=1;n<=40;n++){
    const t=n/40,u=1-t;
    const x=u*u*u*start.x+3*u*u*t*ax+3*u*t*t*bx+t*t*t*cx;
    const y=u*u*u*start.y+3*u*u*t*ay+3*u*t*t*by+t*t*t*cy;
    const prev=points.at(-1);
    points.push({x,y,length:prev.length+Math.hypot(x-prev.x,y-prev.y)});
   }
  }
  return {from,to,width,path,points,length:points.at(-1).length};
 }

 const clamp=v=>Math.min(1,Math.max(0,v));
 const smooth=v=>v*v*(3-2*v);
 const ease=v=>v+.12*Math.sin(Math.PI*v);
 const progress=(time,{from,to})=>ease(clamp((time-from)/(to-from)));

 function pointOn(line,distance){
  let low=0,high=line.points.length-1;
  while(high-low>1){
   const mid=(low+high)>>1;
   if(line.points[mid].length<distance)low=mid;
   else high=mid;
  }
  const a=line.points[low],b=line.points[high];
  const amount=clamp((distance-a.length)/(b.length-a.length||1));
  return {x:a.x+(b.x-a.x)*amount,y:a.y+(b.y-a.y)*amount};
 }

 function drawStroke(ctx,line,start,end){
  ctx.lineWidth=line.width;
  ctx.setLineDash([end-start,line.length+1]);
  ctx.lineDashOffset=-start;
  ctx.stroke(line.path);
 }

 function drawStar(ctx,x,y,size,alpha,color){
  if(alpha<=0.01||size<=0.5)return;
  ctx.save();
  ctx.translate(x,y);
  ctx.globalAlpha=alpha*0.42;
  const halo=ctx.createRadialGradient(0,0,0,0,0,size*1.85);
  halo.addColorStop(0,color);
  halo.addColorStop(1,'rgba(255,255,255,0)');
  ctx.fillStyle=halo;
  ctx.beginPath();
  ctx.arc(0,0,size*1.85,0,Math.PI*2);
  ctx.fill();
  ctx.globalAlpha=alpha;
  ctx.fillStyle=color;
  ctx.beginPath();
  const inner=size*0.24;
  for(let i=0;i<8;i++){
   const ang=i*Math.PI/4;
   const r=i%2===0?size:inner;
   const px=Math.cos(ang)*r,py=Math.sin(ang)*r;
   if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
 }

 function drawSnowflake(ctx,x,y,r,rot){
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(rot);
  ctx.lineWidth=Math.max(0.8,r*0.22);
  ctx.beginPath();
  for(let i=0;i<3;i++){
   const a=i*Math.PI/3;
   ctx.moveTo(-Math.cos(a)*r,-Math.sin(a)*r);
   ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);
  }
  ctx.stroke();
  ctx.restore();
 }

 function createPainter(ctx,wordmark,styleId){
  const cfg=STYLES[styleId]||STYLES.classic;
  const outline=new Path2D(wordmark.outline);
  const strokes=[
   stroke(0,210,64,[201,70],[182,107,155,172,128,262]),
   stroke(140,585,66,[22,142],[0,139,-12,119,30,93],[100,43,229,14,293,54],
    [347,77,349,113,316,154],[258,230,126,296,62,310],[37,315,34,303,45,296]),
   stroke(500,725,60,[365,166],[404,151,421,176,401,203],[381,235,345,260,331,246],
    [316,231,341,194,365,166]),
   stroke(673,1046,73,[433,253],[453,195,477,130,514,65],[533,120,547,205,568,257],
    [592,180,636,56,679,8]),
   stroke(922,1166,58,[667,159],[696,137,733,143,718,178],[711,204,677,239,649,244],
    [615,252,640,187,667,159]),
   stroke(1070,1334,58,[850,28],[824,59,759,172,765,217],[764,256,790,252,849,209]),
   stroke(1197,1420,56,[831,208],[870,205,953,145,934,135],[906,111,853,161,847,212],
    [840,249,889,250,978,225]),
   stroke(1320,1480,45,[719,123],[787,109,877,72,997,60])
  ];
  const flourish=stroke(1480,1940,2.3,[-21,268],
   [90,351,273,343,437,310],[671,262,918,289,1017,173]);
  const particles=Array.from({length:cfg.festive?52:38},(_,i)=>{
   const offset=(i+.65)/(cfg.festive?53:39);
   const origin=pointOn(flourish,flourish.length*ease(offset));
   const phase=i*2.39996;
   return {origin,born:flourish.from+(flourish.to-flourish.from)*offset,
    x:Math.cos(phase)*(12+i%6*4),y:Math.sin(phase)*(14+i%5*6),
    radius:1.1+(i%5)*.38,life:240+(i%7)*38};
  });
  const flakes=cfg.festive?Array.from({length:44},(_,i)=>({
   x:((i*97.3)%sceneWidth),
   y:((i*53.7)%sceneHeight)-40,
   r:1.5+(i%5)*0.85,
   vy:24+(i%6)*8,
   amp:10+(i%4)*5,
   freq:0.0014+(i%5)*0.00028,
   phase:i*1.7,
   crystal:i%4===0,
   alpha:0.35+(i%5)*0.13
  })):[];
  const bokehs=cfg.festive?Array.from({length:9},(_,i)=>({
   x:110+((i*139)%920),
   y:70+((i*97)%330),
   r:38+(i%4)*24,
   tone:i%2,
   phase:i*1.1
  })):[];

  let palette,ink;
  return (canvas,time)=>{
   const sx=canvas.width/sceneWidth,sy=canvas.height/sceneHeight;
   ctx.setTransform(sx,0,0,sy,0,0);
   ctx.clearRect(0,0,sceneWidth,sceneHeight);
   const dark=document.documentElement.dataset.theme==='dark';
   const sec=time/1000;

   if(cfg.festive){
    const bColors=dark?cfg.bokehDark:cfg.bokehLight;
    for(const bk of bokehs){
     const bx=bk.x+Math.sin(sec*0.7+bk.phase)*10;
     const by=bk.y+Math.cos(sec*0.6+bk.phase)*8;
     const g=ctx.createRadialGradient(bx,by,0,bx,by,bk.r);
     g.addColorStop(0,bColors[bk.tone]);
     g.addColorStop(1,'rgba(255,255,255,0)');
     ctx.fillStyle=g;
     ctx.beginPath();
     ctx.arc(bx,by,bk.r,0,Math.PI*2);
     ctx.fill();
    }
    const snowCol=dark?cfg.snowDark:cfg.snowLight;
    ctx.fillStyle=snowCol;
    ctx.strokeStyle=snowCol;
    const snowIn=smooth(clamp(time/420));
    for(const fl of flakes){
     const fy=(fl.y+sec*fl.vy)%(sceneHeight+40)-20;
     const fx=fl.x+Math.sin(time*fl.freq+fl.phase)*fl.amp;
     ctx.globalAlpha=fl.alpha*snowIn;
     if(fl.crystal)drawSnowflake(ctx,fx,fy,fl.r*1.7,sec*0.5+fl.phase);
     else{ctx.beginPath();ctx.arc(fx,fy,fl.r,0,Math.PI*2);ctx.fill();}
    }
    ctx.globalAlpha=1;
   }

   ctx.save();
   ctx.translate((sceneWidth-markWidth)/2,cfg.festive?50:(sceneHeight-markHeight)/2);
   if(dark!==palette||!ink){
    palette=dark;
    const stops=dark?cfg.inkDark:cfg.inkLight;
    ink=ctx.createLinearGradient(0,0,markWidth,0);
    ink.addColorStop(0,stops[0]);
    ink.addColorStop(.48,stops[1]);
    ink.addColorStop(.74,stops[2]);
    ink.addColorStop(1,stops[3]);
   }
   const elapsed=Math.max(0,time-brushStart);
   const finalInk=smooth(clamp((elapsed-1400)/195));
   ctx.lineCap='round';
   ctx.lineJoin='round';
   ctx.save();
   ctx.scale(markWidth/wordmark.width,markHeight/wordmark.height);
   ctx.clip(outline,'evenodd');
   ctx.scale(wordmark.width/markWidth,wordmark.height/markHeight);
   ctx.strokeStyle=ink;
   ctx.fillStyle=ink;
   let tip,tipOpacity;
   if(finalInk<1){
    for(const line of strokes){
     const amount=progress(elapsed,line);
     if(amount<=0)continue;
     const end=amount*line.length;
     drawStroke(ctx,line,0,end);
     if(amount<1){
      tip=pointOn(line,end);
      tipOpacity=smooth(clamp(Math.min(amount/.14,(1-amount)/.16)));
     }
    }
   }
   ctx.globalAlpha=finalInk;
   ctx.fillRect(-1,-1,markWidth+2,markHeight+2);
   ctx.restore();

   const flight=progress(elapsed,flourish);
   const gold=dark?cfg.goldDark:cfg.goldLight;
   if(flight>0&&elapsed<2320){
    const end=flight*flourish.length;
    ctx.strokeStyle=gold;
    ctx.globalAlpha=(dark?.60:.48)*(1-smooth(clamp((elapsed-1960)/360)));
    drawStroke(ctx,flourish,Math.max(0,end-380),end);
    if(flight<1){
     tip=pointOn(flourish,end);
     tipOpacity=smooth(clamp(Math.min(flight/.1,(1-flight)/.13)));
    }
   }
   for(const mote of particles){
    const age=(elapsed-mote.born)/mote.life;
    if(age<=0||age>=1)continue;
    ctx.globalAlpha=.78*Math.sin(Math.PI*age)*(1-age);
    ctx.fillStyle=gold;
    ctx.beginPath();
    ctx.arc(mote.origin.x+mote.x*age,mote.origin.y+mote.y*age,mote.radius,0,Math.PI*2);
    ctx.fill();
   }
   if(tip&&tipOpacity>0){
    ctx.globalAlpha=.92*tipOpacity;
    const glow=ctx.createRadialGradient(tip.x,tip.y,0,tip.x,tip.y,17);
    glow.addColorStop(0,dark?'#fff6dc':'#fff8e4');
    glow.addColorStop(.25,dark?'#ffda9cc4':'#ca8b43b8');
    glow.addColorStop(1,'#d4a65c00');
    ctx.fillStyle=glow;
    ctx.fillRect(tip.x-17,tip.y-17,34,34);
   }

   if(cfg.festive){
    const starIn=smooth(clamp((elapsed-1360)/340));
    const twinkle=0.88+0.12*Math.sin(elapsed*0.012);
    drawStar(ctx,978,34,15*starIn*twinkle,starIn,gold);
    drawStar(ctx,942,16,6.5*starIn,starIn*0.72,gold);
    if(cfg.subtitle){
     const subIn=smooth(clamp((elapsed-1480)/380));
     if(subIn>0.01){
      ctx.globalAlpha=subIn*0.9;
      ctx.fillStyle=dark?cfg.subDark:cfg.subLight;
      ctx.font='600 18px "Inter","Segoe UI Variable Text","Microsoft YaHei UI","PingFang SC",sans-serif';
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText(cfg.subtitle,markWidth/2,368+(1-subIn)*8);
     }
    }
   }
   ctx.restore();
   ctx.globalAlpha=1;
  };
 }

 function playSplash(options={}){
  const isPreview=Boolean(options.preview);
  const styleId=STYLES[options.styleId]?options.styleId:getStyle();
  const cfg=STYLES[styleId]||STYLES.classic;
  if(document.querySelector('.startup-splash'))return;
  if((!isPreview&&matchMedia('(prefers-reduced-motion: reduce)').matches)||typeof startupWordmark==='undefined'){
   if(!isPreview&&host)host.postMessage('startup-splash-exit');
   return;
  }
  const overlay=document.createElement('dialog');
  overlay.className='startup-splash';
  overlay.dataset.splashStyle=cfg.id;
  overlay.setAttribute('aria-label','开场动画');
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  const ctx=canvas.getContext('2d');
  if(!ctx){
   if(!isPreview&&host)host.postMessage('startup-splash-exit');
   return;
  }
  const draw=createPainter(ctx,startupWordmark,cfg.id);
  overlay.append(canvas);
  if(isPreview){
   const hint=document.createElement('span');
   hint.className='startup-splash-hint';
   hint.textContent=cfg.label+' · 点击任意处提前结束预览';
   overlay.append(hint);
   overlay.addEventListener('click',()=>overlay.close());
  }
  document.body.append(overlay);
  overlay.showModal();
  if(!isPreview&&host)host.postMessage('startup-splash-enter');

  let dirty=true;
  const resize=new ResizeObserver(()=>{dirty=true;});
  resize.observe(canvas);
  const start=performance.now();
  const dur=cfg.duration;
  const fadeAt=dur-340;
  const watchdog=setTimeout(()=>overlay.close(),dur+320);
  let frame;
  overlay.addEventListener('close',()=>{
   clearTimeout(watchdog);
   cancelAnimationFrame(frame);
   resize.disconnect();
   overlay.remove();
   if(!isPreview&&host)host.postMessage('startup-splash-exit');
  },{once:true});
  function animate(now){
   if(!overlay.open)return;
   const elapsed=now-start;
   if(elapsed>=dur){overlay.close();return;}
   if(dirty){
    const ratio=window.devicePixelRatio||1;
    canvas.width=Math.max(1,Math.round(canvas.clientWidth*ratio));
    canvas.height=Math.max(1,Math.round(canvas.clientHeight*ratio));
    dirty=false;
   }
   draw(canvas,elapsed);
   if(elapsed>fadeAt)canvas.style.opacity=String(1-smooth(clamp((elapsed-fadeAt)/(dur-fadeAt))));
   frame=requestAnimationFrame(animate);
  }
  frame=requestAnimationFrame(animate);
 }

 if(host)host.addEventListener('message',event=>{
  if(event.data?.type!=='yams-one-startup')return;
  playSplash({preview:false,styleId:getStyle()});
 });

 window.DoNoteStartupSplash={
  getStyle,
  setStyle,
  preview(styleId){playSplash({preview:true,styleId:styleId||getStyle()});},
  registerExternalStyle(id,cfg){
   if(!id||!cfg||Object.hasOwn(STYLES,id))return false;
   STYLES[id]={
    id,
    label:String(cfg.label||id),
    duration:Math.max(1800,Math.min(4000,Number(cfg.duration)||2720)),
    festive:cfg.festive!==false,
    subtitle:String(cfg.subtitle||''),
    inkLight:Array.isArray(cfg.inkLight)&&cfg.inkLight.length>=4?cfg.inkLight:STYLES.classic.inkLight,
    inkDark:Array.isArray(cfg.inkDark)&&cfg.inkDark.length>=4?cfg.inkDark:STYLES.classic.inkDark,
    goldLight:String(cfg.goldLight||'#d4a64a'),
    goldDark:String(cfg.goldDark||'#dfb866'),
    snowLight:String(cfg.snowLight||'rgba(212, 166, 74, 0.44)'),
    snowDark:String(cfg.snowDark||'rgba(223, 184, 102, 0.70)'),
    bokehLight:Array.isArray(cfg.bokehLight)&&cfg.bokehLight.length>=2?cfg.bokehLight:['rgba(212,166,74,0.18)','rgba(197,83,66,0.10)'],
    bokehDark:Array.isArray(cfg.bokehDark)&&cfg.bokehDark.length>=2?cfg.bokehDark:['rgba(223,184,102,0.16)','rgba(87,196,179,0.12)'],
    subLight:String(cfg.subLight||'#6b492c'),
    subDark:String(cfg.subDark||'#dfb866'),
    external:true
   };
   const sel=document.getElementById('desktopSplashStyle');
   if(sel&&!sel.querySelector('option[value="'+CSS.escape(id)+'"]')){
    const opt=document.createElement('option');opt.value=id;opt.textContent=STYLES[id].label;opt.dataset.externalSplash='1';sel.append(opt);
   }
   return true;
  },
  unregisterExternalStyle(id){
   if(!id||!STYLES[id]?.external)return;
   delete STYLES[id];
   const sel=document.getElementById('desktopSplashStyle');
   const opt=sel?.querySelector('option[value="'+CSS.escape(id)+'"][data-external-splash]');
   if(opt)opt.remove();
  },
  get options(){return Object.values(STYLES).map(({id,label})=>({id,label}));}
 };
}
