import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getEssayCatalog, type EssayCatalog, type EssayPromptItem } from '../lib/api'

type Kind = 'essay' | 'letter' | 'precis' | 'comprehension'

const KIND_META: { id: Kind; label: string; badge: string }[] = [
  { id: 'essay', label: 'Essays', badge: 'Essay' },
  { id: 'letter', label: 'Letters', badge: 'Letter' },
  { id: 'precis', label: 'Précis', badge: 'Précis' },
  { id: 'comprehension', label: 'Comprehension', badge: 'Passage' },
]

const THEME_RULES: { id: string; label: string; re: RegExp }[] = [
  {
    id: 'mizoram',
    label: 'Mizoram & Regional',
    re: /\b(mizoram|mizo|aizawl|northeast|north.?east|tlawmngaihna|zawlbuk|tribal|border|bamboo|jhum|youth of mizoram|state)\b/i,
  },
  {
    id: 'governance',
    label: 'Governance & Policy',
    re: /\b(govern|democra|corrupt|administrat|civil service|policy|public|panchayat|constitution|law|citizen|welfare|scheme|election|police|municipal|complaint|office|department|commissioner)\b/i,
  },
  {
    id: 'society',
    label: 'Society, Youth & Education',
    re: /\b(education|youth|student|women|gender|health|drug|substance|unemploy|social|society|family|poverty|literacy|school|college|moral|value|media|press)\b/i,
  },
  {
    id: 'environment',
    label: 'Environment & Climate',
    re: /\b(environment|climate|forest|pollut|water|clean|plastic|sustainab|green|wildlife|disaster|flood|earth|conservation|sanitation)\b/i,
  },
  {
    id: 'economy',
    label: 'Economy & Development',
    re: /\b(econom|develop|agricult|farmer|tourism|trade|business|startup|infrastruct|road|transport|inflation|budget|banking|rural|urban|industry)\b/i,
  },
  {
    id: 'tech',
    label: 'Digital & Technology',
    re: /\b(technolog|digital|internet|social media|cyber|computer|mobile|smartphone|science|space|online|e-governance|information)\b/i,
  },
]

function detectThemes(text: string): string[] {
  const matched = THEME_RULES.filter((r) => r.re.test(text)).map((r) => r.id)
  return matched.length ? matched : ['general']
}

/** Extract individual essay/letter topic choices from multi-option MPSC prompts. */
function extractTopicChoices(question: string): string[] {
  const cleaned = question.replace(/\r\n/g, '\n').trim()
  const lines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)

  const choices: string[] = []
  for (const line of lines) {
    const m = line.match(/^(?:\(?[a-f0-9ivx]{1,3}[.)]|[-•])\s+(.{6,200})$/i)
    if (m) {
      choices.push(m[1].replace(/\s*\(\d+\s*marks?\)\s*$/i, '').trim())
    }
  }
  if (choices.length >= 2) return choices.slice(0, 8)

  // Try inline (a) ... (b) ... (c) ...
  const inline = cleaned.split(/\s+(?=\([a-f]\)\s+|\b[ivx]{1,3}\)\s+)/i)
  if (inline.length >= 3) {
    return inline
      .slice(1)
      .map((part) => part.replace(/^(?:\([a-f]\)|[ivx]{1,3}\))\s+/i, '').trim())
      .filter((s) => s.length >= 5)
      .slice(0, 8)
  }
  return []
}

function promptHeadline(question: string): string {
  const first = question.replace(/\s+/g, ' ').trim()
  return first.length > 180 ? first.slice(0, 177).trimEnd() + '…' : first
}

interface Props {
  collectionId: string
  examTitle: string
  compact?: boolean
}

/**
 * Exam-scoped Essay, Letter, Précis & Comprehension Trend + Year-by-Year List.
 * Renders automatically inside exam modules that have past writing papers, and
 * hides cleanly (`null`) on pure-MCQ exams.
 */
