/**
 * Exam-constrained syllabus tagging palettes for non-technical MPSC editors.
 *
 * Design:
 * - MPSC exams with a structured official syllabus (MCS Prelims, UDC/Assistant,
 *   LDC) constrain classification to their exact official syllabus units so
 *   editors never wade through 44 technical/medical/engineering subjects or
 *   accidentally assign non-existent areas (e.g. Computer Knowledge on MCS
 *   Prelims, or Calculus / Data Structures on UDC/LDC).
 * - Non-MPSC exams (future SSC, UPSC, etc.) and unconfigured exams return null
 *   and cleanly fall back to the broader review taxonomy.
 */

export interface SyllabusSubtopicChoice {
  subjectId: string
  topicId: string
  label: string
}

export interface SyllabusTagChoice {
  id: string
  label: string
  shortLabel: string
  paper: 'I' | 'II'
  /** Exact active review_taxonomy subject id written on save. */
  subjectId: string
  /** Exact active review_taxonomy topic id written on save ('' for whole-subject). */
  topicId: string
  /** Optional relevant sub-topics belonging ONLY to this syllabus unit. */
  subtopics?: SyllabusSubtopicChoice[]
}

export interface ExamSyllabusPalette {
  examLabel: string
  choices: SyllabusTagChoice[]
}

