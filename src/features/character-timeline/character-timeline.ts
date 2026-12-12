import { orderedBookOutline, sceneDisplayTitle } from '../../data/outline-order'
import {
  database, getEntity, listBooks, type ArcEntity, type BookContextSettingsEntity,
  type BookEntity, type CodexEntryEntity, type StructuralEntity,
} from '../../data/persistence'
import { buildBookPlan, type PlanCharacter } from '../book-plan/book-plan'
import { isPlannerCharacter } from '../book-plan/plan-character'
import { checkpointBookAvailable, codexProfileText, orderedSeriesBooks } from '../codex/codex-timeline'
import { proseText } from '../editor/document-projection'
import { entityAvailableInBook } from '../worlds/world-service'
import { readEventNote } from './event-note-data'

export type TimelineRequest = {
  bookId: string
  entryId: string
  currentSceneId?: string
  asOf?: boolean
}

export type CharacterEvent = {
  key: string
  kind: 'appearance' | 'checkpoint'
  bookId: string
  bookTitle: string
  chapterLabel: string
  sceneNumber: number
  sceneId: string
  sceneTitle: string
  sceneCreatedAt: number
  current: boolean
  future: boolean
  preview: string
  gap: number
  chapterGap?: number
  note: string
  source?: PlanCharacter['source']
  checkpointId?: string
  label?: string
  comparison?: { before: string; after: string; previousLabel?: string }
}

export type CharacterTimelineData = {
  title: string
  appearances: number
  checkpoints: number
  events: CharacterEvent[]
  limited: boolean
  warning?: string
}

// Clip the outline before matching, counting gaps or exposing any event data.
// A second tab may have moved the saved position while this editor stayed open.
function visibleOutline(bookId: string, rows: ArcEntity[], request?: TimelineRequest) {
  const settings = rows.find((row): row is BookContextSettingsEntity =>
    row.type === 'settings' && row.settingsType === 'context-book')?.value
  const protectedBook = settings?.profiles?.codex?.loreAtCurrentScene === true
  const limited = protectedBook || Boolean(request?.asOf)
  const current = request?.currentSceneId || settings?.lastOpenedSceneId
  const outline = orderedBookOutline(bookId, rows)
  const index = (id?: string) => outline.findIndex(row => row.type === 'scene' && row.id === id)
  const active = index(current)
  if (!limited) return { outline, active, limited, missing: false }
  const boundary = protectedBook && settings.lastOpenedSceneId
    ? Math.min(active, index(settings.lastOpenedSceneId)) : active
  return { outline: outline.slice(0, boundary + 1), active, limited, missing: boundary < 0 }
}

