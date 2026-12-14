"""
[INPUT]: 接收 PDF 路径、起止页码与档位参数，调用内置 ONNX DocLayout-YOLO 版面模型、PyMuPDF 与 pdf_font_decoder。
[OUTPUT]: 输出 mineru-reflow-result JSON（含分栏优先递归 XY-Cut 阅读顺序段落、标题、矢量公式/图表/表格裁剪框）。
[POS]: 桌面端 PDF 智能排版与排版双语翻译的常驻结构化重排工作进程，由 MinerUReflow.cs 托管调用。
[LICENSE]: GNU Affero General Public License v3.0 (AGPL-3.0) — 本独立子进程脚本直接导入 PyMuPDF / pdf2zh / BabelDOC，遵循 AGPL-3.0 协议；见 docs/licenses/PDFMATHTRANSLATE-AGPL-3.0.txt。
[PROTOCOL]: Update this header on change, then check AGENTS.md
"""

import json
import re
import sys
from pathlib import Path

# Keep third-party import chatter (e.g. babeldoc "not in git repo") off the JSON protocol pipe
_PROTOCOL_STDOUT = sys.stdout
sys.stdout = sys.stderr

SOURCE_DIR = Path(__file__).resolve().parent
RUNTIME_ROOT = SOURCE_DIR.parent if SOURCE_DIR.name == "workers" else SOURCE_DIR.parent / "video-runtime-build"
sys.path.insert(0, str(SOURCE_DIR))
for _dep in ("pdfmathtranslate-dependencies", "pdfmathtranslate-src", "mineru-dependencies", "dependencies"):
    _candidate = RUNTIME_ROOT / _dep
    if _candidate.exists():
        sys.path.insert(0, str(_candidate))

from pdf_font_decoder import PdfFontDecoder, escape_markdown_safe

CJK_RE = re.compile(r"[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff]")
HYPHEN_KEEP_PREFIXES = {
    "non", "multi", "single", "two", "three", "four", "low", "high",
    "wide", "narrow", "full", "half", "ultra", "quasi", "self", "cross", "phase", "time", "all",
}


def clean_text(value):
    text = str(value or "").replace("\x00", "")
    return re.sub(r"[\ud800-\udfff]", "\ufffd", text)


def clean_payload(value):
    if isinstance(value, str):
        return clean_text(value)
    if isinstance(value, list):
        return [clean_payload(item) for item in value]
    if isinstance(value, tuple):
        return [clean_payload(item) for item in value]
    if isinstance(value, dict):
        return {clean_text(k): clean_payload(v) for k, v in value.items()}
    return value


def emit(payload):
    try:
        _PROTOCOL_STDOUT.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass
    print(json.dumps(clean_payload(payload), ensure_ascii=False, separators=(",", ":")), file=_PROTOCOL_STDOUT, flush=True)


def clamp_norm_bbox(box, pw, ph, pad_pt=0.0):
    x0, y0, x1, y1 = box
    x0 = max(0.0, min(1.0, (x0 - pad_pt) / max(1.0, pw)))
    y0 = max(0.0, min(1.0, (y0 - pad_pt) / max(1.0, ph)))
    x1 = max(0.0, min(1.0, (x1 + pad_pt) / max(1.0, pw)))
    y1 = max(0.0, min(1.0, (y1 + pad_pt) / max(1.0, ph)))
    return [round(x0, 5), round(y0, 5), round(x1, 5), round(y1, 5)] if x1 > x0 and y1 > y0 else None


def box_area(box):
    return max(0.0, box[2] - box[0]) * max(0.0, box[3] - box[1])


def intersection_ratio(inner, outer):
    ix0, iy0 = max(inner[0], outer[0]), max(inner[1], outer[1])
    ix1, iy1 = min(inner[2], outer[2]), min(inner[3], outer[3])
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    return ((ix1 - ix0) * (iy1 - iy0)) / max(1e-6, box_area(inner))


def vertical_overlap_ratio(a, b):
    iy0, iy1 = max(a[1], b[1]), min(a[3], b[3])
    if iy1 <= iy0:
        return 0.0
    return (iy1 - iy0) / max(1e-6, min(a[3] - a[1], b[3] - b[1]))


