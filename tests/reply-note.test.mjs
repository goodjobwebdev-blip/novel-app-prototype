import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { replyNoteText, replyNoteTitle } from '../src/features/chat/reply-note.ts'

const timestamp = new Date(2026, 11, 12, 12).getTime()
const title = text => replyNoteTitle(text, 'World notes', timestamp)

test('a saved answer keeps Markdown in round order without copying private fields', () => {
  const first = '    indented code\n\n## **Names**\n\n- First  \n  continued'
  const last = '| Name | Age |\n| --- | --- |\n| Ada | 30 |\n'
  const rounds = [
    { content: first, thoughts: 'private' },
    { content: '  \n', toolActivity: ['search'] },
    { content: last, diagnostics: { model: 'fake' } },
  ]
  assert.equal(replyNoteText(rounds), first + '\n\n' + last)
  assert.equal(replyNoteText([rounds[1]]), '')
})

test('the first actual heading wins over prose, code examples and later headings', () => {
  const examples = 'Opening sentence.\n\n~~~md\n# Sample\n~~~\n\n'
  assert.equal(title(examples + '## **The** [passage](https://example.org) ##\n\n# Later'), 'The passage')
  assert.equal(title(examples + 'A lesser heading\n---\n\n# Later'), 'A lesser heading')
  assert.equal(title(examples), 'Opening sentence.')
})

test('the first meaningful sentence becomes a plain title up to 60 user-visible characters', () => {
  assert.equal(title('---\n\n...\n\n- **The road** bends here. The map is wrong.'), 'The road bends here.')
  assert.equal(title('Солнце взошло! Окна засияли.'), 'Солнце взошло!')
  assert.equal(title('a'.repeat(59) + '🪶🍃'), 'a'.repeat(59) + '🪶')
})

test('without a heading or prose the title uses the conversation and local date', () => {
  assert.equal(title('~~~\n# Inside code\n~~~\n\n...'), 'World notes · ' + new Date(timestamp).toLocaleDateString())
})
