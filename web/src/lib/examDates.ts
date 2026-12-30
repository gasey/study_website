import { useSyncExternalStore } from 'react'
import { accountContext } from './accountContext'
import { calendarChange, calendarRead, type OwnedEntry } from './calendar'
import {
  cancelNativeExamReminders,
  hasNativeReminders,
  scheduleNativeExamReminders,
} from './nativeBridge'
import { reviewRequest } from './review'

export interface PersonalExamTarget {
  examId: string
  examTitle: string
  examDate: string // YYYY-MM-DD
  dailyGoal: number // e.g. 20, 40, 60, 100 questions/day
  milestones: number[] // e.g. [30, 14, 7, 3, 1, 0] days before
  note?: string
  updatedAt: string
  serverId?: string
  serverVersion?: number
}

export interface StudyPaceSummary {
  totalQuestions: number
  phaseLabel: string
  phaseTip: string
}

export const EXAM_DATES_STORAGE_KEY = 'finna_personal_exam_dates_v1'
export const EXAM_DATES_EVENT = 'finna-exam-dates-change'
export const DEFAULT_MILESTONES: readonly number[] = [30, 14, 7, 3, 1, 0]
export const DEFAULT_DAILY_GOAL = 40

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function todayIndiaIso(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '01'
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addDaysIso(isoDate: string, days: number): string {
  const base = ISO_DATE_RE.test(isoDate) ? isoDate : todayIndiaIso()
  const ms = Date.parse(base + 'T00:00:00Z')
  if (!Number.isFinite(ms)) return todayIndiaIso()
  return new Date(ms + Math.round(days) * 86400000).toISOString().slice(0, 10)
}

export function daysUntilExam(examDate: string, todayIso?: string): number {
  if (!ISO_DATE_RE.test(examDate)) return 0
  const base = todayIso && ISO_DATE_RE.test(todayIso) ? todayIso : todayIndiaIso()
  const targetMs = Date.parse(examDate + 'T00:00:00Z')
  const baseMs = Date.parse(base + 'T00:00:00Z')
  if (!Number.isFinite(targetMs) || !Number.isFinite(baseMs)) return 0
  return Math.round((targetMs - baseMs) / 86400000)
}

export function computeStudyPace(daysLeft: number, dailyGoal: number): StudyPaceSummary {
  const cleanDays = Math.floor(Number.isFinite(daysLeft) ? daysLeft : 0)
  const cleanGoal = Math.max(1, Math.round(Number.isFinite(dailyGoal) && dailyGoal > 0 ? dailyGoal : DEFAULT_DAILY_GOAL))
  const totalQuestions = Math.max(0, cleanDays) * cleanGoal

  if (cleanDays < 0) {
    return {
      totalQuestions: 0,
      phaseLabel: 'Exam date passed',
      phaseTip: 'Set your next target exam date or review past papers at your own pace.',
    }
  }
  if (cleanDays <= 3) {
    return {
      totalQuestions,
      phaseLabel: 'Light Formula & Current Affairs Review',
      phaseTip: 'Keep sessions short and calm — revise formulas, Mizoram facts, and recent current affairs.',
    }
  }
  if (cleanDays <= 14) {
    return {
      totalQuestions,
      phaseLabel: 'Revision & Weak Areas',
      phaseTip: 'Focus on saved mistakes, high-weight topics, and timed revision drills.',
    }
  }
  if (cleanDays <= 30) {
    return {
      totalQuestions,
      phaseLabel: 'Past-Paper Speed & Mocks',
      phaseTip: 'Take full timed past papers and sharpen accuracy under negative marking.',
    }
  }
  return {
    totalQuestions,
    phaseLabel: 'Foundation & Syllabus',
    phaseTip: 'Work steadily through syllabus units and build accuracy across all papers.',
  }
}

export function nextMilestoneLabel(daysLeft: number, milestones: readonly number[]): string | null {
  if (daysLeft < 0 || !milestones.length) return null
  const sorted = Array.from(new Set(milestones.filter((m) => Number.isInteger(m) && m >= 0))).sort((a, b) => b - a)
  const next = sorted.find((m) => m <= daysLeft)
  if (next === undefined) return null
  if (next === 0) return daysLeft === 0 ? 'Exam morning reminder active' : 'Next reminder: Exam morning'
  if (next === daysLeft) return `Milestone today: ${next}d before exam`
  return `Next reminder: ${next}d before`
}

function normalizeMilestones(list?: number[]): number[] {
  const source = Array.isArray(list) ? list : [...DEFAULT_MILESTONES]
  return Array.from(new Set(source.filter((m) => Number.isInteger(m) && m >= 0 && m <= 365))).sort((a, b) => b - a)
}

function sanitizeTarget(raw: unknown): PersonalExamTarget | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const examId = typeof item.examId === 'string' ? item.examId.trim() : ''
  const examTitle = typeof item.examTitle === 'string' ? item.examTitle.trim() : ''
  const examDate = typeof item.examDate === 'string' ? item.examDate.trim() : ''
  if (!examId || !examTitle || !ISO_DATE_RE.test(examDate)) return null
  const dailyGoal =
    typeof item.dailyGoal === 'number' && Number.isFinite(item.dailyGoal) && item.dailyGoal > 0
      ? Math.round(item.dailyGoal)
      : DEFAULT_DAILY_GOAL
  const milestones = normalizeMilestones(Array.isArray(item.milestones) ? (item.milestones as number[]) : undefined)
  const note = typeof item.note === 'string' && item.note.trim() ? item.note.trim().slice(0, 500) : undefined
  const updatedAt = typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : new Date().toISOString()
  const serverId = typeof item.serverId === 'string' && UUID_RE.test(item.serverId) ? item.serverId : undefined
  const serverVersion =
    typeof item.serverVersion === 'number' && Number.isInteger(item.serverVersion) && item.serverVersion >= 0
      ? item.serverVersion
      : undefined
  return { examId, examTitle, examDate, dailyGoal, milestones, note, updatedAt, serverId, serverVersion }
}

