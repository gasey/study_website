"""Stage-1 backend tests: multi-subject/weighted/mixed-exam mocks, mobile calendar boundary, and exam-target reminders."""
from __future__ import annotations

from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError
from psycopg.types.json import Jsonb

from app.db import cursor
from app.schemas import MockSelection
from app.services.calendar_reminders import sweep
from app.services.explanation_voice import check_ai_leak
from app.services.mobile_identity import allowed

IST_TODAY = datetime.now(ZoneInfo("Asia/Kolkata")).date()


def _seed_subject_bank(conn, prefix: str):
    """Create isolated MPSC, Community, and outside-mizoram papers with classified official MCQs."""
    # Ensure subjects exist in review_taxonomy for clean error labels.
    for sid, label in (
        ("english", "English"),
        ("mathematics", "Mathematics"),
        ("general-knowledge", "General Knowledge"),
        ("general-studies", "General Studies"),
        ("computer-science", "Computer Science"),
    ):
        conn.execute(
            """INSERT INTO review_taxonomy(id, label, level, version)
               VALUES (%s, %s, 'subject', 'test')
               ON CONFLICT (id) DO NOTHING""",
            (sid, label),
        )

    paper_a = f"{prefix}-paper-udc"
    paper_b = f"{prefix}-paper-ldc"
    paper_comm = f"{prefix}-paper-community"
    paper_ssc = f"{prefix}-paper-outside"

    conn.execute(
        """INSERT INTO papers(id, exam_type, exam_name, source_file, year, exam_scope_id)
           VALUES (%s, 'Direct', 'Synthetic UDC Paper', %s, 2023, 'mizoram-recruitment'),
                  (%s, 'Direct', 'Synthetic LDC Paper', %s, 2024, 'mizoram-recruitment'),
                  (%s, 'Community', 'Synthetic Community Paper', %s, 2024, 'mizoram-recruitment'),
                  (%s, 'Direct', 'Synthetic SSC Paper', %s, 2024, 'outside-mizoram')""",
        (
            paper_a, f"Old_Questions/{paper_a}.pdf",
            paper_b, f"Old_Questions/{paper_b}.pdf",
            paper_comm, f"Old_Questions/{paper_comm}.pdf",
            paper_ssc, f"Old_Questions/{paper_ssc}.pdf",
        ),
    )

    col_a = f"{prefix}-udc"
    col_b = f"{prefix}-ldc"
    col_ssc = f"{prefix}-ssc"
    for cid, title, scope_id, pid in (
        (col_a, "Synthetic UDC", "mizoram-recruitment", paper_a),
        (col_b, "Synthetic LDC", "mizoram-recruitment", paper_b),
        (col_ssc, "Synthetic SSC", "outside-mizoram", paper_ssc),
    ):
        conn.execute(
            """INSERT INTO collections(id, title, kind, visibility, live_version, exam_scope_id)
               VALUES (%s, %s, 'exam', 'public', 1, %s)""",
            (cid, title, scope_id),
        )
        conn.execute(
            """INSERT INTO collection_sections(collection_id, version, path, title, position, query)
               VALUES (%s, 1, 'papers', 'Past papers', 0, %s)""",
            (cid, Jsonb({"paper_ids": [pid]})),
        )
        conn.execute(
            """INSERT INTO collection_papers(collection_id, version, paper_id, section_path, as_mock, duration_minutes)
               VALUES (%s, 1, %s, 'papers', false, NULL)""",
            (cid, pid),
        )

    # Ensure subject-wise-practice public collection exists WITHOUT sections to test empty-section handling.
    conn.execute(
        """INSERT INTO collections(id, title, kind, route, visibility, position, live_version, exam_scope_id)
           VALUES ('subject-wise-practice', 'Subject-wise practice', 'practice',
                   '/exams/subject-wise-practice', 'public', 99, 1, 'mizoram-recruitment')
           ON CONFLICT (id) DO NOTHING"""
    )

    created: dict[str, list[str]] = {
        "english": [],
        "general-knowledge": [],
        "general-studies": [],
        "mathematics": [],
        "community": [],
        "outside": [],
    }

    def add_q(paper_id: str, subj_id: str, subj_label: str, idx: int, bucket: str):
        qid = f"{prefix}-{bucket}-{idx}"
        aid = f"{prefix}-app-{bucket}-{idx}"
        opts = [f"Opt A {qid}", f"Opt B {qid}", f"Opt C {qid}", f"Opt D {qid}"]
        qtext = f"Synthetic {prefix} {bucket} question {idx}?"
        conn.execute(
            """INSERT INTO canonical_questions(id, type, question, options, answer_text, answer_source, status)
               VALUES (%s, 'mcq', %s, %s, %s, 'official', 'live')""",
            (qid, qtext, Jsonb(opts), opts[1]),
        )
        conn.execute(
            """INSERT INTO appearances(id, paper_id, type, question, options, answer_index, answer_source,
                                       canonical_id, is_primary, qnum, qnum_seq, page)
               VALUES (%s, %s, 'mcq', %s, %s, 1, 'official', %s, true, %s, %s, 1)""",
            (aid, paper_id, qtext, Jsonb(opts), qid, str(idx + 1), idx + 1),
        )
        conn.execute(
            """INSERT INTO question_classifications(question_id, subject_id, subject_label,
                                                   taxonomy_version, source, review_status)
               VALUES (%s, %s, %s, 'test', 'manual', 'approved')""",
            (qid, subj_id, subj_label),
        )
        created[bucket].append(qid)

    # Paper A (UDC, 2023): 4 English, 3 General Knowledge
    for i in range(4):
        add_q(paper_a, "english", "English", i, "english")
    for i in range(3):
        add_q(paper_a, "general-knowledge", "General Knowledge", i, "general-knowledge")

    # Paper B (LDC, 2024): 3 General Studies, 3 Mathematics
    for i in range(3):
        add_q(paper_b, "general-studies", "General Studies", i, "general-studies")
    for i in range(3):
        add_q(paper_b, "mathematics", "Mathematics", i, "mathematics")

    # Community paper (must NEVER leak into MPSC mocks)
    for i in range(3):
        add_q(paper_comm, "english", "English", i, "community")

    # Outside-Mizoram / SSC paper (must NEVER leak into MPSC mocks)
    for i in range(3):
        add_q(paper_ssc, "english", "English", i, "outside")

    return {
        "col_a": col_a,
        "col_b": col_b,
        "col_ssc": col_ssc,
        "paper_a": paper_a,
        "paper_b": paper_b,
        "paper_comm": paper_comm,
        "paper_ssc": paper_ssc,
        "ids": created,
    }


