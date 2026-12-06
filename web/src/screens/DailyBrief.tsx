import { useEffect, useState } from 'react'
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

export interface DailyBriefFlashcard {
  id?: string
  front: string
  back: string
  topic?: string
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
  flashcards: DailyBriefFlashcard[]
  sources: DailyBriefSource[]
}

export interface DailyBriefArchiveItem {
  brief_id: string
  cadence: 'daily' | 'weekly'
  period_start: string | null
  period_end: string | null
  facts_count: number
  mcqs_count: number
}

interface DailyBriefResponse {
  brief: DailyBriefData | null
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

export default function DailyBrief() {
  const [params, setParams] = useSearchParams()
  const briefIdParam = params.get('id') || ''
  const [data, setData] = useState<DailyBriefResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'facts' | 'mcqs' | 'flashcards' | 'sources'>('facts')
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [flipped, setFlipped] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let live = true
    setLoading(true)
    const qs = briefIdParam ? `?brief_id=${encodeURIComponent(briefIdParam)}` : ''
    fetch(`/api/current-affairs/daily-brief${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: DailyBriefResponse | null) => {
        if (live) {
          setData(json)
          setAnswers({})
          setFlipped({})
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
  }, [briefIdParam])

  const brief = data?.brief ?? null
  const archive = data?.archive ?? []
  const answeredCount = brief ? Object.keys(answers).length : 0
  const correctCount = brief
    ? brief.mcqs.filter((m) => answers[m.id] === m.correct_index).length
    : 0

  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      {/* Distinct Editorial Newspaper Masthead */}
      <section className="rounded-[18px] border border-amber-500/35 bg-gradient-to-br from-amber-500/12 via-card to-card p-5 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-600 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-white">
              📰 Daily Current Affairs Edition
            </span>
            {brief?.period_end && (
              <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
                {fmtDate(brief.period_end)} · Mizoram DIPR · PIB · RBI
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

        <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          {brief
            ? `${brief.cadence === 'weekly' ? 'Weekly' : 'Daily'} Current Affairs Brief · ${fmtDate(brief.period_end)}`
            : 'Daily Current Affairs Brief'}
        </h1>

        {loading && <p className="mt-3 text-sm text-secondary">Loading today’s edition…</p>}

        {!loading && !brief && (
          <p className="mt-3 text-sm text-secondary">
            Today’s edition is being prepared from official Mizoram DIPR, PIB, and RBI releases.
          </p>
        )}

        {brief && (
          <>
            <p className="mt-2.5 text-sm leading-relaxed text-ink/90">{brief.summary}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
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
              <button
                type="button"
                onClick={() => setTab('flashcards')}
                className={
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition ' +
                  (tab === 'flashcards'
                    ? 'bg-ink text-paper'
                    : 'border border-hairline bg-card text-secondary hover:text-ink')
                }
              >
                🃏 Flashcards ({brief.flashcards.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('sources')}
                className={
                  'rounded-full px-3.5 py-1.5 text-xs font-semibold transition ' +
                  (tab === 'sources'
                    ? 'bg-ink text-paper'
                    : 'border border-hairline bg-card text-secondary hover:text-ink')
                }
              >
                🔗 Official Sources ({brief.sources.length})
              </button>
            </div>
          </>
        )}
      </section>

      {/* Archive Switcher when multiple editions exist */}
      {archive.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs text-muted">Editions:</span>
          {archive.map((ed) => {
            const active = brief?.brief_id === ed.brief_id
            return (
              <button
                key={ed.brief_id}
                type="button"
                onClick={() => setParams({ id: ed.brief_id })}
                className={
                  'rounded-full px-3 py-1 font-mono text-xs transition ' +
                  (active
                    ? 'bg-amber-600 font-semibold text-white'
                    : 'border border-hairline bg-card text-secondary hover:text-ink')
                }
              >
                {ed.cadence === 'weekly' ? 'Weekly' : 'Daily'} · {fmtDate(ed.period_end)}
              </button>
            )
          })}
        </div>
      )}

      {brief && (
        <section className="mt-5">
          {tab === 'facts' && (
            <div className="grid gap-3">
              {brief.facts.map((fact, idx) => (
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
            </div>
          )}

          {tab === 'mcqs' && (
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
              {brief.mcqs.map((m, idx) => {
                const chosen = answers[m.id]
                const answered = chosen !== undefined
                return (
                  <article
                    key={m.id || idx}
                    className="rounded-[14px] border border-hairline bg-card p-4 sm:p-5"
                  >
                    <p className="font-mono text-xs text-muted">Question {idx + 1} of {brief.mcqs.length}</p>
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
            </div>
          )}

          {tab === 'flashcards' && (
            <div className="grid gap-3 sm:grid-cols-2">
              {brief.flashcards.map((fc, idx) => {
                const key = fc.id || String(idx)
                const isOpen = Boolean(flipped[key])
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFlipped((prev) => ({ ...prev, [key]: !prev[key] }))}
                    className="flex min-h-[140px] flex-col justify-between rounded-[14px] border border-hairline bg-card p-4 text-left transition hover:border-amber-500/60"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-muted">
                        <span>{fc.topic || `Card ${idx + 1}`}</span>
                        <span className="text-amber-700 dark:text-amber-300">
                          {isOpen ? 'Answer' : 'Tap to reveal'}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-semibold leading-snug text-ink">
                        {isOpen ? fc.back : fc.front}
                      </p>
                    </div>
                    <span className="mt-3 font-mono text-[11px] text-muted">
                      {isOpen ? '↺ Tap for prompt' : '↻ Tap to flip'}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {tab === 'sources' && (
            <div className="rounded-[14px] border border-hairline bg-card p-4">
              <p className="text-xs text-secondary">
                Official government press releases and source bulletins used for this edition:
              </p>
              <ul className="mt-3 divide-y divide-hairline">
                {brief.sources.map((s, idx) => (
                  <li key={idx} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium text-ink hover:text-link hover:underline"
                    >
                      {s.title}
                    </a>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 font-mono text-xs text-link hover:underline"
                    >
                      Open ↗
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </main>
  )
}
