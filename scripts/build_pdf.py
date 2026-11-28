"""Builds reports/project-explanation/EduSphere_Complete_Project_Explanation.pdf from the Markdown source.
   python scripts/build_pdf.py
Placeholders {{...}} are filled from the REAL test output in reports/testing/*.txt (nothing is typed in by hand).
"""
import datetime
import os
import re
import pathlib
import sys

import matplotlib
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, Frame, Image, KeepTogether, NextPageTemplate, PageBreak, PageTemplate,
                                Paragraph, Preformatted, Spacer, Table, TableStyle)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "reports/project-explanation/EduSphere_Complete_Project_Explanation.md"
OUT = ROOT / "reports/project-explanation/EduSphere_Complete_Project_Explanation.pdf"
FONTS = pathlib.Path(matplotlib.__file__).parent / "mpl-data/fonts/ttf"
pdfmetrics.registerFont(TTFont("Body", str(FONTS / "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont("Body-Bold", str(FONTS / "DejaVuSans-Bold.ttf")))
pdfmetrics.registerFont(TTFont("Mono", str(FONTS / "DejaVuSansMono.ttf")))
pdfmetrics.registerFont(TTFont("Mono-Bold", str(FONTS / "DejaVuSansMono-Bold.ttf")))
pdfmetrics.registerFontFamily("Body", normal="Body", bold="Body-Bold", italic="Body", boldItalic="Body-Bold")
pdfmetrics.registerFontFamily("Mono", normal="Mono", bold="Mono-Bold", italic="Mono", boldItalic="Mono-Bold")

BRAND, INK, MUTED = colors.HexColor("#1d44b8"), colors.HexColor("#0f172a"), colors.HexColor("#475569")
S = {
    "body": ParagraphStyle("body", fontName="Body", fontSize=9.3, leading=13.2, textColor=INK, spaceAfter=5),
    "h1": ParagraphStyle("h1", fontName="Body-Bold", fontSize=17, leading=21, textColor=BRAND, spaceBefore=14, spaceAfter=8),
    "toch": ParagraphStyle("toch", fontName="Body-Bold", fontSize=17, leading=21, textColor=BRAND, spaceBefore=6, spaceAfter=10),
    "h2": ParagraphStyle("h2", fontName="Body-Bold", fontSize=12.2, leading=16, textColor=INK, spaceBefore=9, spaceAfter=4),
    "bullet": ParagraphStyle("bullet", fontName="Body", fontSize=9.3, leading=13, textColor=INK, leftIndent=14, bulletIndent=3, spaceAfter=2.5),
    "quote": ParagraphStyle("quote", fontName="Body", fontSize=9, leading=12.6, textColor=MUTED, leftIndent=10, borderPadding=6, backColor=colors.HexColor("#eef4ff"), spaceAfter=8, spaceBefore=4),
    "cell": ParagraphStyle("cell", fontName="Body", fontSize=7.9, leading=10.2, textColor=INK),
    "cellh": ParagraphStyle("cellh", fontName="Body-Bold", fontSize=7.9, leading=10.2, textColor=colors.white),
    "code": ParagraphStyle("code", fontName="Mono", fontSize=7.4, leading=9.6, textColor=colors.HexColor("#0f172a"), backColor=colors.HexColor("#f1f5f9"), borderPadding=5, spaceBefore=3, spaceAfter=8),
    "caption": ParagraphStyle("caption", fontName="Body", fontSize=7.8, leading=10, textColor=MUTED, alignment=TA_LEFT, spaceAfter=8),
}


# ------------------------------------------------------------------------------ placeholders from real output
def read(name):
    p = ROOT / "reports/testing" / name
    return p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""


def grab(txt, pat, default="n/a"):
    m = re.search(pat, txt)
    return m.group(1).strip() if m else default


api = read("api-vitest.txt")
vals = {
    "date": datetime.date.today().isoformat(),
    "api_tests": grab(api, r"Tests\s+(\d+ passed)"),
    "py_grading": grab(read("python-grading.txt"), r"(\d+ passed)"),
    "py_analytics": grab(read("python-analytics.txt"), r"(\d+ passed)"),
    "web_unit": grab(read("web-unit.txt"), r"Tests\s+(\d+ passed)"),
    "e2e": grab(read("e2e-playwright.txt"), r"(\d+ passed)"),
    "docs_sync": grab(read("openapi-sync.txt"), r"Tests\s+(\d+ passed)"),
    "routes": "88+",
}
try:
    spec = __import__("json").loads((ROOT / "docs/api/openapi.json").read_text(encoding="utf-8"))
    vals["routes"] = str(sum(len(v) for v in spec["paths"].values()))
except Exception:
    pass
by_file = {}
for m in re.finditer(r"tests/([a-z-]+)\.test\.ts", api):
    by_file[m.group(1)] = by_file.get(m.group(1), 0) + 1
rows = ["| Suite | Tool | Result (from reports/testing) |", "|---|---|---|",
        f"| API: auth, courses, progression, assessments, assignments, certificates, integrations, capstone, incidents, authoring, docs-sync | Vitest + Supertest, real PostgreSQL + real FastAPI | {vals['api_tests']} in {len(by_file)} files |",
        f"| Grading utilities (+ benchmark) | pytest | {vals['py_grading']} |",
        f"| FastAPI service (+ benchmark) | pytest + FastAPI TestClient (HTTPX) | {vals['py_analytics']} |",
        f"| Web components & API client | Vitest + React Testing Library | {vals['web_unit']} |",
        f"| End-to-end (real Chromium vs. running stack) | Playwright | {vals['e2e']} |",
        f"| OpenAPI ⇄ route sync | Vitest | {vals['docs_sync']} |"]
vals["testing_table"] = "\n".join(rows)


def fill(text):
    return re.sub(r"\{\{(\w+)\}\}", lambda m: vals.get(m.group(1), m.group(0)), text)


# ------------------------------------------------------------------------------ inline markdown -> reportlab markup
def esc(t):
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def inline(t):
    t = esc(t)
    t = re.sub(r"`([^`]+)`", lambda m: f'<font name="Mono" size="8" color="#b91c1c">{m.group(1)}</font>', t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"(?<![\w*])\*([^*\n]+)\*(?![\w*])", r"<i>\1</i>", t)
    t = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1", t)
    return t


# ------------------------------------------------------------------------------ document with TOC + headers/footers
class Doc(BaseDocTemplate):
    def __init__(self, path, **kw):
        super().__init__(path, pagesize=A4, leftMargin=2 * cm, rightMargin=2 * cm, topMargin=2.2 * cm, bottomMargin=2 * cm,
                         title="EduSphere — Complete Project Explanation", author="EduSphere project", **kw)
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height, id="f")
        self.addPageTemplates([PageTemplate(id="cover", frames=[frame], onPage=lambda c, d: None),
                               PageTemplate(id="body", frames=[frame], onPage=self.decorate)])
        self.bm = 0

    def decorate(self, canv, doc):
        canv.saveState()
        canv.setFont("Body", 7.6); canv.setFillColor(MUTED)
        canv.drawString(2 * cm, A4[1] - 1.3 * cm, "EduSphere — Complete Project Explanation")
        canv.drawRightString(A4[0] - 2 * cm, A4[1] - 1.3 * cm, "Learning Management, Course Authoring & Assessment Platform")
        canv.setStrokeColor(colors.HexColor("#cbd5e1")); canv.line(2 * cm, A4[1] - 1.45 * cm, A4[0] - 2 * cm, A4[1] - 1.45 * cm)
        canv.line(2 * cm, 1.55 * cm, A4[0] - 2 * cm, 1.55 * cm)
        canv.drawString(2 * cm, 1.05 * cm, "Verified / Sandbox / Not-executed labels are used throughout")
        canv.drawRightString(A4[0] - 2 * cm, 1.05 * cm, f"Page {doc.page}")
        canv.restoreState()

    def afterFlowable(self, f):
        if isinstance(f, Paragraph) and f.style.name in ("h1", "h2"):
            level = 0 if f.style.name == "h1" else 1
            text = f.getPlainText()
            key = "bm_" + __import__("hashlib").md5(f"{level}:{text}".encode()).hexdigest()[:12]  # stable across passes so the TOC converges
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(text, key, level=level, closed=False)
            self.notify("TOCEntry", (level, text, self.page, key))


def make_table(lines):
    cells = [[c.strip() for c in l.strip().strip("|").split("|")] for l in lines if not re.match(r"^\s*\|?\s*:?-{2,}", l)]
    ncol = max(len(r) for r in cells)
    cells = [r + [""] * (ncol - len(r)) for r in cells]
    width = A4[0] - 4 * cm
    lens = [max(6, min(48, max(len(re.sub(r"[`*]", "", r[i])) for r in cells))) for i in range(ncol)]
    tot = sum(lens)
    colw = [max(1.5 * cm, width * l / tot) for l in lens]
    sc = width / sum(colw); colw = [w * sc for w in colw]
    data = [[Paragraph(inline(c), S["cellh"] if ri == 0 else S["cell"]) for c in r] for ri, r in enumerate(cells)]
    t = Table(data, colWidths=colw, repeatRows=1, hAlign="LEFT")
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), BRAND), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                           ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f6f8fc")]),
                           ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    return [t, Spacer(1, 7)]


