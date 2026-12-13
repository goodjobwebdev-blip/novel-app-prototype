import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) }
globalThis.window = new EventTarget()
window.localStorage = localStorage
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const url = new URL(specifier + '.ts', context.parentURL)
    if (existsSync(fileURLToPath(url))) return next(url.href, context)
  }
  return next(specifier, context)
} })
const p = await import('../src/data/persistence.ts')
const w = await import('../src/features/worlds/world-service.ts')
const { initialAiSettings } = await import('../src/shared/ai/ai-settings.ts')
const { articleLink, articleLinkIds } = await import('../src/features/codex/codex-article-links.ts')
const { copyBookArchive, encodeBookArchive, decodeBookArchive } = await import('../src/data/book-archive.ts')
after(async () => (await p.database()).close())

function linkedContent(id) {
  const encoded = encodeURIComponent(id).replace(/[()]/g, c => c === '(' ? '%28' : '%29')
  return {
    actual: `${articleLink(id, 'Article')}\n[Angle](<arc-codex:${encoded}> "Title")`,
    examples: `\n\n\`${articleLink(id, 'Inline example')}\`\n\n\`\`\`md\n${articleLink(id, 'Fenced example')}\n\`\`\`\n\n~~~markdown\n${articleLink(id, 'Tilde example')}\n~~~\n\n[External](https://example.com/arc-codex:${encoded})\n![Image](arc-codex:${encoded})\nPlain arc-codex:${encoded}\n`,
  }
}

test('independent Book copy remaps Markdown destinations in documents, snapshots and checkpoints, not examples or unrelated URLs', async () => {
  const book = { id: 'source-book', type: 'book', title: 'Source', createdAt: 1, updatedAt: 1 }
  const id = 'entry (encoded)/雪', { actual, examples } = linkedContent(id)
  const content = actual + examples
  const entry = { id, type: 'codexEntry', bookId: book.id, parentId: book.id, title: 'Article', category: 'Character', content, createdAt: 1, updatedAt: 1,
    checkpoints: [{ id: 'checkpoint', label: 'Checkpoint', anchorBookId: book.id, sceneId: 'scene', content, revision: 1 }] }
  const data = { entities: [book, entry], snapshots: [{ id: 'snapshot', entityId: id, entityType: 'codexEntry', content, createdAt: 1 }], dependencies: [], illustrations: [] }
  let sequence = 0
  const copied = copyBookArchive(data, () => String(++sequence)).data
  const imported = copied.entities.find(row => row.type === 'codexEntry')
  const expected = linkedContent(imported.id).actual + examples
  assert.notEqual(imported.id, id)
  assert.equal(imported.content, expected)
  assert.equal(copied.snapshots[0].content, expected)
  assert.equal(imported.checkpoints[0].content, expected)
  assert.deepEqual(articleLinkIds(imported.content), [imported.id])
  assert.equal(entry.content, content)
})

