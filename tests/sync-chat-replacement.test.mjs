import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, p } = await persistenceTestEnvironment()
const { createChat, createChatMessage } = await import('../src/features/chat/chat-service.ts')
const { draftKey, readDraft, writeDraft, clearDraft } = await import('../src/features/chat/chat-drafts.ts')
const { startRecovery } = await import('../src/features/chat/chat-recovery.ts')
const { saveAttachmentDraft, readAttachmentDraft, readSentAttachments } = await import('../src/features/images/chat-attachments.ts')
const { saveSyncConnection, getBookSyncState, replaceConnectedBookArchive } = await import('../src/features/sync/sync-persistence.ts')
const { createWorld } = await import('../src/features/worlds/world-service.ts')
const worldArchive = await import('../src/data/world-archive.ts')

function localDrafts(t) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor)
    else delete globalThis.window
  })
  globalThis.window = Object.assign(new EventTarget(), { localStorage })
}

async function connection(t) {
  const { book: { id: bookId } } = await book(t)
  const state = { bookId, status: 'synced', remoteETag: 'before', localContentHash: 'first', updatedAt: 1 }
  await saveSyncConnection({ bookId, remoteBookId: bookId, endpoint: 'https://sync.example.test', createdAt: 1, updatedAt: 1 }, state)
  return { bookId, replace: data => replaceConnectedBookArchive(bookId, data, { ...state, remoteETag: 'after', updatedAt: 2 }) }
}

test('a remote Book deletion of one Chat preserves local drafts and recovery without blocking unrelated drafts', async t => {
  localDrafts(t)
  const { bookId, replace } = await connection(t)
  const removed = await createChat(bookId)
  const survivor = await createChat(bookId)
  const key = draftKey(bookId, removed.id)
  const keptKey = draftKey(bookId, survivor.id)
  t.after(() => { clearDraft(key); clearDraft(keptKey) })
  const data = await p.readBookArchive(bookId)
  data.entities = data.entities.filter(row => row.id !== removed.id)
  writeDraft(key, 'Unsent question', null)
  writeDraft(keptKey, 'Other question', null)
  await assert.rejects(replace(data), /local draft/)
  assert.equal((await p.getEntity(removed.id))?.type, 'chat')
  assert.equal((await getBookSyncState(bookId)).remoteETag, 'before')
  assert.equal(readDraft(key)?.text, 'Unsent question')
  clearDraft(key)
  const recovery = startRecovery(removed, [], 'turn', 1)
  t.after(recovery.finish)
  recovery.update('Partial reply', '')
  await assert.rejects(replace(data), /unfinished reply/)
  recovery.finish()
  assert.equal(await replace(data), 'replaced')
  assert.equal(await p.getEntity(removed.id), undefined)
  assert.equal(readDraft(keptKey)?.text, 'Other question')
})

test('sync protects unsent image drafts and originals of deleted messages while allowing the same attachment on a surviving turn', async t => {
  const { bookId, replace } = await connection(t)
  const chat = await createChat(bookId)
  const source = { id: 'local', data: new Blob(['image']), mime: 'image/png', width: 1, height: 1 }
  const draft = await saveAttachmentDraft({ bookId, chatId: chat.id, revision: '', items: [{ mode: 'discuss', pinned: false, source }] })
  const empty = await p.readBookArchive(bookId)
  await assert.rejects(replace({ ...empty, entities: empty.entities.filter(row => row.id !== chat.id) }), /attachments/)
  assert.equal((await readAttachmentDraft(bookId, chat.id)).revision, draft.revision)
  const message = await createChatMessage(chat, 'user', 'What is this?', {}, { draft, selection: { mode: 'discuss', sources: [source] } })
  await assert.rejects(replace(empty), /attachments/)
  assert.equal((await p.getEntity(message.id))?.hasChatAttachments, true)
  assert.equal(await replace(await p.readBookArchive(bookId)), 'replaced')
  const original = await readSentAttachments(bookId, chat.id, message.id)
  assert.equal(await original.sources[0].data.text(), 'image')
})

test('World conflict resolution retains the local version when a draft appears after conflict capture', async t => {
  localDrafts(t)
  const world = await createWorld('Local')
  const chat = await createChat(world.id)
  const data = await worldArchive.readWorldArchive(world.id)
  data.entities = data.entities.filter(row => row.id !== chat.id)
  const conflict = await worldArchive.importWorldArchiveBlob(worldArchive.encodeWorldArchive(data))
  assert.equal(conflict.kind, 'conflict')
  const key = draftKey(world.id, chat.id)
  t.after(() => clearDraft(key))
  writeDraft(key, 'Unsent in World', null)
  await assert.rejects(worldArchive.resolveWorldArchiveConflict(conflict.conflictId, 'incoming'), /local draft/)
  assert.equal((await p.getEntity(chat.id))?.worldId, world.id)
  assert.equal(readDraft(key)?.text, 'Unsent in World')
  assert.equal((await worldArchive.getWorldArchiveConflict(conflict.conflictId)).resolution, undefined)
  clearDraft(key)
  assert.equal((await worldArchive.resolveWorldArchiveConflict(conflict.conflictId, 'incoming')).kind, 'imported')
  assert.equal(await p.getEntity(chat.id), undefined)
})

test('an unrelated cloud edit preserves private image proposal sources locally without transferring them to a changed draft', async t => {
  const { saveImageProposalDraft } = await import('../src/features/images/image-store.ts')
  const { encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
  const { bookId, replace } = await connection(t)
  const chat = await createChat(bookId)
  const proposal = { id: 'draw', prompt: 'A pier', modelAlias: 'test', size: 'square', task: 'image-to-image', status: 'proposed', createdAt: 1 }
  const message = await createChatMessage(chat, 'assistant', 'A pier', { imageGenerations: [proposal] })
  const source = { id: 'local-original', data: new Blob(['private pixels']), mime: 'image/png', width: 1, height: 1 }
  await saveImageProposalDraft({ bookId, chatId: chat.id, messageId: message.id, proposalId: proposal.id },
    { prompt: proposal.prompt, alias: proposal.modelAlias, size: proposal.size, task: proposal.task, sources: [source] })

  const portable = await decodeBookArchive(encodeBookArchive(await p.readBookArchive(bookId)))
  const remoteDraft = portable.entities.find(row => row.id === message.id).imageGenerations[0].draft
  const remoteScene = portable.entities.find(row => row.type === 'scene')
  remoteScene.content = 'Changed elsewhere'
  assert.equal(remoteDraft.sources.length, 0)
  assert.equal(await replace(portable), 'replaced')
  assert.equal((await p.getEntity(remoteScene.id)).content, remoteScene.content)
  assert.equal(remoteDraft.sources.length, 0)
  const pixels = async () => (await p.getEntity(message.id)).imageGenerations[0].draft.sources[0].data.text()
  assert.equal(await pixels(), 'private pixels')
  remoteDraft.prompt = 'Different instructions'
  await assert.rejects(replace(portable), /image draft/)
  assert.equal(await pixels(), 'private pixels')
  assert.equal((await p.getEntity(message.id)).imageGenerations[0].draft.prompt, proposal.prompt)
  assert.equal(remoteDraft.sources.length, 0)
})
