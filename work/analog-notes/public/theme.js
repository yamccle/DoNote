/**
 * [INPUT]: 读取 localStorage 主题模式、界面风格、纸面色板、界面密度、语义色标强度/开关偏好与系统 prefers-color-scheme。
 * [OUTPUT]: 挂载 window.DoNoteAppearance（styles / palettes / colorCodings / applyTheme / applyPalette / applyDensity / applyColorCoding / applySectionColor / applyFileColor）并派发外观变更事件。
 * [POS]: 首屏最先执行的零闪烁外观引导脚本，统一驱动日夜模式、五套内置色板、外置皮肤包 (ext:*)、三档语义色标强度与宿主标题栏同步。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
(function(){
 'use strict';
 if(location.origin==='https://yams-one.example'&&window.chrome?.webview)document.documentElement.classList.add('desktop-host');
 const key='analog-ui-theme',styleKey='donote-ui-style',paletteKey='donote-ui-palette',densityKey='donote-ui-density';
 const codingKey='donote-ui-color-coding',sectionColorKey='donote-ui-section-color',fileColorKey='donote-ui-file-color';
 const system=matchMedia('(prefers-color-scheme: dark)');
 const styles={classic:'经典学术（默认）'};
 const palettes={default:'默认（经典）',warm:'暖灰',mist:'雾蓝',sage:'鼠尾草绿',sand:'柔沙棕'};
 const colorCodings={subtle:'克制微光',balanced:'清晰直觉（默认）',vivid:'高辨识色条'};
 const EXT_RE=/^ext:[a-z0-9][a-z0-9-]{1,39}$/;
 let preference='system';
 try{const stored=localStorage.getItem(key);if(['light','dark','system'].includes(stored))preference=stored}catch{}
 function applyUiStyle(value,remember=false){
  const name='classic';
  document.documentElement.dataset.uiStyle=name;
  if(remember||(value&&value!=='classic'))try{localStorage.setItem(styleKey,name)}catch{}
  window.dispatchEvent(new Event('donote-ui-style-change'));
 }
 function applyPalette(value,remember=false){
  const raw=String(value||'');
  const isExt=EXT_RE.test(raw);
  const name=isExt?raw:(Object.hasOwn(palettes,raw)?raw:'default');
  document.documentElement.dataset.palette=name;
  if(isExt)document.documentElement.dataset.themePack=name.slice(4);
  else delete document.documentElement.dataset.themePack;
  if(remember)try{localStorage.setItem(paletteKey,name)}catch{}
  const select=document.getElementById('desktopPalette');if(select&&Object.hasOwn(palettes,name))select.value=name;
  window.dispatchEvent(new Event('donote-palette-change'));
 }
 function applyDensity(value,remember=false){
  const mode=value==='compact'?'compact':'comfortable';
  document.documentElement.dataset.density=mode;
  if(remember)try{localStorage.setItem(densityKey,mode)}catch{}
  const select=document.getElementById('desktopDensity');if(select)select.value=mode;
  window.dispatchEvent(new Event('donote-density-change'));
 }
 function applyColorCoding(value,remember=false){
  const mode=Object.hasOwn(colorCodings,value)?value:'balanced';
  document.documentElement.dataset.colorCoding=mode;
  if(remember)try{localStorage.setItem(codingKey,mode)}catch{}
  const select=document.getElementById('desktopColorCoding');if(select)select.value=mode;
  window.dispatchEvent(new Event('donote-color-coding-change'));
 }
 function applySectionColor(value,remember=false){
  const on=value===false||value==='off'||value==='false'?'off':'on';
  document.documentElement.dataset.sectionColor=on;
  if(remember)try{localStorage.setItem(sectionColorKey,on)}catch{}
  window.dispatchEvent(new Event('donote-section-color-change'));
 }
 function applyFileColor(value,remember=false){
  const on=value===false||value==='off'||value==='false'?'off':'on';
  document.documentElement.dataset.fileColor=on;
  if(remember)try{localStorage.setItem(fileColorKey,on)}catch{}
  window.dispatchEvent(new Event('donote-file-color-change'));
 }
 function applyTheme(value,remember=false){
  preference=['light','dark','system'].includes(value)?value:'system';
  const theme=preference==='system'?(system.matches?'dark':'light'):preference,root=document.documentElement;
  if(root.dataset.theme!==theme){root.classList.add('theme-fade');clearTimeout(applyTheme.fade);applyTheme.fade=setTimeout(()=>root.classList.remove('theme-fade'),280)}
  root.dataset.themeMode=preference;root.dataset.theme=theme;root.style.colorScheme=theme;
  if(remember)try{localStorage.setItem(key,preference)}catch{}
  document.querySelectorAll('[data-theme-toggle]').forEach(button=>{button.textContent=theme==='dark'?'☾ 夜间':'☀ 白天';button.setAttribute('role','switch');button.setAttribute('aria-checked',String(theme==='dark'));button.setAttribute('aria-label','夜间模式');button.title=theme==='dark'?'切换到白天模式':'切换到夜间模式'});
  const select=document.getElementById('desktopThemeMode');if(select)select.value=preference;
  window.dispatchEvent(new Event('donote-theme-change'));
 }
 let uiStyle='classic';try{uiStyle=localStorage.getItem(styleKey)||uiStyle}catch{}applyUiStyle(uiStyle);
 let palette='default';try{palette=localStorage.getItem(paletteKey)||palette}catch{}applyPalette(palette);
 let density='comfortable';try{density=localStorage.getItem(densityKey)||density}catch{}applyDensity(density);
 let coding='balanced';try{coding=localStorage.getItem(codingKey)||coding}catch{}applyColorCoding(coding);
 let secCol='on';try{secCol=localStorage.getItem(sectionColorKey)||secCol}catch{}applySectionColor(secCol);
 let fileCol='on';try{fileCol=localStorage.getItem(fileColorKey)||fileCol}catch{}applyFileColor(fileCol);
 window.DoNoteAppearance={styles,palettes,colorCodings,applyUiStyle,applyPalette,applyDensity,applyColorCoding,applySectionColor,applyFileColor,applyTheme};
 applyTheme(preference);
 document.addEventListener('DOMContentLoaded',()=>{
  applyTheme(preference);
  applyUiStyle(document.documentElement.dataset.uiStyle);
  applyDensity(document.documentElement.dataset.density);
  applyColorCoding(document.documentElement.dataset.colorCoding);
  applySectionColor(document.documentElement.dataset.sectionColor);
  applyFileColor(document.documentElement.dataset.fileColor);
 },{once:true});
 document.addEventListener('click',e=>{if(e.target.closest('[data-theme-toggle]'))applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark',true)});
 system.addEventListener('change',()=>{if(preference==='system')applyTheme('system')});
 window.addEventListener('storage',e=>{
  if(e.key===key)applyTheme(e.newValue);
  if(e.key===styleKey)applyUiStyle(e.newValue);
  if(e.key===paletteKey)applyPalette(e.newValue);
  if(e.key===densityKey)applyDensity(e.newValue);
  if(e.key===codingKey)applyColorCoding(e.newValue);
  if(e.key===sectionColorKey)applySectionColor(e.newValue);
  if(e.key===fileColorKey)applyFileColor(e.newValue);
 });
})();
