import { forTextRole } from '../settings/provider-profiles.ts'
import { novelAiOutputTokens } from '../../shared/ai/novelai.ts'
import { database, getEntity, getBookAiSettings, isCodexEntryArchived, type ArcEntity, type BookEntity, type CodexEntryEntity } from '../../data/persistence'
import { entityAvailableInBook } from '../worlds/world-service'
import { checkpointBookAvailable, checkpointPlaced, resolveCodexState, timelineOrderSignature, visibleTimelineOutline, type CodexCheckpoint, type StoryCutoff, type TimelineMode, type TimelineWorld } from './codex-timeline'
import { proseText } from '../editor/document-projection.ts'
import { textProviderSupportsGeneration, loadAiSettings } from '../../shared/ai/ai-settings'
import { streamTextProviderCompletion } from '../../shared/ai/text-provider'

export async function readTimelineWorld(bookId: string, entry?: CodexEntryEntity): Promise<TimelineWorld> {
  const db = await database()
  const entities = db.table('entities')
  return db.transaction('r', entities, async () => {
    const all = await entities.where('type').equals('book').toArray() as BookEntity[]
    const book = all.find(e => e.id === bookId)
    if (!book) throw new Error('This book no longer exists.')
    const books = all.filter(e => e.id === bookId || Boolean(book.seriesId && e.seriesId === book.seriesId))
    // Keep every series order for ambiguity checks, but the article editor
    // needs scenes only from books where the entry can have an anchor.
    const sources = entry ? books.filter(b => checkpointBookAvailable(entry, b.id, bookId, { books, outline: [] })) : books
    const rows = await entities.where('bookId').anyOf(sources.map(b => b.id))
      .filter((e: ArcEntity) => !e.worldId && (['act', 'chapter', 'scene'].includes(e.type)
        || (e.type === 'settings' && e.settingsType === 'context-book' && e.bookId !== bookId))).toArray() as ArcEntity[]
    // The active book uses the caller's explicit scene. Other volumes must
    // respect their own protected position before resolving body or voice.
    const byBook = new Map<string, ArcEntity[]>()
    for (const row of rows) {
      if (!row.bookId) continue
      const group = byBook.get(row.bookId)
      if (group) group.push(row)
      else byBook.set(row.bookId, [row])
    }
    const outline = sources.flatMap(source => {
      const group = byBook.get(source.id) ?? []
      return source.id === bookId ? group : visibleTimelineOutline(source.id, group).outline
    })
    return { books, outline }
  })
}
function notify(bookId: string, entityId: string) { if (typeof window !== 'undefined') { window.dispatchEvent(new CustomEvent('arc-entity-changed', { detail: { bookId, entityId } })); window.dispatchEvent(new Event('arc-worlds-changed')) } }
export async function saveCodexCheckpoints(bookId: string, entryId: string, before: CodexCheckpoint[], checkpoints: CodexCheckpoint[]) {
  const db = await database()
  const result = await db.transaction('rw', db.table('entities'), async () => {
    const world = await readTimelineWorld(bookId)
    const book = await db.table('entities').get(bookId) as BookEntity | undefined
    const entry = await db.table('entities').get(entryId) as CodexEntryEntity | undefined
    if (entry?.type !== 'codexEntry' || !entityAvailableInBook(entry, book) || isCodexEntryArchived(entry)) throw new Error('This entry is unavailable or archived in this book.')
    if (JSON.stringify(entry.checkpoints ?? []) !== JSON.stringify(before)) throw new Error('These checkpoints changed. Reopen the timeline before saving.')
    if (checkpoints.length > 500 || new Set(checkpoints.map(p => p.id)).size !== checkpoints.length) throw new Error('Checkpoint IDs must be distinct (maximum 500 checkpoints).')
    const anchors = new Set<string>()
    for (const point of checkpoints) {
      if (!point.id || !point.label.trim() || typeof point.content !== 'string' || !Number.isFinite(point.revision)) throw new Error('Each checkpoint needs a label and a body.')
      const old = before.find(p => p.id === point.id)
      const anchorChanged = !old || old.anchorBookId !== point.anchorBookId || old.sceneId !== point.sceneId
      if (anchorChanged) {
        const scene = await db.table('entities').get(point.sceneId)
        if (scene?.type !== 'scene' || scene.bookId !== point.anchorBookId || !checkpointPlaced(point, world) || !checkpointBookAvailable(entry, point.anchorBookId, bookId, world) || (point.anchorBookId !== bookId && !entry.worldId)) throw new Error('Choose an existing scene in this book or a visible connected World book in the same series.')
      }
      const anchor = point.anchorBookId + ':' + point.sceneId
      if (anchors.has(anchor)) throw new Error('Use one checkpoint per scene; edit the existing checkpoint for that position.')
      anchors.add(anchor)
    }
    const revision = Math.max(Date.now(), entry.updatedAt + 1, (entry.sourceRevision ?? 0) + 1)
    const next = { ...entry, checkpoints: checkpoints.map(point => ({ ...point, label: point.label.trim(), revision: before.some(old => JSON.stringify(old) === JSON.stringify(point)) ? point.revision : revision })), updatedAt: revision, sourceRevision: revision }
    await db.table('entities').put(next); return next
  }); notify(bookId, entryId); return result
}
export async function generateTimelineSummary(bookId: string, entryId: string, checkpointId: string, mode: TimelineMode, signal: AbortSignal) {
  const entry = await getEntity<CodexEntryEntity>(entryId), world = await readTimelineWorld(bookId)
  if (entry?.type !== 'codexEntry' || !entityAvailableInBook(entry, world.books.find(b => b.id === bookId)) || isCodexEntryArchived(entry)) throw new Error('This entry is unavailable.')
  const checkpoint = entry.checkpoints?.find(point => point.id === checkpointId)
  if (checkpointId !== 'baseline' && !checkpoint) throw new Error('This checkpoint no longer exists.')
  const sourceText = proseText(checkpoint?.content ?? entry.content), orderSignature = timelineOrderSignature(world)
  const settings = forTextRole(await getBookAiSettings(bookId, loadAiSettings().favorites), 'support')
  if (!settings.supportModel || !textProviderSupportsGeneration(settings.provider) || (settings.provider !== 'fake' && !settings.apiKey.trim())) throw new Error('Configure a supported provider and Support model before summarizing.')
  let content = ''
  await streamTextProviderCompletion({ provider: settings.provider, task: 'summary', maxTokens: novelAiOutputTokens(settings), thinkingEffort: settings.supportThinkingEffort, apiKey: settings.apiKey, baseUrl: settings.baseUrl, model: settings.supportModel, systemPrompt: 'Summarize only the supplied story state. Preserve established facts and uncertainty. Do not infer future events or add outside knowledge. Return only the summary.', userMessage: sourceText }, chunk => { content += chunk }, signal)
  signal.throwIfAborted()
  if (!content.trim()) throw new Error('The model returned no summary.')
  if (timelineOrderSignature(await readTimelineWorld(bookId)) !== orderSignature) throw new Error('Story order changed during generation. The summary was not saved.')
  const db = await database()
  await db.transaction('rw', db.table('entities'), async () => {
    const latest = await db.table('entities').get(entryId) as CodexEntryEntity | undefined
    const latestWorld = await readTimelineWorld(bookId)
    if (!entityAvailableInBook(latest, latestWorld.books.find(book => book.id === bookId))) throw new Error('This entry is no longer available in this book. The summary was not saved.')
    if (timelineOrderSignature(latestWorld) !== orderSignature) throw new Error('Story order changed during generation. The summary was not saved.')
    const body = checkpointId === 'baseline' ? latest?.content : latest?.checkpoints?.find(p => p.id === checkpointId)?.content
    if (!latest || body === undefined || proseText(body) !== sourceText || isCodexEntryArchived(latest)) throw new Error('The source changed during generation. The summary was not saved.')
    await db.table('entities').update(entryId, { timelineSummaries: [...(latest.timelineSummaries ?? []).filter(s => s.checkpointId !== checkpointId || s.mode !== mode).slice(-31), { checkpointId, mode, sourceText, orderSignature, content }] })
  }); notify(bookId, entryId)
}
export async function resolveEntryAt(entryId: string, cutoff: StoryCutoff, mode: TimelineMode = 'cutoff') {
  const entry = await getEntity<CodexEntryEntity>(entryId), world = await readTimelineWorld(cutoff.bookId)
  if (entry?.type !== 'codexEntry' || !entityAvailableInBook(entry, world.books.find(book => book.id === cutoff.bookId)) || isCodexEntryArchived(entry)) throw new Error('The entry is unavailable in this book.')
  return resolveCodexState(entry, cutoff, world, mode)
}