test('an imported chat citation opens its copied scene and leaves foreign or malformed targets unavailable', async () => {
  const sourceBook = { id: 'original', type: 'book', title: 'Book' }
  const chapter = { id: 'chapter', type: 'chapter', title: 'Chapter', bookId: 'original', parentId: 'original' }
  const scene = { id: 'scene', type: 'scene', title: 'Arrival', content: 'A raven waited.', bookId: 'original', parentId: 'chapter' }
  const chat = { id: 'chat', type: 'chat', title: 'Where?', bookId: 'original', parentId: 'original' }
  const citation = { href: 'arc-passage:scan:1', bookId: 'original', sceneId: 'scene', sceneTitle: 'Arrival', from: 0, to: 15, quote: 'A raven waited.' }
  const results = [
    citation,
    { ...citation, href: 'arc-passage:scan:2', bookId: 'other-book' },
    { ...citation, href: 'arc-passage:scan:3', sceneId: chapter.id },
    { ...citation, href: 'arc-passage:scan:4', sceneId: 'missing' },
    null,
  ]
  const execution = { callId: 'scan', name: 'search_passages', arguments: '{"query":"raven"}', ok: true, result: JSON.stringify({ ok: true, results }) }
  const answer = { id: 'message', type: 'chatMessage', bookId: 'original', parentId: 'chat', role: 'assistant', content: 'In [Arrival](arc-passage:scan:1).',
    toolExecutions: [execution, { ...execution, callId: 'damaged', result: 'unparseable' }] }
  const entities = [sourceBook, chapter, scene, chat, answer].map(row => ({ ...row, createdAt: 1, updatedAt: 1 }))
  const original = { entities, snapshots: [], dependencies: [], illustrations: [] }
  const copied = copyBookArchive(await decodeBookArchive(encodeBookArchive(original)))
  const restored = await decodeBookArchive(encodeBookArchive(copied.data))
  const importedAnswer = restored.entities.find(row => row.type === 'chatMessage')
  const importedScene = restored.entities.find(row => row.type === 'scene')
  const { answerPassageLinks } = await import('../src/features/chat/chat-passage-links.ts')
  const links = answerPassageLinks([importedAnswer], copied.bookId)
  assert.equal(importedAnswer.content, answer.content)
  assert.equal(links.size, 1)
  assert.deepEqual(links.get('arc-passage:scan:1'), { ...citation, bookId: copied.bookId, sceneId: importedScene.id })
  assert.equal(importedAnswer.toolExecutions[1].result, 'unparseable')
  assert.equal(JSON.parse(execution.result).results[0].sceneId, scene.id)
})

test('Book and World restores reject non-boolean inclusion and non-text relationship labels', async () => {
  const { decodeWorldArchive } = await import('../src/data/world-archive.ts')
  for (const type of ['book', 'world']) {
    const owner = { id: 'owner', type, title: 'Owner', createdAt: 1, updatedAt: 1 }
    const scope = type === 'world' ? { worldId: owner.id } : {}
    const entries = ['a', 'b'].map(id => ({ ...scope, id, type: 'codexEntry', bookId: owner.id, parentId: owner.id,
      title: id, category: 'Character', content: '', createdAt: 1, updatedAt: 1 }))
    const decode = type === 'world' ? decodeWorldArchive : decodeBookArchive
    const archive = patch => {
      const edge = { id: 'link', sourceId: 'a', targetId: 'b', bookId: owner.id, relationLabel: 'Knows', includeWithSource: false, createdAt: 1, updatedAt: 1, ...patch }
      const json = new TextEncoder().encode(JSON.stringify({
        ...scope, format: 'arc-' + type, version: 1, entities: [owner, ...entries], dependencies: [edge],
        snapshots: [], illustrations: [], galleryImages: [], imageJobs: [], bookReferences: [],
      }))
      const header = new Uint8Array(12)
      header.set(new TextEncoder().encode('ARCBK001'))
      new DataView(header.buffer).setUint32(8, json.length)
      return new Blob([header, json])
    }
    assert.equal((await decode(archive({}))).dependencies[0].includeWithSource, false)
    assert.equal((await decode(archive({ includeWithSource: true }))).dependencies[0].includeWithSource, true)
    await assert.rejects(decode(archive({ includeWithSource: 'false' })), /invalid/)
    await assert.rejects(decode(archive({ relationLabel: {} })), /invalid/)
  }
})

test('World-to-Book snapshot remaps World article destinations from local and shared documents to snapshot IDs', async () => {
  const world = await w.createWorld('Archive links World')
  const { book } = await p.createBook(initialAiSettings, 'Snapshot links Book')
  await w.setBookWorld(book.id, world.id)
  const shared = await p.createCodexEntry(world.id, 'Shared article')
  const local = await p.createCodexEntry(book.id, 'Local article')
  const { actual, examples } = linkedContent(shared.id), content = actual + examples
  await p.saveDocumentContent(shared.id, content)
  await p.saveDocumentContent(local.id, content)
  const data = await p.readBookArchive(book.id)
  const snapshot = data.entities.find(row => row.type === 'codexEntry' && row.title === shared.title)
  const expected = linkedContent(snapshot.id).actual + examples
  assert.notEqual(snapshot.id, shared.id)
  assert.equal(snapshot.content, expected)
  assert.equal(data.entities.find(row => row.id === local.id).content, expected)
  assert.equal((await p.getEntity(shared.id)).content, content)
  const decoded = await decodeBookArchive(encodeBookArchive(data))
  assert.deepEqual(articleLinkIds(decoded.entities.find(row => row.id === snapshot.id).content), [snapshot.id])
})

