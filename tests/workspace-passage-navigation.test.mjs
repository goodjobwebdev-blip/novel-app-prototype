import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
import { assignBookTestProfiles } from './settings-profile-fixture.mjs'

const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'Node', 'Text', 'MutationObserver', 'Window', 'DOMRect', 'Range', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
dom.window.Range.prototype.getClientRects = () => []
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect()
dom.window.HTMLElement.prototype.scrollIntoView = () => {}

const directory = mkdtempSync(new URL('../node_modules/.workspace-citation-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
buildSync({
  stdin: { contents: `
    export { default as Workspace } from './src/app/Workspace'
    export * as p from './src/data/persistence'
    export * as chat from './src/features/chat/chat-service'
    export { commitRegeneration } from './src/features/chat/chat-versions'
    export { beginReply, forgetConversation } from './src/features/chat/chat-activity'
    export { createChatGenerationOwner } from './src/features/chat/chat-generation-owner'
    export * as ai from './src/shared/ai/ai-settings'
    export * as profiles from './src/features/settings/settings-profiles'
    export * as drafts from './src/features/chat/chat-drafts'
    export * as media from './src/features/images/media-draft-storage'
  `, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile: `${directory}/workspace.mjs`, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, chat, ai, profiles, drafts, media, commitRegeneration, beginReply, forgetConversation, createChatGenerationOwner } = await import(pathToFileURL(`${directory}/workspace.mjs`))
const { initialAiSettings } = ai
after(async () => (await p.database()).close())
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (check()) return check()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  }
  assert.fail(description)
}
async function click(control) {
  assert.ok(control, 'Requested control is present')
  await act(async () => control.click())
}

async function openWorkspaceBook(t, book) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  await act(async () => root.render(React.createElement(Workspace)))
  const button = (label, selector = 'button') => [...host.querySelectorAll(selector)].find(row => row.textContent === label)
  await click(await waitFor(() => [...host.querySelectorAll('.library-book')].find(row => row.textContent.includes(book.title)), 'Library loads the book'))
  await waitFor(() => host.querySelector('[aria-label="Open book workspace"]'), 'Book opens')
  return { host, button }
}

async function openWorkspaceChat(t, book, conversation) {
  const { host, button } = await openWorkspaceBook(t, book)
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(button('chat', '.book-panel nav button'))
  await click(await waitFor(() => [...host.querySelectorAll('.chat-sidebar-list .arc-resource-row__open')].find(row => row.textContent.includes(conversation.title)), 'Chat list loads'))
  return { host, button }
}

test('Chat code blocks share a saved wrap preference and copy only their original content', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book } = await p.createBook(initialAiSettings, 'Code in Chat')
  const conversation = await chat.createChat(book.id, 'Code block actions')
  const text = '  Dusk over <water> & sky  \n\n\t' + '🌙'.repeat(120) + '\n'
  await chat.createChatMessage(conversation, 'user', '~~~\nEarlier prompt\n~~~')
  await chat.createChatMessage(conversation, 'assistant', 'An `inline` example.\n\n~~~text\n' + text + '\n~~~\n\nAfterward.')
  let copied
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText(value) { copied = value } } })
  t.after(() => {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous)
    else delete navigator.clipboard
    localStorage.removeItem('arc:chat-code-wrap')
  })
  const { host } = await openWorkspaceChat(t, book, conversation)
  const style = document.createElement('style')
  style.textContent = readFileSync(new URL('../src/features/chat/chat.css', import.meta.url), 'utf8')
  document.head.append(style)
  t.after(() => style.remove())
  const blocks = () => [...host.querySelectorAll('.chat-code-block')]
  const blockStyle = () => getComputedStyle(blocks()[1].querySelector('pre'))
  await waitFor(() => blocks().length === 2, 'User and assistant blocks have controls')
  assert.ok(host.querySelector('p > code') && host.querySelector('[aria-label="Copy answer"]'))
  const wraps = () => blocks().map(block => block.querySelector('[aria-label="Soft wrap"]').getAttribute('aria-pressed'))
  assert.deepEqual(wraps(), ['true', 'true'])
  assert.equal(blockStyle().whiteSpace, 'pre-wrap')
  assert.equal(blockStyle().overflowWrap, 'anywhere')
  await click(blocks()[0].querySelector('[aria-label="Soft wrap"]'))
  assert.deepEqual(wraps(), ['false', 'false'])
  assert.equal(blockStyle().whiteSpace, 'pre')
  assert.equal(blockStyle().overflow, 'auto')
  assert.equal(localStorage.getItem('arc:chat-code-wrap'), 'false')
  await click(blocks()[1].querySelector('[aria-label="Copy code"]'))
  assert.equal(copied, text)
  assert.ok(blocks()[1].querySelector('[aria-label="Copied code"]'))
  assert.ok(blocks()[0].querySelector('[aria-label="Copy code"]'))
  await click(blocks()[1].querySelector('[aria-label="Soft wrap"]'))
  assert.deepEqual(wraps(), ['true', 'true'])
})

