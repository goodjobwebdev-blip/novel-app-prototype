import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { saveSyncConnection, replaceConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')

test('a cloud pull replaces only the selected book’s history without loading unrelated draft snapshots', async t => {
  const { book: { id }, scene } = await book(t)
  const other = await book(t)
  const unrelated = new Set()
  for (let i = 0; i < 6; i++) {
    const row = await p.createSnapshot(other.scene.id, 'manual', 'Another book ' + i)
    unrelated.add(row.id)
  }
  const retained = await p.createSnapshot(scene.id, 'manual', 'Earlier text')
  const remote = encodeBookArchive(await p.readBookArchive(id))
  const removed = await p.createSnapshot(scene.id, 'manual', 'Other local text')
  const localContentHash = await archiveContentHash(encodeBookArchive(await p.readBookArchive(id)))
  const link = { bookId: id, remoteBookId: id, endpoint: 'https://sync.invalid', createdAt: 1, updatedAt: 1 }
  const state = { bookId: id, status: 'synced', remoteETag: 'r1', updatedAt: 1, localContentHash }
  await saveSyncConnection(link, state)
  const next = { ...state, remoteETag: 'r2', localContentHash: await archiveContentHash(remote) }

  let otherReads = 0
  const observe = row => {
    if (row && unrelated.has(row.id)) otherReads++
    return row
  }
  const snapshots = db.table('snapshots')
  snapshots.hook('reading', observe)
  try {
    assert.equal(await replaceConnectedBookArchive(id, await decodeBookArchive(remote), next, {
      expectedLocalHash: localContentHash, expectedLink: link, expectedState: state,
    }), 'replaced')
  } finally {
    snapshots.hook('reading').unsubscribe(observe)
  }
  assert.equal(otherReads, 0)
  assert.equal((await p.readSnapshot(retained.id)).content, retained.content)
  assert.equal(await p.readSnapshot(removed.id), undefined)
  assert.deepEqual(new Set((await p.listSnapshots(other.scene.id)).map(row => row.id)), unrelated)
})
