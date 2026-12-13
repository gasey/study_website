#!/usr/bin/env python3
"""Read-only OCR confirmation of actual source-image-reviewed scanned questions.

Never publishes or changes primary audit decisions. Requires exact full stem,
all choices and quoted excerpt in the registered source-page OCR. Only explicitly selected specialist papers or standalone GK/science subjects
with no native text are eligible; reading/reasoning/English fallbacks are excluded. Uncertainty remains held.
"""
import argparse, hashlib, importlib.util, json, re, subprocess, time
from pathlib import Path
import pymupdf
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('sourceaudit',ROOT/'scripts/review-crop-backlog.py')
audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit)
def norm(s):
    return re.sub(r'\s+','',(s or '').casefold().translate(str.maketrans({'’':"'",'‘':"'",'“':'"','”':'"','–':'-','—':'-'})))
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path,required=True);args=p.parse_args();r=args.report.resolve()
    if not r.is_relative_to(ROOT/'reports'):p.error('Use the existing reports directory')
    out=r/'scanned-text-checks';out.mkdir(exist_ok=True);items={i['id']:i for i in json.load(open(r/'targets.json'))};applied=json.load(open(r/'applied.json'));rows=[];checks=[]
    for e in json.load(open(r/'results.json')):
        aid=e['appearance_id'];i=items[aid];review=e['review'];record=i['expected_snapshot']['record']
        if aid in applied or e['status']!='unresolved' or e.get('reason')!='Text-only decision lacks an exact matching source/stem excerpt':continue
        if review['decision']!='no_image_needed' or not review['located'] or review['confidence']!='high':continue
        specialist=any(x in i['paperId'] for x in ['( Mechanical Engr)','( Electronics Engr)','Language Interpreter Paper-III','Surveyor under LR&S Deptt. Paper-III'])
        standalone=record.get('classification',{}).get('subject_id')in ['general-studies','general-knowledge','science','computer-science','mizo']
        if not(specialist or standalone):continue
        if not specialist and re.search(r'\b(?:passage|paragraph|author|writer|above|below|table|chart|figure|diagram|family|husband|wife|father|mother|information|statement|conclusion|argument)\b',record['question'],re.I):continue
        if audit.missing_reading_context(i):continue
        pdf=audit.crop.get_local_pdf(i['paperId'],i['source_file'],i['document_sha256']);tag=i['document_sha256']+'-'+str(i['page']);txt=out/(tag+'.txt')
        with pymupdf.open(pdf)as doc:
            page=doc[i['page']-1]
            if len(page.get_text().strip())>20:continue
            if not txt.exists():
                image=out/(tag+'.png');page.get_pixmap(dpi=240,alpha=False).save(image)
                run=subprocess.run(['tesseract',str(image),'stdout','--psm','3'],text=True,capture_output=True,check=True,timeout=90)
                audit.write(out/(tag+'-identity.json'),{'document_sha256':i['document_sha256'],'physical_page':i['page'],'render_sha256':hashlib.sha256(image.read_bytes()).hexdigest(),'ocr':'local tesseract --psm 3, 240 dpi; no fuzzy matching'})
                txt.write_text(run.stdout)
        raw=txt.read_text();source=norm(raw)
        # Shared-context headings and dependency cues cannot be cleared by OCR.
        if re.search(r'passage|paragraph|following\s+information|questions?\s*(?:no\.?\s*)?\d+\s*[-&–]|directions?\s*[:(]',raw,re.I):continue
        values=[record['question'],*record.get('options',[]),review['printed_excerpt']]
        matched=len(norm(review['printed_excerpt']))>=12 and all(norm(v) and norm(v)in source for v in values)
        checks.append({'appearance_id':aid,'document_sha256':i['document_sha256'],'physical_page':i['page'],'ocr_file':str(txt.relative_to(r)),'all_stem_choices_excerpt_exact':matched,'source_ocr_sha256':hashlib.sha256(txt.read_bytes()).hexdigest(),'expected_snapshot_hash':i['expected_snapshot_hash']})
        if not matched:continue
        rows.append({'appearance_id':aid,'canonical_id':i['canonical_id'],'expected_snapshot':i['expected_snapshot'],'expected_snapshot_hash':i['expected_snapshot_hash'],'document_id':i['document_id'],'document_sha256':i['document_sha256'],'patch':{'hasDiagram':False,'figureImage':None},'reason':'Actual original-page image review found a self-contained text question with all choices and no required figure/context. Registered PDF has no native text. Exact complete stored stem, all choices and quoted source excerpt additionally match the rendered source-page local OCR, without fuzzy matching. No shared-context heading was detected; original AI inspection and OCR evidence retained.','review_method':'actual original PDF image current-account AI source review plus exact full-stem/choice local OCR confirmation','ocr_check':checks[-1]})
    audit.write(r/'scanned-text-checks.json',checks);audit.write(r/'scanned-source-packet.json',rows);print(json.dumps({'checked':len(checks),'exact_ready':len(rows),'generated_at':time.time()}))
if __name__=='__main__':main()
