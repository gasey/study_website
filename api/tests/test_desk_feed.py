"""Unit & integration tests for the Desk Broadcast Feed API."""
from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
from pathlib import Path
import pytest
from pydantic import ValidationError

from app.routers.desk_feed import (
    DeskPostCreate,
    DeskPostImage,
    DeskPostUpdate,
    reset_desk_feed_rate_limits,
)
from app.services.mobile_identity import allowed

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "migrations"
DESK_V1_MIGRATION = MIGRATIONS_DIR / "0177_desk_broadcast_feed.sql"
DESK_V2_MIGRATION = MIGRATIONS_DIR / "0179_desk_broadcast_v2.sql"

VALID_PNG_DATA_URI = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")
VALID_WEBP_DATA_URI = "data:image/webp;base64," + base64.b64encode(b"RIFF\x00\x00\x00\x00WEBP").decode("ascii")
VALID_JPEG_DATA_URI = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0fakejpeg").decode("ascii")


def _ensure_desk_v2_schema(conn) -> None:
    """Guarantee both 0177 and 0179 migrations are idempotently applied."""
    conn.execute(DESK_V1_MIGRATION.read_text())
    conn.execute(DESK_V2_MIGRATION.read_text())


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    reset_desk_feed_rate_limits()
    yield
    reset_desk_feed_rate_limits()


# ---------------------------------------------------------------------------
# 1. Pydantic payload validation tests
# ---------------------------------------------------------------------------


def test_desk_post_requires_at_least_one_content_field():
    with pytest.raises(ValidationError, match="at least one"):
        DeskPostCreate(kind="note", tag="Polity")

    # Title-only, body-only, image-only, and poll-only are each valid
    assert DeskPostCreate(title="MPSC Prelims Timetable").poster_name == "Finna Desk"
    assert DeskPostCreate(body="Revise Article 371G before Sunday.").body.startswith("Revise")
    assert DeskPostCreate(kind="poster", image_data=VALID_PNG_DATA_URI).image_data == VALID_PNG_DATA_URI
    poll = DeskPostCreate(
        kind="poll",
        poll_question="Which Article grants special provisions to Mizoram?",
        poll_options=["Article 371A", "Article 371G"],
    )
    assert len(poll.poll_options) == 2


def test_desk_post_rejects_extra_fields():
    with pytest.raises(ValidationError):
        DeskPostCreate(title="Hello", unknown_field="nope")


@pytest.mark.parametrize(
    "bad_url",
    [
        "javascript:alert(1)",
        "JAVASCRIPT:void(0)",
        "data:text/html,<script>alert(1)</script>",
        "ftp://example.com/file.pdf",
        "https://nohost",
        "https://user:pass@example.com/path",
        "https://example.com/has space",
    ],
)
def test_desk_post_rejects_unsafe_source_urls(bad_url: str):
    with pytest.raises(ValidationError):
        DeskPostCreate(title="Notice", source_url=bad_url)


@pytest.mark.parametrize(
    "good_url",
    [
        "",
        "https://mpsc.mizoram.gov.in/notice/2026",
        "http://example.org/brief?id=42",
    ],
)
def test_desk_post_accepts_safe_source_urls(good_url: str):
    post = DeskPostCreate(title="Notice", source_url=good_url)
    assert post.source_url == good_url


def test_desk_post_image_data_validation():
    assert DeskPostCreate(kind="poster", image_data=VALID_WEBP_DATA_URI).image_data == VALID_WEBP_DATA_URI
    assert DeskPostCreate(title="Note", image_data="").image_data is None

    # Rejects SVG and malformed data URIs
    with pytest.raises(ValidationError, match="WebP, JPEG, or PNG"):
        DeskPostCreate(kind="poster", image_data="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")
    with pytest.raises(ValidationError, match="WebP, JPEG, or PNG"):
        DeskPostCreate(kind="poster", image_data="https://example.com/poster.png")

    # Rejects oversized payloads (> 900,000 chars)
    oversized = "data:image/jpeg;base64," + ("A" * 900_000)
    with pytest.raises(ValidationError, match="maximum allowed size"):
        DeskPostCreate(kind="poster", image_data=oversized)


