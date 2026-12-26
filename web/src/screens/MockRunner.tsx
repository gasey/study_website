import '../styles/finna-mock.css'
import {prepareMock,type MockReady} from '../lib/mockReady'
import {getSharedTest,mockResumePath} from '../lib/sharedTests'
import {AnswerOptions,AnswerLayoutControl} from '../components/AnswerLayout'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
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
  type MockResult,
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

export default function MockRunner() {
  const { id: collectionId = '',testId } = useParams()
  const isRevisionMock = collectionId === 'revision-mock'
  const backTo=testId?'/tests/'+encodeURIComponent(testId):isRevisionMock?'/revise':'/exams/'+collectionId
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sectionPath = searchParams.get('section') || undefined
  const paperId = searchParams.get('paper') || undefined
  const requestedSimulation = searchParams.get('simulation') === 'full'
  const answerMode = searchParams.get('mode') === 'derived' ? 'derived-practice' : 'official'
  const paperMode = requestedSimulation && !!paperId && answerMode === 'official' ? 'full' : 'practice'
  const requestedCount = Number(searchParams.get('count') || 0)
  const requestedMinutes = Number(searchParams.get('minutes') || 0)
  const rawNeg = searchParams.get('neg')
  const requestedMarksWrong = rawNeg !== null && rawNeg !== '' ? Number(rawNeg) : undefined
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
  const [saveError, setSaveError] = useState<string | null>(null)
  const [loadingSlow, setLoadingSlow] = useState(false)
  const submitted = useRef(false)
  const saveQueue = useRef(Promise.resolve())

  const matches=(m:MockSession)=>testId?m.learning_test_id===testId:!m.learning_test_id&&m.collection_id===collectionId&&(m.paper_id??undefined)===paperId&&(paperId||(m.section_path??undefined)===sectionPath)&&m.answer_mode===answerMode&&(m.paper_mode||'practice')===paperMode
  function restore(m:MockSession,title?:string) {
    setError(null);setMock(m);setReady(null);setLeft(m.seconds_remaining)
    setPicks(m.saved_answers||{});setMarked(Object.fromEntries((m.marked_questions||[]).map(id=>[id,true])));setAt(m.current_position||0)
    setPaperTitle(title||m.learning_test_title||'Resume timed practice')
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
        const collection=!testId?await getCollection(collectionId):null
        if(dead||run!==generation.current)return
        if(collection&&isLaterExamCollection(collection)){navigate('/exams/'+encodeURIComponent(collectionId)+'?view=papers',{replace:true});return}
        const readiness=paperMode==='full'&&paperId?await getPaperReadiness(collectionId,paperId):null
        const prepared=prepareMock({collectionId,collection,shared,paperId,sectionPath,answerMode,paperMode,requestedCount,requestedMinutes,requestedMarksWrong,readiness})
        if(!dead&&run===generation.current){setReady(prepared);setLoadingSlow(false)}
      }catch(e){if(!dead&&run===generation.current)setError((e as Error).message)}finally{window.clearTimeout(slowTimer)}
    })()
    const reset=()=>{generation.current++;setReady(null);setMock(null);setRetry(n=>n+1)}
    window.addEventListener('ism-auth-change',reset);window.addEventListener('ism-auth-expired',reset)
    return()=>{dead=true;generation.current++;window.clearTimeout(slowTimer);window.removeEventListener('ism-auth-change',reset);window.removeEventListener('ism-auth-expired',reset)}
  },[collectionId,testId,sectionPath,paperId,answerMode,paperMode,requestedCount,requestedMinutes,navigate,retry])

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

  const persistAnswer = (question_id: string, chosen_index: number | null, isMarked: boolean, position: number) => {
    if (!mock) return
    const run=generation.current
    saveQueue.current = saveQueue.current.then(async () => {
      if(run!==generation.current)return
      try {
        await saveMockAnswer(mock.id,{question_id,chosen_index,marked:isMarked,position})
        if(run===generation.current)setSaveError(null)
      } catch (e) { if(run===generation.current)setSaveError(`Could not save this answer yet: ${(e as Error).message}`) }
    })
  }

  const send = useCallback(async () => {
    if (!mock || submitted.current) return
    submitted.current = true
    const run=generation.current
    setBusy(true)
    try {
      await saveQueue.current
      if(run!==generation.current)return
      const saved=await submitMock(mock.id,Object.entries(picks).map(([question_id,chosen_index])=>({question_id,chosen_index}))).catch(async error=>{try{return await getMockResult(mock.id)}catch{throw error}})
      if(run!==generation.current)return
      setResult(saved)
      window.dispatchEvent(new Event('ism-mock-change'))
      navigate('/results/'+saved.id,{replace:true})
    } catch (e) {
      if(run===generation.current){setError((e as Error).message);submitted.current=false}
    } finally {
      if(run===generation.current)setBusy(false)
    }
  }, [mock, picks,navigate])

  async function discardOpenMock() {
    if (!mock || busy) return
    setBusy(true)
    setError(null)
    try {
      await cancelMock(mock.id)
      window.dispatchEvent(new Event('ism-mock-change'))
      navigate(backTo, { replace: true })
    } catch (e) {
      setError((e as Error).message || 'Could not cancel this mock.')
      setBusy(false)
    }
  }

  // Tick for display, and auto-submit at zero so an abandoned tab still
  // produces a result rather than an orphaned open session.
  useEffect(() => {
    if (!mock || result) return
    const t = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          clearInterval(t)
          void send()
          return 0
        }
        return s - 1
      })
    }, 1000)
    return () => clearInterval(t)
  }, [mock, result, send])

  if (error && !ready) {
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
  if (ready) return <main className="mx-auto max-w-3xl px-6 py-12">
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
  </main>
  if (!mock) return <div className="mx-auto max-w-shell px-6 py-12 label">{loadingSlow ? <><p>This paper is taking longer than expected. Check your connection, then reload to resume.</p><button onClick={() => window.location.reload()} className="mt-4 rounded-pill border border-ink px-4 py-2 text-sm font-semibold">Reload paper</button></> : 'Preparing your paper…'}</div>

  const q = mock.questions[at]
  const answered = Object.keys(picks).length
  const nMarked = Object.values(marked).filter(Boolean).length
  const low = left <= 60

  return (
    <div className="exam-session">
      {/* Sticky dark bar, markup line 579. */}
      <div className="exam-session-bar fmock-bar sticky top-0 z-40 text-paper">
        <div className="mx-auto flex max-w-shell flex-wrap items-center gap-x-5 gap-y-2.5 px-6 py-2.5">
          <Link to={backTo} className="text-sm font-medium text-[#D9D0BF]">
            ← Exit
          </Link>
          {!confirmCancel ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmCancel(true)}
              className="rounded-md border border-white/25 px-2.5 py-1 text-xs font-semibold text-[#E5DEC9] hover:border-rose-400 hover:text-white disabled:opacity-50"
            >
              Cancel mock
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-950/90 px-2.5 py-1 text-xs text-white border border-rose-400/50">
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
          <span className="fmock-mark" aria-hidden="true">Finna<i>.</i></span>
          <div className="min-w-0 flex-[1_1_280px]">
            <div className="font-display text-md font-medium">{paperTitle}</div>
            <div className="font-mono text-xs text-[#BDB3A0]">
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
            onClick={send}
            disabled={busy}
            className="fmock-submit disabled:opacity-50"
          >
            {busy ? 'Submitting…' : 'Submit paper'}
          </button>
        </div>
      </div>

      {saveError && <p role="status" className="mx-auto mt-3 max-w-shell rounded-[8px] border border-mypick bg-mypick-soft px-4 py-2 text-sm text-mypick">{saveError} Keep this page open and try again before submitting.</p>}

      {!!mock.excluded_presentations&&<p className="mx-auto mt-3 max-w-shell rounded-[8px] border border-hairline bg-paper px-4 py-2 text-sm">{mock.excluded_presentations} source appearances were excluded because their options or context could not be safely mapped. This test scores only the displayed questions.</p>}

      <main className="exam-session-layout mx-auto flex max-w-shell flex-wrap items-start gap-10 px-6 pb-24 pt-8">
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
                  onClick={() => { setPicks((p) => ({ ...p, [q.id]: i })); persistAnswer(q.id,i,!!marked[q.id],at) }}
                  aria-pressed={on}
                  data-answer-state={on?'selected':'neutral'}
                  className={`answer-option flex items-center gap-3.5 rounded-[6px] border p-4 text-left text-base ${
                    on ? 'border-ink bg-[#EDE5D4]' : 'border-opt-border bg-opt-bg hover:border-ink'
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

        <aside className="exam-answer-sheet fmock-sheet min-w-0 max-w-[380px] flex-[1_1_300px]" aria-label="Answer sheet">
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
          <button type="button" onClick={send} disabled={busy} className="fmock-sheet-submit disabled:opacity-50">{busy ? 'Submitting…' : 'Submit paper'}</button>
        </aside>
      </main>
    </div>
  )
}
