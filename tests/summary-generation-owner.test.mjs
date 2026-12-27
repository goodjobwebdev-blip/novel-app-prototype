import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { summaryGenerationOwnsUi } from '../src/features/writing/summary-generation-owner.ts'

const owner = { requestId: 7, bookId: 'book-a', summaryId: 'summary-a' }

test('summary completion owns UI only for the exact request, book, summary, and editor screen', () => {
  assert.equal(summaryGenerationOwnsUi(owner, owner, { bookId: 'book-a', documentId: 'summary-a', screen: 'editor' }), true)
  assert.equal(summaryGenerationOwnsUi(owner, { ...owner, requestId: 8 }, { bookId: 'book-a', documentId: 'summary-a', screen: 'editor' }), false)
  assert.equal(summaryGenerationOwnsUi(owner, owner, { bookId: 'book-b', documentId: 'summary-a', screen: 'editor' }), false)
  assert.equal(summaryGenerationOwnsUi(owner, owner, { bookId: 'book-a', documentId: 'scene-b', screen: 'editor' }), false)
  assert.equal(summaryGenerationOwnsUi(owner, owner, { bookId: 'book-a', documentId: 'summary-a', screen: 'chat' }), false)
})
