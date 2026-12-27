import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'

const { persistenceTestEnvironment, withTransactionPaused, structuralRows } = await import('./persistence-test-fixture.mjs')
const { p, db, book } = await persistenceTestEnvironment()

const metadataCases = [
  {
    name: 'rename',
    mutate: id => p.renameEntity(id, '  Renamed entry  '),
    check: entity => assert.equal(entity.title, 'Renamed entry'),
  },
  {
    name: 'archive',
    mutate: id => p.archiveCodexEntry(id),
    check: entity => assert.equal(p.isCodexEntryArchived(entity), true),
  },
  {
    name: 'restore',
    prepare: id => p.archiveCodexEntry(id),
    mutate: id => p.restoreCodexEntry(id),
    check: entity => {
      assert.equal(p.isCodexEntryArchived(entity), false)
      assert.equal(Object.hasOwn(entity, 'archivedAt'), false)
    },
  },
  {
    name: 'category',
    mutate: id => p.updateCodexCategory(id, 'Place'),
    check: entity => {
      assert.equal(entity.category, 'Place')
      assert.equal(entity.typeId, 'lore-place')
    },
  },
  {
    name: 'summary preference',
    mutate: id => p.updateCodexSummaryPreference(id, true),
    check: entity => assert.equal(entity.preferSummaryForContext, true),
  },
  {
    name: 'automatic triggers',
    mutate: id => p.updateCodexAutoIncludeTriggers(id, ['  Silver   Gate ', 'silver gate', '', 'Moon']),
    check: entity => assert.deepEqual(entity.autoIncludeTriggers, ['Silver Gate', 'Moon']),
  },
]

function metadata(entity) {
  return {
    title: entity.title, category: entity.category, typeId: entity.typeId,
    archivedAt: entity.archivedAt, preferSummaryForContext: entity.preferSummaryForContext,
    autoIncludeTriggers: entity.autoIncludeTriggers,
  }
}

for (const scenario of metadataCases) {
  for (const paused of ['metadata', 'content']) {
    test(`${scenario.name} and content both survive when ${paused} waits for its write transaction`, async t => {
      const f = await book(t)
      const entry = await p.createCodexEntry(f.book.id, 'Original entry', 'Character')
      await p.saveDocumentContent(entry.id, 'Original body')
      await scenario.prepare?.(entry.id)
      const summary = await p.getOrCreateSummary(await p.getEntity(entry.id))
      await p.saveSummaryContent(summary.id, 'Existing summary body', 1)
      const before = await p.getEntity(entry.id)
      let metadataResult
      const changeMetadata = async () => { metadataResult = await scenario.mutate(entry.id); return metadataResult }
      const changeContent = () => p.saveDocumentContent(entry.id, 'Latest body committed during the race')
      await withTransactionPaused(t, db,
        paused === 'metadata' ? changeMetadata : changeContent,
        paused === 'metadata' ? changeContent : changeMetadata,
      )
      const saved = await p.getEntity(entry.id)
      assert.equal(saved.content, 'Latest body committed during the race')
      scenario.check(saved)
      assert.deepEqual(metadata(saved), metadata(metadataResult), 'The content write preserves all committed metadata fields')
      assert.equal(saved.id, before.id)
      assert.equal(saved.bookId, before.bookId)
      assert.equal(saved.parentId, before.parentId)
      assert.equal(saved.createdAt, before.createdAt)
      assert.equal(saved.codexStatus, before.codexStatus)
      assert.equal(typeof saved.sourceRevision, 'number')
      const savedSummary = await p.getEntity(summary.id)
      assert.equal(savedSummary.content, 'Existing summary body')
      assert.equal(savedSummary.title, `${saved.title} summary`)
    })
  }
}

test('scene rename and body save both survive an overlapping rename', async t => {
  const f = await book(t)
  const summary = await p.getOrCreateSummary(f.scene)
  await withTransactionPaused(t, db,
    () => p.renameEntity(f.scene.id, 'Renamed scene'),
    () => p.saveDocumentContent(f.scene.id, 'Latest scene prose'),
  )
  const scene = await p.getEntity(f.scene.id)
  assert.equal(scene.content, 'Latest scene prose')
  assert.equal(scene.title, 'Renamed scene')
  assert.equal((await p.getEntity(summary.id)).title, 'Renamed scene summary')
})

