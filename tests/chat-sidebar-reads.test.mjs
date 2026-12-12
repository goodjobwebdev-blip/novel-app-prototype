import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db } = await persistenceTestEnvironment()
const { createChat, listChats, listChatSearchMessages, prepareChatMessage } = await import('../src/features/chat/chat-service.ts')
const { createWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')

test('sidebar and message search load only owned chat records, including legacy chats', async t => {
  const { book: owner, scene } = await book(t)
  const { book: other } = await book(t)
  const world = await createWorld('Shared setting')
  await setBookWorld(owner.id, world.id)
  const local = await createChat(owner.id)
  const legacy = { ...local, id: 'legacy', updatedAt: 1 }
  delete legacy.parentId
  const shared = await createChat(world.id)
  const foreign = await createChat(other.id)
  const turn = (chat, id, createdAt, role = 'user') => ({
    ...prepareChatMessage(chat, role, id), id, createdAt,
  })
  const table = db.table('entities')
  const fixtures = [
    legacy,
    turn(legacy, 'legacy-prompt', 1),
    turn(local, 'current-prompt', 1),
    turn(local, 'reply', 2, 'assistant'),
    { ...turn(local, 'inactive', 3, 'assistant'), parkedUnder: 'inactive' },
    turn(foreign, 'other-book', 4),
    ...Array.from({ length: 128 }, (_, i) => ({ ...scene, id: 'unrelated-scene-' + i })),
    ...Array.from({ length: 128 }, (_, i) => turn(shared, 'world-' + i, i)),
  ]
  await db.transaction('rw', table, () => table.bulkAdd(fixtures))

  // Count hydrated values, excluding the lightweight index keys used to find them.
  const reads = []
  const observe = row => {
    if (row?.id) reads.push(row.id)
    return row
  }
  table.hook('reading', observe)
  try {
    const sidebar = await listChats(owner.id)
    assert.deepEqual(sidebar.map(chat => chat.id), [local.id, legacy.id])
    assert.ok(reads.length > 0 && reads.length <= 3, 'only the owner and two chat headers are needed')
    assert.ok(reads.every(id => [owner.id, local.id, legacy.id].includes(id)))

    reads.length = 0
    const results = await listChatSearchMessages(owner.id, [...sidebar, shared, foreign])
    assert.deepEqual(results.map(message => message.id), ['reply', 'current-prompt', 'legacy-prompt'])
    assert.deepEqual(Object.keys(results[0]).sort(), ['content', 'createdAt', 'id', 'parentId', 'role'])
    assert.ok(reads.length > 0 && reads.length <= 7, 'at most three headers and four turns including the parked version')
    assert.ok(reads.every(id => [owner.id, local.id, legacy.id, 'current-prompt', 'legacy-prompt', 'reply', 'inactive'].includes(id)))
  } finally {
    table.hook('reading').unsubscribe(observe)
  }

  assert.deepEqual((await listChats(world.id)).map(chat => chat.id), [shared.id])
  const worldResults = await listChatSearchMessages(world.id, [local, shared, foreign])
  assert.equal(worldResults.length, 128)
  assert.ok(worldResults.every(message => message.parentId === shared.id))
  assert.deepEqual(await listChatSearchMessages(owner.id, [{ ...foreign, bookId: owner.id }]), [])
  await table.delete(legacy.id)
  assert.deepEqual(await listChatSearchMessages(owner.id, [legacy]), [], 'a stale sidebar cannot expose orphaned turns')
  await table.bulkDelete(fixtures.map(row => row.id))
})