def _cancel_open_mock(client, headers, mock_id: str):
    res = client.delete(f"/api/mocks/{mock_id}", headers=headers)
    assert res.status_code == 200, res.text


# ---------------------------------------------------------------------------
# 1. MockSelection Pydantic validation
# ---------------------------------------------------------------------------


def test_mock_selection_validation_valid_and_limits():
    valid = MockSelection(
        subject_ids=[" english ", "gk-gs", "english"],
        subject_weights={" english ": 30, "gk-gs": 30, "mathematics": 20, "computer-science": 20},
        collection_ids=[" udc ", "ldc", "udc"],
    )
    assert valid.subject_ids == ["english", "gk-gs"]
    assert valid.subject_weights == {
        "english": 30,
        "gk-gs": 30,
        "mathematics": 20,
        "computer-science": 20,
    }
    assert valid.collection_ids == ["udc", "ldc"]

    # Max 16 subjects
    assert len(MockSelection(subject_ids=[f"s{i}" for i in range(16)]).subject_ids) == 16
    with pytest.raises(ValidationError):
        MockSelection(subject_ids=[f"s{i}" for i in range(17)])
    with pytest.raises(ValidationError):
        MockSelection(subject_ids=["   "])
    with pytest.raises(ValidationError):
        MockSelection(subject_ids=["x" * 101])

    # Max 16 subject_weights entries, positive integers, total <= 200
    with pytest.raises(ValidationError):
        MockSelection(subject_weights={f"s{i}": 1 for i in range(17)})
    with pytest.raises(ValidationError):
        MockSelection(subject_weights={"english": 0})
    with pytest.raises(ValidationError):
        MockSelection(subject_weights={"english": -5})
    with pytest.raises(ValidationError):
        MockSelection(subject_weights={"english": True})  # type: ignore[dict-item]
    with pytest.raises(ValidationError):
        MockSelection(subject_weights={"english": 101, "mathematics": 100})
    with pytest.raises(ValidationError):
        MockSelection(subject_weights={"  ": 5})

    # Max 12 collections
    assert len(MockSelection(collection_ids=[f"c{i}" for i in range(12)]).collection_ids) == 12
    with pytest.raises(ValidationError):
        MockSelection(collection_ids=[f"c{i}" for i in range(13)])
    with pytest.raises(ValidationError):
        MockSelection(collection_ids=[""])
    with pytest.raises(ValidationError):
        MockSelection(collection_ids=["c" * 101])


