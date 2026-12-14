/**
 * [INPUT]: 读取页面 meta[name="console-token"] 注入的会话令牌。
 * [OUTPUT]: 导出 CONSOLE_TOKEN、带鉴权的 api() 请求器、showToast() 与防双击 withButtonBusy()。
 * [POS]: tools/cloud-console/ui 网络通信与交互反馈层。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { $ } from './state.js';

export const CONSOLE_TOKEN = document.querySelector('meta[name="console-token"]')?.content || '';

export function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 3200);
}

export async function api(urlPath, opts = {}) {
  const res = await fetch(urlPath, {
    ...opts,
    headers: {
      'X-Console-Token': CONSOLE_TOKEN,
      ...(opts.body && !(opts.body instanceof ArrayBuffer) && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    }
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

/**
 * 统一防止按钮双击并发提交：执行期间禁用按钮并展示进行中文案，结束后自动恢复。
 */
export async function withButtonBusy(btn, busyText, fn) {
  if (btn?.disabled) return;
  const prevText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    if (busyText) btn.textContent = busyText;
  }
  try {
    return await fn();
  } finally {
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }
}
