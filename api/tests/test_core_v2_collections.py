"""Explicit practice routing and unchanged legacy UDC request compatibility."""
from uuid import uuid4
from contextlib import asynccontextmanager
import pytest
from app.db import cursor
from app.routers import study_sessions, questions, mocks
from test_mobile_companion import test_mobile_mock_deadline_and_filters as test_strict_deadline_as_app_role
from psycopg.types.json import Jsonb
from test_learning_workflows import learner
from test_study_sessions import seed


@asynccontextmanager
async def app_role_cursor():
    async with cursor() as cur:
        await cur.execute('SET LOCAL ROLE mpsc')
        await cur.execute('SELECT current_user AS role')
        assert (await cur.fetchone())['role'] == 'mpsc'
        yield cur


@pytest.fixture(autouse=True)
def application_role(client, monkeypatch):
    for module in (study_sessions, questions, mocks):
        monkeypatch.setattr(module, 'cursor', app_role_cursor)


def test_explicit_collections_legacy_retry_and_invalid_scope(client, actor, database):
    _, headers = learner(database, actor)
    conn = database[1]
    first_paper, first_ids = seed(database)
    other_paper, other_ids = seed(database)
    other = 'core-v2-' + uuid4().hex
    conn.execute("INSERT INTO collections(id,title,kind,visibility,live_version) VALUES(%s,'Synthetic second exam','exam','public',1)", (other,))
    conn.execute("DELETE FROM collection_papers WHERE collection_id='udc' AND paper_id=%s", (other_paper,))
    conn.execute("INSERT INTO collection_papers(collection_id,version,paper_id,section_path) VALUES(%s,1,%s,'papers')", (other, other_paper))
    conn.execute("INSERT INTO collection_sections(collection_id,version,path,title,position,query) VALUES(%s,1,'papers','Papers',0,%s)", (other, Jsonb({'paper_ids': [other_paper]})))
    created = []
    for collection, paper, ids in [('udc', first_paper, first_ids), (other, other_paper, other_ids)]:
        body = {'collection_id': collection, 'request_key': uuid4().hex, 'size': 10, 'filters': {'paper_id': paper}}
        response = client.post('/api/study-sessions', headers=headers, json=body)
        assert response.status_code == 200, response.text
        session = response.json()
        assert session['collection_id'] == collection
        assert set(session['question_ids']) == set(ids)
        assert {q['source_appearance']['paper_id'] for q in session['items']} == {paper}
        created.append(session['id'])
        if collection == 'udc':
            # Interrupted installed/legacy callers retain the same request hash.
            legacy = {key: value for key, value in body.items() if key != 'collection_id'}
            retry = client.post('/api/study-sessions', headers=headers, json=legacy)
            assert retry.status_code == 200 and retry.json()['id'] == session['id']
        recent = client.get('/api/study-sessions', headers=headers, params={'collection_id': collection}).json()['items']
        assert session['id'] in {item['id'] for item in recent}
        assert all(item['collection_id'] == collection for item in recent)
    assert created[1] not in {item['id'] for item in client.get('/api/study-sessions', headers=headers).json()['items']}
    invalid = client.post('/api/study-sessions', headers=headers, json={**body, 'collection_id': 'missing-exam', 'request_key': uuid4().hex})
    assert invalid.status_code == 404
    empty = client.post('/api/study-sessions', headers=headers, json={**body, 'collection_id': '', 'request_key': uuid4().hex})
    assert empty.status_code == 422
