/**
 * [INPUT]: 读取 localStorage 主题模式、界面风格、纸面色板、界面密度偏好与系统 prefers-color-scheme 媒体查询。
 * [OUTPUT]: 挂载 window.DoNoteAppearance（styles / palettes / applyUiStyle / applyPalette / applyDensity / applyTheme）并派发外观变更事件。
 * [POS]: 首屏最先执行的零闪烁外观引导脚本，统一驱动日夜模式、经典学术/空间工作台界面风格、五套内置色板、外置皮肤包 (ext:*)、舒适/紧凑密度与宿主标题栏同步。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
(function(){
 'use strict';
 if(location.origin==='https://yams-one.example'&&window.chrome?.webview)document.documentElement.classList.add('desktop-host');
 const key='analog-ui-theme',styleKey='donote-ui-style',paletteKey='donote-ui-palette',densityKey='donote-ui-density',system=matchMedia('(prefers-color-scheme: dark)');
 const styles={classic:'经典学术（默认）',spatial:'新一代空间工作台（多标签 · 分屏 · Bento · 液态玻璃）'};
 const palettes={default:'默认（经典）',warm:'暖灰',mist:'雾蓝',sage:'鼠尾草绿',sand:'柔沙棕'};
 const EXT_RE=/^ext:[a-z0-9][a-z0-9-]{1,39}$/;
 let preference='system';
 try{const stored=localStorage.getItem(key);if(['light','dark','system'].includes(stored))preference=stored}catch{}
 function applyUiStyle(value,remember=false){
  const name=Object.hasOwn(styles,value)?value:'classic';
  document.documentElement.dataset.uiStyle=name;
  if(remember||(value&&!Object.hasOwn(styles,value)))try{localStorage.setItem(styleKey,name)}catch{}
  const select=document.getElementById('desktopUiStyle');if(select)select.value=name;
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
 window.DoNoteAppearance={styles,palettes,applyUiStyle,applyPalette,applyDensity,applyTheme};
 applyTheme(preference);
 document.addEventListener('DOMContentLoaded',()=>{applyTheme(preference);applyUiStyle(document.documentElement.dataset.uiStyle);applyDensity(document.documentElement.dataset.density)},{once:true});
 document.addEventListener('click',e=>{if(e.target.closest('[data-theme-toggle]'))applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark',true)});
 system.addEventListener('change',()=>{if(preference==='system')applyTheme('system')});
 window.addEventListener('storage',e=>{if(e.key===key)applyTheme(e.newValue);if(e.key===styleKey)applyUiStyle(e.newValue);if(e.key===paletteKey)applyPalette(e.newValue);if(e.key===densityKey)applyDensity(e.newValue)});
})();
