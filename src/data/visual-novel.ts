import Dexie from 'dexie'
import { isPlannerCharacter } from '../features/book-plan/plan-character.ts'
import {
  acceptTurn, deleteFrom, replay, revealNext,
  type ContextFrame, type DeletionPreview, type DraftKey, type PlayState, type SceneResult,
  type ShotBinding, type Story, type StoryEntry, type TurnCandidate, type TurnRecord, type TurnRequest,
} from '../features/interactive-story/index.ts'
import { buildSceneResult } from '../features/interactive-story/result.ts'
import { validateStory } from '../features/interactive-story/validation.ts'
import type { MemoryFrame } from '../features/visual-novel/live/memory.ts'
import { readBookContinuity } from '../features/scene-drafts/continuity.ts'
import { applyContinuity } from '../features/scene-drafts/continuity-lore.ts'
import { readDrafts } from '../features/scene-drafts/drafts.ts'
import { entityAvailableInBook } from '../features/worlds/world-service.ts'
import { database, type BookEntity, type CodexEntryEntity, type StructuralEntity } from './persistence.ts'
import { clearShotJobs, playCleanupTables, playTables } from './visual-novel-tables.ts'

export type PlaySession = { state: PlayState; story: Story | null; result?: SceneResult }

type Opening = ContextFrame & { entries: StoryEntry[] }
const draftIndex = '[bookId+sceneId+draftId]'
const identity = ({ bookId, sceneId, draftId }: DraftKey) => [bookId, sceneId, draftId]

function conflict(): never {
  throw Object.assign(new Error('This playthrough changed. Reopen it before continuing.'), { code: 'DOCUMENT_CONFLICT' })
}

function setup({ bookId, sceneId, draftId }: DraftKey): PlayState {
  return {
    bookId, sceneId, draftId, schemaVersion: 1, revision: 0, phase: 'setup',
    playerEntryId: null, playerLocked: false, headTurnId: null, contextId: null, cursor: null,
  }
}

async function load(db: Dexie, key: DraftKey, mainOnly = false): Promise<{ book: BookEntity; session: PlaySession }> {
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
    const { session } = await load(db, key, options?.mainOnly)
    if (options?.expected) checkState(session.state, options.expected)
    // Validate all versions against the saved identities and types. Reading
    // never resolves live Codex entries or starts a provider request.
    if (session.story) replay(session.story)
    return session
  })
}

function checkState(current: PlayState, expected: PlayState) {
  if (current.bookId !== expected.bookId || current.sceneId !== expected.sceneId || current.draftId !== expected.draftId
    || current.revision !== expected.revision || current.headTurnId !== expected.headTurnId
    || current.cursor?.turnId !== expected.cursor?.turnId || current.cursor?.elementIndex !== expected.cursor?.elementIndex
    || current.playerEntryId !== expected.playerEntryId || current.playerLocked !== expected.playerLocked
    || current.contextId !== expected.contextId || current.phase !== expected.phase) conflict()
}

async function writePlay(
  expected: PlayState | DeletionPreview,
  change: (session: PlaySession, db: Dexie, book: BookEntity) => Promise<PlaySession>,
  signal?: AbortSignal,
): Promise<PlaySession> {
  let detach: (() => void) | undefined
  const db: Dexie = await database()
  const entities = db.table('entities')
  const tables = 'revision' in expected ? playTables(db) : playCleanupTables(db)
  return db.transaction('rw', [entities, ...tables], async () => {
    // Cancellation while waiting for IndexedDB or committing must leave the
    // old head, context and any previous scene result intact.
    signal?.throwIfAborted()
    const transaction = Dexie.currentTransaction
    if (transaction && signal) {
      const abort = () => transaction.abort()
      signal.addEventListener('abort', abort, { once: true })
      detach = () => signal.removeEventListener('abort', abort)
    }
    const { session, book } = await load(db, expected)
    const { state } = session
    if ('revision' in expected) checkState(state, expected)
    else if (state.revision !== expected.expectedRevision || state.headTurnId !== expected.expectedHeadTurnId) conflict()

    const next = await change(session, db, book)
    if (next.state.revision !== state.revision) {
      await db.table('vnStates').put(next.state)
      await entities.update(book.id, { updatedAt: Math.max(Date.now(), book.updatedAt + 1) })
    } else {
      // A single reveal must not invalidate story requests or pending artwork.
      await db.table('vnStates').update(identity(state), { cursor: next.state.cursor })
    }
    return next
  }).finally(() => detach?.())
}

async function requirePlayer(db: Dexie, book: BookEntity, key: DraftKey, entryId: string | null) {
  let entry = entryId && entryId.trim() && await db.table<CodexEntryEntity>('entities').get(entryId)
  if (!entry && entryId?.startsWith('vn-')) {
    // Recheck the virtual row inside the write transaction. A promotion or
    // reorder between opening the picker and saving can remove this player.
    const { world, sources } = await readBookContinuity(key.bookId)
    entry = applyContinuity([], key, world, sources).find((row): row is CodexEntryEntity =>
      row.type === 'codexEntry' && row.id === entryId)
  }
  if (!entry || entry.type !== 'codexEntry' || !isPlannerCharacter(entry) || !entityAvailableInBook(entry, book)) {
    throw new Error('The selected character is unavailable in this Book.')
  }
}

