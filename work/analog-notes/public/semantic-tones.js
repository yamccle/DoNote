/**
 * [INPUT]: 读取附件元数据、记录对象与工作台栏目配置（activeCategory / activeProfile）。
 * [OUTPUT]: 提供全站唯一语义色相判定函数 resolveFileTone / resolveCategoryTone / syncMainSectionTone 及栏目自选色盘常量 CATEGORY_COLOR_PRESETS。
 * [POS]: 连接 core.js、categories.js、library-gallery.js、workspace-navigation.js、reader-tabs.js 与双工作台的轻量纯函数语义层。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

const CATEGORY_COLOR_PRESETS = [
  { id: '', label: '自动默认' },
  { id: 'custom-0', label: '赤陶红' },
  { id: 'custom-1', label: '琥珀金' },
  { id: 'custom-2', label: '森林绿' },
  { id: 'custom-3', label: '海洋青' },
  { id: 'custom-4', label: '经典钴蓝' },
  { id: 'custom-5', label: '学者靛蓝' },
  { id: 'custom-6', label: '紫晶靛' },
  { id: 'custom-7', label: '玫瑰紫' }
];

const VALID_CATEGORY_TONES = new Set([
  'all', 'issue', 'journal', 'study', 'plan', 'resource', 'pinned',
  'custom-0', 'custom-1', 'custom-2', 'custom-3', 'custom-4', 'custom-5', 'custom-6', 'custom-7'
]);

const FILE_TONE_ICONS = {
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  ppt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4m-4 0h8M8 12l2.5-2.5 2 1.8L16 8"/></svg>',
  md: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15V9l2.5 3L12 9v6m4-1.5 1.5 1.5L19 13.5M17.5 9v6"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M8 12h8M8 15.5h8M8 19h5"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><polygon points="10,9 10,15 15,12" fill="currentColor" stroke="none"/></svg>',
  audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg>',
  web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17"/><ellipse cx="12" cy="12" rx="4" ry="9"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v16M12 5C9 3 5 3 2 4v15c4-1 7-1 10 2 3-3 6-3 10-2V4c-3-1-7-1-10 1Z"/></svg>'
};

function stableCategoryHash(id) {
  const s = String(id || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 8;
}

function resolveCategoryTone(type) {
  const id = String(type || 'all');
  const profile = typeof activeProfile === 'function' ? activeProfile() : null;
  const fixedCustom = profile?.navColors?.[id];
  if (fixedCustom && VALID_CATEGORY_TONES.has(fixedCustom)) return fixedCustom;
  const cat = typeof activeCategory === 'function' ? activeCategory(id) : null;
  if (cat?.colorTone && VALID_CATEGORY_TONES.has(cat.colorTone)) return cat.colorTone;
  if (id === 'paper') return 'resource';
  if (['all', 'issue', 'journal', 'study', 'plan', 'resource', 'pinned'].includes(id)) return id;
  return 'custom-' + stableCategoryHash(id);
}

function resolveFileTone(file, note) {
  if (note?.webArticle || file?.webRole === 'article' || file?.webRole === 'snapshot') {
    return { tone: 'web', label: 'WEB', shortLabel: 'WEB', displayLabel: '网页', icon: FILE_TONE_ICONS.web };
  }
  const name = String(file?.name || '');
  const mime = String(file?.mime || '').toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';

  if (ext === 'pdf' || mime === 'application/pdf') {
    return { tone: 'pdf', label: 'PDF', shortLabel: 'PDF', displayLabel: 'PDF', icon: FILE_TONE_ICONS.pdf };
  }
  if (ext === 'pptx' || ext === 'ppt' || mime.includes('presentation') || mime.includes('powerpoint')) {
    const up = ext === 'ppt' ? 'PPT' : 'PPTX';
    return { tone: 'ppt', label: up, shortLabel: 'PPT', displayLabel: up, icon: FILE_TONE_ICONS.ppt };
  }
  if (ext === 'md' || ext === 'markdown' || mime.includes('markdown')) {
    return { tone: 'md', label: 'MD', shortLabel: 'MD', displayLabel: 'MD', icon: FILE_TONE_ICONS.md };
  }
  if (/^(mp4|webm|ogv|ogg|mov|m4v|mkv|avi)$/.test(ext) || mime.startsWith('video/')) {
    return { tone: 'video', label: 'VIDEO', shortLabel: 'MP4', displayLabel: '视频', icon: FILE_TONE_ICONS.video };
  }
  if (/^(mp3|wav|m4a|aac|flac|opus)$/.test(ext) || mime.startsWith('audio/')) {
    return { tone: 'audio', label: 'AUDIO', shortLabel: 'MP3', displayLabel: '音频', icon: FILE_TONE_ICONS.audio };
  }
  if (/^(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(ext) || mime.startsWith('image/')) {
    return { tone: 'image', label: 'IMAGE', shortLabel: 'IMG', displayLabel: ext ? ext.toUpperCase() : '图片', icon: FILE_TONE_ICONS.image };
  }
  if (/^(docx?|txt|rtf|odt)$/.test(ext) || mime.includes('wordprocessingml') || mime === 'application/msword') {
    const up = ext ? ext.toUpperCase() : 'DOC';
    return { tone: 'doc', label: up, shortLabel: 'DOC', displayLabel: up, icon: FILE_TONE_ICONS.doc };
  }
  const fallback = ext ? ext.toUpperCase().slice(0, 6) : (note?.type === 'paper' ? '阅读笔记' : '资料');
  return { tone: 'note', label: ext ? fallback : 'NOTE', shortLabel: ext ? fallback.slice(0, 4) : 'NOTE', displayLabel: fallback, icon: FILE_TONE_ICONS.note };
}

function syncMainSectionTone(viewId) {
  const mainEl = document.querySelector('main');
  if (mainEl) mainEl.dataset.catTone = resolveCategoryTone(viewId || (typeof view !== 'undefined' ? view : 'all'));
}
