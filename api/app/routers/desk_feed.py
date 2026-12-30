"""Desk Broadcast Feed: staff-published study notes, polls, posters, tips & news."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import re
import secrets
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from ..db import cursor
from ..services.account_identity import account_session
from ..services.anti_scrape import _BoundedWindowStore, client_ip
from ..services.explanation_voice import check_ai_leak
from ..services.review_identity import Actor, grants, identity, require_role

router = APIRouter(prefix="/api", tags=["desk feed"])
Staff = Annotated[Actor, Depends(identity)]

Kind = Literal["note", "poll", "poster", "tip", "news"]
Emoji = Literal["fire", "like", "bulb", "heart", "clap"]
RoleLabel = Literal["Admin", "Mentor", "Contributor", "Finna Desk"]
AdminStatusFilter = Literal["all", "published", "scheduled", "draft"]

EMOJIS: tuple[str, ...] = ("fire", "like", "bulb", "heart", "clap")
STAFF_ROLES: tuple[str, ...] = ("owner", "publisher", "senior", "reviewer")

_IMAGE_DATA_RE = re.compile(r"^data:image/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$")
_MAX_IMAGE_DATA_LEN = 900_000
_MAX_IMAGES_PER_POST = 4
_MAX_IMAGE_CAPTION_LEN = 240
_MAX_POLL_OPTION_LEN = 140
_HOST_RE = re.compile(r"^[a-z0-9.-]+$")

_VOTE_RATE_LIMIT_PER_MIN = 60
_REACT_RATE_LIMIT_PER_MIN = 120
_BOOKMARK_RATE_LIMIT_PER_MIN = 120
_VIEW_RATE_LIMIT_PER_MIN = 180
_COMMENT_RATE_LIMIT_PER_5MIN = 20
_RATE_WINDOW_SECONDS = 60.0
_COMMENT_RATE_WINDOW_SECONDS = 300.0
_vote_rate_windows = _BoundedWindowStore(max_keys=10_000)
_react_rate_windows = _BoundedWindowStore(max_keys=10_000)
_bookmark_rate_windows = _BoundedWindowStore(max_keys=10_000)
_view_rate_windows = _BoundedWindowStore(max_keys=10_000)
_comment_rate_windows = _BoundedWindowStore(max_keys=10_000)

_LIVE_POST_SQL = "published = TRUE AND (publish_at IS NULL OR publish_at <= now())"

_POST_COLUMNS = (
    "id, kind, tag, title, body, poster_name, poster_role, credit_text, source_url, "
    "image_data, image_caption, images, poll_question, poll_options, poll_correct_index, "
    "poll_explanation, pinned, published, publish_at, reply_to_id, allow_comments, "
    "cta_label, cta_path, view_count, created_by, created_at, updated_at"
)


def reset_desk_feed_rate_limits() -> None:
    """Clear in-memory vote/reaction/bookmark/view/comment rate-limit buckets (for tests)."""
    _vote_rate_windows.clear()
    _react_rate_windows.clear()
    _bookmark_rate_windows.clear()
    _view_rate_windows.clear()
    _comment_rate_windows.clear()


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _validate_source_url(v: str) -> str:
    if not v:
        return ""
    if any(ord(ch) < 33 for ch in v):
        raise ValueError("Source URL must not contain spaces or control characters")
    try:
        parsed = urlsplit(v)
        _ = parsed.port
    except ValueError as exc:
        raise ValueError("Invalid source URL") from exc
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme.lower() not in ("http", "https")
        or not host
        or parsed.username
        or parsed.password
        or not (_HOST_RE.fullmatch(host) and ("." in host or host == "localhost"))
    ):
        raise ValueError("Source URL must use http:// or https:// with a valid host")
    return v


def _validate_cta_path(v: str) -> str:
    if not v:
        return ""
    if len(v) > 300:
        raise ValueError("CTA path must be at most 300 characters")
    if not v.startswith("/") or v.startswith("//") or "\\" in v:
        raise ValueError("CTA path must be an internal path starting with '/'")
    if any(ord(ch) < 33 or ord(ch) == 127 or ch.isspace() for ch in v):
        raise ValueError("CTA path must not contain spaces or control characters")
    return v


def _validate_image_data(v: str | None) -> str | None:
    if v is None or v == "":
        return None
    if len(v) > _MAX_IMAGE_DATA_LEN:
        raise ValueError("Image exceeds the maximum allowed size (~650 KB)")
    if not _IMAGE_DATA_RE.fullmatch(v):
        raise ValueError("Image must be a base64 WebP, JPEG, or PNG data URI")
    return v


def _validate_poll_options_list(options: list[str]) -> list[str]:
    cleaned: list[str] = []
    for raw in options:
        item = raw.strip()
        if not item:
            raise ValueError("Poll options must be non-empty")
        if len(item) > _MAX_POLL_OPTION_LEN:
            raise ValueError(f"Each poll option must be at most {_MAX_POLL_OPTION_LEN} characters")
        cleaned.append(item)
    return cleaned


def _normalize_publish_at(v: datetime | None) -> datetime | None:
    if v is None:
        return None
    if v.tzinfo is None:
        return v.replace(tzinfo=timezone.utc)
    return v


def _enforce_human_voice(
    fields: dict[str, str | None],
    poll_options: list[str] | None = None,
    images: list["DeskPostImage"] | None = None,
) -> None:
    for field_name, value in fields.items():
        if not value:
            continue
        leaks = check_ai_leak(value)
        if leaks:
            raise ValueError(
                f"Remove AI/model/prompt references from {field_name} ({leaks[0]['match']})"
            )
    if poll_options:
        for idx, option in enumerate(poll_options):
            leaks = check_ai_leak(option)
            if leaks:
                raise ValueError(
                    f"Remove AI/model/prompt references from poll_options[{idx}] ({leaks[0]['match']})"
                )
    if images:
        for idx, img in enumerate(images):
            if not img.caption:
                continue
            leaks = check_ai_leak(img.caption)
            if leaks:
                raise ValueError(
                    f"Remove AI/model/prompt references from images[{idx}].caption ({leaks[0]['match']})"
                )


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class DeskPostImage(Strict):
    data: str
    caption: str = Field(default="", max_length=_MAX_IMAGE_CAPTION_LEN)

    @field_validator("data")
    @classmethod
    def check_data(cls, v: str) -> str:
        validated = _validate_image_data(v)
        if not validated:
            raise ValueError("Image must be a base64 WebP, JPEG, or PNG data URI")
        return validated


def _validate_images_list(images: list[DeskPostImage]) -> list[DeskPostImage]:
    if len(images) > _MAX_IMAGES_PER_POST:
        raise ValueError(f"At most {_MAX_IMAGES_PER_POST} images are allowed per post")
    return images


class DeskPostCreate(Strict):
    kind: Kind = "note"
    tag: str = Field(default="", max_length=60)
    title: str = Field(default="", max_length=220)
    body: str = Field(default="", max_length=4000)
    poster_name: str = Field(default="Finna Desk", max_length=80)
    poster_role: RoleLabel = "Admin"
    credit_text: str = Field(default="", max_length=160)
    source_url: str = Field(default="", max_length=2000)
    image_data: str | None = None
    image_caption: str = Field(default="", max_length=300)
    images: list[DeskPostImage] = Field(default_factory=list)
    poll_question: str = Field(default="", max_length=300)
    poll_options: list[str] = Field(default_factory=list)
    poll_correct_index: int | None = Field(default=None, ge=0, le=5)
    poll_explanation: str = Field(default="", max_length=1500)
    pinned: bool = False
    published: bool = True
    publish_at: datetime | None = None
    reply_to_id: str | None = Field(default=None, max_length=80)
    allow_comments: bool = False
    cta_label: str = Field(default="", max_length=80)
    cta_path: str = Field(default="", max_length=300)

    @field_validator("source_url")
    @classmethod
    def check_source_url(cls, v: str) -> str:
        return _validate_source_url(v)

    @field_validator("cta_path")
    @classmethod
    def check_cta_path(cls, v: str) -> str:
        return _validate_cta_path(v)

    @field_validator("image_data")
    @classmethod
    def check_image_data(cls, v: str | None) -> str | None:
        return _validate_image_data(v)

    @field_validator("images")
    @classmethod
    def check_images(cls, v: list[DeskPostImage]) -> list[DeskPostImage]:
        return _validate_images_list(v)

    @field_validator("poll_options")
    @classmethod
    def check_poll_options(cls, v: list[str]) -> list[str]:
        return _validate_poll_options_list(v)

    @field_validator("reply_to_id")
    @classmethod
    def check_reply_to_id(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        return v

    @field_validator("publish_at", mode="before")
    @classmethod
    def check_empty_publish_at(cls, v):
        if v == "":
            return None
        return v

    @field_validator("publish_at")
    @classmethod
    def check_publish_at_tz(cls, v: datetime | None) -> datetime | None:
        return _normalize_publish_at(v)

    @model_validator(mode="after")
    def validate_post(self) -> "DeskPostCreate":
        if not self.poster_name:
            self.poster_name = "Finna Desk"

        if self.images:
            self.image_data = self.images[0].data
            self.image_caption = self.images[0].caption
        elif self.image_data:
            self.images = [
                DeskPostImage(
                    data=self.image_data,
                    caption=(self.image_caption or "")[:_MAX_IMAGE_CAPTION_LEN],
                )
            ]

        if not any((self.title, self.body, self.image_data, self.images, self.poll_question)):
            raise ValueError("Provide at least one of title, body, image_data, images, or poll_question")

        if self.poll_question:
            if not (2 <= len(self.poll_options) <= 6):
                raise ValueError("Polls must include between 2 and 6 options")
        else:
            if self.poll_options:
                raise ValueError("Add a poll_question when providing poll_options")
            if self.poll_correct_index is not None:
                raise ValueError("Cannot set poll_correct_index without a poll")

        if self.poll_correct_index is not None:
            if not (0 <= self.poll_correct_index < len(self.poll_options)):
                raise ValueError("poll_correct_index must be within poll_options bounds")

        _enforce_human_voice(
            {
                "title": self.title,
                "body": self.body,
                "image_caption": self.image_caption,
                "poll_question": self.poll_question,
                "poll_explanation": self.poll_explanation,
                "credit_text": self.credit_text,
                "cta_label": self.cta_label,
            },
            self.poll_options,
            self.images,
        )
        return self


class DeskPostUpdate(Strict):
    kind: Kind | None = None
    tag: str | None = Field(default=None, max_length=60)
    title: str | None = Field(default=None, max_length=220)
    body: str | None = Field(default=None, max_length=4000)
    poster_name: str | None = Field(default=None, max_length=80)
    poster_role: RoleLabel | None = None
    credit_text: str | None = Field(default=None, max_length=160)
    source_url: str | None = Field(default=None, max_length=2000)
    image_data: str | None = None
    image_caption: str | None = Field(default=None, max_length=300)
    images: list[DeskPostImage] | None = None
    poll_question: str | None = Field(default=None, max_length=300)
    poll_options: list[str] | None = None
    poll_correct_index: int | None = Field(default=None, ge=0, le=5)
    poll_explanation: str | None = Field(default=None, max_length=1500)
    pinned: bool | None = None
    published: bool | None = None
    publish_at: datetime | None = None
    reply_to_id: str | None = Field(default=None, max_length=80)
    allow_comments: bool | None = None
    cta_label: str | None = Field(default=None, max_length=80)
    cta_path: str | None = Field(default=None, max_length=300)

    @field_validator("source_url")
    @classmethod
    def check_source_url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _validate_source_url(v)

    @field_validator("cta_path")
    @classmethod
    def check_cta_path(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _validate_cta_path(v)

    @field_validator("image_data")
    @classmethod
    def check_image_data(cls, v: str | None) -> str | None:
        return _validate_image_data(v)

    @field_validator("images")
    @classmethod
    def check_images(cls, v: list[DeskPostImage] | None) -> list[DeskPostImage] | None:
        if v is None:
            return None
        return _validate_images_list(v)

    @field_validator("poll_options")
    @classmethod
    def check_poll_options(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return None
        return _validate_poll_options_list(v)

    @field_validator("reply_to_id")
    @classmethod
    def check_reply_to_id(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        return v

    @field_validator("publish_at", mode="before")
    @classmethod
    def check_empty_publish_at(cls, v):
        if v == "":
            return None
        return v

    @field_validator("publish_at")
    @classmethod
    def check_publish_at_tz(cls, v: datetime | None) -> datetime | None:
        return _normalize_publish_at(v)

    @model_validator(mode="after")
    def validate_voice(self) -> "DeskPostUpdate":
        _enforce_human_voice(
            {
                "title": self.title,
                "body": self.body,
                "image_caption": self.image_caption,
                "poll_question": self.poll_question,
                "poll_explanation": self.poll_explanation,
                "credit_text": self.credit_text,
                "cta_label": self.cta_label,
            },
            self.poll_options,
            self.images,
        )
        return self


class VoteRequest(Strict):
    option_index: int = Field(ge=0, le=5)


class ReactRequest(Strict):
    emoji: Emoji


class CommentCreate(Strict):
    body: str = Field(min_length=1, max_length=1000)


async def _optional_authenticated_user(request: Request) -> str | None:
    """Resolve authenticated user without ever creating phantom guest rows."""
    mobile = getattr(request.state, "mobile_session", None)
    if mobile:
        return mobile["user_id"]
    session = await account_session(request)
    if session:
        return session["user_id"]
    return None


def _resolve_actor_key(request: Request, uid: str | None, *, fallback_ip_ua: bool) -> str | None:
    if uid:
        return f"u:{uid}"
    raw_device = (request.headers.get("x-device-id") or "").strip()
    if len(raw_device) >= 8:
        digest = hashlib.sha256(raw_device.encode("utf-8")).hexdigest()[:24]
        return f"d:{digest}"
    if fallback_ip_ua:
        raw_guest = f"{client_ip(request)}|{request.headers.get('user-agent', '')[:120]}"
        digest = hashlib.sha256(raw_guest.encode("utf-8")).hexdigest()[:24]
        return f"g:{digest}"
    return None


def _format_poll_options(raw_options: list[str], vote_counts: dict[int, int]) -> tuple[list[dict], int]:
    total = sum(int(vote_counts.get(idx, 0)) for idx in range(len(raw_options)))
    formatted = []
    for idx, text in enumerate(raw_options):
        votes = int(vote_counts.get(idx, 0))
        pct = round(votes * 100 / total) if total > 0 else 0
        formatted.append({"index": idx, "text": text, "votes": votes, "pct": pct})
    return formatted, total


def _format_reactions(
    reaction_counts: dict[str, int], my_reaction_set: set[str]
) -> tuple[dict[str, int], list[str]]:
    counts = {emoji: int(reaction_counts.get(emoji, 0)) for emoji in EMOJIS}
    mine = [emoji for emoji in EMOJIS if emoji in my_reaction_set]
    return counts, mine


def _normalize_row_images(row: dict) -> tuple[list[dict[str, str]], str | None, str]:
    raw_images = row.get("images") or []
    images: list[dict[str, str]] = []
    if isinstance(raw_images, list):
        for item in raw_images:
            if isinstance(item, dict) and item.get("data"):
                images.append(
                    {
                        "data": str(item["data"]),
                        "caption": str(item.get("caption") or ""),
                    }
                )
    if not images and row.get("image_data"):
        images = [
            {
                "data": row["image_data"],
                "caption": row.get("image_caption") or "",
            }
        ]
    image_data = images[0]["data"] if images else row.get("image_data")
    image_caption = images[0]["caption"] if images else (row.get("image_caption") or "")
    return images, image_data, image_caption


def _format_post(
    row: dict,
    *,
    vote_counts: dict[int, int],
    my_vote: int | None,
    reaction_counts: dict[str, int],
    my_reaction_set: set[str],
    is_staff: bool,
    comment_count: int = 0,
    is_saved: bool = False,
    reply_to: dict | None = None,
) -> dict:
    raw_options = list(row.get("poll_options") or [])
    poll_options, poll_total_votes = _format_poll_options(raw_options, vote_counts)
    reactions, my_reactions = _format_reactions(reaction_counts, my_reaction_set)
    images, image_data, image_caption = _normalize_row_images(row)

    is_quiz_poll = row["poll_correct_index"] is not None
    reveal_answer = is_staff or (my_vote is not None)

    return {
        "id": row["id"],
        "kind": row["kind"],
        "tag": row["tag"],
        "title": row["title"],
        "body": row["body"],
        "poster_name": row["poster_name"],
        "poster_role": row["poster_role"],
        "credit_text": row["credit_text"],
        "source_url": row["source_url"],
        "image_data": image_data,
        "image_caption": image_caption,
        "images": images,
        "poll_question": row["poll_question"],
        "poll_options": poll_options,
        "poll_total_votes": poll_total_votes,
        "my_vote": my_vote,
        "is_quiz_poll": is_quiz_poll,
        "poll_correct_index": row["poll_correct_index"] if reveal_answer else None,
        "poll_explanation": row["poll_explanation"] if reveal_answer else "",
        "reactions": reactions,
        "my_reactions": my_reactions,
        "pinned": bool(row["pinned"]),
        "published": bool(row["published"]),
        "publish_at": row.get("publish_at"),
        "reply_to_id": row.get("reply_to_id"),
        "reply_to": reply_to,
        "allow_comments": bool(row.get("allow_comments", False)),
        "comment_count": int(comment_count),
        "cta_label": row.get("cta_label") or "",
        "cta_path": row.get("cta_path") or "",
        "view_count": int(row.get("view_count") or 0),
        "is_saved": bool(is_saved),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _format_comment(row: dict) -> dict:
    return {
        "id": row["id"],
        "post_id": row["post_id"],
        "author_name": row["author_name"],
        "is_staff": bool(row["is_staff"]),
        "body": row["body"],
        "created_at": row["created_at"],
    }


async def _load_aggregates(
    cur, post_ids: list[str], actor_key: str | None
) -> tuple[
    dict[str, dict[int, int]],
    dict[str, dict[str, int]],
    dict[str, int],
    dict[str, set[str]],
    dict[str, int],
    set[str],
]:
    vote_counts_by_post: dict[str, dict[int, int]] = {}
    reaction_counts_by_post: dict[str, dict[str, int]] = {}
    my_votes_by_post: dict[str, int] = {}
    my_reactions_by_post: dict[str, set[str]] = {}
    comment_counts_by_post: dict[str, int] = {}
    my_bookmarks: set[str] = set()

    if not post_ids:
        return (
            vote_counts_by_post,
            reaction_counts_by_post,
            my_votes_by_post,
            my_reactions_by_post,
            comment_counts_by_post,
            my_bookmarks,
        )

    await cur.execute(
        """SELECT post_id, option_index, count(*)::int AS cnt
           FROM desk_broadcast_votes
           WHERE post_id = ANY(%s)
           GROUP BY post_id, option_index""",
        (post_ids,),
    )
    for row in await cur.fetchall():
        vote_counts_by_post.setdefault(row["post_id"], {})[int(row["option_index"])] = int(row["cnt"])

    await cur.execute(
        """SELECT post_id, emoji, count(*)::int AS cnt
           FROM desk_broadcast_reactions
           WHERE post_id = ANY(%s)
           GROUP BY post_id, emoji""",
        (post_ids,),
    )
    for row in await cur.fetchall():
        reaction_counts_by_post.setdefault(row["post_id"], {})[row["emoji"]] = int(row["cnt"])

    await cur.execute(
        """SELECT post_id, count(*)::int AS cnt
           FROM desk_broadcast_comments
           WHERE post_id = ANY(%s)
           GROUP BY post_id""",
        (post_ids,),
    )
    for row in await cur.fetchall():
        comment_counts_by_post[row["post_id"]] = int(row["cnt"])

    if actor_key is not None:
        await cur.execute(
            """SELECT post_id, option_index
               FROM desk_broadcast_votes
               WHERE post_id = ANY(%s) AND voter_key = %s""",
            (post_ids, actor_key),
        )
        for row in await cur.fetchall():
            my_votes_by_post[row["post_id"]] = int(row["option_index"])

        await cur.execute(
            """SELECT post_id, emoji
               FROM desk_broadcast_reactions
               WHERE post_id = ANY(%s) AND reactor_key = %s""",
            (post_ids, actor_key),
        )
        for row in await cur.fetchall():
            my_reactions_by_post.setdefault(row["post_id"], set()).add(row["emoji"])

        await cur.execute(
            """SELECT post_id
               FROM desk_broadcast_bookmarks
               WHERE post_id = ANY(%s) AND saver_key = %s""",
            (post_ids, actor_key),
        )
        for row in await cur.fetchall():
            my_bookmarks.add(row["post_id"])

    return (
        vote_counts_by_post,
        reaction_counts_by_post,
        my_votes_by_post,
        my_reactions_by_post,
        comment_counts_by_post,
        my_bookmarks,
    )


async def _load_reply_parents(
    cur, rows: list[dict], *, include_unpublished: bool
) -> dict[str, dict]:
    parent_ids = list({r["reply_to_id"] for r in rows if r.get("reply_to_id")})
    if not parent_ids:
        return {}

    live_clause = "" if include_unpublished else f" AND {_LIVE_POST_SQL}"
    await cur.execute(
        f"""SELECT id, poster_name, title, body, poll_question, image_data, images
            FROM desk_broadcast_posts
            WHERE id = ANY(%s){live_clause}""",
        (parent_ids,),
    )
    parents: dict[str, dict] = {}
    for parent in await cur.fetchall():
        snippet_source = (parent.get("body") or parent.get("poll_question") or "").strip()
        raw_images = parent.get("images") or []
        has_image = bool(parent.get("image_data") or (isinstance(raw_images, list) and len(raw_images) > 0))
        parents[parent["id"]] = {
            "id": parent["id"],
            "poster_name": parent["poster_name"],
            "title": parent["title"],
            "snippet": snippet_source[:120],
            "has_image": has_image,
        }
    return parents


def _append_search_clause(where_clauses: list[str], args: list[object], q: str | None) -> None:
    cleaned_q = (q or "").strip()
    if not cleaned_q:
        return
    pattern = f"%{_escape_like(cleaned_q)}%"
    where_clauses.append(
        "(title ILIKE %s ESCAPE '\\' "
        "OR body ILIKE %s ESCAPE '\\' "
        "OR tag ILIKE %s ESCAPE '\\' "
        "OR poster_name ILIKE %s ESCAPE '\\' "
        "OR credit_text ILIKE %s ESCAPE '\\' "
        "OR poll_question ILIKE %s ESCAPE '\\')"
    )
    args.extend([pattern] * 6)


@router.get("/desk-feed")
async def list_desk_feed(
    request: Request,
    response: Response,
    limit: int = Query(15, ge=1, le=50),
    offset: int = Query(0, ge=0, le=500),
    kind: Kind | None = None,
    tag: str | None = Query(None, max_length=60),
    q: str | None = Query(None, max_length=100),
    saved_only: bool = False,
    post_id: str | None = Query(None, max_length=80),
    include_unpublished: bool = False,
):
    """Paginated Desk broadcast feed with batched aggregates, search, bookmarks & permalinks."""
    response.headers["Cache-Control"] = "private, no-store"
    uid = await _optional_authenticated_user(request)
    actor_key = _resolve_actor_key(request, uid, fallback_ip_ua=False)
    is_mobile = getattr(request.state, "mobile_session", None) is not None

    if saved_only and actor_key is None:
        return {"items": [], "total": 0, "has_more": False}

    async with cursor() as cur:
        is_staff = False
        if uid and not is_mobile:
            user_roles = await grants(cur, uid)
            is_staff = bool(set(user_roles) & set(STAFF_ROLES))

        where_clauses: list[str] = []
        args: list[object] = []

        allow_unpub = bool(include_unpublished and is_staff)
        if not allow_unpub:
            where_clauses.append(_LIVE_POST_SQL)
        if kind is not None:
            where_clauses.append("kind = %s")
            args.append(kind)
        cleaned_tag = (tag or "").strip()
        if cleaned_tag:
            where_clauses.append("lower(tag) = lower(%s)")
            args.append(cleaned_tag)
        cleaned_post_id = (post_id or "").strip()
        if cleaned_post_id:
            where_clauses.append("id = %s")
            args.append(cleaned_post_id)
        if saved_only and actor_key is not None:
            where_clauses.append(
                "EXISTS (SELECT 1 FROM desk_broadcast_bookmarks b "
                "WHERE b.post_id = desk_broadcast_posts.id AND b.saver_key = %s)"
            )
            args.append(actor_key)
        _append_search_clause(where_clauses, args, q)

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        await cur.execute(
            f"SELECT count(*)::int AS n FROM desk_broadcast_posts {where_sql}",
            tuple(args),
        )
        total = int((await cur.fetchone())["n"])

        await cur.execute(
            f"""SELECT {_POST_COLUMNS}
                FROM desk_broadcast_posts
                {where_sql}
                ORDER BY pinned DESC, created_at DESC, id DESC
                LIMIT %s OFFSET %s""",
            (*args, limit, offset),
        )
        rows = await cur.fetchall()

        post_ids = [r["id"] for r in rows]
        (
            vote_counts,
            reaction_counts,
            my_votes,
            my_reactions,
            comment_counts,
            my_bookmarks,
        ) = await _load_aggregates(cur, post_ids, actor_key)
        reply_parents = await _load_reply_parents(cur, rows, include_unpublished=is_staff)

    items = [
        _format_post(
            row,
            vote_counts=vote_counts.get(row["id"], {}),
            my_vote=my_votes.get(row["id"]),
            reaction_counts=reaction_counts.get(row["id"], {}),
            my_reaction_set=my_reactions.get(row["id"], set()),
            is_staff=is_staff,
            comment_count=comment_counts.get(row["id"], 0),
            is_saved=row["id"] in my_bookmarks,
            reply_to=reply_parents.get(row["reply_to_id"]) if row.get("reply_to_id") else None,
        )
        for row in rows
    ]
    return {
        "items": items,
        "total": total,
        "has_more": offset + len(items) < total,
    }


@router.post("/desk-feed/{post_id}/vote")
async def vote_desk_post(post_id: str, body: VoteRequest, request: Request, response: Response):
    """Cast or change a vote on a Desk feed poll and reveal quiz answers if present."""
    response.headers["Cache-Control"] = "private, no-store"
    allowed_req, retry_after = _vote_rate_windows.record_and_check(
        f"desk_feed_vote:{client_ip(request)}",
        _VOTE_RATE_LIMIT_PER_MIN,
        _RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        raise HTTPException(
            429,
            "Too many votes. Please try again shortly.",
            headers={"Retry-After": str(max(1, int(retry_after or 60)))},
        )

    uid = await _optional_authenticated_user(request)
    voter_key = _resolve_actor_key(request, uid, fallback_ip_ua=True)

    async with cursor() as cur:
        await cur.execute(
            f"""SELECT id, poll_options, poll_correct_index, poll_explanation
                FROM desk_broadcast_posts
                WHERE id = %s AND {_LIVE_POST_SQL}""",
            (post_id,),
        )
        post = await cur.fetchone()
        if not post:
            raise HTTPException(404, "Desk post not found")

        raw_options = list(post.get("poll_options") or [])
        if not raw_options:
            raise HTTPException(422, "This post does not have a poll")
        if not (0 <= body.option_index < len(raw_options)):
            raise HTTPException(422, "Invalid poll option index")

        await cur.execute(
            """INSERT INTO desk_broadcast_votes (post_id, voter_key, option_index)
               VALUES (%s, %s, %s)
               ON CONFLICT (post_id, voter_key)
               DO UPDATE SET option_index = EXCLUDED.option_index, voted_at = now()""",
            (post_id, voter_key, body.option_index),
        )

        await cur.execute(
            """SELECT option_index, count(*)::int AS cnt
               FROM desk_broadcast_votes
               WHERE post_id = %s
               GROUP BY option_index""",
            (post_id,),
        )
        vote_counts = {int(r["option_index"]): int(r["cnt"]) for r in await cur.fetchall()}

    poll_options, poll_total_votes = _format_poll_options(raw_options, vote_counts)
    return {
        "post_id": post_id,
        "my_vote": body.option_index,
        "poll_options": poll_options,
        "poll_total_votes": poll_total_votes,
        "is_quiz_poll": post["poll_correct_index"] is not None,
        "poll_correct_index": post["poll_correct_index"],
        "poll_explanation": post["poll_explanation"],
    }


@router.post("/desk-feed/{post_id}/react")
async def react_desk_post(post_id: str, body: ReactRequest, request: Request, response: Response):
    """Toggle an emoji reaction on a Desk feed post."""
    response.headers["Cache-Control"] = "private, no-store"
    allowed_req, retry_after = _react_rate_windows.record_and_check(
        f"desk_feed_react:{client_ip(request)}",
        _REACT_RATE_LIMIT_PER_MIN,
        _RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        raise HTTPException(
            429,
            "Too many reactions. Please try again shortly.",
            headers={"Retry-After": str(max(1, int(retry_after or 60)))},
        )

    uid = await _optional_authenticated_user(request)
    reactor_key = _resolve_actor_key(request, uid, fallback_ip_ua=True)

    async with cursor() as cur:
        await cur.execute(
            f"SELECT 1 FROM desk_broadcast_posts WHERE id = %s AND {_LIVE_POST_SQL}",
            (post_id,),
        )
        if not await cur.fetchone():
            raise HTTPException(404, "Desk post not found")

        await cur.execute(
            """DELETE FROM desk_broadcast_reactions
               WHERE post_id = %s AND reactor_key = %s AND emoji = %s
               RETURNING emoji""",
            (post_id, reactor_key, body.emoji),
        )
        removed = await cur.fetchone()
        if not removed:
            await cur.execute(
                """INSERT INTO desk_broadcast_reactions (post_id, reactor_key, emoji)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (post_id, reactor_key, emoji) DO NOTHING""",
                (post_id, reactor_key, body.emoji),
            )

        await cur.execute(
            """SELECT emoji, count(*)::int AS cnt
               FROM desk_broadcast_reactions
               WHERE post_id = %s
               GROUP BY emoji""",
            (post_id,),
        )
        reaction_counts = {r["emoji"]: int(r["cnt"]) for r in await cur.fetchall()}

        await cur.execute(
            """SELECT emoji
               FROM desk_broadcast_reactions
               WHERE post_id = %s AND reactor_key = %s""",
            (post_id, reactor_key),
        )
        my_reaction_set = {r["emoji"] for r in await cur.fetchall()}

    reactions, my_reactions = _format_reactions(reaction_counts, my_reaction_set)
    return {
        "post_id": post_id,
        "reactions": reactions,
        "my_reactions": my_reactions,
    }


@router.post("/desk-feed/{post_id}/bookmark")
async def bookmark_desk_post(post_id: str, request: Request, response: Response):
    """Toggle a saved bookmark on a live Desk feed post."""
    response.headers["Cache-Control"] = "private, no-store"
    allowed_req, retry_after = _bookmark_rate_windows.record_and_check(
        f"desk_feed_bookmark:{client_ip(request)}",
        _BOOKMARK_RATE_LIMIT_PER_MIN,
        _RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        raise HTTPException(
            429,
            "Too many bookmark requests. Please try again shortly.",
            headers={"Retry-After": str(max(1, int(retry_after or 60)))},
        )

    uid = await _optional_authenticated_user(request)
    saver_key = _resolve_actor_key(request, uid, fallback_ip_ua=True)

    async with cursor() as cur:
        await cur.execute(
            f"SELECT 1 FROM desk_broadcast_posts WHERE id = %s AND {_LIVE_POST_SQL}",
            (post_id,),
        )
        if not await cur.fetchone():
            raise HTTPException(404, "Desk post not found")

        await cur.execute(
            """DELETE FROM desk_broadcast_bookmarks
               WHERE post_id = %s AND saver_key = %s
               RETURNING post_id""",
            (post_id, saver_key),
        )
        removed = await cur.fetchone()
        if removed:
            is_saved = False
        else:
            await cur.execute(
                """INSERT INTO desk_broadcast_bookmarks (post_id, saver_key)
                   VALUES (%s, %s)
                   ON CONFLICT (post_id, saver_key) DO NOTHING""",
                (post_id, saver_key),
            )
            is_saved = True

    return {"post_id": post_id, "is_saved": is_saved}


@router.post("/desk-feed/{post_id}/view")
async def view_desk_post(post_id: str, request: Request, response: Response):
    """Increment the view counter for a live Desk feed post."""
    response.headers["Cache-Control"] = "private, no-store"
    allowed_req, retry_after = _view_rate_windows.record_and_check(
        f"desk_feed_view:{client_ip(request)}",
        _VIEW_RATE_LIMIT_PER_MIN,
        _RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        raise HTTPException(
            429,
            "Too many view requests. Please try again shortly.",
            headers={"Retry-After": str(max(1, int(retry_after or 60)))},
        )

    async with cursor() as cur:
        await cur.execute(
            f"""UPDATE desk_broadcast_posts
                SET view_count = view_count + 1
                WHERE id = %s AND {_LIVE_POST_SQL}
                RETURNING view_count""",
            (post_id,),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, "Desk post not found")

    return {"post_id": post_id, "view_count": int(row["view_count"])}


@router.get("/desk-feed/{post_id}/comments")
async def list_desk_post_comments(post_id: str, request: Request, response: Response):
    """List oldest-first comments on a Desk feed post (limit 100)."""
    response.headers["Cache-Control"] = "private, no-store"
    uid = await _optional_authenticated_user(request)
    is_mobile = getattr(request.state, "mobile_session", None) is not None

    async with cursor() as cur:
        is_staff = False
        if uid and not is_mobile:
            user_roles = await grants(cur, uid)
            is_staff = bool(set(user_roles) & set(STAFF_ROLES))

        post_where = "id = %s" if is_staff else f"id = %s AND {_LIVE_POST_SQL}"
        await cur.execute(f"SELECT 1 FROM desk_broadcast_posts WHERE {post_where}", (post_id,))
        if not await cur.fetchone():
            raise HTTPException(404, "Desk post not found")

        await cur.execute(
            "SELECT count(*)::int AS n FROM desk_broadcast_comments WHERE post_id = %s",
            (post_id,),
        )
        total = int((await cur.fetchone())["n"])

        await cur.execute(
            """SELECT id, post_id, author_name, is_staff, body, created_at
               FROM desk_broadcast_comments
               WHERE post_id = %s
               ORDER BY created_at ASC, id ASC
               LIMIT 100""",
            (post_id,),
        )
        rows = await cur.fetchall()

    return {
        "items": [_format_comment(r) for r in rows],
        "total": total,
    }


@router.post("/desk-feed/{post_id}/comments")
async def create_desk_post_comment(
    post_id: str, body: CommentCreate, request: Request, response: Response
):
    """Post a comment on a Desk broadcast post (signed-in learners when open, or staff)."""
    response.headers["Cache-Control"] = "private, no-store"
    allowed_req, retry_after = _comment_rate_windows.record_and_check(
        f"desk_feed_comment:{client_ip(request)}",
        _COMMENT_RATE_LIMIT_PER_5MIN,
        _COMMENT_RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        raise HTTPException(
            429,
            "Too many comments. Please try again in a few minutes.",
            headers={"Retry-After": str(max(1, int(retry_after or 60)))},
        )

    uid = await _optional_authenticated_user(request)
    if not uid:
        raise HTTPException(401, "Sign in to post a comment")

    is_mobile = getattr(request.state, "mobile_session", None) is not None

    async with cursor() as cur:
        is_staff = False
        if not is_mobile:
            user_roles = await grants(cur, uid)
            is_staff = bool(set(user_roles) & set(STAFF_ROLES))

        post_where = "id = %s" if is_staff else f"id = %s AND {_LIVE_POST_SQL}"
        await cur.execute(
            f"SELECT id, allow_comments FROM desk_broadcast_posts WHERE {post_where}",
            (post_id,),
        )
        post = await cur.fetchone()
        if not post:
            raise HTTPException(404, "Desk post not found")

        if not is_staff and not post["allow_comments"]:
            raise HTTPException(403, "Comments are closed on this post")

        if is_staff:
            leaks = check_ai_leak(body.body)
            if leaks:
                raise HTTPException(
                    422,
                    f"Remove AI/model/prompt references from comment ({leaks[0]['match']})",
                )

        await cur.execute(
            """SELECT COALESCE(NULLIF(btrim(name), ''), handle, 'Learner') AS author_name
               FROM users
               WHERE id = %s""",
            (uid,),
        )
        user_row = await cur.fetchone()
        author_name = (user_row["author_name"] if user_row else None) or "Learner"

        comment_id = "cmt_" + secrets.token_hex(8)
        await cur.execute(
            """INSERT INTO desk_broadcast_comments (
                   id, post_id, user_id, author_name, is_staff, body
               ) VALUES (%s, %s, %s, %s, %s, %s)
               RETURNING id, post_id, author_name, is_staff, body, created_at""",
            (comment_id, post_id, uid, author_name, is_staff, body.body),
        )
        row = await cur.fetchone()

    return _format_comment(row)


@router.get("/admin/desk-feed")
async def admin_list_desk_feed(
    actor: Staff,
    response: Response,
    status: AdminStatusFilter = "all",
    q: str | None = Query(None, max_length=100),
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0, le=5000),
):
    """List Desk broadcast posts with status filters and counts (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)

        await cur.execute(
            f"""SELECT
                    count(*)::int AS all_cnt,
                    count(*) FILTER (WHERE {_LIVE_POST_SQL})::int AS published_cnt,
                    count(*) FILTER (WHERE published = TRUE AND publish_at IS NOT NULL AND publish_at > now())::int AS scheduled_cnt,
                    count(*) FILTER (WHERE published = FALSE)::int AS draft_cnt
                FROM desk_broadcast_posts"""
        )
        count_row = await cur.fetchone()
        counts = {
            "all": int(count_row["all_cnt"]),
            "published": int(count_row["published_cnt"]),
            "scheduled": int(count_row["scheduled_cnt"]),
            "draft": int(count_row["draft_cnt"]),
        }

        where_clauses: list[str] = []
        args: list[object] = []

        if status == "published":
            where_clauses.append(_LIVE_POST_SQL)
        elif status == "scheduled":
            where_clauses.append("published = TRUE AND publish_at IS NOT NULL AND publish_at > now()")
        elif status == "draft":
            where_clauses.append("published = FALSE")

        _append_search_clause(where_clauses, args, q)
        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        await cur.execute(
            f"SELECT count(*)::int AS n FROM desk_broadcast_posts {where_sql}",
            tuple(args),
        )
        total = int((await cur.fetchone())["n"])

        await cur.execute(
            f"""SELECT {_POST_COLUMNS}
                FROM desk_broadcast_posts
                {where_sql}
                ORDER BY pinned DESC, created_at DESC, id DESC
                LIMIT %s OFFSET %s""",
            (*args, limit, offset),
        )
        rows = await cur.fetchall()

        post_ids = [r["id"] for r in rows]
        (
            vote_counts,
            reaction_counts,
            my_votes,
            my_reactions,
            comment_counts,
            my_bookmarks,
        ) = await _load_aggregates(cur, post_ids, f"u:{actor.id}")
        reply_parents = await _load_reply_parents(cur, rows, include_unpublished=True)

    items = [
        _format_post(
            row,
            vote_counts=vote_counts.get(row["id"], {}),
            my_vote=my_votes.get(row["id"]),
            reaction_counts=reaction_counts.get(row["id"], {}),
            my_reaction_set=my_reactions.get(row["id"], set()),
            is_staff=True,
            comment_count=comment_counts.get(row["id"], 0),
            is_saved=row["id"] in my_bookmarks,
            reply_to=reply_parents.get(row["reply_to_id"]) if row.get("reply_to_id") else None,
        )
        for row in rows
    ]
    return {
        "items": items,
        "total": total,
        "has_more": offset + len(items) < total,
        "counts": counts,
    }


