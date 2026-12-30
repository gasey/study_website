"""Community v3: exam rooms, open doubts/posts and private study groups.

Owner-approved 10 December 2026 (full Finna Community design + backend).
Room and group threads are questionless `study` posts, so helpful votes
(/study-posts/{id}/helpful), reports, withdrawal and the moderation queue keep
their existing lifecycle. What changes here is the posting gate: a registered,
unrestricted account may post in a room or group at once. Daily limits,
sanctions, reports and the approval queue for flagged or pending accounts still
apply."""
import hashlib
import json
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from psycopg.types.json import Jsonb

from ..db import cursor
from ..deps import current_user, require_account
from ..services import audience
from ..services import study_posts as notes
from ..services.community_policy import account_lock, helpful_count, posting_guard
from .discussions import event
from .materials import write_guard

router = APIRouter(tags=['community rooms'])
User = Annotated[str, Depends(current_user)]
Account = Annotated[str, Depends(require_account)]
WEEK_START = "(date_trunc('week',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')"
INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class Thread(Strict):
    intent: Literal['doubt', 'post']
    body: str = Field(min_length=10, max_length=5000)
    room_id: str | None = Field(default=None, min_length=1, max_length=200)
    group_id: int | None = Field(default=None, ge=1)
    question_id: str | None = Field(default=None, min_length=1, max_length=200)

    @field_validator('body')
    @classmethod
    def text_only(cls, value):
        return notes.clean_body(value)

    @model_validator(mode='after')
    def one_place(self):
        if (self.room_id is None) == (self.group_id is None):
            raise ValueError('Post to one exam room or one study group')
        return self


class Answer(Strict):
    body: str = Field(min_length=10, max_length=5000)

    @field_validator('body')
    @classmethod
    def text_only(cls, value):
        return notes.clean_body(value)


class Accept(Strict):
    answer_id: int = Field(ge=1)
    enabled: bool = True


class NewGroup(Strict):
    name: str = Field(min_length=3, max_length=60)
    exam_id: str | None = Field(default=None, min_length=1, max_length=200)
    weekly_goal: int = Field(default=300, ge=10, le=5000)


class GroupEdit(Strict):
    name: str | None = Field(default=None, min_length=3, max_length=60)
    weekly_goal: int | None = Field(default=None, ge=10, le=5000)
    next_session: str | None = Field(default=None, max_length=140)


class Join(Strict):
    invite_code: str = Field(min_length=8, max_length=8)


async def private(response: Response):
    response.headers['Cache-Control'] = 'private, no-store'


def visible_sql(alias='p'):
    """Top-level thread visibility for this reader (bound as %(user)s)."""
    return f"""{alias}.parent_id IS NULL AND {alias}.kind='study' AND {alias}.intent IS NOT NULL
      AND NOT {alias}.hidden AND NOT {alias}.before_fix AND (NOT {alias}.needs_approval OR {alias}.author_id=%(user)s)
      AND ({alias}.group_id IS NULL OR EXISTS(SELECT 1 FROM study_group_members gm WHERE gm.group_id={alias}.group_id AND gm.user_id=%(user)s))
      AND {audience.subject_sql(alias + '.author_id', team=True)}
      AND NOT EXISTS(SELECT 1 FROM creator_blocks b WHERE (b.user_id=%(user)s AND b.blocked_id={alias}.author_id)
        OR (b.user_id={alias}.author_id AND b.blocked_id=%(user)s))
      AND NOT EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=%(user)s AND ub.blocked_user_id={alias}.author_id)
      AND NOT EXISTS(SELECT 1 FROM user_hidden_content uh WHERE uh.user_id=%(user)s AND uh.target_type IN ('thread', 'post', 'community_post') AND uh.target_id={alias}.id::text)"""


