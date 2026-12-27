import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { decode, encode } from 'fast-png'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { captureSelection, compositeInpaint, fitSelection, prepareInpaint } = await import('../src/features/images/novelai-inpaint.ts')
const { baseLayout, referenceDigest } = await import('../src/features/images/novelai-fit.ts')
const { evaluateNovelAiRequest, inpaintSignature, inpaintApproval, novelAiBlocked } = await import('../src/features/images/novelai-pricing.ts')
const { novelAiImageModels, generateNovelAiImage } = await import('../src/features/images/novelai-image.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { imageFavorite } = await import('../src/features/images/image-settings.ts')
const { imageConnectionFingerprint } = await import('../src/features/images/image-connection.ts')
const { generateProviderImage } = await import('../src/features/images/image-providers.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const { checkedRecipe } = await import('../src/features/images/novelai-recipe.ts')
const store = await import('../src/features/images/image-store.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { encodeBookArchive } = await import('../src/data/book-archive.ts')
const { importBookArchiveBlob } = await import('../src/data/book-import.ts')
const models = novelAiImageModels.map(item => imageFavorite(item, []))
const token = 'SIMULATED_TOKEN'
const fingerprint = await imageConnectionFingerprint('novelai', token)
const size = { value: '1024x1024', width: 1024, height: 1024 }
const png = (width, height, data, channels = 4) => new Blob([encode({ width, height, data, channels })], { type: 'image/png' })
const b64 = async blob => Buffer.from(await blob.arrayBuffer()).toString('base64')
const pixels = async blob => decode(await blob.arrayBuffer()).data

async function fixture(width = 7, height = 4, selected = [2], owner) {
  const original = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? [0, 7, 129, 255][(i >> 2) % 4] : i % 139)
  const data = png(width, height, original)
  const coverage = new Uint8Array(width * height)
  for (const i of selected) coverage[i] = 255
  const mask = png(width, height, coverage, 1)
  const source = { data, width, height, mime: data.type, name: 'Lake', id: crypto.randomUUID(), gallery: { owner, createdAt: 21 } }
  return { provider: 'novelai', model: models[0].id, modelAlias: models[0].alias, task: 'image-to-image',
    sources: [source], size, imageSeed: 0, prompt: 'crescent moon', novelaiNegativePrompt: 'clouds',
    novelaiSampling: { steps: 28, scale: 5 }, novelaiInpaint: { mask, strength: 0.75,
      maskDigest: await referenceDigest(mask), originalDigest: await referenceDigest(data) } }
}

test('brush alpha becomes opaque grayscale, white to redraw, with no paint in the padding', async () => {
  const frame = { width: 3, height: 1 }
  const canvas = { ...frame, getContext: () => ({ getImageData: () => ({
    data: [34, 190, 255, 127, 0, 0, 0, 128, 255, 255, 255, 255],
  }) }) }
  const mask = await pixels(captureSelection(frame, canvas))
  assert.deepEqual([...mask], [0, 255, 255])
  const fitted = fitSelection(mask, frame, baseLayout(3, 1, 6, 5))
  assert.deepEqual([...fitted], [0,0,0,0,0,0, 0,0,255,255,255,255, 0,0,255,255,255,255, 0,0,0,0,0,0, 0,0,0,0,0,0])
  assert.throws(() => captureSelection(frame, { ...canvas, width: 1 }), /dimensions/)
  assert.throws(() => fitSelection(new Uint8Array([255, 0, 0]), frame, baseLayout(3, 1, 1, 1)), /empty/)
})

test('undo centered fit before restoring exact RGBA, including hidden RGB and single-pixel edge marks', async () => {
  // Entire provider canvas differs. Color encodes both coordinates, including
  // padding, so stretching instead of cropping also fails inside the selection.
  const generated = new Uint8Array(1024 * 1024 * 4)
  for (let i = 0; i < 1024 * 1024; i++) {
    generated[4*i] = (i % 1024) >> 2
    generated[4*i+1] = i >> 12
    generated[4*i+2] = 222
    generated[4*i+3] = 255
  }
  const response = png(1024, 1024, generated)
  for (const [w, h, drawW, drawH, left, top] of [
    [5, 11, 465, 1024, 279, 0], [11, 5, 1024, 465, 0, 279], [7, 7, 1024, 1024, 0, 0],
    [301, 3, 1024, 10, 0, 507], [2, 513, 3, 1024, 510, 0], [2048, 16, 1024, 8, 0, 508],
  ]) {
    const marked = new Set([0, w - 1, (h - 1) * w, w*h - 1, w + Math.floor(0.75 * w)])
    const spec = await fixture(w, h, marked)
    const output = decode(await (await compositeInpaint(spec, response)).arrayBuffer())
    const expected = await pixels(spec.sources[0].data)
    assert.deepEqual([output.width, output.height], [w, h])
    for (const i of marked) {
      const x = left + Math.floor(((i % w) + 0.5) * drawW / w)
      const y = top + Math.floor((Math.floor(i / w) + 0.5) * drawH / h)
      expected.set([x >> 2, y >> 2, 222, 255], i * 4)
    }
    assert.equal(Buffer.compare(output.data, expected), 0, 'Every RGBA byte must match at ' + w + 'x' + h)
  }
  const spec = await fixture()
  await assert.rejects(compositeInpaint(spec, spec.sources[0].data), /dimensions/)
})

test('indexed transparency and 16-bit PNGs preserve hidden colors without canvas quantization', async () => {
  const result = png(1024, 1024, new Uint8Array(1024 * 1024 * 4).fill(200))
  const spec = await fixture(2, 1, [1])
  for (const [encoding, expected] of [
    [{ channels: 1, data: new Uint8Array([0, 1]), palette: [[171, 77, 19, 0], [0, 0, 0, 255]] },
      [171, 77, 19, 0, 200, 200, 200, 200]],
    [{ channels: 2, depth: 16, data: new Uint16Array([65401, 71, 0, 0]) },
      [65401, 65401, 65401, 71, 51400, 51400, 51400, 51400]],
  ]) {
    spec.sources[0].data = new Blob([encode({ width: 2, height: 1, ...encoding })], { type: 'image/png' })
    spec.novelaiInpaint.originalDigest = await referenceDigest(spec.sources[0].data)
    assert.deepEqual([...await pixels(await compositeInpaint(spec, result))], expected)
  }
})

// Only the browser's EXIF-aware decode and source resampling need a stand-in.
// The mask PNG codec, transform, approval, transport and compositing are real.
function renderer(t, width = 7, height = 4) {
  const calls = []
  const prior = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap }
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  globalThis.createImageBitmap = async (_blob, opts) => {
    assert.equal(opts.imageOrientation, 'from-image')
    return { width, height, close() { calls.push('close') } }
  }
  globalThis.document = { createElement: () => ({
    getContext: () => ({ fillRect(...args) { calls.push([this.fillStyle, ...args]) }, drawImage(_, ...args) { calls.push(args) } }),
    toBlob(cb) { cb(png(this.width, this.height, new Uint8Array(this.width * this.height * 4))) },
  }) }
  return calls
}

test('oriented dimensions drive both source and off-center mask transforms', async t => {
  const calls = renderer(t, 4, 7)
  const spec = await fixture(4, 7, [3])
  spec.sources[0].data = (await fixture(7, 4)).sources[0].data
  spec.novelaiInpaint.originalDigest = await referenceDigest(spec.sources[0].data)
  const { mask } = await prepareInpaint(spec)
  assert.deepEqual(calls, [['#000', 0, 0, 1024, 1024], [219, 0, 585, 1024], 'close'])
  const data = await pixels(mask)
  assert.deepEqual([data[218], data[219], data[803], data[804], data[147*1024+803]], [0, 0, 255, 0, 0])
  await assert.rejects(prepareInpaint(await fixture(7, 4)), /oriented/)
})

test('three native siblings use infill, nested conditioning, model pricing and one resolved seed', async t => {
  renderer(t)
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  t.after(() => localStorage.removeItem(NOVELAI_ANLAS_PERMISSION))
  for (const model of models.slice(0, 3)) {
    const spec = { ...await fixture(), model: model.id, modelAlias: model.alias, localAnlasAuthorization: true, localConnectionFingerprint: fingerprint }
    const v5 = model.id === 'nai-diffusion-5-full'
    for (const strength of [0.01, 0.75, 1]) {
      spec.novelaiInpaint.strength = strength
      const estimate = evaluateNovelAiRequest(spec, { opus: true, usage: { percent: 100, extra: 0, exhausted: false } })
      assert.equal(estimate.cost, Math.max(2, Math.ceil((v5 ? 30 : 20) * strength)))
      assert.equal(novelAiBlocked(estimate, false), true)
    }
    let calls = 0
    const send = () => generateNovelAiImage(spec, token, new AbortController().signal, async (_, init) => {
      calls++
      const body = JSON.parse(init.body), params = body.parameters
      assert.deepEqual([body.action, body.model, body.input], ['infill', model.id + '-inpainting', spec.prompt])
      assert.deepEqual([params.request_type, params.add_original_image, params.params_version, params.n_samples], ['NativeInfillingRequest', true, 4, 1])
      assert.deepEqual(params.img2img, { strength: 1, noise: 0, color_correct: true, extra_noise_seed: 0 })
      assert.equal(params.legacy_uc, v5 ? false : undefined)
      assert.equal(params.seed, 0)
      assert.deepEqual([params.steps, params.scale, params.sampler, params.noise_schedule], [28, 5, 'k_euler_ancestral', 'karras'])
      assert.equal(params.v4_prompt.caption.base_caption, spec.prompt)
      assert.equal(params.v4_negative_prompt.caption.base_caption, 'clouds')
      assert.equal(params.negative_prompt, 'clouds')
      for (const field of ['strength', 'noise', 'extra_noise_seed', 'color_correct']) assert.equal(field in params, false)
      for (const field of ['image', 'mask']) {
        assert.match(params[field], /^iVBOR/)
        const decoded = decode(Buffer.from(params[field], 'base64'))
        assert.deepEqual([decoded.width, decoded.height], [1024, 1024])
        if (field === 'mask') assert.deepEqual([decoded.channels, decoded.data[0], decoded.data[220*1024+350]], [1, 0, 255])
      }
      return Response.json({ images: [{ image: 'mock', seed: 42 }] })
    })
    await assert.rejects(send(), /approve/)
    spec.localReferenceApproval = await inpaintApproval(spec)
    const output = await send()
    assert.equal(calls, 1)
    assert.equal(output.seed, 42)
    assert.equal(output.novelaiRecipe.submittedSeed, 0)
    assert.equal(output.novelaiRecipe.inpaint.model, model.id + '-inpainting')
    spec.novelaiInpaint.strength = 0.5
    await assert.rejects(send(), /approve/)
    assert.equal(calls, 1)
  }
})

test('reject invalid masks, V5 Curated and mixed modes before any request', async () => {
  const spec = await fixture()
  for (const patch of [
    { model: 'nai-diffusion-5-curated' }, { task: 'text-to-image' }, { editMask: spec.novelaiInpaint.mask },
    { novelaiReference: {} }, { novelaiVibe: {} }, { novelaiBase: {} }, { sources: [] }, { sources: [...spec.sources, ...spec.sources] },
    ...[0, 1.01, NaN].map(strength => ({ novelaiInpaint: { ...spec.novelaiInpaint, strength } })),
  ]) assert.equal(evaluateNovelAiRequest({ ...spec, ...patch }).kind, 'unsupported')
  for (const mask of [png(7, 4, new Uint8Array(28), 1), png(7, 4, new Uint8Array(28).fill(128), 1),
    png(4, 7, new Uint8Array(28).fill(255), 1), spec.sources[0].data, new Blob(['invalid'], { type: 'image/png' })]) {
    await assert.rejects(prepareInpaint({ ...spec, novelaiInpaint: { ...spec.novelaiInpaint, mask, maskDigest: await referenceDigest(mask) } }))
  }
  await assert.rejects(prepareInpaint({ ...spec, novelaiInpaint: { ...spec.novelaiInpaint, mask: spec.sources[0].data } }), /changed/)
})

async function queueFixture(t) {
  renderer(t)
  const library = profiles.loadSettingsProfiles()
  profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image),
    media: { favorites: models, defaultAlias: models[0].alias } })
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: token })
  const { book: { id } } = await book(t)
  t.after(() => localStorage.removeItem(NOVELAI_ANLAS_PERMISSION))
  const spec = await fixture(7, 4, [2], id)
  const [source] = spec.sources
  const gallery = db.table('galleryImages'), jobs = db.table('imageJobs')
  await gallery.put({ id: source.id, kept: true, bookId: id, prompt: 'Lake', createdAt: 21,
    width: 7, height: 4, image: source.data, thumbnail: source.data })
  const review = input => ({ bookId: id, novelAiReview: { fingerprint, allowed: true, inpaint: inpaintSignature(input) } })
  const posts = []
  const run = (fail = false) => runImageQueue('novelai', {
    key: async () => token, generate: generateProviderImage,
    prepare: async output => ({ ...output, thumbnail: output.image, width: 7, height: 4 }),
    fetcher: async (_url, init) => {
      posts.push(JSON.parse(init.body))
      if (fail) return new Response('', { status: 503 })
      const result = png(1024, 1024, new Uint8Array(1024*1024*4).fill(230))
      return Response.json({ images: [{ image: await b64(result) }] })
    },
  })
  return { spec, source, review, gallery, jobs, run, posts, id }
}

