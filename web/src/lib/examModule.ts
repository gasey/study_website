import type { CollectionDetail, CollectionPaper, ExamStudyTopics } from './api'

/** Per-exam configuration for the exam module (design_handoff_finna_redesign →
 *  "Finna Exam Module v2"). Only UDC / Assistant (2026 combined syllabus) and
 *  MCS Prelims carry hand-written facts; they come from UdcSubjects.tsx (checked
 *  against the official 2026 syllabus) and PrelimsCommandHub.tsx. Every other
 *  exam gets facts derived from its real collection data. */

export type ExamTab = 'overview' | 'syllabus' | 'papers' | 'practice' | 'mocks'

export const EXAM_TABS: { id: ExamTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'syllabus', label: 'Syllabus' },
  { id: 'papers', label: 'Past papers' },
  { id: 'practice', label: 'Practice' },
  { id: 'mocks', label: 'Mock tests' },
]

/** `?view=` keeps the old page's links working (`topics`, `browse`, `progress`). */
export function tabFromView(view: string | null): ExamTab {
  if (view === 'syllabus' || view === 'topics') return 'syllabus'
  if (view === 'papers') return 'papers'
  if (view === 'practice' || view === 'browse') return 'practice'
  if (view === 'mocks') return 'mocks'
  return 'overview'
}

export interface Fact { v: string; l: string }
export interface PaperCardCfg { kicker: string; h: string; text: string; paper: 'I' | 'II'; gate?: boolean }
export interface SyllabusSection {
  code: string
  name: string
  detail: string
  /** Concise official MPSC syllabus coverage note shown above past-paper topic counts. */
  syllabusSummary?: string
  paper: 'I' | 'II'
  /** study-topics subject id; absent for written sections (not practisable). */
  subjectId?: string
  /** Topic titles for sections that are not in the topic map (written work). */
  staticTopics?: string[]
  marks?: number
}
export interface OfficialSyllabusLink {
  label: string
  pdfUrl: string
  noticeUrl?: string
  checkedOn?: string
}
export interface ExamConfig {
  facts: Fact[]
  paperCards: PaperCardCfg[]
  sections?: SyllabusSection[]
  mockIntro: string
  marking?: { right: number; wrong: number }
  gate?: { paper: 'II'; pct: number; of: number }
  syllabusNote?: string
  officialSyllabus?: OfficialSyllabusLink
  currentPatternFromYear?: number
}

const UDC_SECTIONS: SyllabusSection[] = [
  {
    code: 'I·GK',
    name: 'General Knowledge',
    detail: '50 MCQs · 100 marks',
    syllabusSummary: 'Official syllabus: General awareness, current events, Indian history, culture, geography, economy, polity, everyday science & Mizoram awareness. Topic counts below reflect tagged past papers.',
    paper: 'I',
    subjectId: 'gk-gs',
    marks: 100,
  },
  {
    code: 'I·EN',
    name: 'General English',
    detail: '25 MCQs · 50 marks',
    syllabusSummary: 'Official syllabus: Grammar, vocabulary, usage, synonyms & antonyms, idioms & phrases, and sentence structure.',
    paper: 'I',
    subjectId: 'english',
    marks: 50,
  },
  {
    code: 'I·WR',
    name: 'Written English',
    detail: 'Précis 10 · essay 20 · comprehension 20',
    syllabusSummary: 'Official syllabus: Descriptive paper testing précis writing (10), essay writing (20), and comprehension (20).',
    paper: 'I',
    staticTopics: ['Précis', 'Essay', 'Comprehension'],
    marks: 50,
  },
  {
    code: 'II·CS',
    name: 'Basic Computer Knowledge',
    detail: '35 MCQs · 70 marks',
    syllabusSummary: 'Official syllabus: Computer fundamentals, operating systems, MS Word, Excel, PowerPoint, internet basics & keyboard shortcuts.',
    paper: 'II',
    subjectId: 'computer-science',
    marks: 70,
  },
  {
    code: 'II·AR',
    name: 'Simple Arithmetic',
    detail: '30 MCQs · 60 marks',
    syllabusSummary: 'Official syllabus: Number system, simplification, percentage, ratio & proportion, average, profit & loss, interest, time & work, speed & distance.',
    paper: 'II',
    subjectId: 'mathematics',
    marks: 60,
  },
  {
    code: 'II·RE',
    name: 'General Intelligence & Reasoning',
    detail: '35 MCQs · 70 marks',
    syllabusSummary: 'Official syllabus: Verbal & non-verbal reasoning, analogies, series, coding-decoding, blood relations, puzzles & syllogism.',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    marks: 70,
  },
]

