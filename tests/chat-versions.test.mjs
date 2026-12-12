import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { persistenceTestEnvironment } from './persistence-test-fixture.mjs'

const { book, db, p } = await persistenceTestEnvironment()
const chats = await import('../src/features/chat/chat-service.ts')
const { activateNoteReply, commitRegeneration, listReplyVersions, switchReplyVersion } = await import('../src/features/chat/chat-versions.ts')
const { answerPassageLinks } = await import('../src/features/chat/chat-passage-links.ts')
const { chatHistorySignature } = await import('../src/features/chat/chat-history-guard.ts')
const { activeMemory, createMemory } = await import('../src/features/chat/chat-memory.ts')

async function fixture(t) {
  const { book: owner, scene } = await book(t)
  const chat = await chats.createChat(owner.id, 'The coast')
  const history = () => chats.listChatMessages(owner.id, chat.id)
  const add = (role, text, extra) => chats.createChatMessage(chat, role, text, extra)
  const prompt = await add('user', 'Where is the key?')
  const reply = (content, extra = {}) => ({
    id: crypto.randomUUID(), type: 'chatMessage', bookId: chat.bookId, parentId: chat.id,
    order: 0, role: 'assistant', content, responseId: crypto.randomUUID(), roundNumber: 1,
    generationModel: 'model/new', status: 'complete', createdAt: Date.now(), updatedAt: Date.now(), ...extra,
  })
  return { chat, scene, history, add, prompt, reply }
}

test('nested alternatives retain independently extended conversations and selected descendants', async t => {
  const { chat, history, add, prompt, reply } = await fixture(t)
  const a = await add('assistant', 'In the boathouse.')
  const q = await add('user', 'Where inside?')
  const b = await add('assistant', 'Under the bench.')
  const b2 = reply('Beside the boat.')
  await commitRegeneration(chat, await history(), b.id, [b2])
  const later = await add('user', 'Describe the boat.')
  const a2 = reply('In the lighthouse.')
  await commitRegeneration(chat, await history(), a.id, [a2])
  const other = await add('user', 'Who lives there?')
  const ids = async () => (await history()).map(m => m.id)
  assert.deepEqual(await ids(), [prompt.id, a2.id, other.id])
  await switchReplyVersion(chat, a2.id, a.id)
  assert.deepEqual(await ids(), [prompt.id, a.id, q.id, b2.id, later.id])
  assert.equal((await chats.getChat(chat.id)).lastMessagePreview, later.content)
  await switchReplyVersion(chat, b2.id, b.id)
  assert.deepEqual(await ids(), [prompt.id, a.id, q.id, b.id])
  await switchReplyVersion(chat, a.id, a2.id)
  assert.deepEqual(await ids(), [prompt.id, a2.id, other.id])
  await chats.deleteMessageAndFollowing(chat.bookId, chat.id, other.order)
  await switchReplyVersion(chat, a2.id, a.id)
  await switchReplyVersion(chat, b.id, b2.id)
  assert.deepEqual(await ids(), [prompt.id, a.id, q.id, b2.id, later.id])
  await chats.deleteMessageAndFollowing(chat.bookId, chat.id, a.order)
  assert.deepEqual(await ids(), [prompt.id])
  assert.equal((await listReplyVersions(chat)).length, 0)
  for (const id of [a.id, a2.id, q.id, b.id, b2.id, later.id, other.id]) assert.ok(!await p.getEntity(id))
})

