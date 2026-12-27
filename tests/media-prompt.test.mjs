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

test('switching NovelAI models follows the family unless the favorite pins an alternative', async () => {
  const { resolveEnhancementPreset } = await import('../src/features/images/enhancement-presets.ts')
  const custom = { id: 'ink', name: 'Ink', instructions: 'Use spare brush strokes.' }
  const model = { provider: 'novelai', alias: 'NovelAI V4.5', id: 'nai-diffusion-5-curated' }
  const resolve = patch => resolveEnhancementPreset({ ...model, ...patch }, [custom])
  const automatic = resolve({})
  assert.equal(automatic.id, 'novelai-v5')
  assert.equal(resolve({ id: 'nai-diffusion-5-full' }).id, automatic.id)
  assert.equal(resolve({ id: 'nai-diffusion-5-unknown' }).id, 'standard')
  assert.equal(resolve({ provider: 'openai' }).id, 'standard')
  assert.equal(resolve({ enhancementPresetId: 'standard' }).id, 'standard')
  assert.equal(resolve({ enhancementPresetId: 'novelai-v45' }).id, 'novelai-v45')
  assert.equal(resolve({ enhancementPresetId: custom.id }).instructions, custom.instructions)
  assert.equal(resolveEnhancementPreset({ ...model, enhancementPresetId: custom.id }, [custom], 'image-to-video').id, 'standard')
  const switched = resolve({ id: 'nai-diffusion-4-5-curated' })
  assert.equal(switched.id, 'novelai-v45')
  assert.equal(resolve({ id: 'nai-diffusion-4-5-full', enhancementPresetId: automatic.id }).id, automatic.id)
  assert.notEqual(mediaEnhancementFingerprint(draft, 'Still', automatic), mediaEnhancementFingerprint(draft, 'Still', switched))
})

test('NovelAI sends literal scene details to Support without separate characters, negatives or history', async () => {
  const { recommendedPreset } = await import('../src/features/images/enhancement-presets.ts')
  for (const [id, prompt, guidance, format] of [
    ['nai-diffusion-5-full', 'Аня слева. Она сжимает {{blue scarf}} и смотрит на часы справа. Акварель. На табличке «Last Train».', 'Оставь низ кадра свободным.', /natural language.*sentences/],
    ['nai-diffusion-5-curated', 'Two sisters, [mist], 1.3::red scarf::, -1::hat::. The taller sister faces away. Text: 駅\n\nPlatform 3', 'Visual novel illustration', /visual novel cg/],
    ['nai-diffusion-4-5-full', 'A full-length ink drawing of Mira, 62, with a cane in her left hand. {{rain}}, [fog].', 'Keep her boots in frame.', /comma-separated English tags/],
    ['nai-diffusion-4-5-curated', 'Пустой вокзал в сумерках. Без людей. Text: Arrivals', 'Сохрани надпись.', /shared prompt budget/],
  ]) {
    const preset = recommendedPreset({ provider: 'novelai', id })
    const scene = { ...draft, prompt, enhancementGuidance: guidance, novelaiNegativePrompt: 'SEPARATE',
      promptHistory: ['EARLIER'], characterPrompts: [{ prompt: 'PRIVATE' }], characters: ['OFFSCREEN'] }
    const messages = assembleMediaEnhancementRequest(scene, 'Still', preset).providerMessages
    assert.equal(messages.length, 2)
    assert.equal(messages[0].content, preset.instructions)
    assert.match(messages[0].content, format)
    assert.match(messages[0].content, /English or Russian/)
    assert.match(messages[0].content, /{{rain}}/)
    assert.match(messages[0].content, /Text:.*very end/)
    assert.deepEqual(JSON.parse(messages[1].content), {
      task: draft.task, model: draft.alias, capabilities: 'Still', originalPrompt: prompt, guidance,
    })
  }
})

test('review flags changed NovelAI lettering or emphasis without editing the suggestion', async () => {
  const { novelAiReviewNotice, recommendedPreset, standardPreset } = await import('../src/features/images/enhancement-presets.ts')
  const original = 'Rain. {{coat}}, [fog], 1.3::red scarf::, -1::hat::, Text: 駅\n\nExit'
  for (const id of ['nai-diffusion-4-5-curated', 'nai-diffusion-5-full']) {
    const preset = recommendedPreset({ provider: 'novelai', id })
    const review = text => novelAiReviewNotice(preset, original, text)
    assert.equal(review(original.replace('Rain.', 'rain,')), '')
    assert.match(review(original.replace('Exit', 'EXIT')), /lettering/)
    assert.match(review(original + ', masterpiece'), /lettering/)
    for (const span of ['{{coat}}', '[fog]', '1.3::red scarf::', '-1::hat::']) {
      assert.match(review(original.replace(span, span.slice(1))), /emphasis/)
    }
  }
  assert.equal(novelAiReviewNotice(standardPreset, original, 'Other wording'), '')
})

test('V5 enhancement uses the independent Support connection with the selected instructions', async t => {
  const { recommendedPreset } = await import('../src/features/images/enhancement-presets.ts')
  const preset = recommendedPreset({ provider: 'novelai', id: 'nai-diffusion-5-full' })
  const settings = { ...initialAiSettings, provider: 'novelai', mainModel: 'glm-4-6', apiKey: 'MAIN_ONLY',
    supportModel: 'helper', supportModelContextLength: 32000, roleProviders: { support: 'openrouter' },
    providerProfiles: { openrouter: { apiKey: 'SUPPORT_ONLY' } } }
  const scene = { ...draft, prompt: 'Пустой перрон. Text: Last Train', enhancementGuidance: 'Акварель.' }
  const suggestion = 'no humans, train platform, watercolor, text, english text. Text: Last Train'
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(init.headers.Authorization, 'Bearer SUPPORT_ONLY')
    assert.doesNotMatch(init.body, /MAIN_ONLY|SUPPORT_ONLY|SOURCE-SECRET/)
    const body = JSON.parse(init.body)
    assert.equal(body.model, 'helper')
    assert.equal(body.messages[0].content, preset.instructions)
    assert.equal(JSON.parse(body.messages.at(-1).content).originalPrompt, scene.prompt)
    const event = { choices: [{ delta: { content: suggestion }, finish_reason: 'stop' }] }
    const response = new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`)
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  assert.equal(await enhanceMediaPrompt(scene, 'V5 Full', undefined, t.signal, undefined, settings, preset), suggestion)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(scene.prompt, 'Пустой перрон. Text: Last Train')
})