test('World snapshot and independent import keep exact citation ranges when Codex destinations change length', async t => {
  const { createChat, createChatMessage } = await import('../src/features/chat/chat-service.ts')
  const { answerPassageLinks } = await import('../src/features/chat/chat-passage-links.ts')
  const { locateCitedPassage } = await import('../src/features/chat/passage-location.ts')
  const world = await w.createWorld('Cited World')
  const { book, scene } = await p.createBook(initialAiSettings, 'Cited links')
  t.after(async () => {
    await p.deleteEntityTree(book.id)
    for (const row of await p.listEntitiesByBook(world.id, 'codexEntry')) await p.deleteEntityTree(row.id)
    await w.deleteWorld(world.id)
  })
  await w.setBookWorld(book.id, world.id)
  const entry = await p.createCodexEntry(world.id, 'Raven')
  const quote = 'There stood ' + articleLink(entry.id, 'Raven') + '.'
  const hidden = '<!--arc:block {"id":"b","type":"comment","text":"Author note"}-->'
  const source = [articleLink(entry.id, 'Opening link'), hidden, quote, quote].join('\r\n\r\n')
  await p.saveDocumentContent(scene.id, source)
  const chat = await createChat(book.id)
  const citation = { bookId: book.id, sceneId: scene.id, sceneTitle: scene.title, quote, from: source.lastIndexOf(quote), to: source.length, href: 'arc-passage:search:1' }
  const stale = { ...citation, from: 0, to: quote.length, href: 'arc-passage:search:2' }
  const relocated = { ...citation, quote: articleLink(entry.id, 'Opening link'), from: 1, to: 1 + articleLink(entry.id, 'Opening link').length, href: 'arc-passage:search:3' }
  const lostQuote = articleLink(entry.id, 'Raven') + ' returned.'
  const missing = { ...citation, quote: lostQuote, from: 0, to: lostQuote.length, href: 'arc-passage:search:4' }
  await createChatMessage(chat, 'assistant', '[Raven](arc-passage:search:1)', {
    toolExecutions: [{ callId: 'search', name: 'search_passages', arguments: '{}', ok: true, result: JSON.stringify({ ok: true, results: [citation, stale, relocated, missing] }) }],
  })

  const snapshot = await p.readBookArchive(book.id)
  const imported = copyBookArchive(await decodeBookArchive(encodeBookArchive(snapshot))).data
  for (const portable of [snapshot, imported]) {
    const target = portable.entities.find(row => row.type === 'scene')
    const raven = portable.entities.find(row => row.type === 'codexEntry' && row.title === 'Raven')
    const message = portable.entities.find(row => row.type === 'chatMessage')
    const citations = answerPassageLinks([message], target.bookId)
    const hit = citations.get('arc-passage:search:1')
    assert.equal(hit?.quote, 'There stood ' + articleLink(raven.id, 'Raven') + '.')
    assert.equal(hit.sceneId, target.id)
    assert.equal(hit.from, target.content.lastIndexOf(hit.quote))
    assert.equal(hit.to, target.content.length)
    const ambiguous = citations.get('arc-passage:search:2')
    assert.equal(ambiguous?.sceneId, target.id)
    assert.equal(locateCitedPassage(target.content, ambiguous), 'ambiguous')
    assert.equal(locateCitedPassage(ambiguous.quote + '\n\n' + ambiguous.quote, ambiguous), 'ambiguous')
    const opening = citations.get('arc-passage:search:3')
    assert.equal(opening?.quote, articleLink(raven.id, 'Opening link'))
    assert.equal(opening.from, 0)
    assert.equal(opening.to, opening.quote.length)
    const unavailable = citations.get('arc-passage:search:4')
    assert.equal(unavailable?.sceneId, target.id)
    assert.equal(unavailable.quote, articleLink(raven.id, 'Raven') + ' returned.')
    assert.equal(locateCitedPassage(target.content, unavailable), 'missing')
    assert.deepEqual(locateCitedPassage('Again: ' + unavailable.quote, unavailable), {
      from: 7, to: 7 + unavailable.quote.length, quote: unavailable.quote,
    })
  }
})