const UDC_CONFIG: ExamConfig = {
  facts: [
    { v: '2 papers', l: 'Paper I and Paper II' },
    { v: '3 hours', l: 'for each paper' },
    { v: '400 marks', l: '350 objective, 50 written' },
    { v: '+2 / −⅔', l: 'per MCQ; blanks score 0' },
  ],
  paperCards: [
    { kicker: 'Paper I', h: 'General Knowledge and English', text: '50 GK and 25 English MCQs, plus written English: précis, essay and comprehension.', paper: 'I' },
    { kicker: 'Paper II', h: 'Computer, Arithmetic, Reasoning', text: '35 computer, 30 arithmetic and 35 reasoning MCQs.', paper: 'II' },
  ],
  sections: UDC_SECTIONS,
  mockIntro: 'Timed and scored like the real exam: +2 for a right answer, −⅔ for a wrong one, 0 for a blank.',
  marking: { right: 2, wrong: 2 / 3 },
  syllabusNote: '2026 combined Assistant / UDC syllabus (plus Mizo Language Proficiency where applicable). Earlier papers remain included for shared-subject practice.',
  officialSyllabus: {
    label: 'Official 2026 Assistant / UDC Syllabus (PDF)',
    pdfUrl: '/syllabi/udc-assistant-2026.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/post/advertisement-no13-of-2026-27-assistant-udccombined',
    checkedOn: 'Dec 2026',
  },
  currentPatternFromYear: 2026,
}

const PRELIMS_CONFIG: ExamConfig = {
  facts: [
    { v: '2 hours', l: 'for each paper' },
    { v: '200 + 200', l: 'marks; only Paper I counts for rank' },
    { v: '66 / 200', l: 'needed in Paper II to qualify' },
    { v: '−⅓', l: "of a question's marks for a wrong answer" },
  ],
  paperCards: [
    { kicker: 'Paper I · General Studies', h: 'Decides your rank', text: '100 questions in 2 hours, 200 marks. Every mark here counts toward the merit list.', paper: 'I' },
    { kicker: 'Paper II · Aptitude (CSAT)', h: 'Pass mark only: 66 of 200', text: '80 questions in 2 hours. Score 33% to qualify; it does not add to your rank.', paper: 'II', gate: true },
  ],
  sections: [
    { code: 'I·GS', name: 'General Studies', detail: 'History, polity, geography, economy, current affairs', paper: 'I', subjectId: 'gk-gs' },
    { code: 'I·SC', name: 'Science', detail: 'Physics, chemistry, biology', paper: 'I', subjectId: 'science' },
    { code: 'II·RE', name: 'Reasoning & aptitude', detail: 'Verbal, non-verbal, data interpretation, series', paper: 'II', subjectId: 'reasoning-and-aptitude' },
    { code: 'II·EN', name: 'English & comprehension', detail: 'Passages and vocabulary', paper: 'II', subjectId: 'english' },
    { code: 'II·NU', name: 'Basic numeracy', detail: 'Class X arithmetic', paper: 'II', subjectId: 'mathematics' },
  ],
  mockIntro: "Timed and scored like the real exam: a wrong answer loses a third of the question's marks; blanks score 0. Paper II also shows whether you clear the 66/200 pass mark.",
  gate: { paper: 'II', pct: 0.33, of: 200 },
  syllabusNote: 'Current MPSC Combined Competitive Prelims pattern (GS Paper I + qualifying CSAT Paper II). Earlier Prelims papers remain included for practice.',
  currentPatternFromYear: 2023,
}