@router.post("/admin/desk-feed")
async def admin_create_desk_post(body: DeskPostCreate, actor: Staff, response: Response):
    """Create a Desk broadcast post (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    post_id = "post_" + secrets.token_hex(8)
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)

        if body.reply_to_id:
            if body.reply_to_id == post_id:
                raise HTTPException(422, "A post cannot reply to itself")
            await cur.execute(
                "SELECT 1 FROM desk_broadcast_posts WHERE id = %s",
                (body.reply_to_id,),
            )
            if not await cur.fetchone():
                raise HTTPException(422, "Referenced reply_to_id post not found")

        await cur.execute(
            f"""INSERT INTO desk_broadcast_posts (
                    id, kind, tag, title, body, poster_name, poster_role, credit_text,
                    source_url, image_data, image_caption, images, poll_question, poll_options,
                    poll_correct_index, poll_explanation, pinned, published, publish_at,
                    reply_to_id, allow_comments, cta_label, cta_path, created_by
                ) VALUES (
                    %s, %s, %s, %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s
                )
                RETURNING {_POST_COLUMNS}""",
            (
                post_id,
                body.kind,
                body.tag,
                body.title,
                body.body,
                body.poster_name,
                body.poster_role,
                body.credit_text,
                body.source_url,
                body.image_data,
                body.image_caption,
                Jsonb([img.model_dump() for img in body.images]),
                body.poll_question,
                Jsonb(body.poll_options),
                body.poll_correct_index,
                body.poll_explanation,
                body.pinned,
                body.published,
                body.publish_at,
                body.reply_to_id,
                body.allow_comments,
                body.cta_label,
                body.cta_path,
                actor.id,
            ),
        )
        row = await cur.fetchone()
        reply_parents = await _load_reply_parents(cur, [row], include_unpublished=True)

    return _format_post(
        row,
        vote_counts={},
        my_vote=None,
        reaction_counts={},
        my_reaction_set=set(),
        is_staff=True,
        comment_count=0,
        is_saved=False,
        reply_to=reply_parents.get(row["reply_to_id"]) if row.get("reply_to_id") else None,
    )


@router.patch("/admin/desk-feed/{post_id}")
async def admin_update_desk_post(
    post_id: str, body: DeskPostUpdate, actor: Staff, response: Response
):
    """Update fields on an existing Desk broadcast post (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    updates = body.model_dump(exclude_unset=True)

    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)
        await cur.execute(
            f"SELECT {_POST_COLUMNS} FROM desk_broadcast_posts WHERE id = %s FOR UPDATE",
            (post_id,),
        )
        existing = await cur.fetchone()
        if not existing:
            raise HTTPException(404, "Desk post not found")

        existing_images, existing_image_data, existing_image_caption = _normalize_row_images(existing)

        merged_data = {
            "kind": existing["kind"],
            "tag": existing["tag"],
            "title": existing["title"],
            "body": existing["body"],
            "poster_name": existing["poster_name"],
            "poster_role": existing["poster_role"],
            "credit_text": existing["credit_text"],
            "source_url": existing["source_url"],
            "image_data": existing_image_data,
            "image_caption": existing_image_caption,
            "images": [
                {"data": img["data"], "caption": img["caption"][:_MAX_IMAGE_CAPTION_LEN]}
                for img in existing_images
            ],
            "poll_question": existing["poll_question"],
            "poll_options": list(existing["poll_options"] or []),
            "poll_correct_index": existing["poll_correct_index"],
            "poll_explanation": existing["poll_explanation"],
            "pinned": bool(existing["pinned"]),
            "published": bool(existing["published"]),
            "publish_at": existing.get("publish_at"),
            "reply_to_id": existing.get("reply_to_id"),
            "allow_comments": bool(existing.get("allow_comments", False)),
            "cta_label": existing.get("cta_label") or "",
            "cta_path": existing.get("cta_path") or "",
        }
        merged_data.update(updates)

        # Keep legacy single-image fields and multi-image list synchronized on partial updates.
        if "images" in updates:
            imgs = updates["images"] or []
            if imgs:
                merged_data["image_data"] = imgs[0]["data"]
                merged_data["image_caption"] = imgs[0]["caption"]
            else:
                if "image_data" not in updates:
                    merged_data["image_data"] = None
                if "image_caption" not in updates:
                    merged_data["image_caption"] = ""
        elif "image_data" in updates:
            if updates["image_data"]:
                merged_data["images"] = [
                    {
                        "data": updates["image_data"],
                        "caption": (merged_data.get("image_caption") or "")[:_MAX_IMAGE_CAPTION_LEN],
                    }
                ]
            else:
                merged_data["images"] = []
        elif "image_caption" in updates and merged_data["images"]:
            first = dict(merged_data["images"][0])
            first["caption"] = (updates["image_caption"] or "")[:_MAX_IMAGE_CAPTION_LEN]
            merged_data["images"] = [first, *merged_data["images"][1:]]

        try:
            validated = DeskPostCreate.model_validate(merged_data)
        except ValidationError as exc:
            first_msg = exc.errors()[0].get("msg", "Invalid post data") if exc.errors() else "Invalid post data"
            raise HTTPException(422, first_msg) from exc

        if validated.reply_to_id:
            if validated.reply_to_id == post_id:
                raise HTTPException(422, "A post cannot reply to itself")
            await cur.execute(
                "SELECT 1 FROM desk_broadcast_posts WHERE id = %s",
                (validated.reply_to_id,),
            )
            if not await cur.fetchone():
                raise HTTPException(422, "Referenced reply_to_id post not found")

        await cur.execute(
            f"""UPDATE desk_broadcast_posts
                SET kind = %s,
                    tag = %s,
                    title = %s,
                    body = %s,
                    poster_name = %s,
                    poster_role = %s,
                    credit_text = %s,
                    source_url = %s,
                    image_data = %s,
                    image_caption = %s,
                    images = %s,
                    poll_question = %s,
                    poll_options = %s,
                    poll_correct_index = %s,
                    poll_explanation = %s,
                    pinned = %s,
                    published = %s,
                    publish_at = %s,
                    reply_to_id = %s,
                    allow_comments = %s,
                    cta_label = %s,
                    cta_path = %s,
                    updated_at = now()
                WHERE id = %s
                RETURNING {_POST_COLUMNS}""",
            (
                validated.kind,
                validated.tag,
                validated.title,
                validated.body,
                validated.poster_name,
                validated.poster_role,
                validated.credit_text,
                validated.source_url,
                validated.image_data,
                validated.image_caption,
                Jsonb([img.model_dump() for img in validated.images]),
                validated.poll_question,
                Jsonb(validated.poll_options),
                validated.poll_correct_index,
                validated.poll_explanation,
                validated.pinned,
                validated.published,
                validated.publish_at,
                validated.reply_to_id,
                validated.allow_comments,
                validated.cta_label,
                validated.cta_path,
                post_id,
            ),
        )
        updated = await cur.fetchone()
        (
            vote_counts,
            reaction_counts,
            my_votes,
            my_reactions,
            comment_counts,
            my_bookmarks,
        ) = await _load_aggregates(cur, [post_id], f"u:{actor.id}")
        reply_parents = await _load_reply_parents(cur, [updated], include_unpublished=True)

    return _format_post(
        updated,
        vote_counts=vote_counts.get(post_id, {}),
        my_vote=my_votes.get(post_id),
        reaction_counts=reaction_counts.get(post_id, {}),
        my_reaction_set=my_reactions.get(post_id, set()),
        is_staff=True,
        comment_count=comment_counts.get(post_id, 0),
        is_saved=post_id in my_bookmarks,
        reply_to=reply_parents.get(updated["reply_to_id"]) if updated.get("reply_to_id") else None,
    )


@router.delete("/admin/desk-feed/comments/{comment_id}")
async def admin_delete_desk_comment(comment_id: str, actor: Staff, response: Response):
    """Delete a Desk broadcast comment (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)
        await cur.execute(
            "DELETE FROM desk_broadcast_comments WHERE id = %s RETURNING id",
            (comment_id,),
        )
        deleted = await cur.fetchone()
        if not deleted:
            raise HTTPException(404, "Comment not found")

    return {"deleted": True, "id": comment_id}


@router.delete("/admin/desk-feed/{post_id}")
async def admin_delete_desk_post(post_id: str, actor: Staff, response: Response):
    """Delete a Desk broadcast post (staff only)."""
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=STAFF_ROLES)
        await cur.execute(
            "DELETE FROM desk_broadcast_posts WHERE id = %s RETURNING id",
            (post_id,),
        )
        deleted = await cur.fetchone()
        if not deleted:
            raise HTTPException(404, "Desk post not found")

    return {"deleted": True, "id": post_id}
