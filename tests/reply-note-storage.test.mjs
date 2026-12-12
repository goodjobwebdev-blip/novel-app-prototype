import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'

const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
globalThis.window = new EventTarget()
window.localStorage = localStorage
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
const p = await import('../src/data/persistence.ts')
after(async () => (await p.database()).close())
const { createWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')
const { createChat, createChatMessage, deleteChat } = await import('../src/features/chat/chat-service.ts')
const { initialAiSettings } = await import('../src/shared/ai/ai-settings.ts')
const { copyBookArchive } = await import('../src/data/book-archive.ts')

const body = '# A crossing\n\n- East bank\n- West bank'
for (const kind of ['book', 'world']) {
  test(kind + ' reply Notes are editable copies and survive deletion of their chat', async () => {
    const owner = kind === 'world' ? await createWorld('River') : (await p.createBook(initialAiSettings)).book
    const chat = await createChat(owner.id)
    const message = await createChatMessage(chat, 'assistant', body, { thoughts: 'private' })
    const note = await p.createReplyNote(owner.id, chat.id, message.id, 'A crossing', body)
    const saved = await p.getEntity(note.id)
    assert.equal(saved.bookId, owner.id)
    assert.equal(saved.parentId, owner.id)
    assert.equal(saved.worldId, kind === 'world' ? owner.id : undefined)
    assert.deepEqual(saved.sourceChat, { chatId: chat.id, messageId: message.id })
    assert.equal(saved.content, body)
    assert.doesNotMatch(JSON.stringify(saved), /private/)
    await p.renameEntity(note.id, 'Revised')
    await p.saveDocumentContent(note.id, 'My version')
    assert.equal((await p.getEntity(message.id)).content, body)
    await deleteChat(chat.id)
    assert.equal(await p.getEntity(message.id), undefined)
    const kept = await p.getEntity(note.id)
    assert.equal(kept.title, 'Revised')
    assert.equal(kept.content, 'My version')
    await p.saveDocumentContent(note.id, 'New draft')
    assert.equal((await p.getEntity(note.id)).content, 'New draft')
    await assert.rejects(p.createReplyNote(owner.id, chat.id, message.id, 'Stale', body), /no longer available/)
    assert.equal((await p.listEntitiesByBook(owner.id, 'note')).length, 1)
  })
}

test('mismatched sources never leave a blank or foreign Note in the workspace', async () => {
  const world = await createWorld('Shared')
  const { book } = await p.createBook(initialAiSettings)
  await setBookWorld(book.id, world.id)
  const chat = await createChat(book.id)
  const other = await createChat(book.id)
  const user = await createChatMessage(chat, 'user', 'Write a scene')
  const reply = await createChatMessage(chat, 'assistant', body)
  await assert.rejects(p.createReplyNote(world.id, chat.id, reply.id, 'Foreign', body), /no longer available/)
  await assert.rejects(p.createReplyNote(book.id, other.id, reply.id, 'Other', body), /no longer available/)
  await assert.rejects(p.createReplyNote(book.id, chat.id, user.id, 'Prompt', body), /no longer available/)
  await assert.rejects(p.createReplyNote(book.id, chat.id, reply.id, 'Empty', '  '), /no text/)
  assert.equal((await p.listEntitiesByBook(world.id, 'note')).length, 0)
  assert.equal((await p.listEntitiesByBook(book.id, 'note')).length, 0)
})

test('copying a Book points the saved Note at the copied conversation and round', async () => {
  const { book } = await p.createBook(initialAiSettings)
  const chat = await createChat(book.id)
  const reply = await createChatMessage(chat, 'assistant', body)
  const note = await p.createReplyNote(book.id, chat.id, reply.id, 'A crossing', body)
  const { data } = copyBookArchive({ entities: [book, chat, reply, note], snapshots: [], dependencies: [], illustrations: [] })
  const copy = type => data.entities.find(entity => entity.type === type)
  assert.notEqual(copy('chat').id, chat.id)
  assert.notEqual(copy('chatMessage').id, reply.id)
  assert.deepEqual(copy('note').sourceChat, { chatId: copy('chat').id, messageId: copy('chatMessage').id })
})
