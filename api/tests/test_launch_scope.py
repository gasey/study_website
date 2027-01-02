"""The launch stays in Mizoram while global canonical data remains extensible."""
from uuid import uuid4
from psycopg.types.json import Jsonb


def test_outside_and_unassigned_imports_do_not_enter_launch_pools(client,actor,database):
    conn=database[1];tag=uuid4().hex[:8];sid='outside-'+tag;pid='scope-paper-'+tag;cid='scope-exam-'+tag
    before=client.get('/api/library/shelves').json()
    before_geo=next(s['questions'] for s in before if s['id']=='geography')
    conn.execute("INSERT INTO papers(id,exam_type,exam_name,year,exam_scope_id) VALUES (%s,'Direct','English OutsideScopeSentinel',2026,'outside-mizoram')",(pid,))
    conn.execute("INSERT INTO collections(id,title,kind,visibility,live_version,exam_scope_id) VALUES (%s,'OutsideScopeSentinel Exam','exam','public',1,'outside-mizoram')",(cid,))
    conn.execute('INSERT INTO collection_papers(collection_id,version,paper_id) VALUES (%s,1,%s)',(cid,pid))
    ids=[]
    for n in range(12):
        qid='cq_scope_'+tag+'_'+str(n);ids.append(qid)
        conn.execute("INSERT INTO canonical_questions(id,type,question,options,answer_text,answer_source) VALUES (%s,'mcq',%s,%s,'B','official')",(qid,'OutsideScopeSentinel question '+str(n),Jsonb(['A','B','C','D'])))
        conn.execute("INSERT INTO appearances(id,paper_id,type,question,options,answer_index,answer_source,canonical_id,is_primary) VALUES (%s,%s,'mcq',%s,%s,1,'official',%s,true)",('a_'+qid,pid,'OutsideScopeSentinel question '+str(n),Jsonb(['A','B','C','D']),qid))
        conn.execute("INSERT INTO question_classifications(question_id,subject_id,subject_label,taxonomy_version,source,review_status) VALUES (%s,%s,'OutsideScopeSentinel','test','manual','approved')",(qid,sid))
        conn.execute("INSERT INTO question_topic_links VALUES (%s,'general-studies/geography','general-studies','General Studies','general-studies/geography','Geography',NULL,NULL,'test','manual','approved','Synthetic source-scope test')",(qid,))
    h=actor('author')
    assert client.get('/api/questions?q=OutsideScopeSentinel').json()['total']==0
    assert client.get('/api/questions/'+ids[0]).status_code==404
    assert client.post('/api/questions/'+ids[0]+'/answer',headers=h,json={'chosen_index':1}).status_code==404
    assert client.get('/api/collections/'+cid).status_code==404
    assert cid not in [c['id'] for c in client.get('/api/collections').json()]
    assert pid not in [p['id'] for p in client.get('/api/questions/papers').json()['items']]
    assert not any(f['subject_id']==sid for f in client.get('/api/questions/taxonomy').json())
    search=client.get('/api/search?q=OutsideScopeSentinel').json()
    assert all(g['total']==0 for g in search['groups'] if g['category'] in ('questions','exams'))
    assert sid not in [s['id'] for s in client.get('/api/games').json()['subjects']]
    r=client.post('/api/games/rooms',headers=h,json={'mode':'speed','subject_id':sid,'request_key':uuid4().hex});assert r.status_code==422,r.text
    assert client.post('/api/mocks',headers=h,json={'collection_id':cid,'count':1,'duration_minutes':1}).status_code==404
    assert next(s['questions'] for s in client.get('/api/library/shelves').json() if s['id']=='geography')==before_geo
    # While a scope is disabled (launch_enabled=false), even explicit exam_scope=all
    # and direct exam_scope=<scope> probes must serve ZERO rows from it (Phase B).
    assert client.get('/api/questions?q=OutsideScopeSentinel&exam_scope=all').json()['total']==0
    assert client.get('/api/questions?q=OutsideScopeSentinel&exam_scope=outside-mizoram').json()['total']==0
    assert client.get('/api/questions/'+ids[0]+'?exam_scope=all').status_code==404
    assert client.get('/api/collections/'+cid+'?exam_scope=all').status_code==404
    assert cid not in [c['id'] for c in client.get('/api/collections?exam_scope=all').json()]
    assert pid not in [p['id'] for p in client.get('/api/questions/papers?exam_scope=all').json()['items']]
    assert not any(f['subject_id']==sid for f in client.get('/api/questions/taxonomy?exam_scope=all').json())
    assert next(s['questions'] for s in client.get('/api/library/shelves?exam_scope=all').json() if s['id']=='geography')==before_geo
    # Once launch_enabled=true on the scope, exam_scope=all and exam_scope=<scope> serve it
    # while default exam_scope=mizoram-recruitment remains 100% isolated.
    conn.execute("UPDATE exam_scopes SET launch_enabled=true WHERE id='outside-mizoram'")
    try:
        assert client.get('/api/questions?q=OutsideScopeSentinel').json()['total']==0
        assert client.get('/api/questions?q=OutsideScopeSentinel&exam_scope=all').json()['total']==12
        assert client.get('/api/questions?q=OutsideScopeSentinel&exam_scope=outside-mizoram').json()['total']==12
        detail=client.get('/api/questions/'+ids[0]+'?exam_scope=all')
        assert detail.status_code==200 and detail.json()['appearances'][0]['paper_id']==pid
        assert client.post('/api/questions/'+ids[0]+'/answer?exam_scope=all',headers=h,json={'chosen_index':1}).json()['correct'] is True
        assert client.get('/api/collections/'+cid+'?exam_scope=all').json()['paper_list'][0]['id']==pid
        assert cid in [c['id'] for c in client.get('/api/collections?exam_scope=all').json()]
        assert pid in [p['id'] for p in client.get('/api/questions/papers?exam_scope=all').json()['items']]
        assert any(f['subject_id']==sid for f in client.get('/api/questions/taxonomy?exam_scope=all').json())
        global_search=client.get('/api/search?q=OutsideScopeSentinel&exam_scope=all').json()
        assert next(g['total'] for g in global_search['groups'] if g['category']=='questions')==12
        assert next(s['questions'] for s in client.get('/api/library/shelves?exam_scope=all').json() if s['id']=='geography')==before_geo+12
        assert cid in [e['id'] for e in client.get('/api/library/shelves/geography?exam_scope=all').json()['exams']]
        assert client.get('/api/questions?exam_scope=bogus').status_code==422
        conn.execute("INSERT INTO collection_sections(collection_id,version,path,title,position,query) VALUES (%s,1,'general','General',1,%s)",(cid,Jsonb({'paper_ids':[pid]})))
        mock=client.post('/api/mocks?exam_scope=all',headers=h,json={'collection_id':cid,'count':1,'duration_minutes':1})
        assert mock.status_code==200,mock.text
        assert mock.json()['questions'][0]['id'] in ids
        assert client.post('/api/mocks/'+mock.json()['id']+'/submit',headers=h,json={'answers':[]}).status_code==200
        # All does not make private or retired exam collections public.
        conn.execute("UPDATE collections SET visibility='hidden' WHERE id=%s",(cid,))
        assert client.get('/api/collections/'+cid+'?exam_scope=all').status_code==404
        conn.execute("UPDATE collections SET visibility='public' WHERE id=%s",(cid,))
    finally:
        conn.execute("UPDATE exam_scopes SET launch_enabled=false WHERE id='outside-mizoram'")
    # Canonical source truth remains available to the future multi-scope engine.
    conn.execute("UPDATE collections SET exam_scope_id='mizoram-recruitment' WHERE id=%s",(cid,))
    assert client.get('/api/collections/'+cid).json()['paper_list']==[]
    conn.execute("UPDATE collections SET exam_scope_id='outside-mizoram' WHERE id=%s",(cid,))
    assert conn.execute('SELECT count(*) FROM v_scorable WHERE id=ANY(%s)',(ids,)).fetchone()[0]==12
    conn.execute('UPDATE papers SET exam_scope_id=NULL WHERE id=%s',(pid,))
    assert client.get('/api/questions?q=OutsideScopeSentinel').json()['total']==0
    # A paper may be assigned to the launch explicitly without copying questions.
    conn.execute("UPDATE papers SET exam_scope_id='mizoram-recruitment' WHERE id=%s",(pid,))
    assert client.get('/api/questions?q=OutsideScopeSentinel').json()['total']==12
    assert sid in [s['id'] for s in client.get('/api/games').json()['subjects']]
    conn.execute("UPDATE papers SET exam_scope_id='outside-mizoram' WHERE id=%s",(pid,))


