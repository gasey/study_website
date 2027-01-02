import type { CollectionDetail, CollectionPaper, ExamStudyTopics } from './api'

/** Per-exam configuration for the exam module (design_handoff_finna_redesign →
 *  "Finna Exam Module v2"). Only UDC / Assistant (2026 combined syllabus) and
 *  MCS Prelims carry hand-written facts; they come from UdcSubjects.tsx (checked
 *  against the official 2026 syllabus) and PrelimsCommandHub.tsx. Every other
 *  exam gets facts derived from its real collection data. */

export type ExamTab = 'overview' | 'syllabus' | 'papers' | 'practice' | 'writing' | 'mocks'

export const EXAM_TABS: { id: ExamTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'syllabus', label: 'Syllabus' },
  { id: 'papers', label: 'Past papers' },
  { id: 'practice', label: 'Practice' },
  { id: 'mocks', label: 'Mock tests' },
]

export const WRITING_TAB: { id: ExamTab; label: string } = {
  id: 'writing',
  label: 'Essays & Writing',
}

/** `?view=` keeps the old page's links working (`topics`, `browse`, `progress`). */
export function tabFromView(view: string | null): ExamTab {
  if (view === 'syllabus' || view === 'topics') return 'syllabus'
  if (view === 'papers') return 'papers'
  if (view === 'practice' || view === 'browse') return 'practice'
  if (view === 'writing' || view === 'essays' || view === 'essay') return 'writing'
  if (view === 'mocks') return 'mocks'
  return 'overview'
}

