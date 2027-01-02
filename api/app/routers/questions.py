import hashlib, json, re
from datetime import date
from time import perf_counter
from contextlib import asynccontextmanager
from ..services.question_readiness import answer_status_sql, reviewed_answer_sql
from ..services.learning_taxonomy import path_projection, topic_expression
from ..services.selector import (
    collection_behavior,
    collection_membership_subquery,
    collection_source_area_sql,
    section_question_predicate,
)
from ..services.source_identity import identities_for, display_identity
from ..services.group_b_study import StudyArea, english_role_source, general_science_source, study_membership
from ..services.public_catalog_cache import public_catalog
from ..exam_scope import ExamScope, DEFAULT_SCOPE, pool_view, scope_condition, question_scope, pool_scope_filter
from psycopg.types.json import Jsonb
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field
from fastapi import APIRouter, Depends, HTTPException, Query, Response, Header, Request

from ..config import settings as app_settings
from ..db import cursor
from ..deps import browse_user, current_user
from ..services.anti_scrape import (
    enforce_answer_quota,
    enforce_list_bounds,
    enforce_question_quota,
    is_registered_account,
    is_staff_account,
    question_actor,
    watermark_explanation,
)
from ..schemas import (
    AnswerResult,
    AnswerSubmission,
    Appearance,
    CurrentAffairsMeta,
    QuestionDetail,
    QuestionListItem,
    QuestionPaperPage,
    QuestionPage,
    TaxonomyFacet,
    WrittenModelSolutionOut,
)
from ..source_files import figure_image_url, source_pdf_url
from ..services.written_solutions import public_solution_payload
from ..services.bank_review import protect_answer
from ..services.bank_review import snapshot as review_snapshot
from ..services.answer_comparison import published_comparison
from ..services.answer_reveals import record_reveal, require_fresh_attempt
from ..services.study_series import study_series_pool
from ..services.public_share import question_preview, share_page
from fastapi.responses import HTMLResponse

router = APIRouter(prefix="/api/questions", tags=["questions"])

# Three pools, and the difference matters:
#   all      — every live question, including questions without an answer.
#   scorable — official/key answers only, 12,319 rows at the 2026-10-19 sync.
#   practice — any answer passing the safety filters, 66,464 rows at that sync;
#              inferred answers are visibly unverified.
# See docs/DECISIONS.md #3.


# Columns every question response is built from. Note the absence of
# answer_text: see schemas.py.
_COLS = f"""
    v.id, type, question, direction, question_markup, options_markup, passage,
    options, subject, topic, difficulty,
    qc.subject_id AS taxonomy_subject_id, qc.subject_label AS taxonomy_subject,
    qc.topic_id AS taxonomy_topic_id, qc.topic_label AS taxonomy_topic,
    qc.subtopic_id AS taxonomy_subtopic_id, qc.subtopic_label AS taxonomy_subtopic,
    qc.review_status AS classification_status,
    answer_source, (v.status='held') AS held,
    {answer_status_sql()} AS answer_status,
    (v.answer_source='derived' AND {reviewed_answer_sql()}) AS reviewed_derived,
    (answer_source IN ('official','key')) AS verified,
    source_defect, key_disputed, dispute_note, v.times_asked, first_year, last_year
"""


