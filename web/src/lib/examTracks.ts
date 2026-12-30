/**
 * Exam track (Non-Technical vs Technical) and Technical Branch scoping.
 *
 * Non-Technical aspirants default to a clean general-recruitment catalog
 * without Engineering, Medical, Veterinary, or Legal noise. Technical
 * aspirants can pick their branch (e.g. Civil) and optionally keep
 * Non-Technical exams visible while hiding unrelated technical branches
 * (e.g. Electrical, Mechanical, Nursing).
 */

export type ExamTrack = 'non-technical' | 'technical'

export type TechnicalBranchId =
  | 'civil'
  | 'electrical'
  | 'mechanical'
  | 'electronics'
  | 'computer-it'
  | 'architecture'
  | 'agriculture-allied'
  | 'medical-health'
  | 'veterinary'
  | 'geology-science'
  | 'law-stats'

export interface TechnicalBranch {
  id: TechnicalBranchId
  label: string
  shortLabel: string
}

export const TECHNICAL_BRANCHES: TechnicalBranch[] = [
  { id: 'civil', label: 'Civil & Town Planning', shortLabel: 'Civil' },
  { id: 'electrical', label: 'Electrical Engineering', shortLabel: 'Electrical' },
  { id: 'mechanical', label: 'Mechanical & Automobile', shortLabel: 'Mechanical' },
  { id: 'electronics', label: 'Electronics & Comm.', shortLabel: 'Electronics' },
  { id: 'computer-it', label: 'Computer Science & IT', shortLabel: 'CS & IT' },
  { id: 'architecture', label: 'Architecture', shortLabel: 'Architecture' },
  { id: 'agriculture-allied', label: 'Agriculture, Forest & Allied', shortLabel: 'Agri & Forest' },
  { id: 'medical-health', label: 'Medical, Nursing & Health', shortLabel: 'Medical & Health' },
  { id: 'veterinary', label: 'Veterinary Science', shortLabel: 'Veterinary' },
  { id: 'geology-science', label: 'Geology, Mining & Science', shortLabel: 'Geology & Science' },
  { id: 'law-stats', label: 'Law & Statistics', shortLabel: 'Law & Stats' },
]

const BRANCH_ID_SET = new Set<string>(TECHNICAL_BRANCHES.map((b) => b.id))

export function isTechnicalBranchId(value: string | null | undefined): value is TechnicalBranchId {
  return Boolean(value && BRANCH_ID_SET.has(value))
}

interface TechnicalExamEntry {
  branches: TechnicalBranchId[]
  multiBranch?: boolean
  sharedWithNonTechnical?: boolean
}

