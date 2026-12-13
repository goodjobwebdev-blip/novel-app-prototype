import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { buildSummarySource } = await import('../src/features/writing/summary-service.ts')
const { createWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')

for (const variant of ['Book', 'Legacy World', 'Imported World']) {
  test(variant + ' Codex context keeps a fresh summary after a relationship color change', async t => {
    const { book: workspace } = await book(t)
    const shared = variant !== 'Book'
    const owner = shared ? await createWorld('Shared lore fixture') : workspace
    if (shared) await setBookWorld(workspace.id, owner.id)
    const source = await p.createCodexEntry(owner.id, 'Traveler')
    const target = await p.createCodexEntry(owner.id, 'Harbor', 'Place')
    await p.saveDocumentContent(source.id, 'The long article body is available when the summary is stale.')
    const edge = await p.createCodexDependency(workspace.id, source.id, target.id, 'Visits', { includeWithSource: false })
    const importedRevision = variant === 'Imported World' ? 'legacy-timestamp' : undefined
    await db.table('entities').update(source.id, {
      preferSummaryForContext: true,
      ...(shared ? { sourceRevision: importedRevision } : {}),
    })
    const before = await p.getEntity(source.id)
    if (shared) assert.equal(before.sourceRevision, importedRevision)
    const summary = await p.getOrCreateSummary(before)
    const input = await buildSummarySource(source.id, workspace.id)
    await p.saveSummaryContent(summary.id, 'The traveler visits the harbor.', input.sourceRevision)

    async function context() {
      const prepared = await buildContextValues({
        bookId: workspace.id,
        type: 'codex',
        profile: { ...p.defaultGenerationContextProfile, loreAtCurrentScene: false, codexEntryIds: [source.id] },
      })
      return prepared.codexRepresentations.find(entry => entry.entryId === source.id)
    }

    const initial = await context()
    assert.equal(initial?.representation, 'Summary')
    assert.equal(initial.content, 'The traveler visits the harbor.')
    const styled = await p.updateCodexDependency(edge.id, { color: '#445577' }, workspace.id)
    assert.equal(styled.color, '#445577')
    assert.equal(styled.includeWithSource, false)
    assert.ok((await p.getEntity(source.id)).updatedAt > before.updatedAt)
    assert.equal((await buildSummarySource(source.id, workspace.id)).sourceRevision, input.sourceRevision)
    assert.deepEqual(await context(), initial)

    await p.updateCodexDependency(edge.id, { color: null }, workspace.id)
    assert.deepEqual(await context(), initial)
    await p.updateCodexDependency(edge.id, { includeWithSource: true, color: '#7676aa' }, workspace.id)
    const updated = await context()
    assert.equal(updated?.representation, 'Full entry')
    assert.equal(updated.fallbackReason, 'summary outdated')
  })
}