test('switching a multi-round reply restores its citations, tool state and original image job without copies', async t => {
  const { chat, scene, history, add, reply } = await fixture(t)
  const responseId = crypto.randomUUID()
  const citation = { bookId: chat.bookId, sceneId: scene.id, sceneTitle: 'The pier', href: 'arc-passage:p1', from: 0, to: 5, quote: 'Brass' }
  const lookup = { callId: 'find-key', name: 'search_passages', arguments: '{}', ok: true, result: JSON.stringify({ ok: true, results: [citation] }) }
  const first = await add('assistant', '', { responseId, roundNumber: 1, toolExecutions: [lookup] })
  const image = { id: 'key', status: 'accepted', modelAlias: 'drawing', size: 'square', prompt: 'The key', createdAt: Date.now() }
  const last = await add('assistant', 'See [the pier](arc-passage:p1).', { responseId, roundNumber: 2, imageGenerations: [image] })
  const job = { id: crypto.randomUUID(), chatId: chat.id, bookId: chat.bookId, messageId: last.id, proposalId: image.id, status: 'completed', createdAt: Date.now() }
  await db.table('imageJobs').add(job)
  const alternative = reply('Try the attic.')
  await commitRegeneration(chat, await history(), first.id, [alternative])
  const versions = (await listReplyVersions(chat)).filter(option => option.setId === first.id)
  assert.deepEqual(versions.map(v => v.id), [first.id, alternative.id])
  assert.equal(versions[1].model, alternative.generationModel)
  assert.equal(versions[1].createdAt, alternative.createdAt)
  assert.ok(versions[1].preview.includes('attic'))
  assert.equal(answerPassageLinks(await history(), chat.bookId).size, 0)
  await switchReplyVersion(chat, alternative.id, first.id)
  const original = await history()
  assert.equal(answerPassageLinks(original, chat.bookId).get(citation.href)?.quote, citation.quote)
  assert.deepEqual(original[1].toolExecutions, [lookup])
  assert.deepEqual(original[2].imageGenerations, [image])
  await switchReplyVersion(chat, first.id, alternative.id)
  assert.equal((await history()).at(-1).id, alternative.id)
  assert.deepEqual((await db.table('imageJobs').toArray()).filter(item => item.chatId === chat.id), [job])
})

test('stale or foreign inputs leave the active conversation and unrelated chats intact', async t => {
  const { chat, history, add, reply } = await fixture(t)
  const first = await add('assistant', 'In the lock.')
  const stale = await history()
  const followup = await add('user', 'Which lock?')
  const candidate = reply('In the door.')
  await assert.rejects(commitRegeneration(chat, stale, first.id, [candidate]))
  assert.ok(!await p.getEntity(candidate.id))
  const fresh = await history()
  assert.equal(fresh.at(-1).id, followup.id)
  await assert.rejects(commitRegeneration(chat, fresh, first.id, [reply('Partial', { status: 'failed' })]))
  const collision = reply('Never overwrite', { id: first.id, responseId: candidate.responseId, roundNumber: 2 })
  await assert.rejects(commitRegeneration(chat, fresh, first.id, [candidate, collision]))
  assert.deepEqual((await history()).map(item => item.content), fresh.map(item => item.content))
  assert.ok(!await p.getEntity(candidate.id))
  assert.equal((await listReplyVersions(chat)).length, 0)
  const other = await chats.createChat(chat.bookId)
  const foreign = await chats.createChatMessage(other, 'assistant', 'Other answer')
  await commitRegeneration(chat, await history(), first.id, [candidate])
  await assert.rejects(switchReplyVersion(chat, candidate.id, foreign.id))
  assert.equal((await history()).at(-1).id, candidate.id)
  assert.equal((await listReplyVersions(other)).length, 0)
  assert.deepEqual((await chats.listChatMessages(chat.bookId, other.id)).map(m => m.id), [foreign.id])
})

test('branch-specific memory and continuation signatures follow the selected conversation', async t => {
  const { chat, history, prompt, add, reply } = await fixture(t)
  const first = await add('assistant', 'In the attic.')
  await add('user', 'Why?')
  const saved = await chats.saveChatMemory(chat, createMemory(await history(), 2, 'The attic holds the key.'))
  const limited = reply('In the dock.', { status: 'limited', continuation: {
    baseHistoryIds: [prompt.id], historySignature: '', runtimeParts: [], maxRounds: 1, reason: 'round-limit',
  } })
  await commitRegeneration(saved, await history(), first.id, [limited])
  const branch = await history()
  const selected = await chats.getChat(chat.id)
  assert.equal(activeMemory(branch, selected.chatMemory), undefined)
  assert.equal(branch.at(-1).continuation.historySignature, chatHistorySignature(branch))
  await switchReplyVersion(selected, limited.id, first.id)
  const restored = await chats.getChat(chat.id)
  assert.equal(activeMemory(await history(), restored.chatMemory)?.text, saved.chatMemory.text)
})

