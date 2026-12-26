import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'

const source = await fs.readFile(new URL('../src/lib/examModule.ts', import.meta.url), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const {
  examConfig,
  resolveSections,
  sectionPracticeHref,
  paperTitle,
  GARDEN_EXAMS,
} = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'))

const mockCollection = {
  id: 'combined-prelims',
  title: 'Mizoram Civil Services Prelims',
  paper_list: [],
  section_list: [],
  questions: 2915,
  scorable: 2915,
}

test('MCS Prelims config reflects official 2025 8 Paper I + 6 Paper II units and 100-question Paper II rule', () => {
  const cfg = examConfig(mockCollection)
  assert.equal(cfg.sections?.length, 14)
  assert.equal(cfg.sections?.filter((s) => s.paper === 'I').length, 8)
  assert.equal(cfg.sections?.filter((s) => s.paper === 'II').length, 6)
  assert.deepEqual(cfg.marking, { right: 2, wrong: 2 / 3 })
  assert.deepEqual(cfg.gate, { paper: 'II', pct: 0.33, of: 200 })

  const p2Card = cfg.paperCards.find((p) => p.paper === 'II')
  assert.ok(p2Card?.text.includes('100 questions'))
  assert.equal(p2Card?.sectionPath, 'aptitude')

  const p2Title = paperTitle({ id: 'p2', year: 2025, paper_number: 'II', section_path: 'aptitude', questions: 0 }, 'combined-prelims')
  assert.ok(p2Title.detail.includes('100 questions'))
  assert.ok(p2Title.detail.includes('33% qualifying'))
})

test('resolveSections isolates Paper I and Paper II counts when sectionTopics are provided', () => {
  const cfg = examConfig(mockCollection)
  const gsTopics = {
    subjects: [
      {
        id: 'gk-gs',
        title: 'General Studies',
        questions: 1462,
        topics: [
          { id: 'gk-gs:current-affairs', title: 'Current Affairs', questions: 220, subtopics: [] },
          { id: 'gk-gs:indian-history', title: 'Indian History', questions: 219, subtopics: [] },
          { id: 'gk-gs:geography', title: 'Geography', questions: 209, subtopics: [] },
          { id: 'gk-gs:indian-polity', title: 'Indian Polity', questions: 217, subtopics: [] },
          { id: 'gk-gs:indian-economy', title: 'Indian Economy', questions: 183, subtopics: [] },
          { id: 'gk-gs:environment', title: 'Environment', questions: 191, subtopics: [] },
          { id: 'gk-gs:science', title: 'Science', questions: 215, subtopics: [] },
        ],
      },
      {
        id: 'science',
        title: 'Science',
        questions: 215,
        topics: [
          { id: 'science/biology', title: 'Biology', questions: 98, subtopics: [] },
          { id: 'science/physics', title: 'Physics', questions: 71, subtopics: [] },
          { id: 'science/chemistry', title: 'Chemistry', questions: 46, subtopics: [] },
        ],
      },
      {
        id: 'mizo',
        title: 'Mizo',
        questions: 211,
        topics: [
          { id: 'mizo/society-and-culture', title: 'Mizo Society, Culture & Heritage', questions: 201, subtopics: [] },
          { id: 'mizo/literature', title: 'Literature', questions: 10, subtopics: [] },
        ],
      },
    ],
  }
  const aptTopics = {
    subjects: [
      {
        id: 'english',
        title: 'English',
        questions: 305,
        topics: [
          { id: 'english/comprehension', title: 'Comprehension', questions: 231, subtopics: [] },
          { id: 'english/vocabulary', title: 'Vocabulary', questions: 74, subtopics: [] },
        ],
      },
      {
        id: 'reasoning-and-aptitude',
        title: 'Reasoning and Aptitude',
        questions: 691,
        topics: [
          { id: 'reasoning-and-aptitude/verbal-reasoning', title: 'Verbal Reasoning', questions: 393, subtopics: [] },
          { id: 'reasoning-and-aptitude/non-verbal-reasoning', title: 'Non-verbal Reasoning', questions: 24, subtopics: [] },
          { id: 'reasoning-and-aptitude/interpersonal-and-communication', title: 'Interpersonal & Communication Skills', questions: 90, subtopics: [] },
          { id: 'reasoning-and-aptitude/decision-making-and-problem-solving', title: 'Decision Making & Problem Solving', questions: 131, subtopics: [] },
          { id: 'reasoning-and-aptitude/series', title: 'Series', questions: 25, subtopics: [] },
          { id: 'reasoning-and-aptitude/numerical-ability', title: 'Numerical Ability', questions: 16, subtopics: [] },
          { id: 'reasoning-and-aptitude/data-interpretation', title: 'Data Interpretation', questions: 38, subtopics: [] },
        ],
      },
      {
        id: 'mathematics',
        title: 'Mathematics',
        questions: 202,
        topics: [
          { id: 'mathematics/arithmetic', title: 'Arithmetic', questions: 136, subtopics: [] },
          { id: 'mathematics/algebra', title: 'Algebra', questions: 36, subtopics: [] },
          { id: 'mathematics/mensuration', title: 'Mensuration', questions: 21, subtopics: [] },
          { id: 'mathematics/geometry', title: 'Geometry', questions: 9, subtopics: [] },
        ],
      },
      {
        id: 'statistics',
        title: 'Statistics',
        questions: 19,
        topics: [
          { id: 'statistics/probability-and-statistics', title: 'Probability and Statistics', questions: 19, subtopics: [] },
        ],
      },
    ],
  }

  const resolved = resolveSections(cfg, null, { gs: gsTopics, aptitude: aptTopics })
  const byCode = Object.fromEntries(resolved.map((s) => [s.code, s]))

  assert.equal(byCode['I·A'].questions, 220)
  assert.equal(byCode['I·E'].questions, 183)
  assert.equal(byCode['I·F'].questions, 191)
  assert.equal(byCode['I·G'].questions, 215)
  assert.equal(byCode['I·H'].questions, 211)
  assert.equal(byCode['II·A'].questions, 305)
  assert.equal(byCode['II·B'].questions, 90)
  assert.equal(byCode['II·C'].questions, 417)
  assert.equal(byCode['II·D'].questions, 131)
  assert.equal(byCode['II·E'].questions, 41)
  assert.equal(byCode['II·F'].questions, 259)

  // Practice links preserve section=gs / section=aptitude
  assert.ok(sectionPracticeHref('combined-prelims', byCode['I·E']).includes('section=gs'))
  assert.ok(sectionPracticeHref('combined-prelims', byCode['I·E']).includes('topic_id=gk-gs%3Aindian-economy'))
  assert.ok(sectionPracticeHref('combined-prelims', byCode['II·F']).includes('section=aptitude'))
  assert.ok(sectionPracticeHref('combined-prelims', byCode['II·F']).includes('statistics%2Fprobability-and-statistics'))
})

test('Finna Garden MCS Prelims sections have unique bank subjects including mizo', () => {
  const prelimsGarden = GARDEN_EXAMS.find((e) => e.id === 'combined-prelims')
  assert.ok(prelimsGarden)
  const ids = prelimsGarden.sections.map((s) => s.gardenId)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.includes('mizo'))
  assert.ok(ids.includes('gk-gs'))
  assert.ok(ids.includes('science'))
})

