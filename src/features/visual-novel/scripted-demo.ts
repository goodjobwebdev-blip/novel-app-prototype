import type { CodexEntryEntity, StructuralEntity } from '../../data/persistence'
import { commitTurn, type PlaySession } from '../../data/visual-novel'
import { isPlannerCharacter } from '../book-plan/plan-character'
import { resolveTimelineEntities } from '../codex/codex-timeline'
import { readTimelineWorld } from '../codex/codex-timeline-service'
import {
  continueStory, previewDeletion, regenerate, replay, respond, start,
  type DraftKey, type PlayerAction, type Story,
} from '../interactive-story/index'
import { scriptedScene } from '../interactive-story/scripted'
import { listBookCodexEntries } from '../worlds/world-service'
import { resolveVisualNovelSetup } from './setup/index'

export const exampleReply = 'I work as a detective.'
export type DemoAction = PlayerAction | { kind: 'regenerate'; direction?: string }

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

export function playDemoTurn(session: PlaySession, input: Awaited<ReturnType<typeof readSceneSetup>>, action: DemoAction) {
  const { state, story } = session
  const { playerEntryId, playerLocked } = state
  const { selected, options, draft, missingOverview } = resolveVisualNovelSetup({ ...input, playerEntryId, playerLocked })
  if (missingOverview) throw new Error('Add a Book Overview in Book settings to continue.')
  if (!selected) throw new Error('The selected character is unavailable in this scene.')

  // Keep the original guest across reloads, changed picker order and a restart after deletion.
  const savedFriend = story?.opening.referenceMap.friend
  const friend = savedFriend?.kind === 'codex'
    ? options.find(row => row.value === savedFriend.entryId)
    : !story ? options.find(row => row.value !== selected.value) : undefined
  if (savedFriend && !friend) throw new Error('The other character is unavailable. Restore their Codex entry or start a new draft.')

  const rewrite = action.kind === 'regenerate'
  const detective = action.kind === 'respond' && action.text === exampleReply
  const answered = rewrite
    ? story?.turns.find(turn => turn.id === state.headTurnId)?.action.kind === 'respond'
    : action.kind === 'respond'
  const demo = scriptedScene(draft, selected.value,
    friend ? { name: friend.title, entryId: friend.value } : { name: 'An old friend' }, { detective, rewrite, answered })
  demo.story.state.revision = state.revision
  const opening = story ?? demo.story
  const request = action.kind === 'regenerate' ? regenerate(opening, action.direction)
    : action.kind === 'respond' ? respond(opening, action.text)
    : action.kind === 'start' ? start(opening) : continueStory(opening)
  if (request.memory.turns.length > 1) throw new Error('The scripted demo ends after two turns.')
  const candidate = request.action.kind === 'start' ? demo.first : rewrite ? demo.alternate : demo.second
  return commitTurn(state, opening, request, crypto.randomUUID(), candidate)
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
