import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context)
  }
  return nextResolve(specifier, context)
} })
const { assembleMediaEnhancementRequest, enhanceMediaPrompt, mediaEnhancementFingerprint, normalizeMediaPromptDraft, selectedMediaPrompt } = await import('../src/features/images/media-prompt.ts')
const { saveMediaWorkspaceDraft, loadMediaWorkspaceDraft } = await import('../src/features/images/media-draft-storage.ts')
const { initialAiSettings, copyAiSettings } = await import('../src/shared/ai/ai-settings.ts')
const { clearFakeProviderTrace, getFakeProviderTrace } = await import('../src/shared/ai/fake-provider.ts')
const draft = { prompt: 'Moonlit gate', alias: 'Visual', size: '1024x1024', task: 'text-to-image', sources: [{ data: new Blob(['SOURCE-SECRET']), id: 'source' }], enhancementGuidance: 'Vintage illustration', enhancementMode: 'guided' }

test('enhancement context includes only prompt, guidance and media capabilities', () => {
  const request = JSON.stringify(assembleMediaEnhancementRequest(draft, 'Still images').providerMessages)
  assert.match(request, /Moonlit gate/)
  assert.match(request, /Vintage illustration/)
  assert.doesNotMatch(request, /SOURCE-SECRET|sources|manuscript/)
  assert.match(JSON.stringify(assembleMediaEnhancementRequest({ ...draft, enhancementMode: 'standard' }, '').providerMessages), /Vintage illustration/)
  const unguided = assembleMediaEnhancementRequest({ ...draft, enhancementGuidance: '' }, '')
  assert.equal(JSON.parse(unguided.providerMessages.at(-1).content).guidance, '')
})

for (const provider of ['nanogpt', 'litellm']) {
  test(`${provider} media enhancement never returns a truncated prompt as a replacement`, async t => {
    const settings = {
      ...initialAiSettings, provider, apiKey: 'fixture-only', baseUrl: 'https://provider.invalid/v1',
      supportModel: 'helper', supportModelContextLength: 32000,
    }
    const abort = new AbortController()
    t.after(() => abort.abort())
    let ending = ''
    t.mock.method(globalThis, 'fetch', async () => {
      const response = new Response('data: {"choices":[{"delta":{"content":"An arch"}}]}\n\n' + ending)
      t.after(async () => { if (!response.body.locked) await response.body.cancel() })
      return response
    })
    const enhance = () => enhanceMediaPrompt(draft, 'Still', undefined, abort.signal, undefined, settings)
    await assert.rejects(enhance(), /did not complete/)
    ending = 'data: {"error":{"message":"private"}}\n\ndata: [DONE]\n\n'
    await assert.rejects(enhance(), /streaming error/)
    assert.equal(draft.prompt, 'Moonlit gate')
    ending = 'data: [DONE]\n\n'
    assert.equal(await enhance(), 'An arch')
  })
}

test('legacy drafts keep their selected text and merge custom instructions into one guidance field', () => {
  const completed = { ...draft, enhancedPrompt: '  Enhanced gate\n', enhancementTemplate: 'Preserve the stone arch', promptSelection: 'enhanced' }
  const current = normalizeMediaPromptDraft(completed)
  assert.equal(current.prompt, '  Enhanced gate\n')
  assert.equal(selectedMediaPrompt(current), selectedMediaPrompt(completed))
  assert.equal(current.enhancementGuidance, 'Vintage illustration\n\nPreserve the stone arch')
  assert.equal(current.enhancedPrompt, undefined)
  assert.equal(current.enhancementTemplate, undefined)
  assert.equal(current.promptSelection, undefined)
  assert.deepEqual(normalizeMediaPromptDraft(current), current)
  assert.equal(normalizeMediaPromptDraft({ ...completed, promptSelection: 'original' }).prompt, 'Moonlit gate')
  const fingerprint = mediaEnhancementFingerprint(current, 'Still')
  assert.notEqual(mediaEnhancementFingerprint({ ...current, prompt: 'Sunlit gate' }, 'Still'), fingerprint)
  assert.notEqual(mediaEnhancementFingerprint({ ...current, enhancementGuidance: 'Oil paint' }, 'Still'), fingerprint)
  assert.notEqual(mediaEnhancementFingerprint(current, 'Video'), fingerprint)
})

