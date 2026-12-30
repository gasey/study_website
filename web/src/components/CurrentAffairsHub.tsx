import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getQuestionFacets, listQuestions, type QuestionYearFacet } from '../lib/api'
import type { DailyBriefResponse } from '../screens/DailyBrief'

export interface CurrentAffairsHubProps {
  totalQuestions: number
  examFilter: string
  onExamFilterChange: (examId: string) => void
}

export const CURRENT_AFFAIRS_EXAM_OPTIONS: readonly [string, string][] = [
  ['', 'All MPSC exams'],
  ['combined-prelims', 'MCS Prelims'],
  ['udc', 'UDC'],
  ['ldc', 'LDC'],
  ['group-b-non-gazetted', 'Group B · Non-Gazetted'],
  ['group-b-gazetted', 'Group B · Gazetted'],
  ['assistant', 'Assistant Grade'],
  ['mes', 'MES'],
  ['junior-engineer', 'Junior Engineer'],
]

const FOCUS_THEMES = [
  'Mizoram',
  'Northeast',
  'Awards',
  'Sports',
  'Economy',
  'Schemes',
  'Space',
  'Summits',
  'Appointments',
] as const

const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const

function fmtBriefDate(iso: string | null | undefined): string {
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

function parseSelectedYears(params: URLSearchParams): number[] {
  const raw = params.get('years') || params.get('year') || ''
  if (!raw) return []
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((part) => part.trim())
        .filter((part) => /^\d{4}$/.test(part))
        .map(Number),
    ),
  )
}

function sameYearSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length || a.length === 0) return false
  return a.every((y) => b.includes(y))
}