@router.get("", response_model=QuestionPage)
async def list_questions(
    request: Request = None,
    pool: Literal["all", "scorable", "practice"] = "all",
    answer_status: Literal["official", "verified", "needs-review", "unsolved", "written"] | None = None,
    answer_statuses: Annotated[list[str] | None, Query()] = None,
    q: str | None = Query(None, min_length=2, max_length=120),
    year_from: int | None = Query(None, ge=1900, le=2100),
    year_to: int | None = Query(None, ge=1900, le=2100),
    years: Annotated[list[int] | None, Query()] = None,
    source: Annotated[list[str] | None, Query()] = None,
    subject_id: str | None = Query(None, min_length=2, max_length=100),
    subject_ids: Annotated[list[str] | None, Query()] = None,
    topic_id: str | None = Query(None, min_length=2, max_length=160),
    topic_ids: Annotated[list[str] | None, Query()] = None,
    study_area: StudyArea | None = None,
    shelf_id: str | None = Query(None, min_length=2, max_length=100),
    atlas_chapter: Annotated[str | None, Query(min_length=1,max_length=100)] = None,
    atlas_layer: Annotated[str | None, Query(min_length=1,max_length=100)] = None,
    learning_entry: str | None = Query(None, pattern=r"^learn_[0-9a-f]{32}$"),
    subtopic_id: str | None = Query(None, min_length=2, max_length=160),
    subtopic_ids: Annotated[list[str] | None, Query()] = None,
    collection_id: str | None = Query(None, min_length=2, max_length=80),
    collection_ids: Annotated[list[str] | None, Query()] = None,
    section_path: str | None = Query(None, min_length=2, max_length=160),
    section_paths: Annotated[list[str] | None, Query()] = None,
    paper_id: str | None = Query(None, min_length=1, max_length=500),
    source_papers: Annotated[list[str] | None, Query()] = None,
    exam_family: str | None = Query(None, min_length=2, max_length=40),
    essay_kind: Literal["essay", "letter", "precis", "comprehension"] | None = None,
    written_kind: Literal["objective", "structured", "composition"] | None = None,
    study_status: Literal["all", "unseen", "answered", "wrong", "ever_wrong"] = "all",
    order: Literal["repeated", "mixed", "paper", "newest"] = "repeated",
    seed: str = "",
    repeats_only: bool = False,
    ca_updated: bool = False,
    origin: Literal["paper", "community", "all"] = "paper",
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user_id: str | None = Depends(browse_user),
    exam_scope: ExamScope = DEFAULT_SCOPE) -> QuestionPage:
    if len(seed)>64 or (seed and not all(c.isascii() and (c.isalnum() or c in "-_") for c in seed)):
        raise HTTPException(422, "Invalid question order seed")
    if order=="mixed" and not seed:
        raise HTTPException(422, "Mixed order needs a seed")
    if order=="paper" and not paper_id:
        raise HTTPException(422, "Paper order needs a specific paper")
    if source_papers and (not collection_id or len(source_papers)>200 or any(not p or len(p)>500 for p in source_papers)):
        raise HTTPException(422, "Choose up to 200 source papers inside a collection")
    clean_collection_ids: list[str] = []
    if collection_ids:
        if len(collection_ids) > 12:
            raise HTTPException(422, "Choose at most 12 collections")
        seen_cids: set[str] = set()
        for cid in collection_ids:
            c_norm = (cid or "").strip()
            if len(c_norm) < 2 or len(c_norm) > 80 or c_norm == "group-b":
                raise HTTPException(422, "Invalid collection_ids entry")
            if c_norm not in seen_cids:
                seen_cids.add(c_norm)
                clean_collection_ids.append(c_norm)
    clean_section_paths: list[str] = []
    if section_paths:
        if len(section_paths) > 20:
            raise HTTPException(422, "Choose at most 20 section_paths")
        seen_sp: set[str] = set()
        for sp in section_paths:
            sp_norm = (sp or "").strip()
            if len(sp_norm) < 2 or len(sp_norm) > 160:
                raise HTTPException(422, "Invalid section_paths entry")
            if sp_norm not in seen_sp:
                seen_sp.add(sp_norm)
                clean_section_paths.append(sp_norm)
    from ..services.browse_allowance import allowance, power_filter, query_key, FILTERS
    arguments = locals().copy()
    filters = {key: arguments.get(key) for key in FILTERS}
    view = pool_view(pool, exam_scope)
    where: list[str] = []
    params: dict[str, object] = {}
    if exam_scope != 'all' and (collection_id or clean_collection_ids or paper_id):
        # The candidate set is small. Probe its source scope by canonical ID
        # instead of DISTINCT-ing every appearance in the launch archive.
        view = pool_view(pool, 'all')
        where.append(f"""EXISTS (SELECT 1 FROM appearances qa JOIN papers qp ON qp.id=qa.paper_id
            WHERE qa.canonical_id=v.id AND {scope_condition('qp', exam_scope)} OFFSET 0)""")
    else:
        scope_pred = pool_scope_filter('v', exam_scope)
        if scope_pred != 'TRUE':
            where.append(scope_pred)

    if atlas_layer and not atlas_chapter:
        raise HTTPException(422,'Choose an Atlas chapter before a layer')
    if atlas_chapter:
        if request is not None and getattr(request.state,'mobile_session',None):
            raise HTTPException(403,'Use the website for Atlas question lenses')
        from ..services import atlas_bindings as atlas
        from .learning import not_assessed
        where.extend([atlas.membership(),not_assessed('v')])
        params.update(atlas_chapter=atlas_chapter,atlas_layer=atlas_layer,atlas_hashes=atlas.HASHES,user=user_id)

    if origin != "all":
        where.append("EXISTS (SELECT 1 FROM appearances oa JOIN papers op ON op.id=oa.paper_id WHERE oa.canonical_id=v.id AND oa.is_primary AND ((op.exam_type='Community')=%(community)s)" + (" OFFSET 0" if collection_id or paper_id else "") + ")")
        params["community"] = origin == "community"

    if learning_entry:
        where.append("EXISTS (SELECT 1 FROM learning_catalog lc WHERE lc.id=%(learning_entry)s AND lc.live_payload IS NOT NULL AND lc.live_payload->'question_ids' ? v.id)")
        params["learning_entry"] = learning_entry
        where.append("v.id IN (SELECT id FROM v_mock_practice)")

    if source:
        # Whitelisted against the enum rather than interpolated: this value
        # reaches a query, and the CHECK constraint is not a sanitiser.
        allowed = {"official", "key", "derived", "inferred", "none"}
        chosen = [s for s in source if s in allowed]
        if not chosen:
            raise HTTPException(422, "no recognised answer_source values")
        where.append("answer_source = ANY(%(source)s)")
        params["source"] = chosen
        filters['source'] = chosen
    if answer_status:
        where.append(f"({answer_status_sql()})=%(answer_status)s")
        params["answer_status"] = answer_status
    elif answer_statuses:
        allowed_statuses = {"official", "verified", "needs-review", "unsolved", "written"}
        chosen_statuses = [s for s in answer_statuses if s in allowed_statuses]
        if not chosen_statuses:
            raise HTTPException(422, "no recognised answer_statuses values")
        where.append(f"({answer_status_sql()})=ANY(%(answer_statuses)s)")
        params["answer_statuses"] = chosen_statuses
    if repeats_only:
        where.append("times_asked >= 2")
    if exam_family:
        clean_family = exam_family.strip()
        if not clean_family or not all(c.isascii() and (c.isalnum() or c in "-_ ") for c in clean_family):
            raise HTTPException(422, "Invalid exam_family filter")
        where.append(
            "EXISTS (SELECT 1 FROM appearances fa"
            " JOIN appearance_sittings aps ON aps.appearance_id=fa.id"
            " JOIN sittings fs ON fs.id=aps.sitting_id"
            " WHERE fa.canonical_id=v.id AND fs.exam_family=%(exam_family)s)"
        )
        params["exam_family"] = clean_family

    browse_allowance = None
    async with cursor() as cur:
        registered = await is_registered_account(cur, user_id)
        staff = await is_staff_account(cur, user_id)
        limit = enforce_list_bounds(
            is_authenticated=registered,
            is_staff=staff,
            limit=limit,
            offset=offset,
            guest_message="Sign in with a free Finna account to browse more questions.",
        )
        behavior = (
            await collection_behavior(cur, [collection_id], exam_scope)
            if collection_id and collection_id != 'group-b'
            else {
                "exists": False,
                "series_grouping": False,
                "science_projection": False,
                "gk_gs_label": None,
                "has_wide_taxonomy": False,
                "section_paths": set(),
            }
        )
        path_table = "question_classifications" if study_area else "v_question_paths"
        primary_path = " AND x.review_status='approved' AND x.is_primary" if study_area else ""
        # Only approved taxonomy claims feed learner filters. Pending proposals
        # remain stored with provenance but are never presented as established.
        multi_subjects = [s for s in (subject_ids or []) if 2 <= len(s) <= 100]
        multi_topics = [t for t in (topic_ids or []) if 2 <= len(t) <= 160]
        multi_subtopics = [st for st in (subtopic_ids or []) if 2 <= len(st) <= 160]
        clerical_science = behavior["science_projection"] and not study_area and not (topic_id and topic_id.startswith("prelims-group:"))
        if clerical_science and (subject_id or topic_id or subtopic_id or multi_subjects or multi_topics or multi_subtopics):
            # Match one projected path so the map and results share exact semantics.
            path_filters = ["x.question_id=v.id", "x.review_status='approved'"]
            for name, value in [('subject_id', subject_id), ('topic_id', topic_id), ('subtopic_id', subtopic_id)]:
                if value:
                    path_filters.append(f"x.{name}=%({name})s")
                    params[name] = value
            if not subject_id and multi_subjects:
                path_filters.append("x.subject_id=ANY(%(multi_subjects)s)")
                params["multi_subjects"] = multi_subjects
            if not topic_id and multi_topics:
                path_filters.append("x.topic_id=ANY(%(multi_topics)s)")
                params["multi_topics"] = multi_topics
            if not subtopic_id and multi_subtopics:
                path_filters.append("x.subtopic_id=ANY(%(multi_subtopics)s)")
                params["multi_subtopics"] = multi_subtopics
            where.append(f"EXISTS (SELECT 1 FROM ({path_projection(clerical_science=True)}) x WHERE {' AND '.join(path_filters)})")
        elif subject_id == 'gk-gs':
            if study_area:
                general_membership, general_params = study_membership('gk-gs', collection_id, exam_scope)
                where.append(f"v.id IN ({general_membership})")
                params.update(general_params)
            else:
                where.append("EXISTS (SELECT 1 FROM v_question_paths x WHERE x.question_id=v.id AND x.subject_id IN ('general-knowledge','general-studies'))")
        elif subject_id:
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND x.subject_id=%(subject_id)s{primary_path})")
            params["subject_id"] = subject_id
        elif multi_subjects:
            expanded_subjects: list[str] = []
            for sid in multi_subjects:
                if sid == 'gk-gs':
                    expanded_subjects.extend(['general-knowledge', 'general-studies'])
                else:
                    expanded_subjects.append(sid)
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND x.subject_id=ANY(%(multi_subjects)s){primary_path})")
            params["multi_subjects"] = list(dict.fromkeys(expanded_subjects))
        prelims_group = topic_id.removeprefix('prelims-group:') if topic_id and topic_id.startswith('prelims-group:') else None
        if prelims_group:
            if collection_id != 'combined-prelims' or section_path not in ('gs', 'aptitude'):
                raise HTTPException(422, 'Prelims study groups require a Prelims paper section')
            from ..services.prelims_study_groups import group_expression
            group_sql = group_expression('x', aptitude=section_path == 'aptitude')
            # Mirrors the communication/decision-making discovery entry in the map.
            extra = " OR x.subject_id='reasoning-and-aptitude'" if section_path == 'aptitude' and prelims_group == 'Communication & decision-making' else ''
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND ({group_sql}=%(prelims_group)s{extra}){primary_path})")
            params['prelims_group'] = prelims_group
        if topic_id and not clerical_science and not prelims_group:
            topic_column = topic_expression("x", include_science=bool(study_area)) if topic_id.startswith("gk-gs:") else "x.topic_id"
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND {topic_column}=%(topic_id)s{primary_path})")
            params["topic_id"] = topic_id
        elif multi_topics and not clerical_science and not prelims_group:
            gk_expr = topic_expression("x", include_science=bool(study_area))
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND (x.topic_id=ANY(%(multi_topics)s) OR {gk_expr}=ANY(%(multi_topics)s)){primary_path})")
            params["multi_topics"] = multi_topics
        if subtopic_id and not clerical_science:
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND x.subtopic_id=%(subtopic_id)s{primary_path})")
            params['subtopic_id']=subtopic_id
        elif multi_subtopics and not clerical_science:
            where.append(f"EXISTS (SELECT 1 FROM {path_table} x WHERE x.question_id=v.id AND x.subtopic_id=ANY(%(multi_subtopics)s){primary_path})")
            params['multi_subtopics']=multi_subtopics
        if shelf_id:
            where.append("v.id IN (SELECT x.question_id FROM library_shelves sh JOIN v_question_paths x ON (x.subject_id=ANY(sh.match_ids) OR x.topic_id=ANY(sh.match_ids) OR x.subtopic_id=ANY(sh.match_ids)) WHERE sh.active AND sh.id=%(shelf_id)s)")
            params['shelf_id']=shelf_id
        if study_area:
            membership, area_params = study_membership(study_area, collection_id, exam_scope, source_papers)
            where.append(f"v.id IN ({membership})")
            params.update(area_params)
        elif collection_id == 'group-b':
            raise HTTPException(422, 'Choose a Group B learning area')
        if clean_collection_ids and not study_area:
            merged_cids = list(dict.fromkeys(([collection_id] if collection_id and collection_id != 'group-b' else []) + clean_collection_ids))
            params["collection_ids"] = merged_cids
            where.append(f"v.id IN ({collection_membership_subquery(exam_scope, collection_param='collection_ids', multi=True)})")
        elif collection_id and collection_id != 'group-b' and not study_area:
            params["collection_id"] = collection_id
            if not (ca_updated and collection_id == 'subject-current-affairs'):
                # Resolve module membership once via the shared three-key selector.
                where.append(f"v.id IN ({collection_membership_subquery(exam_scope)})")
        # Historical all-paper bookmarks (`section_path=papers`) predate multi-section
        # splits (e.g. GS/Aptitude). When a module has live sections none of which
        # is 'papers', treat the legacy bookmark as unfiltered across the module.
        if (
            collection_id
            and section_path == 'papers'
            and behavior["section_paths"]
            and 'papers' not in behavior["section_paths"]
        ):
            section_path = None
        if clean_section_paths and not section_path:
            where.append(f"""EXISTS (
                SELECT 1 FROM collection_sections ss
                JOIN collections sc ON sc.id=ss.collection_id AND sc.live_version=ss.version
                WHERE ss.collection_id=%(section_collection)s AND ss.path=ANY(%(section_paths)s)
                  AND {section_question_predicate('ss')}
            )""")
            params["section_collection"] = collection_id
            params["section_paths"] = clean_section_paths
        elif section_path:
            where.append(f"""EXISTS (
                SELECT 1 FROM collection_sections ss
                JOIN collections sc ON sc.id=ss.collection_id AND sc.live_version=ss.version
                WHERE ss.collection_id=%(section_collection)s AND ss.path=%(section_path)s
                  AND {section_question_predicate('ss')}
            )""")
            params["section_collection"] = collection_id
            params["section_path"] = section_path
        if paper_id:
            where.append(f"""EXISTS(SELECT 1 FROM papers sp WHERE sp.id=%(paper_id)s AND {scope_condition('sp', exam_scope)})""")
            if collection_id and collection_id != 'group-b':
                where.append(f"""EXISTS (SELECT 1 FROM appearances pa
                    JOIN collection_papers cp ON cp.paper_id=pa.paper_id
                    JOIN collections pc ON pc.id=cp.collection_id AND pc.live_version=cp.version
                    WHERE pa.canonical_id=v.id AND pa.paper_id=%(paper_id)s
                      AND cp.collection_id=%(collection_id)s AND pc.visibility='public' AND {scope_condition('pc', exam_scope)})""")
            else:
                where.append("EXISTS (SELECT 1 FROM appearances pa WHERE pa.canonical_id=v.id AND pa.paper_id=%(paper_id)s)")
            params["paper_id"] = paper_id
        if source_papers:
            where.append(f"""EXISTS (SELECT 1 FROM appearances spa
                JOIN collection_papers scp ON scp.paper_id=spa.paper_id
                JOIN collections sc ON sc.id=scp.collection_id AND sc.live_version=scp.version
                WHERE spa.canonical_id=v.id AND spa.paper_id=ANY(%(source_papers)s)
                  AND scp.collection_id=%(collection_id)s AND scp.allow_browse
                  AND sc.visibility='public' AND {scope_condition('sc', exam_scope)})""")
            params['source_papers'] = source_papers
            params['collection_id'] = collection_id
        if essay_kind:
            where.append("EXISTS (SELECT 1 FROM appearances ea WHERE ea.canonical_id=v.id AND ea.essay_kind=%(essay_kind)s)")
            params["essay_kind"] = essay_kind
        if written_kind:
            where.append("EXISTS (SELECT 1 FROM canonical_questions wq WHERE wq.id=v.id AND wq.written_kind=%(written_kind)s)")
            params["written_kind"] = written_kind
        if ca_updated:
            where.append("""EXISTS (
                SELECT 1 FROM current_affairs_links cal
                JOIN current_affairs_entities cae ON cae.live_revision = cal.revision_id
                JOIN current_affairs_revisions car ON car.id = cae.live_revision AND car.state = 'published'
                WHERE cal.canonical_id = v.id
            )""")

        status_where = []
        if study_status != "all":
            attempt_exists = """EXISTS (SELECT 1 FROM attempts sa WHERE sa.user_id=%(user_id)s
                             AND sa.canonical_id=v.id AND sa.collection_id IS NOT DISTINCT FROM %(study_collection)s)"""
            if study_area:
                attempt_exists="EXISTS (SELECT 1 FROM attempts sa WHERE sa.user_id=%(user_id)s AND sa.canonical_id=v.id AND sa.collection_id=ANY(%(gb_collections)s))"
            elif clean_collection_ids:
                params["study_collections"] = params["collection_ids"]
                attempt_exists="EXISTS (SELECT 1 FROM attempts sa WHERE sa.user_id=%(user_id)s AND sa.canonical_id=v.id AND sa.collection_id=ANY(%(study_collections)s))"
            elif shelf_id and not collection_id:
                attempt_exists="EXISTS (SELECT 1 FROM attempts sa WHERE sa.user_id=%(user_id)s AND sa.canonical_id=v.id)"
            params["user_id"] = user_id
            params["study_collection"] = collection_id
            if study_status == "unseen":
                status_where.append(f"NOT {attempt_exists}")
            elif study_status == "answered":
                status_where.append(attempt_exists)
            elif study_status == "ever_wrong":
                status_where.append(attempt_exists.replace("sa.canonical_id=v.id", "sa.canonical_id=v.id AND NOT sa.correct"))
            else:
                scope="" if shelf_id and not collection_id else " AND sa.collection_id IS NOT DISTINCT FROM %(study_collection)s"
                inner_scope="" if shelf_id and not collection_id else " AND sa2.collection_id IS NOT DISTINCT FROM sa.collection_id"
                if study_area:
                    scope=" AND sa.collection_id=ANY(%(gb_collections)s)"
                    inner_scope=" AND sa2.collection_id=ANY(%(gb_collections)s)"
                elif clean_collection_ids:
                    scope=" AND sa.collection_id=ANY(%(study_collections)s)"
                    inner_scope=" AND sa2.collection_id=ANY(%(study_collections)s)"
                status_where.append("EXISTS (SELECT 1 FROM attempts sa WHERE sa.user_id=%(user_id)s AND sa.canonical_id=v.id"+scope+" AND sa.id=(SELECT MAX(sa2.id) FROM attempts sa2 WHERE sa2.user_id=sa.user_id AND sa2.canonical_id=sa.canonical_id"+inner_scope+") AND NOT sa.correct)")

        if q:
            # Uses the GIN tsvector index (with prefix matching) + GIN trigram index on stem_norm
            # so partial words, Mizo terms, and codes like 371G match quickly.
            clean_q = " ".join(q.split())
            tokens = [t.lower() for t in re.findall(r"[A-Za-z0-9]+", clean_q) if len(t) >= 2][:8]
            stem_pat = "%" + clean_q.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
            params["q_stem"] = stem_pat
            params["q_exact"] = clean_q
            if tokens:
                params["q_tsq"] = " & ".join(f"{t}:*" for t in tokens)
                where.append("(v.search @@ to_tsquery('english', %(q_tsq)s) OR v.stem_norm ILIKE %(q_stem)s OR v.id = %(q_exact)s)")
            else:
                where.append("(v.stem_norm ILIKE %(q_stem)s OR v.question ILIKE %(q_stem)s OR v.id = %(q_exact)s)")
        if years:
            valid_years = [y for y in years if 1900 <= y <= 2100]
            if not valid_years:
                raise HTTPException(422, "years must be between 1900 and 2100")
            where.append("EXISTS (SELECT 1 FROM appearances ya JOIN papers yp ON yp.id=ya.paper_id WHERE ya.canonical_id=v.id AND yp.year=ANY(%(years)s))")
            params["years"] = valid_years
        elif shelf_id and (year_from is not None or year_to is not None):
            where.append("EXISTS (SELECT 1 FROM appearances ya JOIN papers yp ON yp.id=ya.paper_id WHERE ya.canonical_id=v.id AND yp.year BETWEEN %(year_from)s AND %(year_to)s)")
            params['year_from']=year_from or 1900
            params['year_to']=year_to or 2100
        else:
            if year_from is not None:
                where.append("last_year >= %(year_from)s")
                params["year_from"] = year_from
            if year_to is not None:
                where.append("first_year <= %(year_to)s")
                params["year_to"] = year_to

        source_area = ""
        if study_area:
            source_area = """AND a.paper_id IN (SELECT gp.paper_id FROM collection_papers gp
                JOIN collections gr ON gr.id=gp.collection_id AND gr.live_version=gp.version
                WHERE gp.collection_id=ANY(%(gb_collections)s) AND gp.allow_browse AND gr.visibility='public')"""
            if study_area == 'technical':
                source_area += " AND a.paper_id=ANY(%(gb_technical_papers)s)"
            elif study_area == 'reviewed-common':
                source_area += f" AND ({english_role_source('a')} OR {general_science_source('a')})"
            elif study_area in ('common', 'gk-gs'):
                source_area += f" AND (qc.subject_id<>'science' OR {general_science_source('a')})"
            if paper_id:
                source_area += " AND a.paper_id=%(paper_id)s"
        elif clean_collection_ids:
            source_area = collection_source_area_sql("collection_ids", multi=True)
            if paper_id:
                source_area += " AND a.paper_id=%(paper_id)s"
        elif collection_id:
            # A shared canonical question must show a source from the active exam.
            source_area = collection_source_area_sql("collection_id")
            if paper_id:
                source_area += " AND a.paper_id=%(paper_id)s"
        if source_papers:
            source_area += " AND a.paper_id=ANY(%(source_papers)s)"
        clause = f"WHERE {' AND '.join(where)}" if where else ""
        grouped = behavior["series_grouping"] and not paper_id and not study_area
        if grouped:
            view = study_series_pool(view, clause, wide_taxonomy=behavior["has_wide_taxonomy"])
            params.update(series_user=user_id, series_collection=collection_id)
            if study_status == "ever_wrong":
                status_where = ["v.series_ever_wrong"]
            clause = f"WHERE {' AND '.join(status_where)}" if status_where else ""
        elif status_where:
            clause = f"WHERE {' AND '.join(where + status_where)}"

        if atlas_chapter:
            await atlas.current_chapter(cur,atlas_chapter,atlas_layer)
        if power_filter(filters):
            browse_allowance = await allowance(cur, user_id, request_key=query_key(filters))
        if learning_entry:
            from .current_affairs import no_assessment
            await no_assessment(cur,user_id)
        if study_area or behavior["has_wide_taxonomy"]:
            await cur.execute("SET LOCAL jit=off")
        if behavior["has_wide_taxonomy"]:
            await cur.execute("SET LOCAL join_collapse_limit=1")

        # A seeded hash mixes the filtered pool once; pagination/reload retain
        # the same order. Group identities stay stable after an attempt picks a
        # different booklet representative. No per-request random sort.
        sort_key = "v.times_asked"
        direction = "DESC"
        # Use the source sequence before pagination, including numbering resets
        # and written subquestions. Old sources without a sequence fall back to
        # their numeric printed number rather than lexical 1, 10, 2 ordering.
        paper_sequence = "COALESCE(a.qnum_seq, substring(a.qnum from '^[0-9]{1,9}')::integer)"
        source_order = ""
        if order == 'paper':
            sort_key = f"""(SELECT ROW({paper_sequence},a.page,a.qnum,a.id)
                FROM appearances a WHERE a.canonical_id=v.id AND a.paper_id=%(paper_id)s
                ORDER BY {paper_sequence} NULLS LAST,a.page NULLS LAST,a.qnum,a.id LIMIT 1)"""
            direction = "ASC"
            source_order = f"{paper_sequence} NULLS LAST,a.page NULLS LAST,a.qnum,a.id,"
        if order == 'mixed':
            sort_key = "md5(" + ("v.study_series_key::text" if grouped else "v.id") + " || %(order_seed)s)"
            params['order_seed'] = seed
            direction = "ASC"
        if order == 'newest':
            sort_key = "COALESCE(v.last_year, v.first_year, 0)"
            direction = "DESC"
        # Compute total count and the paginated slice in one pass over the
        # filtered pool instead of executing the view/CTE twice per request.
        await cur.execute(
            f"""WITH pool AS MATERIALIZED (
                    SELECT v.id,{sort_key} AS sort_key FROM {view} v {clause}
                ), selected AS MATERIALIZED (
                    SELECT id,sort_key,(SELECT COUNT(*) FROM pool) AS _total_count
                    FROM pool
                    ORDER BY sort_key {direction},id
                    LIMIT %(limit)s OFFSET %(offset)s
                )
                SELECT {_COLS},selected._total_count,src.figure_image,COALESCE(src.has_diagram,false) AS has_diagram,
                       src.paper_id AS source_paper_id,src.year AS source_year,
                       src.exam AS source_exam,src.paper AS source_paper,
                       src.paper_subject AS source_paper_subject,
                       src.qnum AS source_qnum,src.page AS source_page,
                       src.series AS source_series,src.source_file,src.pdf_url
                  FROM selected JOIN v_all_questions v ON v.id=selected.id
                  LEFT JOIN question_classifications qc ON qc.question_id=v.id AND qc.review_status='approved'
                LEFT JOIN LATERAL (
                    SELECT a.figure_image,a.has_diagram,a.paper_id,a.qnum,a.page,a.series,
                           p.year,p.exam_name AS exam,p.paper_number AS paper,p.paper_subject,p.source_file,p.pdf_url
                      FROM appearances a JOIN papers p ON p.id=a.paper_id
                     WHERE a.canonical_id=v.id AND {scope_condition('p', exam_scope)} {source_area}
                     ORDER BY (a.paper_id=%(source_paper_id)s) DESC NULLS LAST,
                              {source_order}
                              (p.year BETWEEN %(source_year_from)s AND %(source_year_to)s) DESC NULLS LAST,
                              (a.figure_image IS NOT NULL) DESC,p.year DESC NULLS LAST,
                              a.page NULLS LAST LIMIT 1
                ) src ON TRUE
                ORDER BY selected.sort_key {direction}, selected.id""",
            {**params, "source_paper_id": paper_id, "source_year_from": (year_from or 1900) if shelf_id and (year_from is not None or year_to is not None) else None, "source_year_to": (year_to or 2100) if shelf_id and (year_from is not None or year_to is not None) else None, "limit": limit, "offset": offset},
        )
        rows = await cur.fetchall()
        enforce_question_quota(
            request,
            user_id=user_id,
            is_authenticated=registered,
            is_staff=staff,
            question_ids=[r["id"] for r in rows],
        )
        if rows:
            total = rows[0].pop("_total_count")
            for r in rows[1:]:
                r.pop("_total_count", None)
        elif offset > 0:
            await cur.execute(f"SELECT COUNT(*) AS n FROM {view} v {clause}", params)
            row = await cur.fetchone()
            total = row["n"] if row else 0
        else:
            total = 0
        items = await question_items(cur, rows, user_id)

    return QuestionPage(items=items, total=total, limit=limit, offset=offset,
                        browse_allowance=browse_allowance)