test('structural move preserves the latest bodies of both swapped siblings', async t => {
  const f = await book(t)
  const second = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'Second scene')
  await withTransactionPaused(t, db,
    () => p.moveStructuralEntity(f.scene.id, 1),
    async () => {
      await p.saveDocumentContent(f.scene.id, 'First latest body')
      await p.saveDocumentContent(second.id, 'Second latest body')
      await p.renameEntity(second.id, 'Renamed second scene')
    },
  )
  assert.deepEqual(await structuralRows(p, [f.scene.id, second.id]), [
    { id: f.scene.id, parentId: f.chapter.id, order: 1, content: 'First latest body', title: f.scene.title },
    { id: second.id, parentId: f.chapter.id, order: 0, content: 'Second latest body', title: 'Renamed second scene' },
  ])
  await p.moveStructuralEntity(f.scene.id, -1)
  assert.deepEqual((await structuralRows(p, [f.scene.id, second.id])).map(row => row.order), [0, 1])
  assert.equal((await p.getEntity(second.id)).content, 'Second latest body')
})

test('same-parent placement reorders every sibling without replacing their latest bodies', async t => {
  const f = await book(t)
  const second = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'Second scene')
  const third = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'Third scene')
  const ids = [f.scene.id, second.id, third.id]
  await withTransactionPaused(t, db,
    () => p.placeStructuralEntity(third.id, f.chapter.id, f.scene.id),
    async () => { for (const [index, id] of ids.entries()) await p.saveDocumentContent(id, `Latest body ${index}`) },
  )
  const rows = await structuralRows(p, ids)
  assert.deepEqual(rows.map(row => row.order), [1, 2, 0])
  assert.deepEqual(rows.map(row => row.parentId), ids.map(() => f.chapter.id))
  assert.deepEqual(rows.map(row => row.content), ['Latest body 0', 'Latest body 1', 'Latest body 2'])
})

test('reparenting preserves latest bodies in the moved, source and destination siblings', async t => {
  const f = await book(t)
  const sourceSibling = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'Source sibling')
  const destination = await p.createStructuralEntity('chapter', f.book.id, f.book.id, 'Destination chapter')
  const targetSibling = await p.createStructuralEntity('scene', f.book.id, destination.id, 'Target sibling')
  const ids = [f.scene.id, sourceSibling.id, targetSibling.id]
  const summary = await p.getOrCreateSummary(f.scene)
  await withTransactionPaused(t, db,
    () => p.placeStructuralEntity(f.scene.id, destination.id, targetSibling.id),
    async () => { for (const [index, id] of ids.entries()) await p.saveDocumentContent(id, `Latest body ${index}`) },
  )
  const rows = await structuralRows(p, ids)
  assert.deepEqual(rows.map(row => row.parentId), [destination.id, f.chapter.id, destination.id])
  assert.deepEqual(rows.map(row => row.order), [0, 0, 1])
  assert.deepEqual(rows.map(row => row.content), ['Latest body 0', 'Latest body 1', 'Latest body 2'])
  assert.equal((await p.getEntity(summary.id)).parentId, f.scene.id, 'The summary remains attached to its moved source')
})

test('a body save waiting for its transaction preserves a committed reparent', async t => {
  const f = await book(t)
  const destination = await p.createStructuralEntity('chapter', f.book.id, f.book.id, 'Destination chapter')
  const sibling = await p.createStructuralEntity('scene', f.book.id, destination.id, 'Destination sibling')
  await withTransactionPaused(t, db,
    () => p.saveDocumentContent(f.scene.id, 'Body saved after reparenting'),
    () => p.placeStructuralEntity(f.scene.id, destination.id),
  )
  const rows = await structuralRows(p, [sibling.id, f.scene.id])
  assert.deepEqual(rows.map(row => row.parentId), [destination.id, destination.id])
  assert.deepEqual(rows.map(row => row.order), [0, 1])
  assert.equal(rows[1].content, 'Body saved after reparenting')
})

