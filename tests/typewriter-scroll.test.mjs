import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { installTypewriterScroll } from '../src/features/editor/typewriter-scroll.ts'

function setup(t, position, reduced = true) {
  const dom = new JSDOM('<main class="workspace-screen"><header class="floating-controls"><button></button></header><article></article><footer class="scene-arc"></footer></main>')
  let scroll
  t.after(() => { scroll?.destroy(); dom.window.close(); delete globalThis.window; delete globalThis.document })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  const page = document.documentElement
  Object.defineProperty(page, 'scrollHeight', { value: 3000 })
  Object.defineProperty(page, 'clientHeight', { value: 800 })
  Object.defineProperty(window, 'visualViewport', { value: { offsetTop: 60, height: 480 } })
  window.matchMedia = () => ({ matches: reduced })
  const frames = new Map()
  let id = 0
  window.requestAnimationFrame = callback => { frames.set(++id, callback); return id }
  window.cancelAnimationFrame = handle => frames.delete(handle)
  document.querySelector('header').getBoundingClientRect = () => ({ bottom: 40 })
  const drawer = document.querySelector('footer')
  drawer.getBoundingClientRect = () => ({ top: 420 })
  const view = {
    hasFocus: true,
    dom: document.querySelector('article'),
    state: { selection: { main: { head: 5, empty: true } } },
    requestMeasure(request) { request.write(request.read(view)) },
  }
  scroll = installTypewriterScroll(position)
  function typeAt(y) {
    view.coordsAtPos = () => ({ top: y - 10, bottom: y + 10 })
    scroll.follow(view)
  }
  return { page, typeAt, view, drawer, frames, scroll }
}

for (const [position, guide] of [['upper', 180], ['center', 240], ['lower', 300]]) {
  test('typewriter scrolling uses the visible ' + position + ' position and respects reduced motion', t => {
    const { page, typeAt, frames } = setup(t, position)
    typeAt(100)
    assert.equal(page.scrollTop, 0, 'Early lines stay put')
    typeAt(360)
    assert.equal(page.scrollTop, 360 - guide)
    typeAt(guide + 0.5)
    assert.equal(page.scrollTop, 360 - guide, 'Fractional pixels do not cause drift')
    assert.equal(frames.size, 0)
  })
}

test('typewriter scrolling remeasures the drawer and keyboard only on typing', t => {
  const { page, typeAt, drawer, view } = setup(t, 'center')
  drawer.getBoundingClientRect = () => ({ top: 610 })
  window.dispatchEvent(new window.Event('resize'))
  assert.equal(page.scrollTop, 0)
  typeAt(360)
  assert.equal(page.scrollTop, 60, 'The viewport ends above the drawer')
  page.scrollTop = 90
  window.dispatchEvent(new window.Event('scroll'))
  view.state.selection.main.empty = false
  typeAt(420)
  assert.equal(page.scrollTop, 90, 'A selection does not follow')
  view.state.selection.main.empty = true
  view.hasFocus = false
  typeAt(420)
  assert.equal(page.scrollTop, 90)
})

test('normal movement eases over 120 ms and reading interrupts it until the next edit', t => {
  const { page, frames, typeAt, scroll } = setup(t, 'center', false)
  t.mock.method(performance, 'now', () => 1000)
  const frame = time => {
    const [handle, callback] = frames.entries().next().value
    frames.delete(handle)
    callback(time)
  }
  typeAt(275)
  assert.equal(frames.size, 1)
  frame(performance.now() + 40)
  assert.ok(page.scrollTop > 0 && page.scrollTop < 35)
  const running = [...frames.keys()]
  typeAt(275 - page.scrollTop)
  assert.deepEqual([...frames.keys()], running, 'Typing on the same line keeps the current animation')
  frame(performance.now() + 130)
  assert.equal(page.scrollTop, 35)
  typeAt(270)
  window.dispatchEvent(new window.Event('wheel'))
  assert.equal(frames.size, 0)
  typeAt(260)
  window.dispatchEvent(new window.Event('pointerdown'))
  assert.equal(frames.size, 0)
  typeAt(630)
  assert.equal(page.scrollTop, 425, 'An offscreen caret returns in a single edit')
  typeAt(270)
  scroll.destroy()
  assert.equal(frames.size, 0)
})

test('pinned references constrain follow typing to the lower scrolling surface', t => {
  const { page, typeAt, view } = setup(t, 'center')
  const pane = view.dom
  pane.parentElement.classList.add('writing-surfaces', 'is-pinned')
  pane.className = 'story-editor'
  pane.getBoundingClientRect = () => ({ top: 220, bottom: 420 })
  Object.defineProperties(pane, { scrollHeight: { value: 2600 }, clientHeight: { value: 200 } })
  typeAt(360)
  assert.equal(pane.scrollTop, 40)
  assert.equal(page.scrollTop, 0)
})
