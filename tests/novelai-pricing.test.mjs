import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'

const { novelAiCapabilities, novelAiDefaults, novelAiSampling } = await import('../src/features/images/novelai-capabilities.ts')
const { evaluateNovelAiRequest, novelAiBlocked, novelAiCharges } = await import('../src/features/images/novelai-pricing.ts')
const { novelAiEstimate, readNovelAiSubscription, NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { generateNovelAiImage, validateNovelAiImage } = await import('../src/features/images/novelai-image.ts')

const size = { value: '1024x1024', width: 1024, height: 1024 }
const request = { provider: 'novelai', model: 'nai-diffusion-5-full', prompt: 'A lighthouse', size }
const usage = { percent: 1, extra: 0, exhausted: false }
const opus = { opus: true, usage }
const send = (job, fetcher) => generateNovelAiImage(job, 'SIMULATED', new AbortController().signal, fetcher)

for (const family of ['4-5', '5']) for (const variant of ['full', 'curated']) {
  const model = 'nai-diffusion-' + family + '-' + variant
  const v5 = family === '5'
  test(model + ' uses its own settings, character limits and Opus requirements', () => {
    const capabilities = novelAiCapabilities(model)
    assert.deepEqual(capabilities.tasks, ['text-to-image', 'image-to-image'])
    assert.equal(capabilities.maxSourceImages, 1)
    assert.deepEqual(capabilities.sizes.map(s => s.value), ['1024x1024', '832x1216', '1216x832'])
    assert.equal(capabilities.characterLimit, v5 ? 22 : 6)
    assert.equal(capabilities.positioning, v5 ? 'free' : 'grid-5x5')
    assert.deepEqual(novelAiDefaults(model), v5
      ? { v5, steps: 23, scale: 7, params_version: 4 } : { v5, steps: 28, scale: 5, params_version: 3 })
    for (const [account, kind] of [
      [undefined, 'unknown'], [{ opus: false }, 'estimated-paid'], [opus, 'expected-zero'],
      [{ opus: true }, v5 ? 'unknown' : 'expected-zero'],
      [{ opus: true, usage: { ...usage, exhausted: true } }, v5 ? 'estimated-paid' : 'expected-zero'],
      [{ opus: true, usage: { ...usage, percent: 0, extra: 400 } }, 'expected-zero'],
    ]) {
      for (const steps of [28, 29]) {
        const novelaiSampling = { steps, scale: 0 }
        const preview = novelAiEstimate(model, size, account, novelaiSampling)
        const spec = { ...request, model, novelaiSampling }
        assert.deepEqual(evaluateNovelAiRequest(spec, account), preview)
        assert.deepEqual(validateNovelAiImage(spec), novelaiSampling)
        assert.equal(preview.kind, steps === 29 ? 'estimated-paid' : kind)
        assert.equal(novelAiBlocked(preview, false), preview.kind !== 'expected-zero')
        assert.equal(novelAiBlocked(preview, true), false)
      }
    }
  })
}

test('unknown and inherited property names have no defaults, prices or dispatch', async () => {
  for (const model of ['', 'nai-diffusion-5', 'nai-diffusion-4-5-full ', 'nai-diffusion-6-full', '__proto__', 'constructor']) {
    assert.equal(novelAiCapabilities(model), undefined)
    assert.throws(() => novelAiDefaults(model), /supported NovelAI/)
    assert.throws(() => novelAiSampling(model, { steps: 28, scale: 5 }), /supported NovelAI/)
    assert.equal(novelAiEstimate(model, size, opus).kind, 'unsupported')
    await assert.rejects(send({ ...request, model }, () => assert.fail('no network')), /supported NovelAI/)
  }
})

test('even explicit spending permission cannot enable malformed or unimplemented requests', async t => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => key === NOVELAI_ANLAS_PERMISSION ? 'connection' : null,
  } })
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage)
    else delete globalThis.localStorage
  })
  const invalidSizes = [undefined, null, {}, { value: '1:1', kind: 'ratio' }, { ...size, kind: 'preset' },
    { ...size, width: '1024' }, { ...size, height: 0 }, { ...size, width: NaN }, { ...size, height: Infinity },
    { ...size, value: '1216x832' }, { value: '512x512', width: 512, height: 512 }]
  const invalidSampling = [null, {}, { steps: '28', scale: 5 }, { steps: 28, scale: 5, sampler: 'other' },
    { steps: 28, scale: 5, params_version: 3 }]
  for (const patch of [
    ...invalidSizes.map(size => ({ size })), ...invalidSampling.map(novelaiSampling => ({ novelaiSampling })),
    { task: 'image-to-image' }, { task: null }, { task: 'inpaint' }, { prompt: ' ' }, { sources: {} },
    { sources: [{}] }, { batch: false }, { video: null }, { quality: '' }, { moderation: 'auto' }, { editMask: null },
    { imageSeed: 2 ** 32 }, { imageSeed: 1.5 }, { novelaiNegativePrompt: 7 }, { novelaiCharacters: [] },
    { action: 'img2img' }, { parameters: { n_samples: 2 } }, { novelaiVibes: [{}] }, { novelaiPreciseReferences: [{}] },
  ]) {
    const spec = { ...request, localAnlasAuthorization: true, localConnectionFingerprint: 'connection', ...patch }
    const estimate = evaluateNovelAiRequest(spec, opus)
    assert.equal(estimate.kind, 'unsupported')
    assert.equal(estimate.paid, undefined)
    assert.equal(novelAiBlocked(estimate, true), true)
    assert.throws(() => validateNovelAiImage(spec), { message: estimate.reason })
    await assert.rejects(send(spec, () => assert.fail('no network')), { message: estimate.reason })
  }
})

