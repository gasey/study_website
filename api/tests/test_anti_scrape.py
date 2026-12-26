"""Tests for Finna's anti-scraping shield, rate limits, guest preview wall, and leak watermarking."""
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

from app.config import settings
from app.main import app as finna_app
from app.services import anti_scrape as shield


@pytest.fixture(autouse=True)
def _clean_shield():
    shield.reset_state()
    yield
    shield.reset_state()


def _mini_app() -> FastAPI:
    mini = FastAPI()
    mini.add_middleware(shield.AntiScrapeMiddleware)

    @mini.get("/api/health")
    async def health():
        return {"status": "ok"}

    @mini.get("/api/questions")
    async def questions():
        return {"items": []}

    @mini.get("/api/questions/facets")
    async def facets():
        return {"subjects": []}

    @mini.post("/api/questions/practice-state")
    async def practice_state():
        return {"items": []}

    @mini.get("/api/collections/udc/paper-questions")
    async def paper_questions():
        return {"items": []}

    return mini


def test_client_ip_trusts_proxy_only_from_loopback():
    loopback_scope = {
        "client": ("127.0.0.1", 50000),
        "headers": [
            (b"x-forwarded-for", b"1.1.1.1, 203.0.113.42"),
            (b"x-real-ip", b"198.51.100.7"),
        ],
    }
    assert shield.client_ip_from_scope(loopback_scope) == "198.51.100.7"

    xff_only_scope = {
        "client": ("127.0.0.1", 50000),
        "headers": [(b"x-forwarded-for", b"1.1.1.1, 203.0.113.42")],
    }
    assert shield.client_ip_from_scope(xff_only_scope) == "203.0.113.42"

    direct_public_scope = {
        "client": ("198.51.100.99", 50000),
        "headers": [
            (b"x-real-ip", b"10.0.0.1"),
            (b"x-forwarded-for", b"1.2.3.4"),
        ],
    }
    assert shield.client_ip_from_scope(direct_public_scope) == "198.51.100.99"


@pytest.mark.parametrize(
    "ua",
    [
        "",
        "curl/8.5.0",
        "python-requests/2.31.0",
        "Mozilla/5.0 (compatible; GPTBot/1.0)",
        "ClaudeBot/1.0",
        "Mozilla/5.0 HeadlessChrome/125.0.0.0",
        "Playwright/1.44",
        "Scrapy/2.11",
    ],
)
def test_middleware_blocks_scraper_user_agents(ua):
    client = TestClient(_mini_app())
    res = client.get(
        "/api/questions",
        headers={"User-Agent": ua, "X-Real-IP": "203.0.113.10"},
    )
    assert res.status_code == 403


def test_middleware_allows_normal_browser_and_mobile_bearer_and_health():
    client = TestClient(_mini_app())
    browser_ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"

    assert client.get("/api/questions", headers={"User-Agent": browser_ua}).status_code == 200
    assert client.get("/api/health", headers={"User-Agent": "curl/8.5.0"}).status_code == 200
    assert (
        client.get(
            "/api/questions",
            headers={
                "User-Agent": "okhttp/4.12.0",
                "Authorization": "Bearer ism_mobile_exampletoken",
            },
        ).status_code
        == 200
    )


def test_middleware_blocks_cross_site_sec_fetch():
    client = TestClient(_mini_app())
    browser_ua = "Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36"
    res = client.get(
        "/api/questions",
        headers={"User-Agent": browser_ua, "Sec-Fetch-Site": "cross-site"},
    )
    assert res.status_code == 403


def test_honeypot_immediately_bans_ip():
    client = TestClient(_mini_app())
    browser_ua = "Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36"
    r1 = client.get("/api/questions/export", headers={"User-Agent": browser_ua})
    assert r1.status_code == 403
    r2 = client.get("/api/questions", headers={"User-Agent": browser_ua})
    assert r2.status_code == 429
    assert int(r2.headers["retry-after"]) > 0


def test_ip_burst_rate_limit_for_guests():
    client = TestClient(_mini_app())
    browser_ua = "Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36"
    # UI metadata & practice-state helper calls must not burn the burst budget
    for _ in range(20):
        assert client.get("/api/questions/facets", headers={"User-Agent": browser_ua}).status_code == 200
        assert client.post("/api/questions/practice-state", headers={"User-Agent": browser_ua}).status_code == 200
    for _ in range(60):
        assert client.get("/api/questions", headers={"User-Agent": browser_ua}).status_code == 200
    r61 = client.get("/api/questions", headers={"User-Agent": browser_ua})
    assert r61.status_code == 429
    assert "retry-after" in r61.headers


