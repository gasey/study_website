import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import {
  currentMock,
  getExamBookmarks,
  getGarden,
  getExamProgress,
  getProgressSummary,
  isLaterExamCollection,
  isSubjectModule,
  listCollections,
  moduleHref,
  type Collection,
  type ExamProgressSummary,
  type MockSession,
} from '../lib/api'
import { GARDEN_EXAMS, HIDDEN_WRAPPER_EXAMS, gardenExamFor } from '../lib/examModule'
import {
  EVENT_KINDS,
  calendarUpcoming,
  formatEventSchedule,
  indiaToday,
  type CalendarEvent,
} from '../lib/calendar'
import OfflineBanner from '../components/OfflineBanner'
import { accountContext } from '../lib/accountContext'
import { reviewRequest, reviewSession } from '../lib/review'
import { learningRequest, type ResumePage } from '../lib/learning'
import { useExamScope } from '../lib/examScope'
import { mockResumePath } from '../lib/sharedTests'
import { hydrateTrackedExams, useTrackedExamIds } from '../lib/trackedExams'
import { useIsStaff } from '../hooks/useIsStaff'
import {
  BOARDS,
  boardById,
  boardOfExam,
  boardsWithExams,
  chooseBoard,
  examCard,
  examHref,
  examMatches,
  useBoard,
  type ExamCard,
} from '../lib/examBoard'
import { cadreLabel, examCadre } from '../lib/examCadre'
import { isTechnicalExam } from '../lib/examTracks'
import { cachedQuestionSearch, searchQuestionsQuick, type QuickQuestionHit } from '../lib/questionSearch'

/** Focused MPSC Study Home:
 *  1. Compact search + Popular MPSC exams right at the top (no 91-exam dump;
 *     full directory lives cleanly at /exams).
 *  2. Main useful space: Upcoming MPSC Exams & Tentative Exam Dates (CMS-managed)
 *     paired with a compact side rail for "Continue where you left off",
 *     Your exams, and Today's current affairs. */

const POPULAR_EXAM_IDS = [
  'combined-prelims',
  'udc',
  'ldc',
  'group-b-gazetted',
  'group-b-non-gazetted',
  'assistant',
  'mes',
  'acf',
  'cooperative-audit-officer',
  'aao-t-w-aaao-field-facilitator-2',
] as const

const POPULAR_SHORT_TITLE: Record<string, string> = {
  'combined-prelims': 'MCS Prelims',
  udc: 'UDC',
  ldc: 'LDC',
  'group-b-gazetted': 'Group B · Gazetted',
  'group-b-non-gazetted': 'Group B · Non-Gazetted',
  assistant: 'Assistant Grade',
  mes: 'MES',
  acf: 'ACF (Forest & Agri)',
  'cooperative-audit-officer': 'Cooperative Audit (CAO)',
  'aao-t-w-aaao-field-facilitator-2': 'AAO',
}

