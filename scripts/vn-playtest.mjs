// Dev-only sample Book for the manual playtest and guarded release checks.
// Nothing is created on import. Do not mount this in the production UI.
import * as p from '../src/data/persistence.ts'
import { advancePlay, choosePlayer, readPlay } from '../src/data/visual-novel.ts'
import { initialAiSettings } from '../src/shared/ai/ai-settings.ts'
import { createCharacterChat } from '../src/features/chat/character-chat.ts'
import { shotRequestId } from '../src/features/interactive-story/result.ts'
import { changeSceneDrafts, saveSceneDraft, sceneDraftKey, sceneDrafts } from '../src/features/scene-drafts/drafts.ts'
import { finishLiveScene } from '../src/features/visual-novel/live/finish.ts'
import { playLiveTurn } from '../src/features/visual-novel/live/play.ts'
import { createLiveOpening } from '../src/features/visual-novel/live/prompt.ts'

const signal = new AbortController().signal
const narration = text => ({ speaker: 'narrator', text })
const start = { kind: 'start' }
const summary = 'John and Kate met for coffee at the station.'

async function select(scene, player, draft = 'original') {
  const { state } = await readPlay(sceneDraftKey(scene, draft))
  return choosePlayer(state, player)
}

// Substitute only the model and the completed image. Exercise the normal
// turn validator, history, compaction, finishing and storage paths.
async function play({ state }, action, elements, compact = false) {
  const { saved } = await playLiveTurn(state, action, signal, {
    fits: messages => !compact || messages.length <= 4,
    generate: async () => ({ raw: JSON.stringify({ schemaVersion: 1, elements }) }),
    summarize: async () => JSON.stringify({ summary: 'The train arrived.', unresolved: ['Return the lost ticket.'] }),
  })
  return saved
}

const finish = ({ state }) => finishLiveScene(state, signal, {
  fits: () => true, summarize: async () => JSON.stringify({ summary }),
})

async function still({ state }, elementIndex) {
  const { bookId, sceneId, draftId, headTurnId: turnId } = state
  const db = await p.database()
  const png = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6AAAAAElFTkSuQmCC')
  const image = new Blob([Uint8Array.from(png, char => char.charCodeAt(0))], { type: 'image/png' })
  const assetId = crypto.randomUUID()
  await db.table('galleryImages').add({
    id: assetId, bookId, kind: 'image', image, thumbnail: image, width: 1, height: 1,
    kept: false, prompt: 'Private station still', sourceIds: [], createdAt: Date.now(),
  })
  await db.table('vnShots').add({
    bookId, sceneId, draftId, turnId, elementIndex, assetId, requestId: shotRequestId(state, turnId, elementIndex),
  })
}

async function populate({ book: { id }, chapter, scene }) {
  const db = await p.database()
  await db.table('entities').update(id, { overview: 'Two old friends meet at the station.', pointOfView: 'First person' })
  await saveSceneDraft(scene, 'original', 'John arrived on the morning train.')
  const john = await p.createCodexEntry(id, 'John')
  const kate = await p.createCodexEntry(id, 'Kate')
  const meeting = await p.createStructuralEntity('scene', id, chapter.id, 'Café', 'visualNovel')
  await db.table('entities').update(meeting.id, { pov: 'Third person limited' })
  const selected = await select(meeting, john.id)
  const { opening } = await createLiveOpening(selected.state)
  const friend = Object.keys(opening.referenceMap).find(alias => opening.referenceMap[alias].entryId === kate.id)
  const hello = await play(selected, start, [
    narration('Kate waved from a booth.'), narration('John sat down.'),
    narration('The clock struck nine.'), narration('Kate asked about his work.'),
  ])
  let session = hello
  for (let i = 1; i < 4; i++) session = await advancePlay(session.state)
  const answer = await play(session, { kind: 'respond', text: 'I am a detective.' }, [{
    speaker: 'waitress', text: 'Two coffees?', shot: { direction: 'Emily in a blue apron.' },
    changes: [
      { kind: 'introduce', alias: 'waitress', loreType: 'character', title: 'Emily', description: 'A station waitress.' },
      { kind: 'situation', location: null, present: ['player', friend, 'waitress'] },
      { kind: 'progress', target: friend, change: 'Kate knows John is a detective.' },
      { kind: 'progress', target: 'waitress', change: 'Saw the badge.' },
    ],
  }])
  await still(answer, 0)
  const { result } = await finish(answer)
  const emily = result.discoveries[0].entryId
  const both = await changeSceneDrafts(meeting, { type: 'create', format: 'visualNovel', name: 'Quiet' })
  const quiet = await select(both, kate.id, sceneDrafts(both).at(-1).id)
  await finish(await play(quiet, start, [narration('They talked only about trains.')]))
  const three = await changeSceneDrafts(both, { type: 'create', name: 'Letter' })
  await saveSceneDraft(three, sceneDrafts(three).at(-1).id, 'A letter took the place of coffee.')

  const later = await p.createStructuralEntity('scene', id, chapter.id, 'Platform')
  const prose = await saveSceneDraft(later, 'original', 'Kate waited on the platform.')
  const sibling = await changeSceneDrafts(prose, { type: 'create', format: 'visualNovel', name: 'Night watch' })
  const watch = await select(sibling, emily, sceneDrafts(sibling).at(-1).id)
  const inactive = await play(watch, start, [narration('Discarded departure.')])
  const intro = await play(inactive, { kind: 'regenerate', direction: 'Private direction' }, [
    narration('A train arrived with a lost ticket.'),
  ])
  const promise = await play(intro, { kind: 'respond', text: 'I will return it.' }, [narration('A bell rang.')])
  const partial = await play(promise, { kind: 'continue' }, [
    narration('Footsteps.'), narration('A shadow.'), narration('The porter waved.'),
    { ...narration('The ticket changed hands.'), shot: { focus: 'player', direction: 'Emily by the gate.' } },
  ], true)
  await still(partial, 3)
  await advancePlay((await advancePlay(partial.state)).state)
  await changeSceneDrafts(sibling, { type: 'create', format: 'visualNovel', name: 'Casting' })
  await createCharacterChat(id, [{ entryId: emily, label: 'Emily' }], { bookId: id, sceneId: later.id, position: 0 })
}

export async function createPlaytestBook(title = 'Station playtest') {
  const created = await p.createBook(initialAiSettings, title)
  try {
    await populate(created)
    return created.book.id
  } catch (error) {
    await p.deleteEntityTree(created.book.id)
    throw error
  }
}
