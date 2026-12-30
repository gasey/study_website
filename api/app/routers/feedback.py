"""Learner Feedback & Support Tickets: submissions, personal history, and staff triage."""
from __future__ import annotations

import hashlib
import re
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from ..db import cursor
from ..services.account_identity import account_session
from ..services.anti_scrape import _BoundedWindowStore, client_ip
from ..services.explanation_voice import check_ai_leak
from ..services.review_identity import Actor, identity, require_role

router = APIRouter(prefix="/api", tags=["feedback"])
Staff = Annotated[Actor, Depends(identity)]

FeedbackCategory = Literal[
    "bug",
    "question_error",
    "complaint",
    "feature",
    "content_request",
    "account_billing",
    "other",
]
FeedbackSeverity = Literal["low", "normal", "urgent"]
FeedbackPlatform = Literal["web", "android_app", "ios_app", "expo_native"]
FeedbackStatus = Literal["open", "in_review", "resolved", "closed"]

STAFF_ROLES: tuple[str, ...] = ("owner", "publisher", "senior", "reviewer")
_STATUS_VALUES: tuple[str, ...] = ("open", "in_review", "resolved", "closed")

_IMAGE_DATA_RE = re.compile(r"^data:image/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$")
_MAX_IMAGE_DATA_LEN = 900_000
_REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

_SUBMIT_RATE_LIMIT = 15
_SUBMIT_RATE_WINDOW_SECONDS = 600.0
_submit_rate_windows = _BoundedWindowStore(max_keys=10_000)

_ADMIN_COLUMNS = (
    "id, reference_code, category, severity, subject, message, page_url, platform, "
    "app_version, contact_name, contact_email, screenshot_data, user_id, status, "
    "admin_reply, admin_notes, resolved_by, resolved_at, created_at, updated_at"
)

_LEARNER_COLUMNS = (
    "id, reference_code, category, severity, subject, message, status, page_url, "
    "platform, (screenshot_data IS NOT NULL AND screenshot_data <> '') AS has_screenshot, "
    "admin_reply, created_at, updated_at, resolved_at"
)


def reset_feedback_rate_limits() -> None:
    """Clear in-memory feedback submission rate-limit buckets (for tests)."""
    _submit_rate_windows.clear()


def _validate_contact_email(v: str) -> str:
    if not v:
        return ""
    if any(ch.isspace() for ch in v):
        raise ValueError("Please enter a valid email address")
    parts = v.split("@")
    if len(parts) != 2 or not parts[0]:
        raise ValueError("Please enter a valid email address")
    domain = parts[1]
    if "." not in domain or domain.startswith(".") or domain.endswith(".") or ".." in domain:
        raise ValueError("Please enter a valid email address")
    return v


def _validate_screenshot_data(v: str | None) -> str | None:
    if v is None or v == "":
        return None
    if len(v) > _MAX_IMAGE_DATA_LEN:
        raise ValueError("Screenshot exceeds the maximum allowed size (~650 KB)")
    if not _IMAGE_DATA_RE.fullmatch(v):
        raise ValueError("Screenshot must be a base64 WebP, JPEG, or PNG data URI")
    return v


def _enforce_human_voice_reply(v: str | None) -> str | None:
    if not v:
        return v
    leaks = check_ai_leak(v)
    if leaks:
        raise ValueError(
            f"Remove AI/model/prompt references from admin_reply ({leaks[0]['match']})"
        )
    return v


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class FeedbackCreate(Strict):
    category: FeedbackCategory
    severity: FeedbackSeverity = "normal"
    subject: str = Field(min_length=3, max_length=180)
    message: str = Field(min_length=10, max_length=4000)
    page_url: str = Field(default="", max_length=500)
    platform: FeedbackPlatform = "web"
    app_version: str = Field(default="", max_length=60)
    contact_name: str = Field(default="", max_length=100)
    contact_email: str = Field(default="", max_length=180)
    screenshot_data: str | None = None

    @field_validator("contact_email")
    @classmethod
    def check_contact_email(cls, v: str) -> str:
        return _validate_contact_email(v)

    @field_validator("screenshot_data")
    @classmethod
    def check_screenshot_data(cls, v: str | None) -> str | None:
        return _validate_screenshot_data(v)


class FeedbackAdminUpdate(Strict):
    status: FeedbackStatus | None = None
    admin_reply: str | None = Field(default=None, max_length=4000)
    admin_notes: str | None = Field(default=None, max_length=4000)

    @field_validator("admin_reply")
    @classmethod
    def check_admin_reply(cls, v: str | None) -> str | None:
        return _enforce_human_voice_reply(v)


async def _optional_authenticated_user(request: Request) -> str | None:
    """Resolve authenticated user without ever creating phantom guest rows."""
    mobile = getattr(request.state, "mobile_session", None)
    if mobile:
        return mobile["user_id"]
    session = await account_session(request)
    if session:
        return session["user_id"]
    return None