def test_desk_post_poll_option_and_quiz_bounds():
    # Fewer than 2 options
    with pytest.raises(ValidationError, match="between 2 and 6"):
        DeskPostCreate(kind="poll", poll_question="Ready?", poll_options=["Yes"])

    # More than 6 options
    with pytest.raises(ValidationError, match="between 2 and 6"):
        DeskPostCreate(
            kind="poll",
            poll_question="Pick one",
            poll_options=["A", "B", "C", "D", "E", "F", "G"],
        )

    # Empty option string
    with pytest.raises(ValidationError, match="non-empty"):
        DeskPostCreate(kind="poll", poll_question="Pick one", poll_options=["A", "   "])

    # Option exceeding 140 chars
    with pytest.raises(ValidationError, match="140 characters"):
        DeskPostCreate(kind="poll", poll_question="Pick one", poll_options=["A", "x" * 141])

    # poll_options without poll_question
    with pytest.raises(ValidationError, match="poll_question"):
        DeskPostCreate(title="Note", poll_options=["A", "B"])

    # poll_correct_index out of bounds
    with pytest.raises(ValidationError, match="within poll_options bounds"):
        DeskPostCreate(
            kind="poll",
            poll_question="Which Article?",
            poll_options=["371A", "371G"],
            poll_correct_index=2,
        )

    # Valid quiz poll
    quiz = DeskPostCreate(
        kind="poll",
        poll_question="Which Article covers Mizoram?",
        poll_options=["Article 371A", "Article 371G", "Article 371H"],
        poll_correct_index=1,
        poll_explanation="Article 371G safeguards Mizo customary law and land rights.",
    )
    assert quiz.poll_correct_index == 1


@pytest.mark.parametrize(
    "field_name,bad_value",
    [
        ("title", "AI-generated study brief for Mizoram GK"),
        ("body", "As an AI, I recommend revising Polity chapters first."),
        ("image_caption", "Solved by ChatGPT for MPSC Combined Prelims."),
        ("poll_question", "Which AI-powered study aid is best?"),
        ("poll_explanation", "Generated by Gemini-2.5-flash from the syllabus."),
        ("credit_text", "Auto-generated by OpenAI"),
    ],
)
def test_desk_post_blocks_ai_leak_in_all_learner_fields(field_name: str, bad_value: str):
    kwargs = {"title": "Study Update", "body": "Standard Mizoram Polity note."}
    if field_name == "poll_question":
        kwargs["poll_options"] = ["Option A", "Option B"]
    kwargs[field_name] = bad_value
    with pytest.raises(ValidationError, match="AI/model/prompt"):
        DeskPostCreate(**kwargs)

    with pytest.raises(ValidationError, match="AI/model/prompt"):
        DeskPostUpdate(**{field_name: bad_value})


def test_desk_post_allows_legitimate_exam_topics():
    post = DeskPostCreate(
        title="Science & Tech: Artificial Intelligence and Project Gemini",
        body="Artificial intelligence is part of Science & Tech, and NASA's Project Gemini ran in 1965.",
    )
    assert "Artificial Intelligence" in post.title


# ---------------------------------------------------------------------------
# 2. MobileBoundary allowlist tests
# ---------------------------------------------------------------------------


def test_mobile_boundary_allowlist_for_desk_feed():
    assert allowed("GET", "/api/desk-feed") is True
    assert allowed("HEAD", "/api/desk-feed") is True
    assert allowed("GET", "/api/desk-feed/post_123/comments") is True
    assert allowed("HEAD", "/api/desk-feed/post_123/comments") is True
    assert allowed("POST", "/api/desk-feed/post_123/vote") is True
    assert allowed("POST", "/api/desk-feed/post_123/react") is True
    assert allowed("POST", "/api/desk-feed/post_123/bookmark") is True
    assert allowed("POST", "/api/desk-feed/post_123/view") is True
    assert allowed("POST", "/api/desk-feed/post_123/comments") is True

    # Admin routes & unallowed verbs MUST remain blocked for mobile credentials
    assert allowed("GET", "/api/admin/desk-feed") is False
    assert allowed("POST", "/api/admin/desk-feed") is False
    assert allowed("PATCH", "/api/admin/desk-feed/post_123") is False
    assert allowed("DELETE", "/api/admin/desk-feed/post_123") is False
    assert allowed("DELETE", "/api/admin/desk-feed/comments/cmt_123") is False
    assert allowed("DELETE", "/api/desk-feed/post_123") is False
    assert allowed("DELETE", "/api/desk-feed/post_123/comments") is False
    assert allowed("GET", "/api/desk-feed/post_123/other") is False
    assert allowed("POST", "/api/desk-feed") is False


# ---------------------------------------------------------------------------
# 3. End-to-end API tests (quiz hiding/reveal, voting, reactions, admin CRUD, mobile)
# ---------------------------------------------------------------------------


