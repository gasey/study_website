import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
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
import { GARDEN_EXAMS, gardenExamFor } from '../lib/examModule'
import { calendarRead, indiaToday, type CalendarEvent } from '../lib/calendar'
import OfflineBanner from '../components/OfflineBanner'
import { accountContext } from '../lib/accountContext'
import { reviewRequest, reviewSession } from '../lib/review'
import { learningRequest, type ResumePage } from '../lib/learning'
import { useExamScope } from '../lib/examScope'
import { mockResumePath } from '../lib/sharedTests'
import { hydrateTrackedExams, useTrackedExamIds } from '../lib/trackedExams'
import {
  BOARDS,
  boardById,
  boardOfExam,
  boardsWithExams,
  chooseBoard,
  examCard,
  examHref,
  examMatches,
  groupExamCards,
  useBoard,
  type ExamCard,
} from '../lib/examBoard'
import { cadreLabel, examCadre, type ExamCadre } from '../lib/examCadre'

/** Simplified Home (design_handoff_finna_redesign → "Finna Home Simplified").
 *  It asks one question: which exam? Everything else is secondary. */

const GROUP_ROWS = 6
const SAFE_RESUME_RE = /^\/(bank|exams|group-b|english|mizo|arithmetic|essay|library|tests|practice|revise|guides)([/?#]|$)/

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
  const scope = useExamScope()
  const board = useBoard()
  const trackedIds = useTrackedExamIds()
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
  const [cadreFilter, setCadreFilter] = useState<'direct' | ExamCadre>('direct')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [mobOpen, setMobOpen] = useState<Record<string, boolean>>({ clerical: true, 'civil-services': true })
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null)
  // Salvaged from the old Home: per-exam progress and the next dated event, shown on "Your exams".
  const [examProgress, setExamProgress] = useState<ExamProgressSummary[]>([])
  const [events, setEvents] = useState<CalendarEvent[]>([])

  useEffect(() => {
    let live = true
    setLoading(true)
    setFailed(false)
    listCollections()
      .then((rows) => {
        if (!live) return
        setExams(rows.filter((c) => c.kind === 'exam' && !isLaterExamCollection(c)))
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
        // Finna Garden chip: the main exam's garden, read-only (/me/garden).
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
    const today = indiaToday()
    const end = new Date(Date.parse(today + 'T12:00:00Z') + 365 * 86400000).toISOString().slice(0, 10)
    calendarRead<{ items: CalendarEvent[] }>(`/calendar/events?start=${today}&end=${end}&limit=100`)
      .then((r) => live && setEvents(r.items || []))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  // Selecting a board clears the search.
  useEffect(() => {
    setQuery('')
  }, [board])

  const current = boardById(board)
  const liveBoards = useMemo(() => boardsWithExams(exams), [exams])
  const cards = useMemo(() => exams.filter((e) => boardOfExam(e) === board).map(examCard), [exams, board])
  const q = query.trim()
  const filtered = useMemo(() => {
    const wantsLdeSearch = /\b(lde|departmental|promotion)\b/i.test(q)
    return cards.filter((c) => {
      const cadre = examCadre(c.exam.id, c.exam.title)
      if (!q) {
        if (cadreFilter === 'direct' && cadre === 'lde') return false
        if (cadreFilter !== 'direct' && cadre !== cadreFilter) return false
      } else if (cadreFilter === 'direct' && cadre === 'lde' && !wantsLdeSearch) {
        return false
      } else if (cadreFilter !== 'direct' && cadre !== cadreFilter) {
        return false
      }
      return examMatches(c, q)
    })
  }, [cards, q, cadreFilter])
  const groups = useMemo(() => groupExamCards(filtered), [filtered])
  const tracked = useMemo(() => new Set(trackedIds), [trackedIds])
  const mine = useMemo(
    () =>
      signedIn && !q
        ? trackedIds.map((id) => cards.find((c) => c.exam.id === id)).filter((c): c is ExamCard => !!c)
        : [],
    [signedIn, q, trackedIds, cards],
  )

  const progressById = useMemo(() => new Map(examProgress.map((p) => [p.collection_id, p])), [examProgress])
  const nextDateById = useMemo(() => {
    const today = indiaToday()
    const out = new Map<string, { label: string; days: number }>()
    const sorted = events
      .filter((e) => e.collection_id && e.starts_on && e.starts_on >= today && (e.kind === 'exam' || e.kind === 'deadline'))
      .sort((a, b) => (a.starts_on || '').localeCompare(b.starts_on || ''))
    for (const e of sorted) {
      if (out.has(e.collection_id!)) continue
      const days = Math.round((Date.parse(e.starts_on + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000)
      out.set(e.collection_id!, { label: e.kind === 'exam' ? 'Exam' : 'Last date', days })
    }
    return out
  }, [events])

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
    <div className="fhome">
      <OfflineBanner lastLoadedAt={lastLoadedAt} onRetry={() => setRetry((n) => n + 1)} retrying={loading} />
      {signedIn && continueRow && (
        <section className="fhome-continue" aria-label="Continue">
          <div className="fhome-continue-text">
            <span className="fhome-eyebrow fhome-eyebrow--link">Continue where you left off</span>
            <span className="fhome-continue-title">{continueRow.title}</span>
          </div>
          {(streak !== null && streak > 0) || rewards || garden ? (
            <div className="fhome-continue-meta">
              {streak !== null && streak > 0 && <span className="fhome-streak">{'★ ' + streak + 'd streak'}</span>}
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
                  {'Garden' + (garden.wilting ? ` · ${garden.wilting} wilting` : garden.due ? ` · ${garden.due} to water` : '')}
                </Link>
              )}
            </div>
          ) : null}
          <Link to={continueRow.url} className="fhome-primary">
            Resume →
          </Link>
        </section>
      )}

      <section className="fhome-hero">
        <h1>{signedIn ? 'What are you studying today?' : 'Prepare for your ' + current.label + ' exam'}</h1>
        <p>Choose your exam to open its syllabus, past papers, practice and mock tests.</p>
        <div role="tablist" aria-label="Exam board" className="fhome-boards">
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
                <span className="fhome-board-sub">{disabled ? 'Coming soon' : b.sub}</span>
              </button>
            )
          })}
        </div>
        <label className="fhome-search">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className="sr-only">Search exams</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={current.hint}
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
        </label>
        <div className="fhome-cadres" role="group" aria-label="Filter by cadre">
          {(
            [
              ['direct', 'All direct'],
              ['gazetted', 'Gazetted'],
              ['non-gazetted', 'Non-Gazetted'],
              ['lde', 'LDE (Promotion)'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={cadreFilter === id}
              className={'fhome-cadre-pill' + (cadreFilter === id ? ' is-active' : '') + (id === 'lde' ? ' is-lde' : '')}
              onClick={() => setCadreFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {mine.length > 0 && (
        <section className="fhome-section">
          <h2 className="fhome-eyebrow fhome-eyebrow--link">Your exams</h2>
          <div className="fhome-grid">
            {mine.map((c) => (
              <Link key={c.exam.id} to={examHref(c.exam)} className="fhome-card fhome-card--mine">
                <span className={'fh-stamp fhome-stamp fh-slot-' + c.slot}>{c.short}</span>
                <span className="fhome-card-body">
                  <span className="fhome-card-title">{c.exam.title}</span>
                  <MineMeta progress={progressById.get(c.exam.id)} next={nextDateById.get(c.exam.id)} />
                </span>
                <span className="fhome-card-go" aria-hidden="true">
                  →
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="fhome-groups" aria-busy={loading}>
        {loading && exams.length === 0 && <p className="fhome-note">Loading exams…</p>}
        {failed && exams.length === 0 && (
          <p className="fhome-note">
            Exams could not load.{' '}
            <button type="button" className="fhome-link" onClick={() => setRetry((n) => n + 1)}>
              Try again
            </button>
          </p>
        )}
        {groups.map((g) => {
          const open = !!q || expanded[g.id]
          const shown = open ? g.cards : g.cards.slice(0, GROUP_ROWS)
          const accOpen = !!q || !!mobOpen[g.id]
          return (
            <div key={g.id} className={'fhome-section fhome-cat' + (accOpen ? ' is-open' : '')}>
              <h2 className="fhome-eyebrow fhome-cat-desk">{g.label}</h2>
              <button
                type="button"
                className="fhome-cat-mob"
                aria-expanded={accOpen}
                onClick={() => setMobOpen((prev) => ({ ...prev, [g.id]: !accOpen }))}
              >
                <span>{g.label}</span>
                <span className="fhome-cat-count">{g.cards.length}</span>
                <span className="fhome-cat-chev" aria-hidden="true">›</span>
              </button>
              <div className="fhome-cat-body">
                <div className="fhome-grid">
                  {shown.map((c) => {
                    const cadre = examCadre(c.exam.id, c.exam.title)
                    return (
                      <Link key={c.exam.id} to={examHref(c.exam)} className="fhome-card">
                        <span className={'fh-stamp fhome-stamp fh-slot-' + c.slot}>{c.short}</span>
                        <span className="fhome-card-body">
                          <span className="fhome-card-title">{c.exam.title}</span>
                          <span className="fhome-card-sub">
                            <span className={'fhome-cadre-tag is-' + cadre}>{cadreLabel(cadre)}</span>
                            {signedIn && tracked.has(c.exam.id) && <span className="fhome-tracking">✓ Tracking</span>}
                          </span>
                        </span>
                      </Link>
                    )
                  })}
                </div>
                {g.cards.length > GROUP_ROWS && !q && (
                  <button
                    type="button"
                    className="fhome-more"
                    aria-expanded={open}
                    onClick={() => setExpanded((prev) => ({ ...prev, [g.id]: !prev[g.id] }))}
                  >
                    {open ? 'Show fewer' : 'Show all ' + g.cards.length + ' ' + g.label.toLowerCase() + ' exams'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {!loading && q && filtered.length === 0 && (
          <p className="fhome-note">
            {'No exam matches “' + q + '”. '}
            <Link to={'/search?q=' + encodeURIComponent(q)}>Search questions and guides instead →</Link>
          </p>
        )}
      </section>

      {signedIn && !q && brief && (
        <Link to="/daily-brief" className="fhome-today">
          <span className="fhome-eyebrow fhome-eyebrow--rose">Today's current affairs</span>
          <span className="fhome-today-title">{brief}</span>
          <span className="fhome-today-go">Read →</span>
        </Link>
      )}

      {!q && board === 'mpsc' && (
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

      {!q && board === 'mpsc' && subjects.length > 0 && (
        <nav className="fhome-subjects" aria-label="Subjects for every exam">
          <span>Or study a subject for every exam:</span>
          {subjects.map((s) => (
            <Link key={s.id} to={moduleHref(s)} className="fhome-subject">
              {s.title}
            </Link>
          ))}
        </nav>
      )}
    </div>
  )
}

function MineMeta({ progress, next }: { progress?: ExamProgressSummary; next?: { label: string; days: number } }) {
  const parts: string[] = []
  if (progress && progress.answered > 0) {
    parts.push(progress.answered + ' answered · ' + Math.round((progress.correct / progress.answered) * 100) + '% right')
  }
  if (next) parts.push(next.days === 0 ? next.label + ' today' : next.label + ' in ' + next.days + (next.days === 1 ? ' day' : ' days'))
  if (!parts.length) return null
  return <span className="fhome-mine-meta">{parts.join(' · ')}</span>
}
