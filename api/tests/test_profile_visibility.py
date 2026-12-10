"""Per-field public-profile switches (0156), room/following boards, group privacy."""
from functools import partial
from uuid import uuid4
import pytest
from app.services import weekly_boards
from test_learning_loop import run
from test_creator_profiles import opt_in

ROOM = 'room_vis_exam'


@pytest.fixture(autouse=True)
def clean(database):
    conn = database[1]
    conn.execute('DELETE FROM creator_follows')
    conn.execute('DELETE FROM creator_blocks')
    conn.execute('DELETE FROM creator_profiles')
    conn.execute('UPDATE reward_profiles SET board_public=false')
    conn.execute("INSERT INTO collections(id,title,kind,visibility) VALUES(%s,'Synthetic room exam','exam','public') ON CONFLICT DO NOTHING", (ROOM,))


def save(conn, user, room=True):
    if room:
        conn.execute('INSERT INTO user_exam_bookmarks(user_id,collection_id,is_primary) VALUES(%s,%s,true) ON CONFLICT DO NOTHING', (user, ROOM))


def board_user(conn, xp, room=True):
    uid = 'vis-' + uuid4().hex[:12]
    conn.execute('INSERT INTO users(id,handle,email) VALUES(%s,%s,%s)', (uid, uid, uid + '@example.test'))
    conn.execute('INSERT INTO reward_profiles(user_id,board_public) VALUES(%s,true)', (uid,))
    conn.execute("INSERT INTO reward_ledger(user_id,event_key,kind,xp,points,note) VALUES(%s,%s,'adjustment',%s,0,'Isolated board fixture')", (uid, uuid4().hex, xp))
    save(conn, uid, room)
    return uid


def test_defaults_patch_and_profile_enforcement(client, actor, database):
    conn = database[1]
    opt_in(client, actor)
    save(conn, 'author')
    h = actor('author')
    s = client.get('/api/creators/settings').json()
    assert (s['show_exams'], s['show_posts'], s['show_progress'], s['show_garden']) == (True, True, False, False)

    actor('outsider')
    p = client.get('/api/creators/author').json()
    assert [e['id'] for e in p['target_exams']] == [ROOM]
    assert p['public_progress'] is None and p['garden'] is None
    assert 'progress' not in p
    assert any(i['id'] == 'author' and i['target_exams'] for i in client.get('/api/creators?q=author').json()['items'])

    h = actor('author')
    assert client.patch('/api/creators/visibility', headers=h, json={}).status_code == 422
    r = client.patch('/api/creators/visibility', headers=h, json={'show_exams': False, 'show_posts': False, 'show_progress': True, 'show_garden': True})
    assert r.status_code == 200, r.text
    assert r.json() == {'show_exams': False, 'show_posts': False, 'show_progress': True, 'show_garden': True}
    # Omitted fields keep their value.
    assert client.patch('/api/creators/visibility', headers=h, json={'show_garden': False}).json()['show_progress'] is True
    # The owner still sees everything on their own profile.
    own = client.get('/api/creators/author').json()
    assert own['target_exams'] and own['visibility']['show_exams'] is False

    actor('outsider')
    p = client.get('/api/creators/author').json()
    assert p['target_exams'] == [] and p['garden'] is None
    assert isinstance(p['public_progress'], list)
    assert p['activity']['posts_count'] is None and p['activity']['answers_count'] is None
    hidden = client.get('/api/creators/author/activity?tab=posts').json()
    assert hidden['items'] == [] and hidden['hidden'] is True
    listed = [i for i in client.get('/api/creators?q=author').json()['items'] if i['id'] == 'author']
    assert listed and listed[0]['target_exams'] == []
    client.cookies.clear()
    assert client.patch('/api/creators/visibility', json={'show_exams': True}).status_code in (401, 403)


