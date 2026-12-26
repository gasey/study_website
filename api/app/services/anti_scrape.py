"""Defense-in-depth anti-scraping, rate limiting, guest preview gating, and leak watermarking.

Designed for a single-core Oracle VM behind Caddy:
- Bounded in-memory sliding-window counters (capped keys, automatic TTL pruning, zero DB load on hot path).
- Real client IP extraction trusting loopback proxy headers (X-Real-IP / rightmost X-Forwarded-For).
- Bot/scraper User-Agent & cross-site Sec-Fetch-Site blocking + honeypot export traps.
- Distinct-question & answer-reveal daily budgets per account/IP so real students study freely
  while bulk exfiltration of the 78k+ question bank is mathematically infeasible.
- Invisible zero-width cryptographic watermarking on served explanations to trace leaks.
"""
from __future__ import annotations

from collections import deque
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import logging
import re
import time
from typing import Iterable

from fastapi import Depends, HTTPException, Request, Response
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

from ..config import settings
from ..db import cursor
from ..deps import current_user

logger = logging.getLogger("finna.anti_scrape")

_IST = timezone(timedelta(hours=5, minutes=30))
_MAX_TRACKED_KEYS = 50_000
_MAX_BAN_KEYS = 20_000
_MAX_STAFF_CACHE = 4_096

# Paths guarded by the edge anti-scraping middleware (UA/cross-site check).
_PROTECTED_PATTERNS = (
    re.compile(r"^/api/questions(?:/.*)?$"),
    re.compile(r"^/api/collections/[^/]+/paper-questions$"),
    re.compile(r"^/api/search$"),
    re.compile(r"^/api/tests(?:/(?:find|selection))?$"),
    re.compile(r"^/api/mocks(?:/.*)?$"),
    re.compile(r"^/api/study-sessions(?:/.*)?$"),
)

# Light UI helper/metadata endpoints that should never consume a learner's IP burst budget.
_RATE_EXEMPT_PATHS = frozenset({
    "/api/questions/facets",
    "/api/questions/taxonomy",
    "/api/questions/papers",
    "/api/questions/practice-state",
    "/api/mocks/pending",
    "/api/mocks/revision-summary",
})

# Honeypot paths commonly probed by automated scrapers / scanners.
_HONEYPOT_PATHS = frozenset({
    "/api/questions/export",
    "/api/questions/dump",
    "/api/questions/all",
    "/api/bank/export",
    "/api/bank/dump",
    "/api/export/questions",
})

# Known CLI tools, headless browsers, and AI/commercial scrapers.
# Note: Starlette's TestClient uses "testclient" and is intentionally not listed here.
_BLOCKED_UA_SUBSTRINGS = (
    "curl/",
    "wget/",
    "python-requests",
    "python-urllib",
    "python-httpx",
    "httpx/",
    "aiohttp/",
    "scrapy",
    "go-http-client",
    "node-fetch",
    "undici",
    "axios/",
    "libwww-perl",
    "lwp-simple",
    "httpie/",
    "postmanruntime",
    "insomnia/",
    "headlesschrome",
    "phantomjs",
    "playwright",
    "puppeteer",
    "selenium",
    "webdriver",
    "gptbot",
    "chatgpt-user",
    "oai-searchbot",
    "claudebot",
    "claude-web",
    "anthropic-ai",
    "ccbot",
    "bytespider",
    "amazonbot",
    "perplexitybot",
    "meta-externalagent",
    "facebookbot",
    "omgilibot",
    "google-extended",
    "applebot-extended",
    "ahrefsbot",
    "semrushbot",
    "dotbot",
    "mj12bot",
    "petalbot",
    "dataforseobot",
    "colly",
    "mechanize",
    "zgrab",
    "masscan",
    "nikto",
    "sqlmap",
    "nuclei",
)