test('Book backup after persisted workspace navigation roundtrips without exporting local navigation settings', async () => {
  const { book } = await p.createBook(initialAiSettings, 'Opened Book')
  const entry = await p.createCodexEntry(book.id, 'Opened article')
  await p.saveOwnerWorkspaceState(book.id, { lastOpenedCodexEntryId: entry.id })
  assert.equal((await p.getOwnerWorkspaceState(book.id)).lastOpenedCodexEntryId, entry.id)
  const data = await p.readBookArchive(book.id)
  const decoded = await decodeBookArchive(encodeBookArchive(data))
  assert.equal(decoded.entities.some(row => row.settingsType === 'workspace-owner'), false)
  assert.equal(data.entities.some(row => row.settingsType === 'workspace-owner'), false)
  assert.ok(decoded.entities.some(row => row.settingsType === 'profiles-book'))
  assert.ok(decoded.entities.some(row => row.id === entry.id))
  // Callers with pre-portability data must also be safe at encode/copy boundaries.
  const navigation = await p.getEntity(`settings-workspace-${book.id}`)
  assert.equal(navigation.settingsType, 'workspace-owner')
  const raw = { ...data, entities: [...data.entities, navigation] }
  const rawDecoded = await decodeBookArchive(encodeBookArchive(raw))
  assert.equal(rawDecoded.entities.some(row => row.settingsType === 'workspace-owner'), false)
  const copied = copyBookArchive(raw)
  assert.equal(copied.data.entities.some(row => row.settingsType === 'workspace-owner'), false)
  await decodeBookArchive(encodeBookArchive(copied.data))
  assert.equal((await p.getOwnerWorkspaceState(book.id)).lastOpenedCodexEntryId, entry.id)
})

