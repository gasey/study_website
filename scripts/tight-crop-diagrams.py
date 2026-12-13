#!/usr/bin/env python3
"""
Source-bound crop pipeline for Finna diagrams, tables and visual choices.

Follows docs/QUESTION-CROPPING-GUIDELINES.md:
- Stage 1 (local pymupdf): 1-col / 2-col layout detection + Q.N -> Q.N+1 windowing.
- Stage 2 (Explicit Codex account (acct1 by default), supported default vision model): tight bbox refinement + PIL whitespace auto-trim + 12px padding.
- Guardrails: reject any single-question crop with height > 70% or area > 65% of full page, or < 80x50px.
- Inspected publication (--publish-reviewed): uploads approved crops to images/crops/<sha256>.png on Oracle and publishes in chunks via queue_source_batch + publish-owner-review-batch.py.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import math
import os
import queue
import re
import shutil
import shlex
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from uuid import uuid4

import pymupdf
from PIL import Image, ImageChops, ImageOps

ORACLE_HOST = "ubuntu@152.67.31.231"
REMOTE_BANK_ROOT = "/srv/study/workshop/mpsc-question-bankv2"
CODEX_BIN = shutil.which('codex') or "/home/hruaia/.nvm/versions/node/v20.20.2/bin/codex"
CODEX_HOMES = {
    "acct1": Path("/home/hruaia/.codex"),
    "acct2": Path("/home/hruaia/.codex-2"),
    "acct3": Path("/home/hruaia/.codex-3"),
}
PDF_CACHE_DIR = Path("/tmp/finna-tight-crop-pdfs")
OUT_PREVIEW_DIR = Path("/tmp/finna-tight-crop-previews")
PDF_LOCK = threading.Lock()


class AccountUnavailable(RuntimeError):
    """Stop this run on account/quota errors without rotating accounts."""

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


def fetch_suspects(limit: int, scope: str = "all", report_dir: Path | None = None) -> list[dict]:
    """Inventory live MCQs with exact registered evidence and source snapshots."""
    source = Path(__file__).with_name('finna-crop-source-audit.py').read_text()
    request = {'limit': limit, 'scope': scope}
    source = source.replace('asyncio.run(main(json.load(sys.stdin)))', 'asyncio.run(main(' + repr(request) + '))')
    res = subprocess.run(['ssh', '-o', 'BatchMode=yes', ORACLE_HOST, 'sudo /srv/api/.venv/bin/python -'],
                         input=source, text=True, capture_output=True, timeout=120)
    if res.returncode:
        raise RuntimeError('Source inventory failed: ' + res.stderr[-500:])
    inventory = json.loads(res.stdout)
    if report_dir:
        (report_dir / 'inventory.json').write_text(json.dumps(inventory, ensure_ascii=False, indent=2))
    print('INVENTORY ' + json.dumps(inventory['counts']), flush=True)
    return inventory['items']



def get_local_pdf(paper_id: str, source_file: str, expected_sha256: str) -> Path:
    """Copy and hash-check the exact registered source, including cached copies."""
    if not re.fullmatch('[0-9a-f]{64}', expected_sha256):
        raise ValueError('A registered source hash is required')
    relative = Path(source_file)
    if relative.is_absolute() or '..' in relative.parts:
        raise ValueError('The registered source must remain inside the bank')
    PDF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    local_pdf = PDF_CACHE_DIR / (expected_sha256 + '.pdf')
    with PDF_LOCK:
        if local_pdf.exists() and hashlib.sha256(local_pdf.read_bytes()).hexdigest() == expected_sha256:
            return local_pdf
        tmp_pdf = local_pdf.with_suffix('.' + uuid4().hex + '.tmp')
        try:
            remote = str(Path(REMOTE_BANK_ROOT) / relative)
            with tmp_pdf.open('wb') as handle:
                res = subprocess.run(['ssh', '-C', '-o', 'BatchMode=yes', ORACLE_HOST, 'sudo cat -- ' + shlex.quote(remote)],
                                     stdout=handle, stderr=subprocess.PIPE, timeout=120)
            if res.returncode or hashlib.sha256(tmp_pdf.read_bytes()).hexdigest() != expected_sha256:
                raise ValueError('The registered PDF is missing or its bytes changed')
            tmp_pdf.replace(local_pdf)
            return local_pdf
        finally:
            tmp_pdf.unlink(missing_ok=True)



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
    """Use only the selected account and its supported default vision model."""
    work_dir = Path(tempfile.mkdtemp(prefix='finna-tight-bbox-'))
    try:
        schema_file, out_file = work_dir / 'schema.json', work_dir / 'result.json'
        schema_file.write_text(json.dumps(BBOX_SCHEMA))
        prompt = ('Inspect only the attached exam image; no tools or web search are needed. '
                  'Find the complete visual diagram or table used by this exact question. '
                  'For an incomplete-word task, crop the broken-letter picture itself. '
                  'An instruction paragraph alone is never the missing diagram. '
                  'Include every axis, label, legend, panel and relevant visual answer choice. '
                  'Exclude the question number, unrelated questions, headers, page numbers and textual answer options. '
                  'If the figure is cut off at this image boundary or cannot be identified confidently, return found=false. '
                  'Return a tight bounding box as fractions of THIS image, confidence and content kind.\n'
                  + 'Direction: ' + direction + '\nQuestion: ' + question_text)
        env = os.environ.copy()
        env['CODEX_HOME'] = str(CODEX_HOMES[acct_name])
        node_dir = str(Path(CODEX_BIN).parent)
        env['PATH'] = node_dir + os.pathsep + env.get('PATH', '')
        command = [CODEX_BIN, '--no-daemon', '-c', 'web_search="disabled"', 'exec', '--sandbox', 'read-only',
                   '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-i', str(preview_jpg),
                   '-c', 'model_reasoning_effort="medium"', '--output-schema', str(schema_file),
                   '-o', str(out_file), '-C', str(work_dir), '-']
        proc = subprocess.run(command, input=prompt, text=True, capture_output=True, timeout=180, env=env)
        if proc.returncode or not out_file.exists():
            raise AccountUnavailable('Selected account vision call failed; run stopped: ' + (proc.stderr or proc.stdout)[-500:])
        result = json.loads(out_file.read_text())
        if not result.get('found') or result.get('confidence') != 'high':
            return None
        if result.get('kind') not in {'diagram','table','visual_options'}:
            return None
        coords = [result.get(k) for k in ('x','y','width','height')]
        if any(type(v) not in (int,float) or not math.isfinite(v) for v in coords):
            return None
        x,y,w,h = coords
        if not (0 <= x < 1 and 0 <= y < 1 and w > 0 and h > 0 and x+w <= 1 and y+h <= 1):
            return None
        return result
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
    # Keep one scanned strip of real source whitespace beyond the last ink;
    # artificial padding must never hide a genuinely clipped source boundary.
    final = (max(0, x0-2), max(0, y0-2), min(W, x1+2), min(H, y1+2))
    return final, clipped or edge_has_ink(im, final)


OPTION_MARK = re.compile(r"\(\s*[a-dA-D]\s*\)")


def crop_has_option_text(page: "pymupdf.Page", clip: "pymupdf.Rect") -> bool:
    """True if the PDF text inside the crop contains answer-option markers, i.e. the crop swallowed
    the question's own options (only legitimate when the options themselves are the diagrams)."""
    words = page.get_text("text", clip=clip)
    return len(OPTION_MARK.findall(words)) >= 2


