import { orderedBookOutline } from '../../data/outline-order.ts'
import type { ArcEntity, CodexEntryEntity, StructuralEntity } from '../../data/persistence.ts'
import type { TimelineWorld } from '../codex/codex-timeline.ts'
import { BUILTIN_LORE_TYPES } from '../codex/lore-types.ts'
import { proseText } from '../editor/document-projection.ts'
import type { PlayState, SceneResult } from '../interactive-story/types.ts'

// Old recordings only have virtual articles. For new recordings, resolve
// the selected ending's progressions and stills against real Codex IDs.
// The private result retains the replay snapshot, including opted-out items.
type PublishedResult = SceneResult & { savedDiscoveries?: true }

export function publishedResult(result: SceneResult, state: PlayState): PublishedResult {
  if (!state.discoveryChoices) return result
  const saved = new Map(state.discoveryChoices.map(choice => [choice.localId, choice]))
  const discoveries = result.discoveries.flatMap(item => {
    const choice = saved.get(item.localId)
    if (!choice?.entryId || choice.sourceTurnId !== item.sourceTurnId) return []
    return [{ ...item, entryId: choice.entryId }]
  })
  return { ...result, discoveries, savedDiscoveries: true }
}

function discovery(scene: StructuralEntity, result: SceneResult, item: SceneResult['discoveries'][number]): CodexEntryEntity {
  const { entryId, title, description, loreTypeId, sourceTurnId, localId, assetId } = item
  const { bookId, sceneId, draftId } = result
  return {
    id: entryId, type: 'codexEntry', bookId, parentId: bookId, codexStatus: 'draft',
    typeId: loreTypeId, category: BUILTIN_LORE_TYPES.find(type => type.id === loreTypeId)?.name ?? 'Other',
    title: proseText(title).trim(), autoIncludeTriggers: [proseText(title).trim()], content: proseText(description).trim(),
    createdAt: scene.createdAt, updatedAt: scene.updatedAt, timelineResolved: true,
    // A shot points into the gallery. It is not a Codex illustration ID.
    vnDiscovery: { sceneId, draftId, sourceTurnId, localId, ...(assetId && { assetId }) },
  }
}

/** Project eligible main results onto a fresh, visible Codex snapshot. The
 * timeline resolver has already selected the authored body for the cutoff.
 * Its unprojected inputs supply checkpoint positions, never alternate text. */
export function applyContinuity(
  rows: ArcEntity[], cutoff: { bookId: string; sceneId?: string | null }, world: TimelineWorld,
  sources: PublishedResult[], originals: ArcEntity[] = rows,
): ArcEntity[] {
  const { bookId, sceneId } = cutoff
  const book = world.books.find(item => item.id === bookId)
  if (!book || !sources.length) return rows
  const scenes = orderedBookOutline(bookId, world.outline).filter(row => row.type === 'scene')
  const rank = new Map(scenes.map((scene, index) => [scene.id, index]))
  const limit = sceneId == null ? scenes.length : rank.get(sceneId)
  if (!limit) return rows

  // Checkpoints apply at the beginning of a scene. A change at that scene's
  // end still applies, but any earlier consequences have been superseded.
  const baseline = new Map<string, number>()
  for (const row of originals) {
    if (row.type !== 'codexEntry') continue
    for (const point of (row as CodexEntryEntity).checkpoints ?? []) {
      if (point.anchorBookId !== bookId) continue
      const position = rank.get(point.sceneId)
      if (position !== undefined && position <= limit && position > (baseline.get(row.id) ?? -1)) {
        baseline.set(row.id, position)
      }
    }
  }

  const entries = new Set<string>()
  for (const row of rows) {
    if (row.type !== 'codexEntry' || row.hiddenInBook || Number(row.archivedAt) > 0) continue
    if (row.worldId ? row.worldId === book.worldId && row.bookId === book.worldId && !book.hiddenWorldEntryIds?.includes(row.id)
      : row.bookId === bookId) entries.add(row.id)
  }
  const occupied = new Set(rows.map(row => row.id))
  const additions: CodexEntryEntity[] = []
  const changes = new Map<string, string[]>()
  const byScene = new Map(sources.filter(source => source.bookId === bookId).map(source => [source.sceneId, source]))
  for (let index = 0; index < limit; index++) {
    const scene = scenes[index]
    const result = byScene.get(scene.id)
    if (!result) continue
    // Each result has its own local namespace. A later scene refers to a
    // previous discovery by its reserved Book entry ID.
    const local = new Map<string, string>()
    for (const item of result.discoveries) {
      if (result.savedDiscoveries) {
        // Never reconstruct an edited, deleted, hidden or archived article.
        if (entries.has(item.entryId)) local.set(item.localId, item.entryId)
        continue
      }
      if (occupied.has(item.entryId)) continue
      occupied.add(item.entryId)
      entries.add(item.entryId)
      local.set(item.localId, item.entryId)
      additions.push(discovery(scene, result, item))
    }
    for (const { target, change } of result.progressions) {
      const id = target.kind === 'codex' ? target.entryId : local.get(target.localId)
      if (!id || !entries.has(id) || index < (baseline.get(id) ?? -1)) continue
      const text = proseText(change).trim()
      if (!text) continue
      const group = changes.get(id)
      if (group) group.push(text)
      else changes.set(id, [text])
    }
  }
  if (!changes.size && !additions.length) return rows
  return [...rows, ...additions].map(row => {
    if (row.type === 'summary' && changes.has(String(row.sourceEntityId))) return { ...row, content: '' }
    const updates = changes.get(row.id)
    if (row.type !== 'codexEntry' || !updates) return row
    return {
      ...row, content: [row.content, ...updates].filter(Boolean).join('\n\n'),
      vnProgressed: true, timelineResolved: true, timelineSummary: undefined, timelineSummaries: undefined,
    }
  })
}
