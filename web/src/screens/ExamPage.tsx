import '../styles/exam-experience.css'
import '../styles/flagship-modules.css'
import ExamOverview from '../components/ExamOverview'
import {readQuestionOrder} from '../lib/questionBrowse'
import ReviewModuleLink from '../components/ReviewModuleLink'
import {paperOrder,paperLayout,sortArchivePapers} from '../lib/paperArchive'
import {groupBOverviewDestination} from '../lib/groupBStudy'
import {GROUP_B_MODULE_TITLES,effectiveContentScope,findExamGroup,isGroupB,studyAreaForScope} from '../lib/groupBPreparation'
import '../styles/flagship-modules.css'
import { MasonryCheckboxFilter } from '../components/flagship/MasonryCheckboxFilter'
import {groupSourceBooklets,representativeBooklet} from '../lib/sourceBooklets'
import { groupMcsBooklets } from '../lib/mcsBooklets'
import { groupUdcBooklets } from '../lib/udcBooklets'
import Pagination from '../components/Pagination'
import {pageNumber,scrollToResults} from '../lib/pagination'
import '../styles/legacy-udc-ldc.css'
import '../styles/legacy-combined-prelims.css'
import '../styles/legacy-learning-dashboard.css'
import '../styles/finna-exam.css'
import { lazy,Suspense,useEffect, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import { getCollection, getCollectionHeader, getExamStudyTopics, getProgress, getExamBookmarks, isLaterExamCollection, isSubjectModule, prefetchQuestionPage, removeExamBookmark, resolveModuleCollectionId, saveExamBookmark, type CollectionDetail, type CollectionHeader, type ExamStudyTopics, type ListParams } from '../lib/api'
import { addLocalTrackedExam, removeLocalTrackedExam } from '../lib/trackedExams'
import UdcCommandHub from '../components/flagship/UdcCommandHub'
import LdcCommandHub from '../components/flagship/LdcCommandHub'
import PrelimsCommandHub from '../components/flagship/PrelimsCommandHub'
import GroupBCommandHub from '../components/flagship/GroupBCommandHub'
const ExamJourney=lazy(()=>import('../components/ExamJourney'))
const UdcStudySessions=lazy(()=>import('../components/UdcStudySessions'))
const ExamStudySections=lazy(()=>import('../components/ExamStudySections'))
const MasteryMap=lazy(()=>import('../components/MasteryMap'))
const QuestionDiscovery=lazy(()=>import('../components/QuestionDiscovery'))
const ExamPaperList=lazy(()=>import('../components/ExamPaperList'))
const GroupBPreparation=lazy(()=>import('../components/GroupBPreparation'))
const ExamPaperCard=lazy(()=>import('../components/ExamPaperCard'))
const McsBookletGroup=lazy(()=>import('../components/McsBookletGroup'))
const UdcSubjects=lazy(()=>import('../components/UdcSubjects'))
const MaterialDiscovery=lazy(()=>import('../components/MaterialDiscovery'))
const ModuleQuestionBrowser=lazy(()=>import('./ModuleStudy').then(m=>({default:m.ModuleQuestionBrowser})))
const ModuleProgressPanel=lazy(()=>import('./ModuleStudy').then(m=>({default:m.ModuleProgressPanel})))
const ExamPractice=lazy(()=>import('./ExamPractice'))

/** One exam's landing page — the prototype's `module` screen, line 1700.
 *  See docs/DESIGN-FIDELITY.md: "module" is the old name, and the
 *  prototype's `exam` screen is the timed paper, not this. */
const SUBJECT_BOOK_MAP: Record<string, { subjectId?: string; topicId?: string }> = {
  'subject-english': { subjectId: 'english' },
  'subject-gk-gs': { subjectId: 'gk-gs' },
  'subject-mathematics': { subjectId: 'mathematics' },
  'subject-reasoning': { subjectId: 'reasoning-and-aptitude' },
  'subject-mizo': { subjectId: 'mizo' },
  'subject-current-affairs': { topicId: 'gk-gs:current-affairs' },
}

const SUBJECT_EXAM_FILTERS = [
  { id: '', label: 'All exams' },
  { id: 'udc', label: 'UDC' },
  { id: 'combined-prelims', label: 'MCS Prelims' },
  { id: 'assistant', label: 'Assistant Grade' },
  { id: 'ldc', label: 'LDC' },
  { id: 'group-b-non-gazetted', label: 'Group B · Non-Gazetted' },
  { id: 'group-b-gazetted', label: 'Group B · Gazetted' },
  { id: 'mes', label: 'MES' },
  { id: 'junior-engineer', label: 'Junior Engineer' },
  { id: 'mcs-main', label: 'MCS Mains' },
] as const

export default function ExamPage({ isSubjectRoute = false }: { isSubjectRoute?: boolean } = {}) {
  const { id: rawId = '' } = useParams()
  const id = resolveModuleCollectionId(rawId, isSubjectRoute)
  const [metadata, setC] = useState<CollectionDetail | null>(null)
  const [header,setHeader]=useState<CollectionHeader|null>(null)
  const [headerError,setHeaderError]=useState('')
  const [retry,setRetry]=useState(0)
  const ready=metadata?.id===id?metadata:null
  const head=header?.id===id?header:null
  const rawCollection:CollectionDetail|null=ready||(head?{...head,sections:0,questions:0,scorable:0,practice_count:0,answerable_count:0,needs_review:0,unsolved:0,section_list:[],paper_list:[]}:null)
  const c=rawCollection?{...rawCollection,title:GROUP_B_MODULE_TITLES[id]||rawCollection.title}:null
  const location=useLocation()
  const [error, setError] = useState<string | null>(null)
  const [answeredCount, setAnsweredCount] = useState<number | null>(null)
  const [flagshipTopics, setFlagshipTopics] = useState<ExamStudyTopics | null>(null)
  const [bookmarked, setBookmarked] = useState(false)
  const [bookmarkBusy, setBookmarkBusy] = useState(false)
  const [bookmarkError,setBookmarkError]=useState('')
  const [searchParams, setSearchParams] = useSearchParams()
  const isFlagshipHub =
    id === 'udc' ||
    id === 'ldc' ||
    id === 'combined-prelims' ||
    id === 'group-b-non-gazetted' ||
    id === 'group-b-gazetted'
  const hasBrowseQuery = Boolean(
    searchParams.get('subject_id') ||
    searchParams.get('topic_id') ||
    searchParams.get('subtopic_id') ||
    searchParams.get('paper') ||
    searchParams.get('q') ||
    searchParams.get('pool') ||
    searchParams.get('status') ||
    searchParams.get('answer_status') ||
    searchParams.get('section') ||
    searchParams.get('year') ||
    searchParams.get('session') ||
    searchParams.get('exam_group') ||
    searchParams.get('content_scope')
  )
  const rawView = searchParams.get('view')
  const defaultView = isFlagshipHub && !hasBrowseQuery ? 'overview' : 'browse'
  const view: 'overview' | 'topics' | 'papers' | 'browse' | 'practice' | 'progress' | 'exams' =
    rawView === 'overview' || rawView === 'home'
      ? 'overview'
      : rawView === 'topics' || rawView === 'papers' || rawView === 'browse' || rawView === 'practice' || rawView === 'progress' || (rawView==='exams'&&isGroupB(id))
        ? rawView
        : defaultView



  useEffect(() => {
    setC(previous=>previous?.id===id?previous:null)
    setHeader(previous=>previous?.id===id?previous:null);setHeaderError('')
    setError(null)
    let live=true
    // Begin the first question request alongside the collection metadata.
    // The browser reuses this in-flight result when the question panel mounts.
    const params=new URLSearchParams(window.location.search)
    const initialHasBrowseQuery=Boolean(params.get('subject_id')||params.get('topic_id')||params.get('subtopic_id')||params.get('paper')||params.get('q')||params.get('pool')||params.get('status')||params.get('answer_status')||params.get('section')||params.get('year')||params.get('session')||params.get('exam_group')||params.get('content_scope'))
    const initialView=params.get('view') || ((id==='udc'||id==='ldc'||id==='combined-prelims'||id==='group-b-non-gazetted'||id==='group-b-gazetted')&&!initialHasBrowseQuery ? 'overview' : 'browse')
    const initialStatus=params.get('status')||(initialView==='practice'?'unseen':'all')
    if(initialView==='browse'&&initialStatus==='all'&&(!isGroupB(id)||!params.has('exam_group'))&&(readQuestionOrder(params.get('order'))==='repeated'||params.has('seed'))&&(params.get('q')||'').length!==1){
      const pool=params.get('pool')
      const answerStatus=params.get('answer_status')
      const request:ListParams={order:readQuestionOrder(params.get('order')),seed:params.get('seed')||undefined,collection_id:id,section_path:params.get('section')||undefined,paper_id:params.get('paper')||undefined,subject_id:params.get('subject_id')||undefined,topic_id:params.get('topic_id')||undefined,subtopic_id:params.get('subtopic_id')||undefined,q:params.get('q')||undefined,pool:pool==='all'||pool==='scorable'||pool==='practice'?pool:'all',limit:25,offset:Math.floor(Math.max(0,Math.min(100000,Number(params.get('offset'))||0)))}
      if(isGroupB(id))request.study_area=studyAreaForScope(effectiveContentScope(id,params),params.get('paper')||undefined)
      if(answerStatus==='official'||answerStatus==='verified'||answerStatus==='needs-review'||answerStatus==='unsolved'||answerStatus==='written')request.answer_status=answerStatus
      prefetchQuestionPage(request)
    }
    getCollectionHeader(id).then(value=>{if(live)setHeader(value)}).catch(e=>{if(live)setHeaderError(e.message)})
    getCollection(id).then(c=>{if(live)setC(c)}).catch((e) => {if(live)setError(e.message)})
    getProgress(id).then((p) => {if(live)setAnsweredCount(p.answered)}).catch(() => {if(live)setAnsweredCount(null)})
    getExamBookmarks().then((saved) => {if(live)setBookmarked(saved.collection_ids.includes(id))}).catch(() => {if(live)setBookmarked(false)})
    if (
      id === 'udc' ||
      id === 'ldc' ||
      id === 'combined-prelims' ||
      id === 'group-b-non-gazetted' ||
      id === 'group-b-gazetted'
    ) {
      setFlagshipTopics(null)
      getExamStudyTopics(id, isGroupB(id) ? 'common' : undefined)
        .then((t) => {
          if (live) setFlagshipTopics(t)
        })
        .catch(() => {})
    }
    return()=>{live=false}
  }, [id,retry])

  async function toggleBookmark() {
    if (!c || bookmarkBusy) return
    const wasBookmarked = bookmarked
    setBookmarked(!wasBookmarked)
    setBookmarkBusy(true)
    setBookmarkError('')
    try {
      if (wasBookmarked) {
        await removeExamBookmark(c.id)
        if (c.kind === 'exam') removeLocalTrackedExam(c.id)
      } else {
        await saveExamBookmark(c.id)
        if (c.kind === 'exam') addLocalTrackedExam(c.id)
      }
    } catch(e) {
      setBookmarkError((e as Error).message)
      setBookmarked(wasBookmarked)
    } finally { setBookmarkBusy(false) }
  }

  const groupBDestination=groupBOverviewDestination(id,searchParams)
  if(groupBDestination)return <Navigate to={groupBDestination} replace/>

  if (!c && (error||headerError)) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-10">
        <div className="rounded-[14px] border border-mypick bg-mypick-soft p-5 text-mypick">
          <span className="font-mono text-xs uppercase tracking-[0.06em]">Error</span>
          <p className="mt-1">{error||headerError}</p><button type="button" onClick={()=>setRetry(n=>n+1)} className="mt-3 min-h-11 underline">Retry exam details</button>
        </div>
        <Link to="/exams" className="label mt-4 inline-block underline">← Exams</Link>
      </div>
    )
  }
  if (!c) return <main aria-busy="true" className="mx-auto max-w-shell px-6 py-10"><p role="status" className="label">Opening exam…</p><div aria-hidden="true" className="mt-4 h-40 animate-pulse rounded-xl bg-exams-soft"/></main>

  const ldeReadOnly = isLaterExamCollection(c)

  const general = c.section_list.filter((s) => s.path.startsWith('general/'))
  const technical = c.section_list.filter((s) => s.path.startsWith('technical/'))
  const subjects = c.section_list.filter((s) => s.path.startsWith('subject/'))
  const paperQuery=searchParams.get('paper_q')||''
  const paperYear=searchParams.get('paper_year')||''
  const archiveOrder=paperOrder(searchParams.get('paper_sort'))
  const archiveList=paperLayout(searchParams.get('paper_layout'))==='list'
  const tokens=paperQuery.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const mcsSection=c.id==='combined-prelims'?searchParams.get('section'):null
  const groupBSelected=isGroupB(c.id)&&searchParams.get('exam_group')?findExamGroup(c.paper_list,searchParams.get('exam_group')!):undefined
  const filteredPapers=sortArchivePapers(c.paper_list.filter(p=>(!groupBSelected||groupBSelected.papers.some(selected=>selected.id===p.id))&&(!mcsSection||!['gs','aptitude'].includes(mcsSection)||p.section_path===mcsSection)&&(!paperYear||String(p.year)===paperYear)&&tokens.every(token=>`${p.paper_label||''} ${p.title} ${p.exam||''} ${p.subject||''} ${p.paper_number||''} ${p.year||''} ${p.id.split('/').pop()}`.toLowerCase().includes(token))),archiveOrder)
  const focusedUdc = c.id === 'udc'
  const legacySavedSession = searchParams.has('session')
  const groupedPapers = !archiveList
  const udcPreview = focusedUdc && view === 'overview' && !paperQuery && !paperYear && !searchParams.has('paper_page') && !searchParams.has('paper_sort') && !searchParams.has('paper_layout')
  const pageSize=udcPreview?3:archiveList?25:9
  const paperPositions=new Map(filteredPapers.map((p,index)=>[p.id,index]))
  const bookletGroups=(c.id==='combined-prelims'?groupMcsBooklets(filteredPapers):focusedUdc?groupUdcBooklets(filteredPapers):groupSourceBooklets(filteredPapers)).sort((a,b)=>Math.min(...a.papers.map(p=>paperPositions.get(p.id)!))-Math.min(...b.papers.map(p=>paperPositions.get(p.id)!)))
  const paperResultCount=bookletGroups.length
  const paperPages=Math.max(1,Math.ceil(paperResultCount/pageSize))
  const paperPage=Math.min(pageNumber(searchParams.get('paper_page')),paperPages)
  const visiblePapers=bookletGroups.slice((paperPage-1)*pageSize,paperPage*pageSize).map(representativeBooklet)
  const visibleBookletGroups=bookletGroups.slice((paperPage-1)*pageSize,paperPage*pageSize)
  function paperFilter(key:string,value:string){setSearchParams(previous=>{const next=new URLSearchParams(previous);if(value)next.set(key,value);else next.delete(key);if(key!=='paper_page')next.delete('paper_page');return next},{replace:key!=='paper_page'});if(key==='paper_page')requestAnimationFrame(()=>scrollToResults('past-paper-results'))}
  const isSubject = isSubjectRoute || isSubjectModule(c)
  const combined = c.id === 'combined-prelims'
  const groupB=isGroupB(c.id)
  const groupBSourcePapers=groupBSelected?.papers.map(p=>p.id)
  const groupBScope=effectiveContentScope(c.id,searchParams)
  const groupBArea=groupB?studyAreaForScope(groupBScope,searchParams.get('paper')||undefined):undefined
  const navTabs = isSubject
    ? ([['browse','Questions'],['topics','Syllabus'],['progress','Progress']] as const)
    : groupB
      ? ([['overview','Hub'],['browse','Questions'],['topics','Syllabus'],['exams','Posts'],['papers','Papers']] as const)
      : isFlagshipHub
        ? ([['overview','Hub'],['browse','Questions'],['topics','Syllabus'],['papers','Papers'],['progress','Progress']] as const)
        : ([['browse','Questions'],['topics','Syllabus'],['papers','Papers'],['progress','Progress'],['overview','Overview']] as const)
  const activeTabKey = view === 'practice' ? 'browse' : view
  const viewNavigation = <>
      <nav aria-label={`${c.title} module views`} className="module-view-nav">
        {navTabs.map(([key,label]) =>
          <Link key={key} to={{search:(()=>{const next=new URLSearchParams(searchParams);next.set('view',key);if(key!==view){next.delete('offset');if(groupB&&key==='topics')next.delete('exam_group');if(key==='overview'){for(const k of ['paper','section','subject_id','topic_id','subtopic_id','q','pool','order','seed','status','answer_status','year','fresh','exam_group','content_scope'])next.delete(k)}}next.delete('session');next.delete('practice_mode');return '?'+next.toString()})(),hash:''}} aria-current={activeTabKey===key?'page':undefined}
            className={`${combined ? (activeTabKey===key ? 'is-active' : '') : `udc-tab ${activeTabKey===key ? 'is-active' : ''}`} inline-flex min-h-11 items-center whitespace-nowrap px-4 py-3 text-sm font-semibold`}>{label}</Link>)
        }

      </nav>


  </>

  const existingViews = (
    <div className="exam-module-content">
      {ldeReadOnly&&<div className="mt-4 rounded-[12px] border border-hairline bg-card p-4 text-sm text-secondary">LDE papers are listed here for browsing and reading. Written questions are displayed without auto-scoring, and LDE stays outside timed mocks.</div>}
      {combined&&(view==='browse'||view==='practice'||view==='papers')&&<div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline bg-card px-3.5 py-2.5 shadow-sm" role="navigation" aria-label="MCS preliminary paper filter">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['', 'Both Papers'],
            ['gs', 'Paper I · GS (Merit)'],
            ['aptitude', 'Paper II · CSAT (33% Gate)'],
          ] as const).map(([role, label]) => {
            const active = (mcsSection || '') === role
            const next = new URLSearchParams(searchParams)
            if (role) next.set('section', role)
            else next.delete('section')
            next.delete('offset')
            return (
              <Link
                key={role || 'both'}
                to={{ search: '?' + next.toString() }}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-semibold transition ${
                  active
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-paper text-ink hover:border-ink'
                }`}
              >
                {label}
              </Link>
            )
          })}
        </div>
        <Link
          to={
            mcsSection === 'aptitude'
              ? '/exams/combined-prelims/mock?section=aptitude&count=100&minutes=120&neg=0.33'
              : '/exams/combined-prelims/mock?section=gs&count=100&minutes=120&neg=0.33'
          }
          className="inline-flex min-h-8 items-center rounded-full bg-exams-soft px-3 text-xs font-bold text-exams-dark hover:underline"
        >
          {mcsSection === 'aptitude' ? 'Paper II CSAT Mock (80 Qs) →' : 'Paper I GS Mock (100 Qs) →'}
        </Link>
      </div>}

      {view==='overview'&&!focusedUdc&&['ldc','assistant'].includes(c.id)&&<section aria-label="Clerical exam study" className="mt-4 rounded-[12px] border border-hairline bg-card p-4">
        <nav aria-label="Choose clerical exam" className="flex flex-wrap gap-2">{[['udc','UDC'],['ldc','LDC'],['assistant','Assistant Grade']].map(([exam,label])=><Link key={exam} to={`/exams/${exam}`} aria-current={c.id===exam?'page':undefined} className={'inline-flex min-h-11 items-center rounded-pill border px-4 text-sm font-semibold '+(c.id===exam?'border-ink bg-ink text-paper':'border-hairline')}>{label}</Link>)}</nav>
        <p className="mt-3 text-sm leading-relaxed text-secondary">Study shared subjects with questions from {c.title} papers. General Knowledge, English and other subjects are grouped for revision; each source paper keeps its printed sections and test rules.</p>
        <div className="mt-3 flex flex-wrap gap-2"><Link to={`/exams/${c.id}?view=topics${mcsSection?`&section=${encodeURIComponent(mcsSection)}`:''}#exam-study-heading`} className="inline-flex min-h-11 items-center rounded-pill border border-ink px-4 text-sm font-semibold">All subjects &amp; topics →</Link><Link to={`/exams/${c.id}?view=browse&subject_id=gk-gs#exam-question-browser`} className="inline-flex min-h-11 items-center rounded-pill border border-hairline px-4 text-sm font-semibold">General Knowledge →</Link><Link to={`/exams/${c.id}?view=browse&subject_id=english#exam-question-browser`} className="inline-flex min-h-11 items-center rounded-pill border border-hairline px-4 text-sm font-semibold">English →</Link></div>
      </section>}

      {c.id!=='group-b-gazetted'&&c.section_list.find((s) => s.note)?.note && <div className="mt-4 rounded-[10px] border border-[#E9D8B4] bg-[#FBF4E6] p-4 text-sm leading-relaxed text-[#5B3D08]">{c.section_list.find((s) => s.note)?.note}</div>}

      {focusedUdc&&view==='overview'&&<><Suspense fallback={<p className="mt-4 text-sm text-muted">Loading saved journey…</p>}><ExamJourney key={c.id} id={c.id} focused/></Suspense><UdcSubjects/></>}

      {ready&&(view==='overview'||view==='papers')&&<details id={focusedUdc?'udc-test-options':undefined} tabIndex={focusedUdc?-1:undefined} open={focusedUdc&&location.hash==='#udc-test-options'?true:undefined} aria-label="Test readiness" className="mt-4 rounded-[12px] border border-hairline bg-card p-4">
        <summary className="cursor-pointer text-sm font-semibold">Coverage &amp; test options</summary>
        {focusedUdc&&<p className="mt-3 text-sm text-secondary">UDC timed sets cover eligible MCQs only. Written work is read-only and not auto-scored here.</p>}
        <p className="mt-2 text-sm leading-relaxed text-secondary">{c.answerable_count.toLocaleString('en-IN')} questions have checkable study answers · {c.needs_review.toLocaleString('en-IN')} need review · {c.unsolved.toLocaleString('en-IN')} unanswered yet.</p>
        <p className="mt-2 text-xs text-secondary">Past-paper current affairs belong to their exam date. Date hints help you compare time-sensitive facts with official updates without changing historical answers.</p>
        <div className="mt-3 flex flex-wrap gap-3">
          {(c.scorable >= 20 || c.practice_count >= 20) && (
            <Link
              to={`/practice?mode=mock&exam=${encodeURIComponent(c.id)}`}
              className="inline-flex min-h-11 items-center rounded-pill border border-ink bg-ink px-4 text-sm font-semibold text-paper"
            >
              Start Full-Paper Mock →
            </Link>
          )}
        </div>
      </details>}



      {bookmarkError&&<p role="alert" className="mt-3 text-sm text-mypick">Could not save this exam: {bookmarkError}</p>}
      {view==='overview'&&!focusedUdc&&<Suspense fallback={<p className="mt-4 text-sm text-muted">Loading saved journey…</p>}><ExamJourney key={c.id} id={c.id}/></Suspense>}

      {error&&<p role="alert" className="mt-3 rounded-[10px] border border-hairline bg-card p-3 text-sm">Paper details could not load. Available questions can still be studied. <button type="button" onClick={()=>setRetry(n=>n+1)} className="min-h-11 underline">Retry details</button></p>}
      {c.id==='group-b-gazetted'&&ready&&<p className="mt-4 text-sm text-secondary">Published coverage: {c.paper_list.length} original papers, including combined recruitment and departmental examinations. Open Exams for source and answer status. Coverage of every Gazetted recruitment has not been established.</p>}
      {groupB&&ready&&<GroupBPreparation collectionId={c.id} papers={c.paper_list} view={view}/>}
      {view==='topics'&&<Suspense fallback={<p className="mt-5 text-sm text-muted">Loading subjects and topics…</p>}><ExamStudySections examId={c.id} sections={c.section_list} area={groupBArea} basePath={isSubject ? `/subjects/${encodeURIComponent(rawId)}` : undefined} isSubjectView={isSubject}/></Suspense>}
      {view==='practice'&&!isSubject&&(c.scorable>=20||c.practice_count>=20)&&<div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-hairline bg-card px-4 py-3">
        <div>
          <strong className="text-sm text-ink">Guided Practice · 50 by 50, Step 1-by-1, or Unattempted</strong>
          <p className="text-xs text-secondary">Filter by subject or topic and work systematically through the bank. Want real exam pressure?</p>
        </div>
        <Link to={`/practice?mode=mock&exam=${encodeURIComponent(c.id)}`} className="inline-flex min-h-11 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper">
          Switch to Full-Paper Mock →
        </Link>
      </div>}
      {legacySavedSession&&view==='practice'&&<Suspense fallback={<p className="mt-5 text-sm text-muted">Loading saved session…</p>}><UdcStudySessions key={searchParams.get('session')||'setup'} papers={c.paper_list} collectionId={id} collectionTitle={c.title}/></Suspense>}
      {!isSubject && !isFlagshipHub && view === 'browse' && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-hairline bg-card px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-secondary">
            <strong className="text-ink">📋 Study by Syllabus:</strong>
            <span>Work topic-by-topic across every subject in {c.title} with live mastery tracking.</span>
          </div>
          <Link
            to={{ search: '?' + new URLSearchParams({ view: 'topics' }).toString() }}
            className="inline-flex min-h-8 items-center rounded-pill border border-ink bg-ink px-3.5 text-xs font-semibold text-paper hover:opacity-90"
          >
            Open Syllabus Map →
          </Link>
        </div>
      )}
      {c.id === 'subject-current-affairs' && (view === 'browse' || view === 'practice') && (
        <div className="mt-4 space-y-2.5 rounded-[14px] border border-emerald-500/35 bg-emerald-500/5 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong className="text-sm text-ink">🔄 Current Affairs · Dated Facts &amp; Official Updates</strong>
              <p className="mt-0.5 text-secondary">
                Historical exam answers stay attached to their exam year; updated official facts &amp; stats load automatically inside explanations.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/stats" className="inline-flex min-h-8 items-center rounded-pill border border-hairline bg-card px-3 font-semibold text-ink hover:border-ink">
                📊 India &amp; Mizoram Stats →
              </Link>
              <Link to="/calendar" className="inline-flex min-h-8 items-center rounded-pill border border-hairline bg-card px-3 font-semibold text-ink hover:border-ink">
                📅 Notices &amp; Calendar →
              </Link>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = new URLSearchParams(searchParams)
                next.delete('ca_updated')
                next.delete('offset')
                setSearchParams(next)
              }}
              className={`min-h-8 rounded-pill border px-3 text-xs font-semibold ${
                searchParams.get('ca_updated') !== '1'
                  ? 'border-ink bg-ink text-paper'
                  : 'border-hairline bg-card text-ink hover:border-ink'
              }`}
            >
              📅 All Current Affairs
            </button>
            <button
              type="button"
              onClick={() => {
                const next = new URLSearchParams(searchParams)
                next.set('ca_updated', '1')
                next.delete('offset')
                setSearchParams(next)
              }}
              className={`min-h-8 rounded-pill border px-3 text-xs font-semibold ${
                searchParams.get('ca_updated') === '1'
                  ? 'border-emerald-700 bg-emerald-700 text-white'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 hover:border-emerald-700'
              }`}
            >
              🔄 Verified Updates Only (Then vs Now)
            </button>
          </div>
        </div>
      )}
      {isSubject && SUBJECT_BOOK_MAP[c.id] && (view === 'browse' || view === 'practice') && (
        <div className="mt-4 flex flex-wrap items-center gap-1.5 rounded-[12px] border border-hairline bg-card px-3 py-2.5">
          <span className="mr-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-muted">
            Exam:
          </span>
          {SUBJECT_EXAM_FILTERS.map((ex) => {
            const active = (searchParams.get('exam_filter') || '') === ex.id
            const mapping = SUBJECT_BOOK_MAP[c.id]
            return (
              <button
                key={ex.id || 'all'}
                type="button"
                onClick={() => {
                  const next = new URLSearchParams(searchParams)
                  next.delete('offset')
                  next.delete('paper')
                  if (ex.id) {
                    next.set('exam_filter', ex.id)
                    if (mapping.subjectId) next.set('subject_id', mapping.subjectId)
                    if (mapping.topicId) next.set('topic_id', mapping.topicId)
                  } else {
                    next.delete('exam_filter')
                    if (mapping.subjectId && next.get('subject_id') === mapping.subjectId) {
                      next.delete('subject_id')
                    }
                    if (mapping.topicId && next.get('topic_id') === mapping.topicId) {
                      next.delete('topic_id')
                    }
                  }
                  setSearchParams(next)
                }}
                className={`min-h-8 rounded-pill border px-3 text-xs font-medium transition ${
                  active
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-paper text-ink hover:border-ink'
                }`}
              >
                {ex.label}
              </button>
            )
          })}
        </div>
      )}
      {(view === 'browse' || (view === 'practice' && !legacySavedSession)) && (!groupB||ready) && (!groupB||!searchParams.has('exam_group')||groupBSelected) && (() => {
        const subjectExamFilter = isSubject && SUBJECT_BOOK_MAP[c.id] ? (searchParams.get('exam_filter') || '') : ''
        const browseCollectionId = subjectExamFilter || c.id
        if (isSubject && c.id !== 'subject-current-affairs') {
          return (
            <div className="mt-4">
              <Suspense fallback={<p className="mt-4 text-sm text-muted">Loading practice…</p>}>
                <ExamPractice
                  key={`${browseCollectionId}:${subjectExamFilter}`}
                  collectionId={browseCollectionId}
                  sections={[]}
                  title={c.title}
                  hasWritten={c.id === 'subject-english' || c.id === 'subject-mizo'}
                />
              </Suspense>
            </div>
          )
        }
        return (
          <ModuleQuestionBrowser
            key={`${browseCollectionId}:${view}:${groupB?groupBScope:''}:${searchParams.get('exam_group')||''}:${subjectExamFilter}`}
            metadataLoading={!ready}
            collectionTitle={c.title}
            collectionId={browseCollectionId}
            papers={subjectExamFilter ? [] : (groupBSourcePapers?c.paper_list.filter(p=>groupBSourcePapers.includes(p.id)):c.paper_list)}
            sections={subjectExamFilter ? [] : c.section_list}
            studyArea={groupBArea}
            sourcePaperIds={groupBSourcePapers}
            initialSectionPath={subjectExamFilter ? '' : (searchParams.get('section') || '')}
            initialPool={view==='practice'?'practice':'all'}
          />
        )
      })()}
      {ready&&view === 'progress' && <><ModuleProgressPanel collectionId={c.id} collectionTitle={c.title} totalScorable={c.scorable} totalQuestions={c.questions} /><MasteryMap/></>}

      {ready&&view === 'overview'&&!focusedUdc && <><div className="mt-6 flex flex-wrap items-start gap-7">
        {/* "Question coverage" — share of scorable questions per section. The
            prototype charts topics; ours are sections until classification
            gives us topics to chart. */}
        {combined && <div className="cp-stats mt-6">
          <div><strong>{c.paper_list.length}</strong><span>available papers</span></div>
          <div><strong>{c.questions.toLocaleString('en-IN')}</strong><span>questions extracted</span></div>
          <div><strong>{c.scorable.toLocaleString('en-IN')}</strong><span>mock-ready</span></div>
          <div><strong>{answeredCount?.toLocaleString('en-IN') ?? '—'}</strong><span>your answers</span></div>
        </div>}
        {!combined && <section className="min-w-0 flex-[2_1_480px]">
          <div className="flex flex-wrap items-baseline justify-between gap-2.5 border-b border-hairline pb-2.5">
            <h2 className="font-display text-xl font-medium">Question coverage</h2>
            <span className="text-sm text-secondary">Available questions by section</span>
          </div>
          {c.section_list.map((s) => (
            <div
              key={s.path}
              className="grid items-center gap-3.5 border-b border-hairline2 py-2.5 [grid-template-columns:minmax(120px,200px)_minmax(0,1fr)_48px]"
            >
              <span className="text-sm">{s.title}</span>
              <div className="h-2 rounded-[4px] bg-[#E8DFCC]">
                <div
                  className="h-2 rounded-[4px] bg-exams"
                  style={{ width: `${c.questions ? Math.round((s.questions / c.questions) * 100) : 0}%` }}
                  role="progressbar"
                  aria-label={`${s.title}: ${s.questions.toLocaleString('en-IN')} available questions`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={c.questions ? Math.round((s.questions / c.questions) * 100) : 0}
                />
              </div>
              <span className="text-right font-mono text-xs">{s.questions}</span>
            </div>
          ))}
        </section>}


      </div>

      </>}

      {ready&&(view === 'overview' || view === 'papers') && !!c.paper_list.length && <section className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-hairline pb-2.5">
          <div>
            <h2 className="font-display text-xl font-medium">{udcPreview?'Recent UDC papers':'Past papers'}</h2>
            <p className="mt-1 text-sm text-secondary">{combined?'Choose a year and paper. One booklet opens for study; alternate originals are available in the paper details.':'Choose a paper to read or practise. Counts reflect the questions currently available; check the source PDF for the complete paper.'}</p>
          </div>
          <span className="label">{bookletGroups.length} papers</span>
        </div>
        {!udcPreview&&(()=>{
          const paperYears=[...new Set(c.paper_list.map(p=>p.year).filter((year):year is number=>year!==null))].sort((a,b)=>b-a)
          return <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-hairline bg-card p-3.5 shadow-sm">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
              <label className="min-w-0 text-xs font-semibold text-secondary">Find a paper<input type="search" value={paperQuery} onChange={e=>paperFilter('paper_q',e.target.value)} placeholder="Department, paper, year or keyword" className="mt-1 block h-10 w-full rounded-xl border border-hairline bg-canvas px-3 text-sm text-ink"/></label>
              <label className="min-w-0 text-xs font-semibold text-secondary">Order<select value={archiveOrder} onChange={e=>paperFilter('paper_sort',e.target.value)} className="mt-1 block h-10 w-full rounded-xl border border-hairline bg-canvas px-3 text-sm text-ink"><option value="newest">Year: newest first</option><option value="oldest">Year: oldest first</option><option value="exam-asc">Exam: A–Z</option><option value="exam-desc">Exam: Z–A</option></select></label>
              <label className="min-w-0 text-xs font-semibold text-secondary">Display<select value={archiveList?'list':'cards'} onChange={e=>paperFilter('paper_layout',e.target.value)} className="mt-1 block h-10 w-full rounded-xl border border-hairline bg-canvas px-3 text-sm text-ink"><option value="list">Exam &amp; year list</option><option value="cards">Paper cards</option></select></label>
              {(paperQuery||paperYear)&&<button type="button" onClick={()=>setSearchParams(previous=>{const next=new URLSearchParams(previous);for(const key of ['paper_q','paper_year','paper_page'])next.delete(key);return next},{replace:true})} className="h-10 self-end rounded-xl border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink">Clear filters</button>}
            </div>
            {paperYears.length>1&&<div className="flex flex-col gap-1.5 border-t border-hairline pt-2.5">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">Filter by year</span>
              <MasonryCheckboxFilter
                label="Filter past papers by year"
                compact
                options={paperYears.map(y=>({id:String(y),label:String(y)}))}
                selectedIds={paperYear?[paperYear]:[]}
                onToggle={y=>paperFilter('paper_year',paperYear===y?'':y)}
              />
            </div>}
          </div>
        })()}
        <p id="past-paper-results" tabIndex={-1} role="status" className="mt-3 scroll-mt-28 text-xs text-secondary focus:outline-none">{udcPreview?`Showing ${Math.min(3,bookletGroups.length)} recent paper groups`:<>{bookletGroups.length} matching papers · page {paperPage} of {paperPages}</>}</p>
        {archiveList?<ExamPaperList papers={visiblePapers} groups={visibleBookletGroups} examId={c.id}/>:<div className="exam-paper-grid mt-3">
          {groupedPapers?visibleBookletGroups.map(group=>group.papers.length>1||combined?<McsBookletGroup key={group.id} group={group} examId={c.id}/>:<ExamPaperCard key={group.id} paper={group.papers[0]} examId={c.id}/>):visiblePapers.map(p => <ExamPaperCard key={p.id} paper={p} examId={c.id} />)}
        </div>}
        {!filteredPapers.length&&<p className="py-8 text-center text-secondary">No papers match. Try a department name or clear the year.</p>}
        {udcPreview?<Link to="/exams/udc?view=papers#past-paper-results" className="mt-4 inline-flex min-h-11 items-center rounded-pill border border-ink px-4 text-sm font-semibold">View all UDC past papers →</Link>:<Pagination page={paperPage} pages={paperPages} onPageChange={value=>paperFilter('paper_page',String(value))} label="Past paper pages"/>}
      </section>}

      {view==='overview'&&(id==='udc'||id==='combined-prelims')&&<QuestionDiscovery exam={id} limit={6}/>}
      {ready&&view === 'overview' && <MaterialDiscovery collectionId={c.id} title="Read for this exam" hideEmpty={focusedUdc}/>}
      {ready&&view === 'overview'&&!focusedUdc && <>
        <Group title="General papers" items={general} examId={c.id} />
        <Group title="By trade" items={technical} examId={c.id} />
        <Group title="By subject" items={subjects} examId={c.id} />
      </>}
      {focusedUdc&&view==='overview'&&<aside className="mt-8 border-t border-hairline pt-4 text-sm text-secondary"><p>Want broader practice?</p><Link to="/exams/group-b-non-gazetted" className="inline-flex min-h-11 items-center font-semibold text-link">Explore Group B Non-Gazetted →</Link></aside>}
    </div>
  )
  const flagshipHubView = isFlagshipHub && view === 'overview' ? (
    <>
      {id === 'udc' && <UdcCommandHub collection={c} answeredCount={answeredCount} initialTopics={flagshipTopics} />}
      {id === 'ldc' && <LdcCommandHub collection={c} answeredCount={answeredCount} initialTopics={flagshipTopics} />}
      {id === 'combined-prelims' && <PrelimsCommandHub collection={c} answeredCount={answeredCount} initialTopics={flagshipTopics} />}
      {(id === 'group-b-non-gazetted' || id === 'group-b-gazetted') && <GroupBCommandHub collection={c} answeredCount={answeredCount} initialTopics={flagshipTopics} />}
    </>
  ) : undefined

  const defaultMockNeg = id === 'udc' || id === 'combined-prelims' ? '&neg=0.33' : ''
  const quickMockHref = !isSubject && !ldeReadOnly && (c.scorable >= 20 || c.practice_count >= 20)
    ? `/practice?mode=mock&exam=${encodeURIComponent(c.id)}${defaultMockNeg}`
    : null

  return <ExamOverview title={c.title} collections={ready?[ready]:[]} loading={!ready&&!error} error={error} onRetry={()=>setRetry(n=>n+1)} viewKey={view} headerAction={<div className="flex items-center gap-2">{quickMockHref&&<Link to={quickMockHref} className="inline-flex min-h-10 items-center rounded-full bg-ink px-3.5 text-xs font-semibold text-paper hover:opacity-90 whitespace-nowrap">Timed Mock →</Link>}<button type="button" title={bookmarked?'Unsave exam':'Save exam'} aria-label={bookmarked?'Unsave exam':'Save exam'} onClick={()=>void toggleBookmark()} disabled={bookmarkBusy} aria-pressed={bookmarked} className="min-h-11 min-w-11 rounded-lg border border-hairline text-lg disabled:opacity-60">{bookmarked?'★':'☆'}</button>{bookmarkError&&<p role="alert" className="max-w-xs text-xs text-mypick">{bookmarkError}</p>}</div>} navigation={<>{viewNavigation}<ReviewModuleLink collection={id}/></>}>{view!=='overview'?<Suspense fallback={<div aria-busy="true" className="mt-4 space-y-3"><div className="h-24 animate-pulse rounded-xl bg-exams-soft"/><div className="h-44 animate-pulse rounded-xl bg-exams-soft"/></div>}>{existingViews}</Suspense>:flagshipHubView}</ExamOverview>
}

