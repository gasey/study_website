"""First-party website & app analytics: lightweight beacon ingest + comprehensive owner dashboard."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from typing import Annotated, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field

from ..db import cursor
from ..services.account_identity import account_session
from ..services.anti_scrape import _BoundedWindowStore, client_ip, is_registered_account
from ..services.review_identity import Actor, identity, require_role
from .learning import private

router = APIRouter(tags=["website analytics"])

_ANALYTICS_RATE_LIMIT_PER_MIN = 120
_ANALYTICS_RATE_WINDOW_SECONDS = 60.0
_analytics_rate_windows = _BoundedWindowStore(max_keys=10_000)


def reset_analytics_rate_limit() -> None:
    """Clear in-memory analytics beacon rate-limit buckets (for tests)."""
    _analytics_rate_windows.clear()

_BOT_RE = re.compile(
    r"bot|crawler|spider|headless|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|curl/|wget/|python-requests|go-http-client|lighthouse",
    re.IGNORECASE,
)
_EXAM_PATH_RE = re.compile(r"^/(?:exams?|subjects?)/([a-z0-9][a-z0-9_-]{0,80})(?:/|$)", re.IGNORECASE)
_CLEAN_PATH_RE = re.compile(r"^/[A-Za-z0-9/_-]{0,180}$")


class AnalyticsBeacon(BaseModel):
    event_type: Literal["pageview", "engagement", "vital"] = "pageview"
    session_id: str = Field(min_length=4, max_length=64)
    path: str = Field(min_length=1, max_length=240)
    referrer: str | None = Field(default=None, max_length=500)
    utm_source: str | None = Field(default=None, max_length=80)
    utm_medium: str | None = Field(default=None, max_length=80)
    utm_campaign: str | None = Field(default=None, max_length=120)
    surface: Literal["web", "mobile_web", "android_app", "ios_app"] | None = None
    viewport_w: int | None = Field(default=None, ge=100, le=8000)
    duration_ms: int | None = Field(default=None, ge=0, le=3_600_000)
    lcp_ms: int | None = Field(default=None, ge=0, le=60_000)
    inp_ms: int | None = Field(default=None, ge=0, le=60_000)
    cls_score: float | None = Field(default=None, ge=0.0, le=10.0)
    ttfb_ms: int | None = Field(default=None, ge=0, le=60_000)


def _normalize_path(raw: str) -> str:
    path = raw.split("?", 1)[0].split("#", 1)[0].strip()
    if not path.startswith("/"):
        path = "/" + path
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")
    path = path[:180]
    if not _CLEAN_PATH_RE.match(path):
        path = re.sub(r"[^A-Za-z0-9/_-]", "", path)[:180] or "/"
    return path


def _extract_exam_id(path: str) -> str | None:
    m = _EXAM_PATH_RE.match(path)
    return m.group(1).lower() if m else None


def _parse_referrer_host(referrer: str | None, own_host: str) -> str | None:
    if not referrer:
        return None
    try:
        host = (urlparse(referrer).hostname or "").lower().removeprefix("www.")
    except Exception:
        return None
    if not host or host == own_host or host.endswith("." + own_host) or host in ("localhost", "127.0.0.1"):
        return None
    return host[:120]


def _parse_ua(ua: str, viewport_w: int | None, declared_surface: str | None) -> tuple[str, str, str, str]:
    low = ua.lower()
    if "android" in low:
        os_name = "Android"
    elif "iphone" in low or "ipad" in low or "cpu os" in low:
        os_name = "iOS"
    elif "windows" in low:
        os_name = "Windows"
    elif "mac os" in low or "macintosh" in low:
        os_name = "macOS"
    elif "linux" in low:
        os_name = "Linux"
    else:
        os_name = "Other"

    if os_name == "Other":
        if declared_surface == "android_app":
            os_name = "Android"
        elif declared_surface == "ios_app":
            os_name = "iOS"

    if "edg/" in low or "edga/" in low:
        browser = "Edge"
    elif "opr/" in low or "opera" in low:
        browser = "Opera"
    elif "samsungbrowser" in low:
        browser = "Samsung Internet"
    elif "firefox" in low or "fxios" in low:
        browser = "Firefox"
    elif "chrome" in low or "crios" in low:
        browser = "Chrome"
    elif "safari" in low:
        browser = "Safari"
    else:
        browser = "Other"

    if "ipad" in low or "tablet" in low or (viewport_w and 640 <= viewport_w < 1024):
        device = "tablet"
    elif "mobile" in low or "iphone" in low or ("android" in low and "mobile" in low) or (viewport_w and viewport_w < 640):
        device = "mobile"
    elif declared_surface in ("android_app", "ios_app"):
        device = "tablet" if (viewport_w and viewport_w >= 640) else "mobile"
    else:
        device = "desktop"

    if declared_surface in ("android_app", "ios_app"):
        surface = declared_surface
    elif "; wv)" in low and "android" in low:
        surface = "android_app"
    elif device in ("mobile", "tablet"):
        surface = "mobile_web"
    else:
        surface = "web"

    if browser == "Other" and surface in ("android_app", "ios_app"):
        browser = "Finna App"

    return surface, device, os_name, browser


async def _optional_authenticated_user(request: Request) -> str | None:
    mobile = getattr(request.state, "mobile_session", None)
    if mobile:
        return mobile["user_id"]
    session = await account_session(request)
    if session:
        return session["user_id"]
    return None


def _visitor_hash(request: Request, device_id: str | None) -> str:
    day_salt = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    raw = device_id.strip() if device_id and len(device_id.strip()) >= 8 else f"{client_ip(request)}|{request.headers.get('user-agent', '')[:120]}"
    return hashlib.sha256(f"finna-wa:{day_salt}:{raw}".encode("utf-8")).hexdigest()[:32]


@router.post("/api/analytics/collect", status_code=204)
async def collect_analytics(
    request: Request,
):
    """Receive lightweight first-party pageview / engagement / vital beacons."""
    ua = request.headers.get("user-agent", "")
    if _BOT_RE.search(ua):
        return Response(status_code=204)

    ip = client_ip(request)
    allowed_req, _ = _analytics_rate_windows.record_and_check(
        f"analytics:{ip}",
        _ANALYTICS_RATE_LIMIT_PER_MIN,
        _ANALYTICS_RATE_WINDOW_SECONDS,
    )
    if not allowed_req:
        return Response(status_code=204)

    try:
        raw_body = await request.body()
        if not raw_body or len(raw_body) > 4096:
            return Response(status_code=204)
        payload = AnalyticsBeacon.model_validate(json.loads(raw_body))
    except Exception:
        return Response(status_code=204)

    path = _normalize_path(payload.path)
    if path.startswith("/admin") or path.startswith("/api"):
        return Response(status_code=204)

    own_host = (request.url.hostname or "").lower().removeprefix("www.")
    ref_host = _parse_referrer_host(payload.referrer, own_host)
    surface, device_type, os_name, browser_name = _parse_ua(ua, payload.viewport_w, payload.surface)
    vhash = _visitor_hash(request, request.headers.get("x-device-id"))
    exam_id = _extract_exam_id(path)

    try:
        user = await _optional_authenticated_user(request)
        async with cursor() as cur:
            registered = bool(user) and await is_registered_account(cur, user)
            await cur.execute(
                """INSERT INTO web_analytics_events (
                       event_type, visitor_hash, session_id, user_id, is_authenticated,
                       path, exam_id, referrer_host, utm_source, utm_medium, utm_campaign,
                       surface, device_type, os_name, browser_name, viewport_w, duration_ms,
                       lcp_ms, inp_ms, cls_score, ttfb_ms
                   ) VALUES (
                       %s, %s, %s, %s, %s,
                       %s, %s, %s, %s, %s, %s,
                       %s, %s, %s, %s, %s, %s,
                       %s, %s, %s, %s
                   )""",
                (
                    payload.event_type,
                    vhash,
                    payload.session_id[:64],
                    user if registered else None,
                    registered,
                    path,
                    exam_id,
                    ref_host,
                    (payload.utm_source or "").strip()[:80] or None,
                    (payload.utm_medium or "").strip()[:80] or None,
                    (payload.utm_campaign or "").strip()[:120] or None,
                    surface,
                    device_type,
                    os_name,
                    browser_name,
                    payload.viewport_w,
                    payload.duration_ms if payload.event_type == "engagement" else None,
                    payload.lcp_ms if payload.event_type == "vital" else None,
                    payload.inp_ms if payload.event_type == "vital" else None,
                    round(payload.cls_score, 4) if (payload.event_type == "vital" and payload.cls_score is not None) else None,
                    payload.ttfb_ms if payload.event_type == "vital" else None,
                ),
            )
    except Exception:
        pass
    return Response(status_code=204)


def _pct_delta(curr: float | int, prev: float | int, all_time: bool = False) -> float | None:
    if all_time:
        return None
    if prev == 0:
        return 100.0 if curr > 0 else 0.0
    return round(((curr - prev) / prev) * 100.0, 1)


@router.get("/api/admin/analytics", dependencies=[Depends(private)])
async def admin_website_analytics(
    actor: Annotated[Actor, Depends(identity)],
    days: int = Query(30, ge=0, le=3650),
) -> dict:
    """Owner-only comprehensive website, learner, retention, feature, billing & search analytics.
    days=0 means All Time (charts show up to 365 days).
    """
    all_time = days == 0
    eff_days = 3650 if all_time else days
    chart_days = 365 if all_time else min(days, 365)

    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='8s'")
        await require_role(cur, actor.id, roles=("owner",), lock=False)

        await cur.execute("SELECT to_regclass('public.web_analytics_events') IS NOT NULL AS ready")
        table_ready = bool((await cur.fetchone())["ready"])

        # ── 1. Users & Registration Stats ──
        await cur.execute(
            """SELECT
                 count(*) FILTER (WHERE email IS NOT NULL AND closed_at IS NULL AND created_at >= now() - make_interval(days => %s))::int AS signups_curr,
                 count(*) FILTER (WHERE email IS NOT NULL AND closed_at IS NULL AND created_at >= now() - make_interval(days => %s) AND created_at < now() - make_interval(days => %s))::int AS signups_prev,
                 count(*) FILTER (WHERE email IS NOT NULL AND closed_at IS NULL)::int AS total_registered,
                 count(*) FILTER (WHERE email IS NOT NULL AND email_verified_at IS NOT NULL AND closed_at IS NULL)::int AS verified_accounts,
                 count(*) FILTER (WHERE email IS NULL)::int AS guest_records
               FROM users""",
            (eff_days, eff_days * 2 if not all_time else 1, eff_days),
        )
        u_stats = await cur.fetchone()

        # ── 2. Practice Attempts (column is `at`) ──
        await cur.execute(
            """SELECT
                 count(*) FILTER (WHERE at >= now() - make_interval(days => %s))::int AS attempts_curr,
                 count(*) FILTER (WHERE at >= now() - make_interval(days => %s) AND at < now() - make_interval(days => %s))::int AS attempts_prev,
                 count(*) FILTER (WHERE correct AND at >= now() - make_interval(days => %s))::int AS correct_curr,
                 count(DISTINCT user_id) FILTER (WHERE at >= now() - make_interval(days => %s))::int AS active_practisers,
                 count(DISTINCT user_id) FILTER (WHERE at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))::int AS dau_attempts,
                 count(DISTINCT user_id) FILTER (WHERE at >= now() - interval '7 days')::int AS wau_attempts,
                 count(DISTINCT user_id) FILTER (WHERE at >= now() - interval '30 days')::int AS mau_attempts
               FROM attempts""",
            (eff_days, eff_days * 2 if not all_time else 1, eff_days, eff_days, eff_days),
        )
        a_stats = await cur.fetchone()

        # ── 3. Mock Sessions ──
        await cur.execute(
            """SELECT
                 count(*) FILTER (WHERE submitted_at >= now() - make_interval(days => %s))::int AS mocks_curr,
                 count(*) FILTER (WHERE submitted_at >= now() - make_interval(days => %s) AND submitted_at < now() - make_interval(days => %s))::int AS mocks_prev,
                 count(DISTINCT user_id) FILTER (WHERE submitted_at >= now() - make_interval(days => %s))::int AS mock_finishers
               FROM mock_sessions
               WHERE submitted_at IS NOT NULL""",
            (eff_days, eff_days * 2 if not all_time else 1, eff_days, eff_days),
        )
        m_stats = await cur.fetchone()

        # ── 4. Billing & Pro Plan Health ──
        billing = {
            "active_pro_subs": 0,
            "active_grants": 0,
            "net_revenue_inr": 0.0,
            "window_revenue_inr": 0.0,
            "pro_conversion_pct": 0.0,
        }
        try:
            await cur.execute("SAVEPOINT sp_billing")
            await cur.execute(
                """SELECT
                     (SELECT count(DISTINCT user_id)::int FROM billing_subscriptions WHERE status IN ('active', 'authenticated') AND (current_end IS NULL OR current_end > now())) AS active_subs,
                     (SELECT count(DISTINCT user_id)::int FROM billing_access_grants WHERE ends_at > now()) AS active_grants,
                     (SELECT COALESCE(sum(GREATEST(0, COALESCE(amount_paise, 0) - COALESCE(amount_refunded_paise, 0))), 0)::bigint FROM billing_payments WHERE status IN ('captured', 'paid')) AS net_paise,
                     (SELECT COALESCE(sum(GREATEST(0, COALESCE(amount_paise, 0) - COALESCE(amount_refunded_paise, 0))), 0)::bigint FROM billing_payments WHERE status IN ('captured', 'paid') AND COALESCE(paid_at, created_at) >= now() - make_interval(days => %s)) AS win_paise""",
                (eff_days,),
            )
            bs = await cur.fetchone()
            await cur.execute("RELEASE SAVEPOINT sp_billing")
            total_reg = max(1, u_stats["total_registered"] or 0)
            billing = {
                "active_pro_subs": bs["active_subs"] or 0,
                "active_grants": bs["active_grants"] or 0,
                "net_revenue_inr": round((bs["net_paise"] or 0) / 100.0, 2),
                "window_revenue_inr": round((bs["win_paise"] or 0) / 100.0, 2),
                "pro_conversion_pct": round(((bs["active_subs"] or 0) / total_reg) * 100.0, 1),
            }
        except Exception:
            await cur.execute("ROLLBACK TO SAVEPOINT sp_billing")

        # ── 5. Retention Cohorts (D1 / D7 / D30) ──
        retention = {"d1_pct": 0.0, "d1_base": 0, "d7_pct": 0.0, "d7_base": 0, "d30_pct": 0.0, "d30_base": 0, "stickiness_pct": 0.0}
        try:
            await cur.execute("SAVEPOINT sp_retention")
            await cur.execute(
                """WITH reg AS (
                     SELECT id, created_at
                     FROM users
                     WHERE email IS NOT NULL AND closed_at IS NULL
                       AND created_at >= now() - interval '180 days'
                   ),
                   act AS (
                     SELECT DISTINCT user_id, (at AT TIME ZONE 'Asia/Kolkata')::date AS d
                     FROM attempts
                     WHERE at >= now() - interval '180 days'
                   )
                   SELECT
                     count(*) FILTER (WHERE r.created_at <= now() - interval '2 days')::int AS d1_base,
                     count(*) FILTER (WHERE r.created_at <= now() - interval '2 days'
                       AND EXISTS(SELECT 1 FROM act a WHERE a.user_id = r.id AND a.d BETWEEN (r.created_at AT TIME ZONE 'Asia/Kolkata')::date + 1 AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::date + 2))::int AS d1_ret,
                     count(*) FILTER (WHERE r.created_at <= now() - interval '8 days')::int AS d7_base,
                     count(*) FILTER (WHERE r.created_at <= now() - interval '8 days'
                       AND EXISTS(SELECT 1 FROM act a WHERE a.user_id = r.id AND a.d BETWEEN (r.created_at AT TIME ZONE 'Asia/Kolkata')::date + 6 AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::date + 9))::int AS d7_ret,
                     count(*) FILTER (WHERE r.created_at <= now() - interval '31 days')::int AS d30_base,
                     count(*) FILTER (WHERE r.created_at <= now() - interval '31 days'
                       AND EXISTS(SELECT 1 FROM act a WHERE a.user_id = r.id AND a.d BETWEEN (r.created_at AT TIME ZONE 'Asia/Kolkata')::date + 27 AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::date + 35))::int AS d30_ret
                   FROM reg r"""
            )
            rt = await cur.fetchone()
            await cur.execute("RELEASE SAVEPOINT sp_retention")
            retention["d1_base"] = rt["d1_base"] or 0
            retention["d1_pct"] = round((rt["d1_ret"] / rt["d1_base"]) * 100.0, 1) if rt["d1_base"] else 0.0
            retention["d7_base"] = rt["d7_base"] or 0
            retention["d7_pct"] = round((rt["d7_ret"] / rt["d7_base"]) * 100.0, 1) if rt["d7_base"] else 0.0
            retention["d30_base"] = rt["d30_base"] or 0
            retention["d30_pct"] = round((rt["d30_ret"] / rt["d30_base"]) * 100.0, 1) if rt["d30_base"] else 0.0
        except Exception:
            await cur.execute("ROLLBACK TO SAVEPOINT sp_retention")

        # ── 6. Feature Adoption (distinct users in window) ──
        feature_adoption: list[dict] = []
        feature_queries = [
            ("Practice Questions", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM attempts WHERE at >= now() - make_interval(days => %s)"),
            ("Timed Mocks", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM mock_sessions WHERE submitted_at IS NOT NULL AND submitted_at >= now() - make_interval(days => %s)"),
            ("Personal Vault / FSRS", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM personal_vault_items WHERE updated_at >= now() - make_interval(days => %s)"),
            ("Community & Doubts", "SELECT count(DISTINCT author_id)::int AS u, count(*)::int AS ev FROM posts WHERE created_at >= now() - make_interval(days => %s)"),
            ("Vocabulary Builder", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM vocab_attempts WHERE at >= now() - make_interval(days => %s)"),
            ("Study Desk Timer", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM study_focus_sessions WHERE created_at >= now() - make_interval(days => %s)"),
            ("Mini-Games (Blocks)", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM block_puzzle_runs WHERE started_at >= now() - make_interval(days => %s)"),
            ("Study Atlas", "SELECT count(DISTINCT user_id)::int AS u, count(*)::int AS ev FROM atlas_exploration WHERE updated_at >= now() - make_interval(days => %s)"),
        ]
        for fname, fsql in feature_queries:
            try:
                await cur.execute("SAVEPOINT sp_feat")
                await cur.execute(fsql, (eff_days,))
                fr = await cur.fetchone()
                await cur.execute("RELEASE SAVEPOINT sp_feat")
                feature_adoption.append({"feature": fname, "users": fr["u"] or 0, "events": fr["ev"] or 0})
            except Exception:
                await cur.execute("ROLLBACK TO SAVEPOINT sp_feat")
        feature_adoption.sort(key=lambda x: (-x["users"], -x["events"]))

        # ── 7. Top Practised Exams & Subjects (from attempts & user_activity_daily) ──
        top_practised_exams: list[dict] = []
        top_practised_subjects: list[dict] = []
        try:
            await cur.execute("SAVEPOINT sp_practised")
            await cur.execute(
                """SELECT a.collection_id AS exam_id,
                          COALESCE(c.title, a.collection_id) AS title,
                          count(*)::int AS attempts,
                          count(DISTINCT a.user_id)::int AS learners,
                          round(100.0 * count(*) FILTER (WHERE a.correct) / GREATEST(count(*), 1), 1)::float8 AS accuracy_pct
                   FROM attempts a
                   LEFT JOIN collections c ON c.id = a.collection_id
                   WHERE a.collection_id IS NOT NULL
                     AND a.at >= now() - make_interval(days => %s)
                   GROUP BY a.collection_id, c.title
                   ORDER BY attempts DESC
                   LIMIT 10""",
                (eff_days,),
            )
            top_practised_exams = await cur.fetchall()
            await cur.execute(
                """SELECT COALESCE(NULLIF(subject_label, ''), subject_key) AS subject,
                          sum(answered)::int AS attempts,
                          count(DISTINCT user_id)::int AS learners,
                          round(100.0 * sum(correct) / GREATEST(sum(answered), 1), 1)::float8 AS accuracy_pct
                   FROM user_activity_daily
                   WHERE day >= (now() AT TIME ZONE 'Asia/Kolkata')::date - %s
                     AND COALESCE(NULLIF(subject_label, ''), subject_key) IS NOT NULL
                   GROUP BY 1
                   ORDER BY attempts DESC
                   LIMIT 10""",
                (eff_days,),
            )
            top_practised_subjects = await cur.fetchall()
            await cur.execute("RELEASE SAVEPOINT sp_practised")
        except Exception:
            await cur.execute("ROLLBACK TO SAVEPOINT sp_practised")

        # ── 8. Mizoram District Reach ──
        districts: list[dict] = []
        try:
            await cur.execute("SAVEPOINT sp_districts")
            await cur.execute(
                """SELECT COALESCE(NULLIF(btrim(district), ''), 'Not set') AS district,
                          count(*)::int AS learners
                   FROM reward_profiles
                   WHERE btrim(COALESCE(district, '')) <> ''
                   GROUP BY 1
                   ORDER BY learners DESC, district
                   LIMIT 12"""
            )
            districts = await cur.fetchall()
            await cur.execute("RELEASE SAVEPOINT sp_districts")
        except Exception:
            await cur.execute("ROLLBACK TO SAVEPOINT sp_districts")

        # ── 9. Daily attempts & signups series (IST) ──
        await cur.execute(
            """WITH days_series AS (
                 SELECT generate_series(
                   (now() AT TIME ZONE 'Asia/Kolkata')::date - (%s - 1),
                   (now() AT TIME ZONE 'Asia/Kolkata')::date,
                   interval '1 day'
                 )::date AS day
               ),
               att AS (
                 SELECT (at AT TIME ZONE 'Asia/Kolkata')::date AS day,
                        count(*)::int AS attempts,
                        count(DISTINCT user_id)::int AS active_learners
                 FROM attempts
                 WHERE at >= now() - make_interval(days => %s + 1)
                 GROUP BY 1
               ),
               usr AS (
                 SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*)::int AS signups
                 FROM users
                 WHERE email IS NOT NULL AND closed_at IS NULL AND created_at >= now() - make_interval(days => %s + 1)
                 GROUP BY 1
               )
               SELECT d.day::text AS day,
                      COALESCE(att.attempts, 0)::int AS attempts,
                      COALESCE(att.active_learners, 0)::int AS active_learners,
                      COALESCE(usr.signups, 0)::int AS signups
               FROM days_series d
               LEFT JOIN att ON att.day = d.day
               LEFT JOIN usr ON usr.day = d.day
               ORDER BY d.day""",
            (chart_days, chart_days, chart_days),
        )
        db_daily = {r["day"]: r for r in await cur.fetchall()}

        # ── 10. Search Intelligence ──
        search_summary = {
            "total_searches": 0,
            "zero_result_searches": 0,
            "zero_rate_pct": 0.0,
            "top_terms": [],
            "top_zero_terms": [],
        }
        try:
            await cur.execute("SAVEPOINT sp_search_metrics")
            await cur.execute(
                """SELECT count(*)::int AS total_searches,
                          count(*) FILTER (WHERE result_count = 0)::int AS zero_result_searches
                   FROM search_query_events
                   WHERE created_at >= now() - make_interval(days => %s)""",
                (eff_days,),
            )
            st = await cur.fetchone()
            tot_s = st["total_searches"] or 0
            zero_s = st["zero_result_searches"] or 0
            await cur.execute(
                """SELECT lower(btrim(query_text)) AS term,
                          count(*)::int AS hits,
                          round(avg(result_count))::int AS avg_results
                   FROM search_query_events
                   WHERE created_at >= now() - make_interval(days => %s)
                     AND btrim(query_text) <> ''
                   GROUP BY 1
                   ORDER BY hits DESC, term
                   LIMIT 10""",
                (eff_days,),
            )
            top_terms = await cur.fetchall()
            await cur.execute(
                """SELECT lower(btrim(query_text)) AS term, count(*)::int AS hits
                   FROM search_query_events
                   WHERE created_at >= now() - make_interval(days => %s)
                     AND result_count = 0
                     AND btrim(query_text) <> ''
                   GROUP BY 1
                   ORDER BY hits DESC, term
                   LIMIT 10""",
                (eff_days,),
            )
            top_zero = await cur.fetchall()
            await cur.execute("RELEASE SAVEPOINT sp_search_metrics")
            search_summary = {
                "total_searches": tot_s,
                "zero_result_searches": zero_s,
                "zero_rate_pct": round((zero_s / tot_s) * 100.0, 1) if tot_s else 0.0,
                "top_terms": top_terms,
                "top_zero_terms": top_zero,
            }
        except Exception:
            await cur.execute("ROLLBACK TO SAVEPOINT sp_search_metrics")

        # ── 11. Web Analytics Events (traffic, referrers, devices, hourly, vitals) ──
        web_kpis = {
            "pageviews": 0,
            "pageviews_delta": None if all_time else 0.0,
            "unique_visitors": 0,
            "visitors_delta": None if all_time else 0.0,
            "live_now": 0,
            "avg_duration_sec": 0,
            "bounce_rate_pct": 0.0,
            "signed_in_share_pct": 0.0,
            "dau": a_stats["dau_attempts"],
            "wau": a_stats["wau_attempts"],
            "mau": a_stats["mau_attempts"],
        }
        top_pages: list[dict] = []
        top_exams: list[dict] = []
        referrers: list[dict] = []
        surfaces: list[dict] = []
        devices: list[dict] = []
        oses: list[dict] = []
        browsers: list[dict] = []
        hourly: list[dict] = []
        web_daily: dict[str, dict] = {}
        vitals = {"samples": 0, "lcp_p75_ms": None, "inp_p75_ms": None, "cls_p75": None, "ttfb_p75_ms": None}

        if table_ready:
            await cur.execute(
                """SELECT
                     count(*) FILTER (WHERE event_type='pageview' AND occurred_at >= now() - make_interval(days => %s))::int AS pv_curr,
                     count(*) FILTER (WHERE event_type='pageview' AND occurred_at >= now() - make_interval(days => %s) AND occurred_at < now() - make_interval(days => %s))::int AS pv_prev,
                     count(DISTINCT visitor_hash) FILTER (WHERE event_type='pageview' AND occurred_at >= now() - make_interval(days => %s))::int AS uv_curr,
                     count(DISTINCT visitor_hash) FILTER (WHERE event_type='pageview' AND occurred_at >= now() - make_interval(days => %s) AND occurred_at < now() - make_interval(days => %s))::int AS uv_prev,
                     count(DISTINCT visitor_hash) FILTER (WHERE occurred_at >= now() - interval '5 minutes')::int AS live_now,
                     count(*) FILTER (WHERE event_type='pageview' AND is_authenticated AND occurred_at >= now() - make_interval(days => %s))::int AS auth_pv,
                     COALESCE(round(avg(duration_ms) FILTER (WHERE event_type='engagement' AND duration_ms > 500 AND occurred_at >= now() - make_interval(days => %s)) / 1000.0), 0)::int AS avg_sec,
                     count(DISTINCT visitor_hash) FILTER (WHERE event_type='pageview' AND occurred_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))::int AS dau_web,
                     count(DISTINCT visitor_hash) FILTER (WHERE event_type='pageview' AND occurred_at >= now() - interval '7 days')::int AS wau_web,
                     count(DISTINCT visitor_hash) FILTER (WHERE event_type='pageview' AND occurred_at >= now() - interval '30 days')::int AS mau_web
                   FROM web_analytics_events""",
                (eff_days, eff_days * 2 if not all_time else 1, eff_days, eff_days, eff_days * 2 if not all_time else 1, eff_days, eff_days, eff_days),
            )
            wk = await cur.fetchone()

            await cur.execute(
                """WITH sess AS (
                     SELECT session_id, count(*)::int AS pv
                     FROM web_analytics_events
                     WHERE event_type = 'pageview' AND occurred_at >= now() - make_interval(days => %s)
                     GROUP BY session_id
                   )
                   SELECT count(*)::int AS total_sessions,
                          count(*) FILTER (WHERE pv = 1)::int AS single_pv_sessions
                   FROM sess""",
                (eff_days,),
            )
            br = await cur.fetchone()
            tot_sess = br["total_sessions"] or 0
            bounce = round((br["single_pv_sessions"] / tot_sess) * 100.0, 1) if tot_sess else 0.0
            pv_curr = wk["pv_curr"] or 0
            web_kpis = {
                "pageviews": pv_curr,
                "pageviews_delta": _pct_delta(pv_curr, wk["pv_prev"] or 0, all_time),
                "unique_visitors": wk["uv_curr"] or 0,
                "visitors_delta": _pct_delta(wk["uv_curr"] or 0, wk["uv_prev"] or 0, all_time),
                "live_now": wk["live_now"] or 0,
                "avg_duration_sec": wk["avg_sec"] or 0,
                "bounce_rate_pct": bounce,
                "signed_in_share_pct": round(((wk["auth_pv"] or 0) / pv_curr) * 100.0, 1) if pv_curr else 0.0,
                "dau": max(wk["dau_web"] or 0, a_stats["dau_attempts"]),
                "wau": max(wk["wau_web"] or 0, a_stats["wau_attempts"]),
                "mau": max(wk["mau_web"] or 0, a_stats["mau_attempts"]),
            }

            await cur.execute(
                """SELECT (occurred_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day,
                          count(*)::int AS pageviews,
                          count(DISTINCT visitor_hash)::int AS visitors
                   FROM web_analytics_events
                   WHERE event_type = 'pageview' AND occurred_at >= now() - make_interval(days => %s + 1)
                   GROUP BY 1""",
                (chart_days,),
            )
            web_daily = {r["day"]: r for r in await cur.fetchall()}

            await cur.execute(
                """WITH hrs AS (
                     SELECT generate_series(
                       date_trunc('hour', now() AT TIME ZONE 'Asia/Kolkata') - interval '23 hours',
                       date_trunc('hour', now() AT TIME ZONE 'Asia/Kolkata'),
                       interval '1 hour'
                     ) AS hr
                   ),
                   ev AS (
                     SELECT date_trunc('hour', occurred_at AT TIME ZONE 'Asia/Kolkata') AS hr,
                            count(*)::int AS views,
                            count(DISTINCT visitor_hash)::int AS visitors
                     FROM web_analytics_events
                     WHERE event_type = 'pageview' AND occurred_at >= now() - interval '24 hours'
                     GROUP BY 1
                   )
                   SELECT to_char(hrs.hr, 'HH24:00') AS hour,
                          COALESCE(ev.views, 0)::int AS views,
                          COALESCE(ev.visitors, 0)::int AS visitors
                   FROM hrs
                   LEFT JOIN ev ON ev.hr = hrs.hr
                   ORDER BY hrs.hr""",
            )
            hourly = await cur.fetchall()

            await cur.execute(
                """WITH pv AS (
                     SELECT path, count(*)::int AS views, count(DISTINCT visitor_hash)::int AS visitors
                     FROM web_analytics_events
                     WHERE event_type = 'pageview' AND occurred_at >= now() - make_interval(days => %s)
                     GROUP BY path
                   ),
                   eng AS (
                     SELECT path, round(avg(duration_ms) / 1000.0)::int AS avg_sec
                     FROM web_analytics_events
                     WHERE event_type = 'engagement' AND duration_ms > 500 AND occurred_at >= now() - make_interval(days => %s)
                     GROUP BY path
                   )
                   SELECT pv.path, pv.views, pv.visitors, COALESCE(eng.avg_sec, 0)::int AS avg_sec
                   FROM pv
                   LEFT JOIN eng ON eng.path = pv.path
                   ORDER BY pv.views DESC, pv.path
                   LIMIT 12""",
                (eff_days, eff_days),
            )
            top_pages = await cur.fetchall()

            await cur.execute(
                """SELECT w.exam_id,
                          COALESCE(c.title, w.exam_id) AS title,
                          count(*)::int AS views,
                          count(DISTINCT w.visitor_hash)::int AS visitors
                   FROM web_analytics_events w
                   LEFT JOIN collections c ON c.id = w.exam_id
                   WHERE w.event_type = 'pageview'
                     AND w.exam_id IS NOT NULL
                     AND w.occurred_at >= now() - make_interval(days => %s)
                   GROUP BY w.exam_id, c.title
                   ORDER BY views DESC, w.exam_id
                   LIMIT 10""",
                (eff_days,),
            )
            top_exams = await cur.fetchall()

            await cur.execute(
                """SELECT COALESCE(NULLIF(utm_source, ''), NULLIF(referrer_host, ''), 'Direct / App') AS source,
                          count(*)::int AS visits,
                          count(DISTINCT visitor_hash)::int AS visitors
                   FROM web_analytics_events
                   WHERE event_type = 'pageview' AND occurred_at >= now() - make_interval(days => %s)
                   GROUP BY 1
                   ORDER BY visits DESC, source
                   LIMIT 10""",
                (eff_days,),
            )
            referrers = await cur.fetchall()

            for col, target in (("surface", surfaces), ("device_type", devices), ("os_name", oses), ("browser_name", browsers)):
                await cur.execute(
                    f"""SELECT COALESCE({col}, 'Other') AS label,
                               count(DISTINCT visitor_hash)::int AS visitors,
                               count(*)::int AS views
                        FROM web_analytics_events
                        WHERE event_type = 'pageview' AND occurred_at >= now() - make_interval(days => %s)
                        GROUP BY 1
                        ORDER BY visitors DESC, label
                        LIMIT 8""",
                    (eff_days,),
                )
                target.extend(await cur.fetchall())

            await cur.execute(
                """SELECT count(*)::int AS samples,
                          round(percentile_cont(0.75) WITHIN GROUP (ORDER BY lcp_ms))::int AS lcp_p75_ms,
                          round(percentile_cont(0.75) WITHIN GROUP (ORDER BY inp_ms))::int AS inp_p75_ms,
                          round((percentile_cont(0.75) WITHIN GROUP (ORDER BY cls_score))::numeric, 3)::float8 AS cls_p75,
                          round(percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb_ms))::int AS ttfb_p75_ms
                   FROM web_analytics_events
                   WHERE event_type = 'vital'
                     AND occurred_at >= now() - make_interval(days => %s)""",
                (eff_days,),
            )
            vr = await cur.fetchone()
            if vr:
                vitals = {
                    "samples": vr["samples"] or 0,
                    "lcp_p75_ms": vr["lcp_p75_ms"],
                    "inp_p75_ms": vr["inp_p75_ms"],
                    "cls_p75": vr["cls_p75"],
                    "ttfb_p75_ms": vr["ttfb_p75_ms"],
                }

        retention["stickiness_pct"] = (
            round((web_kpis["dau"] / web_kpis["mau"]) * 100.0, 1) if web_kpis["mau"] else 0.0
        )

        daily_series = []
        for day_str, row in db_daily.items():
            w = web_daily.get(day_str, {})
            daily_series.append(
                {
                    "day": day_str,
                    "pageviews": w.get("pageviews", 0),
                    "visitors": w.get("visitors", 0),
                    "attempts": row["attempts"],
                    "active_learners": row["active_learners"],
                    "signups": row["signups"],
                }
            )

        visitors_top = max(web_kpis["unique_visitors"], a_stats["active_practisers"])
        funnel = [
            {"step": "Visitors / Active", "count": visitors_top, "note": "Unique visitors or active learners in period"},
            {"step": "New sign-ups", "count": u_stats["signups_curr"], "note": "Registered Finna accounts"},
            {"step": "Practised questions", "count": a_stats["active_practisers"], "note": "Distinct learners with ≥1 attempt"},
            {"step": "Completed a mock", "count": m_stats["mock_finishers"], "note": "Distinct learners finishing a mock"},
        ]

        attempts_curr = a_stats["attempts_curr"] or 0
        accuracy_pct = round(((a_stats["correct_curr"] or 0) / attempts_curr) * 100.0, 1) if attempts_curr else 0.0

    return {
        "observed_at": datetime.now(timezone.utc).isoformat(),
        "window_days": days,
        "table_ready": table_ready,
        "kpis": {
            **web_kpis,
            "signups": u_stats["signups_curr"],
            "signups_delta": _pct_delta(u_stats["signups_curr"], u_stats["signups_prev"], all_time),
            "total_registered": u_stats["total_registered"],
            "verified_accounts": u_stats["verified_accounts"],
            "guest_records": u_stats["guest_records"],
            "attempts": attempts_curr,
            "attempts_delta": _pct_delta(attempts_curr, a_stats["attempts_prev"], all_time),
            "accuracy_pct": accuracy_pct,
            "active_practisers": a_stats["active_practisers"],
            "mocks_completed": m_stats["mocks_curr"],
            "mocks_delta": _pct_delta(m_stats["mocks_curr"], m_stats["mocks_prev"], all_time),
        },
        "billing": billing,
        "retention": retention,
        "feature_adoption": feature_adoption,
        "top_practised_exams": top_practised_exams,
        "top_practised_subjects": top_practised_subjects,
        "districts": districts,
        "daily": daily_series,
        "hourly": hourly,
        "top_pages": top_pages,
        "top_exams": top_exams,
        "referrers": referrers,
        "surfaces": surfaces,
        "devices": devices,
        "oses": oses,
        "browsers": browsers,
        "funnel": funnel,
        "vitals": vitals,
        "search": search_summary,
    }


@router.get("/api/admin/analytics/users", dependencies=[Depends(private)])
async def admin_analytics_users(
    actor: Annotated[Actor, Depends(identity)],
    days: int = Query(30, ge=0, le=3650),
    q: str = Query("", max_length=120),
    segment: Literal["all", "active", "pro", "new", "power", "inactive"] = "all",
    sort: Literal["last_active", "attempts", "window_attempts", "joined", "streak", "mocks"] = "last_active",
    offset: int = Query(0, ge=0, le=100_000),
    limit: int = Query(25, ge=1, le=100),
) -> dict:
    """Owner-only searchable, filterable, sortable directory of registered learners & their usage."""
    eff_days = 3650 if days == 0 else days
    q_clean = " ".join(q.split())
    q_pat = "%" + q_clean.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" if q_clean else None

    order_sql = {
        "last_active": "last_active_at DESC NULLS LAST, created_at DESC",
        "attempts": "total_attempts DESC, last_active_at DESC NULLS LAST",
        "window_attempts": "window_attempts DESC, total_attempts DESC",
        "joined": "created_at DESC",
        "streak": "current_streak DESC, longest_streak DESC, total_attempts DESC",
        "mocks": "mocks_completed DESC, total_attempts DESC",
    }[sort]

    seg_cond = {
        "all": "TRUE",
        "active": "window_attempts > 0 OR last_active_at >= now() - make_interval(days => %(eff_days)s)",
        "pro": "is_pro",
        "new": "created_at >= now() - make_interval(days => %(eff_days)s)",
        "power": "total_attempts >= 50",
        "inactive": "(last_active_at IS NULL OR last_active_at < now() - interval '7 days')",
    }[segment]

    search_cond = (
        "(u.handle ILIKE %(q_pat)s OR COALESCE(u.name, '') ILIKE %(q_pat)s OR COALESCE(u.email, '') ILIKE %(q_pat)s OR u.id ILIKE %(q_pat)s)"
        if q_pat
        else "TRUE"
    )

    cte = f"""
    WITH base AS (
      SELECT
        u.id,
        u.handle,
        u.name,
        u.email,
        (u.email_verified_at IS NOT NULL) AS email_verified,
        u.role,
        u.plan_code,
        u.plan_status,
        u.plan_ends_at,
        u.created_at,
        (
          (COALESCE(u.plan_status, '') IN ('active', 'trialing') AND (u.plan_ends_at IS NULL OR u.plan_ends_at > now()))
          OR EXISTS(SELECT 1 FROM billing_access_grants g WHERE g.user_id = u.id AND g.ends_at > now())
          OR EXISTS(SELECT 1 FROM billing_subscriptions s WHERE s.user_id = u.id AND s.status IN ('active', 'authenticated') AND (s.current_end IS NULL OR s.current_end > now()))
        ) AS is_pro,
        COALESCE((SELECT c.title FROM user_exam_bookmarks b LEFT JOIN collections c ON c.id = b.collection_id WHERE b.user_id = u.id ORDER BY b.is_primary DESC, b.created_at DESC LIMIT 1), '') AS primary_exam,
        COALESCE(rp.district, '') AS district,
        COALESCE(rp.current_streak_days, 0)::int AS current_streak,
        COALESCE(rp.longest_streak_days, 0)::int AS longest_streak,
        COALESCE(att.total_attempts, 0)::int AS total_attempts,
        COALESCE(att.window_attempts, 0)::int AS window_attempts,
        CASE WHEN COALESCE(att.total_attempts, 0) > 0
             THEN round(100.0 * att.total_correct / att.total_attempts, 1)::float8
             ELSE 0.0 END AS accuracy_pct,
        COALESCE(mk.mocks_completed, 0)::int AS mocks_completed,
        COALESCE(vl.vault_items, 0)::int AS vault_items,
        COALESCE(ps.posts_count, 0)::int AS posts_count,
        GREATEST(att.last_attempt_at, mk.last_mock_at, ps.last_post_at, u.created_at) AS last_active_at
      FROM users u
      LEFT JOIN reward_profiles rp ON rp.user_id = u.id
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS total_attempts,
               count(*) FILTER (WHERE a.correct)::int AS total_correct,
               count(*) FILTER (WHERE a.at >= now() - make_interval(days => %(eff_days)s))::int AS window_attempts,
               max(a.at) AS last_attempt_at
        FROM attempts a
        WHERE a.user_id = u.id
      ) att ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS mocks_completed, max(m.submitted_at) AS last_mock_at
        FROM mock_sessions m
        WHERE m.user_id = u.id AND m.submitted_at IS NOT NULL
      ) mk ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS vault_items
        FROM personal_vault_items v
        WHERE v.user_id = u.id
      ) vl ON TRUE
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS posts_count, max(p.created_at) AS last_post_at
        FROM posts p
        WHERE p.author_id = u.id
      ) ps ON TRUE
      WHERE u.email IS NOT NULL AND u.closed_at IS NULL AND {search_cond}
    )
    """

    params = {"eff_days": eff_days, "q_pat": q_pat, "limit": limit, "offset": offset}
    async with cursor() as cur:
        await cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        await cur.execute("SET LOCAL statement_timeout='8s'")
        await require_role(cur, actor.id, roles=("owner",), lock=False)

        await cur.execute(
            cte + """
            SELECT
              count(*)::int AS total_all,
              count(*) FILTER (WHERE is_pro)::int AS total_pro,
              count(*) FILTER (WHERE window_attempts > 0)::int AS total_active,
              count(*) FILTER (WHERE total_attempts >= 50)::int AS total_power,
              count(*) FILTER (WHERE created_at >= now() - make_interval(days => %(eff_days)s))::int AS total_new
            FROM base""",
            params,
        )
        summary = await cur.fetchone()

        await cur.execute(
            cte + f" SELECT count(*)::int AS matched FROM base WHERE {seg_cond}",
            params,
        )
        matched = (await cur.fetchone())["matched"]

        await cur.execute(
            cte + f"""
            SELECT id, handle, name, email, email_verified, role, plan_code, plan_status,
                   plan_ends_at, is_pro, created_at, primary_exam, district,
                   current_streak, longest_streak, total_attempts, window_attempts,
                   accuracy_pct, mocks_completed, vault_items, posts_count, last_active_at
            FROM base
            WHERE {seg_cond}
            ORDER BY {order_sql}
            LIMIT %(limit)s OFFSET %(offset)s""",
            params,
        )
        items = await cur.fetchall()

    return {
        "window_days": days,
        "segment": segment,
        "sort": sort,
        "query": q_clean,
        "offset": offset,
        "limit": limit,
        "total": matched,
        "summary": summary,
        "items": items,
    }