const LDC_CONFIG: ExamConfig = {
  facts: [
    { v: 'Written', l: 'English, GK, Arithmetic & Computer' },
    { v: '30 WPM', l: 'Qualifying computer typing & skill test' },
    { v: 'Mizo', l: 'Qualifying language test where applicable' },
    { v: '−⅓', l: 'Negative marking on MPSC objective MCQs' },
  ],
  paperCards: [
    { kicker: 'Paper I', h: 'General Knowledge & English', text: 'General Knowledge, Mizoram awareness, English grammar, vocabulary and comprehension.', paper: 'I' },
    { kicker: 'Paper II', h: 'Computer Knowledge & Arithmetic', text: 'Basic Computer Knowledge (MS Office & fundamentals) and Simple Arithmetic.', paper: 'II' },
  ],
  sections: [
    { code: 'I·GK', name: 'General Knowledge', detail: 'Mizoram GK, polity, history, everyday science & current affairs', paper: 'I', subjectId: 'gk-gs' },
    { code: 'I·EN', name: 'General English', detail: 'Grammar, vocabulary, comprehension & usage', paper: 'I', subjectId: 'english' },
    { code: 'II·CS', name: 'Basic Computer Knowledge', detail: 'MS Word, Excel, PowerPoint, shortcuts & basics', paper: 'II', subjectId: 'computer-science' },
    { code: 'II·AR', name: 'Simple Arithmetic', detail: 'Percentages, ratio, profit & loss, time & work', paper: 'II', subjectId: 'mathematics' },
    { code: 'SK·TY', name: 'Typing & Skill Test', detail: 'Qualifying computer typing (30 WPM) & Mizo proficiency', paper: 'II', staticTopics: ['Computer Typing (30 WPM)', 'MS Office Practical', 'Mizo Language Proficiency'] },
  ],
  mockIntro: 'Timed practice with past LDC objective MCQs. Each paper keeps the marking rule printed on it.',
  syllabusNote: 'Exact paper split and marks can vary by LDC recruitment notice; check the active MPSC advertisement alongside these shared subjects.',
}

const GROUP_B_NG_CONFIG: ExamConfig = {
  facts: [
    { v: 'Umbrella', l: 'Covers multiple Non-Gazetted posts' },
    { v: 'Common', l: 'Shared English, GK & Aptitude papers' },
    { v: 'Linked', l: 'UDC & Assistant keep their own modules' },
    { v: 'Post-wise', l: 'Specialist papers grouped by stream' },
  ],
  paperCards: [
    { kicker: 'Common papers', h: 'General English & GK', text: 'Shared objective questions asked across Group B Non-Gazetted recruitments.', paper: 'I' },
    { kicker: 'Post papers', h: 'Aptitude, Computer & Specialist', text: 'Arithmetic, reasoning, computer knowledge and department-specific papers.', paper: 'II' },
  ],
  sections: [
    { code: 'CM·EN', name: 'General English', detail: 'Common across Group B posts', paper: 'I', subjectId: 'english' },
    { code: 'CM·GK', name: 'General Knowledge', detail: 'Indian & Mizoram GK, current affairs', paper: 'I', subjectId: 'gk-gs' },
    { code: 'CM·AR', name: 'Arithmetic & Reasoning', detail: 'Quantitative & analytical questions', paper: 'II', subjectId: 'mathematics' },
    { code: 'CM·CS', name: 'Computer Knowledge', detail: 'Office tools, basics & internet', paper: 'II', subjectId: 'computer-science' },
  ],
  mockIntro: 'Timed practice from Group B Non-Gazetted common papers. Specialist post papers can be browsed in Past papers.',
}

const GROUP_B_GAZ_CONFIG: ExamConfig = {
  facts: [
    { v: 'Gazetted', l: 'Group B Gazetted officer posts' },
    { v: 'Common', l: 'Shared General English & GK papers' },
    { v: 'Technical', l: 'Post-specific technical papers linked' },
    { v: 'Official', l: 'Provisional key notices preserved' },
  ],
  paperCards: [
    { kicker: 'Common papers', h: 'General English & General Studies', text: 'Shared general papers across Group B Gazetted recruitments.', paper: 'I' },
    { kicker: 'Specialist', h: 'Department & Technical papers', text: 'Role-specific technical and administrative papers.', paper: 'II' },
  ],
  sections: [
    { code: 'GZ·EN', name: 'General English', detail: 'Comprehension, grammar & usage', paper: 'I', subjectId: 'english' },
    { code: 'GZ·GS', name: 'General Studies & GK', detail: 'Polity, economy, geography & Mizoram GK', paper: 'I', subjectId: 'gk-gs' },
    { code: 'GZ·RE', name: 'Reasoning & Aptitude', detail: 'Analytical & numerical reasoning', paper: 'II', subjectId: 'reasoning-and-aptitude' },
  ],
  mockIntro: 'Timed practice from eligible Group B Gazetted MCQs. Official provisional-key notices are preserved.',
}

