#!/usr/bin/env python3
"""Read-only 7-Check Whole-Bank Purity Audit Script.

Scans Postgres (`canonical_questions`, `appearances`, `question_classifications`,
`collection_papers`) for:
  1. Remaining boilerplate cross-domain subject overwrites (Guardrail T1).
  2. Specialist-collection forbidden subject leaks (Guardrail T2).
  3. Misplaced-paper collection leaks.
  4. Passage-dependent comprehension MCQs missing passage text (Guardrail C1).
  5. Stale internal source-image placeholder directions (Guardrail D1).
  6. Live descriptive essay/letter/précis/comprehension rows missing essay_kind.
  7. Live MCQ option/answer integrity defects (Guardrail M1).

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

            # 3. Misplaced-paper collection leaks (e.g. Computer Operator inside Veterinary Officer)
            cur.execute(
                """
                SELECT cp.collection_id, p.id, p.exam_name
                FROM collection_papers cp
                JOIN collections c ON c.id = cp.collection_id AND c.visibility = 'public'
                JOIN papers p ON p.id = cp.paper_id
                WHERE (p.exam_name ~* 'computer operator' AND cp.collection_id NOT IN ('computer-operator', 'group-b-non-gazetted', 'group-c', 'combined-non-gazetted'))
                   OR (p.exam_name ~* '\\bstaff nurse\\b' AND cp.collection_id NOT IN ('staff-nurse', 'group-b-non-gazetted'))
                   OR (p.exam_name ~* '\\bdental surgeon\\b' AND cp.collection_id NOT IN ('mizoram-health-service', 'group-b-gazetted', 'dental-surgeon'))
                   OR (p.exam_name ~* '\\bpharmacist\\b' AND cp.collection_id NOT IN ('pharmacist', 'group-b-non-gazetted'))
                ORDER BY cp.collection_id, p.id
                """
            )
            paper_leaks = [
                {"collection_id": r[0], "paper_id": r[1], "exam_name": r[2]}
                for r in cur.fetchall()
            ]

            # 4. Comprehension passage integrity audit (Guardrail C1)
            cur.execute(
                """
                SELECT q.id, LEFT(q.question, 90)
                FROM canonical_questions q
                LEFT JOIN question_classifications qc ON qc.question_id = q.id
                WHERE q.status = 'live'
                  AND q.type = 'mcq'
                  AND NULLIF(TRIM(q.passage), '') IS NULL
                  AND LENGTH(q.question) < 170
                  AND q.question ~* '\\y(according to the passage|in the passage|the passage suggests|the author of the passage|from the passage|above passage|given passage|this passage|the passage is about|title (for|of) the passage|tone of the passage|used in the passage|per the passage)\\y'
                  AND q.question !~* '(identify the part of speech|use the content to choose|what is the reference in this passage\\??\\s*$)'
                ORDER BY q.id
                """
            )
            missing_passages = [
                {"question_id": r[0], "stem": r[1]} for r in cur.fetchall()
            ]

            # 5. Stale internal source-image placeholder directions (Guardrail D1)
            cur.execute(
                """
                SELECT q.id, LEFT(q.question, 90)
                FROM canonical_questions q
                WHERE q.status = 'live'
                  AND (
                      q.direction ~* 'Read the printed question and all shared passages, tables and figures in the source image'
                      OR EXISTS (
                          SELECT 1
                            FROM appearances a
                           WHERE a.canonical_id = q.id
                             AND a.direction ~* 'Read the printed question and all shared passages, tables and figures in the source image'
                      )
                  )
                  AND (
                      NOT EXISTS (
                          SELECT 1
                            FROM appearances a
                           WHERE a.canonical_id = q.id
                             AND (COALESCE(a.has_diagram, FALSE) OR NULLIF(TRIM(a.figure_image), '') IS NOT NULL)
                      )
                      OR NULLIF(TRIM(q.passage), '') IS NOT NULL
                  )
                ORDER BY q.id
                """
            )
            stale_placeholder_directions = [
                {"question_id": r[0], "stem": r[1]} for r in cur.fetchall()
            ]

            # 6. Live descriptive essay/letter/précis/comprehension appearances missing essay_kind
            cur.execute(
                """
                SELECT a.id, a.canonical_id, LEFT(a.question, 90)
                FROM appearances a
                JOIN canonical_questions q ON q.id = a.canonical_id
                WHERE q.status = 'live'
                  AND a.type = 'descriptive'
                  AND a.essay_kind IS NULL
                  AND a.question ~* '(write an essay|write a pr[eé]cis|pr[eé]cis of the|write a (formal |informal )?letter|read the (following |given )?passages?)'
                ORDER BY a.id
                """
            )
            missing_essay_kinds = [
                {"appearance_id": r[0], "question_id": r[1], "stem": r[2]}
                for r in cur.fetchall()
            ]

            # 7. Live MCQ option/answer integrity audit (Guardrail M1)
            cur.execute(
                """
                SELECT q.id,
                       CASE
                           WHEN q.options IS NULL OR jsonb_typeof(q.options) <> 'array' OR jsonb_array_length(
                               CASE WHEN jsonb_typeof(q.options) = 'array' THEN q.options ELSE '[]'::jsonb END
                           ) < 2
                               THEN 'fewer-than-2-options'
                           WHEN EXISTS (
                               SELECT 1
                                 FROM jsonb_array_elements_text(
                                     CASE WHEN jsonb_typeof(q.options) = 'array' THEN q.options ELSE '[]'::jsonb END
                                 ) opt
                                WHERE NULLIF(TRIM(opt), '') IS NULL
                           )
                               THEN 'blank-option'
                           ELSE 'answer-not-in-options'
                       END AS reason,
                       LEFT(q.question, 90)
                FROM canonical_questions q
                WHERE q.status = 'live'
                  AND q.type = 'mcq'
                  AND (
                      q.options IS NULL
                      OR jsonb_typeof(q.options) <> 'array'
                      OR jsonb_array_length(
                          CASE WHEN jsonb_typeof(q.options) = 'array' THEN q.options ELSE '[]'::jsonb END
                      ) < 2
                      OR EXISTS (
                          SELECT 1
                            FROM jsonb_array_elements_text(
                                CASE WHEN jsonb_typeof(q.options) = 'array' THEN q.options ELSE '[]'::jsonb END
                            ) opt
                           WHERE NULLIF(TRIM(opt), '') IS NULL
                      )
                      OR (
                          q.answer_source IN ('official', 'key', 'derived')
                          AND NULLIF(TRIM(q.answer_text), '') IS NOT NULL
                          AND NOT EXISTS (
                              SELECT 1
                                FROM jsonb_array_elements_text(
                                    CASE WHEN jsonb_typeof(q.options) = 'array' THEN q.options ELSE '[]'::jsonb END
                                ) opt
                               WHERE opt = q.answer_text
                          )
                      )
                  )
                ORDER BY q.id
                """
            )
            mcq_integrity_issues = [
                {"question_id": r[0], "reason": r[1], "stem": r[2]}
                for r in cur.fetchall()
            ]

    return {
        "boilerplate_leak_total": sum(x["count"] for x in boilerplate_leaks),
        "boilerplate_leaks": boilerplate_leaks,
        "domain_leak_total": sum(x["count"] for x in domain_leaks),
        "domain_leaks": domain_leaks,
        "paper_leak_total": len(paper_leaks),
        "paper_leaks": paper_leaks,
        "missing_passage_total": len(missing_passages),
        "missing_passages": missing_passages[:25],
        "stale_placeholder_direction_total": len(stale_placeholder_directions),
        "stale_placeholder_directions": stale_placeholder_directions[:25],
        "missing_essay_kind_total": len(missing_essay_kinds),
        "missing_essay_kinds": missing_essay_kinds[:25],
        "mcq_integrity_total": len(mcq_integrity_issues),
        "mcq_integrity_issues": mcq_integrity_issues[:25],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit Finna question bank for whole-bank purity issues.")
    parser.add_argument("--dsn", default="dbname=mpsc", help="PostgreSQL connection string")
    parser.add_argument(
        "--fail-above",
        type=int,
        default=None,
        help="Exit non-zero if total issues across all 7 checks exceed this count",
    )
    args = parser.parse_args()
    report = run_audit(args.dsn)
    print(json.dumps(report, indent=2))
    if args.fail_above is not None:
        total = (
            report["boilerplate_leak_total"]
            + report["domain_leak_total"]
            + report["paper_leak_total"]
            + report["missing_passage_total"]
            + report["stale_placeholder_direction_total"]
            + report["missing_essay_kind_total"]
            + report["mcq_integrity_total"]
        )
        if total > args.fail_above:
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
