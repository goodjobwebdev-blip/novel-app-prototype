import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
after(() => hooks.deregister())
const storage = new Map()
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
} })
after(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else delete globalThis.localStorage
})
const { saveModelCatalog } = await import('../src/shared/ai/model-catalog.ts')
const { prepareChatVision } = await import('../src/features/images/chat-vision.ts')
const { finalizeChatProviderRequest } = await import('../src/features/chat/chat-finalized-request.ts')
const { streamChatCompletion } = await import('../src/features/chat/chat-api.ts')
const settings = { provider: 'litellm', apiKey: 'test-only', baseUrl: 'https://test.invalid/v1' }
const source = value => ({ mime: 'image/png', data: new Blob([value], { type: 'image/png' }) })
const pair = [source('first'), source('second')]

test('vision preflight respects input modalities and provider limits before encoding', async () => {
  saveModelCatalog(settings, [
    { id: 'gpt-4o', architecture: { modality: 'text->image' } },
    { id: 'single', capabilities: { vision: true, max_input_images: 1 } },
    { id: 'pair', architecture: { input_modalities: ['text', 'image'] }, max_images: 2 },
  ])
  assert.equal(await prepareChatVision(settings, 'gpt-4o', []), undefined)
  await assert.rejects(prepareChatVision(settings, 'gpt-4o', pair), /vision-capable/)
  await assert.rejects(prepareChatVision(settings, 'single', pair), /up to 1 image/)
  await assert.rejects(prepareChatVision(settings, 'pair', [...pair, {}]), /up to 2 images/)
  await assert.rejects(prepareChatVision(settings, 'pair', [{}]), /unavailable/)
  await assert.rejects(prepareChatVision({ ...settings, provider: 'fake' }, 'vision', pair), /vision-capable/)
  assert.equal((await prepareChatVision(settings, 'pair', pair)).length, 2)
})

test('only the originating turn gets image bytes, including during tool continuation', async t => {
  saveModelCatalog(settings, [{ id: 'discuss', architecture: { modality: 'text+image->text' } }])
  const urls = await prepareChatVision(settings, 'discuss', pair)
  const normalized = {
    parts: [
      { role: 'system', omitted: true },
      { role: 'user', sourceKind: 'history' },
      { role: 'user', sourceKind: 'current-turn' },
      { role: 'assistant', sourceKind: 'app-managed' },
      { role: 'tool', sourceKind: 'app-managed' },
      { role: 'user', sourceKind: 'app-managed' },
    ],
    providerMessages: [
      { role: 'user', content: 'Earlier question' },
      { role: 'user', content: 'Compare these two' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call', type: 'function', function: { name: 'read_entity', arguments: '{}' } }] },
      { role: 'tool', content: 'Result', tool_call_id: 'call' },
      { role: 'user', content: 'Continue the same response' },
    ],
    providerTools: [{ type: 'function', function: { name: 'read_entity', parameters: { type: 'object' } } }],
  }
  const finalized = finalizeChatProviderRequest(normalized, urls)
  assert.doesNotMatch(finalized.diagnosticText, /base64/)
  assert.equal(JSON.parse(finalized.diagnosticText).messages[1].content[1].image_url.url, '[attached image]')
  let sent
  t.mock.method(globalThis, 'fetch', async (_endpoint, options) => {
    sent = JSON.parse(options.body)
    return new Response('data: {"choices":[{"delta":{"content":"Two"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  await streamChatCompletion({ ...settings, model: 'discuss', ...finalized, validateChatResponse: true }, () => {}, new AbortController().signal)
  assert.deepEqual(sent.messages[1].content, [
    { type: 'text', text: 'Compare these two' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,Zmlyc3Q=' } },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,c2Vjb25k' } },
  ])
  assert.equal(sent.messages[0].content, 'Earlier question')
  assert.deepEqual(sent.messages.slice(2), normalized.providerMessages.slice(2))
  assert.deepEqual(sent.tools, normalized.providerTools)
  assert.equal(normalized.providerMessages[1].content, 'Compare these two')
  assert.deepEqual(finalizeChatProviderRequest(normalized).messages, normalized.providerMessages)
  assert.throws(() => finalizeChatProviderRequest({ ...normalized, parts: [] }, urls), /current message/)
})
