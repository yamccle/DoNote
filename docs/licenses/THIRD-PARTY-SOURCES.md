# DoNote Third-Party Open Source Notices & Corresponding Source Index

DoNote is a personal, non-commercial desktop research workbench distributed free of charge for learning and academic study ("AS IS"). All third-party open-source components bundled with DoNote remain governed by their respective upstream licenses.

## 1. Copyleft (AGPL-3.0 / GPL-2.0+) Components & Corresponding Source

DoNote's desktop host (C# WinForms) and frontend workspace invoke the Python document-processing and media workers exclusively as **separate, isolated subprocesses** communicating over stdin/stdout JSON.

| Component | Version | License | Local License File | Corresponding Source |
| --- | --- | --- | --- | --- |
| **PDFMathTranslate (`pdf2zh`)** *(modified)* | 1.9.11 | AGPL-3.0 | `PDFMATHTRANSLATE-AGPL-3.0.txt` | https://github.com/yamccle/DoNote/tree/main/work/video-runtime-build/pdfmathtranslate-src (upstream: https://github.com/Byaidu/PDFMathTranslate) |
| **DoNote AGPL Python Bridge Workers** (`mineru-reflow.py`, `pdfmathtranslate.py`, `pdf_gguf_translation.py`) | current | AGPL-3.0 | `PDFMATHTRANSLATE-AGPL-3.0.txt` | https://github.com/yamccle/DoNote/tree/main/work/desktop |
| **BabelDOC** | 0.2.33 | AGPL-3.0 | `BabelDOC-AGPL-3.0.txt` | https://github.com/funstory-ai/BabelDOC |
| **PyMuPDF (`fitz`)** | 1.25.2 / 2.1 | AGPL-3.0 | `PyMuPDF-AGPL-3.0-Notice.txt` + `PDFMATHTRANSLATE-AGPL-3.0.txt` | https://github.com/pymupdf/PyMuPDF |
| **EbookLib** | 0.21 | AGPL-3.0-or-later | `EbookLib-AGPL-3.0.txt` | https://github.com/aerkalov/ebooklib |
| **FFmpeg / libx264 / libx265** *(bundled via PyAV `av.libs`)* | PyAV 19.0.2 | GPL-2.0+ | `FFMPEG-x264-x265-GPL-2.0.txt` + `PyAV-BSD-3-Clause.txt` | PyAV build scripts & FFmpeg sources: https://github.com/PyAV-Org/PyAV & https://github.com/PyAV-Org/pyav-ffmpeg (FFmpeg: https://ffmpeg.org/download.html; x264: https://code.videolan.org/videolan/x264; x265: https://bitbucket.org/multicoreware/x265_git) |

## 2. Special & Font Licenses

| Component | License | Local License File | Upstream Source |
| --- | --- | --- | --- |
| **MinerU 4.2.1** | MinerU Open Source License (Apache-2.0 + terms) | `MINERU-LICENSE.md` | https://github.com/opendatalab/MinerU |
| **Noto Sans SC & 思源宋体 Source Han Serif** | SIL Open Font License 1.1 | `NotoSansSC-OFL.txt`, `SourceHanSerif-OFL-1.1.txt` | https://github.com/notofonts/noto-cjk & https://github.com/adobe-fonts/source-han-serif |
| **Helsinki-NLP `opus-mt-en-zh`** | CC-BY-4.0 | `Helsinki-NLP-CC-BY-4.0.txt` | https://huggingface.co/Helsinki-NLP/opus-mt-en-zh |
| **Microsoft Edge WebView2 SDK** | Microsoft Edge WebView2 SDK License | `LICENSE.txt`, `NOTICE.txt` | https://developer.microsoft.com/en-us/microsoft-edge/webview2/ |

## 3. Permissive (MIT / Apache-2.0 / BSD / ISC / PSF-2.0) Components

Full verbatim texts are shipped across `docs/licenses/`, `ai-bridge/Node-LICENSE.txt`, `video-runtime/LICENSE.txt`, and `workspace/`:
- **Runtime**: Node.js `v24.22.1` (MIT), Python `3.12.10` (PSF-2.0)
- **Workspace & Readers**: PDF.js `5.6.205` (Apache-2.0 + BSD / GPLv2 Font Exception in `workspace/pdfjs/`), Milkdown Crepe `7.23.1` (MIT), MindBraid `v0.1.12` (MIT), KaTeX (MIT), pdf-lib (MIT), `@web-ppt/core 0.6.0` & `fflate 0.8.2` (MIT), markdown-it & footnote (MIT), markdown-it-task-lists (ISC), highlight.js (BSD-3-Clause), Marked (MIT), MiniSearch (MIT), Citation.js & moo (MIT / BSD-3-Clause), JSZip (used under MIT), js-sha256 (MIT), Tesseract.js `7.0.0` & core (Apache-2.0) + tessdata (MIT), Mozilla Readability (Apache-2.0)
- **AI / Translation / ASR**: bilingual_book_maker (MIT), faster-whisper `1.2.1` (MIT), CTranslate2 `4.9.0` (MIT), PyAV `19.0.2` (BSD-3-Clause), ONNX Runtime (MIT), DocLayout-YOLO (Apache-2.0), SentencePiece (Apache-2.0), llama.cpp & llama-cpp-python (MIT), OpenAI Whisper (MIT), Qwen3 (Apache-2.0), AG-UI Protocol 1.0 (MIT), MCP (MIT)

## 4. Copyright & Contact

If you believe any component, asset, or attribution in DoNote requires correction or removal, please open an issue at https://github.com/yamccle/DoNote/issues and we will respond promptly.
