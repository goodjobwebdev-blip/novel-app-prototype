import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { changeSceneDrafts, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')

test('a queued restore refuses a newer edit and leaves snapshot history alone', async t => {
  const { scene } = await book(t)
  const target = await p.createSnapshot(scene.id, 'manual', 'Earlier prose')
  await p.saveDocumentContent(scene.id, 'Current prose')
  await assert.rejects(withTransactionPaused(t, db,
    () => p.restoreSnapshot(target.id),
    () => p.saveDocumentContent(scene.id, 'Saved in another tab'),
  ), { code: 'DOCUMENT_CONFLICT' })
  assert.equal((await p.getEntity(scene.id)).content, 'Saved in another tab')
  assert.deepEqual((await p.listSnapshots(scene.id)).map(row => row.id), [target.id])
})

test('promoting a draft with identical text invalidates an in-flight restore', async t => {
  const { scene } = await book(t)
  const target = await p.createSnapshot(scene.id, 'manual', 'Earlier prose')
  const saved = await p.saveDocumentContent(scene.id, 'Identical prose')
  const both = await changeSceneDrafts(saved, { type: 'create', name: 'Evening', fromId: 'original' })
  const id = sceneDrafts(both)[1].id
  await assert.rejects(withTransactionPaused(t, db,
    () => p.restoreSnapshot(target.id),
    () => changeSceneDrafts(both, { type: 'promote', id }),
  ), { code: 'DOCUMENT_CONFLICT' })
  const [main, alternate] = sceneDrafts(await p.getEntity(scene.id))
  assert.equal(main.id, id)
  assert.equal(main.content, 'Identical prose')
  assert.equal(alternate.content, 'Identical prose')
})

test('the manual recovery point survives pruning even when the newest autosave matches it', async t => {
  const { scene } = await book(t)
  const target = await p.createSnapshot(scene.id, 'manual', 'Earlier prose')
  await p.saveDocumentContent(scene.id, 'Latest prose')
  const auto = await p.createSnapshot(scene.id, 'autosave')
  await db.table('snapshots').update(target.id, { createdAt: auto.createdAt - 1 })
  assert.equal((await p.restoreSnapshot(target.id)).content, 'Earlier prose')
  await p.pruneSnapshots(scene.id, Date.now() + 31 * 86400000)
  const saved = (await p.listSnapshots(scene.id)).find(row => row.content === 'Latest prose')
  assert.equal(saved?.reason, 'manual')
  assert.equal((await p.restoreSnapshot(saved.id)).content, 'Latest prose')
})

test('a removed recovery source cannot be applied after waiting for the lock', async t => {
  const { scene } = await book(t)
  const target = await p.createSnapshot(scene.id, 'manual', 'Earlier prose')
  await p.saveDocumentContent(scene.id, 'Keep this')
  await assert.rejects(withTransactionPaused(t, db,
    () => p.restoreSnapshot(target.id),
    () => db.table('snapshots').delete(target.id),
  ), { code: 'DOCUMENT_CONFLICT' })
  assert.equal((await p.getEntity(scene.id)).content, 'Keep this')
  assert.equal((await p.listSnapshots(scene.id)).length, 0)
})

test('if the document write fails, the new point and retention changes roll back too', async t => {
  const { scene } = await book(t)
  const target = await p.createSnapshot(scene.id, 'manual', 'Earlier prose')
  await p.saveDocumentContent(scene.id, 'Keep this')
  const auto = await p.createSnapshot(scene.id, 'autosave', 'Old autosave')
  await db.table('snapshots').update(auto.id, { createdAt: 1 })
  const fail = (_changes, id) => {
    if (id === scene.id) throw new Error('Simulated storage failure')
  }
  const entities = db.table('entities')
  entities.hook('updating', fail)
  try {
    await assert.rejects(p.restoreSnapshot(target.id), /Simulated storage failure/)
  } finally {
    entities.hook('updating').unsubscribe(fail)
  }
  assert.equal((await p.getEntity(scene.id)).content, 'Keep this')
  assert.deepEqual((await p.listSnapshots(scene.id)).map(row => row.id), [target.id, auto.id])
})
