import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'
import { continueStory, previewDeletion, regenerate, replay, respond, start } from '../src/features/interactive-story/index.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'

const { book, db, p } = await persistenceTestEnvironment()
const { capturePlayVersions, changeSceneDrafts, sceneDraftKey } = await import('../src/features/scene-drafts/drafts.ts')
const { advancePlay, choosePlayer, commitTurn, finishPlay, readPlay, removeTurns } =
  await import('../src/data/visual-novel.ts')

const conflict = { code: 'DOCUMENT_CONFLICT' }
const entities = db.table('entities')
const rows = (table, key) => db.table(table).where('[bookId+sceneId+draftId]')
  .equals([key.bookId, key.sceneId, key.draftId]).toArray()

async function playable(scene) {
  const main = { id: 'original', name: 'Play', format: 'visualNovel' }
  await entities.update(scene.id, { sceneDrafts: { main, alternatives: [] } })
  return sceneDraftKey(scene, main.id)
}

async function setup(t) {
  const { book: owner, chapter, scene } = await book(t)
  await entities.update(owner.id, { overview: 'Two friends meet at a station.' })
  const john = await p.createCodexEntry(owner.id, 'John')
  const kate = await p.createCodexEntry(owner.id, 'Kate')
  const key = await playable(scene)
  return { key, chapter, john, kate }
}

function script({ bookId, sceneId, draftId, playerEntryId, revision }) {
  const demo = scriptedScene({ bookId, sceneId, draftId }, playerEntryId)
  demo.story.state.revision = revision
  return demo
}

async function begin(key, player) {
  const { state } = await choosePlayer((await readPlay(key)).state, player.id)
  const { story, first } = script(state)
  return commitTurn(state, story, start(story), crypto.randomUUID(), first)
}

async function readToEnd(session) {
  while (replay(session.story).canReveal) session = await advancePlay(session.state)
  return session
}

test('reopening the third line retains a pending shot, even after archival, without generation', async t => {
  const { key, john } = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const scene = await p.getEntity(key.sceneId)
  const saved = await begin(key, john)
  const { revision, headTurnId } = saved.state
  const bookRevision = (await p.getBook(key.bookId)).updatedAt
  const pending = { ...key, turnId: headTurnId, elementIndex: 1, requestId: 'rain', jobId: 'job' }
  await db.table('vnShots').add(pending)
  await assert.rejects(finishPlay(saved.state), /whole turn/)
  const second = await advancePlay(saved.state)
  await advancePlay(second.state)
  await assert.rejects(advancePlay(saved.state), conflict)
  await assert.rejects(advancePlay(second.state), conflict)
  assert.equal((await p.getBook(key.bookId)).updatedAt, bookRevision)
  assert.deepEqual(await p.getEntity(key.sceneId), scene)

  await p.archiveCodexEntry(john.id)
  const resumed = await readPlay(key)
  const view = replay(resumed.story)
  assert.deepEqual(resumed.state.cursor, { turnId: headTurnId, elementIndex: 2 })
  assert.equal(resumed.state.revision, revision)
  assert.equal(view.elementCount, 4)
  assert.equal(view.history[0].elements.length, 3)
  assert.equal(view.currentElement.text, saved.story.turns[0].elements[2].text)
  assert.deepEqual(view.shots, [pending])
  assert.deepEqual(resumed.story.entries, saved.story.entries)
  const { state, story } = await advancePlay(resumed.state)
  await assert.rejects(advancePlay(state), /Nothing left/)
  await assert.rejects(commitTurn(state, story, continueStory(story), 'late', script(state).second), /unavailable/)
  await finishPlay(state)
  const finished = await readPlay(key)
  assert.equal(finished.state.phase, 'finished')
  assert.equal(finished.result, undefined)
  assert.equal(fetch.mock.callCount(), 0)
})

