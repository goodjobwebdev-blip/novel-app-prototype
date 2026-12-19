import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'
import Dexie from 'dexie'

// Open a real v8 database first. No newer store or draft format exists yet.
const old = new Dexie('arc-novel-local-v1')
const legacy = {
  id: 'legacy-scene', type: 'scene', title: 'Rain', bookId: 'old', parentId: 'chapter', order: 0,
  createdAt: 1, updatedAt: 2, content: '  A cup of tea.\n',
  sceneDrafts: { main: { id: 'original', name: 'Original' }, alternatives: [{ id: 'b', name: 'B', content: 'Coffee' }] },
}
try {
  old.version(8).stores({
    entities: 'id,type,bookId,worldId,parentId,[parentId+order],updatedAt',
    snapshots: 'id,entityId,entityType,createdAt,[entityId+createdAt],reason',
    codexDependencies: 'id,bookId,sourceId,targetId,[bookId+sourceId],[bookId+targetId],[sourceId+targetId],updatedAt',
    meta: 'key', illustrations: 'id,bookId,&entryId,updatedAt', illustrationUndo: 'entryId,bookId',
    imageJobs: 'id,bookId,chatId,messageId,status,provider,createdAt', galleryImages: 'id,bookId,createdAt',
    syncLinks: '&bookId,&[endpoint+remoteBookId],endpoint,remoteBookId,updatedAt',
    syncState: '&bookId,status,updatedAt',
  })
  await old.table('entities').add(legacy)
} finally {
  old.close()
}

const { db, p, book } = await persistenceTestEnvironment()
const { playTables } = await import('../src/data/visual-novel-tables.ts')
const { changeSceneDrafts, sceneDrafts, sceneDraftKey } = await import('../src/features/scene-drafts/drafts.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')

test('v8 upgrade leaves named manuscript drafts and exact text intact', async () => {
  assert.ok(db.verno >= 9)
  assert.deepEqual(await p.getEntity(legacy.id), legacy)
  assert.deepEqual(sceneDrafts(legacy).map(draft => draft.content), [legacy.content, 'Coffee'])
  for (const table of playTables(db)) assert.equal(await table.count(), 0)
})

async function addPlayable(scene) {
  return changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Demo' })
}

test('a private unplayed alternate requires a v5 envelope and survives import without a state row', async t => {
  const { book: owner, scene } = await book(t)
  const original = await p.readBookArchive(owner.id)
  const created = await addPlayable(scene)
  const rows = { ...original, entities: original.entities.map(row => row.id === scene.id ? created : row) }
  const error = /Visual Novel/
  const archive = encodeBookArchive(await p.readBookArchive(owner.id))
  const header = new DataView(await archive.slice(0, 12).arrayBuffer())
  const metadata = JSON.parse(await archive.slice(12, 12 + header.getUint32(8)).text())
  assert.equal(metadata.version, 5)
  assert.deepEqual(metadata.visualNovel.states, [])
  const copy = copyBookArchive(await decodeBookArchive(archive))
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  const [imported] = await p.listEntitiesByBook(copy.bookId, 'scene')
  assert.deepEqual(sceneDrafts(imported), sceneDrafts(created))
  for (const table of playTables(db)) assert.equal(await table.where('bookId').equals(copy.bookId).count(), 0)
  assert.throws(() => encodeBookArchive(rows), error)
  assert.throws(() => copyBookArchive(rows), error)
  await assert.rejects(p.writeBookArchive(rows), error)
  await changeSceneDrafts(created, { type: 'delete', id: sceneDrafts(created)[1].id })
  const restored = await p.readBookArchive(owner.id)
  assert.ok(encodeBookArchive(restored).size > 0)
})

async function seedStores(scene, draftId) {
  const key = sceneDraftKey(scene, draftId)
  for (const table of playTables(db)) {
    await table.add({ ...key, id: crypto.randomUUID(), revision: 1, headTurnId: 'head', turnId: 'head', elementIndex: 0, requestId: 'shot' })
  }
  return [key.bookId, key.sceneId, key.draftId]
}

async function expectRows(key, count) {
  for (const table of playTables(db)) {
    assert.equal(await table.where('[bookId+sceneId+draftId]').equals(key).count(), count, table.name)
  }
}

test('draft, subtree, scene and Book removal clear only the matching play data', async t => {
  const first = await book(t)
  const second = await book(t)
  const created = await addPlayable(await addPlayable(first.scene))
  const [, a, b] = sceneDrafts(created)
  const one = await seedStores(created, a.id)
  const two = await seedStores(created, b.id)
  const third = await p.createStructuralEntity('scene', first.book.id, first.chapter.id)
  const other = await seedStores(third, 'original')
  const separate = await seedStores(second.scene, 'original')
  await changeSceneDrafts(created, { type: 'delete', id: a.id, expectedPlay: { revision: 1, headTurnId: 'head' } })
  await expectRows(one, 0)
  await expectRows(two, 1)
  await p.deleteEntity(third.id)
  await expectRows(other, 0)
  await expectRows(two, 1)
  await p.deleteEntityTree(first.chapter.id)
  await expectRows(two, 0)
  await expectRows(separate, 1)
  await p.deleteEntityTree(second.book.id)
  await expectRows(separate, 0)
})
