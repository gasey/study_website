import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'

async function loadTsModule(relPath) {
  const source = await fs.readFile(new URL(relPath, import.meta.url), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  return {
    source,
    mod: await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64')),
  }
}

const { source: computerLibrarySource, mod: computerLibrary } = await loadTsModule(
  '../src/lib/computerLibrary.ts',
)

test('parseComputerTrack normalizes valid track ids and falls back to all', () => {
  assert.equal(computerLibrary.parseComputerTrack('all'), 'all')
  assert.equal(computerLibrary.parseComputerTrack('non-technical'), 'non-technical')
  assert.equal(computerLibrary.parseComputerTrack('technical'), 'technical')
  assert.equal(computerLibrary.parseComputerTrack('  NON-TECHNICAL '), 'non-technical')
  assert.equal(computerLibrary.parseComputerTrack('Technical'), 'technical')
  assert.equal(computerLibrary.parseComputerTrack(''), 'all')
  assert.equal(computerLibrary.parseComputerTrack(null), 'all')
  assert.equal(computerLibrary.parseComputerTrack(undefined), 'all')
  assert.equal(computerLibrary.parseComputerTrack('unknown-track'), 'all')
})

test('all 3 computer tracks are defined with valid labels, titles, subtitles, and topics', () => {
  assert.deepEqual(computerLibrary.COMPUTER_TRACK_IDS, ['all', 'non-technical', 'technical'])

  for (const id of computerLibrary.COMPUTER_TRACK_IDS) {
    const track = computerLibrary.COMPUTER_TRACKS[id]
    assert.ok(track, `Missing track config for ${id}`)
    assert.equal(track.id, id)
    assert.ok(track.label.trim().length > 0)
    assert.ok(track.title.trim().length > 0)
    assert.ok(track.subtitle.trim().length > 0)
    assert.ok(track.syllabusTopics.length >= 5)

    const seenTopics = new Set()
    for (const topic of track.syllabusTopics) {
      assert.match(
        topic.id,
        /^computer-science\/[a-z0-9-]+$/,
        `Topic ${topic.id} must be under computer-science/`,
      )
      assert.ok(topic.label.trim().length > 0)
      assert.ok(!seenTopics.has(topic.id), `Duplicate syllabus topic ${topic.id} in ${id}`)
      seenTopics.add(topic.id)
    }

    if (track.topicIds !== undefined) {
      assert.equal(
        new Set(track.topicIds).size,
        track.topicIds.length,
        `Duplicate topicIds in ${id}`,
      )
      for (const tid of track.topicIds) {
        assert.match(tid, /^computer-science\/[a-z0-9-]+$/)
      }
      assert.deepEqual(
        track.syllabusTopics.map((t) => t.id),
        track.topicIds,
        `syllabusTopics must match topicIds order for ${id}`,
      )
    }

    if (track.collectionIds !== undefined) {
      assert.ok(track.collectionIds.length > 0, `collectionIds must be non-empty for ${id}`)
      assert.ok(
        track.collectionIds.length <= 12,
        `collectionIds for ${id} (${track.collectionIds.length}) must respect backend max-12 limit`,
      )
      assert.equal(
        new Set(track.collectionIds).size,
        track.collectionIds.length,
        `Duplicate collectionIds in ${id}`,
      )
    }
  }
})

test('all track leaves collectionIds & topicIds undefined and lists all 7 syllabus units', () => {
  const all = computerLibrary.COMPUTER_TRACKS.all
  assert.equal(all.collectionIds, undefined)
  assert.equal(all.topicIds, undefined)
  assert.equal(all.syllabusTopics.length, 7)
})

test('non-technical track strictly excludes programming and data-structures', () => {
  const nonTech = computerLibrary.COMPUTER_TRACKS['non-technical']
  assert.equal(nonTech.topicIds.length, 5)
  assert.equal(nonTech.syllabusTopics.length, 5)
  assert.ok(!nonTech.topicIds.includes('computer-science/programming'))
  assert.ok(!nonTech.topicIds.includes('computer-science/data-structures'))
  assert.ok(
    !nonTech.syllabusTopics.some(
      (t) => t.id === 'computer-science/programming' || t.id === 'computer-science/data-structures',
    ),
  )
  assert.ok(nonTech.topicIds.includes('computer-science/office-applications'))
  assert.ok(nonTech.topicIds.includes('computer-science/computer-systems-and-architecture'))
  assert.ok(nonTech.topicIds.includes('computer-science/operating-systems'))
  assert.ok(nonTech.topicIds.includes('computer-science/networking'))
  assert.ok(nonTech.topicIds.includes('computer-science/databases'))
  assert.ok(nonTech.collectionIds.length <= 12)
})

test('technical track includes both programming and data-structures across 6 syllabus units', () => {
  const tech = computerLibrary.COMPUTER_TRACKS.technical
  assert.equal(tech.topicIds.length, 6)
  assert.equal(tech.syllabusTopics.length, 6)
  assert.ok(tech.topicIds.includes('computer-science/programming'))
  assert.ok(tech.topicIds.includes('computer-science/data-structures'))
  assert.ok(tech.topicIds.includes('computer-science/databases'))
  assert.ok(tech.topicIds.includes('computer-science/operating-systems'))
  assert.ok(tech.topicIds.includes('computer-science/networking'))
  assert.ok(tech.topicIds.includes('computer-science/computer-systems-and-architecture'))
  assert.ok(tech.collectionIds.length <= 12)
})

test('computerLibrary.ts contains zero mizo references and zero AI/LLM mentions', () => {
  assert.equal(/\bmizo/i.test(computerLibrarySource), false, 'Must not contain mizo references')
  assert.equal(
    /\b(ai[- ](generated|assisted|powered)|chatgpt|openai|anthropic|gemini|claude|llm)\b/i.test(
      computerLibrarySource,
    ),
    false,
    'Must not mention AI/LLM/model names',
  )
})
