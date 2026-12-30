import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getAccountSession } from '../lib/api'
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_SEVERITIES,
  FEEDBACK_STATUS_META,
  compressFeedImage,
  detectFeedbackPlatform,
  feedbackCategoryMeta,
  feedbackPlatformLabel,
  formatFeedbackRelativeTime,
  listMyFeedback,
  submitFeedback,
  type FeedbackCategory,
  type FeedbackSeverity,
  type FeedbackTicket,
} from '../lib/feedback'
import { copyText } from '../lib/nativeBridge'

type ActiveTab = 'send' | 'tickets'

function resolveInitialPageUrl(fromParam: string | null): string {
  const cleaned = (fromParam || '').trim()
  if (cleaned) return cleaned.slice(0, 500)
  if (typeof document !== 'undefined' && document.referrer) {
    try {
      const ref = new URL(document.referrer)
      if (typeof window !== 'undefined' && ref.origin === window.location.origin) {
        const path = `${ref.pathname}${ref.search}`
        if (path && !path.startsWith('/feedback')) return path.slice(0, 500)
      } else {
        return document.referrer.slice(0, 500)
      }
    } catch {
      // Ignore malformed referrer
    }
  }
  return '/feedback'
}

function isValidEmailFormat(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  if (/\s/.test(trimmed)) return false
  const parts = trimmed.split('@')
  if (parts.length !== 2 || !parts[0]) return false
  const domain = parts[1]
  return (
    domain.includes('.') &&
    !domain.startsWith('.') &&
    !domain.endsWith('.') &&
    !domain.includes('..')
  )
}

