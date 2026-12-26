import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { accountGeneration } from '../lib/accountContext'
import { reviewRequest } from '../lib/review'
import '../styles/finna-analytics.css'

interface DailyPoint {
  day: string
  pageviews: number
  visitors: number
  attempts: number
  active_learners: number
  signups: number
}

interface HourlyPoint {
  hour: string
  views: number
  visitors: number
}

interface RankedPage {
  path: string
  views: number
  visitors: number
  avg_sec: number
}

interface RankedExam {
  exam_id: string
  title: string
  views: number
  visitors: number
}

interface PractisedExam {
  exam_id: string
  title: string
  attempts: number
  learners: number
  accuracy_pct: number
}

interface PractisedSubject {
  subject: string
  attempts: number
  learners: number
  accuracy_pct: number
}

interface RankedReferrer {
  source: string
  visits: number
  visitors: number
}

interface RankedDim {
  label: string
  visitors: number
  views: number
}

interface FunnelStep {
  step: string
  count: number
  note: string
}

interface AnalyticsSnapshot {
  observed_at: string
  window_days: number
  table_ready: boolean
  kpis: {
    pageviews: number
    pageviews_delta: number | null
    unique_visitors: number
    visitors_delta: number | null
    live_now: number
    avg_duration_sec: number
    bounce_rate_pct: number
    signed_in_share_pct: number
    dau: number
    wau: number
    mau: number
    signups: number
    signups_delta: number | null
    total_registered: number
    verified_accounts: number
    guest_records: number
    attempts: number
    attempts_delta: number | null
    accuracy_pct: number
    active_practisers: number
    mocks_completed: number
    mocks_delta: number | null
  }
  billing: {
    active_pro_subs: number
    active_grants: number
    net_revenue_inr: number
    window_revenue_inr: number
    pro_conversion_pct: number
  }
  retention: {
    d1_pct: number
    d1_base: number
    d7_pct: number
    d7_base: number
    d30_pct: number
    d30_base: number
    stickiness_pct: number
  }
  feature_adoption: { feature: string; users: number; events: number }[]
  top_practised_exams: PractisedExam[]
  top_practised_subjects: PractisedSubject[]
  districts: { district: string; learners: number }[]
  daily: DailyPoint[]
  hourly: HourlyPoint[]
  top_pages: RankedPage[]
  top_exams: RankedExam[]
  referrers: RankedReferrer[]
  surfaces: RankedDim[]
  devices: RankedDim[]
  oses: RankedDim[]
  browsers: RankedDim[]
  funnel: FunnelStep[]
  vitals?: {
    samples: number
    lcp_p75_ms: number | null
    inp_p75_ms: number | null
    cls_p75: number | null
    ttfb_p75_ms: number | null
  }
  search: {
    total_searches: number
    zero_result_searches: number
    zero_rate_pct: number
    top_terms: { term: string; hits: number; avg_results: number }[]
    top_zero_terms: { term: string; hits: number }[]
  }
}

interface UserUsageRow {
  id: string
  handle: string
  name: string | null
  email: string
  email_verified: boolean
  role: string
  plan_code: string | null
  plan_status: string | null
  plan_ends_at: string | null
  is_pro: boolean
  created_at: string
  primary_exam: string
  district: string
  current_streak: number
  longest_streak: number
  total_attempts: number
  window_attempts: number
  accuracy_pct: number
  mocks_completed: number
  vault_items: number
  posts_count: number
  last_active_at: string | null
}

interface UsersResponse {
  window_days: number
  segment: string
  sort: string
  query: string
  offset: number
  limit: number
  total: number
  summary: {
    total_all: number
    total_pro: number
    total_active: number
    total_power: number
    total_new: number
  }
  items: UserUsageRow[]
}

const WINDOWS: readonly { days: number; label: string }[] = [
  { days: 1, label: '24H' },
  { days: 7, label: '7D' },
  { days: 14, label: '14D' },
  { days: 30, label: '30D' },
  { days: 90, label: '90D' },
  { days: 180, label: '180D' },
  { days: 365, label: '1Y' },
  { days: 0, label: 'All' },
]

const SURFACE_LABEL: Record<string, string> = {
  android_app: 'Finna Android App',
  ios_app: 'Finna iOS App',
  mobile_web: 'Mobile Web',
  web: 'Desktop Web',
}

function fmtNum(n: number): string {
  return n.toLocaleString('en-IN')
}

function fmtDur(sec: number): string {
  if (!sec) return '0s'
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
}

function fmtRel(iso: string | null): string {
  if (!iso) return 'Never'
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  const d = Math.floor(diffSec / 86400)
  if (d < 30) return `${d}d ago`
  return fmtDate(iso)
}

