import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { draftFormat, sceneDrafts, changeSceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { readPlay } = await import('../src/data/visual-novel.ts')

test('a new playable scene starts without a manuscript or player and preserves its single outline row', async t => {
  const { book: { id }, scene, chapter } = await book(t)
  const fresh = await p.createStructuralEntity('scene', id, chapter.id, 'At dusk', 'visualNovel')
  assert.deepEqual(sceneDrafts(fresh), [
    { id: 'original', name: 'Original', format: 'visualNovel', content: '', main: true },
  ])
  const { state, story } = await readPlay({ bookId: id, sceneId: fresh.id, draftId: 'original' })
  assert.equal(story, null)
  assert.equal(state.playerEntryId, null)
  assert.equal(state.playerLocked, false)
  const pair = await changeSceneDrafts(fresh, { type: 'create', name: 'Prose' })
  assert.deepEqual(sceneDrafts(pair).map(draftFormat), ['visualNovel', 'manuscript'])
  assert.equal((await p.listEntitiesByBook(id, 'scene')).length, 2)
  assert.equal(draftFormat(sceneDrafts(await p.getEntity(scene.id))[0]), 'manuscript')
  await assert.rejects(p.createStructuralEntity('chapter', id, id, 'Invalid', 'visualNovel'), /Only a scene/)
})