export default function Feedback() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab: ActiveTab =
    searchParams.get('tab') === 'tickets' ? 'tickets' : 'send'
  const initialCategory = useMemo<FeedbackCategory>(() => {
    const raw = (searchParams.get('category') || '').trim()
    const match = FEEDBACK_CATEGORIES.find((c) => c.id === raw)
    return match ? match.id : 'bug'
  }, [searchParams])

  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab)
  const [category, setCategory] = useState<FeedbackCategory>(initialCategory)
  const [severity, setSeverity] = useState<FeedbackSeverity>('normal')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null)
  const [screenshotData, setScreenshotData] = useState<string | null>(null)
  const [screenshotBusy, setScreenshotBusy] = useState(false)
  const [screenshotError, setScreenshotError] = useState('')
  const [dragging, setDragging] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [receipt, setReceipt] = useState<FeedbackTicket | null>(null)
  const [copiedRef, setCopiedRef] = useState(false)

  const [tickets, setTickets] = useState<FeedbackTicket[]>([])
  const [ticketsLoading, setTicketsLoading] = useState(true)
  const [ticketsError, setTicketsError] = useState('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const pageUrl = useMemo(
    () => resolveInitialPageUrl(searchParams.get('from')),
    [searchParams],
  )
  const platform = useMemo(() => detectFeedbackPlatform(), [])

  const loadTickets = useCallback(async () => {
    setTicketsLoading(true)
    setTicketsError('')
    try {
      const res = await listMyFeedback()
      setTickets(res.items || [])
    } catch (err) {
      setTicketsError(
        err instanceof Error
          ? err.message
          : 'Could not load your submitted tickets right now.',
      )
    } finally {
      setTicketsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadTickets()
  }, [loadTickets])

  useEffect(() => {
    let live = true
    getAccountSession()
      .then((session) => {
        if (!live) return
        if (session?.authenticated && session.email) {
          setSignedInEmail(session.email)
          setContactEmail((prev) => prev || session.email || '')
        }
      })
      .catch(() => {
        // Guest mode is fully supported
      })
    return () => {
      live = false
    }
  }, [])

  function switchTab(next: ActiveTab) {
    setActiveTab(next)
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev)
        if (next === 'tickets') updated.set('tab', 'tickets')
        else updated.delete('tab')
        return updated
      },
      { replace: true },
    )
    if (next === 'tickets') {
      void loadTickets()
    }
  }

  async function attachImageFile(file: File | Blob | null | undefined) {
    if (!file) return
    setScreenshotError('')
    setScreenshotBusy(true)
    try {
      const compressed = await compressFeedImage(file)
      setScreenshotData(compressed)
    } catch (err) {
      setScreenshotError(
        err instanceof Error
          ? err.message
          : 'Could not attach that image. Try PNG, JPEG, or WebP.',
      )
    } finally {
      setScreenshotBusy(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLElement>) {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile()
        if (blob) {
          e.preventDefault()
          void attachImageFile(blob)
          return
        }
      }
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer?.files?.[0]
    if (file) void attachImageFile(file)
  }

  function resetFormForAnother() {
    setReceipt(null)
    setFormError('')
    setSubject('')
    setMessage('')
    setSeverity('normal')
    setScreenshotData(null)
    setScreenshotError('')
    setCopiedRef(false)
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (submitting || screenshotBusy) return

    const trimmedSubject = subject.trim()
    const trimmedMessage = message.trim()
    const trimmedEmail = contactEmail.trim()

    if (trimmedSubject.length < 3) {
      setFormError('Please enter a short subject (at least 3 characters).')
      return
    }
    if (trimmedSubject.length > 180) {
      setFormError('Subject must be 180 characters or fewer.')
      return
    }
    if (trimmedMessage.length < 10) {
      setFormError(
        'Please share at least 10 characters of detail so the team can help.',
      )
      return
    }
    if (trimmedMessage.length > 4000) {
      setFormError('Details must be 4,000 characters or fewer.')
      return
    }
    if (!isValidEmailFormat(trimmedEmail)) {
      setFormError('Please enter a valid email address, or leave it blank.')
      return
    }

    setSubmitting(true)
    setFormError('')
    try {
      const created = await submitFeedback({
        category,
        severity,
        subject: trimmedSubject,
        message: trimmedMessage,
        page_url: pageUrl,
        platform,
        contact_name: contactName.trim(),
        contact_email: trimmedEmail,
        screenshot_data: screenshotData,
      })
      setReceipt(created)
      setCopiedRef(false)
      setTickets((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ])
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Could not submit your feedback right now. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCopyReference(code: string) {
    const ok = await copyText(code)
    if (ok) {
      setCopiedRef(true)
      window.setTimeout(() => setCopiedRef(false), 2500)
    }
  }

  const messageLen = message.length
  const selectedCategoryMeta = feedbackCategoryMeta(category)

  return (
    <div
      className="mx-auto w-full max-w-[860px] px-4 py-6 sm:px-6 sm:py-10"
      onPaste={activeTab === 'send' && !receipt ? handlePaste : undefined}
    >
      <header className="mb-6">
        <div className="font-mono text-xs uppercase tracking-[0.1em] text-muted">
          Finna Support &amp; Feedback
        </div>
        <h1 className="mt-1.5 font-display text-2xl font-bold text-ink sm:text-3xl">
          Feedback &amp; Complaints Center
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-secondary sm:text-base">
          Spotted a broken page, an answer key to double-check, or have a complaint or exam request?
          Send it directly to the Finna team and track replies here.
        </p>

        <div
          role="tablist"
          aria-label="Feedback sections"
          className="mt-5 inline-flex flex-wrap gap-2 rounded-2xl border border-hairline bg-card p-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'send'}
            onClick={() => switchTab('send')}
            className={`min-h-[42px] rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === 'send'
                ? 'bg-ink text-paper'
                : 'text-secondary hover:bg-canvas hover:text-ink'
            }`}
          >
            Send feedback
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tickets'}
            onClick={() => switchTab('tickets')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === 'tickets'
                ? 'bg-ink text-paper'
                : 'text-secondary hover:bg-canvas hover:text-ink'
            }`}
          >
            <span>My tickets</span>
            {tickets.length > 0 && (
              <span
                className={`rounded-pill px-2 py-0.5 font-mono text-xs ${
                  activeTab === 'tickets'
                    ? 'bg-paper/20 text-paper'
                    : 'bg-practice-soft text-practice-dark'
                }`}
              >
                {tickets.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {activeTab === 'send' && receipt && (
        <section
          aria-label="Feedback submission receipt"
          className="rounded-card border border-correct/40 bg-card p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-pill border border-correct/40 bg-correct-soft px-3 py-1 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-correct-dark">
              ✓ Received
            </span>
            <span
              className={`rounded-pill border px-2.5 py-1 font-mono text-xs uppercase tracking-[0.06em] ${
                FEEDBACK_STATUS_META[receipt.status].pillClass
              }`}
            >
              {FEEDBACK_STATUS_META[receipt.status].label}
            </span>
          </div>

          <h2 className="mt-4 font-display text-xl font-bold text-ink">
            Thanks — your ticket has been logged
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-secondary">
            The Finna team reads every submission. Keep this reference code handy or check back
            under <strong>My tickets</strong> for updates and replies.
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-hairline bg-paper p-4">
            <div>
              <div className="font-mono text-xs uppercase tracking-[0.08em] text-muted">
                Ticket reference
              </div>
              <div className="mt-1 font-mono text-xl font-bold tracking-wide text-ink">
                {receipt.reference_code}
              </div>
              <div className="mt-1 text-xs text-secondary">
                {feedbackCategoryMeta(receipt.category).icon}{' '}
                {feedbackCategoryMeta(receipt.category).label} · {receipt.subject}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyReference(receipt.reference_code)}
              className="min-h-[42px] rounded-pill border border-hairline2 bg-card px-4 py-2 text-xs font-semibold text-ink hover:border-ink"
            >
              {copiedRef ? 'Copied ✓' : 'Copy code'}
            </button>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                setReceipt(null)
                switchTab('tickets')
              }}
              className="min-h-[44px] rounded-pill bg-ink px-5 py-2.5 text-sm font-semibold text-paper"
            >
              View in My tickets
            </button>
            <button
              type="button"
              onClick={resetFormForAnother}
              className="min-h-[44px] rounded-pill border border-hairline2 bg-canvas/70 px-5 py-2.5 text-sm font-semibold text-ink hover:border-ink"
            >
              Send another
            </button>
          </div>
        </section>
      )}

      {activeTab === 'send' && !receipt && (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-6 rounded-card border border-hairline bg-card p-5 sm:p-7"
        >
          {/* Category Grid */}
          <fieldset>
            <legend className="text-sm font-semibold text-ink">
              What is this about?
            </legend>
            <p className="mt-0.5 text-xs text-secondary">
              Pick the closest category so your ticket reaches the right desk faster.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {FEEDBACK_CATEGORIES.map((opt) => {
                const selected = category === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setCategory(opt.id)}
                    className={`flex min-h-[64px] items-start gap-3 rounded-2xl border p-3.5 text-left transition-colors ${
                      selected
                        ? 'border-ink bg-practice-soft/50 text-ink'
                        : 'border-hairline bg-paper/60 text-ink hover:border-hairline2 hover:bg-canvas/50'
                    }`}
                  >
                    <span className="mt-0.5 text-lg leading-none" aria-hidden="true">
                      {opt.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-xs leading-snug text-secondary">
                        {opt.hint}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          {/* Urgency Selector */}
          <fieldset>
            <legend className="text-sm font-semibold text-ink">Urgency</legend>
            <div className="mt-2.5 grid grid-cols-3 gap-2.5">
              {FEEDBACK_SEVERITIES.map((sev) => {
                const selected = severity === sev.id
                const urgentStyle =
                  sev.id === 'urgent' && selected
                    ? 'border-wrong bg-wrong-soft text-wrong-dark'
                    : selected
                      ? 'border-ink bg-ink text-paper'
                      : 'border-hairline bg-paper/60 text-ink hover:border-hairline2'
                return (
                  <button
                    key={sev.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSeverity(sev.id)}
                    className={`min-h-[48px] rounded-xl border px-3 py-2 text-left transition-colors ${urgentStyle}`}
                  >
                    <span className="block text-sm font-semibold">{sev.label}</span>
                    <span
                      className={`mt-0.5 hidden text-xs sm:block ${
                        selected && sev.id !== 'urgent'
                          ? 'text-paper/80'
                          : sev.id === 'urgent' && selected
                            ? 'text-wrong-dark/90'
                            : 'text-secondary'
                      }`}
                    >
                      {sev.hint}
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          {/* Subject & Details */}
          <div className="space-y-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="feedback-subject" className="text-sm font-semibold text-ink">
                  Subject <span className="text-wrong">*</span>
                </label>
                <span className="font-mono text-xs text-muted">
                  {subject.length} / 180
                </span>
              </div>
              <input
                id="feedback-subject"
                type="text"
                required
                minLength={3}
                maxLength={180}
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value)
                  if (formError) setFormError('')
                }}
                placeholder={`Brief summary for ${selectedCategoryMeta.label.toLowerCase()}`}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-hairline2 bg-paper px-3.5 py-2.5 text-sm text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="feedback-details" className="text-sm font-semibold text-ink">
                  Details <span className="text-wrong">*</span>
                </label>
                <span
                  className={`font-mono text-xs ${
                    messageLen > 4000 ? 'font-semibold text-wrong' : 'text-muted'
                  }`}
                >
                  {messageLen} / 4000
                </span>
              </div>
              <textarea
                id="feedback-details"
                required
                minLength={10}
                maxLength={4000}
                rows={5}
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value)
                  if (formError) setFormError('')
                }}
                placeholder="Tell us what happened, which exam or question was involved, or what you'd like us to fix."
                className="mt-1.5 w-full rounded-xl border border-hairline2 bg-paper px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
              />
            </div>
          </div>

          {/* Screenshot Attachment */}
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                Screenshot <span className="font-normal text-muted">(optional)</span>
              </span>
              <span className="text-xs text-secondary">
                Paste with Ctrl+V, drag &amp; drop, or choose an image
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Upload screenshot"
              className="sr-only"
              onChange={(e) => void attachImageFile(e.target.files?.[0])}
            />

            {screenshotData ? (
              <div className="mt-2 flex flex-wrap items-center gap-4 rounded-2xl border border-hairline bg-paper p-3">
                <img
                  src={screenshotData}
                  alt="Attached screenshot preview"
                  className="h-24 w-32 rounded-xl border border-hairline object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-ink">
                    Screenshot ready to send
                  </div>
                  <p className="mt-0.5 text-xs text-secondary">
                    Compressed for fast upload. Only the Finna support team can view this image.
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[36px] rounded-pill border border-hairline2 bg-card px-3 py-1 text-xs font-semibold text-ink hover:border-ink"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScreenshotData(null)
                        setScreenshotError('')
                      }}
                      className="min-h-[36px] rounded-pill border border-wrong/40 bg-wrong-soft px-3 py-1 text-xs font-semibold text-wrong-dark"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                className={`mt-2 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-5 text-center transition-colors ${
                  dragging
                    ? 'border-ink bg-practice-soft/40'
                    : 'border-hairline2 bg-paper/60'
                }`}
              >
                <p className="text-sm text-secondary">
                  {screenshotBusy
                    ? 'Compressing screenshot…'
                    : 'Drop a screenshot here, press Ctrl+V to paste, or browse files.'}
                </p>
                <button
                  type="button"
                  disabled={screenshotBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-3 min-h-[40px] rounded-pill border border-hairline2 bg-card px-4 py-1.5 text-xs font-semibold text-ink hover:border-ink disabled:opacity-50"
                >
                  Choose screenshot
                </button>
              </div>
            )}

            {screenshotError && (
              <p role="alert" className="mt-2 text-xs font-medium text-wrong">
                {screenshotError}
              </p>
            )}
          </div>

          {/* Optional Contact Row */}
          <div className="rounded-2xl border border-hairline bg-paper/70 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-ink">Contact details</span>
              <span className="text-xs text-secondary">
                Optional — auto-filled when signed in
              </span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-secondary">
                Your name
                <input
                  type="text"
                  maxLength={100}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-hairline2 bg-card px-3 py-2 text-sm text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-secondary">
                Email for follow-up
                <input
                  type="email"
                  maxLength={180}
                  value={contactEmail}
                  onChange={(e) => {
                    setContactEmail(e.target.value)
                    if (formError) setFormError('')
                  }}
                  placeholder={signedInEmail || 'you@example.com'}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-hairline2 bg-card px-3 py-2 text-sm text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted">
              <span>Page: {pageUrl}</span>
              <span>Platform: {feedbackPlatformLabel(platform)}</span>
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-wrong/40 bg-wrong-soft px-4 py-3 text-sm font-medium text-wrong-dark"
            >
              {formError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-secondary">
              You can follow ticket status and team replies anytime in{' '}
              <button
                type="button"
                onClick={() => switchTab('tickets')}
                className="font-semibold text-link underline"
              >
                My tickets
              </button>
              .
            </p>
            <button
              type="submit"
              disabled={submitting || screenshotBusy}
              className="min-h-[44px] rounded-pill bg-ink px-6 py-2.5 text-sm font-semibold text-paper shadow-sm disabled:opacity-50"
            >
              {submitting ? 'Sending…' : 'Send feedback'}
            </button>
          </div>
        </form>
      )}

      {activeTab === 'tickets' && (
        <section aria-label="My submitted tickets" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-secondary">
              {ticketsLoading
                ? 'Loading your tickets…'
                : tickets.length === 1
                  ? '1 submitted ticket on this account or browser.'
                  : `${tickets.length} submitted tickets on this account or browser.`}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={ticketsLoading}
                onClick={() => void loadTickets()}
                className="min-h-[40px] rounded-pill border border-hairline2 bg-card px-4 py-1.5 text-xs font-semibold text-ink hover:border-ink disabled:opacity-50"
              >
                {ticketsLoading ? 'Refreshing…' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => switchTab('send')}
                className="min-h-[40px] rounded-pill bg-ink px-4 py-1.5 text-xs font-semibold text-paper"
              >
                + New ticket
              </button>
            </div>
          </div>

          {ticketsError && (
            <div
              role="alert"
              className="rounded-2xl border border-wrong/40 bg-wrong-soft p-4 text-sm text-wrong-dark"
            >
              {ticketsError}
            </div>
          )}

          {!ticketsLoading && !ticketsError && tickets.length === 0 && (
            <div className="rounded-card border border-hairline bg-card p-8 text-center">
              <h2 className="font-display text-lg font-bold text-ink">
                No tickets submitted yet
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-secondary">
                When you report a bug, question error, complaint, or feature request from this
                account or device, it will appear here along with any reply from the Finna team.
              </p>
              <button
                type="button"
                onClick={() => switchTab('send')}
                className="mt-5 min-h-[44px] rounded-pill bg-ink px-5 py-2.5 text-sm font-semibold text-paper"
              >
                Send feedback
              </button>
            </div>
          )}

          <div className="space-y-4">
            {tickets.map((ticket) => {
              const cat = feedbackCategoryMeta(ticket.category)
              const statusMeta =
                FEEDBACK_STATUS_META[ticket.status] || FEEDBACK_STATUS_META.open
              const replyText = (ticket.admin_reply || '').trim()

              return (
                <article
                  key={ticket.id}
                  className="rounded-card border border-hairline bg-card p-5 sm:p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">
                        {ticket.reference_code}
                      </span>
                      <span
                        className={`rounded-pill border px-2.5 py-0.5 font-mono text-xs uppercase tracking-[0.06em] ${statusMeta.pillClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      {ticket.severity === 'urgent' && (
                        <span className="rounded-pill border border-wrong/40 bg-wrong-soft px-2.5 py-0.5 font-mono text-xs uppercase tracking-[0.06em] text-wrong-dark">
                          Urgent
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-muted">
                      {formatFeedbackRelativeTime(ticket.created_at)}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-secondary">
                    <span>
                      {cat.icon} {cat.label}
                    </span>
                    {ticket.has_screenshot && (
                      <span className="rounded-pill border border-hairline bg-paper px-2 py-0.5 font-mono text-[11px] text-secondary">
                        Screenshot attached
                      </span>
                    )}
                  </div>

                  <h3 className="mt-2.5 font-display text-lg font-bold text-ink">
                    {ticket.subject}
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-2xl border border-hairline bg-paper p-3.5 text-sm leading-relaxed text-ink">
                    {ticket.message}
                  </p>

                  {replyText && (
                    <div
                      className="mt-4 rounded-2xl border border-practice/40 bg-practice-soft/50 p-4"
                      aria-label="Finna team reply"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-practice-dark">
                          Finna team reply
                        </span>
                        {ticket.updated_at && (
                          <span className="font-mono text-xs text-secondary">
                            Updated {formatFeedbackRelativeTime(ticket.updated_at)}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                        {replyText}
                      </p>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      )}

      <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-xs text-secondary">
        <span>
          Need to check our policies?{' '}
          <Link to="/policies/privacy" className="font-semibold text-link hover:underline">
            Privacy
          </Link>{' '}
          ·{' '}
          <Link to="/policies/terms" className="font-semibold text-link hover:underline">
            Terms
          </Link>
        </span>
        <Link to="/home" className="font-semibold text-link hover:underline">
          ← Back to Study Home
        </Link>
      </footer>
    </div>
  )
}
