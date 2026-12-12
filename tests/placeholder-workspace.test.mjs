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
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false }
dom.window.HTMLElement.prototype.scrollIntoView = () => {}

const directory = mkdtempSync(new URL('../node_modules/.workspace-placeholder-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
buildSync({
  stdin: { contents: `
    export { default as Workspace } from './src/app/Workspace'
    export * as p from './src/data/persistence'
    export { initialAiSettings } from './src/shared/ai/ai-settings'
  `, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, platform: 'node', packages: 'external', format: 'esm', jsx: 'automatic',
  outfile: `${directory}/workspace.mjs`, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { Workspace, p, initialAiSettings } = await import(pathToFileURL(`${directory}/workspace.mjs`))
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


const { undo, redo } = await import('@codemirror/commands')
const button = (label, selector = 'button') => [...document.querySelectorAll(selector)].find(row => row.textContent.trim() === label)
const editor = () => {
  const element = document.querySelector('.story-editor .cm-editor')
  return element && EditorView.findFromDOM(element)
}
const source = () => editor()?.state.doc.toString()
async function input(field, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('scene creation tools, exact Outline navigation, confirmed replacements and book-wide history work together', async t => {
  await p.ensurePrototypeSeed('demo')
  const { book, scene, chapter } = await p.createBook(initialAiSettings, 'Placeholder navigation')
  const other = await p.createStructuralEntity('scene', book.id, chapter.id, 'Arrival')
  const first = 'Start [[inn]].\nReturn to [[inn]] with [[who]].'
  const last = 'At dawn. '
  await p.saveDocumentContent(scene.id, first.replace('\n', '\r\n'))
  await p.saveDocumentContent(other.id, last)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { try { await act(async () => root.unmount()) } finally { host.remove() } })
  await act(async () => root.render(React.createElement(Workspace)))
  await click(await waitFor(() => [...host.querySelectorAll('.library-book')].find(row => row.textContent.includes(book.title)), 'Book appears'))
  await waitFor(() => source() === last, 'Last scene opens')
  await act(async () => editor().dispatch({ selection: { anchor: last.length } }))
  await click(host.querySelector('[aria-label="Open Generate actions"]'))
  await click(button('Insert placeholder', '.generation-action-row'))
  await input(document.querySelector('.placeholder-sheet input'), 'inn')
  await click(button('Insert placeholder', '.placeholder-sheet button'))
  await waitFor(() => source() === last + '[[inn]]', 'Menu inserts at the caret')
  // JSDOM has no layout. Give the selection menu a measurable caret.
  t.mock.method(editor(), 'coordsAtPos', () => new DOMRect(30, 180, 10, 18))
  await act(async () => editor().dispatch({ selection: { anchor: 3, head: 7 } }))
  await click(await waitFor(() => button('Rewrite…', '.selection-tools button'), 'Selection tools available'))
  await click(button('Convert to placeholder'))
  const converted = 'At [[dawn]]. [[inn]]'
  await waitFor(() => source() === converted, 'Conversion wraps the selection')
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(button('outline', '.book-panel nav button'))
  const outline = await waitFor(() => host.querySelector('.placeholder-outline'), 'Outline lists placeholders')
  assert.match(outline.querySelector('summary').textContent, /5 unresolved/)
  await click(outline.querySelector('summary'))
  await waitFor(() => outline.querySelectorAll('.placeholder-results button').length === 5, 'Expanded occurrence groups')
  await click(outline.querySelectorAll('.placeholder-results button')[1])
  await waitFor(() => source() === first && editor().state.selection.main.from === first.lastIndexOf('[[inn]]'), 'Navigates to the second match in another scene')
  assert.equal((await p.getEntity(other.id)).content, converted)
  await click(host.querySelectorAll('.cm-manuscript-placeholder')[1])
  await input(document.querySelectorAll('.placeholder-sheet input')[1], 'The Ship')
  await click(button('Replace all'))
  await click(button('Cancel', '.placeholder-sheet button'))
  assert.equal(source(), first)
  assert.equal((await p.getEntity(other.id)).content, converted)
  await click(button('Replace all'))
  await click(button('Confirm replacement'))
  const resolved = first.replaceAll('[[inn]]', 'The Ship')
  await waitFor(() => source() === resolved && !document.querySelector('.placeholder-sheet'), 'Confirmed replacement reaches editor')
  assert.equal((await p.getEntity(other.id)).content, 'At [[dawn]]. The Ship')
  assert.equal((await p.getEntity(scene.id)).content.replace(/\r\n/g, '\n'), resolved)
  await click(host.querySelector('[aria-label="Open book workspace"]'))
  await click(host.querySelector('.placeholder-outline summary'))
  await click(await waitFor(() => host.querySelector('.placeholder-results button'), 'Remaining markers appear'))
  await waitFor(() => editor().state.selection.main.from === resolved.indexOf('[[who]]'), 'Active scene uses normalized line endings after replace all')
  await act(async () => { undo(editor()) })
  await waitFor(() => source() === first, 'Undo restores all occurrences in one step')
  assert.equal((await p.getEntity(other.id)).content, converted)
  await act(async () => { redo(editor()) })
  await waitFor(() => source() === resolved, 'Redo reapplies only the confirmed matches')
  assert.equal((await p.getEntity(other.id)).content, 'At [[dawn]]. The Ship')
})
