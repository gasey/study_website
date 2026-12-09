"""Community v3: open room posting, answers/acceptance and private study groups."""
import hashlib
from uuid import uuid4
from test_discussions import database, client  # noqa: F401  (module fixtures)

ROOM = 'room_test_exam'


def setup_room(conn):
    conn.execute("INSERT INTO collections(id,title,kind) VALUES(%s,'Synthetic exam room','exam') ON CONFLICT DO NOTHING", (ROOM,))
    for user in ['flagged', 'muted', 'asker', 'helper', 'gowner', 'goutsider', 'roomer']:
        conn.execute("INSERT INTO users(id,handle,email,role) VALUES (%s,%s,%s,'learner') ON CONFLICT DO NOTHING", (user, user, user + '@example.test'))
        token = hashlib.sha256(('test-session-' + user).encode()).hexdigest()
        conn.execute("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES (%s,%s,now()+interval '1 day') ON CONFLICT DO NOTHING", (token, user))


def post(client, h, body='A synthetic doubt about percentages and ratios.', key=None, **extra):
    payload = {'intent': 'doubt', 'body': body, **extra}
    if 'group_id' not in extra and 'room_id' not in extra:
        payload['room_id'] = ROOM
    return client.post('/api/community/threads', headers={**h, 'Idempotency-Key': key or uuid4().hex}, json=payload)


def answer(client, h, pid, body='Work it as a ratio first, then convert to a percentage.'):
    return client.post(f'/api/community/threads/{pid}/answers', headers={**h, 'Idempotency-Key': uuid4().hex}, json={'body': body})


def ids(client, **params):
    r = client.get('/api/community/threads', params=params)
    assert r.status_code == 200, r.text
    assert r.headers['cache-control'] == 'private, no-store'
    return [t['id'] for t in r.json()['items']]


def test_open_posting_validation_and_replay(client, actor, database):
    _, conn = database
    setup_room(conn)
    h = actor('author')
    # A brand-new account with no attempts posts at once: no 3-day / 50-answer gate.
    r = post(client, h)
    assert r.status_code == 201, r.text
    assert r.json()['needs_approval'] is False
    pid = r.json()['id']
    assert pid in ids(client, room=ROOM)
    assert pid in ids(client, room=ROOM, intent='doubt', sort='unanswered')
    key = uuid4().hex
    first = post(client, h, key=key, intent='post', body='Sharing a synthetic revision routine.')
    again = post(client, h, key=key, intent='post', body='Sharing a synthetic revision routine.')
    assert again.json() == {**first.json(), 'replayed': True}
    assert post(client, h, key=key, body='A different synthetic body for the same key.').status_code == 409
    assert post(client, h, room_id=ROOM, group_id=1).status_code == 422
    assert post(client, h, body='See https://example.test for the answer please').status_code == 422
    assert post(client, h, room_id='no_such_room').status_code == 404
    # Signed-out readers still need an account to post.
    client.cookies.clear()
    assert client.post('/api/community/threads', json={'intent': 'doubt', 'body': 'x' * 20, 'room_id': ROOM}).status_code in (401, 403)


def test_flagged_and_sanctioned_accounts_keep_their_restrictions(client, actor, database):
    _, conn = database
    setup_room(conn)
    conn.execute("INSERT INTO posts(canonical_id,kind,author_id,body,needs_approval) VALUES('cq_test','explanation','flagged','Synthetic pending explanation',true)")
    h = actor('flagged')
    r = post(client, h)
    assert r.status_code == 201 and r.json()['needs_approval'] is True
    action = conn.execute("INSERT INTO mod_actions(actor_id,action,target_user) VALUES('owner','mute','muted') RETURNING id").fetchone()[0]
    conn.execute("INSERT INTO sanctions(user_id,kind,step,action_id,starts_at,ends_at) VALUES('muted','mute',1,%s,now()-interval '1 minute',now()+interval '1 hour')", (action,))
    h = actor('muted')
    assert post(client, h).status_code == 403


def test_answers_accept_and_thread_order(client, actor, database):
    _, conn = database
    setup_room(conn)
    asker = actor('asker')
    pid = post(client, asker).json()['id']
    helper = actor('helper')
    first = answer(client, helper, pid)
    assert first.status_code == 201 and first.json()['needs_approval'] is False
    second = answer(client, helper, pid, 'A second synthetic answer with more steps.').json()['id']
    # Only the asker can accept.
    assert client.post(f'/api/community/threads/{pid}/accept', headers=helper, json={'answer_id': second}).status_code == 403
    asker = actor('asker')
    own = answer(client, asker, pid, 'The asker adds a synthetic follow-up answer.').json()['id']
    assert client.post(f'/api/community/threads/{pid}/accept', headers=asker, json={'answer_id': own}).status_code == 403
    r = client.post(f'/api/community/threads/{pid}/accept', headers=asker, json={'answer_id': second})
    assert r.status_code == 200 and r.json()['accepted'] == second
    t = client.get(f'/api/community/threads/{pid}').json()
    assert t['thread']['answered'] and t['thread']['answers'] == 3
    assert t['answers'][0]['id'] == second and t['answers'][0]['accepted']
    assert pid not in ids(client, room=ROOM, sort='unanswered')
    r = client.post(f'/api/community/threads/{pid}/accept', headers=asker, json={'answer_id': second, 'enabled': False})
    assert r.json()['accepted'] is None
    assert not client.get(f'/api/community/threads/{pid}').json()['thread']['answered']
    # Helpful votes reuse the study-post route.
    helper = actor('helper')
    v = client.post(f'/api/community/study-posts/{pid}/helpful', headers=helper, json={'enabled': True})
    assert v.status_code == 200, v.text