def test_group_posts_never_reach_a_public_profile(client, actor, database):
    conn = database[1]
    opt_in(client, actor)
    conn.execute("INSERT INTO study_groups(name,invite_code,created_by) VALUES('Synthetic private group','ABCDEFGH','author')")
    gid = conn.execute("SELECT id FROM study_groups WHERE invite_code='ABCDEFGH'").fetchone()[0]
    conn.execute("INSERT INTO study_group_members(group_id,user_id,role) VALUES(%s,'author','owner')", (gid,))
    for body, group in [('A synthetic public room post body.', None), ('A synthetic private group post body.', gid)]:
        conn.execute("""INSERT INTO posts(kind,author_id,body,source_context,needs_approval,request_key,request_hash,group_id,room_id,intent)
          VALUES('study','author',%s,'{}'::jsonb,false,%s,'x',%s,%s,'post')""", (body, uuid4().hex, group, None if group else ROOM))
    actor('outsider')
    bodies = [i['body'] for i in client.get('/api/creators/author/activity?tab=posts').json()['items']]
    assert 'A synthetic private group post body.' not in bodies
    assert client.get('/api/creators/author').json()['activity']['posts_count'] == 1


def test_room_and_following_boards(client, actor, database):
    conn = database[1]
    inside = board_user(conn, 120)
    hidden = board_user(conn, 110)
    outside = board_user(conn, 130, room=False)
    conn.execute('INSERT INTO creator_profiles(user_id,show_exams) VALUES(%s,false)', (hidden,))
    viewer = board_user(conn, 50)

    room = run(client, partial(weekly_boards.xp, room=ROOM), viewer)
    handles = [r['handle'] for r in room['items']]
    assert inside in handles and viewer in handles
    assert outside not in handles  # did not save this exam
    assert hidden not in handles   # saved it but hides their exams
    assert room['scope'] == {'kind': 'room', 'room': ROOM}

    conn.execute('INSERT INTO creator_follows(follower_id,creator_id) VALUES(%s,%s)', (viewer, outside))
    following = run(client, partial(weekly_boards.xp, following=True), viewer)
    assert sorted(r['handle'] for r in following['items']) == sorted([outside, viewer])

    # The default league board is unchanged.
    assert run(client, weekly_boards.xp, viewer)['scope'] == {'kind': 'league'}

    # Route contract.
    actor('outsider')
    assert client.get('/api/rewards/leaderboard', params={'contract': 2, 'room': ROOM}).status_code == 200
    assert client.get('/api/rewards/leaderboard', params={'contract': 2, 'room': 'no_such_exam'}).status_code == 404
    assert client.get('/api/rewards/leaderboard', params={'contract': 1, 'room': ROOM}).status_code == 422
    assert client.get('/api/rewards/leaderboard', params={'contract': 2, 'room': ROOM, 'scope': 'following'}).status_code == 422
    client.cookies.clear()
    assert client.get('/api/rewards/leaderboard', params={'contract': 2, 'scope': 'following'}).status_code == 401


def test_room_answers_listed_group_answers_never(client, actor, database):
    conn = database[1]
    opt_in(client, actor)
    conn.execute("INSERT INTO study_groups(name,invite_code,created_by) VALUES('Synthetic answer group','HJKLMNPQ','outsider')")
    gid = conn.execute("SELECT id FROM study_groups WHERE invite_code='HJKLMNPQ'").fetchone()[0]

    def thread(group):
        return conn.execute("""INSERT INTO posts(kind,author_id,body,source_context,needs_approval,request_key,request_hash,group_id,room_id,intent)
          VALUES('study','outsider',%s,'{}'::jsonb,false,%s,'x',%s,%s,'doubt') RETURNING id""",
          ('Synthetic thread title line\nmore body', uuid4().hex, group, None if group else ROOM)).fetchone()[0]

    for parent, body in [(thread(None), 'A synthetic answer in the open room.'), (thread(gid), 'A synthetic answer inside the private group.')]:
        conn.execute("""INSERT INTO posts(kind,parent_id,author_id,body,source_context,needs_approval,request_key,request_hash)
          VALUES('study',%s,'author',%s,'{}'::jsonb,false,%s,'x')""", (parent, body, uuid4().hex))
    actor('outsider')
    items = client.get('/api/creators/author/activity?tab=answers').json()['items']
    assert [i['body'] for i in items] == ['A synthetic answer in the open room.']
    assert items[0]['room_id'] == ROOM and items[0]['thread_title'] == 'Synthetic thread title line'
    h = actor('author')
    client.patch('/api/creators/visibility', headers=h, json={'show_posts': False})
    actor('outsider')
    assert client.get('/api/creators/author/activity?tab=answers').json()['hidden'] is True