def make_image(alt, rel):
    path = ROOT / rel
    if not path.exists():
        print("MISSING IMAGE:", rel, file=sys.stderr)
        return [Paragraph(f"[missing image: {esc(rel)}]", S["caption"])]
    from PIL import Image as PI
    w, h = PI.open(path).size
    maxw, maxh = A4[0] - 4 * cm, 17.5 * cm
    sc = min(maxw / w, maxh / h)
    img = Image(str(path), width=w * sc, height=h * sc)
    img.hAlign = "LEFT"
    return [KeepTogether([img, Paragraph(esc(alt), S["caption"])])]


def story_from_markdown(md):
    story, lines, i = [], md.splitlines(), 0
    para = []

    def flush():
        nonlocal para
        if para:
            story.append(Paragraph(inline(" ".join(para)), S["body"])); para = []

    first_h1_seen = False
    while i < len(lines):
        ln = lines[i]
        if ln.startswith("```"):
            flush(); i += 1; buf = []
            while i < len(lines) and not lines[i].startswith("```"):
                buf.append(lines[i]); i += 1
            story.append(Preformatted("\n".join(buf), S["code"], maxLineLength=118)); i += 1; continue
        if ln.startswith("# "):  # document title: handled by the cover page
            flush(); i += 1; continue
        if ln.startswith("## "):
            flush()
            if first_h1_seen and ln[3:].split(".")[0].strip() in {"3", "6", "8", "12", "16", "18", "22"}:
                story.append(PageBreak())
            first_h1_seen = True
            story.append(Paragraph(inline(ln[3:]), S["h1"])); i += 1; continue
        if ln.startswith("### "):
            flush(); story.append(Paragraph(inline(ln[4:]), S["h2"])); i += 1; continue
        m = re.match(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$", ln)
        if m:
            flush(); story.extend(make_image(m.group(1), m.group(2))); i += 1; continue
        if ln.lstrip().startswith("|"):
            flush(); buf = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                buf.append(lines[i]); i += 1
            story.extend(make_table(buf)); continue
        if ln.startswith("> "):
            flush(); buf = []
            while i < len(lines) and lines[i].startswith("> "):
                buf.append(lines[i][2:]); i += 1
            story.append(Paragraph(inline(" ".join(buf)), S["quote"])); continue
        m = re.match(r"^(\s*)([*-]|\d+\.)\s+(.*)$", ln)
        if m:
            flush()
            bullet = "•" if m.group(2) in "*-" else m.group(2)
            story.append(Paragraph(inline(m.group(3)), S["bullet"], bulletText=bullet)); i += 1; continue
        if not ln.strip():
            flush(); i += 1; continue
        if re.match(r"^\*[^*].*\*$", ln.strip()) and not para:
            story.append(Paragraph(inline(ln.strip()), S["caption"])); i += 1; continue
        para.append(ln.strip()); i += 1
    flush()
    return story


def cover():
    c = []
    c.append(Spacer(1, 3.2 * cm))
    c.append(Paragraph("PROJECT 05", ParagraphStyle("k", fontName="Body-Bold", fontSize=13, textColor=BRAND, spaceAfter=6)))
    c.append(Paragraph("EduSphere", ParagraphStyle("t", fontName="Body-Bold", fontSize=46, leading=52, textColor=INK, spaceAfter=10)))
    c.append(Paragraph("Learning Management, Course Authoring &amp; Assessment Platform", ParagraphStyle("st", fontName="Body", fontSize=17, leading=22, textColor=MUTED, spaceAfter=24)))
    c.append(Paragraph("Complete Project Explanation", ParagraphStyle("st2", fontName="Body-Bold", fontSize=20, textColor=BRAND, spaceAfter=30)))
    facts = [["What it is", "An LMS where every rule — lesson unlocks, attempt limits, grading, certificates — is enforced on the server and proven by attacker-style tests."],
             ["Technologies", "Next.js 16 · React 19 · TypeScript · Tailwind 4 · TanStack Query · Express 5 · Node 22 · PostgreSQL · FastAPI · Pydantic · pytest · Vitest · Playwright · Docker · GitHub Actions"],
             ["Scope", "15 mandatory assessments + domain capstone; five roles; 36 tables; " + vals["routes"] + " documented API operations"],
             ["Evidence labels", "Verified · Sandbox/Mock · Not executed (Docker, CI, cloud deployment) — Redis is not used"],
             ["Completion date", vals["date"]]]
    t = Table([[Paragraph(f"<b>{a}</b>", S["cell"]), Paragraph(esc(b), S["cell"])] for a, b in facts], colWidths=[3.4 * cm, 13.6 * cm])
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    c.append(t)
    c.append(NextPageTemplate("body")); c.append(PageBreak())
    return c


def build():
    md = fill(SRC.read_text(encoding="utf-8"))
    toc = TableOfContents()
    toc.levelStyles = [ParagraphStyle("t0", fontName="Body-Bold", fontSize=9.6, leading=14, leftIndent=0, spaceBefore=3),
                       ParagraphStyle("t1", fontName="Body", fontSize=8.4, leading=11.5, leftIndent=14, textColor=MUTED)]
    doc = Doc(str(OUT))
    story = cover() + [Paragraph("Contents", S["toch"]), toc, PageBreak()] + story_from_markdown(md)
    # make the TOC heading itself not appear as an entry
    doc.multiBuild(story)
    print("wrote", OUT, f"({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    build()
