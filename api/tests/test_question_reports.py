"""Private student reports use the existing staff queue, without editing answers."""
from test_learning_workflows import official, learner


def test_report_enters_staff_queue_once_without_changing_answer(client,actor,database):
    q,_,paper=official(database)
    user,headers=learner(database,actor)
    path='/api/review/questions/'+q+'/report'
    body={'kind':'wrong_key','note':'Please check the reasoning for the second option.','paper_id':paper}
    result=client.post(path,headers=headers,json=body)
    assert result.status_code==200,result.text
    assert client.post(path,headers=headers,json=body).json()==result.json()
    conn=database[1]
    row=conn.execute('SELECT kind,reporter_id,evidence_paper,status FROM content_reports WHERE id=%s',(result.json()['id'],)).fetchone()
    assert row==('wrong_key',user,paper,'open')
    assert conn.execute('SELECT answer_text,answer_source,status FROM canonical_questions WHERE id=%s',(q,)).fetchone()==('B','official','live')
    assert client.get('/api/admin/bank/reports').status_code==403
    actor('owner')
    assert any(r['id']==result.json()['id'] for r in client.get('/api/admin/bank/reports').json())


def test_report_requires_session_csrf_valid_source_and_useful_note(client,actor,database):
    q,_,paper=official(database)
    _,headers=learner(database,actor)
    path='/api/review/questions/'+q+'/report'
    body={'kind':'typo_ocr','note':'The question text appears to be missing a word.','paper_id':paper}
    assert client.post(path,json=body).status_code==403
    assert client.post(path,headers={**headers,'Origin':'https://elsewhere.test'},json=body).status_code==403
    assert client.post(path,headers=headers,json={**body,'note':' '*25}).status_code==422
    assert client.post(path,headers=headers,json={**body,'kind':'publish'}).status_code==422
    assert client.post(path,headers=headers,json={**body,'paper_id':'paper-test'}).status_code==404
    assert client.post(path+'/unknown',headers=headers,json=body).status_code==404
    client.cookies.clear()
    assert client.post(path,headers=headers,json=body).status_code==401


def test_short_report_updates_are_saved_and_resolution_history_is_private(client,actor,database):
    q,_,paper=official(database)
    _,headers=learner(database,actor)
    path='/api/review/questions/'+q+'/report'
    result=client.post(path,headers=headers,json={'note':'Typo','paper_id':paper})
    assert result.status_code==200,result.text
    rid=result.json()['id']
    updated=client.post(path,headers=headers,json={'note':'Missing option C','paper_id':paper})
    assert updated.json()['id']==rid
    assert database[1].execute('SELECT note FROM content_reports WHERE id=%s',(rid,)).fetchone()[0]=='Missing option C'
    assert client.get('/api/admin/bank/reports?status=all').status_code==403
    actor('owner')
    database[1].execute("UPDATE content_reports SET status='rejected',resolved_by='owner',resolved_at=now() WHERE id=%s",(rid,))
    assert not any(r['id']==rid for r in client.get('/api/admin/bank/reports').json())
    assert any(r['id']==rid for r in client.get('/api/admin/bank/reports?status=rejected').json())
    assert any(r['id']==rid for r in client.get('/api/admin/bank/reports?status=all').json())


def test_report_progress_search_and_history_are_scoped(client,actor,database):
    q,_,paper=official(database)
    _,headers=learner(database,actor)
    result=client.post('/api/review/questions/'+q+'/report',headers=headers,json={'note':'Unique missing diagram xyz','paper_id':paper})
    rid=result.json()['id']
    assert client.get('/api/admin/bank/reports/progress').status_code==403
    assert client.get(f'/api/admin/bank/reports/{rid}/history').status_code==403
    h=actor('owner')
    before=client.get('/api/admin/bank/reports/progress').json()
    assert before['counts']['open']>=1
    assert client.post(f'/api/admin/bank/reports/{rid}/progress',headers=h,json={'status':'confirmed'}).status_code==200
    assert any(r['id']==rid for r in client.get('/api/admin/bank/reports?status=confirmed&q=Unique%20missing%20diagram%20xyz').json())
    assert not client.get('/api/admin/bank/reports?q=definitely-no-matching-report-xyz').json()
    history=client.get(f'/api/admin/bank/reports/{rid}/history').json()
    assert history['events'][0]['detail']['status']=='confirmed'
    assert client.post(f'/api/admin/bank/reports/{rid}/resolve',headers=h,json={'status':'rejected','reason':'Checked the source and no correction is needed.'}).status_code==200
    after=client.get('/api/admin/bank/reports/progress').json()
    assert after['counts']['rejected']==before['counts']['rejected']+1
    assert after['total']==before['total']
    assert client.post(f'/api/admin/bank/reports/{rid}/progress',headers=h,json={'status':'open'}).status_code==409
    closed=client.get(f'/api/admin/bank/reports?status=rejected&report_id={rid}').json()[0]
    assert closed['resolution']['reason']=='Checked the source and no correction is needed.'
    assert client.get(f'/api/admin/bank/reports/{rid}/history').json()['events'][0]['action']=='legacy_report_rejected'


