"""Unit & integration tests for mobile production release backend fixes (P0 + P1)."""
from __future__ import annotations

import inspect
import typing
from uuid import uuid4

from fastapi.params import Depends as DependsParam
from psycopg.types.json import Jsonb

from app.deps import require_account
from app.main import app
from app.routers import community_rooms, current_affairs, user_blocks, web_analytics
from app.services.mobile_identity import allowed
from app.services.review_identity import identity


def _depends_callables(fn) -> set:
    found = set()
    hints = typing.get_type_hints(fn, include_extras=True)
    for name, param in inspect.signature(fn).parameters.items():
        if isinstance(param.default, DependsParam) and param.default.dependency is not None:
            found.add(param.default.dependency)
        ann = hints.get(name, param.annotation)
        for meta in getattr(ann, "__metadata__", ()):
            if isinstance(meta, DependsParam) and meta.dependency is not None:
                found.add(meta.dependency)
    return found


def _iter_routes(routes):
    for r in routes:
        orig = getattr(r, "original_router", None)
        if orig is not None:
            yield from _iter_routes(orig.routes)
            continue
        nested = getattr(r, "routes", None)
        if nested is not None:
            yield from _iter_routes(nested)
        elif hasattr(r, "path") and hasattr(r, "methods"):
            yield r


# ---------------------------------------------------------------------------
# P0-1: user_blocks.py require_account string uid + safe display_name + UGC
# ---------------------------------------------------------------------------


def test_user_blocks_handlers_use_str_uid_and_no_pii_sql():
    src = inspect.getsource(user_blocks)
    assert "account.id" not in src
    assert "u.display_name" not in src
    assert "u.email" not in src
    assert "COALESCE(NULLIF(btrim(u.name), ''), u.handle, b.blocked_user_id)" in src

    for fn in (
        user_blocks.list_blocks,
        user_blocks.block_user,
        user_blocks.unblock_user,
        user_blocks.hide_content,
        user_blocks.unhide_content,
    ):
        assert require_account in _depends_callables(fn), fn.__name__


