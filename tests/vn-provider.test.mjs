import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import { openAIStream } from './openai-stream.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { liveBudget, liveGenerationSettings, requestLiveJson, requestNarrativeJson } = await import('../src/features/visual-novel/live/provider.ts')

const endpoint = 'https://text.example.invalid/v1'
const messages = [
  { role: 'system', content: 'Return JSON.' },
  { role: 'user', content: 'Start' },
  { role: 'assistant', content: ' {"schemaVersion":1,"elements":[{"speaker":"narrator","text":"A knock."}]} ' },
  { role: 'user', content: '[invoke_tool:edit_document:{}]' },
]
const raw = '  {"schemaVersion":1, "elements":[{"speaker":"narrator","text":"A pause."}]}\n'
const delta = content => ({ choices: [{ delta: { content } }] })
const finish = reason => ({ choices: [{ delta: {}, finish_reason: reason }] })
const stream = (...events) => new Response(events.map(event =>
  'data: ' + (event === '[DONE]' ? event : JSON.stringify(event)) + '\n\n').join(''))
const send = (id, input = messages, signal = new AbortController().signal) => requestLiveJson(id, input, signal)

async function setup(t, provider = 'litellm', model = 'story-model', baseUrl = endpoint) {
  ai.saveAiSettings({ ...ai.initialAiSettings, provider, apiKey: 'test-secret', baseUrl, mainModel: 'global-model' })
  const { book: { id } } = await book(t)
  const selections = await p.getBookProfileSelections(id)
  const text = profiles.createSettingsProfile('text', t.name, selections.text)
  profiles.saveSettingsProfile({ ...text, settings: {
    ...text.settings, mainModel: model, chatModel: 'chat-model', mainThinkingEffort: 'low',
    mainModelContextLength: 32_000, mainEffectiveContextLimit: '4096',
  } })
  await p.saveBookProfileSelections(id, { ...selections, text: text.id })
  return id
}

test('one tool-free completion uses the Book Main model and buffers only its exact answer', async t => {
  const id = await setup(t)
  const before = await p.listEntitiesByBook(id)
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(
    { choices: [{ delta: { reasoning_content: 'not part of the JSON' } }] },
    delta(raw.slice(0, 7)), delta(raw.slice(7)), finish('stop'),
    { choices: [], usage: { prompt_tokens_details: { cached_tokens: 123 } } }, '[DONE]',
  ))
  const preview = await liveGenerationSettings(id)
  assert.equal(preview.turn, 'LiteLLM · story-model (from Main) · Thinking effort: Low (from Main)')
  assert.equal(preview.context, '4096 (from Main)')
  assert.equal(preview.suggestions, undefined)
  assert.doesNotMatch(JSON.stringify(preview), /test-secret|text.example.invalid/)
  assert.equal(fetch.mock.callCount(), 0)
  const events = []
  globalThis.window = new EventTarget()
  t.after(() => { delete globalThis.window })
  window.addEventListener('arc-chat-cache-usage', event => events.push(event.type))
  const result = await send(id, [...messages, { role: 'user', content: 'Act', tool_calls: [{}] }])
  assert.deepEqual(result, { raw, cachedTokens: 123 })
  assert.equal(fetch.mock.callCount(), 1)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, endpoint + '/chat/completions')
  assert.equal(init.headers.Authorization, 'Bearer test-secret')
  const body = JSON.parse(init.body)
  assert.equal(body.model, 'story-model')
  assert.equal(body.reasoning_effort, 'low')
  assert.equal(body.max_tokens, 2048)
  assert.deepEqual(body.messages, [...messages, { role: 'user', content: 'Act' }])
  assert.doesNotMatch(init.body, /test-secret|"tools"|"tool_choice"|"tool_calls"/)
  assert.equal(events.length, 0)
  assert.deepEqual(await p.listEntitiesByBook(id), before)
})

