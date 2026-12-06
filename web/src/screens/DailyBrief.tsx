import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

export interface DailyBriefFact {
  id: string
  topic?: string
  text: string
}

export interface DailyBriefMcq {
  id: string
  question: string
  options: string[]
  correct_index: number
  explanation?: string
}

export interface DailyBriefSource {
  title: string
  url: string
  kind?: string
  published_at?: string | null
}

export interface DailyBriefData {
  brief_id: string
  cadence: 'daily' | 'weekly'
  period_start: string | null
  period_end: string | null
  generated_at: string | null
  summary: string
  facts: DailyBriefFact[]
  mcqs: DailyBriefMcq[]
  sources: DailyBriefSource[]
}

export interface DayReleaseItem {
  id: string
  feed_id: string
  feed_label: string
  title: string
  url: string
  published_at: string | null
}

export interface AvailableDateItem {
  date: string
  has_brief: boolean
  facts_count: number
  mcqs_count: number
  official_count: number
}

export interface DailyBriefArchiveItem {
  brief_id: string
  cadence: 'daily' | 'weekly'
  period_start: string | null
  period_end: string | null
  facts_count: number
  mcqs_count: number
}

export interface DailyBriefResponse {
  selected_date: string
  today_date: string
  cadence: 'daily' | 'weekly'
  prev_date: string | null
  next_date: string | null
  brief: DailyBriefData | null
  day_releases: DayReleaseItem[]
  available_dates: AvailableDateItem[]
  archive: DailyBriefArchiveItem[]
}

const LETTERS = ['A', 'B', 'C', 'D', 'E']

function fmtDate(iso: string | null): string {
  if (!iso) return ''
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return iso
  }
}

function fmtShortDay(iso: string): string {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
    })
  } catch {
    return iso
  }
}

function fmtMonth(ym: string): string {
  try {
    return new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', {
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return ym
  }
}

function agencyGroup(feedId: string): 'dipr' | 'pib' | 'air' | 'rbi' {
  if (feedId === 'mizoram-dipr') return 'dipr'
  if (feedId === 'pib-releases') return 'pib'
  if (feedId.startsWith('air-')) return 'air'
  return 'rbi'
}