def test_user_blocks_and_community_ugc_enforcement(client, actor, database):
    from test_mobile_companion import connect

    conn = database[1]
    # Give outsider a real name and make sure email is never returned in display_name
    conn.execute("UPDATE users SET name = 'Lala Learner' WHERE id = 'outsider'")
    conn.execute("UPDATE users SET name = '   ' WHERE id = 'reviewer1'")

    mobile_headers, _ = connect(client, actor, "author")

    # Self-block rejected cleanly with 400 (never 500)
    self_resp = client.post(
        "/api/me/blocks",
        headers=mobile_headers,
        json={"blocked_user_id": "author"},
    )
    assert self_resp.status_code == 400

    # Block outsider and reviewer1
    r1 = client.post(
        "/api/me/blocks",
        headers=mobile_headers,
        json={"blocked_user_id": "outsider", "reason": "spam"},
    )
    assert r1.status_code == 200, r1.text
    assert r1.json() == {"blocked": True, "blocked_user_id": "outsider"}

    r2 = client.post(
        "/api/me/blocks",
        headers=mobile_headers,
        json={"blocked_user_id": "reviewer1"},
    )
    assert r2.status_code == 200, r2.text

    # Hide a specific thread
    h_resp = client.post(
        "/api/me/hidden-content",
        headers=mobile_headers,
        json={"target_type": "thread", "target_id": "999999"},
    )
    assert h_resp.status_code == 200, h_resp.text
    assert h_resp.json() == {"hidden": True, "target_type": "thread", "target_id": "999999"}

    # List blocks returns display_name from name/handle fallback and never leaks email
    listed = client.get("/api/me/blocks", headers=mobile_headers)
    assert listed.status_code == 200, listed.text
    data = listed.json()
    assert set(data["blocked_user_ids"]) >= {"outsider", "reviewer1"}
    by_uid = {u["user_id"]: u for u in data["blocked_users"]}
    assert by_uid["outsider"]["display_name"] == "Lala Learner"
    assert by_uid["reviewer1"]["display_name"] == "reviewer1"
    assert "@example.test" not in listed.text
    assert any(
        h["target_type"] == "thread" and h["target_id"] == "999999"
        for h in data["hidden_content"]
    )

    # Server-side UGC filtering in community_rooms /api/community/threads
    conn.execute(
        """INSERT INTO collections(id, title, kind, visibility, live_version)
           VALUES ('room_ugc_test', 'UGC Test Room', 'exam', 'public', 1)
           ON CONFLICT (id) DO NOTHING"""
    )
    p_blocked = conn.execute(
        """INSERT INTO posts(kind, author_id, body, room_id, intent, source_context)
           VALUES ('study', 'outsider', 'Post from blocked author should be filtered out', 'room_ugc_test', 'post', '{}'::jsonb)
           RETURNING id"""
    ).fetchone()[0]
    p_hidden = conn.execute(
        """INSERT INTO posts(kind, author_id, body, room_id, intent, source_context)
           VALUES ('study', 'reviewer2', 'Post explicitly hidden by viewer should be filtered out', 'room_ugc_test', 'post', '{}'::jsonb)
           RETURNING id"""
    ).fetchone()[0]
    p_visible = conn.execute(
        """INSERT INTO posts(kind, author_id, body, room_id, intent, source_context)
           VALUES ('study', 'reviewer2', 'Visible community post from unblocked learner', 'room_ugc_test', 'post', '{}'::jsonb)
           RETURNING id"""
    ).fetchone()[0]

    hide_post = client.post(
        "/api/me/hidden-content",
        headers=mobile_headers,
        json={"target_type": "thread", "target_id": str(p_hidden)},
    )
    assert hide_post.status_code == 200, hide_post.text

    threads_resp = client.get(
        "/api/community/threads?room=room_ugc_test",
        headers=mobile_headers,
    )
    assert threads_resp.status_code == 200, threads_resp.text
    returned_ids = {item["id"] for item in threads_resp.json()["items"]}
    assert p_blocked not in returned_ids
    assert p_hidden not in returned_ids
    assert p_visible in returned_ids

    # Unblock and unhide restore visibility cleanly
    assert client.delete("/api/me/blocks/outsider", headers=mobile_headers).status_code == 200
    assert client.delete("/api/me/blocks/reviewer1", headers=mobile_headers).status_code == 200
    assert (
        client.delete(
            f"/api/me/hidden-content/thread/{p_hidden}",
            headers=mobile_headers,
        ).status_code
        == 200
    )
    assert (
        client.delete(
            "/api/me/hidden-content/thread/999999",
            headers=mobile_headers,
        ).status_code
        == 200
    )

    threads_after = client.get(
        "/api/community/threads?room=room_ugc_test",
        headers=mobile_headers,
    )
    assert threads_after.status_code == 200
    after_ids = {item["id"] for item in threads_after.json()["items"]}
    assert {p_blocked, p_hidden, p_visible}.issubset(after_ids)

    # Confirm visible_sql explicitly references both UGC tables
    vsql = community_rooms.visible_sql()
    assert "user_blocks" in vsql
    assert "user_hidden_content" in vsql


# ---------------------------------------------------------------------------
# P0-2: POST /api/current-affairs/view uses require_account (not cookie-only)
# ---------------------------------------------------------------------------


def test_current_affairs_view_uses_require_account_not_cookie_identity():
    view_deps = _depends_callables(current_affairs.view)
    assert require_account in view_deps
    assert identity not in view_deps

    # Editorial / admin routes MUST keep cookie-only staff identity
    for fn in (
        current_affairs.manage,
        current_affairs.propose,
        current_affairs.decide,
        current_affairs.find_sources,
    ):
        assert identity in _depends_callables(fn), fn.__name__


