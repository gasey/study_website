import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

const examModuleSource = await fs.readFile(new URL('../src/lib/examModule.ts', import.meta.url), 'utf8')
const examModuleOut = ts.transpileModule(examModuleSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const {
  CONFIGS,
  MES_GUIDE_BRANCHES,
  buildDynamicTechnicalSections,
  examConfig,
  isGroupBTechnicalBranchActive,
  mesBranchToTrackBranch,
  trackBranchToMesBranch,
} = await import('data:text/javascript;base64,' + Buffer.from(examModuleOut).toString('base64'))

const mesGuide = JSON.parse(
  await fs.readFile(new URL('../src/data/exam-guides/mes.json', import.meta.url), 'utf8'),
)

function makeCollection(id, title = id) {
  return {
    id,
    title,
    paper_list: [
      { id: 'p1', title: 'Sample 2025', year: 2025, questions: 100, scorable: 100, descriptive: 0, practice_count: 100 },
    ],
    section_list: [],
    questions: 100,
    scorable: 100,
    practice_count: 100,
  }
}

function makeTopics(subjects) {
  return {
    collection_id: 'test',
    title: 'Test',
    questions: subjects.reduce((acc, s) => acc + s.questions, 0),
    unclassified: 0,
    subjects,
  }
}

/* ---------- Item #5: Dynamic Group B Technical Syllabus Units ---------- */

test('buildDynamicTechnicalSections keeps standard Common Paper sections when branch is common or unset', () => {
  const ngCfg = examConfig(makeCollection('group-b-non-gazetted', 'Group B Non-Gazetted'))
  const gazCfg = examConfig(makeCollection('group-b-gazetted', 'Group B Gazetted'))
  const topics = makeTopics([
    { id: 'english', title: 'English', questions: 120, topics: [{ id: 'en/grammar', title: 'Grammar', questions: 60, subtopics: [] }] },
    { id: 'gk-gs', title: 'General Knowledge', questions: 200, topics: [{ id: 'gk-gs:indian-history', title: 'Indian History', questions: 80, subtopics: [] }] },
    { id: 'electrical-engineering', title: 'Electrical Engineering', questions: 95, topics: [] },
  ])

  assert.equal(isGroupBTechnicalBranchActive('group-b-non-gazetted', 'common'), false)
  assert.equal(isGroupBTechnicalBranchActive('group-b-non-gazetted', null), false)
  assert.equal(isGroupBTechnicalBranchActive('group-b-gazetted', 'common'), false)

  const ngCommon = buildDynamicTechnicalSections(topics, ngCfg, 'common', true)
  assert.equal(ngCommon.length, ngCfg.sections.length)
  assert.equal(ngCommon.some((s) => s.subjectId === 'electrical-engineering'), false)

  const gazCommon = buildDynamicTechnicalSections(topics, gazCfg, 'common', false)
  assert.equal(gazCommon.length, gazCfg.sections.length)
  assert.equal(gazCommon.some((s) => s.subjectId === 'electrical-engineering'), false)
})

test('buildDynamicTechnicalSections builds sorted technical units for group-b-non-gazetted across all technical branches', () => {
  const ngCfg = examConfig(makeCollection('group-b-non-gazetted', 'Group B Non-Gazetted'))

  const branchCases = [
    {
      branch: 'engineering-trades',
      label: 'Engineering & ITI',
      subjects: [
        { id: 'english', title: 'General English', questions: 80, topics: [{ id: 'en/vocab', title: 'Vocabulary', questions: 40, subtopics: [] }] },
        { id: 'gk-gs', title: 'General Knowledge', questions: 90, topics: [{ id: 'gk/polity', title: 'Polity', questions: 45, subtopics: [] }] },
        { id: 'civil-engineering', title: 'Civil Engineering', questions: 140, topics: [{ id: 'ce/rcc', title: 'RCC Design', questions: 70, subtopics: [] }] },
        { id: 'electrical-engineering', title: 'Electrical Engineering', questions: 210, topics: [{ id: 'ee/machines', title: 'Electrical Machines', questions: 110, subtopics: [] }] },
        { id: 'mechanical-engineering', title: 'Mechanical Engineering', questions: 140, topics: [] },
        { id: 'electronics', title: 'Electronics', questions: 55, topics: [] },
      ],
      expectedTechOrder: ['electrical-engineering', 'civil-engineering', 'mechanical-engineering', 'electronics'],
    },
    {
      branch: 'medical-health',
      label: 'Health & Medical',
      subjects: [
        { id: 'english', title: 'General English', questions: 60, topics: [] },
        { id: 'nursing', title: 'Nursing', questions: 310, topics: [{ id: 'nur/medsurg', title: 'Medical Surgical Nursing', questions: 120, subtopics: [] }] },
        { id: 'pharmacy', title: 'Pharmacy', questions: 125, topics: [] },
      ],
      expectedTechOrder: ['nursing', 'pharmacy'],
    },
    {
      branch: 'agriculture-allied',
      label: 'Agriculture',
      subjects: [
        { id: 'gk-gs', title: 'General Knowledge', questions: 50, topics: [] },
        { id: 'agriculture', title: 'Agriculture', questions: 240, topics: [{ id: 'ag/agronomy', title: 'Agronomy', questions: 110, subtopics: [] }] },
        { id: 'horticulture', title: 'Horticulture', questions: 90, topics: [] },
      ],
      expectedTechOrder: ['agriculture', 'horticulture'],
    },
    {
      branch: 'departmental',
      label: 'Departmental & Allied',
      subjects: [
        { id: 'mizo', title: 'Mizo', questions: 30, topics: [] },
        { id: 'law', title: 'Law', questions: 175, topics: [{ id: 'law/ipc', title: 'Criminal Law', questions: 80, subtopics: [] }] },
        { id: 'statistics', title: 'Statistics', questions: 110, topics: [] },
      ],
      expectedTechOrder: ['law', 'statistics'],
    },
  ]

  for (const tc of branchCases) {
    assert.equal(isGroupBTechnicalBranchActive('group-b-non-gazetted', tc.branch), true)
    const topics = makeTopics(tc.subjects)

    // includeCommon = false -> ONLY technical branch units, zero common units
    const techOnly = buildDynamicTechnicalSections(topics, ngCfg, tc.branch, false, tc.label)
    assert.deepEqual(
      techOnly.map((s) => s.subjectId),
      tc.expectedTechOrder,
      `branch ${tc.branch} (includeCommon=false) should list technical subjects sorted by count desc then alpha`,
    )
    assert.ok(techOnly.every((s) => s.group === 'technical'))
    assert.ok(techOnly.every((s) => s.paper === 'I'))
    assert.ok(techOnly.every((s) => s.paperLabel === tc.label))
    assert.ok(techOnly.every((s) => s.practiceParams?.subject_id === s.subjectId))
    assert.ok(techOnly.every((s) => s.topics.length > 0))

    // includeCommon = true -> technical branch units FIRST, then common sections tagged 'common'
    const withCommon = buildDynamicTechnicalSections(topics, ngCfg, tc.branch, true, tc.label)
    const techPart = withCommon.filter((s) => s.group === 'technical')
    const commonPart = withCommon.filter((s) => s.group === 'common')
    assert.deepEqual(techPart.map((s) => s.subjectId), tc.expectedTechOrder)
    assert.ok(commonPart.length > 0, `branch ${tc.branch} (includeCommon=true) should append common sections`)
    assert.equal(withCommon[0].group, 'technical', 'Technical units must come before Common sections')
    assert.equal(withCommon[withCommon.length - 1].group, 'common', 'Common sections must follow technical units')
  }
})

test('buildDynamicTechnicalSections works for group-b-gazetted and never misclassifies technical subjects as Common', () => {
  const gazCfg = examConfig(makeCollection('group-b-gazetted', 'Group B Gazetted'))
  const topics = makeTopics([
    { id: 'english', title: 'General English', questions: 100, topics: [{ id: 'en/1', title: 'Grammar', questions: 100, subtopics: [] }] },
    { id: 'gk-gs', title: 'General Studies', questions: 180, topics: [{ id: 'gk-gs:indian-polity', title: 'Indian Polity', questions: 90, subtopics: [] }] },
    { id: 'science', title: 'Science', questions: 75, topics: [{ id: 'science/physics', title: 'Physics', questions: 75, subtopics: [] }] },
    { id: 'computer-engineering', title: 'Computer Engineering', questions: 190, topics: [] },
    { id: 'agriculture', title: 'Agriculture', questions: 160, topics: [] },
    { id: 'law', title: 'Law', questions: 130, topics: [] },
    { id: 'nursing', title: 'Nursing', questions: 85, topics: [] },
  ])

  const techOnly = buildDynamicTechnicalSections(topics, gazCfg, 'engineering-trades', false, 'Engineering & Trades')
  assert.deepEqual(
    techOnly.map((s) => s.subjectId),
    ['computer-engineering', 'agriculture', 'law', 'nursing'],
  )
  assert.equal(techOnly.some((s) => s.subjectId === 'english' || s.subjectId === 'gk-gs' || s.subjectId === 'science'), false)

  const withCommon = buildDynamicTechnicalSections(topics, gazCfg, 'engineering-trades', true, 'Engineering & Trades')
  assert.equal(withCommon.filter((s) => s.group === 'technical').length, 4)
  assert.ok(withCommon.filter((s) => s.group === 'common').length >= 3)

  // Loading state (topics === null): graceful fallback
  const loadingWithCommon = buildDynamicTechnicalSections(null, gazCfg, 'engineering-trades', true, 'Engineering & Trades')
  assert.equal(loadingWithCommon.length, gazCfg.sections.length)
  assert.ok(loadingWithCommon.every((s) => s.group === 'common'))

  const loadingTechOnly = buildDynamicTechnicalSections(null, gazCfg, 'engineering-trades', false, 'Engineering & Trades')
  assert.deepEqual(loadingTechOnly, [])
})

/* ---------- Item #6: MES 7-Branch Official Guide Parity ---------- */

test('CONFIGS["mes"] exists with dedicated MES metadata, verified PDF link, and no generic Gazetted Technical fallback', async () => {
  assert.ok(CONFIGS.mes, 'CONFIGS["mes"] must be defined')
  assert.equal(CONFIGS.mes.id, 'mes')
  assert.equal(CONFIGS.mes.title, 'Mizoram Engineering Service (MES)')
  assert.equal(CONFIGS.mes.shortTitle, 'MES')
  assert.match(CONFIGS.mes.subtitle || '', /Mizoram Public Service Commission/i)
  assert.ok(CONFIGS.mes.facts.length >= 4)
  assert.ok(CONFIGS.mes.facts.some((f) => /7 branches/i.test(f.v)))
  assert.ok(CONFIGS.mes.facts.some((f) => /2013/.test(f.v) && /2012/.test(f.v)))
  assert.equal(CONFIGS.mes.officialSyllabus?.pdfUrl, '/syllabi/mes-regulations.pdf')

  // Verify the linked PDF actually exists under public/syllabi/
  const pdfPath = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    '..',
    'public',
    'syllabi',
    'mes-regulations.pdf',
  )
  const stat = await fs.stat(pdfPath)
  assert.ok(stat.size > 0, 'public/syllabi/mes-regulations.pdf must exist and be non-empty')

  // examConfig() must return dedicated MES config rather than generic Gazetted Technical fallback
  const resolved = examConfig(makeCollection('mes', 'Mizoram Engineering Service'), {
    cadre: 'gazetted',
    technical: true,
  })
  assert.equal(resolved.id, 'mes')
  assert.equal(resolved.title, 'Mizoram Engineering Service (MES)')
  assert.ok(resolved.syllabusNote?.includes('Regulations, 2013'))
  assert.equal(resolved.syllabusNote?.includes('27 Feb 2026'), false, 'MES must not fall back to generic Gazetted Technical note')
})

