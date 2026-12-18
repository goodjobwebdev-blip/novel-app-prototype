import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const {
  changeSceneDrafts, draftFormat, readSceneText, saveSceneDraft, sceneDraftKey, sceneDraftPromotion, sceneDrafts,
} = await import('../src/features/scene-drafts/drafts.ts')
const { getSummaryStateMap } = await import('../src/features/writing/summary-service.ts')

const conflict = { code: 'DOCUMENT_CONFLICT' }
const playable = (scene, fromId) => changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Play', fromId })
const promote = (scene, id) => changeSceneDrafts(scene, { type: 'promote', id })
const last = scene => sceneDrafts(scene).at(-1)
const prose = '  “Wait,” she said.\r\n\r\nA **pause**.\t\n'

test('untagged manuscripts round-trip through a playable main without sharing original IDs across scenes', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const other = await p.createStructuralEntity('scene', id, chapter.id)
  const untouched = await saveSceneDraft(other, 'original', 'Another scene.')
  const original = await saveSceneDraft(scene, 'original', prose)
  assert.equal(draftFormat(sceneDrafts(original)[0]), 'manuscript')
  assert.deepEqual(await readSceneText(original), {
    status: 'ready', format: 'manuscript', text: prose, key: { bookId: id, sceneId: scene.id, draftId: 'original' },
  })
  assert.notDeepEqual(sceneDraftKey(original, 'original'), sceneDraftKey(untouched, 'original'))
  const created = await playable(original, 'original')
  const draftId = last(created).id
  assert.deepEqual(created.sceneDrafts.alternatives, [{ id: draftId, name: 'Play', format: 'visualNovel' }])
  assert.equal(last(created).content, '')
  assert.equal(created.updatedAt, original.updatedAt)
  assert.equal((await readSceneText(created, () => assert.fail('Alternate is private'))).text, prose)
  assert.deepEqual(await p.getEntity(scene.id), created)
  assert.equal((await p.listEntitiesByBook(id, 'scene')).length, 2)

  const renamed = await changeSceneDrafts(created, { type: 'rename', id: draftId, name: '  At the station  ' })
  const playing = await promote(renamed, draftId)
  assert.equal(playing.content, '')
  assert.deepEqual(playing.sceneDrafts.main, { id: draftId, name: 'At the station', format: 'visualNovel' })
  assert.deepEqual(playing.sceneDrafts.alternatives, [{ id: 'original', name: 'Original', content: prose }])
  assert.equal(sceneDrafts(playing).filter(draft => draft.main).length, 1)
  await assert.rejects(changeSceneDrafts(playing, { type: 'delete', id: draftId }), /main/)
  const restored = await promote(await p.getEntity(scene.id), 'original')
  assert.equal(restored.content, prose)
  assert.deepEqual(sceneDrafts(restored), sceneDrafts(renamed))
  const deleted = await changeSceneDrafts(restored, { type: 'delete', id: draftId })
  assert.deepEqual(sceneDrafts(deleted), sceneDrafts(original))
  assert.deepEqual(await p.getEntity(other.id), untouched)
})

test('a named legacy alternate survives two playable mains and edits to a manuscript sibling', async t => {
  const { scene } = await book(t)
  const legacy = {
    ...scene, content: prose, sceneDrafts: {
      main: { id: 'revised', name: 'Second pass' },
      alternatives: [{ id: 'original', name: 'First pass', content: 'First.' }],
    },
  }
  await p.putEntity(legacy)
  const first = await playable(legacy)
  const firstId = last(first).id
  const second = await playable(first, firstId)
  const secondId = last(second).id
  assert.notEqual(firstId, secondId)
  assert.deepEqual(sceneDrafts(second).map(draftFormat), ['manuscript', 'manuscript', 'visualNovel', 'visualNovel'])
  const playing = await promote(await promote(second, firstId), secondId)
  assert.equal(playing.content, '')
  assert.equal(sceneDrafts(playing).filter(draft => draft.main).length, 1)
  const edited = await saveSceneDraft(playing, 'original', 'Revised first pass.')
  assert.equal(edited.content, '')
  const copied = await changeSceneDrafts(edited, { type: 'create', format: 'manuscript', name: 'Copy', fromId: 'original' })
  const copy = last(copied)
  assert.equal(copy.content, 'Revised first pass.')
  assert.equal(copy.format, 'manuscript')
  const restored = await promote(copied, 'revised')
  assert.equal(restored.content, prose)
  assert.deepEqual(restored.sceneDrafts.main, legacy.sceneDrafts.main)
  assert.deepEqual(restored.sceneDrafts.alternatives, [
    { id: secondId, name: 'Play', format: 'visualNovel' },
    { id: firstId, name: 'Play', format: 'visualNovel' },
    { id: 'original', name: 'First pass', content: 'Revised first pass.' },
    { id: copy.id, name: 'Copy', format: 'manuscript', content: 'Revised first pass.' },
  ])
})

