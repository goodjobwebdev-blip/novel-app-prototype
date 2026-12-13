import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { book, p, db } = await persistenceTestEnvironment()
const { cascadeAutomaticCodexDependencies } = await import('../src/features/codex/codex-dependency-cascade.ts')
const { createWorld, setBookWorld, setWorldEntryHidden, moveEntryToWorld, copyWorldEntryToBook } = await import('../src/features/worlds/world-service.ts')
const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { exportWorldArchiveBlob, importWorldArchiveBlob } = await import('../src/data/world-archive.ts')
const { writeConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')

const visual = { includeWithSource: false, color: '#667799' }

test('visual links opt out atomically, legacy links still cascade and styling preserves both choices', async t => {
  const { book: { id } } = await book(t)
  const john = await p.createCodexEntry(id, 'John')
  const michael = await p.createCodexEntry(id, 'Michael')
  const company = await p.createCodexEntry(id, 'Company', 'Group')
  const existing = await p.createCodexDependency(id, john.id, michael.id, 'Brother of')
  const mapped = await p.createCodexDependency(id, john.id, company.id, ' Works for ', visual)
  assert.equal(existing.includeWithSource, true)
  assert.equal(existing.color, undefined)
  assert.equal(mapped.includeWithSource, false)
  assert.equal(mapped.relationLabel, 'Works for')
  const cascaded = async () => cascadeAutomaticCodexDependencies(
    [john], [john, michael, company], await p.listCodexDependencies(id),
  ).map(item => item.entry.id)
  assert.deepEqual(await cascaded(), [michael.id])

  await p.updateCodexDependency(existing.id, { color: '#883344', relationLabel: 'Sibling of' }, id)
  await p.updateCodexDependency(mapped.id, { color: '#228866', relationLabel: ' Runs ' }, id)
  db.close()
  await db.open()
  const [shared] = await p.listIncomingCodexDependencies(id, michael.id)
  const [visible] = await p.listIncomingCodexDependencies(id, company.id)
  assert.equal(shared.includeWithSource, true)
  assert.equal(shared.color, '#883344')
  assert.equal(visible.includeWithSource, false)
  assert.equal(visible.color, '#228866')
  assert.equal(visible.relationLabel, 'Runs')
  assert.deepEqual(await cascaded(), [michael.id])

  // The writer toggles inclusion in metadata while a map edit waits for the lock.
  const saved = await withTransactionPaused(t, db,
    () => p.updateCodexDependency(mapped.id, { relationLabel: 'Owns' }, id),
    () => p.updateCodexDependency(mapped.id, { includeWithSource: true }))
  assert.equal(saved.includeWithSource, true)
  assert.equal(saved.color, '#228866')
  const reset = await p.updateCodexDependency(mapped.id, { color: null }, id)
  assert.equal(reset.color, undefined)
  assert.equal(reset.includeWithSource, true)
  assert.equal(reset.relationLabel, 'Owns')
})

test('a concurrent duplicate cannot overwrite a dependency, and the reverse direction is independent', async t => {
  const { book: { id } } = await book(t)
  const source = await p.createCodexEntry(id, 'Sarah')
  const target = await p.createCodexEntry(id, 'Robert')
  await assert.rejects(withTransactionPaused(t, db,
    () => p.createCodexDependency(id, source.id, target.id, 'Child of', visual),
    () => p.createCodexDependency(id, source.id, target.id, 'Daughter of')), /already exists/)
  const reverse = await p.createCodexDependency(id, target.id, source.id, 'Father of', visual)
  await assert.rejects(p.createCodexDependency(id, source.id, source.id, '', visual), /itself/)
  await assert.rejects(p.updateCodexDependency(reverse.id, { color: 'url(#paint)' }, id), /color/)
  const outgoing = await p.listOutgoingCodexDependencies(id, source.id)
  assert.equal(outgoing.length, 1)
  assert.equal(outgoing[0].relationLabel, 'Daughter of')
  assert.equal(outgoing[0].includeWithSource, true)
  assert.equal(outgoing[0].color, undefined)
  assert.deepEqual(await p.listIncomingCodexDependencies(id, source.id), [reverse])
  await p.archiveCodexEntry(target.id)
  await assert.rejects(p.createCodexDependency(id, target.id, source.id, '', visual), /Restore/)
  await assert.rejects(p.updateCodexDependency(reverse.id, { color: null }, id), /archived/)
  await assert.rejects(p.updateCodexDependency(outgoing[0].id, { color: null }, id), /archived/)
  await p.deleteEntityTree(target.id)
  await assert.rejects(p.updateCodexDependency(reverse.id, { color: null }, id), /no longer exists/)
  await assert.rejects(p.createCodexDependency(id, source.id, target.id, '', visual), /not available/)
  assert.equal((await p.listCodexDependencies(id)).length, 0)
})

test('shared edges retain World ownership and respect current Book visibility at save time', async t => {
  const { book: first } = await book(t)
  const { book: second } = await book(t)
  const world = await createWorld('Shared canon')
  await setBookWorld(first.id, world.id)
  const a = await p.createCodexEntry(world.id, 'A')
  const b = await p.createCodexEntry(world.id, 'B')
  const local = await p.createCodexEntry(first.id, 'Local')
  const edge = await p.createCodexDependency(first.id, a.id, b.id, 'Knows', visual)
  assert.equal(edge.bookId, world.id)
  await assert.rejects(p.updateCodexDependency(edge.id, { color: null }, second.id), /available/)
  await assert.rejects(p.createCodexDependency(first.id, a.id, local.id, '', visual), /available/)
  await setBookWorld(second.id, world.id)
  await setWorldEntryHidden(first.id, b.id, true)
  assert.equal((await p.listCodexDependencies(first.id)).length, 0)
  await assert.rejects(p.updateCodexDependency(edge.id, { color: null }, first.id), /available/)
  await assert.rejects(p.createCodexDependency(first.id, local.id, b.id, '', visual), /available/)
  assert.deepEqual(await p.listCodexDependencies(second.id), [edge])
  const backup = await exportWorldArchiveBlob(world.id)
  const changed = await p.updateCodexDependency(edge.id, { color: '#557744' }, second.id)
  assert.deepEqual(await p.listCodexDependencies(world.id), [changed])
  const expectedLocalHash = await archiveContentHash(await exportWorldArchiveBlob(world.id))
  assert.equal((await importWorldArchiveBlob(backup, { expectedLocalHash })).kind, 'imported')
  assert.deepEqual(await p.listCodexDependencies(second.id), [edge])
})

test('a transfer to the World cannot redirect a pending Book relationship write to every linked Book', async t => {
  const { book: first } = await book(t)
  const { book: second } = await book(t)
  const world = await createWorld('Two books')
  await setBookWorld(first.id, world.id)
  await setBookWorld(second.id, world.id)
  const local = await p.createCodexEntry(first.id, 'Local')
  const target = await p.createCodexEntry(world.id, 'Shared')
  const other = await p.createCodexEntry(world.id, 'Other')
  const expected = await p.createCodexDependency(first.id, local.id, target.id, 'Known link', visual)
  const review = { workspaceId: first.id, expected, from: 'map' }
  await assert.rejects(withTransactionPaused(t, db,
    () => p.updateCodexDependency(expected.id, { relationLabel: 'Private draft' }, review),
    () => moveEntryToWorld(first.id, local.id)), /relationship changed/)
  await assert.rejects(p.createCodexDependency(first.id, local.id, other.id, 'Private lead',
    { ...visual, expectedSourceOwnerId: first.id }), /changed owner/)
  await assert.rejects(p.removeCodexDependency(expected.id, { ...review, from: 'article' }), /relationship changed/)
  assert.deepEqual(await p.listCodexDependencies(second.id), [{ ...expected, bookId: world.id }])
  const copy = await copyWorldEntryToBook(first.id, local.id)
  const [copied] = await p.listOutgoingCodexDependencies(first.id, copy.id)
  assert.equal(copied.bookId, first.id)
  assert.equal(copied.targetId, target.id)
  assert.equal(copied.relationLabel, expected.relationLabel)
  assert.equal(copied.color, visual.color)
  assert.equal(copied.includeWithSource, false)
})

test('map edits preserve simultaneous inclusion and color changes but reject competing changes to the same field', async t => {
  const { book: { id } } = await book(t)
  const source = await p.createCodexEntry(id, 'A')
  const target = await p.createCodexEntry(id, 'B')
  const expected = await p.createCodexDependency(id, source.id, target.id, 'Before', visual)
  const review = { workspaceId: id, expected, from: 'map' }
  await p.updateCodexDependency(expected.id, { color: '#abcdef', includeWithSource: true }, id)
  const saved = await p.updateCodexDependency(expected.id, { relationLabel: 'New' }, review)
  assert.equal(saved.includeWithSource, true)
  assert.equal(saved.color, '#abcdef')
  await assert.rejects(p.updateCodexDependency(expected.id, { relationLabel: 'Stale' }, review), /relationship changed/)
  await assert.rejects(p.updateCodexDependency(expected.id, { color: null }, review), /relationship changed/)
  assert.deepEqual(await p.listCodexDependencies(id), [saved])
})

test('only the source workspace can remove an orphaned relationship reviewed in the article', async t => {
  const { book: { id } } = await book(t)
  const { book: other } = await book(t)
  const source = await p.createCodexEntry(id, 'A')
  const target = await p.createCodexEntry(id, 'B')
  const expected = await p.createCodexDependency(id, source.id, target.id, 'Dangling edge', visual)
  const review = { workspaceId: id, expected, from: 'article' }
  // Simulate a legacy orphan. Normal deletion also removes the matching edges.
  await db.table('entities').delete(target.id)
  await assert.rejects(p.removeCodexDependency(expected.id, { ...review, workspaceId: other.id }), /available/)
  await assert.rejects(p.removeCodexDependency(expected.id, { ...review, expected: { ...expected, targetId: 'stale' } }), /changed/)
  assert.equal((await db.table('codexDependencies').get(expected.id)).relationLabel, 'Dangling edge')
  await p.removeCodexDependency(expected.id, review)
  assert.equal(await db.table('codexDependencies').get(expected.id), undefined)
})

test('Book backup, duplicate and connected import retain visual and legacy relationships', async t => {
  const { book: { id } } = await book(t)
  const source = await p.createCodexEntry(id, 'Mira')
  const target = await p.createCodexEntry(id, 'Harbor', 'Place')
  const edge = await p.createCodexDependency(id, source.id, target.id, 'Visits', visual)
  await p.createCodexDependency(id, target.id, source.id)
  const portable = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id)))
  const copy = copyBookArchive(portable)
  await p.writeBookArchive(copy.data)
  t.after(() => p.deleteEntityTree(copy.bookId))
  const saved = await p.listCodexDependencies(copy.bookId)
  const mapped = saved.find(row => row.relationLabel === 'Visits')
  assert.notEqual(mapped.id, edge.id)
  assert.equal(mapped.color, visual.color)
  assert.equal(mapped.includeWithSource, false)
  assert.equal((await p.getEntity(mapped.sourceId)).title, source.title)
  assert.equal((await p.getEntity(mapped.targetId)).title, target.title)
  const legacy = saved.find(row => row.sourceId === mapped.targetId)
  assert.equal(legacy.color, undefined)
  assert.equal(legacy.includeWithSource, true)

  await p.deleteEntityTree(id)
  await writeConnectedBookArchive(portable,
    { bookId: id, remoteBookId: 'remote', endpoint: 'https://sync.test', createdAt: 1, updatedAt: 1 },
    { bookId: id, status: 'synced', remoteETag: '1', localContentHash: 'hash', updatedAt: 1 })
  assert.deepEqual(await p.listOutgoingCodexDependencies(id, source.id), [edge])
})
