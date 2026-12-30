"""Bounded, retry-safe in-app reminders. No email or external push delivery."""

import asyncio
import logging
from ..db import cursor
from .worker_health import beat, failed
from . import audience

log = logging.getLogger(__name__)


async def sweep(cur):
    await audience.calendar_publication_lock(cur)
    # Receipt and inbox item are the same unique row: multiple workers/retries
    # cannot deliver twice. Follows and saved events form a deduplicated audience.
    await cur.execute("""WITH audience AS (
      SELECT s.user_id,s.event_id FROM user_calendar_saved s
      UNION SELECT b.user_id,e.id FROM user_exam_bookmarks b JOIN exam_calendar_events e ON e.collection_id=b.collection_id
    ), candidates AS (
      SELECT a.user_id,e.id,e.version,e.title,e.state,
       CASE WHEN e.state='archived' THEN 'withdrawn'
         WHEN e.updated_at>now()-interval '7 days' THEN 'update'
         WHEN e.date_precision='exact' AND NOT e.tentative AND e.starts_on=(now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'today'
         WHEN e.date_precision='exact' AND NOT e.tentative AND e.starts_on=(now() AT TIME ZONE 'Asia/Kolkata')::date+1 THEN 'tomorrow'
         WHEN e.date_precision='exact' AND NOT e.tentative AND e.starts_on=(now() AT TIME ZONE 'Asia/Kolkata')::date+7 THEN 'week' END AS phase
      FROM audience a JOIN exam_calendar_events e ON e.id=a.event_id
      JOIN user_calendar_preferences p ON p.user_id=a.user_id AND p.reminders
      JOIN users u ON u.id=a.user_id AND u.email IS NOT NULL AND u.closed_at IS NULL
      LEFT JOIN collections c ON c.id=e.collection_id
      WHERE """+audience.eligible_sql('u.id')+""" AND (e.collection_id IS NULL OR c.visibility='public') AND e.published_at IS NOT NULL
       AND ((e.state='published' AND (
            e.starts_on IS NULL
            OR e.date_precision='tba'
            OR (e.date_precision='month' AND e.starts_on>=date_trunc('month',(now() AT TIME ZONE 'Asia/Kolkata')::date)::date)
            OR (e.date_precision='quarter' AND e.starts_on>=date_trunc('quarter',(now() AT TIME ZONE 'Asia/Kolkata')::date)::date)
            OR COALESCE(e.ends_on,e.starts_on)>=(now() AT TIME ZONE 'Asia/Kolkata')::date
          ))
         OR (e.state='archived' AND e.updated_at>now()-interval '7 days'))
    ), deliveries AS (
      SELECT *, 'calendar:'||id||':'||version||':'||phase||':'||user_id AS key FROM candidates WHERE phase IS NOT NULL
    ) INSERT INTO review_notifications(user_id,calendar_event_id,event_key,message)
      SELECT user_id,id,key,
       CASE phase WHEN 'withdrawn' THEN 'Official calendar entry withdrawn: '
        WHEN 'today' THEN 'Calendar reminder · today: '
        WHEN 'tomorrow' THEN 'Calendar reminder · tomorrow: '
        WHEN 'week' THEN 'Calendar reminder · in 7 days: '
        ELSE 'New or updated official notice: ' END||title||'. Open the notice and confirm the official source.'
      FROM deliveries d WHERE NOT EXISTS(SELECT 1 FROM review_notifications n WHERE n.event_key=d.key)
      ORDER BY id,user_id LIMIT 500 ON CONFLICT(event_key) DO NOTHING""")
    count = cur.rowcount
    # Date reminders also run for recently updated rows, independently from
    # update receipts, so an update cannot suppress a due-day reminder.
    # Tentative or month/quarter/TBA official notices never fire exact-day countdowns.
    await cur.execute("""WITH audience AS (
      SELECT user_id,event_id FROM user_calendar_saved
      UNION SELECT b.user_id,e.id FROM user_exam_bookmarks b JOIN exam_calendar_events e ON e.collection_id=b.collection_id
    ), due AS (
      SELECT a.user_id,e.id,e.version,e.title,e.starts_on-(now() AT TIME ZONE 'Asia/Kolkata')::date AS days
      FROM audience a JOIN exam_calendar_events e ON e.id=a.event_id
      JOIN user_calendar_preferences p ON p.user_id=a.user_id AND p.reminders
      JOIN users u ON u.id=a.user_id AND u.email IS NOT NULL AND u.closed_at IS NULL
      LEFT JOIN collections c ON c.id=e.collection_id
      WHERE """+audience.eligible_sql('u.id')+""" AND e.state='published' AND (e.collection_id IS NULL OR c.visibility='public')
       AND e.date_precision='exact' AND NOT e.tentative
       AND e.starts_on IN ((now() AT TIME ZONE 'Asia/Kolkata')::date,(now() AT TIME ZONE 'Asia/Kolkata')::date+1,(now() AT TIME ZONE 'Asia/Kolkata')::date+7)
    ), deliveries AS (
      SELECT *,'calendar:'||id||':'||version||':'||CASE days WHEN 0 THEN 'today' WHEN 1 THEN 'tomorrow' ELSE 'week' END||':'||user_id AS key FROM due
    ) INSERT INTO review_notifications(user_id,calendar_event_id,event_key,message)
      SELECT user_id,id,key,'Calendar reminder · '||CASE days WHEN 0 THEN 'today' WHEN 1 THEN 'tomorrow' ELSE 'in 7 days' END||': '||title||'. Confirm the latest official source.'
      FROM deliveries d WHERE NOT EXISTS(SELECT 1 FROM review_notifications n WHERE n.event_key=d.key)
      ORDER BY id,user_id LIMIT 500 ON CONFLICT(event_key) DO NOTHING""")
    due_count = cur.rowcount

    # Personal exam-target milestones (30d, 7d, 3d, 1d before, and exam day in IST).
    # Deduplicated per (user, entry, target_date, milestone) via event_key.
    await cur.execute("""WITH targets AS (
      SELECT e.id,e.user_id,e.title,e.date,
             e.date-(now() AT TIME ZONE 'Asia/Kolkata')::date AS days
        FROM calendar_entries e
        JOIN users u ON u.id=e.user_id AND u.email IS NOT NULL AND u.closed_at IS NULL
        LEFT JOIN user_calendar_preferences p ON p.user_id=e.user_id
        LEFT JOIN collections c ON c.id=e.collection_id
       WHERE """+audience.eligible_sql('u.id')+"""
         AND e.kind='exam-target'
         AND COALESCE(p.reminders,true)
         AND (e.collection_id IS NULL OR c.visibility='public')
         AND e.date IN (
           (now() AT TIME ZONE 'Asia/Kolkata')::date,
           (now() AT TIME ZONE 'Asia/Kolkata')::date+1,
           (now() AT TIME ZONE 'Asia/Kolkata')::date+3,
           (now() AT TIME ZONE 'Asia/Kolkata')::date+7,
           (now() AT TIME ZONE 'Asia/Kolkata')::date+30
         )
    ), deliveries AS (
      SELECT user_id,title,days,
             'exam-target:'||id::text||':'||to_char(date,'YYYY-MM-DD')||':'||
             CASE days WHEN 0 THEN 'd0' WHEN 1 THEN 'd1' WHEN 3 THEN 'd3' WHEN 7 THEN 'd7' ELSE 'd30' END
             ||':'||user_id AS dedupe_key
        FROM targets
    ) INSERT INTO review_notifications(user_id,event_key,message,category)
      SELECT user_id,dedupe_key,
             CASE days
               WHEN 0 THEN 'Exam day · today: '||title||'. Stay calm and trust your preparation.'
               WHEN 1 THEN 'Exam countdown · tomorrow: '||title||'. Keep revision light and rest well.'
               WHEN 3 THEN 'Exam countdown · 3 days left: '||title||'. Focus on high-yield notes and past mistakes.'
               WHEN 7 THEN 'Exam countdown · 7 days left: '||title||'. Time to taper new topics and revise.'
               ELSE 'Exam countdown · 30 days left: '||title||'. Plan your mock schedule and revision.'
             END,
             'calendar'
        FROM deliveries d
       WHERE NOT EXISTS(SELECT 1 FROM review_notifications n WHERE n.event_key=d.dedupe_key)
       ORDER BY dedupe_key LIMIT 500
      ON CONFLICT(event_key) DO NOTHING
      RETURNING id""")
    target_rows = await cur.fetchall()
    target_ids = [r["id"] if isinstance(r, dict) else r[0] for r in target_rows]
    if target_ids:
        # inbox_notice_defaults() BEFORE INSERT sets category='system' when
        # calendar_event_id IS NULL; classify these under 'calendar' and align silent.
        await cur.execute(
            """UPDATE review_notifications n
                  SET category='calendar',
                      silent=COALESCE((SELECT NOT COALESCE((p.in_app->>'calendar')::boolean,true)
                                         FROM inbox_preferences p WHERE p.user_id=n.user_id),false)
                WHERE n.id=ANY(%s)""",
            (target_ids,),
        )
    return count + due_count + len(target_ids)


async def worker():
    while True:
        try:
            async with cursor() as cur:
                count = await sweep(cur)
                await beat(cur, 'calendar-reminders', True, f'notifications inserted={count}')
        except Exception:
            await failed('calendar-reminders')
            log.exception("Calendar reminder sweep deferred")
        await asyncio.sleep(60)
