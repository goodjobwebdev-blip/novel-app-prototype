import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'
import { continueStory, listDiscoveries, previewDeletion, regenerate, replay } from '../src/features/interactive-story/index.ts'

const { book, db, p } = await persistenceTestEnvironment()
const { advancePlay, choosePlayer, commitLiveResult, readPlay, removeTurns, updateDiscovery } =
  await import('../src/data/visual-novel.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')

async function play(state, kind, elements) {
  const raw = JSON.stringify({ schemaVersion: 1, elements })
  return (await playLiveTurn(state, { kind }, new AbortController().signal, {
    fits: () => true,
    generate: async () => ({ raw }),
    summarize: async () => assert.fail('Unexpected summary request'),
  })).saved
}

async function fixture(t) {
  const { book: { id }, chapter } = await book(t)
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Midnight', 'visualNovel')
  const player = await p.createCodexEntry(id, 'John')
  await db.table('entities').update(id, { overview: 'A train rolls in.' })
  const setup = await readPlay({ bookId: id, sceneId: scene.id, draftId: 'original' })
  const { state } = await choosePlayer(setup.state, player.id)
  return play(state, 'start', [
    { speaker: 'narrator', text: 'Someone waves.' },
    { speaker: 'ada', text: 'Last call!', changes: [
      { kind: 'introduce', alias: 'ada', loreType: 'character', title: 'Ada', description: 'A conductor.' },
      { kind: 'introduce', alias: 'station', loreType: 'place', title: 'Station', description: 'A busy station.' },
      { kind: 'situation', location: 'station', present: ['player', 'ada'] },
    ] },
  ])
}

const ref = ({ sourceTurnId, localId }) => ({ sourceTurnId, localId })
const finish = state => commitLiveResult(state, 'The train left.', new AbortController().signal)
const drafts = async state => (await p.listEntitiesByBook(state.bookId, 'codexEntry')).filter(entry => entry.codexStatus === 'draft')
const remove = (story, id) => removeTurns({ ...previewDeletion(story, id), confirmed: true })

test('only revealed discoveries are editable and corrections persist without rewriting history', async t => {
  const { story, state } = await fixture(t)
  const first = story.turns[0]
  assert.equal(listDiscoveries(story).length, 0)
  await assert.rejects(updateDiscovery(state, { sourceTurnId: first.id, localId: first.changes[0].value.localId }, true), /discovery/)
  const ready = await advancePlay(state)
  const [ada, station] = listDiscoveries(ready.story)
  assert.ok(ada.saveOnFinish && station.saveOnFinish)
  await assert.rejects(updateDiscovery(ready.state, { ...ref(ada), title: ' ' }), /non-empty/)
  const edited = await updateDiscovery(ready.state, {
    ...ref(ada), title: 'Ada Lee', description: 'An engineer.', appearance: 'A red coat.',
  })
  const unchecked = await updateDiscovery(edited.state, { ...ref(station), saveOnFinish: false })
  const resumed = await readPlay(state)
  assert.deepEqual(resumed.story.turns[0], first)
  assert.equal(replay(resumed.story).currentElement.speakerLabel, 'Ada Lee')
  assert.equal(continueStory(resumed.story).memory.discoveries[0].appearance, 'A red coat.')
  assert.equal(regenerate(resumed.story).memory.discoveries.length, 0)
  assert.equal(listDiscoveries(resumed.story)[1].saveOnFinish, false)
  assert.equal((await drafts(state)).length, 0)
  const done = await finish(unchecked.state)
  const [entry] = await drafts(state)
  assert.equal(entry.title, 'Ada Lee')
  assert.equal(entry.typeId, 'lore-character')
  assert.match(entry.content, /An engineer\.[\s\S]*A red coat\./)
  assert.equal(entry.vnDiscovery, undefined)
  assert.equal(listDiscoveries(done.story)[0].entryId, entry.id)
  assert.equal(listDiscoveries(done.story)[1].entryId, undefined)
  await assert.rejects(updateDiscovery(done.state, ref(station), true), /playing/)
  await remove(done.story, first.id)
  assert.deepEqual((await drafts(state)).map(row => row.id), [entry.id])
})