const MCS_MAINS_CONFIG: ExamConfig = {
  facts: [
    { v: 'Written', l: 'Descriptive papers (Essay, English, GS & Optional)' },
    { v: 'Merit', l: 'Written marks + Personality Test decide final rank' },
    { v: 'After Prelims', l: 'Open to candidates who clear MCS Prelims' },
    { v: 'Past prompts', l: 'Browse essay & GS prompts in Past papers' },
  ],
  paperCards: [
    { kicker: 'Compulsory papers', h: 'General English, Essay & GS I–IV', text: 'Descriptive written papers covering Indian & Mizoram polity, history, geography, economy, ethics and essay writing.', paper: 'I' },
    { kicker: 'Optional & Language', h: 'Optional subjects & Mizo', text: 'Subject-specific descriptive papers and qualifying Mizo language paper where applicable.', paper: 'II' },
  ],
  mockIntro: 'MCS Mains is primarily descriptive written papers. Timed MCQ practice covers objective questions only; open Past papers to practise essay and GS writing prompts.',
  syllabusNote: 'MPSC Combined Competitive Mains (written descriptive stage for MCS, MPS, MFAS & allied Group A/B Gazetted services).',
}

const CONFIGS: Record<string, ExamConfig> = {
  udc: UDC_CONFIG,
  assistant: UDC_CONFIG,
  'assistant-udc-combined': UDC_CONFIG,
  'combined-non-gazetted': UDC_CONFIG,
  'aao-t-w-aaao-field-facilitator-2': UDC_CONFIG,
  'si-receptionist-combined': UDC_CONFIG,
  'sub-inspector-fcs-ca': UDC_CONFIG,
  'combined-prelims': PRELIMS_CONFIG,
  'mcs-main': MCS_MAINS_CONFIG,
  ldc: LDC_CONFIG,
  'group-b-non-gazetted': GROUP_B_NG_CONFIG,
  'group-b-gazetted': GROUP_B_GAZ_CONFIG,
}

/* ---------- Solidified Exam Families (Post Cards ↔ Shared Exam Tracks) ---------- */

export interface ExamFamily {
  id: string
  label: string
  /** All collection IDs whose questions form the solidified shared practice pool. */
  sharedPoolIds: string[]
  /** Companion collection IDs whose past papers can be shown alongside this post's papers. */
  companionPaperIds: string[]
  /** Short provenance label for companion collections when merged into Past Papers. */
  sourceLabels: Record<string, string>
  /** Concise note shown on the exam header explaining shared vs standalone recruitment. */
  note: string
}

/** Redundant combined wrapper collections hidden from the main Home/Exams picker
 *  (still reachable directly by URL, search, and automatically merged into their post cards). */
export const HIDDEN_WRAPPER_EXAMS = new Set<string>([
  'assistant-udc-combined',
  'combined-non-gazetted',
  'si-receptionist-combined',
  'non-gazetted-technical-shared',
  'combined-gazetted',
  'cgsle',
])

const CLERICAL_COMBINED_CORE = [
  'udc',
  'assistant',
  'assistant-udc-combined',
  'combined-non-gazetted',
]

const CLERICAL_SOURCE_LABELS: Record<string, string> = {
  udc: 'UDC',
  assistant: 'Assistant',
  'assistant-udc-combined': 'Combined',
  'combined-non-gazetted': 'Combined NG',
  'aao-t-w-aaao-field-facilitator-2': 'AAO',
  'si-receptionist-combined': 'SI / Rec.',
  'sub-inspector-fcs-ca': 'SI (FCS&CA)',
}

