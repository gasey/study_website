import QuestionReport from '../components/QuestionReport'
import AtlasQuestionLinks from '../components/AtlasQuestionLinks'
import PracticeAnswerPanel from '../components/PracticeAnswerPanel'
import WrittenDraftBox from '../components/WrittenDraftBox'
import { WrittenSolutionPanel } from '../components/WrittenSolutionPanel'
import QuestionUpdate from '../components/QuestionUpdate'
import OwnerQuickFix from '../components/OwnerQuickFix'
import { CurrentAffairsBadge } from '../components/CurrentAffairsBadge'
import { ZoomableFigure } from '../components/ZoomableFigure'
import { resolveQuestionGuide } from '../lib/questionGuideLink'
import { useSelectionTray } from '../lib/selectionTray'
import { savePracticePosition } from '../lib/learning'
import { QuestionActions } from '../components/QuestionActions'
import { AnswerOptions, AnswerLayoutControl } from '../components/AnswerLayout'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { RepeatBadge } from '../components/ProvenanceTag'
import AnswerProvenance from '../components/AnswerProvenance'
import {
  getQuestion,
  submitAnswer,
  type AnswerResult,
  type QuestionDetail as QD,
} from '../lib/api'
import { getDesk, getDeskSync, saveDesk, subscribeDesk, trackRecentQuestion } from '../lib/desk'
import { SourceQuestionContext, SourceQuestionText } from '../components/SourceQuestionText'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export default function QuestionDetail() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const [q, setQ] = useState<QD | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  const [answerError, setAnswerError] = useState('')
  const [viewed, setViewed] = useState(false)
  const [result, setResult] = useState<AnswerResult | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [checkingAnswer, setCheckingAnswer] = useState(false)
  const [deskLoading, setDeskLoading] = useState(() => getDeskSync().loading)
  const [saved, setSaved] = useState(() => getDesk().saved.includes(id))
  const [copiedLink, setCopiedLink] = useState(false)
  const tray = useSelectionTray()

  useEffect(() => {
    setQ(null)
    setPicked(null)
    setResult(null)
    setViewed(false)
    setAnswerError('')
    setCheckingAnswer(false)
    setError(null)
    setCopiedLink(false)
    setSaved(getDesk().saved.includes(id))
    getQuestion(id)
      .then((question) => {
        setQ(question)
        trackRecentQuestion(id)
        void savePracticePosition(id).catch(() => {})
      })
      .catch((e) => setError(e.message))
  }, [id])

  useEffect(
    () =>
      subscribeDesk(() => {
        setSaved(getDesk().saved.includes(id))
        setDeskLoading(getDeskSync().loading)
      }),
    [id],
  )

  function toggleSaved() {
    if (getDeskSync().loading) return
    const data = getDesk()
    const next = saved ? data.saved.filter((qid) => qid !== id) : [id, ...data.saved.filter((qid) => qid !== id)]
    saveDesk({ ...data, saved: next })
    setSaved(!saved)
  }

  function copyPermalink() {
    const url = `${window.location.origin}/bank/${encodeURIComponent(id)}`
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url).then(() => {
        setCopiedLink(true)
        window.setTimeout(() => setCopiedLink(false), 1800)
      })
    }
  }

  const sending = useRef(false)
  async function reveal(index: number) {
    if (
      !q ||
      q.held ||
      q.answer_source === 'none' ||
      ['duplicate-options', 'unresolved-source'].includes(q.source_defect || '') ||
      result ||
      viewed ||
      submitting ||
      sending.current
    ) {
      return
    }
    sending.current = true
    setPicked(index)
    setSubmitting(true)
    setCheckingAnswer(true)
    setAnswerError('')
    try {
      // The client does not know the answer until this returns — the server
      // never sent it with the question.
      setResult(await submitAnswer(id, index, 'practice', undefined, params.get('paper') || undefined))
    } catch (e) {
      setAnswerError((e as Error).message)
    } finally {
      sending.current = false
      setSubmitting(false)
      setCheckingAnswer(false)
    }
  }

  const guideMatch = useMemo(() => (q ? resolveQuestionGuide(q) : null), [q])

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-10">
        <div className="rounded-card border border-wrong bg-wrong-soft p-5 text-wrong-dark">
          <span className="font-mono text-xs uppercase tracking-[0.06em]">× Error</span>
          <p className="mt-1">{error}</p>
        </div>
        <Link to="/bank" className="label mt-4 inline-block underline">
          ← Back to the bank
        </Link>
      </div>
    )
  }

  if (!q) return <div className="mx-auto max-w-3xl px-6 py-10 label">Loading…</div>

  const isWritten = q.type !== 'mcq'
  const sourceNote =
    q.source_defect === 'correct-option-added'
      ? 'Source correction · none of the printed choices is correct. A clearly labelled practice answer was added; it is not an option from the original paper.'
      : q.source_defect === 'diagram-not-embedded'
        ? 'Diagram note · the figure artwork is in the original PDF below. Open the source paper before answering.'
        : null

  const answered = !!result || viewed
  const crumb = [q.taxonomy_subject, q.taxonomy_topic, q.taxonomy_subtopic].filter(Boolean).join(' → ')
  const activeAppearance = q.appearances.find((a) => a.paper_id === params.get('paper')) ?? q.appearances[0] ?? null
  const primaryYear = activeAppearance?.year ?? q.last_year ?? q.first_year ?? null
  const sourcePdf = q.appearances.find((a) => a.source_pdf_url)
  const practiceSimilarHref = q.taxonomy_topic_id
    ? `/bank?topic=${encodeURIComponent(q.taxonomy_topic_id)}`
    : q.taxonomy_subject_id
      ? `/bank?subject=${encodeURIComponent(q.taxonomy_subject_id)}`
      : '/bank'
  const discussionDefaultOpen = !!params.get('post') || window.location.hash === '#discussion'

  return (
    <div className="finna-qd">
      <div className="finna-qd-main">
        {/* Top Study Sheet Bar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
            {q.taxonomy_topic && (
              <Link to={practiceSimilarHref} className="font-semibold text-secondary hover:text-ink hover:underline">
                {q.taxonomy_subject ? `${q.taxonomy_subject} · ` : ''}{q.taxonomy_topic}
              </Link>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyPermalink}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-hairline bg-card px-3 py-1 text-xs font-semibold text-secondary hover:border-ink hover:text-ink"
            >
              {copiedLink ? '✓ Link copied' : '🔗 Copy link'}
            </button>
          </div>
        </div>

        <QuestionUpdate questionId={id} />
        <AtlasQuestionLinks key={id} qid={id} context={q.type === 'mcq' && ['official', 'verified'].includes(q.answer_status || '')} />

        {/* Primary Question Study Card */}
        <article
          id={'question-' + id}
          data-protected-content="true"
          data-question-type={isWritten ? 'written' : 'mcq'}
          className={`finna-qd-card${isWritten ? ' border-l-4 border-l-amber-600' : ''}`}
        >
          <div className="finna-qd-meta !items-center justify-between gap-y-2 border-b border-hairline/70 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={
                  isWritten
                    ? q.written_kind === 'objective'
                      ? 'rounded-pill border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-emerald-800 dark:text-emerald-300'
                      : q.written_kind === 'composition'
                        ? 'rounded-pill border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-violet-800 dark:text-violet-300'
                        : 'rounded-pill border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-amber-800 dark:text-amber-300'
                    : 'rounded-pill border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-blue-700 dark:text-blue-300'
                }
              >
                {isWritten
                  ? q.written_kind === 'objective'
                    ? '✎ Written · Objective'
                    : q.written_kind === 'composition'
                      ? '✎ Written · Composition'
                      : '✎ Written · Mains Note'
                  : '◉ MCQ'}
              </span>
              {q.taxonomy_subject && <span className="finna-qd-chip">{q.taxonomy_subject}</span>}
              {primaryYear && <span className="finna-qd-chip-ink">{primaryYear}</span>}
              <CurrentAffairsBadge
                meta={q.current_affairs_meta}
                taxonomyTopicId={q.taxonomy_topic_id}
                year={primaryYear}
              />
              <RepeatBadge times={q.times_asked} />
              {!isWritten && (
                <span className="finna-qd-source">
                  <AnswerProvenance
                    source={q.answer_source}
                    reviewed={q.reviewed_derived}
                    disputed={q.key_disputed}
                    defect={q.source_defect}
                    questionType={q.type}
                    statusOverride={q.answer_status}
                    questionId={q.id}
                  />
                </span>
              )}
            </div>
            <div className="shrink-0">
              <QuestionReport key={id + String(params.get('paper'))} qid={id} paperId={activeAppearance?.paper_id} />
            </div>
          </div>

          <div className="mt-4">
            <SourceQuestionContext direction={q.direction} passage={q.passage} />
            <h1 className="q-stem font-reading text-[22px] font-medium leading-[1.42] text-ink sm:text-[25px]">
              <SourceQuestionText
                formatEnumerations
                instruction={[q.direction, q.question].filter(Boolean).join(' ')}
                text={q.question_markup ?? q.question}
              />
            </h1>
          </div>

          {q.appearances.some((a) => a.figure_image_url) && (
            <div className="mt-4 grid gap-3">
              {q.appearances
                .filter((a) => a.figure_image_url)
                .map((a) => (
                  <ZoomableFigure
                    key={`${a.paper_id}-${a.page}`}
                    src={a.figure_image_url!}
                    alt="Original scanned figure or chart from the source paper"
                    caption={`Original source figure · ${a.exam ?? 'MPSC paper'} · p. ${a.page ?? '—'}`}
                  />
                ))}
            </div>
          )}

          {q.key_disputed && (
            <p className="finna-qd-notice border border-exams bg-attention-soft text-exams-dark">
              Answer disputed · the worked solution differs from the official key.{q.dispute_note ? ` ${q.dispute_note}` : ''}
            </p>
          )}

          {sourceNote && (
            <p className="finna-qd-notice border border-exams bg-attention-soft text-exams-dark">{sourceNote}</p>
          )}

          {q.options.length > 0 && (
            <>
              <AnswerLayoutControl />
              <AnswerOptions as="ol" className="mt-3">
                {q.options.map((o, i) => {
                  const isPicked = picked === i
                  const isAnswer = result?.answer_index === i
                  const wrongPick = !!result && isPicked && !result.correct

                  let cls = 'border-hairline bg-card hover:border-ink'
                  if (result) {
                    if (isAnswer) cls = 'border-correct bg-correct-soft'
                    else if (wrongPick) cls = 'border-wrong bg-wrong-soft'
                    else cls = 'border-hairline bg-card opacity-60'
                  } else if (isPicked) {
                    cls = 'border-ink bg-paper'
                  }

                  return (
                    <li key={i}>
                      <button
                        disabled={
                          q.held ||
                          q.answer_source === 'none' ||
                          ['duplicate-options', 'unresolved-source'].includes(q.source_defect || '') ||
                          !!result ||
                          viewed ||
                          submitting ||
                          o === null
                        }
                        onClick={() => o !== null && void reveal(i)}
                        aria-pressed={isPicked}
                        data-answer-state={isAnswer ? 'correct' : wrongPick ? 'wrong' : isPicked ? 'selected' : 'neutral'}
                        className={`answer-option q-opt-btn flex min-h-[52px] w-full items-center gap-3.5 rounded-[13px] border px-4 py-3 text-left text-[16px] leading-snug transition-colors ${cls}`}
                      >
                        <span className="q-opt-letter grid h-7 w-7 shrink-0 place-items-center rounded-lg font-mono text-xs font-bold">
                          {LETTERS[i]}
                        </span>
                        <span className="grow">
                          {o === null ? 'Option text unavailable' : <SourceQuestionText text={q.options_markup?.[i] ?? o} />}
                        </span>
                        {result && isAnswer && <span className="finna-qd-tag q-opt-mark text-correct-dark">Answer</span>}
                        {wrongPick && <span className="finna-qd-tag q-opt-mark text-wrong-dark">Your pick</span>}
                      </button>
                    </li>
                  )
                })}
              </AnswerOptions>
            </>
          )}

          {checkingAnswer && (
            <p role="status" aria-live="polite" aria-atomic="true" className="mt-2 text-xs font-medium text-secondary">
              Checking your answer…
            </p>
          )}
          {answerError && (
            <p role="alert" className="mt-3 text-sm text-mypick">
              {answerError}
            </p>
          )}
          {!isWritten && q.held && (
            <p className="finna-qd-notice border border-exams bg-attention-soft text-exams-dark">
              This question is under review. Compare the official key and reviewed evidence below.
            </p>
          )}
          {!isWritten && q.answer_source === 'none' && (
            <p className="mt-4 text-sm text-secondary">
              No checkable answer is available yet. You can submit a worked solution with evidence.
            </p>
          )}

          {!isWritten && (
            <PracticeAnswerPanel
              options={q.options}
              chosenText={picked == null ? null : q.options[picked]}
              key={id + ':' + (params.get('paper') || '')}
              qid={q.id}
              question={q.question}
              taxonomyTopicId={q.taxonomy_topic_id}
              currentAffairsMeta={q.current_affairs_meta}
              context={{
                reviewed: q.reviewed_derived,
                disputed: q.key_disputed,
                defect: q.source_defect,
                statusOverride: q.answer_status,
              }}
              result={result}
              topic={[q.taxonomy_subject, q.taxonomy_topic].filter(Boolean).join(' / ')}
              paperId={params.get('paper')}
              year={
                q.appearances.find((a) => a.paper_id === params.get('paper'))?.year ??
                (new Set(q.appearances.map((a) => a.year)).size === 1 ? q.appearances[0]?.year : null)
              }
              available={
                !q.held &&
                q.answer_source !== 'none' &&
                !['duplicate-options', 'unresolved-source'].includes(q.source_defect || '')
              }
              disabled={submitting}
              onBusy={setSubmitting}
              onViewed={setViewed}
              onRetry={() => {
                setPicked(null)
                setResult(null)
                setAnswerError('')
              }}
            />
          )}

          {isWritten && (
            <div className="mt-4 space-y-3">
              <div
                className={
                  q.written_kind === 'objective'
                    ? 'rounded-xl border border-dashed border-emerald-500/50 bg-emerald-500/10 px-4 py-3 text-sm'
                    : q.written_kind === 'composition'
                      ? 'rounded-xl border border-dashed border-violet-500/50 bg-violet-500/10 px-4 py-3 text-sm'
                      : 'rounded-xl border border-dashed border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm'
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className={
                      q.written_kind === 'objective'
                        ? 'font-semibold text-emerald-900 dark:text-emerald-200'
                        : q.written_kind === 'composition'
                          ? 'font-semibold text-violet-900 dark:text-violet-200'
                          : 'font-semibold text-amber-900 dark:text-amber-200'
                    }
                  >
                    {q.written_kind === 'objective'
                      ? q.has_written_solution
                        ? '✎ Objective Written Question · Worked Solution Available'
                        : '✎ Objective Written Question'
                      : q.written_kind === 'composition'
                        ? '✎ Essay / Composition Prompt'
                        : '✎ Mains / Structured Written Question'}
                  </div>
                  {q.written_kind === 'composition' && (
                    <Link
                      to="/essay"
                      className="rounded-pill bg-ink px-3 py-1 text-xs font-semibold text-paper hover:opacity-90"
                    >
                      Open Writing Studio →
                    </Link>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted">
                  {q.written_kind === 'objective'
                    ? q.has_written_solution
                      ? 'This written question has a checkable objective answer. Try drafting your response below first, then open the worked solution to compare.'
                      : 'This written question has a checkable objective answer (grammar, calculation, or exact short form). Worked solutions are being added for this tier — write your attempt below meanwhile.'
                    : q.written_kind === 'composition'
                      ? 'Open-ended composition prompt. Draft privately below or open the full Essay & Writing Studio for year-by-year prompts, word targets, and a pacing timer.'
                      : 'Structured descriptive question best tackled with clear headings, rule citations, and bullet points. Key-point outlines are being added; use the scratchpad below to practice.'}
                </p>
              </div>
              <details
                open={q.written_kind === 'objective'}
                className="rounded-xl border border-hairline bg-paper px-3.5 py-2.5 text-sm"
              >
                <summary className="cursor-pointer font-semibold text-secondary hover:text-ink">
                  ✎ Practice scratchpad &amp; private draft
                </summary>
                <div className="mt-2">
                  <WrittenDraftBox questionId={q.id} />
                </div>
              </details>
              <WrittenSolutionPanel questionId={q.id} hasSolution={q.has_written_solution} />
            </div>
          )}
        </article>

        {/* Sleek Collapsible Discussion Drawer (doesn't dominate the study sheet) */}
        <details id="discussion" open={discussionDefaultOpen} className="finna-qd-card finna-qd-discussion">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink">
            <span>💬 Discussion &amp; peer notes</span>
            <span className="text-xs font-normal text-muted">
              {answered || isWritten ? 'Click to expand' : 'Answer first to unlock'}
            </span>
          </summary>
          <div className="mt-3 border-t border-hairline pt-3">
            {!answered && !isWritten && <p className="finna-qd-locked">Answer the question to open the discussion.</p>}
            <QuestionActions
              questionType={q.type}
              key={id}
              qid={id}
              context={{ paper_id: activeAppearance?.paper_id, collection_id: params.get('exam') }}
              answeredSignal={result}
              initialOpen={discussionDefaultOpen}
            />
          </div>
        </details>

        <OwnerQuickFix qid={id} />
      </div>

      {/* Right Rail: Study Actions + Concept Guide + Exam Appearances */}
      <aside className="finna-qd-side">
        <section className="finna-qd-aside-card finna-qd-topic">
          <h2>Study &amp; continue</h2>
          <div className="finna-qd-crumb">{crumb || 'Not classified yet'}</div>
          <div className="finna-qd-actions">
            <Link
              to={practiceSimilarHref}
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-ink px-3.5 py-2 text-center text-xs font-semibold text-paper hover:opacity-90"
            >
              Practice more {q.taxonomy_topic ? `in ${q.taxonomy_topic}` : 'questions'} →
            </Link>
            {guideMatch && (
              <Link
                to={guideMatch.to}
                state={{ fromQuestion: true }}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-hairline bg-paper px-3.5 py-2 text-center text-xs font-semibold text-ink hover:border-ink"
              >
                <span aria-hidden="true">📖</span>
                <span>{guideMatch.label} →</span>
              </Link>
            )}
            <button type="button" onClick={toggleSaved} disabled={deskLoading} aria-pressed={saved}>
              {deskLoading ? 'Loading saved questions…' : saved ? '★ Saved for revision' : '☆ Save for revision'}
            </button>
            {q.type === 'mcq' && (
              <button type="button" onClick={() => tray.toggle(id)} aria-pressed={tray.has(id)}>
                {tray.has(id) ? '✓ In test tray' : '+ Add to test tray'}
              </button>
            )}
            {sourcePdf?.source_pdf_url && (
              <a
                href={`${sourcePdf.source_pdf_url}${sourcePdf.page ? `#page=${sourcePdf.page}` : ''}`}
                target="_blank"
                rel="noreferrer"
              >
                View source PDF ↗
              </a>
            )}
          </div>
        </section>

        <section className="finna-qd-aside-card">
          <h2>
            {q.appearances.length > 1
              ? `Asked in ${q.appearances.length} papers`
              : 'Source paper'}
          </h2>
          {q.appearances.map((a, i) => (
            <div key={i} className="finna-qd-appearance">
              <strong>{a.exam ?? a.paper_id}</strong>
              <span>
                {[
                  a.year && !(a.exam ?? '').includes(String(a.year)) ? a.year : null,
                  a.paper_label ||
                    (a.paper && a.paper_subject
                      ? `Paper ${a.paper} (${a.paper_subject})`
                      : a.paper
                        ? `Paper ${a.paper}`
                        : a.paper_subject || null),
                  a.section_label ? `Section ${a.section_label}` : null,
                  a.qnum ? `Q${a.qnum}` : null,
                  a.page ? `p.${a.page}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {a.source_pdf_url && (
                <a
                  href={`${a.source_pdf_url}${a.page ? `#page=${a.page}` : ''}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  Open original PDF ↗
                </a>
              )}
            </div>
          ))}
        </section>
      </aside>
    </div>
  )
}