async def current_affairs_meta_for(cur, rows: list[dict]) -> dict[str, CurrentAffairsMeta]:
    """Build spoiler-free dated/current-affairs metadata for a batch of questions.

    Never exposes answer-bearing fact text before the learner answers; only flags
    whether a question is time-sensitive/historical and whether a published dated-fact
    update exists for it.
    """
    qids = [r["id"] for r in rows if r.get("id")]
    if not qids:
        return {}
    contexts: dict[str, str] = {}
    await cur.execute(
        "SELECT question_id, payload->>'time_behavior' AS time_behavior "
        "FROM bank_question_contexts WHERE question_id = ANY(%s)",
        (qids,),
    )
    for c in await cur.fetchall():
        tb = c.get("time_behavior")
        if tb in ("unknown", "static", "dated-event", "changes-over-time"):
            contexts[c["question_id"]] = tb

    updates: dict[str, dict] = {}
    await cur.execute(
        """SELECT l.canonical_id, e.id AS entity_id, e.name AS entity_name, r.payload
             FROM current_affairs_links l
             JOIN current_affairs_entities e ON e.live_revision = l.revision_id
             JOIN current_affairs_revisions r ON r.id = e.live_revision AND r.state = 'published'
            WHERE l.canonical_id = ANY(%s)""",
        (qids,),
    )
    for u in await cur.fetchall():
        cid = u["canonical_id"]
        slot = updates.setdefault(
            cid,
            {
                "entities": set(),
                "latest_label": None,
                "latest_sort": "",
                "latest_value": None,
                "latest_entity_name": None,
                "latest_source_url": None,
                "latest_source_title": None,
            },
        )
        slot["entities"].add(u["entity_id"])
        facts = (u.get("payload") or {}).get("facts") or []
        for f in facts:
            # Prefer open-ended current facts (effective_until is None) when dates tie.
            is_open = "1" if not f.get("effective_until") else "0"
            raw_date = str(f.get("period_end") or f.get("period_start") or f.get("effective_on") or f.get("source_date") or "")
            sort_key = f"{is_open}:{raw_date}"
            label = f.get("period_label") or (raw_date[:4] if len(raw_date) >= 4 else None)
            if sort_key >= slot["latest_sort"] and f.get("value"):
                slot["latest_sort"] = sort_key
                slot["latest_label"] = str(label)[:32] if label else slot["latest_label"]
                slot["latest_value"] = str(f["value"])[:400]
                slot["latest_entity_name"] = str(u.get("entity_name") or "")[:160] or None
                slot["latest_source_url"] = str(f.get("source_url") or "")[:500] or None
                slot["latest_source_title"] = str(f.get("source_title") or "")[:160] or None

    today_year = date.today().year
    out: dict[str, CurrentAffairsMeta] = {}
    for row in rows:
        qid = row["id"]
        is_ca = row.get("taxonomy_topic_id") == "general-studies/current-affairs"
        tb = contexts.get(qid, "unknown")
        upd = updates.get(qid)
        has_update = bool(upd and upd["entities"])
        if not (is_ca or tb in ("dated-event", "changes-over-time") or has_update):
            continue
        ref_year = row.get("source_year") or row.get("last_year") or row.get("first_year")
        is_historical = bool(ref_year and ref_year < today_year)
        show_updated_fact = bool(has_update and is_historical and upd and upd["latest_value"])
        out[qid] = CurrentAffairsMeta(
            is_current_affairs=is_ca,
            time_behavior=tb,
            reference_year=ref_year,
            is_historical=is_historical,
            has_published_update=has_update,
            latest_update_label=upd["latest_label"] if upd else None,
            published_entity_count=len(upd["entities"]) if upd else 0,
            latest_entity_name=upd["latest_entity_name"] if show_updated_fact else None,
            latest_fact_value=upd["latest_value"] if show_updated_fact else None,
            latest_source_url=upd["latest_source_url"] if show_updated_fact else None,
            latest_source_title=upd["latest_source_title"] if show_updated_fact else None,
        )
    return out


