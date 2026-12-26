"""Admin Quick Fix & Revert workflow tested across MCS Prelims, UDC, and LDC."""
from psycopg.types.json import Jsonb


def _seed_exam_question(conn, *, collection_id: str, paper_id: str, cq_id: str, app_id: str, question: str, options: list[str], ans_idx: int, subject_id: str, topic_id: str):
    conn.execute(
        "INSERT INTO papers(id, exam_type, exam_name, year, exam_scope_id) VALUES (%s, 'Direct', %s, 2026, 'mizoram-recruitment') ON CONFLICT DO NOTHING",
        (paper_id, f"Synthetic {collection_id} paper"),
    )
    conn.execute(
        """INSERT INTO collections(id, title, kind, visibility, live_version, exam_scope_id)
           VALUES (%s, %s, 'exam', 'public', 1, 'mizoram-recruitment')
           ON CONFLICT (id) DO NOTHING""",
        (collection_id, collection_id.upper()),
    )
    ver = conn.execute("SELECT live_version FROM collections WHERE id=%s", (collection_id,)).fetchone()[0]
    conn.execute(
        """INSERT INTO collection_papers(collection_id, version, paper_id, allow_browse, allow_practice, as_mock)
           VALUES (%s, %s, %s, true, true, true)
           ON CONFLICT (collection_id, version, paper_id) DO UPDATE SET allow_browse=true, allow_practice=true""",
        (collection_id, ver, paper_id),
    )
    conn.execute(
        """INSERT INTO canonical_questions(id, type, question, options, answer_text, answer_source, subject, status)
           VALUES (%s, 'mcq', %s, %s, %s, 'key', 'General Studies', 'live')
           ON CONFLICT (id) DO NOTHING""",
        (cq_id, question, Jsonb(options), options[ans_idx]),
    )
    conn.execute(
        """INSERT INTO appearances(id, paper_id, canonical_id, qnum, qnum_seq, page, type, question, options, answer_index, answer_source, is_primary)
           VALUES (%s, %s, %s, '1', 1, 3, 'mcq', %s, %s, %s, 'key', true)
           ON CONFLICT (id) DO NOTHING""",
        (app_id, paper_id, cq_id, question, Jsonb(options), ans_idx),
    )
    conn.execute(
        """INSERT INTO question_classifications(question_id, subject_id, subject_label, topic_id, topic_label, taxonomy_version, source, review_status, is_primary)
           VALUES (%s, %s, %s, %s, %s, '2.2', 'manual', 'approved', true)
           ON CONFLICT (question_id) DO NOTHING""",
        (cq_id, subject_id, subject_id, topic_id, topic_id),
    )


def _seed_taxonomy(conn):
    for sid, label in [
        ("general-studies", "General Studies"),
        ("english", "English"),
        ("computer-science", "Computer Science"),
        ("mizo", "Mizo"),
    ]:
        conn.execute(
            "INSERT INTO review_taxonomy(id, label, level, version, active) VALUES (%s, %s, 'subject', '2.2', true) ON CONFLICT DO NOTHING",
            (sid, label),
        )
    for tid, sid, label in [
        ("general-studies/indian-polity", "general-studies", "Indian Polity"),
        ("general-studies/indian-history", "general-studies", "Indian History"),
        ("english/grammar", "english", "Grammar"),
        ("computer-science/office-applications", "computer-science", "Office Applications"),
        ("mizo/society-and-culture", "mizo", "Mizo Society, Culture & Heritage"),
    ]:
        conn.execute(
            "INSERT INTO review_taxonomy(id, label, parent_id, level, version, active) VALUES (%s, %s, %s, 'topic', '2.2', true) ON CONFLICT DO NOTHING",
            (tid, label, sid),
        )


