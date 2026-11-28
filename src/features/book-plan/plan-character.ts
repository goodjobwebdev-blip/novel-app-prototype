import type { CodexEntryEntity } from '../../data/persistence'

export function isPlannerCharacter(entry: CodexEntryEntity): boolean {
  const character = entry.typeId ? entry.typeId === 'lore-character' : entry.category?.trim().toLowerCase() === 'character'
  return character && !entry.hiddenInBook && !(typeof entry.archivedAt === 'number' && entry.archivedAt > 0)
}
