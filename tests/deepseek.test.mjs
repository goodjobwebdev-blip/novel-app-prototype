import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { allowsAutocomplete, forTextRole, switchProviderProfile } = await import('../src/features/settings/provider-profiles.ts')
const { fetchTextModels, getCachedModelCatalog, saveModelCatalog } = await import('../src/shared/ai/model-catalog.ts')
const { streamTextProviderCompletion, fetchTextProviderModelContextLength } = await import('../src/shared/ai/text-provider.ts')
const { streamChatCompletion } = await import('../src/features/chat/chat-api.ts')
const { createChat } = await import('../src/features/chat/chat-service.ts')
const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { requestLiveJson } = await import('../src/features/visual-novel/live/provider.ts')

const connection = { provider: 'deepseek', apiKey: ' DEEPSEEK_TEST_KEY ', baseUrl: 'https://other.invalid' }
const messages = [{ role: 'user', content: 'Continue.' }]
const story = { ...connection, task: 'story', model: 'deepseek-flash', messages }
const stream = (...events) => new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n')
const answer = { choices: [{ delta: { content: 'A knock.' }, finish_reason: 'stop' }] }

test('a DeepSeek role uses its own saved key and exports only portable model settings', async t => {
  const original = ai.loadAiSettings()
  t.after(() => ai.saveAiSettings(original))
  const other = { ...ai.initialAiSettings, provider: 'openrouter', apiKey: 'OTHER_TEST_KEY' }
  const fresh = switchProviderProfile(other, 'deepseek')
  assert.equal(fresh.apiKey, '')
  assert.equal(fresh.baseUrl, 'https://api.deepseek.com')
  assert.equal(allowsAutocomplete(fresh), false)
  assert.equal(allowsAutocomplete({ ...fresh, roleProviders: { autocomplete: 'deepseek' } }), true)
  ai.saveAiSettings(switchProviderProfile({ ...fresh, ...connection }, 'openrouter'))
  const { book: { id } } = await book(t)
  const selected = await p.getBookProfileSelections(id)
  const text = profiles.createSettingsProfile('text', 'DeepSeek chat', selected.text)
  const vn = profiles.createSettingsProfile('visualNovel', 'DeepSeek turns', selected.visualNovel)
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, roleProviders: { chat: 'deepseek' }, chatModel: story.model } })
  profiles.saveSettingsProfile({ ...vn, visualNovel: { ...vn.visualNovel, textProvider: 'deepseek', textModel: 'deepseek-v4-pro', thinkingEffort: 'low' } })
  await p.saveBookProfileSelections(id, { ...selected, text: text.id, visualNovel: vn.id })
  const settings = await p.getBookAiSettings(id, [])
  assert.equal(forTextRole(settings, 'main').apiKey, 'OTHER_TEST_KEY')
  assert.equal(forTextRole(settings, 'chat').apiKey.trim(), connection.apiKey.trim())
  await p.saveBookAiSettings(id, { ...settings, chatModelContextLength: 1048576 })
  const chat = await createChat(id)
  assert.equal(chat.provider, 'deepseek')
  assert.equal(chat.thinking, true)
  assert.equal(chat.modelContextLength, 1048576)
  const decoded = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id)))
  assert.doesNotMatch(JSON.stringify(decoded), /TEST_KEY|other\.invalid|api\.deepseek\.com/)
  assert.equal(decoded.entities.find(row => row.settingsType === 'profiles-book').modelMetadata['deepseek:deepseek-flash'], 1048576)

  const fetch = t.mock.method(globalThis, 'fetch', async () => stream({
    choices: [{ delta: { content: '{"elements":[]}' }, finish_reason: 'stop' }],
    usage: { prompt_cache_hit_tokens: 24 },
  }))
  const result = await requestLiveJson(id, messages, t.signal)
  assert.equal(result.cachedTokens, 24)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(init.headers.Authorization, 'Bearer DEEPSEEK_TEST_KEY')
  const body = JSON.parse(init.body)
  assert.equal(body.model, 'deepseek-v4-pro')
  assert.equal(body.reasoning_effort, 'low')
  assert.equal(body.tools, undefined)

  // Preserve the turn-specific cutoff diagnostics even before any answer text arrives.
  fetch.mock.mockImplementation(async () => new Response('data: {"choices":[{"delta":{"reasoning_content":"Thinking"}}]}\n\n'))
  await assert.rejects(requestLiveJson(id, messages, t.signal), /stream ended without a completion signal/)
  fetch.mock.mockImplementation(async () => stream({ choices: [{ delta: {}, finish_reason: 'length' }] }))
  await assert.rejects(requestLiveJson(id, messages, t.signal), /output token limit/)
  assert.equal(fetch.mock.callCount(), 3)
})

