import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { db } = await persistenceTestEnvironment()
const { encodeVibe, verifyVibeSource } = await import('../src/features/images/novelai-encode.ts')
const { checkedVibe, vibeKey, vibeParameters } = await import('../src/features/images/novelai-vibe.ts')
const { referenceDigest } = await import('../src/features/images/novelai-reference.ts')
const { imageConnectionFingerprint } = await import('../src/features/images/image-connection.ts')
const { evaluateNovelAiRequest, novelAiCharges } = await import('../src/features/images/novelai-pricing.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { generateNovelAiImage } = await import('../src/features/images/novelai-image.ts')
const { checkedRecipe, restoreRecipe, savedRecipe } = await import('../src/features/images/novelai-recipe.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const token = 'SIMULATED_ONLY'
const fingerprint = await imageConnectionFingerprint('novelai', token)
const model = 'nai-diffusion-4-5-full'
const curated = 'nai-diffusion-4-5-curated'
const data = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
const source = { id: 'upload:local', name: 'Amber', digest: await referenceDigest(data) }
const vibe = { source, extraction: 1, strength: 0.6 }
const draft = { ...vibe, data }
const key = vibeKey(model, vibe, fingerprint)
const spec = { provider: 'novelai', model, prompt: 'harbor', imageSeed: 17, novelaiNegativePrompt: 'fog',
  size: { value: '1024x1024', width: 1024, height: 1024 }, novelaiVibe: vibe, localConnectionFingerprint: fingerprint }

test('one cached Vibe adds zero to generation, with strict model and setting boundaries', () => {
  assert.equal(novelAiCharges(0, { preciseReferences: 0, vibes: 1, newEncodings: 1 }).encoding, 2)
  assert.equal(evaluateNovelAiRequest(spec, { opus: true }).cost, 0)
  assert.equal(vibeKey(model, { ...vibe, strength: 0, source: { ...source, name: 'Renamed' } }, fingerprint), key)
  assert.notEqual(vibeKey(curated, vibe, fingerprint), key)
  assert.notEqual(vibeKey(model, vibe, 'another'), key)
  assert.notEqual(vibeKey(model, { ...vibe, extraction: 0.9 }, fingerprint), key)
  assert.notEqual(vibeKey(model, { ...vibe, source: { ...source, digest: 'a'.repeat(64) } }, fingerprint), key)
  assert.throws(() => checkedVibe('nai-diffusion-5-full', vibe))
  for (const change of [{ strength: 2 }, { extraction: NaN }, { extraction: -1 }]) {
    assert.throws(() => checkedVibe(model, { ...vibe, ...change }))
  }
  const ref = { role: 'character', strength: 1, fidelity: 1, source, data, digest: source.digest, width: 1024, height: 1536 }
  assert.match(evaluateNovelAiRequest({ ...spec, novelaiReference: ref }).reason, /cannot be combined/)
})

test('explicit encoding rechecks protection, stale inputs and duplicate tabs, never retries a failure', async t => {
  function replace(target, name, value) {
    const original = Object.getOwnPropertyDescriptor(target, name)
    t.after(() => original ? Object.defineProperty(target, name, original) : Reflect.deleteProperty(target, name))
    Object.defineProperty(target, name, { configurable: true, value })
  }
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: token })
  let held = false
  replace(navigator, 'locks', { async request(name, options, fn) {
    assert.equal(name, key)
    assert.equal(options.ifAvailable, true)
    if (held) return fn(null)
    held = true
    try { return await fn({ name }) } finally { held = false }
  } })
  replace(globalThis, 'window', new EventTarget())
  replace(globalThis, 'createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  replace(globalThis, 'document', { createElement: () => ({ getContext: () => ({ drawImage() {} }),
    toBlob: callback => callback(new Blob(['pixels'])) }) })
  let calls = 0
  let fail = true
  const encode = (current = true) => encodeVibe(db, undefined, model, draft, fingerprint, () => current, async (url, init) => {
    calls++
    assert.equal(url, 'https://image.novelai.net/ai/encode-vibe')
    assert.equal(init.method, 'POST')
    assert.deepEqual(JSON.parse(init.body), { image: btoa('pixels'), model, information_extracted: 1 })
    return fail ? new Response(null, { status: 503 }) : new Response(Uint8Array.of(1, 2), { status: 201, headers: { 'Content-Type': 'application/binary' } })
  })
  await assert.rejects(encode(), /protection/)
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  t.after(() => localStorage.removeItem(NOVELAI_ANLAS_PERMISSION))
  await assert.rejects(encode(false), /changed/)
  await assert.rejects(verifyVibeSource(db, undefined, { ...draft, data: new Blob(['changed']) }), /changed/)
  assert.equal(calls, 0)
  await assert.rejects(encode(), /503/)
  assert.equal(calls, 1)
  fail = false
  const results = await Promise.allSettled([encode(), encode()])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  await encode()
  assert.equal(calls, 2)
  assert.deepEqual(await vibeParameters(db, model, { ...vibe, strength: 0.25 }, fingerprint), {
    reference_image_multiple: ['AQI='], reference_strength_multiple: [0.25], normalize_reference_strength_multiple: false,
  })
  await db.table('meta').delete(key)
})

test('generation serializes encoded bytes only, preserves detached history and fails closed after eviction', async () => {
  const cacheKey = vibeKey(curated, vibe, fingerprint)
  await db.table('meta').put({ key: cacheKey, value: new Blob(['encoded']) })
  let posts = 0
  const generate = () => generateNovelAiImage({ ...spec, model: curated }, token, new AbortController().signal, async (_, init) => {
    if (init.method === 'GET') return Response.json({ active: true, tier: 3 })
    posts++
    const body = JSON.parse(init.body)
    assert.equal(body.model, curated)
    assert.deepEqual(body.parameters.reference_image_multiple, [btoa('encoded')])
    assert.equal(body.parameters.reference_information_extracted_multiple, undefined)
    assert.equal(body.parameters.image, undefined)
    assert.equal(body.parameters.negative_prompt, 'fog')
    assert.equal(body.parameters.seed, 17)
    return Response.json({ images: [{ image: 'AQI=' }] })
  })
  const { novelaiRecipe } = await generate()
  const asset = { ...spec, model: curated, kept: true, seed: 17, requestedSize: spec.size.value,
    novelaiRecipe: { ...novelaiRecipe, vibe: { ...vibe, data, token, encoding: 'private' } } }
  assert.deepEqual(checkedRecipe(asset).vibe, vibe)
  const restored = restoreRecipe(savedRecipe(asset), { favorites: [] })
  assert.equal(restored.novelaiVibe, undefined)
  assert.deepEqual(restored.recipe.vibe, vibe)
  await db.table('meta').delete(cacheKey)
  await assert.rejects(generate(), /Missing Vibe/)
  assert.equal(posts, 1)
})
