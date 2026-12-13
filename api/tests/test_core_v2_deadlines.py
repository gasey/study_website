"""Exercise exact server-transaction boundaries, without sleeping or client clocks."""
from contextlib import asynccontextmanager
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.db import cursor
from app.routers import mocks
from test_completion_awards import mock_fixture
from test_learning_loop import questions
from test_learning_workflows import learner


@pytest.fixture
def clock(client, monkeypatch):
    state = {'id': None, 'elapsed': 0}

    @asynccontextmanager
    async def controlled_cursor():
        async with cursor() as cur:
            await cur.execute('SET LOCAL ROLE mpsc')
            await cur.execute('SELECT current_user AS role')
            assert (await cur.fetchone())['role'] == 'mpsc'
            if state['id']:
                # now() is constant inside this transaction. Anchor the synthetic
                # session to that same timestamp, including exact equality.
                await cur.execute('UPDATE mock_sessions SET started_at=now()-make_interval(secs=>%s) WHERE id=%s',
                                  (state['elapsed'], state['id']))
            yield cur

    monkeypatch.setattr(mocks, 'cursor', controlled_cursor)
    return state


def setup_case(client, actor, database, clock):
    user, headers = learner(database, actor)
    _, ids = questions(database, 2)
    mid, _ = mock_fixture(client, actor, database, user, ids)
    clock.update(id=mid, elapsed=599)
    url = '/api/mocks/' + mid
    saved = client.put(url+'/answers', headers=headers,
                       json={'question_id': ids[0], 'chosen_index': 1, 'position': 0})
    assert saved.status_code == 200, saved.text
    return user, headers, ids, mid, url


@pytest.mark.parametrize('elapsed,accepted,late', [
    (599, True, False), (600, False, False), (601, False, False),
    (619, False, False), (620, False, False), (621, False, True),
])
def test_answer_cutoff_submission_grace_and_replay(client, actor, database, clock,
                                                  elapsed, accepted, late):
    user, headers, ids, mid, url = setup_case(client, actor, database, clock)
    clock['elapsed'] = elapsed
    # A saved correct answer must survive any rejected late edit, while an
    # unsaved answer in the submission body is ignored after the answer cutoff.
    changed = client.put(url+'/answers', headers=headers,
                         json={'question_id': ids[0], 'chosen_index': 0, 'position': 0})
    assert changed.status_code == (200 if accepted else 409), changed.text
    body = {'answers': [{'question_id': qid, 'chosen_index': 0} for qid in ids]}
    response = client.post(url+'/submit', headers=headers, json=body)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result['late'] is late
    assert (result['n_correct'], result['n_wrong'], result['n_skipped']) == (
        (0, 2, 0) if accepted else (1, 0, 1))
    assert client.post(url+'/submit', headers=headers, json=body).status_code == 409
    conn = database[1]
    assert conn.execute('SELECT count(*) FROM attempts WHERE mock_id=%s', (mid,)).fetchone()[0] == (2 if accepted else 1)
    assert conn.execute('SELECT count(*) FROM mock_completion_rewards WHERE mock_id=%s', (mid,)).fetchone()[0] == (1 if accepted else 0)


def test_concurrent_save_and_duplicate_submit_are_serialized(client, actor, database, clock):
    _, headers, ids, mid, url = setup_case(client, actor, database, clock)
    clock['elapsed'] = 599
    body = {'answers': [{'question_id': qid, 'chosen_index': 1} for qid in ids]}
    with ThreadPoolExecutor(max_workers=3) as pool:
        save = pool.submit(client.put, url+'/answers', headers=headers,
                           json={'question_id': ids[1], 'chosen_index': 1, 'position': 1})
        submits = [pool.submit(client.post, url+'/submit', headers=headers, json=body) for _ in range(2)]
        assert save.result().status_code in {200, 404}
        responses = [future.result() for future in submits]
    assert sorted(response.status_code for response in responses) == [200, 409]
    result = next(response.json() for response in responses if response.status_code == 200)
    assert result['n_correct'] == 2
    conn = database[1]
    assert conn.execute('SELECT count(*) FROM attempts WHERE mock_id=%s', (mid,)).fetchone()[0] == 2
    assert conn.execute('SELECT count(*) FROM mock_completion_rewards WHERE mock_id=%s', (mid,)).fetchone()[0] == 1
