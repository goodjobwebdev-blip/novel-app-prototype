import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { compareDrafts } from '../src/features/scene-drafts/draft-diff.ts'

function roundTrip(before, after) {
  const changes = compareDrafts(before, after)
  const without = kind => changes.filter(item => item.kind !== kind).map(item => item.text).join('')
  assert.equal(without('added'), before)
  assert.equal(without('removed'), after)
  assert.ok(changes.every((item, index) => item.text && item.kind !== changes[index - 1]?.kind))
  return changes
}

test('scene comparison highlights changed words without replacing the paragraph between them', () => {
  const changes = roundTrip('A red ship.\n\nWe waited at dawn.', 'A blue ship.\n\nWe waited at dusk.')
  assert.deepEqual(changes.filter(item => item.kind !== 'same'), [
    { kind: 'removed', text: 'red' }, { kind: 'added', text: 'blue' },
    { kind: 'removed', text: 'dawn' }, { kind: 'added', text: 'dusk' },
  ])
  assert.ok(changes.some(item => item.kind === 'same' && item.text === ' ship.\n\nWe waited at '))
})

test('insertion, deletion, repeated words and line endings reconstruct either draft exactly', () => {
  assert.deepEqual(roundTrip('', ''), [])
  assert.deepEqual(roundTrip('Only.', ''), [{ kind: 'removed', text: 'Only.' }])
  assert.deepEqual(roundTrip('', 'New.'), [{ kind: 'added', text: 'New.' }])
  const drafts = ['One one one', 'One\r\n\r\ntwo', 'One  two', '  ', '白い雲 👩🏽‍🚀', '青い雲 🦊', 'Чай, ещё чай.']
  for (const before of drafts) for (const after of drafts) roundTrip(before, after)
})

test('the comparison omits hidden blocks, private comments and image links', () => {
  const left = 'One<!--arc:block {"id":"a","type":"beat","text":"Never show"}-->.'
  const right = 'One<!--private-->![hidden](secret.png).'
  assert.deepEqual(compareDrafts(left, right), [{ kind: 'same', text: 'One.' }])
})

test('a wholesale rewrite has a bounded edit list and preserves matching boundaries', () => {
  const changes = roundTrip('Start. ' + 'old '.repeat(3000) + 'End.', 'Start. ' + 'new '.repeat(3000) + 'End.')
  assert.equal(changes.length, 4)
  assert.equal(changes[0].text, 'Start. ')
  assert.equal(changes.at(-1).text, ' End.')
})
