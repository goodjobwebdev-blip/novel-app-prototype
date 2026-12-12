import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { JSDOM } from 'jsdom'
import { useMapGestures } from '../src/features/relationship-map/useMapGestures.ts'
import { MIN_ZOOM, MAX_ZOOM, zoomAt } from '../src/features/relationship-map/viewport.ts'

const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
after(() => dom.window.close())
globalThis.window = dom.window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createElement: h, useRef, act } = await import('react')
const { createRoot } = await import('react-dom/client')

async function mount(t) {
  const calls = [], views = [], frames = new Map(), timers = new Map()
  let now = 0, handle = 0
  t.mock.method(window.performance, 'now', () => now)
  t.mock.method(window, 'requestAnimationFrame', callback => { frames.set(++handle, callback); return handle })
  t.mock.method(window, 'cancelAnimationFrame', id => frames.delete(id))
  t.mock.method(window, 'setTimeout', (callback, delay) => { timers.set(++handle, { callback, at: now + delay }); return handle })
  t.mock.method(window, 'clearTimeout', id => timers.delete(id))
  function advance(ms) {
    now += ms
    for (const [id, timer] of timers) if (timer.at <= now) {
      timers.delete(id)
      timer.callback()
    }
    for (const [id, frame] of frames) {
      frames.delete(id)
      frame(now)
    }
  }
  function MapSurface({ disabled }) {
    const host = useRef(null)
    useMapGestures({
      host, disabled, viewport: { x: 0, y: 0, zoom: 1 }, onChange: view => views.push(view),
      onSelect: id => calls.push('select ' + id), onOpen: id => calls.push('open ' + id),
      onCreate: id => calls.push('create ' + id), onEdge: id => calls.push('edit ' + id),
    })
    return h('div', { ref: host, id: 'surface', tabIndex: 0 },
      h('button', { 'data-map-node': 'a' }, h('span', null, 'A')),
      h('button', { 'data-map-node': 'b' }, 'B'),
      h('button', { 'data-map-edge': 'ab' }, 'Knows'),
      h('svg', null, h('g', { 'data-map-edge': 'ba' }, h('path'))))
  }
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const render = disabled => act(async () => root.render(h(MapSurface, { disabled })))
  await render(false)
  const surface = document.querySelector('#surface')
  surface.getBoundingClientRect = () => ({ left: 20, top: 30 })
  Object.defineProperties(surface, { clientWidth: { value: 200 }, clientHeight: { value: 200 } })
  const node = surface.querySelector('span')
  function pointer(type, id = 1, x = 120, y = 130, target = node) {
    target.dispatchEvent(new window.PointerEvent(type, {
      bubbles: true, pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y,
    }))
  }
  return { calls, views, frames, timers, advance, surface, node, pointer, render }
}

test('tap selects, a second quick tap opens once and native keyboard clicks remain usable', async t => {
  const { pointer, node, surface, advance, calls } = await mount(t)
  const tap = target => {
    pointer('pointerdown', 1, 120, 130, target)
    pointer('pointerup', 1, 120, 130, target)
    pointer('lostpointercapture', 1, 120, 130, surface)
    target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
  }
  tap(node)
  advance(400)
  tap(node)
  advance(180)
  tap(node)
  tap(surface.querySelector('path'))
  surface.querySelector('[data-map-node="b"]').click()
  surface.querySelector('button[data-map-edge]').click()
  assert.deepEqual(calls, ['select a', 'select a', 'open a', 'edit ba', 'select b', 'edit ab'])
})

test('small touch jitter preserves a hold, which consumes the release and its compatibility click', async t => {
  const { pointer, node, advance, calls, views } = await mount(t)
  pointer('pointerdown')
  pointer('pointermove', 1, 124, 132)
  advance(490)
  assert.equal(calls.length, 0)
  advance(10)
  pointer('pointerup')
  node.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
  assert.deepEqual(calls, ['create a'])
  assert.equal(views.length, 0)
})

test('drag cancels a hold, keeps every delta and coalesces updates into one frame', async t => {
  const { pointer, frames, advance, calls, views } = await mount(t)
  pointer('pointerdown')
  pointer('pointermove', 1, 125)
  pointer('pointermove', 1, 130)
  pointer('pointermove', 1, 140)
  assert.equal(frames.size, 1)
  advance(600)
  pointer('pointerup', 1, 140)
  assert.deepEqual(views, [{ x: 20, y: 0, zoom: 1 }])
  assert.equal(calls.length, 0)
})

test('pinch follows the changing midpoint and neither finger can tap or long-press', async t => {
  const { pointer, advance, calls, views } = await mount(t)
  pointer('pointerdown')
  pointer('pointerdown', 2, 220)
  pointer('pointermove', 2, 320)
  advance(600)
  assert.deepEqual(views.at(-1), { x: -100, y: -100, zoom: 2 })
  pointer('pointerup', 2, 320)
  pointer('pointermove', 1, 130, 145)
  pointer('pointerup', 1, 130, 145)
  assert.deepEqual(views.at(-1), { x: -90, y: -85, zoom: 2 })
  assert.equal(calls.length, 0)
})

test('interruption clears the active contacts, pending hold and double-tap history', async t => {
  const { pointer, advance, calls, views } = await mount(t)
  for (const interrupt of [
    () => pointer('pointercancel'), () => pointer('lostpointercapture'),
    () => window.dispatchEvent(new window.Event('blur')),
    () => document.dispatchEvent(new window.Event('visibilitychange')),
  ]) {
    pointer('pointerdown')
    pointer('pointerup')
    pointer('pointerdown')
    interrupt()
    pointer('pointermove', 1, 160)
    pointer('pointerup')
  }
  advance(600)
  assert.deepEqual(calls, Array(4).fill('select a'))
  assert.equal(views.length, 0)
})

test('wheel zoom honors local coordinates, keyboard panning works, disabling cancels pending work', async t => {
  const { surface, pointer, advance, calls, views, frames, timers, render } = await mount(t)
  const wheel = new window.WheelEvent('wheel', { clientX: 120, clientY: 130, deltaY: -5000, cancelable: true })
  surface.dispatchEvent(wheel)
  advance(16)
  assert.ok(wheel.defaultPrevented)
  assert.deepEqual(views.at(-1), { x: -150, y: -150, zoom: MAX_ZOOM })
  assert.equal(zoomAt(views.at(-1), 0, { x: 0, y: 0 }).zoom, MIN_ZOOM)
  for (const key of ['-', 'ArrowRight']) surface.dispatchEvent(new window.KeyboardEvent('keydown', { key }))
  advance(16)
  assert.deepEqual(views.at(-1), { x: -60, y: -100, zoom: 2 })
  surface.dispatchEvent(wheel)
  pointer('pointerdown')
  await render(true)
  assert.equal(frames.size + timers.size, 0)
  pointer('pointerdown')
  advance(600)
  assert.equal(views.length, 2)
  assert.equal(calls.length, 0)
  await render(false)
  pointer('pointerdown')
  pointer('pointerup')
  assert.deepEqual(calls, ['select a'])
})
