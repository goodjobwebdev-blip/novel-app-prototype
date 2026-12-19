import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { publishFixture } = await import('./vn-public-fixture.mjs')
const { changeSceneDrafts, saveSceneDraft, sceneDraftKey } = await import('../src/features/scene-drafts/drafts.ts')
const { executeChatWorkspaceTool, applyChatDocumentEdit } = await import('../src/features/chat/chat-tools.ts')
const { executeChatManagementTool } = await import('../src/features/chat/chat-management-tools.ts')
const { applyChatEntityAction } = await import('../src/features/chat/chat-entity-tools.ts')
const { executeChatOutlineTool, applyChatOutlineAction } = await import('../src/features/chat/chat-outline-tools.ts')
const { executePassageSearch } = await import('../src/features/chat/chat-passages.ts')
const { createChat, createChatMessage } = await import('../src/features/chat/chat-service.ts')
const { captureCharacterFrame, createCharacterChat } = await import('../src/features/chat/character-chat.ts')
const { resolveMentionSources } = await import('../src/features/chat/mention-sources.ts')
const { playableWordCounts } = await import('../src/features/editor/usePlayableCounts.ts')
const { countWords } = await import('../src/features/editor/writing-session.ts')
const { manuscriptWords } = await import('../src/features/author-planning/author-planning.ts')

function call(name, args = {}) {
  return { id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }
}

async function makePlayable(scene) {
  const created = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Play' })
  const id = created.sceneDrafts.alternatives.at(-1).id
  return changeSceneDrafts(created, { type: 'promote', id })
}

const response = 'I keep <!--silver-token--> [[secret code]].'
const privateFields = /detective|rain-streaked|assistantJson|local-cafe|sealed blue|alternate prose/i

test('Chat reads, searches and counts only the selected public transcript alongside ordinary prose', async t => {
  const { book: { id }, scene, chapter } = await book(t)
  const prose = await p.createStructuralEntity('scene', id, chapter.id, 'Later')
  const later = await saveSceneDraft(prose, 'original', 'A whistle. <!--hidden--> [[city name]]')
  const playable = await makePlayable(await saveSceneDraft(scene, 'original', 'alternate prose'))
  const { result } = await publishFixture(db, sceneDraftKey(playable, playable.sceneDrafts.main.id), response)
  const read = JSON.parse((await executeChatWorkspaceTool(id, call('read_entity', { entity_id: scene.id }))).content).entity
  assert.equal(read.readOnly, true)
  assert.equal(read.transcriptStatus, 'ready')
  assert.ok(read.content.includes('Player: ' + response))
  assert.match(read.content, /Kate: Sorry, I missed that/)
  assert.deepEqual(read.planningBlocks, [])
  assert.doesNotMatch(JSON.stringify(read), privateFields)
  const summary = JSON.parse((await executeChatManagementTool(id, call('read_summary', { entity_id: scene.id }))).content)
  assert.equal(summary.content, 'Kate misses the answer.')
  assert.equal(summary.state, 'current')
  const regenerate = await executeChatManagementTool(id, call('propose_summary_regeneration', { entity_id: scene.id }))
  assert.equal(JSON.parse(regenerate.content).ok, false)

  const search = async query => JSON.parse((await executeChatWorkspaceTool(id, call('search_entities', { query }))).content)
  assert.equal((await search('whistle')).total, 2)
  assert.equal((await search('silver-token')).results[0].id, scene.id)
  for (const word of ['detective', 'rain-streaked', 'alternate prose', 'hidden']) assert.equal((await search(word)).total, 0)
  const passages = JSON.parse((await executePassageSearch(id, call('search_passages', { query: 'silver-token' }))).content)
  assert.ok(passages.results[0].quote.includes(response))
  assert.equal(passages.results[0].href, undefined, 'Transcript offsets are not Markdown editor positions')
  const chat = await createChat(id)
  const [mention] = await resolveMentionSources(chat, [scene.id])
  assert.equal(mention.content, read.content)
  assert.equal(mention.literal, true)

  const outline = [playable, later]
  assert.equal(manuscriptWords(outline, { id: playable.id, content: 'unsaved alternate prose' }), 2)
  assert.equal(countWords(later.content), 2)
  // Six active script lines. Neither speaker labels nor the player's reply are counted.
  assert.deepEqual([...(await playableWordCounts(outline))], [[scene.id, 48]])

  await db.table('vnResults').put({ ...result, inputRevision: 'stale' })
  assert.equal((await search('silver-token')).total, 0)
  assert.equal((await playableWordCounts(outline)).get(scene.id), 'unavailable')
  const stale = JSON.parse((await executeChatManagementTool(id, call('read_summary', { entity_id: scene.id }))).content)
  assert.equal(stale.content, '')
  await assert.rejects(resolveMentionSources(chat, [scene.id]), /no longer available/)
})