const SAFE_RESUME_RE = /^\/(bank|exams|group-b|english|mizo|arithmetic|essay|library|tests|practice|revise|guides|subjects)([/?#]|$)/

const TOOLS = [
  { name: 'Atlas', line: 'Maps for rivers, peaks, borders and districts', img: '/images/discover/atlas.webp', to: '/atlas' },
  { name: 'Chronicle', line: 'A timeline of the dates exams keep asking', img: '/images/discover/chronicle.webp', to: '/chronicle' },
  { name: 'Stats', line: "India's ranks and key figures, kept up to date", img: '/images/discover/stats.webp', to: '/stats' },
]

interface Rewards {
  level: number
  lifetime_xp: number
  level_floor_xp: number
  next_level_xp: number
}

interface ContinueRow {
  title: string
  url: string
}

export default function FinnaHome() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const scope = useExamScope()
  const board = useBoard()
  const trackedIds = useTrackedExamIds()
  const isStaff = useIsStaff()
  const searchRef = useRef<HTMLInputElement>(null)

  const [exams, setExams] = useState<Collection[]>([])
  const [subjects, setSubjects] = useState<Collection[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [signedIn, setSignedIn] = useState(false)
  const [mock, setMock] = useState<MockSession | null>(null)
  const [resume, setResume] = useState<ContinueRow | null>(null)
  const [streak, setStreak] = useState<number | null>(null)
  const [garden, setGarden] = useState<{ exam: string; wilting: number; due: number } | null>(null)
  const [rewards, setRewards] = useState<Rewards | null>(null)
  const [brief, setBrief] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [questionHits, setQuestionHits] = useState<QuickQuestionHit[]>([])
  const [questionTotal, setQuestionTotal] = useState(0)
  const [questionSearching, setQuestionSearching] = useState(false)
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null)
  const [examProgress, setExamProgress] = useState<ExamProgressSummary[]>([])
  const [upcoming, setUpcoming] = useState<CalendarEvent[]>([])
  const [upcomingLoading, setUpcomingLoading] = useState(true)
  const [eventFilter, setEventFilter] = useState<'all' | 'exam' | 'deadline' | 'notification'>('all')

  useEffect(() => {
    let live = true
    setLoading(true)
    setFailed(false)
    listCollections()
      .then((rows) => {
        if (!live) return
        setExams(rows.filter((c) => c.kind === 'exam' && !isLaterExamCollection(c) && !HIDDEN_WRAPPER_EXAMS.has(c.id)))
        setSubjects(rows.filter(isSubjectModule))
        setLastLoadedAt(Date.now())
      })
      .catch(() => {
        if (live) setFailed(true)
      })
      .finally(() => {
        if (live) setLoading(false)
      })

    void getExamBookmarks()
      .then((saved) => hydrateTrackedExams(saved.collection_ids, saved.primary_collection_id))
      .catch(() => {})

    void accountContext()
      .then(async (a) => {
        if (!live) return
        setSignedIn(a.authenticated)
        if (!a.authenticated) return
        void currentMock()
          .then((m) => live && setMock(m))
          .catch(() => {})
        void getExamProgress()
          .then((rows) => live && setExamProgress(rows))
          .catch(() => {})
        void getProgressSummary()
          .then((p) => live && setStreak(p.current_streak))
          .catch(() => {})
        void getExamBookmarks()
          .then((saved) => {
            const exam = GARDEN_EXAMS.find((e) => e.id === gardenExamFor(saved.primary_collection_id)) || GARDEN_EXAMS[0]
            return getGarden(exam.sections.map((x) => x.gardenId)).then((g) => {
              if (live) setGarden({ exam: exam.id, wilting: g.sections.filter((x) => x.wilting).length, due: g.sections.reduce((n, x) => n + x.due, 0) })
            })
          })
          .catch(() => {})
        void reviewRequest<Rewards>('/rewards/me')
          .then((r) => live && setRewards(r))
          .catch(() => {})
        const s = await reviewSession()
        const r = await learningRequest<ResumePage>('/resume?exam_scope=' + scope, s.user_id)
        const first = (r.items || []).find((i) => i.kind !== 'desk' && SAFE_RESUME_RE.test(i.url))
        if (live && first) {
          setResume({ title: [first.title, first.detail].filter(Boolean).join(' · '), url: first.url })
        }
      })
      .catch(() => {})

    return () => {
      live = false
    }
  }, [scope, retry])

  useEffect(() => {
    const refresh = () => setRetry((n) => n + 1)
    window.addEventListener('ism-auth-change', refresh)
    return () => window.removeEventListener('ism-auth-change', refresh)
  }, [])

  useEffect(() => {
    if (!signedIn) return
    let live = true
    fetch('/api/current-affairs/daily-brief')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { brief?: { summary?: string; facts?: { text: string }[] } | null } | null) => {
        if (!live || !json?.brief) return
        const line = json.brief.facts?.[0]?.text || json.brief.summary || ''
        setBrief(line.trim() || "Today's Mizoram and national briefs")
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [signedIn])

  useEffect(() => {
    let live = true
    setUpcomingLoading(true)
    calendarUpcoming(undefined, 30)
      .then((r) => {
        if (live) setUpcoming(r.items || [])
      })
      .catch(() => {})
      .finally(() => {
        if (live) setUpcomingLoading(false)
      })
    return () => {
      live = false
    }
  }, [retry])

  useEffect(() => {
    setQuery('')
  }, [board])

  const current = boardById(board)
  const liveBoards = useMemo(() => boardsWithExams(exams), [exams])
  const cards = useMemo(() => exams.filter((e) => boardOfExam(e) === board).map(examCard), [exams, board])
  const q = query.trim()

  const searchResults = useMemo(() => {
    if (!q) return []
    return cards.filter((c) => examMatches(c, q)).slice(0, 12)
  }, [cards, q])

  useEffect(() => {
    if (q.length < 2) {
      setQuestionHits([])
      setQuestionTotal(0)
      setQuestionSearching(false)
      return
    }
    const cached = cachedQuestionSearch(q, 6)
    if (cached) {
      setQuestionHits(cached.items)
      setQuestionTotal(cached.total)
      setQuestionSearching(false)
      return
    }
    const abort = new AbortController()
    setQuestionSearching(true)
    const timer = window.setTimeout(() => {
      searchQuestionsQuick(q, { limit: 6, signal: abort.signal })
        .then((res) => {
          if (!abort.signal.aborted) {
            setQuestionHits(res.items)
            setQuestionTotal(res.total)
          }
        })
        .catch(() => {
          if (!abort.signal.aborted) {
            setQuestionHits([])
            setQuestionTotal(0)
          }
        })
        .finally(() => {
          if (!abort.signal.aborted) setQuestionSearching(false)
        })
    }, 180)
    return () => {
      window.clearTimeout(timer)
      abort.abort()
    }
  }, [q, scope])

  const popularCards = useMemo(() => {
    const byId = new Map(cards.map((c) => [c.exam.id, c]))
    return POPULAR_EXAM_IDS.map((id) => byId.get(id)).filter((c): c is ExamCard => Boolean(c))
  }, [cards])

  const mine = useMemo(
    () =>
      signedIn
        ? trackedIds
            .map((id) => cards.find((c) => c.exam.id === id))
            .filter((c): c is ExamCard => !!c)
            .slice(0, 5)
        : [],
    [signedIn, trackedIds, cards],
  )

  const progressById = useMemo(() => new Map(examProgress.map((p) => [p.collection_id, p])), [examProgress])

  const filteredUpcoming = useMemo(() => {
    if (eventFilter === 'all') return upcoming
    if (eventFilter === 'notification') {
      return upcoming.filter((e) => e.kind === 'notification' || e.kind === 'admit_card' || e.kind === 'answer_key' || e.kind === 'result')
    }
    return upcoming.filter((e) => e.kind === eventFilter)
  }, [upcoming, eventFilter])

  const nextDateById = useMemo(() => {
    const today = indiaToday()
    const out = new Map<string, string>()
    for (const e of upcoming) {
      if (!e.collection_id || out.has(e.collection_id)) continue
      if (e.date_precision === 'exact' && e.starts_on && e.starts_on >= today) {
        const days = Math.round((Date.parse(e.starts_on + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000)
        out.set(e.collection_id, days === 0 ? 'Today' : `In ${days}d`)
      } else {
        out.set(e.collection_id, formatEventSchedule(e))
      }
    }
    return out
  }, [upcoming])

  const continueRow: ContinueRow | null = mock
    ? { title: 'Timed test in progress · ' + mock.questions.length + ' questions', url: mockResumePath(mock) }
    : resume

  const xpPct =
    rewards && rewards.next_level_xp > rewards.level_floor_xp
      ? Math.max(0, Math.min(100, ((rewards.lifetime_xp - rewards.level_floor_xp) / (rewards.next_level_xp - rewards.level_floor_xp)) * 100))
      : null

  // Previously shared links into the old Home's community and feed views keep working.
  if (params.has('section') || params.has('tab') || params.has('discussion')) {
    const next = new URLSearchParams(params)
    next.delete('section')
    return <Navigate replace to={'/community?' + next} />
  }
  if (params.get('view') === 'feed') return <Navigate replace to="/community" />

  return (
    <div className="fhome fhome--v2">
      <OfflineBanner lastLoadedAt={lastLoadedAt} onRetry={() => setRetry((n) => n + 1)} retrying={loading} />

      {/* Compact Top Search + Board Bar */}
      <section className="fhome-top">
        <div className="fhome-top-head">
          <div>
            <h1>{signedIn ? 'MPSC Study Hub' : 'Prepare for your ' + current.label + ' exam'}</h1>
            <p>Jump straight into popular exams, check upcoming dates, or browse the full directory.</p>
          </div>
          <div role="tablist" aria-label="Exam board" className="fhome-boards fhome-boards--compact">
            {BOARDS.map((b) => {
              const disabled = !liveBoards.has(b.id)
              return (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={b.id === board}
                  disabled={disabled}
                  title={disabled ? b.label + ' exams are coming soon' : undefined}
                  className={'fhome-board' + (b.id === board ? ' is-active' : '')}
                  onClick={() => chooseBoard(b.id)}
                >
                  <span className="fhome-board-label">{b.label}</span>
                  <span className="fhome-board-sub">{disabled ? 'Soon' : b.sub}</span>
                </button>
              )
            })}
          </div>
        </div>

        <form
          className="fhome-search fhome-search--compact"
          onSubmit={(e) => {
            e.preventDefault()
            if (q.length >= 2) {
              navigate('/search?' + new URLSearchParams({ q, category: searchResults.length ? 'all' : 'questions' }))
            }
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className="sr-only">Search exams or questions</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search exams or questions: MCS, UDC, Article 371G, Mizoram…"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              className="fhome-clear"
              onClick={() => {
                setQuery('')
                searchRef.current?.focus()
              }}
            >
              ×
            </button>
          )}
        </form>
      </section>

      {/* Live Search Results (only when typing) */}
      {q ? (
        <div className="fhome-search-results">
          {searchResults.length > 0 && (
            <section className="fhome-section" aria-label="Matching exams">
              <div className="fhome-section-head">
                <h2 className="fhome-eyebrow">Matching exams ({searchResults.length})</h2>
                <Link to={'/exams?q=' + encodeURIComponent(q)} className="fhome-head-link">
                  View all in Exam Directory →
                </Link>
              </div>
              <div className="fhome-pop-grid">
                {searchResults.map((c) => {
                  const cadre = examCadre(c.exam.id, c.exam.title)
                  const tech = isTechnicalExam(c.exam.id, c.exam.title)
                  return (
                    <Link key={c.exam.id} to={examHref(c.exam)} className="fhome-pop-card">
                      <span className={'fh-stamp fhome-stamp fh-slot-' + c.slot}>{c.short}</span>
                      <span className="fhome-card-body">
                        <span className="fhome-pop-title">{c.exam.title}</span>
                        <span className="fhome-card-sub">
                          <span className={'fhome-cadre-tag is-' + cadre}>{cadreLabel(cadre)}</span>
                          {tech && <span className="fhome-tech-tag">Technical</span>}
                        </span>
                      </span>
                    </Link>
                  )
                })}
              </div>
            </section>
          )}

          {q.length >= 2 && (
            <section className="fhome-section" aria-label="Matching questions" aria-busy={questionSearching}>
              <div className="fhome-section-head">
                <h2 className="fhome-eyebrow">
                  Matching questions{questionTotal > 0 ? ` (${questionTotal.toLocaleString('en-IN')})` : ''}
                </h2>
                <Link
                  to={'/search?' + new URLSearchParams({ q, category: 'questions' })}
                  className="fhome-head-link"
                >
                  {questionTotal > questionHits.length
                    ? `See all ${questionTotal.toLocaleString('en-IN')} questions →`
                    : 'Open full search →'}
                </Link>
              </div>
              {questionSearching && questionHits.length === 0 ? (
                <div className="fhome-q-list" aria-hidden="true">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="fhome-q-row fhome-skel" />
                  ))}
                </div>
              ) : questionHits.length > 0 ? (
                <div className="fhome-q-list">
                  {questionHits.map((hit) => (
                    <Link key={hit.id} to={hit.url} className="fhome-q-row">
                      <span className="fhome-q-stem">{hit.title}</span>
                      <span className="fhome-q-meta">
                        <span>{hit.meta}</span>
                        <span aria-hidden="true">→</span>
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="fhome-note">
                  {'No question matches “' + q + '”. '}
                  <Link to={'/search?q=' + encodeURIComponent(q)}>Search notes, exams and guides →</Link>
                </p>
              )}
            </section>
          )}

          {q.length < 2 && searchResults.length === 0 && (
            <p className="fhome-note">Keep typing (2+ characters) to search questions across the bank.</p>
          )}
        </div>
      ) : (
        <>
          {/* 1. Popular MPSC Exams right at the top */}
          <section className="fhome-section" aria-labelledby="home-popular-heading" aria-busy={loading}>
            <div className="fhome-section-head">
              <h2 id="home-popular-heading" className="fhome-eyebrow">
                Popular MPSC exams
              </h2>
              <Link to="/exams" className="fhome-head-link">
                Browse all {exams.length > 0 ? exams.length : ''} exams →
              </Link>
            </div>

            {failed && exams.length === 0 ? (
              <p className="fhome-note">
                Exams could not load.{' '}
                <button type="button" className="fhome-link" onClick={() => setRetry((n) => n + 1)}>
                  Try again
                </button>
              </p>
            ) : loading && popularCards.length === 0 ? (
              <div className="fhome-pop-grid">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="fhome-pop-card fhome-skel" aria-hidden="true" />
                ))}
              </div>
            ) : (
              <div className="fhome-pop-grid">
                {popularCards.map((c) => {
                  const cadre = examCadre(c.exam.id, c.exam.title)
                  const tech = isTechnicalExam(c.exam.id, c.exam.title)
                  const nextLabel = nextDateById.get(c.exam.id)
                  return (
                    <Link key={c.exam.id} to={examHref(c.exam)} className="fhome-pop-card">
                      <span className={'fh-stamp fhome-stamp fh-slot-' + c.slot}>{c.short}</span>
                      <span className="fhome-card-body">
                        <span className="fhome-pop-title">
                          {POPULAR_SHORT_TITLE[c.exam.id] || c.exam.title}
                        </span>
                        <span className="fhome-card-sub">
                          <span className={'fhome-cadre-tag is-' + cadre}>{cadreLabel(cadre)}</span>
                          {tech && <span className="fhome-tech-tag">Technical</span>}
                          {nextLabel && <span className="fhome-date-chip">{nextLabel}</span>}
                        </span>
                      </span>
                    </Link>
                  )
                })}
              </div>
            )}

            {/* Clean Directory Shortcut Row (Gazetted / Non-Gazetted / Technical / LDE) */}
            <div className="fhome-dir-bar" role="navigation" aria-label="Browse exam directory by category">
              <Link to="/exams" className="fhome-dir-pill is-primary">
                All exams →
              </Link>
              <Link to="/exams?track=non-technical&exam_filter=gazetted" className="fhome-dir-pill">
                Gazetted
              </Link>
              <Link to="/exams?track=non-technical&exam_filter=non-gazetted" className="fhome-dir-pill">
                Non-Gazetted
              </Link>
              <Link to="/exams?track=technical" className="fhome-dir-pill">
                Technical (Engg, Health, Agri, Law)
              </Link>
              <Link to="/exams?exam_filter=lde" className="fhome-dir-pill">
                Departmental (LDE)
              </Link>
            </div>
          </section>

          {/* 2. Main Useful Board: Upcoming Exams & Tentative Dates + Compact Study Sidebar */}
          <div className="fhome-board-grid">
            {/* Left Main: Upcoming MPSC Exams & Tentative Exam Dates */}
            <section className="fhome-panel" aria-labelledby="home-upcoming-heading">
              <div className="fhome-panel-head">
                <div>
                  <span className="fhome-eyebrow fhome-eyebrow--link">MPSC Schedule</span>
                  <h2 id="home-upcoming-heading" className="fhome-panel-title">
                    Upcoming exams &amp; dates
                  </h2>
                </div>
                <div className="fhome-panel-actions">
                  {isStaff && (
                    <Link to="/admin/bank?tab=calendar" className="fhome-staff-edit">
                      ✎ Manage dates
                    </Link>
                  )}
                  <Link to="/calendar" className="fhome-head-link">
                    Full calendar →
                  </Link>
                </div>
              </div>

              <div className="fhome-filter-row" role="group" aria-label="Filter upcoming schedule">
                {(
                  [
                    ['all', 'All'],
                    ['exam', 'Exam dates'],
                    ['deadline', 'Deadlines'],
                    ['notification', 'Notices & keys'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={eventFilter === k}
                    className={'fhome-cadre-pill' + (eventFilter === k ? ' is-active' : '')}
                    onClick={() => setEventFilter(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {upcomingLoading ? (
                <p className="fhome-empty-inline">Loading upcoming exam dates…</p>
              ) : filteredUpcoming.length === 0 ? (
                <div className="fhome-empty-box">
                  <p>No upcoming dates in this category yet.</p>
                  {isStaff ? (
                    <Link to="/admin/bank?tab=calendar" className="fhome-head-link">
                      + Add an upcoming exam date in CMS →
                    </Link>
                  ) : (
                    <Link to="/calendar" className="fhome-head-link">
                      View all MPSC notices &amp; past deadlines →
                    </Link>
                  )}
                </div>
              ) : (
                <div className="fhome-upcoming-list">
                  {filteredUpcoming.slice(0, 8).map((ev) => {
                    const sched = formatEventSchedule(ev)
                    const isTentative = Boolean(ev.tentative)
                    return (
                      <article
                        key={ev.id}
                        className={'fhome-event-row' + (ev.pinned ? ' is-pinned' : '')}
                      >
                        <div className={'fhome-event-date' + (isTentative ? ' is-tentative' : '')}>
                          <span className="fhome-event-when">{sched}</span>
                          <span className="fhome-event-status">
                            {isTentative ? 'Tentative' : EVENT_KINDS[ev.kind]}
                          </span>
                        </div>

                        <div className="fhome-event-body">
                          <div className="fhome-event-top">
                            <h3 className="fhome-event-title">{ev.title}</h3>
                            {ev.vacancies && (
                              <span className="fhome-event-tag">{ev.vacancies}</span>
                            )}
                          </div>
                          {ev.summary && (
                            <p className="fhome-event-summary">{ev.summary}</p>
                          )}
                          <div className="fhome-event-meta">
                            <span>{EVENT_KINDS[ev.kind]}</span>
                            {ev.source_url && (
                              <a
                                href={ev.source_url}
                                target="_blank"
                                rel="noreferrer"
                                className="fhome-event-src"
                              >
                                MPSC source ↗
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="fhome-event-cta">
                          {ev.collection_id ? (
                            <Link
                              to={'/exams/' + encodeURIComponent(ev.collection_id)}
                              className="fhome-event-btn"
                            >
                              Practise →
                            </Link>
                          ) : (
                            <Link to={'/calendar?event=' + encodeURIComponent(ev.id)} className="fhome-event-btn is-quiet">
                              Details →
                            </Link>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            {/* Right Sidebar: Continue Where You Left Off + Your Exams + Daily Brief */}
            <aside className="fhome-side-col" aria-label="Your study activity">
              {signedIn && continueRow && (
                <section className="fhome-side-card fhome-side-card--continue" aria-label="Continue studying">
                  <div className="fhome-side-head">
                    <span className="fhome-eyebrow fhome-eyebrow--link">Continue where you left off</span>
                    {streak !== null && streak > 0 && (
                      <span className="fhome-streak">{'★ ' + streak + 'd'}</span>
                    )}
                  </div>
                  <div className="fhome-side-resume-title">{continueRow.title}</div>
                  {(rewards || garden) && (
                    <div className="fhome-continue-meta">
                      {rewards && (
                        <span className="fhome-level">
                          {'LV ' + rewards.level}
                          {xpPct !== null && (
                            <span className="fhome-xp" aria-label={Math.round(xpPct) + '% to next level'}>
                              <span style={{ width: xpPct + '%' }} />
                            </span>
                          )}
                        </span>
                      )}
                      {garden && (
                        <Link to={'/garden?exam=' + garden.exam} className="fhome-garden">
                          {'Garden' + (garden.wilting ? ` · ${garden.wilting} wilting` : garden.due ? ` · ${garden.due} due` : '')}
                        </Link>
                      )}
                    </div>
                  )}
                  <Link to={continueRow.url} className="fhome-primary fhome-primary--full">
                    Resume practice →
                  </Link>
                </section>
              )}

              {mine.length > 0 && (
                <section className="fhome-side-card" aria-label="Your saved exams">
                  <div className="fhome-side-head">
                    <h2 className="fhome-eyebrow">Your exams</h2>
                    <Link to="/exams?exam_filter=saved" className="fhome-head-link">
                      Manage
                    </Link>
                  </div>
                  <div className="fhome-mine-list">
                    {mine.map((c) => (
                      <Link key={c.exam.id} to={examHref(c.exam)} className="fhome-mine-row">
                        <span className={'fh-stamp fh-slot-' + c.slot}>{c.short}</span>
                        <span className="fhome-card-body">
                          <span className="fhome-mine-title">{c.exam.title}</span>
                          <MineMeta progress={progressById.get(c.exam.id)} next={nextDateById.get(c.exam.id)} />
                        </span>
                        <span className="fhome-card-go" aria-hidden="true">→</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {signedIn && brief && (
                <Link to="/daily-brief" className="fhome-side-card fhome-side-card--brief">
                  <span className="fhome-eyebrow fhome-eyebrow--rose">Today's current affairs</span>
                  <span className="fhome-brief-copy">{brief}</span>
                  <span className="fhome-head-link">Read daily brief →</span>
                </Link>
              )}

              {!signedIn && (
                <section className="fhome-side-card">
                  <span className="fhome-eyebrow fhome-eyebrow--link">Save your progress</span>
                  <p className="fhome-side-note">
                    Sign in to pin your MPSC exams, track accuracy across papers, and resume right where you stopped.
                  </p>
                  <Link to="/login" className="fhome-primary fhome-primary--full">
                    Sign in free →
                  </Link>
                </section>
              )}
            </aside>
          </div>

          {/* 3. Study by Subject & Study Tools */}
          {board === 'mpsc' && subjects.length > 0 && (
            <nav className="fhome-subjects" aria-label="Subjects for every exam">
              <span>Study by subject (with concept guides):</span>
              {subjects.map((s) => (
                <Link key={s.id} to={moduleHref(s)} className="fhome-subject">
                  {s.title}
                </Link>
              ))}
            </nav>
          )}

          {board === 'mpsc' && (
            <section className="fhome-section">
              <h2 className="fhome-eyebrow">Study tools for every exam</h2>
              <div className="fhome-tools">
                {TOOLS.map((t) => (
                  <Link key={t.to} to={t.to} className="fhome-tool">
                    <span className="fhome-tool-img" style={{ backgroundImage: `url('${t.img}')` }} aria-hidden="true" />
                    <span className="fhome-tool-copy">
                      <span className="fhome-tool-name">{t.name}</span>
                      <span className="fhome-tool-line">{t.line}</span>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function MineMeta({ progress, next }: { progress?: ExamProgressSummary; next?: string }) {
  const parts: string[] = []
  if (progress && progress.answered > 0) {
    parts.push(progress.answered + ' answered · ' + Math.round((progress.correct / progress.answered) * 100) + '% right')
  }
  if (next) parts.push(next)
  if (!parts.length) return null
  return <span className="fhome-mine-meta">{parts.join(' · ')}</span>
}
