"""Bounded daily/weekly private briefs with version-bound original evidence."""
import hashlib,json,os,re
from datetime import datetime,time,timedelta,timezone
from uuid import uuid4
from zoneinfo import ZoneInfo
from psycopg.types.json import Jsonb
from . import youtube_current_affairs as yt

PROMPT_VERSION='brief-ca-3'
MAX_SOURCES=8
MAX_CHARS=80000
MAX_VIDEO_CHARS_WITH_OFFICIAL=14000
FLOOR_SPEECH_VIDEO_RE=re.compile(
 r'discussion\s+under\s+rule|zero\s+hour|special\s+mention|question\s+hour|motion\s+of\s+thanks|obituary\s+reference|valedictory|\b(ls|rs)\s*\|.*remarks\b|remarks\s*\|.*discussion',
 re.I,
)
TOPICS=[
 ('Mizoram',r'mizoram|aizawl|lunglei|champhai|serchhip|kolasib|mamit|lawngtlai|siaha|saitual|khawzawl|hnahthial|ropuiliani|lalduhoma|mizo'),
 ('Economy',r'inflat|price index|gdp|budget|bank|monetary|fiscal|econom|repo rate|rbi|sebi|export|import|gst|trade deficit|forex'),
 ('Schemes and governance',r'scheme|policy|act\b|bill\b|cabinet|mission|yojana|constitution|parliament|supreme court|governor|election|commission|ordinance|ministry'),
 ('Defence and security',r'defence|defense|military|isro|drdo|missile|navy|army|air force|border|security force|exercise'),
 ('Science and technology',r'science|space|satellite|research|technology|genome|artificial intelligence|semiconductor|digital|quantum'),
 ('Environment',r'climate|environment|forest|wildlife|biodiversity|national park|ramsar|wetland|renewable|solar|emissions'),
 ('International',r'international|bilateral|summit|united nations|treaty|mou\b|foreign minister|embassy|g20|brics|asean|bimstec'),
 ('Awards and sport',r'award|sports?|championship|medal|padma|bharat ratna|olympic|cricket|football|hockey|chess'),
]

def _source_bucket(source):
 if source.get('kind')=='video':return 'video'
 fid=source.get('feed_id') or ''
 if fid.startswith('air-'):return 'air'
 if fid.startswith('rbi-'):return 'rbi'
 return fid or 'official'

def relevance(source):
 text=source['title']+' '+source['cues'][0]['text'][:1200]
 topics=[name for name,pattern in TOPICS if re.search(pattern,text,re.I)]
 if source.get('feed_id')=='mizoram-dipr' and 'Mizoram' not in topics:topics.insert(0,'Mizoram')
 routine=bool(re.search(r'money market operations|reference rate|auction result|liquidity adjustment|traffic sp|condolence|felicitation|transfer and posting|holiday notice|greetings on the occasion',source['title'],re.I))
 return {'topics':topics or ['General current affairs'],'priority':1 if routine else 5+min(len(topics),3),'basis':'Transparent keyword triage; source review still required','routine':routine}

def _ordered_candidates(candidates):
 """Interleave official releases across agency buckets first, then eligible videos, so noisy transcripts never crowd out DIPR/PIB/AIR/RBI."""
 scored=[(source,relevance(source)) for source in candidates]
 def sort_key(pair):
  source,rel=pair
  return (-rel['priority'],-source['published_at'].timestamp(),source['id'])
 ordered=[]
 for kind_is_video in (False,True):
  for routine_flag in (False,True):
   buckets={}
   for pair in sorted(
    (p for p in scored if (p[0].get('kind')=='video')==kind_is_video and p[1]['routine']==routine_flag),
    key=sort_key,
   ):
    buckets.setdefault(_source_bucket(pair[0]),[]).append(pair)
   while buckets:
    for bucket_name in sorted(buckets.keys(),key=lambda name:sort_key(buckets[name][0])):
     ordered.append(buckets[bucket_name].pop(0))
     if not buckets[bucket_name]:del buckets[bucket_name]
 return ordered