def crop_has_duplicate_text_options(page, clip) -> bool:
    """Visual-choice labels are valid; repeated plain '(a) 1' rows are not."""
    return len(re.findall(r'\([a-dA-D]\)\s*[1-4A-D]\b',page.get_text('text',clip=clip))) >= 2


def trim_whitespace(im: Image.Image, pad: int = 12) -> Image.Image:
    """Auto-trim outer near-white border and add clean uniform padding."""
    bg = Image.new(im.mode, im.size, (255, 255, 255))
    diff = ImageChops.difference(im.convert("RGB"), bg.convert("RGB"))
    diff = diff.point(lambda p: 255 if p > 18 else 0)
    bbox = diff.getbbox()
    if not bbox:
        return im
    return ImageOps.expand(im.crop(bbox), border=pad, fill='white')


def edge_has_ink(im: Image.Image, box=None) -> bool:
    """Detect cut strokes at any exact boundary before adding white padding."""
    image = im.crop(box) if box is not None else im
    if image.width < 2 or image.height < 2:
        return True
    ink = image.convert('L').point(lambda p: 255 if p < INK_LEVEL else 0)
    w, h = image.size
    return any(ink.crop(b).getbbox() is not None for b in
               ((0,0,w,1), (0,h-1,w,h), (0,0,1,h), (w-1,0,w,h)))


