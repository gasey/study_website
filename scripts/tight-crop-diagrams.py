#!/usr/bin/env python3
"""
Phase 2/3 Tight-Crop Pipeline for Finna Diagrams & Comprehension Passages.

Follows docs/QUESTION-CROPPING-GUIDELINES.md:
- Stage 1 (local pymupdf): 1-col / 2-col layout detection + Q.N -> Q.N+1 windowing.
- Stage 2 (Codex acct2/acct3 default vision model — NEVER agy1): tight bbox refinement + PIL whitespace auto-trim + 12px padding.
- Guardrails: reject any single-question crop with height > 70% or area > 65% of full page, or < 80x50px.
- Atomic publish (--publish): uploads approved crops to images/crops/<sha256>.png on Oracle and publishes in chunks via queue_source_batch + publish-owner-review-batch.py.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from uuid import uuid4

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
PDF_LOCK = threading.Lock()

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
    # The owner publisher only lets MCQs change figureImage; written/descriptive
    # questions and non-live draft records must never enter a batch.
    if q.get("type") != "mcq" or str(q.get("id", "")).startswith("paper_"):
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
        input=remote_py, text=True, capture_output=True, timeout=90,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Failed to fetch suspects: {res.stderr[-500:]}")
    return json.loads(res.stdout)


def get_local_pdf(paper_id: str) -> Path | None:
    """Resolve paper_id to registered source_file on Oracle and cache PDF locally."""
    PDF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_key = hashlib.sha256(paper_id.encode()).hexdigest()[:16]
    local_pdf = PDF_CACHE_DIR / f"{cache_key}.pdf"
    with PDF_LOCK:
        if local_pdf.exists() and local_pdf.stat().st_size > 1000:
            return local_pdf
        sql_cmd = (
            f"sudo -u postgres psql -d mpsc -t -A -c "
            f"\"SELECT source_file FROM review_documents WHERE paper_id = '{paper_id.replace(chr(39), chr(39)*2)}' "
            f"AND kind = 'paper' LIMIT 1;\""
        )
        res = subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, sql_cmd], capture_output=True, text=True, timeout=30)
        source_file = res.stdout.strip() or paper_id
        remote_path = f"{REMOTE_BANK_ROOT}/{source_file.lstrip('/')}"
        tmp_pdf = local_pdf.with_suffix(".tmp")
        with open(tmp_pdf, "wb") as f:
            p = subprocess.run(
                ["ssh", "-C", "-o", "BatchMode=yes", ORACLE_HOST, f"sudo cat \"{remote_path}\""],
                stdout=f, stderr=subprocess.PIPE, timeout=90,
            )
        if p.returncode != 0 or tmp_pdf.stat().st_size < 1000:
            tmp_pdf.unlink(missing_ok=True)
            return None
        tmp_pdf.replace(local_pdf)
        return local_pdf


def stage1_window(doc: pymupdf.Document, page_num: int, qnum: int | None) -> tuple[pymupdf.Rect, pymupdf.Rect]:
    """Return (page_rect, candidate_rect) using deterministic PDF text-anchor windowing."""
    page = doc[page_num - 1]
    prect = page.rect
    try:
        qnum = int(str(qnum).strip()) if qnum is not None else None
    except ValueError:
        qnum = None
    if not qnum:
        return prect, prect

    blocks = page.get_text("blocks")
    mid_x = prect.width * 0.5
    # Judge layout from LONG text blocks only (question stems / passages). Short blocks such
    # as "(a) January" / "(b) May" sit in two columns even on single-column pages.
    long_blocks = [b for b in blocks if len(b[4].strip()) >= 60]
    spans_wide = any((b[2] - b[0]) > prect.width * 0.62 for b in long_blocks)
    left_blocks = [b for b in long_blocks if b[2] < mid_x + 25]
    right_blocks = [b for b in long_blocks if b[0] > mid_x - 25]
    two_col = (not spans_wide) and len(left_blocks) >= 3 and len(right_blocks) >= 3

    q_pat = re.compile(rf"(?:^|\n)\s*(?:Q\.?\s*)?{qnum}\s*[.)]\s*", re.IGNORECASE)
    next_pat = re.compile(rf"(?:^|\n)\s*(?:Q\.?\s*)?{qnum + 1}\s*[.)]\s*", re.IGNORECASE)

    q_rect = None
    for b in blocks:
        if q_pat.search(b[4]):
            q_rect = pymupdf.Rect(b[:4])
            break
    if q_rect is None:
        return prect, prect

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
    """Call Codex (acct2/acct3 default vision model — NEVER agy1) for tight bbox inside preview_jpg."""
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


GROW_CAP_PX = 140   # max outward growth per edge (~16 mm at 220 DPI)
GROW_TOL_PX = 24    # a blank gap this wide ends the figure
INK_LEVEL = 170


def grow_to_whitespace(im: Image.Image, box: tuple[int, int, int, int]) -> tuple[tuple[int, int, int, int], bool]:
    """Vision boxes are often a little short (axis labels, panel borders clipped). Grow each edge
    outward while ink continues across the edge, stopping at a blank gap. Returns (new_box, clipped)
    where clipped=True means an edge was still inked after hitting the growth cap (figure is cut)."""
    ink = im.convert("L").point(lambda p: 255 if p < INK_LEVEL else 0)
    W, H = im.size
    x0, y0, x1, y1 = box
    clipped = False
    for _ in range(3):
        moved = False
        for edge in ("top", "bottom", "left", "right"):
            last, pos, blank = 0, 0, 0
            while pos < GROW_CAP_PX:
                pos += 2
                if edge == "top":
                    ya, yb = y0 - pos, y0 - pos + 2
                    if ya < 0:
                        break
                    strip = ink.crop((x0, ya, x1, yb))
                elif edge == "bottom":
                    ya, yb = y1 + pos - 2, y1 + pos
                    if yb > H:
                        break
                    strip = ink.crop((x0, ya, x1, yb))
                elif edge == "left":
                    xa, xb = x0 - pos, x0 - pos + 2
                    if xa < 0:
                        break
                    strip = ink.crop((xa, y0, xb, y1))
                else:
                    xa, xb = x1 + pos - 2, x1 + pos
                    if xb > W:
                        break
                    strip = ink.crop((xa, y0, xb, y1))
                if strip.getbbox():
                    last, blank = pos, 0
                else:
                    blank += 2
                    if blank >= GROW_TOL_PX:
                        break
            if last:
                moved = True
                if edge == "top":
                    y0 -= last
                elif edge == "bottom":
                    y1 += last
                elif edge == "left":
                    x0 -= last
                else:
                    x1 += last
            if pos >= GROW_CAP_PX and blank < GROW_TOL_PX:
                clipped = True
        if not moved:
            break
    return (max(0, x0), max(0, y0), min(W, x1), min(H, y1)), clipped


OPTION_MARK = re.compile(r"\(\s*[a-dA-D]\s*\)")


def crop_has_option_text(page: "pymupdf.Page", clip: "pymupdf.Rect") -> bool:
    """True if the PDF text inside the crop contains answer-option markers, i.e. the crop swallowed
    the question's own options (only legitimate when the options themselves are the diagrams)."""
    words = page.get_text("text", clip=clip)
    return len(OPTION_MARK.findall(words)) >= 2


