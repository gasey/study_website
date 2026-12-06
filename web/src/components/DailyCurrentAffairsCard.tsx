import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

interface FrontpageHighlight {
  entity_id: string
  name: string
  jurisdiction: string
  kind: string
  period_label: string
  value: string
  source_title: string
  source_url: string
  linked_questions: number
  decided_at: string | null
}

interface FrontpageHeadline {
  id: string
  feed_id: string
  feed_label: string
  title: string
  source_url: string
  published_at: string | null
}

interface FrontpagePayload {
  as_of_date: string
  total_ca_questions: number
  updated_questions: number
  published_entities: number
  highlights: FrontpageHighlight[]
  official_headlines: FrontpageHeadline[]
}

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

export default function DailyCurrentAffairsCard() {
  const [data, setData] = useState<FrontpagePayload | null>(null)
  const [tab, setTab] = useState<'updates' | 'releases'>('updates')

  useEffect(() => {
    let live = true
    fetch('/api/current-affairs/frontpage')
      .then((r) => (r.ok ? r.json() : null))
      .then((json: FrontpagePayload | null) => {
        if (live && json) setData(json)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  if (!data) return null

  return (
    <section className="finna-card" aria-labelledby="daily-ca-frontpage-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="finna-eyebrow">
              📅 Daily Current Affairs · {formatShortDate(data.as_of_date)}
            </span>
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              🔄 {data.updated_questions} Verified Updates
            </span>
          </div>
          <h2 id="daily-ca-frontpage-title" className="mt-1 font-display text-lg font-bold text-ink">
            Dated Facts &amp; Official Releases
          </h2>
          <p className="mt-0.5 text-xs text-secondary">
            Historical exam keys stay intact while verified Then-vs-Now updates &amp; DIPR/PIB/RBI
            releases keep your prep current.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/subjects/current-affairs?ca_updated=1"
            className="finna-btn !min-h-9 !px-3 !text-xs"
          >
            🔄 Study Verified Updates ({data.updated_questions}) →
          </Link>
          <Link
            to="/subjects/current-affairs"
            className="finna-btn finna-btn-quiet !min-h-9 !px-3 !text-xs"
          >
            All CA ({data.total_ca_questions.toLocaleString('en-IN')})
          </Link>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-b border-hairline pb-2.5">
        <button
          type="button"
          onClick={() => setTab('updates')}
          className={
            'rounded-full px-3 py-1 text-xs font-semibold transition ' +
            (tab === 'updates'
              ? 'bg-ink text-paper'
              : 'border border-hairline bg-card text-secondary hover:text-ink')
          }
        >
          🔄 Then vs Now ({data.published_entities} topics)
        </button>
        <button
          type="button"
          onClick={() => setTab('releases')}
          className={
            'rounded-full px-3 py-1 text-xs font-semibold transition ' +
            (tab === 'releases'
              ? 'bg-ink text-paper'
              : 'border border-hairline bg-card text-secondary hover:text-ink')
          }
        >
          📰 Official Releases · DIPR / PIB / RBI ({data.official_headlines.length})
        </button>
        <Link
          to="/stats"
          className="ml-auto font-mono text-xs text-link hover:underline"
        >
          India &amp; Mizoram Stats →
        </Link>
      </div>

      {tab === 'updates' ? (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {data.highlights.slice(0, 4).map((item) => (
            <li
              key={item.entity_id}
              className="flex flex-col justify-between gap-1.5 rounded-[10px] border border-hairline bg-paper/60 p-3"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-bold text-ink">{item.name}</span>
                  <span className="rounded-full border border-hairline bg-card px-2 py-0.5 font-mono text-[10px] text-secondary">
                    {item.jurisdiction} · {item.linked_questions} Q{item.linked_questions === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-secondary">
                  {item.value}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 font-mono text-[10.5px] text-muted">
                <span className="truncate">{item.period_label}</span>
                {item.source_url && (
                  <a
                    href={item.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-link hover:underline"
                  >
                    Source ↗
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-3 divide-y divide-hairline">
          {data.official_headlines.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-learn-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                    {item.feed_label}
                  </span>
                  {item.published_at && (
                    <span className="font-mono text-[10.5px] text-muted">
                      {formatShortDate(item.published_at)}
                    </span>
                  )}
                </div>
                <a
                  href={item.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 block text-xs font-medium leading-snug text-ink hover:text-link hover:underline"
                >
                  {item.title}
                </a>
              </div>
              <a
                href={item.source_url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 font-mono text-xs text-link hover:underline"
                aria-label={`Open ${item.feed_label} release`}
              >
                ↗
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
