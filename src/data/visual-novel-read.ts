import type Dexie from 'dexie'
import {
  replay, type ContextFrame, type DraftKey, type PlayState, type SceneResult,
  type ShotBinding, type Story, type StoryEntry, type TurnRecord,
} from '../features/interactive-story/index.ts'
import { readDrafts } from '../features/scene-drafts/drafts.ts'
import { database, type BookEntity, type StructuralEntity } from './persistence.ts'
import { playTables } from './visual-novel-tables.ts'

// Shared by the reader, play transactions and the Book continuity snapshot.
// No dependency on derived Book lore or generation is needed to load history.
export type PlaySession = { state: PlayState; story: Story | null; result?: SceneResult }

export type Opening = ContextFrame & { entries: StoryEntry[] }
export const draftIndex = '[bookId+sceneId+draftId]'
export const identity = ({ bookId, sceneId, draftId }: DraftKey) => [bookId, sceneId, draftId]

export function conflict(): never {
  throw Object.assign(new Error('This playthrough changed. Reopen it before continuing.'), { code: 'DOCUMENT_CONFLICT' })
}

export function setup({ bookId, sceneId, draftId }: DraftKey): PlayState {
  return {
    bookId, sceneId, draftId, schemaVersion: 1, revision: 0, phase: 'setup',
    playerEntryId: null, playerLocked: false, headTurnId: null, contextId: null, cursor: null,
  }
}

export async function loadPlay(db: Dexie, key: DraftKey, mainOnly = false): Promise<{ book: BookEntity; session: PlaySession }> {
  const { bookId, sceneId, draftId } = key
  const book = await db.table<BookEntity>('entities').get(bookId)
  const scene = await db.table<StructuralEntity>('entities').get(sceneId)
  if (book?.type !== 'book' || scene?.type !== 'scene' || scene.bookId !== bookId
    || scene.worldId !== undefined || scene.hiddenInBook) conflict()
  const draft = readDrafts(scene)?.find(item => item.id === draftId)
  if (draft?.format !== 'visualNovel' || (mainOnly && !draft.main)) conflict()

  const id = identity(key)
  const state = await db.table<PlayState>('vnStates').get(id) ?? setup(key)
  const turns = await db.table<TurnRecord>('vnTurns').where(draftIndex).equals(id).toArray()
  const shots = await db.table<ShotBinding>('vnShots').where(draftIndex).equals(id).toArray()
  if (state.contextId === null) {
    // Opening setup is read-only. In particular, never recreate an editable
    // selection over an orphaned history if the state row was lost.
    if (state.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0
      || state.phase !== 'setup' || state.playerLocked !== false || state.headTurnId !== null || state.cursor !== null
      || turns.length || shots.length || await db.table('vnFrames').where(draftIndex).equals(id).count()) conflict()
    return { book, session: { state, story: null } }
  }

  const saved = await db.table<Opening>('vnFrames').get(state.contextId)
  if (!saved || !state.playerLocked) conflict()
  const { entries, ...opening } = saved
  const story = { state, opening, entries, turns, shots }
  const result = state.phase === 'finished' && state.headTurnId
    ? await db.table<SceneResult>('vnResults').get([...id, state.headTurnId])
    : undefined
  const matches = result && result.inputRevision === opening.inputRevision && result.headTurnId === state.headTurnId
  return { book, session: { state, story, ...(matches ? { result } : {}) } }
}

export async function readPlay(key: DraftKey, options?: { mainOnly?: boolean; expected?: PlayState }): Promise<PlaySession> {
  const db: Dexie = await database()
  return db.transaction('r', [db.table('entities'), ...playTables(db)], async () => {
    const { session } = await loadPlay(db, key, options?.mainOnly)
    if (options?.expected) checkState(session.state, options.expected)
    // Validate all versions against the saved identities and types. Reading
    // never resolves live Codex entries or starts a provider request.
    if (session.story) replay(session.story)
    return session
  })
}

export function checkState(current: PlayState, expected: PlayState) {
  if (current.bookId !== expected.bookId || current.sceneId !== expected.sceneId || current.draftId !== expected.draftId
    || current.revision !== expected.revision || current.headTurnId !== expected.headTurnId
    || current.cursor?.turnId !== expected.cursor?.turnId || current.cursor?.elementIndex !== expected.cursor?.elementIndex
    || current.playerEntryId !== expected.playerEntryId || current.playerLocked !== expected.playerLocked
    || current.contextId !== expected.contextId || current.phase !== expected.phase) conflict()
}
