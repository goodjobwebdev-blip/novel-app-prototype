import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
registerHooks({ resolve(specifier, context, nextResolve) { if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) { const url = new URL(specifier + '.ts', context.parentURL); if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context) } return nextResolve(specifier, context) } })
const p = await import('../src/data/persistence.ts'), service = await import('../src/features/codex/codex-timeline-service.ts'), timeline = await import('../src/features/codex/codex-timeline.ts')
const worldService = await import('../src/features/worlds/world-service.ts')
after(async () => (await p.database()).close())
const { initialAiSettings } = await import('../src/shared/ai/ai-settings.ts')
const { metadataValues } = await import('../src/features/chat/chat-management-schema.ts')
const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const { codexContextRepresentation } = await import('../src/features/writing/summary-service.ts')
const { searchBookEntities } = await import('../src/features/chat/chat-search.ts')
async function fixture() {
  const { book } = await p.createBook(initialAiSettings, 'Timeline')
  const chapter = await p.createStructuralEntity('chapter', book.id, book.id, 'Chapter')
  const scenes = []; for (let i = 0; i < 4; i++) scenes.push(await p.createStructuralEntity('scene', book.id, chapter.id, 'Checkpoint scene '+i))
  const entry = await p.createCodexEntry(book.id, 'Traveler')
  await p.saveDocumentContent(entry.id, 'Baseline alive. <!-- Private secret -->')
  const points = [1, 3].map((i, j) => ({ id: 'checkpoint-'+crypto.randomUUID(), label: j ? 'Future secret label' : 'First change', sceneId: scenes[i].id, anchorBookId: book.id, content: j ? 'FUTURE_SECRET' : 'Traveler has arrived.', revision: Date.now() }))
  await service.saveCodexCheckpoints(book.id, entry.id, [], points)
  return { book, chapter, scenes, entry: await p.getEntity(entry.id), points }
}
test('baseline and latest eligible states follow scene IDs, including reordering and deleted anchors', async () => {
  const f = await fixture()
  const at = async i => service.resolveEntryAt(f.entry.id, { bookId: f.book.id, sceneId: f.scenes[i].id })
  assert.match((await at(0)).content, /Baseline alive/); assert.doesNotMatch((await at(0)).content, /Private secret/)
  assert.equal((await at(1)).content, 'Traveler has arrived.'); assert.equal((await at(2)).content, 'Traveler has arrived.'); assert.equal((await at(3)).content, 'FUTURE_SECRET')
  await (await p.database()).table('entities').update(f.scenes[3].id, { order: -1 })
  assert.equal((await at(0)).content, 'FUTURE_SECRET')
  await p.deleteEntityTree(f.scenes[3].id)
  assert.match((await at(0)).content, /Baseline alive/)
  const kept = await p.getEntity(f.entry.id)
  assert.equal(kept.checkpoints.length, 2)
  assert.equal(timeline.checkpointPlaced(kept.checkpoints[1], await service.readTimelineWorld(f.book.id)), false)
})
test('resolved requests, summaries and search snippets never concatenate future states', async () => {
  const f = await fixture(), db = await p.database()
  const summary = await p.getOrCreateSummary(f.entry)
  await p.saveSummaryContent(summary.id, 'FUTURE_SECRET from an unversioned summary', Number.MAX_SAFE_INTEGER)
  await db.table('entities').update(f.entry.id, { preferSummaryForContext: true })
  const profile = { ...p.defaultBookContextSettings.profiles.scene, codexEntryIds: [f.entry.id] }
  const prepared = await buildContextValues({ bookId: f.book.id, type: 'scene', currentSceneId: f.scenes[2].id, profile })
  assert.match(JSON.stringify(prepared), /Traveler has arrived/)
  assert.doesNotMatch(JSON.stringify(prepared), /FUTURE_SECRET|Future secret label|Private secret/)
  const entities = timeline.resolveTimelineEntities(await p.listEntitiesByBook(f.book.id), { bookId: f.book.id, sceneId: f.scenes[2].id }, await service.readTimelineWorld(f.book.id))
  assert.equal(searchBookEntities(entities, { query: 'FUTURE_SECRET', types: ['codexEntry'] }).total, 0)
  const entry = entities.find(item => item.id === f.entry.id)
  assert.equal(entry.checkpoints, undefined); assert.equal(entry.timelineSummaries, undefined)
  assert.equal(codexContextRepresentation(entry, entities).content, 'Traveler has arrived.')
  await service.saveCodexCheckpoints(f.book.id, f.entry.id, f.entry.checkpoints, f.entry.checkpoints.map(point => ({ ...point, content: 'Changed later by author' })))
  assert.match(JSON.stringify(prepared), /Traveler has arrived/)
})
test('state summary reuse requires the exact body, story order, and cutoff mode', async () => {
  const f = await fixture(), world = await service.readTimelineWorld(f.book.id), cutoff = { bookId: f.book.id, sceneId: f.scenes[2].id }
  const state = timeline.resolveCodexState(f.entry, cutoff, world)
  const entry = { ...f.entry, timelineSummaries: [{ checkpointId: state.checkpointId, sourceText: state.content, orderSignature: state.orderSignature, mode: 'cutoff', content: 'Safe summary' }] }
  assert.equal(timeline.resolveCodexState(entry, cutoff, world).summary, 'Safe summary')
  assert.equal(timeline.resolveCodexState(entry, cutoff, world, 'strict').summary, undefined)
  const reordered = { ...world, outline: world.outline.map(e => e.id === f.scenes[0].id ? { ...e, order: 100 } : e) }
  assert.equal(timeline.resolveCodexState(entry, cutoff, reordered).summary, undefined)
  entry.checkpoints = entry.checkpoints.map(point => point.id === state.checkpointId ? { ...point, content: 'Changed' } : point)
  assert.equal(timeline.resolveCodexState(entry, cutoff, world).summary, undefined)
})
test('World cross-Book timelines require Series order but use canonical edits and independent local checkpoint copies', async () => {
  const f = await fixture(), { book: second } = await p.createBook(initialAiSettings, 'Second'), series = await p.createSeries('Timeline organization')
  const world = await worldService.createWorld('Timeline World')
  for (const book of [f.book, second]) {
    await worldService.setBookWorld(book.id, world.id)
    await p.updateBookMetadata(book.id, { ...metadataValues(book), seriesId: series.id })
  }
  const chapter = await p.createStructuralEntity('chapter', second.id, second.id), scene = await p.createStructuralEntity('scene', second.id, chapter.id)
  const source = await worldService.moveEntryToWorld(f.book.id, f.entry.id)
  const canonical = (await p.listEntitiesByBook(second.id, 'codexEntry'))[0]
  assert.equal(canonical.id, source.id); assert.equal(source.id, f.entry.id)
  assert.deepEqual(source.checkpoints.map(point => point.id), f.points.map(point => point.id))
  await assert.rejects(() => service.resolveEntryAt(canonical.id, { bookId: second.id, sceneId: scene.id }), /distinct numeric series order/)
  for (const [book, order] of [[f.book, '1'], [second, '2']]) await p.updateBookMetadata(book.id, { ...metadataValues(await p.getEntity(book.id)), seriesId: series.id, seriesOrder: order })
  assert.equal((await service.resolveEntryAt(canonical.id, { bookId: second.id, sceneId: scene.id })).content, 'FUTURE_SECRET')
  const copy = await worldService.copyWorldEntryToBook(second.id, source.id)
  assert.notEqual(copy.id, source.id)
  assert.ok(copy.checkpoints.every(point => !source.checkpoints.some(original => original.id === point.id)))
  assert.deepEqual(copy.checkpoints.map(point => point.content), source.checkpoints.map(point => point.content))
  assert.match((await service.resolveEntryAt(copy.id, { bookId: second.id, sceneId: scene.id })).content, /Baseline alive/, 'Local copies do not borrow another Book’s anchors')
  const localPoint = { ...copy.checkpoints[0], anchorBookId: second.id, sceneId: scene.id, content: 'Local state' }
  await service.saveCodexCheckpoints(second.id, copy.id, copy.checkpoints, [localPoint])
  assert.equal((await p.getEntity(source.id)).checkpoints[1].content, 'FUTURE_SECRET')
  assert.equal((await service.resolveEntryAt(copy.id, { bookId: second.id, sceneId: scene.id })).content, 'Local state')
  const points = (await p.getEntity(source.id)).checkpoints
  await service.saveCodexCheckpoints(second.id, source.id, points, points.map(point => ({ ...point, content: 'Shared state' })))
  assert.equal((await service.resolveEntryAt(source.id, { bookId: f.book.id, sceneId: f.scenes[3].id })).content, 'Shared state')
  assert.equal((await service.resolveEntryAt(source.id, { bookId: second.id, sceneId: scene.id })).content, 'Shared state')
  assert.equal((await service.resolveEntryAt(copy.id, { bookId: second.id, sceneId: scene.id })).content, 'Local state')
  await worldService.setWorldEntryHidden(f.book.id, source.id, true)
  assert.match((await service.resolveEntryAt(source.id, { bookId: second.id, sceneId: scene.id })).content, /Baseline alive/, 'Hidden anchor Books cannot leak checkpoint states')
  await worldService.setWorldEntryHidden(f.book.id, source.id, false)
  await p.updateBookMetadata(second.id, { ...metadataValues(await p.getEntity(second.id)), seriesId: '' }, 'remove')
  assert.equal((await p.getEntity(second.id)).worldId, world.id)
  assert.ok((await p.listEntitiesByBook(second.id, 'codexEntry')).some(entry => entry.id === source.id), 'Series changes never change lore ownership or availability')
  assert.match((await service.resolveEntryAt(source.id, { bookId: second.id, sceneId: scene.id })).content, /Baseline alive/)
  assert.equal((await service.resolveEntryAt(copy.id, { bookId: second.id, sceneId: scene.id })).content, 'Local state')
})
test('backup/import remaps local checkpoint anchors and preserves unresolved snapshots', async () => {
  const f = await fixture()
  await p.deleteEntityTree(f.scenes[3].id)
  const decoded = await decodeBookArchive(await encodeBookArchive(await p.readBookArchive(f.book.id)))
  const copy = copyBookArchive(decoded), imported = copy.data.entities.find(e => e.type === 'codexEntry')
  const firstScene = copy.data.entities.find(e => e.type === 'scene' && e.title === f.scenes[1].title)
  assert.notEqual(imported.checkpoints[0].id, f.points[0].id)
  assert.equal(imported.checkpoints[0].anchorBookId, copy.bookId); assert.equal(imported.checkpoints[0].sceneId, firstScene.id)
  assert.equal(imported.checkpoints[1].sceneId, 'missing-scene'); assert.equal(imported.checkpoints[1].content, 'FUTURE_SECRET')
  await p.writeBookArchive(copy.data)
  assert.equal((await service.resolveEntryAt(imported.id, { bookId: copy.bookId, sceneId: firstScene.id })).content, 'Traveler has arrived.')
})

