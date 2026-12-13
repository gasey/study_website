# Finna Question & Comprehension Cropping Guidelines

## Current executable workflow — 5 December 2026

Use Finna Hub **Prepare Diagram Crops** with explicitly selected accounts, scope
and limit. `acct1` is supported and is the current owner's chosen slot. Model names
from older handoffs are historical; the crop subprocess uses the selected login's
supported default vision model. Preparation saves previews and never auto-publishes.
Compare each original region and complete crop, select inspected targets, then use
**Publish inspected crops**. For CLI continuation use
`--publish-reviewed REPORT --reviewed-ids ID ...`; do not re-run a completed report.

The pipeline checks registered PDF SHA256, full snapshot equality before publication,
finite/high-confidence bounds, source boundary ink, actual added 12px padding,
blank images and duplicate text-option rows. Uncertain geometry stops for inspection.
Shared instruction paragraphs are not diagrams. A missing picture may mean a wrong
physical PDF page or an erroneous `hasDiagram` flag; inspect the original and repair
that prerequisite through the source-maintenance workflow. Never invent a figure.

New crops live at `images/crops/<sha256>.png`, and are mirrored before publication
to `/papers/figures/<sha256>.png`. The API now exposes that namespace. Immutable
asset bytes, source/provenance and publication receipts must remain available.
Crop repairs preserve official answer keys and do not certify answer correctness.
Completion and remaining audit scope: `reports/crop-repair-20261205/README.md`.


> **Purpose:** Ensure every diagram, figure, table, Data Interpretation (DI) chart, and comprehension passage in Finna is a **tight, clean crop of the exact relevant content** — **never a whole-page PDF render**.

---

## 1. Baseline Audit (2 Dec 2026 — Oracle Live Bank)

| Metric | Count | Notes |
| --- | ---: | --- |
| Total bank records | 82,758 | `mpsc_bank_v2.json` |
| `hasDiagram = true` | 4,475 | 4,441 have `figureImage`, 35 missing |
| Unique `figureImage` files | 1,256 | 0 missing on disk |
| **Full-page / multi-page suspects** | **682** | `54%` of unique files (mostly `images/page-renders/*.png`, e.g. `1132×1600`, `1241×1755`, `804×4548`) |
| Records with `passage` | 227 | Comprehension / shared-passage items |
| Records with `direction` | 9,594 | Includes DI / comprehension / grouped-instruction sets |

---

## 2. Hard Rules & Guardrails

1. **No Whole-Page Images:**
   - Never attach a full-page render (`images/page-renders/...`) as a question's `figureImage`.
   - **Auto-Reject Guardrail:** Reject any single-question diagram crop that covers **`> 70%` of the page height** or **`> 65%` of total page area** (unless explicitly flagged as a full-page DI/passage layout by a human reviewer).
2. **Exact Question Scope Only:**
   - A single-question crop must contain **only** the diagram/figure/table (and its immediate caption/labels) belonging to that question.
   - Strip surrounding unrelated questions, page headers/footers, watermarks, and page numbers.
3. **Comprehension & DI Shared-Block Rule:**
   - Group comprehension / DI questions by `(paper_id, direction/passage range)` (e.g. `Directions (Q.41–45)`).
   - **Crop once, attach to all:** Crop the shared passage/table/chart **once** and link the same content-addressed PNG (`images/crops/<sha256>.png`) to every question in the group.
   - **Never include the individual questions** (`41.`, `42.`, ...) inside the shared passage/chart crop unless a question's options themselves are visual diagrams.
4. **Column & Page-Break Stitching:**
   - If a comprehension passage or DI table splits across two columns or two consecutive pages, crop each half tightly and stitch them vertically with a clean `16px` white separator into a single PNG.
5. **Clean Visual Framing:**
   - Render source PDFs at **200–250 DPI** (crisp text & thin graph lines without bloated file sizes).
   - Auto-trim excess outer whitespace using pixel content bounding box + **`12px` uniform padding**.
   - Store all final crops content-addressed under `images/crops/<sha256>.png`.
6. **Atomic Publication Only:**
   - Never overwrite `mpsc_bank_v2.json` or DB rows with ad-hoc SQL.
   - Stage all `figureImage` updates through `queue_source_batch` → `publish-owner-review-batch.py` (with `ism-oracle-bank-review.timer` paused during the atomic publish and restarted immediately after).

---

## 3. Two-Stage Exact Cropping Pipeline

### Stage 1 — Deterministic PDF Text-Anchor Window (`PyMuPDF` / `fitz`)
1. Open the registered source PDF (`review_documents.source_file`) at the question's `page`.
2. Detect **1-column vs 2-column layout** from text-block x-coordinates.
3. Locate the exact anchor for the target question (`Q.12`, `12.`, `(12)`) and the next question (`13.`) in the same column.
   - For **comprehension / DI groups**, anchor from `Directions (Q.X–Y)` / `Read the following passage` down to the first question `X.`.
4. Extract a clean candidate sub-image covering only that column/vertical window (eliminating 60–85% of page clutter before vision runs).

### Stage 2 — Vision Tight-Box Refinement + Auto-Trim
1. Pass the Stage-1 candidate image (with a subtle coordinate grid overlay if needed) to a vision model (`gemini-4-neon-medium` or `gpt-6.1-sol`) with a strict JSON schema:
   ```json
   {
     "kind": "diagram | table | comprehension_passage | visual_options | none",
     "bbox_norm": [0.05, 0.12, 0.94, 0.68],
     "spans_next_column_or_page": false,
     "confidence": "high | medium | low",
     "note": "Brief description of what is inside the crop"
   }
   ```
2. Map `bbox_norm` back to pixel coordinates, crop, and run **whitespace auto-trim + `12px` padding**.
3. Run automated sanity checks:
   - Reject if `width < 80px` or `height < 50px` (blank/tiny crop).
   - Reject if `area_ratio > 0.65` of full page for single-question diagrams.
   - Reject if `confidence == "low"` → send to **Admin Crop QA queue**.

---

## 4. Rollout Plan

### Phase 1 — Missing Diagrams (`35` items)
- Run the 2-stage cropper on the `35` `hasDiagram` questions currently missing a `figureImage`.
- Visually verify all 35 in a quick HTML/Admin QA gallery and publish atomically.

### Phase 2 — Replace Whole-Page Renders (`682` unique files)
- Prioritize high-traffic general exams first (**MCS Prelims, UDC, LDC, Assistant, Group B, MES**).
- Re-crop all `images/page-renders/*.png` suspects into tight `images/crops/<sha256>.png` files.
- Publish in clean batches of `100` via `queue_source_batch` → `publish-owner-review-batch.py`.

### Phase 3 — Comprehension & DI Passages (`227` passage + grouped `direction` sets)
- Detect grouped `Directions (Q.X–Y)` ranges across papers.
- Crop each shared passage / DI chart once (stitching column/page breaks where needed) and attach to all linked questions.

### Phase 4 — Admin Visual QA Strip
- Add a lightweight **Before vs After** crop reviewer in Admin (`/admin/bank`) with 1-tap **Approve** / **Re-crop** / **Mark Unusable** for any medium/low-confidence crops.
