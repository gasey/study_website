"""Automatic answer-evidence scheduling. Recognition is not a word-mastery claim."""
from typing import Annotated,Literal
from uuid import uuid4
from fastapi import APIRouter,Depends,HTTPException,Query,Request,Response
from pydantic import BaseModel,ConfigDict,Field
from psycopg.types.json import Jsonb
from ..services import vocabulary_decks,vocabulary_scheduler,review_queue,vocabulary_release
from ..db import cursor
from ..exam_scope import ExamScope,DEFAULT_SCOPE
from ..services.review_identity import Actor,inbox_identity
from ..services.review_policy import digest
from ..services.bank_review import protect_answer
from ..services.scoring_revisions import capture_mock_questions
from ..source_files import source_pdf_url,figure_image_url

router=APIRouter(prefix='/api/vocabulary',tags=['vocabulary'])
POLICY='vocab-leitner-v2'

def eligible_focus(scope):
    return "e.focus='all'" if scope=='all' else "e.focus='mizoram-recruitment'"

def learning_hash(snapshot):
    return digest({k:snapshot.get(k) for k in ['question','options','answer_text','answer_source','direction','passage','question_markup','options_markup','has_diagram','figure_image']})

async def account(request:Request,actor:Annotated[Actor,Depends(inbox_identity)]):
    expected=request.headers.get('x-vocabulary-user')
    if (expected and expected!=actor.id) or (request.method=='POST' and expected!=actor.id):
        raise HTTPException(409,'Your signed-in account changed. Reload before continuing.')
    return actor
Account=Annotated[Actor,Depends(account)]

class Resume(BaseModel):
    model_config=ConfigDict(extra='forbid')
    resume_id:str|None=Field(default=None,max_length=80)
    question_id:str|None=Field(default=None,max_length=100)
    deck_id:str|None=Field(default=None,min_length=1,max_length=160)

class Answer(BaseModel):
    model_config=ConfigDict(extra='forbid')
    chosen_index:int|None=Field(default=None,ge=0,le=5)
    action:Literal['answer','reveal','defer']='answer'

def private(response):response.headers['Cache-Control']='private, no-store'

async def locked_clock(cur,user):
    await cur.execute('SELECT learning_habit_lock(%s)',(user,))
    await cur.execute('SELECT pg_advisory_xact_lock(hashtext(%s))',('learning-session:'+user,))
    await cur.execute("SELECT clock_timestamp() AS now,(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date AS today")
    return await cur.fetchone()

async def capture(cur,qid,scope):
    await cur.execute(f'SELECT e.appearance_id,e.score_version,e.appearance_version,e.primary_appearance_id,e.source_version FROM v_vocabulary_eligible e WHERE e.id=%s AND {eligible_focus(scope)}',(qid,))
    eligible=await cur.fetchone()
    if not eligible:return None
    await cur.execute('SELECT id FROM canonical_questions WHERE id=%s FOR SHARE',(qid,))
    rows=await capture_mock_questions(cur,[qid],[eligible['appearance_id']],'official')
    return {**rows[0]['snapshot'],'vocabulary_score_version':eligible['score_version'],'vocabulary_appearance_version':eligible['appearance_version'],'vocabulary_primary_appearance_id':eligible['primary_appearance_id'],'vocabulary_source_version':eligible['source_version']} if rows else None

async def card_payload(cur,card):
    snapshot=card['snapshot']
    await cur.execute('SELECT stage,seen,due_at FROM vocabulary_state WHERE user_id=%s AND question_id=%s',(card['user_id'],card['question_id']))
    state=await cur.fetchone()
    queued=await vocabulary_scheduler.schedule(cur,card['user_id'],card['question_id'])
    safe={k:snapshot.get(k) for k in ['question','direction','passage','question_markup','options_markup','options','page','answer_source']}
    order=card['display_order'];safe['options']=[snapshot['options'][i] for i in order]
    if safe.get('options_markup') and len(safe['options_markup'])==len(order):safe['options_markup']=[safe['options_markup'][i] for i in order]
    safe.update(figure_image_url=figure_image_url(snapshot.get('figure_image')),source_pdf_url=source_pdf_url(snapshot.get('source_file'),snapshot.get('pdf_url')))
    return {'id':card['id'],'question_id':card['question_id'],'exam_scope':card['exam_scope'],'expires_at':card['expires_at'],
            'question':safe,'stage':vocabulary_scheduler.stage(queued),'started':queued is not None,'seen':state['seen'],'policy':POLICY}

