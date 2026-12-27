import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { referencePng } from './novelai-png.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { baseApproval, prepareBase } = await import('../src/features/images/novelai-base.ts')
const { baseLayout, inspectStill, referenceDigest } = await import('../src/features/images/novelai-fit.ts')
const { generateNovelAiImage, novelAiImageModels } = await import('../src/features/images/novelai-image.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { evaluateNovelAiRequest, novelAiBlocked } = await import('../src/features/images/novelai-pricing.ts')
const { composeSpec, presentation } = await import('../src/features/images/art-direction.ts')
const { changeInputs, withModel } = await import('../src/features/images/media-composer.ts')
const { imageFavorite, documentedImageModels } = await import('../src/features/images/image-settings.ts')
const { savedRecipe, restoreRecipe, checkedRecipe } = await import('../src/features/images/novelai-recipe.ts')
const { saveMediaWorkspaceDraft, loadMediaWorkspaceDraft } = await import('../src/features/images/media-draft-storage.ts')
const { encodeBookArchive } = await import('../src/data/book-archive.ts')
const { importBookArchiveBlob } = await import('../src/data/book-import.ts')

const original = referencePng(160, 80)
const data = referencePng(1024, 1024)
const originalDigest = await referenceDigest(original)
const digest = await referenceDigest(data)
const source = { id: 'upload:boat', name: 'Boat', data: original, mime: 'image/png', width: 160, height: 80 }
const prepared = { image: { ...source, data, width: 1024, height: 1024 }, digest, originalDigest }
const openai = imageFavorite(documentedImageModels.find(row => row.provider === 'openai'), [])
const settings = { favorites: [...novelAiImageModels.map(model => imageFavorite(model, [])), openai] }
const draft = { alias: settings.favorites[0].alias, size: '1024x1024', prompt: 'Harbor', task: 'text-to-image',
  seedOverride: 0, novelaiNegativePrompt: 'watermark', novelaiSampling: { steps: 28, scale: 5.2 },
  novelaiVariation: { strength: 0.5, noise: 0.12 },
  novelaiCharacters: { custom: true, cards: [{ id: 'one', positive: 'sailor', negative: 'hat', center: { x: 0.3, y: 0.5 } }] } }
const attached = changeInputs(draft, settings, 'image', [source])
const compose = input => composeSpec(input, settings, [], 'Ink', 1, [], prepared)
const spec = compose(attached)
const send = (job, fetcher) => generateNovelAiImage(job, 'MOCK', new AbortController().signal, fetcher)

test('fit the oriented source directly to the chosen output canvas with black padding', async t => {
  assert.deepEqual(baseLayout(160, 80, 832, 1216), { width: 832, height: 1216, drawWidth: 832, drawHeight: 416, pad: true, x: 0, y: 400 })
  assert.throws(() => baseLayout(10000, 5000, 1024, 1024), /megapixels/)
  // Simulate oversized dimensions without allocating a 50 MP raster.
  const oversized = new DataView(await original.arrayBuffer())
  oversized.setUint32(16, 10000)
  oversized.setUint32(20, 5000)
  await assert.rejects(inspectStill(new Blob([oversized], { type: 'image/png' })), /megapixels/)
  const calls = []
  const globals = { createImageBitmap: globalThis.createImageBitmap, document: globalThis.document }
  t.after(() => {
    for (const [name, value] of Object.entries(globals)) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
  })
  globalThis.createImageBitmap = async (_, opts) => {
    assert.equal(opts.imageOrientation, 'from-image')
    return { width: 80, height: 160, close() { calls.push('close') } }
  }
  globalThis.document = { createElement: () => ({
    getContext: () => ({
      fillRect(...args) { calls.push([this.fillStyle, ...args]) },
      drawImage(_, ...args) { calls.push(args) },
    }),
    toBlob(callback, type) { assert.equal(type, 'image/png'); callback(data) },
  }) }
  const result = await prepareBase(spec.model, draft.size, source, original)
  assert.deepEqual(calls, [['#000', 0, 0, 1024, 1024], [256, 0, 512, 1024], 'close'])
  assert.equal(result.digest, digest)
  assert.equal(result.originalDigest, originalDigest)
  await assert.rejects(prepareBase(spec.model, '512x512', source, original), /size/)
})

test('one paid base on each exact model, flat request fields, preserved captions and no Opus discount', async t => {
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, 'connection')
  t.after(() => localStorage.removeItem(NOVELAI_ANLAS_PERMISSION))
  for (const model of novelAiImageModels) {
    const input = { ...spec, model: model.id, localAnlasAuthorization: true, localConnectionFingerprint: 'connection' }
    const v5 = model.id.includes('-5-') && !model.id.includes('-4-5-')
    for (const strength of [0.01, 0.5, 0.99]) {
      const request = { ...input, novelaiBase: { ...input.novelaiBase, strength } }
      for (const account of [undefined, { opus: false }, { opus: true, usage: { percent: 100, exhausted: false, extra: 0 } }]) {
        const price = evaluateNovelAiRequest(request, account)
        assert.equal(price.kind, 'estimated-paid')
        assert.equal(price.cost, Math.max(2, Math.ceil((v5 ? 30 : 20) * strength)))
        assert.equal(novelAiBlocked(price, false), true)
      }
    }
    await assert.rejects(send(input, () => assert.fail('unapproved')), /approve/)
    let count = 0
    const result = await send({ ...input, localReferenceApproval: await baseApproval(input) }, async (url, init) => {
      count++
      assert.equal(url, 'https://image.novelai.net/ai/generate-image')
      const body = JSON.parse(init.body)
      const params = body.parameters
      assert.equal(body.action, 'img2img')
      assert.equal(body.model, model.id)
      assert.equal(body.input, 'Harbor\n\nArt direction — Ink')
      assert.equal(params.image, Buffer.from(await data.arrayBuffer()).toString('base64'))
      assert.deepEqual([params.width, params.height, params.n_samples, params.params_version], [1024, 1024, 1, 4])
      assert.deepEqual([params.strength, params.noise, params.seed, params.extra_noise_seed], [0.5, 0.12, 0, 0])
      assert.deepEqual([params.color_correct, params.add_original_image, params.legacy_uc], [true, true, v5 ? false : undefined])
      assert.deepEqual([params.steps, params.scale, params.negative_prompt], [28, 5.2, 'watermark'])
      assert.equal(params.v4_prompt.caption.char_captions[0].char_caption, 'sailor')
      assert.deepEqual(params.v4_prompt.caption.char_captions[0].centers, [{ x: 0.3, y: 0.5 }])
      assert.equal(params.v4_negative_prompt.caption.char_captions[0].char_caption, 'hat')
      assert.equal(params.img2img, undefined)
      assert.equal(params.mask, undefined)
      return Response.json({ images: [{ image: 'mock' }] })
    })
    assert.equal(count, 1)
    assert.equal(result.novelaiRecipe.base.source.digest, originalDigest)
    assert.equal(result.novelaiRecipe.base.extraNoiseSeed, 0)
  }
})

