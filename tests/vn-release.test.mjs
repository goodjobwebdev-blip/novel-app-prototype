import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { db, p } = await persistenceTestEnvironment()
const { addDiscoveryDraft, createPlaytestBook } = await import('../scripts/vn-playtest.mjs')
const { decodeBookArchive, encodeBookArchive, prepareBookCopy } = await import('../src/data/book-archive.ts')
const { advancePlay, choosePlayer, commitLiveResult, readPlay, readMemoryFrames, removeTurns, updateDiscovery } = await import('../src/data/visual-novel.ts')
const { captureCharacterFrame, listCharacterCandidates } = await import('../src/features/chat/character-chat.ts')
const { listGalleryImages } = await import('../src/features/images/image-store.ts')
const { draftContinuity } = await import('../src/features/scene-drafts/continuity.ts')
const { changeSceneDrafts, sceneDraftKey, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { playableSummary, projectBookScenes } = await import('../src/features/scene-drafts/scene-reader.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
const { replaceConnectedBookArchive, saveSyncConnection } = await import('../src/features/sync/sync-persistence.ts')
const { playLiveTurn } = await import('../src/features/visual-novel/live/play.ts')
const { prepareMemory } = await import('../src/features/visual-novel/live/memory.ts')
const { readShotAsset } = await import('../src/features/visual-novel/media/queue.ts')
const { prepareTurn, readingView, readSceneSetup } = await import('../src/features/visual-novel/session.ts')
const { buildContextValues } = await import('../src/shared/context/context-service.ts')

const key = (scene, name) => sceneDraftKey(scene, sceneDrafts(scene).find(row => row.name === name).id)
const archive = async id => encodeBookArchive(await p.readBookArchive(id))
const unexpected = () => assert.fail('Unexpected provider request')
const signal = new AbortController().signal

async function fixture(t) {
  const network = t.mock.method(globalThis, 'fetch', unexpected)
  const id = await createPlaytestBook(t.name)
  t.after(() => p.deleteEntityTree(id))
  const { bookId, data } = await prepareBookCopy(await decodeBookArchive(await archive(id)))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  return { id, bookId, network }
}

async function checkEndings(id) {
  const rows = await p.listEntitiesByBook(id)
  const find = title => rows.find(row => row.title === title)
  const later = find('Platform')
  const meeting = find('Café')
  const chat = rows.find(row => row.character?.participants)
  const watch = key(later, 'Night watch')
  const main = await readPlay(key(meeting, 'Original'))
  const quiet = await readPlay(key(meeting, 'Quiet'))
  const [emily] = main.state.discoveryChoices
  assert.ok(main.result.discoveries[0].assetId)
  assert.equal(find('Emily').id, emily.entryId)
  assert.equal(find('Emily').codexStatus, 'draft')
  assert.equal(quiet.result.summary, main.result.summary)
  assert.equal(quiet.state.playerEntryId, find('Kate').id)
  assert.equal(main.state.playerEntryId, find('John').id)
  assert.equal(meeting.pov, 'Third person limited')
  assert.equal((await p.getBook(id)).pointOfView, 'First person')
  assert.equal((await readPlay(watch)).state.playerEntryId, emily.entryId)
  assert.equal(chat.character.participants[0].entryId, emily.entryId)

  // Opening the private ending above must not publish it. Traverse both
  // other formats and come back without adding duplicate consequences.
  let scene = meeting
  for (const [name, line] of [
    ['Original', /I am a detective/], ['Quiet', /only about trains/],
    ['Letter', /A letter took/], ['Original', /I am a detective/],
  ]) {
    if (sceneDrafts(scene)[0].name !== name) {
      scene = await changeSceneDrafts(scene, { type: 'promote', id: key(scene, name).draftId })
    }
    const active = name === 'Original'
    const [published] = await projectBookScenes([scene])
    assert.match(published.content, line)
    assert.equal(playableSummary(published), name === 'Letter' ? '' : main.result.summary)
    const context = await buildContextValues({
      type: 'scene', bookId: id, currentSceneId: later.id, currentSceneText: later.content,
      profile: { ...p.defaultGenerationContextProfile, codexEntryIds: [find('Kate').id, emily.entryId] },
    })
    for (const fact of ['Kate knows John is a detective.', 'Saw the badge.']) {
      assert.equal(context.manualAdditionalContext.split(fact).length - 1, Number(active), name + ' / ' + fact)
    }
    const picker = await readSceneSetup(key(later, 'Casting'))
    for (const entries of [picker.entries, await listCharacterCandidates(id, later.id)]) {
      assert.deepEqual(entries.filter(row => row.title === 'Emily').map(row => row.id), [emily.entryId])
    }
    const frame = await captureCharacterFrame(chat, [])
    assert.match(frame.context.automaticCodexContext, /station waitress/)
    assert.equal(frame.context.automaticCodexContext.includes('Saw the badge'), active)
    assert.equal(frame.context.summaryContext.includes('I am a detective'), active)
    assert.equal(Boolean((await draftContinuity(watch)).noticeId), !active)
    assert.equal(readingView((await readPlay(watch)).story).turn.elements.at(-1).text, 'The porter waved.')
  }
  assert.equal((await p.getEntity(later.id)).content, 'Kate waited on the platform.')
  assert.equal((await p.getEntity(find('Kate').id)).content, '')
}

test('the same three-scene Book switches endings before and after independent import and a connected pull', async t => {
  const { id, bookId, network } = await fixture(t)
  await checkEndings(id)
  await checkEndings(bookId)

  const remote = await archive(bookId)
  const link = { bookId, endpoint: 'https://sync.example.test', remoteBookId: 'station', createdAt: 1, updatedAt: 1 }
  const state = { bookId, status: 'synced', remoteETag: '"r1"', updatedAt: 1, localContentHash: await archiveContentHash(remote) }
  await saveSyncConnection(link, state)
  const incoming = await decodeBookArchive(remote)
  const platform = incoming.entities.find(row => row.title === 'Platform')
  // Use different local prose to prove replacement installed the remote snapshot.
  await p.saveDocumentContent(platform.id, 'A different platform.')
  assert.equal(await replaceConnectedBookArchive(bookId, incoming, { ...state, remoteETag: '"r2"' }), 'replaced')
  await checkEndings(bookId)
  assert.equal(network.mock.callCount(), 0)
})

test('a deleted legacy introduction stays distinct from a recoverable alternate across backup and import', async t => {
  const id = await createPlaytestBook(t.name, { legacy: true })
  t.after(() => p.deleteEntityTree(id))
  const scenes = await p.listEntitiesByBook(id, 'scene')
  const cafe = scenes.find(row => row.title === 'Café')
  const watch = key(scenes.find(row => row.title === 'Platform'), 'Night watch')
  const original = await readPlay(key(cafe, 'Original'))
  const emily = (await readPlay(watch)).state.playerEntryId
  const quiet = await changeSceneDrafts(cafe, { type: 'promote', id: key(cafe, 'Quiet').draftId })
  assert.equal((await readSceneSetup(watch, emily)).playerRecovery, 'inactive')
  await changeSceneDrafts(quiet, { type: 'promote', id: key(cafe, 'Original').draftId })
  assert.equal((await readSceneSetup(watch, emily)).playerRecovery, undefined)
  const preview = readingView(original.story).previews.get(original.state.headTurnId)
  await removeTurns({ ...preview, confirmed: true })
  assert.equal((await readSceneSetup(watch, emily)).playerRecovery, 'missing')

  const { bookId, data } = await prepareBookCopy(await decodeBookArchive(await archive(id)))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  const platform = data.entities.find(row => row.title === 'Platform')
  const { state, story } = await readPlay(key(platform, 'Night watch'))
  assert.notEqual(state.playerEntryId, emily)
  assert.match(state.playerEntryId, /^vn-missing-/)
  assert.equal(story.opening.referenceMap.player.entryId, state.playerEntryId)
  const chat = data.entities.find(row => row.character?.participants)
  assert.equal(chat.character.participants[0].entryId, state.playerEntryId)
  assert.equal((await readSceneSetup(state, state.playerEntryId)).playerRecovery, 'missing')
  assert.equal(readingView(story).turn.elements.at(-1).text, 'The porter waved.')
  await decodeBookArchive(await archive(bookId))
})

test('the imported third line, compressed prefix, player and private still survive failure and revision', async t => {
  const { id, bookId, network } = await fixture(t)
  async function resume(owner) {
    const scene = (await p.listEntitiesByBook(owner, 'scene')).find(row => row.title === 'Platform')
    const { state, story } = await readPlay(key(scene, 'Night watch'))
    const { turn, elementIndex, history } = readingView(story)
    assert.equal(elementIndex, 2)
    assert.equal(turn.elementCount, 4)
    assert.deepEqual(turn.elements.map(row => row.text), ['Footsteps.', 'A shadow.', 'The porter waved.'])
    assert.equal(history.length, 2)
    assert.equal(history[1].playerResponse, 'I will return it.')
    assert.equal(story.turns.length, 4)
    assert.equal(state.playerLocked, true)
    await assert.rejects(choosePlayer(state, 'other'), /locked/)
    const client = { fits: () => true, summarize: unexpected, generate: unexpected }
    await assert.rejects(playLiveTurn(state, { kind: 'respond', text: 'Skip' }, signal, client), /whole turn/)
    const [shot] = story.shots
    assert.equal(await readShotAsset(shot), undefined)
    const saved = await advancePlay(state)
    assert.ok((await readShotAsset(shot))?.size)
    assert.ok(!(await listGalleryImages(owner)).some(row => row.id === shot.assetId))
    const request = prepareTurn(saved.story, { kind: 'continue' })
    const frames = await readMemoryFrames(saved.state)
    const { messages } = await prepareMemory(saved.story, request, frames, client.fits, unexpected)
    assert.match(messages[0].content, /Return the lost ticket/)
    assert.doesNotMatch(JSON.stringify(messages), /Discarded departure|Private direction/)
    return { messages, saved, shot }
  }
  const original = await resume(id)
  const { messages, saved, shot } = await resume(bookId)
  assert.deepEqual(messages, original.messages)
  assert.notEqual(shot.assetId, original.shot.assetId)
  const retry = generate => playLiveTurn(saved.state, { kind: 'regenerate' }, signal, {
    fits: () => true, summarize: unexpected, generate,
  })
  await assert.rejects(retry(async () => ({ raw: '{"schemaVersion":' })), /complete JSON/)
  await assert.rejects(retry(async () => { throw new Error('Interrupted') }), /Interrupted/)
  assert.deepEqual((await readPlay(saved.state)).state, saved.state)
  assert.ok(await readShotAsset(shot))
  const { history, previews } = readingView(saved.story)
  const deletion = previews.get(history[1].id)
  assert.equal(deletion.count, 2)
  await removeTurns({ ...deletion, confirmed: true })
  const revised = await readPlay(saved.state)
  assert.equal(revised.state.playerEntryId, saved.state.playerEntryId)
  assert.equal(revised.state.playerLocked, true)
  assert.equal(readingView(revised.story).history.length, 0)
  assert.equal(await readShotAsset(shot), undefined)
  assert.ok(await readShotAsset(original.shot))
  assert.equal(await db.table('imageJobs').where('bookId').equals(bookId).count(), 0)
  assert.equal(network.mock.callCount(), 0)
})

test('a v5 backup with an older digest recovers a private compressed opening after the prior ending returns', async t => {
  const { readBookContinuity } = await import('../src/features/scene-drafts/continuity.ts')
  const id = await createPlaytestBook(t.name, { legacy: true })
  t.after(() => p.deleteEntityTree(id))
  const scenes = await p.listEntitiesByBook(id, 'scene')
  const cafe = scenes.find(row => row.title === 'Café')
  const watch = key(scenes.find(row => row.title === 'Platform'), 'Night watch')
  const { state, story } = await readPlay(watch)
  const current = await readBookContinuity(id)
  const legacy = await current.revision(watch.sceneId, state.playerEntryId, { ...story.opening, continuityRevision: 'legacy' })
  assert.match(legacy, /^[a-f0-9]{64}$/)
  const frames = await readMemoryFrames(state)
  assert.ok(frames.length)
  for (const frame of [story.opening, ...frames]) await db.table('vnFrames').update(frame.id, { continuityRevision: legacy })
  await changeSceneDrafts(cafe, { type: 'promote', id: key(cafe, 'Quiet').draftId })
  const { bookId, data } = await prepareBookCopy(await decodeBookArchive(await archive(id)))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  const copy = key(data.entities.find(row => row.title === 'Platform'), 'Night watch')
  assert.ok((await draftContinuity(copy)).noticeId)
  const meeting = data.entities.find(row => row.title === 'Café')
  await changeSceneDrafts(meeting, { type: 'promote', id: key(meeting, 'Original').draftId })
  assert.equal((await draftContinuity(copy)).noticeId, undefined)
  const restored = await readPlay(copy)
  assert.equal(restored.state.cursor.elementIndex, 2)
  assert.deepEqual(restored.story.opening.orderedMessages, story.opening.orderedMessages)
  const [memory] = await readMemoryFrames(copy)
  assert.equal(memory.continuityRevision, restored.story.opening.continuityRevision)
  assert.match(memory.continuityRevision, /^v2:/)
  await decodeBookArchive(await archive(bookId))
})

test('a copied in-progress discovery keeps its edits, opt-out and link to a saved Codex draft', async t => {
  const id = await createPlaytestBook(t.name)
  t.after(() => p.deleteEntityTree(id))
  const draft = await addDiscoveryDraft(id)
  const current = await advancePlay((await readPlay(draft)).state)
  const [person, place] = current.story.turns[0].changes.map(item => item.value)
  const sourceTurnId = current.state.headTurnId
  const edited = await updateDiscovery(current.state, {
    sourceTurnId, localId: person.localId, title: 'Ada Lee', appearance: 'Yellow coat.',
  }, true)
  const originalId = edited.state.discoveryChoices[0].entryId
  await updateDiscovery(edited.state, { sourceTurnId, localId: place.localId, saveOnFinish: false })
  const { bookId, data } = await prepareBookCopy(await decodeBookArchive(await archive(id)))
  await p.writeBookArchive(data)
  t.after(() => p.deleteEntityTree(bookId))
  const copy = key(data.entities.find(row => row.title === 'Platform'), 'Last train')
  const restored = await readPlay(copy)
  const [ada, platform] = restored.state.discoveryChoices
  assert.notEqual(ada.entryId, originalId)
  assert.equal(ada.sourceTurnId, restored.state.headTurnId)
  assert.equal(platform.saveOnFinish, false)
  assert.equal(readingView(restored.story).turn.elements[1].speakerLabel, 'Ada Lee')
  assert.match((await p.getEntity(ada.entryId)).content, /Yellow coat/)
  await commitLiveResult(restored.state, 'The last train arrived.', signal)
  const articles = await p.listEntitiesByBook(bookId, 'codexEntry')
  assert.deepEqual(articles.filter(row => row.title === 'Ada Lee').map(row => row.id), [ada.entryId])
  assert.ok(!articles.some(row => row.title === 'Platform 9'))
  await decodeBookArchive(await archive(bookId))
})
