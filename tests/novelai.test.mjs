import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import { openAIStream } from './openai-stream.mjs'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'

registerHooks({ resolve(name, context, next) {
  if (name.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(name + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(name, context)
} })
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
globalThis.window = new EventTarget()
window.localStorage = localStorage
const ai = await import('../src/shared/ai/ai-settings.ts')
const { switchProviderProfile } = await import('../src/features/settings/provider-profiles.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { providerModelEndpoint } = await import('../src/shared/ai/model-catalog.ts')
const { streamChatCompletion } = await import('../src/features/chat/chat-api.ts')
const { novelAiOutputTokens, NovelAiOutputLimitError } = await import('../src/shared/ai/novelai.ts')
const { streamTextProviderCompletion } = await import('../src/shared/ai/text-provider.ts')
const { assembleChatGenerationRequest, finalizeChatProviderRequest } = await import('../src/features/chat/chat-request.ts')
const image = await import('../src/features/images/image-settings.ts')
const { maySpendAnlas, setAnlasPermission, readNovelAiSubscription, novelAiEstimate } = await import('../src/features/images/novelai-usage.ts')
const { composeSpec } = await import('../src/features/images/art-direction.ts')
const { generateProviderImage, fetchImageModels } = await import('../src/features/images/image-providers.ts')
const { enqueueImageJob } = await import('../src/features/images/image-store.ts')
const { database } = await import('../src/data/persistence.ts')
const { ttsCacheDatabase } = await import('../src/features/speech/tts-cache.ts')
const tts = await import('../src/features/speech/tts-service.ts')
after(async () => {
  tts.stopTtsSession()
  tts.dismissTtsState()
  ;(await ttsCacheDatabase())?.close()
  ;(await database()).close()
})

const token = 'NOVELAI_TEST_ONLY'
const text = { provider: 'novelai', task: 'story', model: 'glm-4-6', apiKey: token, baseUrl: 'https://other.invalid',
  messages: [{ role: 'system', content: 'Write fiction.' }, { role: 'user', content: 'The lantern' }], maxTokens: 100 }
const narration = { ...ai.initialSpeechSettings, apiKey: 'OTHER_SPEECH_KEY', novelaiToken: token, provider: 'novelai', model: 'v2', voice: 'winter morning' }

test('a saved inactive connection serves images and speech independently of text and transcription', () => {
  const account = { ...ai.initialAiSettings, provider: 'nanogpt', apiKey: 'NANO_TEST_ONLY' }
  const novel = { ...switchProviderProfile(account, 'novelai'), apiKey: token }
  const mixed = switchProviderProfile(novel, 'nanogpt')
  ai.saveAiSettings(mixed)
  const selections = profiles.defaultBookProfileSelections()
  const profile = profiles.createSettingsProfile('tts', 'Narrator')
  profiles.saveSettingsProfile({ ...profile, settings: { ...profile.settings, speech: narration } })
  const runtime = profiles.resolveProfileSettings({ ...selections, tts: profile.id })
  assert.equal(runtime.provider, 'nanogpt')
  assert.equal(runtime.speech.provider, 'novelai')
  assert.equal(runtime.speech.novelaiToken, token)
  assert.equal(runtime.speech.apiKey, 'NANO_TEST_ONLY')
  assert.equal(image.resolveImageKey('novelai'), token)
  assert.equal(image.resolveImageKey('novelai', { keys: { novelai: 'stale' } }), token)
  assert.equal(profiles.resolveProfileSettings(selections).speech.provider, 'nanogpt')
  assert.doesNotMatch(JSON.stringify(profiles.loadSettingsProfiles()), /TEST_ONLY|OTHER_SPEECH_KEY|novelaiToken/)
  assert.doesNotMatch(JSON.stringify(profiles.sanitizeProfileSettings(runtime)), /TEST_ONLY|novelaiToken/)
  ai.saveAiSettings({ ...switchProviderProfile(mixed, 'novelai'), apiKey: '' })
  assert.equal(image.resolveImageKey('novelai'), '')
  assert.equal(profiles.resolveProfileSettings({ ...selections, tts: profile.id }).speech.novelaiToken, '')
})

test('writing streams on the fixed host and text-only chat keeps prose without tool payloads', async t => {
  assert.equal(ai.textAiIsConfigured({ ...text, mainModel: text.model }), true)
  assert.equal(providerModelEndpoint(text), 'https://text.novelai.net/oa/v1/models')
  const history = [
    { role: 'assistant', content: 'Previous answer', thoughts: 'private reasoning',
      toolExecutions: [{ name: 'read_entity', callId: 'old', arguments: '{}', result: 'private result' }] },
    { role: 'user', content: 'Continue.' },
  ]
  const chat = finalizeChatProviderRequest(assembleChatGenerationRequest({
    textOnly: true, history, composition: { systemPrompt: '', predefinedMessages: [] }, book: { title: 'Book' },
    context: { summaryContext: '', currentSceneText: '', previousSceneText: '' },
  }))
  assert.equal(chat.tools.length, 0)
  assert.match(chat.diagnosticText, /Previous answer/)
  assert.doesNotMatch(chat.diagnosticText, /private result|private reasoning|tool_calls/)
  const controller = new AbortController()
  const chunks = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://text.novelai.net/oa/v1/chat/completions')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.Authorization, 'Bearer ' + token)
    assert.ok(init.signal === controller.signal)
    const body = JSON.parse(init.body)
    assert.deepEqual(body.messages, text.messages)
    assert.equal(body.model, text.model)
    assert.equal(body.stream, true)
    assert.equal(body.max_tokens, 100)
    assert.equal(body.stream_options, undefined)
    return new Response('data: {"choices":[{"delta":{"content":" flickered."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  await streamTextProviderCompletion(text, part => chunks.push(part), controller.signal)
  assert.deepEqual(chunks, [' flickered.'])
  controller.abort()
  await assert.rejects(streamTextProviderCompletion(text, () => {}, controller.signal), { name: 'AbortError' })
  await assert.rejects(streamTextProviderCompletion({ ...text, task: 'autocomplete' }, () => {}, new AbortController().signal), /explicit/)
  assert.equal(fetch.mock.callCount(), 1)
})

test('NovelAI always sends a numeric output limit, independently of response prompts and context caps', async t => {
  const legacy = ai.normalizeAiSettings({ provider: 'novelai', responseLengths: { story: 'Three paragraphs' }, mainEffectiveContextLimit: '8192' })
  assert.equal(novelAiOutputTokens(legacy), 1000)
  assert.equal(novelAiOutputTokens({ ...legacy, novelaiMaxTokens: -10 }), 1000)
  assert.equal(novelAiOutputTokens({ ...legacy, provider: 'litellm' }), undefined)
  const custom = novelAiOutputTokens({ ...legacy, novelaiMaxTokens: 2048 })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body))
    return new Response('data: {"choices":[{"delta":{"content":"A full sentence."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  const signal = new AbortController().signal
  for (const task of ['story', 'codex', 'summary']) {
    await streamTextProviderCompletion({ ...text, task, maxTokens: undefined }, () => {}, signal)
  }
  const chat = { ...text, thinking: false, validateChatResponse: true, maxTokens: undefined }
  await streamChatCompletion(chat, () => {}, signal)
  await streamChatCompletion({ ...chat, maxTokens: custom }, () => {}, signal)
  await streamChatCompletion({ ...chat, provider: 'litellm' }, () => {}, signal)
  assert.deepEqual(requests.map(r => r.max_tokens), [1000, 1000, 1000, 1000, 2048, undefined])
  assert.ok(requests.every(r => !('stop' in r) && !('max_length' in r)))
})

test('HTTP 200 with an output cutoff keeps the last delta, reports the requested limit and never retries', async t => {
  let reason = 'length'
  t.mock.method(globalThis, 'fetch', async () => new Response([
    'data: {"choices":[{"delta":{"content":"The door opened."}}]}',
    'data: ' + JSON.stringify({ choices: [{ delta: { content: ' Where' }, finish_reason: reason }] }),
    'data: {"choices":[],"usage":{"completion_tokens":75,"prompt_tokens":123}}',
    'data: [DONE]', '',
  ].join('\n\n'), { status: 200 }))
  const check = error => {
    assert.ok(error instanceof NovelAiOutputLimitError)
    assert.match(error.message, /output token limit/i)
    assert.match(error.message, /512 tokens/)
    assert.doesNotMatch(error.message, /TEST_ONLY|The door|Where|Tool arguments|Round:/)
    return true
  }
  const request = { ...text, maxTokens: 512 }
  const signal = new AbortController().signal
  const chat = []
  await assert.rejects(streamChatCompletion({ ...request, thinking: false, validateChatResponse: true, diagnosticRound: 1 },
    chunk => chat.push(chunk.content), signal), check)
  assert.equal(chat.join(''), 'The door opened. Where')
  reason = 'max_tokens'
  for (const task of ['story', 'codex', 'summary']) {
    const parts = []
    let metadata
    await assert.rejects(streamTextProviderCompletion({ ...request, task }, chunk => parts.push(chunk), signal, {
      onMetadata: value => { metadata = value },
    }), check)
    assert.equal(parts.join(''), 'The door opened. Where')
    assert.equal(metadata.finishReason, reason)
    assert.equal(metadata.completionTokens, 75)
  }
  assert.equal(fetch.mock.callCount(), 4)
})

test('HTTP and stream failures do not expose tokens or private text and do not retry', async t => {
  const responses = [
    Response.json({ error: token }, { status: 401 }),
    Response.json({ message: 'private text' }, { status: 403 }),
    new Response('data: {"error":"private text"}\n\n'),
    new Response('data: malformed private text\n\n'),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const expected of [/401/, /403/, /streaming error/, /malformed/]) {
    await assert.rejects(streamTextProviderCompletion(text, () => {}, new AbortController().signal), error => {
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /TEST_ONLY|private text/)
      return true
    })
  }
  assert.equal(fetch.mock.callCount(), 4)
})

const subscriptionUrl = 'https://image.novelai.net/user/subscription'
const opus = { tier: 3, active: true, usage: { percent: 46, isNegative: false, timeUntilNextPercent: 6000 },
  trainingStepsLeft: { fixedTrainingStepsLeft: 4200, purchasedTrainingSteps: 25 } }

test('image review, queue and JSON transport keep the negative prompt, size and zero seed', async () => {
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: token })
  const models = await fetchImageModels('novelai', token, () => assert.fail('local catalog'))
  const favorite = image.imageFavorite(models.find(item => item.id === 'nai-diffusion-4-5-full'), [])
  const library = profiles.loadSettingsProfiles()
  profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image),
    media: { favorites: [favorite], defaultAlias: favorite.alias } })
  const settings = profiles.resolveProfileMediaSettings()
  const spec = composeSpec({ alias: favorite.alias, size: '832x1216', prompt: 'A lighthouse', seedOverride: 0,
    novelaiNegativePrompt: 'lettering', novelaiSampling: { steps: 18, scale: 0 } }, settings, [], undefined, 0)
  const job = await enqueueImageJob(spec)
  assert.doesNotMatch(JSON.stringify(job), /TEST_ONLY/)
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC'
  let requests = 0
  const send = async (url, init) => {
    requests++
    assert.equal(url, 'https://image.novelai.net/ai/generate-image')
    assert.equal(init.headers.Accept, 'application/json')
    assert.equal(init.headers.Authorization, 'Bearer ' + token)
    const { parameters, model } = JSON.parse(init.body)
    assert.equal(model, favorite.id)
    assert.equal(parameters.v4_prompt.caption.base_caption, 'A lighthouse')
    assert.equal(parameters.v4_negative_prompt.caption.base_caption, 'lettering')
    assert.deepEqual([parameters.steps, parameters.scale], [18, 0])
    assert.deepEqual([parameters.width, parameters.height, parameters.seed, parameters.n_samples], [832, 1216, 0, 1])
    return Response.json({ images: [{ image: png, index: 0, seed: 0 }] }, { status: 201 })
  }
  const generate = (input, fetcher = send) => generateProviderImage(input, token, new AbortController().signal,
    () => assert.fail('no ticket'), (url, init) => url === subscriptionUrl ? Response.json(opus) : fetcher(url, init))
  const output = await generate(job)
  assert.equal(output.image.type, 'image/png')
  assert.equal(output.seed, 0)
  await assert.rejects(generate({ ...job, task: 'image-to-image' }), /text only/)
  await assert.rejects(generate({ ...job, batch: { count: 2 } }), /text only/)
  await assert.rejects(generate({ ...job, imageSeed: -1 }), /seed/)
  assert.equal(requests, 1)
  await assert.rejects(generate(job, async () => Response.json({ images: [] })), /no usable image/)
  await assert.rejects(generate(job, async () => new Response(token, { status: 402 })), /Anlas/)
})

