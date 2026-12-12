import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { p, book, db } = await persistenceTestEnvironment()
const { readCharacterTimeline, matchesTimelineScene } = await import('../src/features/character-timeline/character-timeline.ts')
const { saveEventNote } = await import('../src/features/character-timeline/event-notes.ts')
const { saveCodexCheckpoints, readTimelineWorld, resolveEntryAt } = await import('../src/features/codex/codex-timeline-service.ts')
const { metadataValues } = await import('../src/features/chat/chat-management-schema.ts')
const worlds = await import('../src/features/worlds/world-service.ts')

const read = (scene, entry, options) => readCharacterTimeline({
  bookId: scene.bookId, entryId: entry.id, currentSceneId: scene.id, ...options,
})
const point = (scene, label, content) => ({
  id: crypto.randomUUID(), anchorBookId: scene.bookId, sceneId: scene.id, label, content, revision: 1,
})
async function protect(scene) {
  const settings = await p.getBookContextSettings(scene.bookId)
  settings.lastOpenedSceneId = scene.id
  settings.profiles.codex.loreAtCurrentScene = true
  await p.saveBookContextSettings(scene.bookId, settings)
}

test('Book Plan assignments, dismissed matches and prose determine appearances and gaps', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const entry = await p.createCodexEntry(id, 'The pilot')
  await p.updateCodexAutoIncludeTriggers(entry.id, ['Mara'])
  await p.saveOutlinePlan(id, scene.id, { planCharacterIds: [entry.id], planDismissedCharacterIds: [entry.id] })
  const dismissed = await p.createPlannedScene(id, chapter.id, 'Mara leaves.')
  await p.saveOutlinePlan(id, dismissed.id, { planDismissedCharacterIds: [entry.id] })
  const planned = await p.createPlannedScene(id, chapter.id, 'Mara returns.')
  await p.saveDocumentContent(planned.id, 'Mara returns.')
  const drafted = await p.createStructuralEntity('scene', id, chapter.id, 'The landing')
  await p.saveDocumentContent(drafted.id, 'Mara lands. <!-- PRIVATE -->')
  const result = await read(planned, entry)
  assert.equal(result.title, entry.title)
  assert.equal(result.appearances, 3)
  assert.equal(result.checkpoints, 0)
  assert.deepEqual(result.events.map(e => [e.sceneId, e.source, e.current, e.future]), [
    [scene.id, 'manual', false, false], [planned.id, 'plan', true, false], [drafted.id, 'draft', false, true],
  ])
  assert.equal(result.events[1].gap, 1)
  assert.match(result.events[2].preview, /Mara lands/)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/)
  await p.createStructuralEntity('chapter', id, id, 'Still planning')
  const last = await p.createStructuralEntity('chapter', id, id, 'Destination')
  await p.createPlannedScene(id, last.id, 'Mara arrives.')
  const afterEmptyChapter = (await read(planned, entry)).events.at(-1)
  assert.deepEqual([afterEmptyChapter.gap, afterEmptyChapter.chapterGap], [0, 1])
  await db.table('entities').update(drafted.id, { createdAt: drafted.createdAt + 1 })
  const replaced = (await read(planned, entry)).events.find(event => event.sceneId === drafted.id)
  assert.notEqual(replaced.key, result.events[2].key, 'a reused scene ID cannot inherit a pending note draft')
  await p.archiveCodexEntry(entry.id)
  await assert.rejects(read(planned, entry))
})