def snapshot(candidates):
 selected=[];omitted=[];characters=0
 has_official=any(c.get('kind')!='video' for c in candidates)
 videos_selected=0
 for source,rel in _ordered_candidates(candidates):
  size=sum(len(c['text']) for c in source['cues'])
  if source.get('kind')=='video':
   if FLOOR_SPEECH_VIDEO_RE.search(source.get('title') or ''):
    omitted.append({'id':source['id'],'kind':source['kind'],'reason':'Parliamentary floor speech excluded from current affairs brief'});continue
   if has_official and source.get('automatic') is True:
    omitted.append({'id':source['id'],'kind':source['kind'],'reason':'Automatic video captions skipped because official releases are available'});continue
   if has_official and (videos_selected>=1 or size>MAX_VIDEO_CHARS_WITH_OFFICIAL):
    omitted.append({'id':source['id'],'kind':source['kind'],'reason':'Video source capped to preserve official release balance'});continue
  if len(selected)>=MAX_SOURCES or characters+size>MAX_CHARS:
   omitted.append({'id':source['id'],'kind':source['kind'],'reason':'Source-count or complete-evidence character limit'});continue
  selected.append((source,rel));characters+=size
  if source.get('kind')=='video':videos_selected+=1
 units=[];seen={};sources=[]
 for source,rel in selected:
  sources.append({key:source.get(key) for key in ['id','kind','feed_id','title','source_url','content_hash','language','evidence_kind'] if key!='feed_id' or source.get(key) is not None}|{'published_at':source['published_at'].isoformat(),'relevance':rel})
  for cue in source['cues']:
   ref={'kind':source['kind'],'id':source['id'],'local_id':cue['id']}
   if 'start' in cue:ref['start']=cue['start']
   normalized=re.sub(r'\s+',' ',cue['text']).strip().casefold()
   # Short labels/table values need their original context. Combine substantial
   # exact prose only across different sources, retaining every local position.
   match=next((index for index in seen.get(normalized,[]) if not any(r['kind']==source['kind'] and r['id']==source['id'] for r in units[index]['source_refs'])),None) if len(normalized)>=100 and len(normalized.split())>=12 else None
   if match is None:
    match=len(units);units.append({'id':match,'text':cue['text'],'source_refs':[]});seen.setdefault(normalized,[]).append(match)
   units[match]['source_refs'].append(ref)
 return {'sources':sources,'units':units,'coverage':{'available_sources':len(candidates),'selected_sources':len(selected),'omitted':omitted,'exact_duplicate_passages':sum(len(s['cues']) for s,_ in selected)-len(units),'selection_policy':'Agency-balanced exam-topic keyword triage, then newest publication; at most eight complete sources and 80,000 characters. Publication date does not establish an event/effective date.'}}