@router.get('')
async def search_vocabulary(
    response:Response,
    q:str=Query(default='',max_length=80),
    limit:int=Query(default=10,ge=1,le=20),
):
    """Lightweight public vocabulary search across free curated decks and cached dictionary entries."""
    response.headers['Cache-Control']='public, max-age=60'
    cleaned=' '.join(q.strip().split())
    escaped=cleaned.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
    pattern=f'%{escaped}%'
    prefix=f'{escaped}%'
    items:list[dict]=[]
    seen:set[str]=set()

    async with cursor() as cur:
        if cleaned:
            await cur.execute(
                """SELECT id, deck_id, deck_title, payload
                     FROM v_curated_vocabulary
                    WHERE access = 'free'
                      AND (
                        COALESCE(payload->>'word', '') ILIKE %s
                        OR COALESCE(payload->>'meaning', '') ILIKE %s
                      )
                    ORDER BY
                      CASE WHEN COALESCE(payload->>'word', '') ILIKE %s THEN 0 ELSE 1 END,
                      position,
                      id
                    LIMIT %s""",
                (pattern, pattern, prefix, limit),
            )
        else:
            await cur.execute(
                """SELECT id, deck_id, deck_title, payload
                     FROM v_curated_vocabulary
                    WHERE access = 'free'
                    ORDER BY position, id
                    LIMIT %s""",
                (limit,),
            )
        for row in await cur.fetchall():
            payload=row['payload'] or {}
            word=(payload.get('word') or '').strip()
            if not word:
                continue
            key=word.lower()
            if key in seen:
                continue
            seen.add(key)
            meaning=(payload.get('meaning') or '').strip() or None
            items.append({
                'id':row['id'],
                'word':word,
                'meaning':meaning,
                'definition':meaning,
                'part_of_speech':payload.get('part_of_speech'),
                'phonetic':None,
                'deck_title':row.get('deck_title'),
            })
            if len(items)>=limit:
                return {'items':items}

        remaining=limit-len(items)
        if remaining>0:
            fetch_limit=min(40, remaining+len(seen)+5)
            if cleaned:
                await cur.execute(
                    """SELECT word_key, headword, phonetic, part_of_speech, definitions
                         FROM vocab_dictionary_entries
                        WHERE status = 'ready'
                          AND (headword ILIKE %s OR word_key ILIKE %s)
                        ORDER BY
                          CASE WHEN headword ILIKE %s OR word_key ILIKE %s THEN 0 ELSE 1 END,
                          length(headword),
                          headword
                        LIMIT %s""",
                    (pattern, pattern, prefix, prefix, fetch_limit),
                )
            else:
                await cur.execute(
                    """SELECT word_key, headword, phonetic, part_of_speech, definitions
                         FROM vocab_dictionary_entries
                        WHERE status = 'ready'
                        ORDER BY headword
                        LIMIT %s""",
                    (fetch_limit,),
                )
            for row in await cur.fetchall():
                word=(row.get('headword') or row.get('word_key') or '').strip()
                if not word:
                    continue
                key=word.lower()
                if key in seen:
                    continue
                seen.add(key)
                defs=row.get('definitions') or []
                first_def=defs[0] if defs and isinstance(defs[0], dict) else {}
                meaning=(first_def.get('definition') or '').strip() or None
                pos=row.get('part_of_speech') or first_def.get('part_of_speech') or None
                items.append({
                    'id':f"dict:{row['word_key']}",
                    'word':word,
                    'meaning':meaning,
                    'definition':meaning,
                    'part_of_speech':pos,
                    'phonetic':row.get('phonetic'),
                    'deck_title':None,
                })
                if len(items)>=limit:
                    break

    return {'items':items}


@router.get('/decks')
async def decks(actor:Account,response:Response,exam_scope:ExamScope=DEFAULT_SCOPE):
    private(response)
    async with cursor() as cur:
        return await vocabulary_decks.catalog(cur,actor.id,exam_scope)

@router.get('/overview')
async def overview(actor:Account,response:Response,exam_scope:ExamScope=DEFAULT_SCOPE,deck_id:str|None=Query(default=None,min_length=1,max_length=160)):
    private(response)
    async with cursor() as cur:
        await vocabulary_decks.validate(cur,deck_id)
        return {**await vocabulary_scheduler.overview(cur,actor.id,exam_scope,deck_id),'policy':POLICY}