const TECHNICAL_EXAMS: Record<string, TechnicalExamEntry> = {
  // Multi-branch engineering & trade collections
  mes: {
    branches: ['civil', 'electrical', 'mechanical', 'electronics', 'computer-it', 'architecture'],
    multiBranch: true,
  },
  'junior-engineer': {
    branches: ['civil', 'electrical', 'mechanical', 'electronics', 'computer-it', 'agriculture-allied'],
    multiBranch: true,
  },
  'junior-engineer-departmental': {
    branches: ['civil', 'electrical', 'mechanical'],
    multiBranch: true,
  },
  'iti-instructor-2026': {
    branches: ['electrical', 'electronics', 'mechanical', 'computer-it'],
    multiBranch: true,
  },
  'non-gazetted-technical-shared': {
    branches: ['civil', 'electrical', 'mechanical', 'electronics', 'computer-it'],
  },

  // Civil & Town Planning
  'ae-civil-2016-contract-under-tra': { branches: ['civil'] },
  'assistant-director-town-planning': { branches: ['civil'] },
  'surveyor-under-land-revenue-sett': { branches: ['civil'] },

  // Mechanical & Automobile
  'motor-vehicle-inspector': { branches: ['mechanical'], multiBranch: true },

  // Computer Science & IT
  'computer-operator': { branches: ['computer-it'] },
  'programmer-under-phe-deptt-2018': { branches: ['computer-it'] },

  // Agriculture, Forest & Allied
  acf: { branches: ['agriculture-allied'], multiBranch: true },
  'mizoram-horticulture-service': { branches: ['agriculture-allied'] },
  'sr-horticulture-demonstrator-und': { branches: ['agriculture-allied'] },
  'sericulture-extension-officer-se': { branches: ['agriculture-allied'] },
  'fisheries-extension-officer-dec': { branches: ['agriculture-allied'] },
  'cdpo-seo-lde': { branches: ['agriculture-allied'], multiBranch: true, sharedWithNonTechnical: true },

  // Multi-stream Technical Gazetted (Electrical / Electronics / Law)
  'assistant-leso-april-2026': { branches: ['electrical', 'electronics', 'law-stats'], multiBranch: true },

  // Medical, Nursing & Health
  'mizoram-health-service': { branches: ['medical-health'] },
  'staff-nurse': { branches: ['medical-health'] },
  pharmacist: { branches: ['medical-health'] },
  'lab-technician': { branches: ['medical-health'] },
  'x-ray-technician': { branches: ['medical-health'] },
  'dialysis-technologist': { branches: ['medical-health'] },
  'radiotherapy-under-h-fw-april-20': { branches: ['medical-health'] },
  'medical-record-technician-un-mim': { branches: ['medical-health'] },
  'clinical-research-officer': { branches: ['medical-health'] },
  'lecturer-obstetric-obstetrical-n': { branches: ['medical-health'] },

  // Veterinary
  'jr-grade-of-mah-and-vety-science': { branches: ['veterinary'] },

  // Geology, Mining & Science
  'geologist-junior': { branches: ['geology-science'] },
  'assistant-controller-of-mines-ma': { branches: ['geology-science'] },
  'junior-scientific-officer-chemis': { branches: ['geology-science'] },
  'inspector-of-legal-metrology': { branches: ['geology-science'] },
  'high-school-teacher-science-math': { branches: ['geology-science'] },
  'assistant-professor-stage-i-geog': { branches: ['geology-science'] },

  // Law & Statistics
  'civil-judge-grade-iii-july-2017': { branches: ['law-stats'] },
  'assistant-public-prosecutor': { branches: ['law-stats'] },
  'jag-of-mizoram-legal-service-201': { branches: ['law-stats'] },
  'inspector-of-statistics-under-pl': { branches: ['law-stats'], multiBranch: true },
  'sub-inspector-of-statistic-janua': { branches: ['law-stats'] },
  'mpe-ss-2015': { branches: ['law-stats'] },
}

export interface ExamTrackInfo {
  track: ExamTrack
  branches: TechnicalBranchId[]
  multiBranch: boolean
  sharedWithNonTechnical: boolean
}

/** Explicit Non-Technical exams that must never be hijacked by keyword heuristics
 *  (e.g. "Mizoram Civil Services" must never match Civil Engineering). */
const NON_TECHNICAL_EXAMS = new Set<string>([
  'combined-prelims',
  'mcs-main',
  'mcs-departmental',
  'udc',
  'ldc',
  'assistant',
  'assistant-udc-combined',
  'combined-non-gazetted',
  'combined-gazetted',
  'group-b-gazetted',
  'group-b-non-gazetted',
  'cgsle',
  'cooperative-audit-officer',
  'aao-t-w-aaao-field-facilitator-2',
  'junior-accounts-officer',
  'circle-officer',
  'sub-inspector-police',
  'sub-inspector-fcs-ca',
  'si-receptionist-combined',
  'inspector-fcs-ca',
])

function inferTechnicalBranches(id: string, title: string): TechnicalBranchId[] {
  const s = `${id} ${title}`.toLowerCase()
  const out: TechnicalBranchId[] = []
  if (/\b(civil(?!\s+(?:service|services|judge|supplies))|town planning|surveyor|architect)\b/.test(s)) out.push('civil')
  if (/\b(electrical|electrician|wireman)\b/.test(s)) out.push('electrical')
  if (/\b(mechanical|motor vehicle|automobile)\b/.test(s)) out.push('mechanical')
  if (/\b(electronics|telecommunication)\b/.test(s)) out.push('electronics')
  if (/\b(programmer|computer operator|software|informatics)\b/.test(s)) out.push('computer-it')
  if (/\b(horticult|agricult|sericult|fisheries|forest|acf)\b/.test(s)) out.push('agriculture-allied')
  if (/\b(nurse|nursing|pharmacist|health service|gdmo|dental|radiotherapy|dialysis|x-ray|lab technician|medical record|clinical research)\b/.test(s)) {
    out.push('medical-health')
  }
  if (/\b(vety|veterinary)\b/.test(s)) out.push('veterinary')
  if (/\b(geologist|mines|mining|scientific officer|forensic|legal metrology)\b/.test(s)) out.push('geology-science')
  if (/\b(civil judge|public prosecutor|legal service|statistics|mpe&ss)\b/.test(s)) out.push('law-stats')
  return out
}

