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
