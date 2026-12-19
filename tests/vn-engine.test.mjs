import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptTurn, continueStory, createStory, deleteFrom, previewDeletion, previewDeletions,
  regenerate, replay, respond, revealNext, selectPlayer, start,
} from '../src/features/interactive-story/index.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'

const answer = '  I work as a detective.  '
const roundTrip = story => JSON.parse(JSON.stringify(story))
const readOpening = story => revealNext(revealNext(revealNext(story)))
const confirm = preview => ({ ...preview, confirmed: true })

function shot({ state: { bookId, sceneId, draftId } }, turnId, elementIndex, assetId) {
  return { bookId, sceneId, draftId, turnId, elementIndex, requestId: 'request-' + assetId, assetId }
}

function meeting() {
  const { story, first, second } = scriptedScene()
  const beginning = readOpening(acceptTurn(story, start(story), 'one', first))
  const reply = acceptTurn(beginning, respond(beginning, answer), 'two', second)
  return { ...reply, shots: [shot(reply, 'one', 1, 'cafe'), shot(reply, 'two', 1, 'waitress')] }
}

test('invalid starts keep setup editable, including a failed late element', () => {
  const { story, first, malformed } = scriptedScene()
  const empty = createStory(story.opening, story.entries)
  assert.equal(replay(empty).currentElement, null)
  assert.throws(() => start(empty))
  assert.throws(() => continueStory(story))
  assert.throws(() => respond(story, 'Not yet'))
  assert.throws(() => regenerate(story))
  assert.throws(() => selectPlayer(empty, 'missing'))
  const request = start(story)
  assert.throws(() => acceptTurn(story, request, 'one', malformed), /reference/)
  assert.equal(story.state.playerLocked, false)
  assert.equal(story.turns.length, 0)
  const kate = selectPlayer(story, 'entry-kate')
  assert.equal(kate.state.playerEntryId, 'entry-kate')
  assert.throws(() => acceptTurn(kate, request, 'one', first), /Stale/)
  assert.throws(() => acceptTurn(kate, start(kate), 'one', first), /player/)
})

test('four elements need three advances, with no early knowledge, input or finish', () => {
  const { story, first } = scriptedScene()
  const saved = acceptTurn(story, start(story), 'one', first)
  let current = { ...saved, shots: [shot(saved, 'one', 1, 'cafe')] }
  const original = roundTrip(first)
  first.elements[0].text = 'Changed outside the engine'
  assert.equal(saved.turns[0].assistantJson, original.assistantJson)
  assert.ok(Object.isFrozen(saved.turns[0].elements[0]))
  assert.throws(() => start(current))
  for (let index = 0; index < 4; index++) {
    if (index === 2) current = roundTrip(current)
    const view = replay(current)
    assert.equal(view.elementCount, 4)
    assert.equal(view.currentElement.text, original.elements[index].text)
    assert.deepEqual(view.history[0].elements, original.elements.slice(0, index + 1))
    assert.equal('assistantJson' in view.history[0], false)
    assert.equal(view.situation.location?.localId ?? null, index ? 'local-cafe' : null)
    assert.equal(view.situation.present.length, index ? 2 : 0)
    assert.equal(view.discoveries.length, index ? 1 : 0)
    assert.equal(view.shots.length, index ? 1 : 0)
    assert.equal(current.state.revision, saved.state.revision)
    assert.equal(view.canReveal, index < 3)
    for (const gate of ['canRespond', 'canContinue', 'canRegenerate', 'canFinish']) assert.equal(view[gate], index === 3)
    if (index < 3) {
      assert.throws(() => respond(current, answer))
      assert.throws(() => continueStory(current))
      assert.throws(() => regenerate(current))
      current = revealNext(current)
    }
  }
  assert.throws(() => revealNext(current))
  assert.throws(() => respond(current, '   '))
  assert.equal(saved.state.cursor.elementIndex, 0)
})

