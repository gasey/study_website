import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUS_META,
  deleteAdminFeedback,
  feedbackCategoryMeta,
  feedbackPlatformLabel,
  formatFeedbackRelativeTime,
  listAdminFeedback,
  updateAdminFeedback,
  type AdminFeedbackTicket,
  type FeedbackCategory,
  type FeedbackCounts,
  type FeedbackStatus,
} from '../lib/feedback'
import { registerBackHandler } from '../lib/nativeBridge'

type StatusFilter = FeedbackStatus | 'all'

const STATUS_TABS: readonly { id: StatusFilter; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'in_review', label: 'In review' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
] as const

const EMPTY_COUNTS: FeedbackCounts = {
  open: 0,
  in_review: 0,
  resolved: 0,
  closed: 0,
  all: 0,
}

const PAGE_SIZE = 30

const CONTROL =
  'min-h-[42px] rounded-xl border border-hairline2 bg-card px-3.5 py-2 text-sm text-ink placeholder:text-placeholder focus:border-ink focus:outline-none disabled:opacity-50'

function formatFullTimestamp(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  return new Date(ts).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function TicketCard({
  ticket,
  onSaved,
  onDeleted,
  onPreviewScreenshot,
}: {
  ticket: AdminFeedbackTicket
  onSaved: (updated: AdminFeedbackTicket, previousStatus: FeedbackStatus) => void
  onDeleted: (id: string, previousStatus: FeedbackStatus) => void
  onPreviewScreenshot: (src: string, code: string) => void
}) {
  const [status, setStatus] = useState<FeedbackStatus>(ticket.status)
  const [adminReply, setAdminReply] = useState(ticket.admin_reply || '')
  const [adminNotes, setAdminNotes] = useState(ticket.admin_notes || '')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [feedbackMsg, setFeedbackMsg] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    setStatus(ticket.status)
    setAdminReply(ticket.admin_reply || '')
    setAdminNotes(ticket.admin_notes || '')
  }, [ticket.id, ticket.status, ticket.admin_reply, ticket.admin_notes])

  const dirty =
    status !== ticket.status ||
    adminReply !== (ticket.admin_reply || '') ||
    adminNotes !== (ticket.admin_notes || '')

  const cat = feedbackCategoryMeta(ticket.category)
  const statusMeta = FEEDBACK_STATUS_META[ticket.status] || FEEDBACK_STATUS_META.open

  async function handleSave() {
    if (saving || deleting) return
    setSaving(true)
    setErrorMsg('')
    setFeedbackMsg('')
    try {
      const updated = await updateAdminFeedback(ticket.id, {
        status,
        admin_reply: adminReply,
        admin_notes: adminNotes,
      })
      onSaved(updated, ticket.status)
      setFeedbackMsg('Saved changes.')
      window.setTimeout(() => setFeedbackMsg(''), 3000)
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save changes.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (saving || deleting) return
    setDeleting(true)
    setErrorMsg('')
    try {
      await deleteAdminFeedback(ticket.id)
      onDeleted(ticket.id, ticket.status)
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not delete ticket.',
      )
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  return (
    <article className="rounded-2xl border border-hairline bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-bold text-ink">
            {ticket.reference_code}
          </span>
          <span
            className={`rounded-pill border px-2.5 py-0.5 font-mono text-xs uppercase tracking-[0.06em] ${statusMeta.pillClass}`}
          >
            {statusMeta.label}
          </span>
          {ticket.severity === 'urgent' ? (
            <span className="rounded-pill border border-wrong/50 bg-wrong-soft px-2.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-wrong-dark">
              Urgent
            </span>
          ) : ticket.severity === 'low' ? (
            <span className="rounded-pill border border-hairline bg-paper px-2.5 py-0.5 font-mono text-xs uppercase tracking-[0.06em] text-muted">
              Low
            </span>
          ) : null}
          <span className="rounded-pill border border-hairline bg-paper px-2.5 py-0.5 text-xs font-medium text-ink">
            {cat.icon} {cat.label}
          </span>
          <span className="rounded-pill border border-hairline bg-canvas px-2.5 py-0.5 font-mono text-xs text-secondary">
            {feedbackPlatformLabel(ticket.platform)}
          </span>
        </div>
        <span
          className="font-mono text-xs text-muted"
          title={formatFullTimestamp(ticket.created_at)}
        >
          {formatFeedbackRelativeTime(ticket.created_at)} ·{' '}
          {formatFullTimestamp(ticket.created_at)}
        </span>
      </div>

      <h3 className="mt-3 font-display text-lg font-bold text-ink">
        {ticket.subject}
      </h3>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary">
        <span>
          Reporter:{' '}
          <strong className="font-semibold text-ink">
            {ticket.contact_name || 'Anonymous learner'}
          </strong>
          {ticket.contact_email ? ` (${ticket.contact_email})` : ''}
        </span>
        {ticket.page_url && (
          <span className="break-all font-mono">Page: {ticket.page_url}</span>
        )}
        {ticket.app_version && (
          <span className="font-mono">App: {ticket.app_version}</span>
        )}
      </div>

      <p className="mt-3 whitespace-pre-wrap break-words rounded-xl border border-hairline bg-paper p-4 text-sm leading-relaxed text-ink">
        {ticket.message}
      </p>

      {ticket.screenshot_data && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() =>
              onPreviewScreenshot(ticket.screenshot_data!, ticket.reference_code)
            }
            className="group relative overflow-hidden rounded-xl border border-hairline2 bg-paper p-1 transition-colors hover:border-ink"
            aria-label={`Open full screenshot for ${ticket.reference_code}`}
          >
            <img
              src={ticket.screenshot_data}
              alt={`Screenshot attached to ${ticket.reference_code}`}
              className="h-24 w-36 rounded-lg object-cover"
            />
            <span className="mt-1 block text-center font-mono text-[11px] font-semibold text-link group-hover:underline">
              View full size ↗
            </span>
          </button>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 border-t border-hairline pt-4 lg:grid-cols-2">
        <label className="block text-xs font-semibold text-ink">
          Reply to learner{' '}
          <span className="font-normal text-secondary">
            (visible in My tickets)
          </span>
          <textarea
            rows={3}
            maxLength={4000}
            value={adminReply}
            onChange={(e) => setAdminReply(e.target.value)}
            placeholder="Write a clear, helpful reply for the learner…"
            className="mt-1.5 w-full rounded-xl border border-hairline2 bg-paper px-3 py-2 text-sm font-normal text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
          />
        </label>

        <label className="block text-xs font-semibold text-ink">
          Private internal notes{' '}
          <span className="font-normal text-secondary">(staff only)</span>
          <textarea
            rows={3}
            maxLength={4000}
            value={adminNotes}
            onChange={(e) => setAdminNotes(e.target.value)}
            placeholder="Internal triage notes, linked bug IDs, or follow-up steps…"
            className="mt-1.5 w-full rounded-xl border border-hairline2 bg-paper px-3 py-2 text-sm font-normal text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
          />
        </label>
      </div>

      {errorMsg && (
        <p role="alert" className="mt-3 text-sm font-medium text-wrong">
          {errorMsg}
        </p>
      )}
      {feedbackMsg && (
        <p role="status" className="mt-3 text-sm font-medium text-correct-dark">
          {feedbackMsg}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-secondary">
            <span>Status</span>
            <select
              aria-label={`Status for ${ticket.reference_code}`}
              value={status}
              onChange={(e) => setStatus(e.target.value as FeedbackStatus)}
              className={CONTROL}
            >
              <option value="open">Open</option>
              <option value="in_review">In review</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </label>

          <button
            type="button"
            disabled={saving || deleting || !dirty}
            onClick={() => void handleSave()}
            className="min-h-[42px] rounded-pill bg-ink px-5 py-2 text-sm font-semibold text-paper disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save & update'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {confirmDelete ? (
            <>
              <span className="text-xs font-medium text-wrong-dark">
                Delete permanently?
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDelete()}
                className="min-h-[38px] rounded-pill border border-wrong bg-wrong px-3.5 py-1.5 text-xs font-semibold text-paper disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Confirm delete'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="min-h-[38px] rounded-pill border border-hairline2 bg-card px-3.5 py-1.5 text-xs font-semibold text-ink"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={saving || deleting}
              onClick={() => setConfirmDelete(true)}
              className="min-h-[38px] rounded-pill border border-wrong/40 bg-wrong-soft px-3.5 py-1.5 text-xs font-semibold text-wrong-dark hover:border-wrong"
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export default function AdminFeedbackInbox() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [categoryFilter, setCategoryFilter] = useState<FeedbackCategory | 'all'>(
    'all',
  )
  const [queryInput, setQueryInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  const [tickets, setTickets] = useState<AdminFeedbackTicket[]>([])
  const [counts, setCounts] = useState<FeedbackCounts>(EMPTY_COUNTS)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [refreshEpoch, setRefreshEpoch] = useState(0)
  const [lightbox, setLightbox] = useState<{ src: string; code: string } | null>(
    null,
  )

  const requestIdRef = useRef(0)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(queryInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [queryInput])

  useEffect(() => {
    if (!lightbox) return
    const unregister = registerBackHandler(() => {
      setLightbox(null)
      return true
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      unregister()
      window.removeEventListener('keydown', onKey)
    }
  }, [lightbox])

  const loadTickets = useCallback(
    async (offset = 0, append = false) => {
      const reqId = ++requestIdRef.current
      if (append) setLoadingMore(true)
      else setLoading(true)
      setError('')

      try {
        const res = await listAdminFeedback({
          status: statusFilter,
          category: categoryFilter,
          q: searchQuery,
          limit: PAGE_SIZE,
          offset,
        })
        if (reqId !== requestIdRef.current) return
        setCounts(res.counts || EMPTY_COUNTS)
        setTotal(res.total)
        setHasMore(Boolean(res.has_more))
        setTickets((prev) => {
          if (!append) return res.items
          const seen = new Set(prev.map((item) => item.id))
          return [...prev, ...res.items.filter((item) => !seen.has(item.id))]
        })
      } catch (err) {
        if (reqId !== requestIdRef.current) return
        setError(
          err instanceof Error
            ? err.message
            : 'Could not load feedback tickets.',
        )
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [statusFilter, categoryFilter, searchQuery],
  )

  useEffect(() => {
    void loadTickets(0, false)
  }, [loadTickets, refreshEpoch])

  function handleTicketSaved(
    updated: AdminFeedbackTicket,
    previousStatus: FeedbackStatus,
  ) {
    if (updated.status !== previousStatus) {
      setCounts((prev) => ({
        ...prev,
        [previousStatus]: Math.max(0, prev[previousStatus] - 1),
        [updated.status]: prev[updated.status] + 1,
      }))
    }
    setTickets((prev) => {
      if (statusFilter !== 'all' && updated.status !== statusFilter) {
        return prev.filter((item) => item.id !== updated.id)
      }
      return prev.map((item) => (item.id === updated.id ? updated : item))
    })
    if (statusFilter !== 'all' && updated.status !== statusFilter) {
      setTotal((prev) => Math.max(0, prev - 1))
    }
  }

  function handleTicketDeleted(id: string, previousStatus: FeedbackStatus) {
    setTickets((prev) => prev.filter((item) => item.id !== id))
    setTotal((prev) => Math.max(0, prev - 1))
    setCounts((prev) => ({
      ...prev,
      [previousStatus]: Math.max(0, prev[previousStatus] - 1),
      all: Math.max(0, prev.all - 1),
    }))
  }

  return (
    <section
      aria-label="Learner feedback and complaints inbox"
      className="mt-5 space-y-5"
    >
      <header className="rounded-2xl border border-hairline bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.08em] text-muted">
              Learner support inbox
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-ink">
              Feedback &amp; complaints
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-secondary">
              Review bug reports, question error flags, complaints, and exam requests from Web,
              Android App, and Finna Native. Replies saved here appear in the learner’s{' '}
              <strong>My tickets</strong> tab.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => setRefreshEpoch((n) => n + 1)}
            className={CONTROL}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {/* Status tabs with live counts */}
        <div
          role="tablist"
          aria-label="Ticket status filter"
          className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-5"
        >
          {STATUS_TABS.map((tabItem) => {
            const active = statusFilter === tabItem.id
            const count = counts[tabItem.id] ?? 0
            return (
              <button
                key={tabItem.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tabItem.id)}
                className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                  active
                    ? 'border-ink bg-paper'
                    : 'border-hairline bg-card hover:border-hairline2'
                }`}
              >
                <span className="block text-xs font-medium text-secondary">
                  {tabItem.label}
                </span>
                <span className="mt-1 block font-mono text-xl font-bold text-ink">
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        {/* Search & Category filters */}
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="min-w-[220px] flex-1 text-xs font-semibold text-secondary">
            Search tickets
            <input
              type="search"
              maxLength={100}
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Reference code (FIN-…), subject, message, reporter or page"
              className={`${CONTROL} mt-1 w-full`}
            />
          </label>
          <label className="text-xs font-semibold text-secondary">
            Category
            <select
              aria-label="Category filter"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as FeedbackCategory | 'all')
              }
              className={`${CONTROL} mt-1 block`}
            >
              <option value="all">All categories</option>
              {FEEDBACK_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.icon} {cat.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-wrong/40 bg-wrong-soft p-4 text-sm text-wrong-dark"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={() => setRefreshEpoch((n) => n + 1)}
            className={`${CONTROL} mt-3`}
          >
            Retry
          </button>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-secondary">
        <span role="status">
          {loading
            ? 'Loading tickets…'
            : `Showing ${tickets.length} of ${total} matching ticket${total === 1 ? '' : 's'} · Newest first`}
        </span>
      </div>

      {!loading && !error && tickets.length === 0 && (
        <div className="rounded-2xl border border-hairline bg-card p-8 text-center">
          <h3 className="font-display text-lg font-bold text-ink">
            No tickets in this view
          </h3>
          <p className="mt-1.5 text-sm text-secondary">
            {searchQuery || categoryFilter !== 'all'
              ? 'Try clearing your search text or switching category/status filters.'
              : 'New learner feedback and complaints will appear here automatically.'}
          </p>
          {(statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all')
                setCategoryFilter('all')
                setQueryInput('')
                setSearchQuery('')
              }}
              className={`${CONTROL} mt-4`}
            >
              Show all tickets
            </button>
          )}
        </div>
      )}

      <div className="space-y-4">
        {tickets.map((ticket) => (
          <TicketCard
            key={ticket.id}
            ticket={ticket}
            onSaved={handleTicketSaved}
            onDeleted={handleTicketDeleted}
            onPreviewScreenshot={(src, code) => setLightbox({ src, code })}
          />
        ))}
      </div>

      {hasMore && !loading && (
        <div className="flex justify-center py-3">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadTickets(tickets.length, true)}
            className={CONTROL}
          >
            {loadingMore ? 'Loading more…' : `Load ${PAGE_SIZE} more tickets`}
          </button>
        </div>
      )}

      {lightbox &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLightbox(null)
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/80 p-4 backdrop-blur-sm"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Screenshot for ${lightbox.code}`}
              className="max-h-[92vh] max-w-[92vw] overflow-auto rounded-2xl border border-hairline bg-card p-4 shadow-xl"
            >
              <div className="mb-3 flex items-center justify-between gap-4">
                <span className="font-mono text-xs font-bold text-ink">
                  {lightbox.code} · Attached screenshot
                </span>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="min-h-[36px] rounded-pill border border-hairline2 bg-paper px-3.5 py-1 text-xs font-semibold text-ink hover:border-ink"
                >
                  Close
                </button>
              </div>
              <img
                src={lightbox.src}
                alt={`Full screenshot for ${lightbox.code}`}
                className="max-h-[78vh] w-auto rounded-xl border border-hairline object-contain"
              />
            </div>
          </div>,
          document.body,
        )}
    </section>
  )
}
