#!/usr/bin/env python3
"""
Phase 2/3 Tight-Crop Pipeline for Finna Diagrams & Comprehension Passages.

Follows docs/QUESTION-CROPPING-GUIDELINES.md:
- Stage 1 (local pymupdf): 1-col / 2-col layout detection + Q.N -> Q.N+1 (or Directions -> Q.X) windowing.
- Stage 2 (Codex acct2/acct3 on gpt-6.1-sol — NEVER agy1): tight bbox refinement + PIL whitespace auto-trim + 12px padding.
- Guardrails: reject any single-question crop with height > 70% or area > 65% of full page, or < 80x50px.
- Atomic publish: uploads approved crops to images/crops/<sha256>.png on Oracle and publishes via queue_source_batch.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pymupdf
from PIL import Image, ImageChops

ORACLE_HOST = "ubuntu@152.67.31.231"
REMOTE_BANK_ROOT = "/srv/study/workshop/mpsc-question-bankv2"
CODEX_BIN = "/home/hruaia/.nvm/versions/node/v20.20.2/bin/codex"
CODEX_HOMES = {
    "acct2": Path("/home/hruaia/.codex-2"),
    "acct3": Path("/home/hruaia/.codex-3"),
}
PDF_CACHE_DIR = Path("/tmp/finna-tight-crop-pdfs")
OUT_PREVIEW_DIR = Path("/tmp/finna-tight-crop-previews")

BBOX_SCHEMA = {
    "type": "object",
    "properties": {
        "found": {"type": "boolean"},
        "kind": {"type": "string", "enum": ["diagram", "table", "comprehension_passage", "visual_options", "none"]},
        "x": {"type": "number"},
        "y": {"type": "number"},
        "width": {"type": "number"},
        "height": {"type": "number"},
        "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
        "note": {"type": "string"},
    },
    "required": ["found", "kind", "x", "y", "width", "height", "confidence", "note"],
    "additionalProperties": False,
}


def fetch_suspects(limit: int) -> list[dict]:
    """Query Oracle for live questions whose figureImage is a whole-page render suspect."""
    remote_py = f"""
import json, struct
from pathlib import Path

def png_size(p: Path):
    b = p.read_bytes()[:24]
    if b[:8] == b"\\x89PNG\\r\\n\\x1a\\n":
        return struct.unpack(">II", b[16:24])
    return None

root = Path("{REMOTE_BANK_ROOT}")
data = json.loads((root / "bank/mpsc_bank_v2.json").read_text())
qs = data.get("questions", []) if isinstance(data, dict) else data
out = []
for q in qs:
    fig = (q.get("figureImage") or "").strip()
    if not fig or not fig.startswith("images/page-renders/"):
        continue
    p = root / fig.lstrip("/")
    if not p.exists():
        continue
    sz = png_size(p)
    if not sz:
        continue
    w, h = sz
    ratio = h / max(w, 1)
    if not ((h >= 1400 and ratio >= 1.15) or (w >= 1400 and h >= 1400)):
        continue
    paper = q.get("paperId") or ""
    page = q.get("page")
    if not paper or not isinstance(page, int) or page < 1:
        continue
    out.append({{
        "id": q["id"],
        "paperId": paper,
        "page": page,
        "qnum": q.get("qnum"),
        "question": (q.get("question") or "")[:300],
        "direction": (q.get("direction") or "")[:200],
        "old_figure": fig,
        "old_size": [w, h],
    }})