# Zero-width alphabet for 2-bit-per-character leak fingerprinting.
_ZW_SENTINEL = "\ufeff"
_ZW_ALPHABET = ("\u200b", "\u200c", "\u200d", "\u2060")
_ZW_REVERSE = {ch: idx for idx, ch in enumerate(_ZW_ALPHABET)}
_ZW_PATTERN = re.compile(r"\ufeff([\u200b\u200c\u200d\u2060]{16})\ufeff")


def _today_ist() -> str:
    return datetime.now(_IST).date().isoformat()


class _BoundedWindowStore:
    """Memory-bounded sliding-window event tracker."""

    def __init__(self, max_keys: int = _MAX_TRACKED_KEYS):
        self._max_keys = max_keys
        self._events: dict[str, deque[float]] = {}

    def record_and_check(self, key: str, limit: int, window_seconds: float, now: float | None = None) -> tuple[bool, int]:
        ts = time.monotonic() if now is None else now
        cutoff = ts - window_seconds
        dq = self._events.get(key)
        if dq is None:
            if len(self._events) >= self._max_keys:
                self._prune(ts)
            dq = deque()
            self._events[key] = dq
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            retry = max(1, int(dq[0] + window_seconds - ts) + 1)
            return False, retry
        dq.append(ts)
        return True, 0

    def _prune(self, now: float) -> None:
        stale = [k for k, dq in self._events.items() if not dq or dq[-1] < now - 3600]
        for k in stale:
            self._events.pop(k, None)
        if len(self._events) >= self._max_keys:
            # Evict oldest 10% to stay strictly bounded under attack.
            drop = max(1, len(self._events) // 10)
            for k in list(self._events.keys())[:drop]:
                self._events.pop(k, None)

    def clear(self) -> None:
        self._events.clear()


class _DailyUniqueTracker:
    """Tracks distinct IDs seen per actor on the current IST day."""

    def __init__(self, max_keys: int = _MAX_TRACKED_KEYS):
        self._max_keys = max_keys
        self._day = _today_ist()
        self._seen: dict[str, set[str]] = {}

    def _rollover(self) -> None:
        today = _today_ist()
        if today != self._day:
            self._seen.clear()
            self._day = today

    def consume(self, key: str, item_ids: Iterable[str], limit: int) -> tuple[bool, int]:
        self._rollover()
        bucket = self._seen.get(key)
        if bucket is None:
            if len(self._seen) >= self._max_keys:
                drop = max(1, len(self._seen) // 10)
                for k in list(self._seen.keys())[:drop]:
                    self._seen.pop(k, None)
            bucket = set()
            self._seen[key] = bucket

        new_items = [item for item in item_ids if item and item not in bucket]
        if len(bucket) + len(new_items) > limit:
            # If the actor is purely re-reading already-seen items, allow it.
            if not new_items:
                return True, len(bucket)
            return False, len(bucket)
        bucket.update(new_items)
        return True, len(bucket)

    def clear(self) -> None:
        self._seen.clear()
        self._day = _today_ist()


_windows = _BoundedWindowStore()
_strikes = _BoundedWindowStore(max_keys=_MAX_BAN_KEYS)
_bans: dict[str, float] = {}
_daily_questions = _DailyUniqueTracker()
_daily_details = _DailyUniqueTracker()
_daily_reveals = _DailyUniqueTracker()
_staff_cache: dict[str, tuple[bool, float]] = {}


def reset_state() -> None:
    """Clear in-memory rate-limit/ban/quota state (for tests)."""
    _windows.clear()
    _strikes.clear()
    _bans.clear()
    _daily_questions.clear()
    _daily_details.clear()
    _daily_reveals.clear()
    _staff_cache.clear()


def _is_loopback(host: str | None) -> bool:
    return host in {"127.0.0.1", "::1", "localhost"}


def client_ip_from_scope(scope: dict) -> str:
    """Extract the real client IP, trusting proxy headers only from local reverse proxy."""
    client = scope.get("client")
    peer = client[0] if client else "unknown"
    if _is_loopback(peer):
        headers = Headers(scope=scope)
        real_ip = (headers.get("x-real-ip") or "").strip()
        if real_ip and len(real_ip) <= 64:
            return real_ip
        xff = (headers.get("x-forwarded-for") or "").strip()
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            for candidate in reversed(parts):
                if not _is_loopback(candidate) and len(candidate) <= 64:
                    return candidate
            if parts:
                return parts[-1][:64]
    return peer


def client_ip(request: Request | None) -> str:
    if request is None:
        return "unknown"
    return client_ip_from_scope(request.scope)


def _ban_ip(ip: str, seconds: float, reason: str) -> None:
    now = time.monotonic()
    if len(_bans) >= _MAX_BAN_KEYS:
        expired = [k for k, until in _bans.items() if until <= now]
        for k in expired:
            _bans.pop(k, None)
        if len(_bans) >= _MAX_BAN_KEYS:
            for k in list(_bans.keys())[: max(1, len(_bans) // 10)]:
                _bans.pop(k, None)
    _bans[ip] = max(_bans.get(ip, 0.0), now + seconds)
    logger.warning("anti_scrape_ban ip=%s duration=%ss reason=%s", ip, int(seconds), reason)


def _ban_remaining(ip: str) -> int:
    until = _bans.get(ip)
    if not until:
        return 0
    remaining = until - time.monotonic()
    if remaining <= 0:
        _bans.pop(ip, None)
        return 0
    return int(remaining) + 1


def _record_strike(ip: str, reason: str) -> None:
    # Require sustained automated hammering (25+ rejected requests in 5 minutes)
    # before issuing a cooldown ban, so a human retrying or refreshing never gets banned.
    ok, _ = _strikes.record_and_check(f"strike:{ip}", limit=25, window_seconds=300)
    if not ok:
        _ban_ip(ip, 300, f"repeated_429:{reason}")


def _is_blocked_ua(user_agent: str) -> bool:
    ua = user_agent.strip().lower()
    if not ua:
        return True
    return any(token in ua for token in _BLOCKED_UA_SUBSTRINGS)


def _has_admin_bearer(headers: Headers) -> bool:
    auth = headers.get("authorization") or ""
    if not auth or not settings.admin_token:
        return False
    scheme, _, token = auth.partition(" ")
    return scheme.lower() == "bearer" and bool(token) and hmac.compare_digest(token, settings.admin_token)


def _has_mobile_bearer(headers: Headers) -> bool:
    auth = headers.get("authorization") or ""
    return auth.lower().startswith("bearer ism_mobile_")


def _has_session_cookie(headers: Headers) -> bool:
    cookie = headers.get("cookie") or ""
    return "ism_session=" in cookie


class AntiScrapeMiddleware:
    """ASGI middleware enforcing edge bot filtering, honeypots, and IP rate limits."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not settings.anti_scrape_enabled:
            return await self.app(scope, receive, send)

        path = scope.get("path", "")
        method = scope.get("method", "GET").upper()
        if method == "OPTIONS":
            return await self.app(scope, receive, send)

        headers = Headers(scope=scope)
        ip = client_ip_from_scope(scope)

        # Honeypot trap: instant ban for automated export/dump scanners.
        if path in _HONEYPOT_PATHS:
            _ban_ip(ip, 1800, f"honeypot:{path}")
            resp = JSONResponse({"detail": "Forbidden"}, status_code=403)
            return await resp(scope, receive, send)

        if not any(pattern.fullmatch(path) for pattern in _PROTECTED_PATTERNS):
            return await self.app(scope, receive, send)

        # Never block explicit admin bearer automation or valid mobile companion tokens via UA.
        if _has_admin_bearer(headers):
            return await self.app(scope, receive, send)

        ban_left = _ban_remaining(ip)
        if ban_left > 0:
            resp = JSONResponse(
                {"detail": "Too many automated requests from this network. Please wait and try again."},
                status_code=429,
                headers={"Retry-After": str(ban_left)},
            )
            return await resp(scope, receive, send)

        is_mobile = _has_mobile_bearer(headers)
        if not is_mobile:
            ua = headers.get("user-agent") or ""
            if _is_blocked_ua(ua):
                logger.warning("anti_scrape_blocked_ua ip=%s path=%s ua=%s", ip, path, ua[:120])
                resp = JSONResponse(
                    {"detail": "Automated scraping is not permitted on Finna."},
                    status_code=403,
                )
                return await resp(scope, receive, send)

            sec_fetch_site = (headers.get("sec-fetch-site") or "").strip().lower()
            if sec_fetch_site == "cross-site":
                logger.warning("anti_scrape_cross_site ip=%s path=%s", ip, path)
                resp = JSONResponse(
                    {"detail": "Cross-site requests to Finna question data are not allowed."},
                    status_code=403,
                )
                return await resp(scope, receive, send)

        # UI metadata / helper endpoints never consume the IP burst budget.
        if path in _RATE_EXEMPT_PATHS:
            return await self.app(scope, receive, send)

        # Per-IP edge sliding-window rate limits (sized for interactive filter clicks
        # and shared Indian mobile/hostel CGNAT IPs while still stopping bulk scrapers).
        signed_in_hint = is_mobile or _has_session_cookie(headers)
        if signed_in_hint:
            burst_limit, hour_limit = 120, 1000
            bucket_prefix = "ip-auth"
        else:
            burst_limit, hour_limit = 60, 400
            bucket_prefix = "ip-guest"

        ok_m, retry_m = _windows.record_and_check(f"{bucket_prefix}:1m:{ip}", burst_limit, 60.0)
        if not ok_m:
            _record_strike(ip, "ip_burst")
            resp = JSONResponse(
                {"detail": "You are browsing too fast. Please pause a moment before loading more questions."},
                status_code=429,
                headers={"Retry-After": str(retry_m)},
            )
            return await resp(scope, receive, send)

        ok_h, retry_h = _windows.record_and_check(f"{bucket_prefix}:1h:{ip}", hour_limit, 3600.0)
        if not ok_h:
            _record_strike(ip, "ip_hourly")
            resp = JSONResponse(
                {"detail": "Hourly request limit reached for this network. Sign in or try again shortly."},
                status_code=429,
                headers={"Retry-After": str(retry_h)},
            )
            return await resp(scope, receive, send)

        return await self.app(scope, receive, send)


async def is_staff_account(cur, user_id: str | None) -> bool:
    """Check whether user_id holds an active editorial/owner grant (60s in-memory cache)."""
    if not user_id:
        return False
    now = time.monotonic()
    cached = _staff_cache.get(user_id)
    if cached and cached[1] > now:
        return cached[0]
    await cur.execute(
        "SELECT 1 FROM review_grants WHERE user_id=%s AND revoked_at IS NULL LIMIT 1",
        (user_id,),
    )
    flag = bool(await cur.fetchone())
    if len(_staff_cache) >= _MAX_STAFF_CACHE:
        _staff_cache.clear()
    _staff_cache[user_id] = (flag, now + 60.0)
    return flag


async def is_registered_account(cur, user_id: str | None) -> bool:
    """Return True iff user_id belongs to a registered (non-guest) account with an email."""
    if not user_id or user_id.startswith("guest_"):
        return False
    await cur.execute("SELECT 1 FROM users WHERE id=%s AND email IS NOT NULL", (user_id,))
    return bool(await cur.fetchone())


async def question_actor(user_id: str = Depends(current_user)) -> str:
    """Require a signed-in account when anti_scrape_require_login is enabled;
    otherwise allow guest identity (e.g. during Play Store closed testing).
    """
    if settings.anti_scrape_enabled and settings.anti_scrape_require_login:
        async with cursor() as cur:
            if not await is_registered_account(cur, user_id):
                raise HTTPException(401, "Sign in with a free Finna account to continue.")
    return user_id


def enforce_list_bounds(
    *,
    is_authenticated: bool,
    is_staff: bool,
    limit: int,
    offset: int,
    guest_message: str = "Sign in with a free Finna account to browse more questions.",
) -> int:
    """Enforce guest preview wall (when anti_scrape_require_login=True) and page-size caps.

    Returns the effective limit (clamped smoothly for guests on page 1 so initial
    preview screens never error when requesting limit=25 or limit=30).
    """
    if not settings.anti_scrape_enabled or is_staff:
        return limit

    if not is_authenticated and settings.anti_scrape_require_login:
        if offset > 0:
            raise HTTPException(401, guest_message)
        return min(limit, settings.anti_scrape_guest_preview_limit)

    if settings.anti_scrape_max_offset > 0 and offset > settings.anti_scrape_max_offset:
        raise HTTPException(
            422,
            "Narrow your search with an exam, subject, topic, or keyword filter to browse further.",
        )
    return min(limit, settings.anti_scrape_max_page_size)


def enforce_question_quota(
    request: Request | None,
    *,
    user_id: str | None,
    is_authenticated: bool,
    is_staff: bool,
    question_ids: Iterable[str],
    is_detail: bool = False,
) -> None:
    """Enforce per-account/per-IP burst, hourly, and daily unique-question budgets."""
    if not settings.anti_scrape_enabled or is_staff:
        return

    ip = client_ip(request)
    ids = [qid for qid in question_ids if qid]

    if is_authenticated and user_id:
        ok_m, retry_m = _windows.record_and_check(f"q-acct:1m:{user_id}", 60, 60.0)
        if not ok_m:
            _record_strike(ip, "acct_q_burst")
            raise HTTPException(
                429,
                "You are loading questions too quickly. Please pause a moment.",
                headers={"Retry-After": str(retry_m)},
            )
        ok_h, retry_h = _windows.record_and_check(f"q-acct:1h:{user_id}", 600, 3600.0)
        if not ok_h:
            _record_strike(ip, "acct_q_hour")
            raise HTTPException(
                429,
                "Too many rapid page requests in the last hour. Please pause briefly before continuing.",
                headers={"Retry-After": str(retry_h)},
            )
        if ids and settings.anti_scrape_auth_daily_questions > 0:
            ok_day, _ = _daily_questions.consume(
                f"acct:{user_id}", ids, settings.anti_scrape_auth_daily_questions
            )
            if not ok_day:
                logger.warning("anti_scrape_daily_q_cap user=%s ip=%s", user_id, ip)
                raise HTTPException(
                    429,
                    "Daily question browsing limit reached to protect the question bank. Your quota resets at midnight IST.",
                )
        return

    # Guest IP daily caps apply when the guest login wall is active; IP burst/hourly
    # edge limits in AntiScrapeMiddleware still protect against automated scraping always.
    if not settings.anti_scrape_require_login:
        return
    if is_detail and ids:
        ok_det, _ = _daily_details.consume(
            f"ip:{ip}", ids, settings.anti_scrape_guest_daily_details
        )
        if not ok_det:
            raise HTTPException(
                401,
                "Sign in with a free Finna account to view more questions.",
            )
    if ids:
        ok_day, _ = _daily_questions.consume(
            f"ip:{ip}", ids, settings.anti_scrape_guest_daily_questions
        )
        if not ok_day:
            raise HTTPException(
                401,
                "You have reached the guest preview limit. Sign in with a free Finna account to continue studying.",
            )


def enforce_answer_quota(
    request: Request | None,
    *,
    user_id: str,
    is_staff: bool,
    question_id: str,
) -> None:
    """Enforce bot-speed velocity limits and optional daily answer/explanation reveal caps."""
    if not settings.anti_scrape_enabled or is_staff:
        return

    ip = client_ip(request)
    ok_m, retry_m = _windows.record_and_check(f"ans-acct:1m:{user_id}", 30, 60.0)
    if not ok_m:
        _record_strike(ip, "ans_burst")
        raise HTTPException(
            429,
            "Slow down — take a moment between checking answers.",
            headers={"Retry-After": str(retry_m)},
        )
    ok_h, retry_h = _windows.record_and_check(f"ans-acct:1h:{user_id}", 400, 3600.0)
    if not ok_h:
        _record_strike(ip, "ans_hour")
        raise HTTPException(
            429,
            "Too many rapid answer checks in the last hour. Please pause briefly.",
            headers={"Retry-After": str(retry_h)},
        )
    if settings.anti_scrape_auth_daily_reveals > 0:
        ok_day, _ = _daily_reveals.consume(
            f"acct:{user_id}", [question_id], settings.anti_scrape_auth_daily_reveals
        )
        if not ok_day:
            logger.warning("anti_scrape_daily_reveal_cap user=%s ip=%s", user_id, ip)
            raise HTTPException(
                429,
                "Daily answer and explanation limit reached. Your quota resets at midnight IST.",
            )


def enforce_mock_start_quota(request: Request | None, *, user_id: str, is_staff: bool) -> None:
    """Prevent harvesting full papers/answers by rapidly starting and submitting mocks."""
    if not settings.anti_scrape_enabled or is_staff:
        return
    ip = client_ip(request)
    ok_h, retry_h = _windows.record_and_check(f"mock-start:1h:{user_id}", 10, 3600.0)
    if not ok_h:
        _record_strike(ip, "mock_hour")
        raise HTTPException(
            429,
            "Too many mock tests started in the last hour. Please pause before starting another.",
            headers={"Retry-After": str(retry_h)},
        )


def enforce_search_quota(
    request: Request | None,
    *,
    user_id: str | None,
    is_authenticated: bool,
    is_staff: bool,
) -> None:
    if not settings.anti_scrape_enabled or is_staff:
        return
    ip = client_ip(request)
    key_base = f"search-acct:{user_id}" if (is_authenticated and user_id) else f"search-ip:{ip}"
    m_limit, h_limit = (25, 150) if is_authenticated else (10, 30)
    ok_m, retry_m = _windows.record_and_check(f"{key_base}:1m", m_limit, 60.0)
    if not ok_m:
        _record_strike(ip, "search_burst")
        raise HTTPException(429, "Too many searches. Please wait a moment.", headers={"Retry-After": str(retry_m)})
    ok_h, retry_h = _windows.record_and_check(f"{key_base}:1h", h_limit, 3600.0)
    if not ok_h:
        _record_strike(ip, "search_hour")
        raise HTTPException(429, "Hourly search limit reached. Please try again later.", headers={"Retry-After": str(retry_h)})


def _watermark_key() -> bytes:
    raw = settings.watermark_secret or settings.mfa_encryption_key or settings.admin_token or "finna-default-wm-salt"
    return hashlib.sha256(f"finna-wm-v1:{raw}".encode()).digest()


def watermark_tag_for(actor_id: str) -> str:
    """Return an 8-hex-char deterministic leak tag for a given user/actor ID."""
    return hmac.new(_watermark_key(), actor_id.encode(), hashlib.sha256).hexdigest()[:8]


def watermark_explanation(text: str | None, actor_id: str | None) -> str | None:
    """Embed an invisible zero-width forensic tag into an explanation string.

    Never applied to options or answer_text so grading and option comparisons
    remain byte-for-byte exact.
    """
    if not text or not actor_id or not settings.anti_scrape_enabled:
        return text
    tag_int = int(watermark_tag_for(actor_id), 16)
    encoded = []
    for shift in range(30, -1, -2):
        encoded.append(_ZW_ALPHABET[(tag_int >> shift) & 0b11])
    return text + _ZW_SENTINEL + "".join(encoded) + _ZW_SENTINEL


def decode_watermark(text: str) -> list[str]:
    """Extract any 8-hex-char Finna leak tags embedded in copied/scraped text."""
    tags: list[str] = []
    for match in _ZW_PATTERN.finditer(text or ""):
        val = 0
        for ch in match.group(1):
            val = (val << 2) | _ZW_REVERSE[ch]
        tag = f"{val:08x}"
        if tag not in tags:
            tags.append(tag)
    return tags
