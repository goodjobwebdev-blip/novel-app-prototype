import { acceptTurn, regenerate, replay, respond, revealNext, start } from '../src/features/interactive-story/engine.ts'
import { scriptedScene } from '../src/features/interactive-story/scripted.ts'

function revealAll(story) {
  while (replay(story).canReveal) story = revealNext(story)
  return story
}

// The demo never publishes. Seed a finished, result-bearing history directly
// so Book readers can be tested independently of a live provider.
export async function publishFixture(db, key, response = 'A literal response.') {
  const script = scriptedScene(key)
  const turn = name => script.story.opening.id + '/' + name
  let story = { ...script.story, opening: { ...script.story.opening, inputRevision: 'fixture-1' } }
  story = revealAll(acceptTurn(story, start(story), turn('opening'), script.first))
  story = revealAll(acceptTurn(story, respond(story, response), turn('inactive'), script.second))
  story = revealAll(acceptTurn(story, regenerate(story, 'Private direction'), turn('published'), script.alternate))
  story = { ...story, state: { ...story.state, phase: 'finished', revision: story.state.revision + 1 } }
  const result = {
    ...key, headTurnId: story.state.headTurnId, inputRevision: story.opening.inputRevision,
    summary: 'Kate misses the answer.', closingSituation: replay(story).situation, progressions: [], discoveries: [],
  }
  await db.table('vnStates').put(story.state)
  await db.table('vnFrames').put({ ...story.opening, entries: story.entries })
  await db.table('vnTurns').bulkPut(story.turns)
  await db.table('vnResults').put(result)
  return { story, result }
}