def get_existing_image(figure: str) -> Path:
    relative = Path(figure)
    if not figure.startswith('images/') or '..' in relative.parts:
        raise ValueError('Unexpected existing asset path')
    cache = PDF_CACHE_DIR / ('asset-' + hashlib.sha256(figure.encode()).hexdigest() + '.png')
    if not cache.exists():
        remote = str(Path(REMOTE_BANK_ROOT) / relative)
        res = subprocess.run(['ssh','-C','-o','BatchMode=yes',ORACLE_HOST,'sudo cat -- ' + shlex.quote(remote)],
                             capture_output=True, timeout=60)
        if res.returncode:
            raise ValueError('The existing asset cannot be read')
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(res.stdout)
    return cache


def upload_crop_to_oracle(local_png: Path) -> str:
    """Upload PNG content-addressed to Oracle images/crops/<sha256>.png and return relative path."""
    raw = local_png.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    rel = f"images/crops/{sha}.png"
    # Mirror before bank publication so every published URL is immediately usable.
    remote = """import hashlib,os,sys,uuid
from pathlib import Path
raw=sys.stdin.buffer.read()
sha=hashlib.sha256(raw).hexdigest()
if sha!=sys.argv[1]:raise RuntimeError('Crop upload checksum mismatch')
for directory in (Path('/srv/study/workshop/mpsc-question-bankv2/images/crops'),Path('/srv/study/papers/figures')):
 directory.mkdir(parents=True,exist_ok=True)
 target=directory/(sha+'.png');temporary=directory/('.crop-'+uuid.uuid4().hex)
 try:
  temporary.write_bytes(raw);temporary.chmod(0o644);os.replace(temporary,target)
 finally:temporary.unlink(missing_ok=True)
print(sha)
"""
    cmd = 'sudo python3 -c '+shlex.quote(remote)+' '+sha
    res = subprocess.run(["ssh", "-C", "-o", "BatchMode=yes", ORACLE_HOST, cmd], input=raw, capture_output=True, timeout=60)
    if res.returncode != 0 or res.stdout.decode().strip()!=sha:
        raise RuntimeError(f"Upload failed for {rel}: {res.stderr.decode(errors='ignore')[-300:]}")
    return rel