export default function CurrentAffairsHub({
  totalQuestions,
  examFilter,
  onExamFilterChange,
}: CurrentAffairsHubProps) {
  const [searchParams, setSearchParams] = useSearchParams()

  const [briefResp, setBriefResp] = useState<DailyBriefResponse | null>(null)
  const [briefLoading, setBriefLoading] = useState(true)
  const [yearFacets, setYearFacets] = useState<QuestionYearFacet[]>([])
  const [updatedCount, setUpdatedCount] = useState<number | null>(null)

  const [briefOpen, setBriefOpen] = useState<boolean>(() => {
    const hasInitialFilter =
      searchParams.get('ca_updated') === '1' ||
      Boolean(searchParams.get('years')) ||
      Boolean(searchParams.get('year')) ||
      Boolean(searchParams.get('q')) ||
      Boolean(searchParams.get('exam_filter')) ||
      Boolean(examFilter)
    return !hasInitialFilter
  })
  const [briefTab, setBriefTab] = useState<'facts' | 'mcq'>('facts')
  const [mcqIdx, setMcqIdx] = useState(0)
  const [pickedByMcq, setPickedByMcq] = useState<Record<string, number>>({})
  const [showAllYears, setShowAllYears] = useState(false)

  useEffect(() => {
    let live = true

    fetch('/api/current-affairs/daily-brief')
      .then((res) => (res.ok ? (res.json() as Promise<DailyBriefResponse>) : null))
      .then((data) => {
        if (!live) return
        setBriefResp(data)
        setBriefLoading(false)
      })
      .catch(() => {
        if (live) setBriefLoading(false)
      })

    getQuestionFacets({ collection_id: 'subject-current-affairs', pool: 'practice' })
      .then((facets) => {
        if (!live) return
        const sorted = [...(facets.years || [])].sort((a, b) => b.year - a.year)
        setYearFacets(sorted)
      })
      .catch(() => {})

    listQuestions({ collection_id: 'subject-current-affairs', ca_updated: true, limit: 1 })
      .then((page) => {
        if (live) setUpdatedCount(page.total)
      })
      .catch(() => {})

    return () => {
      live = false
    }
  }, [])

  const caUpdated = searchParams.get('ca_updated') === '1'
  const selectedYears = useMemo(() => parseSelectedYears(searchParams), [searchParams])
  const currentQ = (searchParams.get('q') || '').trim()

  const freshYears = useMemo<number[]>(() => {
    if (yearFacets.length >= 2) return [yearFacets[0].year, yearFacets[1].year]
    return [2026, 2025]
  }, [yearFacets])

  const freshCount = useMemo<number | null>(() => {
    if (yearFacets.length === 0) return null
    return yearFacets
      .filter((y) => freshYears.includes(y.year))
      .reduce((sum, y) => sum + y.questions, 0)
  }, [yearFacets, freshYears])

  const freshRangeLabel = `${Math.min(...freshYears)}–${Math.max(...freshYears)}`

  const isFreshActive = !caUpdated && sameYearSet(selectedYears, freshYears)
  const isUpdatedActive = caUpdated
  const isAllActive = !caUpdated && selectedYears.length === 0

  const updateParams = (mutate: (next: URLSearchParams) => void) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        mutate(next)
        next.delete('offset')
        return next
      },
      { replace: true },
    )
  }

  const selectFreshLens = () => {
    updateParams((next) => {
      next.set('years', freshYears.join(','))
      next.set('order', 'newest')
      next.delete('year')
      next.delete('ca_updated')
      next.delete('seed')
    })
  }

  const selectUpdatedLens = () => {
    updateParams((next) => {
      next.set('ca_updated', '1')
      next.set('order', 'newest')
      next.delete('years')
      next.delete('year')
      next.delete('seed')
    })
  }

  const selectAllLens = () => {
    updateParams((next) => {
      next.set('order', 'newest')
      next.delete('ca_updated')
      next.delete('years')
      next.delete('year')
      next.delete('seed')
    })
  }

  const toggleYear = (year: number) => {
    updateParams((next) => {
      const nextYears = selectedYears.includes(year)
        ? selectedYears.filter((y) => y !== year)
        : [...selectedYears, year].sort((a, b) => b - a)
      if (nextYears.length > 0) next.set('years', nextYears.join(','))
      else next.delete('years')
      next.delete('year')
    })
  }

  const clearYears = () => {
    updateParams((next) => {
      next.delete('years')
      next.delete('year')
    })
  }

  const toggleTheme = (theme: string) => {
    const isSame = currentQ.toLowerCase() === theme.toLowerCase()
    updateParams((next) => {
      if (isSame) next.delete('q')
      else next.set('q', theme)
    })
  }

  const brief = briefResp?.brief || null
  const facts = brief?.facts || []
  const mcqs = brief?.mcqs || []
  const recentEditions = useMemo(
    () => (briefResp?.available_dates || []).filter((d) => d.has_brief).slice(0, 4),
    [briefResp],
  )
  const editionDateLabel = fmtBriefDate(brief?.period_end || briefResp?.today_date)
  const safeMcqIdx = mcqs.length > 0 ? mcqIdx % mcqs.length : 0
  const currentMcq = mcqs[safeMcqIdx] || null
  const currentPick = currentMcq ? pickedByMcq[currentMcq.id] : undefined
  const isCurrentAnswered = currentPick !== undefined
  const isCurrentCorrect = currentMcq !== null && currentPick === currentMcq.correct_index

  const visibleYears = useMemo(() => {
    if (showAllYears || yearFacets.length <= 8) return yearFacets
    const top = yearFacets.slice(0, 8)
    const topSet = new Set(top.map((y) => y.year))
    const extras = yearFacets.filter((y) => !topSet.has(y.year) && selectedYears.includes(y.year))
    return [...top, ...extras]
  }, [yearFacets, showAllYears, selectedYears])

  const briefCtaLabel =
    brief && (facts.length > 0 || mcqs.length > 0)
      ? `Open Full Daily Brief (${facts.length} facts · ${mcqs.length} MCQs) →`
      : 'Open Full Daily Brief →'

  return (
    <section className="fca-hub" aria-label="Current Affairs command hub">
      {/* Section A: Collapsible Today's Daily Brief Spotlight */}
      <div className={'fca-brief' + (briefOpen ? ' is-open' : ' is-collapsed')}>
        <div className="fca-brief-head">
          <div className="fca-brief-title-group">
            <span className="fca-brief-badge">Today · Daily Brief</span>
            {editionDateLabel && <span className="fca-brief-date">{editionDateLabel}</span>}
            <span className="fca-brief-agencies">DIPR · PIB · RBI · AIR</span>
          </div>
          <div className="fca-brief-actions">
            <button
              type="button"
              className="fca-brief-toggle"
              aria-expanded={briefOpen}
              onClick={() => setBriefOpen((open) => !open)}
            >
              {briefOpen ? 'Hide brief ▲' : 'Show today’s brief ▾'}
            </button>
            <Link to="/daily-brief" className="fca-brief-cta">
              {briefCtaLabel}
            </Link>
          </div>
        </div>

        {briefOpen && (
          <div className="fca-brief-body">
            {briefLoading ? (
              <p className="fca-brief-muted">Loading today’s official current affairs edition…</p>
            ) : brief ? (
              <>
                {brief.summary && <p className="fca-brief-summary">{brief.summary}</p>}

                <div className="fca-brief-tabs" role="tablist" aria-label="Today's brief preview">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={briefTab === 'facts'}
                    className={'fca-brief-tab' + (briefTab === 'facts' ? ' is-on' : '')}
                    onClick={() => setBriefTab('facts')}
                  >
                    Key Facts ({facts.length})
                  </button>
                  {mcqs.length > 0 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={briefTab === 'mcq'}
                      className={'fca-brief-tab' + (briefTab === 'mcq' ? ' is-on' : '')}
                      onClick={() => setBriefTab('mcq')}
                    >
                      Quick Check ({safeMcqIdx + 1} of {mcqs.length} MCQs)
                    </button>
                  )}
                </div>

                {briefTab === 'facts' ? (
                  <div className="fca-brief-facts">
                    {facts.slice(0, 4).map((fact) => (
                      <article key={fact.id} className="fca-fact-card">
                        {fact.topic && <span className="fca-fact-topic">{fact.topic}</span>}
                        <p>{fact.text}</p>
                      </article>
                    ))}
                  </div>
                ) : (
                  currentMcq && (
                    <div className="fca-brief-mcq">
                      <p className="fca-mcq-stem">{currentMcq.question}</p>
                      <div className="fca-mcq-options">
                        {currentMcq.options.map((opt, idx) => {
                          const picked = currentPick === idx
                          const correct = idx === currentMcq.correct_index
                          let stateCls = ''
                          if (isCurrentAnswered) {
                            if (correct) stateCls = ' is-correct'
                            else if (picked) stateCls = ' is-wrong'
                          }
                          return (
                            <button
                              key={`${currentMcq.id}-${idx}`}
                              type="button"
                              disabled={isCurrentAnswered}
                              className={'fca-mcq-opt' + stateCls}
                              onClick={() =>
                                setPickedByMcq((prev) => ({
                                  ...prev,
                                  [currentMcq.id]: idx,
                                }))
                              }
                            >
                              <span className="fca-mcq-letter">{LETTERS[idx] || String(idx + 1)}</span>
                              <span className="fca-mcq-text">{opt}</span>
                            </button>
                          )
                        })}
                      </div>
                      {isCurrentAnswered && (
                        <div className={'fca-mcq-feedback' + (isCurrentCorrect ? ' is-correct' : ' is-wrong')}>
                          <div className="fca-mcq-verdict">
                            <strong>{isCurrentCorrect ? 'Correct!' : 'Not quite.'}</strong>
                            {currentMcq.explanation && <span>{currentMcq.explanation}</span>}
                          </div>
                          <div className="fca-mcq-next-row">
                            {mcqs.length > 1 && (
                              <button
                                type="button"
                                className="fca-mcq-next"
                                onClick={() => setMcqIdx((i) => (i + 1) % mcqs.length)}
                              >
                                Next quick check →
                              </button>
                            )}
                            <Link to="/daily-brief" className="fca-mcq-open">
                              Open full brief ({mcqs.length} MCQs) →
                            </Link>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                )}
              </>
            ) : (
              <p className="fca-brief-muted">
                Today’s briefing edition is ready on the{' '}
                <Link to="/daily-brief">Daily Brief page</Link>.
              </p>
            )}

            <div className="fca-brief-foot">
              {recentEditions.length > 0 && (
                <div className="fca-edition-chips" aria-label="Recent Daily Brief editions">
                  <span className="fca-foot-label">Recent editions</span>
                  {recentEditions.map((ed) => (
                    <Link
                      key={ed.date}
                      to={`/daily-brief?date=${ed.date}`}
                      className="fca-edition-chip"
                    >
                      {ed.date === briefResp?.today_date ? 'Today' : fmtShortDay(ed.date)}
                    </Link>
                  ))}
                </div>
              )}
              <div className="fca-companion-links">
                <Link to="/stats">India &amp; Mizoram Stats →</Link>
                <Link to="/calendar">Notices &amp; Calendar →</Link>
                <Link to="/chronicle">Chronicle →</Link>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Section B: 3-Lens Study Mode Switcher */}
      <div className="fca-lenses" role="group" aria-label="Current Affairs study lenses">
        <button
          type="button"
          aria-pressed={isFreshActive}
          className={'fca-lens' + (isFreshActive ? ' is-on' : '')}
          onClick={selectFreshLens}
        >
          <span className="fca-lens-top">
            <strong>Fresh {freshRangeLabel}</strong>
            {freshCount !== null && (
              <span className="fca-lens-count">{freshCount.toLocaleString('en-IN')}</span>
            )}
          </span>
          <span className="fca-lens-sub">Newest two exam years first</span>
        </button>

        <button
          type="button"
          aria-pressed={isUpdatedActive}
          className={'fca-lens is-emerald' + (isUpdatedActive ? ' is-on' : '')}
          onClick={selectUpdatedLens}
        >
          <span className="fca-lens-top">
            <strong>Then vs Now · Updated</strong>
            {updatedCount !== null && (
              <span className="fca-lens-count">{updatedCount.toLocaleString('en-IN')}</span>
            )}
          </span>
          <span className="fca-lens-sub">Verified official updates in explanations</span>
        </button>

        <button
          type="button"
          aria-pressed={isAllActive}
          className={'fca-lens' + (isAllActive ? ' is-on' : '')}
          onClick={selectAllLens}
        >
          <span className="fca-lens-top">
            <strong>All Dated PYQs</strong>
            <span className="fca-lens-count">{totalQuestions.toLocaleString('en-IN')}</span>
          </span>
          <span className="fca-lens-sub">Complete MPSC archive, newest first</span>
        </button>
      </div>

      <p className="fca-honesty" role="note">
        Historical MPSC answers stay anchored to their original exam year; updated official figures
        load automatically in explanations on Then vs Now questions.
      </p>

      {/* Section C: Interactive Year Timeline Bar */}
      {yearFacets.length > 0 && (
        <div className="fca-bar-row" role="group" aria-label="Filter by exam year">
          <span className="fca-bar-label">Year</span>
          <div className="fca-years">
            <button
              type="button"
              aria-pressed={selectedYears.length === 0}
              className={'fca-pill' + (selectedYears.length === 0 ? ' is-on' : '')}
              onClick={clearYears}
            >
              All years
            </button>
            {visibleYears.map((y) => {
              const active = selectedYears.includes(y.year)
              return (
                <button
                  key={y.year}
                  type="button"
                  aria-pressed={active}
                  className={'fca-pill is-mono' + (active ? ' is-on' : '')}
                  onClick={() => toggleYear(y.year)}
                >
                  {y.year} · {y.questions.toLocaleString('en-IN')}
                </button>
              )
            })}
            {yearFacets.length > 8 && (
              <button
                type="button"
                className="fca-pill is-more"
                aria-expanded={showAllYears}
                onClick={() => setShowAllYears((v) => !v)}
              >
                {showAllYears ? 'Fewer years' : `+ ${yearFacets.length - 8} more years`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Section D: Focus Theme Pills + Exam Scope Selector */}
      <div className="fca-bar-row fca-bar-split">
        <div className="fca-themes-wrap" role="group" aria-label="Focus themes">
          <span className="fca-bar-label">Focus</span>
          <div className="fca-years">
            {FOCUS_THEMES.map((theme) => {
              const active = currentQ.toLowerCase() === theme.toLowerCase()
              return (
                <button
                  key={theme}
                  type="button"
                  aria-pressed={active}
                  className={'fca-pill' + (active ? ' is-on' : '')}
                  onClick={() => toggleTheme(theme)}
                >
                  {theme}
                </button>
              )
            })}
          </div>
        </div>

        <label className="fca-exam-wrap">
          <span className="fca-bar-label">Exam</span>
          <select
            className="fca-exam-select"
            aria-label="Filter by MPSC exam"
            value={examFilter}
            onChange={(e) => onExamFilterChange(e.target.value)}
          >
            {CURRENT_AFFAIRS_EXAM_OPTIONS.map(([id, label]) => (
              <option key={id || 'all'} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  )
}
