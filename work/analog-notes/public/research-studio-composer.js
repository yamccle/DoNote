/**
 * [INPUT]: 接收 #researchStudioDialog 节点、剪贴板/拖拽/文件选择图片事件与 localStorage 布局偏好。
 * [OUTPUT]: 挂载 window.DoNoteStudioComposer 与 window.DoNoteStudioLayout，提供全屏切换、双侧拖拽分栏、窄窗 48px 工具栏折叠抽屉、多图粘贴/拖拽/点选上传、跨服务商模型选择与思考强度档位、高清预览灯箱。
 * [POS]: 课题研究工坊布局分栏与多模态图片输入控制器，与主会话编排按单一职责解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const LAYOUT_KEY = 'donote-studio-layout-v1';
  const MAX_IMAGES = 8;
  const MAX_EDGE = 1680;
  let lightboxDialog = null;
  const TIER_ORDER = ['fast', 'balanced', 'deep'];
  const TIER_LABELS = { fast: '极速', balanced: '均衡', deep: '深度' };
  let modelSelection = { providerId: '', modelId: '', tier: 'balanced', touched: false };

  function readLayoutPref() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}');
      return {
        fullscreen: parsed.fullscreen !== false,
        leftW: Math.min(640, Math.max(230, Number(parsed.leftW) || 288)),
        rightW: Math.min(680, Math.max(300, Number(parsed.rightW) || 356))
      };
    } catch {
      return { fullscreen: true, leftW: 288, rightW: 356 };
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
    const toggleRight = dialog.querySelector('#studioToggleRight');
    if (!grid) return;

    const isCompact = () => grid.classList.contains('is-compact');
    const syncTools = open => {
      grid.classList.toggle('tools-open', open);
      if (isCompact()) toggleRight?.setAttribute('aria-pressed', String(open));
    };
    const closeTools = () => syncTools(false);
    const openTools = () => { if (isCompact()) syncTools(true); };
    const toggleTools = () => { if (isCompact()) syncTools(!grid.classList.contains('tools-open')); };

    const applyVars = () => {
      dialog.classList.toggle('is-fullscreen', pref.fullscreen);
      if (fsBtn) {
        fsBtn.textContent = pref.fullscreen ? '窗口化' : '全屏';
        fsBtn.setAttribute('aria-pressed', String(pref.fullscreen));
      }
      let leftW;
      if (grid.classList.contains('viewer-open')) {
        leftW = Math.min(640, Math.max(300, Math.round(grid.clientWidth * 0.42)));
      } else {
        const leftLimit = isCompact() ? (grid.clientWidth < 900 ? 240 : 280) : 640;
        leftW = Math.min(pref.leftW, leftLimit);
      }
      grid.style.setProperty('--studio-left-w', `${leftW}px`);
      grid.style.setProperty('--studio-right-w', `${pref.rightW}px`);
    };

    const applyResponsive = () => {
      const compact = grid.clientWidth < 1140;
      grid.classList.toggle('is-compact', compact);
      if (compact) grid.classList.remove('hide-right');
      closeTools();
      if (toggleRight) toggleRight.title = compact ? '打开或关闭研究工具栏' : '显示或收起右侧研究工坊';
      if (!compact) toggleRight?.setAttribute('aria-pressed', String(!grid.classList.contains('hide-right')));
      applyVars();
    };

    applyResponsive();
    applyVars();

    dialog.addEventListener('click', event => {
      if (event.target.closest?.('#studioToolsClose')) closeTools();
    });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape' && isCompact() && grid.classList.contains('tools-open')) {
        event.preventDefault();
        event.stopPropagation();
        closeTools();
      }
    }, true);
    if (!grid.dataset.studioResponsiveBound) {
      grid.dataset.studioResponsiveBound = '1';
      new ResizeObserver(applyResponsive).observe(grid);
    }
    window.DoNoteStudioLayout = { isCompact, openTools, closeTools, toggleTools, sync: applyResponsive, relayout: applyVars };

    if (fsBtn) {
      fsBtn.onclick = () => {
        pref.fullscreen = !pref.fullscreen;
        applyVars();
        applyResponsive();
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
        if (side === 'left') pref.leftW = 288;
        else pref.rightW = 356;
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

  function collectModelOptions() {
    const state = window.desktopAiHub?.getState?.();
    const providers = state?.providers || [];
    const list = [];
    for (const p of providers) {
      if (p.defaultModel) list.push({ providerId: p.id, modelId: p.defaultModel, label: `${p.name} · ${p.defaultModel}`, thinkingMode: p.thinkingMode || 'none' });
      if (p.thinkingMode === 'model' && p.deepModel && p.deepModel !== p.defaultModel)
        list.push({ providerId: p.id, modelId: p.deepModel, label: `${p.name} · ${p.deepModel}（深思考）`, thinkingMode: p.thinkingMode || 'none' });
    }
    return list;
  }

  function resolveSceneModel(state, scene) {
    const providers = state?.providers || [];
    const binding = scene === 'vision'
      ? ((state.vision?.providerId || state.vision?.model) ? state.vision : state.reader)
      : state.reader;
    const providerId = binding?.providerId || state.primaryProviderId || providers[0]?.id || '';
    const prov = providers.find(p => p.id === providerId);
    const modelId = binding?.model || prov?.defaultModel || '';
    return { providerId, modelId };
  }

  function installModelSelector(dialog, onChange, getScene) {
    const left = dialog.querySelector('.studio-composer-left');
    if (!left || !window.desktopAiHub) return;
    if (!left.dataset.modelSelectorListening) {
      left.dataset.modelSelectorListening = '1';
      window.addEventListener('donote-ai-hub-change', () => installModelSelector(dialog, onChange, getScene));
    }
    const state = window.desktopAiHub.getState();
    if (!state) {
      if (left.dataset.modelSelectorWaiting) return;
      left.dataset.modelSelectorWaiting = '1';
      window.desktopAiHub.ready?.()
        .then(() => {
          delete left.dataset.modelSelectorWaiting;
          if (window.desktopAiHub.getState()?.providers?.length) installModelSelector(dialog, onChange, getScene);
        })
        .catch(() => { delete left.dataset.modelSelectorWaiting; });
      return;
    }
    if (!state.providers?.length) return;
    if (left.dataset.modelSelectorInstalled) {
      const existingSel = left.querySelector('#studioModelSelect');
      if (existingSel) {
        const refreshed = collectModelOptions();
        const prevVal = existingSel.value;
        existingSel.replaceChildren();
        refreshed.forEach((o, i) => {
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = o.label;
          existingSel.append(opt);
        });
        if (refreshed[Number(prevVal)]) existingSel.value = prevVal;
      }
      return;
    }
    left.dataset.modelSelectorInstalled = '1';

    const options = collectModelOptions();
    if (!options.length) return;

    const select = document.createElement('select');
    select.id = 'studioModelSelect';
    select.className = 'studio-model-select';
    select.setAttribute('aria-label', '选择问答模型');
    options.forEach((o, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = o.label;
      select.append(opt);
    });

    const tierGroup = document.createElement('div');
    tierGroup.className = 'studio-tier-group';
    tierGroup.setAttribute('role', 'group');
    tierGroup.setAttribute('aria-label', '思考强度');

    const syncTierButtons = () => {
      const o = options[Number(select.value || 0)];
      const mode = o?.thinkingMode || 'none';
      for (const btn of tierGroup.querySelectorAll('button')) {
        const disabled = btn.dataset.tier === 'deep' && mode === 'none';
        btn.disabled = disabled;
        btn.title = disabled ? '当前模型不支持深度思考' : `思考强度：${TIER_LABELS[btn.dataset.tier]}`;
      }
    };
    const setTier = tier => {
      modelSelection.tier = tier;
      tierGroup.querySelectorAll('button').forEach(b => b.classList.toggle('is-on', b.dataset.tier === tier));
      onChange?.();
    };

    const defaultScene = resolveSceneModel(state, 'reader');
    let defaultIdx = options.findIndex(o => o.providerId === defaultScene.providerId && o.modelId === defaultScene.modelId);
    if (defaultIdx < 0) defaultIdx = options.findIndex(o => o.providerId === defaultScene.providerId);
    if (defaultIdx < 0) defaultIdx = 0;
    select.value = String(defaultIdx);
    const defaultTier = state.reader?.reasoningTier || state.defaultReasoningTier || 'balanced';
    modelSelection.providerId = defaultScene.providerId;
    modelSelection.modelId = defaultScene.modelId;
    modelSelection.tier = defaultTier;

    for (const t of TIER_ORDER) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.tier = t;
      b.textContent = TIER_LABELS[t];
      b.classList.toggle('is-on', t === defaultTier);
      b.onclick = () => {
        if (b.disabled) return;
        const o = options[Number(select.value || 0)];
        modelSelection.touched = true;
        modelSelection.touchedScene = typeof getScene === 'function' ? getScene() : 'reader';
        modelSelection.providerId = o?.providerId || '';
        modelSelection.modelId = o?.modelId || '';
        setTier(t);
      };
      tierGroup.append(b);
    }

    select.addEventListener('change', () => {
      const o = options[Number(select.value)];
      modelSelection.touched = true;
      modelSelection.touchedScene = typeof getScene === 'function' ? getScene() : 'reader';
      modelSelection.providerId = o?.providerId || '';
      modelSelection.modelId = o?.modelId || '';
      syncTierButtons();
      onChange?.();
    });

    left.prepend(select, tierGroup);
    syncTierButtons();
  }

  function getModelSelection(scene = 'reader') {
    if (!modelSelection.touched) return null;
    if (scene === 'vision' && modelSelection.touchedScene !== 'vision') {
      const state = window.desktopAiHub?.getState?.();
      if (state?.vision?.providerId || state?.vision?.model) {
        return { providerId: '', modelId: '', tier: modelSelection.tier || 'balanced', delegatedToVision: true };
      }
    }
    return { providerId: modelSelection.providerId, modelId: modelSelection.modelId, tier: modelSelection.tier || 'balanced' };
  }

  function syncModelBadge(dialog, getScene) {
    if (!dialog) return;
    const scene = typeof getScene === 'function' ? getScene() : 'reader';
    const label = dialog.querySelector('#studioModelLabel');
    const btn = dialog.querySelector('#studioModelBtn');
    const sel = getModelSelection(scene);
    const tierTag = { fast: '极速', balanced: '均衡', deep: '深度' }[sel?.tier];
    const raw = sel?.modelId
      ? (tierTag ? `${sel.modelId} · ${tierTag}` : sel.modelId)
      : (typeof aiSettingsLabel === 'function' ? aiSettingsLabel(scene) : '配置问答模型');
    const text = scene === 'vision' && raw !== '配置问答模型' ? `视觉 · ${raw}` : raw;
    if (label) label.textContent = text;
    btn?.classList.toggle('is-ready', raw !== '配置问答模型');
  }

  function installCompanionEntries(openStudio) {
    const topActions = document.querySelector('.topbar .top-actions');
    if (topActions && !$('topOpenStudioBtn')) {
      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.id = 'topOpenStudioBtn';
      topBtn.className = 'secondary';
      topBtn.textContent = '✦ 研究工坊';
      topBtn.title = '打开课题研究工坊 (Ctrl+Shift+S)';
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
    installModelSelector,
    getModelSelection,
    syncModelBadge,
    openImageLightbox,
    installCompanionEntries
  };
})();
