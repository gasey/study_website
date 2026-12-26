import { test } from 'node:test'
import assert from 'node:assert/strict'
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
const bookmark = await loadTs(new URL('../src/lib/moduleBookmark.ts', import.meta.url))

test('deck seed stays stable across refreshes until explicitly rotated', () => {
  localStorage.clear()
  let counter = 0
  const gen = () => `seed000${++counter}`

  const first = deck.getOrCreateDeckSeed('subject-reasoning', gen)
  const afterRefresh = deck.getOrCreateDeckSeed('subject-reasoning', gen)
  const otherExam = deck.getOrCreateDeckSeed('udc', gen)

  assert.equal(first, 'seed0001')
  assert.equal(afterRefresh, 'seed0001', 'refreshing must keep the exact same seed')
  assert.equal(otherExam, 'seed0002', 'different scopes keep independent seeds')

  const rotated = deck.rotateDeckSeed('subject-reasoning', gen)
  assert.notEqual(rotated, first)
  assert.equal(deck.getOrCreateDeckSeed('subject-reasoning', gen), rotated)
  assert.equal(deck.getOrCreateDeckSeed('udc', gen), otherExam, 'rotating one scope must not touch others')

  const adopted = deck.adoptDeckSeed('udc', 'shared99')
  assert.equal(adopted, 'shared99')
  assert.equal(deck.getOrCreateDeckSeed('udc', gen), 'shared99')
})

test('25-question study sets compute ranges and bounds cleanly on large banks', () => {
  assert.equal(deck.SET_SIZE, 25)

  const set1 = deck.getSetInfo(0, 2724)
  assert.equal(set1.setNumber, 1)
  assert.equal(set1.totalSets, 109)
  assert.equal(set1.startNum, 1)
  assert.equal(set1.endNum, 25)
  assert.equal(set1.hasPrev, false)
  assert.equal(set1.hasNext, true)
  assert.equal(set1.nextOffset, 25)

  const set4 = deck.getSetInfo(86, 2724)
  assert.equal(set4.setNumber, 4)
  assert.equal(set4.startNum, 76)
  assert.equal(set4.endNum, 100)
  assert.equal(set4.prevOffset, 50)
  assert.equal(set4.nextOffset, 100)

  const last = deck.getSetInfo(2710, 2724)
  assert.equal(last.setNumber, 109)
  assert.equal(last.startNum, 2701)
  assert.equal(last.endNum, 2724)
  assert.equal(last.hasNext, false)
  assert.equal(last.progressPct, 100)

  assert.equal(deck.setNumberToOffset(1, 2724), 0)
  assert.equal(deck.setNumberToOffset(4, 2724), 75)
  assert.equal(deck.setNumberToOffset(999, 2724), 2700)
})

test('session score and answered-card state survive page refresh in sessionStorage', () => {
  sessionStorage.clear()
  assert.deepEqual(deck.readSessionScore('udc'), { n: 0, right: 0 })

  deck.recordSessionScore('udc', true)
  deck.recordSessionScore('udc', false)
  deck.recordSessionScore('udc', true)
  assert.deepEqual(deck.readSessionScore('udc'), { n: 3, right: 2 })

  deck.saveSessionAnswer('q_101', 2, { correct: true, correct_index: 2, answer_text: 'C' })
  const restored = deck.readSessionAnswer('q_101')
  assert.equal(restored.picked, 2)
  assert.equal(restored.result.correct, true)

  deck.clearSessionAnswer('q_101')
  assert.equal(deck.readSessionAnswer('q_101'), null)
})

test('module bookmarks isolate concept subtopics, track seed, and clear cleanly on reshuffle', () => {
  localStorage.clear()
  const keyA = bookmark.buildModuleBookmarkKey({
    collectionId: 'subject-mathematics',
    subjects: ['mathematics'],
    topics: ['mathematics/arithmetic'],
    subtopic: 'mathematics/arithmetic/percentages',
    order: 'mixed',
    kind: 'mcq',
  })
  const keyB = bookmark.buildModuleBookmarkKey({
    collectionId: 'subject-mathematics',
    subjects: ['mathematics'],
    topics: ['mathematics/arithmetic'],
    subtopic: 'mathematics/arithmetic/profit-and-loss',
    order: 'mixed',
    kind: 'mcq',
  })
  const keyOther = bookmark.buildModuleBookmarkKey({
    collectionId: 'udc',
    order: 'mixed',
    kind: 'mcq',
  })

  assert.notEqual(keyA, keyB)
  bookmark.saveModuleBookmark(keyA, 42, 'q_42', 'seed0001')
  bookmark.saveModuleBookmark(keyOther, 15, 'q_15', 'seed0002')

  const readA = bookmark.readModuleBookmark(keyA)
  assert.equal(readA.index, 42)
  assert.equal(readA.seed, 'seed0001')

  bookmark.clearCollectionBookmarks('subject-mathematics')
  assert.equal(bookmark.readModuleBookmark(keyA), null)
  assert.equal(bookmark.readModuleBookmark(keyOther).index, 15)
})
