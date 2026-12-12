import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { changeSceneDrafts, saveSceneDraft, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { buildContextValues, selectOutlineContext } = await import('../src/shared/context/context-service.ts')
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

test('context reads a bounded number of outline rows while selecting overlapping summaries and full scenes', t => {
  let reads = 0
  const outline = [], summaries = new Map()
  function add(id, type, parentId) {
    outline.push({ id, parentId, get type() { reads++; return type } })
    summaries.set(id, { sourceEntityId: id })
  }
  add('a', 'act', 'book')
  for (let chapter = 0; chapter < 16; chapter++) {
    add('c' + chapter, 'chapter', 'a')
    for (let i = 0; i < 16; i++) add('s' + chapter + '-' + i, 'scene', 'c' + chapter)
  }
  const profile = { ...p.defaultGenerationContextProfile, summaryRange: 'before', structuralIds: ['a', 'c8', 's8-5'] }
  const result = selectOutlineContext(outline, summaries, profile, 's8-4', true, 's8-3')
  t.diagnostic(reads + ' type reads for ' + outline.length + ' rows')
  assert.ok(reads > 0 && reads <= outline.length * 6, 'Do not rescan the entire outline for every item')
  assert.deepEqual(result.earlier.map(row => row.sourceEntityId), [
    'c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 's8-0', 's8-1', 's8-2',
  ])
  assert.equal(result.additional.length, 129)
  assert.equal(result.additional.at(-1).sourceEntityId, 's8-3')
  assert.equal(result.fullSceneIds.size, 254)
  assert.equal(result.fullSceneIds.has('s8-3'), false)
  assert.equal(result.fullSceneIds.has('s8-4'), false)
})

test('context summary ranges exclude a spanning chapter and preserve the empty-scene fallback', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const anchor = await p.createStructuralEntity('scene', id, chapter.id)
  const later = await p.createStructuralEntity('scene', id, chapter.id)
  await p.saveDocumentContent(scene.id, 'Previous prose')
  await summarize(scene, 'First summary')
  await summarize(anchor, 'Anchor summary')
  await summarize(later, 'Last summary')
  await summarize(chapter, 'Spanning chapter summary')
  const read = summaryRange => buildContextValues({
    type: 'scene', bookId: id, currentSceneId: anchor.id,
    profile: { ...p.defaultGenerationContextProfile, includePreviousSceneWhenEmpty: true, summaryRange },
  })
  const before = await read('before')
  assert.equal(before.previousSceneText, 'Previous prose')
  assert.equal(before.summaryContext, '')
  assert.match(before.additionalContext, /First summary/)
  assert.doesNotMatch(before.additionalContext, /Anchor summary|Last summary|Spanning chapter summary/)
  const after = await read('after')
  assert.match(after.additionalContext, /Last summary/)
  assert.doesNotMatch(after.additionalContext, /First summary|Anchor summary|Spanning chapter summary/)
  assert.match((await read('all')).additionalContext, /Spanning chapter summary/)
  assert.equal((await read('none')).additionalContext, '')
})
