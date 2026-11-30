/**
 * [INPUT]: 依赖 window.DoNoteEvidence、records、put、openPdfEvidence、openAttachment、openSavedWebpage、showDetail 与 marked/safeRichHtml。
 * [OUTPUT]: 向 window.DoNoteEvidence 扩展 openOrigin、toRecordEvidenceLinks、AI 发送审计台账（getAuditLogs/recordAudit/clearAuditLogs）与草稿箱（listDrafts/saveDraft/acceptDraft/rejectDraft）。
 * [POS]: 实证引擎的跨媒体出处回跳、双向证据序列化与本机审计/草稿持久化层，与 evidence-engine.js 检索核验核心按单一职责解耦。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const AUDIT_LIMIT = 200;
  const DRAFT_LIMIT = 120;
  const AUDIT_PREFIX = 'donote-ai-audit-v1/';
  const DRAFT_PREFIX = 'donote-ai-drafts-v1/';

  async function openOrigin(item, beforeOpen) {
    if (!item) return;
    const note = records.find(r => r.id === item.recordId);
    if (!note) { toast('原记录已被移动或删除。'); return; }
    beforeOpen?.();
    if ((item.sourceType === 'pdf' || item.originMedia === 'pdf') && item.fileId) {
      const file = (note.attachments || []).find(f => f.id === item.fileId);
      if (file && typeof openPdfEvidence === 'function') {
        await openPdfEvidence(file, item.page || 1, item.rects || [], item.quote || item.text || '');
        return;
      }
    }
    if ((item.sourceType === 'ppt' || item.originMedia === 'ppt') && item.fileId) {
      const file = (note.attachments || []).find(f => f.id === item.fileId);
      if (file) {
        await openAttachment(file);
        if (item.page && readingSession?.showSlide) readingSession.showSlide(item.page - 1);
        else if (item.page && readingSession?.showPage) await readingSession.showPage(item.page);
        return;
      }
    }
    if (item.sourceType === 'video' && item.fileId) {
      const file = (note.attachments || []).find(f => f.id === item.fileId);
      if (file) {
        await openAttachment(file);
        if (Number.isFinite(item.timecode) && readingSession?.video) {
          const v = readingSession.video;
          const applySeek = () => { v.currentTime = Math.max(0, item.timecode); };
          if (v.readyState >= 1) applySeek();
          else v.addEventListener('loadedmetadata', applySeek, { once: true });
        }
        return;
      }
    }
    if (item.sourceType === 'web' && note.webArticle && typeof openSavedWebpage === 'function') {
      await openSavedWebpage(note);
      return;
    }
    showDetail(note.id);
  }

  function toRecordEvidenceLinks(evidenceItems) {
    const pdfEvidence = [];
    const relatedSet = new Set();
    const seen = new Set();
    for (const item of evidenceItems || []) {
      const owner = records.find(r => r.id === item.recordId);
      if (owner?.type === 'resource') relatedSet.add(owner.id);
      const isPdf = item.sourceType === 'pdf' || item.originMedia === 'pdf';
      if (!isPdf || !item.fileId || !Number.isInteger(item.page)) continue;
      const dedupeKey = `${item.fileId}:${item.page}:${(item.quote || '').slice(0, 80)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const candidate = {
        recordId: item.recordId,
        fileId: item.fileId,
        fileName: item.fileName || 'document.pdf',
        page: item.page,
        rects: Array.isArray(item.rects) ? item.rects : [],
        quote: String(item.quote || item.text || '').trim().slice(0, 1800)
      };
      if (typeof validPdfNoteSource !== 'function' || validPdfNoteSource(candidate)) {
        pdfEvidence.push(candidate);
      }
    }
    return {
      pdfEvidence: pdfEvidence.slice(0, 120),
      relatedResources: [...relatedSet].slice(0, 80)
    };
  }

  function getAuditLogs(profileId = appState?.activeId) {
    if (!profileId) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(AUDIT_PREFIX + profileId) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  function recordAudit({ profileId = appState?.activeId, workflow, model, sourceCount, chunkCount, estimatedTokens }) {
    if (!profileId) return;
    try {
      const list = getAuditLogs(profileId);
      list.unshift({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        workflow: String(workflow || 'chat'),
        model: String(model || ''),
        sourceCount: Number(sourceCount) || 0,
        chunkCount: Number(chunkCount) || 0,
        estimatedTokens: Number(estimatedTokens) || 0
      });
      localStorage.setItem(AUDIT_PREFIX + profileId, JSON.stringify(list.slice(0, AUDIT_LIMIT)));
    } catch {}
  }

  function clearAuditLogs(profileId = appState?.activeId) {
    if (!profileId) return;
    try { localStorage.removeItem(AUDIT_PREFIX + profileId); } catch {}
  }

  function listDrafts(profileId = appState?.activeId) {
    if (!profileId) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(DRAFT_PREFIX + profileId) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  function writeDrafts(profileId, drafts) {
    if (!profileId) return;
    try {
      localStorage.setItem(DRAFT_PREFIX + profileId, JSON.stringify(drafts.slice(0, DRAFT_LIMIT)));
      window.dispatchEvent(new CustomEvent('donote-ai-drafts-change', { detail: { profileId } }));
    } catch {}
  }

  function saveDraft(draft, profileId = appState?.activeId) {
    const list = listDrafts(profileId);
    const entry = {
      id: draft.id || crypto.randomUUID(),
      kind: draft.kind || 'synthesis',
      recordType: draft.recordType || 'paper',
      title: String(draft.title || 'AI 研究草稿').slice(0, 220),
      body: String(draft.body || '').slice(0, 140000),
      tags: Array.isArray(draft.tags) ? draft.tags.slice(0, 12) : ['AI 实证研读'],
      pdfEvidence: Array.isArray(draft.pdfEvidence) ? draft.pdfEvidence : [],
      relatedResources: Array.isArray(draft.relatedResources) ? draft.relatedResources : [],
      state: 'pending',
      createdAt: new Date().toISOString()
    };
    const filtered = list.filter(d => d.id !== entry.id);
    filtered.unshift(entry);
    writeDrafts(profileId, filtered);
    return entry;
  }

  async function acceptDraft(draftId, profileId = appState?.activeId) {
    const list = listDrafts(profileId);
    const item = list.find(d => d.id === draftId);
    if (!item) throw new Error('找不到该 AI 草稿。');
    const type = statusOptions?.[item.recordType] ? item.recordType : 'paper';
    const htmlBody = typeof marked?.parse === 'function' && typeof safeRichHtml === 'function'
      ? safeRichHtml(marked.parse(item.body, { breaks: true, gfm: true }))
      : '<p>' + esc(item.body).replace(/\n/g, '<br>') + '</p>';
    const saved = await put({
      id: crypto.randomUUID(),
      type,
      title: item.title,
      body: item.body,
      bodyHtml: htmlBody,
      tags: item.tags,
      date: today(),
      status: statusOptions[type][0],
      pinned: false,
      attachments: [],
      relatedResources: item.relatedResources || [],
      pdfEvidence: item.pdfEvidence || []
    });
    item.state = 'accepted';
    item.acceptedRecordId = saved.id;
    writeDrafts(profileId, list);
    return saved;
  }

  function rejectDraft(draftId, profileId = appState?.activeId) {
    const list = listDrafts(profileId).filter(d => d.id !== draftId);
    writeDrafts(profileId, list);
  }

  window.DoNoteEvidence = Object.assign(window.DoNoteEvidence || {}, {
    openOrigin,
    toRecordEvidenceLinks,
    getAuditLogs,
    recordAudit,
    clearAuditLogs,
    listDrafts,
    saveDraft,
    acceptDraft,
    rejectDraft
  });
})();