def test_ssc_hidden_scope_appears_on_no_learner_endpoint(client, actor, database):
    """Phase A + B gate: a Compilation question under hidden scope 'ssc' must appear
    on NO learner endpoint under default scope, exam_scope=all, or exam_scope=ssc,
    and setting listing='live' without launch_enabled must fail at the DB constraint."""
    import psycopg
    import pytest

    conn = database[1]
    tag = uuid4().hex[:8]
    pid = f'ssc-comp-{tag}'
    cid = f'ssc-col-{tag}'
    qid = f'cq_ssc_{tag}'
    aid = f'a_ssc_{tag}'
    sid = f'sit_ssc_{tag}'
    sentinel = f'SscHiddenSentinel{tag}'

    # Constraint guard: listing='live' is impossible while launch_enabled=false
    with pytest.raises(psycopg.errors.CheckViolation):
        conn.execute("UPDATE exam_scopes SET listing='live' WHERE id='ssc'")

    conn.execute(
        "INSERT INTO papers(id,exam_type,exam_name,year,exam_scope_id) VALUES (%s,'Compilation','SSC Polity Compilation',2024,'ssc')",
        (pid,),
    )
    conn.execute(
        "INSERT INTO sittings(id,exam_name,year,exam_scope_id,exam_family,tier,shift) VALUES (%s,'SSC CGL 2024',2024,'ssc','CGL','Tier-I','Shift-1')",
        (sid,),
    )
    conn.execute(
        "INSERT INTO collections(id,title,kind,visibility,live_version,exam_scope_id) VALUES (%s,%s,'exam','public',1,'ssc')",
        (cid, f'{sentinel} Exam'),
    )
    conn.execute("INSERT INTO collection_papers(collection_id,version,paper_id) VALUES (%s,1,%s)", (cid, pid))
    conn.execute(
        "INSERT INTO canonical_questions(id,type,question,options,answer_text,answer_source) VALUES (%s,'mcq',%s,%s,'B','derived')",
        (qid, f'{sentinel} which article grants equality?', Jsonb(['A', 'B', 'C', 'D'])),
    )
    conn.execute(
        "INSERT INTO appearances(id,paper_id,type,question,options,answer_index,answer_source,canonical_id,is_primary) VALUES (%s,%s,'mcq',%s,%s,1,'derived',%s,true)",
        (aid, pid, f'{sentinel} which article grants equality?', Jsonb(['A', 'B', 'C', 'D']), qid),
    )
    conn.execute(
        "INSERT INTO appearance_sittings(appearance_id,sitting_id,raw_label) VALUES (%s,%s,'SSC CGL 2024 Tier-I Shift-1')",
        (aid, sid),
    )
    conn.execute(
        "INSERT INTO question_classifications(question_id,subject_id,subject_label,topic_id,topic_label,taxonomy_version,source,review_status) "
        "VALUES (%s,'general-studies','General Studies','general-studies/indian-polity','Indian Polity','2.3','manual','approved')",
        (qid,),
    )

    h = actor('author')
    for sc in ('mizoram-recruitment', 'all', 'ssc'):
        assert client.get(f'/api/questions?q={sentinel}&exam_scope={sc}').json()['total'] == 0
        assert client.get(f'/api/questions?q={sentinel}&pool=practice&exam_scope={sc}').json()['total'] == 0
        assert client.get(f'/api/questions/{qid}?exam_scope={sc}').status_code == 404
        assert client.post(f'/api/questions/{qid}/answer?exam_scope={sc}', headers=h, json={'chosen_index': 1}).status_code == 404
        assert client.get(f'/api/collections/{cid}?exam_scope={sc}').status_code == 404
        assert cid not in [c['id'] for c in client.get(f'/api/collections?exam_scope={sc}').json()]
        assert pid not in [p['id'] for p in client.get(f'/api/questions/papers?exam_scope={sc}').json()['items']]
        srch = client.get(f'/api/search?q={sentinel}&exam_scope={sc}').json()
        assert all(g['total'] == 0 for g in srch['groups'] if g['category'] in ('questions', 'exams'))

    # Test builder endpoints must not leak hidden SSC questions either
    assert client.get(f'/api/tests/find?q={sentinel}&answer_mode=derived-practice', headers=h).json()['total'] == 0
    assert client.get(f'/api/tests/selection?ids={qid}', headers=h).json()['items'] == []

    # When launch_enabled is turned on, SSC serves ONLY under ssc & all, NEVER under mizoram-recruitment
    conn.execute("UPDATE exam_scopes SET launch_enabled=true WHERE id='ssc'")
    try:
        assert client.get(f'/api/questions?q={sentinel}&pool=practice&exam_scope=mizoram-recruitment').json()['total'] == 0
        assert client.get(f'/api/questions?q={sentinel}&pool=practice&exam_scope=ssc').json()['total'] == 1
        assert client.get(f'/api/questions?q={sentinel}&pool=practice&exam_scope=all').json()['total'] == 1
        # D2 check: answer_source='derived' is clearly marked unofficial (verified=False)
        ssc_res = client.get(f'/api/questions?q={sentinel}&pool=practice&exam_scope=ssc').json()
        assert ssc_res['items'][0]['answer_source'] == 'derived'
        assert ssc_res['items'][0]['verified'] is False
        # Phase F polish: sitting provenance + exam_family filter + /api/exam-scopes/ssc/families
        assert ssc_res['items'][0]['sittings'] == ['SSC CGL 2024 Tier-I Shift-1']
        assert client.get(f'/api/questions?q={sentinel}&exam_family=CGL&exam_scope=ssc').json()['total'] == 1
        assert client.get(f'/api/questions?q={sentinel}&exam_family=MTS&exam_scope=ssc').json()['total'] == 0
        det = client.get(f'/api/questions/{qid}?exam_scope=ssc').json()
        assert det['sittings'] == ['SSC CGL 2024 Tier-I Shift-1']
        conn.execute("UPDATE exam_scopes SET listing='live' WHERE id='ssc'")
        from app.services.public_catalog_cache import catalog_cache
        catalog_cache.clear()
        fams = client.get('/api/exam-scopes/ssc/families').json()['items']
        assert any(f['exam_family'] == 'CGL' and f['questions'] >= 1 for f in fams)
    finally:
        conn.execute("UPDATE exam_scopes SET launch_enabled=false, listing='hidden' WHERE id='ssc'")
        from app.services.public_catalog_cache import catalog_cache
        catalog_cache.clear()


