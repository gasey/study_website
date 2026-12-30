from ..services.source_identity import identities_for, display_identity
from ..services.question_readiness import answer_status_sql
from ..services.learning_taxonomy import path_projection
from ..services.selector import (
    collection_behavior,
    collection_membership_subquery,
    matched_sections_cte,
)
from ..services.group_b_study import StudyArea, GROUP_B_COLLECTIONS, PAPER_ROLES, study_membership
from ..services.public_catalog_cache import public_catalog
from ..exam_scope import ExamScope, DEFAULT_SCOPE, pool_view, scope_condition, question_scope
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..db import cursor
from ..deps import browse_user
from ..services.anti_scrape import (
    enforce_list_bounds,
    enforce_question_quota,
    is_registered_account,
    is_staff_account,
)
from ..schemas import (
    CollectionDetail, CollectionPaper, CollectionSection, CollectionSummary,
    PaperQuestion, PaperQuestionPage,
)
from ..source_files import figure_image_url, source_pdf_url

router = APIRouter(prefix="/api/collections", tags=["collections"])

_STATS_SUFFIX = """, section_stats AS (
    SELECT collection_id,version,path,
           COUNT(DISTINCT id)::int AS questions,
           COUNT(DISTINCT id) FILTER (WHERE scorable)::int AS scorable,
           COUNT(DISTINCT paper_id)::int AS papers
      FROM matched
     GROUP BY collection_id,version,path
)
SELECT * FROM section_stats
"""


async def _section_stats(collection_id: str | None = None, exam_scope: ExamScope = DEFAULT_SCOPE) -> dict[tuple[str, int, str], dict]:
    collection_filter = "AND c.id=%(collection_id)s" if collection_id else ""
    sql = matched_sections_cte(exam_scope, collection_filter=collection_filter) + _STATS_SUFFIX
    async with cursor() as cur:
        await cur.execute(sql, {"collection_id": collection_id} if collection_id else {})
        rows = await cur.fetchall()
    return {(r["collection_id"], r["version"], r["path"]): r for r in rows}


@router.get("", response_model=list[CollectionSummary])
async def list_collections(exam_scope: ExamScope = DEFAULT_SCOPE) -> list[CollectionSummary]:
    return await public_catalog(('collections',exam_scope),lambda:_list_collections(exam_scope))


async def _list_collections(exam_scope: ExamScope) -> list[CollectionSummary]:
    async with cursor() as cur:
        await cur.execute(
            f"""SELECT c.id,c.title,c.kind,c.route,c.visibility,c.live_version,
                      COUNT(s.path)::int AS sections
                 FROM collections c
                 LEFT JOIN collection_sections s
                   ON s.collection_id=c.id AND s.version=c.live_version
                WHERE c.visibility='public' AND {scope_condition('c', exam_scope)}
                GROUP BY c.id,c.title,c.kind,c.route,c.visibility,c.position,c.live_version
                ORDER BY c.position,c.title"""
        )
        collections = await cur.fetchall()
    stats = await _section_stats(exam_scope=exam_scope)
    output = []
    # Section paths are fetched below as one cheap metadata query; counts are
    # then reduced in Python, avoiding correlated SQL subqueries.
    async with cursor() as cur:
        await cur.execute(
            f"""SELECT s.collection_id,s.version,s.path FROM collection_sections s
                JOIN collections c ON c.id=s.collection_id AND c.live_version=s.version
                WHERE c.visibility='public' AND {scope_condition('c', exam_scope)}"""
        )
        section_keys = await cur.fetchall()
    paths_by_collection: dict[str, list[str]] = {}
    for row in section_keys:
        paths_by_collection.setdefault(row["collection_id"], []).append(row["path"])
    for collection in collections:
        section_stats = [stats.get((collection["id"], collection["live_version"], path), {})
                         for path in paths_by_collection.get(collection["id"], [])]
        output.append(CollectionSummary(
            id=collection["id"], title=collection["title"], kind=collection["kind"],
            route=collection["route"], visibility=collection["visibility"],
            sections=collection["sections"],
            scorable=sum(row.get("scorable", 0) for row in section_stats),
            questions=sum(row.get("questions", 0) for row in section_stats),
        ))
    return output


