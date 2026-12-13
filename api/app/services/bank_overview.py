"""Read-only coverage, configuration and historical work; never a certification."""
import json


async def bank_status(cur):
    """Separate live coverage, scoring holds and immutable failure history."""
    await cur.execute("""SELECT
      count(*) FILTER(WHERE q.status='live')::int AS live_questions,
      count(*) FILTER(WHERE q.status='live' AND q.type='mcq')::int AS live_mcq,
      count(*) FILTER(WHERE q.status='live' AND q.type='mcq' AND NULLIF(btrim(q.answer_text),'') IS NOT NULL)::int AS live_mcq_with_answer,
      count(*) FILTER(WHERE q.status='live' AND q.type='mcq' AND bs.answer_status='official')::int AS live_official,
      count(*) FILTER(WHERE q.status='live' AND q.type='mcq' AND bs.answer_status='verified')::int AS live_verified,
      count(*) FILTER(WHERE q.status='live' AND q.type='mcq' AND bs.answer_status='needs-review')::int AS live_needs_review,
      count(*) FILTER(WHERE q.status='live' AND qc.subject_id IS NULL)::int AS missing_subject,
      count(*) FILTER(WHERE q.status='live' AND qc.subject_id IS NOT NULL AND NULLIF(qc.topic_id,'') IS NULL)::int AS missing_topic,
      count(*) FILTER(WHERE q.status='live' AND qc.subject_id IS NOT NULL AND NULLIF(qc.topic_id,'') IS NOT NULL)::int AS subject_and_topic,
      count(*) FILTER(WHERE q.status='held' AND q.type='mcq')::int AS held_mcq,
      count(*) FILTER(WHERE q.status='held' AND q.type='mcq' AND NULLIF(btrim(q.answer_text),'') IS NULL)::int AS held_without_answer,
      count(*) FILTER(WHERE q.status='live' AND q.type='descriptive')::int AS written
      FROM canonical_questions q LEFT JOIN bank_answer_status_cache bs ON bs.id=q.id
      LEFT JOIN question_classifications qc ON qc.question_id=q.id AND qc.review_status='approved'
      WHERE q.status<>'merged'""")
    coverage=await cur.fetchone()
    await cur.execute("""WITH reconciled AS (
      SELECT DISTINCT detail->>'publication_id' AS id FROM contribution_events
      WHERE action='hub_failed_publication_reconciled'
    ) SELECT count(*)::int AS failed_receipts,
      count(*) FILTER(WHERE c.state='withdrawn' OR r.id IS NOT NULL)::int AS historical_failed,
      count(*) FILTER(WHERE c.state<>'withdrawn' AND r.id IS NULL)::int AS open_followups
      FROM bank_publications p JOIN bank_contributions c ON c.id=p.contribution_id
      LEFT JOIN reconciled r ON r.id=p.id WHERE p.state='failed'""")
    publications=await cur.fetchone()
    # Some serial-queue decisions fail before an immutable export is created.
    # Do not hide those solely because they have no failed publication receipt.
    await cur.execute("""SELECT count(*)::int AS unpublished_failed_drafts
      FROM bank_contributions c WHERE c.state='publication_failed'
      AND NOT EXISTS(SELECT 1 FROM bank_publications p WHERE p.contribution_id=c.id AND p.state='failed')
      AND NOT EXISTS(SELECT 1 FROM bank_contributions newer JOIN bank_publications p ON p.contribution_id=newer.id
        WHERE newer.canonical_id=c.canonical_id AND newer.kind=c.kind
          AND p.state='applied' AND p.created_at>c.created_at)""")
    publications.update(await cur.fetchone())
    publications['open_followups']+=publications['unpublished_failed_drafts']
    await cur.execute("""SELECT seen_at,status,seen_at>now()-interval '2 minutes' AS fresh
      FROM review_worker_health WHERE worker_id='codex-hub-recovery'""")
    row=await cur.fetchone()
    recovery=None
    if row:
        try:
            parsed=json.loads(row['status'])
            required=('reviewed','published','disagreements','active_accounts','cooling_accounts')
            if (isinstance(parsed,dict) and isinstance(parsed.get('status'),str)
                and isinstance(parsed.get('lane'),str)
                and all(type(parsed.get(k)) is int and parsed[k]>=0 for k in required)):
                recovery={**parsed,'seen_at':row['seen_at'],'fresh':row['fresh']}
        except (ValueError,TypeError):
            pass
    return {'coverage':coverage,'publication_health':publications,'recovery':recovery}


