/**
 * FSRS-5 (Free Spaced Repetition Scheduler) client engine for Finna Web.
 *
 * Exact mirror of backend `api/app/services/fsrs.py` and mobile `src/lib/fsrs.ts`.
 */

export type FsrsRating = 1 | 2 | 3 | 4 // 1=Again, 2=Hard, 3=Good, 4=Easy
export type FsrsState = 'new' | 'learning' | 'review' | 'relearning'

export interface FsrsCardInput {
  fsrs_stability?: number | null
  fsrs_difficulty?: number | null
  fsrs_reps?: number | null
  fsrs_lapses?: number | null
  fsrs_state?: FsrsState | null
  mastery_box?: number
  review_count?: number
  last_reviewed_at?: string | null
}

export interface FsrsScheduleResult {
  stability: number
  difficulty: number
  reps: number
  lapses: number
  state: FsrsState
  intervalDays: number
  retrievability: number
  nextReviewAt: string
  vaultBox: 1 | 2 | 3 | 4
}

const W = [
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395,
  0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
] as const

const FSRS_FACTOR = 19 / 81
const FSRS_DECAY = -0.5
const DEFAULT_RETENTION = 0.9
const MIN_DIFFICULTY = 1.0
const MAX_DIFFICULTY = 10.0
const MIN_STABILITY = 0.25
const MAX_INTERVAL_DAYS = 365
const DAY_MS = 86_400_000

const LEGACY_BOX_STABILITY: Record<number, number> = {
  1: 1.0,
  2: 3.0,
  3: 7.0,
  4: 14.0,
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

export function computeRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0
  if (elapsedDays <= 0) return 1
  return Math.pow(1 + FSRS_FACTOR * (elapsedDays / stability), FSRS_DECAY)
}

function initStability(rating: FsrsRating): number {
  return Math.max(MIN_STABILITY, W[rating - 1])
}

function initDifficulty(rating: FsrsRating): number {
  const d0 = W[4] - Math.exp(W[5] * (rating - 1)) + 1
  return clamp(d0, MIN_DIFFICULTY, MAX_DIFFICULTY)
}

function nextDifficulty(d: number, rating: FsrsRating): number {
  const d0Easy = initDifficulty(4)
  const delta = -W[6] * (rating - 3)
  const dNext = d + delta * ((10 - d) / 9)
  const dReverted = W[7] * d0Easy + (1 - W[7]) * dNext
  return clamp(dReverted, MIN_DIFFICULTY, MAX_DIFFICULTY)
}

function shortTermStability(s: number, rating: FsrsRating): number {
  return Math.max(MIN_STABILITY, s * Math.exp(W[17] * (rating - 3 + W[18])))
}

function nextRecallStability(d: number, s: number, r: number, rating: FsrsRating): number {
  const hardPenalty = rating === 2 ? W[15] : 1
  const easyBonus = rating === 4 ? W[16] : 1
  const inc =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(s, -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus
  return Math.max(MIN_STABILITY, s * (1 + inc))
}

function nextForgetStability(d: number, s: number, r: number): number {
  const sNew =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14])
  return clamp(sNew, MIN_STABILITY, Math.max(MIN_STABILITY, s))
}