@router.get('/group-b/study-config')
async def group_b_study_config():
    return PAPER_ROLES


@router.get('/group-b/related-modules')
async def group_b_related_modules(exam_scope: ExamScope = DEFAULT_SCOPE):
    """Published exam modules sharing an exact Group B source paper."""
    async with cursor() as cur:
        await cur.execute(
            f"""SELECT hub.id AS hub_id, hp.paper_id, child.id AS collection_id,
                       child.title, child.route
                  FROM collections hub
                  JOIN collection_papers hp ON hp.collection_id=hub.id AND hp.version=hub.live_version
                  JOIN collection_papers cp ON cp.paper_id=hp.paper_id AND cp.allow_browse
                  JOIN collections child ON child.id=cp.collection_id AND child.live_version=cp.version
                 WHERE hub.id=ANY(%s) AND hub.visibility='public' AND hp.allow_browse
                   AND child.visibility='public' AND child.kind='exam'
                   AND child.id<>ALL(%s) AND {scope_condition('hub', exam_scope)}
                   AND {scope_condition('child', exam_scope)}
                 ORDER BY hub.id,hp.paper_id,child.title""",
            (list(GROUP_B_COLLECTIONS), list(GROUP_B_COLLECTIONS)),
        )
        return await cur.fetchall()


@router.get("/{collection_id}", response_model=CollectionDetail)
async def get_collection(collection_id: str, exam_scope: ExamScope = DEFAULT_SCOPE) -> CollectionDetail:
    return await public_catalog(('collection-detail',collection_id,exam_scope),lambda:_get_collection(collection_id,exam_scope))


@router.get("/{collection_id}/header")
async def collection_header(collection_id: str, exam_scope: ExamScope = DEFAULT_SCOPE):
    # No coverage/answer scans: this lets a validated public exam open quickly.
    async with cursor() as cur:
        await cur.execute(
            f"SELECT id,title,kind,route,visibility FROM collections WHERE id=%s AND visibility='public' AND {scope_condition('collections', exam_scope)}",
            (collection_id,),
        )
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(404, 'collection not found')
    return row


@router.get("/{collection_id}/study-topics")
async def collection_study_topics(
    collection_id: str,
    exam_scope: ExamScope = DEFAULT_SCOPE,
    study_area: StudyArea | None = None,
    section_path: str | None = Query(None, max_length=200),
    section_paths: Annotated[list[str] | None, Query()] = None,
):
    """Approved taxonomy within this exam's browsable source papers.

    Counts are distinct canonical questions at each level. A question with
    multiple approved paths may appear in more than one subject or topic, so
    child counts are never added to claim an exam total.
    """
    clean_section_paths: list[str] | None = None
    if section_paths:
        if len(section_paths) > 20:
            raise HTTPException(422, "Choose at most 20 section_paths")
        deduped: list[str] = []
        seen_sp: set[str] = set()
        for sp in section_paths:
            sp_norm = (sp or "").strip()
            if len(sp_norm) < 2 or len(sp_norm) > 200:
                raise HTTPException(422, "Invalid section_paths entry")
            if sp_norm not in seen_sp:
                seen_sp.add(sp_norm)
                deduped.append(sp_norm)
        clean_section_paths = deduped or None
    return await public_catalog(
        ('collection-study-topics', collection_id, exam_scope, study_area, section_path, tuple(clean_section_paths or ())),
        lambda: _collection_study_topics(collection_id, exam_scope, study_area, section_path, clean_section_paths),
    )


