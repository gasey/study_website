"""Finna Admin Control Centre unified API endpoints (Blueprint Phases 1-3).

Read-heavy unified search, question impact counts, immutable question revisions,
account billing reconciliation reads, data-driven exam blueprints, and live
leaderboard question voids. All routes enforce existing staff/owner RBAC,
CSRF/Origin checks, and staff MFA policies via `review_identity`.
"""

from __future__ import annotations

import json
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from ..db import cursor
from ..services import mfa
from ..services.review_identity import Actor, identity, require_role
from .exam_inventory import no_store

router = APIRouter(
    prefix="/api/admin/cc",
    tags=["control-centre"],
    dependencies=[Depends(no_store)],
)

Staff = Annotated[Actor, Depends(identity)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


async def _require_any_staff(cur, actor: Actor) -> bool:
    """Verify the caller holds at least one active staff grant; return True if owner."""
    await cur.execute(
        "SELECT role, subject_id FROM review_grants WHERE user_id=%s AND revoked_at IS NULL",
        (actor.id,),
    )
    grants = await cur.fetchall()
    if not grants:
        raise HTTPException(403, "Admin or reviewer permission required")
    return any(g["role"] == "owner" for g in grants)


async def _require_owner_with_mfa(cur, actor: Actor, *, read_only: bool = False) -> None:
    if read_only:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='5s'")
    await require_role(cur, actor.id, roles=("owner",), lock=not read_only)
    if mfa.staff_required(actor.id) and not actor.mfa_verified:
        raise HTTPException(
            403,
            "Verify your authenticator in Account security before accessing owner billing or system controls",
        )


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/search")
async def unified_search(
    actor: Staff,
    q: str = Query(min_length=2, max_length=120),
    limit: int = Query(default=6, ge=1, le=15),
) -> dict:
    """Unified ⌘K command search across questions, papers, guides, and (for owners) accounts."""
    term = q.strip()
    if len(term) < 2:
        return {"questions": [], "guides": [], "papers": [], "accounts": []}
    pattern = f"%{_escape_like(term)}%"
    prefix = f"{_escape_like(term.lower())}%"

    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='4s'")
        is_owner = await _require_any_staff(cur, actor)

        await cur.execute(
            """SELECT q.id, left(q.question, 140) AS stem, q.status,
                      qc.subject_label
                 FROM canonical_questions q
                 LEFT JOIN question_classifications qc
                   ON qc.question_id = q.id AND qc.review_status = 'approved'
                WHERE (q.id ILIKE %s OR q.question ILIKE %s OR COALESCE(q.options::text, '') ILIKE %s)
                  AND EXISTS (
                    SELECT 1 FROM review_grants g
                     WHERE g.user_id = %s AND g.revoked_at IS NULL
                       AND (g.subject_id IS NULL OR g.subject_id = qc.subject_id)
                  )
                ORDER BY (q.id ILIKE %s) DESC, q.id
                LIMIT %s""",
            (pattern, pattern, pattern, actor.id, prefix, limit),
        )
        questions = await cur.fetchall()

        await cur.execute(
            """SELECT id, exam_name AS title, year, paper_subject
                 FROM papers
                WHERE id ILIKE %s OR exam_name ILIKE %s OR COALESCE(paper_subject, '') ILIKE %s
                ORDER BY year DESC NULLS LAST, exam_name
                LIMIT %s""",
            (pattern, pattern, pattern, limit),
        )
        papers = await cur.fetchall()

        guides: list[dict] = []
        try:
            await cur.execute(
                """SELECT slug, title, status, subject_id
                     FROM guides
                    WHERE title ILIKE %s OR slug ILIKE %s
                    ORDER BY updated_at DESC
                    LIMIT %s""",
                (pattern, pattern, limit),
            )
            guides = await cur.fetchall()
        except Exception:
            guides = []

        accounts: list[dict] = []
        if is_owner and len(term) >= 3 and (not mfa.staff_required(actor.id) or actor.mfa_verified):
            await cur.execute(
                """SELECT id, email, handle
                     FROM users
                    WHERE email IS NOT NULL
                      AND (lower(email) = %s OR lower(handle) LIKE %s)
                    ORDER BY (lower(email) = %s) DESC, lower(handle)
                    LIMIT %s""",
                (term.lower(), prefix, term.lower(), limit),
            )
            accounts = await cur.fetchall()

    return {
        "query": term,
        "questions": questions,
        "papers": papers,
        "guides": guides,
        "accounts": accounts,
    }


@router.get("/questions/{canonical_id}/impact")
async def question_impact(canonical_id: str, actor: Staff) -> dict:
    """Return live learner impact counts shown in the Editor's amber Impact panel."""
    if not canonical_id or len(canonical_id) > 100:
        raise HTTPException(404, "Question not found")
    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='4s'")
        await _require_any_staff(cur, actor)

        await cur.execute("SELECT id, status FROM canonical_questions WHERE id=%s", (canonical_id,))
        q = await cur.fetchone()
        if not q:
            raise HTTPException(404, "Question not found")

        await cur.execute(
            "SELECT count(*)::int AS n FROM attempts WHERE canonical_id=%s",
            (canonical_id,),
        )
        attempts = (await cur.fetchone())["n"]

        await cur.execute(
            """SELECT count(DISTINCT cp.collection_id)::int AS n
                 FROM appearances a
                 JOIN collection_papers cp ON cp.paper_id = a.paper_id AND cp.allow_browse
                 JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
                WHERE a.canonical_id = %s""",
            (canonical_id,),
        )
        modules = (await cur.fetchone())["n"]

        await cur.execute(
            """SELECT count(*)::int AS n
                 FROM content_reports
                WHERE canonical_id = %s AND status IN ('open', 'confirmed')""",
            (canonical_id,),
        )
        open_reports = (await cur.fetchone())["n"]

        live_events: list[dict] = []
        await cur.execute(
            """SELECT d.id, 'daily' AS kind, d.opens_at, d.closes_at,
                      (SELECT count(*)::int FROM game_daily_entries e WHERE e.daily_id = d.id) AS entries
                 FROM game_dailies d
                WHERE d.closes_at > now()
                  AND d.questions @> %s::jsonb
                ORDER BY d.opens_at
                LIMIT 5""",
            (json.dumps([canonical_id]),),
        )
        live_events.extend(await cur.fetchall())

        await cur.execute(
            """SELECT c.id, 'cup' AS kind, c.opens_at, c.closes_at,
                      (SELECT count(*)::int FROM game_cup_entries e WHERE e.cup_id = c.id) AS entries
                 FROM game_cups c
                WHERE c.closes_at > now()
                  AND c.questions @> %s::jsonb
                ORDER BY c.opens_at
                LIMIT 5""",
            (json.dumps([canonical_id]),),
        )
        live_events.extend(await cur.fetchall())

    return {
        "canonical_id": canonical_id,
        "status": q["status"],
        "attempts": attempts,
        "modules": modules,
        "open_reports": open_reports,
        "live_events": live_events,
    }


class RevisionCreateIn(StrictModel):
    stem: str = Field(min_length=3, max_length=8000)
    options: list[str] = Field(default_factory=list, max_length=8)
    answer_index: int | None = Field(default=None, ge=0, le=7)
    explanation: str = Field(default="", max_length=12000)
    basis: str = Field(default="editorial", max_length=40)
    reason: str = Field(default="", max_length=2000)


@router.get("/questions/{canonical_id}/revisions")
async def list_question_revisions(canonical_id: str, actor: Staff) -> dict:
    """List immutable revision snapshots for a canonical question."""
    async with cursor() as cur:
        await _require_any_staff(cur, actor)
        await cur.execute(
            """SELECT r.id, r.revision_no, r.stem, r.options, r.answer_index,
                      r.explanation, r.basis, r.reason, r.created_at,
                      COALESCE(u.handle, r.actor_id, 'system') AS actor
                 FROM question_revisions r
                 LEFT JOIN users u ON u.id = r.actor_id
                WHERE r.canonical_id = %s
                ORDER BY r.revision_no DESC
                LIMIT 50""",
            (canonical_id,),
        )
        items = await cur.fetchall()
    return {"canonical_id": canonical_id, "items": items}


@router.post("/questions/{canonical_id}/revisions")
async def record_question_revision(
    canonical_id: str,
    body: RevisionCreateIn,
    actor: Staff,
) -> dict:
    """Append an immutable revision snapshot for a canonical question (owner/publisher only)."""
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"))
        await cur.execute("SELECT id FROM canonical_questions WHERE id=%s", (canonical_id,))
        if not await cur.fetchone():
            raise HTTPException(404, "Question not found")
        await cur.execute(
            "SELECT COALESCE(MAX(revision_no), 0)::int + 1 AS next_no FROM question_revisions WHERE canonical_id=%s",
            (canonical_id,),
        )
        next_no = (await cur.fetchone())["next_no"]
        await cur.execute(
            """INSERT INTO question_revisions
                 (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
               VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s)
               RETURNING id, canonical_id, revision_no, created_at""",
            (
                canonical_id,
                next_no,
                body.stem,
                json.dumps(body.options),
                body.answer_index,
                body.explanation,
                body.basis,
                body.reason,
                actor.id,
            ),
        )
        row = await cur.fetchone()
    return row


@router.get("/accounts/{user_id}/billing")
async def account_billing_reconciliation(user_id: str, actor: Staff) -> dict:
    """Return real Razorpay payments, refunds, subscriptions, and mismatch diagnosis for People & Billing."""
    if len(user_id) > 200 or any(ord(c) < 32 or ord(c) == 127 for c in user_id):
        raise HTTPException(404, "Registered account not found")
    async with cursor() as cur:
        await _require_owner_with_mfa(cur, actor, read_only=True)

        await cur.execute(
            """SELECT id, email, handle, account_has_pro(id) AS has_pro,
                      plan_status, plan_ends_at, trial_ends_at, razorpay_subscription_id
                 FROM users
                WHERE id = %s AND email IS NOT NULL""",
            (user_id,),
        )
        user = await cur.fetchone()
        if not user:
            raise HTTPException(404, "Registered account not found")

        await cur.execute(
            """SELECT razorpay_payment_id, razorpay_subscription_id, amount_paise, currency,
                      status, paid_at, created_at,
                      COALESCE(amount_refunded_paise, 0) AS amount_refunded_paise,
                      refund_status
                 FROM billing_payments
                WHERE user_id = %s
                ORDER BY COALESCE(paid_at, created_at) DESC
                LIMIT 30""",
            (user_id,),
        )
        payments = await cur.fetchall()

        payment_ids = [p["razorpay_payment_id"] for p in payments]
        refunds: list[dict] = []
        if payment_ids:
            await cur.execute(
                """SELECT razorpay_refund_id, razorpay_payment_id, amount_paise, currency,
                          status, provider_created_at, created_at
                     FROM billing_refunds
                    WHERE razorpay_payment_id = ANY(%s)
                    ORDER BY COALESCE(provider_created_at, created_at) DESC
                    LIMIT 30""",
                (payment_ids,),
            )
            refunds = await cur.fetchall()

        await cur.execute(
            """SELECT razorpay_subscription_id, status, current_start, current_end,
                      access_ended_at, access_end_reason, created_at
                 FROM billing_subscriptions
                WHERE user_id = %s
                ORDER BY created_at DESC
                LIMIT 10""",
            (user_id,),
        )
        subscriptions = await cur.fetchall()

        captured_unrefunded = [
            p
            for p in payments
            if p["status"] == "captured" and p.get("refund_status") != "full"
        ]
        mismatch = bool(captured_unrefunded and not user["has_pro"])

    return {
        "user_id": user_id,
        "has_pro": bool(user["has_pro"]),
        "plan_status": user["plan_status"],
        "mismatch_detected": mismatch,
        "payments": payments,
        "refunds": refunds,
        "subscriptions": subscriptions,
    }


class ExamBlueprintIn(StrictModel):
    code: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{1,60}$")
    name: str = Field(min_length=2, max_length=160)
    body: str = Field(default="", max_length=160)
    region: str = Field(default="", max_length=120)
    syllabus_label: str = Field(default="", max_length=160)
    effective_from: date | None = None
    paper_pattern: dict = Field(default_factory=dict)
    scoring_scheme: dict = Field(default_factory=dict)
    status: Literal["draft", "active", "archived"] = "draft"


@router.get("/exams")
async def list_exam_blueprints(actor: Staff) -> dict:
    """List data-driven exam blueprints created via System -> Add an exam."""
    async with cursor() as cur:
        await _require_owner_with_mfa(cur, actor, read_only=True)
        await cur.execute(
            """SELECT id, code, name, body, region, syllabus_label, effective_from,
                      paper_pattern, scoring_scheme, status, version, created_at, updated_at
                 FROM control_centre_exam_blueprints
                ORDER BY updated_at DESC, code
                LIMIT 100"""
        )
        items = await cur.fetchall()
    return {"items": items}


@router.post("/exams")
async def upsert_exam_blueprint(body: ExamBlueprintIn, actor: Staff) -> dict:
    """Create or update a data-driven exam configuration without migrations or deploys."""
    async with cursor() as cur:
        await _require_owner_with_mfa(cur, actor, read_only=False)
        await cur.execute(
            """INSERT INTO control_centre_exam_blueprints
                 (code, name, body, region, syllabus_label, effective_from,
                  paper_pattern, scoring_scheme, status, created_by, updated_by)
               VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s, %s)
               ON CONFLICT (code) DO UPDATE SET
                 name = EXCLUDED.name,
                 body = EXCLUDED.body,
                 region = EXCLUDED.region,
                 syllabus_label = EXCLUDED.syllabus_label,
                 effective_from = EXCLUDED.effective_from,
                 paper_pattern = EXCLUDED.paper_pattern,
                 scoring_scheme = EXCLUDED.scoring_scheme,
                 status = EXCLUDED.status,
                 version = control_centre_exam_blueprints.version + 1,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = now()
               RETURNING id, code, name, status, version, updated_at""",
            (
                body.code,
                body.name,
                body.body,
                body.region,
                body.syllabus_label,
                body.effective_from,
                json.dumps(body.paper_pattern),
                json.dumps(body.scoring_scheme),
                body.status,
                actor.id,
                actor.id,
            ),
        )
        row = await cur.fetchone()
    return row


class VoidEventQuestionIn(StrictModel):
    kind: Literal["daily", "cup"]
    set_id: str = Field(min_length=4, max_length=40)
    position: int = Field(ge=0, le=24)
    canonical_id: str | None = Field(default=None, max_length=100)
    reason: str = Field(min_length=10, max_length=2000)


@router.post("/events/void")
async def void_event_question(body: VoidEventQuestionIn, actor: Staff) -> dict:
    """Record an auditable void on a live Daily Five or Weekly Cup question slot."""
    async with cursor() as cur:
        await _require_owner_with_mfa(cur, actor, read_only=False)
        table = "game_dailies" if body.kind == "daily" else "game_cups"
        await cur.execute(f"SELECT id, questions FROM {table} WHERE id=%s", (body.set_id,))
        ev = await cur.fetchone()
        if not ev:
            raise HTTPException(404, "Leaderboard event set not found")
        questions = ev.get("questions") or []
        resolved_qid = body.canonical_id
        if not resolved_qid and body.position < len(questions):
            resolved_qid = questions[body.position]
        await cur.execute(
            """INSERT INTO leaderboard_question_voids
                 (kind, set_id, position, canonical_id, reason, actor_id)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (kind, set_id, position) DO NOTHING
               RETURNING id, kind, set_id, position, canonical_id, reason, created_at""",
            (body.kind, body.set_id, body.position, resolved_qid, body.reason, actor.id),
        )
        row = await cur.fetchone()
        if not row:
            await cur.execute(
                """SELECT id, kind, set_id, position, canonical_id, reason, created_at
                     FROM leaderboard_question_voids
                    WHERE kind=%s AND set_id=%s AND position=%s""",
                (body.kind, body.set_id, body.position),
            )
            row = await cur.fetchone()
            return {**row, "already_voided": True}
    return {**row, "already_voided": False}


@router.get("/metrics/search")
async def search_metrics(actor: Staff) -> dict:
    """Return 30-day search volume and top zero-result learner search terms for Insights."""
    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='4s'")
        await _require_any_staff(cur, actor)
        await cur.execute(
            """SELECT count(*)::int AS total_searches,
                      count(*) FILTER (WHERE result_count = 0)::int AS zero_result_searches
                 FROM search_query_events
                WHERE created_at >= now() - interval '30 days'"""
        )
        totals = await cur.fetchone()
        await cur.execute(
            """SELECT lower(btrim(query_text)) AS term, count(*)::int AS hits
                 FROM search_query_events
                WHERE created_at >= now() - interval '30 days'
                  AND result_count = 0
                GROUP BY lower(btrim(query_text))
                ORDER BY hits DESC, term
                LIMIT 10"""
        )
        top_zero = await cur.fetchall()
    return {
        "window_days": 30,
        "total_searches": totals["total_searches"],
        "zero_result_searches": totals["zero_result_searches"],
        "top_zero_terms": top_zero,
    }


@router.get("/triage/questions")
async def triage_questions(
    actor: Staff,
    collection_id: str | None = None,
    section_path: str | None = None,
    paper_id: str | None = None,
    subject_id: str | None = None,
    answer_status: Literal["official", "verified", "needs-review", "unsolved", "written"] | None = None,
    issue: Literal["missing-diagram", "missing-explanation", "disputed", "held", "defect"] | None = None,
    marked_only: bool = False,
    marker_kind: Literal["wrong_key", "subject", "typo_ocr", "ambiguous", "outdated", "duplicate"] | None = None,
    q: str = Query("", max_length=200),
    offset: int = Query(0, ge=0, le=1_000_000),
    limit: int = Query(25, ge=1, le=50),
) -> dict:
    """Fast, staff-only endless-scroll question feed for iPad/phone Quick Review triage.

    Supports filtering by any exam/subject bank (`collection_id`), section (`section_path`),
    paper (`paper_id`), subject (`subject_id`), answer status, or existing open markers,
    returning full answer/explanation/source/tag metadata plus open markers per question.
    """
    from ..exam_scope import DEFAULT_SCOPE
    from ..services.selector import collection_membership_subquery
    from ..source_files import figure_image_url, source_pdf_url

    search_term = q.strip()
    cid = (collection_id or "").strip() or None
    spath = (section_path or "").strip() or None
    pid = (paper_id or "").strip() or None
    sid = (subject_id or "").strip() or None

    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='8s'")
        await _require_any_staff(cur, actor)

        params: dict[str, object] = {
            "actor_id": actor.id,
            "paper_id": pid,
            "subject_id": sid,
            "answer_status": answer_status,
            "marker_kind": marker_kind,
            "search": search_term,
            "search_like": f"%{_escape_like(search_term)}%",
            "limit": limit,
            "offset": offset,
        }

        where_parts = [
            "q.status <> 'merged'",
            """EXISTS (
                SELECT 1 FROM review_grants g
                 WHERE g.user_id = %(actor_id)s AND g.revoked_at IS NULL
                   AND (g.subject_id IS NULL OR g.subject_id = qc.subject_id)
            )""",
        ]

        if cid:
            params["collection_id"] = cid
            if spath:
                params["section_path"] = spath
            subq = collection_membership_subquery(
                DEFAULT_SCOPE,
                collection_param="collection_id",
                section_path_param="section_path" if spath else None,
            )
            where_parts.append(f"q.id IN ({subq})")

        if pid:
            where_parts.append(
                "EXISTS (SELECT 1 FROM appearances fa WHERE fa.canonical_id = q.id AND fa.paper_id = %(paper_id)s)"
            )
        if sid:
            where_parts.append(
                "(qc.subject_id = %(subject_id)s OR (%(subject_id)s = 'gk-gs' AND qc.subject_id IN ('general-knowledge','general-studies')))"
            )
        if answer_status:
            where_parts.append("bs.answer_status = %(answer_status)s")
        if issue == "missing-diagram":
            where_parts.append(
                "EXISTS (SELECT 1 FROM appearances fi WHERE fi.canonical_id = q.id AND fi.has_diagram AND NULLIF(btrim(fi.figure_image), '') IS NULL)"
            )
        elif issue == "missing-explanation":
            where_parts.append("q.type = 'mcq' AND NULLIF(btrim(q.explanation), '') IS NULL")
        elif issue == "disputed":
            where_parts.append("q.key_disputed")
        elif issue == "held":
            where_parts.append("q.status = 'held'")
        elif issue == "defect":
            where_parts.append("q.source_defect IS NOT NULL")
        if marked_only or marker_kind:
            if marker_kind:
                where_parts.append(
                    "EXISTS (SELECT 1 FROM content_reports cr WHERE cr.canonical_id = q.id AND cr.status IN ('open','confirmed') AND cr.kind = %(marker_kind)s)"
                )
            else:
                where_parts.append(
                    "EXISTS (SELECT 1 FROM content_reports cr WHERE cr.canonical_id = q.id AND cr.status IN ('open','confirmed'))"
                )
        if search_term:
            where_parts.append(
                "(q.id = %(search)s OR q.question ILIKE %(search_like)s OR COALESCE(q.options::text, '') ILIKE %(search_like)s)"
            )

        where_sql = " AND ".join(where_parts)

        base_from = """
            FROM canonical_questions q
            LEFT JOIN bank_answer_status_cache bs ON bs.id = q.id
            LEFT JOIN question_classifications qc
              ON qc.question_id = q.id AND qc.review_status = 'approved'
        """

        await cur.execute(
            f"""SELECT count(*)::int AS total,
                       count(*) FILTER (
                         WHERE EXISTS (
                           SELECT 1 FROM content_reports cr
                            WHERE cr.canonical_id = q.id
                              AND cr.status IN ('open','confirmed')
                         )
                       )::int AS marked_total
                  {base_from}
                 WHERE {where_sql}""",
            params,
        )
        counts = await cur.fetchone()
        total = int(counts["total"] or 0)
        marked_total = int(counts["marked_total"] or 0)

        order_sql = (
            "a.page NULLS LAST, CASE WHEN a.qnum ~ '^[0-9]{1,9}$' THEN a.qnum::int END NULLS LAST, a.qnum NULLS LAST, q.id"
            if pid
            else "p.year DESC NULLS LAST, a.paper_id NULLS LAST, a.page NULLS LAST, CASE WHEN a.qnum ~ '^[0-9]{1,9}$' THEN a.qnum::int END NULLS LAST, q.id"
        )

        await cur.execute(
            f"""SELECT q.id, q.type, q.question, q.question_markup, q.direction, q.passage,
                       q.options, q.options_markup,
                       q.answer_text, q.answer_source,
                       COALESCE(bs.answer_status, 'unsolved') AS answer_status,
                       q.explanation, q.status, q.source_defect,
                       q.key_disputed, q.dispute_note,
                       qc.subject_id, qc.subject_label, qc.topic_id, qc.topic_label,
                       qc.subtopic_label,
                       a.id AS appearance_id, a.paper_id, a.qnum, a.page,
                       a.has_diagram, a.figure_image,
                       p.exam_name AS paper_title, p.year, p.source_file, p.pdf_url
                  {base_from}
                  LEFT JOIN LATERAL (
                    SELECT ap.id, ap.paper_id, ap.qnum, ap.page, ap.has_diagram, ap.figure_image
                      FROM appearances ap
                     WHERE ap.canonical_id = q.id
                       AND (%(paper_id)s::text IS NULL OR ap.paper_id = %(paper_id)s)
                     ORDER BY ap.is_primary DESC, ap.id
                     LIMIT 1
                  ) a ON TRUE
                  LEFT JOIN papers p ON p.id = a.paper_id
                 WHERE {where_sql}
                 ORDER BY {order_sql}
                 LIMIT %(limit)s OFFSET %(offset)s""",
            params,
        )
        rows = await cur.fetchall()

        qids = [r["id"] for r in rows]
        markers_by_q: dict[str, list[dict]] = {}
        if qids:
            await cur.execute(
                """SELECT cr.id, cr.canonical_id, cr.kind, cr.note, cr.status,
                          cr.reporter_id, cr.created_at,
                          u.email AS reporter_email
                     FROM content_reports cr
                     LEFT JOIN users u ON u.id = cr.reporter_id
                    WHERE cr.canonical_id = ANY(%s)
                      AND cr.status IN ('open','confirmed')
                    ORDER BY cr.created_at DESC, cr.id DESC""",
                (qids,),
            )
            for m in await cur.fetchall():
                markers_by_q.setdefault(m["canonical_id"], []).append(
                    {
                        "id": m["id"],
                        "kind": m["kind"],
                        "note": m["note"],
                        "status": m["status"],
                        "is_mine": m["reporter_id"] == actor.id,
                        "reporter_email": m["reporter_email"],
                        "created_at": m["created_at"].isoformat() if m["created_at"] else None,
                    }
                )

        items = []
        for r in rows:
            items.append(
                {
                    "id": r["id"],
                    "type": r["type"],
                    "question": r["question"],
                    "question_markup": r["question_markup"],
                    "direction": r["direction"],
                    "passage": r["passage"],
                    "options": r["options"] if isinstance(r["options"], list) else [],
                    "options_markup": r["options_markup"] if isinstance(r["options_markup"], list) else None,
                    "answer_text": r["answer_text"],
                    "answer_source": r["answer_source"],
                    "answer_status": r["answer_status"],
                    "explanation": r["explanation"],
                    "status": r["status"],
                    "source_defect": r["source_defect"],
                    "key_disputed": bool(r["key_disputed"]),
                    "dispute_note": r["dispute_note"],
                    "subject_id": r["subject_id"],
                    "subject_label": r["subject_label"],
                    "topic_id": r["topic_id"],
                    "topic_label": r["topic_label"],
                    "subtopic_label": r["subtopic_label"],
                    "appearance_id": r["appearance_id"],
                    "paper_id": r["paper_id"],
                    "paper_title": r["paper_title"],
                    "year": r["year"],
                    "qnum": r["qnum"],
                    "page": r["page"],
                    "has_diagram": bool(r["has_diagram"]),
                    "figure_image_url": figure_image_url(r["figure_image"]),
                    "source_pdf_url": source_pdf_url(r["source_file"], r["pdf_url"]),
                    "markers": markers_by_q.get(r["id"], []),
                }
            )

    return {
        "items": items,
        "total": total,
        "marked_total": marked_total,
        "offset": offset,
        "limit": limit,
        "has_more": offset + len(items) < total,
    }


def _find_answer_index(options: list, answer_text: str | None) -> int | None:
    if not answer_text or not isinstance(options, list):
        return None
    for i, opt in enumerate(options):
        if opt == answer_text:
            return i
    needle = answer_text.strip().lower()
    for i, opt in enumerate(options):
        if isinstance(opt, str) and opt.strip().lower() == needle:
            return i
    return None


async def _fetch_triage_item(
    cur,
    canonical_id: str,
    appearance_id: str | None,
    actor_id: str,
) -> dict:
    from ..source_files import figure_image_url, source_pdf_url

    await cur.execute(
        """SELECT q.id, q.type, q.question, q.question_markup, q.direction, q.passage,
                  q.options, q.options_markup,
                  q.answer_text, q.answer_source,
                  COALESCE(bs.answer_status, 'unsolved') AS answer_status,
                  q.explanation, q.status, q.source_defect,
                  q.key_disputed, q.dispute_note,
                  qc.subject_id, qc.subject_label, qc.topic_id, qc.topic_label,
                  qc.subtopic_id, qc.subtopic_label,
                  a.id AS appearance_id, a.paper_id, a.qnum, a.page,
                  a.has_diagram, a.figure_image,
                  p.exam_name AS paper_title, p.year, p.source_file, p.pdf_url
             FROM canonical_questions q
             LEFT JOIN bank_answer_status_cache bs ON bs.id = q.id
             LEFT JOIN question_classifications qc
               ON qc.question_id = q.id AND qc.review_status = 'approved'
             LEFT JOIN LATERAL (
               SELECT ap.id, ap.paper_id, ap.qnum, ap.page, ap.has_diagram, ap.figure_image
                 FROM appearances ap
                WHERE ap.canonical_id = q.id
                ORDER BY (ap.id = %(appearance_id)s) DESC, ap.is_primary DESC, ap.id
                LIMIT 1
             ) a ON TRUE
             LEFT JOIN papers p ON p.id = a.paper_id
            WHERE q.id = %(canonical_id)s""",
        {"canonical_id": canonical_id, "appearance_id": appearance_id},
    )
    r = await cur.fetchone()
    if not r:
        raise HTTPException(404, "Question not found")

    await cur.execute(
        """SELECT cr.id, cr.canonical_id, cr.kind, cr.note, cr.status,
                  cr.reporter_id, cr.created_at,
                  u.email AS reporter_email
             FROM content_reports cr
             LEFT JOIN users u ON u.id = cr.reporter_id
            WHERE cr.canonical_id = %s
              AND cr.status IN ('open', 'confirmed')
            ORDER BY cr.created_at DESC, cr.id DESC""",
        (canonical_id,),
    )
    markers = [
        {
            "id": m["id"],
            "kind": m["kind"],
            "note": m["note"],
            "status": m["status"],
            "is_mine": m["reporter_id"] == actor_id,
            "reporter_email": m["reporter_email"],
            "created_at": m["created_at"].isoformat() if m["created_at"] else None,
        }
        for m in await cur.fetchall()
    ]
    return {
        "id": r["id"],
        "type": r["type"],
        "question": r["question"],
        "question_markup": r["question_markup"],
        "direction": r["direction"],
        "passage": r["passage"],
        "options": r["options"] if isinstance(r["options"], list) else [],
        "options_markup": r["options_markup"] if isinstance(r["options_markup"], list) else None,
        "answer_text": r["answer_text"],
        "answer_source": r["answer_source"],
        "answer_status": r["answer_status"],
        "explanation": r["explanation"],
        "status": r["status"],
        "source_defect": r["source_defect"],
        "key_disputed": bool(r["key_disputed"]),
        "dispute_note": r["dispute_note"],
        "subject_id": r["subject_id"],
        "subject_label": r["subject_label"],
        "topic_id": r["topic_id"],
        "topic_label": r["topic_label"],
        "subtopic_id": r["subtopic_id"],
        "subtopic_label": r["subtopic_label"],
        "appearance_id": r["appearance_id"],
        "paper_id": r["paper_id"],
        "paper_title": r["paper_title"],
        "year": r["year"],
        "qnum": r["qnum"],
        "page": r["page"],
        "has_diagram": bool(r["has_diagram"]),
        "figure_image_url": figure_image_url(r["figure_image"]),
        "source_pdf_url": source_pdf_url(r["source_file"], r["pdf_url"]),
        "markers": markers,
    }


class QuickFixIn(StrictModel):
    appearance_id: str | None = Field(default=None, max_length=200)
    question: str | None = Field(default=None, min_length=1, max_length=10000)
    direction: str | None = Field(default=None, max_length=4000)
    passage: str | None = Field(default=None, max_length=25000)
    options: list[str] | None = Field(default=None, max_length=8)
    answer_index: int | None = Field(default=None, ge=0, le=7)
    clear_answer: bool = False
    answer_source: Literal["official", "key", "derived", "none"] | None = None
    explanation: str | None = Field(default=None, max_length=12000)
    subject_id: str | None = Field(default=None, max_length=100)
    topic_id: str | None = Field(default=None, max_length=160)
    subtopic_id: str | None = Field(default=None, max_length=200)
    status: Literal["live", "held"] | None = None
    key_disputed: bool | None = None
    dispute_note: str | None = Field(default=None, max_length=2000)
    resolve_open_reports: bool = True
    force_cross_domain: bool = False
    reason: str = Field(default="", max_length=1000)


class RevertRevisionIn(StrictModel):
    revision_no: int = Field(ge=1, le=100000)
    appearance_id: str | None = Field(default=None, max_length=200)
    reason: str = Field(default="Reverted quick fix", max_length=1000)


async def _sync_appearances(
    cur,
    canonical_id: str,
    *,
    appearance_id: str | None,
    old_options: list,
    new_question: str,
    question_changed: bool,
    new_options: list,
    options_changed: bool,
    new_direction: str | None,
    new_passage: str | None,
    new_ans_idx: int | None,
    new_ans_text: str | None,
    new_ans_src: str | None,
    new_subject_label: str | None,
) -> None:
    await cur.execute(
        "SELECT id, options FROM appearances WHERE canonical_id = %s FOR UPDATE",
        (canonical_id,),
    )
    apps = await cur.fetchall()
    for ap in apps:
        ap_opts = ap["options"] if isinstance(ap["options"], list) else []
        same_layout = (ap["id"] == appearance_id) or (ap_opts == old_options)
        if same_layout:
            ap_new_opts = new_options
            ap_new_idx = new_ans_idx
        else:
            ap_new_opts = ap_opts
            ap_new_idx = _find_answer_index(ap_opts, new_ans_text)

        sets = [
            "question = %s",
            "direction = %s",
            "passage = %s",
            "answer_index = %s",
            "answer_source = %s",
        ]
        vals: list[object] = [
            new_question,
            new_direction,
            new_passage,
            ap_new_idx,
            new_ans_src,
        ]
        if question_changed:
            sets.append("question_markup = NULL")
        if options_changed and same_layout:
            sets.append("options = %s::jsonb")
            sets.append("options_markup = NULL")
            vals.append(json.dumps(ap_new_opts, ensure_ascii=False))
            if ap_new_opts:
                sets.append("option_order = %s::int[]")
                vals.append(list(range(len(ap_new_opts))))
        if new_subject_label is not None:
            sets.append("subject = %s")
            vals.append(new_subject_label)
        vals.append(ap["id"])
        await cur.execute(f"UPDATE appearances SET {', '.join(sets)} WHERE id = %s", vals)


@router.get("/questions/{canonical_id}/quick-fix")
async def get_quick_fix_question(
    canonical_id: str,
    actor: Staff,
    appearance_id: str | None = Query(None, max_length=120),
) -> dict:
    """Fetch a single question in editable Quick Fix shape for inline editing on exam pages."""
    if not canonical_id or len(canonical_id) > 100:
        raise HTTPException(404, "Question not found")
    async with cursor() as cur:
        item = await _fetch_triage_item(cur, canonical_id, appearance_id, actor.id)
        if item["status"] == "merged":
            raise HTTPException(404, "Question not found")
        await require_role(cur, actor.id, item["subject_id"], roles=("owner", "publisher"))
    return {"item": item}


@router.post("/questions/{canonical_id}/quick-fix")
async def quick_fix_question(
    canonical_id: str,
    body: QuickFixIn,
    actor: Staff,
) -> dict:
    """Direct, immediate, revision-backed question & answer fix for owner/publisher admins."""
    if not canonical_id or len(canonical_id) > 100:
        raise HTTPException(404, "Question not found")

    async with cursor() as cur:
        await cur.execute(
            """SELECT q.*, qc.subject_id AS cur_subject_id, qc.subject_label AS cur_subject_label
                 FROM canonical_questions q
                 LEFT JOIN question_classifications qc
                   ON qc.question_id = q.id AND qc.review_status = 'approved'
                WHERE q.id = %s
                FOR UPDATE OF q""",
            (canonical_id,),
        )
        q = await cur.fetchone()
        if not q or q["status"] == "merged":
            raise HTTPException(404, "Question not found")

        await require_role(cur, actor.id, q["cur_subject_id"], roles=("owner", "publisher"), lock=True)
        if body.subject_id is not None and body.subject_id != q["cur_subject_id"]:
            await require_role(cur, actor.id, body.subject_id, roles=("owner", "publisher"), lock=True)

        old_opts = q["options"] if isinstance(q["options"], list) else []
        old_ans_idx = _find_answer_index(old_opts, q["answer_text"])

        # Snapshot original state into question_revisions if this is the first revision
        await cur.execute(
            "SELECT COALESCE(MAX(revision_no), 0)::int AS max_no FROM question_revisions WHERE canonical_id = %s",
            (canonical_id,),
        )
        max_no = int((await cur.fetchone())["max_no"] or 0)
        if max_no == 0:
            await cur.execute(
                """INSERT INTO question_revisions
                     (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
                   VALUES (%s, 1, %s, %s::jsonb, %s, %s, 'baseline', 'Original state before first quick fix', %s)""",
                (
                    canonical_id,
                    q["question"],
                    json.dumps(old_opts, ensure_ascii=False),
                    old_ans_idx,
                    q["explanation"] or "",
                    actor.id,
                ),
            )
            max_no = 1
        previous_revision_no = max_no

        new_question = body.question if body.question is not None else q["question"]
        question_changed = new_question != q["question"]

        new_direction = (body.direction or None) if body.direction is not None else q["direction"]
        new_passage = (body.passage or None) if body.passage is not None else q["passage"]

        new_opts = body.options if body.options is not None else old_opts
        if q["type"] == "mcq":
            if len(new_opts) < 2:
                raise HTTPException(422, "An MCQ must have at least 2 options")
            if any(not isinstance(o, str) or not o.strip() for o in new_opts):
                raise HTTPException(422, "Every MCQ option must have non-empty text")
        options_changed = new_opts != old_opts

        if q["type"] == "mcq":
            if body.clear_answer:
                new_ans_idx = None
                new_ans_text = None
                new_ans_src = "none"
            elif body.answer_index is not None:
                if body.answer_index >= len(new_opts):
                    raise HTTPException(422, "Selected answer option is out of range")
                new_ans_idx = body.answer_index
                new_ans_text = new_opts[new_ans_idx]
                if body.answer_source and body.answer_source != "none":
                    new_ans_src = body.answer_source
                elif q["answer_source"] in ("official", "key", "derived"):
                    new_ans_src = q["answer_source"]
                else:
                    new_ans_src = "key"
            else:
                # Preserve existing answer by index when options were edited (e.g., typo fix inside correct option)
                if old_ans_idx is not None and old_ans_idx < len(new_opts):
                    new_ans_idx = old_ans_idx
                    new_ans_text = new_opts[old_ans_idx]
                    new_ans_src = body.answer_source or q["answer_source"] or "key"
                else:
                    new_ans_idx = None
                    new_ans_text = q["answer_text"] if not options_changed else None
                    new_ans_src = body.answer_source or q["answer_source"] or "none"
            if new_ans_text is None:
                new_ans_src = "none"
        else:
            new_ans_idx = None
            new_ans_text = q["answer_text"]
            new_ans_src = q["answer_source"] or "none"

        new_explanation = body.explanation if body.explanation is not None else (q["explanation"] or "")
        new_status = body.status if body.status is not None else q["status"]
        new_disputed = body.key_disputed if body.key_disputed is not None else bool(q["key_disputed"])
        new_dispute_note = (body.dispute_note or None) if body.dispute_note is not None else q["dispute_note"]

        # Guardrail C1: prevent removing passage from a live passage-dependent comprehension MCQ
        if body.passage is not None or body.question is not None or body.status == "live":
            from ..services.taxonomy_guardrail import check_comprehension_passage_integrity

            comp_errors = check_comprehension_passage_integrity(
                question_text=new_question,
                passage=new_passage,
                question_type=q["type"],
                status=new_status,
            )
            if comp_errors and not body.force_cross_domain:
                raise HTTPException(422, comp_errors[0])

        # Guardrail D1: block stale source-image recovery placeholder directions on live questions
        if new_direction and (body.direction is not None or body.passage is not None or body.status == "live"):
            from ..services.taxonomy_guardrail import check_placeholder_direction

            await cur.execute(
                """SELECT bool_or(COALESCE(has_diagram, FALSE)) AS has_diagram,
                          MAX(NULLIF(TRIM(figure_image), '')) AS figure_image
                     FROM appearances
                    WHERE canonical_id = %s""",
                (canonical_id,),
            )
            fig_row = await cur.fetchone()
            dir_errors = check_placeholder_direction(
                direction=new_direction,
                passage=new_passage,
                has_diagram=bool(fig_row["has_diagram"]) if fig_row else False,
                figure_image=fig_row["figure_image"] if fig_row else None,
                status=new_status,
            )
            if dir_errors:
                raise HTTPException(422, dir_errors[0])

        # Guardrail M1: enforce MCQ option completeness and keyed answer_text consistency
        if q["type"] == "mcq":
            from ..services.taxonomy_guardrail import check_mcq_integrity

            mcq_errors = check_mcq_integrity(
                question_type=q["type"],
                options=new_opts,
                answer_text=new_ans_text,
                answer_source=new_ans_src,
                status=new_status,
            )
            if mcq_errors:
                raise HTTPException(422, mcq_errors[0])

        # Validate & update subject / topic classification if supplied
        new_subject_label: str | None = None
        if body.subject_id is not None:
            sid = body.subject_id.strip()
            await cur.execute(
                "SELECT id, label FROM review_taxonomy WHERE id = %s AND level = 'subject' AND active",
                (sid,),
            )
            subj_row = await cur.fetchone()
            if not subj_row:
                raise HTTPException(422, f"Unknown active subject: {sid}")
            if sid != q["cur_subject_id"]:
                from ..services.taxonomy_guardrail import check_taxonomy_assignment

                await cur.execute(
                    """SELECT DISTINCT cp.collection_id, p.exam_name
                         FROM appearances a
                         JOIN papers p ON p.id = a.paper_id
                         LEFT JOIN collection_papers cp ON cp.paper_id = a.paper_id
                        WHERE a.canonical_id = %s""",
                    (canonical_id,),
                )
                ctx_rows = await cur.fetchall()
                col_ids = [r["collection_id"] for r in ctx_rows if r.get("collection_id")]
                paper_title = next((r["exam_name"] for r in ctx_rows if r.get("exam_name")), None)
                guard_errors = check_taxonomy_assignment(
                    new_subject_id=sid,
                    old_subject_id=q["cur_subject_id"],
                    question_text=new_question,
                    options=new_opts,
                    paper_title=paper_title,
                    collection_ids=col_ids,
                    rationale=body.reason,
                    allow_cross_domain_override=bool(body.force_cross_domain),
                )
                if guard_errors:
                    raise HTTPException(422, guard_errors[0])
            new_subject_label = subj_row["label"]

            tid: str | None = None
            tlabel: str | None = None
            if body.topic_id is not None and body.topic_id.strip():
                tid_val = body.topic_id.strip()
                await cur.execute(
                    "SELECT id, label FROM review_taxonomy WHERE id = %s AND level = 'topic' AND parent_id = %s AND active",
                    (tid_val, sid),
                )
                topic_row = await cur.fetchone()
                if not topic_row:
                    raise HTTPException(422, f"Topic {tid_val} does not belong to subject {sid}")
                tid, tlabel = topic_row["id"], topic_row["label"]

            stid: str | None = None
            stlabel: str | None = None
            if tid and body.subtopic_id is not None and body.subtopic_id.strip():
                stid_val = body.subtopic_id.strip()
                await cur.execute(
                    "SELECT id, label FROM review_taxonomy WHERE id = %s AND level = 'subtopic' AND parent_id = %s AND active",
                    (stid_val, tid),
                )
                sub_row = await cur.fetchone()
                if not sub_row:
                    raise HTTPException(422, f"Subtopic {stid_val} does not belong to topic {tid}")
                stid, stlabel = sub_row["id"], sub_row["label"]

            await cur.execute(
                """INSERT INTO question_classifications
                     (question_id, subject_id, subject_label, topic_id, topic_label,
                      subtopic_id, subtopic_label, taxonomy_version, source, review_status, is_primary, updated_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, '2.3', 'manual', 'approved', true, now())
                   ON CONFLICT (question_id) DO UPDATE SET
                     subject_id = EXCLUDED.subject_id,
                     subject_label = EXCLUDED.subject_label,
                     topic_id = EXCLUDED.topic_id,
                     topic_label = EXCLUDED.topic_label,
                     subtopic_id = EXCLUDED.subtopic_id,
                     subtopic_label = EXCLUDED.subtopic_label,
                     source = 'manual',
                     review_status = 'approved',
                     is_primary = true,
                     updated_at = now()""",
                (canonical_id, subj_row["id"], subj_row["label"], tid, tlabel, stid, stlabel),
            )

        cq_sets = [
            "question = %s",
            "direction = %s",
            "passage = %s",
            "options = %s::jsonb",
            "answer_text = %s",
            "answer_source = %s",
            "explanation = %s",
            "status = %s",
            "key_disputed = %s",
            "dispute_note = %s",
            "updated_at = now()",
        ]
        cq_vals: list[object] = [
            new_question,
            new_direction,
            new_passage,
            json.dumps(new_opts, ensure_ascii=False),
            new_ans_text,
            new_ans_src,
            new_explanation or None,
            new_status,
            new_disputed,
            new_dispute_note,
        ]
        if question_changed:
            cq_sets.append("question_markup = NULL")
        if options_changed:
            cq_sets.append("options_markup = NULL")
        if new_subject_label is not None:
            cq_sets.append("subject = %s")
            cq_vals.append(new_subject_label)
        cq_vals.append(canonical_id)
        await cur.execute(f"UPDATE canonical_questions SET {', '.join(cq_sets)} WHERE id = %s", cq_vals)

        await _sync_appearances(
            cur,
            canonical_id,
            appearance_id=body.appearance_id,
            old_options=old_opts,
            new_question=new_question,
            question_changed=question_changed,
            new_options=new_opts,
            options_changed=options_changed,
            new_direction=new_direction,
            new_passage=new_passage,
            new_ans_idx=new_ans_idx,
            new_ans_text=new_ans_text,
            new_ans_src=new_ans_src,
            new_subject_label=new_subject_label,
        )

        resolved_reports = 0
        if body.resolve_open_reports:
            await cur.execute(
                """UPDATE content_reports
                      SET status = 'fixed', resolved_by = %s, resolved_at = now()
                    WHERE canonical_id = %s AND status IN ('open', 'confirmed')""",
                (actor.id, canonical_id),
            )
            resolved_reports = cur.rowcount or 0

        next_no = max_no + 1
        await cur.execute(
            """INSERT INTO question_revisions
                 (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
               VALUES (%s, %s, %s, %s::jsonb, %s, %s, 'admin-quick-fix', %s, %s)""",
            (
                canonical_id,
                next_no,
                new_question,
                json.dumps(new_opts, ensure_ascii=False),
                new_ans_idx,
                new_explanation,
                body.reason or "Admin quick fix",
                actor.id,
            ),
        )

        item = await _fetch_triage_item(cur, canonical_id, body.appearance_id, actor.id)

    return {
        "item": item,
        "revision_no": next_no,
        "previous_revision_no": previous_revision_no,
        "resolved_reports": resolved_reports,
    }


@router.post("/questions/{canonical_id}/revert-revision")
async def revert_question_revision(
    canonical_id: str,
    body: RevertRevisionIn,
    actor: Staff,
) -> dict:
    """Restore a canonical question to a prior question_revisions snapshot (append-only history)."""
    async with cursor() as cur:
        await cur.execute(
            """SELECT q.*, qc.subject_id AS cur_subject_id
                 FROM canonical_questions q
                 LEFT JOIN question_classifications qc
                   ON qc.question_id = q.id AND qc.review_status = 'approved'
                WHERE q.id = %s
                FOR UPDATE OF q""",
            (canonical_id,),
        )
        q = await cur.fetchone()
        if not q or q["status"] == "merged":
            raise HTTPException(404, "Question not found")
        await require_role(cur, actor.id, q["cur_subject_id"], roles=("owner", "publisher"), lock=True)

        await cur.execute(
            """SELECT revision_no, stem, options, answer_index, explanation
                 FROM question_revisions
                WHERE canonical_id = %s AND revision_no = %s""",
            (canonical_id, body.revision_no),
        )
        rev = await cur.fetchone()
        if not rev:
            raise HTTPException(404, f"Revision #{body.revision_no} not found")

        old_opts = q["options"] if isinstance(q["options"], list) else []
        rev_opts = rev["options"] if isinstance(rev["options"], list) else []
        rev_idx = rev["answer_index"]
        rev_ans_text = (
            rev_opts[rev_idx]
            if rev_idx is not None and 0 <= rev_idx < len(rev_opts)
            else None
        )
        rev_ans_src = q["answer_source"] if (rev_ans_text and q["answer_source"] in ("official", "key", "derived")) else ("key" if rev_ans_text else "none")

        await cur.execute(
            """UPDATE canonical_questions
                  SET question = %s,
                      question_markup = NULL,
                      options = %s::jsonb,
                      options_markup = NULL,
                      answer_text = %s,
                      answer_source = %s,
                      explanation = %s,
                      updated_at = now()
                WHERE id = %s""",
            (
                rev["stem"],
                json.dumps(rev_opts, ensure_ascii=False),
                rev_ans_text,
                rev_ans_src,
                rev["explanation"] or None,
                canonical_id,
            ),
        )
        await _sync_appearances(
            cur,
            canonical_id,
            appearance_id=body.appearance_id,
            old_options=old_opts,
            new_question=rev["stem"],
            question_changed=True,
            new_options=rev_opts,
            options_changed=True,
            new_direction=q["direction"],
            new_passage=q["passage"],
            new_ans_idx=rev_idx,
            new_ans_text=rev_ans_text,
            new_ans_src=rev_ans_src,
            new_subject_label=None,
        )

        await cur.execute(
            "SELECT COALESCE(MAX(revision_no), 0)::int + 1 AS next_no FROM question_revisions WHERE canonical_id = %s",
            (canonical_id,),
        )
        next_no = int((await cur.fetchone())["next_no"])
        await cur.execute(
            """INSERT INTO question_revisions
                 (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
               VALUES (%s, %s, %s, %s::jsonb, %s, %s, 'admin-revert', %s, %s)""",
            (
                canonical_id,
                next_no,
                rev["stem"],
                json.dumps(rev_opts, ensure_ascii=False),
                rev_idx,
                rev["explanation"] or "",
                f"Reverted to rev #{body.revision_no}: {body.reason}",
                actor.id,
            ),
        )
        item = await _fetch_triage_item(cur, canonical_id, body.appearance_id, actor.id)

    return {"item": item, "revision_no": next_no, "restored_from": body.revision_no}


@router.get("/paper-answers")
async def get_paper_answers_for_editor(
    actor: Staff,
    paper_id: str = Query(..., min_length=1, max_length=300),
) -> dict:
    """Staff-only bulk answer lookup for rapid PDF key verification on PaperViewer."""
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"), lock=False)
        await cur.execute(
            """SELECT a.id AS appearance_id, a.canonical_id, a.options, a.answer_index,
                      q.answer_text, COALESCE(q.answer_source, a.answer_source, 'none') AS answer_source,
                      q.explanation
                 FROM appearances a
                 JOIN canonical_questions q ON q.id = a.canonical_id
                WHERE a.paper_id = %s
                  AND q.status IN ('live', 'held')""",
            (paper_id,),
        )
        rows = await cur.fetchall()

    answers: dict[str, dict] = {}
    for r in rows:
        ap_opts = r["options"] if isinstance(r["options"], list) else []
        idx = r["answer_index"]
        if idx is None and r["answer_text"]:
            idx = _find_answer_index(ap_opts, r["answer_text"])
        answers[r["appearance_id"]] = {
            "canonical_id": r["canonical_id"],
            "answer_index": idx,
            "answer_text": r["answer_text"],
            "answer_source": r["answer_source"],
            "explanation": r["explanation"],
        }
    return {"paper_id": paper_id, "answers": answers}


class FigureUploadIn(StrictModel):
    appearance_id: str | None = Field(None, max_length=120)
    image_data_url: str | None = Field(None, max_length=5_500_000)
    remove: bool = False


@router.post("/questions/{canonical_id}/figure")
async def update_question_figure(
    canonical_id: str,
    body: FigureUploadIn,
    actor: Staff,
) -> dict:
    """Upload, replace, or remove a question diagram image (PNG/JPEG/WebP)."""
    import base64
    import hashlib
    import io
    import os
    from pathlib import Path
    from ..source_files import figure_image_url

    if not canonical_id or len(canonical_id) > 100:
        raise HTTPException(404, "Question not found")

    figures_dir = Path(os.environ.get("FINNA_FIGURES_DIR", "/srv/study/papers/figures"))
    new_figure_ref: str | None = None

    if not body.remove:
        raw_url = (body.image_data_url or "").strip()
        if not raw_url.startswith("data:image/") or ";base64," not in raw_url:
            raise HTTPException(422, "Please choose a valid PNG, JPEG, or WebP image.")
        b64_part = raw_url.split(";base64,", 1)[1]
        try:
            raw_bytes = base64.b64decode(b64_part, validate=True)
        except Exception:
            raise HTTPException(422, "Invalid image encoding.") from None
        if len(raw_bytes) > 3 * 1024 * 1024:
            raise HTTPException(422, "Image must be under 3 MB.")
        try:
            from PIL import Image

            img = Image.open(io.BytesIO(raw_bytes))
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            png_bytes = buf.getvalue()
        except Exception:
            if not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
                raise HTTPException(422, "Could not read image. Please upload a PNG or JPEG.") from None
            png_bytes = raw_bytes

        digest = hashlib.sha256(png_bytes).hexdigest()[:32]
        filename = f"{digest}.png"
        figures_dir.mkdir(parents=True, exist_ok=True)
        (figures_dir / filename).write_bytes(png_bytes)
        new_figure_ref = f"images/crops/{filename}"

    async with cursor() as cur:
        await cur.execute(
            """SELECT q.id, qc.subject_id AS cur_subject_id
                 FROM canonical_questions q
                 LEFT JOIN question_classifications qc
                   ON qc.question_id = q.id AND qc.review_status = 'approved'
                WHERE q.id = %s
                FOR UPDATE OF q""",
            (canonical_id,),
        )
        q = await cur.fetchone()
        if not q:
            raise HTTPException(404, "Question not found")
        await require_role(cur, actor.id, q["cur_subject_id"], roles=("owner", "publisher"), lock=True)

        if body.appearance_id:
            await cur.execute(
                """UPDATE appearances
                      SET figure_image = %s,
                          has_diagram = %s
                    WHERE id = %s AND canonical_id = %s""",
                (new_figure_ref, bool(new_figure_ref), body.appearance_id, canonical_id),
            )
        else:
            await cur.execute(
                """UPDATE appearances
                      SET figure_image = %s,
                          has_diagram = %s
                    WHERE canonical_id = %s""",
                (new_figure_ref, bool(new_figure_ref), canonical_id),
            )

    return {
        "canonical_id": canonical_id,
        "figure_image_url": figure_image_url(new_figure_ref),
        "has_diagram": bool(new_figure_ref),
    }


@router.get("/recent-edits")
async def list_recent_quick_edits(
    actor: Staff,
    limit: int = Query(50, ge=1, le=100),
) -> dict:
    """Plain-English feed of recent quick fixes & reverts for team review."""
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"), lock=False)
        await cur.execute(
            """SELECT qr.id, qr.canonical_id, qr.revision_no, qr.stem, qr.answer_index,
                      qr.basis, qr.reason, qr.created_at,
                      COALESCE(u.email, u.handle, qr.actor_id) AS actor,
                      p.exam_name AS paper_title, a.id AS appearance_id, a.qnum,
                      (SELECT MAX(prev.revision_no)::int
                         FROM question_revisions prev
                        WHERE prev.canonical_id = qr.canonical_id
                          AND prev.revision_no < qr.revision_no) AS prev_revision_no
                 FROM question_revisions qr
                 LEFT JOIN users u ON u.id = qr.actor_id
                 LEFT JOIN LATERAL (
                   SELECT ap.id, ap.paper_id, ap.qnum
                     FROM appearances ap
                    WHERE ap.canonical_id = qr.canonical_id
                    ORDER BY ap.is_primary DESC, ap.id
                    LIMIT 1
                 ) a ON TRUE
                 LEFT JOIN papers p ON p.id = a.paper_id
                WHERE qr.basis IN ('admin-quick-fix', 'admin-revert')
                ORDER BY qr.created_at DESC, qr.id DESC
                LIMIT %s""",
            (limit,),
        )
        rows = await cur.fetchall()
    return {
        "items": [
            {
                "id": r["id"],
                "canonical_id": r["canonical_id"],
                "appearance_id": r["appearance_id"],
                "revision_no": r["revision_no"],
                "prev_revision_no": r["prev_revision_no"],
                "stem": r["stem"],
                "answer_index": r["answer_index"],
                "basis": r["basis"],
                "reason": r["reason"],
                "actor": r["actor"],
                "paper_title": r["paper_title"],
                "qnum": r["qnum"],
                "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            }
            for r in rows
        ]
    }


class BulkPaperAnswerItem(StrictModel):
    canonical_id: str = Field(..., min_length=1, max_length=100)
    appearance_id: str = Field(..., min_length=1, max_length=120)
    answer_index: int | None = Field(None, ge=0, le=9)


class BulkPaperAnswersIn(StrictModel):
    paper_id: str = Field(..., min_length=1, max_length=300)
    answer_source: Literal["official", "key", "derived"] = "official"
    reason: str = Field("Updated from paper answer key grid", max_length=500)
    updates: list[BulkPaperAnswerItem] = Field(..., min_length=1, max_length=250)


@router.post("/paper-answers/bulk")
async def bulk_update_paper_answers(
    body: BulkPaperAnswersIn,
    actor: Staff,
) -> dict:
    """Batch-save answer key letters (A/B/C/D) for a paper with full revision history."""
    updated = 0
    skipped = 0
    changed_answers: dict[str, dict] = {}

    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"), lock=True)

        for item in body.updates:
            await cur.execute(
                """SELECT q.id, q.type, q.question, q.direction, q.passage, q.options,
                          q.answer_text, q.answer_source, q.explanation, q.status,
                          qc.subject_id AS cur_subject_id
                     FROM canonical_questions q
                     LEFT JOIN question_classifications qc
                       ON qc.question_id = q.id AND qc.review_status = 'approved'
                    WHERE q.id = %s
                    FOR UPDATE OF q""",
                (item.canonical_id,),
            )
            q = await cur.fetchone()
            if not q or q["type"] != "mcq" or q["status"] == "merged":
                skipped += 1
                continue

            opts = q["options"] if isinstance(q["options"], list) else []
            old_idx = _find_answer_index(opts, q["answer_text"])
            new_idx = item.answer_index
            if new_idx is not None and (new_idx < 0 or new_idx >= len(opts)):
                skipped += 1
                continue

            new_ans_text = opts[new_idx] if new_idx is not None else None
            new_ans_src = body.answer_source if new_idx is not None else "none"

            if new_idx == old_idx and (q["answer_source"] or "none") == new_ans_src:
                skipped += 1
                continue

            await cur.execute(
                "SELECT COALESCE(MAX(revision_no), 0)::int AS max_no FROM question_revisions WHERE canonical_id = %s",
                (item.canonical_id,),
            )
            max_no = int((await cur.fetchone())["max_no"] or 0)
            if max_no == 0:
                await cur.execute(
                    """INSERT INTO question_revisions
                         (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
                       VALUES (%s, 1, %s, %s::jsonb, %s, %s, 'baseline', 'Original state before key grid edit', %s)""",
                    (
                        item.canonical_id,
                        q["question"],
                        json.dumps(opts, ensure_ascii=False),
                        old_idx,
                        q["explanation"] or "",
                        actor.id,
                    ),
                )
                max_no = 1

            next_no = max_no + 1
            await cur.execute(
                """UPDATE canonical_questions
                      SET answer_text = %s,
                          answer_source = %s
                    WHERE id = %s""",
                (new_ans_text, new_ans_src, item.canonical_id),
            )
            await _sync_appearances(
                cur,
                item.canonical_id,
                appearance_id=item.appearance_id,
                old_options=opts,
                new_question=q["question"],
                question_changed=False,
                new_options=opts,
                options_changed=False,
                new_direction=q["direction"],
                new_passage=q["passage"],
                new_ans_idx=new_idx,
                new_ans_text=new_ans_text,
                new_ans_src=new_ans_src,
                new_subject_label=None,
            )
            await cur.execute(
                """INSERT INTO question_revisions
                     (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
                   VALUES (%s, %s, %s, %s::jsonb, %s, %s, 'admin-quick-fix', %s, %s)""",
                (
                    item.canonical_id,
                    next_no,
                    q["question"],
                    json.dumps(opts, ensure_ascii=False),
                    new_idx,
                    q["explanation"] or "",
                    body.reason.strip() or "Updated from paper answer key grid",
                    actor.id,
                ),
            )
            updated += 1
            changed_answers[item.appearance_id] = {
                "canonical_id": item.canonical_id,
                "answer_index": new_idx,
                "answer_text": new_ans_text,
                "answer_source": new_ans_src,
                "explanation": q["explanation"],
            }

    return {
        "paper_id": body.paper_id,
        "updated": updated,
        "skipped": skipped,
        "answers": changed_answers,
    }


# ---------------------------------------------------------------------------
# SSC Exam Branch Readiness & Owner Launch Controls (Phase F)
# ---------------------------------------------------------------------------


class SscBranchStateBody(StrictModel):
    listing: Literal["hidden", "coming_soon", "live"]
    launch_enabled: bool
    approve_pending_tags: bool = False


@router.get("/ssc/readiness")
async def ssc_branch_readiness(actor: Staff) -> dict:
    """Admin/staff readiness summary for the SSC exam branch (works while hidden)."""
    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='6s'")
        await _require_any_staff(cur, actor)

        await cur.execute(
            "SELECT id, title, short_title, launch_enabled, listing, position FROM exam_scopes WHERE id = 'ssc'"
        )
        scope = await cur.fetchone()
        if not scope:
            raise HTTPException(404, "SSC exam scope is not registered")

        await cur.execute(
            """
            SELECT
              (SELECT COUNT(*)::int FROM papers WHERE exam_scope_id = 'ssc') AS papers,
              (SELECT COUNT(*)::int FROM sittings WHERE exam_scope_id = 'ssc') AS sittings,
              (SELECT COUNT(DISTINCT a.canonical_id)::int
                 FROM appearances a JOIN papers p ON p.id = a.paper_id
                WHERE p.exam_scope_id = 'ssc') AS questions,
              (SELECT COUNT(DISTINCT a.canonical_id)::int
                 FROM appearances a JOIN papers p ON p.id = a.paper_id
                 JOIN canonical_questions q ON q.id = a.canonical_id
                WHERE p.exam_scope_id = 'ssc' AND q.answer_source = 'derived') AS answered_derived,
              (SELECT COUNT(DISTINCT a.canonical_id)::int
                 FROM appearances a JOIN papers p ON p.id = a.paper_id
                 JOIN canonical_questions q ON q.id = a.canonical_id
                WHERE p.exam_scope_id = 'ssc' AND q.answer_source = 'none') AS unanswered,
              (SELECT COUNT(*)::int FROM appearance_sittings aps
                 JOIN sittings s ON s.id = aps.sitting_id
                WHERE s.exam_scope_id = 'ssc') AS sitting_links,
              (SELECT COUNT(*)::int FROM exam_syllabus WHERE exam_scope_id = 'ssc') AS syllabus_rows,
              (SELECT COUNT(*)::int FROM collections WHERE exam_scope_id = 'ssc') AS collections,
              (SELECT COUNT(*)::int FROM question_classifications qc
                WHERE qc.question_id IN (
                  SELECT DISTINCT a.canonical_id FROM appearances a
                  JOIN papers p ON p.id = a.paper_id WHERE p.exam_scope_id = 'ssc'
                ) AND qc.review_status = 'pending') AS tags_pending,
              (SELECT COUNT(*)::int FROM question_classifications qc
                WHERE qc.question_id IN (
                  SELECT DISTINCT a.canonical_id FROM appearances a
                  JOIN papers p ON p.id = a.paper_id WHERE p.exam_scope_id = 'ssc'
                ) AND qc.review_status = 'approved') AS tags_approved,
              (SELECT COUNT(*)::int FROM canonical_questions q
                WHERE q.id IN (
                  SELECT DISTINCT a.canonical_id FROM appearances a
                  JOIN papers p ON p.id = a.paper_id WHERE p.exam_scope_id = 'ssc'
                ) AND q.explanation IS NOT NULL) AS d1_explanations_nonzero,
              (SELECT COUNT(*)::int FROM canonical_questions q
                WHERE q.id IN (
                  SELECT DISTINCT a.canonical_id FROM appearances a
                  JOIN papers p ON p.id = a.paper_id WHERE p.exam_scope_id = 'ssc'
                ) AND q.answer_source NOT IN ('derived', 'none')) AS d2_bad_answer_source,
              (SELECT COUNT(*)::int FROM dupe_candidates
                WHERE blocked = true AND checks->>'cross_exam' = 'true') AS d4_blocked_cross_exam_dupes,
              (SELECT COUNT(*)::int FROM v_launch_all
                WHERE id LIKE 'cq_ssc_%') AS leak_v_launch_all
            """
        )
        counts = dict(await cur.fetchone() or {})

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
             WHERE s.exam_scope_id = 'ssc'
             GROUP BY COALESCE(s.exam_family, 'Other')
             ORDER BY questions DESC, exam_family
            """
        )
        families = [dict(r) for r in await cur.fetchall()]

        await cur.execute(
            """
            SELECT p.id, p.paper_subject, COUNT(a.id)::int AS questions,
                   COUNT(a.id) FILTER (WHERE a.answer_source = 'derived')::int AS answered
              FROM papers p
              LEFT JOIN appearances a ON a.paper_id = p.id
             WHERE p.exam_scope_id = 'ssc'
             GROUP BY p.id, p.paper_subject
             ORDER BY p.paper_subject
            """
        )
        papers = [dict(r) for r in await cur.fetchall()]

        await cur.execute(
            """
            SELECT q.id, q.question, q.answer_text, q.answer_source,
                   p.paper_subject,
                   ARRAY(
                     SELECT aps.raw_label
                       FROM appearance_sittings aps
                      WHERE aps.appearance_id = a.id
                      ORDER BY aps.raw_label
                      LIMIT 4
                   ) AS sittings
              FROM appearances a
              JOIN papers p ON p.id = a.paper_id
              JOIN canonical_questions q ON q.id = a.canonical_id
             WHERE p.exam_scope_id = 'ssc'
             ORDER BY q.id
             LIMIT 5
            """
        )
        samples = [dict(r) for r in await cur.fetchall()]

    return {
        "scope": dict(scope),
        "counts": counts,
        "guardrails_clean": (
            counts.get("d1_explanations_nonzero", 0) == 0
            and counts.get("d2_bad_answer_source", 0) == 0
            and counts.get("leak_v_launch_all", 0) == 0
        ),
        "exam_families": families,
        "papers": papers,
        "samples": samples,
    }


@router.post("/ssc/state")
async def update_ssc_branch_state(body: SscBranchStateBody, actor: Staff) -> dict:
    """Owner-only transition for SSC scope visibility/launch and optional tag approval."""
    if body.listing == "live" and not body.launch_enabled:
        raise HTTPException(400, "listing='live' requires launch_enabled=true")

    async with cursor() as cur:
        await _require_owner_with_mfa(cur, actor, read_only=False)

        if body.launch_enabled:
            await cur.execute(
                """
                SELECT
                  (SELECT COUNT(*)::int FROM canonical_questions q
                    WHERE q.id IN (
                      SELECT DISTINCT a.canonical_id FROM appearances a
                      JOIN papers p ON p.id = a.paper_id WHERE p.exam_scope_id = 'ssc'
                    ) AND q.explanation IS NOT NULL) AS d1_expl,
                  (SELECT COUNT(*)::int FROM canonical_questions q
                    WHERE q.id IN (
                      SELECT DISTINCT a.canonical_id FROM appearances a
                      JOIN papers p ON p.id = a.paper_id WHERE p.exam_scope_id = 'ssc'
                    ) AND q.answer_source NOT IN ('derived', 'none')) AS d2_bad
                """
            )
            g = await cur.fetchone() or {}
            if g.get("d1_expl", 0) > 0 or g.get("d2_bad", 0) > 0:
                raise HTTPException(
                    409,
                    f"SSC guardrails failed (d1_explanations={g.get('d1_expl')}, d2_bad_answer_source={g.get('d2_bad')})",
                )

        tags_approved = 0
        if body.approve_pending_tags:
            await cur.execute(
                """
                UPDATE question_classifications
                   SET review_status = 'approved',
                       updated_at = now()
                 WHERE review_status = 'pending'
                   AND question_id IN (
                     SELECT DISTINCT a.canonical_id
                       FROM appearances a
                       JOIN papers p ON p.id = a.paper_id
                      WHERE p.exam_scope_id = 'ssc'
                   )
                """
            )
            tags_approved = cur.rowcount

        await cur.execute(
            """
            UPDATE exam_scopes
               SET launch_enabled = %s,
                   listing = %s
             WHERE id = 'ssc'
         RETURNING id, title, short_title, launch_enabled, listing, position
            """,
            (body.launch_enabled, body.listing),
        )
        updated_scope = await cur.fetchone()
        if not updated_scope:
            raise HTTPException(404, "SSC exam scope is not registered")

    from ..services.public_catalog_cache import catalog_cache
    catalog_cache.clear()
    return {
        "scope": dict(updated_scope),
        "tags_approved": tags_approved,
    }
