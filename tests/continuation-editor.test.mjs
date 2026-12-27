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
const directory = mkdtempSync(new URL('../node_modules/.continuation-editor-', import.meta.url))
after(() => rmSync(directory, { recursive: true, force: true }))
const outfile = directory + '/editor.mjs'
buildSync({
  entryPoints: [new URL('../src/features/editor/MarkdownEditor.tsx', import.meta.url).pathname],
  bundle: true, jsx: 'automatic', packages: 'external', format: 'esm', outfile, loader: { '.css': 'empty' }, logLevel: 'silent',
})
const { act, createElement, createRef } = await import('react')
const { createRoot } = await import('react-dom/client')
const { EditorView } = await import('@codemirror/view')
const { StateEffect } = await import('@codemirror/state')
const { default: Dexie } = await import('dexie')
after(() => { for (const db of Dexie.connections?.slice() ?? []) db.close() })
const { default: MarkdownEditor } = await import(pathToFileURL(outfile))
const { prepareAutomaticBeat } = await import('../src/features/writing/scene-beats.ts')

async function mount(t, value, position = value.length) {
  const ref = createRef(), changes = [], ranges = []
  const root = createRoot(document.querySelector('#root'))
  t.after(async () => { await act(async () => root.unmount()) })
  const props = { ref, value, bookId: 'book', resumeSceneId: crypto.randomUUID(), onChange: (text, origin) => changes.push([text, origin]) }
  async function render(updates) {
    Object.assign(props, updates)
    await act(async () => root.render(createElement(MarkdownEditor, props)))
  }
  await render()
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
  await act(async () => view.dispatch({
    selection: { anchor: position },
    effects: StateEffect.appendConfig.of(EditorView.updateListener.of(update => {
      update.changes.iterChanges((from, to, _newFrom, _newTo, text) => ranges.push([from, to, text.toString()]))
    })),
  }))
  return { editor: ref.current, changes, ranges, render }
}

function generate(editor, text, mode = 'generate', placement = 'append') {
  assert.ok(editor.beginGeneration(mode, placement))
  assert.ok(editor.appendGenerationChunk(text))
  const result = editor.finishGeneration('complete')
  assert.equal(result?.status, 'complete')
  return result
}

test('inline generation trims across chunks and retains its exact range for undo and alternatives', async t => {
  const { editor } = await mount(t, 'She turn and waited.', 8)
  await act(async () => {
    assert.ok(editor.beginGeneration('generate', 'inline'))
    for (const chunk of ['\r', '\ned. ', '“Why?', '” She', ' looked']) editor.appendGenerationChunk(chunk)
    const first = editor.finishGeneration('complete', 'sentence')
    assert.equal(first.generatedText, 'ed. “Why?”')
    assert.equal(first.resultDocument, 'She turned. “Why?” and waited.')
    assert.equal(editor.captureSelection().from, 'She turned. “Why?”'.length)
    assert.ok(editor.undo())
    assert.equal(editor.captureSelection().document, 'She turn and waited.')
    assert.ok(editor.redo())
    assert.equal(editor.captureSelection().document, first.resultDocument)
    const next = generate(editor, 'ed around', 'regenerate')
    assert.equal(next.resultDocument, 'She turned around and waited.')
    assert.equal(editor.switchContinuation(next, first.generatedText)?.resultDocument, first.resultDocument)
  })
})

test('paragraph trimming removes the entire unfinished paragraph and preserves surrounding lines', async t => {
  const { editor } = await mount(t, 'Before.\nAfter.', 8)
  await act(async () => {
    assert.ok(editor.beginGeneration())
    for (const chunk of ['One.\r', '\n\r', '\nTwo. Three', ' more']) editor.appendGenerationChunk(chunk)
    const result = editor.finishGeneration('complete', 'paragraph')
    assert.equal(result.generatedText, 'One.')
    assert.equal(result.resultDocument, 'Before.\n\nOne.\n\nAfter.')
    assert.ok(editor.undo())
    assert.equal(editor.captureSelection().document, 'Before.\nAfter.')
    assert.ok(editor.redo())
    assert.equal(editor.captureSelection().document, result.resultDocument)
    assert.ok(editor.beginGeneration('regenerate'))
    editor.appendGenerationChunk('No complete paragraph')
    assert.equal(editor.finishGeneration('complete', 'paragraph'), null)
    assert.equal(editor.captureSelection().document, result.resultDocument)
    assert.equal(editor.switchContinuation(result, 'Other.')?.resultDocument, 'Before.\n\nOther.\n\nAfter.')
  })
})

