import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest } from '../lib/review'
import { statsDate } from '../lib/stats'

interface HealthFeed {
  id: string
  title: string
  enabled: boolean
  checked_at: string | null
  last_error: string | null
  items_total: number
  items_24h: number
}

interface HealthChannel {
  id: string
  title: string
  enabled: boolean
  checked_at: string | null
  last_error: string | null
  videos_total: number
  transcripts_total: number
}

interface AutomationHealthPayload {
  overall_status: 'healthy' | 'warning' | 'degraded'
  latest_run: {
    id: number
    started_at: string
    finished_at: string | null
    status: string
  } | null
  limits: {
    gemini: {
      configured: boolean
      model: string | null
      calls_24h: number
      daily_limit: number
      remaining_24h: number
      free_only: boolean
    }
    groq?: {
      configured: boolean
      model: string | null
      free_only: boolean
    }
    supadata: {
      configured: boolean
      used_month: number
      monthly_limit: number
      remaining_month: number
    }
  }
  feeds: HealthFeed[]
  channels: HealthChannel[]
  content: {
    published_entities: number
    updated_questions: number
    briefs_ready: number
    pending_source_drafts: number
    pending_video_drafts: number
    latest_brief_date: string | null
  }
}

function meterPct(used: number, max: number): number {
  if (max <= 0) return 0
  return Math.min(100, Math.round((used / max) * 100))
}

