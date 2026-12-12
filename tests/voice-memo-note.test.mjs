import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment, withTransactionPaused } from './persistence-test-fixture.mjs'

const { p, db, book } = await persistenceTestEnvironment()
const { saveVoiceMemo } = await import('../src/features/voice-memos/voice-memo.ts')

test('a memo stores just a Note with opening words and the intact transcript', async t => {
  const { book: { id } } = await book(t)
  const text = 'A voice from the hill\ncalls across the bay.'
  const note = await saveVoiceMemo(id, '  ' + text + '\n', () => true)
  assert.equal(note.title, 'A voice from the hill calls')
  assert.equal(note.content, text)
  assert.equal(note.bookId, id)
  assert.equal(note.parentId, id)
  assert.deepEqual(Object.keys(await p.getEntity(note.id)).sort(), [
    'bookId', 'content', 'createdAt', 'id', 'parentId', 'title', 'type', 'updatedAt',
  ])
  const long = await saveVoiceMemo(id, '🌊'.repeat(70), () => true)
  assert.equal(long.title, '🌊'.repeat(60))
})

test('silence and an obsolete book cannot leave a partial note', async t => {
  const { book: { id }, scene } = await book(t)
  await assert.rejects(saveVoiceMemo(id, '\n ', () => true), /No speech/)
  await assert.rejects(saveVoiceMemo(scene.id, 'Wrong owner', () => true), /original book/)
  let current = true
  await assert.rejects(withTransactionPaused(t, db,
    () => saveVoiceMemo(id, 'Leaving the book', () => current),
    () => { current = false }), /original book/)
  let checks = 0
  await assert.rejects(saveVoiceMemo(id, 'Leaving during save', () => ++checks === 1), /original book/)
  assert.equal((await p.listEntitiesByBook(id, 'note')).length, 0)
})
