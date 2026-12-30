import '../styles/flagship-modules.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import QuestionCard from '../components/QuestionCard'
import { AnswerLayoutControl } from '../components/AnswerLayout'
import { MasonryCheckboxFilter } from '../components/flagship/MasonryCheckboxFilter'
import {
  currentMock,
  getCollection,
  isLaterExamCollection,
  listCollections,
  listQuestions,
  listTaxonomy,
  type Collection,
  type CollectionDetail,
  type CollectionPaper,
  type MockSelection,
  type MockSession,
  type Question,
  type TaxonomyFacet,
} from '../lib/api'
import { usePreferredExam } from '../lib/preferredExam'
import { resolveTrackedExams, shortExamLabel, useTrackedExamIds } from '../lib/trackedExams'
import { FLAGSHIP_EXAM_IDS } from '../lib/examPresentation'
import { useSelectionTray } from '../lib/selectionTray'
import { mockResumePath } from '../lib/sharedTests'
import { paperIdentity } from '../lib/paperIdentity'
import { nextBrowseOffset, type StudyStatus } from '../lib/questionBrowse'

type StudioMode = 'practice' | 'mock'
type PracticePace = '50' | '25' | 'step'
type PracticeQueue = 'unseen' | 'ever_wrong' | 'all'
type PracticeFormat = 'mcq' | 'written'
type MockPresetId = '25' | '50' | '100'
type NegPreset = '0' | '0.25' | '0.33'
type RandomPoolMode = 'all' | 'single' | 'multi'
type RandomMixMode = 'equal' | 'custom'
type MarkingSchemeId = 'mpsc' | 'ssc' | 'practice'
type RandomYearFilter = '' | '2024' | '2022'

const MOCK_PRESETS: { id: MockPresetId; count: number; minutes: number; label: string; sub: string }[] = [
  { id: '25', count: 25, minutes: 30, label: '25 Qs', sub: '30m sprint' },
  { id: '50', count: 50, minutes: 60, label: '50 Qs', sub: '60m half' },
  { id: '100', count: 100, minutes: 120, label: '100 Qs', sub: '120m full' },
]

const SAME_LEVEL_POOL_PRESETS: readonly {
  id: string
  label: string
  sub: string
  ids: readonly string[]
}[] = [
  {
    id: 'clerical-group-c',
    label: 'Clerical & Group C level',
    sub: 'LDC · UDC · Assistant · Stenographer · Group B NG',
    ids: ['ldc', 'udc', 'assistant', 'stenographer', 'group-b-non-gazetted'],
  },
  {
    id: 'group-b-ng-accounts',
    label: 'Group B Non-Gazetted & Accounts',
    sub: 'Group B NG · UDC · Assistant · AAO · JAO',
    ids: ['group-b-non-gazetted', 'udc', 'assistant', 'aao-t-w-aaao-field-facilitator-2', 'junior-accounts-officer'],
  },
  {
    id: 'group-b-gaz-officer',
    label: 'Group B Gazetted & Officer level',
    sub: 'Group B Gaz · CAO · MCS Prelims · Combined Gazetted',
    ids: ['group-b-gazetted', 'cooperative-audit-officer', 'combined-prelims', 'combined-gazetted'],
  },
  {
    id: 'engineering-technical',
    label: 'Engineering & Technical level',
    sub: 'MES · Junior Engineer · ITI Instructor · MVI',
    ids: ['mes', 'junior-engineer', 'iti-instructor-2026', 'motor-vehicle-inspector'],
  },
] as const

const STAGE1_EXAM_SPECS: readonly { id: string; label: string }[] = [
  { id: 'group-b-gazetted', label: 'Group B · Gazetted' },
  { id: 'group-b-non-gazetted', label: 'Group B · Non-Gazetted' },
  { id: 'combined-prelims', label: 'MCS Prelims' },
  { id: 'ldc', label: 'LDC' },
  { id: 'udc', label: 'UDC' },
  { id: 'assistant', label: 'Assistant Grade' },
  { id: 'aao-t-w-aaao-field-facilitator-2', label: 'AAO' },
  { id: 'junior-accounts-officer', label: 'JAO' },
  { id: 'cooperative-audit-officer', label: 'CAO' },
  { id: 'mes', label: 'MES' },
]

const STAGE1_LABEL_MAP = new Map<string, string>(STAGE1_EXAM_SPECS.map((s) => [s.id, s.label]))

function mockExamChipLabel(ex: Pick<Collection, 'id' | 'title'>): string {
  return STAGE1_LABEL_MAP.get(ex.id) || shortExamLabel(ex)
}

const CORE_RANDOM_SUBJECTS: readonly { id: string; label: string }[] = [
  { id: 'english', label: 'English' },
  { id: 'gk-gs', label: 'General Knowledge & Studies' },
  { id: 'mathematics', label: 'Mathematics' },
  { id: 'reasoning-and-aptitude', label: 'Reasoning & Aptitude' },
  { id: 'computer-science', label: 'Computer Knowledge' },
  { id: 'mizo', label: 'Mizo' },
  { id: 'science', label: 'Science' },
]

const MARKING_SCHEMES: readonly {
  id: MarkingSchemeId
  label: string
  short: string
  pos: number
  neg: number
}[] = [
  { id: 'mpsc', label: 'MPSC Standard', short: '+2 / −⅔', pos: 2, neg: 0.6667 },
  { id: 'ssc', label: 'SSC / 1/4th', short: '+1 / −0.25', pos: 1, neg: 0.25 },
  { id: 'practice', label: 'Practice', short: '+1 / 0', pos: 1, neg: 0 },
]

function estimateFullPaperMinutes(qCount: number, configured?: number | null): number {
  if (configured && configured >= 5) return configured
  return Math.max(10, Math.min(180, Math.round(Math.max(1, qCount) * 1.2)))
}

function paperMockCount(p: CollectionPaper): {
  count: number
  useOfficial: boolean
  keyLabel: string
} {
  const scorable = p.scorable || 0
  const practice = p.practice_count || p.answerable_count || 0
  if (scorable > 0) {
    return { count: scorable, useOfficial: true, keyLabel: 'Official key' }
  }
  if (practice > 0) {
    return {
      count: practice,
      useOfficial: false,
      keyLabel: p.verified_solutions > 0 ? 'Verified key' : 'Practice key',
    }
  }
  return { count: 0, useOfficial: false, keyLabel: 'Key pending' }
}

function distributeEvenly(subjectIds: string[], total: number): Record<string, number> {
  if (!subjectIds.length) return {}
  const safeTotal = Math.max(subjectIds.length, Math.min(200, Math.round(total)))
  const base = Math.floor(safeTotal / subjectIds.length)
  let rem = safeTotal - base * subjectIds.length
  const out: Record<string, number> = {}
  for (const id of subjectIds) {
    out[id] = base + (rem > 0 ? 1 : 0)
    if (rem > 0) rem -= 1
  }
  return out
}

/** Unified `/practice` studio — ONE place for both Guided Practice and real Full-Paper Mocks.
 *  - Guided Practice: 50-by-50, 25-by-25, or Step 1-by-1 through Unattempted / Missed / All MCQs
 *    filtered by exam, subject, and topic (English, GK, Polity, etc.), with instant explanations.
 *  - Full-Paper Mock: always a full exam paper (real original past paper OR full-length 100-Q exam mock),
 *    server-timed countdown, answers locked until submit. */