async def _collection_study_topics(
    collection_id: str,
    exam_scope: ExamScope,
    study_area: StudyArea | None = None,
    section_path: str | None = None,
    section_paths: list[str] | None = None,
):
    if collection_id == 'group-b':
        study_area = study_area or 'common'
    membership = None
    area_params = {}
    if study_area:
        membership, area_params = study_membership(study_area, collection_id, exam_scope)
    collection_ids = list(GROUP_B_COLLECTIONS) if collection_id == 'group-b' else [collection_id]
    area_clause = f"AND v.id IN ({membership})" if membership else ""
    async with cursor() as cur:
        await cur.execute(
            f"SELECT id,title FROM collections WHERE id=ANY(%s) AND visibility='public' AND {scope_condition('collections', exam_scope)}",
            (collection_ids,),
        )
        collection = await cur.fetchone()
        if collection is None:
            raise HTTPException(404, "collection not found")
        if collection_id == 'group-b':
            collection = {'id': 'group-b', 'title': 'Group B — English & GK/GS'}
        behavior = await collection_behavior(cur, collection_ids, exam_scope)
        use_science_projection = behavior["science_projection"] and not study_area
        gk_gs_label = behavior["gk_gs_label"] if not study_area else None
        await cur.execute("SET LOCAL jit=off")
        if behavior["has_wide_taxonomy"] and not study_area:
            membership_sql = collection_membership_subquery(
                exam_scope,
                collection_param="single_collection",
                section_path_param="section_path" if section_path else None,
                section_paths_param="section_paths" if section_paths and not section_path else None,
            )
            exam_q_cte = f"""WITH resolved_ids AS ({membership_sql}),
            exam_questions AS MATERIALIZED (
                SELECT DISTINCT v.id
                  FROM resolved_ids r
                  JOIN {pool_view('all', exam_scope)} v ON v.id=r.id
            )"""
        else:
            sp_clause = (
                "AND cp.section_path=ANY(%(section_paths)s)"
                if section_paths and not section_path
                else "AND (%(section_path)s::text IS NULL OR cp.section_path=%(section_path)s)"
            )
            exam_q_cte = f"""WITH exam_questions AS MATERIALIZED (
                SELECT DISTINCT a.canonical_id AS id
                  FROM collection_papers cp
                  JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
                  JOIN papers paper ON paper.id=cp.paper_id
                  JOIN appearances a ON a.paper_id=cp.paper_id
                  JOIN {pool_view('all', exam_scope)} v ON v.id=a.canonical_id
                 WHERE cp.collection_id=ANY(%(study_collections)s) AND cp.allow_browse
                   {sp_clause}
                   AND c.visibility='public' AND {scope_condition('c', exam_scope)}
                   AND {scope_condition('paper', exam_scope)} {area_clause}
            )"""
        is_single_subject = collection_id.startswith("subject-") and (
            collection_id != "subject-wise-practice"
            or bool(section_path)
            or bool(section_paths)
        )
        allowed_projected_subjects: set[str] | None = None
        if is_single_subject:
            sec_where = ["cs.collection_id=%(cid)s"]
            sec_params: dict[str, object] = {"cid": collection_id}
            if section_path:
                sec_where.append("cs.path=%(sp)s")
                sec_params["sp"] = section_path
            elif section_paths:
                sec_where.append("cs.path=ANY(%(sps)s)")
                sec_params["sps"] = section_paths
            await cur.execute(
                f"""SELECT cs.query
                      FROM collection_sections cs
                      JOIN collections c ON c.id=cs.collection_id AND c.live_version=cs.version
                     WHERE {' AND '.join(sec_where)}""",
                sec_params,
            )
            allowed: set[str] = set()
            for srow in await cur.fetchall():
                q = srow.get("query") or {}
                sid = q.get("subject_id") or (
                    (q.get("topic_id") or "").split("/", 1)[0]
                    if q.get("topic_id")
                    else None
                )
                if sid:
                    allowed.add(
                        "gk-gs"
                        if sid in ("general-studies", "general-knowledge")
                        else sid
                    )
            if allowed:
                allowed_projected_subjects = allowed
        await cur.execute(
            f"""{exam_q_cte}
            SELECT GROUPING(path.subject_id) AS subject_group,
                   GROUPING(path.topic_id) AS topic_group,
                   GROUPING(path.subtopic_id) AS subtopic_group,
                   path.subject_id,MIN(path.subject_label) AS subject_label,
                   path.topic_id,MIN(path.topic_label) AS topic_label,
                   path.subtopic_id,MIN(path.subtopic_label) AS subtopic_label,
                   COUNT(DISTINCT exam_questions.id)::int AS questions
              FROM exam_questions
              LEFT JOIN ({path_projection(include_science=study_area in ("common", "reviewed-common", "gk-gs"), clerical_science=use_science_projection)}) path ON path.question_id=exam_questions.id
                AND path.review_status='approved'
                AND (NOT %(primary_only)s OR path.is_primary)
             GROUP BY GROUPING SETS (
               (), (path.subject_id), (path.subject_id,path.topic_id),
               (path.subject_id,path.topic_id,path.subtopic_id)
             )""",
            {
                "study_collections": collection_ids,
                "single_collection": collection_id,
                "primary_only": bool(study_area) or is_single_subject,
                "section_path": section_path,
                "section_paths": section_paths,
                **area_params,
            },
        )
        rows = await cur.fetchall()
    total = 0
    unclassified = 0
    subjects = {}
    for row in rows:
        if row['subject_group']:
            total = row['questions']
        elif row['topic_group']:
            if row['subject_id'] is None:
                unclassified = row['questions']
            elif allowed_projected_subjects and row['subject_id'] not in allowed_projected_subjects:
                continue
            else:
                subjects[row['subject_id']] = {
                    'id': row['subject_id'],
                    'title': (gk_gs_label if gk_gs_label and row['subject_id'] == 'gk-gs' else row['subject_label'] or row['subject_id']),
                    'questions': row['questions'], 'topics': [],
                }
    for row in rows:
        if not row['subject_group'] and not row['topic_group'] and row['subtopic_group']:
            subject = subjects.get(row['subject_id'])
            if subject and row['topic_id']:
                subject['topics'].append({
                    'id': row['topic_id'], 'title': row['topic_label'] or row['topic_id'],
                    'questions': row['questions'], 'subtopics': [],
                })
    topics = {(subject['id'], topic['id']): topic for subject in subjects.values() for topic in subject['topics']}
    for row in rows:
        if not row['subject_group'] and not row['topic_group'] and not row['subtopic_group'] and row['subtopic_id']:
            topic = topics.get((row['subject_id'], row['topic_id']))
            if topic:
                topic['subtopics'].append({
                    'id': row['subtopic_id'], 'title': row['subtopic_label'] or row['subtopic_id'],
                    'questions': row['questions'],
                })
    ordered = sorted(subjects.values(), key=lambda item: (-item['questions'], item['title']))
    for subject in ordered:
        subject['topics'].sort(key=lambda item: (-item['questions'], item['title']))
        for topic in subject['topics']:
            topic['subtopics'].sort(key=lambda item: (-item['questions'], item['title']))
    return {'collection_id': collection_id, 'title': collection['title'],
            'questions': total, 'unclassified': unclassified, 'subjects': ordered}