test('checkpoint comparisons follow chapter and scene moves, skipping deleted anchors', async t => {
  const { book: { id }, chapter, scene } = await book(t)
  const entry = await p.createCodexEntry(id, 'Mara')
  await p.saveDocumentContent(entry.id, 'Home')
  const other = await p.createStructuralEntity('chapter', id, id, 'At sea')
  const crossing = await p.createStructuralEntity('scene', id, other.id, 'Crossing')
  const a = point(scene, 'Departs', 'Pier'), b = point(crossing, 'Sails', 'Ship')
  await saveCodexCheckpoints(id, entry.id, [], [b, a])
  const changes = async () => (await read(scene, entry)).events.map(e => [e.checkpointId, e.comparison.before, e.comparison.after])
  assert.deepEqual(await changes(), [[a.id, 'Home', 'Pier'], [b.id, 'Pier', 'Ship']])
  await p.moveStructuralEntity(other.id, -1)
  assert.deepEqual(await changes(), [[b.id, 'Home', 'Ship'], [a.id, 'Ship', 'Pier']])
  await p.placeStructuralEntity(crossing.id, chapter.id)
  await p.renameEntity(crossing.id, 'High tide')
  const moved = (await read(scene, entry)).events[1]
  assert.equal(moved.sceneTitle, 'High tide')
  assert.match(moved.chapterLabel, /Chapter 2/)
  assert.equal(moved.comparison.previousLabel, a.label)
  assert.ok(matchesTimelineScene(await p.getEntity(crossing.id), moved))
  assert.equal(matchesTimelineScene({ ...crossing, createdAt: crossing.createdAt + 1 }, moved), false)
  assert.equal(matchesTimelineScene({ ...crossing, bookId: 'other' }, moved), false)
  await p.deleteEntityTree(crossing.id)
  assert.equal(matchesTimelineScene(await p.getEntity(crossing.id), moved), false)
  assert.deepEqual(await changes(), [[a.id, 'Home', 'Pier']])
  assert.equal((await p.getEntity(entry.id)).checkpoints.length, 2)
})

test('as-of and saved Codex cutoffs exclude future data before counts, gaps, notes and comparisons', async t => {
  const { book: { id }, scene } = await book(t)
  const entry = await p.createCodexEntry(id, 'Mara')
  await p.saveOutlinePlan(id, scene.id, { planCharacterIds: [entry.id] })
  const chapter = await p.createStructuralEntity('chapter', id, id, 'SECRET chapter')
  await p.createStructuralEntity('scene', id, chapter.id, 'SECRET gap')
  const later = await p.createStructuralEntity('scene', id, chapter.id, 'SECRET title')
  await p.saveDocumentContent(later.id, 'SECRET prose')
  await p.saveOutlinePlan(id, later.id, { planCharacterIds: [entry.id] })
  const future = point(later, 'SECRET label', 'SECRET body')
  await saveCodexCheckpoints(id, entry.id, [], [future, point(scene, 'Starts', 'Home')])
  await saveEventNote(id, later.id, entry.id, future.id, 'SECRET note', '')
  assert.match(JSON.stringify(await read(scene, entry)), /SECRET note/)
  function assertProtected(result) {
    assert.deepEqual([result.appearances, result.checkpoints], [1, 1])
    assert.deepEqual(result.events.map(e => e.sceneId), [scene.id, scene.id])
    assert.doesNotMatch(JSON.stringify(result), /SECRET/)
  }
  assertProtected(await read(scene, entry, { asOf: true }))
  await protect(scene)
  assertProtected(await read(scene, entry))
  assertProtected(await read(later, entry)) // Another tab advanced beyond the saved cutoff.
  await p.deleteEntityTree(scene.id)
  const missing = await read(scene, entry)
  assert.deepEqual([missing.events.length, missing.appearances, missing.checkpoints], [0, 0, 0])
  assert.doesNotMatch(JSON.stringify(missing), /SECRET/)
})