test('V5 steps and prompt guidance persist with the draft and job, with Anlas protection above 28 steps', async t => {
  const { withModel } = await import('../src/features/images/media-composer.ts')
  const { saveMediaWorkspaceDraft, loadMediaWorkspaceDraft } = await import('../src/features/images/media-draft-storage.ts')
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: token })
  const models = await fetchImageModels('novelai', token)
  const v5 = image.imageFavorite(models.find(m => m.id === 'nai-diffusion-5-full'), [])
  const v45 = image.imageFavorite(models.find(m => m.id === 'nai-diffusion-4-5-full'), [])
  const library = profiles.loadSettingsProfiles()
  profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image),
    media: { favorites: [v5, v45], defaultAlias: v5.alias } })
  const settings = profiles.resolveProfileMediaSettings()
  const compose = draft => composeSpec(draft, settings, [], undefined, 0)
  const draft = { alias: v5.alias, size: '1024x1024', prompt: 'Clouds', novelaiSampling: { steps: 28, scale: 6.5 } }
  await saveMediaWorkspaceDraft({ draft })
  const restored = (await loadMediaWorkspaceDraft()).draft
  assert.deepEqual(compose(withModel(restored, v45)).novelaiSampling, { steps: 28, scale: 5 })
  const spec = compose(withModel(restored, v5))
  const job = await enqueueImageJob(spec)
  spec.novelaiSampling.steps = 29
  assert.deepEqual(job.novelaiSampling, draft.novelaiSampling)
  const requests = []
  const submit = request => generateProviderImage(request, token, new AbortController().signal, () => assert.fail(), async (url, init) => {
    if (url === subscriptionUrl) return Response.json(opus)
    const { steps, scale } = JSON.parse(init.body).parameters
    requests.push([steps, scale])
    return new Response(token, { status: 402 })
  })
  await assert.rejects(submit(job), /Anlas balance/)
  await assert.rejects(enqueueImageJob(spec), /Anlas protection/)
  const fingerprint = job.localConnectionFingerprint
  t.after(() => setAnlasPermission(fingerprint, false))
  setAnlasPermission(fingerprint, true)
  const paid = await enqueueImageJob(spec)
  await assert.rejects(submit(paid), /Anlas balance/)
  setAnlasPermission(fingerprint, false)
  await assert.rejects(submit(paid), /Anlas protection/)
  assert.deepEqual(requests, [[28, 6.5], [29, 6.5]])
})

