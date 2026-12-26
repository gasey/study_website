import { useEffect, useMemo, useState } from 'react'
import { reviewRequest, type TaxonomyNode } from '../lib/review'
import {
  detectPaperNumber,
  matchSyllabusChoice,
  syllabusTagPalette,
  type SyllabusTagChoice,
} from '../lib/syllabusTagging'

export interface QuickFixQuestion {
  id: string
  type: string
  question: string
  question_markup: string | null
  direction: string | null
  passage: string | null
  options: (string | null)[]
  options_markup: (string | null)[] | null
  answer_text: string | null
  answer_source: string | null
  answer_status: string
  explanation: string | null
  status: string
  source_defect: string | null
  key_disputed: boolean
  dispute_note: string | null
  subject_id: string | null
  subject_label: string | null
  topic_id: string | null
  topic_label: string | null
  subtopic_id?: string | null
  subtopic_label: string | null
  appearance_id: string | null
  paper_id: string | null
  paper_title: string | null
  year: number | null
  qnum: string | null
  page: number | null
  has_diagram: boolean
  figure_image_url: string | null
  source_pdf_url: string | null
  markers: {
    id: number
    kind: string
    note: string
    status: string
    is_mine: boolean
    reporter_email?: string | null
    created_at?: string | null
  }[]
}

interface RevisionRow {
  id: number
  revision_no: number
  stem: string
  options: string[]
  answer_index: number | null
  explanation: string
  basis: string
  reason: string
  created_at: string
  actor: string
}