test('setup saves the selected ID before generation and rejects stale choices and late turns', async t => {
  const { key, john, kate } = await setup(t)
  const initial = await readPlay(key)
  assert.deepEqual(await rows('vnStates', key), [])
  await assert.rejects(withTransactionPaused(t, db,
    () => choosePlayer(initial.state, kate.id),
    () => choosePlayer(initial.state, john.id)), conflict)
  const { state } = await readPlay(key)
  assert.equal(state.playerEntryId, john.id)
  const { story, first, malformed } = script(state)
  const request = start(story)
  await assert.rejects(commitTurn(state, story, request, 'broken', malformed), /reference/)
  assert.equal((await readPlay(key)).state.playerLocked, false)
  await assert.rejects(withTransactionPaused(t, db,
    () => commitTurn(state, story, request, 'late', first),
    () => choosePlayer(state, kate.id)), conflict)
  const changed = await readPlay(key)
  assert.equal(changed.state.playerEntryId, kate.id)
  assert.equal(changed.story, null)
  assert.deepEqual(await rows('vnTurns', key), [])
  const opening = script(changed.state)
  const before = (await p.getBook(key.bookId)).updatedAt
  const accepted = await commitTurn(changed.state, opening.story, start(opening.story), 'accepted', opening.first)
  assert.ok((await p.getBook(key.bookId)).updatedAt > before)
  assert.equal(accepted.state.playerLocked, true)
  assert.equal(accepted.state.playerEntryId, kate.id)
  assert.deepEqual(accepted.state.cursor, { turnId: 'accepted', elementIndex: 0 })
  await assert.rejects(choosePlayer(accepted.state, john.id), /locked/)
})

test('failure writing the Book revision rolls back the frame, turn, lock and cursor', async t => {
  const { key, john } = await setup(t)
  const selection = await choosePlayer((await readPlay(key)).state, john.id)
  const { story, first } = script(selection.state)
  const before = await p.getBook(key.bookId)
  const update = entities.update
  const failure = t.mock.method(entities, 'update', function (id, patch) {
    if (id === key.bookId) throw new Error('Book update failed')
    return update.call(this, id, patch)
  })
  await assert.rejects(commitTurn(selection.state, story, start(story), 'retry', first), /Book update failed/)
  failure.mock.restore()
  assert.deepEqual(await readPlay(key), selection)
  assert.deepEqual(await p.getBook(key.bookId), before)
  assert.deepEqual(await rows('vnFrames', key), [])
  assert.deepEqual(await rows('vnTurns', key), [])
  const retry = await commitTurn(selection.state, story, start(story), 'retry', first)
  assert.equal(retry.state.playerLocked, true)
})

