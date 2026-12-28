import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { areaInputs } = await import('../src/features/images/area-pixels.ts')
const { captureSelection } = await import('../src/features/images/novelai-inpaint.ts')
const { referenceDigest } = await import('../src/features/images/novelai-fit.ts')
const { inpaintSignature } = await import('../src/features/images/novelai-pricing.ts')
const { NOVELAI_ANLAS_PERMISSION } = await import('../src/features/images/novelai-usage.ts')
const { documentedImageModels, imageFavorite, IMAGE_SETTINGS_KEY } = await import('../src/features/images/image-settings.ts')
const { imageConnectionFingerprint } = await import('../src/features/images/image-connection.ts')
const { generateProviderImage, prepareGeneratedImage } = await import('../src/features/images/image-providers.ts')
const { runImageQueue } = await import('../src/features/images/image-queue.ts')
const store = await import('../src/features/images/image-store.ts')
const ai = await import('../src/shared/ai/ai-settings.ts')
const profiles = await import('../src/features/settings/settings-profiles.ts')
const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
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
  const result = canvas.toBuffer('image/png')
  await db.table('galleryImages').add({ id: source.id, bookId, image: data, width: side, height: side,
    prompt: 'Photo', thumbnail: new Blob([result], { type: 'image/png' }), kept: true, createdAt: 21 })
  const paint = createCanvas(side, side)
  paint.getContext('2d').fillRect(0, 0, 16, 16)
  const spec = { provider, model: model.id, modelAlias: model.alias, task: 'image-to-image', size, prompt: 'Paint green' }
  const origin = { bookId }
  if (provider === 'openai') {
    const { input, editMask } = await areaInputs(source, paint)
    Object.assign(spec, { sources: [input], editMask })
  } else {
    const mask = captureSelection(source, paint)
    Object.assign(spec, { sources: [source], novelaiSampling: { steps: 28, scale: 5 }, novelaiInpaint: {
      strength: 0.75, mask, maskDigest: await referenceDigest(mask), originalDigest: await referenceDigest(data),
    } })
    origin.novelAiReview = { fingerprint, allowed: true, inpaint: inpaintSignature(spec) }
  }
  let calls = 0
  const run = () => runImageQueue(provider, {
    key: async () => key, generate: generateProviderImage, prepare: prepareGeneratedImage,
    fetcher: async (_, init) => {
      calls++
      assert.equal(init.method, 'POST')
      const image = result.toString('base64')
      return Response.json(provider === 'openai' ? { data: [{ b64_json: image }] } : { images: [{ image }] })
    },
  })
  return { source, bookId, spec, origin, run, calls: () => calls }
}

for (const provider of ['openai', 'novelai']) {
  test(provider + ' detects a detailed JPEG expanding past 20 MiB before submission', async t => {
    const { source, bookId, spec, origin, run, calls } = await fixture(t, provider, 3072)
    const job = await store.enqueueImageJob(spec, origin)
    await run()
    const done = await store.getImageJob(job.id)
    t.diagnostic('JPEG bytes ' + source.data.size + ', POSTs ' + calls() + ', status ' + done.status + ', error ' + done.error)
    if (done.status === 'completed') {
      await store.decideImageJob(job.id, true)
      const kept = await store.getGalleryImage(done.assetId)
      const backup = encodeBookArchive(await p.readBookArchive(bookId))
      t.diagnostic('Kept PNG bytes ' + kept.image.size + ', exported Book bytes ' + backup.size)
      await decodeBookArchive(backup)
    }
    assert.equal(calls(), 0)
  })
}
