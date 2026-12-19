import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { acceptTurn, continueStory, createStory, editReply, regenerate, replay, respond, revealNext, start } from '../src/features/interactive-story/index.ts'
import { parseTurn } from '../src/features/visual-novel/live/protocol.ts'

const player = { kind: 'codex', entryId: 'john-id' }
const kate = { kind: 'codex', entryId: 'kate-id' }
const cafe = { kind: 'codex', entryId: 'cafe-id' }
function opening() {
  return createStory({
    bookId: 'book', sceneId: 'scene', draftId: 'draft', id: 'opening', inputRevision: 'live-1', throughTurnId: null,
    orderedMessages: [], referenceMap: { player, e1: kate, e2: cafe },
    initialSituation: { location: cafe, present: [player, kate], time: 'Dusk' },
  }, [
    { entryId: player.entryId, loreTypeId: 'lore-character', title: 'John' },
    { entryId: kate.entryId, loreTypeId: 'lore-character', title: 'Kate' },
    { entryId: cafe.entryId, loreTypeId: 'lore-place', title: 'Station café' },
  ], player.entryId)
}

const turn = (...elements) => JSON.stringify({ schemaVersion: 1, elements })
const line = { speaker: 'e1', text: 'Hello, John.' }
const intro = { kind: 'introduce', alias: 'guest', loreType: 'character', title: 'Эмили', description: 'A waitress in a green apron.' }
const cast = { kind: 'situation', location: 'e2', present: ['player', 'e1', 'guest'] }
const arrival = { speaker: 'guest', text: 'Ваш кофе.', changes: [intro, cast] }

test('one raw turn supplies all dialogue, ordered changes and shot defaults without revealing later lines', () => {
  const story = opening()
  const request = start(story)
  const raw = ' \n' + turn(
    { ...line, pose: 'Tilts her head', expression: 'Amused', shot: { direction: 'Over the table' } },
    { speaker: 'narrator', text: '  A cup clinks.  ', shot: { direction: 'Wide view' } },
    { ...arrival, shot: { focus: 'e1', direction: 'Kate looks up' } },
  ) + '\n'
  const parsed = parseTurn(raw, story, request)
  assert.equal(parsed.assistantJson, raw)
  assert.deepEqual(parsed.elements[0], {
    speaker: kate, speakerLabel: 'Kate', text: line.text, pose: 'Tilts her head', expression: 'Amused',
    shot: { focus: kate, direction: 'Over the table' },
  })
  assert.equal(parsed.elements[1].speaker, 'narrator')
  assert.equal(parsed.elements[1].text, '  A cup clinks.  ')
  assert.deepEqual(parsed.elements[1].shot.focus, cafe)
  assert.deepEqual(parsed.elements[2].shot.focus, kate)
  assert.equal(parsed.elements[2].speakerLabel, intro.title)
  assert.deepEqual(parsed.changes.map(c => [c.atElement, c.value.kind]), [[2, 'introduce'], [2, 'situation']])
  const guest = parsed.elements[2].speaker
  assert.equal(guest.kind, 'local')
  assert.notEqual(guest.localId, intro.alias)
  assert.equal(parsed.changes[0].value.localId, guest.localId)
  assert.equal(parsed.changes[0].value.appearance, intro.description)
  const accepted = acceptTurn(story, request, 'one', parsed)
  assert.equal(replay(accepted).discoveries.length, 0)
  const final = replay(revealNext(revealNext(accepted)))
  assert.deepEqual(final.situation, { location: cafe, present: [player, kate, guest], time: 'Dusk' })
})

test('restoring local aliases follows the request ancestry and never reuses a replaced introduction', () => {
  const story = opening()
  const request = start(story)
  const first = parseTurn(turn(arrival), story, request)
  const restored = JSON.parse(JSON.stringify(acceptTurn(story, request, 'one', first)))
  const more = turn({
    speaker: 'guest', text: 'Did you miss your train?',
    changes: [{ kind: 'progress', target: 'guest', change: 'Knows the destination.' }],
  })
  const followup = parseTurn(more, restored, continueStory(restored))
  assert.deepEqual(followup.elements[0].speaker, first.elements[0].speaker)
  assert.deepEqual(followup.changes[0].value.target, first.elements[0].speaker)
  const replace = regenerate(restored)
  assert.throws(() => parseTurn(more, restored, replace), /alias/)
  const next = acceptTurn(restored, replace, 'two', parseTurn(turn(line), restored, replace))
  assert.equal(next.turns.length, 2)
  assert.throws(() => parseTurn(more, next, continueStory(next)), /alias/)
  const alternate = parseTurn(turn(arrival), next, continueStory(next))
  assert.notEqual(alternate.elements[0].speaker.localId, first.elements[0].speaker.localId)
})

