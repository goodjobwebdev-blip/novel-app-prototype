import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBookPlan } from '../src/features/book-plan/book-plan.ts'
import {
  buildThreadTimelines, isThreadColor, isThreadStatus, matchesThreads,
  readThreadLinks, readThreads, threadStatuses,
} from '../src/features/plot-threads/threads.ts'

const thread = (id, status = 'Unresolved') => ({ id, name: id, status, color: '#A8b3cF', description: 'Clues' })
const row = (type, id, parentId, order, plotThreadLinks) => ({
  type, id, title: id, parentId, order, bookId: 'book', createdAt: 1, updatedAt: 1, plotThreadLinks,
})
const chapter = (id, order, parent = 'book') => row('chapter', id, parent, order)
const scene = (id, parent, order, links) => row('scene', id, parent, order, links)
const link = (threadId, note = '') => ({ threadId, note })
const timelines = (threads, outline) => buildThreadTimelines(threads, buildBookPlan('book', outline, []))

test('readers handle old books and sanitize malformed threads and duplicate links without mutating metadata', () => {
  assert.deepEqual(readThreads({ type: 'book' }), [])
  assert.deepEqual(readThreadLinks(scene('Start', 'Harbor', 0)), [])
  assert.deepEqual(readThreads({ plotThreads: {} }), [])
  const valid = Object.freeze(thread('Letter'))
  const damaged = Object.freeze({ id: ' Missing ', name: ' Key ', description: 12, status: 'Lost', color: 'var(--accent)' })
  const book = { plotThreads: [null, 5, {}, { id: 'Letter', name: '  ' }, valid, damaged, thread('Letter', 'Resolved')] }
  assert.deepEqual(readThreads(book), [
    thread('Letter'), { id: 'Missing', name: 'Key', color: '#c6a86b', description: '', status: 'Active' },
  ])
  assert.ok(isThreadColor('#A8b3cF'))
  for (const value of ['#abc', 'red', '#ff1234ff', 'url(a)', '#abcdef;', null]) assert.ok(!isThreadColor(value))
  assert.ok(!isThreadStatus('resolved'))
  const links = [false, null, {}, link(' '), link('Letter', '  note\n  '), link('Letter', 'duplicate'), link(' Missing ', {})]
  assert.deepEqual(readThreadLinks(scene('Clue', 'Harbor', 0, links)), [link('Letter', '  note\n  '), link('Missing')])
  assert.deepEqual(readThreadLinks(row('chapter', 'Start', 'book', 0, links)), [])
})

test('thread filters match any chosen ID, and no selection includes unlinked scenes', () => {
  const opening = scene('Opening', 'Port', 0, [link('Letter'), link('Map')])
  const empty = scene('Closing', 'Port', 1, [])
  assert.ok(matchesThreads(opening, []))
  assert.ok(matchesThreads(empty, []))
  assert.ok(matchesThreads(opening, ['Key', 'Map']))
  assert.ok(matchesThreads(opening, ['Letter']))
  assert.ok(!matchesThreads(opening, ['Key']))
  assert.ok(!matchesThreads(empty, ['Letter', 'Map']))
})

test('only unresolved threads with an appearance at least three chapters ago are overdue', () => {
  const linked = scene('The letter', 'Mail', 0, [link('Letter')])
  const outline = [chapter('Mail', 0), linked, chapter('Road', 1), chapter('Keep', 2)]
  const [recent] = timelines([thread('Letter')], outline)
  assert.equal(recent.gap, 2)
  assert.ok(!recent.overdue)
  outline.push(chapter('Return', 3))
  for (const status of threadStatuses) {
    const [tracked, absent] = timelines([thread('Letter', status), thread('Key')], outline)
    assert.equal(tracked.gap, 3)
    assert.equal(tracked.overdue, status === 'Unresolved')
    assert.deepEqual(absent, { thread: thread('Key'), events: [], gap: 0, overdue: false })
  }
  assert.ok(timelines([thread('Letter')], [...outline, chapter('Home', 4)])[0].overdue)
  assert.ok(!buildThreadTimelines([thread('Letter')], [])[0].overdue)
})

test('plan order drives each timeline across acts, standalone chapters and moved scenes', () => {
  const moved = scene('Signal', 'Harbor', 0, [link('Letter', 'Found'), link('Key', 'Lost'), link('unknown')])
  const outline = [
    chapter('Island', 0), chapter('Harbor', 1, 'Voyage'), row('act', 'Voyage', 'book', 0),
    chapter('Dock', 0, 'Voyage'), scene('Guard', 'Harbor', 1, [link('Letter', 'Sent')]),
    scene('Map', 'Dock', 0, [link('Key', 'Taken')]), moved,
    { ...scene('Foreign', 'Island', 0, [link('Letter')]), bookId: 'another' },
  ]
  const threads = [thread('Key'), thread('Letter')]
  const [key, letter] = timelines(threads, outline)
  assert.deepEqual(key.events.map(event => [event.scene.id, event.chapterNumber, event.note]), [
    ['Map', 1, 'Taken'], ['Signal', 2, 'Lost'],
  ])
  assert.deepEqual(letter.events.map(event => event.scene.id), ['Signal', 'Guard'])
  assert.equal(letter.events[0].chapterLabel, 'Chapter 2 · Harbor')
  const [newKey, newLetter] = timelines(threads, outline.map(item => item === moved ? { ...item, parentId: 'Island' } : item))
  assert.deepEqual(newLetter.events.map(event => [event.scene.id, event.note]), [['Guard', 'Sent'], ['Signal', 'Found']])
  assert.equal(newKey.events.at(-1).chapterLabel, 'Chapter 3 · Island')
  assert.equal(newKey.gap, 0)
  assert.equal(newLetter.gap, 0)
  assert.equal(letter.gap, 1)
})

test('imported scenes with tied positions follow manuscript order and hidden scenes do not count as appearances', () => {
  const outline = [
    chapter('Harbor', 0), chapter('Hill', 1), chapter('Road', 2), chapter('Home', 3),
    { ...scene('Arrival', 'Harbor', 0, [link('Key')]), createdAt: 2 },
    scene('Dock', 'Harbor', 0, [link('Key')]),
    scene('Boat', 'Harbor', 0, [link('Key')]),
    { ...scene('Hidden', 'Home', 0, [link('Key')]), hiddenInBook: true },
  ]
  const [key] = timelines([thread('Key')], outline)
  assert.deepEqual(key.events.map(event => event.scene.id), ['Boat', 'Dock', 'Arrival'])
  assert.equal(key.gap, 3)
  assert.ok(key.overdue)
})

test('moving an entire chapter reorders thread events, carries their notes and updates the gap', () => {
  const outline = [
    chapter('Harbor', 0), chapter('Road', 1), chapter('Hill', 2), chapter('Lake', 3), chapter('Home', 4),
    scene('Dock', 'Harbor', 0, [link('Key', 'Lost')]),
    scene('Crossing', 'Road', 0, [link('Key', 'Found')]),
  ]
  const [before] = timelines([thread('Key')], outline)
  assert.deepEqual(before.events.map(event => event.scene.id), ['Dock', 'Crossing'])
  assert.ok(before.overdue)
  const [after] = timelines([thread('Key')], outline.map(item => item.id === 'Harbor' ? { ...item, order: 5 } : item))
  assert.deepEqual(after.events.map(event => [event.scene.id, event.chapterLabel, event.note]), [
    ['Crossing', 'Chapter 1 · Road', 'Found'], ['Dock', 'Chapter 5 · Harbor', 'Lost'],
  ])
  assert.equal(after.gap, 0)
  assert.ok(!after.overdue)
})
