import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import QuestionCard from '../components/QuestionCard'
import {
  getAccountSession,
  getQuestionFacets,
  listQuestions,
  submitAnswer,
  type CollectionSection,
  type Question,
  type QuestionFacets,
} from '../lib/api'
import { reviewRequest } from '../lib/review'
import {
  newQuestionSeed,
  readQuestionOrder,
  readStudyStatus,
  type StudyStatus,
} from '../lib/questionBrowse'
import { learningSubjectTitle } from '../lib/groupBStudy'
import { examFamily } from '../lib/examModule'
import {
  buildModuleBookmarkKey,
  clearModuleBookmark,
  readModuleBookmark,
  saveModuleBookmark,
} from '../lib/moduleBookmark'

/** Exam module → Practice (design_handoff_finna_redesign → Finna Exam Module
 *  v2): search bar with type and order switches, a multi-select left filter
 *  rail (mobile bottom sheet below 860px), and the new QuestionCard.
 *  Supports multi-select sections, topics, exam years, answer keys and the
 *  true `repeats_only` filter while keeping legacy single-value URL links
 *  (`subject_id`, `topic_id`, `year`, `answer_status`) working. */

const PAGE = 20
const STATUS: [StudyStatus, string][] = [
  ['all', 'All'],
  ['unseen', 'Unattempted'],
  ['wrong', 'Missed'],
  ['answered', 'Attempted'],
]
const KEYS: ['official' | 'verified' | 'needs-review', string, string][] = [
  ['official', 'Official key', 'From the MPSC answer key'],
  ['verified', 'Verified', 'Checked by reviewers'],
  ['needs-review', 'Suggested', 'Answer not yet confirmed'],
]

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
}: {
  collectionId: string
  sections: CollectionSection[]
  title: string
}) {
  const [url, setURL] = useSearchParams()
  const family = useMemo(() => examFamily(collectionId), [collectionId])
  const includeFamily = Boolean(family) && url.get('scope') !== 'post'
  const q = url.get('q') || ''
  const section = url.get('section') || ''
  const selectedSubjects = useMemo(() => parseCsv(url, 'secs', 'subject_id'), [url])
  const selectedTopics = useMemo(() => parseCsv(url, 'topics', 'topic_id'), [url])
  const selectedYears = useMemo(
    () =>
      parseCsv(url, 'years', 'year')
        .filter((y) => /^\d{4}$/.test(y))
        .map(Number),
    [url],
  )
  const written = url.get('answer_status') === 'written'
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
  const pool: 'all' | 'practice' =
    written || url.get('pool') === 'all' || selectedKeys.length > 0 ? 'all' : 'practice'
  const kind = written ? 'written' : url.get('pool') === 'all' ? 'all' : 'mcq'
  const status: StudyStatus = url.get('status') ? readStudyStatus(url.get('status')) : 'all'
  const order = readQuestionOrder(url.get('order'))
  const seed = url.get('seed') || ''
  const hasExplicitOffset = url.has('offset')
  const offset = Math.max(0, Math.min(100000, Number(url.get('offset')) || 0))

  const [search, setSearch] = useState(q)
  const [facets, setFacets] = useState<QuestionFacets | null>(null)
  const [page, setPage] = useState<{ items: Question[]; total: number } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [jumpInput, setJumpInput] = useState('')
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [resumedAt, setResumedAt] = useState<{ num: number; questionId: string } | null>(null)
  const [answered, setAnswered] = useState({ n: 0, right: 0 })
  const [account, setAccount] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const top = useRef<HTMLDivElement>(null)
  const itemsHostRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const fetchGen = useRef(0)
  const loadingMoreRef = useRef(false)
  const restoredScopeRef = useRef('')
  const scrolledResumeRef = useRef('')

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
    if (order === 'mixed' && !seed) set({ seed: newQuestionSeed() }, true)
  }, [order, seed]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    getAccountSession()
      .then((s) => setAccount(s.authenticated))
      .catch(() => {})
  }, [])

  const subjectsKey = selectedSubjects.join(',')
  const topicsKey = selectedTopics.join(',')
  const yearsKey = selectedYears.join(',')
  const keysKey = selectedKeys.join(',')

  const isBookmarkableView =
    status === 'all' &&
    !q &&
    selectedYears.length === 0 &&
    selectedKeys.length === 0 &&
    !repeatsOnly

  const bookmarkKey = useMemo(
    () =>
      buildModuleBookmarkKey({
        collectionId,
        includeFamily,
        section,
        subjects: selectedSubjects,
        topics: selectedTopics,
        order,
        kind,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collectionId, includeFamily, section, subjectsKey, topicsKey, order, kind],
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
    if (bm && bm.index > 0) {
      const targetOffset = Math.max(0, bm.index - 1)
      setResumedAt({ num: bm.index + 1, questionId: bm.questionId })
      scrolledResumeRef.current = ''
      set({ offset: String(targetOffset) }, true)
    } else {
      setResumedAt(null)
    }
  }, [isBookmarkableView, hasExplicitOffset, bookmarkKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true
    getQuestionFacets({
      collection_id: collectionId,
      section_path: section || undefined,
      pool,
    })
      .then((f) => live && setFacets(f))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [collectionId, section, pool])

  const buildQueryParams = useCallback(
    (reqOffset: number) => ({
      collection_id: includeFamily && family ? undefined : collectionId,
      collection_ids: includeFamily && family ? family.sharedPoolIds : undefined,
      section_path: section || undefined,
      subject_id: selectedSubjects.length === 1 ? selectedSubjects[0] : undefined,
      subject_ids: selectedSubjects.length > 1 ? selectedSubjects : undefined,
      topic_id: selectedTopics.length === 1 ? selectedTopics[0] : undefined,
      topic_ids: selectedTopics.length > 1 ? selectedTopics : undefined,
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
      repeats_only: repeatsOnly || undefined,
      pool,
      order,
      seed,
      study_status: status,
      limit: PAGE,
      offset: reqOffset,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      collectionId,
      includeFamily,
      section,
      subjectsKey,
      topicsKey,
      yearsKey,
      keysKey,
      written,
      repeatsOnly,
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
    setLoading(true)
    setError('')
    listQuestions(buildQueryParams(offset))
      .then((p) => {
        if (fetchGen.current === gen) setPage(p)
      })
      .catch((e) => {
        if (fetchGen.current === gen) setError((e as Error).message)
      })
      .finally(() => {
        if (fetchGen.current === gen) setLoading(false)
      })
  }, [buildQueryParams, offset, order, seed])

  const hasMore = !!page && offset + page.items.length < page.total

  const loadMore = useCallback(() => {
    if (!page || loading || loadingMoreRef.current) return
    const nextOffset = offset + page.items.length
    if (nextOffset >= page.total) return
    const gen = fetchGen.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    listQuestions(buildQueryParams(nextOffset))
      .then((more) => {
        if (fetchGen.current !== gen) return
        setPage((prev) => {
          if (!prev) return more
          const seen = new Set(prev.items.map((x) => x.id))
          const fresh = more.items.filter((x) => !seen.has(x.id))
          return { items: [...prev.items, ...fresh], total: more.total }
        })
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
  }, [page, loading, offset, buildQueryParams])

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
      saveModuleBookmark(bookmarkKey, focusedGlobalIndex, focusedId)
    }, 350)
    return () => window.clearTimeout(t)
  }, [isBookmarkableView, bookmarkKey, focusedId, focusedGlobalIndex])

  // Preserve resume checkpoint so Home's "Continue" stays synced.
  useEffect(() => {
    if (!account || !page) return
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
        subtopic_id: '',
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

  const pickedSubjectObjs = useMemo(
    () => (facets?.subjects || []).filter((s) => selectedSubjects.includes(s.id)),
    [facets, selectedSubjects],
  )
  const availableTopics = useMemo(() => {
    const out: { id: string; title: string; questions: number }[] = []
    const seen = new Set<string>()
    for (const s of pickedSubjectObjs) {
      for (const t of s.topics) {
        if (!seen.has(t.id)) {
          seen.add(t.id)
          out.push(t)
        }
      }
    }
    return out
  }, [pickedSubjectObjs])

  function toggleSubject(id: string) {
    const next = toggleInList(selectedSubjects, id)
    set({
      secs: next.join(','),
      subject_id: '',
      topics: next.length ? selectedTopics.join(',') : '',
      topic_id: '',
    })
  }

  function toggleTopic(id: string) {
    const next = toggleInList(selectedTopics, id)
    set({ topics: next.join(','), topic_id: '' })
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
        clear: () => set({ section: '', secs: '', subject_id: '', topics: '', topic_id: '' }),
      })
    }
    for (const sid of selectedSubjects) {
      const sub = facets?.subjects.find((s) => s.id === sid)
      c.push({
        key: 'sub-' + sid,
        label: sub ? subjectName(sub.id, sub.title) : sid,
        clear: () => toggleSubject(sid),
      })
    }
    for (const tid of selectedTopics) {
      const topObj = availableTopics.find((t) => t.id === tid)
      c.push({
        key: 'top-' + tid,
        label: topObj?.title || tid,
        clear: () => toggleTopic(tid),
      })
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
        label: 'Asked more than once',
        clear: () => set({ repeat: '' }),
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
  }, [section, selectedSubjects, selectedTopics, selectedYears, selectedKeys, repeatsOnly, status, q, facets, sections, availableTopics]) // eslint-disable-line react-hooks/exhaustive-deps

  const clearAll = () => {
    setResumedAt(null)
    set({
      section: '',
      secs: '',
      subject_id: '',
      topics: '',
      topic_id: '',
      status: '',
      years: '',
      year: '',
      keys: '',
      answer_status: written ? 'written' : '',
      repeat: '',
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

  const heading =
    selectedSubjects.length === 1 && pickedSubjectObjs[0]
      ? subjectName(pickedSubjectObjs[0].id, pickedSubjectObjs[0].title)
      : 'All ' + title + ' questions'

  const filterControls = (
    <>
      {sections.length > 1 && (
        <div className="fprac-group">
          <span className="fprac-label">Paper</span>
          <div className="fprac-seg is-full">
            <button
              type="button"
              aria-pressed={!section}
              className={!section ? 'is-on' : ''}
              onClick={() => set({ section: '', secs: '', subject_id: '', topics: '', topic_id: '' })}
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
                  set({ section: s.path, secs: '', subject_id: '', topics: '', topic_id: '' })
                }
              >
                {shortSection(s.title)}
              </button>
            ))}
          </div>
        </div>
      )}

      {(facets?.subjects.length ?? 0) > 1 && (
        <div className="fprac-group is-list">
          <span className="fprac-label">Section</span>
          {facets!.subjects.map((s) => {
            const on = selectedSubjects.includes(s.id)
            return (
              <button
                key={s.id}
                type="button"
                className="fprac-check"
                aria-pressed={on}
                onClick={() => toggleSubject(s.id)}
              >
                <span className={'fprac-box' + (on ? ' is-on' : '')} aria-hidden="true">
                  {on ? '✓' : ''}
                </span>
                <span className="fprac-grow">{subjectName(s.id, s.title)}</span>
                <span className="fprac-n">{s.questions.toLocaleString('en-IN')}</span>
              </button>
            )
          })}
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

      <div className="fprac-group is-list" role="radiogroup" aria-label="Your status">
        {family && (
          <div style={{ marginBottom: 10 }}>
            <span className="fprac-label">Exam pool</span>
            <div className="fprac-pills" style={{ marginTop: 6 }}>
              <button
                type="button"
                aria-pressed={includeFamily}
                className={'fprac-pill' + (includeFamily ? ' is-on' : '')}
                onClick={() => set({ scope: '' })}
              >
                Shared family
              </button>
              <button
                type="button"
                aria-pressed={!includeFamily}
                className={'fprac-pill' + (!includeFamily ? ' is-on' : '')}
                onClick={() => set({ scope: 'post' })}
              >
                This post only
              </button>
            </div>
          </div>
        )}
        <span className="fprac-label">Your status</span>
        {STATUS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={status === id}
            className="fprac-check"
            onClick={() => {
              if (id === 'all') restoredScopeRef.current = ''
              set({ status: id === 'all' ? '' : id })
            }}
          >
            <span className={'fprac-radio' + (status === id ? ' is-on' : '')} aria-hidden="true">
              <i />
            </span>
            {label}
          </button>
        ))}
      </div>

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

      {!written && (
        <div className="fprac-group is-list">
          <span className="fprac-label">Answer key</span>
          {KEYS.map(([id, label, help]) => {
            const on = selectedKeys.includes(id)
            return (
              <button
                key={id}
                type="button"
                className="fprac-check"
                aria-pressed={on}
                onClick={() => toggleKey(id)}
              >
                <span className={'fprac-box' + (on ? ' is-on' : '')} aria-hidden="true">
                  {on ? '✓' : ''}
                </span>
                <span className="fprac-grow fprac-two">
                  <b>{label}</b>
                  <small>{help}</small>
                </span>
              </button>
            )
          })}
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
    </>
  )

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
              placeholder="Search question text"
              aria-label="Search question text"
            />
          </label>
          <button
            type="button"
            className={'fprac-mob-btn' + (chips.length > 0 ? ' is-on' : '')}
            onClick={() => setSheetOpen(true)}
          >
            {chips.length > 0 ? `Filters · ${chips.length}` : 'Filters'}
          </button>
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
                      : { pool: id === 'mcq' ? 'practice' : 'all', answer_status: '' },
                  )
                }
              >
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Order" className="fprac-seg">
            {(
              [
                ['repeated', 'Paper order'],
                ['mixed', 'Mixed'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={order === id}
                className={order === id ? 'is-on' : ''}
                onClick={() => set({ order: id })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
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
              Clear all
            </button>
          )}
        </div>
      </div>

      <div className="fprac-grid">
        <aside className="fprac-rail" aria-label="Filters">
          {filterControls}
        </aside>

        <div className="fprac-list">
          <div className="fprac-head">
            <h2>{heading}</h2>
            {answered.n > 0 && (
              <span>
                {answered.n} answered this visit · {answered.right} right
              </span>
            )}
          </div>
          {error && (
            <p role="alert" className="fprac-error">
              {error}
            </p>
          )}
          {!page && loading && <div className="fexam-skel" style={{ height: 300 }} />}
          {resumedAt && isBookmarkableView && offset > 0 && page && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginBottom: 12,
                padding: '10px 14px',
                borderRadius: 12,
                border: '1px solid var(--hairline)',
                background: 'var(--paper)',
                fontSize: 13,
              }}
            >
              <span>
                Picked up where you left off at <strong>#{resumedAt.num.toLocaleString('en-IN')}</strong>
              </span>
              <button
                type="button"
                className="fexam-link-btn"
                onClick={() => {
                  clearModuleBookmark(bookmarkKey)
                  setResumedAt(null)
                  set({ offset: '' }, true)
                  top.current?.scrollIntoView({ block: 'start' })
                }}
              >
                Start from #1
              </button>
            </div>
          )}
          {status === 'unseen' && page && page.items.length > 0 && (
            <p className="fexam-muted" style={{ fontSize: 12.5, margin: '0 0 10px' }}>
              Showing next unattempted questions — answered items clear automatically while your <strong>All</strong> reading place stays saved.
            </p>
          )}
          {offset > 0 && page && (
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <button
                type="button"
                className="fexam-btn"
                onClick={() => jumpToNumber(Math.max(1, offset - PAGE + 1))}
              >
                ↑ Load earlier (#{Math.max(1, offset - PAGE + 1).toLocaleString('en-IN')}–#{offset.toLocaleString('en-IN')})
              </button>
            </div>
          )}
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
                  q={item}
                  num={offset + i + 1}
                  submit={(index) =>
                    submitAnswer(
                      item.id,
                      index,
                      'practice',
                      collectionId,
                      !(includeFamily && family) && ['udc', 'ldc', 'assistant'].includes(collectionId)
                        ? item.source_appearance?.paper_id || undefined
                        : undefined,
                      section || undefined,
                    )
                  }
                  onAnswered={(r) =>
                    r && setAnswered((a) => ({ n: a.n + 1, right: a.right + (r.correct ? 1 : 0) }))
                  }
                />
              </div>
            ))}
          </div>
          {page && !page.items.length && (
            <div className="fprac-empty">
              <span>
                {written
                  ? 'No written questions match these filters in this practice set.'
                  : status === 'unseen' && chips.length <= 1
                    ? 'You have answered every question here. Try “Got wrong” to revise.'
                    : 'No questions match these filters.'}
              </span>
              <button type="button" onClick={clearAll}>
                Clear filters
              </button>
            </div>
          )}
          {page && page.items.length > 0 && (
            <div ref={sentinelRef} className="fprac-pager" aria-live="polite" style={{ flexWrap: 'wrap', gap: 12 }}>
              <span>
                Showing {(offset + 1).toLocaleString('en-IN')}–{(offset + page.items.length).toLocaleString('en-IN')} of{' '}
                {total.toLocaleString('en-IN')}
              </span>
              {hasMore ? (
                <button type="button" disabled={loadingMore} onClick={loadMore}>
                  {loadingMore ? 'Loading more…' : 'Load 20 more'}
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