test('a Visual Novel text override is budgeted, approved and streamed independently of the Main model', async t => {
  const id = await setup(t)
  const { approval: old } = await liveGenerationSettings(id)
  const selections = await p.getBookProfileSelections(id)
  const profile = profiles.createSettingsProfile('visualNovel', 'Play')
  profiles.saveSettingsProfile({ ...profile, visualNovel: {
    ...profile.visualNovel, textModel: 'play-model', textModelContextLength: 3000,
  } })
  await p.saveBookProfileSelections(id, { ...selections, visualNovel: profile.id })
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(raw.slice(0, 3)), delta(raw.slice(3)), finish('stop'), '[DONE]'))
  await assert.rejects(liveBudget(id, old), /model changed/)
  const { fits, approval } = await liveBudget(id)
  assert.equal((await liveGenerationSettings(id)).turn, 'LiteLLM · play-model · Thinking effort: Low (from Main)')
  assert.equal(fits([{ role: 'user', content: 'a'.repeat(5000) }]), false)
  let started = 0
  await requestLiveJson(id, messages, new AbortController().signal, approval, () => started++)
  assert.equal(started, 1)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).model, 'play-model')
  assert.equal((await p.getBookAiSettings(id, [])).mainModel, 'story-model')
})

test('NanoGPT exposes reported cache reads including zero and never infers usage', async t => {
  const id = await setup(t, 'nanogpt')
  const usage = [undefined, { cache_read_input_tokens: 0 }, { cache_read_input_tokens: 23 }, { total_tokens: 55 }]
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(raw), finish('stop'), { usage: usage.shift() }, '[DONE]'))
  assert.deepEqual(await send(id), { raw })
  assert.deepEqual(await send(id), { raw, cachedTokens: 0 })
  assert.deepEqual(await send(id), { raw, cachedTokens: 23 })
  assert.deepEqual(await send(id), { raw })
  assert.equal(fetch.mock.callCount(), 4)
})

