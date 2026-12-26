import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { getCollection, listCollections, type Collection, type CollectionDetail } from '../lib/api'
import { reviewRequest, type TaxonomyNode } from '../lib/review'
import { SourceQuestionText } from './SourceQuestionText'
import QuickFixCardEditor, { type QuickFixResult } from './QuickFixCardEditor'

const PILOT_EXAMS = [
  { id: 'combined-prelims', label: 'MCS Prelims' },
  { id: 'udc', label: 'UDC' },
  { id: 'ldc', label: 'LDC' },
] as const

type MarkerKind = 'wrong_key' | 'subject' | 'typo_ocr' | 'ambiguous' | 'outdated' | 'duplicate'
type IssueFilter = '' | 'missing-diagram' | 'missing-explanation' | 'disputed' | 'held' | 'defect'

interface TriageMarker {
  id: number
  kind: MarkerKind
  note: string
  status: string
  is_mine: boolean
  reporter_email?: string | null
  created_at?: string | null
}

interface TriageQuestion {
  id: string
  type: 'mcq' | 'descriptive' | string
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
  markers: TriageMarker[]
}

interface TriageResponse {
  items: TriageQuestion[]
  total: number
  marked_total: number
  offset: number
  limit: number
  has_more: boolean
}

const MARKER_META: Record<
  MarkerKind,
  { label: string; short: string; defaultNote: string; tone: string; activeTone: string }
> = {
  wrong_key: {
    label: 'Wrong answer',
    short: 'Wrong Ans',
    defaultNote: 'Wrong answer marked in Quick Review.',
    tone: 'border-rose-300 bg-rose-50/70 text-rose-900 hover:bg-rose-100',
    activeTone: 'border-rose-600 bg-rose-600 text-white shadow-sm',
  },
  subject: {
    label: 'Wrong tag',
    short: 'Wrong Tag',
    defaultNote: 'Wrong subject/topic tag marked in Quick Review.',
    tone: 'border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100',
    activeTone: 'border-amber-600 bg-amber-600 text-white shadow-sm',
  },
  typo_ocr: {
    label: 'Instruction / OCR',
    short: 'Instruction / OCR',
    defaultNote: 'Instruction, OCR, or figure issue marked in Quick Review.',
    tone: 'border-sky-300 bg-sky-50/70 text-sky-900 hover:bg-sky-100',
    activeTone: 'border-sky-600 bg-sky-600 text-white shadow-sm',
  },
  ambiguous: {
    label: 'Ambiguous / Note',
    short: 'Ambiguous',
    defaultNote: 'Flagged as ambiguous / needs check in Quick Review.',
    tone: 'border-violet-300 bg-violet-50/70 text-violet-900 hover:bg-violet-100',
    activeTone: 'border-violet-600 bg-violet-600 text-white shadow-sm',
  },
  outdated: {
    label: 'Outdated',
    short: 'Outdated',
    defaultNote: 'Outdated fact marked in Quick Review.',
    tone: 'border-stone-300 bg-stone-100 text-stone-800 hover:bg-stone-200',
    activeTone: 'border-stone-700 bg-stone-700 text-white',
  },
  duplicate: {
    label: 'Duplicate',
    short: 'Duplicate',
    defaultNote: 'Duplicate question marked in Quick Review.',
    tone: 'border-stone-300 bg-stone-100 text-stone-800 hover:bg-stone-200',
    activeTone: 'border-stone-700 bg-stone-700 text-white',
  },
}

const PRIMARY_MARKERS: MarkerKind[] = ['wrong_key', 'subject', 'typo_ocr', 'ambiguous']
const SECONDARY_MARKERS: MarkerKind[] = ['outdated', 'duplicate']
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
const PAGE_SIZE = 25
const STORAGE_KEY = 'finna_admin_quick_triage_v1'
const OFFSET_STORAGE_KEY = 'finna_admin_quick_triage_offsets_v1'

function readScopeOffsets(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(OFFSET_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, number>) : {}
  } catch {
    return {}
  }
}

