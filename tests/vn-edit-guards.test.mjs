import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { changeSceneDrafts, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const conflict = { code: 'DOCUMENT_CONFLICT' }
const add = scene => changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Play' })
const promote = (scene, id) => changeSceneDrafts(scene, { type: 'promote', id })

test('snapshot, Chat beat and document writes reject a playable main even with a matching empty baseline', async t => {
  const { scene } = await book(t)
  const snapshot = await p.createSnapshot(scene.id, 'manual', 'Earlier prose')
  const row = await add(scene)
  const main = await promote(row, sceneDrafts(row)[1].id)
  const before = await p.listSnapshots(scene.id)
  await assert.rejects(p.saveDocumentContent(scene.id, 'Late text', main), conflict)
  await assert.rejects(p.saveDocumentContent(scene.id, ''), conflict)
  await assert.rejects(p.createSnapshot(scene.id, 'generation'), conflict)
  await assert.rejects(p.restoreSnapshot(snapshot.id), conflict)
  await assert.rejects(p.applyChatManagementChange(scene.bookId, scene.id,
    { kind: 'beat', action: 'create', text: 'Open the door', beatId: 'one' }), conflict)
  assert.deepEqual(await p.getEntity(scene.id), main)
  assert.deepEqual(await p.listSnapshots(scene.id), before)

  const restored = await promote(main, 'original')
  assert.equal(restored.content, '')
  assert.equal((await p.restoreSnapshot(snapshot.id)).content, 'Earlier prose')
})

test('queued writes must recheck the main format under the write lock', async t => {
  const { scene } = await book(t)
  const row = await add(scene)
  const id = sceneDrafts(row)[1].id
  await assert.rejects(withTransactionPaused(t, db,
    () => p.saveDocumentContent(scene.id, 'Stale prose'),
    () => promote(row, id)), conflict)
  const current = await p.getEntity(scene.id)
  assert.equal(current.content, '')
  assert.equal(sceneDrafts(current)[0].id, id)
})
