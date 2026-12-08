/**
 * [INPUT]: 依赖 window.DoNoteNotesStudioHost、records 与 toast。
 * [OUTPUT]: 挂载 window.DoNoteNotesStudioPopovers，提供 [[ 多模态双链悬浮选择器、本机 AI 写作助手浮层与 md-preview.js 所见即所得升级桥。
 * [POS]: Notes Studio 浮层交互与预览器集成模块，保持 notes-studio-ui.js 聚焦核心三栏画布编排。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const host = () => window.DoNoteNotesStudioHost;
  const notify = msg => { try { if (typeof toast === 'function') toast(String(msg)); } catch {} };

  function createLinkPopoverController(dialog, callbacks) {
    let el = null;
    let triggerMode = 'toolbar';
    let filterKind = 'all';
    let selectedIdx = 0;
    let candidates = [];

    function ensure() {
      if (el && el.isConnected) return el;
      el = document.createElement('div');
      el.id = 'nsLinkPopover';
      el.className = 'ns-popover';
      el.hidden = true;
      el.innerHTML = `
        <div class="ns-popover-head">
          <input type="search" class="ns-search-input" id="nsLinkSearch" placeholder="搜索笔记、PDF 论文、视频或网页…" aria-label="搜索要关联的资料">
          <div class="ns-popover-filters">
            <button type="button" class="ns-btn is-active" data-lkind="all">全部</button>
            <button type="button" class="ns-btn" data-lkind="note">笔记</button>
            <button type="button" class="ns-btn" data-lkind="pdf">PDF 文献</button>
            <button type="button" class="ns-btn" data-lkind="media">视频/PPT</button>
          </div>
        </div>
        <div class="ns-popover-list" id="nsLinkCandList"></div>
      `;
      dialog.append(el);
      const search = el.querySelector('#nsLinkSearch');
      search.addEventListener('input', () => { selectedIdx = 0; renderList(search.value); });
      search.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') { ev.preventDefault(); close(); return; }
        if (ev.key === 'ArrowDown') { ev.preventDefault(); selectedIdx = Math.min(candidates.length - 1, selectedIdx + 1); highlight(); return; }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); selectedIdx = Math.max(0, selectedIdx - 1); highlight(); return; }
        if (ev.key === 'Enter' && candidates[selectedIdx]) { ev.preventDefault(); choose(candidates[selectedIdx]); }
      });
      el.querySelectorAll('[data-lkind]').forEach(btn => {
        btn.onclick = () => {
          filterKind = btn.dataset.lkind;
          el.querySelectorAll('[data-lkind]').forEach(b => b.classList.toggle('is-active', b === btn));
          selectedIdx = 0;
          renderList(search.value);
        };
      });
      return el;
    }

    function renderList(q) {
      const list = el.querySelector('#nsLinkCandList');
      candidates = host().searchLinkCandidates(q, filterKind, callbacks.getActiveRecordId());
      list.replaceChildren();
      if (!candidates.length) {
        const p = document.createElement('p');
        p.style.cssText = 'padding:14px;font-size:12px;color:var(--muted);text-align:center;margin:0;';
        p.textContent = '未找到可关联的笔记或资料';
        list.append(p);
        return;
      }
      candidates.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ns-cand-item' + (idx === selectedIdx ? ' is-selected' : '');
        const copy = document.createElement('span');
        copy.className = 'ns-cand-copy';
        const strong = document.createElement('strong');
        strong.textContent = item.title;
        const small = document.createElement('small');
        small.textContent = item.subtitle;
        copy.append(strong, small);
        const badge = document.createElement('span');
        badge.className = 'ns-link-badge';
        badge.textContent = item.badge;
        btn.append(copy, badge);
        btn.onclick = () => choose(item);
        list.append(btn);
      });
    }

    function highlight() {
      el?.querySelectorAll('.ns-cand-item').forEach((node, idx) => node.classList.toggle('is-selected', idx === selectedIdx));
    }

    function choose(item) {
      close();
      callbacks.onSelect(item, triggerMode);
    }

    function open(mode = 'toolbar') {
      if (!callbacks.getActiveRecordId()) return;
      triggerMode = mode;
      filterKind = 'all';
      selectedIdx = 0;
      const pop = ensure();
      pop.querySelectorAll('[data-lkind]').forEach(b => b.classList.toggle('is-active', b.dataset.lkind === 'all'));
      const anchor = dialog.querySelector('#nsInsertLinkBtn');
      const rect = anchor.getBoundingClientRect();
      pop.style.left = Math.min(window.innerWidth - 404, Math.max(12, rect.left)) + 'px';
      pop.style.top = Math.min(window.innerHeight - 412, rect.bottom + 6) + 'px';
      pop.hidden = false;
      const search = pop.querySelector('#nsLinkSearch');
      search.value = '';
      renderList('');
      setTimeout(() => search.focus(), 10);
    }

    function close() {
      if (el) el.hidden = true;
      callbacks.onClose?.();
    }

    return { open, close, isOpen: () => Boolean(el && !el.hidden) };
  }

  function createAiPanelController(dialog, callbacks) {
    let el = null;
    let abortCtrl = null;
    let lastResult = '';

    function ensure() {
      if (el && el.isConnected) return el;
      el = document.createElement('div');
      el.id = 'nsAiPanel';
      el.className = 'ns-ai-panel';
      el.hidden = true;
      el.innerHTML = `
        <div class="ns-ai-head">
          <span>✦ AI 学术写作助手</span>
          <button type="button" class="ns-btn" id="nsAiCloseBtn">关闭</button>
        </div>
        <div class="ns-ai-body">
          <div class="ns-ai-presets">
            <button type="button" class="ns-btn" data-ai-act="polish">润色优化</button>
            <button type="button" class="ns-btn" data-ai-act="expand">学术扩写</button>
            <button type="button" class="ns-btn" data-ai-act="summarize">提炼要点</button>
            <button type="button" class="ns-btn" data-ai-act="latex">转 LaTeX 公式</button>
            <button type="button" class="ns-btn" data-ai-act="translate">中英互译</button>
          </div>
          <textarea class="ns-ai-input" id="nsAiCustomPrompt" placeholder="或输入自定义要求，例如：把选中段落整理成对比表格…"></textarea>
          <div class="ns-ai-output" id="nsAiOutput" hidden></div>
          <div class="ns-ai-foot">
            <button type="button" class="ns-btn is-primary" id="nsAiRunBtn">生成</button>
            <button type="button" class="ns-btn" id="nsAiReplaceBtn" hidden>替换选中</button>
            <button type="button" class="ns-btn is-primary" id="nsAiInsertBtn" hidden>插入正文</button>
          </div>
        </div>
      `;
      dialog.append(el);
      el.querySelector('#nsAiCloseBtn').onclick = () => close();
      el.querySelectorAll('[data-ai-act]').forEach(btn => { btn.onclick = () => void run(btn.dataset.aiAct, ''); });
      el.querySelector('#nsAiRunBtn').onclick = () => void run('polish', el.querySelector('#nsAiCustomPrompt').value);
      el.querySelector('#nsAiReplaceBtn').onclick = () => { if (lastResult) { callbacks.onReplace(lastResult); close(); } };
      el.querySelector('#nsAiInsertBtn').onclick = () => { if (lastResult) { callbacks.onInsert(lastResult); close(); } };
      return el;
    }

    async function run(action, customPrompt) {
      if (abortCtrl) { try { abortCtrl.abort(); } catch {} }
      abortCtrl = new AbortController();
      lastResult = '';
      const out = el.querySelector('#nsAiOutput');
      const repBtn = el.querySelector('#nsAiReplaceBtn');
      const insBtn = el.querySelector('#nsAiInsertBtn');
      out.hidden = false; out.textContent = 'AI 思考与生成中…';
      repBtn.hidden = true; insBtn.hidden = true;
      try {
        const selectedText = callbacks.getSelectionText();
        const result = await host().runAiAssist({
          action, selectedText, fullMarkdown: callbacks.getFullMarkdown(),
          customPrompt, signal: abortCtrl.signal, onDelta: acc => { out.textContent = acc; }
        });
        lastResult = result; out.textContent = result;
        repBtn.hidden = !selectedText; insBtn.hidden = false;
      } catch (err) {
        if (err?.name !== 'AbortError') out.textContent = err?.message || 'AI 生成失败';
      } finally { abortCtrl = null; }
    }

    function open() {
      if (!callbacks.getActiveRecordId()) return;
      const panel = ensure();
      panel.hidden = false;
      panel.querySelector('#nsAiCustomPrompt').focus();
    }

    function close() {
      if (abortCtrl) { try { abortCtrl.abort(); } catch {} abortCtrl = null; }
      if (el) el.hidden = true;
    }

    return { open, close, isOpen: () => Boolean(el && !el.hidden) };
  }

  function attachToMdPreview(ctx, openStudioRecord) {
    if (!ctx?.actions || !ctx?.panel) return null;
    const wysiwygStage = document.createElement('div');
    wysiwygStage.className = 'md-wysiwyg-stage donote-milkdown-host';
    wysiwygStage.hidden = true;
    const card = document.createElement('div');
    card.className = 'md-wysiwyg-card';
    wysiwygStage.append(card);
    ctx.panel.append(wysiwygStage);

    let mode = 'read', previewEditor = null;
    const wysiwygBtn = document.createElement('button');
    wysiwygBtn.type = 'button'; wysiwygBtn.className = 'secondary';
    wysiwygBtn.textContent = '所见即所得';
    wysiwygBtn.title = '使用 Milkdown 所见即所得编辑器直接修改文档';

    const studioBtn = document.createElement('button');
    studioBtn.type = 'button'; studioBtn.className = 'secondary';
    studioBtn.textContent = '写作台 ↗';
    studioBtn.title = '在沉浸式笔记写作台中打开（带大纲、双链与 AI 助手）';

    const findOwner = () => (typeof records !== 'undefined' && Array.isArray(records))
      ? records.find(r => (r.attachments || []).some(a => a.id === ctx.state.file?.id)) : null;

    const saveWysiwyg = async () => {
      if (!previewEditor) return;
      ctx.source.value = previewEditor.getMarkdown();
      ctx.state.editing = true;
      await ctx.save();
    };

    const enterWysiwyg = async () => {
      if (ctx.state.editing) ctx.exitEdit();
      mode = 'wysiwyg'; ctx.body.hidden = true; ctx.edit.hidden = true; wysiwygStage.hidden = false;
      wysiwygBtn.textContent = '退出所见即所得'; wysiwygBtn.classList.add('is-active');
      try {
        const mod = await host().ensureEngine();
        if (previewEditor) { try { await previewEditor.destroy(); } catch {} }
        card.replaceChildren();
        const ownerRec = findOwner();
        previewEditor = await mod.createDoNoteMilkdownEditor({
          root: card, defaultValue: ctx.state.text || '',
          onUploadImage: ownerRec ? (file => host().uploadImageForNote(ownerRec.id, file)) : null,
          resolveImageUrl: ownerRec ? (src => host().resolveImageUrl(ownerRec.id, src)) : null,
          onMarkdownChange: nextMd => { ctx.source.value = nextMd; ctx.state.dirty = nextMd !== ctx.state.text; ctx.saveButton.hidden = false; },
          onLinkClick: href => { void host().navigateDonoteLink(href); }
        });
        ctx.saveButton.hidden = false;
        ctx.saveButton.onclick = () => void (mode === 'wysiwyg' ? saveWysiwyg() : ctx.save());
      } catch (err) {
        notify(err?.message || '无法启动所见即所得编辑');
        await exitWysiwyg();
      }
    };

    const exitWysiwyg = async () => {
      mode = 'read';
      if (previewEditor) { try { await previewEditor.destroy(); } catch {} previewEditor = null; }
      wysiwygStage.hidden = true; wysiwygBtn.textContent = '所见即所得'; wysiwygBtn.classList.remove('is-active');
      ctx.saveButton.hidden = true; ctx.saveButton.onclick = () => void ctx.save();
      ctx.renderBody();
    };

    wysiwygBtn.onclick = async () => {
      if (mode === 'read') void enterWysiwyg();
      else {
        if (ctx.state.dirty && !(await donoteConfirm('有未保存修改，确定退出所见即所得编辑？', { title: '未保存的修改', confirmText: '退出编辑', danger: true }))) return;
        ctx.state.dirty = false;
        void exitWysiwyg();
      }
    };
    studioBtn.onclick = async () => {
      const ownerRec = findOwner();
      if (!ownerRec) { notify('未找到该附件所属记录。'); return; }
      ctx.reader?.close?.();
      await openStudioRecord(ownerRec.id);
    };

    ctx.actions.insertBefore(studioBtn, ctx.actions.firstChild);
    ctx.actions.insertBefore(wysiwygBtn, studioBtn);

    // 若用户在所见即所得态下直接切换「编辑」或「思维导图」，平滑收起所见即所得画布避免重叠
    const onActionsClick = ev => {
      const btn = ev.target.closest('button');
      if (!btn || btn === wysiwygBtn || btn === studioBtn || mode !== 'wysiwyg') return;
      const txt = (btn.textContent || '').trim();
      if (txt === '编辑' || txt === '思维导图' || txt === '返回正文') {
        void exitWysiwyg();
      }
    };
    ctx.actions.addEventListener('click', onActionsClick, true);

    return {
      cleanup: () => {
        ctx.actions.removeEventListener('click', onActionsClick, true);
        if (previewEditor) { try { previewEditor.destroy(); } catch {} previewEditor = null; }
        wysiwygStage.remove();
      }
    };
  }

  window.DoNoteNotesStudioPopovers = { createLinkPopoverController, createAiPanelController, attachToMdPreview };
})();
