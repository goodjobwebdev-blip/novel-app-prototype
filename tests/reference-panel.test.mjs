import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<main id="root"></main>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const name of ['window', 'document', 'Element', 'HTMLElement', 'HTMLDialogElement', 'Node', 'CustomEvent', 'Event', 'localStorage']) {
  Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
HTMLElement.prototype.setPointerCapture = function () {}
HTMLElement.prototype.releasePointerCapture = function () {}
HTMLDialogElement.prototype.showModal = function () { this.open = true }
HTMLDialogElement.prototype.close = function () { this.open = false }

const directory = mkdtempSync(new URL('../node_modules/.reference-panel-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/panel.mjs'
buildSync({
  stdin: {
    contents: "export { ReferencePanel } from './features/editor/ReferencePanel'; export { database } from './data/persistence'",
    resolveDir: new URL('../src/', import.meta.url).pathname,
  },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement, useState } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ReferencePanel, database } = await import(pathToFileURL(outfile))
const db = await database()
after(() => db.close())

const note = {
  entryId: 'n', kind: 'note', title: 'The expedition', category: 'Note',
  summary: 'A **short** route', content: '## Map\n\n- Turn west\n- Cross the river',
}
const entry = {
  entryId: 'e', kind: 'codexEntry', title: 'Haven', category: 'City',
  summary: 'The **old port**', content: '## Docks\n\n| Berth | Status |\n| --- | --- |\n| 1 | Empty |',
}
const panel = () => document.querySelector('.reference-panel')
const handle = () => panel()?.querySelector('[role="slider"]')
const height = () => Number(handle()?.getAttribute('aria-valuenow'))

function mount(t) {
  localStorage.clear()
  const opened = []
  function Workspace({ reference }) {
    const [pinned, setPinned] = useState(false)
    const [visible, setVisible] = useState(true)
    return createElement('div', null,
      visible && createElement(ReferencePanel, {
        reference, pinned, onPinnedChange: setPinned, onClose: () => setVisible(false),
        onOpen: () => opened.push(reference.entryId),
      }),
      createElement('article', { onClick: () => setVisible(true) }, 'Manuscript'))
  }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  return {
    render: reference => act(async () => root.render(createElement(Workspace, { reference }))),
    opened,
  }
}

async function click(name) {
  const button = [...panel().querySelectorAll('button')].find(item =>
    item.getAttribute('aria-label') === name || item.textContent.trim() === name)
  assert.ok(button, 'Missing button ' + name)
  await act(async () => button.click())
}

async function key(key) {
  await act(async () => {
    handle().dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }))
  })
}

async function pointer(node, type, clientY) {
  await act(async () => {
    node.dispatchEvent(new window.PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'touch', isPrimary: true, clientY,
    }))
  })
}

async function drag(from, to) {
  const node = handle()
  await pointer(node, 'pointerdown', from)
  await pointer(node, 'pointermove', to)
  await pointer(node, 'pointerup', to)
}

test('the sheet snaps to three heights, remembers its size and dismisses on a downward swipe', async t => {
  const view = mount(t)
  await view.render(note)
  assert.equal(height(), 50)
  await key('Home')
  assert.equal(height(), 25)
  assert.equal(panel().querySelector('.reference-panel__body strong')?.textContent, 'short')
  await drag(window.innerHeight * .75, window.innerHeight * .50)
  assert.equal(height(), 50)
  await key('End')
  assert.equal(height(), 85)
  assert.equal(panel().querySelector('.reference-panel__body h2')?.textContent, 'Map')
  assert.equal(panel().querySelectorAll('li').length, 2)
  await click('Close reference')
  assert.ok(!panel())
  await act(async () => document.querySelector('article').click())
  assert.equal(height(), 85)
  await key('Home')
  await drag(550, 800)
  assert.ok(!panel(), 'Swiping down from Compact dismisses the floating sheet')
})

test('pinning keeps the panel beside the manuscript and replacing the source updates both Markdown views', async t => {
  const view = mount(t)
  await view.render(note)
  await key('Home')
  assert.equal(panel().getAttribute('role'), 'dialog')
  await click('Pin reference')
  const manuscript = document.querySelector('article')
  await pointer(manuscript, 'pointerdown', 320)
  assert.ok(document.querySelector('#root .reference-panel[role="region"]'))
  await drag(window.innerHeight * .25, window.innerHeight * .50)
  assert.equal(height(), 50, 'A pinned panel expands downward')
  panel().querySelector('.reference-panel__scroll').scrollTop = 90
  await view.render(entry)
  assert.equal(panel().querySelector('.reference-panel__scroll').scrollTop, 0)
  assert.equal(document.querySelectorAll('.reference-panel').length, 1)
  assert.equal(panel().getAttribute('role'), 'region')
  assert.equal(panel().querySelector('.reference-panel__body strong')?.textContent, 'old port')
  await click('Full entry')
  assert.equal(panel().querySelector('td:last-child')?.textContent, 'Empty')
  assert.doesNotMatch(panel().textContent, /The expedition|Turn west/)
  await click('Summary')
  assert.ok(!panel().querySelector('table'))
  await click('Open full entry')
  assert.deepEqual(view.opened, ['e'])
  await click('Unpin reference')
  assert.equal(panel().getAttribute('role'), 'dialog')
  await pointer(manuscript, 'pointerdown', 320)
  assert.ok(!panel(), 'Outside presses dismiss only the floating reference')
})

test('a saved Codex illustration opens locally without requesting any generation', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
  const image = new Blob(['Haven'], { type: 'image/png' })
  await db.table('illustrations').put({
    id: 'harbour', bookId: 'b', entryId: entry.entryId, image, thumbnail: image,
    width: 640, height: 480, alt: 'Haven at dusk', caption: 'Haven',
  })
  const view = mount(t)
  await view.render(entry)
  const thumbnail = () => panel().querySelector('button[aria-label="Enlarge illustration"] img[src]')
  for (let i = 0; i < 50 && !thumbnail(); i++) await act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  assert.ok(thumbnail(), 'The saved thumbnail appears in a button')
  await click('Enlarge illustration')
  const enlarged = document.querySelector('dialog[open] img[src]')
  assert.equal(enlarged?.alt, 'Haven at dusk')
  await pointer(enlarged, 'pointerdown', 320)
  assert.ok(panel(), 'Panning the illustration does not dismiss the preview')
  assert.equal(fetch.mock.callCount(), 0)
})
