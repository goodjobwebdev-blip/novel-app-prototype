import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { savePlotThread, saveThreadLinks } = await import('../src/features/plot-threads/thread-storage.ts')
const { readThreads, readThreadLinks, buildThreadTimelines } = await import('../src/features/plot-threads/threads.ts')
const { buildBookPlan } = await import('../src/features/book-plan/book-plan.ts')
const { changeSceneDrafts, saveSceneDraft, sceneDrafts } = await import('../src/features/scene-drafts/drafts.ts')
const { copyBookArchive, encodeBookArchive, decodeBookArchive, portableWorldBookSnapshot } = await import('../src/data/book-archive.ts')
const { importBookArchiveBlob } = await import('../src/data/book-import.ts')
const { replaceConnectedBookArchive, saveSyncConnection } = await import('../src/features/sync/sync-persistence.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')

const brother = { id: 'brother', name: 'Missing brother', description: 'Where did he go?', status: 'Unresolved', color: '#A873C2' }
const debt = { id: 'debt', name: 'The debt', description: '', status: 'Active', color: '#01889c' }
const clue = { threadId: brother.id, note: 'Finds a letter.' }
const payment = { threadId: debt.id, note: 'The first payment.' }

test('thread edits merge other concurrent changes and reject stale edits to the same thread', async t => {
  const { book: original } = await book(t)
  const first = await savePlotThread(original.id, { ...brother, name: '  Missing brother  ' })
  assert.deepEqual(readThreads(first), [brother])
  assert.ok(first.updatedAt > original.updatedAt)
  const revised = { ...brother, name: 'The call', status: 'Resolved', description: 'He arrives.', color: '#781526' }
  const both = await withTransactionPaused(t, db,
    () => savePlotThread(original.id, revised, brother),
    async () => {
      await savePlotThread(original.id, debt)
      await p.renameEntity(original.id, 'New book title')
    })
  assert.equal(both.title, 'New book title')
  assert.deepEqual(readThreads(both), [revised, debt])
  await assert.rejects(savePlotThread(original.id, { ...brother, status: 'Paused' }, brother), /changed/)
  await assert.rejects(savePlotThread(original.id, debt), /changed/)
  await assert.rejects(savePlotThread(original.id, { ...revised, id: 'other' }, revised), /changed/)
  assert.deepEqual(await p.getBook(original.id), both)
})

test('thread links preserve scene prose, planning fields, summary revisions and concurrent draft saves', async t => {
  const f = await book(t)
  await savePlotThread(f.book.id, brother)
  await savePlotThread(f.book.id, debt)
  await p.saveDocumentContent(f.scene.id, 'The tide turned.')
  const planned = await p.saveOutlinePlan(f.book.id, f.scene.id, { planDescription: 'Cross the river.' })
  const summary = await p.getOrCreateSummary(planned)
  await p.saveSummaryContent(summary.id, 'At the river.', planned.updatedAt)
  const scene = await changeSceneDrafts(planned, { type: 'create', name: 'Elsewhere' })
  const chapter = await p.getEntity(f.chapter.id)
  const owner = await p.getBook(f.book.id)
  const linked = await withTransactionPaused(t, db,
    () => saveThreadLinks(scene, [clue, payment]),
    () => saveSceneDraft(scene, sceneDrafts(scene)[1].id, 'Alternate words.'))
  assert.deepEqual(readThreadLinks(linked), [clue, payment])
  assert.equal(linked.content, 'The tide turned.')
  assert.equal(linked.planDescription, 'Cross the river.')
  assert.equal(sceneDrafts(linked)[1].content, 'Alternate words.')
  assert.equal(linked.updatedAt, scene.updatedAt)
  assert.equal((await p.getEntity(chapter.id)).updatedAt, chapter.updatedAt)
  assert.equal((await p.getEntity(summary.id)).summarizedSourceRevision, scene.updatedAt)
  const saved = await p.getBook(owner.id)
  assert.ok(saved.updatedAt > owner.updatedAt)
  await saveThreadLinks(linked, [clue, payment])
  assert.equal((await p.getBook(owner.id)).updatedAt, saved.updatedAt, 'A no-op keeps the revision')
  const newer = { ...clue, note: 'The envelope is empty.' }
  await assert.rejects(withTransactionPaused(t, db,
    () => saveThreadLinks(linked, [payment]),
    () => saveThreadLinks(linked, [newer, payment])), /changed/)
  const fresh = await p.getEntity(scene.id)
  assert.deepEqual(readThreadLinks(fresh), [newer, payment])
  assert.deepEqual(readThreadLinks(await saveThreadLinks(fresh, [])), [])
})

