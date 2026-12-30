import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const essayTopics = await loadTs(new URL('../src/lib/essayTopics.ts', import.meta.url))
const examModule = await loadTs(new URL('../src/lib/examModule.ts', import.meta.url))

test('extractEssayTopicChoices parses inline hyphen-separated MPSC essay prompts', () => {
  const prompt =
    'Write essay on any one of the following topics: (20) - Social and Religious Obligations vs Professional Obligations. - The Role of Artificial Intelligence in Modern Society. - The Importance of Mental Health Awareness. - Effects of screen time and digital overconsumption on the developing minds of Mizo youth.'
  const choices = essayTopics.extractEssayTopicChoices(prompt)
  assert.deepEqual(choices, [
    'Social and Religious Obligations vs Professional Obligations',
    'The Role of Artificial Intelligence in Modern Society',
    'The Importance of Mental Health Awareness',
    'Effects of screen time and digital overconsumption on the developing minds of Mizo youth',
  ])
})

test('extractEssayTopicChoices parses inline lettered and multiline choices', () => {
  const inline = 'Write an essay on any one: (a) Climate Change in Mizoram (b) Youth Entrepreneurship (c) Digital Governance'
  assert.deepEqual(essayTopics.extractEssayTopicChoices(inline), [
    'Climate Change in Mizoram',
    'Youth Entrepreneurship',
    'Digital Governance',
  ])

  const multiline = 'Write an essay on:\n1. Tlawmngaihna in Modern Society (20 marks)\n2. Role of Women in Governance (20 marks)'
  assert.deepEqual(essayTopics.extractEssayTopicChoices(multiline), [
    'Tlawmngaihna in Modern Society',
    'Role of Women in Governance',
  ])
})

test('formatResumeTitle turns long essay resume prompts into crisp display titles', () => {
  const raw =
    'Continue practice · Write essay on any one of the following topics: (20) - Social and Religious Obligations vs Professional Obligations. - The Role of Artificial Intelligence in Modern Society. - The Importance of Mental Health Awareness.'
  const formatted = essayTopics.formatResumeTitle(raw)
  assert.equal(formatted.kicker, 'Continue practice')
  assert.equal(formatted.title, 'Social and Religious Obligations vs Professional Obligations (+2 more topics)')
})

test('detectEssayThemes detects Mizoram, Society, and Tech themes', () => {
  const themes = essayTopics.detectEssayThemes(
    'Effects of screen time and digital overconsumption on the developing minds of Mizo youth.',
  )
  assert.ok(themes.includes('mizoram'))
  assert.ok(themes.includes('society'))
  assert.ok(themes.includes('tech'))
})

test('tabFromView resolves writing and essay aliases to the dedicated writing tab', () => {
  assert.equal(examModule.tabFromView('writing'), 'writing')
  assert.equal(examModule.tabFromView('essays'), 'writing')
  assert.equal(examModule.tabFromView('essay'), 'writing')
  assert.equal(examModule.tabFromView('practice'), 'practice')
  assert.equal(examModule.tabFromView(null), 'overview')
})
