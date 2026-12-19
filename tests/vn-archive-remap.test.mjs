import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import { remapVisualNovelArchive } from '../src/data/vn-archive-remap.ts'
import {
  acceptTurn, continueStory, createStory, replay, revealNext, start,
} from '../src/features/interactive-story/engine.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { discoveryEntryId } from '../src/features/interactive-story/result.ts'
import { parseTurn } from '../src/features/visual-novel/live/protocol.ts'

function archive({ state, turns, opening, entries, shots }) {
  return { states: [state], turns, frames: [{ ...opening, entries }], results: [], shots }
}

function restore({ states, frames, turns, shots }) {
  const { entries, ...opening } = frames[0]
  return { state: states[0], turns, shots, opening, entries }
}

function sequence() {
  let index = 0
  return () => 'copy-' + ++index
}

test('detaching and importing keep wire aliases distinct from Book, entry, frame, turn and draft IDs', () => {
  const player = { kind: 'codex', entryId: 'original' }
  const story = createStory({
    bookId: 'book', sceneId: 'scene', draftId: 'original', id: 'original', throughTurnId: null,
    inputRevision: 'live-1:frozen', orderedMessages: [{ role: 'system', content: 'original' }],
    initialSituation: { location: null, present: [player] }, referenceMap: { player },
  }, [{ entryId: player.entryId, loreTypeId: 'lore-character', title: 'original' }], player.entryId)
  const raw = '  ' + JSON.stringify({ schemaVersion: 1, elements: [{
    speaker: 'original', text: 'original', shot: { direction: 'original' }, changes: [
      { kind: 'introduce', alias: 'original', title: 'Emily', loreType: 'character', description: 'A new friend.' },
      { kind: 'situation', location: null, present: ['player', 'original'] },
    ],
  }] }) + '\n'
  const request = start(story)
  const active = acceptTurn(story, request, 'original', parseTurn(raw, story, request))
  const detached = remapVisualNovelArchive(archive(active), new Map([['original', 'world-snapshot']]))
  assert.equal(detached.states[0].playerEntryId, 'world-snapshot')
  assert.equal(detached.states[0].headTurnId, 'original')
  assert.equal(detached.frames[0].id, 'original')
  assert.deepEqual(detached.turns[0].elements[0].speaker, active.turns[0].elements[0].speaker)

  const ids = new Map([['book', 'new-book'], ['scene', 'new-scene'], ['world-snapshot', 'new-player']])
  const copy = restore(remapVisualNovelArchive(detached, ids, sequence()))
  const { state, opening, turns } = copy
  assert.equal(state.draftId, 'original')
  assert.equal(state.playerEntryId, 'new-player')
  assert.equal(state.contextId, opening.id)
  assert.equal(state.cursor.turnId, turns[0].id)
  assert.equal(new Set([state.contextId, state.headTurnId, state.draftId, state.playerEntryId]).size, 4)
  assert.equal(turns[0].assistantJson, raw)
  assert.deepEqual(opening.orderedMessages, story.opening.orderedMessages)
  assert.deepEqual(opening.referenceMap.player, { kind: 'codex', entryId: 'new-player' })
  const guest = replay(copy).currentElement.speaker
  // Deleting a later turn can remove the published result while retaining
  // this introduction and references to its generated character.
  const sourceId = discoveryEntryId(active.state, 'original', active.turns[0].elements[0].speaker.localId)
  assert.equal(ids.get(sourceId), discoveryEntryId(state, state.headTurnId, guest.localId))
  assert.notDeepEqual(guest, active.turns[0].elements[0].speaker)
  assert.deepEqual(turns[0].elements[0].shot.focus, guest)
  const followup = '{"schemaVersion":1,"elements":[{"speaker":"original","text":"Hello again!"}]}'
  assert.deepEqual(parseTurn(followup, copy, continueStory(copy)).elements[0].speaker, guest)
})

test('an imported scripted demo can still play its second turn using the fixed local cast', () => {
  const friend = { name: 'An old friend' }
  const demo = scriptedScene(undefined, 'player', friend)
  let playing = acceptTurn(demo.story, start(demo.story), 'first', demo.first)
  while (replay(playing).canReveal) playing = revealNext(playing)
  const ids = new Map([['book', 'new-book'], ['reunion', 'new-scene'], ['player', 'new-player']])
  const copy = restore(remapVisualNovelArchive(archive(playing), ids, sequence()))
  const { bookId, sceneId, draftId, playerEntryId } = copy.state
  const { second } = scriptedScene({ bookId, sceneId, draftId }, playerEntryId, friend)
  const continued = acceptTurn(copy, continueStory(copy), 'second', second)
  assert.equal(replay(continued).currentElement.speakerLabel, friend.name)
})
