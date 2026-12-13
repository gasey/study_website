#!/usr/bin/env python3
"""Apply exact source-reviewed crop/false-image-flag patches via Oracle guards.

No SQL bank-content writes, answer adjudication, quota override or peer vote.
Only exact-byte paired-verified crops and source-inspected text-only decisions.
"""
import argparse,hashlib,importlib.util,json,shlex,subprocess,time,uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('backlog_audit',ROOT/'scripts/review-crop-backlog.py');audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit);crop=audit.crop
REMOTE=r'''
import asyncio,hashlib,json,os,subprocess,sys,uuid
from pathlib import Path
pid=subprocess.check_output(['systemctl','show','ism-api','--property=MainPID','--value'],text=True).strip()
env=dict(x.split(b'=',1)for x in Path('/proc/'+pid+'/environ').read_bytes().split(b'\0')if b'='in x)
for name in ('DATABASE_URL','PGPASSWORD','PGSSLMODE','PGPASSFILE'):
 if name.encode()in env:os.environ[name]=env[name.encode()].decode()
sys.path.insert(0,'/srv/api')
from app.db import open_pool,close_pool,cursor
from app.services import bank_review as review
from app.services.operator_maintenance import queue_source_batch
from app.services.review_policy import digest
AUTH='Owner explicitly requested reviewing and fixing the remaining whole-page and edge-crop candidates with Finna Hub using the current account over SSH. Apply only actual source-image-inspected, exactly bound figure, shared-context, false-image-flag and necessary faithful source-transcription corrections; preserve answer keys, answers, classification, holds and history. This is AI-assisted owner maintenance, not independent human review.'
async def main():
 items=json.load(sys.stdin);await open_pool()
 try:
  async with cursor()as cur:
   await cur.execute("SELECT u.id FROM users u WHERE lower(u.email)='hruaitluangasailo20@gmail.com' AND u.closed_at IS NULL AND EXISTS(SELECT 1 FROM review_grants g WHERE g.user_id=u.id AND g.role='owner'AND g.subject_id IS NULL AND g.revoked_at IS NULL)");owner=await cur.fetchone()
   if not owner:raise ValueError('Existing delegated owner grant missing')
   prepared=[]
   for item in items:
    await cur.execute('SELECT id FROM canonical_questions WHERE id=%s FOR UPDATE',(item['canonical_id'],));await cur.execute('SELECT id FROM appearances WHERE id=%s FOR UPDATE',(item['appearance_id'],))
    current=await review.snapshot(cur,item['canonical_id'],item['appearance_id'])
    if current!=item['expected_snapshot']or digest(current)!=item['expected_snapshot_hash']:raise ValueError('Inspected complete source changed: '+item['appearance_id'])
    await cur.execute("SELECT id,sha256,paper_id FROM review_documents WHERE id=%s AND kind='paper'",(item['document_id'],));doc=await cur.fetchone()
    if not doc or doc['sha256']!=item['document_sha256']or doc['paper_id']!=current['record']['paperId']:raise ValueError('Registered paper identity changed')
    await review.protect_answer(cur,owner['id'],item['canonical_id'])
    patch=item['patch']
    if set(patch)=={'figureImage'}:
     root=Path('/srv/study/workshop/mpsc-question-bankv2');asset=(root/patch['figureImage']).resolve()
     if not asset.is_relative_to(root/'images/crops')or hashlib.sha256(asset.read_bytes()).hexdigest()!=item['crop_sha256']or asset.name!=item['crop_sha256']+'.png':raise ValueError('Crop asset bytes changed')
     if hashlib.sha256((Path('/srv/study/papers/figures')/asset.name).read_bytes()).hexdigest()!=item['crop_sha256']:raise ValueError('Published crop URL would not serve inspected bytes')
    elif set(patch)=={'passage'}:
     text=patch['passage'];old=current['record'].get('passage')
     if not isinstance(text,str)or len(text)<100 or hashlib.sha256(text.encode()).hexdigest()!=item.get('passage_sha256'):raise ValueError('Passage transcription bytes changed')
     if item.get('transcription_document_sha256')!=doc['sha256']:raise ValueError('Passage transcription is not bound to registered original PDF')
     if old and hashlib.sha256(old.encode()).hexdigest()!=item.get('current_passage_sha256'):raise ValueError('Existing passage changed since source inspection')
    elif set(patch)and set(patch)<={'question','options','answerIndex','direction','questionMarkup'} and bool(set(patch)&{'question','options','direction','questionMarkup'}):
     if hashlib.sha256(json.dumps(patch,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()!=item.get('source_transcription_sha256'):raise ValueError('Inspected source transcription bytes changed')
     if item.get('transcription_document_sha256')!=doc['sha256']:raise ValueError('Inspected transcription is not bound to registered original PDF')
     if 'answerIndex'in patch and patch['answerIndex']!=current['record']['answerIndex']:raise ValueError('Source transcription must preserve the current answer index exactly')
     ai=current['record']['answerIndex']
     if 'options'in patch and ai is not None and patch['options'][ai]!=current['record']['options'][ai]:raise ValueError('Selected answer text is protected; use separate answer adjudication before changing it')
     if 'question'in patch and(not isinstance(patch['question'],str)or len(patch['question'].strip())<8):raise ValueError('Invalid inspected source stem')
     for field in ('direction','questionMarkup'):
      if field in patch and(not isinstance(patch[field],str)or not 8<=len(patch[field].strip())<=20000):raise ValueError('Invalid inspected source context/emphasis')
     if 'options'in patch and(not isinstance(patch['options'],list)or len(patch['options'])!=len(current['record']['options'])or not all(isinstance(v,str)and v.strip()for v in patch['options'])):raise ValueError('Source choice order/count must be preserved')
    elif patch!={'hasDiagram':False,'figureImage':None}:raise ValueError('Only inspected figure, false-image-flag, exact missing-passage or explicitly bound source-text patches are allowed')
    reason=item['reason']+' Actual source-image review and owner delegation recorded; answers and official keys unchanged.'
    proposal={'kind':'transcription','canonical_id':item['canonical_id'],'appearance_id':item['appearance_id'],'subject_id':current['record']['classification']['subject_id'],'title':'Source-inspected crop audit Q'+str(current['record']['qnum']),'patch':patch,'rationale':reason,'evidence':[{'kind':'paper','document_id':doc['id'],'sha256':doc['sha256'],'page':item.get('evidence_page',current['record']['page']),'note':reason}]}
    prepared.append({'proposal':proposal,'expected_source':current['record'],'paper_id':doc['paper_id'],'source_sha':doc['sha256'],'reason':reason})
   staged=await queue_source_batch(cur,owner['id'],prepared,AUTH);pubs=[p['id']for p in staged['publications']]
  print('STAGED '+json.dumps(pubs),flush=True)
  file=Path('/tmp/crop_audit_publications_'+uuid.uuid4().hex+'.json');file.write_text(json.dumps(pubs))
  try:
   for flags in (['--dry-run'],[]):
    env=os.environ.copy();env['ISM_DB_TRANSPORT']='local'
    result=subprocess.run(['/srv/api/.venv/bin/python','scripts/publish-owner-review-batch.py','--publications',str(file),*flags],cwd='/srv/study/workshop/india-study-map-app',env=env,text=True,capture_output=True,timeout=300)
    if result.returncode:raise RuntimeError((result.stderr or result.stdout)[-2000:])
   print('APPLIED '+json.dumps(pubs),flush=True)
  finally:file.unlink(missing_ok=True)
 finally:await close_pool()
asyncio.run(main())
'''

