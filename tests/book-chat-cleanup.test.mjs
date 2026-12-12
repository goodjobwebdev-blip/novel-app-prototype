import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const { createChat, prepareChatMessage } = await import('../src/features/chat/chat-service.ts')
const { draftKey, writeDraft, readDraft, setDraftPassage } = await import('../src/features/chat/chat-drafts.ts')
const { createChatGenerationOwner, registerChatGeneration } = await import('../src/features/chat/chat-generation-owner.ts')
const activity = await import('../src/features/chat/chat-activity.ts')
const { startRecovery } = await import('../src/features/chat/chat-recovery.ts')
const { rememberMention } = await import('../src/features/chat/mention-sources.ts')

test('book deletion clears private drafts and replies only for the committed owner', async t => {
  const { book: first } = await book(t)
  const { book: other } = await book(t)
  for (const [key, value] of Object.entries({
    window: Object.assign(new EventTarget(), { localStorage }),
    navigator: { locks: { request: async (_, acquire) => acquire() } },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }

  async function seed(bookId) {
    const { id } = await createChat(bookId)
    const chat = { bookId, id }
    const key = draftKey(bookId, id)
    writeDraft(key, '@Ada', null, [{ entityId: 'ada', label: '@Ada', from: 0, to: 4 }])
    setDraftPassage(key, { text: 'Private manuscript excerpt' })
    rememberMention(bookId, 'ada')
    const owner = createChatGenerationOwner(bookId, id)
    assert.ok(registerChatGeneration(activity.generationOwners, owner))
    t.after(() => activity.forgetConversation(bookId, id))
    activity.beginReply(owner)
    const recovery = startRecovery(chat, [], crypto.randomUUID(), 1)
    t.after(recovery.finish)
    recovery.update('Private response', '')
    const recoveryKey = 'arc:chat-recovery:v1:' + JSON.stringify([bookId, id])
    return exists => {
      assert.equal(owner.controller.signal.aborted, !exists)
      assert.equal(Boolean(activity.liveReply(bookId, id)), exists)
      assert.equal(readDraft(key)?.mentions?.[0]?.entityId, exists ? 'ada' : undefined)
      assert.equal(localStorage.getItem(key)?.includes('Private manuscript excerpt') ?? false, exists)
      assert.equal(localStorage.getItem(recoveryKey)?.includes('Private response') ?? false, exists)
      assert.equal(localStorage.getItem('arc-chat-mentions:' + bookId) !== null, exists)
    }
  }

  const checkFirst = await seed(first.id)
  const checkSecondChat = await seed(first.id)
  const checkOther = await seed(other.id)
  const table = db.table('entities')
  // Exercise the second traversal of an already visited Book history. The
  // attachment delete precedes the failing entity write and must roll back.
  const history = await createChat(first.id)
  const turns = Array.from({ length: 128 }, (_, order) => ({
    ...prepareChatMessage(history, 'user', 'Local turn'), order,
  }))
  await db.transaction('rw', table, () => table.bulkAdd(turns))
  const key = 'chat-attachments:' + turns[0].id
  await db.table('meta').add({ key, value: 'original' })
  let reachedDelete = false
  const fail = id => {
    if (id !== first.id) return
    reachedDelete = true
    throw new Error('Abort deletion')
  }
  table.hook('deleting', fail)
  try {
    await assert.rejects(p.deleteEntityTree(first.id))
  } finally { table.hook('deleting').unsubscribe(fail) }
  assert.ok(reachedDelete, 'the transaction stayed live up to the injected failure')
  assert.equal((await db.table('meta').get(key))?.value, 'original')
  assert.equal(await table.where('parentId').equals(history.id).count(), turns.length)
  assert.ok(await p.getEntity(first.id))
  checkFirst(true)
  checkSecondChat(true)
  await p.deleteEntityTree(first.id)
  assert.equal(await db.table('meta').get(key), undefined)
  assert.equal(await table.where('parentId').equals(history.id).count(), 0)
  checkFirst(false)
  checkSecondChat(false)
  checkOther(true)
})
