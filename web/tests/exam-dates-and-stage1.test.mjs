import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { loadTs } from './helpers/load-ts.mjs'

// Minimal browser globals for modules that register window listeners or use localStorage.
const memoryStorage = new Map()
const dispatchedEvents = []
const listeners = new Map()

globalThis.localStorage = {
  getItem: (k) => (memoryStorage.has(k) ? memoryStorage.get(k) : null),
  setItem: (k, v) => {
    memoryStorage.set(k, String(v))
  },
  removeItem: (k) => {
    memoryStorage.delete(k)
  },
  clear: () => {
    memoryStorage.clear()
  },
}

globalThis.window = {
  addEventListener: (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set())
    listeners.get(type).add(fn)
  },
  removeEventListener: (type, fn) => {
    listeners.get(type)?.delete(fn)
  },
  dispatchEvent: (ev) => {
    dispatchedEvents.push(ev.type)
    for (const fn of listeners.get(ev.type) || []) fn(ev)
    return true
  },
}

const examDates = loadTs(new URL('../src/lib/examDates.ts', import.meta.url))
const calendar = loadTs(new URL('../src/lib/calendar.ts', import.meta.url))
const examModule = loadTs(new URL('../src/lib/examModule.ts', import.meta.url))

test('daysUntilExam computes accurate signed day counts', () => {
  assert.equal(examDates.daysUntilExam('2026-06-15', '2026-05-04'), 42)
  assert.equal(examDates.daysUntilExam('2026-05-04', '2026-05-04'), 0)
  assert.equal(examDates.daysUntilExam('2026-05-01', '2026-05-04'), -3)
})

test('computeStudyPace calculates question totals and stage-appropriate guidance', () => {
  const foundation = examDates.computeStudyPace(42, 40)
  assert.equal(foundation.totalQuestions, 1680)
  assert.equal(foundation.phaseLabel, 'Foundation & Syllabus')

  const speed = examDates.computeStudyPace(20, 50)
  assert.equal(speed.totalQuestions, 1000)
  assert.equal(speed.phaseLabel, 'Past-Paper Speed & Mocks')

  const revision = examDates.computeStudyPace(10, 60)
  assert.equal(revision.totalQuestions, 600)
  assert.equal(revision.phaseLabel, 'Revision & Weak Areas')

  const light = examDates.computeStudyPace(2, 20)
  assert.equal(light.totalQuestions, 40)
  assert.equal(light.phaseLabel, 'Light Formula & Current Affairs Review')

  const passed = examDates.computeStudyPace(-5, 40)
  assert.equal(passed.totalQuestions, 0)
  assert.equal(passed.phaseLabel, 'Exam date passed')
})

test('examDates local save, load, update, and remove persist cleanly and dispatch change events', async () => {
  memoryStorage.clear()
  dispatchedEvents.length = 0

  assert.deepEqual(examDates.readPersonalExamTargets(), [])

  const saved = await examDates.savePersonalExamTarget(
    {
      examId: 'udc',
      examTitle: 'UDC',
      examDate: '2027-03-15',
      dailyGoal: 40,
      milestones: [30, 14, 7, 3, 1, 0],
      note: 'Finish Paper I PYQs first',
    },
    false,
  )

  assert.equal(saved.examId, 'udc')
  assert.equal(saved.dailyGoal, 40)
  assert.ok(dispatchedEvents.includes(examDates.EXAM_DATES_EVENT))

  const loaded = examDates.readPersonalExamTargets()
  assert.equal(loaded.length, 1)
  assert.equal(loaded[0].examDate, '2027-03-15')
  assert.equal(loaded[0].note, 'Finish Paper I PYQs first')

  await examDates.savePersonalExamTarget(
    {
      examId: 'ldc',
      examTitle: 'LDC',
      examDate: '2027-02-01',
      dailyGoal: 60,
      milestones: [14, 7, 1, 0],
    },
    false,
  )

  const sorted = examDates.readPersonalExamTargets()
  assert.equal(sorted.length, 2)
  assert.equal(sorted[0].examId, 'ldc', 'targets should be sorted by earliest exam date first')
  assert.equal(sorted[1].examId, 'udc')

  await examDates.removePersonalExamTarget('udc', false)
  const remaining = examDates.readPersonalExamTargets()
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].examId, 'ldc')
})