test('Character Chat respects the scene boundary before a playable and reads it literally afterwards', async t => {
  const { book: { id }, scene, chapter } = await book(t)
  const later = await p.createStructuralEntity('scene', id, chapter.id)
  const entry = await p.createCodexEntry(id, 'Traveler')
  await db.table('entities').update(entry.id, { typeId: 'lore-character' })
  const playable = await makePlayable(scene)
  await publishFixture(db, sceneDraftKey(playable, playable.sceneDrafts.main.id), response)
  const at = async sceneId => captureCharacterFrame(await createCharacterChat(id, [{ entryId: entry.id, label: 'Traveler' }],
    { bookId: id, sceneId, position: 0 }), [])
  assert.doesNotMatch(JSON.stringify((await at(scene.id)).sources), /silver-token|whistle/)
  const after = await at(later.id)
  assert.ok(after.context.summaryContext.includes(response))
  assert.doesNotMatch(JSON.stringify(after.sources), privateFields)
})

test('an unpublished playable cannot be read as empty prose, edited, given beats or proposed for deletion', async t => {
  const { book: { id }, scene, chapter } = await book(t)
  const playable = await makePlayable(scene)
  const target = { entity_id: scene.id, expected_updated_at: playable.updatedAt }
  const listing = JSON.parse((await executeChatManagementTool(id, call('list_entities', { types: ['scene'] }))).content)
  const status = listing.results[0].transcriptStatus
  assert.ok(status === 'unavailable' || status === 'unfinished')
  assert.equal(listing.results[0].readOnly, true)
  assert.equal((await playableWordCounts([playable])).get(scene.id), status)
  const outline = JSON.parse((await executeChatOutlineTool(id, call('read_outline'))).content)
  assert.equal(outline.items.find(item => item.id === scene.id).contentEmpty, false)
  const chat = await createChat(id)
  await assert.rejects(resolveMentionSources(chat, [scene.id]), /no longer available/)
  for (const attempt of [
    await executeChatWorkspaceTool(id, call('propose_document_replacement', { ...target, new_content: 'Overwrite' })),
    await executeChatWorkspaceTool(id, call('propose_document_edit', { ...target, edits: [{ old_text: 'X', new_text: 'Y' }] })),
    await executeChatManagementTool(id, call('propose_scene_beat', { ...target, text: 'Write a beat' })),
  ]) {
    assert.match(JSON.parse(attempt.content).error, /read-only/)
    assert.equal(attempt.proposal ?? attempt.entityAction, undefined)
  }
  for (const entity_id of [scene.id, chapter.id]) {
    const deletion = await executeChatOutlineTool(id, call('propose_outline_delete', { entity_id }))
    assert.equal(JSON.parse(deletion.content).ok, false)
    assert.equal(deletion.outlineAction, undefined)
  }
})

test('pending approvals recheck live format and descendants even with matching timestamps', async t => {
  const { book: { id }, scene, chapter } = await book(t)
  const chat = await createChat(id)
  const { proposal } = await executeChatWorkspaceTool(id, call('propose_document_replacement', {
    entity_id: scene.id, expected_updated_at: scene.updatedAt, new_content: 'Overwrite',
  }))
  const { entityAction } = await executeChatManagementTool(id, call('propose_scene_beat', { entity_id: scene.id, text: 'Write a beat' }))
  const { outlineAction } = await executeChatOutlineTool(id, call('propose_outline_delete', { entity_id: chapter.id }))
  const playable = await makePlayable(scene)
  proposal.expectedUpdatedAt = playable.updatedAt
  outlineAction.expectedUpdatedAt = (await p.getEntity(chapter.id)).updatedAt
  const message = await createChatMessage(chat, 'assistant', '', {
    documentEdits: [proposal], entityActions: [entityAction], outlineActions: [outlineAction],
  })
  await assert.rejects(applyChatDocumentEdit(message.id, proposal.id), /read-only/)
  await assert.rejects(applyChatEntityAction(message.id, entityAction.id))
  await assert.rejects(applyChatOutlineAction(message.id, outlineAction.id), /contains drafts/)
  const current = await p.getEntity(message.id)
  for (const field of ['documentEdits', 'entityActions', 'outlineActions']) assert.equal(current[field][0].status, 'stale')
  assert.deepEqual(await p.getEntity(scene.id), playable)
})

test('literal player comments cannot hide an unrelated legacy Codex summary', async t => {
  const { book: { id }, scene } = await book(t)
  const entry = await p.createCodexEntry(id, 'Witness')
  const summary = await p.getOrCreateSummary(entry)
  await db.table('entities').update(summary.id, { content: 'Knows the station.', summarizedSourceRevision: entry.updatedAt })
  const playable = await makePlayable(scene)
  await publishFixture(db, sceneDraftKey(playable, playable.sceneDrafts.main.id), response)
  const read = await executeChatManagementTool(id, call('read_summary', { entity_id: entry.id }))
  assert.equal(JSON.parse(read.content).content, 'Knows the station.')
  assert.equal(JSON.parse(read.content).state, 'current')
})
