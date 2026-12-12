import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import test from 'node:test'
import assert from 'node:assert/strict'
import { detectVoiceDialogue } from '../src/features/character-voice/dialogue.ts'

const speakers = [
  { id: 'alice', title: 'Alice Adams', autoIncludeTriggers: ['Ally', 'Алиса'] },
  { id: 'bob', title: 'Bob', autoIncludeTriggers: ['Боб'] },
]

function dialogue(text, selection, sceneCharacters) {
  const lines = detectVoiceDialogue(text, speakers, selection, sceneCharacters)
  let end = 0
  for (const line of lines) {
    assert.ok(line.from >= end && line.to > line.from)
    assert.equal(text.slice(line.from, line.to), line.text)
    end = line.to
  }
  return lines.map(line => [line.text, line.speakerId, line.attribution])
}

test('English attribution follows tags and aliases, never the name addressed inside speech', () => {
  const text = 'Alice said, “Hello, Bob.” Bob asked, "Really?"\n‘It’s me,’ whispered Ally. “Don’t run.”'
  assert.deepEqual(dialogue(text), [
    ['Hello, Bob.', 'alice', 'tag'], ['Really?', 'bob', 'tag'],
    ['It’s me,', 'alice', 'tag'], ['Don’t run.', 'alice', 'tag'],
  ])
  assert.deepEqual(dialogue('“Alice!” he said to Bob.\n“Bob?”'), [
    ['Alice!', undefined, undefined], ['Bob?', undefined, undefined],
  ])
  assert.deepEqual(dialogue('“Anybody?” Bob replied, “**Yes**!”'), [
    ['Anybody?', undefined, undefined], ['Yes', 'bob', 'tag'],
  ])
})

test('Russian speech keeps punctuation and excludes interrupted narration and dash markers', () => {
  const text = '— Привет, — сказала Алиса. — Как дела?\n— «Хорошо!» — ответил Боб.\nАлиса спросила: «Точно?»\n«Да, — сказал Боб, — точно».'
  assert.deepEqual(dialogue(text), [
    ['Привет,', 'alice', 'tag'], ['Как дела?', 'alice', 'tag'],
    ['Хорошо!', 'bob', 'tag'], ['Точно?', 'alice', 'tag'],
    ['Да,', 'bob', 'tag'], ['точно', 'bob', 'tag'],
  ])
  assert.deepEqual(dialogue('—Нет!—крикнул Боб.'), [['Нет!', 'bob', 'tag']])
  assert.deepEqual(dialogue('— “Yes,” said Alice.'), [['Yes,', 'alice', 'tag']])
})

test('wrapped and continued dialogue preserves line boundaries and outer emphasis', () => {
  const text = '“**First.**\n\n“_Second._”\n\nNo speech here.\n\nAlice said, “I — I\ncan’t.”'
  assert.deepEqual(dialogue(text), [
    ['First.', undefined, undefined], ['Second.', undefined, undefined],
    ['I — I', 'alice', 'tag'], ['can’t.', 'alice', 'tag'],
  ])
})

test('only an unambiguous tag identifies a speaker for earlier examples', () => {
  const namesakes = [...speakers, { id: 'other', title: 'Alice Brown' }]
  const lines = detectVoiceDialogue('“Hi,” said Alice.\n“Hi,” said Alice Brown softly.', namesakes)
  assert.deepEqual(lines.map(line => line.speakerId), [undefined, 'other'])
  assert.deepEqual(dialogue('“Hello.”\n“Hi,” Bob replied.', undefined, ['alice']), [
    ['Hello.', 'alice', 'scene'], ['Hi,', 'bob', 'tag'],
  ])
  assert.deepEqual(dialogue('“Hello.”', undefined, ['alice', 'bob']), [['Hello.', undefined, undefined]])
})

test('selection clips the exact repeated occurrence using UTF-16 offsets, retaining narration outside edits', () => {
  const text = '🌘 “Not yet,” Bob said. “Not yet,” Alice answered.'
  const from = text.lastIndexOf('Not yet')
  const lines = detectVoiceDialogue(text, speakers, { from, to: from + 7 })
  assert.deepEqual(lines, [{ from, to: from + 7, text: 'Not yet', speakerId: 'alice', attribution: 'tag' }])
  assert.deepEqual(dialogue(text, { from: from - 1, to: text.length }), [['Not yet,', 'alice', 'tag']])
  assert.deepEqual(dialogue(text, { from: text.indexOf('Bob'), to: text.indexOf('Bob') + 8 }), [])
})

test('explicit plain selection is supported without treating arbitrary narration as a scene of speech', () => {
  const text = 'Bob: I agree.\nThe sun went down.'
  assert.deepEqual(dialogue(text), [])
  assert.deepEqual(dialogue(text, { from: 4, to: 13 }), [['I agree.', 'bob', 'tag']])
  assert.deepEqual(dialogue(text, { from: 4, to: text.length }), [])
  assert.deepEqual(dialogue(text, { from: 0, to: text.length + 1 }), [])
})
