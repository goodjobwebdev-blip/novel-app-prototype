import { createStory } from './engine.ts'
import type { DraftKey, ElementRecord, LoreRef, TurnCandidate } from './types.ts'

const defaultKey: DraftKey = { bookId: 'book', sceneId: 'reunion', draftId: 'original' }

// Stable aliases in the scripted JSON stand in for the model's identifiers.
// The fixture uses no clock, random generator, provider or external registry.
export function scriptedScene(
  draft = defaultKey,
  playerId = 'entry-john',
  friend: { name: string; entryId?: string } = { entryId: 'entry-kate', name: 'Kate' },
  { detective = true, rewrite = false, answered = true } = {},
) {
  const player: LoreRef = { kind: 'codex', entryId: playerId }
  const guest: LoreRef = friend.entryId ? { kind: 'codex', entryId: friend.entryId } : { kind: 'local', localId: 'local-friend' }
  const cafe: LoreRef = { kind: 'local', localId: 'local-cafe' }
  const waitress: LoreRef = { kind: 'local', localId: 'local-waitress' }
  const story = createStory({
    ...draft, id: 'reunion:' + JSON.stringify([draft.bookId, draft.sceneId, draft.draftId]),
    inputRevision: 'script-1', throughTurnId: null,
    orderedMessages: [{ role: 'system', content: 'Two old friends meet again after ten years.' }],
    initialSituation: { location: null, present: [], time: 'Dusk' },
    referenceMap: guest.kind === 'codex' ? { player, friend: guest } : { player },
  }, [
    { entryId: playerId, loreTypeId: 'lore-character' },
    ...(guest.kind === 'codex' ? [{ entryId: guest.entryId, loreTypeId: 'lore-character' }] : []),
  ], playerId)

  function candidate(elements: ElementRecord[], changes: TurnCandidate['changes']): TurnCandidate {
    const assistantJson = JSON.stringify({ elements, changes }, (key, value) => {
      if (value === player) return 'player'
      if (value === guest) return 'friend'
      if (value === cafe || value === waitress) return value.localId.slice('local-'.length)
      return key === 'localId' ? value.slice('local-'.length) : value
    })
    return { schemaVersion: 1, assistantJson, elements, changes }
  }

  const introductions: TurnCandidate['changes'] = []
  if (guest.kind === 'local') introductions.push({ atElement: 1, value: {
    kind: 'introduce', localId: guest.localId, loreTypeId: 'lore-character',
    title: friend.name, description: 'An old friend waiting at the station café.',
  } })
  const first = candidate([
    {
      speaker: 'narrator', speakerLabel: 'Narrator',
      text: rewrite ? 'Rain drums on the platform roof as the last train leaves.' : 'The last train pulls away in a cloud of steam.',
    },
    {
      speaker: 'narrator', speakerLabel: 'Narrator',
      text: friend.name + ' waves from a booth inside the station café.',
      shot: { direction: 'A rain-streaked window and two cups of tea.', focus: guest },
    },
    { speaker: guest, speakerLabel: friend.name, text: 'Ten years. You still take two sugars?', expression: 'A wry smile' },
    { speaker: guest, speakerLabel: friend.name, text: 'What have you been doing all this time?', pose: 'Leaning closer' },
  ], [
    { atElement: 1, value: {
      kind: 'introduce', localId: cafe.localId, loreTypeId: 'lore-place',
      title: 'Station café', description: 'A small café overlooking the platforms.',
    } },
    ...introductions,
    { atElement: 1, value: { kind: 'situation', value: { location: cafe, present: [player, guest], time: 'Dusk' } } },
  ])

  const progress: TurnCandidate['changes'] = []
  if (detective) progress.push({ atElement: 0, value: {
    kind: 'progress', target: guest, change: friend.name + ' knows that their friend is a detective.',
  } })
  const second = candidate([
    {
      speaker: guest, speakerLabel: friend.name,
      text: detective ? 'A detective? Then you might be able to help.' : 'I’ve missed this place. And you.',
    },
    {
      speaker: waitress, speakerLabel: 'Nina', text: 'Pardon me. Is this your envelope?',
      shot: { direction: 'A waitress holds a sealed blue envelope.', focus: waitress },
    },
  ], [
    ...progress,
    { atElement: 1, value: {
      kind: 'introduce', localId: waitress.localId, loreTypeId: 'lore-character',
      title: 'Nina', description: 'A waitress at the station café.', appearance: 'A striped apron',
    } },
    { atElement: 1, value: { kind: 'situation', value: { location: cafe, present: [player, guest, waitress] } } },
  ])

  const alternate = candidate([
    { speaker: 'narrator', speakerLabel: 'Narrator', text: answered ? 'A whistle drowns out the answer.' : 'A whistle echoes through the café.' },
    { speaker: guest, speakerLabel: friend.name, text: answered ? 'Sorry, I missed that. What did you say?' : 'Remember the summer we missed the last train?' },
  ], [])
  const malformed = candidate([
    { speaker: 'narrator', speakerLabel: 'Narrator', text: 'A teaspoon rattles.' },
    { speaker: waitress, speakerLabel: 'Nina', text: 'Your tea.' },
  ], []) // Nina has not been introduced on this path.

  return { story, first, second, alternate, malformed }
}