ANSWER_VISIBLE = """r.parent_id=p.id AND NOT r.hidden AND NOT r.before_fix AND (NOT r.needs_approval OR r.author_id=%(user)s)
  AND NOT EXISTS(SELECT 1 FROM creator_blocks b WHERE (b.user_id=%(user)s AND b.blocked_id=r.author_id)
    OR (b.user_id=r.author_id AND b.blocked_id=%(user)s))
  AND NOT EXISTS(SELECT 1 FROM user_blocks ub WHERE ub.blocker_id=%(user)s AND ub.blocked_user_id=r.author_id)
  AND NOT EXISTS(SELECT 1 FROM user_hidden_content uh WHERE uh.user_id=%(user)s AND uh.target_type IN ('answer', 'post', 'reply', 'thread') AND uh.target_id=r.id::text)"""


async def card(cur, pid, user):
    """One thread as the reader may see it. A doubt that links a question the
    reader has not answered keeps the existing gate: the question shows, the
    discussion text does not."""
    locked = False
    try:
        row = await notes.visible(cur, pid, user)
    except HTTPException as error:
        if error.status_code != 403:
            return None
        locked = True
        await cur.execute(
            '''SELECT p.id,p.kind,p.parent_id,p.room_id,p.group_id,p.intent,p.accepted,p.author_id,p.author_id=%s AS is_author,
              p.needs_approval,p.created_at,p.source_context,u.avatar,COALESCE(u.handle,'Learner') AS author
              FROM posts p LEFT JOIN users u ON u.id=p.author_id WHERE p.id=%s''', (user, pid))
        row = await cur.fetchone()
        if not row:
            return None
        ref = (row.pop('source_context') or {}).get('study_reference') or {}
        await cur.execute("SELECT question FROM canonical_questions WHERE id=%s", (ref.get('id'),))
        q = await cur.fetchone()
        row.update(body=None, helpful=0, voted=False, author_profile_id=None, author_tier=None,
                   reference={'kind': 'question', 'id': ref.get('id'), 'label': q['question'] if q else None,
                              'url': '/bank/' + str(ref.get('id'))})
    await cur.execute(
        '''SELECT (SELECT count(*)::int FROM posts r WHERE ''' + ANSWER_VISIBLE + ''') AS answers,
          EXISTS(SELECT 1 FROM posts r WHERE ''' + ANSWER_VISIBLE + ''' AND r.accepted) AS answered,
          (SELECT title FROM collections WHERE id=p.room_id) AS room_title,
          (SELECT name FROM study_groups WHERE id=p.group_id) AS group_name
          FROM posts p WHERE p.id=%(pid)s''', {'user': user, 'pid': pid})
    extra = await cur.fetchone()
    row.update(extra, locked=locked)
    row.pop('author_id', None)
    return row


@router.get('/rooms', dependencies=[Depends(private)])
async def rooms(user: User):
    async with cursor() as cur:
        await cur.execute(
            '''SELECT c.id,c.title,
              EXISTS(SELECT 1 FROM user_exam_bookmarks b WHERE b.user_id=%(user)s AND b.collection_id=c.id) AS joined,
              (SELECT count(*)::int FROM user_exam_bookmarks b WHERE b.collection_id=c.id) AS members,
              (SELECT count(*)::int FROM posts p WHERE p.room_id=c.id AND p.parent_id IS NULL AND NOT p.hidden
                 AND NOT p.needs_approval AND p.created_at>=''' + WEEK_START + ''') AS posts_this_week
              FROM collections c WHERE c.kind='exam' AND c.visibility='public'
              ORDER BY joined DESC,posts_this_week DESC,members DESC,c.title''', {'user': user})
        return {'rooms': await cur.fetchall()}


