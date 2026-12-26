"""Staff-verified official notices, calendar dates and private learner follows."""

from datetime import date
from typing import Annotated, Literal
from urllib.parse import urlsplit
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from psycopg.types.json import Jsonb
from ..db import cursor
from ..deps import current_user, require_account
from ..services.review_identity import Actor, identity, require_role
from .materials import write_guard

router = APIRouter(prefix="/api", tags=["exam calendar"])
User = Annotated[str, Depends(current_user)]
Account = Annotated[str, Depends(require_account)]
Staff = Annotated[Actor, Depends(identity)]
Kind = Literal["notification", "deadline", "admit_card", "exam", "answer_key", "result"]
DatePrecision = Literal["exact", "month", "quarter", "tba"]
PUBLIC = "e.id,e.collection_id,c.title AS exam_title,e.title,e.kind,e.starts_on,e.ends_on,e.date_precision,e.tentative,e.date_label,e.vacancies,e.pinned,e.summary,e.source_url,e.source_reference,e.verification_note,e.verified_on,e.version,e.published_at,e.updated_at,e.state"
JOIN = " FROM exam_calendar_events e LEFT JOIN collections c ON c.id=e.collection_id "
TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date"
DEFAULT_SOURCE_URL = "https://mpsc.mizoram.gov.in"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Event(Strict):
    title: str = Field(min_length=3, max_length=180)
    collection_id: str | None = Field(default=None, max_length=100)
    kind: Kind
    starts_on: date | None = None
    ends_on: date | None = None
    date_precision: DatePrecision = "exact"
    tentative: bool = False
    date_label: str = Field(default="", max_length=80)
    vacancies: str = Field(default="", max_length=80)
    pinned: bool = False
    summary: str = Field(default="", max_length=3000)
    source_url: str = Field(default=DEFAULT_SOURCE_URL, max_length=2000)
    source_reference: str = Field(default="MPSC Official Notice", max_length=300)
    verification_note: str = Field(default="Entered via Exam Dates CMS", max_length=1000)
    verified_on: date | None = None
    state: Literal["draft", "published", "archived"] = "draft"

    @field_validator("source_url")
    @classmethod
    def official(cls, v):
        if not v:
            return DEFAULT_SOURCE_URL
        try:
            u = urlsplit(v)
            port = u.port
        except ValueError:
            raise ValueError("Invalid official source URL")
        host = (u.hostname or "").lower()
        allowed = host in {"mpsc.mizoram.gov.in", "mpsconline.mizoram.gov.in"} or host.endswith(".mizoram.gov.in")
        if (
            u.scheme != "https"
            or not allowed
            or u.username
            or u.password
            or port not in (None, 443)
            or any(ord(x) < 33 for x in v)
        ):
            raise ValueError(
                "Use an HTTPS source on the official MPSC or Mizoram government website"
            )
        return v

    @model_validator(mode="after")
    def dates(self):
        from zoneinfo import ZoneInfo
        from datetime import datetime

        today_ist = datetime.now(ZoneInfo("Asia/Kolkata")).date()
        if not self.verified_on:
            self.verified_on = today_ist
        if not self.source_reference:
            self.source_reference = "MPSC Official Notice"
        if not self.verification_note:
            self.verification_note = "Entered via Exam Dates CMS"
        if self.ends_on and (not self.starts_on or self.ends_on < self.starts_on):
            raise ValueError("End date must follow start date")
        if self.kind != "notification" and self.date_precision != "tba" and not self.starts_on:
            raise ValueError("This event needs a date (or choose TBA)")
        if self.verified_on > today_ist:
            raise ValueError("Verification date cannot be in the future")
        return self


class Save(Strict):
    expected_version: int = Field(ge=0)
    reason: str = Field(default="Updated via Exam Dates CMS", max_length=1000)
    event: Event


class Toggle(Strict):
    enabled: bool


class Follow(Toggle):
    collection_id: str = Field(min_length=1, max_length=100)


class Watch(Toggle):
    event_id: str = Field(min_length=1, max_length=100)


def span(start: date, end: date):
    if end < start or (end - start).days > 366:
        raise HTTPException(422, "Choose a date range of at most 366 days")


