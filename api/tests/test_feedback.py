"""Unit & integration tests for the Learner Feedback & Support Tickets API."""
from __future__ import annotations

import base64
import re
import pytest
from pydantic import ValidationError

from app.routers.feedback import (
    FeedbackAdminUpdate,
    FeedbackCreate,
    reset_feedback_rate_limits,
)
from app.services.mobile_identity import allowed

VALID_PNG_DATA_URI = (
    "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")
)
VALID_WEBP_DATA_URI = (
    "data:image/webp;base64," + base64.b64encode(b"RIFF\x00\x00\x00\x00WEBP").decode("ascii")
)
REF_CODE_RE = re.compile(r"^FIN-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$")


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    reset_feedback_rate_limits()
    yield
    reset_feedback_rate_limits()


# ---------------------------------------------------------------------------
# 1. Pydantic payload validation tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "category",
    [
        "bug",
        "question_error",
        "complaint",
        "feature",
        "content_request",
        "account_billing",
        "other",
    ],
)
def test_feedback_create_accepts_all_valid_categories(category: str):
    item = FeedbackCreate(
        category=category,
        subject="Valid subject",
        message="This is a valid learner feedback message with enough detail.",
    )
    assert item.category == category
    assert item.severity == "normal"
    assert item.platform == "web"


def test_feedback_create_rejects_invalid_enums_and_extra_fields():
    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="unknown_category",
            subject="Valid subject",
            message="This is a valid learner feedback message.",
        )

    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="bug",
            severity="critical",
            subject="Valid subject",
            message="This is a valid learner feedback message.",
        )

    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="bug",
            platform="windows_desktop",
            subject="Valid subject",
            message="This is a valid learner feedback message.",
        )

    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="bug",
            subject="Valid subject",
            message="This is a valid learner feedback message.",
            extra_field="not allowed",
        )


def test_feedback_create_length_constraints():
    # Subject too short (< 3 chars after stripping)
    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="bug",
            subject="  hi  ",
            message="This message is definitely longer than ten characters.",
        )

    # Message too short (< 10 chars after stripping)
    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="bug",
            subject="Short body",
            message="   too short ",
        )

    # Subject > 180 chars
    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="feature",
            subject="s" * 181,
            message="This message is definitely longer than ten characters.",
        )

    # Message > 4000 chars
    with pytest.raises(ValidationError):
        FeedbackCreate(
            category="feature",
            subject="Long body test",
            message="m" * 4001,
        )


@pytest.mark.parametrize(
    "bad_email",
    [
        "not-an-email",
        "missingdomain@",
        "@nodomain.com",
        "nodot@localhost",
        "has space@example.com",
        "user@.example.com",
        "user@example.com.",
    ],
)
def test_feedback_create_rejects_invalid_contact_email(bad_email: str):
    with pytest.raises(ValidationError, match="valid email"):
        FeedbackCreate(
            category="complaint",
            subject="Contact issue",
            message="Please check my account email handling on the feedback form.",
            contact_email=bad_email,
        )


@pytest.mark.parametrize(
    "good_email",
    [
        "",
        "learner@example.com",
        "mpsc.aspirant+2026@mizoram.edu.in",
    ],
)
def test_feedback_create_accepts_valid_contact_email(good_email: str):
    item = FeedbackCreate(
        category="feature",
        subject="Email test",
        message="This feedback includes a valid optional contact email.",
        contact_email=good_email,
    )
    assert item.contact_email == good_email