test('author-chat cutoff intercepts Codex reads, searches, summaries and baseline edit attempts', async () => {
  const { executeCodexCutoffRead } = await import('../src/features/chat/chat-codex-cutoff.ts')
  const f = await fixture(), world = await service.readTimelineWorld(f.book.id)
  const entries = timeline.resolveTimelineEntities(await p.listEntitiesByBook(f.book.id, 'codexEntry'), { bookId: f.book.id, sceneId: f.scenes[2].id }, world)
  const call = (name, args) => ({ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } })
  const read = await executeCodexCutoffRead(f.book.id, call('read_entity', { entity_id: f.entry.id }), entries)
  assert.match(read, /Traveler has arrived/); assert.doesNotMatch(read, /FUTURE_SECRET|Baseline alive/)
  const summary = await executeCodexCutoffRead(f.book.id, call('read_summary', { entity_id: f.entry.id }), entries)
  assert.equal(JSON.parse(summary).state, 'missing')
  const results = await executeCodexCutoffRead(f.book.id, call('search_entities', { query: 'FUTURE_SECRET', types: ['codexEntry'] }), entries)
  assert.equal(JSON.parse(results).total, 0)
  const edit = await executeCodexCutoffRead(f.book.id, call('propose_document_edit', { entity_id: f.entry.id }), entries)
  assert.equal(JSON.parse(edit).ok, false)
})

