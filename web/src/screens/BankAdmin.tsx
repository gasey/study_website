import '../styles/finna-admin.css'
import {useStudyTheme} from '../lib/theme'
import {ADMIN_TAXONOMY_TABS} from '../lib/adminReviewFlow'
import AdminNavigation from '../components/AdminNavigation'
import AdminHome,{type AdminHealth} from '../components/AdminHome'
import {ADMIN_SECTIONS,adminTabHref,canOpenAdminTab,sectionForAdminTab} from '../lib/adminNavigation'
import { lazy,Suspense,useCallback,useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { clearAdminReadCache, kindLabel, reviewRequest, reviewSession, stateLabel, type ReviewPage, type ReviewSession, type TaxonomyNode } from '../lib/review'

const loadTriage=()=>import('../components/AdminQuickTriage')
const loadQuestions=()=>import('../components/ControlCentreQuestions')
const loadBanks=()=>import('../components/ControlCentreBanks')
const loadAddExam=()=>import('../components/ControlCentreAddExam')
const loadNewQuestionDrawer=()=>import('../components/ControlCentreNewQuestionDrawer')
const loadCommandPalette=()=>import('../components/AdminCommandPalette')
const loadDatabaseMap=()=>import('../components/DatabaseMap')
const loadRewardAdmin=()=>import('./Rewards').then(m=>({default:m.RewardAdmin}))
const loadAuditTimeline=()=>import('../components/AdminAuditTimeline')
const loadQuestionReports=()=>import('../components/QuestionReportsAdmin')
const loadFeedbackInbox=()=>import('../components/AdminFeedbackInbox')
const loadDeskChannel=()=>import('../components/AdminDeskChannel')
const loadModules=()=>import('../components/ControlCentreModules')
const loadContent=()=>import('../components/ControlCentreContent')
const loadCommunity=()=>import('../components/ControlCentreCommunity')
const loadLeaderboardPicker=()=>import('../components/LeaderboardPickerAdmin')
const loadAccountViewer=()=>import('../components/AccountViewer')
const loadQuality=()=>import('../components/BankQualityDashboard')
const loadAnalytics=()=>import('../components/WebsiteAnalyticsDashboard')
const loadOps=()=>import('../components/OpsDashboard')
const loadAuthoring=()=>import('../components/AuthoringConsole')
const loadConflicts=()=>import('./AnswerConflictsAdmin')
const loadIntake=()=>import('./PaperIntake')
const loadRetag=()=>import('./AdminRetagging')
const loadEditorial=()=>import('./EditorialReview')

const AdminQuickTriage=lazy(loadTriage)
const ControlCentreQuestions=lazy(loadQuestions)
const ControlCentreBanks=lazy(loadBanks)
const ControlCentreAddExam=lazy(loadAddExam)
const ControlCentreNewQuestionDrawer=lazy(loadNewQuestionDrawer)
const AdminCommandPalette=lazy(loadCommandPalette)
const DatabaseMap=lazy(loadDatabaseMap)
const RewardAdmin=lazy(loadRewardAdmin)
const AdminAuditTimeline=lazy(loadAuditTimeline)
const QuestionReportsAdmin=lazy(loadQuestionReports)
const AdminFeedbackInbox=lazy(loadFeedbackInbox)
const AdminDeskChannel=lazy(loadDeskChannel)
const ControlCentreModules=lazy(loadModules)
const CurrentAffairsAdmin=lazy(()=>import('./CurrentAffairsAdmin'))
const PaperIntake=lazy(loadIntake)
const BankQualityDashboard=lazy(loadQuality)
const WebsiteAnalyticsDashboard=lazy(loadAnalytics)
const ModuleAuditIntake=lazy(()=>import('./ModuleAuditIntake'))
const PublicationHistory=lazy(()=>import('../components/PublicationHistory'))
const PublishingDashboard=lazy(()=>import('../components/PublishingDashboard'))
const ContentAdmin=lazy(()=>import('./ContentStudio').then(m=>({default:m.ContentAdmin})))
const DiscussionAdmin=lazy(()=>import('./DiscussionAdmin'))
const CalendarAdmin=lazy(()=>import('./CalendarAdmin'))
const DeskAdmin=lazy(()=>import('./DeskAdmin'))
const AdminRetagging=lazy(loadRetag)
const AdminExamInventory=lazy(()=>import('./AdminExamInventory'))
const PdfLibrary=lazy(()=>import('./PdfLibrary'))
const AccountViewer=lazy(loadAccountViewer)
const OpsDashboard=lazy(loadOps)
const AccountPrivacy=lazy(()=>import('./AccountPrivacy'))
const ControlCentreCommunity=lazy(loadCommunity)
const AtlasStudio=lazy(()=>import('./AtlasStudio'))
// Routed in V.22 (§VIII.6): the screen existed with a live backend
// (`/api/admin/atlas/bindings`) but was imported by nothing, so the feature was
// unreachable. Giving it a section is cheaper than deleting a working tool.
const AtlasBindings=lazy(()=>import('./AtlasBindings'))
const PaperWorkbench=lazy(()=>import('./PaperWorkbench'))
const EditorialReview=lazy(loadEditorial)
const LearningCatalogAdmin=lazy(()=>import('./LearningCatalogAdmin'))
const DiscoveryAdmin=lazy(()=>import('./DiscoveryAdmin'))
const TopicTrailAdmin=lazy(()=>import('./TopicTrailAdmin'))
const LeaderboardPickerAdmin=lazy(loadLeaderboardPicker)
const McqSolverReview=lazy(()=>import('./McqSolverReview'))
const CurrentAffairsAutomation=lazy(()=>import('./CurrentAffairsAutomation'))
const AuthoringConsole=lazy(loadAuthoring)
const ControlCentreContent=lazy(loadContent)
const AnswerConflictsAdmin=lazy(loadConflicts)

const TAB_PREFETCH:Record<string,()=>Promise<unknown>>={
 triage:loadTriage,
 questions:loadQuestions,
 banks:loadBanks,
 'add-exam':loadAddExam,
 organization:loadModules,
 'guides-studio':loadContent,
 moderation:loadCommunity,
 feedback:loadFeedbackInbox,
 'desk-channel':loadDeskChannel,
 'leaderboard-picker':loadLeaderboardPicker,
 users:loadAccountViewer,
 quality:loadQuality,
 analytics:loadAnalytics,
 database:loadDatabaseMap,
 ops:loadOps,
 edit:loadAuthoring,
 conflicts:loadConflicts,
 intake:loadIntake,
 retag:loadRetag,
 editorial:loadEditorial,
 rewards:loadRewardAdmin,
 audit:loadAuditTimeline,
}
const warmedTabs=new Set<string>()
function prefetchAdminTab(tabKey:string){
 if(warmedTabs.has(tabKey))return
 const loader=TAB_PREFETCH[tabKey]
 if(!loader)return
 warmedTabs.add(tabKey)
 void loader().catch(()=>{warmedTabs.delete(tabKey)})
}
const NAV=ADMIN_SECTIONS
const INPUT='min-h-11 rounded-[6px] border border-[#CFC5B2] bg-[#FBF8F1] px-3 py-2 text-sm focus:border-ink focus:outline-none'
type Row=Record<string,unknown>
type Health=AdminHealth
interface QuestionRow {id:string;type:string;question:string;answer_source:string;status:string;source_defect:string|null;subject_id:string|null;subject_label:string|null;topic_label:string|null}
export default function BankAdmin(){
 const navigate=useNavigate()
 const [theme,setTheme]=useStudyTheme()
 // `/admin/ops` and `/admin/users` now redirect to their tab before reaching this screen
 // (§VIII.6), so the console has one addressing scheme and no pathname special cases.
 const [params,setParams]=useSearchParams();const requestedTab=params.get('tab')||'overview';const tab=ADMIN_SECTIONS.some(s=>s[0]===requestedTab)?requestedTab:'overview'
 const [session,setSession]=useState<ReviewSession|null>(null);const [health,setHealth]=useState<Health|null>(null)
 const [paletteOpen,setPaletteOpen]=useState(false);const [newMenuOpen,setNewMenuOpen]=useState(false);const [newQuestionOpen,setNewQuestionOpen]=useState(false);const [globalToast,setGlobalToast]=useState('')
 const [taxonomy,setTaxonomy]=useState<TaxonomyNode[]>([]);const [taxonomyReady,setTaxonomyReady]=useState(false);const [taxonomyError,setTaxonomyError]=useState('');const [taxonomyRetry,setTaxonomyRetry]=useState(0)
 const needsTaxonomy=ADMIN_TAXONOMY_TABS.includes(tab)||newQuestionOpen
 const [queue,setQueue]=useState<ReviewPage|null>(null);const [rows,setRows]=useState<Row[]>([]);
 const [query,setQuery]=useState('');const [search,setSearch]=useState('');const subject=params.get('review_subject')||'';const setSubject=(value:string)=>setParams(p=>{const n=new URLSearchParams(p);if(value)n.set('review_subject',value);else n.delete('review_subject');return n});const state=params.get('state')||'';const setState=(value:string)=>setParams(p=>{const n=new URLSearchParams(p);if(value)n.set('state',value);else n.delete('state');return n});const [offset,setOffset]=useState(0)
 const [loading,setLoading]=useState(true);const [error,setError]=useState('');const [refresh,setRefresh]=useState(0)
 const [holdTarget,setHoldTarget]=useState<QuestionRow|null>(null);const [holdReason,setHoldReason]=useState('')
 const [grant,setGrant]=useState({email:'',role:'reviewer',subject_id:'',reason:''});const [busy,setBusy]=useState(false)
 useEffect(()=>{let live=true;reviewSession(false).then(s=>{if(live)setSession(s)}).catch(e=>{if(live){setError(e.message==='Sign in to contribute'?'Sign in with your admin or reviewer account to continue.':e.message);setLoading(false)}});return()=>{live=false}},[])
 useEffect(()=>{
  if(!session||tab!=='overview')return
  let live=true
  const refreshStatus=()=>{if(document.visibilityState==='visible')reviewRequest<Health>('/admin/bank/summary').then(result=>{if(live)setHealth(result)}).catch(()=>{/* Keep last snapshot; manual refresh reports errors. */})}
  const timer=window.setInterval(refreshStatus,30000)
  return()=>{live=false;window.clearInterval(timer)}
 },[session,tab])
 // Keep the MFA banner honest without a background poll (§VIII.5.2 #8): re-ask when a
 // write has just been refused for a lapsed authenticator, and when the operator comes
 // back to the tab — which is exactly when the 15-minute window has usually elapsed.
 useEffect(()=>{let live=true
  const refresh=()=>{reviewSession(true).then(s=>{if(live)setSession(s)}).catch(()=>{/* keep the last known session; writes still fail closed */})}
  const onReturn=()=>{if(document.visibilityState==='visible')refresh()}
  window.addEventListener('ism-review-session-stale',refresh);document.addEventListener('visibilitychange',onReturn);window.addEventListener('focus',onReturn)
  return()=>{live=false;window.removeEventListener('ism-review-session-stale',refresh);document.removeEventListener('visibilitychange',onReturn);window.removeEventListener('focus',onReturn)}
 },[])
 useEffect(()=>{if(!session||!needsTaxonomy||taxonomyReady||!canOpenAdminTab(tab,session.grants))return;let live=true;setTaxonomyError('');reviewRequest<TaxonomyNode[]>('/review/taxonomy').then(nodes=>{if(live){setTaxonomy(nodes);setTaxonomyReady(true)}}).catch(e=>{if(live)setTaxonomyError(e.message)});return()=>{live=false}},[session,needsTaxonomy,taxonomyReady,taxonomyRetry,tab])
 useEffect(()=>{const timer=window.setTimeout(()=>{setSearch(query.trim());setOffset(0)},250);return()=>window.clearTimeout(timer)},[query])
 useEffect(()=>{if(!session)return;if(!canOpenAdminTab(tab,session.grants)){setLoading(false);setError('');return}let live=true;setLoading(true);setError('');setRows([])
  async function load(){try{
   if(tab==='triage'||tab==='reports'||tab==='feedback'||tab==='desk-channel'||tab==='users'||tab==='ops'||tab==='edit'||tab==='banks'||tab==='add-exam'||tab==='conflicts'||tab==='guides-studio'||tab==='organization'||tab==='intake'||tab==='quality'||tab==='retag'||tab==='current-affairs'||tab==='privacy'||tab==='moderation'||tab==='atlas'||tab==='atlas-bindings'||tab==='workbench'||tab==='editorial'||tab==='learning'||tab==='discovery'||tab==='topic-trail'||tab==='leaderboard-picker'||tab==='mcq-solver'||tab==='ca-automation'){/* Dedicated workflow owns loading. */}
   else if(tab==='overview'){const result=await reviewRequest<Health>('/admin/bank/summary');if(live)setHealth(result)}
   else if(tab==='exams'||tab==='pdf-library'){/* Inventory owns its requests. */}
   else if(tab==='questions'){/* The repair workspace owns its URL filters and pagination. */}
   else if(tab==='review'){const result=await reviewRequest<ReviewPage>('/review/queue?'+new URLSearchParams({...subject?{subject_id:subject}:{},...state?{state}:{}}));if(live)setQueue(result)}
   else if(tab==='modules'){/* Immutable module intake owns loading. */}
   else if(tab==='publications'){/* History owns filtering and pagination. */}
   else if(tab==='workflow'){/* Unified queue owns loading. */}
   else if(tab==='calendar'){/* Calendar owns loading. */}
   else if(tab==='desks'){/* Scoped private desk reports own loading. */}
   else if(tab==='discussions'){/* Discussion moderation owns loading. */}
   else if(tab==='content'){/* CMS owns loading. */}
   else if(tab==='rewards'){/* Rewards policy component owns loading. */}
   else if(tab==='database'){/* live map owns its request */}
   else if(tab==='taxonomy'){/* already loaded */}
   else {const path=tab==='people'?'/admin/bank/grants':tab==='publications'?'/admin/bank/publications':tab==='reports'?'/admin/bank/reports?'+new URLSearchParams({status:params.get('report_status')||'unresolved',...(params.get('report')?{report_id:params.get('report')!}:{})}):'/admin/bank/audit';const result=await reviewRequest<Row[]>(path);if(live)setRows(result)}
  }catch(e){if(live)setError((e as Error).message)}finally{if(live)setLoading(false)}}void load();return()=>{live=false}
 },[session,tab,search,subject,state,offset,refresh,params.get('report'),params.get('report_status')])
 async function retryAssessments(){const reason=window.prompt('Why should these stalled reassessments be retried? (at least 10 characters)');if(!reason)return;setBusy(true);try{await reviewRequest('/admin/bank/assessments/retry',{reason});setRefresh(n=>n+1)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function grantAccess(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{await reviewRequest('/admin/bank/grants',{...grant,subject_id:grant.subject_id||null});setGrant({...grant,email:'',reason:''});setRefresh(n=>n+1)}catch(err){setError((err as Error).message)}finally{setBusy(false)}}
 async function revoke(id:number){const reason=window.prompt('Reason for revoking this permission (at least 10 characters):');if(!reason)return;try{await reviewRequest('/admin/bank/grants/'+id+'/revoke',{reason});setRefresh(n=>n+1)}catch(e){setError((e as Error).message)}}
 async function changeHold(e:React.FormEvent){e.preventDefault();if(!holdTarget)return;setBusy(true);setError('');try{await reviewRequest('/admin/bank/questions/'+holdTarget.id+(holdTarget.status==='held'?'/release':'/hold'),{reason:holdReason});setHoldTarget(null);setHoldReason('');setRefresh(n=>n+1)}catch(err){setError((err as Error).message)}finally{setBusy(false)}}


 async function moreAudit(){if(!rows.length)return;try{const more=await reviewRequest<Row[]>('/admin/bank/audit?before='+rows[rows.length-1].id);setRows([...rows,...more])}catch(e){setError((e as Error).message)}}
 async function moreQueue(){if(!queue?.next_cursor)return;try{const result=await reviewRequest<ReviewPage>('/review/queue?'+new URLSearchParams({before:queue.next_cursor,...subject?{subject_id:subject}:{},...state?{state}:{}}));setQueue({items:[...queue.items,...result.items],next_cursor:result.next_cursor})}catch(e){setError((e as Error).message)}}
 useEffect(()=>{
  const onKey=(e:KeyboardEvent)=>{
   const target=e.target as HTMLElement|null
   const typing=target&&(/INPUT|TEXTAREA|SELECT/.test(target.tagName)||target.isContentEditable)
   if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!e.repeat){
    e.preventDefault();setNewMenuOpen(false);setNewQuestionOpen(false);setPaletteOpen(v=>!v)
   }else if(!typing&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='n'&&!e.repeat){
    e.preventDefault();setPaletteOpen(false);setNewMenuOpen(false);setNewQuestionOpen(true)
   }else if(e.key==='Escape'){
    setPaletteOpen(false);setNewMenuOpen(false);setNewQuestionOpen(false)
   }
  }
  window.addEventListener('keydown',onKey)
  return()=>window.removeEventListener('keydown',onKey)
 },[])
 useEffect(()=>{
  if(!session||tab==='overview'||!canOpenAdminTab('overview',session.grants)||health)return
  let live=true
  reviewRequest<Health>('/admin/bank/summary').then(result=>{if(live)setHealth(result)}).catch(()=>{})
  return()=>{live=false}
 },[session,health,tab])
 const handlePrefetch=useCallback((tabKey:string)=>prefetchAdminTab(tabKey),[])
 const allowed=!!session&&canOpenAdminTab(tab,session.grants)
 const owner=session?.grants.some(g=>g.role==='owner')
 const inventoryAccess=session?.grants.some(g=>g.subject_id===null&&['owner','publisher','senior','reviewer'].includes(g.role))
 const inventoryWrite=session?.grants.some(g=>g.subject_id===null&&['owner','publisher'].includes(g.role))
 const subjects=taxonomy.filter(n=>n.level==='subject')
 const activeSection=sectionForAdminTab(tab)
 const visibleSubTabs=activeSection.tabs.filter(item=>canOpenAdminTab(item.tab,session?.grants||[]))
 const activeSubTab=visibleSubTabs.find(item=>item.tab===tab)
 const pendingQueueCount=(health?.queue||[]).filter(q=>['submitted','in_review','changes_requested'].includes(q.state)).reduce((sum,q)=>sum+q.count,0)
 const navCounts={
  today:(health?.held||0)+(health?.assessments?.failed||0)+pendingQueueCount,
  questions:(health?.held||0)+(health?.defects||0),
  community:pendingQueueCount,
 }
 const quickNewItems=[
  ['__new_question__','New question (drawer)','Write a question & answer immediately · N'],
  ['edit','Authoring console','Open the keyboard-first bulk editor'],
  ['guides-studio','New concept guide','Draft a first-party subject or topic guide'],
  ['intake','Add source paper','Track and import an official exam PDF'],
  ['add-exam','Add an exam','Configure a new exam, syllabus & scoring scheme'],
  ['calendar','Publish calendar notice','Add an exam date or official notification'],
  ['desk-channel','New Desk post','Publish or schedule a Finna Desk channel post'],
  ['leaderboard-picker','Schedule event set','Preview Daily Five & Weekly Cup sets'],
 ].filter(([t])=>t==='__new_question__'||canOpenAdminTab(t,session?.grants||[]))
 return <div className="finna-admin cc-shell" data-admin-tab={tab}>
  <aside className="cc-sidebar">
   <div className="cc-brand">
    <Link to="/library" className="cc-wordmark">Finna<span>.</span></Link>
    <div className="cc-brand-sub">Control centre</div>
   </div>
   <AdminNavigation
    tab={tab}
    grants={session?.grants||[]}
    counts={navCounts}
    onOpenPalette={()=>setPaletteOpen(true)}
    onPrefetch={handlePrefetch}
    onNavigate={key=>{setParams(key==='questions'?{tab:key,answer_status:'needs-review'}:{tab:key});setOffset(0);setQuery('');setSearch('')}}
   />
   <div className="cc-owner-foot hidden lg:flex">
    <div className="cc-owner-avatar" aria-hidden="true">{owner?'Me':'St'}</div>
    <div className="min-w-0 flex-1">
     <div className="cc-owner-name">{owner?'Owner':'Staff reviewer'}</div>
     <div className="cc-owner-meta">{session?.mfa_required?'MFA verification needed':owner?'MFA active · all permissions':session?.grants.map(g=>g.role+(g.subject_id?' · '+g.subject_id:'')).join(', ')||'Sign in required'}</div>
    </div>
   </div>
  </aside>
  <div className="cc-main-col">
   <header className="cc-header">
    <div className="cc-header-row">
     <div className="cc-header-title-wrap">
      <strong className="cc-header-title">{activeSection.label}</strong>
      <span className="cc-header-crumb">{activeSubTab&&visibleSubTabs.length>1?`${activeSubTab.label} · `:''}{NAV.find(([key])=>key===tab)?.[4]||activeSection.description}</span>
     </div>
     <div className="cc-header-actions">
      <button type="button" className="cc-ghost-btn" onClick={()=>setTheme(theme==='night'?'paper':'night')}>{theme==='night'?'Warm Paper':'Night'}</button>
      <Link to="/library" className="cc-ghost-btn">View site →</Link>
      {quickNewItems.length>0&&(
       <div className="relative">
        <button type="button" aria-expanded={newMenuOpen} onClick={()=>setNewMenuOpen(v=>!v)} className="cc-new-btn">
         + New <kbd>N</kbd>
        </button>
        {newMenuOpen&&(
         <div className="cc-new-menu" role="menu">
          {quickNewItems.map(([targetTab,label,detail])=>(
           <button key={targetTab} type="button" role="menuitem" className="cc-new-menu-item" onClick={()=>{setNewMenuOpen(false);if(targetTab==='__new_question__')setNewQuestionOpen(true);else navigate(adminTabHref(targetTab))}}>
            <strong>{label}</strong>
            <span>{detail}</span>
           </button>
          ))}
         </div>
        )}
       </div>
      )}
     </div>
    </div>
    {visibleSubTabs.length>1&&(
     <div role="tablist" aria-label={`${activeSection.label} tools`} className="cc-subtabs">
      {visibleSubTabs.map(item=>{
       const isCurrent=item.tab===tab
       return (
        <Link
         key={item.tab}
         role="tab"
         aria-selected={isCurrent}
         to={adminTabHref(item.tab)}
         onPointerEnter={()=>handlePrefetch(item.tab)}
         onFocus={()=>handlePrefetch(item.tab)}
         className={`cc-subtab${isCurrent?' is-active':''}`}
        >
         {item.label}
        </Link>
       )
      })}
     </div>
    )}
   </header>
   <main className={`finna-admin-content cc-main w-full min-w-0${['triage','questions','organization','guides-studio','moderation'].includes(tab)?' cc-main-bleed':''}`}><h1 className="sr-only">{NAV.find(([key])=>key===tab)?.[1]||'Today'}</h1>
 {allowed&&tab==='triage'&&<Suspense fallback={<p className="p-6 text-sm text-muted">Loading Quick Review…</p>}><AdminQuickTriage/></Suspense>}
 {inventoryAccess&&tab==='organization'&&<Suspense fallback={<p className="p-6">Loading modules and schemes…</p>}><ControlCentreModules canWrite={!!inventoryWrite&&!session?.mfa_required}/></Suspense>}
 {allowed&&tab==='users'&&<Suspense fallback={<p>Loading account viewer…</p>}><AccountViewer/></Suspense>}
 {allowed&&tab==='ops'&&<Suspense fallback={<p>Loading operations…</p>}><OpsDashboard/></Suspense>}
 {allowed&&tab==='analytics'&&<Suspense fallback={<p>Loading website analytics…</p>}><WebsiteAnalyticsDashboard/></Suspense>}
 {allowed&&tab==='current-affairs'&&<Suspense fallback={<p>Loading dated context…</p>}><CurrentAffairsAdmin/></Suspense>}
 {allowed&&needsTaxonomy&&!taxonomyReady&&<div className="mt-3 text-sm text-secondary">{taxonomyError?<p role="alert">Editing subjects could not load: {taxonomyError} <button onClick={()=>setTaxonomyRetry(n=>n+1)} className="min-h-11 text-link underline">Retry subjects</button></p>:<p role="status">Loading subject and topic choices…</p>}</div>}
 {allowed&&session&&tab==='quality'&&<Suspense fallback={<p>Loading review dashboard…</p>}><BankQualityDashboard taxonomy={taxonomy}/></Suspense>}
 {inventoryAccess&&tab==='intake'&&<Suspense fallback={<p>Loading paper intake…</p>}><PaperIntake canWrite={!!inventoryWrite}/></Suspense>}
 {inventoryAccess&&tab==='pdf-library'&&<Suspense fallback={<p>Loading PDF Library…</p>}><PdfLibrary canWrite={!!inventoryWrite}/></Suspense>}
 {session?.mfa_required&&<div role="status" className="mt-4 rounded-[8px] border border-attention bg-attention-soft p-4 text-sm">Authenticator verification is required before staff changes, and it lapses 15 minutes after you verify — saves will be refused until you verify again. <Link to="/account/security" className="font-semibold text-link underline">Open Account security →</Link></div>}
 {error&&<div role="alert" className="mt-4 rounded-[8px] border border-mypick bg-mypick-soft p-4 text-sm text-mypick">{error} <Link to={'/login?next='+encodeURIComponent('/admin/bank'+(params.toString()?'?'+params.toString():''))} className="underline">Sign in</Link> <button onClick={()=>setRefresh(n=>n+1)} className="ml-3 underline">Retry</button></div>}
 {session&&session.grants.length===0&&<p className="mt-5 rounded-panel border border-hairline bg-card p-5">Your account has no admin or reviewer grant. You can still <Link to="/create/submissions" className="text-link underline">contribute improvements</Link>.</p>}
 {loading&&<p className="mt-6 text-sm text-muted">Loading workspace…</p>}
 {allowed&&!loading&&!error&&tab==='overview'&&health&&<AdminHome health={health} grants={session?.grants||[]} busy={busy} onRetry={retryAssessments} onRefresh={()=>{clearAdminReadCache();setRefresh(n=>n+1)}}/>}
 {session&&session.grants.length>0&&!allowed&&<p role="alert" className="mt-5 rounded-[12px] border border-hairline bg-card p-5 text-sm">This section needs an additional permission. <Link to="/admin/bank" className="text-link underline">Return to admin home →</Link></p>}
 {holdTarget&&tab==='questions'&&<form onSubmit={changeHold} className="mt-5 rounded-[8px] border border-mypick bg-card p-5"><h2 className="font-display text-lg">{holdTarget.status==='held'?'Release scoring hold':'Hold question from scoring'}</h2><p className="mt-2 text-sm">{holdTarget.question}</p><label className="mt-3 block text-sm">Reason<textarea required minLength={10} maxLength={2000} value={holdReason} onChange={e=>setHoldReason(e.target.value)} className={INPUT+' mt-2 w-full'}/></label><div className="mt-3 flex gap-3"><button disabled={busy} className="min-h-11 rounded-pill bg-ink px-4 text-sm text-paper">Record decision</button><button type="button" onClick={()=>setHoldTarget(null)} className="min-h-11 px-4 text-sm underline">Cancel</button></div></form>}
 {allowed&&tab==='review'&&<div className="mt-5 flex flex-wrap gap-2"><select value={subject} onChange={e=>{setSubject(e.target.value);setOffset(0)}} aria-label="Subject scope" disabled={!taxonomyReady} className={INPUT}><option value="">All permitted subjects</option>{subject&&!subjects.some(n=>n.id===subject)&&<option value={subject}>{subject}</option>}{subjects.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select>{tab==='review'&&<select value={state} onChange={e=>setState(e.target.value)} aria-label="Review state" className={INPUT}><option value="">All review states</option>{['submitted','in_review','changes_requested','accepted','publishing','publication_failed','published','rejected'].map(s=><option value={s} key={s}>{stateLabel(s)}</option>)}</select>}</div>}
 {owner&&tab==='calendar'&&<Suspense fallback={<p>Loading calendar editor…</p>}><CalendarAdmin/></Suspense>}
 {allowed&&tab==='edit'&&<Suspense fallback={<p>Loading authoring console…</p>}><AuthoringConsole taxonomy={taxonomy}/></Suspense>}
 {allowed&&tab==='conflicts'&&<Suspense fallback={<p>Loading answer conflicts…</p>}><AnswerConflictsAdmin isOwner={!!owner}/></Suspense>}
 {owner&&tab==='guides-studio'&&<Suspense fallback={<p className="p-6">Loading content workspace…</p>}><ControlCentreContent/></Suspense>}
 {owner&&tab==='desks'&&<Suspense fallback={<p>Loading desk reports…</p>}><DeskAdmin/></Suspense>}
 {owner&&tab==='discussions'&&<Suspense fallback={<p>Loading discussion moderation…</p>}><DiscussionAdmin/></Suspense>}
 {owner&&tab==='privacy'&&<Suspense fallback={<p>Loading privacy requests…</p>}><AccountPrivacy admin/></Suspense>}
 {owner&&tab==='moderation'&&<Suspense fallback={<p className="p-6">Loading community moderation…</p>}><ControlCentreCommunity/></Suspense>}
 {owner&&tab==='atlas'&&<Suspense fallback={<p>Loading Atlas studio…</p>}><AtlasStudio/></Suspense>}
 {owner&&tab==='atlas-bindings'&&<Suspense fallback={<p>Loading Atlas topic bindings…</p>}><AtlasBindings/></Suspense>}
 {owner&&tab==='workbench'&&<Suspense fallback={<p>Loading paper workbench…</p>}><PaperWorkbench/></Suspense>}
 {allowed&&tab==='editorial'&&<Suspense fallback={<p>Loading editorial review…</p>}><EditorialReview/></Suspense>}
 {owner&&tab==='learning'&&<Suspense fallback={<p>Loading learning catalog…</p>}><LearningCatalogAdmin/></Suspense>}
 {owner&&tab==='discovery'&&<Suspense fallback={<p>Loading discovery…</p>}><DiscoveryAdmin/></Suspense>}
 {owner&&tab==='topic-trail'&&<Suspense fallback={<p>Loading Topic Trail admin…</p>}><TopicTrailAdmin/></Suspense>}
 {owner&&tab==='leaderboard-picker'&&<Suspense fallback={<p>Loading leaderboard picker…</p>}><LeaderboardPickerAdmin/></Suspense>}
 {owner&&tab==='mcq-solver'&&<Suspense fallback={<p>Loading MCQ solver review…</p>}><McqSolverReview/></Suspense>}
 {owner&&tab==='ca-automation'&&<Suspense fallback={<p>Loading current affairs automation…</p>}><CurrentAffairsAutomation/></Suspense>}
 {inventoryAccess&&taxonomyReady&&tab==='retag'&&<Suspense fallback={<p>Loading learning tag review…</p>}><AdminRetagging nodes={taxonomy} canWrite={!!inventoryWrite} needsMfa={!!session?.mfa_required}/></Suspense>}
 {session&&session.grants.length>0&&tab==='questions'&&<Suspense fallback={<p className="p-6 text-sm text-muted">Loading questions workspace…</p>}><ControlCentreQuestions key={refresh} taxonomy={taxonomy} taxonomyReady={taxonomyReady} grants={session.grants} mfaRequired={!!session?.mfa_required} onHold={q=>{setHoldTarget(q);setHoldReason('')}}/></Suspense>}
 {allowed&&tab==='banks'&&<Suspense fallback={<p className="p-6 text-sm text-muted">Loading banks…</p>}><ControlCentreBanks health={health}/></Suspense>}
 {owner&&tab==='add-exam'&&<Suspense fallback={<p className="p-6 text-sm text-muted">Loading exam wizard…</p>}><ControlCentreAddExam/></Suspense>}
 {allowed&&!loading&&!error&&tab==='review'&&<><div className="mt-4 grid gap-2">{queue?.items.map(c=><Link key={c.id} to={'/contributions/'+c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-hairline bg-card p-4"><div><div className="font-mono text-xs uppercase text-muted">{kindLabel(c.kind)} · {c.subject_id} · {c.author}</div><h2 className="mt-1 font-display text-lg">{c.title}</h2></div><span className="rounded-pill bg-paper px-3 py-1.5 text-xs capitalize">{stateLabel(c.state)}</span></Link>)}{queue?.items.length===0&&<p className="rounded-panel border border-hairline bg-card p-6 text-secondary">No items match your permissions and filters.</p>}</div>{queue?.next_cursor&&<button onClick={moreQueue} className={INPUT+' mt-4'}>Load more</button>}</>}
 {allowed&&tab==='reports'&&<Suspense fallback={<p className="mt-5">Loading reports workspace…</p>}><QuestionReportsAdmin/></Suspense>}
 {allowed&&tab==='feedback'&&<Suspense fallback={<p className="mt-5">Loading feedback inbox…</p>}><AdminFeedbackInbox/></Suspense>}
 {allowed&&tab==='desk-channel'&&<Suspense fallback={<p className="mt-5">Loading Desk channel manager…</p>}><AdminDeskChannel/></Suspense>}
 {owner&&tab==='modules'&&<Suspense fallback={<p className="mt-4 text-muted">Loading module verification…</p>}><ModuleAuditIntake/></Suspense>}
 {owner&&tab==='workflow'&&<Suspense fallback={<p className="mt-4 text-muted">Loading publishing dashboard…</p>}><PublishingDashboard/></Suspense>}
 {owner&&tab==='content'&&<Suspense fallback={<p className="mt-4 text-muted">Loading content CMS…</p>}><ContentAdmin/></Suspense>}
 {owner&&tab==='rewards'&&<Suspense fallback={<p className="mt-4 text-muted">Loading plans and rewards…</p>}><RewardAdmin/></Suspense>}
 {allowed&&!loading&&!error&&tab==='database'&&<Suspense fallback={<p className="p-6 text-sm text-muted">Loading data model…</p>}><DatabaseMap/></Suspense>}
 {allowed&&!loading&&!error&&tab==='taxonomy'&&taxonomyReady &&<div className="mt-5 rounded-[8px] border border-hairline bg-card p-5"><p className="mb-4 text-sm text-secondary">These IDs and hierarchy come from the registered taxonomy. Change a question’s classification in its editor; taxonomy structure changes are versioned in the bank registry.</p>{taxonomy.map(n=><div key={n.id} className="border-b border-hairline py-2 text-sm" style={{paddingLeft:n.level==='subject'?0:n.level==='topic'?20:40}}><strong className={n.level==='subject'?'font-semibold':'font-normal'}>{n.label}</strong><span className="ml-3 font-mono text-xs text-muted">{n.id} · {n.version}</span></div>)}</div>}
 {allowed&&!loading&&!error&&tab==='people'&&taxonomyReady&&<><form onSubmit={grantAccess} className="mt-5 grid gap-3 rounded-[8px] border border-hairline bg-card p-5 sm:grid-cols-2"><h2 className="font-display text-lg sm:col-span-2">Grant an account permission</h2><input type="email" required aria-label="Account email" placeholder="Existing account email" value={grant.email} onChange={e=>setGrant(g=>({...g,email:e.target.value}))} className={INPUT}/><select value={grant.role} aria-label="Permission role" onChange={e=>setGrant(g=>({...g,role:e.target.value}))} className={INPUT}>{['reviewer','senior','publisher','owner'].map(role=><option key={role}>{role}</option>)}</select><select aria-label="Permission subject scope" value={grant.subject_id} onChange={e=>setGrant(g=>({...g,subject_id:e.target.value}))} className={INPUT}><option value="">All subjects</option>{subjects.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select><input minLength={10} required placeholder="Reason for this grant" aria-label="Grant reason" value={grant.reason} onChange={e=>setGrant(g=>({...g,reason:e.target.value}))} className={INPUT}/><button disabled={busy} className="min-h-11 rounded-pill bg-ink px-5 text-sm font-semibold text-paper sm:justify-self-start">Grant permission</button></form><div className="mt-4 grid gap-2">{rows.map(r=><div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-hairline bg-card p-4 text-sm"><div><strong>{String(r.email)}</strong><p className="mt-1 text-secondary">{String(r.role)} · {String(r.subject_id||'all subjects')} · {r.revoked_at?'revoked':'active'}</p></div>{!r.revoked_at&&<button onClick={()=>revoke(Number(r.id))} className="min-h-11 px-3 text-mypick underline">Revoke</button>}</div>)}</div></>}
 {allowed&&tab==='publications'&&<Suspense fallback={<p className="mt-5 text-muted">Loading publication history…</p>}><PublicationHistory/></Suspense>}
 {inventoryAccess&&tab==='exams'&&<Suspense fallback={<p className="mt-4 text-muted">Loading exam inventory…</p>}><AdminExamInventory canManage={inventoryWrite}/></Suspense>}
 {allowed&&!loading&&!error&&tab==='audit'&&<Suspense fallback={<p className="mt-4 text-muted">Loading audit timeline…</p>}><AdminAuditTimeline rows={rows.map(r=>({id:String(r.id),action:r.action,actor_id:r.actor_id,created_at:r.created_at,detail:r.detail}))} onMore={rows.length>=50?moreAudit:undefined}/></Suspense>}
 </main></div>
 {paletteOpen&&<Suspense fallback={null}><AdminCommandPalette open={paletteOpen} grants={session?.grants||[]} onClose={()=>setPaletteOpen(false)}/></Suspense>}
 {newQuestionOpen&&<Suspense fallback={null}><ControlCentreNewQuestionDrawer open={newQuestionOpen} taxonomy={taxonomy} onClose={()=>setNewQuestionOpen(false)} onCreated={msg=>{setGlobalToast(msg);window.setTimeout(()=>setGlobalToast(''),6000)}}/></Suspense>}
 {globalToast&&<div role="status" className="cc-toast"><span>{globalToast}</span></div>}
 </div>
}
