import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'

const { persistenceTestEnvironment } = await import('./persistence-test-fixture.mjs')
const { p, book } = await persistenceTestEnvironment()
const chats = await import('../src/features/chat/chat-service.ts')

async function fixture(t) {
  const f = await book(t)
  const note = await p.createNote(f.book.id, 'Selected note')
  const entry = await p.createCodexEntry(f.book.id, 'Selected entry', 'Character')
  const previous = await chats.createChat(f.book.id, 'Plot decisions')
  const profile = {
    includeLastScene: false,
    includePreviousSceneWhenEmpty: false,
    loreAtCurrentScene: true,
    structuralIds: [f.chapter.id],
    noteIds: [note.id],
    codexEntryIds: [entry.id],
    summaryRange: 'before',
  }
  await chats.saveChatContextProfile(previous.id, profile)
  return { ...f, previous, profile }
}

test('new chats inherit the previous chat context without changing scenes or linking later edits', async t => {
  const f = await fixture(t)
  const sceneBefore = await p.getGenerationContextProfile(f.book.id, 'scene')
  const next = await chats.createChat(f.book.id)
  assert.deepEqual(next.contextProfile, f.profile)
  assert.deepEqual((await chats.getChat(next.id)).contextProfile, f.profile, 'The copied selection is persisted')
  await chats.saveChatContextProfile(next.id, { ...next.contextProfile, noteIds: [] })
  assert.deepEqual((await chats.getChat(f.previous.id)).contextProfile, f.profile)
  assert.deepEqual(await p.getGenerationContextProfile(f.book.id, 'scene'), sceneBefore)
})

test('the active chat is the inheritance source even when another chat was updated more recently', async t => {
  const f = await fixture(t)
  const other = await chats.createChat(f.book.id, 'Character notes')
  await chats.saveChatContextProfile(other.id, { ...f.profile, noteIds: [], codexEntryIds: [] })
  await p.putEntity({ ...await chats.getChat(other.id), updatedAt: Date.now() + 1000 })
  const { chat: next, contextSourceTitle } = await chats.createChatWithContextSource(f.book.id, 'New chat', 'chat', { contextSourceChatId: f.previous.id })
  assert.deepEqual(next.contextProfile, f.profile)
  assert.equal(contextSourceTitle, 'Plot decisions')
  const fallback = await chats.createChatWithContextSource(f.book.id, 'New chat', 'chat', { contextSourceChatId: 'missing-chat' })
  assert.equal(fallback.contextSourceTitle, 'Character notes')
})

test('explicitly cleared context stays cleared in new chats', async t => {
  const f = await fixture(t)
  const cleared = { includeLastScene: false, includePreviousSceneWhenEmpty: false, structuralIds: [], noteIds: [], codexEntryIds: [], summaryRange: 'none' }
  await chats.saveChatContextProfile(f.previous.id, cleared)
  assert.deepEqual((await chats.createChat(f.book.id)).contextProfile, cleared)
})

test('the first chat uses chat defaults and never inherits another book or scene selections', async t => {
  const f = await fixture(t)
  const other = await book(t)
  const note = await p.createNote(other.book.id, 'Default note')
  const settings = await p.getBookContextSettings(other.book.id)
  settings.profiles.chat.noteIds = [note.id]
  settings.profiles.scene.structuralIds = [other.chapter.id]
  await p.saveBookContextSettings(other.book.id, settings)
  const { chat: first, contextSourceTitle } = await chats.createChatWithContextSource(other.book.id, 'New chat', 'chat', { contextSourceChatId: f.previous.id })
  assert.equal(contextSourceTitle, undefined)
  assert.deepEqual(first.contextProfile.noteIds, [note.id])
  assert.deepEqual(first.contextProfile.structuralIds, [])
  assert.deepEqual(first.contextProfile.codexEntryIds, [])
})

test('ordinary chats skip character chats when choosing a previous context', async t => {
  const f = await fixture(t)
  const character = await chats.createChat(f.book.id)
  // Only the character marker affects source eligibility; this chat is never generated.
  await p.putEntity({ ...character, character: { participants: [], cutoff: { bookId: f.book.id, sceneId: f.scene.id, position: 0 } }, contextProfile: { ...character.contextProfile, noteIds: [] }, updatedAt: Date.now() + 1000 })
  assert.deepEqual((await chats.createChat(f.book.id)).contextProfile, f.profile)
})
