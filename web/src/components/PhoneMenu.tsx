import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import type { Collection } from '../lib/api'
import { examCard } from '../lib/examBoard'
import { PRIMARY_NAV } from '../lib/navigation'
import { registerBackHandler } from '../lib/nativeBridge'

/** Mobile-web ☰ sheet (design_handoff_finna_redesign → Phone navigation, W1–W4).
 *  Mobile web has no bottom bar, so this sheet also carries the destinations the
 *  old bottom bar held. */

const STUDY_TOOLS = [
  { label: 'Concept guides', to: '/guides' },
  { label: 'Vocabulary', to: '/vocabulary' },
  { label: 'Study desk', to: '/desk' },
  { label: 'Games', to: '/games' },
  { label: 'Vault', to: '/vault' },
  { label: 'Study materials', to: '/materials' },
  { label: 'Atlas', to: '/atlas' },
  { label: 'Chronicle', to: '/chronicle' },
  { label: 'Stats', to: '/stats' },
  { label: 'Exam calendar', to: '/calendar' },
  { label: 'Finna Garden', to: '/garden' },
  { label: 'Daily brief', to: '/daily-brief' },
]

const FALLBACK_EXAMS = ['udc', 'combined-prelims']

export default function PhoneMenu({
  open,
  onClose,
  exams,
  trackedIds,
  themeLabel,
  onCycleTheme,
  signedIn,
}: {
  open: boolean
  onClose: () => void
  exams: Collection[]
  trackedIds: string[]
  themeLabel: string
  onCycleTheme: () => void
  signedIn: boolean
}) {
  const sheet = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const feedbackHref =
    pathname && !pathname.startsWith('/feedback')
      ? '/feedback?from=' + encodeURIComponent(pathname)
      : '/feedback'

  useEffect(() => {
    if (!open) return
    const unregisterBack = registerBackHandler(() => {
      onClose()
      return true
    })
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    requestAnimationFrame(() => sheet.current?.querySelector<HTMLElement>('a,button')?.focus())
    return () => {
      unregisterBack()
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      prev?.focus?.()
    }
  }, [open, onClose])

  if (!open) return null

  const byId = new Map(exams.map((e) => [e.id, e]))
  const mine = trackedIds.map((id) => byId.get(id)).filter((e): e is Collection => !!e)
  const shown = (mine.length ? mine : FALLBACK_EXAMS.map((id) => byId.get(id)).filter((e): e is Collection => !!e)).slice(0, 4)

  return createPortal(
    <div className="fpm" role="presentation" onClick={onClose}>
      <div
        ref={sheet}
        className="fpm-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="fpm-grabber" aria-hidden="true" />
        <section>
          <h2>{mine.length ? 'Your exams' : 'Exams'}</h2>
          {shown.map((e) => {
            const c = examCard(e)
            return (
              <Link key={e.id} to={'/exams/' + encodeURIComponent(e.id)} className="fpm-row" onClick={onClose}>
                <span className="fpm-stamp" style={{ background: `var(--subj-${c.slot}-bg)`, color: `var(--subj-${c.slot}-ink)` }}>{c.short}</span>
                <span className="fpm-label">{e.title}</span>
                <span aria-hidden="true">›</span>
              </Link>
            )
          })}
          <Link to="/exams" className="fpm-row" onClick={onClose}>
            <span className="fpm-label is-link">All exams</span>
            <span aria-hidden="true">›</span>
          </Link>
        </section>
        <section>
          <h2>Study</h2>
          <div className="fpm-chips">
            {PRIMARY_NAV.filter((t) => t.to !== '/home' && t.to !== '/exams').map((t) => (
              <Link key={t.to} to={t.to} className="fpm-chip" onClick={onClose}>{t.label}</Link>
            ))}
            {!signedIn && <Link to="/login" className="fpm-chip" onClick={onClose}>Sign in</Link>}
          </div>
        </section>
        <section>
          <h2>Study tools</h2>
          <div className="fpm-chips">
            {STUDY_TOOLS.map((t) => (
              <Link key={t.to} to={t.to} className="fpm-chip" onClick={onClose}>{t.label}</Link>
            ))}
          </div>
        </section>
        <div className="fpm-foot">
          <button type="button" className="fpm-chip" onClick={onCycleTheme}>Theme: {themeLabel}</button>
          <button
            type="button"
            className="fpm-chip"
            onClick={() => {
              onClose()
              window.dispatchEvent(new CustomEvent('finna-open-help'))
            }}
          >
            Shortcuts &amp; Help
          </button>
          <Link to={feedbackHref} className="fpm-chip" onClick={onClose}>Feedback &amp; complaints</Link>
          <Link to="/index" className="fpm-chip" onClick={onClose}>All pages</Link>
          <button type="button" className="fpm-close" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