export function examFamily(collectionId: string): ExamFamily | null {
  if (collectionId === 'udc' || collectionId === 'assistant' || collectionId === 'assistant-udc-combined' || collectionId === 'combined-non-gazetted') {
    return {
      id: 'mpsc-clerical-combined',
      label: 'Combined Non-Gazetted · UDC & Assistant',
      sharedPoolIds: CLERICAL_COMBINED_CORE,
      companionPaperIds: CLERICAL_COMBINED_CORE.filter((x) => x !== collectionId),
      sourceLabels: CLERICAL_SOURCE_LABELS,
      note: 'Same 2026 combined exam & syllabus (posts allotted by rank). Practice and past papers combine UDC, Assistant & Combined Non-Gazetted papers.',
    }
  }
  if (collectionId === 'sub-inspector-fcs-ca' || collectionId === 'si-receptionist-combined') {
    const pool = ['sub-inspector-fcs-ca', 'si-receptionist-combined', ...CLERICAL_COMBINED_CORE]
    return {
      id: 'mpsc-clerical-combined',
      label: 'Combined Non-Gazetted · SI (FCS&CA)',
      sharedPoolIds: pool,
      companionPaperIds: ['si-receptionist-combined', 'assistant-udc-combined', 'combined-non-gazetted', 'udc', 'assistant'].filter((x) => x !== collectionId),
      sourceLabels: CLERICAL_SOURCE_LABELS,
      note: 'Conducted alongside MPSC Combined Non-Gazetted & Receptionist papers. Practice combines SI (FCS&CA) papers with shared common papers.',
    }
  }
  if (collectionId === 'aao-t-w-aaao-field-facilitator-2') {
    const pool = [collectionId, ...CLERICAL_COMBINED_CORE]
    return {
      id: 'mpsc-clerical-combined',
      label: 'Combined Non-Gazetted · Allied post',
      sharedPoolIds: pool,
      companionPaperIds: ['assistant-udc-combined', 'combined-non-gazetted', 'udc', 'assistant'],
      sourceLabels: CLERICAL_SOURCE_LABELS,
      note: 'Sometimes conducted through MPSC Combined Non-Gazetted (rank-allocated) and sometimes separately. Practice combines this post’s standalone papers with shared common papers.',
    }
  }
  return null
}

