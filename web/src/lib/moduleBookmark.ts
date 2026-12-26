/**
 * Hidden per-module reading & practice bookmark store for Finna Web.
 *
 * Silently remembers where the learner left off (0-based global index + canonical
 * question ID) for each exam module and filter scope (subject, topic, section, order)
 * in `All` mode so returning to a 1,000–4,800 question bank resumes right where they
 * stopped — without interfering with `Unattempted` / `Missed` / `Attempted` filters.
 */

export interface ModuleBookmark {
  index: number
  questionId: string
  seed?: string
  updatedAt: number
}

export interface ModuleBookmarkScope {
  collectionId: string
  includeFamily?: boolean
  section?: string
  subjects?: string[]
  topics?: string[]
  subtopic?: string
  order?: string
  kind?: string
}

const STORAGE_KEY = 'finna.module_bookmarks.v1'
const MAX_ENTRIES = 120

export function buildModuleBookmarkKey(scope: ModuleBookmarkScope): string {
  const subs = [...(scope.subjects || [])].sort().join(',')
  const tops = [...(scope.topics || [])].sort().join(',')
  return [
    scope.collectionId,
    scope.includeFamily ? 'fam' : 'post',
    scope.section || '',
    subs,
    tops,
    scope.subtopic || '',
    scope.order || 'repeated',
    scope.kind || 'mcq',
  ].join('|')
}

function readAll(): Record<string, ModuleBookmark> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeAll(map: Record<string, ModuleBookmark>): void {
  try {
    const keys = Object.keys(map)
    if (keys.length > MAX_ENTRIES) {
      keys.sort((a, b) => (map[b]?.updatedAt ?? 0) - (map[a]?.updatedAt ?? 0))
      const trimmed: Record<string, ModuleBookmark> = {}
      for (const k of keys.slice(0, MAX_ENTRIES)) trimmed[k] = map[k]
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed))
      return
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* ignore quota/private-mode errors */
  }
}

export function readModuleBookmark(key: string): ModuleBookmark | null {
  const entry = readAll()[key]
  if (!entry || typeof entry.index !== 'number' || entry.index < 0) return null
  return entry
}

export function saveModuleBookmark(key: string, index: number, questionId: string, seed?: string): void {
  if (!key || !questionId || !Number.isFinite(index) || index < 0) return
  const map = readAll()
  map[key] = { index: Math.floor(index), questionId, seed: seed || undefined, updatedAt: Date.now() }
  writeAll(map)
}

export function clearModuleBookmark(key: string): void {
  const map = readAll()
  if (!(key in map)) return
  delete map[key]
  writeAll(map)
}

/** Clear all saved reading bookmarks belonging to a collection (e.g. after explicit reshuffle). */
export function clearCollectionBookmarks(collectionId: string): void {
  if (!collectionId) return
  const prefix = `${collectionId}|`
  const map = readAll()
  let changed = false
  for (const k of Object.keys(map)) {
    if (k.startsWith(prefix)) {
      delete map[k]
      changed = true
    }
  }
  if (changed) writeAll(map)
}

/** Return the most recent hidden bookmark for a given exam collection (if > #1). */
export function readLatestExamBookmark(collectionId: string): ModuleBookmark | null {
  if (!collectionId) return null
  const prefix = `${collectionId}|`
  let best: ModuleBookmark | null = null
  for (const [k, v] of Object.entries(readAll())) {
    if (!k.startsWith(prefix)) continue
    if (!v || typeof v.index !== 'number' || v.index <= 0) continue
    if (!best || v.updatedAt > best.updatedAt) best = v
  }
  return best
}
