import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'

globalThis.window = new EventTarget()
const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
}
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
const p = await import('../src/data/persistence.ts')
after(async () => (await p.database()).close())
const { initialAiSettings } = await import('../src/shared/ai/ai-settings.ts')
const { createChat, getChat } = await import('../src/features/chat/chat-service.ts')
const { createCharacterChat, captureCharacterFrame, executeCharacterRead } = await import('../src/features/chat/character-chat.ts')
const { createWorld, createBookInWorld, setWorldEntryHidden } = await import('../src/features/worlds/world-service.ts')
const { saveCodexCheckpoints } = await import('../src/features/codex/codex-timeline-service.ts')
const { tokenEstimate, buildContextValues } = await import('../src/shared/context/context-service.ts')
const { listMentionSources, resolveMentionSources, rememberMention } = await import('../src/features/chat/mention-sources.ts')

test('picker ranks recent IDs within their owner, projects prose and resolves distinct IDs in mention order', async () => {
  const { book, chapter, scene } = await p.createBook(initialAiSettings)
  const chat = await createChat(book.id)
  const note = await p.createNote(book.id, 'Mara')
  const lore = await p.createCodexEntry(book.id, 'Mara')
  await p.saveDocumentContent(scene.id, 'Chapter text<!-- PRIVATE -->![SECRET](hidden.jpg)')
  await p.saveDocumentContent(note.id, 'Ordinary note')
  await p.saveDocumentContent(lore.id, 'Codex text')
  const table = (await p.database()).table('entities')
  await table.update(scene.id, { updatedAt: 1 })
  await table.update(note.id, { updatedAt: 2 })
  await table.update(lore.id, { updatedAt: 3 })
  rememberMention('another-owner', scene.id)
  assert.deepEqual((await listMentionSources(chat)).map(item => item.entityId), [lore.id, note.id, scene.id])
  rememberMention(book.id, note.id)
  rememberMention(book.id, scene.id)
  const sources = await listMentionSources(chat)
  assert.deepEqual(sources.map(item => item.kind), ['scene', 'note', 'codexEntry'])
  assert.ok(sources[0].title.includes(chapter.title) && sources[0].title.includes(scene.title))
  assert.equal(sources[0].content, 'Chapter text')
  assert.equal(sources[0].tokens, tokenEstimate('Chapter text'))
  await p.saveDocumentContent(note.id, 'New text')
  const resolved = await resolveMentionSources(chat, [note.id, lore.id, note.id])
  assert.deepEqual(resolved.map(item => item.content), ['New text', 'Codex text'])
  assert.deepEqual((await getChat(chat.id)).contextProfile, chat.contextProfile)
  await table.update(lore.id, { archivedAt: Date.now() })
  await table.delete(note.id)
  await assert.rejects(resolveMentionSources(chat, [scene.id, lore.id]), /no longer available/)
  await assert.rejects(resolveMentionSources(chat, [note.id]), /no longer available/)
})

test('World chats exclude Books, and linked Books lose access to hidden World entries even after preview', async () => {
  const world = await createWorld()
  const { book, scene } = await createBookInWorld(world.id, initialAiSettings)
  const worldChat = await createChat(world.id)
  const bookChat = await createChat(book.id)
  const lore = await p.createCodexEntry(world.id, 'Shared lore')
  const note = await p.createNote(world.id, 'World only')
  assert.deepEqual((await listMentionSources(worldChat)).map(item => item.kind).sort(), ['codexEntry', 'note'])
  await assert.rejects(resolveMentionSources(worldChat, [scene.id]), /no longer available/)
  await assert.rejects(resolveMentionSources(bookChat, [note.id]), /no longer available/)
  assert.equal((await resolveMentionSources(bookChat, [lore.id])).length, 1)
  await setWorldEntryHidden(book.id, lore.id, true)
  await assert.rejects(resolveMentionSources(bookChat, [lore.id]), /no longer available/)
  assert.equal((await resolveMentionSources(worldChat, [lore.id])).length, 1)
})