async def _sittings_for(cur, qids: list[str]) -> dict[str, list[str]]:
    """Batch-load normalized compilation sitting labels (e.g. SSC CGL/CHSL/MTS shifts)."""
    if not qids:
        return {}
    await cur.execute(
        """SELECT a.canonical_id, aps.raw_label, s.year, s.exam_family
             FROM appearances a
             JOIN appearance_sittings aps ON aps.appearance_id = a.id
             JOIN sittings s ON s.id = aps.sitting_id
            WHERE a.canonical_id = ANY(%s)
            ORDER BY s.year DESC NULLS LAST, s.exam_family, aps.raw_label""",
        (qids,),
    )
    out: dict[str, list[str]] = {}
    for r in await cur.fetchall():
        cid = r["canonical_id"]
        label = (r.get("raw_label") or "").strip()
        if label.startswith("(") and label.endswith(")"):
            # Only unwrap an outer pair that wraps the whole label, never chop a trailing "(Shift-I)"
            depth = 0
            wraps_all = True
            for idx, ch in enumerate(label):
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                    if depth == 0 and idx < len(label) - 1:
                        wraps_all = False
                        break
            if wraps_all and depth == 0:
                label = label[1:-1].strip()
        if not label:
            continue
        bucket = out.setdefault(cid, [])
        if label not in bucket:
            bucket.append(label)
    return out


async def question_items(cur, selected_rows, atlas_user=None):
    """Shared answer-free serializer for catalog pages and saved study sets."""
    if not selected_rows:
        return []
    items = []
    await cur.execute("SELECT * FROM v_question_paths WHERE question_id=ANY(%s) ORDER BY is_primary DESC,subject_label,topic_label",([r['id'] for r in selected_rows],))
    paths={}
    for path in await cur.fetchall():paths.setdefault(path['question_id'],[]).append(path)
    from ..services.atlas_bindings import reverse
    atlas_links = await reverse(cur,[r['id'] for r in selected_rows],atlas_user)
    source_identities = await identities_for(cur, [r["source_paper_id"] for r in selected_rows if r.get("source_paper_id")])
    ca_meta = await current_affairs_meta_for(cur, selected_rows)
    sitting_qids = [
        r["id"]
        for r in selected_rows
        if r["id"].startswith("cq_ssc_") or (r.get("source_paper_id") or "").startswith("ssc/")
    ]
    sittings_map = await _sittings_for(cur, sitting_qids) if sitting_qids else {}
    written_kinds: dict[str, str] = {}
    solved_written_ids: set[str] = set()
    desc_ids = [r["id"] for r in selected_rows if r.get("type") == "descriptive"]
    if desc_ids:
        await cur.execute("SELECT id, written_kind FROM canonical_questions WHERE id = ANY(%s) AND written_kind IS NOT NULL", (desc_ids,))
        written_kinds = {w["id"]: w["written_kind"] for w in await cur.fetchall()}
        await cur.execute(
            "SELECT canonical_id FROM written_model_solutions WHERE canonical_id = ANY(%s) AND status = 'published'",
            (desc_ids,),
        )
        solved_written_ids = {w["canonical_id"] for w in await cur.fetchall()}
    for row in selected_rows:
        row['taxonomy_paths']=paths.get(row['id'],[])
        row['atlas_links']=atlas_links.get(row['id'],[])
        if row.get("type") == "descriptive":
            row["written_kind"] = written_kinds.get(row["id"])
            row["has_written_solution"] = row["id"] in solved_written_ids
        source = None
        if row.get("source_paper_id"):
            source = Appearance(
                paper_id=row["source_paper_id"], year=row.get("source_year"),
                exam=row.get("source_exam"), paper=row.get("source_paper"),
                paper_subject=row.get("source_paper_subject"),
                qnum=row.get("source_qnum"), page=row.get("source_page"),
                series=row.get("source_series"),
                source_pdf_url=source_pdf_url(row.get("source_file"), row.get("pdf_url")),
            )
            source = source.model_copy(update=display_identity(source.paper_id, source.qnum, source_identities))
        items.append(QuestionListItem(
            **{**row, "figure_image_url": figure_image_url(row.get("figure_image")),
               "source_appearance": source,
               "current_affairs_meta": ca_meta.get(row["id"]),
               "sittings": sittings_map.get(row["id"], [])}
        ))
    return items


@router.get("/essay-catalog")
async def essay_catalog(
    essay_kind: Literal["essay", "letter", "precis", "comprehension"] = "essay",
    collection_id: str | None = Query(None, min_length=2, max_length=80),
    include_prompts: bool = False,
):
    """Lightweight writing-studio catalog: kind counts, per-year histogram, and optional exam-scoped prompt list."""
    col_join = (
        "JOIN collection_papers cp ON cp.paper_id = a.paper_id "
        "JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version"
        if collection_id
        else ""
    )
    col_where = "AND c.id = %(collection_id)s" if collection_id else ""
    params: dict[str, object] = {"essay_kind": essay_kind}
    if collection_id:
        params["collection_id"] = collection_id

    async with cursor() as cur:
        await cur.execute(
            f"""SELECT a.essay_kind, count(DISTINCT a.canonical_id)::int AS count
                  FROM appearances a
                  JOIN canonical_questions q ON q.id = a.canonical_id
                  {col_join}
                 WHERE q.status = 'live'
                   AND a.essay_kind IN ('essay','letter','precis','comprehension')
                   {col_where}
                 GROUP BY a.essay_kind""",
            params,
        )
        kind_counts = {r["essay_kind"]: r["count"] for r in await cur.fetchall()}

        await cur.execute(
            f"""WITH prompt_years AS (
                  SELECT a.canonical_id, max(p.year) AS yr
                    FROM appearances a
                    JOIN papers p ON p.id = a.paper_id
                    JOIN canonical_questions q ON q.id = a.canonical_id
                    {col_join}
                   WHERE q.status = 'live' AND a.essay_kind = %(essay_kind)s
                     {col_where}
                   GROUP BY a.canonical_id
                )
                SELECT yr AS year, count(*)::int AS count
                  FROM prompt_years
                 GROUP BY yr
                 ORDER BY yr DESC NULLS LAST""",
            params,
        )
        years = [{"year": r["year"], "count": r["count"]} for r in await cur.fetchall()]

        prompts: list[dict] = []
        if include_prompts:
            await cur.execute(
                f"""SELECT DISTINCT ON (a.canonical_id, a.essay_kind)
                           a.canonical_id AS id,
                           a.essay_kind,
                           p.year,
                           p.exam_name AS exam,
                           p.paper_number AS paper,
                           a.qnum,
                           q.question,
                           p.source_file,
                           p.pdf_url
                      FROM appearances a
                      JOIN papers p ON p.id = a.paper_id
                      JOIN canonical_questions q ON q.id = a.canonical_id
                      {col_join}
                     WHERE q.status = 'live'
                       AND a.essay_kind IN ('essay','letter','precis','comprehension')
                       {col_where}
                     ORDER BY a.canonical_id, a.essay_kind, p.year DESC NULLS LAST""",
                params,
            )
            raw_prompts = await cur.fetchall()
            raw_prompts.sort(key=lambda r: (-(r["year"] or 0), r["id"]))
            prompts = [
                {
                    "id": r["id"],
                    "essay_kind": r["essay_kind"],
                    "year": r["year"],
                    "exam": r["exam"],
                    "paper": r["paper"],
                    "qnum": r["qnum"],
                    "question": r["question"],
                    "source_pdf_url": source_pdf_url(r.get("source_file"), r.get("pdf_url")),
                }
                for r in raw_prompts[:150]
            ]

        await cur.execute(
            """SELECT written_kind, count(*)::int AS count
                 FROM canonical_questions
                WHERE type = 'descriptive' AND status = 'live' AND written_kind IS NOT NULL
                GROUP BY written_kind"""
        )
        written_tiers = {r["written_kind"]: r["count"] for r in await cur.fetchall()}

    return {
        "essay_kind": essay_kind,
        "collection_id": collection_id,
        "kinds": {
            "essay": kind_counts.get("essay", 0),
            "letter": kind_counts.get("letter", 0),
            "precis": kind_counts.get("precis", 0),
            "comprehension": kind_counts.get("comprehension", 0),
        },
        "years": years,
        "written_tiers": written_tiers,
        **({"prompts": prompts} if include_prompts else {}),
    }


@router.get("/facets")
async def question_facets(
    collection_id: str | None = Query(None, min_length=2, max_length=80),
    collection_ids: Annotated[list[str] | None, Query()] = None,
    section_path: str | None = Query(None, min_length=2, max_length=160),
    section_paths: Annotated[list[str] | None, Query()] = None,
    paper_id: str | None = Query(None, min_length=1, max_length=500),
    source_papers: Annotated[list[str] | None, Query()] = None,
    shelf_id: str | None = Query(None, min_length=2, max_length=100),
    subject_id: str | None = Query(None, min_length=2, max_length=100),
    study_area: StudyArea | None = None,
    pool: Literal["all", "scorable", "practice"] = "all",
    exam_scope: ExamScope = DEFAULT_SCOPE,
):
    """Unified structural facet endpoint (FINNAPLAN v2 P4 / V.27).

    Takes the same structural selector as `GET /api/questions` and returns
    non-zero subject/topic/subtopic counts, an `unclassified` count, and a
    year histogram in one cached request (replacing multi-request year loops).
    """
    if source_papers and (not collection_id or len(source_papers)>200 or any(not p or len(p)>500 for p in source_papers)):
        raise HTTPException(422, "Choose up to 200 source papers inside a collection")
    clean_collection_ids: list[str] | None = None
    if collection_ids:
        if len(collection_ids) > 12:
            raise HTTPException(422, "Choose at most 12 collections")
        dedup_cids: list[str] = []
        seen_cids: set[str] = set()
        for cid in collection_ids:
            c_norm = (cid or "").strip()
            if len(c_norm) < 2 or len(c_norm) > 80 or c_norm == "group-b":
                raise HTTPException(422, "Invalid collection_ids entry")
            if c_norm not in seen_cids:
                seen_cids.add(c_norm)
                dedup_cids.append(c_norm)
        clean_collection_ids = dedup_cids or None
    clean_section_paths: list[str] | None = None
    if section_paths:
        if len(section_paths) > 20:
            raise HTTPException(422, "Choose at most 20 section_paths")
        deduped: list[str] = []
        seen_sp: set[str] = set()
        for sp in section_paths:
            sp_norm = (sp or "").strip()
            if len(sp_norm) < 2 or len(sp_norm) > 160:
                raise HTTPException(422, "Invalid section_paths entry")
            if sp_norm not in seen_sp:
                seen_sp.add(sp_norm)
                deduped.append(sp_norm)
        clean_section_paths = deduped or None
    return await public_catalog(
        ("question-facets", collection_id, tuple(clean_collection_ids or ()), section_path, tuple(clean_section_paths or ()), paper_id, tuple(source_papers or ()), shelf_id, subject_id, study_area, pool, exam_scope),
        lambda: _question_facets(collection_id, clean_collection_ids, section_path, clean_section_paths, paper_id, source_papers, shelf_id, subject_id, study_area, pool, exam_scope),
    )


