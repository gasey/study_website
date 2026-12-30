import { deviceId } from './device'

const SESSION_KEY = 'finna-wa-session-v1'
const GA_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || '').trim()

type GtagFn = (...args: unknown[]) => void
declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: GtagFn
  }
}

let gaLoaded = false

function initGA4() {
  if (gaLoaded || !GA_ID || typeof window === 'undefined' || typeof document === 'undefined') return
  gaLoaded = true
  window.dataLayer = window.dataLayer || []
  // gtag.js requires genuine `Arguments` objects in dataLayer (plain Arrays are silently dropped).
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer?.push(arguments)
  }
  window.gtag('js', new Date())
  // Disable automatic initial page_view so SPA route changes don't double-count
  window.gtag('config', GA_ID, {
    send_page_view: false,
    anonymize_ip: true,
    transport_type: 'beacon',
  })
  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`
  document.head.appendChild(script)
}

function sendGA4Event(name: string, params: Record<string, unknown>) {
  if (!GA_ID || typeof window === 'undefined') return
  initGA4()
  window.gtag?.('event', name, params)
}

function getSessionId(): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY)
    if (existing) return existing
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 24)
        : Math.random().toString(36).slice(2) + Date.now().toString(36)
    window.sessionStorage.setItem(SESSION_KEY, id)
    return id
  } catch {
    return 's-' + Date.now().toString(36)
  }
}

function detectSurface(): 'web' | 'mobile_web' | 'android_app' | 'ios_app' {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor
  if (cap?.isNativePlatform?.()) {
    const plat = cap.getPlatform?.()
    if (plat === 'ios') return 'ios_app'
    return 'android_app'
  }
  return window.innerWidth < 1024 ? 'mobile_web' : 'web'
}

function sendBeaconPayload(payload: Record<string, unknown>) {
  try {
    const body = JSON.stringify(payload)
    // Prefer fetch keepalive so x-device-id and credentials cookies are sent reliably
    void fetch('/api/analytics/collect', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'x-device-id': deviceId(),
      },
      body,
    }).catch(() => {})
  } catch {
    // Never interrupt user navigation
  }
}

let activePath = ''
let enteredAt = 0
let landingSent = false
let vitalsStarted = false
let vitalsFlushed = false
let bestLcp: number | null = null
let worstInp: number | null = null
let totalCls = 0
let sawCls = false
let initialTtfb: number | null = null

function startWebVitalsObservers() {
  if (vitalsStarted || typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return
  vitalsStarted = true

  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (nav && nav.responseStart > 0 && nav.responseStart < 60_000) {
      initialTtfb = Math.round(nav.responseStart)
    }
  } catch {
    // ignore
  }

  try {
    const lcpObs = new PerformanceObserver((list) => {
      const entries = list.getEntries()
      const last = entries[entries.length - 1]
      if (last && last.startTime >= 0 && last.startTime <= 60_000) {
        bestLcp = Math.round(last.startTime)
      }
    })
    lcpObs.observe({ type: 'largest-contentful-paint', buffered: true })
  } catch {
    // unsupported browser
  }

  try {
    const clsObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const ls = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean }
        if (!ls.hadRecentInput && typeof ls.value === 'number') {
          totalCls += ls.value
          sawCls = true
        }
      }
    })
    clsObs.observe({ type: 'layout-shift', buffered: true })
  } catch {
    // unsupported browser
  }

  try {
    const inpObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const ev = entry as PerformanceEntry & { interactionId?: number; duration?: number }
        if (ev.interactionId && typeof ev.duration === 'number' && ev.duration <= 60_000) {
          const d = Math.round(ev.duration)
          if (worstInp === null || d > worstInp) worstInp = d
        }
      }
    })
    inpObs.observe({ type: 'event', buffered: true } as PerformanceObserverInit)
  } catch {
    // unsupported browser
  }
}

export function flushWebVitals() {
  if (vitalsFlushed || !activePath) return
  if (bestLcp === null && worstInp === null && !sawCls && initialTtfb === null) return
  vitalsFlushed = true
  sendBeaconPayload({
    event_type: 'vital',
    session_id: getSessionId(),
    path: activePath,
    surface: detectSurface(),
    viewport_w: window.innerWidth,
    ...(bestLcp !== null ? { lcp_ms: bestLcp } : {}),
    ...(worstInp !== null ? { inp_ms: worstInp } : {}),
    ...(sawCls ? { cls_score: Math.min(10, Number(totalCls.toFixed(4))) } : {}),
    ...(initialTtfb !== null ? { ttfb_ms: initialTtfb } : {}),
  })
  if (bestLcp !== null) sendGA4Event('web_vital', { metric_name: 'LCP', value: bestLcp, page_path: activePath })
  if (worstInp !== null) sendGA4Event('web_vital', { metric_name: 'INP', value: worstInp, page_path: activePath })
  if (sawCls) sendGA4Event('web_vital', { metric_name: 'CLS', value: Math.round(totalCls * 1000), page_path: activePath })
}

export function flushWebAnalyticsEngagement() {
  flushWebVitals()
  if (!activePath || !enteredAt) return
  const duration = Math.min(3_600_000, Math.max(0, Math.round(performance.now() - enteredAt)))
  if (duration < 600) return
  sendBeaconPayload({
    event_type: 'engagement',
    session_id: getSessionId(),
    path: activePath,
    surface: detectSurface(),
    viewport_w: window.innerWidth,
    duration_ms: duration,
  })
  enteredAt = performance.now()
}

export function trackWebPageview(pathname: string, search: string) {
  startWebVitalsObservers()
  if (pathname === '/') return
  if (pathname.startsWith('/admin') || pathname.startsWith('/api')) {
    activePath = ''
    enteredAt = 0
    return
  }
  if (activePath && activePath !== pathname) {
    flushWebAnalyticsEngagement()
  }
  if (activePath === pathname) return

  activePath = pathname
  enteredAt = performance.now()

  const params = new URLSearchParams(search)
  const payload: Record<string, unknown> = {
    event_type: 'pageview',
    session_id: getSessionId(),
    path: pathname,
    surface: detectSurface(),
    viewport_w: window.innerWidth,
  }
  if (!landingSent) {
    landingSent = true
    if (document.referrer) payload.referrer = document.referrer.slice(0, 500)
  }
  const utmSource = params.get('utm_source')
  const utmMedium = params.get('utm_medium')
  const utmCampaign = params.get('utm_campaign')
  if (utmSource) payload.utm_source = utmSource.slice(0, 80)
  if (utmMedium) payload.utm_medium = utmMedium.slice(0, 80)
  if (utmCampaign) payload.utm_campaign = utmCampaign.slice(0, 120)

  sendBeaconPayload(payload)
  sendGA4Event('page_view', {
    page_path: pathname,
    page_location: window.location.origin + pathname,
    page_title: document.title,
    finna_surface: detectSurface(),
  })
}
