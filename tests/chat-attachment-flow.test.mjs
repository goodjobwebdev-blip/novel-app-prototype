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
  const { prepareAttachments, attachmentProposal, attachBookSources } = await moduleAt('features/images/chat-attachments')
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
  const refs = { structuralIds: [], noteIds: ['a'], codexEntryIds: [] }
  assert.deepEqual(attachBookSources(refs, { ...refs, noteIds: ['a', 'b'] }).noteIds, ['a', 'b'])
  assert.deepEqual(refs.noteIds, ['a'])
  await persistence.deleteEntityTree(chat.id)
  assert.equal((await readAttachmentDraft(book.id, chat.id)).items.length, 0)
  await assert.rejects(readSentAttachments(book.id, chat.id, message.id), /unavailable/)
})

test('book selections reach one Chat request and leave the saved context alone', async t => {
  const f = await fixture(t, [])
  const note = { id: 'shore-note', parentId: f.book.id, bookId: f.book.id, type: 'note', title: 'Tides', content: 'Neap tides at sunset', createdAt: 1, updatedAt: 1 }
  await act(async () => { await persistence.putEntity(note) })
  await click('Add attachments')
  await click('Book references')
  const label = () => [...document.querySelectorAll('.context-picker label')].find(item => item.textContent.includes('Tides'))
  await waitFor(label, 'Note appears in the book picker')
  await act(async () => label().click())
  await click('Done')
  await waitFor(() => button('Book references (1)'), 'One selected note')
  await type('What happens next?')
  await click('Send')
  await waitFor(() => calls.length === 1 && button('Send'), 'Book references sent')
  assert.match(JSON.stringify(calls[0]), /Neap tides at sunset/)
  assert.equal((await f.draft()).references.noteIds.length, 0)
  assert.equal((await persistence.getEntity(f.chat.id)).contextProfile.noteIds.includes(note.id), false)
  await type('Another question.')
  await click('Send')
  await waitFor(() => calls.length === 2 && button('Send'), 'Follow-up sent')
  assert.doesNotMatch(JSON.stringify(calls[1]), /Neap tides at sunset/)
})