test('reject invalid controls, task substitution, mixed modes, missing or multiple inputs before fetch', async () => {
  for (const patch of [
    ...[0, 1, NaN, -0.1].map(strength => ({ novelaiBase: { ...spec.novelaiBase, strength } })),
    ...[-0.01, 1, Infinity, '0'].map(noise => ({ novelaiBase: { ...spec.novelaiBase, noise } })),
    { novelaiVibe: {} }, { novelaiReference: {} }, { sources: [] }, { sources: [source] },
    { sources: [prepared.image, prepared.image] }, { task: 'text-to-image' }, { task: undefined },
    { baseSourceCount: 0 }, { editMask: data }, { novelaiBase: undefined },
  ]) {
    const invalid = { ...spec, ...patch }
    assert.equal(evaluateNovelAiRequest(invalid).kind, 'unsupported')
    await assert.rejects(send(invalid, () => assert.fail('no network')))
  }
  assert.match(presentation({ ...attached, novelaiVibe: {} }, settings, []).problem, /Remove/)
  assert.throws(() => composeSpec(attached, settings, [], 'Ink', 0, [], prepared), /Book style pictures/)
  const other = compose(withModel(attached, openai))
  assert.equal(other.task, 'image-to-image')
  assert.equal(other.provider, 'openai')
  assert.equal(other.novelaiBase, undefined)
  assert.equal(await referenceDigest(other.sources[0].data), originalDigest)
  const text = composeSpec(changeInputs(attached, settings, 'image', []), settings, [], 'Ink', 0)
  assert.equal(text.task, 'text-to-image')
  assert.equal(text.novelaiBase, undefined)
  assert.equal(text.imageSeed, 0)
  assert.deepEqual(text.novelaiSampling, draft.novelaiSampling)
})