test('Use as image prompt edits only the active Media prompt, saves history and returns to Chat', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book } = await p.createBook(initialAiSettings, 'Prompt transfer')
  const conversation = await chat.createChat(book.id, 'Cover ideas')
  const text = '  Lanterns by the sea\n\n  gold & blue  '
  await chat.createChatMessage(conversation, 'assistant', '~~~\nOther idea\n~~~\n\n~~~prompt\n' + text + '\n~~~')
  const draft = {
    prompt: 'Previous idea', promptHistory: ['First idea'], enhancementGuidance: 'Keep the sky dark',
    alias: 'My model', task: 'image-to-image', size: '768x1024', seedOverride: 41, count: 2,
    novelaiNegativePrompt: 'watermark', novelaiCharacters: { custom: false, cards: [{ id: 'one', positive: 'Mira', negative: '' }] },
    preset: { definition: { id: 'cover', name: 'Book cover', category: 'Design', kind: 'image', instructions: 'Cover' }, subject: 'Sea' },
    sources: [{ id: 'upload:one', name: 'Sky', data: new Blob(['reference'], { type: 'image/png' }) }],
  }
  const parked = [{ prompt: 'Parked', alias: '', size: '1024x1024' }]
  await media.saveMediaWorkspaceDraft({ tab: 'gallery', gallery: { query: '', scope: 'book', limit: 40 }, draft, parked }, book.id)
  localStorage.setItem('arc:chat-code-wrap', 'false')
  t.after(() => localStorage.removeItem('arc:chat-code-wrap'))
  const { host } = await openWorkspaceChat(t, book, conversation)
  const action = () => host.querySelectorAll('[aria-label="Use as image prompt"]')[1]
  await waitFor(action, 'Both prompt actions are available')
  assert.equal(host.querySelector('[aria-label="Soft wrap"]').getAttribute('aria-pressed'), 'false')
  await click(action())
  const input = await waitFor(() => host.querySelector('textarea[aria-label="Media prompt"]'), 'Media opens directly in Create')
  assert.equal(input.value, text)
  const state = await media.loadMediaWorkspaceDraft(book.id)
  assert.equal(state.draft.prompt, text)
  assert.deepEqual(state.draft.promptHistory, ['Previous idea', 'First idea'])
  for (const key of ['alias', 'task', 'size', 'seedOverride', 'count', 'novelaiNegativePrompt', 'novelaiCharacters', 'preset', 'enhancementGuidance']) {
    assert.deepEqual(state.draft[key], draft[key], key)
  }
  assert.equal(await state.draft.sources[0].data.text(), 'reference')
  assert.deepEqual(state.parked, parked)
  assert.equal(await (await p.database()).table('imageJobs').where('bookId').equals(book.id).count(), 0)
  await click(host.querySelector('.image-workspace-header [aria-label="Back"]'))
  await waitFor(() => !host.querySelector('.image-workspace') && action(), 'Back returns to the same conversation')
})

