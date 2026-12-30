"""Tests for mobile app (Expo/React Native & Capacitor) analytics ingestion."""
from app.routers.web_analytics import _extract_exam_id, _parse_ua
from app.services.mobile_identity import allowed


def test_mobile_identity_allows_analytics_collect_only():
    assert allowed("POST", "/api/analytics/collect")
    assert not allowed("GET", "/api/analytics/collect")
    assert not allowed("GET", "/api/admin/analytics")
    assert not allowed("GET", "/api/admin/analytics/users")


def test_parse_ua_classifies_native_mobile_apps_cleanly():
    assert _parse_ua("okhttp/4.12.0", 412, "android_app") == (
        "android_app",
        "mobile",
        "Android",
        "Finna App",
    )
    assert _parse_ua("okhttp/4.12.0", 1280, "android_app") == (
        "android_app",
        "tablet",
        "Android",
        "Finna App",
    )
    assert _parse_ua("Finna/1 CFNetwork/1496.0.7 Darwin/23.5.0", 393, "ios_app") == (
        "ios_app",
        "mobile",
        "iOS",
        "Finna App",
    )
    # Capacitor WebView still keeps Chrome browser attribution
    cap_ua = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.0.0 Mobile Safari/537.36"
    assert _parse_ua(cap_ua, 412, "android_app") == (
        "android_app",
        "mobile",
        "Android",
        "Chrome",
    )


def test_extract_exam_id_handles_web_and_mobile_routes():
    assert _extract_exam_id("/exams/udc") == "udc"
    assert _extract_exam_id("/exam/udc") == "udc"
    assert _extract_exam_id("/subjects/mizo") == "mizo"
    assert _extract_exam_id("/subject/mizo") == "mizo"
    assert _extract_exam_id("/library") is None


def test_collect_analytics_accepts_anonymous_and_signed_in_mobile_beacons(client, actor, database):
    from test_mobile_companion import connect

    conn = database[1]
    users_before = conn.execute("SELECT count(*) FROM users").fetchone()[0]

    # 1. Anonymous Expo/Android beacon: accepted without creating a phantom guest user row
    anon_resp = client.post(
        "/api/analytics/collect",
        json={
            "event_type": "pageview",
            "session_id": "mob-sess-anon-001",
            "path": "/exams/udc",
            "surface": "android_app",
            "viewport_w": 412,
        },
        headers={
            "User-Agent": "okhttp/4.12.0",
            "X-Device-Id": "mobile-device-uuid-0001",
        },
    )
    assert anon_resp.status_code == 204
    users_after_anon = conn.execute("SELECT count(*) FROM users").fetchone()[0]
    assert users_after_anon == users_before

    anon_row = conn.execute(
        """SELECT surface, device_type, os_name, browser_name, exam_id, is_authenticated, user_id
           FROM web_analytics_events
           WHERE session_id = 'mob-sess-anon-001'"""
    ).fetchone()
    assert anon_row == ("android_app", "mobile", "Android", "Finna App", "udc", False, None)

    # 2. Signed-in mobile bearer beacon: allowed by MobileBoundary and attributed to the learner
    mobile_headers, _ = connect(client, actor, "author")
    auth_resp = client.post(
        "/api/analytics/collect",
        json={
            "event_type": "engagement",
            "session_id": "mob-sess-auth-002",
            "path": "/exam/combined-prelims",
            "surface": "ios_app",
            "viewport_w": 393,
            "duration_ms": 12400,
        },
        headers={
            **mobile_headers,
            "User-Agent": "Finna/1 CFNetwork/1496 Darwin/23.5",
            "X-Device-Id": "mobile-device-uuid-0002",
        },
    )
    assert auth_resp.status_code == 204

    auth_row = conn.execute(
        """SELECT surface, device_type, os_name, browser_name, exam_id, is_authenticated, user_id, duration_ms
           FROM web_analytics_events
           WHERE session_id = 'mob-sess-auth-002'"""
    ).fetchone()
    assert auth_row == ("ios_app", "mobile", "iOS", "Finna App", "combined-prelims", True, "author", 12400)