def test_quick_fix_and_revert_across_prelims_udc_ldc(client, actor, database):
    conn = database[1]
    _seed_taxonomy(conn)

    cases = [
        ("combined-prelims", "paper-qf-prelims", "cq_qf_prelims_1", "app_qf_prelims_1", "Original Prelims stem?", ["Opt A", "Opt B", "Opt C", "Opt D"], 0, "general-studies", "general-studies/indian-history"),
        ("udc", "paper-qf-udc", "cq_qf_udc_1", "app_qf_udc_1", "Original UDC stem?", ["Alpha", "Beta", "Gamma", "Delta"], 1, "english", "english/grammar"),
        ("ldc", "paper-qf-ldc", "cq_qf_ldc_1", "app_qf_ldc_1", "Original LDC stem?", ["Ctrl+B", "Ctrl+E", "Ctrl+L", "Ctrl+R"], 0, "computer-science", "computer-science/office-applications"),
    ]
    for col, pid, cid, aid, qtxt, opts, idx, sid, tid in cases:
        _seed_exam_question(conn, collection_id=col, paper_id=pid, cq_id=cid, app_id=aid, question=qtxt, options=opts, ans_idx=idx, subject_id=sid, topic_id=tid)

    # Open a marker on LDC question to verify resolve_open_reports works
    conn.execute(
        "INSERT INTO content_reports(canonical_id, kind, reporter_id, note, status) VALUES ('cq_qf_ldc_1', 'wrong_key', 'owner', 'Should be Ctrl+E', 'open')"
    )

    # Non-owner / non-publisher reviewer is refused with 403 on GET, paper-answers, and POST
    reviewer_h = actor("reviewer1")
    denied_get = client.get("/api/admin/cc/questions/cq_qf_ldc_1/quick-fix", headers=reviewer_h)
    assert denied_get.status_code == 403, denied_get.text
    denied_bulk = client.get("/api/admin/cc/paper-answers?paper_id=paper-qf-ldc", headers=reviewer_h)
    assert denied_bulk.status_code == 403, denied_bulk.text
    denied = client.post(
        "/api/admin/cc/questions/cq_qf_ldc_1/quick-fix",
        headers=reviewer_h,
        json={"answer_index": 1},
    )
    assert denied.status_code == 403, denied.text

    owner_h = actor("owner")

    # Owner can fetch paper-answers for rapid PDF key verification
    bulk = client.get("/api/admin/cc/paper-answers?paper_id=paper-qf-ldc", headers=owner_h)
    assert bulk.status_code == 200, bulk.text
    assert bulk.json()["answers"]["app_qf_ldc_1"]["answer_index"] == 0

    # Owner can fetch single editable item directly (used by inline editor on exam pages)
    single = client.get("/api/admin/cc/questions/cq_qf_ldc_1/quick-fix?appearance_id=app_qf_ldc_1", headers=owner_h)
    assert single.status_code == 200, single.text
    assert single.json()["item"]["id"] == "cq_qf_ldc_1"
    assert single.json()["item"]["answer_text"] == "Ctrl+B"

    # 1. Verify triage feed filters cleanly for combined-prelims, udc, and ldc
    for col, pid, cid, *_ in cases:
        feed = client.get(f"/api/admin/cc/triage/questions?collection_id={col}&paper_id={pid}", headers=owner_h)
        assert feed.status_code == 200, feed.text
        ids = [it["id"] for it in feed.json()["items"]]
        assert cid in ids

    # 2. Fix LDC question: change stem, fix option typo, switch answer A -> B, add explanation, resolve open marker
    fix = client.post(
        "/api/admin/cc/questions/cq_qf_ldc_1/quick-fix",
        headers=owner_h,
        json={
            "appearance_id": "app_qf_ldc_1",
            "question": "Which shortcut center-aligns text in MS Word?",
            "options": ["Ctrl + B", "Ctrl + E", "Ctrl + L", "Ctrl + R"],
            "answer_index": 1,
            "answer_source": "official",
            "explanation": "Ctrl + E applies center alignment in MS Word.",
            "subject_id": "computer-science",
            "topic_id": "computer-science/office-applications",
            "resolve_open_reports": True,
            "reason": "Verified against LDC Nov 2026 PDF key",
        },
    )
    assert fix.status_code == 200, fix.text
    body = fix.json()
    assert body["revision_no"] == 2
    assert body["previous_revision_no"] == 1
    assert body["resolved_reports"] == 1
    assert body["item"]["question"] == "Which shortcut center-aligns text in MS Word?"
    assert body["item"]["answer_text"] == "Ctrl + E"
    assert body["item"]["answer_source"] == "official"
    assert body["item"]["markers"] == []

    # Verify both canonical_questions AND appearances were synced immediately
    ap_row = conn.execute("SELECT question, answer_index, answer_source FROM appearances WHERE id='app_qf_ldc_1'").fetchone()
    assert ap_row == ("Which shortcut center-aligns text in MS Word?", 1, "official")

    # 3. Fix Prelims question: edit typo inside the currently-correct option WITHOUT resending answer_index -> answer_text follows!
    fix_prelims = client.post(
        "/api/admin/cc/questions/cq_qf_prelims_1/quick-fix",
        headers=owner_h,
        json={
            "appearance_id": "app_qf_prelims_1",
            "options": ["Opt A (fixed typo)", "Opt B", "Opt C", "Opt D"],
            "subject_id": "mizo",
            "topic_id": "mizo/society-and-culture",
        },
    )
    assert fix_prelims.status_code == 200, fix_prelims.text
    assert fix_prelims.json()["item"]["answer_text"] == "Opt A (fixed typo)"
    assert fix_prelims.json()["item"]["subject_id"] == "mizo"
    assert fix_prelims.json()["item"]["topic_id"] == "mizo/society-and-culture"

    # 4. Fix UDC question: hold & dispute, then revert LDC back to baseline revision #1
    fix_udc = client.post(
        "/api/admin/cc/questions/cq_qf_udc_1/quick-fix",
        headers=owner_h,
        json={"status": "held", "key_disputed": True, "dispute_note": "Rechecking official final key"},
    )
    assert fix_udc.status_code == 200, fix_udc.text
    assert fix_udc.json()["item"]["status"] == "held"
    assert fix_udc.json()["item"]["key_disputed"] is True

    rev = client.post(
        "/api/admin/cc/questions/cq_qf_ldc_1/revert-revision",
        headers=owner_h,
        json={"revision_no": 1, "appearance_id": "app_qf_ldc_1"},
    )
    assert rev.status_code == 200, rev.text
    assert rev.json()["restored_from"] == 1
    assert rev.json()["revision_no"] == 3
    assert rev.json()["item"]["question"] == "Original LDC stem?"
    assert rev.json()["item"]["answer_text"] == "Ctrl+B"

    # 5. Recent edits feed records quick-fix and revert entries
    recent = client.get("/api/admin/cc/recent-edits", headers=owner_h)
    assert recent.status_code == 200, recent.text
    assert any(r["canonical_id"] == "cq_qf_ldc_1" and r["basis"] == "admin-revert" for r in recent.json()["items"])

    # 6. Upload & remove a diagram PNG on an appearance
    import os
    import tempfile
    tiny_png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    with tempfile.TemporaryDirectory() as tmpdir:
        os.environ["FINNA_FIGURES_DIR"] = tmpdir
        up = client.post(
            "/api/admin/cc/questions/cq_qf_ldc_1/figure",
            headers=owner_h,
            json={"appearance_id": "app_qf_ldc_1", "image_data_url": tiny_png},
        )
        assert up.status_code == 200, up.text
        assert up.json()["has_diagram"] is True
        assert up.json()["figure_image_url"].startswith("/papers/figures/")
        rm = client.post(
            "/api/admin/cc/questions/cq_qf_ldc_1/figure",
            headers=owner_h,
            json={"appearance_id": "app_qf_ldc_1", "remove": True},
        )
        assert rm.status_code == 200, rm.text
        assert rm.json()["has_diagram"] is False
        assert rm.json()["figure_image_url"] is None

    # 7. Bulk paper answer key grid update: 403 for reviewer, 200 for owner with revision history
    denied_grid = client.post(
        "/api/admin/cc/paper-answers/bulk",
        headers=reviewer_h,
        json={
            "paper_id": "paper-qf-ldc",
            "answer_source": "official",
            "updates": [{"canonical_id": "cq_qf_ldc_1", "appearance_id": "app_qf_ldc_1", "answer_index": 2}],
        },
    )
    assert denied_grid.status_code == 403, denied_grid.text

    grid = client.post(
        "/api/admin/cc/paper-answers/bulk",
        headers=owner_h,
        json={
            "paper_id": "paper-qf-ldc",
            "answer_source": "official",
            "updates": [{"canonical_id": "cq_qf_ldc_1", "appearance_id": "app_qf_ldc_1", "answer_index": 2}],
        },
    )
    assert grid.status_code == 200, grid.text
    assert grid.json()["updated"] == 1
    assert grid.json()["answers"]["app_qf_ldc_1"]["answer_index"] == 2
    ap_after = conn.execute("SELECT answer_index, answer_source FROM appearances WHERE id='app_qf_ldc_1'").fetchone()
    assert ap_after == (2, "official")

    recent_after = client.get("/api/admin/cc/recent-edits", headers=owner_h).json()["items"]
    latest = recent_after[0]
    assert latest["canonical_id"] == "cq_qf_ldc_1"
    assert latest["prev_revision_no"] is not None and latest["prev_revision_no"] < latest["revision_no"]
