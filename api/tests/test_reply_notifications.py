"""A5 publication paths on disposable PostgreSQL, executing as the app role."""
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from psycopg.types.json import Jsonb

from app.config import settings
from app.db import cursor
from app.routers import discussions, moderation, study_posts
from app.services.reply_notifications import notify_reply
from test_discussions import database, client, question, create as discussion
from test_study_posts import ready, note


@asynccontextmanager
async def role():
    async with cursor() as cur:
        await cur.execute('SET LOCAL ROLE mpsc')
        await cur.execute('SELECT current_user AS role')
        assert (await cur.fetchone())['role'] == 'mpsc'
        yield cur


@pytest.fixture(autouse=True)
def application_role(client, database, monkeypatch):
    for module in (discussions, moderation, study_posts):
        monkeypatch.setattr(module, 'cursor', role)
    monkeypatch.setattr(settings, 'audience_gate_enabled', False)
    database[1].execute("INSERT INTO account_audience(user_id,category) SELECT id,'adult' FROM users")


def setup(client, actor, conn, surface, *, pending=False, reference=None):
    ready(conn, 'author')
    h = actor('author')
    if surface == 'note':
        response = note(client, h, **({'reference': reference} if reference else {}))
    else:
        response = discussion(client, h, 'cq_test')
    assert response.status_code == 201, response.text
    assert not response.json()['needs_approval']
    parent = response.json()['id']
    if not pending:
        ready(conn, 'outsider')
    else:
        conn.execute("INSERT INTO answer_reveals(user_id,canonical_id) VALUES('outsider','cq_test')")
    return parent


def reply(client, actor, surface, parent, *, user='outsider', key=None):
    h = actor(user)
    key = key or uuid4().hex
    if surface == 'note':
        return client.post(f'/api/community/study-posts/{parent}/replies',
                           headers={**h, 'Idempotency-Key': key},
                           json={'body': 'A synthetic reply for isolated notification checks.'})
    return discussion(client, h, 'cq_test', kind='reply', parent=parent, key=key)


def review(client, actor, pid, action='approve'):
    return client.post(f'/api/community/admin/posts/{pid}/action', headers=actor('owner'),
                       json={'action': action, **({'note': 'Synthetic rejection test.'} if action == 'reject' else {})})


def notices(conn, pid):
    return conn.execute('SELECT user_id,event_key,category,silent,discussion_question_id,message,discussion_post_id FROM review_notifications WHERE event_key=%s ORDER BY id', ('discussion-reply:'+str(pid),)).fetchall()


@pytest.mark.parametrize('surface', ['note', 'question'])
@pytest.mark.parametrize('pending', [False, True])
def test_published_once_replays_and_private_profile(client, actor, database, surface, pending):
    conn = database[1]
    parent = setup(client, actor, conn, surface, pending=pending)
    conn.execute("INSERT INTO creator_profiles(user_id,public) VALUES('author',false),('outsider',false)")
    key = uuid4().hex
    response = reply(client, actor, surface, parent, key=key)
    assert response.status_code == 201, response.text
    pid = response.json()['id']
    assert response.json()['needs_approval'] == pending
    assert len(notices(conn, pid)) == (0 if pending else 1)
    if pending:
        assert review(client, actor, pid).status_code == 200
        assert review(client, actor, pid).status_code == 409
    replay = reply(client, actor, surface, parent, key=key)
    assert replay.status_code == 201 and replay.json()['replayed']
    # A helper replay also retains the event receipt and cannot mint a duplicate.
    async def replay_notice():
        async with role() as cur:
            await notify_reply(cur, pid)
    client.portal.call(replay_notice)
    rows = notices(conn, pid)
    assert len(rows) == 1
    assert rows[0][:4] == ('author', 'discussion-reply:'+str(pid), 'discussions', False)
    assert rows[0][4] == ('cq_test' if surface == 'question' else None)
    assert rows[0][6] == (pid if surface == 'question' else parent)
    assert 'synthetic' not in rows[0][5].lower()  # No reply body in the notice.


@pytest.mark.parametrize('surface', ['note', 'question'])
@pytest.mark.parametrize('pending', [False, True])
@pytest.mark.parametrize('muted', [False, True])
def test_preferences_keep_silent_history(client, actor, database, surface, pending, muted):
    conn = database[1]
    parent = setup(client, actor, conn, surface, pending=pending)
    conn.execute("INSERT INTO inbox_preferences(user_id,in_app) VALUES('author',%s)",
                 (Jsonb({'discussions': not muted, 'system': muted}),))
    response = reply(client, actor, surface, parent)
    assert response.status_code == 201, response.text
    pid = response.json()['id']
    if pending:
        assert review(client, actor, pid).status_code == 200
    assert len(notices(conn, pid)) == 1
    assert notices(conn, pid)[0][2:4] == ('discussions', muted)


@pytest.mark.parametrize('surface', ['note', 'question'])
@pytest.mark.parametrize('state', ['parent_hidden', 'parent_pending', 'parent_before_fix',
                                  'reply_hidden', 'reply_before_fix', 'block_recipient',
                                  'block_sender', 'recipient_closed', 'recipient_under18',
                                  'sender_under18', 'recipient_undeclared', 'recipient_busy'])
