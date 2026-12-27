import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { getFakeProviderTrace, clearFakeProviderTrace, FAKE_PROVIDER_MODEL } = await import('../src/shared/ai/fake-provider.ts')
const { generationContextDiagnostics } = await import('../src/shared/context/context-service.ts')
const { createChat } = await import('../src/features/chat/chat-service.ts')
const { generateChatMemory } = await import('../src/features/chat/chat-memory-generation.ts')

async function fixture(t) {
  clearFakeProviderTrace()
  t.after(clearFakeProviderTrace)
  const { book: owner } = await book(t)
  const settings = { ...ai.copyAiSettings(ai.initialAiSettings), provider: 'fake', mainModel: FAKE_PROVIDER_MODEL.id, chatModel: FAKE_PROVIDER_MODEL.id }
  await assignBookTestProfiles({ persistence: p, ai, profiles }, owner.id, settings)
  const chat = await createChat(owner.id)
  const user = { bookId: chat.bookId, parentId: chat.id, role: 'user', content: 'Keep the island dark.' }
  return { chat, user }
}

test('compression accepts only this conversation’s visible text and proposal outcomes', async t => {
  const { chat, user } = await fixture(t)
  const response = {
    ...user, role: 'assistant', content: 'No beacon.<!-- PRIVATE -->', thoughts: 'PRIVATE',
    toolExecutions: [{ arguments: 'PRIVATE', result: 'PRIVATE' }],
    documentEdits: [{ status: 'rejected', entityTitle: 'Island', summary: 'Switch on the beacon.', newContent: 'PRIVATE' }],
  }
  const memory = await generateChatMemory(chat, [{ ...user, discussion: { text: 'PRIVATE' } }, response], 'The keeper left.', t.signal)
  const [call] = getFakeProviderTrace()
  assert.equal(memory, call.emittedContent)
  assert.equal(call.model, chat.model)
  assert.equal(call.thinking, false)
  assert.equal(call.toolNames.length, 0)
  assert.deepEqual(call.messages.map(m => m.role), ['system', 'user'])
  const data = JSON.parse(call.messages[1].content)
  assert.equal(data.priorMemory, 'The keeper left.')
  assert.equal(data.transcript[0].content, user.content)
  assert.match(data.transcript[1].content, /No beacon.*rejected.*Switch on the beacon/s)
  assert.doesNotMatch(JSON.stringify(call.messages), /PRIVATE/)
})

test('oversized messages are batched in order within the selected budget, carrying forward only the summary', async t => {
  const { chat, user } = await fixture(t)
  chat.effectiveContextLimit = '4096'
  const content = 'On the shore 🌊 '.repeat(960) + 'Last line.'
  const input = { ...user, content }
  const memory = await generateChatMemory(chat, [input], undefined, t.signal)
  const calls = getFakeProviderTrace()
  assert.ok(calls.length > 1)
  let recovered = ''
  for (const [index, call] of calls.entries()) {
    const data = JSON.parse(call.messages[1].content)
    assert.equal(data.priorMemory, calls[index - 1]?.emittedContent)
    assert.ok(generationContextDiagnostics(chat.model, chat.modelContextLength, chat.effectiveContextLimit, JSON.stringify(call.messages)).fits)
    assert.ok(data.transcript[0].content.isWellFormed())
    recovered += data.transcript[0].content
  }
  assert.equal(recovered, content)
  assert.equal(input.content, content)
  assert.equal(memory, calls.at(-1).emittedContent)
})

test('compression rejects foreign messages and aborted requests, and propagates provider errors', async t => {
  const { chat, user } = await fixture(t)
  await assert.rejects(generateChatMemory(chat, [{ ...user, parentId: 'other' }], undefined, t.signal), /conversation changed/)
  await assert.rejects(generateChatMemory(chat, [user], undefined, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(getFakeProviderTrace().length, 0)
  await assert.rejects(generateChatMemory(chat, [{ ...user, content: '[REQUEST_FAIL]' }], undefined, t.signal), /request failure/)
})

test('manual compression uses the saved chat connection and respects the NovelAI output limit', async t => {
  const { chat, user } = await fixture(t)
  const selections = await p.getBookProfileSelections(chat.bookId)
  const text = profiles.loadSettingsProfiles().profiles.find(row => row.id === selections.text)
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, novelaiMaxTokens: 256 } })
  ai.saveAiSettings({ ...ai.loadAiSettings(), providerProfiles: { novelai: { apiKey: 'chat-key' } } })
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('data: {"choices":[{"delta":{"content":"A dark island."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
  const memory = await generateChatMemory({ ...chat, provider: 'novelai', model: 'glm-4-6' }, [user], undefined, t.signal)
  assert.equal(memory, 'A dark island.')
  assert.equal(fetch.mock.callCount(), 1)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://text.novelai.net/oa/v1/chat/completions')
  assert.equal(init.headers.Authorization, 'Bearer chat-key')
  assert.equal(JSON.parse(init.body).max_tokens, 256)
  assert.equal(getFakeProviderTrace().length, 0)
})