test('approval binds the exact inputs and cost, with fresh permission and source checks before POST', async t => {
  const { spec, review, gallery, jobs, run, posts, source } = await queueFixture(t)
  await assert.rejects(store.enqueueImageJob(spec), /protection/)
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  await assert.rejects(store.enqueueImageJob(spec), /Approve/)
  const other = await fixture(7, 4, [3])
  for (const patch of [
    { imageSeed: 8 }, { prompt: 'noon' }, { novelaiNegativePrompt: 'rain' }, { novelaiSampling: { steps: 30, scale: 5 } },
    { model: models[2].id, modelAlias: models[2].alias }, { size: models[0].sizes[1] },
    { sources: other.sources }, { novelaiInpaint: other.novelaiInpaint },
    { novelaiInpaint: { ...spec.novelaiInpaint, strength: 0.74 } },
  ]) await assert.rejects(store.enqueueImageJob({ ...spec, ...patch }, review(spec)), /Approve/)
  for (const change of ['permission', 'mask', 'gallery']) {
    const input = { ...spec, prompt: change }
    const job = await store.enqueueImageJob(input, review(input))
    if (change === 'permission') localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
    if (change === 'mask') await jobs.update(job.id, { novelaiInpaint: { ...input.novelaiInpaint, mask: other.novelaiInpaint.mask } })
    if (change === 'gallery') await gallery.update(source.id, { image: other.novelaiInpaint.mask })
    await run()
    assert.equal(posts.length, 0)
    assert.equal((await jobs.get(job.id)).novelAiSubmitted, false)
    localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  }
  await assert.rejects(store.enqueueImageJob(spec, review(spec)), /changed/)
  await gallery.delete(source.id)
  await assert.rejects(store.enqueueImageJob(spec, review(spec)), /unavailable/)
})

