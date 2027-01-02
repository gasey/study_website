"""Server-earned learning XP and a separate, auditable reward-point wallet."""
import hashlib,hmac,secrets
from typing import Annotated,Literal
from fastapi import APIRouter,Depends,HTTPException,Request,Query,Header
from psycopg.types.json import Jsonb
from pydantic import BaseModel,ConfigDict,Field
from ..db import cursor
from ..deps import require_account,current_user
from ..config import settings
from ..services.review_identity import Actor,identity,require_role
from ..services import bank_review,reward_economy
from ..services.learning_rewards import level_bounds,league_division,daily_quests_status,touch_daily_streak,DAILY_QUEST_DEFS,RULE_VERSION
router=APIRouter(prefix='/api',tags=['learning rewards'])
Account=Annotated[str,Depends(require_account)]
Staff=Annotated[Actor,Depends(identity)]

def csrf(request):
    if getattr(request.state, "mobile_session", None):
        return  # Set only by the credential-validating, route-allowlisting middleware.
    token=request.cookies.get('ism_session','')
    expected=hashlib.sha256(('bank-review:'+token).encode()).hexdigest()
    if not token or request.headers.get('origin')!=settings.public_origin or not hmac.compare_digest(request.headers.get('x-review-csrf',''),expected):raise HTTPException(403,'Refresh the page before saving')

class Visibility(BaseModel):
    model_config=ConfigDict(extra='forbid')
    public:bool
class StreamCohortUpdate(BaseModel):
    model_config=ConfigDict(extra='forbid')
    stream_cohort:Literal['arts-comfort','science-bridge','balanced-core','commerce-core','single-pillar']
class Redeem(BaseModel):
    model_config=ConfigDict(extra='forbid')
    catalog_id:str=Field(max_length=100)
    version:int=Field(ge=1)
class CatalogUpdate(BaseModel):
    model_config=ConfigDict(extra='forbid')
    version:int=Field(ge=1)
    points:int=Field(ge=1,le=1000000)
    enabled:bool
    reason:str=Field(min_length=10,max_length=1000)

@router.get('/rewards/me')
async def wallet(user:Account):
    async with cursor() as cur:
        await cur.execute('SELECT COALESCE(sum(xp),0)::int AS lifetime_xp,COALESCE(sum(points),0)::int AS points FROM reward_ledger WHERE user_id=%s',(user,));totals=await cur.fetchone()
        await cur.execute("SELECT COALESCE(sum(xp),0)::int AS xp FROM reward_ledger WHERE user_id=%s AND created_at>=(date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')",(user,));month=(await cur.fetchone())['xp']
        await cur.execute("SELECT COALESCE(sum(xp),0)::int AS xp FROM reward_ledger WHERE user_id=%s AND created_at>=(date_trunc('week',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')",(user,));week=(await cur.fetchone())['xp']
        await cur.execute("SELECT COALESCE(sum(xp),0)::int AS xp FROM reward_ledger WHERE user_id=%s AND kind IN ('study','game') AND created_at>=(date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')",(user,));today=(await cur.fetchone())['xp']
        await cur.execute('SELECT board_public,stream_cohort,current_streak_days,longest_streak_days,streak_shields,last_active_ist_date FROM reward_profiles WHERE user_id=%s',(user,));profile=await cur.fetchone()
        await cur.execute('SELECT * FROM reward_catalog ORDER BY points,id');catalog=await cur.fetchall()
        await cur.execute('SELECT id,catalog_id,points,starts_at,ends_at,created_at FROM reward_redemptions WHERE user_id=%s ORDER BY created_at DESC LIMIT 20',(user,));redemptions=await cur.fetchall()
        quests=await daily_quests_status(cur,user)
        point_budget=await reward_economy.daily_budget(cur,user)
        from ..services.learning_habit import streak
        streak_profile=await streak(cur,user)
    async with cursor() as cur:
        await cur.execute("SELECT (date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '1 day') AT TIME ZONE 'Asia/Kolkata' AS resets_at");clock=await cur.fetchone()
        await cur.execute('SELECT kind,sum(xp)::int AS xp FROM reward_ledger WHERE user_id=%s GROUP BY kind',(user,));breakdown=await cur.fetchall()
    bounds=level_bounds(totals['lifetime_xp'])
    return {
        **totals,
        'monthly_xp':month,
        'weekly_xp':week,
        'league':league_division(week),
        'daily_xp':today,
        'daily_cap':300,
        'point_budget':point_budget,
        **bounds,
        'rule_version':RULE_VERSION,
        'daily_remaining':max(0,300-today),
        'resets_at':clock['resets_at'],
        'breakdown':breakdown,
        'public':bool(profile and profile['board_public']),
        'stream_cohort':(profile['stream_cohort'] if profile and profile.get('stream_cohort') else 'balanced-core'),
        'current_streak_days':streak_profile['current_streak_days'],
        'longest_streak_days':(profile['longest_streak_days'] if profile else 0),
        'streak_shields':(profile['streak_shields'] if profile else 0),
        'last_active_ist_date':(str(profile['last_active_ist_date']) if profile and profile.get('last_active_ist_date') else None),
        'daily_quests':quests,
        'catalog':catalog,
        'redemptions':redemptions,
        'rules':{'verified_first_correct_xp':10,'verified_first_correct_points':1,'repeat_question_rewards':False,'redemption_cooldown_days':30,'streak_shield_cost':25,'max_streak_shields':2},
    }

