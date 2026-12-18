/**
 * [INPUT]: 读写浏览器 sessionStorage/localStorage，解析云端存储配额、同步错误码（409/413/507）与学者成长数据。
 * [OUTPUT]: 提供会话持久化、明暗主题与三档语义色彩偏好、存储统计归一化、同步错误友好文案及跨端学者成长汇总函数。
 * [POS]: web/app 基础设施与偏好状态层，从 app.js 拆分，零 DOM 耦合以支持纯 Node 自动化单测。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export const SESSION_STORAGE_KEY = 'donote-web-session-v1';
export const SESSION_TTL_MS = 3 * 60 * 60 * 1000;
export const COLOR_CODING_KEY = 'donote-web-color-coding';
export const COLOR_CODING_MODES = ['subtle', 'balanced', 'vivid'];
export const COLOR_CODING_LABELS = {
  subtle: '色度：克制',
  balanced: '色度：清晰',
  vivid: '色度：鲜明'
};

export function saveActiveSession(client, activeTabId = 'home', expiresAt = Date.now() + SESSION_TTL_MS) {
  if (!client || client.isDemo) return;
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
      baseUrl: client.baseUrl,
      token: client.token,
      passphrase: client.passphrase,
      profileId: client.profileId || '',
      isWebSession: !!client.isWebSession,
      expiresAt,
      activeTabId: activeTabId || 'home'
    }));
  } catch {}
}

export function updateStoredActiveTab(activeTabId) {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || Date.now() >= Number(data.expiresAt || 0)) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    data.activeTabId = activeTabId || 'home';
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

export function loadValidSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.baseUrl || !data?.token || !data?.expiresAt || Date.now() >= Number(data.expiresAt)) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return data;
  } catch {
    try { sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch {}
    return null;
  }
}

export function clearStoredSession() {
  try { sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch {}
}

export function loadColorCodingMode() {
  try {
    const raw = localStorage.getItem(COLOR_CODING_KEY);
    if (COLOR_CODING_MODES.includes(raw)) return raw;
  } catch {}
  return 'balanced';
}

export function nextColorCodingMode(current) {
  const idx = COLOR_CODING_MODES.indexOf(current);
  return COLOR_CODING_MODES[(idx + 1) % COLOR_CODING_MODES.length];
}

export function normalizeStorageStats(st) {
  if (!st) return { used: 0, quota: 1, blobCount: 0, cats: { pdf: 0, media: 0, image: 0, other: 0 }, counts: {} };
  const used = Number(st.usedBytes ?? st.totalBytes ?? 0);
  const quota = Math.max(1, Number(st.quotaBytes || 1));
  const rawCats = st.categories || {};
  const byCat = st.byCategory || {};
  const pickBytes = (k) => Number(rawCats[k] ?? byCat[k]?.bytes ?? 0);
  const pickCount = (k) => Number(byCat[k]?.count ?? 0);
  return {
    used,
    quota,
    blobCount: Number(st.blobCount || 0),
    cats: { pdf: pickBytes('pdf'), media: pickBytes('media'), image: pickBytes('image'), other: pickBytes('other') },
    counts: { pdf: pickCount('pdf'), media: pickCount('media'), image: pickCount('image'), other: pickCount('other') }
  };
}

export function formatSyncError(err, fallback = '同步失败') {
  const status = Number(err?.status || 0);
  if (status === 413) {
    return '云端账号附件配额已满（25 GiB 上限），已保留当前内容并暂停重试，请先清理大附件。';
  }
  if (status === 507) {
    return '服务器剩余磁盘空间不足 5 GiB 写入保护阈值，已保留当前内容，请稍后或扩容后重试。';
  }
  if (status === 409) {
    return '云端批注或记录版本已更新，已拉取最新副本，请确认后重试。';
  }
  if (status === 401 || status === 403) {
    return '会话或令牌已失效，请重新登录解锁工作台。';
  }
  return String(err?.message || fallback);
}

export function computeScholarSummary({ profile, usage, achievements, records = [] }) {
  const name = String(profile?.name || '').trim() || '学者工作台';
  const role = String(profile?.role || '').trim();
  const dayKeys = new Set(Object.keys(usage?.days || {}));
  for (const dev of Object.values(usage?.byDevice || {})) {
    for (const d of Object.keys(dev?.days || {})) dayKeys.add(d);
  }
  const byDeviceMins = Object.values(usage?.byDevice || {})
    .reduce((sum, v) => sum + Math.max(0, Math.floor(Number(v?.focusMinutes) || 0)), 0);
  const focusMinutes = Math.max(Math.floor(Number(usage?.focusMinutes) || 0), byDeviceMins);

  const unlockedSet = new Set(Object.keys(achievements?.unlocked || {}));
  for (const rec of records || []) {
    if (rec?.flashcardKind) unlockedSet.add(rec.flashcardKind);
  }
  const normalCount = (records || []).filter((r) => r && !r.flashcardKind && !r._isDraft && r.type !== 'custom-achievement').length;
  const activeDays = dayKeys.size;
  const xp = activeDays * 20 + Math.floor(focusMinutes / 5) * 5 + unlockedSet.size * 60 + normalCount * 4;
  const level = Math.max(1, Math.floor(xp / 180) + 1);
  const ranks = ['启蒙学人', '研读新秀', '文献专才', '课题中坚', '跨界学者', '经纬宗师'];
  const rankTitle = ranks[Math.min(ranks.length - 1, Math.floor((level - 1) / 2))];

  return {
    name,
    role,
    activeDays,
    focusMinutes,
    focusLabel: focusMinutes >= 60 ? `${(focusMinutes / 60).toFixed(1)}h` : `${focusMinutes}m`,
    unlockedCount: unlockedSet.size,
    xp,
    level,
    rankTitle
  };
}
