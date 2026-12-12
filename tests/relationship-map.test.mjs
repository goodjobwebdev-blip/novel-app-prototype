import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildGraph, explore, focusOn, searchEntries, edgeLabel, edgeColor } from '../src/features/relationship-map/graph.ts'
import { frameGraph, layoutGraph } from '../src/features/relationship-map/layout.ts'
import { readVisit, saveVisit } from '../src/features/relationship-map/session.ts'

const entry = (id, category = 'Character', extra) => ({ id, title: id, category, bookId: 'book', ...extra })
const link = (sourceId, targetId, relationLabel = '', extra) =>
  ({ id: sourceId + '-' + targetId, bookId: 'book', sourceId, targetId, relationLabel, ...extra })
const graph = buildGraph([
  entry('Home', 'Place'), entry('John'), entry('Sarah'), entry('Company', 'Faction'), entry('Robert'),
  entry('Hidden', 'Event', { hiddenInBook: true }), entry('Old', 'Place', { archivedAt: 123 }),
], [
  link('John', 'Company', 'Works for', { includeWithSource: false }), link('Sarah', 'John', 'Loves'),
  link('Company', 'John', 'Employs'), link('Robert', 'Sarah'), link('John', 'Company'),
  link('John', 'Old'), link('Hidden', 'John'), link('Missing', 'Sarah'), link('John', 'John'),
  link('John', 'Home', 'Wrong owner', { bookId: 'another' }),
])

test('both directions stay distinct, hidden or missing endpoints and duplicates stay out', () => {
  assert.equal(graph.first.id, 'John')
  const near = explore(graph, focusOn('John'))
  assert.deepEqual([...near.ids], ['John', 'Company', 'Sarah'])
  assert.deepEqual(near.edges.map(edgeLabel), ['Works for', 'Loves', 'Employs'])
  assert.equal(near.edges[0].includeWithSource, false)
  const expanded = explore(graph, { ...focusOn('John'), expanded: ['Sarah'] })
  assert.deepEqual([...expanded.ids], ['John', 'Company', 'Sarah', 'Robert'])
  assert.equal(edgeLabel(expanded.edges.at(-1)), 'Related to')
  const all = explore(graph, { ...focusOn('John'), all: true })
  assert.equal(all.ids.size, 5)
  assert.ok(all.ids.has('Home'))
  assert.equal(edgeColor({ color: 'url(https://example.test/)' }), 'var(--accent)')
})

test('search and custom categories work across neighborhoods and keep only relevant edges', () => {
  assert.equal(searchEntries(graph, '  robeRT ', '')[0].id, 'Robert')
  assert.equal(searchEntries(graph, 'fact', 'Faction')[0].id, 'Company')
  assert.equal(searchEntries(graph, 'Sarah', 'Place').length, 0)
  const people = explore(graph, { ...focusOn('Company'), all: true, category: 'Character' })
  assert.deepEqual(people.edges.map(e => e.id), ['Sarah-John', 'Robert-Sarah'])
  assert.equal(people.ids.size, 3)
})

test('positions stay fixed through expansion, reciprocal arcs diverge, and framing handles a phone', () => {
  const view = focusOn('John')
  const near = layoutGraph(graph, explore(graph, view))
  const expanded = layoutGraph(graph, explore(graph, { ...view, expanded: ['Sarah'] }))
  for (const [id, point] of near.positions) assert.deepEqual(point, expanded.positions.get(id))
  assert.notDeepEqual(near.paths[0].control, near.paths[2].control)
  assert.notDeepEqual(near.paths[0].label, near.paths[2].label)
  const frame = frameGraph(near.positions, { width: 375, height: 525 })
  for (const point of near.positions.values()) {
    const x = frame.x + point.x * frame.zoom, y = frame.y + point.y * frame.zoom
    assert.ok(x > 60 && x < 315 && y > 45 && y < 480)
  }
})

test('phone framing includes the outer portraits of a six-neighbor hub and leaves arrowheads clear', () => {
  const people = ['A','B','C','D','E','F','G'].map(id => entry(id))
  const hub = buildGraph(people, people.slice(1).map(item => link('A', item.id)))
  const { positions, paths } = layoutGraph(hub, explore(hub, focusOn('A')))
  const frame = frameGraph(positions, { width: 375, height: 525 }, 'A')
  for (const point of positions.values()) {
    const x = frame.x + point.x * frame.zoom
    assert.ok(x > 30 && x < 345)
  }
  for (const path of paths) {
    const target = positions.get(path.edge.targetId)
    assert.ok(Math.hypot(path.end.x - target.x, path.end.y - target.y + 14) > 34)
  }
})

test('a bounded hub and cycle have predictable progressive and full layouts without duplicate slots', () => {
  const entries = Array.from({ length: 240 }, (_, i) => entry(String(i)))
  const links = entries.slice(1).flatMap(({ id }, i) => [link('0', id), link(id, String((i + 1) % 239 + 1))])
  const large = buildGraph(entries, links)
  assert.equal(explore(large, focusOn('0')).ids.size, 7)
  const all = explore(large, { ...focusOn('0'), all: true })
  const { positions, paths } = layoutGraph(large, all)
  assert.equal(paths.length, 478)
  assert.equal(new Set([...positions.values()].map(point => point.x + ',' + point.y)).size, 240)
  assert.ok(paths.every(path => Number.isFinite(path.angle) && Number.isFinite(path.label.x)))
})

test('viewport and expanded neighborhood are isolated, with safe recovery from stale device data', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map()
  t.after(() => previous ? Object.defineProperty(globalThis, 'localStorage', previous) : delete globalThis.localStorage)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
  } })
  const state = { activeId: 'John', selected: 'Sarah', scope: { ...focusOn('John'), expanded: ['Sarah'] },
    frame: { width: 390, height: 560, x: -88, y: 120, zoom: 1.4 } }
  saveVisit('book-1', state)
  assert.deepEqual(readVisit('book-1', graph, 'John'), state)
  assert.equal(readVisit('book-2', graph, 'John').frame, undefined)
  assert.equal(readVisit('world-1', graph, 'John').frame, undefined)
  assert.equal(readVisit('book-1', graph, 'Robert').scope.focus, 'Robert')
  saveVisit('book-1', { ...state, frame: { ...state.frame, zoom: 0 } })
  assert.equal(readVisit('book-1', graph, 'John').frame, undefined)
  values.set('book-1', '{')
  assert.equal(readVisit('book-1', graph, null).scope.focus, 'John')
})
