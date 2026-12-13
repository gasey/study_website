import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { accountGeneration } from '../lib/accountContext'
import { reviewRequest } from '../lib/review'

type Match = { id: string; email: string; handle: string }
type AccessReceipt = {
  starts_at: string
  ends_at: string
  active: boolean
  days?: number
  points?: number
  catalog_id?: string
}

export type AccountSnapshot = {
  observed_at: string
  read_only: boolean
  account: Match & {
    created_at: string
    role: string
    email_verified_at: string | null
    mfa_enabled: boolean
    web_sessions: number
    mobile_sessions: number
    last_activity_at: string | null
    roles: { role: string; subject_id: string | null }[]
  }
  access: {
    has_pro: boolean
    status: string
    amount_paise: number
    trial_ends_at: string | null
    plan_ends_at: string | null
    subscription_reference: string | null
    grants: AccessReceipt[]
    redemptions: AccessReceipt[]
    grants_more: boolean
    redemptions_more: boolean
  }
  study: {
    attempts: number
    verified_correct: number
    streak: {
      current_streak_days: number
      longest_streak_days: number
      last_active_ist_date: string | null
    }
    mastery: { state: string; topics: number }[]
    exams: { id: string; title: string; is_primary: boolean }[]
    exams_more: boolean
  }
  economy: {
    points: number
    xp: number
    cap_days: number
    ledger: { id: number; kind: string; xp: number; points: number; created_at: string }[]
  }
  community: {
    posts: number
    replies: number
    helpful_received: number
    weighted_helpful: number
    display_tier: string | null
    needs_approval: boolean
    can_create: boolean
    sanctioned: boolean
    blocks_given: number
    blocks_received: number
    post_reports: number
    material_reports: number
    profile_reports: number
  }
}

const fmtDate = (v: string | null) =>
  v
    ? new Date(v).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })
    : '—'

const fmtTime = (v: string | null) =>
  v
    ? new Date(v).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }) + ' IST'
    : 'None recorded'

