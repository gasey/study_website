#!/usr/bin/env python3
"""Token-efficient batched worked-solution generator for Objective Written questions.

Runs against PostgreSQL using the server's configured free-tier providers
(Gemini Free / Groq Free) in compact batches of 10-15 questions per call.
Every generated solution is validated by `api/app/services/written_solutions.py`
and `docs/HUMAN-VOICE-GUARDRAIL.md` (zero AI mentions, natural textbook prose)
and saved as `status = 'staged'` by default for owner review before publication.

Usage:
  python3 scripts/generate-written-solutions.py --dry-run
  python3 scripts/generate-written-solutions.py --bucket language --limit 40 --batch-size 15
  python3 scripts/generate-written-solutions.py --bucket stem --limit 40 --batch-size 10
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
API_DIR = ROOT / 'api'
for p in (SCRIPT_DIR, API_DIR, ROOT):
    if p.exists() and str(p) not in sys.path:
        sys.path.insert(0, str(p))

import psycopg
from psycopg.rows import dict_row

from app.services.written_solutions import (
    PROMPT_VERSION,
    classify_objective_bucket,
    missing_context_reason,
    question_sha256,
    solve_batch,
    validate_solution_fields,
)
from app.services.youtube_current_affairs import PipelineError, ProviderDeferred


def fetch_pending_questions(conn, *, bucket_filter: str, limit: int) -> list[dict]:
    rows = conn.execute(
        """SELECT q.id AS canonical_id, q.question, q.direction, q.passage,
                  q.subject, q.written_kind,
                  qc.subject_id, qc.subject_label,
                  p.exam_name AS exam, p.year,
                  wms.status AS existing_status,
                  wms.source_question_sha256 AS existing_sha
             FROM canonical_questions q
             LEFT JOIN question_classifications qc
               ON qc.question_id = q.id AND qc.review_status = 'approved'
             LEFT JOIN LATERAL (
               SELECT p2.exam_name, p2.year
                 FROM appearances a2
                 JOIN papers p2 ON p2.id = a2.paper_id
                WHERE a2.canonical_id = q.id
                ORDER BY p2.year DESC NULLS LAST
                LIMIT 1
             ) p ON true
             LEFT JOIN written_model_solutions wms
               ON wms.canonical_id = q.id
            WHERE q.type = 'descriptive'
              AND q.status = 'live'
              AND q.written_kind = 'objective'
            ORDER BY p.year DESC NULLS LAST, q.id"""
    ).fetchall()

    pending: list[dict] = []
    for r in rows:
        sha = question_sha256(r['question'], r.get('direction'), r.get('passage'))
        if r.get('existing_status') in ('staged', 'published') and r.get('existing_sha') == sha:
            continue
        if missing_context_reason(r['question'], r.get('passage')):
            continue
        bucket = classify_objective_bucket(r.get('subject_id') or r.get('subject'), r['question'])
        if bucket_filter != 'all' and bucket != bucket_filter:
            continue
        pending.append({
            'canonical_id': r['canonical_id'],
            'question': r['question'],
            'direction': r.get('direction'),
            'passage': r.get('passage'),
            'subject': r.get('subject_label') or r.get('subject_id') or r.get('subject') or '',
            'exam': r.get('exam') or '',
            'year': r.get('year'),
            'bucket': bucket,
            'sha': sha,
        })
        if len(pending) >= limit:
            break
    return pending


def upsert_solution(
    conn,
    *,
    canonical_id: str,
    final_answer: str,
    worked_steps: str,
    key_note: str | None,
    bucket: str,
    voice_score: int,
    sha: str,
    provider_name: str,
    model_name: str,
    status: str,
) -> None:
    conn.execute(
        """INSERT INTO written_model_solutions (
             canonical_id, final_answer, worked_steps, key_note,
             solution_kind, bucket, status, verification_status,
             voice_score, source_question_sha256,
             provider_name, model_name, prompt_version, updated_at
           ) VALUES (
             %s, %s, %s, %s,
             'objective', %s, %s, 'unverified',
             %s, %s,
             %s, %s, %s, now()
           )
           ON CONFLICT (canonical_id) DO UPDATE SET
             final_answer = EXCLUDED.final_answer,
             worked_steps = EXCLUDED.worked_steps,
             key_note = EXCLUDED.key_note,
             bucket = EXCLUDED.bucket,
             status = CASE
               WHEN written_model_solutions.status = 'published'
                    AND written_model_solutions.source_question_sha256 = EXCLUDED.source_question_sha256
               THEN 'published'
               ELSE EXCLUDED.status
             END,
             voice_score = EXCLUDED.voice_score,
             source_question_sha256 = EXCLUDED.source_question_sha256,
             provider_name = EXCLUDED.provider_name,
             model_name = EXCLUDED.model_name,
             prompt_version = EXCLUDED.prompt_version,
             updated_at = now()""",
        (
            canonical_id,
            final_answer,
            worked_steps,
            key_note,
            bucket,
            status,
            voice_score,
            sha,
            provider_name,
            model_name,
            PROMPT_VERSION,
        ),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description='Batch-generate worked solutions for objective written questions.')
    parser.add_argument('--bucket', choices=['all', 'language', 'stem', 'general'], default='all')
    parser.add_argument('--batch-size', type=int, default=12)
    parser.add_argument('--limit', type=int, default=600)
    parser.add_argument('--provider', choices=['auto', 'gemini', 'groq'], default='auto')
    parser.add_argument('--delay', type=float, default=1.5, help='Seconds between API batches')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument(
        '--publish-clean',
        action='store_true',
        help='Owner override: publish items with voice_score == 0 directly; items with any warnings stay staged.',
    )
    args = parser.parse_args()

    dsn = os.environ.get('DATABASE_URL') or ''
    if not dsn and not os.environ.get('PGDATABASE'):
        print('ERROR: Set DATABASE_URL or PGHOST/PGUSER/PGPASSWORD/PGDATABASE.', file=sys.stderr)
        return 2

    batch_size = max(1, min(args.batch_size, 20))
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        pending = fetch_pending_questions(conn, bucket_filter=args.bucket, limit=args.limit)
        by_bucket: dict[str, list[dict]] = {'language': [], 'stem': [], 'general': []}
        for item in pending:
            by_bucket[item['bucket']].append(item)

        print(
            f'Pending objective written questions: {len(pending)} '
            f'(language={len(by_bucket["language"])}, stem={len(by_bucket["stem"])}, general={len(by_bucket["general"])})'
        )
        if args.dry_run:
            for bname, items in by_bucket.items():
                if items:
                    sample = items[0]
                    print(f'  [{bname}] sample {sample["canonical_id"]} ({sample["subject"]}): {sample["question"][:110]!r}')
            return 0

        saved = 0
        published = 0
        skipped = 0
        errors = 0

        for bname in ('language', 'general', 'stem'):
            group = by_bucket[bname]
            if not group:
                continue
            step = min(batch_size, 5) if bname == 'stem' else min(batch_size, 10)
            for idx in range(0, len(group), step):
                chunk = group[idx : idx + step]
                by_id = {c['canonical_id']: c for c in chunk}
                print(
                    f'[{bname}] batch {idx // step + 1}/{(len(group) + step - 1) // step} '
                    f'({len(chunk)} questions) via {args.provider}…',
                    flush=True,
                )
                solved = None
                prov = ''
                model = ''
                for retry in range(3):
                    try:
                        solved, prov, model = solve_batch(chunk, bucket=bname, provider=args.provider)
                        break
                    except (ProviderDeferred, PipelineError) as err:
                        if retry < 2 and ('429' in str(err) or isinstance(err, ProviderDeferred)):
                            wait_s = 20.0 * (retry + 1)
                            print(f'  ~ rate-limited ({err}); backing off {int(wait_s)}s…', flush=True)
                            time.sleep(wait_s)
                            continue
                        print(f'  ! batch error: {err}', file=sys.stderr, flush=True)
                        errors += len(chunk)
                        break
                if solved is None:
                    continue

                with conn.transaction():
                    for item in solved:
                        src = by_id.get(item.canonical_id)
                        if not src:
                            continue
                        if item.skip:
                            skipped += 1
                            print(f'  - skipped {item.canonical_id}: {item.skip_reason}')
                            continue
                        try:
                            validated = validate_solution_fields(
                                item.final_answer or '',
                                item.worked_steps or '',
                                item.key_note,
                            )
                        except ValueError as err:
                            skipped += 1
                            print(f'  - guardrail rejected {item.canonical_id}: {err}')
                            continue
                        row_status = 'published' if (args.publish_clean and validated['voice_score'] <= 5) else 'staged'
                        upsert_solution(
                            conn,
                            canonical_id=item.canonical_id,
                            final_answer=validated['final_answer'],
                            worked_steps=validated['worked_steps'],
                            key_note=validated['key_note'],
                            bucket=bname,
                            voice_score=validated['voice_score'],
                            sha=src['sha'],
                            provider_name=prov,
                            model_name=model,
                            status=row_status,
                        )
                        saved += 1
                        if row_status == 'published':
                            published += 1
                conn.commit()
                print(f'  ✓ saved={saved} (published={published}), skipped={skipped}, errors={errors} [{prov}/{model}]', flush=True)
                if args.delay > 0:
                    time.sleep(args.delay)

        print(f'Done. saved={saved}, published={published}, skipped={skipped}, errors={errors}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