test('placing scenes retains current scene summaries, invalidates affected chapters and acts, and skips a no-op', async t => {
  const f = await book(t)
  const { buildSummarySource, getSummaryStateMap } = await import('../src/features/writing/summary-service.ts')
  const actA = await p.createStructuralEntity('act', f.book.id, f.book.id, 'Departure')
  const actB = await p.createStructuralEntity('act', f.book.id, f.book.id, 'Return')
  await p.placeStructuralEntity(f.chapter.id, actA.id)
  const destination = await p.createStructuralEntity('chapter', f.book.id, actB.id, 'After')
  const moved = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'Crossing')
  const shifted = await p.createStructuralEntity('scene', f.book.id, destination.id, 'Landing')
  const stale = await p.createStructuralEntity('scene', f.book.id, destination.id, 'Reunion')
  async function summarize(source) {
    const summary = await p.getOrCreateSummary(source)
    await p.saveSummaryContent(summary.id, 'Summarized passage', (await buildSummarySource(source.id)).sourceRevision)
  }
  for (const source of [f.scene, moved, shifted, stale]) await summarize(source)
  await p.saveDocumentContent(stale.id, 'New prose awaiting summary')
  for (const source of [f.chapter, destination, actA, actB]) await summarize(source)
  const revisionsBefore = await getSummaryStateMap(f.book.id)
  for (const source of [f.chapter, destination, actA, actB]) assert.equal(revisionsBefore[source.id], 'current')
  const ids = [f.book.id, actA.id, actB.id, f.chapter.id, destination.id, f.scene.id, moved.id, shifted.id, stale.id]
  const revisions = async () => Object.fromEntries(await Promise.all(ids.map(async id => [id, (await p.getEntity(id)).updatedAt])))
  const before = await revisions()
  await p.placeStructuralEntity(moved.id, destination.id, shifted.id)
  const after = await revisions()
  assert.equal(after[f.scene.id], before[f.scene.id], 'Unchanged source sibling keeps its revision')
  assert.ok(after[moved.id] > before[moved.id] && after[shifted.id] > before[shifted.id], 'Moved and shifted scenes invalidate old Chat proposals')
  const states = await getSummaryStateMap(f.book.id)
  for (const source of [f.scene, moved, shifted]) assert.equal(states[source.id], 'current')
  for (const source of [stale, f.chapter, destination, actA, actB]) assert.equal(states[source.id], 'outdated')
  await p.placeStructuralEntity(moved.id, destination.id, shifted.id)
  assert.deepEqual(await revisions(), after, 'A no-op preserves all revisions including ancestors')
  await p.moveStructuralEntity(moved.id, 1)
  const reordered = await getSummaryStateMap(f.book.id)
  assert.equal(reordered[moved.id], 'current')
  assert.equal(reordered[shifted.id], 'current')
  await p.saveDocumentContent(moved.id, 'Revised after moving')
  assert.equal((await getSummaryStateMap(f.book.id))[moved.id], 'outdated')
})

test('editing or deleting a scene invalidates aggregate summaries even when a sibling is ahead of the clock', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const { buildSummarySource, getSummaryStateMap } = await import('../src/features/writing/summary-service.ts')
  const act = await p.createStructuralEntity('act', id, id, 'First act')
  await p.placeStructuralEntity(chapter.id, act.id)
  const sibling = await p.createStructuralEntity('scene', id, chapter.id, scene.title)
  // Simulate a saved sibling from a device with a later wall clock.
  await p.updateEntityAtomically(sibling.id, row => ({ ...row, updatedAt: Date.now() + 60_000 }))
  const summarize = async source => {
    const summary = await p.getOrCreateSummary(source)
    const { sourceRevision } = await buildSummarySource(source.id, id)
    return p.saveSummaryContent(summary.id, 'Previous state', sourceRevision)
  }
  await summarize(sibling)
  const expectParents = async state => {
    const states = await getSummaryStateMap(id)
    assert.equal(states[chapter.id], state)
    assert.equal(states[act.id], state)
    assert.equal(states[sibling.id], 'current')
  }
  const resummarize = async () => {
    await summarize(chapter)
    await summarize(act)
    await expectParents('current')
  }

  await resummarize()
  await p.saveOutlinePlan(id, scene.id, { planDescription: 'Only a plan' })
  await expectParents('current')
  await p.saveDocumentContent(scene.id, 'Revised scene')
  await expectParents('outdated')

  const child = await summarize(scene)
  await resummarize()
  await p.saveSummaryContent(child.id, '', child.summarizedSourceRevision)
  await expectParents('outdated')

  await resummarize()
  await p.deleteEntityTree(scene.id)
  await expectParents('outdated')
  assert.ok(!await p.getEntity(child.id))
  assert.ok((await buildSummarySource(act.id, id)).content.includes(sibling.title))

  await resummarize()
  await p.deleteEntityTree(chapter.id)
  assert.equal((await getSummaryStateMap(id))[act.id], 'outdated')
})

