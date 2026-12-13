"""One private Inbox notice for a published, currently readable reply."""
from fastapi import HTTPException
from psycopg.errors import LockNotAvailable

from .assessment_audience import admission, Paused


async def notify_reply(cur, post_id):
    # Optional delivery must not make publication wait on an account closure or
    # another content writer. The savepoint releases partial locks when skipped.
    try:
        async with cur.connection.transaction():
            await cur.execute("""SELECT r.id,r.kind,r.canonical_id,r.author_id,r.parent_id,
                       p.author_id AS recipient
                  FROM posts r JOIN posts p ON p.id=r.parent_id
                 WHERE r.id=%s AND NOT r.hidden AND NOT r.needs_approval
                   AND NOT r.before_fix AND NOT p.hidden AND NOT p.needs_approval
                   AND NOT p.before_fix AND p.parent_id IS NULL
                   AND r.author_id<>p.author_id
                 FOR SHARE OF r,p NOWAIT""", (post_id,))
            reply = await cur.fetchone()
            if not reply:
                return
            recipient = reply['recipient']
            async with admission(cur, recipient), admission(cur, reply['author_id']):
                # Closure is also enforced with the audience feature flag off.
                # Profile visibility is deliberately unrelated to these guards.
                await cur.execute("""SELECT id FROM users WHERE id=ANY(%s)
                     AND email IS NOT NULL AND closed_at IS NULL
                     ORDER BY id FOR SHARE NOWAIT""",
                                  ([recipient, reply['author_id']],))
                if len(await cur.fetchall()) != 2:
                    return
                if reply['kind'] == 'study' and reply['canonical_id'] is None:
                    from .study_posts import visible
                    await visible(cur, post_id, recipient)
                    message = 'Someone replied to your study note'
                    destination = reply['parent_id']
                elif reply['kind'] == 'reply' and reply['canonical_id'] is not None:
                    from ..routers.discussions import post_visible
                    await post_visible(cur, post_id, recipient)
                    message = 'Someone replied to your question discussion'
                    destination = post_id
                else:
                    return
                # Keep the existing question event identity. Post IDs are global,
                # so it also provides a stable identity for note replies.
                await cur.execute("""INSERT INTO review_notifications
                    (user_id,event_key,message,discussion_post_id,discussion_question_id)
                    VALUES(%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
                    (recipient, 'discussion-reply:'+str(post_id), message,
                     destination, reply['canonical_id']))
                notice = await cur.fetchone()
                if notice and reply['canonical_id'] is None:
                    # The legacy INSERT trigger derives category from a question
                    # ID. Notes have none; classify the new row before commit and
                    # retain Inbox's silent-history preference semantics.
                    await cur.execute("""UPDATE review_notifications SET
                        category='discussions', silent=COALESCE((SELECT
                          NOT COALESCE((in_app->>'discussions')::boolean,true)
                          FROM inbox_preferences WHERE user_id=%s),false)
                        WHERE id=%s""", (recipient, notice['id']))
    except (Paused, LockNotAvailable):
        return
    except HTTPException as error:
        # Missing, blocked, unpublished, undisclosed or assessment-locked content
        # may still be approved; it simply cannot create a recipient notice.
        if error.status_code not in {403, 404, 409}:
            raise
