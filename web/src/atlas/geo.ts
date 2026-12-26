import type { Chapter } from './types'

export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  return 2 * R * Math.asin(Math.sqrt(x))
}

export function tagLabel(tag: string): string {
  const small = new Set(['of', 'the', 'and', 'in'])
  return tag
    .split('-')
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

export interface ChapterMeta {
  id: string
  title: string
  subject: string
  unit?: string
  tags?: string[]
  summary?: string
}

export interface Connection {
  chapter: ChapterMeta
  shared: string[]
}

export function getConnections(
  current: Pick<Chapter, 'id' | 'tags'>,
  all: ChapterMeta[]
): Connection[] {
  const mine = new Set(current.tags ?? [])
  if (mine.size === 0) return []
  return all
    .filter((c) => c.id !== current.id)
    .map((c) => ({ chapter: c, shared: (c.tags ?? []).filter((t) => mine.has(t)) }))
    .filter((x) => x.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length)
    .slice(0, 6)
}

export type AtlasQuizProgress = Record<string, { completed: string[]; attempts: number }>

const QUIZ_STORAGE_KEY = 'finna_atlas_quiz_progress_v1'
const QUIZ_EVENT = 'finna-atlas-quiz-change'

export function readAtlasQuizProgress(): AtlasQuizProgress {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(QUIZ_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function recordAtlasQuizAttempt(
  chapterId: string,
  questionId: string,
  correct: boolean
): AtlasQuizProgress {
  const current = readAtlasQuizProgress()
  const prev = current[chapterId] ?? { completed: [], attempts: 0 }
  const completed =
    correct && !prev.completed.includes(questionId)
      ? [...prev.completed, questionId]
      : prev.completed
  const next: AtlasQuizProgress = {
    ...current,
    [chapterId]: { completed, attempts: prev.attempts + 1 },
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(QUIZ_STORAGE_KEY, JSON.stringify(next))
      window.dispatchEvent(new Event(QUIZ_EVENT))
    } catch {
      /* ignore storage errors */
    }
  }
  return next
}

export function onAtlasQuizChange(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(QUIZ_EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(QUIZ_EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}