function sortTargets(list: PersonalExamTarget[]): PersonalExamTarget[] {
  return [...list].sort((a, b) => a.examDate.localeCompare(b.examDate) || a.examTitle.localeCompare(b.examTitle))
}

let snapshotCache: { raw: string | null; value: PersonalExamTarget[] } = { raw: null, value: [] }
const EMPTY_TARGETS: PersonalExamTarget[] = []

function safeReadRaw(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(EXAM_DATES_STORAGE_KEY)
  } catch {
    return null
  }
}

export function readPersonalExamTargets(): PersonalExamTarget[] {
  const raw = safeReadRaw()
  if (raw === snapshotCache.raw) return snapshotCache.value
  if (!raw) {
    snapshotCache = { raw, value: EMPTY_TARGETS }
    return EMPTY_TARGETS
  }
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      snapshotCache = { raw, value: EMPTY_TARGETS }
      return EMPTY_TARGETS
    }
    const clean = sortTargets(
      parsed.map(sanitizeTarget).filter((x): x is PersonalExamTarget => x !== null),
    )
    snapshotCache = { raw, value: clean }
    return clean
  } catch {
    snapshotCache = { raw, value: EMPTY_TARGETS }
    return EMPTY_TARGETS
  }
}

export function writePersonalExamTargets(targets: PersonalExamTarget[]): PersonalExamTarget[] {
  const clean = sortTargets(
    targets.map(sanitizeTarget).filter((x): x is PersonalExamTarget => x !== null),
  )
  const serialized = JSON.stringify(clean)
  snapshotCache = { raw: serialized, value: clean }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(EXAM_DATES_STORAGE_KEY, serialized)
    }
  } catch {
    /* keep in-memory cache for current session */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(EXAM_DATES_EVENT))
  }
  return clean
}

export function getPersonalExamTarget(examId: string): PersonalExamTarget | null {
  return readPersonalExamTargets().find((t) => t.examId === examId) || null
}

function subscribeTargets(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === EXAM_DATES_STORAGE_KEY) callback()
  }
  window.addEventListener(EXAM_DATES_EVENT, callback)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(EXAM_DATES_EVENT, callback)
    window.removeEventListener('storage', onStorage)
  }
}

export function usePersonalExamTargets(): PersonalExamTarget[] {
  return useSyncExternalStore(subscribeTargets, readPersonalExamTargets, () => EMPTY_TARGETS)
}

function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const hex = '0123456789abcdef'
  const bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytes
    .map((b, i) => {
      const s = hex[(b >> 4) & 0xf] + hex[b & 0xf]
      return i === 4 || i === 6 || i === 8 || i === 10 ? '-' + s : s
    })
    .join('')
}

function formatServerNote(target: PersonalExamTarget): string {
  const milestoneText = target.milestones
    .map((m) => (m === 0 ? 'Exam morning' : `${m}d`))
    .join(', ')
  const lines = [`Daily goal: ${target.dailyGoal} Qs/day`, `Reminders: ${milestoneText}`]
  if (target.note?.trim()) lines.push(`Note: ${target.note.trim()}`)
  return lines.join('\n').slice(0, 2900)
}