@router.get("/calendar/events")
async def events(
    response: Response,
    start: date,
    end: date,
    kind: Kind | None = None,
    collection_id: str | None = Query(None, max_length=100),
    limit: int = Query(100, ge=1, le=100),
    offset: int = Query(0, ge=0, le=100000),
):
    span(start, end)
    response.headers["Cache-Control"] = "public, max-age=30"
    async with cursor() as cur:
        where = "WHERE (e.collection_id IS NULL OR c.visibility='public') AND e.state='published' AND e.starts_on<=%s AND COALESCE(e.ends_on,e.starts_on)>=%s AND (%s::text IS NULL OR e.kind=%s) AND (%s::text IS NULL OR e.collection_id=%s)"
        args = (end, start, kind, kind, collection_id, collection_id)
        await cur.execute("SELECT count(*) AS n" + JOIN + where, args)
        total = (await cur.fetchone())["n"]
        await cur.execute(
            "SELECT "
            + PUBLIC
            + JOIN
            + where
            + " ORDER BY e.starts_on,e.id LIMIT %s OFFSET %s",
            (*args, limit, offset),
        )
        return {"items": await cur.fetchall(), "total": total}


@router.get("/calendar/upcoming")
async def upcoming_events(
    response: Response,
    kind: Kind | None = None,
    limit: int = Query(20, ge=1, le=60),
):
    """Published upcoming MPSC exam dates, tentative schedules & deadlines for Home."""
    response.headers["Cache-Control"] = "public, max-age=30"
    async with cursor() as cur:
        # Include exact/range dates >= today, month/quarter events whose month hasn't ended yet,
        # and TBA entries — pinned first, then soonest scheduled date.
        where = (
            "WHERE (e.collection_id IS NULL OR c.visibility='public') "
            "AND e.state='published' "
            "AND ("
            "  e.date_precision='tba' "
            "  OR (e.date_precision='month' AND e.starts_on >= date_trunc('month', " + TODAY + ")::date) "
            "  OR (e.date_precision='quarter' AND e.starts_on >= date_trunc('quarter', " + TODAY + ")::date) "
            "  OR COALESCE(e.ends_on, e.starts_on) >= " + TODAY + " "
            ") "
            "AND (%s::text IS NULL OR e.kind=%s)"
        )
        await cur.execute(
            "SELECT "
            + PUBLIC
            + JOIN
            + where
            + " ORDER BY e.pinned DESC, (e.starts_on IS NULL) ASC, e.starts_on ASC, e.published_at DESC, e.id LIMIT %s",
            (kind, kind, limit),
        )
        items = await cur.fetchall()
        return {"items": items, "total": len(items)}


@router.get("/calendar/notices")
async def notices(
    response: Response,
    kind: Kind | None = None,
    collection_id: str | None = Query(None, max_length=100),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0, le=100000),
):
    response.headers["Cache-Control"] = "public, max-age=30"
    async with cursor() as cur:
        await cur.execute(
            "SELECT "
            + PUBLIC
            + JOIN
            + "WHERE (e.collection_id IS NULL OR c.visibility='public') AND e.state='published' AND (%s::text IS NULL OR e.kind=%s) AND (%s::text IS NULL OR e.collection_id=%s) ORDER BY e.published_at DESC,e.id LIMIT %s OFFSET %s",
            (kind, kind, collection_id, collection_id, limit + 1, offset),
        )
        rows = await cur.fetchall()
        return {"items": rows[:limit], "has_more": len(rows) > limit}


@router.get("/calendar/events/{eid}")
async def public_event(eid: str, response: Response):
    response.headers["Cache-Control"] = "public, max-age=30"
    async with cursor() as cur:
        await cur.execute(
            "SELECT "
            + PUBLIC
            + JOIN
            + "WHERE (e.collection_id IS NULL OR c.visibility='public') AND e.id=%s AND (e.state='published' OR (e.state='archived' AND e.published_at IS NOT NULL))",
            (eid,),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, "Notice not found or withdrawn")
        return row


