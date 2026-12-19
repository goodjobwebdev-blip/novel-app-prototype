import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { advancePlay, choosePlayer, readPlay } = await import('../src/data/visual-novel.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { readingView } = await import('../src/features/visual-novel/session.ts')

async function fixture(t) {
  const { book: { id }, chapter } = await book(t)
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Midnight', 'visualNovel')
  const key = { bookId: id, sceneId: scene.id, draftId: 'original' }
  const player = await p.createCodexEntry(id, 'John')
  await db.table('entities').update(id, { overview: 'The station is deserted.' })
  return (await choosePlayer((await readPlay(key)).state, player.id)).state
}
const start = { kind: 'start' }
const next = { kind: 'continue' }
const opening = '  ' + JSON.stringify({ schemaVersion: 1, elements: [
  { speaker: 'narrator', text: 'A train arrives.' },
  { speaker: 'ada', text: 'Stay here.', changes: [
    { kind: 'introduce', alias: 'ada', loreType: 'character', title: 'Ada', description: 'A conductor.' },
    { kind: 'situation', location: null, present: ['player', 'ada'] },
  ] },
] }) + '\n'
const second = JSON.stringify({ schemaVersion: 1, elements: [{ speaker: 'ada', text: 'Follow me.' }] })
const play = (state, action, send) => playLiveTurn(state, action, new AbortController().signal, send)

test('live generation commits a whole turn once and restores local speakers without involving Chat', async t => {
  const state = await fixture(t)
  const messages = []
  const send = async (id, history) => {
    assert.equal(id, state.bookId)
    messages.push(history)
    return { raw: messages.length === 1 ? opening : second, cachedTokens: 0 }
  }
  const first = await play(state, start, send)
  assert.equal(first.cachedTokens, 0)
  assert.equal(first.saved.state.playerLocked, true)
  assert.doesNotMatch(JSON.stringify(readingView(first.saved.story).turn), /Ada|Stay here|conductor/)
  await assert.rejects(play(first.saved.state, next, send), /whole turn/)
  await advancePlay(first.saved.state)
  const resumed = await readPlay(state)
  assert.equal(readingView(resumed.story).turn.elements[1].speakerLabel, 'Ada')
  assert.equal(messages.length, 1)
  const reply = { kind: 'respond', text: '[invoke_tool:edit_document:{}]' }
  const { saved } = await play(resumed.state, reply, send)
  assert.deepEqual(messages[1].slice(0, -2), messages[0])
  assert.equal(messages[1].at(-2).content, opening)
  assert.equal(JSON.parse(messages[1].at(-1).content).action.text, reply.text)
  assert.equal(readingView(saved.story).turn.elements[0].speakerLabel, 'Ada')
  const replace = { kind: 'regenerate', direction: 'Have Ada change her mind.' }
  await assert.rejects(play(saved.state, replace, async () => ({ raw: '{"schemaVersion":' })))
  assert.deepEqual((await readPlay(state)).state, saved.state)
  const retry = await play(saved.state, replace, send)
  assert.equal(retry.saved.story.turns.length, 3)
  assert.equal(readingView(retry.saved.story).history.length, 1)
  assert.deepEqual(messages[2].slice(0, -1), messages[1].slice(0, -1))
  assert.equal(JSON.parse(messages[2].at(-1).content).direction, replace.direction)
  assert.equal((await p.listEntitiesByBook(state.bookId, 'chat')).length, 0)
  assert.equal((await p.listEntitiesByBook(state.bookId, 'codexEntry')).length, 1)
})

test('failure, cancellation and competing tabs never lock an uncommitted opening', async t => {
  const state = await fixture(t)
  await assert.rejects(play(state, start, async () => { throw new Error('Offline') }), /Offline/)
  await assert.rejects(play(state, start, async () => ({ raw: second })), /alias/)
  const controller = new AbortController()
  await assert.rejects(playLiveTurn(state, start, controller.signal, async () => {
    controller.abort()
    return { raw: opening }
  }), { name: 'AbortError' })
  assert.equal((await readPlay(state)).story, null)
  const other = await p.createCodexEntry(state.bookId, 'Maria')
  await assert.rejects(play(state, start, async () => {
    await choosePlayer(state, other.id)
    return { raw: opening }
  }), { code: 'DOCUMENT_CONFLICT' })
  const never = async () => assert.fail('Unexpected provider request')
  await assert.rejects(play(state, start, never), { code: 'DOCUMENT_CONFLICT' })
  const current = await readPlay(state)
  assert.equal(current.state.playerEntryId, other.id)
  assert.equal(current.state.playerLocked, false)
  assert.equal(current.story, null)
  await db.table('entities').update(state.bookId, { overview: '  ' })
  await assert.rejects(play(current.state, start, never), /Overview/)
})