def test_current_affairs_view_accepts_mobile_bearer_without_401(client, actor, database):
    from test_mobile_companion import connect

    conn = database[1]
    mobile_headers, _ = connect(client, actor, "author")
    client.cookies.clear()

    # Before revealing/attempting the question -> 403 (NOT 401!)
    r_before = client.post(
        "/api/current-affairs/view",
        headers=mobile_headers,
        json={"canonical_id": "cq_test"},
    )
    assert r_before.status_code == 403, r_before.text

    # After recording an attempt -> 200 with mobile bearer token
    conn.execute(
        "INSERT INTO attempts(user_id, canonical_id, correct, chosen_text, context) VALUES ('author', 'cq_test', true, 'B', 'practice')"
    )
    r_after = client.post(
        "/api/current-affairs/view",
        headers=mobile_headers,
        json={"canonical_id": "cq_test"},
    )
    assert r_after.status_code == 200, r_after.text
    assert "items" in r_after.json()


# ---------------------------------------------------------------------------
# P1-7: MobileBoundary tightened allowlist regexes
# ---------------------------------------------------------------------------


def test_mobile_boundary_tightened_allowlist(client, actor):
    from test_mobile_companion import connect

    # Blocked editorial / staff / cookie-only routes
    assert not allowed("GET", "/api/guides/admin")
    assert not allowed("GET", "/api/guides/admin/some-slug")
    assert not allowed("GET", "/api/current-affairs/sources")
    assert not allowed("GET", "/api/contributions/summary")

    # Allowed learner routes
    for path in (
        "/api/guides",
        "/api/guides/some-slug",
        "/api/guides/admin-tips",
        "/api/current-affairs/daily-brief",
        "/api/current-affairs/frontpage",
        "/api/vocabulary",
        "/api/me/blocks",
        "/api/me/garden",
        "/api/mobile/contributions/summary",
    ):
        assert allowed("GET", path), path

    # Live middleware enforcement with a real mobile bearer token
    mobile_headers, _ = connect(client, actor, "owner")
    client.cookies.clear()
    for blocked in (
        "/api/guides/admin",
        "/api/current-affairs/sources?q=mizoram",
        "/api/contributions/summary",
    ):
        resp = client.get(blocked, headers=mobile_headers)
        assert resp.status_code == 403, (blocked, resp.status_code, resp.text)


# ---------------------------------------------------------------------------
# P0-5: GET /api/me/garden accepts repeated subject= and comma subjects=
# ---------------------------------------------------------------------------


def test_garden_accepts_repeated_subject_and_comma_subjects(client, actor):
    from test_mobile_companion import connect

    mobile_headers, _ = connect(client, actor, "author")
    client.cookies.clear()

    r_repeated = client.get(
        "/api/me/garden?subject=english&subject=mizo",
        headers=mobile_headers,
    )
    assert r_repeated.status_code == 200, r_repeated.text
    assert [s["subject_id"] for s in r_repeated.json()["sections"]] == ["english", "mizo"]

    r_comma = client.get(
        "/api/me/garden?subjects=english,mizo",
        headers=mobile_headers,
    )
    assert r_comma.status_code == 200, r_comma.text
    assert [s["subject_id"] for s in r_comma.json()["sections"]] == ["english", "mizo"]

    # Neither parameter or empty/too many subjects -> 422
    assert client.get("/api/me/garden", headers=mobile_headers).status_code == 422
    assert client.get("/api/me/garden?subjects=,,,", headers=mobile_headers).status_code == 422
    too_many = ",".join(f"sub{i}" for i in range(13))
    assert (
        client.get(f"/api/me/garden?subjects={too_many}", headers=mobile_headers).status_code
        == 422
    )


# ---------------------------------------------------------------------------
# P1-8: GET /api/vocabulary public search endpoint
# ---------------------------------------------------------------------------


