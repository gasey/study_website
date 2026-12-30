import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'

async function loadTsModule(relPath) {
  const source = await fs.readFile(new URL(relPath, import.meta.url), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  return import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'))
}

const examGuides = await loadTsModule('../src/lib/examGuides.ts')
const examGuideCatalog = await loadTsModule('../src/lib/examGuideCatalog.ts')
const sscRaw = await fs.readFile(new URL('../src/data/exam-guides/ssc.json', import.meta.url), 'utf8')
const sscGuide = JSON.parse(sscRaw)

const EXPECTED_CURRENT_BRANCHES = [
  'cgl',
  'cgl-jso',
  'chsl',
  'mts',
  'gd',
  'cpo',
  'je-civil',
  'je-electrical',
  'je-mechanical',
  'steno',
]

test('ssc.json passes ExamGuide v1 contract with zero guideProblems', () => {
  assert.equal(sscGuide.schemaVersion, 1)
  assert.equal(sscGuide.id, 'ssc')
  assert.equal(sscGuide.defaultSchemeId, 'ssc-current-2025')
  assert.equal(sscGuide.defaultBranchId, 'cgl')
  assert.deepEqual(examGuides.guideProblems(sscGuide), [])
  assert.deepEqual(sscGuide.archive, [], 'Archive stays honestly empty until verified SSC past papers are added')
})

test('ssc-current-2025 includes all 10 branches and every branch has non-empty syllabus papers & units', () => {
  const currentBranches = examGuides.branchesForScheme(sscGuide, 'ssc-current-2025')
  assert.deepEqual(
    currentBranches.map((b) => b.id),
    EXPECTED_CURRENT_BRANCHES,
  )

  for (const branchId of EXPECTED_CURRENT_BRANCHES) {
    const papers = examGuides.syllabusFor(sscGuide, 'ssc-current-2025', branchId)
    assert.ok(papers.length > 0, `Expected syllabus papers for ${branchId}`)
    for (const paper of papers) {
      assert.ok(paper.units.length >= 4, `Expected >= 4 units in ${paper.id}`)
      for (const unit of paper.units) {
        assert.ok(unit.id.trim().length > 0)
        assert.ok(unit.title.trim().length > 0)
        assert.ok(unit.description.trim().length > 0)
      }
    }
  }
})

test('ssc-legacy-pre2025 preserves CGL AAO Paper-III (Finance & Economics) and CPO 200-Q English Paper-II', () => {
  const legacyScheme = sscGuide.schemes.find((s) => s.id === 'ssc-legacy-pre2025')
  assert.ok(legacyScheme)
  assert.equal(legacyScheme.status, 'archive')
  assert.deepEqual(legacyScheme.branchIds, ['cgl', 'cpo'])

  const legacyCgl = examGuides.syllabusFor(sscGuide, 'ssc-legacy-pre2025', 'cgl')
  const aaoPaper = legacyCgl.find((p) => /paper-iii/i.test(p.title) && /finance/i.test(p.title) && /economics/i.test(p.title))
  assert.ok(aaoPaper, 'Legacy CGL must preserve Tier-II Paper-III (AAO Finance & Economics)')
  assert.equal(aaoPaper.marks, 200)
  assert.ok(aaoPaper.units.length >= 4)

  const legacyCpo = examGuides.syllabusFor(sscGuide, 'ssc-legacy-pre2025', 'cpo')
  const cpoP1 = legacyCpo.find((p) => /paper-i\b/i.test(p.title))
  const cpoP2 = legacyCpo.find((p) => /paper-ii\b/i.test(p.title) && /english/i.test(p.title))
  assert.ok(cpoP1 && cpoP1.marks === 200, 'Legacy CPO must preserve 200-mark Paper-I')
  assert.ok(cpoP2 && cpoP2.marks === 200 && /200\s*qs/i.test(cpoP2.format), 'Legacy CPO must preserve 200-Q English Paper-II')
  assert.ok(cpoP2.units.length >= 4)
})

test('every SSC source uses official HTTPS ssc.gov.in URLs and every syllabus paper has non-empty units', () => {
  const expectedSourceIds = [
    'ssc-portal',
    'ssc-cgl-notice',
    'ssc-chsl-notice',
    'ssc-mts-notice',
    'ssc-gd-notice',
    'ssc-cpo-notice',
    'ssc-je-notice',
    'ssc-steno-notice',
  ]
  for (const id of expectedSourceIds) {
    const src = sscGuide.sources.find((s) => s.id === id)
    assert.ok(src, `Missing expected source ${id}`)
    assert.match(src.url, /^https:\/\/ssc\.gov\.in\//, `Source ${id} must point to https://ssc.gov.in/`)
    assert.equal(src.checkedOn, '2026-12-29')
  }

  for (const paper of sscGuide.syllabus) {
    assert.ok(paper.units.length > 0, `Syllabus paper ${paper.id} must have non-empty units`)
  }
})

test('ssc.json has zero Mizo/Mizoram leakage and zero AI/LLM/model mentions', () => {
  assert.equal(/\bmizo(ram)?\b/i.test(sscRaw), false, 'ssc.json must not contain Mizo/Mizoram references')
  const aiLeakPatterns = [
    /\b(as an ai|as a (large )?language model|i am an ai|ai[- ](generated|assisted|powered|solved|authored|curated|drafted|created|written|produced)|ai\s+(model\s+solutions?|solutions?|study\s+aids?|breakdowns?|summar(?:y|ies)|drafts?|notes?|checklists?|answers?|tutors?|helpers?)|(generated|written|solved|drafted|created|produced)\s+by\s+(an?\s+)?(ai|llm|language model|model|bot|chatgpt|gemini|claude)|(auto|machine)[- ]generated|model[- ]produced)\b/i,
    /\b(chatgpt|openai|anthropic|groq|gpt-[345o][a-z0-9.-]*|claude[- ][0-9a-z.-]+|gemini[- ][0-9][a-z0-9.-]*|gemini\s+free|gemini\s+pro|gemini\s+flash|llama[- ][0-9]|qwen[0-9/.-]*|\bllm\b)\b/i,
  ]
  for (const re of aiLeakPatterns) {
    assert.equal(re.test(sscRaw), false, `ssc.json matched forbidden AI/LLM pattern: ${re}`)
  }
})

test('progressKey isolates checklist progress across schemes and branches, and resolveSelection falls back cleanly', () => {
  const kCurrentCgl = examGuides.progressKey('ssc', 'ssc-current-2025', 'cgl', 'p1', 'u1')
  const kLegacyCgl = examGuides.progressKey('ssc', 'ssc-legacy-pre2025', 'cgl', 'p1', 'u1')
  const kCurrentJso = examGuides.progressKey('ssc', 'ssc-current-2025', 'cgl-jso', 'p1', 'u1')
  const kJeCivil = examGuides.progressKey('ssc', 'ssc-current-2025', 'je-civil', 'p1', 'u1')
  const kJeElec = examGuides.progressKey('ssc', 'ssc-current-2025', 'je-electrical', 'p1', 'u1')

  assert.notEqual(kCurrentCgl, kLegacyCgl)
  assert.notEqual(kCurrentCgl, kCurrentJso)
  assert.notEqual(kJeCivil, kJeElec)

  const switchedToLegacy = examGuides.resolveSelection(sscGuide, 'ssc-legacy-pre2025', 'mts')
  assert.deepEqual(switchedToLegacy, { schemeId: 'ssc-legacy-pre2025', branchId: 'cgl' })

  const keptLegacyCpo = examGuides.resolveSelection(sscGuide, 'ssc-legacy-pre2025', 'cpo')
  assert.deepEqual(keptLegacyCpo, { schemeId: 'ssc-legacy-pre2025', branchId: 'cpo' })
})

test('examGuideCatalog exports SSC_GUIDE cleanly without leaking SSC into MPSC EXAM_GUIDES', () => {
  assert.equal(examGuideCatalog.SSC_GUIDE.id, 'ssc')
  assert.equal(examGuideCatalog.SSC_GUIDE.branchCount, 10)
  assert.equal(examGuideCatalog.MES_GUIDE.id, 'mes')
  assert.ok(!examGuideCatalog.EXAM_GUIDES.some((g) => g.id === 'ssc'), 'EXAM_GUIDES stays MPSC-only')
  assert.ok(examGuideCatalog.ALL_EXAM_GUIDES.some((g) => g.id === 'ssc'))
  assert.ok(examGuideCatalog.ALL_EXAM_GUIDES.some((g) => g.id === 'mes'))
})