test('an entirely trimmed generation leaves neither separators nor an empty alternative', async t => {
  const { editor } = await mount(t, 'LeftRight', 4)
  await act(async () => {
    assert.ok(editor.beginGeneration())
    editor.appendGenerationChunk('Nothing finished')
    assert.equal(editor.finishGeneration('complete', 'sentence'), null)
    assert.equal(editor.captureSelection().document, 'LeftRight')
    assert.equal(editor.captureSelection().from, 4)
    assert.equal(editor.beginGeneration('regenerate'), null)
  })
})

for (const [before, after, expected] of [
  ['', '', 'One.\n\nTwo.'],
  ['Before.', '', 'Before.\nOne.\n\nTwo.'],
  ['Before.\n', 'After.', 'Before.\nOne.\n\nTwo.\nAfter.'],
  ['Before.', '\nAfter.', 'Before.\nOne.\n\nTwo.\nAfter.'],
  ['Before.\n\n', '', 'Before.\n\nOne.\n\nTwo.'],
]) {
  test('new-line generation preserves authored breaks and internal paragraphs at ' + JSON.stringify([before, after]), async t => {
    const { editor } = await mount(t, before + after, before.length)
    await act(async () => {
      assert.ok(editor.beginGeneration('generate', 'line'))
      for (const chunk of ['\r', '\n \t', '\n', 'One.\r', '\n\r\nTwo.', '\n\n']) editor.appendGenerationChunk(chunk)
      const first = editor.finishGeneration('complete')
      assert.equal(first.generatedText, 'One.\n\nTwo.')
      assert.equal(first.resultDocument, expected)
      assert.equal(editor.captureSelection().from, expected.indexOf('Two.') + 4)
      assert.ok(editor.undo())
      assert.equal(editor.captureSelection().document, before + after)
      assert.ok(editor.redo())
      assert.equal(editor.captureSelection().document, expected)
      const next = generate(editor, '\nAgain.', 'regenerate')
      assert.equal(next.resultDocument, expected.replace(first.generatedText, 'Again.'))
      assert.equal(editor.switchContinuation(next, first.generatedText)?.resultDocument, expected)
    })
  })
}

test('repeated prose inside an automatic beat switches and regenerates only the generated range', async t => {
  const beat = prepareAutomaticBeat('Echo.\n\nEcho.', 5, 'Let the voice repeat.', 'beat')
  const { editor, ranges, changes } = await mount(t, beat.source, beat.position)
  const passage = text => beat.source.slice(0, beat.position) + text + beat.source.slice(beat.position)
  await act(async () => {
    const first = generate(editor, 'Echo.', 'generate', 'line')
    const second = generate(editor, 'Silence.', 'regenerate')
    const third = generate(editor, 'Footsteps.', 'regenerate')
    assert.equal(second.resultDocument, passage('Silence.'))
    assert.equal(third.resultDocument, passage('Footsteps.'))
    assert.ok(editor.placeCursor(0))
    const switched = editor.switchContinuation(third, first.generatedText)
    assert.equal(switched?.resultDocument, passage('Echo.'))
    assert.equal(editor.captureSelection().from, beat.position + 'Echo.'.length)
    assert.equal(document.querySelector('.cm-generation-complete')?.textContent, 'Echo.')
    assert.deepEqual(ranges, [
      [beat.position, beat.position, 'Echo.'],
      [beat.position, beat.position + 'Echo.'.length, 'Silence.'],
      [beat.position, beat.position + 'Silence.'.length, 'Footsteps.'],
      [beat.position, beat.position + 'Footsteps.'.length, 'Echo.'],
    ])
    assert.equal(editor.switchContinuation(first, 'Stale.'), null, 'Identical text cannot revive an obsolete result')
    assert.ok(editor.undo())
    assert.ok(editor.redo())
    assert.deepEqual(changes.slice(-3), [[first.resultDocument, 'ai'], [third.resultDocument, 'ai'], [first.resultDocument, 'ai']])
    assert.deepEqual(editor.beginGeneration('regenerate'), { sceneText: beat.source, insertionPosition: beat.position })
    editor.appendGenerationChunk('The bell ')
    editor.appendGenerationChunk('rang.')
    const next = editor.finishGeneration('complete')
    assert.equal(next.resultDocument, passage('The bell rang.'))
    assert.ok(editor.undo())
    assert.equal(editor.captureSelection().document, first.resultDocument)
    assert.ok(editor.redo())
    const restored = editor.switchContinuation(next, second.generatedText)
    assert.equal(restored?.resultDocument, second.resultDocument)
    assert.equal(editor.beginGeneration().sceneText, second.resultDocument)
    editor.finishGeneration('cancelled')
  })
})

