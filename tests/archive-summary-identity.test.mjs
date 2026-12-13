import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { createWorld, setBookWorld, deleteWorld } = await import('../src/features/worlds/world-service.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')
const { writeConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')

test('a connected Book opens and renames its detached World summary without duplicating it or losing history', async t => {
  const { book: { id: bookId } } = await book(t)
  const world = await createWorld('Shared lore')
  t.after(async () => {
    for (const entry of await p.listEntitiesByBook(world.id, 'codexEntry')) await p.deleteEntityTree(entry.id)
    await deleteWorld(world.id)
  })
  await setBookWorld(bookId, world.id)
  const entry = await p.createCodexEntry(world.id, 'Mara')
  const summary = await p.getOrCreateSummary(entry)
  await p.saveSummaryContent(summary.id, 'Original summary', entry.updatedAt)
  await p.createSnapshot(summary.id, 'manual', 'Earlier summary')
  const data = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
  const expectedId = data.entities.find(row => row.type === 'summary').id
  await p.deleteEntityTree(bookId)
  const link = { bookId, remoteBookId: bookId, endpoint: 'https://sync.invalid', createdAt: 1, updatedAt: 1 }
  const state = { bookId, status: 'synced', remoteETag: 'r1', updatedAt: 1, localContentHash: 'pending' }
  await writeConnectedBookArchive(data, link, state)
  const [detached] = await p.listEntitiesByBook(bookId, 'codexEntry')
  const restored = await p.getOrCreateSummary(detached)
  assert.equal(restored.id, expectedId)
  assert.equal(restored.content, 'Original summary')
  assert.equal((await p.listSnapshots(restored.id))[0].content, 'Earlier summary')
  await p.renameEntity(detached.id, 'Rin')
  assert.equal((await p.getEntity(restored.id)).title, 'Rin summary')
  assert.equal((await p.getEntity(summary.id)).title, 'Mara summary')
  const backup = await p.readBookArchive(bookId)
  assert.equal(backup.entities.filter(row => row.type === 'summary').length, 1)
  const copied = copyBookArchive(backup)
  t.after(() => p.deleteEntityTree(copied.bookId))
  await p.writeBookArchive(copied.data)
  const [copiedEntry] = await p.listEntitiesByBook(copied.bookId, 'codexEntry')
  assert.equal((await p.getOrCreateSummary(copiedEntry)).content, 'Original summary')
})

test('an occupied summary ID cannot overwrite a Note owned by a different Book', async t => {
  const { scene } = await book(t)
  const { book: other } = await book(t)
  const id = 'summary-' + scene.id
  await db.table('entities').add({
    id, type: 'note', bookId: other.id, parentId: other.id, title: 'Private', content: 'Keep me', createdAt: 1, updatedAt: 1,
  })
  await assert.rejects(p.getOrCreateSummary(scene), /different document/)
  assert.equal((await p.getEntity(id)).content, 'Keep me')
  assert.equal((await p.getEntity(id)).bookId, other.id)
})

test('ambiguous imported summaries keep both versions and refuse a silent choice', async t => {
  const { book: owner } = await book(t)
  const entry = await p.createCodexEntry(owner.id)
  const original = await p.getOrCreateSummary(entry)
  await db.table('entities').add({ ...original, id: 'legacy-summary', content: 'An earlier version' })
  await assert.rejects(p.getOrCreateSummary(entry), /conflicting summaries/)
  assert.equal((await p.getEntity('legacy-summary')).content, 'An earlier version')
  assert.equal((await p.getEntity(original.id)).content, '')
})
