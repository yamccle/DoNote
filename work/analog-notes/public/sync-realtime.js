/**
 * [INPUT]: 依赖 window.DoNoteSync、window.DoNoteSyncCrypto、#desktopSettingsPage-sync 控件与 .top-actions 容器。
 * [OUTPUT]: 驱动「设置 → 多端协同」Obsidian/Linear/iCloud 风格界面（同步健康 Hero 卡、云端存储水位条、折叠连接配置、全量选择性同步开关、设备列表、活动日志与顶栏状态胶囊）。
 * [POS]: 私有云同步桌面端交互控制器，与 sync-foundation.js、sync-transport.js 及 PrivateSyncHost.cs 协同工作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(function () {
  const syncApi = () => window.DoNoteSync;
  const cryptoApi = () => window.DoNoteSyncCrypto;

  let mounted = false;
  let connExpanded = null;

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 ** 2) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + ' MB';
    return (n / 1024 ** 3).toFixed(2) + ' GB';
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function setStatusMessage(text, tone = '') {
    const el = document.getElementById('privateSyncStatusMsg');
    if (!el) return;
    el.textContent = text || '';
    el.dataset.tone = tone;
  }

  function renderStorageBar(serverStatus) {
    const storage = serverStatus?.storage;
    const headline = document.getElementById('syncStorageHeadline');
    const meta = document.getElementById('syncStorageMeta');
    if (!headline) return;
    if (!storage) {
      headline.textContent = syncApi()?.isConfigured?.() ? '点击「刷新状态」读取服务器空间占用' : '等待连接服务器读取空间占用';
      if (meta) meta.textContent = '配额上限 32.0 GB';
      return;
    }
    const used = Number(storage.usedBytes) || 0;
    const quota = Math.max(1, Number(storage.quotaBytes) || 32 * 1024 ** 3);
    const cats = storage.categories || {};
    const pdf = Number(cats.pdf) || 0;
    const media = Number(cats.media) || 0;
    const image = Number(cats.image) || 0;
    const other = Number(cats.other) || 0;
    const free = Math.max(0, quota - used);

    const pct = v => (v <= 0 ? 0 : Math.max(0.6, Math.min(100, (v / quota) * 100))).toFixed(2) + '%';
    const setW = (id, v) => { const el = document.getElementById(id); if (el) el.style.width = pct(v); };
    const setT = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = formatBytes(v); };

    headline.textContent = `已用 ${formatBytes(used)} / ${formatBytes(quota)}`;
    if (meta) meta.textContent = `去重附件 ${storage.blobCount ?? 0} 个 · 剩余 ${formatBytes(free)}`;
    setW('syncBarPdf', pdf);
    setW('syncBarMedia', media);
    setW('syncBarImage', image);
    setW('syncBarOther', other);
    setT('syncSizePdf', pdf);
    setT('syncSizeMedia', media);
    setT('syncSizeImage', image + other);
    setT('syncSizeFree', free);
  }

  function renderDevices(serverStatus, summary) {
    const box = document.getElementById('privateSyncDevicesList');
    if (!box) return;
    const devices = Array.isArray(serverStatus?.devices) && serverStatus.devices.length
      ? serverStatus.devices
      : [{ deviceId: summary.deviceId || 'local', deviceName: summary.deviceName || '本机工作台', lastSeenAt: '' }];
    box.innerHTML = devices.map(dev => {
      const isSelf = dev.deviceId === summary.deviceId;
      const seen = dev.lastSeenAt ? new Date(dev.lastSeenAt).toLocaleString('zh-CN', { hour12: false }) : '当前设备';
      return `<span class="sync-device-chip"><strong>${escapeHtml(dev.deviceName || dev.deviceId)}${isSelf ? '（本机）' : ''}</strong><small>${escapeHtml(seen)}</small></span>`;
    }).join('');
  }

  function renderActivityLog() {
    const list = document.getElementById('privateSyncLogList');
    if (!list) return;
    const entries = syncApi()?.getActivityLog?.() || [];
    if (!entries.length) {
      list.innerHTML = '<div class="sync-log-item"><span>暂无同步活动记录</span></div>';
      return;
    }
    list.innerHTML = entries.map(item => {
      const t = item.at ? new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false }) : '';
      return `<div class="sync-log-item" data-tone="${escapeHtml(item.tone)}"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.detail)}</span><time>${escapeHtml(t)}</time></div>`;
    }).join('');
  }

  function updateVisualState(stateOverride, messageOverride) {
    const api = syncApi();
    if (!api) return;
    const cfg = api.getConfig?.() || {};
    const configured = api.isConfigured?.();
    const e2ee = !!cryptoApi()?.isE2eeEnabled?.();
    const last = api.getLastStatus?.() || { state: 'idle', message: '' };
    const state = stateOverride || (configured ? last.state : 'unconfigured');

    const hero = document.getElementById('privateSyncHeroCard');
    const title = document.getElementById('syncHeroTitle');
    const sub = document.getElementById('syncHeroSub');
    const badge = document.getElementById('privateSyncBadge');
    const navDot = document.getElementById('settingsSyncNavDot');
    const topPill = document.getElementById('privateSyncTopBtn');

    if (hero) hero.dataset.state = state;
    if (navDot) navDot.dataset.state = configured ? state : 'unconfigured';

    if (title && sub) {
      if (!configured) {
        title.textContent = '尚未连接私有云服务器';
        sub.textContent = '配置阿里云 ECS 地址与访问令牌后，即可开启跨设备全量加密增量同步';
      } else if (state === 'syncing') {
        title.textContent = '正在同步资料库…';
        sub.textContent = messageOverride || '正在核对 SHA-256 附件指纹并交换增量变更';
      } else if (state === 'error') {
        title.textContent = '私有云同步遇到问题';
        sub.textContent = messageOverride || last.message || '请检查服务器连通性、令牌或加密口令';
      } else if (state === 'dirty') {
        title.textContent = '检测到本地变更，等待推送';
        sub.textContent = messageOverride || '将在 5 秒内自动静默推送，也可立即点击右侧同步';
      } else {
        title.textContent = '私有云同步已就绪';
        const securityTag = (e2ee ? 'E2EE 端到端加密' : '建议开启 E2EE')
          + (cfg.dpapiProtected ? ' · DPAPI 保护' : '');
        sub.textContent = cfg.lastSummary ? `${cfg.lastSummary} · ${securityTag}` : `${cfg.endpoint} · ${securityTag}`;
      }
    }

    if (badge) {
      if (!configured) { badge.textContent = '未配置'; badge.dataset.tone = 'muted'; }
      else if (state === 'syncing') { badge.textContent = '同步中…'; badge.dataset.tone = 'busy'; }
      else if (state === 'error') { badge.textContent = '连接异常'; badge.dataset.tone = 'error'; }
      else if (state === 'dirty') { badge.textContent = '待推送'; badge.dataset.tone = 'warn'; }
      else { badge.textContent = e2ee ? 'E2EE 已保护' : '已连接'; badge.dataset.tone = 'ok'; }
    }

    const sumTitle = document.getElementById('syncConnSummaryTitle');
    const sumSub = document.getElementById('syncConnSummarySub');
    if (sumTitle && sumSub) {
      sumTitle.textContent = configured ? cfg.endpoint : '私有云节点未设置';
      sumSub.textContent = configured
        ? `${e2ee ? '本机 AES-256-GCM 加密（服务器仅存密文）' : '未设 E2EE 口令'}${cfg.dpapiProtected ? ' · DPAPI 加密存盘' : ''}`
        : '支持阿里云 ECS 公网 IP 或 HTTPS 域名 · 凭据通过 Windows DPAPI 加密保护';
    }

    if (topPill) {
      topPill.hidden = !configured;
      topPill.dataset.state = state;
      const label = topPill.querySelector('.private-sync-top-label');
      if (label) {
        label.textContent = state === 'syncing' ? '同步中…' : state === 'error' ? '同步异常' : state === 'dirty' ? '待同步' : '云同步';
      }
      topPill.title = messageOverride || last.message || '私有云同步 · 点击立即同步';
    }
  }

  function applyConnFold(configured) {
    const form = document.getElementById('privateSyncConnForm');
    const btn = document.getElementById('privateSyncEditConnBtn');
    if (!form) return;
    const expanded = connExpanded !== null ? connExpanded : !configured;
    form.hidden = !expanded;
    if (btn) btn.textContent = expanded ? '收起配置' : '编辑连接';
  }

  function refreshCard(forcePopulate = false) {
    const api = syncApi();
    if (!api) return;
    const cfg = api.getConfig?.() || {};
    const summary = api.getReadinessSummary?.() || {};
    const policy = api.getSyncPolicy?.() || {};
    const serverStatus = api.getLastServerStatus?.();

    if (forcePopulate) {
      const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
      setV('privateSyncEndpoint', cfg.endpoint);
      setV('privateSyncToken', cfg.token);
      setV('privateSyncPassphrase', cfg.passphrase);
      setV('privateSyncDeviceName', summary.deviceName);
      applyConnFold(api.isConfigured?.());
    }

    const autoBtn = document.getElementById('privateSyncAutoToggle');
    if (autoBtn) autoBtn.setAttribute('aria-checked', String(!!cfg.autoSync));

    document.querySelectorAll('[data-sync-policy]').forEach(btn => {
      const key = btn.dataset.syncPolicy;
      btn.setAttribute('aria-checked', String(policy[key] !== false));
    });

    const maxSel = document.getElementById('privateSyncMaxFileMb');
    if (maxSel && policy.maxFileMb) maxSel.value = String(policy.maxFileMb);

    const statsEl = document.getElementById('privateSyncStats');
    if (statsEl) {
      statsEl.textContent = `当前游标 #${summary.remoteCursor || 0} · 本机记录 ${summary.totalRecords || 0} 条 · 已指纹化附件 ${summary.hashedAttachments || 0}/${summary.totalAttachments || 0}`;
    }

    renderStorageBar(serverStatus);
    renderDevices(serverStatus, summary);
    renderActivityLog();
    updateVisualState();
  }

  function persistFormConfig() {
    const api = syncApi();
    const autoOn = document.getElementById('privateSyncAutoToggle')?.getAttribute('aria-checked') === 'true';
    return api.saveConfig({
      endpoint: document.getElementById('privateSyncEndpoint')?.value || '',
      token: document.getElementById('privateSyncToken')?.value || '',
      passphrase: document.getElementById('privateSyncPassphrase')?.value || '',
      deviceName: document.getElementById('privateSyncDeviceName')?.value || '',
      autoSync: autoOn
    });
  }

  function bindSettingsEvents() {
    const page = document.getElementById('desktopSettingsPage-sync');
    if (!page) return;

    page.querySelectorAll('[data-toggle-secret]').forEach(btn => {
      btn.addEventListener('click', event => {
        event.stopPropagation();
        const target = document.getElementById(btn.dataset.toggleSecret);
        if (!target) return;
        const show = target.type === 'password';
        target.type = show ? 'text' : 'password';
        btn.textContent = show ? '隐藏' : '显示';
      });
    });

    document.getElementById('privateSyncEditConnBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      const form = document.getElementById('privateSyncConnForm');
      connExpanded = !!form?.hidden;
      applyConnFold(syncApi()?.isConfigured?.());
    });

    document.getElementById('privateSyncAutoToggle')?.addEventListener('click', event => {
      event.stopPropagation();
      const api = syncApi();
      const next = !api.isAutoSyncEnabled?.();
      api.setAutoSyncEnabled?.(next);
      if (api.isConfigured?.()) persistFormConfig();
      refreshCard(false);
    });

    page.querySelectorAll('[data-sync-policy]').forEach(btn => {
      btn.addEventListener('click', event => {
        event.stopPropagation();
        const key = btn.dataset.syncPolicy;
        const cur = btn.getAttribute('aria-checked') !== 'false';
        syncApi()?.setSyncPolicy?.({ [key]: !cur });
        refreshCard(false);
      });
    });

    document.getElementById('privateSyncMaxFileMb')?.addEventListener('change', event => {
      syncApi()?.setSyncPolicy?.({ maxFileMb: Number(event.target.value) || 2048 });
      refreshCard(false);
    });

    document.getElementById('privateSyncLogToggleBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      const panel = document.getElementById('privateSyncLogPanel');
      if (!panel) return;
      panel.hidden = !panel.hidden;
      if (!panel.hidden) renderActivityLog();
    });

    document.getElementById('privateSyncClearLogBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      syncApi()?.clearActivityLog?.();
      renderActivityLog();
    });

    document.getElementById('privateSyncSaveBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      try {
        const saved = persistFormConfig();
        const msg = saved.endpoint && saved.token
          ? (saved.passphrase ? '配置已保存（已开启 DNE1 端到端加密）。' : '配置已保存（建议设置端到端加密口令）。')
          : '已清空私有云同步配置。';
        setStatusMessage(msg, 'ok');
        if (saved.endpoint && saved.token) { connExpanded = false; applyConnFold(true); }
        if (typeof toast === 'function') toast(msg);
      } catch (err) {
        setStatusMessage(err?.message || '配置格式无效。', 'error');
      }
    });

    const runProbe = async triggerBtn => {
      try {
        persistFormConfig();
        if (triggerBtn) triggerBtn.disabled = true;
        setStatusMessage('正在探测私有云节点…', 'busy');
        const res = await syncApi().probeNode();
        const msg = `连接正常 · 云端记录 ${res.totalRecords ?? res.recordCount ?? 0} 条 · 游标 #${res.cursor ?? 0}`;
        setStatusMessage(msg, 'ok');
        updateVisualState('synced', msg);
        if (typeof toast === 'function') toast('私有云节点连接正常');
      } catch (err) {
        const msg = err?.message || '连接失败，请检查服务器地址、端口与令牌。';
        setStatusMessage(msg, 'error');
        updateVisualState('error', msg);
      } finally {
        if (triggerBtn) triggerBtn.disabled = false;
      }
    };

    document.getElementById('privateSyncTestConnBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      void runProbe(event.currentTarget);
    });
    document.getElementById('privateSyncProbeBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      void runProbe(event.currentTarget);
    });

    document.getElementById('privateSyncNowBtn')?.addEventListener('click', async event => {
      event.stopPropagation();
      const btn = event.currentTarget;
      try {
        if (!syncApi()?.isConfigured?.()) {
          connExpanded = true;
          applyConnFold(false);
          setStatusMessage('请先填写服务器地址与访问令牌。', 'error');
          return;
        }
        persistFormConfig();
        btn.disabled = true;
        setStatusMessage('正在执行增量双向同步…', 'busy');
        const res = await syncApi().syncNow();
        const msg = `同步完成 · 游标 #${res.cursor} · 拉取记录 ${res.pulledCount} 条`
          + (res.mergedMdCount ? ` · 合并 MD 高亮 ${res.mergedMdCount} 份` : '')
          + (res.e2ee ? '（E2EE）' : '');
        setStatusMessage(msg, 'ok');
        if (typeof toast === 'function') toast('私有云同步完成');
      } catch (err) {
        const msg = err?.message || '同步失败。';
        setStatusMessage(msg, 'error');
        if (typeof toast === 'function') toast(msg);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function mountTopbarPill() {
    const actions = document.querySelector('.top-actions');
    const backupBtn = document.getElementById('backupBtn');
    if (!actions || document.getElementById('privateSyncTopBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'privateSyncTopBtn';
    btn.className = 'secondary private-sync-top-pill';
    btn.hidden = true;
    btn.innerHTML = '<span class="private-sync-top-dot" aria-hidden="true"></span><span class="private-sync-top-label">云同步</span>';
    btn.addEventListener('click', async () => {
      const api = syncApi();
      if (!api?.isConfigured?.() || api.isSyncing?.()) return;
      try {
        await api.syncNow();
        if (typeof toast === 'function') toast('私有云同步完成');
      } catch (err) {
        if (typeof toast === 'function') toast(err?.message || '同步失败');
      }
    });
    if (backupBtn && backupBtn.parentElement === actions) actions.insertBefore(btn, backupBtn);
    else actions.appendChild(btn);
  }

  async function init() {
    if (mounted) return;
    mounted = true;
    mountTopbarPill();
    bindSettingsEvents();

    if (window.DoNoteSync) {
      window.DoNoteSync.refreshSettingsCard = () => refreshCard(false);
    }

    window.addEventListener('donote:sync-status', e => {
      const detail = e?.detail || {};
      updateVisualState(detail.state, detail.message);
      if (detail.message) {
        setStatusMessage(detail.message, detail.state === 'error' ? 'error' : detail.state === 'synced' ? 'ok' : '');
      }
    });

    document.querySelector('[data-settings-group="sync"]')?.addEventListener('click', () => {
      refreshCard(true);
    });

    await syncApi()?.hydrateHostConfig?.();
    refreshCard(true);

    setTimeout(() => {
      const api = syncApi();
      if (api?.isAutoSyncEnabled?.() && api?.isConfigured?.() && !api.isSyncing?.()) {
        api.syncNow().catch(() => {});
      }
    }, 3500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void init(); }, { once: true });
  } else {
    void init();
  }
})();
