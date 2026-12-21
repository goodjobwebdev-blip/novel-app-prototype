import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
const { advancePlay, choosePlayer, keepEnding, readMemoryFrames, readPlay } = await import('../src/data/visual-novel.ts')
const { createCharacterChat } = await import('../src/features/chat/character-chat.ts')
const { shotRequestId } = await import('../src/features/interactive-story/result.ts')
const { draftContinuity, readBookContinuity } = await import('../src/features/scene-drafts/continuity.ts')
const { changeSceneDrafts, sceneDraftKey, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { playableSummary, projectBookScenes } = await import('../src/features/scene-drafts/scene-reader.ts')
const { finishLiveScene } = await import('../src/features/visual-novel/live/finish.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { prepareMemory } = await import('../src/features/visual-novel/live/memory.ts')
const { readShotAsset } = await import('../src/features/visual-novel/media/queue.ts')
const { prepareTurn, readingView, readSceneSetup } = await import('../src/features/visual-novel/session.ts')
const { readDiscoveryLinks } = await import('../src/features/visual-novel/useDiscoveryLinks.ts')
const { createWorld, deleteWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')

const signal = new AbortController().signal
const key = (scene, draftId = 'original') => sceneDraftKey(scene, draftId)
const select = async (scene, id, draft) => choosePlayer((await readPlay(key(scene, draft))).state, id)
const promote = (scene, id) => changeSceneDrafts(scene, { type: 'promote', id })
const roles = async scene => (await readSceneSetup(key(scene))).entries
const summary = async scene => playableSummary((await projectBookScenes([scene]))[0])
const narration = text => ({ speaker: 'narrator', text })
const start = { kind: 'start' }
const noSummary = () => assert.fail('Unexpected memory request')

async function play({ state }, action, elements, overrides = {}) {
  // Whitespace in provider responses must survive both serialization and ID changes.
  const raw = ' \n' + JSON.stringify({ schemaVersion: 1, elements }, null, 2) + '\n'
  return (await playLiveTurn(state, action, signal, {
    fits: () => true, summarize: noSummary, generate: async () => ({ raw }), ...overrides,
  })).saved
}

const finish = ({ state }, summary) => finishLiveScene(state, signal, {
  fits: () => true, summarize: async () => JSON.stringify({ summary }),
})

async function restore(t, id) {
  const file = encodeBookArchive(await p.readBookArchive(id))
  const { bookId, data } = await prepareBookCopy(await decodeBookArchive(file))
  assert.notEqual(bookId, id)
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  const rows = await p.listEntitiesByBook(bookId)
  return { bookId, rows, scene: title => rows.find(row => row.type === 'scene' && row.title === title) }
}

async function retainPicture({ state }) {
  const { bookId, sceneId, draftId, headTurnId: turnId } = state
  const image = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC', 'base64')], { type: 'image/png' })
  const assetId = crypto.randomUUID()
  await db.table('galleryImages').add({
    id: assetId, bookId, kind: 'image', image, thumbnail: image, width: 1, height: 1,
    kept: false, prompt: 'The station café', sourceIds: [], createdAt: Date.now(),
  })
  await db.table('vnShots').add({
    bookId, sceneId, draftId, turnId, elementIndex: 0, assetId, requestId: shotRequestId(state, turnId, 0),
  })
  return image
}

test('a Book copy preserves the ending even when its acknowledged inputs change again', async t => {
  const { book: { id }, chapter } = await book(t)
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Reviewed', 'visualNovel')
  await db.table('entities').update(id, { overview: 'An evening at the station.' })
  const john = await p.createCodexEntry(id, 'John')
  const done = await finish(await play(await select(scene, john.id), start, [narration('John arrives.')]), 'The arrival.')
  await db.table('entities').update(john.id, { content: 'A new detail.' })
  const notice = await draftContinuity(done.state)
  await keepEnding(done.state, notice.noticeId)
  await p.createCodexEntry(id, 'Added later')
  const copy = await restore(t, id)
  const restored = copy.scene('Reviewed')
  assert.equal(await summary(restored), 'The arrival.')
  const reading = await readPlay(key(restored))
  assert.match(reading.result.reviewedRevision, /^v2:/)
  assert.equal(reading.story.turns[0].elements[0].text, 'John arrives.')
  await db.table('entities').update(john.id, { content: 'A different detail.' })
  const stale = await restore(t, id)
  assert.equal(await summary(stale.scene('Reviewed')), 'The arrival.')
  assert.ok((await draftContinuity(key(stale.scene('Reviewed')))).noticeId)
})

test('a detached World player, private ending and later discovery player survive import and promotion', async t => {
  const { book: { id }, scene, chapter } = await book(t)
  const world = await createWorld('Stations')
  const kate = await p.createCodexEntry(world.id, 'Kate')
  t.after(async () => {
    await p.deleteEntityTree(kate.id)
    await deleteWorld(world.id)
  })
  await setBookWorld(id, world.id)
  await db.table('entities').update(id, { overview: 'A train journey.' })
  await db.table('entities').update(scene.id, { content: 'Kate boards a train.' })
  const meeting = await p.createStructuralEntity('scene', id, chapter.id, 'Café', 'visualNovel')
  const later = await p.createStructuralEntity('scene', id, chapter.id, 'Platform', 'visualNovel')
  const original = await play(await select(meeting, kate.id), start, [{
    speaker: 'guest', text: 'Here is your ticket.', shot: { direction: 'Emily by the café door.' },
    changes: [
      { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Emily', description: 'A conductor.' },
      { kind: 'situation', location: null, present: ['player', 'guest'] },
      { kind: 'progress', target: 'player', change: 'Has a ticket.' },
      { kind: 'progress', target: 'guest', change: 'Recognizes Kate.' },
    ],
  }])
  const image = await retainPicture(original)
  const main = await finish(original, 'Kate had coffee.')
  const guest = main.state.discoveryChoices[0]
  const both = await changeSceneDrafts(meeting, { type: 'create', format: 'visualNovel', name: 'Alone' })
  const alt = sceneDrafts(both).at(-1).id
  const alternate = await play(await select(both, kate.id, alt), start, [narration('Nobody arrives.')])
  await finish(alternate, main.result.summary)
  await createCharacterChat(id, [{ entryId: guest.entryId, label: 'Emily' }], { bookId: id, sceneId: later.id, position: 0 })
  const next = await play(await select(later, guest.entryId), start, [narration('A whistle blows.')])
  await finish(next, 'Emily left the station.')

  const copy = await restore(t, id)
  const first = copy.scene('Café')
  const second = copy.scene('Platform')
  const restored = await readPlay(key(first))
  const player = copy.rows.find(row => row.type === 'codexEntry' && row.title === 'Kate')
  assert.equal(player.worldId, undefined)
  assert.notEqual(player.id, kate.id)
  assert.equal(restored.state.playerEntryId, player.id)
  assert.equal(restored.story.opening.referenceMap.player.entryId, player.id)
  assert.deepEqual(restored.story.opening.orderedMessages, original.story.opening.orderedMessages)
  assert.equal(copy.scene(scene.title).content, 'Kate boards a train.')
  assert.equal(await summary(first), main.result.summary)
  const privatePlay = await readPlay(key(first, sceneDrafts(first).at(-1).id))
  assert.equal(privatePlay.result.summary, main.result.summary)
  assert.equal(privatePlay.story.turns[0].assistantJson, alternate.story.turns[0].assistantJson)

  const emily = restored.state.discoveryChoices[0]
  const { assetId } = restored.result.discoveries[0]
  assert.notEqual(emily.entryId, guest.entryId)
  assert.notEqual(assetId, main.result.discoveries[0].assetId)
  assert.notEqual(emily.localId, guest.localId)
  assert.equal(emily.sourceTurnId, restored.state.headTurnId)
  assert.equal(emily.localId, restored.result.discoveries[0].localId)
  assert.equal((await p.getEntity(emily.entryId)).codexStatus, 'draft')
  const links = await readDiscoveryLinks(copy.bookId, [emily.entryId, guest.entryId])
  assert.deepEqual(links.get(emily.entryId), { title: 'Emily', archived: false })
  assert.equal(links.get(guest.entryId), null, 'A copy cannot open or reveal the source Book’s article')
  const picture = await readShotAsset(restored.story.shots[0])
  assert.deepEqual(await picture.arrayBuffer(), await image.arrayBuffer())
  assert.equal((await db.table('galleryImages').get(assetId)).kept, false)
  assert.equal(await db.table('imageJobs').where('bookId').equals(copy.bookId).count(), 0)
  const entries = await roles(second)
  const discovery = entries.find(row => row.id === emily.entryId)
  assert.equal(discovery.vnDiscovery, undefined)
  assert.equal(entries.filter(row => row.title === 'Emily').length, 1)
  assert.equal((await readBookContinuity(copy.bookId)).sources[0].discoveries[0].assetId, assetId)
  assert.match(discovery.content, /Recognizes Kate/)
  assert.match(entries.find(row => row.id === player.id).content, /Has a ticket/)
  const followup = await readPlay(key(second))
  assert.equal(followup.state.playerEntryId, emily.entryId)
  assert.equal(followup.story.opening.referenceMap.player.entryId, emily.entryId)
  assert.equal(copy.rows.find(row => row.character?.participants).character.participants[0].entryId, emily.entryId)
  assert.equal(await summary(second), await summary(later))
  const switched = await promote(first, privatePlay.state.draftId)
  assert.equal(await summary(switched), main.result.summary)
  assert.doesNotMatch((await roles(second)).find(row => row.id === emily.entryId).content, /Recognizes Kate/)
  assert.ok((await draftContinuity(key(second))).noticeId)
  assert.equal(await summary(second), 'Emily left the station.')
  assert.equal(await summary(later), 'Emily left the station.')
  const stale = await restore(t, copy.bookId)
  assert.ok((await draftContinuity(key(stale.scene('Platform')))).noticeId)
  assert.equal((await readPlay(key(stale.scene('Platform')))).result.summary, 'Emily left the station.')
  assert.equal(await summary(stale.scene('Platform')), 'Emily left the station.')
  await promote(stale.scene('Café'), 'original')
  assert.equal(await summary(stale.scene('Platform')), 'Emily left the station.')
  assert.equal((await draftContinuity(key(stale.scene('Platform')))).noticeId, undefined)
  await promote(switched, 'original')
  assert.equal(await summary(second), 'Emily left the station.')
  assert.ok((await roles(second)).some(row => row.id === emily.entryId))
})

test('compressed memory, inactive versions and a partially read turn resume with identical messages', async t => {
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'A meeting at the gate.' })
  const john = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Gate', 'visualNovel')
  const inactive = await play(await select(scene, john.id), start, [narration('Discarded ending.')])
  // A valid model alias can share a name with a redacted connection field.
  const intro = await play(inactive, { kind: 'regenerate', direction: 'Introduce a stranger.' }, [{
    speaker: 'secret', text: 'I can help.', changes: [
      { kind: 'introduce', alias: 'secret', loreType: 'character', title: 'Mira', description: 'A traveler.' },
      { kind: 'situation', location: null, present: ['player', 'secret'] },
    ],
  }])
  const reply = await play(intro, { kind: 'respond', text: 'Please do.' }, [narration('The gate opens.')])
  const partial = await play(reply, { kind: 'continue' }, [
    narration('Footsteps.'), { speaker: 'secret', text: 'Come in.' }, narration('A bell rings.'),
  ], {
    fits: messages => messages.length <= 4,
    summarize: async () => JSON.stringify({ summary: 'Mira arrived.', unresolved: ['Mira promised help.'] }),
  })
  const before = await advancePlay(partial.state)
  const copy = await restore(t, id)
  const after = await readPlay(key(copy.scene('Gate')))
  const visible = ({ story }) => {
    const { history, turn, elementIndex } = readingView(story)
    return { elementIndex, lines: [...history, turn].map(row => row.elements) }
  }
  assert.deepEqual(visible(after), visible(before))
  assert.equal(after.state.cursor.elementIndex, 1)
  assert.equal(after.state.playerLocked, true)
  const raw = session => session.story.turns.map(turn => turn.assistantJson).sort()
  assert.deepEqual(raw(after), raw(before))
  assert.equal(after.story.turns.length, 4)
  assert.ok(after.story.turns.every(row => !before.story.turns.some(original => original.id === row.id)))
  const [frame] = await readMemoryFrames(after.state)
  assert.equal(frame.openingId, after.state.contextId)
  const local = frame.referenceMap.secret
  assert.ok(local.localId)
  assert.notEqual(local.localId, (await readMemoryFrames(before.state))[0].referenceMap.secret.localId)
  assert.equal(frame.throughTurnId, after.story.turns.find(turn => turn.direction).id)
  async function next({ state }) {
    const { story } = await advancePlay(state)
    const request = prepareTurn(story, { kind: 'continue' })
    return (await prepareMemory(story, request, await readMemoryFrames(state), () => true, noSummary)).messages
  }
  const messages = await next(after)
  assert.deepEqual(messages, await next(before))
  assert.match(messages[0].content, /Mira promised help/)
  assert.doesNotMatch(JSON.stringify(messages), /Discarded ending/)
  const continued = await play(await readPlay(after.state), { kind: 'continue' }, [{ speaker: 'secret', text: 'Welcome.' }])
  assert.deepEqual(continued.story.turns.at(-1).elements[0].speaker, local)
})

test('a finished main scene from before continuity tracking remains readable alongside untouched drafts', async t => {
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'The old station.' })
  const player = await p.createCodexEntry(id, 'Anna')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Arrival', 'visualNovel')
  const opening = await play(await select(scene, player.id), start, [narration('A train arrives.')])
  await finish(opening, 'Anna arrived.')
  await db.table('vnFrames').update(opening.state.contextId, { continuityRevision: undefined })
  const empty = await p.createStructuralEntity('scene', id, chapter.id, 'Departures', 'visualNovel')
  const both = await changeSceneDrafts(empty, { type: 'create', format: 'visualNovel', name: 'Backup route' })
  await select(both, player.id, sceneDrafts(both).at(-1).id)

  const copy = await restore(t, id)
  const first = copy.scene('Arrival')
  assert.equal((await readBookContinuity(copy.bookId)).transcripts.get(first.id).status, 'ready')
  assert.equal(await summary(first), 'Anna arrived.')
  assert.equal((await readPlay(key(first))).result.summary, 'Anna arrived.')
  const second = copy.scene('Departures')
  assert.equal((await readPlay(key(second))).state.playerEntryId, null)
  const setup = await readPlay(key(second, sceneDrafts(second).at(-1).id))
  assert.equal(setup.state.playerLocked, false)
  assert.equal(setup.state.playerEntryId, copy.rows.find(row => row.title === 'Anna').id)
  assert.equal(setup.story, null)
})

