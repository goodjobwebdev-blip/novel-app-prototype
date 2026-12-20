import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptTurn, continueStory, createStory, regenerate, respond, revealNext, start,
} from '../src/features/interactive-story/engine.ts'
import { parseTurn } from '../src/features/visual-novel/live/protocol.ts'
import { planShots, visibleShot } from '../src/features/visual-novel/media/shots.ts'

const player = { kind: 'codex', entryId: 'player' }
const anna = { kind: 'codex', entryId: 'anna' }
const kate = { kind: 'codex', entryId: 'kate' }
const cafe = { kind: 'codex', entryId: 'cafe' }
const initial = createStory({
  bookId: 'book', sceneId: 'scene', draftId: 'draft', id: 'opening', inputRevision: 'live-1:demo',
  throughTurnId: null, orderedMessages: [], referenceMap: { player, anna, kate, cafe },
  initialSituation: { location: null, present: [player, anna, kate] },
}, [
  { entryId: 'player', loreTypeId: 'lore-character', title: 'Pat' },
  { entryId: 'anna', loreTypeId: 'lore-character', title: 'Anna' },
  { entryId: 'kate', loreTypeId: 'lore-character', title: 'Kate' },
  { entryId: 'cafe', loreTypeId: 'lore-place', title: 'Station café' },
], 'player')

const line = (speaker, fields) => ({ speaker, text: 'Private dialogue', ...fields })
const narration = line('narrator')
function play(mode, elements, { story = initial, request = start(story), frequency = 'all', playerResponse } = {}) {
  const raw = JSON.stringify({ schemaVersion: 2, elements, playerResponse })
  const candidate = parseTurn(raw, story, request, mode)
  assert.equal(candidate.assistantJson, raw)
  return acceptTurn(story, request, 't' + story.turns.length, candidate, frequency, mode)
}

test('every enabled mode opens on line one, even with no location or directions', () => {
  for (const mode of ['cinematic', 'turn', 'speaker', 'line']) {
    const story = play(mode, [narration])
    const [opening] = planShots(story)
    assert.equal(opening.elementIndex, 0)
    assert.equal(visibleShot(story).target, opening.requestId)
    assert.match(opening.prompt, /Pat/)
    assert.doesNotMatch(opening.prompt, /Private dialogue/)
    const replacement = play(mode, [line('kate')], { story, request: regenerate(story) })
    assert.match(planShots(replacement)[0].prompt, /Kate/)
  }
  assert.deepEqual(planShots(play(undefined, [narration])), [])
})

test('cinematic holds, every turn fills omissions, and both respect directed shots', () => {
  const story = play('cinematic', [narration])
  const options = { story, request: continueStory(story) }
  assert.deepEqual(planShots(play('cinematic', [narration], options)), [])
  assert.equal(planShots(play('turn', [narration, narration], options)).length, 1)
  const late = line('anna', { shot: { direction: 'A red umbrella.' } })
  for (const mode of ['cinematic', 'turn']) {
    const planned = planShots(play(mode, [narration, late], options))
    assert.deepEqual(planned.map(plan => plan.elementIndex), [1])
    assert.match(planned[0].prompt, /red umbrella/)
    const opening = play(mode, [narration, late])
    assert.deepEqual(planShots(opening).map(plan => plan.elementIndex), [0, 1])
  }
})

test('Anna, Anna, Kate, Anna uses two jobs and follows the revealed speaker, even after reload', () => {
  const elements = [
    line('anna', { shot: { focus: 'kate', direction: 'Wrong cutaway.' } }),
    line('anna', { shot: { direction: 'Redundant second portrait.' } }),
    line('kate'), line('anna'),
  ]
  const opening = play('speaker', elements)
  const plans = planShots(opening)
  assert.deepEqual(plans.map(plan => plan.elementIndex), [0, 2])
  assert.deepEqual(plans.map(plan => plan.references[0].entryId), ['anna', 'kate'])
  assert.match(plans[0].prompt, /Focus on Anna/)
  const custom = planShots(opening, 'Ink drawing. {{direction}}')
  assert.match(custom[0].prompt, /Focus on Anna/)
  assert.match(custom[1].prompt, /Focus on Kate/)
  assert.doesNotMatch(plans[0].prompt, /Wrong cutaway|Private dialogue/)
  const [a, b] = plans.map(plan => plan.requestId)
  assert.equal(visibleShot(opening).target, a)
  const next = revealNext(opening)
  assert.equal(visibleShot(next).target, a)
  const switched = revealNext(next)
  assert.equal(visibleShot(switched).target, b)
  const last = JSON.parse(JSON.stringify(revealNext(switched)))
  assert.equal(visibleShot(last).target, a)
  assert.deepEqual(planShots(last), plans)

  const capped = play('speaker', elements, { frequency: 'first' })
  assert.equal(planShots(capped).length, 1)
  assert.equal(visibleShot(revealNext(revealNext(capped))).target, a)
  assert.throws(() => play('speaker', [line('anna', { shot: { direction: 'Invalid', reuse: 0 } })]), /Unexpected field/)
})

test('a change in expression or setting requires a new portrait', () => {
  const move = { kind: 'situation', location: 'cafe', present: ['player', 'anna', 'kate'] }
  const story = play('speaker', [
    line('anna'), line('kate'), line('anna', { expression: 'Surprised' }),
    line('kate', { changes: [move] }), line('anna'),
  ])
  const plans = planShots(story)
  assert.equal(plans.length, 5)
  assert.match(plans[2].prompt, /Surprised/)
  assert.match(plans[3].prompt, /Station café/)
  assert.doesNotMatch(plans[0].prompt, /Station café/)
})

test('every line skips the player prefix and keeps the far end of a call off screen', () => {
  const story = play('line', [narration])
  const request = respond(story, [{ kind: 'do', text: 'Wait.' }, { kind: 'say', text: 'Hello.' }])
  const playerResponse = [{ speaker: 'narrator', text: 'You wait.' }, { speaker: 'player', text: 'Hello.' }]
  const caller = line('kate', {
    changes: [{ kind: 'leave', target: 'kate' }, { kind: 'connect', target: 'kate', channel: 'phone' }],
    expression: 'Hidden expression', shot: { direction: 'Hidden direction' },
  })
  const reply = play('line', [caller, narration, line('anna'), line('anna')], { story, request, playerResponse })
  const plans = planShots(reply)
  assert.deepEqual(plans.map(plan => plan.elementIndex), [2, 3, 4, 5])
  assert.doesNotMatch(plans[0].prompt, /Kate|Hidden|Hello|Private dialogue/)
  assert.match(plans[0].prompt, /Pat/)
  assert.equal(visibleShot(reply).target, visibleShot(story).target)
  assert.equal(visibleShot(revealNext(revealNext(reply))).target, plans[0].requestId)
})

test('a remote-only opening with no location can show the surroundings without sending the caller', () => {
  const call = line('kate', { changes: [
    { kind: 'situation', location: null, present: [] },
    { kind: 'connect', target: 'kate', channel: 'radio' },
  ] })
  const story = play('speaker', [call])
  const [opening] = planShots(story)
  assert.deepEqual(opening.references, [])
  assert.doesNotMatch(opening.prompt, /Kate|Private dialogue/)
  assert.match(opening.prompt, /local side/)
})