def test_feedback_create_screenshot_validation():
    ok = FeedbackCreate(
        category="bug",
        subject="Layout overlap",
        message="The timer overlaps the header on narrow Android screens.",
        screenshot_data=VALID_WEBP_DATA_URI,
    )
    assert ok.screenshot_data == VALID_WEBP_DATA_URI

    empty = FeedbackCreate(
        category="bug",
        subject="No screenshot",
        message="Empty string screenshot should normalize cleanly to None.",
        screenshot_data="",
    )
    assert empty.screenshot_data is None

    with pytest.raises(ValidationError, match="WebP, JPEG, or PNG"):
        FeedbackCreate(
            category="bug",
            subject="Bad SVG",
            message="SVG screenshots must never be accepted by the feedback API.",
            screenshot_data="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        )

    with pytest.raises(ValidationError, match="WebP, JPEG, or PNG"):
        FeedbackCreate(
            category="bug",
            subject="Remote URL",
            message="Remote image URLs must be rejected by screenshot validation.",
            screenshot_data="https://example.com/screen.png",
        )

    with pytest.raises(ValidationError, match="maximum allowed size"):
        FeedbackCreate(
            category="bug",
            subject="Too large",
            message="Oversized base64 payloads above 900,000 chars must be rejected.",
            screenshot_data="data:image/jpeg;base64," + ("A" * 900_000),
        )


@pytest.mark.parametrize(
    "bad_reply",
    [
        "As an AI, I have logged this issue for our team.",
        "This AI-generated reply confirms we fixed the question key.",
        "Reviewed using ChatGPT and updated in the question bank.",
        "Generated by Gemini-2.5-flash from the syllabus reference.",
    ],
)
def test_feedback_admin_update_blocks_ai_leak_in_reply(bad_reply: str):
    with pytest.raises(ValidationError, match="AI/model/prompt"):
        FeedbackAdminUpdate(admin_reply=bad_reply)


def test_feedback_admin_update_allows_human_reply_and_exam_topics():
    upd = FeedbackAdminUpdate(
        status="resolved",
        admin_reply=(
            "Thanks for flagging this! We verified Article 371G and the Science & Tech "
            "question on Artificial Intelligence against the official MPSC answer key."
        ),
        admin_notes="Internal: fixed answer_index on cq_test after checking official key.",
    )
    assert upd.status == "resolved"
    assert "Artificial Intelligence" in (upd.admin_reply or "")


# ---------------------------------------------------------------------------
# 2. MobileBoundary allowlist tests
# ---------------------------------------------------------------------------


def test_mobile_boundary_allowlist_for_feedback():
    assert allowed("POST", "/api/feedback") is True
    assert allowed("GET", "/api/feedback/mine") is True
    assert allowed("HEAD", "/api/feedback/mine") is True

    # Admin and non-learner paths MUST remain strictly blocked
    assert allowed("GET", "/api/admin/feedback") is False
    assert allowed("PATCH", "/api/admin/feedback/fb_1234567890abcdef") is False
    assert allowed("DELETE", "/api/admin/feedback/fb_1234567890abcdef") is False
    assert allowed("POST", "/api/admin/feedback") is False
    assert allowed("GET", "/api/feedback") is False
    assert allowed("DELETE", "/api/feedback/fb_1234567890abcdef") is False


# ---------------------------------------------------------------------------
# 3. End-to-end API tests (guest, signed-in, isolation, admin workflow, mobile)
# ---------------------------------------------------------------------------


def test_feedback_guest_and_signed_in_isolation_and_privacy(client, actor, database):
    conn = database[1]
    conn.execute("DELETE FROM learner_feedback_tickets")

    # Anonymous caller with neither session nor x-device-id gets empty list and creates no users
    client.cookies.clear()
    users_before = conn.execute("SELECT count(*) FROM users").fetchone()[0]
    empty_mine = client.get("/api/feedback/mine")
    assert empty_mine.status_code == 200, empty_mine.text
    assert empty_mine.json() == {"items": [], "total": 0}
    assert conn.execute("SELECT count(*) FROM users").fetchone()[0] == users_before

    # Guest submission with x-device-id + screenshot
    guest_headers = {"x-device-id": "guest-device-alpha-001"}
    guest_res = client.post(
        "/api/feedback",
        headers=guest_headers,
        json={
            "category": "question_error",
            "severity": "urgent",
            "subject": "Wrong answer key in Prelims 2020 Q12",
            "message": "Option B should be marked correct according to the final MPSC key.",
            "page_url": "/questions/cq_test",
            "platform": "web",
            "contact_name": "Lala",
            "contact_email": "lala@example.com",
            "screenshot_data": VALID_PNG_DATA_URI,
        },
    )
    assert guest_res.status_code == 200, guest_res.text
    guest_ticket = guest_res.json()
    assert guest_ticket["id"].startswith("fb_")
    assert REF_CODE_RE.match(guest_ticket["reference_code"])
    assert guest_ticket["status"] == "open"
    assert guest_ticket["has_screenshot"] is True
    assert "screenshot_data" not in guest_ticket
    assert "admin_notes" not in guest_ticket
    assert guest_ticket["admin_reply"] == ""
    # No phantom guest user rows created
    assert conn.execute("SELECT count(*) FROM users").fetchone()[0] == users_before

    # Same guest device sees its own ticket
    guest_mine = client.get("/api/feedback/mine", headers=guest_headers)
    assert guest_mine.status_code == 200
    assert guest_mine.json()["total"] == 1
    assert guest_mine.json()["items"][0]["id"] == guest_ticket["id"]
    assert "admin_notes" not in guest_mine.json()["items"][0]
    assert "screenshot_data" not in guest_mine.json()["items"][0]

    # Different guest device cannot see guest A's ticket
    other_guest_mine = client.get(
        "/api/feedback/mine",
        headers={"x-device-id": "guest-device-beta-999"},
    )
    assert other_guest_mine.status_code == 200
    assert other_guest_mine.json() == {"items": [], "total": 0}

    # Signed-in web learner submits without contact_name/contact_email -> auto-populated from users
    author_headers = actor("author")
    conn.execute("UPDATE users SET name = 'Author Display' WHERE id = 'author'")
    signed_res = client.post(
        "/api/feedback",
        headers={**author_headers, "x-device-id": "shared-device-12345"},
        json={
            "category": "feature",
            "subject": "Offline bookmarks export",
            "message": "Would love a printable revision sheet for my bookmarked questions.",
            "platform": "web",
        },
    )
    assert signed_res.status_code == 200, signed_res.text
    signed_ticket = signed_res.json()
    assert signed_ticket["has_screenshot"] is False
    assert "admin_notes" not in signed_ticket

    # Verify DB populated contact_name & contact_email from users
    db_row = conn.execute(
        "SELECT user_id, contact_name, contact_email FROM learner_feedback_tickets WHERE id = %s",
        (signed_ticket["id"],),
    ).fetchone()
    assert db_row[0] == "author"
    assert db_row[1] == "Author Display"
    assert db_row[2] == "author@example.test"

    # Author sees their own ticket
    author_mine = client.get("/api/feedback/mine")
    assert author_mine.status_code == 200
    assert author_mine.json()["total"] == 1
    assert author_mine.json()["items"][0]["id"] == signed_ticket["id"]

    # Another signed-in user (even on the same shared x-device-id!) cannot read author's ticket
    actor("outsider")
    outsider_mine = client.get(
        "/api/feedback/mine",
        headers={"x-device-id": "shared-device-12345"},
    )
    assert outsider_mine.status_code == 200
    assert outsider_mine.json() == {"items": [], "total": 0}


def test_feedback_admin_workflow_mobile_and_delete(client, actor, database):
    from test_mobile_companion import connect

    conn = database[1]
    conn.execute("DELETE FROM learner_feedback_tickets")

    # Mobile learner submits a ticket via mobile bearer credential
    mobile_headers, _ = connect(client, actor, "author")
    client.cookies.clear()

    m_create = client.post(
        "/api/feedback",
        headers=mobile_headers,
        json={
            "category": "bug",
            "severity": "normal",
            "subject": "App dark mode contrast",
            "message": "The submit button text is faint on Android dark theme.",
            "platform": "android_app",
            "app_version": "1.2.0",
            "screenshot_data": VALID_PNG_DATA_URI,
        },
    )
    assert m_create.status_code == 200, m_create.text
    ticket_id = m_create.json()["id"]
    ref_code = m_create.json()["reference_code"]

    # Mobile learner can read GET /api/feedback/mine
    m_mine = client.get("/api/feedback/mine", headers=mobile_headers)
    assert m_mine.status_code == 200, m_mine.text
    assert m_mine.json()["total"] == 1
    assert m_mine.json()["items"][0]["id"] == ticket_id
    assert m_mine.json()["items"][0]["has_screenshot"] is True

    # Mobile bearer is strictly blocked from admin endpoints (403)
    assert client.get("/api/admin/feedback", headers=mobile_headers).status_code == 403
    assert (
        client.patch(
            f"/api/admin/feedback/{ticket_id}",
            headers=mobile_headers,
            json={"status": "resolved"},
        ).status_code
        == 403
    )
    assert (
        client.delete(f"/api/admin/feedback/{ticket_id}", headers=mobile_headers).status_code
        == 403
    )

    # Non-staff web user gets 403 on all admin endpoints
    non_staff_headers = actor("outsider")
    assert client.get("/api/admin/feedback", headers=non_staff_headers).status_code == 403
    assert (
        client.patch(
            f"/api/admin/feedback/{ticket_id}",
            headers=non_staff_headers,
            json={"status": "in_review"},
        ).status_code
        == 403
    )
    assert (
        client.delete(f"/api/admin/feedback/{ticket_id}", headers=non_staff_headers).status_code
        == 403
    )

    # Create a second ticket as guest to test filters and status counts
    client.cookies.clear()
    second_res = client.post(
        "/api/feedback",
        headers={"x-device-id": "device-second-ticket-1"},
        json={
            "category": "account_billing",
            "severity": "low",
            "subject": "Receipt question",
            "message": "Where can I download my Pro plan payment invoice?",
            "platform": "web",
        },
    )
    assert second_res.status_code == 200
    second_id = second_res.json()["id"]

    # Staff lists tickets, searches by reference_code, and verifies counts
    owner_headers = actor("owner")
    admin_list = client.get("/api/admin/feedback", headers=owner_headers)
    assert admin_list.status_code == 200, admin_list.text
    body = admin_list.json()
    assert body["total"] == 2
    assert body["has_more"] is False
    assert body["counts"] == {
        "open": 2,
        "in_review": 0,
        "resolved": 0,
        "closed": 0,
        "all": 2,
    }

    search_list = client.get(
        f"/api/admin/feedback?category=bug&q={ref_code}",
        headers=owner_headers,
    )
    assert search_list.status_code == 200
    assert search_list.json()["total"] == 1
    found = search_list.json()["items"][0]
    assert found["id"] == ticket_id
    assert found["screenshot_data"] == VALID_PNG_DATA_URI
    assert found["user_id"] == "author"
    assert found["app_version"] == "1.2.0"

    # Empty patch rejected with 422
    empty_patch = client.patch(
        f"/api/admin/feedback/{ticket_id}",
        headers=owner_headers,
        json={},
    )
    assert empty_patch.status_code == 422

    # AI leak in admin_reply rejected with 422
    ai_patch = client.patch(
        f"/api/admin/feedback/{ticket_id}",
        headers=owner_headers,
        json={
            "status": "resolved",
            "admin_reply": "This AI-generated reply confirms we fixed the contrast.",
        },
    )
    assert ai_patch.status_code == 422

    # Valid resolve patch sets resolved_by + resolved_at, saves reply + internal notes
    resolved_patch = client.patch(
        f"/api/admin/feedback/{ticket_id}",
        headers=owner_headers,
        json={
            "status": "resolved",
            "admin_reply": "Fixed the dark-mode button contrast in v1.2.1. Thanks for reporting!",
            "admin_notes": "Internal note: adjusted primary button foreground token.",
        },
    )
    assert resolved_patch.status_code == 200, resolved_patch.text
    resolved_data = resolved_patch.json()
    assert resolved_data["status"] == "resolved"
    assert resolved_data["resolved_by"] == "owner"
    assert resolved_data["resolved_at"] is not None
    assert "v1.2.1" in resolved_data["admin_reply"]
    assert "Internal note" in resolved_data["admin_notes"]

    # Counts reflect 1 open + 1 resolved
    after_resolve = client.get("/api/admin/feedback?status=resolved", headers=owner_headers)
    assert after_resolve.status_code == 200
    assert after_resolve.json()["total"] == 1
    assert after_resolve.json()["counts"] == {
        "open": 1,
        "in_review": 0,
        "resolved": 1,
        "closed": 0,
        "all": 2,
    }

    # Learner sees admin_reply & resolved status, NEVER sees admin_notes
    client.cookies.clear()
    learner_after = client.get("/api/feedback/mine", headers=mobile_headers)
    assert learner_after.status_code == 200
    learner_item = learner_after.json()["items"][0]
    assert learner_item["status"] == "resolved"
    assert "v1.2.1" in learner_item["admin_reply"]
    assert learner_item["resolved_at"] is not None
    assert "admin_notes" not in learner_item

    # Reopening clears resolved_by & resolved_at
    owner_headers = actor("owner")
    reopen = client.patch(
        f"/api/admin/feedback/{ticket_id}",
        headers=owner_headers,
        json={"status": "in_review"},
    )
    assert reopen.status_code == 200, reopen.text
    assert reopen.json()["status"] == "in_review"
    assert reopen.json()["resolved_at"] is None
    assert reopen.json()["resolved_by"] is None

    # Unknown ticket returns 404 on PATCH & DELETE
    assert (
        client.patch(
            "/api/admin/feedback/fb_doesnotexist",
            headers=owner_headers,
            json={"status": "closed"},
        ).status_code
        == 404
    )
    assert (
        client.delete("/api/admin/feedback/fb_doesnotexist", headers=owner_headers).status_code
        == 404
    )

    # Delete both tickets cleanly
    del_resp = client.delete(f"/api/admin/feedback/{ticket_id}", headers=owner_headers)
    assert del_resp.status_code == 200, del_resp.text
    assert del_resp.json() == {"deleted": True, "id": ticket_id}
    assert client.delete(f"/api/admin/feedback/{ticket_id}", headers=owner_headers).status_code == 404
    assert client.delete(f"/api/admin/feedback/{second_id}", headers=owner_headers).status_code == 200


def test_feedback_submit_rate_limit(client, database):
    conn = database[1]
    conn.execute("DELETE FROM learner_feedback_tickets")
    client.cookies.clear()

    payload = {
        "category": "other",
        "subject": "Rate limit check",
        "message": "Testing the bounded per-IP submission rate limit on POST /api/feedback.",
    }
    for _ in range(15):
        resp = client.post("/api/feedback", json=payload)
        assert resp.status_code == 200, resp.text

    blocked = client.post("/api/feedback", json=payload)
    assert blocked.status_code == 429
    assert (
        blocked.json()["detail"]
        == "Too many feedback submissions. Please try again in a few minutes."
    )
    assert int(blocked.headers["Retry-After"]) >= 1