function parseServerNote(note: string): { dailyGoal: number; milestones: number[]; userNote?: string } {
  let dailyGoal = DEFAULT_DAILY_GOAL
  let milestones: number[] = [...DEFAULT_MILESTONES]
  let userNote: string | undefined

  const goalMatch = note.match(/Daily goal:\s*(\d+)\s*Qs\/day/i)
  if (goalMatch) {
    const parsed = Number(goalMatch[1])
    if (Number.isFinite(parsed) && parsed > 0) dailyGoal = parsed
  }

  const remMatch = note.match(/Reminders:\s*([^\n]+)/i)
  if (remMatch) {
    const found: number[] = []
    for (const token of remMatch[1].split(',')) {
      const trimmed = token.trim().toLowerCase()
      if (trimmed.includes('morning') || trimmed.includes('exam day') || trimmed === '0d') {
        found.push(0)
      } else {
        const num = Number(trimmed.replace(/[^0-9]/g, ''))
        if (Number.isInteger(num) && num >= 0 && num <= 365) found.push(num)
      }
    }
    if (found.length) milestones = normalizeMilestones(found)
  }

  const noteMatch = note.match(/(?:^|\n)Note:\s*([\s\S]+)$/i)
  if (noteMatch && noteMatch[1].trim()) {
    userNote = noteMatch[1].trim()
  } else if (note.trim() && !goalMatch && !remMatch) {
    userNote = note.trim()
  }

  return { dailyGoal, milestones, userNote }
}

interface CalendarLayersResponse {
  registered: boolean
  entries: OwnedEntry[]
}

async function fetchOwnedExamTargetEntries(): Promise<OwnedEntry[]> {
  const start = todayIndiaIso()
  const end = addDaysIso(start, 30)
  const data = await calendarRead<CalendarLayersResponse>(
    '/me/calendar-layers?' + new URLSearchParams({ start, end }),
  )
  if (!data?.registered || !Array.isArray(data.entries)) return []
  return data.entries.filter((e) => e.kind === 'exam-target' && Boolean(e.collection_id))
}

export async function hydratePersonalExamTargetsFromServer(): Promise<PersonalExamTarget[]> {
  const local = readPersonalExamTargets()
  try {
    const identity = await accountContext()
    if (!identity.authenticated) return local
    const serverEntries = await fetchOwnedExamTargetEntries()
    if (!serverEntries.length) return local

    const mergedByExam = new Map<string, PersonalExamTarget>()
    for (const item of local) {
      mergedByExam.set(item.examId, item)
    }

    for (const entry of serverEntries) {
      const examId = entry.collection_id
      if (!examId || !ISO_DATE_RE.test(entry.date)) continue
      const parsed = parseServerNote(entry.note || '')
      const existing = mergedByExam.get(examId)
      if (existing) {
        mergedByExam.set(examId, {
          ...existing,
          examTitle: existing.examTitle || entry.title,
          examDate: existing.examDate || entry.date,
          serverId: entry.id,
          serverVersion: entry.version,
        })
      } else {
        mergedByExam.set(examId, {
          examId,
          examTitle: entry.title,
          examDate: entry.date,
          dailyGoal: parsed.dailyGoal,
          milestones: parsed.milestones,
          note: parsed.userNote,
          updatedAt: new Date().toISOString(),
          serverId: entry.id,
          serverVersion: entry.version,
        })
      }
    }

    const saved = writePersonalExamTargets(Array.from(mergedByExam.values()))
    syncAllNativeExamReminders()
    return saved
  } catch {
    return local
  }
}

function syncNativeReminderForTarget(target: PersonalExamTarget): number {
  if (!hasNativeReminders()) return 0
  if (target.milestones.length > 0) {
    const res = scheduleNativeExamReminders({
      examId: target.examId,
      examTitle: target.examTitle,
      examDate: target.examDate,
      route: `/exams/${encodeURIComponent(target.examId)}`,
      leadDays: target.milestones,
      hour: 9,
      minute: 0,
    })
    return res.ok ? res.scheduled : 0
  }
  cancelNativeExamReminders(target.examId)
  return 0
}

export function syncAllNativeExamReminders(): number {
  if (!hasNativeReminders()) return 0
  let totalScheduled = 0
  for (const target of readPersonalExamTargets()) {
    totalScheduled += syncNativeReminderForTarget(target)
  }
  return totalScheduled
}