def test_guest_preview_and_pagination_bounds(monkeypatch):
    # Default (anti_scrape_require_login=False): guests stay open during Play closed testing,
    # still clamped to max page size 50.
    assert shield.enforce_list_bounds(is_authenticated=False, is_staff=False, limit=100, offset=0) == 50
    assert shield.enforce_list_bounds(is_authenticated=False, is_staff=False, limit=25, offset=20) == 25

    # When anti_scrape_require_login=True (enabled post-Play-Store-Production):
    # Guest page 1 clamps cleanly from 25/30 down to 20, page 2+ returns 401.
    monkeypatch.setattr(settings, "anti_scrape_require_login", True)
    assert shield.enforce_list_bounds(is_authenticated=False, is_staff=False, limit=25, offset=0) == 20
    assert shield.enforce_list_bounds(is_authenticated=False, is_staff=False, limit=10, offset=0) == 10

    with pytest.raises(HTTPException) as exc:
        shield.enforce_list_bounds(is_authenticated=False, is_staff=False, limit=20, offset=20)
    assert exc.value.status_code == 401

    # Authenticated learner clamps page size to 50 and has NO hard offset ceiling by default
    assert shield.enforce_list_bounds(is_authenticated=True, is_staff=False, limit=100, offset=0) == 50
    assert shield.enforce_list_bounds(is_authenticated=True, is_staff=False, limit=25, offset=5000) == 25

    # Optional env-configured offset cap still enforces when enabled
    monkeypatch.setattr(settings, "anti_scrape_max_offset", 500)
    with pytest.raises(HTTPException) as exc2:
        shield.enforce_list_bounds(is_authenticated=True, is_staff=False, limit=25, offset=501)
    assert exc2.value.status_code == 422

    # Staff is unrestricted even when offset cap is configured
    assert shield.enforce_list_bounds(is_authenticated=True, is_staff=True, limit=100, offset=5000) == 100


def test_velocity_and_optional_daily_quotas(monkeypatch):
    # By default (daily cap = 0), signed-in learners have no total question cap
    shield.enforce_question_quota(
        None,
        user_id="usr_learner_unlimited",
        is_authenticated=True,
        is_staff=False,
        question_ids=[f"q_{i}" for i in range(600)],
    )

    # When optional daily cap is configured via env, it enforces cleanly
    monkeypatch.setattr(settings, "anti_scrape_auth_daily_questions", 50)
    shield.enforce_question_quota(
        None,
        user_id="usr_learner1",
        is_authenticated=True,
        is_staff=False,
        question_ids=[f"q_{i}" for i in range(20)],
    )
    with pytest.raises(HTTPException) as exc:
        shield.enforce_question_quota(
            None,
            user_id="usr_learner1",
            is_authenticated=True,
            is_staff=False,
            question_ids=[f"q_{i}" for i in range(20, 60)],
        )
    assert exc.value.status_code == 429

    # Staff is never blocked
    shield.enforce_question_quota(
        None,
        user_id="usr_owner1",
        is_authenticated=True,
        is_staff=True,
        question_ids=[f"q_{i}" for i in range(1000)],
    )

    # Answer bot-speed burst cap triggers at 31st answer in 1 minute
    for i in range(30):
        shield.enforce_answer_quota(None, user_id="usr_learner2", is_staff=False, question_id=f"q_{i}")
    with pytest.raises(HTTPException) as exc_ans:
        shield.enforce_answer_quota(None, user_id="usr_learner2", is_staff=False, question_id="q_99")
    assert exc_ans.value.status_code == 429


def test_watermark_round_trip():
    text = "Article 371G grants special constitutional provisions to the State of Mizoram."
    marked_a = shield.watermark_explanation(text, "usr_alice_123")
    marked_b = shield.watermark_explanation(text, "usr_bob_456")

    assert marked_a != marked_b
    assert marked_a.startswith(text)
    assert shield.decode_watermark(marked_a) == [shield.watermark_tag_for("usr_alice_123")]
    assert shield.decode_watermark(f"Copied dump:\n{marked_b}\nEnd.") == [
        shield.watermark_tag_for("usr_bob_456")
    ]
    assert shield.watermark_explanation(None, "usr_alice_123") is None


def test_openapi_disabled_and_public_artifacts_hardened():
    assert finna_app.docs_url is None
    assert finna_app.redoc_url is None
    assert finna_app.openapi_url is None

    repo_root = Path(__file__).resolve().parents[2]
    assert not (repo_root / "web" / "public" / "ops-runbook.html").exists()
    assert (repo_root / "api" / "app" / "data" / "ops-runbook.html").is_file()
    robots = (repo_root / "web" / "public" / "robots.txt").read_text(encoding="utf-8")
    assert "User-agent: GPTBot" in robots
    assert "Disallow: /api/" in robots