test('regeneration retains immutable versions and confirmed deletion includes inactive descendants', async t => {
  const { key, chapter, john, kate } = await setup(t)
  const sibling = await playable(await p.createStructuralEntity('scene', key.bookId, chapter.id))
  const other = await begin(sibling, kate)
  const first = await readToEnd(await begin(key, john))
  const rootId = first.state.headTurnId
  const { second, alternate, malformed } = script(first.state)
  const reply = await readToEnd(await commitTurn(first.state, first.story, respond(first.story, 'A detective.'), 'reply', second))
  const old = previewDeletion(reply.story, rootId)
  const replacement = regenerate(reply.story, 'No envelope.')
  await assert.rejects(commitTurn(reply.state, reply.story, replacement, 'new', malformed), /reference/)
  assert.equal((await readPlay(key)).state.headTurnId, 'reply')
  await commitTurn(reply.state, reply.story, replacement, 'new', alternate)
  await assert.rejects(commitTurn(reply.state, reply.story, replacement, 'late', alternate), conflict)
  await assert.rejects(removeTurns({ ...old, confirmed: true }), conflict)

  const shot = { ...key, turnId: 'reply', elementIndex: 1, requestId: 'discarded', assetId: 'shared' }
  await db.table('vnShots').add(shot)
  await db.table('vnFrames').add({ ...reply.story.opening, id: 'summary-frame', throughTurnId: 'reply' })
  await db.table('vnResults').add({
    ...key, headTurnId: 'reply', inputRevision: 'older', summary: 'A new clue.',
    closingSituation: replay(reply.story).situation, progressions: [], discoveries: [],
  })
  const { story } = await readPlay(key)
  assert.equal(story.turns.length, 3)
  assert.equal(story.turns.find(turn => turn.id === 'reply').assistantJson, second.assistantJson)
  assert.deepEqual(story.shots, [shot])
  assert.deepEqual(replay(story).shots, [])
  assert.deepEqual(replay(story).history.map(turn => turn.id), [rootId, 'new'])
  const preview = previewDeletion(story, rootId)
  assert.equal(preview.count, 3)
  await assert.rejects(removeTurns({ ...preview, count: 2, confirmed: true }), /count/)
  await removeTurns({ ...preview, confirmed: true })
  const empty = await readPlay(key)
  assert.equal(empty.state.playerLocked, true)
  assert.equal(empty.state.playerEntryId, john.id)
  assert.equal(empty.state.phase, 'setup')
  assert.equal(empty.state.cursor, null)
  assert.equal(empty.story.opening.id, first.story.opening.id)
  assert.equal((await rows('vnFrames', key)).length, 1)
  for (const table of ['vnTurns', 'vnResults', 'vnShots']) assert.deepEqual(await rows(table, key), [])
  await assert.rejects(choosePlayer(empty.state, kate.id), /locked/)
  await commitTurn(empty.state, empty.story, start(empty.story), 'restart', script(empty.state).first)
  assert.deepEqual(await readPlay(sibling), other)
})

test('a late response cannot bypass missing setup, damaged metadata or a deleted playable alternate', async t => {
  const { key, john } = await setup(t)
  const current = await p.getEntity(key.sceneId)
  const changed = await changeSceneDrafts(current, { type: 'create', format: 'visualNovel', name: 'Alternate' })
  const id = changed.sceneDrafts.alternatives[0].id
  const alternate = sceneDraftKey(changed, id)
  await assert.rejects(readPlay(alternate, { mainOnly: true }), conflict)
  const { state } = await choosePlayer((await readPlay(alternate)).state, john.id)
  const { story, first } = script(state)
  const save = () => commitTurn(state, story, start(story), 'late', first)
  await entities.update(key.bookId, { overview: '   ' })
  await assert.rejects(save(), /Overview/)
  await entities.update(key.bookId, { overview: 'Back at the station.' })
  const { main, alternatives } = changed.sceneDrafts
  await entities.update(changed.id, { sceneDrafts: { main, alternatives: [...alternatives, ...alternatives] } })
  await assert.rejects(save(), conflict)
  await entities.update(changed.id, { sceneDrafts: changed.sceneDrafts })
  await assert.rejects(withTransactionPaused(t, db, save,
    () => changeSceneDrafts(changed, { type: 'delete', id, expectedPlay: state })), conflict)
  await assert.rejects(readPlay(alternate), conflict)
  for (const table of ['vnStates', 'vnFrames', 'vnTurns']) assert.deepEqual(await rows(table, alternate), [])
})

test('a stale draft deletion cannot erase a turn saved after the sheet opened', async t => {
  const { key, john } = await setup(t)
  const scene = await changeSceneDrafts(await p.getEntity(key.sceneId), { type: 'create', format: 'visualNovel', name: 'Alternate' })
  const id = scene.sceneDrafts.alternatives[0].id
  const alternate = sceneDraftKey(scene, id)
  const { state } = await choosePlayer((await readPlay(alternate)).state, john.id)
  const before = await capturePlayVersions(scene)
  const { story, first } = script(state)
  await commitTurn(state, story, start(story), 'new-head', first)
  const remove = versions => changeSceneDrafts(scene, { type: 'delete', id, expectedPlay: versions.get(id) })
  await assert.rejects(remove(before), conflict)
  assert.equal((await readPlay(alternate)).state.headTurnId, 'new-head')
  await remove(await capturePlayVersions(scene))
  await assert.rejects(readPlay(alternate), conflict)
})
