import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { createChat, createChatMessage, prepareChatMessage } = await import('../src/features/chat/chat-service.ts')
const { createWorld, deleteWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')

test('a Book message and preview commit without scanning the library or notifying the linked World', async t => {
  const { book: owner } = await book(t)
  const { book: other } = await book(t)
  const world = await createWorld('Shared world')
  t.after(() => deleteWorld(world.id))
  await setBookWorld(owner.id, world.id)
  await setBookWorld(other.id, world.id)
  const conversation = await createChat(owner.id)
  const unrelated = await createChat(other.id)
  await db.table('entities').bulkAdd(Array.from({ length: 128 }, (_, order) => ({
    ...prepareChatMessage(unrelated, 'user', 'Unrelated history'), order,
  })))

  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const listeners = new AbortController()
  globalThis.window = Object.assign(new EventTarget(), { localStorage })
  t.after(() => {
    listeners.abort()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  })
  const changed = []
  window.addEventListener('arc-entity-changed', event => changed.push(event.detail.bookId), { signal: listeners.signal })
  window.addEventListener('arc-worlds-changed', () => changed.push('worlds'), { signal: listeners.signal })

  // The validation middleware reads below Dexie's public table hooks.
  let scans = 0
  const original = IDBObjectStore.prototype.getAll
  const spy = t.mock.method(IDBObjectStore.prototype, 'getAll', function (...args) {
    if (this.name === 'entities') scans++
    return original.apply(this, args)
  })
  const message = await createChatMessage(conversation, 'user', 'One local question')
  spy.mock.restore()
  assert.equal(scans, 0)
  assert.deepEqual(changed, [owner.id])
  assert.equal((await p.getEntity(conversation.id)).lastMessagePreview, message.content)
  assert.equal((await p.getEntity(message.id)).parentId, conversation.id)
})

test('single Chat writes still reject owner changes, foreign parents and missing conversations', async t => {
  const { book: owner } = await book(t)
  const { book: other } = await book(t)
  const conversation = await createChat(owner.id)
  const unrelated = await createChat(other.id)
  const message = await createChatMessage(conversation, 'user', 'Keep here')
  const table = db.table('entities')
  await assert.rejects(table.put({ ...conversation, bookId: other.id, parentId: other.id }), /owner/i)
  await assert.rejects(table.put({ ...message, bookId: other.id, parentId: unrelated.id }), /owner/i)
  await assert.rejects(table.update(message.id, { parentId: unrelated.id }), /owner/i)
  await assert.rejects(table.put({ ...message, parentId: 'missing' }), /Chat/i)
  assert.equal((await p.getEntity(conversation.id)).bookId, owner.id)
  assert.equal((await p.getEntity(message.id)).parentId, conversation.id)
})
