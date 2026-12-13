"""End-to-end tests for the Control Centre Quick AI Solver & Chat Batch Workbench."""

import json
from uuid import uuid4


def _seed_solver_mcqs(conn):
    tag = uuid4().hex[:8]
    paper_id = f"solver-paper-{tag}"
    conn.execute(
        "INSERT INTO papers(id,exam_type,exam_name,year) VALUES(%s,'Direct','Solver Test Paper',2025)",
        (paper_id,),
    )
    subject_row = conn.execute("SELECT id,label FROM review_taxonomy WHERE level='subject' AND active LIMIT 1").fetchone()
    subject_id, subject_label = subject_row[0], subject_row[1]

    specs = [
        ("missing", "live", None, "none", None),
        ("held", "held", None, "none", None),
        ("keyed", "live", "Alpha", "official", "official-ref"),
    ]
    ids = {}
    for key, status, ans_text, ans_source, key_ref in specs:
        qid = f"cq_solver_{key}_{tag}"
        aid = f"app_solver_{key}_{tag}"
        opts = ["Alpha", "Beta", "Gamma", "Delta"]
        ans_idx = opts.index(ans_text) if ans_text in opts else None
        conn.execute(
            """INSERT INTO canonical_questions
                 (id,type,status,question,options,answer_text,answer_source,answer_key_ref)
               VALUES (%s,'mcq',%s,%s,%s::jsonb,%s,%s,%s)""",
            (qid, status, f"Solver synthetic question ({key}) {tag}?", json.dumps(opts), ans_text, ans_source, key_ref),
        )
        conn.execute(
            """INSERT INTO appearances
                 (id,canonical_id,paper_id,type,question,options,answer_index,answer_source,qnum,is_primary)
               VALUES (%s,%s,%s,'mcq',%s,%s::jsonb,%s,%s,'1',true)""",
            (aid, qid, paper_id, f"Solver synthetic question ({key}) {tag}?", json.dumps(opts), ans_idx, ans_source),
        )
        conn.execute(
            """INSERT INTO question_classifications
                 (question_id,subject_id,subject_label,taxonomy_version,source,review_status)
               VALUES (%s,%s,%s,'v2','manual','approved')""",
            (qid, subject_id, subject_label),
        )
        ids[key] = qid
    conn.commit()
    return ids