function downloadCsv(filename: string, headers: string[], rows: (string | number | boolean | null | undefined)[][]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function DeltaPill({ value }: { value: number | null }) {
  if (value === null || Number.isNaN(value)) return null
  const cls = value > 0 ? 'is-up' : value < 0 ? 'is-down' : 'is-flat'
  const sign = value > 0 ? '+' : ''
  return <span className={`wa-delta ${cls}`}>{sign}{value}%</span>
}

function vitalGrade(metric: 'lcp' | 'inp' | 'cls' | 'ttfb', val: number | null): { label: string; cls: string } {
  if (val === null) return { label: 'No data', cls: 'is-flat' }
  const limits: Record<typeof metric, [number, number]> = {
    lcp: [2500, 4000],
    inp: [200, 500],
    cls: [0.1, 0.25],
    ttfb: [800, 1800],
  }
  const [good, poor] = limits[metric]
  if (val <= good) return { label: 'Good', cls: 'is-up' }
  if (val <= poor) return { label: 'Needs work', cls: 'is-warn' }
  return { label: 'Poor', cls: 'is-down' }
}

function TrendChart({
  data,
  mode,
}: {
  data: DailyPoint[]
  mode: 'traffic' | 'attempts' | 'signups'
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const activeIdx = hoverIdx !== null && data[hoverIdx] ? hoverIdx : data.length - 1
  const active = data[activeIdx]

  const { primaryPts, secondaryPts, areaPath, maxVal } = useMemo(() => {
    const w = 720
    const h = 190
    const padX = 8
    const padY = 14
    const vals1 = data.map((d) =>
      mode === 'traffic' ? d.pageviews : mode === 'attempts' ? d.attempts : d.signups,
    )
    const vals2 =
      mode === 'traffic'
        ? data.map((d) => d.visitors)
        : mode === 'attempts'
          ? data.map((d) => d.active_learners)
          : []
    const maxV = Math.max(1, ...vals1, ...vals2)
    const stepX = data.length > 1 ? (w - padX * 2) / (data.length - 1) : 0
    const toPt = (v: number, i: number) => {
      const x = padX + i * stepX
      const y = h - padY - (v / maxV) * (h - padY * 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    }
    const p1 = vals1.map(toPt)
    const p2 = vals2.map(toPt)
    const firstX = padX
    const lastX = padX + Math.max(0, data.length - 1) * stepX
    const area = p1.length
      ? `M ${firstX},${h - padY} L ${p1.join(' L ')} L ${lastX.toFixed(1)},${h - padY} Z`
      : ''
    return { primaryPts: p1.join(' '), secondaryPts: p2.join(' '), areaPath: area, maxVal: maxV }
  }, [data, mode])

  if (!data.length) return <p className="wa-empty">No daily data recorded yet for this window.</p>

  const w = 720
  const h = 190
  const padX = 8
  const padY = 14
  const stepX = data.length > 1 ? (w - padX * 2) / (data.length - 1) : 0
  const activeX = padX + activeIdx * stepX

  return (
    <div className="wa-chart-wrap">
      {active && (
        <div className="wa-chart-inspector">
          <span className="wa-chart-date">{active.day}</span>
          {mode === 'traffic' && (
            <>
              <span>Pageviews: <strong>{fmtNum(active.pageviews)}</strong></span>
              <span>Visitors: <strong>{fmtNum(active.visitors)}</strong></span>
            </>
          )}
          {mode === 'attempts' && (
            <>
              <span>Questions practised: <strong>{fmtNum(active.attempts)}</strong></span>
              <span>Active learners: <strong>{fmtNum(active.active_learners)}</strong></span>
            </>
          )}
          {mode === 'signups' && (
            <span>New sign-ups: <strong>{fmtNum(active.signups)}</strong></span>
          )}
          <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-secondary)' }}>
            Peak: {fmtNum(maxVal)}
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="wa-chart-svg"
        role="img"
        aria-label="Daily website trend chart"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="waAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => {
          const y = h - padY - f * (h - padY * 2)
          return (
            <line
              key={f}
              x1={padX}
              x2={w - padX}
              y1={y}
              y2={y}
              stroke="var(--line)"
              strokeDasharray="3 4"
            />
          )
        })}
        {areaPath && <path d={areaPath} fill="url(#waAreaGrad)" />}
        {primaryPts && (
          <polyline
            fill="none"
            stroke="#2563EB"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={primaryPts}
          />
        )}
        {secondaryPts && (
          <polyline
            fill="none"
            stroke="#0D9488"
            strokeWidth="2"
            strokeDasharray="5 3"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={secondaryPts}
          />
        )}
        <line
          x1={activeX}
          x2={activeX}
          y1={padY}
          y2={h - padY}
          stroke="var(--text-secondary)"
          strokeOpacity="0.4"
          strokeDasharray="3 3"
        />
        {data.map((d, i) => {
          const sliceW = data.length > 1 ? (w - padX * 2) / (data.length - 1) : w
          const x = Math.max(0, padX + i * stepX - sliceW / 2)
          return (
            <rect
              key={d.day}
              x={x}
              y={0}
              width={Math.max(6, sliceW)}
              height={h}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
              onClick={() => setHoverIdx(i)}
            />
          )
        })}
      </svg>
    </div>
  )
}

export default function WebsiteAnalyticsDashboard() {
  const [days, setDays] = useState<number>(30)
  const [view, setView] = useState<'overview' | 'users' | 'deep'>('overview')
  const [chartMode, setChartMode] = useState<'traffic' | 'attempts' | 'signups'>('attempts')
  const [techTab, setTechTab] = useState<'surfaces' | 'devices' | 'oses' | 'browsers'>('surfaces')

  const [data, setData] = useState<AnalyticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)

  // Users Directory state
  const [userQuery, setUserQuery] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [userSegment, setUserSegment] = useState<'all' | 'active' | 'pro' | 'new' | 'power' | 'inactive'>('all')
  const [userSort, setUserSort] = useState<'last_active' | 'attempts' | 'window_attempts' | 'joined' | 'streak' | 'mocks'>('last_active')
  const [userOffset, setUserOffset] = useState(0)
  const [usersData, setUsersData] = useState<UsersResponse | null>(null)
  const [usersLoading, setUsersLoading] = useState(false)
  const [usersError, setUsersError] = useState('')

  useEffect(() => {
    const t = window.setTimeout(() => {
      setUserSearch(userQuery.trim())
      setUserOffset(0)
    }, 220)
    return () => window.clearTimeout(t)
  }, [userQuery])

  useEffect(() => {
    const clear = () => {
      setData(null)
      setUsersData(null)
      setError('')
      setRefresh((n) => n + 1)
    }
    window.addEventListener('ism-auth-change', clear)
    window.addEventListener('ism-auth-expired', clear)
    return () => {
      window.removeEventListener('ism-auth-change', clear)
      window.removeEventListener('ism-auth-expired', clear)
    }
  }, [])

  useEffect(() => {
    let active = true
    const epoch = accountGeneration()
    setLoading(true)
    setError('')
    reviewRequest<AnalyticsSnapshot>(`/admin/analytics?days=${days}`)
      .then((res) => {
        if (active && epoch === accountGeneration()) {
          setData(res)
          if (res.kpis.pageviews > 0 && chartMode === 'attempts') {
            setChartMode('traffic')
          }
        }
      })
      .catch((e) => {
        if (active && epoch === accountGeneration()) {
          setError(e instanceof Error ? e.message : 'Website analytics could not load.')
        }
      })
      .finally(() => {
        if (active && epoch === accountGeneration()) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [days, refresh])

  useEffect(() => {
    if (view !== 'users') return
    let active = true
    const epoch = accountGeneration()
    setUsersLoading(true)
    setUsersError('')
    const qs = new URLSearchParams({
      days: String(days),
      segment: userSegment,
      sort: userSort,
      offset: String(userOffset),
      limit: '25',
      ...(userSearch ? { q: userSearch } : {}),
    })
    reviewRequest<UsersResponse>(`/admin/analytics/users?${qs.toString()}`)
      .then((res) => {
        if (active && epoch === accountGeneration()) setUsersData(res)
      })
      .catch((e) => {
        if (active && epoch === accountGeneration()) {
          setUsersError(e instanceof Error ? e.message : 'User list could not load.')
        }
      })
      .finally(() => {
        if (active && epoch === accountGeneration()) setUsersLoading(false)
      })
    return () => {
      active = false
    }
  }, [view, days, userSegment, userSort, userOffset, userSearch, refresh])

  const windowLabel = days === 0 ? 'All Time' : days === 1 ? 'Last 24 Hours' : `Last ${days} Days`
  const k = data?.kpis
  const techRows = data ? data[techTab] : []
  const maxTech = Math.max(1, ...techRows.map((r) => r.visitors))
  const maxPage = Math.max(1, ...(data?.top_pages.map((p) => p.views) || [1]))
  const maxExam = Math.max(1, ...(data?.top_exams.map((e) => e.views) || [1]))
  const maxPractisedExam = Math.max(1, ...(data?.top_practised_exams.map((e) => e.attempts) || [1]))
  const maxPractisedSubj = Math.max(1, ...(data?.top_practised_subjects.map((s) => s.attempts) || [1]))
  const maxFeat = Math.max(1, ...(data?.feature_adoption.map((f) => f.users) || [1]))
  const maxDist = Math.max(1, ...(data?.districts.map((d) => d.learners) || [1]))
  const maxRef = Math.max(1, ...(data?.referrers.map((r) => r.visits) || [1]))
  const maxHour = Math.max(1, ...(data?.hourly.map((h) => h.views) || [1]))
  const maxSearch = Math.max(1, ...(data?.search.top_terms.map((t) => t.hits) || [1]))
  const maxZero = Math.max(1, ...(data?.search.top_zero_terms.map((t) => t.hits) || [1]))
  const funnelTop = Math.max(1, data?.funnel[0]?.count || 1)

  function exportDailyCsv() {
    if (!data?.daily.length) return
    downloadCsv(
      `finna-analytics-daily-${days || 'all'}d.csv`,
      ['date_ist', 'pageviews', 'visitors', 'attempts', 'active_learners', 'signups'],
      data.daily.map((d) => [d.day, d.pageviews, d.visitors, d.attempts, d.active_learners, d.signups]),
    )
  }

  function exportUsersCsv() {
    if (!usersData?.items.length) return
    downloadCsv(
      `finna-users-${userSegment}-${days || 'all'}d.csv`,
      [
        'id',
        'handle',
        'name',
        'email',
        'plan',
        'primary_exam',
        'district',
        'streak',
        'window_attempts',
        'total_attempts',
        'accuracy_pct',
        'mocks',
        'vault_items',
        'posts',
        'joined_at',
        'last_active_at',
      ],
      usersData.items.map((u) => [
        u.id,
        u.handle,
        u.name || '',
        u.email,
        u.is_pro ? 'Pro' : 'Free',
        u.primary_exam,
        u.district,
        u.current_streak,
        u.window_attempts,
        u.total_attempts,
        u.accuracy_pct,
        u.mocks_completed,
        u.vault_items,
        u.posts_count,
        u.created_at,
        u.last_active_at || '',
      ]),
    )
  }

  return (
    <div className="wa-wrap" aria-busy={loading}>
      <header className="wa-hero">
        <div className="wa-hero-left">
          <div className="wa-hero-kicker">
            <span>Finna Owner Analytics · Web &amp; Android App</span>
            <span className="wa-live-pill">
              <i className="wa-live-dot" aria-hidden="true" />
              {k ? `${fmtNum(k.live_now)} live now` : 'Live'}
            </span>
          </div>
          <h2>Website, Users &amp; Learning Analytics</h2>
          <p className="wa-hero-sub">
            Traffic, full user usage directory, retention cohorts, feature adoption, billing, search gaps &amp; Core Web Vitals.
          </p>
        </div>
        <div className="wa-controls">
          <div className="wa-seg" role="group" aria-label="Time window">
            {WINDOWS.map((w) => (
              <button
                key={w.days}
                type="button"
                className={days === w.days ? 'is-on' : ''}
                onClick={() => {
                  setDays(w.days)
                  setUserOffset(0)
                }}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="wa-refresh"
            disabled={loading}
            onClick={() => setRefresh((n) => n + 1)}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="wa-nav-tabs">
        <div className="wa-view-pills" role="tablist" aria-label="Analytics sections">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'overview'}
            className={view === 'overview' ? 'is-on' : ''}
            onClick={() => setView('overview')}
          >
            Overview &amp; Traffic
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'users'}
            className={view === 'users' ? 'is-on' : ''}
            onClick={() => setView('users')}
          >
            Users &amp; Usage{k ? ` (${fmtNum(k.total_registered)})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'deep'}
            className={view === 'deep' ? 'is-on' : ''}
            onClick={() => setView('deep')}
          >
            Retention, Features &amp; Search
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {view === 'users' ? (
            <button type="button" className="wa-export-btn" onClick={exportUsersCsv} disabled={!usersData?.items.length}>
              Export Users CSV ↓
            </button>
          ) : (
            <button type="button" className="wa-export-btn" onClick={exportDailyCsv} disabled={!data?.daily.length}>
              Export Daily CSV ↓
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="wa-banner">
          {error}{' '}
          <button type="button" className="underline font-bold ml-2" onClick={() => setRefresh((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}

      {data && !data.table_ready && (
        <div role="status" className="wa-banner">
          Migration <code>0170_web_analytics.sql</code> is not applied on this database yet. Learner sign-ups, attempts, mocks, and search metrics are live.
        </div>
      )}

      {/* ──────────────── TAB 1: OVERVIEW & TRAFFIC ──────────────── */}
      {view === 'overview' && k && data && (
        <>
          <section className="wa-kpi-grid" aria-label="Key metrics">
            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Registered Users</span>
                <DeltaPill value={k.signups_delta} />
              </div>
              <strong className="wa-kpi-val">{fmtNum(k.total_registered)}</strong>
              <span className="wa-kpi-sub">
                +{fmtNum(k.signups)} new ({windowLabel}) · {fmtNum(k.verified_accounts)} verified
              </span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Active Learners</span>
              </div>
              <strong className="wa-kpi-val">
                {fmtNum(k.dau)} <small style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)' }}>DAU</small>
              </strong>
              <span className="wa-kpi-sub">
                WAU {fmtNum(k.wau)} · MAU {fmtNum(k.mau)} · Stickiness {data.retention.stickiness_pct}%
              </span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Questions Practised</span>
                <DeltaPill value={k.attempts_delta} />
              </div>
              <strong className="wa-kpi-val">{fmtNum(k.attempts)}</strong>
              <span className="wa-kpi-sub">
                {k.accuracy_pct}% avg accuracy · {fmtNum(k.active_practisers)} learners
              </span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Mocks Completed</span>
                <DeltaPill value={k.mocks_delta} />
              </div>
              <strong className="wa-kpi-val">{fmtNum(k.mocks_completed)}</strong>
              <span className="wa-kpi-sub">Submitted timed sessions ({windowLabel})</span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Pageviews</span>
                <DeltaPill value={k.pageviews_delta} />
              </div>
              <strong className="wa-kpi-val">{fmtNum(k.pageviews)}</strong>
              <span className="wa-kpi-sub">
                {fmtNum(k.unique_visitors)} unique visitors · {k.signed_in_share_pct}% signed-in
              </span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Avg Time / Page</span>
              </div>
              <strong className="wa-kpi-val">{fmtDur(k.avg_duration_sec)}</strong>
              <span className="wa-kpi-sub">Bounce rate {k.bounce_rate_pct}%</span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Pro &amp; Revenue</span>
              </div>
              <strong className="wa-kpi-val">₹{fmtNum(Math.round(data.billing.net_revenue_inr))}</strong>
              <span className="wa-kpi-sub">
                {fmtNum(data.billing.active_pro_subs)} paid Pro · {fmtNum(data.billing.active_grants)} grants ({data.billing.pro_conversion_pct}%)
              </span>
            </article>

            <article className="wa-kpi">
              <div className="wa-kpi-top">
                <span className="wa-kpi-label">Searches</span>
              </div>
              <strong className="wa-kpi-val">{fmtNum(data.search.total_searches)}</strong>
              <span className="wa-kpi-sub">
                {data.search.zero_rate_pct}% zero-result ({fmtNum(data.search.zero_result_searches)})
              </span>
            </article>
          </section>

          <section className="wa-card" aria-label="Daily activity trend">
            <div className="wa-card-head">
              <div>
                <h3>Daily Trend ({windowLabel} · IST)</h3>
                <p>Hover or tap any day to inspect exact counts.</p>
              </div>
              <div className="wa-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartMode === 'traffic'}
                  className={chartMode === 'traffic' ? 'is-on' : ''}
                  onClick={() => setChartMode('traffic')}
                >
                  Pageviews &amp; Visitors
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartMode === 'attempts'}
                  className={chartMode === 'attempts' ? 'is-on' : ''}
                  onClick={() => setChartMode('attempts')}
                >
                  Questions Practised
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartMode === 'signups'}
                  className={chartMode === 'signups' ? 'is-on' : ''}
                  onClick={() => setChartMode('signups')}
                >
                  New Sign-ups
                </button>
              </div>
            </div>
            <TrendChart data={data.daily} mode={chartMode} />
          </section>

          <div className="wa-grid-2">
            <section className="wa-card" aria-label="Study conversion funnel">
              <div className="wa-card-head">
                <div>
                  <h3>Learner Funnel ({windowLabel})</h3>
                  <p>Visitors → Sign-ups → Active Practisers → Mock Finishers</p>
                </div>
              </div>
              <div className="wa-funnel">
                {data.funnel.map((step, i) => {
                  const pct = Math.min(100, Math.round((step.count / funnelTop) * 100))
                  return (
                    <div key={step.step} className="wa-funnel-step">
                      <div>
                        <strong style={{ fontSize: 13.5 }}>{i + 1}. {step.step}</strong>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{step.note}</div>
                      </div>
                      <div className="wa-bar-meta">
                        <span>{fmtNum(step.count)}</span>
                        <small>{pct}%</small>
                      </div>
                      <div className="wa-funnel-track">
                        <div className="wa-funnel-fill" style={{ width: `${Math.max(pct, step.count ? 2 : 0)}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="wa-card" aria-label="24-hour activity pulse">
              <div className="wa-card-head">
                <div>
                  <h3>24-Hour Traffic Pulse (IST)</h3>
                  <p>Peak study hours across the last 24 hours.</p>
                </div>
              </div>
              {data.hourly.length ? (
                <div className="wa-hourly">
                  {data.hourly.map((h, idx) => {
                    const pct = Math.max(4, Math.round((h.views / maxHour) * 100))
                    return (
                      <div
                        key={h.hour}
                        className="wa-hour-col"
                        title={`${h.hour} IST — ${fmtNum(h.views)} views (${fmtNum(h.visitors)} visitors)`}
                      >
                        <div className="wa-hour-bar" style={{ height: `${pct}%` }} />
                        <span className="wa-hour-lbl">{idx % 4 === 0 ? h.hour.slice(0, 2) : ''}</span>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="wa-empty">Hourly traffic will populate as pageviews arrive.</p>
              )}
            </section>
          </div>

          <div className="wa-grid-2">
            <section className="wa-card" aria-label="Top pages">
              <div className="wa-card-head">
                <div>
                  <h3>Top Pages</h3>
                  <p>Most visited routes with average time on page.</p>
                </div>
              </div>
              {data.top_pages.length ? (
                <div className="wa-list">
                  {data.top_pages.map((p) => (
                    <div key={p.path} className="wa-bar-row">
                      <div className="wa-bar-fill" style={{ width: `${Math.round((p.views / maxPage) * 100)}%` }} />
                      <span className="wa-bar-label" title={p.path}>{p.path}</span>
                      <span className="wa-bar-meta">
                        <small>{fmtDur(p.avg_sec)}</small>
                        <span>{fmtNum(p.views)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No pageviews recorded in this window yet.</p>
              )}
            </section>

            <section className="wa-card" aria-label="Traffic sources">
              <div className="wa-card-head">
                <div>
                  <h3>Traffic Sources &amp; Referrers</h3>
                  <p>External referrers, UTM sources, and direct/app traffic.</p>
                </div>
              </div>
              {data.referrers.length ? (
                <div className="wa-list">
                  {data.referrers.map((r) => (
                    <div key={r.source} className="wa-bar-row">
                      <div className="wa-bar-fill" style={{ width: `${Math.round((r.visits / maxRef) * 100)}%` }} />
                      <span className="wa-bar-label">{r.source}</span>
                      <span className="wa-bar-meta">
                        <small>{fmtNum(r.visitors)} uv</small>
                        <span>{fmtNum(r.visits)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No referrer data recorded in this window yet.</p>
              )}
            </section>
          </div>

          <section className="wa-card" aria-label="Real-user speed and Core Web Vitals">
            <div className="wa-card-head">
              <div>
                <h3>Real-User Speed (Core Web Vitals · p75)</h3>
                <p>
                  Measured from real learner browsers &amp; the Finna Android app
                  {data.vitals?.samples ? ` (${fmtNum(data.vitals.samples)} samples)` : ''}.
                </p>
              </div>
            </div>
            <div className="wa-kpi-grid">
              {([
                {
                  key: 'lcp' as const,
                  label: 'LCP (Load)',
                  val: data.vitals?.lcp_p75_ms ?? null,
                  text: data.vitals?.lcp_p75_ms != null ? `${(data.vitals.lcp_p75_ms / 1000).toFixed(2)}s` : '—',
                  hint: 'Target ≤ 2.5s',
                },
                {
                  key: 'inp' as const,
                  label: 'INP (Tap Speed)',
                  val: data.vitals?.inp_p75_ms ?? null,
                  text: data.vitals?.inp_p75_ms != null ? `${fmtNum(data.vitals.inp_p75_ms)} ms` : '—',
                  hint: 'Target ≤ 200 ms',
                },
                {
                  key: 'cls' as const,
                  label: 'CLS (Stability)',
                  val: data.vitals?.cls_p75 ?? null,
                  text: data.vitals?.cls_p75 != null ? data.vitals.cls_p75.toFixed(3) : '—',
                  hint: 'Target ≤ 0.10',
                },
                {
                  key: 'ttfb' as const,
                  label: 'TTFB (Server)',
                  val: data.vitals?.ttfb_p75_ms ?? null,
                  text: data.vitals?.ttfb_p75_ms != null ? `${fmtNum(data.vitals.ttfb_p75_ms)} ms` : '—',
                  hint: 'Target ≤ 800 ms',
                },
              ]).map((v) => {
                const g = vitalGrade(v.key, v.val)
                return (
                  <div key={v.key} className="wa-vital-box">
                    <div className="wa-kpi-top">
                      <span className="wa-kpi-label">{v.label}</span>
                      <span className={`wa-delta ${g.cls}`}>{g.label}</span>
                    </div>
                    <strong className="wa-kpi-val">{v.text}</strong>
                    <span className="wa-kpi-sub">{v.hint}</span>
                  </div>
                )
              })}
            </div>
          </section>
        </>
      )}

      {/* ──────────────── TAB 2: USERS & USAGE DIRECTORY ──────────────── */}
      {view === 'users' && (
        <section className="wa-card" aria-label="Registered users and usage directory" aria-busy={usersLoading}>
          <div className="wa-card-head">
            <div>
              <h3>Registered Users &amp; Activity ({windowLabel})</h3>
              <p>
                {usersData
                  ? `${fmtNum(usersData.summary.total_all)} registered · ${fmtNum(usersData.summary.total_active)} active in window · ${fmtNum(usersData.summary.total_pro)} Pro · ${fmtNum(usersData.summary.total_power)} power learners (50+ Qs)`
                  : 'Loading learner directory…'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link to="/admin/bank?tab=users" className="wa-export-btn" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
                Account Viewer →
              </Link>
              <Link to="/admin/bank?tab=rewards" className="wa-export-btn" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
                Grant Pro Days →
              </Link>
            </div>
          </div>

          <div className="wa-users-bar">
            <input
              type="search"
              className="wa-search-input"
              aria-label="Search users by name, handle or email"
              placeholder="Search handle, name, email or ID…"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
            />
            <div className="wa-tabs" role="tablist" aria-label="User segment">
              {([
                ['all', 'All'],
                ['active', 'Active'],
                ['pro', 'Pro'],
                ['new', 'New'],
                ['power', 'Power (50+)'],
                ['inactive', 'Idle 7d+'],
              ] as const).map(([seg, lbl]) => (
                <button
                  key={seg}
                  type="button"
                  role="tab"
                  aria-selected={userSegment === seg}
                  className={userSegment === seg ? 'is-on' : ''}
                  onClick={() => {
                    setUserSegment(seg)
                    setUserOffset(0)
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <select
              className="wa-select"
              aria-label="Sort users"
              value={userSort}
              onChange={(e) => {
                setUserSort(e.target.value as typeof userSort)
                setUserOffset(0)
              }}
            >
              <option value="last_active">Sort: Last active</option>
              <option value="window_attempts">Sort: Window Qs</option>
              <option value="attempts">Sort: Total Qs</option>
              <option value="joined">Sort: Newest joined</option>
              <option value="streak">Sort: Streak</option>
              <option value="mocks">Sort: Mocks</option>
            </select>
          </div>

          {usersError && <div role="alert" className="wa-banner">{usersError}</div>}

          <div className="wa-table-wrap">
            <table className="wa-table">
              <thead>
                <tr>
                  <th>Learner</th>
                  <th>Plan</th>
                  <th>Exam / District</th>
                  <th>Qs ({days === 0 ? 'All' : `${days}d`})</th>
                  <th>Total Qs</th>
                  <th>Accuracy</th>
                  <th>Mocks</th>
                  <th>Streak</th>
                  <th>Vault / Posts</th>
                  <th>Joined</th>
                  <th>Last Active</th>
                </tr>
              </thead>
              <tbody>
                {usersLoading && !usersData?.items.length ? (
                  <tr>
                    <td colSpan={11} style={{ textAlign: 'center', padding: 24, color: 'var(--text-secondary)' }}>
                      Loading users…
                    </td>
                  </tr>
                ) : !usersData?.items.length ? (
                  <tr>
                    <td colSpan={11} style={{ textAlign: 'center', padding: 24, color: 'var(--text-secondary)' }}>
                      No learners match this filter.
                    </td>
                  </tr>
                ) : (
                  usersData.items.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="wa-user-cell">
                          <strong>
                            {u.name || u.handle}{' '}
                            <span style={{ fontWeight: 600, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                              @{u.handle}
                            </span>
                          </strong>
                          <small>
                            {u.email}
                            {u.email_verified ? ' ✓' : ''}
                          </small>
                        </div>
                      </td>
                      <td>
                        <span className={`wa-plan-badge ${u.is_pro ? 'is-pro' : 'is-free'}`}>
                          {u.is_pro ? 'Pro' : 'Free'}
                        </span>
                      </td>
                      <td>
                        <div className="wa-user-cell" style={{ minWidth: 120 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{u.primary_exam || '—'}</span>
                          {u.district && <small>{u.district}</small>}
                        </div>
                      </td>
                      <td className="wa-mono"><strong>{fmtNum(u.window_attempts)}</strong></td>
                      <td className="wa-mono">{fmtNum(u.total_attempts)}</td>
                      <td className="wa-mono">{u.total_attempts ? `${u.accuracy_pct}%` : '—'}</td>
                      <td className="wa-mono">{fmtNum(u.mocks_completed)}</td>
                      <td className="wa-mono">
                        {u.current_streak}d <small style={{ color: 'var(--text-secondary)' }}>(max {u.longest_streak})</small>
                      </td>
                      <td className="wa-mono">
                        {fmtNum(u.vault_items)} / {fmtNum(u.posts_count)}
                      </td>
                      <td className="wa-mono" style={{ whiteSpace: 'nowrap' }}>{fmtDate(u.created_at)}</td>
                      <td className="wa-mono" style={{ whiteSpace: 'nowrap' }} title={u.last_active_at || ''}>
                        {fmtRel(u.last_active_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {usersData && usersData.total > 0 && (
            <div className="wa-pager">
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Showing {userOffset + 1}–{Math.min(userOffset + usersData.limit, usersData.total)} of{' '}
                <strong>{fmtNum(usersData.total)}</strong> learners
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  disabled={userOffset === 0 || usersLoading}
                  onClick={() => setUserOffset(Math.max(0, userOffset - 25))}
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  disabled={userOffset + 25 >= usersData.total || usersLoading}
                  onClick={() => setUserOffset(userOffset + 25)}
                >
                  Next →
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ──────────────── TAB 3: RETENTION, FEATURES & SEARCH ──────────────── */}
      {view === 'deep' && data && (
        <>
          <section className="wa-card" aria-label="Retention and stickiness">
            <div className="wa-card-head">
              <div>
                <h3>Cohort Retention &amp; Stickiness</h3>
                <p>Share of registered learners returning to practise on Day 1, Day 7, and Day 30 after sign-up.</p>
              </div>
            </div>
            <div className="wa-kpi-grid">
              <div className="wa-vital-box">
                <span className="wa-kpi-label">DAU / MAU Stickiness</span>
                <strong className="wa-kpi-val">{data.retention.stickiness_pct}%</strong>
                <span className="wa-kpi-sub">Benchmark ≥ 20% for daily prep apps</span>
              </div>
              <div className="wa-vital-box">
                <span className="wa-kpi-label">Day 1 Retention</span>
                <strong className="wa-kpi-val">{data.retention.d1_pct}%</strong>
                <span className="wa-kpi-sub">Cohort base: {fmtNum(data.retention.d1_base)} sign-ups</span>
              </div>
              <div className="wa-vital-box">
                <span className="wa-kpi-label">Day 7 Retention</span>
                <strong className="wa-kpi-val">{data.retention.d7_pct}%</strong>
                <span className="wa-kpi-sub">Cohort base: {fmtNum(data.retention.d7_base)} sign-ups</span>
              </div>
              <div className="wa-vital-box">
                <span className="wa-kpi-label">Day 30 Retention</span>
                <strong className="wa-kpi-val">{data.retention.d30_pct}%</strong>
                <span className="wa-kpi-sub">Cohort base: {fmtNum(data.retention.d30_base)} sign-ups</span>
              </div>
            </div>
          </section>

          <div className="wa-grid-2">
            <section className="wa-card" aria-label="Feature adoption">
              <div className="wa-card-head">
                <div>
                  <h3>Feature Adoption ({windowLabel})</h3>
                  <p>Distinct learners using each Finna module.</p>
                </div>
              </div>
              <div className="wa-list">
                {data.feature_adoption.map((f) => (
                  <div key={f.feature} className="wa-bar-row">
                    <div className="wa-bar-fill is-teal" style={{ width: `${Math.round((f.users / maxFeat) * 100)}%` }} />
                    <span className="wa-bar-label">{f.feature}</span>
                    <span className="wa-bar-meta">
                      <small>{fmtNum(f.events)} acts</small>
                      <span>{fmtNum(f.users)} users</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="wa-card" aria-label="Platforms and devices">
              <div className="wa-card-head">
                <div>
                  <h3>Platforms &amp; Devices</h3>
                  <p>App vs. Mobile Web vs. Desktop, OS, and browsers.</p>
                </div>
                <div className="wa-tabs" role="tablist">
                  {(
                    [
                      ['surfaces', 'App / Web'],
                      ['devices', 'Devices'],
                      ['oses', 'OS'],
                      ['browsers', 'Browsers'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={techTab === key}
                      className={techTab === key ? 'is-on' : ''}
                      onClick={() => setTechTab(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {techRows.length ? (
                <div className="wa-list">
                  {techRows.map((row) => (
                    <div key={row.label} className="wa-bar-row">
                      <div className="wa-bar-fill is-teal" style={{ width: `${Math.round((row.visitors / maxTech) * 100)}%` }} />
                      <span className="wa-bar-label">
                        {techTab === 'surfaces' ? (SURFACE_LABEL[row.label] || row.label) : row.label}
                      </span>
                      <span className="wa-bar-meta">
                        <small>{fmtNum(row.views)} pv</small>
                        <span>{fmtNum(row.visitors)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No device breakdown recorded in this window yet.</p>
              )}
            </section>
          </div>

          <div className="wa-grid-2">
            <section className="wa-card" aria-label="Top practised exams">
              <div className="wa-card-head">
                <div>
                  <h3>Top Practised Exams ({windowLabel})</h3>
                  <p>Ranked by real question attempts, learners &amp; accuracy.</p>
                </div>
              </div>
              {data.top_practised_exams.length ? (
                <div className="wa-list">
                  {data.top_practised_exams.map((ex) => (
                    <div key={ex.exam_id} className="wa-bar-row">
                      <div className="wa-bar-fill" style={{ width: `${Math.round((ex.attempts / maxPractisedExam) * 100)}%` }} />
                      <span className="wa-bar-label" title={ex.title}>{ex.title}</span>
                      <span className="wa-bar-meta">
                        <small>{ex.accuracy_pct}% acc · {fmtNum(ex.learners)} u</small>
                        <span>{fmtNum(ex.attempts)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No exam attempts recorded in this window.</p>
              )}
            </section>

            <section className="wa-card" aria-label="Top practised subjects">
              <div className="wa-card-head">
                <div>
                  <h3>Top Practised Subjects ({windowLabel})</h3>
                  <p>Subject demand &amp; learner accuracy across the bank.</p>
                </div>
              </div>
              {data.top_practised_subjects.length ? (
                <div className="wa-list">
                  {data.top_practised_subjects.map((s) => (
                    <div key={s.subject} className="wa-bar-row">
                      <div className="wa-bar-fill is-teal" style={{ width: `${Math.round((s.attempts / maxPractisedSubj) * 100)}%` }} />
                      <span className="wa-bar-label">{s.subject}</span>
                      <span className="wa-bar-meta">
                        <small>{s.accuracy_pct}% acc · {fmtNum(s.learners)} u</small>
                        <span>{fmtNum(s.attempts)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No subject activity recorded in this window.</p>
              )}
            </section>
          </div>

          <div className="wa-grid-2">
            <section className="wa-card" aria-label="Top viewed exams">
              <div className="wa-card-head">
                <div>
                  <h3>Most Viewed Exam Pages</h3>
                  <p>Traffic to `/exams/:id` and `/subjects/:id`.</p>
                </div>
              </div>
              {data.top_exams.length ? (
                <div className="wa-list">
                  {data.top_exams.map((ex) => (
                    <div key={ex.exam_id} className="wa-bar-row">
                      <div className="wa-bar-fill" style={{ width: `${Math.round((ex.views / maxExam) * 100)}%` }} />
                      <span className="wa-bar-label" title={ex.title}>{ex.title}</span>
                      <span className="wa-bar-meta">
                        <small>{fmtNum(ex.visitors)} uv</small>
                        <span>{fmtNum(ex.views)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">Exam pageviews will populate as learners browse.</p>
              )}
            </section>

            <section className="wa-card" aria-label="Mizoram district reach">
              <div className="wa-card-head">
                <div>
                  <h3>Learner Districts</h3>
                  <p>Geographic spread from learner profiles.</p>
                </div>
              </div>
              {data.districts.length ? (
                <div className="wa-list">
                  {data.districts.map((d) => (
                    <div key={d.district} className="wa-bar-row">
                      <div className="wa-bar-fill is-teal" style={{ width: `${Math.round((d.learners / maxDist) * 100)}%` }} />
                      <span className="wa-bar-label">{d.district}</span>
                      <span className="wa-bar-meta">
                        <span>{fmtNum(d.learners)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No district selections recorded yet.</p>
              )}
            </section>
          </div>

          <div className="wa-grid-2">
            <section className="wa-card" aria-label="Top searches">
              <div className="wa-card-head">
                <div>
                  <h3>Top Learner Searches</h3>
                  <p>Most frequent search queries and average matching results.</p>
                </div>
              </div>
              {data.search.top_terms.length ? (
                <div className="wa-list">
                  {data.search.top_terms.map((t) => (
                    <div key={t.term} className="wa-bar-row">
                      <div className="wa-bar-fill" style={{ width: `${Math.round((t.hits / maxSearch) * 100)}%` }} />
                      <span className="wa-bar-label">{t.term}</span>
                      <span className="wa-bar-meta">
                        <small>~{fmtNum(t.avg_results)} res</small>
                        <span>{fmtNum(t.hits)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No search queries recorded in this window yet.</p>
              )}
            </section>

            <section className="wa-card" aria-label="Zero-result searches">
              <div className="wa-card-head">
                <div>
                  <h3>Zero-Result Searches (Content Gaps)</h3>
                  <p>What learners searched for that returned 0 hits.</p>
                </div>
              </div>
              {data.search.top_zero_terms.length ? (
                <div className="wa-list">
                  {data.search.top_zero_terms.map((t) => (
                    <div key={t.term} className="wa-bar-row">
                      <div className="wa-bar-fill is-warn" style={{ width: `${Math.round((t.hits / maxZero) * 100)}%` }} />
                      <span className="wa-bar-label">{t.term}</span>
                      <span className="wa-bar-meta">
                        <span>{fmtNum(t.hits)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wa-empty">No zero-result searches in this window — great coverage!</p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