# ---------------------------------------------------------------------------
# 2. Multi-subject, weighted, mixed-exam & subject-wise-practice mocks
# ---------------------------------------------------------------------------


def test_multi_subject_weighted_and_mixed_exam_mocks(client, actor, database):
    conn = database[1]
    prefix = "st1" + uuid4().hex[:8]
    bank = _seed_subject_bank(conn, prefix)

    # Give reviewer2 Pro so multiple sequential mocks can be started freely.
    conn.execute(
        """UPDATE users
              SET plan_code='pro', plan_status='active', plan_ends_at=now()+interval '1 day'
            WHERE id='reviewer2'"""
    )
    conn.execute("DELETE FROM mock_sessions WHERE user_id='reviewer2' AND submitted_at IS NULL")
    h = actor("reviewer2")

    # (a) Mixed-exam collection_ids + multi-subject (including gk-gs normalization)
    r = client.post(
        "/api/mocks",
        headers=h,
        json={
            "collection_id": bank["col_a"],
            "count": 8,
            "duration_minutes": 15,
            "selection": {
                "collection_ids": [bank["col_a"], bank["col_b"]],
                "subject_ids": ["english", "gk-gs"],
            },
        },
    )
    assert r.status_code == 200, r.text
    mock = r.json()
    drawn = {q["id"] for q in mock["questions"]}
    allowed_pool = set(bank["ids"]["english"] + bank["ids"]["general-knowledge"] + bank["ids"]["general-studies"])
    assert len(drawn) == 8
    assert drawn <= allowed_pool
    assert not (drawn & set(bank["ids"]["mathematics"]))
    assert not (drawn & set(bank["ids"]["community"]))
    assert not (drawn & set(bank["ids"]["outside"]))
    _cancel_open_mock(client, h, mock["id"])

    # (b) Exact per-subject weighted random draw across mixed exams
    r = client.post(
        "/api/mocks",
        headers=h,
        json={
            "count": 20,  # Ignored when subject_weights specifies exact per-subject counts
            "duration_minutes": 30,
            "selection": {
                "collection_ids": [bank["col_a"], bank["col_b"]],
                "subject_weights": {
                    "english": 3,
                    "gk-gs": 4,
                    "mathematics": 2,
                },
            },
        },
    )
    assert r.status_code == 200, r.text
    weighted = r.json()
    qids = [q["id"] for q in weighted["questions"]]
    assert len(qids) == 9
    assert len(set(qids)) == 9
    # Subject-block ordering: 3 English, then 4 GK/GS, then 2 Mathematics
    assert set(qids[:3]) <= set(bank["ids"]["english"])
    assert set(qids[3:7]) <= set(bank["ids"]["general-knowledge"] + bank["ids"]["general-studies"])
    assert set(qids[7:9]) <= set(bank["ids"]["mathematics"])
    _cancel_open_mock(client, h, weighted["id"])

    # (c) Clear 422 when a weighted subject asks for more than available
    short = client.post(
        "/api/mocks",
        headers=h,
        json={
            "collection_id": bank["col_b"],
            "duration_minutes": 20,
            "selection": {
                "subject_weights": {"mathematics": 10},
            },
        },
    )
    assert short.status_code == 422
    assert "Mathematics" in short.json()["detail"]
    assert "Only 3 verified-key questions available" in short.json()["detail"]
    assert "asked for 10" in short.json()["detail"]

    # (d) Exam-scope isolation: out-of-scope (SSC) collection rejected with 404
    leak = client.post(
        "/api/mocks",
        headers=h,
        json={
            "collection_id": bank["col_a"],
            "count": 2,
            "duration_minutes": 10,
            "selection": {
                "collection_ids": [bank["col_a"], bank["col_ssc"]],
            },
        },
    )
    assert leak.status_code == 404

    # (e) subject-wise-practice works even with zero collection_sections rows,
    # excludes Community & outside-mizoram papers, and supports year + subject_weights filters.
    swp = client.post(
        "/api/mocks",
        headers=h,
        json={
            "collection_id": "subject-wise-practice",
            "duration_minutes": 20,
            "selection": {
                "q": prefix,
                "year_from": 2023,
                "year_to": 2024,
                "subject_weights": {
                    "english": 2,
                    "gk-gs": 2,
                    "mathematics": 2,
                },
            },
        },
    )
    assert swp.status_code == 200, swp.text
    swp_ids = [q["id"] for q in swp.json()["questions"]]
    assert len(swp_ids) == 6
    assert not (set(swp_ids) & set(bank["ids"]["community"]))
    assert not (set(swp_ids) & set(bank["ids"]["outside"]))
    _cancel_open_mock(client, h, swp.json()["id"])

    # (f) Complete single past-paper mock start (as_mock=False and duration_minutes=NULL)
    paper_mock = client.post(
        "/api/mocks",
        headers=h,
        json={
            "collection_id": bank["col_a"],
            "paper_id": bank["paper_a"],
            "paper_mode": "practice",
            "duration_minutes": 45,
        },
    )
    assert paper_mock.status_code == 200, paper_mock.text
    pm = paper_mock.json()
    assert pm["paper_id"] == bank["paper_a"]
    assert pm["duration_seconds"] == 45 * 60
    assert len(pm["questions"]) == 7  # 4 English + 3 GK from Paper A
    _cancel_open_mock(client, h, pm["id"])


