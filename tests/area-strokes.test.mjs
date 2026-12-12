import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { transpileSourceTree } from './transpile-source-tree.mjs'

const dom = new JSDOM('<div id="root"></div>')
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key]
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} disconnect() {} }
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { get: () => 300 })
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { get: () => 300 })
HTMLElement.prototype.setPointerCapture = function () {}
const { act, createElement, createRef } = await import('react')
const { createRoot } = await import('react-dom/client')
const directory = mkdtempSync(new URL('../node_modules/.arc-area-strokes-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
transpileSourceTree(directory)
const { default: AreaCanvas } = await import(pathToFileURL(`${directory}/features/images/AreaCanvas.mjs`))
const { hasSelection } = await import(pathToFileURL(`${directory}/features/images/area-strokes.mjs`))

const button = name => [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === name || item.textContent === name)
async function click(name) {
  const action = button(name)
  assert.ok(action && !action.disabled, `Expected enabled ${name}`)
  await act(async () => action.click())
}
async function pointer(target, type, id, x = 150, y = 150) {
  const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })
  Object.defineProperty(event, 'pointerId', { value: id })
  await act(async () => { target.dispatchEvent(event) })
}
async function mount(t) {
  const maskRef = createRef()
  const changes = []
  const root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(createElement(AreaCanvas, {
    src: 'blob:source', width: 600, height: 300, maskRef, disabled: false,
    onSelectionChange: selected => changes.push(selected),
  })))
  const canvas = maskRef.current
  // Record only drawing commands. Erasing the sole dot leaves an empty mask.
  const draws = []
  const context = {
    canvas, beginPath() {}, moveTo() {}, stroke() {}, fill() {},
    arc(x, y, radius) { draws.push([this.globalCompositeOperation, x, y, radius]) },
    lineTo(x, y) { draws.push([this.globalCompositeOperation, x, y]) },
    clearRect() { draws.length = 0 },
    getImageData() { return { data: new Uint8ClampedArray(4) } },
  }
  canvas.getContext = () => context
  return { canvas, draws, changes, stage: document.querySelector('.area-canvas-stage') }
}

test('mask uses source pixels, ignores letterboxing and supports reversible erase, clear and hold preview', async t => {
  const { canvas, draws, changes, stage } = await mount(t)
  assert.equal(canvas.width, 600)
  assert.equal(canvas.height, 300)
  await pointer(stage, 'pointerdown', 1, 150, 40)
  await pointer(stage, 'pointerup', 1, 150, 40)
  assert.equal(draws.length, 0)
  await pointer(stage, 'pointerdown', 1)
  await pointer(stage, 'pointerup', 1)
  assert.deepEqual(draws, [['source-over', 300, 150, 24]])
  assert.equal(changes.at(-1), true)
  await pointer(button('Preview'), 'pointerdown', 1)
  assert.equal(canvas.hidden, true)
  await pointer(button('Preview'), 'pointerup', 1)
  assert.equal(canvas.hidden, false)
  assert.equal(draws.length, 1)
  await click('Eraser')
  await pointer(stage, 'pointerdown', 1)
  await pointer(stage, 'pointerup', 1)
  assert.deepEqual(draws.at(-1), ['destination-out', 300, 150, 24])
  assert.equal(changes.at(-1), false)
  await click('Undo')
  assert.deepEqual(draws, [['source-over', 300, 150, 24]])
  await click('Redo')
  assert.equal(changes.at(-1), false)
  await click('Undo')
  await click('Clear selection')
  assert.equal(draws.length, 0)
  assert.equal(button('Redo').disabled, true)
  await click('Undo')
  assert.equal(changes.at(-1), true)
  await click('Redo')
  assert.equal(changes.at(-1), false)
})

test('pinching rolls back provisional paint, two fingers pan, and the next stroke stays aligned', async t => {
  const { stage, draws, changes } = await mount(t)
  await pointer(stage, 'pointerdown', 1, 90)
  await pointer(stage, 'pointermove', 1, 100)
  await pointer(stage, 'pointerdown', 2, 200)
  await pointer(stage, 'pointermove', 2, 250)
  await pointer(stage, 'pointermove', 1, 50)
  await pointer(stage, 'pointermove', 1, 70)
  await pointer(stage, 'pointermove', 2, 270)
  await pointer(stage, 'pointerup', 2, 270)
  await pointer(stage, 'pointermove', 1, 140)
  await pointer(stage, 'pointerup', 1, 140)
  assert.equal(draws.length, 0)
  assert.equal(changes.length, 0)
  assert.equal(button('Undo').disabled, true)
  await pointer(stage, 'pointerdown', 1, 170)
  await pointer(stage, 'pointermove', 1, 190)
  await pointer(stage, 'pointerup', 1, 190)
  const pixels = draws.map(([mode, ...values]) => [mode, ...values.map(Math.round)])
  assert.deepEqual(pixels, [['source-over', 300, 150, 12], ['source-over', 320, 150]])
  await pointer(stage, 'pointerdown', 1)
  await pointer(stage, 'pointercancel', 1)
  assert.equal(draws.length, 2)
  await click('Undo')
  assert.equal(draws.length, 0)
})

test('erasing checks alpha across the full image without treating faint edges as paint', () => {
  const context = {
    canvas: { width: 1, height: 129 },
    getImageData(x, y, width, height) {
      const data = new Uint8ClampedArray(width * height * 4)
      data[3] = y + height === 129 ? 255 : 12
      return { data }
    },
  }
  assert.equal(hasSelection(context), true)
  context.canvas.height = 128
  assert.equal(hasSelection(context), false)
})
