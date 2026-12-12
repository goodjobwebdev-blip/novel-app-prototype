import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'

const { persistenceTestEnvironment } = await import('./persistence-test-fixture.mjs')
const { book } = await persistenceTestEnvironment()
const chats = await import('../src/features/chat/chat-service.ts')
const { activeMemory, createMemory, historyTokens, memoryCutoff } = await import('../src/features/chat/chat-memory.ts')
const { assembleChatGenerationRequest, finalizeChatProviderRequest } = await import('../src/features/chat/chat-request.ts')

function payload(history, chatMemory) {
  return finalizeChatProviderRequest(assembleChatGenerationRequest({
    composition: { systemPrompt: '', predefinedMessages: [] }, book: { title: 'Book' },
    context: { summaryContext: '', currentSceneText: '', previousSceneText: '' },
    history, chatMemory, tools: [],
  })).messages
}

test('compression replaces a whole exchange and retains native call/result pairs in recent turns', () => {
  const execution = { callId: 'old-call', name: 'read_entity', arguments: '{}', result: 'old result' }
  const history = [
    { id: 'u1', role: 'user', content: 'old question '.repeat(60) },
    { id: 'a1', role: 'assistant', content: '', thoughts: 'old reasoning', toolExecutions: [execution] },
    { id: 'a2', role: 'assistant', content: 'old reply', documentEdits: [{ id: 'd1', entityTitle: 'old proposal', status: 'rejected' }] },
    { id: 'u2', role: 'user', content: 'Find the map.' },
    { id: 'a3', role: 'assistant', content: '', toolExecutions: [{ ...execution, callId: 'recent-call', result: 'new result' }] },
    { id: 'a4', role: 'assistant', content: 'Here it is.' },
    { id: 'u3', role: 'user', content: 'Where next?' },
  ]
  assert.equal(memoryCutoff(history.slice(0, 3)), 0)
  assert.equal(memoryCutoff(history), 3)
  assert.throws(() => createMemory(history, 2, 'Splits an answer'))
  assert.throws(() => createMemory(history, 3, '  '))
  const memory = createMemory(history, 3, 'Avoid the lighthouse.')
  const sent = payload(history, memory)
  assert.equal(sent.filter(m => m.content?.includes(memory.text)).length, 1)
  assert.doesNotMatch(JSON.stringify(sent), /old question|old reply|old reasoning|old-call|old result|old proposal/)
  assert.deepEqual(sent.slice(-5).map(m => m.content), ['Find the map.', null, 'new result', 'Here it is.', 'Where next?'])
  assert.equal(sent.at(-4).tool_calls[0].id, 'recent-call')
  assert.equal(sent.at(-3).tool_call_id, 'recent-call')
  assert.ok(historyTokens(history, memory) < historyTokens(history))
  history[2].documentEdits[0].status = 'applied'
  assert.equal(activeMemory(history, memory), undefined)
  assert.match(JSON.stringify(payload(history, memory)), /old result/)
})

async function fixture(t) {
  const { book: owner } = await book(t)
  const chat = await chats.createChat(owner.id, 'Waterfront')
  for (const n of [1, 2, 3]) {
    await chats.createChatMessage(chat, 'user', 'Question ' + n)
    await chats.createChatMessage(chat, 'assistant', 'Answer ' + n)
  }
  const list = () => chats.listChatMessages(owner.id, chat.id)
  return { chat, list, messages: await list() }
}

test('an updated summary extends the active prefix once and stale saves cannot replace it', async t => {
  const { chat, list, messages } = await fixture(t)
  const initial = createMemory(messages, memoryCutoff(messages), 'First decision')
  const saved = await chats.saveChatMemory(chat, initial)
  await chats.createChatMessage(saved, 'user', 'Question 4')
  await chats.createChatMessage(saved, 'assistant', 'Answer 4')
  const extended = await list()
  assert.equal(activeMemory(extended, saved.chatMemory)?.count, 2)
  const replacement = createMemory(extended, memoryCutoff(extended), 'Both decisions')
  assert.equal(replacement.count, 4)
  await chats.saveChatMemory(saved, replacement)
  await assert.rejects(chats.saveChatMemory(saved, initial))
  const reopened = await chats.getChat(chat.id)
  const sent = payload(extended, reopened.chatMemory)
  assert.equal(sent.filter(m => m.content?.includes('Both decisions')).length, 1)
  assert.doesNotMatch(JSON.stringify(sent), /First decision|Question [12]|Answer [12]/)
  assert.deepEqual(sent.slice(-4).map(m => m.content), ['Question 3', 'Answer 3', 'Question 4', 'Answer 4'])
  assert.equal((await list()).length, 8)
  const disabled = await chats.saveChatMemory(reopened, undefined)
  assert.equal(disabled.chatMemory, undefined)
  assert.equal(payload(extended, disabled.chatMemory)[0].content, 'Question 1')
})

test('covered edits and deletions invalidate summaries, while later edits leave them valid', async t => {
  const { chat, list, messages } = await fixture(t)
  const initial = createMemory(messages, memoryCutoff(messages), 'Original summary')
  const saved = await chats.saveChatMemory(chat, initial)
  await chats.updateChatMessage(messages.at(-1).id, { content: 'Different recent reply' })
  assert.equal(activeMemory(await list(), initial)?.text, initial.text)
  await chats.updateChatMessage(messages[1].id, { content: 'Changed early decision' })
  const changed = await list()
  assert.equal(activeMemory(changed, initial), undefined)
  assert.equal(payload(changed, initial)[1].content, 'Changed early decision')
  await assert.rejects(chats.saveChatMemory(saved, initial))
  const replacement = createMemory(changed, 2, 'Updated decision')
  await chats.deleteMessageAndFollowing(chat.bookId, chat.id, messages[1].order)
  assert.equal(activeMemory(await list(), replacement), undefined)
  await assert.rejects(chats.saveChatMemory(saved, replacement))
})

test('automatic compression requires local opt-in and neither consent nor memory follows a fork', async t => {
  const { chat, messages } = await fixture(t)
  const memory = createMemory(messages, 2, 'Private decisions')
  assert.ok(!chat.autoCompressHistory)
  await assert.rejects(chats.saveChatMemory(chat, memory, true))
  const optedIn = await chats.updateChat(chat.id, { autoCompressHistory: true })
  const saved = await chats.saveChatMemory(optedIn, memory, true)
  const other = await chats.createChat(chat.bookId)
  const fork = await chats.forkChat(saved, messages.at(-1).order)
  for (const separate of [other, fork]) {
    assert.ok(!separate.autoCompressHistory)
    assert.equal(separate.chatMemory, undefined)
    await assert.rejects(chats.saveChatMemory(separate, memory))
  }
  assert.equal((await chats.getChat(chat.id)).chatMemory.text, memory.text)
  const disabled = await chats.saveChatMemory(saved, undefined)
  assert.ok(!disabled.autoCompressHistory)
})