function parseDaysToExam(examDate: string | undefined, nowMs: number): number | null {
  if (!examDate) return null
  const target = Date.parse(`${examDate.trim().slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(target)) return null
  const todayUtc = Math.floor(nowMs / DAY_MS) * DAY_MS
  return Math.ceil((target - todayUtc) / DAY_MS)
}

function nextIntervalDays(
  stability: number,
  targetRetention: number,
  examDate: string | undefined,
  nowMs: number,
): number {
  let retention = clamp(targetRetention, 0.7, 0.97)
  const daysToExam = parseDaysToExam(examDate, nowMs)
  if (daysToExam !== null && daysToExam >= 1 && daysToExam <= 30) {
    retention = Math.max(retention, 0.93)
  }
  const raw = (stability / FSRS_FACTOR) * (Math.pow(retention, 1 / FSRS_DECAY) - 1)
  let ivl = Math.max(1, Math.min(MAX_INTERVAL_DAYS, Math.round(raw)))
  if (daysToExam !== null && daysToExam >= 3 && daysToExam <= 45) {
    const cap = Math.max(1, daysToExam - 2)
    if (ivl > cap) ivl = cap
  }
  return ivl
}

export function stabilityToVaultBox(stability: number): 1 | 2 | 3 | 4 {
  if (stability < 2) return 1
  if (stability < 7) return 2
  if (stability < 21) return 3
  return 4
}

export function cardRetrievability(card: FsrsCardInput, nowMs = Date.now()): number | null {
  const reps = card.fsrs_reps ?? card.review_count ?? 0
  if (reps <= 0 && !card.last_reviewed_at) return null
  const stability = card.fsrs_stability ?? LEGACY_BOX_STABILITY[card.mastery_box ?? 1] ?? 1
  if (!card.last_reviewed_at) return computeRetrievability(stability, stability)
  const lastMs = Date.parse(card.last_reviewed_at)
  if (Number.isNaN(lastMs)) return null
  const elapsed = Math.max(0, (nowMs - lastMs) / DAY_MS)
  return computeRetrievability(elapsed, stability)
}

export function estimateAverageRetention(
  items: readonly FsrsCardInput[],
  nowMs = Date.now(),
): number | null {
  let sum = 0
  let n = 0
  for (const item of items) {
    const r = cardRetrievability(item, nowMs)
    if (r !== null) {
      sum += r
      n += 1
    }
  }
  if (n === 0) return null
  return Math.round((sum / n) * 100)
}

export function scheduleFsrs(
  card: FsrsCardInput | null | undefined,
  opts: {
    rating?: FsrsRating
    correct?: boolean
    nowMs?: number
    targetRetention?: number
    examDate?: string
  },
): FsrsScheduleResult {
  const nowMs = opts.nowMs ?? Date.now()
  const grade: FsrsRating = opts.rating ?? (opts.correct ? 3 : 1)
  const targetRetention = opts.targetRetention ?? DEFAULT_RETENTION

  const existingReps = card?.fsrs_reps ?? card?.review_count ?? 0
  const legacyBox = card?.mastery_box ?? 1
  const hasPrior =
    (card?.fsrs_stability != null && card?.fsrs_difficulty != null && existingReps > 0) ||
    existingReps > 0 ||
    legacyBox > 1

  let newS: number
  let newD: number
  let newReps: number
  let newLapses: number
  let newState: FsrsState
  let r: number

  if (!hasPrior) {
    newS = initStability(grade)
    newD = initDifficulty(grade)
    newReps = 1
    newLapses = (card?.fsrs_lapses ?? 0) + (grade === 1 ? 1 : 0)
    newState = grade === 1 ? 'learning' : 'review'
    r = 1
  } else {
    const priorS = card?.fsrs_stability ?? LEGACY_BOX_STABILITY[legacyBox] ?? 1.0
    const priorD = card?.fsrs_difficulty ?? 5.0
    const priorLapses = card?.fsrs_lapses ?? 0
    const lastMs = card?.last_reviewed_at ? Date.parse(card.last_reviewed_at) : NaN
    const elapsed = Number.isNaN(lastMs) ? priorS : Math.max(0, (nowMs - lastMs) / DAY_MS)

    r = computeRetrievability(elapsed, priorS)
    newD = nextDifficulty(priorD, grade)
    newReps = Math.max(existingReps, Math.max(0, legacyBox - 1)) + 1

    if (grade === 1) {
      newS = nextForgetStability(newD, priorS, r)
      newLapses = priorLapses + 1
      newState = 'relearning'
    } else {
      newS =
        elapsed < 1
          ? shortTermStability(priorS, grade)
          : nextRecallStability(newD, priorS, r, grade)
      newLapses = priorLapses
      newState = 'review'
    }
  }

  let intervalDays =
    grade === 1 ? 1 : nextIntervalDays(newS, targetRetention, opts.examDate, nowMs)
  if (grade === 4 && intervalDays < 4) {
    intervalDays = 4
  }

  const nextReviewAt = new Date(nowMs + intervalDays * DAY_MS).toISOString()
  return {
    stability: Math.round(newS * 10000) / 10000,
    difficulty: Math.round(newD * 10000) / 10000,
    reps: newReps,
    lapses: newLapses,
    state: newState,
    intervalDays,
    retrievability: Math.round(r * 10000) / 10000,
    nextReviewAt,
    vaultBox: grade === 1 ? 1 : stabilityToVaultBox(newS),
  }
}

export function formatShortInterval(days: number): string {
  if (days <= 1) return '1d'
  if (days < 30) return `${days}d`
  const months = Math.round(days / 30)
  return `${months}mo`
}

export function formatScheduleLabel(days: number): string {
  if (days <= 1) return 'Back tomorrow'
  return `Back in ${days} days`
}

export function previewFsrsRatings(
  card: FsrsCardInput,
  nowMs = Date.now(),
  examDate?: string,
): Record<FsrsRating, { days: number; short: string }> {
  const out = {} as Record<FsrsRating, { days: number; short: string }>
  for (const rating of [1, 2, 3, 4] as const) {
    const res = scheduleFsrs(card, { rating, nowMs, examDate })
    out[rating] = {
      days: res.intervalDays,
      short: formatShortInterval(res.intervalDays),
    }
  }
  return out
}