test('playable drafts reject prose writes, implicit copies and stale editors even when both text slots are empty', async t => {
  const { scene } = await book(t)
  const baseline = await playable(scene)
  const id = last(baseline).id
  await assert.rejects(saveSceneDraft(baseline, id, ''), conflict)
  await assert.rejects(saveSceneDraft(baseline, id, 'Overwritten'), conflict)
  await assert.rejects(changeSceneDrafts(baseline, { type: 'create', name: 'Clone', fromId: id }), /Visual Novel/)
  await assert.rejects(withTransactionPaused(t, db,
    () => saveSceneDraft(baseline, 'original', 'Late editor'),
    () => promote(baseline, id)), conflict)
  const playing = await p.getEntity(scene.id)
  assert.equal(playing.content, '')
  await assert.rejects(saveSceneDraft(playing, id, 'Wrong editor'), conflict)
  const restored = await promote(playing, 'original')
  await assert.rejects(saveSceneDraft(baseline, 'original', 'Earlier editor'), conflict)
  assert.deepEqual(await p.getEntity(scene.id), restored)
})

test('promotion failure after the document save rolls back text, descriptors and ancestor revisions', async t => {
  const { scene, chapter, book: owner } = await book(t)
  const created = await playable(await saveSceneDraft(scene, 'original', prose))
  const entities = db.table('entities')
  const rows = () => entities.bulkGet([scene.id, chapter.id, owner.id])
  const before = await rows()
  const update = entities.update
  t.mock.method(entities, 'update', function (id, patch) {
    if (id === scene.id && patch.sceneDrafts) throw new Error('Failed to store draft metadata')
    return update.call(this, id, patch)
  })
  await assert.rejects(promote(created, last(created).id), /Failed to store draft metadata/)
  assert.deepEqual(await rows(), before)
})

test('every main switch invalidates scene, chapter and act summaries, including revisions ahead of the clock', async t => {
  const { book: { id } } = await book(t)
  const act = await p.createStructuralEntity('act', id, id)
  const chapter = await p.createStructuralEntity('chapter', id, act.id)
  const scene = await p.createStructuralEntity('scene', id, chapter.id)
  const created = await playable(scene)
  const sources = [scene, chapter, act]
  let current = created
  for (const draftId of [last(created).id, 'original']) {
    const ahead = current.updatedAt + 60_000
    for (const source of sources) {
      const summary = await p.getOrCreateSummary(source)
      await p.saveSummaryContent(summary.id, 'Previous main', ahead)
    }
    const before = await getSummaryStateMap(id)
    for (const source of sources) assert.equal(before[source.id], 'current')
    current = await promote(current, draftId)
    assert.ok(sceneDraftPromotion(current) > ahead)
    const after = await getSummaryStateMap(id)
    for (const source of sources) assert.equal(after[source.id], 'outdated')
  }
})

test('only a matching public transcript supplies playable scene text and player input stays literal', async t => {
  const { scene, book: owner } = await book(t)
  const main = { id: 'original', name: 'Play', format: 'visualNovel' }
  const playing = { ...scene, sceneDrafts: { main, alternatives: [] } }
  const key = { bookId: owner.id, sceneId: scene.id, draftId: 'original' }
  const unavailable = { status: 'unavailable', key, format: 'visualNovel' }
  assert.deepEqual(await readSceneText(playing), unavailable)
  assert.deepEqual(await readSceneText(playing, async scope => ({ ...scope, status: 'unfinished' })), {
    status: 'unfinished', key, format: 'visualNovel',
  })
  const response = '<strong>Leave?</strong> /continue'
  const transcript = {
    ...key, status: 'ready', assistantJson: '{"hidden":"secret"}',
    lines: [
      { kind: 'narration', text: 'It rains.', shot: { direction: 'private' } },
      { kind: 'dialogue', speakerLabel: 'Kate', text: 'Stay.', changes: ['private'] },
      { kind: 'response', text: response, direction: 'private' },
    ],
  }
  const visible = await readSceneText(playing, async scope => {
    assert.deepEqual(scope, key)
    return transcript
  })
  assert.deepEqual(visible, { status: 'ready', key, format: 'visualNovel', text: 'It rains.\n\nKate: Stay.\n\nPlayer: ' + response })
  for (const patch of [
    { sceneId: 'other' }, { bookId: 'other' }, { draftId: 'other' },
    { status: 'unavailable' }, { lines: [{ kind: 'direction', text: 'private' }] },
  ]) {
    assert.deepEqual(await readSceneText(playing, async () => ({ ...transcript, ...patch })), unavailable)
  }
})

test('damaged or unknown draft formats never expose gameplay JSON as prose or overwrite a damaged backup', async t => {
  const { scene } = await book(t)
  const raw = '{"assistantJson":"private"}'
  const main = { id: 'original', name: 'Play' }
  for (const format of ['visualNovel', 'future-format']) {
    const damaged = { ...scene, content: raw, sceneDrafts: { main: { ...main, format }, alternatives: [] } }
    await p.putEntity(damaged)
    assert.equal(sceneDrafts(damaged)[0].content, '')
    assert.equal((await readSceneText(damaged)).status, 'unavailable')
    await assert.rejects(saveSceneDraft(damaged, 'original', 'New text'), conflict)
    assert.deepEqual(await p.getEntity(scene.id), damaged)
  }
  const alternate = { id: 'play', name: 'Play', format: 'visualNovel', content: raw }
  const damaged = { ...scene, content: prose, sceneDrafts: { main, alternatives: [alternate] } }
  await p.putEntity(damaged)
  assert.deepEqual(sceneDrafts(damaged).map(draft => draft.content), [prose])
  await assert.rejects(promote(damaged, alternate.id), conflict)
  assert.deepEqual(await p.getEntity(scene.id), damaged)
})