@router.post('/card')
async def next_card(body:Resume,actor:Account,response:Response,exam_scope:ExamScope=DEFAULT_SCOPE):
    private(response)
    async with cursor() as cur:
        await vocabulary_decks.validate(cur,body.deck_id)
        if body.resume_id:
            await cur.execute('SELECT * FROM vocabulary_cards WHERE id=%s AND user_id=%s AND exam_scope=%s',(body.resume_id,actor.id,exam_scope))
            saved=await cur.fetchone()
            if saved and saved['answered_at']:
                if not await vocabulary_decks.contains(cur,saved['question_id'],exam_scope,body.deck_id):
                    raise HTTPException(409,'This saved card belongs to another deck or is no longer eligible.')
                await protect_answer(cur,actor.id,saved['question_id'])
                return {'card':await card_payload(cur,saved),'result':saved['result'],'restored':True}
        vocabulary_release.require_writes()
        clock=await locked_clock(cur,actor.id)
        from ..services.curated_practice import new_today as introduced_today
        new_today=await introduced_today(cur,actor.id,clock['today'])
        from .learning import not_assessed
        await cur.execute(f'''SELECT c.* FROM vocabulary_cards c JOIN v_vocabulary_eligible e ON e.id=c.question_id AND e.focus=c.exam_scope
          WHERE c.user_id=%(user)s AND c.exam_scope=%(scope)s AND c.answered_at IS NULL AND c.expires_at>%(now)s
          AND {vocabulary_decks.DECK_FILTER} AND {not_assessed('e')}
          ORDER BY c.issued_at DESC LIMIT 1 FOR UPDATE OF c''',{'user':actor.id,'scope':exam_scope,'deck':body.deck_id,'now':clock['now']})
        existing=await cur.fetchone()
        if existing:
            await protect_answer(cur,actor.id,existing['question_id'])
            current=await capture(cur,existing['question_id'],exam_scope)
            await cur.execute('SELECT version,first_review_at FROM vocabulary_state WHERE user_id=%s AND question_id=%s',(actor.id,existing['question_id']))
            version=await cur.fetchone()
            valid=current and digest(current)==existing['content_hash'] and version and version['version']==existing['state_version']
            if valid and (version['first_review_at'] is not None or new_today<5):
                return {'card':await card_payload(cur,existing)}
            if not valid:await cur.execute('UPDATE vocabulary_cards SET expires_at=%s WHERE id=%s',(clock['now'],existing['id']))
        candidates=await vocabulary_scheduler.candidates(cur,actor.id,exam_scope,body.deck_id,body.question_id,clock['now'],new_today)
        for row in candidates:
            await protect_answer(cur,actor.id,row['id'])
            snapshot=await capture(cur,row['id'],exam_scope)
            if not snapshot:continue
            fingerprint=digest(snapshot)
            learned=learning_hash(snapshot)
            await cur.execute('''INSERT INTO vocabulary_state(user_id,question_id,content_hash,score_version,appearance_version,appearance_id) VALUES(%s,%s,%s,%s,%s,%s)
              ON CONFLICT(user_id,question_id) DO NOTHING''',(actor.id,row['id'],learned,snapshot['vocabulary_score_version'],snapshot['vocabulary_appearance_version'],snapshot['vocabulary_primary_appearance_id']))
            await cur.execute('SELECT * FROM vocabulary_state WHERE user_id=%s AND question_id=%s FOR UPDATE',(actor.id,row['id']))
            state=await cur.fetchone()
            if state['content_hash']!=learned:
                await vocabulary_scheduler.reset_source(cur,actor.id,row['id'],clock['today'])
                await cur.execute('''UPDATE vocabulary_state SET content_hash=%s,stage=0,due_at=%s,last_exposure_at=%s,score_version=%s,appearance_version=%s,appearance_id=%s,version=version+1
                  WHERE user_id=%s AND question_id=%s RETURNING *''',(learned,clock['now'],clock['now'],snapshot['vocabulary_score_version'],snapshot['vocabulary_appearance_version'],snapshot['vocabulary_primary_appearance_id'],actor.id,row['id']))
                state=await cur.fetchone()
            await cur.execute('UPDATE vocabulary_state SET score_version=%s,appearance_version=%s,appearance_id=%s WHERE user_id=%s AND question_id=%s',
                (snapshot['vocabulary_score_version'],snapshot['vocabulary_appearance_version'],snapshot['vocabulary_primary_appearance_id'],actor.id,row['id']))
            cid='vcr_'+uuid4().hex
            order=list(range(len(snapshot['options'])))
            await cur.execute('''INSERT INTO vocabulary_cards(id,user_id,question_id,exam_scope,snapshot,display_order,content_hash,state_version)
              VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *''',(cid,actor.id,row['id'],exam_scope,Jsonb(snapshot),order,fingerprint,state['version']))
            return {'card':await card_payload(cur,await cur.fetchone())}
    return {'card':None,'message':'No reviews are due in this focus. Your daily new-card target may already be complete.'}