FACTS = """WITH facts AS MATERIALIZED (
 SELECT q.id,q.status,q.type,
 c.question_id IS NULL AS missing_subject,
 c.question_id IS NOT NULL AND NULLIF(c.topic_id,'') IS NULL AS missing_topic,
 q.type='mcq' AND q.answer_text IS NULL AS missing_answer,
 q.type='mcq' AND NULLIF(btrim(q.explanation),'') IS NULL AS missing_explanation,
 q.source_defect IS NOT NULL OR q.key_disputed AS source_issue
 FROM canonical_questions q LEFT JOIN question_classifications c
 ON c.question_id=q.id AND c.review_status='approved' WHERE q.status<>'merged'
) """
COUNTS = """count(f.id)::int AS questions,
 count(f.id) FILTER(WHERE f.status='live')::int AS live,
 count(f.id) FILTER(WHERE f.status='held')::int AS held,
 count(f.id) FILTER(WHERE f.type='descriptive')::int AS written,
 count(f.id) FILTER(WHERE f.missing_subject)::int AS missing_subject,
 count(f.id) FILTER(WHERE f.missing_topic)::int AS missing_topic,
 count(f.id) FILTER(WHERE f.missing_answer)::int AS missing_answer,
 count(f.id) FILTER(WHERE f.missing_explanation)::int AS missing_explanation,
 count(f.id) FILTER(WHERE f.source_issue)::int AS source_issue"""

async def overview(cur):
    # Single-pass scan over canonical_questions + question_classifications so
    # both totals and per-exam breakdowns share one materialized `facts` CTE.
    await cur.execute(FACTS+""", totals_row AS (
      SELECT """+COUNTS+""" FROM facts f
    ), membership AS (
      SELECT DISTINCT cp.collection_id,a.canonical_id
      FROM collection_papers cp JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
      JOIN appearances a ON a.paper_id=cp.paper_id WHERE cp.allow_browse
    ), paper_counts AS (
      SELECT cp.collection_id,count(*)::int AS papers,
       count(*) FILTER(WHERE bp.scheme_id IS NOT NULL)::int AS mapped_papers
      FROM collection_papers cp JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
      LEFT JOIN bank_paper_profiles bp ON bp.paper_id=cp.paper_id
      WHERE cp.allow_browse GROUP BY cp.collection_id
    ), exam_rows AS (
      SELECT c.id,c.title,COALESCE(p.papers,0) AS papers,COALESCE(p.mapped_papers,0) AS mapped_papers,"""+COUNTS+""",
        c.position AS _pos
      FROM collections c LEFT JOIN membership m ON m.collection_id=c.id
      LEFT JOIN facts f ON f.id=m.canonical_id LEFT JOIN paper_counts p ON p.collection_id=c.id
      WHERE c.kind='exam' AND c.live_version IS NOT NULL
      GROUP BY c.id,p.papers,p.mapped_papers
    ) SELECT
      (SELECT to_jsonb(t) FROM totals_row t) AS totals,
      (SELECT COALESCE(jsonb_agg(to_jsonb(e) - '_pos' ORDER BY e._pos,e.title,e.id),'[]'::jsonb) FROM exam_rows e) AS exams,
      now() AS generated_at,
      (SELECT count(*) FROM papers)::int AS papers,
      (SELECT count(DISTINCT scheme_id) FROM bank_scheme_revisions)::int AS schemes,
      (SELECT count(*) FROM bank_paper_profiles WHERE scheme_id IS NOT NULL)::int AS mapped_papers,
      (SELECT count(DISTINCT canonical_id) FROM editorial_checks)::int AS questions_with_inspections,
      (SELECT count(*) FROM bank_contributions WHERE state='published')::int AS published_corrections""")
    row=await cur.fetchone()
    result = {
      'totals':row['totals'],
      'exams':row['exams'],
      'generated_at':row['generated_at'],
      'papers':row['papers'],
      'schemes':row['schemes'],
      'mapped_papers':row['mapped_papers'],
      'questions_with_inspections':row['questions_with_inspections'],
      'published_corrections':row['published_corrections'],
    }
    result.update(await bank_status(cur))
    return result
