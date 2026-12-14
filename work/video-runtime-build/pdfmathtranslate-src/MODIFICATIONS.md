# Modifications Notice (AGPL-3.0 §5(a))

This directory contains a modified copy of **PDFMathTranslate (`pdf2zh` 1.9.11)**, originally developed by the PDFMathTranslate authors (https://github.com/Byaidu/PDFMathTranslate) and licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** (full license text in [`LICENSE`](./LICENSE)).

## Summary of Modifications by DoNote

- **2026-11-23**: Bundled `pdf2zh` source tree for offline desktop invocation inside DoNote's isolated Python worker runtime (`video-runtime/pdfmathtranslate-src/`).
- **2026-11-28** (`pdf2zh/high_level.py`): Adapted streaming batch translation and local model / cloud API bridge invocation for DoNote's persistent worker process.
- **2026-11-29** (`pdf2zh/converter.py`, `pdf2zh/doclayout.py`, `pdf2zh/high_level.py`): Improved layout reflow / formula-preserving paragraph conversion, ONNX DocLayout model loading, and cancellation handling for desktop side-by-side PDF translation.
- **2026-12-14**: Added this prominent modification notice (`MODIFICATIONS.md`) and explicit AGPL-3.0 license headers on DoNote's isolated Python bridge scripts (`work/desktop/mineru-reflow.py`, `work/desktop/pdfmathtranslate.py`, `work/desktop/pdf_gguf_translation.py`).

## License & Corresponding Source

All files in this directory and the Python bridge scripts that directly import them remain licensed under **AGPL-3.0**. Complete corresponding source code is published at:
https://github.com/yamccle/DoNote/tree/main/work/video-runtime-build/pdfmathtranslate-src
