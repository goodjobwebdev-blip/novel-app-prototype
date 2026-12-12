import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { createChat, createChatMessage, deleteMessageAndFollowing, editChatMessage, listChatMessages, prepareChatMessage, saveChatMemory } = await import('../src/features/chat/chat-service.ts')
const { commitRegeneration, switchReplyVersion } = await import('../src/features/chat/chat-versions.ts')
const { createMemory } = await import('../src/features/chat/chat-memory.ts')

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

test('a stale delete or edit cannot cut a different branch or remove a newly appended turn', async t => {
  const { book: owner } = await book(t)
  const chat = await createChat(owner.id)
  const history = () => listChatMessages(owner.id, chat.id)
  const prompt = await createChatMessage(chat, 'user', 'Where?')
  const first = await createChatMessage(chat, 'assistant', 'A cave.')
  const followup = await createChatMessage(chat, 'user', 'Inside?')
  const shown = await history()
  const other = prepareChatMessage(chat, 'assistant', 'A bay.')
  await assert.rejects(withTransactionPaused(t, db,
    () => deleteMessageAndFollowing(owner.id, chat.id, followup.order, shown),
    () => commitRegeneration(chat, shown, first.id, [other])), /history changed/i)
  await assert.rejects(editChatMessage(followup, shown, 'Outside?', true), /history changed/i)
  await assert.rejects(editChatMessage(prompt, shown, 'When?', false), /history changed/i)
  assert.equal((await history()).at(-1).id, other.id)
  await switchReplyVersion(chat, other.id, first.id)
  const beforeAppend = await history()
  const last = await createChatMessage(chat, 'assistant', 'By a pool.')
  await assert.rejects(deleteMessageAndFollowing(owner.id, chat.id, followup.order, beforeAppend), /history changed/i)
  assert.deepEqual((await history()).map(row => row.content), [prompt.content, first.content, followup.content, last.content])
})

test('a failed preview write rolls back the edit, replies, memory, attachments and image job together', async t => {
  const { book: owner } = await book(t)
  const chat = await createChat(owner.id)
  const history = () => listChatMessages(owner.id, chat.id)
  const prompt = await createChatMessage(chat, 'user', 'Where?')
  const first = await createChatMessage(chat, 'assistant', 'A cave.')
  const followup = await createChatMessage(chat, 'user', 'Inside?')
  const key = 'chat-attachments:' + followup.id
  await db.table('meta').add({ key, value: 'attached' })
  const job = { id: crypto.randomUUID(), bookId: owner.id, chatId: chat.id, messageId: first.id, status: 'completed' }
  await db.table('imageJobs').add(job)
  const other = prepareChatMessage(chat, 'assistant', 'A bay.')
  await commitRegeneration(chat, await history(), first.id, [other])
  await switchReplyVersion(chat, other.id, first.id)
  const shown = await history()
  await saveChatMemory(chat, createMemory(shown, 2, 'The cave'))
  const table = db.table('entities')
  const failPreview = (_changes, id) => {
    if (id === chat.id) throw new Error('Preview write failed')
  }
  table.hook('updating', failPreview)
  try {
    await assert.rejects(editChatMessage(prompt, shown, 'When?', true), /Preview write failed/)
  } finally {
    table.hook('updating').unsubscribe(failPreview)
  }
  assert.deepEqual((await history()).map(row => row.content), [prompt.content, first.content, followup.content])
  assert.equal((await p.getEntity(other.id)).parkedUnder, other.id)
  assert.equal((await p.getEntity(chat.id)).chatMemory.text, 'The cave')
  assert.equal((await p.getEntity(chat.id)).lastMessagePreview, followup.content)
  assert.equal((await db.table('meta').get(key)).value, 'attached')
  assert.ok(await db.table('imageJobs').get(job.id))

  const updated = await editChatMessage(prompt, shown, 'When?', true)
  assert.deepEqual((await history()).map(row => row.content), ['When?'])
  assert.equal(updated.chat.lastMessagePreview, 'When?')
  assert.equal((await p.getEntity(chat.id)).chatMemory, undefined)
  assert.ok(!await p.getEntity(other.id))
  assert.ok(!await db.table('meta').get(key))
  assert.ok(!await db.table('imageJobs').get(job.id))
})
