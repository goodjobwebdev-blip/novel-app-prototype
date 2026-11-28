import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { availablePlanCharacters, buildBookPlan, filterBookPlan } from '../src/features/book-plan/book-plan.ts'

const row = (type, id, parentId, order, extra = {}) => ({
  type, id, parentId, order, bookId: 'book', title: id, createdAt: 1, updatedAt: 1, ...extra,
})
const character = (id, triggers, extra = {}) => row('codexEntry', id, 'book', 0, {
  category: 'Character', autoIncludeTriggers: triggers, content: '', ...extra,
})

test('chapter marks survive chapter focus, scene reordering, and combined progress and character filters', () => {
  const outline = [
    row('chapter', 'Daybreak', 'book', 0),
    row('chapter', 'Passage', 'act', 1),
    row('act', 'act', 'book', 0),
    row('chapter', 'Arrival', 'act', 0),
    row('scene', 'Return', 'Daybreak', 0, { planCharacterIds: ['Ilya'] }),
    row('scene', 'Crossing', 'Passage', 1, { content: 'Ilya rows home.' }),
    row('scene', 'First sight', 'Passage', 0, { planDescription: 'Ilya buys a ticket.', content: '<!-- secret -->' }),
  ]
  const chapters = buildBookPlan('book', outline, [character('Ilya', ['Ilya'])])
  assert.deepEqual(chapters.map(group => group.chapter.id), ['Arrival', 'Passage', 'Daybreak'])
  assert.deepEqual(chapters[1].scenes.map(item => item.scene.id), ['First sight', 'Crossing'])
  const filtered = filterBookPlan(chapters, { characterId: 'Ilya', progress: 'drafted' })
  assert.deepEqual(filtered.map(group => group.scenes.length), [0, 1, 0])
  assert.deepEqual(filtered.map(group => group.totalScenes), [0, 2, 1])
  assert.equal(filtered[1].scenes[0].chapterLabel, 'Chapter 2 · Passage')
  const focus = filterBookPlan(chapters, { chapterId: 'Passage', progress: 'planned' })
  assert.equal(focus.length, 1)
  assert.equal(focus[0].chapterNumber, 2)
  assert.equal(focus[0].scenes[0].chapterLabel, 'Chapter 2 · Passage')
  assert.equal(focus[0].scenes[0].scene.id, 'First sight')
})

test('matches only visible scene plan and prose, gives a match reason, and keeps per-scene manual choices', () => {
  const entries = [
    character('Captain', ['Captain']), character('Mara Vale', ['Mara']), character('NameOnly', []),
    character('Private', ['secret']), character('Absent', ['absent']), character('Pinned', ['Pinned']),
    character('Draft', ['Draft'], { codexStatus: 'draft' }),
    character('Hidden', ['Hidden'], { hiddenInBook: true }),
    character('Archived', ['Archived'], { archivedAt: 3 }),
    character('World', ['Harbor', 'Keeper'], { worldId: 'world', bookId: 'world' }),
    character('Port', ['Harbor'], { typeId: 'lore-location', category: 'Location' }),
  ]
  const outline = [
    row('chapter', 'Passage', 'book', 0),
    row('scene', 'Opening', 'Passage', 0, {
      planDescription: 'Captain sets sail. NameOnly, Hidden, Archived, Draft and Keeper stay ashore.',
      content: 'Mara sees an absent silhouette. Maratha waits. <!-- secret -->',
      planCharacterIds: ['Pinned', 'Hidden', 'Archived', 'missing'],
      planDismissedCharacterIds: ['Absent'],
    }),
    row('scene', 'Dock', 'Passage', 1, { content: 'An absent figure appears.' }),
  ]
  const [chapter] = buildBookPlan('book', outline, entries)
  assert.deepEqual(chapter.scenes[0].characters.map(({ entry, source, trigger }) => [entry.id, source, trigger]), [
    ['Captain', 'plan', 'Captain'], ['Mara Vale', 'draft', 'Mara'], ['Pinned', 'manual', undefined],
  ])
  assert.deepEqual(chapter.scenes[1].characters.map(item => item.entry.id), ['Absent'])
  const selectable = availablePlanCharacters(entries).map(entry => entry.id)
  assert.ok(selectable.includes('Draft'))
  for (const id of ['Hidden', 'Archived', 'Port']) assert.ok(!selectable.includes(id))
})
