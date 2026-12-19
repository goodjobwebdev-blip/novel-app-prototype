import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyContinuity } from '../src/features/scene-drafts/continuity-lore.ts'

const book = { id: 'book', type: 'book', worldId: 'world' }
const chapter = { id: 'ch', type: 'chapter', bookId: book.id, parentId: book.id }
const scenes = ['cafe', 'park', 'home'].map((id, order) => ({
  id, type: 'scene', bookId: book.id, parentId: 'ch', order, createdAt: order, updatedAt: order + 1,
}))
const world = { books: [book], outline: [chapter, ...scenes] }
const kate = {
  id: 'kate', bookId: 'world', worldId: 'world', type: 'codexEntry', title: 'Kate', category: 'Character',
  content: 'A traveler.', timelineResolved: true, timelineSummary: 'Outdated.', preferSummaryForContext: true,
}
const summary = { id: 'summary', type: 'summary', sourceEntityId: kate.id, content: 'Old summary.' }
const entry = entryId => ({ kind: 'codex', entryId })
const change = (target, change) => ({ target, change, sourceTurnIds: ['turn'] })
const cafe = {
  bookId: book.id, sceneId: 'cafe', draftId: 'original', headTurnId: 'turn',
  discoveries: [{
    entryId: 'emily', localId: 'guest', sourceTurnId: 'first', loreTypeId: 'lore-character',
    title: 'Emily', description: 'A waitress.<!-- HIDDEN -->', appearance: 'PRIVATE DRAWING', assetId: 'picture',
  }],
  progressions: [
    change(entry('kate'), 'Knows John is a detective.'),
    change({ kind: 'local', localId: 'guest' }, 'Found a letter.<!--arc:block {"text":"SECRET"}-->'),
  ],
}
const park = {
  ...cafe, sceneId: 'park', discoveries: [{ ...cafe.discoveries[0], entryId: 'ada', title: 'Ada', assetId: undefined }],
  progressions: [
    change(entry('kate'), 'Visited the park.'), change(entry('emily'), 'Returned the letter.'),
    change({ kind: 'local', localId: 'guest' }, 'Drove to the park.'),
  ],
}
const at = sceneId => ({ bookId: book.id, sceneId })

test('the source scene sees no future facts and a later snapshot resolves each local identity once', () => {
  const sources = [park, cafe, cafe]
  const rows = [kate, summary]
  const saved = structuredClone({ sources, rows, world })
  for (const id of ['cafe', 'missing']) assert.deepEqual(applyContinuity(rows, at(id), world, sources), rows)

  const [friend, stale, emily] = applyContinuity(rows, at('park'), world, sources)
  assert.equal(friend.content, 'A traveler.\n\nKnows John is a detective.')
  assert.equal(friend.vnProgressed, true)
  assert.equal(friend.timelineSummary, undefined)
  assert.equal(stale.content, '')
  assert.equal(emily.id, 'emily')
  assert.equal(emily.category, 'Character')
  assert.equal(emily.codexStatus, 'draft')
  assert.equal(emily.bookId, book.id)
  assert.equal(emily.worldId, undefined)
  assert.equal(emily.content, 'A waitress.\n\nFound a letter.')
  assert.deepEqual(emily.vnDiscovery, {
    sceneId: 'cafe', draftId: 'original', sourceTurnId: 'first', localId: 'guest', assetId: 'picture',
  })
  const later = applyContinuity(rows, at('home'), world, sources)
  assert.deepEqual(later.map(item => item.id), ['kate', 'summary', 'emily', 'ada'])
  assert.match(later[0].content, /detective\.[\s\S]*Visited the park/)
  assert.match(later[2].content, /Found a letter\.[\s\S]*Returned the letter/)
  assert.doesNotMatch(later[2].content, /Drove/)
  assert.match(later[3].content, /Drove/)
  assert.doesNotMatch(JSON.stringify(later), /HIDDEN|SECRET|PRIVATE|Outdated/)
  assert.deepEqual(applyContinuity(rows, { bookId: book.id }, world, sources), later)
  assert.deepEqual({ sources, rows, world }, saved)
})

test('an authored checkpoint replaces earlier consequences and the scene ending can advance its new baseline', () => {
  const point = sceneId => ({ anchorBookId: book.id, sceneId })
  const original = { ...kate, checkpoints: [point('park'), point('deleted'), { ...point('home'), anchorBookId: 'other' }] }
  const resolved = { ...kate, content: 'The author changed the story.' }
  const sources = [cafe, park]
  assert.equal(applyContinuity([resolved], at('park'), world, sources, [original])[0].content, resolved.content)
  const [next] = applyContinuity([resolved], at('home'), world, sources, [original])
  assert.equal(next.content, resolved.content + '\n\nVisited the park.')
  assert.equal(next.checkpoints, undefined)
  const future = { ...kate, checkpoints: [point('home')] }
  assert.match(applyContinuity([kate], at('park'), world, sources, [future])[0].content, /detective/)
})

test('reordering, removal, hidden World entries and a second Book never reuse earlier projections', () => {
  const rows = [kate]
  const reordered = { ...world, outline: [chapter, { ...scenes[0], order: 4 }, ...scenes.slice(1)] }
  const removed = { ...world, outline: [chapter, ...scenes.slice(1)] }
  for (const outline of [reordered, removed]) assert.deepEqual(applyContinuity(rows, at('park'), outline, [cafe]), rows)
  const hidden = { ...world, books: [{ ...book, hiddenWorldEntryIds: [kate.id] }] }
  assert.equal(applyContinuity(rows, at('park'), hidden, [cafe])[0].content, kate.content)
  const other = { ...book, id: 'other' }
  const shared = {
    books: [book, other],
    outline: [{ ...chapter, bookId: other.id, parentId: other.id }, ...scenes.map(scene => ({ ...scene, bookId: other.id }))],
  }
  assert.deepEqual(applyContinuity(rows, { bookId: other.id }, shared, [cafe]), rows)
  const collision = { ...kate, id: 'emily', title: 'Authored' }
  assert.deepEqual(applyContinuity([collision], at('park'), world, [cafe]), [collision])
})
