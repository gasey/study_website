"""Unified search respects the audience of every underlying product."""
from ..exam_scope import ExamScope, DEFAULT_SCOPE, pool_view, scope_condition, question_scope, pool_scope_filter

import re
from typing import Annotated, Literal
from urllib.parse import quote
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from ..db import cursor
from ..services import audience
from ..services.anti_scrape import (
    enforce_search_quota,
    is_registered_account,
    is_staff_account,
)
from ..deps import current_user

router = APIRouter(prefix="/api", tags=["global search"])
KINDS = ("questions", "people", "notes", "desks", "listings", "exams")
_TOKEN_RE = re.compile(r"[A-Za-z0-9]+")


def prefix_tsquery(q: str) -> str:
    """Build a safe PostgreSQL prefix tsquery ('art':* & '371g':*) for fast GIN matching."""
    tokens = [t.lower() for t in _TOKEN_RE.findall(q) if len(t) >= 2][:8]
    if not tokens:
        return ""
    return " & ".join(f"{t}:*" for t in tokens)


@router.get("/search")
async def search(
    request: Request,
    response: Response,
    user: Annotated[str, Depends(current_user)],
    q: str = Query(min_length=2, max_length=120),
    category: Literal[
        "all", "questions", "people", "notes", "desks", "listings", "exams"
    ] = "all",
    offset: int = Query(0, ge=0, le=10000),
    limit: int = Query(20, ge=1, le=20),
    exam_scope: ExamScope = DEFAULT_SCOPE):
    response.headers["Cache-Control"] = "private, no-store"
    q = " ".join(q.split())
    if len(q) < 2:
        raise HTTPException(422, "Enter at least two non-space characters")
    async with cursor() as cur:
        registered = await is_registered_account(cur, user)
        staff = await is_staff_account(cur, user)
    enforce_search_quota(request, user_id=user, is_authenticated=registered, is_staff=staff)
    from ..config import settings as app_settings
    if app_settings.anti_scrape_require_login and not registered and not staff and offset > 0 and category in ("all", "questions"):
        raise HTTPException(401, "Sign in with a free Finna account to browse more search results.")
    pattern = (
        "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    )
    stem_pattern = "%" + re.sub(r"\s+", " ", q.lower()).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    tsq = prefix_tsquery(q)
    if tsq:
        q_match = """(
            v.search @@ to_tsquery('english', %s)
            OR v.stem_norm ILIKE %s
            OR v.id = %s
            OR qc.subject_label ILIKE %s
            OR qc.topic_label ILIKE %s
            OR EXISTS(SELECT 1 FROM v_question_paths sp WHERE sp.question_id=v.id AND (sp.subject_label ILIKE %s OR sp.topic_label ILIKE %s OR sp.subtopic_label ILIKE %s))
        )"""
        q_rank = """(
            CASE WHEN v.id = %s THEN 100.0 ELSE 0.0 END
            + CASE WHEN v.stem_norm ILIKE %s THEN 4.0 ELSE 0.0 END
            + COALESCE(ts_rank_cd(v.search, to_tsquery('english', %s)), 0.0) * 10.0
            + LEAST(COALESCE(v.times_asked, 0), 10) * 0.05
        )"""
        q_args = (q, stem_pattern, tsq, tsq, stem_pattern, q, pattern, pattern, pattern, pattern, pattern)
    else:
        q_match = """(
            v.stem_norm ILIKE %s
            OR v.question ILIKE %s
            OR v.id = %s
            OR qc.subject_label ILIKE %s
            OR qc.topic_label ILIKE %s
        )"""
        q_rank = """(
            CASE WHEN v.id = %s THEN 100.0 ELSE 0.0 END
            + CASE WHEN v.stem_norm ILIKE %s THEN 4.0 ELSE 0.0 END
            + LEAST(COALESCE(v.times_asked, 0), 10) * 0.05
        )"""
        q_args = (q, stem_pattern, stem_pattern, pattern, q, pattern, pattern)
    queries = {
        "questions": (
            f"""SELECT v.id,
                       v.question AS title,
                       concat_ws(' · ',
                         NULLIF(COALESCE(qc.subject_label, 'Question bank'), ''),
                         NULLIF(qc.topic_label, ''),
                         CASE WHEN v.last_year IS NOT NULL THEN v.last_year::text ELSE NULL END,
                         CASE WHEN COALESCE(v.times_asked, 0) > 1 THEN 'Asked ' || v.times_asked || '×' ELSE NULL END
                       ) AS meta,
                       ''::text AS snippet,
                       {q_rank} AS rank
                FROM {pool_view('all', exam_scope)} v
                LEFT JOIN question_classifications qc ON qc.question_id=v.id AND qc.review_status='approved'
                WHERE {pool_scope_filter('v', exam_scope)} AND {q_match}""",
            q_args,
        ),
        "people": (
            "SELECT u.id,u.handle AS title,'Public creator'::text AS meta,CASE WHEN NOT p.bio_needs_approval AND NOT p.bio_hidden THEN p.bio ELSE '' END AS snippet, 0.0::float8 AS rank FROM users u JOIN creator_profiles p ON p.user_id=u.id AND p.public WHERE u.email IS NOT NULL AND (u.handle ILIKE %s OR (NOT p.bio_needs_approval AND NOT p.bio_hidden AND p.bio ILIKE %s)) AND NOT EXISTS(SELECT 1 FROM creator_blocks b WHERE (b.user_id=%s AND b.blocked_id=u.id) OR (b.user_id=u.id AND b.blocked_id=%s)) AND "+audience.subject_sql('u.id'),
            (pattern, pattern, user, user),
        ),
        "desks": (
            "SELECT d.id,d.name AS title,'Your private desk'::text AS meta,d.goal AS snippet, 0.0::float8 AS rank FROM study_desks d JOIN study_desk_members m ON m.desk_id=d.id AND m.user_id=%s AND m.left_at IS NULL WHERE d.closed_at IS NULL AND (d.name ILIKE %s OR d.goal ILIKE %s) AND "+audience.subject_sql('d.owner_id'),
            (user, pattern, pattern),
        ),
        "exams": (
            f"""SELECT id,title,'Exam collection'::text AS meta,''::text AS snippet, 0.0::float8 AS rank FROM collections WHERE visibility='public' AND {scope_condition('collections', exam_scope)} AND (title ILIKE %s OR id ILIKE %s)""",
            (pattern, pattern),
        ),
    }
    material = """SELECT m.id,r.payload->>'title' AS title,CASE r.payload->>'access' WHEN 'paid-preview' THEN 'Paid preview · checkout unavailable' WHEN 'pro' THEN 'Pro material' ELSE 'Published material' END AS meta,r.payload->>'summary' AS snippet, 0.0::float8 AS rank
      FROM materials m JOIN material_revisions r ON r.material_id=m.id AND r.revision=m.published_revision
      WHERE m.status='published' AND (r.payload->>'title' ILIKE %s OR r.payload->>'summary' ILIKE %s OR r.payload->'tags' ? %s)
      AND NOT EXISTS(SELECT 1 FROM creator_blocks b WHERE (b.user_id=%s AND b.blocked_id=m.author_id) OR (b.user_id=m.author_id AND b.blocked_id=%s))"""
    material+=' AND '+audience.subject_sql('m.author_id',team=True)
    args = (pattern, pattern, q, user, user)
    queries["listings"] = (material + " AND r.payload->>'access'='paid-preview'", args)
    queries["notes"] = (
        material
        + " UNION ALL SELECT 'private:'||(n->>'id'),n->>'title','Your private note',n->>'body', 0.0::float8 AS rank FROM personal_desks d CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.document->'notes','[]')) n WHERE d.user_id=%s AND (n->>'title' ILIKE %s OR n->>'body' ILIKE %s)",
        (*args, user, pattern, pattern),
    )
    groups = []
    async with cursor() as cur:
        for name in KINDS if category == "all" else (category,):
            sql, args = queries[name]
            await cur.execute(
                "SELECT count(*)::int AS total FROM (" + sql + ") result", args
            )
            total = (await cur.fetchone())["total"]
            await cur.execute(
                "SELECT id,title,meta,left(COALESCE(snippet,''),200) AS snippet FROM ("
                + sql
                + ") result ORDER BY rank DESC, title, id LIMIT %s OFFSET %s",
                (
                    *args,
                    min(4, limit) if category == "all" else limit,
                    0 if category == "all" else offset,
                ),
            )
            items = await cur.fetchall()
            for item in items:
                eid = quote(item["id"], safe="")
                item["url"] = (
                    "/desk?tab=notes"
                    if item["id"].startswith("private:")
                    else "/"
                    + {
                        "questions": "bank",
                        "people": "creators",
                        "notes": "materials",
                        "desks": "desk",
                        "listings": "materials",
                        "exams": "exams",
                    }[name]
                    + "/"
                    + eid
                )
            groups.append({"category": name, "total": total, "items": items})
        if offset == 0:
            total_hits = sum(g["total"] for g in groups)
            try:
                await cur.execute("SAVEPOINT log_search_event")
                await cur.execute(
                    "INSERT INTO search_query_events(query_text, result_count, surface) VALUES (%s, %s, 'web')",
                    (q[:200], total_hits),
                )
                await cur.execute("RELEASE SAVEPOINT log_search_event")
            except Exception:
                await cur.execute("ROLLBACK TO SAVEPOINT log_search_event")
    return {"query": q, "category": category, "offset": offset, "groups": groups}