def publish_chunk_on_oracle(entries: list[dict], receipt_dir: Path | None = None) -> int:
    """Atomically stage & publish a chunk of tight figureImage updates on Oracle."""
    if not entries:
        return 0
    payload_json = json.dumps(entries)
    remote_script = r"""
import asyncio, hashlib, json, os, subprocess, sys
from pathlib import Path
from uuid import uuid4
sys.path.insert(0, '/srv/api')
from app.db import open_pool, close_pool, cursor
from app.services import bank_review as review
from app.services.operator_maintenance import queue_source_batch
from app.services.review_policy import digest

REASON = (
    "Source-checked diagram repair: attached a tight, whitespace-trimmed crop of only "
    "the relevant diagram/table/figure after original-page inspection. Answer, provenance, "
    "and classification unchanged."
)
AUTH = "Owner explicitly asked to use Finna Hub with the current account and solve missing, whole-page and clipped diagram crops over SSH. Source-bound figure-only maintenance; no peer review is claimed."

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
                "SELECT g.user_id FROM review_grants g JOIN users u ON u.id=g.user_id WHERE g.role='owner' AND g.subject_id IS NULL "
                "AND g.revoked_at IS NULL AND u.closed_at IS NULL AND lower(u.email)='hruaitluangasailo20@gmail.com'"
            )
            owner = await cur.fetchone()
            if not owner:raise RuntimeError('The delegated admin account has no active owner grant')
            owner_id = owner['user_id']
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
                    raise RuntimeError('The inspected source lost its classification: '+aid)
                await cur.execute(
                    "SELECT id, sha256 FROM review_documents WHERE paper_id=%s AND kind='paper' ORDER BY id LIMIT 1",
                    (row["paper_id"],),
                )
                doc = await cur.fetchone()
                if not doc:
                    raise RuntimeError('The inspected paper document is missing: '+aid)
                current = await review.snapshot(cur, row["canonical_id"], aid)
                if digest(current)!=e.get('expected_snapshot_hash') or current!=e.get('expected_snapshot'):
                    raise RuntimeError('The inspected full source changed before crop publication: '+aid)
                if doc['id']!=e['document_id'] or doc['sha256']!=e['document_sha256']:
                    raise RuntimeError('The registered PDF changed before crop publication: '+aid)
                if current['record']['page']!=e['page'] or current['record']['type']!='mcq':
                    raise RuntimeError('The inspected page/type no longer matches')
                await review.protect_answer(cur,owner_id,row['canonical_id'])
                asset=(Path('/srv/study/workshop/mpsc-question-bankv2')/e['figure_image']).resolve()
                if not asset.is_relative_to(Path('/srv/study/workshop/mpsc-question-bankv2/images/crops')):
                    raise RuntimeError('Crop asset must be content-addressed inside images/crops')
                if hashlib.sha256(asset.read_bytes()).hexdigest()!=e['crop_sha256'] or asset.stem!=e['crop_sha256']:
                    raise RuntimeError('The inspected crop bytes changed before publication')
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
        print('PUBLISH_RECEIPT '+json.dumps({'publication_ids':pub_ids,'count':len(pub_ids)}),flush=True)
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
    cleanup = f'status=$?; systemctl start ism-oracle-bank-review.timer || status=1; rm -f {remote_py}; exit "$status"'
    root_body = ("trap " + shlex.quote(cleanup) + " EXIT\n"
        "systemctl stop ism-oracle-bank-review.timer || exit 1\n"
        "set -a; source /etc/mpsc/db.env; export DATABASE_URL=postgresql://mpsc@localhost:5432/mpsc; set +a\n"
        f"/srv/api/.venv/bin/python {remote_py}")
    cmd = 'sudo bash -c ' + shlex.quote(root_body)
    res = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, cmd],
        input=payload_json, text=True, capture_output=True, timeout=240,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Oracle publish failed ({res.returncode}): {(res.stderr or res.stdout)[-800:]}")
    if receipt_dir:
        for line in res.stdout.splitlines():
            if line.startswith('PUBLISH_RECEIPT '):
                receipt = json.loads(line.removeprefix('PUBLISH_RECEIPT '))
                (receipt_dir/('publication-'+tag+'.json')).write_text(json.dumps(receipt,indent=2)+'\n')
    m = re.search(r"PUBLISHED:(\d+)", res.stdout)
    return int(m.group(1)) if m else 0


def publish_reviewed(report: Path, appearance_ids: list[str]):
    report=report.resolve()
    entries=json.loads((report/'ready.json').read_text())
    by_id={e['appearance_id']:e for e in entries}
    if (not appearance_ids or len(appearance_ids)>1000 or len(set(appearance_ids))!=len(appearance_ids)
            or any(aid not in by_id for aid in appearance_ids)):
        raise ValueError('Choose distinct inspected crops from this run')
    selected=[by_id[aid] for aid in appearance_ids if not by_id[aid].get('published')]
    # Validate every selected asset before uploading or staging any publication.
    for entry in selected:
        preview=Path(entry['preview_path']).resolve()
        if not preview.is_relative_to(report) or hashlib.sha256(preview.read_bytes()).hexdigest()!=entry['crop_sha256']:
            raise ValueError('An inspected crop changed before publication')
    for offset in range(0,len(selected),40):
        chunk=selected[offset:offset+40]
        for entry in chunk:entry['figure_image']=upload_crop_to_oracle(Path(entry['preview_path']))
        count=publish_chunk_on_oracle(chunk,receipt_dir=report)
        if count!=len(chunk):raise RuntimeError('Publication count differs from inspected packet')
        for entry in chunk:entry['published']=True
        (report/'ready.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2))
        print('PUBLISHED_REVIEWED '+str(count),flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--limit', type=int, default=10000)
    ap.add_argument('--scope', choices=('all','missing','whole-page','edge-audit'), default='all')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--publish', action='store_true')
    ap.add_argument('--accounts', default='acct1', help='Explicit selected Codex account(s); never automatic failover')
    ap.add_argument('--chunk-size', type=int, default=40)
    ap.add_argument('--report-dir', type=Path)
    ap.add_argument('--inventory-file', type=Path)
    ap.add_argument('--stop-file', type=Path)
    ap.add_argument('--publish-reviewed',type=Path,help='Publish only the explicitly inspected entries of a prepared run')
    ap.add_argument('--reviewed-ids',nargs='+',default=[])
    args = ap.parse_args()
    if args.publish_reviewed:
        publish_reviewed(args.publish_reviewed,args.reviewed_ids)
        return
    if args.publish and args.dry_run:
        ap.error('Choose previews or publication')
    if not 1 <= args.limit <= 10000 or not 1 <= args.chunk_size <= 100:
        ap.error('Use limit 1–10000 and chunk size 1–100')
    accts = list(dict.fromkeys(a.strip() for a in args.accounts.split(',') if a.strip()))
    if not accts or any(a not in CODEX_HOMES for a in accts):
        ap.error('Select existing Codex accounts acct1/acct2/acct3; Antigravity is not used')
    report_dir = args.report_dir or OUT_PREVIEW_DIR / ('run-' + uuid4().hex[:12])
    report_dir.mkdir(parents=True, exist_ok=True)
    if args.publish:
        chk = subprocess.run(['ssh','-o','BatchMode=yes',ORACLE_HOST,
            "sudo -u postgres psql -X -d mpsc -Atc \"SELECT count(*) FROM bank_publications WHERE state='exported'\""],
            capture_output=True, text=True, timeout=30)
        if chk.returncode or chk.stdout.strip() != '0':
            raise RuntimeError('Finish outstanding exported publications before cropping')
    if args.inventory_file:
        inventory = json.loads(args.inventory_file.read_text())
        items = [q for q in inventory['items'] if args.scope == 'all' or q['reason'] == args.scope][:args.limit]
    else:
        items = fetch_suspects(args.limit, args.scope, report_dir)
    stats = {'total':len(items), 'processed':0, 'ready':0, 'healthy':0, 'needs_review':0, 'published':0, 'errors':0}
    outcomes, ready = [], []
    lock, publish_lock, stop = threading.Lock(), threading.Lock(), threading.Event()
    work = queue.Queue()
    for item in items:work.put(item)

    def interrupted():
        return stop.is_set() or bool(args.stop_file and args.stop_file.exists())

    def checkpoint(status='running'):
        # Called with lock held, so the report and ready packet are coherent.
        (report_dir/'outcomes.json').write_text(json.dumps(outcomes,ensure_ascii=False,indent=2))
        (report_dir/'ready.json').write_text(json.dumps(ready,ensure_ascii=False,indent=2))
        (report_dir/'status.json').write_text(json.dumps({'status':status,'accounts':accts,'scope':args.scope,**stats},indent=2))
        print('PROGRESS '+json.dumps(stats),flush=True)

    def publish_ready(force=False):
        if not args.publish:return
        with publish_lock:
            with lock:
                pending=[q for q in ready if not q.get('published')]
                if not pending or (len(pending)<args.chunk_size and not force):return
                chunk=pending[:args.chunk_size]
            count=publish_chunk_on_oracle(chunk,receipt_dir=report_dir)
            if count!=len(chunk):raise RuntimeError('Publication count differs from the reviewed crop packet')
            with lock:
                for entry in chunk:entry['published']=True
                stats['published']+=count
                checkpoint()

    def process(item, acct):
        aid=item['id']
        if item['reason']=='edge-audit':
            with Image.open(get_existing_image(item['old_figure'])) as previous:
                if not edge_has_ink(previous):return None,'healthy','No cut ink found at the existing PNG boundary'
        pdf=get_local_pdf(item['paperId'],item['source_file'],item['document_sha256'])
        with pymupdf.open(pdf) as doc:
            if item['page']>len(doc):return None,'needs_review','Registered source page is outside the document'
            prect,cand_rect=stage1_window(doc,item['page'],item.get('qnum'))
            page=doc[item['page']-1]
            def vision(rect):
                pix=page.get_pixmap(clip=rect,dpi=220,alpha=False)
                im=Image.frombytes('RGB',[pix.width,pix.height],pix.samples)
                preview=report_dir/(aid+'_candidate.jpg')
                smaller=im.copy();smaller.thumbnail((1200,1600));smaller.save(preview,'JPEG',quality=90)
                return im,ask_codex_bbox(acct,preview,item['question'],item.get('direction')or'')
            print('INSPECT '+aid+' '+item['reason']+' account='+acct,flush=True)
            image,bbox=vision(cand_rect);used=cand_rect
            if not bbox:
                wide=pymupdf.Rect(0,0,prect.width,min(prect.height,cand_rect.y1+10))
                if wide.height>cand_rect.height+40 or wide.width>cand_rect.width+40:
                    image,bbox=vision(wide);used=wide
            if not bbox:return None,'needs_review','No complete high-confidence figure identified'
            box=(max(0,int(bbox['x']*image.width)),max(0,int(bbox['y']*image.height)),
                 min(image.width,int((bbox['x']+bbox['width'])*image.width)),
                 min(image.height,int((bbox['y']+bbox['height'])*image.height)))
            if box[2]-box[0]<80 or box[3]-box[1]<50:return None,'needs_review','The candidate is too small'
            box,clipped=grow_to_whitespace(image,box)
            if clipped:return None,'needs_review','Figure still intersects a crop or source-window boundary'
            scale=72.0/220
            clip=pymupdf.Rect(used.x0+box[0]*scale,used.y0+box[1]*scale,used.x0+box[2]*scale,used.y0+box[3]*scale)
            if (bbox['kind']!='visual_options' and crop_has_option_text(page,clip)) or crop_has_duplicate_text_options(page,clip):
                return None,'needs_review','The crop includes text answer options'
            if image.crop(box).convert('L').point(lambda p:255 if p<INK_LEVEL else 0).getbbox() is None:
                return None,'needs_review','The candidate is blank'
            tight=trim_whitespace(image.crop(box),12)
            fw,fh=prect.width*220/72,prect.height*220/72
            if tight.height/fh>.70 or tight.width*tight.height/(fw*fh)>.65:
                return None,'needs_review','Crop exceeds the single-question area/height limits'
            dest=report_dir/(aid+'_tight.png');tight.save(dest,'PNG')
            entry={'appearance_id':aid,'canonical_id':item['canonical_id'],'page':item['page'],
                   'kind':bbox['kind'],'preview_path':str(dest.resolve()),'size':[tight.width,tight.height],
                   'document_id':item['document_id'],'document_sha256':item['document_sha256'],
                   'expected_snapshot':item['expected_snapshot'],'expected_snapshot_hash':item['expected_snapshot_hash'],
                   'crop_sha256':hashlib.sha256(dest.read_bytes()).hexdigest()}
            if args.publish:entry['figure_image']=upload_crop_to_oracle(dest)
            return entry,'ready',bbox['note']

    def worker(acct):
        while not interrupted():
            try:item=work.get_nowait()
            except queue.Empty:return
            try:
                entry,status,note=process(item,acct)
                with lock:
                    if entry:ready.append(entry)
                    stats['processed']+=1;stats[status]+=1
                    outcomes.append({'appearance_id':item['id'],'status':status,'note':note,'account':acct})
                    checkpoint()
                publish_ready()
            except Exception as exc:
                with lock:
                    stats['errors']+=1
                    outcomes.append({'appearance_id':item['id'],'status':'error','note':str(exc),'account':acct})
                    stop.set();checkpoint('error')
                return
            finally:work.task_done()
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(accts)) as pool:
        for future in [pool.submit(worker,acct) for acct in accts]:future.result()
    if not stats['errors']:publish_ready(force=True)
    with lock:
        final='error' if stats['errors'] else 'stopped' if interrupted() else 'completed'
        checkpoint(final)
    print('DONE '+json.dumps({'status':final,'report_dir':str(report_dir.resolve()),**stats}),flush=True)
    if stats['errors']:raise SystemExit(1)



if __name__ == "__main__":
    main()
