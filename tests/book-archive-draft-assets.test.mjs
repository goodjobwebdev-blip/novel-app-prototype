import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { sceneDrafts, changeSceneDrafts, saveSceneDraft } = await import('../src/features/scene-drafts/drafts.ts')
const { encodeDocumentBlock, documentBlocks } = await import('../src/features/editor/document-projection.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')
const { replaceConnectedBookArchive, saveSyncConnection } = await import('../src/features/sync/sync-persistence.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')
async function unkeptImage(bookId) {
  const id = crypto.randomUUID()
  const image = new Blob([png], { type: 'image/png' })
  await db.table('galleryImages').add({
    id, bookId, kept: false, prompt: 'The coast', width: 1, height: 1, createdAt: 1, image, thumbnail: image,
  })
  return id
}

async function addAlternate(scene, assetId) {
  const updated = await changeSceneDrafts(scene, { type: 'create', name: 'Evening' })
  const id = sceneDrafts(updated).at(-1).id
  const block = encodeDocumentBlock({ id: 'alternate-block', type: 'image', assetId, caption: 'Sunset' })
  return saveSceneDraft(updated, id, 'At dusk.\n' + block)
}

test('backups preserve an alternate-only image and import with independent asset and block IDs', async t => {
  const { book: { id: bookId }, scene } = await book(t)
  const assetId = await unkeptImage(bookId)
  await unkeptImage(bookId)
  const jobId = crypto.randomUUID()
  await db.table('imageJobs').add({
    id: jobId, bookId, assetId, status: 'completed', createdAt: 1, prompt: 'The coast',
    provider: 'pruna', model: 'synthetic', modelAlias: 'synthetic', size: { value: '1x1', width: 1, height: 1 },
  })
  const saved = await addAlternate(scene, assetId)
  assert.equal(saved.content ?? '', '')
  const backup = await p.readBookArchive(bookId)
  assert.deepEqual(backup.galleryImages.map(item => item.id), [assetId])
  assert.equal(backup.imageJobs.length, 0, 'unreviewed jobs stay on the original device')
  const archive = await decodeBookArchive(encodeBookArchive(backup))
  const copy = copyBookArchive(archive)
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  const [imported] = await p.listEntitiesByBook(copy.bookId, 'scene')
  const draft = sceneDrafts(imported).at(-1)
  assert.equal(draft.name, 'Evening')
  assert.equal(draft.main, false)
  const [{ block }] = documentBlocks(draft.content)
  assert.notEqual(block.id, 'alternate-block')
  assert.notEqual(block.assetId, assetId)
  assert.equal(block.caption, 'Sunset')
  const copied = await db.table('galleryImages').get(block.assetId)
  assert.equal(copied.bookId, copy.bookId)
  assert.deepEqual(Buffer.from(await copied.image.arrayBuffer()), png)
  assert.equal((await db.table('galleryImages').get(assetId)).kept, false)
  assert.equal((await db.table('imageJobs').get(jobId)).decision, undefined)
})

test('an alternate cannot pull in a different book’s image', async t => {
  const { book: owner, scene } = await book(t)
  const foreign = await book(t)
  await addAlternate(scene, await unkeptImage(foreign.book.id))
  await assert.rejects(p.readBookArchive(owner.id), /unavailable media/)
})

test('the sync replacement guard hashes the same alternate assets as backup', async t => {
  const { book: { id: bookId }, scene } = await book(t)
  const remote = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
  await addAlternate(scene, await unkeptImage(bookId))
  const localContentHash = await archiveContentHash(encodeBookArchive(await p.readBookArchive(bookId)))
  const state = { bookId, status: 'synced', remoteETag: 'r1', updatedAt: 1, localContentHash }
  const link = { bookId, remoteBookId: bookId, endpoint: 'https://sync.invalid', createdAt: 1, updatedAt: 1 }
  await saveSyncConnection(link, state)
  assert.equal(await replaceConnectedBookArchive(bookId, remote, state), 'replaced')
})

test('Gallery deletion protects an alternate-only image and its job until the last reference is removed', async t => {
  const { deleteGalleryImage } = await import('../src/features/images/image-store.ts')
  const { book: { id: bookId }, scene } = await book(t)
  const assetId = await unkeptImage(bookId)
  await db.table('galleryImages').update(assetId, { kept: true })
  const jobId = crypto.randomUUID()
  await db.table('imageJobs').add({
    id: jobId, bookId, assetId, status: 'completed', decision: 'kept', createdAt: 1, prompt: 'The coast',
    provider: 'pruna', model: 'synthetic', modelAlias: 'synthetic', size: { value: '1x1', width: 1, height: 1 },
  })
  const saved = await addAlternate(scene, assetId)
  assert.equal(saved.content ?? '', '')
  await assert.rejects(deleteGalleryImage(assetId), /alternate scene draft/)
  assert.equal((await db.table('galleryImages').get(assetId))?.image.size, png.length)
  assert.equal((await db.table('imageJobs').get(jobId))?.assetId, assetId)
  const backup = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
  assert.equal(backup.galleryImages[0].id, assetId)
  await changeSceneDrafts(saved, { type: 'delete', id: sceneDrafts(saved).at(-1).id })
  await deleteGalleryImage(assetId)
  assert.equal(Boolean(await db.table('galleryImages').get(assetId)), false)
  assert.equal((await db.table('imageJobs').get(jobId))?.decision, 'discarded')
})