test('changing World links preserves an ending without falsely matching its original opening on import', async t => {
  const { book: { id }, chapter } = await book(t)
  const world = await createWorld('Empty')
  t.after(() => deleteWorld(world.id))
  await db.table('entities').update(id, { overview: 'An old arrival.' })
  const player = await p.createCodexEntry(id, 'Anna')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Before', 'visualNovel')
  const playthrough = await play(await select(scene, player.id), start, [narration('The train arrived.')])
  await finish(playthrough, 'The arrival.')
  assert.equal(await summary(scene), 'The arrival.')
  await setBookWorld(id, world.id)
  assert.ok((await draftContinuity(key(scene))).noticeId)
  assert.equal(await summary(scene), 'The arrival.')
  const copy = await restore(t, id)
  const restored = copy.scene('Before')
  assert.ok((await draftContinuity(key(restored))).noticeId)
  assert.equal(await summary(restored), 'The arrival.')
  assert.equal((await readPlay(key(restored))).result.summary, 'The arrival.')
  await setBookWorld(id, '')
  assert.equal(await summary(scene), 'The arrival.')
})

test('an aborted mixed Book import rolls back gameplay and allows a retry', async t => {
  const { book: { id }, chapter } = await book(t)
  const player = await p.createCodexEntry(id, 'Anna')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Waiting', 'visualNovel')
  await select(scene, player.id)
  const copy = await prepareBookCopy(await p.readBookArchive(id))
  t.after(() => p.deleteEntityTree(copy.bookId))
  const count = () => db.table('vnStates').where('bookId').equals(copy.bookId).count()
  await assert.rejects(db.transaction('rw', db.tables, async () => {
    await p.writeBookArchive(copy.data)
    assert.equal(await count(), 1)
    throw new Error('Cancel mixed import')
  }), /Cancel mixed import/)
  assert.equal(await count(), 0)
  assert.equal(await p.getBook(copy.bookId), undefined)
  await p.writeBookArchive(copy.data)
  assert.equal(await count(), 1)
})

