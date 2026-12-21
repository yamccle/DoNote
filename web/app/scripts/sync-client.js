/**
 * [INPUT]: 接收同步节点 URL、账号密码或令牌、E2EE 口令，依赖 scripts/crypto.js。
 * [OUTPUT]: 提供 SyncClient（零知识登录、增量游标同步、SSE 实时事件流、墓碑删除、批注解密与按需附件解密）及 ?demo=1 调试沙盒。
 * [POS]: app.donote.top 私有云协议核心层，与 /api/sync/v1/* 及 /api/auth/* 严格对齐。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { decryptBlob, deriveWebAuthHash, openJson, openRecord, sealJson, sealRecord, sha256Hex } from './crypto.js';

export function normalizeBaseUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export function getWebDeviceId() {
  const key = 'donote-web-device-id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = 'web-' + crypto.randomUUID().slice(0, 12);
    localStorage.setItem(key, id);
  }
  return id;
}

export class SyncClient {
  constructor({ baseUrl, token, passphrase, profileId = '', isWebSession = false, sessionExpiresAt = 0 }) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = String(token || '').trim();
    this.passphrase = String(passphrase || '').trim();
    this.profileId = String(profileId || '').trim();
    this.isWebSession = !!isWebSession;
    this.sessionExpiresAt = Number(sessionExpiresAt || 0);
    this.deviceId = getWebDeviceId();
    this.deviceName = 'DoNote Private Web (' + (navigator.platform || 'Browser') + ')';
    this.cursor = 0;
    this.e2eeActive = false;
    this.isDemo = false;
    this.capabilities = new Set();
    this.annotationSeqs = new Map();
    this._sseAbort = null;
  }

  static async loginWithPassword({ baseUrl, username, passphrase, profileId = '' }) {
    const cleanBase = normalizeBaseUrl(baseUrl);
    const cleanUser = String(username || '').trim();
    const cleanPass = String(passphrase || '').trim();
    if (!cleanBase) throw new Error('请在「高级选项」中填写有效的私有云同步地址。');
    if (!cleanUser || !cleanPass) throw new Error('请输入账号和密码。');

    const authHash = await deriveWebAuthHash(cleanUser, cleanPass);
    const deviceId = getWebDeviceId();
    const deviceName = 'DoNote Private Web (' + (navigator.platform || 'Browser') + ')';
    const res = await fetch(cleanBase + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cleanUser, authHash, clientType: 'web', deviceId, deviceName })
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!res.ok || !data?.token) {
      throw new Error(data?.error || `登录失败（HTTP ${res.status}）`);
    }
    const parsedExp = data.expiresAt ? Date.parse(data.expiresAt) : 0;
    return new SyncClient({
      baseUrl: cleanBase,
      token: data.token,
      passphrase: cleanPass,
      profileId,
      isWebSession: true,
      sessionExpiresAt: Number.isFinite(parsedExp) ? parsedExp : 0
    });
  }

  async logout() {
    this.disconnectEvents();
    if (!this.isWebSession || !this.token) return;
    try {
      await fetch(this.baseUrl + '/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + this.token }
      });
    } catch {}
  }

  async _fetchJson(path, options = {}) {
    const res = await fetch(this.baseUrl + path, {
      ...options,
      headers: {
        Authorization: 'Bearer ' + this.token,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!res.ok) {
      let msg = data?.error || `同步请求失败（HTTP ${res.status}）`;
      if (res.status === 413 && !data?.error) msg = '当前账号同步附件存储配额不足（25 GiB 上限），已暂停重试。';
      else if (res.status === 507 && !data?.error) msg = '服务器剩余空间不足（< 5 GiB 写入保护），已保留本地原件，请稍后重试。';
      else if (res.status === 409 && !data?.error) msg = '批注或记录版本已更新，请先拉取并合并后重试。';
      const err = new Error(msg);
      err.status = res.status;
      if (data?.code) err.code = data.code;
      if (res.status === 413 || res.status === 507) err.noRetry = true;
      throw err;
    }
    return data;
  }

  async _openDeltaPayload(delta) {
    this.cursor = Number(delta.cursor || this.cursor);
    if (delta.e2eeActive) this.e2eeActive = true;

    let topics = Array.isArray(delta.topics) ? delta.topics : null;
    let folders = Array.isArray(delta.folders) ? delta.folders : null;
    let reading = delta.reading && typeof delta.reading === 'object' ? delta.reading : null;
    let profile = delta.profile && typeof delta.profile === 'object' ? delta.profile : null;
    let usage = delta.usage && typeof delta.usage === 'object' ? delta.usage : null;
    let achievements = delta.achievements && typeof delta.achievements === 'object' ? delta.achievements : null;

    if (delta.metaEnvelope?.e2ee) {
      const opened = await openJson(delta.metaEnvelope.e2ee, this.passphrase, 'meta:' + this.profileId);
      if (Array.isArray(opened?.topics)) topics = opened.topics;
      if (Array.isArray(opened?.folders)) folders = opened.folders;
      if (opened?.reading && typeof opened.reading === 'object') reading = opened.reading;
      if (opened?.profile && typeof opened.profile === 'object') profile = opened.profile;
      if (opened?.usage && typeof opened.usage === 'object') usage = opened.usage;
      if (opened?.achievements && typeof opened.achievements === 'object') achievements = opened.achievements;
    }

    const records = [];
    for (const raw of delta.records || []) {
      const opened = raw.e2ee ? await openRecord(raw, this.passphrase) : raw;
      if (opened?.id) records.push(opened);
    }

    const annotations = new Map();
    for (const rawAnn of delta.annotations || []) {
      if (!rawAnn?.fileId) continue;
      const opened = rawAnn.e2ee
        ? await openJson(rawAnn.e2ee, this.passphrase, 'ann:' + rawAnn.fileId)
        : rawAnn;
      const seq = Number(rawAnn.serverSeq ?? rawAnn.seq);
      if (Number.isFinite(seq) && seq >= 0) this.annotationSeqs.set('ann:' + rawAnn.fileId, seq);
      annotations.set(rawAnn.fileId, opened);
    }

    const mdAnnotations = new Map();
    for (const rawMd of delta.mdAnnotations || []) {
      if (!rawMd?.fileId) continue;
      const opened = rawMd.e2ee
        ? await openJson(rawMd.e2ee, this.passphrase, 'mdann:' + rawMd.fileId)
        : rawMd;
      const seq = Number(rawMd.serverSeq ?? rawMd.seq);
      if (Number.isFinite(seq) && seq >= 0) this.annotationSeqs.set('mdann:' + rawMd.fileId, seq);
      mdAnnotations.set(rawMd.fileId, opened);
    }

    return {
      topics,
      folders,
      reading,
      profile,
      usage,
      achievements,
      records,
      annotations,
      mdAnnotations,
      tombstones: Array.isArray(delta.tombstones) ? delta.tombstones : []
    };
  }

  async connectAndPull() {
    const probeQuery = this.profileId ? `?profileId=${encodeURIComponent(this.profileId)}` : '';
    let status = await this._fetchJson('/api/sync/v1/status' + probeQuery);

    if (!this.profileId && Array.isArray(status.availableProfiles) && status.availableProfiles.length) {
      const sorted = [...status.availableProfiles].sort((a, b) => (b.recordCount || 0) - (a.recordCount || 0));
      this.profileId = sorted[0].profileId;
      if (this.profileId !== status.profileId) {
        status = await this._fetchJson('/api/sync/v1/status?profileId=' + encodeURIComponent(this.profileId));
      }
    }
    if (!this.profileId) this.profileId = status.profileId || 'default';
    this.e2eeActive = !!status.e2eeActive;
    this.capabilities = new Set(Array.isArray(status.capabilities) ? status.capabilities : []);

    const delta = await this._fetchJson('/api/sync/v1/delta', {
      method: 'POST',
      body: JSON.stringify({
        profileId: this.profileId,
        sinceSeq: 0,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        records: [],
        tombstones: [],
        annotations: [],
        mdAnnotations: []
      })
    });
    const opened = await this._openDeltaPayload(delta);
    return {
      status,
      profileId: this.profileId,
      topics: opened.topics || [],
      folders: opened.folders || [],
      reading: opened.reading || {},
      profile: opened.profile || null,
      usage: opened.usage || null,
      achievements: opened.achievements || null,
      records: opened.records,
      annotations: opened.annotations,
      mdAnnotations: opened.mdAnnotations
    };
  }

  async pullIncremental(sinceSeqOverride = null) {
    const reqSince = (sinceSeqOverride !== null && Number.isFinite(Number(sinceSeqOverride)))
      ? Math.max(0, Number(sinceSeqOverride))
      : this.cursor;
    const delta = await this._fetchJson('/api/sync/v1/delta', {
      method: 'POST',
      body: JSON.stringify({
        profileId: this.profileId,
        sinceSeq: reqSince,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        records: [],
        tombstones: [],
        annotations: [],
        mdAnnotations: []
      })
    });
    return this._openDeltaPayload(delta);
  }

  async pushRecord(record) {
    const nextRec = structuredClone(record);
    const nowIso = new Date().toISOString();
    const prevIso = String(record.updatedAt || '');
    const prevMs = Date.parse(prevIso);
    nextRec.updatedAt = (!prevIso || nowIso > prevIso)
      ? nowIso
      : new Date((Number.isFinite(prevMs) ? prevMs : Date.now()) + 1000).toISOString();
    nextRec.syncMeta = {
      rev: Number(nextRec.syncMeta?.rev || 0) + 1,
      deviceId: this.deviceId
    };
    const useE2ee = this.e2eeActive || !!this.passphrase;
    const outbound = useE2ee ? await sealRecord(nextRec, this.passphrase) : nextRec;

    const delta = await this._fetchJson('/api/sync/v1/delta', {
      method: 'POST',
      body: JSON.stringify({
        profileId: this.profileId,
        sinceSeq: this.cursor,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        records: [outbound],
        tombstones: [],
        annotations: [],
        mdAnnotations: []
      })
    });
    const opened = await this._openDeltaPayload(delta);
    return { record: nextRec, accepted: delta.accepted || 0, cursor: this.cursor, delta: opened };
  }

  async pushAnnotationBundle(kind, fileId, bundle, mergeFn = null, maxRetries = 2) {
    const isMd = kind === 'md';
    const seqKey = (isMd ? 'mdann:' : 'ann:') + fileId;
    const useBaseSeq = this.capabilities.has('annotation-base-seq-v1');
    const useE2ee = this.e2eeActive || !!this.passphrase;
    let current = structuredClone(bundle || { marks: [], tombstones: [] });

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const updatedAt = new Date().toISOString();
      const entry = {
        fileId,
        updatedAt,
        syncMeta: { rev: 1, deviceId: this.deviceId, updatedAt },
        ...(useBaseSeq && this.annotationSeqs.has(seqKey) ? { baseSeq: this.annotationSeqs.get(seqKey) } : {}),
        ...(useE2ee
          ? { e2ee: await sealJson({ marks: current.marks || [], tombstones: current.tombstones || [] }, this.passphrase, seqKey) }
          : { marks: current.marks || [], tombstones: current.tombstones || [] })
      };
      try {
        const delta = await this._fetchJson('/api/sync/v1/delta', {
          method: 'POST',
          body: JSON.stringify({
            profileId: this.profileId,
            sinceSeq: this.cursor,
            deviceId: this.deviceId,
            deviceName: this.deviceName,
            records: [],
            tombstones: [],
            annotations: isMd ? [] : [entry],
            mdAnnotations: isMd ? [entry] : []
          })
        });
        const opened = await this._openDeltaPayload(delta);
        return { bundle: current, cursor: this.cursor, delta: opened };
      } catch (err) {
        if (err?.status === 409 && attempt < maxRetries) {
          const pullSince = entry.baseSeq !== undefined ? Math.min(this.cursor, Number(entry.baseSeq)) : this.cursor;
          const latest = await this.pullIncremental(pullSince);
          const remote = (isMd ? latest.mdAnnotations : latest.annotations).get(fileId);
          if (remote && typeof mergeFn === 'function') {
            current = mergeFn(current, remote);
          } else if (remote) {
            const byId = new Map();
            for (const m of [...(remote.marks || []), ...(current.marks || [])]) {
              if (m?.id) byId.set(m.id, m);
            }
            current = { marks: [...byId.values()], tombstones: current.tombstones || remote.tombstones || [] };
          }
          continue;
        }
        throw err;
      }
    }
    throw new Error('批注并发冲突重试次数已达上限，请刷新后重试。');
  }

  async deleteRecord(recordId) {
    const deletedAt = new Date().toISOString();
    const delta = await this._fetchJson('/api/sync/v1/delta', {
      method: 'POST',
      body: JSON.stringify({
        profileId: this.profileId,
        sinceSeq: this.cursor,
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        records: [],
        tombstones: [{ id: recordId, deletedAt }],
        annotations: [],
        mdAnnotations: []
      })
    });
    const opened = await this._openDeltaPayload(delta);
    return { ok: true, deletedAt, cursor: this.cursor, delta: opened };
  }

  connectEvents(onSyncChange, onStateChange) {
    this.disconnectEvents();
    const ctrl = new AbortController();
    this._sseAbort = ctrl;
    const delays = [2000, 5000, 15000, 30000];
    let attempt = 0;
    let hadConnectedOnce = false;

    const sleep = (ms) => new Promise((resolve) => {
      if (ctrl.signal.aborted) return resolve();
      const t = setTimeout(resolve, ms);
      ctrl.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });

    const run = async () => {
      while (!ctrl.signal.aborted) {
        try {
          onStateChange?.('connecting');
          const res = await fetch(`${this.baseUrl}/api/sync/v1/events?profileId=${encodeURIComponent(this.profileId)}`, {
            headers: { Authorization: 'Bearer ' + this.token, Accept: 'text/event-stream' },
            signal: ctrl.signal
          });
          if (res.status === 401 || res.status === 403) {
            onStateChange?.('auth_expired');
            return;
          }
          if (!res.ok || !res.body) {
            throw new Error(`SSE HTTP ${res.status}`);
          }
          const wasReconnect = hadConnectedOnce;
          hadConnectedOnce = true;
          attempt = 0;
          onStateChange?.('live');
          if (wasReconnect) onSyncChange?.({ reconnected: true });

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let currentEvent = '';
          while (!ctrl.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const line of lines) {
              if (line.startsWith('event:')) currentEvent = line.slice(6).trim();
              else if (line.startsWith('data:')) {
                const raw = line.slice(5).trim();
                if (currentEvent === 'sync-change' && raw) {
                  try {
                    const payload = JSON.parse(raw);
                    if (payload.sourceDeviceId !== this.deviceId) onSyncChange?.(payload);
                  } catch {}
                }
                currentEvent = '';
              }
            }
          }
        } catch (err) {
          if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        }
        onStateChange?.('idle');
        const waitMs = delays[Math.min(attempt++, delays.length - 1)];
        await sleep(waitMs);
      }
    };
    run();
  }

  disconnectEvents() {
    if (this._sseAbort) {
      try { this._sseAbort.abort(); } catch {}
      this._sseAbort = null;
    }
  }

  async fetchBlobRange(sha256, start, end, opts = {}) {
    const clean = String(sha256 || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(clean)) throw new Error('无效的附件 SHA-256。');
    const res = await fetch(`${this.baseUrl}/api/sync/v1/blobs/${clean}`, {
      headers: {
        Authorization: 'Bearer ' + this.token,
        Range: `bytes=${start}-${end}`
      },
      signal: opts.signal
    });
    if (res.status !== 206 && res.status !== 200) {
      throw new Error(`分块拉取失败（HTTP ${res.status}）`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async fetchAttachmentBlob(att, onProgress, opts = {}) {
    const plainSha = String(att.sha256 || '').toLowerCase();
    const cipherSha = String(att.e2eeBlob?.cipherSha256 || '').toLowerCase();
    const targetSha = cipherSha || plainSha;
    if (!/^[a-f0-9]{64}$/.test(targetSha)) {
      throw new Error('该附件缺少有效的云端 SHA-256 索引，可能尚未同步至服务器。');
    }

    const res = await fetch(`${this.baseUrl}/api/sync/v1/blobs/${targetSha}`, {
      headers: { Authorization: 'Bearer ' + this.token },
      signal: opts.signal
    });
    if (!res.ok) throw new Error(`云端附件拉取失败（HTTP ${res.status}）`);

    const total = Number(res.headers.get('content-length') || att.size || 0);
    let rawBlob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        if (opts.signal?.aborted) {
          try { await reader.cancel(); } catch {}
          throw new DOMException('已取消下载', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        onProgress?.(received, total, 'download');
      }
      rawBlob = new Blob(chunks, { type: 'application/octet-stream' });
    } else {
      rawBlob = await res.blob();
      onProgress?.(rawBlob.size, total || rawBlob.size, 'download');
    }

    const mime = att.mime || 'application/octet-stream';
    onProgress?.(total || rawBlob.size, total || rawBlob.size, 'decrypt');
    const plainBlob = cipherSha
      ? await decryptBlob(rawBlob, this.passphrase, mime)
      : new Blob([rawBlob], { type: mime });

    if (/^[a-f0-9]{64}$/.test(plainSha)) {
      onProgress?.(total || plainBlob.size, total || plainBlob.size, 'verify');
      const actual = await sha256Hex(plainBlob);
      if (actual !== plainSha) throw new Error('解密后附件 SHA-256 完整性校验不一致，已拦截渲染。');
    }
    return plainBlob;
  }
}

export function createDemoClient() {
  const today = new Date().toISOString().slice(0, 10);
  const demoRecords = [
    {
      id: 'demo-ic-noise',
      type: 'paper',
      title: 'CAS2020: Break the kT/C Noise Limit in Switched-Capacitor Amplifiers',
      status: '精读中',
      date: today,
      updatedAt: new Date().toISOString(),
      tags: ['模拟IC', '噪声分析', 'JSSC'],
      folderId: 'f-ic',
      author: 'Y. Shen et al. · IEEE JSSC',
      body: `## 核心推导摘要\n\n在传统开关电容（SC）采样网络中，单次采样的积分热噪声方差受限于经典关系：\n\n$$\\overline{v_n^2} = \\frac{k_B T}{C_S}$$\n\n### 关键观察\n1. 通过 **噪声消除（Noise Cancellation）** 辅助支路，可在不线性增大采样电容 $C_S$ 的前提下有效压低等效输入噪声。\n2. 需在 PVT 工艺角下复核环路相位裕度（$PM > 60^\\circ$）与建立时间约束。`,
      attachments: [
        { id: 'demo-att-md', name: 'kTC-noise-derivation.md', mime: 'text/markdown', size: 1280, sha256: 'demo-md-1' }
      ],
      syncMeta: { rev: 3, deviceId: 'demo-desktop' }
    },
    {
      id: 'demo-plan-pll',
      type: 'plan',
      title: 'W2 · Loop Filter 设计与相位裕度稳定性仿真',
      status: '进行中',
      date: today,
      updatedAt: new Date(Date.now() - 3600_000).toISOString(),
      tags: ['PLL', '阶段计划'],
      folderId: 'f-ic',
      body: `完成三阶无源环路滤波器参数推导，并在 Spectre 中验证全工艺角 $PM > 62^\\circ$。`,
      attachments: [],
      syncMeta: { rev: 2, deviceId: 'demo-desktop' }
    },
    {
      id: 'demo-issue-pm',
      type: 'issue',
      title: 'SS / -40°C 工艺角下环路滤波器相位裕度偏低排查',
      status: '待解决',
      date: '2026-12-10',
      updatedAt: '2026-12-11T09:10:00.000Z',
      tags: ['PLL', '课题排查'],
      folderId: 'f-ic',
      body: `### 现象记录\n在 \`SS / -40°C / 0.9V\` 条件下，相位裕度由标称 $63^\\circ$ 下降至 $47.5^\\circ$。\n\n### 待验证动作\n- [ ] 调整零点电阻 $R_z$ 并复测 AC 环路增益\n- [ ] 核对电荷泵失配电流变化`,
      attachments: [],
      syncMeta: { rev: 1, deviceId: 'demo-desktop' }
    },
    {
      id: 'demo-sync-v2',
      type: 'journal',
      title: '私有云同步 v2 零知识架构验收记录',
      status: '已完成',
      date: '2026-12-11',
      updatedAt: '2026-12-11T15:30:00.000Z',
      tags: ['私有云', 'E2EE'],
      folderId: 'f-sys',
      body: `769 个加密附件（20 GB，含 \`1.20 GiB\` 超大 PDF）已全部完成 4 MB 分片合并与 SHA-256 校验入库。`,
      attachments: [],
      syncMeta: { rev: 2, deviceId: 'demo-desktop' }
    }
  ];

  const demoAnnotations = new Map([
    ['demo-att-md', {
      marks: [
        { id: 'm1', page: 1, color: 'yellow', text: 'kT/C 噪声消除辅助支路', note: '关键：需要核对辅助支路自身的输入参考噪声贡献。', createdAt: '2026-12-11T10:00:00Z' },
        { id: 'm2', page: 2, color: 'blue', text: '相位裕度 PVT 退化边界', note: '对应 SS/-40C 仿真用例。', createdAt: '2026-12-11T11:20:00Z' }
      ]
    }]
  ]);

  return {
    isDemo: true,
    baseUrl: 'demo://private-sandbox',
    profileId: 'demo-sandbox',
    cursor: 1541,
    e2eeActive: true,
    async connectAndPull() {
      return {
        status: {
          ok: true,
          blobCount: 769,
          recordCount: demoRecords.length,
          e2eeActive: true,
          devices: [
            { deviceId: 'dev-home', deviceName: 'Demo Workstation (Windows Desktop)', lastSeenAt: new Date().toISOString() },
            { deviceId: 'web-private', deviceName: 'DoNote Private Web', lastSeenAt: new Date().toISOString() }
          ],
          storage: {
            totalBytes: 21474836480,
            quotaBytes: 26843545600,
            blobCount: 769,
            byCategory: {
              pdf: { bytes: 14500000000, count: 412 },
              media: { bytes: 6100000000, count: 84 },
              image: { bytes: 620000000, count: 196 },
              other: { bytes: 254836480, count: 77 }
            }
          }
        },
        profileId: 'demo-sandbox',
        topics: ['模拟IC', '噪声分析', 'PLL', '私有云'],
        folders: [
          { id: 'f-ic', name: '模拟 IC 课题组' },
          { id: 'f-sys', name: '工具与私有云运维' }
        ],
        reading: {
          'demo-ic-noise': { page: 4, totalPages: 12, progress: 0.34, lastOpened: new Date().toISOString() }
        },
        profile: { name: '洋 · 模拟IC学者', role: '模拟集成电路研究', updatedAt: new Date().toISOString() },
        usage: { days: { [today]: 1, '2026-12-17': 1, '2026-12-16': 1 }, focusMinutes: 425, byDevice: {} },
        achievements: { unlocked: { 'scholar-first-doc': today, 'scholar-annotator': today, 'scholar-questioner': today } },
        records: structuredClone(demoRecords),
        annotations: new Map(),
        mdAnnotations: demoAnnotations
      };
    },
    async pullIncremental() { return { records: [], tombstones: [], annotations: new Map(), mdAnnotations: new Map() }; },
    async pushRecord(record) {
      const next = structuredClone(record);
      next.updatedAt = new Date().toISOString();
      next.syncMeta = { rev: Number(next.syncMeta?.rev || 0) + 1, deviceId: 'web-private' };
      return { record: next, accepted: 1, cursor: 1542 };
    },
    async deleteRecord() { return { ok: true, deletedAt: new Date().toISOString(), cursor: 1543 }; },
    connectEvents(_cb, onState) { onState?.('live'); },
    disconnectEvents() {},
    async logout() {},
    async fetchAttachmentBlob(att) {
      if (att.id === 'demo-att-md') {
        return new Blob([
          '# kT/C 噪声推导补充附件\n\n$$\\text{SNR} = 10\\log_{10}\\left(\\frac{V_{sig,rms}^2}{k_B T / C_S}\\right)$$\n\n- 支持按需解密 PDF、Markdown、图片、音视频附件并实时校验 SHA-256。'
        ], { type: 'text/markdown; charset=utf-8' });
      }
      throw new Error('演示模式中无此真实二进制附件。');
    }
  };
}
