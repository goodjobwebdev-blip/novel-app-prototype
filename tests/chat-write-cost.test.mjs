import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { createChat, createChatMessage, prepareChatMessage, updateChat, updateChatMessage } = await import('../src/features/chat/chat-service.ts')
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
  const table = db.table('entities')
  const history = Array.from({ length: 128 }, (_, order) => ({
    ...prepareChatMessage(unrelated, 'user', 'Unrelated history'), order,
  }))
  // Retire the bounded fixture in one request before the recursive Book teardown.
  try {
    await table.bulkAdd(history)
  } catch (error) {
    t.diagnostic('Failed seeding unrelated history')
    throw error
  }

  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const listeners = new AbortController()
  globalThis.window = Object.assign(new EventTarget(), { localStorage })
  try {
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
    let message
    try {
      message = await createChatMessage(conversation, 'user', 'One local question')
    } catch (error) {
      t.diagnostic('Failed appending the message and preview')
      throw error
    } finally {
      spy.mock.restore()
    }
    assert.equal(scans, 0)
    assert.deepEqual(changed, [owner.id])
    assert.equal((await p.getEntity(conversation.id)).lastMessagePreview, message.content)
    assert.equal((await p.getEntity(message.id)).parentId, conversation.id)
  } finally {
    listeners.abort()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
    await table.bulkDelete(history.map(row => row.id))
  }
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

test('a stale composer and competing edits preserve the saved title, settings and latest preview', async t => {
  const { book: owner } = await book(t)
  const chat = await createChat(owner.id)
  assert.equal(chat.title, 'New chat')
  await updateChat(chat.id, { title: 'Writer title' })
  const message = await createChatMessage(chat, 'user', 'Do not auto-title')
  assert.equal((await p.getEntity(chat.id)).title, 'Writer title')
  await Promise.all([
    updateChat(chat.id, { thinking: !chat.thinking }),
    updateChatMessage(message.id, { content: 'Updated   question' }),
    updateChat(chat.id, { title: 'Final title' }),
  ])
  const saved = await p.getEntity(chat.id)
  assert.equal(saved.title, 'Final title')
  assert.equal(saved.thinking, !chat.thinking)
  assert.equal(saved.lastMessagePreview, 'Updated question')
})
