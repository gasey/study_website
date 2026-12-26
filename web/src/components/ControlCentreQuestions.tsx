import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { reviewRequest, stateLabel, type BankSnapshot, type TaxonomyNode } from '../lib/review'
import { tagReviewHref } from '../lib/editorialTagFilters'
import { nextReviewTarget } from '../lib/adminReviewFlow'
import { SourceQuestionContext, SourceQuestionText } from './SourceQuestionText'
import AdminAnswerDecision, { type AnswerDecisionReceipt } from './AdminAnswerDecision'

const PaperPdf = lazy(() => import('./PaperPdf'))
const ControlCentreQuickSolver = lazy(() => import('./ControlCentreQuickSolver'))
const InlineQuestionFixer = lazy(() => import('./InlineQuestionFixer'))

function extractSingleChatAnswer(
  rawText: string,
  optionCount: number,
): { answerIndex: number | null; explanation: string } {
  const text = rawText.trim()
  if (!text) return { answerIndex: null, explanation: '' }
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fence ? fence[1].trim() : text
  try {
    const parsed = JSON.parse(candidate)
    const obj = Array.isArray(parsed) ? parsed[0] : parsed
    if (obj && typeof obj === 'object') {
      const rec = obj as Record<string, unknown>
      const rawAns = String(rec.answer ?? rec.answer_letter ?? '').trim().toUpperCase()
      const idx =
        typeof rec.answer_index === 'number'
          ? rec.answer_index
          : LETTERS.indexOf(rawAns.replace(/[^A-E]/g, '').slice(0, 1))
      return {
        answerIndex: idx >= 0 && idx < optionCount ? idx : null,
        explanation: String(rec.explanation || '').trim(),
      }
    }
  } catch {
    // Plain-text extraction
  }
  const match =
    text.match(/(?:correct\s+)?(?:answer|option)\s*(?:is|:|\-)\s*\*?\*?\(?([A-E])\)?\*?\*?/i) ||
    text.match(/^\s*\*?\*?\(?([A-E])\)?\*?\*?(?:\s*[:.\-–—)]|\s)/)
  let answerIndex: number | null = null
  if (match) {
    const idx = LETTERS.indexOf(match[1].toUpperCase())
    if (idx >= 0 && idx < optionCount) answerIndex = idx
  }
  const explanation = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\*\*/g, '')
    .trim()
  return { answerIndex, explanation }
}

const LETTERS = ['A', 'B', 'C', 'D', 'E']

interface QuestionRow {
  review_task?: string
  review_reason?: string
  work_id?: string | null
  work_state?: string | null
  work_kind?: string | null
  appearance_id?: string | null
  paper_title?: string | null
  qnum?: string | null
  page?: number | null
  id: string
  type: string
  question: string
  answer_status: string
  answer_source: string
  missing_answer: boolean
  status: string
  source_defect: string | null
  subject_id: string | null
  subject_label: string | null
  topic_label: string | null
}

interface Inspection {
  canonical: QuestionRow & {
    options: (string | null)[]
    answer_text: string | null
    answer_key_ref: string | null
    dispute_note: string | null
    subtopic_label: string | null
  }
  snapshot: BankSnapshot & {
    figure_url: string | null
    metadata: { sourceDefect: string | null; disputeNote: string | null }
  }
  appearances: {
    id: string
    paper_id: string
    qnum: string | null
    page: number | null
    is_primary: boolean
    exam_name: string | null
    year: number | null
  }[]
  appearance_total: number
  appearance_offset: number
  proposals: { id: string; title: string; kind: string; state: string; revision: number }[]
  luna_draft: {
    appearance_id: string
    subject: string
    paper_id: string
    physical_pdf_page: number
    printed_qnum: string
    luna_proposed_index: number | null
    luna_proposed_option: string | null
    luna_worked_solution: string
    luna_issue: string | null
    source_review_reason: string | null
    outcome: string
  } | null
}

interface AnswerDecisionBaseline {
  viewer_id: string
  baseline_hash: string
  question_state: string
  documents: { id: string; title: string; key_status: string | null }[]
  history: {
    id: string
    mode: string
    reason: string
    administrator: string
    publication_state: string | null
    created_at: string
  }[]
}

interface LocalDraft {
  stem?: string
  options?: string[]
  answerIndex?: number | null
  explanation?: string
  subjectId?: string
  topicId?: string
  subtopicId?: string
  updatedAt: number
}

interface RetagPreviewItem {
  question_id: string
  appearance_id: string
  baseline_hash: string
  source_version: string
  record: {
    question: string
    classification: { subject_id: string; topic_id?: string | null; subtopic_id?: string | null }
  }
}

interface ViewDef {
  key: string
  label: string
  countKey?: string
  params: { issue?: string; answer_status?: string; review_task?: string }
}

const SAVED_VIEWS: readonly ViewDef[] = [
  { key: 'all', label: 'All questions', countKey: 'total', params: {} },
  {
    key: 'needs-review',
    label: 'Needs review',
    countKey: 'needs_review',
    params: { answer_status: 'needs-review' },
  },
  {
    key: 'disputed',
    label: 'Answer conflicts',
    countKey: 'disputed',
    params: { issue: 'disputed' },
  },
  { key: 'missing', label: 'Missing answer', countKey: 'missing', params: { issue: 'missing' } },
  {
    key: 'missing-explanation',
    label: 'Missing explanation',
    countKey: 'missing_explanation',
    params: { issue: 'missing-explanation' },
  },
  { key: 'defect', label: 'Source defects', countKey: 'missing_context', params: { issue: 'defect' } },
  { key: 'held', label: 'Held / Unpublished', countKey: 'held', params: { issue: 'held' } },
  { key: 'official', label: 'Official keys', params: { answer_status: 'official' } },
  { key: 'verified', label: 'Verified solutions', params: { answer_status: 'verified' } },
  { key: 'written', label: 'Written questions', params: { answer_status: 'written' } },
]

const ISSUES = [
  ['all', 'Any issue'],
  ['disputed', 'Disputed answers'],
  ['missing-explanation', 'Missing explanations'],
  ['missing-figure', 'Flagged missing figures'],
  ['missing-context', 'Flagged source-context'],
  ['missing', 'Missing MCQ answers'],
  ['defect', 'Source defects'],
  ['held', 'Held from scoring'],
  ['malformed', 'Malformed MCQ options'],
  ['unverified', 'Unofficial answers'],
  ['keyed', 'Official / transcribed keys'],
  ['descriptive', 'Descriptive questions'],
] as const

function draftKey(qid: string, appearanceId: string) {
  return `finna.cc-qdraft:${qid}:${appearanceId}`
}

function readStoredDraft(qid: string, appearanceId: string): LocalDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(qid, appearanceId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as LocalDraft
    if (!parsed || typeof parsed.updatedAt !== 'number') return null
    if (Date.now() - parsed.updatedAt > 7 * 86400 * 1000) return null
    return parsed
  } catch {
    return null
  }
}

function writeStoredDraft(qid: string, appearanceId: string, draft: LocalDraft | null) {
  try {
    if (!draft) localStorage.removeItem(draftKey(qid, appearanceId))
    else localStorage.setItem(draftKey(qid, appearanceId), JSON.stringify(draft))
  } catch {
    /* ignore storage quota errors */
  }
}

function rowIssueMeta(q: QuestionRow): { label: string; color: string } | null {
  if (q.status === 'held') return { label: 'Held from scoring', color: '#7E4800' }
  if (q.source_defect) return { label: q.source_defect, color: '#99291A' }
  if (q.missing_answer && q.type === 'mcq') return { label: 'Missing answer', color: '#99291A' }
  if (q.review_task === 'failed') return { label: 'Publication failed', color: '#99291A' }
  if (q.review_task === 'publishing') return { label: 'Publishing…', color: '#1A3FA3' }
  if (q.answer_status === 'needs-review') return { label: 'Needs review', color: '#7E4800' }
  if (q.answer_status === 'unsolved') return { label: 'Unsolved', color: '#99291A' }
  return null
}

function activeViewKey(issue: string, answerStatus: string): string {
  if (issue === 'disputed') return 'disputed'
  if (issue === 'missing') return 'missing'
  if (issue === 'missing-explanation') return 'missing-explanation'
  if (issue === 'defect') return 'defect'
  if (issue === 'held') return 'held'
  if (answerStatus === 'needs-review' && issue === 'all') return 'needs-review'
  if (answerStatus === 'official' && issue === 'all') return 'official'
  if (answerStatus === 'verified' && issue === 'all') return 'verified'
  if (answerStatus === 'written' && issue === 'all') return 'written'
  return 'all'
}