test('deleting the selected conversation retires its messages and composer without closing other chats', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book } = await p.createBook(initialAiSettings, 'Deleting conversations')
  const selected = await chat.createChat(book.id, 'Current conversation')
  const other = await chat.createChat(book.id, 'Another conversation')
  await chat.createChatMessage(selected, 'assistant', 'An answer to remove.')
  const { host, button } = await openWorkspaceChat(t, book, selected)
  const composer = () => host.querySelector('textarea[aria-label="Chat message"]')
  const key = drafts.draftKey(book.id, selected.id)
  await typeValue(await waitFor(composer, 'Chat opens'), 'An unsent question')
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(button('chat', '.book-panel nav button'))
  t.mock.method(window, 'confirm', () => true)
  async function remove(conversation) {
    const actions = () => host.querySelector(`.chat-sidebar-list [aria-label="Actions for ${conversation.title}"]`)
    await click(await waitFor(actions, 'Chat actions are available'))
    await click([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Delete'))
    await waitFor(() => !actions(), 'Deleted chat disappears from the list')
    assert.ok(!await chat.getChat(conversation.id))
  }
  await remove(other)
  assert.equal(composer()?.value, 'An unsent question')
  assert.equal(drafts.readDraft(key)?.text, 'An unsent question')
  await remove(selected)
  await waitFor(() => host.querySelector('.chat-empty')?.textContent.includes('No chat selected'), 'The deleted chat closes')
  assert.ok(!composer() && !host.querySelector('.chat-answer-group'))
  assert.ok(!drafts.readDraft(key))
})

test('saved Chat citations keep ambiguous sources in Chat and open a relocated quote in the real scene editor', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book, chapter } = await p.createBook(initialAiSettings, 'Citation navigation')
  const target = await p.createStructuralEntity('scene', book.id, chapter.id, 'Harbor')
  const prose = 'New first line.\r\n\r\nEcho.\r\n\r\nEcho.\r\n\r\n<!-- Find the light. -->\r\n\r\nFind the light.'
  await p.saveDocumentContent(target.id, prose)
  const conversation = await chat.createChat(book.id, 'Source lookup')
  const result = (quote, position) => ({
    bookId: book.id, sceneId: target.id, sceneTitle: target.title, from: 0, to: quote.length, quote,
    href: 'arc-passage:lookup:' + position,
  })
  await chat.createChatMessage(conversation, 'assistant', '[Check echo](arc-passage:lookup:1) and [Open quote](arc-passage:lookup:2)', {
    toolExecutions: [{ callId: 'lookup', name: 'search_passages', arguments: '{}', ok: true,
      result: JSON.stringify({ ok: true, results: [result('Echo.', 1), result('Find the light.', 2)] }) }],
  })

  const { host, button } = await openWorkspaceChat(t, book, conversation)
  await click(await waitFor(() => button('Check echo'), 'Saved ambiguous passage renders as a citation'))
  await waitFor(() => /more than once|ambiguous/.test(document.querySelector('.arc-toast')?.textContent ?? ''), 'Ambiguous passage explains why it cannot open')
  assert.ok(host.querySelector('.chat-active'), 'Ambiguous source stays in Chat')

  // A second editor changes the stored scene just after navigation reads the old revision.
  const table = (await p.database()).table('entities')
  const read = table.get
  let revised = false
  const race = t.mock.method(table, 'get', async function (...args) {
    const row = await read.apply(this, args)
    if (args[0] === target.id && !revised) {
      revised = true
      await p.saveDocumentContent(target.id, 'The author replaced the ending.')
    }
    return row
  })
  await click(button('Open quote'))
  await waitFor(() => /changed while opening/.test(document.querySelector('.arc-toast')?.textContent ?? ''), 'An intervening source edit cancels navigation')
  assert.ok(host.querySelector('.chat-active'), 'Replaced source stays in Chat')
  race.mock.restore()
  await p.saveDocumentContent(target.id, prose)
  await click(button('Open quote'))
  const editor = await waitFor(() => host.querySelector('.story-editor .cm-editor'), 'Citation opens the scene editor')
  const view = EditorView.findFromDOM(editor)
  const expectedText = prose.replaceAll('\r\n', '\n')
  await waitFor(() => view.hasFocus && !view.state.selection.main.empty, 'CodeMirror focuses and selects the cited passage')
  assert.equal(view.state.doc.toString(), expectedText)
  assert.equal(view.state.selection.main.from, expectedText.lastIndexOf('Find the light.'))
  assert.equal(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to), 'Find the light.')
  assert.equal((await p.getEntity(target.id)).content, prose)
})

