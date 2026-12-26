import QuestionReport from '../components/QuestionReport'
import { ZoomableFigure } from '../components/ZoomableFigure'
import type { PaperReadiness } from '../lib/bankOrganization'
import { GROUP_B_COLLECTIONS, groupBLink } from '../lib/groupBStudy'
import { paperIdentity } from '../lib/paperIdentity'
import PracticeAnswerPanel from '../components/PracticeAnswerPanel'
import AnswerProvenance from '../components/AnswerProvenance'
import { QuestionActions } from '../components/QuestionActions'
import { AnswerOptions } from '../components/AnswerLayout'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { loadPaperWorkspace, matchesPaperSearch, paperLearningSubjects, printedQuestionLabel, sourcePageUrl } from '../lib/paperWorkspace'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { getCollection, getPaperReadiness, listPaperQuestions, submitAnswer, type AnswerResult, type CollectionDetail, type PaperQuestion } from '../lib/api'
import { SourceQuestionContext, SourceQuestionText } from '../components/SourceQuestionText'
import { paperDuplicateGroups, paperPresentationItems } from '../lib/paperDuplicates'
import { useCanQuickFix } from '../hooks/useIsStaff'
import { reviewRequest } from '../lib/review'
import type { QuickFixQuestion, QuickFixResult } from '../components/QuickFixCardEditor'
import {
  detectPaperNumber,
  matchSyllabusChoice,
  syllabusTagPalette,
  type SyllabusTagChoice,
} from '../lib/syllabusTagging'

interface EditorAnswerEntry {
  answer_index: number | null
  answer_text: string | null
  answer_source: string
  explanation: string | null
}

const PaperPdf = lazy(() => import('../components/PaperPdf'))
const InlineQuestionFixer = lazy(() => import('../components/InlineQuestionFixer'))
const PaperAnswerKeyGrid = lazy(() => import('../components/PaperAnswerKeyGrid'))
const RecentEditsModal = lazy(() => import('../components/RecentEditsModal'))
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']
const BATCH_SIZE = 50
const PAGE_SIZE = 20

