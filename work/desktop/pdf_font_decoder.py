"""
[INPUT]: 读取 PyMuPDF 页面字体交叉引用表、PostScript /Differences 字形数组与原始字符流。
[OUTPUT]: 提供 PdfFontDecoder 与 escape_markdown_safe，将自定义数学/符号字体及私用区码位解码为标准 Unicode。
[POS]: 桌面端 PDF 字体与公式符号解码底层模块，供 mineru-reflow.py 调用以根除智能排版乱码。
[PROTOCOL]: Update this header on change, then check AGENTS.md
"""

import html
import re

GLYPH_TO_UNICODE = {
    "space": " ", "exclam": "!", "quotedbl": '"', "numbersign": "#", "dollar": "$",
    "percent": "%", "ampersand": "&", "quotesingle": "'", "parenleft": "(", "parenright": ")",
    "asterisk": "*", "plus": "+", "comma": ",", "hyphen": "-", "minus": "−", "period": ".",
    "slash": "/", "colon": ":", "semicolon": ";", "less": "<", "equal": "=", "greater": ">",
    "question": "?", "bracketleft": "[", "backslash": "\\", "bracketright": "]",
    "braceleft": "{", "bar": "|", "bardbl": "‖", "braceright": "}", "asciitilde": "~",
    "similar": "∼", "similarequal": "≃", "approxequal": "≈", "propersuperset": "⊃",
    "propersubset": "⊂", "reflexsubset": "⊆", "reflexsuperset": "⊇", "element": "∈",
    "notelement": "∉", "intersection": "∩", "union": "∪", "universal": "∀", "existential": "∃",
    "logicaland": "∧", "logicalor": "∨", "logicalnot": "¬", "emptyset": "∅",
    "lessequal": "≤", "leq": "≤", "greaterequal": "≥", "geq": "≥", "notequal": "≠", "neq": "≠",
    "equivalence": "≡", "proportional": "∝", "infinity": "∞", "partialdiff": "∂",
    "gradient": "∇", "nabla": "∇", "plusminus": "±", "minusplus": "∓", "multiply": "×",
    "divide": "÷", "periodcentered": "·", "middot": "·", "bullet": "•", "openbullet": "◦",
    "degree": "°", "minute": "′", "prime": "′", "second": "″", "dprime": "″",
    "micro": "μ", "mu": "μ", "mu1": "μ", "ohm": "Ω", "Omega": "Ω", "Omega1": "Ω",
    "Delta": "Δ", "Delta1": "Δ", "Increment": "Δ", "Gamma": "Γ", "Gamma1": "Γ",
    "Lambda": "Λ", "Lambda1": "Λ", "Phi": "Φ", "Phi1": "Φ", "Pi": "Π", "Pi1": "Π",
    "Psi": "Ψ", "Psi1": "Ψ", "Sigma": "Σ", "Sigma1": "Σ", "Theta": "Θ", "Theta1": "Θ",
    "Upsilon": "Υ", "Upsilon1": "Υ", "Xi": "Ξ", "Xi1": "Ξ",
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε",
    "epsilon1": "ϵ", "zeta": "ζ", "eta": "η", "theta": "θ", "theta1": "ϑ", "vartheta": "ϑ",
    "iota": "ι", "kappa": "κ", "lambda": "λ", "nu": "ν", "xi": "ξ", "omicron": "ο",
    "pi": "π", "pi1": "ϖ", "varpi": "ϖ", "rho": "ρ", "varrho": "ϱ", "sigma": "σ",
    "sigma1": "ς", "varsigma": "ς", "tau": "τ", "upsilon": "υ", "phi": "φ", "phi1": "ϕ",
    "varphi": "ϕ", "chi": "χ", "psi": "ψ", "omega": "ω", "omega1": "ϖ",
    "radical": "√", "radicalbig": "√", "radicalbigg": "√", "radicalBig": "√", "radicalBigg": "√",
    "summation": "∑", "summationtext": "∑", "summationdisplay": "∑",
    "product": "∏", "producttext": "∏", "productdisplay": "∏",
    "integral": "∫", "integraltext": "∫", "integraldisplay": "∫",
    "contintegral": "∮", "arrowright": "→", "arrowleft": "←", "arrowup": "↑", "arrowdown": "↓",
    "arrowboth": "↔", "arrowdblright": "⇒", "arrowdblleft": "⇐", "arrowdblboth": "⇔",
    "circlecopyrt": "©", "copyright": "©", "registered": "®", "trademark": "™",
    "ellipsis": "…", "endash": "–", "emdash": "—", "fi": "fi", "fl": "fl", "ff": "ff",
    "ffi": "ffi", "ffl": "ffl", "dotlessi": "ı", "perthousand": "‰",
    "weierstrass": "℘", "Rfraktur": "ℜ", "Ifraktur": "ℑ", "aleph": "ℵ",
    "club": "♣", "diamond": "♦", "heart": "♥", "spade": "♠", "circlemultiply": "⊗", "circleplus": "⊕",
    "perpendicular": "⊥", "angle": "∠", "therefore": "∴",
}

