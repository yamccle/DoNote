/**
 * [INPUT]: 接收 #researchStudioDialog 节点、剪贴板/拖拽/文件选择图片事件与 localStorage 布局偏好。
 * [OUTPUT]: 挂载 window.DoNoteStudioComposer，提供默认全屏切换、左右双侧丝滑拖拽分栏器、多图粘贴/拖拽/点选上传与高清预览灯箱。
 * [POS]: 课题研究工坊布局分栏与多模态图片输入控制器，与主会话编排按单一职责解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const LAYOUT_KEY = 'donote-studio-layout-v1';
  const MAX_IMAGES = 8;
  const MAX_EDGE = 1680;
  let lightboxDialog = null;

  function readLayoutPref() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}');
      return {
        fullscreen: parsed.fullscreen !== false,
        leftW: Math.min(640, Math.max(230, Number(parsed.leftW) || 360)),
        rightW: Math.min(680, Math.max(300, Number(parsed.rightW) || 410))
      };
    } catch {
      return { fullscreen: true, leftW: 360, rightW: 410 };
    }
  }

  function saveLayoutPref(pref) {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(pref)); } catch {}
  }

  function openImageLightbox(src, caption = '') {
    if (!lightboxDialog) {
      lightboxDialog = document.createElement('dialog');
      lightboxDialog.className = 'studio-img-lightbox';
      lightboxDialog.innerHTML = `
        <div class="studio-lightbox-bar">
          <span class="studio-lightbox-title"></span>
          <button type="button" class="icon-button" aria-label="关闭预览">✕</button>
        </div>
        <div class="studio-lightbox-body"><img alt="放大预览"></div>`;
      lightboxDialog.querySelector('button').onclick = () => lightboxDialog.close();
      lightboxDialog.onclick = event => { if (event.target === lightboxDialog) lightboxDialog.close(); };
      document.body.append(lightboxDialog);
    }
    lightboxDialog.querySelector('.studio-lightbox-title').textContent = caption || '图片预览';
    lightboxDialog.querySelector('img').src = src;
    if (!lightboxDialog.open) lightboxDialog.showModal();
  }

  function installLayoutAndSplitters(dialog) {
    const pref = readLayoutPref();
    const grid = dialog.querySelector('#studioGrid');
    const fsBtn = dialog.querySelector('#studioFullscreenBtn');
    const leftSplit = dialog.querySelector('#studioSplitterLeft');
    const rightSplit = dialog.querySelector('#studioSplitterRight');

    const applyVars = () => {
      dialog.classList.toggle('is-fullscreen', pref.fullscreen);
      if (fsBtn) {
        fsBtn.textContent = pref.fullscreen ? '窗口化' : '全屏';
        fsBtn.setAttribute('aria-pressed', String(pref.fullscreen));
      }
      grid.style.setProperty('--studio-left-w', `${pref.leftW}px`);
      grid.style.setProperty('--studio-right-w', `${pref.rightW}px`);
    };
    applyVars();

    if (fsBtn) {
      fsBtn.onclick = () => {
        pref.fullscreen = !pref.fullscreen;
        applyVars();
        saveLayoutPref(pref);
      };
    }

    const bindSplitter = (splitter, side) => {
      if (!splitter) return;
      splitter.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        splitter.setPointerCapture(event.pointerId);
        splitter.classList.add('is-dragging');
        dialog.classList.add('is-resizing');
        const startX = event.clientX;
        const startVal = side === 'left' ? pref.leftW : pref.rightW;
        const totalW = grid.getBoundingClientRect().width || window.innerWidth;

        const onMove = moveEvt => {
          const dx = moveEvt.clientX - startX;
          if (side === 'left') {
            const otherW = grid.classList.contains('hide-right') ? 0 : pref.rightW;
            const maxAllowed = Math.min(640, Math.max(250, totalW - otherW - 360));
            pref.leftW = Math.round(Math.min(maxAllowed, Math.max(230, startVal + dx)));
          } else {
            const otherW = grid.classList.contains('hide-left') ? 0 : pref.leftW;
            const maxAllowed = Math.min(680, Math.max(320, totalW - otherW - 360));
            pref.rightW = Math.round(Math.min(maxAllowed, Math.max(300, startVal - dx)));
          }
          applyVars();
        };

        const onUp = () => {
          splitter.classList.remove('is-dragging');
          dialog.classList.remove('is-resizing');
          splitter.removeEventListener('pointermove', onMove);
          splitter.removeEventListener('pointerup', onUp);
          splitter.removeEventListener('pointercancel', onUp);
          saveLayoutPref(pref);
        };

        splitter.addEventListener('pointermove', onMove);
        splitter.addEventListener('pointerup', onUp);
        splitter.addEventListener('pointercancel', onUp);
      });

      splitter.addEventListener('dblclick', () => {
        if (side === 'left') pref.leftW = 360;
        else pref.rightW = 410;
        applyVars();
        saveLayoutPref(pref);
      });
    };

    bindSplitter(leftSplit, 'left');
    bindSplitter(rightSplit, 'right');
  }

  function normalizeImageBlob(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width || 1;
          const h = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
          const cw = Math.max(1, Math.round(w * scale));
          const ch = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          const keepPng = file.type === 'image/png' && file.size <= 680 * 1024 && scale === 1;
          const dataUrl = keepPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
          resolve({
            id: crypto.randomUUID(),
            name: file.name || '截图.png',
            dataUrl,
            width: cw,
            height: ch
          });
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('无法解析所选图片。'));
      };
      img.src = url;
    });
  }

  function createImageController(dialog, onChange) {
    let pendingImages = [];
    const strip = dialog.querySelector('#studioImageStrip');
    const addBtn = dialog.querySelector('#studioAddImageBtn');
    const fileInput = dialog.querySelector('#studioImageInput');
    const composer = dialog.querySelector('.studio-composer-wrap');

    function renderStrip() {
      if (!strip) return;
      strip.replaceChildren();
      strip.hidden = pendingImages.length === 0;
      if (!pendingImages.length) {
        onChange?.(pendingImages);
        return;
      }
      pendingImages.forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 'studio-img-thumb';
        const tag = document.createElement('span');
        tag.className = 'studio-img-index';
        tag.textContent = `图${idx + 1}`;
        const thumb = document.createElement('img');
        thumb.src = item.dataUrl;
        thumb.alt = item.name;
        thumb.title = `${item.name}（点击放大查看）`;
        thumb.onclick = () => openImageLightbox(item.dataUrl, `[图${idx + 1}] ${item.name}`);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'studio-img-remove';
        del.setAttribute('aria-label', `移除图${idx + 1}`);
        del.textContent = '✕';
        del.onclick = () => {
          pendingImages = pendingImages.filter(x => x.id !== item.id);
          renderStrip();
        };
        card.append(tag, thumb, del);
        strip.append(card);
      });

      if (pendingImages.length > 1) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'link-button studio-img-clear';
        clearBtn.textContent = `清空 ${pendingImages.length} 张图`;
        clearBtn.onclick = () => {
          pendingImages = [];
          renderStrip();
        };
        strip.append(clearBtn);
      }
      onChange?.(pendingImages);
    }

    async function addFiles(fileList) {
      const files = Array.from(fileList || []).filter(f => f && /^image\//i.test(f.type));
      if (!files.length) return 0;
      const slots = MAX_IMAGES - pendingImages.length;
      if (slots <= 0) {
        toast(`单次提问最多附带 ${MAX_IMAGES} 张图片。`);
        return 0;
      }
      const batch = files.slice(0, slots);
      if (files.length > slots) toast(`最多附带 ${MAX_IMAGES} 张图片，已选取前 ${slots} 张。`);
      let added = 0;
      for (const f of batch) {
        try {
          const item = await normalizeImageBlob(f);
          pendingImages.push(item);
          added++;
        } catch (err) {
          toast(err.message);
        }
      }
      renderStrip();
      return added;
    }

    function addDataUrlImage(dataUrl, name = '阅读器截图.jpg') {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return false;
      if (pendingImages.length >= MAX_IMAGES) {
        toast(`单次提问最多附带 ${MAX_IMAGES} 张图片。`);
        return false;
      }
      pendingImages.push({ id: crypto.randomUUID(), name, dataUrl, width: 0, height: 0 });
      renderStrip();
      return true;
    }

    if (addBtn && fileInput) {
      addBtn.onclick = () => fileInput.click();
      fileInput.onchange = async () => {
        const list = [...(fileInput.files || [])];
        fileInput.value = '';
        await addFiles(list);
      };
    }

    dialog.addEventListener('paste', event => {
      const items = Array.from(event.clipboardData?.items || []);
      const imgFiles = items
        .filter(it => it.kind === 'file' && /^image\//i.test(it.type))
        .map((it, idx) => {
          const f = it.getAsFile();
          return f ? new File([f], f.name && f.name !== 'image.png' ? f.name : `剪贴板截图-${pendingImages.length + idx + 1}.png`, { type: f.type }) : null;
        })
        .filter(Boolean);
      if (imgFiles.length) {
        event.preventDefault();
        void addFiles(imgFiles);
      }
    });

    if (composer) {
      composer.addEventListener('dragenter', event => {
        if ([...(event.dataTransfer?.types || [])].includes('Files')) {
          event.preventDefault();
          event.stopPropagation();
          composer.classList.add('is-dragover');
        }
      });
      composer.addEventListener('dragover', event => {
        if ([...(event.dataTransfer?.types || [])].includes('Files')) {
          event.preventDefault();
          event.stopPropagation();
          composer.classList.add('is-dragover');
        }
      });
      composer.addEventListener('dragleave', event => {
        if (!composer.contains(event.relatedTarget)) composer.classList.remove('is-dragover');
      });
      composer.addEventListener('drop', event => {
        composer.classList.remove('is-dragover');
        const files = event.dataTransfer?.files;
        if (files?.length) {
          event.preventDefault();
          event.stopPropagation();
          void addFiles(files);
        }
      });
    }

    return {
      getImages: () => [...pendingImages],
      consumeImages: () => {
        const copy = [...pendingImages];
        pendingImages = [];
        renderStrip();
        return copy;
      },
      clearImages: () => {
        pendingImages = [];
        renderStrip();
      },
      addFiles,
      addDataUrlImage
    };
  }

  function installCompanionEntries(openStudio) {
    const introActions = $('workspaceIntro')?.querySelector('.workspace-intro-actions');
    if (introActions && !$('introOpenStudioBtn')) {
      const heroBtn = document.createElement('button');
      heroBtn.type = 'button';
      heroBtn.id = 'introOpenStudioBtn';
      heroBtn.className = 'studio-launch-pill';
      heroBtn.title = '打开课题研究工坊 · 多资料实证问答、对比表与张力图谱 (Ctrl+Shift+S)';
      heroBtn.innerHTML = '<span aria-hidden="true">✦</span><span>研究工坊</span>';
      heroBtn.onclick = () => void openStudio();
      const cmdTrigger = $('introCommandTrigger');
      if (cmdTrigger) cmdTrigger.after(heroBtn);
      else introActions.prepend(heroBtn);
    }

    const citeBtn = $('openCitationManager');
    if (citeBtn && !$('libraryOpenStudioBtn')) {
      const libBtn = document.createElement('button');
      libBtn.type = 'button';
      libBtn.id = 'libraryOpenStudioBtn';
      libBtn.className = 'secondary studio-lib-btn';
      libBtn.textContent = '✦ 研究工坊';
      libBtn.title = '针对文献与视频启动多资料 AI 实证工坊';
      libBtn.onclick = () => void openStudio();
      citeBtn.after(libBtn);
    }

    const topActions = document.querySelector('.topbar .top-actions');
    if (topActions && !$('topOpenStudioBtn')) {
      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.id = 'topOpenStudioBtn';
      topBtn.className = 'secondary';
      topBtn.textContent = '✦ 研究工坊';
      topBtn.onclick = () => void openStudio();
      topActions.prepend(topBtn);
    }

    const batchBar = $('libraryBatchActions');
    if (batchBar && !$('libraryOpenStudioSelected')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'libraryOpenStudioSelected';
      btn.className = 'secondary';
      btn.textContent = '送入研究工坊';
      btn.title = '仅勾选当前选中的资料开启实证问答与对比工坊';
      btn.onclick = () => {
        const chosen = typeof selectedLibraryIds !== 'undefined' && selectedLibraryIds?.size
          ? [...selectedLibraryIds]
          : null;
        void openStudio({ preselectKeys: chosen });
      };
      batchBar.append(btn);
    }

    for (const [menuId, btnId] of [['workspaceMore', 'openStudioFromWorkspaceMore'], ['libraryMore', 'openStudioFromLibraryMore']]) {
      const menu = $(menuId);
      if (menu && !$(btnId)) {
        const item = document.createElement('button');
        item.type = 'button';
        item.id = btnId;
        item.className = 'library-toolbar-action';
        item.textContent = '课题研究工坊';
        item.onclick = () => {
          if (menu.matches(':popover-open')) menu.hidePopover();
          void openStudio();
        };
        menu.prepend(item);
      }
    }

    const detailFoot = $('detail')?.querySelector('.modalfoot .right') || $('detail')?.querySelector('.modalfoot');
    if (detailFoot && !$('detailOpenStudioAudit')) {
      const auditBtn = document.createElement('button');
      auditBtn.type = 'button';
      auditBtn.id = 'detailOpenStudioAudit';
      auditBtn.className = 'secondary';
      auditBtn.textContent = '证据审查 / 工坊';
      auditBtn.onclick = () => {
        const recId = typeof current !== 'undefined' ? current : '';
        if ($('detail')?.open) $('detail').close();
        void openStudio({
          preselectKeys: recId ? [recId] : null,
          tab: 'audit',
          auditRecordId: recId || ''
        });
      };
      detailFoot.prepend(auditBtn);
    }
  }

  window.DoNoteStudioComposer = {
    installLayoutAndSplitters,
    createImageController,
    openImageLightbox,
    installCompanionEntries
  };
})();