def trim_whitespace(im: Image.Image, pad: int = 12) -> Image.Image:
    """Auto-trim outer near-white border and add clean uniform padding."""
    bg = Image.new(im.mode, im.size, (255, 255, 255))
    diff = ImageChops.difference(im.convert("RGB"), bg.convert("RGB"))
    diff = diff.point(lambda p: 255 if p > 18 else 0)
    bbox = diff.getbbox()
    if not bbox:
        return im
    x0 = max(0, bbox[0] - pad)
    y0 = max(0, bbox[1] - pad)
    x1 = min(im.width, bbox[2] + pad)
    y1 = min(im.height, bbox[3] + pad)
    return im.crop((x0, y0, x1, y1))


def upload_crop_to_oracle(local_png: Path) -> str:
    """Upload PNG content-addressed to Oracle images/crops/<sha256>.png and return relative path."""
    raw = local_png.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    rel = f"images/crops/{sha}.png"
    remote_path = f"{REMOTE_BANK_ROOT}/{rel}"
    cmd = (
        f"sudo mkdir -p {REMOTE_BANK_ROOT}/images/crops && "
        f"sudo tee \"{remote_path}\" >/dev/null && "
        f"sudo chmod 644 \"{remote_path}\""
    )
    res = subprocess.run(["ssh", "-C", "-o", "BatchMode=yes", ORACLE_HOST, cmd], input=raw, capture_output=True, timeout=60)
    if res.returncode != 0:
        raise RuntimeError(f"Upload failed for {rel}: {res.stderr.decode(errors='ignore')[-300:]}")
    return rel