def _resolve_device_key(request: Request) -> str:
    raw_device = (request.headers.get("x-device-id") or "").strip()
    if len(raw_device) >= 8:
        return hashlib.sha256(raw_device.encode("utf-8")).hexdigest()[:24]
    return ""


def _generate_reference_code() -> str:
    return "FIN-" + "".join(secrets.choice(_REF_ALPHABET) for _ in range(5))


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _format_learner_ticket(row: dict) -> dict:
    has_screenshot = (
        bool(row["has_screenshot"])
        if "has_screenshot" in row
        else bool(row.get("screenshot_data"))
    )
    return {
        "id": row["id"],
        "reference_code": row["reference_code"],
        "category": row["category"],
        "severity": row["severity"],
        "subject": row["subject"],
        "message": row["message"],
        "status": row["status"],
        "page_url": row["page_url"],
        "platform": row["platform"],
        "has_screenshot": has_screenshot,
        "admin_reply": row["admin_reply"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "resolved_at": row["resolved_at"],
    }


def _format_admin_ticket(row: dict) -> dict:
    return {
        "id": row["id"],
        "reference_code": row["reference_code"],
        "category": row["category"],
        "severity": row["severity"],
        "subject": row["subject"],
        "message": row["message"],
        "page_url": row["page_url"],
        "platform": row["platform"],
        "app_version": row["app_version"],
        "contact_name": row["contact_name"],
        "contact_email": row["contact_email"],
        "screenshot_data": row["screenshot_data"],
        "has_screenshot": bool(row["screenshot_data"]),
        "user_id": row["user_id"],
        "status": row["status"],
        "admin_reply": row["admin_reply"],
        "admin_notes": row["admin_notes"],
        "resolved_by": row["resolved_by"],
        "resolved_at": row["resolved_at"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.post("/feedback")
async def create_feedback(body: FeedbackCreate, request: Request, response: Response):
    """Submit a learner feedback ticket (works for web cookie, mobile bearer, or guest)."""
    response.headers["Cache-Control"] = "private, no-store"
    allowed_req, retry_after = _submit_rate_windows.record_and_check(
        f"feedback_submit:{client_ip(request)}",
        _SUBMIT_RATE_LIMIT,
        _SUBMIT_RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        raise HTTPException(
            429,
            "Too many feedback submissions. Please try again in a few minutes.",
            headers={"Retry-After": str(max(1, int(retry_after or 60)))},
        )

    uid = await _optional_authenticated_user(request)
    device_key = _resolve_device_key(request)

    contact_name = body.contact_name
    contact_email = body.contact_email

    async with cursor() as cur:
        if uid and (not contact_name or not contact_email):
            await cur.execute(
                "SELECT name, handle, email FROM users WHERE id = %s",
                (uid,),
            )
            user_row = await cur.fetchone()
            if user_row:
                if not contact_name:
                    contact_name = (
                        (user_row.get("name") or user_row.get("handle") or "").strip()
                    )[:100]
                if not contact_email:
                    contact_email = ((user_row.get("email") or "").strip())[:180]

        row = None
        for _ in range(5):
            ticket_id = "fb_" + secrets.token_hex(8)
            ref_code = _generate_reference_code()
            await cur.execute(
                f"""INSERT INTO learner_feedback_tickets (
                        id, reference_code, category, severity, subject, message,
                        page_url, platform, app_version, contact_name, contact_email,
                        screenshot_data, user_id, device_key
                    ) VALUES (
                        %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s,
                        %s, %s, %s
                    )
                    ON CONFLICT (reference_code) DO NOTHING
                    RETURNING {_LEARNER_COLUMNS}""",
                (
                    ticket_id,
                    ref_code,
                    body.category,
                    body.severity,
                    body.subject,
                    body.message,
                    body.page_url,
                    body.platform,
                    body.app_version,
                    contact_name,
                    contact_email,
                    body.screenshot_data,
                    uid,
                    device_key,
                ),
            )
            row = await cur.fetchone()
            if row:
                break

        if not row:
            raise HTTPException(500, "Could not generate a unique feedback reference code")

    return _format_learner_ticket(row)


@router.get("/feedback/mine")
async def list_my_feedback(request: Request, response: Response):
    """Return the caller's own submitted feedback tickets (learner-safe fields only)."""
    response.headers["Cache-Control"] = "private, no-store"
    uid = await _optional_authenticated_user(request)
    device_key = _resolve_device_key(request)

    if not uid and not device_key:
        return {"items": [], "total": 0}

    if uid and device_key:
        where_sql = "WHERE (user_id = %s OR (user_id IS NULL AND device_key = %s))"
        args: tuple[object, ...] = (uid, device_key)
    elif uid:
        where_sql = "WHERE user_id = %s"
        args = (uid,)
    else:
        where_sql = "WHERE user_id IS NULL AND device_key = %s"
        args = (device_key,)

    async with cursor() as cur:
        await cur.execute(
            f"SELECT count(*)::int AS n FROM learner_feedback_tickets {where_sql}",
            args,
        )
        total = int((await cur.fetchone())["n"])

        await cur.execute(
            f"""SELECT {_LEARNER_COLUMNS}
                FROM learner_feedback_tickets
                {where_sql}
                ORDER BY created_at DESC, id DESC
                LIMIT 50""",
            args,
        )
        rows = await cur.fetchall()

    return {
        "items": [_format_learner_ticket(row) for row in rows],
        "total": total,
    }


@router.get("/admin/feedback")
async def admin_list_feedback(
    actor: Staff,
    response: Response,
    status: FeedbackStatus | None = None,
    category: FeedbackCategory | None = None,
    q: str | None = Query(None, max_length=100),
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0, le=5000),
):
    """List learner feedback tickets with filters and status counts (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)

        where_clauses: list[str] = []
        args: list[object] = []

        if status is not None:
            where_clauses.append("status = %s")
            args.append(status)
        if category is not None:
            where_clauses.append("category = %s")
            args.append(category)

        cleaned_q = (q or "").strip()
        if cleaned_q:
            pattern = f"%{_escape_like(cleaned_q)}%"
            where_clauses.append(
                "(reference_code ILIKE %s ESCAPE '\\' "
                "OR subject ILIKE %s ESCAPE '\\' "
                "OR message ILIKE %s ESCAPE '\\' "
                "OR contact_name ILIKE %s ESCAPE '\\' "
                "OR contact_email ILIKE %s ESCAPE '\\' "
                "OR page_url ILIKE %s ESCAPE '\\')"
            )
            args.extend([pattern] * 6)

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        await cur.execute(
            "SELECT status, count(*)::int AS cnt FROM learner_feedback_tickets GROUP BY status"
        )
        counts = {st: 0 for st in _STATUS_VALUES}
        for crow in await cur.fetchall():
            if crow["status"] in counts:
                counts[crow["status"]] = int(crow["cnt"])
        counts["all"] = sum(counts[st] for st in _STATUS_VALUES)

        await cur.execute(
            f"SELECT count(*)::int AS n FROM learner_feedback_tickets {where_sql}",
            tuple(args),
        )
        total = int((await cur.fetchone())["n"])

        await cur.execute(
            f"""SELECT {_ADMIN_COLUMNS}
                FROM learner_feedback_tickets
                {where_sql}
                ORDER BY created_at DESC, id DESC
                LIMIT %s OFFSET %s""",
            (*args, limit, offset),
        )
        rows = await cur.fetchall()

    items = [_format_admin_ticket(row) for row in rows]
    return {
        "items": items,
        "total": total,
        "has_more": offset + len(items) < total,
        "counts": counts,
    }


@router.patch("/admin/feedback/{ticket_id}")
async def admin_update_feedback(
    ticket_id: str,
    body: FeedbackAdminUpdate,
    actor: Staff,
    response: Response,
):
    """Update status, learner-visible reply, or internal notes on a ticket (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    raw_updates = body.model_dump(exclude_unset=True)
    updates = {k: v for k, v in raw_updates.items() if v is not None}
    if not updates:
        raise HTTPException(422, "Provide at least one field to update")

    if "admin_reply" in updates:
        try:
            _enforce_human_voice_reply(updates["admin_reply"])
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    set_clauses: list[str] = []
    args: list[object] = []

    if "status" in updates:
        new_status = updates["status"]
        set_clauses.append("status = %s")
        args.append(new_status)
        if new_status in ("resolved", "closed"):
            set_clauses.append("resolved_by = %s")
            args.append(actor.id)
            set_clauses.append("resolved_at = now()")
        else:
            set_clauses.append("resolved_by = NULL")
            set_clauses.append("resolved_at = NULL")

    if "admin_reply" in updates:
        set_clauses.append("admin_reply = %s")
        args.append(updates["admin_reply"])

    if "admin_notes" in updates:
        set_clauses.append("admin_notes = %s")
        args.append(updates["admin_notes"])

    set_clauses.append("updated_at = now()")
    args.append(ticket_id)

    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)
        await cur.execute(
            f"""UPDATE learner_feedback_tickets
                SET {", ".join(set_clauses)}
                WHERE id = %s
                RETURNING {_ADMIN_COLUMNS}""",
            tuple(args),
        )
        updated = await cur.fetchone()
        if not updated:
            raise HTTPException(404, "Feedback ticket not found")

    return _format_admin_ticket(updated)


@router.delete("/admin/feedback/{ticket_id}")
async def admin_delete_feedback(ticket_id: str, actor: Staff, response: Response):
    """Delete a learner feedback ticket (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)
        await cur.execute(
            "DELETE FROM learner_feedback_tickets WHERE id = %s RETURNING id",
            (ticket_id,),
        )
        deleted = await cur.fetchone()
        if not deleted:
            raise HTTPException(404, "Feedback ticket not found")

    return {"deleted": True, "id": ticket_id}
