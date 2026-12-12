import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { transpileSourceTree } from './transpile-source-tree.mjs'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'Node', 'NodeFilter', 'Text', 'HTMLElement', 'HTMLDialogElement', 'sessionStorage', 'localStorage', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
HTMLElement.prototype.scrollIntoView = function () {}
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback } observe() { this.callback() } disconnect() {} }

const directory = mkdtempSync(new URL('../node_modules/.arc-chat-attachment-flow-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
writeFileSync(`${directory}/features/chat/chat-api.mjs`, `
export const calls = []
export async function streamChatCompletion(request, onChunk, signal) {
  signal.throwIfAborted()
  calls.push(structuredClone(request.messages))
  onChunk({ content: 'Answer ' + calls.length })
  return { toolCalls: [] }
}
`)
const moduleAt = name => import(pathToFileURL(`${directory}/${name}.mjs`))
const { createElement, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const persistence = await moduleAt('data/persistence')
const db = await persistence.database()
after(() => db.close())
const ai = await moduleAt('shared/ai/ai-settings')
const { saveModelCatalog } = await moduleAt('shared/ai/model-catalog')
const profiles = await moduleAt('features/settings/settings-profiles')
const { createChat, listChatMessages } = await moduleAt('features/chat/chat-service')
const { ChatView } = await moduleAt('features/chat/ChatFeature')
const { calls } = await moduleAt('features/chat/chat-api')
const { readAttachmentDraft, saveAttachmentDraft, readSentAttachments } = await moduleAt('features/images/chat-attachments')
const { documentedImageModels, imageFavorite } = await moduleAt('features/images/image-settings')

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC'
function attachment(name, mode = 'discuss') {
  const data = new Blob([Buffer.from(png, 'base64')], { type: 'image/png' })
  return { source: { id: name, name, mime: data.type, data, width: 1, height: 1 }, mode, pinned: false }
}
const composer = () => document.querySelector('textarea[aria-label="Chat message"]')
const button = label => [...document.querySelectorAll('button')].find(item =>
  item.getAttribute('aria-label') === label || item.textContent.trim() === label)
async function waitFor(predicate, message) {
  for (let i = 0; i < 250 && !predicate(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(Boolean(predicate()), message)
}
async function click(label) {
  await waitFor(() => button(label)?.disabled === false, `Missing enabled button: ${label}`)
  await act(async () => button(label).click())
}
async function type(text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(composer(), text)
    composer().dispatchEvent(new window.Event('input', { bubbles: true }))
  })
}

async function fixture(t, items, vision = true) {
  calls.length = 0
  const settings = { ...ai.copyAiSettings(ai.initialAiSettings), provider: 'openai', apiKey: 'fixture-only',
    baseUrl: 'https://api.openai.com/v1', mainModel: 'gpt-4o', chatModel: 'gpt-4o',
    mainModelContextLength: 100000, chatModelContextLength: 100000 }
  ai.saveAiSettings(settings)
  saveModelCatalog(settings, [{ id: settings.chatModel, supports_vision: vision, max_images: 2, context_length: 100000 }])
  const { book } = await persistence.createBook(settings, 'Image test')
  await assignBookTestProfiles({ persistence, ai, profiles }, book.id, settings)
  if (items.some(item => item.mode !== 'discuss')) {
    const profile = profiles.createSettingsProfile('image', 'Image editing ' + book.id)
    const favorite = imageFavorite(documentedImageModels.find(model => model.id === 'gpt-image-1'), [])
    profiles.saveSettingsProfile({ ...profile, media: { favorites: [favorite], defaultAlias: favorite.alias, defaultAliases: { 'image-to-image': favorite.alias } } })
    const selections = await persistence.getBookProfileSelections(book.id)
    await persistence.saveBookProfileSelections(book.id, { ...selections, image: profile.id })
  }
  const chat = await createChat(book.id)
  const draft = () => readAttachmentDraft(book.id, chat.id)
  await saveAttachmentDraft({ ...await draft(), items })
  const toasts = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const open = async () => {
    await act(async () => root.render(createElement(ChatView, { bookId: book.id, chatId: chat.id,
      bookPromptValues: { title: book.title }, onChatChange() {}, onToast(value) { toasts.push(value) } })))
    await waitFor(() => composer() && (items.length ? button('Remove Coast') : !button('Add attachments')?.disabled), 'Attachment draft loaded')
  }
  await open()
  return { book, chat, draft, toasts, messages: () => listChatMessages(book.id, chat.id),
    sent: id => readSentAttachments(book.id, chat.id, id),
    close: async () => { await act(async () => root.render(null)) },
    reopen: async () => { await act(async () => root.render(null)); await open() } }
}

test('Chat restores the edited draft and sends a Discuss image on one turn only', async t => {
  const f = await fixture(t, [attachment('Coast'), attachment('Hill')])
  const { draftKey, setDraftPassage } = await moduleAt('features/chat/chat-drafts')
  const { captureDiscussionPassage } = await moduleAt('features/chat/discussion-passage')
  const [scene] = await persistence.listEntitiesByBook(f.book.id, 'scene')
  const text = 'The cliffs were silent.'
  const quote = captureDiscussionPassage({
    bookId: f.book.id, sceneId: scene.id, chapterTitle: 'Chapter 1', sceneTitle: scene.title, scrollTop: 140,
  }, { document: text, from: 0, to: text.length })
  await act(async () => setDraftPassage(draftKey(f.book.id, f.chat.id), quote))
  await type('Describe this setting.')
  await click('Remove Hill')
  await waitFor(() => !button('Remove Hill'), 'Removed the second image')
  await f.reopen()
  assert.equal(composer().value, 'Describe this setting.')
  assert.ok(!button('Remove Hill'))
  await click('Send')
  await waitFor(() => document.querySelector('.chat-sent-images img') && button('Send') && calls.length === 1,
    'First attachment was sent and displayed')
  const multimodal = calls[0].filter(message => Array.isArray(message.content))
  assert.equal(multimodal.length, 1)
  assert.equal(multimodal[0].role, 'user')
  assert.ok(multimodal[0].content[0].text.includes(text), 'The passage and image reach the same turn')
  const images = multimodal[0].content.filter(part => part.type === 'image_url')
  assert.deepEqual(images.map(part => part.image_url.url), ['data:image/png;base64,' + png])
  const first = (await f.messages()).find(message => message.role === 'user')
  assert.equal(first.discussion.text, text)
  assert.deepEqual((await f.sent(first.id)).sources.map(source => source.id), ['Coast'])
  assert.equal((await f.draft()).items.length, 0)
  await type('Suggest a title.')
  await click('Send')
  await waitFor(() => calls.length === 2 && button('Send'), 'Second message sent')
  assert.ok(calls[1].every(message => !Array.isArray(message.content)))
  assert.ok(!JSON.stringify(calls[1]).includes(text), 'The next turn omits the passage')
  assert.doesNotMatch(JSON.stringify(calls[1]), /data:image\//)
})

test('an explicit text-only model warning preserves the draft without sending or saving a turn', async t => {
  const f = await fixture(t, [attachment('Coast')], false)
  await type('Describe this coast.')
  await click('Send')
  await waitFor(() => f.toasts.some(value => /vision-capable/i.test(value)), 'Unsupported model warning')
  assert.equal(calls.length, 0)
  assert.equal((await f.messages()).length, 0)
  assert.equal(composer().value, 'Describe this coast.')
  assert.equal((await f.draft()).items[0].source.id, 'Coast')
})

for (const mode of ['reference', 'modify']) {
  test(mode + ' opens a populated image proposal without charging or replacing the sent original', async t => {
    const f = await fixture(t, [attachment('Coast', mode)])
    await type('At night')
    await click('Send')
    await click('Open generation tool')
    await waitFor(() => document.querySelector('.image-source-list img'), 'Generation tool shows the source')
    const [turn] = await f.messages()
    const [proposal] = turn.imageGenerations
    assert.equal(proposal.status, 'proposed')
    assert.equal(proposal.draft.task, 'image-to-image')
    assert.match(proposal.prompt, mode === 'modify' ? /Edit the first image/ : /visual references/)
    assert.equal(proposal.draft.sources[0].id, 'Coast')
    const original = (await f.sent(turn.id)).sources[0]
    assert.equal(Buffer.from(await original.data.arrayBuffer()).toString('base64'), png)
    assert.equal(await db.table('imageJobs').count(), 0)
    assert.equal(calls.length, 0)
  })
}

test('draft revisions protect concurrent edits and pinned sources remain scoped to one chat', async () => {
  const { createChatMessage } = await moduleAt('features/chat/chat-service')
  const { prepareAttachments, attachmentProposal } = await moduleAt('features/images/chat-attachments')
  const { book } = await persistence.createBook(ai.initialAiSettings, 'Shore')
  await assignBookTestProfiles({ persistence, ai, profiles }, book.id, ai.loadAiSettings())
  const chat = await createChat(book.id, 'Shore')
  const item = (id, mode, pinned = false) => ({ mode, pinned, source: { id, width: 3, height: 2, mime: 'image/png', data: new Blob([id], { type: 'image/png' }) } })
  const pin = item('palette', 'reference', true)
  const previous = await saveAttachmentDraft({ ...await readAttachmentDraft(book.id, chat.id), items: [pin] })
  await saveAttachmentDraft({ ...previous, items: [pin, item('portrait', 'modify')] })
  const draft = await readAttachmentDraft(book.id, chat.id)
  await assert.rejects(createChatMessage(chat, 'user', 'Old', {}, { draft: previous, selection: prepareAttachments(previous, true) }), /attachments changed/)
  assert.equal(await db.table('entities').where('parentId').equals(chat.id).count(), 0)
  const selection = prepareAttachments(draft, false)
  assert.deepEqual(selection.sources.map(s => s.id), ['portrait', 'palette'])
  const model = { alias: 'Portrait', id: 'p-image-edit', provider: 'pruna', tasks: ['image-to-image'], maxSourceImages: 1,
    defaultSize: '1024x1024', enabledSizes: ['1024x1024'], sizes: [{ width: 1024, height: 1024, value: '1024x1024' }] }
  const settings = { defaultAlias: model.alias, favorites: [model] }
  assert.throws(() => attachmentProposal('At dusk', selection, settings), /up to 1/)
  model.maxSourceImages = 2
  const proposal = attachmentProposal('At dusk', selection, settings)
  assert.match(proposal.prompt, /Edit the first image/)
  assert.equal(await proposal.draft.sources[0].data.text(), 'portrait')
  const message = await createChatMessage(chat, 'user', 'At dusk', { imageGenerations: [proposal] }, { draft, selection })
  const saved = await readSentAttachments(book.id, chat.id, message.id)
  assert.equal(await saved.sources[0].data.text(), 'portrait')
  const remaining = await readAttachmentDraft(book.id, chat.id)
  assert.equal(remaining.items.length, 1)
  assert.equal(prepareAttachments(remaining, false), undefined)
  assert.equal(prepareAttachments(remaining, true).sources[0].id, 'palette')
  assert.equal((await readAttachmentDraft(book.id, 'different')).items.length, 0)
  assert.equal((await readAttachmentDraft('other', chat.id)).items.length, 0)
  await persistence.deleteEntityTree(chat.id)
  assert.equal((await readAttachmentDraft(book.id, chat.id)).items.length, 0)
  await assert.rejects(readSentAttachments(book.id, chat.id, message.id), /unavailable/)
})

test('Book references opens the mention picker and sends a saved note and Discuss image for one turn', async t => {
  const f = await fixture(t, [attachment('Coast')])
  const note = await persistence.createNote(f.book.id, 'Tides')
  await persistence.saveDocumentContent(note.id, 'Neap tides at sunset')
  const suggestion = () => [...document.querySelectorAll('.chat-mention-suggestions [role="option"]')]
    .find(item => item.textContent.includes('Tides'))
  const inline = () => document.querySelector('.chat-mention-inline[aria-label="Preview @Tides"]')
  await act(async () => composer().focus())
  await type('Does this coast match the note?')
  await click('Add attachments')
  await click('Book references')
  await waitFor(suggestion, 'Book references opens the Chat mention picker with the existing note')
  await act(async () => suggestion().click())
  await waitFor(inline, 'The note is inserted inline')
  await f.reopen()
  await waitFor(inline, 'The selected note survives reopening the draft')
  assert.match(composer().value, /Does this coast match the note\?/)
  assert.match(composer().value, /@Tides/)
  await click('Send')
  await waitFor(() => calls.length === 1 && button('Send'), 'Book mention and image sent')
  assert.equal(JSON.stringify(calls[0]).split('Neap tides at sunset').length - 1, 1)
  const images = calls[0].flatMap(message => Array.isArray(message.content)
    ? message.content.filter(part => part.type === 'image_url') : [])
  assert.deepEqual(images.map(part => part.image_url.url), ['data:image/png;base64,' + png])
  const [message] = await f.messages()
  assert.deepEqual(message.mentions.map(item => item.entityId), [note.id])
  assert.deepEqual((await f.sent(message.id)).sources.map(source => source.id), ['Coast'])
  assert.deepEqual((await persistence.getEntity(f.chat.id)).contextProfile, f.chat.contextProfile)
  await type('Another question.')
  await click('Send')
  await waitFor(() => calls.length === 2 && button('Send'), 'Follow-up sent')
  assert.ok(calls[1].every(message => !Array.isArray(message.content)))
  assert.doesNotMatch(JSON.stringify(calls[1]), /Neap tides at sunset|data:image\//)
})

test('switching back to an earlier reply restores the later Discuss turn with its original image', async () => {
  const { createChatMessage } = await moduleAt('features/chat/chat-service')
  const { commitRegeneration, switchReplyVersion } = await moduleAt('features/chat/chat-versions')
  const { prepareAttachments } = await moduleAt('features/images/chat-attachments')
  const { book } = await persistence.createBook(ai.initialAiSettings, 'Reply versions')
  await assignBookTestProfiles({ persistence, ai, profiles }, book.id, ai.loadAiSettings())
  const chat = await createChat(book.id, 'Routes')
  const history = () => listChatMessages(book.id, chat.id)
  const prompt = await createChatMessage(chat, 'user', 'Where should we go?')
  const reply = await createChatMessage(chat, 'assistant', 'To the coast.')
  const draft = await saveAttachmentDraft({ ...await readAttachmentDraft(book.id, chat.id), items: [attachment('Coast')] })
  const followup = await createChatMessage(chat, 'user', 'Is this the place?', {}, { draft, selection: prepareAttachments(draft, false) })
  const alternative = { ...reply, id: crypto.randomUUID(), responseId: crypto.randomUUID(), content: 'To the hills.' }
  await commitRegeneration(chat, await history(), reply.id, [alternative])
  assert.deepEqual((await history()).map(turn => turn.id), [prompt.id, alternative.id])
  assert.equal((await readAttachmentDraft(book.id, chat.id)).items.length, 0)
  await switchReplyVersion(chat, alternative.id, reply.id)
  const restored = await history()
  assert.deepEqual(restored.map(turn => turn.id), [prompt.id, reply.id, followup.id])
  assert.equal(restored.at(-1).hasChatAttachments, true)
  const saved = await readSentAttachments(book.id, chat.id, restored.at(-1).id)
  assert.equal(saved.mode, 'discuss')
  assert.deepEqual(saved.sources.map(source => source.id), ['Coast'])
  assert.equal(Buffer.from(await saved.sources[0].data.arrayBuffer()).toString('base64'), png)
})

test('regeneration after reopening uses the sent image, mention and passage and leaves the newer draft alone', async t => {
  const f = await fixture(t, [attachment('Coast')])
  const { draftKey, writeDraft, readDraft, setDraftPassage, clearDraft } = await moduleAt('features/chat/chat-drafts')
  const key = draftKey(f.book.id, f.chat.id)
  t.after(() => clearDraft(key))
  const [scene] = await persistence.listEntitiesByBook(f.book.id, 'scene')
  async function draft(title, quote) {
    const note = await persistence.createNote(f.book.id, title)
    await persistence.saveDocumentContent(note.id, title + ' context')
    const label = '@' + title
    await act(async () => {
      writeDraft(key, label + ' compare', null, [{ entityId: note.id, from: 0, to: label.length, label }])
      setDraftPassage(key, { bookId: f.book.id, sceneId: scene.id, sceneTitle: 'Coast', chapterTitle: 'Shore',
        from: 0, to: quote.length, text: quote, wordCount: 2, scrollTop: 0 })
    })
  }
  await draft('Morning', 'Original quote')
  await f.reopen()
  assert.equal(composer().value, '@Morning compare')
  assert.ok(document.querySelector('.chat-mention-inline'))
  await click('Send')
  await waitFor(() => calls.length === 1 && button('Send') && !button('Remove Coast'), 'Original sent')
  const newer = attachment('Coast')
  newer.source.id = 'later'
  newer.source.data = new Blob(['later'], { type: 'image/png' })
  await act(async () => { await saveAttachmentDraft({ ...await f.draft(), items: [newer] }) })
  await draft('Evening', 'Newer quote')
  await f.reopen()
  const pending = readDraft(key)
  await click('Regenerate answer')
  await waitFor(() => calls.length === 2 && button('Browse reply versions') && button('Send'), 'Original regenerated')
  for (const request of calls) {
    const data = JSON.stringify(request)
    assert.equal(data.split('Morning context').length - 1, 1)
    assert.equal(data.split('Original quote').length - 1, 1)
    assert.doesNotMatch(data, /Evening|Newer quote/)
    const parts = request.at(-1).content
    assert.deepEqual(parts.filter(item => item.type === 'image_url').map(item => item.image_url.url), ['data:image/png;base64,' + png])
  }
  assert.equal(readDraft(key).revision, pending.revision)
  assert.equal(readDraft(key).discussion.text, 'Newer quote')
  assert.equal(readDraft(key).mentions[0].label, '@Evening')
  assert.equal((await f.draft()).items[0].source.id, 'later')
  assert.equal(composer().value, '@Evening compare')
})

test('a Note restores the compressed answer to an illustrated question about an alternate draft', async t => {
  const { changeSceneDrafts, saveSceneDraft, sceneDrafts } = await moduleAt('features/scene-drafts/drafts')
  const { captureDiscussionPassage, locateDiscussionPassage } = await moduleAt('features/chat/discussion-passage')
  const { draftKey, writeDraft, setDraftPassage, clearDraft } = await moduleAt('features/chat/chat-drafts')
  const { activeMemory, memoryCutoff } = await moduleAt('features/chat/chat-memory')
  const { summarizeEarlier } = await moduleAt('features/chat/useChatMemory')
  const { getChat, saveChatMemory, createChatMessage } = await moduleAt('features/chat/chat-service')
  const { switchReplyVersion, activateNoteReply } = await moduleAt('features/chat/chat-versions')
  const abort = new AbortController()
  t.after(() => abort.abort())
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected external request') })
  const f = await fixture(t, [attachment('Coast')])
  const key = draftKey(f.book.id, f.chat.id)
  t.after(() => clearDraft(key))
  const [scene] = await persistence.listEntitiesByBook(f.book.id, 'scene')
  const main = await persistence.saveDocumentContent(scene.id, 'Main manuscript.')
  const created = await changeSceneDrafts(main, { type: 'create', name: 'Cliffs' })
  const draftId = sceneDrafts(created)[1].id
  const selected = 'The cliffs were silent.'
  const source = 'Other draft material.\n' + selected + ' <!-- Hidden plan -->'
  const from = source.indexOf(selected)
  await saveSceneDraft(created, draftId, source)
  const quote = captureDiscussionPassage({
    bookId: f.book.id, sceneId: scene.id, draftId, chapterTitle: 'Coast', sceneTitle: scene.title, scrollTop: 140,
  }, { document: source, from, to: source.length })
  const character = await persistence.createCodexEntry(f.book.id, 'Mira', 'Character')
  await persistence.saveDocumentContent(character.id, 'A coastal guide.')
  await act(async () => {
    writeDraft(key, '@Mira compare', null, [{ entityId: character.id, from: 0, to: 5, label: '@Mira' }])
    setDraftPassage(key, quote)
  })
  await f.reopen()
  await click('Send')
  await waitFor(() => calls.length === 1 && button('Send') && !button('Remove Coast'), 'Question and image sent')
  const [question, first] = await f.messages()
  await click('Regenerate answer')
  await waitFor(() => calls.length === 2 && button('Browse reply versions') && button('Send'), 'New answer saved')
  for (const request of calls) {
    const payload = JSON.stringify(request)
    assert.equal(payload.split(selected).length - 1, 1)
    assert.equal(payload.split('A coastal guide.').length - 1, 1)
    assert.doesNotMatch(payload, /Hidden plan|Other draft material/)
    assert.equal(request.at(-1).content[1].image_url.url, 'data:image/png;base64,' + png)
  }
  await f.close()
  const [, second] = await f.messages()
  assert.notEqual(first.id, second.id)
  const next = await createChatMessage(f.chat, 'user', 'What would she say?')
  const history = await f.messages()
  const memory = await summarizeEarlier(f.chat, history, memoryCutoff(history), abort.signal, false)
  assert.equal(memory.count, 2)
  assert.equal(calls.length, 3)
  assert.doesNotMatch(JSON.stringify(calls[2]), /base64|Hidden plan|Other draft material|The cliffs were silent/)
  await saveChatMemory(f.chat, memory)
  const note = await persistence.createReplyNote(f.book.id, f.chat.id, second.id, 'Cliffs', second.content)
  await switchReplyVersion(f.chat, second.id, first.id)
  assert.deepEqual((await f.messages()).map(m => m.id), [question.id, first.id])
  await activateNoteReply(note, abort.signal)
  const restored = await f.messages()
  assert.deepEqual(restored.map(m => m.id), [question.id, note.sourceChat.messageId, next.id])
  assert.equal(activeMemory(restored, (await getChat(f.chat.id)).chatMemory)?.text, memory.text)
  assert.equal(restored[0].mentions[0].entityId, character.id)
  assert.equal((await f.sent(question.id)).sources[0].id, 'Coast')
  const passage = restored[0].discussion
  const saved = await persistence.getEntity(passage.sceneId)
  assert.equal(saved.content, 'Main manuscript.')
  assert.equal(passage.draftId, draftId)
  const alternate = sceneDrafts(saved).find(draft => draft.id === passage.draftId)
  assert.equal(alternate.content, source)
  assert.equal(locateDiscussionPassage(alternate.content, passage)[0]?.from, from)
  assert.equal(locateDiscussionPassage(saved.content, passage).length, 0)
})
