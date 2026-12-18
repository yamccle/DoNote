/**
 * [INPUT]: 维护控制台全局前端响应式状态与格式化工具函数。
 * [OUTPUT]: 导出 state 对象、VIEW_TITLES 映射及 esc/fmtBytes/fmtUptime/fmtLocalTime/fmtSpeed 工具。
 * [POS]: tools/cloud-console/ui 状态与格式化基础层。
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
export const $ = (id) => document.getElementById(id);

export const VIEW_TITLES = {
  overview: '总览仪表盘',
  security: '安全与配置',
  downloads: '安装包与提取码分发中心',
  storage: '存储治理与 DNE2 加密体检',
  deploy: '发布、后端升级与备案 HTTPS',
  logs: '实时日志、审计记录与索引快照'
};

export const state = {
  view: 'overview',
  data: null,
  loading: false,
  error: '',
  lastRotatedToken: '',
  preflight: null,
  preflightLoading: false,
  selectedBackups: new Set(),
  logTab: 'stream', // 'stream' | 'audit' | 'maintenance'
  logContainer: 'donote-sync',
  logFilter: '',
  logLines: [],
  logAutoScroll: true,
  logEs: null,
  logClosedIntentionally: false,
  maintLogs: '',
  maintLoading: false,
  dlChecksums: {},
  localCandidates: null,
  localCandidatesLoading: false,
  activeUploadJob: null,
  autoRefresh: false
};

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmtBytes(b) {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

export function fmtSpeed(bps) {
  const n = Number(bps) || 0;
  if (n < 1024) return `${n} B/s`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB/s`;
  return `${(n / 1048576).toFixed(2)} MB/s`;
}

export function fmtUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分 ${s % 60} 秒`;
}

/**
 * 将 ISO UTC 时间准确转换为本机时区（如北京时间 YYYY-MM-DD HH:mm:ss）。
 */
export function fmtLocalTime(iso, withSeconds = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base;
}
