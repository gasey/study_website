"""Finna Garden: a read-only, per-section projection of existing learning state.

Nothing here is stored. Each exam section (a review_taxonomy subject) becomes a
plant whose growth is read from user_topic_mastery and whose "water" is the
section's due spaced-review items (review_items via review_queue.selection_sql).
"""
import json

RULE_VERSION = 'garden-v2'
WILT_DAYS = 7

# Share of a topic's credit that each mastery tier earns. Topics in the section
# that the learner has never answered count as 0, so coverage matters as well as
# accuracy. The tiers themselves are mastery.tier (verified-key answers only).
TIER_WEIGHT = {'exploring': 0.15, 'practicing': 0.4, 'proficient': 0.75, 'mastered': 1.0}

STAGES = (('seed', 0), ('sprout', 25), ('growing', 50), ('blooming', 80))

# Exam sections that are virtual groups of bank subjects (see
# learning_taxonomy.GK_SUBJECTS). Clerical exams such as UDC also read general
# science as part of General Knowledge; Prelims keeps Science as its own section.
GROUPS = {
    'gk-gs': ('General Knowledge & Studies', ('general-knowledge', 'general-studies')),
    'gk-gs-science': ('General Knowledge', ('general-knowledge', 'general-studies', 'science')),
}


# Mirrors GARDEN_EXAMS in web/src/lib/examModule.ts (keep both in step): the
# practisable sections of the two exams with a written syllabus.
EXAM_SECTIONS = {
    'udc': ['gk-gs-science', 'mizo', 'english', 'computer-science', 'mathematics', 'reasoning-and-aptitude'],
    'ldc': ['gk-gs-science', 'mizo', 'english', 'computer-science', 'mathematics', 'reasoning-and-aptitude'],
    'combined-prelims': ['gk-gs', 'science', 'mizo', 'reasoning-and-aptitude', 'english', 'mathematics'],
}


def exam_for(collection_id):
    """Same rule as gardenExamFor(): Prelims & LDC open their own gardens, all else UDC."""
    if collection_id == 'combined-prelims':
        return 'combined-prelims'
    if collection_id == 'ldc':
        return 'ldc'
    return 'udc'


def expand(sections):
    """(section, member subject) pairs; a subject may belong to one section only."""
    pairs, seen = [], set()
    for section in dict.fromkeys(sections):
        for member in GROUPS.get(section, (None, (section,)))[1]:
            if member in seen:
                raise ValueError('Each subject can belong to one section only')
            seen.add(member)
            pairs.append((section, member))
    return pairs


def stage(pct, due, wilting):
    """Blooming also needs revision on time: nothing due and not wilting."""
    name = 'seed'
    for label, floor in STAGES:
        if pct >= floor:
            name = label
    if name == 'blooming' and (due or wilting):
        return 'growing'
    return name


async def sections(cur, user, section_ids):
    from ..routers.learning import not_assessed
    pairs = expand(section_ids)
    weights = ' '.join(f"WHEN '{k}' THEN {v}" for k, v in TIER_WEIGHT.items())
    await cur.execute('''WITH wanted AS (
        SELECT w.section,w.member,w.pos,COALESCE(%(group_labels)s::jsonb->>w.section,s.label) AS label
        FROM unnest(%(sections)s::text[],%(members)s::text[]) WITH ORDINALITY w(section,member,pos)
        JOIN review_taxonomy s ON s.id=w.member AND s.level='subject' AND s.active),
      universe AS (
        -- Topics a learner can actually practise: approved, scorable questions.
        SELECT w.section,count(DISTINCT qc.topic_id)::int AS topics
        FROM wanted w JOIN question_classifications qc ON qc.subject_id=w.member AND qc.review_status='approved'
        JOIN v_scorable q ON q.id=qc.question_id
        JOIN review_taxonomy t ON t.id=qc.topic_id AND t.active
        GROUP BY w.section),
      grown AS (
        SELECT w.section,
          sum(CASE m.state '''+weights+''' ELSE 0 END)::float AS credit,
          count(*)::int AS topics_touched,
          sum(m.distinct_attempted)::int AS answered,
          max(m.last_verified_activity_at) AS last_practised
        FROM wanted w JOIN user_topic_mastery m ON m.user_id=%(user)s AND m.subject_id=w.member
        GROUP BY w.section),
      due AS (
        -- Due questions, read from review_items directly: the shared
        -- v_bank_review_items projection re-evaluates vocabulary eligibility
        -- per row (~11 s for a 45-item queue on production data). A question
        -- that also has a word card is left out, as that projection does
        -- whenever the card is eligible; so this can only undercount.
        SELECT w.section,count(DISTINCT r.canonical_id)::int AS due
        FROM review_items r JOIN v_scorable q ON q.id=r.canonical_id
        JOIN question_classifications qc ON qc.question_id=q.id AND qc.review_status='approved'
        JOIN wanted w ON w.member=qc.subject_id
        WHERE r.user_id=%(user)s AND r.item_type='question' AND r.due_on<=(now() AT TIME ZONE 'Asia/Kolkata')::date
          AND NOT EXISTS(SELECT 1 FROM review_items v WHERE v.user_id=r.user_id AND v.item_type='vocab' AND v.canonical_id=r.canonical_id)
          AND '''+not_assessed('q')+'''
        GROUP BY w.section),
      sections AS (SELECT section,min(pos) AS pos,min(label) AS label FROM wanted GROUP BY section)
      SELECT x.section AS subject_id,x.label,COALESCE(u.topics,0) AS topics,
        COALESCE(g.topics_touched,0) AS topics_touched,COALESCE(g.answered,0) AS answered,
        COALESCE(g.credit,0) AS credit,g.last_practised,
        CASE WHEN g.last_practised IS NULL THEN NULL
          ELSE ((now() AT TIME ZONE 'Asia/Kolkata')::date-(g.last_practised AT TIME ZONE 'Asia/Kolkata')::date) END AS idle_days,
        COALESCE(d.due,0) AS due
      FROM sections x LEFT JOIN universe u ON u.section=x.section LEFT JOIN grown g ON g.section=x.section
      LEFT JOIN due d ON d.section=x.section ORDER BY x.pos''',
      {'user': user, 'sections': [a for a, _ in pairs], 'members': [b for _, b in pairs],
       'group_labels': json.dumps({k: v[0] for k, v in GROUPS.items()})})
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