test('reference views share a cutoff and never substitute a different body or unversioned summary', async () => {
  const { readReference } = await import('../src/features/editor/reference-preview.ts')
  const f = await fixture()
  const summary = await p.getOrCreateSummary(f.entry)
  await p.saveSummaryContent(summary.id, 'FUTURE_SECRET', Number.MAX_SAFE_INTEGER)
  const at = i => readReference(f.book, f.scenes[i].id, f.entry.id)
  assert.doesNotMatch((await at(0)).summary, /FUTURE_SECRET|Private secret/)
  const preview = await at(2)
  assert.equal(preview.content, 'Traveler has arrived.')
  assert.equal(preview.summary, preview.content)
  const state = await service.resolveEntryAt(f.entry.id, { bookId: f.book.id, sceneId: f.scenes[2].id })
  await (await p.database()).table('entities').update(f.entry.id, { timelineSummaries: [
    { ...state, sourceText: state.content, content: '**Traveling**' },
  ] })
  assert.equal((await at(2)).summary, '**Traveling**')
  await service.saveCodexCheckpoints(f.book.id, f.entry.id, f.entry.checkpoints, f.entry.checkpoints.map(point => ({ ...point, content: '' })))
  assert.equal((await at(2)).content, '')
  assert.doesNotMatch((await at(2)).summary, /Baseline|Traveling|FUTURE_SECRET/)
  const note = await p.createNote(f.book.id, 'Facts')
  await p.saveDocumentContent(note.id, '# Heading\n\n**Details**')
  assert.equal((await readReference(f.book, f.scenes[0].id, note.id)).content, '# Heading\n\n**Details**')
  const other = await p.createBook(initialAiSettings, 'Another book')
  await assert.rejects(readReference(other.book, null, note.id), /no longer available/)
})