async def _question_facets(
    collection_id: str | None,
    collection_ids: list[str] | None,
    section_path: str | None,
    section_paths: list[str] | None,
    paper_id: str | None,
    source_papers: list[str] | None,
    shelf_id: str | None,
    subject_id: str | None,
    study_area: StudyArea | None,
    pool: Literal["all", "scorable", "practice"],
    exam_scope: ExamScope,
):
    view = pool_view(pool, exam_scope)
    where: list[str] = []
    params: dict[str, object] = {}
    if exam_scope != "all" and (collection_id or collection_ids or paper_id):
        view = pool_view(pool, "all")
        where.append(f"""EXISTS (SELECT 1 FROM appearances qa JOIN papers qp ON qp.id=qa.paper_id
            WHERE qa.canonical_id=v.id AND {scope_condition('qp', exam_scope)} OFFSET 0)""")
    else:
        scope_pred = pool_scope_filter("v", exam_scope)
        if scope_pred != "TRUE":
            where.append(scope_pred)

    merged_cids = list(dict.fromkeys(([collection_id] if collection_id and collection_id != "group-b" else []) + (collection_ids or [])))

    async with cursor() as cur:
        await cur.execute("SET LOCAL jit=off")
        behavior = (
            await collection_behavior(cur, merged_cids, exam_scope)
            if merged_cids
            else {
                "exists": False,
                "series_grouping": False,
                "science_projection": False,
                "gk_gs_label": None,
                "has_wide_taxonomy": False,
                "section_paths": set(),
            }
        )
        if behavior["has_wide_taxonomy"]:
            await cur.execute("SET LOCAL join_collapse_limit=1")
        if study_area:
            membership, area_params = study_membership(study_area, collection_id, exam_scope, source_papers)
            where.append(f"v.id IN ({membership})")
            params.update(area_params)
        elif collection_id == "group-b":
            raise HTTPException(422, "Choose a Group B learning area")
        elif collection_ids:
            params["collection_ids"] = merged_cids
            where.append(f"v.id IN ({collection_membership_subquery(exam_scope, collection_param='collection_ids', multi=True, section_path_param='section_path' if section_path else None)})")
            if section_path:
                params["section_path"] = section_path
        elif collection_id:
            if (
                section_path == "papers"
                and behavior["section_paths"]
                and "papers" not in behavior["section_paths"]
            ):
                section_path = None
            if section_paths and not section_path:
                where.append(f"v.id IN ({collection_membership_subquery(exam_scope, section_paths_param='section_paths')})")
                params["collection_id"] = collection_id
                params["section_paths"] = section_paths
            else:
                where.append(f"v.id IN ({collection_membership_subquery(exam_scope, section_path_param='section_path' if section_path else None)})")
                params["collection_id"] = collection_id
                if section_path:
                    params["section_path"] = section_path
        if paper_id:
            where.append(f"EXISTS (SELECT 1 FROM papers sp WHERE sp.id=%(paper_id)s AND {scope_condition('sp', exam_scope)})")
            where.append("EXISTS (SELECT 1 FROM appearances pa WHERE pa.canonical_id=v.id AND pa.paper_id=%(paper_id)s)")
            params["paper_id"] = paper_id
        if shelf_id:
            where.append("v.id IN (SELECT x.question_id FROM library_shelves sh JOIN v_question_paths x ON (x.subject_id=ANY(sh.match_ids) OR x.topic_id=ANY(sh.match_ids) OR x.subtopic_id=ANY(sh.match_ids)) WHERE sh.active AND sh.id=%(shelf_id)s)")
            params["shelf_id"] = shelf_id
        if subject_id and not collection_id and not collection_ids and not shelf_id:
            if subject_id == "gk-gs":
                where.append("EXISTS (SELECT 1 FROM v_question_paths x WHERE x.question_id=v.id AND x.subject_id IN ('general-knowledge','general-studies'))")
            else:
                where.append("EXISTS (SELECT 1 FROM v_question_paths x WHERE x.question_id=v.id AND x.subject_id=%(subject_id)s)")
                params["subject_id"] = subject_id
        if source_papers:
            where.append(f"""EXISTS (SELECT 1 FROM appearances spa
                JOIN collection_papers scp ON scp.paper_id=spa.paper_id
                JOIN collections sc ON sc.id=scp.collection_id AND sc.live_version=scp.version
                WHERE spa.canonical_id=v.id AND spa.paper_id=ANY(%(source_papers)s)
                  AND scp.collection_id=%(collection_id)s AND scp.allow_browse
                  AND sc.visibility='public' AND {scope_condition('sc', exam_scope)})""")
            params['source_papers'] = source_papers
            params['collection_id'] = collection_id

        base_clause = f"WHERE {' AND '.join(where)}" if where else ""
        use_science = behavior["science_projection"] and not study_area
        gk_gs_label = behavior["gk_gs_label"] if not study_area else None
        projected = path_projection(
            include_science=study_area in ("common", "reviewed-common", "gk-gs"),
            clerical_science=use_science,
        )
        is_dedicated_subject_collection = bool(
            collection_id
            and collection_id.startswith("subject-")
            and (
                collection_id != "subject-wise-practice"
                or bool(section_path)
                or bool(section_paths)
            )
        )
        is_single_subject_scope = is_dedicated_subject_collection or bool(
            subject_id and not collection_id and not collection_ids and not shelf_id
        )
        allowed_projected_subjects: set[str] | None = None
        if is_dedicated_subject_collection:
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
        elif subject_id and not collection_id and not collection_ids and not shelf_id:
            allowed_projected_subjects = {
                "gk-gs"
                if subject_id in ("general-studies", "general-knowledge")
                else subject_id
            }
        params["primary_only"] = bool(study_area) or is_single_subject_scope

        await cur.execute(
            f"""WITH eligible AS MATERIALIZED (
                    SELECT v.id, v.first_year, v.last_year
                      FROM {view} v
                     {base_clause}
                )
                SELECT GROUPING(path.subject_id) AS subject_group,
                       GROUPING(path.topic_id) AS topic_group,
                       GROUPING(path.subtopic_id) AS subtopic_group,
                       path.subject_id, MIN(path.subject_label) AS subject_label,
                       path.topic_id, MIN(path.topic_label) AS topic_label,
                       path.subtopic_id, MIN(path.subtopic_label) AS subtopic_label,
                       COUNT(DISTINCT eligible.id)::int AS questions
                  FROM eligible
                  LEFT JOIN ({projected}) path ON path.question_id=eligible.id
                    AND path.review_status='approved'
                    AND (NOT %(primary_only)s OR path.is_primary)
                 GROUP BY GROUPING SETS (
                   (), (path.subject_id), (path.subject_id, path.topic_id),
                   (path.subject_id, path.topic_id, path.subtopic_id)
                 )""",
            params,
        )
        tax_rows = await cur.fetchall()

        year_where = list(where)
        year_params = dict(params)
        if subject_id:
            if use_science:
                year_where.append(
                    f"EXISTS (SELECT 1 FROM ({path_projection(clerical_science=True)}) yx "
                    "WHERE yx.question_id=v.id AND yx.review_status='approved' AND yx.subject_id=%(facet_subject)s)"
                )
                year_params["facet_subject"] = subject_id
            elif subject_id == "gk-gs":
                year_where.append(
                    "EXISTS (SELECT 1 FROM v_question_paths yx WHERE yx.question_id=v.id "
                    "AND yx.subject_id IN ('general-knowledge','general-studies'))"
                )
            else:
                year_where.append(
                    "EXISTS (SELECT 1 FROM v_question_paths yx WHERE yx.question_id=v.id "
                    "AND yx.subject_id=%(facet_subject)s)"
                )
                year_params["facet_subject"] = subject_id
        year_clause = f"WHERE {' AND '.join(year_where)}" if year_where else ""
        if collection_id and (source_papers or (not behavior["has_wide_taxonomy"] and not study_area)):
            await cur.execute(
                f"""WITH eligible AS MATERIALIZED (
                        SELECT v.id FROM {view} v {year_clause}
                    )
                    SELECT p.year, COUNT(DISTINCT e.id)::int AS questions
                      FROM eligible e
                      JOIN appearances a ON a.canonical_id=e.id
                      JOIN collection_papers cp ON cp.paper_id=a.paper_id
                      JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
                      JOIN papers p ON p.id=cp.paper_id
                     WHERE cp.collection_id=%(collection_id)s AND cp.allow_browse
                       AND c.visibility='public' AND p.year IS NOT NULL
                       {"AND cp.section_path=ANY(%(section_paths)s)" if section_paths and not section_path else ""}
                       {"AND cp.section_path=%(section_path)s" if section_path else ""}
                       {"AND p.id=ANY(%(source_papers)s)" if source_papers else ""}
                       AND {scope_condition('p', exam_scope)}
                     GROUP BY p.year
                     ORDER BY p.year DESC""",
                year_params,
            )
        else:
            await cur.execute(
                f"""SELECT v.last_year AS year, COUNT(*)::int AS questions
                      FROM {view} v
                     {year_clause + (' AND ' if year_clause else 'WHERE ')}v.last_year IS NOT NULL
                     GROUP BY v.last_year
                     ORDER BY v.last_year DESC""",
                year_params,
            )
        year_rows = await cur.fetchall()

    total = 0
    unclassified = 0
    subjects: dict[str, dict] = {}
    for row in tax_rows:
        if row["subject_group"]:
            total = row["questions"]
        elif row["topic_group"]:
            if row["subject_id"] is None:
                unclassified = row["questions"]
            elif allowed_projected_subjects and row["subject_id"] not in allowed_projected_subjects:
                continue
            elif row["questions"] > 0:
                subjects[row["subject_id"]] = {
                    "id": row["subject_id"],
                    "title": (
                        gk_gs_label
                        if gk_gs_label and row["subject_id"] == "gk-gs"
                        else row["subject_label"] or row["subject_id"]
                    ),
                    "questions": row["questions"],
                    "topics": [],
                }
    for row in tax_rows:
        if not row["subject_group"] and not row["topic_group"] and row["subtopic_group"]:
            subject = subjects.get(row["subject_id"])
            if subject and row["topic_id"] and row["questions"] > 0:
                subject["topics"].append({
                    "id": row["topic_id"],
                    "title": row["topic_label"] or row["topic_id"],
                    "questions": row["questions"],
                    "subtopics": [],
                })
    topics_map = {
        (s["id"], t["id"]): t
        for s in subjects.values()
        for t in s["topics"]
    }
    for row in tax_rows:
        if not row["subject_group"] and not row["topic_group"] and not row["subtopic_group"] and row["subtopic_id"] and row["questions"] > 0:
            topic = topics_map.get((row["subject_id"], row["topic_id"]))
            if topic:
                topic["subtopics"].append({
                    "id": row["subtopic_id"],
                    "title": row["subtopic_label"] or row["subtopic_id"],
                    "questions": row["questions"],
                })
    ordered_subjects = sorted(subjects.values(), key=lambda item: (-item["questions"], item["title"]))
    for s in ordered_subjects:
        s["topics"].sort(key=lambda item: (-item["questions"], item["title"]))
        for t in s["topics"]:
            t["subtopics"].sort(key=lambda item: (-item["questions"], item["title"]))
    years = [{"year": r["year"], "questions": r["questions"]} for r in year_rows if r["questions"] > 0]
    return {
        "collection_id": collection_id,
        "total": total,
        "unclassified": unclassified,
        "subjects": ordered_subjects,
        "years": years,
    }


