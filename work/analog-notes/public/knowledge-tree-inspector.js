/**
 * [INPUT]: 接收当前图谱、选中节点、布局与交互回调（打开、设根、聚焦、在线关联/解绑）。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgeInspector.render，提供节点点击即时预览（正文摘要/展开全文、标签、PDF进度、上下游关系与在线关联）。
 * [POS]: 「知识脉络 · 思维树工作台」右侧预览与检查器层，避免用户为查看内容反复关闭画布。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  function extractExcerptText(rec) {
    if (!rec) return '';
    const raw = (rec.body || (rec.bodyHtml && typeof richPlainText === 'function' ? richPlainText(safeRichHtml(rec.bodyHtml)) : '') || '').trim();
    return raw.replace(/\n{3,}/g, '\n\n');
  }

  function renderPreviewBlock(node, expanded) {
    if (node.kind === 'ghost') {
      return (
        '<div class="kt-preview-card is-ghost">' +
          '<div class="kt-preview-head"><strong>待补齐的引用文档</strong></div>' +
          '<p class="kt-preview-text">目标路径：<code>' + esc(node.refPath || node.sub || '') + '</code></p>' +
          '<p class="kt-preview-hint">拖入或选择该文件所在文件夹后，系统将自动去重并补齐正文跳转链接。</p>' +
        '</div>'
      );
    }
    if (node.kind === 'folder') {
      return (
        '<div class="kt-preview-card">' +
          '<div class="kt-preview-head"><strong>文件夹课题树概览</strong></div>' +
          '<p class="kt-preview-text">' + esc(node.sub || '包含归档文档与关联资料') + '</p>' +
        '</div>'
      );
    }
    if (node.isExternalWeb) {
      return (
        '<div class="kt-preview-card">' +
          '<div class="kt-preview-head"><strong>自动识别的外部网站</strong><span>' + (node.urls?.length || 0) + ' 条链接</span></div>' +
          '<p class="kt-preview-hint">从关联 Markdown 与文献记录中自动按域名聚合，点击下方链接可直达原网页。</p>' +
        '</div>'
      );
    }
    const rec = node.record;
    if (!rec) return '';

    const isCanvasNote = (rec.tags || []).includes('画布便签');
    const isCanvasGallery = (rec.tags || []).includes('画布图集');
    if (isCanvasNote) {
      return (
        '<div class="kt-preview-card">' +
          '<div class="kt-preview-head"><strong>可索引画布文本框</strong><span>支持全库检索</span></div>' +
          '<form class="kt-quick-edit-form" id="ktQuickNoteForm">' +
            '<input type="text" id="ktQuickNoteTitle" maxlength="240" value="' + esc(rec.title) + '" placeholder="文本框标题">' +
            '<textarea id="ktQuickNoteBody" rows="5" placeholder="输入笔记或说明内容…">' + esc(extractExcerptText(rec)) + '</textarea>' +
            '<button type="submit" class="primary kt-btn">保存并更新索引</button>' +
          '</form>' +
        '</div>'
      );
    }

    if (isCanvasGallery) {
      const imgs = (rec.attachments || []).filter(a => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a?.name || ''));
      return (
        '<div class="kt-preview-card">' +
          '<div class="kt-preview-head"><strong>画布图片夹预览</strong><span>' + imgs.length + ' 张图片</span></div>' +
          '<div class="kt-gallery-grid" id="ktGalleryGrid"></div>' +
          '<p class="kt-preview-hint">点击缩略图可打开原图查看；文件名已自动纳入全库搜索。</p>' +
        '</div>'
      );
    }

    const tagsHtml = (rec.tags || []).length
      ? '<div class="kt-preview-tags">' + rec.tags.slice(0, 8).map(t => '<span class="kt-tag-chip">' + esc(t) + '</span>').join('') + '</div>'
      : '';

    let progressHtml = '';
    if (rec.readerProgress?.total > 0) {
      const pct = Math.min(100, Math.round(((rec.readerProgress.page || 0) / rec.readerProgress.total) * 100));
      progressHtml =
        '<div class="kt-preview-progress">' +
          '<div class="kt-prog-row"><span>阅读进度 · 第 ' + (rec.readerProgress.page || 1) + ' / ' + rec.readerProgress.total + ' 页</span><strong>' + pct + '%</strong></div>' +
          '<div class="kt-prog-track"><i style="width:' + pct + '%"></i></div>' +
        '</div>';
    } else if (node.kind === 'issue' && rec.status) {
      progressHtml = '<div class="kt-preview-status">当前状态：<strong>' + esc(rec.status) + '</strong></div>';
    }

    const excerpt = extractExcerptText(rec);
    const imgCount = (rec.attachments || []).filter(a => a?.inlineImage).length;
    const attCount = (rec.attachments || []).filter(a => !a?.inlineImage).length;
    const metaBadges = [];
    if (imgCount > 0) metaBadges.push(imgCount + ' 张插图');
    if (attCount > 0) metaBadges.push(attCount + ' 个原件');
    if (rec.author) metaBadges.push(rec.author);

    let bodyHtmlBlock = '';
    if (expanded && rec.bodyHtml && typeof noteBodyHtml === 'function') {
      bodyHtmlBlock = '<div class="kt-preview-rich rich-content" id="ktPreviewRichBody">' + noteBodyHtml(rec) + '</div>';
    } else if (excerpt) {
      const shortText = excerpt.length > 260 ? excerpt.slice(0, 260) + '…' : excerpt;
      bodyHtmlBlock = '<p class="kt-preview-text">' + esc(shortText).replace(/\n/g, '<br>') + '</p>';
    } else {
      bodyHtmlBlock = '<p class="kt-preview-hint">暂无正文摘录，点击上方「打开阅读详情」查看原件。</p>';
    }

    const canExpand = Boolean(rec.bodyHtml && excerpt.length > 160);
    return (
      '<div class="kt-preview-card' + (expanded ? ' is-expanded' : '') + '">' +
        '<div class="kt-preview-head">' +
          '<strong>内容即时预览</strong>' +
          (metaBadges.length ? '<span>' + esc(metaBadges.join(' · ')) + '</span>' : '') +
        '</div>' +
        tagsHtml +
        progressHtml +
        bodyHtmlBlock +
        (canExpand ? '<button type="button" class="kt-expand-preview-btn" id="ktTogglePreviewExpand">' + (expanded ? '收起正文预览 ▲' : '在侧栏展开全文预览 ▼') + '</button>' : '') +
      '</div>'
    );
  }

  function render(panel, ctx) {
    const { graph, currentLayout, selectedId, rootId, linkPickerOpen, previewExpanded, callbacks } = ctx;
    if (!selectedId) {
      const nCount = currentLayout?.nodes?.length || 0;
      const eCount = currentLayout?.edges?.length || 0;
      panel.innerHTML =
        '<div class="kt-ins-sticky"><div class="kt-ins-head"><span class="kt-type-badge kt-b-doc">画布总览</span><h3>全部节点已全亮显示</h3><p class="kt-ins-meta">当前画布 ' + nCount + ' 个节点 · ' + eCount + ' 条关联</p></div></div>' +
        '<div class="kt-ins-scroll"><div class="kt-preview-card"><div class="kt-preview-head"><strong>快捷操作提示</strong></div>' +
        '<p class="kt-preview-hint">• 点击任意节点：高亮上下游链路并即时预览内容<br>• 点击画布空白处或按 Esc：恢复全部全亮<br>• 右键画布空白处：新建可索引文本框、图片夹或分组框<br>• 拖动节点右侧「+」把手：直接拖线关联另一节点<br>• 按 0 快速居中，点击顶栏「⌨ 快捷键」可自由改键</p></div></div>';
      return;
    }
    const node = graph?.nodes.get(selectedId) || currentLayout?.root?.node || null;
    if (!node) {
      panel.innerHTML = '<div class="kt-ins-empty">点击画布中的任意节点，即时预览正文、上下游关联与快捷操作</div>';
      return;
    }

    const neighbors = graph.adj.get(node.id) || [];
    const upstream = [];
    const downstream = [];
    const seenUp = new Set(), seenDown = new Set();
    const outTargets = new Set(neighbors.filter(e => e.direction === 'out').map(e => e.neighbor));
    if (node.kind === 'folder' && currentLayout?.root?.children?.length) {
      for (const ch of currentLayout.root.children) {
        if (!seenDown.has(ch.node.id)) {
          seenDown.add(ch.node.id);
          downstream.push({ node: ch.node, label: '目录包含', meta: null, removable: false });
        }
      }
    } else {
      for (const entry of neighbors) {
        const target = graph.nodes.get(entry.neighbor);
        if (!target) continue;
        const symmetric = entry.edge.kind === 'resource' || entry.edge.kind === 'research';
        const removable = Boolean(node.record && target.record && symmetric);
        if (entry.direction === 'in') {
          if (symmetric && outTargets.has(target.id)) continue;
          if (!seenUp.has(target.id)) {
            seenUp.add(target.id);
            upstream.push({ node: target, label: entry.edge.label, meta: entry.edge.meta, removable });
          }
        } else if (!seenDown.has(target.id)) {
          seenDown.add(target.id);
          downstream.push({ node: target, label: entry.edge.label, meta: entry.edge.meta, removable });
        }
      }
    }

    const formatRelTag = item => {
      let tag = item.label || item.node.badge;
      if (item.meta?.anchor) tag += ' · #' + item.meta.anchor;
      else if (item.meta?.page) tag += ' · p.' + item.meta.page;
      return tag;
    };

    const renderRelRow = item =>
      '<div class="kt-rel-row">' +
        '<button type="button" class="kt-rel-item" data-focus-node="' + esc(item.node.id) + '">' +
          '<span>' + esc(item.node.title) + '</span>' +
          '<small>' + esc(formatRelTag(item)) + '</small>' +
        '</button>' +
        (item.removable ? '<button type="button" class="kt-unlink-btn" data-unlink-node="' + esc(item.node.id) + '" title="解除此关联" aria-label="解除关联">×</button>' : '') +
      '</div>';

    const actionsHtml = [];
    if (node.record) {
      actionsHtml.push('<button type="button" class="primary kt-btn" id="ktOpenPrimary">沉浸分栏预览</button>');
      const canMindBraid = node.record.type !== 'resource' && !node.record.webArticle && !(node.record.tags || []).includes('画布图集');
      if (canMindBraid) actionsHtml.push('<button type="button" class="secondary kt-btn" id="ktOpenInMindBraid">🗺 专业导图精编</button>');
      if (node.id !== rootId) actionsHtml.push('<button type="button" class="secondary kt-btn" id="ktSetRoot">设为中心树</button>');
      else actionsHtml.push('<button type="button" class="secondary kt-btn" id="ktSendStudio">✦ 送入工坊</button>');
    } else if (node.kind === 'ghost') {
      actionsHtml.push('<button type="button" class="primary kt-btn" id="ktImportGhost">导入补齐此文档</button>');
    } else if (node.isExternalWeb && node.urls?.[0]) {
      actionsHtml.push('<button type="button" class="primary kt-btn" id="ktOpenPrimary">预览外链列表</button>');
    }

    const isCanvasArtifact = Boolean(node.record && ((node.record.tags || []).includes('画布便签') || (node.record.tags || []).includes('画布图集')));
    const isCustomMap = Boolean(currentLayout?.isCustomMap);
    const extraManageHtml = [];
    if (isCustomMap && node.record) extraManageHtml.push('<button type="button" class="secondary kt-btn" id="ktRemoveFromMap" style="width:100%">从当前导图移出（不删原文档）</button>');
    if (isCanvasArtifact) extraManageHtml.push('<button type="button" class="secondary kt-btn kt-btn-danger" id="ktDeleteCanvasRec" style="width:100%">删除此画布便签 / 图片夹</button>');

    const docAttachments = (node.record?.attachments || []).filter(a => !a.inlineImage);
    const attSectionHtml = docAttachments.length
      ? '<section class="kt-ins-sec"><h4>原件与附件 (' + docAttachments.length + ')</h4><div class="kt-rel-list">' +
          docAttachments.map(a => {
            const isMd = /\.(md|markdown)$/i.test(a.name || '') || a.mime === 'text/markdown';
            return '<button type="button" class="kt-rel-item" data-open-att="' + esc(a.id) + '" data-att-md="' + (isMd ? '1' : '0') + '"><span>' + esc(a.name || '附件') + '</span><small>' + (isMd ? 'MD 预览' : '打开') + '</small></button>';
          }).join('') +
        '</div></section>'
      : '';

    panel.innerHTML =
      '<div class="kt-ins-sticky">' +
        '<div class="kt-ins-head">' +
          '<span class="kt-type-badge kt-b-' + node.kind + '">' + esc(node.badge) + '</span>' +
          '<h3>' + esc(node.title) + '</h3>' +
          (node.sub ? '<p class="kt-ins-meta">' + esc(node.sub) + '</p>' : '') +
        '</div>' +
        (actionsHtml.length ? '<div class="kt-ins-actions">' + actionsHtml.join('') + '</div>' : '') +
      '</div>' +
      '<div class="kt-ins-scroll">' +
        renderPreviewBlock(node, previewExpanded) +
        attSectionHtml +
        (node.isExternalWeb && node.urls?.length
          ? '<section class="kt-ins-sec"><h4>聚合外链 (' + node.urls.length + ')</h4><div class="kt-rel-list">' +
              node.urls.map(u => '<a class="kt-rel-item" href="' + esc(u.href) + '" target="_blank" rel="noopener noreferrer"><span>' + esc(u.label) + '</span><small>↗</small></a>').join('') +
            '</div></section>'
          : '') +
        (upstream.length
          ? '<section class="kt-ins-sec"><h4>上游引用 (' + upstream.length + ')</h4><div class="kt-rel-list">' + upstream.map(renderRelRow).join('') + '</div></section>'
          : '') +
        (downstream.length
          ? '<section class="kt-ins-sec"><h4>下游关联 (' + downstream.length + ')</h4><div class="kt-rel-list">' + downstream.map(renderRelRow).join('') + '</div></section>'
          : '') +
        (node.record && node.id !== rootId
          ? '<button type="button" class="secondary kt-btn" id="ktSendStudioSub" style="width:100%">✦ 将本分支送入研究工坊分析</button>'
          : '') +
        extraManageHtml.join('') +
        (node.record
          ? '<section class="kt-ins-sec kt-ins-link-box">' +
              '<button type="button" class="secondary kt-btn" id="ktToggleLinkPicker">' + (linkPickerOpen ? '收起关联选择器' : '+ 在树上直接关联文档 / 文献') + '</button>' +
              (linkPickerOpen ? '<div class="kt-link-picker"><input type="search" id="ktLinkSearch" placeholder="搜索要关联的 MD / PDF / 视频…"><div id="ktLinkCandidates" class="kt-rel-list"></div></div>' : '') +
            '</section>'
          : '') +
      '</div>';

    // 如果展开了正文富文本预览，加载内嵌图片并支持点击内部 MD 链接直接切换画布焦点
    const richBox = panel.querySelector('#ktPreviewRichBody');
    if (richBox && node.record) {
      if (typeof hydrateDocumentImages === 'function') hydrateDocumentImages(richBox, node.record, false);
      richBox.addEventListener('click', ev => {
        const a = ev.target.closest('a.internal-note-link[data-note-id]');
        if (!a) return;
        ev.preventDefault();
        callbacks.onFocusNode(a.dataset.noteId);
      });
    }
    const quickForm = panel.querySelector('#ktQuickNoteForm');
    if (quickForm && node.record) {
      quickForm.onsubmit = ev => {
        ev.preventDefault();
        const t = quickForm.querySelector('#ktQuickNoteTitle')?.value || '';
        const b = quickForm.querySelector('#ktQuickNoteBody')?.value || '';
        callbacks.onQuickEditCanvasNote?.(node.record.id, t, b);
      };
    }
    panel.querySelectorAll('[data-open-att]').forEach(btn => {
      btn.onclick = () => {
        const att = (node.record?.attachments || []).find(a => a.id === btn.dataset.openAtt);
        if (!att) return;
        if (btn.dataset.attMd === '1' && callbacks.onOpenMdAttachment) callbacks.onOpenMdAttachment(att, node.record);
        else if (typeof openAttachment === 'function') void openAttachment(att);
      };
    });
    const galleryEl = panel.querySelector('#ktGalleryGrid');
    if (Array.isArray(panel.__ktGalleryUrls)) {
      while (panel.__ktGalleryUrls.length) URL.revokeObjectURL(panel.__ktGalleryUrls.pop());
    }
    panel.__ktGalleryUrls = [];
    if (galleryEl && node.record && typeof readBlob === 'function') {
      const imgs = (node.record.attachments || []).filter(a => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a?.name || ''));
      const pid = appState.activeId;
      for (const att of imgs) {
        const itemBtn = document.createElement('button');
        itemBtn.type = 'button';
        itemBtn.className = 'kt-gallery-item';
        itemBtn.title = att.name;
        itemBtn.onclick = () => { if (typeof openAttachment === 'function') void openAttachment(att); };
        galleryEl.append(itemBtn);
        void readBlob(att.id, pid).then(blob => {
          if (!blob || !itemBtn.isConnected) return;
          const img = document.createElement('img');
          const url = URL.createObjectURL(blob);
          panel.__ktGalleryUrls.push(url);
          img.src = url;
          img.alt = att.name;
          itemBtn.append(img);
        }).catch(() => {});
      }
    }

    panel.querySelector('#ktOpenPrimary')?.addEventListener('click', () => callbacks.onOpenNode(node));
    panel.querySelector('#ktOpenInMindBraid')?.addEventListener('click', () => callbacks.onOpenInMindBraid?.(node));
    panel.querySelector('#ktImportGhost')?.addEventListener('click', () => callbacks.onOpenNode(node));
    panel.querySelector('#ktSetRoot')?.addEventListener('click', () => callbacks.onSetRoot(node.id));
    panel.querySelector('#ktSendStudio')?.addEventListener('click', () => callbacks.onSendStudio?.());
    panel.querySelector('#ktSendStudioSub')?.addEventListener('click', () => callbacks.onSendStudio?.());
    panel.querySelector('#ktRemoveFromMap')?.addEventListener('click', () => callbacks.onRemoveFromMap?.(node.id));
    panel.querySelector('#ktDeleteCanvasRec')?.addEventListener('click', () => callbacks.onDeleteCanvasRecord?.(node.id));
    panel.querySelector('#ktTogglePreviewExpand')?.addEventListener('click', () => callbacks.onTogglePreviewExpand());
    panel.querySelectorAll('[data-focus-node]').forEach(btn => {
      btn.onclick = () => callbacks.onFocusNode(btn.dataset.focusNode);
    });
    panel.querySelectorAll('[data-unlink-node]').forEach(btn => {
      btn.onclick = () => callbacks.onUnlink(node.id, btn.dataset.unlinkNode);
    });
    panel.querySelector('#ktToggleLinkPicker')?.addEventListener('click', () => callbacks.onToggleLinkPicker());

    if (linkPickerOpen && node.record) {
      const searchInput = panel.querySelector('#ktLinkSearch');
      const listEl = panel.querySelector('#ktLinkCandidates');
      const existingNeighbors = new Set(neighbors.map(x => x.neighbor));
      existingNeighbors.add(node.id);
      const renderCands = q => {
        const term = String(q || '').trim().toLowerCase();
        const cands = [...graph.nodes.values()]
          .filter(c => c.record && !existingNeighbors.has(c.id) && (!term || c.title.toLowerCase().includes(term) || c.badge.toLowerCase().includes(term)))
          .slice(0, 12);
        listEl.replaceChildren();
        if (!cands.length) { listEl.innerHTML = '<p class="kt-ins-meta">没有匹配的可关联记录</p>'; return; }
        for (const c of cands) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'kt-rel-item';
          b.innerHTML = '<span>' + esc(c.title) + '</span><small>+ ' + esc(c.badge) + '</small>';
          b.onclick = () => callbacks.onLink(node.id, c.id);
          listEl.append(b);
        }
      };
      renderCands('');
      searchInput?.addEventListener('input', () => renderCands(searchInput.value));
      searchInput?.focus();
    }
  }

  window.DoNoteKnowledgeInspector = { render };
})();
