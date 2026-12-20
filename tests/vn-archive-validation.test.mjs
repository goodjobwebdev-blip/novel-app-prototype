import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptTurn, continueStory, createStory, regenerate, start,
} from '../src/features/interactive-story/index.ts'
import { buildSceneResult } from '../src/features/interactive-story/result.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { parseTurn } from '../src/features/visual-novel/live/protocol.ts'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

await persistenceTestEnvironment()
const { validateVisualNovelArchive: validate } = await import('../src/data/vn-archive-validation.ts')
const { prepareMemory } = await import('../src/features/visual-novel/live/memory.ts')

const key = { bookId: 'book', sceneId: 'scene', draftId: 'original' }
const player = { kind: 'codex', entryId: 'john' }

function source() {
  return {
    entities: [
      { id: key.bookId, type: 'book' },
      { id: key.sceneId, bookId: key.bookId, type: 'scene', content: '', sceneDrafts: {
        main: { id: key.draftId, name: 'Main', format: 'visualNovel' },
        alternatives: [{ id: 'alternate', name: 'Private', format: 'visualNovel' }],
      } },
      { id: player.entryId, type: 'codexEntry', bookId: key.bookId },
    ],
    visualNovel: { states: [], frames: [], turns: [], results: [], shots: [] },
  }
}

function add(story, request, id, element) {
  const raw = '  ' + JSON.stringify({ schemaVersion: 1, elements: [element] }) + '\n'
  return acceptTurn(story, request, id, parseTurn(raw, story, request))
}

async function archive() {
  let story = createStory({
    ...key, id: 'opening', inputRevision: 'live-1:revision', throughTurnId: null,
    orderedMessages: [{ role: 'system', content: 'John stands at the station.' }],
    initialSituation: { location: null, present: [player] }, referenceMap: { player },
  }, [{ entryId: 'john', title: 'John', loreTypeId: 'lore-character' }], 'john')
  const arrival = {
    speaker: 'secret_witness', text: 'Wait!',
    changes: [
      { kind: 'introduce', alias: 'secret_witness', loreType: 'character', title: 'Emily', description: 'A traveler.' },
      { kind: 'situation', location: null, present: ['player', 'secret_witness'] },
    ],
  }
  story = add(story, start(story), 'unused', arrival)
  story = add(story, regenerate(story), 'selected', arrival)
  story = add(story, continueStory(story), 'second', { speaker: 'secret_witness', text: 'Is this yours?' })
  const request = continueStory(story)
  const { frame } = await prepareMemory(story, request, [], messages => messages.length <= 4,
    async () => JSON.stringify({ summary: 'Emily arrived.', unresolved: ['Identify the owner.'] }))
  assert.equal(frame.throughTurnId, 'selected')
  story = add(story, request, 'last', {
    speaker: 'narrator', text: 'Emily looks relieved.',
    changes: [{ kind: 'progress', target: 'secret_witness', change: 'Found the owner.' }],
  })
  const data = source()
  data.visualNovel.states.push({ ...story.state, phase: 'finished', revision: story.state.revision + 1 })
  data.visualNovel.frames.push({ ...story.opening, entries: story.entries }, frame)
  data.visualNovel.turns.push(...story.turns)
  data.visualNovel.results.push(buildSceneResult(story, 'John met Emily.'))
  return JSON.parse(JSON.stringify(data))
}

function rejectChanges(data, changes) {
  validate(data)
  for (const change of changes) {
    const copy = structuredClone(data)
    change(copy.visualNovel, copy.entities)
    assert.throws(() => validate(copy), /Visual Novel/, String(change))
  }
}

test('unplayed alternatives require a payload, while legacy manuscripts need none', () => {
  const data = source()
  validate(data)
  delete data.visualNovel
  assert.throws(() => validate(data), /Visual Novel/)
  delete data.entities[1].sceneDrafts
  assert.doesNotThrow(() => validate(data))
})