test('exportPersonalExamIcs produces valid RFC5545 VCALENDAR with VALARM reminder blocks', () => {
  const ics = calendar.exportPersonalExamIcs({
    examId: 'cooperative-audit-officer',
    examTitle: 'Cooperative Audit Officer (CAO)',
    examDate: '2027-04-20',
    dailyGoal: 40,
    milestones: [30, 14, 7, 3, 1, 0],
    note: 'Revise GS Paper III Mizoram Heritage',
  })

  assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'))
  assert.ok(ics.includes('VERSION:2.0\r\n'))
  assert.ok(ics.includes('PRODID:-//Finna//Exam Calendar//EN\r\n'))
  assert.ok(ics.includes('BEGIN:VEVENT\r\n'))
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270420\r\n'))
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270421\r\n'))
  assert.ok(ics.includes('BEGIN:VALARM\r\n'))
  assert.ok(ics.includes('TRIGGER:-P30D\r\n'))
  assert.ok(ics.includes('TRIGGER:-P14D\r\n'))
  assert.ok(ics.includes('TRIGGER:-P7D\r\n'))
  assert.ok(ics.includes('TRIGGER:-P1D\r\n'))
  assert.ok(ics.includes('TRIGGER:-PT2H\r\n'))
  assert.ok(ics.includes('END:VALARM\r\n'))
  assert.ok(ics.includes('END:VEVENT\r\n'))
  assert.ok(ics.includes('END:VCALENDAR\r\n'))
  assert.ok(ics.includes('https://study.hawayu.in/exams/cooperative-audit-officer'))

  const gcalUrl = calendar.googlePersonalExamUrl({
    examId: 'cooperative-audit-officer',
    examTitle: 'Cooperative Audit Officer (CAO)',
    examDate: '2027-04-20',
    dailyGoal: 40,
  })
  assert.ok(gcalUrl.startsWith('https://calendar.google.com/calendar/render?'))
  assert.ok(gcalUrl.includes('20270420%2F20270421'))
  assert.ok(gcalUrl.includes('study.hawayu.in%2Fexams%2Fcooperative-audit-officer'))
})

test('paperTitle normalizes shouting ALL-CAPS MES/UDC titles, fixes Facilatator, and avoids double Paper prefix', () => {
  const mesPaper = examModule.paperTitle(
    {
      id: 'mes-2025-p1',
      title: 'TECHNICAL COMPETITIVE EXAMINATION FOR JUNIOR GRADE OF MIZORAM ENGINEERING SERVICE (MES)',
      paper_label: 'TECHNICAL COMPETITIVE EXAMINATION FOR JUNIOR GRADE OF MIZORAM ENGINEERING SERVICE (MES)',
      paper_number: 'Paper-I',
      year: 2025,
      questions: 100,
      scorable: 100,
      descriptive: 0,
      practice_count: 100,
    },
    'mes',
  )
  assert.equal(
    mesPaper.title,
    'Paper I · Technical Competitive Examination for Junior Grade of Mizoram Engineering Service (MES)',
  )
  assert.ok(!mesPaper.title.includes('Paper Paper-I'), 'must never render double Paper prefix')

  const mesDashTail = examModule.paperTitle(
    {
      id: 'mes-2025-civil-p2',
      title: 'TECHNICAL COMPETITIVE EXAMINATION FOR JUNIOR GRADE OF MIZORAM ENGINEERING SERVICE - CIVIL ENGINEERING PAPER-II',
      paper_number: 'Paper-II',
      year: 2025,
      questions: 100,
      scorable: 100,
      descriptive: 0,
      practice_count: 100,
    },
    'mes',
  )
  assert.equal(mesDashTail.title, 'Paper II · Civil Engineering Paper-II')
  assert.ok(!mesDashTail.title.includes('Paper Paper-II'))

  const udcPaper = examModule.paperTitle(
    {
      id: 'udc-2026-p2',
      title: 'COMBINED COMPETITIVE EXAMINATION FOR UDC & LDC UNDER GAD AND MSLSA',
      paper_label: 'COMBINED COMPETITIVE EXAMINATION FOR UDC & LDC UNDER GAD AND MSLSA',
      paper_number: 'Paper-II',
      year: 2026,
      questions: 100,
      scorable: 100,
      descriptive: 0,
      practice_count: 100,
    },
    'udc',
  )
  assert.equal(udcPaper.title, 'Paper II · Combined Competitive Examination for UDC & LDC under GAD and MSLSA')
  assert.ok(!udcPaper.title.includes('Paper Paper-II'))

  const aaoTypo = examModule.paperTitle(
    {
      id: 'aao-2024-p1',
      title: 'AAO (T/W), AAAO & Field Facilatator — General English',
      paper_label: 'AAO (T/W), AAAO & Field Facilatator — General English',
      paper_number: 'I',
      year: 2024,
      questions: 80,
      scorable: 80,
      descriptive: 0,
      practice_count: 80,
    },
    'aao-t-w-aaao-field-facilitator-2',
  )
  assert.ok(aaoTypo.title.includes('Facilitator'))
  assert.ok(!/facilatator/i.test(aaoTypo.title))

  assert.equal(examModule.normalizePaperNumber('Paper-I'), 'I')
  assert.equal(examModule.normalizePaperNumber('Paper II'), 'II')
  assert.equal(examModule.normalizePaperNumber('Paper-III'), 'III')
})