def test_report_cursor_pagination_and_subject_scope(client,actor,database):
    conn=database[1]
    for n in range(65):
        conn.execute("INSERT INTO content_reports(canonical_id,kind,reporter_id,note) VALUES('cq_test','ambiguous',%s,'cursor-search-fixture')",(f'report-page-{n}',))
    actor('owner')
    first=client.get('/api/admin/bank/reports?q=cursor-search-fixture&limit=30').json()
    second=client.get('/api/admin/bank/reports?q=cursor-search-fixture&limit=30&before='+str(first[-1]['id'])).json()
    third=client.get('/api/admin/bank/reports?q=cursor-search-fixture&limit=30&before='+str(second[-1]['id'])).json()
    assert [len(first),len(second),len(third)]==[30,30,5]
    assert len({r['id'] for r in first+second+third})==65
    conn.execute("UPDATE review_grants SET subject_id='mizo' WHERE user_id='reviewer1'")
    actor('reviewer1')
    assert client.get('/api/admin/bank/reports?q=cursor-search-fixture').json()==[]
    assert client.get(f"/api/admin/bank/reports/{first[0]['id']}/history").status_code==404


def test_direct_marker_restores_only_the_current_account_report(client,actor,database):
    q,_,paper=official(database)
    _,headers=learner(database,actor)
    path='/api/review/questions/'+q+'/report'
    assert client.get(path).json()=={'report':None}
    saved=client.post(path,headers=headers,json={'kind':'ambiguous','note':'Marked for review.','paper_id':paper})
    assert saved.status_code==200,saved.text
    restored=client.get(path).json()['report']
    assert restored['id']==saved.json()['id']
    assert restored['note']=='Marked for review.'
    actor('outsider')
    assert client.get(path).json()=={'report':None}
    client.cookies.clear()
    assert client.get(path).status_code==401


def test_unmark_undo_preserves_all_owned_notes_and_review_progress(client,actor,database):
    q,_,paper=official(database)
    user,h=learner(database,actor)
    path='/api/review/questions/'+q+'/report'
    records=[]
    for kind,note in [('ambiguous','Check wording'),('wrong_key','Check option B')]:
        records.append(client.post(path,headers=h,json={'kind':kind,'note':note,'paper_id':paper}).json()['id'])
    database[1].execute("UPDATE content_reports SET status='confirmed' WHERE id=%s",(records[1],))
    marker='/api/review/questions/'+q+'/report-marker'
    unmarked=client.post(marker,headers=h,json={'action':'unmark'})
    assert unmarked.status_code==200,unmarked.text
    key=unmarked.json()['undo_key']
    assert unmarked.json()['report']['status']=='withdrawn'
    assert client.get(path).json()['undo_key']==key
    assert database[1].execute('SELECT count(*) FROM content_reports WHERE id=ANY(%s) AND status=\'withdrawn\'',(records,)).fetchone()[0]==2
    actor('owner')
    assert not any(r['id'] in records for r in client.get('/api/admin/bank/reports').json())
    counts=client.get('/api/admin/bank/reports/progress').json()
    assert counts['counts']['withdrawn']>=2
    assert any(r['id'] in records for r in client.get('/api/admin/bank/reports?status=withdrawn').json())
    history=client.get(f'/api/admin/bank/reports/{records[0]}/history').json()
    assert history['events'][0]['action']=='question_report_unmarked'
    h=actor(user)
    restored=client.post(marker,headers=h,json={'action':'restore','undo_key':key})
    assert restored.status_code==200,restored.text
    assert database[1].execute('SELECT note,status FROM content_reports WHERE id=ANY(%s) ORDER BY id',(records,)).fetchall()==[('Check wording','open'),('Check option B','confirmed')]
    assert client.post(marker,headers=h,json={'action':'restore','undo_key':key}).status_code==409
    newer=client.post(marker,headers=h,json={'action':'unmark'}).json()['undo_key']
    assert newer!=key
    assert client.post(marker,headers=h,json={'action':'restore','undo_key':key}).status_code==409
    assert client.post(marker,headers=h,json={'action':'restore','undo_key':newer}).status_code==200


def test_unmark_is_account_bound_and_remark_keeps_saved_note(client,actor,database):
    q,_,paper=official(database)
    user,h=learner(database,actor)
    path='/api/review/questions/'+q+'/report'
    marker='/api/review/questions/'+q+'/report-marker'
    rid=client.post(path,headers=h,json={'note':'Keep my source note','paper_id':paper}).json()['id']
    assert client.post(marker,json={'action':'unmark'}).status_code==403
    key=client.post(marker,headers=h,json={'action':'unmark'}).json()['undo_key']
    other=actor('outsider')
    assert client.post(marker,headers=other,json={'action':'restore','undo_key':key}).status_code==404
    assert client.post(marker,headers=other,json={'action':'unmark'}).json()=={'report':None}
    h=actor(user)
    r=client.post(path,headers=h,json={'note':'Marked for review.','paper_id':paper})
    assert r.status_code==200,r.text
    assert r.json()['id']==rid
    assert client.get(path).json()['report']['note']=='Keep my source note'
    database[1].execute("UPDATE content_reports SET status='fixed',resolved_by='owner',resolved_at=now() WHERE id=%s",(rid,))
    client.post(marker,headers=h,json={'action':'unmark'})
    assert database[1].execute('SELECT status FROM content_reports WHERE id=%s',(rid,)).fetchone()[0]=='fixed'
    assert client.post(marker,headers=h,json={'action':'restore','undo_key':key}).status_code==409
