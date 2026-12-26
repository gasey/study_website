"""Owner/staff review & publication endpoints for written worked solutions."""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from ..db import cursor
from ..services.explanation_voice import check_explanation_voice
from ..services.review_identity import Actor, identity, require_role
from ..services.written_solutions import question_sha256, validate_solution_fields
from .exam_inventory import no_store

router = APIRouter(
    prefix='/api/admin/written-solutions',
    tags=['written solutions admin'],
    dependencies=[Depends(no_store)],
)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid')


class WrittenSolutionPatch(StrictModel):
    final_answer: str | None = Field(default=None, min_length=1, max_length=2000)
    worked_steps: str | None = Field(default=None, min_length=15, max_length=8000)
    key_note: str | None = Field(default=None, max_length=1000)
    status: Literal['staged', 'published', 'rejected'] | None = None
    verification_status: Literal['unverified', 'checked', 'owner_verified'] | None = None


class BulkPublishIn(StrictModel):
    canonical_ids: list[str] = Field(default_factory=list, max_length=200)
    publish_all_clean: bool = False
    bucket: Literal['language', 'stem', 'general'] | None = None
    max_voice_score: int = Field(default=10, ge=0, le=100)


@router.get('')
async def list_written_solutions(
    actor: Annotated[Actor, Depends(identity)],
    status: Literal['staged', 'published', 'rejected', 'all'] = 'staged',
    bucket: Literal['language', 'stem', 'general'] | None = None,
    subject_id: str | None = Query(default=None, max_length=80),
    limit: int = Query(default=40, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=5000),
) -> dict:
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=('owner', 'publisher'))
        await cur.execute(
            """SELECT
                 (SELECT count(*)::int FROM canonical_questions
                   WHERE type = 'descriptive' AND status = 'live' AND written_kind = 'objective') AS total_objective,
                 count(*) FILTER (WHERE status = 'staged')::int AS staged,
                 count(*) FILTER (WHERE status = 'published')::int AS published,
                 count(*) FILTER (WHERE status = 'rejected')::int AS rejected
               FROM written_model_solutions"""
        )
        counts = await cur.fetchone() or {'total_objective': 0, 'staged': 0, 'published': 0, 'rejected': 0}

        where = ['1=1']
        params: dict = {'limit': limit, 'offset': offset}
        if status != 'all':
            where.append('wms.status = %(status)s')
            params['status'] = status
        if bucket:
            where.append('wms.bucket = %(bucket)s')
            params['bucket'] = bucket
        if subject_id:
            where.append('qc.subject_id = %(subject_id)s')
            params['subject_id'] = subject_id

        await cur.execute(
            f"""SELECT wms.canonical_id, wms.final_answer, wms.worked_steps, wms.key_note,
                       wms.solution_kind, wms.bucket, wms.status, wms.verification_status,
                       wms.voice_score, wms.source_question_sha256,
                       wms.provider_name, wms.model_name, wms.prompt_version, wms.check_note,
                       wms.reviewed_by, wms.reviewed_at, wms.created_at, wms.updated_at,
                       q.question, q.direction, q.passage, q.written_kind,
                       qc.subject_id, qc.subject_label, qc.topic_label
                  FROM written_model_solutions wms
                  JOIN canonical_questions q ON q.id = wms.canonical_id
                  LEFT JOIN question_classifications qc
                    ON qc.question_id = q.id AND qc.review_status = 'approved'
                 WHERE {' AND '.join(where)}
                 ORDER BY wms.updated_at DESC, wms.canonical_id
                 LIMIT %(limit)s OFFSET %(offset)s""",
            params,
        )
        rows = await cur.fetchall()
        items = []
        for r in rows:
            current_sha = question_sha256(r['question'], r.get('direction'), r.get('passage'))
            combined = '\n\n'.join(x for x in (r['final_answer'], r['worked_steps'], r.get('key_note')) if x)
            items.append({
                'canonical_id': r['canonical_id'],
                'question': r['question'],
                'direction': r.get('direction'),
                'subject_id': r.get('subject_id'),
                'subject_label': r.get('subject_label'),
                'topic_label': r.get('topic_label'),
                'written_kind': r.get('written_kind'),
                'final_answer': r['final_answer'],
                'worked_steps': r['worked_steps'],
                'key_note': r.get('key_note'),
                'bucket': r['bucket'],
                'status': r['status'],
                'verification_status': r['verification_status'],
                'voice_score': r['voice_score'],
                'voice_warnings': check_explanation_voice(combined),
                'stale': current_sha != r['source_question_sha256'],
                'provider_name': r.get('provider_name'),
                'model_name': r.get('model_name'),
                'prompt_version': r.get('prompt_version'),
                'check_note': r.get('check_note'),
                'reviewed_by': r.get('reviewed_by'),
                'reviewed_at': r['reviewed_at'].isoformat() if r.get('reviewed_at') else None,
                'updated_at': r['updated_at'].isoformat() if r.get('updated_at') else None,
            })
    return {
        'counts': {
            **counts,
            'missing': max(0, counts['total_objective'] - counts['staged'] - counts['published']),
        },
        'items': items,
    }


