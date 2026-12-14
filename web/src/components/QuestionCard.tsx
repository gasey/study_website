import QuestionReport from './QuestionReport'
import AtlasQuestionLinks from './AtlasQuestionLinks'
import {answerStatus} from '../lib/answerStatus'
import PracticeAnswerPanel from './PracticeAnswerPanel'
import { CurrentAffairsBadge, CurrentAffairsPreAnswerCard } from './CurrentAffairsBadge'
import { ZoomableFigure } from './ZoomableFigure'
import {questionTopicLabel} from '../lib/questionLabels'
import {formatQuestionSource, resolveQuestionGuide} from '../lib/questionGuideLink'
import {savePracticePosition} from '../lib/learning'
import AnswerProvenance from './AnswerProvenance'
import {scopeLink} from '../lib/examScope'
import {QuestionActions, questionLink} from './QuestionActions'
import {AnswerOptions} from './AnswerLayout'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useIsStaff } from '../hooks/useIsStaff'
import { submitAnswer, type AnswerResult, type Question } from '../lib/api'
import { SourceQuestionContext, SourceQuestionText } from './SourceQuestionText'
import { isQuestionInLocalVault, removeBankQuestionFromVault, saveBankQuestionToVault } from '../lib/vault'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

/** Question card (design_handoff_finna_redesign → QuestionCard, Dec 2026).
 *  Before answering it shows only the number, passage, stem, options and a ⋯ menu.
 *  The topic, key label, Discuss link and source footer appear after the answer.
 *  The answer logic (submit, reveal, retry, explanation) is unchanged from the
 *  earlier card, which docs/DESIGN-FIDELITY.md describes. Pre-answer warnings
 *  (disputed key, source defects, written-only) are kept because they change how
 *  the question should be read. */
/** `submit` lets a caller record the answer with its own context (exam, paper,
 *  section). Without it the answer is recorded as plain practice. */
