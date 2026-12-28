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