def test_desk_feed_quiz_poll_hides_answer_before_vote_and_reveals_after(client, actor, database):
    conn = database[1]
    conn.execute("DELETE FROM desk_broadcast_posts")

    # Non-staff cannot create posts
    learner_headers = actor("author")
    forbidden = client.post(
        "/api/admin/desk-feed",
        headers=learner_headers,
        json={"title": "Unauthorized post"},
    )
    assert forbidden.status_code == 403

    # Staff (owner) creates a quiz poll + a pinned note
    owner_headers = actor("owner")
    created_poll = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "poll",
            "tag": "Mizoram Polity",
            "title": "Daily Polity Check",
            "poll_question": "Which constitutional article provides special provisions for Mizoram?",
            "poll_options": ["Article 371A", "Article 371G", "Article 371F"],
            "poll_correct_index": 1,
            "poll_explanation": "Article 371G was inserted by the 53rd Constitutional Amendment Act, 1986.",
            "poster_name": "Finna Desk",
            "poster_role": "Admin",
            "pinned": False,
        },
    )
    assert created_poll.status_code == 200, created_poll.text
    poll_data = created_poll.json()
    poll_id = poll_data["id"]
    assert poll_id.startswith("post_")
    assert poll_data["is_quiz_poll"] is True
    assert poll_data["poll_correct_index"] == 1
    assert "53rd" in poll_data["poll_explanation"]

    # AI leak on admin create returns 422
    ai_reject = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "title": "Daily Tip",
            "body": "This AI-generated tip helps you pass MPSC.",
        },
    )
    assert ai_reject.status_code == 422

    # Staff reading GET /api/desk-feed sees poll_correct_index & poll_explanation for editing
    staff_feed = client.get("/api/desk-feed")
    assert staff_feed.status_code == 200
    staff_item = next(i for i in staff_feed.json()["items"] if i["id"] == poll_id)
    assert staff_item["poll_correct_index"] == 1
    assert "53rd" in staff_item["poll_explanation"]

    # Anonymous viewer with x-device-id: must NOT create phantom guest rows and must HIDE quiz answer before vote
    client.cookies.clear()
    users_before = conn.execute("SELECT count(*) FROM users").fetchone()[0]
    device_headers = {"x-device-id": "device-alpha-12345"}

    before_vote = client.get("/api/desk-feed", headers=device_headers)
    assert before_vote.status_code == 200, before_vote.text
    users_after = conn.execute("SELECT count(*) FROM users").fetchone()[0]
    assert users_after == users_before

    feed_body = before_vote.json()
    assert feed_body["total"] == 1
    assert feed_body["has_more"] is False
    item_before = feed_body["items"][0]
    assert item_before["id"] == poll_id
    assert item_before["is_quiz_poll"] is True
    assert item_before["my_vote"] is None
    assert item_before["poll_correct_index"] is None
    assert item_before["poll_explanation"] == ""
    assert item_before["poll_total_votes"] == 0

    # Vote on option 0 first (wrong option) — answer & explanation immediately revealed
    vote_resp = client.post(
        f"/api/desk-feed/{poll_id}/vote",
        headers=device_headers,
        json={"option_index": 0},
    )
    assert vote_resp.status_code == 200, vote_resp.text
    vdata = vote_resp.json()
    assert vdata["post_id"] == poll_id
    assert vdata["my_vote"] == 0
    assert vdata["poll_total_votes"] == 1
    assert vdata["is_quiz_poll"] is True
    assert vdata["poll_correct_index"] == 1
    assert "53rd" in vdata["poll_explanation"]
    assert vdata["poll_options"][0]["votes"] == 1
    assert vdata["poll_options"][0]["pct"] == 100

    # Subsequent GET /api/desk-feed with same x-device-id now reveals answer & explanation
    after_vote = client.get("/api/desk-feed", headers=device_headers)
    assert after_vote.status_code == 200
    item_after = after_vote.json()["items"][0]
    assert item_after["my_vote"] == 0
    assert item_after["poll_correct_index"] == 1
    assert "53rd" in item_after["poll_explanation"]
    assert item_after["poll_total_votes"] == 1

    # Different anonymous viewer still sees answer hidden
    other_viewer = client.get("/api/desk-feed", headers={"x-device-id": "device-beta-99999"})
    assert other_viewer.status_code == 200
    other_item = other_viewer.json()["items"][0]
    assert other_item["my_vote"] is None
    assert other_item["poll_correct_index"] is None
    assert other_item["poll_explanation"] == ""
    assert other_item["poll_total_votes"] == 1

    # Changing vote updates existing vote rather than double-counting
    change_resp = client.post(
        f"/api/desk-feed/{poll_id}/vote",
        headers=device_headers,
        json={"option_index": 1},
    )
    assert change_resp.status_code == 200
    cdata = change_resp.json()
    assert cdata["my_vote"] == 1
    assert cdata["poll_total_votes"] == 1
    assert cdata["poll_options"][0]["votes"] == 0
    assert cdata["poll_options"][1]["votes"] == 1

    # Guest without x-device-id header still works via IP+UA fallback
    no_header_vote = client.post(
        f"/api/desk-feed/{poll_id}/vote",
        json={"option_index": 2},
    )
    assert no_header_vote.status_code == 200
    assert no_header_vote.json()["poll_total_votes"] == 2

    # Reactions toggle on and off cleanly
    react_on = client.post(
        f"/api/desk-feed/{poll_id}/react",
        headers=device_headers,
        json={"emoji": "bulb"},
    )
    assert react_on.status_code == 200, react_on.text
    assert react_on.json()["reactions"]["bulb"] == 1
    assert react_on.json()["my_reactions"] == ["bulb"]

    react_off = client.post(
        f"/api/desk-feed/{poll_id}/react",
        headers=device_headers,
        json={"emoji": "bulb"},
    )
    assert react_off.status_code == 200
    assert react_off.json()["reactions"]["bulb"] == 0
    assert react_off.json()["my_reactions"] == []


