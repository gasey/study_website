#!/usr/bin/env python3
"""Read-only dry-run audit for Finna Non-MCQ extraction across v1 priority domains.

Usage:
    DATABASE_URL=postgresql://... finna/api/.venv/bin/python finna/scripts/audit-non-mcq-yield.py
    DATABASE_URL=postgresql://... finna/api/.venv/bin/python finna/scripts/audit-non-mcq-yield.py --samples 10 --json-out /tmp/non-mcq-audit.json

Zero writes: opens a READ ONLY PostgreSQL transaction against v_scorable, appearances, papers, and v_question_paths.
"""
from __future__ import annotations

import argparse
import json
import os
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

API_DIR = Path(__file__).resolve().parent.parent / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

import psycopg
from psycopg.rows import dict_row

from app.config import settings
from app.services.non_mcq_extractor import classify_question, load_policy


QUERY = """
WITH primary_app AS (
    SELECT DISTINCT ON (x.canonical_id)
        x.canonical_id,
        x.direction AS appearance_direction,
        x.passage AS appearance_passage,
        x.has_diagram AS appearance_has_diagram,
        x.figure_image AS appearance_figure_image
    FROM appearances x
    JOIN papers xp ON xp.id = x.paper_id
    WHERE xp.exam_scope_id = 'mizoram-recruitment'
    ORDER BY x.canonical_id, x.is_primary DESC, x.id
),
q_tax AS (
    SELECT
        question_id,
        ARRAY_REMOVE(
            ARRAY_AGG(DISTINCT subject_id)
            || ARRAY_AGG(DISTINCT topic_id)
            || ARRAY_AGG(DISTINCT subtopic_id),
            NULL
        ) AS taxonomy_ids
    FROM v_question_paths
    GROUP BY question_id
)
SELECT
    v.id,
    v.question,
    v.options,
    v.answer_text,
    v.direction,
    v.passage,
    a.appearance_direction,
    a.appearance_passage,
    a.appearance_has_diagram,
    a.appearance_figure_image,
    t.taxonomy_ids
FROM v_scorable v
JOIN primary_app a ON a.canonical_id = v.id
JOIN q_tax t ON t.question_id = v.id
WHERE jsonb_array_length(v.options) BETWEEN 2 AND 6
  AND v.options ? v.answer_text
"""


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only dry-run audit for Non-MCQ extraction.")
    parser.add_argument("--database-url", default=os.environ.get("DATABASE_URL") or settings.database_url)
    parser.add_argument("--samples", type=int, default=5, help="Random auto_approved samples to print per domain.")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--json-out", default="", help="Optional path to write full JSON summary.")
    args = parser.parse_args()

    policy = load_policy()
    rng = random.Random(args.seed)

    domain_totals: Counter[str] = Counter()
    domain_status: dict[str, Counter[str]] = defaultdict(Counter)
    domain_modes: dict[str, Counter[str]] = defaultdict(Counter)
    reject_reasons: dict[str, Counter[str]] = defaultdict(Counter)
    rewrite_counts: Counter[str] = Counter()
    approved_pool: dict[str, list[dict]] = defaultdict(list)

    with psycopg.connect(args.database_url, row_factory=dict_row, connect_timeout=10) as conn:
        conn.read_only = True
        with conn.cursor() as cur:
            cur.execute(QUERY)
            rows = cur.fetchall()

    for row in rows:
        res = classify_question(row, row.get("taxonomy_ids") or [], policy)
        if res.domain is None:
            continue
        dom = res.domain
        domain_totals[dom] += 1
        domain_status[dom][res.status] += 1
        if res.status == "rejected":
            reject_reasons[dom][res.reject_reason or "unknown"] += 1
            if res.rewrite_candidate:
                rewrite_counts[dom] += 1
        else:
            for m in res.eligible_modes:
                domain_modes[dom][m] += 1
            if res.status == "auto_approved":
                approved_pool[dom].append(res.to_dict())

    print(f"=== Finna Non-MCQ Dry-Run Audit ({policy['ruleset_version']}) ===")
    print(f"Total v_scorable rows scanned: {len(rows)}\n")

    summary: dict[str, dict] = {}
    for dom in policy["priority_domains"]:
        total = domain_totals[dom]
        auto_ok = domain_status[dom]["auto_approved"]
        draft = domain_status[dom]["draft"]
        rej = domain_status[dom]["rejected"]
        pct = (100.0 * auto_ok / total) if total else 0.0
        print(f"[{dom}] total={total} | auto_approved={auto_ok} ({pct:.1f}%) | draft={draft} | rejected={rej} (rewrite_candidates={rewrite_counts[dom]})")
        print(f"  modes: fill_blank={domain_modes[dom]['fill_blank']} | single_answer={domain_modes[dom]['single_answer']} | reveal_recall={domain_modes[dom]['reveal_recall']}")
        top_rej = reject_reasons[dom].most_common(5)
        if top_rej:
            print("  top rejects:", ", ".join(f"{k}={v}" for k, v in top_rej))

        pool = approved_pool[dom]
        picks = rng.sample(pool, min(args.samples, len(pool))) if pool else []
        for p in picks:
            print(f"    + ({','.join(p['eligible_modes'])}, {p['answer_type']}, conf={p['confidence']}) Q: {p['prompt_text'][:100]} -> A: {p['answer_canonical']} | aliases={p['answer_aliases'][:4]}")
        print()

        summary[dom] = {
            "total": total,
            "status": dict(domain_status[dom]),
            "modes": dict(domain_modes[dom]),
            "rewrite_candidates": rewrite_counts[dom],
            "top_reject_reasons": dict(top_rej),
            "samples": picks,
        }

    if args.json_out:
        Path(args.json_out).write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"Wrote JSON report to {args.json_out}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
