import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { completed, openAIStream, responseEvent, responseMessage } from './openai-stream.mjs'

registerHooks({ resolve(name, context, next) {
  if (name.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(name + '.ts', context.parentURL)
    if (existsSync(url)) return next(url.href, context)
  }
  return next(name, context)
} })
const { streamChatCompletion } = await import('../src/features/chat/chat-api.ts')
const { streamTextProviderCompletion } = await import('../src/shared/ai/text-provider.ts')
const request = {
  provider: 'openai', apiKey: 'test-only-key', baseUrl: 'https://api.openai.com/v1/', model: 'gpt-5.5',
  messages: [{ role: 'system', content: 'Help the writer' }, { role: 'user', content: 'Hi' }],
  thinking: false, validateChatResponse: true,
  tools: [{ type: 'function', function: { name: 'read_entity', description: 'Read', parameters: { type: 'object' } } }],
}
const response = (...events) => new Response(events.map(responseEvent).join(''))
const call = { type: 'function_call', id: 'fc_A', call_id: 'call_A', name: 'read_entity', arguments: '{"id":"A"}' }
const body = (mock, index = -1) => JSON.parse(mock.mock.calls.at(index).arguments[1].body)

test('a greeting with workspace tools uses Responses, streaming text once and reporting usage', async t => {
  const events = [
    { type: 'response.created', response: { status: 'in_progress' } },
    { type: 'response.reasoning_summary_text.delta', delta: 'Summary' },
    { type: 'response.output_text.delta', delta: 'Hé' },
    { type: 'response.output_text.delta', delta: 'llo' },
    { type: 'response.output_text.done', text: 'Héllo' },
    completed([responseMessage('Héllo')], { input_tokens: 42, output_tokens: 3, total_tokens: 45, input_tokens_details: { cached_tokens: 20 } }),
  ]
  const bytes = new TextEncoder().encode(events.map(responseEvent).join(''))
  const stream = new ReadableStream({ start(controller) {
    const split = bytes.indexOf(195) + 1
    controller.enqueue(bytes.slice(0, split))
    controller.enqueue(bytes.slice(split))
    controller.close()
  } })
  t.after(async () => { if (!stream.locked) await stream.cancel().catch(() => {}) })
  const post = t.mock.method(globalThis, 'fetch', async () => new Response(stream))
  const chunks = []
  const metadata = []
  const result = await streamChatCompletion({ ...request, onMetadata: data => metadata.push(data) },
    chunk => chunks.push(chunk), t.signal, () => chunks.push('ready'))
  assert.equal(post.mock.callCount(), 1)
  const [url, init] = post.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(init.method, 'POST')
  assert.equal(init.headers.Authorization, 'Bearer test-only-key')
  assert.deepEqual(body(post), {
    model: request.model, input: request.messages, store: false, stream: true, tool_choice: 'auto',
    include: ['reasoning.encrypted_content'], tools: [{ type: 'function', ...request.tools[0].function, strict: false }],
  })
  assert.deepEqual(chunks, ['ready', { thoughts: 'Summary' }, { content: 'Hé' }, { content: 'llo' }])
  assert.equal(result.finishReason, 'stop')
  assert.deepEqual(result.usage, { promptTokens: 42, completionTokens: 3, totalTokens: 45, cachedTokens: 20 })
  assert.deepEqual(metadata, [{ finishReason: 'stop', ...result.usage }])
  assert.equal(stream.locked, false)
})