const MCS_PRELIMS_CHOICES: SyllabusTagChoice[] = [
  // Paper I — General Studies (8 official units; no Computer Science)
  {
    id: 'prelims-current',
    label: 'Current Events',
    shortLabel: 'Current Events',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: 'general-studies/current-affairs',
    subtopics: [
      { subjectId: 'general-studies', topicId: 'general-studies/current-affairs', label: 'Current Affairs' },
      { subjectId: 'general-knowledge', topicId: 'general-knowledge/sports', label: 'Sports & Awards' },
      { subjectId: 'general-knowledge', topicId: 'general-knowledge/science-in-the-news', label: 'Science in the News' },
    ],
  },
  {
    id: 'prelims-history',
    label: 'History & National Movement',
    shortLabel: 'History',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: 'general-studies/indian-history',
    subtopics: [
      { subjectId: 'general-studies', topicId: 'general-studies/indian-history', label: 'Indian History & National Movement' },
      { subjectId: 'general-knowledge', topicId: 'general-knowledge/art-and-culture', label: 'Art & Culture' },
      { subjectId: 'general-studies', topicId: 'general-studies/world-history', label: 'World History' },
    ],
  },
  {
    id: 'prelims-geography',
    label: 'Indian & World Geography',
    shortLabel: 'Geography',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: 'general-studies/geography',
  },
  {
    id: 'prelims-polity',
    label: 'Indian Polity & Governance',
    shortLabel: 'Polity',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: 'general-studies/indian-polity',
  },
  {
    id: 'prelims-economy',
    label: 'Economic & Social Development',
    shortLabel: 'Economy',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: 'general-studies/indian-economy',
  },
  {
    id: 'prelims-environment',
    label: 'Environment & Climate',
    shortLabel: 'Environment',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: 'general-studies/environment',
  },
  {
    id: 'prelims-science',
    label: 'General Science',
    shortLabel: 'General Science',
    paper: 'I',
    subjectId: 'science',
    topicId: '',
    subtopics: [
      { subjectId: 'science', topicId: 'science/physics', label: 'Physics' },
      { subjectId: 'science', topicId: 'science/chemistry', label: 'Chemistry' },
      { subjectId: 'science', topicId: 'science/biology', label: 'Biology' },
    ],
  },
  {
    id: 'prelims-mizo',
    label: 'Mizo Society, Culture & Heritage',
    shortLabel: 'Mizo Society',
    paper: 'I',
    subjectId: 'mizo',
    topicId: 'mizo/society-and-culture',
    subtopics: [
      { subjectId: 'mizo', topicId: 'mizo/society-and-culture', label: 'Mizo Society, Culture & Heritage' },
      { subjectId: 'mizo', topicId: 'mizo/history', label: 'History of Mizoram' },
      { subjectId: 'mizo', topicId: 'mizo/geography-and-economy', label: 'Mizoram Geography, Economy & Polity' },
      { subjectId: 'mizo', topicId: 'mizo/literature', label: 'Mizo Literature & Folk Songs' },
    ],
  },

  // Paper II — Aptitude Tests (6 official units)
  {
    id: 'prelims-english',
    label: 'English Comprehension',
    shortLabel: 'English Comp.',
    paper: 'II',
    subjectId: 'english',
    topicId: 'english/comprehension',
    subtopics: [
      { subjectId: 'english', topicId: 'english/comprehension', label: 'Comprehension' },
      { subjectId: 'english', topicId: 'english/vocabulary', label: 'Vocabulary' },
      { subjectId: 'english', topicId: 'english/grammar', label: 'Grammar' },
      { subjectId: 'english', topicId: 'english/sentence-correction', label: 'Sentence Correction' },
    ],
  },
  {
    id: 'prelims-interpersonal',
    label: 'Interpersonal & Communication',
    shortLabel: 'Interpersonal',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude/interpersonal-and-communication',
  },
  {
    id: 'prelims-reasoning',
    label: 'Logical Reasoning',
    shortLabel: 'Logical Reasoning',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude/verbal-reasoning',
    subtopics: [
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/verbal-reasoning', label: 'Verbal & Analytical Reasoning' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/non-verbal-reasoning', label: 'Non-verbal Reasoning' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/series', label: 'Series & Patterns' },
    ],
  },
  {
    id: 'prelims-decision',
    label: 'Decision Making & Problem Solving',
    shortLabel: 'Decision Making',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude/decision-making-and-problem-solving',
  },
  {
    id: 'prelims-mental',
    label: 'General Mental Ability',
    shortLabel: 'Mental Ability',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude/numerical-ability',
    subtopics: [
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/numerical-ability', label: 'Numerical Ability' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/series', label: 'Series & Patterns' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/non-verbal-reasoning', label: 'Visual / Non-verbal' },
    ],
  },
  {
    id: 'prelims-numeracy',
    label: 'Basic Numeracy & Data Interp.',
    shortLabel: 'Numeracy & DI',
    paper: 'II',
    subjectId: 'mathematics',
    topicId: 'mathematics/arithmetic',
    subtopics: [
      { subjectId: 'mathematics', topicId: 'mathematics/arithmetic', label: 'Basic Numeracy / Arithmetic' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/data-interpretation', label: 'Data Interpretation (Charts & Tables)' },
      { subjectId: 'mathematics', topicId: 'mathematics/algebra', label: 'Algebra' },
      { subjectId: 'mathematics', topicId: 'mathematics/geometry', label: 'Geometry' },
      { subjectId: 'mathematics', topicId: 'mathematics/mensuration', label: 'Mensuration' },
    ],
  },
]

const CLERICAL_CHOICES: SyllabusTagChoice[] = [
  // Paper I — GK, Mizo, English
  {
    id: 'clerical-gk',
    label: 'General Knowledge',
    shortLabel: 'General Knowledge',
    paper: 'I',
    subjectId: 'general-studies',
    topicId: '',
    subtopics: [
      { subjectId: 'general-studies', topicId: 'general-studies/current-affairs', label: 'Current Affairs' },
      { subjectId: 'general-studies', topicId: 'general-studies/indian-history', label: 'Indian History' },
      { subjectId: 'general-studies', topicId: 'general-studies/geography', label: 'Geography' },
      { subjectId: 'general-studies', topicId: 'general-studies/indian-polity', label: 'Polity & Constitution' },
      { subjectId: 'general-studies', topicId: 'general-studies/indian-economy', label: 'Economy' },
      { subjectId: 'general-studies', topicId: 'general-studies/environment', label: 'Environment' },
      { subjectId: 'general-knowledge', topicId: 'general-knowledge/static-gk', label: 'Static GK' },
      { subjectId: 'general-knowledge', topicId: 'general-knowledge/art-and-culture', label: 'Art & Culture' },
      { subjectId: 'general-knowledge', topicId: 'general-knowledge/sports', label: 'Sports' },
      { subjectId: 'science', topicId: 'science/physics', label: 'Everyday Science — Physics' },
      { subjectId: 'science', topicId: 'science/chemistry', label: 'Everyday Science — Chemistry' },
      { subjectId: 'science', topicId: 'science/biology', label: 'Everyday Science — Biology' },
    ],
  },
  {
    id: 'clerical-mizo',
    label: 'Mizo History, Society & Culture',
    shortLabel: 'Mizo Society',
    paper: 'I',
    subjectId: 'mizo',
    topicId: 'mizo/society-and-culture',
    subtopics: [
      { subjectId: 'mizo', topicId: 'mizo/society-and-culture', label: 'Mizo Society, Culture & Heritage' },
      { subjectId: 'mizo', topicId: 'mizo/history', label: 'History of Mizoram' },
      { subjectId: 'mizo', topicId: 'mizo/geography-and-economy', label: 'Mizoram Geography, Economy & Polity' },
      { subjectId: 'mizo', topicId: 'mizo/literature', label: 'Mizo Literature & Folk Songs' },
      { subjectId: 'mizo', topicId: 'mizo/grammar', label: 'Mizo Language, Grammar & Idioms' },
    ],
  },
  {
    id: 'clerical-english',
    label: 'General English',
    shortLabel: 'General English',
    paper: 'I',
    subjectId: 'english',
    topicId: '',
    subtopics: [
      { subjectId: 'english', topicId: 'english/grammar', label: 'Grammar' },
      { subjectId: 'english', topicId: 'english/vocabulary', label: 'Vocabulary & Idioms' },
      { subjectId: 'english', topicId: 'english/sentence-correction', label: 'Sentence Correction' },
      { subjectId: 'english', topicId: 'english/comprehension', label: 'Comprehension' },
      { subjectId: 'english', topicId: 'english/writing', label: 'Written English (Essay / Précis)' },
    ],
  },

  // Paper II — Basic Computer Knowledge, Simple Arithmetic, Reasoning
  {
    id: 'clerical-computer',
    label: 'Basic Computer Knowledge',
    shortLabel: 'Computer Knowledge',
    paper: 'II',
    subjectId: 'computer-science',
    topicId: 'computer-science/office-applications',
    subtopics: [
      { subjectId: 'computer-science', topicId: 'computer-science/office-applications', label: 'MS Word, Excel & PowerPoint' },
      { subjectId: 'computer-science', topicId: 'computer-science/computer-systems-and-architecture', label: 'Computer Fundamentals & Hardware' },
      { subjectId: 'computer-science', topicId: 'computer-science/operating-systems', label: 'Operating Systems (Windows)' },
      { subjectId: 'computer-science', topicId: 'computer-science/networking', label: 'Internet & Networking' },
      { subjectId: 'computer-science', topicId: 'computer-science/databases', label: 'Databases (MS Access)' },
    ],
  },
  {
    id: 'clerical-arithmetic',
    label: 'Simple Arithmetic',
    shortLabel: 'Simple Arithmetic',
    paper: 'II',
    subjectId: 'mathematics',
    topicId: 'mathematics/arithmetic',
    subtopics: [
      { subjectId: 'mathematics', topicId: 'mathematics/arithmetic', label: 'Arithmetic (Percentage, Ratio, Profit & Loss, Time)' },
      { subjectId: 'mathematics', topicId: 'mathematics/algebra', label: 'Basic Algebra' },
      { subjectId: 'mathematics', topicId: 'mathematics/mensuration', label: 'Mensuration (Area & Volume)' },
      { subjectId: 'mathematics', topicId: 'mathematics/geometry', label: 'Basic Geometry' },
    ],
  },
  {
    id: 'clerical-reasoning',
    label: 'Reasoning & Mental Ability',
    shortLabel: 'Reasoning',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude/verbal-reasoning',
    subtopics: [
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/verbal-reasoning', label: 'Verbal Reasoning' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/non-verbal-reasoning', label: 'Non-verbal Reasoning' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/series', label: 'Number & Letter Series' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/numerical-ability', label: 'Mental Ability' },
      { subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/data-interpretation', label: 'Data Interpretation' },
    ],
  },
]

const UDC_COLLECTIONS = new Set([
  'udc',
  'assistant',
  'assistant-udc-combined',
  'combined-non-gazetted',
])

export function syllabusTagPalette(collectionId?: string | null): ExamSyllabusPalette | null {
  const id = (collectionId || '').trim().toLowerCase()
  if (!id) return null
  if (id === 'combined-prelims') {
    return { examLabel: 'MCS Prelims syllabus', choices: MCS_PRELIMS_CHOICES }
  }
  if (UDC_COLLECTIONS.has(id)) {
    return { examLabel: 'UDC / Assistant syllabus', choices: CLERICAL_CHOICES }
  }
  if (id === 'ldc') {
    return { examLabel: 'LDC syllabus', choices: CLERICAL_CHOICES }
  }
  return null
}

/** Detect whether a paper ID or title is Paper I or Paper II so matching units show first. */
export function detectPaperNumber(paperIdOrTitle?: string | null): 'I' | 'II' | null {
  const text = (paperIdOrTitle || '').trim()
  if (!text) return null
  if (/\bpaper[\s_-]*(ii|2)\b/i.test(text) || /\bp[\s_-]*2\b/i.test(text)) return 'II'
  if (/\bpaper[\s_-]*(i|1)\b/i.test(text) || /\bp[\s_-]*1\b/i.test(text)) return 'I'
  return null
}

/** Match an existing (subjectId, topicId) classification back to its syllabus pill. */
export function matchSyllabusChoice(
  palette: ExamSyllabusPalette | null,
  subjectId?: string | null,
  topicId?: string | null,
): SyllabusTagChoice | null {
  if (!palette) return null
  const sid = (subjectId || '').trim()
  const tid = (topicId || '').trim()
  if (!sid && !tid) return null

  // 1. Exact topic match on primary choice
  if (tid) {
    const exactPrimary = palette.choices.find((c) => c.topicId === tid)
    if (exactPrimary) return exactPrimary
    // 2. Exact match inside any choice's subtopics
    const viaSubtopic = palette.choices.find((c) => c.subtopics?.some((st) => st.topicId === tid))
    if (viaSubtopic) return viaSubtopic
  }

  // 3. Subject match (prefer whole-subject choice first, then subtopic subject, then any choice)
  if (sid) {
    const wholeSubject = palette.choices.find((c) => c.subjectId === sid && !c.topicId)
    if (wholeSubject) return wholeSubject
    const viaSubSubject = palette.choices.find((c) => c.subtopics?.some((st) => st.subjectId === sid))
    if (viaSubSubject) return viaSubSubject
    const anySubject = palette.choices.find((c) => c.subjectId === sid)
    if (anySubject) return anySubject
  }

  return null
}
