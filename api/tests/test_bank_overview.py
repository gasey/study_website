"""Overview counts canonical records once and never expands reviewer access."""
from uuid import uuid4
import json
import pytest
from psycopg.types.json import Jsonb
from test_admin_workbench import workbench

def test_overview_membership_dedup_and_permissions(client,actor,workbench,database):
    ids,paper,alternate=workbench
    conn=database[1];cid='overview-'+uuid4().hex
    other=conn.execute('SELECT paper_id FROM appearances WHERE id=%s',(alternate,)).fetchone()[0]
    conn.execute("INSERT INTO collections(id,title,kind,live_version) VALUES(%s,'Overview test','exam',2)",(cid,))
    for version,pid,browse in [(2,paper,True),(2,other,True),(1,'paper-test',True)]:
        conn.execute('INSERT INTO collection_papers(collection_id,version,paper_id,allow_browse) VALUES(%s,%s,%s,%s)',(cid,version,pid,browse))
    actor('owner')
    r=client.get('/api/admin/bank/summary');assert r.status_code==200,r.text
    data=r.json()['overview'];row=next(e for e in data['exams'] if e['id']==cid)
    assert row['questions']==8 # alternate appearance must not double count
    assert row['papers']==2 and row['mapped_papers']==0
    assert row['held']==1 and row['live']==7 and row['written']==1
    assert row['missing_subject']==0 and row['missing_topic']==8
    assert row['missing_answer']==1 and row['missing_explanation']==7
    assert row['source_issue']==1
    conn.execute('UPDATE collection_papers SET allow_browse=false WHERE collection_id=%s AND paper_id=%s AND version=2',(cid,paper))
    row=next(e for e in client.get('/api/admin/bank/summary').json()['overview']['exams'] if e['id']==cid)
    assert row['questions']==1 and row['papers']==1
    actor('reviewer1');assert client.get('/api/admin/bank/summary').json()['overview'] is None
    actor('outsider');assert client.get('/api/admin/bank/summary').status_code==403


@pytest.mark.anyio
async def test_bank_status_separates_history_and_rejects_bad_heartbeat(client,database):
    from app.db import cursor
    from app.services.bank_overview import bank_status
    conn=database[1]
    pubs=[]
    for state in ('withdrawn','publication_failed','publication_failed'):
        cid='status-con-'+uuid4().hex;pid='status-pub-'+uuid4().hex;pubs.append(pid)
        conn.execute("""INSERT INTO bank_contributions(id,author_id,kind,subject_id,title,state,idempotency_key,request_hash)
          VALUES(%s,'owner','taxonomy','english','Synthetic status test',%s,%s,'fixture')""",(cid,state,cid))
        conn.execute("""INSERT INTO bank_publications(id,contribution_id,revision,manifest,manifest_hash,exported_by,state,error)
          VALUES(%s,%s,1,'{}','fixture','test','failed','Synthetic retained failure')""",(pid,cid))
    # Duplicate reconciliation events must not inflate historical receipt totals.
    for _ in range(2):
        conn.execute("INSERT INTO contribution_events(actor_id,action,detail) VALUES('test','hub_failed_publication_reconciled',%s)",
                     (Jsonb({'publication_id':pubs[1]}),))
    cid='status-draft-'+uuid4().hex
    conn.execute("""INSERT INTO bank_contributions(id,author_id,kind,subject_id,title,state,idempotency_key,request_hash)
      VALUES(%s,'owner','taxonomy','english','Synthetic pre-export failure','publication_failed',%s,'fixture')""",(cid,cid))
    conn.execute("""INSERT INTO review_worker_health(worker_id,status) VALUES('codex-hub-recovery',%s)
      ON CONFLICT(worker_id) DO UPDATE SET status=EXCLUDED.status,seen_at=now()""",(json.dumps({'status':'running','lane':'missing-explanation','reviewed':7,'published':2,'disagreements':1,'active_accounts':2,'cooling_accounts':1}),))
    async with cursor() as cur:
        result=await bank_status(cur)
    assert result['publication_health']=={'failed_receipts':3,'historical_failed':2,'open_followups':2,'unpublished_failed_drafts':1}
    assert result['recovery']['reviewed']==7 and result['recovery']['fresh'] is True
    c=result['coverage']
    assert c['live_mcq_with_answer']<=c['live_mcq']
    assert c['missing_subject']+c['missing_topic']+c['subject_and_topic']==c['live_questions']
    for bad in ('not-json','[]','{"status":"running"}'):
        conn.execute("UPDATE review_worker_health SET status=%s WHERE worker_id='codex-hub-recovery'",(bad,))
        async with cursor() as cur:
            assert (await bank_status(cur))['recovery'] is None
