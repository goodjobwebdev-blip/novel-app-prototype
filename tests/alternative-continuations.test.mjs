import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { instructionAfterSwitch, recordContinuation } from '../src/features/alternatives/continuations.ts'

function completed(generatedText, sceneText = 'Before.', insertionPosition = sceneText.length) {
  return {
    sceneText, insertionPosition, generatedText, status: 'complete',
    resultDocument: sceneText.slice(0, insertionPosition) + '\n\n' + generatedText + sceneText.slice(insertionPosition),
  }
}

test('regenerating from a previous choice appends a version without losing later choices or an unsent Arc draft', () => {
  const first = recordContinuation(undefined, 'generate', completed('Day.'), 'Open the door')
  const second = recordContinuation(first, 'regenerate', completed('Night.'), 'Close the door')
  assert.equal(instructionAfterSwitch(second, 0, 'Close the door'), 'Open the door')
  assert.equal(instructionAfterSwitch(second, 0, 'Keep it ajar'), 'Keep it ajar')
  const earlier = { ...second, result: first.result, index: 0 }
  const third = recordContinuation(earlier, 'regenerate', completed('Day.'), 'Keep it ajar')
  assert.equal(third.index, 2)
  assert.deepEqual(third.versions, [
    { text: 'Day.', instruction: 'Open the door' },
    { text: 'Night.', instruction: 'Close the door' },
    { text: 'Day.', instruction: 'Keep it ajar' },
  ])
  assert.equal(first.versions.length, 1)
  assert.equal(second.versions.length, 2)
})

test('incomplete requests preserve existing choices and new passages start separate histories', () => {
  const prior = recordContinuation(undefined, 'generate', completed('One.'), 'Old')
  for (const status of ['error', 'cancelled']) {
    assert.ok(recordContinuation(prior, 'regenerate', { ...completed('Partial'), status }, 'New') === prior)
  }
  assert.ok(recordContinuation(prior, 'regenerate', completed(''), 'New') === prior)
  for (const [mode, next] of [
    ['generate', completed('Two.')],
    ['regenerate', completed('Two.', 'Another scene.')],
    ['regenerate', completed('Two.', 'Before.', 0)],
  ]) {
    const current = recordContinuation(prior, mode, next, 'Next')
    assert.deepEqual(current.versions, [{ text: 'Two.', instruction: 'Next' }])
    assert.equal(current.index, 0)
  }
})