test('invalid NovelAI sampling cannot be priced or sent', async () => {
  const model = (await fetchImageModels('novelai', token)).find(m => m.id === 'nai-diffusion-5-full')
  const size = model.sizes[0]
  for (const [steps, scale] of [[0, 5], [1.5, 5], [51, 5], [23, -1], [23, 10.1], [23, 2.55], [23, NaN], [23, '7']]) {
    const novelaiSampling = { steps, scale }
    const request = { provider: 'novelai', model: model.id, size, prompt: 'Clouds', novelaiSampling }
    assert.equal(novelAiEstimate(model.id, size, { opus: false }, novelaiSampling).paid, undefined)
    await assert.rejects(generateProviderImage(request, token, new AbortController().signal, () => assert.fail(),
      () => assert.fail('no network for invalid settings')), /Steps must|Prompt guidance must/)
  }
})

test('the four local NovelAI models share preview pricing and single-image transport defaults', async () => {
  const models = await fetchImageModels('novelai', token, () => assert.fail('local catalog'))
  assert.deepEqual(models.map(m => m.id).sort(), ['nai-diffusion-4-5-curated', 'nai-diffusion-4-5-full',
    'nai-diffusion-5-curated', 'nai-diffusion-5-full'])
  const account = await readNovelAiSubscription(token, new AbortController().signal, async (url, init) => {
    assert.equal(url, subscriptionUrl)
    assert.equal(init.method, 'GET')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.headers.Authorization, 'Bearer ' + token)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.body, undefined)
    return Response.json({ ...opus, paymentProcessorData: { secret: token } })
  })
  assert.deepEqual(account, { opus: true, active: true, included: 4200, purchased: 25,
    usage: { percent: 46, extra: 0, exhausted: false, secondsPerPercent: 6000 } })
  const boost = await readNovelAiSubscription(token, new AbortController().signal, async () =>
    Response.json({ ...opus, usage: { percent: 0, purchasedPercent: 80, isNegative: false } }))
  assert.equal(boost.usage.extra, 80)
  for (const model of models) {
    const v5 = model.id.startsWith('nai-diffusion-5-')
    for (const size of model.sizes) {
      assert.equal(novelAiEstimate(model.id, size, account).cost, 0)
      assert.equal(novelAiEstimate(model.id, size, boost).cost, 0)
      assert.equal(novelAiEstimate(model.id, size, { opus: false }).cost, v5 ? 26 : 20)
      assert.equal(novelAiEstimate(model.id, size).cost, undefined)
      assert.equal(novelAiEstimate(model.id, size, { opus: true }).cost, v5 ? undefined : 0)
    }
    const request = { provider: 'novelai', model: model.id, size: model.sizes[0], prompt: 'A lighthouse', imageSeed: 0 }
    let calls = 0
    await assert.rejects(generateProviderImage(request, token, new AbortController().signal, () => assert.fail(),
      async (url, init) => {
        if (++calls === 1) {
          assert.equal(url, subscriptionUrl)
          return Response.json(v5 ? opus : { tier: 3, active: true })
        }
        assert.equal(url, 'https://image.novelai.net/ai/generate-image')
        const { parameters, model: id, action } = JSON.parse(init.body)
        assert.equal(action, 'generate')
        for (const field of ['image', 'strength', 'noise', 'extra_noise_seed']) assert.equal(parameters[field], undefined)
        assert.equal(id, model.id)
        assert.deepEqual([parameters.params_version, parameters.steps, parameters.scale, parameters.n_samples],
          v5 ? [4, 23, 7, 1] : [3, 28, 5, 1])
        assert.equal(parameters.v4_prompt.caption.base_caption, request.prompt)
        assert.equal(parameters.v4_negative_prompt.caption.base_caption, '')
        assert.equal(parameters.prompt, request.prompt)
        return new Response(token, { status: 402 })
      }), /Anlas balance/)
    assert.equal(calls, 2)
  }
})

