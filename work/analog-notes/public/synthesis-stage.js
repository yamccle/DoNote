/**
 * [INPUT]: 读取 DoNoteEvidence 草稿箱、DoNoteStudioState 暂存提案与研究工坊对比表 DOM。
 * [OUTPUT]: 挂载 window.DoNoteSynthesisStage（W4 宽画布研究产出与 HITL 统一审批台），支持宽幅可编辑对比表导出与审批前原地修订。
 * [POS]: 解放 356px 窄右栏与 220px 聊天内嵌预览框的专属宽画布交互窗口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  let dialogEl = null;
  let activeTab = 'hitl';

  function ensureDialog() {
    if (dialogEl && dialogEl.isConnected) return dialogEl;
    dialogEl = document.createElement('dialog');
    dialogEl.id = 'synthesisStageDialog';
    dialogEl.setAttribute('aria-label', '宽画布研究产出与审批台');

    const head = document.createElement('div');
    head.className = 'stage-head';
    const title = document.createElement('strong');
    title.style.fontSize = '15.5px';
    title.textContent = '✦ 宽画布研究产出与审批台';

    const tabs = document.createElement('div');
    tabs.className = 'stage-tabs';
    tabs.setAttribute('role', 'tablist');
    const hitlTab = document.createElement('button');
    hitlTab.type = 'button'; hitlTab.role = 'tab'; hitlTab.dataset.stageTab = 'hitl';
    hitlTab.textContent = 'HITL 统一审批队列';
    hitlTab.onclick = () => switchTab('hitl');

    const matrixTab = document.createElement('button');
    matrixTab.type = 'button'; matrixTab.role = 'tab'; matrixTab.dataset.stageTab = 'matrix';
    matrixTab.textContent = '宽画布对比矩阵';
    matrixTab.onclick = () => switchTab('matrix');
    tabs.append(hitlTab, matrixTab);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.setAttribute('aria-label', '关闭宽画布审批台');
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => dialogEl.close();

    head.append(title, tabs, closeBtn);

    const body = document.createElement('div');
    body.id = 'synthesisStageBody';
    body.className = 'stage-body';

    dialogEl.append(head, body);
    document.body.append(dialogEl);
    return dialogEl;
  }

  function renderHitlQueue(body) {
    const pid = typeof appState !== 'undefined' ? appState?.activeId : '';
    const drafts = (window.DoNoteEvidence?.listDrafts?.(pid) || []).filter(d => d.state === 'pending');
    if (!drafts.length) {
      const p = document.createElement('p');
      p.className = 'section-note';
      p.textContent = '当前没有待审批的 Agent 提案或草稿。在研究工坊或空间停靠栏发起 /compare、/draft 后，所有变更会聚合于此供宽屏修订与审批。';
      body.append(p);
      return;
    }

    const toolbar = document.createElement('div');
    toolbar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px';
    const countInfo = document.createElement('span');
    countInfo.style.color = 'var(--muted)';
    countInfo.textContent = `共 ${drafts.length} 条待审批提案（支持审批前原地修改标题与正文）`;
    const approveAllBtn = document.createElement('button');
    approveAllBtn.type = 'button';
    approveAllBtn.className = 'primary';
    approveAllBtn.textContent = '全部批准入库';
    approveAllBtn.onclick = async () => {
      for (const d of drafts) await commitDraft(d, d.title, d.body || d.markdown || '');
      toast(`已批量批准 ${drafts.length} 条提案入库`);
      renderContent();
    };
    toolbar.append(countInfo, approveAllBtn);
    body.append(toolbar);

    for (const draft of drafts) {
      const card = document.createElement('article');
      card.className = 'stage-draft-card';
      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.value = draft.title || '研究提案';
      titleInput.style.cssText = 'font-size:15px;font-weight:600;padding:6px 10px;border-radius:8px;border:1px solid var(--field-border);background:var(--surface);color:var(--ink)';

      const editor = document.createElement('textarea');
      editor.className = 'stage-draft-editor';
      editor.value = draft.body || draft.markdown || JSON.stringify(draft.payload || {}, null, 2);

      const foot = document.createElement('div');
      foot.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:8px';
      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'secondary';
      rejectBtn.textContent = '拒绝丢弃';
      rejectBtn.onclick = () => {
        window.DoNoteEvidence?.updateDraftState?.(pid, draft.id, 'rejected');
        window.dispatchEvent(new Event('donote-ai-drafts-change'));
        renderContent();
      };
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'primary';
      approveBtn.textContent = '修订并批准入库';
      approveBtn.onclick = async () => {
        await commitDraft(draft, titleInput.value.trim() || draft.title, editor.value);
        toast('已批准入库：' + (titleInput.value.trim() || draft.title));
        renderContent();
      };
      foot.append(rejectBtn, approveBtn);
      card.append(titleInput, editor, foot);
      body.append(card);
    }
  }

  async function commitDraft(draft, title, bodyText) {
    const pid = typeof appState !== 'undefined' ? appState?.activeId : '';
    const note = {
      id: crypto.randomUUID(),
      type: 'paper',
      title: title || '研究产出',
      body: bodyText || '',
      date: typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10),
      tags: Array.isArray(draft.tags) && draft.tags.length ? draft.tags : ['研究工坊'],
      status: '已记录',
      pinned: false,
      attachments: [],
      updatedAt: new Date().toISOString()
    };
    await put(note);
    window.DoNoteEvidence?.updateDraftState?.(pid, draft.id, 'approved');
    window.dispatchEvent(new Event('donote-ai-drafts-change'));
    render();
  }

  function renderWideMatrix(body) {
    const srcTable = document.querySelector('#studioTableResult table');
    if (!srcTable) {
      const p = document.createElement('p');
      p.className = 'section-note';
      p.textContent = '当前尚未生成文献对比矩阵。请先在「课题研究工坊 → 对比表」抽取带出处对比矩阵，再点此宽画布展开编辑与导出。';
      body.append(p);
      return;
    }
    const clone = srcTable.cloneNode(true);
    for (const td of clone.querySelectorAll('td')) td.contentEditable = 'true';

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px';
    const hint = document.createElement('span');
    hint.style.color = 'var(--muted)';
    hint.textContent = '点击任意单元格即可原地修订内容，修改后可一键导出 Markdown 或存为研究笔记。';

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:8px';
    const toMd = () => {
      const rows = [...clone.querySelectorAll('tr')].map(tr =>
        '| ' + [...tr.children].map(c => (c.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()).join(' | ') + ' |'
      );
      if (rows.length > 1) {
        const cols = clone.querySelector('tr')?.children.length || 1;
        rows.splice(1, 0, '| ' + Array(cols).fill('---').join(' | ') + ' |');
      }
      return rows.join('\n');
    };
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button'; copyBtn.className = 'secondary'; copyBtn.textContent = '复制 Markdown 表格';
    copyBtn.onclick = async () => { try { await navigator.clipboard.writeText(toMd()); toast('对比矩阵已复制为 Markdown'); } catch {} };

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button'; saveBtn.className = 'primary'; saveBtn.textContent = '存为对比研究笔记';
    saveBtn.onclick = async () => {
      await put({
        id: crypto.randomUUID(),
        type: 'paper',
        title: '跨文献对比矩阵 · ' + (typeof today === 'function' ? today() : ''),
        body: toMd(),
        date: typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10),
        tags: ['对比矩阵', '研究工坊'],
        status: '已记录',
        pinned: false,
        attachments: [],
        updatedAt: new Date().toISOString()
      });
      render();
      toast('已保存宽画布对比矩阵为研究笔记');
    };
    btns.append(copyBtn, saveBtn);
    bar.append(hint, btns);

    const wrap = document.createElement('div');
    wrap.className = 'stage-table-wrap';
    wrap.append(clone);
    body.append(bar, wrap);
  }

  function renderContent() {
    if (!dialogEl) return;
    for (const btn of dialogEl.querySelectorAll('[data-stage-tab]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.stageTab === activeTab));
    }
    const body = dialogEl.querySelector('#synthesisStageBody');
    body.replaceChildren();
    if (activeTab === 'matrix') renderWideMatrix(body);
    else renderHitlQueue(body);
  }

  function switchTab(tab) {
    activeTab = tab === 'matrix' ? 'matrix' : 'hitl';
    renderContent();
  }

  function open(tab = 'hitl') {
    ensureDialog();
    activeTab = tab === 'matrix' ? 'matrix' : 'hitl';
    renderContent();
    if (!dialogEl.open) dialogEl.showModal();
  }

  // 自动向研究工坊右栏注入「⤢ 宽画布」展开按钮
  function injectStudioExpandBtn() {
    const toolsHead = document.querySelector('#studioToolsPane .studio-tool-groups, #studioToolsPane .studio-pane-head');
    if (!toolsHead || toolsHead.querySelector('#studioExpandStageBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'studioExpandStageBtn';
    btn.className = 'secondary';
    btn.style.cssText = 'margin-left:auto;padding:3px 9px;font-size:12px';
    btn.textContent = '⤢ 宽画布';
    btn.title = '在宽画布交互窗口中编辑对比矩阵或统一审批 HITL 草稿';
    btn.onclick = () => {
      const hasTable = Boolean(document.querySelector('#studioTableResult table'));
      open(hasTable ? 'matrix' : 'hitl');
    };
    toolsHead.append(btn);
  }

  const mo = new MutationObserver(() => injectStudioExpandBtn());
  if (document.body) mo.observe(document.body, { childList: true, subtree: true });

  window.DoNoteSynthesisStage = { open, close: () => dialogEl?.close() };
})();