def horizontal_overlap_ratio(a, b):
    ix0, ix1 = max(a[0], b[0]), min(a[2], b[2])
    if ix1 <= ix0:
        return 0.0
    return (ix1 - ix0) / max(1e-6, min(a[2] - a[0], b[2] - b[0]))


def xy_cut_sort(items, min_x_gap=6.0, min_y_gap=2.0, depth=0):
    if len(items) <= 1 or depth > 12:
        return sorted(items, key=lambda it: (round(it["rect"][1], 1), round(it["rect"][0], 1)))

    # Cut vertical columns FIRST whenever no spanning block bridges the column gutter
    def trimmed_x(r):
        inset = min(6.0, 0.035 * max(0.0, r[2] - r[0]))
        return r[0] + inset, r[2] - inset

    by_x = sorted(items, key=lambda it: (trimmed_x(it["rect"])[0], it["rect"][1]))
    x_groups = []
    cur = [by_x[0]]
    cur_x1 = trimmed_x(by_x[0]["rect"])[1]
    for item in by_x[1:]:
        ix0, ix1 = trimmed_x(item["rect"])
        if ix0 >= cur_x1 + min_x_gap * 0.5:
            x_groups.append(cur)
            cur = [item]
            cur_x1 = ix1
        else:
            cur.append(item)
            cur_x1 = max(cur_x1, ix1)
    x_groups.append(cur)

    if len(x_groups) > 1:
        result = []
        for grp in x_groups:
            result.extend(xy_cut_sort(grp, min_x_gap, min_y_gap, depth + 1))
        return result

    # Otherwise cut horizontal bands separated by full-width vertical whitespace
    by_y = sorted(items, key=lambda it: (it["rect"][1], it["rect"][0]))
    y_groups = []
    cur = [by_y[0]]
    cur_y1 = by_y[0]["rect"][3]
    for item in by_y[1:]:
        if item["rect"][1] >= cur_y1 - 0.5:
            y_groups.append(cur)
            cur = [item]
            cur_y1 = item["rect"][3]
        else:
            cur.append(item)
            cur_y1 = max(cur_y1, item["rect"][3])
    y_groups.append(cur)

    if len(y_groups) > 1:
        result = []
        for grp in y_groups:
            result.extend(xy_cut_sort(grp, min_x_gap, min_y_gap, depth + 1))
        return result

    return sorted(items, key=lambda it: (round(it["rect"][1], 1), round(it["rect"][0], 1)))


def is_running_furniture(line, pw, ph, median_size):
    x0, y0, x1, y1 = line["rect"]
    txt = line["plain"].strip()
    if not txt:
        return True
    near_top = y1 <= ph * 0.068
    near_bottom = y0 >= ph * 0.932
    if not (near_top or near_bottom):
        return False
    if re.fullmatch(r"[-–—|\s]*\d{1,4}[-–—|\s]*", txt):
        return True
    if line["size"] <= median_size * 1.08 and len(txt) <= 115:
        if near_top and (re.search(r"\b\d{1,4}\b", txt) or "IEEE" in txt or "VOL" in txt.upper()):
            return True
        if near_bottom and ("©" in txt or "IEEE" in txt or "Authorized licensed" in txt or re.fullmatch(r"\d{1,4}", txt)):
            return True
    return False


def join_lines_into_paragraph(lines):
    parts = []
    for ln in lines:
        raw = ln["html"].strip()
        plain = ln["plain"].strip()
        if not raw:
            continue
        if not parts:
            parts.append((raw, plain))
            continue
        prev_raw, prev_plain = parts[-1]
        if prev_plain.endswith("-") and plain[:1].islower():
            prefix_word = re.search(r"([A-Za-z]+)-$", prev_plain)
            keep_hyphen = bool(prefix_word and prefix_word.group(1).lower() in HYPHEN_KEEP_PREFIXES)
            if keep_hyphen:
                parts[-1] = (prev_raw + raw, prev_plain + plain)
            else:
                parts[-1] = (re.sub(r"-\s*$", "", prev_raw) + raw, prev_plain[:-1] + plain)
        elif CJK_RE.search(prev_plain[-1:]) and CJK_RE.search(plain[:1]):
            parts[-1] = (prev_raw + raw, prev_plain + plain)
        else:
            parts[-1] = (prev_raw + " " + raw, prev_plain + " " + plain)
    return parts[0][0] if parts else ""


