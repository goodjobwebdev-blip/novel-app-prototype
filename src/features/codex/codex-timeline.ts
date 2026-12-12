import { orderedBookOutline } from '../../data/outline-order'
import type { ArcEntity, BookEntity, CodexEntryEntity, StructuralEntity } from '../../data/persistence'
import { readVoiceProfile, resolveVoiceProfile, type VoiceProfile } from '../character-voice/voice-profile.ts'
import { proseText } from '../editor/document-projection.ts'
import { entityAvailableInBook } from '../worlds/world-service'

export type CodexCheckpoint = { id: string; label: string; anchorBookId: string; sceneId: string; content: string; voiceProfile?: VoiceProfile; revision: number }
export type TimelineMode = 'cutoff' | 'strict'
export type TimelineSummary = { checkpointId: string; sourceText: string; orderSignature: string; mode: TimelineMode; content: string }
export type StoryCutoff = { bookId: string; sceneId: string; position?: number }
export type TimelineWorld = { books: BookEntity[]; outline: ArcEntity[] }
export function timelineScenes(world: TimelineWorld, bookId: string): StructuralEntity[] {
  return orderedBookOutline(bookId, world.outline).filter(item => item.type === 'scene')
}
export function timelineOrderSignature(world: TimelineWorld) {
  return JSON.stringify(world.books.map(book => [book.id, book.seriesId, book.seriesOrder, book.worldId, [...(book.hiddenWorldEntryIds ?? [])].sort(), timelineScenes(world, book.id).map(scene => scene.id)]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))
}
export function checkpointPlaced(checkpoint: CodexCheckpoint, world: TimelineWorld) { return timelineScenes(world, checkpoint.anchorBookId).some(scene => scene.id === checkpoint.sceneId) }
export function orderedSeriesBooks(members: BookEntity[], seriesId: string): BookEntity[] {
  const books = members.filter(book => book.seriesId === seriesId)
  const orders = books.map(book => book.seriesOrder?.trim() ? Number(book.seriesOrder) : NaN)
  if (orders.some(order => !Number.isFinite(order)) || new Set(orders).size !== orders.length) throw new Error('Set a distinct numeric series order for every book before resolving cross-book checkpoints.')
  return books.sort((a, b) => Number(a.seriesOrder) - Number(b.seriesOrder))
}
export function codexProfileText(entry: CodexEntryEntity, checkpoint?: CodexCheckpoint) {
  return proseText(checkpoint?.content ?? entry.content)
}
export function compareStoryPositions(a: StoryCutoff, b: StoryCutoff, world: TimelineWorld): number {
  const index = (point: StoryCutoff) => timelineScenes(world, point.bookId).findIndex(scene => scene.id === point.sceneId)
  const ai = index(a), bi = index(b)
  if (ai < 0 || bi < 0) throw new Error('The story position is unplaced. Choose an existing scene.')
  if (a.bookId === b.bookId) return ai - bi || (a.position ?? 0) - (b.position ?? 0)
  const ab = world.books.find(book => book.id === a.bookId), bb = world.books.find(book => book.id === b.bookId)
  if (!ab?.seriesId || ab.seriesId !== bb?.seriesId) throw new Error('Cross-book checkpoints must belong to the same series.')
  orderedSeriesBooks(world.books, ab.seriesId)
  return Number(ab.seriesOrder) - Number(bb.seriesOrder)
}
export function checkpointBookAvailable(entry: CodexEntryEntity, bookId: string, requestingBookId: string, world: TimelineWorld): boolean {
  const owner = world.books.find(book => book.id === requestingBookId)
  const anchor = world.books.find(book => book.id === bookId)
  if (!entityAvailableInBook(entry, owner)) return false
  if (bookId === requestingBookId) return true
  if (!owner?.seriesId || anchor?.seriesId !== owner.seriesId) return false
  if (entry.worldId) return entityAvailableInBook(entry, anchor)
  // Keep old snapshot chronology readable without treating Series as an owner.
  return Boolean(entry.seriesSourceId || entry.codexScope === 'series')
}
export function resolveCodexState(entry: CodexEntryEntity, cutoff: StoryCutoff, world: TimelineWorld, mode: TimelineMode = 'cutoff') {
  if (!entityAvailableInBook(entry, world.books.find(book => book.id === cutoff.bookId))) throw new Error('The entry is unavailable in this book.')
  if (!timelineScenes(world, cutoff.bookId).some(scene => scene.id === cutoff.sceneId)) throw new Error('Choose an existing scene for the Codex cutoff.')
  const allowedBook = (bookId: string) => checkpointBookAvailable(entry, bookId, cutoff.bookId, world)
  const eligible = (entry.checkpoints ?? []).filter(point => allowedBook(point.anchorBookId) && checkpointPlaced(point, world) && compareStoryPositions({ bookId: point.anchorBookId, sceneId: point.sceneId }, cutoff, world) <= 0)
  eligible.sort((a, b) => compareStoryPositions({ bookId: a.anchorBookId, sceneId: a.sceneId }, { bookId: b.anchorBookId, sceneId: b.sceneId }, world) || a.id.localeCompare(b.id))
  const checkpoint = eligible.at(-1)
  const checkpointId = checkpoint?.id ?? 'baseline', content = codexProfileText(entry, checkpoint), orderSignature = timelineOrderSignature(world)
  const summary = entry.timelineSummaries?.find(item => item.checkpointId === checkpointId && item.sourceText === content && item.orderSignature === orderSignature && item.mode === mode)
  const voice = readVoiceProfile(resolveVoiceProfile(entry.voiceProfile, eligible), true)
  const voiceProfile = Object.keys(voice).length ? voice : undefined
  return { checkpointId, content, voiceProfile, summary: summary?.content, orderSignature, mode }
}
/** Resolve once, then discard all alternate bodies and cached summaries from the request snapshot. */
export function resolveTimelineEntities(entities: ArcEntity[], cutoff: StoryCutoff, world: TimelineWorld): ArcEntity[] {
  const book = world.books.find(book => book.id === cutoff.bookId)
    return entities.filter(entity => entityAvailableInBook(entity, book)).map(entity => {
    if (entity.type !== 'codexEntry') return entity
    const entry = entity as CodexEntryEntity, state = resolveCodexState(entry, cutoff, world)
    const { voiceProfile: _voice, checkpoints: _checkpoints, timelineSummaries: _summaries, seriesSnapshotSignature: _signature, ...safe } = entry
    return { ...safe, content: state.content, timelineResolved: true, timelineSummary: state.summary }
  })
}
