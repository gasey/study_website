import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const React = require('react')
const { create, act } = require('react-test-renderer')

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')

function loadModule(entryPath, overrides = {}) {
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports
    const mod = { exports: {} }
    cache.set(file, mod)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText
    new Function('require', 'module', 'exports', code)(
      (id) => {
        if (overrides[id]) return overrides[id]
        if (!id.startsWith('.')) return require(id)
        const base = path.resolve(path.dirname(file), id)
        const resolved = [base, base + '.ts', base + '.tsx', base + '.json'].find(
          (c) => fs.existsSync(c) && fs.statSync(c).isFile(),
        )
        if (!resolved) throw new Error(`Cannot resolve ${id} from ${file}`)
        if (overrides[resolved]) return overrides[resolved]
        return load(resolved)
      },
      mod,
      mod.exports,
    )
    return mod.exports
  }
  return load(entryPath)
}

function extractText(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (node.children) return extractText(node.children)
  if (node.props && node.props.children !== undefined) return extractText(node.props.children)
  return ''
}

function mockDailyBriefPayload() {
  return {
    selected_date: '2026-12-29',
    today_date: '2026-12-29',
    cadence: 'daily',
    prev_date: '2026-12-28',
    next_date: null,
    brief: {
      brief_id: 'brief-2026-12-29',
      cadence: 'daily',
      period_start: '2026-12-29',
      period_end: '2026-12-29',
      generated_at: '2026-12-29T06:00:00Z',
      summary: 'Mizoram infrastructure milestones, RBI policy update, and national sports honours.',
      facts: [
        { id: 'f1', topic: 'Mizoram', text: 'Bairabi-Sairang railway line operational milestones reviewed by DIPR.' },
        { id: 'f2', topic: 'Economy', text: 'RBI maintained the policy repo rate in its latest bi-monthly review.' },
        { id: 'f3', topic: 'Awards', text: 'National film and literature awards announced for 2026.' },
        { id: 'f4', topic: 'Sports', text: 'Mizoram youth athletics contingent won six medals at regional games.' },
        { id: 'f5', topic: 'Space', text: 'ISRO completed cryogenic stage qualification test.' },
      ],
      mcqs: [
        {
          id: 'm1',
          question: 'Which railway line connects Bairabi to Sairang near Aizawl?',
          options: [
            'Bairabi-Sairang broad-gauge line',
            'Lumding-Silchar metre-gauge line',
            'Agartala-Sabroom line',
            'Jiribam-Imphal line',
          ],
          correct_index: 0,
          explanation: 'The Bairabi-Sairang project brings broad-gauge rail connectivity close to Aizawl.',
        },
        {
          id: 'm2',
          question: 'Which body issues India’s bi-monthly Monetary Policy Statement?',
          options: ['SEBI', 'Reserve Bank of India', 'NITI Aayog', 'NABARD'],
          correct_index: 1,
          explanation: 'The Monetary Policy Committee of the Reserve Bank of India publishes the review.',
        },
      ],
      sources: [],
    },
    day_releases: [],
    available_dates: [
      { date: '2026-12-29', has_brief: true, facts_count: 5, mcqs_count: 2, official_count: 4 },
      { date: '2026-12-28', has_brief: true, facts_count: 6, mcqs_count: 3, official_count: 5 },
    ],
    archive: [],
  }
}

function mockYearFacets() {
  return {
    collection_id: 'subject-current-affairs',
    total: 2810,
    unclassified: 0,
    subjects: [],
    years: [
      { year: 2026, questions: 298 },
      { year: 2025, questions: 267 },
      { year: 2024, questions: 65 },
      { year: 2023, questions: 133 },
      { year: 2022, questions: 136 },
      { year: 2021, questions: 227 },
      { year: 2020, questions: 121 },
      { year: 2019, questions: 710 },
      { year: 2018, questions: 412 },
      { year: 2017, questions: 441 },
    ],
  }
}

