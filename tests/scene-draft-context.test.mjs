import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { changeSceneDrafts, saveSceneDraft, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { buildSummarySource } = await import('../src/features/writing/summary-service.ts')
const { executeChatOutlineTool } = await import('../src/features/chat/chat-outline-tools.ts')

async function summarize(entity, text) {
  const summary = await p.getOrCreateSummary(entity)
  const { sourceRevision } = await buildSummarySource(entity.id)
  await p.saveSummaryContent(summary.id, text, sourceRevision)
}

test('alternate generation excludes main summaries and promotion invalidates earlier summaries up the outline', async t => {
  const { book: { id }, scene: later } = await book(t)
  // Acts precede the standalone chapter containing the later scene.
  const act = await p.createStructuralEntity('act', id, id)
  const chapter = await p.createStructuralEntity('chapter', id, act.id)
  const first = await p.createStructuralEntity('scene', id, chapter.id)
  const original = await p.saveDocumentContent(first.id, 'Original prose')
  await summarize(first, 'Original scene summary')
  await summarize(chapter, 'Original chapter summary')
  await summarize(act, 'Original act summary')
  await summarize(later, 'Unrelated summary')
  const created = await changeSceneDrafts(original, { type: 'create', name: 'Private draft' })
  const alternate = sceneDrafts(created)[1]
  const edited = await saveSceneDraft(created, alternate.id, 'Alternate prose')
  const options = {
    bookId: id, type: 'scene', currentSceneId: later.id,
    profile: { ...p.defaultGenerationContextProfile, summaryRange: 'all', structuralIds: [act.id] },
  }
  const before = await buildContextValues(options)
  assert.match(before.summaryContext, /Original act summary/)
  assert.match(before.additionalContext, /Original prose/)
  assert.doesNotMatch(JSON.stringify(before), /Alternate prose|Private draft/)
  const previous = () => buildContextValues({ ...options, profile: p.defaultBookContextSettings.profiles.scene })
  assert.equal((await previous()).previousSceneText, 'Original prose')

  const live = await buildContextValues({
    ...options, currentSceneId: first.id, currentSceneText: 'Live alternate', alternateDraft: true,
  })
  assert.equal(live.currentSceneText, 'Live alternate')
  assert.match(live.additionalContext, /Unrelated summary/)
  assert.doesNotMatch(JSON.stringify(live), /Original|Alternate prose/)

  const promoted = await changeSceneDrafts(edited, { type: 'promote', id: alternate.id })
  const after = await buildContextValues(options)
  assert.equal((await previous()).previousSceneText, 'Alternate prose')
  assert.match(after.additionalContext, /Alternate prose/)
  assert.match(after.additionalContext, /Unrelated summary/)
  assert.doesNotMatch(JSON.stringify(after), /Original/)
  await changeSceneDrafts(promoted, { type: 'delete', id: 'original' })
  assert.doesNotMatch(JSON.stringify(await buildContextValues(options)), /Original/)
  await summarize(promoted, 'Revised scene summary')
  assert.match((await buildContextValues(options)).summaryContext, /Revised scene summary/)
  await summarize(chapter, 'Revised chapter summary')
  await summarize(act, 'Revised act summary')
  assert.match((await buildContextValues(options)).summaryContext, /Revised act summary/)
})

test('chat cannot delete a blank scene or parent containing private alternate prose', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const created = await changeSceneDrafts(scene, { type: 'create', name: 'Private title' })
  await saveSceneDraft(created, sceneDrafts(created)[1].id, 'Private prose')
  for (const entity of [scene, chapter]) {
    const result = await executeChatOutlineTool(id, {
      id: crypto.randomUUID(), type: 'function',
      function: { name: 'propose_outline_delete', arguments: JSON.stringify({ entity_id: entity.id }) },
    })
    assert.equal(result.outlineAction, undefined)
    assert.equal(JSON.parse(result.content).nonEmptyScenes[0].id, scene.id)
    assert.doesNotMatch(result.content, /Private title|Private prose/)
  }
})