test('imported favorites can restrict sizes but cannot extend the NovelAI catalog or authorize charges', async () => {
  const model = (await fetchImageModels('novelai', token))[0]
  const favorite = image.imageFavorite(model, [])
  const restore = patch => image.validateImageSettings({ keys: {}, defaultAlias: favorite.alias,
    favorites: [{ ...favorite, ...patch }] }).favorites[0]
  const clean = restore({ name: 'Imported', cost: 0, supportsSeed: false, localAnlasAuthorization: true,
    capabilities: { freeSteps: 50, characterLimit: 99 }, enabledSizes: [favorite.defaultSize] })
  const legacy = restore({ tasks: ['text-to-image'], maxSourceImages: undefined, enabledSizes: [favorite.defaultSize] })
  assert.deepEqual(legacy.tasks, ['text-to-image', 'image-to-image'])
  assert.equal(legacy.maxSourceImages, 1)
  assert.equal(legacy.alias, favorite.alias)
  assert.deepEqual(legacy.enabledSizes, [favorite.defaultSize])
  assert.equal(clean.name, model.name)
  assert.equal(clean.supportsSeed, true)
  assert.deepEqual(clean.enabledSizes, [favorite.defaultSize])
  assert.equal(clean.capabilities, undefined)
  assert.equal(clean.localAnlasAuthorization, undefined)
  assert.equal(clean.cost, undefined)
  clean.sizes[0].width = 1
  assert.equal(restore({}).sizes[0].width, 1024)
  for (const patch of [
    { id: 'nai-diffusion-5-unreleased' }, { maxSourceImages: 2 }, { tasks: ['text-to-image', 'image-to-video'] }, { tasks: ['image-to-image'] },
    { sizes: [{ ...model.sizes[0], width: 4096 }] }, { sizes: [...model.sizes, { value: '512x512', width: 512, height: 512 }] },
  ]) assert.throws(() => restore(patch), /supported NovelAI/)
})

