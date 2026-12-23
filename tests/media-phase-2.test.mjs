import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { organize, organization, matchMedia } = await import('../src/features/images/gallery-organization.ts')
const { portableCatalog, portableVersions, readCatalog } = await import('../src/features/images/media-catalog.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
const pixels = { image: png, thumbnail: png, width: 1, height: 1 }
function still(bookId, prompt, lineage) {
  return { ...pixels, bookId, id: crypto.randomUUID(), createdAt: Date.now(), kept: true, prompt, lineage }
}

test('collections share identities, stay scoped and survive binary Book import with new IDs', async t => {
  const { book: { id } } = await book(t)
  const { book: other } = await book(t)
  const root = still(id, 'Original prompt')
  const derived = still(id, 'Moonlit', { action: 'variation', root: root.id, parent: root.id })
  const stranger = still(other.id, 'Other book')
  const device = still(undefined, 'Device only')
  const assets = [root, derived]
  await db.table('galleryImages').bulkAdd([...assets, device, stranger])
  t.after(() => db.table('galleryImages').delete(device.id))
  const edit = change => organize(id, change)
  await edit({ action: 'label', asset: root, patch: { name: 'Evening coat', favorite: true } })
  await edit({ action: 'cover', asset: derived, group: assets })
  await edit({ action: 'create', name: 'Wardrobe' })
  await edit({ action: 'create', name: 'Chapter 4' })
  const lists = (await organization(id)).collections
  for (const list of lists) await edit({ action: 'membership', id: list.id, assets, add: true })
  await assert.rejects(edit({ action: 'membership', id: lists[0].id, assets: [stranger], add: true }), /Selection changed/)
  await edit({ action: 'membership', id: lists[0].id, assets: [root], add: false })
  await edit({ action: 'delete', id: lists[0].id })
  await edit({ action: 'rename', id: lists[1].id, name: 'Chapter four' })
  const data = await organization(id)
  assert.deepEqual(matchMedia(assets, data, 'COAT', lists[1].id, true).map(row => row.id), [root.id])
  assert.equal(matchMedia(assets, data, '', 'unassigned').length, 0)
  assert.equal((await organization(other.id)).labels.size, 0)
  assert.equal((await db.table('galleryImages').get(root.id)).prompt, 'Original prompt')
  const raw = await p.readBookArchive(id)
  assert.equal(raw.galleryImages.length, 2)
  assert.equal((await decodeBookArchive(encodeBookArchive({ ...raw, mediaCatalog: undefined }))).mediaCatalog, undefined)
  const archive = encodeBookArchive(raw)
  assert.doesNotMatch(await archive.text(), /Other book|Device only/)
  const copy = copyBookArchive(await decodeBookArchive(archive))
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  const catalog = await readCatalog(db, copy.bookId)
  const images = copy.data.galleryImages
  const portrait = images.find(row => row.prompt === root.prompt)
  const version = images.find(row => row.prompt === derived.prompt)
  assert.equal(version.lineage.parent, portrait.id)
  assert.equal(version.lineage.root, portrait.id)
  assert.equal(catalog.collections[0].name, 'Chapter four')
  assert.notEqual(catalog.collections[0].id, lists[1].id)
  assert.deepEqual(catalog.collections[0].members, [portrait.id, version.id])
  assert.equal(catalog.labels.find(row => row.cover).assetId, version.id)
  assert.equal(catalog.labels.find(row => row.favorite).assetId, portrait.id)
  assert.notEqual(portrait.id, root.id)
  const { deleteGalleryImage } = await import('../src/features/images/image-store.ts')
  await deleteGalleryImage(root.id)
  const after = await organization(id)
  assert.equal(after.labels.has(root.id), false)
  assert.deepEqual(after.collections[0].members, [derived.id])
  const [survivor] = (await p.readBookArchive(id)).galleryImages
  assert.equal(survivor.id, derived.id)
  assert.equal(survivor.lineage.root, derived.id)
  assert.equal(survivor.lineage.parent, undefined)
})

test('replaced illustrations lose labels, surviving versions share a safe root, inputs alone never imply descent', () => {
  const ids = new Map([['old', 'new']])
  const label = { labels: [{ assetId: 'codex:old', favorite: true }], collections: [] }
  assert.equal(portableCatalog(label, new Set(['codex:replacement'])), undefined)
  assert.equal(portableCatalog(label, new Set(['codex:old']), ids).labels[0].assetId, 'codex:new')
  const lineage = { action: 'area', parent: 'missing', root: 'missing' }
  const first = still('owner', 'A', lineage)
  const second = still('owner', 'B', lineage)
  const scene = { ...still('owner', 'A'), sourceIds: ['missing'] }
  const clip = { ...still('owner', 'C', { ...lineage, action: 'animate', parent: second.id }), kind: 'video' }
  const [a, b, independent, video] = portableVersions([first, second, scene, clip], [])
  assert.equal(a.lineage.parent, undefined)
  assert.equal(b.lineage.root, a.id)
  assert.equal(video.lineage.root, a.id)
  assert.equal(video.lineage.parent, b.id)
  assert.equal(independent.lineage, undefined)
})

test('grouping follows the explicit root, preserves individual search and keeps animations in Videos', async () => {
  const { collapseVersions, versionGroups, versionKey, emptyOrganization } = await import('../src/features/images/gallery-organization.ts')
  const root = still('owner', 'Portrait')
  const variation = still('owner', 'Outfit', { action: 'variation', root: root.id, parent: root.id })
  const scene = { ...still('owner', 'Street'), sourceIds: [root.id] }
  const clip = { ...still('owner', 'Wave', { action: 'animate', parent: variation.id, root: root.id }), kind: 'video' }
  const images = [clip, variation, scene, root]
  const data = { ...emptyOrganization, labels: new Map([[root.id, { assetId: root.id, cover: true }]]) }
  assert.deepEqual(collapseVersions(images, data).map(row => row.id), [clip.id, root.id, scene.id])
  assert.deepEqual(collapseVersions(matchMedia(images, data, 'Outfit'), data).map(row => row.id), [variation.id])
  assert.equal(versionGroups(images).get(versionKey(root)).length, 3)
  assert.equal(versionGroups([variation, clip, scene]).get(versionKey(variation)).length, 2)
})

test('Codex candidates respect World visibility, default and alternate identity, archive and stale input checks', async t => {
  const { visibleEntries, entryArtwork, checkSelectedSources, eligibleCovers } = await import('../src/features/images/codex-media.ts')
  const { changeReferences, readReferences } = await import('../src/features/codex/visual-reference-service.ts')
  const { createWorld, setBookWorld, setWorldEntryHidden } = await import('../src/features/worlds/world-service.ts')
  const { book: { id } } = await book(t)
  const { book: other } = await book(t)
  const world = await createWorld('Shared')
  await setBookWorld(id, world.id)
  const entry = await p.createCodexEntry(world.id, 'Mira')
  const slot = 'lore-character:character-sheet'
  const add = name => ({ action: 'save', slotId: slot, pixels, details: { name, description: '', tags: [] } })
  for (const name of ['Day', 'Night']) await changeReferences(await readReferences(id, entry.id), add(name))
  const [day, night] = await entryArtwork(id, entry)
  assert.equal(day.preferred, true)
  assert.equal(night.preferred, false)
  const source = { id: night.id, name: night.name, codex: { entryId: entry.id, owner: world.id, slot, updatedAt: night.updatedAt } }
  assert.equal((await visibleEntries(id)).some(row => row.id === entry.id), true)
  await checkSelectedSources(db, id, [source])
  await assert.rejects(checkSelectedSources(db, other.id, [source]), /Replace or remove/)
  const cover = await p.saveIllustration(entry.id, pixels, { caption: 'Mira', alt: '', cropX: 50, cropY: 50 }, undefined, id)
  assert.equal((await eligibleCovers([entry.id], id)).has('codex:' + cover.id), true)
  await setWorldEntryHidden(id, entry.id, true)
  assert.equal((await eligibleCovers([entry.id], id)).size, 0)
  assert.equal((await visibleEntries(id)).some(row => row.id === entry.id), false)
  await assert.rejects(checkSelectedSources(db, id, [source]), /Replace or remove/)
  await setWorldEntryHidden(id, entry.id, false)
  await changeReferences(await readReferences(id, entry.id), { ...add('Revised'), id: night.id })
  await assert.rejects(checkSelectedSources(db, id, [source]), /Replace or remove/)
  await p.archiveCodexEntry(entry.id)
  assert.equal((await eligibleCovers([entry.id], id)).size, 0)
  assert.equal((await visibleEntries(id)).some(row => row.id === entry.id), false)
})

test('prompt revisions deduplicate, bound and isolate accepted text from submission context', async () => {
  const { revisePrompt, assembleMediaEnhancementRequest } = await import('../src/features/images/media-prompt.ts')
  let draft = { prompt: 'Oldest', alias: 'A', size: '1024x1024' }
  for (let i = 0; i < 15; i++) draft = revisePrompt(draft, 'Revision ' + i)
  assert.equal(draft.promptHistory.length, 10)
  assert.equal(draft.promptHistory[0], 'Revision 13')
  assert.equal(draft.promptHistory.includes('Oldest'), false)
  assert.doesNotMatch(JSON.stringify(assembleMediaEnhancementRequest(draft, 'Still').providerMessages), /Revision 13/)
  assert.equal(revisePrompt(draft, 'Revision 13').promptHistory.includes('Revision 13'), false)
})

test('connected replacement installs Book collections and removes them on a legacy pull', async t => {
  const { writeConnectedBookArchive, replaceConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')
  const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
  const { book: { id } } = await book(t)
  const capture = async () => encodeBookArchive(await p.readBookArchive(id))
  const empty = await capture()
  await organize(id, { action: 'create', name: 'Sails' })
  const file = await capture()
  const link = { bookId: id, remoteBookId: 'remote-' + id, endpoint: 'https://sync.example.test', createdAt: 1, updatedAt: 1 }
  const state = { bookId: id, status: 'synced', remoteETag: '"r1"', updatedAt: 1, localContentHash: await archiveContentHash(file) }
  await p.deleteEntityTree(id)
  await writeConnectedBookArchive(await decodeBookArchive(file), link, state)
  assert.equal((await readCatalog(db, id)).collections[0].name, 'Sails')
  const next = { ...state, remoteETag: '"r2"', localContentHash: await archiveContentHash(empty) }
  assert.equal(await replaceConnectedBookArchive(id, await decodeBookArchive(empty), next), 'replaced')
  assert.equal((await readCatalog(db, id)).collections.length, 0)
})

test('queued references retain their snapshot after removal and excess inputs block a one-input model', async t => {
  const { changeReferences, readReferences } = await import('../src/features/codex/visual-reference-service.ts')
  const { resolveDraft, withModel } = await import('../src/features/images/media-composer.ts')
  const profiles = await import('../src/features/settings/settings-profiles.ts')
  const { enqueueImageJob, getImageJob } = await import('../src/features/images/image-store.ts')
  const { imageFavorite, documentedImageModels } = await import('../src/features/images/image-settings.ts')
  const favorite = imageFavorite(documentedImageModels.find(row => row.id === 'gpt-image-1'), [])
  const single = { ...favorite, alias: 'One input', maxSourceImages: 1 }
  const library = profiles.loadSettingsProfiles()
  const profile = library.profiles.find(row => row.id === library.defaults.image)
  profiles.saveSettingsProfile({ ...profile, media: { favorites: [favorite, single], defaultAlias: favorite.alias } })
  const { book: { id } } = await book(t)
  const entry = await p.createCodexEntry(id, 'Ari')
  const slot = 'lore-character:character-sheet'
  const read = () => readReferences(id, entry.id)
  for (const name of ['Day', 'Night']) {
    await changeReferences(await read(), { action: 'save', slotId: slot, pixels, details: { name, description: '', tags: [] } })
  }
  const sources = (await read()).images.map(row => ({ id: row.id, name: row.name, width: 1, height: 1, data: png, mime: png.type,
    codex: { entryId: entry.id, owner: id, slot, updatedAt: row.updatedAt } }))
  const draft = { sources, alias: favorite.alias, task: 'image-to-image', prompt: 'Two views', size: favorite.defaultSize }
  const settings = profiles.resolveProfileMediaSettings()
  assert.throws(() => resolveDraft(withModel(draft, single), settings), /up to 1 reference/)
  const spec = resolveDraft(draft, settings)
  const job = await enqueueImageJob(spec, { bookId: id })
  await changeReferences(await read(), { action: 'remove', id: sources[0].id })
  await assert.rejects(enqueueImageJob(spec, { bookId: id }), /Replace or remove/)
  const saved = await getImageJob(job.id)
  assert.deepEqual(saved.sources.map(source => source.id), sources.map(source => source.id))
  assert.equal(saved.sources[0].data.size, png.size)
  assert.equal(saved.lineage, undefined)
})
