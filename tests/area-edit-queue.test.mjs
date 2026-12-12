import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'

const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}
globalThis.window = new EventTarget()
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
after(() => hooks.deregister())

const { database } = await import('../src/data/persistence.ts')
const { documentedImageModels, imageFavorite, resolveImageSpec, saveImageSettings } = await import('../src/features/images/image-settings.ts')
const { loadSettingsProfiles, saveSettingsProfile, resolveProfileMediaSettings } = await import('../src/features/settings/settings-profiles.ts')
const store = await import('../src/features/images/image-store.ts')
const db = await database()
after(() => db.close())
const jobs = db.table('imageJobs')

const favorites = ['gpt-image-1', 'p-image-edit'].map(id => imageFavorite(documentedImageModels.find(model => model.id === id), []))
const { keys: _keys, ...media } = saveImageSettings({ keys: { openai: 'local-test-key' }, favorites, defaultAlias: favorites[0].alias })
const library = loadSettingsProfiles()
saveSettingsProfile({ ...library.profiles.find(profile => profile.id === library.defaults.image), media })

// Distinct 1×1 RGBA PNGs make it possible to spot a swapped source, mask or result.
const png = data => new Blob([Buffer.from(data, 'base64')], { type: 'image/png' })
const original = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/ADce3P8D8gIxxdirggAAAABJRU5ErkJggg==')
const mask = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAAAABQABZHiVOAAAAABJRU5ErkJggg==')
const edited = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AE3NCv8EswIkJ1b7lQAAAABJRU5ErkJggg==')
const source = { id: 'original', data: original, mime: 'image/png', width: 1, height: 1 }
const output = { image: edited, thumbnail: edited, width: 1, height: 1 }
const prompt = 'Change the marked area to green'
function request(model = favorites[0]) {
  const spec = resolveImageSpec(prompt, model.alias, undefined, undefined, resolveProfileMediaSettings(), 'image-to-image', [source])
  return { ...spec, editMask: mask }
}
async function assertPng(actual, expected) {
  assert.equal(actual?.type, 'image/png')
  assert.deepEqual(new Uint8Array(await actual.arrayBuffer()), new Uint8Array(await expected.arrayBuffer()))
}
async function assertInputs(job) {
  assert.equal(job.prompt, prompt)
  assert.equal(job.sources.length, 1)
  assert.equal(job.sources[0].id, source.id)
  await assertPng(job.sources[0].data, original)
  await assertPng(job.editMask, mask)
}
async function finish(job, keep) {
  await assertInputs(job)
  await store.completeImageJob(job, output)
  const completed = await jobs.get(job.id)
  assert.equal(completed.status, 'completed')
  assert.ok(completed.sources === undefined && completed.editMask === undefined, 'completed jobs release source and mask bytes')
  assert.notEqual(completed.assetId, source.id)
  const result = await store.getGalleryImage(completed.assetId)
  assert.equal(result.kept, false)
  assert.deepEqual(result.sourceIds, [source.id])
  await store.decideImageJob(job.id, keep)
  assert.equal((await jobs.get(job.id)).decision, keep ? 'kept' : 'discarded')
  const saved = await store.getGalleryImage(source.id)
  assert.equal(saved.kept, true)
  await assertPng(saved.image, original)
  return completed.assetId
}

test('area edits survive failure and retry, and discarding a regeneration preserves both saved images', async () => {
  await db.table('galleryImages').add({ id: source.id, image: original, thumbnail: original, width: 1, height: 1, kept: true, prompt: 'Blue', createdAt: 1 })
  const spec = request()
  const first = await store.enqueueImageJob(spec)
  await assertInputs(await jobs.get(first.id))
  const claimed = await store.claimImageJob('openai', 'worker')
  assert.equal(claimed.id, first.id)
  await assertInputs(claimed)
  assert.ok(await store.patchOwnedImageJob(first.id, 'worker', { status: 'failed', error: 'Transient failure' }))
  await store.retryImageJob(first.id)
  const retry = await store.claimImageJob('openai', 'retry')
  assert.notEqual(retry.id, first.id)
  const keptId = await finish(retry, true)
  assert.equal((await store.getGalleryImage(keptId)).kept, true)
  const regenerated = await store.enqueueImageJob(spec)
  const next = await store.claimImageJob('openai', 'regenerate')
  assert.equal(next.id, regenerated.id)
  const discardedId = await finish(next, false)
  assert.notEqual(discardedId, keptId)
  assert.ok(!(await store.getGalleryImage(discardedId)))
  await assertPng((await store.getGalleryImage(keptId)).image, edited)
  assert.deepEqual((await store.listGalleryImages()).map(asset => asset.id).sort(), [source.id, keptId].sort())
})

test('unsupported models and invalid masks cannot silently queue an unmasked edit', async () => {
  const before = await jobs.count()
  const spec = request()
  const wideMask = png('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAFElEQVR4AQEJAPb/AAAAAAAAAAAAAAkAAYVZ700AAAAASUVORK5CYII=')
  await assert.rejects(store.enqueueImageJob(request(favorites[1])), /mask|area|support/i)
  await assert.rejects(store.enqueueImageJob({ ...spec, sources: [source, { ...source, id: 'extra' }] }), /mask|area|source|one image/i)
  await assert.rejects(store.enqueueImageJob({ ...spec, sources: [{ ...source, data: wideMask }] }), /mask|png|dimensions/i)
  for (const editMask of [new Blob([], { type: 'image/png' }), new Blob([mask], { type: 'image/jpeg' }), wideMask]) {
    await assert.rejects(store.enqueueImageJob({ ...spec, editMask }), /mask|area|png|dimensions/i)
  }
  assert.equal(await jobs.count(), before)
})