test('the toast opens an editable Note whose source link returns to the exact reply and survives source deletion', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book } = await p.createBook(initialAiSettings, 'Travel journal')
  const conversation = await chat.createChat(book.id, 'Travel questions')
  const original = '## The bridge\n\nDawn at the river.'
  await chat.createChatMessage(conversation, 'user', 'What happens first?')
  const reply = await chat.createChatMessage(conversation, 'assistant', original)
  await chat.createChatMessage(conversation, 'user', 'What comes next?')
  await chat.createChatMessage(conversation, 'assistant', 'A ferry arrives.')
  const { host, button } = await openWorkspaceChat(t, book, conversation)
  const save = await waitFor(() => host.querySelector('button[aria-label="Save to Notes"]'), 'First reply has a Notebook button')
  const composer = () => host.querySelector('textarea[aria-label="Chat message"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(composer(), 'Unsent question')
    composer().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(save)
  const open = await waitFor(() => document.querySelector('.arc-toast__action'), 'Saved to Notes offers Open')
  assert.equal(open.textContent, 'Open')
  assert.equal(composer().value, 'Unsent question')
  await click(open)
  const source = () => host.querySelector('.note-source-link')
  await waitFor(source, 'The Note has an original conversation link')
  assert.equal(source().textContent.trim(), 'Open original conversation')
  const noteView = () => EditorView.findFromDOM(host.querySelector('.story-editor .cm-editor'))
  const view = noteView()
  assert.equal(view.state.doc.toString(), original)
  const addition = ' A revised note.'
  await act(async () => view.dispatch({ changes: { from: original.length, insert: addition } }))
  const scrolls = []
  t.mock.method(dom.window.HTMLElement.prototype, 'scrollIntoView', function () { scrolls.push(this.dataset.messageId ?? 'other') })
  await click(source())
  await waitFor(() => scrolls.includes(reply.id), 'The link returns to the saved response')
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)))
  assert.equal(scrolls.at(-1), reply.id, 'Follow output cannot jump to the later response')
  assert.ok(!host.querySelector('input[aria-label="Find in chat"]'))
  assert.equal(composer().value, 'Unsent question')
  assert.equal((await p.getEntity(reply.id)).content, original)
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(button('notes', '.book-panel nav button'))
  await click(await waitFor(() => host.querySelector('.notes-panel .arc-resource-row__open'), 'The saved Note appears in the book'))
  await waitFor(source, 'The reopened Note still links to the response')
  await act(async () => chat.deleteChat(conversation.id))
  await waitFor(() => !source(), 'Deleting the source chat removes the obsolete link')
  assert.equal(noteView().state.doc.toString(), original + addition)
  assert.ok(noteView().contentDOM.isContentEditable || noteView().contentDOM.getAttribute('contenteditable') === 'true')
})

