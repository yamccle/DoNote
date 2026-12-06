/**
 * [INPUT]: 读取 records、appState、put/render 与 topWorkspaceModal，接收阅读器划选摘录与页码上下文。
 * [OUTPUT]: 挂载 window.DoNoteScratchpad（W3 悬浮随手研读笔记板），支持跨阅读器/研究工坊常驻、拖拽定位、一键追加带出处摘录与 Ctrl+S 原地保存。
 * [POS]: 解决精读过程中「划词 → 弹窗选目标 → 跳详情 → 返回」流程断裂的独立悬浮交互窗口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const PINNED_KEY = 'donote-scratchpad-record-v1';
  let boxEl = null;
  let selectEl = null;
  let areaEl = null;
  let statusEl = null;
  let pinnedId = '';
  let dirty = false;
  let saveTimer = 0;

  function loadPinnedId() {
    try { return localStorage.getItem(PINNED_KEY) || ''; } catch { return ''; }
  }
  function savePinnedId(id) {
    pinnedId = id || '';
    try { localStorage.setItem(PINNED_KEY, pinnedId); } catch {}
  }

  function activeRecord() {
    if (typeof records === 'undefined' || !Array.isArray(records)) return null;
    return records.find(r => r.id === pinnedId) || null;
  }

  function ensureParent() {
    if (!boxEl) return;
    const parent = (typeof topWorkspaceModal === 'function' ? topWorkspaceModal() : null) || document.body;
    if (boxEl.parentElement !== parent) parent.append(boxEl);
  }

  function syncOptions() {
    if (!selectEl) return;
    const list = (typeof records !== 'undefined' && Array.isArray(records))
      ? records.filter(r => !r.flashcardKind && ['paper', 'issue', 'journal', 'study', 'plan'].includes(r.type)).slice(0, 60)
      : [];
    selectEl.replaceChildren(new Option('选择或新建研读笔记…', ''));
    for (const r of list) {
      selectEl.append(new Option((r.title || '未命名').slice(0, 28), r.id, false, r.id === pinnedId));
    }
    if (pinnedId && !list.some(r => r.id === pinnedId)) {
      const rec = activeRecord();
      if (rec) selectEl.append(new Option((rec.title || '未命名').slice(0, 28), rec.id, true, true));
    }
  }

  function loadBody() {
    const rec = activeRecord();
    if (!areaEl) return;
    areaEl.value = rec ? (rec.body || '') : '';
    dirty = false;
    if (statusEl) statusEl.textContent = rec ? '已关联：' + (rec.title || '未命名').slice(0, 18) : '点「+ 新建」开始随手记录';
  }

  async function saveNow(silent = false) {
    clearTimeout(saveTimer);
    if (!areaEl) return;
    let rec = activeRecord();
    if (!rec) {
      const text = areaEl.value.trim();
      if (!text) return;
      const firstLine = text.split(/\r?\n/).find(l => l.trim())?.replace(/^#+\s*/, '').slice(0, 40) || '研读随记';
      rec = {
        id: crypto.randomUUID(),
        type: 'paper',
        title: firstLine,
        body: areaEl.value,
        date: typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10),
        tags: ['研读笔记'],
        status: '进行中',
        pinned: false,
        attachments: [],
        updatedAt: new Date().toISOString()
      };
      await put(rec);
      savePinnedId(rec.id);
      syncOptions();
      dirty = false;
      if (statusEl) statusEl.textContent = '已新建并保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      if (!silent) toast('已保存为新研读笔记「' + rec.title + '」');
      return;
    }
    if (!dirty && areaEl.value === (rec.body || '')) return;
    const next = { ...rec, body: areaEl.value, richBody: '', updatedAt: new Date().toISOString() };
    await put(next);
    Object.assign(rec, next);
    dirty = false;
    if (statusEl) statusEl.textContent = '✓ 已保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    if (!silent) toast('随手研读笔记已保存');
  }

  function ensureDom() {
    if (boxEl && boxEl.isConnected) return boxEl;
    boxEl = document.createElement('section');
    boxEl.id = 'donoteScratchpad';
    boxEl.className = 'donote-scratchpad';
    boxEl.setAttribute('aria-label', '悬浮随手研读笔记板');
    boxEl.hidden = true;

    const head = document.createElement('div');
    head.className = 'donote-scratchpad-head';
    const title = document.createElement('strong');
    title.textContent = '✎ 研读笔记板';

    selectEl = document.createElement('select');
    selectEl.className = 'donote-scratchpad-select';
    selectEl.setAttribute('aria-label', '锁定目标笔记');
    selectEl.onchange = async () => {
      if (dirty) await saveNow(true);
      savePinnedId(selectEl.value);
      loadBody();
    };

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'secondary';
    newBtn.style.padding = '3px 8px';
    newBtn.textContent = '+ 新建';
    newBtn.onclick = async () => {
      if (dirty) await saveNow(true);
      savePinnedId('');
      syncOptions();
      loadBody();
      areaEl.focus();
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.setAttribute('aria-label', '收起研读笔记板');
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => close();

    head.append(title, selectEl, newBtn, closeBtn);

    // Drag to reposition
    head.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 || ev.target.closest('select, button')) return;
      ev.preventDefault();
      head.setPointerCapture(ev.pointerId);
      const rect = boxEl.getBoundingClientRect();
      const ox = ev.clientX - rect.left;
      const oy = ev.clientY - rect.top;
      const onMove = mv => {
        const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, mv.clientX - ox));
        const top = Math.max(8, Math.min(window.innerHeight - 60, mv.clientY - oy));
        boxEl.style.left = left + 'px';
        boxEl.style.top = top + 'px';
        boxEl.style.right = 'auto';
        boxEl.style.bottom = 'auto';
      };
      const onUp = () => {
        head.removeEventListener('pointermove', onMove);
        head.removeEventListener('pointerup', onUp);
      };
      head.addEventListener('pointermove', onMove);
      head.addEventListener('pointerup', onUp);
    });

    areaEl = document.createElement('textarea');
    areaEl.className = 'donote-scratchpad-area';
    areaEl.placeholder = '边读 PDF / PPT / 视频边随手记录；阅读器选中文字点「存笔记」将自动带页码追加至此（Ctrl+S 立即保存）…';
    areaEl.addEventListener('input', () => {
      dirty = true;
      if (statusEl) statusEl.textContent = '编辑中…';
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { void saveNow(true); }, 1800);
    });
    areaEl.addEventListener('keydown', ev => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        void saveNow(false);
      }
    });

    const foot = document.createElement('div');
    foot.className = 'donote-scratchpad-foot';
    statusEl = document.createElement('span');
    statusEl.textContent = '就绪';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'primary';
    saveBtn.style.padding = '4px 12px';
    saveBtn.textContent = '保存';
    saveBtn.onclick = () => void saveNow(false);
    foot.append(statusEl, saveBtn);

    boxEl.append(head, areaEl, foot);
    document.body.append(boxEl);
    return boxEl;
  }

  function open(recordId) {
    ensureDom();
    if (recordId) savePinnedId(recordId);
    else if (!pinnedId) pinnedId = loadPinnedId();
    ensureParent();
    syncOptions();
    loadBody();
    boxEl.hidden = false;
    areaEl?.focus();
  }

  function close() {
    if (dirty) void saveNow(true);
    if (boxEl) boxEl.hidden = true;
  }

  function toggle() {
    if (boxEl && !boxEl.hidden) close();
    else open();
  }

  async function appendExcerpt(picked, session) {
    if (!picked?.quote) return;
    open();
    const docName = session?.file?.name || '文献';
    const pageTag = picked.page ? ` [P.${picked.page}]` : '';
    const block = `\n> ${picked.quote.trim()}\n— 来源：${docName}${pageTag}\n`;
    areaEl.value = (areaEl.value ? areaEl.value.trimEnd() + '\n' : '') + block;
    dirty = true;
    areaEl.scrollTop = areaEl.scrollHeight;
    await saveNow(false);
  }

  // Follow top modal when dialogs open/close so scratchpad stays accessible above #reader / Studio
  document.addEventListener('beforetoggle', () => {
    if (boxEl && !boxEl.hidden) requestAnimationFrame(ensureParent);
  }, true);

  window.DoNoteScratchpad = {
    open,
    close,
    toggle,
    isOpen: () => Boolean(boxEl && !boxEl.hidden),
    appendExcerpt,
    pinRecord: id => { savePinnedId(id); syncOptions(); loadBody(); }
  };
})();
