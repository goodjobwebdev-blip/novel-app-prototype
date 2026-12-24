import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { loadBookCatalog, saveArtDirection, changeSceneMedia } = await import('../src/features/images/scene-media.ts')
const { changeSceneDrafts, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')
const store = await import('../src/features/images/image-store.ts')
const { finishMediaReview } = await import('../src/features/images/media-review.ts')
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
const pixels = { image: png, thumbnail: png, width: 1, height: 1 }
const video = new Blob([new Uint8Array(4), 'ftyp', 'mp42'], { type: 'video/mp4' })
const image = (bookId, prompt) => ({ ...pixels, bookId, id: crypto.randomUUID(), createdAt: Date.now(), kept: true, prompt })
const target = (scene, draftId = 'original') => ({ sceneId: scene.id, draftId })
const links = async bookId => (await loadBookCatalog(bookId)).sceneLinks ?? []
const roundTrip = async id => decodeBookArchive(encodeBookArchive(await p.readBookArchive(id)))

test('one still in two scenes, video, draft-specific primary and Book style survive an independent copy without duplicating media', async t => {
  const { book: { id }, scene } = await book(t)
  const chapter = await p.createStructuralEntity('chapter', id, id, 'Part two')
  const second = await p.createStructuralEntity('scene', id, chapter.id, 'Crossing')
  const picture = image(id, 'A raft')
  const clip = { ...image(id, 'Drifting'), kind: 'video', image: video, mediaDurationMs: 5000 }
  await db.table('galleryImages').bulkAdd([picture, clip])
  const entry = await p.createCodexEntry(id, 'Mira')
  const cover = await p.saveIllustration(entry.id, pixels, { caption: 'Mira', alt: '', cropX: 50, cropY: 50 }, undefined, id)
  const coverId = 'codex:' + cover.id
  await saveArtDirection(id, { style: 'Cut paper', ratio: '16:9', stills: [picture.id, coverId] })
  for (const row of [scene, second]) await changeSceneMedia(id, target(row), picture.id, 'link')
  await changeSceneMedia(id, target(second), clip.id, 'link')
  await changeSceneMedia(id, target(second), clip.id, 'primary')
  const version = await changeSceneDrafts(scene, { type: 'create', name: 'Spring' })
  const alternative = sceneDrafts(version)[1].id
  await changeSceneMedia(id, target(scene, alternative), coverId, 'link')
  const promoted = await changeSceneDrafts(version, { type: 'promote', id: alternative })
  const raw = await roundTrip(id)
  assert.equal(raw.galleryImages.length, 2)
  assert.equal(raw.mediaCatalog.sceneLinks.length, 4)
  const copy = copyBookArchive(raw)
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  const catalog = await loadBookCatalog(copy.bookId)
  const copyPicture = copy.data.galleryImages.find(row => row.prompt === picture.prompt)
  const copyCover = 'codex:' + copy.data.illustrations[0].id
  assert.notEqual(copyPicture.id, picture.id)
  assert.notEqual(copyCover, coverId)
  assert.deepEqual(catalog.artDirection, { style: 'Cut paper', ratio: '16:9', stills: [copyPicture.id, copyCover] })
  const copied = catalog.sceneLinks
  assert.equal(copied.filter(row => row.assetId === copyPicture.id).length, 2)
  assert.equal(copied.some(row => row.sceneId === second.id || row.sceneId === scene.id), false)
  const main = copy.data.entities.find(row => row.type === 'scene' && row.title === scene.title)
  const other = copy.data.entities.find(row => row.type === 'scene' && row.title === second.title)
  assert.equal(sceneDrafts(main)[0].id, alternative)
  assert.equal(copied.find(row => row.sceneId === main.id && row.draftId === alternative && row.primary).assetId, copyCover)
  assert.equal(copied.find(row => row.sceneId === other.id && row.primary).assetId, copy.data.galleryImages.find(row => row.kind === 'video').id)
  await changeSceneDrafts(promoted, { type: 'delete', id: 'original' })
  assert.equal((await links(id)).some(row => row.sceneId === scene.id && row.draftId === 'original'), false)
  await changeSceneMedia(id, target(second), clip.id, 'unlink')
  assert.equal((await links(id)).find(row => row.sceneId === second.id && row.primary).assetId, picture.id)
  await p.deleteEntityTree(chapter.id)
  assert.equal((await links(id)).length, 1)
  assert.equal((await store.getGalleryImage(clip.id)).kept, true)
  assert.equal((await store.getGalleryImage(picture.id)).kept, true)
  assert.equal((await links(copy.bookId)).length, 4)
})

test('cross-Book, private, missing and stale styles and links never redirect to another asset', async t => {
  const { book: { id }, scene } = await book(t)
  const other = await book(t)
  const playing = await changeSceneDrafts(scene, { type: 'create', name: 'Private version', format: 'visualNovel' })
  const playable = target(scene, sceneDrafts(playing)[1].id)
  const still = image(id, 'Ferry')
  const device = image(undefined, 'Device only')
  const stranger = image(other.book.id, 'Other Book')
  const pending = { ...image(id, 'Undecided'), kept: false }
  const clip = { ...image(id, 'Film'), kind: 'video', image: video }
  await db.table('galleryImages').bulkAdd([still, device, stranger, pending, clip])
  t.after(() => db.table('galleryImages').delete(device.id))
  for (const row of [pending, device, stranger]) {
    await assert.rejects(changeSceneMedia(id, target(scene), row.id, 'link'), /Gallery/)
    await assert.rejects(saveArtDirection(id, { style: '', stills: [row.id] }), /unavailable/)
  }
  await assert.rejects(saveArtDirection(id, { style: '', stills: [clip.id] }), /unavailable/)
  await assert.rejects(saveArtDirection(id, { style: '', stills: [still.id, still.id] }), /different/)
  for (const key of [playable, target(other.scene), target(scene, 'removed')]) {
    await assert.rejects(changeSceneMedia(id, key, still.id, 'link'), /no longer available/)
  }
  const entry = await p.createCodexEntry(id, 'Mira')
  const cover = await p.saveIllustration(entry.id, pixels, { caption: 'Sheet', alt: '', cropX: 50, cropY: 50 }, undefined, id)
  const key = 'codex:' + cover.id
  await saveArtDirection(id, { style: 'Gouache', stills: [still.id, key] })
  await changeSceneMedia(id, target(scene), still.id, 'link')
  await changeSceneMedia(id, target(scene), key, 'link')
  assert.equal((await loadBookCatalog(other.book.id)).artDirection, undefined)
  await p.archiveCodexEntry(entry.id)
  await assert.rejects(changeSceneMedia(id, target(scene), key, 'primary'), /Gallery/)
  assert.equal((await loadBookCatalog(id)).artDirection.missing, 1)
  await store.deleteGalleryImage(still.id)
  const raw = await roundTrip(id)
  assert.deepEqual(raw.mediaCatalog.artDirection, { style: 'Gouache', stills: [], missing: 2 })
  assert.equal(raw.mediaCatalog.sceneLinks, undefined)
  assert.deepEqual(raw.galleryImages.map(row => row.id), [clip.id])
  await saveArtDirection(id, undefined)
  assert.equal((await roundTrip(id)).mediaCatalog, undefined)
})

test('explicit Keep links to the captured draft after promotion, skips deleted targets, and records only request boundaries', async t => {
  const profiles = await import('../src/features/settings/settings-profiles.ts')
  const { imageFavorite, documentedImageModels, resolveImageSpec } = await import('../src/features/images/image-settings.ts')
  const favorite = imageFavorite(documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const library = profiles.loadSettingsProfiles()
  const profile = library.profiles.find(row => row.id === library.defaults.image)
  profiles.saveSettingsProfile({ ...profile, media: { favorites: [favorite], defaultAlias: favorite.alias } })
  const { book: { id }, scene } = await book(t)
  const origin = { bookId: id, sceneTarget: { ...target(scene), text: 'Do not persist' } }
  const spec = { ...resolveImageSpec('Moonlight\n\nGouache', favorite.alias, favorite.defaultSize, undefined, profiles.resolveProfileMediaSettings()), basePromptLength: 9, baseSourceCount: 0 }
  const complete = async () => {
    const job = await store.enqueueImageJob(spec, origin)
    assert.deepEqual(job.sceneTarget, target(scene))
    const running = await store.claimImageJob(job.provider, 'fixture')
    assert.equal(running.id, job.id)
    await store.completeImageJob(running, pixels)
    return { jobId: job.id, assetId: (await store.getImageJob(job.id)).assetId }
  }
  const keep = await complete()
  const discard = await complete()
  assert.equal((await links(id)).length, 0)
  const next = await changeSceneDrafts(scene, { type: 'create', name: 'Late night' })
  await changeSceneDrafts(next, { type: 'promote', id: sceneDrafts(next)[1].id })
  await finishMediaReview([{ ...keep, action: 'keep' }, { ...discard, action: 'discard' }])
  const second = await complete()
  await store.decideImageJob(second.jobId, true)
  assert.deepEqual((await links(id)).map(row => [row.draftId, row.assetId]), [['original', keep.assetId], ['original', second.assetId]])
  const archive = await roundTrip(id)
  assert.equal(archive.imageJobs.length, 2)
  for (const row of [...archive.imageJobs, ...archive.galleryImages]) {
    assert.equal(row.sceneTarget, undefined)
    assert.equal(row.prompt.slice(0, row.basePromptLength), 'Moonlight')
    assert.equal(row.baseSourceCount, 0)
  }
  const orphan = await complete()
  await p.deleteEntityTree(scene.id)
  await store.decideImageJob(orphan.jobId, true)
  assert.equal((await store.getGalleryImage(orphan.assetId)).kept, true)
  assert.equal((await links(id)).length, 0)
  await assert.rejects(store.enqueueImageJob(spec, origin), /no longer available/)
})

test('connected imports keep original identities and an explicitly empty current catalog removes preferences and links', async t => {
  const { writeConnectedBookArchive, replaceConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')
  const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
  const { book: { id }, scene } = await book(t)
  const still = image(id, 'Clouds over the bay')
  await db.table('galleryImages').add(still)
  await changeSceneMedia(id, target(scene), still.id, 'link')
  await saveArtDirection(id, { style: 'Watercolor', stills: [still.id] })
  const file = encodeBookArchive(await p.readBookArchive(id))
  const data = await decodeBookArchive(file)
  const legacy = encodeBookArchive({ ...data, mediaCatalog: undefined })
  const link = { bookId: id, remoteBookId: 'remote-' + id, endpoint: 'https://sync.example.test', createdAt: 1, updatedAt: 1 }
  const state = { bookId: id, status: 'synced', remoteETag: '"r1"', updatedAt: 1, localContentHash: await archiveContentHash(file) }
  await p.deleteEntityTree(id)
  await store.deleteGalleryImage(still.id)
  await writeConnectedBookArchive(data, link, state)
  assert.deepEqual((await loadBookCatalog(id)).artDirection.stills, [still.id])
  assert.deepEqual(await links(id), [{ ...target(scene), assetId: still.id, primary: true }])
  const next = { ...state, remoteETag: '"r2"', localContentHash: await archiveContentHash(legacy) }
  assert.equal(await replaceConnectedBookArchive(id, await decodeBookArchive(legacy), next), 'replaced')
  assert.equal((await loadBookCatalog(id)).artDirection, undefined)
  assert.equal((await links(id)).length, 0)
  assert.equal((await store.getGalleryImage(still.id)).kept, true)
})