test('a Note links back to a parked answer once the current response finishes', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book } = await p.createBook(initialAiSettings, 'Beacon log')
  const conversation = await chat.createChat(book.id, 'The coast')
  const prompt = await chat.createChatMessage(conversation, 'user', 'Where?')
  const target = await chat.createChatMessage(conversation, 'assistant', 'At the lighthouse.')
  await p.createReplyNote(book.id, conversation.id, target.id, 'Beacon', target.content)
  const alternative = chat.prepareChatMessage(conversation, 'assistant', 'In the harbor.')
  await commitRegeneration(conversation, [prompt, target], target.id, [alternative])
  const { host, button } = await openWorkspaceBook(t, book)
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(button('notes', '.book-panel nav button'))
  await click(await waitFor(() => host.querySelector('.notes-panel .arc-resource-row__open'), 'Saved Note appears'))
  const source = () => host.querySelector('.note-source-link')
  await waitFor(source, 'The parked source is still linked')
  const finish = () => forgetConversation(book.id, conversation.id)
  t.after(() => act(async () => finish()))
  await act(async () => beginReply(createChatGenerationOwner(book.id, conversation.id)))
  await click(source())
  await waitFor(() => host.querySelector('.note-source-link + [role="alert"]')?.textContent.includes('current response'), 'Busy source explains why it cannot switch')
  assert.equal((await chat.listChatMessages(book.id, conversation.id)).at(-1).id, alternative.id)
  await act(async () => finish())
  const scrolls = []
  t.mock.method(dom.window.HTMLElement.prototype, 'scrollIntoView', function () { scrolls.push(this.dataset.messageId) })
  await click(source())
  await waitFor(() => scrolls.includes(target.id), 'The parked source is restored before scrolling')
  assert.equal((await chat.listChatMessages(book.id, conversation.id)).at(-1).id, target.id)
  await waitFor(() => host.querySelector('[aria-label="Next version"]'), 'The other version is still available')
})

async function typeValue(input, text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function askChat(t, host, button, from, to, scrollTop = 0) {
  const editor = await waitFor(() => host.querySelector('.story-editor .cm-editor'), 'Scene editor mounts')
  const view = EditorView.findFromDOM(editor)
  t.mock.method(view, 'coordsAtPos', () => new DOMRect(30, 180, 10, 18))
  await act(async () => { view.focus(); view.dispatch({ selection: { anchor: from, head: to } }) })
  const ask = await waitFor(() => button('Ask Chat', '.selection-tools button'), 'Selection offers Ask Chat')
  assert.ok(button('Rewrite…', '.selection-tools button'))
  const page = document.scrollingElement ?? document.documentElement
  page.scrollTop = scrollTop
  await click(ask)
  return waitFor(() => document.querySelector('.discussion-picker'), 'Discussion picker opens')
}

for (const change of ['promotion', 'edit', 'scene deletion', 'draft deletion']) {
  test('Illustrate selection keeps the original manuscript draft and handles a concurrent ' + change, async t => {
    await p.ensurePrototypeSeed('demo')
    const { book, scene } = await p.createBook(initialAiSettings, 'Illustrated voyage ' + change)
    const prefix = 'Beyond the harbor.\n\n'
    const prose = prefix + 'A green light.<!-- Private beat -->\n\nMira turns.'
    await p.saveDocumentContent(scene.id, prose)
    await media.saveMediaWorkspaceDraft({
      tab: 'gallery', gallery: { query: '', scope: 'book', limit: 40 },
      draft: { prompt: 'Other unfinished work', alias: '', size: '1024x1024', sources: [] },
    }, book.id)
    const { host, button } = await openWorkspaceBook(t, book)
    const editor = await waitFor(() => host.querySelector('.story-editor .cm-editor'), 'Manuscript opens')
    const view = EditorView.findFromDOM(editor)
    t.mock.method(view, 'coordsAtPos', () => new DOMRect(30, 180, 10, 18))
    await act(async () => { view.focus(); view.dispatch({ selection: { anchor: prose.length, head: prefix.length } }) })
    const action = await waitFor(() => button('Illustrate selection', '.selection-tools button'), 'Selection offers Illustrate')
    const page = document.scrollingElement ?? document.documentElement
    page.scrollTop = 73
    await act(async () => action.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true })))
    page.scrollTop = 0 // Simulate the keyboard closing before click.
    await click(action)
    const input = await waitFor(() => host.querySelector('textarea[aria-label="Media prompt"]'), 'Create opens with an editable prompt')
    assert.match(input.value, /A green light\.\n\nMira turns\./)
    const state = await media.loadMediaWorkspaceDraft(book.id)
    assert.equal(state.draft.sceneTarget.sceneId, scene.id)
    assert.equal(state.draft.sceneTarget.draftId, 'original')
    assert.equal(state.parked[0].prompt, 'Other unfinished work')
    assert.doesNotMatch(JSON.stringify(state), /Private beat|Beyond the harbor/)
    const db = await p.database()
    assert.equal(await db.table('imageJobs').where('bookId').equals(book.id).count(), 0)
    await click(host.querySelector('#image-tab-review'))
    // Simulate another tab writing without a local editor event.
    const table = db.table('entities')
    if (change === 'promotion') {
      await table.update(scene.id, { content: 'New main.', sceneDrafts: {
        main: { id: 'alternate', name: 'New ending' },
        alternatives: [{ id: 'original', name: 'Earlier', content: prose }],
      } })
    } else if (change === 'edit') await table.update(scene.id, { content: 'A new beginning.\n\n' + prose })
    else if (change === 'draft deletion') {
      await table.update(scene.id, { sceneDrafts: { main: { id: 'alternate', name: 'Same words' }, alternatives: [] } })
    } else await table.delete(scene.id)
    await click(host.querySelector('.image-workspace-header [aria-label="Back"]'))
    await waitFor(() => !host.querySelector('.image-workspace'), 'Back exits Media')
    if (change === 'promotion') {
      await waitFor(() => host.querySelector('.cm-discussion-passage'), 'Original draft selected')
      const current = EditorView.findFromDOM(host.querySelector('.story-editor .cm-editor'))
      assert.equal(current.state.selection.main.anchor, prose.length)
      assert.equal(current.state.selection.main.head, prefix.length)
      assert.equal(page.scrollTop, 73)
      assert.match(host.querySelector('[aria-label="Scene drafts"]').textContent, /Earlier/)
      assert.equal((await p.getEntity(scene.id)).content, 'New main.')
    } else if (change === 'edit') {
      await waitFor(() => document.body.textContent.includes('Passage changed'), 'Changed quotation is explained')
      const current = EditorView.findFromDOM(host.querySelector('.story-editor .cm-editor'))
      assert.equal(current.state.selection.main.empty, true)
      assert.match(current.state.doc.toString(), /^A new beginning/)
    } else {
      await waitFor(() => document.body.textContent.includes('Passage unavailable'), 'Missing scene is explained')
      assert.ok(!host.querySelector('.story-editor .cm-editor'), 'No unrelated scene opens')
    }
  })
}