test('replay uses the selected chain after reload, independent of storage order', () => {
  const reply = meeting()
  const before = replay(reply)
  assert.equal(before.progressions[0].sourceTurnId, 'two')
  assert.equal(before.discoveries.length, 1)
  assert.equal(before.situation.present.length, 2)
  assert.deepEqual(before.shots.map(s => s.assetId), ['cafe'])
  const read = revealNext(reply)
  const view = replay(read)
  assert.equal(view.discoveries[1].sourceTurnId, 'two')
  assert.equal(view.discoveries[1].title, 'Nina')
  assert.equal(view.situation.present.length, 3)
  assert.deepEqual(view.shots.map(s => s.assetId), ['cafe', 'waitress'])
  assert.deepEqual(view, replay(revealNext(meeting())))
  const restored = roundTrip(read)
  restored.turns.reverse()
  assert.deepEqual(view, replay(restored))
  const request = continueStory(restored)
  assert.deepEqual(request.memory.turns.map(t => t.id), ['one', 'two'])
  assert.deepEqual(request.memory.progressions, view.progressions)
  const third = acceptTurn(restored, request, 'three', {
    schemaVersion: 1, assistantJson: '{"line":"Tea?"}', changes: [],
    elements: [{ speaker: { kind: 'local', localId: 'local-waitress' }, speakerLabel: 'Nina', text: 'Tea?' }],
  })
  assert.equal(replay(third).history[2].action.kind, 'continue')
})

test('regeneration reuses only the parent and original action, then replaces the whole turn atomically', () => {
  const { alternate, malformed } = scriptedScene()
  const story = revealNext(meeting())
  const old = roundTrip(story)
  const request = regenerate(story, 'Let the whistle interrupt.')
  assert.deepEqual(request.action, { kind: 'respond', text: answer })
  assert.equal(request.parentTurnId, 'one')
  assert.equal(request.memory.turns.length, 1)
  assert.equal(request.memory.progressions.length, 0)
  assert.equal(request.memory.discoveries.length, 1)
  assert.deepEqual(request.memory.shots.map(s => s.assetId), ['cafe'])
  assert.throws(() => acceptTurn(story, request, 'other', malformed))
  assert.throws(() => acceptTurn(story, { ...request, action: { kind: 'continue' } }, 'other', alternate))
  assert.throws(() => acceptTurn(story, request, 'two', alternate), /Duplicate/)
  assert.deepEqual(story, old)

  const replacement = acceptTurn(story, request, 'other', alternate)
  assert.equal(replacement.state.cursor.elementIndex, 0)
  assert.equal(replacement.turns.length, 3)
  assert.equal(replacement.turns[2].direction, request.direction)
  assert.throws(() => acceptTurn(replacement, request, 'late', alternate), /Stale/)
  const read = revealNext(replacement)
  const view = replay(read)
  assert.deepEqual(view.history.map(t => t.id), ['one', 'other'])
  assert.equal('direction' in view.history[1], false)
  assert.equal(view.progressions.length, 0)
  assert.equal(view.discoveries.length, 1)
  assert.equal(view.situation.present.length, 2)
  assert.deepEqual(view.shots.map(s => s.assetId), ['cafe'])
  assert.equal(regenerate(read).direction, undefined)
  const next = continueStory(read)
  assert.deepEqual(next.memory.turns.map(t => t.id), ['one', 'other'])
  assert.equal('direction' in next.memory.turns[1], false)
  assert.throws(() => acceptTurn(read, continueStory(read), 'invalid', malformed), /reference/)
  assert.throws(() => previewDeletion(read, 'two'))
  const preview = previewDeletion(read, 'one')
  assert.equal(preview.count, 3) // The replaced second turn is also a descendant.
  const batch = previewDeletions({ ...read, turns: [...read.turns].reverse() })
  assert.deepEqual([...batch.keys()], ['one', 'other'])
  assert.deepEqual(batch.get('one'), preview)
  assert.deepEqual(batch.get('other'), previewDeletion(read, 'other'))
  assert.throws(() => deleteFrom(read, { ...confirm(preview), count: 2 }), /count/)
  const empty = deleteFrom(read, confirm(preview))
  assert.equal(empty.turns.length, 0)
  assert.equal(empty.shots.length, 0)
})

