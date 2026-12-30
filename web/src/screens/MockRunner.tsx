import '../styles/finna-mock.css'
import {prepareMock,type MockReady} from '../lib/mockReady'
import {registerBackHandler} from '../lib/nativeBridge'
import {getSharedTest,mockResumePath} from '../lib/sharedTests'
import {AnswerOptions,AnswerLayoutControl} from '../components/AnswerLayout'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import MockResultView, { mmss } from '../components/MockResultView'
import QuestionReport from '../components/QuestionReport'
import { ZoomableFigure } from '../components/ZoomableFigure'
import { SourceQuestionContext, SourceQuestionText } from '../components/SourceQuestionText'
import {
  cancelMock,
  currentMock,
  getMockResult,
  getCollection,
  getPaperReadiness,
  isLaterExamCollection,
  startMock,
  saveMockAnswer,
  submitMock,
  type CollectionDetail,
  type MockResult,
  type MockSelection,
  type MockSession,
} from '../lib/api'

/** The timed paper — the prototype's `exam` screen, line 579.
 *  Named MockRunner because `exam` is ambiguous here; see
 *  docs/DESIGN-FIDELITY.md.
 *
 *  The countdown below is DISPLAY ONLY. The server recorded started_at and
 *  recomputes elapsed time on submit, so stopping this timer in a debugger
 *  buys nothing. */

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

const mockPicksStorageKey = (mockId: string) => `finna-mock-picks-${mockId}`

function readStoredMockPicks(mockId: string): Record<string, number> {
  try {
    if (typeof sessionStorage === 'undefined') return {}
    const raw = sessionStorage.getItem(mockPicksStorageKey(mockId))
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const clean: Record<string, number> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) clean[k] = v
    }
    return clean
  } catch {
    return {}
  }
}

function writeStoredMockPicks(mockId: string, nextPicks: Record<string, number>) {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.setItem(mockPicksStorageKey(mockId), JSON.stringify(nextPicks))
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function clearStoredMockPicks(mockId: string) {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.removeItem(mockPicksStorageKey(mockId))
  } catch {
    // Ignore storage errors
  }
}

interface CustomMockNavState {
  title?: string
  selection?: MockSelection
  marksCorrect?: number
  marksWrong?: number
  count?: number
  minutes?: number
}

function parseCsvList(raw: string | null): string[] {
  if (!raw) return []
  return Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)))
}

function parseSubjectWeights(raw: string | null): Record<string, number> | undefined {
  if (!raw) return undefined
  const out: Record<string, number> = {}
  for (const part of raw.split(',')) {
    const [k, v] = part.split(':')
    const key = (k || '').trim()
    const num = Math.floor(Number(v))
    if (key && Number.isFinite(num) && num > 0) {
      out[key] = num
    }
  }
  return Object.keys(out).length ? out : undefined
}