function saveScopeOffset(scopeKey: string, offset: number) {
  try {
    const map = readScopeOffsets()
    if (offset > 0) map[scopeKey] = offset
    else delete map[scopeKey]
    const keys = Object.keys(map)
    if (keys.length > 40) {
      for (const k of keys.slice(0, keys.length - 40)) delete map[k]
    }
    window.localStorage.setItem(OFFSET_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore storage errors
  }
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  official: { label: 'Official key', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  verified: { label: 'Verified', cls: 'bg-teal-100 text-teal-900 border-teal-300' },
  'needs-review': { label: 'Needs review', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  unsolved: { label: 'Unsolved', cls: 'bg-rose-100 text-rose-900 border-rose-300' },
  written: { label: 'Written', cls: 'bg-stone-200 text-stone-800 border-stone-300' },
}

const QUICK_PRESETS: Record<MarkerKind, string[]> = {
  wrong_key: [
    'Answer should be A',
    'Answer should be B',
    'Answer should be C',
    'Answer should be D',
    'Official key is wrong — recheck',
  ],
  subject: [
    'Wrong subject tag',
    'Wrong topic tag',
    'Should be Mizoram / Mizo',
    'Should be Current Affairs',
  ],
  typo_ocr: [
    'Missing or broken instruction / passage',
    'OCR typo in question or options',
    'Missing or wrong diagram crop',
    'Duplicate options — fix from PDF',
  ],
  ambiguous: [
    'Multiple options look correct',
    'Question is incomplete — check source PDF',
    'Needs dated update / clarification',
  ],
  outdated: ['Fact has changed — add dated update'],
  duplicate: ['Duplicate of another question'],
}

function readSavedScope(): {
  collectionId: string
  sectionPath: string
  paperId: string
  answerStatus: string
  markedOnly: boolean
} {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { collectionId: '', sectionPath: '', paperId: '', answerStatus: '', markedOnly: false }
    const p = JSON.parse(raw)
    return {
      collectionId: typeof p.collectionId === 'string' ? p.collectionId : '',
      sectionPath: typeof p.sectionPath === 'string' ? p.sectionPath : '',
      paperId: typeof p.paperId === 'string' ? p.paperId : '',
      answerStatus: typeof p.answerStatus === 'string' ? p.answerStatus : '',
      markedOnly: Boolean(p.markedOnly),
    }
  } catch {
    return { collectionId: '', sectionPath: '', paperId: '', answerStatus: '', markedOnly: false }
  }
}

export default function AdminQuickTriage() {
  const [urlParams] = useSearchParams()
  const initial = useMemo(() => {
    const saved = readSavedScope()
    const urlCol = urlParams.get('collection')
    const urlPaper = urlParams.get('paper')
    const urlQ = urlParams.get('q')
    return {
      collectionId: urlCol !== null ? urlCol : saved.collectionId || 'combined-prelims',
      sectionPath: urlCol !== null ? '' : saved.sectionPath,
      paperId: urlPaper !== null ? urlPaper : urlCol !== null ? '' : saved.paperId,
      answerStatus: urlQ ? '' : saved.answerStatus,
      markedOnly: urlQ ? false : saved.markedOnly,
      initialQ: urlQ || '',
      autoOpenFix: Boolean(urlQ || urlParams.get('fix') === '1'),
    }
  }, [urlParams])

  const [collections, setCollections] = useState<Collection[]>([])
  const [collectionsLoading, setCollectionsLoading] = useState(true)
  const [bankFilter, setBankFilter] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)

  const [collectionId, setCollectionId] = useState(initial.collectionId)
  const [collectionDetail, setCollectionDetail] = useState<CollectionDetail | null>(null)
  const [sectionPath, setSectionPath] = useState(initial.sectionPath)
  const [paperId, setPaperId] = useState(initial.paperId)
  const [subjectId, setSubjectId] = useState('')
  const [taxonomyNodes, setTaxonomyNodes] = useState<TaxonomyNode[]>([])
  const [subjects, setSubjects] = useState<{ id: string; label: string }[]>([])
  const [issueFilter, setIssueFilter] = useState<IssueFilter>('')
  const [answerStatus, setAnswerStatus] = useState(initial.answerStatus)
  const [markedOnly, setMarkedOnly] = useState(initial.markedOnly)
  const [markerKindFilter, setMarkerKindFilter] = useState<MarkerKind | ''>('')
  const [searchInput, setSearchInput] = useState(initial.initialQ)
  const [debouncedQ, setDebouncedQ] = useState(initial.initialQ)

  const scopeKey = useMemo(
    () =>
      [collectionId, sectionPath, paperId, subjectId, issueFilter, answerStatus, markedOnly ? '1' : '0', markerKindFilter, debouncedQ].join('|'),
    [collectionId, sectionPath, paperId, subjectId, issueFilter, answerStatus, markedOnly, markerKindFilter, debouncedQ],
  )
  const [startOffset, setStartOffset] = useState<number>(() => {
    if (initial.initialQ) return 0
    const initKey = [initial.collectionId, initial.sectionPath, initial.paperId, '', '', initial.answerStatus, initial.markedOnly ? '1' : '0', '', ''].join('|')
    return Math.max(0, Number(readScopeOffsets()[initKey] || 0))
  })
  const [jumpOpen, setJumpOpen] = useState(false)
  const [jumpInput, setJumpInput] = useState('')

  const [items, setItems] = useState<TriageQuestion[]>([])
  const [total, setTotal] = useState(0)
  const [markedTotal, setMarkedTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  // Per-card inline Quick Fix editor, note editor & busy state
  const [editingId, setEditingId] = useState<string | null>(null)
  const autoOpenedRef = useRef(false)
  const [openNoteFor, setOpenNoteFor] = useState<{ qid: string; kind: MarkerKind } | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)
  const [toast, setToast] = useState<{
    text: string
    undo?: { qid: string; undoKey: string }
    revert?: { qid: string; revisionNo: number; appearanceId: string | null }
  } | null>(null)
  const [zoomImg, setZoomImg] = useState<string | null>(null)

  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const feedScrollRef = useRef<HTMLDivElement | null>(null)
  const topRef = useRef<HTMLElement | null>(null)
  const loadingMoreRef = useRef(false)
  const nextOffsetRef = useRef(0)
  const requestSeqRef = useRef(0)

  const scrollToTop = useCallback(() => {
    feedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  // Pull-to-refresh touch state for iPad & phone
  const touchStartY = useRef<number | null>(null)
  const [pullDist, setPullDist] = useState(0)

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(searchInput.trim()), 260)
    return () => window.clearTimeout(t)
  }, [searchInput])

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ collectionId, sectionPath, paperId, answerStatus, markedOnly }),
      )
    } catch {
      // ignore private-mode storage errors
    }
  }, [collectionId, sectionPath, paperId, answerStatus, markedOnly])

  // Load ALL exams & subject banks + active subjects for filtering
  useEffect(() => {
    let live = true
    setCollectionsLoading(true)
    listCollections()
      .then((list) => {
        if (!live) return
        setCollections(list)
      })
      .catch(() => {
        // non-fatal; All Questions Bank still works
      })
      .finally(() => {
        if (live) setCollectionsLoading(false)
      })
    reviewRequest<TaxonomyNode[]>('/review/taxonomy')
      .then((nodes) => {
        if (!live) return
        setTaxonomyNodes(nodes)
        setSubjects(
          nodes
            .filter((n) => n.level === 'subject')
            .map((n) => ({ id: n.id, label: n.label }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        )
      })
      .catch(() => {
        // non-fatal
      })
    return () => {
      live = false
    }
  }, [])

  // Load selected exam/bank details (sections & papers)
  useEffect(() => {
    if (!collectionId) {
      setCollectionDetail(null)
      return
    }
    let live = true
    getCollection(collectionId)
      .then((detail) => {
        if (!live) return
        setCollectionDetail(detail)
      })
      .catch(() => {
        if (live) setCollectionDetail(null)
      })
    return () => {
      live = false
    }
  }, [collectionId])

  // Restore saved question offset whenever filter scope changes
  const prevScopeRef = useRef(scopeKey)
  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey
      const saved = Math.max(0, Number(readScopeOffsets()[scopeKey] || 0))
      setStartOffset(saved)
    }
  }, [scopeKey])

  const buildQuery = useCallback(
    (offset: number) => {
      const p = new URLSearchParams()
      p.set('limit', String(PAGE_SIZE))
      p.set('offset', String(offset))
      if (collectionId) p.set('collection_id', collectionId)
      if (sectionPath) p.set('section_path', sectionPath)
      if (paperId) p.set('paper_id', paperId)
      if (subjectId) p.set('subject_id', subjectId)
      if (issueFilter) p.set('issue', issueFilter)
      if (answerStatus) p.set('answer_status', answerStatus)
      if (markedOnly) p.set('marked_only', 'true')
      if (markedOnly && markerKindFilter) p.set('marker_kind', markerKindFilter)
      if (debouncedQ) p.set('q', debouncedQ)
      return '/admin/cc/triage/questions?' + p.toString()
    },
    [collectionId, sectionPath, paperId, subjectId, issueFilter, answerStatus, markedOnly, markerKindFilter, debouncedQ],
  )

  // Initial / filter-change / jump page load
  useEffect(() => {
    const seq = ++requestSeqRef.current
    setLoading(true)
    setError('')
    loadingMoreRef.current = false
    nextOffsetRef.current = startOffset

    reviewRequest<TriageResponse>(buildQuery(startOffset))
      .then((res) => {
        if (seq !== requestSeqRef.current) return
        // If saved offset is past end of filtered list, snap cleanly back to 0
        if (startOffset > 0 && res.items.length === 0 && res.total > 0) {
          saveScopeOffset(scopeKey, 0)
          setStartOffset(0)
          return
        }
        setItems(res.items)
        setTotal(res.total)
        setMarkedTotal(res.marked_total)
        setHasMore(res.has_more)
        nextOffsetRef.current = startOffset + res.items.length
        if (initial.autoOpenFix && !autoOpenedRef.current && res.items.length === 1) {
          autoOpenedRef.current = true
          setEditingId(res.items[0].id)
        }
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return
        setError((err as Error).message || 'Could not load questions')
      })
      .finally(() => {
        if (seq === requestSeqRef.current) setLoading(false)
      })
  }, [buildQuery, startOffset, scopeKey, refreshTick])

  const loadMore = useCallback(async () => {
    if (loading || loadingMoreRef.current || !hasMore) return
    const seq = requestSeqRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const res = await reviewRequest<TriageResponse>(buildQuery(nextOffsetRef.current))
      if (seq !== requestSeqRef.current) return
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id))
        const added = res.items.filter((x) => !seen.has(x.id))
        return [...prev, ...added]
      })
      setTotal(res.total)
      setMarkedTotal(res.marked_total)
      setHasMore(res.has_more)
      const resumeAt = Math.max(0, nextOffsetRef.current)
      nextOffsetRef.current += res.items.length
      saveScopeOffset(scopeKey, resumeAt)
    } catch (err) {
      if (seq === requestSeqRef.current) {
        setToast({ text: `Could not load more: ${(err as Error).message}` })
      }
    } finally {
      loadingMoreRef.current = false
      if (seq === requestSeqRef.current) setLoadingMore(false)
    }
  }, [buildQuery, hasMore, loading, scopeKey])

  const jumpToQuestionNumber = (oneBased: number) => {
    const clamped = Math.max(0, Math.min(Math.max(0, total - 1), Math.floor(oneBased) - 1))
    saveScopeOffset(scopeKey, clamped)
    setStartOffset(clamped)
    setJumpOpen(false)
    setJumpInput('')
    scrollToTop()
  }

  const copyMarkedList = async () => {
    const marked = items.filter((q) => q.markers.length > 0)
    if (marked.length === 0) {
      setToast({ text: 'No marked questions loaded yet — tap ⚑ Marked first.' })
      return
    }
    const lines = marked.map((q) => {
      const flags = q.markers
        .map((m) => `[${MARKER_META[m.kind]?.short || m.kind}] ${m.note}`)
        .join(' | ')
      const src = [q.year, q.paper_title, q.qnum ? `Q.${q.qnum}` : ''].filter(Boolean).join(' ')
      return `- ${q.id} (${src || activeTitle}): ${flags}`
    })
    const payload = `Finna Quick Review Marked (${marked.length} items · ${activeTitle}):\n` + lines.join('\n')
    try {
      await navigator.clipboard.writeText(payload)
      setToast({ text: `Copied ${marked.length} marked item(s) to clipboard` })
    } catch {
      setToast({ text: 'Clipboard blocked — open Admin › Reported to view all markers' })
    }
  }

  // Endless scroll IntersectionObserver + inner-scroll fallback for iPad landscape & desktop
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore) return
    const scroller = feedScrollRef.current
    const useInnerRoot =
      scroller != null && scroller.scrollHeight > scroller.clientHeight + 8
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadMore()
        }
      },
      { root: useInnerRoot ? scroller : null, rootMargin: '500px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loadMore, items.length])

  // Auto-dismiss transient toast
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), toast.undo ? 6500 : 3200)
    return () => window.clearTimeout(t)
  }, [toast])

  const selectCollection = (id: string) => {
    setCollectionId(id)
    setSectionPath('')
    setPaperId('')
    setDrawerOpen(false)
    scrollToTop()
  }

  const markQuestion = async (q: TriageQuestion, kind: MarkerKind, customNote?: string) => {
    const existingMine = q.markers.find((m) => m.is_mine && m.kind === kind)
    const note = (customNote ?? existingMine?.note ?? MARKER_META[kind].defaultNote).trim()
    setSavingId(q.id)
    try {
      const res = await reviewRequest<{ id: number; status: string }>(
        `/review/questions/${encodeURIComponent(q.id)}/report`,
        {
          kind,
          note,
          paper_id: q.paper_id || null,
        },
      )
      const hadAnyMarker = q.markers.length > 0
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== q.id) return item
          const filtered = item.markers.filter((m) => !(m.is_mine && m.kind === kind))
          const nextMarker: TriageMarker = {
            id: res.id,
            kind,
            note,
            status: res.status || 'open',
            is_mine: true,
            created_at: new Date().toISOString(),
          }
          return { ...item, markers: [nextMarker, ...filtered] }
        }),
      )
      if (!hadAnyMarker) setMarkedTotal((n) => n + 1)
      setOpenNoteFor({ qid: q.id, kind })
      setNoteDraft(customNote !== undefined ? note : existingMine?.note || '')
      setToast({
        text:
          customNote !== undefined
            ? `Saved instruction on ${q.id.slice(0, 10)}…`
            : `Marked ${MARKER_META[kind].label} — add an optional instruction below`,
      })
    } catch (err) {
      setToast({ text: (err as Error).message || 'Could not save marker' })
    } finally {
      setSavingId(null)
    }
  }

  const unmarkQuestion = async (q: TriageQuestion) => {
    setSavingId(q.id)
    try {
      const res = await reviewRequest<{ report: TriageMarker | null; undo_key?: string }>(
        `/review/questions/${encodeURIComponent(q.id)}/report-marker`,
        { action: 'unmark' },
      )
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== q.id) return item
          return { ...item, markers: item.markers.filter((m) => !m.is_mine) }
        }),
      )
      if (q.markers.every((m) => m.is_mine)) {
        setMarkedTotal((n) => Math.max(0, n - 1))
      }
      if (openNoteFor?.qid === q.id) setOpenNoteFor(null)
      setToast({
        text: 'Marker removed',
        undo: res.undo_key ? { qid: q.id, undoKey: res.undo_key } : undefined,
      })
    } catch (err) {
      setToast({ text: (err as Error).message || 'Could not remove marker' })
    } finally {
      setSavingId(null)
    }
  }

  const undoUnmark = async (qid: string, undoKey: string) => {
    setSavingId(qid)
    try {
      await reviewRequest(`/review/questions/${encodeURIComponent(qid)}/report-marker`, {
        action: 'restore',
        undo_key: undoKey,
      })
      setToast({ text: 'Marker restored' })
      setRefreshTick((n) => n + 1)
    } catch (err) {
      setToast({ text: (err as Error).message || 'Could not undo' })
    } finally {
      setSavingId(null)
    }
  }

  const handleQuickFixSaved = (res: QuickFixResult) => {
    const updated = res.item as TriageQuestion
    const hadMarkers = items.find((it) => it.id === updated.id)?.markers.length ?? 0
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
    if (hadMarkers > 0 && updated.markers.length === 0) {
      setMarkedTotal((n) => Math.max(0, n - 1))
    }
    setEditingId(null)
    setOpenNoteFor(null)
    const resolvedNote = res.resolved_reports > 0 ? ` · ${res.resolved_reports} flag fixed` : ''
    setToast({
      text: `Saved fix (rev #${res.revision_no})${resolvedNote}`,
      revert: {
        qid: updated.id,
        revisionNo: res.previous_revision_no,
        appearanceId: updated.appearance_id,
      },
    })
  }

  const revertQuickFix = async (qid: string, revisionNo: number, appearanceId: string | null) => {
    setSavingId(qid)
    try {
      const res = await reviewRequest<{ item: TriageQuestion; revision_no: number }>(
        `/admin/cc/questions/${encodeURIComponent(qid)}/revert-revision`,
        { revision_no: revisionNo, appearance_id: appearanceId },
      )
      setItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)))
      setToast({ text: `Reverted to rev #${revisionNo}` })
    } catch (err) {
      setToast({ text: (err as Error).message || 'Could not revert fix' })
    } finally {
      setSavingId(null)
    }
  }

  const filteredCollections = useMemo(() => {
    const term = bankFilter.trim().toLowerCase()
    const list = term
      ? collections.filter(
          (c) => c.title.toLowerCase().includes(term) || c.id.toLowerCase().includes(term),
        )
      : collections
    return {
      exams: list.filter((c) => c.kind !== 'subject'),
      subjects: list.filter((c) => c.kind === 'subject'),
    }
  }, [collections, bankFilter])

  const activeCollection = collections.find((c) => c.id === collectionId) || null
  const activeTitle = activeCollection ? activeCollection.title : 'All Questions Bank'

  const bankExplorer = (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-ink">Exams & Banks</h2>
          <p className="text-xs text-muted">{collections.length} banks available</p>
        </div>
        {drawerOpen && (
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="min-h-10 rounded-full border border-hairline bg-paper px-3 text-xs font-semibold text-ink"
          >
            Done
          </button>
        )}
      </div>

      <input
        type="search"
        value={bankFilter}
        onChange={(e) => setBankFilter(e.target.value)}
        placeholder="Filter exams or subjects…"
        aria-label="Filter exams or banks"
        className="min-h-10 w-full rounded-[10px] border border-hairline bg-paper px-3 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none"
      />

      <div className="flex-1 space-y-4 overflow-y-auto pr-1">
        <button
          type="button"
          onClick={() => selectCollection('')}
          className={`flex min-h-11 w-full items-center justify-between rounded-[10px] border px-3 py-2 text-left text-sm font-medium transition ${
            !collectionId
              ? 'border-ink bg-ink text-paper shadow-sm'
              : 'border-hairline bg-card text-ink hover:bg-paper'
          }`}
        >
          <span>All Questions Bank</span>
          <span className="font-mono text-xs opacity-75">ALL</span>
        </button>

        {collectionsLoading && (
          <p className="px-2 text-xs text-muted">Loading exam banks…</p>
        )}

        {filteredCollections.exams.length > 0 && (
          <div>
            <div className="mb-1.5 px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
              Exams ({filteredCollections.exams.length})
            </div>
            <div className="space-y-1">
              {filteredCollections.exams.map((c) => {
                const active = c.id === collectionId
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectCollection(c.id)}
                    className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-left text-sm transition ${
                      active
                        ? 'border-ink bg-ink text-paper shadow-sm'
                        : 'border-transparent bg-transparent text-ink hover:border-hairline hover:bg-paper'
                    }`}
                  >
                    <span className="line-clamp-2 font-medium leading-snug">{c.title}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] ${
                        active ? 'bg-paper/20 text-paper' : 'bg-paper text-muted'
                      }`}
                    >
                      {c.questions.toLocaleString()}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {filteredCollections.subjects.length > 0 && (
          <div>
            <div className="mb-1.5 px-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
              Subject Banks ({filteredCollections.subjects.length})
            </div>
            <div className="space-y-1">
              {filteredCollections.subjects.map((c) => {
                const active = c.id === collectionId
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectCollection(c.id)}
                    className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-left text-sm transition ${
                      active
                        ? 'border-ink bg-ink text-paper shadow-sm'
                        : 'border-transparent bg-transparent text-ink hover:border-hairline hover:bg-paper'
                    }`}
                  >
                    <span className="line-clamp-2 font-medium leading-snug">{c.title}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] ${
                        active ? 'bg-paper/20 text-paper' : 'bg-paper text-muted'
                      }`}
                    >
                      {c.questions.toLocaleString()}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )

  return (
    <section
      ref={topRef}
      className="flex min-h-0 flex-1 w-full flex-col bg-paper/40 lg:h-full lg:overflow-hidden"
      onTouchStart={(e) => {
        const atTop = (feedScrollRef.current?.scrollTop ?? 0) <= 4 && window.scrollY <= 4
        if (atTop && e.touches.length === 1) {
          touchStartY.current = e.touches[0].clientY
        } else {
          touchStartY.current = null
        }
      }}
      onTouchMove={(e) => {
        const atTop = (feedScrollRef.current?.scrollTop ?? 0) <= 4 && window.scrollY <= 4
        if (touchStartY.current !== null && e.touches.length === 1) {
          const dy = e.touches[0].clientY - touchStartY.current
          if (dy > 0 && atTop) {
            setPullDist(Math.min(72, dy * 0.45))
          } else {
            setPullDist(0)
          }
        }
      }}
      onTouchEnd={() => {
        if (pullDist >= 48) {
          setRefreshTick((n) => n + 1)
          setToast({ text: 'Refreshing question stream…' })
        }
        touchStartY.current = null
        setPullDist(0)
      }}
    >
      {/* Pull-to-refresh subtle banner */}
      {pullDist > 8 && (
        <div
          className="flex items-center justify-center overflow-hidden bg-paper text-xs font-medium text-muted transition-all"
          style={{ height: pullDist }}
        >
          {pullDist >= 48 ? '↻ Release to refresh' : '↓ Pull to refresh'}
        </div>
      )}

      {/* Mobile & iPad Portrait Slide-Over Bank Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-ink/45 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative z-10 flex h-full w-[86vw] max-w-[360px] flex-col bg-card p-4 shadow-2xl">
            {bankExplorer}
          </div>
        </div>
      )}

      {/* Zoomed Diagram Lightbox */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setZoomImg(null)}
        >
          <img
            src={zoomImg}
            alt="Question diagram enlarged"
            className="max-h-[90dvh] max-w-[95vw] rounded-lg bg-white object-contain p-2 shadow-2xl"
          />
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
        {/* Desktop / iPad Landscape Persistent Exam & Bank Sidebar */}
        <aside className="hidden border-r border-hairline bg-card/85 p-4 lg:flex lg:h-full lg:w-[296px] lg:shrink-0 lg:flex-col lg:overflow-hidden">
          {bankExplorer}
        </aside>

        {/* Main Endless-Scroll Triage Stream */}
        <div
          ref={feedScrollRef}
          onScroll={(e) => {
            const el = e.currentTarget
            if (hasMore && !loadingMoreRef.current && el.scrollHeight - el.scrollTop - el.clientHeight < 600) {
              void loadMore()
            }
          }}
          className="min-w-0 flex-1 pb-28 lg:h-full lg:overflow-y-auto"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Sticky Controls Bar (iPad & Phone optimized) */}
          <div className="sticky top-0 z-30 border-b border-hairline bg-card/95 px-3 py-2.5 backdrop-blur-md sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-ink bg-ink px-3.5 text-xs font-semibold text-paper lg:hidden"
                >
                  <span>☰ Exams</span>
                </button>
                <div className="min-w-0">
                  <h1 className="truncate font-display text-base font-semibold text-ink sm:text-lg">
                    {activeTitle}
                  </h1>
                  <p className="font-mono text-[11px] text-muted">
                    {loading
                      ? 'Loading…'
                      : `${total.toLocaleString()} questions · ${markedTotal.toLocaleString()} marked`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMarkedOnly((v) => !v)
                    setMarkerKindFilter('')
                  }}
                  className={`min-h-10 rounded-full border px-3 text-xs font-semibold transition ${
                    markedOnly
                      ? 'border-rose-600 bg-rose-600 text-white shadow-sm'
                      : 'border-hairline bg-paper text-ink hover:border-ink'
                  }`}
                >
                  ⚑ Marked ({markedTotal.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => setRefreshTick((n) => n + 1)}
                  aria-label="Refresh questions"
                  className="min-h-10 rounded-full border border-hairline bg-paper px-3 text-xs font-medium text-ink hover:border-ink"
                >
                  ↻
                </button>
              </div>
            </div>

            {/* 1-Click Pilot Exam Switcher (MCS Prelims, UDC, LDC) */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {PILOT_EXAMS.map((ex) => {
                const active = collectionId === ex.id
                return (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => {
                      setCollectionId(ex.id)
                      setSectionPath('')
                      setPaperId('')
                      setEditingId(null)
                    }}
                    className={`min-h-8 rounded-full border px-3 text-xs font-semibold transition ${
                      active
                        ? 'border-ink bg-ink text-paper shadow-sm'
                        : 'border-hairline bg-paper text-ink hover:border-ink'
                    }`}
                  >
                    {ex.label}
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => {
                  setCollectionId('')
                  setSectionPath('')
                  setPaperId('')
                  setEditingId(null)
                }}
                className={`min-h-8 rounded-full border px-3 text-xs font-medium transition ${
                  !collectionId
                    ? 'border-ink bg-ink text-paper shadow-sm'
                    : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink'
                }`}
              >
                All exams
              </button>
            </div>

            {/* Section-wise selection strip (when an Exam has sections) */}
            {collectionDetail && collectionDetail.section_list.length > 0 && (
              <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => {
                    setSectionPath('')
                    setPaperId('')
                  }}
                  className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-medium transition ${
                    !sectionPath
                      ? 'border-ink bg-ink text-paper'
                      : 'border-hairline bg-paper text-ink hover:border-ink'
                  }`}
                >
                  All sections
                </button>
                {collectionDetail.section_list.map((sec) => {
                  const active = sectionPath === sec.path
                  return (
                    <button
                      key={sec.path}
                      type="button"
                      onClick={() => {
                        setSectionPath(active ? '' : sec.path)
                        setPaperId('')
                      }}
                      className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-medium transition ${
                        active
                          ? 'border-ink bg-ink text-paper'
                          : 'border-hairline bg-paper text-ink hover:border-ink'
                      }`}
                    >
                      {sec.title}{' '}
                      <span className="font-mono opacity-75">
                        ({sec.questions.toLocaleString()})
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {/* Compact Filter Row: Subject + Issue + Paper + Status + Search */}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {subjects.length > 0 && (
                <select
                  aria-label="Filter by subject"
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="min-h-10 max-w-[180px] rounded-[10px] border border-hairline bg-paper px-2.5 text-xs text-ink focus:border-ink focus:outline-none"
                >
                  <option value="">All subjects</option>
                  <option value="gk-gs">GK &amp; GS (Combined)</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by issue type"
                value={issueFilter}
                onChange={(e) => setIssueFilter(e.target.value as IssueFilter)}
                className="min-h-10 rounded-[10px] border border-hairline bg-paper px-2.5 text-xs text-ink focus:border-ink focus:outline-none"
              >
                <option value="">All issues</option>
                <option value="missing-diagram">Missing diagram</option>
                <option value="missing-explanation">Missing explanation</option>
                <option value="disputed">Disputed key</option>
                <option value="held">Held</option>
                <option value="defect">Source defect</option>
              </select>

              {collectionDetail && collectionDetail.paper_list.length > 0 && (
                <select
                  aria-label="Filter by paper"
                  value={paperId}
                  onChange={(e) => setPaperId(e.target.value)}
                  className="min-h-10 max-w-[230px] rounded-[10px] border border-hairline bg-paper px-2.5 text-xs text-ink focus:border-ink focus:outline-none"
                >
                  <option value="">
                    All papers ({collectionDetail.paper_list.length})
                  </option>
                  {collectionDetail.paper_list.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.year ? `${p.year} · ` : ''}
                      {p.paper_label || p.title} ({p.questions})
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by answer status"
                value={answerStatus}
                onChange={(e) => setAnswerStatus(e.target.value)}
                className="min-h-10 rounded-[10px] border border-hairline bg-paper px-2.5 text-xs text-ink focus:border-ink focus:outline-none"
              >
                <option value="">All answer states</option>
                <option value="official">Official key</option>
                <option value="verified">Verified</option>
                <option value="needs-review">Needs review</option>
                <option value="unsolved">Unsolved</option>
                <option value="written">Written</option>
              </select>

              {markedOnly && (
                <>
                  <select
                    aria-label="Filter by marker kind"
                    value={markerKindFilter}
                    onChange={(e) => setMarkerKindFilter(e.target.value as MarkerKind | '')}
                    className="min-h-10 rounded-[10px] border border-rose-300 bg-rose-50 px-2.5 text-xs font-medium text-rose-900 focus:border-rose-600 focus:outline-none"
                  >
                    <option value="">All marker kinds</option>
                    <option value="wrong_key">Wrong answer</option>
                    <option value="subject">Wrong tag</option>
                    <option value="typo_ocr">Instruction / OCR</option>
                    <option value="ambiguous">Ambiguous / Note</option>
                    <option value="outdated">Outdated</option>
                    <option value="duplicate">Duplicate</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void copyMarkedList()}
                    className="min-h-10 rounded-[10px] border border-ink bg-ink px-3 text-xs font-semibold text-paper"
                  >
                    Copy marked
                  </button>
                </>
              )}

              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search stem, option or ID…"
                aria-label="Search questions"
                className="min-h-10 min-w-[160px] flex-1 rounded-[10px] border border-hairline bg-paper px-3 text-xs text-ink placeholder:text-muted focus:border-ink focus:outline-none"
              />
            </div>
          </div>

          {/* Feed Body */}
          <div className="mx-auto max-w-[880px] space-y-3.5 px-3 pt-3.5 sm:px-5">
            {startOffset > 0 && !loading && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-amber-300 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-950">
                <span>
                  Resumed at <strong>#{(startOffset + 1).toLocaleString()}</strong> of{' '}
                  {total.toLocaleString()}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => jumpToQuestionNumber(Math.max(1, startOffset - PAGE_SIZE + 1))}
                    className="min-h-8 rounded-full border border-amber-400 bg-white px-3 font-semibold text-amber-950"
                  >
                    ↑ Earlier 25
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToQuestionNumber(1)}
                    className="min-h-8 rounded-full bg-ink px-3 font-semibold text-paper"
                  >
                    Top #1
                  </button>
                </div>
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="rounded-[12px] border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900"
              >
                {error}{' '}
                <button
                  type="button"
                  onClick={() => setRefreshTick((n) => n + 1)}
                  className="ml-2 font-semibold underline"
                >
                  Retry
                </button>
              </div>
            )}

            {loading && (
              <div className="space-y-3">
                {[1, 2, 3].map((k) => (
                  <div
                    key={k}
                    className="h-44 animate-pulse rounded-[14px] border border-hairline bg-card/70 p-4"
                  />
                ))}
              </div>
            )}

            {!loading && items.length === 0 && !error && (
              <div className="rounded-[14px] border border-hairline bg-card p-8 text-center">
                <p className="font-display text-base text-ink">
                  {markedOnly
                    ? 'No marked questions in this scope yet.'
                    : 'No questions match the current filters.'}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {markedOnly
                    ? 'Tap Wrong Ans, Wrong Tag, or Instruction / OCR on any question while browsing to add it here.'
                    : 'Try clearing the section, paper, or search filter.'}
                </p>
                {(sectionPath || paperId || subjectId || issueFilter || answerStatus || markedOnly || searchInput) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSectionPath('')
                      setPaperId('')
                      setSubjectId('')
                      setIssueFilter('')
                      setAnswerStatus('')
                      setMarkedOnly(false)
                      setMarkerKindFilter('')
                      setSearchInput('')
                      setStartOffset(0)
                    }}
                    className="mt-4 min-h-10 rounded-full bg-ink px-4 text-xs font-semibold text-paper"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}

            {!loading &&
              items.map((q, idx) => {
                const statusBadge = STATUS_BADGE[q.answer_status] || STATUS_BADGE.unsolved
                const isMarked = q.markers.length > 0
                const myMarkerKinds = new Set(
                  q.markers.filter((m) => m.is_mine).map((m) => m.kind),
                )
                const isNoteOpen = openNoteFor?.qid === q.id
                const noteKind = isNoteOpen ? openNoteFor.kind : 'typo_ocr'
                const normalizedAns = (q.answer_text || '').trim()

                return (
                  <article
                    key={q.id}
                    className={`rounded-[14px] border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition sm:p-4 ${
                      isMarked
                        ? 'border-rose-400 ring-1 ring-rose-200'
                        : 'border-hairline'
                    }`}
                  >
                    {/* Card Header: Number · Source · Tag · Status */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/70 pb-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-paper">
                          #{(startOffset + idx + 1).toLocaleString()}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                        {q.status === 'held' && (
                          <span className="rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-rose-900">
                            Held
                          </span>
                        )}
                        {q.key_disputed && (
                          <span className="rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-950">
                            Key conflict
                          </span>
                        )}
                        {q.source_defect && (
                          <span className="rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-rose-800">
                            {q.source_defect}
                          </span>
                        )}
                        {q.subject_label && (
                          <span className="rounded-full border border-hairline bg-paper px-2 py-0.5 text-[11px] font-medium text-ink">
                            {q.subject_label}
                            {q.topic_label ? ` › ${q.topic_label}` : ''}
                            {q.subtopic_label ? ` › ${q.subtopic_label}` : ''}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 font-mono text-[11px] text-muted">
                        {q.source_pdf_url && (
                          <a
                            href={
                              q.page
                                ? `${q.source_pdf_url}#page=${q.page}`
                                : q.source_pdf_url
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-md border border-hairline bg-paper px-2 py-0.5 font-semibold text-link hover:underline"
                          >
                            PDF{q.page ? ` p.${q.page}` : ''} ↗
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingId((cur) => (cur === q.id ? null : q.id))}
                          className={`min-h-8 rounded-md border px-2.5 py-0.5 font-sans text-xs font-semibold transition ${
                            editingId === q.id
                              ? 'border-ink bg-ink text-paper'
                              : 'border-emerald-600 bg-emerald-50 text-emerald-950 hover:bg-emerald-600 hover:text-white'
                          }`}
                        >
                          {editingId === q.id ? 'Close fix' : '✎ Fix'}
                        </button>
                      </div>
                    </div>

                    {editingId === q.id && (
                      <QuickFixCardEditor
                        key={q.id + ':' + (q.answer_text || '') + ':' + q.question.length}
                        question={q}
                        taxonomy={taxonomyNodes}
                        collectionId={collectionId || null}
                        paperHint={q.paper_title || q.paper_id}
                        onSaved={handleQuickFixSaved}
                        onCancel={() => setEditingId(null)}
                      />
                    )}

                    {/* Source paper & Q# caption */}
                    {(q.paper_title || q.qnum) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted">
                        {q.year && <span>{q.year}</span>}
                        {q.paper_title && (
                          <span className="line-clamp-1">{q.paper_title}</span>
                        )}
                        {q.qnum && <span>· Q.{q.qnum}</span>}
                        <span className="opacity-60">· {q.id}</span>
                      </div>
                    )}

                    {/* Direction / Passage */}
                    {q.direction && (
                      <div className="mt-2.5 rounded-[10px] border border-hairline bg-paper/70 px-3 py-2 text-xs italic text-secondary">
                        <SourceQuestionText text={q.direction} />
                      </div>
                    )}
                    {q.passage && (
                      <div className="mt-2 max-h-40 overflow-y-auto rounded-[10px] border border-hairline bg-paper/60 px-3 py-2 text-xs leading-relaxed text-secondary whitespace-pre-wrap">
                        <SourceQuestionText text={q.passage} />
                      </div>
                    )}

                    {/* Diagram Image (tap to zoom) */}
                    {q.figure_image_url && (
                      <button
                        type="button"
                        onClick={() => setZoomImg(q.figure_image_url)}
                        className="mt-2.5 block overflow-hidden rounded-[10px] border border-hairline bg-white p-1.5"
                      >
                        <img
                          src={q.figure_image_url}
                          alt="Question figure"
                          loading="lazy"
                          className="max-h-56 w-auto rounded object-contain"
                        />
                      </button>
                    )}
                    {q.has_diagram && !q.figure_image_url && (
                      <div className="mt-2 rounded-[8px] border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900">
                        ⚠ Marked as having a diagram, but no figure image is cropped yet.
                      </div>
                    )}

                    {/* Question Stem (renders bold, italic, underline & enumerations) */}
                    <div className="mt-2.5 whitespace-pre-wrap text-[15px] font-medium leading-relaxed text-ink">
                      <SourceQuestionText
                        formatEnumerations
                        instruction={[q.direction, q.question].filter(Boolean).join(' ')}
                        text={q.question_markup ?? q.question}
                      />
                    </div>

                    {/* Options List (with Saved Answer clearly highlighted) */}
                    {q.options.length > 0 && (
                      <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                        {q.options.map((opt, oi) => {
                          const text = (opt ?? '').trim()
                          const optMarkup = q.options_markup?.[oi]
                          const isSaved =
                            Boolean(normalizedAns) &&
                            text.toLowerCase() === normalizedAns.toLowerCase()
                          return (
                            <div
                              key={oi}
                              className={`flex items-start gap-2 rounded-[10px] border px-3 py-2 text-sm leading-snug ${
                                isSaved
                                  ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-950'
                                  : 'border-hairline bg-paper/50 text-ink'
                              }`}
                            >
                              <span
                                className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                                  isSaved
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-card text-muted border border-hairline'
                                }`}
                              >
                                {LETTERS[oi] || oi + 1}
                              </span>
                              <span className="min-w-0 flex-1 break-words">
                                {text || optMarkup ? (
                                  <SourceQuestionText text={optMarkup ?? text} />
                                ) : (
                                  <em className="text-rose-700">(empty option)</em>
                                )}
                              </span>
                              {isSaved && (
                                <span className="shrink-0 font-mono text-[11px] text-emerald-700">
                                  ✓
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Saved Answer fallback if text doesn't match an option or written */}
                    {normalizedAns &&
                      (q.options.length === 0 ||
                        !q.options.some(
                          (o) => (o || '').trim().toLowerCase() === normalizedAns.toLowerCase(),
                        )) && (
                        <div className="mt-2 rounded-[8px] border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-950">
                          <strong>Saved answer:</strong> {normalizedAns}
                        </div>
                      )}

                    {/* Dispute / Conflict Note */}
                    {q.dispute_note && q.dispute_note.trim() && (
                      <div className="mt-2 rounded-[10px] border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                        <strong className="font-mono text-[10.5px] uppercase">Dispute note:</strong>{' '}
                        {q.dispute_note}
                      </div>
                    )}

                    {/* Explanation Preview */}
                    {q.explanation && q.explanation.trim() && (
                      <details className="mt-2.5 rounded-[10px] border border-hairline bg-paper/50 px-3 py-2 text-xs text-secondary">
                        <summary className="cursor-pointer select-none font-semibold text-ink">
                          Explanation
                        </summary>
                        <p className="mt-1.5 whitespace-pre-wrap leading-relaxed">
                          {q.explanation}
                        </p>
                      </details>
                    )}

                    {/* Saved Markers Banner */}
                    {isMarked && (
                      <div className="mt-3 rounded-[10px] border border-rose-300 bg-rose-50/80 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {q.markers.map((m) => (
                              <span
                                key={m.id}
                                className="rounded-full bg-rose-600 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white"
                              >
                                ⚑ {MARKER_META[m.kind]?.short || m.kind}
                              </span>
                            ))}
                          </div>
                          {q.markers.some((m) => m.is_mine) && (
                            <button
                              type="button"
                              disabled={savingId === q.id}
                              onClick={() => void unmarkQuestion(q)}
                              className="min-h-8 rounded-full border border-rose-400 bg-white px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                            >
                              Unmark
                            </button>
                          )}
                        </div>
                        <div className="mt-1.5 space-y-1">
                          {q.markers.map((m) => (
                            <p key={m.id} className="text-xs leading-snug text-rose-950">
                              <strong className="font-mono text-[10.5px] uppercase opacity-75">
                                {MARKER_META[m.kind]?.short || m.kind}:
                              </strong>{' '}
                              {m.note}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 1-Tap Quick-Mark Action Bar (Touch-Friendly >= 44px) */}
                    <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {PRIMARY_MARKERS.map((kind) => {
                        const meta = MARKER_META[kind]
                        const active = myMarkerKinds.has(kind)
                        return (
                          <button
                            key={kind}
                            type="button"
                            disabled={savingId === q.id}
                            onClick={() => void markQuestion(q, kind)}
                            className={`min-h-11 rounded-[10px] border px-2.5 py-2 text-xs font-semibold transition active:scale-[0.98] ${
                              active ? meta.activeTone : meta.tone
                            }`}
                          >
                            {active ? '✓ ' : ''}
                            {meta.short}
                          </button>
                        )
                      })}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {SECONDARY_MARKERS.map((kind) => {
                        const meta = MARKER_META[kind]
                        const active = myMarkerKinds.has(kind)
                        return (
                          <button
                            key={kind}
                            type="button"
                            disabled={savingId === q.id}
                            onClick={() => void markQuestion(q, kind)}
                            className={`min-h-8 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                              active ? meta.activeTone : meta.tone
                            }`}
                          >
                            {active ? '✓ ' : '+ '}
                            {meta.short}
                          </button>
                        )
                      })}
                    </div>

                    {/* Inline Instruction Editor (opens right on the card after tapping a mark) */}
                    {isNoteOpen && (
                      <div className="mt-2.5 rounded-[10px] border border-ink/25 bg-paper p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold uppercase text-ink">
                            Instruction for {MARKER_META[noteKind].label}
                          </span>
                          <button
                            type="button"
                            onClick={() => setOpenNoteFor(null)}
                            className="text-xs text-muted underline"
                          >
                            Close
                          </button>
                        </div>

                        {/* Quick 1-tap instruction presets */}
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {(QUICK_PRESETS[noteKind] || []).map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setNoteDraft(preset)
                                void markQuestion(q, noteKind, preset)
                              }}
                              className="min-h-8 rounded-full border border-hairline bg-card px-2.5 py-1 text-[11.5px] font-medium text-ink hover:border-ink"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>

                        <form
                          className="mt-2 flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault()
                            if (!noteDraft.trim()) return
                            void markQuestion(q, noteKind, noteDraft)
                            setOpenNoteFor(null)
                          }}
                        >
                          <input
                            type="text"
                            value={noteDraft}
                            onChange={(e) => setNoteDraft(e.target.value)}
                            placeholder="Write exact fix instruction (e.g. Answer is B, move tag to Polity)…"
                            className="min-h-10 flex-1 rounded-[8px] border border-hairline bg-card px-3 text-xs text-ink focus:border-ink focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={savingId === q.id || !noteDraft.trim()}
                            className="min-h-10 shrink-0 rounded-[8px] bg-ink px-3.5 text-xs font-semibold text-paper disabled:opacity-40"
                          >
                            Save
                          </button>
                        </form>
                      </div>
                    )}
                  </article>
                )
              })}

            {/* Endless Scroll Sentinel + Load More Button */}
            <div ref={sentinelRef} className="py-4 text-center">
              {loadingMore && (
                <p className="font-mono text-xs text-muted">Loading next 25 questions…</p>
              )}
              {!loading && !loadingMore && hasMore && (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  className="min-h-11 rounded-full border border-hairline bg-card px-5 text-xs font-semibold text-ink hover:border-ink"
                >
                  Load more ({items.length.toLocaleString()} / {total.toLocaleString()})
                </button>
              )}
              {!loading && items.length > 0 && !hasMore && (
                <p className="font-mono text-xs text-muted">
                  End of {total.toLocaleString()} questions
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Floating Compact Bottom Dock (iPad & Phone friendly) */}
      {total > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex flex-col items-center gap-2 px-3">
          {jumpOpen && (
            <form
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-ink bg-card px-3 py-1.5 shadow-xl"
              onSubmit={(e) => {
                e.preventDefault()
                const n = Number(jumpInput.trim())
                if (Number.isFinite(n) && n >= 1) jumpToQuestionNumber(n)
              }}
            >
              <input
                type="number"
                min={1}
                max={total}
                autoFocus
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                placeholder={`Jump #1–${total.toLocaleString()}`}
                className="w-36 rounded-full border border-hairline bg-paper px-3 py-1 font-mono text-xs text-ink focus:border-ink focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-8 rounded-full bg-ink px-3 font-mono text-xs font-semibold text-paper"
              >
                Go
              </button>
              <button
                type="button"
                onClick={() => setJumpOpen(false)}
                className="px-1 text-xs text-muted"
              >
                ✕
              </button>
            </form>
          )}
          <div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-hairline bg-card/95 px-2 py-1.5 shadow-lg backdrop-blur-md">
            <button
              type="button"
              onClick={() => setJumpOpen((v) => !v)}
              className="min-h-8 rounded-full bg-ink px-3 py-1 font-mono text-xs font-semibold text-paper"
              title="Jump to question number"
            >
              #{(startOffset + 1).toLocaleString()}–
              {Math.min(total, startOffset + items.length).toLocaleString()} /{' '}
              {total.toLocaleString()} ▾
            </button>
            <button
              type="button"
              onClick={() => {
                setMarkedOnly((v) => !v)
                setMarkerKindFilter('')
                scrollToTop()
              }}
              className={`min-h-8 rounded-full border px-3 font-mono text-xs font-semibold transition ${
                markedOnly
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-hairline bg-paper text-ink'
              }`}
            >
              ⚑ {markedTotal.toLocaleString()}
            </button>
            <button
              type="button"
              onClick={scrollToTop}
              className="min-h-8 rounded-full border border-hairline bg-paper px-2.5 font-mono text-xs font-semibold text-ink"
              aria-label="Scroll to top"
            >
              ↑
            </button>
          </div>
        </div>
      )}

      {/* Action Feedback Toast with Optional Undo */}
      {toast && (
        <div className="fixed inset-x-0 bottom-16 z-50 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full border border-amber-400 bg-ink px-4 py-2 text-xs font-medium text-paper shadow-xl">
            <span>{toast.text}</span>
            {toast.undo && (
              <button
                type="button"
                onClick={() => void undoUnmark(toast.undo!.qid, toast.undo!.undoKey)}
                className="font-mono font-bold text-amber-300 underline"
              >
                Undo
              </button>
            )}
            {toast.revert && (
              <button
                type="button"
                onClick={() =>
                  void revertQuickFix(
                    toast.revert!.qid,
                    toast.revert!.revisionNo,
                    toast.revert!.appearanceId,
                  )
                }
                className="font-mono font-bold text-amber-300 underline"
              >
                Undo fix
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