test('Storyboard opens an alternate manuscript without promoting it and returns to the selected row', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book, scene } = await p.createBook(initialAiSettings, 'Storyboard navigation')
  await p.updateEntityAtomically(scene.id, row => ({
    ...row, content: 'First ending.', sceneDrafts: {
      main: { id: 'original', name: 'Original' },
      alternatives: [{ id: 'north', name: 'North', content: 'Northward.' }],
    },
  }))
  const { host, button } = await openWorkspaceBook(t, book)
  const modal = window.HTMLDialogElement.prototype
  if (!modal.showModal) {
    modal.showModal = function () { this.setAttribute('open', '') }
    modal.close = function () { this.removeAttribute('open') }
    t.after(() => { delete modal.showModal; delete modal.close })
  }
  await click(host.querySelector('[aria-label="Open Media"]'))
  await click(await waitFor(() => button('Storyboard'), 'Gallery offers Storyboard'))
  const row = () => host.querySelector(`[data-scene="${scene.id}"]`)
  const panel = () => host.querySelector('.image-workspace-content')
  await waitFor(row, 'Storyboard loads the scene')
  panel().scrollTop = 118
  await click(row())
  const draft = await waitFor(() => document.querySelector('select[aria-label="Scene draft"]'), 'Scene artwork lists both drafts')
  await act(async () => { draft.value = 'north'; draft.dispatchEvent(new Event('change', { bubbles: true })) })
  await click([...document.querySelectorAll('dialog button')].find(item => item.textContent.trim() === 'Open manuscript'))
  const back = await waitFor(() => !window.history.state?.arcMedia && !panel() && button('Return to storyboard'), 'Manuscript offers a way back')
  const view = EditorView.findFromDOM(host.querySelector('.story-editor .cm-editor'))
  assert.equal(view.state.doc.toString(), 'Northward.')
  assert.equal((await p.getEntity(scene.id)).content, 'First ending.')
  await click(back)
  await waitFor(row, 'Returning to Gallery restores Storyboard')
  assert.equal(panel().scrollTop, 118)
  assert.equal(document.activeElement?.dataset.scene, scene.id)
})

