import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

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
    export { initialAiSettings } from './src/shared/ai/ai-settings'
  `, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile: `${directory}/workspace.mjs`, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, chat, initialAiSettings } = await import(pathToFileURL(`${directory}/workspace.mjs`))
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

async function openWorkspaceChat(t, book, conversation) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  await act(async () => root.render(React.createElement(Workspace)))
  const button = (label, selector = 'button') => [...host.querySelectorAll(selector)].find(row => row.textContent === label)
  await click(await waitFor(() => [...host.querySelectorAll('.library-book')].find(row => row.textContent.includes(book.title)), 'Library loads the book'))
  await click(await waitFor(() => host.querySelector('[aria-label="Open book workspace"]'), 'Book opens'))
  await click(button('chat', '.book-panel nav button'))
  await click(await waitFor(() => [...host.querySelectorAll('.chat-sidebar-list .arc-resource-row__open')].find(row => row.textContent.includes(conversation.title)), 'Chat list loads'))
  return { host, button }
}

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
