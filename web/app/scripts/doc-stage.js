/**
 * [INPUT]: 接收工作台 state 与控制器回调，依赖 att-preview.js、session-store.js 与 ui-views.js。
 * [OUTPUT]: 驱动单文档阅读台、离线网页 Schema v2（纯净正文与沙盒快照切换）、按空间/记录/令牌隔离的编辑会话与不可变快照自动保存（含离开前冲刷与草稿恢复）、快捷保存与右侧附件批注抽屉交互。
 * [POS]: web/app 文档阅读与编辑控制器，从 app.js 拆分，严格控制在 800 行以内。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {
  attCacheKey,
  decryptAllRecordImages,
  getDecryptedAttachment,
  hydrateMarkdownResources,
  hydrateWebArticleAssets,
  openAttachmentIntoSlot,
  sanitizeWebArticleFragment
} from './att-preview.js';
import { formatSyncError } from './session-store.js';
import {
  countRecordAnnotations,
  detectAttachmentFileTone,
  detectRecordFileTone,
  escapeHtml,
  extractSafeHtmlText,
  FILE_TONE_LABELS,
  formatBytes,
  formatFriendlyMime,
  formatShortDate,
  getFolderTrail,
  partitionRecordAttachments,
  renderFolderOptionsHtml,
  renderInspectorHtml,
  renderMarkdownInto,
  TYPE_META
} from './ui-views.js';

let autoSaveTimer = null;
let activeEditSession = null;
let editSessionSeq = 0;
const editDrafts = new Map();
const DRAFT_STORAGE_PREFIX = 'donote-web-edit-draft:';
const $ = (id) => document.getElementById(id);

export function clearDocAutoSaveTimer() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
}

export function clearEditDrafts() {
  clearDocAutoSaveTimer();
  activeEditSession = null;
  editDrafts.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(DRAFT_STORAGE_PREFIX)) sessionStorage.removeItem(k);
    }
  } catch {}
}

function makeDraftKey(profileId, recordId) {
  return `${profileId || 'default'}::${recordId || ''}`;
}

function saveEditDraft(profileId, recordId, snap) {
  if (!recordId || !snap) return;
  const key = makeDraftKey(profileId, recordId);
  editDrafts.set(key, structuredClone(snap));
  try { sessionStorage.setItem(DRAFT_STORAGE_PREFIX + key, JSON.stringify(snap)); } catch {}
}

function loadEditDraft(profileId, recordId) {
  if (!recordId) return null;
  const key = makeDraftKey(profileId, recordId);
  if (editDrafts.has(key)) return structuredClone(editDrafts.get(key));
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      editDrafts.set(key, parsed);
      return structuredClone(parsed);
    }
  } catch {}
  return null;
}

function removeEditDraft(profileId, recordId, expectedSavedAt = '') {
  if (!recordId) return;
  const key = makeDraftKey(profileId, recordId);
  const cur = editDrafts.get(key);
  if (expectedSavedAt && cur && cur.savedAt && cur.savedAt !== expectedSavedAt) return;
  editDrafts.delete(key);
  try { sessionStorage.removeItem(DRAFT_STORAGE_PREFIX + key); } catch {}
}

function readEditorFormSnapshot() {
  return {
    title: $('editTitle')?.value ?? '',
    type: $('editType')?.value || 'journal',
    status: $('editStatus')?.value ?? '进行中',
    folderId: $('editFolder')?.value || '',
    tagsRaw: $('editTags')?.value ?? '',
    body: $('editBody')?.value ?? '',
    savedAt: new Date().toISOString()
  };
}

export function createDocumentController(ctx) {
  const {
    state,
    showToast,
    renderAll,
    renderChrome,
    openRecordTab,
    mergeDeltaIntoState,
    destroyActivePdfReader,
    setActivePdfReader,
    setSidebarCollapsed,
    setInspectorOpen,
    toggleInspector
  } = ctx;

  function renderInlineAttachmentSection(rec, hasBodyContent) {
    const { primaryEntries, companionEntries } = partitionRecordAttachments(rec);
    if (!primaryEntries.length && !companionEntries.length) return '';

    if (!hasBodyContent && primaryEntries.length > 0) {
      const cards = primaryEntries.map(({ att, idx }) => {
        const key = attCacheKey(att);
        const tone = detectAttachmentFileTone(att);
        const isActive = state.activeAttKey === key;
        const isUnlocked = state.unlockedAttKeys?.has(key);
        const encTag = att.e2eeBlob?.cipherSha256
          ? (att.e2eeBlob?.format === 'DNE2' || att.e2eeBlob?.v === 2 ? 'DNE2 秒开' : 'E2EE')
          : '';
        const btnText = isActive ? '正在预览 · 定位' : (isUnlocked ? '已解锁 · 立即查看' : '立即解密阅读');
        return `
          <div class="doc-att-hero-card ${isActive ? 'is-active' : ''}" data-file-tone="${tone}">
            <div class="doc-att-hero-top">
              <span class="file-badge" data-file-tone="${tone}">${FILE_TONE_LABELS[tone] || 'FILE'}</span>
              ${encTag ? `<span class="pill ok">${encTag}</span>` : ''}
              ${isUnlocked ? '<span class="pill accent">已解锁</span>' : ''}
            </div>
            <div class="doc-att-hero-name" title="${escapeHtml(att.name || '')}">${escapeHtml(att.name || '未命名附件')}</div>
            <div class="doc-att-hero-meta">${escapeHtml(formatFriendlyMime(att))} · ${formatBytes(att.size)}</div>
            <button type="button" class="btn ${isActive ? 'btn-secondary' : 'btn-primary'}" data-doc-open-att="${idx}">${btnText}</button>
          </div>`;
      }).join('');
      const compNote = companionEntries.length
        ? `<button type="button" class="btn btn-ghost doc-comp-hint" data-open-drawer>另有 ${companionEntries.length} 张内嵌配图（打开右侧抽屉查看）</button>`
        : '';
      return `<section class="doc-att-section doc-att-hero-wrap" aria-label="文档关联附件"><div class="doc-att-hero-grid">${cards}</div>${compNote}</section>`;
    }

    const chips = primaryEntries.map(({ att, idx }) => {
      const key = attCacheKey(att);
      const tone = detectAttachmentFileTone(att);
      const isActive = state.activeAttKey === key;
      const isUnlocked = state.unlockedAttKeys?.has(key);
      return `
        <button type="button" class="doc-att-chip ${isActive ? 'is-active' : ''} ${isUnlocked ? 'is-unlocked' : ''}" data-doc-open-att="${idx}" data-file-tone="${tone}" title="点击解密预览：${escapeHtml(att.name || '')}">
          <span class="file-badge" data-file-tone="${tone}">${FILE_TONE_LABELS[tone] || 'FILE'}</span>
          <span class="doc-att-chip-name">${escapeHtml(att.name || '未命名附件')}</span>
          <span class="doc-att-chip-size">${formatBytes(att.size)}</span>
        </button>`;
    }).join('');
    const compChip = companionEntries.length
      ? `<button type="button" class="doc-att-chip doc-att-chip-muted" data-open-drawer>内嵌配图 ${companionEntries.length} 张</button>`
      : '';
    return `<section class="doc-att-section" aria-label="文档关联附件"><div class="doc-att-strip">${chips}${compChip}</div></section>`;
  }

  function wireInlineAttachmentButtons(rec) {
    document.querySelectorAll('[data-doc-open-att]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const att = rec.attachments?.[Number(btn.dataset.docOpenAtt)];
        if (!att) return;
        openAttachmentIntoSlot({
          rec, att, slot: $('attViewerSlot'), triggerBtn: btn, state,
          destroyActivePdfReader, setActivePdfReader,
          onToggleFullscreen: () => {
            const next = !state.sidebarCollapsed;
            setSidebarCollapsed(next);
            setInspectorOpen(!next);
          },
          onInspectorRefresh: () => {
            refreshInspector(rec);
            syncInlineAttStates(rec);
          },
          onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt),
          showToast
        });
      });
    });
    document.querySelectorAll('[data-open-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => setInspectorOpen(true));
    });
  }

  function syncInlineAttStates(rec) {
    const mount = $('docAttStripMount');
    if (!mount || state.activeTabId !== rec.id || state.editingId === rec.id) return;
    const hasWebV2 = Boolean(rec.webArticle && (rec.attachments || []).some((a) => a?.webRole === 'article'));
    const hasBody = hasWebV2 || Boolean(rec.body && rec.body.trim()) || Boolean(rec.bodyHtml);
    mount.innerHTML = renderInlineAttachmentSection(rec, hasBody);
    wireInlineAttachmentButtons(rec);
  }

  function navigateToLinkedMd(targetRec, targetAtt) {
    if (!targetRec) return;
    if (targetRec.id !== state.activeTabId) openRecordTab(targetRec.id, false);
    if (targetAtt) {
      setTimeout(() => {
        const slot = $('attViewerSlot');
        if (!slot) return;
        openAttachmentIntoSlot({
          rec: targetRec, att: targetAtt, slot, triggerBtn: null, state,
          destroyActivePdfReader, setActivePdfReader,
          onToggleFullscreen: () => {
            const next = !state.sidebarCollapsed;
            setSidebarCollapsed(next);
            setInspectorOpen(!next);
          },
          onInspectorRefresh: () => refreshInspector(targetRec),
          onNavigateMd: (r2, a2) => navigateToLinkedMd(r2, a2),
          showToast
        });
      }, 30);
    }
  }

  function refreshInspector(rec) {
    if (!rec) return;
    const body = $('inspectorBody');
    if (!body) return;
    body.innerHTML = renderInspectorHtml(rec, state);
    body.querySelectorAll('[data-open-att]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const att = rec.attachments?.[Number(btn.dataset.openAtt)];
        if (!att) return;
        if (state.editingId === rec.id) {
          state.editingId = '';
          renderDocumentStage(rec);
        }
        openAttachmentIntoSlot({
          rec, att, slot: $('attViewerSlot'), triggerBtn: btn, state,
          destroyActivePdfReader, setActivePdfReader,
          onToggleFullscreen: () => {
            const next = !state.sidebarCollapsed;
            setSidebarCollapsed(next);
            setInspectorOpen(!next);
          },
          onInspectorRefresh: () => refreshInspector(rec),
          onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt),
          showToast
        });
      });
    });

    $('unlockAllImgsBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '正在批量解密配图…';
      const count = await decryptAllRecordImages(rec, state, () => refreshInspector(rec), showToast);
      if (count > 0) {
        showToast(`已一次性本地解密 ${count} 张配图`);
        for (const id of ['mdRenderTarget', 'attMdBody']) {
          const el = $(id);
          if (el) {
            hydrateMarkdownResources(el, {
              ownerRecord: rec, state,
              onUnlocked: () => refreshInspector(rec),
              onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt)
            });
          }
        }
      }
      refreshInspector(rec);
    });
  }

  function isRecordContentEquivalent(a, b) {
    if (!a || !b) return false;
    const normTags = (r) => [...(r.tags || [])].map((t) => String(t || '').trim()).filter(Boolean).join(',');
    return String(a.title || '') === String(b.title || '')
      && String(a.body ?? '') === String(b.body ?? '')
      && String(a.type || '') === String(b.type || '')
      && String(a.status || '') === String(b.status || '')
      && String(a.folderId || '') === String(b.folderId || '')
      && normTags(a) === normTags(b);
  }

  async function quickPushRecord(updated, successMsg) {
    try {
      delete updated._isDraft;
      const { record, accepted, delta } = await state.client.pushRecord(updated);
      if (accepted === 0) {
        let remoteRec = (delta?.records || []).find((r) => r.id === record.id);
        if (!remoteRec) {
          const full = await state.client.pullIncremental(0).catch(() => null);
          remoteRec = (full?.records || []).find((r) => r.id === record.id);
        }
        if (remoteRec && !isRecordContentEquivalent(remoteRec, record)) {
          const idx = state.records.findIndex((r) => r.id === remoteRec.id);
          if (idx >= 0) state.records[idx] = remoteRec;
          mergeDeltaIntoState(delta);
          renderAll();
          showToast('远端已有更新版本，快捷修改未覆盖云端，已刷新为最新内容');
          return;
        }
      }
      const idx = state.records.findIndex((r) => r.id === record.id);
      if (idx >= 0) state.records[idx] = record;
      mergeDeltaIntoState(delta, record.id);
      renderChrome();
      const metaBar = $('docMetaBar');
      if (metaBar && state.activeTabId === record.id) {
        const trail = record.folderId ? getFolderTrail(state.folders, record.folderId) : [];
        metaBar.innerHTML = `
          <span>更新：${escapeHtml(formatShortDate(record.updatedAt || record.date))}</span>
          ${record.author ? `<span>作者：${escapeHtml(record.author)}</span>` : ''}
          ${trail.length ? `<span>目录：${escapeHtml(trail.map((f) => f.name).join(' › '))}</span>` : ''}
          ${(record.tags || []).map((t) => `<span class="pill">#${escapeHtml(t)}</span>`).join('')}`;
      }
      showToast(successMsg);
    } catch (err) {
      showToast(formatSyncError(err, '同步更新失败'));
    }
  }

  async function persistEditor(originalRecOrSession, exitAfter, explicitSnapshot = null) {
    const isSession = Boolean(originalRecOrSession && typeof originalRecOrSession === 'object' && 'token' in originalRecOrSession && 'recordId' in originalRecOrSession);
    const session = isSession
      ? originalRecOrSession
      : (activeEditSession && activeEditSession.recordId === originalRecOrSession?.id
          ? activeEditSession
          : { token: -1, profileId: state.profileId || 'default', recordId: originalRecOrSession?.id || '' });
    const isCurrentSession = () => Boolean(activeEditSession && activeEditSession.token === session.token && state.editingId === session.recordId);

    if (isCurrentSession()) clearDocAutoSaveTimer();
    let snap = explicitSnapshot ? structuredClone(explicitSnapshot) : null;
    if (!snap) {
      if (!isCurrentSession()) return;
      snap = readEditorFormSnapshot();
    }
    const reqClient = state.client;
    const reqProfileId = session.profileId || state.profileId || 'default';
    if (!reqClient || !session.recordId || (state.profileId || 'default') !== reqProfileId) return;

    const title = String(snap.title || '').trim();
    if (!title) {
      if (exitAfter && isCurrentSession()) showToast('标题不能为空');
      return;
    }
    const noteEl = isCurrentSession() ? $('autoSaveNote') : null;
    if (noteEl) noteEl.textContent = '正在加密同步…';
    try {
      const latestRec = state.records.find((r) => r.id === session.recordId) || (isSession ? null : originalRecOrSession);
      if (!latestRec) return;
      const updated = structuredClone(latestRec);
      delete updated._isDraft;
      const prevBody = latestRec.body ?? '';
      const nextBody = snap.body ?? '';
      updated.title = title;
      updated.type = snap.type || updated.type || 'journal';
      updated.status = String(snap.status || '').trim() || '进行中';
      const fld = snap.folderId || '';
      if (fld) updated.folderId = fld;
      else delete updated.folderId;
      updated.tags = String(snap.tagsRaw || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean).slice(0, 30);
      updated.body = nextBody;
      // Only discard desktop rich-text HTML when body text actually changed; metadata/tag edits preserve bodyHtml byte-for-byte.
      if (nextBody !== prevBody) delete updated.bodyHtml;

      const { record, accepted, delta } = await reqClient.pushRecord(updated);
      if (state.client !== reqClient || (state.profileId || 'default') !== reqProfileId) return;

      if (accepted === 0) {
        let remoteRec = (delta?.records || []).find((r) => r.id === record.id);
        if (!remoteRec) {
          const full = await reqClient.pullIncremental(0).catch(() => null);
          remoteRec = (full?.records || []).find((r) => r.id === record.id);
        }
        if (state.client !== reqClient || (state.profileId || 'default') !== reqProfileId) return;
        const isIdempotentMatch = Boolean(remoteRec && isRecordContentEquivalent(remoteRec, updated));
        if (!isIdempotentMatch) {
          saveEditDraft(reqProfileId, session.recordId, snap);
          if (remoteRec) {
            const rIdx = state.records.findIndex((r) => r.id === remoteRec.id);
            if (rIdx >= 0) state.records[rIdx] = remoteRec;
            else state.records.unshift(remoteRec);
          }
          mergeDeltaIntoState(delta);
          const conflictMsg = '版本冲突：云端已有其他设备更新，本次写入未生效，已保留本地草稿';
          if (isCurrentSession()) {
            state.autoSaveState = conflictMsg;
            if ($('autoSaveNote')) $('autoSaveNote').textContent = conflictMsg;
          }
          renderChrome();
          showToast(conflictMsg);
          return;
        }
      }

      const idx = state.records.findIndex((r) => r.id === record.id);
      if (idx >= 0) state.records[idx] = record;
      else state.records.unshift(record);
      mergeDeltaIntoState(delta, record.id);
      removeEditDraft(reqProfileId, session.recordId, snap.savedAt);

      const savedText = '已加密同步 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (isCurrentSession()) {
        if (activeEditSession && activeEditSession.snapshot?.savedAt === snap.savedAt) activeEditSession.dirty = false;
        state.autoSaveState = savedText;
        if ($('autoSaveNote')) $('autoSaveNote').textContent = state.autoSaveState;
        if (exitAfter) {
          activeEditSession = null;
          state.editingId = '';
          renderAll();
          showToast('已加密并推送至私有云');
        } else {
          renderChrome();
        }
      } else {
        renderChrome();
      }
    } catch (err) {
      saveEditDraft(reqProfileId, session.recordId, snap);
      if (state.client !== reqClient || (state.profileId || 'default') !== reqProfileId) return;
      const msg = formatSyncError(err, '自动保存失败，已保留本地草稿，请点击立即保存重试');
      if (isCurrentSession()) {
        if ($('autoSaveNote')) $('autoSaveNote').textContent = msg;
        if (exitAfter || err?.noRetry) showToast(msg);
      }
    }
  }

  function flushBeforeLeave({ persist = true } = {}) {
    clearDocAutoSaveTimer();
    const leaving = activeEditSession;
    activeEditSession = null;
    if (!leaving || !leaving.dirty || !leaving.snapshot) return;
    saveEditDraft(leaving.profileId, leaving.recordId, leaving.snapshot);
    if (persist && state.client && String(leaving.snapshot.title || '').trim()) {
      void persistEditor(leaving, false, structuredClone(leaving.snapshot));
    }
  }

  async function mountWebArticleReader(rec, container) {
    const articleAtt = (rec.attachments || []).find((a) => a?.webRole === 'article');
    const snapshotAtt = (rec.attachments || []).find((a) => a?.webRole === 'snapshot');
    const meta = rec.webArticle || {};
    const safeUrl = /^https?:\/\//i.test(String(meta.url || '')) ? meta.url : '';
    const cachedAssets = (rec.attachments || []).filter((a) => a?.webRole === 'asset').length;
    const statusLabel = meta.offlineStatus === 'complete'
      ? `离线完整 · ${cachedAssets} 图`
      : (cachedAssets > 0 ? `已离线缓存 ${cachedAssets} 图` : '正文离线归档');

    container.innerHTML = `
      <div class="web-article-bar">
        <div class="web-article-meta">
          <span class="file-badge" data-file-tone="web">WEB v${meta.schemaVersion || 2}</span>
          <span>${escapeHtml(meta.siteName || (safeUrl ? new URL(safeUrl).hostname : '网页收藏'))}</span>
          <span class="pill ok">${escapeHtml(statusLabel)}</span>
        </div>
        <div class="web-article-actions">
          <button type="button" id="webModeArticleBtn" class="btn btn-primary" style="padding:4px 10px;font-size:0.78rem">纯净正文</button>
          ${snapshotAtt ? '<button type="button" id="webModeSnapBtn" class="btn btn-secondary" style="padding:4px 10px;font-size:0.78rem">离线原网页快照</button>' : ''}
          ${safeUrl ? `<a class="btn btn-ghost" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="padding:4px 10px;font-size:0.78rem">打开原链接 ↗</a>` : ''}
        </div>
      </div>
      <div id="webArticleBodyHost" class="web-article-body">正在本地解密离线网页正文…</div>`;

    const host = container.querySelector('#webArticleBodyHost');
    const articleBtn = container.querySelector('#webModeArticleBtn');
    const snapBtn = container.querySelector('#webModeSnapBtn');

    const loadArticle = async () => {
      if (!articleAtt || !host) return;
      articleBtn?.classList.replace('btn-secondary', 'btn-primary');
      snapBtn?.classList.replace('btn-primary', 'btn-secondary');
      host.textContent = '正在本地解密离线网页正文与配图…';
      try {
        const { blob } = await getDecryptedAttachment(state.client, articleAtt, state);
        if (state.activeTabId !== rec.id) return;
        const tpl = sanitizeWebArticleFragment(await blob.text());
        host.innerHTML = '';
        host.appendChild(tpl.content);
        const { unlockedCount, missingCount } = await hydrateWebArticleAssets(host, {
          rec, state, inlineDataUrls: false, onUnlocked: () => refreshInspector(rec)
        });
        if (unlockedCount > 0) {
          showToast(missingCount > 0
            ? `已解密离线网页（${unlockedCount} 图已就绪，${missingCount} 图未同步）`
            : `已解密离线网页及全部 ${unlockedCount} 张配图`);
        }
      } catch (err) {
        host.innerHTML = `<p style="color:var(--danger)">离线正文解密失败：${escapeHtml(formatSyncError(err, '请稍后重试'))}</p>`;
      }
    };

    const loadSnapshot = async () => {
      if (!snapshotAtt || !host) return;
      snapBtn?.classList.replace('btn-secondary', 'btn-primary');
      articleBtn?.classList.replace('btn-primary', 'btn-secondary');
      host.textContent = '正在本地解密并构建沙盒离线快照…';
      try {
        const { blob } = await getDecryptedAttachment(state.client, snapshotAtt, state);
        if (state.activeTabId !== rec.id) return;
        const raw = await blob.text();
        const tpl = document.createElement('template');
        tpl.innerHTML = raw;
        tpl.content.querySelectorAll('script, iframe, object, embed, base').forEach((n) => n.remove());
        await hydrateWebArticleAssets(tpl.content, { rec, state, inlineDataUrls: true, onUnlocked: () => refreshInspector(rec) });
        const frame = document.createElement('iframe');
        frame.className = 'web-snapshot-frame';
        frame.setAttribute('sandbox', '');
        frame.setAttribute('title', `${rec.title || '网页'} 离线快照`);
        frame.srcdoc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>body{margin:16px 20px;font-family:system-ui,sans-serif;line-height:1.7;color:#111;max-width:860px}img{max-width:100%;height:auto}</style></head><body>${tpl.innerHTML}</body></html>`;
        host.innerHTML = '';
        host.appendChild(frame);
      } catch (err) {
        host.innerHTML = `<p style="color:var(--danger)">离线快照解密失败：${escapeHtml(formatSyncError(err, '请稍后重试'))}</p>`;
      }
    };

    articleBtn?.addEventListener('click', loadArticle);
    snapBtn?.addEventListener('click', loadSnapshot);
    await loadArticle();
  }

  function renderDocumentStage(rec) {
    clearDocAutoSaveTimer();
    const isEditing = state.editingId === rec.id;
    const savedDraft = isEditing ? loadEditDraft(state.profileId, rec.id) : null;
    const initType = savedDraft?.type || rec.type || 'journal';
    const initStatus = savedDraft ? savedDraft.status : (rec.status || '进行中');
    const initFolder = savedDraft ? savedDraft.folderId : (rec.folderId || '');
    const initTitle = savedDraft ? savedDraft.title : (rec.title || '');
    const initTags = savedDraft ? savedDraft.tagsRaw : (rec.tags || []).join(', ');
    const initBody = savedDraft ? savedDraft.body : (rec.body || '');
    const folderOptions = renderFolderOptionsHtml(state.folders, initFolder);

    if (isEditing) {
      const session = {
        token: ++editSessionSeq,
        profileId: state.profileId || 'default',
        recordId: rec.id,
        dirty: Boolean(savedDraft),
        snapshot: null
      };
      activeEditSession = session;
      const statusBanner = savedDraft ? '已恢复未保存草稿 · 停顿 3 秒自动保存' : (state.autoSaveState || '停顿 3 秒自动加密保存');
      $('stageScroll').innerHTML = `
        <div class="stage-inner">
          <div class="doc-toolbar">
            <div class="doc-toolbar-left">
              <select id="editType" class="select">
                ${Object.entries(TYPE_META).map(([k, m]) => `<option value="${k}" ${initType === k ? 'selected' : ''}>${m.label}</option>`).join('')}
              </select>
              <input id="editStatus" class="input" value="${escapeHtml(initStatus)}" style="width:110px;padding:5px 9px;font-size:0.8rem" maxlength="30" />
              <select id="editFolder" class="select">${folderOptions}</select>
            </div>
            <div class="doc-toolbar-right">
              <span id="autoSaveNote" class="autosave-note">${escapeHtml(statusBanner)}</span>
              <button id="toggleSplitBtn" type="button" class="btn btn-secondary">${state.splitPreview ? '切为纯写' : '开启分屏预览'}</button>
              <button id="saveNowBtn" type="button" class="btn btn-primary">立即保存并完成</button>
            </div>
          </div>

          <div class="field"><input id="editTitle" class="input" value="${escapeHtml(initTitle)}" maxlength="240" placeholder="记录标题" style="font-size:1.15rem;font-weight:700" /></div>
          <div class="field"><input id="editTags" class="input" value="${escapeHtml(initTags)}" placeholder="标签（逗号分隔，如：模拟IC, 噪声分析）" /></div>

          <div class="editor-bar">
            <div class="editor-tools">
              <button type="button" class="tool-btn" data-md-insert="## ">H2</button>
              <button type="button" class="tool-btn" data-md-wrap="**">加粗</button>
              <button type="button" class="tool-btn" data-md-wrap="$">行内公式</button>
              <button type="button" class="tool-btn" data-md-insert="\n$$\n\n$$\n">公式块</button>
              <button type="button" class="tool-btn" data-md-insert="\n- [ ] ">待办</button>
              <button type="button" class="tool-btn" data-md-insert="\n> ">引用</button>
              <button type="button" class="tool-btn" data-md-insert="\n\`\`\`\n\n\`\`\`\n">代码块</button>
            </div>
            <span style="font-size:0.75rem;color:var(--muted)">Markdown + KaTeX 实时渲染</span>
          </div>

          <div class="split-editor ${state.splitPreview ? '' : 'write-only'}">
            <textarea id="editBody" class="textarea" placeholder="在此输入 Markdown 正文与公式…">${escapeHtml(initBody)}</textarea>
            ${state.splitPreview ? '<div id="livePreview" class="split-preview md-body"></div>' : ''}
          </div>
        </div>`;

      const bodyInput = $('editBody');
      const previewEl = $('livePreview');
      session.snapshot = savedDraft || readEditorFormSnapshot();
      const syncPreview = () => {
        if (!previewEl) return;
        renderMarkdownInto(previewEl, bodyInput.value);
        hydrateMarkdownResources(previewEl, { ownerRecord: rec, state, onUnlocked: () => refreshInspector(rec) });
      };
      syncPreview();

      const scheduleAutoSave = () => {
        if (activeEditSession?.token !== session.token) return;
        syncPreview();
        clearDocAutoSaveTimer();
        const snap = readEditorFormSnapshot();
        session.snapshot = snap;
        session.dirty = true;
        saveEditDraft(session.profileId, session.recordId, snap);
        state.autoSaveState = '有未保存修改…';
        if ($('autoSaveNote')) $('autoSaveNote').textContent = state.autoSaveState;
        autoSaveTimer = setTimeout(() => {
          if (activeEditSession?.token !== session.token) return;
          void persistEditor(session, false, structuredClone(snap));
        }, 3000);
      };

      ['editTitle', 'editStatus', 'editTags', 'editBody'].forEach((id) => $(id)?.addEventListener('input', scheduleAutoSave));
      ['editType', 'editFolder'].forEach((id) => $(id)?.addEventListener('change', scheduleAutoSave));
      $('toggleSplitBtn')?.addEventListener('click', () => {
        if (activeEditSession?.token === session.token) {
          const snap = readEditorFormSnapshot();
          session.snapshot = snap;
          if (session.dirty) saveEditDraft(session.profileId, session.recordId, snap);
        }
        state.splitPreview = !state.splitPreview;
        renderDocumentStage(rec);
      });
      $('saveNowBtn')?.addEventListener('click', () => {
        if (activeEditSession?.token !== session.token) return;
        const snap = readEditorFormSnapshot();
        session.snapshot = snap;
        void persistEditor(session, true, snap);
      });
      document.querySelectorAll('[data-md-insert]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const start = bodyInput.selectionStart;
          const ins = btn.dataset.mdInsert;
          bodyInput.value = bodyInput.value.slice(0, start) + ins + bodyInput.value.slice(bodyInput.selectionEnd);
          bodyInput.focus();
          bodyInput.setSelectionRange(start + ins.length, start + ins.length);
          scheduleAutoSave();
        });
      });
      document.querySelectorAll('[data-md-wrap]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const s = bodyInput.selectionStart;
          const e = bodyInput.selectionEnd;
          const w = btn.dataset.mdWrap;
          const sel = bodyInput.value.slice(s, e) || '内容';
          bodyInput.value = bodyInput.value.slice(0, s) + w + sel + w + bodyInput.value.slice(e);
          bodyInput.focus();
          bodyInput.setSelectionRange(s + w.length, s + w.length + sel.length);
          scheduleAutoSave();
        });
      });
      return;
    }

    activeEditSession = null;
    const meta = TYPE_META[rec.type] || { short: rec.type, color: 'var(--muted)' };
    const tone = detectRecordFileTone(rec);
    const folderTrail = rec.folderId ? getFolderTrail(state.folders, rec.folderId) : [];
    const { atts, primaryEntries } = partitionRecordAttachments(rec);
    const annCount = countRecordAnnotations(rec, state);
    const hasWebV2Article = Boolean(rec.webArticle && (rec.attachments || []).some((a) => a?.webRole === 'article'));
    const hasBodyContent = hasWebV2Article || Boolean(rec.body && rec.body.trim()) || Boolean(rec.bodyHtml);

    $('stageScroll').innerHTML = `
      <div class="doc-shell">
        <div class="doc-toolbar doc-toolbar-sticky">
          <div class="doc-toolbar-left">
            <span class="pill" data-cat-tone="${escapeHtml(rec.type || 'resource')}" style="display:inline-flex;align-items:center;gap:6px"><i class="type-dot" style="background:var(--cat, ${meta.color})"></i>${escapeHtml(meta.short)}</span>
            <span class="file-badge" data-file-tone="${tone}">${FILE_TONE_LABELS[tone] || 'NOTE'}</span>
            <select id="quickStatusSelect" class="select" aria-label="快捷切换状态">
              ${['进行中', '精读中', '待解决', '已记录', '已完成'].map((s) => `<option value="${s}" ${rec.status === s ? 'selected' : ''}>${s}</option>`).join('')}
              ${!['进行中', '精读中', '待解决', '已记录', '已完成'].includes(rec.status) && rec.status ? `<option value="${escapeHtml(rec.status)}" selected>${escapeHtml(rec.status)}</option>` : ''}
            </select>
            <select id="quickFolderSelect" class="select" aria-label="快捷切换目录">${folderOptions}</select>
          </div>
          <div class="doc-toolbar-right">
            <button id="docDrawerToggleBtn" type="button" class="btn btn-secondary" title="展开/收起右侧附件与批注抽屉">附件 (${atts.length}) · 批注 (${annCount})</button>
            <button id="enterEditBtn" type="button" class="btn btn-primary">分屏编辑</button>
            <button id="deleteRecBtn" type="button" class="btn btn-danger">删除</button>
          </div>
        </div>

        <div class="doc-header-wrap">
          <h1 class="doc-title">${escapeHtml(rec.title)}</h1>
          <div id="docMetaBar" class="doc-meta">
            <span>更新：${escapeHtml(formatShortDate(rec.updatedAt || rec.date))}</span>
            ${rec.author ? `<span>作者：${escapeHtml(rec.author)}</span>` : ''}
            ${folderTrail.length ? `<span>目录：${escapeHtml(folderTrail.map((f) => f.name).join(' › '))}</span>` : ''}
            ${(rec.tags || []).map((t) => `<span class="pill">#${escapeHtml(t)}</span>`).join('')}
          </div>
        </div>

        <div id="docAttStripMount">${renderInlineAttachmentSection(rec, hasBodyContent)}</div>
        <div id="attViewerSlot" class="doc-viewer-stage"></div>
        <article class="doc-body-col">
          <div id="mdRenderTarget" class="md-body"></div>
        </article>
      </div>`;

    wireInlineAttachmentButtons(rec);
    $('docDrawerToggleBtn')?.addEventListener('click', () => toggleInspector?.());

    const mdTarget = $('mdRenderTarget');
    const firstMdAtt = (rec.attachments || []).find((a) => /\.(md|markdown)$/i.test(a?.name || '') || /markdown/i.test(a?.mime || ''));
    if (hasWebV2Article) {
      mountWebArticleReader(rec, mdTarget);
    } else if (rec.body && rec.body.trim()) {
      renderMarkdownInto(mdTarget, rec.body);
      hydrateMarkdownResources(mdTarget, {
        ownerRecord: rec,
        ownerSourcePath: firstMdAtt?.sourcePath || '',
        state,
        onUnlocked: (n) => {
          refreshInspector(rec);
          syncInlineAttStates(rec);
          showToast(`已自动联动解锁正文内 ${n} 张嵌套配图`);
        },
        onNavigateMd: (targetRec, targetAtt) => navigateToLinkedMd(targetRec, targetAtt)
      });
    } else if (rec.bodyHtml) {
      renderMarkdownInto(mdTarget, extractSafeHtmlText(rec.bodyHtml));
    } else if (!primaryEntries.length) {
      mdTarget.innerHTML = '<p style="color:var(--muted)">（暂无文字正文，可点击右上角「分屏编辑」补充内容。）</p>';
    }

    const getLatestRec = () => state.records.find((r) => r.id === rec.id) || rec;
    $('enterEditBtn')?.addEventListener('click', () => { state.editingId = rec.id; renderAll(); });
    $('deleteRecBtn')?.addEventListener('click', () => {
      const cur = getLatestRec();
      state.pendingDeleteId = cur.id;
      $('deleteModalText').textContent = `确定要删除「${cur.title}」吗？删除墓碑将加密同步至私有云与其他设备。`;
      $('deleteModal').hidden = false;
    });
    $('quickStatusSelect')?.addEventListener('change', async (e) => {
      const next = structuredClone(getLatestRec());
      next.status = e.target.value;
      await quickPushRecord(next, `状态已更新为「${next.status}」`);
    });
    $('quickFolderSelect')?.addEventListener('change', async (e) => {
      const next = structuredClone(getLatestRec());
      if (e.target.value) next.folderId = e.target.value;
      else delete next.folderId;
      await quickPushRecord(next, '目录已更新并同步');
    });
  }

  return { renderDocumentStage, refreshInspector, persistEditor, quickPushRecord, flushBeforeLeave };
}