@router.get('/rewards/history')
async def history(user:Account,before:int|None=None,limit:int=Query(20,ge=1,le=100)):
    async with cursor() as cur:
        await cur.execute('SELECT id,kind,xp,points,note,created_at FROM reward_ledger WHERE user_id=%s AND (%s::bigint IS NULL OR id<%s) ORDER BY id DESC LIMIT %s',(user,before,before,limit+1));rows=await cur.fetchall()
    return {'items':rows[:limit],'next_cursor':rows[limit-1]['id'] if len(rows)>limit else None}

@router.post('/rewards/visibility')
async def visibility(body:Visibility,request:Request,user:Account):
    csrf(request)
    async with cursor() as cur:
        await cur.execute('INSERT INTO reward_profiles(user_id,board_public) VALUES(%s,%s) ON CONFLICT(user_id) DO UPDATE SET board_public=EXCLUDED.board_public',(user,body.public))
    return {'public':body.public}

@router.post('/rewards/stream-cohort')
async def update_stream_cohort(body:StreamCohortUpdate,request:Request,user:Account):
    csrf(request)
    async with cursor() as cur:
        await cur.execute('INSERT INTO reward_profiles(user_id,stream_cohort) VALUES(%s,%s) ON CONFLICT(user_id) DO UPDATE SET stream_cohort=EXCLUDED.stream_cohort',(user,body.stream_cohort))
    return {'stream_cohort':body.stream_cohort}

