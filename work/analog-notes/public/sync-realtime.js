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
  let activeAuthMode = 'account';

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
    const hasRemote = devices.some(d => d.deviceId && d.deviceId !== summary.deviceId);
    const chips = devices.map(dev => {
      const isSelf = dev.deviceId === summary.deviceId;
      const seen = dev.lastSeenAt ? new Date(dev.lastSeenAt).toLocaleString('zh-CN', { hour12: false }) : '当前设备';
      const revokeBtn = !isSelf && serverStatus?.devices?.length && dev.deviceId
        ? `<button type="button" class="sync-device-revoke" data-revoke-device="${escapeHtml(dev.deviceId)}" data-device-name="${escapeHtml(dev.deviceName || dev.deviceId)}" title="强制该设备下线">移除</button>`
        : '';
      return `<span class="sync-device-chip"><strong>${escapeHtml(dev.deviceName || dev.deviceId)}${isSelf ? '（本机）' : ''}</strong><small>${escapeHtml(seen)}</small>${revokeBtn}</span>`;
    }).join('');
    const pruneBtn = hasRemote
      ? `<button type="button" class="sync-devices-prune" data-prune-devices="30">清理 30 天前离线设备</button>`
      : '';
    box.innerHTML = chips + pruneBtn;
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

  function updateVisualState(stateOverride, messageOverride, percentOverride) {
    const api = syncApi();
    if (!api) return;
    const cfg = api.getConfig?.() || {};
    const configured = api.isConfigured?.();
    const e2ee = !!cryptoApi()?.isE2eeEnabled?.();
    const last = api.getLastStatus?.() || { state: 'idle', message: '', percent: null };
    const isActiveSync = !!api.isSyncing?.();
    let state = stateOverride || (configured ? last.state : 'unconfigured');
    if (isActiveSync && state !== 'error') state = 'syncing';
    const pct = typeof percentOverride === 'number' ? percentOverride : (typeof last.percent === 'number' ? last.percent : null);
    const liveMsg = messageOverride || last.message || '';

    const hero = document.getElementById('privateSyncHeroCard');
    const title = document.getElementById('syncHeroTitle');
    const sub = document.getElementById('syncHeroSub');
    const badge = document.getElementById('privateSyncBadge');
    const navDot = document.getElementById('settingsSyncNavDot');
    const topPill = document.getElementById('privateSyncTopBtn');
    const nowBtn = document.getElementById('privateSyncNowBtn');
    const cancelBtn = document.getElementById('privateSyncCancelBtn');
    const progWrap = document.getElementById('syncHeroProgressWrap');
    const progText = document.getElementById('syncHeroProgressText');
    const progPct = document.getElementById('syncHeroProgressPct');
    const progFill = document.getElementById('syncHeroProgressFill');
    const progTrack = document.getElementById('syncHeroProgressTrack');

    if (hero) hero.dataset.state = state;
    if (navDot) navDot.dataset.state = configured ? state : 'unconfigured';

    if (title && sub) {
      if (!configured) {
        title.textContent = '尚未连接私有云服务器';
        sub.textContent = '登录私有云账号或配置访问令牌后，即可开启跨设备全量加密增量同步';
      } else if (state === 'syncing') {
        title.textContent = pct !== null ? `正在同步资料库 · ${pct}%` : '正在同步资料库…';
        const securityTag = (e2ee ? 'E2EE 端到端加密' : '增量同步') + (cfg.dpapiProtected ? ' · DPAPI 保护' : '');
        sub.textContent = `${cfg.endpoint} · ${securityTag}`;
      } else if (state === 'error') {
        title.textContent = '私有云同步遇到问题';
        sub.textContent = liveMsg || '请检查服务器连通性、令牌或加密口令';
      } else if (state === 'dirty') {
        title.textContent = '检测到本地变更，等待推送';
        sub.textContent = liveMsg || '将在 5 秒内自动静默推送，也可立即点击右侧同步';
      } else {
        title.textContent = '私有云同步已就绪';
        const securityTag = (e2ee ? 'E2EE 端到端加密' : '建议开启 E2EE')
          + (cfg.dpapiProtected ? ' · DPAPI 保护' : '');
        sub.textContent = cfg.lastSummary ? `${cfg.lastSummary} · ${securityTag}` : `${cfg.endpoint} · ${securityTag}`;
      }
    }

    if (progWrap) {
      const showProg = configured && state === 'syncing';
      progWrap.hidden = !showProg;
      if (showProg) {
        const clamped = pct !== null ? Math.max(2, Math.min(100, Math.round(pct))) : 8;
        if (progText) {
          progText.textContent = liveMsg || '正在准备同步…';
          progText.title = liveMsg || '';
        }
        if (progPct) progPct.textContent = pct !== null ? `${Math.round(pct)}%` : '进行中';
        if (progFill) progFill.style.width = `${clamped}%`;
        if (progTrack) progTrack.setAttribute('aria-valuenow', String(pct !== null ? Math.round(pct) : 0));
      }
    }

    if (nowBtn) {
      nowBtn.disabled = state === 'syncing';
      nowBtn.textContent = state === 'syncing' ? (pct !== null ? `同步中 ${Math.round(pct)}%` : '同步中…') : '立即同步';
    }
    if (cancelBtn) {
      cancelBtn.hidden = state !== 'syncing';
      cancelBtn.disabled = false;
    }

    if (badge) {
      if (!configured) { badge.textContent = '未配置'; badge.dataset.tone = 'muted'; }
      else if (state === 'syncing') { badge.textContent = pct !== null ? `同步中 ${Math.round(pct)}%` : '同步中…'; badge.dataset.tone = 'busy'; }
      else if (state === 'error') { badge.textContent = '连接异常'; badge.dataset.tone = 'error'; }
      else if (state === 'dirty') { badge.textContent = '待推送'; badge.dataset.tone = 'warn'; }
      else { badge.textContent = e2ee ? 'E2EE 已保护' : '已连接'; badge.dataset.tone = 'ok'; }
    }

    const sumTitle = document.getElementById('syncConnSummaryTitle');
    const sumSub = document.getElementById('syncConnSummarySub');
    if (sumTitle && sumSub) {
      sumTitle.textContent = configured ? cfg.endpoint : '私有云节点未设置';
      const expTag = cfg.sessionExpiresAt && cfg.token?.startsWith('as_') ? ` · 会话至 ${cfg.sessionExpiresAt.slice(0, 10)}` : '';
      const accountTag = cfg.authMode === 'account' && cfg.username ? `账号 ${cfg.username}（自动续签${expTag}） · ` : '';
      sumSub.textContent = configured
        ? `${accountTag}${e2ee ? '本机 AES-256-GCM 加密（服务器仅存密文）' : '未设 E2EE 口令'}${cfg.dpapiProtected ? ' · DPAPI 加密存盘' : ''}`
        : '支持阿里云 ECS 公网 IP 或 HTTPS 域名 · 凭据通过 Windows DPAPI 加密保护';
    }

    if (topPill) {
      topPill.hidden = !configured;
      topPill.dataset.state = state;
      const label = topPill.querySelector('.private-sync-top-label');
      if (label) {
        label.textContent = state === 'syncing' ? (pct !== null ? `同步 ${Math.round(pct)}%` : '同步中…') : state === 'error' ? '同步异常' : state === 'dirty' ? '待同步' : '云同步';
      }
      topPill.title = liveMsg || '私有云同步 · 点击立即同步';
    }
  }

  function applyAuthModeUi(mode) {
    const clean = mode === 'token' ? 'token' : 'account';
    activeAuthMode = clean;
    const cfg = syncApi()?.getConfig?.() || {};
    document.querySelectorAll('[data-sync-auth-mode]').forEach(tab => {
      tab.setAttribute('aria-selected', String(tab.dataset.syncAuthMode === clean));
    });
    document.querySelectorAll('[data-sync-mode-field]').forEach(el => {
      el.hidden = el.dataset.syncModeField !== clean;
    });
    const saveBtn = document.getElementById('privateSyncSaveBtn');
    if (saveBtn) saveBtn.textContent = clean === 'account' ? '登录并保存' : '保存配置';
    const logoutBtn = document.getElementById('privateSyncLogoutBtn');
    if (logoutBtn) logoutBtn.hidden = !(clean === 'account' && cfg.authMode === 'account' && cfg.token);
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
      setV('privateSyncUsername', cfg.username);
      setV('privateSyncAccountPass', cfg.passphrase);
      setV('privateSyncToken', cfg.authMode === 'token' ? cfg.token : '');
      setV('privateSyncPassphrase', cfg.passphrase);
      setV('privateSyncDeviceName', summary.deviceName);
      applyAuthModeUi(cfg.authMode || 'account');
      applyConnFold(api.isConfigured?.());
    } else {
      const logoutBtn = document.getElementById('privateSyncLogoutBtn');
      if (logoutBtn) logoutBtn.hidden = !(activeAuthMode === 'account' && cfg.authMode === 'account' && cfg.token);
    }

    const autoBtn = document.getElementById('privateSyncAutoToggle');
    if (autoBtn) autoBtn.setAttribute('aria-checked', String(!!cfg.autoSync));

    document.querySelectorAll('[data-sync-policy]').forEach(btn => {
      const key = btn.dataset.syncPolicy;
      const checked = key === 'onDemandBlobs' ? policy[key] === true : policy[key] !== false;
      btn.setAttribute('aria-checked', String(checked));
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

  function persistFormConfig(opts = {}) {
    const api = syncApi();
    const endpoint = (document.getElementById('privateSyncEndpoint')?.value || '').trim();
    const autoOn = document.getElementById('privateSyncAutoToggle')?.getAttribute('aria-checked') === 'true';
    const deviceName = document.getElementById('privateSyncDeviceName')?.value || '';
    if (activeAuthMode === 'account') {
      const username = (document.getElementById('privateSyncUsername')?.value || '').trim();
      const accountPass = document.getElementById('privateSyncAccountPass')?.value || '';
      const explicitClear = Boolean(opts.allowClearToken && !endpoint && !username);
      return api.saveConfig({
        endpoint,
        authMode: endpoint ? 'account' : '',
        username,
        clearToken: explicitClear,
        passphrase: accountPass,
        deviceName,
        autoSync: autoOn
      });
    }
    const token = (document.getElementById('privateSyncToken')?.value || '').trim();
    const explicitClear = Boolean(opts.allowClearToken && !endpoint && !token);
    return api.saveConfig({
      endpoint,
      authMode: endpoint ? 'token' : '',
      username: '',
      token,
      clearToken: explicitClear,
      passphrase: document.getElementById('privateSyncPassphrase')?.value || '',
      deviceName,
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

    document.getElementById('privateSyncDevicesList')?.addEventListener('click', async event => {
      const revokeBtn = event.target.closest('[data-revoke-device]');
      const pruneBtn = event.target.closest('[data-prune-devices]');
      const api = syncApi();
      if (!api?.revokeDevices || (!revokeBtn && !pruneBtn)) return;
      const devId = revokeBtn?.dataset?.revokeDevice || '';
      const devName = revokeBtn?.dataset?.deviceName || devId;
      const pruneDays = Number(pruneBtn?.dataset?.pruneDevices || 0);
      const ask = pruneDays > 0
        ? `清理超过 ${pruneDays} 天未活跃的历史设备并撤销其同步权限？`
        : `移除设备「${devName}」并强制其下线？（不会删除该设备本机已存资料）`;
      const confirmed = typeof window.donoteConfirm === 'function'
        ? await window.donoteConfirm(ask, { title: '多端设备管理', confirmText: pruneDays > 0 ? '清理历史设备' : '移除并下线', danger: true })
        : window.confirm(ask);
      if (!confirmed) return;
      try {
        const res = await api.revokeDevices(pruneDays > 0 ? { pruneOlderThanDays: pruneDays } : { deviceIds: [devId] });
        const count = (res?.revokedDeviceIds || []).length;
        const msg = pruneDays > 0 ? `已清理 ${count} 台离线设备` : `已移除设备「${devName}」`;
        setStatusMessage(msg, 'ok');
        if (typeof toast === 'function') toast(msg);
      } catch (err) {
        setStatusMessage(err?.message || '设备管理操作失败', 'error');
        if (typeof toast === 'function') toast(err?.message || '设备管理操作失败');
      }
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
        const cur = btn.getAttribute('aria-checked') === 'true';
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

    document.getElementById('openSyncFromBackupBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      document.getElementById('backup')?.close?.();
      window.DoNoteSettings?.open?.('sync');
      document.querySelector('[data-settings-group="sync"]')?.click?.();
    });

    page.querySelectorAll('[data-sync-auth-mode]').forEach(tab => {
      tab.addEventListener('click', event => {
        event.stopPropagation();
        const nextMode = tab.dataset.syncAuthMode === 'token' ? 'token' : 'account';
        applyAuthModeUi(nextMode);
        setStatusMessage('', '');
      });
    });

    document.getElementById('privateSyncLogoutBtn')?.addEventListener('click', async event => {
      event.stopPropagation();
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        await syncApi().logoutAccount({ clearPassphrase: false });
        connExpanded = true;
        refreshCard(true);
        const msg = '已退出云端账号（本地资料与加密口令已安全保留）。';
        setStatusMessage(msg, '');
        if (typeof toast === 'function') toast('已退出云端账号');
      } catch (err) {
        setStatusMessage(err?.message || '退出登录失败。', 'error');
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('privateSyncSaveBtn')?.addEventListener('click', async event => {
      event.stopPropagation();
      const btn = event.currentTarget;
      if (activeAuthMode === 'account') {
        const endpoint = (document.getElementById('privateSyncEndpoint')?.value || '').trim();
        const username = (document.getElementById('privateSyncUsername')?.value || '').trim();
        const passphrase = (document.getElementById('privateSyncAccountPass')?.value || '').trim();
        const deviceName = document.getElementById('privateSyncDeviceName')?.value || '';
        const autoSync = document.getElementById('privateSyncAutoToggle')?.getAttribute('aria-checked') === 'true';
        if (!endpoint && !username && !passphrase) {
          persistFormConfig({ allowClearToken: true });
          setStatusMessage('已清空私有云同步配置。', 'ok');
          if (typeof toast === 'function') toast('已清空私有云同步配置。');
          return;
        }
        btn.disabled = true;
        setStatusMessage('正在零知识派生校验并登录私有云…', 'busy');
        try {
          const res = await syncApi().loginWithAccount({ endpoint, username, passphrase, deviceName, autoSync });
          await syncApi().probeNode().catch(() => {});
          connExpanded = false;
          refreshCard(true);
          const msg = `已登录账号 ${res.config?.username || username}（已开启 E2EE 端到端加密与自动续签）。`;
          setStatusMessage(msg, 'ok');
          if (typeof toast === 'function') toast('私有云账号登录成功');
        } catch (err) {
          setStatusMessage(err?.message || '账号登录失败，请检查服务器地址、账号与密码。', 'error');
        } finally {
          btn.disabled = false;
        }
        return;
      }
      try {
        const saved = persistFormConfig({ allowClearToken: true });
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

    const runProbe = async (triggerBtn, fromForm = false) => {
      try {
        const formEndpoint = (document.getElementById('privateSyncEndpoint')?.value || '').trim();
        const formToken = (document.getElementById('privateSyncToken')?.value || '').trim();
        if (triggerBtn) triggerBtn.disabled = true;
        setStatusMessage('正在探测私有云节点…', 'busy');
        if (fromForm && activeAuthMode === 'account') {
          const health = await syncApi().probeServerHealth(formEndpoint);
          if (!health?.webAuthEnabled) {
            setStatusMessage('服务器连通正常，但尚未开启账号密码登录（DONOTE_WEB_USER），请切换为「访问令牌」模式或先配置服务端账号。', 'error');
            return;
          }
          const cfg = syncApi().getConfig?.() || {};
          if (cfg.authMode === 'account' && cfg.token && cfg.endpoint && formEndpoint && new URL(formEndpoint).origin === cfg.endpoint) {
            const res = await syncApi().probeNode();
            const msg = `连接正常 · 云端记录 ${res.totalRecords ?? res.recordCount ?? 0} 条 · 游标 #${res.cursor ?? 0}`;
            setStatusMessage(msg, 'ok');
            if (!syncApi().isSyncing?.()) updateVisualState('synced', msg);
            if (typeof toast === 'function') toast('私有云节点连接正常');
          } else {
            setStatusMessage('服务器连通正常且已开启零知识账号登录，点击「登录并保存」即可连接。', 'ok');
            if (typeof toast === 'function') toast('服务器支持账号密码登录');
          }
          return;
        }
        const res = fromForm
          ? await syncApi().probeNode(formEndpoint || undefined, formToken || undefined)
          : await syncApi().probeNode();
        if (fromForm && formEndpoint && formToken) persistFormConfig();
        const msg = `连接正常 · 云端记录 ${res.totalRecords ?? res.recordCount ?? 0} 条 · 游标 #${res.cursor ?? 0}`;
        setStatusMessage(msg, 'ok');
        if (!syncApi().isSyncing?.()) updateVisualState('synced', msg);
        if (typeof toast === 'function') toast('私有云节点连接正常');
      } catch (err) {
        const msg = err?.message || '连接失败，请检查服务器地址、端口与凭据。';
        setStatusMessage(msg, 'error');
        updateVisualState('error', msg);
      } finally {
        if (triggerBtn) triggerBtn.disabled = false;
      }
    };

    document.getElementById('privateSyncTestConnBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      void runProbe(event.currentTarget, true);
    });
    document.getElementById('privateSyncProbeBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      void runProbe(event.currentTarget, false);
    });

    document.getElementById('privateSyncCancelBtn')?.addEventListener('click', event => {
      event.stopPropagation();
      const btn = event.currentTarget;
      btn.disabled = true;
      if (syncApi()?.cancelSync?.()) {
        if (typeof toast === 'function') toast('正在暂停同步，已传分片将自动保留…');
      }
    });

    const gcBar = document.getElementById('privateSyncGcBar');
    const gcMsg = document.getElementById('privateSyncGcMsg');
    const gcConfirm = document.getElementById('privateSyncGcConfirmBtn');
    const gcDismiss = document.getElementById('privateSyncGcDismissBtn');
    gcDismiss?.addEventListener('click', event => {
      event.stopPropagation();
      if (gcBar) gcBar.hidden = true;
    });
    document.getElementById('privateSyncGcBtn')?.addEventListener('click', async event => {
      event.stopPropagation();
      if (!syncApi()?.isConfigured?.()) {
        if (typeof toast === 'function') toast('请先配置私有云服务器。');
        return;
      }
      if (gcBar) gcBar.hidden = false;
      if (gcConfirm) gcConfirm.hidden = true;
      if (gcDismiss) gcDismiss.textContent = '关闭';
      if (gcMsg) gcMsg.textContent = '正在扫描云端未引用的孤儿附件…';
      try {
        const res = await syncApi().runOrphanGc({ dryRun: true, graceHours: 24 });
        if (res.blocked) {
          if (gcMsg) gcMsg.textContent = res.message || '尚有附件未完成云端密文指纹校验，已暂停扫描以防误删。';
        } else if (!res.reclaimableCount) {
          if (gcMsg) gcMsg.textContent = `云端非常干净，无孤儿文件（当前共 ${res.totalBlobCount || 0} 个有效附件；保留 24 小时内新上传文件）。`;
        } else {
          if (gcMsg) gcMsg.textContent = `发现 ${res.reclaimableCount} 个超过 24 小时的云端孤儿附件（共 ${formatBytes(res.reclaimableBytes)}），确认释放空间？`;
          if (gcConfirm) gcConfirm.hidden = false;
          if (gcDismiss) gcDismiss.textContent = '取消';
        }
      } catch (err) {
        if (gcMsg) gcMsg.textContent = err?.status === 404
          ? '请先更新阿里云同步容器后再使用孤儿清理功能。'
          : (err?.message || '扫描云端孤儿文件失败。');
      }
    });
    gcConfirm?.addEventListener('click', async event => {
      event.stopPropagation();
      gcConfirm.disabled = true;
      if (gcMsg) gcMsg.textContent = '正在清理云端孤儿附件…';
      try {
        const res = await syncApi().runOrphanGc({ dryRun: false, graceHours: 24 });
        if (gcMsg) gcMsg.textContent = `已释放 ${res.deletedCount || 0} 个孤儿附件（共 ${formatBytes(res.freedBytes)}）。`;
        gcConfirm.hidden = true;
        if (gcDismiss) gcDismiss.textContent = '关闭';
        refreshCard(false);
        if (typeof toast === 'function') toast(`已释放云端空间 ${formatBytes(res.freedBytes)}`);
      } catch (err) {
        if (gcMsg) gcMsg.textContent = err?.message || '清理失败。';
      } finally {
        gcConfirm.disabled = false;
      }
    });

    document.getElementById('privateSyncNowBtn')?.addEventListener('click', async event => {
      event.stopPropagation();
      const btn = event.currentTarget;
      try {
        if (!syncApi()?.isConfigured?.()) {
          connExpanded = true;
          applyConnFold(false);
          setStatusMessage('请先登录私有云账号或填写访问令牌。', 'error');
          return;
        }
        if (!document.getElementById('privateSyncConnForm')?.hidden && activeAuthMode === 'token') persistFormConfig();
        btn.disabled = true;
        updateVisualState('syncing', '正在准备同步…', 2);
        setStatusMessage('正在执行增量双向同步…', 'busy');
        const res = await syncApi().syncNow();
        if (res?.paused) {
          setStatusMessage('同步已暂停，下次点击将继续断点续传。', '');
          if (typeof toast === 'function') toast('同步已暂停，进度已保存');
          return;
        }
        const msg = `同步完成 · 游标 #${res.cursor}`
          + (res.uploadedCount ? ` · 新传 ${res.uploadedCount} 个` : '')
          + (res.skippedCount ? ` · 秒过 ${res.skippedCount} 个` : '')
          + ` · 拉取 ${res.pulledCount} 条`
          + (res.failedCount ? ` · ${res.failedCount} 个跳过` : '')
          + (res.e2ee ? '（E2EE）' : '');
        setStatusMessage(msg, res.failedCount ? '' : 'ok');
        if (typeof toast === 'function') toast(res.failedCount ? `同步完成（${res.failedCount} 个附件跳过）` : '私有云同步完成');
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
      window.DoNoteSync.refreshSettingsCard = force => refreshCard(Boolean(force));
    }

    window.addEventListener('donote:sync-status', e => {
      const detail = e?.detail || {};
      updateVisualState(detail.state, detail.message, detail.percent);
      if (detail.message) {
        setStatusMessage(detail.message, detail.state === 'error' ? 'error' : detail.state === 'synced' ? 'ok' : '');
      }
    });

    document.querySelector('[data-settings-group="sync"]')?.addEventListener('click', async () => {
      if (!syncApi()?.getConfig?.()?.token) await syncApi()?.hydrateHostConfig?.();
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
