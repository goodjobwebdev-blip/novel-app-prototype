import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { countWords, createWritingSession, sessionWords, writingTime } from '../src/features/editor/writing-session.ts'

function withStorage(t, storage) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor)
    else delete globalThis.sessionStorage
  })
}

test('scene and book totals count prose, ignoring private blocks, images and link targets', () => {
  const text = "Лес don't well-known [two words](https://example.test/quiet) https://example.test/river"
  assert.equal(countWords(text), 5)
  assert.equal(countWords(text + '\n<!-- private comment -->\n<!--arc:block {"type":"beat","id":"a","text":"hidden words"}-->\n![a map](coast.png)'), 5)
})

test('writing session adds net changes across scenes and persists only totals per book in the tab', t => {
  const data = new Map()
  withStorage(t, { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) })
  const clock = () => 82
  const draft = createWritingSession('book', clock)
  assert.equal(draft.snapshot(), null)
  draft.record('Old', 'Old new sentence.', 'writer')
  draft.record('Old new sentence.', 'Another entire scene now open', 'external')
  draft.record('Another entire scene now open', 'Another entire scene', 'writer')
  draft.record('Another entire scene', 'Another scene', 'writer')
  assert.equal(sessionWords(draft.snapshot(), false), -1)
  assert.equal(data.size, 1)
  assert.deepEqual(JSON.parse([...data.values()][0]), { lastEdit: 82, elapsedMs: 0, words: -1, aiWords: 0 })
  const second = createWritingSession('unrelated', clock)
  assert.equal(second.snapshot(), null)
  second.record('', 'Elsewhere', 'writer')
  const restored = createWritingSession('book', clock)
  assert.equal(sessionWords(restored.snapshot(), false), -1)
  restored.reset()
  assert.equal(createWritingSession('book', clock).snapshot(), null)
  assert.equal(sessionWords(createWritingSession('unrelated', clock).snapshot(), false), 1)
})

test('generated words remain optional across edits and undone generations without access to storage', t => {
  const denied = () => { throw new Error('Storage disabled') }
  withStorage(t, { getItem: denied, setItem: denied, removeItem: denied })
  const session = createWritingSession('book')
  session.record('', 'A sentence', 'writer')
  session.record('A sentence', 'A sentence with extra words', 'ai')
  assert.equal(sessionWords(session.snapshot(), false), 2)
  assert.equal(sessionWords(session.snapshot(), true), 5)
  session.record('A sentence with extra words', 'A sentence', 'ai')
  assert.equal(sessionWords(session.snapshot(), false), 2)
  assert.equal(sessionWords(session.snapshot(), true), 2)
  session.reset()
  assert.equal(session.snapshot(), null)
})

test('writing time pauses after five idle minutes and a half-hour gap starts a fresh session', t => {
  withStorage(t, undefined)
  const minute = 60_000
  let now = 0
  const session = createWritingSession('book', () => now)
  session.record('', 'One', 'writer')
  assert.equal(writingTime(session.snapshot(), minute), minute)
  now += 10 * minute
  assert.equal(writingTime(session.snapshot(), now), 5 * minute)
  session.record('One', 'One two', 'writer')
  assert.equal(writingTime(session.snapshot(), now + minute), 6 * minute)
  assert.equal(sessionWords(session.snapshot(), false), 2)
  now += 30 * minute
  session.record('One two', 'One two three', 'writer')
  assert.equal(sessionWords(session.snapshot(), false), 1)
  assert.equal(writingTime(session.snapshot(), now), 0)
  now += 30 * minute - 1
  session.expire()
  assert.ok(session.snapshot())
  now++
  session.expire()
  assert.equal(session.snapshot(), null)
})
