import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'

const { persistenceTestEnvironment, withTransactionPaused } = await import('./persistence-test-fixture.mjs')
const { p, db, book } = await persistenceTestEnvironment()
const { planPlaceholderReplacement } = await import('../src/features/placeholders/placeholder-book.ts')
const { commitPlaceholderPlan } = await import('../src/features/placeholders/placeholder-batch.ts')

const { changeSceneDrafts, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')

const current = () => true
const text = async id => (await p.getEntity(id)).content
const marker = '[[tavern name]]'
async function fixture(t) {
  const { book: { id }, chapter, scene } = await book(t)
  const next = await p.createStructuralEntity('scene', id, chapter.id, 'Return')
  const first = await p.saveDocumentContent(scene.id, `Enter ${marker}. Leave ${marker}.`)
  const second = await p.saveDocumentContent(next.id, `Back at ${marker} with [[a stranger]].`)
  const plan = planPlaceholderReplacement(id, await p.listEntitiesByBook(id), 'tavern name', 'The Fox')
  return { id, chapter, first, second, plan }
}

test('confirmed replacements use scene saves, preserve book boundaries and replay only the original edits', async t => {
  const { id, chapter, first, second, plan } = await fixture(t)
  const other = await book(t)
  const note = await p.createNote(id)
  await p.saveDocumentContent(note.id, marker)
  await p.saveDocumentContent(other.scene.id, marker)
  await p.saveOutlinePlan(id, first.id, { planDescription: 'Meet the keeper' })

  assert.equal(plan.count, 3)
  const saved = await commitPlaceholderPlan(plan, current)
  assert.equal(saved.length, 2)
  assert.equal(saved[0].planDescription, 'Meet the keeper')
  assert.ok(saved[0].updatedAt > first.updatedAt)
  assert.equal(await text(first.id), 'Enter The Fox. Leave The Fox.')
  assert.equal(await text(second.id), 'Back at The Fox with [[a stranger]].')
  assert.equal(await text(other.scene.id), marker)
  assert.equal(await text(note.id), marker)

  const added = await p.createStructuralEntity('scene', id, chapter.id)
  await p.saveDocumentContent(added.id, marker)
  await commitPlaceholderPlan(plan, current, 'undo')
  assert.equal(await text(first.id), first.content)
  assert.equal(await text(second.id), second.content)
  await commitPlaceholderPlan(plan, current, 'redo')
  assert.equal(await text(first.id), saved[0].content)
  assert.equal(await text(second.id), saved[1].content)
  assert.equal(await text(added.id), marker)
})

test('a new matching scene queued before the lock invalidates confirmation without partial writes', async t => {
  const { id, chapter, first, second, plan } = await fixture(t)
  const added = await p.createStructuralEntity('scene', id, chapter.id)
  await assert.rejects(withTransactionPaused(t, db,
    () => commitPlaceholderPlan(plan, current),
    () => p.saveDocumentContent(added.id, marker),
  ), /manuscript changed/i)
  assert.equal(await text(first.id), first.content)
  assert.equal(await text(second.id), second.content)
  assert.equal(await text(added.id), marker)
})

test('rejects stale drafts, mismatched replacements and scenes from another book', async t => {
  const { first, second, plan } = await fixture(t)
  const other = await book(t)
  await p.saveDocumentContent(other.scene.id, second.content)
  await assert.rejects(commitPlaceholderPlan({ ...plan, replacement: 'The Bell' }, current), /changed/i)
  const changes = [plan.changes[0], { ...plan.changes[1], sceneId: other.scene.id }]
  await assert.rejects(commitPlaceholderPlan({ ...plan, changes }, current, 'redo'), /changed/i)
  assert.equal(await text(other.scene.id), second.content)
  await p.saveDocumentContent(second.id, second.content + ' Later.')
  await assert.rejects(commitPlaceholderPlan(plan, current), /changed/i)
  assert.equal(await text(first.id), first.content)
  assert.equal(await text(second.id), second.content + ' Later.')
})

test('undo and redo stop before overwriting newer prose in any affected scene', async t => {
  const { first, second, plan } = await fixture(t)
  const saved = await commitPlaceholderPlan(plan, current)
  await p.saveDocumentContent(second.id, 'New ending.')
  await assert.rejects(commitPlaceholderPlan(plan, current, 'undo'), /changed/i)
  assert.equal(await text(first.id), saved[0].content)
  assert.equal(await text(second.id), 'New ending.')
  await p.saveDocumentContent(second.id, saved[1].content)
  await commitPlaceholderPlan(plan, current, 'undo')
  await p.saveDocumentContent(second.id, 'New ending.')
  await assert.rejects(commitPlaceholderPlan(plan, current, 'redo'), /changed/i)
  assert.equal(await text(first.id), first.content)
  assert.equal(await text(second.id), 'New ending.')
})

test('losing editor ownership during a nested save rolls back the entire transaction', async t => {
  const { first, second, plan } = await fixture(t)
  let active = true
  const entities = db.table('entities')
  const onUpdate = (_changes, id) => { if (id === first.id) active = false }
  entities.hook('updating', onUpdate)
  t.after(() => entities.hook('updating').unsubscribe(onUpdate))
  await assert.rejects(commitPlaceholderPlan(plan, () => active), /active book or editor/i)
  assert.equal(active, false)
  assert.equal(await text(first.id), first.content)
  assert.equal((await p.getEntity(first.id)).updatedAt, first.updatedAt)
  assert.equal(await text(second.id), second.content)
})

for (const direction of ['apply', 'undo', 'redo']) {
  test(direction + ' rejects a concurrent promotion of identical prose in another scene', async t => {
    const { first, second, plan } = await fixture(t)
    if (direction !== 'apply') await commitPlaceholderPlan(plan, current)
    if (direction === 'redo') await commitPlaceholderPlan(plan, current, 'undo')
    const original = await p.getEntity(second.id)
    const copied = await changeSceneDrafts(original, { type: 'create', name: 'Same text', fromId: 'original' })
    const before = await text(first.id)
    const id = sceneDrafts(copied)[1].id
    await assert.rejects(withTransactionPaused(t, db,
      () => commitPlaceholderPlan(plan, current, direction),
      () => changeSceneDrafts(copied, { type: 'promote', id }),
    ), /manuscript changed/i)
    assert.equal(await text(first.id), before, 'The first scene was not partially edited')
    const drafts = sceneDrafts(await p.getEntity(second.id))
    assert.equal(drafts[0].id, id)
    assert.deepEqual(drafts.map(draft => draft.content), [original.content, original.content])
  })
}

test('creating a sibling draft keeps a plan valid, but switching away and back invalidates replay', async t => {
  const { first, second, plan } = await fixture(t)
  const copy = await changeSceneDrafts(second, { type: 'create', name: 'Other', fromId: 'original' })
  const saved = await commitPlaceholderPlan(plan, current)
  const promoted = await changeSceneDrafts(saved[1], { type: 'promote', id: sceneDrafts(copy)[1].id })
  await changeSceneDrafts(promoted, { type: 'promote', id: 'original' })
  await assert.rejects(commitPlaceholderPlan(plan, current, 'undo'), /manuscript changed/i)
  assert.equal(await text(first.id), saved[0].content)
  assert.equal(await text(second.id), saved[1].content)
})
