import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { executeChatManagementTool } = await import('../src/features/chat/chat-management-tools.ts')
const { applyChatEntityAction, rejectChatEntityAction } = await import('../src/features/chat/chat-entity-tools.ts')
const { createChat, createChatMessage, saveChatProposalDraft } = await import('../src/features/chat/chat-service.ts')
const { proposalDraftValues } = await import('../src/features/chat/chat-proposal-draft.ts')
const { saveCodexCheckpoints, resolveEntryAt } = await import('../src/features/codex/codex-timeline-service.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { createWorld, moveEntryToWorld, setBookWorld, setWorldEntryHidden } = await import('../src/features/worlds/world-service.ts')
const { availableChatTools } = await import('../src/features/chat/chat-tool-availability.ts')

async function run(f, name, args, context = { currentSceneId: f.scene.id }) {
  const call = { id: crypto.randomUUID(), type: 'function', function: { name, arguments: JSON.stringify({ entity_id: f.entry.id, ...args }) } }
  const execution = await executeChatManagementTool(f.book.id, call, context)
  return { ...JSON.parse(execution.content), proposal: execution.entityAction }
}
async function fixture(t) {
  const f = await book(t)
  const entry = await p.createCodexEntry(f.book.id, 'The traveler')
  await p.saveDocumentContent(entry.id, 'Arrives alone.<!--private diary-->')
  const later = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'The crossing')
  const future = { id: 'checkpoint-' + crypto.randomUUID(), label: 'Future label', anchorBookId: f.book.id, sceneId: later.id, content: 'Future state', revision: 1 }
  const saved = await saveCodexCheckpoints(f.book.id, entry.id, [], [future])
  return { ...f, entry, later, future: saved.checkpoints[0], chat: await createChat(f.book.id) }
}
async function propose(f, overrides = {}) {
  const read = await run(f, 'read_codex_checkpoint', {})
  assert.equal(read.ok, true, read.error)
  const result = await run(f, 'propose_codex_checkpoint', { expected_state: read.expected_state, label: 'Arrival', content: 'Arrives carrying the map.', ...overrides })
  assert.equal(result.ok, true, result.error)
  assert.ok(result.proposal)
  return result.proposal
}
function card(f, proposal) {
  return createChatMessage(f.chat, 'assistant', '', { entityActions: [proposal] })
}

test('checkpoint cutoffs follow the manuscript when a book mixes acts and standalone chapters', async t => {
  const f = await fixture(t)
  const act = await p.createStructuralEntity('act', f.book.id, f.book.id, 'Act One')
  const chapter = await p.createStructuralEntity('chapter', f.book.id, act.id, 'Act opening')
  const opening = await p.createStructuralEntity('scene', f.book.id, chapter.id, 'Untitled Scene')
  await db.table('entities').update(opening.id, { planDescription: 'Morning at the gate' })
  const cutoff = await buildContextValues({ bookId: f.book.id, type: 'chat', currentSceneId: opening.id, profile: { ...p.defaultBookContextSettings.profiles.chat, loreAtCurrentScene: true } })
  assert.equal((await run(f, 'read_codex_checkpoint', { scene_id: f.later.id }, cutoff)).ok, false,
    'standalone chapters come after the acts in the outline')
  const atOpening = await run(f, 'read_codex_checkpoint', {}, cutoff)
  assert.equal(atOpening.content, 'Arrives alone.')
  assert.equal(atOpening.sceneTitle, 'Morning at the gate')
})

test('Book Chat reviews the scene, label and full state, then creates or updates exactly one checkpoint', async t => {
  const f = await fixture(t)
  const read = await run(f, 'read_codex_checkpoint', {})
  assert.equal(read.ok, true, read.error)
  assert.equal(read.content, 'Arrives alone.')
  assert.doesNotMatch(JSON.stringify(read), /private diary|Future state|Future label/)
  let proposal = await propose(f)
  assert.match(JSON.stringify(proposal.changes), /Arrives carrying the map/)
  assert.ok(proposal.changes.some(change => change.after === f.scene.title))
  assert.ok(proposal.changes.some(change => change.after === 'Arrival'))
  assert.doesNotMatch(JSON.stringify(proposal), /private diary|Future state|Future label/)
  assert.equal((await p.getEntity(f.entry.id)).checkpoints.length, 1)
  const rejected = await card(f, proposal)
  await rejectChatEntityAction(rejected.id, proposal.id)
  assert.equal((await p.getEntity(f.entry.id)).checkpoints.length, 1)
  proposal = await propose(f)
  const concurrent = await saveCodexCheckpoints(f.book.id, f.entry.id, [f.future], [{ ...f.future, content: 'Future state revised by author' }])
  const revisedFuture = concurrent.checkpoints[0]
  await applyChatEntityAction((await card(f, proposal)).id, proposal.id)
  const created = await p.getEntity(f.entry.id)
  assert.equal(created.checkpoints.length, 2)
  const point = created.checkpoints.find(point => point.sceneId === f.scene.id)
  assert.equal(point.label, 'Arrival')
  assert.equal(point.content, 'Arrives carrying the map.')
  assert.deepEqual(created.checkpoints.find(p => p.id === f.future.id), revisedFuture)
  assert.equal(created.content, 'Arrives alone.<!--private diary-->')
  assert.equal((await resolveEntryAt(f.entry.id, { bookId: f.book.id, sceneId: f.scene.id })).checkpointId, point.id)
  const update = await propose(f, { label: 'New label', content: 'Carries two maps.' })
  await applyChatEntityAction((await card(f, update)).id, update.id)
  const edited = await p.getEntity(f.entry.id)
  assert.equal(edited.checkpoints.length, 2)
  assert.equal(edited.checkpoints.find(p => p.id === point.id).content, 'Carries two maps.')
  assert.deepEqual(edited.checkpoints.find(p => p.id === f.future.id), revisedFuture)
  const cleared = await propose(f, { label: 'Unknown', content: '' })
  await applyChatEntityAction((await card(f, cleared)).id, cleared.id)
  assert.equal((await resolveEntryAt(f.entry.id, { bookId: f.book.id, sceneId: f.scene.id })).content, '')
  assert.equal((await p.getEntity(f.entry.id)).content, created.content)
})

