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
const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')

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