test('author chat uses the current checkpoint for preview and the captured timeline for sending', async () => {
  const { book, scene, chapter } = await p.createBook(initialAiSettings)
  const chat = await createChat(book.id)
  chat.contextProfile.loreAtCurrentScene = true
  const later = await p.createStructuralEntity('scene', book.id, chapter.id, 'Later')
  const lore = await p.createCodexEntry(book.id, 'Mara')
  await p.saveDocumentContent(lore.id, 'Baseline')
  await saveCodexCheckpoints(book.id, lore.id, [], [scene, later].map((item, index) => ({
    id: 'point-' + index, label: item.title, sceneId: item.id, anchorBookId: book.id,
    content: index ? 'Future' : 'At cutoff<!-- SECRET -->', revision: 1,
  })))
  assert.equal((await listMentionSources(chat, scene.id)).find(item => item.entityId === lore.id).content, 'At cutoff')
  const context = await buildContextValues({ type: 'chat', bookId: book.id, currentSceneId: scene.id, profile: chat.contextProfile })
  const resolved = await resolveMentionSources(chat, [lore.id, later.id], scene.id, undefined, context)
  assert.equal(resolved[0].content, 'At cutoff')
  assert.equal(resolved[1].entityId, later.id)
  assert.equal((await resolveMentionSources(chat, [lore.id], null))[0].content, 'Baseline')
})

test('character mentions use only the captured boundary, including opaque IDs and safe labels', async () => {
  const { book, chapter, scene } = await p.createBook(initialAiSettings)
  await p.saveDocumentContent(scene.id, 'Allowed prose. SECRET suffix')
  await (await p.database()).table('entities').update(scene.id, { title: 'SECRET title' })
  const later = await p.createStructuralEntity('scene', book.id, chapter.id, 'SECRET future')
  const participant = await p.createCodexEntry(book.id, 'SECRET full name')
  const note = await p.createNote(book.id, 'SECRET note')
  const cutoff = { bookId: book.id, sceneId: scene.id, position: 14 }
  const chat = await createCharacterChat(book.id, [{ entryId: participant.id, label: 'Mara' }], cutoff)
  const frame = await captureCharacterFrame(chat, [])
  const sources = await listMentionSources(chat)
  assert.doesNotMatch(JSON.stringify(sources), /SECRET/)
  const [excerpt, person] = await resolveMentionSources(chat, [scene.id, participant.id], scene.id, frame)
  assert.equal(excerpt.content, 'Allowed prose.')
  assert.equal(person.title, 'Mara')
  assert.match(excerpt.sourceId, /^source-[0-9a-f]{24}$/)
  await assert.rejects(resolveMentionSources(chat, [later.id], scene.id, frame), /no longer available/)
  await assert.rejects(resolveMentionSources(chat, [note.id], scene.id, frame), /no longer available/)
})

test('character cutoffs inside images and private blocks expose only prose before the caret', async () => {
  const { book, scene } = await p.createBook(initialAiSettings)
  const participant = await p.createCodexEntry(book.id, 'Mara')
  const source = 'North 🌊![PRIVATE map](https://example.invalid/map.png) South<!--arc:block {"id":"x","type":"beat","text":"PRIVATE"}--> East FUTURE'
  await p.saveDocumentContent(scene.id, source)
  for (const [position, expected] of [
    [source.indexOf(' map'), 'North 🌊'],
    [source.indexOf('.png'), 'North 🌊'],
    [source.indexOf('<!--') + 2, 'North 🌊 South'],
    [source.indexOf(' FUTURE'), 'North 🌊 South East'],
  ]) {
    const chat = await createCharacterChat(book.id, [{ entryId: participant.id, label: 'Mara' }], { bookId: book.id, sceneId: scene.id, position })
    const frame = await captureCharacterFrame(chat, [])
    assert.equal(frame.context.currentSceneText, expected)
    const [mention] = await resolveMentionSources(chat, [scene.id], scene.id, frame)
    assert.equal(mention.content, expected)
    const result = executeCharacterRead(frame, { function: { name: 'read_story_context', arguments: JSON.stringify({ source_id: mention.sourceId }) } })
    assert.equal(JSON.parse(result).source.content, expected)
  }
})

test('character cutoffs hide image definitions referenced after the caret', async () => {
  const { book, scene } = await p.createBook(initialAiSettings)
  const participant = await p.createCodexEntry(book.id, 'Mara')
  const source = '[map]: https://example.invalid/PRIVATE.png\n\nNorth FUTURE ![secret][map]'
  await p.saveDocumentContent(scene.id, source)
  const chat = await createCharacterChat(book.id, [{ entryId: participant.id, label: 'Mara' }], {
    bookId: book.id, sceneId: scene.id, position: source.indexOf(' FUTURE'),
  })
  const mentions = await listMentionSources(chat)
  assert.equal(mentions.find(item => item.entityId === scene.id).content.trim(), 'North')
})