test('NovelAI favorites keep shared enhancement instructions across V5 and V4.5 profile saves', async t => {
  const { resolveEnhancementPreset } = await import('../src/features/images/enhancement-presets.ts')
  const { assembleMediaEnhancementRequest } = await import('../src/features/images/media-prompt.ts')
  t.mock.method(globalThis, 'fetch', () => assert.fail('Preset selection must stay local'))
  const models = await fetchImageModels('novelai', token)
  const favorites = models.map(model => image.imageFavorite(model, []))
  const profile = profiles.createSettingsProfile('image', 'NovelAI illustrations')
  const selections = { ...profiles.defaultBookProfileSelections(), image: profile.id }
  const custom = { id: 'ink', name: 'Ink', instructions: 'Use fine ink lines.' }
  const save = rows => {
    profiles.saveSettingsProfile({ ...profile, media: { favorites: rows, defaultAlias: rows[0].alias, enhancementPresets: [custom] } })
    return profiles.resolveProfileMediaSettings(selections)
  }
  const automatic = save(favorites)
  for (const favorite of automatic.favorites.filter(item => item.provider === 'novelai')) {
    const preset = resolveEnhancementPreset(favorite, automatic.enhancementPresets)
    assert.equal(preset.id, favorite.id.startsWith('nai-diffusion-5-') ? 'novelai-v5' : 'novelai-v45')
  }
  const shared = save(favorites.map(item => ({ ...item, enhancementPresetId: custom.id })))
  const v5 = shared.favorites.find(item => item.id === 'nai-diffusion-5-full')
  const preset = resolveEnhancementPreset(v5, shared.enhancementPresets)
  const draft = { alias: v5.alias, prompt: 'A lighthouse', size: v5.defaultSize, enhancementGuidance: 'Keep the fog' }
  const messages = assembleMediaEnhancementRequest(draft, v5.name, preset).providerMessages
  assert.equal(messages[0].content, custom.instructions)
  assert.equal(JSON.parse(messages[1].content).guidance, draft.enhancementGuidance)
  const reset = save(shared.favorites.filter(item => item.provider === 'novelai')
    .map(item => item.id === v5.id ? { ...item, enhancementPresetId: undefined } : item))
  for (const item of reset.favorites.filter(item => item.provider === 'novelai')) {
    assert.equal(resolveEnhancementPreset(item, reset.enhancementPresets).id, item.id === v5.id ? 'novelai-v5' : custom.id)
  }
})