test('budget lookup, turns and summaries agree on the approved model and text budget before sending', async t => {
  const id = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const signal = new AbortController().signal
  const { approval: approved } = await liveGenerationSettings(id)
  const { fits, approval } = await liveBudget(id, approved)
  assert.equal(approval, approved)
  const tooLarge = [{ role: 'user', content: 'x'.repeat(16_000) }]
  assert.equal(fits(messages), true)
  assert.equal(fits(tooLarge), false)
  assert.equal(fits([{ ...messages[0], ignored: tooLarge }]), true)
  assert.throws(() => fits([]), /no messages/)
  await assert.rejects(liveBudget(id, 'old-model'), /model changed/)
  for (const request of [requestLiveJson, requestNarrativeJson]) {
    await assert.rejects(request(id, tooLarge, signal, approved), /context budget/)
    await assert.rejects(request(id, messages, signal, 'old-model'), /model changed/)
    await assert.rejects(request(id, messages, AbortSignal.abort(), approved), { name: 'AbortError' })
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('narrative summaries use the same tool-free Main transport and preserve exact output', async t => {
  const id = await setup(t)
  const { approval } = await liveBudget(id)
  const signal = new AbortController().signal
  const summary = '  {"summary":"A pause."}\n'
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(summary), finish('stop'), '[DONE]'))
  assert.equal(await requestNarrativeJson(id, messages, signal, approval, 'finish'), summary)
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.equal(body.model, 'story-model')
  assert.equal(body.max_tokens, 2048)
  assert.deepEqual(body.messages, messages)
  assert.equal(body.tools, undefined)
  fetch.mock.mockImplementationOnce(async () => stream(delta(summary), finish('length'), '[DONE]'))
  await assert.rejects(requestNarrativeJson(id, messages, signal, approval), /incomplete/)
  fetch.mock.mockImplementationOnce(async () => stream(delta(summary), { usage: { completion_tokens: 2049 } }, '[DONE]'))
  await assert.rejects(requestNarrativeJson(id, messages, signal, approval), /response budget/)
  assert.equal(fetch.mock.callCount(), 3)
})

test('offline summaries have distinct memory and scene completion shapes and make no requests', async t => {
  const id = await setup(t, 'fake', 'fake/test')
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const { approval } = await liveBudget(id)
  const signal = new AbortController().signal
  const memory = JSON.parse(await requestNarrativeJson(id, messages, signal, approval))
  const scene = JSON.parse(await requestNarrativeJson(id, messages, signal, approval, 'finish'))
  assert.ok(memory.summary.trim())
  assert.deepEqual(memory, { summary: memory.summary, unresolved: [] })
  assert.ok(scene.summary.trim())
  assert.deepEqual(Object.keys(scene), ['summary'])
  assert.equal(fetch.mock.callCount(), 0)
})

test('invalid input, over-budget history, invalid setup and pre-cancelled work never reach the provider', async t => {
  const id = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  await assert.rejects(send(id, [{ role: 'tool', content: 'tool output' }]), /invalid message/)
  await assert.rejects(send(id, [{ role: 'user', content: 'x'.repeat(16_000) }]), /context budget/)
  await assert.rejects(send(id, messages, AbortSignal.abort()), { name: 'AbortError' })
  ai.saveAiSettings({ ...ai.loadAiSettings(), apiKey: '' })
  await assert.rejects(send(id), /connection/)
  const missing = await setup(t, 'litellm', '')
  await assert.rejects(liveGenerationSettings(missing), /Main model/)
  await assert.rejects(send(missing), /Main model/)
  const fake = await setup(t, 'fake', 'fake/test')
  assert.match((await liveGenerationSettings(fake)).turn, /Fake.*offline/)
  assert.equal(JSON.parse((await send(fake)).raw).elements[0].speaker, 'narrator')
  ai.saveAiSettings({ ...ai.initialAiSettings, apiKey: 'real-connection' })
  await assert.rejects(send(fake), /Main model/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('empty, truncated, oversized and tool responses fail without implicit retries', async t => {
  const id = await setup(t)
  const cases = [
    [() => stream(delta('  '), finish('stop')), /empty turn/],
    [() => stream(delta(raw)), /stream ended without a completion signal/],
    [() => stream(delta(raw), finish('length'), '[DONE]'), /output token limit/],
    [() => stream(delta(raw), finish('max_tokens')), /output token limit/],
    [() => stream(delta(raw), finish('content_filter')), /returned an incomplete response/],
    [() => stream(delta(raw), { error: { message: 'error' } }, '[DONE]'), /streaming error/],
    [() => stream(delta(raw), { usage: { completion_tokens: 4096 } }, '[DONE]'), /response budget/],
    [() => stream(delta('x'.repeat(40_000)), finish('stop')), /too large/],
    [() => stream(delta(raw), { choices: [{ delta: { tool_calls: [{ function: { name: 'edit_document' } }] } }] }, '[DONE]'), /cannot call tools/],
    [() => new Response(JSON.stringify({ error: 'Bad key test-secret' }), { status: 401 }), /Bad key \[redacted\]/],
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected retry'))
  for (const [response, error] of cases) {
    fetch.mock.mockImplementationOnce(async () => response())
    await assert.rejects(send(id), error)
  }
  fetch.mock.mockImplementationOnce(async () => stream(delta(raw), finish('stop')))
  assert.deepEqual(await send(id), { raw })
  assert.equal(fetch.mock.callCount(), cases.length + 1)
})

test('cancellation discards a late provider result even if the transport ignores its signal', async t => {
  const id = await setup(t)
  const controller = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    return stream(delta(raw), finish('stop'))
  })
  await assert.rejects(send(id, messages, controller.signal), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

test('suggestion requests enforce the active profile before transport and validate the separate response format', async t => {
  const { parseSuggestions } = await import('../src/features/visual-novel/live/suggestions.ts')
  const id = await setup(t)
  const options = [{ kind: 'do', text: 'Look around.' }, { kind: 'say', text: 'Where?' }]
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(
    delta(JSON.stringify({ suggestions: options })), finish('stop'), '[DONE]'))
  const ask = () => requestNarrativeJson(id, messages, new AbortController().signal, undefined, 'suggestions')
  await assert.rejects(ask(), /responses are off/)
  assert.equal(fetch.mock.callCount(), 0)
  const refs = await p.getBookProfileSelections(id)
  const profile = profiles.createSettingsProfile('visualNovel', 'Hints', refs.visualNovel)
  profiles.saveSettingsProfile({ ...profile, visualNovel: { ...profile.visualNovel, aiSuggestedResponses: true } })
  await p.saveBookProfileSelections(id, { ...refs, visualNovel: profile.id })
  assert.deepEqual(parseSuggestions(await ask()), options)
  assert.equal(fetch.mock.callCount(), 1)
  for (const bad of [[], [options[0]], [...options, ...options, options[0]], [options[0], { kind: 'guide', text: 'Jump' }],
    [options[0], { kind: 'say', text: ' ' }], [options[0], { ...options[1], extra: true }]]) {
    assert.throws(() => parseSuggestions(JSON.stringify({ suggestions: bad })))
  }
})

async function configureNovel(id, values) {
  const refs = await p.getBookProfileSelections(id)
  const copy = profiles.createSettingsProfile('visualNovel', 'Dialogue', refs.visualNovel)
  const saved = profiles.saveSettingsProfile({ ...copy, visualNovel: { ...copy.visualNovel, ...values } })
  await p.saveBookProfileSelections(id, { ...refs, visualNovel: copy.id })
  return saved
}

test('independent model, effort and budget for turns, memory, endings and suggestions', async t => {
  const id = await setup(t)
  const refs = await p.getBookProfileSelections(id)
  const text = profiles.loadSettingsProfiles().profiles.find(item => item.id === refs.text)
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, mainThinkingEffort: 'high' } })
  const before = await p.getBookAiSettings(id, [])
  const profile = await configureNovel(id, {
    textModel: 'fast', textModelContextLength: 64_000, thinkingEffort: 'low', contextLimit: '32k',
    summary: { textModel: 'recap', textModelContextLength: 4096, thinkingEffort: 'medium' },
    aiSuggestedResponses: true, suggestions: { textModel: 'hints', thinkingEffort: 'default' },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(raw), finish('stop'), '[DONE]'))
  const signal = new AbortController().signal
  const preview = await liveGenerationSettings(id)
  assert.match(preview.turn, /fast · Thinking effort: Low$/)
  assert.match(preview.summary, /recap · Thinking effort: Medium$/)
  assert.match(preview.suggestions, /hints · Thinking effort: Provider default$/)
  const { fits, summaryFits } = await liveBudget(id, preview.approval)
  const large = [{ role: 'user', content: 'a'.repeat(16000) }]
  assert.equal(fits(large), true)
  assert.equal(summaryFits(large), false)
  await assert.rejects(requestNarrativeJson(id, large, signal, preview.approval, 'finish'), /context budget/)
  assert.equal(fetch.mock.callCount(), 0)
  await requestLiveJson(id, large, signal, preview.approval)
  for (const purpose of ['memory', 'finish', 'suggestions']) {
    await requestNarrativeJson(id, messages, signal, preview.approval, purpose)
  }
  const bodies = fetch.mock.calls.map(call => JSON.parse(call.arguments[1].body))
  assert.deepEqual(bodies.map(body => [body.model, body.reasoning_effort, body.max_tokens]), [
    ['fast', 'low', 4800], ['recap', 'medium', 2048], ['recap', 'medium', 2048], ['hints', undefined, 4800],
  ])
  assert.equal('reasoning' in bodies[3], false)
  assert.deepEqual(await p.getBookAiSettings(id, []), before)
  profiles.saveSettingsProfile({ ...profile, visualNovel: { ...profile.visualNovel, summary: { thinkingEffort: 'minimal' } } })
  await assert.rejects(requestNarrativeJson(id, messages, signal, preview.approval), /model changed/)
  assert.equal(fetch.mock.callCount(), 4)
})

test('inherited efforts follow Main changes while explicit provider defaults preserve NanoGPT behavior', async t => {
  const id = await setup(t, 'nanogpt')
  const profile = await configureNovel(id, {
    textModel: 'fast', aiSuggestedResponses: true, suggestions: { thinkingEffort: 'minimal' },
    summary: { textModel: 'recap' }, contextLimit: '',
  })
  const signal = new AbortController().signal
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(raw), finish('stop'), '[DONE]'))
  const first = await liveGenerationSettings(id)
  assert.equal(first.context, 'Model maximum')
  await requestLiveJson(id, messages, signal, first.approval)
  const refs = await p.getBookProfileSelections(id)
  const text = profiles.loadSettingsProfiles().profiles.find(item => item.id === refs.text)
  profiles.saveSettingsProfile({ ...text, settings: { ...text.settings, mainThinkingEffort: 'high' } })
  await assert.rejects(requestLiveJson(id, messages, signal, first.approval), /model changed/)
  await requestNarrativeJson(id, messages, signal, undefined, 'memory')
  await requestNarrativeJson(id, messages, signal, undefined, 'suggestions')
  profiles.saveSettingsProfile({ ...profile, visualNovel: { ...profile.visualNovel, thinkingEffort: 'default' } })
  await send(id)
  const bodies = fetch.mock.calls.map(call => JSON.parse(call.arguments[1].body))
  assert.deepEqual(bodies.map(body => [body.model, body.reasoning.effort]), [
    ['fast', 'low'], ['recap', 'high'], ['fast', 'minimal'], ['fast', undefined],
  ])
  assert.equal(bodies[3].reasoning.enabled, true)
  assert.equal('effort' in bodies[3].reasoning, false)
})