export function examTrackInfo(id: string, title = ''): ExamTrackInfo {
  if (NON_TECHNICAL_EXAMS.has(id)) {
    return {
      track: 'non-technical',
      branches: [],
      multiBranch: false,
      sharedWithNonTechnical: true,
    }
  }
  const explicit = TECHNICAL_EXAMS[id]
  if (explicit) {
    return {
      track: 'technical',
      branches: explicit.branches,
      multiBranch: Boolean(explicit.multiBranch),
      sharedWithNonTechnical: Boolean(explicit.sharedWithNonTechnical),
    }
  }
  const inferred = inferTechnicalBranches(id, title)
  if (inferred.length > 0) {
    return {
      track: 'technical',
      branches: inferred,
      multiBranch: inferred.length > 1,
      sharedWithNonTechnical: false,
    }
  }
  return {
    track: 'non-technical',
    branches: [],
    multiBranch: false,
    sharedWithNonTechnical: true,
  }
}

export function isTechnicalExam(id: string, title = ''): boolean {
  return examTrackInfo(id, title).track === 'technical'
}

export function examMatchesTrackView(
  id: string,
  title: string,
  opts: { track: ExamTrack; branch: TechnicalBranchId | 'all'; includeNonTechnical: boolean },
): boolean {
  const info = examTrackInfo(id, title)
  if (opts.track === 'non-technical') {
    return info.track === 'non-technical' || info.sharedWithNonTechnical
  }
  // Technical track:
  if (info.track === 'non-technical') {
    return opts.includeNonTechnical
  }
  if (opts.branch === 'all') return true
  return info.branches.includes(opts.branch)
}

export function examHrefWithBranch(
  baseHref: string,
  id: string,
  branch: TechnicalBranchId | 'all' | null | undefined,
): string {
  if (!branch || branch === 'all') return baseHref
  const info = examTrackInfo(id)
  if (!info.multiBranch || !info.branches.includes(branch)) return baseHref
  const sep = baseHref.includes('?') ? '&' : '?'
  return `${baseHref}${sep}branch=${encodeURIComponent(branch)}`
}

export function branchLabel(id: TechnicalBranchId): string {
  return TECHNICAL_BRANCHES.find((b) => b.id === id)?.shortLabel || id
}

/* ---------- Syllabus-first subject rail simplification ---------- */

const NON_TECH_CORE_SUBJECTS = new Set([
  'gk-gs',
  'general-studies',
  'general-knowledge',
  'english',
  'mathematics',
  'reasoning-and-aptitude',
  'computer-science',
  'mizo',
  'science',
])

export function partitionSubjectsForRail<T extends { id: string; questions: number }>(
  subjects: T[],
  opts: {
    collectionId: string
    selectedIds: string[]
    isTechnicalBranchActive?: boolean
  },
): { primary: T[]; other: T[] } {
  if (subjects.length <= 7) {
    return { primary: subjects, other: [] }
  }
  const total = subjects.reduce((sum, s) => sum + s.questions, 0) || 1
  const selected = new Set(opts.selectedIds)
  const useNonTechCore = !opts.isTechnicalBranchActive && !isTechnicalExam(opts.collectionId)

  const primary: T[] = []
  const other: T[] = []
  for (const s of subjects) {
    const share = s.questions / total
    const keepInPrimary =
      selected.has(s.id) ||
      (useNonTechCore
        ? NON_TECH_CORE_SUBJECTS.has(s.id) || (share >= 0.1 && s.questions >= 25)
        : share >= 0.04 && s.questions >= 15)
    if (keepInPrimary) primary.push(s)
    else other.push(s)
  }

  if (primary.length < 3) {
    return { primary: subjects.slice(0, 6), other: subjects.slice(6) }
  }
  return { primary, other }
}

export interface RailSubjectGroup<T extends { id: string; title: string; questions: number }> {
  id: string
  title: string
  questions: number
  /** Primary subject id followed by any compatible minor subjects folded into it. */
  memberIds: string[]
  /** Titles of compatible subjects folded into this syllabus row. */
  foldedTitles: string[]
  /** Original subject objects belonging to this group. */
  members: T[]
}

const SCIENCE_IN_GK_EXAMS = new Set([
  'udc',
  'assistant',
  'assistant-udc-combined',
  'combined-non-gazetted',
  'ldc',
  'group-b-non-gazetted',
  'aao-t-w-aaao-field-facilitator-2',
  'si-receptionist-combined',
  'sub-inspector-fcs-ca',
])