test('ACF uses authentic Mizoram Forest Service config with legacyArchive', () => {
  const acfCfg = examConfig(
    { id: 'acf', title: 'Assistant Conservator of Forest (ACF)', paper_list: [], section_list: [], questions: 482, scorable: 224 },
    { cadre: 'gazetted', technical: true },
  )
  assert.ok(acfCfg.facts.some((f) => f.v === '400 marks'))
  assert.ok(acfCfg.legacyArchive)
  assert.equal(acfCfg.legacyArchive.yearsSpan, '2009–2018')
})

test('Legacy-only exams (maxYear <= 2022) surface legacyArchive instead of 2026 rules', () => {
  const legacy = examConfig(
    {
      id: 'inspector-of-legal-metrology',
      title: 'Inspector of Legal Metrology',
      paper_list: [{ year: 2010 }, { year: 2018 }],
      section_list: [],
      questions: 400,
      scorable: 120,
    },
    { cadre: 'non-gazetted', technical: true },
  )
  assert.ok(legacy.legacyArchive)
  assert.equal(legacy.legacyArchive.yearsSpan, '2010–2018')
  assert.equal(legacy.paperCards.length, 0)

  const mixed = examConfig(
    {
      id: 'mes',
      title: 'Mizoram Engineering Service (MES)',
      paper_list: [{ year: 2018 }, { year: 2025 }],
      section_list: [],
      questions: 2000,
      scorable: 1200,
    },
    { cadre: 'gazetted', technical: true },
  )
  assert.equal(mixed.legacyArchive, undefined)
  assert.equal(mixed.currentPatternFromYear, 2025)
})

test('paperTitle cleans verbose MPSC boilerplate and prefers enriched display titles', () => {
  const acf2009 = paperTitle(
    {
      id: 'Old_Questions/Direct_2014-2018/3.Chemistry.pdf',
      title: 'Chemistry (Optional)',
      paper_label: 'Chemistry',
      questions: 30,
      descriptive: 30,
    },
    'acf',
  )
  assert.equal(acf2009.title, 'Chemistry (Optional)')

  const boilerplateWithSuffix = paperTitle(
    {
      id: 'Old_Questions/Direct_2014-2018/15.Mechanical Engineering.pdf',
      title: 'General Competitive Examinations for Recruitment to the Post of Junior Grade of Mizoram Forest Service - Mechanical Engineering',
      paper_label: null,
      questions: 14,
      descriptive: 14,
    },
    'mes',
  )
  assert.equal(boilerplateWithSuffix.title, 'Mechanical Engineering')

  const boilerplateFallbackStem = paperTitle(
    {
      id: 'Old_Questions/Direct_2014-2018/8.Electrical Engineering Paper-II.pdf',
      title: 'Competitive Examinations for Recruitment to the Post of Inspector of Legal Metrology under Food, Civil Supplies & Consumer Affairs Department, Government of Mizoram',
      paper_label: null,
      questions: 100,
      descriptive: 0,
    },
    'inspector-of-legal-metrology',
  )
  assert.equal(boilerplateFallbackStem.title, 'Electrical Engineering Paper-II')

  const pdfOnly = paperTitle(
    {
      id: 'Old_Questions/Direct_2025-2027/CAO March-2026 General Essay..pdf',
      title: 'General Competitive Examination for Recruitment to the Post of Cooperative Audit Officer - General Essay',
      paper_label: null,
      questions: 0,
      descriptive: 0,
      source_pdf_url: '/papers/source/Old_Questions/Direct_2025-2027/CAO%20March-2026%20General%20Essay..pdf',
    },
    'cooperative-audit-officer',
  )
  assert.equal(pdfOnly.title, 'General Essay')
  assert.equal(pdfOnly.detail, 'Original PDF · Written paper')
})
