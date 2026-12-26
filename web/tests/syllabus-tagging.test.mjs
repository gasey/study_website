import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'

const source = await fs.readFile(new URL('../src/lib/syllabusTagging.ts', import.meta.url), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const {
  syllabusTagPalette,
  detectPaperNumber,
  matchSyllabusChoice,
} = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'))

test('MCS Prelims syllabus palette has 8 Paper I + 6 Paper II units and excludes Computer Science', () => {
  const palette = syllabusTagPalette('combined-prelims')
  assert.ok(palette)
  assert.equal(palette.choices.filter((c) => c.paper === 'I').length, 8)
  assert.equal(palette.choices.filter((c) => c.paper === 'II').length, 6)
  assert.equal(
    palette.choices.some((c) => c.subjectId === 'computer-science'),
    false,
    'MCS Prelims must not expose Computer Science / Basic Computer Knowledge',
  )
  const polity = matchSyllabusChoice(palette, 'general-studies', 'general-studies/indian-polity')
  assert.equal(polity?.id, 'prelims-polity')
  const di = matchSyllabusChoice(palette, 'reasoning-and-aptitude', 'reasoning-and-aptitude/data-interpretation')
  assert.equal(di?.id, 'prelims-numeracy')
})

test('UDC and LDC palettes include Basic Computer Knowledge without CS programming or calculus', () => {
  for (const col of ['udc', 'ldc', 'assistant', 'assistant-udc-combined']) {
    const palette = syllabusTagPalette(col)
    assert.ok(palette, col)
    assert.equal(palette.choices.length, 6)
    const comp = palette.choices.find((c) => c.id === 'clerical-computer')
    assert.ok(comp)
    assert.equal(comp.label, 'Basic Computer Knowledge')
    assert.equal(
      comp.subtopics.some((s) => s.topicId.includes('programming') || s.topicId.includes('data-structures')),
      false,
    )
    const arith = palette.choices.find((c) => c.id === 'clerical-arithmetic')
    assert.ok(arith)
    assert.equal(
      arith.subtopics.some((s) => s.topicId.includes('calculus')),
      false,
    )
  }
})

test('Non-MPSC / future exams (SSC, UPSC, technical) return null to use broader taxonomy', () => {
  assert.equal(syllabusTagPalette('ssc-cgl'), null)
  assert.equal(syllabusTagPalette('upsc-cse'), null)
  assert.equal(syllabusTagPalette('civil-engineering'), null)
  assert.equal(syllabusTagPalette(''), null)
})

test('detectPaperNumber identifies Paper I vs Paper II cleanly', () => {
  assert.equal(detectPaperNumber('MCS Combined 2025 Preliminary Exam Paper-I Series-A..pdf'), 'I')
  assert.equal(detectPaperNumber('LDC-Dte_of_Science_&_Technology-PAPER-II(Answer_Key).pdf'), 'II')
  assert.equal(detectPaperNumber('Paper-2 LDC Aviation'), 'II')
  assert.equal(detectPaperNumber('General Compilation'), null)
})
