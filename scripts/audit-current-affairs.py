#!/usr/bin/env python3
"""
Audit & dry-run validator for Finna's Current Affairs Update Scheme.

Usage:
  # Audit overdue/expiring entities and unlinked dated questions in Postgres:
  python3 scripts/audit-current-affairs.py --days 30
  python3 scripts/audit-current-affairs.py --days 30 --json

  # Dry-run validate a Proposal JSON file against the exact FastAPI Pydantic schema:
  python3 scripts/audit-current-affairs.py --validate path/to/proposal.json

See docs/CURRENT_AFFAIRS_UPDATE_PROTOCOL.md for the full workflow.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API_DIR = ROOT / "api"


BUCKETS: list[tuple[str, re.Pattern[str]]] = [
    ("Mizoram Officeholders & State", re.compile(r"\b(mizoram|aizawl|chief minister|governor of mizoram|assembly speaker)\b", re.I)),
    ("Constitutional & Union Officeholders", re.compile(r"\b(chief justice|president|vice president|prime minister|speaker|attorney general|cag|election commissioner|governor|finance commission|upsc|niti aayog|chief of defence|army chief)\b", re.I)),
    ("Economy, RBI & Regulators", re.compile(r"\b(rbi|reserve bank|sebi|repo rate|budget|gdp|economic survey|gst|inflation)\b", re.I)),
    ("Global Indices & Rankings", re.compile(r"\b(index|ranking|rank|hunger|happiness|innovation|press freedom|gender gap|hdi|cpi|egdi)\b", re.I)),
    ("International Bodies", re.compile(r"\b(un secretary|united nations|world health organization|imf|world bank|unesco|wto|interpol|ioc|international olympic|g20|brics|asean)\b|\bWHO\b")),
    ("Science, Space & Schemes", re.compile(r"\b(isro|aditya|chandrayaan|gaganyaan|scheme|yojana|mission|pranam|talash)\b", re.I)),
]


def classify_bucket(text: str) -> str:
    for name, pat in BUCKETS:
        if pat.search(text):
            return name
    return "Other Dated Questions"


def validate_proposal(path: Path) -> int:
    sys.path.insert(0, str(API_DIR))
    try:
        from app.routers.current_affairs import Proposal
    except Exception as exc:
        print(f"ERROR: could not import Proposal schema from {API_DIR}: {exc}", file=sys.stderr)
        return 2

    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        model = Proposal.model_validate(raw)
    except Exception as exc:
        print(f"INVALID proposal ({path}):\n{exc}", file=sys.stderr)
        return 1

    print(
        f"VALID proposal: {model.name!r} "
        f"(kind={model.comparison.kind}, facts={len(model.facts)}, links={len(model.links)}, "
        f"entity_id={model.entity_id or 'NEW'}, base_version={model.base_version})"
    )
    return 0


def run_audit(days: int, limit: int, as_json: bool) -> int:
    try:
        import psycopg
        from psycopg.rows import dict_row
    except ImportError:
        print("ERROR: psycopg is required for --audit. Run with API venv python.", file=sys.stderr)
        return 2

    dsn = os.environ.get("DATABASE_URL") or "dbname=mpsc"
    cutoff = date.today() + timedelta(days=days)

    with psycopg.connect(dsn, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT e.id, e.name, e.jurisdiction, e.predicate, e.version,
                   r.id AS revision_id, r.payload,
                   (SELECT count(*)::int FROM current_affairs_links l WHERE l.revision_id = r.id) AS linked_questions
            FROM current_affairs_entities e
            JOIN current_affairs_revisions r ON r.id = e.live_revision
            WHERE r.state = 'published'
            ORDER BY e.name
            """
        )
        entities = cur.fetchall()

        expiring = []
        for e in entities:
            facts = (e.get("payload") or {}).get("facts") or []
            due_dates = [f.get("review_due") for f in facts if f.get("review_due")]
            earliest = min(due_dates) if due_dates else None
            status = "ok"
            if earliest:
                d_val = date.fromisoformat(earliest)
                if d_val < date.today():
                    status = "overdue"
                elif d_val <= cutoff:
                    status = "due_soon"
            if status != "ok":
                expiring.append({
                    "entity_id": e["id"],
                    "name": e["name"],
                    "version": e["version"],
                    "linked_questions": e["linked_questions"],
                    "earliest_review_due": earliest,
                    "status": status,
                })

        cur.execute(
            """
            SELECT q.id AS canonical_id,
                   q.question,
                   (SELECT a.id FROM appearances a WHERE a.canonical_id = q.id ORDER BY a.id LIMIT 1) AS sample_appearance_id,
                   (SELECT max(p.year) FROM appearances a JOIN papers p ON p.id = a.paper_id WHERE a.canonical_id = q.id) AS latest_year
            FROM canonical_questions q
            WHERE q.merged_into IS NULL
              AND q.question ~* '\\m(present|current|incumbent|currently|at present|recently appointed|newly appointed)\\M'
              AND q.question !~* '(present a |present the |present mizoram|current account|electric current|ocean current)'
              AND q.question ~* '(chief minister|governor|chief justice|president|vice president|union minister|state election commissioner|rbi|election commissioner|speaker|attorney general|cag|niti aayog|isro|upsc|finance commission|sebi|chief of defence|army chief|un secretary|imf|world bank|unesco|wto|ioc|global hunger|happiness report|innovation index|press freedom|gender gap|human development index|corruption perceptions)\\M'
              AND NOT EXISTS (
                SELECT 1
                FROM current_affairs_links l
                JOIN current_affairs_entities e ON e.live_revision = l.revision_id
                WHERE l.canonical_id = q.id
              )
            ORDER BY latest_year DESC NULLS LAST, q.id
            LIMIT %s
            """,
            (limit,),
        )
        candidates = cur.fetchall()

    grouped: dict[str, list[dict]] = {}
    for row in candidates:
        b = classify_bucket(row["question"] or "")
        grouped.setdefault(b, []).append({
            "canonical_id": row["canonical_id"],
            "sample_appearance_id": row["sample_appearance_id"],
            "latest_year": row["latest_year"],
            "question_preview": (row["question"] or "").replace("\n", " ")[:140],
        })

    report = {
        "as_of": date.today().isoformat(),
        "review_window_days": days,
        "live_entities_total": len(entities),
        "expiring_or_overdue_entities": expiring,
        "unlinked_dated_candidates_sampled": len(candidates),
        "unlinked_by_bucket": {k: len(v) for k, v in grouped.items()},
        "candidates": grouped,
    }

    if as_json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 0

    print(f"Current Affairs Audit ({report['as_of']})")
    print(f"  Live published entities : {report['live_entities_total']}")
    print(f"  Overdue / due <= {days}d   : {len(expiring)}")
    for item in expiring:
        print(f"    - [{item['status'].upper()}] {item['name']} (v{item['version']}, due {item['earliest_review_due']}, {item['linked_questions']} Qs)")
    print(f"  Unlinked dated Qs found : {len(candidates)} (limit={limit})")
    for bucket, rows in grouped.items():
        print(f"    - {bucket}: {len(rows)}")
        for r in rows[:3]:
            print(f"        · ({r['latest_year'] or '?'}) {r['canonical_id']}: {r['question_preview']}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Audit & validate Finna Current Affairs updates.")
    ap.add_argument("--validate", type=Path, help="Validate a Proposal JSON file against Proposal Pydantic model.")
    ap.add_argument("--days", type=int, default=30, help="Flag entities whose review_due falls within N days (default: 30).")
    ap.add_argument("--limit", type=int, default=120, help="Max unlinked dated question candidates to fetch (default: 120).")
    ap.add_argument("--json", action="store_true", help="Output machine-readable JSON (ideal for AI agents).")
    args = ap.parse_args()
    if args.validate:
        return validate_proposal(args.validate)
    return run_audit(args.days, args.limit, args.json)


if __name__ == "__main__":
    raise SystemExit(main())
