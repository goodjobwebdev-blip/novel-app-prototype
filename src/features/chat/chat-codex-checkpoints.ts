import { sceneDisplayTitle } from '../../data/outline-order'
import { database, isCodexEntryArchived, type CodexEntryEntity } from '../../data/persistence'
import type { PreparedContextValues } from '../../shared/context/context-service'
import { textFingerprint } from '../../shared/text-fingerprint'
import { compareStoryPositions, resolveCodexState, timelineScenes } from '../codex/codex-timeline'
import { readTimelineWorld, saveCodexCheckpoints } from '../codex/codex-timeline-service'
import { protectedRanges, proseText } from '../editor/document-projection'
import { entityAvailableInBook } from '../worlds/world-service'
import { validateCheckpointText, type CheckpointOperation } from './chat-management-schema'

export type CheckpointContext = Partial<Pick<PreparedContextValues, 'currentSceneId' | 'temporalCodex' | 'temporalOrderFingerprint'>>

async function checkpointTarget(db: Awaited<ReturnType<typeof database>>, bookId: string, entryId: string, sceneId: string, cutoffSceneId?: string) {
  const entry = await db.table('entities').get(entryId) as CodexEntryEntity | undefined
  const world = await readTimelineWorld(bookId)
  if (entry?.type !== 'codexEntry' || !entityAvailableInBook(entry, world.books.find(book => book.id === bookId)) || isCodexEntryArchived(entry)) {
    throw new Error('The Codex entry is unavailable or archived in this Book.')
  }
  const scene = timelineScenes(world, bookId).find(scene => scene.id === sceneId)
  if (!scene) throw new Error('Choose an existing scene in this Book.')
  const anchor = { bookId, sceneId }
  if (cutoffSceneId !== undefined && compareStoryPositions(anchor, { bookId, sceneId: cutoffSceneId }, world) > 0) {
    throw new Error('That scene is beyond the captured lore cutoff.')
  }
  const state = resolveCodexState(entry, anchor, world)
  const point = entry.checkpoints?.find(point => point.sceneId === sceneId && point.anchorBookId === bookId)
  const before: CheckpointOperation['before'] = {
    worldId: entry.worldId,
    entryTitle: entry.title,
    sceneTitle: sceneDisplayTitle(scene),
    sourceId: state.checkpointId,
    checkpointId: point?.id ?? null,
    label: proseText(point?.label ?? ''),
    content: state.content,
    revision: point?.revision,
  }
  const protectedPoint = Boolean(point && (protectedRanges(point.content).length || protectedRanges(point.label).length))
  return { entry, before, orderSignature: state.orderSignature, protectedPoint }
}

export async function readChatCheckpoint(bookId: string, args: Record<string, unknown>, context: CheckpointContext) {
  const sceneId = args.scene_id === undefined ? context.currentSceneId : args.scene_id
  if (typeof sceneId !== 'string' || !sceneId) throw new Error('Choose a scene or provide the scene_id of a scene in this Book.')
  const entryId = typeof args.entity_id === 'string' ? args.entity_id : ''
  const limited = context.temporalCodex !== undefined || context.temporalOrderFingerprint !== undefined
  const captured = context.temporalCodex?.find(entry => entry.id === entryId)
  if (limited && (!captured || !context.currentSceneId)) throw new Error('This entry or scene is unavailable at the captured lore cutoff.')
  const cutoffSceneId = limited ? context.currentSceneId : undefined
  const db = await database()
  const target = await db.transaction('r', db.table('entities'), async () => checkpointTarget(db, bookId, entryId, sceneId, cutoffSceneId))
  if (limited && (captured?.updatedAt !== target.entry.updatedAt || context.temporalOrderFingerprint !== await textFingerprint(target.orderSignature))) {
    throw new Error('The captured lore or story order changed. Start a new request before reading this checkpoint.')
  }
  const { before } = target
  const expectedState = await textFingerprint(JSON.stringify([bookId, entryId, sceneId, before, target.protectedPoint]))
  const view = {
    ok: true, entityId: entryId, title: before.entryTitle, scope: before.worldId ? 'World' : 'Book-only',
    sceneId, sceneTitle: before.sceneTitle, checkpointId: before.checkpointId,
    label: before.label, content: before.content, expected_state: expectedState,
  }
  return { ...target, sceneId, cutoffSceneId, view }
}

export function proposeCheckpoint(target: Awaited<ReturnType<typeof readChatCheckpoint>>, args: Record<string, unknown>): CheckpointOperation {
  if (args.expected_state !== target.view.expected_state) throw new Error('The checkpoint state changed or was not read. Read it again before proposing a change.')
  if (target.protectedPoint) throw new Error('This checkpoint contains private or media blocks. Edit its full state in the Codex timeline.')
  return { kind: 'checkpoint', sceneId: target.sceneId, cutoffSceneId: target.cutoffSceneId, before: target.before, ...validateCheckpointText(args.label, args.content) }
}

/** Called inside the approving message's write transaction. Rebuild from the live list to preserve other checkpoints. */
export async function applyChatCheckpoint(bookId: string, entryId: string, operation: CheckpointOperation) {
  const db = await database()
  const { entry, before, protectedPoint } = await checkpointTarget(db, bookId, entryId, operation.sceneId, operation.cutoffSceneId)
  if (protectedPoint || JSON.stringify(operation.before) !== JSON.stringify(before)) {
    throw new Error('The checkpoint or its effective state changed. Read it again before approving.')
  }
  const text = validateCheckpointText(operation.label, operation.content)
  const points = entry.checkpoints ?? []
  const next = before.checkpointId
    ? points.map(point => point.id === before.checkpointId ? { ...point, ...text } : point)
    : [...points, { id: `checkpoint-${crypto.randomUUID()}`, anchorBookId: bookId, sceneId: operation.sceneId, revision: 0, ...text }]
  await saveCodexCheckpoints(bookId, entryId, points, next)
}
