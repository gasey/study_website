"""Finna Garden: a read-only, per-section projection of existing learning state.

Nothing here is stored. Each exam section (a review_taxonomy subject) becomes a
plant whose growth is read from user_topic_mastery and whose "water" is the
section's due spaced-review items (review_items via review_queue.selection_sql).
"""

RULE_VERSION = 'garden-v1'
WILT_DAYS = 7

# Share of a topic's credit that each mastery tier earns. Topics in the section
# that the learner has never answered count as 0, so coverage matters as well as
# accuracy. The tiers themselves are mastery.tier (verified-key answers only).
TIER_WEIGHT = {'exploring': 0.15, 'practicing': 0.4, 'proficient': 0.75, 'mastered': 1.0}

STAGES = (('seed', 0), ('sprout', 25), ('growing', 50), ('blooming', 80))


def stage(pct, due, wilting):
    """Blooming also needs revision on time: nothing due and not wilting."""
    name = 'seed'
    for label, floor in STAGES:
        if pct >= floor:
            name = label
    if name == 'blooming' and (due or wilting):
        return 'growing'
    return name


async def sections(cur, user, subject_ids):
    from .review_queue import selection_sql
    weights = ' '.join(f"WHEN '{k}' THEN {v}" for k, v in TIER_WEIGHT.items())
    await cur.execute('''WITH wanted AS (
        SELECT s.id,s.label,w.pos FROM unnest(%(subjects)s::text[]) WITH ORDINALITY w(id,pos)
        JOIN review_taxonomy s ON s.id=w.id AND s.level='subject' AND s.active),
      universe AS (
        -- Topics a learner can actually practise: approved, scorable questions.
        SELECT qc.subject_id,count(DISTINCT qc.topic_id)::int AS topics
        FROM question_classifications qc JOIN v_scorable q ON q.id=qc.question_id
        JOIN review_taxonomy t ON t.id=qc.topic_id AND t.active
        WHERE qc.review_status='approved' AND qc.subject_id IN (SELECT id FROM wanted)
        GROUP BY qc.subject_id),
      grown AS (
        SELECT m.subject_id,
          sum(CASE m.state '''+weights+''' ELSE 0 END)::float AS credit,
          count(*)::int AS topics_touched,
          sum(m.distinct_attempted)::int AS answered,
          max(m.last_verified_activity_at) AS last_practised
        FROM user_topic_mastery m WHERE m.user_id=%(user)s AND m.subject_id IN (SELECT id FROM wanted)
        GROUP BY m.subject_id),
      due AS (
        SELECT subject_id,count(*)::int AS due
        FROM ('''+selection_sql()+''') items
        WHERE item_type='question' AND due_on<=(now() AT TIME ZONE 'Asia/Kolkata')::date
        GROUP BY subject_id)
      SELECT w.id AS subject_id,w.label,COALESCE(u.topics,0) AS topics,
        COALESCE(g.topics_touched,0) AS topics_touched,COALESCE(g.answered,0) AS answered,
        COALESCE(g.credit,0) AS credit,g.last_practised,
        CASE WHEN g.last_practised IS NULL THEN NULL
          ELSE ((now() AT TIME ZONE 'Asia/Kolkata')::date-(g.last_practised AT TIME ZONE 'Asia/Kolkata')::date) END AS idle_days,
        COALESCE(d.due,0) AS due
      FROM wanted w LEFT JOIN universe u ON u.subject_id=w.id LEFT JOIN grown g ON g.subject_id=w.id
      LEFT JOIN due d ON d.subject_id=w.id ORDER BY w.pos''',
      {'user': user, 'subjects': subject_ids, 'include_curated': False})
    out = []
    for r in await cur.fetchall():
        # A topic answered outside the live universe still caps at 100%.
        denominator = max(r['topics'], r['topics_touched'])
        pct = round(100 * r['credit'] / denominator) if denominator else 0
        wilting = r['idle_days'] is not None and r['idle_days'] >= WILT_DAYS
        out.append({
            'subject_id': r['subject_id'], 'label': r['label'], 'mastery_pct': min(pct, 100),
            'topics': r['topics'], 'topics_touched': r['topics_touched'], 'answered': r['answered'],
            'last_practised': r['last_practised'], 'idle_days': r['idle_days'],
            'due': r['due'], 'wilting': wilting, 'stage': stage(pct, r['due'], wilting),
        })
    return {'sections': out, 'rule_version': RULE_VERSION, 'wilt_days': WILT_DAYS,
            'tier_weights': TIER_WEIGHT,
            'basis': 'Verified-key answers and your spaced-review queue. A study aid, not an exam-readiness score.'}
