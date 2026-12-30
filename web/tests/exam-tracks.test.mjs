import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'

const source = await fs.readFile(new URL('../src/lib/examTracks.ts', import.meta.url), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const {
  TECHNICAL_BRANCHES,
  examTrackInfo,
  isTechnicalExam,
  examMatchesTrackView,
  examHrefWithBranch,
  extractTechnicalSections,
  resolveModuleBranchKey,
  partitionSubjectsForRail,
  buildRailSubjects,
  readTrackPref,
} = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'))

test('Non-Technical default view hides technical exams and keeps general recruitment exams', () => {
  const nonTechOpts = { track: 'non-technical', branch: 'all', includeNonTechnical: true }

  for (const id of ['combined-prelims', 'udc', 'ldc', 'assistant', 'cgsle', 'group-b-gazetted', 'sub-inspector-police']) {
    assert.equal(isTechnicalExam(id), false, `${id} should be non-technical`)
    assert.equal(examMatchesTrackView(id, '', nonTechOpts), true, `${id} should show in Non-Technical`)
  }

  for (const id of [
    'mes',
    'junior-engineer',
    'junior-engineer-departmental',
    'ae-civil-2016-contract-under-tra',
    'staff-nurse',
    'mizoram-health-service',
    'pharmacist',
    'acf',
    'jr-grade-of-mah-and-vety-science',
    'geologist-junior',
    'civil-judge-grade-iii-july-2017',
    'motor-vehicle-inspector',
  ]) {
    assert.equal(isTechnicalExam(id), true, `${id} should be technical`)
    assert.equal(examMatchesTrackView(id, '', nonTechOpts), false, `${id} must be hidden in Non-Technical`)
  }
})

test('Technical + Civil view shows Civil + Non-Technical (when enabled) and hides unrelated technical branches', () => {
  const civilWithGeneral = { track: 'technical', branch: 'civil', includeNonTechnical: true }
  const civilOnly = { track: 'technical', branch: 'civil', includeNonTechnical: false }

  for (const id of ['mes', 'junior-engineer', 'junior-engineer-departmental', 'ae-civil-2016-contract-under-tra', 'assistant-director-town-planning', 'surveyor-under-land-revenue-sett']) {
    assert.equal(examMatchesTrackView(id, '', civilWithGeneral), true, `${id} should match Civil`)
    assert.equal(examMatchesTrackView(id, '', civilOnly), true, `${id} should match Civil-only`)
  }

  // General recruitment exams visible only when includeNonTechnical is true
  for (const id of ['combined-prelims', 'udc', 'ldc']) {
    assert.equal(examMatchesTrackView(id, '', civilWithGeneral), true)
    assert.equal(examMatchesTrackView(id, '', civilOnly), false)
  }

  // Unrelated technical branches must stay hidden for Civil
  for (const id of ['motor-vehicle-inspector', 'staff-nurse', 'pharmacist', 'acf', 'jr-grade-of-mah-and-vety-science', 'computer-operator', 'civil-judge-grade-iii-july-2017']) {
    assert.equal(examMatchesTrackView(id, '', civilWithGeneral), false, `${id} must NOT show for Civil`)
    assert.equal(examMatchesTrackView(id, '', civilOnly), false, `${id} must NOT show for Civil-only`)
  }
})

test('examHrefWithBranch attaches ?branch= only to matching multi-branch exams', () => {
  assert.equal(examHrefWithBranch('/exams/mes', 'mes', 'civil'), '/exams/mes?branch=civil')
  assert.equal(examHrefWithBranch('/exams/junior-engineer', 'junior-engineer', 'electrical'), '/exams/junior-engineer?branch=electrical')
  assert.equal(examHrefWithBranch('/exams/ae-civil-2016-contract-under-tra', 'ae-civil-2016-contract-under-tra', 'civil'), '/exams/ae-civil-2016-contract-under-tra')
  assert.equal(examHrefWithBranch('/exams/iti-instructor-2026', 'iti-instructor-2026', 'civil'), '/exams/iti-instructor-2026')
  assert.equal(examHrefWithBranch('/exams/mes', 'mes', 'all'), '/exams/mes')
  assert.equal(examHrefWithBranch('/exams/mes', 'mes', 'architecture'), '/exams/mes?branch=architecture')
  assert.equal(examTrackInfo('mes').multiBranch, true)
  assert.equal(TECHNICAL_BRANCHES.length, 11)
})

test('extractTechnicalSections and resolveModuleBranchKey handle Engineering & ITI sections', () => {
  const eng = extractTechnicalSections([
    { path: 'general/common', title: 'Common (English, GK & Accounts)', questions: 400, scorable: 300 },
    { path: 'technical/civil', title: 'Civil Engineering', questions: 900, scorable: 800 },
    { path: 'technical/electrical', title: 'Electrical Engineering', questions: 750, scorable: 700 },
  ])
  assert.deepEqual(eng.commonPaths, ['general/common'])
  assert.equal(eng.branchOptions.length, 2)
  assert.equal(eng.branchOptions[0].shortLabel, 'Civil')
  assert.equal(resolveModuleBranchKey('civil', eng.branchOptions), 'civil')
  assert.equal(resolveModuleBranchKey('all', eng.branchOptions), null)

  const iti = extractTechnicalSections([
    { path: 'general/english', title: 'Paper-I · General English', questions: 100, scorable: 100 },
    { path: 'general/knowledge', title: 'Paper-II · General Knowledge', questions: 100, scorable: 100 },
    { path: 'technical/electrician', title: 'Electrician', questions: 150, scorable: 150 },
    { path: 'technical/copa', title: 'COPA', questions: 150, scorable: 150 },
  ])
  assert.deepEqual(iti.commonPaths, ['general/english', 'general/knowledge'])
  assert.equal(resolveModuleBranchKey('electrical', iti.branchOptions), 'electrician')
  assert.equal(resolveModuleBranchKey('computer-it', iti.branchOptions), 'copa')

  const gb = extractTechnicalSections([
    { path: 'general/common', title: 'Common Papers', questions: 8000, scorable: 7000 },
    { path: 'technical/engineering-trades', title: 'Engineering & ITI', questions: 2000, scorable: 1800 },
    { path: 'technical/medical-health', title: 'Health & Medical', questions: 1200, scorable: 1100 },
    { path: 'technical/departmental', title: 'Departmental & Allied', questions: 400, scorable: 350 },
  ])
  assert.equal(resolveModuleBranchKey('common', gb.branchOptions), 'common')
  assert.equal(resolveModuleBranchKey('civil', gb.branchOptions), 'engineering-trades')
  assert.equal(resolveModuleBranchKey('medical-health', gb.branchOptions), 'medical-health')
  assert.equal(resolveModuleBranchKey('law-stats', gb.branchOptions), 'departmental')
})

test('partitionSubjectsForRail keeps core syllabus subjects visible and folds minor stray tags', () => {
  const sample = [
    { id: 'gk-gs', questions: 920 },
    { id: 'english', questions: 586 },
    { id: 'computer-science', questions: 257 },
    { id: 'mizo', questions: 137 },
    { id: 'financial-rules-and-accounts', questions: 82 },
    { id: 'science', questions: 63 },
    { id: 'reasoning-and-aptitude', questions: 51 },
    { id: 'mizoram-administration-and-law', questions: 50 },
    { id: 'mathematics', questions: 38 },
    { id: 'library-science', questions: 13 },
    { id: 'service-rules-and-office-procedure', questions: 8 },
    { id: 'statistics', questions: 6 },
    { id: 'commerce', questions: 4 },
    { id: 'public-health', questions: 3 },
    { id: 'agricultural-engineering', questions: 2 },
    { id: 'animal-husbandry', questions: 1 },
    { id: 'law', questions: 1 },
    { id: 'sociology', questions: 1 },
  ]
  const res = partitionSubjectsForRail(sample, {
    collectionId: 'group-b-gazetted',
    selectedIds: [],
    isTechnicalBranchActive: false,
  })
  assert.deepEqual(
    res.primary.map((s) => s.id),
    ['gk-gs', 'english', 'computer-science', 'mizo', 'science', 'reasoning-and-aptitude', 'mathematics'],
  )
  assert.equal(res.other.length, 11)

  // Selecting a subject from `other` promotes it into primary so active filters stay visible
  const resSelected = partitionSubjectsForRail(sample, {
    collectionId: 'group-b-gazetted',
    selectedIds: ['financial-rules-and-accounts'],
    isTechnicalBranchActive: false,
  })
  assert.ok(resSelected.primary.some((s) => s.id === 'financial-rules-and-accounts'))
})

test('Technical CS & IT defaults cleanly without LDC/CAO/Non-Technical overlap', () => {
  const pref = readTrackPref()
  assert.equal(pref.includeNonTechnical, false)

  const csOnly = { track: 'technical', branch: 'computer-it', includeNonTechnical: false }
  for (const id of ['mes', 'junior-engineer', 'iti-instructor-2026', 'computer-operator', 'programmer-under-phe-deptt-2018']) {
    assert.equal(examMatchesTrackView(id, '', csOnly), true, `${id} should match CS & IT`)
  }
  for (const id of ['ldc', 'udc', 'cooperative-audit-officer', 'aao-t-w-aaao-field-facilitator-2', 'combined-prelims']) {
    assert.equal(examMatchesTrackView(id, '', csOnly), false, `${id} must NOT appear in Technical CS & IT`)
  }
})

test('Mizoram Civil Services & Civil Supplies titles never match Civil Engineering', () => {
  const nonTechCases = [
    ['combined-prelims', 'Mizoram Civil Services Prelims'],
    ['mcs-main', 'Mizoram Civil Services Mains (MCS)'],
    ['mcs-departmental', 'Mizoram Civil Service (MCS) · Departmental'],
    ['sub-inspector-fcs-ca', 'Sub-Inspector (Food, Civil Supplies & Consumer Affairs)'],
  ]
  for (const [id, title] of nonTechCases) {
    assert.equal(isTechnicalExam(id, title), false, `${id} ("${title}") must stay Non-Technical`)
    assert.equal(
      examMatchesTrackView(id, title, { track: 'non-technical', branch: 'all', includeNonTechnical: true }),
      true,
      `${id} must show in Non-Technical`,
    )
    assert.equal(
      examMatchesTrackView(id, title, { track: 'technical', branch: 'civil', includeNonTechnical: false }),
      false,
      `${id} must NOT show under Technical -> Civil Engineering`,
    )
  }
})

test('buildRailSubjects folds compatible minor subjects into parent syllabus items in 1 click', () => {
  const sample = [
    { id: 'gk-gs', title: 'General Knowledge & Studies', questions: 920 },
    { id: 'english', title: 'English', questions: 586 },
    { id: 'computer-science', title: 'Computer Science', questions: 257 },
    { id: 'mizo', title: 'Mizo', questions: 137 },
    { id: 'financial-rules-and-accounts', title: 'Financial Rules and Accounts', questions: 82 },
    { id: 'science', title: 'Science', questions: 63 },
    { id: 'reasoning-and-aptitude', title: 'Reasoning and Aptitude', questions: 51 },
    { id: 'mizoram-administration-and-law', title: 'Mizoram Administration and Law', questions: 50 },
    { id: 'mathematics', title: 'Mathematics', questions: 38 },
    { id: 'library-science', title: 'Library Science', questions: 13 },
    { id: 'service-rules-and-office-procedure', title: 'Service Rules', questions: 8 },
    { id: 'statistics', title: 'Statistics', questions: 6 },
    { id: 'commerce', title: 'Commerce', questions: 4 },
    { id: 'public-health', title: 'Public Health', questions: 3 },
    { id: 'law', title: 'Law', questions: 1 },
    { id: 'sociology', title: 'Sociology', questions: 1 },
  ]
  const res = buildRailSubjects(sample, {
    collectionId: 'group-b-non-gazetted',
    selectedIds: [],
    isTechnicalBranchActive: false,
  })
  const byId = Object.fromEntries(res.primary.map((g) => [g.id, g]))

  // Compatible GK subjects (science + commerce + public-health + law + sociology) folded into gk-gs
  assert.deepEqual(
    byId['gk-gs'].memberIds,
    ['gk-gs', 'science', 'commerce', 'public-health', 'law', 'sociology'],
  )
  assert.equal(byId['gk-gs'].questions, 920 + 63 + 4 + 3 + 1 + 1)

  // Mizoram Admin folded into Mizo; Statistics folded into Mathematics
  assert.deepEqual(byId['mizo'].memberIds, ['mizo', 'mizoram-administration-and-law'])
  assert.equal(byId['mizo'].questions, 187)
  assert.deepEqual(byId['mathematics'].memberIds, ['mathematics', 'statistics'])
  assert.equal(byId['mathematics'].questions, 44)

  // Only truly unrelated minor subjects remain in `other`
  assert.deepEqual(
    res.other.map((g) => g.id),
    ['financial-rules-and-accounts', 'library-science', 'service-rules-and-office-procedure'],
  )

  // Domain exams keep their core subject un-folded (e.g. Law on Civil Judge)
  const lawExam = buildRailSubjects(
    [
      { id: 'law', title: 'Law', questions: 240 },
      { id: 'gk-gs', title: 'General Knowledge', questions: 100 },
      { id: 'english', title: 'English', questions: 100 },
    ],
    { collectionId: 'civil-judge-grade-iii-july-2017', selectedIds: [] },
  )
  assert.ok(lawExam.primary.some((g) => g.id === 'law'))
})