test('saving old profiles keeps custom V5 names and IDs distinct from the new built-in', async t => {
  const { resolveEnhancementPreset } = await import('../src/features/images/enhancement-presets.ts')
  t.mock.method(globalThis, 'fetch', () => assert.fail('Loading a profile must stay local'))
  const models = await fetchImageModels('novelai', token)
  const profile = profiles.createSettingsProfile('image', 'Before the V5 preset')
  const selections = { ...profiles.defaultBookProfileSelections(), image: profile.id }
  const favorites = models.map(model => image.imageFavorite(model, []))
  const first = favorites[0]
  first.enhancementPresetId = 'novelai-v5'
  const enhancementPresets = [
    { id: 'novelai-v5', name: 'NovelAI V5', instructions: 'Only etchings.' },
    { id: 'custom-novelai-v5', name: 'NovelAI V5 (custom)', instructions: 'Use ink.' },
  ]
  profiles.saveSettingsProfile({ ...profile, media: { favorites, enhancementPresets, defaultAlias: first.alias } })
  const saved = profiles.resolveProfileMediaSettings(selections)
  const migrated = saved.favorites.find(item => item.alias === first.alias)
  assert.equal(resolveEnhancementPreset(migrated, saved.enhancementPresets).instructions, 'Only etchings.')
  assert.equal(saved.enhancementPresets[1].instructions, 'Use ink.')
  assert.equal(first.enhancementPresetId, 'novelai-v5')
  assert.notEqual(migrated.enhancementPresetId, 'novelai-v5')
  const pinned = saved.favorites.map(item => item.alias === first.alias ? item : { ...item, enhancementPresetId: 'novelai-v5' })
  profiles.saveSettingsProfile({ ...profile, media: { favorites: pinned, enhancementPresets: saved.enhancementPresets, defaultAlias: first.alias } })
  const second = profiles.resolveProfileMediaSettings(selections)
  assert.equal(second.favorites[0].enhancementPresetId, migrated.enhancementPresetId)
  assert.equal(resolveEnhancementPreset(second.favorites[1], second.enhancementPresets).id, 'novelai-v5')
})

test('protected V5 jobs recheck the account at dispatch and never POST when free usage is uncertain', async () => {
  const model = (await fetchImageModels('novelai', token)).find(m => m.id === 'nai-diffusion-5-full')
  const request = { provider: 'novelai', model: model.id, size: model.sizes[1], prompt: 'A lighthouse' }
  for (const result of [
    { ...opus, active: false }, { ...opus, tier: 2 }, { ...opus, active: 'true' }, {},
    { ...opus, usage: { percent: 0, purchasedPercent: '80', isNegative: false } },
    { ...opus, usage: undefined }, { ...opus, usage: { percent: 0, isNegative: false } },
    { ...opus, usage: { percent: 10, isNegative: true } }, { ...opus, usage: { percent: 10 } },
    { ...opus, usage: { percent: '100', isNegative: false } }, new Response(token, { status: 401 }),
    new Response('not JSON'), new Error(token),
  ]) {
    const calls = []
    await assert.rejects(generateProviderImage(request, token, new AbortController().signal, () => assert.fail(),
      async (url, init) => {
        calls.push([url, init.method])
        if (result instanceof Error) throw result
        return result instanceof Response ? result : Response.json(result)
      }), e => {
        assert.doesNotMatch(e.message, /NOVELAI_TEST_ONLY/)
        return true
      })
    assert.deepEqual(calls, [[subscriptionUrl, 'GET']])
  }
  const controller = new AbortController()
  let calls = 0
  await assert.rejects(generateProviderImage(request, token, controller.signal, () => assert.fail(), async () => {
    calls++
    controller.abort()
    return Response.json(opus)
  }), { name: 'AbortError' })
  assert.equal(calls, 1)
})