def test_ai_solver_status_pack_direct_and_audited_batch_apply(client, actor, database, monkeypatch):
    _, conn = database
    ids = _seed_solver_mcqs(conn)

    # Non-staff user is rejected
    author_headers = actor("author")
    assert client.get("/api/admin/cc/solver/status", headers=author_headers).status_code == 403

    owner_headers = actor("owner")

    # 1. Status endpoint
    monkeypatch.delenv("SOLVER_GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("CA_GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("SOLVER_OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    st = client.get("/api/admin/cc/solver/status", headers=owner_headers)
    assert st.status_code == 200, st.text
    st_data = st.json()
    assert st_data["direct_configured"] is False
    assert st_data["chat_batch_ready"] is True

    # 2. Pack selected questions + generate copy-ready ChatGPT/Gemini prompt
    target_ids = [ids["missing"], ids["held"], ids["keyed"]]
    pack = client.post(
        "/api/admin/cc/solver/pack",
        json={"question_ids": target_ids, "custom_instruction": "Keep explanations concise."},
        headers=owner_headers,
    )
    assert pack.status_code == 200, pack.text
    pack_data = pack.json()
    assert pack_data["count"] == 3
    by_id = {item["id"]: item for item in pack_data["items"]}
    assert "held" in by_id[ids["held"]]["blockers"]
    assert by_id[ids["keyed"]]["is_official_key"] is True
    assert ids["missing"] in pack_data["prompt"]
    assert "Keep explanations concise." in pack_data["prompt"]

    # 3. Direct solve returns 503 cleanly when unconfigured
    unconf = client.post(
        "/api/admin/cc/solver/direct",
        json={"question_ids": [ids["missing"]]},
        headers=owner_headers,
    )
    assert unconf.status_code == 503

    # 4. Direct solve succeeds cleanly when provider is configured (mocked LLM transport)
    monkeypatch.setenv("SOLVER_GEMINI_API_KEY", "test-key")
    from app.routers import ai_solver as ai_mod

    monkeypatch.setattr(
        ai_mod,
        "_call_direct_llm",
        lambda *_args, **_kwargs: json.dumps(
            [
                {
                    "id": ids["missing"],
                    "answer": "B",
                    "explanation": "Option B is correct because the verified factual rule applies cleanly.",
                    "confidence": "high",
                    "issue": None,
                }
            ]
        ),
    )
    direct = client.post(
        "/api/admin/cc/solver/direct",
        json={"question_ids": [ids["missing"]]},
        headers=owner_headers,
    )
    assert direct.status_code == 200, direct.text
    direct_data = direct.json()
    assert direct_data["provider"] == "gemini"
    assert direct_data["solved"] == 1
    assert direct_data["items"][0]["answer_index"] == 1
    assert direct_data["items"][0]["answer_letter"] == "B"

    # 5. Batch apply: unsolved succeeds, held without release_hold reports error (without blocking valid item),
    #    official-keyed preserves official key, and held with release_hold=True releases & queues.
    apply_res = client.post(
        "/api/admin/cc/solver/apply",
        json={
            "items": [
                {
                    "question_id": ids["missing"],
                    "appearance_id": by_id[ids["missing"]]["appearance_id"],
                    "answer_index": 1,
                    "explanation": "Option B is verified because the constitutional rule directly states it.",
                    "preserve_official_key": False,
                    "release_hold": False,
                },
                {
                    "question_id": ids["held"],
                    "appearance_id": by_id[ids["held"]]["appearance_id"],
                    "answer_index": 0,
                    "explanation": "Option A is verified after checking the original textbook reference.",
                    "preserve_official_key": False,
                    "release_hold": False,
                },
                {
                    "question_id": ids["keyed"],
                    "appearance_id": by_id[ids["keyed"]]["appearance_id"],
                    "answer_index": 1,
                    "explanation": "Provisional worked solution showing Option B is factually correct even though the official key lists A.",
                    "preserve_official_key": True,
                    "release_hold": False,
                },
            ]
        },
        headers=owner_headers,
    )
    assert apply_res.status_code == 200, apply_res.text
    ar = apply_res.json()
    assert ar["applied"] == 2
    assert ar["errors"] == 1
    res_map = {r["question_id"]: r for r in ar["results"]}
    assert res_map[ids["missing"]]["status"] == "queued"
    assert res_map[ids["held"]]["status"] == "error"
    assert res_map[ids["keyed"]]["status"] == "queued"
    assert res_map[ids["keyed"]]["preserved_official_key"] is True
    assert res_map[ids["keyed"]]["official_key_conflict"] is True

    # Official key stays untouched while provisional solution holds scoring and logs conflict
    keyed_row = conn.execute(
        "SELECT status, answer_text, answer_source FROM canonical_questions WHERE id=%s",
        (ids["keyed"],),
    ).fetchone()
    assert keyed_row[0] == "held"
    assert keyed_row[1] == "Alpha"
    assert keyed_row[2] == "official"
    conflict_events = conn.execute(
        "SELECT count(*) FROM contribution_events WHERE action='admin_solution_key_conflict' AND detail->>'question'=%s",
        (ids["keyed"],),
    ).fetchone()[0]
    assert conflict_events == 1

    # Immutable revision snapshot was recorded
    rev_count = conn.execute(
        "SELECT count(*) FROM question_revisions WHERE canonical_id=%s",
        (ids["missing"],),
    ).fetchone()[0]
    assert rev_count >= 1

    # Now apply held question with release_hold=True
    release_res = client.post(
        "/api/admin/cc/solver/apply",
        json={
            "items": [
                {
                    "question_id": ids["held"],
                    "appearance_id": by_id[ids["held"]]["appearance_id"],
                    "answer_index": 0,
                    "explanation": "Option A is verified after checking the original textbook reference.",
                    "preserve_official_key": False,
                    "release_hold": True,
                }
            ]
        },
        headers=owner_headers,
    )
    assert release_res.status_code == 200, release_res.text
    rr = release_res.json()
    assert rr["applied"] == 1
    assert rr["errors"] == 0
    assert conn.execute("SELECT status FROM canonical_questions WHERE id=%s", (ids["held"],)).fetchone()[0] == "live"