const COMPATIBLE_INTO_GK = new Set([
  'general-studies',
  'general-knowledge',
  'current-affairs',
  'public-health',
  'sociology',
  'law',
  'commerce',
  'geography',
  'history',
  'economics',
  'political-science',
  'education',
  'environmental-science',
  'public-administration',
  'philosophy',
  'psychology',
  'anthropology',
  'home-science',
])

function compatibleParentId(
  subjectId: string,
  presentIds: Set<string>,
  opts: { collectionId: string; isLde: boolean; isTechnical: boolean; share: number },
): string | null {
  // Never fold a dominant subject of an exam (e.g. Law on Civil Judge, Statistics on Inspector of Statistics).
  if (opts.share >= 0.15) return null

  if (subjectId === 'statistics') {
    if (presentIds.has('mathematics')) return 'mathematics'
    if (presentIds.has('reasoning-and-aptitude')) return 'reasoning-and-aptitude'
  }

  if (subjectId === 'mizoram-administration-and-law' && !opts.isLde) {
    if (presentIds.has('mizo')) return 'mizo'
    if (presentIds.has('gk-gs')) return 'gk-gs'
  }

  if (
    subjectId === 'science' &&
    !opts.isTechnical &&
    SCIENCE_IN_GK_EXAMS.has(opts.collectionId) &&
    presentIds.has('gk-gs')
  ) {
    return 'gk-gs'
  }

  if (!opts.isTechnical && COMPATIBLE_INTO_GK.has(subjectId) && presentIds.has('gk-gs')) {
    return 'gk-gs'
  }

  return null
}

/**
 * Fold compatible minor subjects directly into their parent syllabus subject
 * (so learners get 1-click access to all compatible questions without juggling
 * extra checkboxes), then partition any remaining unrelated minor subjects.
 */
export function buildRailSubjects<T extends { id: string; title: string; questions: number }>(
  subjects: T[],
  opts: {
    collectionId: string
    selectedIds: string[]
    isTechnicalBranchActive?: boolean
  },
): { primary: RailSubjectGroup<T>[]; other: RailSubjectGroup<T>[] } {
  const total = subjects.reduce((sum, s) => sum + s.questions, 0) || 1
  const presentIds = new Set(subjects.map((s) => s.id))
  const isLde = /\b(departmental|lde)\b/i.test(opts.collectionId.replace(/-/g, ' '))
  const isTechnical = Boolean(opts.isTechnicalBranchActive) || isTechnicalExam(opts.collectionId)

  const groupsById = new Map<string, RailSubjectGroup<T>>()
  const foldedChildren: { parentId: string; item: T }[] = []

  for (const s of subjects) {
    const share = s.questions / total
    const parentId = compatibleParentId(s.id, presentIds, {
      collectionId: opts.collectionId,
      isLde,
      isTechnical,
      share,
    })
    if (parentId && parentId !== s.id) {
      foldedChildren.push({ parentId, item: s })
    } else {
      groupsById.set(s.id, {
        id: s.id,
        title: s.title,
        questions: s.questions,
        memberIds: [s.id],
        foldedTitles: [],
        members: [s],
      })
    }
  }

  for (const { parentId, item } of foldedChildren) {
    const parent = groupsById.get(parentId)
    if (parent) {
      parent.questions += item.questions
      parent.memberIds.push(item.id)
      parent.foldedTitles.push(item.title)
      parent.members.push(item)
    } else {
      groupsById.set(item.id, {
        id: item.id,
        title: item.title,
        questions: item.questions,
        memberIds: [item.id],
        foldedTitles: [],
        members: [item],
      })
    }
  }

  const merged = Array.from(groupsById.values()).sort((a, b) => b.questions - a.questions)
  // Expand selectedIds check so selecting any folded child still keeps its parent primary.
  const expandedSelected = new Set(opts.selectedIds)
  for (const g of merged) {
    if (g.memberIds.some((id) => expandedSelected.has(id))) expandedSelected.add(g.id)
  }

  const { primary, other } = partitionSubjectsForRail(merged, {
    collectionId: opts.collectionId,
    selectedIds: Array.from(expandedSelected),
    isTechnicalBranchActive: opts.isTechnicalBranchActive,
  })
  return { primary, other }
}

/* ---------- Multi-branch ExamModule section helpers ---------- */

export interface BranchSectionOption {
  key: string
  path: string
  label: string
  shortLabel: string
  questions: number
  scorable: number
}