test('confirmed suffix deletion rolls back facts and preserves the player lock across an empty reload', () => {
  const story = revealNext(meeting())
  const { alternate, first } = scriptedScene()
  const more = acceptTurn(story, continueStory(story), 'three', alternate)
  const preview = previewDeletion(more, 'two')
  assert.equal(preview.count, 2)
  assert.throws(() => deleteFrom(more, preview))
  assert.throws(() => deleteFrom(more, { ...confirm(preview), count: 1 }))
  assert.throws(() => deleteFrom(more, { ...confirm(preview), draftId: 'other' }))
  const opening = deleteFrom(more, confirm(preview))
  assert.equal(opening.state.headTurnId, 'one')
  assert.equal(opening.state.cursor.elementIndex, 3)
  assert.equal(replay(opening).canRespond, true)
  assert.equal(replay(opening).progressions.length, 0)
  assert.equal(replay(opening).discoveries.length, 1)
  assert.equal(opening.shots.length, 1)
  assert.throws(() => deleteFrom(opening, confirm(preview)), /Stale/)
  const replaceFirst = regenerate(opening)
  assert.equal(replaceFirst.action.kind, 'start')
  assert.equal(replaceFirst.memory.turns.length, 0)
  assert.equal(replaceFirst.memory.situation.location, null)
  const empty = roundTrip(deleteFrom(opening, confirm(previewDeletion(opening, 'one'))))
  assert.equal(empty.state.playerLocked, true)
  assert.equal(empty.state.playerEntryId, 'entry-john')
  assert.equal(empty.state.cursor, null)
  assert.throws(() => selectPlayer(empty, 'entry-kate'))
  assert.throws(() => selectPlayer(empty, null))
  assert.equal(acceptTurn(empty, start(empty), 'restart', first).state.playerLocked, true)
})

test('the entire candidate is checked, including hidden elements, effect order and typed references', () => {
  const { story, first } = scriptedScene()
  const invalid = [
    c => { c.schemaVersion = 2 },
    c => { c.assistantJson = 'bad JSON' },
    c => { c.assistantJson = 'null' },
    c => { c.id = 'injected' },
    c => { c.elements = [] },
    c => { c.elements[3].text = '  ' },
    c => { c.elements[3].speakerLabel = '' },
    c => { c.elements[3].pose = 1 },
    c => { c.elements[3].speaker = 'unknown' },
    c => { c.elements[2].speaker = c.changes[1].value.value.location },
    c => { c.elements[1].shot.focus = { kind: 'codex', entryId: 'unknown' } },
    c => { c.elements[0].shot = { direction: 'Reveal', focus: c.changes[1].value.value.location } },
    c => { c.elements[0].command = 'write' },
    c => { c.changes[0].value.loreTypeId = 'lore-character' },
    c => { c.changes[0].value.title = '' },
    c => { c.changes[1].value.value.present.push({ kind: 'codex', entryId: 'entry-kate' }) },
    c => { c.changes[1].value.value.present.push(c.changes[1].value.value.location) },
    c => { c.changes[1].value.value.present = [] },
    c => { c.changes.reverse() },
    c => { c.changes.push(c.changes[0]) },
    c => { c.changes.push({ atElement: 0, value: { kind: 'progress', target: c.elements[2].speaker, change: 'Out of order' } }) },
    c => { c.changes.push({ atElement: 2, value: { kind: 'progress', target: { kind: 'local', localId: 'unknown' }, change: 'Lost' } }) },
    c => { c.changes.push({ atElement: 1, value: { kind: 'writeCodex' } }) },
    ...[-1, 0.5, 4, '1'].map(index => c => { c.changes[0].atElement = index }),
  ]
  for (const mutate of invalid) {
    const candidate = structuredClone(first)
    mutate(candidate)
    assert.throws(() => acceptTurn(story, start(story), 'one', candidate), String(mutate))
  }
  assert.equal(story.state.revision, 0)
})

test('rejects invalid ownership and broken graphs even in inactive history', () => {
  const story = revealNext(meeting())
  const { alternate } = scriptedScene()
  const replaced = acceptTurn(story, regenerate(story), 'other', alternate)
  for (const mutate of [
    s => { s.turns[1].bookId = 'other' },
    s => { s.turns[0].sceneId = 'other' },
    s => { s.shots[0].draftId = 'other' },
    s => { s.turns[1].parentTurnId = 'two' },
    s => { s.turns[1].parentTurnId = 'missing' },
    s => { s.turns[2].contextId = 'other' },
    s => { s.turns[0].id = 'two' },
    s => { s.shots[0].elementIndex = 99 },
    s => { s.shots[0].turnId = 'gone' },
    s => { s.state.cursor.turnId = 'one' },
    s => { s.state.cursor.elementIndex = 3 },
    s => { s.state.playerLocked = false },
    s => { s.state.playerEntryId = null },
    s => { s.opening.referenceMap.ghost = { kind: 'local', localId: 'local-waitress' } },
  ]) {
    const invalid = roundTrip(replaced)
    mutate(invalid)
    assert.throws(() => replay(invalid), String(mutate))
  }
  const request = continueStory(story)
  assert.throws(() => acceptTurn(story, { ...request, sceneId: 'other' }, 'wrong', alternate), /draft/)
})