/** Verified official MPSC Mizoram syllabus PDFs hosted locally in /public/syllabi/. */
const OFFICIAL_SYLLABI: Record<string, OfficialSyllabusLink> = {
  'combined-prelims': {
    label: 'Official MCS Combined Competitive Exam Rules & Syllabus 2025 (PDF)',
    pdfUrl: '/syllabi/mcs-cce-2025.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'mcs-main': {
    label: 'Official MCS Combined Competitive Exam Rules & Syllabus 2025 (PDF)',
    pdfUrl: '/syllabi/mcs-cce-2025.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  ldc: {
    label: 'Official MPSC LDC Direct Recruitment Syllabus (PDF)',
    pdfUrl: '/syllabi/ldc-mpsc.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/post/syllabus-for-direct-recruitment-to-ther-post-of-ldc-under-mizoram-public-service-commission',
    checkedOn: 'Dec 2026',
  },
  'group-b-gazetted': {
    label: 'Official MPSC Gazetted Posts Syllabus 2026 (PDF)',
    pdfUrl: '/syllabi/group-b-gazetted-2026.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'group-b-non-gazetted': {
    label: 'Official MPSC Non-Gazetted Posts Syllabus 2025 (PDF)',
    pdfUrl: '/syllabi/group-b-non-gazetted-2025.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  mes: {
    label: 'Official Mizoram Engineering Service (MES) Regulations & Syllabus (PDF)',
    pdfUrl: '/syllabi/mes-regulations.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'junior-engineer': {
    label: 'Official Junior Engineer (Civil) Syllabus (PDF)',
    pdfUrl: '/syllabi/junior-engineer-civil.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'mizoram-health-service': {
    label: 'Official Mizoram Health Service (Jr. Grade) Syllabus (PDF)',
    pdfUrl: '/syllabi/mhs-jr-grade.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'iti-instructor-2026': {
    label: 'Official ITI Instructor (LESDE) Syllabus (PDF)',
    pdfUrl: '/syllabi/iti-instructor.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'motor-vehicle-inspector': {
    label: 'Official Motor Vehicle Inspector (MVI) Syllabus (PDF)',
    pdfUrl: '/syllabi/mvi-transport.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'staff-nurse': {
    label: 'Official Nursing Officer / Staff Nurse Syllabus (PDF)',
    pdfUrl: '/syllabi/staff-nurse.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'tourist-officer-2012': {
    label: 'Official Tourist Officer Syllabus (PDF)',
    pdfUrl: '/syllabi/tourist-officer.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'assistant-controller-of-mines-ma': {
    label: 'Official Assistant Controller of Mines Syllabus (PDF)',
    pdfUrl: '/syllabi/asst-controller-mines.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'geologist-junior': {
    label: 'Official Geologist Junior Syllabus (PDF)',
    pdfUrl: '/syllabi/geologist-junior.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'junior-accounts-officer': {
    label: 'Official Junior Accounts Officer (JAO) Syllabus (PDF)',
    pdfUrl: '/syllabi/jao-transport.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'junior-scientific-officer-chemis': {
    label: 'Official Junior Scientific Officer (Forensic) Syllabus (PDF)',
    pdfUrl: '/syllabi/jso-forensic.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'sr-horticulture-demonstrator-und': {
    label: 'Official Senior Horticulture Demonstrator Syllabus (PDF)',
    pdfUrl: '/syllabi/sr-horticulture-demonstrator.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  stenographer: {
    label: 'Official Stenographer Grade-III Syllabus (PDF)',
    pdfUrl: '/syllabi/stenographer.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'primary-school-teacher': {
    label: 'Official Primary School Teacher Syllabus (PDF)',
    pdfUrl: '/syllabi/primary-school-teacher.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'middle-school-teacher': {
    label: 'Official Middle School Teacher Syllabus (PDF)',
    pdfUrl: '/syllabi/middle-school-teacher.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  'high-school-teacher-science-math': {
    label: 'Official High School Teacher Syllabus (PDF)',
    pdfUrl: '/syllabi/high-school-teacher.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
}

/** Exams without a written config: facts come from the collection itself. */
export function examConfig(c: CollectionDetail): ExamConfig {
  const known = CONFIGS[c.id]
  const officialSyllabus = OFFICIAL_SYLLABI[c.id]
  if (known) return officialSyllabus && !known.officialSyllabus ? { ...known, officialSyllabus } : known
  const years = c.paper_list.map((p) => p.year).filter((y): y is number => typeof y === 'number')
  const span = years.length ? (Math.min(...years) === Math.max(...years) ? String(years[0]) : Math.min(...years) + '–' + Math.max(...years)) : '—'
  const numbers = Array.from(new Set(c.paper_list.map((p) => p.paper_number).filter(Boolean)))
  const isLde = /\b(departmental|lde)\b/i.test(c.id.replace(/-/g, ' ') + ' ' + c.title)
  const mostlyDescriptive = c.questions >= 50 && c.scorable / c.questions < 0.45
  return {
    facts: [
      { v: String(c.paper_list.length), l: c.paper_list.length === 1 ? 'past paper' : 'past papers' },
      { v: span, l: 'years covered' },
      { v: c.questions.toLocaleString('en-IN'), l: 'questions' },
      { v: c.scorable.toLocaleString('en-IN'), l: 'with a checked answer' },
    ],
    paperCards: numbers.length >= 2
      ? (numbers.slice(0, 2) as string[]).map((n) => ({ kicker: 'Paper ' + n, h: 'Paper ' + n, text: 'Past papers and practice for Paper ' + n + '.', paper: (n === 'II' ? 'II' : 'I') as 'I' | 'II' }))
      : [],
    mockIntro: mostlyDescriptive
      ? 'This exam includes mostly descriptive written papers. Timed MCQ practice covers its objective questions; open Past papers for written prompts.'
      : "Timed practice with this exam's past questions. Each paper keeps the marking rule printed on it.",
    syllabusNote: isLde
      ? 'Limited Departmental Examination (Promotion) for serving Mizoram government staff. Direct recruitment aspirants should use the direct exam module.'
      : undefined,
    officialSyllabus,
  }
}

/* ---------- Related exams ---------- */

export type Relation = 'same' | 'overlap' | 'umbrella' | 'next'
export interface Sibling { id: string; rel: Relation; note: string }

export const RELATION_LABEL: Record<Relation, string> = {
  same: 'Same syllabus',
  overlap: 'Overlapping subjects',
  umbrella: 'Group it belongs to',
  next: 'Next stage',
}

const RELATIONS: Record<string, { lead?: [string, string]; siblings: Sibling[] }> = {
  udc: {
    lead: ['Same syllabus as', 'assistant'],
    siblings: [
      { id: 'assistant', rel: 'same', note: 'Same 2026 combined syllabus and papers. Saving both keeps one study plan.' },
      { id: 'ldc', rel: 'overlap', note: 'Shares English, GK and arithmetic, but has its own syllabus and marks.' },
      { id: 'group-b-non-gazetted', rel: 'umbrella', note: 'UDC is one of its posts. Common English and GK practice lives there too.' },
    ],
  },
  assistant: {
    lead: ['Same syllabus as', 'udc'],
    siblings: [
      { id: 'udc', rel: 'same', note: 'Same 2026 combined syllabus and papers. Saving both keeps one study plan.' },
      { id: 'ldc', rel: 'overlap', note: 'Shares English, GK and arithmetic, but has its own syllabus and marks.' },
      { id: 'group-b-non-gazetted', rel: 'umbrella', note: 'Assistant is one of its posts. Common English and GK practice lives there too.' },
    ],
  },
  ldc: {
    siblings: [
      { id: 'udc', rel: 'overlap', note: 'Shares English, GK and arithmetic at a higher level.' },
      { id: 'group-b-non-gazetted', rel: 'umbrella', note: 'Common English and GK practice for Non-Gazetted posts.' },
    ],
  },
  'combined-prelims': {
    lead: ['Qualify here to sit', 'mcs-main'],
    siblings: [
      { id: 'mcs-main', rel: 'next', note: 'The written main examination for candidates who clear Prelims.' },
      { id: 'udc', rel: 'overlap', note: 'Shares general studies, English and arithmetic questions.' },
    ],
  },
  'mcs-main': {
    siblings: [{ id: 'combined-prelims', rel: 'next', note: 'The preliminary stage you clear first.' }],
  },
  'group-b-non-gazetted': {
    lead: ['Umbrella group covering', 'udc'],
    siblings: [
      { id: 'udc', rel: 'umbrella', note: 'Dedicated UDC syllabus, past papers and timed mocks.' },
      { id: 'assistant', rel: 'umbrella', note: 'Same 2026 combined clerical syllabus as UDC.' },
      { id: 'ldc', rel: 'overlap', note: 'Shares English, GK and arithmetic foundations.' },
    ],
  },
  'group-b-gazetted': {
    siblings: [
      { id: 'combined-prelims', rel: 'overlap', note: 'Shares General Studies and Mizoram GK fundamentals.' },
      { id: 'group-b-non-gazetted', rel: 'overlap', note: 'Shares General English and GK core topics.' },
    ],
  },
  mes: {
    siblings: [
      { id: 'junior-engineer', rel: 'overlap', note: 'Shares core civil, electrical and mechanical engineering topics.' },
    ],
  },
  'junior-engineer': {
    siblings: [
      { id: 'mes', rel: 'overlap', note: 'Higher-grade engineering service sharing core branch fundamentals.' },
    ],
  },
  'aao-t-w-aaao-field-facilitator-2': {
    lead: ['Shares common papers with', 'udc'],
    siblings: [
      { id: 'udc', rel: 'same', note: 'Shares Combined Non-Gazetted Paper I & II common syllabus.' },
      { id: 'assistant', rel: 'same', note: 'Allied post in Combined Non-Gazetted recruitments.' },
      { id: 'group-b-non-gazetted', rel: 'umbrella', note: 'Umbrella bank of all Group B Non-Gazetted papers.' },
    ],
  },
  'si-receptionist-combined': {
    lead: ['Shares common papers with', 'udc'],
    siblings: [
      { id: 'udc', rel: 'same', note: 'Shares Combined Non-Gazetted Paper I & II common syllabus.' },
      { id: 'assistant', rel: 'same', note: 'Allied post in Combined Non-Gazetted recruitments.' },
    ],
  },
}

export function examRelations(id: string) {
  return RELATIONS[id] || { siblings: [] as Sibling[] }
}

export const RELATED_NOTE = 'Linked, not copied: a shared question counts once, wherever you answer it.'

/* ---------- Papers ---------- */

export function paperTitle(p: CollectionPaper, examId: string): { title: string; detail: string } {
  const n = p.paper_number
  if (examId === 'combined-prelims') {
    return n === 'II'
      ? { title: 'Paper II · Aptitude (CSAT)', detail: (p.questions || 80) + ' questions · 2 hours · qualifying' }
      : { title: 'Paper I · General Studies', detail: (p.questions || 100) + ' questions · 2 hours · counts for rank' }
  }
  const base = (p.paper_label || p.title).replace(/\s*·\s*\d{4}\s*$/, '')
  const short = base.length > 90 ? base.slice(0, 88) + '…' : base
  const parts = [p.questions + ' questions']
  if (p.duration_minutes) parts.push(Math.round(p.duration_minutes / 6) / 10 + ' hours')
  if (p.descriptive) parts.push(p.descriptive + ' written')
  const named = /^paper[\s-]*(?:[IVX]+|\d)\b/i.test(short)
  return { title: (n && !named ? 'Paper ' + n + ' · ' : '') + short, detail: parts.join(' · ') }
}

/* ---------- Syllabus topics ---------- */

export interface ResolvedSection extends SyllabusSection {
  topics: { id: string; title: string; questions: number }[]
  questions: number
}

function orderTopicsForSection(subjectId: string | undefined, items: { id: string; title: string; questions: number }[]) {
  if (subjectId !== 'gk-gs') return items
  // Keep Mizoram GK prominent on MPSC exams instead of burying it at the bottom by raw count.
  const idx = items.findIndex((t) => t.id === 'mizoram' || /\bmizoram\b/i.test(t.title))
  if (idx <= 0) return items
  return [items[idx], ...items.slice(0, idx), ...items.slice(idx + 1)]
}

export function resolveSections(cfg: ExamConfig, topics: ExamStudyTopics | null): ResolvedSection[] {
  const subjects = topics?.subjects || []
  if (cfg.sections) {
    return cfg.sections.map((s) => {
      const subj = s.subjectId ? subjects.find((x) => x.id === s.subjectId) : undefined
      return {
        ...s,
        questions: subj?.questions || 0,
        topics: subj
          ? orderTopicsForSection(s.subjectId, subj.topics.map((t) => ({ id: t.id, title: t.title, questions: t.questions })))
          : (s.staticTopics || []).map((t) => ({ id: 'static:' + t, title: t, questions: 0 })),
      }
    })
  }
  // Generic exams: one section per subject that has more than a stray question.
  return subjects
    .filter((s) => s.questions >= 5)
    .map((s, i) => ({
      code: String(i + 1).padStart(2, '0'),
      name: s.title,
      detail: s.questions.toLocaleString('en-IN') + ' questions in past papers',
      paper: 'I' as const,
      subjectId: s.id,
      questions: s.questions,
      topics: orderTopicsForSection(s.id, s.topics.map((t) => ({ id: t.id, title: t.title, questions: t.questions }))),
    }))
}

/* ---------- Personal revision checklist (device-local) ---------- */

const REVISED_KEY = 'finna_revised_topics_v1'
export function readRevised(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(REVISED_KEY) || '{}')
  } catch {
    return {}
  }
}
export function writeRevised(v: Record<string, true>) {
  try {
    localStorage.setItem(REVISED_KEY, JSON.stringify(v))
  } catch {
    /* The checklist still works for this visit. */
  }
}