@router.get('/threads', dependencies=[Depends(private)])
async def threads(user: User,
                  room: str | None = Query(None, max_length=200),
                  group: int | None = Query(None, ge=1),
                  intent: Literal['doubt', 'post'] | None = None,
                  scope: Literal['all', 'mine', 'following', 'joined'] = 'all',
                  sort: Literal['newest', 'helpful', 'unanswered'] = 'newest',
                  limit: int = Query(20, ge=1, le=50), offset: int = Query(0, ge=0, le=100000)):
    params = {'user': user, 'room': room, 'group': group, 'intent': intent, 'limit': limit + 1, 'offset': offset}
    where = [visible_sql()]
    async with cursor() as cur:
        if group is not None:
            await cur.execute('SELECT 1 FROM study_group_members WHERE group_id=%s AND user_id=%s', (group, user))
            if not await cur.fetchone():
                raise HTTPException(404, 'Study group not found')
            where.append('p.group_id=%(group)s')
        elif room is not None:
            where.append('p.room_id=%(room)s')
        else:
            where.append('p.group_id IS NULL')
        if intent:
            where.append('p.intent=%(intent)s')
        if scope == 'mine':
            where.append('p.author_id=%(user)s')
        elif scope == 'following':
            where.append('''EXISTS(SELECT 1 FROM creator_follows f JOIN creator_profiles cp ON cp.user_id=f.creator_id AND cp.public
              WHERE f.follower_id=%(user)s AND f.creator_id=p.author_id)''')
        elif scope == 'joined':
            where.append('p.room_id IN (SELECT collection_id FROM user_exam_bookmarks WHERE user_id=%(user)s)')
        if sort == 'unanswered':
            where.append("p.intent='doubt' AND NOT EXISTS(SELECT 1 FROM posts r WHERE r.parent_id=p.id AND r.accepted AND NOT r.hidden)")
        order = (helpful_count() + ' DESC,p.created_at DESC,p.id DESC') if sort == 'helpful' else 'p.created_at DESC,p.id DESC'
        await cur.execute('SELECT p.id FROM posts p WHERE ' + ' AND '.join(where) + ' ORDER BY ' + order
                          + ' LIMIT %(limit)s OFFSET %(offset)s', params)
        ids = [r['id'] for r in await cur.fetchall()]
        items = [c for c in [await card(cur, pid, user) for pid in ids[:limit]] if c]
    return {'items': items, 'has_more': len(ids) > limit}