test('character voice follows eligible checkpoints, carries across body-only edits, and can be cleared', async () => {
  const { saveVoiceProfile } = await import('../src/features/character-voice/voice-profile-service.ts')
  const f = await fixture(), { book, entry, scenes } = f
  const at = i => service.resolveEntryAt(entry.id, { bookId: book.id, sceneId: scenes[i].id }, 'strict')
  assert.equal((await at(0)).voiceProfile, undefined)
  const baseline = { speakingStyle: 'Casual', examples: 'All right.<!-- private aside -->', accent: '   ' }
  const saved = await saveVoiceProfile(book.id, entry, baseline)
  assert.equal(saved.content, entry.content)
  assert.deepEqual(saved.checkpoints, entry.checkpoints)
  assert.deepEqual((await at(1)).voiceProfile, { speakingStyle: 'Casual', examples: 'All right.' })
  const [first, future] = saved.checkpoints
  const middle = { ...first, id: crypto.randomUUID(), sceneId: scenes[2].id, content: 'Recovering.' }
  const updated = await service.saveCodexCheckpoints(book.id, entry.id, saved.checkpoints, [
    { ...future, voiceProfile: { mannerisms: 'FUTURE_VOICE' } },
    middle,
    { ...first, voiceProfile: { vocabulary: 'Formal' } },
  ])
  assert.equal((await at(0)).voiceProfile.speakingStyle, 'Casual')
  assert.deepEqual((await at(1)).voiceProfile, { vocabulary: 'Formal' })
  assert.deepEqual((await at(2)).voiceProfile, { vocabulary: 'Formal' })
  assert.doesNotMatch(JSON.stringify(await at(2)), /FUTURE_VOICE|private aside|FUTURE_SECRET/)
  assert.equal((await at(3)).voiceProfile.mannerisms, 'FUTURE_VOICE')
  await service.saveCodexCheckpoints(book.id, entry.id, updated.checkpoints, updated.checkpoints.map(point =>
    point.id === middle.id ? { ...point, voiceProfile: {} } : point))
  assert.equal((await at(2)).voiceProfile, undefined)
  assert.equal((await at(3)).voiceProfile.mannerisms, 'FUTURE_VOICE')
})

