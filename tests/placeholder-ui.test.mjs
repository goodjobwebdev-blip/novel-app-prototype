import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/' })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event', 'localStorage']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
window.HTMLDialogElement.prototype.close = function () { this.open = false }
const directory = mkdtempSync(new URL('../node_modules/.placeholder-ui-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/ui.mjs'
buildSync({
  stdin: {
    contents: "export { default as Sheet } from './PlaceholderSheet'; export { default as Outline } from './PlaceholderOutline'; export { findPlaceholders } from './placeholders'",
    resolveDir: new URL('../src/features/placeholders/', import.meta.url).pathname,
  },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { createElement, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { Sheet, Outline, findPlaceholders } = await import(pathToFileURL(outfile))

const book = { id: 'b', type: 'book', title: 'The Shore', worldId: 'w' }
const scene = { id: 'one', bookId: book.id, parentId: 'c', order: 0, type: 'scene', title: 'Arrival', content: 'Rain fell. She entered <!--private-->[[inn]]. She left [[inn]].' }
const entities = [
  { id: 'c', type: 'chapter', bookId: book.id, parentId: book.id }, scene,
  { ...scene, id: 'two', order: 1, title: 'Escape', content: 'Back to [[inn]] with [[stranger]].' },
  { ...scene, id: 'other', bookId: 'other' },
]
const [item] = findPlaceholders(scene.content)
const snapshot = { document: scene.content, from: item.from, to: item.to, text: item.raw }
const capture = { bookId: book.id, document: scene, snapshot }
const entry = { id: 'local', type: 'codexEntry', bookId: book.id, title: 'Lantern House', category: 'Place' }
const entries = [entry, { ...entry, bookId: 'w', worldId: 'w', id: 'world', title: 'The Crown' },
  { ...entry, id: 'foreign', bookId: 'other' }, { ...entry, id: 'archived', archivedAt: 1 }, { ...entry, id: 'hidden', hiddenInBook: true }]

async function mount(t, component, props) {
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(component, props)))
  return root
}

async function sheet(t, extra = {}) {
  const edits = []
  const onClose = t.mock.fn()
  const onSuggest = t.mock.fn(async () => ['Fox', 'Crow', 'Bird', 'Horse', 'Ram'])
  const root = await mount(t, Sheet, { book, capture, item, entities, entries, onApply: edit => edits.push(edit), onClose, onSuggest, ...extra })
  return { edits, onClose, onSuggest, root }
}

async function click(label) {
  const target = Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === label)
  assert.ok(target && !target.disabled, 'Expected enabled button ' + label)
  await act(async () => target.click())
}

async function type(input, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('the sheet only requests suggestions on tap and previews a choice before applying it', async t => {
  const { edits, onClose, onSuggest } = await sheet(t)
  assert.equal(document.querySelector('.placeholder-sentence').textContent, 'She entered inn.')
  assert.equal(onSuggest.mock.callCount(), 0)
  await click('Suggest')
  assert.equal(onSuggest.mock.callCount(), 1)
  assert.equal(document.querySelectorAll('[aria-label="Suggestions"] button').length, 5)
  await click('Fox')
  assert.equal(document.querySelectorAll('input')[1].value, 'Fox')
  assert.equal(edits.length, 0)
  await click('Replace')
  assert.deepEqual(edits, [{ kind: 'resolve', text: 'Fox', origin: 'ai' }])
  assert.equal(onClose.mock.callCount(), 1)
})

test('insertion and description editing never request suggestions', async t => {
  const at = { ...snapshot, from: snapshot.to, text: '' }
  const { edits, onSuggest } = await sheet(t, { item: undefined, capture: { ...capture, snapshot: at } })
  await type(document.querySelector('input'), 'destination')
  await click('Insert placeholder')
  assert.deepEqual(edits, [{ kind: 'describe', description: 'destination' }])
  assert.equal(onSuggest.mock.callCount(), 0)
})

test('editing a description keeps the original marker available until the change is saved', async t => {
  const { edits, onSuggest } = await sheet(t)
  await type(document.querySelector('input'), 'harbor inn')
  assert.equal(edits.length, 0)
  await click('Save description')
  assert.deepEqual(edits, [{ kind: 'describe', description: 'harbor inn' }])
  assert.equal(onSuggest.mock.callCount(), 0)
})

test('Link to Codex offers visible names in this book and its linked world', async t => {
  const { edits, onSuggest } = await sheet(t)
  const select = document.querySelector('select[aria-label="Link to Codex"]')
  assert.deepEqual(Array.from(select.options, option => option.value), ['', 'local', 'world'])
  await act(async () => { select.value = 'world'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  assert.deepEqual(edits, [{ kind: 'resolve', text: 'The Crown', origin: 'writer' }])
  assert.equal(onSuggest.mock.callCount(), 0)
})

test('Remove requests deletion of only the tapped marker', async t => {
  const { edits } = await sheet(t)
  await click('Remove')
  assert.deepEqual(edits, [{ kind: 'resolve', text: '', origin: 'writer' }])
})

test('cancel leaves the manuscript intact and only confirmation submits the current book plan', async t => {
  const { edits, onClose, onSuggest } = await sheet(t)
  await type(document.querySelectorAll('input')[1], 'The Ship')
  await click('Replace all')
  assert.match(document.querySelector('dialog').textContent, /3 occurrences in 2 scenes/)
  await click('Cancel')
  assert.equal(edits.length, 0)
  assert.equal(onClose.mock.callCount(), 0)
  await click('Replace all')
  await click('Confirm replacement')
  assert.equal(edits.length, 1)
  assert.equal(edits[0].kind, 'all')
  assert.deepEqual(edits[0].plan.changes.map(change => change.sceneId), ['one', 'two'])
  assert.equal(onSuggest.mock.callCount(), 0)
})

test('closing a sheet cancels an outstanding request without applying late suggestions', async t => {
  let signal, finish
  const { root, edits } = await sheet(t, { onSuggest: (_, current) => {
    signal = current
    return new Promise(resolve => { finish = resolve })
  } })
  await click('Suggest')
  await act(async () => root.render(null))
  assert.equal(signal.aborted, true)
  await act(async () => finish(['Late']))
  assert.equal(edits.length, 0)
})

test('Outline groups by scene, filters counts and navigates to the second of identical markers', async t => {
  const visited = []
  await mount(t, Outline, { bookId: book.id, entities, onNavigate: (scene, occurrence) => visited.push([scene.id, occurrence.from]) })
  const details = document.querySelector('details')
  assert.match(details.querySelector('summary').textContent, /4 unresolved/)
  await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')) })
  assert.deepEqual(Array.from(details.querySelectorAll('h3'), el => el.textContent), ['Arrival (2)', 'Escape (2)'])
  assert.doesNotMatch(details.textContent, /private/)
  await type(details.querySelector('input'), 'INN')
  assert.equal(details.querySelector('[role="status"]').textContent, '3 of 4 unresolved')
  await act(async () => details.querySelectorAll('button')[1].click())
  assert.deepEqual(visited, [['one', scene.content.lastIndexOf('[[inn]]')]])
  await type(details.querySelector('input'), 'missing')
  assert.equal(details.querySelectorAll('button').length, 0)
})