export interface QuickFixResult {
  item: QuickFixQuestion
  revision_no: number
  previous_revision_no: number
  resolved_reports: number
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

function initialAnswerIndex(q: QuickFixQuestion): number | null {
  const ans = (q.answer_text || '').trim()
  if (!ans || !q.options.length) return null
  const exact = q.options.findIndex((o) => (o || '') === q.answer_text)
  if (exact >= 0) return exact
  const low = ans.toLowerCase()
  const fold = q.options.findIndex((o) => (o || '').trim().toLowerCase() === low)
  return fold >= 0 ? fold : null
}

export default function QuickFixCardEditor({
  question: q,
  taxonomy,
  simple = false,
  collectionId,
  paperHint,
  onSaved,
  onSavedAndNext,
  onCancel,
}: {
  question: QuickFixQuestion
  taxonomy: TaxonomyNode[]
  simple?: boolean
  collectionId?: string | null
  paperHint?: string | null
  onSaved: (res: QuickFixResult) => void
  onSavedAndNext?: (res: QuickFixResult) => void
  onCancel: () => void
}) {
  const isMcq = q.type === 'mcq' || q.options.length > 0
  const [stem, setStem] = useState(q.question || '')
  const [direction, setDirection] = useState(q.direction || '')
  const [passage, setPassage] = useState(q.passage || '')
  const [showContext, setShowContext] = useState(Boolean(q.direction || q.passage))
  const [options, setOptions] = useState<string[]>(() =>
    q.options.length ? q.options.map((o) => o || '') : isMcq ? ['', '', '', ''] : [],
  )
  const [answerIdx, setAnswerIdx] = useState<number | null>(() => initialAnswerIndex(q))
  const [answerSource, setAnswerSource] = useState<'official' | 'key' | 'derived' | 'none'>(() => {
    if (q.answer_source === 'official' || q.answer_source === 'key' || q.answer_source === 'derived') {
      return q.answer_source
    }
    return initialAnswerIndex(q) !== null ? 'key' : 'none'
  })
  const [explanation, setExplanation] = useState(q.explanation || '')
  const [subjectId, setSubjectId] = useState(q.subject_id || '')
  const [topicId, setTopicId] = useState(q.topic_id || '')
  const [subtopicId, setSubtopicId] = useState(q.subtopic_id || '')
  const [useBroadTaxonomy, setUseBroadTaxonomy] = useState(false)
  const palette = useMemo(() => syllabusTagPalette(collectionId), [collectionId])
  const detectedPaper = useMemo(
    () => detectPaperNumber(paperHint || q.paper_title || q.paper_id),
    [paperHint, q.paper_title, q.paper_id],
  )
  const activeSyllabusChoice = useMemo(
    () => matchSyllabusChoice(palette, subjectId, topicId),
    [palette, subjectId, topicId],
  )
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(
    () => matchSyllabusChoice(syllabusTagPalette(collectionId), q.subject_id, q.topic_id)?.id ?? null,
  )
  const chosenUnit: SyllabusTagChoice | null = useMemo(() => {
    if (!palette) return null
    if (selectedChoiceId) {
      return palette.choices.find((c) => c.id === selectedChoiceId) || activeSyllabusChoice
    }
    return activeSyllabusChoice
  }, [palette, selectedChoiceId, activeSyllabusChoice])
  const orderedPaperGroups = useMemo(() => {
    if (!palette) return [] as { paper: 'I' | 'II'; choices: SyllabusTagChoice[] }[]
    const p1 = palette.choices.filter((c) => c.paper === 'I')
    const p2 = palette.choices.filter((c) => c.paper === 'II')
    const groups: { paper: 'I' | 'II'; choices: SyllabusTagChoice[] }[] = []
    if (detectedPaper === 'II') {
      if (p2.length) groups.push({ paper: 'II', choices: p2 })
      if (p1.length) groups.push({ paper: 'I', choices: p1 })
    } else {
      if (p1.length) groups.push({ paper: 'I', choices: p1 })
      if (p2.length) groups.push({ paper: 'II', choices: p2 })
    }
    return groups
  }, [palette, detectedPaper])
  const [status, setStatus] = useState<'live' | 'held'>(q.status === 'held' ? 'held' : 'live')
  const [keyDisputed, setKeyDisputed] = useState(Boolean(q.key_disputed))
  const [disputeNote, setDisputeNote] = useState(q.dispute_note || '')
  const [resolveReports, setResolveReports] = useState(q.markers.length > 0)
  const [reason, setReason] = useState('')
  const [moreOpen, setMoreOpen] = useState(
    () => !simple || q.status === 'held' || Boolean(q.key_disputed) || q.markers.length > 0,
  )

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [revisions, setRevisions] = useState<RevisionRow[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [revertingNo, setRevertingNo] = useState<number | null>(null)
  const [figureUrl, setFigureUrl] = useState<string | null>(q.figure_image_url || null)
  const [figureBusy, setFigureBusy] = useState(false)

  const subjects = useMemo(
    () => taxonomy.filter((n) => n.level === 'subject').sort((a, b) => a.label.localeCompare(b.label)),
    [taxonomy],
  )
  const topicsForSubject = useMemo(
    () =>
      taxonomy
        .filter((n) => n.level === 'topic' && n.parent_id === subjectId)
        .sort((a, b) => a.label.localeCompare(b.label)),
    [taxonomy, subjectId],
  )
  const subtopicsForTopic = useMemo(
    () =>
      taxonomy
        .filter((n) => n.level === 'subtopic' && n.parent_id === topicId)
        .sort((a, b) => a.label.localeCompare(b.label)),
    [taxonomy, topicId],
  )

  useEffect(() => {
    if (!historyOpen) return
    let live = true
    setHistoryLoading(true)
    reviewRequest<{ items: RevisionRow[] }>(`/admin/cc/questions/${encodeURIComponent(q.id)}/revisions`)
      .then((res) => {
        if (live) setRevisions(res.items || [])
      })
      .catch(() => {
        if (live) setRevisions([])
      })
      .finally(() => {
        if (live) setHistoryLoading(false)
      })
    return () => {
      live = false
    }
  }, [historyOpen, q.id])

  function pickAnswer(idx: number) {
    setAnswerIdx(idx)
    if (answerSource === 'none' || answerSource === 'derived') setAnswerSource('key')
    setError('')
  }

  function clearAnswer() {
    setAnswerIdx(null)
    setAnswerSource('none')
    setError('')
  }

  function addOption() {
    if (options.length >= 6) return
    setOptions((prev) => [...prev, ''])
  }

  function removeOption(idx: number) {
    if (options.length <= 2) return
    setOptions((prev) => prev.filter((_, i) => i !== idx))
    setAnswerIdx((cur) => {
      if (cur === null) return null
      if (cur === idx) return null
      return cur > idx ? cur - 1 : cur
    })
  }

  async function handleSave(e?: React.FormEvent, advance = false) {
    e?.preventDefault()
    if (saving) return
    if (!stem.trim()) {
      setError('Question text cannot be empty.')
      return
    }
    if (isMcq && options.some((o) => !o.trim())) {
      setError('Every option must have text.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: Record<string, unknown> = {
        appearance_id: q.appearance_id || null,
        question: stem.trim(),
        direction: direction.trim(),
        passage: passage.trim(),
        explanation: explanation.trim(),
        status,
        key_disputed: keyDisputed,
        dispute_note: disputeNote.trim(),
        resolve_open_reports: resolveReports,
        reason: reason.trim(),
      }
      if (isMcq) {
        payload.options = options.map((o) => o.trim())
        if (answerIdx === null) {
          payload.clear_answer = true
          payload.answer_source = 'none'
        } else {
          payload.answer_index = answerIdx
          payload.answer_source = answerSource === 'none' ? 'key' : answerSource
        }
      }
      if (subjectId) {
        payload.subject_id = subjectId
        payload.topic_id = topicId || ''
        payload.subtopic_id = subtopicId || ''
      }
      const res = await reviewRequest<QuickFixResult>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/quick-fix`,
        payload,
      )
      if (advance && onSavedAndNext) onSavedAndNext(res)
      else onSaved(res)
    } catch (err) {
      setError((err as Error).message || 'Could not save fix.')
    } finally {
      setSaving(false)
    }
  }

  async function handleRevert(revNo: number) {
    if (revertingNo !== null) return
    setRevertingNo(revNo)
    setError('')
    try {
      const res = await reviewRequest<{ item: QuickFixQuestion; revision_no: number; restored_from: number }>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/revert-revision`,
        { revision_no: revNo, appearance_id: q.appearance_id || null },
      )
      onSaved({
        item: res.item,
        revision_no: res.revision_no,
        previous_revision_no: revNo,
        resolved_reports: 0,
      })
    } catch (err) {
      setError((err as Error).message || 'Could not revert revision.')
    } finally {
      setRevertingNo(null)
    }
  }

  async function handleFigureFile(file: File | undefined) {
    if (!file || figureBusy) return
    if (file.size > 3 * 1024 * 1024) {
      setError('Image must be under 3 MB.')
      return
    }
    setFigureBusy(true)
    setError('')
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('Could not read image file.'))
        reader.readAsDataURL(file)
      })
      const res = await reviewRequest<{ figure_image_url: string | null }>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/figure`,
        { appearance_id: q.appearance_id || null, image_data_url: dataUrl },
      )
      setFigureUrl(res.figure_image_url)
    } catch (err) {
      setError((err as Error).message || 'Could not upload diagram.')
    } finally {
      setFigureBusy(false)
    }
  }

  async function handleFigureRemove() {
    if (figureBusy) return
    setFigureBusy(true)
    setError('')
    try {
      await reviewRequest(`/admin/cc/questions/${encodeURIComponent(q.id)}/figure`, {
        appearance_id: q.appearance_id || null,
        remove: true,
      })
      setFigureUrl(null)
    } catch (err) {
      setError((err as Error).message || 'Could not remove diagram.')
    } finally {
      setFigureBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault()
          void handleSave()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onCancel()
        }
      }}
      className="mt-3 rounded-[12px] border-2 border-ink/80 bg-paper p-3.5 shadow-sm sm:p-4"
    >
      {/* Editor Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-paper">
            {simple ? 'EDIT QUESTION' : 'QUICK FIX'}
          </span>
          <span className="text-xs font-medium text-secondary">
            {simple
              ? 'Changes go live right away — you can always undo'
              : 'Saves immediately to live bank with revision history'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="min-h-8 rounded-md border border-hairline bg-card px-2.5 font-mono text-[11px] font-semibold text-ink hover:border-ink"
          >
            {historyOpen ? 'Hide history' : 'History'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-8 rounded-md border border-hairline bg-card px-2.5 text-xs font-medium text-muted hover:text-ink"
          >
            ✕ Close
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">
          {error}
          {/authenticator|account security/i.test(error) && (
            <>
              {' '}
              <a
                href="/account/security"
                target="_blank"
                rel="noreferrer"
                className="font-bold underline"
              >
                Open Account security →
              </a>
            </>
          )}
        </p>
      )}

      {/* Optional Revision History Drawer */}
      {historyOpen && (
        <div className="mt-3 rounded-lg border border-hairline bg-card p-3">
          <p className="font-mono text-[11px] font-semibold uppercase text-muted">
            Saved revisions
          </p>
          {historyLoading ? (
            <p className="mt-1.5 text-xs text-muted">Loading revisions…</p>
          ) : revisions.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted">No prior quick-fix revisions recorded yet.</p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {revisions.slice(0, 6).map((rev) => (
                <div
                  key={rev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hairline/80 bg-paper px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-bold text-ink">rev #{rev.revision_no}</span>{' '}
                    <span className="text-muted">({rev.basis})</span>
                    {rev.answer_index !== null && (
                      <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-emerald-900">
                        Ans {LETTERS[rev.answer_index] || rev.answer_index + 1}
                      </span>
                    )}
                    {rev.reason && <span className="ml-1.5 text-secondary">· {rev.reason}</span>}
                  </div>
                  <button
                    type="button"
                    disabled={revertingNo !== null}
                    onClick={() => void handleRevert(rev.revision_no)}
                    className="min-h-7 shrink-0 rounded-md border border-hairline bg-card px-2 font-mono text-[11px] font-semibold text-ink hover:border-ink disabled:opacity-40"
                  >
                    {revertingNo === rev.revision_no ? 'Restoring…' : 'Restore'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Question Stem */}
      <div className="mt-3">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-ink">Question text</label>
          <button
            type="button"
            onClick={() => setShowContext((v) => !v)}
            className="text-[11px] font-medium text-link hover:underline"
          >
            {showContext ? 'Hide instruction / passage' : '+ Instruction / passage'}
          </button>
        </div>
        <textarea
          rows={3}
          value={stem}
          onChange={(e) => setStem(e.target.value)}
          className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-sm leading-relaxed text-ink focus:border-ink focus:outline-none"
        />
      </div>

      {/* Collapsible Instruction & Passage */}
      {showContext && (
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-ink">
            Direction / instruction
            <textarea
              rows={2}
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
              placeholder="Optional direction shown above the question…"
              className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-normal text-ink focus:border-ink focus:outline-none"
            />
          </label>
          <label className="block text-xs font-semibold text-ink">
            Shared passage
            <textarea
              rows={2}
              value={passage}
              onChange={(e) => setPassage(e.target.value)}
              placeholder="Optional reading comprehension passage…"
              className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-normal text-ink focus:border-ink focus:outline-none"
            />
          </label>
        </div>
      )}

      {/* Diagram / Figure Image */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2.5 rounded-lg border border-hairline/80 bg-card/50 px-2.5 py-2 text-xs">
        <span className="font-semibold text-ink">Diagram:</span>
        {figureUrl ? (
          <>
            <img
              src={figureUrl}
              alt="Question diagram"
              className="h-12 w-auto rounded border border-hairline bg-paper object-contain"
            />
            <label className="cursor-pointer rounded-md border border-hairline bg-paper px-2.5 py-1 font-medium text-ink hover:border-ink">
              {figureBusy ? 'Uploading…' : 'Replace image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={figureBusy}
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  void handleFigureFile(f)
                }}
              />
            </label>
            <button
              type="button"
              disabled={figureBusy}
              onClick={() => void handleFigureRemove()}
              className="rounded-md border border-hairline bg-paper px-2.5 py-1 font-medium text-rose-700 hover:border-rose-400"
            >
              Remove
            </button>
          </>
        ) : (
          <label className="cursor-pointer rounded-md border border-hairline bg-paper px-2.5 py-1 font-medium text-ink hover:border-ink">
            {figureBusy ? 'Uploading…' : '+ Upload diagram image'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={figureBusy}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                void handleFigureFile(f)
              }}
            />
          </label>
        )}
      </div>

      {/* Options + 1-Click Answer Selector */}
      {isMcq && (
        <div className="mt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              {simple ? 'Answer options' : 'Options'}{' '}
              <span className="font-normal text-muted">
                ({simple ? 'tap the letter of the right answer' : 'click letter to set correct answer'})
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {simple && answerIdx !== null && answerSource === 'derived' && (
                <button
                  type="button"
                  onClick={() => setAnswerSource('key')}
                  className="min-h-8 rounded-md bg-emerald-600 px-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
                >
                  ✓ Confirm as right answer
                </button>
              )}
              {simple && answerIdx !== null && (answerSource === 'key' || answerSource === 'official') && (
                <span className="inline-flex min-h-7 items-center rounded-full bg-emerald-100 px-2.5 text-[11px] font-bold text-emerald-900">
                  ✓ Confirmed key
                </span>
              )}
              {!simple && (
                <select
                  aria-label="Answer source"
                  value={answerIdx === null ? 'none' : answerSource}
                  onChange={(e) => {
                    const v = e.target.value as 'official' | 'key' | 'derived' | 'none'
                    if (v === 'none') clearAnswer()
                    else setAnswerSource(v)
                  }}
                  className="min-h-8 rounded-md border border-hairline bg-card px-2 text-xs text-ink focus:border-ink focus:outline-none"
                >
                  <option value="official">Official key</option>
                  <option value="key">Key (verified)</option>
                  <option value="derived">Derived / needs review</option>
                  <option value="none">No answer</option>
                </select>
              )}
              {answerIdx !== null && !simple && (
                <button
                  type="button"
                  onClick={clearAnswer}
                  className="min-h-8 rounded-md border border-hairline bg-card px-2 text-[11px] text-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="mt-1.5 space-y-1.5">
            {options.map((opt, i) => {
              const isCorrect = answerIdx === i
              return (
                <div
                  key={i}
                  className={`flex items-center gap-2 rounded-lg border p-1.5 transition ${
                    isCorrect
                      ? 'border-emerald-500 bg-emerald-50/90'
                      : 'border-hairline bg-card'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => pickAnswer(i)}
                    title={`Mark option ${LETTERS[i]} as correct answer`}
                    className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold transition ${
                      isCorrect
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'border border-hairline bg-paper text-ink hover:border-emerald-500 hover:bg-emerald-50'
                    }`}
                  >
                    {isCorrect ? `✓ ${LETTERS[i]}` : LETTERS[i]}
                  </button>
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) =>
                      setOptions((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)))
                    }
                    placeholder={`Option ${LETTERS[i]}`}
                    className="min-h-9 min-w-0 flex-1 bg-transparent px-1.5 text-sm text-ink focus:outline-none"
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => removeOption(i)}
                      title={`Remove option ${LETTERS[i]}`}
                      aria-label={`Remove option ${LETTERS[i]}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs text-muted hover:bg-rose-50 hover:text-rose-700"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {options.length < 6 && (
            <button
              type="button"
              onClick={addOption}
              className="mt-1.5 text-xs font-medium text-link hover:underline"
            >
              + Add option {LETTERS[options.length]}
            </button>
          )}
        </div>
      )}

      {/* Syllabus-Constrained Tagging (MPSC exams) OR Broader Subject/Topic Dropdowns (SSC/UPSC/other) */}
      {palette && !useBroadTaxonomy ? (
        <div className="mt-3 rounded-lg border border-hairline bg-card/60 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              Syllabus area{' '}
              <span className="font-normal text-muted">({palette.examLabel} — tap 1)</span>
            </span>
            {subjects.length > 0 && (
              <button
                type="button"
                onClick={() => setUseBroadTaxonomy(true)}
                className="text-[11px] font-medium text-muted hover:text-ink hover:underline"
              >
                Other subject…
              </button>
            )}
          </div>

          <div className="mt-2 space-y-2">
            {orderedPaperGroups.map((group) => (
              <div key={group.paper}>
                <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  Paper {group.paper}
                  {detectedPaper === group.paper ? ' · this paper' : ''}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {group.choices.map((choice) => {
                    const active = chosenUnit?.id === choice.id
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => {
                          setSelectedChoiceId(choice.id)
                          setSubjectId(choice.subjectId)
                          setTopicId(choice.topicId)
                          setSubtopicId('')
                        }}
                        className={`min-h-8 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'border-ink bg-ink text-paper shadow-sm'
                            : 'border-hairline bg-paper text-ink hover:border-ink/60'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {choice.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          {chosenUnit?.subtopics && chosenUnit.subtopics.length > 0 && (
            <label className="mt-2.5 block text-xs font-semibold text-ink">
              Specific topic <span className="font-normal text-muted">(optional)</span>
              <select
                value={
                  chosenUnit.subtopics.some((st) => st.topicId === topicId)
                    ? `${subjectId}|${topicId}`
                    : ''
                }
                onChange={(e) => {
                  const raw = e.target.value
                  if (!raw) {
                    setSubjectId(chosenUnit.subjectId)
                    setTopicId(chosenUnit.topicId)
                    setSubtopicId('')
                    return
                  }
                  const [sid, tid] = raw.split('|')
                  setSubjectId(sid)
                  setTopicId(tid)
                  setSubtopicId('')
                }}
                className="mt-1 min-h-9 w-full rounded-lg border border-hairline bg-paper px-2.5 text-xs font-normal text-ink focus:border-ink focus:outline-none"
              >
                <option value="">General ({chosenUnit.shortLabel})</option>
                {chosenUnit.subtopics.map((st) => (
                  <option key={st.topicId} value={`${st.subjectId}|${st.topicId}`}>
                    {st.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {subtopicsForTopic.length > 0 && (
            <label className="mt-2.5 block text-xs font-semibold text-ink">
              Concept <span className="font-normal text-muted">(optional — powers student Learn cards)</span>
              <select
                value={subtopicId}
                onChange={(e) => setSubtopicId(e.target.value)}
                className="mt-1 min-h-9 w-full rounded-lg border border-hairline bg-paper px-2.5 text-xs font-normal text-ink focus:border-ink focus:outline-none"
              >
                <option value="">General (no specific concept)</option>
                {subtopicsForTopic.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ) : (
        subjects.length > 0 && (
          <div className="mt-3">
            {palette && (
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] text-muted">Showing full subject list</span>
                <button
                  type="button"
                  onClick={() => setUseBroadTaxonomy(false)}
                  className="text-[11px] font-medium text-link hover:underline"
                >
                  ← Back to {palette.examLabel}
                </button>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                Subject
                <select
                  value={subjectId}
                  onChange={(e) => {
                    setSubjectId(e.target.value)
                    setTopicId('')
                  }}
                  className="mt-1 min-h-9 w-full rounded-lg border border-hairline bg-card px-2.5 text-xs font-normal text-ink focus:border-ink focus:outline-none"
                >
                  <option value="">Keep current ({q.subject_label || 'untagged'})</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-ink">
                Topic
                <select
                  value={topicId}
                  disabled={!subjectId}
                  onChange={(e) => setTopicId(e.target.value)}
                  className="mt-1 min-h-9 w-full rounded-lg border border-hairline bg-card px-2.5 text-xs font-normal text-ink focus:border-ink focus:outline-none disabled:opacity-50"
                >
                  <option value="">{subjectId ? 'General / no sub-topic' : 'Pick a subject first'}</option>
                  {topicsForSubject.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )
      )}

      {/* Explanation */}
      <label className="mt-3 block text-xs font-semibold text-ink">
        Explanation <span className="font-normal text-muted">(optional)</span>
        <textarea
          rows={2}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          placeholder="Brief worked solution or source reference…"
          className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-normal leading-relaxed text-ink focus:border-ink focus:outline-none"
        />
      </label>

      {/* Status + Flags + Advanced Options */}
      {simple && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className="text-xs font-medium text-secondary hover:text-ink"
          >
            {moreOpen ? '▾ Hide more options' : '▸ More options (visibility, answer source, note)'}
          </button>
        </div>
      )}

      {moreOpen && (
        <div className="mt-2.5 space-y-2.5 rounded-lg border border-hairline/80 bg-card/60 p-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {simple && isMcq && (
              <label className="inline-flex items-center gap-1.5 text-ink">
                <span className="text-muted">Answer source:</span>
                <select
                  aria-label="Answer source"
                  value={answerIdx === null ? 'none' : answerSource}
                  onChange={(e) => {
                    const v = e.target.value as 'official' | 'key' | 'derived' | 'none'
                    if (v === 'none') clearAnswer()
                    else setAnswerSource(v)
                  }}
                  className="min-h-8 rounded-md border border-hairline bg-card px-2 text-xs text-ink focus:border-ink focus:outline-none"
                >
                  <option value="official">Official exam key</option>
                  <option value="key">Verified key</option>
                  <option value="derived">Solved</option>
                  <option value="none">No answer yet</option>
                </select>
              </label>
            )}

            <div className="inline-flex overflow-hidden rounded-lg border border-hairline bg-card">
              <button
                type="button"
                onClick={() => setStatus('live')}
                className={`min-h-8 px-3 font-semibold ${
                  status === 'live' ? 'bg-emerald-600 text-white' : 'text-secondary hover:text-ink'
                }`}
              >
                {simple ? 'Visible' : 'Live'}
              </button>
              <button
                type="button"
                onClick={() => setStatus('held')}
                className={`min-h-8 px-3 font-semibold ${
                  status === 'held' ? 'bg-rose-600 text-white' : 'text-secondary hover:text-ink'
                }`}
              >
                {simple ? 'Hidden' : 'Held'}
              </button>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink">
              <input
                type="checkbox"
                checked={keyDisputed}
                onChange={(e) => setKeyDisputed(e.target.checked)}
              />
              <span>Disputed answer</span>
            </label>

            {q.markers.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-emerald-900">
                <input
                  type="checkbox"
                  checked={resolveReports}
                  onChange={(e) => setResolveReports(e.target.checked)}
                />
                <span>
                  Mark {q.markers.length} open report{q.markers.length === 1 ? '' : 's'} fixed
                </span>
              </label>
            )}
          </div>

          {keyDisputed && (
            <input
              type="text"
              value={disputeNote}
              onChange={(e) => setDisputeNote(e.target.value)}
              placeholder="Note shown to students (e.g. Official key says B, textbook says C)…"
              className="min-h-9 w-full rounded-lg border border-amber-300 bg-amber-50/70 px-3 text-xs text-ink focus:border-amber-600 focus:outline-none"
            />
          )}

          {simple && (
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional note about what you changed…"
              className="min-h-9 w-full rounded-lg border border-hairline bg-card px-3 text-xs text-ink focus:border-ink focus:outline-none"
            />
          )}
        </div>
      )}

      {/* Save Action Footer */}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-3">
        {!simple && (
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Optional note (e.g. Fixed answer from PDF key)…"
            className="min-h-10 min-w-[180px] flex-1 rounded-lg border border-hairline bg-card px-3 text-xs text-ink focus:border-ink focus:outline-none"
          />
        )}
        <button
          type="button"
          onClick={onCancel}
          className="min-h-10 rounded-lg border border-hairline bg-card px-3.5 text-xs font-semibold text-ink hover:border-ink"
        >
          Cancel
        </button>
        {onSavedAndNext && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(undefined, true)}
            className="min-h-10 rounded-lg border border-ink bg-card px-3.5 text-xs font-semibold text-ink hover:bg-ink/5 disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save & Next →'}
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="min-h-10 rounded-lg bg-ink px-4 text-xs font-semibold text-paper shadow-sm hover:opacity-90 disabled:opacity-40"
        >
          {saving ? 'Saving…' : simple ? 'Save changes' : 'Save fix (⌘↵)'}
        </button>
      </div>
    </form>
  )
}