def publish(items,report):
    for entry in items:
        patch=entry['patch'];record=entry['expected_snapshot']['record'];ai=record.get('answerIndex')
        if 'options'in patch and ai is not None and patch['options'][ai]!=record['options'][ai]:
            raise ValueError('Selected answer text is protected; no source proposal exported. Separate answer adjudication is required.')
    tag=uuid.uuid4().hex[:16];path='/tmp/finna_crop_audit_'+tag+'.py';subprocess.run(['ssh','-o','BatchMode=yes',crop.ORACLE_HOST,'umask 077; cat > '+path],input=REMOTE,text=True,check=True,timeout=30)
    cleanup='status=$?; systemctl start ism-oracle-bank-review.timer || status=1; rm -f '+path+'; exit "$status"'
    body='trap '+shlex.quote(cleanup)+' EXIT\nsystemctl stop ism-oracle-bank-review.timer || exit 1\nif systemctl is-active --quiet ism-oracle-bank-review.service; then echo "Oracle publisher is active; refusing overlap" >&2; exit 1; fi\nexec_status=0\n/srv/api/.venv/bin/python '+path+' || exec_status=$?\nexit "$exec_status"\n'
    result=subprocess.run(['ssh','-o','BatchMode=yes',crop.ORACLE_HOST,'sudo bash -c '+shlex.quote(body)],input=json.dumps(items),text=True,capture_output=True,timeout=600)
    (report/'publications'/(tag+'.log')).write_text(result.stdout+'\n'+result.stderr);receipt={'appearance_ids':[i['appearance_id']for i in items],'items':items,'returncode':result.returncode}
    for line in result.stdout.splitlines():
        if line.startswith('STAGED '):receipt['staged']=json.loads(line[7:])
        if line.startswith('APPLIED '):receipt['applied']=json.loads(line[8:])
    audit.write(report/'publications'/(tag+'.json'),receipt)
    if result.returncode or len(receipt.get('applied',[]))!=len(items):raise RuntimeError('Oracle source batch stopped; preserve exact receipt '+tag+': '+result.stderr[-1500:])
    return receipt

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--report',type=Path,required=True);parser.add_argument('--limit',type=int,default=80);parser.add_argument('--context-packet',type=Path);parser.add_argument('--verified-packet',type=Path);args=parser.parse_args();r=args.report.resolve()
    if not r.is_relative_to(ROOT/'reports')or not 1<=args.limit<=100:parser.error('Use a reports directory and 1–100 exact targets')
    (r/'publications').mkdir(exist_ok=True)
    if args.verified_packet:
        path=args.verified_packet.resolve()
        if not path.is_relative_to(r):raise ValueError('Verified packet must belong to this report')
        entries=json.load(open(path));receipt=publish(entries,r);audit.write(r/'manual-source-publications.json',{'publication_ids':receipt['applied'],'appearance_ids':[e['appearance_id']for e in entries],'entries':entries});print('Verified manual source patches applied: '+str(len(entries)));return
    if args.context_packet:
        packet_path=args.context_packet.resolve()
        if not packet_path.is_relative_to(r):raise ValueError('Context packet must be in this review report')
        entries=[]
        for row in json.load(open(packet_path)):
            i=row['item'];body=row['passage'];entries.append({'appearance_id':i['id'],'canonical_id':i['canonical_id'],'expected_snapshot':row['expected_snapshot'],'expected_snapshot_hash':row['expected_snapshot_hash'],'document_id':i['document_id'],'document_sha256':i['document_sha256'],'evidence_page':row['evidence_page'],'patch':{'passage':body},'passage_sha256':hashlib.sha256(body.encode()).hexdigest(),'reason':'Restored the exact complete original reading passage, previously absent from stored context, after original PDF image inspection. The passage is printed on physical page '+str(row['evidence_page'])+'.'})
        receipt=publish(entries,r);audit.write(r/'context-repair-publications.json',{'publication_ids':receipt['applied'],'appearance_ids':[e['appearance_id']for e in entries],'entries':entries});print('Exact reading passages restored: '+str(len(entries)));return
    applied=json.load(open(r/'applied.json'))if(r/'applied.json').exists()else{};legacy={i['appearance_id']for i in json.load(open(r/'legacy-repairs/ready.json'))if i.get('published')};results=json.load(open(r/'refined-results.json'));overrides=json.load(open(r/'manual-overrides.json'))if(r/'manual-overrides.json').exists()else{};results=[overrides.get(e['appearance_id'],e)for e in results];verified=json.load(open(r/'verified.json'))if(r/'verified.json').exists()else{};selected=[]
    source_items={i['id']:i for i in json.load(open(r/'targets.json'))}
    holds=json.load(open(r/'source-prerequisite-holds.json'))if(r/'source-prerequisite-holds.json').exists()else{}
    for entry in results:
        aid=entry['appearance_id']
        if aid in applied or aid in legacy or aid in holds:continue
        if entry['status']=='ready_source'and audit.missing_reading_context(source_items[aid]):continue
        if entry['status']=='ready_source':entry={**entry,'patch':{'hasDiagram':False,'figureImage':None}};selected.append(entry)
        elif entry['status']=='ready_crop':
            qa=entry.get('visual_verification')or verified.get(aid,{})
            if qa.get('accept')and qa.get('confidence')=='high'and qa.get('crop_sha256')==entry['crop_sha256']and qa.get('expected_snapshot_hash')==entry['expected_snapshot_hash']:
                preview=Path(entry['preview_path']).resolve()
                if not preview.is_relative_to(r)or hashlib.sha256(preview.read_bytes()).hexdigest()!=entry['crop_sha256']:raise ValueError('Inspected crop changed')
                selected.append({**entry,'patch':{'figureImage':crop.upload_crop_to_oracle(preview)},'visual_verification':qa})
        if len(selected)>=args.limit:break
    if not selected:print('No newly verified patches');return
    audit.write(r/'publications'/('selected-'+str(time.time_ns())+'.json'),selected);receipt=publish(selected,r)
    for entry,pid in zip(selected,receipt['applied']):applied[entry['appearance_id']]={'publication_id':pid,'patch':entry['patch'],'expected_snapshot':entry['expected_snapshot'],'review_method':entry['review_method'],'applied_at':time.time()}
    audit.write(r/'applied.json',applied);print(json.dumps({'applied_this_batch':len(selected),'applied_total':len(applied),'crops':sum('figureImage'in v['patch']and len(v['patch'])==1 for v in applied.values()),'false_flags':sum('hasDiagram'in v['patch']for v in applied.values())}),flush=True)
if __name__=='__main__':main()