test('thread events follow moved scenes, including changes made while waiting for the write lock', async t => {
  const f = await book(t)
  const id = f.book.id
  const owner = await savePlotThread(id, brother)
  const second = await p.createStructuralEntity('scene', id, f.chapter.id, 'Second')
  const later = await p.createStructuralEntity('chapter', id, id, 'Later')
  const first = await saveThreadLinks(f.scene, [clue])
  await saveThreadLinks(second, [{ threadId: brother.id, note: 'A telephone call.' }])
  const timeline = async () => buildThreadTimelines(readThreads(owner), buildBookPlan(id, await p.listEntitiesByBook(id), []))[0]
  assert.deepEqual((await timeline()).events.map(event => event.scene.id), [first.id, second.id])
  const moved = await withTransactionPaused(t, db,
    () => saveThreadLinks(first, [{ ...clue, note: 'Letter arrives late.' }]),
    () => p.placeStructuralEntity(first.id, later.id))
  assert.equal(moved.parentId, later.id)
  assert.deepEqual((await timeline()).events.map(event => [event.scene.id, event.chapterNumber, event.note]), [
    [second.id, 1, 'A telephone call.'], [first.id, 2, 'Letter arrives late.'],
  ])
  await p.placeStructuralEntity(later.id, id, f.chapter.id)
  assert.deepEqual((await timeline()).events.map(event => [event.scene.id, event.chapterNumber, event.note]), [
    [first.id, 1, 'Letter arrives late.'], [second.id, 2, 'A telephone call.'],
  ])
})

test('book backups and imported copies preserve the catalog and per-scene notes', async t => {
  const f = await book(t)
  await savePlotThread(f.book.id, brother)
  await savePlotThread(f.book.id, debt)
  await saveThreadLinks(f.scene, [payment, clue])
  const backup = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(f.book.id)))
  const copied = copyBookArchive(backup)
  assert.notEqual(copied.bookId, f.book.id)
  for (const archive of [backup, copied.data]) {
    const owner = archive.entities.find(item => item.type === 'book')
    const scene = archive.entities.find(item => item.type === 'scene')
    assert.equal(scene.bookId, owner.id)
    assert.deepEqual(readThreads(owner), [brother, debt])
    assert.deepEqual(readThreadLinks(scene), [payment, clue])
  }
  t.after(() => p.deleteEntityTree(copied.bookId))
  await p.writeBookArchive(copied.data)
  db.close()
  await db.open()
  for (const id of [f.book.id, copied.bookId]) {
    const [scene] = await p.listEntitiesByBook(id, 'scene')
    assert.deepEqual(readThreads(await p.getBook(id)), [brother, debt])
    assert.deepEqual(readThreadLinks(scene), [payment, clue])
  }
  const [imported] = await p.listEntitiesByBook(copied.bookId, 'scene')
  await saveThreadLinks(imported, [clue])
  assert.deepEqual(readThreadLinks(await p.getEntity(f.scene.id)), [payment, clue])
})

test('restoring a connected book reinstates its saved status and notes under the original scene ID', async t => {
  const { book: { id: bookId }, scene } = await book(t)
  await savePlotThread(bookId, brother)
  const linked = await saveThreadLinks(scene, [clue])
  const backup = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
  await savePlotThread(bookId, { ...brother, status: 'Resolved' }, brother)
  await saveThreadLinks(linked, [])
  const localContentHash = await archiveContentHash(encodeBookArchive(await p.readBookArchive(bookId)))
  const state = { bookId, status: 'synced', remoteETag: 'r1', updatedAt: 1, localContentHash }
  await saveSyncConnection({ bookId, remoteBookId: bookId, endpoint: 'https://sync.invalid', createdAt: 1, updatedAt: 1 }, state)
  assert.equal(await replaceConnectedBookArchive(bookId, backup, state), 'replaced')
  assert.deepEqual(readThreads(await p.getBook(bookId)), [brother])
  assert.deepEqual(readThreadLinks(await p.getEntity(scene.id)), [clue])
})

