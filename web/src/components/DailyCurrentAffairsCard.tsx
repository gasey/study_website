import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AvailableDateItem, DailyBriefData, DailyBriefResponse } from '../screens/DailyBrief'

const LETTERS = ['A', 'B', 'C', 'D']

function formatShortDate(iso: string | null): string {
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

function formatDayChip(iso: string): string {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
    })
  } catch {
    return iso
  }
}

export default function DailyCurrentAffairsCard() {
  const [brief, setBrief] = useState<DailyBriefData | null>(null)
  const [recentDates, setRecentDates] = useState<AvailableDateItem[]>([])
  const [todayDate, setTodayDate] = useState('')
  const [tab, setTab] = useState<'digest' | 'quiz'>('digest')
  const [chosen, setChosen] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    fetch('/api/current-affairs/daily-brief')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: DailyBriefResponse | null) => {
        if (!live || !json) return
        if (json.brief) setBrief(json.brief)
        setRecentDates(json.available_dates ?? [])
        setTodayDate(json.today_date ?? '')
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  if (!brief) return null

  const quickMcq = brief.mcqs[0] ?? null
  const pastShortcuts = recentDates.filter((d) => d.date !== todayDate).slice(0, 4)

  return (
    <section
      className="rounded-[18px] border-2 border-amber-500/45 bg-gradient-to-br from-amber-500/12 via-card to-card p-4 sm:p-5 shadow-sm"
      aria-labelledby="daily-ca-edition-title"
    >
      {/* Distinct Newspaper Edition Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-600 px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-white">
              📰 Today · Daily Brief
            </span>
            {brief.period_end && (
              <span className="font-mono text-xs font-semibold text-amber-900 dark:text-amber-300">
                {formatShortDate(brief.period_end)} · DIPR · PIB · RBI · AIR News
              </span>
            )}
          </div>
          <h2
            id="daily-ca-edition-title"
            className="mt-1.5 font-display text-lg font-bold leading-snug text-ink sm:text-xl"
          >
            Today’s Current Affairs Digest
          </h2>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-secondary sm:text-sm">
            {brief.summary}
          </p>
        </div>

        <Link
          to="/daily-brief"
          className="shrink-0 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-amber-700"
        >
          Read Full Brief ({brief.facts.length} facts · {brief.mcqs.length} MCQs) →
        </Link>
      </div>

      {/* Mode Switcher: Today's Headlines vs Quick 1-Question Daily Check */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2 border-b border-amber-500/25 pb-2.5">
        <button
          type="button"
          onClick={() => setTab('digest')}
          className={
            'rounded-full px-3 py-1 text-xs font-semibold transition ' +
            (tab === 'digest'
              ? 'bg-ink text-paper'
              : 'border border-hairline bg-card text-secondary hover:text-ink')
          }
        >
          📌 Key Facts ({brief.facts.length})
        </button>
        {quickMcq && (
          <button
            type="button"
            onClick={() => setTab('quiz')}
            className={
              'rounded-full px-3 py-1 text-xs font-semibold transition ' +
              (tab === 'quiz'
                ? 'bg-ink text-paper'
                : 'border border-hairline bg-card text-secondary hover:text-ink')
            }
          >
            ✅ Quick Check ({brief.mcqs.length} MCQs)
          </button>
        )}
        <span className="ml-auto font-mono text-[11px] text-muted">
          🔗 {brief.sources.length} official sources
        </span>
      </div>

      {tab === 'digest' ? (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {brief.facts.slice(0, 4).map((fact, idx) => (
            <li
              key={fact.id || idx}
              className="rounded-[12px] border border-hairline bg-card/90 p-3"
            >
              {fact.topic && (
                <span className="inline-block rounded-full bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 dark:text-amber-300">
                  {fact.topic}
                </span>
              )}
              <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-ink">
                {fact.text}
              </p>
            </li>
          ))}
        </ul>
      ) : quickMcq ? (
        <div className="mt-3 rounded-[12px] border border-hairline bg-card/95 p-3.5">
          <p className="text-sm font-semibold leading-snug text-ink">{quickMcq.question}</p>
          <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
            {quickMcq.options.map((opt, oi) => {
              const answered = chosen !== null
              const isRight = oi === quickMcq.correct_index
              const isPicked = chosen === oi
              let cls = 'flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition '
              if (!answered) {
                cls += 'border-hairline bg-paper/70 hover:border-amber-600 cursor-pointer'
              } else if (isRight) {
                cls += 'border-correct bg-correct-soft font-semibold text-ink'
              } else if (isPicked) {
                cls += 'border-wrong bg-wrong-soft text-ink'
              } else {
                cls += 'border-hairline bg-paper/40 opacity-65'
              }
              return (
                <button
                  key={oi}
                  type="button"
                  disabled={answered}
                  onClick={() => setChosen(oi)}
                  className={cls}
                >
                  <span className="font-mono font-bold text-muted">{LETTERS[oi]}.</span>
                  <span className="flex-1">{opt}</span>
                  {answered && isRight && <span>✓</span>}
                  {answered && isPicked && !isRight && <span>✕</span>}
                </button>
              )
            })}
          </div>
          {chosen !== null && quickMcq.explanation && (
            <p className="mt-2.5 text-xs leading-relaxed text-secondary">
              <strong className="text-ink">Note: </strong>
              {quickMcq.explanation}
            </p>
          )}
        </div>
      ) : null}

      {/* Today vs Past Dates Archive Strip + Separate Past-Paper CA Link */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/20 pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] font-semibold text-secondary">🗓 Past dates:</span>
          {pastShortcuts.map((d) => (
            <Link
              key={d.date}
              to={`/daily-brief?date=${encodeURIComponent(d.date)}`}
              className="rounded-full border border-hairline bg-card px-2.5 py-0.5 font-mono text-[11px] text-ink hover:border-amber-600 hover:text-amber-700"
            >
              {formatDayChip(d.date)}
            </Link>
          ))}
          <Link
            to="/daily-brief"
            className="font-mono text-[11px] font-semibold text-amber-800 hover:underline dark:text-amber-300"
          >
            All {recentDates.length} dates →
          </Link>
        </div>

        <Link
          to="/subjects/current-affairs?ca_updated=1"
          className="font-mono text-xs font-semibold text-link hover:underline"
        >
          Past-paper Then vs Now updates →
        </Link>
      </div>
    </section>
  )
}