export default function MockRunner() {
  const { id: collectionId = '',testId } = useParams()
  const isRevisionMock = collectionId === 'revision-mock'
  const isPoolMixMock = collectionId === 'subject-wise-practice'
  const backTo=testId?'/tests/'+encodeURIComponent(testId):isRevisionMock?'/revise':isPoolMixMock?'/practice?mode=mock&builder=random':'/exams/'+collectionId
  const navigate = useNavigate()
  const location = useLocation()
  const navState = (location.state as CustomMockNavState | null) || null
  const [searchParams] = useSearchParams()
  const sectionPath = searchParams.get('section') || undefined
  const paperId = searchParams.get('paper') || undefined
  const requestedSimulation = searchParams.get('simulation') === 'full'
  const answerMode = searchParams.get('mode') === 'derived' ? 'derived-practice' : 'official'
  const paperMode = requestedSimulation && !!paperId && answerMode === 'official' ? 'full' : 'practice'
  const requestedCount = Number(searchParams.get('count') || navState?.count || 0)
  const requestedMinutes = Number(searchParams.get('minutes') || navState?.minutes || 0)
  const rawPos = searchParams.get('pos')
  const requestedMarksCorrect =
    rawPos !== null && rawPos !== ''
      ? Number(rawPos)
      : typeof navState?.marksCorrect === 'number'
        ? navState.marksCorrect
        : undefined
  const rawNeg = searchParams.get('neg')
  const requestedMarksWrong =
    rawNeg !== null && rawNeg !== ''
      ? Number(rawNeg)
      : typeof navState?.marksWrong === 'number'
        ? navState.marksWrong
        : undefined
  const subjectsParam = searchParams.get('subjects') || ''
  const weightsParam = searchParams.get('weights') || ''
  const collectionsParam = searchParams.get('collections') || ''
  const yearFromParam = searchParams.get('year_from') || ''
  const customTitleParam = searchParams.get('title') || navState?.title || ''
  const [mock, setMock] = useState<MockSession | null>(null)
  const [paperTitle, setPaperTitle] = useState('Timed practice')
  const [ready,setReady]=useState<MockReady|null>(null)
  const [retry,setRetry]=useState(0)
  const starting=useRef(false)
  const generation=useRef(0)
  const [result, setResult] = useState<MockResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [at, setAt] = useState(0)
  const [picks, setPicks] = useState<Record<string, number>>({})
  const [marked, setMarked] = useState<Record<string, boolean>>({})
  const [left, setLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [loadingSlow, setLoadingSlow] = useState(false)
  const submitted = useRef(false)
  const saveQueue = useRef(Promise.resolve())
  const picksRef = useRef(picks)
  picksRef.current = picks
  const markedRef = useRef(marked)
  markedRef.current = marked
  const atRef = useRef(at)
  atRef.current = at
  const unsyncedPicksRef = useRef<Set<string>>(new Set())
  const endAtRef = useRef<number | null>(null)

  const matches=(m:MockSession)=>testId?m.learning_test_id===testId:!m.learning_test_id&&m.collection_id===collectionId&&(m.paper_id??undefined)===paperId&&(paperId||(m.section_path??undefined)===sectionPath)&&m.answer_mode===answerMode&&(m.paper_mode||'practice')===paperMode
  function restore(m:MockSession,title?:string) {
    const safeAt = m.questions.length ? Math.max(0, Math.min(m.current_position || 0, m.questions.length - 1)) : 0
    const initialLeft = Math.max(0, m.seconds_remaining)
    endAtRef.current = Date.now() + initialLeft * 1000
    const serverPicks = m.saved_answers || {}
    const storedPicks = readStoredMockPicks(m.id)
    const validIds = new Set(m.questions.map((item) => item.id))
    const mergedPicks: Record<string, number> = { ...serverPicks }
    const pendingSync = new Set<string>()
    for (const [qid, choice] of Object.entries(storedPicks)) {
      if (validIds.has(qid) && serverPicks[qid] !== choice) {
        mergedPicks[qid] = choice
        pendingSync.add(qid)
      }
    }
    unsyncedPicksRef.current = pendingSync
    setError(null);setConfirmSubmit(false);setConfirmCancel(false);setLeft(initialLeft);setPicks(mergedPicks);setMarked(Object.fromEntries((m.marked_questions||[]).map(id=>[id,true])));setAt(safeAt);setPaperTitle(title||m.learning_test_title||'Resume timed practice');setReady(null);setMock(m)
  }

  // Navigation only reads. The server timer begins exclusively after Start.
  useEffect(() => {
    let dead=false
    const run=++generation.current
    setReady(null);setMock(null);setResult(null);setError(null);setSaveError(null);setLoadingSlow(false);setBusy(false)
    submitted.current=false;starting.current=false;saveQueue.current=Promise.resolve()
    const slowTimer=window.setTimeout(()=>{if(!dead)setLoadingSlow(true)},12000)
    ;(async()=>{
      try {
        const existing=await currentMock()
        if(dead||run!==generation.current)return
        if(existing){
          if(!matches(existing)){navigate(mockResumePath(existing),{replace:true});return}
          restore(existing, existing.collection_id === 'revision-mock' ? 'Revision Mock Test' : undefined);return
        }
        if (isRevisionMock) {
          navigate('/revise?tab=mock', { replace: true })
          return
        }
        const shared=testId?await getSharedTest(testId):null
        const collection = !testId
          ? await getCollection(collectionId).catch((err): CollectionDetail => {
              if (isPoolMixMock) {
                return {
                  id: 'subject-wise-practice',
                  title: 'All MPSC Past Papers (Mixed)',
                  kind: 'practice',
                  route: '/practice?mode=mock',
                  visibility: 'public',
                  sections: 0,
                  scorable: 500,
                  questions: 500,
                  practice_count: 500,
                  answerable_count: 500,
                  needs_review: 0,
                  unsolved: 0,
                  section_list: [],
                  paper_list: [],
                }
              }
              throw err
            })
          : null
        if(dead||run!==generation.current)return
        if(collection&&isLaterExamCollection(collection)){navigate('/exams/'+encodeURIComponent(collectionId)+'?view=papers',{replace:true});return}
        const readiness=paperMode==='full'&&paperId?await getPaperReadiness(collectionId,paperId):null
        const prepared=prepareMock({collectionId,collection,shared,paperId,sectionPath,answerMode,paperMode,requestedCount,requestedMinutes,requestedMarksWrong,readiness})
        if (!testId && !paperId && paperMode !== 'full') {
          const parsedSubjectIds = parseCsvList(subjectsParam)
          const parsedWeights = parseSubjectWeights(weightsParam)
          const parsedCollectionIds = parseCsvList(collectionsParam)
          const parsedYearFrom = /^\d{4}$/.test(yearFromParam) ? Number(yearFromParam) : undefined
          const mergedSelection: MockSelection = {
            ...(navState?.selection || {}),
            ...(parsedSubjectIds.length ? { subject_ids: parsedSubjectIds } : {}),
            ...(parsedWeights ? { subject_weights: parsedWeights } : {}),
            ...(parsedCollectionIds.length ? { collection_ids: parsedCollectionIds } : {}),
            ...(parsedYearFrom && parsedYearFrom >= 1990 && parsedYearFrom <= 2100 ? { year_from: parsedYearFrom } : {}),
          }
          const hasCustomSelection =
            Boolean(mergedSelection.subject_ids?.length) ||
            Boolean(mergedSelection.subject_weights && Object.keys(mergedSelection.subject_weights).length) ||
            Boolean(mergedSelection.collection_ids?.length) ||
            Boolean(mergedSelection.year_from)
          if (hasCustomSelection) {
            prepared.request.selection = mergedSelection
            if (mergedSelection.subject_weights && Object.keys(mergedSelection.subject_weights).length) {
              const weightSum = Object.values(mergedSelection.subject_weights).reduce((acc, n) => acc + n, 0)
              const safeCount = Math.max(10, Math.min(200, weightSum))
              prepared.request.count = safeCount
              prepared.countLabel = `${safeCount} questions`
              if (!(Number.isFinite(requestedMinutes) && requestedMinutes >= 5 && requestedMinutes <= 240)) {
                const autoMins = Math.max(15, Math.min(180, Math.round(safeCount * 1.2)))
                prepared.minutes = autoMins
                prepared.request.duration_minutes = autoMins
              }
            }
            const parts: string[] = []
            if (mergedSelection.subject_weights && Object.keys(mergedSelection.subject_weights).length) {
              parts.push(
                'Custom mix: ' +
                  Object.entries(mergedSelection.subject_weights)
                    .map(([s, n]) => `${s} (${n})`)
                    .join(', '),
              )
            } else if (mergedSelection.subject_ids?.length) {
              parts.push(`Subjects: ${mergedSelection.subject_ids.join(', ')}`)
            }
            if (mergedSelection.collection_ids?.length) {
              parts.push(`Across ${mergedSelection.collection_ids.length} selected exams`)
            }
            if (mergedSelection.year_from) {
              parts.push(`Papers from ${mergedSelection.year_from} onwards`)
            }
            if (parts.length) {
              prepared.coverage = `${parts.join(' · ')}. All eligible MCQs are scored automatically.`
            }
          }
          if (customTitleParam) {
            prepared.title = customTitleParam
          } else if (isPoolMixMock && hasCustomSelection) {
            prepared.title = 'Random Past-Paper Mix'
          }
          if (
            typeof requestedMarksCorrect === 'number' &&
            Number.isFinite(requestedMarksCorrect) &&
            requestedMarksCorrect > 0 &&
            requestedMarksCorrect <= 10
          ) {
            prepared.marksCorrect = requestedMarksCorrect
            prepared.request.marks_correct = requestedMarksCorrect
          }
          if (
            typeof requestedMarksWrong === 'number' &&
            Number.isFinite(requestedMarksWrong) &&
            requestedMarksWrong >= 0 &&
            requestedMarksWrong <= 10
          ) {
            prepared.marksWrong = requestedMarksWrong
            prepared.request.marks_wrong = requestedMarksWrong
          }
        }
        if(!dead&&run===generation.current){setReady(prepared);setLoadingSlow(false)}
      }catch(e){if(!dead&&run===generation.current)setError((e as Error).message)}finally{window.clearTimeout(slowTimer)}
    })()
    const reset=()=>{generation.current++;setReady(null);setMock(null);setRetry(n=>n+1)}
    window.addEventListener('ism-auth-change',reset);window.addEventListener('ism-auth-expired',reset)
    return()=>{dead=true;generation.current++;window.clearTimeout(slowTimer);window.removeEventListener('ism-auth-change',reset);window.removeEventListener('ism-auth-expired',reset)}
  },[collectionId,testId,isPoolMixMock,sectionPath,paperId,answerMode,paperMode,requestedCount,requestedMinutes,requestedMarksCorrect,requestedMarksWrong,subjectsParam,weightsParam,collectionsParam,yearFromParam,customTitleParam,navigate,retry])

  async function start() {
    if(!ready||starting.current)return
    starting.current=true;setBusy(true);setError(null)
    const run=generation.current
    try {
      // Reconcile before every retry; a lost POST response may already have
      // created a session. The server's per-user lock also guards other tabs.
      const existing=await currentMock()
      if(run!==generation.current)return
      const m=existing??await startMock(ready.request).catch(async error=>{const resumed=await currentMock();if(resumed)return resumed;throw error})
      if(run!==generation.current)return
      if(!matches(m)){navigate(mockResumePath(m),{replace:true});return}
      restore(m,ready.title)
      window.dispatchEvent(new Event('ism-mock-change'))
    }catch(e){if(run===generation.current)setError((e as Error).message)}
    finally{if(run===generation.current){starting.current=false;setBusy(false)}}
  }

  const persistAnswer = useCallback((question_id: string, chosen_index: number | null, isMarked: boolean, position: number) => {
    if (!mock) return
    const run=generation.current
    saveQueue.current = saveQueue.current.then(async () => {
      if(run!==generation.current)return
      try {
        await saveMockAnswer(mock.id,{question_id,chosen_index,marked:isMarked,position})
        unsyncedPicksRef.current.delete(question_id)
        if(run===generation.current)setSaveError(null)
      } catch (e) {
        unsyncedPicksRef.current.add(question_id)
        if(run===generation.current)setSaveError(`Could not save this answer yet: ${(e as Error).message}`)
      }
    })
  }, [mock])

  // Mirror picks to sessionStorage so temporary drops/refreshes never lose work
  useEffect(() => {
    if (!mock || result) return
    writeStoredMockPicks(mock.id, picks)
  }, [mock, result, picks])

  // Flush any unsynced picks automatically when connectivity returns
  useEffect(() => {
    if (!mock || result) return
    const flushUnsynced = () => {
      if (!unsyncedPicksRef.current.size) return
      const pending = Array.from(unsyncedPicksRef.current)
      for (const qid of pending) {
        persistAnswer(qid, picksRef.current[qid] ?? null, !!markedRef.current[qid], atRef.current)
      }
    }
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      flushUnsynced()
    }
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    window.addEventListener('online', flushUnsynced)
    return () => window.removeEventListener('online', flushUnsynced)
  }, [mock, result, persistAnswer])

  // Confirm-submit modal: Escape key, body scroll lock, and Android Back handler
  useEffect(() => {
    if (!confirmSubmit) return
    const unregister = registerBackHandler(() => {
      if (!busy) setConfirmSubmit(false)
      return true
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault()
        setConfirmSubmit(false)
      }
    }
    const hasDoc = typeof document !== 'undefined' && !!document.body
    const prevOverflow = hasDoc ? document.body.style.overflow : ''
    if (hasDoc) document.body.style.overflow = 'hidden'
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKey)
    }
    return () => {
      unregister()
      if (hasDoc) document.body.style.overflow = prevOverflow
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('keydown', onKey)
      }
    }
  }, [confirmSubmit, busy])

  const send = useCallback(async () => {
    if (!mock || submitted.current) return
    submitted.current = true
    const run=generation.current
    setBusy(true)
    setError(null)
    setConfirmSubmit(false)
    try {
      await saveQueue.current
      if(run!==generation.current)return
      const saved=await submitMock(mock.id,Object.entries(picksRef.current).map(([question_id,chosen_index])=>({question_id,chosen_index}))).catch(async error=>{try{return await getMockResult(mock.id)}catch{throw error}})
      if(run!==generation.current)return
      unsyncedPicksRef.current.clear()
      clearStoredMockPicks(mock.id)
      setResult(saved)
      window.dispatchEvent(new Event('ism-mock-change'))
      navigate('/results/'+saved.id,{replace:true})
    } catch (e) {
      if(run===generation.current){setError((e as Error).message);submitted.current=false}
    } finally {
      if(run===generation.current)setBusy(false)
    }
  }, [mock, navigate])

  async function discardOpenMock() {
    if (!mock || busy) return
    setBusy(true)
    setError(null)
    try {
      await cancelMock(mock.id)
      unsyncedPicksRef.current.clear()
      clearStoredMockPicks(mock.id)
      window.dispatchEvent(new Event('ism-mock-change'))
      navigate(backTo, { replace: true })
    } catch (e) {
      setError((e as Error).message || 'Could not cancel this mock.')
      setBusy(false)
    }
  }

  // Wall-clock countdown so option picks and background tab throttling never
  // drift the display clock behind the server's started_at deadline.
  useEffect(() => {
    if (!mock || result) return
    const syncRemaining = () => {
      const endAt = endAtRef.current
      if (endAt == null) return
      const next = Math.max(0, Math.ceil((endAt - Date.now()) / 1000))
      setLeft(next)
    }
    syncRemaining()
    const t = setInterval(syncRemaining, 500)
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') syncRemaining()
    }
    const canListenDoc =
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function' &&
      typeof document.removeEventListener === 'function'
    if (canListenDoc) document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      if (canListenDoc) document.removeEventListener('visibilitychange', onVisible)
    }
  }, [mock, result])

  // Auto-submit once the wall-clock deadline hits zero (kept out of state updaters).
  useEffect(() => {
    if (!mock || result || left > 0 || submitted.current) return
    if (endAtRef.current !== null && Date.now() < endAtRef.current) return
    void send()
  }, [mock, result, left, send])

  // Desktop keyboard shortcuts during an active mock: A-F / 1-6 pick, ←/→ navigate, M mark.
  useEffect(() => {
    if (!mock || result || confirmSubmit) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      const target = e.target as HTMLElement | null
      if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return
      const currentQ = mock.questions[at]
      if (!currentQ) return
      if (e.key === 'ArrowLeft' && at > 0) {
        e.preventDefault()
        const next = at - 1
        setAt(next)
        persistAnswer(currentQ.id, picksRef.current[currentQ.id] ?? null, !!marked[currentQ.id], next)
      } else if (e.key === 'ArrowRight' && at < mock.questions.length - 1) {
        e.preventDefault()
        const next = at + 1
        setAt(next)
        persistAnswer(currentQ.id, picksRef.current[currentQ.id] ?? null, !!marked[currentQ.id], next)
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault()
        const nextMark = !marked[currentQ.id]
        setMarked((m) => ({ ...m, [currentQ.id]: nextMark }))
        persistAnswer(currentQ.id, picksRef.current[currentQ.id] ?? null, nextMark, at)
      } else {
        const lower = e.key.toLowerCase()
        const letterIdx = LETTERS.findIndex((l) => l.toLowerCase() === lower)
        const numIdx = /^[1-6]$/.test(lower) ? Number(lower) - 1 : -1
        const optIdx = letterIdx >= 0 ? letterIdx : numIdx
        if (optIdx >= 0 && optIdx < currentQ.options.length && currentQ.options[optIdx] !== null) {
          e.preventDefault()
          setPicks((p) => ({ ...p, [currentQ.id]: optIdx }))
          persistAnswer(currentQ.id, optIdx, !!marked[currentQ.id], at)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mock, result, confirmSubmit, at, marked])

  if (error && !ready && !mock) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-[14px] border border-mypick bg-mypick-soft p-5 text-mypick">
          <span className="font-mono text-xs uppercase tracking-[0.06em]">Error</span>
          <p className="mt-1">{error}</p>
          <button type="button" className="mt-3 min-h-11 underline" onClick={()=>setRetry(n=>n+1)}>Retry loading</button>
        </div>
        <Link to={backTo} className="label mt-4 inline-block underline">
          ← Back to {testId?'test':'exam'}
        </Link>
      </div>
    )
  }
  if (result)
    return <MockResultView result={result} backTo={backTo} />
  if (ready) return <div className="mx-auto max-w-3xl px-6 py-12">
    <Link to={backTo} className="inline-flex min-h-11 items-center text-sm font-semibold text-link">← Back to {testId?'test':'exam'}</Link>
    <section className="mt-4 rounded-[18px] border border-hairline bg-card p-5 sm:p-6" aria-labelledby="mock-ready-title">
      <p className="font-mono text-xs uppercase tracking-widest text-secondary">{paperMode==='full'?'Full-paper simulation':'Timed practice'}</p>
      <h1 id="mock-ready-title" className="mt-2 font-display text-2xl">{ready.title}</h1>
      <p className="mt-4 text-lg font-semibold">{ready.countLabel} · {ready.minutes} minutes</p>
      <p className="mt-3 text-sm text-secondary">Correct: +{Number(ready.marksCorrect.toFixed(4))} · Wrong: {ready.marksWrong?`−${Number(ready.marksWrong.toFixed(4))}`:'0'} · Skipped: 0</p>
      <p className="mt-2 text-sm text-secondary">{ready.rules}</p>
      <p className="mt-2 text-sm text-secondary">{ready.coverage} Current eligibility is checked again when you start; unavailable source presentations are excluded.</p>
      <div className="mt-5 rounded-xl bg-canvas p-4 text-sm leading-relaxed">
        <p>The timer starts when you press Start. It keeps running if you leave this page or lose your connection.</p>
        <p className="mt-2">Answers must reach the server before time runs out. The 20-second submission grace submits only answers already saved before the deadline; it does not allow late edits. Submissions more than 20 seconds after the deadline are marked late.</p>
      </div>
      {error&&<p role="alert" className="mt-4 text-sm text-mypick">{error}</p>}
      <button type="button" disabled={busy} onClick={()=>void start()} className="mt-5 min-h-11 rounded-pill bg-ink px-6 py-3 text-sm font-semibold text-paper disabled:opacity-50">{busy?'Starting…':error?'Retry Start':'Start'}</button>
    </section>
  </div>
  if (!mock) return <div className="mx-auto max-w-shell px-6 py-12 label">{loadingSlow ? <><p>This paper is taking longer than expected. Check your connection, then reload to resume.</p><button onClick={() => window.location.reload()} className="mt-4 rounded-pill border border-ink px-4 py-2 text-sm font-semibold">Reload paper</button></> : 'Preparing your paper…'}</div>

  const safeAt = mock.questions.length ? Math.max(0, Math.min(at, mock.questions.length - 1)) : 0
  const q = mock.questions[safeAt]
  if (!q) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <p className="text-sm text-secondary">No questions are available in this timed paper.</p>
        <Link to={backTo} className="label mt-4 inline-block underline">← Back to {testId?'test':'exam'}</Link>
      </div>
    )
  }
  const answered = Object.keys(picks).length
  const nMarked = Object.values(marked).filter(Boolean).length
  const low = left <= 60

  return (
    <div className="exam-session">
      {/* Sticky dark bar, markup line 579. */}
      <div className="exam-session-bar fmock-bar sticky top-0 z-40 text-paper">
        <div className="fmock-bar-inner mx-auto flex max-w-shell flex-wrap items-center gap-x-5 gap-y-2.5 px-6 py-2.5">
          <Link to={backTo} className="fmock-exit text-sm font-medium text-[#D9D0BF]">
            ← Exit
          </Link>
          <span className="fmock-cancel-wrap">
            {!confirmCancel ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmCancel(true)}
                className="fmock-cancel-btn rounded-md border border-white/25 px-2.5 py-1 text-xs font-semibold text-[#E5DEC9] hover:border-rose-400 hover:text-white disabled:opacity-50"
              >
                Cancel mock
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/50 bg-rose-950/90 px-2 py-0.5 text-xs text-white">
                <span>Discard?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void discardOpenMock()}
                  className="rounded bg-rose-600 px-2 py-0.5 font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  Yes
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCancel(false)}
                  className="rounded border border-white/30 px-2 py-0.5 font-semibold"
                >
                  No
                </button>
              </span>
            )}
          </span>
          <span className="fmock-mark" aria-hidden="true">Finna<i>.</i></span>
          <div className="fmock-title-wrap min-w-0 flex-[1_1_280px]">
            <div className="fmock-title font-display text-md font-medium">{paperTitle}</div>
            <div className="fmock-subtitle font-mono text-xs text-[#BDB3A0]">
              {mock.questions.length} questions · timed practice
            </div>
          </div>
          <div
            className={`exam-clock fmock-clock font-mono text-lg font-medium tracking-[0.02em] ${low ? 'is-low' : ''}`}
            aria-live="off"
          >
            <span className="exam-clock-label">Time remaining</span>{mmss(left)}
          </div>
          <button
            type="button"
            onClick={() => {
              const sheet = document.getElementById('mock-answer-sheet')
              sheet?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
            className="fmock-grid-btn rounded-md border border-white/25 px-2.5 py-1 text-xs font-semibold text-[#E5DEC9] hover:border-white hover:text-white lg:hidden"
          >
            Grid ({answered}/{mock.questions.length})
          </button>
          <button
            type="button"
            onClick={() => setConfirmSubmit(true)}
            disabled={busy}
            className="fmock-submit disabled:opacity-50"
          >
            {busy ? 'Submitting…' : 'Submit paper'}
          </button>
        </div>
      </div>

      {confirmSubmit && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mock-submit-confirm-title"
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-4"
          onClick={(e) => { if (e.target === e.currentTarget && !busy) setConfirmSubmit(false) }}
        >
          <div className="w-full max-w-md rounded-[16px] border border-hairline bg-card p-6 text-ink shadow-2xl">
            <h2 id="mock-submit-confirm-title" className="font-display text-xl font-bold">Submit this paper?</h2>
            <p className="mt-2 text-sm text-secondary">
              Once submitted, your answers are locked and scored immediately.
            </p>
            <div className="mt-4 grid grid-cols-3 gap-2 rounded-[10px] border border-hairline bg-canvas p-3 text-center text-xs">
              <div>
                <div className="font-mono text-lg font-bold text-ink">{answered}</div>
                <div className="text-muted">Answered</div>
              </div>
              <div>
                <div className="font-mono text-lg font-bold text-ink">{mock.questions.length - answered}</div>
                <div className="text-muted">Unanswered</div>
              </div>
              <div>
                <div className="font-mono text-lg font-bold text-ink">{nMarked}</div>
                <div className="text-muted">Marked</div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmSubmit(false)}
                className="min-h-11 rounded-pill border border-hairline px-4 text-sm font-semibold text-ink hover:border-ink disabled:opacity-50"
              >
                Keep working
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void send()}
                className="min-h-11 rounded-pill bg-ink px-5 text-sm font-semibold text-paper disabled:opacity-50"
              >
                {busy ? 'Submitting…' : 'Confirm & submit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mx-auto mt-3 flex max-w-shell flex-wrap items-center justify-between gap-2 rounded-[8px] border border-mypick bg-mypick-soft px-4 py-2.5 text-sm text-mypick">
          <span>{error}</span>
          <button type="button" onClick={() => void send()} disabled={busy} className="font-semibold underline">Retry submit</button>
        </div>
      )}

      {saveError && <p role="status" className="mx-auto mt-3 max-w-shell rounded-[8px] border border-mypick bg-mypick-soft px-4 py-2 text-sm text-mypick">{saveError} Keep this page open and try again before submitting.</p>}

      {!!mock.excluded_presentations&&<p className="mx-auto mt-3 max-w-shell rounded-[8px] border border-hairline bg-paper px-4 py-2 text-sm">{mock.excluded_presentations} source appearances were excluded because their options or context could not be safely mapped. This test scores only the displayed questions.</p>}

      <div className="exam-session-layout mx-auto flex max-w-shell flex-wrap items-start gap-10 px-6 pb-24 pt-8">
        <section data-protected-content="true" className="exam-sheet exam-active-sheet min-w-0 flex-[999_1_560px]" aria-label="Current question">
          <div className="flex justify-between gap-2.5 border-b border-ink pb-2.5 font-mono text-xs text-muted">
            <span>Question {at + 1} of {mock.questions.length}</span>
            <span>{marked[q.id] ? 'Marked to revisit in this test' : ''}</span>
          </div>

          <div className="my-6 font-display text-[clamp(22px,2.6vw,28px)] leading-[1.35] [text-wrap:pretty]">
            <SourceQuestionContext direction={q.direction} passage={q.passage} />
            <SourceQuestionText instruction={[q.direction,q.question].filter(Boolean).join(' ')} text={q.question_markup ?? q.question} />
          </div>
          {q.figure_image_url && <ZoomableFigure src={q.figure_image_url} alt="Original figure for this question" className="mb-5 block max-w-2xl overflow-hidden rounded-[9px] border border-hairline bg-paper" imgClassName="max-h-[420px] w-full object-contain" eager />}
          {q.source_pdf_url && <a href={`${q.source_pdf_url}${q.page ? `#page=${q.page}` : ''}`} target="_blank" rel="noreferrer" className="-mt-3 mb-5 inline-block text-xs font-semibold text-[#486B62] underline underline-offset-2">Open original question · page {q.page ?? 'not listed'} ↗</a>}

          <AnswerLayoutControl/><AnswerOptions>
            {q.options.map((text, i) => {
              const on = picks[q.id] === i
              return (
                <button
                  key={i}
                  type="button"
                  disabled={text === null}
                  onClick={() => { if (text === null) return; setPicks((p) => ({ ...p, [q.id]: i })); persistAnswer(q.id,i,!!marked[q.id],safeAt) }}
                  aria-pressed={on}
                  data-answer-state={on?'selected':'neutral'}
                  className={`answer-option flex items-center gap-3.5 rounded-[6px] border p-4 text-left text-base disabled:opacity-50 ${
                    on ? 'border-practice bg-practice-soft text-ink' : 'border-opt-border bg-opt-bg text-ink hover:border-ink'
                  }`}
                >
                  <span
                    className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border border-ink font-mono text-xs ${
                      on ? 'bg-ink text-paper' : 'bg-transparent text-ink'
                    }`}
                  >
                    {LETTERS[i]}
                  </span>
                  <span>{text === null ? 'Option unavailable in source' : <SourceQuestionText text={q.options_markup?.[i] ?? text} />}</span>
                </button>
              )
            })}
          </AnswerOptions>

          <div className="mt-4">
            <QuestionReport key={q.id+String(mock.paper_id)} qid={q.id} paperId={mock.paper_id}/>
          </div>

          <div className="exam-sheet-navigation mt-7 flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => { const next=Math.max(0,at-1); setAt(next); persistAnswer(q.id,picks[q.id]??null,!!marked[q.id],next) }}
              disabled={at === 0}
              className="rounded-pill border border-ink px-[18px] py-[11px] text-sm font-semibold disabled:opacity-40"
            >
              Previous
            </button>
            <button
              onClick={() => { const next=!marked[q.id]; setMarked((m) => ({ ...m, [q.id]: next })); persistAnswer(q.id,picks[q.id]??null,next,at) }}
              className="rounded-pill border border-prov px-[18px] py-[11px] text-sm font-semibold text-prov"
            >
              {marked[q.id] ? 'Unmark revisit in this test' : 'Revisit in this test'}
            </button>
            <button
              onClick={() => {
                setPicks((p) => {
                  const { [q.id]: _drop, ...rest } = p
                  return rest
                })
                persistAnswer(q.id,null,!!marked[q.id],at)
              }}
              className="px-[18px] py-[11px] text-sm text-secondary"
            >
              Clear
            </button>
            <div className="flex-1" />
            <button
              onClick={() => { const next=Math.min(mock.questions.length-1,at+1); setAt(next); persistAnswer(q.id,picks[q.id]??null,!!marked[q.id],next) }}
              disabled={at === mock.questions.length - 1}
              className="rounded-pill bg-ink px-[22px] py-[11px] text-sm font-semibold text-paper disabled:opacity-40"
            >
              Save &amp; next
            </button>
          </div>
        </section>

        <aside id="mock-answer-sheet" className="exam-answer-sheet fmock-sheet min-w-0 max-w-[380px] flex-[1_1_300px]" aria-label="Answer sheet">
          <div className="answer-sheet-title">Your answer sheet</div>
          <p className="answer-sheet-hint">Select a number to revisit a question.</p>
          <progress className="exam-completion" aria-label="Questions answered" value={answered} max={mock.questions.length}/>
          <div className="flex justify-between border-b border-ink pb-2 font-mono text-xs uppercase tracking-[0.1em] text-muted">
            <span>Progress</span>
            <span>{answered} answered · {nMarked} to revisit</span>
          </div>
          <div className="exam-question-map fmock-map">
            {mock.questions.map((mq, i) => {
              const isAns = picks[mq.id] !== undefined
              const isMark = !!marked[mq.id]
              const cur = i === at
              const cls = 'fmock-cell' + (isMark ? ' is-mark' : isAns ? ' is-ans' : '') + (cur ? ' is-cur' : '')
              return (
                <button
                  key={mq.id}
                  aria-label={`Question ${i + 1}, ${isAns ? 'answered' : 'unanswered'}${isMark ? ', marked to revisit in this test' : ''}`}
                  aria-current={cur ? 'step' : undefined}
                  onClick={() => { setAt(i); persistAnswer(mq.id,picks[mq.id]??null,!!marked[mq.id],i) }}
                  className={cls}
                >
                  {i + 1}
                </button>
              )
            })}
          </div>
          <div className="fmock-legend">
            <span><i className="is-ans" />Answered · {answered}</span>
            <span><i className="is-mark" />Marked · {mock.questions.filter((mq) => marked[mq.id]).length}</span>
            <span><i />Not answered · {mock.questions.length - answered}</span>
          </div>
          <button type="button" onClick={() => setConfirmSubmit(true)} disabled={busy} className="fmock-sheet-submit disabled:opacity-50">{busy ? 'Submitting…' : 'Submit paper'}</button>
        </aside>
      </div>
    </div>
  )
}