test('a promoted ending stays available while its comparison tracks the original draft sequence after import', async t => {
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'A train journey.' })
  const john = await p.createCodexEntry(id, 'John')
  const sources = []
  for (const title of ['Café', 'Platform']) {
    const scene = await p.createStructuralEntity('scene', id, chapter.id, title, 'visualNovel')
    const both = await changeSceneDrafts(scene, { type: 'create', format: 'visualNovel', name: 'Selected' })
    const selected = sceneDrafts(both).at(-1).id
    const main = await promote(both, selected)
    await finish(await play(await select(main, john.id, selected), start, [narration(title)]), 'John waited.')
    sources.push({ main, selected })
  }
  const last = await p.createStructuralEntity('scene', id, chapter.id, 'Departure')
  const sibling = await changeSceneDrafts(last, { type: 'create', format: 'visualNovel', name: 'Private' })
  const draft = sceneDrafts(sibling).at(-1).id
  await finish(await play(await select(sibling, john.id, draft), start, [narration('A whistle.')]), 'The train left.')
  for (const { main } of sources) await promote(main, 'original')
  const copy = await restore(t, id)
  assert.equal(await summary(copy.scene('Departure')), '', 'The alternate is private until promoted')
  const departure = await promote(copy.scene('Departure'), draft)
  const changes = async () => (await draftContinuity(key(departure, draft))).noticeId
  assert.ok(await changes())
  assert.equal(await summary(departure), 'The train left.')
  const [first, second] = sources
  await promote(copy.scene(second.main.title), second.selected)
  assert.ok(await changes())
  assert.equal(await summary(departure), 'The train left.')
  await promote(copy.scene(first.main.title), first.selected)
  assert.equal(await changes(), undefined)
  assert.equal(await summary(departure), 'The train left.')
  await db.table('entities').update(copy.bookId, { overview: 'A ferry journey.' })
  assert.ok(await changes())
  assert.equal(await summary(departure), 'The train left.')
})