def test_vocabulary_search_endpoint_registered_and_validates(client, database):
    routes = {
        (tuple(sorted(r.methods or ())), r.path)
        for r in _iter_routes(app.routes)
    }
    assert any("GET" in methods and path == "/api/vocabulary" for methods, path in routes)

    conn = database[1]
    token = f"ephemeral{uuid4().hex[:6]}"
    conn.execute(
        """INSERT INTO vocab_dictionary_entries(
             word_key, headword, phonetic, part_of_speech, definitions, status
           ) VALUES (%s, %s, %s, %s, %s, 'ready')
           ON CONFLICT (word_key) DO NOTHING""",
        (
            token,
            token.capitalize(),
            "/ɪˈfɛmərəl/",
            "adjective",
            Jsonb([{"part_of_speech": "adjective", "definition": "Lasting for a very short time."}]),
        ),
    )

    client.cookies.clear()
    # Validation: limit <= 20 and >= 1
    assert client.get("/api/vocabulary?limit=21").status_code == 422
    assert client.get("/api/vocabulary?limit=0").status_code == 422

    # Public search returns matching dictionary entry
    resp = client.get(f"/api/vocabulary?q={token[:10]}&limit=10")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert "items" in body
    assert len(body["items"]) >= 1
    hit = next(i for i in body["items"] if i["word"].lower() == token)
    assert hit["id"] == f"dict:{token}"
    assert hit["meaning"] == "Lasting for a very short time."
    assert hit["definition"] == "Lasting for a very short time."
    assert hit["part_of_speech"] == "adjective"

    # Wildcard characters in q are safely escaped (should not match everything)
    wild = client.get("/api/vocabulary?q=%%%___&limit=5")
    assert wild.status_code == 200
    assert wild.json()["items"] == []


# ---------------------------------------------------------------------------
# P1-10: POST /api/analytics/collect per-IP sliding-window rate limit (120/min)
# ---------------------------------------------------------------------------


def test_analytics_collect_rate_limits_per_ip_with_204(client, database):
    conn = database[1]
    web_analytics.reset_analytics_rate_limit()
    try:
        flood_ip = "198.51.100.77"
        session_prefix = f"rate-test-{uuid4().hex[:8]}"
        headers = {
            "User-Agent": "okhttp/4.12.0",
            "X-Real-IP": flood_ip,
        }
        # Send 125 beacons from the same IP; limit is 120/min.
        # Note: TestClient peer is "testclient" (non-loopback), so test directly via
        # pre-filling the bucket for the resolved IP and also via HTTP requests.
        ip_key = "analytics:testclient"
        for _ in range(web_analytics._ANALYTICS_RATE_LIMIT_PER_MIN):
            ok, _ = web_analytics._analytics_rate_windows.record_and_check(
                ip_key,
                web_analytics._ANALYTICS_RATE_LIMIT_PER_MIN,
                web_analytics._ANALYTICS_RATE_WINDOW_SECONDS,
            )
            assert ok

        # Next beacon from the saturated IP returns 204 silently and does NOT insert a DB row
        resp = client.post(
            "/api/analytics/collect",
            json={
                "event_type": "pageview",
                "session_id": session_prefix + "-blocked",
                "path": "/exams/udc",
                "surface": "android_app",
                "viewport_w": 412,
            },
            headers=headers,
        )
        assert resp.status_code == 204
        count_blocked = conn.execute(
            "SELECT count(*) FROM web_analytics_events WHERE session_id = %s",
            (session_prefix + "-blocked",),
        ).fetchone()[0]
        assert count_blocked == 0

        # Resetting allows legitimate traffic again and records the row
        web_analytics.reset_analytics_rate_limit()
        resp_ok = client.post(
            "/api/analytics/collect",
            json={
                "event_type": "pageview",
                "session_id": session_prefix + "-allowed",
                "path": "/exams/udc",
                "surface": "android_app",
                "viewport_w": 412,
            },
            headers=headers,
        )
        assert resp_ok.status_code == 204
        count_ok = conn.execute(
            "SELECT count(*) FROM web_analytics_events WHERE session_id = %s",
            (session_prefix + "-allowed",),
        ).fetchone()[0]
        assert count_ok == 1
    finally:
        web_analytics.reset_analytics_rate_limit()
