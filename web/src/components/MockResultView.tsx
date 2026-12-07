import { learnerExplanation } from '../lib/answerStatus'
import { subjectChipClass } from '../lib/subjectChips'
import TestShare from './TestShare'
import QuestionReport from './QuestionReport'
import { ZoomableFigure } from './ZoomableFigure'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { SourceQuestionContext, SourceQuestionText } from './SourceQuestionText'
import { getQuestion, type MockResult, type QuestionDetail } from '../lib/api'

const AdjustedMockResults = lazy(() => import('./AdjustedMockResults'))

export const mmss = (s: number) =>
  `${String(Math.floor(Math.max(0, s) / 60)).padStart(2, '0')}:${String(Math.max(0, s) % 60).padStart(2, '0')}`

type ReviewRow = MockResult['review'][number]

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

function normalizeOptText(s?: string | null) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Interactive 1-click Mistake & Skipped Recovery Drill right inside MockResultView.
 * Lets learners re-attempt every missed or skipped question blind before revealing
 * the explanation, closing the post-mock learning loop without leaving results.
 */
function MistakeRetryModal({
  items,
  onClose,
}: {
  items: ReviewRow[]
  onClose: () => void
}) {
  const [queue, setQueue] = useState<ReviewRow[]>(items)
  const [idx, setIdx] = useState(0)
  const [details, setDetails] = useState<Record<string, QuestionDetail | null>>({})
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [picks, setPicks] = useState<Record<string, number>>({})
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [doneView, setDoneView] = useState(false)

  const current = queue[idx]
  const currentDetail = current ? details[current.question_id] : undefined

  useEffect(() => {
    if (!current) return
    const qid = current.question_id
    if (Object.prototype.hasOwnProperty.call(details, qid)) return
    let dead = false
    setLoadingId(qid)
    getQuestion(qid)
      .then((q) => {
        if (!dead) setDetails((prev) => ({ ...prev, [qid]: q }))
      })
      .catch(() => {
        if (!dead) setDetails((prev) => ({ ...prev, [qid]: null }))
      })
      .finally(() => {
        if (!dead) setLoadingId((cur) => (cur === qid ? null : cur))
      })
    return () => {
      dead = true
    }
  }, [current, details])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight' && !doneView) setIdx((i) => Math.min(queue.length - 1, i + 1))
      else if (e.key === 'ArrowLeft' && !doneView) setIdx((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [queue.length, onClose, doneView])

  const options = currentDetail?.options ?? []
  const answerNorm = normalizeOptText(current?.answer_text)
  const correctIndex = useMemo(() => {
    if (!options.length || !answerNorm) return -1
    const exact = options.findIndex((o) => normalizeOptText(o) === answerNorm)
    return exact
  }, [options, answerNorm])

  const recoveredCount = useMemo(() => {
    let n = 0
    for (const row of queue) {
      const p = picks[row.question_id]
      const qd = details[row.question_id]
      if (p === undefined || !qd?.options?.length) continue
      if (normalizeOptText(qd.options[p]) === normalizeOptText(row.answer_text)) n++
    }
    return n
  }, [queue, picks, details])

  const attemptedCount = useMemo(
    () => queue.filter((r) => picks[r.question_id] !== undefined || revealed[r.question_id]).length,
    [queue, picks, revealed],
  )

  const stillMissed = useMemo(
    () =>
      queue.filter((row) => {
        const p = picks[row.question_id]
        const qd = details[row.question_id]
        if (p === undefined || !qd?.options?.length) return true
        return normalizeOptText(qd.options[p]) !== normalizeOptText(row.answer_text)
      }),
    [queue, picks, details],
  )

  if (!current) return null

  const pickedIdx = picks[current.question_id]
  const isSettled = pickedIdx !== undefined || Boolean(revealed[current.question_id])
  const isPickedCorrect =
    pickedIdx !== undefined &&
    options[pickedIdx] != null &&
    normalizeOptText(options[pickedIdx]) === answerNorm
  const wasSkipped = !current.chosen_text

  return createPortal(
    <div
      className="finna-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="finna-mistake-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mistake-retry-title"
      >
        <div className="finna-help-head">
          <div>
            <div className="finna-eyebrow">
              {doneView
                ? 'Recovery drill complete'
                : `Retry ${idx + 1} of ${queue.length} · Q${current.position + 1} (${wasSkipped ? 'was skipped' : 'was wrong'})`}
            </div>
            <h2 id="mistake-retry-title">
              {doneView ? `Recovered ${recoveredCount} / ${queue.length}` : current.topic_label || 'Recovery drill'}
            </h2>
          </div>
          <button type="button" className="finna-btn finna-btn-quiet" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="mt-2 flex items-center gap-3 text-xs text-secondary">
          <div className="finna-progress flex-1">
            <span style={{ width: `${Math.round((attemptedCount / Math.max(1, queue.length)) * 100)}%` }} />
          </div>
          <span className="font-mono font-semibold text-ink">
            {recoveredCount}/{queue.length} right
          </span>
        </div>

        {doneView ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm leading-relaxed text-secondary">
              {stillMissed.length === 0
                ? 'Clean sweep — you nailed every single missed and skipped question from this mock!'
                : `You recovered ${recoveredCount} of ${queue.length} questions. ${stillMissed.length} still need one more pass.`}
            </p>
            <div className="finna-mistake-foot">
              {stillMissed.length > 0 && (
                <button
                  type="button"
                  className="finna-btn"
                  onClick={() => {
                    setQueue(stillMissed)
                    setIdx(0)
                    setPicks({})
                    setRevealed({})
                    setDoneView(false)
                  }}
                >
                  ↻ Drill remaining {stillMissed.length} again
                </button>
              )}
              <button type="button" className="finna-btn finna-btn-quiet" onClick={onClose}>
                Back to results
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-3">
              <SourceQuestionContext direction={current.direction} passage={current.passage} />
              <p className="mt-1.5 font-display text-md leading-snug">
                <SourceQuestionText text={current.question_markup ?? current.question} />
              </p>
              {current.figure_image_url && (
                <ZoomableFigure
                  src={current.figure_image_url}
                  alt="Original figure shown in this question"
                  className="mt-2.5 block max-w-full overflow-hidden rounded-[8px] border border-hairline bg-paper"
                />
              )}
            </div>

            {loadingId === current.question_id && !options.length ? (
              <p role="status" className="mt-4 text-sm text-muted">
                Loading options…
              </p>
            ) : options.length > 0 ? (
              <div className="mt-3.5 grid gap-2">
                {options.map((opt, oi) => {
                  const isRight = isSettled && oi === correctIndex
                  const isWrong = isSettled && pickedIdx === oi && oi !== correctIndex
                  return (
                    <button
                      key={oi}
                      type="button"
                      disabled={isSettled || opt == null}
                      onClick={() =>
                        setPicks((prev) => ({
                          ...prev,
                          [current.question_id]: oi,
                        }))
                      }
                      className={
                        'flex min-h-11 items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm leading-snug transition disabled:cursor-default ' +
                        (isRight
                          ? 'border-correct bg-correct-soft font-semibold text-ink'
                          : isWrong
                            ? 'border-wrong bg-wrong-soft text-ink'
                            : 'border-hairline bg-paper hover:border-ink')
                      }
                    >
                      <span
                        className={
                          'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ' +
                          (isRight
                            ? 'bg-correct text-white'
                            : isWrong
                              ? 'bg-wrong text-white'
                              : 'bg-card text-secondary')
                        }
                      >
                        {OPTION_LETTERS[oi] ?? oi + 1}
                      </span>
                      <span className="min-w-0 flex-1 break-words">
                        <SourceQuestionText text={currentDetail?.options_markup?.[oi] ?? opt ?? ''} />
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              !isSettled && (
                <div className="mt-3">
                  <button
                    type="button"
                    className="finna-btn finna-btn-quiet"
                    onClick={() => setRevealed((prev) => ({ ...prev, [current.question_id]: true }))}
                  >
                    Reveal answer
                  </button>
                </div>
              )
            )}

            {!isSettled && options.length > 0 && (
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setRevealed((prev) => ({ ...prev, [current.question_id]: true }))}
                  className="text-xs font-semibold text-secondary underline hover:text-ink"
                >
                  Skip &amp; reveal answer
                </button>
              </div>
            )}

            {isSettled && (
              <div className="mt-3 space-y-2">
                <div
                  className={
                    isPickedCorrect
                      ? 'finna-mistake-row finna-mistake-row--correct'
                      : 'finna-mistake-row finna-mistake-row--wrong'
                  }
                >
                  {isPickedCorrect
                    ? '✓ Recovered! You got it right this time.'
                    : `✓ Correct answer: ${current.answer_text || 'Original key unavailable'}`}
                </div>
                {current.chosen_text && !isPickedCorrect && (
                  <p className="text-xs text-muted">
                    Earlier in mock you picked: {current.chosen_text}
                  </p>
                )}
                {current.explanation && (
                  <div className="rounded-xl border border-hairline bg-paper p-3.5 text-sm leading-relaxed text-secondary">
                    <strong className="text-ink">Why: </strong>
                    <SourceQuestionText text={learnerExplanation(current.explanation)} />
                  </div>
                )}
              </div>
            )}

            <div className="finna-mistake-foot">
              <button
                type="button"
                className="finna-btn finna-btn-quiet"
                disabled={idx === 0}
                onClick={() => setIdx((i) => Math.max(0, i - 1))}
              >
                ← Previous
              </button>
              <Link
                to={`/bank/${current.question_id}`}
                className="text-sm font-semibold text-link underline"
                onClick={onClose}
              >
                Open question ↗
              </Link>
              {idx === queue.length - 1 ? (
                <button type="button" className="finna-btn" onClick={() => setDoneView(true)}>
                  Finish drill →
                </button>
              ) : (
                <button
                  type="button"
                  className="finna-btn"
                  onClick={() => setIdx((i) => Math.min(queue.length - 1, i + 1))}
                >
                  Next →
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

/**
 * Focused distraction-free stepper for missed questions (§VII.19.10, ported
 * from ShikshaCom's QuizResult.jsx MistakesReview).
 */
function MistakesReviewModal({
  mistakes,
  onClose,
}: {
  mistakes: ReviewRow[]
  onClose: () => void
}) {
  const [idx, setIdx] = useState(0)
  const current = mistakes[idx]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') setIdx((i) => Math.min(mistakes.length - 1, i + 1))
      else if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mistakes.length, onClose])

  if (!current) return null

  return createPortal(
    <div
      className="finna-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="finna-mistake-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mistake-review-title"
      >
        <div className="finna-help-head">
          <div>
            <div className="finna-eyebrow">
              Reviewing mistake {idx + 1} of {mistakes.length} · Q{current.position + 1}
            </div>
            <h2 id="mistake-review-title">{current.topic_label || 'Past-paper question'}</h2>
          </div>
          <button type="button" className="finna-btn finna-btn-quiet" onClick={onClose}>
            Close
          </button>
        </div>

        <SourceQuestionContext direction={current.direction} passage={current.passage} />
        <p className="mt-2 font-display text-md leading-snug">
          <SourceQuestionText text={current.question_markup ?? current.question} />
        </p>

        {current.chosen_text && (
          <div className="finna-mistake-row finna-mistake-row--wrong">
            ✗ Your pick: <SourceQuestionText text={current.chosen_text} />
          </div>
        )}
        <div className="finna-mistake-row finna-mistake-row--correct">
          ✓ Answer: {current.answer_text || 'Original key unavailable'}
        </div>

        {current.explanation && (
          <div className="mt-3 rounded-xl border border-hairline bg-paper p-3.5 text-sm leading-relaxed text-secondary">
            <strong className="text-ink">Why: </strong>
            <SourceQuestionText text={learnerExplanation(current.explanation)} />
          </div>
        )}

        <QuestionReport key={current.question_id} qid={current.question_id}/>

        <div className="finna-mistake-foot">
          <button
            type="button"
            className="finna-btn finna-btn-quiet"
            disabled={idx === 0}
            onClick={() => setIdx((i) => Math.max(0, i - 1))}
          >
            ← Previous
          </button>
          <Link
            to={`/bank/${current.question_id}`}
            className="text-sm font-semibold text-link underline"
            onClick={onClose}
          >
            Open question ↗
          </Link>
          {idx === mistakes.length - 1 ? (
            <button type="button" className="finna-btn" onClick={onClose}>
              Done
            </button>
          ) : (
            <button
              type="button"
              className="finna-btn"
              onClick={() => setIdx((i) => Math.min(mistakes.length - 1, i + 1))}
            >
              Next →
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Shared by the mock runner (straight after submit) and the standalone
 *  results screen (revisiting a past paper), so the two cannot drift. */
export default function MockResultView({
  result,
  backTo,
  backLabel = '← Exam',
}: {
  result: MockResult
  backTo: string
  backLabel?: string
}) {
  const [outcome, setOutcome] = useState('all')
  const [topic, setTopic] = useState('all')
  const [query, setQuery] = useState('')
  const [showMistakes, setShowMistakes] = useState(false)
  const [showRetryDrill, setShowRetryDrill] = useState(false)

  const topicStats = useMemo(() => {
    const map = new Map<
      string,
      { label: string; total: number; correct: number; wrong: number; skipped: number; pct: number }
    >()
    for (const r of result.review) {
      const label = r.topic_label || 'Unclassified'
      const cur = map.get(label) || { label, total: 0, correct: 0, wrong: 0, skipped: 0, pct: 0 }
      cur.total += 1
      if (r.correct) cur.correct += 1
      else if (r.chosen_text) cur.wrong += 1
      else cur.skipped += 1
      map.set(label, cur)
    }
    return Array.from(map.values()).map((s) => ({
      ...s,
      pct: s.total ? Math.round((s.correct / s.total) * 100) : 0,
    }))
  }, [result.review])

  const topics = useMemo(() => topicStats.map((s) => s.label), [topicStats])

  const wrongQuestions = useMemo(
    () => result.review.filter((r) => !!r.chosen_text && !r.correct),
    [result.review],
  )

  const recoveryQuestions = useMemo(
    () => result.review.filter((r) => !r.correct),
    [result.review],
  )

  const weakestTopic = useMemo(() => {
    const withMisses = topicStats.filter((s) => s.wrong + s.skipped > 0)
    if (!withMisses.length) return null
    const classified = withMisses.filter((s) => s.label !== 'Unclassified')
    const pool = classified.length ? classified : withMisses
    const multi = pool.filter((s) => s.total >= 2)
    const candidates = multi.length ? multi : pool
    return [...candidates].sort(
      (a, b) => a.pct - b.pct || b.wrong + b.skipped - (a.wrong + a.skipped),
    )[0]
  }, [topicStats])

  const weakestDrillHref = useMemo(() => {
    if (!weakestTopic) return null
    const p = new URLSearchParams({ autostart: '1' })
    if (result.collection_id) p.set('exam', result.collection_id)
    if (weakestTopic.label !== 'Unclassified') p.set('q', weakestTopic.label)
    return `/practice?${p.toString()}`
  }, [weakestTopic, result.collection_id])

  // Preserves each question's original paper number (Q{r.position + 1}) when searching (§VII.19.10)
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return result.review.filter((r) => {
      if (topic !== 'all' && (r.topic_label || 'Unclassified') !== topic) return false
      if (outcome === 'correct' && !r.correct) return false
      if (outcome === 'wrong' && (!r.chosen_text || r.correct)) return false
      if (outcome === 'skipped' && !!r.chosen_text) return false
      if (outcome === 'missed' && r.correct) return false
      if (!needle) return true
      return [r.question, r.chosen_text, r.answer_text, r.topic_label].some((field) =>
        String(field || '').toLowerCase().includes(needle),
      )
    })
  }, [result.review, topic, outcome, query])

  const pct = Math.round((result.n_correct / Math.max(1, result.total)) * 100)
  const attempted = result.n_correct + result.n_wrong
  const accuracyPct = attempted > 0 ? Math.round((result.n_correct / attempted) * 100) : 0
  const attemptPct = Math.round((attempted / Math.max(1, result.total)) * 100)
  const avgSecPerQ = Math.round(result.elapsed_seconds / Math.max(1, result.total))
  const maxMarks = result.score_breakdown?.maximum ?? result.total * (result.marks_correct ?? 1)

  return (
    <div className="exam-result mx-auto max-w-shell px-4 pb-24 pt-6 sm:px-6 sm:pt-8">
      <Link to={backTo} className="text-sm text-secondary">
        {backLabel}
      </Link>

      <div className="mt-3 rounded-xl bg-practice-soft p-5 sm:p-6">
        <div className="font-mono text-xs uppercase tracking-[0.1em] text-practice-dark">
          Mock test result
        </div>
        <h1 className="mt-2 font-display text-[clamp(30px,4.6vw,48px)] font-medium -tracking-[0.02em]">
          {result.score} / {maxMarks} {result.score === 1 ? 'mark' : 'marks'} · {pct}%
        </h1>
        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-secondary">
          <span>{result.n_correct} correct</span>
          <span>{result.n_wrong} wrong</span>
          <span>{result.n_skipped} skipped</span>
          <span>{mmss(result.elapsed_seconds)} taken</span>
        </div>

        {/* Analytics Breakdown Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-xl border border-hairline bg-card/85 px-3 py-2.5">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
              Accuracy
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold text-ink">{accuracyPct}%</div>
            <div className="text-[11px] text-secondary">of {attempted} attempted</div>
          </div>
          <div className="rounded-xl border border-hairline bg-card/85 px-3 py-2.5">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
              Attempt Rate
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold text-ink">{attemptPct}%</div>
            <div className="text-[11px] text-secondary">{result.n_skipped} skipped</div>
          </div>
          <div className="rounded-xl border border-hairline bg-card/85 px-3 py-2.5">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
              Avg Pace
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold text-ink">{avgSecPerQ}s</div>
            <div className="text-[11px] text-secondary">per question</div>
          </div>
          <div className="rounded-xl border border-hairline bg-card/85 px-3 py-2.5">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
              To Recover
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold text-ink">
              {recoveryQuestions.length}
            </div>
            <div className="text-[11px] text-secondary">wrong + skipped</div>
          </div>
        </div>

        {/* 1-Click Mistake Recovery & Weakest Subject Loop */}
        {recoveryQuestions.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="finna-btn"
              onClick={() => setShowRetryDrill(true)}
            >
              ↻ Retry wrong &amp; skipped ({recoveryQuestions.length} Qs)
            </button>
            {weakestTopic && weakestDrillHref && (
              <Link
                to={weakestDrillHref}
                className="finna-btn finna-btn-quiet"
                title={`Start a guided practice drill focused on ${weakestTopic.label}`}
              >
                🎯 Drill weakest: {weakestTopic.label} ({weakestTopic.pct}%) →
              </Link>
            )}
            {wrongQuestions.length > 0 && (
              <button
                type="button"
                className="finna-btn finna-btn-quiet"
                onClick={() => setShowMistakes(true)}
              >
                Review {wrongQuestions.length} mistake{wrongQuestions.length === 1 ? '' : 's'} →
              </button>
            )}
            <button
              type="button"
              className="finna-btn finna-btn-quiet"
              onClick={() => {
                setOutcome('missed')
                setTopic('all')
              }}
            >
              Filter missed below
            </button>
          </div>
        )}
        {result.late && (
          <p className="mt-2 text-sm text-attention-dark">
            ! Submitted after the time limit. The attempt is recorded and marked late.
          </p>
        )}
      </div>

      {result.learning_test_id && (
        <TestShare
          id={result.learning_test_id}
          title={result.learning_test_title || 'Try this mock test'}
        />
      )}
      {result.legacy_unversioned && (
        <p className="mt-3 text-sm text-secondary">
          Legacy result: original question text and keys were not saved. Recorded marks remain original; review text may reflect the current catalogue.
        </p>
      )}
      <details className="mt-4 rounded-xl border border-hairline bg-card p-4">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">
          How this run was graded
        </summary>
        <div className="mt-2 space-y-2 border-t border-hairline pt-3 text-sm text-secondary">
          <p>
            Each question’s wording, options, and answer are saved as a snapshot when you start a timed run.
          </p>
          <p>
            If an answer key is later revised or disputed, your original result stays preserved alongside any updated assessment below.
          </p>
        </div>
      </details>

      <Suspense fallback={<p className="mt-5 text-sm text-muted">Loading adjusted results…</p>}>
        <AdjustedMockResults mockId={result.id} />
      </Suspense>

      <h2 className="mt-8 font-display text-xl font-medium">Topic performance</h2>
      <p className="mt-2 text-sm text-secondary">
        Based on this saved attempt and its original grading. Click any topic to filter the review below.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {[...topicStats]
          .sort((a, b) => a.pct - b.pct || b.wrong + b.skipped - (a.wrong + a.skipped))
          .map((stat) => {
            const selected = topic === stat.label
            const isWeakest = weakestTopic?.label === stat.label && stat.wrong + stat.skipped > 0
            return (
              <button
                key={stat.label}
                type="button"
                aria-pressed={selected}
                onClick={() => setTopic(selected ? 'all' : stat.label)}
                className={`rounded-panel border p-4 text-left transition-colors ${
                  selected ? 'border-practice bg-practice-soft' : 'border-hairline bg-card'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className={subjectChipClass(stat.label)}>{stat.label}</span>
                  {isWeakest && (
                    <span className="rounded-pill bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      Focus next
                    </span>
                  )}
                </div>
                <p className="mt-2.5 text-sm font-semibold text-ink">
                  {stat.correct} / {stat.total} correct ({stat.pct}%)
                </p>
                {(stat.wrong > 0 || stat.skipped > 0) && (
                  <p className="mt-0.5 text-xs text-secondary">
                    {stat.wrong} wrong · {stat.skipped} skipped
                  </p>
                )}
                <div className="finna-progress mt-2">
                  <span style={{ width: `${stat.pct}%` }} />
                </div>
              </button>
            )
          })}
      </div>

      <h2 className="mt-8 font-display text-xl font-medium">Review</h2>
      <div className="my-3 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">
          Outcome{' '}
          <select
            className="ml-1 min-h-11 rounded-lg border border-hairline bg-card p-2 text-sm font-normal"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
          >
            {[
              ['all', 'All'],
              ['missed', 'Wrong & skipped'],
              ['wrong', 'Wrong'],
              ['skipped', 'Skipped'],
              ['correct', 'Correct'],
            ].map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold">
          Topic{' '}
          <select
            className="ml-1 min-h-11 rounded-lg border border-hairline bg-card p-2 text-sm font-normal"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          >
            <option value="all">All topics</option>
            {topics.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-[200px] flex-1 text-sm font-semibold">
          <span className="sr-only">Search inside results</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by question text or answer…"
            className="min-h-11 w-full rounded-lg border border-hairline bg-card px-3 text-sm font-normal"
          />
        </label>
      </div>

      {!visible.length && (
        <p className="rounded-xl border border-hairline bg-card p-4 text-sm text-secondary">
          {query.trim()
            ? `No answers match “${query.trim()}”.`
            : 'No answers match these filters.'}
        </p>
      )}

      <div className="mt-3 flex flex-col gap-3">
        {visible.map((r) => (
          <div
            key={r.question_id}
            className="rounded-[14px] border border-hairline bg-card p-5 shadow-[0_1px_2px_rgba(29,27,24,.05)]"
          >
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs uppercase tracking-[0.06em]">
              <span className="text-muted">Q{r.position + 1}</span>
              <span
                className={
                  r.correct ? 'text-keyed' : r.chosen_text ? 'text-mypick' : 'text-muted'
                }
              >
                {r.correct ? 'Correct' : r.chosen_text ? 'Wrong' : 'Skipped'}
              </span>
              <span className="grow" />
              <Link to={`/bank/${r.question_id}`} className="text-link">
                Open ↗
              </Link>
            </div>
            <div className="mt-3">
              <SourceQuestionContext direction={r.direction} passage={r.passage} />
            </div>
            <p className="mt-2 font-display text-md leading-snug">
              <SourceQuestionText text={r.question_markup ?? r.question} />
            </p>
            {r.figure_image_url && (
              <ZoomableFigure
                src={r.figure_image_url}
                alt="Original figure shown in this test"
                className="mt-3 block max-w-2xl overflow-hidden rounded-[8px] border border-hairline bg-paper"
              />
            )}
            <div className="mt-2 grid gap-1 text-sm">
              {r.chosen_text && (
                <span className={r.correct ? 'text-keyed' : 'text-mypick'}>
                  You chose: <SourceQuestionText text={r.chosen_text} />
                </span>
              )}
              {!r.correct && (
                <span className="text-keyed">
                  {r.answer_text ? `Answer: ${r.answer_text}` : 'Answer unavailable'}
                </span>
              )}
            </div>
            {r.explanation && (
              <p className="mt-2 text-sm leading-[1.6] text-secondary">
                <SourceQuestionText text={learnerExplanation(r.explanation)} />
              </p>
            )}
            <QuestionReport qid={r.question_id}/>
          </div>
        ))}
      </div>

      {showMistakes && (
        <MistakesReviewModal
          mistakes={wrongQuestions}
          onClose={() => setShowMistakes(false)}
        />
      )}

      {showRetryDrill && recoveryQuestions.length > 0 && (
        <MistakeRetryModal
          items={recoveryQuestions}
          onClose={() => setShowRetryDrill(false)}
        />
      )}
    </div>
  )
}