def test_desk_feed_admin_patch_delete_and_mobile_boundary_e2e(client, actor, database):
    from test_mobile_companion import connect

    conn = database[1]
    conn.execute("DELETE FROM desk_broadcast_posts")

    owner_headers = actor("owner")
    r = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "tip",
            "tag": "English",
            "title": "Preposition Drill",
            "body": "Use 'abide by' for rules and 'comply with' for instructions.",
            "poll_question": "Choose the right preposition: abide ___ the law.",
            "poll_options": ["by", "with", "to"],
            "poll_correct_index": 0,
            "poll_explanation": "'Abide by' means to accept or act in accordance with a rule.",
            "pinned": True,
        },
    )
    assert r.status_code == 200, r.text
    post_id = r.json()["id"]

    # PATCH updates title and validates merged state
    bad_patch = client.patch(
        f"/api/admin/desk-feed/{post_id}",
        headers=owner_headers,
        json={"poll_correct_index": 5},
    )
    assert bad_patch.status_code == 422

    ai_patch = client.patch(
        f"/api/admin/desk-feed/{post_id}",
        headers=owner_headers,
        json={"body": "Solved by ChatGPT in seconds."},
    )
    assert ai_patch.status_code == 422

    good_patch = client.patch(
        f"/api/admin/desk-feed/{post_id}",
        headers=owner_headers,
        json={"title": "Preposition Quick Check", "tag": "Grammar"},
    )
    assert good_patch.status_code == 200, good_patch.text
    assert good_patch.json()["title"] == "Preposition Quick Check"
    assert good_patch.json()["tag"] == "Grammar"

    # Mobile credential: allowed on GET /api/desk-feed, POST vote & react; rejected on admin POST
    mobile_headers, _ = connect(client, actor, "author")
    client.cookies.clear()

    m_feed = client.get("/api/desk-feed?kind=tip&tag=grammar", headers=mobile_headers)
    assert m_feed.status_code == 200, m_feed.text
    assert m_feed.json()["total"] == 1
    assert m_feed.json()["items"][0]["poll_correct_index"] is None

    m_vote = client.post(
        f"/api/desk-feed/{post_id}/vote",
        headers=mobile_headers,
        json={"option_index": 0},
    )
    assert m_vote.status_code == 200, m_vote.text
    assert m_vote.json()["poll_correct_index"] == 0

    m_react = client.post(
        f"/api/desk-feed/{post_id}/react",
        headers=mobile_headers,
        json={"emoji": "fire"},
    )
    assert m_react.status_code == 200, m_react.text
    assert m_react.json()["reactions"]["fire"] == 1
    assert m_react.json()["my_reactions"] == ["fire"]

    m_admin = client.post(
        "/api/admin/desk-feed",
        headers=mobile_headers,
        json={"title": "Should be blocked"},
    )
    assert m_admin.status_code == 403

    # Staff deletes post
    owner_headers = actor("owner")
    deleted = client.delete(f"/api/admin/desk-feed/{post_id}", headers=owner_headers)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"deleted": True, "id": post_id}

    missing = client.delete(f"/api/admin/desk-feed/{post_id}", headers=owner_headers)
    assert missing.status_code == 404


# ---------------------------------------------------------------------------
# 4. Desk v2 unit tests: multi-image, CTA path, AI leak in captions/CTA
# ---------------------------------------------------------------------------