test('switches preserve separators, normalize newlines and reject unsafe or busy edits', async t => {
  const { editor, changes, ranges } = await mount(t, 'Before.\nAfter.', 8)
  await act(async () => {
    const first = generate(editor, 'One.')
    assert.equal(first.resultDocument, 'Before.\n\nOne.\n\nAfter.')
    for (const unsafe of [' ', '<!--arc:passage {}-->', '![private](secret.png)']) {
      assert.equal(editor.switchContinuation(first, unsafe), null)
    }
    const session = editor.beginDictation()
    assert.ok(session)
    assert.equal(editor.switchContinuation(first, 'Busy.'), null)
    assert.ok(editor.cancelDictation(session))
    assert.ok(editor.beginGeneration('regenerate'))
    assert.equal(editor.switchContinuation(first, 'Busy.'), null)
    assert.equal(editor.finishGeneration('cancelled'), null)
    assert.equal(changes.length, 1)
    const next = editor.switchContinuation(first, 'Two.\r\nThree.')
    assert.equal(next?.generatedText, 'Two.\nThree.')
    assert.equal(next.resultDocument, 'Before.\n\nTwo.\nThree.\n\nAfter.')
    assert.deepEqual(ranges.at(-1), [9, 13, 'Two.\nThree.'])
    assert.equal(editor.captureSelection().from, 9 + next.generatedText.length)
    assert.equal(editor.switchContinuation(first, 'Stale.'), null)
    assert.equal(changes.length, 2)
  })
})

for (const callback of ['updateDictation', 'finishDictation', 'cancelDictation']) {
  test(callback + ' cannot reinstate old prose after an external document revision', async t => {
    const { editor, render } = await mount(t, 'Before.')
    let session
    await act(async () => {
      session = editor.beginDictation()
      assert.ok(editor.updateDictation(session, 'Provisional'))
    })
    await render({ value: 'Newer manuscript text.' })
    await act(async () => {
      assert.equal(editor[callback](session, 'Late transcript'), false)
      assert.equal(editor.captureSelection().document, 'Newer manuscript text.')
      const retry = editor.beginDictation()
      assert.ok(retry)
      assert.ok(editor.cancelDictation(retry))
    })
  })
}

test('multiline dictation and rewrites normalize cursor offsets without changing surrounding prose', async t => {
  const { editor, changes, ranges } = await mount(t, 'At dusk.')
  await act(async () => {
    assert.ok(editor.replaceRange(editor.captureSelection(3, 8), 'dawn.\r\nLater', false, 'ai'))
    assert.equal(editor.captureSelection().from, 'At dawn.\nLater'.length)
    const session = editor.beginDictation()
    assert.ok(editor.updateDictation(session, 'One'))
    assert.ok(editor.updateDictation(session, 'One\r\nTwo'))
    assert.ok(editor.finishDictation(session, 'One\r\nTwo.'))
    assert.equal(editor.captureSelection().document, 'At dawn.\nLater One\nTwo.')
    assert.equal(editor.captureSelection().from, 'At dawn.\nLater One\nTwo.'.length)
    assert.equal(changes.length, 2, 'Provisional text never triggers autosave')
    assert.ok(ranges.slice(1).every(([from]) => from === 'At dawn.\nLater'.length))
    assert.ok(editor.undo())
    assert.equal(editor.captureSelection().document, 'At dawn.\nLater')
    assert.ok(editor.undo())
    assert.equal(editor.captureSelection().document, 'At dusk.')
  })
})

