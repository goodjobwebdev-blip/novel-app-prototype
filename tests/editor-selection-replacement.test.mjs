import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'
const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'Window', 'DOMRect', 'Range']) globalThis[key] = dom.window[key]
globalThis.getComputedStyle = dom.window.getComputedStyle
globalThis.localStorage = dom.window.localStorage
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
dom.window.Range.prototype.getClientRects = () => [new dom.window.DOMRect(10, 10, 20, 20)]
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect(10, 10, 20, 20)
const directory = mkdtempSync(new URL('../node_modules/.editor-selection-test-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
buildSync({ entryPoints: [new URL('../src/features/editor/MarkdownEditor.tsx', import.meta.url).pathname], jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile: `${directory}/editor.mjs`, loader: { '.css': 'empty' }, logLevel: 'silent' })
const React = await import('react')
const { act } = React
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')
const { default: MarkdownEditor } = await import(pathToFileURL(`${directory}/editor.mjs`))
const h = React.createElement
let root

async function mount(key, value, changed, selections, historyKey = 'book:scene') {
  const ref = React.createRef()
  await act(async () => root.render(h(MarkdownEditor, { key, ref, value, historyKey, ariaLabel: 'Scene Markdown editor', onChange: text => changed.push(text), onSelectionChange: value => { if (value) selections.push(value) } })))
  return ref
}

test('voice review highlights are temporary and only the chosen repeated line enters history', async t => {
  root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const source = '“Stay,” Jack said. “Stay,” Jill said. <!-- private -->'
  const changes = []
  const ref = await mount('voice', source, changes, [], 'book:voice')
  const editor = ref.current
  const selection = editor.captureSelection()
  const first = source.indexOf('Stay'), second = source.lastIndexOf('Stay')
  const ranges = [
    { from: first, to: first + 4, active: false },
    { from: second, to: second + 4, active: true },
    { from: source.indexOf('private'), to: source.length, active: false },
    { from: -1, to: 5, active: false },
  ]
  const marked = selector => [...document.querySelectorAll(selector)].map(node => node.textContent).join('')
  const focused = document.activeElement
  await act(async () => editor.markVoiceDialogue(selection, ranges))
  assert.equal(marked('.cm-voice-question'), 'StayStay')
  assert.equal(marked('.cm-voice-current'), 'Stay')
  assert.ok(document.activeElement === focused, 'Review should not open the editor keyboard')
  assert.deepEqual(editor.captureSelection(), selection)
  await act(async () => editor.markVoiceDialogue(selection, []))
  assert.equal(marked('.cm-voice-question'), '')
  assert.deepEqual(changes, [])
  await act(async () => assert.equal(editor.undo(), false))

  const target = editor.captureSelection(second, second + 4)
  await act(async () => {
    editor.markVoiceDialogue(target, ranges)
    assert.ok(editor.replaceRange(target, 'Wait here', false, 'ai'))
  })
  const revised = '“Stay,” Jack said. “Wait here,” Jill said. <!-- private -->'
  assert.equal(marked('.cm-voice-question'), '')
  assert.equal(editor.captureSelection().document, revised)
  await act(async () => assert.ok(editor.undo()))
  assert.equal(editor.captureSelection().document, source)
  await act(async () => editor.markVoiceDialogue(target, ranges))
  assert.equal(marked('.cm-voice-question'), '', 'Undo cannot revive a stale review')
  assert.ok(!editor.replaceRange(target, 'Stale', false, 'ai'))
  await act(async () => assert.ok(editor.redo()))
  assert.deepEqual(changes, [revised, source, revised])
})

test('reopening a document restores undo history without restoring old editor callbacks', async () => {
  root = createRoot(document.getElementById('root'))
  const firstChanges = [], firstSelections = [], changes = [], selections = []
  const first = await mount('first', 'Original passage.', firstChanges, firstSelections)
  await act(async () => assert.equal(first.current.replaceRange(first.current.captureSelection(0, 8), 'Revised'), true))
  await act(async () => root.render(null))
  const current = await mount('second', 'Revised passage.', changes, selections)
  try {
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
    await act(async () => { view.dispatch({ selection: { anchor: 0, head: 7 } }); await new Promise(resolve => setTimeout(resolve, 60)) })
    assert.ok(selections.length, 'Selection must be reported to the current mounted editor')
    const snapshot = selections.at(-1).snapshot
    assert.equal(snapshot.editorId, current.current.captureSelection().editorId)
    await act(async () => assert.equal(current.current.replaceRange(snapshot, 'Better'), true))
    assert.equal(current.current.captureSelection().document, 'Better passage.')
    assert.deepEqual(changes, ['Better passage.'])
    assert.deepEqual(firstChanges, ['Revised passage.'])
    await act(async () => assert.equal(current.current.undo(), true))
    assert.equal(current.current.captureSelection().document, 'Revised passage.')
    await act(async () => assert.equal(current.current.undo(), true))
    assert.equal(current.current.captureSelection().document, 'Original passage.')
  } finally { await act(async () => root.unmount()) }
})


test('history is isolated by document identity and stale replacements remain rejected', async () => {
  root = createRoot(document.getElementById('root'))
  const changes = []
  try {
    const first = await mount('first', 'Same title.', changes, [], 'book:first')
    await act(async () => first.current.replaceRange(first.current.captureSelection(0, 4), 'Edited'))
    const second = await mount('second', 'Edited title.', changes, [], 'book:second')
    await act(async () => assert.equal(second.current.undo(), false))
    const old = second.current.captureSelection(0, 6)
    await act(async () => assert.equal(second.current.replaceRange(old, 'New'), true))
    await act(async () => assert.equal(second.current.replaceRange(old, 'Obsolete'), false))
    assert.equal(second.current.captureSelection().document, 'New title.')
    const reopened = await mount('third', 'External change.', changes, [], 'book:second')
    await act(async () => assert.equal(reopened.current.undo(), false))
    assert.equal(reopened.current.captureSelection().document, 'External change.')
  } finally { await act(async () => root.unmount()) }
})

test('restoring an article selection preserves direction, the document, undo and redo', async t => {
  root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const changes = []
  const ref = await mount('iona', 'Iona keeps time.', changes, [], 'world:iona')
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
  await act(async () => {
    view.dispatch({ changes: { from: 11, insert: 'the tide ' }, selection: { anchor: 19, head: 15 } })
  })
  const saved = ref.current.captureSelection()
  assert.equal(saved.text, 'tide')
  await act(async () => {
    ref.current.placeCursor(0)
    assert.ok(ref.current.restoreSelection(saved))
  })
  assert.deepEqual([view.state.selection.main.anchor, view.state.selection.main.head], [19, 15])
  assert.equal(changes.length, 1)
  await act(async () => assert.ok(ref.current.undo()))
  assert.equal(view.state.doc.toString(), 'Iona keeps time.')
  assert.equal(ref.current.restoreSelection(saved), false, 'Never select stale offsets in changed prose')
  await act(async () => assert.ok(ref.current.redo()))
  assert.equal(view.state.doc.toString(), saved.document)
})

test('scrolling up to Links remembers the writing viewport until the selection changes', async t => {
  root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const ref = React.createRef(), page = document.documentElement
  t.after(() => { page.scrollTop = 0 })
  await act(async () => root.render(h('section', { 'data-article-editor': true },
    h('details', { className: 'codex-article-links' }),
    h(MarkdownEditor, { ref, article: true, value: 'Iona keeps the tide clock.', onChange() {} }))))
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
  let visible = true
  t.mock.method(view, 'coordsAtPos', () => visible ? new dom.window.DOMRect(20, 200, 1, 22) : null)
  page.scrollTop = 4700
  await act(async () => {
    view.focus()
    view.dispatch({ selection: { anchor: 15 } })
    await new Promise(resolve => view.requestMeasure({ read: () => null, write: () => resolve() }))
  })
  assert.equal(ref.current.articleViewport(), undefined, 'A visible caret uses the live scroll offset')
  await act(async () => view.contentDOM.blur())
  visible = false
  page.scrollTop = 0
  document.querySelector('.codex-article-links').open = true
  assert.deepEqual(ref.current.articleViewport(), { scrollTop: 4700, linksOpen: false })
  await act(async () => view.dispatch({ selection: { anchor: 3 } }))
  assert.equal(ref.current.articleViewport(), undefined)
})

async function articleLayout(t, pinned = false) {
  const viewport = Object.assign(new window.EventTarget(), { offsetTop: 0, height: 844 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  const observers = new Map()
  const previous = globalThis.ResizeObserver
  t.after(() => {
    delete window.visualViewport
    if (previous) globalThis.ResizeObserver = previous
    else delete globalThis.ResizeObserver
    document.documentElement.scrollTop = 0
  })
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback }
    observe(node) { observers.set(node, this.callback) }
    unobserve(node) { observers.delete(node) }
    disconnect() { for (const [node, fn] of observers) if (fn === this.callback) observers.delete(node) }
  }
  const ref = React.createRef(), changes = []
  root = createRoot(document.getElementById('root'))
  t.after(async () => { await act(async () => root.unmount()) })
  await act(async () => root.render(h('main', { 'data-article-editor': true },
    h('header', { className: 'floating-controls' }),
    h('div', { className: pinned ? 'writing-surfaces is-pinned' : 'writing-surfaces' },
      h('article', { className: 'story-editor' },
        h(MarkdownEditor, { ref, article: true, value: 'Iona keeps the tide clock.', onChange: text => changes.push(text) }))),
    h('footer', { className: 'workspace-composer' }))))
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
  const pane = document.querySelector('.story-editor')
  const page = pinned ? pane : document.documentElement
  const layout = { header: 40, composer: 712, first: 604, last: 604 }
  t.mock.method(document.querySelector('header'), 'getBoundingClientRect', () => ({ bottom: layout.header }))
  t.mock.method(document.querySelector('footer'), 'getBoundingClientRect', () => ({ top: layout.composer }))
  t.mock.method(pane, 'getBoundingClientRect', () => ({ top: 130, bottom: 380 }))
  t.mock.method(view, 'coordsAtPos', pos => new DOMRect(20, (pos === 15 ? layout.first : layout.last) - page.scrollTop, 1, 28))
  const measure = action => act(async () => {
    action()
    await new Promise(resolve => view.requestMeasure({ read: () => null, write: () => resolve() }))
  })
  const select = (anchor, head) => measure(() => { view.focus(); view.dispatch({ selection: { anchor, head } }) })
  const resize = (height, composer) => measure(() => {
    viewport.height = height
    layout.composer = composer
    viewport.dispatchEvent(new window.Event('resize'))
  })
  const reflow = selector => measure(() => observers.get(document.querySelector(selector))())
  return { view, page, layout, viewport, ref, changes, measure, select, resize, reflow }
}

test('a restored backward range clears the composer on shrink, close and reopen without editing', async t => {
  const { view, page, layout, ref, changes, measure, select, resize } = await articleLayout(t)
  const original = view.state.doc.toString()
  await measure(() => view.dispatch({ changes: { from: original.length, insert: ' Wind.' } }))
  layout.last += 38
  await select(25, 15)
  const saved = ref.current.captureSelection()
  await measure(() => { view.contentDOM.blur(); view.dispatch({ selection: { anchor: 0 } }) })
  await measure(() => { assert.ok(ref.current.restoreSelection(saved)) })
  await resize(480, 348)
  assert.equal(view.coordsAtPos(25).bottom, 340, 'The anchor must clear the composer too')
  const scroll = page.scrollTop
  await resize(844, 712)
  assert.equal(page.scrollTop, scroll, 'No recentering on keyboard dismissal')
  await resize(300, 224)
  assert.equal(view.coordsAtPos(25).bottom, 216)
  assert.ok(view.coordsAtPos(15).top >= layout.header)
  assert.deepEqual([view.state.selection.main.anchor, view.state.selection.main.head], [25, 15])
  assert.equal(ref.current.captureSelection().text, 'tide clock')
  assert.deepEqual(changes, [original + ' Wind.'])
  await act(async () => assert.ok(ref.current.undo()))
  assert.equal(view.state.doc.toString(), original)
  await act(async () => assert.ok(ref.current.redo()))
  assert.equal(view.state.doc.toString(), saved.document)
})

test('a range that just fits uses the full writing area without drifting on repeated resize', async t => {
  const { view, layout, page, select, resize } = await articleLayout(t)
  layout.last = layout.first + 156
  await select(25, 15)
  await resize(300, 224)
  assert.equal(view.coordsAtPos(15).top, 40)
  assert.equal(view.coordsAtPos(25).bottom, 224)
  const scroll = page.scrollTop
  await resize(300, 224)
  assert.equal(page.scrollTop, scroll)
})

test('oversized selections follow only the active end in a pinned pane and a panned viewport', async t => {
  const { layout, page, view, viewport, select, measure } = await articleLayout(t, true)
  layout.first = 180
  layout.last = 720
  await select(15, 25)
  assert.equal(view.coordsAtPos(25).bottom, 372)
  await select(25, 15)
  assert.equal(view.coordsAtPos(15).top, 138)
  await measure(() => {
    viewport.offsetTop = 160
    viewport.dispatchEvent(new window.Event('scroll'))
  })
  assert.equal(view.coordsAtPos(15).top, 168)
  assert.equal(page.scrollTop, 12)
  assert.equal(document.documentElement.scrollTop, 0)
})

test('warning, composer and header changes follow the caret without overriding reading or stealing focus', async t => {
  const { page, view, layout, reflow, select, resize } = await articleLayout(t)
  await select(15, 15)
  layout.first += 150 // A save warning pushes the article down.
  await reflow('main')
  assert.equal(view.coordsAtPos(15).bottom, 704)
  layout.composer = 440
  await reflow('footer')
  assert.equal(view.coordsAtPos(15).bottom, 432)
  layout.first -= 350
  layout.header = 78
  await reflow('header')
  assert.equal(view.coordsAtPos(15).top, 86)
  layout.first = layout.last
  await reflow('main')
  page.scrollTop = 0
  await resize(300, 224)
  assert.equal(page.scrollTop, 0, 'Reading Links should not snap back to the caret')
  await select(25, 15)
  assert.equal(view.coordsAtPos(15).bottom, 216, 'Changing the selection resumes following')
  await act(async () => view.contentDOM.blur())
  const scroll = page.scrollTop
  await resize(240, 164)
  assert.equal(page.scrollTop, scroll)
  assert.ok(!view.hasFocus)
})