export default function PaperViewer() {
  const { id = '' } = useParams()
  const [search, setSearch] = useSearchParams()
  const paperId = search.get('paper') || ''
  const [readiness, setReadiness] = useState<PaperReadiness | null>(null)
  const [collection, setCollection] = useState<CollectionDetail | null>(null)
  const [items, setItems] = useState<PaperQuestion[]>([])
  const [total, setTotal] = useState(0)
  const [practiceCount, setPracticeCount] = useState(0)
  const [questionsLoading, setQuestionsLoading] = useState(true)
  const [pageRetry, setPageRetry] = useState(0)
  const [offset, setOffset] = useState(0)
  const [viewed, setViewed] = useState<Record<string, boolean>>({})
  const [answers, setAnswers] = useState<Record<string, AnswerResult>>({})
  const [picked, setPicked] = useState<Record<string, number>>({})
  const [flags, setFlags] = useState<Set<string>>(new Set())
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [openScratchpads, setOpenScratchpads] = useState<Set<string>>(new Set())
  const [openMenus, setOpenMenus] = useState<string | null>(null)
  const [openReportId, setOpenReportId] = useState<string | null>(null)
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false)
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const canQuickFix = useCanQuickFix()
  const [editingAppearanceId, setEditingAppearanceId] = useState<string | null>(null)
  const [quickTagAppearanceId, setQuickTagAppearanceId] = useState<string | null>(null)
  const [quickTagBusy, setQuickTagBusy] = useState<string | null>(null)
  const [showAnswers, setShowAnswers] = useState(false)
  const [keyGridOpen, setKeyGridOpen] = useState(false)
  const [recentEditsOpen, setRecentEditsOpen] = useState(false)
  const [editedIds, setEditedIds] = useState<Set<string>>(new Set())
  const [editorAnswers, setEditorAnswers] = useState<Record<string, EditorAnswerEntry>>({})
  const [answersLoadedFor, setAnswersLoadedFor] = useState('')
  const [loadingAnswers, setLoadingAnswers] = useState(false)
  const [fixToast, setFixToast] = useState<{
    message: string
    mfaLink?: boolean
    undo?: { canonicalId: string; appearanceId: string; revisionNo: number }
  } | null>(null)
  const [undoing, setUndoing] = useState(false)
  const palette = useMemo(() => syllabusTagPalette(id), [id])
  const [error, setError] = useState<string | null>(null)
  const [questionError, setQuestionError] = useState('')
  const [answerErrors, setAnswerErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const pending = useRef(new Set<string>())
  const contentTop = useRef<HTMLDivElement>(null)
  const identity = useRef(id + ':' + paperId)

  const view = ['focus', 'source'].includes(search.get('view') || '') ? search.get('view')! : 'paper'
  const query = search.get('q') || ''
  const kind = search.get('kind') || ''
  const status = search.get('status') || ''
  const subject = search.get('subject') || ''
  const selected = search.get('appearance') || ''

  function update(values: Record<string, string>) {
    setSearch(
      (previous) => {
        const next = new URLSearchParams(previous)
        for (const [key, value] of Object.entries(values)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        return next
      },
      { replace: true },
    )
  }

  useEffect(() => {
    setItems([])
    setTotal(0)
    setPracticeCount(0)
    setOffset(0)
    setAnswers({})
    setViewed({})
    setPicked({})
    setFlags(new Set())
    setNotes({})
    setOpenScratchpads(new Set())
    setOpenMenus(null)
    setOpenReportId(null)
    setEditingAppearanceId(null)
    setQuickTagAppearanceId(null)
    setShowAnswers(false)
    setKeyGridOpen(false)
    setEditedIds(new Set())
    setEditorAnswers({})
    setAnswersLoadedFor('')
    setAnswerErrors({})
    pending.current.clear()
    setBusy(new Set())
  }, [id, paperId])

  useEffect(() => {
    let live = true
    identity.current = id + ':' + paperId
    setCollection(null)
    setError(null)
    if (!paperId) {
      setError('Choose a paper from the exam page.')
      return
    }
    getCollection(id)
      .then((c) => {
        if (live) setCollection(c)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
      identity.current = ''
    }
  }, [id, paperId, pageRetry])

  useEffect(() => {
    if (!paperId) return
    let live = true
    const controller = new AbortController()
    setQuestionsLoading(true)
    setQuestionError('')
    setItems([])
    loadPaperWorkspace(
      (nextOffset) => listPaperQuestions(id, paperId, nextOffset, BATCH_SIZE, controller.signal),
      (rows, count, practice) => {
        setItems(rows)
        setTotal(count)
        setPracticeCount(practice)
      },
      () => live,
      BATCH_SIZE,
    )
      .catch((e) => {
        if (live) setQuestionError(e.message)
      })
      .finally(() => {
        if (live) setQuestionsLoading(false)
      })
    return () => {
      live = false
      controller.abort()
    }
  }, [id, paperId, pageRetry])

  useEffect(() => {
    const clear = () => {
      setAnswers({})
      setViewed({})
      setPicked({})
      setNotes({})
      setFlags(new Set())
      setAnswerErrors({})
    }
    window.addEventListener('ism-auth-change', clear)
    return () => window.removeEventListener('ism-auth-change', clear)
  }, [])

  useEffect(() => {
    if (!fixToast) return
    const timer = window.setTimeout(() => setFixToast(null), 9000)
    return () => window.clearTimeout(timer)
  }, [fixToast])

  function applyQuickFixToPaper(appearanceId: string, updated: QuickFixQuestion) {
    setEditedIds((prev) => {
      const next = new Set(prev)
      next.add(appearanceId)
      return next
    })
    setItems((prev) =>
      prev.map((row) => {
        if (row.id !== updated.id) return row
        const sameApp = row.appearance_id === appearanceId
        const nextOptions = sameApp ? updated.options : row.options
        return {
          ...row,
          question: updated.question,
          question_markup: updated.question_markup,
          direction: updated.direction,
          passage: updated.passage,
          options: nextOptions,
          options_markup: sameApp ? updated.options_markup : row.options_markup,
          option_order: sameApp && nextOptions.length ? nextOptions.map((_, i) => i) : row.option_order,
          answer_source: (updated.answer_source || 'none') as PaperQuestion['answer_source'],
          answer_status: (updated.answer_status || row.answer_status) as PaperQuestion['answer_status'],
          held: updated.status === 'held',
          key_disputed: updated.key_disputed,
          dispute_note: updated.dispute_note,
          taxonomy_subject_id: updated.subject_id,
          taxonomy_subject: updated.subject_label,
          taxonomy_topic_id: updated.topic_id,
          taxonomy_topic: updated.topic_label,
        }
      }),
    )
    setAnswers((old) => {
      if (!(appearanceId in old)) return old
      const next = { ...old }
      delete next[appearanceId]
      return next
    })
    setPicked((old) => {
      if (!(appearanceId in old)) return old
      const next = { ...old }
      delete next[appearanceId]
      return next
    })
    setViewed((old) => {
      if (!(appearanceId in old)) return old
      const next = { ...old }
      delete next[appearanceId]
      return next
    })
    setEditorAnswers((old) => {
      if (!(appearanceId in old) && !showAnswers) return old
      const ans = (updated.answer_text || '').trim()
      let nextIdx: number | null = null
      if (ans && updated.options.length) {
        const exact = updated.options.findIndex((o) => (o || '') === updated.answer_text)
        if (exact >= 0) nextIdx = exact
        else {
          const low = ans.toLowerCase()
          const fold = updated.options.findIndex((o) => (o || '').trim().toLowerCase() === low)
          if (fold >= 0) nextIdx = fold
        }
      }
      return {
        ...old,
        [appearanceId]: {
          answer_index: nextIdx,
          answer_text: updated.answer_text,
          answer_source: updated.answer_source || 'none',
          explanation: updated.explanation,
        },
      }
    })
  }

  async function toggleShowAnswers() {
    if (showAnswers) {
      setShowAnswers(false)
      return
    }
    if (answersLoadedFor === paperId) {
      setShowAnswers(true)
      return
    }
    setLoadingAnswers(true)
    try {
      const res = await reviewRequest<{ answers: Record<string, EditorAnswerEntry> }>(
        `/admin/cc/paper-answers?paper_id=${encodeURIComponent(paperId)}`,
      )
      setEditorAnswers(res.answers || {})
      setAnswersLoadedFor(paperId)
      setShowAnswers(true)
    } catch (err) {
      setFixToast({ message: (err as Error).message || 'Could not load stored answers.' })
    } finally {
      setLoadingAnswers(false)
    }
  }

  async function handleQuickConfirmAnswer(q: PaperQuestion, answerIndex?: number) {
    if (quickTagBusy) return
    setQuickTagBusy(q.appearance_id)
    try {
      const payload: Record<string, unknown> = {
        appearance_id: q.appearance_id,
        answer_source: 'key',
        key_disputed: false,
        resolve_open_reports: true,
        reason:
          typeof answerIndex === 'number'
            ? `Confirmed answer ${LETTERS[answerIndex] || answerIndex + 1} via 1-click paper bar`
            : 'Confirmed suggested answer via 1-click paper bar',
      }
      if (typeof answerIndex === 'number') payload.answer_index = answerIndex
      const res = await reviewRequest<QuickFixResult>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/quick-fix`,
        payload,
      )
      applyQuickFixToPaper(q.appearance_id, res.item)
      setFixToast({
        message:
          typeof answerIndex === 'number'
            ? `Confirmed as ${LETTERS[answerIndex]} — live everywhere`
            : 'Answer confirmed — live everywhere',
        undo: {
          canonicalId: res.item.id,
          appearanceId: q.appearance_id,
          revisionNo: res.previous_revision_no,
        },
      })
    } catch (err) {
      const msg = (err as Error).message || 'Could not confirm answer.'
      setFixToast({
        message: msg,
        mfaLink: /authenticator|account security|mfa/i.test(msg),
      })
    } finally {
      setQuickTagBusy(null)
    }
  }

  async function handleQuickTag(q: PaperQuestion, choice: SyllabusTagChoice) {
    if (quickTagBusy) return
    setQuickTagBusy(q.appearance_id)
    try {
      const res = await reviewRequest<QuickFixResult>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/quick-fix`,
        {
          appearance_id: q.appearance_id,
          subject_id: choice.subjectId,
          topic_id: choice.topicId,
        },
      )
      applyQuickFixToPaper(q.appearance_id, res.item)
      setQuickTagAppearanceId(null)
      setFixToast({
        message: `Tagged as ${choice.shortLabel}`,
        undo: {
          canonicalId: res.item.id,
          appearanceId: q.appearance_id,
          revisionNo: res.previous_revision_no,
        },
      })
    } catch (err) {
      const msg = (err as Error).message || 'Could not update syllabus tag.'
      setFixToast({
        message: msg,
        mfaLink: /authenticator|account security/i.test(msg),
      })
    } finally {
      setQuickTagBusy(null)
    }
  }

  function handleQuickFixSaved(appearanceId: string, res: QuickFixResult, advance = false) {
    applyQuickFixToPaper(appearanceId, res.item)
    setFixToast({
      message: 'Saved — live everywhere',
      undo: {
        canonicalId: res.item.id,
        appearanceId,
        revisionNo: res.previous_revision_no,
      },
    })
    if (advance) {
      const pos = filtered.findIndex((item) => item.q.appearance_id === appearanceId)
      const next = pos >= 0 ? filtered[pos + 1] : undefined
      if (next) {
        jumpToQuestion(next.q.appearance_id, view)
        setEditingAppearanceId(next.q.appearance_id)
        return
      }
    }
    setEditingAppearanceId(null)
  }

  async function handleUndoFix() {
    if (!fixToast?.undo || undoing) return
    const { canonicalId, appearanceId, revisionNo } = fixToast.undo
    setUndoing(true)
    try {
      const res = await reviewRequest<{ item: QuickFixQuestion }>(
        `/admin/cc/questions/${encodeURIComponent(canonicalId)}/revert-revision`,
        { revision_no: revisionNo, appearance_id: appearanceId },
      )
      applyQuickFixToPaper(appearanceId, res.item)
      setFixToast({ message: 'Undone — restored previous version' })
    } catch {
      setFixToast({ message: 'Could not undo — open Edit → History to restore' })
    } finally {
      setUndoing(false)
    }
  }

  useEffect(() => setOffset(0), [query, kind, status, subject])

  useEffect(() => {
    let live = true
    setReadiness(null)
    if (paperId) {
      getPaperReadiness(id, paperId)
        .then((r) => {
          if (live) setReadiness(r)
        })
        .catch(() => {})
    }
    return () => {
      live = false
    }
  }, [id, paperId, pageRetry])

  useEffect(() => {
    if (!openMenus) return
    const close = () => setOpenMenus(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenus(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenus])

  const orderedItems = useMemo(() => {
    if (!readiness?.appearance_order.length) return items
    const order = new Map(readiness.appearance_order.map((aid, i) => [aid, i]))
    return [...items].sort(
      (a, b) => (order.get(a.appearance_id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.appearance_id) ?? Number.MAX_SAFE_INTEGER),
    )
  }, [items, readiness])

  const sectionLabels = useMemo(
    () =>
      new Map(
        Object.entries(readiness?.section_appearances || {}).flatMap(([key, ids]) =>
          ids.map((aid) => [aid, readiness?.scheme?.paper.sections.find((s) => s.key === key)?.title || key] as const),
        ),
      ),
    [readiness],
  )

  const paper = collection?.paper_list.find((p) => p.id === paperId)
  const duplicateGroups = useMemo(() => paperDuplicateGroups(paperId, items), [paperId, items])
  const indexed = useMemo(
    () => paperPresentationItems(orderedItems, duplicateGroups, status === 'flagged', selected).map((q, index) => ({ q, index })),
    [orderedItems, duplicateGroups, selected, status],
  )

  const filtered = useMemo(
    () =>
      indexed.filter(
        ({ q }) =>
          matchesPaperSearch(q, query) &&
          (!kind || q.type === kind) &&
          (!subject || paperLearningSubjects(q, id).some((s) => s.id === subject)) &&
          (!status ||
            (status === 'flagged'
              ? flags.has(q.appearance_id)
              : status === 'unchecked'
                ? !answers[q.appearance_id]
                : status === 'checked'
                  ? !!answers[q.appearance_id]
                  : q.answer_status === status)),
      ),
    [indexed, query, kind, subject, id, status, flags, answers],
  )

  const active = filtered.find(({ q }) => q.appearance_id === selected) || filtered[0]
  const activeIndex = active ? filtered.indexOf(active) : -1
  const safeOffset = Math.min(offset, Math.max(0, Math.floor((filtered.length - 1) / PAGE_SIZE) * PAGE_SIZE))
  const shown = view === 'paper' ? filtered.slice(safeOffset, safeOffset + PAGE_SIZE) : active ? [active] : []
  const hasWritten = useMemo(() => items.some((q) => q.type === 'descriptive') || (paper?.descriptive ?? 0) > 0, [items, paper])
  const subjects = useMemo(
    () =>
      Array.from(new Map(items.flatMap((q) => paperLearningSubjects(q, id).map((s) => [s.id, s.label] as const))).entries()).sort((a, b) =>
        a[1].localeCompare(b[1]),
      ),
    [items, id],
  )

  const checkedCount = Object.keys(answers).length
  const rightCount = Object.values(answers).filter((r) => r.correct).length
  const wrongCount = checkedCount - rightCount
  const totalCount = !questionsLoading && !questionError && duplicateGroups.hidden ? duplicateGroups.printedCount : paper?.questions || total
  const progressPct = totalCount > 0 ? Math.min(100, Math.round((checkedCount / totalCount) * 100)) : 0

  function jumpToQuestion(appearance: string, targetView?: string) {
    const nextView = targetView || view
    if (nextView === 'paper') {
      const idx = filtered.findIndex(({ q }) => q.appearance_id === appearance)
      if (idx >= 0) {
        const pageStart = Math.floor(idx / PAGE_SIZE) * PAGE_SIZE
        setOffset(pageStart)
      }
      update({ appearance, view: 'paper' })
      setMobilePaletteOpen(false)
      requestAnimationFrame(() => {
        const el = document.getElementById('pv-q-' + appearance)
        if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' })
        else contentTop.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
      })
      return
    }
    update({ appearance, view: nextView })
    setMobilePaletteOpen(false)
    requestAnimationFrame(() => contentTop.current?.scrollIntoView({ block: 'start', behavior: 'auto' }))
  }

  // Keyboard ← / → navigation in Focus & Split PDF modes
  useEffect(() => {
    if (view === 'paper' || !filtered.length) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'ArrowRight' && activeIndex >= 0 && activeIndex + 1 < filtered.length) {
        jumpToQuestion(filtered[activeIndex + 1].q.appearance_id, view)
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        jumpToQuestion(filtered[activeIndex - 1].q.appearance_id, view)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, filtered, activeIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggleFlag(appearance: string) {
    setFlags((previous) => {
      const next = new Set(previous)
      if (next.has(appearance)) next.delete(appearance)
      else next.add(appearance)
      return next
    })
  }

  function toggleScratchpad(appearance: string) {
    setOpenScratchpads((prev) => {
      const next = new Set(prev)
      if (next.has(appearance)) next.delete(appearance)
      else next.add(appearance)
      return next
    })
  }

  async function check(q: PaperQuestion, shownIndex: number) {
    const key = q.appearance_id
    const scope = id + ':' + paperId
    if (
      q.held ||
      q.key_disputed ||
      q.answer_source === 'none' ||
      ['duplicate-options', 'unresolved-source'].includes(q.source_defect || '') ||
      shownIndex === undefined ||
      answers[key] ||
      viewed[key] ||
      busy.has(key) ||
      !q.option_order ||
      pending.current.has(key)
    ) {
      return
    }
    setPicked((p) => ({ ...p, [key]: shownIndex }))
    const canonicalIndex = q.option_order[shownIndex]
    if (!Number.isInteger(canonicalIndex) || canonicalIndex < 0) return
    pending.current.add(key)
    setBusy(new Set(pending.current))
    setAnswerErrors((e) => ({ ...e, [key]: '' }))
    try {
      const result = await submitAnswer(q.id, canonicalIndex, 'practice', id, paperId)
      if (identity.current === scope) setAnswers((a) => ({ ...a, [key]: result }))
    } catch (e) {
      if (identity.current === scope) setAnswerErrors((a) => ({ ...a, [key]: (e as Error).message }))
    } finally {
      pending.current.delete(key)
      if (identity.current === scope) setBusy(new Set(pending.current))
    }
  }

  const backHref = GROUP_B_COLLECTIONS.some((group) => group === id) ? groupBLink(id, 'papers') : `/exams/${id}?view=papers`

  if (error && !collection) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-10">
        <p className="rounded-[12px] border border-mypick bg-mypick-soft p-4 text-mypick">{error}</p>
        <button type="button" onClick={() => setPageRetry((n) => n + 1)} className="mt-3 min-h-11 px-3 underline">
          Retry paper
        </button>
        <Link className="label mt-4 inline-block underline" to={`/exams/${id}`}>
          ← Back to exam
        </Link>
      </div>
    )
  }

  if (!collection) {
    return (
      <main className="pv-shell">
        <div className="fexam-skel" style={{ height: 84, marginBottom: 14 }} />
        <div className="fexam-skel" style={{ height: 52, marginBottom: 18 }} />
        <div className="fexam-skel" style={{ height: 280 }} />
      </main>
    )
  }

  if (!paper) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-10">
        <p role="alert" className="rounded-[12px] border border-mypick bg-mypick-soft p-4 text-mypick">
          This paper is not available in this exam. Choose an available paper from the list.
        </p>
        <Link to={backHref} className="mt-4 inline-flex min-h-11 items-center text-link underline">
          ← Choose a paper
        </Link>
      </div>
    )
  }

  const printedIdentity = paperIdentity(paper)
  const hasFilters = Boolean(query || kind || status || subject)
  const instructionsText = paper.instructions || readiness?.instructions || ''
  const mockHref =
    paper.allow_timed_test && paper.scorable >= 20
      ? `/exams/${id}/mock?paper=${encodeURIComponent(paper.id)}`
      : paper.allow_practice && practiceCount > 0
        ? `/exams/${id}/mock?paper=${encodeURIComponent(paper.id)}&mode=derived`
        : null

  const metaParts = [
    paper.year ? String(paper.year) : 'Past paper',
    `${totalCount.toLocaleString('en-IN')} Qs`,
    paper.duration_minutes ? `${Math.round(paper.duration_minutes / 6) / 10} hrs` : '',
    paper.marks_correct && paper.marks_wrong
      ? `+${paper.marks_correct} / −${Number(paper.marks_wrong).toFixed(2).replace(/\.00$/, '')}`
      : '',
    paper.descriptive > 0 ? `${paper.descriptive} written` : '',
  ].filter(Boolean)

  const jumpNextUnanswered = () => {
    const ordered = [...filtered.slice(activeIndex + 1), ...filtered.slice(0, activeIndex + 1)]
    const next = ordered.find(({ q }) => q.type === 'mcq' && !answers[q.appearance_id])
    if (next) jumpToQuestion(next.q.appearance_id)
  }

  const paletteContent = (
    <>
      <div className="pv-rail-head">
        <span className="pv-rail-title">Question palette</span>
        <span className="pv-rail-stat">
          {checkedCount}/{totalCount}
        </span>
      </div>
      <div className="pv-rail-bar" aria-hidden="true">
        <span style={{ width: `${progressPct}%` }} />
      </div>
      {checkedCount > 0 && (
        <div className="pv-rail-counts">
          <span className="is-ok">✓ {rightCount} right</span>
          {wrongCount > 0 && <span className="is-bad">✕ {wrongCount} wrong</span>}
          {flags.size > 0 && <span className="is-flag">⚑ {flags.size}</span>}
        </div>
      )}
      {subjects.length > 1 && (
        <select
          aria-label="Filter by subject"
          value={subject}
          onChange={(e) => update({ subject: e.target.value })}
          className="pv-select"
        >
          <option value="">All subjects</option>
          {subjects.map(([sid, label]) => (
            <option key={sid} value={sid}>
              {label}
            </option>
          ))}
        </select>
      )}
      <nav aria-label="Printed question map" className="pv-qgrid">
        {filtered.map(({ q, index }) => {
          const ans = answers[q.appearance_id]
          const isFlag = flags.has(q.appearance_id)
          const isCur = active?.q.appearance_id === q.appearance_id
          const cls =
            'pv-qtile' +
            (ans ? (ans.correct ? ' is-right' : ' is-wrong') : '') +
            (isFlag ? ' is-flag' : '') +
            (isCur ? ' is-cur' : '')
          const numText = q.qnum ? q.qnum : String(index + 1)
          return (
            <button
              key={q.appearance_id}
              type="button"
              className={cls}
              title={printedQuestionLabel(q, index) + (q.page ? ` · p.${q.page}` : '')}
              aria-current={isCur ? 'true' : undefined}
              onClick={() => jumpToQuestion(q.appearance_id)}
            >
              {numText}
            </button>
          )
        })}
      </nav>
      <div className="pv-rail-foot">
        <button
          type="button"
          className="pv-next-btn"
          disabled={!filtered.some(({ q }) => q.type === 'mcq' && !answers[q.appearance_id])}
          onClick={jumpNextUnanswered}
        >
          Next unanswered →
        </button>
      </div>
    </>
  )

  return (
    <main className="pv-shell">
      <div className="pv-crumb-row">
        <Link to={backHref} className="pv-back">
          ← {collection.title} · Papers
        </Link>
        {checkedCount > 0 && (
          <span className="pv-live-pill">
            ✓ {rightCount}/{checkedCount} right{flags.size > 0 ? ` · ⚑ ${flags.size}` : ''}
          </span>
        )}
      </div>

      {/* Compact consolidated header */}
      <header className="pv-head">
        <div className="pv-head-main">
          <div className="pv-head-text">
            <h1>{printedIdentity.title}</h1>
            <div className="pv-meta">
              {metaParts.map((part, idx) => (
                <span key={part}>
                  {idx > 0 && <i aria-hidden="true">·</i>} {part}
                </span>
              ))}
              {instructionsText && (
                <>
                  <i aria-hidden="true">·</i>
                  <button type="button" className="pv-inline-link" onClick={() => setInstructionsOpen((v) => !v)}>
                    {instructionsOpen ? 'Hide instructions' : 'Instructions'}
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="pv-head-actions">
            {mockHref && (
              <Link to={mockHref} className="pv-btn is-primary">
                Take as mock →
              </Link>
            )}
            {paper.source_pdf_url && (
              <a href={sourcePageUrl(paper.source_pdf_url, null)} target="_blank" rel="noreferrer" className="pv-btn">
                PDF ↗
              </a>
            )}
          </div>
        </div>
        {instructionsOpen && instructionsText && (
          <p className="pv-instructions">{instructionsText}</p>
        )}
      </header>

      {/* Single compact sticky toolbar */}
      <section aria-label="Paper controls" className="pv-toolbar">
        <div role="group" aria-label="Paper view" className="pv-seg">
          {[
            ['paper', 'List'],
            ['focus', 'One by one'],
            ['source', 'Split PDF'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              className={view === value ? 'is-on' : ''}
              disabled={value === 'source' && !paper.source_pdf_url}
              onClick={() => update({ view: value })}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="pv-search">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={query}
            maxLength={200}
            onChange={(e) => update({ q: e.target.value })}
            placeholder="Search Q# or text…"
            aria-label="Search this paper"
          />
        </label>

        <div className="pv-pills" role="group" aria-label="Quick filter">
          {[
            ['', 'All'],
            ['unchecked', 'Unanswered'],
            ['flagged', flags.size ? `Flagged (${flags.size})` : 'Flagged'],
          ].map(([val, label]) => (
            <button
              key={val}
              type="button"
              aria-pressed={status === val}
              className={'pv-pill' + (status === val ? ' is-on' : '')}
              onClick={() => update({ status: val })}
            >
              {label}
            </button>
          ))}
          {hasWritten && (
            <button
              type="button"
              aria-pressed={kind === 'descriptive'}
              className={'pv-pill' + (kind === 'descriptive' ? ' is-on' : '')}
              onClick={() => update({ kind: kind === 'descriptive' ? '' : 'descriptive' })}
            >
              Written
            </button>
          )}
          {hasFilters && (
            <button type="button" className="pv-clear" onClick={() => update({ q: '', kind: '', status: '', subject: '' })}>
              Reset
            </button>
          )}
        </div>

        <button
          type="button"
          className={'pv-palette-btn' + (mobilePaletteOpen ? ' is-on' : '')}
          aria-expanded={mobilePaletteOpen}
          onClick={() => setMobilePaletteOpen((v) => !v)}
        >
          Q1–{totalCount || '…'} {mobilePaletteOpen ? '▴' : '▾'}
        </button>
      </section>

      {/* Dedicated, jargon-free Editor Bar (visible only to signed-in editors) */}
      {canQuickFix && (
        <section
          aria-label="Editor tools"
          className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[12px] border border-hairline bg-card px-3 py-2 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            Editor tools
          </span>
          <button
            type="button"
            aria-pressed={showAnswers}
            disabled={loadingAnswers}
            onClick={() => void toggleShowAnswers()}
            className={`min-h-8 rounded-full border px-3 font-semibold transition ${
              showAnswers
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-hairline bg-paper text-ink hover:border-ink'
            }`}
          >
            {loadingAnswers ? 'Loading…' : showAnswers ? '✓ Answers shown' : 'Show answers'}
          </button>
          <button
            type="button"
            aria-pressed={keyGridOpen}
            onClick={() => setKeyGridOpen((v) => !v)}
            className={`min-h-8 rounded-full border px-3 font-semibold transition ${
              keyGridOpen
                ? 'border-practice bg-practice text-white'
                : 'border-hairline bg-paper text-ink hover:border-practice'
            }`}
          >
            {keyGridOpen ? 'Hide answer key grid' : 'Answer key grid'}
          </button>
          <button
            type="button"
            aria-pressed={status === 'needs-review'}
            onClick={() => update({ status: status === 'needs-review' ? '' : 'needs-review' })}
            className={`min-h-8 rounded-full border px-3 font-semibold transition ${
              status === 'needs-review'
                ? 'border-practice bg-practice text-white'
                : 'border-hairline bg-paper text-ink hover:border-practice'
            }`}
          >
            Needs review ({indexed.filter(({ q }) => q.answer_status === 'needs-review').length})
          </button>
          <button
            type="button"
            aria-pressed={status === 'unsolved'}
            onClick={() => update({ status: status === 'unsolved' ? '' : 'unsolved' })}
            className={`min-h-8 rounded-full border px-3 font-semibold transition ${
              status === 'unsolved'
                ? 'border-practice bg-practice text-white'
                : 'border-hairline bg-paper text-ink hover:border-practice'
            }`}
          >
            No answer ({indexed.filter(({ q }) => q.answer_status === 'unsolved').length})
          </button>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => setRecentEditsOpen(true)}
            className="min-h-8 rounded-full border border-hairline bg-paper px-3 font-semibold text-ink hover:border-ink"
          >
            Recent edits
          </button>
        </section>
      )}

      {canQuickFix && keyGridOpen && (
        <Suspense
          fallback={
            <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-4 text-xs text-muted">
              Opening answer key grid…
            </div>
          }
        >
          <PaperAnswerKeyGrid
            paperId={paperId}
            paperTitle={paper.title}
            questions={orderedItems}
            initialAnswers={editorAnswers}
            onSaved={(count, updatedAnswers) => {
              setEditorAnswers(updatedAnswers)
              setAnswersLoadedFor(paperId)
              setShowAnswers(true)
              setItems((prev) =>
                prev.map((row) => {
                  const ans = updatedAnswers[row.appearance_id]
                  if (!ans) return row
                  return {
                    ...row,
                    answer_source: (ans.answer_source || 'none') as PaperQuestion['answer_source'],
                    answer_status:
                      ans.answer_index === null
                        ? 'unsolved'
                        : ans.answer_source === 'official'
                          ? 'official'
                          : 'verified',
                  }
                }),
              )
              setFixToast({
                message: `Saved ${count} answer${count === 1 ? '' : 's'} — live everywhere`,
              })
            }}
            onClose={() => setKeyGridOpen(false)}
          />
        </Suspense>
      )}

      {/* Mobile / tablet collapsible palette drawer */}
      {mobilePaletteOpen && <div className="pv-mobile-palette">{paletteContent}</div>}

      {questionError && (
        <p role="alert" className="mt-3 rounded-[10px] border border-mypick bg-mypick-soft p-3 text-sm text-mypick">
          Could not load the full paper: {questionError}.{' '}
          <button type="button" onClick={() => setPageRetry((n) => n + 1)} className="font-semibold underline">
            Retry
          </button>
        </p>
      )}

      <div ref={contentTop} className={'pv-grid' + (view === 'source' ? ' is-split' : '')}>
        <section aria-label="Paper questions" className="pv-main">
          {/* Focus / Split PDF slim navigation bar */}
          {view !== 'paper' && active && (
            <nav aria-label="Question navigation" className="pv-focus-nav">
              <button
                type="button"
                className="pv-btn"
                disabled={activeIndex <= 0}
                onClick={() => jumpToQuestion(filtered[activeIndex - 1].q.appearance_id, view)}
              >
                ← Prev
              </button>
              <span className="pv-focus-pos">
                <strong>{printedQuestionLabel(active.q, active.index)}</strong> · {activeIndex + 1} of {filtered.length}
              </span>
              <button
                type="button"
                className="pv-btn"
                disabled={activeIndex + 1 >= filtered.length}
                onClick={() => jumpToQuestion(filtered[activeIndex + 1].q.appearance_id, view)}
              >
                Next →
              </button>
            </nav>
          )}

          {questionsLoading && items.length === 0 && (
            <div className="space-y-3">
              <div className="fexam-skel" style={{ height: 190 }} />
              <div className="fexam-skel" style={{ height: 190 }} />
            </div>
          )}

          {!questionsLoading && filtered.length === 0 && (
            <div className="pv-empty">
              {items.length ? (
                <>
                  <p>No questions match your filter.</p>
                  {hasFilters && (
                    <button type="button" className="pv-btn" onClick={() => update({ q: '', kind: '', status: '', subject: '' })}>
                      Reset filters
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p>
                    <strong>Original PDF paper</strong> — this written / descriptive paper is available directly in the source PDF.
                  </p>
                  {paper.source_pdf_url && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 10 }}>
                      {view !== 'source' && (
                        <button type="button" className="pv-btn" onClick={() => update({ view: 'source' })}>
                          View PDF side-by-side
                        </button>
                      )}
                      <a href={paper.source_pdf_url} target="_blank" rel="noreferrer" className="pv-btn" style={{ textDecoration: 'none' }}>
                        Open original PDF ↗
                      </a>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="pv-cards">
            {shown.map(({ q, index }) => {
              const blocked = q.held || q.key_disputed || ['duplicate-options', 'unresolved-source'].includes(q.source_defect || '')
              const result = answers[q.appearance_id]
              const editorAns = showAnswers ? editorAnswers[q.appearance_id] : undefined
              const isViewed = !!viewed[q.appearance_id]
              const revealed = !!result || isViewed || showAnswers || q.type !== 'mcq' || blocked
              const correctShown = result && q.option_order
                ? q.option_order.indexOf(result.answer_index)
                : editorAns && editorAns.answer_index !== null
                  ? editorAns.answer_index
                  : -1
              const isFlagged = flags.has(q.appearance_id)
              const scratchOpen = openScratchpads.has(q.appearance_id) || Boolean(notes[q.appearance_id])
              const menuOpen = openMenus === q.appearance_id
              const reportOpen = openReportId === q.appearance_id
              const matchedSyllabus =
                canQuickFix && palette
                  ? matchSyllabusChoice(palette, q.taxonomy_subject_id, q.taxonomy_topic_id)
                  : null
              const paperNum = detectPaperNumber(paper.title || paperId)
              const quickTagOpen = quickTagAppearanceId === q.appearance_id

              return (
                <article
                  key={q.appearance_id}
                  id={'pv-q-' + q.appearance_id}
                  data-protected-content="true"
                  className={'pv-card' + (selected === q.appearance_id ? ' is-selected' : '')}
                >
                  <div className="pv-card-head">
                    <div className="pv-card-id">
                      <span className="pv-qnum">{printedQuestionLabel(q, index)}</span>
                      {canQuickFix && editedIds.has(q.appearance_id) && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10.5px] font-bold text-emerald-900">
                          ✓ Edited
                        </span>
                      )}
                      {canQuickFix && palette ? (
                        <button
                          type="button"
                          aria-expanded={quickTagOpen}
                          onClick={() =>
                            setQuickTagAppearanceId((cur) => (cur === q.appearance_id ? null : q.appearance_id))
                          }
                          title="Tap to change syllabus area in 1 click"
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
                            quickTagOpen
                              ? 'border-practice bg-practice text-white'
                              : matchedSyllabus
                                ? 'border-hairline bg-card text-ink hover:border-practice'
                                : 'border-amber-400 bg-amber-50 text-amber-900 hover:border-amber-600'
                          }`}
                        >
                          {matchedSyllabus ? matchedSyllabus.shortLabel : '+ Tag syllabus'} ▾
                        </button>
                      ) : (
                        sectionLabels.has(q.appearance_id) && <span className="pv-tag">{sectionLabels.get(q.appearance_id)}</span>
                      )}
                      {q.type === 'descriptive' && <span className="pv-tag">Written</span>}
                      {q.marks !== null && <span className="pv-muted">{q.marks}m</span>}
                      {paper.source_pdf_url && q.page && (
                        <a href={sourcePageUrl(paper.source_pdf_url, q.page)} target="_blank" rel="noreferrer" className="pv-page-link">
                          p.{q.page} ↗
                        </a>
                      )}
                      {revealed && (
                        <AnswerProvenance
                          source={q.answer_source}
                          reviewed={q.reviewed_derived}
                          disputed={q.key_disputed}
                          defect={q.source_defect}
                          questionType={q.type}
                          statusOverride={q.answer_status}
                          questionId={q.id}
                        />
                      )}
                    </div>
                    <div className="pv-card-tools">
                      <button
                        type="button"
                        aria-pressed={isFlagged}
                        className={'pv-icon-btn' + (isFlagged ? ' is-flag' : '')}
                        title={isFlagged ? 'Remove flag' : 'Flag to revisit'}
                        onClick={() => toggleFlag(q.appearance_id)}
                      >
                        ⚑
                      </button>
                      {canQuickFix && (
                        <button
                          type="button"
                          aria-expanded={editingAppearanceId === q.appearance_id}
                          className={'pv-icon-btn' + (editingAppearanceId === q.appearance_id ? ' is-flag' : '')}
                          title="Edit this question or answer right here"
                          onClick={() =>
                            setEditingAppearanceId((cur) => (cur === q.appearance_id ? null : q.appearance_id))
                          }
                        >
                          {editingAppearanceId === q.appearance_id ? 'Close' : '✎ Edit'}
                        </button>
                      )}
                      {paper.source_pdf_url && view !== 'source' && (
                        <button
                          type="button"
                          className="pv-icon-btn"
                          title="View beside original PDF"
                          onClick={() => jumpToQuestion(q.appearance_id, 'source')}
                        >
                          PDF
                        </button>
                      )}
                      <div className="pv-menu-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="pv-icon-btn"
                          aria-label="More actions"
                          aria-expanded={menuOpen}
                          onClick={() => setOpenMenus(menuOpen ? null : q.appearance_id)}
                        >
                          ⋯
                        </button>
                        {menuOpen && (
                          <div className="pv-menu" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                toggleScratchpad(q.appearance_id)
                                setOpenMenus(null)
                              }}
                            >
                              {scratchOpen ? 'Hide scratchpad' : 'Open scratchpad'}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenReportId(reportOpen ? null : q.appearance_id)
                                setOpenMenus(null)
                              }}
                            >
                              Report an issue
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {quickTagOpen && palette && (
                    <div className="mt-2.5 rounded-[10px] border border-hairline bg-paper p-2.5">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-ink">
                          Tap syllabus area ({palette.examLabel})
                        </span>
                        <button
                          type="button"
                          onClick={() => setQuickTagAppearanceId(null)}
                          className="text-muted hover:text-ink"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[...palette.choices]
                          .sort((a, b) => {
                            if (!paperNum) return 0
                            const am = a.paper === paperNum ? 0 : 1
                            const bm = b.paper === paperNum ? 0 : 1
                            return am - bm
                          })
                          .map((choice) => {
                            const active = matchedSyllabus?.id === choice.id
                            return (
                              <button
                                key={choice.id}
                                type="button"
                                disabled={quickTagBusy === q.appearance_id}
                                onClick={() => void handleQuickTag(q, choice)}
                                className={`min-h-8 rounded-full border px-2.5 py-1 text-xs font-semibold transition disabled:opacity-40 ${
                                  active
                                    ? 'border-practice bg-practice text-white'
                                    : 'border-hairline bg-card text-ink hover:border-practice'
                                }`}
                              >
                                {active ? '✓ ' : ''}
                                {choice.label}
                              </button>
                            )
                          })}
                      </div>
                    </div>
                  )}

                  {editingAppearanceId === q.appearance_id && (
                    <Suspense
                      fallback={
                        <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-3.5 text-xs text-muted">
                          Opening editor…
                        </div>
                      }
                    >
                      <InlineQuestionFixer
                        canonicalId={q.id}
                        appearanceId={q.appearance_id}
                        collectionId={id}
                        paperHint={paper.title || paperId}
                        onSaved={(res) => handleQuickFixSaved(q.appearance_id, res, false)}
                        onSavedAndNext={
                          filtered.findIndex((item) => item.q.appearance_id === q.appearance_id) < filtered.length - 1
                            ? (res) => handleQuickFixSaved(q.appearance_id, res, true)
                            : undefined
                        }
                        onCancel={() => setEditingAppearanceId(null)}
                      />
                    </Suspense>
                  )}

                  {blocked && (
                    <p role="note" className="pv-warn">
                      Excluded from scoring. {q.dispute_note || 'Source needs clarification before reliable scoring.'}
                    </p>
                  )}

                  {(q.direction || q.passage) && (
                    <div className="pv-context">
                      <SourceQuestionContext direction={q.direction} passage={q.passage} />
                    </div>
                  )}

                  <div className="pv-stem">
                    <SourceQuestionText
                      instruction={[q.direction, q.question].filter(Boolean).join(' ')}
                      text={q.question_markup ?? q.question}
                    />
                  </div>

                  {q.figure_image_url && (
                    <ZoomableFigure
                      src={q.figure_image_url}
                      alt={`Original source figure for question ${q.qnum ?? ''}`}
                      className="mt-2 block max-w-xl overflow-hidden rounded-[8px] border border-hairline bg-paper"
                    />
                  )}

                  {!!q.options.length && (
                    <AnswerOptions as="ol" className="pv-options">
                      {q.options.map((option, i) => {
                        const correct = (!!result || showAnswers) && i === correctShown
                        const wrong = result && picked[q.appearance_id] === i && !result.correct
                        const sel = picked[q.appearance_id] === i
                        return (
                          <li key={i}>
                            <button
                              type="button"
                              disabled={
                                blocked ||
                                !q.option_order ||
                                q.answer_source === 'none' ||
                                !!result ||
                                isViewed ||
                                busy.has(q.appearance_id) ||
                                option == null
                              }
                              onClick={() => void check(q, i)}
                              aria-pressed={sel}
                              data-answer-state={correct ? 'correct' : wrong ? 'wrong' : sel ? 'selected' : 'neutral'}
                              className={
                                'pv-opt' +
                                (correct ? ' is-correct' : wrong ? ' is-wrong' : sel ? ' is-selected' : '')
                              }
                            >
                              <span className="pv-opt-key">{LETTERS[i]}</span>
                              <span className="pv-opt-body">
                                {option == null ? 'Option unavailable in source' : <SourceQuestionText text={q.options_markup?.[i] ?? option} />}
                                {correct && <small className="pv-opt-tag">{sel ? 'Correct' : 'Answer'}</small>}
                                {wrong && <small className="pv-opt-tag">Your pick</small>}
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </AnswerOptions>
                  )}

                  {canQuickFix &&
                    q.type === 'mcq' &&
                    q.options.length > 0 &&
                    editingAppearanceId !== q.appearance_id &&
                    (() => {
                      const qStatus =
                        q.answer_status ||
                        (q.answer_source === 'none'
                          ? 'unsolved'
                          : q.answer_source === 'derived' || q.answer_source === 'inferred' || q.key_disputed
                            ? 'needs-review'
                            : 'official')
                      if (qStatus !== 'needs-review' && qStatus !== 'unsolved') return null
                      return (
                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50/90 px-3 py-2 text-xs text-amber-950">
                          <span className="font-bold">
                            {qStatus === 'unsolved' ? 'No answer yet:' : 'Needs review:'}
                          </span>
                          {qStatus === 'needs-review' && (
                            <button
                              type="button"
                              disabled={quickTagBusy === q.appearance_id}
                              onClick={() => void handleQuickConfirmAnswer(q)}
                              className="rounded-md bg-emerald-600 px-2.5 py-1 font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {quickTagBusy === q.appearance_id
                                ? 'Saving…'
                                : editorAns?.answer_index != null && LETTERS[editorAns.answer_index]
                                  ? `✓ Confirm ${LETTERS[editorAns.answer_index]}`
                                  : '✓ Confirm suggested'}
                            </button>
                          )}
                          <span className="text-amber-900/80">
                            {qStatus === 'needs-review' ? 'Or set right:' : 'Set right answer:'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            {q.options.map((_, idx) => (
                              <button
                                key={idx}
                                type="button"
                                disabled={quickTagBusy === q.appearance_id}
                                onClick={() => void handleQuickConfirmAnswer(q, idx)}
                                title={`Set ${LETTERS[idx]} as confirmed right answer`}
                                className="inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-amber-400/80 bg-white px-2 font-mono text-xs font-bold text-ink hover:border-emerald-600 hover:bg-emerald-600 hover:text-white disabled:opacity-50"
                              >
                                {LETTERS[idx]}
                              </button>
                            ))}
                          </span>
                        </div>
                      )
                    })()}

                  {showAnswers && q.type === 'mcq' && editorAns && (
                    <div className="mt-2 rounded-lg border border-hairline bg-paper px-3 py-2 text-xs text-secondary">
                      {editorAns.answer_index === null ? (
                        <span className="font-semibold text-amber-900">
                          No answer stored yet — click ✎ Edit to set the right letter.
                        </span>
                      ) : (
                        <>
                          <strong className="text-emerald-800">
                            Stored answer: {LETTERS[editorAns.answer_index] || editorAns.answer_index + 1}
                          </strong>
                          {editorAns.explanation && (
                            <p className="mt-1 whitespace-pre-line text-ink">{editorAns.explanation}</p>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {answerErrors[q.appearance_id] && (
                    <p role="alert" className="mt-2 text-xs text-mypick">
                      {answerErrors[q.appearance_id]}
                    </p>
                  )}

                  {q.type === 'mcq' && !q.option_order && (
                    <p className="mt-2 text-xs text-secondary">Readable only — answer mapping unavailable for this appearance.</p>
                  )}

                  {q.type === 'descriptive' && (
                    <p className="mt-2 text-xs text-secondary">Written question — not automatically scored.</p>
                  )}

                  {duplicateGroups.representative.has(q.appearance_id) && (
                    <p className="mt-2 text-xs text-secondary">
                      Duplicate extraction.{' '}
                      <button
                        type="button"
                        onClick={() => jumpToQuestion(duplicateGroups.representative.get(q.appearance_id)!, 'focus')}
                        className="font-semibold text-link underline"
                      >
                        Open main copy
                      </button>
                    </p>
                  )}

                  {q.type === 'mcq' && (
                    <PracticeAnswerPanel
                      options={q.options}
                      showNext={view !== 'paper'}
                      key={paperId + ':' + q.appearance_id}
                      qid={q.id}
                      question={q.question}
                      context={{
                        reviewed: q.reviewed_derived,
                        disputed: q.key_disputed,
                        defect: q.source_defect,
                        statusOverride: q.answer_status,
                      }}
                      result={result}
                      topic={[q.taxonomy_subject, q.taxonomy_topic].filter(Boolean).join(' / ')}
                      paperId={paperId}
                      year={q.year ?? paper.year}
                      available={!blocked && q.answer_source !== 'none'}
                      disabled={busy.has(q.appearance_id)}
                      onBusy={(value) =>
                        setBusy((old) => {
                          const next = new Set(old)
                          if (value) next.add(q.appearance_id)
                          else next.delete(q.appearance_id)
                          return next
                        })
                      }
                      onViewed={(value) => setViewed((old) => ({ ...old, [q.appearance_id]: value }))}
                      onRetry={() => {
                        setPicked((old) => {
                          const next = { ...old }
                          delete next[q.appearance_id]
                          return next
                        })
                        setAnswers((old) => {
                          const next = { ...old }
                          delete next[q.appearance_id]
                          return next
                        })
                      }}
                      onNext={() => {
                        const pos = filtered.findIndex((item) => item.q.appearance_id === q.appearance_id)
                        const next = filtered[pos + 1]
                        if (next) jumpToQuestion(next.q.appearance_id, view)
                        else setAnswerErrors((old) => ({ ...old, [q.appearance_id]: 'Reached the end of this paper.' }))
                      }}
                    />
                  )}

                  {scratchOpen && (
                    <div className="pv-scratch">
                      <div className="pv-scratch-head">
                        <span>Scratchpad (this visit only)</span>
                        <button type="button" onClick={() => toggleScratchpad(q.appearance_id)}>
                          Hide
                        </button>
                      </div>
                      <textarea
                        aria-label={'Scratchpad for ' + printedQuestionLabel(q, index)}
                        maxLength={20000}
                        rows={3}
                        value={notes[q.appearance_id] || ''}
                        onChange={(e) => setNotes((n) => ({ ...n, [q.appearance_id]: e.target.value }))}
                        placeholder="Rough work or notes…"
                      />
                    </div>
                  )}

                  {reportOpen && (
                    <div className="mt-2 border-t border-hairline pt-2">
                      <QuestionReport key={q.id + paperId} qid={q.id} paperId={paperId} />
                    </div>
                  )}

                  {revealed && (
                    <div className="pv-card-foot">
                      {q.taxonomy_topic && <span className="pv-topic-pill">{q.taxonomy_topic}</span>}
                      <QuestionActions questionType={q.type} qid={q.id} context={{ paper_id: paperId, collection_id: id }} answeredSignal={result} />
                    </div>
                  )}
                </article>
              )
            })}
          </div>

          {/* Compact pagination in List mode */}
          {view === 'paper' && filtered.length > PAGE_SIZE && (
            <nav aria-label="Paper pages" className="pv-pager">
              <button
                type="button"
                className="pv-btn"
                disabled={safeOffset === 0}
                onClick={() => {
                  setOffset(Math.max(0, safeOffset - PAGE_SIZE))
                  contentTop.current?.scrollIntoView({ block: 'start' })
                }}
              >
                ← Prev {PAGE_SIZE}
              </button>
              <span className="pv-pager-info">
                Q{safeOffset + 1}–{Math.min(safeOffset + PAGE_SIZE, filtered.length)} of {filtered.length}
              </span>
              <button
                type="button"
                className="pv-btn"
                disabled={safeOffset + PAGE_SIZE >= filtered.length}
                onClick={() => {
                  setOffset(safeOffset + PAGE_SIZE)
                  contentTop.current?.scrollIntoView({ block: 'start' })
                }}
              >
                Next {PAGE_SIZE} →
              </button>
            </nav>
          )}
        </section>

        {/* Desktop sticky Question Palette OR Split PDF viewer */}
        {view === 'source' && paper.source_pdf_url ? (
          <aside aria-label="Original PDF alongside question" className="pv-pdf-pane">
            <div className="pv-pdf-head">
              <strong>Original PDF{active?.q.page ? ` · p.${active.q.page}` : ''}</strong>
              <a href={sourcePageUrl(paper.source_pdf_url, active?.q.page ?? null)} target="_blank" rel="noreferrer" className="pv-inline-link">
                Open full PDF ↗
              </a>
            </div>
            <Suspense fallback={<p className="p-4 text-sm text-secondary">Loading PDF…</p>}>
              <PaperPdf url={paper.source_pdf_url} questionPage={active?.q.page ?? null} questionId={active?.q.appearance_id || ''} />
            </Suspense>
          </aside>
        ) : (
          <aside aria-label="Question palette" className="pv-rail">
            {paletteContent}
          </aside>
        )}
      </div>

      {canQuickFix && recentEditsOpen && (
        <Suspense fallback={null}>
          <RecentEditsModal
            onClose={() => setRecentEditsOpen(false)}
            onReverted={(item, aid) => {
              const targetAid =
                aid || items.find((row) => row.id === item.id)?.appearance_id || null
              if (targetAid) applyQuickFixToPaper(targetAid, item)
              setFixToast({ message: 'Undone — restored previous version' })
            }}
          />
        </Suspense>
      )}

      {fixToast && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink px-4 py-2.5 text-xs font-medium text-paper shadow-lg"
        >
          <span>{fixToast.mfaLink ? fixToast.message : `✓ ${fixToast.message}`}</span>
          {fixToast.mfaLink && (
            <a
              href="/account/security"
              target="_blank"
              rel="noreferrer"
              className="rounded-full bg-paper/15 px-2.5 py-1 font-semibold text-paper underline hover:bg-paper/25"
            >
              Account security ↗
            </a>
          )}
          {fixToast.undo && (
            <button
              type="button"
              disabled={undoing}
              onClick={() => void handleUndoFix()}
              className="rounded-full bg-paper/15 px-2.5 py-1 font-semibold text-paper hover:bg-paper/25 disabled:opacity-50"
            >
              {undoing ? 'Undoing…' : 'Undo'}
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setFixToast(null)}
            className="text-paper/70 hover:text-paper"
          >
            ✕
          </button>
        </div>
      )}
    </main>
  )
}