async def _get_collection(collection_id: str, exam_scope: ExamScope) -> CollectionDetail:
    async with cursor() as cur:
        await cur.execute("SET LOCAL jit=off")
        await cur.execute(
            f"""SELECT id,title,kind,route,visibility,live_version FROM collections WHERE id=%s AND {scope_condition('collections', exam_scope)}""",
            (collection_id,),
        )
        head = await cur.fetchone()
        if head is None or head["visibility"] != "public":
            raise HTTPException(404, "collection not found")
        await cur.execute(
            """SELECT path,title,position,formats,note FROM collection_sections
                WHERE collection_id=%s AND version=%s ORDER BY position""",
            (collection_id, head["live_version"]),
        )
        metadata = await cur.fetchall()
        await cur.execute(
            f"""WITH paper_questions AS MATERIALIZED (
                    SELECT DISTINCT a.canonical_id
                    FROM collection_papers cp JOIN appearances a ON a.paper_id=cp.paper_id
                    JOIN papers p ON p.id=cp.paper_id
                    WHERE cp.collection_id=%s AND cp.version=%s AND cp.allow_browse
                      AND {scope_condition('p', exam_scope)}
                ), readiness AS MATERIALIZED (
                    SELECT av.id,av.type,av.status,av.key_disputed,av.source_defect,
                           av.answer_text IS NOT NULL AS has_answer,
                           NULLIF(btrim(av.explanation),'') IS NULL AS missing_explanation,
                           CASE WHEN (SELECT COUNT(*) FROM paper_questions)>=50000
                           THEN bs.answer_status ELSE {answer_status_sql('av')} END AS answer_status
                    FROM paper_questions pq JOIN canonical_questions av ON av.id=pq.canonical_id
                    JOIN v_bank_answer_status bs ON bs.id=av.id
                    WHERE av.status IN ('live','held')
                )
                SELECT cp.paper_id AS id,COALESCE(NULLIF(btrim(cp.display_title),''),NULLIF(btrim(p.exam_name),''),NULLIF(btrim(p.paper_subject),''),cp.paper_id) AS title,
                      p.year,p.exam_name AS exam,p.paper_number,p.paper_subject AS subject,
                      p.source_file,p.pdf_url,cp.section_path,cp.allow_browse,cp.allow_practice,
                      (cp.as_mock OR COUNT(DISTINCT a.canonical_id) FILTER (WHERE av.answer_status IN ('official','verified')) > 0) AS allow_timed_test,cp.duration_minutes,
                      cp.marks_correct,cp.marks_wrong,cp.rule_source,cp.instructions,
                      COUNT(DISTINCT av.id)::int AS questions,
                      COUNT(DISTINCT a.canonical_id) FILTER (WHERE av.answer_status IN ('official','verified'))::int AS scorable,
                      COUNT(DISTINCT a.canonical_id) FILTER (WHERE av.type='descriptive')::int AS descriptive,
                      COUNT(DISTINCT a.canonical_id) FILTER (WHERE cp.allow_practice AND av.answer_status IN ('official','verified'))::int AS practice_count,
                      COUNT(DISTINCT av.id) FILTER (WHERE cp.allow_practice AND av.status='live' AND av.has_answer AND av.source_defect IS DISTINCT FROM 'duplicate-options' AND av.source_defect IS DISTINCT FROM 'unresolved-source')::int AS answerable_count,
                      COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status='verified')::int AS verified_solutions,
                      COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status='needs-review')::int AS needs_review,
                      COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status='unsolved')::int AS unsolved,
                      COUNT(DISTINCT av.id) FILTER (WHERE av.type='mcq' AND av.missing_explanation)::int AS missing_explanations,
                      COUNT(DISTINCT av.id) FILTER (WHERE av.status='held' OR av.key_disputed OR av.source_defect IN ('duplicate-options','unresolved-source'))::int AS blocked_count
                 FROM collection_papers cp
                 JOIN papers p ON p.id=cp.paper_id
                 LEFT JOIN appearances a ON a.paper_id=p.id
                 LEFT JOIN readiness av ON av.id=a.canonical_id
                WHERE cp.collection_id=%s AND cp.version=%s AND cp.allow_browse AND {scope_condition('p', exam_scope)}
                GROUP BY cp.paper_id,cp.display_title,p.exam_name,p.year,p.paper_number,
                         p.paper_subject,p.source_file,p.pdf_url,cp.section_path,cp.allow_browse,
                         cp.allow_practice,cp.as_mock,cp.duration_minutes,cp.marks_correct,
                         cp.marks_wrong,cp.rule_source,cp.instructions
                ORDER BY p.year DESC NULLS LAST,p.paper_number,p.paper_subject,cp.paper_id""",
            (collection_id, head["live_version"], collection_id, head["live_version"]),
        )
        paper_rows = await cur.fetchall()
        source_identities = await identities_for(cur, [r['id'] for r in paper_rows])
        papers = []
        for r in paper_rows:
            ident = display_identity(r["id"], None, source_identities)
            papers.append(CollectionPaper(
                **{**r,
                   "exam": ident.get("exam") or r["exam"],
                   "paper_label": ident["paper_label"],
                   "source_pdf_url": source_pdf_url(r.get("source_file"), r.get("pdf_url")),
                   "marks_correct": float(r["marks_correct"]) if r["marks_correct"] is not None else None,
                   "marks_wrong": float(r["marks_wrong"]) if r["marks_wrong"] is not None else None}
            ))
    # Keep indexed receipt probes below 50k questions. The measured full-bank
    # authority scan is only cheaper for large pools; CASE evaluates one branch.
    # The paper query is scoped by its paper, and matched already scopes question IDs.
    # Reapplying launch views here would rescan the complete appearance index.
    # Count distinct questions across paper appearances; do not add section totals
    # or treat the presence of an unreviewed answer as reviewed mock eligibility.
    async with cursor() as cur:
        await cur.execute("SET LOCAL jit=off")
        behavior = await collection_behavior(cur, [collection_id], exam_scope)
        # Wide taxonomy collections (any section without paper_ids) benefit from
        # declared joins. Small exam counts keep the default plan. Ends on commit.
        if behavior["has_wide_taxonomy"]:
            await cur.execute("SET LOCAL join_collapse_limit=1")
        matched_query = matched_sections_cte(
            exam_scope,
            collection_filter="AND c.id=%(collection_id)s",
        )
        await cur.execute(matched_query + f""", question_ids AS MATERIALIZED (
            SELECT DISTINCT id FROM matched
        ), readiness AS MATERIALIZED (
            SELECT av.id,av.source_defect,av.answer_text IS NOT NULL AS has_answer,
                   CASE WHEN (SELECT COUNT(*) FROM question_ids)>=50000
                   THEN bs.answer_status ELSE {answer_status_sql('av')} END AS answer_status
            FROM question_ids ids JOIN v_all_questions av ON av.id=ids.id
            JOIN v_bank_answer_status bs ON bs.id=av.id
        ) SELECT mx.path,GROUPING(mx.path) AS is_total,
            COUNT(DISTINCT av.id)::int AS questions,
            COUNT(DISTINCT mx.paper_id)::int AS papers,
            COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status IN ('official','verified'))::int AS scorable,
            COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status IN ('official','verified'))::int AS practice_count,
            COUNT(DISTINCT av.id) FILTER (WHERE av.has_answer AND av.source_defect IS DISTINCT FROM 'duplicate-options' AND av.source_defect IS DISTINCT FROM 'unresolved-source')::int AS answerable_count,
            COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status='needs-review')::int AS needs_review,
            COUNT(DISTINCT av.id) FILTER (WHERE av.answer_status='unsolved')::int AS unsolved
            FROM matched mx
            JOIN readiness av ON av.id=mx.id
            GROUP BY GROUPING SETS ((mx.path),())""",
            {"collection_id":collection_id}, prepare=False)
        detail_stats = await cur.fetchall()
    totals = next((row for row in detail_stats if row['is_total']), {'practice_count': 0, 'answerable_count': 0, 'needs_review': 0, 'unsolved': 0})
    readiness = {key:totals[key] for key in ('practice_count','answerable_count','needs_review','unsolved')}
    stats = {(collection_id,head['live_version'],row['path']):row for row in detail_stats if not row['is_total']}
    sections = []
    for row in metadata:
        counts = stats.get((collection_id, head["live_version"], row["path"]), {})
        sections.append(CollectionSection(
            **row, papers=counts.get("papers", 0),
            scorable=counts.get("scorable", 0), questions=counts.get("questions", 0),
        ))
    return CollectionDetail(
        id=head["id"], title=head["title"], kind=head["kind"], route=head["route"],
        visibility=head["visibility"], sections=len(sections),
        scorable=sum(s.scorable for s in sections), questions=sum(s.questions for s in sections),
        section_list=sections, paper_list=papers, **readiness,
    )