test('opt-in turn diagnostics stay separate, bounded and do not require a reasoning stream', async t => {
  const id = await setup(t)
  await configureNovel(id, { showTurnDetails: true })
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(
    { choices: [{ delta: { reasoning_content: 'test-secret ' + 'x'.repeat(20000) } }] },
    delta(raw), finish('stop'), { usage: { prompt_tokens: 200, completion_tokens: 42 } }, '[DONE]'))
  const result = await send(id)
  assert.equal(result.raw, raw)
  assert.equal(result.details.inputTokens, 200)
  assert.equal(result.details.outputTokens, 42)
  assert.match(result.details.reasoning, /^\[redacted\]/)
  assert.ok(result.details.reasoning.length <= 16384)
  fetch.mock.mockImplementationOnce(async () => stream(delta(raw), finish('stop'), '[DONE]'))
  assert.equal((await send(id)).details.reasoning, '')
})

test('only opted-in turn requests expose ordered text and a complete redacted response', async t => {
  const id = await setup(t)
  const input = [...messages, { role: 'user', content: 'New test-secret message', metadata: 'private' }]
  const answer = raw.replace('A pause.', 'A test-secret pause.')
  const snapshots = []
  const request = () => requestLiveJson(id, input, new AbortController().signal, undefined, undefined,
    details => snapshots.push(details))
  const transport = t.mock.method(globalThis, 'fetch', async () => {
    assert.ok(snapshots.every(item => !item.response), 'No streamed partial content is exposed')
    return stream(delta(answer.slice(0, 9)), delta(answer.slice(9)), finish('stop'), '[DONE]')
  })
  assert.equal((await request()).details, undefined)
  assert.equal(snapshots.length, 0)
  await configureNovel(id, { showTurnDetails: true })
  const result = await request()
  assert.equal(snapshots.length, 2)
  assert.deepEqual(snapshots[0].messages, [...messages, { role: 'user', content: 'New [redacted] message' }])
  assert.equal(snapshots[0].response, undefined)
  assert.equal(snapshots[1].response, answer.replace('test-secret', '[redacted]'))
  assert.equal(snapshots[1].finishReason, 'stop')
  assert.doesNotMatch(JSON.stringify(snapshots), /private|test-secret|text.example.invalid|Authorization/)
  assert.equal(result.raw, answer)
  assert.equal(JSON.parse(transport.mock.calls.at(-1).arguments[1].body).messages.at(-1).content, input.at(-1).content)
})