test('the live catalog maps DeepSeek windows and input modalities and caches per connection', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ object: 'list', data: [
    { id: story.model, name: 'DeepSeek Flash', context_window: 1048576, input_modalities: ['text', 'image'] },
    { id: 'deepseek-v4-pro', context_window: 1048576, input_modalities: ['text'] },
    { id: 'future-model' },
  ] }))
  const models = await fetchTextModels(connection, t.signal)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.deepseek.com/models')
  assert.equal(init.method, 'GET')
  assert.equal(init.redirect, 'error')
  assert.equal(init.headers.Authorization, 'Bearer DEEPSEEK_TEST_KEY')
  assert.equal(models[2].context_length, undefined)
  saveModelCatalog(connection, models)
  const cached = getCachedModelCatalog({ ...connection, baseUrl: '' })
  assert.deepEqual(cached.models.map(model => model.architecture?.input_modalities), [['text', 'image'], ['text'], undefined])
  assert.equal(getCachedModelCatalog({ ...connection, apiKey: 'another-key' }), undefined)
  assert.equal(await fetchTextProviderModelContextLength(story, t.signal), 1048576)
  assert.equal(fetch.mock.callCount(), 1)
})

test('writing separates reasoning and tracks usage while autocomplete disables thinking', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(
    { choices: [{ delta: { reasoning_content: 'Thinking' } }] }, answer,
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } },
  ))
  const prose = [], thoughts = [], metadata = []
  await streamTextProviderCompletion(story, text => prose.push(text), t.signal, {
    onThoughts: text => thoughts.push(text), onMetadata: value => metadata.push(value),
  })
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.deepseek.com/chat/completions')
  assert.equal(init.method, 'POST')
  assert.equal(init.redirect, 'error')
  assert.equal(init.headers.Authorization, 'Bearer DEEPSEEK_TEST_KEY')
  assert.deepEqual(JSON.parse(init.body), {
    model: story.model, messages, stream: true, stream_options: { include_usage: true }, thinking: { type: 'enabled' },
  })
  assert.deepEqual(prose, ['A knock.'])
  assert.deepEqual(thoughts, ['Thinking'])
  assert.equal(metadata.at(-1).totalTokens, 15)
  await streamTextProviderCompletion({ ...story, task: 'autocomplete', thinking: false, maxTokens: 32 }, () => {}, t.signal)
  const body = JSON.parse(fetch.mock.calls[1].arguments[1].body)
  assert.deepEqual(body.thinking, { type: 'disabled' })
  assert.equal(body.reasoning_effort, undefined)
  assert.equal(body.max_tokens, 32)
})

test('tool-enabled requests replay reasoning from ordinary and tool turns', async t => {
  const tool = { type: 'function', function: { name: 'read', description: 'Read', parameters: { type: 'object' } } }
  const call = { id: 'call_1', type: 'function', function: { name: 'read', arguments: '{}' } }
  const history = [
    ...messages, { role: 'assistant', content: 'A knock.', reasoning_content: 'First' },
    ...messages, { role: 'assistant', content: null, tool_calls: [call], reasoning_content: 'Second' },
    { role: 'tool', tool_call_id: call.id, content: 'A visitor.' },
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(answer))
  await streamChatCompletion({ ...connection, model: story.model, messages: history, tools: [tool],
    thinking: true, thinkingEffort: 'high', validateChatResponse: true }, () => {}, t.signal)
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.deepEqual(body.messages, history)
  assert.deepEqual(body.tools, [tool])
  assert.equal(body.tool_choice, 'auto')
  assert.equal(body.reasoning_effort, 'high')
  assert.equal(body.reasoning, undefined)
})

test('DeepSeek rejects missing keys, redacts errors and never retries an incomplete story', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'Invalid DEEPSEEK_TEST_KEY' } }, { status: 401 }))
  await assert.rejects(fetchTextModels({ ...connection, apiKey: '' }, t.signal), /API key/)
  assert.equal(fetch.mock.callCount(), 0)
  await assert.rejects(fetchTextModels(connection, t.signal), /Invalid \[redacted\]/)
  await assert.rejects(streamTextProviderCompletion(story, () => {}, t.signal), /Invalid \[redacted\]/)
  fetch.mock.mockImplementation(async () => stream({ choices: [{ delta: {}, finish_reason: 'length' }] }))
  await assert.rejects(streamTextProviderCompletion(story, () => {}, t.signal), /incomplete/)
  assert.equal(fetch.mock.callCount(), 3)
})
