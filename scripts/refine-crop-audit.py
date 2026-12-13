#!/usr/bin/env python3
"""Refine source-reviewed crop hints using actual PDF image/vector bounds.

Never publishes. Question-number/text-choice contamination remains a rejection.
The results still need paired source/crop visual verification.
"""
import argparse,hashlib,importlib.util,json,re
from pathlib import Path
import pymupdf
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('crop_review',ROOT/'scripts/review-crop-backlog.py');audit=importlib.util.module_from_spec(spec);spec.loader.exec_module(audit);crop=audit.crop

def geometry_crop(item,review,report):
    pdf=crop.get_local_pdf(item['paperId'],item['source_file'],item['document_sha256'])
    with pymupdf.open(pdf)as doc:
        page=doc[item['page']-1];pr=page.rect;x,y,w,h=[review[k]for k in ['x','y','width','height']];hint=pymupdf.Rect(x*pr.width,y*pr.height,(x+w)*pr.width,(y+h)*pr.height)
        graphics=[]
        for entry in page.get_image_info():graphics.append(pymupdf.Rect(entry['bbox']))
        for entry in page.get_drawings():
            rect=pymupdf.Rect(entry['rect']);rect=pymupdf.Rect(rect.x0-.3,rect.y0-.3,rect.x1+.3,rect.y1+.3)
            if max(rect.width,rect.height)>=8:graphics.append(rect)
        graphics=[r for r in graphics if r.width*r.height<pr.width*pr.height*.60 and not(r&hint).is_empty and ((r&hint).get_area()/max(r.get_area(),.01)>.20 or hint.contains((r.tl+r.br)/2))]
        if not graphics:return None
        rect=pymupdf.Rect(graphics[0])
        for g in graphics[1:]:rect|=g
        # Include only nearby short diagram labels/captions, never printed Q numbers.
        original=pymupdf.Rect(rect);near=pymupdf.Rect(rect.x0-22,rect.y0-22,rect.x1+22,rect.y1+22)
        for block in page.get_text('dict')['blocks']:
            for line in block.get('lines',[]):
                text=''.join(s['text']for s in line['spans']).strip();lr=pymupdf.Rect(line['bbox'])
                if not text or re.match(r'^\s*(?:Q\.?\s*)?\d{1,3}[.)]\s',text):continue
                if len(audit.norm(text))>=15 and audit.norm(text)in audit.norm(item['question']):continue
                if len(text)>65 or re.match(r'^\(?[a-dA-D][.)]\s*\S',text)and not re.fullmatch(r'\(?[a-dA-D][.)]',text):continue
                if near.contains(lr)or original.intersects(lr):rect|=lr
        rect=pymupdf.Rect(rect.x0-2,rect.y0-2,rect.x1+2,rect.y1+2)&pr
        # A source question header anywhere inside the proposed region is unsafe.
        for block in page.get_text('blocks',clip=rect):
            if re.search(r'(?:^|\n)\s*(?:Q\.?\s*)?\d{1,3}[.)]\s+\S',block[4]):return None
        if review['kind']!='visual_options'and crop.crop_has_option_text(page,rect):return None
        if crop.crop_has_duplicate_text_options(page,rect):return None
        pix=page.get_pixmap(clip=rect,dpi=220,alpha=False);im=Image.frombytes('RGB',[pix.width,pix.height],pix.samples)
        if crop.edge_has_ink(im):return None
        im=crop.trim_whitespace(im,12)
        if im.width<80 or im.height<50 or im.height/(pr.height*220/72)>.70 or im.width*im.height/(pr.get_area()*(220/72)**2)>.65:return None
        file=report/'crops'/(item['id']+'-geometry.png');im.save(file)
        return {'status':'ready_crop','reason':'Source-reviewed hint refined against exact PDF graphics and labels; paired visual verification required','preview_path':str(file.resolve()),'crop_sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'kind':review['kind'],'size':list(im.size),'source_rect':list(rect),'geometry_refinement':True}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--report',type=Path,required=True);args=p.parse_args();r=args.report.resolve();items={i['id']:i for i in json.load(open(r/'targets.json'))};results=json.load(open(r/'results.json'));count=0
    for result in results:
        review=result['review']
        if review['decision']!='crop'or review['confidence']!='high'or not review['located']:continue
        item=items[result['appearance_id']]
        try:
            prepared=geometry_crop(item,review,r)if review['kind']!='reading_passage'else None
            if prepared:result.update(prepared);count+=1
            else:result.update(audit.prepare_result(item,review,r))
        except Exception as exc:result.update(status='unresolved',refinement_error=str(exc))
    audit.write(r/'refined-results.json',results);print(json.dumps({'reviewed':len(results),'geometry_candidates':count,'outcomes':dict(audit.Counter(i['status']for i in results))}))
if __name__=='__main__':main()
