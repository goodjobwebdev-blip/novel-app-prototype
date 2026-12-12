import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLDialogElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'Node', 'Text', 'MutationObserver', 'Window', 'DOMRect', 'Range', 'Event', 'CustomEvent']) globalThis[key] = dom.window[key]
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
Range.prototype.getClientRects = () => []
Range.prototype.getBoundingClientRect = () => new DOMRect()
HTMLElement.prototype.scrollIntoView = () => {}
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }

const directory = mkdtempSync(new URL('../node_modules/.character-navigation-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
buildSync({
  stdin: { contents: `
    export { default as Workspace } from './src/app/Workspace'
    export * as p from './src/data/persistence'
    export { default as CharacterTimeline } from './src/features/character-timeline/CharacterTimeline'
    export { saveCodexCheckpoints } from './src/features/codex/codex-timeline-service'
    export { initialAiSettings } from './src/shared/ai/ai-settings'
    export { createWorld, setBookWorld } from './src/features/worlds/world-service'
    export { ttsCacheDatabase } from './src/features/speech/tts-cache'
    export { metadataValues } from './src/features/chat/chat-management-schema'
  `, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile: `${directory}/workspace.mjs`, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, CharacterTimeline, saveCodexCheckpoints, initialAiSettings, createWorld, setBookWorld, metadataValues, ttsCacheDatabase } = await import(pathToFileURL(`${directory}/workspace.mjs`))
const db = await p.database()
after(() => db.close())
const cache = await ttsCacheDatabase()
after(() => cache?.close())
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')

const find = (selector, label) => [...document.querySelectorAll(selector)].find(node => node.textContent.trim() === label)
const editor = () => EditorView.findFromDOM(document.querySelector('.story-editor .cm-editor'))
async function waitFor(get, description) {
  for (let i = 0; i < 200; i++) {
    const value = get()
    if (value) return value
    await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  }
  const failure = document.querySelector('dialog.character-timeline [role="alert"]')?.textContent
  assert.fail(failure ? description + ' — ' + failure : description)
}
async function click(get, description) {
  const button = await waitFor(() => {
    const target = get()
    return target && !target.disabled && target
  }, description)
  await act(async () => button.click())
}

test('timeline opens the exact scene in a related book and restores the filtered view without losing edits', async t => {
  await p.ensurePrototypeSeed('demo')
  const world = await createWorld('Passages')
  const series = await p.createSeries('Voyage')
  const first = await p.createBook(initialAiSettings, 'Departure')
  const second = await p.createBook(initialAiSettings, 'Arrival')
  const entry = await p.createCodexEntry(world.id, 'Mara')
  for (const [index, { book, scene }] of [first, second].entries()) {
    await setBookWorld(book.id, world.id)
    await p.updateBookMetadata(book.id, { ...metadataValues(book), seriesId: series.id, seriesOrder: String(index + 1) })
    await p.saveOutlinePlan(book.id, scene.id, { planCharacterIds: [entry.id] })
  }
  await p.renameEntity(second.scene.id, 'Harbor')
  await p.saveDocumentContent(second.scene.id, 'The ship docked.')
  // Ordinary Book navigation defaults to the last scene. Titles are not unique.
  await p.createStructuralEntity('scene', second.book.id, second.chapter.id, 'Harbor')

  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(Workspace)))
  const openPanel = () => click(() => document.querySelector('[aria-label="Open book workspace"]'), 'Book workspace opens')
  await click(() => [...document.querySelectorAll('.library-book')].find(row => row.querySelector('strong')?.textContent === first.book.title), 'First book listed')
  await openPanel()
  await click(() => find('.book-panel nav button', 'codex'), 'Codex tab available')
  await click(() => document.querySelector('.codex-dashboard-entry .arc-resource-row__open'), 'Shared character listed')
  const launch = () => find('.story-editor button', 'Timeline')
  await waitFor(() => launch() && document.querySelector('.story-editor .cm-editor'), 'Character article opens')
  await act(async () => editor().dispatch({ changes: { from: 0, insert: 'Knows the harbor.' } }))
  await click(launch, 'Timeline enabled')

  const appearances = () => find('dialog.character-timeline [role="radio"]', 'Appearances')
  const otherBook = () => [...document.querySelectorAll('dialog.character-timeline .plan-scene-toggle')].find(row => row.textContent.includes('Harbor'))
  await click(appearances, 'Appearance filter available')
  await click(otherBook, 'Related scene listed')
  document.querySelector('dialog.character-timeline').scrollTop = 137
  await click(() => find('dialog.character-timeline button', 'Open in editor'), 'Open related scene')
  await waitFor(() => document.querySelector('.scene-title')?.textContent === 'Harbor' && !document.querySelector('dialog.character-timeline[open]'), 'Scene editor replaces the timeline')
  assert.equal((await p.getEntity(entry.id)).content, 'Knows the harbor.')
  assert.equal(editor().state.doc.toString(), 'The ship docked.')
  assert.equal((await p.getBookContextSettings(second.book.id)).lastOpenedSceneId, second.scene.id)

  await act(async () => editor().dispatch({ changes: { from: editor().state.doc.length, insert: ' Mara waved.' } }))
  await openPanel()
  await click(() => document.querySelector('[aria-label="Return to character timeline"]'), 'Panel offers a return to the timeline')
  await waitFor(() => otherBook() && document.querySelector('dialog.character-timeline')?.scrollTop === 137, 'Timeline restores its scroll position after editing')
  assert.equal(appearances().getAttribute('aria-checked'), 'true')
  assert.equal(otherBook().getAttribute('aria-expanded'), 'true')
  assert.equal((await p.getEntity(second.scene.id)).content, 'The ship docked. Mara waved.')
})

test('filter, preview, compare, edit and dismiss without changing prose or exposing a newly protected future', async t => {
  const { book, chapter, scene } = await p.createBook(initialAiSettings, 'Timeline interactions')
  const entry = await p.createCodexEntry(book.id, 'Kai')
  await p.updateCodexAutoIncludeTriggers(entry.id, ['Kai'])
  await p.saveDocumentContent(entry.id, 'At home')
  await p.saveDocumentContent(scene.id, 'Kai left. <!--private-->')
  const later = await p.createStructuralEntity('scene', book.id, chapter.id, 'SECRET scene')
  await p.saveOutlinePlan(book.id, later.id, { planCharacterIds: [entry.id] })
  await saveCodexCheckpoints(book.id, entry.id, [], [{
    id: 'moved', anchorBookId: book.id, sceneId: scene.id, label: 'Move', content: 'At sea', revision: 1,
  }])
  const request = { bookId: book.id, entryId: entry.id, currentSceneId: scene.id }
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = () => act(async () => root.render(createElement(CharacterTimeline, { request, onClose: () => root.render(null) })))
  const text = () => document.querySelector('dialog')?.textContent ?? ''
  const rows = () => [...document.querySelectorAll('dialog .plan-scene-toggle')]
  const tap = label => click(() => find('dialog button', label), label)
  const type = value => act(async () => {
    const field = document.querySelector('dialog textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await render()
  await waitFor(() => rows().length === 3, 'Timeline populated')
  assert.match(text(), /2 appearances · 1 checkpoint/)
  assert.equal(document.querySelectorAll('dialog [aria-current="step"]').length, 2)
  assert.equal(document.querySelectorAll('dialog [data-future]').length, 1)
  await tap('Checkpoints')
  assert.equal(rows().length, 1)
  await click(() => rows()[0], 'Checkpoint')
  assert.match(text(), /Changes since baseline/)
  assert.equal(document.querySelector('dialog del')?.textContent, 'home')
  assert.equal(document.querySelector('dialog ins')?.textContent, 'sea')
  await tap('Scene preview')
  assert.match(text(), /Kai left/)
  assert.doesNotMatch(text(), /private/)
  await tap('Add note')
  await type('Watch the tide')
  await tap('Save note')
  await waitFor(() => document.querySelector('dialog .character-note')?.textContent === 'Watch the tide', 'Note saved')
  assert.equal((await p.getEntity(scene.id)).characterEventNotes[0].text, 'Watch the tide')
  await tap('Edit note')
  await type('Revisit at dawn')
  await tap('Save note')
  await waitFor(() => document.querySelector('dialog .character-note')?.textContent === 'Revisit at dawn', 'Edit saved')
  assert.equal((await p.getEntity(scene.id)).characterEventNotes[0].text, 'Revisit at dawn')
  await tap('All events')
  assert.equal(rows().length, 3)
  await click(() => rows()[0], 'Automatic appearance')
  t.mock.method(window, 'confirm', () => true)
  await tap('Hide appearance')
  await waitFor(() => rows().length === 2, 'Hidden appearance removed')
  await click(() => document.querySelector('dialog [aria-label="Back to workspace"]'), 'Back to workspace')
  await render()
  await waitFor(() => rows().length === 2, 'Dismissal persists')
  await click(() => rows()[0], 'Reopen checkpoint')
  assert.match(text(), /Revisit at dawn/)
  const settings = await p.getBookContextSettings(book.id)
  settings.profiles.codex.loreAtCurrentScene = true
  settings.lastOpenedSceneId = scene.id
  await act(async () => { await p.saveBookContextSettings(book.id, settings) })
  await waitFor(() => text().includes('0 appearances'), 'Cutoff reapplied')
  assert.doesNotMatch(text(), /SECRET/)
  assert.equal((await p.getEntity(scene.id)).content, 'Kai left. <!--private-->')
})