export default function CurrentAffairsHealthPanel({ refreshToken = 0 }: { refreshToken?: number }) {
  const [health, setHealth] = useState<AutomationHealthPayload | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    setErr('')
    reviewRequest<AutomationHealthPayload>('/current-affairs/automation/health')
      .then((res) => {
        if (live) setHealth(res)
      })
      .catch((e) => {
        if (live) setErr((e as Error).message)
      })
    return () => {
      live = false
    }
  }, [refreshToken])

  if (err && !health) return null
  if (!health) {
    return (
      <section className="finna-card mb-5" role="status">
        <p className="text-xs text-secondary">Checking Current Affairs system health &amp; free-tier limits…</p>
      </section>
    )
  }

  const badgeClass =
    health.overall_status === 'healthy'
      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
      : health.overall_status === 'warning'
        ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300'
        : 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'

  const badgeText =
    health.overall_status === 'healthy'
      ? '🟢 Healthy'
      : health.overall_status === 'warning'
        ? '🟡 Partial / Quota-guarded'
        : '🔴 Attention needed'

  const geminiPct = meterPct(health.limits.gemini.calls_24h, health.limits.gemini.daily_limit)
  const supadataPct = meterPct(health.limits.supadata.used_month, health.limits.supadata.monthly_limit)
  const activeFeeds = health.feeds.filter((f) => f.enabled)
  const healthyFeeds = activeFeeds.filter((f) => !f.last_error)

  return (
    <section className="finna-card mb-5" aria-labelledby="ca-health-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${badgeClass}`}>
            {badgeText}
          </span>
          <h2 id="ca-health-title" className="text-base font-bold text-ink">
            Automation Health &amp; Free-Tier Limits
          </h2>
          {health.latest_run && (
            <span className="font-mono text-xs text-secondary">
              Last run #{health.latest_run.id} ·{' '}
              {new Date(health.latest_run.started_at).toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              IST ({health.latest_run.status})
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/daily-brief" className="font-mono text-xs font-semibold text-link hover:underline">
            View live /daily-brief ↗
          </Link>
          <span className="text-muted">·</span>
          <Link
            to="/subjects/current-affairs?ca_updated=1"
            className="font-mono text-xs font-semibold text-link hover:underline"
          >
            Verified Updates ({health.content.updated_questions}) ↗
          </Link>
        </div>
      </div>

      {/* Free-Tier Quota Meters + Content Summary */}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-hairline bg-paper p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <strong className="text-ink">Gemini Free (24h cap)</strong>
            <span className="font-mono font-bold text-ink">
              {health.limits.gemini.calls_24h} / {health.limits.gemini.daily_limit}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-hairline/60">
            <div
              className={
                'h-full rounded-full transition-all ' +
                (geminiPct >= 100 ? 'bg-amber-500' : 'bg-emerald-500')
              }
              style={{ width: `${geminiPct}%` }}
            />
          </div>
          <p className="mt-1.5 font-mono text-[11px] text-secondary">
            {health.limits.gemini.configured
              ? `${health.limits.gemini.model || 'gemini-3.5-flash'} · ${health.limits.gemini.remaining_24h} left today · free only`
              : 'Awaiting Gemini Free API key'}
          </p>
          <p className="mt-1 font-mono text-[10.5px] text-muted">
            Groq backup:{' '}
            {health.limits.groq?.configured
              ? `● Ready (${health.limits.groq.model})`
              : 'Awaiting CA_GROQ_API_KEY'}
          </p>
        </div>

        <div className="rounded-xl border border-hairline bg-paper p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <strong className="text-ink">Supadata Free (Monthly)</strong>
            <span className="font-mono font-bold text-ink">
              {health.limits.supadata.used_month} / {health.limits.supadata.monthly_limit}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-hairline/60">
            <div
              className={
                'h-full rounded-full transition-all ' +
                (supadataPct >= 90 ? 'bg-rose-500' : supadataPct >= 70 ? 'bg-amber-500' : 'bg-sky-500')
              }
              style={{ width: `${supadataPct}%` }}
            />
          </div>
          <p className="mt-1.5 font-mono text-[11px] text-secondary">
            {health.limits.supadata.configured
              ? `${health.limits.supadata.remaining_month} credits left this month · Free plan guard ON`
              : 'Awaiting Supadata Free API key'}
          </p>
        </div>

        <div className="rounded-xl border border-hairline bg-paper p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <strong className="text-ink">Frontpage &amp; Bank Output</strong>
            <span className="font-mono font-bold text-ink">
              {health.content.briefs_ready} brief{health.content.briefs_ready === 1 ? '' : 's'}
            </span>
          </div>
          <p className="mt-2 text-xs text-ink">
            Latest brief: <strong>{health.content.latest_brief_date || 'Pending'}</strong> ·{' '}
            <strong>{health.content.published_entities}</strong> Then-vs-Now entities ({health.content.updated_questions} Qs)
          </p>
          <p className="mt-1 font-mono text-[11px] text-secondary">
            Pending drafts: {health.content.pending_source_drafts} official · {health.content.pending_video_drafts} video
          </p>
        </div>
      </div>

      {/* Live Source Health Matrix */}
      <div className="mt-4 border-t border-hairline pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-secondary">
            Official Feeds ({healthyFeeds.length}/{activeFeeds.length} healthy) &amp; YouTube Channels ({health.channels.filter((c) => c.enabled).length} active)
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {health.feeds.map((f) => {
            const ok = f.enabled && !f.last_error
            return (
              <span
                key={f.id}
                title={f.last_error || `Checked ${statsDate(f.checked_at)} · ${f.items_total} total (${f.items_24h} new in 24h)`}
                className={
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ' +
                  (!f.enabled
                    ? 'border-hairline bg-paper text-muted'
                    : ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300')
                }
              >
                <span>{!f.enabled ? '⏸' : ok ? '●' : '▲'}</span>
                <span>{f.title}</span>
                <span className="opacity-75">({f.items_total})</span>
              </span>
            )
          })}
          {health.channels.map((c) => {
            const ok = c.enabled && !c.last_error
            return (
              <span
                key={c.id}
                title={c.last_error || `Checked ${statsDate(c.checked_at)} · ${c.videos_total} videos · ${c.transcripts_total} transcripts`}
                className={
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ' +
                  (!c.enabled
                    ? 'border-hairline bg-paper text-muted'
                    : ok
                      ? 'border-sky-500/35 bg-sky-500/10 text-sky-800 dark:text-sky-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300')
                }
              >
                <span>▶</span>
                <span>{c.title}</span>
                <span className="opacity-75">({c.transcripts_total} cap)</span>
              </span>
            )
          })}
        </div>
      </div>
    </section>
  )
}