def test_exam_scopes_and_ssc_readiness_controls(client, actor, database):
    """Phase F gate: /api/exam-scopes hides 'hidden' scopes, keeps ssc-general-awareness
    invisible while unlaunched, and exposes staff-only SSC readiness + owner-only state controls."""
    from app.services.public_catalog_cache import catalog_cache

    conn = database[1]
    catalog_cache.clear()

    # 1. While ssc is hidden, /api/exam-scopes only exposes live/coming_soon scopes (never ssc)
    scopes = client.get('/api/exam-scopes').json()['items']
    ids = [s['id'] for s in scopes]
    assert 'mizoram-recruitment' in ids
    assert 'ssc' not in ids

    # 2. Seeded ssc-general-awareness collection must be 404 everywhere while hidden
    for sc in ('mizoram-recruitment', 'all', 'ssc'):
        assert client.get(f'/api/collections/ssc-general-awareness?exam_scope={sc}').status_code == 404
        assert 'ssc-general-awareness' not in [c['id'] for c in client.get(f'/api/collections?exam_scope={sc}').json()]

    # 3. Learners get 403 on SSC readiness; owner gets 200 with syllabus & collection metadata
    assert client.get('/api/admin/cc/ssc/readiness', headers=actor('outsider')).status_code == 403
    readiness = client.get('/api/admin/cc/ssc/readiness', headers=actor('owner'))
    assert readiness.status_code == 200
    body = readiness.json()
    assert body['scope']['id'] == 'ssc'
    assert body['scope']['launch_enabled'] is False
    assert body['scope']['listing'] == 'hidden'
    assert body['counts']['syllabus_rows'] == 8
    assert body['counts']['collections'] >= 1
    assert body['guardrails_clean'] is True

    # 4. Owner state control rejects listing='live' with launch_enabled=false
    bad = client.post(
        '/api/admin/cc/ssc/state',
        headers=actor('owner'),
        json={'listing': 'live', 'launch_enabled': False},
    )
    assert bad.status_code == 400

    # 5. Coming-soon listing shows SSC in /api/exam-scopes with questions=0
    try:
        r_soon = client.post(
            '/api/admin/cc/ssc/state',
            headers=actor('owner'),
            json={'listing': 'coming_soon', 'launch_enabled': False},
        )
        assert r_soon.status_code == 200
        scopes_soon = {s['id']: s for s in client.get('/api/exam-scopes').json()['items']}
        assert 'ssc' in scopes_soon
        assert scopes_soon['ssc']['listing'] == 'coming_soon'
        assert scopes_soon['ssc']['questions'] == 0
    finally:
        conn.execute("UPDATE exam_scopes SET launch_enabled=false, listing='hidden' WHERE id='ssc'")
        catalog_cache.clear()
