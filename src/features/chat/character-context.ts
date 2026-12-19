import { isCodexEntryArchived, type ArcEntity, type CodexEntryEntity, type GenerationContextProfile, type SummaryEntity } from '../../data/persistence'
import { proseEntities } from '../editor/document-projection'
import { isPlayableMain } from '../scene-drafts/scene-format'
import type { SceneResult } from '../interactive-story/types'
import { applyContinuity } from '../scene-drafts/continuity-lore'
import { chatEntityText } from './chat-search'
import { structuralSelectionIds } from '../../shared/context/context-source-selection'
import { entityAvailableInBook } from '../worlds/world-service'
import { codexContextRepresentation } from '../writing/summary-service'
import { resolveCodexState, timelineScenes, type StoryCutoff, type TimelineWorld } from '../codex/codex-timeline'

export type CharacterAdditionalSource = { entityId: string; title: string; kind: 'scene' | 'codex' | 'note' | 'summary'; content: string }

/** Explicit author selections may supplement the automatic story-position context. */
export function characterAdditionalSources(entities: ArcEntity[], profile: GenerationContextProfile, cutoff: StoryCutoff, world: TimelineWorld, results: SceneResult[] = []): CharacterAdditionalSource[] {
  const book = world.books.find(book => book.id === cutoff.bookId)
  // Selected scene bodies come from the projected timeline below. Keep literal
  // responses out of the editor's private-block detection for notes and summaries.
  const raw = proseEntities(entities.filter(entity => entityAvailableInBook(entity, book))
    .map(entity => isPlayableMain(entity) ? { ...entity, content: '' } : entity))
  const visible = raw.map(row => {
    if (row.type !== 'codexEntry' || !profile.loreAtCurrentScene || !profile.codexEntryIds.includes(row.id) || isCodexEntryArchived(row)) return row
    const state = resolveCodexState(row as CodexEntryEntity, cutoff, world, 'strict')
    return { ...row, content: state.content, timelineResolved: true, timelineSummary: state.summary }
  })
  const available = applyContinuity(visible, cutoff, world, results, raw)
  const scenes = timelineScenes(world, cutoff.bookId)
  const selected = structuralSelectionIds(available, profile.structuralIds)
  const result: CharacterAdditionalSource[] = []
  const add = (entity: ArcEntity, kind: CharacterAdditionalSource['kind'], content = String(entity.content ?? '')) => {
    if (content.trim()) result.push({ entityId: entity.id, title: entity.title || 'Untitled', kind, content })
  }
  for (const scene of scenes) if (selected.has(scene.id)) add(scene, 'scene', chatEntityText(scene))
  for (const entity of available) {
    if (entity.type === 'note' && profile.noteIds.includes(entity.id)) add(entity, 'note')
    if (entity.type === 'codexEntry' && !isCodexEntryArchived(entity) && profile.codexEntryIds.includes(entity.id)) {
      add(entity, 'codex', codexContextRepresentation(entity as CodexEntryEntity, available).content)
    }
    if (entity.type !== 'summary' || profile.summaryRange === 'none') continue
    const source = available.find(item => item.id === (entity as SummaryEntity).sourceEntityId && ['act', 'chapter', 'scene'].includes(item.type))
    if (!source) continue
    const descendants = structuralSelectionIds(available, [source.id])
    const indices = scenes.flatMap((scene, index) => descendants.has(scene.id) ? [index] : [])
    const anchor = scenes.findIndex(scene => scene.id === cutoff.sceneId)
    if (profile.summaryRange === 'all' || indices.length && (profile.summaryRange === 'before' ? Math.max(...indices) < anchor : Math.min(...indices) > anchor)) add(entity, 'summary')
  }
  return result
}