test('Visual Novel uses the Main connection and its NovelAI output limit for turns and summaries', async t => {
  const id = await setup(t)
  const selections = await p.getBookProfileSelections(id)
  const text = profiles.loadSettingsProfiles().profiles.find(row => row.id === selections.text)
  ai.saveAiSettings({ ...ai.loadAiSettings(), providerProfiles: { novelai: { apiKey: 'novel-key' } } })
  const setLimit = novelaiMaxTokens => profiles.saveSettingsProfile({ ...text, settings: {
    ...text.settings, mainModel: 'glm-4-6', roleProviders: { main: 'novelai' }, novelaiMaxTokens,
  } })
  setLimit(512)
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(raw), finish('stop'), '[DONE]'))
  const { approval } = await liveGenerationSettings(id)
  await requestLiveJson(id, messages, t.signal, approval)
  await requestNarrativeJson(id, messages, t.signal, approval)
  setLimit(256)
  await assert.rejects(requestLiveJson(id, messages, t.signal, approval), /model changed/)
  assert.equal(fetch.mock.callCount(), 2)
  for (const { arguments: [url, init] } of fetch.mock.calls) {
    assert.equal(url, 'https://text.novelai.net/oa/v1/chat/completions')
    assert.equal(init.headers.Authorization, 'Bearer novel-key')
    assert.equal(JSON.parse(init.body).max_tokens, 512)
  }
})