WINGDINGS_PUA = {
    0xF020: " ", 0xF02A: "✦ ", 0xF034: "◆ ", 0xF06C: "● ", 0xF06D: "❍ ",
    0xF06E: "▪ ", 0xF06F: "○ ", 0xF070: "▫ ", 0xF071: "❑ ", 0xF072: "❒ ",
    0xF075: "❖ ", 0xF076: "❖ ", 0xF077: "♦ ", 0xF09F: "• ", 0xF0A7: "▪ ",
    0xF0A8: "○ ", 0xF0B2: "❖ ", 0xF0B7: "• ", 0xF0D8: "➢ ", 0xF0DC: "➔ ",
    0xF0DF: "← ", 0xF0E0: "→ ", 0xF0E1: "↑ ", 0xF0E2: "↓ ", 0xF0E8: "➔ ",
    0xF0EF: "⇨ ", 0xF0F0: "⇨ ", 0xF0FB: "✗ ", 0xF0FC: "✓ ", 0xF0FD: "☒ ", 0xF0FE: "☑ ",
}

SYMBOL_PUA = {
    0xF020: " ", 0xF022: "∀", 0xF024: "∃", 0xF027: "∋", 0xF02A: "∗", 0xF02B: "+",
    0xF02C: ",", 0xF02D: "−", 0xF02E: ".", 0xF02F: "/", 0xF03C: "<", 0xF03D: "=",
    0xF03E: ">", 0xF040: "≅", 0xF044: "Δ", 0xF046: "Φ", 0xF047: "Γ", 0xF04C: "Λ",
    0xF050: "Π", 0xF051: "Θ", 0xF053: "Σ", 0xF057: "Ω", 0xF058: "Ξ", 0xF059: "Ψ",
    0xF061: "α", 0xF062: "β", 0xF063: "χ", 0xF064: "δ", 0xF065: "ε", 0xF066: "φ",
    0xF067: "γ", 0xF068: "η", 0xF069: "ι", 0xF06A: "ϕ", 0xF06B: "κ", 0xF06C: "λ",
    0xF06D: "μ", 0xF06E: "ν", 0xF06F: "ο", 0xF070: "π", 0xF071: "θ", 0xF072: "ρ",
    0xF073: "σ", 0xF074: "τ", 0xF075: "υ", 0xF076: "ϖ", 0xF077: "ω", 0xF078: "ξ",
    0xF079: "ψ", 0xF07A: "ζ", 0xF0A3: "≤", 0xF0A5: "∞", 0xF0AB: "↔", 0xF0AC: "←",
    0xF0AD: "↑", 0xF0AE: "→", 0xF0AF: "↓", 0xF0B0: "°", 0xF0B1: "±", 0xF0B2: "″",
    0xF0B3: "≥", 0xF0B4: "×", 0xF0B5: "∝", 0xF0B6: "∂", 0xF0B7: "•", 0xF0B8: "÷",
    0xF0B9: "≠", 0xF0BA: "≡", 0xF0BB: "≈", 0xF0BC: "…", 0xF0C4: "⊗", 0xF0C5: "⊕",
    0xF0C6: "∅", 0xF0C7: "∩", 0xF0C8: "∪", 0xF0CE: "∈", 0xF0CF: "∉", 0xF0D1: "∇",
    0xF0D5: "∏", 0xF0D6: "√", 0xF0D7: "⋅", 0xF0DB: "⇔", 0xF0DC: "⇐", 0xF0DE: "⇒",
    0xF0E5: "∑", 0xF0F2: "∫",
}

ADV_3B2_MAPS = {
    "advp4c4e51": {":": ".", ";": ","},
    "advp4c4e74": {"ð": "(", "Þ": ")", "¼": "=", "\x03": "×", "\x02": "·", "ﬃ": "−", "þ": "+", "½": "[", "¾": "]"},
    "advp4c4e46": {"\x02": "√", "ﬃ": "−", "Z": "∫"},
    "advpsmp10": {
        "a": "α", "b": "β", "c": "γ", "d": "δ", "e": "ε", "f": "ζ", "g": "η", "h": "θ",
        "i": "ι", "j": "ϑ", "k": "λ", "l": "μ", "m": "ν", "n": "ξ", "p": "π", "q": "ρ",
        "r": "σ", "s": "τ", "u": "φ", "v": "ψ", "w": "ω", "/": "φ",
        "D": "Δ", "F": "Φ", "G": "Γ", "K": "Λ", "P": "Π", "Q": "Θ", "S": "Σ", "W": "Ω",
    },
    "advpsmp13": {"l": "μ", "W": "Ω", "p": "π", "d": "δ", "m": "μ"},
}

LIGATURE_MAP = str.maketrans({"\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl"})
DIFF_BLOCK_RE = re.compile(r"/Differences\s*\[(.*?)\]", re.S)
DIFF_TOKEN_RE = re.compile(r"(\d+)|/([A-Za-z0-9_.+-]+)")
ENC_REF_RE = re.compile(r"/Encoding\s+(\d+)\s+0\s+R")


