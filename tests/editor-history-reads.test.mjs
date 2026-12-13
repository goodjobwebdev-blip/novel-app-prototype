import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { history, undoDepth } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { createEditorStateWithHistory } from '../src/features/editor/editor-history-bridge.ts'

test('history tracking does not flatten manuscript text during selection or editing updates', t => {
  const key = 'synthetic-book:synthetic-draft'
  const source = Array.from({ length: 64 }, (_, n) => 'Scene line ' + n).join('\n')
  const open = doc => createEditorStateWithHistory({ doc, extensions: [history()] }, key)
  let state = open(source)
  const listeners = state.facet(EditorView.updateListener)
  assert.equal(listeners.length, 1)
  function apply(change) {
    state = state.update(change).state
    for (const listener of listeners) listener({ state })
  }
  const prototype = Object.getPrototypeOf(state.doc)
  const original = prototype.toString
  let copies = 0
  const spy = t.mock.method(prototype, 'toString', function () {
    copies++
    return original.call(this)
  })
  assert.equal(state.doc.toString(), source)
  assert.equal(copies, 1, 'instrumentation sees the full document')
  copies = 0
  for (let i = 1; i <= 32; i++) apply({ selection: { anchor: i } })
  apply({ changes: { from: 0, insert: 'A' } })
  assert.equal(copies, 0)
  spy.mock.restore()
  const restored = open('A' + source)
  assert.equal(restored.selection.main.head, state.selection.main.head)
  assert.equal(undoDepth(restored), 1)
  assert.equal(undoDepth(open('B' + source)), 0, 'equal length does not imply the same text')
})
