import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { trimGeneratedProse } from '../src/features/writing/generation-trim.ts'

test('sentence trimming keeps completed dialogue, punctuation, emphasis and joining spaces', () => {
  for (const complete of [' “Really?!”', '«Так…»', 'He *left.*', '終わった。', 'Done...', '.']) {
    assert.equal(trimGeneratedProse(complete + ' Then she', 'sentence'), complete)
    assert.equal(trimGeneratedProse(complete, 'paragraph'), complete)
  }
  assert.equal(trimGeneratedProse('帰った。彼は', 'sentence'), '帰った。')
  assert.equal(trimGeneratedProse('Done. He paid Dr. Adams 3.14 for', 'sentence'), 'Done.')
  assert.equal(trimGeneratedProse('Only a fragment', 'sentence'), '')
})

test('paragraph mode drops complete sentences in the unfinished paragraph only', () => {
  for (const separator of ['\n', '\n\n', '\n  \n']) {
    const prose = 'First.' + separator + 'Second. A fragment '
    assert.equal(trimGeneratedProse(prose, 'off'), prose)
    assert.equal(trimGeneratedProse(prose, 'sentence'), 'First.' + separator + 'Second.')
    assert.equal(trimGeneratedProse(prose, 'paragraph'), 'First.')
  }
  assert.equal(trimGeneratedProse('First. A fragment', 'paragraph'), '')
})
