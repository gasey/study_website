#!/usr/bin/env python3
"""Read-only, exact question/choice OCR checks after actual source-image review.

No bank writes or answer checks. Scanned English, Mizo, mathematics and reasoning
remain held. Other subjects require an exact numbered-question segment, complete
stem and each labelled choice, with dependency/shared-context cues rejected.
"""
import argparse,hashlib,importlib.util,json,os,re,subprocess,time
from pathlib import Path
import pymupdf
ROOT=Path(__file__).resolve().parents[1]
s=importlib.util.spec_from_file_location('sourceaudit',ROOT/'scripts/review-crop-backlog.py');audit=importlib.util.module_from_spec(s);s.loader.exec_module(audit)
def norm(v):return re.sub(r'\s+','',(v or '').casefold().translate(str.maketrans({'’':"'",'‘':"'",'“':'"','”':'"','–':'-','—':'-','−':'-'})))
HEAD=re.compile(r'^\s*(?:Q\.?\s*)?(\d{1,3})[.)]\s+',re.M)
OPTION=re.compile(r'(?:^|\s)\(?([a-dA-D])\)\s*')
DEPEND=re.compile(r'\b(?:passage|paragraph|author|writer|above|below|diagram|figure|chart|table|information|statement|conclusion|argument|family|husband|wife|father|mother|seated|sitting|relation)\b|based on|all three|following information',re.I)
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path,required=True);args=p.parse_args();r=args.report.resolve()
 if not r.is_relative_to(ROOT/'reports'):p.error('Use the existing review report')
 directory=r/'scoped-scan-text';directory.mkdir(exist_ok=True);cache=r/'scanned-text-checks';cache.mkdir(exist_ok=True);items={i['id']:i for i in json.load(open(r/'targets.json'))};applied=json.load(open(r/'applied.json'));holds=json.load(open(r/'source-prerequisite-holds.json'))if(r/'source-prerequisite-holds.json').exists()else{};checks=[];ready=[]
 for e in json.load(open(r/'results.json')):
  aid=e['appearance_id'];i=items[aid];record=i['expected_snapshot']['record'];review=e['review']
  if aid in applied or aid in holds or e['status']!='unresolved'or e.get('reason')!='Text-only decision lacks an exact matching source/stem excerpt':continue
  if review['decision']!='no_image_needed'or not review['located']or review['confidence']!='high':continue
  if record.get('classification',{}).get('subject_id')in ('english','mizo','mathematics','reasoning-and-aptitude'):continue
  if DEPEND.search(record['question'])or audit.missing_reading_context(i):continue
  pdf=audit.crop.get_local_pdf(i['paperId'],i['source_file'],i['document_sha256']);tag=i['document_sha256']+'-'+str(i['page']);txt=cache/(tag+'.txt')
  with pymupdf.open(pdf)as doc:
   page=doc[i['page']-1]
   if len(page.get_text().strip())>20:continue
   if not txt.exists():
    image=cache/(tag+'.png');page.get_pixmap(dpi=240,alpha=False).save(image);env={**os.environ,'OMP_THREAD_LIMIT':'1'};run=subprocess.run(['tesseract',str(image),'stdout','--psm','3'],env=env,capture_output=True,text=True,check=True,timeout=90);txt.write_text(run.stdout);audit.write(cache/(tag+'-identity.json'),{'document_sha256':i['document_sha256'],'physical_page':i['page'],'render_sha256':hashlib.sha256(image.read_bytes()).hexdigest(),'ocr':'actual local tesseract --psm 3 at 240 dpi'})
  raw=txt.read_text()
  if re.search(r'passage|paragraph|following\s+information|directions?\s*(?:\(|:)|questions?\s*(?:no\.?\s*)?\d+\s*[-&–]',raw,re.I):continue
  headers=list(HEAD.finditer(raw));positions=[k for k,h in enumerate(headers)if h.group(1)==str(int(i['qnum']))];reason='Exact numbered question not uniquely found';matched=False;segment='';printed={}
  if len(positions)==1:
   k=positions[0];segment=raw[headers[k].end():headers[k+1].start()if k+1<len(headers)else len(raw)].strip();labels=list(OPTION.finditer(segment));letters=[o.group(1).lower()for o in labels]
   if len(labels)==4 and len(set(letters))==4 and set(letters)==set('abcd'):
    stem=segment[:labels[0].start()].strip();printed={label.group(1).lower():segment[label.end():labels[j+1].start()if j+1<len(labels)else len(segment)].strip()for j,label in enumerate(labels)}
    matched=norm(stem)==norm(record['question'])and len(record['options'])==4 and all(norm(record['options'][j])==norm(printed[letter])for j,letter in enumerate('abcd'));reason='Exact full stem and every labelled choice match'if matched else'Printed stem or complete labelled choice differs; retain image'
   else:reason='Four unambiguous printed choice labels not found; retain image'
  check={'appearance_id':aid,'document_sha256':i['document_sha256'],'physical_page':i['page'],'qnum':i['qnum'],'expected_snapshot_hash':i['expected_snapshot_hash'],'all_stem_and_labelled_choices_exact':matched,'reason':reason,'ocr_sha256':hashlib.sha256(txt.read_bytes()).hexdigest(),'segment_sha256':hashlib.sha256(segment.encode()).hexdigest()};checks.append(check);(directory/(aid+'.txt')).write_text(segment)
  if not matched:continue
  ready.append({'appearance_id':aid,'canonical_id':i['canonical_id'],'expected_snapshot':i['expected_snapshot'],'expected_snapshot_hash':i['expected_snapshot_hash'],'document_id':i['document_id'],'document_sha256':i['document_sha256'],'patch':{'hasDiagram':False,'figureImage':None},'reason':'Actual registered original-page image review found a self-contained text question with no required figure/context. Its uniquely numbered source-page OCR segment additionally matches the complete stored stem and each of the four labelled choices exactly, after whitespace/case/typographic quote normalization only. No fuzzy matching, symbol deletion, answer calculation or context inference. Dependent/English/Mizo/mathematics/reasoning candidates remain excluded. Exact source OCR evidence retained.','review_method':'actual current-account original PDF image inspection plus exact scoped full-stem and labelled-choice OCR comparison','scoped_ocr_check':check})
 audit.write(r/'scoped-scan-checks.json',checks);audit.write(r/'scoped-scan-source-packet.json',ready);print(json.dumps({'checked':len(checks),'exact_ready':len(ready),'updated_at':time.time()}))
if __name__=='__main__':main()