test('legacy editor copies survive backup and restore independently of a deleted Codex original', async t => {
  const { book: { id: bookId }, scene } = await book(t)
  const image = new Blob([png], { type: 'image/png' })
  const legacy = {
    id: 'editor-image-legacy', bookId, kept: true, prompt: 'Editor image', width: 1, height: 1, createdAt: 1,
    entryId: 'old-entry', illustrationId: 'old-illustration', image, thumbnail: image,
  }
  await db.table('galleryImages').add(legacy)
  await addAlternate(scene, legacy.id)
  const backup = await p.readBookArchive(bookId)
  assert.equal(backup.galleryImages[0].entryId, undefined)
  assert.equal(backup.galleryImages[0].illustrationId, undefined)
  assert.equal((await db.table('galleryImages').get(legacy.id)).entryId, legacy.entryId)

  // Simulate an existing backup from before the editor stopped copying the IDs.
  const file = encodeBookArchive({ ...backup, galleryImages: [legacy] })
  const decoded = await decodeBookArchive(file)
  assert.equal(decoded.galleryImages[0].entryId, undefined)
  assert.equal(decoded.galleryImages[0].illustrationId, undefined)
  const copy = copyBookArchive(decoded)
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  const [restored] = await p.listEntitiesByBook(copy.bookId, 'scene')
  const [{ block }] = documentBlocks(sceneDrafts(restored)[1].content)
  assert.notEqual(block.assetId, legacy.id)
  const asset = await db.table('galleryImages').get(block.assetId)
  assert.equal(asset.bookId, copy.bookId)
  assert.deepEqual(Buffer.from(await asset.image.arrayBuffer()), png)
  await decodeBookArchive(encodeBookArchive(await p.readBookArchive(copy.bookId)))
  await assert.rejects(decodeBookArchive(encodeBookArchive({
    ...backup, galleryImages: [{ ...legacy, id: 'unrelated-record' }],
  })), /invalid/)
})

test('import rejects a dangling alternate image even when an existing book owns that exact asset', async t => {
  const { importBookArchiveBlob } = await import('../src/data/book-import.ts')
  const { book: { id: bookId }, scene } = await book(t)
  const assetId = await unkeptImage(bookId)
  await addAlternate(scene, assetId)
  const backup = await p.readBookArchive(bookId)
  const damaged = encodeBookArchive({ ...backup, galleryImages: [] })
  const before = await db.table('entities').count()
  await assert.rejects(importBookArchiveBlob(damaged), /unavailable media/)
  assert.equal(await db.table('entities').count(), before)
  assert.equal((await db.table('galleryImages').get(assetId)).bookId, bookId)
  assert.equal(sceneDrafts(await p.getEntity(scene.id))[1].name, 'Evening')
})

test('legacy editor images survive World transfers and both archive formats without rebinding a deleted illustration', async t => {
  const { createWorld, setBookWorld, moveEntryToWorld, copyWorldEntryToBook, deleteWorld } = await import('../src/features/worlds/world-service.ts')
  const { decodeWorldArchive, exportWorldArchiveBlob } = await import('../src/data/world-archive.ts')
  const { book: { id } } = await book(t)
  const world = await createWorld('Legacy media')
  t.after(async () => {
    for (const entry of await p.listEntitiesByBook(world.id, 'codexEntry')) await p.deleteEntityTree(entry.id)
    await deleteWorld(world.id)
  })
  await setBookWorld(id, world.id)
  const local = await p.createCodexEntry(id, 'The coast')
  const image = new Blob([png], { type: 'image/png' })
  const legacy = { entryId: 'old-entry', illustrationId: 'old-illustration' }
  const asset = {
    id: 'editor-image-old', bookId: id, kept: true, prompt: 'Editor image',
    width: 1, height: 1, createdAt: 1, image, thumbnail: image, ...legacy,
  }
  await db.table('galleryImages').add(asset)
  await p.saveDocumentContent(local.id, encodeDocumentBlock({ id: 'coast', type: 'image', assetId: asset.id, caption: 'Dawn' }))
  const moved = await moveEntryToWorld(id, local.id)
  const sharedId = documentBlocks(moved.content)[0].block.assetId
  assert.notEqual(sharedId, asset.id)
  assert.equal((await db.table('galleryImages').get(sharedId)).entryId, undefined)

  // Simulate a previous transfer and a copy saved directly in a World article.
  await db.table('galleryImages').update(sharedId, legacy)
  await db.table('galleryImages').add({ ...asset, id: 'editor-image-world', bookId: world.id })
  const restored = await decodeWorldArchive(await exportWorldArchiveBlob(world.id))
  assert.equal(restored.galleryImages.length, 2)
  for (const row of restored.galleryImages) {
    assert.equal(row.entryId, undefined)
    assert.equal(row.illustrationId, undefined)
    assert.equal(row.bookId, world.id)
    assert.deepEqual(Buffer.from(await row.image.arrayBuffer()), png)
  }
  assert.equal((await db.table('galleryImages').get(sharedId)).entryId, legacy.entryId)
  const copy = await copyWorldEntryToBook(id, local.id)
  const copiedId = documentBlocks(copy.content)[0].block.assetId
  assert.equal((await db.table('galleryImages').get(copiedId)).illustrationId, undefined)
  await db.table('galleryImages').update(copiedId, legacy)
  const bookCopy = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id)))
  const copied = bookCopy.galleryImages.find(row => row.id === copiedId)
  assert.equal(copied.entryId, undefined)
  assert.equal(copied.bookId, id)
  assert.deepEqual(Buffer.from(await copied.image.arrayBuffer()), png)
})
