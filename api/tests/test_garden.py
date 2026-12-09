"""Finna Garden: read-only per-section growth, water (due) and wilting."""
from uuid import uuid4
from app.services import garden, mastery
from test_learning_loop import questions, attempt, run, due
from test_learning_workflows import learner


def taxonomy(conn):
    conn.execute("INSERT INTO review_taxonomy(id,label,level,version) VALUES('english','English','subject','test') ON CONFLICT DO NOTHING")
    conn.execute("INSERT INTO review_taxonomy(id,label,parent_id,level,version) VALUES('english/test','Synthetic topic','english','topic','test') ON CONFLICT DO NOTHING")


def test_stage_rules():
    assert garden.stage(0, 0, False) == 'seed'
    assert garden.stage(25, 3, False) == 'sprout'
    assert garden.stage(79, 0, False) == 'growing'
    assert garden.stage(90, 0, False) == 'blooming'
    # Blooming needs revision on time: anything due, or wilting, holds it back.
    assert garden.stage(90, 1, False) == 'growing'
    assert garden.stage(90, 0, True) == 'growing'


def test_garden_reads_mastery_due_and_wilting_without_writes(client, actor, database):
    conn = database[1]
    taxonomy(conn)
    user, h = learner(database, actor)
    _, ids = questions(database, 12)
    route = '/api/me/garden?subject=english&subject=no-such-subject'

    empty = client.get(route, headers=h)
    assert empty.status_code == 200, empty.text
    assert empty.headers['cache-control'] == 'private, no-store'
    [plot] = empty.json()['sections']  # inactive/unknown subjects are dropped
    assert plot['subject_id'] == 'english' and plot['stage'] == 'seed'
    assert plot['mastery_pct'] == 0 and plot['due'] == 0 and plot['idle_days'] is None
    assert plot['wilting'] is False
    assert 'not an exam-readiness score' in empty.json()['basis']

    # 10 of 12 right on the only topic: proficient (0.75 of one topic).
    for i, q in enumerate(ids):
        attempt(conn, user, q, correct=i < 10)
    run(client, mastery.refresh, user)
    due(conn, user, ids[10:])
    before = conn.execute('SELECT count(*) FROM review_items WHERE user_id=%s', (user,)).fetchone()[0]
    grown = client.get(route, headers=h).json()['sections'][0]
    assert grown['mastery_pct'] == 75 and grown['stage'] == 'growing'
    assert grown['due'] == 2 and grown['idle_days'] == 0 and grown['answered'] == 12
    assert conn.execute('SELECT count(*) FROM review_items WHERE user_id=%s', (user,)).fetchone()[0] == before

    conn.execute("UPDATE user_topic_mastery SET last_verified_activity_at=now()-interval '9 days' WHERE user_id=%s", (user,))
    wilted = client.get(route, headers=h).json()['sections'][0]
    assert wilted['wilting'] is True and wilted['idle_days'] == 9
    assert wilted['mastery_pct'] == 75  # growth is kept

    # Water one section: the review session holds only that subject's questions.
    other = client.post('/api/review-sessions', headers=h, json={'request_key': uuid4().hex, 'subject_ids': ['science']})
    assert other.status_code == 422
    assert client.post('/api/review-sessions', headers=h, json={'request_key': uuid4().hex, 'subject_ids': ['english'], 'item_type': 'vocab'}).status_code == 422
    water = client.post('/api/review-sessions', headers=h, json={'request_key': uuid4().hex, 'subject_ids': ['english', 'science']})
    assert water.status_code == 200, water.text
    assert sorted(water.json()['question_ids']) == sorted(ids[10:])
    assert client.post('/api/review-sessions', headers=h, json={'request_key': uuid4().hex, 'subject_ids': []}).status_code == 422

    assert client.get('/api/me/garden', headers=h).status_code == 422
    client.cookies.clear()
    assert client.get(route).status_code in (401, 403)