test('Ask Chat filters recent conversations by book, preserves an existing draft and quotes only prose', async t => {
  await p.ensurePrototypeSeed('demo')
  const other = await p.createBook(initialAiSettings, 'Another manuscript')
  await chat.createChat(other.book.id, 'Foreign chat')
  const { book, scene, chapter } = await p.createBook(initialAiSettings, 'Choosing conversations')
  const prose = 'Blue sky. <!-- Private comment -->\n\n<!--arc:block {"id":"b","type":"beat","text":"Hidden beat"}-->\n\nGreen sea.'
  await p.saveDocumentContent(scene.id, prose)
  const older = await chat.createChat(book.id, 'Weather ideas')
  await (await p.database()).table('entities').update(older.id, { updatedAt: 1 })
  const latest = await chat.createChat(book.id, 'At sea')
  await chat.createChatMessage(latest, 'user', 'Hello')
  const key = drafts.draftKey(book.id, older.id)
  drafts.writeDraft(key, 'An unfinished question', null)
  const { host, button } = await openWorkspaceBook(t, book)
  const picker = await askChat(t, host, button, 0, prose.length)
  const rows = () => [...picker.querySelectorAll('.discussion-conversation')]
  await waitFor(() => rows().length === 2, 'Only conversations from this book appear')
  assert.match(rows()[0].textContent, /At sea/)
  await typeValue(picker.querySelector('input'), 'weather')
  await waitFor(() => rows().length === 1, 'Search filters the conversations')
  assert.match(rows()[0].textContent, /Weather ideas/)
  await click(rows()[0])
  const quote = await waitFor(() => host.querySelector('.passage-quote'), 'An existing chat receives an unsent passage')
  const composer = () => host.querySelector('textarea[aria-label="Chat message"]')
  assert.equal(composer().value, 'An unfinished question')
  assert.ok(quote.textContent.includes(scene.title) && quote.textContent.includes(chapter.title))
  await click(quote.querySelector('.passage-quote__toggle'))
  assert.match(quote.textContent, /Blue sky[\s\S]*Green sea/)
  assert.doesNotMatch(JSON.stringify(drafts.readDraft(key)), /Private comment|Hidden beat|arc:block/)
  assert.equal(drafts.readDraft(key).discussion.wordCount, 4)
  await click(quote.querySelector('[aria-label="Remove passage"]'))
  assert.ok(!host.querySelector('.passage-quote'))
  assert.equal(composer().value, 'An unfinished question')
  assert.equal(drafts.readDraft(key).discussion, undefined)
  assert.equal((await chat.listChatMessages(book.id, older.id)).length, 0)
})

