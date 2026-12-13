"""Multi-select practice filters: subject_ids, topic_ids, years, answer_statuses, repeats_only."""


def test_multi_select_practice_filters(client):
    r1 = client.get(
        "/api/questions",
        params=[
            ("pool", "all"),
            ("answer_statuses", "official"),
            ("answer_statuses", "verified"),
            ("years", "2021"),
            ("years", "2023"),
            ("repeats_only", "true"),
            ("limit", "10"),
        ],
    )
    assert r1.status_code == 200, r1.text
    body = r1.json()
    assert "items" in body and "total" in body

    r2 = client.get(
        "/api/questions",
        params=[
            ("subject_ids", "english"),
            ("subject_ids", "gk-gs"),
            ("limit", "10"),
        ],
    )
    assert r2.status_code == 200, r2.text

    r_bad = client.get(
        "/api/questions",
        params=[("answer_statuses", "not-a-valid-status")],
    )
    assert r_bad.status_code == 422

    r_bad_year = client.get(
        "/api/questions",
        params=[("years", "1800")],
    )
    assert r_bad_year.status_code == 422


def test_exam_family_multi_collection_ids(client):
    r_fam = client.get(
        "/api/questions",
        params=[
            ("collection_ids", "udc"),
            ("collection_ids", "assistant"),
            ("collection_ids", "assistant-udc-combined"),
            ("limit", "10"),
        ],
    )
    assert r_fam.status_code == 200, r_fam.text
    body = r_fam.json()
    assert "items" in body and "total" in body
    ids = [q["id"] for q in body["items"]]
    assert len(ids) == len(set(ids)), "family query must deduplicate canonical questions"

    r_bad = client.get(
        "/api/questions",
        params=[("collection_ids", "group-b")],
    )
    assert r_bad.status_code == 422
