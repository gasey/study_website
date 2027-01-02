"""Public exam scope catalog for Finna's multi-exam architecture.

Only scopes with `listing <> 'hidden'` are exposed to learners. Scopes with
`launch_enabled = false` always report `questions = 0` so unlaunched exam
branches (such as SSC while under review) never leak inventory counts.
"""

from __future__ import annotations

from fastapi import APIRouter

from ..db import cursor
from ..services.public_catalog_cache import public_catalog

router = APIRouter(prefix="/api/exam-scopes", tags=["exam-scopes"])


async def _list_exam_scopes() -> list[dict]:
    async with cursor() as cur:
        await cur.execute(
            """
            SELECT es.id,
                   es.title,
                   COALESCE(NULLIF(btrim(es.short_title), ''), es.title) AS short_title,
                   es.listing,
                   es.launch_enabled,
                   es.position,
                   CASE
                     WHEN es.launch_enabled THEN (
                       SELECT COUNT(DISTINCT a.canonical_id)::int
                         FROM appearances a
                         JOIN papers p ON p.id = a.paper_id
                         JOIN canonical_questions q ON q.id = a.canonical_id
                        WHERE p.exam_scope_id = es.id
                          AND q.status = 'live'
                     )
                     ELSE 0
                   END AS questions
              FROM exam_scopes es
             WHERE es.listing <> 'hidden'
             ORDER BY es.position, es.id
            """
        )
        return [dict(row) for row in await cur.fetchall()]


@router.get("")
async def list_exam_scopes() -> dict:
    items = await public_catalog(("exam-scopes",), _list_exam_scopes)
    return {"items": items}
