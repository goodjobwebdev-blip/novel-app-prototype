import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { insertMention, mentionMarkdown, mentionQuery, moveMentions, removeMention, trimMentions, validMentions } from '../src/features/chat/chat-mentions.ts'
import { clearDraft, draftKey, readDraft, setDraftPassage, writeDraft } from '../src/features/chat/chat-drafts.ts'

test('only selected ranges survive edits and trimming, even for duplicate names', () => {
  const title = 'Анна'
  const value = '  🌊 @A'
  const a = insertMention(value, [], mentionQuery(value, value.length), { entityId: 'one', title })
  const b = insertMention(a.text + '@', a.mentions, mentionQuery(a.text + '@', a.caret + 1), { entityId: 'two', title })
  const trimmed = trimMentions(b.text, b.mentions)
  assert.deepEqual(trimmed.map(m => m.from), [3, 9])
  const text = b.text.trim()
  assert.equal(mentionMarkdown(text, trimmed), '🌊 [@Анна](arc-mention:0) [@Анна](arc-mention:1)')
  const edited = text.replace('Анна', 'Аннет')
  const remaining = moveMentions(text, edited, trimmed)
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].entityId, 'two')
  assert.equal(remaining[0].from, 10)
  const removed = removeMention(b.text, b.mentions, b.mentions[0])
  assert.equal(removed.text, a.text)
  assert.equal(removed.mentions[0].entityId, 'two')
  assert.equal(removed.caret, a.mentions[0].from)
})

test('email addresses, plain names and malformed stored ranges never select a source', () => {
  assert.equal(mentionQuery('a@b', 3), undefined)
  assert.equal(mentionQuery('@The Pub', 8).query, 'The Pub')
  assert.equal(validMentions('@Anna').length, 0)
  assert.equal(validMentions('@Anna', [null, { from: -1, to: 5, label: '@Anna', entityId: 'x' }]).length, 0)
  const { text, mentions } = insertMention('@', [], { from: 0, to: 1 }, { entityId: 'id', title: 'a [b]*' })
  assert.equal(mentionMarkdown(text, mentions), String.raw`[@a \[b\]\*](arc-mention:0) `)
})

test('a passage and mentions coexist in an unsent draft and editing moves the caret offsets', t => {
  const key = draftKey('book', 'chat')
  t.after(() => clearDraft(key))
  const item = insertMention('@', [], { from: 0, to: 1 }, { entityId: 'id', title: 'Ada' })
  writeDraft(key, item.text, null, item.mentions, item.caret)
  setDraftPassage(key, { bookId: 'book', text: 'passage' })
  assert.equal(readDraft(key).start, item.caret)
  writeDraft(key, 'See ' + item.text, null)
  assert.equal(readDraft(key).mentions[0].from, 4)
  assert.equal(readDraft(key).discussion.text, 'passage')
  writeDraft(key, 'See @Ava ', null)
  assert.equal(readDraft(key).mentions, undefined)
})

test('deleting either same-name mention keeps only the other source in the restored draft', t => {
  const key = draftKey('book', 'names')
  t.after(() => clearDraft(key))
  const value = '@Mara '
  const pair = [0, 6].map((from, i) => ({ from, to: from + 5, label: '@Mara', entityId: ['note', 'character'][i] }))
  for (const [caret, expected] of [[0, 'character'], [6, 'note']]) {
    writeDraft(key, value + value, null, pair)
    writeDraft(key, value, { value, selectionStart: caret, selectionEnd: caret })
    assert.deepEqual(readDraft(key).mentions.map(m => m.entityId), [expected])
  }
  writeDraft(key, value + value, null, [pair[0]])
  writeDraft(key, value, { value, selectionStart: 0, selectionEnd: 0 })
  assert.equal(readDraft(key).mentions, undefined, 'a manually typed name must not inherit the deleted reference')
  assert.deepEqual(moveMentions(value + value, value, pair), [], 'ambiguous programmatic changes carry no guessed source')
  assert.deepEqual(moveMentions(value, value + value, [pair[0]], 6), [{ ...pair[1], entityId: 'note' }])
  assert.deepEqual(moveMentions(value, value + value, [pair[0]], 12), [pair[0]])
})
