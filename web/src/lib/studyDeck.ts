/**
 * Persistent Study Deck & Session Progress store for Finna Web.
 *
 * Solves two problems on large 500–5,000+ question subjects & exams:
 * 1. Page refreshes NEVER reshuffle the learner's question order: each exam/subject
 *    keeps one stable personal shuffle seed in `localStorage` until the learner
 *    explicitly clicks "New shuffle".
 * 2. Large banks break cleanly into 25-question Study Sets (Set 1: #1–25,
 *    Set 2: #26–50, …) while `sessionStorage` preserves the current tab's score
 *    and answered-card feedback across accidental refreshes.
 */
import type { AnswerResult } from './api'

export const SET_SIZE = 25

const DECK_SEEDS_KEY = 'finna.study_decks.v1'
const MAX_DECK_SCOPES = 100

const SESSION_SCORES_KEY = 'finna.session_scores.v1'
const SESSION_ANSWERS_KEY = 'finna.session_answers.v1'
const MAX_SESSION_ANSWERS = 200

interface DeckSeedEntry {
  seed: string
  updatedAt: number
}

export interface SessionScore {
  n: number
  right: number
}

export interface CachedSessionAnswer {
  picked: number
  result: AnswerResult
  at: number
}

export interface SetInfo {
  setNumber: number
  totalSets: number
  startNum: number
  endNum: number
  hasPrev: boolean
  hasNext: boolean
  prevOffset: number
  nextOffset: number
  progressPct: number
}

function defaultSeedGen(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  return raw.slice(0, 8)
}