test('a new discussion returns to the selected words and Arc prompt, then reports edits without selecting stale text', async t => {
  await p.ensurePrototypeSeed('demo')
  const settings = { ...ai.copyAiSettings(initialAiSettings), provider: 'fake', mainModel: 'fake/test', mainModelContextLength: 100000 }
  const { book, scene } = await p.createBook(settings, 'Returning to a selection')
  await assignBookTestProfiles({ persistence: p, ai, profiles }, book.id, settings)
  const prefix = 'Silence.\n\n', selected = 'The lamp faded.', prose = prefix + selected
  await p.saveDocumentContent(scene.id, prose)
  const { host, button } = await openWorkspaceBook(t, book)
  const prompt = () => host.querySelector('textarea[aria-label="generation prompt"]')
  await typeValue(await waitFor(prompt, 'Arc drawer is ready'), 'Keep the suspense')
  const page = document.scrollingElement ?? document.documentElement
  const picker = await askChat(t, host, button, prefix.length, prose.length, 90)
  await click([...picker.querySelectorAll('button')].find(row => row.textContent.trim() === 'New chat'))
  await waitFor(() => host.querySelector('.passage-quote'), 'New chat opens with a passage')
  const [conversation] = await chat.listChats(book.id)
  assert.equal((await chat.listChatMessages(book.id, conversation.id)).length, 0)
  await typeValue(host.querySelector('textarea[aria-label="Chat message"]'), 'How is the pacing?')
  await click(host.querySelector('[aria-label="Send"]'))
  await waitFor(() => host.querySelector('.chat-answer-tools'), 'The fake provider finishes')
  const original = (await chat.listChatMessages(book.id, conversation.id))[0]
  assert.equal(original.discussion.text, selected)
  assert.equal(original.discussion.draftId, 'original')
  assert.equal(original.discussion.scrollTop, 90)
  page.scrollTop = 0
  await click(button('Open in manuscript'))
  const editor = await waitFor(() => host.querySelector('.story-editor .cm-editor'), 'Quotation opens the manuscript')
  const view = EditorView.findFromDOM(editor)
  await waitFor(() => editor.querySelector('.cm-discussion-passage'), 'Original selection is highlighted')
  assert.equal(page.scrollTop, 90)
  const range = view.state.selection.main
  assert.equal(view.state.sliceDoc(range.from, range.to), selected)
  assert.equal(prompt().value, 'Keep the suspense')
  assert.equal((await p.getEntity(scene.id)).content, prose)
  const replacement = 'The door opened.'
  await act(async () => view.dispatch({ changes: { from: range.from, to: range.to, insert: replacement } }))
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(button('chat', '.book-panel nav button'))
  await click(await waitFor(() => host.querySelector('.chat-sidebar-list .arc-resource-row__open'), 'Reopen discussion'))
  await click(await waitFor(() => button('Open in manuscript'), 'Saved message retains its return link'))
  await waitFor(() => [...document.querySelectorAll('.arc-toast')].some(item => /Passage changed/.test(item.textContent)), 'Source change is explained')
  const current = EditorView.findFromDOM(await waitFor(() => host.querySelector('.story-editor .cm-editor'), 'Changed scene opens'))
  assert.equal(current.state.doc.toString(), prefix + replacement)
  assert.ok(current.state.selection.main.empty, 'A stale offset must not select unrelated words')
  assert.equal((await p.getEntity(original.id)).discussion.text, selected)
})

for (const missing of [false, true]) {
  test('a discussion of ' + (missing ? 'a deleted alternate stays in Chat' : 'an identical alternate returns to that draft'), async t => {
    await p.ensurePrototypeSeed('demo')
    const { book, scene, chapter } = await p.createBook(initialAiSettings, 'Draft discussion ' + missing)
    const text = 'At the harbor.'
    const draftId = 'north'
    await p.updateEntityAtomically(scene.id, row => ({
      ...row, content: text, sceneDrafts: {
        main: { id: 'original', name: 'Original' },
        alternatives: missing ? [] : [{ id: draftId, name: 'North', content: text }],
      },
    }))
    const conversation = await chat.createChat(book.id, 'Compare routes')
    await chat.createChatMessage(conversation, 'user', 'How is the pacing?', {
      discussion: { bookId: book.id, sceneId: scene.id, draftId, chapterTitle: chapter.title, sceneTitle: scene.title,
        from: 0, to: text.length, text, wordCount: 3, scrollTop: 0 },
    })
    const { host, button } = await openWorkspaceChat(t, book, conversation)
    await click(await waitFor(() => button('Open in manuscript'), 'Saved discussion is visible'))
    if (missing) {
      await waitFor(() => document.body.textContent.includes('This draft no longer exists.'), 'The deleted draft is explained')
      assert.ok(host.querySelector('.passage-quote'))
      assert.ok(!host.querySelector('.story-editor .cm-editor'))
    } else {
      await waitFor(() => host.querySelector('.cm-discussion-passage'), 'The passage is highlighted')
      assert.match(host.querySelector('[aria-label="Scene drafts"]')?.textContent ?? '', /North/)
    }
    assert.equal((await p.getEntity(scene.id)).content, text)
  })
}
