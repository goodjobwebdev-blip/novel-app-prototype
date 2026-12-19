import type { CodexEntryEntity } from '../../data/persistence.ts'
import { automaticCodexCandidates } from '../codex/codex-trigger-service.ts'
import { proseText } from '../editor/document-projection.ts'
import type { ContextFrame, SceneResult } from '../interactive-story/types.ts'

// The digest covers scene identities, selected heads and content. Scene-local
// draft IDs survive Book copies. Use them only as a hint for reconstructing
// a private branch on import, never as evidence that it is current.
export function encodeRevision(digest: string, drafts: string[]) {
  return 'v2:' + JSON.stringify([digest, drafts])
}

export function revisionDrafts(revision: string): string[] | undefined {
  if (!revision.startsWith('v2:')) return
  try {
    const data = JSON.parse(revision.slice(3))
    if (Array.isArray(data) && data.length === 2 && Array.isArray(data[1])
      && data[1].every((id: unknown) => typeof id === 'string')) return data[1]
  } catch { /* An unverifiable opening stays private. */ }
}

export function openingLore(entries: CodexEntryEntity[], playerId: string) {
  const visible = automaticCodexCandidates(entries).filter(row => row.id !== playerId)
  for (const row of entries) {
    if ((row.id === playerId || row.vnDiscovery) && !row.archivedAt && !row.hiddenInBook) visible.push(row)
  }
  return visible.sort((a, b) => a.id.localeCompare(b.id)).map(row =>
    [row.id, row.worldId, row.typeId || row.category, row.title, row.content])
}

// A v1 digest checked the authored body but missed a checkpoint suppressing
// an earlier progression. Compare affected entries to the frozen opening as
// well, so upgrading an existing Book neither republishes nor hides that fact.
export function legacyProgressionsMatch(opening: ContextFrame, entries: CodexEntryEntity[], sources: SceneResult[]) {
  const affected = new Set(sources.flatMap(result => result.progressions.flatMap(({ target }) =>
    target.kind === 'codex' ? [target.entryId] : [])))
  if (!affected.size) return true
  const refs = Object.entries(opening.referenceMap).filter(([, ref]) => ref.kind === 'codex' && affected.has(ref.entryId))
  if (!refs.length) return true
  const content = opening.orderedMessages[0]?.content ?? ''
  const marker = '\n\nOpening data\n'
  const start = content.indexOf(marker)
  if (start < 0) return false
  try {
    const { lore } = JSON.parse(content.slice(start + marker.length))
    const saved = new Map(lore.map((row: { alias: string; description: string }) => [row.alias, row.description]))
    const current = new Map(entries.map(row => [row.id, proseText(row.content).trim()]))
    return refs.every(([alias, ref]) => ref.kind === 'codex' && current.has(ref.entryId)
      && current.get(ref.entryId) === saved.get(alias))
  } catch { return false }
}
