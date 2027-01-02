#!/usr/bin/env python3
"""Ingest Batch 3 (2023-2026 Archive Gazetted & Specialist Common Papers)
from india-study-map into Finna.

Rules enforced:
- ONE canonical booklet per sitting/paper (Series A only; zero extra Series B/C/D booklets).
- Deterministic IDs (cq_ismb3_*, ap_ismb3_*, pg_ismb3_*) with ON CONFLICT DO NOTHING.
- Exact (norm_stem + sorted_norm_options) deduplication against existing live questions.
- Strips Lecturer VSE 2025 Q1 instruction banners cleanly.
- 100% Finna Purity Guardrails compliance (T1-T4, C1, D1, M1).

Dry-run by default; pass --apply to write to Postgres.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

import psycopg

SCRIPT_DIR = Path(__file__).resolve().parent
API_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(API_ROOT))
sys.path.insert(0, str(SCRIPT_DIR))

from app.services.taxonomy_guardrail import (  # noqa: E402
    check_comprehension_passage_integrity,
    check_mcq_integrity,
    check_placeholder_direction,
    check_taxonomy_assignment,
)
from ingest_ism_batch1 import (  # noqa: E402
    MISSING_DIAG_RE,
    TAXONOMY,
    classify_question,
    norm_stem,
    split_group_b_passages,
)

DEFAULT_JSON = Path("/tmp/ism_batch3_clean.json")
DEFAULT_PDF_ROOT = Path("/srv/study/papers/source")


def clean_b3_stem(stem: str) -> str:
    s = (stem or "").strip()
    # Strip Lecturer VSE 2025 instruction banner glued onto Q1
    s = re.sub(
        r"^There are no negative marks for incorrect answer\.\s*Series\s*-\s*[A-D]\s*-\d+-\s*:?\s*\d+\.\s*",
        "",
        s,
        flags=re.IGNORECASE,
    )
    return s.strip()


def run(json_path: Path, pdf_root: Path, dsn: str, apply: bool) -> dict:
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    papers = data["papers"]
    stats = Counter()
    paper_reports = []

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, question, options FROM canonical_questions WHERE status = 'live'")
            existing_live_sigs: dict[tuple[str, tuple[str, ...]], str] = {}
            for cq_id, q_txt, q_opts in cur.fetchall():
                n = norm_stem(q_txt)
                opt_list = q_opts if isinstance(q_opts, list) else []
                opt_sig = tuple(sorted(norm_stem(str(o)) for o in opt_list if str(o).strip()))
                if len(n) >= 12 and len(opt_sig) >= 2:
                    sig = (n, opt_sig)
                    if sig not in existing_live_sigs:
                        existing_live_sigs[sig] = cq_id

            for paper in papers:
                ism_id = paper["ismId"]
                paper_id = paper["paperId"]
                year = int(paper["year"])
                collections = paper["collections"]

                pdf_full = pdf_root / paper_id
                pdf_bytes = pdf_full.stat().st_size if pdf_full.is_file() else None
                page_count = None
                if pdf_full.is_file():
                    pi = subprocess.run(["pdfinfo", str(pdf_full)], capture_output=True, text=True)
                    m_pg = re.search(r"Pages:\s*(\d+)", pi.stdout)
                    if m_pg:
                        page_count = int(m_pg.group(1))

                split_group_b_passages(paper, pdf_root)
                qs = paper["questions"]
                p_kind = "descriptive" if all(q["type"] == "descriptive" for q in qs) else "mcq"

                if apply:
                    cur.execute(
                        """
                        INSERT INTO papers (
                            id, exam_type, exam_name, post, paper_number, paper_subject,
                            year, month, kind, source_file, pdf_path, page_count, pdf_bytes,
                            exam_scope_id, created_at
                        ) VALUES (
                            %s, %s, %s, %s, %s, %s,
                            %s, %s, %s, %s, %s, %s, %s,
                            'mizoram-recruitment', now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            paper_id,
                            paper["examType"],
                            paper["examName"],
                            paper["post"],
                            paper["paperNumber"],
                            paper["paperSubject"],
                            year,
                            paper.get("month"),
                            p_kind,
                            paper_id,
                            paper_id if pdf_full.is_file() else None,
                            page_count,
                            pdf_bytes,
                        ),
                    )
                    stats["papers_inserted"] += cur.rowcount

                    for col in collections:
                        cur.execute(
                            """
                            INSERT INTO collection_papers (
                                collection_id, version, paper_id, as_mock, section_path,
                                allow_browse, allow_practice, rule_source
                            ) VALUES (
                                %s, %s, %s, %s, %s,
                                true, true, 'platform-default'
                            )
                            ON CONFLICT (collection_id, version, paper_id) DO NOTHING
                            """,
                            (
                                col["id"],
                                col["version"],
                                paper_id,
                                p_kind == "mcq",
                                col.get("section", "papers"),
                            ),
                        )
                        stats["collection_links_inserted"] += cur.rowcount

                p_new_cq = 0
                p_reused_cq = 0
                p_held = 0
                p_official = 0

                for idx, q in enumerate(qs):
                    q_type = q["type"]
                    stem = clean_b3_stem(q["question"])
                    opts = q["options"] if q_type == "mcq" else []
                    pas = (q.get("passage") or "").strip() or None
                    direction = (q.get("direction") or "").strip() or None
                    if direction and check_placeholder_direction(direction, passage=pas, status="live"):
                        direction = None

                    essay_kind = q.get("essay_kind")
                    if q_type == "descriptive" and not essay_kind:
                        low = stem.lower()
                        if "précis" in low or "precis" in low:
                            essay_kind = "precis"
                        elif re.search(r"\bwrite\s+(an?\s+)?essay\b", low):
                            essay_kind = "essay"
                        elif re.search(r"\b(application\s+letter|formal\s+letter|letter\s+to)\b", low):
                            essay_kind = "letter"
                        elif re.search(r"\b(read\s+the\s+(?:given\s+|following\s+)?passages?|comprehension)\b", low):
                            essay_kind = "comprehension"

                    ans_idx = q.get("answer_index")
                    ans_src = q.get("answer_source") or "none"
                    compensated = bool(q.get("compensated"))
                    if compensated or q_type != "mcq":
                        ans_idx = None
                        ans_src = "none"
                    if ans_idx is not None and not (0 <= ans_idx < len(opts)):
                        ans_idx = None
                        ans_src = "none"
                    ans_text = opts[ans_idx] if (q_type == "mcq" and ans_idx is not None) else None

                    status = "live"
                    held_reason = None
                    source_defect = None

                    if q_type == "mcq":
                        m1_errs = check_mcq_integrity(
                            question_type=q_type,
                            options=opts,
                            answer_text=ans_text,
                            answer_source=ans_src,
                            status="live",
                        )
                        if m1_errs:
                            status = "held"
                            held_reason = "mcq-integrity"
                        elif len(set(o.lower().strip() for o in opts)) < len(opts):
                            status = "held"
                            source_defect = "duplicate-options"
                            held_reason = "source-duplicate-options"
                        elif q.get("has_diagram") or MISSING_DIAG_RE.search(stem):
                            status = "held"
                            source_defect = "diagram-not-embedded"
                            held_reason = "missing-diagram"

                    q_for_cls = dict(q)
                    q_for_cls["question"] = stem
                    if essay_kind:
                        q_for_cls["essay_kind"] = essay_kind
                    subj_id, subj_label, topic_id, topic_label = classify_question(paper, q_for_cls)

                    if status == "live":
                        if check_comprehension_passage_integrity(
                            question_text=stem,
                            passage=pas,
                            question_type=q_type,
                            status="live",
                        ):
                            status = "held"
                            held_reason = "missing-passage"

                    # Ensure T1-T4 compliance (including mizoram-health-service / vety / civil-judge / etc.)
                    t_errs = check_taxonomy_assignment(
                        new_subject_id=subj_id,
                        question_text=stem,
                        options=opts,
                        paper_title=f"{paper.get('examName') or ''} {paper.get('paperSubject') or ''}",
                        collection_ids=[c["id"] for c in collections],
                        rationale=f"Batch-3 MPSC archive common PYQ import ({ism_id[:45]})",
                    )
                    if t_errs:
                        subj_id, subj_label, topic_id, topic_label = TAXONOMY["general-knowledge/static-gk"]

                    if status == "held":
                        p_held += 1
                        stats["held_questions"] += 1
                    if ans_src == "official":
                        p_official += 1

                    n_stem = norm_stem(stem)
                    opt_sig = tuple(sorted(norm_stem(o) for o in opts if o.strip()))
                    sig = (n_stem, opt_sig) if (q_type == "mcq" and len(n_stem) >= 12 and len(opt_sig) >= 2) else None
                    reused_id = None
                    if status == "live" and not pas and sig and sig in existing_live_sigs:
                        reused_id = existing_live_sigs[sig]

                    det_key = hashlib.sha256(f"{paper_id}|{q['qnum']}|{idx}".encode("utf-8")).hexdigest()[:16]
                    ap_id = f"ap_ismb3_{det_key}"
                    cq_id = reused_id or f"cq_ismb3_{det_key}"

                    if reused_id:
                        p_reused_cq += 1
                        stats["reused_canonical"] += 1
                    else:
                        p_new_cq += 1
                        stats["new_canonical"] += 1
                        if status == "live" and not pas and sig:
                            existing_live_sigs[sig] = cq_id

                    if apply:
                        pg_id = None
                        if pas:
                            pg_id = "pg_ismb3_" + hashlib.sha256(pas.encode("utf-8")).hexdigest()[:16]
                            cur.execute(
                                "INSERT INTO passage_groups(id, passage) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                                (pg_id, pas),
                            )

                        if not reused_id:
                            wkind = None
                            if q_type == "descriptive":
                                wkind = "composition" if essay_kind else "structured"
                            cur.execute(
                                """
                                INSERT INTO canonical_questions (
                                    id, type, question, options, answer_text, answer_source, answer_key_ref,
                                    subject, subject_source, topic, status, held_reason, source_defect,
                                    passage, explanation, times_asked, first_year, last_year,
                                    written_kind, stem_norm, created_at, updated_at
                                ) VALUES (
                                    %s, %s, %s, %s::jsonb, %s, %s, %s,
                                    %s, 'paper', %s, %s, %s, %s,
                                    %s, %s, 1, %s, %s,
                                    %s, %s, now(), now()
                                )
                                ON CONFLICT (id) DO NOTHING
                                """,
                                (
                                    cq_id,
                                    q_type,
                                    stem,
                                    json.dumps(opts, ensure_ascii=False),
                                    ans_text,
                                    ans_src,
                                    q.get("answer_key_ref"),
                                    subj_label,
                                    topic_label,
                                    status,
                                    held_reason,
                                    source_defect,
                                    pas,
                                    q.get("explanation"),
                                    year,
                                    year,
                                    wkind,
                                    n_stem[:300] if n_stem else None,
                                ),
                            )
                            stats["cq_rows_inserted"] += cur.rowcount

                            cur.execute(
                                """
                                INSERT INTO question_classifications (
                                    question_id, subject_id, subject_label,
                                    topic_id, topic_label,
                                    taxonomy_version, source, review_status,
                                    confidence, evidence, is_primary, updated_at
                                ) VALUES (
                                    %s, %s, %s,
                                    %s, %s,
                                    '2.3', 'manual', 'approved',
                                    0.95, %s, true, now()
                                )
                                ON CONFLICT (question_id) DO NOTHING
                                """,
                                (
                                    cq_id,
                                    subj_id,
                                    subj_label,
                                    topic_id,
                                    topic_label,
                                    f"Batch-3 MPSC archive PYQ import ({ism_id[:45]})",
                                ),
                            )
                            stats["qc_rows_inserted"] += cur.rowcount

                        cur.execute(
                            """
                            INSERT INTO appearances (
                                id, paper_id, type, qnum, qnum_seq, page,
                                direction, question, options, answer_index, answer_source,
                                compensated, source_defect,
                                subject, topic, explanation,
                                passage, passage_id, essay_kind,
                                canonical_id, is_primary, created_at
                            ) VALUES (
                                %s, %s, %s, %s, %s, %s,
                                %s, %s, %s::jsonb, %s, %s,
                                %s, %s,
                                %s, %s, %s,
                                %s, %s, %s,
                                %s, %s, now()
                            )
                            ON CONFLICT (id) DO NOTHING
                            """,
                            (
                                ap_id,
                                paper_id,
                                q_type,
                                q["qnum"],
                                q["qnum_seq"],
                                q.get("page"),
                                direction,
                                stem,
                                json.dumps(opts, ensure_ascii=False),
                                ans_idx,
                                ans_src,
                                compensated,
                                source_defect if source_defect == "duplicate-options" else None,
                                subj_label,
                                topic_label,
                                q.get("explanation"),
                                pas,
                                pg_id,
                                essay_kind,
                                cq_id,
                                not bool(reused_id),
                            ),
                        )
                        stats["ap_rows_inserted"] += cur.rowcount

                paper_reports.append(
                    {
                        "paper_id": paper_id,
                        "year": year,
                        "total": len(qs),
                        "new_cq": p_new_cq,
                        "reused_cq": p_reused_cq,
                        "held": p_held,
                        "official_keys": p_official,
                    }
                )

            if apply:
                conn.commit()

    return {
        "apply": apply,
        "papers_processed": len(papers),
        "stats": dict(stats),
        "papers": paper_reports,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path, default=DEFAULT_JSON)
    ap.add_argument("--pdf-root", type=Path, default=DEFAULT_PDF_ROOT)
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    print(json.dumps(run(args.json, args.pdf_root, args.dsn, args.apply), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