export default function Practice() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const tray = useSelectionTray()

  const [exams, setExams] = useState<Collection[]>([])
  const [taxonomy, setTaxonomy] = useState<TaxonomyFacet[]>([])
  const [activeMock, setActiveMock] = useState<MockSession | null>(null)
  const [catalogError, setCatalogError] = useState('')

  const preferredExam = usePreferredExam(exams)
  const trackedIds = useTrackedExamIds()
  const examCollections = useMemo(() => exams.filter((e) => e.kind === 'exam'), [exams])

  const stage1Exams = useMemo(() => {
    const out: Collection[] = []
    const seen = new Set<string>()
    for (const spec of STAGE1_EXAM_SPECS) {
      const match = examCollections.find((e) => e.id === spec.id)
      if (match && !seen.has(match.id)) {
        out.push(match)
        seen.add(match.id)
      }
    }
    return out
  }, [examCollections])

  const quickExams = useMemo(() => {
    const tracked = resolveTrackedExams(examCollections, trackedIds, preferredExam)
    const out: Collection[] = []
    const seen = new Set<string>()
    for (const e of tracked) {
      if (!seen.has(e.id)) {
        out.push(e)
        seen.add(e.id)
      }
    }
    for (const e of stage1Exams) {
      if (!seen.has(e.id)) {
        out.push(e)
        seen.add(e.id)
      }
    }
    for (const id of FLAGSHIP_EXAM_IDS) {
      if (seen.has(id)) continue
      const match = examCollections.find((e) => e.id === id)
      if (match) {
        out.push(match)
        seen.add(match.id)
      }
    }
    return out
  }, [examCollections, stage1Exams, trackedIds, preferredExam])

  const isRandomBuilderDeepLink = params.get('builder') === 'random'
  const initialStudio: StudioMode =
    params.get('mode') === 'mock' || params.get('timer') === 'on' || isRandomBuilderDeepLink
      ? 'mock'
      : 'practice'

  const [studioMode, setStudioMode] = useState<StudioMode>(initialStudio)
  const [examId, setExamId] = useState(params.get('exam') || '')
  const [subjectId, setSubjectId] = useState(params.get('subject') || '')
  const [topicId, setTopicId] = useState(params.get('topic') || '')
  const [query, setQuery] = useState(params.get('q') || '')
  const [queue, setQueue] = useState<PracticeQueue>(() => {
    const raw = params.get('status')
    if (raw === 'ever_wrong' || raw === 'wrong') return 'ever_wrong'
    if (raw === 'all') return 'all'
    return 'unseen'
  })
  const [pace, setPace] = useState<PracticePace>(() => {
    const raw = params.get('pace') || params.get('count')
    if (raw === 'step' || raw === '1') return 'step'
    if (raw === '25') return '25'
    return '50'
  })
  const [format, setFormat] = useState<PracticeFormat>(
    params.get('mode') === 'written' ? 'written' : 'mcq',
  )

  // Full-Paper Mock exam details (cached in memory per exam so switching pills is instant)
  const detailCacheRef = useRef<Map<string, CollectionDetail>>(new Map())
  const [examDetail, setExamDetail] = useState<CollectionDetail | null>(null)
  const [loadingPapers, setLoadingPapers] = useState(false)
  const [paperFilter, setPaperFilter] = useState('')
  const [paperYear, setPaperYear] = useState('')
  const [showAllPapers, setShowAllPapers] = useState(false)
  const [mockPreset, setMockPreset] = useState<MockPresetId>('100')
  const [negPreset, setNegPreset] = useState<NegPreset>(() => {
    const raw = params.get('neg')
    if (raw === '0' || raw === '0.25' || raw === '0.33') return raw
    const ex = params.get('exam') || ''
    return ex === 'udc' || ex === 'combined-prelims' ? '0.33' : '0'
  })
  const [mockSection, setMockSection] = useState('')

  // Random Past-Paper Generator (Custom Subject Mix) state
  const randomGeneratorRef = useRef<HTMLElement | null>(null)
  const [randomPoolMode, setRandomPoolMode] = useState<RandomPoolMode>('all')
  const [randomSingleExamId, setRandomSingleExamId] = useState(params.get('exam') || '')
  const [randomMixExamIds, setRandomMixExamIds] = useState<string[]>([
    'group-b-non-gazetted',
    'udc',
    'ldc',
  ])
  const [randomMixMode, setRandomMixMode] = useState<RandomMixMode>('equal')
  const [randomSubjectIds, setRandomSubjectIds] = useState<string[]>([
    'english',
    'gk-gs',
    'mathematics',
    'computer-science',
  ])
  const [randomSubjectWeights, setRandomSubjectWeights] = useState<Record<string, number>>({
    english: 25,
    'gk-gs': 35,
    mathematics: 20,
    'computer-science': 20,
  })
  const [randomCount, setRandomCount] = useState<number>(100)
  const [randomTimerMode, setRandomTimerMode] = useState<'auto' | 'custom'>('auto')
  const [randomCustomMinutes, setRandomCustomMinutes] = useState<number>(120)
  const [randomMarkingId, setRandomMarkingId] = useState<MarkingSchemeId>('mpsc')
  const [randomYearFilter, setRandomYearFilter] = useState<RandomYearFilter>('')
  const [randomIncludeReviewed, setRandomIncludeReviewed] = useState(false)
  const [moreRandomSubjectsOpen, setMoreRandomSubjectsOpen] = useState(false)

  // Active guided practice run state (supports 50-by-50, 25-by-25, and Step 1-by-1 progression)
  const [running, setRunning] = useState(params.get('autostart') === '1')
  const [items, setItems] = useState<Question[]>([])
  const [totalAvailable, setTotalAvailable] = useState<number | null>(null)
  const [loadingRun, setLoadingRun] = useState(false)
  const [runError, setRunError] = useState('')
  const [batchOffset, setBatchOffset] = useState(0)
  const [batchNumber, setBatchNumber] = useState(1)
  const [stepIndex, setStepIndex] = useState(0)
  const [runSeed, setRunSeed] = useState('')
  const [batchOutcomes, setBatchOutcomes] = useState<Record<string, boolean>>({})
  const [runConfig, setRunConfig] = useState<{
    exam: string
    subject: string
    topic: string
    format: PracticeFormat
    queue: PracticeQueue
    batchSize: number
    q: string
  } | null>(null)
  const runSectionRef = useRef<HTMLElement | null>(null)

  const examInitializedRef = useRef(Boolean(params.get('exam')))

  useEffect(() => {
    let live = true
    Promise.all([
      listCollections().then((rows) => {
        if (!live) return
        setExams(rows.filter((c) => c.kind === 'exam' && !isLaterExamCollection(c)))
      }),
      listTaxonomy('all', true).then((rows) => {
        if (live) setTaxonomy(rows)
      }),
      currentMock()
        .then((m) => {
          if (live) setActiveMock(m)
        })
        .catch(() => {}),
    ]).catch((e) => {
      if (live) setCatalogError(e instanceof Error ? e.message : 'Could not load exams and subjects.')
    })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (examInitializedRef.current || !preferredExam) return
    examInitializedRef.current = true
    setExamId(preferredExam.id)
    setRandomSingleExamId((prev) => prev || preferredExam.id)
  }, [preferredExam])

  // Auto-focus the Random Past-Paper Generator when opened via ?builder=random
  useEffect(() => {
    if (!isRandomBuilderDeepLink) return
    setStudioMode('mock')
    const id = window.setTimeout(() => {
      randomGeneratorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 80)
    return () => window.clearTimeout(id)
  }, [isRandomBuilderDeepLink])

  // Load real papers for the selected exam whenever in Full-Paper Mock mode
  const mockExamId = examId || preferredExam?.id || examCollections[0]?.id || ''
  useEffect(() => {
    if (studioMode !== 'mock' || !mockExamId) return
    const cached = detailCacheRef.current.get(mockExamId)
    if (cached) {
      setExamDetail(cached)
      setLoadingPapers(false)
      return
    }
    let live = true
    setLoadingPapers(true)
    getCollection(mockExamId)
      .then((detail) => {
        detailCacheRef.current.set(mockExamId, detail)
        if (live) setExamDetail(detail)
      })
      .catch(() => {
        if (live) setExamDetail(null)
      })
      .finally(() => {
        if (live) setLoadingPapers(false)
      })
    return () => {
      live = false
    }
  }, [studioMode, mockExamId])

  const subjects = useMemo(() => {
    const map = new Map<string, string>()
    for (const f of taxonomy) {
      if (!map.has(f.subject_id)) map.set(f.subject_id, f.subject)
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [taxonomy])

  const topicsForSubject = useMemo(() => {
    if (!subjectId) return []
    const map = new Map<string, { id: string; label: string; count: number }>()
    for (const f of taxonomy) {
      if (f.subject_id !== subjectId || !f.topic_id || !f.topic) continue
      const prev = map.get(f.topic_id)
      if (prev) prev.count += f.questions
      else map.set(f.topic_id, { id: f.topic_id, label: f.topic, count: f.questions })
    }
    return [...map.values()].sort((a, b) => b.count - a.count)
  }, [taxonomy, subjectId])

  const availablePaperYears = useMemo(() => {
    const raw = examDetail?.paper_list ?? []
    const yrs = new Set<number>()
    for (const p of raw) {
      if (paperMockCount(p).count > 0 && p.year) yrs.add(p.year)
    }
    return [...yrs].sort((a, b) => b - a)
  }, [examDetail])

  const eligiblePapers = useMemo(() => {
    const raw = examDetail?.paper_list ?? []
    const needle = paperFilter.trim().toLowerCase()
    return raw
      .filter((p) => {
        const { count } = paperMockCount(p)
        if (count <= 0) return false
        if (paperYear && String(p.year ?? '') !== paperYear) return false
        if (!needle) return true
        const id = paperIdentity(p)
        return `${id.title} ${id.exam} ${p.year ?? ''}`.toLowerCase().includes(needle)
      })
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || paperMockCount(b).count - paperMockCount(a).count)
  }, [examDetail, paperFilter, paperYear])

  const extraRandomSubjects = useMemo(() => {
    const coreSet = new Set<string>([
      ...CORE_RANDOM_SUBJECTS.map((s) => s.id),
      'general-knowledge',
      'general-studies',
    ])
    return subjects
      .filter(([id]) => !coreSet.has(id))
      .map(([id, label]) => ({ id, label }))
  }, [subjects])

  const randomSubjectLabelMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of CORE_RANDOM_SUBJECTS) map.set(s.id, s.label)
    for (const s of extraRandomSubjects) map.set(s.id, s.label)
    return map
  }, [extraRandomSubjects])

  const customWeightTotal = useMemo(
    () => randomSubjectIds.reduce((sum, id) => sum + Math.max(0, Math.floor(randomSubjectWeights[id] || 0)), 0),
    [randomSubjectIds, randomSubjectWeights],
  )

  const effectiveRandomCount =
    randomMixMode === 'custom' && randomSubjectIds.length > 0
      ? customWeightTotal
      : Math.max(10, Math.min(200, Math.round(randomCount || 100)))

  const autoRandomMinutes = Math.max(15, Math.min(180, Math.round(Math.max(10, effectiveRandomCount) * 1.2)))
  const effectiveRandomMinutes =
    randomTimerMode === 'custom'
      ? Math.max(15, Math.min(180, Math.round(randomCustomMinutes || autoRandomMinutes)))
      : autoRandomMinutes

  const activeMarkingScheme =
    MARKING_SCHEMES.find((m) => m.id === randomMarkingId) || MARKING_SCHEMES[0]

  const activeRandomSingleExamId = randomSingleExamId || mockExamId || examCollections[0]?.id || 'udc'

  const randomValidationError = useMemo(() => {
    if (randomPoolMode === 'multi' && randomMixExamIds.length === 0) {
      return 'Pick at least one exam to mix.'
    }
    if (randomMixMode === 'custom') {
      if (randomSubjectIds.length === 0) {
        return 'Select at least one subject to set per-subject counts.'
      }
      if (customWeightTotal < 10) {
        return 'Total questions across subjects must be at least 10.'
      }
      if (customWeightTotal > 200) {
        return 'Total questions across subjects cannot exceed 200.'
      }
    } else if (effectiveRandomCount < 10 || effectiveRandomCount > 200) {
      return 'Total questions must be between 10 and 200.'
    }
    return ''
  }, [randomPoolMode, randomMixExamIds, randomMixMode, randomSubjectIds, customWeightTotal, effectiveRandomCount])

  const generatedFullPaper = useMemo(() => {
    if (!examDetail) return null
    const pool = examDetail.scorable || examDetail.practice_count || examDetail.answerable_count || 0
    if (pool < 10) return null
    const presetObj = MOCK_PRESETS.find((p) => p.id === mockPreset) || MOCK_PRESETS[2]
    const qCount = Math.min(presetObj.count, pool)
    const minutes =
      qCount === presetObj.count ? presetObj.minutes : estimateFullPaperMinutes(qCount)
    return {
      qCount,
      pool,
      minutes,
      useOfficial: (examDetail.scorable || 0) >= qCount,
    }
  }, [examDetail, mockPreset])

  async function loadPracticeBatch(opts: {
    exam: string
    subject: string
    topic: string
    format: PracticeFormat
    queue: PracticeQueue
    batchSize: number
    q: string
    offset: number
    batchNo: number
    seed: string
    scrollIntoView?: boolean
  }) {
    setLoadingRun(true)
    setRunError('')
    setBatchOutcomes({})
    setStepIndex(0)
    try {
      const rawYear = params.get('year') || ''
      const yearNum = /^\d{4}$/.test(rawYear) ? Number(rawYear) : undefined
      const res = await listQuestions({
        pool: opts.format === 'written' ? 'all' : 'practice',
        answer_status: opts.format === 'written' ? 'written' : undefined,
        collection_id: opts.exam || undefined,
        subject_id: opts.subject || undefined,
        topic_id: opts.topic || undefined,
        year_from: yearNum,
        year_to: yearNum,
        study_status: opts.format === 'written' ? undefined : opts.queue,
        q: opts.q.trim().length >= 2 ? opts.q.trim() : undefined,
        order: opts.format === 'written' ? 'repeated' : 'mixed',
        seed: opts.format === 'written' ? undefined : opts.seed,
        limit: opts.batchSize,
        offset: opts.offset,
      })
      const filtered =
        opts.format === 'written'
          ? res.items.filter((q) => q.type === 'descriptive')
          : res.items.filter((q) => q.type === 'mcq')
      setItems(filtered)
      setTotalAvailable(res.total)
      setBatchOffset(opts.offset)
      setBatchNumber(opts.batchNo)
      setRunSeed(opts.seed)
      setRunConfig({
        exam: opts.exam,
        subject: opts.subject,
        topic: opts.topic,
        format: opts.format,
        queue: opts.queue,
        batchSize: opts.batchSize,
        q: opts.q,
      })
      setRunning(true)
      if (opts.scrollIntoView) {
        requestAnimationFrame(() => runSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
      }
    } catch (e) {
      setRunError(e instanceof Error ? e.message : 'Could not load questions for practice.')
    } finally {
      setLoadingRun(false)
    }
  }

  async function launchUntimedRun(
    targetExam = examId,
    targetSubject = subjectId,
    targetTopic = topicId,
    targetFormat = format,
    targetQueue = queue,
    targetPace = pace,
  ) {
    const batchSize = targetPace === '25' ? 25 : 50
    const seed = 'practice-' + Date.now().toString(36)
    await loadPracticeBatch({
      exam: targetExam,
      subject: targetSubject,
      topic: targetTopic,
      format: targetFormat,
      queue: targetQueue,
      batchSize,
      q: query,
      offset: 0,
      batchNo: 1,
      seed,
    })
  }

  function handleNextBatch() {
    if (!runConfig) return
    const resultsArr = items.map((q) =>
      q.id in batchOutcomes ? { correct: batchOutcomes[q.id] } : undefined,
    )
    const nextOffset = nextBrowseOffset(
      batchOffset,
      runConfig.batchSize,
      runConfig.queue as StudyStatus,
      resultsArr,
    )
    void loadPracticeBatch({
      ...runConfig,
      offset: nextOffset,
      batchNo: batchNumber + 1,
      seed: runSeed || 'practice-' + Date.now().toString(36),
      scrollIntoView: true,
    })
  }

  function handlePrevBatch() {
    if (!runConfig || batchOffset <= 0) return
    const prevOffset = Math.max(0, batchOffset - runConfig.batchSize)
    void loadPracticeBatch({
      ...runConfig,
      offset: prevOffset,
      batchNo: Math.max(1, batchNumber - 1),
      seed: runSeed || 'practice-' + Date.now().toString(36),
      scrollIntoView: true,
    })
  }

  useEffect(() => {
    if (params.get('autostart') === '1' && initialStudio === 'practice') {
      const rawStatus = params.get('status')
      const startQueue: PracticeQueue =
        rawStatus === 'ever_wrong' || rawStatus === 'wrong'
          ? 'ever_wrong'
          : rawStatus === 'all'
            ? 'all'
            : 'unseen'
      const rawPace = params.get('pace') || params.get('count')
      const startPace: PracticePace =
        rawPace === 'step' || rawPace === '1' ? 'step' : rawPace === '25' ? '25' : '50'
      void launchUntimedRun(
        params.get('exam') || '',
        params.get('subject') || '',
        params.get('topic') || '',
        params.get('mode') === 'written' ? 'written' : 'mcq',
        startQueue,
        startPace,
      )
    }
    // Run once on initial autostart navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function switchStudioMode(next: StudioMode) {
    setStudioMode(next)
    const p = new URLSearchParams(params)
    if (next === 'mock') {
      p.set('mode', 'mock')
      p.delete('timer')
    } else if (p.get('mode') === 'mock') {
      p.delete('mode')
    }
    setParams(p, { replace: true })
  }

  function handleStartPractice(e: React.FormEvent) {
    e.preventDefault()
    const next = new URLSearchParams()
    if (examId) next.set('exam', examId)
    if (subjectId) next.set('subject', subjectId)
    if (topicId) next.set('topic', topicId)
    if (query.trim()) next.set('q', query.trim())
    next.set('status', queue)
    next.set('pace', pace)
    if (format === 'written') next.set('mode', 'written')
    setParams(next, { replace: true })
    void launchUntimedRun()
  }

  function selectMockExam(nextId: string) {
    examInitializedRef.current = true
    setExamId(nextId)
    setPaperYear('')
    setPaperFilter('')
    setMockSection('')
    setShowAllPapers(false)
  }

  function toggleRandomSubject(id: string) {
    setRandomSubjectIds((prev) => {
      const exists = prev.includes(id)
      const next = exists ? prev.filter((x) => x !== id) : [...prev, id]
      if (randomMixMode === 'custom') {
        setRandomSubjectWeights((w) => {
          if (exists) {
            const { [id]: _drop, ...rest } = w
            return rest
          }
          const suggested = Math.max(5, Math.min(40, Math.round(100 / Math.max(1, next.length))))
          return { ...w, [id]: w[id] || suggested }
        })
      }
      return next
    })
  }

  function switchRandomMixMode(nextMode: RandomMixMode) {
    setRandomMixMode(nextMode)
    if (nextMode === 'custom') {
      const targets =
        randomSubjectIds.length > 0
          ? randomSubjectIds
          : ['english', 'gk-gs', 'mathematics', 'computer-science']
      if (randomSubjectIds.length === 0) setRandomSubjectIds(targets)
      setRandomSubjectWeights((prev) => {
        const hasAll = targets.every((id) => (prev[id] || 0) > 0)
        if (hasAll) return prev
        return distributeEvenly(targets, randomCount || 100)
      })
    }
  }

  function setSubjectWeight(id: string, rawVal: number) {
    const clamped = Math.max(1, Math.min(200, Math.floor(Number.isFinite(rawVal) ? rawVal : 1)))
    setRandomSubjectWeights((prev) => ({ ...prev, [id]: clamped }))
  }

  function toggleMixExam(id: string) {
    setRandomMixExamIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function startRandomMixMock() {
    if (randomValidationError) return
    const targetCollection =
      randomPoolMode === 'single' ? activeRandomSingleExamId : 'subject-wise-practice'
    const selection: MockSelection = {}
    const qs = new URLSearchParams()

    qs.set('count', String(effectiveRandomCount))
    qs.set('minutes', String(effectiveRandomMinutes))
    qs.set('pos', String(activeMarkingScheme.pos))
    qs.set('neg', String(activeMarkingScheme.neg))
    if (randomIncludeReviewed) qs.set('mode', 'derived')

    if (randomPoolMode === 'multi' && randomMixExamIds.length > 0) {
      selection.collection_ids = randomMixExamIds
      qs.set('collections', randomMixExamIds.join(','))
    }

    if (randomMixMode === 'custom' && randomSubjectIds.length > 0) {
      const weights: Record<string, number> = {}
      for (const sid of randomSubjectIds) {
        const w = Math.max(1, Math.floor(randomSubjectWeights[sid] || 1))
        weights[sid] = w
      }
      selection.subject_weights = weights
      selection.subject_ids = [...randomSubjectIds]
      qs.set('weights', Object.entries(weights).map(([k, v]) => `${k}:${v}`).join(','))
      qs.set('subjects', randomSubjectIds.join(','))
    } else if (randomSubjectIds.length > 0) {
      selection.subject_ids = [...randomSubjectIds]
      qs.set('subjects', randomSubjectIds.join(','))
    }

    if (randomYearFilter) {
      const yr = Number(randomYearFilter)
      selection.year_from = yr
      qs.set('year_from', randomYearFilter)
    }

    const poolTitle =
      randomPoolMode === 'single'
        ? examCollections.find((e) => e.id === targetCollection)?.title || targetCollection.toUpperCase()
        : randomPoolMode === 'multi'
          ? `Multi-Exam Mix (${randomMixExamIds.length} exams)`
          : 'All MPSC Past Papers'
    const customTitle = `Random Past-Paper Mock · ${poolTitle}`
    qs.set('title', customTitle)

    navigate(`/exams/${encodeURIComponent(targetCollection)}/mock?${qs.toString()}`, {
      state: {
        title: customTitle,
        selection,
        count: effectiveRandomCount,
        minutes: effectiveRandomMinutes,
        marksCorrect: activeMarkingScheme.pos,
        marksWrong: activeMarkingScheme.neg,
      },
    })
  }

  function startFullPaperMock(paper?: CollectionPaper) {
    const target = mockExamId || 'udc'
    const qs = new URLSearchParams()
    if (paper) {
      const { count, useOfficial } = paperMockCount(paper)
      qs.set('paper', paper.id)
      qs.set('minutes', String(estimateFullPaperMinutes(count, paper.duration_minutes)))
      if (!useOfficial) qs.set('mode', 'derived')
    } else if (generatedFullPaper) {
      qs.set('count', String(generatedFullPaper.qCount))
      qs.set('minutes', String(generatedFullPaper.minutes))
      if (mockSection) qs.set('section', mockSection)
      if (negPreset !== '0') qs.set('neg', negPreset)
      if (!generatedFullPaper.useOfficial) qs.set('mode', 'derived')
    }
    navigate(`/exams/${encodeURIComponent(target)}/mock?${qs.toString()}`)
  }

  const visiblePapers = showAllPapers ? eligiblePapers : eligiblePapers.slice(0, 12)
  const mockSections = (examDetail?.section_list ?? []).filter((s) => (s.scorable || s.questions) >= 10)

  return (
    <div className="mx-auto max-w-[1380px] px-3 pb-20 pt-4 sm:px-5" data-screen="practice">
      {/* Consolidated Compact Studio Header + Integrated Mode Switch */}
      <header className="flex flex-col gap-3 rounded-2xl border border-hairline bg-card p-3.5 shadow-sm sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div className="min-w-0">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-muted">
              Study &amp; Timed Exam Studio
            </span>
            <h1 className="font-display text-xl font-bold leading-tight text-ink sm:text-2xl">
              {studioMode === 'mock' ? 'Timed Mock Studio' : 'Guided Practice Studio'}
            </h1>
          </div>

          <div
            className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper p-1"
            role="tablist"
            aria-label="Study mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={studioMode === 'practice'}
              onClick={() => switchStudioMode('practice')}
              className={
                'rounded-full px-3.5 py-1.5 text-xs font-bold transition ' +
                (studioMode === 'practice'
                  ? 'bg-ink text-paper shadow-sm'
                  : 'text-secondary hover:text-ink')
              }
            >
              Guided Practice
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioMode === 'mock'}
              onClick={() => switchStudioMode('mock')}
              className={
                'rounded-full px-3.5 py-1.5 text-xs font-bold transition ' +
                (studioMode === 'mock'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-secondary hover:text-ink')
              }
            >
              Timed Mock
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            to="/revise"
            className="inline-flex h-9 items-center rounded-full border border-indigo-500/35 bg-indigo-500/10 px-3.5 text-xs font-bold text-indigo-700 hover:border-indigo-500 dark:text-indigo-300"
          >
            ↻ Smart Review
          </Link>
          <Link
            to="/practice/build"
            className="inline-flex h-9 items-center rounded-full border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
          >
            Custom Builder
          </Link>
          <Link
            to="/tests"
            className="inline-flex h-9 items-center rounded-full border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
          >
            Shared Tests
          </Link>
        </div>
      </header>

      {activeMock && (
        <section className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-indigo-600 bg-card px-4 py-3 shadow-sm">
          <div>
            <p className="font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-indigo-700 dark:text-indigo-300">
              Timed Mock in progress
            </p>
            <p className="text-sm font-semibold text-ink">
              {activeMock.questions.length} questions · {Math.max(0, Math.ceil(activeMock.seconds_remaining / 60))} min remaining
            </p>
          </div>
          <Link
            to={mockResumePath(activeMock)}
            className="inline-flex h-9 items-center rounded-full bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700"
          >
            Resume Mock →
          </Link>
        </section>
      )}

      {catalogError && (
        <p role="alert" className="mt-3.5 rounded-lg border border-wrong bg-wrong-soft p-3 text-sm text-wrong-dark">
          {catalogError}
        </p>
      )}

      {studioMode === 'practice' ? (
        <form
          onSubmit={handleStartPractice}
          className="mt-4 space-y-4 rounded-2xl border border-hairline bg-card p-4 shadow-sm sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-hairline pb-3">
            <div className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper p-0.5" role="group" aria-label="Question format">
              <button
                type="button"
                aria-pressed={format === 'mcq'}
                onClick={() => setFormat('mcq')}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${format === 'mcq' ? 'bg-ink text-paper' : 'text-secondary hover:text-ink'}`}
              >
                ◉ MCQs
              </button>
              <button
                type="button"
                aria-pressed={format === 'written'}
                onClick={() => setFormat('written')}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${format === 'written' ? 'bg-ink text-paper' : 'text-secondary hover:text-ink'}`}
              >
                ✎ Written
              </button>
            </div>
            <Link to="/bank" className="text-xs font-bold text-link hover:underline">
              Full question bank →
            </Link>
          </div>

          <div className="space-y-3">
            {quickExams.length > 0 && (
              <div className="space-y-1.5">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                  Quick exam focus
                </span>
                <MasonryCheckboxFilter
                  label="Quick exam picks"
                  compact
                    options={[
                      { id: '', label: 'All exams' },
                      ...quickExams.map((ex) => ({ id: ex.id, label: mockExamChipLabel(ex) })),
                    ]}
                  selectedIds={[examId]}
                  onToggle={(id) => {
                    examInitializedRef.current = true
                    setExamId(id)
                  }}
                />
              </div>
            )}

            <div className="grid gap-2.5 sm:grid-cols-3">
              <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.05em] text-muted">
                Exam
                <select
                  aria-label="Exam"
                  value={examId}
                  onChange={(e) => {
                    examInitializedRef.current = true
                    setExamId(e.target.value)
                  }}
                  className="h-10 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-sm font-normal normal-case tracking-normal text-ink"
                >
                  <option value="">All exams</option>
                  {examCollections.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.05em] text-muted">
                Subject
                <select
                  aria-label="Subject"
                  value={subjectId}
                  onChange={(e) => {
                    setSubjectId(e.target.value)
                    setTopicId('')
                  }}
                  className="h-10 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-sm font-normal normal-case tracking-normal text-ink"
                >
                  <option value="">All subjects</option>
                  {subjects.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.05em] text-muted">
                {topicsForSubject.length > 0 ? 'Topic' : 'Keyword'}
                {topicsForSubject.length > 0 ? (
                  <select
                    aria-label="Topic"
                    value={topicId}
                    onChange={(e) => setTopicId(e.target.value)}
                    className="h-10 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-sm font-normal normal-case tracking-normal text-ink"
                  >
                    <option value="">All topics</option>
                    {topicsForSubject.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} ({t.count.toLocaleString('en-IN')})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="search"
                    aria-label="Search topic or text"
                    placeholder="Optional keyword…"
                    value={query}
                    maxLength={120}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-10 w-full rounded-xl border border-hairline bg-paper px-3 text-sm font-normal normal-case tracking-normal text-ink"
                  />
                )}
              </label>
            </div>

            {topicsForSubject.length > 0 && (
              <MasonryCheckboxFilter
                label="Quick topic filter"
                compact
                maxVisible={12}
                options={[
                  { id: '', label: 'All topics' },
                  ...topicsForSubject.map((t) => ({ id: t.id, label: t.label, count: t.count })),
                ]}
                selectedIds={[topicId]}
                onToggle={(id) => setTopicId(topicId === id ? '' : id)}
              />
            )}
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4 border-t border-hairline pt-3.5">
            <div className="flex flex-wrap items-center gap-4">
              {format === 'mcq' && (
                <div className="space-y-1">
                  <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                    Queue
                  </span>
                  <MasonryCheckboxFilter
                    label="Question queue"
                    compact
                    options={[
                      { id: 'unseen', label: 'Unattempted' },
                      { id: 'ever_wrong', label: 'Missed only' },
                      { id: 'all', label: 'All MCQs' },
                    ]}
                    selectedIds={[queue]}
                    onToggle={(id) => setQueue(id as PracticeQueue)}
                  />
                </div>
              )}

              <div className="space-y-1">
                <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                  Pace
                </span>
                <MasonryCheckboxFilter
                  label="Practice pace"
                  compact
                  options={[
                    { id: '50', label: '50 by 50' },
                    { id: '25', label: '25 by 25' },
                    { id: 'step', label: 'Step 1-by-1' },
                  ]}
                  selectedIds={[pace]}
                  onToggle={(id) => setPace(id as PracticePace)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loadingRun}
              className="inline-flex h-10 items-center rounded-full bg-ink px-6 text-sm font-bold text-paper transition hover:opacity-90 disabled:opacity-50"
            >
              {loadingRun
                ? 'Loading…'
                : format === 'written'
                  ? 'Browse written prompts →'
                  : pace === 'step'
                    ? 'Start Step-by-Step →'
                    : `Start ${pace}-Q Practice →`}
            </button>
          </div>
        </form>
      ) : (
        /* Timed Mock Studio: Random Subject-Mix Past-Paper Generator + Complete Past-Paper Mocks */
        <div className="mt-4 space-y-4">
          {/* Random Past-Paper Generator (Custom Subject Mix) */}
          <section
            id="random-paper-generator"
            ref={randomGeneratorRef}
            aria-label="Random Past-Paper Generator"
            className={
              'scroll-mt-24 rounded-2xl border bg-card p-4 shadow-sm sm:p-5 ' +
              (isRandomBuilderDeepLink
                ? 'border-indigo-500 ring-2 ring-indigo-500/25'
                : 'border-hairline')
            }
          >
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-hairline pb-3">
              <div>
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  Random Past-Paper Generator · Custom Subject Mix
                </span>
                <h2 className="font-display text-lg font-bold text-ink">
                  Build a Timed Mock from Real Past Papers
                </h2>
                <p className="mt-0.5 text-xs text-secondary">
                  Choose any exam pool, pick the exact subjects and per-subject question counts you want, and sit a timed paper.
                </p>
              </div>
              <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 font-mono text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                {effectiveRandomCount} Qs · {effectiveRandomMinutes}m · {activeMarkingScheme.short}
              </span>
            </div>

            <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.95fr)]">
              {/* Left: Pool & Subjects */}
              <div className="space-y-4">
                <div>
                  <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                    1 · Past-Paper Pool
                  </span>
                  <div className="mt-1.5 grid gap-1.5 sm:grid-cols-3" role="group" aria-label="Past-paper pool">
                    {(
                      [
                        ['all', 'All MPSC Past Papers', 'Full mixed bank'],
                        ['single', 'Selected Exam', 'One exam pool'],
                        ['multi', 'Mix Multiple Exams', 'Combine exams'],
                      ] as const
                    ).map(([id, label, sub]) => {
                      const active = randomPoolMode === id
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setRandomPoolMode(id)}
                          className={
                            'flex flex-col items-start rounded-xl border px-3 py-2 text-left transition ' +
                            (active
                              ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                              : 'border-hairline bg-paper text-ink hover:border-indigo-500/60')
                          }
                        >
                          <strong className="text-xs font-bold">{label}</strong>
                          <span className={`text-[10px] ${active ? 'text-white/85' : 'text-muted'}`}>
                            {sub}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  {/* Same-level exam pool shortcuts (MPSC level bands + future SSC slot) */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                      Same-level pools:
                    </span>
                    {SAME_LEVEL_POOL_PRESETS.map((preset) => {
                      const availableIds = examCollections.length
                        ? preset.ids.filter((id) => examCollections.some((c) => c.id === id))
                        : [...preset.ids]
                      if (availableIds.length === 0) return null
                      const isPicked =
                        randomPoolMode === 'multi' &&
                        availableIds.length === randomMixExamIds.length &&
                        availableIds.every((id) => randomMixExamIds.includes(id))
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.sub}
                          aria-pressed={isPicked}
                          onClick={() => {
                            setRandomPoolMode('multi')
                            setRandomMixExamIds(availableIds)
                          }}
                          className={
                            'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ' +
                            (isPicked
                              ? 'border-indigo-600 bg-indigo-600 text-white'
                              : 'border-hairline bg-paper text-ink hover:border-indigo-500/60')
                          }
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                    <span
                      className="rounded-full border border-dashed border-hairline bg-paper/60 px-2.5 py-1 text-[11px] font-medium text-muted"
                      title="SSC CGL, CHSL & MTS same-level pools stay isolated until the SSC question bank is enabled"
                    >
                      SSC same-level (CGL · CHSL · MTS · soon)
                    </span>
                  </div>

                  {randomPoolMode === 'single' && (
                    <select
                      aria-label="Exam pool for random mock"
                      value={activeRandomSingleExamId}
                      onChange={(e) => setRandomSingleExamId(e.target.value)}
                      className="mt-2.5 h-10 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-xs font-semibold text-ink"
                    >
                      {examCollections.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title} ({(ex.scorable || ex.questions).toLocaleString('en-IN')} Qs)
                        </option>
                      ))}
                    </select>
                  )}

                  {randomPoolMode === 'multi' && (
                    <div className="mt-2.5 space-y-1.5 rounded-xl border border-hairline bg-paper p-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-secondary">
                          Pick 2 or more Stage-1 exams to mix ({randomMixExamIds.length} selected)
                        </span>
                        {randomMixExamIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setRandomMixExamIds([])}
                            className="font-bold text-link hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(stage1Exams.length > 0
                          ? stage1Exams.map((ex) => ({ id: ex.id, label: mockExamChipLabel(ex) }))
                          : STAGE1_EXAM_SPECS
                        ).map((ex) => {
                          const checked = randomMixExamIds.includes(ex.id)
                          return (
                            <button
                              key={ex.id}
                              type="button"
                              aria-pressed={checked}
                              onClick={() => toggleMixExam(ex.id)}
                              className={
                                'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ' +
                                (checked
                                  ? 'border-indigo-600 bg-indigo-600 text-white'
                                  : 'border-hairline bg-card text-ink hover:border-indigo-500/60')
                              }
                            >
                              <span aria-hidden="true">{checked ? '✓' : '+'}</span>
                              <span>{ex.label}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                      2 · Subjects You Decide
                    </span>
                    <div
                      className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper p-0.5"
                      role="group"
                      aria-label="Subject weighting mode"
                    >
                      <button
                        type="button"
                        aria-pressed={randomMixMode === 'equal'}
                        onClick={() => switchRandomMixMode('equal')}
                        className={
                          'rounded-full px-2.5 py-1 text-[11px] font-bold transition ' +
                          (randomMixMode === 'equal'
                            ? 'bg-ink text-paper'
                            : 'text-secondary hover:text-ink')
                        }
                      >
                        Equal / Random Mix
                      </button>
                      <button
                        type="button"
                        aria-pressed={randomMixMode === 'custom'}
                        onClick={() => switchRandomMixMode('custom')}
                        className={
                          'rounded-full px-2.5 py-1 text-[11px] font-bold transition ' +
                          (randomMixMode === 'custom'
                            ? 'bg-ink text-paper'
                            : 'text-secondary hover:text-ink')
                        }
                      >
                        Custom Per-Subject Counts
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {CORE_RANDOM_SUBJECTS.map((subj) => {
                      const on = randomSubjectIds.includes(subj.id)
                      return (
                        <button
                          key={subj.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggleRandomSubject(subj.id)}
                          className={
                            'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ' +
                            (on
                              ? 'border-ink bg-ink text-paper shadow-sm'
                              : 'border-hairline bg-paper text-ink hover:border-ink')
                          }
                        >
                          <span aria-hidden="true">{on ? '✓' : '+'}</span>
                          <span>{subj.label}</span>
                        </button>
                      )
                    })}
                    {extraRandomSubjects.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={moreRandomSubjectsOpen}
                        onClick={() => setMoreRandomSubjectsOpen((v) => !v)}
                        className="inline-flex min-h-8 items-center rounded-full border border-dashed border-hairline bg-transparent px-3 py-1 text-xs font-bold text-link hover:border-ink"
                      >
                        {moreRandomSubjectsOpen
                          ? 'Hide extra subjects ▴'
                          : `+ ${extraRandomSubjects.length} more subjects ▾`}
                      </button>
                    )}
                    {randomSubjectIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRandomSubjectIds([])}
                        className="inline-flex min-h-8 items-center px-2 text-xs font-bold text-secondary hover:text-ink"
                      >
                        All subjects
                      </button>
                    )}
                  </div>

                  {moreRandomSubjectsOpen && extraRandomSubjects.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5 rounded-xl border border-hairline bg-paper p-2.5">
                      {extraRandomSubjects.map((subj) => {
                        const on = randomSubjectIds.includes(subj.id)
                        return (
                          <button
                            key={subj.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggleRandomSubject(subj.id)}
                            className={
                              'inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ' +
                              (on
                                ? 'border-ink bg-ink text-paper'
                                : 'border-hairline bg-card text-ink hover:border-ink')
                            }
                          >
                            <span aria-hidden="true">{on ? '✓' : '+'}</span>
                            <span>{subj.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {randomMixMode === 'custom' && randomSubjectIds.length > 0 && (
                    <div className="mt-2.5 space-y-2 rounded-xl border border-hairline bg-paper p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-ink">
                          Per-subject question split · Total: {customWeightTotal} Qs
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRandomSubjectWeights(
                              distributeEvenly(randomSubjectIds, randomCount || 100),
                            )
                          }
                          className="text-[11px] font-bold text-link hover:underline"
                        >
                          Split evenly
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {randomSubjectIds.map((sid) => {
                          const val = randomSubjectWeights[sid] || 10
                          return (
                            <div
                              key={sid}
                              className="flex items-center justify-between gap-2 rounded-lg border border-hairline bg-card px-2.5 py-1.5"
                            >
                              <span className="min-w-0 truncate text-xs font-semibold text-ink">
                                {randomSubjectLabelMap.get(sid) || sid}
                              </span>
                              <div className="inline-flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease ${randomSubjectLabelMap.get(sid) || sid} questions`}
                                  onClick={() => setSubjectWeight(sid, Math.max(1, val - 5))}
                                  className="h-7 w-7 rounded-md border border-hairline bg-paper text-xs font-bold text-ink hover:border-ink"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  max={200}
                                  aria-label={`${randomSubjectLabelMap.get(sid) || sid} question count`}
                                  value={val}
                                  onChange={(e) => setSubjectWeight(sid, Number(e.target.value))}
                                  className="h-7 w-14 rounded-md border border-hairline bg-paper px-1.5 text-center font-mono text-xs font-bold text-ink"
                                />
                                <button
                                  type="button"
                                  aria-label={`Increase ${randomSubjectLabelMap.get(sid) || sid} questions`}
                                  onClick={() => setSubjectWeight(sid, Math.min(200, val + 5))}
                                  className="h-7 w-7 rounded-md border border-hairline bg-paper text-xs font-bold text-ink hover:border-ink"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Questions, Timer, Marking & Launch */}
              <div className="flex flex-col justify-between gap-3.5 rounded-xl border border-hairline bg-paper p-3.5">
                <div className="space-y-3.5">
                  <div>
                    <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                      3 · Questions &amp; Timer
                    </span>
                    {randomMixMode === 'equal' ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {[25, 50, 100].map((n) => (
                          <button
                            key={n}
                            type="button"
                            aria-pressed={randomCount === n}
                            onClick={() => setRandomCount(n)}
                            className={
                              'h-8 rounded-lg border px-3 text-xs font-bold transition ' +
                              (randomCount === n
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-hairline bg-card text-ink hover:border-indigo-500/60')
                            }
                          >
                            {n} Qs
                          </button>
                        ))}
                        <label className="inline-flex items-center gap-1.5 text-xs text-secondary">
                          <span className="sr-only">Custom question count</span>
                          <input
                            type="number"
                            min={10}
                            max={200}
                            value={randomCount}
                            onChange={(e) =>
                              setRandomCount(Math.max(10, Math.min(200, Number(e.target.value) || 10)))
                            }
                            className="h-8 w-20 rounded-lg border border-hairline bg-card px-2 font-mono text-xs font-bold text-ink"
                          />
                          <span>(10–200)</span>
                        </label>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-xs font-semibold text-ink">
                        Auto-summed from your subjects:{' '}
                        <span className="font-mono text-indigo-700 dark:text-indigo-300">
                          {customWeightTotal} questions
                        </span>
                      </p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={randomTimerMode === 'auto'}
                        onClick={() => setRandomTimerMode('auto')}
                        className={
                          'h-8 rounded-lg border px-2.5 text-xs font-semibold transition ' +
                          (randomTimerMode === 'auto'
                            ? 'border-ink bg-ink text-paper'
                            : 'border-hairline bg-card text-secondary hover:text-ink')
                        }
                      >
                        Auto timer ({autoRandomMinutes}m)
                      </button>
                      <button
                        type="button"
                        aria-pressed={randomTimerMode === 'custom'}
                        onClick={() => {
                          setRandomTimerMode('custom')
                          setRandomCustomMinutes(autoRandomMinutes)
                        }}
                        className={
                          'h-8 rounded-lg border px-2.5 text-xs font-semibold transition ' +
                          (randomTimerMode === 'custom'
                            ? 'border-ink bg-ink text-paper'
                            : 'border-hairline bg-card text-secondary hover:text-ink')
                        }
                      >
                        Custom timer
                      </button>
                      {randomTimerMode === 'custom' && (
                        <label className="inline-flex items-center gap-1 text-xs text-secondary">
                          <span className="sr-only">Custom duration in minutes</span>
                          <input
                            type="number"
                            min={15}
                            max={180}
                            value={randomCustomMinutes}
                            onChange={(e) =>
                              setRandomCustomMinutes(
                                Math.max(15, Math.min(180, Number(e.target.value) || 15)),
                              )
                            }
                            className="h-8 w-16 rounded-lg border border-hairline bg-card px-2 font-mono text-xs font-bold text-ink"
                          />
                          <span>min</span>
                        </label>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                      4 · Marking Scheme
                    </span>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5" role="group" aria-label="Marking scheme">
                      {MARKING_SCHEMES.map((scheme) => {
                        const active = randomMarkingId === scheme.id
                        return (
                          <button
                            key={scheme.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setRandomMarkingId(scheme.id)}
                            className={
                              'flex flex-col items-center rounded-lg border px-2 py-1.5 text-center transition ' +
                              (active
                                ? 'border-ink bg-ink text-paper'
                                : 'border-hairline bg-card text-ink hover:border-ink')
                            }
                          >
                            <strong className="text-[11px] font-bold">{scheme.label}</strong>
                            <span className={`font-mono text-[10px] ${active ? 'text-paper/85' : 'text-muted'}`}>
                              {scheme.short}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                      Year Filter (Optional)
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Past paper year filter">
                      {(
                        [
                          ['', 'All years'],
                          ['2024', '2024–2026 only'],
                          ['2022', '2022–2026'],
                        ] as const
                      ).map(([val, label]) => {
                        const active = randomYearFilter === val
                        return (
                          <button
                            key={val || 'all'}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setRandomYearFilter(val)}
                            className={
                              'h-7 rounded-full border px-3 text-xs font-semibold transition ' +
                              (active
                                ? 'border-ink bg-ink text-paper'
                                : 'border-hairline bg-card text-secondary hover:text-ink')
                            }
                          >
                            {label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-secondary">
                    <input
                      type="checkbox"
                      checked={randomIncludeReviewed}
                      onChange={(e) => setRandomIncludeReviewed(e.target.checked)}
                      className="h-4 w-4 rounded border-hairline accent-indigo-600"
                    />
                    <span>Include reviewed practice keys for a larger pool</span>
                  </label>
                </div>

                <div className="space-y-2 border-t border-hairline pt-3">
                  {randomValidationError && (
                    <p role="alert" className="text-xs font-semibold text-wrong-dark">
                      {randomValidationError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(randomValidationError)}
                    onClick={startRandomMixMock}
                    className="inline-flex h-11 w-full items-center justify-center rounded-full bg-indigo-600 px-5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-45"
                  >
                    Start Random Timed Mock ({effectiveRandomCount} Qs · {effectiveRandomMinutes}m) →
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Consolidated 2-Column Timed Mock Studio */}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)]">
          {/* Left Sticky Column: Instant Timed Mock Builder */}
          <aside className="space-y-4 rounded-2xl border border-hairline bg-card p-4 shadow-sm lg:sticky lg:top-20">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  1 · Instant Exam Mock
                </span>
                {examDetail && (
                  <span className="font-mono text-[11px] font-semibold text-muted">
                    {(examDetail.scorable || 0).toLocaleString('en-IN')} scorable
                  </span>
                )}
              </div>

              {quickExams.length > 0 && (
                <div className="mt-2">
                  <MasonryCheckboxFilter
                    label="Quick exam picks for mock"
                    compact
                    options={quickExams.map((ex) => ({ id: ex.id, label: mockExamChipLabel(ex) }))}
                    selectedIds={mockExamId ? [mockExamId] : []}
                    onToggle={(id) => selectMockExam(id)}
                  />
                </div>
              )}

              <select
                aria-label="Exam for timed mock"
                value={mockExamId}
                onChange={(e) => selectMockExam(e.target.value)}
                className="mt-2.5 h-10 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-xs font-semibold text-ink"
              >
                {examCollections.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} ({(ex.scorable || ex.questions).toLocaleString('en-IN')} Qs)
                  </option>
                ))}
              </select>
            </div>

            {mockSections.length > 1 && (
              <div>
                <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                  Section / Paper Track
                </span>
                <div className="mt-1.5">
                  <MasonryCheckboxFilter
                    label="Filter mock by section"
                    compact
                    options={[
                      { id: '', label: 'Full exam mix' },
                      ...mockSections.map((s) => ({
                        id: s.path,
                        label: s.title,
                        count: s.scorable || s.questions,
                      })),
                    ]}
                    selectedIds={[mockSection]}
                    onToggle={(id) => setMockSection(id)}
                  />
                </div>
              </div>
            )}

            <div>
              <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                2 · Length &amp; Timer
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5" role="group" aria-label="Mock length preset">
                {MOCK_PRESETS.map((pr) => {
                  const active = mockPreset === pr.id
                  return (
                    <button
                      key={pr.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMockPreset(pr.id)}
                      className={
                        'flex flex-col items-center rounded-xl border px-2 py-2 text-center transition ' +
                        (active
                          ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                          : 'border-hairline bg-paper text-ink hover:border-indigo-500/60')
                      }
                    >
                      <strong className="text-xs font-bold">{pr.label}</strong>
                      <span className={`text-[10px] ${active ? 'text-white/85' : 'text-muted'}`}>
                        {pr.sub}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                3 · Negative Marking
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5" role="group" aria-label="Negative marking">
                {(
                  [
                    ['0', 'None (0)'],
                    ['0.25', '−0.25'],
                    ['0.33', '−0.33'],
                  ] as const
                ).map(([val, label]) => {
                  const active = negPreset === val
                  return (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setNegPreset(val)}
                      className={
                        'h-8 rounded-lg border text-xs font-semibold transition ' +
                        (active
                          ? 'border-ink bg-ink text-paper'
                          : 'border-hairline bg-paper text-secondary hover:text-ink')
                      }
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>

            {generatedFullPaper && examDetail ? (
              <div className="space-y-2.5 border-t border-hairline pt-3">
                <div className="rounded-xl border border-hairline bg-paper px-3 py-2 text-xs">
                  <div className="font-bold text-ink">{examDetail.title}</div>
                  <div className="mt-0.5 text-secondary">
                    <strong>{generatedFullPaper.qCount} MCQs</strong> ·{' '}
                    <strong>{generatedFullPaper.minutes} min</strong> ·{' '}
                    {negPreset === '0' ? 'No negative' : `−${negPreset} wrong`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => startFullPaperMock()}
                  className="inline-flex h-11 w-full items-center justify-center rounded-full bg-indigo-600 px-5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  Start Timed Mock ({generatedFullPaper.qCount} Qs · {generatedFullPaper.minutes}m) →
                </button>
              </div>
            ) : (
              <p className="border-t border-hairline pt-3 text-xs text-secondary">
                {loadingPapers
                  ? 'Checking scorable MCQ pool…'
                  : 'Select an exam with at least 10 scorable MCQs to launch a timed mock.'}
              </p>
            )}

            <p className="text-[11px] leading-snug text-muted">
              Server countdown · question palette · answers scored on submit · 1 free mock/month (Pro unlimited).
            </p>
          </aside>

          {/* Right Main Column: Complete Past-Paper Booklets */}
          <section className="min-w-0 space-y-3 rounded-2xl border border-hairline bg-card p-4 shadow-sm sm:p-5">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                  Complete Past-Paper Booklets
                </span>
                <h2 className="font-display text-lg font-bold text-ink">
                  {examDetail ? `${examDetail.title} Past Papers` : 'Original Past Papers'}
                  {!loadingPapers && (
                    <span className="ml-2 font-mono text-xs font-semibold text-muted">
                      ({eligiblePapers.length})
                    </span>
                  )}
                </h2>
              </div>

              <input
                type="search"
                aria-label="Filter past papers"
                placeholder="Search paper or year…"
                value={paperFilter}
                onChange={(e) => setPaperFilter(e.target.value)}
                className="h-9 w-full rounded-xl border border-hairline bg-paper px-3 text-xs text-ink sm:w-56"
              />
            </div>

            {availablePaperYears.length > 1 && (
              <MasonryCheckboxFilter
                label="Filter past papers by year"
                compact
                options={availablePaperYears.map((y) => ({ id: String(y), label: String(y) }))}
                selectedIds={paperYear ? [paperYear] : []}
                onToggle={(y) => setPaperYear(paperYear === y ? '' : y)}
              />
            )}

            {loadingPapers ? (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 animate-pulse rounded-xl bg-paper" />
                ))}
              </div>
            ) : eligiblePapers.length === 0 ? (
              <div className="rounded-xl border border-hairline bg-paper p-5 text-center text-xs text-secondary">
                No past papers matched this filter. Clear the year/search or launch an Instant Exam Mock on the left.
              </div>
            ) : (
              <>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {visiblePapers.map((p) => {
                    const id = paperIdentity(p)
                    const { count, useOfficial, keyLabel } = paperMockCount(p)
                    const mins = estimateFullPaperMinutes(count, p.duration_minutes)
                    return (
                      <article
                        key={p.id}
                        className="flex flex-col justify-between gap-2.5 rounded-xl border border-hairline bg-paper p-3.5 transition hover:border-indigo-500/60"
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                                {p.year || 'Paper'}
                              </span>
                              <span
                                className={
                                  'rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ' +
                                  (useOfficial
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-500/10 text-amber-800 dark:text-amber-300')
                                }
                              >
                                {keyLabel}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-muted">
                              {count} Qs{p.questions > count ? ` / ${p.questions}` : ''} · {mins}m
                            </span>
                          </div>
                          <h3 className="mt-1.5 line-clamp-2 font-display text-sm font-bold leading-snug text-ink">
                            {id.title}
                          </h3>
                          {p.descriptive > 0 && (
                            <p className="mt-0.5 text-[11px] text-muted">
                              {p.descriptive} written prompts excluded from auto-scoring
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => startFullPaperMock(p)}
                          className="inline-flex h-9 items-center justify-center rounded-full bg-ink px-3.5 text-xs font-bold text-paper transition hover:bg-indigo-600"
                        >
                          Sit Complete Paper ({count} Qs) →
                        </button>
                      </article>
                    )
                  })}
                </div>

                {eligiblePapers.length > 12 && (
                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllPapers((v) => !v)}
                      className="h-8 rounded-full border border-hairline bg-paper px-4 text-xs font-semibold text-secondary hover:border-ink hover:text-ink"
                    >
                      {showAllPapers
                        ? 'Show fewer papers'
                        : `Show all ${eligiblePapers.length} past papers`}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
          </div>
        </div>
      )}

      {runError && (
        <div role="alert" className="mt-5 rounded-xl border border-wrong bg-wrong-soft p-4 text-sm text-wrong-dark">
          {runError}
        </div>
      )}

      {studioMode === 'practice' && running && !loadingRun && (() => {
        const answeredInBatch = Object.keys(batchOutcomes).length
        const rightInBatch = Object.values(batchOutcomes).filter(Boolean).length
        const accPct = answeredInBatch > 0 ? Math.round((rightInBatch / answeredInBatch) * 100) : null
        const progressPct = items.length > 0 ? Math.round((answeredInBatch / items.length) * 100) : 0
        const activeBatchSize = runConfig?.batchSize || 50
        const activeQueue = runConfig?.queue || queue
        const hasMoreBatches =
          totalAvailable !== null &&
          (batchOffset + items.length < totalAvailable ||
            (activeQueue === 'unseen' && answeredInBatch > 0 && totalAvailable > answeredInBatch))
        const queueLabel =
          activeQueue === 'unseen' ? 'unattempted' : activeQueue === 'ever_wrong' ? 'missed' : 'matching'
        const currentStepQ = items[Math.min(stepIndex, Math.max(0, items.length - 1))]

        return (
          <section ref={runSectionRef} className="mt-8 scroll-mt-24" aria-label="Practice questions">
            <div className="mb-4 rounded-[18px] border border-hairline bg-card p-4 shadow-[var(--ism-card-shadow)]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-ink">
                    {format === 'written'
                      ? `Written prompts · Batch ${batchNumber}`
                      : `Batch ${batchNumber} · ${items.length} questions`}
                    {totalAvailable !== null ? ` (${totalAvailable.toLocaleString('en-IN')} ${queueLabel})` : ''}
                  </h2>
                  {format === 'mcq' && (
                    <p className="mt-0.5 text-xs font-medium text-secondary">
                      {answeredInBatch} / {items.length} answered
                      {answeredInBatch > 0 ? ` · ${rightInBatch} right (${accPct}%)` : ' · tap any option for instant feedback'}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {format === 'mcq' && items.length > 1 && (
                    <div className="finna-segments" role="group" aria-label="Practice view mode">
                      <button
                        type="button"
                        aria-pressed={pace !== 'step'}
                        onClick={() => setPace(activeBatchSize === 25 ? '25' : '50')}
                      >
                        List ({activeBatchSize})
                      </button>
                      <button
                        type="button"
                        aria-pressed={pace === 'step'}
                        onClick={() => setPace('step')}
                      >
                        Step 1-by-1
                      </button>
                    </div>
                  )}
                  {format === 'mcq' && <AnswerLayoutControl compact />}
                </div>
              </div>
              {format === 'mcq' && items.length > 0 && (
                <div
                  className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-paper"
                  role="progressbar"
                  aria-label="Current batch progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPct}
                >
                  <div
                    className="h-full rounded-full bg-ink transition-[width] duration-200"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
            </div>

            {!items.length ? (
              <div className="rounded-xl border border-hairline bg-card p-6 text-center">
                <h3 className="text-lg font-bold text-ink">
                  {activeQueue === 'unseen' ? 'All caught up in this filter!' : 'No matching questions'}
                </h3>
                <p className="mt-2 text-sm text-secondary">
                  {activeQueue === 'unseen'
                    ? 'You have already attempted every matching MCQ here. Revise your missed questions or practice the full pool.'
                    : 'Try clearing a subject, topic, or keyword filter, or switch to all exams.'}
                </p>
                {activeQueue === 'unseen' && format === 'mcq' && (
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setQueue('ever_wrong')
                        void launchUntimedRun(examId, subjectId, topicId, format, 'ever_wrong', pace)
                      }}
                      className="finna-btn min-h-11 px-5 text-sm"
                    >
                      Revise missed only
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQueue('all')
                        void launchUntimedRun(examId, subjectId, topicId, format, 'all', pace)
                      }}
                      className="inline-flex min-h-11 items-center rounded-pill border border-hairline bg-paper px-5 text-sm font-semibold text-ink"
                    >
                      Practice all MCQs
                    </button>
                  </div>
                )}
              </div>
            ) : pace === 'step' && currentStepQ ? (
              <div className="space-y-4">
                <div key={currentStepQ.id} className="finna-bank-row">
                  <button
                    type="button"
                    className="finna-bank-check"
                    aria-pressed={tray.has(currentStepQ.id)}
                    aria-label={tray.has(currentStepQ.id) ? 'Remove from test tray' : 'Add to test tray'}
                    onClick={() => tray.toggle(currentStepQ.id)}
                  >
                    {tray.has(currentStepQ.id) ? '✓' : ''}
                  </button>
                  <QuestionCard
                    key={currentStepQ.id}
                    q={currentStepQ}
                    num={stepIndex + 1}
                    onAnswered={(res) => {
                      setBatchOutcomes((old) => ({ ...old, [currentStepQ.id]: Boolean(res?.correct) }))
                    }}
                    onNext={() => {
                      if (stepIndex + 1 < items.length) setStepIndex((i) => i + 1)
                      else if (hasMoreBatches) handleNextBatch()
                    }}
                  />
                </div>
                <nav
                  aria-label="Step-by-step practice navigation"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-card px-4 py-3 shadow-[var(--ism-card-shadow)]"
                >
                  <button
                    type="button"
                    disabled={stepIndex <= 0 && batchOffset <= 0}
                    onClick={() => {
                      if (stepIndex > 0) setStepIndex((i) => i - 1)
                      else handlePrevBatch()
                    }}
                    className="inline-flex min-h-11 items-center rounded-pill border border-hairline bg-paper px-4 text-sm font-semibold text-ink disabled:opacity-40"
                  >
                    ← Previous
                  </button>
                  <span className="font-mono text-xs font-bold text-secondary">
                    Q{stepIndex + 1} of {items.length} · Batch {batchNumber}
                  </span>
                  {stepIndex + 1 < items.length ? (
                    <button
                      type="button"
                      onClick={() => setStepIndex((i) => i + 1)}
                      className="finna-btn min-h-11 px-5 text-sm"
                    >
                      {currentStepQ.id in batchOutcomes ? 'Next question →' : 'Skip →'}
                    </button>
                  ) : hasMoreBatches ? (
                    <button
                      type="button"
                      onClick={handleNextBatch}
                      className="finna-btn min-h-11 px-5 text-sm"
                    >
                      Load Next {activeBatchSize} →
                    </button>
                  ) : (
                    <span className="text-xs font-semibold text-secondary">End of pool</span>
                  )}
                </nav>
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {items.map((q) => (
                    <div key={q.id} className="finna-bank-row">
                      <button
                        type="button"
                        className="finna-bank-check"
                        aria-pressed={tray.has(q.id)}
                        aria-label={tray.has(q.id) ? 'Remove from test tray' : 'Add to test tray'}
                        onClick={() => tray.toggle(q.id)}
                      >
                        {tray.has(q.id) ? '✓' : ''}
                      </button>
                      <QuestionCard
                        q={q}
                        onAnswered={(res) => {
                          setBatchOutcomes((old) => ({ ...old, [q.id]: Boolean(res?.correct) }))
                        }}
                      />
                    </div>
                  ))}
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-card p-4 shadow-[var(--ism-card-shadow)]">
                  <div>
                    <strong className="block text-sm text-ink">
                      Batch {batchNumber} · {answeredInBatch} / {items.length} answered
                      {answeredInBatch > 0 ? ` · ${rightInBatch} right (${accPct}%)` : ''}
                    </strong>
                    <span className="text-xs text-secondary">
                      {activeQueue === 'unseen'
                        ? 'Answered questions leave your Unattempted queue automatically when you load the next batch.'
                        : 'Move to the next batch to keep working through the filtered pool.'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {batchOffset > 0 && (
                      <button
                        type="button"
                        onClick={handlePrevBatch}
                        className="inline-flex min-h-11 items-center rounded-pill border border-hairline bg-paper px-4 text-sm font-semibold text-ink"
                      >
                        ← Previous {activeBatchSize}
                      </button>
                    )}
                    {hasMoreBatches && (
                      <button
                        type="button"
                        onClick={handleNextBatch}
                        className="finna-btn min-h-11 px-5 text-sm"
                      >
                        Next {activeBatchSize} questions →
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </section>
        )
      })()}
    </div>
  )
}