test('Anlas spending requires the same connection to opt in both before queueing and when sending', async t => {
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: token })
  const model = (await fetchImageModels('novelai', token)).find(m => m.id === 'nai-diffusion-5-curated')
  const favorite = image.imageFavorite(model, [])
  const library = profiles.loadSettingsProfiles()
  profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image),
    media: { favorites: [favorite], defaultAlias: favorite.alias } })
  const spec = composeSpec({ alias: favorite.alias, size: '832x1216', prompt: 'A lighthouse' },
    profiles.resolveProfileMediaSettings(), [], undefined, 0)
  const protectedJob = await enqueueImageJob({ ...spec, localAnlasAuthorization: true })
  const fingerprint = protectedJob.localConnectionFingerprint
  assert.equal(maySpendAnlas(fingerprint), false)
  assert.equal(protectedJob.localAnlasAuthorization, undefined)
  t.after(() => setAnlasPermission(fingerprint, false))
  setAnlasPermission(fingerprint, true)
  assert.equal(maySpendAnlas('another connection'), false)
  const permitted = await enqueueImageJob(spec)
  assert.equal(permitted.localAnlasAuthorization, true)
  const calls = []
  const submit = job => generateProviderImage(job, token, new AbortController().signal, () => assert.fail(), async url => {
    calls.push(url)
    return url === subscriptionUrl ? Response.json({ ...opus, tier: 1 }) : new Response(token, { status: 402 })
  })
  await assert.rejects(submit(protectedJob), /Anlas protection/)
  await assert.rejects(submit(permitted), /Anlas balance/)
  setAnlasPermission(fingerprint, false)
  await assert.rejects(submit(permitted), /Anlas protection/)
  assert.deepEqual(calls, [subscriptionUrl, 'https://image.novelai.net/ai/generate-image', subscriptionUrl])
})