# ---------------------------------------------------------------------------
# 3. MobileBoundary personal calendar & exam-date sync allowlist
# ---------------------------------------------------------------------------


def test_mobile_boundary_allows_personal_calendar_and_blocks_admin():
    entry_id = str(uuid4())
    for method, path in (
        ("GET", "/api/me/calendar"),
        ("GET", "/api/calendar/upcoming"),
        ("GET", "/api/calendar/events"),
        ("GET", "/api/calendar/events/ev_jao_2027"),
        ("GET", "/api/calendar/notices"),
        ("GET", "/api/review-digest/preferences"),
        ("POST", f"/api/me/calendar/entries/{entry_id}"),
        ("POST", f"/api/me/calendar/entries/{entry_id}/delete"),
        ("POST", "/api/me/calendar/reminders"),
        ("POST", "/api/me/calendar/follow"),
        ("POST", "/api/me/calendar/save"),
        ("POST", "/api/review-digest/preferences"),
    ):
        assert allowed(method, path), f"Expected mobile allowlist to permit {method} {path}"

    for method, path in (
        ("GET", "/api/admin/calendar"),
        ("POST", "/api/admin/calendar/ev_1"),
        ("POST", "/api/admin/calendar/ev_1/delete"),
        ("GET", "/api/admin/calendar/ev_1/history"),
        ("GET", "/api/me/calendar/feed"),
        ("POST", "/api/me/calendar/feed/rotate"),
        ("POST", "/api/me/calendar/feed/revoke"),
        ("GET", "/api/calendar/feed/some-token.ics"),
        ("POST", f"/api/me/calendar/entries/{entry_id}/extra"),
        ("DELETE", f"/api/me/calendar/entries/{entry_id}"),
    ):
        assert not allowed(method, path), f"Expected mobile allowlist to deny {method} {path}"


def test_mobile_bearer_end_to_end_calendar_sync_and_admin_denial(client, actor, database):
    from test_mobile_companion import connect

    headers, _ = connect(client, actor, "owner")
    assert client.get("/api/me/calendar", headers=headers).status_code == 200
    assert client.get("/api/calendar/upcoming", headers=headers).status_code == 200
    assert client.post("/api/me/calendar/reminders", headers=headers, json={"enabled": True}).status_code == 200

    eid = str(uuid4())
    created = client.post(
        f"/api/me/calendar/entries/{eid}",
        headers=headers,
        json={
            "expected_version": 0,
            "date": (IST_TODAY + timedelta(days=14)).isoformat(),
            "title": "My UDC Exam Target",
            "note": "Focus on mock revisions",
            "kind": "exam-target",
        },
    )
    assert created.status_code == 200, created.text
    assert created.json()["kind"] == "exam-target"

    deleted = client.post(
        f"/api/me/calendar/entries/{eid}/delete",
        headers=headers,
        json={"expected_version": 1},
    )
    assert deleted.status_code == 200, deleted.text

    # Even with an owner account, mobile bearer tokens must NEVER access admin calendar routes.
    assert client.get("/api/admin/calendar", headers=headers).status_code == 403
    assert client.post("/api/admin/calendar/ev_test", headers=headers, json={}).status_code == 403