export function choosePlayer(expected: PlayState, entryId: string): Promise<PlaySession> {
  return writePlay(expected, async ({ state }, db, book) => {
    if (state.playerLocked) throw new Error('The player is locked for this draft.')
    await requirePlayer(db, book, state, entryId)
    return { state: { ...state, playerEntryId: entryId, revision: state.revision + 1 }, story: null }
  })
}

export async function readMemoryFrames(key: DraftKey): Promise<MemoryFrame[]> {
  const db: Dexie = await database()
  return db.table<MemoryFrame>('vnFrames').where(draftIndex).equals(identity(key))
    .filter(frame => frame.throughTurnId !== null).toArray()
}

export function commitTurn(
  expected: PlayState, opening: Story, request: TurnRequest, id: string, candidate: TurnCandidate,
  signal?: AbortSignal, frame?: MemoryFrame,
): Promise<PlaySession> {
  return writePlay(expected, async ({ state, story }, db, book) => {
    if (!book.overview?.trim()) throw new Error('Add a Book Overview before generating a turn.')
    await requirePlayer(db, book, state, state.playerEntryId)
    if (!story) {
      // Only the first accepted turn may introduce a context. The caller
      // supplies a frozen opening, never prior turns, shots or a new identity.
      const initial = { ...state, contextId: opening.opening.id }
      checkState(initial, opening.state)
      story = { state: initial, opening: opening.opening, entries: opening.entries, turns: [], shots: [] }
    }
    const next = acceptTurn(story, request, id, candidate)
    if (state.contextId === null) {
      await db.table<Opening>('vnFrames').add({ ...next.opening, entries: next.entries })
    }
    if (frame) {
      // Only a prefix strictly before the request parent can be compacted.
      const prefix = validateStory(next).path.slice(0, -2)
      if (frame.openingId !== next.opening.id || frame.inputRevision !== next.opening.inputRevision
        || frame.bookId !== state.bookId || frame.sceneId !== state.sceneId || frame.draftId !== state.draftId
        || !prefix.some(turn => turn.id === frame.throughTurnId)) conflict()
      await db.table<MemoryFrame>('vnFrames').add(frame)
    }
    await db.table<TurnRecord>('vnTurns').add(next.turns.at(-1)!)
    return { state: next.state, story: next }
  }, signal)
}

export function advancePlay(expected: PlayState): Promise<PlaySession> {
  return writePlay(expected, async ({ story }) => {
    if (!story) conflict()
    const next = revealNext(story)
    return { state: next.state, story: next }
  })
}

export function removeTurns(preview: DeletionPreview & { confirmed: true }): Promise<PlaySession> {
  return writePlay(preview, async ({ story }, db) => {
    if (!story) conflict()
    const next = deleteFrom(story, preview)
    const kept = new Set(next.turns.map(turn => turn.id))
    const removed = new Set(story.turns.map(turn => turn.id).filter(id => !kept.has(id)))
    const key = identity(preview)
    await db.table('vnTurns').bulkDelete([...removed])
    await db.table<ShotBinding>('vnShots').where(draftIndex).equals(key)
      .filter(shot => removed.has(shot.turnId)).delete()
    await clearShotJobs(db, story.shots.filter(shot => removed.has(shot.turnId)))
    await db.table<SceneResult>('vnResults').where(draftIndex).equals(key)
      .filter(result => removed.has(result.headTurnId)).delete()
    await db.table<ContextFrame>('vnFrames').where(draftIndex).equals(key)
      .filter(frame => frame.throughTurnId !== null && removed.has(frame.throughTurnId)).delete()
    // Keep the opening and lock even after the last selected turn is gone.
    return { state: next.state, story: next }
  })
}

export function finishPlay(expected: PlayState): Promise<PlaySession> {
  return writePlay(expected, async ({ story, state }) => {
    if (!story || !replay(story).canFinish) throw new Error('Read the whole turn before finishing.')
    // The local demo never publishes a summary or lore changes.
    if (story.opening.inputRevision !== 'script-1') throw new Error('Only scripted scenes can finish without a result.')
    const finished: PlayState = { ...state, phase: 'finished', revision: state.revision + 1 }
    return { state: finished, story: { ...story, state: finished } }
  })
}

export function commitLiveResult(expected: PlayState, summary: string, signal: AbortSignal): Promise<PlaySession> {
  return writePlay(expected, async ({ state, story }, db) => {
    if (!story) conflict()
    // Rebuild from the current validated path and any art that became ready
    // during the summary request. No provider-supplied changes enter the result.
    const result = buildSceneResult(story, summary)
    const finished: PlayState = { ...state, phase: 'finished', revision: state.revision + 1 }
    await db.table<SceneResult>('vnResults').add(result)
    return { state: finished, story: { ...story, state: finished }, result }
  }, signal)
}