def escape_markdown_safe(text):
    escaped = html.escape(text, quote=False)
    return escaped.replace("$", "&#36;")


def resolve_glyph_name(name):
    if not name or name == ".notdef":
        return None
    if name in GLYPH_TO_UNICODE:
        return GLYPH_TO_UNICODE[name]
    base = re.sub(r"(?:big+|Big+|display|text|alt|\d+)$", "", name)
    if base in GLYPH_TO_UNICODE:
        return GLYPH_TO_UNICODE[base]
    for prefix, ch in (
        ("parenleft", "("), ("parenright", ")"), ("bracketleft", "["), ("bracketright", "]"),
        ("braceleft", "{"), ("braceright", "}"), ("floorleft", "⌊"), ("floorright", "⌋"),
        ("ceilingleft", "⌈"), ("ceilingright", "⌉"), ("angleleft", "⟨"), ("angleright", "⟩"),
        ("radical", "√"), ("summation", "∑"), ("integral", "∫"), ("product", "∏"),
    ):
        if name.startswith(prefix):
            return ch
    if re.fullmatch(r"uni[0-9A-Fa-f]{4}", name):
        return chr(int(name[3:], 16))
    if re.fullmatch(r"u[0-9A-Fa-f]{4,6}", name):
        return chr(int(name[1:], 16))
    if len(name) == 1 and name.isprintable():
        return name
    return None


class PdfFontDecoder:
    def __init__(self, doc):
        self.doc = doc
        self._xref_done = set()
        self.font_diffs = {}

    def register_page(self, page):
        for entry in page.get_fonts(full=True):
            xref, _, _, basefont, _, _, _ = entry
            if xref in self._xref_done:
                continue
            self._xref_done.add(xref)
            clean_name = basefont.split("+")[-1]
            diff_map = self._parse_differences(xref)
            if diff_map:
                existing = self.font_diffs.setdefault(clean_name, {})
                for k, v in diff_map.items():
                    existing.setdefault(k, v)

    def _parse_differences(self, xref):
        try:
            obj = self.doc.xref_object(xref, compressed=False)
        except Exception:
            return {}
        enc_str = obj
        ref_match = ENC_REF_RE.search(obj)
        if ref_match:
            try:
                enc_str = self.doc.xref_object(int(ref_match.group(1)), compressed=False)
            except Exception:
                pass
        diff_match = DIFF_BLOCK_RE.search(enc_str)
        if not diff_match:
            return {}
        mapping = {}
        code = 0
        for num_tok, glyph_tok in DIFF_TOKEN_RE.findall(diff_match.group(1)):
            if num_tok:
                code = int(num_tok)
            elif glyph_tok:
                uni = resolve_glyph_name(glyph_tok)
                if uni is not None:
                    mapping[code] = uni
                code += 1
        return mapping

    def decode_span(self, font_name, raw_text, is_superscript=False):
        clean_font = (font_name or "").split("+")[-1]
        lower_font = clean_font.lower()
        diff_map = self.font_diffs.get(clean_font)
        adv_key = next((k for k in ADV_3B2_MAPS if lower_font.startswith(k)), None)
        adv_map = ADV_3B2_MAPS.get(adv_key)
        is_symbol = "symbol" in lower_font
        is_dingbat = any(k in lower_font for k in ("wingdings", "webdings", "dingbats", "zapf"))

        out = []
        corrupt_count = 0
        for ch in raw_text:
            cp = ord(ch)
            if adv_map is not None:
                if adv_key == "advp4c4e74" and is_superscript and ch in ("0", "\x02", "·"):
                    out.append("′" if ch == "0" else "°")
                    continue
                if ch in adv_map:
                    out.append(adv_map[ch])
                    continue
            if diff_map and cp in diff_map and (cp < 32 or cp >= 127 or not ch.isalnum()):
                out.append(diff_map[cp])
                continue
            if 0xF000 <= cp <= 0xF0FF:
                if is_symbol and cp in SYMBOL_PUA:
                    out.append(SYMBOL_PUA[cp])
                elif is_dingbat and cp in WINGDINGS_PUA:
                    out.append(WINGDINGS_PUA[cp])
                elif cp in WINGDINGS_PUA:
                    out.append(WINGDINGS_PUA[cp])
                elif cp in SYMBOL_PUA:
                    out.append(SYMBOL_PUA[cp])
                else:
                    corrupt_count += 1
                continue
            if 0xE000 <= cp <= 0xF8FF:
                corrupt_count += 1
                continue
            if cp < 32 and ch not in ("\t", "\n", "\r"):
                if diff_map and cp in diff_map:
                    out.append(diff_map[cp])
                else:
                    corrupt_count += 1
                continue
            out.append(ch)
        decoded = "".join(out)
        if not adv_map:
            decoded = decoded.translate(LIGATURE_MAP)
        return decoded, corrupt_count