test('dictation skips selections containing image data or private Markdown', async t => {
  const prose = 'Before ![view](asset.png) <!--notes--> after.'
  const { editor } = await mount(t, prose)
  const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
  await act(async () => {
    for (const token of ['asset', 'notes']) {
      const anchor = prose.indexOf(token)
      view.dispatch({ selection: { anchor, head: anchor + token.length } })
      assert.equal(editor.beginDictation(), null)
    }
    assert.equal(editor.captureSelection().document, prose)
  })
})

test('manual changes inside or outside the passage and editor replacement invalidate the saved range', async t => {
  const { editor, render } = await mount(t, 'Original.')
  let first
  await act(async () => {
    first = generate(editor, 'Generated.')
    for (const start of [first.resultDocument.indexOf('Generated'), 0]) {
      assert.ok(editor.replaceRange(editor.captureSelection(start, start + 1), 'Writer'))
      const edited = editor.captureSelection().document
      assert.equal(editor.switchContinuation(first, 'Alternative.'), null)
      assert.equal(editor.beginGeneration('regenerate'), null)
      assert.equal(editor.captureSelection().document, edited)
      assert.ok(editor.undo())
    }
  })
  await render({ value: first.resultDocument, resumeSceneId: 'another-scene' })
  assert.equal(editor.switchContinuation(first, 'Wrong scene.'), null)
  assert.equal(editor.beginGeneration('regenerate'), null)
  await render({ readOnly: true })
  assert.equal(editor.switchContinuation(first, 'Read-only.'), null)
  assert.equal(editor.captureSelection().document, first.resultDocument)
})

test('cancelled and failed regeneration retain streamed prose but expose no completed alternative', async t => {
  const { editor } = await mount(t, 'Start.')
  await act(async () => {
    const first = generate(editor, 'Original.')
    for (const status of ['cancelled', 'error']) {
      assert.ok(editor.beginGeneration('regenerate'))
      editor.appendGenerationChunk('Part')
      editor.appendGenerationChunk('ial')
      const partial = editor.finishGeneration(status)
      assert.equal(partial.status, status)
      assert.equal(partial.resultDocument, 'Start.\n\nPartial')
      assert.equal(editor.switchContinuation(partial, 'Unsafe.'), null)
      assert.equal(editor.switchContinuation(first, 'Unsafe.'), null)
      assert.ok(editor.undo())
      assert.equal(editor.captureSelection().document, first.resultDocument)
    }
    const replacement = generate(editor, 'Whole scene.', 'generate', 'replace')
    assert.equal(editor.switchContinuation(replacement, 'Unsafe.'), null)
    assert.equal(editor.captureSelection().document, 'Whole scene.')
  })
})

test('a scene title change preserves the current dictation and its undo boundary', async t => {
  const { editor, render } = await mount(t, 'The ferry')
  let session
  await act(async () => {
    session = editor.beginDictation()
    assert.ok(session)
    assert.ok(editor.updateDictation(session, 'left'))
  })
  await render({ ariaLabel: 'The crossing Markdown editor' })
  assert.equal(document.querySelector('.cm-content')?.getAttribute('aria-label'), 'The crossing Markdown editor')
  await act(async () => {
    assert.ok(editor.finishDictation(session, 'left at dawn.'))
    assert.equal(editor.captureSelection().document, 'The ferry left at dawn.')
    assert.ok(editor.undo())
    assert.equal(editor.captureSelection().document, 'The ferry')
    assert.ok(editor.redo())
    assert.equal(editor.captureSelection().document, 'The ferry left at dawn.')
  })
})