test('mixed v2 replies survive a mid-reply backup with legacy history and no private Guide text', async t => {
  const { mapPublicTranscript } = await import('../src/features/scene-drafts/transcript.ts')
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'A train journey.' })
  const john = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Envelope', 'visualNovel')
  const first = await play(await select(scene, john.id), start, [narration('A train arrives.')])
  const guided = await play(first, { kind: 'guide', direction: 'PRIVATE_GUIDE' }, [narration('A letter lands.')])
  const parts = [{ kind: 'do', text: 'turn envelope' }, { kind: 'say', text: 'who saw it' }]
  const raw = ' ' + JSON.stringify({ schemaVersion: 2, playerResponse: [narration('You turn it over.'),
    { speaker: 'player', text: 'Who saw it?' }], elements: [narration('A whistle blows.')] })
  await play(guided, { kind: 'respond', parts }, [], { generate: async () => ({ raw }) })
  assert.doesNotMatch(JSON.stringify(await p.readBookArchive(id)), /PRIVATE_GUIDE/)
  const copy = await restore(t, id)
  const target = key(copy.scene('Envelope'))
  const saved = await readPlay(target)
  assert.equal(saved.state.cursor.elementIndex, 0)
  assert.equal(readingView(saved.story).turn.elements.length, 1)
  assert.deepEqual(readingView(saved.story).turn.originalReply, parts)
  assert.equal(saved.story.turns.find(turn => turn.id === saved.state.headTurnId).assistantJson, raw)
  const speech = await advancePlay(saved.state)
  assert.equal(readingView(speech.story).turn.elements[1].speakerLabel, 'John · You')
  const last = await advancePlay(speech.state)
  await finishLiveScene(last.state, signal, { fits: () => true, summarize: async messages => {
    const context = messages.at(-1).content
    assert.doesNotMatch(context, /turn envelope|who saw it|PRIVATE_GUIDE/)
    assert.equal(context.split('Who saw it?').length, 2)
    return JSON.stringify({ summary: 'John received a letter.' })
  } })
  const transcript = mapPublicTranscript(target, await readPlay(target))
  assert.equal(transcript.status, 'ready')
  assert.deepEqual(transcript.lines.map(line => line.text),
    ['A train arrives.', 'A letter lands.', 'You turn it over.', 'Who saw it?', 'A whistle blows.'])
})

