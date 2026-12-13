"""End-to-end tests for Control Centre Phase 1-3 backend endpoints and migration 0146."""


def test_control_centre_search_impact_revisions_and_permissions(client, actor, database):
    # Anonymous callers are rejected
    assert client.get("/api/admin/cc/search", params={"q": "mizoram"}).status_code == 401

    # Regular non-staff user is rejected
    author_headers = actor("author")
    assert (
        client.get("/api/admin/cc/search", params={"q": "mizoram"}, headers=author_headers).status_code
        == 403
    )

    # Seed a canonical question so we can test search, impact, and revisions
    _, conn = database
    row = conn.execute("SELECT id FROM canonical_questions LIMIT 1").fetchone()
    assert row is not None
    qid = row[0]

    owner_headers = actor("owner")

    # 1. Unified ⌘K command search
    res = client.get("/api/admin/cc/search", params={"q": qid[:6]}, headers=owner_headers)
    assert res.status_code == 200, res.text
    payload = res.json()
    assert any(q["id"] == qid for q in payload["questions"])
    assert isinstance(payload["papers"], list)
    assert isinstance(payload["guides"], list)
    assert isinstance(payload["accounts"], list)

    # 2. Live question impact counts
    imp = client.get(f"/api/admin/cc/questions/{qid}/impact", headers=owner_headers)
    assert imp.status_code == 200, imp.text
    imp_data = imp.json()
    assert imp_data["canonical_id"] == qid
    assert isinstance(imp_data["attempts"], int)
    assert isinstance(imp_data["modules"], int)
    assert isinstance(imp_data["open_reports"], int)
    assert isinstance(imp_data["live_events"], list)

    # 3. Immutable question revisions
    rev_create = client.post(
        f"/api/admin/cc/questions/{qid}/revisions",
        json={
            "stem": "Updated sample stem text for revision test",
            "options": ["Option A", "Option B", "Option C", "Option D"],
            "answer_index": 1,
            "explanation": "Worked explanation stored in revision snapshot.",
            "basis": "verified",
            "reason": "Control Centre revision test",
        },
        headers=owner_headers,
    )
    assert rev_create.status_code == 200, rev_create.text
    assert rev_create.json()["revision_no"] == 1

    rev_list = client.get(f"/api/admin/cc/questions/{qid}/revisions", headers=owner_headers)
    assert rev_list.status_code == 200, rev_list.text
    assert len(rev_list.json()["items"]) == 1
    assert rev_list.json()["items"][0]["answer_index"] == 1


def test_control_centre_billing_exams_and_session_moderation(client, actor):
    owner_headers = actor("owner")

    # 1. Account billing reconciliation read
    billing = client.get("/api/admin/cc/accounts/author/billing", headers=owner_headers)
    assert billing.status_code == 200, billing.text
    bdata = billing.json()
    assert bdata["user_id"] == "author"
    assert isinstance(bdata["payments"], list)
    assert isinstance(bdata["refunds"], list)
    assert isinstance(bdata["subscriptions"], list)
    assert isinstance(bdata["mismatch_detected"], bool)

    # 2. Data-driven Add an Exam blueprint upsert & list
    create_exam = client.post(
        "/api/admin/cc/exams",
        json={
            "code": "ssc-cgl-test",
            "name": "SSC CGL Test Blueprint",
            "body": "Staff Selection Commission",
            "region": "All India",
            "syllabus_label": "2026 Tier I",
            "effective_from": "2026-01-01",
            "paper_pattern": {"tier": "Tier I", "duration_minutes": 60, "total_questions": 100},
            "scoring_scheme": {"correct": "+2", "negative": "-0.5"},
            "status": "draft",
        },
        headers=owner_headers,
    )
    assert create_exam.status_code == 200, create_exam.text
    assert create_exam.json()["version"] == 1

    update_exam = client.post(
        "/api/admin/cc/exams",
        json={
            "code": "ssc-cgl-test",
            "name": "SSC CGL Test Blueprint v2",
            "body": "Staff Selection Commission",
            "region": "All India",
            "syllabus_label": "2026 Tier I",
            "status": "active",
        },
        headers=owner_headers,
    )
    assert update_exam.status_code == 200, update_exam.text
    assert update_exam.json()["version"] == 2

    exams_list = client.get("/api/admin/cc/exams", headers=owner_headers)
    assert exams_list.status_code == 200, exams_list.text
    assert any(item["code"] == "ssc-cgl-test" for item in exams_list.json()["items"])

    # 3. Session-authed owner moderation (no bearer token required!)
    mod_res = client.get("/api/admin/moderation/queue", params={"tab": "Reported"}, headers=owner_headers)
    assert mod_res.status_code == 200, mod_res.text
    assert "counts" in mod_res.json()

    # 4. Search metrics endpoint (Insights: zero-result searches)
    sm = client.get("/api/admin/cc/metrics/search", headers=owner_headers)
    assert sm.status_code == 200, sm.text
    sdata = sm.json()
    assert sdata["window_days"] == 30
    assert isinstance(sdata["zero_result_searches"], int)
    assert isinstance(sdata["top_zero_terms"], list)

    # Non-owner session still rejected from moderation queue
    author_headers = actor("author")
    mod_forbidden = client.get(
        "/api/admin/moderation/queue",
        params={"tab": "Reported"},
        headers=author_headers,
    )
    assert mod_forbidden.status_code == 403