test('read-aloud uses the voice seed, plays cached audio offline and never falls back to the dictation key', async t => {
  const original = globalThis.Audio
  t.after(() => { tts.stopTtsSession(); tts.dismissTtsState(); globalThis.Audio = original })
  globalThis.Audio = class {
    play() { queueMicrotask(() => this.onended?.()); return Promise.resolve() }
    pause() {}
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://text.novelai.net/ai/generate-voice')
    assert.equal(init.headers.Authorization, 'Bearer ' + token)
    assert.deepEqual(JSON.parse(init.body), { text: 'Once upon a time.', seed: narration.voice, voice: -1, version: 'v2', opus: false })
    return new Response('ID3mock', { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  const offline = { ...narration, novelaiToken: '' }
  const passage = '**Once** upon a time.'
  await tts.startTtsSession(narration, passage)
  assert.equal(tts.getTtsState().status, 'complete')
  await tts.startTtsSession(offline, passage)
  await assert.rejects(tts.prepareSpeechPlayback({ ...offline, voice: 'another' }, passage), /NovelAI persistent/)
  await assert.rejects(tts.prepareSpeechPlayback({ ...offline, model: 'v1' }, passage), /NovelAI persistent/)
  assert.equal(fetch.mock.callCount(), 1)
  assert.doesNotMatch(JSON.stringify(tts.ttsAudioIdentity(narration)), /TEST_ONLY|OTHER_SPEECH_KEY/)
})

test('invalid voice responses and rate limits fail without retries', async t => {
  const responses = [Response.json({ error: token }), new Response(token, { status: 429 })]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  await assert.rejects(tts.startTtsSession(narration, 'No audio.'), /invalid MP3/)
  await assert.rejects(tts.startTtsSession(narration, 'Rate limit.'), /429/)
  assert.equal(fetch.mock.callCount(), 2)
})

test('long narration waits for each additional request, supports Stop and replays all cached parts', async t => {
  const original = globalThis.Audio
  let played = 0
  t.after(() => { tts.stopTtsSession(); tts.dismissTtsState(); globalThis.Audio = original })
  globalThis.Audio = class {
    play() { played++; queueMicrotask(() => this.onended?.()); return Promise.resolve() }
    pause() {}
  }
  const parts = ['A'.repeat(650), 'B'.repeat(650), 'C'.repeat(650)]
  const passage = parts.join('\n\n')
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent.push(JSON.parse(init.body).text)
    return new Response('ID3mock', { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  const waiting = []
  const unsubscribe = tts.subscribeTtsState(state => {
    if (state.status !== 'awaiting') return
    waiting.push([state.chunkIndex, sent.length, played])
    queueMicrotask(waiting.length === 1 ? tts.stopTtsSession : tts.generateNextTtsPart)
  })
  t.after(unsubscribe)
  await tts.startTtsSession(narration, passage)
  assert.equal(tts.getTtsState().status, 'stopped')
  assert.deepEqual(sent, [parts[0]])
  await tts.startTtsSession(narration, passage)
  assert.deepEqual(waiting, [[2, 1, 1], [3, 2, 3]])
  assert.deepEqual(sent, parts)
  await tts.startTtsSession({ ...narration, novelaiToken: '' }, passage)
  assert.equal(played, 7)
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(tts.getTtsState().status, 'complete')
})

test('a NovelAI writing connection can use a tool-capable OpenRouter chat and independent Support transport', async t => {
  const { forTextRole } = await import('../src/features/settings/provider-profiles.ts')
  const { chatSupportsTools, saveModelCatalog } = await import('../src/shared/ai/model-catalog.ts')
  const settings = { ...ai.initialAiSettings, provider: 'novelai', mainModel: 'glm-4-6', apiKey: token,
    supportModel: 'helper', chatModel: 'assistant', roleProviders: { chat: 'openrouter', support: 'openrouter' },
    providerProfiles: { openrouter: { apiKey: 'ROUTER_MOCK' } } }
  const support = forTextRole(settings, 'support')
  const chat = forTextRole(settings, 'chat')
  saveModelCatalog(chat, [{ id: 'assistant', supported_parameters: ['tools'] }, { id: 'no-tools', supports_tools: false }, { id: 'empty', supported_parameters: [] }])
  assert.equal(chatSupportsTools(chat, chat.chatModel), true)
  assert.equal(chatSupportsTools(chat, 'no-tools'), false)
  assert.equal(chatSupportsTools(chat, 'empty'), false)
  assert.equal(chatSupportsTools(forTextRole(settings, 'main'), 'glm-4-6'), false)
  assert.equal(novelAiOutputTokens(support), undefined)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.headers.Authorization, JSON.parse(init.body)])
    return new Response('data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
  })
  const controller = new AbortController()
  t.after(() => controller.abort())
  await streamTextProviderCompletion({ ...text, task: 'summary', provider: support.provider, apiKey: support.apiKey,
    baseUrl: support.baseUrl, model: support.supportModel, maxTokens: novelAiOutputTokens(support) }, () => {}, controller.signal)
  assert.equal(calls[0][0], 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(calls[0][1], 'Bearer ROUTER_MOCK')
  assert.equal(calls[0][2].model, 'helper')
  assert.equal(calls[0][2].max_tokens, undefined)
  assert.doesNotMatch(JSON.stringify(calls), /NOVELAI_TEST_ONLY/)
})

test('legacy defaults and role overrides resolve the same catalog and completion endpoints', async t => {
  const { forTextProvider } = await import('../src/features/settings/provider-profiles.ts')
  const fetch = t.mock.method(globalThis, 'fetch', async url => url.endsWith('/responses') ? openAIStream('Done.') :
    new Response('data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
  for (const [provider, endpoint] of [['openai', 'https://api.openai.com/v1'], ['openrouter', 'https://openrouter.ai/api/v1']]) {
    const active = ai.normalizeAiSettings({ provider, apiKey: 'own-key' })
    const override = forTextProvider({ ...ai.initialAiSettings, providerProfiles: { [provider]: { apiKey: 'own-key' } } }, provider)
    assert.equal(active.baseUrl, endpoint)
    assert.equal(override.baseUrl, active.baseUrl)
    assert.equal(providerModelEndpoint(active), endpoint + '/models')
    await streamTextProviderCompletion({ ...text, provider, apiKey: active.apiKey, baseUrl: active.baseUrl }, () => {}, t.signal)
    assert.equal(fetch.mock.calls.at(-1).arguments[0], endpoint + (provider === 'openai' ? '/responses' : '/chat/completions'))
  }
  const custom = ai.normalizeAiSettings({ provider: 'compatible', apiKey: 'custom-key' })
  assert.equal(custom.baseUrl, '')
  await assert.rejects(streamTextProviderCompletion({ ...text, provider: custom.provider,
    apiKey: custom.apiKey, baseUrl: custom.baseUrl }, () => {}, t.signal), /endpoint/)
  assert.equal(fetch.mock.callCount(), 2)
})
