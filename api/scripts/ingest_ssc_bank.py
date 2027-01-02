#!/usr/bin/env python3
"""Phase E — Load Finna's standalone `ssc_bank_v1.json` into Postgres under hidden scope `ssc`.

Enforces all 5 owner decisions (D1–D5):
- D1: Explanations are NULL (coaching prose never enters the DB).
- D2: answer_source is strictly 'derived' or 'none' (never official).
- D3: All 11 papers carry exam_scope_id='ssc' and exam_type='Compilation'.
- D4: Exact normalized stem overlaps with MPSC are recorded as blocked
      `dupe_candidates` rows (`blocked=true`), making cross-exam merges impossible
      at the DB constraint level (`dc_blocked_cannot_merge`).
- D5: `exam_scopes` row `'ssc'` stays `launch_enabled=false, listing='hidden'`,
      and `question_classifications` rows land with `review_status='pending'`.

Idempotent: deterministic IDs with ON CONFLICT DO NOTHING.
Dry-run by default; pass --apply to write.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

import psycopg

DEFAULT_ARTIFACT = Path(
    "/home/hruaia/workspace/projects/personal/finna/data/ssc/ssc_bank_v1.json"
)


def norm_text(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def run(artifact_path: Path, dsn: str, apply: bool) -> dict:
    data = json.loads(artifact_path.read_text(encoding="utf-8"))
    assert data.get("exam_scope_id") == "ssc", "Artifact exam_scope_id must be 'ssc'"
    papers = data["papers"]
    sittings = data["sittings"]
    questions = data["questions"]

    stats = Counter()

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            # Verify Phase A migration 0185 is present and 'ssc' is registered
            cur.execute("SELECT launch_enabled, listing FROM exam_scopes WHERE id = 'ssc'")
            row = cur.fetchone()
            if not row:
                raise RuntimeError("exam_scopes row 'ssc' not found — apply migration 0185 first")
            ssc_launch_enabled, ssc_listing = row

            # Build MPSC live stem index for D4 cross-exam blocked dupe_candidates
            cur.execute(
                """
                SELECT DISTINCT q.id, q.question
                  FROM canonical_questions q
                  JOIN appearances a ON a.canonical_id = q.id
                  JOIN papers p ON p.id = a.paper_id
                 WHERE q.status = 'live'
                   AND p.exam_scope_id = 'mizoram-recruitment'
                """
            )
            mpsc_by_stem: dict[str, str] = {}
            for m_id, m_q in cur.fetchall():
                n = norm_text(m_q)
                if len(n) >= 12 and n not in mpsc_by_stem:
                    mpsc_by_stem[n] = m_id

            if apply:
                # 1. Insert 11 Compilation papers
                for p in papers:
                    cur.execute(
                        """
                        INSERT INTO papers (
                            id, exam_type, exam_name, post, paper_subject,
                            kind, source_file, exam_scope_id, created_at
                        ) VALUES (
                            %s, 'Compilation', %s, %s, %s,
                            'mcq', %s, 'ssc', now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            p["id"],
                            p["exam_name"],
                            p["post"],
                            p["paper_subject"],
                            p["source_file"],
                        ),
                    )
                    stats["papers_inserted"] += cur.rowcount

                # 2. Insert normalized SSC sittings
                for s in sittings:
                    cur.execute(
                        """
                        INSERT INTO sittings (
                            id, exam_name, exam_type, year,
                            exam_scope_id, exam_family, tier, held_on, shift
                        ) VALUES (
                            %s, %s, 'Compilation', %s,
                            'ssc', %s, %s, %s, %s
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            s["id"],
                            s["exam_name"],
                            s.get("year"),
                            s.get("exam_family"),
                            s.get("tier"),
                            s.get("held_on"),
                            s.get("shift"),
                        ),
                    )
                    stats["sittings_inserted"] += cur.rowcount

            # 3. Insert canonical_questions, appearances, appearance_sittings, pending classifications, D4 dupe_candidates
            for q in questions:
                # Re-assert D1 & D2 at the DB boundary
                assert q.get("explanation") is None, f"D1 violation: explanation present on {q['canonical_id']}"
                assert q.get("answer_source") in ("derived", "none"), f"D2 violation on {q['canonical_id']}"

                cq_id = q["canonical_id"]
                ap_id = q["appearance_id"]
                n_stem = q.get("stem_norm") or norm_text(q["question"])[:300]
                mpsc_match = mpsc_by_stem.get(norm_text(q["question"]))
                if mpsc_match:
                    stats["d4_cross_exam_dupes_found"] += 1

                stats["questions_checked"] += 1
                stats["sittings_links_checked"] += len(q.get("sittings") or [])

                if not apply:
                    continue

                cur.execute(
                    """
                    INSERT INTO canonical_questions (
                        id, type, question, options, answer_text, answer_source,
                        subject, subject_source, topic, status,
                        explanation, times_asked, first_year, last_year,
                        stem_norm, created_at, updated_at
                    ) VALUES (
                        %s, 'mcq', %s, %s::jsonb, %s, %s,
                        %s, 'paper', %s, 'live',
                        NULL, %s, %s, %s,
                        %s, now(), now()
                    )
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        cq_id,
                        q["question"],
                        json.dumps(q["options"], ensure_ascii=False),
                        q.get("answer_text"),
                        q["answer_source"],
                        q["subject_label"],
                        q["topic_label"],
                        q["times_asked"],
                        q.get("first_year"),
                        q.get("last_year"),
                        n_stem,
                    ),
                )
                stats["cq_inserted"] += cur.rowcount

                cur.execute(
                    """
                    INSERT INTO appearances (
                        id, paper_id, type, qnum, qnum_seq,
                        question, options, answer_index, answer_source,
                        subject, topic, explanation,
                        canonical_id, is_primary, created_at
                    ) VALUES (
                        %s, %s, 'mcq', %s, %s,
                        %s, %s::jsonb, %s, %s,
                        %s, %s, NULL,
                        %s, true, now()
                    )
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (
                        ap_id,
                        q["paper_id"],
                        q["qnum"],
                        q["qnum_seq"],
                        q["question"],
                        json.dumps(q["options"], ensure_ascii=False),
                        q.get("answer_index"),
                        q["answer_source"],
                        q["subject_label"],
                        q["topic_label"],
                        cq_id,
                    ),
                )
                stats["ap_inserted"] += cur.rowcount

                for sit in q.get("sittings") or []:
                    cur.execute(
                        """
                        INSERT INTO appearance_sittings (appearance_id, sitting_id, raw_label)
                        VALUES (%s, %s, %s)
                        ON CONFLICT (appearance_id, sitting_id) DO NOTHING
                        """,
                        (ap_id, sit["sitting_id"], sit["raw_label"]),
                    )
                    stats["appearance_sittings_inserted"] += cur.rowcount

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
                        '2.3', 'manual', 'pending',
                        0.85, %s, true, now()
                    )
                    ON CONFLICT (question_id) DO NOTHING
                    """,
                    (
                        cq_id,
                        q["subject_id"],
                        q["subject_label"],
                        q["topic_id"],
                        q["topic_label"],
                        f"SSC Compilation subject import ({q['paper_id']})",
                    ),
                )
                stats["qc_inserted"] += cur.rowcount

                # D4: record blocked cross-exam duplicate link (never merge!)
                if mpsc_match and mpsc_match != cq_id:
                    a_id, b_id = (mpsc_match, cq_id) if mpsc_match < cq_id else (cq_id, mpsc_match)
                    cur.execute(
                        """
                        INSERT INTO dupe_candidates (a_id, b_id, tier, similarity, checks, blocked)
                        VALUES (%s, %s, 'exact', 1.0000, %s::jsonb, true)
                        ON CONFLICT (a_id, b_id) DO NOTHING
                        """,
                        (
                            a_id,
                            b_id,
                            json.dumps(
                                {
                                    "cross_exam": True,
                                    "scopes": ["mizoram-recruitment", "ssc"],
                                    "reason": "Owner Decision D4: link overlaps only, never merge across exams",
                                }
                            ),
                        ),
                    )
                    stats["d4_dupe_candidates_inserted"] += cur.rowcount

            if apply:
                conn.commit()

    return {
        "apply": apply,
        "ssc_scope_state": {"launch_enabled": ssc_launch_enabled, "listing": ssc_listing},
        "artifact": str(artifact_path),
        "stats": dict(stats),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--artifact", type=Path, default=DEFAULT_ARTIFACT)
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    print(json.dumps(run(args.artifact, args.dsn, args.apply), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
