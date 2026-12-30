#!/usr/bin/env python3
"""Read-only Taxonomy Leak Audit Script.

Scans Postgres (`question_classifications` + `collection_papers`) for:
  1. Remaining boilerplate cross-domain subject overwrites (Guardrail T1).
  2. Specialist-collection forbidden subject leaks (Guardrail T2).

Usage:
  python3 scripts/audit_taxonomy_leaks.py --dsn "dbname=mpsc" [--fail-above 0]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API_ROOT))

import psycopg
from app.services.taxonomy_guardrail import (
    CLOSE_SIBLING_PAIRS,
    COLLECTION_FORBIDDEN_SUBJECTS,
)


def run_audit(dsn: str) -> dict:
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            # 1. Boilerplate cross-domain leaks
            cur.execute(
                """
                SELECT cr.baseline->'record'->'classification'->>'subject_id' AS old_subj,
                       qc.subject_id AS new_subj,
                       COUNT(*) AS n
                FROM question_classifications qc
                JOIN contribution_revisions cr
                  ON qc.evidence = 'Published review ' || cr.contribution_id
                 AND cr.revision = 1
                WHERE cr.payload->>'rationale' ~ 'Question ([0-9]+|None|W[0-9]+) assesses '
                  AND NULLIF(cr.baseline->'record'->'classification'->>'subject_id', '') IS NOT NULL
                  AND (cr.baseline->'record'->'classification'->>'subject_id') <> qc.subject_id
                GROUP BY 1, 2
                ORDER BY 3 DESC
                """
            )
            boilerplate_leaks = []
            for old_s, new_s, n in cur.fetchall():
                if (old_s, new_s) in CLOSE_SIBLING_PAIRS:
                    continue
                if old_s == "medicine" and new_s == "nursing":
                    continue
                boilerplate_leaks.append(
                    {"old_subject": old_s, "new_subject": new_s, "count": int(n)}
                )

            # 2. Collection forbidden-subject leaks
            domain_leaks = []
            for col_id, forbidden in sorted(COLLECTION_FORBIDDEN_SUBJECTS.items()):
                cur.execute(
                    """
                    SELECT qc.subject_id, COUNT(DISTINCT a.canonical_id) AS n
                    FROM collection_papers cp
                    JOIN appearances a ON a.paper_id = cp.paper_id
                    JOIN question_classifications qc ON qc.question_id = a.canonical_id
                    WHERE cp.collection_id = %s
                      AND qc.subject_id = ANY(%s)
                    GROUP BY qc.subject_id
                    ORDER BY n DESC
                    """,
                    (col_id, list(forbidden)),
                )
                for subj, n in cur.fetchall():
                    if int(n) > 0:
                        domain_leaks.append(
                            {
                                "collection_id": col_id,
                                "forbidden_subject": subj,
                                "count": int(n),
                            }
                        )

    return {
        "boilerplate_leak_total": sum(x["count"] for x in boilerplate_leaks),
        "boilerplate_leaks": boilerplate_leaks,
        "domain_leak_total": sum(x["count"] for x in domain_leaks),
        "domain_leaks": domain_leaks,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit Finna question bank for taxonomy leaks.")
    parser.add_argument("--dsn", default="dbname=mpsc", help="PostgreSQL connection string")
    parser.add_argument(
        "--fail-above",
        type=int,
        default=None,
        help="Exit non-zero if boilerplate_leak_total + domain_leak_total exceeds this count",
    )
    args = parser.parse_args()
    report = run_audit(args.dsn)
    print(json.dumps(report, indent=2))
    if args.fail_above is not None:
        total = report["boilerplate_leak_total"] + report["domain_leak_total"]
        if total > args.fail_above:
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