function archiveFor(f, owner = {}, scene = {}) {
  return {
    entities: [{ ...f.book, ...owner }, f.chapter, { ...f.scene, ...scene }],
    snapshots: [], dependencies: [], illustrations: [],
  }
}

test('thread IDs remain book-local when they coincide with remapped scene or World IDs', async t => {
  const f = await book(t)
  const plotThreads = [{ ...brother, id: f.scene.id }, { ...debt, id: 'my-world' }]
  const plotThreadLinks = [{ ...clue, threadId: f.scene.id }, { ...payment, threadId: 'my-world' }]
  const snapshot = portableWorldBookSnapshot(archiveFor(f, { worldId: 'my-world', plotThreads }, { plotThreadLinks }), f.book.id)
  const copy = copyBookArchive(await decodeBookArchive(encodeBookArchive(snapshot)))
  for (const archive of [snapshot, copy.data]) {
    const owner = archive.entities.find(row => row.type === 'book')
    const scene = archive.entities.find(row => row.type === 'scene')
    assert.deepEqual(readThreads(owner), plotThreads)
    assert.deepEqual(readThreadLinks(scene), plotThreadLinks)
  }
})

test('backup validation accepts legacy books and rejects malformed or ambiguous thread metadata', async t => {
  const f = await book(t)
  const decode = (owner, scene) => decodeBookArchive(encodeBookArchive(archiveFor(f, owner, scene)))
  const legacy = await decode()
  assert.deepEqual(readThreads(legacy.entities.find(row => row.type === 'book')), [])
  assert.deepEqual(readThreadLinks(legacy.entities.find(row => row.type === 'scene')), [])
  const optional = await decode({ plotThreads: [{ ...debt, description: undefined }] }, { plotThreadLinks: [{ threadId: debt.id }] })
  assert.deepEqual(readThreads(optional.entities.find(row => row.type === 'book')), [debt])
  assert.deepEqual(readThreadLinks(optional.entities.find(row => row.type === 'scene')), [{ threadId: debt.id, note: '' }])
  for (const plotThreads of [null, {}, [null], [{ ...brother, id: ' ' }], [brother, { ...debt, id: ' brother ' }],
    [{ ...brother, name: '' }], [{ ...brother, description: 1 }], [{ ...brother, color: 'red' }], [{ ...brother, status: 'Lost' }]]) {
    await assert.rejects(decode({ plotThreads }), /invalid/)
  }
  for (const plotThreadLinks of [null, {}, [null], [{ threadId: 55 }], [{ threadId: ' ' }], [{ ...clue, note: {} }],
    [clue, { ...payment, threadId: ' brother ' }]]) {
    await assert.rejects(decode({ plotThreads: [brother] }, { plotThreadLinks }), /invalid/)
  }
  await assert.rejects(decode({ plotThreadLinks: [clue] }), /invalid/)
  await assert.rejects(decode({}, { plotThreads: [brother] }), /invalid/)
})

test('import keeps notes for missing threads even when the entire catalog is absent', async t => {
  const f = await book(t)
  const id = await importBookArchiveBlob(encodeBookArchive(archiveFor(f, {}, { plotThreadLinks: [clue] })))
  t.after(() => p.deleteEntityTree(id))
  const [scene] = await p.listEntitiesByBook(id, 'scene')
  assert.deepEqual(readThreadLinks(scene), [clue])
  assert.deepEqual(readThreads(await p.getBook(id)), [])
  const owner = await savePlotThread(id, brother)
  const [timeline] = buildThreadTimelines(readThreads(owner), buildBookPlan(id, await p.listEntitiesByBook(id), []))
  assert.equal(timeline.events[0].note, clue.note)
})