test('a VN provider routes all play requests independently of NovelAI Main and the device default', async t => {
  const id = await setup(t)
  const selections = await p.getBookProfileSelections(id)
  const text = profiles.loadSettingsProfiles().profiles.find(row => row.id === selections.text)
  profiles.saveSettingsProfile({ ...text, settings: {
    ...text.settings, roleProviders: { main: 'novelai' }, mainModel: 'glm-4-6', novelaiMaxTokens: 512,
  } })
  ai.saveAiSettings({ ...ai.loadAiSettings(), providerProfiles: {
    novelai: { apiKey: 'writing-private' }, openrouter: { apiKey: 'play-private', mainModel: 'unused' },
  } })
  const before = await p.getBookAiSettings(id, [])
  const profile = await configureNovel(id, {
    textProvider: 'openrouter', textModel: 'deepseek/flash', aiSuggestedResponses: true,
    summary: { textModel: 'recap' }, showTurnDetails: true,
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => stream(delta(raw), finish('stop'), '[DONE]'))
  const preview = await liveGenerationSettings(id)
  assert.match(preview.turn, /^OpenRouter · deepseek\/flash /)
  assert.match(preview.summary, /^OpenRouter · recap /)
  assert.match(preview.suggestions, /^OpenRouter · deepseek\/flash \(from turn\)/)
  assert.doesNotMatch(JSON.stringify(preview), /private|test-secret|https:/)
  assert.equal((await liveBudget(id, preview.approval)).provider, 'openrouter')
  assert.equal(fetch.mock.callCount(), 0)
  const result = await requestLiveJson(id, messages, t.signal, preview.approval)
  assert.equal(result.details.provider, 'openrouter')
  for (const purpose of ['memory', 'finish', 'suggestions']) {
    await requestNarrativeJson(id, messages, t.signal, preview.approval, purpose)
  }
  const models = fetch.mock.calls.map(({ arguments: [url, init] }) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(init.headers.Authorization, 'Bearer play-private')
    const body = JSON.parse(init.body)
    assert.equal(body.max_tokens, 2048)
    assert.equal(body.tools, undefined)
    return body.model
  })
  assert.deepEqual(models, ['deepseek/flash', 'recap', 'recap', 'deepseek/flash'])
  assert.deepEqual(await p.getBookAiSettings(id, []), before)

  // A provider-only change must invalidate approval even with the same model ID.
  profiles.saveSettingsProfile({ ...profile, visualNovel: { ...profile.visualNovel, textProvider: 'litellm' } })
  await assert.rejects(requestLiveJson(id, messages, t.signal, preview.approval), /model changed/)
  assert.equal(fetch.mock.callCount(), 4)
})