# ---------------------------------------------------------------------------
# 4. Personal exam-target reminder sweep + tentative/month official guard
# ---------------------------------------------------------------------------


def test_exam_target_milestone_sweep_is_idempotent_and_guards_tentative_events(client, actor, database):
    conn = database[1]
    user = "cal-rem-" + uuid4().hex[:8]
    conn.execute(
        "INSERT INTO users(id, handle, email, role) VALUES (%s, %s, %s, 'learner')",
        (user, user, f"{user}@example.test"),
    )

    # Create exam-target entries at each milestone (30, 7, 3, 1, 0) plus non-milestones (10, -1)
    # and a regular 'personal' entry at +1 day (must not fire exam-target reminders).
    milestone_entries: dict[int, str] = {}
    for offset in (30, 7, 3, 1, 0, 10, -1):
        eid = str(uuid4())
        target_date = IST_TODAY + timedelta(days=offset)
        conn.execute(
            """INSERT INTO calendar_entries(id, user_id, date, title, note, kind)
               VALUES (%s, %s, %s, %s, '', 'exam-target')""",
            (eid, user, target_date, f"Target Exam +{offset}d"),
        )
        milestone_entries[offset] = eid

    personal_eid = str(uuid4())
    conn.execute(
        """INSERT INTO calendar_entries(id, user_id, date, title, note, kind)
           VALUES (%s, %s, %s, 'Personal Study Note', '', 'personal')""",
        (personal_eid, user, IST_TODAY + timedelta(days=1)),
    )

    # Also seed a tentative month-precision official event with starts_on = tomorrow
    # (simulating an upcoming month notice) and verify it does NOT emit an exact-day "tomorrow" countdown.
    tentative_event_id = "ev_tent_" + uuid4().hex[:8]
    conn.execute(
        """INSERT INTO exam_calendar_events(
             id, title, kind, starts_on, date_precision, tentative, date_label,
             source_url, source_reference, verification_note, verified_on,
             state, published_at, updated_at, created_by, updated_by
           )
           VALUES (
             %s, 'Tentative JAO Notice', 'exam', %s, 'month', true, 'Next Month',
             'https://mpsc.mizoram.gov.in', 'Official MPSC', 'Test fixture', %s,
             'published', now() - interval '14 days', now() - interval '14 days', 'owner', 'owner'
           )""",
        (tentative_event_id, IST_TODAY + timedelta(days=1), IST_TODAY),
    )
    conn.execute(
        "INSERT INTO user_calendar_preferences(user_id, reminders) VALUES (%s, true)",
        (user,),
    )
    conn.execute(
        "INSERT INTO user_calendar_saved(user_id, event_id) VALUES (%s, %s)",
        (user, tentative_event_id),
    )

    async def run_sweep():
        async with cursor() as cur:
            return await sweep(cur)

    # First sweep inserts all 5 milestones.
    client.portal.call(run_sweep)
    # Second sweep must insert 0 duplicates (strictly idempotent).
    second_inserted = client.portal.call(run_sweep)
    assert second_inserted == 0

    rows = conn.execute(
        """SELECT event_key, category, message
             FROM review_notifications
            WHERE user_id = %s
            ORDER BY event_key""",
        (user,),
    ).fetchall()

    # Exact 5 personal exam-target notifications, all categorized under 'calendar', zero tentative exact-day reminders.
    assert len(rows) == 5, rows
    keys = {r[0] for r in rows}
    for offset, phase in ((30, "d30"), (7, "d7"), (3, "d3"), (1, "d1"), (0, "d0")):
        expected_date = (IST_TODAY + timedelta(days=offset)).isoformat()
        expected_key = f"exam-target:{milestone_entries[offset]}:{expected_date}:{phase}:{user}"
        assert expected_key in keys

    for event_key, category, message in rows:
        assert category == "calendar", f"Expected category='calendar' for {event_key}, got {category}"
        assert check_ai_leak(message) == [], f"Human-voice leak in reminder copy: {message}"

    # Ensure no exact-day countdown fired for the tentative month-precision official event.
    tent_rows = conn.execute(
        "SELECT event_key FROM review_notifications WHERE user_id = %s AND calendar_event_id = %s",
        (user, tentative_event_id),
    ).fetchall()
    assert tent_rows == []