test('multiple tool calls replay ordered encrypted items only inside the active generation', async t => {
  const second = { ...call, id: 'fc_B', call_id: 'call_B', arguments: '{"id":"B"}' }
  const output = [
    { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque', summary: [] },
    { ...responseMessage('Checking'), phase: 'commentary' }, call, second,
  ]
  const answers = [
    response(
      { type: 'response.output_item.added', output_index: 2, item: { ...call, arguments: '' } },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"id":' },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '"A"}' },
      { type: 'response.output_item.done', output_index: 3, item: second },
      { type: 'response.output_item.done', output_index: 2, item: call },
      completed(output)),
    openAIStream('Done'), openAIStream('Next'),
  ]
  t.after(async () => { for (const answer of answers) await answer.body?.cancel() })
  const post = t.mock.method(globalThis, 'fetch', async () => answers.shift())
  const openAIRounds = new Map()
  const chunks = []
  const first = await streamChatCompletion({ ...request, openAIRounds }, chunk => chunks.push(chunk), t.signal)
  assert.deepEqual(chunks, [{ content: 'Checking' }])
  assert.equal(first.finishReason, 'tool_calls')
  assert.deepEqual(first.toolCalls, [call, second].map(item => ({
    type: 'function', id: item.call_id, function: { name: item.name, arguments: item.arguments },
  })))
  const messages = [...request.messages,
    { role: 'assistant', content: 'Checking', reasoning_content: 'private', tool_calls: first.toolCalls },
    { role: 'tool', tool_call_id: call.call_id, content: 'A result' },
    { role: 'tool', tool_call_id: second.call_id, content: 'B result' },
  ]
  const results = [
    { type: 'function_call_output', call_id: call.call_id, output: 'A result' },
    { type: 'function_call_output', call_id: second.call_id, output: 'B result' },
  ]
  await streamChatCompletion({ ...request, messages, openAIRounds }, () => {}, t.signal)
  assert.deepEqual(body(post).input, [...request.messages, ...output, ...results])
  // Continue and reloaded chats only have the app's portable representation.
  await streamChatCompletion({ ...request, messages }, () => {}, t.signal)
  assert.deepEqual(body(post).input, [...request.messages, { role: 'assistant', content: 'Checking' },
    ...[call, second].map(({ id, ...rest }) => rest), ...results])
  assert.doesNotMatch(JSON.stringify(messages), /opaque/)
})

test('vision input, optional reasoning and JSON output use Responses fields without changing the original turn', async t => {
  const post = t.mock.method(globalThis, 'fetch', async () => openAIStream('{}'))
  const url = 'data:image/png;base64,fixture'
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'JSON' }, { type: 'image_url', image_url: { url } }] }]
  for (const thinkingEffort of ['default', 'minimal', 'low', 'medium', 'high', 'xhigh']) {
    await streamChatCompletion({ ...request, messages, thinking: true, thinkingEffort,
      responseFormat: { type: 'json_object' }, maxTokens: 500 }, () => {}, t.signal)
    const sent = body(post)
    assert.deepEqual(sent.input, [{ role: 'user', content: [
      { type: 'input_text', text: 'JSON' }, { type: 'input_image', image_url: url, detail: 'auto' },
    ] }])
    assert.deepEqual(sent.reasoning, thinkingEffort === 'default' ? undefined : { effort: thinkingEffort })
    assert.deepEqual(sent.text, { format: { type: 'json_object' } })
    assert.equal(sent.max_output_tokens, 500)
    for (const key of ['max_tokens', 'messages', 'reasoning_effort', 'response_format', 'stream_options']) assert.ok(!(key in sent))
  }
  assert.equal(messages[0].content[1].image_url.url, url)
})

test('all OpenAI writing tasks use the same tool-free Responses adapter', async t => {
  const post = t.mock.method(globalThis, 'fetch', async () => openAIStream('Prose'))
  for (const task of ['story', 'codex', 'autotitle', 'summary', 'autocomplete', 'character-voice', 'enhancement']) {
    const chunks = []
    await streamTextProviderCompletion({ ...request, task, systemPrompt: '', maxTokens: 64 }, text => chunks.push(text), t.signal)
    assert.deepEqual(chunks, ['Prose'])
    assert.equal(post.mock.calls.at(-1).arguments[0], 'https://api.openai.com/v1/responses')
    assert.deepEqual(body(post), { input: request.messages, model: request.model, max_output_tokens: 64, stream: true, store: false })
  }
})