@router.get("/taxonomy", response_model=list[TaxonomyFacet])
async def taxonomy_facets(
    pool: Literal["all", "scorable", "practice"] = "all",
    exam_scope: ExamScope = DEFAULT_SCOPE, learning: bool = False) -> list[TaxonomyFacet]:
    """Distinct approved v2 subject/topic values with counts in this pool."""
    return await public_catalog(('taxonomy',pool,exam_scope,learning),lambda:_taxonomy_facets(pool,exam_scope,learning))


async def _taxonomy_facets(pool,exam_scope,learning=False):
    view = pool_view(pool, exam_scope)
    scope_pred = pool_scope_filter("v", exam_scope)
    async with cursor() as cur:
        await cur.execute(
            f"""WITH eligible AS MATERIALIZED (
                 SELECT p.* FROM ({path_projection() if learning else "SELECT * FROM v_question_paths"}) p JOIN {view} v ON v.id=p.question_id
                 WHERE {scope_pred}
               ), totals AS (
                 SELECT subject_id,count(DISTINCT question_id)::int AS subject_questions FROM eligible GROUP BY subject_id
               ), facets AS (
                 SELECT subject_id,MIN(subject_label) AS subject,topic_id,MIN(topic_label) AS topic,count(DISTINCT question_id)::int AS questions
                 FROM eligible GROUP BY subject_id,topic_id
               ) SELECT f.*,t.subject_questions FROM facets f JOIN totals t USING(subject_id) ORDER BY f.subject,f.topic NULLS FIRST"""
        )
        return [TaxonomyFacet(**r) for r in await cur.fetchall()]


@router.get("/papers", response_model=QuestionPaperPage)
async def list_question_papers(
    q: str | None = Query(None, min_length=2, max_length=120),
    subject_id: str | None = Query(None, min_length=2, max_length=100),
    year_from: int | None = Query(None, ge=1900, le=2100),
    year_to: int | None = Query(None, ge=1900, le=2100),
    exam_type: Literal["Direct", "Direct_NG", "LDE", "Departmental"] | None = None,
    limit: int = Query(24, ge=1, le=100),
    offset: int = Query(0, ge=0),
    exam_scope: ExamScope = DEFAULT_SCOPE) -> QuestionPaperPage:
    """Paper-wise directory for General English, including complete source papers.

    Title matching captures English papers before tagging is complete; approved
    English classifications also catch papers whose filenames omit that label.
    Counts are based on printed appearances, while scoring eligibility comes
    from the canonical official-key view.
    """
    # Build matching paper IDs once. A correlated EXISTS under this OR made
    # PostgreSQL rescan the approved subject pool for every source paper.
    where = ["""(
        COALESCE(p.exam_name, '') ILIKE '%%english%%'
        OR COALESCE(p.source_file, '') ILIKE '%%english%%'
        OR COALESCE(p.paper_subject, '') ILIKE '%%english%%'
        OR p.id IN (
            SELECT ea.paper_id FROM appearances ea
            JOIN v_question_paths eqc ON eqc.question_id=ea.canonical_id
            WHERE eqc.review_status='approved'
              AND eqc.subject_id='english'
        )
    )""" if not subject_id else """p.id IN (
        SELECT sa.paper_id FROM appearances sa JOIN v_question_paths sqc
          ON sqc.question_id=sa.canonical_id AND sqc.review_status='approved'
        WHERE sqc.subject_id=%(subject_id)s
    )"""]
    params: dict[str, object] = {"limit": limit, "offset": offset}
    if subject_id:
        params["subject_id"] = subject_id
    if q:
        where.append("(COALESCE(p.exam_name,'') ILIKE %(needle)s OR COALESCE(p.source_file,'') ILIKE %(needle)s OR COALESCE(p.post,'') ILIKE %(needle)s)")
        params["needle"] = f"%{q}%"
    if year_from is not None:
        where.append("p.year >= %(year_from)s")
        params["year_from"] = year_from
    if year_to is not None:
        where.append("p.year <= %(year_to)s")
        params["year_to"] = year_to
    if exam_type:
        where.append("p.exam_type = %(exam_type)s")
        params["exam_type"] = exam_type
    where.append(f"""{scope_condition('p', exam_scope)}""")
    clause = " AND ".join(where)

    async with cursor() as cur:
        await cur.execute(
            f"""SELECT p.id, p.exam_name AS exam, p.exam_type, p.year, p.month,
                       p.paper_number, p.source_file, p.pdf_url,
                       COUNT(DISTINCT a.id)::int AS questions,
                       (COUNT(DISTINCT a.id) FILTER (WHERE cq.answer_text IS NOT NULL))::int AS answered,
                       (COUNT(DISTINCT a.id) FILTER (WHERE sc.id IS NOT NULL))::int AS scorable,
                       COUNT(*) OVER()::int AS total
                  FROM papers p
                  JOIN appearances a ON a.paper_id=p.id
                  LEFT JOIN canonical_questions cq ON cq.id=a.canonical_id
                  LEFT JOIN {pool_view('scorable', exam_scope)} sc ON sc.id=a.canonical_id
                 WHERE {clause}
                 GROUP BY p.id
                HAVING COUNT(DISTINCT a.id) > 0
                 ORDER BY p.year DESC NULLS LAST, p.exam_name NULLS LAST,
                          p.paper_number NULLS LAST, p.source_file
                 LIMIT %(limit)s OFFSET %(offset)s""",
            params,
        )
        rows = await cur.fetchall()
    total = rows[0]["total"] if rows else 0
    items = []
    for row in rows:
        item = {k: v for k, v in row.items() if k not in ("total", "pdf_url")}
        item["source_pdf_url"] = source_pdf_url(row.get("source_file"), row.get("pdf_url"))
        items.append(item)
    return QuestionPaperPage(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
    )


class PracticeStateItem(BaseModel):
    model_config = ConfigDict(extra='forbid')
    question_id: str = Field(min_length=1,max_length=100)
    paper_id: str | None = Field(default=None,max_length=500)

class PracticeStateRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    items: list[PracticeStateItem] = Field(min_length=1,max_length=100)


def viewed_payload(row, actor_id: str | None = None):
    if row['status']!='live' or row['answer_text'] is None or row['answer_source']=='none' or row['source_defect'] in ('duplicate-options','unresolved-source') or row['answer_text'] not in row['options']:
        return None
    return dict(viewed=True,answer_index=row['options'].index(row['answer_text']),
        answer_text=row['answer_text'],answer_source=row['answer_source'],
        verified=row['answer_source'] in ('official','key'),
        explanation=watermark_explanation(row['explanation'] or None, actor_id))


@router.post('/practice-state')
async def practice_state(body: PracticeStateRequest,response:Response,
    user_id:Annotated[str,Depends(current_user)],exam_scope:ExamScope=DEFAULT_SCOPE):
    """Restore personal reading state without renewing the reveal cooldown.

    The public question catalog stays answer-free and cacheable. Private state
    is loaded in a bounded batch for the visible cards, not once per card.
    """
    response.headers['Cache-Control']='private, no-store'
    async with cursor() as cur:
        if app_settings.anti_scrape_require_login and not await is_registered_account(cur, user_id):
            return {'items': [
                {'question_id': item.question_id, 'paper_id': item.paper_id, 'viewed': False,
                 'answer': None, 'retry_at': None, 'retry_after_seconds': 0, 'restricted': False}
                for item in body.items
            ]}
        await cur.execute(f'''SELECT q.id,q.options,q.answer_text,q.answer_source,q.explanation,q.status,q.source_defect,
          r.revealed_at,r.revealed_at+interval '30 minutes' AS retry_at,
          greatest(0,ceil(extract(epoch from r.revealed_at+interval '30 minutes'-clock_timestamp())))::int AS retry_after_seconds
          FROM answer_reveals r JOIN canonical_questions q ON q.id=r.canonical_id
          WHERE r.user_id=%s AND q.id=ANY(%s) AND {question_scope('q',exam_scope)}
          AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.user_id=r.user_id AND a.canonical_id=q.id AND a.at>=r.revealed_at)''',
          (user_id,[item.question_id for item in body.items]))
        rows={r['id']:r for r in await cur.fetchall()}
        await cur.execute(f'''SELECT a.canonical_id,a.paper_id FROM appearances a JOIN papers p ON p.id=a.paper_id
          WHERE a.canonical_id=ANY(%s) AND {scope_condition('p',exam_scope)}''',([*rows],))
        sources={(r['canonical_id'],r['paper_id']) for r in await cur.fetchall()}
        result=[]
        for item in body.items:
            state={'question_id':item.question_id,'paper_id':item.paper_id,'viewed':False,'answer':None,'retry_at':None,'retry_after_seconds':0,'restricted':False}
            row=rows.get(item.question_id)
            if row and (item.paper_id is None or (item.question_id,item.paper_id) in sources):
                try:
                    await protect_answer(cur,user_id,item.question_id)
                except HTTPException as exc:
                    if exc.status_code!=409:raise
                    state.update(restricted=True,message=exc.detail)
                else:
                    answer=viewed_payload(row, user_id)
                    state.update(viewed=True,answer={**answer,'retry_at':row['retry_at'],'retry_after_seconds':row['retry_after_seconds']} if answer else None,retry_at=row['retry_at'],retry_after_seconds=row['retry_after_seconds'])
            result.append(state)
    return {'items':result}


@router.get('/{question_id}/next')
async def next_question(
    question_id:str,
    user_id:Annotated[str,Depends(question_actor)],
    paper_id:str|None=Query(None,max_length=500),
    exam_scope:ExamScope=DEFAULT_SCOPE):
    """Next available question in the selected paper's printed order."""
    async with cursor() as cur:
        await cur.execute(f'''SELECT a.paper_id FROM appearances a JOIN papers p ON p.id=a.paper_id
          JOIN canonical_questions q ON q.id=a.canonical_id AND q.status IN ('live','held')
          WHERE a.canonical_id=%s AND (%s::text IS NULL OR a.paper_id=%s) AND {scope_condition('p',exam_scope)}
          ORDER BY a.is_primary DESC,p.year DESC NULLS LAST,a.id LIMIT 1''',(question_id,paper_id,paper_id))
        source=await cur.fetchone()
        if not source:raise HTTPException(404,'Question source not found in this exam scope')
        await cur.execute('''SELECT a.canonical_id FROM appearances a JOIN canonical_questions q ON q.id=a.canonical_id
          WHERE a.paper_id=%s AND q.status IN ('live','held')
          ORDER BY CASE WHEN a.qnum ~ '^[0-9]{1,8}$' THEN a.qnum::int END NULLS LAST,a.page NULLS LAST,a.id''',(source['paper_id'],))
        ids=list(dict.fromkeys(r['canonical_id'] for r in await cur.fetchall()))
        position=ids.index(question_id)
        return {'question_id':ids[position+1] if position+1<len(ids) else None,'paper_id':source['paper_id']}


