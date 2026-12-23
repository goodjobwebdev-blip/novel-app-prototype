import type Dexie from 'dexie'
import { database, type CodexEntryEntity, type StructuralEntity } from '../../data/persistence.ts'
import { isPlannerCharacter } from '../book-plan/plan-character.ts'
import { resolveTimelineEntities } from '../codex/codex-timeline.ts'
import { readBookContinuity, type BookContinuity } from '../scene-drafts/continuity.ts'
import { applyContinuity } from '../scene-drafts/continuity-lore.ts'
import {
  continueStory, editReply, previewDeletions, regenerate, replay, respond, start,
  type DraftKey, type PlayerAction, type ReplyPart, type SceneResult, type Story,
} from '../interactive-story/index.ts'
import { listBookCodexEntries } from '../worlds/world-service.ts'

export type TurnAction = Extract<PlayerAction, { kind: 'respond' }> | { kind: 'continue' }
  | { kind: 'start' | 'regenerate'; direction?: string }
  | { kind: 'guide'; direction: string } | { kind: 'edit'; parts: ReplyPart[] }

// Check only a missing player's ID. Never add names from private drafts to
// the picker, and never link to an article unless the Book can open it.
async function recoveryFor(bookId: string, playerId: string, entries: CodexEntryEntity[]) {
  if (entries.some(row => row.id === playerId)) return 'article' as const
  const db: Dexie = await database()
  const result = await db.table<SceneResult>('vnResults').where('bookId').equals(bookId)
    .filter(row => row.discoveries.some(item => item.entryId === playerId)).first()
  return result ? 'inactive' as const : 'missing' as const
}

export async function readSceneSetup(key: DraftKey, playerId?: string | null, continuity?: BookContinuity) {
  const [entries, { world, sources, previousPlayer }] = await Promise.all([listBookCodexEntries(key.bookId), continuity ?? readBookContinuity(key.bookId)])
  const book = world.books.find(row => row.id === key.bookId)
  const scene = world.outline.find((row): row is StructuralEntity =>
    row.id === key.sceneId && row.type === 'scene' && row.bookId === key.bookId)
  if (!book || !scene) throw new Error('This scene is no longer available.')
  const characters = resolveTimelineEntities(entries.filter(isPlannerCharacter), key, world)
  const visible = applyContinuity(characters, key, world, sources, entries)
    .filter((row): row is CodexEntryEntity => row.type === 'codexEntry' && isPlannerCharacter(row as CodexEntryEntity))
  const playerRecovery = playerId && !visible.some(row => row.id === playerId)
    ? await recoveryFor(key.bookId, playerId, entries) : undefined
  return { book, scene, entries: visible, draftId: key.draftId, previousPlayerEntryId: previousPlayer(scene.id), playerRecovery }
}

export function prepareTurn(opening: Story, action: TurnAction) {
  return action.kind === 'regenerate' ? regenerate(opening, action.direction)
    : action.kind === 'edit' ? editReply(opening, action.parts)
    : action.kind === 'guide' ? continueStory(opening, action.direction)
    : action.kind === 'respond' ? respond(opening, 'parts' in action ? action.parts : action.text)
    : action.kind === 'start' ? start(opening, action.direction) : continueStory(opening)
}

export function readingView(story: Story) {
  const { history, elementCount } = replay(story)
  const previews = previewDeletions(story)
  const visible = history.map(({ id, action, elements }) => ({
    id, elements: elements.map(({ speaker, speakerLabel, text }) => ({
      speakerLabel: speaker !== 'narrator' && speaker.kind === 'codex' && speaker.entryId === story.state.playerEntryId
        ? `${speakerLabel} · You` : speakerLabel,
      text,
    })),
    playerResponse: action.kind === 'respond' && 'text' in action ? action.text : undefined,
    ...(action.kind === 'respond' && 'parts' in action && { originalReply: action.parts }),
    deletionCount: previews.get(id)!.count,
  }))
  const current = visible.pop()
  if (!current || !story.state.cursor) return null
  return {
    history: visible, turn: { ...current, elementCount }, elementIndex: story.state.cursor.elementIndex, previews,
  }
}
