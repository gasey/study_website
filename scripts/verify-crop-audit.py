#!/usr/bin/env python3
"""Compare proposed crops with actual source images; cache exact-byte verdicts.

Read-only current-account model review. No independent reviewer/human claim and
no bank writes. Only a separate explicitly selected publication can apply crops.
"""
import argparse,hashlib,importlib.util,json,os,subprocess,tempfile,time
from pathlib import Path
from collections import Counter
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('backlog_audit',ROOT/'scripts/review-crop-backlog.py');audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit);crop=audit.crop
PROPS={'id':{'type':'string'},'accept':{'type':'boolean'},'confidence':{'type':'string','enum':['high','medium','low']},'reason':{'type':'string'}}
SCHEMA={'type':'object','properties':{'verdicts':{'type':'array','items':{'type':'object','properties':PROPS,'required':list(PROPS),'additionalProperties':False}}},'required':['verdicts'],'additionalProperties':False}

def verify(entries,items,report,account):
    with tempfile.TemporaryDirectory(prefix='finna-crop-visual-qa-')as temporary:
        temp=Path(temporary);schema=temp/'schema.json';bound=json.loads(json.dumps(SCHEMA));ids=[e['appearance_id']for e in entries];bound['properties']['verdicts']['items']['properties']['id']['enum']=ids;bound['properties']['verdicts'].update(minItems=len(ids),maxItems=len(ids));schema.write_text(json.dumps(bound));out=temp/'result.json';attachments=[];data=[]
        for e in entries:
            i=items[e['appearance_id']];source=report/'sources'/(i['document_sha256'][:20]+'-'+str(i['page'])+'.jpg');preview=Path(e['preview_path']);raw=preview.read_bytes()
            if hashlib.sha256(raw).hexdigest()!=e['crop_sha256']:raise ValueError('Crop bytes changed before visual inspection')
            thumb=temp/(i['id']+'.jpg')
            with Image.open(preview)as im:im=im.convert('RGB');im.thumbnail((1450,1800));im.save(thumb,'JPEG',quality=95)
            attachments.extend(['-i',str(source),'-i',str(thumb)]);count=len(attachments)//2
            data.append({'id':i['id'],'source_image':count-1,'crop_image':count,'physical_page':i['page'],'qnum':i['qnum'],'kind':e['kind'],'stored':{k:i['expected_snapshot']['record'].get(k)for k in ['question','options','direction','passage']}})
        prompt='''Inspect these actual original PDF-page / proposed-crop image pairs. Do not use tools or the web and never solve answers. Return exactly one verdict per provided ID.
Accept with HIGH confidence ONLY if the crop faithfully contains the entire visual/context required by the exact printed target question: every panel, contour, border, tick, arrow, legend, caption, number and label, and all relevant visual choice panels. Check the source page yourself. The app displays the stored stem and ordinary text choices separately from this figure image. Their absence from the crop is expected: never reject merely because a printed question number, heading/stem or ordinary text choices are absent. Require all choices only when the choices themselves are visual panels. Reject clipped or missing content, blank/irrelevant regions, wrong questions, ordinary duplicated text options, printed question-number/heading/stem contamination, and other questions. Essential graph captions and numeric context belong with the visual. A real complete shared reading passage may be accepted if needed in stored context; a generic instruction paragraph never substitutes for a missing figure. Source-provided choice letters/numbers labeling visual panels are required. Crops may join separate visual rows of the same question in original reading order with white spacing; no content may be invented or altered. Uncertain cases must be rejected with a precise reason. No human or independent review is being claimed.
EXAM DATA:\n'''+json.dumps(data,ensure_ascii=False)
        env=os.environ.copy();env['CODEX_HOME']=str(crop.CODEX_HOMES[account]);env['PATH']=str(Path(crop.CODEX_BIN).parent)+os.pathsep+env.get('PATH','')
        command=[crop.CODEX_BIN,'--no-daemon','-c','web_search="disabled"','exec','--sandbox','read-only','--skip-git-repo-check','--ephemeral','--color','never',*attachments,'-c','model_reasoning_effort="medium"','--output-schema',str(schema),'-o',str(out),'-C',str(temp),'-']
        run=subprocess.run(command,input=prompt,text=True,capture_output=True,timeout=360,env=env)
        tag=hashlib.sha256(json.dumps([(e['appearance_id'],e['crop_sha256'])for e in entries]).encode()).hexdigest()[:24]
        (report/'visual-qa'/(tag+'.log')).write_text(run.stderr[-12000:])
        if run.returncode or not out.exists():raise crop.AccountUnavailable('Selected account visual inspection stopped: '+(run.stderr or run.stdout)[-1200:])
        result=json.loads(out.read_text());ids=[v['id']for v in result['verdicts']]
        if len(ids)!=len(set(ids))or set(ids)!={e['appearance_id']for e in entries}:raise ValueError('Visual inspection did not cover exact target set')
        audit.write(report/'visual-qa'/(tag+'.json'),result);by={e['appearance_id']:e for e in entries};return {v['id']:{**v,'crop_sha256':by[v['id']]['crop_sha256'],'expected_snapshot_hash':by[v['id']]['expected_snapshot_hash'],'review_method':'actual paired source/crop image inspection with the configured account','reviewed_at':time.time()}for v in result['verdicts']}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path,required=True);p.add_argument('--account',default='acct1',choices=list(crop.CODEX_HOMES));p.add_argument('--follow',action='store_true');p.add_argument('--stop-file',type=Path);p.add_argument('--batch-size',type=int,default=4);args=p.parse_args();r=args.report.resolve();(r/'visual-qa').mkdir(exist_ok=True);items={i['id']:i for i in json.load(open(r/'targets.json'))};verified=json.load(open(r/'verified.json'))if(r/'verified.json').exists()else{};legacy={e['appearance_id']for e in json.load(open(r/'legacy-repairs/ready.json'))if e.get('published')};fingerprint='';error=''
    def checkpoint(state):
        audit.write(r/'verified.json',verified);s={'status':state,'checked':len(verified),'accepted':sum(v['accept']and v['confidence']=='high'for v in verified.values()),'rejected':sum(not(v['accept']and v['confidence']=='high')for v in verified.values()),'account':args.account,'error':error,'updated_at':time.time()};audit.write(r/'verification-status.json',s);print(json.dumps(s),flush=True)
    checkpoint('running')
    try:
        while True:
            if args.stop_file and args.stop_file.exists():checkpoint('stopped');return
            current=hashlib.sha256((r/'results.json').read_bytes()).hexdigest()
            if current!=fingerprint:
                subprocess.run(['python3',str(ROOT/'scripts/refine-crop-audit.py'),'--report',str(r)],check=True,stdout=subprocess.DEVNULL);fingerprint=current
            results=json.load(open(r/'refined-results.json'));pending=[e for e in results if e['status']=='ready_crop'and e['appearance_id']not in legacy and (verified.get(e['appearance_id'],{}).get('crop_sha256')!=e['crop_sha256']or verified.get(e['appearance_id'],{}).get('expected_snapshot_hash')!=e['expected_snapshot_hash'])]
            if pending:
                verified.update(verify(pending[:args.batch_size],items,r,args.account));checkpoint('running');continue
            status=json.load(open(r/'status.json'))['status']
            if not args.follow or status in ('completed','error','stopped'):
                if status=='error':error='Source-page audit stopped: '+json.load(open(r/'status.json')).get('error','')
                checkpoint('completed'if status!='error'else'error');return
            time.sleep(5)
    except Exception as exc:error=str(exc);checkpoint('error');raise
if __name__=='__main__':main()