test('graph validation checks all versions, ownership, context, cursor, revision and field boundaries', async () => {
  rejectChanges(await archive(), [
    (_, entities) => { entities[1].sceneDrafts.alternatives[0].id = key.draftId },
    (_, entities) => { entities[1].content = 'overlapping manuscript' },
    (_, entities) => { entities[2].bookId = 'other' },
    (_, entities) => { entities[2].vnProgressed = true },
    vn => { vn.states[0].cursor.elementIndex++ },
    vn => { vn.states[0].revision = -1 },
    vn => { vn.states[0].playerLocked = false },
    vn => { vn.states.push(vn.states[0]) },
    vn => { vn.turns[0].id = vn.turns[1].id },
    vn => { vn.turns[0].parentTurnId = 'unused' },
    vn => { vn.turns[1].parentTurnId = 'second' },
    vn => { vn.turns[2].parentTurnId = 'missing' },
    vn => { vn.turns[3].contextId = vn.frames[1].id },
    vn => { vn.turns[3].draftId = 'alternate' },
    vn => { vn.turns[3].sceneId = 'other' },
    vn => { vn.turns[3].illustrationFrequency = 'invalid' },
    vn => { vn.turns[3].illustrationMode = 'invalid' },
    vn => { vn.turns[3].illustrationMode = 'line' },
    vn => { vn.frames[0].entries[0].apiKey = 'forbidden' },
    vn => { vn.states[0].cursor.localConnectionFingerprint = 'forbidden' },
    vn => { vn.imageJobs = [] },
    vn => { vn.turns[0].assistantJson = '{"credentials":"forbidden"}' },
    vn => { vn.turns[2].assistantJson = vn.turns[2].assistantJson.replace('secret_witness', 'unknown') },
  ])
})

test('compaction and completion must match the recorded branch, aliases and progression origins', async () => {
  rejectChanges(await archive(), [
    vn => { vn.frames[1].id = vn.frames[0].id },
    vn => { vn.frames[1].throughTurnId = 'unused' },
    vn => { vn.frames[1].openingId = 'missing' },
    vn => { vn.frames[1].inputRevision = 'live-1:other' },
    vn => { vn.frames[1].summary = 'Unrelated' },
    vn => { vn.frames[1].orderedMessages[0].content += 'modified' },
    vn => { delete vn.frames[1].referenceMap.secret_witness },
    vn => { vn.frames[1].initialSituation.present.pop() },
    vn => { vn.results.length = 0 },
    vn => { vn.results[0].headTurnId = 'second' },
    vn => { vn.results[0].discoveries[0].sourceTurnId = 'unused' },
    vn => { vn.results[0].discoveries[0].entryId = 'forged' },
    vn => { vn.results[0].discoveries[0].assetId = 'missing' },
    vn => { vn.results[0].progressions[0].sourceTurnIds = ['unused'] },
    (vn, entities) => { entities.push({ ...entities[2], id: vn.results[0].discoveries[0].entryId }) },
  ])
})

test('scripted scenes retain the demo wire format and reject additional provider fields', () => {
  const { story, first } = scriptedScene(key, player.entryId, { name: 'An old friend' })
  const played = acceptTurn(story, start(story), 'one', first)
  const data = source()
  data.visualNovel.states.push(played.state)
  data.visualNovel.frames.push({ ...played.opening, entries: played.entries })
  data.visualNovel.turns.push(...played.turns)
  rejectChanges(data, [vn => {
    const wire = JSON.parse(vn.turns[0].assistantJson)
    wire.providerJobId = 'forbidden'
    vn.turns[0].assistantJson = JSON.stringify(wire)
  }])
})

test('discovery preferences belong to revealed introductions and ordinary Book articles', async () => {
  const data = await archive()
  const { localId, sourceTurnId } = data.visualNovel.results[0].discoveries[0]
  data.visualNovel.states[0].discoveryChoices = [{ localId, sourceTurnId, saveOnFinish: false }]
  const choice = vn => vn.states[0].discoveryChoices[0]
  rejectChanges(data, [
    vn => { choice(vn).sourceTurnId = 'unused' },
    vn => { choice(vn).saveOnFinish = 'yes' },
    vn => { choice(vn).saveOnFinish = true },
    vn => { choice(vn).entryId = 'scene' },
    vn => { choice(vn).entryId = vn.results[0].discoveries[0].entryId },
    vn => { choice(vn).title = 'A forged result' },
    vn => { choice(vn).provider = 'secret' },
    vn => { vn.states[0].discoveryChoices.push(choice(vn)) },
  ])
})