/* ---------- Finna Garden ---------- */

/** Exams whose sections are written out (official syllabus): each practisable
 *  section is one plant. Other exams have no fixed section list yet.
 *  `gardenId` is the API section: `gk-gs` groups General Knowledge + General
 *  Studies; UDC's GK also reads general science (Prelims has its own Science). */
export interface GardenSectionCfg extends SyllabusSection { gardenId: string }
const garden = (sections: SyllabusSection[], gk: string): GardenSectionCfg[] =>
  sections.filter((s) => s.subjectId).map((s) => ({ ...s, gardenId: s.subjectId === 'gk-gs' ? gk : s.subjectId! }))
export const GARDEN_EXAMS: { id: string; label: string; sections: GardenSectionCfg[] }[] = [
  { id: 'udc', label: 'UDC', sections: garden(UDC_SECTIONS, 'gk-gs-science') },
  { id: 'combined-prelims', label: 'MCS Prelims', sections: garden(PRELIMS_CONFIG.sections || [], 'gk-gs') },
]

/** Exams that share UDC's syllabus open the UDC garden. */
export function gardenExamFor(collectionId: string | null | undefined): string {
  if (collectionId && CONFIGS[collectionId] === PRELIMS_CONFIG) return 'combined-prelims'
  return 'udc'
}