test('opening a reply Note restores a follow-up inside two parked branches without losing alternatives', async t => {
  const { chat, history, add, reply } = await fixture(t)
  const outer = await add('assistant', 'A lighthouse.')
  await add('user', 'What is inside?')
  const inner = await add('assistant', 'A lantern.')
  await add('user', 'What color?')
  const target = await add('assistant', 'Deep red.')
  const note = await p.createReplyNote(chat.bookId, chat.id, target.id, 'Color', target.content)
  const original = (await history()).map(item => item.id)
  const lamp = reply('A torch.')
  await commitRegeneration(chat, await history(), inner.id, [lamp])
  const tower = reply('A tower.')
  await commitRegeneration(chat, await history(), outer.id, [tower])
  const other = await add('user', 'Where is the tower?')
  const signal = new AbortController().signal
  const stopInnerSwap = (_changes, id) => {
    if (id === target.id) throw new Error('Second branch write failed')
  }
  const table = db.table('entities')
  table.hook('updating', stopInnerSwap)
  try {
    await assert.rejects(activateNoteReply(note, signal))
  } finally {
    table.hook('updating').unsubscribe(stopInnerSwap)
  }
  assert.equal((await history()).at(-1).id, other.id, 'The outer branch was rolled back')
  await activateNoteReply(note, signal)
  assert.deepEqual((await history()).map(item => item.id), original)
  await switchReplyVersion(chat, inner.id, lamp.id)
  assert.equal((await history()).at(-1).id, lamp.id)
  await switchReplyVersion(chat, outer.id, tower.id)
  assert.equal((await history()).at(-1).id, other.id)
})

test('stale, deleted and wrong-owner Notes cannot change the active conversation', async t => {
  const { chat, history, add, reply } = await fixture(t)
  const target = await add('assistant', 'The river.')
  const note = await p.createReplyNote(chat.bookId, chat.id, target.id, 'River', target.content)
  const alternative = reply('The ocean.')
  await commitRegeneration(chat, await history(), target.id, [alternative])
  const signal = new AbortController().signal
  const other = await chats.createChat(chat.bookId)
  await assert.rejects(activateNoteReply(note, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(activateNoteReply({ ...note, bookId: 'another book' }, signal), /no longer available/)
  await assert.rejects(activateNoteReply({ ...note, sourceChat: { ...note.sourceChat, chatId: other.id } }, signal), /no longer available/)
  await p.deleteEntityTree(note.id)
  await assert.rejects(activateNoteReply(note, signal), /no longer available/)
  assert.equal((await history()).at(-1).id, alternative.id)
  const saved = await p.createReplyNote(chat.bookId, chat.id, target.id, 'River', target.content)
  await p.deleteEntityTree(target.id)
  await assert.rejects(activateNoteReply(saved, signal), /no longer available/)
  assert.equal((await history()).at(-1).id, alternative.id)
  assert.equal((await p.getEntity(saved.id)).content, target.content)
})

test('malformed parked cycles cannot move the active branch', async t => {
  const { chat, history, add, reply } = await fixture(t)
  const target = await add('assistant', 'Stone.')
  const note = await p.createReplyNote(chat.bookId, chat.id, target.id, 'Stone', target.content)
  const alternative = reply('Glass.')
  await commitRegeneration(chat, await history(), target.id, [alternative])
  await db.table('entities').update(alternative.id, { parkedUnder: target.id })
  const before = (await history()).map(item => item.id)
  await assert.rejects(activateNoteReply(note, new AbortController().signal), /no longer available/)
  assert.deepEqual((await history()).map(item => item.id), before)
})