@router.get("/{question_id}/answer-comparison")
async def answer_comparison(question_id: str, request: Request, response: Response,
    user_id: Annotated[str, Depends(question_actor)],
    paper_id: str | None = Query(None, max_length=500),
    restore: bool = False,
    exam_scope: ExamScope = DEFAULT_SCOPE):
    """Explicit answer reveal, protected against active mocks, games and cups."""
    response.headers['Cache-Control'] = 'private, no-store'
    async with cursor() as cur:
        staff = await is_staff_account(cur, user_id)
        if not restore:
            enforce_answer_quota(request, user_id=user_id, is_staff=staff, question_id=question_id)
        await protect_answer(cur, user_id, question_id)
        # An already open answer panel can read its comparison without renewing
        # the reveal cooldown. The client flag alone never grants answer access.
        if restore:
            await cur.execute('''SELECT 1 WHERE EXISTS (SELECT 1 FROM answer_reveals
              WHERE user_id=%s AND canonical_id=%s) OR EXISTS (SELECT 1 FROM attempts
              WHERE user_id=%s AND canonical_id=%s)''',(user_id,question_id,user_id,question_id))
            if not await cur.fetchone():
                raise HTTPException(409,'Show or answer this question before opening its comparison.')
        await cur.execute(f'''SELECT a.id,q.status,q.key_disputed,q.dispute_note,q.source_defect
          FROM canonical_questions q JOIN appearances a ON a.canonical_id=q.id
          JOIN papers p ON p.id=a.paper_id WHERE q.id=%s AND q.status<>'merged'
          AND (%s::text IS NULL OR a.paper_id=%s) AND {scope_condition('p', exam_scope)}
          ORDER BY a.is_primary DESC,a.id LIMIT 1''', (question_id,paper_id,paper_id))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, 'Question source not found in this exam scope')
        snap = await review_snapshot(cur, question_id, row['id'])
        await cur.execute('''SELECT p.id,p.state,p.manifest,p.finished_at
          FROM bank_publications p JOIN bank_contributions c ON c.id=p.contribution_id
          WHERE c.canonical_id=%s AND p.state='applied' AND c.kind IN ('answer','explanation')
          ORDER BY p.finished_at DESC,p.id DESC LIMIT 200''', (question_id,))
        publications = await cur.fetchall()
        refs = list({e.get('document_id') for p in publications
            for e in p['manifest'].get('payload',{}).get('evidence',[])
            if e.get('kind')=='official-key' and e.get('document_id')})
        await cur.execute('SELECT id,paper_id,title,sha256,key_status,kind FROM review_documents WHERE id=ANY(%s)', (refs,))
        documents = {d['id']: d for d in await cur.fetchall()}
        result = published_comparison(snap['record'], publications, documents,
            held=row['status']=='held' or row['key_disputed'] or row['source_defect'] in ('duplicate-options','unresolved-source'),
            review_note=row['dispute_note'])
        # Older imports can carry an official answer without a registered key
        # publication. Preserve that label without inventing a key citation.
        current = snap['record']
        if result['official'] is None and current.get('answerSource') in ('official','key'):
            ai=current.get('answerIndex');opts=current.get('options')or[]
            if type(ai)is int and 0<=ai<len(opts):
                result['official']={'answer_index':ai,'answer_text':opts[ai],
                    'explanation':current.get('explanation')or'', 'publication_id':None,
                    'published_at':None,'document':None,'imported':True}
                if result['solution']:
                    result['relation']='agree' if opts[ai]==result['solution']['answer_text'] else 'disagree'

        # Official key conflicts: when an official key was removed/overridden ONLY for
        # factual conflict, preserve and surface the printed official key alongside
        # our verified solution so learners are transparently informed.
        await cur.execute(
            """SELECT official_answer_text, official_key_ref, official_source,
                      solution_answer_text, conflict_note, updated_at
                 FROM official_key_conflicts
                WHERE canonical_id = %s AND status = 'active'""",
            (question_id,),
        )
        okc = await cur.fetchone()
        if okc:
            opts = current.get('options') or []
            off_txt = okc['official_answer_text']
            sol_txt = current.get('options')[current['answerIndex']] if (
                type(current.get('answerIndex')) is int and 0 <= current['answerIndex'] < len(opts)
            ) else okc['solution_answer_text']
            off_idx = opts.index(off_txt) if off_txt in opts else -1
            sol_idx = opts.index(sol_txt) if sol_txt in opts else -1
            result['official'] = {
                'answer_index': off_idx,
                'answer_text': off_txt,
                'explanation': '',
                'publication_id': None,
                'published_at': okc['updated_at'],
                'document': {'id': okc['official_key_ref'], 'title': 'Printed official key (removed due to conflict)', 'key_status': 'disputed', 'page': None, 'url': None} if okc.get('official_key_ref') else None,
                'imported': True,
            }
            result['solution'] = {
                'answer_index': sol_idx,
                'answer_text': sol_txt,
                'explanation': current.get('explanation') or '',
                'publication_id': None,
                'published_at': okc['updated_at'],
                'document': None,
            }
            result['relation'] = 'disagree'
            result['held'] = False
            result['official_removed_for_conflict'] = True
            result['review_note'] = okc['conflict_note']
            result['notice'] = 'The printed official key was removed here due to a documented factual conflict. Our verified solution is used for scoring and shown alongside the disputed official key.'

        if not restore and (result['official'] or result['solution']):
            await record_reveal(cur, user_id, question_id)
    if result.get('official') and result['official'].get('explanation'):
        result['official']['explanation'] = watermark_explanation(result['official']['explanation'], user_id)
    if result.get('solution') and result['solution'].get('explanation'):
        result['solution']['explanation'] = watermark_explanation(result['solution']['explanation'], user_id)
    return result


@router.post("/{question_id}/reveal")
async def reveal_answer(question_id: str, request: Request, response: Response,
    user_id: Annotated[str, Depends(question_actor)],
    paper_id: str | None = Query(None, max_length=500),
    exam_scope: ExamScope = DEFAULT_SCOPE):
    """View a stored answer without creating an attempt or granting rewards."""
    response.headers['Cache-Control'] = 'private, no-store'
    async with cursor() as cur:
        staff = await is_staff_account(cur, user_id)
        enforce_answer_quota(request, user_id=user_id, is_staff=staff, question_id=question_id)
        await protect_answer(cur, user_id, question_id)
        await cur.execute(f'''SELECT q.options,q.answer_text,q.answer_source,q.explanation,q.status,q.source_defect
          FROM canonical_questions q WHERE q.id=%s AND {question_scope('q', exam_scope)}
          AND EXISTS(SELECT 1 FROM appearances a JOIN papers p ON p.id=a.paper_id
            WHERE a.canonical_id=q.id AND (%s::text IS NULL OR a.paper_id=%s)
            AND {scope_condition('p', exam_scope)})''', (question_id,paper_id,paper_id))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(404, 'Question source not found in this exam scope')
        if row['status'] != 'live' or row['answer_text'] is None or row['answer_source']=='none' or row['source_defect'] in ('duplicate-options','unresolved-source'):
            raise HTTPException(409, 'This question has no usable answer; compare its source evidence instead.')
        if row['answer_text'] not in row['options']:
            raise HTTPException(409, 'The stored answer needs source review.')
        await record_reveal(cur, user_id, question_id)
        await cur.execute("SELECT revealed_at+interval '30 minutes' AS retry_at FROM answer_reveals WHERE user_id=%s AND canonical_id=%s",(user_id,question_id))
        # Drain this result before question_stats runs its own queries on the same
        # cursor, or the pending row is discarded and fetchone() returns None.
        retry=await cur.fetchone()
        # Same aggregate block as the answer path: this is the other reveal moment.
        from ..services.question_stats import question_stats
        stats=await question_stats(cur,question_id,row['options'])
        return {**viewed_payload(row, user_id),**retry,'retry_after_seconds':1800,'stats':stats}


@router.get("/{question_id}/share", response_class=HTMLResponse)
async def share_question(question_id: str, paper: str | None = Query(None, min_length=1, max_length=500),
                         exam_scope: ExamScope = DEFAULT_SCOPE):
    async with cursor() as cur:
        preview = await question_preview(cur, question_id, paper, exam_scope)
    return share_page(**preview, action='Open this question')