function Group({
  title,
  items,
  examId,
}: {
  title: string
  items: { path: string; title: string; papers: number; scorable: number; questions: number }[]
  examId: string
}) {
  if (!items.length) return null
  return (
    <section className="mt-9">
      <h2 className="font-display text-xl font-medium">{title}</h2>
      <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
        {items.map((s) => (
          <article key={s.path} className="flex flex-col gap-2 rounded-[14px] border border-hairline bg-card p-5 shadow-[0_1px_2px_rgba(29,27,24,.05)] transition-shadow hover:shadow-[0_8px_24px_rgba(29,27,24,.12)]">
            <span className="flex items-center gap-2 text-xs font-semibold">
              <span className="h-2 w-2 rounded-full bg-exams" />
              {s.papers} paper{s.papers === 1 ? '' : 's'}
            </span>
            <div className="font-display text-lg font-medium leading-tight">{s.title}</div>
            <div className="flex-1 text-sm leading-[1.55] text-[#2E2A24]">
              {s.questions.toLocaleString('en-IN')} questions · {s.scorable.toLocaleString('en-IN')} verified keys
            </div>
            <div className="mt-2 flex gap-2">
              <Link to={`/exams/${examId}?view=browse&section=${encodeURIComponent(s.path)}`} className="inline-flex min-h-11 items-center rounded-pill border border-ink px-3 py-2 text-xs font-semibold">Browse section</Link>
              {s.scorable >= 20 && <Link to={`/exams/${examId}/mock?section=${encodeURIComponent(s.path)}&count=${Math.min(100, s.scorable)}`} className="rounded-pill bg-ink px-3 py-2 text-xs font-semibold text-paper">Full section mock</Link>}
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
