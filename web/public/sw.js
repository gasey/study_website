// Finna PWA Service Worker — static asset & safe public-read offline cache.
// Never caches authenticated mutations or private /api/me/*, /api/auth/*, /api/admin/* paths.
const STATIC_CACHE = 'finna-static-v2'
const API_CACHE = 'finna-public-api-v1'
const MAX_ASSET_ENTRIES = 80

const PUBLIC_API_RE = /^\/api\/(collections(?:\/[^/]+(?:\/(?:header|study-topics))?)?|guides(?:\/[^/]+)?|current-affairs\/daily-brief|vocabulary(?:\/(?:decks|overview|curated\/decks))?|atlas\/chapters|calendar\/upcoming|essay\/catalog)$/

async function trimAssetEntries(cache) {
  const keys = await cache.keys()
  const assetKeys = keys.filter((k) => {
    try {
      return new URL(k.url).pathname.startsWith('/assets/')
    } catch {
      return false
    }
  })
  if (assetKeys.length <= MAX_ASSET_ENTRIES) return
  const stale = assetKeys.slice(0, assetKeys.length - MAX_ASSET_ENTRIES)
  await Promise.all(stale.map((k) => cache.delete(k)))
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(['/', '/manifest.webmanifest', '/favicon.svg']).catch(() => {})),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== API_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/admin')) return

  // Cache-first for immutable hashed Vite assets & self-hosted fonts
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/')) {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone()
            void caches.open(STATIC_CACHE).then(async (c) => {
              await c.put(req, copy)
              if (url.pathname.startsWith('/assets/')) await trimAssetEntries(c)
            })
          }
          return res
        })
      }),
    )
    return
  }

  // Network-first with offline cache fallback for allowlisted public read-only API endpoints
  if (
    PUBLIC_API_RE.test(url.pathname) &&
    !url.pathname.startsWith('/api/me/') &&
    !url.pathname.startsWith('/api/auth/') &&
    !url.pathname.startsWith('/api/admin/')
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            void caches.open(API_CACHE).then((c) => c.put(req, copy))
          }
          return res
        })
        .catch(() => caches.match(req).then((hit) => hit || Response.error())),
    )
    return
  }

  // Network-first with SPA shell fallback for HTML navigations
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const ct = res.headers.get('content-type') || ''
          if (
            res.ok &&
            ct.includes('text/html') &&
            !url.pathname.startsWith('/api/') &&
            !url.pathname.startsWith('/papers/')
          ) {
            const copy = res.clone()
            void caches.open(STATIC_CACHE).then((c) => c.put('/', copy))
          }
          return res
        })
        .catch(() => caches.match('/').then((hit) => hit || Response.error())),
    )
  }
})
