/**
 * Client-side deterrence against casual bulk copying, right-click ripping,
 * and Ctrl+P / Save-as-PDF exports of Finna's question bank.
 *
 * Carefully scoped so:
 * - Admin / editorial routes (/admin/*, /editorial/*, /paper-workbench) stay unrestricted.
 * - Text inputs, textareas, and editable fields work normally (search, discussions, notes, essays).
 * - Screen readers and keyboard navigation remain unaffected.
 */

const STAFF_ROUTE_PREFIXES = ['/admin', '/editorial', '/paper-workbench', '/control-centre']

const PROTECTED_SELECTOR =
  '[data-protected-content], .q-sheet-card, .qc, .study-question-card, .mock-question-card, .paper-sheet-question, .q-explanation'

function isStaffRoute(): boolean {
  const path = window.location.pathname || '/'
  return STAFF_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix + '/'))
}

let installed = false

export function installContentProtection(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return
  installed = true

  const syncBodyClass = () => {
    document.body?.classList.toggle('finna-staff-route', isStaffRoute())
  }
  syncBodyClass()
  window.addEventListener('popstate', syncBodyClass)

  // Patch history pushState/replaceState so SPA route transitions keep staff class accurate.
  const origPush = window.history.pushState.bind(window.history)
  window.history.pushState = (...args) => {
    origPush(...args)
    syncBodyClass()
  }
  const origReplace = window.history.replaceState.bind(window.history)
  window.history.replaceState = (...args) => {
    origReplace(...args)
    syncBodyClass()
  }

  // Copy, cut and right-click on questions are intentionally allowed (owner decision, Dec 2026).
  // Bulk exfiltration is still limited server-side by api/app/services/anti_scrape.py.

  document.addEventListener(
    'keydown',
    (e) => {
      if (isStaffRoute()) return
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return
      const key = e.key.toLowerCase()
      // Block Save Page (Ctrl/Cmd+S) and Print / Save as PDF (Ctrl/Cmd+P) on question views.
      if (key === 'p' || key === 's') {
        if (document.querySelector(PROTECTED_SELECTOR)) {
          e.preventDefault()
        }
      }
    },
    true,
  )
}
