import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { LatestAsyncIntent, bookScopeMatches } from '../src/app/book-scope-guard.ts'

test('latest async intent invalidates earlier book navigation work', () => {
  const intent = new LatestAsyncIntent()
  const a = intent.begin()
  const b = intent.begin()
  assert.equal(intent.isCurrent(a), false)
  assert.equal(intent.isCurrent(b), true)
  intent.invalidate()
  assert.equal(intent.isCurrent(b), false)
})

test('book scope guards reject cross-book identity', () => {
  assert.equal(bookScopeMatches('book-a', 'book-a'), true)
  assert.equal(bookScopeMatches('book-a', 'book-b'), false)

})
