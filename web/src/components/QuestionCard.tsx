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
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useCanQuickFix, useIsStaff } from '../hooks/useIsStaff'
import { submitAnswer, type AnswerResult, type Question } from '../lib/api'
import { reviewRequest } from '../lib/review'
import { SourceQuestionContext, SourceQuestionText } from './SourceQuestionText'
import { isQuestionInLocalVault, removeBankQuestionFromVault, saveBankQuestionToVault } from '../lib/vault'
import type { QuickFixQuestion, QuickFixResult } from './QuickFixCardEditor'

const InlineQuestionFixer = lazy(() => import('./InlineQuestionFixer'))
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
export default function QuestionCard({ q: initialQ, num, onAnswered, onNext, submit, initialSessionAnswer, onReset }: { q: Question; num?: number; onAnswered?: (result?: AnswerResult, picked?: number) => void; onNext?:()=>void; submit?: (index: number) => Promise<AnswerResult>; initialSessionAnswer?: { picked: number; result: AnswerResult } | null; onReset?: () => void }) {
  const [q, setQ] = useState<Question>(initialQ)
  const [picked, setPicked] = useState<number | null>(() => initialSessionAnswer?.picked ?? null)
  const [result, setResult] = useState<AnswerResult | null>(() => initialSessionAnswer?.result ?? null)
  const [busy, setBusy] = useState(false)
  const [answerError, setAnswerError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [savedNotice, setSavedNotice] = useState<{ message: string; undoRev?: number } | null>(null)
  const [undoBusy, setUndoBusy] = useState(false)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [confirmError, setConfirmError] = useState('')
  const [vaulted, setVaulted] = useState(() => isQuestionInLocalVault(initialQ.id))
  const [vaultBusy, setVaultBusy] = useState(false)
  const [heldState, setHeldState] = useState(Boolean(initialQ.held))
  const [holdBusy, setHoldBusy] = useState(false)
  const [holdError, setHoldError] = useState('')
  const menuWrap = useRef<HTMLDivElement>(null)
  const menuBtn = useRef<HTMLButtonElement>(null)

  const prevQidRef = useRef(initialQ.id)
  useEffect(() => {
    setQ(initialQ)
    setHeldState(Boolean(initialQ.held))
    setEditOpen(false)
    setSavedNotice(null)
    if (prevQidRef.current !== initialQ.id) {
      prevQidRef.current = initialQ.id
      setPicked(initialSessionAnswer?.picked ?? null)
      setResult(initialSessionAnswer?.result ?? null)
      setViewed(false)
      setAnswerError('')
      setReportOpen(false)
      setHoldError('')
      setConfirmError('')
    }
  }, [initialQ, initialSessionAnswer])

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
      onAnswered?.(res, i)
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
      const path = heldState
        ? `/admin/bank/questions/${encodeURIComponent(q.id)}/release`
        : `/admin/bank/questions/${encodeURIComponent(q.id)}/hold`
      const reason = heldState ? 'Released from card by admin' : 'Marked for review by admin'
      await reviewRequest(path, { reason })
      const nextHeld = !heldState
      setHeldState(nextHeld)
      setQ((prev) => ({ ...prev, held: nextHeld }))
      window.dispatchEvent(new Event('ism-content-change'))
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
  const cardStatus = answerStatus(q.answer_source, {
    reviewed: q.reviewed_derived,
    disputed: q.key_disputed,
    defect: q.source_defect,
    questionType: q.type,
    statusOverride: q.answer_status,
  })
  const isStaff = useIsStaff()
  const canQuickFix = useCanQuickFix()
  const location = useLocation()
  const inferredCollectionId = useMemo(() => {
    const m = location.pathname.match(/^\/exams\/([^/]+)/)
    return m ? decodeURIComponent(m[1]) : null
  }, [location.pathname])
  const adminFixHref = useMemo(() => {
    const p = new URLSearchParams({ tab: 'retag', tag_q: q.id, tag_issue: 'all', tag_selected: q.id })
    if (q.source_appearance?.paper_id) p.set('tag_paper', q.source_appearance.paper_id)
    return '/admin/bank?' + p.toString()
  }, [q.id, q.source_appearance?.paper_id])

  function applyQuickFix(updated: QuickFixQuestion) {
    setQ((prev) => ({
      ...prev,
      question: updated.question,
      question_markup: updated.question_markup,
      direction: updated.direction,
      passage: updated.passage,
      options: updated.options,
      options_markup: updated.options_markup,
      answer_source: (updated.answer_source || 'none') as Question['answer_source'],
      answer_status: (updated.answer_status || prev.answer_status) as Question['answer_status'],
      held: updated.status === 'held',
      key_disputed: updated.key_disputed,
      dispute_note: updated.dispute_note,
      taxonomy_subject_id: updated.subject_id,
      taxonomy_subject: updated.subject_label,
      taxonomy_topic_id: updated.topic_id,
      taxonomy_topic: updated.topic_label,
    }))
    setHeldState(updated.status === 'held')
    setPicked(null)
    setResult(null)
    setViewed(false)
    onReset?.()
  }

  async function handleQuickConfirm(answerIndex?: number) {
    if (confirmBusy) return
    setConfirmBusy(true)
    setConfirmError('')
    try {
      const payload: Record<string, unknown> = {
        appearance_id: null,
        answer_source: 'key',
        key_disputed: false,
        resolve_open_reports: true,
        reason:
          typeof answerIndex === 'number'
            ? `Confirmed answer ${LETTERS[answerIndex] || answerIndex + 1} via 1-click admin bar`
            : 'Confirmed suggested answer via 1-click admin bar',
      }
      if (typeof answerIndex === 'number') payload.answer_index = answerIndex
      const res = await reviewRequest<QuickFixResult>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/quick-fix`,
        payload,
      )
      applyQuickFix(res.item)
      setEditOpen(false)
      setSavedNotice({
        message:
          typeof answerIndex === 'number'
            ? `Confirmed as ${LETTERS[answerIndex]} — live everywhere`
            : 'Answer confirmed — live everywhere',
        undoRev: res.previous_revision_no,
      })
    } catch (err) {
      setConfirmError((err as Error).message || 'Could not confirm answer.')
    } finally {
      setConfirmBusy(false)
    }
  }

  function handleInlineSaved(res: QuickFixResult) {
    applyQuickFix(res.item)
    setEditOpen(false)
    setSavedNotice({ message: 'Saved — live everywhere', undoRev: res.previous_revision_no })
  }

  async function handleUndoInline() {
    if (!savedNotice?.undoRev || undoBusy) return
    setUndoBusy(true)
    try {
      const res = await reviewRequest<{ item: QuickFixQuestion }>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/revert-revision`,
        { revision_no: savedNotice.undoRev },
      )
      applyQuickFix(res.item)
      setSavedNotice({ message: 'Undone — restored previous version' })
    } catch {
      setSavedNotice({ message: 'Could not undo — open Edit → History to restore' })
    } finally {
      setUndoBusy(false)
    }
  }

  // The context (topic, key, source) is part of the answer: it shows once the
  // learner has answered or revealed, and straight away when there is nothing to answer.
  const revealed = !!result || viewed || isWritten || !answerable
  const appearancesLabel = 'All ' + q.times_asked + ' appearances ↗'

  return (
    <article id={'question-'+q.id} data-protected-content="true" data-question-type={isWritten ? 'written' : 'mcq'} className={'qc compact-question q-sheet-card mb-4' + (isWritten ? ' qc--written' : '')}>
      <div className="qc-head">
        {num !== undefined && <span className="qc-num">{num}</span>}
        <div className="qc-body">
          <div className="q-stem qc-stem">
            <SourceQuestionContext direction={q.direction} passage={q.passage} />
            <SourceQuestionText formatEnumerations instruction={[q.direction,q.question].filter(Boolean).join(' ')} text={q.question_markup ?? q.question} />
          </div>
          {q.figure_image_url && <ZoomableFigure src={q.figure_image_url} alt="Original scanned figure or chart for this question" />}
        </div>
        <div className="flex shrink-0 items-start gap-1">
          {canQuickFix && (
            <button
              type="button"
              aria-expanded={editOpen}
              onClick={() => {
                setEditOpen((o) => !o)
                setSavedNotice(null)
              }}
              title="Edit this question or answer right here"
              className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                editOpen
                  ? 'border-ink bg-ink text-paper'
                  : 'border-hairline bg-card text-ink hover:border-ink'
              }`}
            >
              {editOpen ? 'Close' : '✎ Edit'}
            </button>
          )}
          <div ref={menuWrap} className="qc-menu-wrap">
            <button ref={menuBtn} type="button" className={'qc-menu-btn' + (menuOpen ? ' is-open' : '')} aria-label="More actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}>⋯</button>
            {menuOpen && (
              <div className="qc-menu" role="menu">
                <button type="button" role="menuitem" className="qc-menu-item" disabled={vaultBusy} onClick={() => void toggleVault()}>
                  {vaulted ? '✓ Saved to vault' : 'Save to vault'}
                </button>
                <Link role="menuitem" className="qc-menu-item" to={scopeLink(`/bank/${q.id}`)} onClick={() => setMenuOpen(false)}>Open question page</Link>
                <button type="button" role="menuitem" className="qc-menu-item" onClick={() => { setReportOpen(true); setMenuOpen(false) }}>Report a problem</button>
                {canQuickFix && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qc-menu-item"
                    onClick={() => {
                      setEditOpen(true)
                      setSavedNotice(null)
                      setMenuOpen(false)
                    }}
                  >
                    ✎ Edit question here
                  </button>
                )}
                {isStaff && (
                  <button type="button" role="menuitem" className="qc-menu-item" disabled={holdBusy} onClick={() => void toggleReviewHold()}>
                    {heldState ? '✓ Marked for review (Release)' : '⚑ Mark for review'}
                  </button>
                )}
                {isStaff && !canQuickFix && <Link role="menuitem" className="qc-menu-item" to={adminFixHref} target="_blank" rel="noreferrer" onClick={() => setMenuOpen(false)}>✎ Fix in admin ↗</Link>}
              </div>
            )}
          </div>
        </div>
      </div>

      {savedNotice && (
        <div role="status" className="qc-indent mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-100">
          <span>✓ {savedNotice.message}</span>
          <div className="flex items-center gap-2">
            {savedNotice.undoRev && (
              <button
                type="button"
                disabled={undoBusy}
                onClick={() => void handleUndoInline()}
                className="rounded-md border border-emerald-600/40 bg-white px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/50 dark:bg-emerald-900/60 dark:text-emerald-100 dark:hover:bg-emerald-900"
              >
                {undoBusy ? 'Undoing…' : 'Undo'}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setSavedNotice(null)}
              className="text-emerald-800/70 hover:text-emerald-950 dark:text-emerald-200/80 dark:hover:text-emerald-50"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {editOpen && (
        <div className="qc-indent">
          <Suspense
            fallback={
              <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-3.5 text-xs text-muted">
                Opening editor…
              </div>
            }
          >
            <InlineQuestionFixer
              canonicalId={q.id}
              collectionId={inferredCollectionId}
              paperHint={q.source_appearance?.paper_id}
              onSaved={handleInlineSaved}
              onCancel={() => setEditOpen(false)}
            />
          </Suspense>
        </div>
      )}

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

      {q.options.length > 0 && (() => {
        const correctText = result && result.answer_index != null ? (q.options[result.answer_index]?.trim() ?? null) : null
        const correctIndices = result && result.answer_index != null
          ? q.options.reduce<number[]>((acc, opt, idx) => {
              if (idx === result.answer_index || (correctText && opt?.trim() === correctText)) acc.push(idx)
              return acc
            }, [])
          : []
        return <>
        <AnswerOptions className="qc-options">
          {q.options.map((text, i) => {
            const isCorrect = correctIndices.includes(i)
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
        {correctIndices.length > 1 && (
          <p className="qc-indent mt-1.5 text-xs text-secondary">
            Original paper printed this option more than once ({correctIndices.map(idx => LETTERS[idx]).join(' & ')}); all matching choices are credited.
          </p>
        )}
      </>
      })()}

      {answerError && (
        <p role="alert" className="qc-indent text-sm text-mypick">
          {answerError}
          {/sign in/i.test(answerError) && (
            <>
              {' '}
              <Link
                to={`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                className="font-semibold text-link underline"
              >
                Sign in free →
              </Link>
            </>
          )}
        </p>
      )}
      {!isWritten && !answerable && q.options.length > 0 && (
        <p className="qc-indent text-sm text-muted">This question is held for review or has no usable answer yet. Browse its source, compare the evidence or suggest a correction.</p>
      )}

      {q.type==='mcq'&&<div className="qc-indent qc-panel"><PracticeAnswerPanel secondaryActions={revealed ? actions : undefined} options={q.options} chosenText={picked !== null ? q.options[picked] ?? null : null} showNext={false} qid={q.id} question={q.question} taxonomyTopicId={q.taxonomy_topic_id} currentAffairsMeta={q.current_affairs_meta} context={{reviewed:q.reviewed_derived,disputed:q.key_disputed,defect:q.source_defect,statusOverride:q.answer_status}} result={result} topic={[q.taxonomy_subject,q.taxonomy_topic].filter(Boolean).join(" / ")} paperId={source?.paper_id} year={source?.year ?? q.first_year ?? q.last_year} available={answerable} disabled={busy} onBusy={setBusy} onViewed={setViewed} onRetry={()=>{setPicked(null);setResult(null);onReset?.()}} onNext={onNext}/></div>}
      {canQuickFix && !isWritten && q.options.length > 0 && !editOpen && (cardStatus.status === 'needs-review' || cardStatus.status === 'unsolved') && (
        <div
          className="qc-indent mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50/90 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
          role="region"
          aria-label="Quick answer confirmation"
        >
          <span className="font-bold">
            {cardStatus.status === 'unsolved' ? 'No answer yet:' : 'Needs review:'}
          </span>
          {cardStatus.status === 'needs-review' && (
            <button
              type="button"
              disabled={confirmBusy}
              onClick={() => void handleQuickConfirm()}
              className="rounded-md bg-emerald-600 px-2.5 py-1 font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              {confirmBusy
                ? 'Saving…'
                : result?.answer_index != null && LETTERS[result.answer_index]
                  ? `✓ Confirm ${LETTERS[result.answer_index]}`
                  : '✓ Confirm suggested'}
            </button>
          )}
          <span className="text-amber-900/80 dark:text-amber-200/80">
            {cardStatus.status === 'needs-review' ? 'Or set right:' : 'Set right answer:'}
          </span>
          <span className="inline-flex items-center gap-1">
            {q.options.map((_, idx) => (
              <button
                key={idx}
                type="button"
                disabled={confirmBusy}
                onClick={() => void handleQuickConfirm(idx)}
                title={`Set ${LETTERS[idx]} as confirmed right answer`}
                className="inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-amber-400/80 bg-card px-2 font-mono text-xs font-bold text-ink hover:border-emerald-600 hover:bg-emerald-600 hover:text-white disabled:opacity-50"
              >
                {LETTERS[idx]}
              </button>
            ))}
          </span>
          {confirmError && (
            <span className="w-full text-[11.5px] font-semibold text-rose-800 dark:text-rose-300">
              {confirmError}{' '}
              {/authenticator|account security|mfa/i.test(confirmError) && (
                <Link to="/account/security" className="underline">
                  Unlock authenticator →
                </Link>
              )}
            </span>
          )}
        </div>
      )}
      {isWritten&&<div className="qc-indent qc-warn">
        <strong>✎ Written question · reading only.</strong> For reading and exam-pattern reference; no options or answer key apply.
        <div className="mt-1">{actions}</div>
      </div>}

      {revealed && (
        <div className="qc-after qc-indent">
          <AtlasQuestionLinks qid={q.id} links={q.atlas_links||[]} context={q.type==='mcq'&&['official','verified'].includes(q.answer_status||'')}/>
          <div className="qc-meta">
            {(q.taxonomy_topic || q.taxonomy_subject) && <span className="qc-topic">{questionTopicLabel(q, inferredCollectionId || undefined)}</span>}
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
              {q.sittings && q.sittings.length > 0 && (
                <span className="mt-1 flex flex-wrap items-center gap-1.5" aria-label="Asked in SSC shifts">
                  {q.sittings.slice(0, 3).map((sit) => (
                    <span
                      key={sit}
                      className="inline-flex items-center rounded-md border border-hairline bg-paper px-2 py-0.5 text-[11px] font-medium text-secondary"
                    >
                      Asked in {sit}
                    </span>
                  ))}
                  {q.sittings.length > 3 && (
                    <span className="text-[11px] font-semibold text-secondary">
                      +{q.sittings.length - 3} more shifts
                    </span>
                  )}
                </span>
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