test('a shared World character follows numeric series order and each book’s visibility', async t => {
  const early = await book(t), late = await book(t), unrelated = await book(t)
  const series = await p.createSeries(t.name)
  t.after(() => p.deleteEntityTree(series.id))
  const world = await worlds.createWorld('Harbor')
  t.after(async () => {
    for (const entry of await worlds.listWorldEntries(world.id)) await p.deleteEntityTree(entry.id)
    await worlds.deleteWorld(world.id)
  })
  const order = (f, seriesOrder) => p.updateBookMetadata(f.book.id, { ...metadataValues(f.book), seriesId: series.id, seriesOrder })
  const shared = await p.createCodexEntry(world.id, 'Mara')
  await p.saveDocumentContent(shared.id, 'Home')
  await p.updateCodexAutoIncludeTriggers(shared.id, ['Mara', 'Captain'])
  for (const f of [late, unrelated, early]) {
    await worlds.setBookWorld(f.book.id, world.id)
    await p.saveDocumentContent(f.scene.id, 'Mara travels.')
  }
  await order(late, '10')
  await order(early, '2')
  await saveCodexCheckpoints(early.book.id, shared.id, [], [
    point(late.scene, 'FUTURE arrival', 'FUTURE state'), point(early.scene, 'Departure', 'Ship'),
  ])
  const timeline = await read(early.scene, shared)
  assert.deepEqual(timeline.events.map(e => [e.bookId, e.future]), [
    [early.book.id, false], [early.book.id, false], [late.book.id, true], [late.book.id, true],
  ])
  assert.equal(timeline.events.filter(e => e.kind === 'checkpoint')[1].comparison.before, 'Ship')
  const local = await p.createCodexEntry(late.book.id, 'Mara')
  await assert.rejects(read(early.scene, local))
  const localWorld = await readTimelineWorld(late.book.id, local)
  assert.deepEqual([...new Set(localWorld.outline.map(row => row.bookId))], [late.book.id])
  assert.equal(localWorld.books.length, 2, 'ordering checks retain series metadata without unrelated manuscripts')
  const place = await p.createCodexEntry(late.book.id, 'Port', 'Place')
  await p.updateCodexAutoIncludeTriggers(place.id, ['Captain'])
  assert.equal((await read(late.scene, shared)).appearances, 1, 'a local trigger reserves the entire World entry')
  await p.saveOutlinePlan(late.book.id, late.scene.id, { planCharacterIds: [shared.id] })
  assert.equal((await read(late.scene, shared)).appearances, 2)
  await protect(early.scene)
  const protectedView = await read(early.scene, shared)
  assert.deepEqual([protectedView.appearances, protectedView.checkpoints], [1, 1])
  assert.doesNotMatch(JSON.stringify(protectedView), /FUTURE/)
  const extra = await p.createPlannedScene(early.book.id, early.chapter.id, 'Mara hides a SECRET.')
  const { checkpoints } = await p.getEntity(shared.id)
  const hidden = { ...point(extra, 'SECRET', 'SECRET'), voiceProfile: { speakingStyle: 'SECRET voice' } }
  await saveCodexCheckpoints(early.book.id, shared.id, checkpoints, [...checkpoints, hidden])
  const fromLaterBook = await read(late.scene, shared)
  assert.doesNotMatch(JSON.stringify(fromLaterBook), /SECRET/)
  assert.equal(fromLaterBook.events.filter(e => e.kind === 'checkpoint')[1].comparison.before, 'Ship')
  // The local checkpoint replaces the body but would inherit a prior voice.
  const atArrival = () => resolveEntryAt(shared.id, { bookId: late.book.id, sceneId: late.scene.id })
  const safe = await atArrival()
  assert.equal(safe.content, 'FUTURE state')
  assert.equal(safe.voiceProfile, undefined)
  await protect(extra)
  const advanced = await atArrival()
  assert.equal(advanced.voiceProfile.speakingStyle, 'SECRET voice')
  assert.notEqual(advanced.orderSignature, safe.orderSignature)
  await protect(early.scene)
  await order(early, '10')
  const ambiguous = await read(late.scene, shared)
  assert.deepEqual(ambiguous.events.map(e => e.bookId), [late.book.id, late.book.id])
  await order(early, '2')
  await worlds.setWorldEntryHidden(early.book.id, shared.id, true)
  await assert.rejects(read(early.scene, shared))
  const visible = await read(late.scene, shared)
  assert.deepEqual(visible.events.map(e => e.bookId), [late.book.id, late.book.id])
  assert.equal(visible.events.find(e => e.kind === 'checkpoint').comparison.before, 'Home')
})