test('a partial or failed stream cannot execute a tool, leak arguments or cause a paid retry', async t => {
  let answer
  const post = t.mock.method(globalThis, 'fetch', async () => answer)
  const error = { code: 'invalid', message: 'Invalid test-only-key' }
  const cases = [
    [() => new Response(JSON.stringify({ error }), { status: 400 }), /Invalid \[redacted\]/],
    [() => response({ type: 'error', ...error }), /Invalid \[redacted\]/],
    [() => response({ type: 'response.failed', response: { error } }), /Invalid \[redacted\]/],
    [() => response({ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' }, output: [call] } }), /output token limit/],
    [() => response({ type: 'response.output_item.done', output_index: 0, item: call }), /before response.completed/],
    [() => response(completed([{ ...call, arguments: '{"private-argument":' }])), /incomplete function call/],
    [() => response(completed([call, call])), /duplicate/],
    [() => response(completed([])), /no answer/],
    [() => new Response('data: {"private-argument":\n\n'), /malformed/],
  ]
  for (const [create, pattern] of cases) {
    answer = create()
    const openAIRounds = new Map()
    await assert.rejects(streamChatCompletion({ ...request, diagnosticRound: 1, openAIRounds }, () => {}, t.signal), e => {
      assert.match(e.message, pattern)
      assert.match(e.message, /Round: 1/)
      assert.doesNotMatch(e.message, /test-only-key|private-argument/)
      return true
    })
    assert.equal(openAIRounds.size, 0)
    assert.equal(answer.body.locked, false)
  }
  assert.equal(post.mock.callCount(), cases.length)
})

test('Stop cancels the reader during a Responses stream', async t => {
  let cancelled = false
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(responseEvent({ type: 'response.output_text.delta', delta: 'Hi' }))) },
    cancel() { cancelled = true },
  })
  t.after(async () => { if (!stream.locked) await stream.cancel().catch(() => {}) })
  t.mock.method(globalThis, 'fetch', async () => new Response(stream))
  const controller = new AbortController()
  await assert.rejects(streamChatCompletion(request, () => controller.abort(), controller.signal), { name: 'AbortError' })
  assert.ok(cancelled)
  assert.equal(stream.locked, false)
})

test('an OpenAI model ID never reroutes another connection or changes its request format', async t => {
  const baseUrl = 'https://provider.invalid/v1'
  const post = t.mock.method(globalThis, 'fetch', async () =>
    new Response('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
  for (const provider of ['compatible', 'litellm', 'openrouter', 'nanogpt', 'deepseek', 'novelai']) {
    const tools = provider === 'novelai' ? undefined : request.tools
    const chunks = []
    await streamChatCompletion({ ...request, provider, baseUrl, tools, maxTokens: 512, thinking: true, thinkingEffort: 'high' },
      chunk => chunks.push(chunk.content), t.signal)
    const endpoint = { deepseek: 'https://api.deepseek.com', novelai: 'https://text.novelai.net/oa/v1' }[provider] ?? baseUrl
    assert.equal(post.mock.calls.at(-1).arguments[0], endpoint + '/chat/completions')
    const sent = body(post)
    assert.deepEqual(sent.messages, request.messages)
    assert.deepEqual(sent.tools, tools)
    assert.equal(sent.max_tokens, 512)
    if (provider === 'novelai') assert.equal(sent.enable_thinking, true)
    else if (provider === 'nanogpt' || provider === 'openrouter') assert.equal(sent.reasoning.effort, 'high')
    else assert.equal(sent.reasoning_effort, 'high')
    for (const key of ['store', 'max_output_tokens', 'input', 'include']) assert.ok(!(key in sent))
    assert.deepEqual(chunks, ['OK'])
  }
  await streamChatCompletion({ ...request, provider: 'fake', model: 'fake/test', tools: [],
    messages: [{ role: 'user', content: '[DELAY_MS:0]Local' }] }, () => {}, t.signal)
  assert.equal(post.mock.callCount(), 6)
})
