import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { choosePlayer, readPlay } = await import('../src/data/visual-novel.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { finishLiveScene } = await import('../src/features/visual-novel/live/finish.ts')
const { changeSceneDrafts, sceneDraftKey, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { projectBookLore } = await import('../src/features/scene-drafts/continuity.ts')
const { executeChatManagementTool } = await import('../src/features/chat/chat-management-tools.ts')
const { executeChatWorkspaceTool } = await import('../src/features/chat/chat-tools.ts')
const { executeCodexCutoffRead } = await import('../src/features/chat/chat-codex-cutoff.ts')
const { createChat } = await import('../src/features/chat/chat-service.ts')
const { captureCharacterFrame, createCharacterChat, listCharacterCandidates } = await import('../src/features/chat/character-chat.ts')
const { resolveMentionSources } = await import('../src/features/chat/mention-sources.ts')

const call = (name, args) => ({ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } })
async function fixture(t) {
  const { book: { id }, scene, chapter } = await book(t)
  const later = await p.createStructuralEntity('scene', id, chapter.id, 'Later')
  const both = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Meet Emily' })
  const draftId = sceneDrafts(both).at(-1).id
  const main = await changeSceneDrafts(both, { type: 'promote', id: draftId })
  const player = await p.createCodexEntry(id, 'John')
  await db.table('entities').update(id, { overview: 'A meeting at the café.' })
  await db.table('entities').update(player.id, { typeId: 'lore-character' })
  const selected = await choosePlayer((await readPlay(sceneDraftKey(main, draftId))).state, player.id)
  const raw = JSON.stringify({ schemaVersion: 1, elements: [
    { speaker: 'guest', text: 'Good evening.', changes: [
      { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Emily', description: 'A conductor.' },
      { kind: 'situation', location: null, present: ['player', 'guest'] },
      { kind: 'progress', target: 'player', change: 'Knows the timetable.' },
    ] },
  ] })
  const client = {
    fits: () => true,
    generate: async () => ({ raw }),
    summarize: async () => JSON.stringify({ summary: 'The train arrived.' }),
  }
  const signal = new AbortController().signal
  const { saved } = await playLiveTurn(selected.state, { kind: 'start' }, signal, client)
  const { result } = await finishLiveScene(saved.state, signal, client)
  const guest = result.discoveries[0].entryId
  return { id, scene, later, guest, player, promoteProse: () => changeSceneDrafts(main, { type: 'promote', id: 'original' }) }
}

test('Chat search, list, reads and mentions share the active ending and reject stale discoveries', async t => {
  const { id, scene, later, guest, player, promoteProse } = await fixture(t)
  const execute = async (scene, name, args) => {
    const tool = ['list_entities', 'read_summary'].includes(name) ? executeChatManagementTool : executeChatWorkspaceTool
    return JSON.parse((await tool(id, call(name, args), { currentSceneId: scene.id })).content)
  }
  const search = { query: 'Emily', types: ['codexEntry'] }
  const read = { entity_id: guest }
  assert.equal((await execute(scene, 'search_entities', search)).total, 0)
  assert.equal((await execute(scene, 'read_entity', read)).ok, false)
  assert.equal((await execute(later, 'search_entities', search)).results[0].id, guest)
  const listing = await execute(later, 'list_entities', { types: search.types })
  assert.equal(listing.results.filter(row => row.id === guest && row.readOnly).length, 1)
  const emily = (await execute(later, 'read_entity', read)).entity
  assert.equal(emily.content, 'A conductor.')
  assert.equal(emily.readOnly, true)
  assert.equal((await execute(later, 'read_summary', read)).state, 'missing')
  const john = (await execute(later, 'read_entity', { entity_id: player.id })).entity
  assert.match(john.content, /Knows the timetable/)
  for (const entity of [emily, john]) {
    const change = await execute(later, 'propose_document_replacement', {
      entity_id: entity.id, expected_updated_at: entity.updatedAt, new_content: 'Replace.',
    })
    assert.equal(change.ok, false)
  }
  assert.equal(await p.getEntity(guest), undefined)
  assert.doesNotMatch((await p.getEntity(player.id)).content, /timetable/)
  const chat = await createChat(id)
  const mention = () => resolveMentionSources(chat, [guest], later.id)
  assert.equal((await mention())[0].content, emily.content)
  const captured = await projectBookLore(await p.listEntitiesByBook(id, 'codexEntry'), id, later.id)
  const readCaptured = async () => JSON.parse(await executeCodexCutoffRead(id, call('read_entity', read), captured, later.id))
  assert.equal((await readCaptured()).entity.content, emily.content)

  await promoteProse()
  assert.equal((await execute(later, 'search_entities', search)).total, 0)
  assert.equal((await execute(later, 'read_entity', read)).ok, false)
  assert.equal((await readCaptured()).ok, false)
  assert.doesNotMatch((await execute(later, 'read_entity', { entity_id: player.id })).entity.content, /timetable/)
  await assert.rejects(mention(), /no longer available/)
})

test('Character Chat computes each frame and its participants at the selected scene boundary', async t => {
  const { id, scene, later, guest, player, promoteProse } = await fixture(t)
  const candidates = async where => (await listCharacterCandidates(id, where.id)).some(row => row.id === guest)
  const start = (where, entryId) => createCharacterChat(id, [{ entryId, label: 'Traveler' }], {
    bookId: id, sceneId: where.id, position: 0,
  })
  assert.equal(await candidates(scene), false)
  assert.equal(await candidates(later), true)
  await assert.rejects(start(scene, guest), /participants/)
  const early = await captureCharacterFrame(await start(scene, player.id), [])
  assert.doesNotMatch(JSON.stringify(early.sources), /timetable|conductor/)
  const chat = await start(later, guest)
  const after = await captureCharacterFrame(chat, [])
  assert.match(after.context.automaticCodexContext, /conductor/)
  assert.match(JSON.stringify(after.sources), /timetable/)
  await promoteProse()
  assert.equal(await candidates(later), false)
  await assert.rejects(captureCharacterFrame(chat, []), /participant is unavailable/)
})
