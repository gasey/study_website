import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { CurrentAffairsMeta } from '../lib/api'
import { reviewRequest } from '../lib/review'
import type { DatedFact } from './CurrentAffairsConnections'

interface LiveConnection {
  id: string
  name: string
  jurisdiction: string
  predicate: string
  version: number
  facts: DatedFact[]
}

export function resolveCurrentAffairsMeta(
  meta: CurrentAffairsMeta | null | undefined,
  taxonomyTopicId?: string | null,
  fallbackYear?: number | null,
): CurrentAffairsMeta | null {
  if (meta) return meta
  const isCa = taxonomyTopicId === 'general-studies/current-affairs'
  if (!isCa) return null
  const year = fallbackYear ?? null
  const currentYear = new Date().getFullYear()
  return {
    is_current_affairs: true,
    time_behavior: 'dated-event',
    reference_year: year,
    is_historical: Boolean(year && year < currentYear),
    has_published_update: false,
    latest_update_label: null,
    published_entity_count: 0,
  }
}

/**
 * Spoiler-free card header indicator for Current Affairs & time-sensitive questions.
 * Automatically activates for all existing and future Current Affairs uploads.
 */
export function CurrentAffairsBadge({
  meta,
  taxonomyTopicId,
  year,
  compact = false,
}: {
  meta?: CurrentAffairsMeta | null
  taxonomyTopicId?: string | null
  year?: number | null
  compact?: boolean
}) {
  const info = resolveCurrentAffairsMeta(meta, taxonomyTopicId, year)
  if (!info) return null

  const refYear = info.reference_year ?? year
  const pillBase = compact
    ? 'inline-flex items-center gap-1 rounded-pill px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.04em]'
    : 'inline-flex items-center gap-1 rounded-pill px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.04em]'

  return (
    <>
      {info.has_published_update && (
        <span
          title="A verified updated fact is linked to this question — answer or show explanation to view Then vs Now."
          className={`${pillBase} border border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300`}
        >
          🔄 Updated{info.latest_update_label ? ` · ${info.latest_update_label}` : ''}
        </span>
      )}
      {info.is_historical && refYear && (
        <span
          title={`Historical Current Affairs from ${refYear}. The exam key reflects ${refYear}; facts may have changed since then.`}
          className={`${pillBase} border border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300`}
        >
          📅 {info.is_current_affairs ? `CA · ${refYear}` : `As of ${refYear}`}
        </span>
      )}
    </>
  )
}

/**
 * Pre-answer callout shown directly above historical MCQ options when a
 * published superseding Current Affairs fact exists, so learners immediately
 * see the updated answer without having to click an outdated choice.
 */
export function CurrentAffairsPreAnswerCard({
  meta,
  year,
  className = '',
}: {
  meta?: CurrentAffairsMeta | null
  year?: number | null
  className?: string
}) {
  if (!meta?.has_published_update || !meta.latest_fact_value) return null
  const refYear = meta.reference_year ?? year
  return (
    <div
      className={`rounded-[12px] border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-sm ${className}`.trim()}
      role="note"
      aria-label="Updated current affairs fact"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-emerald-800 dark:text-emerald-300">
          🔄 Updated{meta.latest_update_label ? ` · ${meta.latest_update_label}` : ' for today'}
        </span>
        {refYear && (
          <span className="font-mono text-[11px] text-secondary">
            Asked in {refYear} · options below are historical
          </span>
        )}
      </div>
      <p className="mt-1 font-semibold leading-snug text-ink">{meta.latest_fact_value}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
        {meta.latest_entity_name && <span>{meta.latest_entity_name}</span>}
        {meta.latest_source_url && (
          <a
            href={meta.latest_source_url}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-link underline"
          >
            {meta.latest_source_title || 'Primary source'} ↗
          </a>
        )}
      </div>
    </div>
  )
}

/**
 * Post-answer / explanation callout showing historical context and auto-loading
 * the latest verified published update ("Then vs Now") when available.
 */
export function CurrentAffairsUpdateCallout({
  qid,
  paperId,
  meta,
  taxonomyTopicId,
  year,
  onExposure,
}: {
  qid: string
  paperId?: string | null
  meta?: CurrentAffairsMeta | null
  taxonomyTopicId?: string | null
  year?: number | null
  onExposure?: () => void
}) {
  const info = resolveCurrentAffairsMeta(meta, taxonomyTopicId, year)
  const [items, setItems] = useState<LiveConnection[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [authNote, setAuthNote] = useState(false)

  useEffect(() => {
    if (!info?.has_published_update) return
    let cancelled = false
    setLoading(true)
    setAuthNote(false)
    reviewRequest<{ items: LiveConnection[]; message: string }>('/current-affairs/view', {
      canonical_id: qid,
      paper_id: paperId || null,
    })
      .then((res) => {
        if (cancelled) return
        setItems(res.items || [])
        if (res.items?.length) onExposure?.()
      })
      .catch((err) => {
        if (cancelled) return
        const msg = String((err as Error)?.message || '')
        if (msg.toLowerCase().includes('sign in') || msg.includes('401') || msg.includes('403')) {
          setAuthNote(true)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [qid, paperId, info?.has_published_update])

  if (!info || (!info.is_historical && !info.has_published_update)) return null
  const refYear = info.reference_year ?? year

  return (
    <div className="my-2.5 rounded-[10px] border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed">
      <div className="flex flex-wrap items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
        <span>
          {info.has_published_update
            ? `🔄 Then (${refYear || 'Exam year'}) vs Now — Updated Fact Available`
            : `📅 Historical Current Affairs${refYear ? ` (${refYear})` : ''}`}
        </span>
      </div>
      <p className="mt-1 text-secondary">
        The exam answer key reflects the fact as of the {refYear ? `${refYear} ` : ''}paper and stays unchanged for historical scoring
        {!info.has_published_update ? '; this fact may have changed since then.' : '.'}
      </p>

      {loading && <p className="mt-2 text-muted">Loading latest verified update…</p>}

      {authNote && (
        <p className="mt-2 text-secondary">
          <Link to={'/login?next=' + encodeURIComponent(window.location.pathname + window.location.search)} className="font-semibold text-link underline">
            Sign in
          </Link>{' '}
          to view the full verified dated update and official source.
        </p>
      )}

      {items && items.length > 0 && (
        <div className="mt-2 space-y-2">
          {items.map((conn) => {
            const latest = conn.facts?.[0]
            if (!latest) return null
            return (
              <div key={conn.id} className="rounded-[8px] border border-emerald-500/35 bg-card p-2.5">
                <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                  Latest ({latest.period_label || latest.effective_on || latest.checked_on}): {conn.name}
                </div>
                <p className="mt-1 text-ink">{latest.value}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                  <span>Checked {latest.checked_on}</span>
                  {latest.source_url && (
                    <a
                      href={latest.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-link underline"
                    >
                      {latest.source_title || 'Official source'} ↗
                    </a>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