test('a scene with an orphaned note allows other edits and deliberate removal without overwriting newer notes', async t => {
  const f = await book(t)
  const orphan = { ...payment, note: '  Keep this note.\n' }
  const data = archiveFor(f, { plotThreads: [brother] }, { plotThreadLinks: [clue, orphan] })
  const id = await importBookArchiveBlob(encodeBookArchive(data))
  t.after(() => p.deleteEntityTree(id))
  const [scene] = await p.listEntitiesByBook(id, 'scene')
  const revised = { ...clue, note: 'Finds the key.' }
  const edited = await saveThreadLinks(scene, [revised, orphan])
  assert.deepEqual(readThreadLinks(await p.getEntity(scene.id)), [revised, orphan])
  await assert.rejects(saveThreadLinks(edited, [revised, payment]), /available/)
  const updated = { ...orphan, note: 'Recovered extra detail.' }
  await assert.rejects(withTransactionPaused(t, db,
    () => saveThreadLinks(edited, [revised]),
    () => p.putEntity({ ...edited, plotThreadLinks: [revised, updated] })), /changed/)
  const latest = await p.getEntity(scene.id)
  assert.deepEqual(readThreadLinks(latest), [revised, updated])
  const unlinked = await saveThreadLinks(latest, [revised])
  assert.deepEqual(readThreadLinks(unlinked), [revised])
  await assert.rejects(saveThreadLinks(unlinked, [revised, orphan]), /available/)
})

test('invalid threads, duplicate links, foreign owners and races with removal leave no partial writes', async t => {
  const f = await book(t), other = await book(t)
  for (const patch of [{ name: ' ' }, { id: '' }, { color: 'blue' }, { color: '#ff00xx' }, { status: 'Unknown' }, { description: null }]) {
    await assert.rejects(savePlotThread(f.book.id, { ...brother, ...patch }))
  }
  await assert.rejects(savePlotThread(f.scene.id, brother))
  assert.deepEqual(readThreads(await p.getBook(f.book.id)), [])
  await savePlotThread(f.book.id, brother)
  await savePlotThread(other.book.id, debt)
  await assert.rejects(saveThreadLinks(f.chapter, [clue]))
  await assert.rejects(saveThreadLinks({ ...f.scene, bookId: other.book.id }, [payment]))
  await assert.rejects(saveThreadLinks(other.scene, [clue]))
  await assert.rejects(saveThreadLinks(f.scene, [clue, { ...clue, threadId: ' brother ' }]))
  await assert.rejects(saveThreadLinks(f.scene, [{ ...clue, note: null }]))
  await assert.rejects(withTransactionPaused(t, db,
    () => saveThreadLinks(f.scene, [clue]),
    () => p.updateEntityAtomically(f.book.id, owner => ({ ...owner, plotThreads: [] }))), /available/)
  assert.equal((await p.getEntity(f.scene.id)).plotThreadLinks, undefined)
  assert.equal((await p.getEntity(other.scene.id)).plotThreadLinks, undefined)
  await assert.rejects(withTransactionPaused(t, db,
    () => saveThreadLinks(other.scene, [payment]),
    () => p.deleteEntityTree(other.scene.id)), /available/)
  assert.equal(await p.getEntity(other.scene.id), undefined)
})

test('ambiguous imported IDs cannot silently discard a thread or its notes', async t => {
  const f = await book(t)
  const duplicates = [brother, { ...brother, name: 'Different thread' }]
  await p.putEntity({ ...f.book, plotThreads: duplicates })
  await assert.rejects(savePlotThread(f.book.id, debt), /Invalid stored/)
  await assert.rejects(saveThreadLinks(f.scene, [clue]), /Invalid stored/)
  assert.deepEqual((await p.getBook(f.book.id)).plotThreads, duplicates)
  await p.putEntity({ ...f.book, plotThreads: [brother] })
  const links = [clue, { ...clue, note: 'Second clue.' }]
  const scene = await p.putEntity({ ...f.scene, plotThreadLinks: links })
  await assert.rejects(saveThreadLinks(scene, []), /Invalid stored/)
  assert.deepEqual((await p.getEntity(scene.id)).plotThreadLinks, links)
})

test('legacy malformed values are never overwritten by the readers’ display defaults', async t => {
  const f = await book(t)
  const damaged = { ...brother, description: { text: 'Keep for repair.' } }
  await p.putEntity({ ...f.book, plotThreads: [damaged] })
  await assert.rejects(savePlotThread(f.book.id, debt), /Invalid stored/)
  assert.deepEqual((await p.getBook(f.book.id)).plotThreads, [damaged])
  await p.putEntity({ ...f.book, plotThreads: [brother] })
  const link = { ...clue, note: { text: 'Keep for repair.' } }
  const scene = await p.putEntity({ ...f.scene, plotThreadLinks: [link] })
  await assert.rejects(saveThreadLinks(scene, [clue]), /Invalid stored/)
  assert.deepEqual((await p.getEntity(scene.id)).plotThreadLinks, [link])
})