test('checkpoint proposals refuse stale states, removed anchors and overwriting private blocks', async t => {
  const f = await fixture(t)
  const read = await run(f, 'read_codex_checkpoint', {})
  assert.equal(read.ok, true, read.error)
  const pending = await propose(f)
  const stale = await card(f, pending)
  await p.saveDocumentContent(f.entry.id, 'A different baseline.')
  await assert.rejects(applyChatEntityAction(stale.id, pending.id), /changed/i)
  assert.equal((await p.getEntity(stale.id)).entityActions[0].status, 'stale')
  const args = { label: 'Attempt', content: 'A new state', expected_state: read.expected_state }
  assert.equal((await run(f, 'propose_codex_checkpoint', args)).ok, false)
  const deleted = await propose(f)
  await p.deleteEntityTree(f.scene.id)
  await assert.rejects(applyChatEntityAction((await card(f, deleted)).id, deleted.id), /scene|anchor/i)
  assert.equal((await p.getEntity(f.entry.id)).checkpoints.length, 1)
  const withPrivate = { ...f.future, content: 'Safe<!--unshared-->' }
  await saveCodexCheckpoints(f.book.id, f.entry.id, [f.future], [withPrivate])
  const safe = await run(f, 'read_codex_checkpoint', { scene_id: f.later.id })
  assert.equal(safe.content, 'Safe')
  const cannotOverwrite = await run(f, 'propose_codex_checkpoint', { ...args, expected_state: safe.expected_state, scene_id: f.later.id })
  assert.equal(cannotOverwrite.ok, false)
  assert.doesNotMatch(JSON.stringify([safe, cannotOverwrite]), /unshared/)
})

test('edits to a checkpoint card revise its preview and preserve the validated scene', async t => {
  const f = await fixture(t), proposal = await propose(f)
  const message = await card(f, proposal)
  const draft = proposalDraftValues('entityActions', proposal)
  assert.deepEqual(draft, { checkpointLabel: 'Arrival', checkpointContent: 'Arrives carrying the map.' })
  const edited = await saveChatProposalDraft(f.book.id, f.chat.id, message.id, 'entityActions', proposal.id,
    { checkpointLabel: 'Arrival at dawn', checkpointContent: 'Arrives at dawn with a map.' }, 0)
  const revised = edited.entityActions[0]
  assert.ok(revised.changes.some(change => change.after === 'Arrives at dawn with a map.'))
  assert.equal((await p.getEntity(f.entry.id)).checkpoints.length, 1)
  await applyChatEntityAction(message.id, proposal.id)
  const point = (await p.getEntity(f.entry.id)).checkpoints.find(point => point.sceneId === f.scene.id)
  assert.equal(point.label, 'Arrival at dawn')
  assert.equal(point.content, 'Arrives at dawn with a map.')
})

test('only ordinary Book Chat can use checkpoint tools, within its visible entries, Book and captured cutoff', async t => {
  const f = await fixture(t), other = await book(t)
  const names = (character, owner) => availableChatTools(character, [], owner).map(tool => tool.function.name)
  for (const tool of ['read_codex_checkpoint', 'propose_codex_checkpoint']) {
    assert.ok(names(false, 'book').includes(tool))
    assert.ok(!names(true, 'book').includes(tool))
    assert.ok(!names(false, 'world').includes(tool))
  }
  assert.equal((await run(f, 'read_codex_checkpoint', {}, {})).ok, false)
  assert.equal((await run(f, 'read_codex_checkpoint', { scene_id: other.scene.id })).ok, false)
  const context = await buildContextValues({ bookId: f.book.id, type: 'chat', currentSceneId: f.scene.id, profile: { ...p.defaultBookContextSettings.profiles.chat, loreAtCurrentScene: true } })
  for (const tool of ['read_codex_checkpoint', 'propose_codex_checkpoint']) {
    const result = await run(f, tool, { scene_id: f.later.id }, context)
    assert.equal(result.ok, false)
    assert.doesNotMatch(JSON.stringify(result), /Future state|Future label/)
  }
  await db.table('entities').update(f.later.id, { order: -10 })
  const reordered = await run(f, 'read_codex_checkpoint', { scene_id: f.later.id }, context)
  assert.equal(reordered.ok, false)
  assert.doesNotMatch(JSON.stringify(reordered), /Future state|Future label/)
  const world = await createWorld('Canonical lore')
  await setBookWorld(f.book.id, world.id)
  const localProposal = await propose(f)
  const localMessage = await card(f, localProposal)
  await moveEntryToWorld(f.book.id, f.entry.id)
  await assert.rejects(applyChatEntityAction(localMessage.id, localProposal.id), /changed/i)
  f.entry = await p.createCodexEntry(world.id, 'Shared traveler')
  const pending = await propose(f)
  const message = await card(f, pending)
  await setWorldEntryHidden(f.book.id, f.entry.id, true)
  await assert.rejects(applyChatEntityAction(message.id, pending.id), /unavailable|hidden/i)
  assert.equal((await run(f, 'read_codex_checkpoint', {})).ok, false)
  assert.equal((await p.getEntity(f.entry.id)).checkpoints?.length ?? 0, 0)
})