test('draft retains original, portable recipe keeps lineage and controls but restores detached', async t => {
  const { book: { id } } = await book(t)
  await saveMediaWorkspaceDraft({ draft: attached, gallery: {} }, id)
  const loaded = (await loadMediaWorkspaceDraft(id)).draft
  assert.equal(await referenceDigest(loaded.sources[0].data), originalDigest)
  assert.deepEqual(loaded.novelaiVariation, draft.novelaiVariation)
  const parent = { id: crypto.randomUUID(), bookId: id, createdAt: 10, kept: true, image: original, thumbnail: original, prompt: 'Boat', width: 160, height: 80 }
  const base = { ...draft.novelaiVariation, extraNoiseSeed: 0, data: 'UNSAFE_BYTES', source: {
    id: parent.id, name: 'Boat', digest: originalDigest, kind: 'gallery', revision: 10, bookId: id } }
  const asset = { ...parent, id: crypto.randomUUID(), createdAt: 11, provider: 'novelai', model: spec.model, task: spec.task,
    prompt: spec.prompt, seed: 0, requestedSize: draft.size, lineage: { action: 'variation', parent: parent.id, root: parent.id },
    novelaiRecipe: { submittedSeed: 0, seedReturned: false, sampling: spec.novelaiSampling, negative: spec.novelaiNegativePrompt,
      sampler: 'k_euler_ancestral', noiseSchedule: 'karras', characters: spec.novelaiCharacters, base } }
  assert.throws(() => checkedRecipe({ ...asset, task: 'text-to-image' }))
  await db.table('galleryImages').bulkPut([parent, asset])
  await db.table('imageJobs').add({ ...spec, id: crypto.randomUUID(), status: 'completed', decision: 'kept',
    bookId: id, assetId: asset.id, createdAt: 10, localReferenceApproval: 'UNSAFE_APPROVAL', localAnlasAuthorization: true })
  const archive = encodeBookArchive(await p.readBookArchive(id))
  assert.doesNotMatch(await archive.text(), /UNSAFE_BYTES|localReferenceApproval|localAnlasAuthorization/)
  const copyId = await importBookArchiveBlob(archive)
  t.after(() => p.deleteEntityTree(copyId))
  const imported = await p.readBookArchive(copyId)
  assert.equal(imported.imageJobs[0].task, 'image-to-image')
  assert.equal(imported.imageJobs[0].sources, undefined)
  assert.equal(imported.imageJobs[0].novelaiBase, undefined)
  const copy = imported.galleryImages
  const kept = copy.find(item => item.novelaiRecipe)
  const recipe = savedRecipe(kept)
  assert.equal(recipe.base.source.id, copy.find(item => !item.novelaiRecipe).id)
  assert.equal(recipe.base.source.id, kept.lineage.parent)
  assert.equal(recipe.base.source.bookId, copyId)
  const restored = restoreRecipe(recipe, settings, kept.id)
  assert.equal(restored.task, 'image-to-image')
  assert.deepEqual(restored.sources, [])
  assert.deepEqual(restored.novelaiVariation, draft.novelaiVariation)
  assert.equal(restored.seedOverride, 0)
  assert.equal(restored.derive.parent, kept.id)
  assert.throws(() => composeSpec(restored, settings, [], undefined, 0), /base image/)
})
