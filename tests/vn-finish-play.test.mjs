import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { advancePlay, choosePlayer, readPlay, removeTurns } = await import('../src/data/visual-novel.ts')
const { previewDeletion } = await import('../src/features/interactive-story/engine.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { finishLiveScene } = await import('../src/features/visual-novel/live/finish.ts')
const { changeSceneDrafts, sceneDrafts, sceneDraftKey } = await import('../src/features/scene-drafts/drafts.ts')
const { playableSummary, projectBookScenes } = await import('../src/features/scene-drafts/scene-reader.ts')

async function fixture(t) {
  const { book: { id }, chapter } = await book(t)
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Midnight', 'visualNovel')
  const player = await p.createCodexEntry(id, 'John')
  await db.table('entities').update(id, { overview: 'A meeting at the café.' })
  const select = async draftId => choosePlayer((await readPlay(sceneDraftKey(scene, draftId))).state, player.id)
  return { scene, select, state: (await select('original')).state }
}

const never = async () => assert.fail('Unexpected provider request')
const client = { fits: () => true, summarize: never, generate: never }
const arrival = [
  { speaker: 'narrator', text: 'Someone approaches.' },
  { speaker: 'guest', text: 'Call me Emily.', changes: [
    { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Emily', description: 'A waitress.' },
    { kind: 'situation', location: null, present: ['player', 'guest'] },
    { kind: 'progress', target: 'player', change: 'Met Emily.' },
  ] },
]
async function play(state, elements, options = {}) {
  const action = { kind: state.headTurnId ? 'continue' : 'start' }
  const raw = JSON.stringify({ schemaVersion: 1, elements })
  return (await playLiveTurn(state, action, new AbortController().signal, {
    ...client, generate: async () => ({ raw }), ...options,
  })).saved
}
const finish = (state, summarize, signal = new AbortController().signal) =>
  finishLiveScene(state, signal, { ...client, summarize })
const count = state => db.table('vnResults').where('bookId').equals(state.bookId).count()
const done = async () => JSON.stringify({ summary: 'John met Emily.' })

test('finishing is explicit, safe to retry, and invalidated by deleting the ending', async t => {
  const { state } = await fixture(t)
  const first = await play(state, arrival)
  await assert.rejects(finish(first.state, never), /last line/)
  const ready = await advancePlay(first.state)
  await assert.rejects(finish(ready.state, async () => '{"summary":"a","discoveries":[]}'), /summary/)
  const controller = new AbortController()
  await assert.rejects(finish(ready.state, async () => {
    controller.abort()
    return done()
  }, controller.signal), { name: 'AbortError' })
  assert.equal(await count(state), 0)
  assert.deepEqual((await readPlay(state)).state, ready.state)
  const complete = await finish(ready.state, async () => {
    await assert.rejects(play(ready.state, [], { generate: never }), /already in progress/)
    return done()
  })
  assert.equal(complete.state.phase, 'finished')
  assert.equal(complete.state.revision, ready.state.revision + 1)
  assert.equal(complete.result.inputRevision, ready.story.opening.inputRevision)
  assert.equal(complete.result.discoveries[0].title, 'Emily')
  assert.deepEqual(complete.result.progressions[0].sourceTurnIds, [ready.state.headTurnId])
  assert.deepEqual((await readPlay(state)).result, complete.result)
  await assert.rejects(finish(ready.state, never), { code: 'DOCUMENT_CONFLICT' })
  assert.equal(await count(state), 1)
  await removeTurns({ ...previewDeletion(complete.story, ready.state.headTurnId), confirmed: true })
  assert.equal(await count(state), 0)
  assert.equal((await readPlay(state)).state.phase, 'setup')
})

test('a concurrent deletion cannot publish a stale summary', async t => {
  const { state } = await fixture(t)
  const ready = await advancePlay((await play(state, arrival)).state)
  await assert.rejects(finish(ready.state, async () => {
    await removeTurns({ ...previewDeletion(ready.story, ready.state.headTurnId), confirmed: true })
    return done()
  }), { code: 'DOCUMENT_CONFLICT' })
  assert.equal(await count(state), 0)
  assert.equal((await readPlay(state)).story.turns.length, 0)
})

test('the full path survives compression and only the main ending supplies the Book summary', async t => {
  const { scene, select, state } = await fixture(t)
  const both = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Alone' })
  const alternateId = sceneDrafts(both).at(-1).id
  const alternate = await play((await select(alternateId)).state, [{ speaker: 'narrator', text: 'No one arrives.' }])
  await finish(alternate.state, async () => JSON.stringify({ summary: 'John waited alone.' }))
  const summary = async scene => playableSummary((await projectBookScenes([scene]))[0])
  assert.equal(await summary(both), '')

  const first = await advancePlay((await play(state, arrival)).state)
  const second = await play(first.state, [{ speaker: 'guest', text: 'Tea?' }])
  const third = await play(second.state, [{ speaker: 'narrator', text: 'The clock strikes.' }], {
    fits: messages => messages.length <= 4,
    summarize: async () => JSON.stringify({ summary: 'Shortened history', unresolved: [] }),
  })
  const main = await finish(third.state, async messages => {
    assert.match(messages[1].content, /Call me Emily/)
    assert.doesNotMatch(messages[1].content, /Shortened history|No one arrives/)
    return done()
  })
  assert.equal(main.result.discoveries[0].sourceTurnId, first.state.headTurnId)
  assert.equal(main.story.turns.length, 3)
  assert.equal(await count(state), 2)
  assert.equal(await summary(both), 'John met Emily.')
  const promoted = await changeSceneDrafts(both, { type: 'promote', id: alternateId })
  assert.equal(await summary(promoted), 'John waited alone.')
  assert.equal((await readPlay(state)).result.summary, 'John met Emily.')
  const entries = await p.listEntitiesByBook(state.bookId, 'codexEntry')
  assert.equal(entries.length, 2)
  const guest = entries.find(row => row.id === main.state.discoveryChoices[0].entryId)
  assert.equal(guest.title, 'Emily')
  assert.equal(guest.codexStatus, 'draft')
  assert.equal(guest.vnDiscovery, undefined)
})
