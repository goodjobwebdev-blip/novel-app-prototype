import { orderedBookOutline } from '../../data/outline-order.ts'
import type { ArcEntity, StructuralEntity } from '../../data/persistence'
import type { DraftMetadata } from '../scene-drafts/drafts'
import { findPlaceholders, replaceOccurrences, validDescription, validReplacement, type PlaceholderOccurrence } from './placeholders.ts'

export type PlaceholderGroup = { scene: StructuralEntity; occurrences: PlaceholderOccurrence[] }
export type PlaceholderPlan = {
  bookId: string
  description: string
  replacement: string
  count: number
  changes: Array<{ sceneId: string; createdAt: number; draftId: string; promotedAt?: number; before: string; after: string }>
}

export function bookPlaceholders(bookId: string, entities: ArcEntity[]): PlaceholderGroup[] {
  const groups: PlaceholderGroup[] = []
  for (const scene of orderedBookOutline(bookId, entities)) {
    if (scene.type !== 'scene' || !scene.content) continue
    const occurrences = findPlaceholders(scene.content)
    if (occurrences.length) groups.push({ scene, occurrences })
  }
  return groups
}

export function filterPlaceholders(groups: PlaceholderGroup[], query: string) {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return groups
  return groups.map(({ scene, occurrences }) => ({
    scene, occurrences: occurrences.filter(item => item.description.toLocaleLowerCase().includes(needle)),
  })).filter(group => group.occurrences.length)
}

export function occurrenceCount(groups: PlaceholderGroup[]) {
  return groups.reduce((count, group) => count + group.occurrences.length, 0)
}

// Match the complete, case-sensitive description. Filtering is deliberately broader.
export function planPlaceholderReplacement(bookId: string, entities: ArcEntity[], description: string, replacement: string): PlaceholderPlan {
  if (!validDescription(description) || !validReplacement(replacement)) throw new Error('Check the placeholder description and replacement.')
  const plan: PlaceholderPlan = { bookId, description: description.trim(), replacement, count: 0, changes: [] }
  for (const { scene, occurrences } of bookPlaceholders(bookId, entities)) {
    const matches = occurrences.filter(item => item.description === plan.description)
    if (!matches.length) continue
    const before = scene.content ?? ''
    // A promoted copy can have exactly the same prose as its predecessor.
    // Bind apply, undo and redo to the main draft seen at confirmation.
    const metadata = scene.sceneDrafts as DraftMetadata | undefined
    const draftId = metadata === undefined ? 'original' : metadata?.main?.id ?? ''
    plan.changes.push({
      sceneId: scene.id, createdAt: scene.createdAt, draftId, promotedAt: metadata?.promotedAt,
      before, after: replaceOccurrences(before, matches, replacement),
    })
    plan.count += matches.length
  }
  return plan
}

/** Use the exact occurrence selected in Outline, never another matching label. */
export function placeholderPassage(source: string, target: PlaceholderOccurrence) {
  const item = findPlaceholders(source).find(candidate => candidate.from === target.from && candidate.raw === target.raw)
  if (!item) return null
  const from = source.slice(0, item.from).replace(/\r\n?/g, '\n').length
  return { from, to: from + item.raw.length, quote: item.raw }
}
