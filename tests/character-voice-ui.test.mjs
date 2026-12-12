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
const directory = mkdtempSync(new URL('../node_modules/.character-voice-ui-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/ui.mjs'
buildSync({
  stdin: {
    contents: "export { default as Sheet } from './character-voice/CharacterVoiceSheet'; export { default as Tools } from './editor/SelectionTools'",
    resolveDir: new URL('../src/features/', import.meta.url).pathname,
  },
  jsx: 'automatic', bundle: true, packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' },
})
const { act, createElement, useState } = await import('react')
const { createRoot } = await import('react-dom/client')
const { Sheet, Tools } = await import(pathToFileURL(outfile))

function mount(t) {
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  return root
}

const button = label => [...document.querySelectorAll('button')].find(el =>
  el.textContent.trim() === label || el.getAttribute('aria-label') === label)
async function click(label) {
  const control = button(label)
  assert.ok(control && !control.disabled, 'Expected an enabled ' + label + ' button')
  await act(async () => control.click())
}
const speaker = () => document.querySelector('select[aria-label="Speaker"]')
async function choose(id) {
  await act(async () => {
    speaker().value = id
    speaker().dispatchEvent(new Event('change', { bubbles: true }))
  })
}

const manuscript = 'Lena said, “Stay.”\n\nIvan said, “Stay.”'
const speakers = [{ id: 'lena', title: 'Lena' }, { id: 'ivan', title: 'Ivan' }]
const suggestion = ({ speakerId }) => ({
  explanation: 'A more natural phrase for ' + speakerId,
  alternative: speakerId === 'lena' ? 'Hang on.' : 'Wait.',
})
async function sheet(t, { characters = speakers, analyze, isCurrent = () => true, content = manuscript, initialSource = content } = {}) {
  const root = mount(t)
  const state = { text: content, revision: 1, edits: [], calls: [], marks: [], close: t.mock.fn() }
  function captureSelection(from = 0, to = from) {
    return { editorId: 'editor', revision: state.revision, document: state.text, from, to, text: state.text.slice(from, to) }
  }
  const start = content.indexOf('Stay.')
  const capture = { bookId: 'book', document: { type: 'scene', bookId: 'book', id: 'scene' }, snapshot: captureSelection(start, start + 5) }
  const editor = { current: {
    captureSelection,
    markVoiceDialogue: (_, ranges) => { state.marks = ranges },
    replaceRange(target, insert, allowProtected, origin) {
      state.edits.push({ from: target.from, insert, allowProtected, origin })
      state.change(state.text.slice(0, target.from) + insert + state.text.slice(target.to))
      return true
    },
  } }
  const props = {
    capture, editor, isCurrent, close: state.close,
    loadSpeakers: async () => ({ speakers: characters, sceneCharacterIds: [] }),
    analyze: async (_, lines, signal, receive) => {
      state.calls.push(lines)
      if (analyze) return analyze(lines, signal, receive)
      const results = lines.map(suggestion)
      receive(0, results)
      return results
    },
  }
  function Manuscript() {
    const [source, setSource] = useState(initialSource)
    state.change = text => { state.text = text; state.revision++; setSource(text) }
    return createElement(Sheet, { ...props, source })
  }
  await act(async () => root.render(createElement(Manuscript)))
  return { root, state }
}

test('Rewrite offers the voice checker only when the manuscript enables it', async t => {
  const root = mount(t)
  const open = t.mock.fn()
  const selection = { rect: { top: 100, bottom: 120, left: 40 }, snapshot: { from: 0, to: 5, revision: 1, text: 'Stay.' } }
  await act(async () => root.render(createElement(Tools, { selection, open })))
  await click('Rewrite…')
  assert.ok(!button('Check character voice'))
  await act(async () => root.render(createElement(Tools, { selection, open, allowVoice: true })))
  await click('Check character voice')
  assert.equal(open.mock.calls[0].arguments[0].kind, 'voice')
})

test('speaker correction rechecks the line and Try again and Dismiss cannot edit it', async t => {
  const { state } = await sheet(t)
  assert.equal(speaker().value, 'lena')
  assert.equal(state.calls.length, 0)
  await click('Check dialogue')
  assert.match(document.body.textContent, /Hang on\./)
  await choose('ivan')
  assert.doesNotMatch(document.body.textContent, /Hang on\./)
  assert.match(document.body.textContent, /natural phrase for ivan/)
  await click('Try again')
  assert.deepEqual(state.calls.map(([line]) => line.speakerId), ['lena', 'ivan', 'ivan'])
  assert.equal(state.calls[2][0].previousAlternative, 'Wait.')
  await click('Dismiss')
  assert.equal(state.close.mock.callCount(), 1)
  assert.equal(state.text, manuscript)
  assert.equal(state.edits.length, 0)
})

test('scene navigation highlights repeated dialogue and applies only the chosen replacements', async t => {
  const { state } = await sheet(t)
  await click('Entire scene')
  assert.equal(state.marks[0].locating, true)
  await click('Next dialogue')
  assert.equal(state.marks[0].from, manuscript.lastIndexOf('Stay.'))
  assert.equal(state.calls.length, 0)
  await click('Check 2 lines')
  assert.deepEqual(state.calls[0].map(line => line.speakerId), ['lena', 'ivan'])
  assert.deepEqual(state.marks.map(mark => mark.active), [true, false])
  await click('Next dialogue')
  assert.equal(speaker().value, 'ivan')
  assert.equal(state.marks.find(mark => mark.active).from, manuscript.lastIndexOf('Stay.'))
  await click('Previous dialogue')
  assert.equal(state.calls.length, 1)
  assert.equal(state.edits.length, 0)
  await click('Replace')
  const firstEdit = manuscript.replace('Stay.', 'Hang on.')
  assert.equal(state.text, firstEdit)
  assert.equal(speaker().value, 'ivan')
  assert.equal(state.marks[0].from, firstEdit.indexOf('Stay.'))
  await click('Replace')
  assert.equal(state.text, 'Lena said, “Hang on.”\n\nIvan said, “Wait.”')
  assert.deepEqual(state.edits, [
    { from: manuscript.indexOf('Stay.'), insert: 'Hang on.', allowProtected: false, origin: 'ai' },
    { from: firstEdit.indexOf('Stay.'), insert: 'Wait.', allowProtected: false, origin: 'ai' },
  ])
  assert.equal(state.close.mock.callCount(), 1)
})

test('after Stop only unchecked lines are sent again and late responses cannot overwrite results', async t => {
  const late = Promise.withResolvers()
  let stopped
  const { state } = await sheet(t, { analyze: async (lines, signal, receive) => {
    const results = lines.map(suggestion)
    receive(0, [results[0]])
    if (lines.length > 1) {
      stopped = signal
      await late.promise
      receive(1, [{ explanation: 'Late response', alternative: 'Too late.' }])
    }
    return results
  } })
  await click('Entire scene')
  await click('Check 2 lines')
  await click('Stop')
  assert.equal(stopped.aborted, true)
  await click('Check 1 line')
  assert.deepEqual(state.calls[1].map(line => line.speakerId), ['ivan'])
  await act(async () => late.resolve())
  assert.match(document.body.textContent, /natural phrase for ivan/)
  assert.doesNotMatch(document.body.textContent, /Late response/)
  await click('Dismiss')
  assert.equal(speaker().value, 'lena')
  assert.equal(state.text, manuscript)
  assert.equal(state.edits.length, 0)
})

test('a concurrent edit cancels the request and a late provider response is ignored', async t => {
  const late = Promise.withResolvers()
  let signal
  const { state } = await sheet(t, { analyze: async (lines, current, receive) => {
    signal = current
    await late.promise
    const results = lines.map(suggestion)
    receive(0, results)
    return results
  } })
  await click('Check dialogue')
  await act(async () => state.change('Edited ' + manuscript))
  assert.equal(signal.aborted, true)
  await act(async () => late.resolve())
  assert.match(document.querySelector('[role="alert"]').textContent, /scene changed/i)
  assert.ok(!button('Replace'))
  assert.equal(state.text, 'Edited ' + manuscript)
  assert.equal(state.edits.length, 0)
})

test('imported CRLF line breaks match the editor snapshot without weakening stale checks', async t => {
  const { state } = await sheet(t, { initialSource: manuscript.replaceAll('\n', '\r\n') })
  await click('Check dialogue')
  assert.ok(button('Replace'))
  await act(async () => state.change('Edited ' + manuscript))
  assert.ok(!button('Replace'))
  assert.equal(state.edits.length, 0)
})

test('a lost scene or book owner invalidates an already reviewed replacement', async t => {
  let current = true
  const { state } = await sheet(t, { isCurrent: () => current })
  await click('Check dialogue')
  current = false
  await click('Replace')
  assert.equal(state.edits.length, 0)
  assert.match(document.querySelector('[role="alert"]').textContent, /scene changed/i)
})

test('closing the sheet aborts a pending retry and clears the highlights', async t => {
  const late = Promise.withResolvers()
  let pending
  const { root, state } = await sheet(t, { analyze: async (lines, signal, receive) => {
    if (lines[0].previousAlternative) {
      pending = signal
      await late.promise
    }
    const results = lines.map(suggestion)
    receive(0, results)
    return results
  } })
  await click('Check dialogue')
  assert.equal(state.marks.length, 1)
  await click('Try again')
  await act(async () => root.render(null))
  assert.equal(pending.aborted, true)
  await act(async () => late.resolve())
  assert.equal(state.marks.length, 0)
  assert.equal(state.edits.length, 0)
})

test('a provider error leaves the original dialogue available for a fresh check', async t => {
  let attempts = 0
  const { state } = await sheet(t, { analyze: async (lines, signal, receive) => {
    if (!attempts++) throw new Error('Incomplete response')
    const results = lines.map(suggestion)
    receive(0, results)
    return results
  } })
  await click('Check dialogue')
  assert.match(document.querySelector('[role="alert"]').textContent, /Incomplete response/)
  assert.ok(!button('Replace'))
  await click('Check dialogue')
  assert.equal(document.querySelectorAll('[role="alert"]').length, 0)
  assert.ok(button('Replace'))
  assert.equal(state.edits.length, 0)
})

test('an ambiguous line waits for the writer and a consistent result offers no replacement', async t => {
  const { state } = await sheet(t, { content: '“Stay.”', analyze: async (_, signal, receive) => {
    const results = [{ explanation: 'The shorter wording fits this moment.' }]
    receive(0, results)
    return results
  } })
  assert.equal(speaker().value, '')
  assert.ok(!button('Check dialogue') || button('Check dialogue').disabled)
  await choose('ivan')
  assert.equal(state.calls.length, 0)
  await click('Check dialogue')
  assert.match(document.body.textContent, /No inconsistency detected/)
  assert.ok(!button('Replace'))
  assert.equal(state.marks.length, 0)
})

test('missing character information does not trigger a request', async t => {
  const { state } = await sheet(t, { characters: [] })
  assert.match(document.body.textContent, /active character.*Codex/)
  assert.equal(state.calls.length, 0)
  assert.ok(!button('Replace'))
})

test('the mobile sheet follows the keyboard viewport and cancel exits without a request', async t => {
  const viewport = Object.assign(new window.EventTarget(), { height: 372, offsetTop: 16 })
  const before = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  t.after(() => {
    if (before) Object.defineProperty(window, 'visualViewport', before)
    else delete window.visualViewport
  })
  const { state } = await sheet(t)
  const dialog = document.querySelector('dialog')
  assert.equal(dialog.style.height, '372px')
  assert.equal(dialog.style.top, '16px')
  viewport.height = 728
  viewport.offsetTop = 0
  viewport.dispatchEvent(new Event('resize'))
  assert.equal(dialog.style.height, '728px')
  assert.equal(dialog.style.top, '0px')
  await act(async () => dialog.dispatchEvent(new Event('cancel', { cancelable: true })))
  assert.equal(state.close.mock.callCount(), 1)
  assert.equal(state.calls.length, 0)
  assert.equal(state.edits.length, 0)
})