test('malformed or unsupported wire fields reject the full response and leave setup unlocked', () => {
  const story = opening()
  const request = start(story)
  for (const raw of [
    '', 'null', '[]', turn(), turn(line).slice(0, -1), turn(line) + turn(line),
    JSON.stringify({ schemaVersion: 3, elements: [line] }),
    JSON.stringify({ schemaVersion: 1, elements: [line], playerEntryId: 'kate-id' }),
    turn(line, { ...line, text: '  \n' }), turn(line, { ...line, pose: null }),
    turn({ ...line, expression: '' }), turn({ ...line, speakerLabel: 'Fake' }),
    turn({ ...line, shot: { direction: 'Sky', jobId: 'paid-job' } }),
    turn({ ...line, shot: { focus: 'e1' } }), turn({ ...line, changes: null }),
    ...[
      { ...intro, localId: 'model-id' }, { ...intro, loreType: 'unknown' }, { ...intro, appearance: '' },
      { ...intro, alias: 'narrator' }, { ...intro, alias: 'Bad-name' }, { ...intro, alias: 'e1' },
      { kind: 'situation', present: [] }, { kind: 'progress', target: 'e2', change: '' },
      { kind: 'progress', target: 'e1', change: 'Moves.', save: true }, { kind: 'delete' },
    ].map(change => turn({ ...line, changes: [change] })),
  ]) assert.throws(() => parseTurn(raw, story, request), Error, raw)
  assert.equal(story.state.playerLocked, false)
  assert.equal(story.turns.length, 0)
})

test('references must be known, correctly typed and visible by the element that uses them', () => {
  const story = opening()
  const request = start(story)
  const empty = { kind: 'situation', location: null, present: [] }
  for (const raw of [
    turn({ ...line, speaker: 'player' }), turn({ ...line, speaker: 'e2' }),
    turn({ ...line, speaker: 'guest' }, arrival), turn({ ...line, speaker: 'constructor' }),
    turn({ ...line, shot: { focus: 'guest', direction: 'Wave' } }, arrival),
    turn({ ...line, changes: [empty] }), turn({ ...arrival, changes: [cast, intro] }),
    turn({ ...arrival, changes: [intro, intro, cast] }), turn({ ...arrival, changes: [intro] }),
    turn({ ...line, changes: [{ ...empty, present: ['e1', 'e1'] }] }),
    turn({ ...line, changes: [{ ...empty, present: ['e1', 'e2'] }] }),
    turn({ ...line, changes: [{ ...empty, location: 'e1', present: ['e1'] }] }),
    turn({ speaker: 'narrator', text: 'Night.', changes: [empty], shot: { direction: 'Dark' } }),
  ]) assert.throws(() => parseTurn(raw, story, request), Error, raw)
})

test('v2 keeps the ordered player contribution separate from world events and preserves it on regeneration', () => {
  const initial = opening()
  const first = start(initial)
  const story = acceptTurn(initial, first, 'legacy', parseTurn(turn(line), initial, first))
  const parts = [{ kind: 'do', text: 'turn the envelope over' }, { kind: 'say', text: 'who else saw this' }]
  const prefix = [{ speaker: 'narrator', text: 'You turn the envelope over.' }, { speaker: 'player', text: 'Who else has seen this?' }]
  const world = [{ speaker: 'narrator', text: 'Kate folds the receipt into a tiny square.' },
    { speaker: 'e1', text: 'The porter. He knew your name.', shot: { direction: 'Kate in profile' },
      changes: [{ kind: 'progress', target: 'e1', change: 'Named the porter.' }] }]
  const wire = (playerResponse, elements = world) => JSON.stringify({ schemaVersion: 2, playerResponse, elements })
  const request = respond(story, parts)
  const raw = wire(prefix)
  const parsed = parseTurn(raw, story, request)
  assert.deepEqual(parsed.elements.map(e => e.speakerLabel), ['Narrator', 'John', 'Narrator', 'Kate'])
  assert.deepEqual(parsed.elements.map(e => e.text), [...prefix, ...world].map(e => e.text))
  assert.equal(parsed.changes[0].atElement, 3)
  assert.deepEqual(parsed.elements[3].shot.focus, kate)
  const accepted = acceptTurn(story, request, 'reply', parsed)
  assert.equal(replay(accepted).progressions.length, 0)
  assert.equal(replay(accepted).history.at(-1).elements.length, 1)
  const edit = editReply(accepted, parts.toReversed())
  assert.equal(edit.parentTurnId, 'legacy')
  assert.equal(edit.fixedResponse, undefined)
  const reversed = parseTurn(wire(prefix.toReversed()), accepted, edit)
  assert.equal(replay(acceptTurn(accepted, edit, 'edited', reversed)).currentElement.speakerLabel, 'John')
  const complete = revealNext(revealNext(revealNext(accepted)))
  assert.equal(replay(complete).progressions.length, 1)
  const replace = regenerate(complete)
  assert.deepEqual(replace.fixedResponse, prefix)
  const changed = parseTurn(wire([prefix[0], { ...prefix[1], text: 'I promise.' }]), complete, replace)
  assert.throws(() => acceptTurn(complete, replace, 'bad', changed), /changed your reply/)
  assert.equal(replay(acceptTurn(complete, replace, 'again', parsed)).history.length, 2)
  for (const invalid of [turn(line), wire(), wire([]), wire(prefix.slice(1)), wire(prefix.toReversed()),
    wire([{ ...prefix[0], shot: { direction: 'Too early' } }, prefix[1]]),
    wire([prefix[0], { ...prefix[1], speaker: 'e1' }]), wire(prefix, []), wire(prefix, [prefix[1]])]) {
    assert.throws(() => parseTurn(invalid, story, request))
  }
  assert.throws(() => parseTurn(raw, story, continueStory(story)))
  assert.throws(() => respond(story, [parts[0], parts[0]]))
  assert.throws(() => respond(story, [{ kind: 'guide', text: 'Skip ahead.' }]))
})