@router.post('/threads', status_code=201, dependencies=[Depends(private)])
async def create_thread(body: Thread, request: Request, user: Account,
                        idempotency_key: Annotated[str, Header(min_length=16, max_length=100)]):
    await write_guard(request, user)
    digest = hashlib.sha256(json.dumps(body.model_dump(), sort_keys=True).encode()).hexdigest()
    async with cursor() as cur:
        await cur.execute('SELECT pg_advisory_xact_lock(hashtext(%s))', ('discussion:' + user,))
        await cur.execute('SELECT id,request_hash,needs_approval FROM posts WHERE author_id=%s AND request_key=%s', (user, idempotency_key))
        old = await cur.fetchone()
        if old:
            if old['request_hash'] != digest:
                raise HTTPException(409, 'This request key belongs to a different post')
            return {'id': old['id'], 'needs_approval': old['needs_approval'], 'replayed': True}
        state = await posting_guard(cur, user)
        if body.room_id:
            await cur.execute("SELECT 1 FROM collections WHERE id=%s AND kind='exam' AND visibility='public'", (body.room_id,))
            if not await cur.fetchone():
                raise HTTPException(404, 'Exam room not found')
        else:
            await cur.execute('SELECT 1 FROM study_group_members m JOIN study_groups g ON g.id=m.group_id '
                              'WHERE m.group_id=%s AND m.user_id=%s AND g.archived_at IS NULL', (body.group_id, user))
            if not await cur.fetchone():
                raise HTTPException(404, 'Study group not found')
        context = {}
        if body.question_id:
            resolved = await notes.reference(cur, {'kind': 'question', 'id': body.question_id}, user)
            context = {'study_reference': {'kind': 'question', 'id': resolved['id']}}
        # Open posting: only accounts already flagged or awaiting review wait for approval.
        needs_approval = bool(state.get('repeat_flagged') or state.get('pending'))
        await cur.execute(
            '''INSERT INTO posts(kind,author_id,body,source_context,needs_approval,request_key,request_hash,room_id,group_id,intent)
              VALUES('study',%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',
            (user, body.body, Jsonb(context), needs_approval, idempotency_key, digest, body.room_id, body.group_id, body.intent))
        pid = (await cur.fetchone())['id']
        await event(cur, None, user, 'room_thread_created', pid,
                    {'needs_approval': needs_approval, 'room_id': body.room_id, 'group_id': body.group_id, 'intent': body.intent})
    return {'id': pid, 'needs_approval': needs_approval, 'replayed': False}


@router.get('/threads/{pid}', dependencies=[Depends(private)])
async def thread(pid: int, user: User):
    async with cursor() as cur:
        head = await card(cur, pid, user)
        if not head or head['parent_id'] or not head.get('intent'):
            raise HTTPException(404, 'Thread not found')
        answers = []
        if not head['locked']:
            await cur.execute('SELECT r.id FROM posts p JOIN posts r ON ' + ANSWER_VISIBLE + ' WHERE p.id=%(pid)s '
                              'ORDER BY r.accepted DESC,r.created_at,r.id LIMIT 200', {'user': user, 'pid': pid})
            for r in await cur.fetchall():
                try:
                    answers.append(await notes.visible(cur, r['id'], user))
                except HTTPException:
                    continue
    return {'thread': head, 'answers': answers}


@router.post('/threads/{pid}/answers', status_code=201, dependencies=[Depends(private)])
async def answer(pid: int, body: Answer, request: Request, user: Account,
                 idempotency_key: Annotated[str, Header(min_length=16, max_length=100)]):
    await write_guard(request, user)
    digest = hashlib.sha256(json.dumps({'parent_id': pid, 'body': body.body}, sort_keys=True).encode()).hexdigest()
    async with cursor() as cur:
        await cur.execute('SELECT pg_advisory_xact_lock(hashtext(%s))', ('discussion:' + user,))
        await cur.execute('SELECT id,parent_id,request_hash,needs_approval FROM posts WHERE author_id=%s AND request_key=%s', (user, idempotency_key))
        old = await cur.fetchone()
        if old:
            if old['parent_id'] != pid or old['request_hash'] != digest:
                raise HTTPException(409, 'This request key belongs to a different post')
            return {'id': old['id'], 'needs_approval': old['needs_approval'], 'replayed': True}
        parent = await notes.conversation(cur, pid, user, lock=True)
        if not parent.get('intent'):
            raise HTTPException(404, 'Thread not found')
        state = await posting_guard(cur, user, reply=True)
        needs_approval = bool(state.get('repeat_flagged') or state.get('pending'))
        await cur.execute(
            '''INSERT INTO posts(kind,parent_id,author_id,body,source_context,needs_approval,request_key,request_hash)
              VALUES('study',%s,%s,%s,'{}'::jsonb,%s,%s,%s) RETURNING id''',
            (pid, user, body.body, needs_approval, idempotency_key, digest))
        rid = (await cur.fetchone())['id']
        await event(cur, None, user, 'room_answer_created', rid, {'parent_id': pid, 'needs_approval': needs_approval})
    return {'id': rid, 'needs_approval': needs_approval, 'replayed': False}


@router.post('/threads/{pid}/accept', dependencies=[Depends(private)])
async def accept(pid: int, body: Accept, request: Request, user: Account):
    await write_guard(request, user)
    async with cursor() as cur:
        await account_lock(cur, user)
        parent = await notes.conversation(cur, pid, user, lock=True)
        if not parent['is_author'] or parent.get('intent') != 'doubt':
            raise HTTPException(403, 'Only the person who asked the doubt can accept an answer')
        await cur.execute('SELECT id,author_id FROM posts WHERE id=%s AND parent_id=%s AND NOT hidden AND NOT needs_approval AND NOT before_fix',
                          (body.answer_id, pid))
        target = await cur.fetchone()
        if not target:
            raise HTTPException(404, 'Answer not found')
        if target['author_id'] == user:
            raise HTTPException(403, 'You cannot accept your own answer')
        await cur.execute('UPDATE posts SET accepted=false WHERE parent_id=%s AND accepted', (pid,))
        if body.enabled:
            await cur.execute('UPDATE posts SET accepted=true WHERE id=%s', (body.answer_id,))
        await event(cur, None, user, 'room_answer_accepted' if body.enabled else 'room_answer_unaccepted', body.answer_id, {'parent_id': pid})
    return {'accepted': body.answer_id if body.enabled else None}


@router.get('/answers/mine', dependencies=[Depends(private)])
async def my_answers(user: User, limit: int = Query(20, ge=1, le=50), offset: int = Query(0, ge=0, le=100000)):
    """The reader's own answers in rooms and groups, for Profile → Posts & answers."""
    async with cursor() as cur:
        await cur.execute(
            """SELECT p.id,p.body,p.accepted,p.needs_approval,p.created_at,t.id AS thread_id,t.intent,
              split_part(t.body,E'\\n',1) AS thread_title,
              (SELECT title FROM collections WHERE id=t.room_id) AS room_title,
              (SELECT name FROM study_groups WHERE id=t.group_id) AS group_name,
              """ + helpful_count() + """ AS helpful
              FROM posts p JOIN posts t ON t.id=p.parent_id AND t.intent IS NOT NULL AND NOT t.hidden
              WHERE p.author_id=%(user)s AND NOT p.hidden AND NOT p.before_fix
                AND (t.group_id IS NULL OR EXISTS(SELECT 1 FROM study_group_members gm WHERE gm.group_id=t.group_id AND gm.user_id=%(user)s))
              ORDER BY p.created_at DESC,p.id DESC LIMIT %(limit)s OFFSET %(offset)s""",
            {'user': user, 'limit': limit + 1, 'offset': offset})
        rows = await cur.fetchall()
        await cur.execute('SELECT count(*)::int AS n FROM posts WHERE author_id=%s AND accepted AND NOT hidden', (user,))
        accepted = (await cur.fetchone())['n']
    return {'items': rows[:limit], 'has_more': len(rows) > limit, 'accepted_total': accepted}


# ---------------- Study groups ----------------

async def group_view(cur, gid, user):
    await cur.execute(
        '''SELECT g.id,g.name,g.exam_id,c.title AS exam_title,g.weekly_goal,g.next_session,g.created_at,
          m.role,CASE WHEN m.role='owner' THEN g.invite_code END AS invite_code
          FROM study_groups g JOIN study_group_members m ON m.group_id=g.id AND m.user_id=%s
          LEFT JOIN collections c ON c.id=g.exam_id WHERE g.id=%s AND g.archived_at IS NULL''', (user, gid))
    group = await cur.fetchone()
    if not group:
        raise HTTPException(404, 'Study group not found')
    # Members agreed to share a weekly answered count by joining the group.
    await cur.execute(
        '''SELECT m.user_id,m.role,COALESCE(u.handle,'Learner') AS name,u.avatar,
          CASE WHEN EXISTS(SELECT 1 FROM creator_profiles cp WHERE cp.user_id=m.user_id AND cp.public) THEN m.user_id END AS profile_id,
          (SELECT count(*)::int FROM attempts a WHERE a.user_id=m.user_id AND a.at>=''' + WEEK_START + ''') AS this_week
          FROM study_group_members m LEFT JOIN users u ON u.id=m.user_id WHERE m.group_id=%s
          ORDER BY this_week DESC,m.joined_at''', (gid,))
    members = await cur.fetchall()
    for m in members:
        m['is_you'] = m.pop('user_id') == user
    group['members'] = members
    group['answered_this_week'] = sum(m['this_week'] for m in members)
    return group


@router.get('/groups', dependencies=[Depends(private)])
async def groups(user: User):
    async with cursor() as cur:
        await cur.execute(
            '''SELECT g.id,g.name,g.exam_id,m.role,(SELECT count(*)::int FROM study_group_members x WHERE x.group_id=g.id) AS members
              FROM study_group_members m JOIN study_groups g ON g.id=m.group_id
              WHERE m.user_id=%s AND g.archived_at IS NULL ORDER BY m.joined_at''', (user,))
        return {'groups': await cur.fetchall()}


@router.post('/groups', status_code=201, dependencies=[Depends(private)])
async def create_group(body: NewGroup, request: Request, user: Account):
    await write_guard(request, user)
    async with cursor() as cur:
        await account_lock(cur, user)
        await cur.execute("SELECT count(*)::int AS n FROM study_group_members WHERE user_id=%s AND role='owner'", (user,))
        if (await cur.fetchone())['n'] >= 5:
            raise HTTPException(429, 'You can run up to 5 study groups')
        if body.exam_id:
            await cur.execute("SELECT 1 FROM collections WHERE id=%s AND kind='exam' AND visibility='public'", (body.exam_id,))
            if not await cur.fetchone():
                raise HTTPException(404, 'Exam not found')
        code = ''.join(secrets.choice(INVITE_ALPHABET) for _ in range(8))
        await cur.execute('INSERT INTO study_groups(name,exam_id,weekly_goal,invite_code,created_by) VALUES(%s,%s,%s,%s,%s) RETURNING id',
                          (body.name, body.exam_id, body.weekly_goal, code, user))
        gid = (await cur.fetchone())['id']
        await cur.execute("INSERT INTO study_group_members(group_id,user_id,role) VALUES(%s,%s,'owner')", (gid, user))
        return await group_view(cur, gid, user)


@router.get('/groups/{gid}', dependencies=[Depends(private)])
async def group(gid: int, user: User):
    async with cursor() as cur:
        return await group_view(cur, gid, user)


@router.post('/groups/{gid}/settings', dependencies=[Depends(private)])
async def edit_group(gid: int, body: GroupEdit, request: Request, user: Account):
    await write_guard(request, user)
    async with cursor() as cur:
        await account_lock(cur, user)
        await cur.execute("SELECT 1 FROM study_group_members WHERE group_id=%s AND user_id=%s AND role='owner'", (gid, user))
        if not await cur.fetchone():
            raise HTTPException(403, 'Only the group owner can change it')
        fields = body.model_dump(exclude_unset=True)
        if 'next_session' in fields and fields['next_session'] is not None:
            fields['next_session'] = notes.clean_body(fields['next_session']) if len(fields['next_session']) >= 3 else None
        for key, value in fields.items():
            if key in ('name', 'weekly_goal') and value is None:
                continue
            await cur.execute(f'UPDATE study_groups SET {key}=%s WHERE id=%s', (value, gid))
        return await group_view(cur, gid, user)


@router.post('/groups/join', dependencies=[Depends(private)])
async def join_group(body: Join, request: Request, user: Account):
    await write_guard(request, user)
    async with cursor() as cur:
        await account_lock(cur, user)
        await cur.execute('SELECT id FROM study_groups WHERE invite_code=%s AND archived_at IS NULL', (body.invite_code.upper(),))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, 'That invite code does not match a group')
        await cur.execute('SELECT count(*)::int AS n FROM study_group_members WHERE group_id=%s', (row['id'],))
        if (await cur.fetchone())['n'] >= 30:
            raise HTTPException(409, 'This study group is full')
        await cur.execute('INSERT INTO study_group_members(group_id,user_id) VALUES(%s,%s) ON CONFLICT DO NOTHING', (row['id'], user))
        return await group_view(cur, row['id'], user)


@router.post('/groups/{gid}/leave', dependencies=[Depends(private)])
async def leave_group(gid: int, request: Request, user: Account):
    await write_guard(request, user)
    async with cursor() as cur:
        await account_lock(cur, user)
        await cur.execute('SELECT role FROM study_group_members WHERE group_id=%s AND user_id=%s FOR UPDATE', (gid, user))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, 'Study group not found')
        if row['role'] == 'owner':
            # The owner leaving closes the group; posts stay for moderation history.
            await cur.execute('UPDATE study_groups SET archived_at=now() WHERE id=%s', (gid,))
        await cur.execute('DELETE FROM study_group_members WHERE group_id=%s AND user_id=%s', (gid, user))
    return {'left': True}