test('a VN override uses its own model limit and never falls back to Main credentials', async t => {
  const id = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'))
  await configureNovel(id, { textProvider: 'compatible', textModel: 'story-model', textModelContextLength: 3000 })
  await assert.rejects(send(id), /OpenAI-compatible connection/)
  ai.saveAiSettings({ ...ai.loadAiSettings(), providerProfiles: {
    compatible: { apiKey: 'play-private', baseUrl: 'https://vn.example.invalid/v1' },
  } })
  const { fits, summaryFits } = await liveBudget(id)
  const large = [{ role: 'user', content: 'a'.repeat(5000) }]
  assert.equal(fits(large), false)
  assert.equal(summaryFits(large), false)
  await assert.rejects(send(id, large), /context budget/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('only turn POSTs opt into JSON mode, with no probe or fallback request', async t => {
  const { saveModelCatalog } = await import('../src/shared/ai/model-catalog.ts')
  const { streamChatCompletion } = await import('../src/features/chat/chat-api.ts')
  const { createStory, start } = await import('../src/features/interactive-story/index.ts')
  const { liveMessages } = await import('../src/features/visual-novel/live/prompt.ts')
  const player = { kind: 'codex', entryId: 'john' }
  const story = createStory({
    bookId: 'book', sceneId: 'scene', draftId: 'draft', id: 'opening', inputRevision: 'live-1:old', throughTurnId: null,
    referenceMap: { player }, initialSituation: { location: null, present: [player] },
    orderedMessages: [{ role: 'system', content: 'John is waiting.' }],
  }, [{ entryId: 'john', loreTypeId: 'lore-character', title: 'John' }], 'john')
  const turn = liveMessages(story, start(story))
  assert.match(turn[0].content, /"\$schema"/)
  const transport = t.mock.method(globalThis, 'fetch', async url => url.endsWith('/responses')
    ? openAIStream(raw) : stream(delta(raw), finish('stop'), '[DONE]'))
  const last = () => JSON.parse(transport.mock.calls.at(-1).arguments[1].body)
  const format = { type: 'json_object' }
  for (const [provider, model, baseUrl, enabled] of [
    ['deepseek', 'deepseek-v4-flash', '', true],
    ['openai', 'gpt-4o-mini', '', true],
    ['openrouter', 'deepseek/deepseek-v4-flash', '', true],
    ['nanogpt', 'deepseek/deepseek-v4-flash', ai.initialAiSettings.baseUrl, true],
    ['nanogpt', 'custom', endpoint, false],
    ['novelai', 'glm-4-6', '', false],
    ['litellm', 'proxy', endpoint, false],
    ['compatible', 'custom', endpoint, false],
  ]) {
    const id = await setup(t, provider, model, baseUrl)
    await configureNovel(id, { contextLimit: '16k' })
    const before = transport.mock.callCount()
    assert.equal((await send(id, turn)).raw, raw)
    if (provider === 'openai') {
      assert.deepEqual(last().input, turn)
      assert.deepEqual(last().text.format, format)
      assert.equal(last().max_output_tokens, 2400)
      assert.equal(last().response_format, undefined)
    } else {
      assert.deepEqual(last().response_format, enabled ? format : undefined, provider)
      assert.deepEqual(last().messages, turn)
    }
    await requestNarrativeJson(id, messages, t.signal)
    assert.equal(last().response_format, undefined)
    assert.equal(last().text, undefined)
    assert.equal(transport.mock.callCount() - before, 2)
    if (provider === 'litellm' || provider === 'compatible') {
      saveModelCatalog(ai.loadAiSettings(), [{ id: model, supported_parameters: ['response_format'] }])
      await send(id, turn)
      assert.deepEqual(last().response_format, format)
      assert.equal(transport.mock.callCount() - before, 3)
    }
  }
  await streamChatCompletion({ provider: 'deepseek', model: 'deepseek-v4-flash', apiKey: 'fixture',
    baseUrl: '', messages, thinking: false }, () => {}, t.signal)
  assert.equal(last().response_format, undefined)
})
