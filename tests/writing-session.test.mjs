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

function historyStorage(t) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const rows = new Map()
  const storage = () => {
    const data = new Map()
    return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) }
  }
  withStorage(t, storage())
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => rows.get(key), setItem: (key, value) => rows.set(key, value),
  } })
  return rows
}

test('daily activity separates books, scenes and AI words, and survives resetting or reopening a session', t => {
  const saved = historyStorage(t)
  let now = new Date(2026, 11, 12, 12).getTime()
  const session = createWritingSession('story', () => now)
  session.record('', 'A distant star', 'writer', 'outpost')
  now += 60_000
  session.record('A distant star', 'A star', 'writer', 'outpost')
  session.record('', 'On Earth', 'ai', 'home')
  session.record('On Earth', 'Earth', 'ai', 'home')
  session.record('Earth', 'Ignored on import', 'external', 'home')
  const key = '2026-12-12'
  const day = session.history(now, true)[key]
  assert.deepEqual(day, {
    sessions: 1, elapsedMs: 60_000, added: 5, removed: 2,
    scenes: { outpost: { added: 3, removed: 1 }, home: { added: 2, removed: 1 } },
  })
  assert.equal(session.history(now, false)[key].added, 3)
  assert.equal(session.history(now, false)[key].removed, 1)
  session.reset()
  now += 60_000
  assert.deepEqual(createWritingSession('other', () => now).history(now, true), {})
  const restored = createWritingSession('story', () => now)
  assert.deepEqual(restored.history(now, true)[key], day)
  restored.record('A star', 'A star shines', 'writer', 'outpost')
  assert.equal(restored.history(now, true)[key].sessions, 2)
  assert.doesNotMatch([...saved.values()].join(''), /distant|Earth|star|shines/)
})

test('daily writing time splits at local midnight without double counting a live preview', async t => {
  historyStorage(t)
  const { periodTotals } = await import('../src/features/editor/writing-history.ts')
  const minute = 60_000
  let now = new Date(2026, 11, 31, 23, 58).getTime()
  const tracker = createWritingSession('story', () => now)
  tracker.record('', 'Last scene', 'writer', 's1')
  now += 3 * minute
  const days = () => tracker.history(now, false)
  assert.equal(days()['2026-12-31'].elapsedMs, 2 * minute)
  assert.equal(days()['2027-01-01'].elapsedMs, minute)
  tracker.record('Last scene', 'Last', 'writer', 's1')
  now += 30 * minute
  tracker.record('', 'New chapter', 'writer', 's2')
  const totals = periodTotals(days(), new Date(now))
  assert.equal(days()['2027-01-01'].sessions, 2)
  assert.deepEqual(totals.today, { net: 1, elapsedMs: 6 * minute })
  assert.deepEqual(totals.month, totals.today)
  assert.deepEqual(totals.week, { net: 3, elapsedMs: 8 * minute })
  tracker.reset()
  assert.deepEqual(createWritingSession('story', () => now).history(now, false), days())
})
