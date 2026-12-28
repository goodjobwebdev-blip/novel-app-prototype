import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { areaInputs, compositeArea } = await import('../src/features/images/area-pixels.ts')
const { captureSelection, compositeInpaint } = await import('../src/features/images/novelai-inpaint.ts')
const { referenceDigest } = await import('../src/features/images/novelai-fit.ts')
const { inpaintSignature, inpaintApproval } = await import('../src/features/images/novelai-pricing.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { documentedImageModels, imageFavorite, IMAGE_SETTINGS_KEY } = await import('../src/features/images/image-settings.ts')
const { imageConnectionFingerprint } = await import('../src/features/images/image-connection.ts')
const { generateProviderImage, prepareGeneratedImage } = await import('../src/features/images/image-providers.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const store = await import('../src/features/images/image-store.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { importBookArchiveBlob } = await import('../src/data/book-import.ts')
const { finishMediaReview } = await import('../src/features/images/media-review.ts')
const limit = 20 * 1024 * 1024
const key = 'SIMULATED_TOKEN'
const fingerprint = await imageConnectionFingerprint('novelai', key)
const size = { value: '1024x1024', width: 1024, height: 1024 }
const favorites = ['gpt-image-1', 'nai-diffusion-4-5-full'].map(id =>
  imageFavorite(documentedImageModels.find(item => item.id === id), []))

// Real JPEG decode, resampling and PNG encode. Only the DOM and network are simulated.
function browser(t) {
  t.after(() => {
    delete globalThis.createImageBitmap
    delete globalThis.document
    localStorage.removeItem(NOVELAI_ANLAS_PERMISSION)
  })
  globalThis.createImageBitmap = async blob => {
    const image = await loadImage(Buffer.from(await blob.arrayBuffer()))
    image.close = () => {}
    return image
  }
  globalThis.document = { createElement: () => createCanvas(1, 1) }
  const library = profiles.loadSettingsProfiles()
  const media = { favorites, defaultAlias: favorites[0].alias }
  localStorage.setItem(IMAGE_SETTINGS_KEY, JSON.stringify({ ...media, keys: { openai: key } }))
  profiles.saveSettingsProfile({ ...library.profiles.find(item => item.id === library.defaults.image), media })
  ai.saveAiSettings({ ...ai.initialAiSettings, provider: 'novelai', apiKey: key })
  localStorage.setItem(NOVELAI_ANLAS_PERMISSION, fingerprint)
}

function photo(width, height) {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  const pixels = ctx.createImageData(width, height)
  let state = 73
  for (let i = 0; i < pixels.data.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    pixels.data.set([state >>> 24, state >>> 16 & 255, state >>> 8 & 255, 255], i)
  }
  ctx.putImageData(pixels, 0, 0)
  return new Blob([canvas.toBuffer('image/jpeg', 94)], { type: 'image/jpeg' })
}

async function fixture(t, provider, side) {
  browser(t)
  const { book: { id: bookId } } = await book(t)
  const model = favorites.find(item => item.provider === provider)
  const data = photo(side, side)
  assert.ok(data.size < limit)
  const source = { data, mime: data.type, id: crypto.randomUUID(), name: 'Photo', width: side, height: side,
    gallery: { owner: bookId, createdAt: 21 } }
  const canvas = createCanvas(1024, 1024)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#00ff00'
  ctx.fillRect(0, 0, 1024, 1024)
  const result = new Blob([canvas.toBuffer('image/png')], { type: 'image/png' })
  await db.table('galleryImages').add({ id: source.id, bookId, image: data, width: side, height: side,
    prompt: 'Photo', thumbnail: result, kept: true, createdAt: 21 })
  const paint = createCanvas(side, side)
  paint.getContext('2d').fillRect(0, 0, 16, 16)
  const spec = { provider, model: model.id, modelAlias: model.alias, task: 'image-to-image', size, prompt: 'Paint green' }
  const origin = { bookId }
  if (provider === 'openai') {
    const { input, editMask } = await areaInputs(source, paint)
    Object.assign(spec, { sources: [input], editMask, quality: model.quality, moderation: model.moderation })
  } else {
    const mask = captureSelection(source, paint)
    Object.assign(spec, { sources: [source], novelaiSampling: { steps: 28, scale: 5 }, novelaiInpaint: {
      strength: 0.75, mask, maskDigest: await referenceDigest(mask), originalDigest: await referenceDigest(data),
    } })
    origin.novelAiReview = { fingerprint, allowed: true, inpaint: inpaintSignature(spec) }
  }
  let calls = 0
  const run = (prepare = prepareGeneratedImage) => runImageQueue(provider, {
    key: async () => key, generate: generateProviderImage, prepare,
    fetcher: async (_, init) => {
      calls++
      assert.equal(init.method, 'POST')
      const image = Buffer.from(await result.arrayBuffer()).toString('base64')
      return Response.json(provider === 'openai' ? { data: [{ b64_json: image }] } : { images: [{ image }] })
    },
  })
  return { source, bookId, spec, origin, run, result, calls: () => calls }
}

// Add a CRC-valid, private ancillary chunk immediately before IEND. This
// controls the exact final byte count without changing a single PNG sample.
function padPng(image, bytes) {
  const chunk = Buffer.alloc(bytes - image.size)
  chunk.writeUInt32BE(chunk.length - 12)
  chunk.write('arCp', 4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return new Blob([image.slice(0, -12), chunk, image.slice(-12)], { type: image.type })
}

async function comparePixels(source, edit) {
  const { width, height } = source
  const ctx = createCanvas(width, height).getContext('2d')
  ctx.drawImage(await createImageBitmap(source.data), 0, 0)
  ctx.fillStyle = '#00ff00'
  ctx.fillRect(0, 0, 16, 16)
  const expected = ctx.getImageData(0, 0, width, height).data
  const actual = await createImageBitmap(edit.image)
  assert.deepEqual([actual.width, actual.height, edit.width, edit.height], [width, height, width, height])
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(actual, 0, 0)
  const pixels = ctx.getImageData(0, 0, width, height).data
  assert.equal(pixels.findIndex((byte, i) => byte !== expected[i]), -1, 'all selected and unselected samples')
}

for (const provider of ['openai', 'novelai']) {
  test(provider + ' detects a detailed JPEG expanding past 20 MiB before submission', async t => {
    const { source, spec, origin, run, result, calls } = await fixture(t, provider, 3072)
    await assert.rejects(store.enqueueImageJob(spec, origin), /20 MiB/)
    await run()
    assert.equal(calls(), 0)
    assert.equal(await db.table('imageJobs').count(), 0)

    // Dispatch also protects jobs approved on older clients.
    const frozen = { ...spec, imageSeed: 0, localConnectionFingerprint: fingerprint, localAnlasAuthorization: true }
    if (provider === 'novelai') frozen.localReferenceApproval = await inpaintApproval(frozen)
    let sent = 0
    await assert.rejects(generateProviderImage(frozen, key, new AbortController().signal, async () => {},
      async () => { sent++; throw new Error('unexpected POST') }), /20 MiB/)
    assert.equal(sent, 0)

    // The size check must never throw away an already returned edit.
    const composite = provider === 'openai' ? await compositeArea(spec.sources[0], spec.editMask, result)
      : await compositeInpaint(spec, result)
    assert.ok(composite.size > limit, 'real oversized PNG without padding')
    assert.equal(await referenceDigest((await store.getGalleryImage(source.id)).image), await referenceDigest(source.data))
  })

  for (const bytes of [limit - 1, limit, limit + 1]) {
    test(provider + ' final PNG at ' + bytes + ' bytes, one generation', async t => {
      const { source, bookId, spec, origin, run, calls } = await fixture(t, provider, 192)
      const job = await store.enqueueImageJob(spec, origin)
      await run(async (output, ...args) => {
        // Both real compositors have run. Vary only the encoded length at
        // the queue's output preparation boundary, never the network cap.
        output.image = padPng(output.image, bytes)
        return prepareGeneratedImage(output, ...args)
      })
      const done = await store.getImageJob(job.id)
      assert.equal(done.status, 'completed', done.error)
      assert.equal(calls(), 1)
      const edit = await store.getGalleryImage(done.assetId)
      assert.equal(edit.image.size, bytes)
      assert.deepEqual(edit.lineage, { action: 'area', parent: source.id, root: source.id })
      const hash = await referenceDigest(edit.image)
      if (bytes > limit) {
        await assert.rejects(store.decideImageJob(job.id, true), /20 MiB/)
        await assert.rejects(finishMediaReview([{ jobId: job.id, assetId: edit.id, action: 'keep' }]), /20 MiB/)
        await assert.rejects(store.retryImageJob(job.id), /cannot be retried/)
        await run()
        const local = await store.getGalleryImage(edit.id)
        assert.equal(local.kept, false)
        assert.equal(await referenceDigest(local.image), hash)
        await comparePixels(source, local)
        assert.equal((await store.getImageJob(job.id)).decision, undefined)
        assert.deepEqual((await p.readBookArchive(bookId)).galleryImages.map(row => row.id), [source.id])
        await store.decideImageJob(job.id, false)
        assert.ok(!await store.getGalleryImage(edit.id))
        assert.equal(await referenceDigest((await store.getGalleryImage(source.id)).image), await referenceDigest(source.data))
      } else {
        if (bytes === limit) await store.decideImageJob(job.id, true)
        else await finishMediaReview([{ jobId: job.id, assetId: edit.id, action: 'keep' }])
        const backup = encodeBookArchive(await p.readBookArchive(bookId))
        await p.deleteEntityTree(bookId)
        await db.table('galleryImages').clear()
        assert.equal((await p.listBooks()).length, 0)
        assert.equal(await db.table('imageJobs').count(), 0)
        const copyId = await importBookArchiveBlob(backup)
        t.after(() => p.deleteEntityTree(copyId))
        const { galleryImages, imageJobs } = await p.readBookArchive(copyId)
        assert.equal(galleryImages.length, 2)
        const original = galleryImages.find(row => row.prompt === 'Photo')
        const restored = galleryImages.find(row => row.prompt === spec.prompt)
        assert.notEqual(original.id, source.id)
        assert.equal(await referenceDigest(original.image), await referenceDigest(source.data))
        assert.equal(await referenceDigest(restored.image), hash)
        assert.deepEqual(restored.lineage, { action: 'area', parent: original.id, root: original.id })
        assert.equal(imageJobs[0].assetId, restored.id)
        if (provider === 'novelai') assert.equal(restored.novelaiRecipe.inpaint.source.id, original.id)
        await comparePixels(source, restored)
        await run()
      }
      assert.equal(calls(), 1)
    })
  }
}

test('legacy oversized artwork stays intact, blocks export and cannot bypass the reader', async t => {
  const { book: { id: bookId } } = await book(t)
  const thumbnail = new Blob([createCanvas(1, 1).toBuffer('image/png')], { type: 'image/png' })
  const image = padPng(thumbnail, limit + 1)
  const gallery = db.table('galleryImages')
  const id = 'legacy-edit'
  await gallery.add({ id, bookId, image, thumbnail, prompt: 'Cliffs', kept: true, createdAt: 21, width: 1, height: 1 })
  const snapshot = await p.readBookArchive(bookId)
  assert.throws(() => encodeBookArchive(snapshot), /20 MiB.*Gallery/)
  assert.equal(await referenceDigest((await gallery.get(id)).image), await referenceDigest(image))

  // Build the bytes an earlier writer would have emitted, independently
  // of the export check. Keep all manifest sizes and file offsets truthful.
  const [asset] = snapshot.galleryImages
  const valid = encodeBookArchive({ ...snapshot, galleryImages: [{ ...asset, image: thumbnail }] })
  const header = new DataView(await valid.slice(0, 12).arrayBuffer())
  const manifest = JSON.parse(await valid.slice(12, 12 + header.getUint32(8)).text())
  manifest.galleryImages[0].imageSize = image.size
  const metadata = new TextEncoder().encode(JSON.stringify(manifest))
  header.setUint32(8, metadata.length)
  const legacy = new Blob([header, metadata, image, thumbnail])
  await assert.rejects(decodeBookArchive(legacy), /20 MiB/)
  await assert.rejects(importBookArchiveBlob(legacy), /20 MiB/)
  assert.equal((await p.listBooks()).length, 1)
  assert.equal((await gallery.get(id)).image.size, image.size)
})
