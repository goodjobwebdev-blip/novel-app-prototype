import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { createChat, createChatMessage } = await import('../src/features/chat/chat-service.ts')

test('deleting a Book avoids unrelated snapshots, edges and jobs and cleans matching jobs once', async t => {
  const unrelated = new Set()
  async function seed(protectedBook) {
    const { book: owner, scene } = await book(t)
    const chat = await createChat(owner.id)
    const message = await createChatMessage(chat, 'user', 'Prompt')
    const entry = await p.createCodexEntry(owner.id, 'One')
    const target = await p.createCodexEntry(owner.id, 'Two')
    const edge = await p.createCodexDependency(owner.id, entry.id, target.id)
    const snapshot = await p.createSnapshot(scene.id, 'manual', 'Only this book')
    const jobs = [{}, { chatId: chat.id }, { chatId: chat.id, messageId: message.id }]
      .map(row => ({ ...row, bookId: owner.id, id: crypto.randomUUID(), status: 'completed' }))
    await db.table('imageJobs').bulkAdd(jobs)
    if (protectedBook) for (const row of [edge, snapshot, ...jobs]) unrelated.add(row.id)
    return { owner, edge, snapshot, jobs }
  }
  const removed = await seed(false)
  const kept = await seed(true)
  const seen = []
  const track = row => { if (row) seen.push(row.id); return row }
  const tables = ['snapshots', 'codexDependencies', 'imageJobs'].map(name => db.table(name))
  for (const table of tables) table.hook('reading', track)
  try {
    await p.deleteEntityTree(removed.owner.id)
  } finally {
    for (const table of tables) table.hook('reading').unsubscribe(track)
  }
  assert.equal(seen.filter(id => unrelated.has(id)).length, 0)
  for (const job of removed.jobs) assert.equal(seen.filter(id => id === job.id).length, 1)
  for (const fixture of [removed, kept]) {
    const exists = fixture === kept
    assert.equal(Boolean(await db.table('snapshots').get(fixture.snapshot.id)), exists)
    assert.equal(Boolean(await db.table('codexDependencies').get(fixture.edge.id)), exists)
    assert.equal(await db.table('imageJobs').where('bookId').equals(fixture.owner.id).count(), exists ? 3 : 0)
  }
})

test('deleting an entry still removes edges in both directions and keeps sibling edges', async t => {
  const { book: owner } = await book(t)
  const a = await p.createCodexEntry(owner.id, 'A')
  const b = await p.createCodexEntry(owner.id, 'B')
  const c = await p.createCodexEntry(owner.id, 'C')
  await p.createCodexDependency(owner.id, a.id, b.id)
  await p.createCodexDependency(owner.id, b.id, c.id)
  const kept = await p.createCodexDependency(owner.id, a.id, c.id)
  await p.deleteEntityTree(b.id)
  assert.deepEqual((await db.table('codexDependencies').where('bookId').equals(owner.id).primaryKeys()), [kept.id])
})
