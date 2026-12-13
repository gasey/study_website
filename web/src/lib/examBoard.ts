import { useSyncExternalStore } from 'react'
import type { Collection } from './api'
import { EXAM_CATEGORIES, FLAGSHIP_EXAM_IDS, examCategory, examPresentation, type ExamCategoryId } from './examPresentation'
import { HIDDEN_WRAPPER_EXAMS } from './examModule'

/** Exam boards for the simplified Home and the header's Exams panel
 *  (design_handoff_finna_redesign, "Finna Home Simplified").
 *
 *  Only MPSC has real collections today. Collections carry no `board` field
 *  yet (handoff open item 1), so every exam is MPSC and the SSC / UPSC tabs
 *  render as "soon" until real exam collections exist for them. Never fill
 *  them with the prototype's sample exam lists. */

export type BoardId = 'mpsc' | 'ssc' | 'upsc' | 'more'

export interface Board {
  id: BoardId
  label: string
  sub: string
  tag: string
  hint: string
}

export const BOARDS: readonly Board[] = [
  { id: 'mpsc', label: 'MPSC', sub: 'Mizoram', tag: 'MPSC Study', hint: 'Search an exam, e.g. UDC, MES, Staff Nurse' },
  { id: 'ssc', label: 'SSC', sub: 'Central staff', tag: 'SSC Study', hint: 'Search an exam, e.g. CGL, CHSL, MTS' },
  { id: 'upsc', label: 'UPSC', sub: 'Union services', tag: 'UPSC Study', hint: 'Search an exam, e.g. CSE, NDA, CDS' },
  { id: 'more', label: 'More', sub: 'State PSCs, banking', tag: 'Finna Study', hint: 'Search an exam' },
]

const BOARD_KEY = 'finna_board_v1'
const BOARD_EVENT = 'finna-board-change'

function readBoard(): BoardId {
  try {
    const raw = localStorage.getItem(BOARD_KEY)
    return raw === 'ssc' || raw === 'upsc' ? raw : 'mpsc'
  } catch {
    return 'mpsc'
  }
}

function subscribeBoard(cb: () => void) {
  window.addEventListener(BOARD_EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(BOARD_EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

export function useBoard(): BoardId {
  return useSyncExternalStore(subscribeBoard, readBoard, () => 'mpsc' as BoardId)
}

export function chooseBoard(id: BoardId) {
  try {
    localStorage.setItem(BOARD_KEY, id)
  } catch {
    /* The board still applies for this page view. */
  }
  window.dispatchEvent(new Event(BOARD_EVENT))
}

export function boardById(id: BoardId): Board {
  return BOARDS.find((b) => b.id === id) || BOARDS[0]
}

/** The board an exam collection belongs to. All current collections are MPSC. */
export function boardOfExam(exam: Collection): BoardId {
  const board = (exam as Collection & { board?: string }).board
  return board === 'ssc' || board === 'upsc' ? board : 'mpsc'
}

/** A board is selectable only when it has at least one real exam. */
export function boardsWithExams(exams: Collection[]): Set<BoardId> {
  const out = new Set<BoardId>(['mpsc'])
  for (const e of exams) out.add(boardOfExam(e))
  return out
}

/** MPSC category order from the handoff; the remaining real categories follow. */
const CATEGORY_ORDER: ExamCategoryId[] = [
  'clerical',
  'civil-services',
  'group-b',
  'engineering-tech',
  'medical-health',
  'police-excise',
  'education',
  'finance-law',
  'departmental-lde',
  'other',
]

const CATEGORY_LABEL: Partial<Record<ExamCategoryId, string>> = {
  'police-excise': 'Police, Excise & Transport',
}

export function categoryLabel(id: ExamCategoryId): string {
  return CATEGORY_LABEL[id] || EXAM_CATEGORIES.find((c) => c.id === id)?.label || 'Other'
}

/** 6-slot stamp palette (--subj-0 … --subj-5). Explicit slots follow the handoff. */
const STAMP_SLOT: Record<string, number> = {
  udc: 0,
  ldc: 1,
  assistant: 5,
  'combined-prelims': 1,
  'mcs-main': 1,
  acf: 3,
  'group-b-gazetted': 5,
  'group-b-non-gazetted': 0,
  mes: 2,
  'junior-engineer': 2,
  'iti-instructor-2026': 2,
  'staff-nurse': 0,
  'motor-vehicle-inspector': 4,
}
const TONE_SLOT: Record<string, number> = { teal: 0, blue: 1, indigo: 1, cobalt: 1, amber: 2, green: 3, emerald: 3, rose: 4, violet: 5 }

export interface ExamCard {
  exam: Collection
  short: string
  slot: number
  category: ExamCategoryId
}

export function examCard(exam: Collection): ExamCard {
  const p = examPresentation(exam.id, exam.title)
  return {
    exam,
    short: p.short,
    slot: STAMP_SLOT[exam.id] ?? TONE_SLOT[p.tone] ?? 1,
    category: examCategory(exam.id, exam.title),
  }
}

export function examMatches(card: ExamCard, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return `${card.exam.title} ${card.short} ${categoryLabel(card.category)} ${card.exam.id}`.toLowerCase().includes(q)
}

function flagshipRank(id: string): number {
  const i = (FLAGSHIP_EXAM_IDS as readonly string[]).indexOf(id)
  return i < 0 ? 99 : i
}

export function groupExamCards(cards: ExamCard[], includeWrappers = false): { id: ExamCategoryId; label: string; cards: ExamCard[] }[] {
  const visible = includeWrappers ? cards : cards.filter((c) => !HIDDEN_WRAPPER_EXAMS.has(c.exam.id))
  return CATEGORY_ORDER.map((id) => ({
    id,
    label: categoryLabel(id),
    cards: visible
      .filter((c) => c.category === id)
      .sort((a, b) => flagshipRank(a.exam.id) - flagshipRank(b.exam.id) || a.exam.title.localeCompare(b.exam.title)),
  })).filter((g) => g.cards.length > 0)
}

export function examHref(exam: Collection): string {
  return '/exams/' + exam.id
}