test('Ask Chat preserves the exact visible selection through World snapshots and Book imports without relocating edited passages', async () => {
  const { captureDiscussionPassage, locateDiscussionPassage } = await import('../src/features/chat/discussion-passage.ts')
  const { portableWorldBookSnapshot } = await import('../src/data/book-archive.ts')
  const book = { id: 'book', type: 'book', worldId: 'world', title: 'Source' }
  const shared = { id: 'lore', bookId: 'world', worldId: 'world', parentId: 'world', type: 'codexEntry', title: 'Bird', category: 'Character', content: '' }
  const chapter = { id: 'chapter', type: 'chapter', title: 'Start', bookId: book.id, parentId: book.id }
  const hidden = '<!--arc:block {"id":"b","type":"beat","text":"Never quote this"}-->'
  const quote = 'A ' + hidden + articleLink(shared.id, 'bird') + ' landed.'
  const document = [articleLink(shared.id, 'Opening'), quote.replace('"b"', '"a"'), quote].join('\n\n')
  const scene = { id: 'scene', type: 'scene', title: 'Flight', content: document.replaceAll('\n', '\r\n'), bookId: book.id, parentId: chapter.id }
  const chat = { id: 'chat', type: 'chat', title: 'Chat', bookId: book.id, parentId: book.id }
  const origin = { bookId: book.id, sceneId: scene.id, chapterTitle: chapter.title, sceneTitle: scene.title, scrollTop: 4 }
  const discussion = captureDiscussionPassage(origin, { document, from: document.lastIndexOf(quote), to: document.length })
  const message = { id: 'user', type: 'chatMessage', bookId: book.id, parentId: chat.id, role: 'user', content: 'Why?', discussion }
  const stale = { ...message, id: 'old', content: 'Earlier', discussion: { ...discussion, from: 0, to: quote.length } }
  const entities = [book, shared, chapter, scene, chat, message, stale].map(row => ({ ...row, createdAt: 1, updatedAt: 1 }))
  const snapshot = portableWorldBookSnapshot({ entities, snapshots: [], dependencies: [], illustrations: [] }, book.id)
  const imported = copyBookArchive(await decodeBookArchive(encodeBookArchive(snapshot))).data
  for (const data of [snapshot, imported]) {
    const target = data.entities.find(row => row.type === 'scene')
    const entry = data.entities.find(row => row.type === 'codexEntry')
    const selected = data.entities.find(row => row.content === 'Why?').discussion
    const edited = data.entities.find(row => row.content === 'Earlier').discussion
    const normalized = target.content.replaceAll('\r\n', '\n')
    assert.equal(selected.bookId, target.bookId)
    assert.equal(selected.sceneId, target.id)
    assert.equal(selected.text, 'A ' + articleLink(entry.id, 'bird') + ' landed.')
    const ranges = locateDiscussionPassage(target.content, selected)
    assert.equal(ranges.length, 2)
    assert.equal(ranges[0].from, normalized.lastIndexOf('A '))
    assert.equal(ranges[1].to, normalized.length)
    assert.equal(locateDiscussionPassage(target.content, edited).length, 0)
    assert.equal(edited.text, discussion.text)
  }
})

test('Character Chat cutoffs follow expanding and shrinking references without exposing later prose or trusting old history', async t => {
  const { createCharacterChat, captureCharacterFrame } = await import('../src/features/chat/character-chat.ts')
  const { createChatMessage, getChat, listChatMessages } = await import('../src/features/chat/chat-service.ts')
  const world = await w.createWorld('Character cutoff')
  let ownerId, copiedId, sharedId
  t.after(async () => {
    if (copiedId) await p.deleteEntityTree(copiedId)
    if (ownerId) await p.deleteEntityTree(ownerId)
    if (sharedId) await p.deleteEntityTree(sharedId)
    await w.deleteWorld(world.id)
  })
  const { book, scene } = await p.createBook(initialAiSettings, 'Character cutoff')
  ownerId = book.id
  await w.setBookWorld(book.id, world.id)
  const shared = await p.createCodexEntry(world.id, 'Mara')
  sharedId = shared.id
  const hidden = '<!--arc:block {"id":"' + 'b'.repeat(96) + '","type":"beat","text":"Private beat"}-->'
  const prefix = articleLink(shared.id, 'Mara') + ' '
  const source = prefix + hidden + 'Arrival.' + ' Future event.'.repeat(16)
  await p.saveDocumentContent(scene.id, source)
  const start = position => createCharacterChat(book.id, [{ entryId: shared.id, label: 'Mara' }], { bookId: book.id, sceneId: scene.id, position })
  const active = await start(source.indexOf(' Future'))
  const inside = await start(source.indexOf('Private beat'))
  const stale = await start(source.length)
  await (await p.database()).table('entities').update(stale.id, { 'character.cutoff.position': source.length + 1 })
  const { boundary } = await captureCharacterFrame(active, [])
  await createChatMessage(active, 'assistant', 'A remembered turn', { characterBoundary: boundary })

  const snapshot = await p.readBookArchive(book.id)
  const copy = copyBookArchive(await decodeBookArchive(encodeBookArchive(snapshot)))
  copiedId = copy.bookId
  const chatIn = (data, original) => data.entities.find(row => row.character?.sessionId === original.character.sessionId)
  const expanded = chatIn(snapshot, active).character.cutoff.position
  const shortened = chatIn(copy.data, active).character.cutoff.position
  assert.ok(expanded > active.character.cutoff.position)
  assert.ok(shortened < expanded)
  for (const data of [snapshot, copy.data]) {
    const target = data.entities.find(row => row.type === 'scene')
    assert.equal(chatIn(data, active).character.cutoff.position, target.content.indexOf(' Future'))
    assert.equal(chatIn(data, inside).character.cutoff.position, target.content.indexOf('<!--'))
    assert.equal(chatIn(data, stale).character.cutoff.position, -1)
    const saved = data.entities.find(row => row.type === 'chatMessage').characterBoundary
    assert.equal(saved.cutoff.position, target.content.indexOf(' Future'))
    assert.equal(saved.fingerprint, boundary.fingerprint)
  }
  await p.writeBookArchive(copy.data)
  const loaded = await getChat(chatIn(copy.data, active).id)
  const copiedPrefix = articleLink(loaded.character.participants[0].entryId, 'Mara') + ' '
  assert.equal((await captureCharacterFrame(loaded, [])).context.currentSceneText, copiedPrefix + 'Arrival.')
  assert.equal((await captureCharacterFrame(await getChat(chatIn(copy.data, inside).id), [])).context.currentSceneText, copiedPrefix)
  await assert.rejects(captureCharacterFrame(await getChat(chatIn(copy.data, stale).id), []), /position/)
  await assert.rejects(captureCharacterFrame(loaded, await listChatMessages(copy.bookId, loaded.id)), /Restart/)
})

