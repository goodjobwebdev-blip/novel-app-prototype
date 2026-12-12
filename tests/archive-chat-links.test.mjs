import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db } = await persistenceTestEnvironment()
const { copyBookArchive, decodeBookArchive, encodeBookArchive } = await import('../src/data/book-archive.ts')
const { validateWorldArchive } = await import('../src/data/world-archive.ts')
const { createChat } = await import('../src/features/chat/chat-service.ts')

function fixture() {
  const turn = (id, order, versionSetId, parkedUnder) => ({
    id, order, versionSetId, parkedUnder, bookId: 'owner', parentId: 'chat',
    type: 'chatMessage', role: versionSetId ? 'assistant' : 'user', content: id,
  })
  const entities = [
    { type: 'book', id: 'owner', title: 'Book' },
    { type: 'chat', id: 'chat', bookId: 'owner', title: 'Legacy' },
    { type: 'chat', id: 'other', bookId: 'owner', parentId: 'owner', title: 'Other' },
    turn('question', 0),
    turn('outer', 1, 'outer', 'outer'),
    turn('followup', 2, undefined, 'outer'),
    turn('inner', 3, 'inner', 'inner'),
    turn('inner-selected', 4, 'inner', 'outer'),
    turn('outer-selected', 5, 'outer'),
  ].map(row => ({ ...row, createdAt: 1, updatedAt: 1 }))
  return { entities, snapshots: [], dependencies: [], illustrations: [] }
}

test('a legacy Book chat restores its nested inactive versions under the remapped owner', async () => {
  const source = await decodeBookArchive(encodeBookArchive(fixture()))
  const { bookId, data } = copyBookArchive(source)
  const chat = data.entities.find(row => row.title === 'Legacy')
  const turns = data.entities.filter(row => row.parentId === chat.id)
  const byContent = content => turns.find(row => row.content === content)
  assert.equal(chat.parentId, bookId)
  assert.deepEqual(turns.filter(row => !row.parkedUnder).map(row => row.content), ['question', 'outer-selected'])
  assert.equal(byContent('inner-selected').versionSetId, byContent('inner').id)
  assert.equal(byContent('inner-selected').parkedUnder, byContent('outer').id)
  assert.equal(byContent('outer-selected').versionSetId, byContent('outer').id)
})

test('Book decode and direct copy reject missing, foreign, ambiguous and cyclic branch links', async () => {
  for (const [id, patch] of [
    ['followup', { parkedUnder: 'missing' }],
    ['followup', { parentId: 'other' }],
    ['inner-selected', { versionSetId: 'missing' }],
    ['outer', { parkedUnder: undefined }],
    ['outer-selected', { parkedUnder: 'inner' }],
    ['chat', { parentId: 'other' }],
    ['question', { parentId: 'owner' }],
    ['question', { discussion: { bookId: 'owner', sceneId: 'scene', text: 'Quote.' } }],
    ['question', { discussion: { bookId: 'owner', sceneId: 'scene', wordCount: 1 } }],
  ]) {
    const data = fixture()
    Object.assign(data.entities.find(row => row.id === id), patch)
    await assert.rejects(decodeBookArchive(encodeBookArchive(data)), /invalid Chat links/)
    assert.throws(() => copyBookArchive(data), /invalid Chat links/)
  }
})

test('World validation also rejects an unreachable reply before sync replacement', () => {
  const data = { ...fixture(), format: 'arc-world', version: 1, worldId: 'owner', galleryImages: [], imageJobs: [], bookReferences: [] }
  for (const row of data.entities) {
    if (row.id === 'owner') row.type = 'world'
    else { row.worldId = 'owner'; row.parentId ??= 'owner' }
  }
  validateWorldArchive(data)
  data.entities.find(row => row.id === 'outer-selected').parkedUnder = 'inner'
  assert.throws(() => validateWorldArchive(data), /invalid Chat links/)
})

test('a chat cannot become a child of another Book while retaining its owner', async t => {
  const { book: owner } = await book(t)
  const { book: other } = await book(t)
  const chat = await createChat(owner.id)
  const table = db.table('entities')
  await assert.rejects(table.put({ ...chat, parentId: other.id }), /owner/i)
  assert.equal((await table.get(chat.id)).parentId, owner.id)
})
