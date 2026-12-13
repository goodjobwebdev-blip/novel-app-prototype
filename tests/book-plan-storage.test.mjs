import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'

const { persistenceTestEnvironment, withTransactionPaused } = await import('./persistence-test-fixture.mjs')
const { p, db, book } = await persistenceTestEnvironment()
const { copyBookArchive, decodeBookArchive, encodeBookArchive } = await import('../src/data/book-archive.ts')
const { archiveContentHash } = await import('../src/features/sync/sync-hash.ts')
const { createWorld, deleteWorld, setBookWorld, copyWorldEntryToAllBooksAndRemove } = await import('../src/features/worlds/world-service.ts')

test('planning saves preserve manuscript revisions, merge independent fields and reject stale edits', async t => {
  const f = await book(t)
  await p.saveDocumentContent(f.scene.id, 'Existing prose')
  const original = await p.getEntity(f.scene.id)
  const summary = await p.getOrCreateSummary(original)
  await p.saveSummaryContent(summary.id, 'Existing summary', original.updatedAt)
  const mara = await p.createCodexEntry(f.book.id, 'Mara')
  const setPlan = (changes, expected) => p.saveOutlinePlan(f.book.id, f.scene.id, changes, expected)
  await setPlan({ planDescription: 'Mara crosses the river.' }, original)
  await setPlan({ planCharacterIds: [mara.id] }, original)
  await assert.rejects(setPlan({ planDescription: 'Different outcome' }, original), /changed/i)
  const saved = await p.getEntity(f.scene.id)
  assert.equal(saved.planDescription, 'Mara crosses the river.')
  assert.deepEqual(saved.planCharacterIds, [mara.id])
  assert.equal(saved.content, 'Existing prose')
  assert.equal(saved.updatedAt, original.updatedAt)
  assert.equal((await p.getEntity(summary.id)).summarizedSourceRevision, original.updatedAt)
  await p.saveOutlinePlan(f.book.id, f.chapter.id, { planDescription: 'Escape from the city.' })
  assert.equal((await p.getEntity(f.chapter.id)).planDescription, 'Escape from the city.')
})

test('an open plan cannot write through a hidden or replaced scene with the same plan fields', async t => {
  const { scene, book: owner } = await book(t)
  const save = () => p.saveOutlinePlan(owner.id, scene.id, { planDescription: 'Stale idea' }, scene)
  await assert.rejects(withTransactionPaused(t, db, save,
    () => db.table('entities').update(scene.id, { hiddenInBook: true })), /no longer available/)
  await db.table('entities').put({ ...scene, createdAt: scene.createdAt + 1 })
  await assert.rejects(save, /no longer available/)
  assert.equal((await p.getEntity(scene.id)).planDescription, undefined)
})

test('inserting a scene uses current sibling order and rolls back an invalid anchor', async t => {
  const f = await book(t)
  const sibling = await p.createStructuralEntity('scene', f.book.id, f.chapter.id, 'Later')
  const end = await p.createPlannedScene(f.book.id, f.chapter.id, 'Return home')
  const inserted = await withTransactionPaused(t, db,
    () => p.createPlannedScene(f.book.id, f.chapter.id, 'Catch the ferry', f.scene.id),
    () => p.placeStructuralEntity(sibling.id, f.chapter.id, f.scene.id),
  )
  const scenes = async () => (await p.listEntitiesByBook(f.book.id, 'scene')).sort((a, b) => a.order - b.order)
  assert.deepEqual((await scenes()).map(row => row.id), [sibling.id, f.scene.id, inserted.id, end.id])
  assert.equal(inserted.content, '')
  assert.equal(inserted.planDescription, 'Catch the ferry')
  assert.ok(inserted.title.trim().length > 0)
  await assert.rejects(p.createPlannedScene(f.book.id, f.chapter.id, 'No orphan', 'missing'))
  assert.equal((await scenes()).length, 4)
})

test('plans reject foreign chapters, scenes and character references', async t => {
  const f = await book(t), other = await book(t)
  const foreign = await p.createCodexEntry(other.book.id, 'Mara')
  const place = await p.createCodexEntry(f.book.id, 'Harbor', 'Place')
  await assert.rejects(p.saveOutlinePlan(other.book.id, f.scene.id, { planDescription: 'Foreign' }))
  await assert.rejects(p.createPlannedScene(other.book.id, f.chapter.id, 'Foreign'))
  await assert.rejects(p.saveOutlinePlan(f.book.id, f.scene.id, { planCharacterIds: [foreign.id] }))
  await assert.rejects(p.saveOutlinePlan(f.book.id, f.scene.id, { planDismissedCharacterIds: [place.id] }))
  assert.equal((await p.getEntity(f.scene.id)).planCharacterIds, undefined)
})

