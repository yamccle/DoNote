/**
 * [INPUT]: 依赖 window.DoNoteEvidence、window.DoNoteStudio、requestAiChatStream、getAiModelConfig 与 openAiModelSettings。
 * [OUTPUT]: 挂载 window.DoNoteStudioTools，驱动研究工坊右栏「分析」（对比矩阵、张力图谱、证据审查官）与「产出」（简报/闪卡、AI 草稿箱）两组页签。
 * [POS]: 承接 NotebookLM Studio 理念的工科与学术产出层，所有生成物先经原文校验与草稿确认再落库，杜绝静默污染用户记录。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const TABLE_PRESETS = {
    general: '核心方法, 关键假设, 实验/测试条件, 核心定量指标, 主要局限',
    adc: '架构类型, 工艺节点, 采样率, SNDR / ENOB, 功耗, Walden FoM',
    pll: '架构类型, 工艺节点, 输出频率, 相位噪声, 积分抖动, 功耗',
    custom: ''
  };

  let hostEl = null;
  const TAB_GROUP = { table: 'analysis', map: 'analysis', audit: 'analysis', brief: 'output', drafts: 'output' }; const groupLastTab = { analysis: 'table', output: 'brief' };

  function stripJsonFence(raw) {
    const text = String(raw || '').trim();
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = m ? m[1].trim() : text;
    const firstBrace = body.search(/[\[{]/);
    if (firstBrace > 0) return body.slice(firstBrace);
    return body;
  }

  async function requireStudioAi(statusEl) {
    const profileId = appState?.activeId;
    let config;
    try { config = await getAiModelConfig(profileId, 'reader'); }
    catch (err) { statusEl.textContent = err.message; return null; }
    if (!config?.model) {
      statusEl.textContent = '请先在 AI 服务商中心配置研究模型。';
      openAiModelSettings('reader');
      return null;
    }
    return { config, profileId };
  }

  function runToolAi({ ai, workflow, retrieval, messages, tokenSource = '' }) {
    const sel = window.DoNoteStudioComposer?.getModelSelection?.('reader') || null;
    if (workflow && retrieval) {
      window.DoNoteEvidence.recordAudit({
        profileId: ai.profileId,
        workflow,
        model: sel?.modelId || ai.config.model,
        sourceCount: retrieval.sourceCount,
        chunkCount: retrieval.chunks.length,
        estimatedTokens: window.DoNoteEvidence.estimateTokens(tokenSource)
      });
    }
    return requestAiChatStream({
      config: ai.config,
      scene: 'reader',
      profileId: ai.profileId,
      modelId: sel?.modelId || '',
      providerId: sel?.providerId || '',
      tier: sel?.tier || '',
      messages
    });
  }

  async function gatherCheckedEvidence(query, limit = 14, statusEl = null) {
    const keys = window.DoNoteStudio?.getCheckedSourceKeys?.() || [];
    const askFirst = !keys.length;
    if (statusEl) statusEl.textContent = askFirst ? '未勾选来源，正在全库检索并自动推荐相关资料…' : '正在从勾选资料提取实证片段…';
    let res = await window.DoNoteEvidence.searchEvidence({
      query,
      sourceKeys: askFirst ? null : keys,
      limit,
      autoIndex: true,
      onProgress: msg => { if (statusEl) statusEl.textContent = msg; }
    });
    if (askFirst && !res.chunks.length && query) {
      res = await window.DoNoteEvidence.searchEvidence({ query: '', sourceKeys: null, limit, autoIndex: false });
    }
    if (askFirst && res.chunks.length) {
      const recommended = [...new Set(res.chunks.map(c => c.sourceKey))].slice(0, 4);
      for (const key of recommended) window.DoNoteStudio?.addCheckedSourceKey?.(key);
      if (statusEl) statusEl.textContent = `已自动推荐 ${recommended.length} 份相关资料，正在执行工坊分析…`;
    }
    if (!res.chunks.length && statusEl) {
      statusEl.textContent = '资料库暂无可检索文本（扫描版 PDF 可先框选识字）。';
    }
    return res;
  }

  function syncDraftBadge() {
    if (!hostEl) return;
    const pending = window.DoNoteEvidence.listDrafts(appState?.activeId).filter(d => d.state === 'pending').length;
    const tabBtn = hostEl.querySelector('[data-studio-tab="drafts"]');
    if (tabBtn) {
      const text = pending > 0 ? `草稿箱 (${pending})` : '草稿箱';
      const label = tabBtn.querySelector('.studio-tab-label');
      if (label) label.textContent = text;
      else tabBtn.textContent = text;
      tabBtn.dataset.draftCount = pending > 0 ? String(pending) : '';
      tabBtn.title = pending > 0 ? `草稿箱（${pending} 条待确认）` : '草稿箱';
    }
    const groupBtn = hostEl.querySelector('[data-studio-group-switch="output"]');
    if (groupBtn) { groupBtn.dataset.badge = pending > 0 ? String(pending) : ''; groupBtn.title = pending > 0 ? `产出（${pending} 条草稿待确认）` : '产出'; }
  }

  function setGroup(group) {
    hostEl.dataset.activeGroup = group; for (const b of hostEl.querySelectorAll('[data-studio-group-switch]')) b.setAttribute('aria-selected', String(b.dataset.studioGroupSwitch === group));
  }

  function activateTab(tabId, payload = '') {
    if (!hostEl) return;
    const group = TAB_GROUP[tabId] || 'analysis';
    groupLastTab[group] = tabId; setGroup(group);
    for (const b of hostEl.querySelectorAll('[data-studio-tab]')) {
      b.setAttribute('aria-selected', String(b.dataset.studioTab === tabId));
    }
    for (const p of hostEl.querySelectorAll('[data-studio-pane]')) {
      p.hidden = p.dataset.studioPane !== tabId;
    }
    if (tabId === 'audit') {
      refreshAuditRecordSelect(payload);
      if (payload) runDeterministicAudit();
    } else if (tabId === 'drafts') {
      renderDraftsInbox();
    } else if (tabId === 'map' && payload) {
      const inp = hostEl.querySelector('#studioMapTopic');
      if (inp) inp.value = payload;
    }
  }

  // ── 1. 实证对比矩阵 (Table Builder) ──
  function bindTableBuilder(pane) {
    pane.innerHTML = `
      <div class="studio-tool-box">
        <label for="studioTablePreset">对比模板</label>
        <select id="studioTablePreset">
          <option value="general">通用文献方法与结果对比</option>
          <option value="adc">模拟/混合信号：ADC 实证指标</option>
          <option value="pll">射频/时钟：PLL 相噪与功耗指标</option>
          <option value="custom">自定义对比维度</option>
        </select>
        <label for="studioTableCols">对比列名（逗号分隔，可自由增删）</label>
        <input id="studioTableCols" value="${TABLE_PRESETS.general}">
        <button type="button" class="primary" id="studioRunTableBtn">抽取带出处对比矩阵</button>
        <p class="studio-muted-note" id="studioTableStatus" role="status">将从左栏勾选资料抽取结构化表格，并逐格核验原文引文。</p>
      </div>
      <div id="studioTableResult"></div>`;

    const preset = pane.querySelector('#studioTablePreset');
    const colsInput = pane.querySelector('#studioTableCols');
    const statusEl = pane.querySelector('#studioTableStatus');
    const resultHost = pane.querySelector('#studioTableResult');
    preset.onchange = () => {
      if (TABLE_PRESETS[preset.value]) colsInput.value = TABLE_PRESETS[preset.value];
    };

    pane.querySelector('#studioRunTableBtn').onclick = async () => {
      const columns = colsInput.value.split(/[,，、]/).map(s => s.trim()).filter(Boolean).slice(0, 8);
      if (!columns.length) { statusEl.textContent = '请至少填写 1 个对比列名。'; return; }
      const ai = await requireStudioAi(statusEl);
      if (!ai) return;
      const retrieval = await gatherCheckedEvidence(columns.join(' '), 16, statusEl);
      if (!retrieval?.chunks.length) return;

      const btn = pane.querySelector('#studioRunTableBtn');
      btn.disabled = true;
      resultHost.replaceChildren();
      try {
        statusEl.textContent = `已召回 ${retrieval.chunks.length} 段切片，正在抽取并校验指标…`;
        const evidenceText = retrieval.chunks
          .map((c, i) => `[E${i + 1}] 《${c.title}》(${c.locLabel}):\n${c.text}`)
          .join('\n\n');
        const raw = await runToolAi({
          ai, workflow: 'studio-table', retrieval, tokenSource: evidenceText,
          messages: [
            {
              role: 'system',
              content: '仅依据给定证据抽取跨文献对比矩阵。只输出纯 JSON 数组，每项格式严格为 {"sourceTitle":"文献简称","evidenceIndex":1,"quote":"支持数据的原文短句","cells":{"列名":"提取值或未提及"}}。禁止编造原文未出现的数值。'
            },
            {
              role: 'user',
              content: `对比列名：${JSON.stringify(columns)}\n\n证据列表：\n${evidenceText}`
            }
          ]
        });
        const rows = JSON.parse(stripJsonFence(raw));
        if (!Array.isArray(rows) || !rows.length) throw new Error('未能提取出有效对比行。');

        const wrap = document.createElement('div');
        wrap.className = 'studio-matrix-wrap';
        const table = document.createElement('table');
        table.className = 'studio-matrix-table';
        const thead = document.createElement('thead');
        const trHead = document.createElement('tr');
        for (const h of ['采用', '资料', ...columns, '出处核验']) {
          const th = document.createElement('th');
          th.textContent = h;
          trHead.append(th);
        }
        thead.append(trHead);
        const tbody = document.createElement('tbody');
        const rowRefs = [];

        for (const r of rows.slice(0, 24)) {
          const evIdx = Math.max(0, (Number(r.evidenceIndex) || 1) - 1);
          const ev = retrieval.chunks[evIdx] || retrieval.chunks[0];
          const verify = window.DoNoteEvidence.verifyCitation(r.quote || '', ev);
          const tr = document.createElement('tr');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = true;
          const tdCheck = document.createElement('td');
          tdCheck.append(cb);
          const tdTitle = document.createElement('td');
          tdTitle.textContent = r.sourceTitle || ev?.title || '资料';
          tr.append(tdCheck, tdTitle);

          const cellInputs = columns.map(col => {
            const td = document.createElement('td');
            const inp = document.createElement('input');
            inp.value = String(r.cells?.[col] ?? '—');
            td.append(inp);
            tr.append(td);
            return { col, inp };
          });

          const tdCite = document.createElement('td');
          if (ev) {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'studio-cite-pill';
            pill.dataset.citeTrust = verify.status;
            pill.textContent = `${verify.status === 'verified' ? '✓' : verify.status === 'approx' ? '≈' : '?'} ${ev.locLabel}`;
            pill.title = `${verify.badge}\n“${(r.quote || ev.quote || '').slice(0, 140)}”`;
            pill.onclick = () => {
              if (window.DoNoteStudioInspector?.jumpToFullOrigin) void window.DoNoteStudioInspector.jumpToFullOrigin(ev);
              else void window.DoNoteEvidence.openOrigin(ev, () => $('researchStudioDialog')?.close());
            };
            tdCite.append(pill);
          }
          tr.append(tdCite);
          tbody.append(tr);
          rowRefs.push({ cb, sourceTitle: tdTitle.textContent, cellInputs, ev });
        }
        table.append(thead, tbody);
        wrap.append(table);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'primary';
        saveBtn.textContent = '将勾选行存入 AI 草稿箱（附带双向出处）';
        saveBtn.onclick = () => {
          const picked = rowRefs.filter(x => x.cb.checked);
          if (!picked.length) { toast('请至少勾选一行。'); return; }
          const headerMd = `| 资料 | ${columns.join(' | ')} | 出处 |\n| --- | ${columns.map(() => '---').join(' | ')} | --- |`;
          const bodyMd = picked.map(x => {
            const vals = x.cellInputs.map(c => c.inp.value.replace(/\|/g, '\\|').trim() || '—');
            return `| ${x.sourceTitle.replace(/\|/g, '\\|')} | ${vals.join(' | ')} | ${x.ev ? x.ev.locLabel : ''} |`;
          }).join('\n');
          const links = window.DoNoteEvidence.toRecordEvidenceLinks(picked.map(x => x.ev).filter(Boolean));
          window.DoNoteEvidence.saveDraft({
            kind: 'comparison-matrix',
            recordType: 'paper',
            title: `跨文献对比矩阵：${columns.slice(0, 3).join(' · ')}`,
            body: `### 跨文献实证对比矩阵\n\n${headerMd}\n${bodyMd}`,
            tags: ['实证对比矩阵', '研究工坊'],
            ...links
          });
          syncDraftBadge();
          activateTab('drafts');
          toast('对比矩阵已存入草稿箱，确认后即可写入记录库');
        };
        resultHost.append(wrap, saveBtn);
        statusEl.textContent = `已完成 ${rowRefs.length} 行对比抽取与原文核验。`;
      } catch (err) {
        statusEl.textContent = `对比抽取未完成：${err.message}`;
      } finally {
        btn.disabled = false;
      }
    };
  }

  // ── 2. 文献张力与证据图谱 (Tension & Evidence Map) ──
  function bindTensionMap(pane) {
    pane.innerHTML = `
      <div class="studio-tool-box">
        <label for="studioMapTopic">聚焦议题（可选，留空自动归纳核心矛盾）</label>
        <input id="studioMapTopic" placeholder="例如：高速比较器低功耗与失调抑制的折中路线">
        <button type="button" class="primary" id="studioRunMapBtn">生成张力与证据图谱</button>
        <p class="studio-muted-note" id="studioMapStatus" role="status">将勾选资料梳理为「共识基石 · 方法演进 · 观点分歧 · 研究空白」四维可下钻节点。</p>
      </div>
      <div id="studioMapResult"></div>`;

    const topicInput = pane.querySelector('#studioMapTopic');
    const statusEl = pane.querySelector('#studioMapStatus');
    const resultHost = pane.querySelector('#studioMapResult');

    pane.querySelector('#studioRunMapBtn').onclick = async () => {
      const ai = await requireStudioAi(statusEl);
      if (!ai) return;
      const focus = topicInput.value.trim();
      const retrieval = await gatherCheckedEvidence(focus || 'method architecture tradeoff limitation result', 14, statusEl);
      if (!retrieval?.chunks.length) return;

      const btn = pane.querySelector('#studioRunMapBtn');
      btn.disabled = true;
      resultHost.replaceChildren();
      try {
        statusEl.textContent = '正在分析跨资料逻辑关系与证据张力…';
        const evDump = retrieval.chunks.map((c, i) => `[E${i + 1}] 《${c.title}》(${c.locLabel}):\n${c.text}`).join('\n\n');
        const raw = await runToolAi({
          ai, workflow: 'studio-tension-map', retrieval, tokenSource: evDump,
          messages: [
            {
              role: 'system',
              content: '请将给定资料证据归纳为四类图谱节点，只输出纯 JSON 对象：{"consensus":[{"claim":"...","refs":[1,2]}],"evolution":[{"claim":"...","refs":[2]}],"tensions":[{"claim":"...","refs":[1,3]}],"gaps":[{"claim":"...","refs":[3]}]}。每类 1–3 条精炼中文洞察，refs 填证据数字编号。'
            },
            {
              role: 'user',
              content: `聚焦主题：${focus || '自动提炼核心研究脉络'}\n\n证据：\n${evDump}`
            }
          ]
        });
        const mapData = JSON.parse(stripJsonFence(raw));
        const lanes = [
          ['consensus', '共识与理论基石'],
          ['evolution', '方法演进与改进'],
          ['tensions', '跨文献分歧与折中张力'],
          ['gaps', '待验证空白与边界']
        ];
        const citedSet = new Set();
        const mdLines = [`### 文献张力与证据图谱${focus ? '：' + focus : ''}`];

        for (const [key, label] of lanes) {
          const items = Array.isArray(mapData?.[key]) ? mapData[key] : [];
          if (!items.length) continue;
          mdLines.push(`\n#### ${label}`);
          const laneEl = document.createElement('section');
          laneEl.className = 'studio-map-lane';
          const h4 = document.createElement('h4');
          h4.textContent = label;
          laneEl.append(h4);

          for (const node of items) {
            const card = document.createElement('div');
            card.className = 'studio-map-node';
            const p = document.createElement('div');
            p.textContent = node.claim || '';
            const foot = document.createElement('div');
            foot.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;align-items:center';
            const refs = Array.isArray(node.refs) ? node.refs : [];
            for (const rNum of refs) {
              const ev = retrieval.chunks[Number(rNum) - 1];
              if (!ev) continue;
              citedSet.add(ev);
              const pill = document.createElement('button');
              pill.type = 'button';
              pill.className = 'studio-cite-pill';
              pill.dataset.citeTrust = 'verified';
              pill.textContent = `E${rNum}·${ev.locLabel}`;
              pill.onclick = () => {
                if (window.DoNoteStudioInspector?.jumpToFullOrigin) void window.DoNoteStudioInspector.jumpToFullOrigin(ev);
                else void window.DoNoteEvidence.openOrigin(ev, () => $('researchStudioDialog')?.close());
              };
              foot.append(pill);
            }
            const drill = document.createElement('button');
            drill.type = 'button';
            drill.className = 'secondary';
            drill.style.cssText = 'padding:2px 8px;min-height:24px;font-size:12px;margin-left:auto';
            drill.textContent = '下钻追问';
            drill.onclick = () => {
              void window.DoNoteStudio.ask(`请针对这一张力节点深入剖析原文依据与实验细节：「${node.claim}」`);
            };
            foot.append(drill);
            card.append(p, foot);
            laneEl.append(card);
            mdLines.push(`- ${node.claim}`);
          }
          resultHost.append(laneEl);
        }

        const saveMapBtn = document.createElement('button');
        saveMapBtn.type = 'button';
        saveMapBtn.className = 'secondary';
        saveMapBtn.textContent = '将张力图谱存入草稿箱';
        saveMapBtn.onclick = () => {
          const links = window.DoNoteEvidence.toRecordEvidenceLinks([...citedSet]);
          window.DoNoteEvidence.saveDraft({
            kind: 'tension-map',
            recordType: 'paper',
            title: `文献张力图谱：${focus || '跨文献脉络梳理'}`,
            body: mdLines.join('\n'),
            tags: ['张力图谱', '研究工坊'],
            ...links
          });
          syncDraftBadge();
          activateTab('drafts');
        };
        resultHost.append(saveMapBtn);
        statusEl.textContent = '图谱已生成 · 点击任意节点可回跳原文或在中栏继续下钻追问。';
      } catch (err) {
        statusEl.textContent = `图谱生成失败：${err.message}`;
      } finally {
        btn.disabled = false;
      }
    };
  }

  // ── 3. 课题证据审查官 (Research Auditor) ──
  function refreshAuditRecordSelect(preferredId = '') {
    if (!hostEl) return;
    const sel = hostEl.querySelector('#studioAuditRecord');
    if (!sel) return;
    const candidates = (records || []).filter(r => !r.flashcardKind && r.type !== 'resource');
    const prev = preferredId || sel.value;
    sel.replaceChildren();
    if (!candidates.length) {
      sel.add(new Option('暂无课题或研究笔记可审查', ''));
      return;
    }
    for (const r of candidates) {
      sel.add(new Option(`[${names?.[r.type] || r.type}] ${r.title}`, r.id));
    }
    if (prev && candidates.some(r => r.id === prev)) sel.value = prev;
  }

  function runDeterministicAudit() {
    if (!hostEl) return;
    const sel = hostEl.querySelector('#studioAuditRecord');
    const resultHost = hostEl.querySelector('#studioAuditResult');
    const statusEl = hostEl.querySelector('#studioAuditStatus');
    const rec = (records || []).find(r => r.id === sel?.value);
    resultHost.replaceChildren();
    if (!rec) {
      statusEl.textContent = '请先创建或选择一条设计问题 / 研究笔记。';
      return;
    }
    const plain = rec.body || (rec.bodyHtml && typeof richPlainText === 'function' ? richPlainText(safeRichHtml(rec.bodyHtml)) : '') || '';
    const evidences = [rec.pdfSource, ...(rec.pdfEvidence || [])].filter(Boolean);
    const sentences = plain
      .split(/\n+|(?<=[。！？.!?])\s+/)
      .map(s => s.trim())
      .filter(s => s.length >= 10)
      .slice(0, 24);

    if (!sentences.length) {
      statusEl.textContent = `「${rec.title}」正文较短，当前挂接了 ${evidences.length} 处原文引用。`;
      return;
    }

    let missingCount = 0;
    for (const line of sentences) {
      const matchedEv = evidences.find(ev => {
        const res = window.DoNoteEvidence.verifyCitation(line.slice(0, 48), { text: ev.quote || '' });
        return res.status !== 'inferred';
      });
      const isFactual = /\d|表明|证明|说明|优于|降低|提高|失调|噪声|带宽|功耗|假设|因此|结论/i.test(line);
      const state = matchedEv ? 'grounded' : (evidences.length === 0 || isFactual) ? 'missing' : 'note';
      if (state === 'missing') missingCount++;

      const box = document.createElement('div');
      box.className = 'studio-audit-claim';
      box.dataset.auditState = state;
      const badge = document.createElement('strong');
      badge.textContent = matchedEv
        ? `✓ 已挂接出处（${matchedEv.fileName || 'PDF'} · 第 ${matchedEv.page} 页）`
        : state === 'missing' ? '⚠ 断言缺少直接出处锚定' : '记录陈述';
      const textEl = document.createElement('div');
      textEl.textContent = line;
      box.append(badge, textEl);

      if (state === 'missing') {
        const findBtn = document.createElement('button');
        findBtn.type = 'button';
        findBtn.className = 'secondary';
        findBtn.style.cssText = 'justify-self:start;min-height:26px;padding:2px 9px;font-size:12px';
        findBtn.textContent = '在勾选资料中补搜依据';
        findBtn.onclick = async () => {
          findBtn.disabled = true;
          const res = await window.DoNoteEvidence.searchEvidence({
            query: line,
            sourceKeys: window.DoNoteStudio.getCheckedSourceKeys(),
            limit: 3
          });
          findBtn.disabled = false;
          box.querySelector('.studio-audit-candidates')?.remove();
          const candWrap = document.createElement('div');
          candWrap.className = 'studio-audit-candidates';
          candWrap.style.cssText = 'display:grid;gap:5px;margin-top:4px';
          if (!res.chunks.length) {
            candWrap.textContent = '未在当前勾选资料中找到匹配段落。';
          } else {
            for (const c of res.chunks) {
              const row = document.createElement('div');
              row.style.cssText = 'padding:6px;border:1px solid var(--line);border-radius:6px;background:var(--surface-soft);font-size:12px';
              row.textContent = `《${c.title}》(${c.locLabel})：“${c.quote.slice(0, 120)}…” `;
              if ((c.sourceType === 'pdf' || c.originMedia === 'pdf') && c.fileId && c.page) {
                const linkBtn = document.createElement('button');
                linkBtn.type = 'button';
                linkBtn.className = 'primary';
                linkBtn.style.cssText = 'margin-left:6px;padding:2px 8px;min-height:24px;font-size:12px';
                linkBtn.textContent = '挂接此出处';
                linkBtn.onclick = async () => {
                  const latest = records.find(x => x.id === rec.id);
                  if (!latest) return;
                  const links = window.DoNoteEvidence.toRecordEvidenceLinks([c]);
                  await put({ ...latest, pdfEvidence: [...(latest.pdfEvidence || []), ...links.pdfEvidence] });
                  toast('已将该原文出处挂接至记录');
                  runDeterministicAudit();
                };
                row.append(linkBtn);
              }
              candWrap.append(row);
            }
          }
          box.append(candWrap);
        };
        box.append(findBtn);
      }
      resultHost.append(box);
    }
    statusEl.textContent = `已扫描 ${sentences.length} 条陈述 · 已挂接引用 ${evidences.length} 处 · 待补依据断言 ${missingCount} 处。`;
  }

  function bindResearchAuditor(pane) {
    pane.innerHTML = `
      <div class="studio-tool-box">
        <label for="studioAuditRecord">待审查的课题 / 研究笔记</label>
        <select id="studioAuditRecord"></select>
        <div style="display:flex;gap:6px">
          <button type="button" class="secondary" id="studioRunLocalAudit" style="flex:1">快速出处体检</button>
          <button type="button" class="primary" id="studioRunAiAudit" style="flex:1">AI 跨文献矛盾审查</button>
        </div>
        <p class="studio-muted-note" id="studioAuditStatus" role="status">检查记录中的定量断言是否挂接原文依据，并核查是否与勾选文献矛盾。</p>
      </div>
      <div id="studioAuditResult"></div>`;

    pane.querySelector('#studioAuditRecord').onchange = () => runDeterministicAudit();
    pane.querySelector('#studioRunLocalAudit').onclick = () => runDeterministicAudit();
    pane.querySelector('#studioRunAiAudit').onclick = () => {
      const rec = (records || []).find(r => r.id === pane.querySelector('#studioAuditRecord').value);
      if (!rec) { toast('请先选择一条记录。'); return; }
      const plain = (rec.body || '').slice(0, 1800);
      void window.DoNoteStudio.ask(
        `【课题研究审查】请将我这条记录《${rec.title}》中的核心判断与已勾选资料逐条交叉核对：\n1) 指出哪些断言缺乏原文实证支持；\n2) 指出是否与文献实验条件或结论矛盾；\n3) 给出建议补充的验证实验，并标注 [E#]。\n\n待审记录正文：\n${plain}`
      );
    };
  }

  // ── 4. 大纲优先简报 & 溯源复习闪卡 (Briefing & Flashcards) ──
  function bindBriefingAndQuiz(pane) {
    pane.innerHTML = `
      <div class="studio-tool-box">
        <label for="studioBriefGoal">组会汇报 / 阶段综述主题</label>
        <input id="studioBriefGoal" placeholder="例如：本周 SAR ADC 比较器噪声抑制调研与下周仿真计划">
        <div style="display:flex;gap:6px">
          <button type="button" class="secondary" id="studioGenOutlineBtn" style="flex:1">1. 先拟大纲</button>
          <button type="button" class="primary" id="studioGenFullBriefBtn" style="flex:1">2. 生成简报进草稿</button>
        </div>
        <textarea id="studioOutlineEditor" rows="4" placeholder="点击「1. 先拟大纲」或手动编写章节提纲，确认后再生成完整带出处简报…"></textarea>
        <button type="button" class="secondary" id="studioGenQuizBtn">从勾选资料生成 5 张溯源复习闪卡</button>
        <p class="studio-muted-note" id="studioBriefStatus" role="status">支持先审改大纲再成文，避免大模型一次性跑偏。</p>
      </div>
      <div id="studioQuizHost"></div>`;

    const goalInput = pane.querySelector('#studioBriefGoal');
    const outlineBox = pane.querySelector('#studioOutlineEditor');
    const statusEl = pane.querySelector('#studioBriefStatus');
    const quizHost = pane.querySelector('#studioQuizHost');

    pane.querySelector('#studioGenOutlineBtn').onclick = async () => {
      const ai = await requireStudioAi(statusEl);
      if (!ai) return;
      const retrieval = await gatherCheckedEvidence(goalInput.value.trim() || 'summary key findings method', 10, statusEl);
      if (!retrieval?.chunks.length) return;
      statusEl.textContent = '正在根据勾选资料生成可编辑提纲…';
      try {
        const evText = retrieval.chunks.map((c, i) => `[E${i + 1}] 《${c.title}》(${c.locLabel}): ${c.text.slice(0, 280)}`).join('\n');
        const out = await runToolAi({
          ai, workflow: 'studio-outline', retrieval, tokenSource: evText,
          messages: [
            { role: 'system', content: '你是科研组会汇报助手。请根据证据拟定 4–6 条简洁的 Markdown 章节大纲（仅输出大纲要点，方便用户修改）。' },
            { role: 'user', content: `汇报主题：${goalInput.value.trim() || '近期文献精读与课题进展'}\n\n资料摘要：\n${evText}` }
          ]
        });
        outlineBox.value = out.trim();
        statusEl.textContent = '大纲已就绪 · 你可直接增删调整，再点「2. 生成简报进草稿」。';
      } catch (err) { statusEl.textContent = err.message; }
    };

    pane.querySelector('#studioGenFullBriefBtn').onclick = async () => {
      const ai = await requireStudioAi(statusEl);
      if (!ai) return;
      const retrieval = await gatherCheckedEvidence(goalInput.value.trim() || outlineBox.value.trim(), 12, statusEl);
      if (!retrieval?.chunks.length) return;
      statusEl.textContent = '正在按大纲撰写带出处简报草稿…';
      try {
        const evText = retrieval.chunks.map((c, i) => `[E${i + 1}] 《${c.title}》(${c.locLabel}):\n${c.text}`).join('\n\n');
        const md = await runToolAi({
          ai, workflow: 'studio-briefing', retrieval, tokenSource: evText,
          messages: [
            { role: 'system', content: '请严格按照用户审定的大纲与提供的本机证据撰写结构化中文综述/组会简报，关键事实标注 [E#] 与资料名，使用标准 Markdown 与 LaTeX。' },
            { role: 'user', content: `审定大纲：\n${outlineBox.value.trim() || '1. 核心背景\n2. 关键方法对比\n3. 实证结论与下一步计划'}\n\n本机证据：\n${evText}` }
          ]
        });
        const links = window.DoNoteEvidence.toRecordEvidenceLinks(retrieval.chunks.slice(0, 8));
        window.DoNoteEvidence.saveDraft({
          kind: 'briefing',
          recordType: 'journal',
          title: goalInput.value.trim() || `课题综述简报 · ${today()}`,
          body: md.trim(),
          tags: ['组会简报', '研究工坊'],
          ...links
        });
        syncDraftBadge();
        activateTab('drafts');
        toast('简报草稿已生成，请在草稿箱审阅后入库');
      } catch (err) { statusEl.textContent = err.message; }
    };

    pane.querySelector('#studioGenQuizBtn').onclick = async () => {
      const ai = await requireStudioAi(statusEl);
      if (!ai) return;
      const retrieval = await gatherCheckedEvidence(goalInput.value.trim() || 'core concept formula mechanism', 10, statusEl);
      if (!retrieval?.chunks.length) return;
      statusEl.textContent = '正在生成带原文溯源的主动回忆闪卡…';
      quizHost.replaceChildren();
      try {
        const evText = retrieval.chunks.map((c, i) => `[E${i + 1}] 《${c.title}》(${c.locLabel}):\n${c.text}`).join('\n\n');
        const raw = await runToolAi({
          ai, workflow: 'studio-quiz', retrieval, tokenSource: evText,
          messages: [
            { role: 'system', content: '请依据给定资料生成 5 张深度理解测试闪卡，只输出纯 JSON 数组：[{"q":"问题","a":"精炼解答","ref":1}]。' },
            { role: 'user', content: evText }
          ]
        });
        const cards = JSON.parse(stripJsonFence(raw));
        if (!Array.isArray(cards)) throw new Error('闪卡格式解析失败。');
        for (const [idx, c] of cards.slice(0, 6).entries()) {
          const ev = retrieval.chunks[(Number(c.ref) || 1) - 1];
          const cardEl = document.createElement('div');
          cardEl.className = 'studio-flashcard';
          const qEl = document.createElement('strong');
          qEl.textContent = `Q${idx + 1}. ${c.q}`;
          const aEl = document.createElement('div');
          aEl.hidden = true;
          aEl.style.cssText = 'padding-top:6px;border-top:1px dashed var(--line);color:var(--text-soft);font-size:12.5px';
          aEl.textContent = c.a;
          const bar = document.createElement('div');
          bar.style.cssText = 'display:flex;gap:6px;align-items:center';
          const flipHint = document.createElement('span');
          flipHint.className = 'studio-muted-note';
          flipHint.textContent = '点击显示解析';
          bar.append(flipHint);
          if (ev) {
            const cite = document.createElement('button');
            cite.type = 'button';
            cite.className = 'studio-cite-pill';
            cite.dataset.citeTrust = 'verified';
            cite.textContent = `原文 · ${ev.locLabel}`;
            cite.onclick = e => {
              e.stopPropagation();
              if (window.DoNoteStudioInspector?.jumpToFullOrigin) void window.DoNoteStudioInspector.jumpToFullOrigin(ev);
              else void window.DoNoteEvidence.openOrigin(ev, () => $('researchStudioDialog')?.close());
            };
            bar.append(cite);
          }
          const gotBtn = document.createElement('button');
          gotBtn.type = 'button';
          gotBtn.className = 'secondary';
          gotBtn.style.cssText = 'margin-left:auto;min-height:24px;padding:2px 8px;font-size:12px';
          gotBtn.textContent = '已掌握';
          gotBtn.onclick = e => {
            e.stopPropagation();
            cardEl.classList.toggle('is-mastered');
          };
          bar.append(gotBtn);
          cardEl.onclick = () => {
            aEl.hidden = !aEl.hidden;
            flipHint.textContent = aEl.hidden ? '点击显示解析' : '点击收起解析';
          };
          cardEl.append(qEl, aEl, bar);
          quizHost.append(cardEl);
        }
        statusEl.textContent = '已生成溯源闪卡 · 点击卡片翻面自测，点出处胶囊可直回原页核对。';
      } catch (err) { statusEl.textContent = err.message; }
    };
  }

  // ── 5. AI 草稿收件箱 (ai-drafts) ──
  function renderDraftsInbox() {
    if (!hostEl) return;
    const pane = hostEl.querySelector('[data-studio-pane="drafts"]');
    if (!pane) return;
    syncDraftBadge();
    const pending = window.DoNoteEvidence.listDrafts(appState?.activeId).filter(d => d.state === 'pending');
    pane.replaceChildren();
    const intro = document.createElement('p');
    intro.className = 'studio-muted-note';
    intro.textContent = 'AI 生成的对比表、综述与简报均暂存在此，由你确认目标栏目后才正式写入记录库并建立反向引用。';
    pane.append(intro);

    if (!pending.length) {
      const empty = document.createElement('div');
      empty.className = 'studio-tool-box';
      empty.textContent = '当前没有待确认的 AI 草稿。';
      pane.append(empty);
      return;
    }

    for (const d of pending) {
      const card = document.createElement('article');
      card.className = 'studio-draft-card';
      card.dataset.draftId = d.id;
      const titleInp = document.createElement('input');
      titleInp.value = d.title;
      titleInp.setAttribute('aria-label', '草稿标题');
      const typeSel = document.createElement('select');
      for (const [k, label] of [['paper', '文献阅读笔记'], ['issue', '问题与课题'], ['journal', '工作日志'], ['study', '学习日志']]) {
        if (statusOptions?.[k]) typeSel.add(new Option(`归入：${label}`, k, false, d.recordType === k));
      }
      const preview = document.createElement('pre');
      preview.className = 'studio-draft-preview';
      preview.textContent = d.body.slice(0, 360) + (d.body.length > 360 ? '…' : '');
      const meta = document.createElement('span');
      meta.className = 'studio-muted-note';
      meta.textContent = `附带 ${d.pdfEvidence?.length || 0} 处可回跳 PDF 原文引用`;

      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;justify-content:flex-end';
      const discardBtn = document.createElement('button');
      discardBtn.type = 'button';
      discardBtn.className = 'secondary';
      discardBtn.textContent = '丢弃';
      discardBtn.onclick = () => {
        window.DoNoteEvidence.rejectDraft(d.id);
        renderDraftsInbox();
      };
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'primary';
      acceptBtn.textContent = '确认写入记录库';
      acceptBtn.onclick = async () => {
        try {
          window.DoNoteEvidence.saveDraft({ ...d, title: titleInp.value.trim() || d.title, recordType: typeSel.value });
          const saved = await window.DoNoteEvidence.acceptDraft(d.id);
          await window.DoNoteStudio?.refreshSources?.();
          renderDraftsInbox();
          toast('已确认写入记录库并建立出处回跳', {
            label: '查看记录',
            run: () => { $('researchStudioDialog')?.close(); showDetail(saved.id); }
          });
        } catch (err) { toast(err.message); }
      };
      row.append(discardBtn, acceptBtn);
      card.append(titleInp, typeSel, preview, meta, row);
      pane.append(card);
    }
  }

  function mountToolsPane(container) {
    hostEl = container;
    const icon = name => (typeof svg === 'function' ? svg(name) : '');
    container.innerHTML = `
      <div class="studio-tool-groups" role="tablist" aria-label="工具分组"><button type="button" role="tab" data-studio-group-switch="analysis" aria-selected="true">分析</button><button type="button" role="tab" data-studio-group-switch="output" aria-selected="false">产出</button></div>
      <div class="studio-tool-tabs" role="tablist" aria-label="研究工坊产出工具">
        <button type="button" role="tab" data-studio-tab="table" data-studio-group="analysis" aria-selected="true" title="对比表"><span class="studio-tab-icon" aria-hidden="true">${icon('grid')}</span><span class="studio-tab-label">对比表</span></button>
        <button type="button" role="tab" data-studio-tab="map" data-studio-group="analysis" aria-selected="false" title="张力图"><span class="studio-tab-icon" aria-hidden="true">${icon('circuit')}</span><span class="studio-tab-label">张力图</span></button>
        <button type="button" role="tab" data-studio-tab="audit" data-studio-group="analysis" aria-selected="false" title="审查官"><span class="studio-tab-icon" aria-hidden="true">${icon('search')}</span><span class="studio-tab-label">审查官</span></button>
        <button type="button" role="tab" data-studio-tab="brief" data-studio-group="output" aria-selected="false" title="简报 / 闪卡"><span class="studio-tab-icon" aria-hidden="true">${icon('book')}</span><span class="studio-tab-label">简报/闪卡</span></button>
        <button type="button" role="tab" data-studio-tab="drafts" data-studio-group="output" aria-selected="false" title="草稿箱"><span class="studio-tab-icon" aria-hidden="true">${icon('pen')}</span><span class="studio-tab-label">草稿箱</span></button>
      </div>
      <button type="button" id="studioToolsClose" class="studio-tools-close" aria-label="关闭研究工具栏" title="关闭">✕</button>
      <section class="studio-tool-pane" data-studio-pane="table" role="tabpanel"></section>
      <section class="studio-tool-pane" data-studio-pane="map" role="tabpanel" hidden></section>
      <section class="studio-tool-pane" data-studio-pane="audit" role="tabpanel" hidden></section>
      <section class="studio-tool-pane" data-studio-pane="brief" role="tabpanel" hidden></section>
      <section class="studio-tool-pane" data-studio-pane="drafts" role="tabpanel" hidden></section>`;

    for (const btn of container.querySelectorAll('[data-studio-tab]')) {
      btn.onclick = () => {
        activateTab(btn.dataset.studioTab);
        window.DoNoteStudioLayout?.openTools?.();
      };
    }
    for (const b of container.querySelectorAll('[data-studio-group-switch]')) b.onclick = () => activateTab(groupLastTab[b.dataset.studioGroupSwitch]);
    container.querySelector('#studioToolsClose').onclick = () => window.DoNoteStudioLayout?.closeTools?.();
    bindTableBuilder(container.querySelector('[data-studio-pane="table"]'));
    bindTensionMap(container.querySelector('[data-studio-pane="map"]'));
    bindResearchAuditor(container.querySelector('[data-studio-pane="audit"]'));
    bindBriefingAndQuiz(container.querySelector('[data-studio-pane="brief"]'));
    window.addEventListener('donote-ai-drafts-change', syncDraftBadge);
    syncDraftBadge(); setGroup('analysis');
  }

  window.DoNoteStudioTools = { activateTab, renderDraftsInbox };
  window.DoNoteStudio?.registerToolsPane?.(mountToolsPane);
})();