@router.post('/cards/{cid}/answer')
async def answer(cid:str,body:Answer,actor:Account,response:Response):
    private(response)
    if (body.action=='answer') != (body.chosen_index is not None):raise HTTPException(422,'Choose an answer, reveal or defer')
    async with cursor() as cur:
        if not vocabulary_release.enabled():
            # Immutable receipts remain replayable during feature quarantine.
            await cur.execute('SELECT * FROM vocabulary_cards WHERE id=%s AND user_id=%s',(cid,actor.id))
            saved=await cur.fetchone()
            if not saved:raise HTTPException(404,'Review card not found')
            await protect_answer(cur,actor.id,saved['question_id'])
            if saved['answered_at']:
                if saved['chosen_index']!=body.chosen_index or saved['action']!=body.action:raise HTTPException(409,'This card was already answered with another choice')
                return saved['result']
            vocabulary_release.require_writes()
        clock=await locked_clock(cur,actor.id)
        await cur.execute('SELECT * FROM vocabulary_cards WHERE id=%s AND user_id=%s FOR UPDATE',(cid,actor.id))
        card=await cur.fetchone()
        if not card:raise HTTPException(404,'Review card not found')
        await protect_answer(cur,actor.id,card['question_id'])
        if card['answered_at']:
            if card['chosen_index']!=body.chosen_index or card['action']!=body.action:raise HTTPException(409,'This card was already answered with another choice')
            return card['result']
        if card['expires_at']<=clock['now']:raise HTTPException(409,'This review expired. Load the next card; no result was recorded.')
        snapshot=await capture(cur,card['question_id'],card['exam_scope'])
        if not snapshot or digest(snapshot)!=card['content_hash']:
            raise HTTPException(409,'The source or key changed. Reload the review; no result was recorded.')
        await cur.execute('SELECT * FROM vocabulary_state WHERE user_id=%s AND question_id=%s FOR UPDATE',(actor.id,card['question_id']))
        state=await cur.fetchone()
        if not state or state['version']!=card['state_version']:raise HTTPException(409,'Another tab updated this review. Load your next card.')
        if body.chosen_index is not None and body.chosen_index>=len(snapshot['options']):raise HTTPException(422,'Choice is not one of the displayed options')
        from ..services.curated_practice import new_allowed
        await new_allowed(cur,actor.id,state,clock['today'])
        chosen=None if body.chosen_index is None else snapshot['options'][card['display_order'][body.chosen_index]]
        correct=None if chosen is None else chosen==snapshot['answer_text']
        attempt=None
        if chosen is not None:
            from ..services.learning_habit import capture_plan
            from ..services.mastery import prepare
            await capture_plan(cur,actor.id)
            await prepare(cur,actor.id,card['question_id'])
            await cur.execute('''INSERT INTO attempts(user_id,canonical_id,correct,chosen_text,context,scoring_snapshot)
              VALUES(%s,%s,%s,%s,'review',%s) RETURNING id''',(actor.id,card['question_id'],correct,chosen,Jsonb(snapshot)))
            attempt=(await cur.fetchone())['id']
        if attempt is not None:
            from ..services.learning_rollups import record
            await record(cur,actor.id,attempt)
            queued=await vocabulary_scheduler.schedule(cur,actor.id,card['question_id'])
        else:
            queued=await review_queue.vocabulary_exposure(cur,actor.id,card['question_id'],body.action,clock['today'])
        stage=vocabulary_scheduler.stage(queued);due=vocabulary_scheduler.due_time(queued['due_on'])
        await cur.execute('''UPDATE vocabulary_state SET stage=%s,due_at=COALESCE(%s,due_at),version=version+1,
          seen=seen+1,graded=graded+%s,correct=correct+%s,lapses=lapses+%s,last_review_at=%s,
          last_exposure_at=CASE WHEN %s THEN last_exposure_at ELSE %s END,first_review_at=COALESCE(first_review_at,%s)
          WHERE user_id=%s AND question_id=%s''',(stage,due,int(chosen is not None),int(correct is True),int(correct is False),clock['now'],body.action=='defer',clock['now'],clock['now'],actor.id,card['question_id']))
        result={'correct':correct,'outcome':body.action if chosen is None else 'correct' if correct else 'wrong',
          'answer_text':None if body.action=='defer' else snapshot['answer_text'],'explanation':None if body.action=='defer' else snapshot.get('explanation'),'answer_source':snapshot['answer_source'],
          'next_due':due.isoformat() if due else None,'stage':stage,'graduated':due is None,'policy':POLICY,
          'message':'Graduated from the shared review queue.' if due is None else 'Scheduled in your shared review queue. No confidence rating is needed.'}
        # JSONB round-trip gives the exact same response shape for every retry.
        await cur.execute('''UPDATE vocabulary_cards SET answered_at=%s,action=%s,chosen_index=%s,attempt_id=%s,result=%s WHERE id=%s''',
          (clock['now'],body.action,body.chosen_index,attempt,Jsonb(result),cid))
    return result


