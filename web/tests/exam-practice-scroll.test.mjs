import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { loadTs } from './helpers/load-ts.mjs'

function makeMemoryStorage() {
  const store = new Map()
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(String(k), String(v)),
    removeItem: (k) => store.delete(String(k)),
    clear: () => store.clear(),
  }
}

globalThis.localStorage = makeMemoryStorage()
globalThis.sessionStorage = makeMemoryStorage()

const deck = await loadTs(new URL('../src/lib/studyDeck.ts', import.meta.url))

test('clearSessionAnswersForIds, clearAllSessionAnswers, and clearSessionScore cleanly reset session state', () => {
  sessionStorage.clear()

  deck.saveSessionAnswer('q_1', 0, { correct: true, answer_index: 0, answer_text: 'A' })
  deck.saveSessionAnswer('q_2', 1, { correct: false, answer_index: 2, answer_text: 'C' })
  deck.saveSessionAnswer('q_3', 3, { correct: true, answer_index: 3, answer_text: 'D' })
  deck.recordSessionScore('udc', true)
  deck.recordSessionScore('udc', false)
  deck.recordSessionScore('ldc', true)

  assert.equal(deck.readSessionAnswer('q_1')?.picked, 0)
  assert.equal(deck.readSessionAnswer('q_2')?.picked, 1)
  assert.deepEqual(deck.readSessionScore('udc'), { n: 2, right: 1 })
  assert.deepEqual(deck.readSessionScore('ldc'), { n: 1, right: 1 })

  // Selective clear removes only requested question IDs
  deck.clearSessionAnswersForIds(['q_1', 'q_2'])
  assert.equal(deck.readSessionAnswer('q_1'), null)
  assert.equal(deck.readSessionAnswer('q_2'), null)
  assert.equal(deck.readSessionAnswer('q_3')?.picked, 3)

  // Full clear removes every remaining cached session answer
  deck.clearAllSessionAnswers()
  assert.equal(deck.readSessionAnswer('q_3'), null)

  // clearSessionScore resets target collection without disturbing other scopes
  deck.clearSessionScore('udc')
  assert.deepEqual(deck.readSessionScore('udc'), { n: 0, right: 0 })
  assert.deepEqual(deck.readSessionScore('ldc'), { n: 1, right: 1 })
})

test('ExamPractice uses pure endless scroll without Study Set box, preserves auto-resume, and supports 1-click Hide all answers', async () => {
  const src = await fs.readFile(new URL('../src/screens/ExamPractice.tsx', import.meta.url), 'utf8')

  // Removed 25-Q Study Set navigation card
  assert.doesNotMatch(src, /aria-label="Study set navigation"/)
  assert.doesNotMatch(src, /← Prev set/)
  assert.doesNotMatch(src, /Next set →/)
  assert.doesNotMatch(src, /Jump to set number/)
  assert.doesNotMatch(src, /starting from Set 1/)

  // Preserved endless scroll, jump-to-question, and auto-resume bookmark flow
  assert.match(src, /Picked up where you left off at/)
  assert.match(src, /Start from #1/)
  assert.match(src, /↑ Show earlier/)
  assert.match(src, /starting from #1\./)

  // 1-click Hide all answers button + clean card remounting
  assert.match(src, /Hide all answers/)
  assert.match(src, /handleHideAllAnswers/)
  assert.match(src, /clearAllSessionAnswers\(\)/)
  assert.match(src, /clearSessionScore\(collectionId\)/)
  assert.match(src, /key=\{\`\$\{focusItem\.id\}:\$\{answerResetTick\}\`\}/)
  assert.match(src, /key=\{\`\$\{item\.id\}:\$\{answerResetTick\}\`\}/)
  assert.match(src, /All answers hidden for fresh practice/)
})

test('Practice, MockRunner, and api.ts support complete past-paper mocks and custom subject-mix generator', async () => {
  const [apiSrc, practiceSrc, runnerSrc] = await Promise.all([
    fs.readFile(new URL('../src/lib/api.ts', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/screens/Practice.tsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../src/screens/MockRunner.tsx', import.meta.url), 'utf8'),
  ])

  // Additive MockSelection extension
  assert.match(apiSrc, /export interface MockSelection/)
  assert.match(apiSrc, /subject_ids\?: string\[\]/)
  assert.match(apiSrc, /subject_weights\?: Record<string, number>/)
  assert.match(apiSrc, /collection_ids\?: string\[\]/)

  // Complete past-paper launch for all papers with scorable > 0 or practice_count > 0
  assert.doesNotMatch(practiceSrc, /if \(count < 10\) return false/)
  assert.match(practiceSrc, /if \(count <= 0\) return false/)
  assert.match(practiceSrc, /aao-t-w-aaao-field-facilitator-2/)
  assert.match(practiceSrc, /junior-accounts-officer/)
  assert.match(practiceSrc, /cooperative-audit-officer/)

  // Random Past-Paper Generator controls and deep-link support
  assert.match(practiceSrc, /params\.get\('builder'\) === 'random'/)
  assert.match(practiceSrc, /Random Past-Paper Generator/)
  assert.match(practiceSrc, /Custom Per-Subject Counts/)
  assert.match(practiceSrc, /MPSC Standard/)
  assert.match(practiceSrc, /Start Random Timed Mock/)

  // MockRunner forwards selection fields & custom marking scheme
  assert.match(runnerSrc, /subject_weights/)
  assert.match(runnerSrc, /subject_ids/)
  assert.match(runnerSrc, /collection_ids/)
  assert.match(runnerSrc, /prepared\.request\.selection = mergedSelection/)
})

test('touched files preserve Finna human-voice guardrail (zero AI/LLM/model mentions)', async () => {
  const files = [
    '../src/lib/studyDeck.ts',
    '../src/screens/ExamPractice.tsx',
    '../src/lib/api.ts',
    '../src/screens/Practice.tsx',
    '../src/screens/MockRunner.tsx',
  ]
  const forbidden = /\b(openai|anthropic|claude|gpt-?[0-9]|gemini|chatgpt|llm|artificial intelligence|ai-powered|ai generated|ai tutor)\b/i
  for (const rel of files) {
    const src = await fs.readFile(new URL(rel, import.meta.url), 'utf8')
    assert.doesNotMatch(src, forbidden, `Forbidden AI/LLM wording found in ${rel}`)
  }
})