@router.get("/me/calendar")
async def personal(user: User, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await cur.execute(
            "SELECT collection_id FROM user_exam_bookmarks WHERE user_id=%s", (user,)
        )
        follows = [r["collection_id"] for r in await cur.fetchall()]
        await cur.execute(
            "SELECT event_id FROM user_calendar_saved WHERE user_id=%s", (user,)
        )
        saved = [r["event_id"] for r in await cur.fetchall()]
        await cur.execute(
            "SELECT reminders FROM user_calendar_preferences WHERE user_id=%s", (user,)
        )
        pref = await cur.fetchone()
        await cur.execute(
            "SELECT "
            + PUBLIC
            + JOIN
            + "WHERE (e.collection_id IS NULL OR c.visibility='public') AND e.state='published' AND COALESCE(e.ends_on,e.starts_on)>="
            + TODAY
            + " AND (e.collection_id=ANY(%s) OR e.id=ANY(%s)) ORDER BY e.starts_on,e.id LIMIT 1",
            (follows, saved),
        )
        upcoming = await cur.fetchone()
        await cur.execute(
            "SELECT email IS NOT NULL AS registered FROM users WHERE id=%s", (user,)
        )
        account = await cur.fetchone()
        return {
            "registered": bool(account and account["registered"]),
            "following": follows,
            "saved": saved,
            "reminders": bool(pref and pref["reminders"]),
            "upcoming": upcoming,
        }


@router.post("/me/calendar/reminders")
async def preferences(body: Toggle, user: Account, request: Request):
    await write_guard(request, user)
    async with cursor() as cur:
        await cur.execute(
            "INSERT INTO user_calendar_preferences(user_id,reminders) VALUES(%s,%s) ON CONFLICT(user_id) DO UPDATE SET reminders=excluded.reminders,updated_at=now()",
            (user, body.enabled),
        )
    return {"reminders": body.enabled}


@router.post("/me/calendar/follow")
async def follow(body: Follow, user: Account, request: Request):
    await write_guard(request, user)
    async with cursor() as cur:
        await cur.execute(
            "SELECT 1 FROM collections WHERE id=%s AND visibility='public'",
            (body.collection_id,),
        )
        if not await cur.fetchone():
            raise HTTPException(404, "Exam not found")
        if body.enabled:
            await cur.execute("SELECT 1 FROM users WHERE id=%s FOR UPDATE", (user,))
            await cur.execute(
                "SELECT count(*) AS n FROM user_exam_bookmarks WHERE user_id=%s AND NOT EXISTS(SELECT 1 FROM user_exam_bookmarks WHERE user_id=%s AND collection_id=%s)",
                (user, user, body.collection_id),
            )
            if (await cur.fetchone())["n"] >= 100:
                raise HTTPException(409, "At most 100 followed exams are supported")
            await cur.execute(
                "INSERT INTO user_exam_bookmarks(user_id,collection_id) VALUES(%s,%s) ON CONFLICT DO NOTHING",
                (user, body.collection_id),
            )
        else:
            await cur.execute(
                "DELETE FROM user_exam_bookmarks WHERE user_id=%s AND collection_id=%s",
                (user, body.collection_id),
            )
    return {"following": body.enabled}


@router.post("/me/calendar/save")
async def watch(body: Watch, user: Account, request: Request):
    await write_guard(request, user)
    async with cursor() as cur:
        await cur.execute(
            "SELECT 1 FROM exam_calendar_events WHERE id=%s AND state='published'",
            (body.event_id,),
        )
        if not await cur.fetchone() and body.enabled:
            raise HTTPException(404, "Notice not found")
        if body.enabled:
            await cur.execute("SELECT 1 FROM users WHERE id=%s FOR UPDATE", (user,))
            await cur.execute(
                "SELECT count(*) AS n FROM user_calendar_saved WHERE user_id=%s AND NOT EXISTS(SELECT 1 FROM user_calendar_saved WHERE user_id=%s AND event_id=%s)",
                (user, user, body.event_id),
            )
            if (await cur.fetchone())["n"] >= 500:
                raise HTTPException(409, "At most 500 saved notices are supported")
            await cur.execute(
                "INSERT INTO user_calendar_saved(user_id,event_id) VALUES(%s,%s) ON CONFLICT DO NOTHING",
                (user, body.event_id),
            )
        else:
            await cur.execute(
                "DELETE FROM user_calendar_saved WHERE user_id=%s AND event_id=%s",
                (user, body.event_id),
            )
    return {"saved": body.enabled}


@router.get("/admin/calendar")
async def admin_list(
    actor: Staff,
    response: Response,
    state: Literal["all", "published", "draft", "archived"] = "all",
    q: str | None = Query(None, max_length=120),
    offset: int = Query(0, ge=0, le=100000),
):
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"))
        where: list[str] = []
        args: list[object] = []
        if state != "all":
            where.append("e.state=%s")
            args.append(state)
        if q and q.strip():
            like = f"%{q.strip()}%"
            where.append("(e.title ILIKE %s OR COALESCE(c.title,'') ILIKE %s OR e.date_label ILIKE %s OR e.summary ILIKE %s)")
            args.extend([like, like, like, like])
        clause = ("WHERE " + " AND ".join(where) + " ") if where else ""
        await cur.execute(
            "SELECT e.*,c.title AS exam_title"
            + JOIN
            + clause
            + "ORDER BY e.pinned DESC, (e.starts_on IS NULL) ASC, e.starts_on DESC, e.updated_at DESC, e.id LIMIT 100 OFFSET %s",
            (*args, offset),
        )
        return {"items": await cur.fetchall()}


@router.post("/admin/calendar/{eid}")
async def save_event(eid: str, body: Save, actor: Staff):
    if len(eid) > 100:
        raise HTTPException(422, "Notice ID too long")
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"))
        # Serializes creation and updates of the same absent/existing ID.
        await cur.execute(
            "SELECT pg_advisory_xact_lock(hashtext(%s))", ("calendar:" + eid,)
        )
        await cur.execute(
            "SELECT * FROM exam_calendar_events WHERE id=%s FOR UPDATE", (eid,)
        )
        old = await cur.fetchone()
        if (old["version"] if old else 0) != body.expected_version:
            raise HTTPException(409, "This notice changed. Reload before saving.")
        if body.event.collection_id:
            await cur.execute(
                "SELECT 1 FROM collections WHERE id=%s AND visibility='public'",
                (body.event.collection_id,),
            )
            if not await cur.fetchone():
                raise HTTPException(422, "Choose a public exam collection")
        data = body.event.model_dump(mode="json")
        version = body.expected_version + 1
        columns = list(data)
        reason = (body.reason or "").strip() or "Updated via Exam Dates CMS"
        if old:
            await cur.execute(
                "UPDATE exam_calendar_events SET "
                + ",".join(k + "=%s" for k in columns)
                + ",version=%s,updated_by=%s,updated_at=now(),published_at=CASE WHEN %s='published' THEN COALESCE(published_at, now()) ELSE published_at END WHERE id=%s",
                (*data.values(), version, actor.id, body.event.state, eid),
            )
        else:
            await cur.execute(
                "INSERT INTO exam_calendar_events(id,"
                + ",".join(columns)
                + ",created_by,updated_by,published_at) VALUES("
                + ",".join(["%s"] * (len(columns) + 3))
                + ",CASE WHEN %s='published' THEN now() END)",
                (eid, *data.values(), actor.id, actor.id, body.event.state),
            )
        await cur.execute(
            "INSERT INTO calendar_history(event_id,actor_id,version,reason,snapshot) VALUES(%s,%s,%s,%s,%s)",
            (eid, actor.id, version, reason, Jsonb(data)),
        )
        await cur.execute(
            "SELECT e.*,c.title AS exam_title" + JOIN + "WHERE e.id=%s", (eid,)
        )
        return await cur.fetchone()


@router.post("/admin/calendar/{eid}/delete")
async def delete_event(eid: str, actor: Staff):
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"))
        await cur.execute("DELETE FROM exam_calendar_events WHERE id=%s RETURNING id", (eid,))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, "Notice not found")
        return {"deleted": True, "id": eid}


@router.get("/admin/calendar/{eid}/history")
async def history(eid: str, actor: Staff, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"))
        await cur.execute(
            "SELECT version,reason,snapshot,created_at,actor_id FROM calendar_history WHERE event_id=%s ORDER BY version DESC LIMIT 100",
            (eid,),
        )
        return {"items": await cur.fetchall()}

# Owned scheduling shares this calendar surface and its existing router registration.
from . import calendar_owned
router.include_router(calendar_owned.router)
