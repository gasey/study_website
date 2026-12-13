import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  getModerationQueue,
  reviewModerationPost,
  decideModerationAppeal,
  undoModerationAction,
  type ModerationAction,
  type ModerationItem,
  type ModerationQueue,
  type ModerationTab,
} from '../lib/api'
import { reviewRequest } from '../lib/review'
import { RevisionHistory } from './PostEditing'

interface BankReportRow {
  id: number
  kind: string
  canonical_id: string
  question: string
  note?: string | null
  subject_label?: string | null
  created_at?: string
}

interface DeskReportRow {
  id: number
  desk_id: string
  target_kind: string
  target_id: string
  reason: string
  snapshot: Record<string, unknown>
  created_at: string
}

function pretty(value: string) {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())
}

function relativeTime(iso?: string) {
  if (!iso) return ''
  const diff = Math.max(0, Date.now() - new Date(iso).getTime())
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 48) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

/** Exact Control Centre 3-pane Community Moderation workspace wired to live moderation + report APIs. */
export default function ControlCentreCommunity() {
  const [token, setToken] = useState(() => sessionStorage.getItem('ism-admin-token') ?? '')
  const [sessionAuthed, setSessionAuthed] = useState(false)
  const [needsToken, setNeedsToken] = useState(false)
  const [candidate, setCandidate] = useState('')
  const [filterTab, setFilterTab] = useState<
    ModerationTab | 'Question reports' | 'Desk reports'
  >('Reported')

  const [queue, setQueue] = useState<ModerationQueue | null>(null)
  const [qReports, setQReports] = useState<BankReportRow[]>([])
  const [deskReports, setDeskReports] = useState<DeskReportRow[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [reload, setReload] = useState(0)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((text: string) => {
    window.clearTimeout(toastTimer.current)
    setToast(text)
    toastTimer.current = window.setTimeout(() => setToast(''), 5500)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  // Load question reports & private desk reports immediately (uses staff/owner session cookie)
  useEffect(() => {
    let live = true
    reviewRequest<BankReportRow[]>('/admin/bank/reports')
      .then((rows) => {
        if (live) setQReports(rows)
      })
      .catch(() => {})
    reviewRequest<{ items: DeskReportRow[] }>('/desk/admin/reports')
      .then((res) => {
        if (live) setDeskReports(res.items || [])
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [reload])

  // Load community moderation queue: try owner session cookie automatically first,
  // falling back to legacy bearer token only if server requires it.
  useEffect(() => {
    if (filterTab === 'Question reports' || filterTab === 'Desk reports') return
    let live = true
    setLoading(true)
    setError('')
    const loadQueue = token
      ? getModerationQueue(token, filterTab)
      : reviewRequest<ModerationQueue>(
          '/admin/moderation/queue?' + new URLSearchParams({ tab: filterTab }),
        )
    loadQueue
      .then((res) => {
        if (!live) return
        setQueue(res)
        setNeedsToken(false)
        if (!token) setSessionAuthed(true)
      })
      .catch((err) => {
        if (!live) return
        const status = (err as { status?: number })?.status
        if (token && status === 401) {
          sessionStorage.removeItem('ism-admin-token')
          setToken('')
          setError('That admin token was not accepted.')
        }
        setNeedsToken(true)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [token, filterTab, reload])

  const modItems = queue?.items || []
  const activeMod: ModerationItem | null = useMemo(() => {
    if (filterTab === 'Question reports' || filterTab === 'Desk reports' || !modItems.length)
      return null
    return modItems.find((i) => i.id === selectedId) || modItems[0]
  }, [filterTab, modItems, selectedId])

  const activeQReport: BankReportRow | null = useMemo(() => {
    if (filterTab !== 'Question reports' || !qReports.length) return null
    return qReports.find((r) => String(r.id) === selectedId) || qReports[0]
  }, [filterTab, qReports, selectedId])

  const activeDeskReport: DeskReportRow | null = useMemo(() => {
    if (filterTab !== 'Desk reports' || !deskReports.length) return null
    return deskReports.find((r) => String(r.id) === selectedId) || deskReports[0]
  }, [filterTab, deskReports, selectedId])

  async function resolveDeskReport(r: DeskReportRow, action: 'dismiss' | 'remove') {
    const reasonText =
      note.trim().length >= 10
        ? note.trim()
        : action === 'remove'
          ? 'Removed reported private study desk item via Community Control Centre.'
          : 'Dismissed private study desk report after scoped review.'
    setBusy(true)
    setError('')
    try {
      await reviewRequest(`/desk/admin/reports/${r.id}/resolve`, {
        reason: reasonText,
        action,
      })
      setNote('')
      showToast(action === 'remove' ? 'Desk item removed (scoped)' : 'Desk report dismissed')
      setReload((n) => n + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not resolve desk report')
    } finally {
      setBusy(false)
    }
  }

  const unlock = (e: FormEvent) => {
    e.preventDefault()
    const next = candidate.trim()
    if (!next) return
    sessionStorage.setItem('ism-admin-token', next)
    setToken(next)
    setCandidate('')
  }

  const runModAction = useCallback(
    async (item: ModerationItem, action: ModerationAction) => {
      const reason =
        note.trim() ||
        (action === 'hide'
          ? 'Hidden from Community Control Centre'
          : action === 'reject'
            ? 'Rejected in Community Control Centre'
            : action === 'deny_appeal'
              ? 'Appeal denied after review'
              : '')
      if ((!token && !sessionAuthed) || busy) return
      setBusy(true)
      setError('')
      try {
        if (token) {
          if (item.item_type === 'appeal' && item.appeal_id !== null) {
            await decideModerationAppeal(token, item.appeal_id, action, reason)
          } else if (item.item_type !== 'action' && item.post_id !== null) {
            await reviewModerationPost(token, item.post_id, action, reason, item.content_version || 0)
          }
        } else if (item.item_type === 'appeal' && item.appeal_id !== null) {
          await reviewRequest(`/admin/moderation/appeals/${item.appeal_id}`, { action, note: reason })
        } else if (item.item_type !== 'action' && item.post_id !== null) {
          await reviewRequest(`/admin/moderation/posts/${item.post_id}`, {
            action,
            note: reason,
            expected_content_version: item.content_version || 0,
          })
        }
        setNote('')
        showToast(`${pretty(action)} recorded · loading next report`)
        setReload((n) => n + 1)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Action could not be saved.')
      } finally {
        setBusy(false)
      }
    },
    [token, sessionAuthed, busy, note, showToast],
  )

  const runUndo = async (item: ModerationItem) => {
    if ((!token && !sessionAuthed) || item.action_id === null || busy) return
    setBusy(true)
    setError('')
    try {
      if (token) await undoModerationAction(token, item.action_id)
      else await reviewRequest(`/admin/moderation/actions/${item.action_id}/undo`, {})
      showToast('Moderation action reversed and logged')
      setReload((n) => n + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not undo action.')
    } finally {
      setBusy(false)
    }
  }

  // Keyboard shortcuts D (Dismiss), H (Hide), J/K navigate
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (filterTab === 'Reported' && activeMod) {
        if (k === 'd') void runModAction(activeMod, 'dismiss')
        if (k === 'h') void runModAction(activeMod, 'hide')
      }
      if (k === 'j' || k === 'k') {
        const list =
          filterTab === 'Question reports'
            ? qReports.map((r) => String(r.id))
            : modItems.map((i) => i.id)
        if (!list.length) return
        const idx = list.indexOf(selectedId || list[0])
        const nextIdx = Math.min(list.length - 1, Math.max(0, idx + (k === 'j' ? 1 : -1)))
        setSelectedId(list[nextIdx])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filterTab, activeMod, runModAction, qReports, modItems, selectedId])

  const filterPills: {
    key: ModerationTab | 'Question reports' | 'Desk reports'
    label: string
    count?: number
  }[] = [
    { key: 'Reported', label: 'Reported', count: queue?.counts.open_reports },
    { key: 'New users', label: 'New users', count: queue?.counts.pending_posts },
    { key: 'Appeals', label: 'Appeals', count: queue?.counts.open_appeals },
    { key: 'My actions', label: 'My actions', count: queue?.counts.handled_today },
    { key: 'Question reports', label: 'Question reports', count: qReports.length },
    { key: 'Desk reports', label: 'Desk reports', count: deskReports.length },
  ]

  return (
    <section className="cc-comm-shell" aria-label="Community moderation workspace">
      {/* Left Reports List */}
      <div className="cc-comm-list">
        <div className="cc-comm-filters">
          {filterPills.map((f) => {
            const on = filterTab === f.key
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setFilterTab(f.key)
                  setSelectedId('')
                }}
                className={`cc-pill-btn text-[12px]${on ? ' is-active' : ''}`}
              >
                {f.label}
                {typeof f.count === 'number' ? ` (${f.count})` : ''}
              </button>
            )
          })}
        </div>

        <div className="flex-1 overflow-y-auto">
          {filterTab !== 'Question reports' && filterTab !== 'Desk reports' && needsToken && !token ? (
            <div className="p-4">
              <div className="cc-mono-eyebrow text-[#86206E]">Private moderator token</div>
              <p className="mt-1 text-xs leading-relaxed text-[#4A443A]">
                Enter the site moderation token to unlock Reported posts, New users, and Appeals.
                (Or switch to <strong>Question reports</strong> or <strong>Desk reports</strong>{' '}
                above.)
              </p>
              <form onSubmit={unlock} className="mt-3 flex gap-2">
                <input
                  type="password"
                  value={candidate}
                  onChange={(e) => setCandidate(e.target.value)}
                  placeholder="Admin moderation token"
                  className="cc-q-search flex-1"
                />
                <button className="cc-primary-btn">Unlock</button>
              </form>
            </div>
          ) : filterTab === 'Desk reports' ? (
            deskReports.length ? (
              deskReports.map((r) => {
                const on = activeDeskReport?.id === r.id
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedId(String(r.id))}
                    className={`cc-comm-row${on ? ' is-active' : ''}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-[#C43C29]" />
                      <span className="text-[12px] font-bold">{pretty(r.reason)}</span>
                      <span className="text-[12px] text-[#6B6356]">· Study desk</span>
                      <span className="ml-auto font-mono text-[11px] text-[#4A443A]">#{r.id}</span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-[13.5px]">
                      {String(
                        r.snapshot?.body || r.snapshot?.title || r.snapshot?.text || r.target_id,
                      )}
                    </div>
                    <div className="mt-1 text-[11.5px] font-semibold text-[#1A3FA3]">
                      Scoped snapshot · {relativeTime(r.created_at)}
                    </div>
                  </button>
                )
              })
            ) : (
              <div className="p-6 text-center text-sm text-secondary">
                No open private study desk reports.
              </div>
            )
          ) : filterTab === 'Question reports' ? (
            qReports.length ? (
              qReports.map((r) => {
                const on = activeQReport?.id === r.id
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedId(String(r.id))}
                    className={`cc-comm-row${on ? ' is-active' : ''}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-[#B86B00]" />
                      <span className="text-[12px] font-bold">{pretty(r.kind)}</span>
                      <span className="text-[12px] text-[#6B6356]">· Question</span>
                      <span className="ml-auto font-mono text-[11px] text-[#4A443A]">
                        #{r.id}
                      </span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-[13.5px]">{r.question}</div>
                    <div className="mt-1 text-[11.5px] font-semibold text-[#7E4800]">
                      {r.subject_label || 'Unclassified'}
                    </div>
                  </button>
                )
              })
            ) : (
              <div className="p-6 text-center text-sm text-secondary">
                No unresolved question reports.
              </div>
            )
          ) : loading ? (
            <div className="p-6 text-center text-sm text-secondary">Loading moderation queue…</div>
          ) : modItems.length ? (
            modItems.map((item) => {
              const on = activeMod?.id === item.id
              const reason = item.reasons.map(pretty).join(' · ') || pretty(item.action ?? item.item_type)
              const sev =
                item.report_count >= 3 || item.item_type === 'reported'
                  ? '#C43C29'
                  : item.item_type === 'appeal'
                    ? '#5B21B6'
                    : '#B86B00'
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`cc-comm-row${on ? ' is-active' : ''}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: sev }} />
                    <span className="truncate text-[12px] font-bold">{reason}</span>
                    <span className="text-[12px] text-[#6B6356] whitespace-nowrap">
                      · {item.question ? 'Discussion' : 'Post'}
                    </span>
                    <span className="ml-auto font-mono text-[11px] text-[#4A443A] whitespace-nowrap">
                      {item.report_count > 0 ? `${item.report_count} rep` : relativeTime(item.created_at)}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-[13.5px]">{item.body}</div>
                  <div className="mt-1 text-[11.5px] font-semibold text-[#4A443A]">
                    @{item.author} · {relativeTime(item.created_at)}
                  </div>
                </button>
              )
            })
          ) : (
            <div className="p-6 text-center text-sm text-secondary">
              Queue clear. Nice work.
            </div>
          )}
        </div>
      </div>

      {/* Middle Thread + Right Act/Author Rail */}
      <div className="cc-comm-detail">
        {error && (
          <div role="alert" className="cc-alert is-bad w-full">
            {error}
          </div>
        )}

        {filterTab === 'Desk reports' && activeDeskReport ? (
          <div className="flex flex-1 flex-wrap items-start gap-5">
            <div className="min-w-0 flex-[2_1_440px] flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#86206E]">
                  Study desk {activeDeskReport.target_kind}
                </span>
                <span className="text-xs text-[#4A443A]">
                  Desk {activeDeskReport.desk_id} · report #{activeDeskReport.id}
                </span>
              </div>
              <div className="rounded-[8px] bg-[#E4ECFF] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#1A3FA3]">
                <b>Scoped view.</b> Private study desk. You see only the exact reported item
                snapshot — private desks cannot be browsed through admin, and viewing this queue is
                audited.
              </div>
              <div className="cc-sub-card p-4">
                <div className="text-[12px] font-bold text-[#99291A]">
                  REPORTED · {pretty(activeDeskReport.reason)}
                </div>
                <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[#FBF2DF] p-3 font-sans text-[13.5px] leading-relaxed">
                  {String(
                    activeDeskReport.snapshot?.body ||
                      activeDeskReport.snapshot?.title ||
                      JSON.stringify(activeDeskReport.snapshot, null, 2),
                  )}
                </pre>
              </div>
            </div>
            <aside className="min-w-0 flex-[1_1_280px] max-w-[360px] flex flex-col gap-3 sticky top-4">
              <div className="cc-sub-card flex flex-col gap-2">
                <div className="text-[13px] font-extrabold">Act (scoped)</div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resolveDeskReport(activeDeskReport, 'dismiss')}
                  className="cc-act-btn"
                >
                  <span>Dismiss report</span>
                  <kbd>D</kbd>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resolveDeskReport(activeDeskReport, 'remove')}
                  className="cc-act-btn is-bad"
                >
                  <span>Remove reported item</span>
                  <kbd>H</kbd>
                </button>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Review reason (optional; default recorded)"
                  className="mt-1 h-8 rounded-[6px] border border-[#D5CAB3] bg-[#F5F0E6] px-2.5 text-[12.5px]"
                />
              </div>
            </aside>
          </div>
        ) : filterTab === 'Question reports' && activeQReport ? (
          <div className="flex flex-1 flex-wrap items-start gap-5">
            <div className="min-w-0 flex-[2_1_440px] flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#86206E]">
                  Question report
                </span>
                <span className="text-xs text-[#4A443A]">
                  {activeQReport.canonical_id} · {activeQReport.subject_label || 'Unclassified'}
                </span>
              </div>
              <div className="cc-sub-card p-4">
                <div className="font-display text-[18px] leading-snug">{activeQReport.question}</div>
                <div className="mt-3 rounded-lg bg-[#FBF7EE] p-3 text-[13.5px] leading-relaxed">
                  {activeQReport.note || 'No additional learner note provided.'}
                </div>
              </div>
              <div className="rounded-[10px] border-[1.5px] border-[#2557D6] bg-[#F3F6FF] p-3.5 text-[13px] leading-relaxed">
                This report is about question content, not conduct.{' '}
                <Link
                  to={`/admin/bank?${new URLSearchParams({
                    tab: 'questions',
                    question: activeQReport.canonical_id,
                    issue: 'all',
                  })}`}
                  className="font-extrabold text-[#1A3FA3] underline"
                >
                  Open {activeQReport.canonical_id} in the question editor
                </Link>{' '}
                — fixing the question resolves the report cleanly.
              </div>
            </div>
            <aside className="min-w-0 flex-[1_1_280px] max-w-[360px] flex flex-col gap-3">
              <div className="cc-sub-card flex flex-col gap-2">
                <div className="text-[13px] font-extrabold">Resolve</div>
                <Link
                  to={`/admin/bank?${new URLSearchParams({
                    tab: 'questions',
                    question: activeQReport.canonical_id,
                    issue: 'all',
                    return_report: String(activeQReport.id),
                  })}`}
                  className="cc-primary-btn justify-center"
                >
                  Inspect question →
                </Link>
                <Link
                  to={`/admin/bank?tab=reports&report=${activeQReport.id}`}
                  className="cc-outline-btn justify-center"
                >
                  Record formal resolution
                </Link>
              </div>
            </aside>
          </div>
        ) : activeMod ? (
          <div className="flex flex-1 flex-wrap items-start gap-5">
            <div className="min-w-0 flex-[2_1_440px] flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#86206E]">
                  {activeMod.item_type === 'appeal'
                    ? 'Appeal'
                    : activeMod.question
                      ? 'Question discussion'
                      : 'Community post'}
                </span>
                <span className="text-xs text-[#4A443A]">
                  {activeMod.canonical_id || 'Community feed'}
                </span>
              </div>

              <div className="rounded-[12px] border border-[#E2D9C5] bg-[#FFFDF9] px-4 py-1">
                <div className="py-3">
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <b>@{activeMod.author}</b>
                    <span className="text-[#6B6356]">{relativeTime(activeMod.created_at)}</span>
                    <span className="text-[11px] font-extrabold text-[#99291A]">REPORTED</span>
                  </div>
                  <div className="mt-1.5 whitespace-pre-wrap break-words rounded-[6px] bg-[#FBF2DF] p-3 text-[14.5px] leading-relaxed">
                    {activeMod.body}
                  </div>
                  {!!activeMod.content_version && (
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer font-semibold text-[#1A3FA3]">
                        Edited · revision {activeMod.content_version} · view history
                      </summary>
                      <RevisionHistory items={activeMod.edit_history || []} />
                    </details>
                  )}
                </div>
              </div>

              <div className="cc-sub-card">
                <div className="text-[13px] font-extrabold mb-1">
                  Reports ({activeMod.report_count})
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Reasons</span>
                  <span>{activeMod.reasons.map(pretty).join(' · ') || 'Review item'}</span>
                </div>
                {activeMod.note && (
                  <div className="cc-kv-row">
                    <span className="text-[#6B6356]">Note</span>
                    <span>{activeMod.note}</span>
                  </div>
                )}
                {activeMod.signal && (
                  <div className="cc-kv-row">
                    <span className="text-[#6B6356]">Signal</span>
                    <span className="cc-mono-cell">{activeMod.signal}</span>
                  </div>
                )}
              </div>

              {activeMod.canonical_id && (
                <div className="rounded-[10px] border-[1.5px] border-[#2557D6] bg-[#F3F6FF] p-3.5 text-[13px] leading-relaxed">
                  Linked to question <b>{activeMod.canonical_id}</b>.{' '}
                  <Link
                    to={`/admin/bank?tab=questions&question=${encodeURIComponent(activeMod.canonical_id)}`}
                    className="font-extrabold text-[#1A3FA3] underline"
                  >
                    Open in question editor →
                  </Link>
                </div>
              )}
            </div>

            <aside className="min-w-0 flex-[1_1_280px] max-w-[360px] flex flex-col gap-3 sticky top-4">
              <div className="cc-sub-card flex flex-col gap-2">
                <div className="text-[13px] font-extrabold">Act</div>
                {filterTab === 'My actions' ? (
                  activeMod.undone ? (
                    <div className="text-xs text-[#6B6356]">↶ Reversed &amp; logged</div>
                  ) : activeMod.action_id !== null ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runUndo(activeMod)}
                      className="cc-outline-btn justify-between"
                    >
                      <span>Undo action</span>
                      <kbd>U</kbd>
                    </button>
                  ) : (
                    <div className="text-xs text-[#6B6356]">Logged in moderation history</div>
                  )
                ) : (
                  <>
                    {filterTab === 'Reported' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runModAction(activeMod, 'dismiss')}
                          className="cc-act-btn"
                        >
                          <span>Keep post · dismiss report</span>
                          <kbd>D</kbd>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runModAction(activeMod, 'hide')}
                          className="cc-act-btn is-dark"
                        >
                          <span>Hide post</span>
                          <kbd>H</kbd>
                        </button>
                      </>
                    )}
                    {filterTab === 'New users' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runModAction(activeMod, 'approve')}
                          className="cc-act-btn is-ok"
                        >
                          <span>Approve &amp; publish</span>
                          <kbd>A</kbd>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runModAction(activeMod, 'reject')}
                          className="cc-act-btn is-bad"
                        >
                          <span>Reject post</span>
                          <kbd>R</kbd>
                        </button>
                      </>
                    )}
                    {filterTab === 'Appeals' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runModAction(activeMod, 'grant_appeal')}
                          className="cc-act-btn is-ok"
                        >
                          <span>Grant appeal · restore</span>
                          <kbd>A</kbd>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runModAction(activeMod, 'deny_appeal')}
                          className="cc-act-btn is-bad"
                        >
                          <span>Keep decision</span>
                          <kbd>D</kbd>
                        </button>
                      </>
                    )}
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Note (optional — reason recorded from action)"
                      className="mt-1 h-8 rounded-[6px] border border-[#D5CAB3] bg-[#F5F0E6] px-2.5 text-[12.5px]"
                    />
                  </>
                )}
              </div>

              <div className="cc-sub-card">
                <div className="text-[13px] font-extrabold mb-1">Author</div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Handle</span>
                  <span className="font-semibold">@{activeMod.author}</span>
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Role</span>
                  <span>{pretty(activeMod.author_role)}</span>
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Report score</span>
                  <span className="cc-mono-cell">{activeMod.report_score}</span>
                </div>
              </div>

              <div className="text-[12px] leading-relaxed text-[#4A443A]">
                Moderation state is separate from publication: hiding a post doesn&rsquo;t delete it
                for its author, and restoring brings back exactly what was hidden.
              </div>
            </aside>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-10 text-sm text-secondary">
            Select a report on the left to inspect its thread and act.
          </div>
        )}
      </div>

      {toast && (
        <div role="status" className="cc-toast">
          <span>{toast}</span>
        </div>
      )}
    </section>
  )
}