test('renaming a restored scene advances the source beyond its own and its parent summaries', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const { buildSummarySource, getSummaryStateMap } = await import('../src/features/writing/summary-service.ts')
  const ahead = Date.now() + 60_000
  await p.updateEntityAtomically(scene.id, row => ({ ...row, updatedAt: ahead }))
  for (const source of [scene, chapter]) {
    const summary = await p.getOrCreateSummary(source)
    await p.saveSummaryContent(summary.id, 'Old scene name', (await buildSummarySource(source.id)).sourceRevision)
  }
  const renamed = await p.renameEntity(scene.id, 'The return')
  assert.ok(renamed.updatedAt > ahead)
  const states = await getSummaryStateMap(id)
  assert.equal(states[scene.id], 'outdated')
  assert.equal(states[chapter.id], 'outdated')
})

for (const change of ['rename', 'category', 'retire type', 'body']) {
  test('Codex ' + change + ' rejects a superseded summary after switching to a slower clock', async t => {
    const { book: { id } } = await book(t)
    const { codexContextRepresentation, getSummaryStateMap } = await import('../src/features/writing/summary-service.ts')
    const { createLoreType, retireLoreType, loreTypeUsage } = await import('../src/features/codex/lore-types-service.ts')
    const custom = change === 'retire type' ? await createLoreType(id, 'Vessels') : undefined
    const entry = await p.createCodexEntry(id, 'Ada', custom?.name ?? 'Character')
    await p.saveDocumentContent(entry.id, 'At sea.')
    const ahead = Date.now() + 60_000
    await p.updateEntityAtomically(entry.id, row => ({ ...row, updatedAt: ahead, sourceRevision: ahead }))
    const summary = await p.getOrCreateSummary(entry)
    await p.saveSummaryContent(summary.id, 'Old description.', ahead)
    await p.updateCodexSummaryPreference(entry.id, true)
    assert.equal((await getSummaryStateMap(id))[entry.id], 'current')
    if (change === 'rename') await p.renameEntity(entry.id, 'Bea')
    if (change === 'category') await p.updateCodexCategory(entry.id, 'Place')
    if (custom) await retireLoreType(id, custom.id, 'lore-place', (await loreTypeUsage(id, custom.id)).token)
    if (change === 'body') await p.saveDocumentContent(entry.id, 'On land.')

    const current = await p.getEntity(entry.id)
    assert.ok(current.sourceRevision > ahead)
    assert.equal((await getSummaryStateMap(id))[entry.id], 'outdated')
    const context = codexContextRepresentation(current, await p.listEntitiesByBook(id))
    assert.equal(context.fallbackReason, 'summary outdated')
    assert.equal(context.content, current.content)
    assert.equal((await p.getEntity(summary.id)).content, 'Old description.')
  })
}

test('a delayed Book metadata save preserves unrelated fields and cannot recreate a deleted Book', async t => {
  const { book: owner } = await book(t)
  const { metadataValues } = await import('../src/features/chat/chat-management-schema.ts')
  const draft = { ...metadataValues(owner), title: 'Updated title' }
  const save = () => p.updateBookMetadata(owner.id, draft)
  await withTransactionPaused(t, db, save, () => db.table('entities').update(owner.id, { hiddenWorldEntryIds: ['hidden-by-another-tab'] }))
  const saved = await p.getEntity(owner.id)
  assert.equal(saved.title, draft.title)
  assert.deepEqual(saved.hiddenWorldEntryIds, ['hidden-by-another-tab'])
  await assert.rejects(withTransactionPaused(t, db, save, () => p.deleteEntityTree(owner.id)), /missing book/i)
  assert.equal(await p.getEntity(owner.id), undefined)
})