export default function ModuleEssayTrends({ collectionId, examTitle, compact = false }: Props) {
  const [catalog, setCatalog] = useState<EssayCatalog | null>(null)
  const [kind, setKind] = useState<Kind>('essay')
  const [yearFilter, setYearFilter] = useState<number | 'all'>('all')
  const [themeFilter, setThemeFilter] = useState<string>('all')
  const [expanded, setExpanded] = useState(!compact)

  useEffect(() => {
    let live = true
    setCatalog(null)
    setYearFilter('all')
    setThemeFilter('all')
    getEssayCatalog('essay', { collection_id: collectionId, include_prompts: true })
      .then((res) => {
        if (!live) return
        setCatalog(res)
        const order: Kind[] = ['essay', 'letter', 'comprehension', 'precis']
        const firstNonEmpty = order.find((k) => (res.kinds[k] || 0) > 0) || 'essay'
        setKind(firstNonEmpty)
      })
      .catch(() => {
        if (live) setCatalog(null)
      })
    return () => {
      live = false
    }
  }, [collectionId])

  const allPrompts = catalog?.prompts || []
  const totalWriting = catalog
    ? catalog.kinds.essay + catalog.kinds.letter + catalog.kinds.precis + catalog.kinds.comprehension
    : 0

  const modePrompts = useMemo(
    () => allPrompts.filter((p) => p.essay_kind === kind),
    [allPrompts, kind],
  )

  const themeStats = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of modePrompts) {
      for (const tid of detectThemes(p.question)) {
        counts.set(tid, (counts.get(tid) || 0) + 1)
      }
    }
    return THEME_RULES.map((rule) => ({
      id: rule.id,
      label: rule.label,
      count: counts.get(rule.id) || 0,
    }))
      .filter((t) => t.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
  }, [modePrompts])

  const yearBuckets = useMemo(() => {
    const map = new Map<number, number>()
    for (const p of modePrompts) {
      if (p.year) map.set(p.year, (map.get(p.year) || 0) + 1)
    }
    return [...map.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([year, count]) => ({ year, count }))
  }, [modePrompts])

  const filtered = useMemo(() => {
    return modePrompts.filter((p) => {
      if (yearFilter !== 'all' && p.year !== yearFilter) return false
      if (themeFilter !== 'all' && !detectThemes(p.question).includes(themeFilter)) return false
      return true
    })
  }, [modePrompts, yearFilter, themeFilter])

  const groupedByYear = useMemo(() => {
    const groups = new Map<string, EssayPromptItem[]>()
    for (const p of filtered) {
      const key = p.year ? String(p.year) : 'Other years'
      const arr = groups.get(key) || []
      arr.push(p)
      groups.set(key, arr)
    }
    return [...groups.entries()]
  }, [filtered])

  if (!catalog || totalWriting === 0) return null

  const maxTheme = themeStats[0]?.count || 1
  const yearSpan =
    yearBuckets.length >= 2
      ? `${yearBuckets[yearBuckets.length - 1].year}–${yearBuckets[0].year}`
      : yearBuckets[0]
        ? String(yearBuckets[0].year)
        : ''

  return (
    <section
      aria-label={`${examTitle} essays and writing trends`}
      className="mt-6 rounded-2xl border border-hairline bg-card p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-violet-700 dark:text-violet-300">
            ✍ {examTitle} · Writing &amp; Essay Trends{yearSpan ? ` (${yearSpan})` : ''}
          </div>
          <h2 className="mt-1 font-display text-xl font-medium text-ink">
            Past Essay, Letter &amp; Précis Lists by Year
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-secondary">
            Spot recurring {examTitle} themes across years and open any prompt directly in the Writing Studio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/essay?kind=${kind}`}
            className="inline-flex min-h-9 items-center rounded-pill bg-ink px-3.5 py-1.5 text-xs font-semibold text-paper transition hover:opacity-90"
          >
            Open Writing Studio →
          </Link>
          {compact && (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="inline-flex min-h-9 items-center rounded-pill border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-secondary hover:border-ink hover:text-ink"
            >
              {expanded ? '▾ Hide list' : `▸ Show ${modePrompts.length} prompts`}
            </button>
          )}
        </div>
      </div>

      {/* Mode tabs (only show kinds that exist in this exam module) */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {KIND_META.filter((m) => (catalog.kinds[m.id] || 0) > 0).map((m) => {
          const active = kind === m.id
          return (
            <button
              key={m.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setKind(m.id)
                setYearFilter('all')
                setThemeFilter('all')
              }}
              className={
                'rounded-pill border px-3 py-1 text-xs font-semibold transition ' +
                (active
                  ? 'border-violet-600 bg-violet-600 text-white'
                  : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
              }
            >
              {m.label} · {catalog.kinds[m.id]}
            </button>
          )
        })}
      </div>

      {expanded && (
        <div className="mt-4 space-y-4">
          {/* Theme Trend Bars */}
          {themeStats.length > 0 && (
            <div className="rounded-xl border border-hairline bg-paper p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                  Recurring Theme Trend ({modePrompts.length} {KIND_META.find((k) => k.id === kind)?.label.toLowerCase()})
                </span>
                {themeFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setThemeFilter('all')}
                    className="text-xs font-semibold text-link underline"
                  >
                    Clear theme filter
                  </button>
                )}
              </div>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {themeStats.map((t) => {
                  const pct = Math.max(12, Math.round((t.count / maxTheme) * 100))
                  const active = themeFilter === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setThemeFilter(active ? 'all' : t.id)}
                      aria-pressed={active}
                      className={
                        'rounded-lg border px-3 py-2 text-left transition ' +
                        (active
                          ? 'border-violet-600 bg-violet-500/10'
                          : 'border-hairline bg-card hover:border-violet-500/50')
                      }
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold text-ink">{t.label}</span>
                        <span className="shrink-0 font-mono text-[11px] text-secondary">{t.count}×</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-hairline/60">
                        <div
                          className="h-full rounded-full bg-violet-600 dark:bg-violet-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Year filter pills */}
          {yearBuckets.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setYearFilter('all')}
                aria-pressed={yearFilter === 'all'}
                className={
                  'rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition ' +
                  (yearFilter === 'all'
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
                }
              >
                All years ({modePrompts.length})
              </button>
              {yearBuckets.map((yb) => (
                <button
                  key={yb.year}
                  type="button"
                  onClick={() => setYearFilter(yearFilter === yb.year ? 'all' : yb.year)}
                  aria-pressed={yearFilter === yb.year}
                  className={
                    'rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition ' +
                    (yearFilter === yb.year
                      ? 'border-ink bg-ink text-paper'
                      : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
                  }
                >
                  {yb.year} · {yb.count}
                </button>
              ))}
            </div>
          )}

          {/* Grouped Year-by-Year Prompt List */}
          <div className="space-y-4">
            {groupedByYear.map(([yr, list]) => (
              <div key={yr} className="space-y-2">
                <div className="flex items-center gap-2 border-b border-hairline pb-1.5">
                  <span className="rounded-md bg-violet-500/15 px-2 py-0.5 font-mono text-xs font-bold text-violet-900 dark:text-violet-200">
                    {yr}
                  </span>
                  <span className="font-mono text-[11px] text-muted">
                    {list.length} {list.length === 1 ? 'prompt' : 'prompts'}
                  </span>
                </div>
                <div className="grid gap-2.5">
                  {list.map((item) => {
                    const choices = extractTopicChoices(item.question)
                    return (
                      <article
                        key={item.id}
                        className="rounded-xl border border-hairline bg-paper p-3.5 transition hover:border-violet-500/50"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {choices.length >= 2 ? (
                              <>
                                <p className="text-xs font-semibold text-muted">
                                  {item.paper ? `Paper ${item.paper}` : item.exam || examTitle}
                                  {item.qnum ? ` · Q${item.qnum}` : ''} · Choose from {choices.length} topics:
                                </p>
                                <ul className="mt-2 space-y-1.5">
                                  {choices.map((ch, idx) => (
                                    <li
                                      key={idx}
                                      className="flex items-start gap-2 text-sm leading-snug text-ink"
                                    >
                                      <span className="mt-0.5 shrink-0 font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300">
                                        {String.fromCharCode(97 + idx)})
                                      </span>
                                      <span className="break-words [overflow-wrap:anywhere]">{ch}</span>
                                    </li>
                                  ))}
                                </ul>
                              </>
                            ) : (
                              <>
                                <p className="break-words text-sm font-medium leading-relaxed text-ink [overflow-wrap:anywhere]">
                                  {promptHeadline(item.question)}
                                </p>
                                <p className="mt-1 font-mono text-[11px] text-muted">
                                  {[item.exam || examTitle, item.paper ? `Paper ${item.paper}` : null, item.qnum ? `Q${item.qnum}` : null]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </>
                            )}
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            <Link
                              to={`/essay?kind=${item.essay_kind}&q=${encodeURIComponent(item.id)}`}
                              className="rounded-pill bg-violet-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-violet-700"
                            >
                              Draft →
                            </Link>
                            <Link
                              to={`/bank/${encodeURIComponent(item.id)}`}
                              className="rounded-pill border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-secondary hover:border-ink hover:text-ink"
                            >
                              View
                            </Link>
                            {item.source_pdf_url && (
                              <a
                                href={item.source_pdf_url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-pill border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-link hover:border-ink"
                              >
                                PDF ↗
                              </a>
                            )}
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              </div>
            ))}
            {groupedByYear.length === 0 && (
              <p className="rounded-xl border border-hairline bg-paper p-4 text-center text-xs text-secondary">
                No prompts match that year/theme filter.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
