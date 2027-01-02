import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import QuestionCard from '../components/QuestionCard'
import ConceptLearnCard from '../components/ConceptLearnCard'
import { getConceptCard } from '../data/conceptCards'
import {
  getAccountSession,
  getQuestionFacets,
  listExamScopeFamilies,
  listQuestions,
  submitAnswer,
  type CollectionSection,
  type ExamFamilyStat,
  type Question,
  type QuestionFacets,
} from '../lib/api'
import { reviewRequest } from '../lib/review'
import {
  readQuestionOrder,
  readStudyStatus,
  type QuestionOrder,
  type StudyStatus,
} from '../lib/questionBrowse'
import { learningSubjectTitle } from '../lib/groupBStudy'
import { buildRailSubjects, type RailSubjectGroup } from '../lib/examTracks'
import { examFamily, type ResolvedSection } from '../lib/examModule'
import {
  buildModuleBookmarkKey,
  clearCollectionBookmarks,
  clearModuleBookmark,
  readModuleBookmark,
  saveModuleBookmark,
} from '../lib/moduleBookmark'
import {
  SET_SIZE,
  adoptDeckSeed,
  clearAllSessionAnswers,
  clearSessionAnswer,
  clearSessionAnswersForIds,
  clearSessionScore,
  getOrCreateDeckSeed,
  readSessionAnswer,
  readSessionScore,
  recordSessionScore,
  rotateDeckSeed,
  saveSessionAnswer,
} from '../lib/studyDeck'

/** Exam module → Practice (design_handoff_finna_redesign → Finna Exam Module
 *  v2): student-friendly search & study toolbar, 1-click syllabus topic rail
 *  (for exams with structured syllabus units), persistent Study Deck with pure
 *  endless scroll & auto-resume, Scroll List / One-by-one Focus modes, and
 *  clean URLs. */

const PAGE = SET_SIZE
const MODE_KEY = 'finna_practice_mode_v1'
const STATUS: [StudyStatus, string][] = [
  ['all', 'All'],
  ['unseen', 'Not tried'],
  ['wrong', 'Missed'],
  ['answered', 'Tried'],
]
const KEYS: ['official' | 'verified' | 'needs-review', string, string][] = [
  ['official', 'Official key', 'From MPSC key'],
  ['verified', 'Verified', 'Checked by reviewers'],
  ['needs-review', 'Suggested', 'Under review'],
]

function readStudyMode(): 'list' | 'focus' {
  try {
    return localStorage.getItem(MODE_KEY) === 'focus' ? 'focus' : 'list'
  } catch {
    return 'list'
  }
}

function matchesSyllabusUnit(
  unit: ResolvedSection,
  section: string,
  selectedSubjects: string[],
  selectedTopics: string[],
): boolean {
  if (unit.sectionPath && section !== unit.sectionPath) return false
  if (unit.topicIds && unit.topicIds.length > 0) {
    if (selectedTopics.length > 0) {
      return selectedTopics.every((tid) => unit.topicIds!.includes(tid))
    }
    if (unit.subjectId && !unit.subjectIds?.length && unit.subjectId !== 'gk-gs' && unit.subjectId !== 'reasoning-and-aptitude') {
      return selectedSubjects.length === 1 && selectedSubjects[0] === unit.subjectId
    }
    return false
  }
  if (unit.subjectId) {
    return selectedSubjects.length === 1 && selectedSubjects[0] === unit.subjectId
  }
  return false
}

function parseCsv(url: URLSearchParams, multiKey: string, singleKey?: string): string[] {
  const raw = url.get(multiKey)
  if (raw) return Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)))
  if (singleKey) {
    const single = url.get(singleKey)?.trim()
    if (single) return [single]
  }
  return []
}

function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