export default function AccountViewer() {
  const [params, setParams] = useSearchParams()
  const user = params.get('user') || ''
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [results, setResults] = useState<{ items: Match[]; more: boolean } | null>(null)
  const [data, setData] = useState<AccountSnapshot | null>(null)
  const [billingDetail, setBillingDetail] = useState<{
    mismatch_detected: boolean
    payments: {
      razorpay_payment_id: string
      amount_paise: number
      status: string
      paid_at: string | null
      created_at: string
      refund_status: string | null
    }[]
  } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Inline Grant Pro Days & Set Rate state (wired to real /billing/admin/account endpoints)
  const [actionMode, setActionMode] = useState<'none' | 'grant' | 'rate'>('none')
  const [grantDays, setGrantDays] = useState(7)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [toast, setToast] = useState('')
  const grantKey = useRef<string | null>(null)

  useEffect(() => {
    const clear = () => {
      setParams((old) => {
        const p = new URLSearchParams(old)
        p.delete('user')
        return p
      }, { replace: true })
      setQuery('')
      setSubmitted('')
      setData(null)
      setResults(null)
      setError('')
      setRefresh((n) => n + 1)
    }
    for (const e of ['ism-auth-change', 'ism-auth-expired']) window.addEventListener(e, clear)
    return () => {
      for (const e of ['ism-auth-change', 'ism-auth-expired']) window.removeEventListener(e, clear)
    }
  }, [setParams])

  useEffect(() => {
    let live = true
    const epoch = accountGeneration()
    setData(null)
    setResults(null)
    setError('')
    if (!user && !submitted) {
      setLoading(false)
      return
    }
    setLoading(true)
    const req = user
      ? reviewRequest<AccountSnapshot>('/admin/users/' + encodeURIComponent(user))
      : reviewRequest<{ items: Match[]; more: boolean }>(
          '/admin/users?' + new URLSearchParams({ q: submitted }),
        )
    req
      .then((r) => {
        if (live && epoch === accountGeneration()) {
          if (user) {
            setData(r as AccountSnapshot)
            reviewRequest<{
              mismatch_detected: boolean
              payments: {
                razorpay_payment_id: string
                amount_paise: number
                status: string
                paid_at: string | null
                created_at: string
                refund_status: string | null
              }[]
            }>('/admin/cc/accounts/' + encodeURIComponent(user) + '/billing')
              .then((b) => {
                if (live) setBillingDetail(b)
              })
              .catch(() => {
                if (live) setBillingDetail(null)
              })
          } else {
            setResults(r as { items: Match[]; more: boolean })
          }
        }
      })
      .catch((e) => {
        if (live && epoch === accountGeneration())
          setError(e.message || 'Account records are unavailable.')
      })
      .finally(() => {
        if (live && epoch === accountGeneration()) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [user, submitted, refresh])

  const notify = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(''), 5500)
  }

  async function doGrantDays(e: React.FormEvent) {
    e.preventDefault()
    if (!data) return
    setActionBusy(true)
    setActionError('')
    grantKey.current ??= crypto.randomUUID()
    try {
      await reviewRequest(`/billing/admin/account/${encodeURIComponent(data.account.id)}/days`, {
        days: grantDays,
        idempotency_key: grantKey.current,
      })
      grantKey.current = null
      setActionMode('none')
      setRefresh((n) => n + 1)
      notify(`Granted ${grantDays} Pro days to @${data.account.handle} (access only)`)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not grant Pro days')
    } finally {
      setActionBusy(false)
    }
  }

  async function doSetRate(amountPaise: number) {
    if (!data) return
    setActionBusy(true)
    setActionError('')
    try {
      await reviewRequest(`/billing/admin/account/${encodeURIComponent(data.account.id)}/rate`, {
        amount_paise: amountPaise,
        expected_amount_paise: data.access.amount_paise,
      })
      setActionMode('none')
      setRefresh((n) => n + 1)
      notify(`Next subscription price for @${data.account.handle} set to ₹${amountPaise / 100}/month`)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update subscription rate')
    } finally {
      setActionBusy(false)
    }
  }

  const a = data?.account
  const x = data?.access
  const s = data?.study
  const e = data?.economy
  const c = data?.community

  const diag = (() => {
    if (!a || !x || !c) return null
    if (c.sanctioned) {
      return {
        bd: '#C43C29',
        bg: '#FBE3DE',
        c: '#99291A',
        title: 'Posting restricted on this account',
        body: `Account currently carries a moderation restriction (${c.post_reports} open post reports · ${c.profile_reports} profile reports). Review actions in Community moderation.`,
      }
    }
    if (billingDetail?.mismatch_detected || (x.subscription_reference && !x.has_pro)) {
      return {
        bd: '#C43C29',
        bg: '#FBE3DE',
        c: '#99291A',
        title: billingDetail?.mismatch_detected
          ? 'Captured Razorpay payment detected, but Pro access is inactive'
          : `Provider subscription ${x.subscription_reference} recorded, but Pro access is inactive`,
        body: `Subscription status is "${x.status}". Fix learner access immediately with a manual Pro-day grant without touching Razorpay records.`,
      }
    }
    if (x.has_pro) {
      return {
        bd: '#248046',
        bg: '#DEF3E5',
        c: '#185A30',
        title: `Pro access active (${x.status})`,
        body: x.plan_ends_at
          ? `Active through ${fmtTime(x.plan_ends_at)}. Assigned next-subscription rate: ₹${x.amount_paise / 100}/month.`
          : `Active via grant or trial. Assigned next-subscription rate: ₹${x.amount_paise / 100}/month.`,
      }
    }
    return {
      bd: '#D5CAB3',
      bg: '#FBF7EE',
      c: '#4A443A',
      title: `Free tier · ${x.status}`,
      body: `No active Pro grant or paid subscription right now. Next new subscription rate is ₹${x.amount_paise / 100}/month.`,
    }
  })()

  const timelineItems = (() => {
    if (!x) return []
    const items: { k: string; v: string; c: string }[] = []
    if (x.subscription_reference) {
      items.push({
        k: `Razorpay subscription · ${x.status}`,
        v: `${x.subscription_reference}${x.plan_ends_at ? ` · until ${fmtDate(x.plan_ends_at)}` : ''}`,
        c: x.has_pro ? '#248046' : '#B86B00',
      })
    }
    for (const g of x.grants) {
      items.push({
        k: `Manual grant · ${g.days ?? '—'} Pro days (${g.active ? 'active' : 'scheduled'})`,
        v: `${fmtDate(g.starts_at)} → ${fmtDate(g.ends_at)}`,
        c: g.active ? '#248046' : '#2557D6',
      })
    }
    for (const r of x.redemptions) {
      items.push({
        k: `Reward redemption · ${r.points ?? '—'} pts`,
        v: `${fmtDate(r.starts_at)} → ${fmtDate(r.ends_at)}`,
        c: r.active ? '#248046' : '#6B6356',
      })
    }
    if (x.trial_ends_at) {
      items.push({
        k: 'Trial window',
        v: `Ended / ends ${fmtDate(x.trial_ends_at)}`,
        c: '#B9AE98',
      })
    }
    if (!items.length) {
      items.push({ k: 'No active or past Pro grants', v: 'Standard free access', c: '#B9AE98' })
    }
    return items
  })()

  return (
    <section className="cc-page-wrap flex flex-col gap-4" aria-busy={loading}>
      {/* Search Bar */}
      <form
        className="flex max-w-[580px] gap-2"
        onSubmit={(ev) => {
          ev.preventDefault()
          setData(null)
          setResults(null)
          setActionMode('none')
          setParams((old) => {
            const p = new URLSearchParams(old)
            p.set('tab', 'users')
            p.delete('user')
            return p
          })
          setSubmitted(query.trim())
          setRefresh((n) => n + 1)
        }}
      >
        <input
          id="account-viewer-search"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
          required
          minLength={3}
          maxLength={254}
          autoComplete="off"
          placeholder="Search exact email or handle (3+ chars)"
          className="h-9 min-w-0 flex-1 rounded-[8px] border border-[#D5CAB3] bg-[#FFFDF9] px-3 text-[13.5px]"
        />
        <button
          disabled={loading || query.trim().length < 3}
          className="cc-primary-btn h-9"
        >
          {loading ? 'Finding…' : 'Find'}
        </button>
        {data && (
          <button
            type="button"
            onClick={() => setRefresh((n) => n + 1)}
            className="cc-outline-btn h-9"
          >
            Refresh
          </button>
        )}
      </form>

      {error && (
        <div role="alert" className="cc-alert is-bad">
          {error}{' '}
          <button type="button" onClick={() => setRefresh((n) => n + 1)} className="underline font-bold">
            Retry
          </button>
        </div>
      )}

      {/* Search Matches */}
      {results && (
        <div className="cc-table-card">
          <div className="cc-table-head flex justify-between">
            <span>Matching accounts ({results.items.length})</span>
            {results.more && <span>First 20 shown</span>}
          </div>
          {results.items.length ? (
            results.items.map((row) => (
              <Link
                key={row.id}
                to={'/admin/bank?' + new URLSearchParams({ tab: 'users', user: row.id })}
                className="flex items-center justify-between gap-3 border-b border-[#EFE8D9] px-4 py-3 text-[13.5px] last:border-b-0 hover:bg-[#FBF7EE]"
              >
                <span className="font-bold">@{row.handle}</span>
                <span className="font-mono text-xs text-[#4A443A]">{row.email} →</span>
              </Link>
            ))
          ) : (
            <div className="p-5 text-sm text-secondary">
              No registered accounts match &ldquo;{submitted}&rdquo;. Try an exact email or another
              handle prefix.
            </div>
          )}
        </div>
      )}

      {!user && !submitted && !loading && (
        <div className="cc-sub-card p-6 text-sm text-secondary">
          Enter an account email or handle above to inspect Pro access timeline, Razorpay
          subscription state, reward ledger, study activity, and quick access actions.
        </div>
      )}

      {/* Full Account Profile (Exact Claude Design Layout) */}
      {data && a && a.id === user && x && s && e && c && diag && (
        <>
          {/* Header Identity Card */}
          <div className="flex flex-wrap items-center gap-4 rounded-[12px] border border-[#E2D9C5] bg-[#FFFDF9] p-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F8E3F2] font-extrabold text-[#86206E]">
              {a.handle.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-[200px] flex-1">
              <div className="text-[17px] font-extrabold">@{a.handle}</div>
              <div className="mt-0.5 font-mono text-[12px] text-[#4A443A] break-all">
                {a.email} · {a.id} · joined {fmtDate(a.created_at)} ·{' '}
                {a.mfa_enabled ? 'MFA on' : 'No MFA'} · {a.web_sessions} web / {a.mobile_sessions}{' '}
                mobile
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className={`cc-kind-pill ${x.has_pro ? 'is-ok' : 'is-muted'}`}>
                {x.has_pro ? 'Pro active' : 'Free tier'}
              </span>
              <span
                className="cc-kind-pill"
                style={{ background: '#EFF1D1', color: '#4F5606' }}
              >
                {e.points.toLocaleString('en-IN')} reward pts
              </span>
            </div>
          </div>

          {/* Diagnosis Banner */}
          <div
            className="flex flex-wrap items-center gap-3 rounded-[12px] p-4"
            style={{ border: `1.5px solid ${diag.bd}`, background: diag.bg }}
          >
            <div className="min-w-[260px] flex-1">
              <div className="text-[14px] font-extrabold" style={{ color: diag.c }}>
                {diag.title}
              </div>
              <div className="mt-1 text-[13px] leading-relaxed">{diag.body}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActionMode((m) => (m === 'grant' ? 'none' : 'grant'))
                setActionError('')
              }}
              className="cc-primary-btn"
            >
              Grant Pro days
            </button>
          </div>

          {/* Inline Grant / Rate Action Drawer Card */}
          {actionMode !== 'none' && (
            <div className="cc-sub-card border-[#1C1915]">
              {actionError && (
                <div role="alert" className="cc-alert is-bad mb-3">
                  {actionError}
                </div>
              )}
              {actionMode === 'grant' ? (
                <form onSubmit={(ev) => void doGrantDays(ev)} className="flex flex-wrap items-end gap-3">
                  <label className="cc-select-label">
                    Extra Pro days (access only — does not charge money)
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      required
                      value={grantDays}
                      onChange={(ev) => {
                        setGrantDays(Number(ev.target.value))
                        grantKey.current = null
                      }}
                      className="w-32"
                    />
                  </label>
                  <button disabled={actionBusy} className="cc-primary-btn">
                    {actionBusy ? 'Granting…' : `Grant ${grantDays} days`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActionMode('none')}
                    className="cc-text-btn"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm font-semibold">
                    Current next-subscription rate: <b>₹{x.amount_paise / 100}/month</b>
                  </span>
                  <button
                    type="button"
                    disabled={actionBusy || x.amount_paise === 5000}
                    onClick={() => void doSetRate(5000)}
                    className="cc-primary-btn"
                  >
                    Set ₹50/month
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy || x.amount_paise === 10000}
                    onClick={() => void doSetRate(10000)}
                    className="cc-outline-btn"
                  >
                    Set ₹100/month
                  </button>
                  <button
                    type="button"
                    onClick={() => setActionMode('none')}
                    className="cc-text-btn"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Access Timeline + Payments & Billing Split */}
          <div className="flex flex-wrap items-start gap-4">
            <div className="min-w-0 flex-[1_1_300px] rounded-[12px] border border-[#E2D9C5] bg-[#FFFDF9] p-4">
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <strong className="text-[13px] font-extrabold">Access timeline</strong>
                <button
                  type="button"
                  onClick={() => {
                    setActionMode('grant')
                    setActionError('')
                  }}
                  className="cc-link-inline text-xs"
                >
                  Grant days
                </button>
              </div>
              {timelineItems.map((t, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-[10px_minmax(0,1fr)] gap-2.5 border-b border-[#EFE8D9] py-2 last:border-b-0"
                >
                  <span
                    className="mt-1.5 h-2.5 w-2.5 rounded-full"
                    style={{ background: t.c }}
                  />
                  <div>
                    <div className="text-[13px] font-semibold">{t.k}</div>
                    <div className="text-[12px] text-[#4A443A]">{t.v}</div>
                  </div>
                </div>
              ))}
              <div className="mt-2 text-[11.5px] text-[#6B6356]">
                Access comes from grants. Each grant names its cause: payment, trial, reward,
                referral or manual.
              </div>
            </div>

            <div className="min-w-0 flex-[2_1_460px] rounded-[12px] border border-[#E2D9C5] bg-[#FFFDF9] overflow-x-auto">
              <div className="px-4 pt-3 pb-1.5 text-[13px] font-extrabold">
                Billing &amp; subscription · Razorpay
              </div>
              <div className="min-w-[520px]">
                <div className="grid grid-cols-[120px_minmax(0,1fr)_85px_110px_110px] gap-2.5 border-b border-[#E2D9C5] px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-[#6B6356]">
                  <span>Type</span>
                  <span>Reference / Window</span>
                  <span>Rate</span>
                  <span>Provider</span>
                  <span>Finna access</span>
                </div>
                <div className="grid grid-cols-[120px_minmax(0,1fr)_85px_110px_110px] items-center gap-2.5 border-b border-[#EFE8D9] px-4 py-2.5 text-[12.5px]">
                  <span className="font-semibold">Subscription</span>
                  <span className="font-mono text-[11.5px] truncate">
                    {x.subscription_reference || 'No Razorpay subscription'}
                  </span>
                  <span>₹{x.amount_paise / 100}/mo</span>
                  <span className="font-bold text-[#4A443A] capitalize">{x.status}</span>
                  <span
                    className="font-bold"
                    style={{ color: x.has_pro ? '#185A30' : '#6B6356' }}
                  >
                    {x.has_pro ? 'Pro active' : 'Free'}
                  </span>
                </div>
                {billingDetail?.payments?.map((p) => (
                  <div
                    key={p.razorpay_payment_id}
                    className="grid grid-cols-[120px_minmax(0,1fr)_85px_110px_110px] items-center gap-2.5 border-b border-[#EFE8D9] px-4 py-2.5 text-[12.5px]"
                  >
                    <span>{fmtDate(p.paid_at || p.created_at)}</span>
                    <span className="font-mono text-[11.5px] truncate">
                      {p.razorpay_payment_id}
                    </span>
                    <span>₹{(p.amount_paise / 100).toFixed(0)}</span>
                    <span
                      className="font-bold capitalize"
                      style={{ color: p.status === 'captured' ? '#185A30' : '#99291A' }}
                    >
                      {p.refund_status ? `refunded (${p.refund_status})` : p.status}
                    </span>
                    <span
                      className="font-bold"
                      style={{ color: x.has_pro ? '#185A30' : '#99291A' }}
                    >
                      {x.has_pro ? 'Pro active' : 'No Pro'}
                    </span>
                  </div>
                ))}
                {x.grants.slice(0, 5).map((g, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-[120px_minmax(0,1fr)_85px_110px_110px] items-center gap-2.5 border-b border-[#EFE8D9] px-4 py-2.5 text-[12.5px] last:border-b-0"
                  >
                    <span>Manual grant</span>
                    <span className="font-mono text-[11.5px]">
                      {fmtDate(g.starts_at)} → {fmtDate(g.ends_at)}
                    </span>
                    <span>{g.days ?? '—'} days</span>
                    <span className="text-[#6B6356]">—</span>
                    <span className="font-bold text-[#185A30]">
                      {g.active ? 'Active' : 'Scheduled'}
                    </span>
                  </div>
                ))}
              </div>
              <div className="px-4 py-2.5 text-[11.5px] text-[#6B6356]">
                Money moves only through Razorpay. There is no &ldquo;mark as paid&rdquo; — fix
                access with a grant, or update the next subscription price.
              </div>
            </div>
          </div>

          {/* Bottom 3-Column Cards */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="cc-sub-card">
              <div className="text-[13px] font-extrabold mb-1">Rewards ledger</div>
              <div className="cc-kv-row">
                <span>Wallet balance</span>
                <span className="cc-mono-cell font-bold">{e.points.toLocaleString('en-IN')} pts</span>
              </div>
              <div className="cc-kv-row">
                <span>Lifetime XP</span>
                <span className="cc-mono-cell">{e.xp.toLocaleString('en-IN')} XP</span>
              </div>
              <div className="cc-kv-row">
                <span>Daily-cap days (30d)</span>
                <span className="cc-mono-cell">{e.cap_days}</span>
              </div>
              {e.ledger.slice(0, 4).map((row) => (
                <div key={row.id} className="cc-kv-row">
                  <span className="capitalize truncate">{row.kind}</span>
                  <span className="cc-mono-cell text-[#4A443A]">
                    +{row.xp} XP · +{row.points} pt
                  </span>
                </div>
              ))}
            </div>

            <div className="cc-sub-card">
              <div className="text-[13px] font-extrabold mb-1">Study &amp; community context</div>
              <div className="cc-kv-row">
                <span>Attempts / Verified</span>
                <span>
                  {s.attempts.toLocaleString('en-IN')} / {s.verified_correct.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="cc-kv-row">
                <span>Streak (current / best)</span>
                <span>
                  {s.streak.current_streak_days}d / {s.streak.longest_streak_days}d
                </span>
              </div>
              <div className="cc-kv-row">
                <span>Posts / Replies</span>
                <span>
                  {c.posts} / {c.replies}
                </span>
              </div>
              <div className="cc-kv-row">
                <span>Open reports</span>
                <span>
                  {c.post_reports} posts · {c.profile_reports} profile
                </span>
              </div>
              <div className="cc-kv-row">
                <span>Last activity</span>
                <span className="text-xs text-[#4A443A]">{fmtDate(a.last_activity_at)}</span>
              </div>
            </div>

            <div className="cc-sub-card">
              <div className="text-[13px] font-extrabold">Account actions</div>
              <div className="mt-2.5 flex flex-col items-start gap-2 text-[13px]">
                <button
                  type="button"
                  onClick={() => {
                    setActionMode('grant')
                    setActionError('')
                  }}
                  className="cc-link-inline"
                >
                  Grant Pro days (access only)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActionMode('rate')
                    setActionError('')
                  }}
                  className="cc-link-inline"
                >
                  Set price for next subscription (₹50 / ₹100)
                </button>
                <Link to="/admin/bank?tab=rewards" className="cc-link-inline">
                  Open Plans &amp; rewards policy →
                </Link>
                <Link to="/admin/bank?tab=moderation" className="cc-link-inline">
                  Open Community moderation →
                </Link>
              </div>
            </div>
          </div>
        </>
      )}

      {toast && (
        <div role="status" className="cc-toast">
          <span>{toast}</span>
        </div>
      )}
    </section>
  )
}
