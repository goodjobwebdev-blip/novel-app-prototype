import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { createChat, createChatMessage } = await import('../src/features/chat/chat-service.ts')
const { applyChatOutlineAction, executeChatOutlineTool } = await import('../src/features/chat/chat-outline-tools.ts')
const { applyChatEntityAction, executeChatEntityTool } = await import('../src/features/chat/chat-entity-tools.ts')
const { changeSceneDrafts, saveSceneDraft, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')

async function propose(target, outline = true) {
  const chat = await createChat(target.bookId)
  const field = outline ? 'outlineActions' : 'entityActions'
  const name = outline ? 'propose_outline_delete' : 'propose_entity_delete'
  const execute = outline ? executeChatOutlineTool : executeChatEntityTool
  const result = await execute(target.bookId, {
    id: crypto.randomUUID(), type: 'function',
    function: { name, arguments: JSON.stringify({ entity_id: target.id }) },
  })
  const proposal = result.outlineAction ?? result.entityAction
  assert.ok(proposal, 'Deletion was proposed for the original item')
  const message = await createChatMessage(chat, 'assistant', '', { [field]: [proposal] })
  return {
    apply: () => (outline ? applyChatOutlineAction : applyChatEntityAction)(message.id, proposal.id),
    status: async () => (await p.getEntity(message.id))[field][0].status,
  }
}

// Commit a competing change after preflight but before the actual subtree
// deletion acquires its IndexedDB write lock. Other transactions stay real.
function beforeDeletion(t, change) {
  const transaction = db.transaction
  const hook = t.mock.method(db, 'transaction', function (...args) {
    if (args[0] !== 'rw' || !args.some(arg => arg?.name === 'snapshots')) return transaction.apply(this, args)
    hook.mock.restore()
    return change().then(() => transaction.apply(this, args))
  })
}

test('approving deletion of an empty chapter preserves alternate prose committed while the delete waits', async t => {
  const { chapter, scene } = await book(t)
  const pending = await propose(chapter)
  beforeDeletion(t, async () => {
    const created = await changeSceneDrafts(scene, { type: 'create', name: 'Alternate' })
    await saveSceneDraft(created, sceneDrafts(created)[1].id, 'A new ending.')
  })
  await assert.rejects(pending.apply(), /drafts/)
  assert.equal(await pending.status(), 'stale')
  assert.equal(sceneDrafts(await p.getEntity(scene.id))[1].content, 'A new ending.')
  assert.equal((await p.getEntity(chapter.id)).title, chapter.title)
})

test('planning-only changes and recoverable snapshots prevent empty-scene deletion without revising manuscript prose', async t => {
  const { scene, chapter } = await book(t)
  const planned = await propose(scene)
  await p.saveOutlinePlan(scene.bookId, scene.id, { planDescription: 'Look for the key.' })
  assert.equal((await p.getEntity(scene.id)).updatedAt, scene.updatedAt)
  await assert.rejects(planned.apply(), /plans/)
  assert.equal((await p.getEntity(scene.id)).planDescription, 'Look for the key.')
  const blank = await p.createStructuralEntity('scene', scene.bookId, chapter.id)
  const pending = await propose(blank)
  const snapshot = await p.createSnapshot(blank.id, 'manual', 'Only surviving draft.')
  await assert.rejects(pending.apply(), /history/)
  assert.equal((await p.readSnapshot(snapshot.id)).content, 'Only surviving draft.')
})

test('a later Note edit invalidates the old deletion approval under the write lock', async t => {
  const { book: { id } } = await book(t)
  const note = await p.createNote(id, 'Notes', 'Initial note.')
  const pending = await propose(note, false)
  beforeDeletion(t, () => p.saveDocumentContent(note.id, 'Irreplaceable memo.'))
  await assert.rejects(pending.apply(), /changed/)
  assert.equal((await p.getEntity(note.id)).content, 'Irreplaceable memo.')
  assert.equal(await pending.status(), 'stale')
})

test('a failed delete rolls back its approval and an unchanged blank scene can still be deleted', async t => {
  const { scene, chapter } = await book(t)
  const pending = await propose(scene)
  const table = db.table('entities')
  let reached = false
  const fail = id => {
    if (id !== scene.id) return
    reached = true
    throw new Error('Cancel this test deletion')
  }
  table.hook('deleting', fail)
  try {
    await assert.rejects(pending.apply())
  } finally { table.hook('deleting').unsubscribe(fail) }
  assert.ok(reached)
  assert.equal(await pending.status(), 'stale')
  assert.equal((await p.getEntity(scene.id)).parentId, chapter.id)
  const replacement = await propose(scene)
  const result = await replacement.apply()
  assert.deepEqual(result.deletedIds, [scene.id])
  assert.equal(await replacement.status(), 'applied')
  assert.ok(!await p.getEntity(scene.id))
  assert.ok(await p.getEntity(chapter.id))
})

test('a checkpoint note saved while an empty chapter deletion waits protects its scene and blocks a new proposal', async t => {
  const { saveEventNote, readEventNote } = await import('../src/features/character-timeline/event-notes.ts')
  const { saveCodexCheckpoints } = await import('../src/features/codex/codex-timeline-service.ts')
  const { book: { id }, chapter, scene } = await book(t)
  const entry = await p.createCodexEntry(id, 'Mara')
  const point = { id: crypto.randomUUID(), label: 'Arrival', sceneId: scene.id, anchorBookId: id, content: 'At home.', revision: 1 }
  await saveCodexCheckpoints(id, entry.id, [], [point])
  const pending = await propose(chapter)
  beforeDeletion(t, () => saveEventNote(id, scene.id, entry.id, point.id, 'First clue.', '', scene.createdAt))
  await assert.rejects(pending.apply(), /event notes/)
  assert.equal(await pending.status(), 'stale')
  const saved = await p.getEntity(scene.id)
  assert.equal(saved.updatedAt, scene.updatedAt)
  assert.equal(readEventNote(saved, entry.id, point.id), 'First clue.')
  assert.equal((await p.getEntity(chapter.id)).title, chapter.title)
  const blocked = await executeChatOutlineTool(id, {
    id: crypto.randomUUID(), type: 'function',
    function: { name: 'propose_outline_delete', arguments: JSON.stringify({ entity_id: scene.id }) },
  })
  assert.equal(blocked.outlineAction, undefined)
  assert.match(blocked.content, /saved work/)
  await saveEventNote(id, scene.id, entry.id, point.id, '', 'First clue.')
  await propose(scene)
})