test('inserting and moving near the start of a chapter use bounded full-store reads', async t => {
  const f = await book(t)
  for (let index = 0; index < 12; index++) {
    const scene = await p.createStructuralEntity('scene', f.book.id, f.chapter.id)
    const summary = await p.getOrCreateSummary(scene)
    await p.saveSummaryContent(summary.id, 'Fresh summary', scene.updatedAt)
  }
  let reads = 0
  const original = IDBObjectStore.prototype.getAll
  t.mock.method(IDBObjectStore.prototype, 'getAll', function (...args) {
    if (this.name === 'entities') reads++
    return original.apply(this, args)
  })
  const inserted = await p.createPlannedScene(f.book.id, f.chapter.id, 'Insert near beginning', f.scene.id)
  assert.ok(reads <= 6, `Inserting one scene required ${reads} entity-store reads`)
  reads = 0
  await p.placeStructuralEntity(inserted.id, f.chapter.id)
  assert.ok(reads <= 6, `Moving one scene required ${reads} entity-store reads`)
})

test('World character attachments and dismissals survive portable Book copies and World transfers', async t => {
  const f = await book(t)
  const world = await createWorld('Plan World')
  t.after(async () => {
    for (const entry of await p.listEntitiesByBook(world.id, 'codexEntry')) await p.deleteEntityTree(entry.id)
    await deleteWorld(world.id)
  })
  await setBookWorld(f.book.id, world.id)
  const ally = await p.createCodexEntry(world.id, 'Ilya')
  const rival = await p.createCodexEntry(f.book.id, 'Mara')
  await p.saveOutlinePlan(f.book.id, f.scene.id, { planCharacterIds: [ally.id], planDismissedCharacterIds: [rival.id] })
  const copy = copyBookArchive(await p.readBookArchive(f.book.id)).data.entities
  const copiedScene = copy.find(row => row.type === 'scene')
  assert.deepEqual(copiedScene.planCharacterIds, [copy.find(row => row.title === 'Ilya').id])
  assert.deepEqual(copiedScene.planDismissedCharacterIds, [copy.find(row => row.title === 'Mara').id])
  await copyWorldEntryToAllBooksAndRemove(world.id, ally.id)
  const transferred = (await p.listEntitiesByBook(f.book.id, 'codexEntry')).find(row => row.title === 'Ilya')
  assert.deepEqual((await p.getEntity(f.scene.id)).planCharacterIds, [transferred.id])
})

test('archive decode validates planner field shapes and sync hashes include plan-only edits', async t => {
  const f = await book(t)
  const original = await p.readBookArchive(f.book.id)
  const withFields = fields => ({
    ...original,
    entities: original.entities.map(entity => entity.id === f.scene.id ? { ...entity, ...fields } : entity),
  })
  for (const fields of [{ planDescription: { text: 'invalid' } }, { planCharacterIds: 'invalid' }, { planDismissedCharacterIds: [null] }]) {
    await assert.rejects(decodeBookArchive(encodeBookArchive(withFields(fields))), /invalid/)
  }
  const fields = { planDescription: 'Decide who keeps the letter.' }
  const planned = encodeBookArchive(withFields(fields))
  const decoded = await decodeBookArchive(planned)
  assert.equal(decoded.entities.find(entity => entity.id === f.scene.id).planDescription, fields.planDescription)
  assert.notEqual(await archiveContentHash(planned), await archiveContentHash(encodeBookArchive(original)))
})

test('Autotitle sends the previous scene in Plan order and keeps later standalone prose out of an earlier Act', async t => {
  const { prepareAutotitleRequest, generateAutotitleSuggestion } = await import('../src/features/writing/autotitle-service.ts')
  const { initialAiSettings } = await import('../src/shared/ai/ai-settings.ts')
  const { orderedContextScenes } = await import('../src/shared/context/context-source-selection.ts')
  const { book: { id }, scene: later } = await book(t)
  await p.saveDocumentContent(later.id, 'The map was a forgery.')
  await p.createStructuralEntity('act', id, id, 'Empty act')
  const act = await p.createStructuralEntity('act', id, id, 'Opening act')
  const chapter = await p.createStructuralEntity('chapter', id, act.id, 'Arrival')
  const first = await p.createStructuralEntity('scene', id, chapter.id, later.title)
  await p.saveDocumentContent(first.id, 'She opened the map.')
  const rows = await p.listEntitiesByBook(id)
  assert.deepEqual(orderedContextScenes(rows).map(item => item.id), [first.id, later.id])

  const settings = { ...initialAiSettings, provider: 'nanogpt', apiKey: 'fixture', baseUrl: 'https://provider.invalid/v1',
    supportModel: 'test', supportModelContextLength: 100000 }
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://provider.invalid/v1/chat/completions')
    sent.push(JSON.parse(init.body).messages.at(-1).content)
    const chunk = { choices: [{ delta: { content: 'A weathered map' }, finish_reason: 'stop' }] }
    const response = new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n')
    t.after(async () => { if (!response.body.locked) await response.body.cancel() })
    return response
  })
  for (const target of [first.id, later.id]) {
    const request = await prepareAutotitleRequest(id, target, settings)
    await generateAutotitleSuggestion(settings, request, new AbortController().signal)
    assert.equal(sent.at(-1), request.userMessage)
  }
  assert.equal(sent.length, 2)
  assert.doesNotMatch(sent[0], /forgery/)
  assert.match(sent[0], /No previous Scene/)
  assert.match(sent[1], /# Previous story state\nShe opened the map\./)
})
