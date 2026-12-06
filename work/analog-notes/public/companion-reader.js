/**
 * [INPUT]: 监听 BroadcastChannel('donote-companion-v1') 与 URL ?companion=1 参数，读取 readingSession、records 与宿主 WebView2 postMessage。
 * [OUTPUT]: 挂载 window.DoNoteCompanionReader（W6 原生/同源可分离伴随阅读器），支持一键分离当前阅读文档至独立窗口并接收主窗研究工坊 [E#] 实时跨窗跳页与高亮指令。
 * [POS]: 打破单层 #reader 模态限制的跨窗协同引擎，让双屏/宽屏下「左工坊 + 右原 PDF 实时联动」成为现实。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const CHANNEL_NAME = 'donote-companion-v1';
  const params = new URLSearchParams(location.search);
  const isCompanionWindow = params.get('companion') === '1';
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  let companionAlive = false;
  let companionLastSeen = 0;

  function findAttachmentById(fileId) {
    if (!fileId || typeof records === 'undefined' || !Array.isArray(records)) return null;
    for (const r of records) {
      const hit = (r.attachments || []).find(a => a.id === fileId);
      if (hit) return { record: r, file: hit };
    }
    return null;
  }

  async function openTargetInThisWindow({ fileId, page, quote }) {
    const found = findAttachmentById(fileId);
    if (!found) return;
    if (typeof openAttachment === 'function') {
      if (!($('reader')?.open && typeof readingSession !== 'undefined' && readingSession?.file?.id === fileId)) {
        await openAttachment(found.file);
      }
      if (page && typeof readingSession !== 'undefined' && readingSession?.showPage) {
        await readingSession.showPage(Number(page));
      }
      if (quote && typeof flashPdfQuote === 'function' && page) {
        await flashPdfQuote(Number(page), quote);
      }
    }
  }

  if (isCompanionWindow) {
    document.documentElement.classList.add('donote-companion-mode');
    const style = document.createElement('style');
    style.textContent = 'html.donote-companion-mode #workspaceRail,html.donote-companion-mode .topbar,html.donote-companion-mode #spatialTabStrip{display:none!important}html.donote-companion-mode .shell{margin-left:0!important}';
    document.head.append(style);

    channel?.addEventListener('message', ev => {
      const msg = ev.data || {};
      if (msg.type === 'ping') {
        channel.postMessage({ type: 'pong', at: Date.now() });
      } else if (msg.type === 'focus-citation' && msg.fileId) {
        void openTargetInThisWindow(msg);
      }
    });
    window.addEventListener('beforeunload', () => {
      try { channel?.postMessage({ type: 'companion-closed' }); } catch {}
    });

    const bootCompanion = () => {
      if (typeof ready === 'undefined' || !ready) { setTimeout(bootCompanion, 160); return; }
      channel?.postMessage({ type: 'pong', at: Date.now() });
      const fileId = params.get('fileId') || '';
      const page = Number(params.get('page') || 1);
      const quote = params.get('quote') || '';
      if (fileId) void openTargetInThisWindow({ fileId, page, quote });
    };
    setTimeout(bootCompanion, 200);
  } else {
    channel?.addEventListener('message', ev => {
      const msg = ev.data || {};
      if (msg.type === 'pong') { companionAlive = true; companionLastSeen = Date.now(); }
      else if (msg.type === 'companion-closed') { companionAlive = false; }
    });
    setInterval(() => {
      if (companionAlive && Date.now() - companionLastSeen > 15000) companionAlive = false;
    }, 8000);
  }

  function isActive() {
    if (isCompanionWindow) return false;
    return companionAlive && (Date.now() - companionLastSeen < 20000);
  }

  function canDetach() {
    if (isCompanionWindow) return false;
    return Boolean(typeof readingSession !== 'undefined' && readingSession?.file?.id);
  }

  function openCompanionFor({ fileId, page = 1, quote = '', title = '' }) {
    if (!fileId) return;
    if (isActive()) {
      channel?.postMessage({ type: 'focus-citation', fileId, page, quote });
      toast('已同步定位到独立伴随阅读窗');
      return;
    }
    const payload = { fileId, page: Number(page) || 1, quote: String(quote || '').slice(0, 260), title: String(title || '').slice(0, 80) };
    if (window.chrome?.webview?.postMessage) {
      window.chrome.webview.postMessage('open-companion-reader:' + JSON.stringify(payload));
      companionAlive = true;
      companionLastSeen = Date.now();
      toast('已在独立伴随窗口打开（可拖至副屏与工坊联动）');
      return;
    }
    const url = `${location.origin}${location.pathname}?companion=1&fileId=${encodeURIComponent(fileId)}&page=${encodeURIComponent(String(payload.page))}`;
    const win = window.open(url, 'donote-companion', 'width=1040,height=820');
    if (win) { companionAlive = true; companionLastSeen = Date.now(); }
    else toast('浏览器拦截了弹出窗口，请允许弹窗以启用独立伴随阅读窗');
  }

  function detachActive() {
    if (!canDetach()) return;
    const file = readingSession.file;
    const page = readingSession.page || 1;
    openCompanionFor({ fileId: file.id, page, title: file.name || '阅读器' });
  }

  async function focusCitation(target) {
    const fileId = target?.fileId || target?.attachmentId || target?.sourceKey || '';
    if (!fileId) return false;
    channel?.postMessage({
      type: 'focus-citation',
      fileId,
      page: Number(target?.page || target?.pageNumber || 1),
      quote: String(target?.quote || target?.snippet || '').slice(0, 260)
    });
    return true;
  }

  window.DoNoteCompanionReader = {
    isCompanionWindow,
    isActive,
    canDetach,
    detachActive,
    openCompanionFor,
    focusCitation
  };
})();