def test_study_groups_are_private_to_members(client, actor, database):
    _, conn = database
    setup_room(conn)
    owner = actor('gowner')
    g = client.post('/api/community/groups', headers=owner, json={'name': 'Synthetic UDC circle', 'exam_id': ROOM, 'weekly_goal': 50})
    assert g.status_code == 201, g.text
    group = g.json()
    gid, code = group['id'], group['invite_code']
    assert len(code) == 8 and group['members'][0]['is_you']
    pid = post(client, owner, group_id=gid, intent='post', body='Synthetic group plan for this week.').json()['id']
    assert pid in ids(client, group=gid)
    assert pid not in ids(client)  # never in the open room list
    feed = client.get('/api/community/feed', params={'content_version': 2}).json()
    assert pid not in [i['id'] for i in feed['items']]
    outsider = actor('goutsider')
    assert client.get('/api/community/threads', params={'group': gid}).status_code == 404
    assert client.get(f'/api/community/threads/{pid}').status_code == 404
    assert client.get(f'/api/community/study-posts/{pid}').status_code == 404
    assert client.get(f'/api/community/groups/{gid}').status_code == 404
    assert answer(client, outsider, pid).status_code == 404
    assert post(client, outsider, group_id=gid).status_code == 404
    joined = client.post('/api/community/groups/join', headers=outsider, json={'invite_code': code.lower()})
    assert joined.status_code == 200, joined.text
    assert joined.json()['invite_code'] is None  # only the owner sees the code
    assert len(joined.json()['members']) == 2
    assert pid in ids(client, group=gid)
    conn.execute("INSERT INTO attempts(user_id,canonical_id,chosen_text,correct,context) VALUES('goutsider','cq_test','A',true,'practice')")
    view = client.get(f'/api/community/groups/{gid}').json()
    assert view['answered_this_week'] >= 1
    assert client.post(f'/api/community/groups/{gid}/settings', headers=outsider, json={'weekly_goal': 99}).status_code == 403
    owner = actor('gowner')
    edited = client.post(f'/api/community/groups/{gid}/settings', headers=owner, json={'next_session': 'Sunday 7 pm quick mock'})
    assert edited.status_code == 200 and edited.json()['next_session'] == 'Sunday 7 pm quick mock'
    outsider = actor('goutsider')
    assert client.post(f'/api/community/groups/{gid}/leave', headers=outsider).status_code == 200
    assert client.get(f'/api/community/threads/{pid}').status_code == 404
    owner = actor('gowner')
    assert client.post(f'/api/community/groups/{gid}/leave', headers=owner).status_code == 200
    assert conn.execute('SELECT archived_at IS NOT NULL FROM study_groups WHERE id=%s', (gid,)).fetchone()[0]


def test_rooms_list_and_joined_scope(client, actor, database):
    _, conn = database
    setup_room(conn)
    h = actor('roomer')
    pid = post(client, h).json()['id']
    rooms = client.get('/api/community/rooms').json()['rooms']
    room = next(r for r in rooms if r['id'] == ROOM)
    assert room['posts_this_week'] >= 1 and room['joined'] is False
    assert pid not in ids(client, scope='joined')
    conn.execute('INSERT INTO user_exam_bookmarks(user_id,collection_id) VALUES(%s,%s)', ('roomer', ROOM))
    assert pid in ids(client, scope='joined')
    assert pid in ids(client, scope='mine')


def test_room_content_is_immutable(database):
    _, conn = database
    setup_room(conn)
    conn.execute("INSERT INTO users(id,handle,email) VALUES('immut','immut','immut@example.test') ON CONFLICT DO NOTHING")
    pid = conn.execute("INSERT INTO posts(kind,author_id,body,room_id,intent) VALUES('study','immut','Synthetic immutable room post',%s,'post') RETURNING id", (ROOM,)).fetchone()[0]
    try:
        conn.execute("UPDATE posts SET intent='doubt' WHERE id=%s", (pid,))
        raise AssertionError('intent changed')
    except Exception as error:
        assert 'immutable' in str(error)


def test_my_answers_lists_own_room_answers_and_accepted_total(client, actor, database):
    _, conn = database
    setup_room(conn)
    asker = actor('asker')
    pid = post(client, asker, body='Synthetic doubt title line\nWith more detail below it.').json()['id']
    helper = actor('helper')
    rid = answer(client, helper, pid).json()['id']
    asker = actor('asker')
    client.post(f'/api/community/threads/{pid}/accept', headers=asker, json={'answer_id': rid})
    actor('helper')
    mine = client.get('/api/community/answers/mine').json()
    row = next(r for r in mine['items'] if r['id'] == rid)
    assert row['thread_id'] == pid and row['accepted'] and row['thread_title'] == 'Synthetic doubt title line'
    assert row['room_title'] == 'Synthetic exam room' and mine['accepted_total'] >= 1
