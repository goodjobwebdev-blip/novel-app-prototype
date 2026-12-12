import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { manuscriptWords } from '../src/features/author-planning/author-planning.ts'
import { dayKey } from '../src/features/editor/writing-history.ts'
import { countWords, createWritingSession, sessionWords } from '../src/features/editor/writing-session.ts'
import { buildTtsChunks, estimateSpeechRequest, normalizeSpeakableText, prepareSpeechPlayback } from '../src/features/speech/tts-service.ts'
import { selectionProse, selectionWordCount } from '../src/features/writing/quick-tools.ts'
import { assembleStoryGenerationRequest, defaultStoryPromptComposition } from '../src/features/writing/story-request.ts'

test('outline, selection and live manuscript totals omit placeholders without joining neighboring words', () => {
  const source = 'One[[first name]]two <!-- secret --> don’t [[город]] well-known.'
  assert.equal(countWords(source), 4)
  assert.equal(selectionWordCount(source), 4)
  assert.equal(selectionWordCount('[[a very long description]]'), 0)
  assert.equal(countWords('[[name]] [two words](https://example.test) ![map](file.png)'), 2)
  const entities = [
    { type: 'scene', id: 'one', content: source },
    { type: 'scene', id: 'two', content: '[[a stranger]] waited.' },
    { type: 'note', id: 'note', content: 'Outside the manuscript.' },
  ]
  assert.equal(manuscriptWords(entities), 5)
  assert.equal(manuscriptWords(entities, { id: 'one', content: '[[draft only]]' }), 1)
})

test('session and daily activity count resolutions, respect writer and AI origins, and ignore description edits', t => {
  for (const key of ['sessionStorage', 'localStorage']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    const data = new Map()
    Object.defineProperty(globalThis, key, { configurable: true, value: {
      getItem: name => data.get(name) ?? null, setItem: (name, value) => data.set(name, value),
    } })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  const now = new Date(2026, 2, 8, 12).getTime()
  const tracker = createWritingSession('book', () => now)
  const today = includeAI => tracker.history(now, includeAI)[dayKey(new Date(now))]
  tracker.record('', '[[inn]]', 'writer', 'arrival')
  tracker.record('[[inn]]', '[[old inn name]]', 'writer', 'arrival')
  assert.equal(sessionWords(tracker.snapshot(), true), 0)
  assert.deepEqual(today(true).scenes.arrival, { added: 0, removed: 0 })
  tracker.record('[[old inn name]]', 'The Swan', 'writer', 'arrival')
  tracker.record('', 'Mara [[surname]] arrived.', 'ai', 'return')
  assert.equal(sessionWords(tracker.snapshot(), false), 2)
  assert.equal(sessionWords(tracker.snapshot(), true), 4)
  assert.equal(today(false).added, 2)
  assert.equal(today(true).added, 4)
  assert.equal(today(true).sessions, 1)
  tracker.record('The Swan', '[[old inn name]]', 'writer', 'arrival')
  assert.deepEqual(today(false).scenes.arrival, { added: 2, removed: 2 })
  assert.equal(sessionWords(tracker.snapshot(), false), 0)
})

test('read-aloud estimates, normalized text and paid chunks omit placeholders and preserve literal code', async t => {
  const settings = { provider: 'nanogpt', apiKey: 'test-only', model: 'Kokoro-82m', voice: 'af_bella' }
  const source = '**She** [[first name]] waited. <!-- secret -->\n\nRead `[[example]]` aloud.'
  const spoken = 'She waited.\n\nRead [[example]] aloud.'
  const network = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [] }))
  assert.deepEqual(buildTtsChunks('[[first name]]', settings.model), [])
  await assert.rejects(prepareSpeechPlayback(settings, '[[first name]]'), /no readable text/i)
  assert.equal(network.mock.callCount(), 0)
  assert.equal(normalizeSpeakableText(source), spoken)
  assert.equal(estimateSpeechRequest(settings, source).words, 5)
  const plan = await prepareSpeechPlayback(settings, source)
  assert.equal(plan.text, spoken)
  assert.deepEqual(plan.chunks, [spoken])
  assert.equal(plan.missingCharacters, spoken.length)
})

test('Story generation and quick tools retain descriptions on each side of the projected caret', () => {
  const before = 'At [[tavern name]] stood '
  const after = '[[a stranger]].'
  const sceneText = before + '<!-- secret -->' + after
  const insertionPosition = sceneText.indexOf(after)
  const request = assembleStoryGenerationRequest({
    composition: defaultStoryPromptComposition, sceneText, insertionPosition, responseLength: '',
    book: { title: 'Tide', series: '', seriesOrder: '', overview: '', genre: '', style: '', pov: '', tense: '', language: '' },
    context: { currentSceneId: 'arrival', previousSceneText: '', summaryContext: '', additionalContext: '' },
  })
  const prompt = request.providerMessages.map(message => message.content).join('\n')
  assert.ok(prompt.includes('# Before generation point\n\n' + before.trim()))
  assert.ok(prompt.includes('# After generation point\n\n' + after))
  assert.doesNotMatch(prompt, /secret/)
  const selected = selectionProse({ snapshot: { document: sceneText, from: insertionPosition, to: sceneText.length, text: after } })
  assert.equal(selected.before, before)
  assert.equal(selected.selected, after)
})