test('Stage-1 configs include JAO, CAO relations, and updated 5 active Mizo topics', () => {
  const jaoCfg = examModule.examConfig({
    id: 'junior-accounts-officer',
    title: 'Junior Accounts Officer (JAO)',
    paper_list: [],
    section_list: [],
    questions: 200,
    scorable: 200,
  })
  assert.equal(jaoCfg.officialSyllabus?.pdfUrl, '/syllabi/jao-transport.pdf')
  assert.deepEqual(jaoCfg.marking, { right: 2, wrong: 2 / 3 })

  const jaoRel = examModule.examRelations('junior-accounts-officer')
  assert.ok(jaoRel.siblings.some((s) => s.id === 'group-b-non-gazetted'))
  assert.ok(jaoRel.siblings.some((s) => s.id === 'aao-t-w-aaao-field-facilitator-2'))

  const caoRel = examModule.examRelations('cooperative-audit-officer')
  assert.ok(caoRel.siblings.some((s) => s.id === 'group-b-gazetted'))

  const prelimsCfg = examModule.examConfig({
    id: 'combined-prelims',
    title: 'MCS Prelims',
    paper_list: [],
    section_list: [],
    questions: 2900,
    scorable: 2900,
  })
  const mizoUnit = prelimsCfg.sections.find((s) => s.code === 'I·H')
  assert.deepEqual(mizoUnit.topicIds, [
    'mizo/society-and-culture',
    'mizo/history',
    'mizo/geography-and-economy',
    'mizo/literature',
    'mizo/grammar',
  ])

  const gazCfg = examModule.examConfig({
    id: 'group-b-gazetted',
    title: 'Group B Gazetted',
    paper_list: [],
    section_list: [],
    questions: 1200,
    scorable: 1200,
  })
  const gs3 = gazCfg.sections.find((s) => s.code === 'GS·III')
  assert.ok(gs3.topicIds.includes('mizo/history'))
  assert.ok(gs3.topicIds.includes('mizo/geography-and-economy'))
  assert.ok(gs3.topicIds.includes('mizo/grammar'))
  assert.ok(gazCfg.sections.some((s) => s.subjectId === 'computer-science'))
})

test('Human-Voice Guardrail: zero AI/LLM/model mentions in ExamCountdownBanner.tsx and examDates.ts', async () => {
  const forbidden = /\b(ai|llm|large language model|chatgpt|openai|anthropic|claude|gemini|gpt-[345o]|groq|llama|qwen|auto-generated|ai-assisted|ai-generated)\b/i
  for (const rel of ['../src/components/ExamCountdownBanner.tsx', '../src/lib/examDates.ts']) {
    const src = await fs.readFile(new URL(rel, import.meta.url), 'utf8')
    const match = src.match(forbidden)
    assert.equal(match, null, `${rel} must not mention AI/LLM/models, found: ${match?.[0]}`)
  }
})
