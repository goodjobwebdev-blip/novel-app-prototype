import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { createChat, createChatMessage, listChatMessages } = await import('../src/features/chat/chat-service.ts')

test('checking a short history never reads unrelated messages or documents in the same book', async t => {
  const { book: owner, scene } = await book(t)
  const { book: foreign } = await book(t)
  const chat = await createChat(owner.id)
  const other = await createChat(owner.id)
  const visible = await createChatMessage(chat, 'user', 'Question')
  const hidden = await createChatMessage(chat, 'assistant', 'Other path')
  const table = db.table('entities')
  await table.update(hidden.id, { parkedUnder: hidden.id })
  const note = await p.createNote(owner.id, 'Unrelated')
  const unrelated = Array.from({ length: 128 }, (_, order) => ({
    ...visible, order, id: crypto.randomUUID(), parentId: other.id, content: 'Unrelated history',
  }))
  await db.transaction('rw', table, () => table.bulkAdd(unrelated))
  const read = new Set()
  const track = row => { if (row) read.add(row.id); return row }
  table.hook('reading', track)
  try {
    assert.deepEqual((await listChatMessages(owner.id, chat.id)).map(row => row.id), [visible.id])
    assert.ok(read.has(visible.id), 'the read hook observed the selected message')
    for (const id of [scene.id, other.id, note.id]) assert.equal(read.has(id), false)
    assert.ok(read.size <= 4, 'only owner, conversation and two sibling messages were materialized')
    assert.equal((await listChatMessages(foreign.id, chat.id)).length, 0)
  } finally {
    table.hook('reading').unsubscribe(track)
    await table.bulkDelete(unrelated.map(row => row.id))
  }
})
