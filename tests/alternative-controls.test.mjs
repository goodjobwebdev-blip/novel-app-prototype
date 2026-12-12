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
for (const key of ['window', 'document', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
window.HTMLDialogElement.prototype.close = function () { this.open = false }
const directory = mkdtempSync(new URL('../node_modules/.alternative-ui-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/ui.mjs'
buildSync({
  entryPoints: [new URL('../src/features/alternatives/AlternativeControls.tsx', import.meta.url).pathname],
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { default: Controls } = await import(pathToFileURL(outfile))

const versions = [
  { text: 'Quiet <!--private-->water.', instruction: 'Show the lake.' },
  { text: 'A boat appeared. '.repeat(60), instruction: '' },
]
const button = label => document.querySelector('button[aria-label="' + label + '"]')
const bar = () => document.querySelector('.alternatives-bar')

async function mount(t, options = {}) {
  const actions = []
  const props = {
    versions, index: 0, hidden: false, disabled: false, open: false, ...options,
    onOpen: () => actions.push('open'), onClose: () => actions.push('close'),
    onSelect: index => actions.push(index), onGenerate: () => actions.push('generate'),
  }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const update = changes => act(async () => {
    Object.assign(props, changes)
    root.render(createElement(Controls, props))
  })
  await update({})
  return { actions, update }
}

test('arrow keys respect the first and last continuation, disabled state and modifier shortcuts', async t => {
  const { actions, update } = await mount(t)
  const key = (key, metaKey = false) => button('Show alternatives').dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key, metaKey }))
  assert.equal(button('Previous continuation').disabled, true)
  await act(async () => { key('ArrowLeft'); key('ArrowRight', true); key('ArrowRight') })
  await update({ index: 1 })
  assert.equal(button('Next continuation').disabled, true)
  await act(async () => { key('ArrowRight'); key('ArrowLeft') })
  await update({ disabled: true })
  assert.equal(button('Generate another alternative').disabled, true)
  await act(async () => { key('ArrowLeft'); button('Show alternatives').click() })
  assert.deepEqual(actions, [1, 0, 'open'])
})

test('a swipe starting on plus never generates, while a stationary tap still works', async t => {
  const { actions } = await mount(t)
  const plus = button('Generate another alternative')
  const pointer = (type, x, y = 0) => plus.dispatchEvent(new window.PointerEvent(type, {
    bubbles: true, pointerId: 7, pointerType: 'touch', button: 0, clientX: x, clientY: y,
  }))
  const tap = () => plus.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
  await act(async () => {
    pointer('pointerdown', 80); pointer('pointercancel', 30); pointer('pointerup', 10)
    pointer('pointerdown', 80); pointer('pointerup', 20, 100); tap()
    pointer('pointerdown', 80); pointer('pointerup', 10); tap()
  })
  assert.deepEqual(actions, [1])
  await act(async () => { pointer('pointerdown', 80); pointer('pointerup', 81); tap() })
  assert.deepEqual(actions, [1, 'generate'])
})

test('the menu can show empty, single or archived previews without exposing private text', async t => {
  const { actions, update } = await mount(t, { versions: [], open: true })
  assert.ok(!bar())
  assert.equal(document.activeElement.tagName, 'H2')
  assert.match(document.querySelector('.alternatives-sheet').textContent, /Generate a continuation/)
  await update({ versions: versions.slice(0, 1) })
  assert.ok(!bar())
  assert.equal(document.querySelector('.alternative-excerpt').textContent, 'Quiet water.')
  await update({ versions, hidden: true, disabled: true })
  assert.ok(!bar())
  const other = button('Use alternative 2')
  assert.equal(other.disabled, true)
  assert.equal(other.querySelector('.alternative-excerpt').textContent.length, 221)
  assert.equal(other.querySelector('.alternative-instruction').textContent, 'No Arc instructions')
  assert.equal(button('Use alternative 1').getAttribute('aria-pressed'), 'true')
  await act(async () => { other.click(); document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true })) })
  assert.deepEqual(actions, ['close'])
  await update({ open: false })
  assert.ok(!document.querySelector('dialog'))
})