export async function readCharacterTimeline(request: TimelineRequest): Promise<CharacterTimelineData> {
  const db = await database()
  const entities = db.table('entities')
  // Keep ownership, settings, profile snapshots and the manuscript in one read.
  return db.transaction('r', entities, async () => {
    const { bookId, entryId } = request
    const owner = await getEntity<BookEntity>(bookId)
    const entry = await getEntity<CodexEntryEntity>(entryId)
    if (owner?.type !== 'book' || entry?.type !== 'codexEntry' || !isPlannerCharacter(entry)
      || !entityAvailableInBook(entry, owner) || (entry.worldId && (await getEntity(entry.worldId))?.type !== 'world')) {
      throw new Error('This character is no longer available in this book.')
    }
    const result: CharacterTimelineData = { title: entry.title, events: [], appearances: 0, checkpoints: 0, limited: false }
    const readRows = (id: string): Promise<ArcEntity[]> => entities.where('bookId').equals(id)
      .filter((row: ArcEntity) => !row.worldId && (['act', 'chapter', 'scene', 'codexEntry'].includes(row.type)
        || (row.type === 'settings' && row.settingsType === 'context-book'))).toArray()
    const ownRows = await readRows(bookId)
    const position = visibleOutline(bookId, ownRows, request)
    result.limited = position.limited
    if (position.missing) {
      result.warning = 'Open a scene to set the current story position.'
      return result
    }

    let books = [owner]
    if (entry.worldId && owner.seriesId) {
      const library = await listBooks()
      try {
        const series = orderedSeriesBooks(library, owner.seriesId)
        const inRange = position.limited ? series.slice(0, series.findIndex(book => book.id === bookId) + 1) : series
        books = inRange.filter(book => checkpointBookAvailable(entry, book.id, bookId, { books: series, outline: [] }))
      } catch {
        result.warning = 'Showing this book only. Give each book a distinct numeric series order to see the series.'
      }
    }

    // Book-local trigger reservations can suppress a World character. Pass
    // all visible lore to Book Plan, even when only one character is wanted.
    const shared: CodexEntryEntity[] = entry.worldId
      ? await entities.where('bookId').equals(entry.worldId).filter((row: ArcEntity) => row.type === 'codexEntry').toArray()
      : []
    let previous: { text: string; label?: string } = { text: codexProfileText(entry) }
    let previousAppearance: { ordinal: number; chapter: number; book: string } | undefined
    let ordinal = 0
    for (const book of books) {
      const local = book.id === bookId
      const rows = local ? ownRows : await readRows(book.id)
      const visible = local ? position : visibleOutline(book.id, rows)
      if (visible.missing) continue
      const entries = rows.filter((row): row is CodexEntryEntity => row.type === 'codexEntry')
        .concat(shared.filter(row => entityAvailableInBook(row, book)))
      const plan = buildBookPlan(book.id, visible.outline, entries, entryId)
      const anchors = new Map((entry.checkpoints ?? []).filter(point => point.anchorBookId === book.id)
        .map(point => [point.sceneId, point]))
      const activeId = local ? visible.outline[visible.active]?.id : undefined
      let future = !local && Number(book.seriesOrder) > Number(owner.seriesOrder)
      for (const chapter of plan) {
        for (const [index, row] of chapter.scenes.entries()) {
          const { scene } = row
          const current = scene.id === activeId
          const appearance = row.characters.find(link => link.entry.id === entryId)
          const checkpoint = anchors.get(scene.id)
          if (appearance || checkpoint) {
            const base = {
              bookId: book.id, bookTitle: book.title, chapterLabel: row.chapterLabel, sceneNumber: index + 1,
              sceneId: scene.id, sceneCreatedAt: scene.createdAt, sceneTitle: sceneDisplayTitle(scene),
              current, future, preview: proseText(scene.content ?? '') || scene.planDescription || '',
            }
            if (appearance) {
              result.events.push({
                ...base, key: JSON.stringify([book.id, scene.id, scene.createdAt]), kind: 'appearance', source: appearance.source,
                note: readEventNote(scene, entryId), gap: previousAppearance ? ordinal - previousAppearance.ordinal - 1 : 0,
                // Empty planned chapters can separate two consecutive scenes.
                chapterGap: previousAppearance?.book === book.id ? Math.max(0, chapter.chapterNumber - previousAppearance.chapter - 1) : 0,
              })
              previousAppearance = { ordinal, chapter: chapter.chapterNumber, book: book.id }
              result.appearances++
            }
            if (checkpoint) {
              const label = proseText(checkpoint.label)
              const after = codexProfileText(entry, checkpoint)
              result.events.push({
                ...base, key: JSON.stringify([book.id, scene.id, scene.createdAt, checkpoint.id]), kind: 'checkpoint',
                label, checkpointId: checkpoint.id, gap: 0, note: readEventNote(scene, entryId, checkpoint.id),
                comparison: { before: previous.text, after, previousLabel: previous.label },
              })
              previous = { text: after, label }
              result.checkpoints++
            }
          }
          if (current) future = true
          ordinal++
        }
      }
    }
    return result
  })
}

export function matchesTimelineScene(scene: StructuralEntity | undefined, target: CharacterEvent) {
  return scene?.type === 'scene' && scene.bookId === target.bookId && scene.id === target.sceneId
    && !scene.hiddenInBook && !scene.worldId && scene.createdAt === target.sceneCreatedAt
}
