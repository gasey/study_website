"""Public exam scope catalog for Finna's multi-exam architecture.

Only scopes with `listing <> 'hidden'` are exposed to learners. Scopes with
`launch_enabled = false` always report `questions = 0` so unlaunched exam
branches (such as SSC while under review) never leak inventory counts.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..db import cursor
from ..services.public_catalog_cache import public_catalog

router = APIRouter(prefix="/api/exam-scopes", tags=["exam-scopes"])


async def _list_scope_families(scope_id: str) -> list[dict] | None:
    async with cursor() as cur:
        await cur.execute(
            "SELECT launch_enabled, listing FROM exam_scopes WHERE id = %s",
            (scope_id,),
        )
        row = await cur.fetchone()
        if not row or not row["launch_enabled"] or row["listing"] == "hidden":
            return None
        await cur.execute(
            """
            SELECT COALESCE(s.exam_family, 'Other') AS exam_family,
                   COUNT(DISTINCT a.canonical_id)::int AS questions,
                   COUNT(DISTINCT s.id)::int AS sittings,
                   MIN(s.year)::int AS first_year,
                   MAX(s.year)::int AS last_year
              FROM appearance_sittings aps
              JOIN sittings s ON s.id = aps.sitting_id
              JOIN appearances a ON a.id = aps.appearance_id
              JOIN canonical_questions q ON q.id = a.canonical_id
             WHERE s.exam_scope_id = %s
               AND q.status = 'live'
             GROUP BY COALESCE(s.exam_family, 'Other')
             ORDER BY questions DESC, exam_family
            """,
            (scope_id,),
        )
        return [dict(r) for r in await cur.fetchall()]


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


@router.get("/{scope_id}/families")
async def list_exam_scope_families(scope_id: str) -> dict:
    items = await public_catalog(("exam-scope-families", scope_id), lambda: _list_scope_families(scope_id))
    if items is None:
        raise HTTPException(404, "exam scope not found")
    return {"scope_id": scope_id, "items": items}
