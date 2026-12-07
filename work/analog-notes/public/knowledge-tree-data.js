/**
 * [INPUT]: 读取 activeProfile() 的 records 与 folders，解析 researchLinks、relatedResources、pdfEvidence、markdownCitations、webSource、正文内链/占位链与外部 URL。
 * [OUTPUT]: 暴露 window.DoNoteKnowledgeData（buildKnowledgeGraph、buildMindTree、buildClusterGraphLayout）。
 * [POS]: 「知识脉络 · 思维树工作台」纯计算图谱与布局引擎，零外部依赖，负责环路消解、同域名外链聚合与无重叠坐标排布。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const VIDEO_AUDIO_RE = /\.(mp4|webm|mov|m4v|ogv|mp3|wav|m4a)$/i;
  const MD_RE = /\.(md|markdown)$/i;
  let cachedGraphKey = '';
  let cachedGraphResult = null;

  function classifyRecordKind(rec) {
    if (!rec) return 'doc';
    if (rec.type === 'issue') return 'issue';
    if (rec.webArticle) return 'web';
    const atts = Array.isArray(rec.attachments) ? rec.attachments : [];
    const hasMedia = atts.some(a => VIDEO_AUDIO_RE.test(a?.name || '') || /^(video|audio)\//i.test(a?.mime || ''));
    const hasCanvasImg = (rec.tags || []).includes('画布图集') || (rec.type === 'resource' && atts.length > 0 && atts.every(a => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a?.name || '')));
    if (hasMedia || hasCanvasImg) return 'media';
    const hasMd = Boolean(rec.importMeta?.fileName) || atts.some(a => MD_RE.test(a?.name || ''));
    if (rec.type === 'resource' && !hasMd) return 'literature';
    return 'doc';
  }

  function recordBadgeLabel(rec, kind) {
    if (kind === 'issue') return '设计问题';
    if ((rec.tags || []).includes('画布便签')) return '便签 · 文本';
    if (kind === 'media') {
      const atts = rec.attachments || [];
      const imgs = atts.filter(a => /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(a?.name || ''));
      if (imgs.length && ((rec.tags || []).includes('画布图集') || imgs.length === atts.length)) {
        return imgs.length > 1 ? '图片夹 (' + imgs.length + ')' : '画布图片';
      }
      const isAudio = atts.some(a => /\.mp3$/i.test(a?.name || '') || /^audio\//i.test(a?.mime || ''));
      return isAudio ? '音频' : '视频';
    }
    if (kind === 'web') return '网页';
    if (kind === 'literature') {
      const first = (rec.attachments || [])[0]?.name || '';
      if (/\.pptx?$/i.test(first)) return 'PPT';
      if (/\.docx$/i.test(first)) return 'DOCX';
      return '文献 PDF';
    }
    const isMd = Boolean(rec.importMeta?.fileName) || (rec.attachments || []).some(a => MD_RE.test(a?.name || ''));
    if (isMd) return 'MD 文档';
    if (rec.type === 'plan') return '计划';
    if (rec.type === 'journal') return '日志';
    if (rec.type === 'study') return '学习';
    return '笔记';
  }

  function extractBodySignals(rec) {
    const inlineIds = [];
    const pendingRefs = [];
    const extUrls = [];
    const addUrl = (href, label) => {
      try {
        const u = new URL(href);
        if (!['http:', 'https:'].includes(u.protocol)) return;
        const host = u.hostname.replace(/^www\./i, '').toLowerCase();
        if (!host) return;
        extUrls.push({ host, href: u.href, label: (label || u.pathname || host).trim().slice(0, 80) });
      } catch {}
    };
    if (rec.url && /^https?:\/\//i.test(rec.url)) addUrl(rec.url, rec.reference || rec.title);
    if (typeof rec.bodyHtml === 'string' && rec.bodyHtml.includes('<')) {
      const tpl = document.createElement('template');
      tpl.innerHTML = rec.bodyHtml;
      for (const a of tpl.content.querySelectorAll('a.internal-note-link[data-note-id]')) {
        const tid = a.dataset.noteId;
        if (tid && tid !== rec.id) inlineIds.push({ id: tid, anchor: a.dataset.noteAnchor || '' });
      }
      for (const span of tpl.content.querySelectorAll('span.pending-note-link[data-note-ref]')) {
        const ref = (span.dataset.noteRef || '').trim();
        if (ref) pendingRefs.push({ ref, label: (span.textContent || ref).trim().slice(0, 120), anchor: span.dataset.noteAnchor || '' });
      }
      for (const a of tpl.content.querySelectorAll('a[href]')) {
        if (a.classList.contains('internal-note-link')) continue;
        const href = a.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) addUrl(href, a.textContent || '');
      }
    }
    return { inlineIds, pendingRefs, extUrls };
  }

  function recordSubtext(rec, kind, folderMap) {
    const parts = [];
    const folder = rec.folderId ? folderMap.get(rec.folderId) : null;
    if (folder) parts.push(folder.name);
    const imgCount = (rec.attachments || []).filter(a => a?.inlineImage).length;
    if (imgCount > 0) parts.push(imgCount + ' 张插图');
    if (kind === 'issue' && rec.status) parts.push(rec.status);
    else if (kind === 'literature' && rec.readerProgress?.page) parts.push('读至 p.' + rec.readerProgress.page);
    else if (rec.importMeta?.fileName && !parts.length) parts.push(rec.importMeta.fileName);
    else if (rec.author && !parts.length) parts.push(rec.author);
    return parts.join(' · ') || rec.date || '';
  }

  function buildKnowledgeGraph(profile) {
    const rev = typeof appState !== 'undefined' ? (appState?.revision ?? -1) : -1;
    const cKey = rev >= 0 && profile?.id ? profile.id + ':' + rev + ':' + (profile.records?.length || 0) : '';
    if (cKey && cKey === cachedGraphKey && cachedGraphResult) return cachedGraphResult;
    const recs = (profile?.records || []).filter(r => r && !r.flashcardKind);
    const folders = Array.isArray(profile?.folders) ? profile.folders : [];
    const folderMap = new Map(folders.map(f => [f.id, f]));
    const nodes = new Map();
    const edges = [];
    const adj = new Map();
    const citedBy = new Map();

    const ensureAdj = id => {
      if (!adj.has(id)) adj.set(id, []);
      return adj.get(id);
    };

    const EDGE_PRIORITY = { inline: 5, evidence: 4, resource: 3, research: 2, web: 1, ghost: 1 };
    const pairMap = new Map();

    const addEdge = (from, to, kind, label, meta = null) => {
      if (!from || !to || from === to) return;
      if (!nodes.has(from) || !nodes.has(to)) return;
      // 同一对有向节点只保留优先级最高的关系（inline > evidence > resource > research），避免重叠叠线
      const dirKey = from + '->' + to;
      const existing = pairMap.get(dirKey);
      if (existing) {
        if ((EDGE_PRIORITY[kind] || 0) > (EDGE_PRIORITY[existing.kind] || 0)) {
          existing.kind = kind;
          existing.label = label;
          existing.meta = meta || existing.meta;
        } else if (meta && !existing.meta) {
          existing.meta = meta;
        }
        return;
      }
      const edge = { id: dirKey, from, to, kind, label, meta };
      pairMap.set(dirKey, edge);
      edges.push(edge);
      ensureAdj(from).push({ neighbor: to, direction: 'out', edge });
      ensureAdj(to).push({ neighbor: from, direction: 'in', edge });
      if (!citedBy.has(to)) citedBy.set(to, new Set());
      citedBy.get(to).add(from);
    };

    for (const rec of recs) {
      const kind = classifyRecordKind(rec);
      nodes.set(rec.id, {
        id: rec.id,
        kind,
        badge: recordBadgeLabel(rec, kind),
        title: (rec.title || '未命名记录').trim(),
        sub: recordSubtext(rec, kind, folderMap),
        status: rec.status || '',
        folderId: rec.folderId || '',
        record: rec,
        degree: 0,
        citedByCount: 0,
        urls: []
      });
      ensureAdj(rec.id);
    }

    for (const rec of recs) {
      const signals = extractBodySignals(rec);
      for (const item of signals.inlineIds) {
        addEdge(rec.id, item.id, 'inline', '正文互链', item.anchor ? { anchor: item.anchor } : null);
      }
      for (const tid of (rec.researchLinks || [])) {
        addEdge(rec.id, tid, 'research', '文档关联');
      }
      for (const rid of (rec.relatedResources || [])) {
        addEdge(rec.id, rid, 'resource', '关联资料');
      }
      if (rec.pdfSource?.resourceId) {
        addEdge(rec.id, rec.pdfSource.resourceId, 'evidence', '文献摘录', rec.pdfSource.page ? { page: rec.pdfSource.page } : null);
      }
      for (const ev of (rec.pdfEvidence || [])) {
        if (ev?.resourceId) addEdge(rec.id, ev.resourceId, 'evidence', '实证引用', ev.page ? { page: ev.page } : null);
      }
      for (const cite of (rec.markdownCitations || [])) {
        if (cite?.resourceId) addEdge(rec.id, cite.resourceId, 'evidence', '笔记双链', cite.page ? { page: cite.page } : null);
      }
      if (rec.webSource?.resourceId) {
        addEdge(rec.id, rec.webSource.resourceId, 'evidence', '网页摘录');
      }
      if (rec.planSourceId) {
        addEdge(rec.id, rec.planSourceId, 'research', '计划来源');
      }
      for (const p of signals.pendingRefs) {
        const gid = 'ghost:' + p.ref.toLowerCase();
        if (!nodes.has(gid)) {
          nodes.set(gid, {
            id: gid,
            kind: 'ghost',
            badge: '待导入 · MD',
            title: p.label || p.ref.split('/').at(-1) || p.ref,
            sub: p.ref,
            refPath: p.ref,
            record: null,
            degree: 0,
            citedByCount: 0,
            urls: []
          });
          ensureAdj(gid);
        }
        addEdge(rec.id, gid, 'ghost', '待补齐子文档', p.anchor ? { anchor: p.anchor } : null);
      }
      // 按域名聚合外链，防单篇综述数十条外链撑爆画布
      const byHost = new Map();
      for (const u of signals.extUrls) {
        if (!byHost.has(u.host)) byHost.set(u.host, []);
        const list = byHost.get(u.host);
        if (!list.some(x => x.href === u.href)) list.push({ href: u.href, label: u.label });
      }
      for (const [host, urlList] of byHost.entries()) {
        const wid = 'extweb:' + host;
        if (!nodes.has(wid)) {
          nodes.set(wid, {
            id: wid,
            kind: 'web',
            isExternalWeb: true,
            badge: '外部网站',
            title: host,
            sub: urlList.length > 1 ? urlList.length + ' 条外链 · 自动聚合' : '正文外链 · 点击直达 ↗',
            record: null,
            degree: 0,
            citedByCount: 0,
            urls: []
          });
          ensureAdj(wid);
        }
        const webNode = nodes.get(wid);
        for (const u of urlList) {
          if (!webNode.urls.some(x => x.href === u.href)) webNode.urls.push(u);
        }
        webNode.sub = webNode.urls.length > 1 ? webNode.urls.length + ' 条外链 · 自动聚合' : '正文外链 · 点击直达 ↗';
        addEdge(rec.id, wid, 'web', '外链引用', { count: urlList.length });
      }
    }

    for (const node of nodes.values()) {
      const neighbors = new Set((adj.get(node.id) || []).map(x => x.neighbor));
      node.degree = neighbors.size;
      node.citedByCount = (citedBy.get(node.id) || new Set()).size;
    }

    const isCanvasArtifact = n => {
      const tags = n.record?.tags || [];
      return tags.includes('画布便签') || tags.includes('画布图集');
    };
    const allRecordNodes = [...nodes.values()].filter(n => n.record && !isCanvasArtifact(n));
    const sortHub = (a, b) => {
      const aIsReadme = /readme/i.test(a.record.importMeta?.fileName || a.title) ? 1 : 0;
      const bIsReadme = /readme/i.test(b.record.importMeta?.fileName || b.title) ? 1 : 0;
      if (b.degree !== a.degree) return b.degree - a.degree;
      if (bIsReadme !== aIsReadme) return bIsReadme - aIsReadme;
      return String(b.record.updatedAt || '').localeCompare(String(a.record.updatedAt || ''));
    };
    const strongHubs = allRecordNodes.filter(n => n.degree >= 2).sort(sortHub);
    const linkedDocs = allRecordNodes.filter(n => n.degree === 1 && n.kind === 'doc').sort(sortHub);
    const recentDocs = allRecordNodes.filter(n => n.degree === 0 && n.kind === 'doc').sort(sortHub);
    const hubs = strongHubs.length >= 6
      ? strongHubs
      : [...strongHubs, ...linkedDocs, ...recentDocs.slice(0, Math.max(0, 10 - strongHubs.length - linkedDocs.length))];
    if (!hubs.length && allRecordNodes.length) hubs.push(...allRecordNodes.sort(sortHub).slice(0, 10));

    const folderRoots = folders
      .map(f => {
        const directCount = recs.filter(r => r.folderId === f.id).length;
        const childFolders = folders.filter(cf => cf.parentId === f.id);
        return { folder: f, directCount, hasChildren: childFolders.length > 0 };
      })
      .filter(item => item.directCount > 0 || item.hasChildren)
      .sort((a, b) => b.directCount - a.directCount || a.folder.name.localeCompare(b.folder.name, 'zh-CN'));

    const result = { nodes, edges, adj, hubs, folderRoots, folders, folderMap };
    if (cKey) { cachedGraphKey = cKey; cachedGraphResult = result; }
    return result;
  }

  function collectFolderDescendantIds(folders, rootFolderId) {
    const set = new Set([rootFolderId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of folders) {
        if (f.parentId && set.has(f.parentId) && !set.has(f.id)) {
          set.add(f.id);
          grew = true;
        }
      }
    }
    return set;
  }

  function buildMindTree(graph, rootId, options = {}) {
    const allowedKinds = options.allowedKinds || new Set(['doc', 'literature', 'media', 'web', 'issue', 'ghost']);
    const collapsedIds = options.collapsedIds || new Set();
    const maxDepth = options.maxDepth ?? 4;
    const isFolderRoot = String(rootId || '').startsWith('folder:');

    let rootTreeNode = null;
    const treeNodes = [];
    const treeEdges = [];
    const seenGlobal = new Set();

    function makeTreeNode(nodeData, depth, parentTreeId, edgeKind, edgeLabel) {
      const tid = nodeData.id;
      const item = {
        id: tid,
        node: nodeData,
        depth,
        parentId: parentTreeId,
        edgeKind: edgeKind || '',
        edgeLabel: edgeLabel || '',
        children: [],
        backLinkCount: 0,
        hiddenChildrenCount: 0,
        x: 0,
        y: 0,
        width: depth === 0 ? 236 : 254,
        height: 76
      };
      return item;
    }

    function pickNeighborRank(entry) {
      const n = graph.nodes.get(entry.neighbor);
      if (!n) return 99;
      if (entry.direction === 'out' && entry.edge.kind === 'inline') return 1;
      if (n.kind === 'doc') return 2;
      if (n.kind === 'issue') return 3;
      if (n.kind === 'literature') return 4;
      if (n.kind === 'media') return 5;
      if (n.kind === 'web') return 6;
      if (n.kind === 'ghost') return 7;
      return 8;
    }

    function expandBfs(startQueue) {
      // 按层 BFS 展开：优先把每个文档归属到离根节点最近的一层，避免互链文档在深层重复出现
      const queue = startQueue.map(tn => ({ tn, ancestors: new Set([tn.id]) }));
      while (queue.length) {
        const { tn, ancestors } = queue.shift();
        if (tn.depth >= maxDepth) continue;
        const rawNeighbors = (graph.adj.get(tn.id) || []).slice().sort((a, b) => pickNeighborRank(a) - pickNeighborRank(b));
        const uniqueCandidates = [];
        const localSeen = new Set();
        for (const entry of rawNeighbors) {
          const nid = entry.neighbor;
          if (localSeen.has(nid)) continue;
          localSeen.add(nid);
          if (ancestors.has(nid)) {
            tn.backLinkCount++;
            continue;
          }
          const n = graph.nodes.get(nid);
          if (!n || !allowedKinds.has(n.kind)) continue;
          if ((n.kind === 'doc' || n.kind === 'issue') && seenGlobal.has(nid)) {
            tn.backLinkCount++;
            continue;
          }
          uniqueCandidates.push({ node: n, edge: entry.edge });
        }

        if (collapsedIds.has(tn.id)) {
          tn.hiddenChildrenCount = uniqueCandidates.length;
          continue;
        }

        const nextAncestors = new Set(ancestors);
        nextAncestors.add(tn.id);
        for (const cand of uniqueCandidates) {
          const isDocOrIssue = cand.node.kind === 'doc' || cand.node.kind === 'issue';
          if (isDocOrIssue && seenGlobal.has(cand.node.id)) {
            tn.backLinkCount++;
            continue;
          }
          const childId = seenGlobal.has(cand.node.id) ? cand.node.id + '::via::' + tn.id : cand.node.id;
          seenGlobal.add(cand.node.id);
          const child = makeTreeNode(cand.node, tn.depth + 1, tn.id, cand.edge.kind, cand.edge.label);
          child.renderId = childId;
          tn.children.push(child);
          if (isDocOrIssue) {
            queue.push({ tn: child, ancestors: nextAncestors });
          }
        }
      }
    }

    if (isFolderRoot) {
      const fid = rootId.slice('folder:'.length);
      const folder = graph.folderMap.get(fid);
      if (!folder) return { root: null, nodes: [], edges: [], width: 900, height: 600 };
      const folderIds = collectFolderDescendantIds(graph.folders, fid);
      const members = [...graph.nodes.values()].filter(n => n.record && folderIds.has(n.folderId) && allowedKinds.has(n.kind));
      const virtualRootData = {
        id: rootId,
        kind: 'folder',
        badge: '文件夹 · 课题树',
        title: folder.name,
        sub: members.length + ' 份归档文档与资料',
        record: null,
        degree: members.length,
        citedByCount: 0,
        urls: []
      };
      rootTreeNode = makeTreeNode(virtualRootData, 0, null, '', '');
      rootTreeNode.renderId = rootId;
      seenGlobal.add(rootId);
      const sortedMembers = members.slice().sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title, 'zh-CN'));
      const firstLevel = sortedMembers.filter(m => m.kind === 'doc' || m.degree === 0).slice(0, 18);
      for (const m of firstLevel) {
        if (seenGlobal.has(m.id)) continue;
        seenGlobal.add(m.id);
        const child = makeTreeNode(m, 1, rootId, 'folder', '目录包含');
        child.renderId = m.id;
        rootTreeNode.children.push(child);
      }
      expandBfs(rootTreeNode.children);
    } else {
      const startNode = graph.nodes.get(rootId) || graph.hubs[0] || [...graph.nodes.values()][0];
      if (!startNode) return { root: null, nodes: [], edges: [], width: 900, height: 600 };
      rootTreeNode = makeTreeNode(startNode, 0, null, '', '');
      rootTreeNode.renderId = startNode.id;
      seenGlobal.add(startNode.id);
      expandBfs([rootTreeNode]);
    }

    // 计算无重叠子树坐标（支持向右展开与左右平衡双侧导图）
    const COL_GAP = 86;
    const ROW_GAP = 22;
    const PAD_X = 48;
    const PAD_Y = 40;
    const direction = options.direction === 'both' ? 'both' : 'right';

    function estimateHeight(tn) {
      const rec = tn.node.record;
      const isImgCard = rec && ((rec.tags || []).includes('画布图集') || (tn.node.kind === 'media' && (rec.attachments || []).some(a => /^image\//i.test(a?.mime || ''))));
      if (isImgCard) return 138;
      const titleLen = (tn.node.title || '').length;
      return titleLen > 24 ? 92 : 76;
    }

    function measure(tn) {
      tn.height = estimateHeight(tn);
      if (!tn.children.length) {
        tn.subtreeHeight = tn.height;
        return tn.subtreeHeight;
      }
      let sum = 0;
      for (let i = 0; i < tn.children.length; i++) {
        if (i > 0) sum += ROW_GAP;
        sum += measure(tn.children[i]);
      }
      tn.subtreeHeight = Math.max(tn.height, sum);
      return tn.subtreeHeight;
    }

    function place(tn, x, topY, side = 1) {
      tn.side = side;
      tn.x = x;
      tn.y = Math.round(topY + (tn.subtreeHeight - tn.height) / 2);
      treeNodes.push(tn);
      let cursorY = topY;
      if (tn.children.length) {
        const childrenTotal = tn.children.reduce((acc, c, idx) => acc + c.subtreeHeight + (idx ? ROW_GAP : 0), 0);
        if (childrenTotal < tn.subtreeHeight) cursorY += (tn.subtreeHeight - childrenTotal) / 2;
      }
      for (const child of tn.children) {
        const childX = side >= 0 ? x + tn.width + COL_GAP : x - COL_GAP - child.width;
        place(child, childX, cursorY, side);
        treeEdges.push({ from: tn, to: child, kind: child.edgeKind, label: child.edgeLabel, side });
        cursorY += child.subtreeHeight + ROW_GAP;
      }
    }

    measure(rootTreeNode);
    if (direction === 'both' && rootTreeNode.children.length > 1) {
      const rightChildren = [], leftChildren = [];
      let rH = 0, lH = 0;
      for (const ch of rootTreeNode.children) {
        if (rH <= lH) { rightChildren.push(ch); rH += ch.subtreeHeight + ROW_GAP; }
        else { leftChildren.push(ch); lH += ch.subtreeHeight + ROW_GAP; }
      }
      const totalH = Math.max(rootTreeNode.height, rH - ROW_GAP, lH - ROW_GAP);
      rootTreeNode.side = 0;
      rootTreeNode.x = 0;
      rootTreeNode.y = Math.round((totalH - rootTreeNode.height) / 2);
      treeNodes.push(rootTreeNode);
      let ry = Math.round((totalH - Math.max(0, rH - ROW_GAP)) / 2);
      for (const ch of rightChildren) {
        place(ch, rootTreeNode.width + COL_GAP, ry, 1);
        treeEdges.push({ from: rootTreeNode, to: ch, kind: ch.edgeKind, label: ch.edgeLabel, side: 1 });
        ry += ch.subtreeHeight + ROW_GAP;
      }
      let ly = Math.round((totalH - Math.max(0, lH - ROW_GAP)) / 2);
      for (const ch of leftChildren) {
        place(ch, -COL_GAP - ch.width, ly, -1);
        treeEdges.push({ from: rootTreeNode, to: ch, kind: ch.edgeKind, label: ch.edgeLabel, side: -1 });
        ly += ch.subtreeHeight + ROW_GAP;
      }
    } else {
      place(rootTreeNode, PAD_X, PAD_Y, 1);
    }

    // 额外附加当前画布未连线的自由节点（便签/图集）
    const extraIds = Array.isArray(options.extraNodeIds) ? options.extraNodeIds : [];
    const presentIds = new Set(treeNodes.map(t => t.id));
    let extraY = PAD_Y;
    for (const eid of extraIds) {
      if (presentIds.has(eid)) continue;
      const en = graph.nodes.get(eid);
      if (!en || !allowedKinds.has(en.kind)) continue;
      const tn = makeTreeNode(en, 1, null, '', '');
      tn.renderId = eid;
      tn.height = estimateHeight(tn);
      tn.x = PAD_X;
      tn.y = extraY;
      extraY += tn.height + 24;
      treeNodes.push(tn);
      presentIds.add(eid);
    }

    let minX = Infinity, minY = Infinity;
    for (const tn of treeNodes) {
      minX = Math.min(minX, tn.x);
      minY = Math.min(minY, tn.y);
    }
    const shiftX = Number.isFinite(minX) && minX < PAD_X ? PAD_X - minX : 0;
    const shiftY = Number.isFinite(minY) && minY < PAD_Y ? PAD_Y - minY : 0;
    let maxX = 960, maxY = 620;
    for (const tn of treeNodes) {
      tn.x = Math.round(tn.x + shiftX);
      tn.y = Math.round(tn.y + shiftY);
      maxX = Math.max(maxX, tn.x + tn.width + PAD_X + 40);
      maxY = Math.max(maxY, tn.y + tn.height + PAD_Y + 40);
    }
    return { root: rootTreeNode, nodes: treeNodes, edges: treeEdges, width: maxX, height: maxY };
  }

  function buildClusterGraphLayout(graph, options = {}) {
    const allowedKinds = options.allowedKinds || new Set(['doc', 'literature', 'media', 'web', 'issue', 'ghost']);
    const hideOrphans = options.hideOrphans ?? true;
    const focusRootId = options.rootId || '';
    const extraSet = new Set(Array.isArray(options.extraNodeIds) ? options.extraNodeIds : []);

    let visibleNodes = [...graph.nodes.values()].filter(n => allowedKinds.has(n.kind));
    if (hideOrphans) {
      const connected = visibleNodes.filter(n => n.degree > 0 || n.id === focusRootId || extraSet.has(n.id));
      if (connected.length > 0) visibleNodes = connected;
    }
    visibleNodes = visibleNodes
      .slice()
      .sort((a, b) => (Number(extraSet.has(b.id)) - Number(extraSet.has(a.id))) || (b.degree - a.degree))
      .slice(0, 72);
    const idSet = new Set(visibleNodes.map(n => n.id));
    // 关系图模式下对无向节点对去重，每对节点只绘一条最高优先级连线，画面更清爽
    const UNDIRECTED_PRI = { inline: 5, evidence: 4, resource: 3, research: 2, web: 1, ghost: 1 };
    const undirectedMap = new Map();
    for (const e of graph.edges) {
      if (!idSet.has(e.from) || !idSet.has(e.to)) continue;
      const uKey = e.from < e.to ? e.from + '<->' + e.to : e.to + '<->' + e.from;
      const prev = undirectedMap.get(uKey);
      if (!prev || (UNDIRECTED_PRI[e.kind] || 0) > (UNDIRECTED_PRI[prev.kind] || 0)) {
        undirectedMap.set(uKey, e);
      }
    }
    const visibleEdges = [...undirectedMap.values()];

    const W = Math.max(1060, 760 + visibleNodes.length * 16);
    const H = Math.max(700, 520 + visibleNodes.length * 12);
    const cx = W / 2, cy = H / 2;

    const sorted = visibleNodes.slice().sort((a, b) => b.degree - a.degree);
    const positioned = sorted.map((node, i) => {
      const w = node.degree >= 3 ? 210 : 186;
      const h = 64;
      let x = cx, y = cy;
      if (i > 0) {
        const ring = i <= 6 ? 1 : i <= 18 ? 2 : 3;
        const ringCount = ring === 1 ? Math.min(6, sorted.length - 1) : ring === 2 ? Math.min(12, Math.max(1, sorted.length - 7)) : Math.max(1, sorted.length - 19);
        const idxInRing = ring === 1 ? i - 1 : ring === 2 ? i - 7 : i - 19;
        const radiusX = ring * 215;
        const radiusY = ring * 145;
        const angle = (idxInRing / ringCount) * Math.PI * 2 - Math.PI / 2;
        x = cx + Math.cos(angle) * radiusX;
        y = cy + Math.sin(angle) * radiusY;
      }
      return { id: node.id, renderId: node.id, node, x, y, width: w, height: h, vx: 0, vy: 0 };
    });

    const posMap = new Map(positioned.map(p => [p.id, p]));
    // 轻量弹簧+排斥松弛，避免卡片重叠且让同簇聚拢
    for (let iter = 0; iter < 55; iter++) {
      for (let i = 0; i < positioned.length; i++) {
        for (let j = i + 1; j < positioned.length; j++) {
          const a = positioned[i], b = positioned[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          if (Math.abs(dx) < 1 && Math.abs(dy) < 1) { dx = 1; dy = 1; }
          const minX = (a.width + b.width) / 2 + 26;
          const minY = (a.height + b.height) / 2 + 24;
          if (Math.abs(dx) < minX && Math.abs(dy) < minY) {
            const pushX = (minX - Math.abs(dx)) * 0.22 * (dx >= 0 ? 1 : -1);
            const pushY = (minY - Math.abs(dy)) * 0.22 * (dy >= 0 ? 1 : -1);
            a.x -= pushX; b.x += pushX;
            a.y -= pushY; b.y += pushY;
          }
        }
      }
      for (const e of visibleEdges) {
        const a = posMap.get(e.from), b = posMap.get(e.to);
        if (!a || !b) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const target = 240;
        const force = (dist - target) * 0.018;
        const fx = (dx / dist) * force, fy = (dy / dist) * force;
        a.x += fx; a.y += fy;
        b.x -= fx; b.y -= fy;
      }
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of positioned) {
      minX = Math.min(minX, p.x - p.width / 2);
      minY = Math.min(minY, p.y - p.height / 2);
      maxX = Math.max(maxX, p.x + p.width / 2);
      maxY = Math.max(maxY, p.y + p.height / 2);
    }
    const pad = 54;
    const shiftX = Number.isFinite(minX) ? pad - minX : 0;
    const shiftY = Number.isFinite(minY) ? pad - minY : 0;
    for (const p of positioned) {
      p.x = Math.round(p.x - p.width / 2 + shiftX);
      p.y = Math.round(p.y - p.height / 2 + shiftY);
    }
    const finalW = Number.isFinite(maxX) ? Math.max(960, Math.round(maxX - minX + pad * 2)) : 960;
    const finalH = Number.isFinite(maxY) ? Math.max(640, Math.round(maxY - minY + pad * 2)) : 640;

    return {
      nodes: positioned,
      edges: visibleEdges.map(e => ({ from: posMap.get(e.from), to: posMap.get(e.to), kind: e.kind, label: e.label })),
      width: finalW,
      height: finalH
    };
  }

  function buildCustomMapLayout(graph, mapObj, options = {}) {
    const allowedKinds = options.allowedKinds || new Set(['doc', 'literature', 'media', 'web', 'issue', 'ghost']);
    const mergedIds = [...new Set([...(mapObj?.nodeIds || []), ...(options.extraNodeIds || [])])];
    const items = [];
    const cols = 3;
    const COL_W = 290;
    const ROW_H = 124;
    let idx = 0;
    for (const id of mergedIds) {
      const n = graph.nodes.get(id);
      if (!n || !allowedKinds.has(n.kind)) continue;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const rec = n.record;
      const isImg = rec && ((rec.tags || []).includes('画布图集') || (n.kind === 'media' && (rec.attachments || []).some(a => /^image\//i.test(a?.mime || ''))));
      const height = isImg ? 138 : ((n.title || '').length > 24 ? 92 : 78);
      items.push({
        id: n.id, renderId: n.id, node: n, depth: idx === 0 ? 0 : 1, parentId: null,
        children: [], backLinkCount: 0, hiddenChildrenCount: 0,
        x: 64 + col * COL_W, y: 56 + row * ROW_H, width: 248, height
      });
      idx++;
    }
    const posMap = new Map(items.map(it => [it.id, it]));
    const UNDIRECTED_PRI = { inline: 5, evidence: 4, resource: 3, research: 2, web: 1, ghost: 1 };
    const edgeMap = new Map();
    for (const e of graph.edges) {
      if (!posMap.has(e.from) || !posMap.has(e.to)) continue;
      const uKey = e.from < e.to ? e.from + '<->' + e.to : e.to + '<->' + e.from;
      const prev = edgeMap.get(uKey);
      if (!prev || (UNDIRECTED_PRI[e.kind] || 0) > (UNDIRECTED_PRI[prev.kind] || 0)) edgeMap.set(uKey, e);
    }
    const edges = [...edgeMap.values()].map(e => ({ from: posMap.get(e.from), to: posMap.get(e.to), kind: e.kind, label: e.label }));
    let maxX = 960, maxY = 620;
    for (const it of items) {
      maxX = Math.max(maxX, it.x + it.width + 80);
      maxY = Math.max(maxY, it.y + it.height + 80);
    }
    return { root: items[0] || null, nodes: items, edges, width: maxX, height: maxY, isCustomMap: true };
  }

  function computeScopeKindCounts(graph, mode, rootId, options = {}) {
    const ALL_KINDS = new Set(['doc', 'literature', 'media', 'web', 'issue', 'ghost']);
    let fullLayout = null;
    if (options.customMap) {
      fullLayout = buildCustomMapLayout(graph, options.customMap, { allowedKinds: ALL_KINDS, extraNodeIds: options.extraNodeIds });
    } else if (mode === 'tree') {
      fullLayout = buildMindTree(graph, rootId, { allowedKinds: ALL_KINDS, collapsedIds: new Set(), direction: options.direction, extraNodeIds: options.extraNodeIds });
    } else {
      fullLayout = buildClusterGraphLayout(graph, { allowedKinds: ALL_KINDS, hideOrphans: options.hideOrphans, rootId });
    }
    const counts = new Map();
    const seen = new Set();
    for (const item of (fullLayout?.nodes || [])) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const k = item.node?.kind;
      if (k && k !== 'folder') counts.set(k, (counts.get(k) || 0) + 1);
    }
    return counts;
  }

  window.DoNoteKnowledgeData = {
    buildKnowledgeGraph,
    buildMindTree,
    buildCustomMapLayout,
    buildClusterGraphLayout,
    computeScopeKindCounts
  };
})();