test('discussion offsets remap in the quoted draft independently of the main manuscript', async () => {
  const { captureDiscussionPassage, locateDiscussionPassage } = await import('../src/features/chat/discussion-passage.ts')
  const book = { id: 'owner', type: 'book', title: 'Source' }
  const chapter = { id: 'chapter', type: 'chapter', title: 'Start', bookId: book.id, parentId: book.id }
  const entry = { id: 'lore', bookId: book.id, parentId: book.id, type: 'codexEntry', title: 'Bird', category: 'Character', content: '' }
  const text = 'A bird landed.'
  const alternate = { id: 'other', name: 'Long route', content: articleLink(entry.id, 'Opening') + '\n' + text }
  const scene = { id: 'scene', type: 'scene', title: 'Flight', content: text, bookId: book.id, parentId: chapter.id,
    sceneDrafts: { main: { id: 'original', name: 'Original' }, alternatives: [alternate] } }
  const chat = { id: 'chat', type: 'chat', title: 'Chat', bookId: book.id, parentId: book.id }
  const messages = [scene, alternate].map((draft, index) => {
    const origin = { bookId: book.id, sceneId: scene.id, draftId: index ? alternate.id : 'original',
      chapterTitle: chapter.title, sceneTitle: scene.title, scrollTop: 0 }
    const discussion = captureDiscussionPassage(origin, { document: draft.content, from: draft.content.indexOf(text), to: draft.content.length })
    return { id: 'question' + index, type: 'chatMessage', bookId: book.id, parentId: chat.id, role: 'user', content: 'Why?', discussion }
  })
  const entities = [book, chapter, entry, scene, chat, ...messages].map(row => ({ ...row, createdAt: 1, updatedAt: 1 }))
  const data = await decodeBookArchive(encodeBookArchive({ entities, snapshots: [], dependencies: [], illustrations: [] }))
  const copy = copyBookArchive(data).data
  const target = copy.entities.find(row => row.type === 'scene')
  const draft = target.sceneDrafts.alternatives[0]
  assert.notEqual(draft.content.indexOf(text), alternate.content.indexOf(text))
  const quotes = copy.entities.filter(row => row.type === 'chatMessage').map(row => row.discussion)
  for (const [id, source] of [['original', target.content], [draft.id, draft.content]]) {
    const quote = quotes.find(row => row.draftId === id)
    assert.equal(quote.sceneId, target.id)
    assert.equal(locateDiscussionPassage(source, quote)[0]?.from, source.indexOf(text))
  }
})