@router.post('/rewards/daily-quests/{quest_key}/claim')
async def claim_daily_quest(quest_key:Literal['warmup_circuit','cross_stream_triad','mastery_closure','review_ring','plan_ring'],request:Request,user:Account):
    csrf(request)
    async with cursor() as cur:
        await cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))",('rewards:'+user,))
        await cur.execute("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today, (date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS day_start")
        t_row=await cur.fetchone()
        today=t_row['today']
        day_start=t_row['day_start']
        await cur.execute('SELECT * FROM daily_quest_claims WHERE user_id=%s AND ist_date=%s AND quest_key=%s',(user,today,quest_key))
        existing=await cur.fetchone()
        if existing:
            return {'claimed':True,'quest_key':quest_key,'xp_awarded':existing['xp_awarded'],'points_awarded':existing['points_awarded'],'ledger_id':existing['ledger_id']}
        aliases={'cross_stream_triad':'review_ring','mastery_closure':'plan_ring'}
        quest_key=aliases.get(quest_key,quest_key)
        old={'review_ring':'cross_stream_triad','plan_ring':'mastery_closure'}.get(quest_key)
        await cur.execute('SELECT * FROM daily_quest_claims WHERE user_id=%s AND ist_date=%s AND quest_key=ANY(%s)',(user,today,[quest_key,old]))
        existing=await cur.fetchone()
        if existing:return {'claimed':True,'quest_key':quest_key,'xp_awarded':existing['xp_awarded'],'points_awarded':existing['points_awarded'],'ledger_id':existing['ledger_id']}
        status=await daily_quests_status(cur,user)
        q_item=next((q for q in status['quests'] if q['key']==quest_key),None)
        if not q_item or not q_item['completed'] or not q_item.get('reward_eligible',True):
            raise HTTPException(409,'Complete this daily quest target before claiming its chest')
        await cur.execute("SELECT COALESCE(sum(xp),0)::int AS xp FROM reward_ledger WHERE user_id=%s AND kind IN ('study','game') AND created_at>=%s",(user,day_start))
        today_xp=(await cur.fetchone())['xp']
        q_def=DAILY_QUEST_DEFS[quest_key]
        xp_award=min(q_def['xp'],max(0,300-today_xp))
        pts_award=q_def['points']
        await cur.execute('INSERT INTO reward_profiles(user_id) VALUES(%s) ON CONFLICT DO NOTHING',(user,))
        event_key=f"quest:{user}:{today.isoformat()}:{quest_key}"
        await cur.execute(
            "INSERT INTO reward_ledger(user_id,event_key,kind,xp,points,note,rule_version) VALUES(%s,%s,'game',%s,%s,%s,'learning-v2') RETURNING id,xp,points",
            (user,event_key,xp_award,pts_award,f"Daily quest completed: {q_def['title']}"),
        )
        receipt=await cur.fetchone();ledger_id=receipt['id']
        xp_award=receipt['xp'];pts_award=receipt['points']
        await cur.execute(
            'INSERT INTO daily_quest_claims(user_id,ist_date,quest_key,xp_awarded,points_awarded,ledger_id) VALUES(%s,%s,%s,%s,%s,%s)',
            (user,today,quest_key,xp_award,pts_award,ledger_id),
        )
        from ..services.learning_habit import streak
        streak_info=await streak(cur,user)
    return {'claimed':True,'quest_key':quest_key,'xp_awarded':xp_award,'points_awarded':pts_award,'ledger_id':ledger_id,'streak':streak_info}

@router.post('/rewards/streak-shield')
async def purchase_streak_shield(request:Request,user:Account):
    csrf(request)
    async with cursor() as cur:
        await cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))",('rewards:'+user,))
        await cur.execute('INSERT INTO reward_profiles(user_id) VALUES(%s) ON CONFLICT DO NOTHING',(user,))
        await cur.execute('SELECT streak_shields FROM reward_profiles WHERE user_id=%s FOR UPDATE',(user,))
        shields=(await cur.fetchone())['streak_shields'] or 0
        if shields>=2:
            raise HTTPException(409,'You already hold the maximum 2 streak shields')
        await cur.execute('SELECT COALESCE(sum(points),0)::int AS balance FROM reward_ledger WHERE user_id=%s',(user,))
        balance=(await cur.fetchone())['balance']
        if balance<25:
            raise HTTPException(409,'Need 25 reward points to equip a 1-day streak shield')
        ev_key='streak-shield:'+secrets.token_hex(16)
        await cur.execute(
            "INSERT INTO reward_ledger(user_id,event_key,kind,xp,points,note) VALUES(%s,%s,'redemption',0,-25,'Equipped 1-day streak shield')",
            (user,ev_key),
        )
        await cur.execute('UPDATE reward_profiles SET streak_shields=streak_shields+1 WHERE user_id=%s RETURNING streak_shields',(user,))
        new_shields=(await cur.fetchone())['streak_shields']
    return {'streak_shields':new_shields,'points_spent':25}