@router.patch('/{canonical_id}')
async def update_written_solution(
    canonical_id: str,
    body: WrittenSolutionPatch,
    actor: Annotated[Actor, Depends(identity)],
) -> dict:
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=('owner', 'publisher'))
        await cur.execute(
            """SELECT wms.*, q.question, q.direction, q.passage
                 FROM written_model_solutions wms
                 JOIN canonical_questions q ON q.id = wms.canonical_id
                WHERE wms.canonical_id = %s""",
            (canonical_id,),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(404, 'written solution not found')

        fa = body.final_answer if body.final_answer is not None else row['final_answer']
        ws = body.worked_steps if body.worked_steps is not None else row['worked_steps']
        kn = body.key_note if body.key_note is not None else row.get('key_note')
        try:
            validated = validate_solution_fields(fa, ws, kn)
        except ValueError as err:
            raise HTTPException(422, str(err)) from None

        new_status = body.status or row['status']
        new_verif = body.verification_status or (
            'owner_verified' if new_status == 'published' else row['verification_status']
        )
        current_sha = question_sha256(row['question'], row.get('direction'), row.get('passage'))

        await cur.execute(
            """UPDATE written_model_solutions
                  SET final_answer = %s,
                      worked_steps = %s,
                      key_note = %s,
                      status = %s,
                      verification_status = %s,
                      voice_score = %s,
                      source_question_sha256 = %s,
                      reviewed_by = %s,
                      reviewed_at = now(),
                      updated_at = now()
                WHERE canonical_id = %s""",
            (
                validated['final_answer'],
                validated['worked_steps'],
                validated['key_note'],
                new_status,
                new_verif,
                validated['voice_score'],
                current_sha,
                actor.id,
                canonical_id,
            ),
        )
    return {
        'canonical_id': canonical_id,
        'status': new_status,
        'verification_status': new_verif,
        'voice_score': validated['voice_score'],
        'voice_warnings': validated['voice_warnings'],
    }


@router.post('/bulk-publish')
async def bulk_publish_written_solutions(
    body: BulkPublishIn,
    actor: Annotated[Actor, Depends(identity)],
) -> dict:
    if not body.publish_all_clean and not body.canonical_ids:
        raise HTTPException(422, 'Provide canonical_ids or set publish_all_clean=true')
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=('owner', 'publisher'))
        if body.publish_all_clean:
            where = ["wms.status = 'staged'", 'wms.voice_score <= %(max_score)s']
            params: dict = {'max_score': body.max_voice_score, 'actor': actor.id}
            if body.bucket:
                where.append('wms.bucket = %(bucket)s')
                params['bucket'] = body.bucket
            await cur.execute(
                f"""SELECT wms.canonical_id, wms.final_answer, wms.worked_steps, wms.key_note,
                           wms.source_question_sha256, q.question, q.direction, q.passage
                      FROM written_model_solutions wms
                      JOIN canonical_questions q ON q.id = wms.canonical_id
                     WHERE {' AND '.join(where)}""",
                params,
            )
            candidates = await cur.fetchall()
        else:
            await cur.execute(
                """SELECT wms.canonical_id, wms.final_answer, wms.worked_steps, wms.key_note,
                          wms.source_question_sha256, q.question, q.direction, q.passage
                     FROM written_model_solutions wms
                     JOIN canonical_questions q ON q.id = wms.canonical_id
                    WHERE wms.canonical_id = ANY(%s)""",
                (body.canonical_ids,),
            )
            candidates = await cur.fetchall()

        published_ids: list[str] = []
        skipped_stale = 0
        skipped_guardrail = 0
        for row in candidates:
            if question_sha256(row['question'], row.get('direction'), row.get('passage')) != row['source_question_sha256']:
                skipped_stale += 1
                continue
            try:
                validate_solution_fields(row['final_answer'], row['worked_steps'], row.get('key_note'))
            except ValueError:
                skipped_guardrail += 1
                continue
            published_ids.append(row['canonical_id'])

        if published_ids:
            await cur.execute(
                """UPDATE written_model_solutions
                      SET status = 'published',
                          verification_status = 'owner_verified',
                          reviewed_by = %s,
                          reviewed_at = now(),
                          updated_at = now()
                    WHERE canonical_id = ANY(%s)""",
                (actor.id, published_ids),
            )
    return {
        'published_count': len(published_ids),
        'skipped_stale': skipped_stale,
        'skipped_guardrail': skipped_guardrail,
    }