@router.get("/{collection_id}/paper-questions", response_model=PaperQuestionPage)
async def list_paper_questions(
    collection_id: str,
    request: Request,
    paper_id: str = Query(..., min_length=1, max_length=500),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user_id: str | None = Depends(browse_user),
    exam_scope: ExamScope = DEFAULT_SCOPE) -> PaperQuestionPage:
    """Browse a paper in printed order, preserving this appearance's options.

    Held items remain visible as source records, with their grading blocked.
    Correct answers are never included. Practice submissions use `option_order`
    to translate the printed choice back to the canonical option position.
    """
    async with cursor() as cur:
        registered = await is_registered_account(cur, user_id)
        staff = await is_staff_account(cur, user_id)
        limit = enforce_list_bounds(
            is_authenticated=registered,
            is_staff=staff,
            limit=limit,
            offset=offset,
            guest_message="Sign in with a free Finna account to view the full paper.",
        )
        await cur.execute(
            f"""SELECT 1 FROM collection_papers cp
                 JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
                WHERE cp.collection_id=%s AND cp.paper_id=%s AND cp.allow_browse
                  AND c.visibility='public' AND {scope_condition('c', exam_scope)} AND EXISTS(SELECT 1 FROM papers sp WHERE sp.id=cp.paper_id AND {scope_condition('sp', exam_scope)})""",
            (collection_id, paper_id),
        )
        if await cur.fetchone() is None:
            raise HTTPException(404, "paper not found in this exam")
        await cur.execute(
            """SELECT COUNT(*)::int AS n,
                      COUNT(DISTINCT v.id) FILTER(WHERE EXISTS (SELECT 1 FROM v_mock_practice mp WHERE mp.id=v.id))::int AS practice_count
                 FROM appearances a JOIN canonical_questions v ON v.id=a.canonical_id
                WHERE a.paper_id=%s AND v.status IN ('live','held')""", (paper_id,),
        )
        counts = await cur.fetchone()
        total = counts["n"]
        practice_count = counts["practice_count"]
        await cur.execute(
            f"""SELECT v.id,a.id AS appearance_id,a.qnum,a.page,p.year,a.series,
                      a.type,a.question,COALESCE(a.direction,v.direction) AS direction,
                      COALESCE(a.question_markup,v.question_markup) AS question_markup,
                      COALESCE(a.options_markup,v.options_markup) AS options_markup,
                      COALESCE(a.passage,v.passage) AS passage,a.marks,a.essay_kind,a.options,a.option_order,v.answer_source,
                      v.source_defect,v.key_disputed,v.dispute_note,(v.status='held') AS held,
                      (SELECT bs.answer_status FROM v_bank_answer_status bs WHERE bs.id=v.id) AS answer_status,
                      (v.answer_source='derived' AND EXISTS(SELECT 1 FROM v_reviewed_answer_publications rp WHERE rp.canonical_id=v.id)) AS reviewed_derived,
                      a.figure_image,
                      (v.answer_source IN ('official','key')) AS verified,
                      qc.subject_id AS taxonomy_subject_id,qc.subject_label AS taxonomy_subject,
                      qc.topic_id AS taxonomy_topic_id,qc.topic_label AS taxonomy_topic
                 FROM appearances a JOIN papers p ON p.id=a.paper_id
                 JOIN canonical_questions v ON v.id=a.canonical_id AND v.status IN ('live','held')
                 LEFT JOIN question_classifications qc
                   ON qc.question_id=v.id AND qc.review_status='approved'
                WHERE a.paper_id=%s
                ORDER BY a.qnum_seq NULLS LAST,a.qnum,a.id
                LIMIT %s OFFSET %s""", (paper_id, limit, offset),
        )
        rows = await cur.fetchall()
        enforce_question_quota(
            request,
            user_id=user_id,
            is_authenticated=registered,
            is_staff=staff,
            question_ids=[r["id"] for r in rows],
        )
        items = [PaperQuestion(**{**r, "figure_image_url": figure_image_url(r.get("figure_image"))}) for r in rows]
    return PaperQuestionPage(items=items,total=total,practice_count=practice_count,limit=limit,offset=offset)
