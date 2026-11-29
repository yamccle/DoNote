/**
 * [INPUT]: 读取当前 PDF 阅读会话、pdf-compare-prefetch.js 预译调度器与 PdfMathTranslate 桥。
 * [OUTPUT]: 提供 installPdfPageComparison，在保留目录/翻译/AI 侧栏的前提下渲染双栏可选词对照画布并同步阅读进度。
 * [POS]: PDF 阅读器整页对照视图控制器，默认启用智能保版面模式护航公式图表，支持多档模型即时热切换。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

function installPdfPageComparison(session, {button, layout, originalBar, tools, bar, leaveReflow}) {
  if (!window.PdfMathTranslate?.available) {
    button.hidden = true;
    return;
  }

  const pdfScroller = layout.querySelector('#pdfScroll');
  const annotationGroup = tools.querySelector('.pdf-annotation-tools');
  const menuToggle = bar.querySelector('#pdfViewMenuToggle');
  const view = document.createElement('section');
  view.className = 'pdf-page-comparison';
  view.setAttribute('aria-label', '整页对照翻译');
  view.hidden = true;
  view.innerHTML = '<header class="pdf-compare-toolbar">'
    + '<button type="button" class="secondary" data-return>返回 PDF</button>'
    + '<div class="pdf-toolbar-group" role="group" aria-label="对照翻页">'
    + '<button type="button" class="secondary" data-prev aria-label="对照上一页">‹</button>'
    + '<input type="number" min="1" step="1" aria-label="对照页码"><span data-total></span>'
    + '<button type="button" class="secondary" data-next aria-label="对照下一页">›</button></div>'
    + '<select aria-label="对照缩放"></select>'
    + '<select aria-label="对照翻译模型">'
    + '<option value="offline">快速离线</option>'
    + '<option value="tiny">本地极速 · 0.6B</option>'
    + '<option value="compact">本地均衡 · 1.7B</option>'
    + '<option value="large">本地精译 · 4B</option>'
    + '<option value="api">专用翻译 API（百度 / 微软）</option>'
    + '<option value="openai">AI 大模型</option></select>'
    + '<select aria-label="对照排版模式" title="智能保版面基于本地视觉模型精准保护行间公式、图表与多栏结构；纯文字长文可切至极速直排">'
    + '<option value="full">智能保版面（推荐）</option>'
    + '<option value="fast">极速直排</option></select>'
    + '<span role="status"></span><button type="button" class="secondary" data-retry hidden>重试</button></header>'
    + '<div class="pdf-compare-scroll" tabindex="0" aria-label="原文与译文页面">'
    + '<div class="pdf-compare-pages"><div class="pdf-compare-captions"><span>原始 PDF（可选词）</span>'
    + '<span>中文译文（可选词）</span></div><div class="pdf-compare-stack"></div></div></div>';
  if (pdfScroller) pdfScroller.after(view);
  else layout.append(view);

  const get = selector => view.querySelector(selector);
  const scroll = get('.pdf-compare-scroll');
  const pages = get('.pdf-compare-pages');
  const stack = get('.pdf-compare-stack');
  const input = get('input');
  const [zoom, engine, layoutSelect] = view.querySelectorAll('select');
  const zoomLevels = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
  addPdfZoomOptions(zoom, zoomLevels);
  const status = get('[role="status"]');
  const retry = get('[data-retry]');
  const prev = get('[data-prev]');
  const next = get('[data-next]');
  const total = session.pdf.numPages;
  input.max = String(total);
  get('[data-total]').textContent = '/ ' + total + ' 页';

  let state = null;
  let starting = false;
  let scrollFrame = 0;
  const memo = new Map();
  let memoBytes = 0;
  const memoLimit = 80 * 1024 * 1024;

  function syncMenuChrome(active) {
    button.setAttribute('aria-pressed', String(active));
    if (menuToggle) {
      menuToggle.setAttribute('aria-pressed', String(active));
      menuToggle.innerHTML = (active ? '整页对照' : '阅读模式') + ' <span aria-hidden="true">⌄</span>';
    }
  }

  function remember(key, result) {
    if (result.blob.size > memoLimit) return;
    forget(key);
    memo.set(key, result);
    memoBytes += result.blob.size;
    while (memo.size > 8 || memoBytes > memoLimit) forget(memo.keys().next().value);
  }

  function forget(key) {
    memoBytes -= memo.get(key)?.blob.size || 0;
    memo.delete(key);
  }

  const enginePreferenceKey = 'donote.pdf.comparison.engine';
  const layoutPreferenceKey = 'donote.pdf.comparison.layout.v2';
  const createTranslation = createCompareTranslationSpec;
  const placeholder = comparePlaceholder;
  const showError = compareShowError;
  const showSnippet = compareShowSnippet;

  function translationRecord(run, number) {
    const records = run.translation.records;
    if (!records.has(number)) records.set(number, {number, phase: 'checking', paragraphs: []});
    return records.get(number);
  }

  function position(run) {
    const row = run.rows[run.page - 1];
    return {
      page: run.page,
      scroll: Math.max(0, Math.min(1, (scroll.scrollTop - row.offsetTop) / Math.max(1, row.offsetHeight)))
    };
  }

  function adjustWidth(run) {
    if (!scroll.clientWidth) return;
    const heightChanged = run.height !== scroll.clientHeight;
    if (heightChanged) {
      run.height = scroll.clientHeight;
      pages.style.setProperty('--compare-window-height', run.height + 'px');
    }
    const fit = Math.max(152, (scroll.clientWidth - 38) / 2);
    const width = Math.round(fit * (Number(zoom.value) || 1));
    if (width === run.width) {
      if (heightChanged) refresh(run);
      return;
    }
    const anchor = position(run);
    run.width = width;
    pages.style.setProperty('--compare-page-width', width + 'px');
    scroll.scrollTop = run.rows[anchor.page - 1].offsetTop + run.rows[anchor.page - 1].offsetHeight * anchor.scroll;
    for (const slot of run.mounted.values()) drawSlot(run, slot);
    refresh(run);
  }

  function indexAt(run, offset) {
    let first = 0;
    let last = run.rows.length - 1;
    while (first < last) {
      const middle = Math.ceil((first + last) / 2);
      if (run.rows[middle].offsetTop <= offset) first = middle;
      else last = middle - 1;
    }
    return first;
  }

  function updateStatus(run) {
    const slot = run.mounted.get(run.page);
    const record = slot?.record;
    const working = run.job?.record;
    const message = slot?.renderError?.message || (record?.phase === 'pending' && working && working !== record
      ? '第 ' + run.page + ' 页等待翻译 · 正在处理第 ' + working.number + ' 页'
      : record?.status || '正在准备第 ' + run.page + ' 页…');
    if (status.textContent !== message) status.textContent = message;
    retry.hidden = !slot?.renderError && record?.phase !== 'error' && record?.phase !== 'partial';
  }

  function setStatus(run, record, phase, text) {
    record.phase = phase;
    record.status = text;
    if (state === run && run.mounted.get(run.page)?.record === record) updateStatus(run);
  }

  function activeSlot(run, slot) {
    return state === run && run.mounted.get(slot.number) === slot;
  }

  function drawSlot(run, slot) {
    if (!run.width) return;
    for (const [name, pdfPage, node] of [
      ['sourcePaint', slot.sourcePage, slot.source], ['targetPaint', slot.targetPage, slot.target]
    ]) {
      if (!pdfPage) continue;
      const job = slot[name];
      if (job?.width === run.width) continue;
      job?.render.cancel();
      job?.text?.cancel?.();
      const viewport = pdfPage.getViewport({scale: run.width / pdfPage.getViewport({scale: 1}).width});
      const canvas = createPdfPageCanvas(viewport);
      const render = pdfPage.render({
        canvasContext: canvas.getContext('2d', {alpha: false}),
        viewport,
        transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
      });
      const paint = slot[name] = {render, text: null, width: run.width};
      render.promise.then(async () => {
        if (!activeSlot(run, slot) || slot[name] !== paint) return;
        const layer = document.createElement('div');
        layer.className = 'pdf-text-layer textLayer';
        layer.style.setProperty('--scale-factor', viewport.scale);
        layer.style.setProperty('--total-scale-factor', viewport.scale);
        node.replaceChildren(canvas, layer);
        if (session.library?.TextLayer) {
          paint.text = new session.library.TextLayer({
            textContentSource: pdfPage.streamTextContent(),
            container: layer,
            viewport
          });
          await paint.text.render().catch(() => {});
        }
      }).catch(() => {
        if (!activeSlot(run, slot) || slot[name] !== paint) return;
        if (node === slot.target) {
          slot.targetPaint = null;
          const message = '译文页面无法显示，可重试加载。';
          slot.renderError = {message};
          placeholder(node, message);
          updateStatus(run);
        } else placeholder(node, '暂时无法显示原页。');
      });
    }
  }

  function markTranslated(run, record, result) {
    const phase = result.untranslated ? (result.skippedParagraphs ? 'error' : 'done') :
      (result.skippedParagraphs ? 'partial' : 'done');
    const message = result.untranslated
      ? (result.skippedParagraphs ? '第 ' + record.number + ' 页译文未完成，可点重试' : '第 ' + record.number + ' 页无需翻译（已保留原版面）')
      : '已翻译第 ' + record.number + ' 页' +
        (result.skippedParagraphs ? '，' + result.skippedParagraphs + ' 个段落保留原文。' : '');
    record.paragraphs.length = 0;
    record.error = '';
    record.hasResult = true;
    setStatus(run, record, phase, message);
  }

  async function renderTranslation(run, slot, result) {
    if (!activeSlot(run, slot)) return;
    slot.targetPaint?.render.cancel();
    slot.targetPaint?.text?.cancel?.();
    if (slot.task) void slot.task.destroy().catch(() => {});
    slot.targetPaint = slot.targetPage = slot.task = null;
    slot.renderError = null;
    const version = slot.targetVersion = (slot.targetVersion || 0) + 1;
    const stillCurrent = () => activeSlot(run, slot) && slot.targetVersion === version;
    if (result.untranslated && result.skippedParagraphs) {
      placeholder(slot.target, '本页未生成有效译文，可点击右上角「重试」或切换翻译源。');
      return;
    }
    if (result.untranslated && !(result.blob instanceof Blob && result.blob.size > 0)) {
      placeholder(slot.target, '没有可显示的译文。扫描页可先做识字。');
      return;
    }
    try {
      const task = await localPdfTask(session.library, result.blob, slot.controller.signal);
      if (!stillCurrent()) {
        await task.destroy().catch(() => {});
        return;
      }
      slot.task = task;
      const translated = await task.promise;
      if (translated.numPages !== 1) throw new Error('译文页数与原页不一致。');
      const translatedPage = await translated.getPage(1);
      if (!stillCurrent()) return;
      slot.targetPage = translatedPage;
      drawSlot(run, slot);
    } catch {
      if (!stillCurrent()) return;
      if (slot.task) void slot.task.destroy().catch(() => {});
      slot.task = null;
      const message = '译文文件无法打开，可重试生成。';
      slot.renderError = {message, invalid: true};
      placeholder(slot.target, message);
      updateStatus(run);
    }
  }

  async function translatePage(run, {record, translation, controller}) {
    const signal = controller.signal;
    const number = record.number;
    const mounted = () => {
      const slot = run.mounted.get(number);
      return state === run && slot?.record === record ? slot : null;
    };
    const progress = text => {
      if (!signal.aborted) setStatus(run, record, 'working', text);
    };
    try {
      if (!run.opening) {
        run.opening = window.PdfMathTranslate.open(run.blob, {
          signal: run.controller.signal,
          onProgress(text) {
            const current = run.job;
            if (current && !current.controller.signal.aborted) setStatus(run, current.record, 'working', text);
          }
        }).catch(error => {
          run.opening = null;
          throw error;
        });
      }
      const document = await run.opening;
      signal.throwIfAborted();
      const result = await document.translate(number, {
        preference: translation.preference,
        mode: translation.mode,
        glossary: translation.glossary,
        silentTask: true,
        signal,
        source: { fileId: session.file?.id, page: number, name: session.file?.name },
        onProgress(text) {
          progress(text);
          syncCompareTask(run, text, 'running', number);
        },
        onParagraph(text) {
          if (signal.aborted || !text?.trim()) return;
          record.paragraphs.push(text);
          const slot = mounted();
          if (slot && !slot.targetPage) showSnippet(slot, text);
          const msg = '第 ' + number + ' 页 · 已显示 ' + record.paragraphs.length + ' 段';
          setStatus(run, record, 'working', msg);
          syncCompareTask(run, msg, 'running', number);
        }
      });
      signal.throwIfAborted();
      const key = translation.key(number);
      remember(key, result);
      const saving = PdfPreviewCache.put('page', key, result).then(() => result);
      record.saving = saving;
      void saving.finally(() => {
        if (record.saving === saving) record.saving = null;
      });
      markTranslated(run, record, result);
      const slot = mounted();
      if (slot) void renderTranslation(run, slot, result);
    } catch (error) {
      if (signal.aborted) {
        record.paragraphs.length = 0;
        const slot = mounted();
        if (slot && !slot.targetPage) {
          slot.snippets = null;
          placeholder(slot.target, '等待翻译…');
        }
        setStatus(run, record, 'pending', '等待翻译第 ' + number + ' 页…');
        return;
      }
      record.error = error?.message || '译文暂不可用，请重试。';
      const slot = mounted();
      if (slot && !slot.targetPage) showError(slot, record.error);
      setStatus(run, record, 'error', '第 ' + number + ' 页翻译失败');
    }
  }

  function syncCompareTask(run, detailText, taskState = 'running', workingPage = run.page) {
    if (!window.DoNoteTasks || state !== run) return;
    const win = windowPagesAround(run.page, total, 5);
    const doneCount = win.filter(p => {
      const r = run.translation.records.get(p);
      return r && (r.phase === 'done' || r.phase === 'partial');
    }).length;
    const taskId = 'pdf2zh:doc:' + (session.file?.id || run.fingerprint);
    window.DoNoteTasks.upsert(taskId, {
      kind: 'translate',
      fileId: session.file?.id || null,
      profileId: session.profileId || null,
      page: workingPage,
      openWhileRunning: true,
      title: (session.file?.name ? session.file.name + ' · 整页翻译' : 'PDF 整页双语翻译'),
      detail: detailText || (`第 ${workingPage} 页 · 邻近 ±5 页已就绪 ${doneCount} / ${win.length}`),
      percent: taskState === 'done' ? 100 : Math.round((doneCount / Math.max(1, win.length)) * 100),
      state: taskState,
      onCancel: taskState === 'running' ? () => {
        run.userCancelled = true;
        clearTimeout(run.timer);
        run.job?.controller.abort();
        window.DoNoteTasks?.upsert?.(taskId, {
          kind: 'translate', fileId: session.file?.id || null, profileId: session.profileId || null, page: run.page,
          title: (session.file?.name ? session.file.name + ' · 整页翻译' : 'PDF 整页双语翻译'),
          detail: '已暂停预译（翻页或点重试可继续）', percent: null, state: 'cancelled', onCancel: null
        });
      } : null
    });
  }

  async function pickNextWindowRecord(run) {
    const win = windowPagesAround(run.page, total, 5);
    for (const num of win) {
      const rec = translationRecord(run, num);
      if (rec.phase === 'done' || rec.phase === 'partial' || rec.phase === 'error' || rec.phase === 'working') continue;
      if (rec.phase === 'checking') {
        const key = run.translation.key(num);
        const cached = memo.get(key) || await rec.saving || await PdfPreviewCache.get('page', key).catch(() => null);
        if (state !== run) return null;
        if (cached?.blob instanceof Blob) {
          remember(key, cached);
          markTranslated(run, rec, cached);
          const mountedSlot = run.mounted.get(num);
          if (mountedSlot) void renderTranslation(run, mountedSlot, cached);
          continue;
        }
        rec.phase = 'pending';
      }
      if (rec.phase === 'pending') return rec;
    }
    return null;
  }

  function queueTranslation(run) {
    if (state !== run || run.userCancelled) return;
    const current = translationRecord(run, run.page);
    if (run.job) {
      if ((current.phase === 'pending' && run.job.record !== current) ||
          Math.abs(run.job.record.number - run.page) > 5) {
        run.job.controller.abort();
      }
      return;
    }
    clearTimeout(run.timer);
    run.timer = setTimeout(async () => {
      if (state !== run || run.job || run.userCancelled) return;
      const record = await pickNextWindowRecord(run);
      if (state !== run || run.job || run.userCancelled) return;
      if (!record) {
        const win = windowPagesAround(run.page, total, 5);
        syncCompareTask(run, `当前第 ${run.page} 页及邻近 ±5 页（共 ${win.length} 页）均已就绪`, 'done', run.page);
        return;
      }
      const job = run.job = {record, translation: run.translation, controller: new AbortController()};
      const msg = record.number === run.page
        ? ('正在翻译第 ' + record.number + ' 页…')
        : ('正在后台预译邻近第 ' + record.number + ' 页…');
      setStatus(run, record, 'working', msg);
      syncCompareTask(run, msg, 'running', record.number);
      updateStatus(run);
      void translatePage(run, job).finally(() => {
        run.job = null;
        if (state === run) updateStatus(run);
        queueTranslation(run);
      });
    }, 0);
  }

  async function mountTranslation(run, slot) {
    const record = slot.record;
    const key = run.translation.key(slot.number);
    for (const paragraph of record.paragraphs) showSnippet(slot, paragraph);
    if (record.error) showError(slot, record.error);
    else if (!slot.snippets) {
      const message = {working: '正在翻译…', pending: '等待翻译…'}[record.phase];
      placeholder(slot.target, message || '正在读取译文…');
    }
    if (record.phase === 'checking' || record.hasResult) {
      const targetVersion = slot.targetVersion;
      const cached = memo.get(key) || await record.saving || await PdfPreviewCache.get('page', key);
      if (!activeSlot(run, slot) || slot.targetVersion !== targetVersion) return;
      if (cached?.blob instanceof Blob) {
        remember(key, cached);
        if (record.phase === 'checking') markTranslated(run, record, cached);
        void renderTranslation(run, slot, cached);
      } else if (record.phase === 'checking' || record.phase === 'done' || record.phase === 'partial') {
        record.hasResult = false;
        placeholder(slot.target, '等待翻译…');
        setStatus(run, record, 'pending', '等待翻译第 ' + slot.number + ' 页…');
      }
    }
    queueTranslation(run);
  }

  function mount(run, number) {
    if (run.mounted.has(number)) return;
    const row = run.rows[number - 1];
    row.removeAttribute('aria-hidden');
    const source = document.createElement('div');
    const target = document.createElement('div');
    source.dataset.source = '';
    target.dataset.target = '';
    row.append(source, target);
    placeholder(source, '正在打开原页…');
    const slot = {number, source, target, record: translationRecord(run, number), controller: new AbortController()};
    run.mounted.set(number, slot);
    void session.pdf.getPage(number).then(pdfPage => {
      if (!activeSlot(run, slot)) return;
      const viewport = pdfPage.getViewport({scale: 1});
      const offset = run.rows[run.page - 1].offsetTop;
      row.style.setProperty('--compare-page-ratio', viewport.width / viewport.height);
      if (number === total) pages.style.setProperty('--compare-last-ratio', viewport.width / viewport.height);
      if (number < run.page) scroll.scrollTop += run.rows[run.page - 1].offsetTop - offset;
      slot.sourcePage = pdfPage;
      drawSlot(run, slot);
    }).catch(() => {
      if (activeSlot(run, slot)) placeholder(source, '暂时无法显示原页。');
    });
    void mountTranslation(run, slot);
  }

  function unmount(run, slot) {
    run.mounted.delete(slot.number);
    slot.controller.abort();
    slot.sourcePaint?.render.cancel();
    slot.sourcePaint?.text?.cancel?.();
    slot.targetPaint?.render.cancel();
    slot.targetPaint?.text?.cancel?.();
    if (slot.task) void slot.task.destroy().catch(() => {});
    const row = run.rows[slot.number - 1];
    row.setAttribute('aria-hidden', 'true');
    row.replaceChildren();
  }

  function refresh(run) {
    if (state !== run || !run.width) return;
    const page = indexAt(run, scroll.scrollTop + 4) + 1;
    const end = indexAt(run, scroll.scrollTop + scroll.clientHeight) + 1;
    const changed = run.page !== page;
    run.page = page;
    if (session.page !== page) session.activatePage?.(page);
    if (document.activeElement !== input) input.value = String(page);
    prev.disabled = page === 1;
    next.disabled = page === total;
    const first = Math.max(1, page - 1);
    const last = Math.min(total, Math.max(page + 1, end));
    for (const slot of run.mounted.values()) {
      if (slot.number < first || slot.number > last) unmount(run, slot);
    }
    mount(run, page);
    for (let number = first; number <= last; number++) mount(run, number);
    updateStatus(run);
    queueTranslation(run);
    if (changed) scheduleReadingSave(session);
  }

  function jumpToPage(run, number, fraction = 0) {
    number = Math.min(total, Math.max(1, Math.round(number) || run.page));
    const row = run.rows[number - 1];
    scroll.scrollTo(scroll.scrollLeft, number === 1 && fraction === 0 ? 0 : row.offsetTop + fraction * row.offsetHeight);
    input.value = String(number);
    refresh(run);
  }

  function externalJump(number, fraction = 0) {
    if (state) jumpToPage(state, number, fraction);
  }

  function stop({background = false} = {}) {
    const run = state;
    if (!run) return;
    state = null;
    if (session.externalModeJump === externalJump) session.externalModeJump = null;
    syncMenuChrome(false);
    clearTimeout(run.timer);
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    run.job?.controller.abort();
    for (const slot of run.mounted.values()) unmount(run, slot);
    stack.replaceChildren();
    if (background && !run.userCancelled) {
      startCompareBgPrefetch({
        exitPage: run.page,
        total,
        translation: run.translation,
        opening: run.opening,
        blob: run.blob,
        docController: run.controller,
        fileId: session.file?.id,
        fileName: session.file?.name,
        profileId: session.profileId,
        fingerprint: run.fingerprint
      });
    } else {
      run.controller.abort();
    }
  }

  function leaveComparisonSync() {
    if (!state) return null;
    const anchor = position(state);
    stop({background: true});
    view.hidden = true;
    for (const node of [layout, originalBar, tools, bar]) node.hidden = false;
    if (pdfScroller) pdfScroller.hidden = false;
    if (annotationGroup) annotationGroup.hidden = false;
    return anchor;
  }
  session.leaveComparison = leaveComparisonSync;

  const resize = new ResizeObserver(() => { if (state) adjustWidth(state); });
  resize.observe(scroll);
  zoom.onchange = () => { if (state) adjustWidth(state); };
  scroll.addEventListener('wheel', event => {
    if ((!event.ctrlKey && !event.metaKey) || !state) return;
    event.preventDefault();
    const current = Math.round((Number(zoom.value) || 1) * 100);
    const nextPct = event.deltaY < 0
      ? zoomLevels.find(v => v > current) ?? zoomLevels[zoomLevels.length - 1]
      : [...zoomLevels].reverse().find(v => v < current) ?? zoomLevels[0];
    if (nextPct !== current) {
      zoom.value = String(nextPct / 100);
      adjustWidth(state);
    }
  }, {passive: false, signal: session.controller.signal});
  scroll.onscroll = () => {
    if (!state || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (state) refresh(state);
    });
  };

  prev.onclick = () => { if (state) jumpToPage(state, state.page - 1); };
  next.onclick = () => { if (state) jumpToPage(state, state.page + 1); };
  input.onchange = () => { if (state) jumpToPage(state, Number(input.value)); };
  input.onkeydown = event => { if (event.key === 'Enter') input.blur(); };

  function switchTranslationOption() {
    const run = state;
    if (!run) return;
    try {
      localStorage.setItem(enginePreferenceKey, engine.value);
      localStorage.setItem(layoutPreferenceKey, layoutSelect.value);
    } catch {}
    const comboKey = engine.value + ':' + layoutSelect.value;
    if (!run.engines.has(comboKey)) {
      run.engines.set(comboKey, createTranslation(run, engine.value, layoutSelect.value, session.profileId));
    }
    clearTimeout(run.timer);
    run.job?.controller.abort();
    run.userCancelled = false;
    run.translation = run.engines.get(comboKey);
    for (const slot of run.mounted.values()) unmount(run, slot);
    refresh(run);
  }
  engine.onchange = switchTranslationOption;
  layoutSelect.onchange = switchTranslationOption;
  window.addEventListener('donote-translation-settings-change', event => {
    if (!state) return;
    const prov = event.detail?.provider;
    const next = prov === 'openai' ? 'openai' : (prov === 'baidu' || prov === 'azure') ? 'api' : (event.detail?.localModel || 'compact');
    if (['offline', 'tiny', 'compact', 'large', 'api', 'openai'].includes(next)) engine.value = next;
    state.engines.clear();
    switchTranslationOption();
  }, {signal: session.controller.signal});
  window.addEventListener('donote-glossary-change', () => {
    if (!state) return;
    state.engines.clear();
    switchTranslationOption();
  }, {signal: session.controller.signal});

  retry.onclick = () => {
    const run = state;
    if (run) run.userCancelled = false;
    const slot = run?.mounted.get(run.page);
    if (!slot) return;
    if (slot.renderError && !slot.renderError.invalid) {
      slot.renderError = null;
      drawSlot(run, slot);
      updateStatus(run);
      return;
    }
    const record = slot.record;
    if (!slot.renderError && record.phase !== 'error' && record.phase !== 'partial') return;
    if (slot.renderError) {
      slot.renderError = null;
      record.hasResult = false;
      const key = run.translation.key(slot.number);
      forget(key);
      void PdfPreviewCache.delete('page', key);
    }
    record.error = '';
    record.paragraphs.length = 0;
    if (!slot.targetPage) {
      slot.snippets = null;
      placeholder(slot.target, '等待翻译…');
    }
    setStatus(run, record, 'pending', '正在重试第 ' + slot.number + ' 页…');
    queueTranslation(run);
  };

  async function returnToOriginalPdf() {
    const anchor = leaveComparisonSync();
    if (!anchor) return;
    await session.showPage(anchor.page, anchor.scroll);
    bar.querySelector('#pdfViewMenuToggle')?.focus({preventScroll: true});
  }
  get('[data-return]').onclick = returnToOriginalPdf;

  button.onclick = async () => {
    if (starting) return;
    if (state) {
      await returnToOriginalPdf();
      return;
    }
    starting = true;
    try {
      await stopCompareBgJob();
      await leaveReflow();
      session.controller.signal.throwIfAborted();
      const blob = session.sourceBlob;
      if (!blob?.size) {
        toast('PDF 原件尚未就绪。');
        return;
      }
      const viewport = (await session.pdf.getPage(session.page)).getViewport({scale: 1});
      session.controller.signal.throwIfAborted();
      await window.desktopTranslation?.ready?.().catch(() => {});
      session.controller.signal.throwIfAborted();
      let choice, savedLayout;
      try {
        choice = localStorage.getItem(enginePreferenceKey);
        savedLayout = localStorage.getItem(layoutPreferenceKey);
      } catch {}
      if (choice === 'gguf') choice = window.desktopTranslation?.localModelPreference?.() || 'compact';
      const configuredProvider = window.desktopTranslation?.provider?.();
      const defaultChoice = (configuredProvider === 'baidu' && window.desktopTranslation?.baiduConfigured?.()) || (configuredProvider === 'azure' && window.desktopTranslation?.azureConfigured?.()) ? 'api' :
        configuredProvider === 'openai' && window.desktopTranslation?.openaiConfigured?.() ? 'openai' :
        (window.desktopTranslation?.localConfigured?.() ? (window.desktopTranslation?.localModelPreference?.() || 'compact') : 'offline');
      engine.value = ['offline', 'tiny', 'compact', 'large', 'api', 'openai'].includes(choice) ? choice : defaultChoice;
      layoutSelect.value = savedLayout === 'fast' ? 'fast' : 'full';
      const fragment = document.createDocumentFragment();
      const rows = Array.from({length: total}, (_, index) => {
        const row = document.createElement('section');
        row.className = 'pdf-compare-row';
        row.dataset.comparePage = String(index + 1);
        row.setAttribute('aria-label', '第 ' + (index + 1) + ' 页');
        row.setAttribute('aria-hidden', 'true');
        fragment.append(row);
        return row;
      });
      const start = session.page;
      const fraction = session.scroll;
      state = {
        blob, fingerprint: pdfPreviewFingerprint(session), page: start,
        width: 0, rows, mounted: new Map(), engines: new Map(), controller: new AbortController()
      };
      const comboKey = engine.value + ':' + layoutSelect.value;
      state.translation = createTranslation(state, engine.value, layoutSelect.value, session.profileId);
      state.engines.set(comboKey, state.translation);
      stack.style.setProperty('--compare-default-ratio', viewport.width / viewport.height);
      pages.style.removeProperty('--compare-last-ratio');
      stack.replaceChildren(fragment);
      session.externalModeJump = externalJump;
      layout.hidden = false;
      tools.hidden = false;
      bar.hidden = false;
      originalBar.hidden = true;
      if (pdfScroller) pdfScroller.hidden = true;
      if (annotationGroup) annotationGroup.hidden = true;
      if (innerWidth < 1380) {
        layout.classList.add('hide-outline');
        tools.querySelector('#togglePdfOutline')?.setAttribute('aria-expanded', 'false');
      }
      syncMenuChrome(true);
      view.hidden = false;
      adjustWidth(state);
      jumpToPage(state, start, fraction);
      get('[data-return]').focus({preventScroll: true});
    } catch (error) {
      if (!session.controller.signal.aborted) toast(error.message || '无法打开整页对照。');
    } finally {
      starting = false;
    }
  };

  session.comparisonPosition = () => state ? position(state) : null;
  session.controller.signal.addEventListener('abort', () => {
    stop({background: false});
    void stopCompareBgJob();
    resize.disconnect();
    memo.clear();
  }, {once: true});
}