test('missing or invalid V5 data stays unknown, negative usage overrides boosts, and over-cap bonuses work', async t => {
  for (const [input, kind] of [
    [undefined, 'unknown'], [{ percent: 1, purchasedPercent: 401, isNegative: false }, 'unknown'],
    [{ percent: 0, purchasedPercent: -1, isNegative: false }, 'unknown'],
    [{ percent: 0, purchasedPercent: 80, isNegative: true }, 'estimated-paid'],
    [{ percent: 0, purchasedPercent: 0, isNegative: false }, 'estimated-paid'],
    [{ percent: 0, purchasedPercent: 80, isNegative: false }, 'expected-zero'],
    [{ percent: 110, purchasedPercent: 0, isNegative: false }, 'expected-zero'],
  ]) {
    const subscription = () => Response.json({ tier: 3, active: true, usage: input })
    const account = await readNovelAiSubscription('SIMULATED', t.signal, subscription)
    assert.equal(evaluateNovelAiRequest(request, account).kind, kind)
    const calls = []
    const dispatch = send(request, async (_, init) => {
      calls.push(init.method)
      return init.method === 'GET' ? subscription() : Response.json({ images: [{ image: 'fixture' }] })
    })
    if (kind === 'expected-zero') await dispatch
    else await assert.rejects(dispatch, /Anlas protection/)
    assert.deepEqual(calls, kind === 'expected-zero' ? ['GET', 'POST'] : ['GET'])
  }
})

test('dispatch binds eligibility to the approved request even when settings mutate during the GET', async () => {
  const job = { ...request, size: { ...size }, imageSeed: 0, novelaiSampling: { steps: 28, scale: 6.5 } }
  const calls = []
  await send(job, async (_, init) => {
    calls.push(init.method)
    if (init.method === 'GET') {
      job.size.width = 4096
      job.novelaiSampling.steps = 29
      job.model = 'other'
      job.prompt = 'changed'
      return Response.json({ active: true, tier: 3, usage: { percent: 24, isNegative: false } })
    }
    const { model, input, parameters } = JSON.parse(init.body)
    assert.deepEqual([model, input, parameters.width, parameters.steps, parameters.scale, parameters.seed],
      [request.model, request.prompt, 1024, 28, 6.5, 0])
    return Response.json({ images: [{ image: 'fixture' }] })
  })
  assert.deepEqual(calls, ['GET', 'POST'])
})

test('synthetic reference charges recur per image while encoding is a separate purchase', () => {
  const refs = { preciseReferences: 2, vibes: 6, newEncodings: 3 }
  assert.deepEqual(novelAiCharges(0, refs), { base: 0, recurring: 14, generation: 14, encoding: 6, total: 20 })
  assert.deepEqual(novelAiCharges(26, { ...refs, newEncodings: 0 }),
    { base: 26, recurring: 14, generation: 40, encoding: 0, total: 40 })
  assert.deepEqual(novelAiCharges(0, { preciseReferences: 0, vibes: 4, newEncodings: 1 }),
    { base: 0, recurring: 0, generation: 0, encoding: 2, total: 2 })
  assert.equal(novelAiCharges(undefined, refs).total, undefined)
  assert.throws(() => novelAiCharges(0, { ...refs, vibes: -1 }), /reference counts/)
})
