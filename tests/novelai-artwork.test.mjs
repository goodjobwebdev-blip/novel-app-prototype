import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import { referencePng } from './novelai-png.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { checkReferenceSource, lookArtwork, selectArtwork } = await import('../src/features/images/novelai-artwork.ts')
const { entryArtwork } = await import('../src/features/images/codex-media.ts')
const { changeReferences, readReferences } = await import('../src/features/codex/visual-reference-service.ts')
const { studioData, updateStudio } = await import('../src/features/studio/studio-service.ts')
const { createWorld, setBookWorld, setWorldEntryHidden } = await import('../src/features/worlds/world-service.ts')
const pixels = { image: referencePng(64, 96), thumbnail: referencePng(2, 2), width: 64, height: 96 }
const cover = { caption: '', alt: '', cropX: 50, cropY: 50 }
const gallery = bookId => ({ id: crypto.randomUUID(), bookId, createdAt: 17, kept: true, prompt: 'Private manuscript excerpt', ...pixels })
const stale = /Replace or remove/
const verify = (id, source, target) => db.transaction('rw', ['entities','meta','illustrations','visualReferences','galleryImages'],
  async () => await checkReferenceSource(db, id, source, target))

test('local uploads keep the original, reject unsupported or mislabeled files and need no saved artwork', async () => {
  const item = new File([pixels.image], 'Winter.png', { type: 'image/png' })
  const { source, original } = await selectArtwork({ item })
  assert.match(source.id, /^upload:/)
  assert.equal(source.name, item.name)
  assert.ok(original === item, 'the upload goes directly to model-specific preparation')
  await verify(undefined, source)
  await assert.rejects(selectArtwork({ item: new File([pixels.image], 'Winter.jpg', { type: 'image/jpeg' }) }), /format/)
  await assert.rejects(selectArtwork({ item: new File(['invalid'], 'Winter.png', { type: 'image/png' }) }), /supported/)
})

test('Gallery validates kept status, ownership, revision, actual bytes, media kind and existence under the approval lock', async t => {
  const { book: { id } } = await book(t)
  const still = gallery(id)
  const table = db.table('galleryImages')
  await table.add(still)
  const { source, original } = await selectArtwork({ item: still }, id)
  assert.equal(source.gallery.owner, id)
  assert.doesNotMatch(source.name, /Private manuscript/)
  assert.ok(original === still.image, 'a reference uses the full image')
  await verify(id, source)
  for (const patch of [{ kept: false }, { createdAt: 18 }, { image: referencePng(96, 64) }, { kind: 'video' }, { bookId: 'another-book' }]) {
    await table.put({ ...still, ...patch })
    await assert.rejects(verify(id, source), stale)
  }
  await table.delete(still.id)
  await assert.rejects(selectArtwork({ item: still }, id), stale)
})

test('World Codex covers and non-default slots cannot outlive visibility or their selected revisions', async t => {
  const { book: { id } } = await book(t)
  const world = await createWorld('North')
  await setBookWorld(id, world.id)
  const entry = await p.createCodexEntry(world.id, 'Eli')
  const illustration = await p.saveIllustration(entry.id, pixels, cover, undefined, id)
  const read = () => readReferences(id, entry.id)
  const slot = name => ({ action: 'save', slotId: 'lore-character:face', pixels, details: { name, description: '', tags: [] } })
  for (const name of ['Day', 'Night']) await changeReferences(await read(), slot(name))
  const [primary, , night] = await entryArtwork(id, await p.getEntity(entry.id))
  const coverRef = (await selectArtwork({ item: primary }, id)).source
  const slotRef = (await selectArtwork({ item: night }, id)).source
  const galleryRef = (await selectArtwork({ item: { ...illustration, id: primary.id, kept: true } }, id)).source
  assert.equal(slotRef.codex.slot, 'lore-character:face')
  assert.equal(slotRef.codex.owner, world.id)
  assert.match(slotRef.name, /Night/)
  await setWorldEntryHidden(id, entry.id, true)
  for (const ref of [slotRef, coverRef, galleryRef]) await assert.rejects(verify(id, ref), stale)
  await setWorldEntryHidden(id, entry.id, false)
  await changeReferences(await read(), { ...slot('Revised'), id: night.id })
  await assert.rejects(verify(id, slotRef), stale)
  await p.saveIllustration(entry.id, pixels, cover, illustration.id, id)
  for (const ref of [coverRef, galleryRef]) await assert.rejects(verify(id, ref), stale)
})

test('Studio requires an explicit, currently linked Look still and never supplies the default cover for a missing link', async t => {
  const { book: { id }, scene } = await book(t)
  const entry = await p.createCodexEntry(id, 'Mara')
  const primary = await p.saveIllustration(entry.id, pixels, cover)
  const still = gallery(id)
  await db.table('galleryImages').add(still)
  const look = { id: 'winter', name: 'Winter', changes: {}, references: [], artwork: [still.id], preview: 'codex:' + primary.id }
  const target = { sceneId: scene.id, draftId: 'original' }
  const update = async looks => updateStudio(await studioData(id, entry.id), { wardrobe: { entryId: entry.id, looks } })
  await update([look])
  const read = async () => (await lookArtwork(id, entry.id, target)).looks[0]
  const [portrait, sceneArt] = (await read()).choices
  const selected = (await selectArtwork(sceneArt, id, target)).source
  const preview = (await selectArtwork(portrait, id, target)).source
  assert.equal(selected.look.lookId, look.id)
  assert.equal(selected.id, still.id)
  assert.equal(preview.codex.entryId, entry.id)
  await update([{ ...look, preview: undefined }])
  await assert.rejects(verify(id, preview, target), stale)
  await verify(id, selected, target)
  await db.table('galleryImages').delete(still.id)
  const missing = await read()
  assert.equal(missing.missing, true)
  assert.equal(missing.choices.length, 0)
  await assert.rejects(verify(id, selected, target), stale)
})
