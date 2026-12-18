/**
 * [INPUT]: 接收工作台 state 与回调，依赖 scripts/session-store.js 与 scripts/ui-views.js。
 * [OUTPUT]: 导出 openSpotlight（Ctrl+K 全库聚光灯检索）、openStorageModal（云端空间/设备/服务端能力面板）与 closeModal / closeAllModals。
 * [POS]: web/app 弹窗与检索面板模块，从 app.js 拆分以保持主入口 <= 650 行。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { normalizeStorageStats } from './session-store.js';
import {
  escapeHtml,
  formatBytes,
  formatShortDate,
  getNormalRecords,
  plainExcerpt,
  TYPE_META
} from './ui-views.js';

const $ = (id) => document.getElementById(id);

export function closeModal(modal) {
  if (!modal) return;
  if (modal.id === 'viewerLightboxModal') {
    modal.querySelectorAll('video, audio').forEach((m) => {
      try { m.pause(); m.removeAttribute('src'); m.load?.(); } catch {}
    });
    const bodyEl = $('viewerLightboxBody');
    const actionsEl = $('viewerLightboxActions');
    if (bodyEl) { bodyEl.innerHTML = ''; bodyEl.classList.remove('is-ppt-fs'); }
    if (actionsEl) actionsEl.innerHTML = '';
  }
  modal.hidden = true;
}

export function closeAllModals() {
  for (const id of ['spotlightModal', 'storageModal', 'deleteModal', 'viewerLightboxModal']) closeModal($(id));
}

export function openSpotlight(state, openRecordTab) {
  const modal = $('spotlightModal');
  const input = $('spotlightInput');
  const results = $('spotlightResults');
  if (!modal || !input || !results) return;
  modal.hidden = false;
  input.value = '';
  input.focus();

  let selectedIdx = 0;
  let currentHits = [];
  const highlightSelection = () => {
    results.querySelectorAll('.spotlight-item').forEach((el, i) => {
      el.classList.toggle('is-selected', i === selectedIdx);
      if (i === selectedIdx) el.scrollIntoView({ block: 'nearest' });
    });
  };
  const renderHits = () => {
    const q = input.value.trim().toLowerCase();
    currentHits = getNormalRecords(state.records)
      .filter((r) => !q || (r.title + ' ' + r.body + ' ' + (r.tags || []).join(' ') + ' ' + (r.attachments || []).map((a) => a.name).join(' ')).toLowerCase().includes(q))
      .slice(0, 24);
    selectedIdx = 0;
    results.innerHTML = currentHits.length
      ? currentHits.map((r, idx) => `
          <button type="button" class="spotlight-item ${idx === 0 ? 'is-selected' : ''}" data-spot-id="${escapeHtml(r.id)}">
            <strong>${escapeHtml(r.title)}</strong>
            <span>${escapeHtml(TYPE_META[r.type]?.short || r.type)} · ${escapeHtml(formatShortDate(r.updatedAt || r.date))} · ${escapeHtml(plainExcerpt(r).slice(0, 64))}</span>
          </button>`).join('')
      : '<div style="padding:20px;text-align:center;color:var(--muted)">未找到匹配记录</div>';
  };
  input.oninput = renderHits;
  input.onkeydown = (e) => {
    if (!currentHits.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); selectedIdx = (selectedIdx + 1) % currentHits.length; highlightSelection(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selectedIdx = (selectedIdx - 1 + currentHits.length) % currentHits.length; highlightSelection(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const hit = currentHits[selectedIdx];
      if (hit) { closeModal(modal); openRecordTab(hit.id, false); }
    }
  };
  renderHits();
}

export function openStorageModal(state) {
  const st = state.status;
  if (!st) return;
  const info = normalizeStorageStats(st.storage);
  const devices = st.devices || [];
  const fmtCat = (bytes, count) => count ? `${formatBytes(bytes)} (${count})` : formatBytes(bytes);
  const caps = Array.isArray(st.capabilities) ? st.capabilities : [];
  $('storageModalBody').innerHTML = `
    <div style="margin-bottom:14px">
      <div style="font-size:0.82rem;color:var(--muted);margin-bottom:4px">空间 ID：<code style="font-family:var(--font-mono)">${escapeHtml(state.profileId)}</code> · 游标 #${state.client?.cursor || st.cursor || 0}</div>
      <div style="font-size:1.1rem;font-weight:720">${formatBytes(info.used)} / ${formatBytes(info.quota)}（${info.blobCount || st.blobCount || 0} 个加密附件块）</div>
      ${caps.length ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">${caps.map((c) => `<span class="pill">${escapeHtml(c)}</span>`).join('')}</div>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:16px">
      <div class="device-row"><span>PDF 文献</span><strong>${fmtCat(info.cats.pdf, info.counts.pdf)}</strong></div>
      <div class="device-row"><span>视频 / 音频</span><strong>${fmtCat(info.cats.media, info.counts.media)}</strong></div>
      <div class="device-row"><span>图片</span><strong>${fmtCat(info.cats.image, info.counts.image)}</strong></div>
      <div class="device-row"><span>其他附件</span><strong>${fmtCat(info.cats.other, info.counts.other)}</strong></div>
    </div>
    <h4 style="margin:0 0 8px;font-size:0.88rem">已接入设备（${devices.length}）</h4>
    ${devices.map((d) => `
      <div class="device-row">
        <strong>${escapeHtml(d.deviceName || d.deviceId)}</strong>
        <span style="color:var(--muted);font-family:var(--font-mono)">${escapeHtml(formatShortDate(d.lastSeenAt))}</span>
      </div>`).join('') || '<div style="color:var(--muted);font-size:0.84rem">暂无设备记录</div>'}
  `;
  $('storageModal').hidden = false;
}