def publish_chunk_on_oracle(entries: list[dict]) -> int:
    """Atomically stage & publish a chunk of tight figureImage updates on Oracle."""
    if not entries:
        return 0
    payload_json = json.dumps(entries)
    remote_script = r"""
import asyncio, json, os, subprocess, sys
from uuid import uuid4
sys.path.insert(0, '/srv/api')
from app.db import open_pool, close_pool, cursor
from app.services import bank_review as review
from app.services.operator_maintenance import queue_source_batch

REASON = (
    "Tight-crop replacement: replaced whole-page PDF render with a tight, whitespace-trimmed "
    "crop of only the relevant diagram/table/figure for this question. Answer, provenance, "
    "and classification unchanged."
)
AUTH = "Owner-authorized Phase 2 tight-crop cleanup: replace whole-page renders with exact question crops."

def publish_batch(pub_ids, dry_run=False):
    pub_file = f"/tmp/tight_crop_pubs_{uuid4().hex[:10]}.json"
    with open(pub_file, "w") as f:
        json.dump(pub_ids, f)
    cmd = (
        f"cd /srv/study/workshop/india-study-map-app && ISM_DB_TRANSPORT=local "
        f"/srv/api/.venv/bin/python scripts/publish-owner-review-batch.py --publications {pub_file}"
        + (" --dry-run" if dry_run else "")
    )
    try:
        return subprocess.run(["bash", "-c", cmd], capture_output=True, text=True, timeout=180)
    finally:
        if os.path.exists(pub_file):
            os.remove(pub_file)

async def main():
    entries = json.load(sys.stdin)
    await open_pool()
    try:
        async with cursor() as cur:
            await cur.execute(
                "SELECT user_id FROM review_grants WHERE role='owner' AND subject_id IS NULL "
                "AND revoked_at IS NULL ORDER BY created_at LIMIT 1"
            )
            owner_id = (await cur.fetchone())["user_id"]
            await cur.execute("SELECT id FROM bank_publications WHERE state='exported' LIMIT 1")
            if await cur.fetchone():
                raise RuntimeError("Outstanding exported publication exists")

            batch_items = []
            for e in entries:
                aid = e["appearance_id"]
                await cur.execute(
                    "SELECT a.canonical_id, a.paper_id, qc.subject_id "
                    "FROM appearances a LEFT JOIN question_classifications qc ON qc.question_id = a.canonical_id "
                    "WHERE a.id = %s LIMIT 1",
                    (aid,),
                )
                row = await cur.fetchone()
                if not row or not row["subject_id"]:
                    continue
                await cur.execute(
                    "SELECT id, sha256 FROM review_documents WHERE paper_id=%s AND kind='paper' LIMIT 1",
                    (row["paper_id"],),
                )
                doc = await cur.fetchone()
                if not doc:
                    continue
                current = await review.snapshot(cur, row["canonical_id"], aid)
                proposal = {
                    "kind": "transcription",
                    "canonical_id": row["canonical_id"],
                    "appearance_id": aid,
                    "subject_id": row["subject_id"],
                    "title": "Tight diagram crop: " + str(current["record"].get("question", ""))[:80],
                    "patch": {"figureImage": e["figure_image"]},
                    "rationale": REASON,
                    "evidence": [{
                        "kind": "paper",
                        "document_id": doc["id"],
                        "sha256": doc["sha256"],
                        "page": e["page"],
                        "note": "Existing registered source page; tight diagram crop replacing full-page render.",
                    }],
                }
                batch_items.append({
                    "paper_id": row["paper_id"],
                    "source_sha": doc["sha256"],
                    "reason": REASON,
                    "proposal": proposal,
                    "expected_source": current["record"],
                })
            if not batch_items:
                print("PUBLISHED:0", flush=True)
                return
            staged = await queue_source_batch(cur, owner_id, batch_items, AUTH)
            pub_ids = [p["id"] for p in (staged.get("publications") or [])]

        dry = publish_batch(pub_ids, dry_run=True)
        if dry.returncode != 0:
            raise RuntimeError("DRY-RUN FAILED: " + (dry.stderr or dry.stdout)[-800:])
        live = publish_batch(pub_ids, dry_run=False)
        if live.returncode != 0:
            raise RuntimeError("LIVE PUBLISH FAILED: " + (live.stderr or live.stdout)[-800:])
        print(f"PUBLISHED:{len(pub_ids)}", flush=True)
    finally:
        await close_pool()

asyncio.run(main())
"""
    tag = uuid4().hex[:8]
    remote_py = f"/tmp/tight_crop_stage_{tag}.py"
    # Upload script, stop timer, run atomic publish, always restart timer
    subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_py}"],
        input=remote_script, text=True, check=True, timeout=30,
    )
    cmd = (
        f"sudo systemctl stop ism-oracle-bank-review.timer && "
        f"sudo bash -c 'set -a; source /etc/mpsc/db.env; export DATABASE_URL=postgresql://mpsc@localhost:5432/mpsc; set +a; "
        f"/srv/api/.venv/bin/python {remote_py}'; EC=$?; "
        f"sudo rm -f {remote_py}; sudo systemctl start ism-oracle-bank-review.timer; exit $EC"
    )
    res = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, cmd],
        input=payload_json, text=True, capture_output=True, timeout=240,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Oracle publish failed ({res.returncode}): {(res.stderr or res.stdout)[-800:]}")
    m = re.search(r"PUBLISHED:(\d+)", res.stdout)
    return int(m.group(1)) if m else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--dry-run", action="store_true", help="Save tight crops locally without publishing to Oracle")
    ap.add_argument("--publish", action="store_true", help="Upload & atomically publish tight crops to Oracle")
    ap.add_argument("--accounts", default="acct2,acct3", help="Comma-separated Codex accounts (acct2,acct3 only; never agy1)")
    ap.add_argument("--chunk-size", type=int, default=50)
    args = ap.parse_args()

    accts = [a.strip() for a in args.accounts.split(",") if a.strip() in CODEX_HOMES]
    if not accts:
        raise SystemExit("No valid Codex accounts specified (use acct2,acct3)")

    OUT_PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    if args.publish:
        chk = subprocess.run(
            ["ssh", "-o", "BatchMode=yes", ORACLE_HOST,
             "sudo -u postgres psql -d mpsc -t -A -c \"SELECT count(*) FROM bank_publications WHERE state='exported'\""],
            capture_output=True, text=True, timeout=30,
        )
        if chk.stdout.strip() != "0":
            raise SystemExit(f"Refusing to start: {chk.stdout.strip() or chk.stderr[-200:]} outstanding exported publication(s) on Oracle")
    print(f"Fetching up to {args.limit} whole-page suspects from Oracle (accounts={accts}, publish={args.publish})...", flush=True)
    suspects = fetch_suspects(args.limit)
    print(f"Found {len(suspects)} suspects.", flush=True)

    work_q: queue.Queue = queue.Queue()
    for idx, item in enumerate(suspects, 1):
        work_q.put((idx, item))

    ready_lock = threading.Lock()
    ready_buf: list[dict] = []
    stats = {"ok": 0, "rejected": 0, "published": 0, "chunks": 0}

    def flush_chunk(force: bool = False):
        if not args.publish:
            return
        with ready_lock:
            if not ready_buf or (not force and len(ready_buf) < args.chunk_size):
                return
            chunk = ready_buf[:args.chunk_size] if not force else list(ready_buf)
            del ready_buf[:len(chunk)]
        try:
            pub = publish_chunk_on_oracle(chunk)
            with ready_lock:
                stats["published"] += pub
                stats["chunks"] += 1
            print(f"==> CHUNK {stats['chunks']} PUBLISHED: {pub} items (total published={stats['published']})", flush=True)
        except Exception as exc:
            print(f"==> CHUNK PUBLISH ERROR: {exc}", flush=True)

    def worker(acct_name: str):
        while True:
            try:
                i, item = work_q.get_nowait()
            except queue.Empty:
                return
            qid = item["id"]
            try:
                pdf_path = get_local_pdf(item["paperId"])
                if not pdf_path:
                    with ready_lock:
                        stats["rejected"] += 1
                    continue
                doc = pymupdf.open(pdf_path)
                if item["page"] > len(doc):
                    with ready_lock:
                        stats["rejected"] += 1
                    continue
                prect, cand_rect = stage1_window(doc, item["page"], item.get("qnum"))
                page = doc[item["page"] - 1]

                def run_vision(rect):
                    pix = page.get_pixmap(clip=rect, dpi=220)
                    im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    prev = OUT_PREVIEW_DIR / f"{qid}_cand.jpg"
                    small = im.copy()
                    small.thumbnail((1000, 1400))
                    small.save(prev, "JPEG", quality=80)
                    res = ask_codex_bbox(acct_name, prev, item["question"], item["direction"])
                    prev.unlink(missing_ok=True)
                    return im, res, rect

                cand_im, bbox, used_rect = run_vision(cand_rect)
                if not bbox:
                    # The figure may sit ABOVE the question (shared chart / DI set). Retry once with
                    # a wider window: full page width, from the top of the page to the end of the question.
                    wide = pymupdf.Rect(0, 0, prect.width, min(prect.height, cand_rect.y1 + 10))
                    if wide.height > cand_rect.height + 40:
                        cand_im, bbox, used_rect = run_vision(wide)
                if not bbox:
                    with ready_lock:
                        stats["rejected"] += 1
                    continue

                cx0 = max(0, int(bbox["x"] * cand_im.width))
                cy0 = max(0, int(bbox["y"] * cand_im.height))
                cx1 = min(cand_im.width, int((bbox["x"] + bbox["width"]) * cand_im.width))
                cy1 = min(cand_im.height, int((bbox["y"] + bbox["height"]) * cand_im.height))
                if cx1 - cx0 < 80 or cy1 - cy0 < 50:
                    with ready_lock:
                        stats["rejected"] += 1
                    continue

                (cx0, cy0, cx1, cy1), clipped = grow_to_whitespace(cand_im, (cx0, cy0, cx1, cy1))
                if clipped:
                    with ready_lock:
                        stats["rejected"] += 1
                    print(f"[{i}/{len(suspects)}][{acct_name}] {qid}: SKIP figure still cut at an edge", flush=True)
                    continue
                if bbox["kind"] != "visual_options":
                    s = 72.0 / 220
                    clip = pymupdf.Rect(used_rect.x0 + cx0 * s, used_rect.y0 + cy0 * s,
                                        used_rect.x0 + cx1 * s, used_rect.y0 + cy1 * s)
                    if crop_has_option_text(page, clip):
                        with ready_lock:
                            stats["rejected"] += 1
                        print(f"[{i}/{len(suspects)}][{acct_name}] {qid}: SKIP crop contains the question's option text", flush=True)
                        continue
                tight = trim_whitespace(cand_im.crop((cx0, cy0, cx1, cy1)), pad=12)
                full_w = prect.width * (220 / 72.0)
                full_h = prect.height * (220 / 72.0)
                h_ratio = tight.height / max(full_h, 1)
                area_ratio = (tight.width * tight.height) / max(full_w * full_h, 1)
                if h_ratio > 0.70 or area_ratio > 0.65:
                    with ready_lock:
                        stats["rejected"] += 1
                    continue

                out_png = OUT_PREVIEW_DIR / f"{qid}_tight.png"
                tight.save(out_png, "PNG")
                entry = {"appearance_id": qid, "page": item["page"], "kind": bbox["kind"]}
                if args.publish:
                    entry["figure_image"] = upload_crop_to_oracle(out_png)
                    out_png.unlink(missing_ok=True)

                with ready_lock:
                    stats["ok"] += 1
                    ready_buf.append(entry)
                print(
                    f"[{i}/{len(suspects)}][{acct_name}] {qid}: OK {item['old_size'][0]}x{item['old_size'][1]} -> "
                    f"{tight.width}x{tight.height} (area={area_ratio:.2f}, {bbox['kind']})",
                    flush=True,
                )
                flush_chunk(force=False)
            except Exception as exc:
                with ready_lock:
                    stats["rejected"] += 1
                print(f"[{i}/{len(suspects)}][{acct_name}] {qid}: ERR {exc}", flush=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(accts)) as pool:
        futs = [pool.submit(worker, a) for a in accts]
        for f in futs:
            f.result()

    flush_chunk(force=True)
    print(f"DONE: ok={stats['ok']}, rejected={stats['rejected']}, published={stats['published']}, chunks={stats['chunks']}", flush=True)


if __name__ == "__main__":
    main()
