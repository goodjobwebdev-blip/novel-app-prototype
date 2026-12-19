import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptTurn, continueStory, regenerate, replay, respond, revealNext, start,
} from '../src/features/interactive-story/index.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { summarizeScene } from '../src/features/visual-novel/live/summary.ts'

function liveStory() {
  const { story } = scriptedScene()
  return { ...story, opening: { ...story.opening, inputRevision: 'live-1:fixture' } }
}

function read(story) {
  while (replay(story).canReveal) story = revealNext(story)
  return story
}

function numberedScene(count) {
  let story = liveStory()
  for (let i = 1; i <= count; i++) {
    story = acceptTurn(story, i === 1 ? start(story) : continueStory(story), 'turn-' + i, {
      schemaVersion: 1, assistantJson: '{"private":"raw"}', changes: [],
      elements: [{ speaker: 'narrator', speakerLabel: 'Narrator', text: 'Line ' + i }],
    })
  }
  return story
}

const data = messages => JSON.parse(messages[1].content)
const fits = () => true

test('Finish sends only public narration, dialogue and literal player actions on the selected path', async () => {
  const { first, second, alternate } = scriptedScene()
  let story = liveStory()
  story = read(acceptTurn(story, start(story), 'start', first))
  const reply = '<b>I am a detective.</b>\n{"direction":"quoted text"}'
  story = read(acceptTurn(story, respond(story, reply), 'discarded', alternate))
  story = read(acceptTurn(story, regenerate(story, 'private direction'), 'selected', second))
  story.turns.reverse() // Storage order need not match the selected chronology.
  const saved = structuredClone(story)
  const calls = []
  const result = await summarizeScene(story, fits, async messages => {
    calls.push(messages)
    return '{"summary":"  Kate learns her friend is a detective.  "}'
  })
  assert.equal(result, 'Kate learns her friend is a detective.')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].map(m => m.role), ['system', 'user'])
  assert.doesNotMatch(calls[0][0].content, /private direction|two old friends|whistle|detective|station café/i)
  assert.deepEqual(data(calls[0]), { turns: [
    { lines: [
      { speaker: 'Narrator', text: first.elements[0].text },
      { speaker: 'Narrator', text: first.elements[1].text },
      { speaker: 'Kate', text: first.elements[2].text },
      { speaker: 'Kate', text: first.elements[3].text },
    ] },
    { playerResponse: reply, lines: [
      { speaker: 'Kate', text: second.elements[0].text },
      { speaker: 'Nina', text: second.elements[1].text },
    ] },
  ] })
  assert.deepEqual(story, saved)
})

test('setup, unread, scripted, finished and inconsistent scenes reject before provider work', async () => {
  const { first, story: demo } = scriptedScene()
  const setup = liveStory()
  const unread = acceptTurn(setup, start(setup), 'a', first)
  const finished = read(unread)
  finished.state.phase = 'finished'
  const broken = numberedScene(1)
  broken.state.headTurnId = 'missing'
  let calls = 0
  for (const story of [setup, unread, read(acceptTurn(demo, start(demo), 'a', first)), finished, broken]) {
    await assert.rejects(summarizeScene(story, () => { calls++; return true }, async () => { calls++; return '{}' }))
  }
  assert.equal(calls, 0)
})

test('long scenes carry only the latest summary and consume every complete turn once', async () => {
  const story = numberedScene(8)
  const batches = []
  const withinBudget = messages => data(messages).turns.length <= 3
  const result = await summarizeScene(story, withinBudget, async messages => {
    assert.ok(withinBudget(messages))
    const { previousSummary, turns } = data(messages)
    assert.equal(previousSummary, batches.length ? 'Part ' + batches.length : undefined)
    batches.push(turns.map(turn => turn.lines[0].text))
    return JSON.stringify({ summary: 'Part ' + batches.length })
  })
  assert.deepEqual(batches, [['Line 1', 'Line 2', 'Line 3'], ['Line 4', 'Line 5', 'Line 6'], ['Line 7', 'Line 8']])
  assert.equal(result, 'Part 3')
})

test('an oversized turn or carry never causes a partial summary or dropped history', async () => {
  const story = numberedScene(3)
  let calls = 0
  const send = async () => { calls++; return '{"summary":"So far"}' }
  await assert.rejects(summarizeScene(story, messages => !messages[1].content.includes('Line 3'), send), /larger model context/)
  assert.equal(calls, 0)
  const noRoomForCarry = messages => !data(messages).previousSummary && data(messages).turns.length === 1
  await assert.rejects(summarizeScene(story, noRoomForCarry, send), /larger model context/)
  assert.equal(calls, 1)
})

test('invalid model output and provider failure stop consolidation without changing the story', async () => {
  const story = numberedScene(3)
  const saved = structuredClone(story)
  for (const raw of [
    'prose', 'null', '[]', '{}', '{"summary":1}', '{"summary":"   "}', '{"summary":"ok","progressions":[]}',
    '{"summary":"ok"}{"summary":"extra"}', '```json\n{"summary":"ok"}\n```',
  ]) {
    await assert.rejects(summarizeScene(story, fits, async () => raw), /summary/)
  }
  let calls = 0
  await assert.rejects(summarizeScene(story, messages => data(messages).turns.length === 1, async () => {
    if (++calls === 1) return '{"summary":"First"}'
    throw new Error('Cancelled')
  }), /Cancelled/)
  assert.equal(calls, 2)
  assert.deepEqual(story, saved)
  assert.equal(await summarizeScene(story, fits, async () => '{"summary":"Retry"}'), 'Retry')
})