export function savePersonalExamTargetLocal(
  input: Omit<PersonalExamTarget, 'updatedAt'> & { updatedAt?: string },
): PersonalExamTarget {
  const existingList = readPersonalExamTargets()
  const prev = existingList.find((t) => t.examId === input.examId)
  const next: PersonalExamTarget = {
    examId: input.examId.trim(),
    examTitle: input.examTitle.trim(),
    examDate: input.examDate.trim(),
    dailyGoal: Math.max(1, Math.round(input.dailyGoal || DEFAULT_DAILY_GOAL)),
    milestones: normalizeMilestones(input.milestones),
    note: input.note?.trim() ? input.note.trim().slice(0, 500) : undefined,
    updatedAt: input.updatedAt || new Date().toISOString(),
    serverId: input.serverId || prev?.serverId,
    serverVersion: input.serverVersion ?? prev?.serverVersion,
  }
  const rest = existingList.filter((t) => t.examId !== next.examId)
  writePersonalExamTargets([...rest, next])
  syncNativeReminderForTarget(next)
  return next
}

export function removePersonalExamTargetLocal(examId: string): PersonalExamTarget | null {
  const cleanId = examId.trim()
  if (cleanId && hasNativeReminders()) {
    cancelNativeExamReminders(cleanId)
  }
  const existingList = readPersonalExamTargets()
  const removed = existingList.find((t) => t.examId === examId) || null
  if (!removed) return null
  writePersonalExamTargets(existingList.filter((t) => t.examId !== examId))
  return removed
}

export async function savePersonalExamTarget(
  input: Omit<PersonalExamTarget, 'updatedAt'> & { updatedAt?: string },
  signedIn: boolean,
): Promise<PersonalExamTarget> {
  const saved = savePersonalExamTargetLocal(input)
  if (!signedIn) return saved

  const payloadFor = (expectedVersion: number) => ({
    expected_version: expectedVersion,
    date: saved.examDate,
    title: saved.examTitle.slice(0, 180),
    note: formatServerNote(saved),
    kind: 'exam-target' as const,
    recurrence: null,
    collection_id: saved.examId,
    desk_id: null,
  })

  try {
    let entryId = saved.serverId && UUID_RE.test(saved.serverId) ? saved.serverId : ''
    let expectedVersion = saved.serverVersion ?? 0

    if (!entryId) {
      const serverEntries = await fetchOwnedExamTargetEntries().catch(() => [] as OwnedEntry[])
      const match = serverEntries.find((e) => e.collection_id === saved.examId)
      if (match) {
        entryId = match.id
        expectedVersion = match.version
      } else {
        entryId = createUuid()
        expectedVersion = 0
      }
    }

    let remote: OwnedEntry
    try {
      remote = await reviewRequest<OwnedEntry>('/me/calendar/entries/' + entryId, payloadFor(expectedVersion))
    } catch {
      const serverEntries = await fetchOwnedExamTargetEntries().catch(() => [] as OwnedEntry[])
      const match = serverEntries.find((e) => e.collection_id === saved.examId)
      if (!match) throw new Error('Could not sync calendar target')
      remote = await reviewRequest<OwnedEntry>('/me/calendar/entries/' + match.id, payloadFor(match.version))
    }

    const synced = savePersonalExamTargetLocal({
      ...saved,
      serverId: remote.id,
      serverVersion: remote.version,
    })
    void calendarChange('reminders', { enabled: true }).catch(() => {})
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('ism-calendar-change'))
    }
    return synced
  } catch {
    // Offline or non-public exam collection: local countdown still works cleanly.
    return saved
  }
}

export async function removePersonalExamTarget(examId: string, signedIn: boolean): Promise<void> {
  const removed = removePersonalExamTargetLocal(examId)
  if (!signedIn) return

  try {
    let serverId = removed?.serverId
    let serverVersion = removed?.serverVersion
    if (!serverId || serverVersion === undefined) {
      const serverEntries = await fetchOwnedExamTargetEntries().catch(() => [] as OwnedEntry[])
      const match = serverEntries.find((e) => e.collection_id === examId)
      if (match) {
        serverId = match.id
        serverVersion = match.version
      }
    }
    if (!serverId || serverVersion === undefined) return
    await reviewRequest('/me/calendar/entries/' + serverId + '/delete', {
      expected_version: serverVersion,
    })
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('ism-calendar-change'))
    }
  } catch {
    /* non-blocking when offline */
  }
}
