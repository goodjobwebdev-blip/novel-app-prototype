import { assertTestResourceLimits } from './test-resource-policy.mjs'
assertTestResourceLimits()
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptTurn, continueStory, regenerate, replay, respond, revealNext, start,
} from '../src/features/interactive-story/engine.ts'
import { buildSceneResult } from '../src/features/interactive-story/result.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'
import { shotRequestId } from '../src/features/visual-novel/media/shots.ts'

const summary = 'Kate learned John is a detective. A waitress brought an envelope.'
const cafe = { kind: 'local', localId: 'local-cafe' }
const guest = { kind: 'local', localId: 'local-waitress' }
const kate = { kind: 'codex', entryId: 'entry-kate' }
const knowledge = 'Kate knows that their friend is a detective.'

function read(story) {
  while (replay(story).canReveal) story = revealNext(story)
  return story
}

function meeting(draftId = 'main') {
  const { story, first, second } = scriptedScene({ bookId: 'book', sceneId: 'scene', draftId })
  const live = { ...story, opening: { ...story.opening, inputRevision: 'live-1:opening' } }
  const opening = read(acceptTurn(live, start(live), 'arrival', first))
  return read(acceptTurn(opening, respond(opening, 'I am a detective.'), 'reply', second))
}

function picture({ state }, turnId, assetId, elementIndex = 1) {
  const { bookId, sceneId, draftId } = state
  const requestId = shotRequestId(state, turnId, elementIndex)
  return { bookId, sceneId, draftId, turnId, elementIndex, requestId, assetId }
}

test('only a fully read live scene with a valid path and nonempty summary can finish', () => {
  const { story, first } = scriptedScene()
  const demo = read(acceptTurn(story, start(story), 'one', first))
  assert.throws(() => buildSceneResult(demo, summary), /live/)
  const complete = meeting()
  assert.throws(() => buildSceneResult({ ...story, opening: { ...story.opening, inputRevision: 'live-1:opening' } }, summary))
  for (const invalid of ['', ' \n ', null, {}]) assert.throws(() => buildSceneResult(complete, invalid))
  const edited = structuredClone(complete)
  edited.state.cursor.elementIndex = 0
  assert.throws(() => buildSceneResult(edited, summary))
  edited.state.cursor.elementIndex = 1
  edited.state.phase = 'finished'
  assert.throws(() => buildSceneResult(edited, summary))
  edited.state.phase = 'playing'
  edited.turns[1].changes[0].value.target = { kind: 'local', localId: 'unknown' }
  assert.throws(() => buildSceneResult(edited, summary), /reference/)
})

test('replacement preserves the selected café history and excludes rejected lore and images with the same alias', () => {
  const previous = meeting()
  const { second } = scriptedScene()
  second.changes[0].value.change = 'Kate suspects John is a detective.'
  second.changes[1].value.title = 'Emily'
  second.elements[1].speakerLabel = 'Emily'
  second.assistantJson = JSON.stringify({ elements: second.elements, changes: second.changes })
  const story = read(acceptTurn(previous, regenerate(previous, 'Private direction'), 'new', second))
  story.shots = [picture(story, 'reply', 'rejected'), picture(story, 'new', 'emily'), picture(story, 'arrival', 'café')]
  const before = structuredClone(story)
  const result = buildSceneResult(story, '  Kate is suspicious.  ')
  const [place, emily] = result.discoveries
  assert.deepEqual(result, {
    bookId: 'book', sceneId: 'scene', draftId: 'main', headTurnId: 'new', inputRevision: 'live-1:opening',
    summary: 'Kate is suspicious.',
    closingSituation: { location: cafe, present: [{ kind: 'codex', entryId: 'entry-john' }, kate, guest] },
    progressions: [{ target: kate, change: 'Kate suspects John is a detective.', sourceTurnIds: ['new'] }],
    discoveries: [
      {
        localId: cafe.localId, entryId: place.entryId, sourceTurnId: 'arrival', loreTypeId: 'lore-place',
        title: 'Station café', description: 'A small café overlooking the platforms.', assetId: 'café',
      },
      {
        localId: guest.localId, entryId: emily.entryId, sourceTurnId: 'new', loreTypeId: 'lore-character',
        title: 'Emily', description: 'A waitress at the station café.', appearance: 'A striped apron', assetId: 'emily',
      },
    ],
  })
  assert.ok(place.entryId && emily.entryId && place.entryId !== emily.entryId)
  assert.deepEqual(story, before)
  before.turns.reverse()
  before.shots.reverse()
  assert.deepEqual(buildSceneResult(before, result.summary), result)
  result.closingSituation.present.length = 0
  assert.equal(replay(story).situation.present.length, 3)
})

test('consolidation retains all distinct targets and changes, with unique sources in selected turn order', () => {
  const original = meeting()
  const progress = (target, change) => ({ atElement: 0, value: { kind: 'progress', target, change } })
  const changes = [progress(kate, knowledge), progress(guest, knowledge), progress(kate, 'Kate leaves.'), progress(kate, knowledge)]
  const elements = [{ speaker: 'narrator', speakerLabel: 'Narrator', text: 'Kate leaves the café.' }]
  const story = acceptTurn(original, continueStory(original), 'departure', {
    schemaVersion: 1, assistantJson: JSON.stringify({ elements, changes }), elements, changes,
  })
  const result = buildSceneResult(story, summary)
  assert.deepEqual(result.progressions, [
    { target: kate, change: knowledge, sourceTurnIds: ['reply', 'departure'] },
    { target: guest, change: knowledge, sourceTurnIds: ['departure'] },
    { target: kate, change: 'Kate leaves.', sourceTurnIds: ['departure'] },
  ])
  const ids = result.discoveries.map(row => row.entryId)
  assert.deepEqual(ids, buildSceneResult(original, summary).discoveries.map(row => row.entryId))
  const other = buildSceneResult(meeting('alternate'), summary)
  assert.ok(other.discoveries.every(row => !ids.includes(row.entryId)))
})

test('pending art never blocks completion and only the earliest suitable selected shot supplies a reference', () => {
  const story = meeting()
  const pending = picture(story, 'reply', undefined)
  story.shots = [
    pending, { ...pending, requestId: 'obsolete', assetId: 'stale' }, picture(story, 'arrival', 'unplanned', 0),
  ]
  const waiting = buildSceneResult(story, summary)
  assert.ok(waiting.discoveries.every(row => !('assetId' in row)))

  const elements = [{ speaker: guest, speakerLabel: 'Nina', text: 'Goodbye.', shot: { direction: 'A close-up.' } }]
  const changes = [{ atElement: 0, value: { kind: 'situation', value: { location: null, present: [guest] } } }]
  const next = acceptTurn(story, continueStory(story), 'later', {
    schemaVersion: 1, assistantJson: JSON.stringify({ elements, changes }), elements, changes,
  })
  next.shots = [picture(next, 'later', 'close-up', 0), ...story.shots]
  const assets = () => buildSceneResult(next, summary).discoveries.map(row => row.assetId)
  assert.deepEqual(assets(), [undefined, 'close-up'])
  pending.assetId = 'earlier'
  assert.deepEqual(assets(), ['earlier', 'earlier'])
  assert.ok(waiting.discoveries.every(row => !('assetId' in row)))
})