export default function DailyBrief() {
  const [params, setParams] = useSearchParams()
  const dayParam = params.get('date') || ''
  const briefIdParam = params.get('id') || ''
  const [data, setData] = useState<DailyBriefResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'facts' | 'mcqs' | 'releases'>('facts')
  const [monthFilter, setMonthFilter] = useState<string>('all')
  const [agencyFilter, setAgencyFilter] = useState<'all' | 'dipr' | 'pib' | 'air' | 'rbi'>('all')
  const [search, setSearch] = useState('')
  const [answers, setAnswers] = useState<Record<string, number>>({})

  useEffect(() => {
    let live = true
    setLoading(true)
    const q = new URLSearchParams()
    if (briefIdParam) q.set('brief_id', briefIdParam)
    else if (dayParam) q.set('day', dayParam)
    const qs = q.toString() ? `?${q.toString()}` : ''
    fetch(`/api/current-affairs/daily-brief${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: DailyBriefResponse | null) => {
        if (!live) return
        setData(json)
        setAnswers({})
        setAgencyFilter('all')
        if (json) {
          setTab(json.brief ? 'facts' : 'releases')
        }
      })
      .catch(() => {
        if (live) setData(null)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [dayParam, briefIdParam])

  const brief = data?.brief ?? null
  const availableDates = data?.available_dates ?? []
  const dayReleases = data?.day_releases ?? []
  const selectedDate = data?.selected_date ?? ''
  const todayDate = data?.today_date ?? ''
  const isToday = Boolean(selectedDate && todayDate && selectedDate === todayDate && !briefIdParam)

  const months = useMemo(() => {
    const set = new Set<string>()
    for (const d of availableDates) {
      if (d.date.length >= 7) set.add(d.date.slice(0, 7))
    }
    return Array.from(set).sort().reverse()
  }, [availableDates])

  const visibleDates = useMemo(() => {
    if (monthFilter === 'all') return availableDates
    return availableDates.filter((d) => d.date.startsWith(monthFilter))
  }, [availableDates, monthFilter])

  const minDate = availableDates.length ? availableDates[availableDates.length - 1].date : undefined
  const maxDate = availableDates.length ? availableDates[0].date : undefined

  const qNorm = search.trim().toLowerCase()

  const filteredFacts = useMemo(() => {
    if (!brief) return []
    if (!qNorm) return brief.facts
    return brief.facts.filter(
      (f) =>
        f.text.toLowerCase().includes(qNorm) ||
        (f.topic || '').toLowerCase().includes(qNorm),
    )
  }, [brief, qNorm])

  const filteredMcqs = useMemo(() => {
    if (!brief) return []
    if (!qNorm) return brief.mcqs
    return brief.mcqs.filter(
      (m) =>
        m.question.toLowerCase().includes(qNorm) ||
        m.options.some((o) => o.toLowerCase().includes(qNorm)) ||
        (m.explanation || '').toLowerCase().includes(qNorm),
    )
  }, [brief, qNorm])

  const filteredReleases = useMemo(() => {
    return dayReleases.filter((r) => {
      if (agencyFilter !== 'all' && agencyGroup(r.feed_id) !== agencyFilter) return false
      if (qNorm && !r.title.toLowerCase().includes(qNorm) && !r.feed_label.toLowerCase().includes(qNorm)) {
        return false
      }
      return true
    })
  }, [dayReleases, agencyFilter, qNorm])

  const agencyCounts = useMemo(() => {
    const c = { all: dayReleases.length, dipr: 0, pib: 0, air: 0, rbi: 0 }
    for (const r of dayReleases) c[agencyGroup(r.feed_id)] += 1
    return c
  }, [dayReleases])

  function selectDate(iso: string) {
    if (iso === todayDate) {
      setParams({})
    } else {
      setParams({ date: iso })
    }
  }

  const weeklyEditions = useMemo(
    () => (data?.archive ?? []).filter((a) => a.cadence === 'weekly'),
    [data?.archive],
  )

  const answeredCount = brief ? Object.keys(answers).length : 0
  const correctCount = brief
    ? brief.mcqs.filter((m) => answers[m.id] === m.correct_index).length
    : 0

  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      {/* Comprehensive Today & Past Dates Navigator */}
      <section
        className="rounded-[18px] border border-amber-500/40 bg-gradient-to-br from-amber-500/12 via-card to-card p-4 sm:p-6 shadow-sm"
        aria-labelledby="daily-brief-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-600 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-white">
              {isToday ? '📰 Today’s Edition' : '🗓 Past Edition'}
            </span>
            {selectedDate && (
              <span className="font-mono text-xs font-semibold text-amber-900 dark:text-amber-300">
                {fmtDate(selectedDate)} · Mizoram DIPR · PIB · RBI · AIR News
              </span>
            )}
          </div>
          <Link
            to="/subjects/current-affairs?ca_updated=1"
            className="font-mono text-xs font-semibold text-link hover:underline"
          >
            Past-paper Then vs Now updates →
          </Link>
        </div>

        <h1
          id="daily-brief-heading"
          className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl"
        >
          {brief?.cadence === 'weekly'
            ? `Weekly Current Affairs Brief · ${fmtDate(brief.period_end)}`
            : `Daily Current Affairs · ${fmtDate(selectedDate || todayDate)}`}
        </h1>

        {/* Today / Prev / Next / Calendar Picker Controls */}
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-[14px] border border-amber-500/25 bg-card/90 p-2.5">
          <button
            type="button"
            onClick={() => setParams({})}
            className={
              'rounded-lg px-3 py-1.5 text-xs font-bold transition ' +
              (isToday
                ? 'bg-amber-600 text-white'
                : 'border border-hairline bg-paper text-ink hover:border-amber-600')
            }
          >
            Today ({fmtShortDay(todayDate || selectedDate)})
          </button>

          <button
            type="button"
            disabled={!data?.prev_date}
            onClick={() => data?.prev_date && selectDate(data.prev_date)}
            className="rounded-lg border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-ink disabled:opacity-40"
          >
            ← Older{data?.prev_date ? ` (${fmtShortDay(data.prev_date)})` : ''}
          </button>

          <button
            type="button"
            disabled={!data?.next_date}
            onClick={() => data?.next_date && selectDate(data.next_date)}
            className="rounded-lg border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-ink disabled:opacity-40"
          >
            Newer{data?.next_date ? ` (${fmtShortDay(data.next_date)})` : ''} →
          </button>

          <label className="ml-auto flex items-center gap-1.5 font-mono text-xs text-secondary">
            <span>Jump to date:</span>
            <input
              type="date"
              aria-label="Choose Current Affairs date"
              value={selectedDate}
              min={minDate}
              max={maxDate}
              onChange={(e) => {
                if (e.target.value) selectDate(e.target.value)
              }}
              className="rounded-lg border border-hairline bg-paper px-2.5 py-1 font-mono text-xs text-ink"
            />
          </label>
        </div>

        {/* Month Filter + Scrollable Archive Date Strip */}
        {availableDates.length > 1 && (
          <div className="mt-3 space-y-2">
            {months.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] text-muted">Archive month:</span>
                <button
                  type="button"
                  onClick={() => setMonthFilter('all')}
                  className={
                    'rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ' +
                    (monthFilter === 'all'
                      ? 'bg-ink font-semibold text-paper'
                      : 'border border-hairline bg-card text-secondary hover:text-ink')
                  }
                >
                  All ({availableDates.length}d)
                </button>
                {months.map((ym) => (
                  <button
                    key={ym}
                    type="button"
                    onClick={() => setMonthFilter(ym)}
                    className={
                      'rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ' +
                      (monthFilter === ym
                        ? 'bg-ink font-semibold text-paper'
                        : 'border border-hairline bg-card text-secondary hover:text-ink')
                    }
                  >
                    {fmtMonth(ym)}
                  </button>
                ))}
                {weeklyEditions.map((w) => (
                  <button
                    key={w.brief_id}
                    type="button"
                    onClick={() => setParams({ id: w.brief_id })}
                    className={
                      'rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ' +
                      (brief?.brief_id === w.brief_id
                        ? 'bg-amber-600 font-semibold text-white'
                        : 'border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300')
                    }
                  >
                    ★ Weekly · {fmtShortDay(w.period_end || '')}
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {visibleDates.map((d) => {
                const active = d.date === selectedDate && !briefIdParam
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => selectDate(d.date)}
                    className={
                      'shrink-0 rounded-xl border px-3 py-1.5 text-left transition ' +
                      (active
                        ? 'border-amber-600 bg-amber-600 text-white shadow-sm'
                        : d.has_brief
                          ? 'border-amber-500/50 bg-card text-ink hover:border-amber-600'
                          : 'border-hairline bg-card/80 text-secondary hover:border-ink hover:text-ink')
                    }
                  >
                    <div className="font-mono text-xs font-bold">
                      {d.date === todayDate ? 'Today' : fmtShortDay(d.date)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] opacity-85">
                      {d.has_brief
                        ? `★ ${d.facts_count}f · ${d.mcqs_count}Q`
                        : `${d.official_count} items`}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {loading && <p className="mt-3 text-sm text-secondary">Loading {fmtDate(selectedDate || dayParam)}…</p>}

        {!loading && brief && (
          <p className="mt-3 text-sm leading-relaxed text-ink/90">{brief.summary}</p>
        )}

        {!loading && !brief && dayReleases.length > 0 && (
          <p className="mt-3 rounded-xl border border-hairline bg-card/80 px-3.5 py-2.5 text-xs leading-relaxed text-secondary">
            Showing all <strong>{dayReleases.length}</strong> official Mizoram DIPR, PIB, RBI, and AIR News
            releases captured on <strong>{fmtDate(selectedDate)}</strong>. Synthesized Daily Briefs (Key Facts +
            MCQs) are marked with <strong>★</strong> in the date strip above.
          </p>
        )}

        {/* Section Tabs + Search */}
        {!loading && (brief || dayReleases.length > 0) && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {brief && (
              <>
                <button
                  type="button"
                  onClick={() => setTab('facts')}
                  className={
                    'rounded-full px-3.5 py-1.5 text-xs font-semibold transition ' +
                    (tab === 'facts'
                      ? 'bg-ink text-paper'
                      : 'border border-hairline bg-card text-secondary hover:text-ink')
                  }
                >
                  📌 Key Facts ({brief.facts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('mcqs')}
                  className={
                    'rounded-full px-3.5 py-1.5 text-xs font-semibold transition ' +
                    (tab === 'mcqs'
                      ? 'bg-ink text-paper'
                      : 'border border-hairline bg-card text-secondary hover:text-ink')
                  }
                >
                  ✅ Practice MCQs ({brief.mcqs.length})
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setTab('releases')}
              className={
                'rounded-full px-3.5 py-1.5 text-xs font-semibold transition ' +
                (tab === 'releases'
                  ? 'bg-ink text-paper'
                  : 'border border-hairline bg-card text-secondary hover:text-ink')
              }
            >
              📰 Official Bulletins ({dayReleases.length})
            </button>

            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by keyword (e.g. Mizoram, RBI, sports)…"
              aria-label="Filter current affairs items"
              className="ml-auto min-w-[200px] flex-1 rounded-full border border-hairline bg-card px-3.5 py-1.5 text-xs text-ink sm:max-w-xs"
            />
          </div>
        )}
      </section>

      {!loading && !brief && dayReleases.length === 0 && (
        <section className="finna-card mt-5 text-center">
          <p className="text-sm font-semibold text-ink">
            No Current Affairs records captured for {fmtDate(selectedDate)}.
          </p>
          <p className="mt-1 text-xs text-secondary">
            Choose any highlighted date from the archive strip above or jump back to Today.
          </p>
          <button
            type="button"
            onClick={() => setParams({})}
            className="finna-btn mt-3"
          >
            Jump to Today’s Edition →
          </button>
        </section>
      )}

      {!loading && (brief || dayReleases.length > 0) && (
        <section className="mt-5">
          {tab === 'facts' && brief && (
            <div className="grid gap-3">
              {filteredFacts.map((fact, idx) => (
                <article
                  key={fact.id || idx}
                  className="rounded-[14px] border border-hairline bg-card p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-300">
                      #{idx + 1}
                    </span>
                    {fact.topic && (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                        {fact.topic}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-ink">{fact.text}</p>
                </article>
              ))}
              {filteredFacts.length === 0 && (
                <p className="text-sm text-secondary">No facts match “{search}”.</p>
              )}
            </div>
          )}

          {tab === 'mcqs' && brief && (
            <div className="grid gap-4">
              {answeredCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-hairline bg-card px-4 py-2.5 text-xs">
                  <span className="font-semibold text-ink">
                    Score: {correctCount} / {answeredCount} answered ({brief.mcqs.length} total)
                  </span>
                  <button
                    type="button"
                    onClick={() => setAnswers({})}
                    className="font-mono text-link hover:underline"
                  >
                    Reset quiz
                  </button>
                </div>
              )}
              {filteredMcqs.map((m, idx) => {
                const chosen = answers[m.id]
                const answered = chosen !== undefined
                return (
                  <article
                    key={m.id || idx}
                    className="rounded-[14px] border border-hairline bg-card p-4 sm:p-5"
                  >
                    <p className="font-mono text-xs text-muted">
                      Question {idx + 1} of {filteredMcqs.length}
                    </p>
                    <h2 className="mt-1 font-display text-base font-bold leading-snug text-ink">
                      {m.question}
                    </h2>
                    <div className="mt-3 grid gap-2">
                      {m.options.map((opt, oi) => {
                        const isChosen = chosen === oi
                        const isRight = oi === m.correct_index
                        let cls =
                          'flex items-start gap-2.5 rounded-[10px] border p-3 text-left text-sm transition '
                        if (!answered) {
                          cls += 'border-hairline bg-paper/60 hover:border-link cursor-pointer'
                        } else if (isRight) {
                          cls += 'border-correct bg-correct-soft font-semibold text-ink'
                        } else if (isChosen) {
                          cls += 'border-wrong bg-wrong-soft text-ink'
                        } else {
                          cls += 'border-hairline bg-paper/40 opacity-70'
                        }
                        return (
                          <button
                            key={oi}
                            type="button"
                            disabled={answered}
                            onClick={() => setAnswers((prev) => ({ ...prev, [m.id]: oi }))}
                            className={cls}
                          >
                            <span className="font-mono text-xs font-bold text-muted">
                              {LETTERS[oi] ?? oi + 1}.
                            </span>
                            <span className="flex-1">{opt}</span>
                            {answered && isRight && <span className="text-xs">✓</span>}
                            {answered && isChosen && !isRight && <span className="text-xs">✕</span>}
                          </button>
                        )
                      })}
                    </div>
                    {answered && m.explanation && (
                      <div className="mt-3 rounded-[10px] border border-hairline bg-paper/70 p-3 text-xs leading-relaxed text-secondary">
                        <strong className="text-ink">Explanation: </strong>
                        {m.explanation}
                      </div>
                    )}
                  </article>
                )
              })}
              {filteredMcqs.length === 0 && (
                <p className="text-sm text-secondary">No MCQs match “{search}”.</p>
              )}
            </div>
          )}

          {tab === 'releases' && (
            <div className="rounded-[14px] border border-hairline bg-card p-4">
              <div className="flex flex-wrap items-center gap-1.5 border-b border-hairline pb-3">
                {(
                  [
                    ['all', `All (${agencyCounts.all})`],
                    ['dipr', `Mizoram DIPR (${agencyCounts.dipr})`],
                    ['pib', `PIB India (${agencyCounts.pib})`],
                    ['air', `AIR News (${agencyCounts.air})`],
                    ['rbi', `RBI (${agencyCounts.rbi})`],
                  ] as const
                )
                  .filter(([k]) => k === 'all' || agencyCounts[k] > 0)
                  .map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setAgencyFilter(k)}
                      className={
                        'rounded-full px-3 py-1 font-mono text-xs transition ' +
                        (agencyFilter === k
                          ? 'bg-ink font-semibold text-paper'
                          : 'border border-hairline bg-paper text-secondary hover:text-ink')
                      }
                    >
                      {label}
                    </button>
                  ))}
              </div>

              <ul className="mt-3 divide-y divide-hairline">
                {filteredReleases.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <span className="inline-block rounded bg-learn-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                        {r.feed_label}
                      </span>
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block text-sm font-medium leading-snug text-ink hover:text-link hover:underline"
                      >
                        {r.title}
                      </a>
                    </div>
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 font-mono text-xs text-link hover:underline"
                    >
                      Open ↗
                    </a>
                  </li>
                ))}
              </ul>
              {filteredReleases.length === 0 && (
                <p className="mt-3 text-sm text-secondary">No official bulletins match this filter.</p>
              )}
            </div>
          )}
        </section>
      )}
    </main>
  )
}
