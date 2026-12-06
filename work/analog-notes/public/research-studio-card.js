/**
 * [INPUT]: 依赖 window.DoNoteEvidence、window.DoNoteStudioInspector、renderAiAnswerRich、askPdfExcerptTarget、records、put、marked/safeRichHtml 与 showDetail。
 * [OUTPUT]: 挂载 window.renderStudioAnswerCard，渲染三分区回答卡（TokenTag 头栏、点击直达全文高亮 / Shift+点击左栏同屏对照的行内 [E#] 溯源胶囊、严格三态核验、折叠证据链与模型思考、FollowUp 追问及反哺笔记飞轮动作）。
 * [POS]: 课题研究工坊中栏回答卡片渲染与引文胶囊装饰组件，与 research-studio.js 作用域与会话控制器按单一职责解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  function parseStructuredTail(rawAnswer) {
    let mainText = String(rawAnswer || '').trim();
    let citations = [];
    let followUps = [];
    const fenceRe = /```(donote-meta|json)\s*([\s\S]*?)```\s*$/i;
    const match = mainText.match(fenceRe);
    if (match) {
      const tag = String(match[1] || '').toLowerCase();
      try {
        const parsed = JSON.parse(match[2]);
        const hasCites = Array.isArray(parsed?.citations);
        const hasFollows = Array.isArray(parsed?.followUps);
        if (tag === 'donote-meta' || hasCites || hasFollows) {
          if (hasCites) citations = parsed.citations;
          if (hasFollows) followUps = parsed.followUps.filter(s => typeof s === 'string' && s.trim()).slice(0, 3);
          mainText = mainText.slice(0, match.index).trim();
        }
      } catch {}
    }
    return { mainText, citations, followUps };
  }

  function openCitationTarget(target, dialog, event) {
    // 统一交互：单击 = 同屏原文检视（不关工坊不断流），Shift/Alt+单击 = 全屏大阅读器 / 伴随独立窗
    if ((event?.shiftKey || event?.altKey) && window.DoNoteStudioInspector?.jumpToFullOrigin) {
      void window.DoNoteStudioInspector.jumpToFullOrigin(target);
      return;
    }
    if (window.DoNoteCompanionReader?.isActive?.()) {
      void window.DoNoteCompanionReader.focusCitation(target);
      return;
    }
    if (window.DoNoteStudioInspector?.openInViewer) {
      void window.DoNoteStudioInspector.openInViewer(target);
      return;
    }
    void window.DoNoteEvidence.openOrigin(target, () => dialog?.close());
  }

  function decorateInlineCitations(container, evidenceList, verifyMap, dialog) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      if (/\[E?\d{1,2}\]/i.test(walker.currentNode.data)) nodes.push(walker.currentNode);
    }
    for (const textNode of nodes) {
      if (textNode.parentElement?.closest('code, pre, .katex')) continue;
      const parts = textNode.data.split(/(\[E?\d{1,2}\])/gi);
      if (parts.length <= 1) continue;
      const frag = document.createDocumentFragment();
      for (const part of parts) {
        const m = part.match(/^\[E?(\d{1,2})\]$/i);
        if (!m) {
          frag.append(document.createTextNode(part));
          continue;
        }
        const idx = Number(m[1]) - 1;
        const ev = evidenceList[idx];
        if (!ev) {
          frag.append(document.createTextNode(part));
          continue;
        }
        const v = verifyMap.get(idx + 1) || { status: 'approx', badge: '未附引文句 · 建议核对' };
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'studio-cite-pill';
        btn.dataset.citeTrust = v.status;
        const prefix = v.status === 'verified' ? '✓' : v.status === 'approx' ? '≈' : '?';
        btn.textContent = `${prefix} E${idx + 1}·${ev.locLabel}`;
        btn.title = `【${v.badge}】${ev.title} (${ev.locLabel})\n“${(v.matchedQuote || ev.quote || '').slice(0, 180)}”\n点击全屏定位原文并高亮 · Shift+点击在左栏同屏对照`;
        btn.onclick = event => {
          const target = v.status === 'verified' && v.matchedQuote ? { ...ev, quote: v.matchedQuote } : ev;
          openCitationTarget(target, dialog, event);
        };
        frag.append(btn);
      }
      textNode.replaceWith(frag);
    }
  }

  function renderStudioAnswerCard({
    dialog,
    question,
    images = [],
    rawAnswer,
    reasoning,
    evidenceList,
    retrievalMeta,
    modelName,
    onFollowUp,
    onNoteCreated,
    onAddSourceKey
  }) {
    const emptyEl = dialog.querySelector('#studioChatEmpty');
    if (emptyEl) emptyEl.hidden = true;
    const { mainText, citations, followUps } = parseStructuredTail(rawAnswer);

    const verifyMap = new Map();
    const citedIndices = new Set();
    for (const m of mainText.matchAll(/\[E?(\d{1,2})\]/gi)) {
      const num = Number(m[1]);
      if (num >= 1 && num <= evidenceList.length) citedIndices.add(num);
    }
    for (const item of citations) {
      const num = Number(String(item?.id || item?.source || '').replace(/\D+/g, ''));
      if (num >= 1 && num <= evidenceList.length) {
        citedIndices.add(num);
        const res = window.DoNoteEvidence.verifyCitation(item.quote || '', evidenceList[num - 1]);
        verifyMap.set(num, { ...res, matchedQuote: item.quote || evidenceList[num - 1].quote });
      }
    }
    for (const num of citedIndices) {
      if (!verifyMap.has(num)) {
        const ev = evidenceList[num - 1];
        verifyMap.set(num, {
          status: 'approx',
          badge: ev.ocrApprox ? 'OCR 段落出处 · 未附引文' : '未附引文句 · 建议核对',
          matchedQuote: ev.quote
        });
      }
    }

    const citedEvidence = [...citedIndices].map(n => evidenceList[n - 1]).filter(Boolean);
    const exactVerifiedCount = [...verifyMap.values()].filter(v => v.status === 'verified').length;
    const groundedCount = [...verifyMap.values()].filter(v => v.status === 'verified' || v.status === 'approx').length;
    const tokenEst = window.DoNoteEvidence.estimateTokens(
      evidenceList.map(e => e.text).join('\n') + question + rawAnswer
    );

    const wrap = document.createElement('article');
    wrap.className = 'studio-exchange';

    const qRow = document.createElement('div');
    qRow.className = 'studio-user-q';
    if (Array.isArray(images) && images.length > 0) {
      const imgGrid = document.createElement('div');
      imgGrid.className = 'studio-user-images';
      images.forEach((img, idx) => {
        const thumb = document.createElement('img');
        thumb.src = img.dataUrl;
        thumb.alt = img.name || `图${idx + 1}`;
        thumb.title = `[图${idx + 1}] ${img.name || ''}（点击放大）`;
        thumb.onclick = () => window.DoNoteStudioComposer?.openImageLightbox?.(img.dataUrl, `[图${idx + 1}] ${img.name || ''}`);
        imgGrid.append(thumb);
      });
      qRow.append(imgGrid);
    }
    const qText = document.createElement('div');
    qText.textContent = question;
    qRow.append(qText);

    const card = document.createElement('div');
    card.className = 'studio-answer-card';

    const head = document.createElement('header');
    head.className = 'studio-card-meta';
    const trustLabel = citedIndices.size > 0
      ? (exactVerifiedCount < citedIndices.size
        ? `已核验 ${exactVerifiedCount}/${citedIndices.size} · 建议核对`
        : `核验出处 ${exactVerifiedCount}/${citedIndices.size}`)
      : (images?.length ? '仅基于附图分析 · 无文献出处' : '未引用具体段落 · 属模型推断');
    const trustGrounded = citedIndices.size > 0 && groundedCount > 0;
    head.innerHTML = `<span class="studio-token-tag">${esc(modelName)}</span>`
      + `<span class="studio-token-tag">${retrievalMeta.sourceCount} 份来源 · ${evidenceList.length} 段证据</span>`
      + (images?.length ? `<span class="studio-token-tag">附带 ${images.length} 张图</span>` : '')
      + `<span class="studio-token-tag">~${tokenEst} tokens</span>`
      + `<span class="studio-trust-tag ${trustGrounded ? 'is-grounded' : 'is-inferred'}">${esc(trustLabel)}</span>`;

    const body = document.createElement('div');
    body.className = 'studio-answer-body rich-content';
    if (typeof renderAiAnswerRich === 'function') {
      renderAiAnswerRich(body, mainText, [], null);
    } else {
      body.textContent = mainText;
    }
    decorateInlineCitations(body, evidenceList, verifyMap, dialog);

    let thinkFold = null;
    if (reasoning) {
      thinkFold = document.createElement('details');
      thinkFold.className = 'studio-fold studio-reasoning-fold';
      const thinkSum = document.createElement('summary');
      thinkSum.textContent = '模型思考过程';
      const thinkBody = document.createElement('div');
      thinkBody.className = 'studio-reasoning-body';
      thinkBody.textContent = reasoning;
      thinkFold.append(thinkSum, thinkBody);
    }

    const evFold = document.createElement('details');
    evFold.className = 'studio-fold';
    const evSum = document.createElement('summary');
    evSum.textContent = `证据链与原文核验（命中 ${evidenceList.length} 段，引用 ${citedIndices.size} 段）`;
    const evListHost = document.createElement('div');
    evListHost.className = 'studio-evidence-list';
    evidenceList.forEach((ev, i) => {
      const num = i + 1;
      const v = verifyMap.get(num) || { status: citedIndices.has(num) ? 'verified' : 'unused', badge: citedIndices.has(num) ? '已引用' : '候选上下文' };
      const item = document.createElement('div');
      item.className = 'studio-evidence-row';
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.className = 'studio-cite-pill';
      jump.dataset.citeTrust = v.status === 'unused' ? 'inferred' : v.status;
      jump.textContent = `[E${num}] ${ev.title} · ${ev.locLabel}`;
      jump.onclick = event => {
        const target = v.status === 'verified' && v.matchedQuote ? { ...ev, quote: v.matchedQuote } : ev;
        openCitationTarget(target, dialog, event);
      };
      const peek = document.createElement('button');
      peek.type = 'button';
      peek.className = 'studio-source-peek';
      peek.textContent = '同屏对照';
      peek.title = '在工坊左栏同屏对照原文，不离开当前对话';
      peek.onclick = () => {
        const target = v.status === 'verified' && v.matchedQuote ? { ...ev, quote: v.matchedQuote } : ev;
        if (window.DoNoteStudioInspector?.openInViewer) void window.DoNoteStudioInspector.openInViewer(target);
        else openCitationTarget(target, dialog, null);
      };
      const badge = document.createElement('span');
      badge.className = 'studio-ev-badge';
      badge.textContent = v.badge;
      const quote = document.createElement('blockquote');
      quote.textContent = (v.matchedQuote || ev.quote || '').slice(0, 240);
      item.append(jump, peek, badge, quote);
      evListHost.append(item);
    });
    evFold.append(evSum, evListHost);

    const procFold = document.createElement('details');
    procFold.className = 'studio-fold';
    procFold.innerHTML = `<summary>检索与推理过程</summary>`
      + `<p class="studio-proc-line">扫描勾选资料共 ${retrievalMeta.scannedChunks} 个语义切片（耗时 ${retrievalMeta.elapsedMs} ms）→ 多源均衡召回 Top-${evidenceList.length} 段 → 注入当前研究课题与自定义术语表 → 执行三态原文子串与词元覆盖率核验。</p>`;

    const defaultFollows = [
      '这些结论在实验条件或工艺前提上有哪些隐含假设？',
      '请把上述关键方案整理成优缺点对比表并标注 [E#]',
      '结合我的待解决课题，下一步最值得验证什么？'
    ];
    const followList = followUps.length ? followUps : defaultFollows;
    const followRow = document.createElement('div');
    followRow.className = 'studio-followups';
    for (const fq of followList) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'studio-followup-chip';
      chip.textContent = '追问：' + fq;
      chip.onclick = () => onFollowUp?.(fq);
      followRow.append(chip);
    }

    const actions = document.createElement('footer');
    actions.className = 'studio-card-actions';
    const buildNotePayload = () => {
      const links = window.DoNoteEvidence.toRecordEvidenceLinks(citedEvidence.length ? citedEvidence : evidenceList.slice(0, 4));
      const refLines = (citedEvidence.length ? citedEvidence : evidenceList.slice(0, 4))
        .map((e, i) => `- [E${i + 1}] ${e.title}（${e.locLabel}）：“${(e.quote || '').slice(0, 140)}”`)
        .join('\n');
      const fullMd = `### 研究提问\n${question}\n\n### 实证分析\n${mainText}\n\n### 核验出处\n${refLines}`;
      return { title: `研究推演：${question.slice(0, 48)}`, body: fullMd, ...links };
    };

    const mkBtn = (label, handler, cls = 'secondary') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.onclick = handler;
      return b;
    };

    actions.append(
      mkBtn('复制回答', async () => {
        try { await navigator.clipboard.writeText(mainText); toast('已复制 Markdown 回答'); } catch {}
      }),
      mkBtn('放入 AI 草稿箱', () => {
        const payload = buildNotePayload();
        window.DoNoteEvidence.saveDraft({ ...payload, kind: 'qa-synthesis', recordType: 'paper', tags: ['研究工坊', 'AI 实证'] });
        toast('已存入右侧「草稿箱」，核对后可一键入库');
      }),
      mkBtn('存为研究笔记', async () => {
        try {
          const payload = buildNotePayload();
          const saved = window.DoNoteEvidence.saveDraft({ ...payload, kind: 'qa-note', recordType: 'paper', tags: ['研究工坊'] });
          const rec = await window.DoNoteEvidence.acceptDraft(saved.id);
          await onNoteCreated?.(rec);
          toast('已保存为带双向出处链的研究笔记', { label: '查看笔记', run: () => { dialog?.close(); showDetail(rec.id); } });
        } catch (err) { toast(err.message); }
      }),
      mkBtn('追加到课题', async event => {
        try {
          const targetId = await askPdfExcerptTarget(event.currentTarget);
          if (!targetId) return;
          const target = records.find(r => r.id === targetId);
          if (!target) return;
          const payload = buildNotePayload();
          const mergedEvidence = [...(target.pdfEvidence || []), ...payload.pdfEvidence].slice(0, 240);
          const nextBody = [target.body || '', `\n---\n【研究工坊追问】${question}\n${mainText}`].filter(Boolean).join('\n');
          const nextHtml = typeof marked?.parse === 'function' && typeof safeRichHtml === 'function'
            ? safeRichHtml(marked.parse(nextBody, { breaks: true, gfm: true }))
            : undefined;
          await put({ ...target, body: nextBody, ...(nextHtml ? { bodyHtml: nextHtml } : {}), pdfEvidence: mergedEvidence });
          toast(`已连同 ${payload.pdfEvidence.length} 处原文出处追加至「${target.title}」`);
        } catch (err) { toast(err.message); }
      }),
      mkBtn('反哺为新来源', async () => {
        try {
          const payload = buildNotePayload();
          const draft = window.DoNoteEvidence.saveDraft({ ...payload, kind: 'flywheel-source', recordType: 'paper', tags: ['研究综述来源'] });
          const rec = await window.DoNoteEvidence.acceptDraft(draft.id);
          const newKey = window.DoNoteEvidence.sourceKeyOf(rec.id, '');
          await onAddSourceKey?.(newKey, rec);
          toast('已沉淀为新笔记并自动勾选进左侧资料源，可继续叠代深挖');
        } catch (err) { toast(err.message); }
      }, 'primary')
    );

    card.append(head, body, ...(thinkFold ? [thinkFold] : []), evFold, procFold, followRow, actions);
    wrap.append(qRow, card);
    const msgHost = dialog.querySelector('#studioMessages');
    msgHost.append(wrap);
    wrap.scrollIntoView({ block: 'nearest' });
  }

  window.renderStudioAnswerCard = renderStudioAnswerCard;
})();