@router.get("/{question_id}", response_model=QuestionDetail)
async def get_question(
    question_id: str,
    request: Request,
    user_id: str | None = Depends(browse_user),
    exam_scope: ExamScope = DEFAULT_SCOPE,
) -> QuestionDetail:
    async with cursor() as cur:
        registered = await is_registered_account(cur, user_id)
        staff = await is_staff_account(cur, user_id)
        enforce_question_quota(
            request,
            user_id=user_id,
            is_authenticated=registered,
            is_staff=staff,
            question_ids=[question_id],
            is_detail=True,
        )
        await cur.execute(
            f"""SELECT q.id,q.type,q.question,q.direction,q.question_markup,q.options_markup,
                       q.passage,q.options,q.subject,q.topic,q.difficulty,
                       qc.subject_id AS taxonomy_subject_id,qc.subject_label AS taxonomy_subject,
                       qc.topic_id AS taxonomy_topic_id,qc.topic_label AS taxonomy_topic,
                       qc.subtopic_id AS taxonomy_subtopic_id,qc.subtopic_label AS taxonomy_subtopic,
                       qc.review_status AS classification_status,
                       q.answer_source,(q.status='held') AS held,(q.answer_source IN ('official','key')) AS verified,
                       (q.answer_source='derived' AND {reviewed_answer_sql('q')}) AS reviewed_derived,
                       q.source_defect,q.key_disputed,q.dispute_note,
                       {answer_status_sql('q')} AS answer_status,
                       q.written_kind,
                       EXISTS (
                         SELECT 1 FROM written_model_solutions wms
                          WHERE wms.canonical_id = q.id AND wms.status = 'published'
                       ) AS has_written_solution,
                       q.times_asked,q.first_year,q.last_year
                  FROM canonical_questions q
                  LEFT JOIN question_classifications qc
                    ON qc.question_id=q.id AND qc.review_status='approved'
                 WHERE q.id=%s AND q.status <> 'merged' AND {question_scope('q', exam_scope)}""",
            (question_id,),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(404, "question not found")

        await cur.execute(
            f"""SELECT a.paper_id, p.year, p.exam_name AS exam, p.paper_number AS paper,
                      p.paper_subject,
                      a.qnum, a.page, a.series, a.direction, a.question_markup,a.options_markup,
                      a.figure_image,
                      p.source_file, p.pdf_url
                 FROM appearances a JOIN papers p ON p.id = a.paper_id
                WHERE a.canonical_id = %s AND {scope_condition('p', exam_scope)}
                ORDER BY p.year DESC NULLS LAST""",
            (question_id,),
        )
        appearance_rows = await cur.fetchall()
        source_identities = await identities_for(cur, [r["paper_id"] for r in appearance_rows])
        appearances = [Appearance(
            **{**r, "source_pdf_url": source_pdf_url(r.get("source_file"), r.get("pdf_url")),
               "figure_image_url": figure_image_url(r.get("figure_image"))}
        ).model_copy(update=display_identity(r["paper_id"], r.get("qnum"), source_identities)) for r in appearance_rows]

        ca_meta = await current_affairs_meta_for(cur, [{**row, "source_year": appearances[0].year if appearances else None}])
        sittings_map = (
            await _sittings_for(cur, [row["id"]])
            if row["id"].startswith("cq_ssc_") or any((a.paper_id or "").startswith("ssc/") for a in appearances)
            else {}
        )

    return QuestionDetail(**row, appearances=appearances, current_affairs_meta=ca_meta.get(row["id"]), sittings=sittings_map.get(row["id"], []))


@router.get("/{question_id}/written-solution", response_model=WrittenModelSolutionOut)
async def get_written_solution(
    question_id: str,
    request: Request,
    response: Response,
    user_id: Annotated[str, Depends(browse_user)],
    exam_scope: ExamScope = DEFAULT_SCOPE,
) -> WrittenModelSolutionOut:
    """On-demand reveal of a published worked solution for a written question.

    Never returns staged/rejected drafts or internal provider/model metadata.
    """
    response.headers["Cache-Control"] = "private, no-store"
    async with cursor() as cur:
        registered = await is_registered_account(cur, user_id)
        staff = await is_staff_account(cur, user_id)
        enforce_question_quota(
            request,
            user_id=user_id,
            is_authenticated=registered,
            is_staff=staff,
            question_ids=[question_id],
            is_detail=True,
        )
        await cur.execute(
            f"""SELECT wms.canonical_id, wms.final_answer, wms.worked_steps,
                       wms.key_note, wms.solution_kind, wms.verification_status,
                       wms.updated_at
                  FROM written_model_solutions wms
                  JOIN canonical_questions q ON q.id = wms.canonical_id
                 WHERE wms.canonical_id = %s
                   AND wms.status = 'published'
                   AND q.status <> 'merged'
                   AND {question_scope('q', exam_scope)}""",
            (question_id,),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(404, "worked solution not available yet")
    payload = public_solution_payload(
        row,
        watermark_fn=lambda text: watermark_explanation(text, user_id),
    )
    return WrittenModelSolutionOut(**payload)


@asynccontextmanager
async def _answer_cursor(active=None):
    if active is not None:
        yield active
    else:
        async with cursor() as cur:
            yield cur

async def _answer_question(
    question_id: str,
    body: AnswerSubmission,
    user_id: Annotated[str, Depends(current_user)],
    idempotency_key:Annotated[str|None,Header(min_length=16,max_length=100)]=None,
    exam_scope: ExamScope = DEFAULT_SCOPE, _cur=None, _replay_checked: bool = False) -> AnswerResult:
    """Grade an answer, record the attempt, and reveal the key.

    Grading compares option TEXT, not index: the canonical row stores the
    answer as text precisely so a reprint with shuffled options cannot
    inherit the wrong letter.
    """
    if body.section_path and not body.collection_id:
        raise HTTPException(422, "section_path requires collection_id")
    request_hash=hashlib.sha256(json.dumps({'question':question_id,'scope':exam_scope,**body.model_dump()},sort_keys=True,separators=(',',':')).encode()).hexdigest()
    async def replay(cur):
        await cur.execute('SELECT request_hash,response FROM practice_request_receipts WHERE user_id=%s AND request_key=%s',(user_id,idempotency_key))
        prior=await cur.fetchone()
        if prior:
            if prior['request_hash']!=request_hash:raise HTTPException(409,'This answer request was already used for a different answer')
            return AnswerResult(**prior['response'])
    if idempotency_key and not _replay_checked:
        async with _answer_cursor(_cur) as cur:
            prior=await replay(cur)
            if prior:return prior
    resolved_section = body.section_path
    async with _answer_cursor(_cur) as cur:
        await protect_answer(cur,user_id,question_id)
        if body.collection_id:
            if resolved_section == 'papers':
                behavior = await collection_behavior(cur, [body.collection_id], exam_scope)
                if behavior["section_paths"] and 'papers' not in behavior["section_paths"]:
                    resolved_section = None
            if body.paper_id:
                await cur.execute(
                    f"""SELECT cp.section_path FROM collection_papers cp
                         JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
                        WHERE cp.collection_id=%s AND cp.paper_id=%s AND c.visibility='public' AND {scope_condition('c', exam_scope)}
                          AND EXISTS (SELECT 1 FROM appearances a WHERE a.paper_id=cp.paper_id
                                      AND a.canonical_id=%s)""",
                    (body.collection_id, body.paper_id, question_id),
                )
                source = await cur.fetchone()
                if source is None:
                    # A repeated or shared-family question's primary source_appearance.paper_id
                    # may point to another paper (e.g. Assistant/LDC) while practising inside UDC.
                    # Resolve against any matching paper in this collection, or accept the valid public collection.
                    await cur.execute(
                        f"""SELECT cp.section_path FROM collection_papers cp
                             JOIN collections c ON c.id=cp.collection_id AND c.live_version=cp.version
                            WHERE cp.collection_id=%s AND c.visibility='public' AND {scope_condition('c', exam_scope)}
                              AND EXISTS (SELECT 1 FROM appearances a WHERE a.paper_id=cp.paper_id
                                          AND a.canonical_id=%s)
                            LIMIT 1""",
                        (body.collection_id, question_id),
                    )
                    source = await cur.fetchone()
                if source is None:
                    await cur.execute(
                        f"""SELECT NULL::text AS section_path FROM collections
                            WHERE id=%s AND visibility='public' AND {scope_condition('collections', exam_scope)}""",
                        (body.collection_id,),
                    )
                    source = await cur.fetchone()
                if source is None:
                    raise HTTPException(422, "question source does not belong to this exam")
                if resolved_section and source["section_path"] and resolved_section != source["section_path"]:
                    raise HTTPException(422, "paper does not belong to this module section")
                resolved_section = resolved_section or source["section_path"]
            elif resolved_section:
                await cur.execute(
                    f"""SELECT 1 FROM collection_sections cs
                         JOIN collections c ON c.id=cs.collection_id AND c.live_version=cs.version
                         JOIN canonical_questions v ON v.id=%s
                        WHERE cs.collection_id=%s AND cs.path=%s AND c.visibility='public' AND {scope_condition('c', exam_scope)}
                          AND {section_question_predicate('cs')}""",
                    (question_id, body.collection_id, resolved_section),
                )
                if await cur.fetchone() is None:
                    raise HTTPException(422, "question is not in this module section")
            else:
                await cur.execute(
                    f"""SELECT 1 FROM collections WHERE id=%s AND visibility='public' AND {scope_condition('collections', exam_scope)}""",
                    (body.collection_id,),
                )
                if await cur.fetchone() is None:
                    raise HTTPException(422, "question source does not belong to this exam")
        await cur.execute(
            f"""SELECT q.question,q.options,q.answer_text,q.answer_source,q.explanation,q.status,q.source_defect,
                   {answer_status_sql('q')} AS answer_status,{reviewed_answer_sql('q')} AS reviewed_derived,
                   a.id AS appearance_id,COALESCE(a.direction,q.direction) AS direction,
                   COALESCE(a.passage,q.passage) AS passage,COALESCE(a.question_markup,q.question_markup) AS question_markup,
                   COALESCE(a.options_markup,q.options_markup) AS options_markup,a.has_diagram,a.figure_image
                 FROM canonical_questions q LEFT JOIN LATERAL (SELECT x.* FROM appearances x WHERE x.canonical_id=q.id
                    AND EXISTS(SELECT 1 FROM papers sp WHERE sp.id=x.paper_id AND {scope_condition('sp', exam_scope)})
                    AND (%s::text IS NULL OR x.paper_id=%s) ORDER BY x.is_primary DESC,x.id LIMIT 1) a ON TRUE
                 WHERE q.id = %s AND {question_scope('q', exam_scope)}""",
            (body.paper_id,body.paper_id,question_id),
        )
        row = await cur.fetchone()

    if row is None:
        raise HTTPException(404, "question not found")
    if body.paper_id and row['appearance_id'] is None:
        raise HTTPException(422, "This question source is not available in the selected exam scope")
    if row["status"] != "live" or row["answer_text"] is None or row["source_defect"] in {"duplicate-options","unresolved-source"}:
        # Held, withdrawn, or simply unanswered: 17,696 rows have no key at all.
        raise HTTPException(409, "this question has no usable answer")

    options: list[str] = row["options"]
    if body.chosen_index >= len(options):
        raise HTTPException(422, "chosen_index out of range")

    answer_text = row["answer_text"]
    try:
        answer_index = options.index(answer_text)
    except ValueError:
        # answer_text not among options. The schema CHECK makes this
        # impossible to store, so reaching here means data was changed
        # out from under the constraint.
        raise HTTPException(500, "answer is not one of the options") from None

    chosen_text = options[body.chosen_index]
    correct = chosen_text == answer_text

    # Store the TEXT the learner chose, not its index. When a key is later
    # corrected, attempts can be re-scored against the new answer; an index
    # would be meaningless if the options were ever re-ordered.
    async with _answer_cursor(_cur) as cur:
        if idempotency_key and not (_cur is not None and _replay_checked):
            await cur.execute('SELECT pg_advisory_xact_lock(hashtext(%s))',('answer-request:'+user_id+':'+idempotency_key,))
            prior=await replay(cur)
            if prior:return prior
        if _cur is None:
            await protect_answer(cur, user_id, question_id)
        await require_fresh_attempt(cur, user_id, question_id)
        if body.context == 'review':
            await cur.execute('SELECT 1 FROM v_scorable WHERE id=%s',(question_id,))
            if not await cur.fetchone():
                raise HTTPException(409,'This question is no longer eligible for verified review')
        from ..services.learning_habit import capture_plan
        await capture_plan(cur,user_id)
        from ..services.mastery import prepare
        await prepare(cur,user_id,question_id)
        # Free accounts receive 50 bank practice answers per calendar day.
        # A transaction lock keeps simultaneous tabs from spending the last
        # remaining answer twice; mock answers are handled by the mock runner.
        from ..config import settings
        if body.context == "practice" and not settings.free_for_all:
            await cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", ("practice:" + user_id,))
            await cur.execute("SELECT account_has_pro(id) AS pro FROM users WHERE id=%s", (user_id,))
            entitlement=await cur.fetchone()
            if not entitlement or not entitlement["pro"]:
                await cur.execute("SELECT count(*)::int AS n FROM attempts WHERE user_id=%s AND context='practice' AND at>=date_trunc('day',now())", (user_id,))
                if (await cur.fetchone())["n"] >= 50:
                    raise HTTPException(429,"Daily free practice limit reached. Join Pro for unlimited practice.")
        await cur.execute(
            """INSERT INTO attempts (user_id, canonical_id, correct, chosen_text, context,
                                      collection_id,paper_id,section_path,scoring_snapshot)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
            (user_id, question_id, correct, chosen_text, body.context,
             body.collection_id, body.paper_id,resolved_section,Jsonb({k:row[k] for k in ('question','options','answer_text','answer_source','answer_status','reviewed_derived','appearance_id','direction','passage','question_markup','options_markup','has_diagram','figure_image')})),
        )

        attempt=(await cur.fetchone())['id']
        from ..services.scoring_revisions import assess_attempt
        from ..services.learning_rollups import record
        await assess_attempt(cur,attempt)
        await record(cur,user_id,attempt)
        from ..services.learning_rewards import attempt_reward
        reward=await attempt_reward(cur,user_id,question_id,attempt,correct,row['answer_source'],body.context)

        # Computed after the insert so the learner's own answer is counted, and only
        # here — this is a reveal moment (§VII.18 #2). Aggregate only; None below the
        # population gate in services/question_stats.py.
        from ..services.question_stats import question_stats
        stats=await question_stats(cur,question_id,row['options'])
        result=AnswerResult(
            reward=reward,correct=correct,answer_index=answer_index,answer_text=answer_text,
            answer_source=row['answer_source'],verified=row['answer_source'] in ('official','key'),
            explanation=watermark_explanation(row['explanation'] or None, user_id),stats=stats)
        if idempotency_key:
            await cur.execute('INSERT INTO practice_request_receipts(user_id,request_key,request_hash,attempt_id,response) VALUES(%s,%s,%s,%s,%s)',(user_id,idempotency_key,request_hash,attempt,Jsonb(result.model_dump())))
    return result


@router.post("/{question_id}/answer", response_model=AnswerResult)
async def answer_question(question_id:str,body:AnswerSubmission,
    request:Request,
    response:Response,
    user_id:Annotated[str,Depends(question_actor)],
    idempotency_key:Annotated[str|None,Header(min_length=16,max_length=100)]=None,
    exam_scope:ExamScope=DEFAULT_SCOPE) -> AnswerResult:
    started=perf_counter()
    async with cursor() as cur:
        staff = await is_staff_account(cur, user_id)
    enforce_answer_quota(request, user_id=user_id, is_staff=staff, question_id=question_id)
    result=await _answer_question(question_id,body,user_id,idempotency_key,exam_scope)
    response.headers['Server-Timing']=f"answer;dur={(perf_counter()-started)*1000:.1f}"
    return result
