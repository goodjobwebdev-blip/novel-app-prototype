import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { createChat, createChatMessage, getChat, listChatMessages, saveChatMemory, updateChatMessage } = await import('../src/features/chat/chat-service.ts')
const { activeMemory, createMemory } = await import('../src/features/chat/chat-memory.ts')
const { commitRegeneration, switchReplyVersion } = await import('../src/features/chat/chat-versions.ts')

const history = chat => listChatMessages(chat.bookId, chat.id)

async function approve(chat, count, text) {
  return saveChatMemory(await getChat(chat.id), createMemory(await history(chat), count, text))
}

test('book backup restores approved memory for the active reply and nested parked replies under new IDs', async t => {
  const { book: owner } = await book(t)
  const chat = await createChat(owner.id)
  const add = (role, text) => createChatMessage(chat, role, text)
  const regenerate = async (original, content) => {
    const reply = { ...original, id: crypto.randomUUID(), responseId: crypto.randomUUID(), content }
    await commitRegeneration(chat, await history(chat), original.id, [reply])
  }
  await add('user', 'Where?')
  const first = await add('assistant', 'A harbor.')
  await add('user', 'When?')
  const second = await add('assistant', 'At dusk.')
  await add('user', 'Continue.')
  await approve(chat, 4, 'Harbor at dusk')
  await regenerate(second, 'At dawn.')
  await add('user', 'What next?')
  await approve(chat, 4, 'Harbor at dawn')
  await regenerate(first, 'A forest.')
  await add('user', 'Who is there?')
  const source = await approve(chat, 2, 'Forest')

  const backup = encodeBookArchive(await p.readBookArchive(owner.id))
  const copy = copyBookArchive(await decodeBookArchive(backup))
  await p.writeBookArchive(copy.data)
  t.after(() => p.deleteEntityTree(copy.bookId))
  const imported = await getChat(copy.data.entities.find(row => row.type === 'chat').id)
  const rows = copy.data.entities.filter(row => row.type === 'chatMessage')
  const id = content => rows.find(row => row.content === content).id
  assert.notEqual(imported.id, chat.id)
  assert.notEqual(id('A harbor.'), first.id)
  const memory = async () => activeMemory(await history(imported), (await getChat(imported.id)).chatMemory)?.text
  assert.equal(await memory(), 'Forest')
  await switchReplyVersion(imported, id('A forest.'), id('A harbor.'))
  assert.equal(await memory(), 'Harbor at dawn')
  await switchReplyVersion(imported, id('At dawn.'), id('At dusk.'))
  assert.equal(await memory(), 'Harbor at dusk')
  assert.equal(activeMemory(await history(chat), source.chatMemory)?.text, 'Forest')
})

test('book copies cannot revive a stale summary or retain an approval after a proposal changes status', async t => {
  const { book: owner } = await book(t)
  const edited = await createChat(owner.id, 'Edited')
  const proposal = await createChat(owner.id, 'Proposal')
  for (const chat of [edited, proposal]) {
    await createChatMessage(chat, 'user', 'Which opening?')
    const answer = await createChatMessage(chat, 'assistant', 'Start on the pier.', chat === proposal
      ? { documentEdits: [{ id: 'edit', entityTitle: 'Opening', status: 'proposed' }] } : {})
    await createChatMessage(chat, 'user', 'Continue.')
    await approve(chat, 2, 'Start on the pier')
    if (chat === edited) await updateChatMessage(answer.id, { content: 'Start in the forest.' })
  }
  const { entities } = copyBookArchive(await p.readBookArchive(owner.id)).data
  for (const chat of entities.filter(row => row.type === 'chat')) {
    const messages = entities.filter(row => row.parentId === chat.id).sort((a, b) => a.order - b.order)
    assert.equal(activeMemory(messages, chat.chatMemory), undefined)
    if (chat.title === 'Proposal') assert.equal(messages[1].documentEdits[0].status, 'stale')
  }
})