export interface Fact { v: string; l: string }
export interface PaperCardCfg {
  kicker: string
  h: string
  text: string
  paper: 'I' | 'II'
  /** Optional API section_path (e.g. 'gs' | 'aptitude') for paper-scoped Practice/Papers deep links. */
  sectionPath?: string
  gate?: boolean
}
export interface SyllabusSection {
  code: string
  name: string
  detail: string
  /** Concise official MPSC syllabus coverage note shown above past-paper topic counts. */
  syllabusSummary?: string
  paper: 'I' | 'II'
  /** Optional API section_path (e.g. 'gs' | 'aptitude') to scope counts and Practice links to one paper. */
  sectionPath?: string
  /** study-topics subject id; absent for written sections (not practisable). */
  subjectId?: string
  /** Multiple subject ids when one official syllabus unit spans more than one bank subject. */
  subjectIds?: string[]
  /** Specific topic ids when one official syllabus unit maps to a subset of topics (e.g. MCS Prelims Paper I units). */
  topicIds?: string[]
  /** Topic ids to exclude from a whole-subject section (e.g. projected duplicates). */
  excludeTopicIds?: string[]
  /** Explicit Practice tab query parameters for the section-level CTA and ConceptBook card. */
  practiceParams?: Record<string, string>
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
export interface LegacyArchiveInfo {
  yearsSpan: string
  lastYear: number | null
  note: string
}
export interface ExamConfig {
  id?: string
  title?: string
  shortTitle?: string
  subtitle?: string
  facts: Fact[]
  paperCards: PaperCardCfg[]
  sections?: SyllabusSection[]
  mockIntro: string
  marking?: { right: number; wrong: number }
  gate?: { paper: 'II'; pct: number; of: number }
  syllabusNote?: string
  officialSyllabus?: OfficialSyllabusLink
  currentPatternFromYear?: number
  /** Present when an exam's stored past papers come from an earlier/legacy scheme
   *  so learners know all historical Q&As are retained without claiming 2025/2026 rules. */
  legacyArchive?: LegacyArchiveInfo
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
    code: 'I·MZ',
    name: 'Mizo History, Society & Culture',
    detail: 'Part of Paper I GK · Mizoram history, society & heritage',
    syllabusSummary: 'Official syllabus (Paper I GK): Questions on Mizo history, society, heritage and culture form part of General Knowledge.',
    paper: 'I',
    subjectId: 'mizo',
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

const PRELIMS_SECTIONS: SyllabusSection[] = [
  {
    code: 'I·A',
    name: 'Current Events',
    detail: 'Paper I · Merit · Mizoram, national & international',
    syllabusSummary: 'Official syllabus (1a): Current events of Mizoram, national and international importance.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'gk-gs',
    topicIds: ['gk-gs:current-affairs'],
    practiceParams: { section: 'gs', subject_id: 'gk-gs', topic_id: 'gk-gs:current-affairs' },
  },
  {
    code: 'I·B',
    name: 'History of India & National Movement',
    detail: 'Paper I · Merit · Ancient, medieval, modern & culture',
    syllabusSummary: 'Official syllabus (1b): History of India and Indian national movement.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'gk-gs',
    topicIds: ['gk-gs:indian-history', 'gk-gs:art-and-culture', 'gk-gs:world-history'],
    practiceParams: { section: 'gs', subject_id: 'gk-gs', topics: 'gk-gs:indian-history,gk-gs:art-and-culture,gk-gs:world-history' },
  },
  {
    code: 'I·C',
    name: 'Indian & World Geography',
    detail: 'Paper I · Merit · Physical, social & economic geography',
    syllabusSummary: 'Official syllabus (1c): Indian and World Geography — physical, social, economic geography of India and the world.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'gk-gs',
    topicIds: ['gk-gs:geography'],
    practiceParams: { section: 'gs', subject_id: 'gk-gs', topic_id: 'gk-gs:geography' },
  },
  {
    code: 'I·D',
    name: 'Indian Polity & Governance',
    detail: 'Paper I · Merit · Constitution, Panchayati Raj & public policy',
    syllabusSummary: 'Official syllabus (1d): Indian polity and governance — Constitution, political system, panchayati raj, public policy, rights issues, etc.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'gk-gs',
    topicIds: ['gk-gs:indian-polity'],
    practiceParams: { section: 'gs', subject_id: 'gk-gs', topic_id: 'gk-gs:indian-polity' },
  },
  {
    code: 'I·E',
    name: 'Economic & Social Development',
    detail: 'Paper I · Merit · Growth, inclusion, demographics & schemes',
    syllabusSummary: 'Official syllabus (1e): Economic and social development — sustainable development, poverty, inclusion, demographics, social sector initiatives, etc.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'gk-gs',
    topicIds: ['gk-gs:indian-economy'],
    practiceParams: { section: 'gs', subject_id: 'gk-gs', topic_id: 'gk-gs:indian-economy' },
  },
  {
    code: 'I·F',
    name: 'Environment, Biodiversity & Climate',
    detail: 'Paper I · Merit · Ecology & climate change (general)',
    syllabusSummary: 'Official syllabus (1f): General issues on environmental ecology, bio-diversity and climate change — that do not require subject specialization.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'gk-gs',
    topicIds: ['gk-gs:environment'],
    practiceParams: { section: 'gs', subject_id: 'gk-gs', topic_id: 'gk-gs:environment' },
  },
  {
    code: 'I·G',
    name: 'General Science',
    detail: 'Paper I · Merit · Physics, chemistry & biology',
    syllabusSummary: 'Official syllabus (1g): General Science — Physics, Chemistry, Biology and everyday applied science.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'science',
    practiceParams: { section: 'gs', subject_id: 'science' },
  },
  {
    code: 'I·H',
    name: 'Mizo Society, Culture & Heritage',
    detail: 'Paper I · Merit · Mizoram heritage, society & literature',
    syllabusSummary: 'Official syllabus (1h): General Awareness on Mizo Society, its culture and heritage.',
    paper: 'I',
    sectionPath: 'gs',
    subjectId: 'mizo',
    topicIds: [
      'mizo/society-and-culture',
      'mizo/history',
      'mizo/geography-and-economy',
      'mizo/literature',
      'mizo/grammar',
    ],
    practiceParams: { section: 'gs', subject_id: 'mizo' },
  },
  {
    code: 'II·A',
    name: 'English Comprehension',
    detail: 'Paper II · 33% Gate · Class X level passages & usage',
    syllabusSummary: 'Official syllabus (2a): English language comprehension skills (Class X level), including passage inference and vocabulary in context.',
    paper: 'II',
    sectionPath: 'aptitude',
    subjectId: 'english',
    practiceParams: { section: 'aptitude', subject_id: 'english' },
  },
  {
    code: 'II·B',
    name: 'Interpersonal & Communication Skills',
    detail: 'Paper II · 33% Gate · Communication & social judgement',
    syllabusSummary: 'Official syllabus (2b): Interpersonal skills including communication skills.',
    paper: 'II',
    sectionPath: 'aptitude',
    subjectId: 'reasoning-and-aptitude',
    topicIds: ['reasoning-and-aptitude/interpersonal-and-communication'],
    practiceParams: { section: 'aptitude', subject_id: 'reasoning-and-aptitude', topic_id: 'reasoning-and-aptitude/interpersonal-and-communication' },
  },
  {
    code: 'II·C',
    name: 'Logical Reasoning & Analytical Ability',
    detail: 'Paper II · 33% Gate · Verbal, non-verbal & assertion-reason',
    syllabusSummary: 'Official syllabus (2c): Logical reasoning and analytical ability.',
    paper: 'II',
    sectionPath: 'aptitude',
    subjectId: 'reasoning-and-aptitude',
    topicIds: ['reasoning-and-aptitude/verbal-reasoning', 'reasoning-and-aptitude/non-verbal-reasoning'],
    practiceParams: { section: 'aptitude', subject_id: 'reasoning-and-aptitude', topics: 'reasoning-and-aptitude/verbal-reasoning,reasoning-and-aptitude/non-verbal-reasoning' },
  },
  {
    code: 'II·D',
    name: 'Decision Making & Problem Solving',
    detail: 'Paper II · 33% Gate · Administrative & ethical situations',
    syllabusSummary: 'Official syllabus (2d): Decision making and problem solving.',
    paper: 'II',
    sectionPath: 'aptitude',
    subjectIds: ['reasoning-and-aptitude', 'commerce'],
    topicIds: ['reasoning-and-aptitude/decision-making-and-problem-solving', 'commerce/business-management'],
    practiceParams: { section: 'aptitude', topics: 'reasoning-and-aptitude/decision-making-and-problem-solving,commerce/business-management' },
  },
  {
    code: 'II·E',
    name: 'General Mental Ability',
    detail: 'Paper II · 33% Gate · Series, patterns & numerical aptitude',
    syllabusSummary: 'Official syllabus (2e): General mental ability — number/letter series, patterns, coding and numerical ability.',
    paper: 'II',
    sectionPath: 'aptitude',
    subjectId: 'reasoning-and-aptitude',
    topicIds: ['reasoning-and-aptitude/series', 'reasoning-and-aptitude/numerical-ability'],
    practiceParams: { section: 'aptitude', subject_id: 'reasoning-and-aptitude', topics: 'reasoning-and-aptitude/series,reasoning-and-aptitude/numerical-ability' },
  },
  {
    code: 'II·F',
    name: 'Basic Numeracy & Data Interpretation',
    detail: 'Paper II · 33% Gate · Class X arithmetic, charts, tables & stats',
    syllabusSummary: 'Official syllabus (2f): Basic numeracy (numbers and their relations, orders of magnitude, Class X level) and Data interpretation (charts, graphs, tables, data sufficiency — Class X level).',
    paper: 'II',
    sectionPath: 'aptitude',
    subjectIds: ['mathematics', 'statistics', 'reasoning-and-aptitude'],
    topicIds: [
      'mathematics/arithmetic',
      'mathematics/algebra',
      'mathematics/mensuration',
      'mathematics/geometry',
      'reasoning-and-aptitude/data-interpretation',
      'statistics/probability-and-statistics',
    ],
    practiceParams: {
      section: 'aptitude',
      topics: 'mathematics/arithmetic,mathematics/algebra,mathematics/mensuration,mathematics/geometry,reasoning-and-aptitude/data-interpretation,statistics/probability-and-statistics',
    },
  },
]

const PRELIMS_GARDEN_SECTIONS: SyllabusSection[] = [
  { code: 'I·GS', name: 'General Studies', detail: 'History, polity, geography, economy, environment, current affairs', paper: 'I', subjectId: 'gk-gs' },
  { code: 'I·SC', name: 'General Science', detail: 'Physics, chemistry, biology', paper: 'I', subjectId: 'science' },
  { code: 'I·MZ', name: 'Mizo Society & Heritage', detail: 'Mizo culture, society & literature', paper: 'I', subjectId: 'mizo' },
  { code: 'II·RE', name: 'Reasoning & Aptitude', detail: 'Logical reasoning, interpersonal, decision making, mental ability & DI', paper: 'II', subjectId: 'reasoning-and-aptitude' },
  { code: 'II·EN', name: 'English Comprehension', detail: 'Class X comprehension & vocabulary', paper: 'II', subjectId: 'english' },
  { code: 'II·NU', name: 'Basic Numeracy', detail: 'Class X arithmetic, algebra, mensuration & geometry', paper: 'II', subjectId: 'mathematics' },
]

const PRELIMS_CONFIG: ExamConfig = {
  facts: [
    { v: '2 papers', l: '100 MCQs each · 2 hours per paper' },
    { v: '200 + 200', l: 'marks (+2 / −⅔); Paper I decides merit' },
    { v: '66 / 200', l: 'needed in Paper II (33% qualifying gate)' },
    { v: '−⅓ penalty', l: '−⅔ mark for wrong answer; 0 for blank' },
  ],
  paperCards: [
    {
      kicker: 'Paper I · General Studies',
      h: 'Decides your merit cutoff',
      text: '100 questions × 2 marks in 2 hours (200 marks). Covers 8 official GS units including Mizo Society & Culture.',
      paper: 'I',
      sectionPath: 'gs',
    },
    {
      kicker: 'Paper II · Aptitude Tests',
      h: 'Qualifying gate: 66 of 200 (33%)',
      text: '100 questions × 2 marks in 2 hours (200 marks). Score 33% to qualify; mandatory to appear in both papers.',
      paper: 'II',
      sectionPath: 'aptitude',
      gate: true,
    },
  ],
  sections: PRELIMS_SECTIONS,
  mockIntro: 'Timed and scored like the real MCS Prelims: 100 questions × 2 marks in 2 hours (+2 for right, −⅔ for wrong, 0 for blank). Paper II shows whether you clear the 66/200 (33%) qualifying gate.',
  marking: { right: 2, wrong: 2 / 3 },
  gate: { paper: 'II', pct: 0.33, of: 200 },
  syllabusNote: 'Official 2025 MPSC Combined Competitive Preliminary Examination syllabus (Schedule-I): Paper I General Studies (merit cutoff set by MPSC) + Paper II Aptitude Tests (33% qualifying). Mandatory to appear in both papers.',
  currentPatternFromYear: 2023,
}

const LDC_SECTIONS: SyllabusSection[] = [
  {
    code: 'I·GK',
    name: 'General Knowledge',
    detail: '50 MCQs · 100 marks',
    syllabusSummary: 'Official syllabus (Paper I Part A): Current events, Indian history & culture, Indian polity & Constitution, geography, economy, everyday science & Mizoram awareness.',
    paper: 'I',
    subjectId: 'gk-gs',
    marks: 100,
  },
  {
    code: 'I·MZ',
    name: 'Mizo History, Society & Culture',
    detail: 'Part of Paper I GK · Mizoram history, society & heritage',
    syllabusSummary: 'Official syllabus (Paper I GK): Questions on Mizo history, society, heritage and culture.',
    paper: 'I',
    subjectId: 'mizo',
  },
  {
    code: 'I·EN',
    name: 'General English',
    detail: '25 MCQs · 50 marks',
    syllabusSummary: 'Official syllabus (Paper I Part A): Grammar, vocabulary, spelling, sentence structure, synonyms & antonyms, idioms & phrases, active/passive voice, direct/indirect speech.',
    paper: 'I',
    subjectId: 'english',
    marks: 50,
  },
  {
    code: 'I·WR',
    name: 'Written English',
    detail: 'Essay 20 · Comprehension 30 = 50 marks',
    syllabusSummary: 'Official syllabus (Paper I Part B — Conventional): Essay writing (20 marks) and English Comprehension passage (30 marks).',
    paper: 'I',
    staticTopics: ['Essay Writing (20 marks)', 'English Comprehension (30 marks)'],
    marks: 50,
  },
  {
    code: 'II·CS',
    name: 'Computer Knowledge (Schedule IV)',
    detail: '50 MCQs · 100 marks · 50% qualifying gate',
    syllabusSummary: 'Official Schedule IV syllabus: Fundamentals of Computer (20), Windows Operating Systems (16), MS Word (24), MS Excel (16), MS PowerPoint (10), and Internet & Email (14). Candidates must score at least 50% (50/100) to qualify.',
    paper: 'II',
    subjectId: 'computer-science',
    marks: 100,
  },
  {
    code: 'II·AR',
    name: 'Simple Arithmetic',
    detail: '25 MCQs · 50 marks',
    syllabusSummary: 'Official syllabus (Paper II): Number system, simplification, roots, averages, discounts, percentages, profit & loss, ratio & proportion, partnership, time & work, time & distance, simple & compound interest, mensuration, permutations & combinations, heights & distances, and charts/tables.',
    paper: 'II',
    subjectId: 'mathematics',
    marks: 50,
  },
  {
    code: 'II·RE',
    name: 'General Intelligence & Reasoning',
    detail: '25 MCQs · 50 marks',
    syllabusSummary: 'Official syllabus (Paper II): Verbal & non-verbal reasoning — analogies, series, coding-decoding, blood relations, direction sense, syllogisms, seating arrangement, mirror images, dice & visual puzzles.',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    marks: 50,
  },
  {
    code: 'SK·TY',
    name: 'Typing, Skill & Mizo Language Tests',
    detail: 'Qualifying stages · 30 WPM · 36/90 MS Office skill',
    syllabusSummary: 'Official qualifying stages: Computer Typing Test (30 WPM before written exam), Practical Computer Skill Test in MS Word/Excel/PowerPoint (min 36/90 after written exam), and Mizo Language Proficiency (20/50, exempted if studied Mizo in Class X).',
    paper: 'II',
    staticTopics: [
      'Computer Typing Test (30 WPM qualifying)',
      'MS Word, Excel & PowerPoint Practical Skill Test (36/90)',
      'Mizo Language Proficiency Test (20/50, if applicable)',
    ],
  },
]

const LDC_CONFIG: ExamConfig = {
  facts: [
    { v: '2 papers', l: 'Paper I and Paper II · 3 hours each' },
    { v: '400 marks', l: '350 objective (175 MCQs), 50 written' },
    { v: '+2 / −⅔', l: 'per MCQ (−⅓ negative); blanks score 0' },
    { v: '50% gate', l: 'Computer Knowledge (50/100) + 30 WPM typing' },
  ],
  paperCards: [
    {
      kicker: 'Paper I · 3 hours · 200 marks',
      h: 'General Knowledge, English & Written',
      text: 'Part A: 50 GK (100) + 25 English (50) MCQs. Part B: Written Essay (20) & English Comprehension (30).',
      paper: 'I',
    },
    {
      kicker: 'Paper II · 3 hours · 200 marks',
      h: 'Computer (50% gate), Arithmetic & Reasoning',
      text: '50 Computer Knowledge (100, 50% qualifying), 25 Simple Arithmetic (50) & 25 Reasoning (50) MCQs.',
      paper: 'II',
      gate: true,
    },
  ],
  sections: LDC_SECTIONS,
  mockIntro: 'Timed and scored like the real LDC exam: 3 hours per paper, +2 for a right answer, −⅔ for a wrong one, 0 for a blank. Paper II requires 50% in Computer Knowledge to qualify.',
  marking: { right: 2, wrong: 2 / 3 },
  syllabusNote: 'Official Mizoram Ministerial Service LDC syllabus (Schedules III & IV, Gazette Amendment 2025: −⅓ negative marking on MCQs; 50% qualifying gate in Computer Knowledge; 30 WPM typing & MS Office skill test).',
  currentPatternFromYear: 2025,
}

const GROUP_B_NG_SECTIONS: SyllabusSection[] = [
  {
    code: 'I·EN',
    name: 'Paper-I · General English',
    detail: '100 marks · 3 hrs (60 MCQ + 40 Written)',
    syllabusSummary: 'Official MPSC Group B Non-Gazetted syllabus (May 2025): Précis (10), Letter (10), Comprehension (10), Essay (10), Grammar/Parts of Speech MCQ (20), Correct Usage & Vocabulary MCQ (20), Sentence Formation MCQ (20).',
    paper: 'I',
    subjectId: 'english',
    marks: 100,
  },
  {
    code: 'II·GK',
    name: 'Paper-II · General Knowledge',
    detail: '100 marks MCQ · 8 units incl. Mizoram',
    syllabusSummary: 'Official MPSC Group B Non-Gazetted syllabus (May 2025): Current Events (12), Indian History (12), Geography (12), Indian Polity (12), Economy (12), Environment & Ecology (12), General Science (12), Mizo Culture, Heritage & Society (16).',
    paper: 'II',
    subjectId: 'gk-gs',
    marks: 100,
  },
  {
    code: 'II·MZ',
    name: 'Mizo Culture, Heritage & Society',
    detail: '16 marks within Paper-II GK',
    syllabusSummary: 'General awareness on Mizo culture, heritage, history and society (16 marks in Paper-II GK).',
    paper: 'II',
    subjectId: 'mizo',
    marks: 16,
  },
  {
    code: 'II·AR',
    name: 'Paper-II · Simple Arithmetic',
    detail: '60 marks MCQ · Class X level',
    syllabusSummary: 'Simple Arithmetic (60 marks MCQ with −⅓ negative marking in Paper-II General Knowledge & Reasoning).',
    paper: 'II',
    subjectId: 'mathematics',
    marks: 60,
  },
  {
    code: 'II·RE',
    name: 'Paper-II · General Intelligence & Reasoning',
    detail: '40 marks MCQ · Verbal & non-verbal',
    syllabusSummary: 'General Intelligence & Reasoning (40 marks MCQ with −⅓ negative marking in Paper-II).',
    paper: 'II',
    subjectId: 'reasoning-and-aptitude',
    marks: 40,
  },
  {
    code: 'II·CS',
    name: 'Basic Computer Knowledge',
    detail: 'Shared Ministerial & Non-Gazetted papers',
    syllabusSummary: 'Computer fundamentals, Windows OS, MS Word, MS Excel, MS PowerPoint, Internet & Email from shared Non-Gazetted clerical papers.',
    paper: 'II',
    subjectId: 'computer-science',
  },
]

const GROUP_B_NG_CONFIG: ExamConfig = {
  id: 'group-b-non-gazetted',
  facts: [
    { v: '2 papers', l: 'Paper-I (3h) & Paper-II (2h) · General' },
    { v: '300 + 37.5', l: 'Written + Personal Interview (337.5 total)' },
    { v: '−⅓ negative', l: 'Penalty on wrong MCQs; blanks score 0' },
    { v: 'Common + Tech', l: 'Common papers default; technical streams 1 click' },
  ],
  paperCards: [
    {
      kicker: 'Paper-I · 100 marks · 3 hours',
      h: 'General English (MCQ + Written)',
      text: '60 marks MCQ (Grammar 20, Vocabulary 20, Sentence Formation 20) + 40 marks Written (Précis, Letter, Comprehension, Essay).',
      paper: 'I',
    },
    {
      kicker: 'Paper-II · 200 marks · 2 hours',
      h: 'General Knowledge, Arithmetic & Reasoning',
      text: '100 marks GK (incl. 16 marks Mizo Heritage), 60 marks Simple Arithmetic, and 40 marks General Intelligence & Reasoning.',
      paper: 'II',
    },
  ],
  sections: GROUP_B_NG_SECTIONS,
  mockIntro: 'Timed practice from MPSC Group B Non-Gazetted common papers (−⅓ negative marking on MCQs). Technical Subject Papers III & IV can be included from the Papers bar above.',
  marking: { right: 2, wrong: 2 / 3 },
  syllabusNote: 'Official MPSC Group ‘B’ Non-Gazetted Syllabus (Notification dt. 27 May 2025 & Amendment dt. 15 July 2025): General Competitive Exam (300 + 37.5 Interview) and Technical Competitive Exam (600 + 75 Interview); −⅓ negative marking on MCQs.',
  currentPatternFromYear: 2025,
}

const GROUP_B_GAZ_SECTIONS: SyllabusSection[] = [
  {
    code: 'GE',
    name: 'General English',
    detail: '100 marks · 3 hrs (76 MCQ + 24 Written)',
    syllabusSummary: 'Official MPSC Gazetted Syllabus (Feb 2026): Précis (14), Letter (10), Comprehension MCQ (10), Grammar/Parts of Speech MCQ (30), Correct Usage & Vocabulary MCQ (16), Sentence Formation MCQ (20).',
    paper: 'I',
    subjectId: 'english',
    marks: 100,
  },
  {
    code: 'GS·I',
    name: 'GS Paper-I · Modern History & Current Events',
    detail: '200 marks · 50% MCQ + 50% Written',
    syllabusSummary: 'Official MPSC Gazetted Syllabus (Feb 2026): Unit A — History of Modern India & Indian Culture (100 marks); Unit B — Current Events of National & International Importance (100 marks).',
    paper: 'I',
    subjectId: 'gk-gs',
    topicIds: [
      'gk-gs:indian-history',
      'gk-gs:current-affairs',
      'gk-gs:art-and-culture',
    ],
    marks: 200,
  },
  {
    code: 'GS·II',
    name: 'GS Paper-II · Polity, Economy & Geography',
    detail: '200 marks · 50% MCQ + 50% Written',
    syllabusSummary: 'Official MPSC Gazetted Syllabus (Feb 2026): Unit A — Indian Polity (80); Unit B — Indian Economy (80); Unit C — Geography of India (40).',
    paper: 'I',
    subjectId: 'gk-gs',
    topicIds: [
      'gk-gs:indian-polity',
      'gk-gs:indian-economy',
      'gk-gs:geography',
      'gk-gs:environment',
    ],
    marks: 200,
  },
  {
    code: 'GS·III',
    name: 'GS Paper-III · Science, Mizoram & Aptitude',
    detail: '200 marks · Science 80 · Mizoram 80 · Aptitude 40',
    syllabusSummary: 'Official MPSC Gazetted Syllabus (Feb 2026): Unit A — Science & Technology in India (80); Unit B — History, Cultural Heritage & GK of Mizoram (80); Unit C — Aptitude Test (40: Numerical, Verbal, Spatial & Abstract Reasoning).',
    paper: 'II',
    subjectIds: ['mizo', 'science', 'reasoning-and-aptitude', 'mathematics'],
    topicIds: [
      'mizo/society-and-culture',
      'mizo/history',
      'mizo/geography-and-economy',
      'mizo/literature',
      'mizo/grammar',
      'science/physics',
      'science/chemistry',
      'science/biology',
      'reasoning-and-aptitude/verbal-reasoning',
      'reasoning-and-aptitude/non-verbal-reasoning',
      'reasoning-and-aptitude/series',
      'mathematics/arithmetic',
      'mathematics/algebra',
      'mathematics/geometry',
      'mathematics/mensuration',
    ],
    marks: 200,
  },
  {
    code: 'CS',
    name: 'Basic Computer Knowledge',
    detail: 'Shared Gazetted & Computer Awareness MCQs',
    syllabusSummary: 'Computer fundamentals, operating systems, MS Office, and internet basics from Gazetted common papers.',
    paper: 'II',
    subjectId: 'computer-science',
  },
  {
    code: 'ES',
    name: 'General Essay',
    detail: '100 marks · 2 essays × 50 marks (Written)',
    syllabusSummary: 'Official MPSC Gazetted Syllabus (Feb 2026): 2 essays (1000–1200 words each, 50 marks each) from two units.',
    paper: 'II',
    staticTopics: ['Essay Unit A (50 marks · 1000–1200 words)', 'Essay Unit B (50 marks · 1000–1200 words)'],
    marks: 100,
  },
]

const GROUP_B_GAZ_CONFIG: ExamConfig = {
  id: 'group-b-gazetted',
  facts: [
    { v: '5 papers', l: '3 hrs each · English, Essay & GS I–III' },
    { v: '800 + 100', l: 'Written + Personal Interview (900 total)' },
    { v: '−⅓ negative', l: 'Penalty on wrong MCQs; blanks score 0' },
    { v: '50% MCQ', l: 'GS I–III split 50% MCQ + 50% Written' },
  ],
  paperCards: [
    {
      kicker: 'General Competitive · 800 marks',
      h: 'General English, Essay & GS Papers I–III',
      text: 'Shared across MPSC Gazetted General posts: General English (100), Essay (100), and GS Papers I, II & III (200 each).',
      paper: 'I',
    },
    {
      kicker: 'Technical Competitive · 800 marks',
      h: 'Common English & GS + Technical Papers I–III',
      text: 'General English (100) + General Studies MCQ (100) + Technical Subject Papers I–III (200 each). Toggle technical streams above.',
      paper: 'II',
    },
  ],
  sections: GROUP_B_GAZ_SECTIONS,
  mockIntro: 'Timed practice from MPSC Gazetted common MCQs (−⅓ negative marking on MCQs). Official provisional-key notices are preserved.',
  marking: { right: 2, wrong: 2 / 3 },
  syllabusNote: 'Official MPSC Syllabus for Gazetted Posts (Notification dt. 27 February 2026): General Competitive Exam (English, Essay, GS I–III) and Technical Competitive Exam (English, GS, Technical Papers I–III); −⅓ negative marking on MCQs.',
  currentPatternFromYear: 2026,
}

const ACF_CONFIG: ExamConfig = {
  facts: [
    { v: '2 + 2 papers', l: '2 Compulsory + any 2 Optional subjects' },
    { v: '400 marks', l: '100 marks · 3 hours each (+ Interview)' },
    { v: '14 subjects', l: 'Compulsory English & GK + 13 Optionals' },
    { v: '2009 & 2018', l: 'Earlier-scheme past papers preserved' },
  ],
  paperCards: [
    {
      kicker: 'Compulsory · 200 marks',
      h: 'General English (100) & General Knowledge (100)',
      text: '3 hours per paper. Compulsory for all Assistant Conservator of Forest (Junior Grade of Mizoram Forest Service) candidates.',
      paper: 'I',
      sectionPath: 'general/common',
    },
    {
      kicker: 'Optional Subjects · 200 marks',
      h: 'Any 2 Degree-Level Optional Subjects (100 each)',
      text: 'Choose 2 approved subjects (Forestry, Agronomy, Horticulture, Chemistry, Physics, Geology, Statistics & Engineering branches). Use the Optional picker above.',
      paper: 'II',
    },
  ],
  mockIntro: 'Timed MCQ practice covers objective questions from Compulsory General English, General Knowledge and objective Optional papers. Open Past papers for conventional written Optional prompts.',
  syllabusNote: 'Mizoram Forest Service (Junior Grade — Assistant Conservator of Forest / ACF) Competitive Examination: Compulsory General English (100) + General Knowledge (100) + Any 2 Optional Subjects (100 × 2) = 400 written marks + Interview.',
  legacyArchive: {
    yearsSpan: '2009–2018',
    lastYear: 2018,
    note: 'Past papers here are from the 2009 & 2018 ACF sittings. All MCQs and conventional written questions & answers are kept for practice — check the latest MPSC ACF notification for any revised syllabus or scheme rules.',
  },
}

const MCS_MAINS_CONFIG: ExamConfig = {
  facts: [
    { v: 'Written', l: 'Descriptive papers (Essay, English, GS & Optional)' },
    { v: 'Merit', l: 'Written marks + Personality Test decide final rank' },
    { v: 'After Prelims', l: 'Open to candidates who clear MCS Prelims' },
    { v: 'Past prompts', l: 'Browse essay, GS & optional prompts in Past papers' },
  ],
  paperCards: [
    { kicker: 'Compulsory papers', h: 'General English, Essay & GS I–IV', text: 'Descriptive written papers covering Indian & Mizoram polity, history, geography, economy, ethics and essay writing.', paper: 'I' },
    { kicker: 'Optional & Language', h: 'Optional subjects & Mizo', text: 'Subject-specific descriptive papers and qualifying Mizo language paper where applicable.', paper: 'II' },
  ],
  mockIntro: 'MCS Mains is primarily descriptive written papers. Timed MCQ practice covers objective questions only; open Past papers to practise essay, GS and optional writing prompts.',
  syllabusNote: 'MPSC Combined Competitive Mains (written descriptive stage for MCS, MPS, MFAS & allied Group A/B Gazetted services). Earlier-scheme optional and GS prompts are preserved alongside the 2025 MCS CCE Rules.',
  legacyArchive: {
    yearsSpan: '2014–2023',
    lastYear: 2023,
    note: 'Includes earlier-scheme MCS Mains compulsory and optional papers (2014–2023). All historical questions and prompts are preserved for practice alongside the 2025 MCS CCE Rules.',
  },
}

const MES_SECTIONS: SyllabusSection[] = [
  {
    code: 'GE',
    name: 'General English (Compulsory)',
    detail: '100 marks · 3 hours · Conventional written paper',
    syllabusSummary: 'Official MES Regulations 2013: Comprehension (20), Précis writing (20), Usage & vocabulary (40), and Short essay (20).',
    paper: 'I',
    subjectId: 'english',
    marks: 100,
  },
  {
    code: 'GS',
    name: 'General Studies (Compulsory)',
    detail: '100 marks · 3 hours · Objective paper',
    syllabusSummary: 'Official MES Regulations 2013: General awareness relevant to an engineering career, socio-economic issues, Indian & Mizoram polity, history, geography and science.',
    paper: 'I',
    subjectId: 'gk-gs',
    marks: 100,
  },
  {
    code: 'TECH',
    name: 'Branch Technical Papers I, II & III',
    detail: '3 × 200 marks = 600 marks · 3 hrs each (100 MCQ + 100 short answers)',
    syllabusSummary: 'Covers all 7 MES engineering branches (Civil, Mechanical, Electrical, Electronics & Comm., Computer & IT, Architecture, Agricultural). Open the Syllabus tab for unit-by-unit topics.',
    paper: 'II',
    staticTopics: [
      'Technical Paper I (200 marks · 3 hours)',
      'Technical Paper II (200 marks · 3 hours)',
      'Technical Paper III (200 marks · 3 hours)',
    ],
    marks: 600,
  },
]

const MES_CONFIG: ExamConfig = {
  id: 'mes',
  title: 'Mizoram Engineering Service (MES)',
  shortTitle: 'MES',
  subtitle: 'Combined Competitive Examination · Mizoram Public Service Commission',
  facts: [
    { v: '5 papers', l: '2 Compulsory + 3 Technical · 3 hrs each' },
    { v: '800 + 100', l: 'Written + Personal Interview (900 total)' },
    { v: '7 branches', l: 'Civil, Mech, Elec, ECE, CS & IT, Arch, Agri' },
    { v: '2013 / 2012', l: 'Regulations 2013 (Current) & Legacy 2012' },
  ],
  paperCards: [
    {
      kicker: 'Compulsory · 200 marks',
      h: 'General English (100) & General Studies (100)',
      text: '3 hours per paper for all 7 branches: Conventional written General English and objective General Studies.',
      paper: 'I',
    },
    {
      kicker: 'Branch Technical · 600 marks',
      h: 'Technical Papers I, II & III (200 each)',
      text: '3 hours each (100 objective + 100 short answers up to 5 marks each) + Personal Interview (100 marks) under Regulations 2013.',
      paper: 'II',
    },
  ],
  sections: MES_SECTIONS,
  mockIntro: 'Timed MCQ practice from Mizoram Engineering Service (MES) General Studies, English and branch technical objective papers (−⅓ negative marking where applicable).',
  marking: { right: 2, wrong: 2 / 3 },
  syllabusNote: 'Official Mizoram Engineering Service (Competitive Examination) Regulations, 2013 (Gazette Ex-507/2013) covering 7 engineering branches, alongside the archived Legacy January 2012 P&E scheme.',
  officialSyllabus: {
    label: 'Official Mizoram Engineering Service (MES) Regulations & Syllabus (PDF)',
    pdfUrl: '/syllabi/mes-regulations.pdf',
    noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
    checkedOn: 'Dec 2026',
  },
  currentPatternFromYear: 2025,
}

export const CONFIGS: Record<string, ExamConfig> = {
  mes: MES_CONFIG,
  udc: UDC_CONFIG,
  assistant: UDC_CONFIG,
  'assistant-udc-combined': UDC_CONFIG,
  'combined-non-gazetted': UDC_CONFIG,
  'aao-t-w-aaao-field-facilitator-2': GROUP_B_NG_CONFIG,
  'si-receptionist-combined': UDC_CONFIG,
  'sub-inspector-fcs-ca': UDC_CONFIG,
  'combined-prelims': PRELIMS_CONFIG,
  'mcs-main': MCS_MAINS_CONFIG,
  acf: ACF_CONFIG,
  ldc: LDC_CONFIG,
  'group-b-non-gazetted': GROUP_B_NG_CONFIG,
  'junior-accounts-officer': {
    ...GROUP_B_NG_CONFIG,
    mockIntro: 'Timed practice from Junior Accounts Officer (JAO) General English, GK, Arithmetic & Reasoning MCQs (−⅓ negative marking on wrong answers).',
    syllabusNote: 'Follows the MPSC Group ‘B’ Non-Gazetted General Competitive Examination guidelines alongside the post-specific Junior Accounts Officer (JAO) Transport syllabus PDF linked below.',
    officialSyllabus: {
      label: 'Official Junior Accounts Officer (JAO) Syllabus (PDF)',
      pdfUrl: '/syllabi/jao-transport.pdf',
      noticeUrl: 'https://mpsc.mizoram.gov.in/page/direct-syllabus',
      checkedOn: 'Dec 2026',
    },
  },
  'group-b-gazetted': GROUP_B_GAZ_CONFIG,
  'cooperative-audit-officer': {
    ...GROUP_B_GAZ_CONFIG,
    paperCards: [
      {
        kicker: 'General English & Essay · 200 marks',
        h: 'General English (100) & General Essay (100)',
        text: 'General English (76 MCQ + 24 Written) and General Essay (2 essays × 50 marks, 1000–1200 words each).',
        paper: 'I',
        sectionPath: 'general-english',
      },
      {
        kicker: 'General Studies · 600 marks',
        h: 'GS Papers I, II & III (200 each) + Interview (100)',
        text: 'GS-I (Modern History & Current Events), GS-II (Polity, Economy & Geography), GS-III (Science, Mizoram Heritage & Aptitude). −⅓ negative on MCQs.',
        paper: 'II',
      },
    ],
    mockIntro: 'Timed practice from Cooperative Audit Officer (CAO) General English and GS I–III MCQs (−⅓ negative marking on wrong answers).',
    syllabusNote: 'Follows the MPSC General Competitive Examination Syllabus for Gazetted Posts (Notification dt. 27 Feb 2026: 800 Written + 100 Interview; −⅓ negative on MCQs). Earlier 2022 CAO papers remain preserved for practice.',
  },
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
  /** Plain-English toggle label shown to learners (e.g. "Include UDC papers"). */
  toggleLabel: string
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
    const isAssistant = collectionId === 'assistant'
    return {
      id: 'mpsc-clerical-combined',
      label: 'Combined Non-Gazetted · UDC & Assistant',
      sharedPoolIds: CLERICAL_COMBINED_CORE,
      companionPaperIds: CLERICAL_COMBINED_CORE.filter((x) => x !== collectionId),
      sourceLabels: CLERICAL_SOURCE_LABELS,
      toggleLabel: isAssistant ? 'Include UDC papers' : 'Include Assistant papers',
      note: isAssistant
        ? 'Same 2026 MPSC exam & syllabus as UDC — UDC past papers and questions are included automatically so you get the full practice bank.'
        : 'Same 2026 MPSC exam & syllabus as Assistant Grade — Assistant past papers and questions are included automatically.',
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
      toggleLabel: 'Include UDC & Assistant papers',
      note: 'Same MPSC Non-Gazetted common syllabus — UDC & Assistant common papers and questions are included automatically.',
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
  'cooperative-audit-officer': {
    label: 'Official MPSC Gazetted General Competitive Syllabus 2026 (PDF)',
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
  'aao-t-w-aaao-field-facilitator-2': {
    label: 'Official MPSC Group ‘B’ Non-Gazetted General Competitive Syllabus 2025 (PDF)',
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

/** Exams without a custom config automatically inherit the official MPSC
 *  Gazetted (Feb 2026) or Group 'B' Non-Gazetted (May/July 2025) syllabus
 *  structure and marking scheme alongside real collection counts. */
export function examConfig(
  c: CollectionDetail,
  hints?: { cadre?: 'gazetted' | 'non-gazetted' | 'lde'; technical?: boolean },
): ExamConfig {
  const known = CONFIGS[c.id]
  const ownSyllabus = OFFICIAL_SYLLABI[c.id]
  if (known) {
    return {
      ...known,
      id: c.id,
      ...(ownSyllabus && !known.officialSyllabus ? { officialSyllabus: ownSyllabus } : {}),
    }
  }
  const years = c.paper_list.map((p) => p.year).filter((y): y is number => typeof y === 'number')
  const minYear = years.length ? Math.min(...years) : null
  const maxYear = years.length ? Math.max(...years) : null
  const span = minYear != null && maxYear != null ? (minYear === maxYear ? String(minYear) : minYear + '–' + maxYear) : '—'
  const isLde = hints?.cadre === 'lde' || /\b(departmental|lde)\b/i.test(c.id.replace(/-/g, ' ') + ' ' + c.title)
  const mostlyDescriptive = c.questions >= 50 && c.scorable / c.questions < 0.45
  const isLegacyOnly = maxYear != null && maxYear <= 2022

  const facts: Fact[] = [
    { v: String(c.paper_list.length), l: c.paper_list.length === 1 ? 'past paper' : 'past papers' },
    { v: span, l: 'years covered' },
    { v: c.questions.toLocaleString('en-IN'), l: 'questions' },
    { v: c.scorable.toLocaleString('en-IN'), l: 'with a checked answer' },
  ]

  if (c.id.startsWith('ssc-')) {
    return {
      facts: [
        { v: String(c.paper_list.length), l: 'subject compilations' },
        { v: '895', l: 'SSC exam shifts' },
        { v: c.questions.toLocaleString('en-IN'), l: 'questions' },
        { v: c.scorable.toLocaleString('en-IN'), l: 'with a checked answer' },
      ],
      paperCards: [
        {
          kicker: 'General Studies · SSC Tier-I & Tier-II',
          h: 'History, Polity, Geography & Economy',
          text: 'Shift-tagged past questions across SSC CGL, CHSL, JE, MTS, CPO, GD, Selection Post & Stenographer examinations.',
          paper: 'I',
        },
        {
          kicker: 'General Science & Static GK',
          h: 'Physics, Chemistry, Biology, Computer & Static GK',
          text: 'Filter by SSC exam family (CHSL, CGL, JE, MTS, CPO, GD, Selection Post, Steno) and inspect every asked shift on each card.',
          paper: 'II',
        },
      ],
      mockIntro: 'Timed General Awareness practice drawn from verified SSC past-shift questions (+2 marks right, −0.50 negative marking per standard SSC Tier-I rules).',
      marking: { right: 2, wrong: 0.5 },
      syllabusNote: 'Compiled from official SSC General Awareness past examination shifts (CGL, CHSL, JE, MTS, CPO, GD, Selection Post & Stenographer). See the SSC Guide for full Tier-I/Tier-II exam schemes and official syllabi.',
      officialSyllabus: ownSyllabus,
    }
  }

  if (isLde) {
    return {
      facts,
      paperCards: [],
      mockIntro: mostlyDescriptive
        ? 'This departmental exam includes mostly descriptive written papers. Timed MCQ practice covers its objective questions; open Past papers for written prompts.'
        : "Timed practice with this departmental exam's past questions.",
      syllabusNote: 'MPSC Limited Departmental Examination (LDE · Promotion) for serving Government of Mizoram staff. Direct recruitment aspirants should use the direct exam module.',
      officialSyllabus: ownSyllabus,
      legacyArchive: isLegacyOnly
        ? {
            yearsSpan: span,
            lastYear: maxYear,
            note: `Past papers here are from ${span} departmental sittings. All historical questions and answers are preserved for practice — check the latest MPSC LDE notification for any rule updates.`,
          }
        : undefined,
    }
  }

  const isGazetted = hints?.cadre === 'gazetted'
  const isTechnical = Boolean(hints?.technical)
  const officialSyllabus =
    ownSyllabus || (isGazetted ? OFFICIAL_SYLLABI['group-b-gazetted'] : OFFICIAL_SYLLABI['group-b-non-gazetted'])
  const schemeCutYear = isGazetted && maxYear != null && maxYear >= 2026 ? 2026 : 2025
  const currentPatternFromYear =
    !isLegacyOnly && minYear != null && maxYear != null && minYear < schemeCutYear && maxYear >= schemeCutYear
      ? schemeCutYear
      : undefined
  const legacyArchive: LegacyArchiveInfo | undefined = isLegacyOnly
    ? {
        yearsSpan: span,
        lastYear: maxYear,
        note: `Stored past papers are from an earlier scheme (${span}). MPSC revised Gazetted & Group ‘B’ Non-Gazetted exam patterns in 2025–2026 — all historical questions and answers are kept here for practice, and the current MPSC reference syllabus is linked below.`,
      }
    : undefined

  if (isLegacyOnly) {
    return {
      facts,
      paperCards: [],
      mockIntro: mostlyDescriptive
        ? 'These earlier-scheme papers include descriptive written prompts. Timed MCQ practice covers objective questions; open Past papers to read written prompts.'
        : 'Timed practice using earlier-scheme past questions and checked answers from this exam.',
      syllabusNote: isGazetted
        ? `Earlier-scheme Gazetted past papers (${span}). Future recruitments generally follow the MPSC Gazetted guidelines (Notification dt. 27 Feb 2026), subject to post-specific Recruitment Rules.`
        : `Earlier-scheme Non-Gazetted past papers (${span}). Future recruitments generally follow the MPSC Group ‘B’ Non-Gazetted guidelines (Notification dt. 27 May 2025), subject to post-specific Recruitment Rules.`,
      officialSyllabus,
      legacyArchive,
    }
  }

  if (isGazetted && isTechnical) {
    return {
      facts,
      paperCards: [
        {
          kicker: 'Common Papers · 200 marks',
          h: 'General English (100) & General Studies (100)',
          text: 'Shared across MPSC Gazetted Technical Competitive Examinations: General English (76 MCQ + 24 Written) and General Studies MCQ (incl. 16 marks Mizo Culture & Heritage).',
          paper: 'I',
        },
        {
          kicker: 'Technical Subject · 600 marks',
          h: 'Technical Subject Papers I, II & III (200 each)',
          text: '3 hours per paper · 50% MCQ (−⅓ negative) + 50% Conventional written · Personal Interview (100 marks).',
          paper: 'II',
        },
      ],
      mockIntro: mostlyDescriptive
        ? 'Timed MCQ practice covers objective questions from Common & Technical papers (−⅓ negative). Open Past papers for conventional written prompts.'
        : 'Timed practice from past MPSC Gazetted Technical MCQs (−⅓ negative marking on wrong answers).',
      marking: { right: 2, wrong: 2 / 3 },
      syllabusNote: 'Follows the MPSC Technical Competitive Examination pattern for Gazetted Posts (Notification dt. 27 Feb 2026: General English 100 + General Studies 100 + Technical Papers I–III 600 + Interview 100; −⅓ negative on MCQs), subject to post-specific Recruitment Rules.',
      officialSyllabus,
      currentPatternFromYear,
    }
  }

  if (isGazetted && !isTechnical) {
    return {
      facts,
      paperCards: [
        {
          kicker: 'General Competitive · Gazetted',
          h: 'General English (100), Essay (100) & GS Papers I–III (600)',
          text: 'GS Paper-I (Modern History & Current Events), GS Paper-II (Polity, Economy & Geography), GS Paper-III (Science, Mizoram Heritage & Aptitude).',
          paper: 'I',
        },
        {
          kicker: 'Exam Rules · 2026 Guidelines',
          h: '800 Written + 100 Interview · −⅓ negative on MCQs',
          text: '3 hours per paper; GS Papers I–III split 50% MCQ and 50% conventional written (subject to post-specific rules).',
          paper: 'II',
        },
      ],
      mockIntro: mostlyDescriptive
        ? 'Timed MCQ practice covers objective questions (−⅓ negative). Open Past papers for conventional GS & Essay written prompts.'
        : 'Timed practice from past MPSC Gazetted General MCQs (−⅓ negative marking on wrong answers).',
      marking: { right: 2, wrong: 2 / 3 },
      syllabusNote: 'Follows the MPSC General Competitive Examination pattern for Gazetted Posts (Notification dt. 27 Feb 2026: 800 Written + 100 Interview; −⅓ negative on MCQs), subject to post-specific Recruitment Rules.',
      officialSyllabus,
      currentPatternFromYear,
    }
  }

  if (!isGazetted && isTechnical) {
    return {
      facts,
      paperCards: [
        {
          kicker: 'Common Papers · 200 marks',
          h: 'Paper-I General English (100) & Paper-II GK (100)',
          text: 'Paper-I (3 hrs: 60 MCQ + 40 Written) and Paper-II General Knowledge MCQ (2 hrs · 8 units incl. 16 marks Mizo Culture & Heritage).',
          paper: 'I',
        },
        {
          kicker: 'Technical Subject · 400 marks',
          h: 'Paper-III & Paper-IV Technical Subject (200 each)',
          text: '2 hours each (MCQ with −⅓ negative marking) + Personal Interview (75 marks) = 675 total marks.',
          paper: 'II',
        },
      ],
      mockIntro: 'Timed practice from past MPSC Group B Non-Gazetted Technical MCQs (−⅓ negative marking on wrong answers).',
      marking: { right: 2, wrong: 2 / 3 },
      syllabusNote: 'Follows the MPSC Technical Competitive Examination pattern for Group ‘B’ Non-Gazetted Posts (Notification dt. 27 May 2025: 600 Written + 75 Interview; −⅓ negative on MCQs), subject to post-specific Recruitment Rules.',
      officialSyllabus,
      currentPatternFromYear,
    }
  }

  return {
    facts,
    paperCards: [
      {
        kicker: 'Paper-I · 100 marks · 3 hours',
        h: 'General English (60 MCQ + 40 Written)',
        text: 'Grammar (20), Vocabulary (20), Sentence Formation (20) MCQs + Précis, Letter, Comprehension & Essay (40 written).',
        paper: 'I',
      },
      {
        kicker: 'Paper-II · 200 marks · 2 hours',
        h: 'GK (100), Simple Arithmetic (60) & Reasoning (40)',
        text: 'MCQ with −⅓ negative marking + Personal Interview (37.5 marks) = 337.5 total marks.',
        paper: 'II',
      },
    ],
    mockIntro: 'Timed practice from past MPSC Group B Non-Gazetted General MCQs (−⅓ negative marking on wrong answers).',
    marking: { right: 2, wrong: 2 / 3 },
    syllabusNote: 'Follows the MPSC General Competitive Examination pattern for Group ‘B’ Non-Gazetted Posts (Notification dt. 27 May 2025 & Amendment dt. 15 July 2025: 300 Written + 37.5 Interview; −⅓ negative on MCQs), subject to post-specific Recruitment Rules.',
    officialSyllabus,
    currentPatternFromYear,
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
    siblings: [
      { id: 'group-b-non-gazetted', rel: 'umbrella', note: 'Follows the 2025 MPSC Group B Non-Gazetted General Competitive syllabus (English, GK, Arithmetic & Reasoning).' },
      { id: 'udc', rel: 'overlap', note: 'Shares General English, GK, Arithmetic and Reasoning practice.' },
      { id: 'junior-accounts-officer', rel: 'overlap', note: 'Related Finance & Accounts recruitment under MPSC.' },
    ],
  },
  'junior-accounts-officer': {
    siblings: [
      { id: 'group-b-non-gazetted', rel: 'umbrella', note: 'Shares MPSC Group B Non-Gazetted General English, GK, Arithmetic and Reasoning papers.' },
      { id: 'aao-t-w-aaao-field-facilitator-2', rel: 'overlap', note: 'Related Accounts Officer recruitment with overlapping General papers.' },
      { id: 'udc', rel: 'overlap', note: 'Shares General English, GK, Arithmetic and Reasoning practice.' },
    ],
  },
  'cooperative-audit-officer': {
    siblings: [
      { id: 'group-b-gazetted', rel: 'umbrella', note: 'Follows the 2026 MPSC Gazetted General Competitive syllabus (English, Essay & GS Papers I–III).' },
      { id: 'combined-prelims', rel: 'overlap', note: 'Shares General Studies, Indian Polity, Economy, History and Mizoram GK topics.' },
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

const BOILERPLATE_EXAM_RE =
  /^(?:mizoram public service commission\s*[-–—:]?\s*)?(?:general|technical|combined|limited)?\s*(?:departmental\s+)?(?:competitive\s+)?examinations?\s+(?:for|of)\b/i

const PRESERVED_ACRONYMS = new Set([
  'MPSC', 'MCS', 'MES', 'UDC', 'LDC', 'AAO', 'AAAO', 'JAO', 'CAO', 'LESO', 'ITI', 'GAD', 'MSLSA',
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
  'GS', 'GK', 'CS', 'IT', 'PWD', 'PHE', 'MHS', 'ACF', 'JE', 'MVI', 'CDPO', 'LDE',
  'MCQ', 'MCQS', 'PDF', 'SI', 'ASI', 'ATO', 'GDMO', 'SCERT', 'UPSC', 'SSC', 'MZU',
  'FCS', 'CA', 'FW', 'DP', 'AR', 'LR', 'AH', 'TW', 'AE', 'EE', 'SE', 'JR', 'SR', 'GR',
])

const TITLE_CASE_MINOR = new Set([
  'of', 'for', 'the', 'and', 'in', 'on', 'to', 'by', 'at', 'under', 'with', 'from', 'a', 'an', 'or', 'as', 'into',
])

export function normalizePaperNumber(raw?: string | null): string | null {
  if (!raw) return null
  const stripped = raw.trim().replace(/^paper[\s\-–—.:]*/i, '').trim()
  if (!stripped) return null
  if (/^[ivx]+$/i.test(stripped)) return stripped.toUpperCase()
  return stripped
}

function titleCaseToken(token: string, forceCap: boolean): string {
  // Handle compound tokens split by / or - or &
  if (/[/-]|&/.test(token)) {
    const parts = token.split(/([/-]|&)/)
    let firstPart = true
    return parts
      .map((part) => {
        if (part === '/' || part === '-' || part === '&') return part
        if (!part) return part
        const res = titleCaseSimpleWord(part, forceCap && firstPart)
        firstPart = false
        return res
      })
      .join('')
  }
  return titleCaseSimpleWord(token, forceCap)
}

function titleCaseSimpleWord(word: string, forceCap: boolean): string {
  const m = word.match(/^([^A-Za-z0-9]*)([A-Za-z0-9']+)([^A-Za-z0-9]*)$/)
  if (!m) return word
  const [, lead, core, trail] = m
  const upper = core.toUpperCase()
  const lower = core.toLowerCase()
  if (PRESERVED_ACRONYMS.has(upper)) {
    return lead + (upper === 'MCQS' ? 'MCQs' : upper) + trail
  }
  if (!forceCap && TITLE_CASE_MINOR.has(lower)) {
    return lead + lower + trail
  }
  return lead + lower.charAt(0).toUpperCase() + lower.slice(1) + trail
}

export function normalizePaperDisplayTitle(raw: string): string {
  const typoFixed = raw.replace(/\bfac(?:i|a)latator\b/gi, (m) =>
    m === m.toUpperCase() ? 'FACILITATOR' : m[0] === 'f' ? 'facilitator' : 'Facilitator',
  )
  const letters = typoFixed.replace(/[^A-Za-z]/g, '')
  const upperLetters = typoFixed.replace(/[^A-Z]/g, '')
  const isShoutingCaps = letters.length >= 10 && upperLetters.length / letters.length >= 0.72
  if (!isShoutingCaps) return typoFixed

  const words = typoFixed.split(/(\s+)/)
  let prevBoundary = true
  return words
    .map((chunk) => {
      if (!chunk || /^\s+$/.test(chunk)) return chunk
      if (/^[-–—·:|()]+$/.test(chunk)) {
        prevBoundary = true
        return chunk
      }
      const next = titleCaseToken(chunk, prevBoundary)
      prevBoundary = /[:–—·(]$/.test(chunk)
      return next
    })
    .join('')
}

function cleanPaperFileStem(paperId: string): string {
  const leaf = paperId.split('/').pop() || paperId
  return leaf
    .replace(/\.+pdf$/i, '')
    .replace(/^\d+\s*[.)\-–—]\s*/, '')
    .replace(/\(\s*series[\s_-]*[a-d]\s*\)/gi, '')
    .replace(/[-–—,\s]*series[\s_-]*[a-d]\b/gi, '')
    .replace(/_/g, ' ')
    .replace(/\s*\.\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function cleanPaperBase(p: CollectionPaper): string {
  const rawLabel = (p.paper_label || '').replace(/\s*·\s*\d{4}\s*$/, '').trim()
  const rawTitle = (p.title || '').replace(/\s*·\s*\d{4}\s*$/, '').trim()

  // Prefer explicit curated display_title when it enriches a short paper_label (e.g. "Agronomy (Optional)").
  if (rawLabel && rawTitle && rawTitle.length <= 68 && !BOILERPLATE_EXAM_RE.test(rawTitle)) {
    if (rawTitle.toLowerCase().startsWith(rawLabel.toLowerCase()) && rawTitle.length > rawLabel.length) {
      return rawTitle
    }
  }
  if (rawLabel) return rawLabel

  // Strip verbose MPSC boilerplate exam headers that otherwise truncate identically before the paper/subject name.
  if (rawTitle && (BOILERPLATE_EXAM_RE.test(rawTitle) || rawTitle.length > 88)) {
    const dashParts = rawTitle.split(/\s+[-–—]\s+/).map((s) => s.trim()).filter(Boolean)
    const tail = dashParts.length >= 2 ? dashParts[dashParts.length - 1] : ''
    const tailLooksDistinctive =
      tail.length >= 4 &&
      tail.length <= 72 &&
      !BOILERPLATE_EXAM_RE.test(tail) &&
      !/^government of mizoram$/i.test(tail) &&
      !/^(?:under|for recruitment)\b/i.test(tail)
    if (tailLooksDistinctive) {
      // Combine preceding Paper-I / subject chunk if tail is just "Paper II"
      if (/^paper[\s-]*[IVX0-9]+$/i.test(tail) && dashParts.length >= 3) {
        const prev = dashParts[dashParts.length - 2]
        if (prev.length <= 50 && !BOILERPLATE_EXAM_RE.test(prev)) return `${prev} · ${tail}`
      }
      return tail
    }
    const stem = cleanPaperFileStem(p.id)
    if (stem && stem.length >= 4 && !/^\d+$/.test(stem)) {
      return stem
    }
    if (p.subject && p.subject.trim()) return p.subject.trim()
  }

  return rawTitle || cleanPaperFileStem(p.id) || p.id
}

export function paperTitle(p: CollectionPaper, examId: string): { title: string; detail: string } {
  const n = normalizePaperNumber(p.paper_number)
  if (examId === 'combined-prelims') {
    const isPaper2 = n === 'II' || p.section_path === 'aptitude'
    return isPaper2
      ? { title: 'Paper II · Aptitude Tests', detail: (p.questions || 100) + ' questions · 2 hours · 33% qualifying' }
      : { title: 'Paper I · General Studies', detail: (p.questions || 100) + ' questions · 2 hours · counts for rank' }
  }
  const base = normalizePaperDisplayTitle(cleanPaperBase(p))
  const short = base.length > 90 ? base.slice(0, 88) + '…' : base
  const parts =
    p.questions === 0 && p.source_pdf_url
      ? ['Original PDF · Written paper']
      : [p.questions + ' questions']
  if (p.duration_minutes) parts.push(Math.round(p.duration_minutes / 6) / 10 + ' hours')
  if (p.descriptive) parts.push(p.descriptive + ' written')
  const named = /^paper[\s\-–—]*(?:[IVX]+|\d)\b/i.test(short)
  return { title: (n && !named ? 'Paper ' + n + ' · ' : '') + short, detail: parts.join(' · ') }
}

/* ---------- Syllabus topics ---------- */

export interface ResolvedTopic {
  id: string
  title: string
  questions: number
  /** Subject id owning this topic, used for Practice deep links. */
  subjectId?: string
  /** Optional API section_path (e.g. 'gs' | 'aptitude') to keep Practice paper-scoped. */
  sectionPath?: string
  /** When true, Practice opens the whole subject instead of filtering by topic_id. */
  wholeSubject?: boolean
}

export interface ResolvedSection extends SyllabusSection {
  topics: ResolvedTopic[]
  questions: number
  /** Distinguishes technical branch units from base common papers in Group B technical views. */
  group?: 'technical' | 'common'
  /** Optional display label for the paper/branch owning this section. */
  paperLabel?: string
}

export function sectionPracticeParams(s: ResolvedSection): Record<string, string> | null {
  if (s.practiceParams) return { ...s.practiceParams }
  if (!s.subjectId && !s.subjectIds?.length) return null
  const out: Record<string, string> = {}
  if (s.sectionPath) out.section = s.sectionPath
  if (s.subjectId) out.subject_id = s.subjectId
  else if (s.subjectIds?.length) out.secs = s.subjectIds.join(',')
  if (s.topicIds?.length === 1) out.topic_id = s.topicIds[0]
  else if (s.topicIds && s.topicIds.length > 1) out.topics = s.topicIds.join(',')
  return out
}

export function sectionPracticeHref(examId: string, s: ResolvedSection): string {
  const params = sectionPracticeParams(s)
  if (!params) return `/exams/${encodeURIComponent(examId)}?view=syllabus`
  const qs = new URLSearchParams({ view: 'practice', ...params })
  return `/exams/${encodeURIComponent(examId)}?${qs.toString()}#exam-question-browser`
}

function orderTopicsForSection(subjectId: string | undefined, items: ResolvedTopic[]) {
  if (subjectId !== 'gk-gs') return items
  // Keep Mizoram GK prominent on MPSC exams instead of burying it at the bottom by raw count.
  const idx = items.findIndex((t) => t.id === 'mizoram' || /\bmizoram\b/i.test(t.title))
  if (idx <= 0) return items
  return [items[idx], ...items.slice(0, idx), ...items.slice(idx + 1)]
}

export function resolveSections(
  cfg: ExamConfig,
  topics: ExamStudyTopics | null,
  sectionTopics?: Record<string, ExamStudyTopics | null>,
): ResolvedSection[] {
  const fallbackSubjects = topics?.subjects || []
  if (cfg.sections) {
    return cfg.sections.map((s) => {
      const scoped = s.sectionPath && sectionTopics && sectionTopics[s.sectionPath] ? sectionTopics[s.sectionPath]!.subjects : fallbackSubjects
      const exclude = new Set(s.excludeTopicIds || [])

      if (s.topicIds && s.topicIds.length > 0) {
        const wanted = new Set(s.topicIds)
        const matched: ResolvedTopic[] = []
        const seen = new Set<string>()
        for (const subj of scoped) {
          for (const t of subj.topics) {
            if (!wanted.has(t.id) || exclude.has(t.id) || seen.has(t.id)) continue
            seen.add(t.id)
            matched.push({
              id: t.id,
              title: t.title,
              questions: t.questions,
              subjectId: subj.id,
              sectionPath: s.sectionPath,
            })
          }
        }
        // Preserve official topicIds ordering when multiple topics belong to one unit.
        matched.sort((a, b) => s.topicIds!.indexOf(a.id) - s.topicIds!.indexOf(b.id))
        const matchedSum = matched.reduce((acc, t) => acc + t.questions, 0)
        // If this unit also owns an entire subject (e.g. Mizo) with untagged questions, reflect the full subject total.
        const ownSubj = s.subjectId && !s.subjectIds?.length && s.subjectId !== 'gk-gs' && s.subjectId !== 'reasoning-and-aptitude'
          ? scoped.find((x) => x.id === s.subjectId)
          : undefined
        const total = ownSubj ? Math.max(matchedSum, ownSubj.questions) : matchedSum
        const finalTopics: ResolvedTopic[] = [...matched]
        if (ownSubj && ownSubj.questions > matchedSum) {
          finalTopics.unshift({
            id: `unit:${s.code}`,
            title: `${s.name} (all past questions)`,
            questions: ownSubj.questions,
            subjectId: ownSubj.id,
            sectionPath: s.sectionPath,
            wholeSubject: true,
          })
        } else if (finalTopics.length === 0) {
          finalTopics.push({
            id: `unit:${s.code}`,
            title: s.name,
            questions: 0,
            subjectId: s.subjectId,
            sectionPath: s.sectionPath,
            wholeSubject: true,
          })
        }
        return { ...s, questions: total, topics: finalTopics }
      }

      const subj = s.subjectId ? scoped.find((x) => x.id === s.subjectId) : undefined
      return {
        ...s,
        questions: subj?.questions || 0,
        topics: subj
          ? orderTopicsForSection(
              s.subjectId,
              subj.topics
                .filter((t) => !exclude.has(t.id))
                .map((t) => ({ id: t.id, title: t.title, questions: t.questions, subjectId: subj.id, sectionPath: s.sectionPath })),
            )
          : (s.staticTopics || []).map((t) => ({ id: 'static:' + t, title: t, questions: 0 })),
      }
    })
  }
  // Generic exams: one section per subject that has more than a stray question.
  return fallbackSubjects
    .filter((s) => s.questions >= 5)
    .map((s, i) => ({
      code: String(i + 1).padStart(2, '0'),
      name: s.title,
      detail: s.questions.toLocaleString('en-IN') + ' questions in past papers',
      paper: 'I' as const,
      subjectId: s.id,
      questions: s.questions,
      topics: orderTopicsForSection(
        s.id,
        s.topics.map((t) => ({ id: t.id, title: t.title, questions: t.questions, subjectId: s.id })),
      ),
    }))
}

/* ---------- Dynamic Group B Technical Syllabus Units ---------- */

export const DYNAMIC_TECH_GROUP_B_EXAMS = new Set<string>([
  'group-b-non-gazetted',
  'group-b-gazetted',
])

export function isGroupBTechnicalBranchActive(
  examId: string | null | undefined,
  activeBranchKey: string | null | undefined,
): boolean {
  return Boolean(
    examId &&
      DYNAMIC_TECH_GROUP_B_EXAMS.has(examId) &&
      activeBranchKey &&
      activeBranchKey !== 'common' &&
      activeBranchKey !== 'all',
  )
}

function formatTechnicalSubjectLabel(title: string | undefined, subjectId: string): string {
  const clean = (title || '').trim()
  if (clean) return clean
  return subjectId
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * Builds dynamic technical syllabus sections for Group B Non-Gazetted & Gazetted
 * when a learner switches to a Technical branch (`engineering-trades`,
 * `medical-health`, `agriculture-allied`, `departmental`, etc.).
 *
 * Strictly separates branch technical subjects from base Common Paper subjects
 * declared in `cfg.sections` so technical disciplines (e.g. electrical-engineering,
 * civil-engineering, nursing, agriculture, law) are never hidden behind 0-Q common cards.
 */
export function buildDynamicTechnicalSections(
  topics: ExamStudyTopics | null,
  cfg: ExamConfig,
  activeBranchKey: string | null | undefined,
  includeCommon: boolean,
  branchLabel?: string,
  sectionTopics?: Record<string, ExamStudyTopics | null>,
): ResolvedSection[] {
  if (!isGroupBTechnicalBranchActive(cfg.id, activeBranchKey)) {
    return resolveSections(cfg, topics, sectionTopics)
  }

  // Match strictly against subject IDs declared in the exam's base Common Paper sections.
  const commonSubjectIds = new Set<string>()
  for (const s of cfg.sections || []) {
    if (s.subjectId) commonSubjectIds.add(s.subjectId)
    if (s.subjectIds) {
      for (const sid of s.subjectIds) commonSubjectIds.add(sid)
    }
  }

  const resolvedCommon = (): ResolvedSection[] =>
    resolveSections(cfg, topics, sectionTopics)
      .filter((s) => !topics || s.questions > 0 || (s.staticTopics && s.staticTopics.length > 0))
      .map((s) => ({
        ...s,
        group: 'common' as const,
      }))

  if (!topics) {
    // Graceful fallback while study-topics are still loading.
    return includeCommon ? resolvedCommon() : []
  }

  const paperHeading = (branchLabel || '').trim() || 'Technical Paper'
  const examLabel = cfg.id === 'group-b-gazetted' ? 'MPSC Group B Gazetted' : 'MPSC Group B Non-Gazetted'

  const technicalSubjects = (topics.subjects || [])
    .filter((subj) => subj.questions > 0 && !commonSubjectIds.has(subj.id))
    .sort((a, b) => {
      if (b.questions !== a.questions) return b.questions - a.questions
      return formatTechnicalSubjectLabel(a.title, a.id).localeCompare(formatTechnicalSubjectLabel(b.title, b.id))
    })

  const techSections: ResolvedSection[] = technicalSubjects.map((subj, idx) => {
    const label = formatTechnicalSubjectLabel(subj.title, subj.id)
    const mappedTopics: ResolvedTopic[] = (subj.topics || [])
      .filter((t) => t.questions > 0)
      .map((t) => ({
        id: t.id,
        title: t.title,
        questions: t.questions,
        subjectId: subj.id,
      }))

    const finalTopics: ResolvedTopic[] =
      mappedTopics.length > 0
        ? mappedTopics
        : [
            {
              id: `unit:TECH-${idx + 1}`,
              title: `${label} (all past questions)`,
              questions: subj.questions,
              subjectId: subj.id,
              wholeSubject: true,
            },
          ]

    return {
      code: `T·${String(idx + 1).padStart(2, '0')}`,
      name: label,
      detail: `${paperHeading} · ${subj.questions.toLocaleString('en-IN')} past-paper questions`,
      syllabusSummary: `${paperHeading} unit derived from ${examLabel} technical papers.`,
      paper: 'I' as const,
      paperLabel: paperHeading,
      subjectId: subj.id,
      practiceParams: { subject_id: subj.id },
      questions: subj.questions,
      topics: finalTopics,
      group: 'technical' as const,
    }
  })

  if (includeCommon) {
    return [...techSections, ...resolvedCommon()]
  }
  return techSections
}

/* ---------- MES 7-Branch Official Guide Mapping ---------- */

export interface MesGuideBranchMeta {
  /** Key used inside mes.json (`branches[*].id` & `syllabus[*].branchId`). */
  guideId: string
  /** Key used in examTracks.ts / URL `?branch=` parameter. */
  trackKey: string
  title: string
  short: string
}

export const MES_GUIDE_BRANCHES: MesGuideBranchMeta[] = [
  { guideId: 'civil', trackKey: 'civil', title: 'Civil Engineering', short: 'Civil' },
  { guideId: 'mechanical', trackKey: 'mechanical', title: 'Mechanical Engineering', short: 'Mechanical' },
  { guideId: 'electrical', trackKey: 'electrical', title: 'Electrical Engineering', short: 'Electrical' },
  { guideId: 'electronics', trackKey: 'electronics', title: 'Electronics & Communication Engineering', short: 'Electronics' },
  { guideId: 'computer', trackKey: 'computer-it', title: 'Computer Science & Engineering', short: 'CS & IT' },
  { guideId: 'architecture', trackKey: 'architecture', title: 'Architecture', short: 'Architecture' },
  { guideId: 'agricultural', trackKey: 'agricultural', title: 'Agricultural Engineering', short: 'Agricultural' },
]

const MES_TRACK_TO_GUIDE_MAP: Record<string, string> = {
  civil: 'civil',
  mechanical: 'mechanical',
  electrical: 'electrical',
  electronics: 'electronics',
  'computer-it': 'computer',
  computer: 'computer',
  architecture: 'architecture',
  agricultural: 'agricultural',
  'agriculture-allied': 'agricultural',
}

const MES_GUIDE_TO_TRACK_MAP: Record<string, string> = {
  civil: 'civil',
  mechanical: 'mechanical',
  electrical: 'electrical',
  electronics: 'electronics',
  computer: 'computer-it',
  architecture: 'architecture',
  agricultural: 'agricultural',
}

/** Map an ExamModule / examTracks branch key (e.g. `computer-it`, `all`, `null`) to a `mes.json` branch id. */
export function trackBranchToMesBranch(trackBranchKey: string | null | undefined): string {
  if (!trackBranchKey || trackBranchKey === 'all' || trackBranchKey === 'common') return 'civil'
  return MES_TRACK_TO_GUIDE_MAP[trackBranchKey] || 'civil'
}

/** Map a `mes.json` branch id (e.g. `computer`) back to an ExamModule / examTracks branch key (`computer-it`). */
export function mesBranchToTrackBranch(mesBranchId: string): string {
  return MES_GUIDE_TO_TRACK_MAP[mesBranchId] || mesBranchId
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
  { id: 'ldc', label: 'LDC', sections: garden(LDC_SECTIONS, 'gk-gs-science') },
  { id: 'combined-prelims', label: 'MCS Prelims', sections: garden(PRELIMS_GARDEN_SECTIONS, 'gk-gs') },
]

/** Exams that share UDC's syllabus open the UDC garden; LDC and Prelims open their own. */
export function gardenExamFor(collectionId: string | null | undefined): string {
  if (collectionId && CONFIGS[collectionId] === PRELIMS_CONFIG) return 'combined-prelims'
  if (collectionId === 'ldc') return 'ldc'
  return 'udc'
}
