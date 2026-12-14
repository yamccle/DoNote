/**
 * [INPUT]: 依赖 state.js、api.js 与 index.html 中的弹窗 DOM。
 * [OUTPUT]: 提供零 Promise 悬空泄漏的 askConfirm()、配置脱敏对比弹窗 showDiffModal() 与 SSH 连接配置弹窗管理。
 * [POS]: tools/cloud-console/ui 弹窗控制层。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $, esc } from './state.js';
import { api, showToast, withButtonBusy } from './api.js';

let activeConfirmCancel = null;

export function askConfirm(title, body, okLabel = '确认执行', danger = false) {
  if (activeConfirmCancel) activeConfirmCancel();
  return new Promise((resolve) => {
    const modal = $('confirmModal');
    const okBtn = $('confirmOkBtn');
    $('confirmTitle').textContent = title;
    $('confirmBody').textContent = body;
    okBtn.textContent = okLabel;
    okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    modal.hidden = false;

    let done = false;
    const finish = (ans) => {
      if (done) return;
      done = true;
      modal.hidden = true;
      activeConfirmCancel = null;
      okBtn.onclick = null;
      resolve(ans);
    };

    activeConfirmCancel = () => finish(false);
    okBtn.onclick = () => finish(true);
    modal.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.onclick = () => finish(false);
    });
  });
}

export function showDiffModal(title, rows) {
  $('diffTitle').textContent = title;
  const html = rows?.length
    ? `<div class="table-wrap"><table class="diff-table">
        <thead><tr><th>环境变量键</th><th>当前现网值（脱敏）</th><th>备份文件内容（脱敏）</th></tr></thead>
        <tbody>
          ${rows.map((r) => `
            <tr class="${r.changed ? 'diff-row-changed' : ''}">
              <td class="mono"><strong>${esc(r.key)}</strong>${r.changed ? ' <span class="pill warn">差异</span>' : ''}</td>
              <td class="mono">${esc(r.current || '（空）')}</td>
              <td class="mono">${esc(r.backup || '（空）')}</td>
            </tr>`).join('')}
        </tbody>
      </table></div>`
    : '<p class="card-sub">两份配置文件内容为空或无可对比项。</p>';
  $('diffContent').innerHTML = html;
  $('diffModal').hidden = false;
}

export async function openConnModal() {
  try {
    const res = await api('/api/settings/connection');
    const c = res.connection;
    $('cfgHost').value = c.host || '';
    $('cfgUser').value = c.user || 'root';
    $('cfgPort').value = c.port || 22;
    $('cfgRemoteDir').value = c.remoteDir || '/opt/donote-sync';
    $('cfgKey').value = c.identityFile || '';
    $('connTestResult').hidden = true;
    $('connModal').hidden = false;
  } catch (err) {
    showToast(err.message);
  }
}

export function wireGlobalModals(onSaved) {
  $('testConnBtn').addEventListener('click', () => {
    withButtonBusy($('testConnBtn'), '测试中…', async () => {
      const box = $('connTestResult');
      box.hidden = false;
      box.className = 'notice';
      box.textContent = '正在测试免密 SSH 连通性…';
      try {
        const res = await api('/api/settings/test', {
          method: 'POST',
          body: JSON.stringify({
            host: $('cfgHost').value,
            user: $('cfgUser').value,
            port: Number($('cfgPort').value) || 22,
            remoteDir: $('cfgRemoteDir').value,
            identityFile: $('cfgKey').value
          })
        });
        box.className = 'notice ok';
        box.textContent = `连接成功（${res.latencyMs} ms）· ${res.info}`;
      } catch (err) {
        box.className = 'notice err';
        box.textContent = err.message;
      }
    });
  });

  $('connForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const submitBtn = $('connForm').querySelector('button[type="submit"]');
    withButtonBusy(submitBtn, '保存中…', async () => {
      try {
        await api('/api/settings/connection', {
          method: 'PUT',
          body: JSON.stringify({
            host: $('cfgHost').value,
            user: $('cfgUser').value,
            port: Number($('cfgPort').value) || 22,
            remoteDir: $('cfgRemoteDir').value,
            identityFile: $('cfgKey').value
          })
        });
        $('connModal').hidden = true;
        showToast('主机连接配置已保存');
        await onSaved?.();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  const closeModalEl = (m) => {
    if (!m || m.hidden) return;
    if (m.id === 'confirmModal' && activeConfirmCancel) {
      activeConfirmCancel();
      return;
    }
    m.hidden = true;
  };

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModalEl(btn.closest('.modal-backdrop')));
  });
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m) closeModalEl(m); });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = Array.from(document.querySelectorAll('.modal-backdrop')).find((m) => !m.hidden);
    if (open) closeModalEl(open);
  });
}