const SECTION_SHORT_LABELS: Record<string, string> = {
  civil: 'Civil',
  electrical: 'Electrical',
  mechanical: 'Mechanical',
  electronics: 'Electronics',
  'computer-it': 'CS & IT',
  'agriculture-allied': 'Agriculture',
  architecture: 'Architecture',
  geology: 'Geology',
  copa: 'COPA',
  electrician: 'Electrician',
  'electronics-mechanic': 'Electronics Mech.',
  wireman: 'Wireman',
  'baker-confectioner': 'Baker',
  carpenter: 'Carpenter',
  'workshop-calculation-science': 'Workshop Calc.',
  gdmo: 'GDMO',
  dental: 'Dental',
  ayush: 'AYUSH',
  anaesthesiology: 'Anaesthesiology',
  'general-surgery': 'Gen. Surgery',
  'obstetrics-gynae': 'Obs & Gynae',
  paediatrics: 'Paediatrics',
  'engineering-trades': 'Engineering & ITI',
  'medical-health': 'Health & Medical',
  departmental: 'Departmental & Allied',
  'home-science': 'Home Science',
  'social-work': 'Social Work',
  automobile: 'Automobile',
  law: 'Law',
  commerce: 'Commerce',
  economics: 'Economics',
  mathematics: 'Mathematics',
  statistics: 'Statistics',
  cdpo: 'CDPO',
  seo: 'Sericulture (SEO)',
}

export function extractTechnicalSections(
  sections: { path: string; title: string; questions: number; scorable: number }[],
): {
  commonPaths: string[]
  commonLabel: string
  branchOptions: BranchSectionOption[]
} {
  const commonSections = sections.filter((s) => s.path.startsWith('general/'))
  const techSections = sections.filter((s) => s.path.startsWith('technical/'))
  const branchOptions: BranchSectionOption[] = techSections.map((s) => {
    const key = s.path.slice('technical/'.length)
    return {
      key,
      path: s.path,
      label: s.title,
      shortLabel: SECTION_SHORT_LABELS[key] || s.title,
      questions: s.questions,
      scorable: s.scorable,
    }
  })
  const commonLabel =
    commonSections.length === 1
      ? commonSections[0].title
      : commonSections.length > 1
        ? 'Common papers (English & GK)'
        : 'Common papers'
  return {
    commonPaths: commonSections.map((s) => s.path),
    commonLabel,
    branchOptions,
  }
}

/** Resolve a `?branch=` slug (which may be a directory branch like `electrical`
 *  or a section key like `electrician`) to an actual branch option key in this module. */
export function resolveModuleBranchKey(
  rawBranch: string | null | undefined,
  options: BranchSectionOption[],
): string | null {
  if (!rawBranch || rawBranch === 'all') return null
  if (rawBranch === 'common') return 'common'
  const exact = options.find((o) => o.key === rawBranch)
  if (exact) return exact.key
  // Map broad directory branch to ITI trade keys or Group B umbrella branches
  const aliases: Record<string, string[]> = {
    civil: ['engineering-trades'],
    electrical: ['electrician', 'wireman', 'engineering-trades'],
    electronics: ['electronics-mechanic', 'engineering-trades'],
    'computer-it': ['copa', 'engineering-trades'],
    mechanical: ['workshop-calculation-science', 'carpenter', 'engineering-trades'],
    'law-stats': ['departmental', 'law', 'statistics'],
    'geology-science': ['departmental'],
  }
  const alts = aliases[rawBranch] || []
  const matched = options.find((o) => alts.includes(o.key))
  return matched ? matched.key : null
}

/* ---------- Persisted learner track preference ---------- */

const TRACK_PREF_KEY = 'finna_exam_track_pref_v2'

export interface TrackPref {
  track: ExamTrack
  branch: TechnicalBranchId | 'all'
  includeNonTechnical: boolean
}

const DEFAULT_PREF: TrackPref = {
  track: 'non-technical',
  branch: 'all',
  includeNonTechnical: false,
}

export function readTrackPref(): TrackPref {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PREF }
    const raw = localStorage.getItem(TRACK_PREF_KEY)
    if (!raw) return { ...DEFAULT_PREF }
    const parsed = JSON.parse(raw) as Partial<TrackPref>
    return {
      track: parsed.track === 'technical' ? 'technical' : 'non-technical',
      branch: isTechnicalBranchId(parsed.branch) ? parsed.branch : 'all',
      includeNonTechnical: typeof parsed.includeNonTechnical === 'boolean' ? parsed.includeNonTechnical : false,
    }
  } catch {
    return { ...DEFAULT_PREF }
  }
}

export function writeTrackPref(patch: Partial<TrackPref>): TrackPref {
  const next = { ...readTrackPref(), ...patch }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TRACK_PREF_KEY, JSON.stringify(next))
    }
  } catch {
    /* private browsing */
  }
  return next
}