export default function ExamPractice({
  collectionId,
  sections,
  title,
  hasWritten = true,
  writingTotal = 0,
  onOpenWritingTab,
  syllabusSections,
  forcedSectionPaths,
  shelfId,
  lockedSubjectId,
  lockedCollectionIds,
  lockedTopicIds,
  defaultOrder = 'mixed',
  hideTopicRail = false,
}: {
  collectionId: string
  sections: CollectionSection[]
  title: string
  hasWritten?: boolean
  writingTotal?: number
  onOpenWritingTab?: () => void
  syllabusSections?: ResolvedSection[]
  forcedSectionPaths?: string[]
  /** When set, scopes Practice to a curated /library/topics/:shelfId shelf across all MPSC exams. */
  shelfId?: string
  /** When set, scopes Practice to one bank subject across all MPSC exams (/library/subjects/:id). */
  lockedSubjectId?: string
  /** Optional exam collection scope when practising a syllabus-tracked library subject. */
  lockedCollectionIds?: string[]
  /** Optional default topic scope when practising a syllabus-tracked library subject. */
  lockedTopicIds?: string[]
  /** Initial sort order when no `?order=` parameter is in the URL. */
  defaultOrder?: QuestionOrder
  /** Suppresses the generic Subject/Topic/Syllabus rail section when a custom hub handles scoping. */
  hideTopicRail?: boolean
}) {
  const [url, setURL] = useSearchParams()
  const isLibraryScope = Boolean(shelfId || lockedSubjectId)
  const lockedCollectionsKey = (lockedCollectionIds || []).join(',')
  const lockedTopicsKey = (lockedTopicIds || []).join(',')
  const family = useMemo(
    () => (isLibraryScope || Boolean(lockedTopicsKey) ? null : examFamily(collectionId)),
    [collectionId, isLibraryScope, lockedTopicsKey],
  )
  const includeFamily = Boolean(family) && url.get('scope') !== 'post'
  const q = url.get('q') || ''
  const paperId = url.get('paper_id') || ''
  const rawSection = url.get('section') || ''
  const section =
    rawSection && forcedSectionPaths?.length && !forcedSectionPaths.includes(rawSection)
      ? ''
      : rawSection
  const forcedSectionsKey = (forcedSectionPaths || []).join(',')
  const selectedSubjects = useMemo(() => parseCsv(url, 'secs', 'subject_id'), [url])
  const selectedTopics = useMemo(() => parseCsv(url, 'topics', 'topic_id'), [url])
  const selectedSubtopics = useMemo(() => parseCsv(url, 'subtopics', 'subtopic_id'), [url])
  const selectedSubtopic = selectedSubtopics.length === 1 ? selectedSubtopics[0] : ''
  const selectedYears = useMemo(
    () =>
      parseCsv(url, 'years', 'year')
        .filter((y) => /^\d{4}$/.test(y))
        .map(Number),
    [url],
  )
  const written = hasWritten && url.get('answer_status') === 'written'
  const rawWrittenKind = url.get('written_kind') || ''
  const writtenKind: 'objective' | 'structured' | 'composition' | undefined =
    written && (rawWrittenKind === 'objective' || rawWrittenKind === 'structured' || rawWrittenKind === 'composition')
      ? rawWrittenKind
      : undefined
  const selectedKeys = useMemo(
    () =>
      written
        ? []
        : parseCsv(url, 'keys', 'answer_status').filter(
            (k): k is 'official' | 'verified' | 'needs-review' =>
              k === 'official' || k === 'verified' || k === 'needs-review',
          ),
    [url, written],
  )
  const repeatsOnly = url.get('repeat') === '1'
  const caUpdatedOnly = url.get('ca_updated') === '1'
  const pool: 'all' | 'practice' =
    written || url.get('pool') === 'all' || selectedKeys.length > 0 ? 'all' : 'practice'
  const kind = written ? 'written' : url.get('pool') === 'all' ? 'all' : 'mcq'
  const status: StudyStatus = url.get('status') ? readStudyStatus(url.get('status')) : 'all'
  const order = readQuestionOrder(url.get('order'), defaultOrder)
  const urlSeed = url.get('seed') || ''
  const [localSeed, setLocalSeed] = useState<string>(() =>
    urlSeed ? adoptDeckSeed(collectionId, urlSeed) : getOrCreateDeckSeed(collectionId),
  )
  const seed = urlSeed || localSeed
  const hasExplicitOffset = url.has('offset')
  const offset = Math.max(0, Math.min(100000, Number(url.get('offset')) || 0))
  const isSscCollection = collectionId.startsWith('ssc-')
  const examFamilyFilter = isSscCollection ? (url.get('exam_family') || '').trim() : ''

  const [search, setSearch] = useState(q)
  const [sscFamilies, setSscFamilies] = useState<ExamFamilyStat[]>([])
  const [facets, setFacets] = useState<QuestionFacets | null>(null)
  const [page, setPage] = useState<{ items: Question[]; total: number } | null>(null)
  const [exhausted, setExhausted] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [jumpInput, setJumpInput] = useState('')
  const [shuffleNotice, setShuffleNotice] = useState(false)
  const [answerResetTick, setAnswerResetTick] = useState(0)
  const [answersHiddenNotice, setAnswersHiddenNotice] = useState(false)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [resumedAt, setResumedAt] = useState<{ num: number; questionId: string } | null>(null)
  const [answered, setAnswered] = useState(() => readSessionScore(collectionId))
  const [account, setAccount] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [studyMode, setStudyMode] = useState<'list' | 'focus'>(readStudyMode)
  const [focusIdx, setFocusIdx] = useState(0)
  const advancedCount = selectedYears.length + selectedKeys.length + (repeatsOnly ? 1 : 0)
  const [moreOpen, setMoreOpen] = useState(() => advancedCount > 0)
  const [conceptsExpanded, setConceptsExpanded] = useState(false)
  const [otherSubjectsOpen, setOtherSubjectsOpen] = useState(false)
  const top = useRef<HTMLDivElement>(null)
  const itemsHostRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const fetchGen = useRef(0)
  const loadingMoreRef = useRef(false)
  const restoredScopeRef = useRef('')
  const scrolledResumeRef = useRef('')

  const changeStudyMode = (mode: 'list' | 'focus') => {
    setStudyMode(mode)
    setFocusIdx(0)
    try {
      localStorage.setItem(MODE_KEY, mode)
    } catch {
      /* session-only */
    }
  }

  const reshuffle = () => {
    const nextSeed = rotateDeckSeed(collectionId)
    clearCollectionBookmarks(collectionId)
    setResumedAt(null)
    setLocalSeed(nextSeed)
    setFocusIdx(0)
    setShuffleNotice(true)
    set({ order: 'mixed', seed: '' })
  }

  useEffect(() => {
    if (!shuffleNotice) return
    const t = window.setTimeout(() => setShuffleNotice(false), 3200)
    return () => window.clearTimeout(t)
  }, [shuffleNotice])

  useEffect(() => {
    if (!isSscCollection) {
      setSscFamilies([])
      return
    }
    let live = true
    listExamScopeFamilies('ssc')
      .then((res) => {
        if (live) setSscFamilies(res.items || [])
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [isSscCollection])

  useEffect(() => {
    if (!answersHiddenNotice) return
    const t = window.setTimeout(() => setAnswersHiddenNotice(false), 4000)
    return () => window.clearTimeout(t)
  }, [answersHiddenNotice])

  const handleHideAllAnswers = () => {
    if (page?.items.length) {
      clearSessionAnswersForIds(page.items.map((item) => item.id))
    }
    clearAllSessionAnswers()
    clearSessionScore(collectionId)
    setAnswered({ right: 0, n: 0 })
    setAnswerResetTick((t) => t + 1)
    setAnswersHiddenNotice(true)
  }

  // Keep localSeed and session score synced when navigating between collections.
  useEffect(() => {
    setAnswered(readSessionScore(collectionId))
    setLocalSeed(urlSeed ? adoptDeckSeed(collectionId, urlSeed) : getOrCreateDeckSeed(collectionId))
  }, [collectionId]) // eslint-disable-line react-hooks/exhaustive-deps

  function set(change: Record<string, string>, keepOffset = false) {
    setURL(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(change)) {
          if (v) next.set(k, v)
          else next.delete(k)
        }
        if (!keepOffset) next.delete('offset')
        return next
      },
      { replace: true },
    )
  }

  useEffect(() => {
    setSearch(q)
  }, [q])
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (search !== q && search.trim().length !== 1) set({ q: search.trim() })
    }, 300)
    return () => window.clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (urlSeed && urlSeed !== localSeed) {
      setLocalSeed(adoptDeckSeed(collectionId, urlSeed))
    }
  }, [urlSeed, collectionId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setFocusIdx(0)
  }, [collectionId, section, forcedSectionsKey, lockedCollectionsKey, lockedTopicsKey, selectedSubjects, selectedTopics, selectedSubtopics, selectedYears, selectedKeys, repeatsOnly, caUpdatedOnly, status, q, order, seed])
  useEffect(() => {
    getAccountSession()
      .then((s) => setAccount(s.authenticated))
      .catch(() => {})
  }, [])

  const subjectsKey = selectedSubjects.join(',')
  const topicsKey = selectedTopics.join(',')
  const subtopicsKey = selectedSubtopics.join(',')
  const yearsKey = selectedYears.join(',')
  const keysKey = selectedKeys.join(',')

  const isBookmarkableView =
    status === 'all' &&
    !q &&
    selectedYears.length === 0 &&
    selectedKeys.length === 0 &&
    !repeatsOnly &&
    !caUpdatedOnly

  const bookmarkKey = useMemo(
    () =>
      buildModuleBookmarkKey({
        collectionId,
        includeFamily,
        section: section || forcedSectionsKey,
        subjects: selectedSubjects,
        topics: selectedTopics.length > 0 ? selectedTopics : lockedTopicIds,
        subtopic: subtopicsKey,
        order,
        kind,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collectionId, includeFamily, section, forcedSectionsKey, subjectsKey, topicsKey, lockedTopicsKey, subtopicsKey, order, kind],
  )

  // Auto-restore the hidden per-module bookmark in stable `All` mode when no explicit offset is in URL.
  useEffect(() => {
    if (!isBookmarkableView) {
      setResumedAt(null)
      return
    }
    if (hasExplicitOffset) return
    if (restoredScopeRef.current === bookmarkKey) return
    restoredScopeRef.current = bookmarkKey
    const bm = readModuleBookmark(bookmarkKey)
    const seedMatches = !bm?.seed || order !== 'mixed' || bm.seed === seed
    if (bm && bm.index > 0 && seedMatches) {
      // In Focus mode land directly on the exact question; in List mode show 1 card of context above.
      const targetOffset = studyMode === 'focus' ? bm.index : Math.max(0, bm.index - 1)
      setResumedAt({ num: bm.index + 1, questionId: bm.questionId })
      scrolledResumeRef.current = ''
      set({ offset: String(targetOffset) }, true)
    } else {
      setResumedAt(null)
    }
  }, [isBookmarkableView, hasExplicitOffset, bookmarkKey, order, seed, studyMode]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true
    getQuestionFacets(
      shelfId
        ? { shelf_id: shelfId, pool }
        : lockedSubjectId
          ? {
              subject_id: lockedSubjectId,
              collection_ids: lockedCollectionIds?.length ? lockedCollectionIds : undefined,
              pool,
            }
          : {
              collection_id: includeFamily && family ? undefined : collectionId,
              collection_ids: includeFamily && family ? family.sharedPoolIds : undefined,
              section_path: section || undefined,
              section_paths: !section && forcedSectionPaths?.length ? forcedSectionPaths : undefined,
              pool,
            },
    )
      .then((f) => live && setFacets(f))
      .catch(() => {})
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId, shelfId, lockedSubjectId, lockedCollectionsKey, includeFamily, section, forcedSectionsKey, pool])

  const buildQueryParams = useCallback(
    (reqOffset: number) => ({
      collection_id: isLibraryScope || (includeFamily && family) ? undefined : collectionId,
      collection_ids: isLibraryScope
        ? lockedCollectionIds?.length
          ? lockedCollectionIds
          : undefined
        : includeFamily && family
          ? family.sharedPoolIds
          : undefined,
      paper_id: paperId || undefined,
      exam_family: examFamilyFilter || undefined,
      shelf_id: shelfId || undefined,
      section_path: isLibraryScope ? undefined : section || undefined,
      section_paths: isLibraryScope ? undefined : !section && forcedSectionPaths?.length ? forcedSectionPaths : undefined,
      subject_id:
        selectedSubjects.length === 1
          ? selectedSubjects[0]
          : selectedSubjects.length === 0 && lockedSubjectId
            ? lockedSubjectId
            : undefined,
      subject_ids: selectedSubjects.length > 1 ? selectedSubjects : undefined,
      topic_id: selectedTopics.length === 1 ? selectedTopics[0] : undefined,
      topic_ids:
        selectedTopics.length > 1
          ? selectedTopics
          : selectedTopics.length === 0 && lockedTopicIds?.length
            ? lockedTopicIds
            : undefined,
      subtopic_id: selectedSubtopics.length === 1 ? selectedSubtopics[0] : undefined,
      subtopic_ids: selectedSubtopics.length > 1 ? selectedSubtopics : undefined,
      year_from: selectedYears.length === 1 ? selectedYears[0] : undefined,
      year_to: selectedYears.length === 1 ? selectedYears[0] : undefined,
      years: selectedYears.length > 1 ? selectedYears : undefined,
      q: q || undefined,
      answer_status: (written
        ? 'written'
        : selectedKeys.length === 1
          ? selectedKeys[0]
          : undefined) as NonNullable<Parameters<typeof listQuestions>[0]>['answer_status'],
      answer_statuses: !written && selectedKeys.length > 1 ? selectedKeys : undefined,
      written_kind: written ? writtenKind : undefined,
      repeats_only: repeatsOnly || undefined,
      ca_updated: caUpdatedOnly || undefined,
      pool,
      order,
      seed: order === 'mixed' ? seed : undefined,
      study_status: status,
      limit: PAGE,
      offset: reqOffset,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      collectionId,
      shelfId,
      lockedSubjectId,
      lockedCollectionsKey,
      lockedTopicsKey,
      isLibraryScope,
      includeFamily,
      section,
      forcedSectionsKey,
      subjectsKey,
      topicsKey,
      subtopicsKey,
      yearsKey,
      keysKey,
      written,
      writtenKind,
      repeatsOnly,
      caUpdatedOnly,
      paperId,
      examFamilyFilter,
      q,
      pool,
      order,
      seed,
      status,
    ],
  )

  useEffect(() => {
    if (order === 'mixed' && !seed) return
    const gen = ++fetchGen.current
    loadingMoreRef.current = false
    setLoadingMore(false)
    setExhausted(false)
    setLoading(true)
    setError('')
    listQuestions(buildQueryParams(offset))
      .then((p) => {
        if (fetchGen.current === gen) {
          setPage(p)
          if (p.items.length < PAGE) setExhausted(true)
        }
      })
      .catch((e) => {
        if (fetchGen.current === gen) setError((e as Error).message)
      })
      .finally(() => {
        if (fetchGen.current === gen) setLoading(false)
      })
  }, [buildQueryParams, offset, order, seed])

  const hasMore = !!page && !exhausted && offset + page.items.length < page.total

  const loadMore = useCallback(() => {
    if (!page || loading || exhausted || loadingMoreRef.current) return
    const nextOffset = offset + page.items.length
    if (nextOffset >= page.total) return
    const gen = fetchGen.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    listQuestions(buildQueryParams(nextOffset))
      .then((more) => {
        if (fetchGen.current !== gen) return
        let added = 0
        setPage((prev) => {
          if (!prev) {
            added = more.items.length
            return more
          }
          const seen = new Set(prev.items.map((x) => x.id))
          const fresh = more.items.filter((x) => !seen.has(x.id))
          added = fresh.length
          return { items: [...prev.items, ...fresh], total: more.total }
        })
        if (more.items.length < PAGE || added === 0) setExhausted(true)
      })
      .catch((e) => {
        if (fetchGen.current === gen) setError((e as Error).message)
      })
      .finally(() => {
        if (fetchGen.current === gen) {
          loadingMoreRef.current = false
          setLoadingMore(false)
        }
      })
  }, [page, loading, exhausted, offset, buildQueryParams])

  // Endless scrolling via IntersectionObserver with generous prefetch margin.
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasMore || loading) return
    if (typeof IntersectionObserver === 'undefined') return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore()
      },
      { rootMargin: '500px 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [hasMore, loading, loadMore])

  // Spotlight the card centered in the viewport as the learner scrolls.
  useEffect(() => {
    const host = itemsHostRef.current
    if (!host || !page?.items.length) return
    setFocusedId((prev) => (prev && page.items.some((x) => x.id === prev) ? prev : page.items[0].id))
    if (typeof IntersectionObserver === 'undefined') return
    const cards = Array.from(host.querySelectorAll<HTMLElement>('[data-q-focus-id]'))
    if (!cards.length) return
    const obs = new IntersectionObserver(
      (entries) => {
        const best = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        const id = best?.target.getAttribute('data-q-focus-id')
        if (id) setFocusedId(id)
      },
      { rootMargin: '-32% 0px -38% 0px', threshold: [0.1, 0.4, 0.7] },
    )
    cards.forEach((c) => obs.observe(c))
    return () => obs.disconnect()
  }, [page?.items.length, offset])

  // Scroll smoothly to the exact bookmarked card once its page loads.
  useEffect(() => {
    if (!resumedAt || !page?.items.length) return
    if (scrolledResumeRef.current === resumedAt.questionId) return
    const host = itemsHostRef.current
    if (!host) return
    const target = host.querySelector<HTMLElement>(`[data-q-focus-id="${CSS.escape(resumedAt.questionId)}"]`)
    if (target) {
      scrolledResumeRef.current = resumedAt.questionId
      setFocusedId(resumedAt.questionId)
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [resumedAt, page?.items])

  // Silently save the hidden bookmark as the learner scrolls or answers in `All` mode.
  const focusedGlobalIndex = useMemo(() => {
    if (!focusedId || !page?.items.length) return -1
    const idx = page.items.findIndex((x) => x.id === focusedId)
    return idx >= 0 ? offset + idx : -1
  }, [focusedId, page?.items, offset])

  useEffect(() => {
    if (!isBookmarkableView || !focusedId || focusedGlobalIndex < 0) return
    const t = window.setTimeout(() => {
      saveModuleBookmark(bookmarkKey, focusedGlobalIndex, focusedId, order === 'mixed' ? seed : undefined)
    }, 350)
    return () => window.clearTimeout(t)
  }, [isBookmarkableView, bookmarkKey, focusedId, focusedGlobalIndex, order, seed])

  // Keep focusedId synced in Focus (One by one) mode so stepping saves exact position across refreshes.
  const activeFocusItemId =
    studyMode === 'focus' && page?.items.length
      ? page.items[Math.min(focusIdx, page.items.length - 1)]?.id || null
      : null
  useEffect(() => {
    if (studyMode === 'focus' && activeFocusItemId) {
      setFocusedId(activeFocusItemId)
    }
  }, [studyMode, activeFocusItemId])

  // Preserve resume checkpoint so Home's "Continue" stays synced.
  useEffect(() => {
    if (!account || !page || isLibraryScope) return
    const syncOffset = isBookmarkableView && focusedGlobalIndex >= 0 ? focusedGlobalIndex : offset
    const t = window.setTimeout(() => {
      reviewRequest('/me/exam-checkpoint/' + collectionId, {
        section,
        paper: '',
        q,
        pool,
        order,
        seed,
        status,
        subject_id: selectedSubjects[0] || '',
        topic_id: selectedTopics[0] || '',
        subtopic_id: selectedSubtopic || '',
        offset: syncOffset,
      })
        .then(() => window.dispatchEvent(new Event('ism-study-checkpoint')))
        .catch(() => {})
    }, 700)
    return () => window.clearTimeout(t)
  }, [account, page, collectionId, section, q, pool, order, seed, status, subjectsKey, topicsKey, offset, isBookmarkableView, focusedGlobalIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false)
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [sheetOpen])

  const subjectName = (id: string, t: string) => learningSubjectTitle(id, t, collectionId)

  const hasSeparateScience = useMemo(
    () => collectionId === 'combined-prelims' && Boolean(facets?.subjects.some((s) => s.id === 'science')),
    [collectionId, facets],
  )

  const allFacetTopicMap = useMemo(() => {
    const map = new Map<string, { id: string; title: string; questions: number; subjectId: string }>()
    for (const s of facets?.subjects || []) {
      for (const t of s.topics) {
        if (!map.has(t.id)) map.set(t.id, { ...t, subjectId: s.id })
      }
    }
    return map
  }, [facets])

  const pickedSubjectObjs = useMemo(
    () => (facets?.subjects || []).filter((s) => selectedSubjects.includes(s.id)),
    [facets, selectedSubjects],
  )
  const availableTopics = useMemo(() => {
    const out: { id: string; title: string; questions: number }[] = []
    const seen = new Set<string>()
    const lockedTopicSet = lockedTopicIds?.length ? new Set(lockedTopicIds) : null
    const sourceSubjects = pickedSubjectObjs.length
      ? pickedSubjectObjs
      : selectedTopics.length
        ? (facets?.subjects || []).filter((s) => s.topics.some((t) => selectedTopics.includes(t.id)))
        : facets?.subjects.length === 1 || shelfId
          ? facets?.subjects || []
          : []
    for (const s of sourceSubjects) {
      for (const t of s.topics) {
        if (hasSeparateScience && s.id === 'gk-gs' && t.id === 'gk-gs:science') continue
        if (lockedTopicSet && !lockedTopicSet.has(t.id)) continue
        if (!seen.has(t.id)) {
          seen.add(t.id)
          out.push(t)
        }
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedSubjectObjs, selectedTopics, facets, hasSeparateScience, shelfId, lockedTopicsKey])

  const availableConcepts = useMemo(() => {
    const CONCEPT_SUBJECTS = new Set(['mathematics', 'reasoning-and-aptitude', 'english'])
    const out: { id: string; title: string; questions: number; topicId: string; topicTitle: string }[] = []
    const seen = new Set<string>()
    const sourceSubjects = (pickedSubjectObjs.length
      ? pickedSubjectObjs
      : selectedTopics.length
        ? (facets?.subjects || []).filter((s) => s.topics.some((t) => selectedTopics.includes(t.id)))
        : facets?.subjects.length === 1
          ? facets.subjects
          : []
    ).filter((s) => CONCEPT_SUBJECTS.has(s.id))
    for (const s of sourceSubjects) {
      for (const t of s.topics) {
        if (selectedTopics.length > 0 && !selectedTopics.includes(t.id)) continue
        for (const st of t.subtopics || []) {
          if (st.questions > 0 && !seen.has(st.id)) {
            seen.add(st.id)
            out.push({
              id: st.id,
              title: st.title,
              questions: st.questions,
              topicId: t.id,
              topicTitle: t.title,
            })
          }
        }
      }
    }
    return out.sort((a, b) => b.questions - a.questions)
  }, [pickedSubjectObjs, selectedTopics, facets])

  const conceptGroups = useMemo(() => {
    const map = new Map<string, { topicId: string; topicTitle: string; total: number; items: typeof availableConcepts }>()
    for (const c of availableConcepts) {
      const existing = map.get(c.topicId)
      if (existing) {
        existing.items.push(c)
        existing.total += c.questions
      } else {
        map.set(c.topicId, { topicId: c.topicId, topicTitle: c.topicTitle, total: c.questions, items: [c] })
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total)
  }, [availableConcepts])

  const previewConcepts = useMemo(() => {
    const TOP_N = 8
    if (availableConcepts.length <= TOP_N) return availableConcepts
    const slice = availableConcepts.slice(0, TOP_N)
    const missingPicked = selectedSubtopics
      .filter((id) => !slice.some((c) => c.id === id))
      .map((id) => availableConcepts.find((c) => c.id === id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
    if (missingPicked.length > 0) {
      const keep = Math.max(0, TOP_N - missingPicked.length)
      return [...slice.slice(0, keep), ...missingPicked]
    }
    return slice
  }, [availableConcepts, selectedSubtopics])

  useEffect(() => {
    setConceptsExpanded(false)
    setOtherSubjectsOpen(false)
  }, [collectionId, forcedSectionsKey, subjectsKey, topicsKey])

  const activeConceptCard = useMemo(
    () =>
      selectedSubtopics.length > 1
        ? null
        : getConceptCard(selectedSubtopic, selectedTopics.length === 1 ? selectedTopics[0] : null),
    [selectedSubtopics.length, selectedSubtopic, selectedTopics],
  )

  const useSyllabusUnits = Boolean(syllabusSections && syllabusSections.length > 0)
  const visibleSyllabusUnits = useMemo(() => {
    if (!syllabusSections) return []
    if (!section) return syllabusSections
    return syllabusSections.filter((u) => !u.sectionPath || u.sectionPath === section)
  }, [syllabusSections, section])

  const activeUnit = useMemo(() => {
    if (!syllabusSections) return null
    return syllabusSections.find((u) => matchesSyllabusUnit(u, section, selectedSubjects, selectedTopics)) || null
  }, [syllabusSections, section, selectedSubjects, selectedTopics])

  function selectSyllabusUnit(unit: ResolvedSection) {
    if (activeUnit?.code === unit.code) {
      // Clicking the active unit clears the topic filter while keeping the active Paper.
      set({ secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' })
      return
    }
    const p = unit.practiceParams || {}
    set({
      section: p.section || unit.sectionPath || '',
      secs: p.secs || '',
      subject_id: p.subject_id || '',
      topics: p.topics || '',
      topic_id: p.topic_id || '',
      subtopics: '',
      subtopic_id: '',
    })
  }

  const activeUnitSubtopics = useMemo(() => {
    if (!activeUnit) return []
    const real = activeUnit.topics.filter((t) => !t.id.startsWith('unit:') && !t.id.startsWith('static:') && t.questions > 0)
    return real.length > 1 ? real : []
  }, [activeUnit])

  const activeUnitNarrowedTopics = useMemo(() => {
    if (!activeUnit || activeUnitSubtopics.length === 0) return []
    const validIds = new Set(activeUnitSubtopics.map((t) => t.id))
    const picked = selectedTopics.filter((id) => validIds.has(id))
    return picked.length > 0 && picked.length < activeUnitSubtopics.length ? picked : []
  }, [activeUnit, activeUnitSubtopics, selectedTopics])

  function pickUnitSubtopic(unit: ResolvedSection, topicId: string) {
    const validIds = activeUnitSubtopics.map((t) => t.id)
    const currentNarrowed = activeUnitNarrowedTopics
    const next = currentNarrowed.length === 0
      ? [topicId]
      : toggleInList(currentNarrowed, topicId)
    if (next.length === 0 || (validIds.length > 0 && next.length >= validIds.length)) {
      // Returning to empty or all subtopics restores the full syllabus unit.
      const p = unit.practiceParams || {}
      set({
        section: p.section || unit.sectionPath || '',
        secs: p.secs || '',
        subject_id: p.subject_id || '',
        topics: p.topics || '',
        topic_id: p.topic_id || '',
        subtopics: '',
        subtopic_id: '',
      })
      return
    }
    set({
      section: unit.sectionPath || section,
      secs: '',
      subject_id: '',
      topics: next.length > 1 ? next.join(',') : '',
      topic_id: next.length === 1 ? next[0] : '',
      subtopics: '',
      subtopic_id: '',
    })
  }

  const isTechnicalBranchActive = Boolean(
    forcedSectionPaths?.some((p) => p.startsWith('technical/')),
  )
  const { primary: primarySubjects, other: otherSubjects } = useMemo(
    () =>
      buildRailSubjects(facets?.subjects || [], {
        collectionId,
        selectedIds: selectedSubjects,
        isTechnicalBranchActive,
      }),
    [facets?.subjects, collectionId, selectedSubjects, isTechnicalBranchActive],
  )
  const allRailGroups = useMemo(
    () => [...primarySubjects, ...otherSubjects],
    [primarySubjects, otherSubjects],
  )

  function isGroupSelected(g: RailSubjectGroup<QuestionFacets['subjects'][number]>): boolean {
    return g.memberIds.some((id) => selectedSubjects.includes(id))
  }

  function toggleSubjectGroup(g: RailSubjectGroup<QuestionFacets['subjects'][number]>) {
    const memberSet = new Set(g.memberIds)
    const active = g.memberIds.some((id) => selectedSubjects.includes(id))
    const next = active
      ? selectedSubjects.filter((id) => !memberSet.has(id))
      : Array.from(new Set([...selectedSubjects, ...g.memberIds]))
    set({
      secs: next.join(','),
      subject_id: '',
      topics: next.length ? selectedTopics.join(',') : '',
      topic_id: '',
      subtopics: '',
      subtopic_id: '',
    })
  }

  function toggleSubject(id: string) {
    const next = toggleInList(selectedSubjects, id)
    set({
      secs: next.join(','),
      subject_id: '',
      topics: next.length ? selectedTopics.join(',') : '',
      topic_id: '',
      subtopics: '',
      subtopic_id: '',
    })
  }

  function toggleTopic(id: string) {
    const next = toggleInList(selectedTopics, id)
    set({ topics: next.join(','), topic_id: '', subtopics: '', subtopic_id: '' })
  }

  function toggleSubtopic(id: string) {
    const next = toggleInList(selectedSubtopics, id)
    set({
      subtopics: next.length > 1 ? next.join(',') : '',
      subtopic_id: next.length === 1 ? next[0] : '',
    })
  }

  function toggleYear(y: number) {
    const next = toggleInList(selectedYears.map(String), String(y))
    set({ years: next.join(','), year: '' })
  }

  function toggleKey(k: 'official' | 'verified' | 'needs-review') {
    const next = toggleInList(selectedKeys, k)
    set({ keys: next.join(','), answer_status: '' })
  }

  const chips = useMemo(() => {
    const c: { key: string; label: string; clear: () => void }[] = []
    if (section) {
      c.push({
        key: 'sec-' + section,
        label: sections.find((s) => s.path === section)?.title || section,
        clear: () => set({ section: '', secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' }),
      })
    }
    if (activeUnit) {
      // Collapse multi-topic syllabus units (e.g. Basic Numeracy & DI) into one friendly chip.
      const narrowTitles = activeUnitNarrowedTopics
        .map((id) => activeUnitSubtopics.find((t) => t.id === id)?.title)
        .filter((t): t is string => Boolean(t))
      c.push({
        key: 'unit-' + activeUnit.code,
        label: narrowTitles.length > 0 ? `${activeUnit.name} · ${narrowTitles.join(' + ')}` : activeUnit.name,
        clear: () => set({ secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' }),
      })
    } else {
      const covered = new Set<string>()
      for (const g of allRailGroups) {
        if (!g.memberIds.some((id) => selectedSubjects.includes(id))) continue
        for (const id of g.memberIds) covered.add(id)
        c.push({
          key: 'sub-' + g.id,
          label: subjectName(g.id, g.title),
          clear: () => toggleSubjectGroup(g),
        })
      }
      for (const sid of selectedSubjects) {
        if (covered.has(sid)) continue
        const sub = facets?.subjects.find((s) => s.id === sid)
        c.push({
          key: 'sub-' + sid,
          label: sub ? subjectName(sub.id, sub.title) : sid,
          clear: () => toggleSubject(sid),
        })
      }
      for (const tid of selectedTopics) {
        const topObj = allFacetTopicMap.get(tid) || availableTopics.find((t) => t.id === tid)
        c.push({
          key: 'top-' + tid,
          label: topObj?.title || tid,
          clear: () => toggleTopic(tid),
        })
      }
    }
    if (status !== 'all') {
      c.push({
        key: 'status-' + status,
        label: STATUS.find(([id]) => id === status)?.[1] || status,
        clear: () => set({ status: '' }),
      })
    }
    for (const y of selectedYears) {
      c.push({
        key: 'yr-' + y,
        label: String(y),
        clear: () => toggleYear(y),
      })
    }
    for (const k of selectedKeys) {
      c.push({
        key: 'key-' + k,
        label: KEYS.find(([id]) => id === k)?.[1] || k,
        clear: () => toggleKey(k),
      })
    }
    if (repeatsOnly) {
      c.push({
        key: 'repeat',
        label: 'Repeated questions',
        clear: () => set({ repeat: '' }),
      })
    }
    if (caUpdatedOnly) {
      c.push({
        key: 'ca-updated',
        label: 'Verified updates (Then vs Now)',
        clear: () => set({ ca_updated: '' }),
      })
    }
    for (const stId of selectedSubtopics) {
      const matched = availableConcepts.find((x) => x.id === stId)
      c.push({
        key: 'subtopic-' + stId,
        label: matched?.title || (selectedSubtopics.length === 1 ? activeConceptCard?.title : '') || stId.split('/').pop() || stId,
        clear: () => toggleSubtopic(stId),
      })
    }
    if (q) {
      c.push({
        key: 'q',
        label: '“' + q + '”',
        clear: () => set({ q: '' }),
      })
    }
    return c
  }, [section, activeUnit, activeUnitSubtopics, activeUnitNarrowedTopics, selectedSubjects, selectedTopics, selectedSubtopics, availableConcepts, activeConceptCard, selectedYears, selectedKeys, repeatsOnly, caUpdatedOnly, status, q, facets, sections, availableTopics]) // eslint-disable-line react-hooks/exhaustive-deps

  const clearAll = () => {
    setResumedAt(null)
    set({
      section: '',
      secs: '',
      subject_id: '',
      topics: '',
      topic_id: '',
      subtopics: '',
      subtopic_id: '',
      status: '',
      years: '',
      year: '',
      keys: '',
      answer_status: written ? 'written' : '',
      repeat: '',
      ca_updated: '',
      q: '',
    })
  }

  const total = page?.total ?? 0
  const jumpToNumber = (rawNum: number) => {
    if (!Number.isFinite(rawNum) || total <= 0) return
    const clamped = Math.max(1, Math.min(total, Math.floor(rawNum)))
    set({ offset: clamped > 1 ? String(clamped - 1) : '' }, true)
    top.current?.scrollIntoView({ block: 'start' })
  }

  // Auto-prefetch next page in One-by-one focus mode as the learner nears the end of loaded items.
  useEffect(() => {
    if (studyMode !== 'focus' || !page) return
    if (focusIdx >= page.items.length - 3 && hasMore && !loadingMoreRef.current) {
      loadMore()
    }
  }, [studyMode, focusIdx, page, hasMore, loadMore])

  // Keyboard ← / → shortcuts in One-by-one focus mode.
  useEffect(() => {
    if (studyMode !== 'focus' || !page || page.items.length === 0) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'ArrowRight' && focusIdx < page.items.length - 1) {
        setFocusIdx((i) => i + 1)
      } else if (e.key === 'ArrowLeft' && focusIdx > 0) {
        setFocusIdx((i) => i - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [studyMode, page, focusIdx])

  const sectionLabel = section ? sections.find((s) => s.path === section)?.title || section : ''
  const heading = (() => {
    if (activeUnit) {
      const narrowTitles = activeUnitNarrowedTopics
        .map((id) => activeUnitSubtopics.find((t) => t.id === id)?.title)
        .filter((t): t is string => Boolean(t))
      return narrowTitles.length > 0 ? `${activeUnit.name} · ${narrowTitles.join(' + ')}` : activeUnit.name
    }
    if (selectedTopics.length === 1) {
      const topObj = allFacetTopicMap.get(selectedTopics[0])
      if (topObj) return sectionLabel ? `${shortSection(sectionLabel)} · ${topObj.title}` : topObj.title
    }
    if (selectedSubjects.length > 0) {
      const activeGroups = allRailGroups.filter((g) => g.memberIds.some((id) => selectedSubjects.includes(id)))
      if (activeGroups.length === 1) {
        const g = activeGroups[0]
        const sLabel = subjectName(g.id, g.title)
        return sectionLabel ? `${shortSection(sectionLabel)} · ${sLabel}` : sLabel
      }
    }
    if (selectedSubjects.length === 1 && pickedSubjectObjs[0]) {
      const sLabel = subjectName(pickedSubjectObjs[0].id, pickedSubjectObjs[0].title)
      return sectionLabel ? `${shortSection(sectionLabel)} · ${sLabel}` : sLabel
    }
    if (sectionLabel) return sectionLabel
    return 'All ' + title + ' questions'
  })()

  const showPaperSectionTabs =
    sections.length > 1 && !sections.some((s) => s.path.startsWith('technical/'))

  const filterControls = (
    <>
      {!hideTopicRail && showPaperSectionTabs && (
        <div className="fprac-group">
          <span className="fprac-label">Paper</span>
          <div className="fprac-seg is-full">
            <button
              type="button"
              aria-pressed={!section}
              className={!section ? 'is-on' : ''}
              onClick={() => set({ section: '', secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' })}
            >
              All
            </button>
            {sections.map((s) => (
              <button
                key={s.path}
                type="button"
                aria-pressed={section === s.path}
                className={section === s.path ? 'is-on' : ''}
                title={s.title}
                onClick={() =>
                  set({ section: s.path, secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' })
                }
              >
                {shortSection(s.title)}
              </button>
            ))}
          </div>
        </div>
      )}

      {!hideTopicRail && (useSyllabusUnits ? (
        <div className="fprac-group is-list">
          <span className="fprac-label">
            {section === 'gs' ? 'Paper I topics' : section === 'aptitude' ? 'Paper II topics' : 'Syllabus topics'}
          </span>
          {(!section ? (['I', 'II'] as const) : [section === 'aptitude' ? 'II' : 'I'] as const).map((paperTag) => {
            const units = visibleSyllabusUnits.filter((u) => u.paper === paperTag)
            if (!units.length) return null
            return (
              <div key={paperTag} className="fprac-unit-block">
                {!section && (
                  <span className="fprac-unit-subhead">
                    {paperTag === 'I' ? 'Paper I · General Studies' : 'Paper II · Aptitude'}
                  </span>
                )}
                {units.map((u) => {
                  const on = activeUnit?.code === u.code
                  return (
                    <button
                      key={u.code}
                      type="button"
                      className={'fprac-unit-btn' + (on ? ' is-on' : '')}
                      aria-pressed={on}
                      onClick={() => selectSyllabusUnit(u)}
                    >
                      <span className="fprac-grow">{u.name}</span>
                      {u.questions > 0 && <span className="fprac-n">{u.questions.toLocaleString('en-IN')}</span>}
                    </button>
                  )
                })}
              </div>
            )
          })}
          {activeUnit && activeUnitSubtopics.length > 0 && (
            <div className="fprac-subtopics">
              <span className="fprac-label">Narrow down (pick 1 or more)</span>
              <div className="fprac-pills">
                {activeUnitSubtopics.map((t) => {
                  const on = activeUnitNarrowedTopics.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      className={'fprac-pill' + (on ? ' is-on' : '')}
                      onClick={() => pickUnitSubtopic(activeUnit, t.id)}
                    >
                      {t.title} · {t.questions}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {(primarySubjects.length + otherSubjects.length) > 1 && (
            <div className="fprac-group is-list">
              <span className="fprac-label">Subject</span>
              {primarySubjects.map((s) => {
                const on = isGroupSelected(s)
                const tip =
                  s.foldedTitles.length > 0
                    ? `Includes ${s.foldedTitles.join(', ')}`
                    : undefined
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="fprac-check"
                    aria-pressed={on}
                    title={tip}
                    onClick={() => toggleSubjectGroup(s)}
                  >
                    <span className={'fprac-box' + (on ? ' is-on' : '')} aria-hidden="true">
                      {on ? '✓' : ''}
                    </span>
                    <span className="fprac-grow">{subjectName(s.id, s.title)}</span>
                    <span className="fprac-n">{s.questions.toLocaleString('en-IN')}</span>
                  </button>
                )
              })}
              {otherSubjects.length > 0 && (
                <>
                  <button
                    type="button"
                    className="fprac-more-toggle"
                    style={{ marginTop: 4, fontSize: 12.5, padding: '6px 8px' }}
                    aria-expanded={otherSubjectsOpen}
                    onClick={() => setOtherSubjectsOpen((v) => !v)}
                  >
                    <span>
                      {otherSubjectsOpen
                        ? 'Hide other subjects'
                        : `+ ${otherSubjects.length} other ${otherSubjects.length === 1 ? 'subject' : 'subjects'} (${otherSubjects
                            .reduce((a, b) => a + b.questions, 0)
                            .toLocaleString('en-IN')})`}
                    </span>
                    <span aria-hidden="true">{otherSubjectsOpen ? '▴' : '▾'}</span>
                  </button>
                  {otherSubjectsOpen &&
                    otherSubjects.map((s) => {
                      const on = isGroupSelected(s)
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className="fprac-check"
                          aria-pressed={on}
                          onClick={() => toggleSubjectGroup(s)}
                        >
                          <span className={'fprac-box' + (on ? ' is-on' : '')} aria-hidden="true">
                            {on ? '✓' : ''}
                          </span>
                          <span className="fprac-grow">{subjectName(s.id, s.title)}</span>
                          <span className="fprac-n">{s.questions.toLocaleString('en-IN')}</span>
                        </button>
                      )
                    })}
                </>
              )}
            </div>
          )}

          {availableTopics.length > 0 && (
            <div className="fprac-group">
              <span className="fprac-label">Topic</span>
              <div className="fprac-pills">
                {availableTopics.map((t) => {
                  const on = selectedTopics.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      className={'fprac-pill' + (on ? ' is-on' : '')}
                      onClick={() => toggleTopic(t.id)}
                    >
                      {t.title} · {t.questions}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </>
      ))}

      <div className="fprac-group" role="group" aria-label="Progress filter">
        <span className="fprac-label">Show me</span>
        <div className="fprac-pills">
          {STATUS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={status === id}
              className={'fprac-pill' + (status === id ? ' is-on' : '')}
              onClick={() => {
                if (id === 'all') restoredScopeRef.current = ''
                set({ status: id === 'all' ? '' : id })
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="fprac-more-wrap">
        <button
          type="button"
          className="fprac-more-toggle"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((v) => !v)}
        >
          <span>More filters{advancedCount > 0 ? ` (${advancedCount})` : ''}</span>
          <span aria-hidden="true">{moreOpen ? '▴' : '▾'}</span>
        </button>
        {moreOpen && (
          <div className="fprac-more-body">
            {family && (
              <button
                type="button"
                role="switch"
                aria-checked={includeFamily}
                className="fprac-switch-row"
                onClick={() => set({ scope: includeFamily ? 'post' : '' })}
              >
                <span className={'fprac-switch' + (includeFamily ? ' is-on' : '')} aria-hidden="true">
                  <i />
                </span>
                <span>{family.toggleLabel}</span>
              </button>
            )}
            {(facets?.years.length ?? 0) > 0 && (
              <div className="fprac-group">
                <span className="fprac-label">Exam year</span>
                <div className="fprac-pills">
                  {facets!.years.map((y) => {
                    const on = selectedYears.includes(y.year)
                    return (
                      <button
                        key={y.year}
                        type="button"
                        aria-pressed={on}
                        className={'fprac-pill is-mono' + (on ? ' is-on' : '')}
                        onClick={() => toggleYear(y.year)}
                      >
                        {y.year}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              role="switch"
              aria-checked={repeatsOnly}
              className="fprac-switch-row"
              onClick={() => set({ repeat: repeatsOnly ? '' : '1' })}
            >
              <span className={'fprac-switch' + (repeatsOnly ? ' is-on' : '')} aria-hidden="true">
                <i />
              </span>
              <span>Asked more than once</span>
            </button>

            {!written && (
              <div className="fprac-group">
                <span className="fprac-label">Answer key source</span>
                <div className="fprac-pills">
                  {KEYS.map(([id, label]) => {
                    const on = selectedKeys.includes(id)
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        className={'fprac-pill' + (on ? ' is-on' : '')}
                        onClick={() => toggleKey(id)}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )

  const focusItem = studyMode === 'focus' && page?.items.length ? page.items[Math.min(focusIdx, page.items.length - 1)] : null
  const focusPos = Math.min(focusIdx, Math.max(0, (page?.items.length || 1) - 1))
  const focusGlobalNum = offset + focusPos + 1
  const focusPct = total > 0 ? Math.min(100, Math.round((focusGlobalNum / total) * 100)) : 0
  const hasRevealedAnswers =
    answered.n > 0 || Boolean(page?.items.some((q) => Boolean(readSessionAnswer(q.id))))

  return (
    <div className="fprac" ref={top}>
      <div className="fprac-bar">
        <div className="fprac-bar-row">
          <label className="fprac-search">
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${title} questions or keywords…`}
              aria-label={`Search ${title} questions`}
            />
          </label>
          <button
            type="button"
            className={'fprac-mob-btn' + (chips.length > 0 ? ' is-on' : '')}
            onClick={() => setSheetOpen(true)}
          >
            {chips.length > 0 ? `Filters · ${chips.length}` : 'Filters'}
          </button>
          {hasWritten && (
            <div role="group" aria-label="Question type" className="fprac-seg">
              {(
                [
                  ['all', 'All'],
                  ['mcq', 'MCQ'],
                  ['written', 'Written'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={kind === id}
                  className={kind === id ? 'is-on' : ''}
                  onClick={() =>
                    set(
                      id === 'written'
                        ? { pool: 'all', answer_status: 'written', keys: '' }
                        : { pool: id === 'mcq' ? 'practice' : 'all', answer_status: '', written_kind: '' },
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {written && (
            <div role="group" aria-label="Written question type" className="fprac-seg">
              {(
                [
                  ['', 'All Written'],
                  ['objective', 'Objective'],
                  ['structured', 'Mains Notes'],
                  ['composition', 'Essays & Letters'],
                ] as const
              ).map(([wk, label]) => (
                <button
                  key={wk || 'all-written'}
                  type="button"
                  aria-pressed={(writtenKind || '') === wk}
                  className={(writtenKind || '') === wk ? 'is-on' : ''}
                  onClick={() => set({ written_kind: wk })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div role="group" aria-label="Reading layout" className="fprac-seg">
            <button
              type="button"
              aria-pressed={studyMode === 'list'}
              className={studyMode === 'list' ? 'is-on' : ''}
              onClick={() => changeStudyMode('list')}
            >
              List
            </button>
            <button
              type="button"
              aria-pressed={studyMode === 'focus'}
              className={studyMode === 'focus' ? 'is-on' : ''}
              onClick={() => changeStudyMode('focus')}
            >
              One by one
            </button>
          </div>
          <div role="group" aria-label="Order" className="fprac-seg">
            <button
              type="button"
              aria-pressed={order === 'mixed'}
              className={order === 'mixed' ? 'is-on' : ''}
              onClick={() => set({ order: 'mixed', seed: '' })}
            >
              Shuffled
            </button>
            <button
              type="button"
              aria-pressed={order === 'repeated'}
              className={order === 'repeated' ? 'is-on' : ''}
              onClick={() => set({ order: 'repeated', seed: '' })}
            >
              Most asked
            </button>
            <button
              type="button"
              aria-pressed={order === 'newest'}
              className={order === 'newest' ? 'is-on' : ''}
              onClick={() => set({ order: 'newest', seed: '' })}
            >
              Newest
            </button>
            {order === 'mixed' && (
              <button
                type="button"
                className="fprac-shuffle-btn"
                title="Order stays saved on refresh — click to reshuffle a fresh deck"
                aria-label="Reshuffle a fresh deck"
                onClick={reshuffle}
              >
                ↻
              </button>
            )}
          </div>
        </div>

        {written && onOpenWritingTab && writingTotal > 0 && (
          <div className="fprac-writing-banner">
            <span>
              <strong>{writingTotal}</strong> past essays, letters &amp; précis grouped by year and recurring theme.
            </span>
            <button type="button" className="fexam-link-btn is-strong" onClick={onOpenWritingTab}>
              Open Essays &amp; Writing tab →
            </button>
          </div>
        )}

        {/* Mobile / tablet quick-topic strip so learners can switch Paper & Syllabus Topic in 1 tap */}
        {!hideTopicRail && useSyllabusUnits && (
          <div className="fprac-quick-strip" aria-label="Quick topic switcher">
            <button
              type="button"
              className={'fprac-quick-pill' + (!section && !activeUnit ? ' is-on' : '')}
              onClick={() => set({ section: '', secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' })}
            >
              All ({sections.reduce((acc, s) => acc + s.questions, 0).toLocaleString('en-IN')})
            </button>
            {sections.map((s) => (
              <button
                key={s.path}
                type="button"
                className={'fprac-quick-pill' + (section === s.path && !activeUnit ? ' is-on' : '')}
                onClick={() => set({ section: s.path, secs: '', subject_id: '', topics: '', topic_id: '', subtopics: '', subtopic_id: '' })}
              >
                {shortSection(s.title)}
              </button>
            ))}
            <span className="fprac-quick-sep" aria-hidden="true" />
            {visibleSyllabusUnits.map((u) => {
              const on = activeUnit?.code === u.code
              return (
                <button
                  key={u.code}
                  type="button"
                  className={'fprac-quick-pill' + (on ? ' is-on' : '')}
                  onClick={() => selectSyllabusUnit(u)}
                >
                  {u.name}
                </button>
              )
            })}
          </div>
        )}

        <div className="fprac-chips">
          <span className="fprac-count">
            {page ? total.toLocaleString('en-IN') + ' questions' : '…'}
          </span>
          {chips.map((c) => (
            <button key={c.key} type="button" className="fprac-chip" onClick={c.clear}>
              {c.label} <span aria-hidden="true">×</span>
            </button>
          ))}
          {chips.length > 0 && (
            <button type="button" className="fprac-clear" onClick={clearAll}>
              Reset
            </button>
          )}
          {page && total > PAGE && (
            <form
              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onSubmit={(e) => {
                e.preventDefault()
                const n = Number(jumpInput)
                if (n >= 1) {
                  setResumedAt(null)
                  setFocusIdx(0)
                  jumpToNumber(n)
                  setJumpInput('')
                }
              }}
            >
              <label htmlFor="fprac-jump-top" className="sr-only">
                Jump to question number
              </label>
              <input
                id="fprac-jump-top"
                type="number"
                min={1}
                max={total}
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                placeholder={`Jump to # (1–${total})`}
                style={{
                  width: 132,
                  minHeight: 30,
                  borderRadius: 8,
                  border: '1px solid var(--line)',
                  background: 'var(--bg-panel)',
                  color: 'var(--text-primary)',
                  padding: '0 8px',
                  fontSize: 12,
                }}
              />
              <button type="submit" className="fexam-link-btn" style={{ minHeight: 30, padding: '0 8px' }}>
                Go
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="fprac-grid">
        <aside className="fprac-rail" aria-label="Study topics and filters">
          {filterControls}
        </aside>

        <div className="fprac-list">
          <div className="fprac-head">
            <h2>{heading}</h2>
            {(answered.n > 0 || hasRevealedAnswers) && (
              <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                {answered.n > 0 && (
                  <span className="fprac-score-pill">
                    ✓ {answered.right} / {answered.n} right ({Math.round((answered.right / answered.n) * 100)}%)
                  </span>
                )}
                {hasRevealedAnswers && (
                  <button
                    type="button"
                    className="fexam-link-btn"
                    onClick={handleHideAllAnswers}
                    title="Hide all revealed answers in this view so you can re-practice cleanly"
                  >
                    Hide all answers
                  </button>
                )}
              </div>
            )}
          </div>

          {isSscCollection && sscFamilies.length > 0 && (
            <div className="mb-3 rounded-[14px] border border-hairline bg-card px-3.5 py-3 shadow-sm" aria-label="Filter by SSC exam family">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11.5px] font-extrabold uppercase tracking-wider text-ink">
                    SSC Exam
                  </span>
                  <span className="text-xs font-medium text-secondary">
                    Filter PYQs by the SSC exam where they were asked
                  </span>
                </div>
                {examFamilyFilter && (
                  <button
                    type="button"
                    onClick={() => set({ exam_family: '' })}
                    className="text-xs font-bold text-link hover:underline"
                  >
                    Clear ({examFamilyFilter})
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => set({ exam_family: '' })}
                  className={`min-h-8 rounded-full border px-3 text-xs font-semibold transition ${
                    !examFamilyFilter
                      ? 'border-ink bg-ink text-paper'
                      : 'border-hairline bg-paper text-ink hover:border-ink'
                  }`}
                >
                  All SSC
                </button>
                {sscFamilies.map((fam) => {
                  const active = examFamilyFilter === fam.exam_family
                  const label = fam.exam_family === 'Selection-Post' ? 'Selection Post' : fam.exam_family
                  return (
                    <button
                      key={fam.exam_family}
                      type="button"
                      onClick={() => set({ exam_family: active ? '' : fam.exam_family })}
                      className={`min-h-8 rounded-full border px-3 text-xs font-semibold transition ${
                        active
                          ? 'border-ink bg-ink text-paper'
                          : 'border-hairline bg-paper text-ink hover:border-ink'
                      }`}
                    >
                      {label} ({fam.questions.toLocaleString('en-IN')})
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {availableConcepts.length > 0 && (
            <div className="mb-3 rounded-[14px] border border-hairline bg-card px-3.5 py-3 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11.5px] font-extrabold uppercase tracking-wider text-ink">
                    Concepts
                  </span>
                  <span className="text-xs font-medium text-secondary">
                    Tap 1 or more topics to combine PYQs
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  {selectedSubtopics.length > 0 && (
                    <button
                      type="button"
                      onClick={() => set({ subtopics: '', subtopic_id: '' })}
                      className="text-xs font-bold text-link hover:underline"
                    >
                      All{selectedSubtopics.length > 1 ? ` (clear ${selectedSubtopics.length})` : ''}
                    </button>
                  )}
                  {availableConcepts.length > 8 && (
                    <button
                      type="button"
                      aria-expanded={conceptsExpanded}
                      onClick={() => setConceptsExpanded((v) => !v)}
                      className="text-xs font-bold text-link hover:underline"
                    >
                      {conceptsExpanded
                        ? 'Show less ▴'
                        : `All ${availableConcepts.length} concepts ▾`}
                    </button>
                  )}
                </div>
              </div>

              {conceptsExpanded && conceptGroups.length > 1 ? (
                <div className="space-y-2.5">
                  {conceptGroups.map((grp) => (
                    <div key={grp.topicId}>
                      <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-secondary">
                        {grp.topicTitle}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {grp.items.map((st) => {
                          const on = selectedSubtopics.includes(st.id)
                          return (
                            <button
                              key={st.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => toggleSubtopic(st.id)}
                              className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                                on
                                  ? 'border-practice bg-practice text-white shadow-sm'
                                  : 'border-hairline bg-paper text-ink hover:border-practice hover:text-link'
                              }`}
                            >
                              <span>{st.title}</span>
                              <span
                                className={`font-mono text-[11px] ${
                                  on ? 'text-white/90' : 'text-secondary'
                                }`}
                              >
                                {st.questions}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {(conceptsExpanded ? availableConcepts : previewConcepts).map((st) => {
                    const on = selectedSubtopics.includes(st.id)
                    return (
                      <button
                        key={st.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleSubtopic(st.id)}
                        className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                          on
                            ? 'border-practice bg-practice text-white shadow-sm'
                            : 'border-hairline bg-paper text-ink hover:border-practice hover:text-link'
                        }`}
                      >
                        <span>{st.title}</span>
                        <span
                          className={`font-mono text-[11px] ${
                            on ? 'text-white/90' : 'text-secondary'
                          }`}
                        >
                          {st.questions}
                        </span>
                      </button>
                    )
                  })}
                  {!conceptsExpanded && availableConcepts.length > previewConcepts.length && (
                    <button
                      type="button"
                      onClick={() => setConceptsExpanded(true)}
                      className="inline-flex min-h-8 items-center rounded-full border border-dashed border-hairline2 bg-transparent px-3 py-1 text-xs font-bold text-link hover:border-practice"
                    >
                      +{availableConcepts.length - previewConcepts.length} more ▾
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {activeConceptCard && (
            <ConceptLearnCard concept={activeConceptCard} questionCount={page?.total} />
          )}
          {error && (
            <p role="alert" className="fprac-error">
              {error}
            </p>
          )}
          {!page && loading && <div className="fexam-skel" style={{ height: 300 }} />}
          {shuffleNotice && (
            <div className="fprac-resume" role="status">
              <span>New shuffle saved for {title} — starting from #1.</span>
            </div>
          )}
          {answersHiddenNotice && (
            <div className="fprac-resume" role="status">
              <span>All answers hidden for fresh practice — your saved study stats remain safe.</span>
            </div>
          )}
          {resumedAt && isBookmarkableView && offset > 0 && page && (
            <div className="fprac-resume">
              <span>
                Picked up where you left off at <strong>#{resumedAt.num.toLocaleString('en-IN')}</strong>
              </span>
              <button
                type="button"
                className="fexam-link-btn"
                onClick={() => {
                  clearModuleBookmark(bookmarkKey)
                  setResumedAt(null)
                  setFocusIdx(0)
                  set({ offset: '' }, true)
                  top.current?.scrollIntoView({ block: 'start' })
                }}
              >
                Start from #1
              </button>
            </div>
          )}
          {status === 'unseen' && page && page.items.length > 0 && (
            <p className="fexam-muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
              Showing questions you haven&rsquo;t tried yet — answered ones clear out automatically.
            </p>
          )}
          {studyMode === 'list' && offset > 0 && page && (
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <button
                type="button"
                className="fexam-btn is-ghost"
                onClick={() => jumpToNumber(Math.max(1, offset - PAGE + 1))}
              >
                ↑ Show earlier (#{Math.max(1, offset - PAGE + 1).toLocaleString('en-IN')}–#{offset.toLocaleString('en-IN')})
              </button>
            </div>
          )}

          {studyMode === 'focus' && focusItem && page ? (
            <div className="fprac-focus-wrap">
              <div className="fprac-focus-top">
                <div className="fprac-focus-meta">
                  <strong>
                    Question {focusGlobalNum.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}
                  </strong>
                  <span className="fexam-muted">Use ← → keys or buttons below</span>
                </div>
                <div className="fprac-focus-bar" aria-hidden="true">
                  <span style={{ width: `${focusPct}%` }} />
                </div>
              </div>
              <div className="fprac-item is-focused">
                <QuestionCard
                  key={`${focusItem.id}:${answerResetTick}`}
                  q={focusItem}
                  num={focusGlobalNum}
                  initialSessionAnswer={readSessionAnswer(focusItem.id)}
                  onReset={() => clearSessionAnswer(focusItem.id)}
                  onNext={
                    focusPos < page.items.length - 1
                      ? () => setFocusIdx(focusPos + 1)
                      : undefined
                  }
                  submit={(index) =>
                    submitAnswer(
                      focusItem.id,
                      index,
                      'practice',
                      isLibraryScope ? undefined : collectionId,
                      !isLibraryScope && !(includeFamily && family) && ['udc', 'ldc', 'assistant'].includes(collectionId)
                        ? focusItem.source_appearance?.paper_id || undefined
                        : undefined,
                      isLibraryScope ? undefined : section || undefined,
                    )
                  }
                  onAnswered={(r, pickedIdx) => {
                    if (!r) return
                    if (typeof pickedIdx === 'number') saveSessionAnswer(focusItem.id, pickedIdx, r)
                    setAnswered(recordSessionScore(collectionId, Boolean(r.correct)))
                    if (isBookmarkableView) {
                      saveModuleBookmark(
                        bookmarkKey,
                        offset + focusPos,
                        focusItem.id,
                        order === 'mixed' ? seed : undefined,
                      )
                    }
                  }}
                />
              </div>
              <div className="fprac-focus-nav">
                <button
                  type="button"
                  className="fexam-btn is-ghost"
                  disabled={focusPos === 0 && offset === 0}
                  onClick={() => {
                    if (focusPos > 0) setFocusIdx(focusPos - 1)
                    else if (offset > 0) jumpToNumber(Math.max(1, offset - PAGE + 1))
                  }}
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  className="fexam-btn"
                  disabled={focusPos >= page.items.length - 1 && !hasMore}
                  onClick={() => {
                    if (focusPos < page.items.length - 1) setFocusIdx(focusPos + 1)
                    else if (hasMore) loadMore()
                  }}
                >
                  {focusPos >= page.items.length - 1 && loadingMore ? 'Loading next…' : 'Next question →'}
                </button>
              </div>
            </div>
          ) : (
            <div ref={itemsHostRef} className={'fprac-items' + (loading && page ? ' fprac-dim' : '')}>
              {page?.items.map((item, i) => (
                <div
                  key={item.id}
                  data-q-focus-id={item.id}
                  onMouseEnter={() => setFocusedId(item.id)}
                  onFocusCapture={() => setFocusedId(item.id)}
                  className={'fprac-item' + (focusedId === item.id ? ' is-focused' : '')}
                >
                  <QuestionCard
                    key={`${item.id}:${answerResetTick}`}
                    q={item}
                    num={offset + i + 1}
                    initialSessionAnswer={readSessionAnswer(item.id)}
                    onReset={() => clearSessionAnswer(item.id)}
                    submit={(index) =>
                      submitAnswer(
                        item.id,
                        index,
                        'practice',
                        isLibraryScope ? undefined : collectionId,
                        !isLibraryScope && !(includeFamily && family) && ['udc', 'ldc', 'assistant'].includes(collectionId)
                          ? item.source_appearance?.paper_id || undefined
                          : undefined,
                        isLibraryScope ? undefined : section || undefined,
                      )
                    }
                    onAnswered={(r, pickedIdx) => {
                      if (!r) return
                      if (typeof pickedIdx === 'number') saveSessionAnswer(item.id, pickedIdx, r)
                      setAnswered(recordSessionScore(collectionId, Boolean(r.correct)))
                      if (isBookmarkableView) {
                        saveModuleBookmark(
                          bookmarkKey,
                          offset + i,
                          item.id,
                          order === 'mixed' ? seed : undefined,
                        )
                      }
                    }}
                  />
                </div>
              ))}
            </div>
          )}

          {page && !page.items.length && (
            <div className="fprac-empty">
              <span>
                {written
                  ? 'No written questions match these filters.'
                  : status === 'unseen' && chips.length <= 1
                    ? 'You have tried every question here! Switch to “Missed” to review tricky ones.'
                    : 'No questions match those filters.'}
              </span>
              <button type="button" onClick={clearAll}>
                Reset filters
              </button>
            </div>
          )}
          {studyMode === 'list' && page && page.items.length > 0 && (
            <div ref={sentinelRef} className="fprac-pager" aria-live="polite" style={{ flexWrap: 'wrap', gap: 12 }}>
              <span>
                Showing {(offset + 1).toLocaleString('en-IN')}–{(offset + page.items.length).toLocaleString('en-IN')} of{' '}
                {total.toLocaleString('en-IN')}
              </span>
              {hasMore ? (
                <button type="button" disabled={loadingMore} onClick={loadMore}>
                  {loadingMore ? 'Loading more…' : `Load ${PAGE} more`}
                </button>
              ) : (
                <span>End of list</span>
              )}
              {total > PAGE && (
                <form
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onSubmit={(e) => {
                    e.preventDefault()
                    const n = Number(jumpInput)
                    if (n >= 1) {
                      jumpToNumber(n)
                      setJumpInput('')
                    }
                  }}
                >
                  <label htmlFor="fprac-jump" className="sr-only">
                    Jump to question number
                  </label>
                  <input
                    id="fprac-jump"
                    type="number"
                    min={1}
                    max={total}
                    value={jumpInput}
                    onChange={(e) => setJumpInput(e.target.value)}
                    placeholder="Jump #"
                    style={{
                      width: 78,
                      minHeight: 34,
                      borderRadius: 8,
                      border: '1px solid var(--line)',
                      background: 'var(--bg-panel)',
                      color: 'var(--text-primary)',
                      padding: '0 8px',
                      fontSize: 13,
                    }}
                  />
                  <button type="submit">Go</button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>

      {sheetOpen &&
        createPortal(
          <div className="fprac-scrim" role="presentation" onClick={() => setSheetOpen(false)}>
            <div
              className="fprac-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Practice filters"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="fprac-grabber" aria-hidden="true" />
              <div className="fprac-sheet-head">
                <strong>Filters</strong>
                {chips.length > 0 && (
                  <button type="button" className="fprac-clear" onClick={clearAll}>
                    Clear all
                  </button>
                )}
              </div>
              <div className="fprac-sheet-body">{filterControls}</div>
              <div className="fprac-sheet-foot">
                <button
                  type="button"
                  className="fprac-sheet-apply"
                  onClick={() => setSheetOpen(false)}
                >
                  Show {page ? total.toLocaleString('en-IN') : '…'} questions
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}

/** "Paper I — General Studies" → "Paper I" for the segmented control. */
function shortSection(t: string) {
  const m = t.match(/^(Paper\s+[IVX\d]+)/i)
  return m ? m[1] : t.length > 14 ? t.slice(0, 13) + '…' : t
}