def prepare(conn,now=None):
 today=(now or datetime.now(timezone.utc)).astimezone(ZoneInfo('Asia/Kolkata')).date();results=[]
 # Prepare today's daily + weekly briefs AND catch up yesterday's daily brief
 # so late-night releases (after the 18:30 IST tick) or a skipped run never leave a day blank.
 targets=[('daily',today,1),('daily',today-timedelta(days=1),1),('weekly',today,7)]
 for cadence,period_end,days in targets:
  start=period_end-timedelta(days=days-1);lower=datetime.combine(start,time.min,ZoneInfo('Asia/Kolkata'));upper=datetime.combine(period_end+timedelta(days=1),time.min,ZoneInfo('Asia/Kolkata'))
  candidates=conn.execute('''SELECT i.id,i.feed_id,'official' AS kind,r.title,r.source_url,r.content_hash,r.published_at,r.cues,r.language,'official_release' AS evidence_kind
   FROM ca_source_items i JOIN ca_source_feeds f ON f.id=i.feed_id AND f.enabled JOIN ca_source_revisions r ON r.item_id=i.id AND r.content_hash=i.current_hash
   WHERE i.published_at>=%s AND i.published_at<%s ORDER BY i.published_at DESC,i.id LIMIT 100''',(lower,upper)).fetchall()
  candidates+=conn.execute('''SELECT v.id,'video' AS kind,v.title,t.content_hash,v.published_at,t.cues,t.language,t.evidence_kind,t.automatic
   FROM ca_youtube_videos v JOIN ca_youtube_channels c ON c.id=v.channel_id AND c.enabled JOIN ca_youtube_transcripts t ON t.video_id=v.id AND t.content_hash=v.transcript_hash
   WHERE v.published_at>=%s AND v.published_at<%s ORDER BY v.published_at DESC,v.id LIMIT 30''',(lower,upper)).fetchall()
  for candidate in candidates:
   if candidate['kind']=='video':candidate['source_url']=yt.source_url(candidate['id'])
  inputs=snapshot(candidates)
  if not inputs['sources']:continue
  if cadence=='daily' and not any(s.get('kind')=='official' for s in inputs['sources']):continue
  inputs['coverage']['candidate_window']='Newest 100 official releases and 30 captured videos in the stated Asia/Kolkata publication-date window. This is not full news coverage.'
  digest=hashlib.sha256(json.dumps(inputs,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest();brief_id='brief_'+cadence+'_'+period_end.isoformat()
  with conn.transaction():
   conn.execute('''INSERT INTO ca_briefs(id,cadence,period_start,period_end,current_hash) VALUES(%s,%s,%s,%s,%s)
    ON CONFLICT(id) DO UPDATE SET current_hash=excluded.current_hash,updated_at=CASE WHEN ca_briefs.current_hash<>excluded.current_hash THEN now() ELSE ca_briefs.updated_at END,
    status=CASE WHEN ca_briefs.current_hash<>excluded.current_hash THEN 'source_ready' ELSE ca_briefs.status END,
    next_attempt_at=CASE WHEN ca_briefs.current_hash<>excluded.current_hash THEN now() ELSE ca_briefs.next_attempt_at END,
    last_error=CASE WHEN ca_briefs.current_hash<>excluded.current_hash THEN NULL ELSE ca_briefs.last_error END''',(brief_id,cadence,start,period_end,digest))
   conn.execute('INSERT INTO ca_brief_inputs(brief_id,content_hash,payload) VALUES(%s,%s,%s) ON CONFLICT DO NOTHING',(brief_id,digest,Jsonb(inputs)))
  results.append({'brief':brief_id,'status':'brief_collected','sources':len(inputs['sources'])})
 return results

def validate(payload,inputs):
 generated=yt.validate_generated(payload,inputs['units'])
 normalized=[re.sub(r'\W+','',f.text.casefold()) for f in generated.facts]
 if len(normalized)!=len(set(normalized)):raise yt.PipelineError('Brief contains duplicate facts; combine their source references')
 return generated

def save_draft(conn,brief,generated,model):
 result=conn.execute('''INSERT INTO ca_brief_drafts(id,brief_id,content_hash,model,prompt_version,payload) VALUES(%s,%s,%s,%s,%s,%s)
  ON CONFLICT(brief_id,content_hash,model,prompt_version) DO NOTHING RETURNING id''',('brief_draft_'+uuid4().hex,brief['id'],brief['current_hash'],model,PROMPT_VERSION,Jsonb(generated.model_dump()))).fetchone()
 if not result:result=conn.execute('SELECT id FROM ca_brief_drafts WHERE brief_id=%s AND content_hash=%s AND model=%s AND prompt_version=%s',(brief['id'],brief['current_hash'],model,PROMPT_VERSION)).fetchone()
 conn.execute("UPDATE ca_briefs SET status='draft_ready',last_error=NULL WHERE id=%s AND current_hash=%s",(brief['id'],brief['current_hash']))
 return result['id']

async def sources_current(cur,inputs,lock=False):
 for source in sorted(inputs['sources'],key=lambda s:(s['kind'],s['id'])):
  query='SELECT current_hash AS hash FROM ca_source_items WHERE id=%s' if source['kind']=='official' else 'SELECT transcript_hash AS hash FROM ca_youtube_videos WHERE id=%s'
  await cur.execute(query+(' FOR SHARE' if lock else ''),(source['id'],));row=await cur.fetchone()
  if not row or row['hash']!=source['content_hash']:return False
 return True