def test_desk_post_multi_image_validation_and_sync():
    # Up to 4 images accepted; image_data/image_caption synced with images[0]
    four = [
        {"data": VALID_PNG_DATA_URI, "caption": "Slide 1"},
        {"data": VALID_WEBP_DATA_URI, "caption": "Slide 2"},
        {"data": VALID_JPEG_DATA_URI, "caption": "Slide 3"},
        {"data": VALID_PNG_DATA_URI, "caption": "Slide 4"},
    ]
    post = DeskPostCreate(kind="poster", images=four)
    assert len(post.images) == 4
    assert post.image_data == VALID_PNG_DATA_URI
    assert post.image_caption == "Slide 1"

    # Legacy single image_data populates images list automatically
    legacy = DeskPostCreate(kind="poster", image_data=VALID_WEBP_DATA_URI, image_caption="Poster note")
    assert len(legacy.images) == 1
    assert legacy.images[0] == DeskPostImage(data=VALID_WEBP_DATA_URI, caption="Poster note")

    # 5 images rejected
    five = four + [{"data": VALID_WEBP_DATA_URI, "caption": "Slide 5"}]
    with pytest.raises(ValidationError, match="At most 4 images"):
        DeskPostCreate(kind="poster", images=five)
    with pytest.raises(ValidationError, match="At most 4 images"):
        DeskPostUpdate(images=five)

    # Caption exceeding 240 chars rejected
    with pytest.raises(ValidationError):
        DeskPostCreate(
            kind="poster",
            images=[{"data": VALID_PNG_DATA_URI, "caption": "x" * 241}],
        )

    # Invalid image data URI inside images[] rejected
    with pytest.raises(ValidationError, match="WebP, JPEG, or PNG"):
        DeskPostCreate(
            kind="poster",
            images=[{"data": "data:image/svg+xml;base64,PHN2Zz4=", "caption": "bad"}],
        )

    # AI leak in image caption or cta_label rejected on create & update
    with pytest.raises(ValidationError, match="AI/model/prompt"):
        DeskPostCreate(
            kind="poster",
            images=[{"data": VALID_PNG_DATA_URI, "caption": "AI-generated diagram"}],
        )
    with pytest.raises(ValidationError, match="AI/model/prompt"):
        DeskPostUpdate(images=[{"data": VALID_PNG_DATA_URI, "caption": "Solved by ChatGPT"}])

    with pytest.raises(ValidationError, match="AI/model/prompt"):
        DeskPostCreate(title="Practice", cta_label="Open AI-powered drill", cta_path="/practice")
    with pytest.raises(ValidationError, match="AI/model/prompt"):
        DeskPostUpdate(cta_label="Generated by OpenAI")


@pytest.mark.parametrize(
    "bad_cta_path",
    [
        "//evil.com",
        "//evil.com/phish",
        "/\\evil.com",
        "javascript:alert(1)",
        "JAVASCRIPT:void(0)",
        "https://evil.com/practice",
        "practice/polity",
        "/practice with space",
        "/practice\nInjected: 1",
        "/" + ("a" * 300),
    ],
)
def test_desk_post_cta_path_rejects_unsafe_paths(bad_cta_path: str):
    with pytest.raises(ValidationError):
        DeskPostCreate(title="Drill", cta_label="Start", cta_path=bad_cta_path)
    with pytest.raises(ValidationError):
        DeskPostUpdate(cta_path=bad_cta_path)


@pytest.mark.parametrize(
    "good_cta_path",
    [
        "",
        "/practice",
        "/exams/mpsc-prelims?tab=mocks#section-2",
        "/atlas/mizoram",
    ],
)
def test_desk_post_cta_path_accepts_internal_paths(good_cta_path: str):
    post = DeskPostCreate(title="Drill", cta_label="Open Drill", cta_path=good_cta_path)
    assert post.cta_path == good_cta_path


# ---------------------------------------------------------------------------
# 5. Desk v2 E2E tests: drafts/scheduled, reply_to, search, bookmarks, views, comments
# ---------------------------------------------------------------------------


