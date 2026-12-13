import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { sceneDrafts, saveSceneDraft, changeSceneDrafts, sceneDraftPromotion } = await import('../src/features/scene-drafts/drafts.ts')
const { encodeBookArchive, decodeBookArchive, copyBookArchive } = await import('../src/data/book-archive.ts')
const { countWords } = await import('../src/features/editor/writing-session.ts')

// Load the real TSX exporter against the same persistence instance as this fixture.
async function manuscriptExporter() {
  const file = new URL('../src/data/manuscript-export.tsx', import.meta.url)
  const hook = registerHooks({ load(url, context, next) {
    if (url !== file.href) return next(url, context)
    const source = transformSync(readFileSync(file, 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' }).code
    return { format: 'module', source, shortCircuit: true }
  } })
  try { return (await import(file.href)).exportManuscript }
  finally { hook.deregister() }
}

const add = (scene, name, fromId) => changeSceneDrafts(scene, { type: 'create', name, fromId })
const last = scene => sceneDrafts(scene).at(-1)
const conflict = { code: 'DOCUMENT_CONFLICT' }

test('a scene keeps one outline row and independently editable blank and duplicate drafts', async t => {
  const f = await book(t)
  assert.deepEqual(sceneDrafts(f.scene), [{ id: 'original', name: 'Original', content: '', main: true }])
  const base = await saveSceneDraft(f.scene, 'original', 'The tide rose.')
  const chapter = await p.getEntity(f.chapter.id)
  const owner = await p.getBook(f.book.id)
  const blank = await add(base, '  Alternate  ')
  assert.equal(last(blank).content, '')
  assert.equal(last(blank).name, 'Alternate')
  const id = last(blank).id
  const edited = await saveSceneDraft(blank, id, 'Rain began.')
  const copied = await add(edited, 'Rainy', id)
  const copyId = last(copied).id
  assert.notEqual(copyId, id)
  const renamed = await changeSceneDrafts(copied, { type: 'rename', id, name: 'Storm' })
  const changed = await saveSceneDraft(renamed, id, 'Flood.')
  assert.deepEqual(sceneDrafts(changed), [
    { id: 'original', name: 'Original', content: 'The tide rose.', main: true },
    { id, name: 'Storm', content: 'Flood.', main: false },
    { id: copyId, name: 'Rainy', content: 'Rain began.', main: false },
  ])
  assert.equal(changed.updatedAt, base.updatedAt)
  assert.equal((await p.getEntity(chapter.id)).updatedAt, chapter.updatedAt)
  assert.ok((await p.getBook(owner.id)).updatedAt > owner.updatedAt)
  assert.equal((await p.listEntitiesByBook(owner.id, 'scene')).length, 1)
  await assert.rejects(add(changed, '  '), /name/)
  await assert.rejects(changeSceneDrafts(changed, { type: 'delete', id: 'original' }), /main/)
  const deleted = await changeSceneDrafts(changed, { type: 'delete', id })
  assert.equal(last(deleted).id, copyId)
  await assert.rejects(saveSceneDraft(changed, id, 'Stale.'), conflict)
  assert.deepEqual(await p.getEntity(f.scene.id), deleted)
})

test('Plan, chapter summaries and both manuscript exports agree on a tied scene order before and after a move', async t => {
  const exportManuscript = await manuscriptExporter()
  const { buildBookPlan } = await import('../src/features/book-plan/book-plan.ts')
  const { buildSummarySource } = await import('../src/features/writing/summary-service.ts')
  const { book: { id }, chapter, scene } = await book(t)
  await p.saveDocumentContent(scene.id, 'Second passage.')
  // Same title and position, with database key order opposite to creation time.
  const first = { ...scene, id: 'z-' + scene.id, createdAt: scene.createdAt - 1, content: 'First passage.' }
  await p.putEntity(first)
  await p.putEntity({ ...scene, id: 'hidden-' + scene.id, content: 'Hidden passage.', hiddenInBook: true })
  await p.rememberLastOpenedScene(id, first.id)
  const verify = async (before, after) => {
    const plan = buildBookPlan(id, await p.listEntitiesByBook(id), [])
    assert.deepEqual(plan[0].scenes.map(item => item.scene.id), [before.id, after.id])
    const check = text => {
      assert.ok(text.includes(before.content) && text.indexOf(before.content) < text.indexOf(after.content))
      assert.doesNotMatch(text, /Hidden passage/)
    }
    check((await buildSummarySource(chapter.id, id)).content)
    for (const [scope, format] of [['', 'md'], [chapter.id, 'html']]) {
      check(await (await exportManuscript(id, scope, format)).file.text())
    }
    assert.equal((await p.getLastWritingScene(id)).id, first.id)
  }
  const second = await p.getEntity(scene.id)
  await verify(first, second)
  await p.moveStructuralEntity(first.id, 1)
  await verify(second, first)
})

test('promotion changes manuscript exports and totals while full backups retain every draft', async t => {
  const exportManuscript = await manuscriptExporter()
  const f = await book(t)
  const bookId = f.book.id
  const main = 'White sand.'
  const alternate = 'Violet clouds crossed the estuary.'
  const base = await saveSceneDraft(f.scene, 'original', main)
  const copy = await add(base, 'Storm', 'original')
  const id = last(copy).id
  assert.equal(last(copy).content, main)
  const edited = await saveSceneDraft(copy, id, alternate)
  async function checkManuscript(included, excluded, expectedCount) {
    const rows = await p.listEntitiesByBook(bookId, 'scene')
    assert.equal(rows.reduce((sum, scene) => sum + countWords(scene.content), 0), expectedCount)
    for (const [chapterId, format] of [['', 'md'], [f.chapter.id, 'html']]) {
      const { file } = await exportManuscript(bookId, chapterId, format)
      const text = await file.text()
      assert.ok(text.includes(included))
      assert.ok(!text.includes(excluded))
    }
  }
  await checkManuscript(main, alternate, 2)
  const summary = await p.getOrCreateSummary(f.chapter)
  const ahead = Date.now() + 60_000
  await p.saveSummaryContent(summary.id, 'Prior chapter.', ahead)
  const promoted = await changeSceneDrafts(edited, { type: 'promote', id })
  assert.ok(promoted.updatedAt > ahead)
  assert.equal(sceneDraftPromotion(promoted), promoted.updatedAt)
  assert.equal((await p.getEntity(f.chapter.id)).updatedAt, promoted.updatedAt)
  assert.equal(promoted.content, alternate)
  assert.deepEqual(sceneDrafts(promoted), [
    { id, name: 'Storm', content: alternate, main: true },
    { id: 'original', name: 'Original', content: main, main: false },
  ])
  await checkManuscript(alternate, main, 5)
  const archive = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
  const imported = copyBookArchive(archive).data.entities.find(item => item.type === 'scene')
  assert.deepEqual(sceneDrafts(imported), sceneDrafts(promoted))
  const only = await changeSceneDrafts(promoted, { type: 'delete', id: 'original' })
  assert.equal(sceneDrafts(only).length, 1)
  assert.equal(last(only).id, id)
  assert.equal(sceneDraftPromotion(only), promoted.updatedAt)
  const current = await saveSceneDraft(only, id, 'Blue sky.')
  assert.equal(current.content, 'Blue sky.')
  assert.equal(sceneDraftPromotion(current), promoted.updatedAt)
})

test('locked saves merge sibling edits and metadata but reject conflicting content and changed main identity', async t => {
  const { scene } = await book(t)
  const first = await add(scene, 'First')
  const second = await add(first, 'Second')
  const a = last(first).id, b = last(second).id
  const merged = await withTransactionPaused(t, db,
    () => saveSceneDraft(second, a, 'One.'),
    () => saveSceneDraft(second, b, 'Two.'))
  assert.deepEqual(sceneDrafts(merged).map(draft => draft.content), ['', 'One.', 'Two.'])
  await assert.rejects(saveSceneDraft(second, a, 'Outdated.'), conflict)
  await assert.rejects(add(second, 'Stale duplicate', a), conflict)
  const reloaded = await withTransactionPaused(t, db,
    () => saveSceneDraft(merged, 'original', 'Three.'),
    () => p.renameEntity(scene.id, 'New title'))
  assert.equal(reloaded.title, 'New title')
  assert.equal(reloaded.content, 'Three.')
  await assert.rejects(changeSceneDrafts(merged, { type: 'promote', id: a }), conflict)
  const identical = await add(reloaded, 'Identical', 'original')
  const promoted = await changeSceneDrafts(identical, { type: 'promote', id: last(identical).id })
  await assert.rejects(saveSceneDraft(identical, 'original', 'Wrong main.'), conflict)
  assert.deepEqual(await p.getEntity(scene.id), promoted)
  const restored = await changeSceneDrafts(promoted, { type: 'promote', id: 'original' })
  assert.equal(restored.content, identical.content)
  await assert.rejects(saveSceneDraft(identical, 'original', 'Obsolete editor.'), conflict)
  assert.deepEqual(await p.getEntity(scene.id), restored)
})

test('missing owners and scenes never receive a late autosave', async t => {
  const { scene, chapter } = await book(t)
  const edited = await add(scene, 'Cut')
  const id = last(edited).id
  await assert.rejects(add(chapter, 'Invalid'), conflict)
  await assert.rejects(saveSceneDraft({ ...edited, bookId: chapter.id }, id, 'Wrong owner.'), conflict)
  await assert.rejects(withTransactionPaused(t, db,
    () => saveSceneDraft(edited, id, 'Lost race.'),
    () => p.deleteEntityTree(scene.id)), conflict)
  assert.equal(await p.getEntity(scene.id), undefined)
})