function readDeckMap(): Record<string, DeckSeedEntry> {
  try {
    const raw = localStorage.getItem(DECK_SEEDS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeDeckMap(map: Record<string, DeckSeedEntry>): void {
  try {
    const keys = Object.keys(map)
    if (keys.length > MAX_DECK_SCOPES) {
      keys.sort((a, b) => (map[b]?.updatedAt ?? 0) - (map[a]?.updatedAt ?? 0))
      const trimmed: Record<string, DeckSeedEntry> = {}
      for (const k of keys.slice(0, MAX_DECK_SCOPES)) trimmed[k] = map[k]
      localStorage.setItem(DECK_SEEDS_KEY, JSON.stringify(trimmed))
      return
    }
    localStorage.setItem(DECK_SEEDS_KEY, JSON.stringify(map))
  } catch {
    /* ignore storage quota / private-mode errors */
  }
}

/** Return the stable personal shuffle seed for a study scope, creating one once if absent. */
export function getOrCreateDeckSeed(scopeId: string, generate: () => string = defaultSeedGen): string {
  const key = scopeId || 'default'
  const map = readDeckMap()
  const existing = map[key]?.seed
  if (existing && typeof existing === 'string') {
    return existing
  }
  const seed = generate()
  map[key] = { seed, updatedAt: Date.now() }
  writeDeckMap(map)
  return seed
}

/** Adopt an explicit URL seed (e.g. from Home's Continue or a shared link) as the scope's saved seed. */
export function adoptDeckSeed(scopeId: string, seed: string): string {
  const clean = (seed || '').trim()
  if (!clean) return getOrCreateDeckSeed(scopeId)
  const key = scopeId || 'default'
  const map = readDeckMap()
  map[key] = { seed: clean, updatedAt: Date.now() }
  writeDeckMap(map)
  return clean
}

/** Explicitly reshuffle a study scope with a guaranteed-different seed. */
export function rotateDeckSeed(scopeId: string, generate: () => string = defaultSeedGen): string {
  const key = scopeId || 'default'
  const map = readDeckMap()
  const prev = map[key]?.seed
  let next = generate()
  for (let i = 0; i < 4 && next === prev; i++) next = generate()
  map[key] = { seed: next, updatedAt: Date.now() }
  writeDeckMap(map)
  return next
}

/** Compute 1-based Study Set metadata for an offset within a question bank. */
export function getSetInfo(offset: number, total: number, setSize: number = SET_SIZE): SetInfo {
  const safeSize = Math.max(1, Math.floor(setSize))
  const safeTotal = Math.max(0, Math.floor(total))
  const safeOffset = Math.max(0, Math.min(Math.max(0, safeTotal - 1), Math.floor(offset)))
  const totalSets = Math.max(1, Math.ceil(safeTotal / safeSize))
  const setNumber = Math.min(totalSets, Math.floor(safeOffset / safeSize) + 1)
  const setStartIdx = (setNumber - 1) * safeSize
  const startNum = safeTotal === 0 ? 0 : setStartIdx + 1
  const endNum = Math.min(safeTotal, setStartIdx + safeSize)
  return {
    setNumber,
    totalSets,
    startNum,
    endNum,
    hasPrev: setNumber > 1,
    hasNext: setNumber < totalSets,
    prevOffset: Math.max(0, (setNumber - 2) * safeSize),
    nextOffset: Math.min(Math.max(0, safeTotal - 1), setNumber * safeSize),
    progressPct: safeTotal > 0 ? Math.min(100, Math.round((endNum / safeTotal) * 100)) : 0,
  }
}

/** Convert a 1-based set number into a clamped 0-based offset. */
export function setNumberToOffset(setNum: number, total: number, setSize: number = SET_SIZE): number {
  const safeSize = Math.max(1, Math.floor(setSize))
  const totalSets = Math.max(1, Math.ceil(Math.max(0, total) / safeSize))
  const clamped = Math.max(1, Math.min(totalSets, Math.floor(setNum) || 1))
  return (clamped - 1) * safeSize
}

export function readSessionScore(scopeId: string): SessionScore {
  try {
    const raw = sessionStorage.getItem(SESSION_SCORES_KEY)
    if (!raw) return { n: 0, right: 0 }
    const map = JSON.parse(raw) as Record<string, SessionScore>
    const entry = map?.[scopeId]
    if (entry && typeof entry.n === 'number' && typeof entry.right === 'number') {
      return { n: Math.max(0, entry.n), right: Math.max(0, entry.right) }
    }
  } catch {
    /* ignore */
  }
  return { n: 0, right: 0 }
}

export function recordSessionScore(scopeId: string, correct: boolean): SessionScore {
  const current = readSessionScore(scopeId)
  const next: SessionScore = { n: current.n + 1, right: current.right + (correct ? 1 : 0) }
  try {
    const raw = sessionStorage.getItem(SESSION_SCORES_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, SessionScore>) : {}
    map[scopeId] = next
    sessionStorage.setItem(SESSION_SCORES_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
  return next
}

export function clearSessionScore(scopeId: string): void {
  try {
    const raw = sessionStorage.getItem(SESSION_SCORES_KEY)
    if (!raw) return
    const map = JSON.parse(raw) as Record<string, SessionScore>
    if (scopeId in map) {
      delete map[scopeId]
      sessionStorage.setItem(SESSION_SCORES_KEY, JSON.stringify(map))
    }
  } catch {
    /* ignore */
  }
}

function readAnswerMap(): Record<string, CachedSessionAnswer> {
  try {
    const raw = sessionStorage.getItem(SESSION_ANSWERS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeAnswerMap(map: Record<string, CachedSessionAnswer>): void {
  try {
    const keys = Object.keys(map)
    if (keys.length > MAX_SESSION_ANSWERS) {
      keys.sort((a, b) => (map[b]?.at ?? 0) - (map[a]?.at ?? 0))
      const trimmed: Record<string, CachedSessionAnswer> = {}
      for (const k of keys.slice(0, MAX_SESSION_ANSWERS)) trimmed[k] = map[k]
      sessionStorage.setItem(SESSION_ANSWERS_KEY, JSON.stringify(trimmed))
      return
    }
    sessionStorage.setItem(SESSION_ANSWERS_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

export function readSessionAnswer(questionId: string): CachedSessionAnswer | null {
  if (!questionId) return null
  const entry = readAnswerMap()[questionId]
  if (!entry || typeof entry.picked !== 'number' || !entry.result) return null
  return entry
}

export function saveSessionAnswer(questionId: string, picked: number, result: AnswerResult): void {
  if (!questionId) return
  const map = readAnswerMap()
  map[questionId] = { picked, result, at: Date.now() }
  writeAnswerMap(map)
}

export function clearSessionAnswer(questionId: string): void {
  if (!questionId) return
  const map = readAnswerMap()
  if (!(questionId in map)) return
  delete map[questionId]
  writeAnswerMap(map)
}

/** Clear cached session answers for a specific list of question IDs. */
export function clearSessionAnswersForIds(questionIds: string[]): void {
  if (!questionIds.length) return
  const map = readAnswerMap()
  let changed = false
  for (const id of questionIds) {
    if (id && id in map) {
      delete map[id]
      changed = true
    }
  }
  if (changed) writeAnswerMap(map)
}

/** Clear all cached session answers in the current browser tab. */
export function clearAllSessionAnswers(): void {
  try {
    sessionStorage.removeItem(SESSION_ANSWERS_KEY)
  } catch {
    /* ignore */
  }
}