test('readQuestionOrder supports newest, custom fallback, and preserves mixed/repeated behavior', () => {
  const { readQuestionOrder } = loadModule(path.join(ROOT, 'src/lib/questionBrowse.ts'))

  assert.equal(readQuestionOrder('newest'), 'newest')
  assert.equal(readQuestionOrder(null, 'newest'), 'newest')
  assert.equal(readQuestionOrder('unexpected', 'newest'), 'newest')
  assert.equal(readQuestionOrder('repeated'), 'repeated')
  assert.equal(readQuestionOrder('repeated', 'newest'), 'repeated')
  assert.equal(readQuestionOrder('mixed'), 'mixed')
  assert.equal(readQuestionOrder('mixed', 'newest'), 'mixed')
  assert.equal(readQuestionOrder(null), 'mixed')
  assert.equal(readQuestionOrder(''), 'mixed')
})

test('CurrentAffairsHub renders Daily Brief facts, interactive Quick Check MCQ, 3 lenses, years, focus themes, and exam filter', async () => {
  let currentParams = new URLSearchParams()
  const listeners = new Set()

  function useMockSearchParams() {
    const [, setTick] = React.useState(0)
    React.useEffect(() => {
      const bump = () => setTick((t) => t + 1)
      listeners.add(bump)
      return () => listeners.delete(bump)
    }, [])
    const setParams = (updater) => {
      currentParams = typeof updater === 'function' ? updater(currentParams) : new URLSearchParams(updater)
      for (const fn of listeners) fn()
    }
    return [currentParams, setParams]
  }

  const origFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/current-affairs/daily-brief')) {
      return { ok: true, json: async () => mockDailyBriefPayload() }
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }

  const examFilterChanges = []
  try {
    const { default: CurrentAffairsHub } = loadModule(
      path.join(ROOT, 'src/components/CurrentAffairsHub.tsx'),
      {
        'react-router-dom': {
          Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
          useSearchParams: useMockSearchParams,
        },
        '../lib/api': {
          getQuestionFacets: async () => mockYearFacets(),
          listQuestions: async () => ({ items: [], total: 81, limit: 1, offset: 0 }),
        },
      },
    )

    let tree
    await act(async () => {
      tree = create(
        React.createElement(CurrentAffairsHub, {
          totalQuestions: 2810,
          examFilter: '',
          onExamFilterChange: (id) => examFilterChanges.push(id),
        }),
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    const text = extractText(tree.toJSON())
    assert.ok(text.includes('Today · Daily Brief'), 'renders Daily Brief badge')
    assert.ok(text.includes('Bairabi-Sairang railway line operational milestones'), 'renders daily brief fact')
    assert.ok(text.includes('Fresh 2025–2026'), 'renders Fresh 2025–2026 lens')
    assert.ok(text.includes('565'), 'renders combined 2026 + 2025 count')
    assert.ok(text.includes('Then vs Now · Updated'), 'renders Then vs Now lens')
    assert.ok(text.includes('81'), 'renders live updated count')
    assert.ok(text.includes('All Dated PYQs'), 'renders All Dated PYQs lens')
    assert.ok(text.includes('2,810'), 'renders total PYQ count')
    assert.ok(text.includes('2026 · 298'), 'renders 2026 year pill')
    assert.ok(text.includes('2025 · 267'), 'renders 2025 year pill')
    assert.ok(text.includes('+ 2 more years'), 'collapses older years behind toggle')
    assert.ok(text.includes('Mizoram'), 'renders Mizoram focus pill')

    // Switch to Quick Check MCQ tab and answer Q1
    const quickCheckTab = tree.root
      .findAllByType('button')
      .find((b) => extractText(b.props.children).includes('Quick Check (1 of 2 MCQs)'))
    assert.ok(quickCheckTab, 'Quick Check tab exists')

    await act(async () => {
      quickCheckTab.props.onClick()
    })

    const mcqText = extractText(tree.toJSON())
    assert.ok(mcqText.includes('Which railway line connects Bairabi to Sairang near Aizawl?'))

    const optionA = tree.root
      .findAllByType('button')
      .find((b) => extractText(b.props.children).includes('Bairabi-Sairang broad-gauge line'))
    assert.ok(optionA, 'MCQ option button exists')

    await act(async () => {
      optionA.props.onClick()
    })

    const afterAnswerText = extractText(tree.toJSON())
    assert.ok(afterAnswerText.includes('Correct!'), 'shows green feedback verdict')
    assert.ok(afterAnswerText.includes('broad-gauge rail connectivity close to Aizawl'), 'shows explanation')

    // Advance to next MCQ
    const nextMcqBtn = tree.root
      .findAllByType('button')
      .find((b) => extractText(b.props.children).includes('Next quick check'))
    assert.ok(nextMcqBtn, 'Next quick check button exists')
    await act(async () => {
      nextMcqBtn.props.onClick()
    })
    assert.ok(
      extractText(tree.toJSON()).includes('Monetary Policy Statement'),
      'cycles to next daily MCQ',
    )

    // Click Then vs Now · Updated lens -> sets ca_updated=1 and order=newest
    const updatedLensBtn = tree.root
      .findAllByType('button')
      .find((b) => extractText(b.props.children).includes('Then vs Now · Updated'))
    assert.ok(updatedLensBtn)
    await act(async () => {
      updatedLensBtn.props.onClick()
    })
    assert.equal(currentParams.get('ca_updated'), '1')
    assert.equal(currentParams.get('order'), 'newest')
    assert.equal(currentParams.get('years'), null)

    // Click Fresh 2025–2026 lens -> sets years=2026,2025 and clears ca_updated
    const freshLensBtn = tree.root
      .findAllByType('button')
      .find((b) => extractText(b.props.children).includes('Fresh 2025–2026'))
    assert.ok(freshLensBtn)
    await act(async () => {
      freshLensBtn.props.onClick()
    })
    assert.equal(currentParams.get('years'), '2026,2025')
    assert.equal(currentParams.get('order'), 'newest')
    assert.equal(currentParams.get('ca_updated'), null)

    // Click Focus theme pill -> sets q=Mizoram
    const mizoramBtn = tree.root
      .findAllByType('button')
      .find((b) => b.props.children === 'Mizoram')
    assert.ok(mizoramBtn)
    await act(async () => {
      mizoramBtn.props.onClick()
    })
    assert.equal(currentParams.get('q'), 'Mizoram')

    // Change Exam filter select
    const examSelect = tree.root.findByType('select')
    await act(async () => {
      examSelect.props.onChange({ target: { value: 'combined-prelims' } })
    })
    assert.deepEqual(examFilterChanges, ['combined-prelims'])

    tree.unmount()
  } finally {
    globalThis.fetch = origFetch
  }
})

test('CurrentAffairsHub starts Daily Brief collapsed when landing with an explicit URL filter', async () => {
  const initialParams = new URLSearchParams('ca_updated=1')
  const origFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => mockDailyBriefPayload() })

  try {
    const { default: CurrentAffairsHub } = loadModule(
      path.join(ROOT, 'src/components/CurrentAffairsHub.tsx'),
      {
        'react-router-dom': {
          Link: ({ to, children, ...rest }) => React.createElement('a', { href: to, ...rest }, children),
          useSearchParams: () => [initialParams, () => {}],
        },
        '../lib/api': {
          getQuestionFacets: async () => mockYearFacets(),
          listQuestions: async () => ({ items: [], total: 81, limit: 1, offset: 0 }),
        },
      },
    )

    let tree
    await act(async () => {
      tree = create(
        React.createElement(CurrentAffairsHub, {
          totalQuestions: 2810,
          examFilter: '',
          onExamFilterChange: () => {},
        }),
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    const text = extractText(tree.toJSON())
    assert.ok(text.includes('Show today’s brief'), 'brief starts collapsed for filtered deep links')
    assert.ok(!text.includes('Bairabi-Sairang railway line operational milestones'), 'facts hidden while collapsed')
    tree.unmount()
  } finally {
    globalThis.fetch = origFetch
  }
})

test('CurrentAffairsHub contains zero AI, LLM, or model/provider mentions (Human-Voice Guardrail)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/CurrentAffairsHub.tsx'), 'utf8')
  const forbidden = /\b(ai[- ](generated|assisted|powered|solved|authored|curated|drafted)|llm|large language model|chatgpt|openai|anthropic|gemini|claude|groq|llama|qwen|auto[- ]generated|machine[- ]generated)\b/i
  assert.equal(forbidden.test(src), false, 'CurrentAffairsHub.tsx must not mention AI/LLMs/models')
})