test('save now is atomic, cannot be replayed and keeps Codex edits independent on finish', async t => {
  const ready = await advancePlay((await fixture(t)).state)
  const [ada] = listDiscoveries(ready.story)
  await assert.rejects(withTransactionPaused(t, db,
    () => updateDiscovery(ready.state, ref(ada), true),
    () => updateDiscovery(ready.state, { ...ref(ada), title: 'Ada Lee' }, true)), { code: 'DOCUMENT_CONFLICT' })
  const [entry] = await drafts(ready.state)
  assert.equal(entry.title, 'Ada Lee')
  const current = await readPlay(ready.state)
  await assert.rejects(updateDiscovery(current.state, ref(ada), true), /already been saved/)
  await p.renameEntity(entry.id, 'Ada M.')
  const done = await finish(current.state)
  assert.deepEqual((await drafts(done.state)).map(row => row.title).sort(), ['Ada M.', 'Station'])
  await p.deleteEntityTree(done.state.sceneId)
  assert.equal((await drafts(done.state)).length, 2)
})

test('regeneration and deletion prune temporary choices only for the removed version', async t => {
  const ready = await advancePlay((await fixture(t)).state)
  const [ada, station] = listDiscoveries(ready.story)
  const named = await updateDiscovery(ready.state, { ...ref(ada), title: 'Ada Lee' })
  const saved = await updateDiscovery(named.state, ref(station), true)
  const later = await play(saved.state, 'continue', [
    { speaker: 'ada', text: 'Where is my ticket?', changes: [
      { kind: 'introduce', alias: 'ticket', loreType: 'object', title: 'Ticket', description: 'Torn.' },
    ] },
  ])
  const ticket = listDiscoveries(later.story)[2]
  const edited = await updateDiscovery(later.state, { ...ref(ticket), saveOnFinish: false })
  const changed = await play(edited.state, 'regenerate', [{ speaker: 'ada', text: 'Never mind.' }])
  assert.equal(replay(changed.story).currentElement.speakerLabel, 'Ada Lee')
  assert.deepEqual(listDiscoveries(changed.story).map(row => row.title), ['Ada Lee', 'Station'])
  assert.equal(changed.state.discoveryChoices.length, 2)
  const earlier = await remove(changed.story, changed.state.headTurnId)
  assert.equal(listDiscoveries(earlier.story)[0].title, 'Ada Lee')
  const replacement = await play(earlier.state, 'regenerate', [{ speaker: 'narrator', text: 'Silence.' }])
  assert.deepEqual(replacement.state.discoveryChoices, [])
  assert.deepEqual(listDiscoveries(replacement.story), [])
  assert.deepEqual((await drafts(ready.state)).map(row => row.title), ['Station'])
})

test('finishing again neither duplicates a saved article nor recreates one deleted in Codex', async t => {
  const ready = await advancePlay((await fixture(t)).state)
  const later = await play(ready.state, 'continue', [{ speaker: 'ada', text: 'Goodbye.' }])
  const done = await finish(later.state)
  const [ada, station] = listDiscoveries(done.story)
  const reopened = await remove(done.story, done.state.headTurnId)
  await p.deleteEntityTree(ada.entryId)
  await finish(reopened.state)
  assert.deepEqual((await drafts(ready.state)).map(row => row.id), [station.entryId])
})

test('failure writing the result rolls back every new Codex article and receipt', async t => {
  const ready = await advancePlay((await fixture(t)).state)
  const failure = t.mock.method(db.table('vnResults'), 'add', () => { throw new Error('Result failed') })
  await assert.rejects(finish(ready.state), /Result failed/)
  failure.mock.restore()
  assert.equal((await drafts(ready.state)).length, 0)
  assert.deepEqual((await readPlay(ready.state)).state, ready.state)
  await finish(ready.state)
  assert.equal((await drafts(ready.state)).length, 2)
})