class CuratedResume(BaseModel):
    model_config=ConfigDict(extra='forbid')
    deck_id:str|None=Field(default=None,max_length=100)
    card_id:str|None=Field(default=None,max_length=100)
    resume_id:str|None=Field(default=None,max_length=100)
    mode:Literal['recognition','cloze','mizo-to-english','english-to-mizo']='recognition'

@router.get('/curated/decks')
async def curated_decks(actor:Account,response:Response,exam_scope:ExamScope=DEFAULT_SCOPE):
    from ..services import curated_practice
    private(response)
    async with cursor() as cur:return await curated_practice.catalog(cur,actor.id,exam_scope)

@router.post('/curated/card')
async def curated_card(body:CuratedResume,actor:Account,response:Response,exam_scope:ExamScope=DEFAULT_SCOPE):
    from ..services import curated_practice
    private(response)
    async with cursor() as cur:
        return await curated_practice.next_card(cur,actor.id,body.deck_id,body.mode,body.card_id,body.resume_id,exam_scope)

@router.post('/curated/cards/{cid}/answer')
async def curated_answer(cid:str,body:Answer,actor:Account,response:Response):
    from ..services import curated_practice
    private(response)
    async with cursor() as cur:return await curated_practice.grade(cur,actor.id,cid,body.action,body.chosen_index)


@router.get('/dictionary/{word}')
async def dictionary_lookup(word:str,response:Response):
    """Cache-aside English lexical lookup stored permanently in PostgreSQL."""
    from ..services.vocabulary_dictionary import lookup_or_fetch
    private(response)
    cleaned=word.strip()[:120]
    if not cleaned:raise HTTPException(422,'Enter a word or phrase')
    async with cursor() as cur:
        entry=await lookup_or_fetch(cur,cleaned,allow_network=True)
    return {'entry':entry}


@router.get('/trial')
async def guest_trial(response:Response,exam_scope:ExamScope=DEFAULT_SCOPE):
    """Bounded 5-card unauthenticated sample (VOCABULARY-V2 §2.3 & §5).

    Strictly client-held: creates zero users, zero review_items, zero attempts,
    and zero retroactive schedule imports.
    """
    from ..services.curated_vocabulary import WordCard,word_key
    from ..services.vocabulary_dictionary import batch_lookup_cached
    private(response)
    async with cursor() as cur:
        await cur.execute(
            """SELECT id, deck_id, deck_title, collection_id, payload
                 FROM v_curated_vocabulary
                WHERE access = 'free'
                  AND COALESCE(payload->>'language', 'english') = 'english'
                  AND (%s = 'all' OR exam_scope_id = %s)
                ORDER BY position, id
                LIMIT 5""",
            (exam_scope, exam_scope),
        )
        rows=await cur.fetchall()
        words=[r['payload'].get('word','') for r in rows]
        dict_map=await batch_lookup_cached(cur,words)
        items=[]
        for r in rows:
            c=WordCard.model_validate(r['payload'])
            ans_idx=next((i for i,x in enumerate(c.recognition_options) if word_key(x)==word_key(c.meaning)),0)
            cloze_idx=next((i for i,x in enumerate(c.cloze_options) if word_key(x)==word_key(c.word)),0)
            items.append({
                'id':r['id'],
                'deck_id':r['deck_id'],
                'deck_title':r['deck_title'],
                'collection_id':r['collection_id'],
                'word':c.word,
                'meaning':c.meaning,
                'usage':c.usage,
                'prompt':f'Which meaning matches “{c.word}”?',
                'options':c.recognition_options,
                'answer_index':ans_idx,
                'cloze_prompt':c.cloze_sentence.replace('{{word}}','_____'),
                'cloze_options':c.cloze_options,
                'cloze_answer_index':cloze_idx,
                'source_note':c.source_note,
                'dictionary':dict_map.get(word_key(c.word)),
            })
        # Also return summary counts of available published curated decks for preview
        await cur.execute(
            """SELECT deck_id, MAX(deck_title) AS label, MAX(collection_id) AS collection_id,
                      COUNT(*)::int AS words
                 FROM v_curated_vocabulary
                WHERE access = 'free'
                  AND COALESCE(payload->>'language', 'english') = 'english'
                  AND (%s = 'all' OR exam_scope_id = %s)
                GROUP BY deck_id
                ORDER BY label""",
            (exam_scope, exam_scope),
        )
        preview_decks=await cur.fetchall()
    return {
        'limit':5,
        'items':items,
        'decks':preview_decks,
        'policy':'client-trial-only',
        'notice':'Sample 5 reviewed English words right here. Create a free account to save your spaced-review schedule across devices.',
    }


class ExtractRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    collection_id:str=Field(default='udc',min_length=1,max_length=80)
    subtopic_id:str|None=Field(default=None,max_length=120)
    limit:int=Field(default=40,ge=5,le=80)
    enrich_dictionary:bool=True
    title:str|None=Field(default=None,max_length=180)


class DictSyncRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    words:list[str]=Field(default_factory=list,max_length=80)
    from_published_decks:bool=True
    limit:int=Field(default=50,ge=1,le=80)


@router.get('/admin/status')
async def admin_vocab_status(actor:Account,response:Response):
    from ..services import content_studio as cms
    private(response)
    async with cursor() as cur:
        if not await cms.owner(cur,actor.id):raise HTTPException(403,'Owner access required')
        await cur.execute("""SELECT
            (SELECT count(*)::int FROM vocab_lexemes) AS lexemes,
            (SELECT count(*)::int FROM vocab_decks) AS published_decks,
            (SELECT count(*)::int FROM vocab_cards) AS published_cards,
            (SELECT count(*)::int FROM vocab_dictionary_entries WHERE status='ready') AS dictionary_ready,
            (SELECT count(*)::int FROM vocab_dictionary_entries) AS dictionary_total,
            (SELECT count(*)::int FROM vocab_extraction_ledger) AS extracted_questions""")
        counts=await cur.fetchone()
    return counts


@router.post('/admin/extract')
async def admin_extract_draft(body:ExtractRequest,actor:Account,response:Response):
    from ..services import content_studio as cms
    from ..services.vocabulary_extractor import extract_to_draft_material
    private(response)
    async with cursor() as cur:
        if not await cms.owner(cur,actor.id):raise HTTPException(403,'Owner access required')
        return await extract_to_draft_material(
            cur,
            author_id=actor.id,
            collection_id=body.collection_id,
            subtopic_filter=body.subtopic_id,
            limit=body.limit,
            enrich_dictionary=body.enrich_dictionary,
            title_override=body.title,
        )


@router.post('/admin/dictionary-sync')
async def admin_dictionary_sync(body:DictSyncRequest,actor:Account,response:Response):
    from ..services import content_studio as cms
    from ..services.vocabulary_dictionary import lookup_or_fetch
    private(response)
    async with cursor() as cur:
        if not await cms.owner(cur,actor.id):raise HTTPException(403,'Owner access required')
        targets=list(body.words)
        if body.from_published_decks and len(targets)<body.limit:
            await cur.execute(
                """SELECT DISTINCT payload->>'word' AS word
                     FROM v_curated_vocabulary
                    WHERE COALESCE(payload->>'language','english')='english'
                    LIMIT %s""",
                (body.limit,),
            )
            targets.extend([r['word'] for r in await cur.fetchall() if r.get('word')])
        synced=0
        seen=set()
        for w in targets[:body.limit]:
            k=w.strip().lower()
            if not k or k in seen:continue
            seen.add(k)
            res=await lookup_or_fetch(cur,w,refresh_days=7,allow_network=True)
            if res:synced+=1
    return {'requested':len(seen),'ready':synced}
