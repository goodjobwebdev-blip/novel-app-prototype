import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<div class="workspace-screen" data-focus-mode><div class="story-editor"><div class="markdown-editor"></div></div></div>', { pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'Window', 'DOMRect', 'Range']) globalThis[key] = dom.window[key]
globalThis.getComputedStyle = window.getComputedStyle.bind(window)
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
window.Range.prototype.getClientRects = () => []
window.Range.prototype.getBoundingClientRect = () => new DOMRect()
const style = document.createElement('style')
style.textContent = ['editor/manuscript-focus.css', 'placeholders/placeholder-preview.css']
  .map(path => readFileSync(new URL('../src/features/' + path, import.meta.url), 'utf8')).join('\n')
document.head.append(style)

const directory = mkdtempSync(new URL('../node_modules/.placeholder-preview-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/preview.mjs'
buildSync({
  entryPoints: [new URL('../src/features/placeholders/placeholder-preview.ts', import.meta.url).pathname],
  bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { placeholderPreview } = await import(pathToFileURL(outfile))
const { Compartment, EditorState } = await import('@codemirror/state')
const { EditorView } = await import('@codemirror/view')
const { history, undo, redo } = await import('@codemirror/commands')
const { applyPlaceholderBatch, placeholderDispatch, placeholderHistory } = await import('../src/features/placeholders/placeholder-history.ts')

function mount(t, doc, dispatchTransactions) {
  const opened = [], controls = new Compartment()
  const view = new EditorView({
    doc, dispatchTransactions, parent: document.querySelector('.markdown-editor'),
    extensions: [history(), placeholderHistory, controls.of([]), placeholderPreview(item => opened.push(item))],
  })
  t.after(() => view.destroy())
  const widgets = () => view.contentDOM.querySelectorAll('.cm-manuscript-placeholder')
  return { view, opened, controls, widgets }
}

test('typed tokens stay visible in Focus mode and point to the exact occurrence through edits and history', t => {
  const token = '[[tavern name]]'
  const source = '🌘 ' + token + ' <!-- [[private]] --> and ' + token
  const { view, opened, widgets } = mount(t, source.slice(0, -1))
  assert.equal(widgets().length, 1)
  view.dispatch({ changes: { from: view.state.doc.length, insert: ']' } })
  assert.equal(widgets().length, 2)
  const second = widgets()[1]
  assert.equal(second.textContent, 'tavern name')
  assert.equal(second.getAttribute('aria-haspopup'), 'dialog')
  assert.equal(getComputedStyle(second).visibility, 'visible')
  second.click()
  assert.equal(opened[0].from, source.lastIndexOf(token))
  assert.equal(opened[0].to, source.length)
  assert.equal(view.state.doc.toString(), source)
  view.dispatch({ changes: { from: 0, insert: 'New ' } })
  widgets()[1].click()
  assert.equal(opened[1].from, source.lastIndexOf(token) + 4)
  view.dispatch({ changes: { from: opened[1].from, to: opened[1].to, insert: 'The Hare' } })
  assert.equal(widgets().length, 1)
  assert.equal(undo(view), true)
  widgets()[1].click()
  assert.equal(opened[2].from, source.lastIndexOf(token) + 4)
  assert.equal(redo(view), true)
  assert.equal(view.state.doc.toString(), 'New ' + source.slice(0, -token.length) + 'The Hare')
})

test('keyboard activation preserves prose and respects composition, read-only and temporary edit locks', t => {
  const { view, opened, widgets, controls } = mount(t, 'Meet [[who]].')
  const target = widgets()[0]
  assert.equal(target.tabIndex, 0)
  assert.equal(target.getAttribute('role'), 'button')
  assert.equal(target.getAttribute('aria-label'), 'Resolve placeholder who')
  const press = (key, isComposing = false) => target.dispatchEvent(new window.KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key, isComposing,
  }))
  press('Enter', true)
  assert.equal(opened.length, 0)
  assert.equal(press('Enter'), false)
  assert.equal(press(' '), false)
  assert.equal(opened.length, 2)
  for (const lock of [EditorState.readOnly.of(true), EditorView.editable.of(false)]) {
    view.dispatch({ effects: controls.reconfigure(lock) })
    assert.equal(widgets()[0].hasAttribute('role'), false)
    widgets()[0].click()
    view.dispatch({ effects: controls.reconfigure([]) })
  }
  target.click()
  assert.equal(opened.length, 2)
  widgets()[0].click()
  assert.equal(opened.length, 3)
  assert.equal(view.state.doc.toString(), 'Meet [[who]].')
})

test('book-wide history is an isolated entry and a rejected replay leaves both stacks intact', async t => {
  const before = 'At [[inn]] and [[inn]].'
  const after = 'At Fox and Fox.'
  const batch = {
    sceneId: 's', origin: 'ai',
    plan: { bookId: 'b', description: 'inn', replacement: 'Fox', count: 3, changes: [
      { sceneId: 's', before, after }, { sceneId: 'next', before: '[[inn]]', after: 'Fox' },
    ] },
  }
  let conflict = true
  const calls = [], errors = []
  const dispatch = placeholderDispatch(async (edit, direction, current, applyActive) => {
    assert.equal(current(), true)
    assert.equal(edit.plan.count, 3)
    calls.push(direction)
    if (conflict) throw new Error('Other scene was edited')
    await Promise.resolve()
    assert.equal(applyActive(), true)
  }, message => errors.push(message))
  const { view } = mount(t, before, dispatch)
  const settled = () => new Promise(resolve => setImmediate(resolve))
  assert.equal(applyPlaceholderBatch(view, batch), true)
  assert.equal(view.state.doc.toString(), after)
  view.dispatch({ changes: { from: after.length, insert: ' End.' } })
  assert.equal(undo(view), true)
  assert.equal(view.state.doc.toString(), after)
  assert.equal(calls.length, 0)
  assert.equal(undo(view), true)
  await settled()
  assert.deepEqual(errors, ['Other scene was edited'])
  assert.equal(view.state.doc.toString(), after)
  conflict = false
  assert.equal(undo(view), true)
  assert.equal(undo(view), true)
  await settled()
  assert.equal(view.state.doc.toString(), before)
  assert.equal(redo(view), true)
  await settled()
  assert.equal(view.state.doc.toString(), after)
  assert.deepEqual(calls, ['undo', 'undo', 'redo'])
  assert.equal(redo(view), true)
  assert.equal(view.state.doc.toString(), after + ' End.')
})