@router.get('/rewards/leaderboard')
async def board(request:Request,period:Literal['week','month','all']='week',
                cohort:Literal['all','arts-comfort','science-bridge','balanced-core','commerce-core']='all',
                offset:int=Query(0,ge=0,le=10000),contract:int=Query(1,ge=1,le=2),
                room:str|None=Query(None,max_length=100),scope:Literal['league','following']='league'):
    from ..services.account_identity import account_session
    from ..services.weekly_boards import xp,retired
    if period!='week' or cohort!='all':
        if contract==2:raise HTTPException(422,'Standings use the current India week without cohort filters')
        return retired(period,cohort)
    if offset:return retired(period,cohort)
    mobile=getattr(request.state,'mobile_session',None)
    account=mobile or await account_session(request)
    user=account['user_id'] if account else None
    if (room or scope=='following') and contract!=2:raise HTTPException(422,'Room and following boards need contract=2')
    if room and scope=='following':raise HTTPException(422,'Choose a room or the people you follow, not both')
    if scope=='following' and not user:raise HTTPException(401,'Sign in to see the people you follow')
    async with cursor() as cur:
        if room:
            await cur.execute("SELECT 1 FROM collections WHERE id=%s AND kind='exam' AND visibility='public'",(room,))
            if not await cur.fetchone():raise HTTPException(404,'Exam room not found')
        return await xp(cur,user,room=room,following=scope=='following')

@router.post('/rewards/redeem')
async def redeem(body:Redeem,request:Request,user:Account,idempotency_key:Annotated[str,Header(min_length=16,max_length=100)]):
    csrf(request)
    async with cursor() as cur:
        await cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))",('rewards:'+user,))
        await cur.execute('SELECT * FROM reward_redemptions WHERE user_id=%s AND idempotency_key=%s',(user,idempotency_key));existing=await cur.fetchone()
        if existing:
            if existing['catalog_id']!=body.catalog_id or existing['catalog_version']!=body.version:raise HTTPException(409,'This redemption key was used for a different offer')
            return existing
        await cur.execute('SELECT * FROM reward_catalog WHERE id=%s FOR SHARE',(body.catalog_id,));offer=await cur.fetchone()
        if not offer or not offer['enabled']:raise HTTPException(409,'This reward is not open for redemption yet')
        if offer['version']!=body.version:raise HTTPException(409,'The reward changed. Refresh before redeeming')
        if not (await reward_economy.feature_gates(cur))['catalog_ready']:raise HTTPException(409,'Reward launch checklist is incomplete')
        await cur.execute("SELECT 1 FROM reward_redemptions WHERE user_id=%s AND created_at>now()-interval '30 days'",(user,))
        if await cur.fetchone():raise HTTPException(409,'One subscription reward may be redeemed every 30 days')
        await cur.execute('SELECT COALESCE(sum(points),0) AS balance FROM reward_ledger WHERE user_id=%s',(user,))
        if (await cur.fetchone())['balance']<offer['points']:raise HTTPException(409,'Not enough reward points')
        await cur.execute("SELECT plan_code,plan_status,plan_ends_at,trial_ends_at,razorpay_subscription_id FROM users WHERE id=%s",(user,));plan=await cur.fetchone()
        if plan['razorpay_subscription_id'] and plan['plan_status'] in ('active','authenticated'):raise HTTPException(409,'Redeem after your paid subscription finishes, so rewards do not overlap a renewal')
        if plan['plan_code']=='pro' and plan['plan_status'] in ('active','authenticated') and not plan['plan_ends_at']:raise HTTPException(409,'Your paid subscription must have a known end date before redeeming')
        await cur.execute("SELECT GREATEST(now(),COALESCE(max(ends_at),now()),%s::timestamptz,%s::timestamptz,(SELECT max(ends_at) FROM billing_access_grants WHERE user_id=%s)) AS starts FROM reward_redemptions WHERE user_id=%s",(plan['plan_ends_at'] if plan['plan_code']=='pro' else None,plan['trial_ends_at'] if plan['plan_status']=='trial' else None,user,user));starts=(await cur.fetchone())['starts']
        rid='red_'+secrets.token_hex(16)
        await cur.execute("INSERT INTO reward_redemptions(id,user_id,idempotency_key,catalog_id,catalog_version,points,starts_at,ends_at) VALUES(%s,%s,%s,%s,%s,%s,%s,%s+make_interval(days=>%s)) RETURNING *",(rid,user,idempotency_key,offer['id'],offer['version'],offer['points'],starts,starts,offer['pro_days']));result=await cur.fetchone()
        await cur.execute("INSERT INTO reward_ledger(user_id,event_key,kind,points,note) VALUES(%s,%s,'redemption',%s,%s)",(user,rid,-offer['points'],offer['title']))
    return result

