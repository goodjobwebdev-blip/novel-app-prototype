import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { choosePlayer, keepEnding, readPlay, removeTurns } = await import('../src/data/visual-novel.ts')
const { previewDeletion } = await import('../src/features/interactive-story/engine.ts')
const { draftContinuity, readBookContinuity } = await import('../src/features/scene-drafts/continuity.ts')
const { readOpeningChanges } = await import('../src/features/visual-novel/live/opening-changes.ts')
const { changeSceneDrafts, sceneDraftKey, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { playableSummary, projectBookScenes } = await import('../src/features/scene-drafts/scene-reader.ts')
const { playableWordCounts } = await import('../src/features/editor/usePlayableCounts.ts')
const { legacyEnding } = await import('../scripts/vn-playtest.mjs')
const { finishLiveScene, regenerateEndingSummary } = await import('../src/features/visual-novel/live/finish.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { createLiveOpening } = await import('../src/features/visual-novel/live/prompt.ts')
const { readSceneSetup } = await import('../src/features/visual-novel/session.ts')
const { createWorld, deleteWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')
const entities = db.table('entities')

const key = (scene, draftId = 'original') => sceneDraftKey(scene, draftId)
const roles = async scene => (await readSceneSetup(key(scene))).entries
const select = async (scene, id, draftId) => (await choosePlayer((await readPlay(key(scene, draftId))).state, id)).state
const promote = (scene, id) => changeSceneDrafts(scene, { type: 'promote', id })
const context = (scene, ids = []) => buildContextValues({
  type: 'scene', bookId: scene.bookId, currentSceneId: scene.id, currentSceneText: '',
  profile: { ...p.defaultGenerationContextProfile, codexEntryIds: ids },
})
const summary = async scene => playableSummary((await projectBookScenes([scene]))[0])
const meetingSummary = 'Two old friends had coffee.'
const revealed = 'Kate knows John is a detective.'
const followUp = 'Kate sent a coded message.'

async function fixture(t, worldId) {
  const { book: { id }, chapter } = await book(t)
  if (worldId) await setBookWorld(id, worldId)
  await entities.update(id, { overview: 'A reunion at the station.' })
  const john = await p.createCodexEntry(id, 'John')
  const kate = await p.createCodexEntry(worldId ?? id, 'Kate')
  await entities.update(kate.id, { content: 'Kate is a journalist.' })
  const meeting = await p.createStructuralEntity('scene', id, chapter.id, 'Café', 'visualNovel')
  const prose = await p.createStructuralEntity('scene', id, chapter.id, 'The platform')
  const next = await p.createStructuralEntity('scene', id, chapter.id, 'Afterwards', 'visualNovel')
  return { id, meeting, prose, next, john, kate }
}

// Exercise the full request, validation and transaction paths with only the
// provider replaced. Each scene is one fully revealed turn.
async function finish(state, text, summary, changes = []) {
  const signal = new AbortController().signal
  const raw = JSON.stringify({ schemaVersion: 1, elements: [{ speaker: 'narrator', text, changes }] })
  const client = {
    fits: () => true,
    generate: async () => ({ raw }),
    summarize: async () => JSON.stringify({ summary }),
  }
  const { saved } = await playLiveTurn(state, { kind: 'start' }, signal, client)
  if (changes.some(change => change.kind === 'introduce')) return legacyEnding(saved, summary)
  return finishLiveScene(saved.state, signal, client)
}

async function meet({ meeting, john, kate }) {
  const state = await select(meeting, john.id)
  const { opening } = await createLiveOpening(state)
  const alias = Object.keys(opening.referenceMap).find(name => opening.referenceMap[name].entryId === kate.id)
  assert.ok(alias)
  return finish(state, 'John shows Kate his badge while Emily serves coffee.', meetingSummary, [
    { kind: 'introduce', alias: 'waitress', loreType: 'character', title: 'Emily', description: 'Works at the café.' },
    { kind: 'situation', location: null, present: ['player', alias, 'waitress'] },
    { kind: 'progress', target: alias, change: revealed },
    { kind: 'progress', target: 'waitress', change: 'Has seen the badge.' },
  ])
}

test('only the selected legacy ending feeds later prose, the character picker and live openings', async t => {
  const data = await fixture(t)
  const { meeting, prose, next, john, kate, id } = data
  const draft = await p.createCodexEntry(id, 'Private notes')
  await entities.update(draft.id, { codexStatus: 'draft' })
  const { result } = await meet(data)
  const emily = result.discoveries[0].entryId
  assert.equal(await entities.get(emily), undefined)
  assert.equal((await p.getEntity(kate.id)).content, 'Kate is a journalist.')
  const before = await roles(meeting)
  assert.ok(!before.some(entry => entry.id === emily))
  assert.doesNotMatch(before.find(entry => entry.id === kate.id).content, /detective/)
  const after = await context(prose, [emily, kate.id])
  assert.match(after.manualAdditionalContext, /detective/)
  assert.match(after.manualAdditionalContext, /Has seen the badge/)
  const byName = await buildContextValues({
    type: 'scene', bookId: id, currentSceneId: prose.id, currentSceneText: 'Emily waits.',
    profile: p.defaultGenerationContextProfile, previousScenesForCodexTriggers: 0,
  })
  assert.match(byName.automaticCodexContext, /Has seen the badge/)
  const visible = after.temporalCodex.find(entry => entry.id === emily)
  assert.equal(visible.codexStatus, 'draft')
  assert.equal(visible.bookId, id)
  assert.equal(visible.vnDiscovery.sourceTurnId, result.headTurnId)
  assert.deepEqual((await roles(next)).filter(entry => entry.title === 'Emily').map(entry => entry.id), [emily])

  const selected = await select(next, john.id)
  const prompt = async () => (await createLiveOpening(selected)).opening.orderedMessages[0].content
  const initial = await prompt()
  assert.match(initial, /Emily/)
  assert.match(initial, /detective/)
  assert.doesNotMatch(initial, /Private notes/)
  const both = await changeSceneDrafts(meeting, { type: 'create', format: 'visualNovel', name: 'No disclosure' })
  const alternateId = sceneDrafts(both).at(-1).id
  const alternate = await select(both, john.id, alternateId)
  const alternateOpening = await createLiveOpening(alternate)
  assert.doesNotMatch(alternateOpening.opening.orderedMessages[0].content, /Emily|detective/)
  await finish(alternate, 'The badge stays in a pocket.', meetingSummary)
  assert.equal(await prompt(), initial)

  const switched = await promote(both, alternateId)
  assert.equal(await summary(switched), meetingSummary)
  assert.doesNotMatch(await prompt(), /Emily|detective/)
  assert.ok(!(await roles(next)).some(entry => entry.id === emily))
  assert.doesNotMatch((await context(prose, [emily, kate.id])).manualAdditionalContext, /Emily|detective/)
  const restored = await promote(switched, 'original')
  assert.equal(await prompt(), initial)
  assert.deepEqual((await roles(next)).filter(entry => entry.title === 'Emily').map(entry => entry.id), [emily])
  const withProse = await changeSceneDrafts(restored, { type: 'create', name: 'Manuscript' })
  await promote(withProse, sceneDrafts(withProse).at(-1).id)
  assert.doesNotMatch(await prompt(), /Emily|detective/)
  assert.ok(!(await roles(next)).some(entry => entry.id === emily))
})

test('review compares the saved opening with visible Codex, scene and narration inputs only', async t => {
  const { id, meeting, john, kate, next } = await fixture(t)
  const { story } = await finish(await select(meeting, john.id), 'The train arrives.', meetingSummary)
  assert.deepEqual(await readOpeningChanges(story), [])
  await entities.update(kate.id, { title: 'Katherine', content: 'A reporter. <!--PRIVATE_COMMENT-->' })
  await entities.update(meeting.id, { planDescription: 'Look for the conductor.', planCharacterIds: [kate.id], language: 'Italian' })
  const added = await p.createCodexEntry(id, 'Ticket')
  const draft = await p.createCodexEntry(id, 'PRIVATE_DRAFT')
  await entities.update(draft.id, { codexStatus: 'draft' })
  const first = await draftContinuity(key(meeting))
  assert.match(first.noticeId, /^[0-9a-f]{64}$/)
  await entities.update(next.id, { title: 'FUTURE_TITLE' })
  assert.equal((await draftContinuity(key(meeting))).noticeId, first.noticeId)
  const changes = await readOpeningChanges(story)
  const find = label => changes.find(row => row.label === label)
  assert.equal(find('Codex · Kate · Name').now, 'Katherine')
  assert.equal(find('Codex · Kate · Description').before, 'Kate is a journalist.')
  assert.equal(find('Codex · Kate · Description').now, 'A reporter.')
  assert.equal(find('Starting cast · Kate').now, 'Present')
  assert.equal(find('Scene plan').now, 'Look for the conductor.')
  assert.equal(find('Language').now, 'Italian')
  assert.ok(find('Codex · Ticket · Now included'))
  assert.doesNotMatch(JSON.stringify(changes), /PRIVATE_|FUTURE_/)
  assert.ok(!JSON.stringify(changes).includes(added.id))
  await entities.update(john.id, { archivedAt: 1, content: 'PRIVATE_ARCHIVED' })
  const missing = await readOpeningChanges(story)
  assert.ok(missing.some(row => row.label === 'Codex · John · No longer included'))
  assert.doesNotMatch(JSON.stringify(missing), /PRIVATE_/)
  assert.notEqual((await draftContinuity(key(meeting))).noticeId, first.noticeId)
  assert.deepEqual((await readPlay(key(meeting))).story, story)
  assert.equal(await summary(meeting), meetingSummary)
})

test('adding or editing Codex entries during play and after finishing keeps the original ending available', async t => {
  const { id, meeting, john, kate, next, prose } = await fixture(t)
  const signal = new AbortController().signal
  const client = {
    fits: () => true,
    generate: async () => ({ raw: JSON.stringify({ schemaVersion: 1, elements: [{ speaker: 'narrator', text: 'The last train leaves.' }] }) }),
    summarize: async () => JSON.stringify({ summary: meetingSummary }),
  }
  const { saved } = await playLiveTurn(await select(meeting, john.id), { kind: 'start' }, signal, client)
  await p.createCodexEntry(id, 'A new character')
  assert.equal((await draftContinuity(saved.state)).noticeId, undefined)
  await entities.update(kate.id, { content: 'Kate moved away.' })
  assert.ok((await draftContinuity(saved.state)).noticeId)
  const done = await finishLiveScene(saved.state, signal, client)
  await p.createCodexEntry(id, 'Another new character')
  assert.equal(await summary(meeting), meetingSummary)
  assert.equal((await draftContinuity(key(next))).gaps, 0)
  const prepared = await buildContextValues({
    type: 'scene', bookId: id, currentSceneId: prose.id, currentSceneText: '',
    profile: { ...p.defaultGenerationContextProfile, includePreviousSceneWhenEmpty: true },
  })
  assert.match(prepared.previousSceneText, /The last train leaves/)
  assert.deepEqual((await readPlay(done.state)).story.opening, saved.story.opening)
  await entities.update(kate.id, { content: 'Kate came back.' })
  assert.equal(await summary(meeting), meetingSummary)
})

test('Book and Codex edits preserve both finished main scenes, their word counts and consequences without acknowledgement', async t => {
  const data = await fixture(t)
  const { id, meeting, next, john, kate } = data
  const first = await meet(data)
  const second = await finish(await select(next, john.id), 'A radio clicks.', followUp)
  const scenes = [meeting, next]
  const counts = await playableWordCounts(scenes)
  assert.equal(counts.get(next.id), 3)
  const later = await p.createStructuralEntity('scene', id, next.parentId, 'Later', 'visualNovel')

  await entities.update(kate.id, { content: 'Kate writes for the evening paper.' })
  await entities.update(id, { overview: 'A new Book overview.', writingStyle: 'Concise' })
  await entities.update(meeting.id, { planDescription: 'Look for the conductor.' })
  const current = await readBookContinuity(id)
  assert.deepEqual(current.sources.map(source => source.summary), [meetingSummary, followUp])
  assert.deepEqual([...current.gaps], [later.id])
  assert.equal((await draftContinuity(key(later))).gaps, 0)
  assert.deepEqual(await playableWordCounts(scenes), counts)
  const [cafe, radio] = await projectBookScenes(scenes)
  assert.match(cafe.content, /John shows Kate his badge/)
  assert.match(radio.content, /A radio clicks/)
  const entries = await roles(later)
  assert.match(entries.find(row => row.id === kate.id).content, /evening paper[\s\S]*detective/)
  assert.equal(entries.filter(row => row.title === 'Emily').length, 1)
  assert.deepEqual((await readPlay(first.state)).result, first.result)
  assert.deepEqual((await readPlay(second.state)).result, second.result)
})

test('acknowledging a change is optional and scoped to the saved ending and current changes', async t => {
  const data = await fixture(t)
  const { id, meeting, john, kate, next } = data
  const done = await meet(data)
  await entities.update(kate.id, { content: 'Kate owns the station.' })
  const notice = await draftContinuity(done.state)
  assert.ok(notice.noticeId)
  const later = await draftContinuity(key(next))
  assert.equal(later.gaps, 0)
  assert.equal(later.firstGap, undefined)
  assert.equal(await summary(meeting), meetingSummary)
  await assert.rejects(keepEnding(done.state, 'outdated'), /changed during review/)
  const kept = await keepEnding(done.state, notice.noticeId)
  assert.equal((await draftContinuity(kept.state)).noticeId, undefined)
  assert.equal(kept.state.phase, 'finished')
  assert.equal(kept.state.headTurnId, done.state.headTurnId)
  assert.equal(kept.state.playerEntryId, john.id)
  assert.deepEqual(kept.story.opening, done.story.opening)
  assert.deepEqual(kept.story.turns, done.story.turns)
  assert.deepEqual(kept.result.discoveries, done.result.discoveries)
  assert.deepEqual(kept.result.progressions, done.result.progressions)
  assert.equal((await draftContinuity(key(next))).gaps, 0)
  assert.equal(await summary(meeting), meetingSummary)
  assert.equal((await readBookContinuity(id)).transcripts.get(meeting.id).status, 'ready')
  assert.ok((await roles(next)).some(entry => entry.title === 'Emily'))
  await assert.rejects(keepEnding(done.state, notice.noticeId), { code: 'DOCUMENT_CONFLICT' })
  await p.createCodexEntry(id, 'Later addition')
  assert.equal(await summary(meeting), meetingSummary)
  await entities.update(kate.id, { content: 'Kate sold the station.' })
  assert.ok((await draftContinuity(kept.state)).noticeId)
  assert.equal(await summary(meeting), meetingSummary)
  await entities.update(kate.id, { content: 'Kate owns the station.' })
  assert.equal((await draftContinuity(kept.state)).noticeId, undefined)
  assert.equal(await summary(meeting), meetingSummary)
  await removeTurns({ ...previewDeletion(kept.story, kept.state.headTurnId), confirmed: true })
  assert.equal((await draftContinuity(key(meeting))).staleRestart, true)
})

test('regenerating a reviewed summary uses saved lines and commits only for the same review', async t => {
  const { id, meeting, john, kate } = await fixture(t)
  const done = await finish(await select(meeting, john.id), 'The train waits.', meetingSummary)
  await entities.update(kate.id, { content: 'Kate owns the station.' })
  const { noticeId } = await draftContinuity(done.state)
  const refresh = (summarize, signal = new AbortController().signal) =>
    regenerateEndingSummary(done.state, noticeId, signal, { fits: () => true, summarize,
      generate: async () => assert.fail('Refreshing must never generate a turn') })
  await assert.rejects(refresh(async () => '{"summary":""}'), /nonempty/)
  const controller = new AbortController()
  await assert.rejects(refresh(async () => {
    controller.abort()
    return '{"summary":"Cancelled."}'
  }, controller.signal), { name: 'AbortError' })
  await assert.rejects(refresh(async () => {
    await entities.update(kate.id, { content: 'Different again.' })
    return '{"summary":"Stale."}'
  }), /changed during review/)
  await assert.rejects(refresh(async () => assert.fail('Reject stale review before sending')), /changed during review/)
  assert.deepEqual((await readPlay(done.state)).result, done.result)
  await entities.update(kate.id, { content: 'Kate owns the station.' })
  const saved = await refresh(async messages => {
    assert.match(messages[1].content, /The train waits/)
    assert.doesNotMatch(messages[1].content, /Kate owns|Two old friends|assistantJson|direction/)
    return '{"summary":"A train waited."}'
  })
  assert.deepEqual(saved.story.turns, done.story.turns)
  assert.deepEqual(saved.story.opening, done.story.opening)
  assert.equal(saved.result.summary, 'A train waited.')
  assert.equal(await summary(meeting), 'A train waited.')
  assert.equal(await db.table('vnResults').where('bookId').equals(id).count(), 1)
  await assert.rejects(keepEnding(saved.state, noticeId), /changed during review/)
})

test('review does not guess when an old opening lacks comparable details', async t => {
  const { meeting, john } = await fixture(t)
  const { story } = await finish(await select(meeting, john.id), 'They wait.', meetingSummary)
  const legacy = { ...story, opening: { ...story.opening, continuityRevision: undefined,
    orderedMessages: [{ role: 'system', content: 'Legacy protocol\n\nOpening data\n{invalid' }] } }
  await entities.update(john.id, { content: 'A new detail.' })
  assert.deepEqual(await readOpeningChanges(legacy), [])
})

test('switching or deleting an earlier ending never withdraws the following scene', async t => {
  const data = await fixture(t)
  const { id, meeting, next, john } = data
  const main = await meet(data)
  const both = await changeSceneDrafts(meeting, { type: 'create', format: 'visualNovel', name: 'Other meeting' })
  const alternateId = sceneDrafts(both).at(-1).id
  const alternate = await finish(await select(both, john.id, alternateId), 'They talk about trains.', meetingSummary)
  assert.equal(main.result.summary, alternate.result.summary)
  const later = await finish(await select(next, john.id), 'A radio clicks.', followUp)
  assert.equal(await summary(next), followUp)
  const other = await promote(both, alternateId)
  const changed = await readBookContinuity(id)
  assert.ok((await draftContinuity(later.state)).noticeId)
  assert.ok((await readOpeningChanges(later.story)).some(row => row.label === 'Earlier scenes'))
  assert.ok(changed.sources.some(source => source.sceneId === next.id))
  assert.equal(await summary(next), followUp)
  assert.deepEqual((await readPlay(key(next))).story.turns, later.story.turns)
  await promote(other, 'original')
  assert.equal((await draftContinuity(later.state)).noticeId, undefined)
  assert.equal(await summary(next), followUp)

  await removeTurns({ ...previewDeletion(main.story, main.state.headTurnId), confirmed: true })
  const removed = await readBookContinuity(id)
  assert.ok(removed.gaps.has(meeting.id))
  assert.ok(!removed.gaps.has(next.id))
  const after = await draftContinuity(later.state)
  assert.equal(after.gaps, 1)
  assert.equal(after.firstGap.title, meeting.title)
  assert.equal(after.firstGap.status, 'unfinished')
  assert.equal(after.firstGap.number, 2)
  assert.equal(await summary(next), followUp)
  assert.ok(!(await roles(next)).some(entry => entry.title === 'Emily'))
  assert.doesNotMatch(JSON.stringify((await context(next)).temporalCodex), /Emily|detective/)
})

test('moving a scene before its player discovery keeps its ending without introducing future lore', async t => {
  const data = await fixture(t)
  const { next, meeting, id } = data
  const main = await meet(data)
  const emily = main.result.discoveries[0].entryId
  const later = await finish(await select(next, emily), 'She closes the café.', 'The café closed.')
  assert.equal(later.state.playerEntryId, emily)
  assert.equal(await summary(next), 'The café closed.')
  await p.placeStructuralEntity(next.id, meeting.parentId, meeting.id)
  assert.ok(!(await roles(next)).some(entry => entry.id === emily))
  assert.equal((await readBookContinuity(id)).transcripts.get(next.id).status, 'ready')
  assert.equal(await summary(next), 'The café closed.')
  assert.equal((await readPlay(key(next))).state.playerEntryId, emily)
  assert.doesNotMatch(JSON.stringify((await context(next)).temporalCodex), /Emily|detective/)
})

test('hiding a shared World character removes her lore but keeps the scene and other discoveries', async t => {
  const world = await createWorld('Stations')
  const data = await fixture(t, world.id)
  const { kate, id, meeting, prose } = data
  t.after(async () => {
    await p.deleteEntityTree(kate.id)
    await deleteWorld(world.id)
  })
  const other = await book(t)
  await setBookWorld(other.book.id, world.id)
  await meet(data)
  assert.match((await context(prose, [kate.id])).manualAdditionalContext, /detective/)
  const separate = await context(other.scene, [kate.id])
  assert.match(separate.manualAdditionalContext, /journalist/)
  assert.doesNotMatch(JSON.stringify(separate.temporalCodex), /Emily|detective/)
  assert.equal((await p.getEntity(kate.id)).content, 'Kate is a journalist.')

  await entities.update(id, { hiddenWorldEntryIds: [kate.id] })
  assert.equal(await summary(meeting), meetingSummary)
  const visible = (await context(prose)).temporalCodex
  assert.ok(visible.some(entry => entry.title === 'Emily'))
  assert.ok(!visible.some(entry => entry.id === kate.id))
  assert.doesNotMatch(JSON.stringify(visible), /detective|journalist/)
  assert.equal((await readPlay(key(meeting))).result.summary, meetingSummary)
})

test('automatic Codex context uses the consequence until the start of an authored checkpoint', async t => {
  const data = await fixture(t)
  const { id, kate, meeting, prose, next } = data
  await entities.update(kate.id, {
    autoIncludeTriggers: ['Kate'],
    checkpoints: [{
      id: 'later', label: 'New evidence', anchorBookId: id, sceneId: next.id,
      content: 'Kate now doubts the badge.', revision: 1,
    }],
  })
  await meet(data)
  const automatic = async scene => (await buildContextValues({
    type: 'scene', bookId: id, currentSceneId: scene.id, currentSceneText: 'Kate waits.',
    alternateDraft: true, profile: p.defaultGenerationContextProfile, previousScenesForCodexTriggers: 0,
  })).automaticCodexContext
  const source = await automatic(meeting)
  assert.match(source, /journalist/)
  assert.doesNotMatch(source, /detective|doubts/)
  assert.match(await automatic(prose), /detective/)
  const authored = await automatic(next)
  assert.match(authored, /doubts the badge/)
  assert.doesNotMatch(authored, /detective/)
})

test('earlier summary changes are available for comparison without excluding the ending', async t => {
  const { book: { id }, chapter } = await book(t)
  await entities.update(id, { overview: 'A train journey.' })
  const john = await p.createCodexEntry(id, 'John')
  const later = await p.createStructuralEntity('chapter', id, id, 'Arrival')
  const encounter = await p.createStructuralEntity('scene', id, later.id, 'Midnight', 'visualNovel')
  const future = await p.createStructuralEntity('scene', id, later.id, 'Tomorrow')
  const summaryRow = await p.getOrCreateSummary(chapter)
  const original = 'John boarded the train.'
  await p.saveSummaryContent(summaryRow.id, original, chapter.updatedAt)
  const finished = await finish(await select(encounter, john.id), 'A bell rings.', followUp)
  await entities.update(future.id, { content: 'John leaves the station.' })
  assert.equal(await summary(encounter), followUp)
  await entities.update(summaryRow.id, { content: 'The train left without John.' })
  assert.ok((await draftContinuity(finished.state)).noticeId)
  const comparison = (await readOpeningChanges(finished.story)).find(row => row.label === 'Earlier summaries')
  assert.match(comparison.before, /John boarded the train/)
  assert.match(comparison.now, /The train left without John/)
  assert.equal(await summary(encounter), followUp)
  assert.deepEqual((await readPlay(key(encounter))).result, finished.result)
  await entities.update(summaryRow.id, { content: original })
  assert.equal(await summary(encounter), followUp)
})

test('a checkpoint resets effective lore without withdrawing current or legacy endings', async t => {
  const data = await fixture(t)
  const { id, kate, meeting, next, john } = data
  await meet(data)
  const later = await finish(await select(next, john.id), 'A radio clicks.', followUp)
  const point = sceneId => ({
    id: 'reset', label: 'Back to baseline', anchorBookId: id, sceneId,
    content: 'Kate is a journalist.', revision: 1,
  })
  // A checkpoint at the start of Café does not erase the fact gained at its end.
  await entities.update(kate.id, { checkpoints: [point(meeting.id)] })
  assert.equal(await summary(next), followUp)
  await entities.update(kate.id, { checkpoints: [point(next.id)] })
  assert.equal((await draftContinuity(key(meeting))).noticeId, undefined)
  assert.ok((await draftContinuity(key(next))).noticeId)
  assert.equal(await summary(next), followUp)
  assert.doesNotMatch((await roles(next)).find(row => row.id === kate.id).content, /detective/)
  assert.equal((await readPlay(key(next))).result.summary, later.result.summary)
  await entities.update(kate.id, { checkpoints: [] })
  assert.equal(await summary(next), followUp)

  // Existing openings used the authored-only digest. The frozen lore provides
  // evidence about progression visibility that this older digest lacks.
  const current = await readBookContinuity(id)
  const { opening } = later.story
  const old = await current.revision(next.id, john.id, { ...opening, continuityRevision: 'legacy' })
  assert.match(old, /^[a-f0-9]{64}$/)
  await db.table('vnFrames').update(opening.id, { continuityRevision: old })
  assert.equal(await summary(next), followUp)
  await entities.update(kate.id, { checkpoints: [point(next.id)] })
  assert.ok((await draftContinuity(key(next))).noticeId)
  assert.equal(await summary(next), followUp)
  await entities.update(kate.id, { checkpoints: [] })
  assert.equal(await summary(next), followUp)
})