test('Support model enhancement returns a draft and cancellation does not mutate it', async () => {
  clearFakeProviderTrace()
  const settings = copyAiSettings(initialAiSettings)
  settings.provider = 'fake'; settings.supportModel = 'fake/test'; settings.mainModel = 'must-not-use'; settings.supportModelContextLength = 33000
  const captured = { ...draft, enhancementTemplate: 'Return an improved prompt. [DELAY_MS:0]' }
  const before = structuredClone(captured)
  const output = await enhanceMediaPrompt(captured, 'Still', undefined, new AbortController().signal, undefined, settings)
  assert.ok(output)
  assert.deepEqual(captured, before)
  assert.equal(getFakeProviderTrace().length, 1)
  assert.equal(getFakeProviderTrace()[0].model, 'fake/test')
  const abort = new AbortController(); abort.abort()
  await assert.rejects(() => enhanceMediaPrompt(captured, 'Still', undefined, abort.signal, undefined, settings), { name: 'AbortError' })
  assert.equal(getFakeProviderTrace().length, 1)
})

test('durable workspace drafts round-trip original, enhanced, guidance, selection and source blobs', async () => {
  const state = { tab: 'generate', draft: { ...draft, enhancedPrompt: 'Enhanced gate', promptSelection: 'enhanced' }, gallery: { query: '', scope: 'all', limit: 40 } }
  await saveMediaWorkspaceDraft(state)
  const restored = await loadMediaWorkspaceDraft()
  assert.equal(restored.draft.prompt, 'Moonlit gate')
  assert.equal(restored.draft.enhancedPrompt, 'Enhanced gate')
  assert.equal(restored.draft.enhancementGuidance, 'Vintage illustration')
  assert.equal(restored.draft.promptSelection, 'enhanced')
  assert.equal(await restored.draft.sources[0].data.text(), 'SOURCE-SECRET')
})

test('enhancement sends Support thinking effort alongside the Support model', async t => {
  const settings = {
    ...initialAiSettings, provider: 'litellm', apiKey: 'fixture-only', baseUrl: 'https://provider.invalid/v1',
    mainModel: 'writer', mainThinkingEffort: 'high', supportModel: 'helper', supportThinkingEffort: 'low', supportModelContextLength: 32000,
  }
  const abort = new AbortController()
  t.after(() => abort.abort())
  let body
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    body = JSON.parse(init.body)
    const response = new Response('data: {"choices":[{"delta":{"content":"Moonlit arch"}}]}\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  const preset = { id: 'custom', name: 'Custom', instructions: 'Use {{rain}} and ink.' }
  assert.equal(await enhanceMediaPrompt(draft, 'Still', undefined, abort.signal, undefined, settings, preset), 'Moonlit arch')
  assert.equal(body.messages[0].content, preset.instructions)
  assert.equal(JSON.parse(body.messages.at(-1).content).guidance, draft.enhancementGuidance)
  assert.equal(body.model, 'helper')
  assert.equal(body.reasoning_effort, 'low')
})

test('image enhancement follows the provider and model ID, honors overrides and keeps video standard', async () => {
  const { resolveEnhancementPreset, standardPreset } = await import('../src/features/images/enhancement-presets.ts')
  const full = { provider: 'novelai', id: 'nai-diffusion-4-5-full', alias: 'City' }
  const preset = resolveEnhancementPreset(full)
  assert.equal(preset.name, 'NovelAI V4.5')
  assert.equal(resolveEnhancementPreset({ ...full, id: 'nai-diffusion-4-5-curated', alias: 'New' }).id, preset.id)
  assert.equal(resolveEnhancementPreset({ ...full, provider: 'openai' }).id, standardPreset.id)
  assert.equal(resolveEnhancementPreset({ ...full, id: 'unknown' }).id, standardPreset.id)
  assert.equal(resolveEnhancementPreset({ ...full, enhancementPresetId: 'standard' }).id, standardPreset.id)
  assert.equal(resolveEnhancementPreset(full, [], 'text-to-video').id, standardPreset.id)
  const messages = assembleMediaEnhancementRequest(draft, 'Still', preset).providerMessages
  assert.match(messages[0].content, /NovelAI Diffusion V4.5.*tags/)
  assert.equal(JSON.parse(messages[1].content).guidance, draft.enhancementGuidance)
  const custom = { id: 'ink', name: 'Ink', instructions: 'Use {{rain}} and ink.' }
  const chosen = resolveEnhancementPreset({ ...full, enhancementPresetId: 'ink' }, [custom])
  assert.equal(assembleMediaEnhancementRequest(draft, 'Still', chosen).providerMessages[0].content, custom.instructions)
  assert.notEqual(mediaEnhancementFingerprint(draft, 'Still', chosen), mediaEnhancementFingerprint(draft, 'Still', { ...chosen, instructions: 'Changed' }))
  assert.notEqual(mediaEnhancementFingerprint(draft, 'Still', chosen), mediaEnhancementFingerprint(draft, 'Still', preset))
})