export default function QuestionCard({ q, num, onAnswered, onNext, submit }: { q: Question; num?: number; onAnswered?: (result?: AnswerResult) => void; onNext?:()=>void; submit?: (index: number) => Promise<AnswerResult> }) {
  const [picked, setPicked] = useState<number | null>(null)
  const [result, setResult] = useState<AnswerResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [answerError, setAnswerError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [vaulted, setVaulted] = useState(() => isQuestionInLocalVault(q.id))
  const [vaultBusy, setVaultBusy] = useState(false)
  const [heldState, setHeldState] = useState(Boolean(q.held))
  const [holdBusy, setHoldBusy] = useState(false)
  const [holdError, setHoldError] = useState('')
  const menuWrap = useRef<HTMLDivElement>(null)
  const menuBtn = useRef<HTMLButtonElement>(null)

  const sending=useRef(false)
  const [viewed,setViewed]=useState(false)
  async function pick(i: number) {
    if (result || busy || viewed || sending.current || !answerable) return
    sending.current=true
    setAnswerError('')
    setPicked(i)
    setBusy(true)
    try {
      const res = submit ? await submit(i) : await submitAnswer(q.id, i)
      setResult(res)
      void savePracticePosition(q.id).catch(()=>{})
      onAnswered?.(res)
    } catch (error) {
      setAnswerError(error instanceof Error ? error.message : 'Answer could not be checked. Please try again.')
      setPicked(null) // let them try again rather than stranding a selection
    } finally {
      sending.current=false;setBusy(false)
    }
  }

  useEffect(() => {
    setVaulted(isQuestionInLocalVault(q.id))
    const sync = () => setVaulted(isQuestionInLocalVault(q.id))
    window.addEventListener('finna-vault-change', sync)
    return () => window.removeEventListener('finna-vault-change', sync)
  }, [q.id])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => { if (!menuWrap.current?.contains(e.target as Node)) setMenuOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); menuBtn.current?.focus() } }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [menuOpen])

  async function toggleVault() {
    if (vaultBusy) return
    setVaultBusy(true)
    try {
      if (vaulted) { await removeBankQuestionFromVault(q.id); setVaulted(false) }
      else { await saveBankQuestionToVault(q); setVaulted(true) }
    } finally { setVaultBusy(false); setMenuOpen(false) }
  }

  async function toggleReviewHold() {
    if (holdBusy) return
    setHoldBusy(true)
    setHoldError('')
    try {
      const endpoint = heldState
        ? `/api/admin/bank/questions/${encodeURIComponent(q.id)}/release`
        : `/api/admin/bank/questions/${encodeURIComponent(q.id)}/hold`
      const reason = heldState ? 'Released from card by admin' : 'Marked for review by admin'
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (!res.ok) {
        const msg = await res.text().catch(() => '')
        throw new Error(msg || `Request failed (${res.status})`)
      }
      setHeldState(!heldState)
    } catch (err) {
      setHoldError(err instanceof Error ? err.message : 'Could not update review hold.')
    } finally {
      setHoldBusy(false)
      setMenuOpen(false)
    }
  }

  const source = q.source_appearance
  const answerable = !q.held && q.answer_source !== 'none' && !['duplicate-options','unresolved-source'].includes(q.source_defect||'')
  const sourceNote = q.source_defect === 'correct-option-added'
    ? 'Source correction · none of the printed choices is correct. A clearly labelled practice answer was added; it is not an option from the original paper.'
    : q.source_defect === 'diagram-not-embedded'
      ? 'Diagram note · the figure artwork is in the original PDF, not embedded here. Open the source PDF before answering.'
      : null

  const sourceInfo = useMemo(
    () => formatQuestionSource(q),
    [q.source_appearance, q.first_year, q.last_year],
  )
  const guideMatch = useMemo(
    () => resolveQuestionGuide(q),
    [q.taxonomy_subject_id, q.taxonomy_topic_id, q.taxonomy_subtopic_id, q.subject, q.topic, q.question],
  )
  const actions = <QuestionActions questionType={q.type} qid={q.id} context={{paper_id:q.source_appearance?.paper_id}} answeredSignal={result}/>

  const isWritten = q.type !== 'mcq'
  const isStaff = useIsStaff()
  const adminFixHref = useMemo(() => {
    const p = new URLSearchParams({ tab: 'retag', tag_q: q.id, tag_issue: 'all', tag_selected: q.id })
    if (q.source_appearance?.paper_id) p.set('tag_paper', q.source_appearance.paper_id)
    return '/admin/bank?' + p.toString()
  }, [q.id, q.source_appearance?.paper_id])

  // The context (topic, key, source) is part of the answer: it shows once the
  // learner has answered or revealed, and straight away when there is nothing to answer.
  const revealed = !!result || viewed || isWritten || !answerable
  const appearancesLabel = 'All ' + q.times_asked + ' appearances ↗'

  return (
    <article id={'question-'+q.id} data-question-type={isWritten ? 'written' : 'mcq'} className={'qc compact-question q-sheet-card mb-4' + (isWritten ? ' qc--written' : '')}>
      <div className="qc-head">
        {num !== undefined && <span className="qc-num">{num}</span>}
        <div className="qc-body">
          <div className="q-stem qc-stem">
            <SourceQuestionContext direction={q.direction} passage={q.passage} />
            <SourceQuestionText formatEnumerations instruction={[q.direction,q.question].filter(Boolean).join(' ')} text={q.question_markup ?? q.question} />
          </div>
          {q.figure_image_url && <ZoomableFigure src={q.figure_image_url} alt="Original scanned figure or chart for this question" />}
        </div>
        <div ref={menuWrap} className="qc-menu-wrap">
          <button ref={menuBtn} type="button" className={'qc-menu-btn' + (menuOpen ? ' is-open' : '')} aria-label="More actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}>⋯</button>
          {menuOpen && (
            <div className="qc-menu" role="menu">
              <button type="button" role="menuitem" className="qc-menu-item" disabled={vaultBusy} onClick={() => void toggleVault()}>
                {vaulted ? '✓ Saved to vault' : 'Save to vault'}
              </button>
              <Link role="menuitem" className="qc-menu-item" to={scopeLink(`/bank/${q.id}`)} onClick={() => setMenuOpen(false)}>Open question page</Link>
              <button type="button" role="menuitem" className="qc-menu-item" onClick={() => { setReportOpen(true); setMenuOpen(false) }}>Report a problem</button>
              {isStaff && (
                <button type="button" role="menuitem" className="qc-menu-item" disabled={holdBusy} onClick={() => void toggleReviewHold()}>
                  {heldState ? '✓ Marked for review (Release)' : '⚑ Mark for review'}
                </button>
              )}
              {isStaff && <Link role="menuitem" className="qc-menu-item" to={adminFixHref} target="_blank" rel="noreferrer" onClick={() => setMenuOpen(false)}>✎ Fix in admin ↗</Link>}
            </div>
          )}
        </div>
      </div>

      {reportOpen && <div className="qc-indent"><QuestionReport key={q.id+String(source?.paper_id)} qid={q.id} paperId={source?.paper_id} initialOpen/></div>}

      {isStaff && heldState && (
        <p className="qc-indent qc-warn">
          ⚑ Marked for review (admin hold active).{' '}
          <button type="button" className="font-semibold underline" disabled={holdBusy} onClick={() => void toggleReviewHold()}>Release</button>
        </p>
      )}
      {holdError && <p role="alert" className="qc-indent text-sm text-mypick">{holdError}</p>}
      {q.key_disputed && <p className="qc-indent qc-warn qc-warn--wrong">Answer disputed.{q.dispute_note ? ` ${q.dispute_note}` : ''}</p>}
      {!q.key_disputed && revealed && q.dispute_note && <p className="qc-indent qc-warn">⚠ Key note: {q.dispute_note}</p>}
      {sourceNote && <p className="qc-indent qc-warn">{sourceNote}{q.source_defect === 'diagram-not-embedded' && sourceInfo.pdfUrl && <>{' '}<a href={sourceInfo.pdfUrl} target="_blank" rel="noreferrer" className="font-semibold text-link underline">Open PDF ↗</a></>}</p>}
      {!revealed && (
        <CurrentAffairsPreAnswerCard
          meta={q.current_affairs_meta}
          year={source?.year ?? q.last_year ?? q.first_year}
          className="qc-indent mb-3"
        />
      )}

      {q.options.length > 0 && (
        <AnswerOptions className="qc-options">
          {q.options.map((text, i) => {
            const isCorrect = result?.answer_index === i
            const isPick = picked === i
            let cls = 'bg-opt-bg border-opt-border text-ink'
            let mark = ''
            if (result) {
              if (isCorrect) {
                cls = 'bg-keyed-soft border-keyed text-ink'
                const trusted=answerStatus(result.answer_source,{reviewed:q.reviewed_derived,disputed:q.key_disputed,defect:q.source_defect,statusOverride:q.answer_status}).trusted
                mark = trusted?(isPick?'Correct':'Answer'):'Suggested answer'
              } else if (isPick) {
                cls = 'bg-mypick-soft border-mypick text-ink'
                mark = 'Your pick'
              } else {
                cls = 'bg-opt-bg border-opt-border text-opt-muted'
              }
            }
            return (
              <button
                key={i}
                onClick={() => void pick(i)}
                disabled={text === null || !answerable || !!result || busy || viewed}
                aria-pressed={isPick}
                data-answer-state={isCorrect?'correct':result&&isPick?'wrong':isPick?'selected':'neutral'}
                className={`answer-option q-opt-btn flex min-h-[50px] items-center gap-3.5 rounded-[13px] border-[1.5px] px-4 py-2.5 text-left text-[15.5px] leading-snug ${cls} ${
                  result || !answerable || text === null ? 'cursor-default' : 'cursor-pointer'
                }`}
              >
                <span className="q-opt-letter grid h-7 w-7 shrink-0 place-items-center rounded-lg font-mono text-xs font-bold">{LETTERS[i]}</span>
                <span className="flex-1">{text === null ? 'Option text unavailable' : <SourceQuestionText text={q.options_markup?.[i] ?? text} />}</span>
                {/* The prototype marks state with a WORD, not a symbol. */}
                {mark && <span className="q-opt-mark shrink-0 rounded-pill px-2.5 py-0.5 font-mono text-[11px]">{mark}</span>}
              </button>
            )
          })}
        </AnswerOptions>
      )}

      {answerError && <p role="alert" className="qc-indent text-sm text-mypick">{answerError}</p>}
      {!isWritten && !answerable && q.options.length > 0 && (
        <p className="qc-indent text-sm text-muted">This question is held for review or has no usable answer yet. Browse its source, compare the evidence or suggest a correction.</p>
      )}

      {q.type==='mcq'&&<div className="qc-indent qc-panel"><PracticeAnswerPanel secondaryActions={revealed ? actions : undefined} options={q.options} showNext={false} qid={q.id} question={q.question} taxonomyTopicId={q.taxonomy_topic_id} currentAffairsMeta={q.current_affairs_meta} context={{reviewed:q.reviewed_derived,disputed:q.key_disputed,defect:q.source_defect,statusOverride:q.answer_status}} result={result} topic={[q.taxonomy_subject,q.taxonomy_topic].filter(Boolean).join(" / ")} paperId={source?.paper_id} year={source?.year ?? q.first_year ?? q.last_year} available={answerable} disabled={busy} onBusy={setBusy} onViewed={setViewed} onRetry={()=>{setPicked(null);setResult(null)}} onNext={onNext}/></div>}
      {isWritten&&<div className="qc-indent qc-warn">
        <strong>✎ Written question · reading only.</strong> For reading and exam-pattern reference; no options or answer key apply.
        <div className="mt-1">{actions}</div>
      </div>}

      {revealed && (
        <div className="qc-after qc-indent">
          <AtlasQuestionLinks qid={q.id} links={q.atlas_links||[]} context={q.type==='mcq'&&['official','verified'].includes(q.answer_status||'')}/>
          <div className="qc-meta">
            {(q.taxonomy_topic || q.taxonomy_subject) && <span className="qc-topic">{questionTopicLabel(q)}</span>}
            {q.taxonomy_paths?.filter(p=>!p.is_primary).map(p=><Link key={p.subtopic_id||p.topic_id||p.subject_id} to={'/library/subjects/'+encodeURIComponent(p.subject_id)+(p.topic_id?'?topic_id='+encodeURIComponent(p.topic_id):'')} className="qc-topic qc-topic--link">{p.subtopic_label||p.topic_label||p.subject_label}</Link>)}
            {!isWritten && <AnswerProvenance source={q.answer_source} reviewed={q.reviewed_derived} disputed={q.key_disputed} defect={q.source_defect} questionType={q.type} statusOverride={q.answer_status} questionId={q.id} />}
            <CurrentAffairsBadge meta={q.current_affairs_meta} taxonomyTopicId={q.taxonomy_topic_id} year={source?.year ?? q.last_year ?? q.first_year} />
            <span className="qc-spacer" />
            <Link to={scopeLink(questionLink(q.id, {paper_id: source?.paper_id}))} className="qc-discuss">Discuss</Link>
          </div>
          <footer className="sq-ref-bar" aria-label="Question source and concept guide">
            <div className="sq-source-block">
              <span className="sq-source-kicker">Source</span>
              <span className="sq-source-text" title={sourceInfo.label}>{sourceInfo.label}</span>
              {sourceInfo.pdfUrl && (
                <a href={sourceInfo.pdfUrl} target="_blank" rel="noreferrer" className="sq-source-pdf">PDF ↗</a>
              )}
              {q.times_asked > 1 && (
                <Link to={scopeLink(`/bank/${q.id}`)} className="sq-source-repeat">{appearancesLabel}</Link>
              )}
            </div>
            {guideMatch && (
              <Link to={guideMatch.to} state={{ fromQuestion: true }} className={`sq-guide-pill is-${guideMatch.tone}`}>
                <span className="sq-guide-ico" aria-hidden="true">📖</span>
                <span>{guideMatch.label}</span>
                <span aria-hidden="true">→</span>
              </Link>
            )}
          </footer>
        </div>
      )}
    </article>
  )
}
