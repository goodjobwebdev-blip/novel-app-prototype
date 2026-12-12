import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db } = await persistenceTestEnvironment()
const { createWorld, setBookWorld } = await import('../src/features/worlds/world-service.ts')
const { createChat, prepareChatMessage } = await import('../src/features/chat/chat-service.ts')
const { captureChatSkills, copyStarterChatSkill, listSkillNotes } = await import('../src/features/chat/chat-skills.ts')

test('the skills picker and send skip unrelated documents, conversations and foreign Notes', async t => {
  const { book: owner, scene } = await book(t)
  const world = await createWorld('Linked World')
  await setBookWorld(owner.id, world.id)
  const first = await copyStarterChatSkill(owner.id, 'copy')
  const second = await copyStarterChatSkill(owner.id, 'continuity')
  const foreign = await copyStarterChatSkill(world.id, 'brainstorm')
  const chat = await createChat(world.id)
  const table = db.table('entities')
  await db.transaction('rw', table, () => table.bulkAdd([
    ...Array.from({ length: 64 }, (_, i) => ({ ...scene, id: 'scene-' + i })),
    ...Array.from({ length: 64 }, (_, order) => ({ ...prepareChatMessage(chat, 'user', 'Unrelated'), order })),
  ]))

  const reads = []
  const track = row => { if (row) reads.push(row.id); return row }
  table.hook('reading', track)
  try {
    assert.deepEqual(await captureChatSkills(owner.id), [])
    assert.equal(reads.length, 0)
    const choices = await listSkillNotes(owner.id)
    assert.deepEqual(choices.map(note => note.id).sort(), [first.id, second.id].sort())
    assert.ok(reads.length > 0 && reads.length <= 3)
    assert.ok(reads.every(id => [owner.id, first.id, second.id].includes(id)))

    reads.length = 0
    const chosen = await captureChatSkills(owner.id, [second.id, foreign.id, scene.id, second.id])
    assert.deepEqual(chosen.map(skill => skill.id), [second.id])
    assert.ok(reads.length > 0 && reads.length <= 2)
    assert.ok(reads.every(id => [owner.id, second.id].includes(id)))
    assert.deepEqual((await listSkillNotes(world.id)).map(note => note.id), [foreign.id])
  } finally {
    table.hook('reading').unsubscribe(track)
  }
})
