import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { replaceVoiceLine, startReview, voiceAlternative, voiceSource } from '../src/features/character-voice/review.ts'

function session(text, from = 0, to = text.length) {
  const state = { editorId: 'original', revision: 1, document: text, writes: 0 }
  const editor = {
    captureSelection(from = 0, to = from) {
      return { ...state, text: state.document.slice(from, to), from, to }
    },
    replaceRange(target, insert, allowProtected, origin) {
      assert.equal(allowProtected, false)
      assert.equal(origin, 'ai')
      state.document = state.document.slice(0, target.from) + insert + state.document.slice(target.to)
      state.revision++
      state.writes++
      return true
    },
  }
  const review = startReview(editor.captureSelection(from, to), [{ id: 'alice', title: 'Alice' }], [])
  return { state, editor, review }
}

test('scene masking preserves source offsets and excludes private blocks, placeholders, code and linked text', () => {
  const source = [
    '![“Private”](image.png)', '<!--arc:block {"id":"a","type":"comment","text":"“Private”"}-->',
    '[[“Private”]]', '[“Private”](https://example.test)', '\x60“Private”\x60',
    '“Across <!-- Private --> markup”', '🌝 “Public!”', '<!-- “Private”',
  ].join('\n\n')
  const masked = voiceSource(source)
  assert.equal(masked.length, source.length)
  assert.doesNotMatch(masked, /Private|image\.png|example\.test/)
  const { review } = session(source)
  assert.deepEqual(review.lines.map(line => line.text), ['Public!'])
  assert.equal(review.lines[0].from, source.indexOf('Public!'))
})

test('partial selection edits retire overlapping scene targets, retain surrounding punctuation and rebase later speech', () => {
  const source = '🌘 “**Not yet,**” Alice said.\n\n— Ещё нет, — ответила Алиса.\n\n![illustration](art) <!-- note -->'
  const from = source.indexOf('Not yet')
  const { state, editor, review } = session(source, from, from + 7)
  const selected = review.lines.find(item => item.selection)
  assert.equal(selected.text, 'Not yet')
  selected.result = { alternative: 'Give me time.' }
  const next = replaceVoiceLine(editor, review, selected)
  assert.equal(state.document, source.replace('Not yet', 'Give me time'))
  assert.equal(next.lines.length, 1)
  assert.equal(next.lines[0].from, state.document.indexOf('Ещё нет'))
  next.lines[0].result = { alternative: 'Погоди.' }
  replaceVoiceLine(editor, next, next.lines[0])
  assert.equal(state.document, source.replace('Not yet', 'Give me time').replace('Ещё нет', 'Погоди'))
  assert.equal(state.writes, 2)
})

test('editor identity, revision and complete document must still match, even with identical target text', () => {
  for (const patch of [{ editorId: 'reopened' }, { revision: 3 }, { document: '“Same.” Modified.' }]) {
    const { state, editor, review } = session('“Same.” Original.')
    review.lines[0].result = { alternative: 'Another.' }
    Object.assign(state, patch)
    assert.throws(() => replaceVoiceLine(editor, review, review.lines[0]), /changed/)
    assert.equal(state.writes, 0)
  }
})

test('unsafe structure and injected Markdown are refused before dispatch', () => {
  const { state, editor, review } = session('Same.')
  for (const alternative of ['<!--hidden-->', '![x](image)', '[[marker]]', '“Enclosed.”', '— Line', 'Two\nlines', '**Bold**', 'Same.']) {
    assert.equal(voiceAlternative('Same.', alternative), undefined)
  }
  review.lines[0].result = { alternative: '# Heading.' }
  assert.throws(() => replaceVoiceLine(editor, review, review.lines[0]), /Markdown/)
  assert.equal(state.writes, 0)
  assert.equal(voiceAlternative('A request.', 'Help me?'), 'Help me?')
  assert.equal(voiceAlternative('Stay,', 'Bye,” she said. “Go,'), undefined)
  assert.equal(voiceAlternative('Постой,', 'Иди, — сказал он.'), undefined)
  assert.equal(voiceAlternative('Wait,', 'Don’t go.'), 'Don’t go,')
})