test('mes.json has both official schemes, all 7 branches mapped cleanly from examTracks keys, and non-empty Regulations 2013 syllabi', () => {
  const schemeIds = mesGuide.schemes.map((s) => s.id)
  assert.ok(schemeIds.includes('regulations-2013'), 'mes.json must contain regulations-2013 scheme')
  assert.ok(schemeIds.includes('legacy-2012'), 'mes.json must contain legacy-2012 scheme')

  const reg2013 = mesGuide.schemes.find((s) => s.id === 'regulations-2013')
  assert.equal(reg2013.branchIds.length, 7, 'Regulations 2013 must support all 7 branches')
  assert.equal(MES_GUIDE_BRANCHES.length, 7, 'MES_GUIDE_BRANCHES must list all 7 branches')

  // Bidirectional branch mapping parity (including computer-it <-> computer and architecture <-> architecture)
  const expectedMappings = [
    ['civil', 'civil'],
    ['mechanical', 'mechanical'],
    ['electrical', 'electrical'],
    ['electronics', 'electronics'],
    ['computer-it', 'computer'],
    ['architecture', 'architecture'],
    ['agricultural', 'agricultural'],
  ]

  const mesBranchIds = new Set(mesGuide.branches.map((b) => b.id))
  for (const [trackKey, guideId] of expectedMappings) {
    assert.equal(trackBranchToMesBranch(trackKey), guideId, `trackBranchToMesBranch(${trackKey}) -> ${guideId}`)
    assert.equal(mesBranchToTrackBranch(guideId), trackKey, `mesBranchToTrackBranch(${guideId}) -> ${trackKey}`)
    assert.ok(mesBranchIds.has(guideId), `mes.json.branches must contain ${guideId}`)
    assert.ok(reg2013.branchIds.includes(guideId), `regulations-2013 must include ${guideId}`)
  }

  // Alias & default handling
  assert.equal(trackBranchToMesBranch('agriculture-allied'), 'agricultural')
  assert.equal(trackBranchToMesBranch('all'), 'civil')
  assert.equal(trackBranchToMesBranch(null), 'civil')

  // Compulsory papers in Regulations 2013
  const compulsory2013 = mesGuide.syllabus.filter(
    (p) => p.schemeId === 'regulations-2013' && p.branchId === null,
  )
  assert.ok(compulsory2013.length >= 2, 'Regulations 2013 must include Compulsory English & GS papers')
  assert.ok(compulsory2013.every((p) => Array.isArray(p.units) && p.units.length > 0))

  // Every single one of the 7 branches has non-empty syllabus papers with non-empty units in Regulations 2013
  for (const [, guideId] of expectedMappings) {
    const branchPapers = mesGuide.syllabus.filter(
      (p) => p.schemeId === 'regulations-2013' && p.branchId === guideId,
    )
    assert.ok(branchPapers.length >= 2, `Branch ${guideId} must have at least 2 technical papers in Regulations 2013`)
    for (const paper of branchPapers) {
      assert.ok(
        Array.isArray(paper.units) && paper.units.length > 0,
        `Paper ${paper.id} (${guideId}) must have non-empty units`,
      )
    }
  }

  // Sources safety check (no dead relative links)
  assert.ok(Array.isArray(mesGuide.sources) && mesGuide.sources.length > 0)
  for (const src of mesGuide.sources) {
    assert.ok(src.url.startsWith('https://'), `MES source ${src.id} must be an https:// URL`)
  }
})