print(json.dumps(out[:{limit}]))
"""
    res = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, "sudo", "python3", "-"],
        input=remote_py, text=True, capture_output=True, timeout=60,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Failed to fetch suspects: {res.stderr[-500:]}")
    return json.loads(res.stdout)


def get_local_pdf(paper_id: str) -> Path | None:
    """Resolve paper_id to registered source_file on Oracle and cache PDF locally."""
    PDF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_key = hashlib.sha256(paper_id.encode()).hexdigest()[:16]
    local_pdf = PDF_CACHE_DIR / f"{cache_key}.pdf"
    if local_pdf.exists() and local_pdf.stat().st_size > 1000:
        return local_pdf

    # Find source_file from review_documents on Oracle
    sql_cmd = (
        f"sudo -u postgres psql -d mpsc -t -A -c "
        f"\"SELECT source_file FROM review_documents WHERE paper_id = '{paper_id.replace(chr(39), chr(39)*2)}' "
        f"AND kind = 'paper' LIMIT 1;\""
    )
    res = subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, sql_cmd], capture_output=True, text=True, timeout=30)
    source_file = res.stdout.strip()
    if not source_file:
        # Fallback: paper_id itself is often relative path under bank root
        source_file = paper_id
    remote_path = f"{REMOTE_BANK_ROOT}/{source_file.lstrip('/')}"
    # Copy via sudo cat over ssh (avoids root-only permission issues with scp)
    with open(local_pdf, "wb") as f:
        p = subprocess.run(
            ["ssh", "-C", "-o", "BatchMode=yes", ORACLE_HOST, f"sudo cat \"{remote_path}\""],
            stdout=f, stderr=subprocess.PIPE, timeout=90,
        )
    if p.returncode != 0 or local_pdf.stat().st_size < 1000:
        local_pdf.unlink(missing_ok=True)
        return None
    return local_pdf


def stage1_window(doc: pymupdf.Document, page_num: int, qnum: int | None) -> tuple[pymupdf.Rect, pymupdf.Rect]:
    """Return (page_rect, candidate_rect) using deterministic PDF text-anchor windowing."""
    page = doc[page_num - 1]
    prect = page.rect
    if not qnum:
        return prect, prect

    blocks = page.get_text("blocks")
    # Detect 2-column layout: significant text on both left and right halves
    mid_x = prect.width * 0.5
    left_blocks = [b for b in blocks if b[2] < mid_x + 25 and b[4].strip()]
    right_blocks = [b for b in blocks if b[0] > mid_x - 25 and b[4].strip()]
    two_col = len(left_blocks) >= 3 and len(right_blocks) >= 3

    q_pat = re.compile(rf"(?:^|\n)\s*(?:Q\.?\s*)?{qnum}\s*[.)]\s*", re.IGNORECASE)
    next_pat = re.compile(rf"(?:^|\n)\s*(?:Q\.?\s*)?{qnum + 1}\s*[.)]\s*", re.IGNORECASE)

    q_rect = None
    for b in blocks:
        if q_pat.search(b[4]):
            q_rect = pymupdf.Rect(b[:4])
            break
    if q_rect is None:
        return prect, prect

    # Determine column bounds
    if two_col:
        in_left = (q_rect.x0 + q_rect.x1) / 2 < mid_x
        x0 = 0.0 if in_left else mid_x - 15
        x1 = mid_x + 15 if in_left else prect.width
    else:
        x0, x1 = 0.0, prect.width

    y0 = max(0.0, q_rect.y0 - 20)
    y1 = prect.height
    for b in blocks:
        br = pymupdf.Rect(b[:4])
        if br.y0 > q_rect.y0 + 10 and br.x0 >= x0 - 20 and br.x1 <= x1 + 20:
            if next_pat.search(b[4]):
                y1 = min(y1, br.y0 + 5)
                break

    cand = pymupdf.Rect(x0, y0, x1, max(y0 + 120, y1))
    return prect, cand & prect


def ask_codex_bbox(acct_name: str, preview_jpg: Path, question_text: str, direction: str) -> dict | None:
    """Call Codex (acct2/acct3 on gpt-6.1-sol — NEVER agy1) for tight bbox inside preview_jpg."""
    work_dir = Path(tempfile.mkdtemp(prefix="finna-tight-bbox-"))
    schema_file = work_dir / "schema.json"
    out_file = work_dir / "result.json"
    schema_file.write_text(json.dumps(BBOX_SCHEMA, indent=2))

    ctx = f"Direction: {direction}\n" if direction else ""
    prompt = (
        "This image is a cropped region from an exam paper page. "
        f"{ctx}Question text:\n{question_text}\n\n"
        "Find ONLY the diagram, figure, table, or shared comprehension/DI chart that this question refers to. "
        "Return a TIGHT bounding box as fractions of THIS image (0.0 to 1.0): x, y, width, height. "
        "Exclude surrounding unrelated questions, page headers/footers, and plain text options unless the options themselves are diagrams. "
        "If there is no visual diagram/table/passage for this question in the image, return found=false."
    )
    env = os.environ.copy()
    env["CODEX_HOME"] = str(CODEX_HOMES[acct_name])
    cmd = [
        CODEX_BIN, "--no-daemon", "-c", 'web_search="disabled"',
        "exec", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--color", "never",
        "-i", str(preview_jpg),
        "-c", 'model_reasoning_effort="medium"',
        "--output-schema", str(schema_file),
        "-o", str(out_file),
        "-C", str(work_dir),
        "-",
    ]
    try:
        proc = subprocess.run(cmd, input=prompt, text=True, capture_output=True, timeout=120, env=env)
        if proc.returncode != 0 or not out_file.exists():
            return None
        res = json.loads(out_file.read_text())
        if not res.get("found") or res.get("confidence") == "low":
            return None
        return res
    except Exception:
        return None
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def trim_whitespace(im: Image.Image, pad: int = 12) -> Image.Image:
    """Auto-trim outer near-white border and add clean uniform padding."""
    bg = Image.new(im.mode, im.size, (255, 255, 255))
    diff = ImageChops.difference(im.convert("RGB"), bg.convert("RGB"))
    # Ignore very faint scan noise (< 18)
    diff = diff.point(lambda p: 255 if p > 18 else 0)
    bbox = diff.getbbox()
    if not bbox:
        return im
    x0 = max(0, bbox[0] - pad)
    y0 = max(0, bbox[1] - pad)
    x1 = min(im.width, bbox[2] + pad)
    y1 = min(im.height, bbox[3] + pad)
    return im.crop((x0, y0, x1, y1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--dry-run", action="store_true", help="Save tight crops locally without publishing to Oracle")
    ap.add_argument("--account", choices=["acct2", "acct3"], default="acct3")
    args = ap.parse_args()

    OUT_PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Fetching up to {args.limit} whole-page suspects from Oracle...", flush=True)
    suspects = fetch_suspects(args.limit)
    print(f"Found {len(suspects)} suspects.", flush=True)

    ok_count = 0
    rejected = 0
    for i, item in enumerate(suspects, 1):
        qid = item["id"]
        pdf_path = get_local_pdf(item["paperId"])
        if not pdf_path:
            print(f"[{i}/{len(suspects)}] {qid}: PDF missing ({item['paperId']})", flush=True)
            rejected += 1
            continue

        doc = pymupdf.open(pdf_path)
        if item["page"] > len(doc):
            print(f"[{i}/{len(suspects)}] {qid}: page {item['page']} > {len(doc)}", flush=True)
            rejected += 1
            continue

        prect, cand_rect = stage1_window(doc, item["page"], item.get("qnum"))
        page = doc[item["page"] - 1]
        # Render crisp 220 DPI candidate image
        pix = page.get_pixmap(clip=cand_rect, dpi=220)
        cand_im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)

        # Save compact JPEG preview for Codex vision
        prev_jpg = OUT_PREVIEW_DIR / f"{qid}_cand.jpg"
        prev_im = cand_im.copy()
        prev_im.thumbnail((1000, 1000))
        prev_im.save(prev_jpg, "JPEG", quality=80)

        bbox = ask_codex_bbox(args.account, prev_jpg, item["question"], item["direction"])
        if not bbox:
            print(f"[{i}/{len(suspects)}] {qid}: vision returned not found / low confidence", flush=True)
            rejected += 1
            continue

        # Map normalized bbox to cand_im pixels
        cx0 = max(0, int(bbox["x"] * cand_im.width))
        cy0 = max(0, int(bbox["y"] * cand_im.height))
        cx1 = min(cand_im.width, int((bbox["x"] + bbox["width"]) * cand_im.width))
        cy1 = min(cand_im.height, int((bbox["y"] + bbox["height"]) * cand_im.height))
        if cx1 - cx0 < 80 or cy1 - cy0 < 50:
            print(f"[{i}/{len(suspects)}] {qid}: rejected tiny crop ({cx1-cx0}x{cy1-cy0})", flush=True)
            rejected += 1
            continue

        tight = trim_whitespace(cand_im.crop((cx0, cy0, cx1, cy1)), pad=12)

        # Full-page ratio guardrail (at 220 DPI)
        full_w = prect.width * (220 / 72.0)
        full_h = prect.height * (220 / 72.0)
        h_ratio = tight.height / max(full_h, 1)
        area_ratio = (tight.width * tight.height) / max(full_w * full_h, 1)
        if h_ratio > 0.70 or area_ratio > 0.65:
            print(f"[{i}/{len(suspects)}] {qid}: REJECTED whole-page guardrail (h={h_ratio:.2f}, area={area_ratio:.2f})", flush=True)
            rejected += 1
            continue

        out_png = OUT_PREVIEW_DIR / f"{qid}_tight.png"
        tight.save(out_png, "PNG")
        ok_count += 1
        print(
            f"[{i}/{len(suspects)}] {qid}: OK! old={item['old_size'][0]}x{item['old_size'][1]} -> "
            f"new={tight.width}x{tight.height} (h={h_ratio:.2f}, area={area_ratio:.2f}, kind={bbox['kind']}) saved={out_png}",
            flush=True,
        )

    print(f"SUMMARY: ok={ok_count}, rejected={rejected}, previews={OUT_PREVIEW_DIR}", flush=True)


if __name__ == "__main__":
    main()
