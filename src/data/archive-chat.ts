import { isTextProvider } from '../features/settings/provider-profiles.ts'
import type { ArcEntity } from './persistence'

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('This archive has invalid Chat links. Nothing was imported.')
}

// Missing ID references normally become empty strings on copy. For a parked
// turn that would silently move private branch history into the active prompt.
export function validateArchiveChats(byId: Map<string, ArcEntity>, owner: ArcEntity) {
  const sets = new Set<string>()
  const selected = new Map<string, string | undefined>()
  for (const row of byId.values()) {
    const parent = row.parentId && byId.get(row.parentId)
    if (parent && (parent.type === 'chat' || parent.type === 'chatMessage')) valid(row.type === 'chatMessage')
    if (row.type !== 'chat' && row.type !== 'chatMessage') continue
    valid(row.bookId === owner.id && row.worldId === (owner.type === 'world' ? owner.id : undefined))
    if (row.type === 'chat') {
      valid(row.provider === undefined || isTextProvider(row.provider))
      valid(row.parentId === owner.id || (owner.type === 'book' && row.parentId === undefined))
      continue
    }
    valid(parent && parent.type === 'chat' && parent.bookId === row.bookId && parent.worldId === row.worldId)
    if (row.discussion !== undefined) {
      // The scene may have been deleted, but the saved quote must still render.
      const quote = row.discussion as Record<string, unknown> | null
      valid(owner.type === 'book' && quote?.bookId === owner.id && typeof quote.sceneId === 'string' &&
        (quote.draftId === undefined || (typeof quote.draftId === 'string' && quote.draftId.trim())) &&
        typeof quote.text === 'string' && Number.isSafeInteger(quote.wordCount) && Number(quote.wordCount) >= 0)
    }
    const { parkedUnder, versionSetId } = row
    if (parkedUnder !== undefined) {
      valid(typeof parkedUnder === 'string' && parkedUnder)
      const head = byId.get(parkedUnder)
      valid(head?.type === 'chatMessage' && head.parentId === row.parentId && head.parkedUnder === head.id &&
        head.role === 'assistant' && typeof head.versionSetId === 'string')
      if (row !== head) valid(typeof row.order === 'number' && typeof head.order === 'number' && row.order > head.order)
    }
    if (versionSetId === undefined) continue
    valid(typeof versionSetId === 'string' && versionSetId && row.role === 'assistant')
    const first = byId.get(versionSetId)
    valid(first?.type === 'chatMessage' && first.parentId === row.parentId && first.versionSetId === versionSetId)
    sets.add(versionSetId)
    if (parkedUnder !== row.id) {
      valid(!selected.has(versionSetId))
      selected.set(versionSetId, typeof parkedUnder === 'string' ? parkedUnder : undefined)
    }
  }

  // Every set has one selected sibling. It can sit inside another parked
  // branch, but following those outer branches must lead to the active chat.
  // Memoize resolved chains so deeply nested imports stay linear.
  const resolved = new Set<string>()
  for (const setId of sets) {
    const path = new Set<string>()
    let cursor = setId
    while (!resolved.has(cursor)) {
      valid(!path.has(cursor) && selected.has(cursor))
      path.add(cursor)
      const outer = selected.get(cursor)
      if (!outer) break
      const parentSet = byId.get(outer)?.versionSetId
      valid(typeof parentSet === 'string')
      cursor = parentSet
    }
    for (const id of path) resolved.add(id)
  }
}