test('thread filters and character events follow a moved scene through draft promotion, duplication and restore', async t => {
  const { filterBookPlan } = await import('../src/features/book-plan/book-plan.ts')
  const { readCharacterTimeline } = await import('../src/features/character-timeline/character-timeline.ts')
  const { saveEventNote } = await import('../src/features/character-timeline/event-notes.ts')
  const { book: { id }, scene, chapter } = await book(t)
  const character = await p.createCodexEntry(id, 'Vera')
  await p.updateCodexAutoIncludeTriggers(character.id, ['Vera'])
  await savePlotThread(id, brother)
  await savePlotThread(id, debt)
  const second = await p.createStructuralEntity('scene', id, chapter.id, 'Call')
  const destination = await p.createStructuralEntity('chapter', id, id, 'At sea')
  await p.saveOutlinePlan(id, second.id, { planCharacterIds: [character.id] })
  await saveThreadLinks(second, [{ threadId: brother.id, note: 'Rings once.' }])
  await saveThreadLinks(scene, [clue, payment])
  await p.saveDocumentContent(scene.id, 'Old ending.')
  const moved = await p.placeStructuralEntity(scene.id, destination.id)
  const created = await changeSceneDrafts(moved, { type: 'create', name: 'New' })
  const draftId = sceneDrafts(created)[1].id
  const edited = await saveSceneDraft(created, draftId, 'Vera opens the envelope.')
  const renamed = await changeSceneDrafts(edited, { type: 'rename', id: draftId, name: 'Letter' })
  const timeline = (bookId, entryId) => readCharacterTimeline({ bookId, entryId })
  assert.equal((await timeline(id, character.id)).appearances, 1, 'Unpromoted prose does not count')
  const promoted = await changeSceneDrafts(renamed, { type: 'promote', id: draftId })
  await saveEventNote(id, scene.id, character.id, undefined, 'Her secret.', '')

  async function check(bookId) {
    const [entry] = await p.listEntitiesByBook(bookId, 'codexEntry')
    const plan = buildBookPlan(bookId, await p.listEntitiesByBook(bookId), [entry])
    const matching = filterBookPlan(plan, { characterId: entry.id, threadIds: [debt.id] }).flatMap(ch => ch.scenes)
    assert.equal(matching.length, 1)
    const [selected] = matching
    assert.equal(selected.scene.parentId, plan[1].chapter.id)
    assert.deepEqual(sceneDrafts(selected.scene), sceneDrafts(promoted))
    assert.deepEqual(readThreadLinks(selected.scene), [clue, payment])
    const threads = readThreads(await p.getBook(bookId))
    assert.deepEqual(threads, [brother, debt])
    const [events] = buildThreadTimelines(threads, plan)
    assert.deepEqual(events.events.map(event => [event.chapterNumber, event.note]), [[1, 'Rings once.'], [2, clue.note]])
    const result = await timeline(bookId, entry.id)
    assert.deepEqual(result.events.map(event => event.sceneId), events.events.map(event => event.scene.id))
    assert.deepEqual(result.events.map(event => event.source), ['manual', 'draft'])
    assert.equal(result.events[1].note, 'Her secret.')
    assert.equal(result.events[1].preview, 'Vera opens the envelope.')
    return selected.scene
  }
  assert.equal((await check(id)).id, scene.id)
  const backup = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(id)))
  const copy = copyBookArchive(backup)
  t.after(() => p.deleteEntityTree(copy.bookId))
  await p.writeBookArchive(copy.data)
  const copied = await check(copy.bookId)
  assert.notEqual(copied.id, scene.id)
  await saveThreadLinks(copied, [])
  assert.deepEqual(readThreadLinks(await p.getEntity(scene.id)), [clue, payment])

  await saveThreadLinks(promoted, [payment])
  const localContentHash = await archiveContentHash(encodeBookArchive(await p.readBookArchive(id)))
  const state = { bookId: id, status: 'synced', remoteETag: 'r1', updatedAt: 1, localContentHash }
  await saveSyncConnection({ bookId: id, remoteBookId: id, endpoint: 'https://sync.invalid', createdAt: 1, updatedAt: 1 }, state)
  assert.equal(await replaceConnectedBookArchive(id, backup, state), 'replaced')
  assert.equal((await check(id)).id, scene.id)
  assert.deepEqual(readThreadLinks(await p.getEntity(copied.id)), [])
})
