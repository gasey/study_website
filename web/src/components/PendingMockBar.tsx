import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { cancelMock, getPendingMock, type PendingMockSummary } from '../lib/api'
import { mockResumePath } from '../lib/sharedTests'

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

/** Slim global indicator shown only when the learner has an unsubmitted timed mock.
 *  Zero server polling: reads /api/mocks/pending once on mount and on auth/mock events. */
export default function PendingMockBar() {
  const { pathname } = useLocation()
  const [pending, setPending] = useState<PendingMockSummary | null>(null)
  const [left, setLeft] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')

  const hiddenRoute =
    pathname.endsWith('/mock') ||
    pathname.endsWith('/take') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/login' ||
    pathname === '/join'

  useEffect(() => {
    if (hiddenRoute) return
    let live = true
    const load = () => {
      getPendingMock()
        .then((res) => {
          if (!live) return
          setPending(res)
          setLeft(res?.seconds_remaining ?? 0)
          setConfirming(false)
          setError('')
        })
        .catch(() => {
          if (live) setPending(null)
        })
    }
    load()
    window.addEventListener('ism-mock-change', load)
    window.addEventListener('ism-auth-change', load)
    window.addEventListener('ism-auth-expired', load)
    return () => {
      live = false
      window.removeEventListener('ism-mock-change', load)
      window.removeEventListener('ism-auth-change', load)
      window.removeEventListener('ism-auth-expired', load)
    }
  }, [hiddenRoute])

  useEffect(() => {
    if (!pending || left <= 0 || hiddenRoute) return
    const id = window.setInterval(() => {
      setLeft((s) => (s > 0 ? s - 1 : 0))
    }, 1000)
    return () => window.clearInterval(id)
  }, [pending, left > 0, hiddenRoute])

  if (hiddenRoute || !pending) return null

  const resumeHref = mockResumePath(pending)

  async function handleCancel() {
    if (!pending || cancelling) return
    setCancelling(true)
    setError('')
    try {
      await cancelMock(pending.id)
      setPending(null)
      setConfirming(false)
      window.dispatchEvent(new Event('ism-mock-change'))
    } catch (e) {
      setError((e as Error).message || 'Could not cancel mock.')
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div
      role="status"
      aria-label="Mock test in progress"
      className="border-b border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/60 dark:text-amber-100 print:hidden"
    >
      <div className="mx-auto flex max-w-shell flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-2 w-2 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
          <strong className="font-bold">Mock in progress:</strong>
          <span className="font-semibold">{pending.title}</span>
          <span className="font-mono text-amber-900/80 dark:text-amber-200/80">
            · {pending.answered_count}/{pending.total_questions} answered ·{' '}
            {left > 0 ? `${formatClock(left)} left` : 'Time ended'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={resumeHref}
            className="rounded-md bg-practice px-3 py-1 font-bold text-white no-underline hover:opacity-95 dark:text-[#0B0F24]"
          >
            Resume mock →
          </Link>
          {!confirming ? (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="rounded-md border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-950 hover:border-rose-500 hover:text-rose-800 dark:border-amber-500/50 dark:bg-card dark:text-amber-100 dark:hover:border-rose-400 dark:hover:text-rose-300"
            >
              Cancel mock
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-2 py-0.5 text-rose-950 dark:border-rose-500/50 dark:bg-rose-950/70 dark:text-rose-100">
              <span>Discard?</span>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleCancel()}
                className="rounded bg-rose-600 px-2 py-0.5 font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {cancelling ? 'Cancelling…' : 'Yes, cancel'}
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setConfirming(false)}
                className="rounded border border-rose-300 bg-white px-2 py-0.5 font-semibold text-rose-900 dark:border-rose-500/50 dark:bg-card dark:text-rose-100"
              >
                Keep
              </button>
            </span>
          )}
          {error && <span className="font-semibold text-rose-800 dark:text-rose-300">{error}</span>}
        </div>
      </div>
    </div>
  )
}
