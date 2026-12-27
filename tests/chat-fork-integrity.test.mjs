import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const chats = await import('../src/features/chat/chat-service.ts')
const { commitRegeneration, switchReplyVersion } = await import('../src/features/chat/chat-versions.ts')
const { attachmentKey, prepareAttachments, readAttachmentDraft, readSentAttachments, saveAttachmentDraft } = await import('../src/features/images/chat-attachments.ts')
const { queueRequestedImage } = await import('../src/features/chat/chat-direct-images.ts')

async function attach(chat, content, extra) {
  const data = new Blob([content], { type: 'image/png' })
  const image = { id: crypto.randomUUID(), mime: data.type, width: 1, height: 1, data }
  const draft = await saveAttachmentDraft({ ...await readAttachmentDraft(chat.bookId, chat.id),
    items: [{ mode: 'discuss', pinned: false, source: image }] })
  return chats.createChatMessage(chat, 'user', content, extra, { draft, selection: prepareAttachments(draft, false) })
}

test('quota failure copying the second attachment rolls back the fork and its local originals', async t => {
  const { book: owner } = await book(t)
  const chat = await chats.createChat(owner.id)
  await attach(chat, 'First')
  const last = await attach(chat, 'Second')
  const meta = db.table('meta')
  const initialKeys = await meta.toCollection().primaryKeys()
  let writes = 0
  const failSecond = (_key, value) => {
    if (value.selection && ++writes === 2) throw new DOMException('No space', 'QuotaExceededError')
  }
  meta.hook('creating', failSecond)
  try {
    await assert.rejects(chats.forkChat(chat, last.order))
  } finally {
    meta.hook('creating').unsubscribe(failSecond)
  }
  assert.equal(writes, 2)
  assert.deepEqual((await chats.listChats(owner.id)).map(c => c.id), [chat.id])
  assert.equal((await p.listEntitiesByBook(owner.id, 'chatMessage')).length, 2)
  assert.deepEqual(await meta.toCollection().primaryKeys(), initialKeys)
  assert.equal((await readSentAttachments(owner.id, chat.id, last.id)).sources.length, 1)
})

test('fork uses only the selected branch, copying mentions and local image bytes under the new owner', async t => {
  const { book: owner } = await book(t)
  const chat = await chats.createChat(owner.id)
  const note = await p.createNote(owner.id, 'Harbor')
  const mentions = [{ entityId: note.id, from: 0, to: 7, label: '@Harbor' }]
  const user = await attach(chat, '@Harbor at dawn', { mentions })
  const first = await chats.createChatMessage(chat, 'assistant', 'A dock')
  const later = await attach(chat, 'Not in fork')
  const alternative = chats.prepareChatMessage(chat, 'assistant', 'A jetty')
  await commitRegeneration(chat, [user, first, later], first.id, [alternative])
  await assert.rejects(chats.forkChat(chat, later.order), /active branch/)
  await switchReplyVersion(chat, alternative.id, first.id)
  const fork = await chats.forkChat(chat, first.order)
  assert.deepEqual(fork.promptComposition, chat.promptComposition)
  assert.notEqual(fork.promptComposition, chat.promptComposition)
  const rows = await chats.listChatMessages(owner.id, fork.id)
  assert.deepEqual(rows.map(m => m.content), ['@Harbor at dawn', 'A dock'])
  assert.deepEqual(rows[0].mentions, mentions)
  assert.equal(rows[1].versionSetId, undefined)
  assert.equal(fork.lastMessagePreview, 'A dock')
  assert.notEqual(rows[0].id, user.id)
  await chats.deleteChat(chat.id)
  const sent = await readSentAttachments(owner.id, fork.id, rows[0].id)
  assert.equal(await sent.sources[0].data.text(), user.content)
  await assert.rejects(readSentAttachments(owner.id, chat.id, rows[0].id))
  await chats.deleteChat(fork.id)
  assert.equal(await db.table('meta').get(attachmentKey(rows[0].id)), undefined)
})

test('fork cannot copy foreign attachments or recreate a deleted source chat', async t => {
  const { book: owner } = await book(t)
  const chat = await chats.createChat(owner.id)
  const other = await chats.createChat(owner.id)
  const user = await attach(chat, 'Coast')
  await db.table('meta').update(attachmentKey(user.id), { chatId: other.id })
  await assert.rejects(chats.forkChat(chat, user.order), /attachments/)
  await chats.deleteChat(chat.id)
  await assert.rejects(chats.forkChat(chat, -1), /original conversation/)
  assert.deepEqual((await chats.listChats(owner.id)).map(c => c.id), [other.id])
})

test('kept direct images reference only fork IDs, and a missing paid job cannot be replayed', async t => {
  const { book: owner } = await book(t)
  const chat = await chats.createChat(owner.id)
  const user = await chats.createChatMessage(chat, 'user', 'Generate a picture of the harbor')
  const answer = await chats.createChatMessage(chat, 'assistant', '')
  const claim = { jobId: crypto.randomUUID(), messageId: answer.id, callId: 'original' }
  await db.table('entities').update(user.id, { directImageClaim: claim })
  await db.table('entities').update(answer.id, { directImageRequest: claim })
  const assetId = crypto.randomUUID()
  await db.table('galleryImages').add({ id: assetId, bookId: owner.id, kept: true })
  t.after(() => db.table('galleryImages').delete(assetId))
  const jobs = db.table('imageJobs')
  const original = { id: claim.jobId, bookId: owner.id, chatId: chat.id, messageId: answer.id, directUserMessageId: user.id,
    status: 'completed', decision: 'kept', assetId, submissionId: 'direct-' + user.id }
  await jobs.bulkAdd([original, { ...original, status: 'queued', id: crypto.randomUUID() }])
  const fork = await chats.forkChat(chat, answer.order)
  const [prompt, reply] = await chats.listChatMessages(owner.id, fork.id)
  const copied = await jobs.where('chatId').equals(fork.id).toArray()
  assert.equal(copied.length, 1)
  assert.notEqual(copied[0].id, claim.jobId)
  assert.equal(copied[0].assetId, assetId)
  assert.equal(copied[0].directUserMessageId, prompt.id)
  assert.equal(copied[0].messageId, reply.id)
  assert.equal(copied[0].submissionId, undefined)
  assert.deepEqual(prompt.directImageClaim, { jobId: copied[0].id, messageId: reply.id, callId: claim.callId })
  assert.deepEqual(reply.directImageRequest, prompt.directImageClaim)

  const beforeReply = await chats.forkChat(chat, user.order)
  const [spent] = await chats.listChatMessages(owner.id, beforeReply.id)
  assert.ok(spent.directImageClaim)
  assert.equal(spent.directImageClaim.jobId, '')
  assert.equal(spent.directImageClaim.messageId, '')
  const reused = await queueRequestedImage({ chat: beforeReply, userMessageId: spent.id, userText: spent.content,
    prompt: 'The harbor', callId: 'retry', responseId: 'response', roundNumber: 1, mediaSettings: {} })
  assert.equal(reused.reused, true)
  assert.equal(await jobs.where('chatId').equals(beforeReply.id).count(), 0)
})