@router.get('/admin/bank/rewards')
async def admin_catalog(actor:Staff):
    async with cursor() as cur:
        await require_role(cur,actor.id,roles=('owner',))
        await cur.execute('SELECT * FROM reward_catalog ORDER BY id');return await cur.fetchall()

@router.get('/admin/bank/reward-feature-gates')
async def reward_feature_gates(actor:Staff):
    async with cursor() as cur:
        await require_role(cur,actor.id,roles=('owner',),lock=False)
        return await reward_economy.feature_gates(cur)

@router.post('/admin/bank/rewards/{catalog_id}')
async def update_catalog(catalog_id:str,body:CatalogUpdate,actor:Staff):
    async with cursor() as cur:
        await require_role(cur,actor.id,roles=('owner',))
        await cur.execute('SELECT version FROM reward_catalog WHERE id=%s FOR UPDATE',(catalog_id,))
        current=await cur.fetchone()
        if not current or current['version']!=body.version:raise HTTPException(409,'Offer changed. Reload before saving')
        if body.enabled and not (await reward_economy.feature_gates(cur))['catalog_ready']:raise HTTPException(409,'Reward launch checklist is incomplete')
        await cur.execute('UPDATE reward_catalog SET points=%s,enabled=%s,version=version+1,updated_at=now() WHERE id=%s AND version=%s RETURNING *',(body.points,body.enabled,catalog_id,body.version));row=await cur.fetchone()
        if not row:raise HTTPException(409,'Offer changed. Reload before saving')
        await bank_review.event(cur,None,actor.id,'reward_catalog_changed',{'catalog_id':catalog_id,'points':body.points,'enabled':body.enabled,'reason':body.reason})
    return row

@router.get('/me/exam-journey/{collection_id}')
async def journey(collection_id:str,user:Annotated[str,Depends(current_user)]):
    async with cursor() as cur:
        await cur.execute("SELECT 1 FROM collections WHERE id=%s AND visibility='public'",(collection_id,))
        if not await cur.fetchone():raise HTTPException(404,'Exam not found')
        await cur.execute('SELECT id,collection_id,section_path,paper_id,answer_mode,started_at FROM mock_sessions WHERE user_id=%s AND submitted_at IS NULL ORDER BY started_at DESC LIMIT 1',(user,));active=await cur.fetchone()
        await cur.execute('SELECT id,score,n_correct,n_wrong,n_skipped,submitted_at FROM mock_sessions WHERE user_id=%s AND collection_id=%s AND submitted_at IS NOT NULL ORDER BY submitted_at DESC LIMIT 5',(user,collection_id));recent=await cur.fetchall()
        await cur.execute("SELECT canonical_id,section_path,paper_id,at FROM attempts WHERE user_id=%s AND collection_id=%s AND context='practice' ORDER BY at DESC,id DESC LIMIT 1",(user,collection_id));practice=await cur.fetchone()
        await cur.execute('SELECT state,updated_at FROM exam_study_checkpoints WHERE user_id=%s AND collection_id=%s',(user,collection_id));checkpoint=await cur.fetchone()
        await cur.execute("SELECT id,requested_size,position,cardinality(question_ids) AS total,filters,summary,finished_at FROM practice_study_sessions WHERE user_id=%s AND collection_id=%s AND finished_at IS NOT NULL ORDER BY updated_at DESC LIMIT 3",(user,collection_id))
        study_sets=await cur.fetchall()
        await cur.execute("SELECT id,requested_size,position,cardinality(question_ids) AS total,filters FROM practice_study_sessions WHERE user_id=%s AND collection_id=%s AND finished_at IS NULL ORDER BY updated_at DESC LIMIT 1",(user,collection_id))
        active_study=await cur.fetchone()
    return {'active_mock':active,'recent_results':recent,'last_practice':practice,'checkpoint':checkpoint,
            'active_study_session':active_study,
            'recent_study_sessions':[s for s in study_sets if s['finished_at']][:3]}