test('voice metadata survives article edits, backup, restored copies, and connected book imports', async () => {
  const { saveVoiceProfile } = await import('../src/features/character-voice/voice-profile-service.ts')
  const { writeConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')
  const { book, entry, scenes } = await fixture()
  const profile = {
    speakingStyle: 'Clipped', vocabulary: 'Nautical terms', accent: 'Coastal', mannerisms: 'Pauses',
    expressions: 'All aboard', examples: '— Пора.\n“Ready?”',
  }
  await p.saveDocumentContent(entry.id, 'Updated elsewhere')
  const saved = await saveVoiceProfile(book.id, entry, profile)
  assert.equal(saved.content, 'Updated elsewhere')
  await assert.rejects(saveVoiceProfile(book.id, entry, {}), /saved voice changed/)
  await service.saveCodexCheckpoints(book.id, entry.id, saved.checkpoints, saved.checkpoints.map(point =>
    point.sceneId === scenes[1].id ? { ...point, voiceProfile: { accent: 'Inland' } } : point))
  await p.saveDocumentContent(entry.id, 'Updated again')
  const archive = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(book.id)))
  for (const connected of [false, true]) {
    const { data, bookId } = copyBookArchive(archive)
    if (connected) {
      await writeConnectedBookArchive(data,
        { bookId, remoteBookId: 'voice-remote', endpoint: 'https://sync.example.test', createdAt: 1, updatedAt: 1 },
        { bookId, status: 'synced', remoteETag: 'voice-rev-1', localContentHash: '', updatedAt: 1 })
    } else await p.writeBookArchive(data)
    const copy = await p.getEntity(data.entities.find(item => item.type === 'codexEntry').id)
    assert.equal(copy.content, 'Updated again')
    assert.deepEqual(copy.voiceProfile, profile)
    const sceneId = data.entities.find(item => item.type === 'scene' && item.title === scenes[1].title).id
    assert.deepEqual((await service.resolveEntryAt(copy.id, { bookId, sceneId })).voiceProfile, { accent: 'Inland' })
    await saveVoiceProfile(bookId, copy, {})
    assert.equal((await p.getEntity(copy.id)).voiceProfile, undefined)
    assert.deepEqual((await p.getEntity(entry.id)).voiceProfile, profile)
  }
})

test('World voice edits respect canonical ownership, hidden entries and independent copies', async () => {
  const { saveVoiceProfile } = await import('../src/features/character-voice/voice-profile-service.ts')
  const { decodeWorldArchive, exportWorldArchiveBlob } = await import('../src/data/world-archive.ts')
  const { book, entry } = await fixture()
  const world = await worldService.createWorld('Voices')
  await worldService.setBookWorld(book.id, world.id)
  const canonical = await worldService.moveEntryToWorld(book.id, entry.id)
  await assert.rejects(saveVoiceProfile(book.id, entry, {}), /no longer available/)
  const edited = await saveVoiceProfile(world.id, canonical, { examples: 'Aye' })
  const archive = await decodeWorldArchive(await exportWorldArchiveBlob(world.id))
  assert.equal(archive.entities.find(row => row.id === canonical.id).voiceProfile.examples, 'Aye')
  const copy = await worldService.copyWorldEntryToBook(book.id, canonical.id)
  assert.deepEqual(copy.voiceProfile, edited.voiceProfile)
  await saveVoiceProfile(book.id, copy, { examples: 'Yes' })
  await worldService.setWorldEntryHidden(book.id, canonical.id, true)
  await assert.rejects(saveVoiceProfile(book.id, edited, {}), /no longer available/)
  assert.equal((await p.getEntity(canonical.id)).voiceProfile.examples, 'Aye')
  await p.archiveCodexEntry(copy.id)
  await assert.rejects(saveVoiceProfile(book.id, copy, {}), /no longer available/)
})

test('one request indexes scene order once across all Codex entries and refreshes it on the next request', async t => {
  const f = await fixture()
  t.after(() => p.deleteEntityTree(f.book.id))
  const world = await service.readTimelineWorld(f.book.id)
  const cutoff = { bookId: f.book.id, sceneId: f.scenes[2].id }
  const entries = Array.from({ length: 12 }, (_, i) => ({ ...f.entry, id: 'hero-' + i }))
  const expected = timeline.timelineOrderSignature(world)
  assert.equal(timeline.resolveCodexState(f.entry, cutoff, world).orderSignature, expected)
  let reads = 0
  const snapshot = { books: world.books, get outline() { reads++; return world.outline } }
  function check(text) {
    reads = 0
    const result = timeline.resolveTimelineEntities(entries, cutoff, snapshot)
    assert.equal(result.length, entries.length)
    assert.ok(result.every(row => row.content === text && row.checkpoints === undefined))
    assert.equal(reads, 1, 'Only one outline lookup is needed for this single-volume request')
  }
  check('Traveler has arrived.')
  world.outline.find(row => row.id === f.scenes[3].id).order = (f.scenes[1].order + f.scenes[2].order) / 2
  check('FUTURE_SECRET')
  world.outline = world.outline.filter(row => row.id !== f.scenes[3].id)
  check('Traveler has arrived.')
})