export default function ControlCentreQuestions({
  taxonomy,
  taxonomyReady = true,
  grants,
  mfaRequired = false,
  onHold,
}: {
  taxonomy: TaxonomyNode[]
  taxonomyReady?: boolean
  grants: { role: string; subject_id: string | null }[]
  mfaRequired?: boolean
  onHold: (q: QuestionRow) => void
}) {
  const [params, setParams] = useSearchParams()
  const reviewTask = params.get('review_task') || 'all'
  const answerStatus = params.get('answer_status') || ''
  const exam = params.get('exam') || ''
  const year = params.get('year') || ''
  const topic = params.get('topic') || ''
  const search = params.get('q') || ''
  const issue = params.get('issue') || 'all'
  const subject = params.get('subject') || ''
  const paper = params.get('paper') || ''
  const selected = params.get('question') || ''
  const appearance = params.get('appearance') || ''
  const offset = Math.max(0, Math.min(1000000, Number(params.get('offset')) || 0))

  const [query, setQuery] = useState(search)
  const [yearInput, setYearInput] = useState(year)
  const [paperInput, setPaperInput] = useState(paper)
  const [showFilters, setShowFilters] = useState(false)
  const [listRefresh, setListRefresh] = useState(0)

  const [exams, setExams] = useState<{ id: string; title: string }[]>([])
  const [qualityCounts, setQualityCounts] = useState<Record<string, number> | null>(null)
  const [data, setData] = useState<{
    items: QuestionRow[]
    total: number
    task_counts?: Record<string, number>
  } | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState('')
  const [appliedKey, setAppliedKey] = useState('')

  const [detail, setDetail] = useState<Inspection | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [adBaseline, setAdBaseline] = useState<AnswerDecisionBaseline | null>(null)
  const [revisions, setRevisions] = useState<
    {
      id: number
      revision_no: number
      stem: string
      options: string[]
      answer_index: number | null
      explanation: string
      basis: string
      reason: string
      actor: string
      created_at: string
    }[]
  >([])
  const [impact, setImpact] = useState<{
    attempts: number
    modules: number
    open_reports: number
    live_events: { id: string; kind: string; entries: number }[]
  } | null>(null)

  const [edTab, setEdTab] = useState<'edit' | 'preview' | 'history'>('edit')
  const [showSource, setShowSource] = useState(false)
  const [showFullAnswerForm, setShowFullAnswerForm] = useState(false)

  // Editable draft fields for active question
  const [stem, setStem] = useState('')
  const [options, setOptions] = useState<string[]>([])
  const [answerIndex, setAnswerIndex] = useState<number | null>(null)
  const [explanation, setExplanation] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [topicId, setTopicId] = useState('')
  const [subtopicId, setSubtopicId] = useState('')
  const [preserveOfficialKey, setPreserveOfficialKey] = useState(false)
  const [reasonNote, setReasonNote] = useState('')
  const [storedDraftBanner, setStoredDraftBanner] = useState<LocalDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedAtMap, setSavedAtMap] = useState<Record<string, string>>({})

  // Bulk selection & Edit tags drawer + AI Quick Solver
  const [selectedRows, setSelectedRows] = useState<Record<string, QuestionRow>>({})
  const [bulkOpen, setBulkOpen] = useState(false)
  const [solverOpen, setSolverOpen] = useState(false)
  const [chatStripOpen, setChatStripOpen] = useState(false)
  const [simpleFixOpen, setSimpleFixOpen] = useState(false)
  const [chatReplyText, setChatReplyText] = useState('')
  const [singleAiBusy, setSingleAiBusy] = useState(false)
  const [singleAiNote, setSingleAiNote] = useState('')
  const [bulkMode, setBulkMode] = useState<'replace_primary' | 'add_related' | 'remove_related'>(
    'replace_primary',
  )
  const [bulkSubjectId, setBulkSubjectId] = useState('')
  const [bulkTopicId, setBulkTopicId] = useState('')
  const [bulkReason, setBulkReason] = useState('')
  const [bulkPreview, setBulkPreview] = useState<RetagPreviewItem[] | null>(null)
  const [bulkLoading, setBulkLoading] = useState(false)
  const [bulkError, setBulkError] = useState('')

  // Toast with optional Undo
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((text: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current)
    setToast({ text, undo })
    toastTimer.current = window.setTimeout(() => setToast(null), 6000)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const listKey = JSON.stringify([
    search,
    issue,
    subject,
    paper,
    answerStatus,
    exam,
    year,
    topic,
    offset,
    reviewTask,
  ])

  const updateParams = useCallback(
    (values: Record<string, string>, reset = true) => {
      setParams((previous) => {
        const next = new URLSearchParams(previous)
        for (const [k, v] of Object.entries(values)) {
          if (v) next.set(k, v)
          else next.delete(k)
        }
        if (reset) {
          next.delete('offset')
          next.delete('open_first')
          next.delete('return_report')
        }
        next.set('tab', 'questions')
        return next
      })
    },
    [setParams],
  )

  useEffect(() => {
    setQuery(search)
  }, [search])
  useEffect(() => {
    setYearInput(year)
  }, [year])
  useEffect(() => {
    setPaperInput(paper)
  }, [paper])

  useEffect(() => {
    if (query.trim() === search) return
    const t = window.setTimeout(() => updateParams({ q: query.trim() }), 280)
    return () => window.clearTimeout(t)
  }, [query, search, updateParams])

  useEffect(() => {
    if (
      yearInput === year ||
      !(yearInput === '' || (/^\d{4}$/.test(yearInput) && Number(yearInput) >= 1900 && Number(yearInput) <= 2100))
    ) {
      return
    }
    const t = window.setTimeout(() => updateParams({ year: yearInput }), 300)
    return () => window.clearTimeout(t)
  }, [yearInput, year, updateParams])

  // Load static exam list once per session (cached 5 min)
  useEffect(() => {
    if (!grants.some((g) => g.subject_id === null)) return
    let live = true
    reviewRequest<{ items: { id: string; title: string }[] }>('/admin/bank/inventory/exams')
      .then((r) => {
        if (live) setExams(r.items)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [grants])

  // Load quality counts for left Views rail
  useEffect(() => {
    let live = true
    reviewRequest<Record<string, number>>('/admin/bank/quality')
      .then((r) => {
        if (live) setQualityCounts(r)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [listRefresh])

  // Fetch question list
  useEffect(() => {
    let live = true
    setListLoading(true)
    setListError('')
    const qs = new URLSearchParams({
      q: search,
      issue,
      offset: String(offset),
      limit: '20',
      review_task: reviewTask,
    })
    if (subject) qs.set('subject_id', subject)
    if (paper) qs.set('paper_id', paper)
    if (answerStatus) qs.set('answer_status', answerStatus)
    if (exam) qs.set('exam_id', exam)
    if (/^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= 2100) qs.set('year', year)
    if (topic) qs.set('topic_id', topic)

    reviewRequest<{ items: QuestionRow[]; total: number; task_counts?: Record<string, number> }>(
      '/admin/bank/questions?' + qs,
    )
      .then((res) => {
        if (!live) return
        setData(res)
        setAppliedKey(listKey)
      })
      .catch((e) => {
        if (live) setListError(e instanceof Error ? e.message : 'Could not load questions')
      })
      .finally(() => {
        if (live) setListLoading(false)
      })
    return () => {
      live = false
    }
  }, [
    search,
    issue,
    subject,
    paper,
    answerStatus,
    exam,
    year,
    topic,
    offset,
    reviewTask,
    listRefresh,
    listKey,
  ])

  // Auto-select first question on desktop when list loads and none is selected
  useEffect(() => {
    if (selected || !data?.items.length || appliedKey !== listKey) return
    if (typeof window !== 'undefined' && window.innerWidth < 1024) return
    const first = data.items[0]
    updateParams({ question: first.id, appearance: first.appearance_id || '' }, false)
  }, [selected, data, appliedKey, listKey, updateParams])

  // Fetch selected question inspection + revisions + answer-decision baseline IN PARALLEL
  useEffect(() => {
    if (!selected) {
      setDetail(null)
      setAdBaseline(null)
      setDetailError('')
      return
    }
    let live = true
    setDetailLoading(true)
    setDetailError('')
    setSaveError('')
    setShowFullAnswerForm(false)
    setChatReplyText('')
    setSingleAiNote('')
    const encodedId = encodeURIComponent(selected)
    const qs = new URLSearchParams({ appearance_offset: '0' })
    if (appearance) qs.set('appearance_id', appearance)

    // Fire revisions immediately in parallel with inspect (no waterfall)
    reviewRequest<{
      items: {
        id: number
        revision_no: number
        stem: string
        options: string[]
        answer_index: number | null
        explanation: string
        basis: string
        reason: string
        actor: string
        created_at: string
      }[]
    }>('/admin/cc/questions/' + encodedId + '/revisions')
      .then((rv) => {
        if (live) setRevisions(rv.items || [])
      })
      .catch(() => {
        if (live) setRevisions([])
      })

    // If appearance is already known from the row/URL, fire answer-decision in parallel too
    const prefetchedAppearance = appearance || ''
    if (prefetchedAppearance) {
      reviewRequest<AnswerDecisionBaseline>(
        '/admin/bank/questions/' +
          encodedId +
          '/answer-decision?appearance_id=' +
          encodeURIComponent(prefetchedAppearance),
      )
        .then((b) => {
          if (live) setAdBaseline(b)
        })
        .catch(() => {
          if (live) setAdBaseline(null)
        })
    }

    reviewRequest<Inspection>('/admin/bank/questions/' + encodedId + '/inspect?' + qs)
      .then((res) => {
        if (!live) return
        setDetail(res)
        const rec = res.snapshot.record
        setStem(rec.question || '')
        setOptions((rec.options || []).map((o) => o ?? ''))
        setAnswerIndex(rec.answerIndex)
        setExplanation(rec.explanation || '')
        setSubjectId(rec.classification?.subject_id || res.canonical.subject_id || '')
        setTopicId(rec.classification?.topic_id || '')
        setSubtopicId(rec.classification?.subtopic_id || '')
        setPreserveOfficialKey(['official', 'key'].includes(rec.answerSource || ''))
        setReasonNote('')
        const stored = readStoredDraft(res.canonical.id, rec.id)
        setStoredDraftBanner(stored)
        // Fetch answer-decision only if appearance wasn't already prefetched or differed
        if (!prefetchedAppearance || prefetchedAppearance !== rec.id) {
          reviewRequest<AnswerDecisionBaseline>(
            '/admin/bank/questions/' +
              encodedId +
              '/answer-decision?appearance_id=' +
              encodeURIComponent(rec.id),
          )
            .then((b) => {
              if (live) setAdBaseline(b)
            })
            .catch(() => {
              if (live) setAdBaseline(null)
            })
        }
      })
      .catch((e) => {
        if (live) setDetailError(e instanceof Error ? e.message : 'Could not inspect question')
      })
      .finally(() => {
        if (live) setDetailLoading(false)
      })
    return () => {
      live = false
    }
  }, [selected, appearance, listRefresh])

  // Silently prefetch the next question in the current list so J / ⌘↵ renders in 0ms
  useEffect(() => {
    if (!selected || !detail || detailLoading || !data?.items.length) return
    const idx = data.items.findIndex((q) => q.id === selected)
    if (idx < 0 || idx + 1 >= data.items.length) return
    const next = data.items[idx + 1]
    const nextId = encodeURIComponent(next.id)
    const nextQs = new URLSearchParams({ appearance_offset: '0' })
    if (next.appearance_id) nextQs.set('appearance_id', next.appearance_id)
    const timer = window.setTimeout(() => {
      void reviewRequest('/admin/bank/questions/' + nextId + '/inspect?' + nextQs).catch(() => {})
      void reviewRequest('/admin/cc/questions/' + nextId + '/revisions').catch(() => {})
      if (next.appearance_id) {
        void reviewRequest(
          '/admin/bank/questions/' +
            nextId +
            '/answer-decision?appearance_id=' +
            encodeURIComponent(next.appearance_id),
        ).catch(() => {})
      }
    }, 180)
    return () => window.clearTimeout(timer)
  }, [selected, detail, detailLoading, data])

  const currentRecord = detail?.snapshot.record
  const sourcePaper = detail?.snapshot.paper
  const sourceURL = sourcePaper?.source_pdf_url
    ? sourcePaper.source_pdf_url.split('#')[0] +
      (currentRecord?.page ? '#page=' + currentRecord.page : '')
    : null

  const canDecide = grants.some(
    (g) =>
      ['owner', 'publisher'].includes(g.role) &&
      (!g.subject_id || g.subject_id === detail?.canonical.subject_id),
  )

  // Dirty detection
  const stemChanged = !!currentRecord && stem !== (currentRecord.question || '')
  const optionsChanged = useMemo(() => {
    if (!currentRecord) return false
    const base = (currentRecord.options || []).map((o) => o ?? '')
    if (base.length !== options.length) return true
    return options.some((o, i) => o !== base[i])
  }, [currentRecord, options])
  const answerChanged = !!currentRecord && answerIndex !== currentRecord.answerIndex
  const explanationChanged =
    !!currentRecord && explanation.trim() !== (currentRecord.explanation || '').trim()
  const taxonomyChanged =
    !!currentRecord &&
    !!subjectId &&
    (subjectId !== (currentRecord.classification?.subject_id || detail?.canonical.subject_id || '') ||
      topicId !== (currentRecord.classification?.topic_id || '') ||
      subtopicId !== (currentRecord.classification?.subtopic_id || ''))

  const isDirty = stemChanged || optionsChanged || answerChanged || explanationChanged || taxonomyChanged

  // Fetch live learner impact counts when an answer change is being prepared
  useEffect(() => {
    if (!answerChanged || !detail?.canonical.id) {
      setImpact(null)
      return
    }
    let live = true
    reviewRequest<{
      attempts: number
      modules: number
      open_reports: number
      live_events: { id: string; kind: string; entries: number }[]
    }>(`/admin/cc/questions/${encodeURIComponent(detail.canonical.id)}/impact`)
      .then((res) => {
        if (live) setImpact(res)
      })
      .catch(() => {
        if (live) setImpact(null)
      })
    return () => {
      live = false
    }
  }, [answerChanged, detail?.canonical.id])

  // Persist local draft while dirty
  useEffect(() => {
    if (!detail || !currentRecord) return
    if (isDirty) {
      writeStoredDraft(detail.canonical.id, currentRecord.id, {
        stem,
        options,
        answerIndex,
        explanation,
        subjectId,
        topicId,
        subtopicId,
        updatedAt: Date.now(),
      })
    } else {
      writeStoredDraft(detail.canonical.id, currentRecord.id, null)
    }
  }, [
    detail,
    currentRecord,
    isDirty,
    stem,
    options,
    answerIndex,
    explanation,
    subjectId,
    topicId,
    subtopicId,
  ])

  const selectQuestion = useCallback(
    (q: QuestionRow) => {
      setEdTab('edit')
      updateParams({ question: q.id, appearance: q.appearance_id || '' }, false)
    },
    [updateParams],
  )

  const listCurrent = appliedKey === listKey && !listLoading && !listError
  const nextTarget =
    data && listCurrent ? nextReviewTarget(data.items, data.total, offset, selected) : null
  const currentIdx = data?.items.findIndex((q) => q.id === selected) ?? -1

  const stepQuestion = useCallback(
    (delta: number) => {
      if (!data?.items.length) return
      const nextIdx = currentIdx < 0 ? 0 : currentIdx + delta
      if (nextIdx >= 0 && nextIdx < data.items.length) {
        selectQuestion(data.items[nextIdx])
      } else if (delta > 0 && nextTarget?.kind === 'page') {
        updateParams({ offset: String(nextTarget.offset), question: '', appearance: '', open_first: '1' }, false)
      }
    },
    [data, currentIdx, selectQuestion, nextTarget, updateParams],
  )

  const discardDraft = useCallback(() => {
    if (!detail || !currentRecord) return
    setStem(currentRecord.question || '')
    setOptions((currentRecord.options || []).map((o) => o ?? ''))
    setAnswerIndex(currentRecord.answerIndex)
    setExplanation(currentRecord.explanation || '')
    setSubjectId(currentRecord.classification?.subject_id || detail.canonical.subject_id || '')
    setTopicId(currentRecord.classification?.topic_id || '')
    setSubtopicId(currentRecord.classification?.subtopic_id || '')
    setReasonNote('')
    setSaveError('')
    writeStoredDraft(detail.canonical.id, currentRecord.id, null)
    setStoredDraftBanner(null)
  }, [detail, currentRecord])

  const saveCurrent = useCallback(
    async (advanceAfter: boolean) => {
      if (!detail || !currentRecord || saving) return
      if (!isDirty) {
        if (advanceAfter) stepQuestion(1)
        else showToast('No changes to save')
        return
      }
      if (mfaRequired) {
        setSaveError('Authenticator verification is required before staff changes.')
        return
      }
      const prevState = {
        stem,
        options: [...options],
        answerIndex,
        explanation,
        subjectId,
        topicId,
        subtopicId,
      }
      setSaving(true)
      setSaveError('')
      try {
        const savedParts: string[] = []
        const qid = detail.canonical.id
        const appId = currentRecord.id

        // 1. Answer change (uses /answer-decision when answer index moved)
        if (answerChanged) {
          if (!canDecide) {
            throw new Error('Your permission role can edit text/tags, or propose answers via the community workflow.')
          }
          if (answerIndex === null) {
            throw new Error('Pick an option letter (A–D), or open Full answer controls below to mark unsolved / hold.')
          }
          const expl = explanation.trim()
          if (expl.length < 20) {
            throw new Error('Changing or verifying an answer needs a worked explanation of at least 20 characters.')
          }
          const baselineHash = adBaseline?.baseline_hash || detail.snapshot.edit_hash
          await reviewRequest(
            `/admin/bank/questions/${encodeURIComponent(qid)}/answer-decision`,
            {
              appearance_id: appId,
              baseline_hash: baselineHash,
              mode: 'verified',
              preserve_official_key: preserveOfficialKey,
              answer_index: answerIndex,
              explanation: expl,
              reason: reasonNote.trim() || expl.slice(0, 4000),
              document_id: null,
              key_page: null,
            },
            'cc-ans-' + crypto.randomUUID(),
          )
          savedParts.push(`answer → ${LETTERS[answerIndex]}`)
        } else if (stemChanged || optionsChanged) {
          const patch: Record<string, unknown> = {}
          if (stemChanged) patch.question = stem
          if (optionsChanged) {
            patch.options = options
            if (currentRecord.answerIndex != null) patch.answerIndex = answerIndex
          }
          if (explanationChanged && explanation.trim().length >= 20) {
            patch.explanation = explanation.trim()
          }
          await reviewRequest(
            '/admin/bank/routine-edits',
            {
              canonical_id: qid,
              appearance_id: appId,
              kind: 'transcription',
              patch,
              note: reasonNote.trim() || 'Control Centre question wording repair',
              baseline_hash: detail.snapshot.edit_hash,
              source_version: detail.snapshot.baseline_token,
            },
            'cc-txn-' + crypto.randomUUID(),
          )
          savedParts.push('wording updated')
        } else if (taxonomyChanged) {
          await reviewRequest(
            '/admin/bank/routine-edits',
            {
              canonical_id: qid,
              appearance_id: appId,
              kind: 'taxonomy',
              patch: {
                classification: {
                  subject_id: subjectId,
                  topic_id: topicId || null,
                  subtopic_id: subtopicId || null,
                },
              },
              note: reasonNote.trim() || 'Control Centre classification update',
              baseline_hash: detail.snapshot.edit_hash,
              source_version: detail.snapshot.baseline_token,
            },
            'cc-tax-' + crypto.randomUUID(),
          )
          savedParts.push('classification updated')
        } else if (explanationChanged) {
          if (explanation.trim().length < 20) {
            throw new Error('Worked explanations must be at least 20 characters.')
          }
          await reviewRequest(
            '/admin/bank/explanations/apply',
            {
              targets: [
                {
                  question_id: qid,
                  appearance_id: appId,
                  baseline_hash: detail.snapshot.edit_hash,
                  source_version: detail.snapshot.baseline_token,
                  explanation: explanation.trim(),
                },
              ],
              reason: reasonNote.trim() || 'Control Centre explanation update',
            },
            'cc-exp-' + crypto.randomUUID(),
          )
          savedParts.push('explanation queued')
        }

        // Record immutable revision snapshot in question_revisions (non-blocking)
        reviewRequest(`/admin/cc/questions/${encodeURIComponent(qid)}/revisions`, {
          stem: stem.trim() || currentRecord.question,
          options,
          answer_index: answerIndex,
          explanation: explanation.trim(),
          basis: answerChanged ? 'verified' : currentRecord.answerSource || 'editorial',
          reason: reasonNote.trim() || savedParts.join(' · '),
        }).catch(() => {})

        writeStoredDraft(qid, appId, null)
        setStoredDraftBanner(null)
        setSavedAtMap((m) => ({ ...m, [qid]: 'just now' }))
        setListRefresh((n) => n + 1)
        window.dispatchEvent(new Event('ism-content-change'))

        showToast(`Saved ${qid} · ${savedParts.join(' · ')}`, () => {
          setStem(prevState.stem)
          setOptions(prevState.options)
          setAnswerIndex(prevState.answerIndex)
          setExplanation(prevState.explanation)
          setSubjectId(prevState.subjectId)
          setTopicId(prevState.topicId)
          setSubtopicId(prevState.subtopicId)
        })

        if (advanceAfter) stepQuestion(1)
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : 'Save failed')
      } finally {
        setSaving(false)
      }
    },
    [
      detail,
      currentRecord,
      saving,
      isDirty,
      mfaRequired,
      answerChanged,
      stemChanged,
      optionsChanged,
      taxonomyChanged,
      explanationChanged,
      canDecide,
      answerIndex,
      explanation,
      adBaseline,
      preserveOfficialKey,
      reasonNote,
      stem,
      options,
      subjectId,
      topicId,
      subtopicId,
      stepQuestion,
      showToast,
    ],
  )

  // Toggle selection for bulk edit tags
  const toggleRowSelect = useCallback((row: QuestionRow) => {
    setSelectedRows((prev) => {
      const next = { ...prev }
      if (next[row.id]) delete next[row.id]
      else next[row.id] = row
      return next
    })
  }, [])

  // Keyboard shortcuts matching Claude Design prototype (⌘S, ⌘↵, /, J, K, X)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const target = e.target as HTMLElement | null
      const typing =
        !!target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)

      if (meta && k === 's') {
        e.preventDefault()
        void saveCurrent(false)
        return
      }
      if (meta && e.key === 'Enter') {
        e.preventDefault()
        void saveCurrent(true)
        return
      }
      if (typing || meta || e.altKey || bulkOpen || solverOpen) return
      if (e.key === '/') {
        e.preventDefault()
        document.getElementById('cc-qsearch')?.focus()
      } else if (k === 'j') {
        stepQuestion(1)
      } else if (k === 'k') {
        stepQuestion(-1)
      } else if (k === 'x' && data?.items) {
        const row = data.items.find((r) => r.id === selected)
        if (row) toggleRowSelect(row)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saveCurrent, stepQuestion, bulkOpen, solverOpen, data, selected, toggleRowSelect])

  const copySingleForChat = useCallback(async () => {
    if (!detail) return
    const lines = [
      `Solve this competitive exam MCQ (${detail.canonical.id}) and reply with the correct option letter (A-D) and a concise worked explanation:`,
      '',
      stem || detail.canonical.question,
      ...options.map((o, i) => `${LETTERS[i] || i + 1}) ${o}`),
    ]
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setChatStripOpen(true)
      setSingleAiNote('Copied question! Paste it into ChatGPT or Gemini, then paste the reply below.')
    } catch {
      setChatStripOpen(true)
      setSingleAiNote('Clipboard blocked — copy the stem/options manually and paste the AI reply below.')
    }
  }, [detail, stem, options])

  const applySingleChatReply = useCallback(
    (raw: string) => {
      setChatReplyText(raw)
      if (!raw.trim()) return
      const parsed = extractSingleChatAnswer(raw, options.length)
      if (parsed.answerIndex !== null) setAnswerIndex(parsed.answerIndex)
      if (parsed.explanation) setExplanation(parsed.explanation)
      if (parsed.answerIndex !== null) {
        setSingleAiNote(
          `Applied option ${LETTERS[parsed.answerIndex]} + explanation into draft. Review and press ⌘↵ to save & advance.`,
        )
      } else {
        setSingleAiNote('Pasted explanation into draft — click the correct A–D answer circle below, then press ⌘↵.')
      }
    },
    [options.length],
  )

  const solveSingleWithApi = useCallback(async () => {
    if (!detail || singleAiBusy) return
    setSingleAiBusy(true)
    setSingleAiNote('')
    try {
      const res = await reviewRequest<{
        provider: string
        model: string
        items: { id: string; answer_index: number | null; explanation: string; confidence: string; issue: string | null }[]
      }>('/admin/cc/solver/direct', { question_ids: [detail.canonical.id] })
      const hit = res.items?.[0]
      if (!hit) {
        setSingleAiNote('AI did not return a structured answer for this question.')
      } else {
        if (hit.answer_index !== null) setAnswerIndex(hit.answer_index)
        if (hit.explanation) setExplanation(hit.explanation)
        setSingleAiNote(
          `Solved via ${res.provider} (${res.model}) · ${hit.confidence} confidence${hit.issue ? ` · Issue: ${hit.issue}` : ''}. Review and press ⌘↵ to save & advance.`,
        )
      }
    } catch (e) {
      setChatStripOpen(true)
      setSingleAiNote(
        e instanceof Error
          ? e.message
          : 'Built-in API key not set — use Copy for ChatGPT / Gemini right below.',
      )
    } finally {
      setSingleAiBusy(false)
    }
  }, [detail, singleAiBusy])

  // Bulk Edit Tags preview fetch when drawer opens
  const selectedList = useMemo(() => Object.values(selectedRows), [selectedRows])
  useEffect(() => {
    if (!bulkOpen || !selectedList.length) return
    let live = true
    setBulkLoading(true)
    setBulkError('')
    reviewRequest<{ items: RetagPreviewItem[] }>('/admin/bank/retag/preview', {
      targets: selectedList
        .filter((r) => !!r.appearance_id)
        .map((r) => ({ question_id: r.id, appearance_id: r.appearance_id })),
    })
      .then((res) => {
        if (live) setBulkPreview(res.items)
      })
      .catch((e) => {
        if (live) setBulkError(e instanceof Error ? e.message : 'Preview failed')
      })
      .finally(() => {
        if (live) setBulkLoading(false)
      })
    return () => {
      live = false
    }
  }, [bulkOpen, selectedList])

  async function applyBulkTags() {
    if (!bulkPreview?.length || !bulkSubjectId) {
      setBulkError('Pick a subject (and optional topic) before applying.')
      return
    }
    setBulkLoading(true)
    setBulkError('')
    try {
      // Chunk into atomic batches of 20 (server batch cap) so any selection size works smoothly
      const BATCH_SIZE = 20
      let succeeded = 0
      const failedIds: string[] = []
      for (let i = 0; i < bulkPreview.length; i += BATCH_SIZE) {
        const chunk = bulkPreview.slice(i, i + BATCH_SIZE)
        try {
          await reviewRequest(
            '/admin/bank/retag/apply',
            {
              targets: chunk.map(({ question_id, appearance_id, baseline_hash, source_version }) => ({
                question_id,
                appearance_id,
                baseline_hash,
                source_version,
              })),
              classification: {
                subject_id: bulkSubjectId,
                topic_id: bulkTopicId || null,
                subtopic_id: null,
              },
              operation: bulkMode,
              reason: bulkReason.trim() || 'Control Centre bulk tag update',
            },
            'cc-retag-' + crypto.randomUUID(),
          )
          succeeded += chunk.length
        } catch {
          failedIds.push(...chunk.map((c) => c.question_id))
        }
      }
      if (failedIds.length > 0) {
        setBulkError(
          `${succeeded} of ${bulkPreview.length} tagged. ${failedIds.length} failed (${failedIds.slice(0, 5).join(', ')}${failedIds.length > 5 ? '…' : ''}).`,
        )
        setListRefresh((n) => n + 1)
        return
      }
      setBulkOpen(false)
      setSelectedRows({})
      setBulkPreview(null)
      setListRefresh((n) => n + 1)
      showToast(`Queued bulk tag update for ${succeeded} question${succeeded === 1 ? '' : 's'}`)
    } catch (e) {
      setBulkError(e instanceof Error ? e.message : 'Bulk retag failed')
    } finally {
      setBulkLoading(false)
    }
  }

  const subjects = useMemo(() => taxonomy.filter((n) => n.level === 'subject'), [taxonomy])
  const filterTopics = useMemo(
    () => taxonomy.filter((n) => n.level === 'topic' && (!subject || n.parent_id === subject)),
    [taxonomy, subject],
  )
  const editorTopics = useMemo(
    () => taxonomy.filter((n) => n.level === 'topic' && (!subjectId || n.parent_id === subjectId)),
    [taxonomy, subjectId],
  )
  const editorSubtopics = useMemo(
    () => taxonomy.filter((n) => n.level === 'subtopic' && (!topicId || n.parent_id === topicId)),
    [taxonomy, topicId],
  )
  const bulkTopics = useMemo(
    () =>
      taxonomy.filter(
        (n) => n.level === 'topic' && (!bulkSubjectId || n.parent_id === bulkSubjectId),
      ),
    [taxonomy, bulkSubjectId],
  )

  const currentView = activeViewKey(issue, answerStatus)
  const activeChips: { label: string; clear: () => void }[] = []
  if (currentView !== 'all') {
    const v = SAVED_VIEWS.find((x) => x.key === currentView)
    if (v) {
      activeChips.push({
        label: `View: ${v.label}`,
        clear: () => updateParams({ issue: '', answer_status: '' }),
      })
    }
  }
  if (subject) {
    activeChips.push({
      label: subjects.find((s) => s.id === subject)?.label || subject,
      clear: () => updateParams({ subject: '', topic: '' }),
    })
  }
  if (topic) {
    activeChips.push({
      label: taxonomy.find((t) => t.id === topic)?.label || topic,
      clear: () => updateParams({ topic: '' }),
    })
  }
  if (exam) {
    activeChips.push({
      label: exams.find((e) => e.id === exam)?.title || exam.toUpperCase(),
      clear: () => updateParams({ exam: '' }),
    })
  }
  if (year) {
    activeChips.push({ label: `Year: ${year}`, clear: () => updateParams({ year: '' }) })
  }
  if (paper) {
    activeChips.push({ label: `Paper: ${paper}`, clear: () => updateParams({ paper: '' }) })
  }
  if (search) {
    activeChips.push({
      label: `"${search}"`,
      clear: () => {
        setQuery('')
        updateParams({ q: '' })
      },
    })
  }

  const filterCount = [subject, topic, exam, year, paper, answerStatus, issue !== 'all' ? issue : ''].filter(
    Boolean,
  ).length
  const allOnPageSelected =
    !!data?.items.length && data.items.every((r) => !!selectedRows[r.id])

  const toggleView = (v: ViewDef) => {
    setSelectedRows({})
    updateParams({
      issue: v.params.issue || '',
      answer_status: v.params.answer_status || '',
      review_task: v.params.review_task || '',
    })
  }

  const labelForTax = (sId?: string | null, tId?: string | null) => {
    if (!sId) return 'Unclassified'
    const s = taxonomy.find((n) => n.id === sId)?.label || sId
    const t = tId ? taxonomy.find((n) => n.id === tId)?.label || tId : ''
    return t ? `${s} › ${t}` : s
  }

  const recordedKeyIdx =
    currentRecord && ['official', 'key'].includes(currentRecord.answerSource || '')
      ? currentRecord.answerIndex
      : null

  return (
    <section
      className="cc-q-shell"
      data-has-selection={selected ? 'true' : 'false'}
      aria-label="Questions control centre workspace"
    >
      {/* PANE 1: Saved Views Rail (Desktop >= 1280px) */}
      <aside className="cc-q-views" aria-label="Question views">
        <div className="cc-mono-eyebrow px-2 pt-1 pb-2">Views</div>
        {SAVED_VIEWS.map((v) => {
          const on = v.key === currentView
          const countVal = v.countKey && qualityCounts ? qualityCounts[v.countKey] : undefined
          return (
            <button
              key={v.key}
              type="button"
              onClick={() => toggleView(v)}
              className={`cc-view-btn${on ? ' is-active' : ''}`}
            >
              <span className="truncate">{v.label}</span>
              {typeof countVal === 'number' && (
                <span className="cc-view-count">{countVal.toLocaleString('en-IN')}</span>
              )}
            </button>
          )
        })}
        <div className="cc-mono-eyebrow px-2 pt-4 pb-2">Browse by</div>
        {['Exam', 'Subject', 'Paper', 'Year', 'Issue'].map((b) => (
          <button
            key={b}
            type="button"
            onClick={() => setShowFilters(true)}
            className="cc-view-btn"
          >
            {b}
          </button>
        ))}
      </aside>

      {/* PANE 2: Question List */}
      <div className="cc-q-list-col">
        <div className="cc-q-list-toolbar">
          <select
            aria-label="Question view"
            value={currentView}
            onChange={(e) => {
              const found = SAVED_VIEWS.find((v) => v.key === e.target.value)
              if (found) toggleView(found)
            }}
            className="cc-q-view-select"
          >
            {SAVED_VIEWS.map((v) => (
              <option key={v.key} value={v.key}>
                {v.label}
              </option>
            ))}
          </select>

          <input
            id="cc-qsearch"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search text, ID, paper  /"
            aria-label="Search questions"
            className="cc-q-search"
          />

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`cc-q-filter-btn${showFilters || filterCount > 0 ? ' is-active' : ''}`}
          >
            Filters{filterCount > 0 ? ` (${filterCount})` : ''}
          </button>

          {grants.some((g) => ['owner', 'publisher'].includes(g.role)) && (
            <button
              type="button"
              onClick={() => setSolverOpen(true)}
              className="cc-q-filter-btn"
              title="Solve 10–50 questions at once via ChatGPT/Gemini copy-paste or built-in AI API"
            >
              AI Solve
            </button>
          )}
        </div>

        {showFilters && (
          <div className="cc-q-filters-grid">
            <label className="cc-select-label">
              Subject
              <select
                disabled={!taxonomyReady}
                value={subject}
                onChange={(e) => updateParams({ subject: e.target.value, topic: '' })}
              >
                <option value="">Any subject</option>
                {subjects.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="cc-select-label">
              Topic
              <select
                disabled={!taxonomyReady}
                value={topic}
                onChange={(e) => updateParams({ topic: e.target.value })}
              >
                <option value="">Any topic</option>
                {filterTopics.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="cc-select-label">
              Exam
              <select value={exam} onChange={(e) => updateParams({ exam: e.target.value, paper: '' })}>
                <option value="">Any exam</option>
                {[
                  ['udc', 'UDC'],
                  ['ldc', 'LDC'],
                  ['assistant', 'Assistant Grade'],
                ]
                  .filter(([id]) => !exams.some((ex) => ex.id === id))
                  .map(([id, title]) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="cc-select-label">
              Answer status
              <select
                value={answerStatus}
                onChange={(e) => updateParams({ answer_status: e.target.value })}
              >
                <option value="">Any status</option>
                <option value="needs-review">Needs review</option>
                <option value="verified">Verified solutions</option>
                <option value="official">Official keys</option>
                <option value="unsolved">No answer yet</option>
                <option value="written">Written questions</option>
              </select>
            </label>
            <label className="cc-select-label">
              Issue
              <select value={issue} onChange={(e) => updateParams({ issue: e.target.value })}>
                {ISSUES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="cc-select-label">
              Year
              <input
                type="number"
                min={1900}
                max={2100}
                placeholder="Any year"
                value={yearInput}
                onChange={(e) => setYearInput(e.target.value)}
              />
            </label>
            <form
              className="col-span-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                updateParams({ paper: paperInput.trim() })
              }}
            >
              <input
                placeholder="Exact paper ID (optional)"
                value={paperInput}
                onChange={(e) => setPaperInput(e.target.value)}
                className="cc-q-search flex-1"
              />
              <button type="submit" className="cc-q-filter-btn">
                Apply
              </button>
            </form>
          </div>
        )}

        {activeChips.length > 0 && (
          <div className="cc-q-chips">
            {activeChips.map((chip) => (
              <button key={chip.label} type="button" onClick={chip.clear} className="cc-chip">
                {chip.label} ×
              </button>
            ))}
          </div>
        )}

        {selectedList.length > 0 ? (
          <div className="cc-bulk-bar">
            <span className="font-extrabold">{selectedList.length} selected</span>
            <button
              type="button"
              onClick={() => {
                if (!bulkSubjectId && subjects[0]) setBulkSubjectId(subjects[0].id)
                setBulkOpen(true)
              }}
              className="cc-bulk-gold-btn"
            >
              Edit tags
            </button>
            {grants.some((g) => ['owner', 'publisher'].includes(g.role)) && (
              <button
                type="button"
                onClick={() => setSolverOpen(true)}
                className="cc-bulk-gold-btn"
              >
                AI Solve ({selectedList.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedRows({})}
              className="ml-auto text-xs text-[#A89F8E] hover:text-[#FFFDF9]"
            >
              Clear
            </button>
          </div>
        ) : (
          <div className="cc-q-list-subhead">
            <button
              type="button"
              aria-label="Select all on page"
              onClick={() => {
                if (!data?.items.length) return
                if (allOnPageSelected) {
                  setSelectedRows({})
                } else {
                  const next: Record<string, QuestionRow> = {}
                  data.items.forEach((r) => {
                    next[r.id] = r
                  })
                  setSelectedRows(next)
                }
              }}
              className={`cc-check-box${allOnPageSelected ? ' is-checked' : ''}`}
            />
            <span className="cc-mono-eyebrow">
              {listLoading
                ? 'Loading…'
                : `${(data?.total ?? 0).toLocaleString('en-IN')} matching questions`}
            </span>
          </div>
        )}

        <div className="cc-q-rows">
          {listError && (
            <div role="alert" className="p-4 text-sm text-[#99291A]">
              {listError}{' '}
              <button
                type="button"
                onClick={() => setListRefresh((n) => n + 1)}
                className="underline font-semibold"
              >
                Retry
              </button>
            </div>
          )}

          {data?.items.map((q) => {
            const active = q.id === selected
            const checked = !!selectedRows[q.id]
            const issueMeta = rowIssueMeta(q)
            const hasLocalDraft =
              !!q.appearance_id && !!readStoredDraft(q.id, q.appearance_id)
            return (
              <div
                key={q.id}
                role="button"
                tabIndex={0}
                onClick={() => selectQuestion(q)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    selectQuestion(q)
                  }
                }}
                className={`cc-q-row${active ? ' is-active' : ''}`}
              >
                <button
                  type="button"
                  aria-label={`Select ${q.id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleRowSelect(q)
                  }}
                  className={`cc-check-box mt-1${checked ? ' is-checked' : ''}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="cc-q-row-meta">
                    <span className="truncate">
                      {q.id}
                      {q.paper_title ? ` · ${q.paper_title}` : ''}
                      {q.qnum ? ` · Q${q.qnum}` : ''}
                    </span>
                    {savedAtMap[q.id] && <span className="text-[#185A30]">Saved</span>}
                  </div>
                  <div className="cc-q-row-stem">
                    <SourceQuestionText text={q.question} />
                  </div>
                  {(issueMeta || hasLocalDraft || q.subject_label) && (
                    <div className="cc-q-row-foot">
                      {issueMeta && (
                        <span style={{ color: issueMeta.color }}>● {issueMeta.label}</span>
                      )}
                      {!issueMeta && q.subject_label && (
                        <span className="text-[#6B6356]">
                          {q.subject_label}
                          {q.topic_label ? ` › ${q.topic_label}` : ''}
                        </span>
                      )}
                      {hasLocalDraft && <span className="text-[#B86B00] font-bold">Unsaved</span>}
                    </div>
                  )}
                </div>
              </div>
            )
          })}

          {!listLoading && data && data.items.length === 0 && (
            <div className="p-6 text-center text-sm text-secondary">
              No questions match these filters.
            </div>
          )}
        </div>

        <div className="cc-q-pager">
          <button
            type="button"
            disabled={!listCurrent || offset === 0}
            onClick={() =>
              updateParams({ offset: String(Math.max(0, offset - 20)), question: '', appearance: '' }, false)
            }
            className="cc-pager-btn"
          >
            ← Prev
          </button>
          <span className="font-mono text-[11px] text-[#6B6356]">
            {data?.total ? offset + 1 : 0}–{Math.min(offset + 20, data?.total ?? 0)} /{' '}
            {(data?.total ?? 0).toLocaleString('en-IN')}
          </span>
          <button
            type="button"
            disabled={!listCurrent || offset + 20 >= (data?.total ?? 0)}
            onClick={() =>
              updateParams({ offset: String(offset + 20), question: '', appearance: '' }, false)
            }
            className="cc-pager-btn"
          >
            Next →
          </button>
        </div>
      </div>

      {/* PANE 3: Right Editor Pane */}
      <div className="cc-q-editor-col">
        {!selected ? (
          <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-secondary">
            Select a question from the list to inspect its wording, printed PDF source, answer
            evidence, and classification.
          </div>
        ) : (
          <>
            <div className="cc-ed-head">
              <div className="cc-ed-head-top">
                <button
                  type="button"
                  onClick={() => updateParams({ question: '', appearance: '' }, false)}
                  className="cc-mobile-back-btn"
                >
                  ← Questions
                </button>
                <span className="font-mono text-[12px] font-medium">{selected}</span>
                {detail && (
                  <span
                    className={`cc-kind-pill ${
                      detail.canonical.status === 'held' ? 'is-muted' : 'is-ok'
                    }`}
                  >
                    {detail.canonical.status === 'held' ? 'Held' : 'Published'}
                  </span>
                )}
                <span className="truncate text-[12px] text-[#6B6356]">
                  {detail?.canonical.subject_label || 'Unclassified'}
                  {detail?.canonical.topic_label ? ` › ${detail.canonical.topic_label}` : ''}
                </span>
                <div className="flex-1" />
                <span className="font-mono text-[11.5px] text-[#6B6356]">
                  {currentIdx >= 0 && data
                    ? `${currentIdx + 1} of ${data.items.length}`
                    : 'inspecting'}
                </span>
                <button
                  type="button"
                  onClick={() => stepQuestion(-1)}
                  disabled={currentIdx <= 0}
                  aria-label="Previous question (K)"
                  title="Previous (K)"
                  className="cc-icon-btn"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => stepQuestion(1)}
                  disabled={!nextTarget}
                  aria-label="Next question (J)"
                  title="Next (J)"
                  className="cc-icon-btn"
                >
                  ›
                </button>
                {detail && (
                  <button
                    type="button"
                    onClick={() => onHold(detail.canonical)}
                    className="cc-hold-btn"
                  >
                    {detail.canonical.status === 'held' ? 'Release hold' : 'Hold'}
                  </button>
                )}
              </div>

              <div className="cc-ed-tabs">
                {(
                  [
                    ['edit', 'Edit'],
                    ['preview', 'Learner preview'],
                    ['history', 'History'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setEdTab(k)}
                    className={`cc-ed-tab${edTab === k ? ' is-active' : ''}`}
                  >
                    {label}
                  </button>
                ))}
                <div className="flex-1" />
                {canDecide && detail && (
                  <button
                    type="button"
                    onClick={() => setSimpleFixOpen((v) => !v)}
                    className={`cc-source-toggle${simpleFixOpen ? ' is-active' : ''}`}
                    title="Open the plain-English inline editor for this question"
                  >
                    {simpleFixOpen ? 'Close Quick Fix' : '✎ Simple Quick Fix'}
                  </button>
                )}
                {canDecide && detail?.canonical.type === 'mcq' && (
                  <button
                    type="button"
                    onClick={() => setChatStripOpen((v) => !v)}
                    className={`cc-source-toggle${chatStripOpen ? ' is-active' : ''}`}
                    title="Copy question for ChatGPT/Gemini or solve directly with AI"
                  >
                    {chatStripOpen ? 'Hide AI Solve' : 'AI / Chat Solve'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSource((v) => !v)}
                  className={`cc-source-toggle${showSource ? ' is-active' : ''}`}
                >
                  {showSource ? 'Hide source' : 'Show source'}
                </button>
              </div>

              {simpleFixOpen && canDecide && detail && (
                <div className="mt-2.5">
                  <Suspense
                    fallback={
                      <div className="rounded-[12px] border border-hairline bg-paper p-3.5 text-xs text-muted">
                        Opening Simple Quick Fix…
                      </div>
                    }
                  >
                    <InlineQuestionFixer
                      canonicalId={detail.canonical.id}
                      appearanceId={appearance || undefined}
                      onSaved={() => {
                        setSimpleFixOpen(false)
                      }}
                      onCancel={() => setSimpleFixOpen(false)}
                    />
                  </Suspense>
                </div>
              )}

              {chatStripOpen && canDecide && detail?.canonical.type === 'mcq' && (
                <div className="mt-2.5 rounded-[9px] border border-[#B8CCF7] bg-[#F3F7FF] p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-[#1A3FA3]">
                      Quick ChatGPT / Gemini &amp; AI Solve (this question)
                    </strong>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void copySingleForChat()}
                        className="rounded-[7px] bg-[#1D1B18] px-2.5 py-1.5 font-semibold text-[#FFC83D]"
                      >
                        Copy for ChatGPT / Gemini
                      </button>
                      <button
                        type="button"
                        disabled={singleAiBusy}
                        onClick={() => void solveSingleWithApi()}
                        className="rounded-[7px] border border-[#2557D6] bg-white px-2.5 py-1.5 font-semibold text-[#1A3FA3] disabled:opacity-40"
                      >
                        {singleAiBusy ? 'Solving…' : 'Direct AI API'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSolverOpen(true)}
                        className="rounded-[7px] border border-[#D8CEBA] bg-[#FFFDF9] px-2.5 py-1.5 font-semibold text-[#1C1915]"
                      >
                        Batch 25–50 Qs →
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={chatReplyText}
                    onChange={(e) => applySingleChatReply(e.target.value)}
                    placeholder='Paste ChatGPT or Gemini reply here (e.g. "Answer: B — Because...") to auto-fill answer & explanation, then press ⌘↵ to save & advance'
                    className="mt-2 w-full rounded-[7px] border border-[#B8CCF7] bg-white p-2 font-mono text-xs text-[#1C1915]"
                  />
                  {singleAiNote && (
                    <div className="mt-1.5 font-medium text-[#1A3FA3]">{singleAiNote}</div>
                  )}
                </div>
              )}
            </div>

            <div className="cc-ed-split">
              {showSource && (
                <aside className="cc-source-pane" aria-label="Printed PDF source">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="font-mono text-[10.5px] uppercase tracking-wider text-[#6B6356]">
                      {sourcePaper?.title || 'Printed source'}
                    </strong>
                    {currentRecord?.page && (
                      <span className="font-mono text-[10.5px] text-[#6B6356]">
                        p. {currentRecord.page}
                      </span>
                    )}
                  </div>
                  {sourceURL && currentRecord ? (
                    <>
                      <a
                        href={sourceURL}
                        target="_blank"
                        rel="noreferrer"
                        className="cc-link-inline text-xs"
                      >
                        Open original PDF ↗
                      </a>
                      <div className="cc-source-pdf-wrap">
                        <Suspense fallback={<p className="text-xs text-secondary">Opening PDF…</p>}>
                          <PaperPdf
                            url={sourceURL}
                            questionPage={currentRecord.page ?? null}
                            questionId={currentRecord.id}
                          />
                        </Suspense>
                      </div>
                    </>
                  ) : (
                    <div className="cc-source-paper-card">
                      <div className="font-mono text-[10px] uppercase text-[#6B6356]">
                        No source PDF attached
                      </div>
                      <p className="mt-2 font-display text-[13px] leading-relaxed">
                        {currentRecord?.question || 'No printed source is linked to this appearance.'}
                      </p>
                    </div>
                  )}
                  <div className="text-[11.5px] leading-relaxed text-[#4A443A]">
                    {currentRecord?.answerKeyRef
                      ? `Key reference: ${currentRecord.answerKeyRef}`
                      : 'Check the printed number, options, and shared instructions against the PDF.'}
                  </div>
                </aside>
              )}

              <div className="cc-ed-body">
                {detailLoading && (
                  <p role="status" className="text-sm text-secondary">
                    Loading question and source context…
                  </p>
                )}
                {detailError && (
                  <div role="alert" className="cc-alert is-bad">
                    {detailError}{' '}
                    <button
                      type="button"
                      onClick={() => setListRefresh((n) => n + 1)}
                      className="underline font-semibold"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {detail && currentRecord && edTab === 'edit' && (
                  <div className="flex flex-col gap-4">
                    {storedDraftBanner && !isDirty && (
                      <div className="cc-recover-banner">
                        <span className="flex-1">
                          An unsaved local edit was kept in this browser.
                        </span>
                        <button
                          type="button"
                          className="cc-link-inline"
                          onClick={() => {
                            if (storedDraftBanner.stem !== undefined) setStem(storedDraftBanner.stem)
                            if (storedDraftBanner.options) setOptions(storedDraftBanner.options)
                            if (storedDraftBanner.answerIndex !== undefined)
                              setAnswerIndex(storedDraftBanner.answerIndex)
                            if (storedDraftBanner.explanation !== undefined)
                              setExplanation(storedDraftBanner.explanation)
                            if (storedDraftBanner.subjectId !== undefined)
                              setSubjectId(storedDraftBanner.subjectId)
                            if (storedDraftBanner.topicId !== undefined)
                              setTopicId(storedDraftBanner.topicId)
                            if (storedDraftBanner.subtopicId !== undefined)
                              setSubtopicId(storedDraftBanner.subtopicId)
                            setStoredDraftBanner(null)
                          }}
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          className="text-xs text-[#6B6356]"
                          onClick={() => {
                            writeStoredDraft(detail.canonical.id, currentRecord.id, null)
                            setStoredDraftBanner(null)
                          }}
                        >
                          Discard
                        </button>
                      </div>
                    )}

                    {saveError && (
                      <div role="alert" className="cc-alert is-bad">
                        {saveError}
                      </div>
                    )}

                    {(detail.canonical.source_defect || detail.canonical.dispute_note) && (
                      <div className="cc-alert is-bad">
                        {detail.canonical.source_defect} {detail.canonical.dispute_note}
                      </div>
                    )}

                    {/* Question Stem */}
                    <div>
                      <div className="mb-1.5 flex items-baseline justify-between gap-2">
                        <span className="cc-mono-eyebrow">Question</span>
                        <span className="text-[11.5px] text-[#6B6356]">
                          {currentRecord.type === 'mcq' ? 'Single answer' : 'Written'} ·{' '}
                          {sourcePaper?.title || currentRecord.paperId}
                          {currentRecord.qnum ? ` · Q${currentRecord.qnum}` : ''}
                        </span>
                      </div>
                      {(currentRecord.direction || currentRecord.passage) && (
                        <div className="mb-2 rounded-lg border border-[#E2D9C5] bg-[#FBF7EE] p-3 text-xs leading-relaxed">
                          <SourceQuestionContext
                            direction={currentRecord.direction}
                            passage={currentRecord.passage}
                          />
                        </div>
                      )}
                      {detail.snapshot.figure_url && (
                        <img
                          src={detail.snapshot.figure_url}
                          alt="Source figure"
                          className="mb-2 max-h-[320px] max-w-full rounded-lg border border-[#E2D9C5] bg-[#FFFDF9] object-contain"
                        />
                      )}
                      <textarea
                        value={stem}
                        onChange={(e) => setStem(e.target.value)}
                        rows={3}
                        className="cc-stem-input"
                      />
                    </div>

                    {/* Options — click letter to set answer */}
                    {currentRecord.type === 'mcq' && (
                      <div>
                        <div className="cc-mono-eyebrow mb-1.5">
                          Options — click letter to set answer
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {options.map((opt, i) => {
                            const isAns = answerIndex === i
                            const isKey = recordedKeyIdx === i
                            const noteText =
                              isKey && isAns
                                ? 'Key · answer'
                                : isKey
                                  ? 'Printed key'
                                  : isAns
                                    ? 'Answer'
                                    : ''
                            return (
                              <div key={i} className="flex items-center gap-2">
                                <button
                                  type="button"
                                  aria-label={`Mark ${LETTERS[i]} as answer`}
                                  onClick={() => setAnswerIndex(i)}
                                  className={`cc-letter-btn${isAns ? ' is-answer' : ''}`}
                                >
                                  {LETTERS[i]}
                                </button>
                                <input
                                  value={opt}
                                  onChange={(e) => {
                                    const next = [...options]
                                    next[i] = e.target.value
                                    setOptions(next)
                                  }}
                                  className={`cc-opt-input${isAns ? ' is-answer' : ''}`}
                                />
                                {noteText && (
                                  <span
                                    className="font-mono text-[10.5px] whitespace-nowrap"
                                    style={{
                                      color: isKey && !isAns ? '#99291A' : '#185A30',
                                    }}
                                  >
                                    {noteText}
                                  </span>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Answer Evidence Card */}
                    <div className="cc-sub-card">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <strong className="text-[12.5px] font-extrabold">Answer evidence</strong>
                        {canDecide && currentRecord.type === 'mcq' && (
                          <button
                            type="button"
                            onClick={() => setShowFullAnswerForm((v) => !v)}
                            className="cc-link-inline text-xs"
                          >
                            {showFullAnswerForm
                              ? 'Hide official-key / hold controls'
                              : 'Official key PDF / Hold controls →'}
                          </button>
                        )}
                      </div>
                      <div className="cc-ev-row">
                        <span>Recorded key</span>
                        <span>
                          {currentRecord.answerIndex !== null
                            ? `${LETTERS[currentRecord.answerIndex]} — ${currentRecord.options[currentRecord.answerIndex] || ''} (${currentRecord.answerSource || 'unlabelled'})`
                            : 'No answer recorded'}
                        </span>
                      </div>
                      <div className="cc-ev-row">
                        <span>Learners scored on</span>
                        <span
                          className="font-bold"
                          style={{ color: answerIndex === null ? '#99291A' : '#185A30' }}
                        >
                          {answerIndex !== null
                            ? `${LETTERS[answerIndex]} — ${options[answerIndex] || ''}`
                            : 'No answer — hidden from scored practice'}
                        </span>
                      </div>
                      <div className="cc-ev-row">
                        <span>Basis</span>
                        <span className="text-[#4A443A]">
                          {answerIndex === null
                            ? '—'
                            : recordedKeyIdx !== null && answerIndex !== recordedKeyIdx
                              ? 'Editorial correction · official key stays in history'
                              : currentRecord.answerSource === 'official'
                                ? 'Official key'
                                : 'Verified / worked solution'}
                        </span>
                      </div>
                    </div>

                    {showFullAnswerForm && canDecide && currentRecord.type === 'mcq' && (
                      <AdminAnswerDecision
                        key={currentRecord.id}
                        qid={detail.canonical.id}
                        appearanceId={currentRecord.id}
                        onSaved={(r: AnswerDecisionReceipt) => {
                          showToast(`${r.questionId} · ${r.label} queued for publication`)
                          setShowFullAnswerForm(false)
    setChatReplyText('')
    setSingleAiNote('')
                          setListRefresh((n) => n + 1)
                        }}
                        onNext={nextTarget ? () => stepQuestion(1) : undefined}
                      />
                    )}

                    {/* Inline Amber Impact Panel on Answer Change */}
                    {answerChanged && (
                      <div className="cc-impact-panel">
                        <div className="text-[12.5px] font-extrabold text-[#7E4800]">
                          If you save this answer change
                        </div>
                        <ul className="mt-1.5 flex flex-col gap-1 pl-4 text-[12.5px] leading-relaxed text-[#4A443A] list-disc">
                          <li>
                            {impact
                              ? `${impact.attempts.toLocaleString('en-IN')} completed practice attempts keep their original scoring; those learners see an "answer corrected" note.`
                              : 'Completed practice attempts keep their original scoring; learners see an "answer corrected" note.'}
                          </li>
                          <li>
                            {impact
                              ? `${impact.modules} module${impact.modules === 1 ? '' : 's'} reference this question — they show the correction immediately once published.`
                              : 'Modules referencing this question show the correction immediately once published — nothing to update by hand.'}
                          </li>
                          {impact && impact.open_reports > 0 && (
                            <li>
                              <b>{impact.open_reports}</b> open learner report
                              {impact.open_reports === 1 ? '' : 's'} on this question can be closed
                              with this publication.
                            </li>
                          )}
                          {impact &&
                            impact.live_events.map((ev) => (
                              <li key={`${ev.kind}:${ev.id}`} className="font-semibold text-[#99291A]">
                                Live in {ev.kind === 'daily' ? 'Daily Five' : 'Weekly Cup'} ({ev.id})
                                {' · '}
                                {ev.entries.toLocaleString('en-IN')} entries.
                              </li>
                            ))}
                          <li>
                            Requires a worked explanation (≥ 20 characters) below so learners see
                            why this option is right.
                          </li>
                        </ul>
                        {recordedKeyIdx !== null && (
                          <label className="mt-2.5 flex items-start gap-2 text-xs text-[#1C1915]">
                            <input
                              type="checkbox"
                              checked={preserveOfficialKey}
                              onChange={(e) => setPreserveOfficialKey(e.target.checked)}
                              className="mt-0.5"
                            />
                            <span>
                              Keep the printed official key ({LETTERS[recordedKeyIdx]}) in history
                              and publish a separate reviewed solution.
                            </span>
                          </label>
                        )}
                      </div>
                    )}

                    {/* Explanation */}
                    <div>
                      <div className="mb-1.5 flex items-baseline justify-between">
                        <span className="cc-mono-eyebrow">Explanation</span>
                        <span className="font-mono text-[11px] text-[#6B6356]">
                          {explanation.trim().length} chars
                          {answerChanged && explanation.trim().length < 20 ? ' · need ≥ 20' : ''}
                        </span>
                      </div>
                      <textarea
                        value={explanation}
                        onChange={(e) => setExplanation(e.target.value)}
                        rows={4}
                        placeholder="Add a clear explanation — shown to learners after they answer."
                        className="cc-expl-input"
                      />
                    </div>

                    {/* Optional review reason when dirty */}
                    {isDirty && (
                      <label className="cc-select-label">
                        Editorial note (optional)
                        <input
                          value={reasonNote}
                          onChange={(e) => setReasonNote(e.target.value)}
                          placeholder="Why this change was made (stored in audit & publication history)"
                        />
                      </label>
                    )}

                    {/* Classification & Appears in — 2-col cards */}
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="cc-sub-card flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <strong className="text-[12.5px] font-extrabold">Classification</strong>
                          <span className="cc-kind-pill is-info">
                            {subjectId ? 'Classified' : 'Awaiting'}
                          </span>
                        </div>
                        <label className="cc-select-label">
                          Subject
                          <select
                            disabled={!taxonomyReady}
                            value={subjectId}
                            onChange={(e) => {
                              setSubjectId(e.target.value)
                              setTopicId('')
                              setSubtopicId('')
                            }}
                          >
                            <option value="">Unclassified</option>
                            {subjects.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="cc-select-label">
                          Topic
                          <select
                            disabled={!taxonomyReady || !subjectId}
                            value={topicId}
                            onChange={(e) => {
                              setTopicId(e.target.value)
                              setSubtopicId('')
                            }}
                          >
                            <option value="">Broad subject</option>
                            {editorTopics.map((n) => (
                              <option key={n.id} value={n.id}>
                                {n.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        {editorSubtopics.length > 0 && (
                          <label className="cc-select-label">
                            Subtopic
                            <select
                              value={subtopicId}
                              onChange={(e) => setSubtopicId(e.target.value)}
                            >
                              <option value="">None</option>
                              {editorSubtopics.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>

                      <div className="cc-sub-card flex flex-col gap-2">
                        <strong className="text-[12.5px] font-extrabold">
                          Appears in ({detail.appearance_total})
                        </strong>
                        <div className="flex flex-col divide-y divide-[#EFE8D9]">
                          {detail.appearances.slice(0, 6).map((a) => {
                            const isCurrentApp = a.id === currentRecord.id
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => updateParams({ appearance: a.id }, false)}
                                className="flex items-center justify-between gap-2 py-1.5 text-left text-[12.5px] hover:text-[#1A3FA3]"
                              >
                                <span className={isCurrentApp ? 'font-bold text-[#1C1915]' : ''}>
                                  {a.exam_name || a.paper_id}
                                  {a.year ? ` ${a.year}` : ''}
                                </span>
                                <span className="font-mono text-[11px] text-[#6B6356] whitespace-nowrap">
                                  Q{a.qnum || '?'}
                                  {a.page ? ` · p.${a.page}` : ''}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                        <div className="mt-auto flex flex-wrap gap-3 pt-2 text-xs">
                          <Link
                            to={tagReviewHref(
                              detail.canonical.id,
                              currentRecord.id,
                              currentRecord.paperId,
                              '/admin/bank?' + params.toString(),
                            )}
                            className="cc-link-inline"
                          >
                            Retag with preview →
                          </Link>
                          <Link
                            to={`/create/new?${new URLSearchParams({
                              question: detail.canonical.id,
                              appearance: currentRecord.id,
                              kind: currentRecord.type === 'mcq' ? 'answer' : 'transcription',
                            })}`}
                            className="cc-link-inline"
                          >
                            Full proposal →
                          </Link>
                        </div>
                      </div>
                    </div>

                    {/* OpenCode Go Luna Draft if present */}
                    {detail.luna_draft && (
                      <div className="rounded-[10px] border border-[#8DAED7] bg-[#F7F9FD] p-3.5 text-xs">
                        <div className="font-extrabold text-[#1A3FA3]">
                          AI solver first-pass draft (suggestion only · never auto-published)
                        </div>
                        <p className="mt-1.5 text-sm">
                          <strong>Proposed:</strong>{' '}
                          {detail.luna_draft.luna_proposed_index === null
                            ? 'No unique choice'
                            : `${LETTERS[detail.luna_draft.luna_proposed_index]}. ${detail.luna_draft.luna_proposed_option}`}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#4A443A]">
                          {detail.luna_draft.luna_worked_solution}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* LEARNER PREVIEW TAB */}
                {detail && currentRecord && edTab === 'preview' && (
                  <div className="mx-auto max-w-[540px] rounded-[20px] border border-[#E2D9C5] bg-[#FFFDF9] p-6">
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#6B6356]">
                      {sourcePaper?.title || 'Finna practice'}
                      {currentRecord.qnum ? ` · Q${currentRecord.qnum}` : ''}
                    </div>
                    <div className="mt-2 font-display text-[19px] leading-relaxed">
                      <SourceQuestionText text={stem || currentRecord.question} />
                    </div>
                    {currentRecord.type === 'mcq' && (
                      <div className="mt-4 flex flex-col gap-2">
                        {options.map((opt, i) => {
                          const isAns = answerIndex === i
                          return (
                            <div
                              key={i}
                              className="flex items-center gap-2.5 rounded-[12px] px-3.5 py-2.5 text-[14.5px]"
                              style={{
                                border: `1.5px solid ${isAns ? '#248046' : '#E2D9C5'}`,
                                background: isAns ? '#DEF3E5' : '#FBF8F1',
                              }}
                            >
                              <span className="font-mono text-[12px] font-bold">{LETTERS[i]}</span>
                              <span className="flex-1">
                                <SourceQuestionText text={opt || '[Empty option]'} />
                              </span>
                              {isAns && (
                                <span className="text-[11.5px] font-bold text-[#185A30]">
                                  Correct
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                    {explanation.trim() && (
                      <div className="mt-4 rounded-[12px] bg-[#FBF7EE] p-3.5 text-[13.5px] leading-relaxed">
                        <strong className="block text-[12px] mb-1">Explanation</strong>
                        <SourceQuestionText text={explanation} />
                      </div>
                    )}
                    <div className="mt-3 text-[12px] text-[#6B6356]">
                      {answerIndex === null
                        ? 'Learners see: "Answer under review" (excluded from scored tests).'
                        : recordedKeyIdx !== null && answerIndex !== recordedKeyIdx
                          ? `Learners see: "Corrected answer · printed key said ${LETTERS[recordedKeyIdx]}".`
                          : 'Learners see the verified / official answer.'}
                    </div>
                  </div>
                )}

                {/* HISTORY TAB */}
                {detail && currentRecord && edTab === 'history' && (
                  <div className="cc-sub-card">
                    <div className="text-[12.5px] font-extrabold mb-2">
                      Question revisions &amp; editorial history
                    </div>
                    {revisions.length > 0 && (
                      <div className="mb-3 border-b border-[#EFE8D9] pb-3">
                        <div className="cc-mono-eyebrow mb-1.5">Immutable revisions</div>
                        {revisions.map((rv, idx) => (
                          <div key={rv.id} className="cc-hist-row">
                            <span className={`cc-hist-dot${idx === 0 ? ' is-ok' : ''}`} />
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px]">
                                <strong>v{rv.revision_no}</strong> · {rv.actor}
                                <span className="ml-2 font-mono text-[11px] text-[#6B6356]">
                                  {new Date(rv.created_at).toLocaleString()}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[12.5px] text-[#4A443A]">
                                {rv.reason || rv.basis}
                              </div>
                            </div>
                            {idx === 0 ? (
                              <span className="cc-kind-pill is-ok">Current</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setStem(rv.stem)
                                  if (Array.isArray(rv.options) && rv.options.length) {
                                    setOptions(rv.options)
                                  }
                                  setAnswerIndex(rv.answer_index)
                                  setExplanation(rv.explanation || '')
                                  setReasonNote(`Restored from v${rv.revision_no}`)
                                  setEdTab('edit')
                                  showToast(`Loaded v${rv.revision_no} into editor — press Save (⌘S) to publish as new revision`)
                                }}
                                className="cc-link-inline text-xs"
                              >
                                Restore
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="cc-mono-eyebrow mb-1.5">Admin answer decisions</div>
                    {adBaseline?.history?.length ? (
                      adBaseline.history.map((h) => (
                        <div key={h.id} className="cc-hist-row">
                          <span className="cc-hist-dot is-ok" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px]">
                              <strong>{h.mode}</strong> · {h.administrator}
                              <span className="ml-2 font-mono text-[11px] text-[#6B6356]">
                                {new Date(h.created_at).toLocaleString()}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[12.5px] text-[#4A443A]">{h.reason}</div>
                          </div>
                          <span className="cc-kind-pill is-muted">
                            {h.publication_state || 'Recorded'}
                          </span>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-[#6B6356] py-2">
                        No direct admin answer decisions recorded on this appearance yet.
                      </p>
                    )}

                    {detail.proposals.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-[#EFE8D9]">
                        <div className="cc-mono-eyebrow mb-2">Submitted proposals</div>
                        {detail.proposals.map((p) => (
                          <Link
                            key={p.id}
                            to={`/contributions/${p.id}`}
                            className="cc-hist-row hover:bg-[#F5F0E6] rounded-lg px-2 -mx-2"
                          >
                            <span className="cc-hist-dot" />
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-semibold text-[#1A3FA3]">
                                {p.title}
                              </div>
                              <div className="font-mono text-[11px] text-[#6B6356]">
                                {stateLabel(p.state)} · rev {p.revision}
                              </div>
                            </div>
                            <span className="text-xs text-[#1A3FA3]">Open →</span>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Editor Footer */}
            <div className="cc-ed-footer">
              <span
                className="cc-dot"
                style={{ background: isDirty ? '#B86B00' : '#248046' }}
              />
              <span className="flex-1 truncate text-[12px] text-[#4A443A]">
                {saving
                  ? 'Saving changes…'
                  : isDirty
                    ? 'Unsaved changes · draft kept in this browser'
                    : savedAtMap[selected]
                      ? `Saved ${savedAtMap[selected]}`
                      : 'All changes saved'}
              </span>
              {isDirty && (
                <button type="button" onClick={discardDraft} className="cc-text-btn">
                  Discard
                </button>
              )}
              <button
                type="button"
                disabled={saving || !isDirty}
                onClick={() => void saveCurrent(false)}
                className="cc-outline-btn"
              >
                Save <kbd>⌘S</kbd>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveCurrent(true)}
                className="cc-primary-btn"
              >
                Save &amp; next <kbd>⌘↵</kbd>
              </button>
            </div>
          </>
        )}
      </div>

      {/* BULK EDIT TAGS SLIDE-OVER DRAWER */}
      {bulkOpen && (
        <>
          <div className="cc-drawer-backdrop" onClick={() => setBulkOpen(false)} />
          <div role="dialog" aria-modal="true" aria-label="Edit tags" className="cc-drawer">
            <div className="cc-drawer-head">
              <div className="min-w-0 flex-1">
                <div className="cc-drawer-title">
                  Edit tags · {selectedList.length} question{selectedList.length === 1 ? '' : 's'}
                </div>
                <div className="cc-drawer-sub">
                  Only tags change. Answers, wording and source checks remain untouched.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                aria-label="Close"
                className="cc-drawer-x"
              >
                ×
              </button>
            </div>

            <div className="cc-drawer-body">
              <div className="cc-seg-group self-start">
                {(
                  [
                    ['replace_primary', 'Replace subject/topic'],
                    ['add_related', 'Add tag'],
                    ['remove_related', 'Remove tag'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setBulkMode(k)}
                    className={bulkMode === k ? 'is-active' : ''}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="cc-select-label">
                  Subject
                  <select
                    value={bulkSubjectId}
                    onChange={(e) => {
                      setBulkSubjectId(e.target.value)
                      setBulkTopicId('')
                    }}
                  >
                    <option value="">Choose subject…</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="cc-select-label">
                  Topic
                  <select value={bulkTopicId} onChange={(e) => setBulkTopicId(e.target.value)}>
                    <option value="">Broad subject</option>
                    {bulkTopics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="cc-select-label">
                Batch reason (optional)
                <input
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  placeholder="Why these questions are being retagged"
                />
              </label>

              {bulkError && (
                <div role="alert" className="cc-alert is-bad">
                  {bulkError}
                </div>
              )}

              <div className="cc-field-label mt-1">Preview</div>
              <div className="rounded-lg border border-[#E2D9C5] overflow-hidden">
                {bulkLoading && !bulkPreview && (
                  <div className="p-3 text-xs text-secondary">Loading live retag preview…</div>
                )}
                {bulkPreview?.map((item) => {
                  const before = labelForTax(
                    item.record.classification.subject_id,
                    item.record.classification.topic_id,
                  )
                  const target = labelForTax(bulkSubjectId, bulkTopicId)
                  const after =
                    bulkMode === 'replace_primary'
                      ? target
                      : bulkMode === 'add_related'
                        ? `${before} + ${target}`
                        : `${before} − ${target}`
                  return (
                    <div
                      key={item.question_id}
                      className="border-b border-[#EFE8D9] px-3 py-2.5 last:border-b-0"
                    >
                      <div className="truncate text-[13px]">
                        {item.question_id} · {item.record.question}
                      </div>
                      <div className="mt-1 text-[12px]">
                        <span className="text-[#99291A] line-through">{before}</span>{' '}
                        <span className="text-[#6B6356]">→</span>{' '}
                        <span className="font-bold text-[#185A30]">{after}</span>
                      </div>
                    </div>
                  )
                })}
              </div>

              <p className="text-[12px] leading-relaxed text-[#4A443A]">
                Runs as one atomic batch through the guarded retag pipeline. No answers, text or
                source checks are affected.
              </p>
            </div>

            <div className="cc-drawer-foot">
              <button type="button" onClick={() => setBulkOpen(false)} className="cc-text-btn">
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkLoading || !bulkPreview?.length || !bulkSubjectId || mfaRequired}
                onClick={() => void applyBulkTags()}
                className="cc-primary-btn"
              >
                {bulkLoading ? 'Applying…' : `Apply to ${bulkPreview?.length ?? selectedList.length} questions`}
              </button>
            </div>
          </div>
        </>
      )}

      {/* AI SOLVE & CHATGPT / GEMINI BATCH DRAWER */}
      {solverOpen && (
        <Suspense fallback={null}>
          <ControlCentreQuickSolver
            open={solverOpen}
            selectedIds={selectedList.map((r) => r.id)}
            filters={{
              q: search,
              issue,
              answerStatus,
              subject,
              topic,
              exam,
              paper,
              year,
            }}
            mfaRequired={mfaRequired}
            onClose={() => setSolverOpen(false)}
            onApplied={(summary) => {
              showToast(summary)
              setListRefresh((n) => n + 1)
            }}
          />
        </Suspense>
      )}

      {/* TOAST WITH UNDO */}
      {toast && (
        <div role="status" className="cc-toast">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.()
                setToast(null)
              }}
              className="cc-toast-undo"
            >
              Undo
            </button>
          )}
        </div>
      )}
    </section>
  )
}
