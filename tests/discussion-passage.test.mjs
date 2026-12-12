import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { captureDiscussionPassage, locateDiscussionPassage } from '../src/features/chat/discussion-passage.ts'
import { clearDraft, draftKey, readDraft, setDraftPassage, writeDraft } from '../src/features/chat/chat-drafts.ts'

const origin = { bookId: 'book', sceneId: 'scene', chapterTitle: 'One', sceneTitle: 'Window', scrollTop: 200 }

test('a selection starting in a private comment and ending inside a hidden beat captures only prose', () => {
  const document = '<!--secret-->The lamp lit.<!--arc:block {"id":"a","type":"beat","text":"private"}-->'
  const passage = captureDiscussionPassage(origin, { document, from: 6, to: document.length - 4 })
  assert.equal(passage.text, 'The lamp lit.')
  assert.equal(passage.wordCount, 3)
  assert.doesNotMatch(JSON.stringify(passage), /secret|arc:block|private/)
  assert.equal(captureDiscussionPassage(origin, { document, from: 5, to: 8 }), undefined)
  const [range] = locateDiscussionPassage(document, passage)
  assert.equal(document.slice(range.from, range.to), passage.text)
})

test('a changed quotation does not relocate to another identical phrase in the scene', () => {
  const document = 'Door. Door.'
  const passage = captureDiscussionPassage(origin, { document, from: 0, to: 5 })
  assert.equal(locateDiscussionPassage('Gate. Door.', passage).length, 0)
  assert.equal(passage.text, 'Door.')
})

test('a draft can hold a passage on its own and preserves text and selection when removed', () => {
  const key = draftKey('book', 'draft')
  const passage = captureDiscussionPassage(origin, { document: 'Door.', from: 0, to: 5 })
  try {
    setDraftPassage(key, passage)
    writeDraft(key, '', null)
    assert.equal(readDraft(key).discussion.text, 'Door.')
    writeDraft(key, 'Why?', { value: 'Why?', selectionStart: 2, selectionEnd: 3, scrollTop: 10 })
    const submitted = readDraft(key)
    setDraftPassage(key)
    clearDraft(key, submitted.revision)
    assert.equal(readDraft(key).text, 'Why?')
    assert.equal(readDraft(key).start, 2)
    assert.equal(readDraft(key).discussion, undefined)
  } finally { clearDraft(key) }
})

test('sending an old revision never consumes a reattached copy of the same selection', t => {
  const key = draftKey('book', 'reattached')
  t.after(() => clearDraft(key))
  const quote = captureDiscussionPassage(origin, { document: 'Window', from: 0, to: 6 })
  setDraftPassage(key, quote)
  writeDraft(key, 'First', null)
  const submitted = readDraft(key)
  writeDraft(key, 'Next', null)
  setDraftPassage(key, quote)
  clearDraft(key, submitted.revision)
  assert.equal(readDraft(key).text, 'Next')
  assert.equal(readDraft(key).discussion.text, 'Window')
})