test('duplicate suppression, explicit retry after 503, Keep, portable recipe and remapped parent', async t => {
  const { spec, source, review, gallery, jobs, run, posts, id } = await queueFixture(t)
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
  delete spec.imageSeed
  const enqueue = () => store.enqueueImageJob(spec, review(spec))
  const approvals = await Promise.allSettled([enqueue(), enqueue()])
  const queued = approvals.filter(r => r.status === 'fulfilled')
  assert.equal(queued.length, 1)
  await run(true)
  await store.recoverImageJobs('novelai')
  await run()
  assert.equal(posts.length, 1)
  const failed = await jobs.get(queued[0].value.id)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.novelAiSubmitted, true)
  await assert.rejects(store.retryImageJob(failed.id), /confirm/)
  await assert.rejects(store.retryImageJob(failed.id, { job: failed, allowed: true }), /Approve/)
  const retry = () => store.retryImageJob(failed.id, { job: failed, allowed: true, inpaint: inpaintSignature(failed) })
  const attempts = await Promise.allSettled([retry(), retry()])
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1)
  await run()
  assert.equal(posts.length, 2)
  assert.equal(JSON.stringify(posts[1]) === JSON.stringify(posts[0]), true)
  const done = await jobs.get((await jobs.get(failed.id)).novelAiRetryId)
  assert.equal(done.status, 'completed')
  assert.equal(done.novelaiInpaint, undefined)
  assert.equal(done.sources, undefined)
  await store.decideImageJob(done.id, true)
  const asset = await gallery.get(done.assetId)
  assert.deepEqual(asset.lineage, { action: 'area', parent: source.id, root: source.id })
  assert.equal(await referenceDigest((await gallery.get(source.id)).image), spec.novelaiInpaint.originalDigest)
  assert.equal(asset.novelaiRecipe.inpaint.extraNoiseSeed, failed.imageSeed)
  assert.equal(asset.novelaiRecipe.inpaint.source.id, source.id)
  assert.throws(() => checkedRecipe({ ...asset, model: 'nai-diffusion-5-curated' }))
  const snapshot = await p.readBookArchive(id)
  snapshot.galleryImages.find(row => row.id === asset.id).novelaiRecipe.inpaint.mask = 'UNSAFE_BYTES'
  const archive = encodeBookArchive(snapshot)
  assert.doesNotMatch(await archive.text(), /UNSAFE_BYTES|SIMULATED_TOKEN|maskDigest|novelaiInpaint|localReferenceApproval|localConnectionFingerprint|localAnlasAuthorization/)
  const copyId = await importBookArchiveBlob(archive)
  t.after(() => p.deleteEntityTree(copyId))
  const copied = await p.readBookArchive(copyId)
  const result = copied.galleryImages.find(row => row.novelaiRecipe)
  assert.equal(result.novelaiRecipe.inpaint.source.id, result.lineage.parent)
  assert.notEqual(result.lineage.parent, source.id)
  assert.equal(result.novelaiRecipe.inpaint.source.bookId, copyId)
  assert.equal(copied.imageJobs[0].novelaiInpaint, undefined)
})
