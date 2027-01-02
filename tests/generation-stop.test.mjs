import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import { openAIStream } from './openai-stream.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
  }
  return nextResolve(specifier, context)
} })
const { streamChatCompletion } = await import('../src/features/chat/chat-api.ts')
const { streamTextProviderCompletion, textProviderRequestText } = await import('../src/shared/ai/text-provider.ts')
const request = { provider: 'nanogpt', task: 'story', apiKey: 'test-only', baseUrl: 'https://provider.invalid/v1', model: 'test', messages: [{ role: 'user', content: 'Continue' }], thinking: true, systemPrompt: '', userMessage: '' }
const encoder = new TextEncoder()
const event = delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`
const nextTurn = () => new Promise(resolve => setImmediate(resolve))
function deferred() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
async function promptly(pending) {
  let timer
  try { return await Promise.race([pending, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Stop did not settle the generation')), 500) })]) }
  finally { clearTimeout(timer) }
}
function stalledResponse(initial = '', cancel = () => {}) {
  let source
  const response = new Response(new ReadableStream({
    start(controller) { source = controller; if (initial) controller.enqueue(encoder.encode(initial)) },
    cancel,
  }))
  return { response, source }
}

for (const [name, run] of [['chat', streamChatCompletion], ['writing', streamTextProviderCompletion]]) {
  test(`${name}: Stop releases a stalled response even when stream cancellation never settles`, async t => {
    const entered = deferred()
    let cancelled = 0
    const { response } = stalledResponse('', () => { cancelled++; return new Promise(() => {}) })
    t.mock.method(globalThis, 'fetch', async () => response)
    const controller = new AbortController()
    const chunks = []
    const lifecycle = name === 'chat' ? () => entered.resolve() : { onResponse: () => entered.resolve() }
    const pending = run(request, chunk => chunks.push(chunk), controller.signal, lifecycle)
    const rejected = assert.rejects(promptly(pending), { name: 'AbortError' })
    await entered.promise
    await nextTurn()
    controller.abort()
    await rejected
    assert.deepEqual(chunks, [])
    assert.equal(cancelled, 1)
    assert.equal(response.body.locked, false)
  })

  test(`${name}: Stop preserves delivered text and ignores later events in the same chunk`, async t => {
    let cancelled = 0
    const { response } = stalledResponse(event({ content: 'Partial' }) + event({ content: 'Too late', reasoning_content: 'Late thought' }), () => { cancelled++ })
    t.mock.method(globalThis, 'fetch', async () => response)
    const controller = new AbortController()
    const chunks = []
    const thoughts = []
    const pending = run(request, chunk => { chunks.push(chunk); controller.abort() }, controller.signal, name === 'chat' ? undefined : { onThoughts: text => thoughts.push(text) })
    await assert.rejects(promptly(pending), { name: 'AbortError' })
    assert.deepEqual(chunks, name === 'chat' ? [{ content: 'Partial', thoughts: undefined }] : ['Partial'])
    assert.deepEqual(thoughts, [])
    assert.equal(cancelled, 1)
    assert.equal(response.body.locked, false)
  })

  test(`${name}: Stop before headers returns promptly and closes a late response`, async t => {
    const headers = deferred()
    const started = deferred()
    let cancelled = 0
    const { response } = stalledResponse(event({ content: 'Too late' }), () => { cancelled++ })
    t.mock.method(globalThis, 'fetch', () => { started.resolve(); return headers.promise })
    const controller = new AbortController()
    const chunks = []
    let responses = 0
    const lifecycle = name === 'chat' ? () => responses++ : { onResponse: () => responses++ }
    const pending = run(request, chunk => chunks.push(chunk), controller.signal, lifecycle)
    const rejected = assert.rejects(promptly(pending), { name: 'AbortError' })
    await started.promise
    controller.abort()
    try { await rejected }
    finally { headers.resolve(response); await nextTurn() }
    assert.deepEqual(chunks, [])
    assert.equal(responses, 0)
    assert.equal(cancelled, 1)
  })

  test(`${name}: an already stopped request never contacts the provider`, async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(run(request, () => assert.fail('Unexpected chunk'), controller.signal), { name: 'AbortError' })
    assert.equal(fetch.mock.callCount(), 0)
  })

  test(`${name}: DONE closes the stream and permits a new generation`, async t => {
    const responses = []
    let cancelled = 0
    t.mock.method(globalThis, 'fetch', async () => {
      const { response } = stalledResponse(event({ content: 'Answer' }) + 'data: [DONE]\n\n', () => { cancelled++ })
      responses.push(response)
      return response
    })
    for (let index = 0; index < 2; index++) {
      const chunks = []
      await promptly(run(request, chunk => chunks.push(chunk), new AbortController().signal))
      assert.equal(chunks.length, 1)
      assert.equal(responses[index].body.locked, false)
    }
    assert.equal(cancelled, 2)
  })

  test(`${name}: fragmented UTF-8, tool calls, usage and the final unterminated line survive cleanup`, async t => {
    const payloads = [
      { id: 'response-1', model: 'test', choices: [{ delta: { content: 'Café', reasoning_content: 'Thought', tool_calls: [{ index: 0, id: 'call-1', function: { name: 'read', arguments: '{"q":' } }] } }] },
      { choices: [{ delta: { content: ' answer', tool_calls: [{ index: 0, function: { arguments: '"text"}' } }] }, finish_reason: 'stop' }] },
      { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7, prompt_tokens_details: { cached_tokens: 3 } } },
    ]
    const bytes = encoder.encode(payloads.map(payload => `data: ${JSON.stringify(payload)}`).join('\r\n\r\n'))
    const response = new Response(new ReadableStream({ start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 3) controller.enqueue(bytes.slice(offset, offset + 3))
      controller.close()
    } }))
    t.mock.method(globalThis, 'fetch', async () => response)
    const chunks = [], thoughts = [], metadata = []
    const result = await run(request, chunk => chunks.push(chunk), new AbortController().signal, name === 'chat' ? undefined : { onThoughts: text => thoughts.push(text), onMetadata: value => metadata.push(value) })
    assert.equal(chunks.map(chunk => typeof chunk === 'string' ? chunk : chunk.content ?? '').join(''), 'Café answer')
    assert.equal(response.body.locked, false)
    if (name === 'chat') {
      assert.deepEqual(result.toolCalls, [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{"q":"text"}' } }])
      assert.equal(result.finishReason, 'stop')
      assert.equal(result.usage.totalTokens, 7)
      assert.equal(result.usage.cachedTokens, 3)
      assert.equal(chunks[0].thoughts, 'Thought')
    } else {
      assert.deepEqual(thoughts, ['Thought'])
      assert.equal(metadata.at(-1).totalTokens, 7)
    }
  })

  test(`${name}: malformed events release the reader; provider errors still redact credentials`, async t => {
    let cancelled = 0
    const { response } = stalledResponse('data: invalid-json\n\n', () => { cancelled++ })
    const fetch = t.mock.method(globalThis, 'fetch', async () => response)
    await assert.rejects(run(request, () => {}, new AbortController().signal), SyntaxError)
    assert.equal(cancelled, 1)
    assert.equal(response.body.locked, false)
    fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ error: { message: 'Limit for test-only' } }), { status: 429 }))
    await assert.rejects(run(request, () => {}, new AbortController().signal), /Limit for \[redacted\]/)
  })

  test(`${name}: stream errors never quote a malformed event or an echoed trimmed credential`, async t => {
    const abort = new AbortController()
    t.after(() => abort.abort())
    const config = { ...request, apiKey: '  fixture-key  ' }
    const malformed = new Response('data: PRIVATE-PROSE\n\n')
    t.after(async () => { if (!malformed.body.locked) await malformed.body.cancel() })
    const fetch = t.mock.method(globalThis, 'fetch', async () => malformed)
    const attempt = () => run(config, () => {}, abort.signal)
    await assert.rejects(attempt(), error => {
      assert.ok(error instanceof SyntaxError)
      assert.match(error.message, /malformed streaming response/i)
      assert.doesNotMatch(error.message, /PRIVATE-PROSE/)
      return true
    })
    assert.equal(malformed.body.locked, false)
    const failed = Response.json({ error: { message: 'Invalid key: fixture-key' } }, { status: 401 })
    t.after(async () => { if (!failed.body.locked) await failed.body.cancel() })
    fetch.mock.mockImplementation(async () => failed)
    await assert.rejects(attempt(), /Invalid key: \[redacted\]/)
    assert.equal(failed.body.locked, false)
  })

  test(`${name}: Stop also interrupts a stalled provider error body`, async t => {
    let cancelled = 0
    const response = new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode('{')) },
      cancel() { cancelled++ },
    }), { status: 500 })
    t.mock.method(globalThis, 'fetch', async () => response)
    const controller = new AbortController()
    const pending = run(request, () => assert.fail('Unexpected chunk'), controller.signal)
    const rejected = assert.rejects(promptly(pending), { name: 'AbortError' })
    await nextTurn()
    controller.abort()
    await rejected
    assert.equal(cancelled, 1)
    assert.equal(response.body.locked, false)
  })
}

for (const provider of ['nanogpt', 'litellm']) {
  for (const task of ['codex', 'summary', 'autotitle']) {
    test(`${provider} requires a complete ${task} stream even after receiving text`, async t => {
      const abort = new AbortController()
      t.after(() => abort.abort())
      let ending
      t.mock.method(globalThis, 'fetch', async () => {
        const response = new Response(event({ content: 'First words' }) + ending)
        t.after(async () => { if (!response.body.locked) await response.body.cancel() })
        return response
      })
      const run = () => streamTextProviderCompletion({ ...request, provider, task }, () => {}, abort.signal)
      for (const [suffix, expected] of [
        ['', /did not complete/],
        ['event: error\n\ndata: [DONE]\n\n', /streaming error/],
        ['data: {"error":{"message":"private"}}\n\ndata: [DONE]\n\n', /streaming error/],
        ['data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n', /incomplete response/],
      ]) {
        ending = suffix
        await assert.rejects(run(), expected)
      }
      ending = 'data: {"choices":[{"finish_reason":"stop"}]}'
      await run()
      ending = 'data: [DONE]\n\n'
      await run()
    })
  }
}

test('writing and Chat use the local Fake model without a catalog or completion fetch', async t => {
  const fake = await import('../src/shared/ai/fake-provider.ts')
  fake.clearFakeProviderTrace()
  t.after(fake.clearFakeProviderTrace)
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'))
  const local = { ...request, provider: 'fake', apiKey: '', model: 'fake/test', messages: [{ role: 'user', content: '[DELAY_MS:0]Local' }] }
  const signal = new AbortController().signal
  for (const task of ['story', 'codex', 'summary', 'autotitle']) {
    await streamTextProviderCompletion({ ...local, task }, () => {}, signal)
  }
  await streamChatCompletion(local, () => {}, signal)
  const traces = fake.getFakeProviderTrace()
  assert.deepEqual(traces.map(trace => trace.task).sort(), ['autotitle', 'chat', 'codex', 'story', 'summary'])
  for (const trace of traces) assert.deepEqual(trace.messages, local.messages)
  assert.equal(network.mock.callCount(), 0)
})

test('compatible writing transports send the same ordered messages shown in diagnostics', async t => {
  const payloads = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    payloads.push(JSON.parse(init.body))
    if (url.endsWith('/responses')) return openAIStream('Done')
    return new Response(event({ content: 'Done' }) + 'data: [DONE]\n\n')
  })
  const messages = [{ role: 'system', content: 'Instructions' }, ...request.messages]
  for (const provider of ['litellm', 'novelai', 'openai', 'openrouter', 'compatible']) {
    const input = { ...request, provider, messages, thinking: false }
    await streamTextProviderCompletion(input, () => {}, new AbortController().signal)
    assert.deepEqual(payloads.at(-1)[provider === 'openai' ? 'input' : 'messages'], JSON.parse(textProviderRequestText(input)).messages, provider)
  }
  assert.equal(payloads.length, 5)
})
