import type { CodexEntryEntity, StructuralEntity } from '../../data/persistence.ts'
import { isPlannerCharacter } from '../book-plan/plan-character.ts'
import { resolveTimelineEntities } from '../codex/codex-timeline.ts'
import { readTimelineWorld } from '../codex/codex-timeline-service.ts'
import {
  continueStory, previewDeletion, regenerate, replay, respond, start,
  type DraftKey, type PlayerAction, type Story,
} from '../interactive-story/index.ts'
import { listBookCodexEntries } from '../worlds/world-service.ts'

export type TurnAction = PlayerAction | { kind: 'regenerate'; direction?: string }

export async function readSceneSetup(key: DraftKey) {
  const [entries, world] = await Promise.all([listBookCodexEntries(key.bookId), readTimelineWorld(key.bookId)])
  const book = world.books.find(row => row.id === key.bookId)
  const scene = world.outline.find((row): row is StructuralEntity =>
    row.id === key.sceneId && row.type === 'scene' && row.bookId === key.bookId)
  if (!book || !scene) throw new Error('This scene is no longer available.')
  // Local discoveries stay in the story, outside the visible Book and World Codex.
  const visible = resolveTimelineEntities(entries.filter(isPlannerCharacter), key, world)
    .filter((row): row is CodexEntryEntity => row.type === 'codexEntry')
  return { book, scene, entries: visible, draftId: key.draftId }
}

export function prepareTurn(opening: Story, action: TurnAction) {
  return action.kind === 'regenerate' ? regenerate(opening, action.direction)
    : action.kind === 'respond' ? respond(opening, action.text)
    : action.kind === 'start' ? start(opening) : continueStory(opening)
}

export function readingView(story: Story) {
  const { history, elementCount } = replay(story)
  const previews = new Map(history.map(({ id }) => [id, previewDeletion(story, id)]))
  const visible = history.map(({ id, action, elements }) => ({
    id, elements: elements.map(({ speakerLabel, text }) => ({ speakerLabel, text })),
    playerResponse: action.kind === 'respond' ? action.text : undefined,
    deletionCount: previews.get(id)!.count,
  }))
  const current = visible.pop()
  if (!current || !story.state.cursor) return null
  return {
    history: visible, turn: { ...current, elementCount }, elementIndex: story.state.cursor.elementIndex, previews,
  }
}
