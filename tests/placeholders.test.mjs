import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeDocumentBlock, proseText } from '../src/features/editor/document-projection.ts'
import {
  findPlaceholders, placeholderMarkup, placeholderSentence, readingProse, replaceOccurrences,
} from '../src/features/placeholders/placeholders.ts'
import {
  bookPlaceholders, filterPlaceholders, occurrenceCount, placeholderPassage, planPlaceholderReplacement,
} from '../src/features/placeholders/placeholder-book.ts'
import { capturePlaceholder, createPlaceholder } from '../src/features/placeholders/placeholder-edit.ts'

test('raw ranges distinguish repeated markers after emoji, CRLF and private material', () => {
  const marker = '[[ имя ]]'
  const source = '🌘\r\n' + marker + '<!--note-->' + marker + '[[town]]'
  const matches = findPlaceholders(source)
  assert.deepEqual(matches.map(item => item.description), ['имя', 'имя', 'town'])
  for (const { from, to, raw } of matches) assert.equal(source.slice(from, to), raw)
  assert.equal(matches[1].from, source.lastIndexOf(marker))
  const from = source.lastIndexOf(marker) - 1
  assert.deepEqual(placeholderPassage(source, matches[1]), { from, to: from + marker.length, quote: marker })
  assert.equal(placeholderPassage('Moved ' + source, matches[1]), null)
  assert.equal(replaceOccurrences(source, [matches[1]], '$&'), '🌘\r\n' + marker + '<!--note-->$&[[town]]')
  assert.equal(replaceOccurrences(source, [matches[0]], ''), '🌘\r\n<!--note-->' + marker + '[[town]]')
  assert.throws(() => replaceOccurrences('x' + source, matches, 'A'), /scene changed/)
})

test('incomplete syntax, examples, Markdown destinations and private text stay literal', () => {
  const source = [
    '[single] [[]] [[  ]] [[not finished',
    '[[two\nlines]] [[[triple]]] \\[[escaped]]',
    '`[[example]]` [link](https://site.test/[[url]])',
    '~~~\n[[fenced]]\n~~~',
    '<figure>[[caption]]</figure> <img alt="[[alt]]">',
    '![photo](https://example.test/[[path]])',
    ...['beat', 'comment', 'image'].map(type => encodeDocumentBlock({ id: type, type, text: '[[hidden]]' })),
    '[[ordinary]] <!-- [[unfinished]]',
  ].join('\n\n')
  assert.deepEqual(findPlaceholders(source).map(item => item.description), ['ordinary'])
  assert.throws(() => placeholderMarkup(' '), /one line/)
  assert.throws(() => placeholderMarkup('[[nested]]'), /square brackets/)
  assert.throws(() => placeholderMarkup('<!--secret-->'), /private/)
})

test('private material and placeholders are omitted from reading while AI retains the description', () => {
  const source = 'Before. She <!--[[secret]]-->met [[a stranger?]] at [[town]]. Next.'
  assert.equal(readingProse(source), 'Before. She met   at  . Next.')
  assert.equal(readingProse('left[[gap]]right'), 'left right')
  assert.equal(readingProse('[[one]][[two]]'), '  ')
  assert.equal(proseText(source), 'Before. She met [[a stranger?]] at [[town]]. Next.')
  const [first] = findPlaceholders(source)
  assert.deepEqual(placeholderSentence(source, first), { before: 'She met ', after: ' at [[town]].' })
})

test('conversion retains selected whitespace and menu insertion leaves existing prose intact', () => {
  const snapshot = { document: 'An old inn here', text: ' old inn ', from: 2, to: 11, editorId: 'draft', revision: 3 }
  const edits = []
  const editor = { captureSelection: () => snapshot, replaceRange: (...args) => { edits.push(args); return true } }
  assert.ok(createPlaceholder(editor, snapshot))
  assert.deepEqual(edits[0], [snapshot, ' [[old inn]] ', false, 'writer'])
  const at = capturePlaceholder(editor)
  assert.equal(at.from, snapshot.to)
  assert.equal(at.text, '')
  assert.ok(createPlaceholder(editor, at, 'next stop'))
  assert.deepEqual(edits[1], [at, '[[next stop]]', false, 'writer'])
  assert.equal(capturePlaceholder(editor, { raw: '[[stale]]', from: 2, to: 11 }), null)
  assert.equal(createPlaceholder(editor, { ...at, document: '<!--secret-->', from: 6, to: 6 }, 'new'), false)
  assert.equal(createPlaceholder(editor, { ...at, document: '[[old]]', from: 3, to: 3 }, 'new'), false)
  assert.equal(edits.length, 2)
  const marker = { ...at, document: '[[old]]', text: '[[old]]', from: 0, to: 7 }
  assert.equal(createPlaceholder(editor, marker, '`code`'), false)
  assert.equal(createPlaceholder(editor, marker, 'new name'), true)
  assert.deepEqual(edits[2], [marker, '[[new name]]', false, 'writer'])
})

test('book discovery follows the outline, filters descriptions and plans only exact matches', () => {
  const scene = { type: 'scene', bookId: 'arc', parentId: 'chapter', title: 'The Inn', content: '[[inn]]' }
  const entities = [
    { ...scene, id: 'later', order: 2, content: '[[Inn]] [[inn]] [[inn name]]' },
    { ...scene, id: 'first', order: 1, content: '[[inn]] <!-- [[inn]] --> [[ inn ]] [[city]]' },
    { ...scene, id: 'note', type: 'note' },
    { ...scene, id: 'hidden', hiddenInBook: true },
    { ...scene, id: 'other', bookId: 'another' },
    { id: 'chapter', bookId: 'arc', type: 'chapter', parentId: 'arc' },
  ]
  const groups = bookPlaceholders('arc', entities)
  assert.equal(occurrenceCount(groups), 6)
  assert.deepEqual(groups.map(group => group.scene.id), ['first', 'later'])
  assert.equal(occurrenceCount(filterPlaceholders(groups, ' INN ')), 5)
  assert.equal(filterPlaceholders(groups, 'city').length, 1)
  assert.equal(occurrenceCount(filterPlaceholders(groups, 'The Inn')), 0)
  const plan = planPlaceholderReplacement('arc', entities, 'inn', '$1')
  assert.equal(plan.count, 3)
  assert.deepEqual(plan.changes.map(change => change.after), ['$1 <!-- [[inn]] --> $1 [[city]]', '[[Inn]] $1 [[inn name]]'])
  assert.equal(entities[0].content, '[[Inn]] [[inn]] [[inn name]]')
  assert.throws(() => planPlaceholderReplacement('arc', entities, 'inn', '[[new]]'), /replacement/)
})
