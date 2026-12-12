import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { JSDOM } from 'jsdom'
import 'fake-indexeddb/auto'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://arc.test/', pretendToBeVisual: true })
after(() => dom.window.close())
for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'Window', 'DOMRect', 'Range', 'localStorage']) globalThis[key] = dom.window[key]
globalThis.getComputedStyle = window.getComputedStyle.bind(window)
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.Range.prototype.getClientRects = () => [new DOMRect(10, 10, 20, 20)]
window.Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 20, 20)
const directory = mkdtempSync(new URL('../node_modules/.placeholder-editor-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/editor.mjs'
buildSync({
  entryPoints: [new URL('../src/features/editor/MarkdownEditor.tsx', import.meta.url).pathname],
  bundle: true, jsx: 'automatic', packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { act, createElement, createRef } = await import('react')
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')
const { default: MarkdownEditor } = await import(pathToFileURL(outfile))

async function mount(t, value, overrides) {
  const ref = createRef(), changes = []
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const props = { ref, value, bookId: 'book', resumeSceneId: 'scene', onChange: (text, origin) => changes.push([text, origin]), ...overrides }
  async function render(updates = {}) {
    Object.assign(props, updates)
    await act(async () => root.render(createElement(MarkdownEditor, props)))
  }
  await render()
  return { ref, changes, render, view: () => EditorView.findFromDOM(document.querySelector('.cm-editor')) }
}

const marker = '[[inn]]'
const widget = () => document.querySelector('.cm-manuscript-placeholder')

test('typed scene placeholders own their taps without suppressing nearby Codex mentions', async t => {
  const opened = [], mentions = []
  const source = 'The inn was called ' + marker
  const { ref, changes, render, view } = await mount(t, source.slice(0, -1), {
    mentionTerms: [{ key: 'inn', text: 'inn', entries: [] }],
    onMentionClick: ({ term }) => mentions.push(term.key),
    onPlaceholder: () => opened.push('obsolete'),
  })
  await act(async () => view().dispatch({ changes: { from: source.length - 1, insert: ']' }, userEvent: 'input.type' }))
  await render({ value: source, onPlaceholder: item => opened.push(item.from) })
  assert.equal(document.querySelectorAll('.cm-codex-mention').length, 1)
  await act(async () => widget().click())
  assert.deepEqual(opened, [source.indexOf(marker)])
  assert.deepEqual(mentions, [])
  await act(async () => document.querySelector('.cm-codex-mention').click())
  assert.deepEqual(mentions, ['inn'])
  const selection = ref.current.captureSelection(opened[0], source.length)
  assert.equal(selection.text, marker)
  await act(async () => {
    assert.equal(ref.current.replaceRange(selection, 'Lantern House', false, 'ai'), true)
    assert.equal(ref.current.undo(), true)
    assert.ok(!ref.current.replaceRange(selection, 'Stale'))
    assert.equal(ref.current.redo(), true)
  })
  const resolved = source.replace(marker, 'Lantern House')
  assert.deepEqual(changes, [[source, 'writer'], [resolved, 'ai'], [source, 'ai'], [resolved, 'ai']])
})

const before = 'At [[inn]] and [[inn]].'
const afterText = 'At Fox and Fox.'
const batch = {
  sceneId: 'scene', origin: 'ai',
  plan: { bookId: 'book', description: 'inn', replacement: 'Fox', count: 3, changes: [
    { sceneId: 'scene', before, after: afterText }, { sceneId: 'next', before: marker, after: 'Fox' },
  ] },
}

test('batch history survives remount and uses the latest replay, error and AI attribution callbacks', async t => {
  const calls = [], errors = []
  const { ref, changes, render } = await mount(t, before, {
    historyKey: 'book:scene',
    onPlaceholderReplay: async () => { throw new Error('obsolete') },
    onPlaceholderError: () => errors.push('obsolete'),
  })
  const snapshot = ref.current.captureSelection(3, 3 + marker.length)
  await act(async () => assert.equal(ref.current.applyPlaceholderBatch(snapshot, batch), true))
  await render({ key: 'reopened', value: afterText })
  await render({
    onPlaceholderReplay: async () => { throw new Error('Changed elsewhere') },
    onPlaceholderError: message => errors.push(message),
  })
  async function command(name) {
    await act(async () => {
      assert.equal(ref.current[name](), true)
      await new Promise(resolve => setImmediate(resolve))
    })
  }
  await command('undo')
  assert.deepEqual(errors, ['Changed elsewhere'])
  assert.equal(ref.current.captureSelection().document, afterText)
  await render({ onPlaceholderReplay: async (edit, direction, current, applyActive) => {
    await Promise.resolve()
    calls.push([edit.sceneId, direction, current(), applyActive()])
  } })
  await command('undo')
  assert.equal(document.querySelectorAll('.cm-manuscript-placeholder').length, 2)
  assert.equal(ref.current.applyPlaceholderBatch(snapshot, batch), false)
  await command('redo')
  assert.deepEqual(calls, [['scene', 'undo', true, true], ['scene', 'redo', true, true]])
  assert.deepEqual(changes, [[afterText, 'ai'], [before, 'ai'], [afterText, 'ai']])
})

test('batch edits reject other owners and locked scenes, and non-scene text stays literal', async t => {
  const { ref, changes, render } = await mount(t, before, { onPlaceholderReplay: async () => {} })
  const apply = (edit = batch) => ref.current.applyPlaceholderBatch(ref.current.captureSelection(3, 3 + marker.length), edit)
  await act(async () => {
    assert.equal(apply({ ...batch, plan: { ...batch.plan, bookId: 'other' } }), false)
    assert.ok(ref.current.beginGeneration())
    assert.equal(apply(), false)
    ref.current.finishGeneration('cancelled')
    const id = ref.current.beginDictation()
    assert.ok(id)
    assert.equal(apply(), false)
    assert.equal(ref.current.cancelDictation(id), true)
  })
  await render({ readOnly: true })
  assert.equal(apply(), false)
  await render({ readOnly: false, resumeSceneId: undefined })
  assert.ok(!widget())
  assert.equal(apply(), false)
  assert.deepEqual(changes, [])
})