def test_desk_v2_drafts_scheduled_admin_list_and_reply_to(client, actor, database):
    conn = database[1]
    _ensure_desk_v2_schema(conn)
    conn.execute("DELETE FROM desk_broadcast_posts")

    owner_headers = actor("owner")
    now = datetime.now(timezone.utc)
    future_iso = (now + timedelta(hours=2)).isoformat()
    past_iso = (now - timedelta(minutes=10)).isoformat()

    # 1. Live published post with multi-image + CTA
    live_resp = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "poster",
            "tag": "Mizoram History",
            "title": "Lushai Hills 1898 Charter",
            "body": "Key milestone: North and South Lushai Hills merged under Assam administration in 1898. " + ("x" * 100),
            "images": [
                {"data": VALID_PNG_DATA_URI, "caption": "Timeline overview"},
                {"data": VALID_WEBP_DATA_URI, "caption": "District boundary map"},
            ],
            "cta_label": "Open History Practice",
            "cta_path": "/practice?subject=mizoram-history",
            "published": True,
            "publish_at": past_iso,
        },
    )
    assert live_resp.status_code == 200, live_resp.text
    live_post = live_resp.json()
    live_id = live_post["id"]
    assert len(live_post["images"]) == 2
    assert live_post["image_data"] == VALID_PNG_DATA_URI
    assert live_post["image_caption"] == "Timeline overview"
    assert live_post["cta_label"] == "Open History Practice"
    assert live_post["cta_path"] == "/practice?subject=mizoram-history"
    assert live_post["view_count"] == 0
    assert live_post["comment_count"] == 0
    assert live_post["is_saved"] is False
    assert live_post["allow_comments"] is False

    # 2. Follow-up post quoting the live post via reply_to_id
    followup_resp = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "note",
            "tag": "Mizoram History",
            "title": "Follow-up: 1952 District Council",
            "body": "Following the 1898 merger, the Lushai Hills Autonomous District Council began in 1952.",
            "reply_to_id": live_id,
            "published": True,
        },
    )
    assert followup_resp.status_code == 200, followup_resp.text
    followup = followup_resp.json()
    followup_id = followup["id"]
    assert followup["reply_to_id"] == live_id
    assert followup["reply_to"] is not None
    assert followup["reply_to"]["id"] == live_id
    assert followup["reply_to"]["poster_name"] == "Finna Desk"
    assert followup["reply_to"]["title"] == "Lushai Hills 1898 Charter"
    assert len(followup["reply_to"]["snippet"]) == 120
    assert followup["reply_to"]["has_image"] is True

    # Self-reply rejected on PATCH; invalid reply_to_id rejected on POST
    self_reply = client.patch(
        f"/api/admin/desk-feed/{live_id}",
        headers=owner_headers,
        json={"reply_to_id": live_id},
    )
    assert self_reply.status_code == 422

    bad_reply = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={"title": "Orphan reply", "reply_to_id": "post_does_not_exist"},
    )
    assert bad_reply.status_code == 422

    # 3. Draft post (published=False)
    draft_resp = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "note",
            "tag": "Economy",
            "title": "Draft Budget Brief",
            "body": "Unpublished internal draft for Mizoram State Budget.",
            "published": False,
        },
    )
    assert draft_resp.status_code == 200, draft_resp.text
    draft_id = draft_resp.json()["id"]

    # 4. Scheduled future post (published=True, publish_at in the future)
    sched_resp = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "news",
            "tag": "Exam Alert",
            "title": "Scheduled MPSC Evening Brief",
            "body": "Goes live in two hours.",
            "published": True,
            "publish_at": future_iso,
        },
    )
    assert sched_resp.status_code == 200, sched_resp.text
    sched_id = sched_resp.json()["id"]

    # Admin list returns all 4 posts with accurate status counts and filters
    admin_all = client.get("/api/admin/desk-feed", headers=owner_headers)
    assert admin_all.status_code == 200, admin_all.text
    adata = admin_all.json()
    assert adata["total"] == 4
    assert adata["counts"] == {"all": 4, "published": 2, "scheduled": 1, "draft": 1}

    admin_pub = client.get("/api/admin/desk-feed?status=published", headers=owner_headers)
    assert admin_pub.status_code == 200
    assert {item["id"] for item in admin_pub.json()["items"]} == {live_id, followup_id}

    admin_sched = client.get("/api/admin/desk-feed?status=scheduled", headers=owner_headers)
    assert admin_sched.status_code == 200
    assert [item["id"] for item in admin_sched.json()["items"]] == [sched_id]

    admin_draft = client.get("/api/admin/desk-feed?status=draft", headers=owner_headers)
    assert admin_draft.status_code == 200
    assert [item["id"] for item in admin_draft.json()["items"]] == [draft_id]

    admin_search = client.get("/api/admin/desk-feed?q=Budget", headers=owner_headers)
    assert admin_search.status_code == 200
    assert [item["id"] for item in admin_search.json()["items"]] == [draft_id]

    # Public GET /api/desk-feed hides draft AND future scheduled posts
    client.cookies.clear()
    pub_feed = client.get("/api/desk-feed")
    assert pub_feed.status_code == 200, pub_feed.text
    pub_items = pub_feed.json()["items"]
    assert pub_feed.json()["total"] == 2
    assert {i["id"] for i in pub_items} == {live_id, followup_id}

    # Verify reply_to hydrated on public feed too
    pub_followup = next(i for i in pub_items if i["id"] == followup_id)
    assert pub_followup["reply_to"]["id"] == live_id
    assert pub_followup["reply_to"]["has_image"] is True

    # Single-post deep link ?post_id=... works for live post, hides draft & scheduled
    deep_live = client.get(f"/api/desk-feed?post_id={live_id}")
    assert deep_live.status_code == 200
    assert [i["id"] for i in deep_live.json()["items"]] == [live_id]

    deep_draft = client.get(f"/api/desk-feed?post_id={draft_id}")
    assert deep_draft.status_code == 200
    assert deep_draft.json()["items"] == []

    deep_sched = client.get(f"/api/desk-feed?post_id={sched_id}")
    assert deep_sched.status_code == 200
    assert deep_sched.json()["items"] == []

    # Draft & future scheduled posts cannot be viewed or bookmarked publicly
    assert client.post(f"/api/desk-feed/{draft_id}/view").status_code == 404
    assert client.post(f"/api/desk-feed/{sched_id}/view").status_code == 404
    assert client.post(f"/api/desk-feed/{sched_id}/bookmark").status_code == 404

    # Learner cannot access GET /api/admin/desk-feed
    learner_headers = actor("author")
    assert client.get("/api/admin/desk-feed", headers=learner_headers).status_code == 403