class HybridReflowEngine:
    def __init__(self, pdf_path):
        import fitz

        self.pdf_path = str(pdf_path)
        self.doc = fitz.open(self.pdf_path)
        self.decoder = PdfFontDecoder(self.doc)
        self.layout_model, self.model_error = self._load_onnx_model()

    @staticmethod
    def _load_onnx_model():
        try:
            import ast
            import onnx
            import onnxruntime
            from pdf2zh.doclayout import OnnxModel

            candidates = [
                RUNTIME_ROOT / "babeldoc-cache" / "models" / "doclayout_yolo_docstructbench_imgsz1024.onnx",
            ]
            model_path = next((str(p) for p in candidates if p.exists()), None)
            if not model_path:
                from babeldoc.assets.assets import get_doclayout_onnx_model_path
                model_path = str(get_doclayout_onnx_model_path())

            proto = onnx.load(model_path, load_external_data=False)
            meta = {d.key: d.value for d in proto.metadata_props}
            stride = ast.literal_eval(meta["stride"])
            names = ast.literal_eval(meta["names"])
            del proto

            opts = onnxruntime.SessionOptions()
            opts.log_severity_level = 3
            opts.graph_optimization_level = onnxruntime.GraphOptimizationLevel.ORT_ENABLE_EXTENDED
            instance = object.__new__(OnnxModel)
            instance.model_path = model_path
            instance._stride = stride
            instance._names = names
            instance.model = onnxruntime.InferenceSession(model_path, opts, providers=["CPUExecutionProvider"])
            return instance, ""
        except Exception as exc:
            print(f"[DoNote-Reflow] ONNX DocLayout model unavailable, degrading to text-only reflow: {exc}", file=sys.stderr)
            return None, str(exc)[:240]

    def close(self):
        try:
            self.doc.close()
        except Exception:
            pass

    def _extract_lines(self, page):
        import fitz

        self.decoder.register_page(page)
        pw = float(page.rect.width) or 1.0
        ph = float(page.rect.height) or 1.0
        rot = int(page.rotation or 0) % 360
        rot_mat = page.rotation_matrix
        raw_dict = page.get_text("dict")
        lines = []
        sizes = []

        raw_spans = []
        for block in raw_dict.get("blocks", ()):
            if block.get("type") != 0:
                continue
            for ln in block.get("lines", ()):
                dir_vec = ln.get("dir", (1.0, 0.0))
                if rot:
                    p0 = fitz.Point(0.0, 0.0) * rot_mat
                    p1 = fitz.Point(float(dir_vec[0]), float(dir_vec[1])) * rot_mat
                    dx, dy = p1.x - p0.x, p1.y - p0.y
                else:
                    dx, dy = float(dir_vec[0]), float(dir_vec[1])
                if abs(dy) > 0.35 and abs(dy) > abs(dx) * 0.5:
                    continue
                for sp in ln.get("spans", ()):
                    txt = sp.get("text", "")
                    if not txt:
                        continue
                    srect = fitz.Rect(sp.get("bbox", ln.get("bbox", (0.0, 0.0, 0.0, 0.0))))
                    vrect = (srect * rot_mat).normalize() if rot else srect
                    if vrect.x1 <= vrect.x0 or vrect.y1 <= vrect.y0:
                        continue
                    pt = fitz.Point(float(sp["origin"][0]), float(sp["origin"][1]))
                    origin_y = (pt * rot_mat).y if rot else pt.y
                    raw_spans.append({
                        "text": txt,
                        "font": sp.get("font", ""),
                        "flags": int(sp.get("flags", 0)),
                        "size": float(sp.get("size") or 10.0),
                        "origin_y": float(origin_y),
                        "rect": [float(vrect.x0), float(vrect.y0), float(vrect.x1), float(vrect.y1)],
                    })

        # Cluster spans into physical lines by vertical proximity and column continuity
        raw_spans.sort(key=lambda s: (round(0.5 * (s["rect"][1] + s["rect"][3]), 1), s["rect"][0]))
        span_rows = []
        for sp in raw_spans:
            cy = 0.5 * (sp["rect"][1] + sp["rect"][3])
            placed = False
            for row in reversed(span_rows[-8:]):
                tol = max(row["max_size"], sp["size"]) * 0.52
                if abs(cy - row["cy"]) <= tol:
                    row["spans"].append(sp)
                    if sp["text"].strip() and sp["size"] >= row["max_size"] * 0.85:
                        n = row["weight"]
                        row["cy"] = (row["cy"] * n + cy) / (n + 1)
                        row["weight"] = n + 1
                    row["max_size"] = max(row["max_size"], sp["size"])
                    placed = True
                    break
            if not placed:
                span_rows.append({"cy": cy, "max_size": sp["size"], "weight": 1, "spans": [sp]})

        clustered_lines = []
        for row in span_rows:
            col_gap = max(8.2, row["max_size"] * 0.92)
            ordered_sp = sorted(row["spans"], key=lambda s: s["rect"][0])
            seg = [ordered_sp[0]]
            seg_x1 = ordered_sp[0]["rect"][2]
            for sp in ordered_sp[1:]:
                if sp["rect"][0] - seg_x1 > col_gap:
                    clustered_lines.append(seg)
                    seg = [sp]
                    seg_x1 = sp["rect"][2]
                else:
                    seg.append(sp)
                    seg_x1 = max(seg_x1, sp["rect"][2])
            clustered_lines.append(seg)

        for spans in clustered_lines:
            span_sizes = [sp["size"] for sp in spans if sp["text"].strip()]
            if not span_sizes:
                continue
            base_size = max(span_sizes)
            base_spans = [sp for sp in spans if sp["size"] >= base_size * 0.85 and sp["text"].strip()]
            base_y = sum(sp["origin_y"] for sp in (base_spans or spans)) / len(base_spans or spans)

            html_parts = []
            plain_parts = []
            corrupt_total = 0
            bold_chars = 0
            alpha_chars = 0
            prev_x1 = None

            for sp in spans:
                raw_txt = sp["text"]
                sp_size = sp["size"]
                dy_base = sp["origin_y"] - base_y
                is_sup = sp_size <= base_size * 0.82 and dy_base < -base_size * 0.12
                is_sub = sp_size <= base_size * 0.82 and dy_base > base_size * 0.10

                decoded, corrupt = self.decoder.decode_span(sp["font"], raw_txt, is_superscript=is_sup)
                corrupt_total += corrupt
                if not decoded:
                    continue
                if (
                    prev_x1 is not None
                    and sp["rect"][0] - prev_x1 > base_size * 0.18
                    and not (plain_parts and plain_parts[-1].endswith(" "))
                    and not decoded.startswith(" ")
                    and not is_sup
                    and not is_sub
                ):
                    plain_parts.append(" ")
                    html_parts.append(" ")
                prev_x1 = max(prev_x1 or sp["rect"][2], sp["rect"][2])
                plain_parts.append(decoded)
                font_lower = sp["font"].lower()
                is_bold = bool(sp["flags"] & 16) or "bold" in font_lower or font_lower.endswith("-b")
                stripped = decoded.strip()
                alpha_chars += len(stripped)
                if is_bold:
                    bold_chars += len(stripped)

                safe_txt = escape_markdown_safe(decoded)
                if is_sup and stripped:
                    html_parts.append(f"<sup>{safe_txt}</sup>")
                elif is_sub and stripped:
                    html_parts.append(f"<sub>{safe_txt}</sub>")
                else:
                    html_parts.append(safe_txt)

            plain = re.sub(r"[ \t]+", " ", "".join(plain_parts)).strip()
            rendered = re.sub(r"[ \t]+", " ", "".join(html_parts)).strip()
            if not plain and corrupt_total == 0:
                continue
            lx0 = min(sp["rect"][0] for sp in spans)
            ly0 = min(sp["rect"][1] for sp in spans)
            lx1 = max(sp["rect"][2] for sp in spans)
            ly1 = max(sp["rect"][3] for sp in spans)
            sizes.append(base_size)
            lines.append({
                "rect": [lx0, ly0, lx1, ly1],
                "size": base_size,
                "bold": alpha_chars > 0 and (bold_chars / alpha_chars) >= 0.65,
                "plain": plain,
                "html": rendered,
                "corrupt": corrupt_total,
            })

        sizes.sort()
        median_size = sizes[len(sizes) // 2] if sizes else 10.0
        kept = [ln for ln in lines if not is_running_furniture(ln, pw, ph, median_size)]
        return kept, median_size

    def _predict_yolo_regions(self, page):
        if self.layout_model is None:
            return []
        import numpy as np

        pw = float(page.rect.width) or 1.0
        ph = float(page.rect.height) or 1.0
        scale = min(1.5, 1280.0 / max(pw, ph, 1.0))
        pix = page.get_pixmap(matrix=(scale, 0, 0, scale, 0, 0), alpha=False)
        image = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3)[:, :, ::-1]
        pred = self.layout_model.predict(image, imgsz=1024)[0]
        regions = []
        for box in pred.boxes:
            conf = float(box.conf)
            label = pred.names[int(box.cls)]
            if conf < 0.26:
                continue
            x0, y0, x1, y1 = [float(v) / scale for v in box.xyxy.squeeze()]
            x0, y0 = max(0.0, x0), max(0.0, y0)
            x1, y1 = min(pw, x1), min(ph, y1)
            if x1 - x0 < 3.0 or y1 - y0 < 3.0:
                continue
            regions.append({"label": label, "conf": conf, "rect": [x0, y0, x1, y1]})
        return self._dedupe_regions(regions)

    @staticmethod
    def _dedupe_regions(regions):
        kept = []
        for reg in sorted(regions, key=lambda r: r["conf"], reverse=True):
            if not any(intersection_ratio(reg["rect"], prev["rect"]) > 0.82 and reg["label"] == prev["label"] for prev in kept):
                kept.append(reg)
        return kept

    def _lines_to_text_blocks(self, lines, median_size, force_heading=False, force_caption=False):
        if not lines:
            return []
        if force_caption:
            return [{"type": "caption", "level": 3, "text": join_lines_into_paragraph(lines), "rect": self._union_rect(lines)}]
        if force_heading:
            avg_size = sum(l["size"] for l in lines) / len(lines)
            level = 2 if avg_size >= median_size * 1.45 else 3
            return [{"type": "heading", "level": level, "text": join_lines_into_paragraph(lines), "rect": self._union_rect(lines)}]

        bullet_re = re.compile(r"^(?:[•▪▫○●❖➢➔→✓✗✦◆❍❑❒♦⇨☒☑]\s*|\(\d{1,2}\)\s+|\[\d{1,3}\]\s+|\d{1,2}\.\s+)")
        blocks = []
        cur_lines = []
        cur_kind = "para"

        def flush():
            if not cur_lines:
                return
            rect = self._union_rect(cur_lines)
            if cur_kind == "list":
                items = []
                for ln in cur_lines:
                    cleaned = re.sub(r"^[•▪▫○●❖➢➔→✓✗✦◆❍❑❒♦⇨☒☑]\s*", "", ln["html"]).strip()
                    if items and not bullet_re.match(ln["plain"]):
                        items[-1] += " " + cleaned
                    else:
                        items.append("- " + cleaned if not re.match(r"^(?:\d{1,2}\.|[-*])\s", cleaned) else cleaned)
                blocks.append({"type": "list", "level": 3, "text": "\n".join(items), "rect": rect})
            else:
                blocks.append({"type": "para", "level": 3, "text": join_lines_into_paragraph(cur_lines), "rect": rect})

        for ln in lines:
            is_heading = (
                ln["size"] >= median_size * 1.24
                and len(ln["plain"]) <= 120
                and not ln["plain"].endswith((".", ",", ";"))
                and not bullet_re.match(ln["plain"])
            ) or (
                ln["bold"]
                and len(ln["plain"]) <= 95
                and re.match(r"^(?:[IVXLC]+\.|[A-Z]\.|\d+(?:\.\d+)*\b)", ln["plain"])
            )
            if is_heading:
                flush()
                cur_lines = []
                level = 2 if ln["size"] >= median_size * 1.48 else 3
                blocks.append({"type": "heading", "level": level, "text": ln["html"], "rect": list(ln["rect"])})
                continue

            is_bullet = bool(bullet_re.match(ln["plain"]))
            if not cur_lines:
                cur_kind = "list" if is_bullet else "para"
                cur_lines = [ln]
                continue

            prev = cur_lines[-1]
            v_gap = ln["rect"][1] - prev["rect"][3]
            indent_shift = ln["rect"][0] - prev["rect"][0]
            col_jump = v_gap < -median_size * 0.6 or (
                abs(ln["rect"][0] - prev["rect"][0]) > max(48.0, median_size * 5.0)
                and horizontal_overlap_ratio(ln["rect"], prev["rect"]) < 0.3
            )
            para_break = (
                v_gap > median_size * 0.95
                or col_jump
                or (cur_kind == "para" and is_bullet)
                or (cur_kind == "para" and indent_shift > median_size * 0.9 and prev["plain"].endswith((".", "!", "?", "。", "！", "？")))
            )
            if para_break:
                flush()
                cur_kind = "list" if is_bullet else "para"
                cur_lines = [ln]
            else:
                cur_lines.append(ln)

        flush()
        return [b for b in blocks if b.get("text", "").strip()]

    @staticmethod
    def _union_rect(lines):
        return [
            min(l["rect"][0] for l in lines),
            min(l["rect"][1] for l in lines),
            max(l["rect"][2] for l in lines),
            max(l["rect"][3] for l in lines),
        ]

    def parse_page(self, page_number):
        page = self.doc[page_number - 1]
        pw = float(page.rect.width) or 1.0
        ph = float(page.rect.height) or 1.0

        lines, median_size = self._extract_lines(page)
        regions = self._predict_yolo_regions(page)

        if not lines and not regions and not page.get_images() and not page.get_drawings():
            return {"page": page_number, "blocks": [], "blank": True}

        abandon_rects = [r["rect"] for r in regions if r["label"] == "abandon"]
        lines = [ln for ln in lines if not any(intersection_ratio(ln["rect"], ab) >= 0.55 for ab in abandon_rects)]

        formula_regs = [dict(r) for r in regions if r["label"] == "isolate_formula"]
        for fcap in (r for r in regions if r["label"] == "formula_caption"):
            best = max(formula_regs, key=lambda fr: vertical_overlap_ratio(fr["rect"], fcap["rect"]), default=None)
            if best and vertical_overlap_ratio(best["rect"], fcap["rect"]) >= 0.30:
                r, c = best["rect"], fcap["rect"]
                best["rect"] = [min(r[0], c[0]), min(r[1], c[1]), max(r[2], c[2]), max(r[3], c[3])]

        visual_regs = [{"kind": "equation", "rect": list(fr["rect"]), "captions": [], "footnotes": []} for fr in formula_regs]
        for r in regions:
            if r["label"] in ("figure", "table"):
                if box_area(r["rect"]) >= 0.90 * pw * ph and len(lines) >= 3:
                    continue
                visual_regs.append({"kind": "table" if r["label"] == "table" else "figure", "rect": list(r["rect"]), "captions": [], "footnotes": []})

        orphan_caption_regs = []
        for r in regions:
            if r["label"] not in ("figure_caption", "table_caption", "table_footnote"):
                continue
            want_kind = "table" if r["label"].startswith("table") else "figure"
            candidates = [
                v for v in visual_regs
                if v["kind"] == want_kind and (horizontal_overlap_ratio(r["rect"], v["rect"]) >= 0.20 or vertical_overlap_ratio(r["rect"], v["rect"]) >= 0.25)
            ]
            if not candidates:
                candidates = [v for v in visual_regs if v["kind"] != "equation" and horizontal_overlap_ratio(r["rect"], v["rect"]) >= 0.25]

            def dist_to_visual(v):
                vr, cr = v["rect"], r["rect"]
                return cr[1] - vr[3] if cr[1] >= vr[3] else (vr[1] - cr[3] if vr[1] >= cr[3] else 0.0)

            nearest = min(candidates, key=dist_to_visual, default=None)
            if nearest and dist_to_visual(nearest) <= ph * 0.14:
                (nearest["footnotes"] if r["label"].endswith("footnote") else nearest["captions"]).append(r["rect"])
            else:
                orphan_caption_regs.append(r["rect"])

        used_line_ids = set()
        assembled = []

        for vis in visual_regs:
            vr = vis["rect"]
            hit_lines = []
            for idx, ln in enumerate(lines):
                if intersection_ratio(ln["rect"], vr) >= 0.35:
                    used_line_ids.add(idx)
                    hit_lines.append(ln)
                    if vis["kind"] == "equation":
                        vr[:] = [min(vr[0], ln["rect"][0]), min(vr[1], ln["rect"][1]), max(vr[2], ln["rect"][2]), max(vr[3], ln["rect"][3])]
            mid_x = pw * 0.5
            if (vr[0] > pw * 0.42 and vr[2] > pw * 0.72) or (hit_lines and all(ln["rect"][0] >= mid_x for ln in hit_lines)):
                if vr[0] < mid_x:
                    vr[0] = max(vr[0], mid_x + 2.0)
            elif (vr[2] < pw * 0.58 and vr[0] < pw * 0.28) or (hit_lines and all(ln["rect"][2] <= mid_x for ln in hit_lines)):
                if vr[2] > mid_x:
                    vr[2] = min(vr[2], mid_x - 2.0)

            cap_lines, fn_lines, cap_above = [], [], False
            for crect in vis["captions"]:
                matched = [i for i in range(len(lines)) if i not in used_line_ids and intersection_ratio(lines[i]["rect"], crect) >= 0.40]
                used_line_ids.update(matched)
                cap_lines.extend(lines[i] for i in matched)
                if crect[3] <= vr[1] + 6.0:
                    cap_above = True
            for frect in vis["footnotes"]:
                matched = [i for i in range(len(lines)) if i not in used_line_ids and intersection_ratio(lines[i]["rect"], frect) >= 0.40]
                used_line_ids.update(matched)
                fn_lines.extend(lines[i] for i in matched)

            cap_parts = []
            if cap_lines:
                cap_parts.append(join_lines_into_paragraph(sorted(cap_lines, key=lambda l: (l["rect"][1], l["rect"][0]))))
            if fn_lines:
                cap_parts.append(join_lines_into_paragraph(sorted(fn_lines, key=lambda l: (l["rect"][1], l["rect"][0]))))
            caption_text = "\n".join(p for p in cap_parts if p).strip()

            norm_box = clamp_norm_bbox(vr, pw, ph, pad_pt=3.2 if vis["kind"] == "equation" else 2.0)
            if norm_box:
                assembled.append({
                    "type": "image",
                    "visualKind": vis["kind"],
                    "level": 3,
                    "text": caption_text if vis["kind"] != "equation" else "",
                    "bbox": norm_box,
                    "captionAbove": bool(cap_above and not fn_lines),
                    "rect": vr,
                })

        title_rects = [r["rect"] for r in regions if r["label"] == "title"]
        remaining_lines = []
        for idx, ln in enumerate(lines):
            if idx in used_line_ids or not ln["plain"]:
                continue
            item = dict(ln)
            item["yolo_title"] = any(intersection_ratio(ln["rect"], tr) >= 0.45 for tr in title_rects)
            item["yolo_caption"] = any(intersection_ratio(ln["rect"], cr) >= 0.45 for cr in orphan_caption_regs)
            remaining_lines.append(item)

        if remaining_lines:
            ordered_lines = xy_cut_sort(remaining_lines, min_x_gap=max(6.0, pw * 0.012), min_y_gap=2.0)
            chunk = []
            chunk_mode = "body"

            def flush_chunk():
                if not chunk:
                    return
                assembled.extend(
                    self._lines_to_text_blocks(
                        chunk,
                        median_size,
                        force_heading=(chunk_mode == "title"),
                        force_caption=(chunk_mode == "caption"),
                    )
                )

            for ln in ordered_lines:
                if ln["corrupt"] >= 3 and (ln["rect"][3] - ln["rect"][1]) <= ph * 0.12:
                    flush_chunk()
                    chunk = []
                    eq_box = clamp_norm_bbox(ln["rect"], pw, ph, pad_pt=3.0)
                    if eq_box:
                        assembled.append({"type": "image", "visualKind": "equation", "level": 3, "text": "", "bbox": eq_box, "captionAbove": False, "rect": list(ln["rect"])})
                    continue
                mode = "title" if ln["yolo_title"] else ("caption" if ln["yolo_caption"] else "body")
                new_section_heading = mode == "title" and bool(re.match(r"^(?:[IVXLC]+\.|[A-Z]\.|\d+(?:\.\d+)+\b)", ln["plain"]))
                if chunk and (
                    mode != chunk_mode
                    or new_section_heading
                    or (mode != "body" and (ln["rect"][1] - chunk[-1]["rect"][3] > median_size * 0.9 or horizontal_overlap_ratio(ln["rect"], chunk[-1]["rect"]) < 0.25))
                ):
                    flush_chunk()
                    chunk = []
                chunk_mode = mode
                chunk.append(ln)
            flush_chunk()

        if not assembled and (page.get_images() or page.get_drawings()):
            assembled.append({
                "type": "image", "visualKind": "figure", "level": 3, "text": "",
                "bbox": [0.02, 0.02, 0.98, 0.98], "captionAbove": False, "rect": [0.0, 0.0, pw, ph],
            })

        ordered = xy_cut_sort(assembled, min_x_gap=max(6.0, pw * 0.012), min_y_gap=2.0)
        for item in ordered:
            item.pop("rect", None)
        return {"page": page_number, "blocks": ordered}

    def parse_range(self, start_page, end_page, tier, cancel_file=""):
        if tier not in ("flash", "basic", "standard", "advanced"):
            raise ValueError("排版解析档位无效。")
        start_page, end_page = int(start_page), int(end_page)
        total = len(self.doc)
        if start_page < 1 or end_page < start_page or end_page - start_page > 20:
            raise ValueError("排版页码范围无效。")
        if start_page > total:
            raise ValueError("页码超出 PDF 范围。")
        end_page = min(end_page, total)
        cancel_path = Path(cancel_file) if cancel_file else None
        parsed_pages = []
        for p in range(start_page, end_page + 1):
            if cancel_path is not None and cancel_path.exists():
                return {"type": "mineru-reflow-result", "cancelled": True, "pages": []}
            parsed_pages.append(self.parse_page(p))
        out = {
            "type": "mineru-reflow-result",
            "pages": parsed_pages,
            "tier": tier,
            "source": "HybridLayout" if self.layout_model is not None else "TextFallback",
        }
        if self.layout_model is None:
            out["layoutDegraded"] = True
            out["warning"] = "智能版面模型不可用，已降级为纯文本重排（公式与图表未启用视觉保护）。"
        return out


def parse_pages(pdf, start_page, end_page, tier):
    engine = HybridReflowEngine(pdf)
    try:
        return engine.parse_range(start_page, end_page, tier)
    finally:
        engine.close()


def serve(pdf):
    engine = HybridReflowEngine(pdf)
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                request = json.loads(line)
                result = engine.parse_range(
                    request["start"],
                    request["end"],
                    request.get("tier", "flash"),
                    request.get("cancelFile") or "",
                )
            except Exception as error:
                result = {"type": "mineru-reflow-result", "error": str(error)[:600]}
            emit(result)
    finally:
        engine.close()


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--serve":
        serve(sys.argv[2])
        return
    if len(sys.argv) != 5:
        raise ValueError("排版服务参数无效。")
    emit(parse_pages(*sys.argv[1:5]))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        emit({"type": "mineru-reflow-result", "error": str(error)[:600]})
        sys.exit(1)
