import { deviceId } from './device'
import { scopedApiPath } from './examScope'

export interface QuickQuestionHit {
  id: string
  title: string
  meta: string
  snippet: string
  url: string
}

export interface QuickQuestionSearchResult {
  query: string
  total: number
  items: QuickQuestionHit[]
}

const CACHE_TTL_MS = 60_000
const CACHE_MAX = 50
const cache = new Map<string, { at: number; data: QuickQuestionSearchResult }>()

export function cachedQuestionSearch(q: string, limit = 6): QuickQuestionSearchResult | null {
  const clean = q.trim().replace(/\s+/g, ' ')
  if (clean.length < 2) return null
  const key = `${limit}:${clean.toLowerCase()}`
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key)
    return null
  }
  return hit.data
}

export async function searchQuestionsQuick(
  q: string,
  { limit = 6, signal }: { limit?: number; signal?: AbortSignal } = {},
): Promise<QuickQuestionSearchResult> {
  const clean = q.trim().replace(/\s+/g, ' ')
  if (clean.length < 2) return { query: clean, total: 0, items: [] }

  const cached = cachedQuestionSearch(clean, limit)
  if (cached) return cached

  const params = new URLSearchParams({
    q: clean,
    category: 'questions',
    limit: String(limit),
  })
  const res = await fetch('/api' + scopedApiPath('/search?' + params.toString()), {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'x-device-id': deviceId() },
    signal,
  })
  if (!res.ok) {
    throw new Error(res.status === 429 ? 'Too many searches. Wait a moment.' : 'Question search unavailable.')
  }
  const json = (await res.json()) as {
    query?: string
    groups?: { category: string; total: number; items: QuickQuestionHit[] }[]
  }
  const group = json.groups?.find((g) => g.category === 'questions')
  const data: QuickQuestionSearchResult = {
    query: json.query || clean,
    total: group?.total ?? 0,
    items: group?.items ?? [],
  }
  const key = `${limit}:${clean.toLowerCase()}`
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, { at: Date.now(), data })
  return data
}