def test_desk_v2_search_bookmarks_views_and_comments_e2e(client, actor, database):
    from test_mobile_companion import connect

    conn = database[1]
    _ensure_desk_v2_schema(conn)
    conn.execute("DELETE FROM desk_broadcast_posts")
    conn.execute("UPDATE users SET name = 'Lalthanpuii Ralte' WHERE id = 'author'")
    conn.execute("UPDATE users SET name = 'Desk Lead' WHERE id = 'owner'")

    owner_headers = actor("owner")

    # Post 1: comments closed (allow_comments=False)
    p1_resp = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "tip",
            "tag": "Polity",
            "title": "100% Article 371G Checklist",
            "body": "Memorize special provisions for Mizoram under Article 371G.",
            "credit_text": "Mizoram Gazettes",
            "allow_comments": False,
        },
    )
    assert p1_resp.status_code == 200, p1_resp.text
    p1_id = p1_resp.json()["id"]

    # Post 2: comments open (allow_comments=True)
    p2_resp = client.post(
        "/api/admin/desk-feed",
        headers=owner_headers,
        json={
            "kind": "note",
            "tag": "Geography",
            "title": "Tlawng River Basin",
            "body": "Longest river in Mizoram flowing northward into Barak.",
            "allow_comments": True,
        },
    )
    assert p2_resp.status_code == 200, p2_resp.text
    p2_id = p2_resp.json()["id"]

    # Channel search q across fields (including escaped '%' literal)
    client.cookies.clear()
    q_match = client.get("/api/desk-feed?q=Tlawng")
    assert q_match.status_code == 200
    assert [i["id"] for i in q_match.json()["items"]] == [p2_id]

    q_credit = client.get("/api/desk-feed?q=Gazettes")
    assert q_credit.status_code == 200
    assert [i["id"] for i in q_credit.json()["items"]] == [p1_id]

    q_pct = client.get("/api/desk-feed?q=100%25")
    assert q_pct.status_code == 200
    assert [i["id"] for i in q_pct.json()["items"]] == [p1_id]

    # View counter increments cleanly
    v1 = client.post(f"/api/desk-feed/{p1_id}/view")
    assert v1.status_code == 200, v1.text
    assert v1.json() == {"post_id": p1_id, "view_count": 1}

    v2 = client.post(f"/api/desk-feed/{p1_id}/view")
    assert v2.status_code == 200
    assert v2.json() == {"post_id": p1_id, "view_count": 2}

    # Bookmark toggle + saved_only filter with device header
    dev_a = {"x-device-id": "device-bookmark-aaa"}
    dev_b = {"x-device-id": "device-bookmark-bbb"}

    bm_on = client.post(f"/api/desk-feed/{p1_id}/bookmark", headers=dev_a)
    assert bm_on.status_code == 200, bm_on.text
    assert bm_on.json() == {"post_id": p1_id, "is_saved": True}

    saved_a = client.get("/api/desk-feed?saved_only=true", headers=dev_a)
    assert saved_a.status_code == 200
    assert [i["id"] for i in saved_a.json()["items"]] == [p1_id]
    assert saved_a.json()["items"][0]["is_saved"] is True
    assert saved_a.json()["items"][0]["view_count"] == 2

    # Different device sees empty saved_only list
    saved_b = client.get("/api/desk-feed?saved_only=true", headers=dev_b)
    assert saved_b.status_code == 200
    assert saved_b.json()["items"] == []

    # Toggle bookmark off
    bm_off = client.post(f"/api/desk-feed/{p1_id}/bookmark", headers=dev_a)
    assert bm_off.status_code == 200
    assert bm_off.json() == {"post_id": p1_id, "is_saved": False}

    saved_a_after = client.get("/api/desk-feed?saved_only=true", headers=dev_a)
    assert saved_a_after.json()["items"] == []

    # Comments: guest gets 401
    guest_cmt = client.post(
        f"/api/desk-feed/{p2_id}/comments",
        json={"body": "Can guests comment?"},
    )
    assert guest_cmt.status_code == 401

    # Comments: learner blocked (403) when allow_comments=False
    author_headers = actor("author")
    closed_cmt = client.post(
        f"/api/desk-feed/{p1_id}/comments",
        headers=author_headers,
        json={"body": "Trying to comment on closed post"},
    )
    assert closed_cmt.status_code == 403
    assert "closed" in closed_cmt.json()["detail"].lower()

    # Comments: learner allowed when allow_comments=True, auto-fills author_name
    open_cmt = client.post(
        f"/api/desk-feed/{p2_id}/comments",
        headers=author_headers,
        json={"body": "Does Tlawng also flow past Aizawl?"},
    )
    assert open_cmt.status_code == 200, open_cmt.text
    c_learner = open_cmt.json()
    assert c_learner["id"].startswith("cmt_")
    assert c_learner["post_id"] == p2_id
    assert c_learner["author_name"] == "Lalthanpuii Ralte"
    assert c_learner["is_staff"] is False
    assert c_learner["body"] == "Does Tlawng also flow past Aizawl?"

    # Comments: staff allowed even when allow_comments=False, AND AI-leak guardrail enforced for staff
    owner_headers = actor("owner")
    staff_ai_cmt = client.post(
        f"/api/desk-feed/{p1_id}/comments",
        headers=owner_headers,
        json={"body": "This AI-generated note explains 371G."},
    )
    assert staff_ai_cmt.status_code == 422

    staff_closed_cmt = client.post(
        f"/api/desk-feed/{p1_id}/comments",
        headers=owner_headers,
        json={"body": "Correction: also revise the 53rd Amendment year (1986)."},
    )
    assert staff_closed_cmt.status_code == 200, staff_closed_cmt.text
    c_staff = staff_closed_cmt.json()
    assert c_staff["is_staff"] is True
    assert c_staff["author_name"] == "Desk Lead"

    # Mobile bearer token: allowed for bookmark, view, GET comments, POST comments; blocked on admin routes
    mobile_headers, _ = connect(client, actor, "author")
    client.cookies.clear()

    assert client.post(f"/api/desk-feed/{p2_id}/bookmark", headers=mobile_headers).status_code == 200
    assert client.post(f"/api/desk-feed/{p2_id}/view", headers=mobile_headers).status_code == 200
    m_cmt = client.post(
        f"/api/desk-feed/{p2_id}/comments",
        headers=mobile_headers,
        json={"body": "Thanks for the river note!"},
    )
    assert m_cmt.status_code == 200, m_cmt.text
    m_cmt_id = m_cmt.json()["id"]

    m_list = client.get(f"/api/desk-feed/{p2_id}/comments", headers=mobile_headers)
    assert m_list.status_code == 200, m_list.text
    assert m_list.json()["total"] == 2
    assert [c["id"] for c in m_list.json()["items"]] == [c_learner["id"], m_cmt_id]

    # Mobile blocked on admin list & comment delete
    assert client.get("/api/admin/desk-feed", headers=mobile_headers).status_code == 403
    assert client.delete(f"/api/admin/desk-feed/comments/{m_cmt_id}", headers=mobile_headers).status_code == 403

    # Feed reflects comment_count accurately
    feed_check = client.get(f"/api/desk-feed?post_id={p2_id}", headers=mobile_headers)
    assert feed_check.status_code == 200
    assert feed_check.json()["items"][0]["comment_count"] == 2
    assert feed_check.json()["items"][0]["is_saved"] is True

    # Staff deletes comment; non-staff gets 403
    learner_headers = actor("author")
    assert client.delete(f"/api/admin/desk-feed/comments/{m_cmt_id}", headers=learner_headers).status_code == 403

    owner_headers = actor("owner")
    del_cmt = client.delete(f"/api/admin/desk-feed/comments/{m_cmt_id}", headers=owner_headers)
    assert del_cmt.status_code == 200, del_cmt.text
    assert del_cmt.json() == {"deleted": True, "id": m_cmt_id}

    # Deleting again returns 404
    assert client.delete(f"/api/admin/desk-feed/comments/{m_cmt_id}", headers=owner_headers).status_code == 404