test('a newly introduced caller survives compaction, rename, mid-call import and a published transcript', async t => {
  const { mapPublicTranscript } = await import('../src/features/scene-drafts/transcript.ts')
  const { updateDiscovery } = await import('../src/data/visual-novel.ts')
  const { book: { id }, chapter } = await book(t)
  await db.table('entities').update(id, { overview: 'A private investigation.' })
  const john = await p.createCodexEntry(id, 'John')
  const scene = await p.createStructuralEntity('scene', id, chapter.id, 'Call', 'visualNovel')
  const first = await play(await select(scene, john.id), start, [narration('The phone rings.')])
  const remote = [{ character: 'detective', channel: 'phone' }]
  const connection = { kind: 'connect', target: 'detective', channel: 'phone' }
  const intro = { kind: 'introduce', alias: 'detective', loreType: 'character', title: 'Miller', description: 'A detective.' }
  const raw = JSON.stringify({ schemaVersion: 2, elements: [{ speaker: 'detective', text: 'John?', changes: [intro, connection] }] })
  const call = await play(first, { kind: 'guide', direction: 'PRIVATE_CALL' }, [], { generate: async () => ({ raw }) })
  const localId = call.story.turns.find(turn => turn.id === call.state.headTurnId).elements[0].speaker.localId
  const renamed = await updateDiscovery(call.state, { sourceTurnId: call.state.headTurnId, localId, title: 'Detective Miller' })
  assert.equal(readingView(renamed.story).turn.elements[0].speakerLabel, 'Detective Miller · Phone')
  const more = await play(renamed, { kind: 'continue' }, [narration('The signal fades.')])
  await play(more, { kind: 'continue' }, [{ speaker: 'detective', text: 'Can you hear me?' }], {
    fits: messages => messages.length <= 4,
    summarize: async messages => {
      const exchanges = JSON.parse(messages.at(-1).content).exchanges
      assert.equal(exchanges.at(-1).elements[0].channel, 'phone')
      return JSON.stringify({ summary: 'The detective called.', unresolved: [] })
    },
  })
  const copy = await restore(t, id)
  const target = key(copy.scene('Call'))
  const resumed = await readPlay(target)
  const [frame] = await readMemoryFrames(resumed.state)
  assert.deepEqual(JSON.parse(frame.orderedMessages[0].content.split('\n').at(-1)).situation.remote, remote)
  const caller = frame.initialSituation.remote[0].character
  assert.notEqual(caller.localId, localId)
  assert.deepEqual(caller, frame.referenceMap.detective)
  assert.equal(readingView(resumed.story).turn.elements[0].speakerLabel, 'Detective Miller · Phone')
  const continued = await play(resumed, { kind: 'continue' }, [], { generate: async messages => {
    assert.deepEqual(JSON.parse(messages.at(-1).content).currentSituation.remote, remote)
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_CALL/)
    return { raw: JSON.stringify({ schemaVersion: 2, elements: [{ speaker: 'detective', text: 'Good.' }] }) }
  } })
  await finishLiveScene(continued.state, signal, { fits: () => true, summarize: async messages => {
    assert.match(messages.at(-1).content, /Detective Miller · Phone/)
    return JSON.stringify({ summary: 'John took the call.' })
  } })
  const finished = await readPlay(target)
  assert.deepEqual(finished.result.closingSituation.remote, [{ character: caller, channel: 'phone' }])
  const transcript = mapPublicTranscript(target, finished)
  assert.deepEqual(transcript.lines.filter(line => line.kind === 'dialogue').map(line => line.speakerLabel),
    Array(3).fill('Detective Miller · Phone'))
  const finalCopy = await restore(t, copy.bookId)
  const final = await readPlay(key(finalCopy.scene('Call')))
  assert.equal(final.result.closingSituation.remote[0].character.localId, final.result.discoveries[0].localId)
})