def test_approval_rechecks_visibility(client, actor, database, monkeypatch, surface, state):
    conn = database[1]
    parent = setup(client, actor, conn, surface, pending=True)
    response = reply(client, actor, surface, parent)
    assert response.status_code == 201, response.text
    pid = response.json()['id']
    assert not notices(conn, pid)
    if state.startswith('parent_'):
        column = {'parent_hidden': 'hidden', 'parent_pending': 'needs_approval', 'parent_before_fix': 'before_fix'}[state]
        conn.execute('UPDATE posts SET '+column+'=true WHERE id=%s', (parent,))
    elif state.startswith('reply_'):
        column = {'reply_hidden': 'hidden', 'reply_before_fix': 'before_fix'}[state]
        conn.execute('UPDATE posts SET '+column+'=true WHERE id=%s', (pid,))
    elif state.startswith('block_'):
        pair = ('author', 'outsider') if state == 'block_recipient' else ('outsider', 'author')
        conn.execute('INSERT INTO creator_blocks(user_id,blocked_id) VALUES(%s,%s)', pair)
    elif state == 'recipient_closed':
        conn.execute("UPDATE users SET closed_at=now(),email=NULL,password_hash=NULL,name=NULL,avatar=NULL,email_verified_at=NULL,contribution_public=false WHERE id='author'")
    elif state in {'recipient_under18', 'sender_under18', 'recipient_undeclared'}:
        conn.execute('UPDATE audience_processing_policy SET enabled=true')
        monkeypatch.setattr(settings, 'audience_gate_enabled', True)
        if state == 'recipient_undeclared':
            conn.execute("DELETE FROM account_audience WHERE user_id='author'")
        else:
            conn.execute("UPDATE account_audience SET category='under18' WHERE user_id=%s",
                         ('outsider' if state == 'sender_under18' else 'author',))
    # Hold an actual concurrent row lock to prove delivery does not delay approval.
    with conn.transaction():
        if state == 'recipient_busy':
            conn.execute("SELECT id FROM users WHERE id='author' FOR UPDATE")
        reviewed = review(client, actor, pid)
        assert reviewed.status_code == 200, reviewed.text
    assert not notices(conn, pid)
    assert review(client, actor, pid).status_code == 409


@pytest.mark.parametrize('surface', ['note', 'question'])
def test_rejection_and_self_reply_do_not_notify(client, actor, database, surface):
    conn = database[1]
    parent = setup(client, actor, conn, surface, pending=True)
    response = reply(client, actor, surface, parent)
    pid = response.json()['id']
    assert review(client, actor, pid, 'reject').status_code == 200
    assert not notices(conn, pid)
    own = reply(client, actor, surface, parent, user='author')
    assert own.status_code == 201, own.text
    assert not notices(conn, own.json()['id'])


@pytest.mark.parametrize('surface', ['note', 'question'])
@pytest.mark.parametrize('pending', [False, True])
def test_question_gate_suppresses_notice_for_recipient_in_mock(client, actor, database, surface, pending):
    conn = database[1]
    parent = setup(client, actor, conn, surface, pending=pending,
                   reference={'kind': 'question', 'id': 'cq_test'})
    conn.execute("INSERT INTO mock_sessions(id,user_id,collection_id,question_ids,duration_seconds) VALUES(%s,'author','udc',%s,600)",
                 (uuid4().hex, ['cq_test']))
    response = reply(client, actor, surface, parent)
    assert response.status_code == 201, response.text
    pid = response.json()['id']
    if pending:
        assert review(client, actor, pid).status_code == 200
    assert not notices(conn, pid)


@pytest.mark.parametrize('surface', ['note', 'question'])
@pytest.mark.parametrize('pair', [('author', 'outsider'), ('outsider', 'author')])
def test_blocked_immediate_request_is_unavailable(client, actor, database, surface, pair):
    conn = database[1]
    parent = setup(client, actor, conn, surface)
    conn.execute("INSERT INTO creator_profiles(user_id,public) VALUES('author',false),('outsider',false)")
    conn.execute('INSERT INTO creator_blocks(user_id,blocked_id) VALUES(%s,%s)', pair)
    response = reply(client, actor, surface, parent)
    assert response.status_code == 404, response.text
    assert conn.execute('SELECT count(*) FROM posts WHERE parent_id=%s', (parent,)).fetchone() == (0,)


@pytest.mark.parametrize('state', ['private_exam', 'undisclosed_question', 'assessment_locked'])
def test_linked_note_recipient_reference_gate(client, actor, database, question, state):
    conn = database[1]
    qid = question[0]
    conn.execute("INSERT INTO answer_reveals(user_id,canonical_id) VALUES('author',%s),('outsider',%s)", (qid, qid))
    reference = {'kind': 'exam', 'id': 'udc'} if state == 'private_exam' else {'kind': 'question', 'id': qid}
    parent = setup(client, actor, conn, 'note', pending=True, reference=reference)
    response = reply(client, actor, 'note', parent)
    assert response.status_code == 201, response.text
    pid = response.json()['id']
    if state == 'private_exam':
        conn.execute("UPDATE collections SET visibility='hidden' WHERE id='udc'")
    elif state == 'undisclosed_question':
        conn.execute("DELETE FROM answer_reveals WHERE user_id='author' AND canonical_id=%s", (qid,))
    else:
        conn.execute("INSERT INTO mock_sessions(id,user_id,collection_id,question_ids,duration_seconds) VALUES(%s,'author','udc',%s,600)", (uuid4().hex, [qid]))
    assert review(client, actor, pid).status_code == 200
    assert not notices(conn, pid)
