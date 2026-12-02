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
