/**
 * [INPUT]: 依赖 #aboutDoNote 弹窗 DOM、window.chrome.webview（桌面宿主）、window.DoNoteSync 与 document.documentElement.dataset 语言/主题状态。
 * [OUTPUT]: 驱动新版「关于 DoNote」弹窗交互（版本诊断一键复制、快捷检查更新、Logo 灵感闪卡彩蛋、打开本地许可证目录）与完整 31 项开源致谢及许可证清单渲染。
 * [POS]: 桌面设置中心「关于」子模块，解耦 desktop-settings.js，保持主设置脚本精炼。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
'use strict';

(() => {
  const OSS_GROUPS = [
    {
      zh: '1. 桌面宿主、协议规范与内嵌运行时',
      en: '1. Desktop Host, Protocols & Embedded Runtimes',
      items: [
        { name: 'Microsoft Edge WebView2 SDK', url: 'https://developer.microsoft.com/en-us/microsoft-edge/webview2/', license: 'WebView2 SDK', zh: 'Windows 桌面内置现代浏览器内核', en: 'Embedded Chromium engine for Windows desktop' },
        { name: 'Node.js v24.22.1', url: 'https://github.com/nodejs/node', license: 'MIT', zh: '本机 AI 桥接、MCP 与多端同步网关运行时', en: 'Local AI bridge, MCP & sync gateway runtime' },
        { name: 'Python 3.12.10', url: 'https://github.com/python/cpython', license: 'PSF-2.0', zh: '离线语音、版面排版与文献翻译执行环境', en: 'Embedded runtime for ASR, layout reflow & translation' },
        { name: 'AG-UI Protocol (1.0)', url: 'https://github.com/ag-ui-protocol/ag-ui', license: 'MIT', zh: '课题研究工坊多步 Agent 事件流与 HITL 协议规范', en: 'Streaming agent events & HITL protocol spec' },
        { name: 'Model Context Protocol (MCP)', url: 'https://github.com/modelcontextprotocol', license: 'MIT', zh: '外部 AI 助手授权接入与工具调用规范', en: 'External AI assistant integration & tool protocol' }
      ]
    },
    {
      zh: '2. 工作台、写作台、导图、OCR 与多格式阅读器',
      en: '2. Workspace, Editor, Mind Map, OCR & Multi-Format Readers',
      items: [
        { name: 'PDF.js 5.6.205', url: 'https://github.com/mozilla/pdf.js', license: 'Apache-2.0', zh: 'PDF 高保真渲染与文字层（含解码器/标准字体 BSD 与 GPLv2 Font Exception）', en: 'PDF rendering & text layer (incl. BSD & GPLv2 Font Exception)' },
        { name: 'Milkdown Crepe 7.23.1', url: 'https://github.com/Milkdown/milkdown', license: 'MIT', zh: '离线沉浸式所见即所得 Markdown 写作台内核', en: 'Offline WYSIWYG Markdown editor engine' },
        { name: 'MindBraid v0.1.12', url: 'https://github.com/Soren-ac/MindBraid', license: 'MIT', zh: '结构化思维导图与分屏大纲引擎', en: 'Structured mind-map & split-pane canvas engine' },
        { name: 'KaTeX & KaTeX Fonts', url: 'https://github.com/KaTeX/KaTeX', license: 'MIT', zh: '行内与块级 LaTeX 数学公式离线极速排版', en: 'Fast offline LaTeX math typesetting & fonts' },
        { name: 'pdf-lib', url: 'https://github.com/Hopding/pdf-lib', license: 'MIT', zh: '本机 PDF 文档生成、合并与导出', en: 'Client-side PDF creation & modification' },
        { name: '@web-ppt/core 0.6.0 & fflate 0.8.2', url: 'https://github.com/101arrowz/fflate', license: 'MIT', zh: 'PPT/PPTX 离线解析渲染与高速 ZIP 压缩引擎', en: 'Offline PPTX renderer & fast compression engine' },
        { name: 'markdown-it & markdown-it-footnote', url: 'https://github.com/markdown-it/markdown-it', license: 'MIT', zh: 'Markdown 预览渲染与学术脚注扩展', en: 'Markdown preview parser & footnote extension' },
        { name: 'markdown-it-task-lists', url: 'https://github.com/revin/markdown-it-task-lists', license: 'ISC', zh: 'Markdown 交互式任务清单语法支持', en: 'Interactive Markdown task-list checkboxes' },
        { name: 'highlight.js', url: 'https://github.com/highlightjs/highlight.js', license: 'BSD-3-Clause', zh: '多语言代码块离线语法高亮', en: 'Offline multi-language code syntax highlighting' },
        { name: 'Marked', url: 'https://github.com/markedjs/marked', license: 'MIT', zh: 'AI 问答与证据卡 Markdown 轻量解析器', en: 'Lightweight Markdown parser for AI answers & cards' },
        { name: 'MiniSearch', url: 'https://github.com/lucaong/minisearch', license: 'MIT', zh: '本机资料库与 PDF/PPT 毫秒级全文检索引擎', en: 'In-memory full-text search index engine' },
        { name: 'Citation.js & moo', url: 'https://github.com/citation-js/citation-js', license: 'MIT / BSD-3', zh: 'BibTeX / RIS / DOI 文献引文解析与格式化', en: 'BibTeX / RIS / DOI citation parsing & formatting' },
        { name: 'JSZip', url: 'https://github.com/Stuk/jszip', license: 'MIT', zh: 'ZIP 归档与离线资料夹打包（MIT / GPL-3.0 双许可，按 MIT 使用）', en: 'ZIP packaging & extraction (dual MIT/GPL-3.0, used under MIT)' },
        { name: 'js-sha256', url: 'https://github.com/emn178/js-sha256', license: 'MIT', zh: '附件内容指纹与备份完整性校验', en: 'Attachment content digest & integrity hashing' },
        { name: 'Tesseract.js 7.0.0 & tesseract.js-core', url: 'https://github.com/naptha/tesseract.js', license: 'Apache-2.0', zh: '扫描 PDF 框选文字离线 WASM OCR 识别', en: 'Offline WASM OCR for scanned PDF regions' },
        { name: '@tesseract.js-data/eng & chi_sim 1.0.0', url: 'https://github.com/tesseract-ocr/tessdata', license: 'MIT', zh: 'Tesseract 4.0.0 离线中英文识别训练数据', en: 'Offline English & Simplified Chinese OCR models' },
        { name: 'Mozilla Readability', url: 'https://github.com/mozilla/readability', license: 'Apache-2.0', zh: '离线网页正文提取与噪音净化', en: 'Offline web article extraction & cleanup' }
      ]
    },
    {
      zh: '3. 版面解析、离线语音、翻译推理与字体',
      en: '3. Layout Reflow, Offline ASR, Translation & Fonts',
      items: [
        { name: 'MinerU 4.2.1', url: 'https://github.com/opendatalab/MinerU', license: 'MinerU OSS', zh: '学术论文多栏与公式混合矢量智能排版', en: 'Academic multi-column & formula layout parsing' },
        { name: 'PDFMathTranslate (pdf2zh) & BabelDOC', url: 'https://github.com/Byaidu/PDFMathTranslate', license: 'AGPL-3.0', zh: '保公式学术 PDF 双语对照翻译（含修改版源码与独立 AGPL 桥接脚本）', en: 'Formula-preserving bilingual PDF translation (incl. modified source & AGPL workers)' },
        { name: 'DocLayout-YOLO', url: 'https://github.com/opendatalab/DocLayout-YOLO', license: 'Apache-2.0', zh: '学术论文多栏与公式/图表 ONNX 版面区域检测模型', en: 'ONNX academic page layout detection model' },
        { name: 'PyMuPDF (fitz)', url: 'https://github.com/pymupdf/PyMuPDF', license: 'AGPL-3.0', zh: 'PDF 矢量文本、字库与页面底层操作引擎（独立子进程隔离调用）', en: 'Low-level PDF vector text & page engine (isolated subprocess)' },
        { name: 'bilingual_book_maker & EbookLib', url: 'https://github.com/yihong0618/bilingual_book_maker', license: 'MIT / AGPL-3.0+', zh: 'EPUB/文档双语精排翻译（含修改版源码）', en: 'Bilingual book & document translation pipeline' },
        { name: 'faster-whisper、CTranslate2、PyAV & ONNX Runtime', url: 'https://github.com/SYSTRAN/faster-whisper', license: 'MIT / BSD-3 / GPL-2.0+', zh: '离线视频语音转双语字幕与 ONNX 推理（随附 FFmpeg / x264 / x265 适用 GPL-2.0+）', en: 'Offline video ASR & ONNX inference (bundled FFmpeg/x264/x265 under GPL-2.0+)' },
        { name: 'Helsinki-NLP opus-mt-en-zh & SentencePiece', url: 'https://huggingface.co/Helsinki-NLP/opus-mt-en-zh', license: 'CC-BY-4.0 / Apache-2.0', zh: '本地轻量化英汉离线神经机器翻译与分词', en: 'Local lightweight EN→ZH neural translation & tokenizer' },
        { name: 'llama.cpp & llama-cpp-python', url: 'https://github.com/ggml-org/llama.cpp', license: 'MIT', zh: '本地 GGUF 大模型翻译与 Vulkan GPU 加速推理', en: 'Local GGUF LLM translation & Vulkan GPU acceleration' },
        { name: 'OpenAI Whisper & Qwen3', url: 'https://github.com/QwenLM/Qwen3', license: 'MIT / Apache-2.0', zh: '离线语音识别与本地学术翻译推荐开源权重', en: 'Recommended open weights for offline ASR & translation' },
        { name: 'Noto Sans SC & 思源宋体 Source Han Serif', url: 'https://github.com/notofonts/noto-cjk', license: 'SIL OFL 1.1', zh: '内置 CJK 中文无衬线与双语 PDF 导出字体', en: 'Bundled CJK UI & bilingual PDF export fonts' }
      ]
    }
  ];

  const isEn = () => document.documentElement.dataset.lang === 'en';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function totalComponentCount() {
    return OSS_GROUPS.reduce((sum, g) => sum + g.items.length, 0);
  }

  function renderOssList() {
    const listEl = document.getElementById('aboutOssList');
    const noticeEl = document.getElementById('aboutOssNotice');
    const badgeEl = document.getElementById('aboutOssCountBadge');
    if (!listEl) return;
    const en = isEn();
    const total = totalComponentCount();
    if (badgeEl) badgeEl.textContent = en ? `${total} packages` : `${total} 项组件`;

    listEl.innerHTML = OSS_GROUPS.map(group => `
      <section class="about-oss-group">
        <h4 class="about-oss-group-title">${esc(en ? group.en : group.zh)}</h4>
        <div class="about-oss-items">
          ${group.items.map(item => `
            <div class="about-oss-item">
              <div class="about-oss-item-main">
                <a class="about-oss-item-name" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.name)}</a>
                <span class="about-oss-item-desc">${esc(en ? item.en : item.zh)}</span>
              </div>
              <span class="about-oss-lic">${esc(item.license)}</span>
            </div>
          `).join('')}
        </div>
      </section>
    `).join('');

    if (noticeEl) {
      noticeEl.innerHTML = en
        ? 'Full license texts &amp; corresponding source links ship in <code>docs/licenses/THIRD-PARTY-SOURCES.md</code>, <code>ai-bridge/Node-LICENSE.txt</code>, <code>video-runtime/LICENSE.txt</code>, and <code>workspace/</code>. Isolated AGPL-3.0 Python bridge scripts (<code>mineru-reflow.py</code>, <code>pdfmathtranslate.py</code>, <code>pdf_gguf_translation.py</code>) and modified <code>work/video-runtime-build/pdfmathtranslate-src/</code> remain under AGPL-3.0; original DoNote host/UI code retains all rights. DoNote is a personal non-commercial study tool provided "AS IS"; users remain responsible for complying with the copyrights of imported papers, books, media, and web pages. Inquiries: <a href="https://github.com/yamccle/DoNote/issues" target="_blank" rel="noopener noreferrer">GitHub Issues</a>.'
        : '各组件完整许可证文本与对应源码清单随包附于 <code>docs/licenses/THIRD-PARTY-SOURCES.md</code>、<code>ai-bridge/Node-LICENSE.txt</code>、<code>video-runtime/LICENSE.txt</code> 及 <code>workspace/</code>。独立子进程桥接脚本（<code>mineru-reflow.py</code> / <code>pdfmathtranslate.py</code> / <code>pdf_gguf_translation.py</code>）与修改版 <code>pdfmathtranslate-src/</code> 遵循 AGPL-3.0 协议；DoNote 桌面宿主与前端原创代码保留所有权利。本软件为个人非商业学习研究工具，按“现状（AS-IS）”提供，用户须自行遵守所导入文献、书籍与网页的著作权规定。权利反馈：<a href="https://github.com/yamccle/DoNote/issues" target="_blank" rel="noopener noreferrer">GitHub Issues</a>。';
    }
  }

  function buildDiagnosticsText(version) {
    const root = document.documentElement;
    const layout = root.dataset.uiStyle || 'classic';
    const palette = root.dataset.palette || 'default';
    const theme = root.dataset.theme || 'light';
    const lang = root.dataset.lang || 'zh-CN';
    const syncState = window.DoNoteSync?.isConfigured?.() ? 'configured' : 'unconfigured';
    return `DoNote v${version} (Windows x64) | Layout: ${layout} | Theme: ${theme}/${palette} | Lang: ${lang} | Sync: ${syncState}`;
  }

  function initAboutDialog() {
    const about = document.getElementById('aboutDoNote');
    if (!about || about.dataset.aboutBound === '1') return;
    about.dataset.aboutBound = '1';

    const host = location.origin === 'https://yams-one.example' && window.chrome?.webview ? window.chrome.webview : null;

    renderOssList();
    new MutationObserver(() => renderOssList()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-lang'] });

    // 统一关闭（含右上角 × 与点击遮罩外部）
    about.querySelectorAll('[data-close-about]').forEach(btn => btn.addEventListener('click', () => about.close()));
    about.addEventListener('click', event => {
      if (event.target === about) about.close();
    });

    // 一键复制版本与运行环境诊断信息
    const verBtn = document.getElementById('aboutVersionPill');
    const verText = document.getElementById('aboutVersionText');
    let copyTimer = 0;
    verBtn?.addEventListener('click', async () => {
      const version = verBtn.dataset.version || 'dev';
      const payload = buildDiagnosticsText(version);
      try {
        await navigator.clipboard.writeText(payload);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = payload;
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        document.body.append(ta);
        ta.select();
        try { document.execCommand('copy'); } catch {}
        ta.remove();
      }
      const orig = `v${version} · Windows x64`;
      verBtn.classList.add('is-copied');
      if (verText) verText.textContent = isEn() ? 'Copied version info ✓' : '已复制版本信息 ✓';
      if (typeof window.toast === 'function') window.toast(isEn() ? 'Version diagnostics copied' : '已复制版本与环境诊断信息');
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        verBtn.classList.remove('is-copied');
        if (verText) verText.textContent = orig;
      }, 1800);
    });

    // 检查更新直通设置页「存储与更新」
    document.getElementById('aboutCheckUpdateBtn')?.addEventListener('click', () => {
      about.close();
      const checkBtn = document.getElementById('settingsCheckOnlineUpdate');
      if (checkBtn) {
        checkBtn.click();
      } else {
        document.querySelector('[data-settings-group="storage"]')?.click();
      }
    });

    // 打开本地 docs/licenses/ 目录
    const openLicBtn = document.getElementById('aboutOpenLicensesBtn');
    if (openLicBtn) {
      openLicBtn.hidden = !host;
      openLicBtn.addEventListener('click', () => {
        if (host) host.postMessage('open-licenses-dir');
      });
    }

    // Logo 彩蛋：点击打开 DoNote 灵感闪卡
    document.getElementById('aboutLogoBadge')?.addEventListener('click', () => {
      const card = document.getElementById('analogFlashcard');
      if (!card) return;
      about.close();
      if (!card.open) card.showModal();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAboutDialog, { once: true });
  } else {
    initAboutDialog();
  }
})();
