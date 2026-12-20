import Dexie from 'dexie'
import { isPlannerCharacter } from '../features/book-plan/plan-character.ts'
import { BUILTIN_LORE_TYPES } from '../features/codex/lore-types.ts'
import { proseText } from '../features/editor/document-projection.ts'
import {
  acceptTurn, deleteFrom, replay, revealNext,
  type ContextFrame, type DeletionPreview, type DiscoveryChoice, type DraftKey, type PlayState, type SceneResult,
  type ShotBinding, type Story, type TurnCandidate, type TurnRecord, type TurnRequest,
} from '../features/interactive-story/index.ts'
import { discoveryChoices } from '../features/interactive-story/discoveries.ts'
import { buildSceneResult } from '../features/interactive-story/result.ts'
import { validateStory } from '../features/interactive-story/validation.ts'
import type { MemoryFrame } from '../features/visual-novel/live/memory.ts'
import { readBookContinuity, reviewedEnding } from '../features/scene-drafts/continuity.ts'
import { applyContinuity } from '../features/scene-drafts/continuity-lore.ts'
import {
  checkState, conflict, draftIndex, identity, loadPlay, type Opening, type PlaySession,
} from './visual-novel-read.ts'
import { entityAvailableInBook } from '../features/worlds/world-service.ts'
import { database, type BookEntity, type CodexEntryEntity } from './persistence.ts'
import { clearShotJobs, playCleanupTables, playTables } from './visual-novel-tables.ts'

export { readPlay, type PlaySession } from './visual-novel-read.ts'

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
    const { session, book } = await loadPlay(db, expected)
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
  signal?: AbortSignal,
  { frame, illustrationFrequency, illustrationMode }: { frame?: MemoryFrame } & Pick<TurnRecord, 'illustrationFrequency' | 'illustrationMode'> = {},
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
    const next = acceptTurn(story, request, id, candidate, illustrationFrequency, illustrationMode)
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

export async function advancePlay(expected: PlayState): Promise<PlaySession> {
  const saved = await writePlay(expected, async ({ story }) => {
    if (!story) conflict()
    const next = revealNext(story)
    return { state: next.state, story: next }
  })
  // Cursor-only writes deliberately leave the Book revision untouched.
  // Schedule the same idle upload as an edit only after the save succeeds.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('arc-reading-position-changed', { detail: { bookId: saved.state.bookId } }))
  }
  return saved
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

type Discovery = Omit<SceneResult['discoveries'][number], 'entryId' | 'assetId'>

// Keep ordinary draft articles independent of the scene and its private
// gallery. The caller saves the receipts in the same transaction.
async function saveDiscoveries(db: Dexie, state: PlayState, items: Discovery[]) {
  const { bookId } = state
  const choices = discoveryChoices(state)
  const entries: CodexEntryEntity[] = []
  const now = Date.now()
  for (const item of items) {
    const { sourceTurnId, localId } = item
    const choice = choices.get(localId)
    if (choice?.entryId) continue
    const type = BUILTIN_LORE_TYPES.find(type => type.id === item.loreTypeId)
    const title = proseText(item.title).trim()
    if (!type || !title) throw new Error('Review the discovery name and type before saving it to the Codex.')
    const description = proseText(item.description).trim()
    const appearance = proseText(item.appearance ?? '').trim()
    const content = appearance && appearance !== description
      ? [description, '## Appearance', appearance].join('\n\n') : description
    const id = 'codex-' + crypto.randomUUID()
    entries.push({
      id, type: 'codexEntry', bookId, parentId: bookId, codexStatus: 'draft',
      title, content, typeId: type.id, category: type.name, autoIncludeTriggers: [],
      preferSummaryForContext: false, sourceRevision: now, createdAt: now, updatedAt: now,
    })
    choices.set(localId, { ...choice, sourceTurnId, localId, entryId: id })
  }
  if (entries.length) await db.table<CodexEntryEntity>('entities').bulkAdd(entries)
  return [...choices.values()]
}

export function updateDiscovery(expected: PlayState, change: DiscoveryChoice, saveNow = false): Promise<PlaySession> {
  return writePlay(expected, async ({ story, state }, db) => {
    if (!story || state.phase !== 'playing' || !story.opening.inputRevision.startsWith('live-1:')) {
      throw new Error('Discoveries can only be edited while playing a live scene.')
    }
    const { sourceTurnId, localId, title, description, appearance, saveOnFinish } = change
    const choices = discoveryChoices(state)
    const previous = choices.get(localId)
    if (previous?.entryId) throw new Error('This discovery has already been saved. Edit it in the Codex.')
    choices.set(localId, {
      ...previous, sourceTurnId, localId,
      ...(title !== undefined && { title: title.trim() }),
      ...(description !== undefined && { description: description.trim() }),
      ...(appearance !== undefined && { appearance: appearance.trim() }),
      ...(saveOnFinish !== undefined && { saveOnFinish }),
    })
    const next = { ...state, revision: state.revision + 1, discoveryChoices: [...choices.values()] }
    // Validate the new values and their place in the revealed prefix before
    // storing either the play state or any article.
    const edited = { ...story, state: next }
    const item = replay(edited).discoveries.find(row => row.localId === localId && row.sourceTurnId === sourceTurnId)
    if (!item) conflict()
    if (saveNow) next.discoveryChoices = await saveDiscoveries(db, next, [item])
    return { state: next, story: edited }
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
    const choices = discoveryChoices(state)
    const selected = result.discoveries.filter(item => choices.get(item.localId)?.saveOnFinish !== false)
    const finished: PlayState = {
      ...state, phase: 'finished', revision: state.revision + 1,
      discoveryChoices: await saveDiscoveries(db, state, selected),
    }
    await db.table<SceneResult>('vnResults').add(result)
    return { state: finished, story: { ...story, state: finished }, result }
  }, signal)
}

/** Keep the original story, discovery receipts and gallery intact. Only the
 * reviewed result can change, and it remains on the same finished head. */
export function keepEnding(
  expected: PlayState, noticeId: string, replacement?: { summary: string; signal: AbortSignal },
): Promise<PlaySession> {
  return writePlay(expected, async (play, db) => {
    const { story, result, revision } = await reviewedEnding(play, noticeId)
    const summary = replacement ? replacement.summary.trim() : result.summary
    if (!summary.trim()) throw new Error('The scene summary cannot be empty.')
    const reviewed = { ...result, summary, reviewedRevision: revision }
    const state = { ...play.state, revision: play.state.revision + 1 }
    await db.table<SceneResult>('vnResults').put(reviewed)
    return { state, story: { ...story, state }, result: reviewed }
  }, replacement?.signal)
}