class ExamCheckpoint(BaseModel):
    model_config=ConfigDict(extra='forbid')
    section:str=Field(default='',max_length=160)
    paper:str=Field(default='',max_length=300)
    q:str=Field(default='',max_length=200)
    subject_id:str=Field(default='',max_length=100)
    topic_id:str=Field(default='',max_length=160)
    subtopic_id:str=Field(default='',max_length=160)
    pool:Literal['all','scorable','practice']='scorable'
    status:Literal['all','unseen','answered','wrong','ever_wrong']='all'
    order: Literal['repeated','mixed','newest','oldest'] = 'repeated'
    seed: str = Field(default='', max_length=64, pattern=r'^[A-Za-z0-9_-]*$')
    offset:int=Field(default=0,ge=0,le=100000)

@router.post('/me/exam-checkpoint/{collection_id}')
async def save_checkpoint(collection_id:str,body:ExamCheckpoint,request:Request,user:Account):
    csrf(request)
    async with cursor() as cur:
        await cur.execute("SELECT live_version FROM collections WHERE id=%s AND visibility='public'",(collection_id,));collection=await cur.fetchone()
        if not collection:raise HTTPException(404,'Exam not found')
        if body.paper:
            await cur.execute('SELECT 1 FROM collection_papers WHERE collection_id=%s AND paper_id=%s',(collection_id,body.paper))
            if not await cur.fetchone():raise HTTPException(422,'Paper does not belong to this exam')
        if body.section:
            await cur.execute('SELECT 1 FROM collection_sections WHERE collection_id=%s AND version=%s AND path=%s',(collection_id,collection['live_version'],body.section))
            if not await cur.fetchone():raise HTTPException(422,'Section does not belong to this exam')
        await cur.execute('INSERT INTO exam_study_checkpoints(user_id,collection_id,state) VALUES(%s,%s,%s) ON CONFLICT(user_id,collection_id) DO UPDATE SET state=EXCLUDED.state,updated_at=now() RETURNING updated_at',(user,collection_id,Jsonb(body.model_dump())));row=await cur.fetchone()
    return {'saved':True,**row}


@router.get('/admin/bank/reward-diagnostics')
async def reward_diagnostics(actor:Staff,email:str|None=Query(None,max_length=254)):
    """Owner-only, read-only reconciliation. Never repairs or changes balances."""
    async with cursor() as cur:
        await require_role(cur,actor.id,roles=('owner',),lock=False)
        result=await reward_economy.diagnostics(cur)
        result['account']=None
        if email:
            await cur.execute('SELECT id,handle FROM users WHERE lower(email)=%s',(email.strip().lower(),));user=await cur.fetchone()
            if user:
                await cur.execute('SELECT id,kind,xp,points,note,rule_version,source_attempt_id,reverses_id,created_at FROM reward_ledger WHERE user_id=%s ORDER BY id DESC LIMIT 50',(user['id'],));ledger=await cur.fetchall()
                await cur.execute('SELECT action,created_at,detail FROM account_security_events WHERE user_id=%s ORDER BY id DESC LIMIT 25',(user['id'],));events=await cur.fetchall()
                result['account']={'handle':user['handle'],'ledger':ledger,'security_events':events}
        return result
