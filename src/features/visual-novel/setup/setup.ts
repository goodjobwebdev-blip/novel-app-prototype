import type { BookEntity, CodexEntryEntity, StructuralEntity } from '../../../data/persistence'
import { isPlannerCharacter } from '../../book-plan/plan-character'
import { codexTriggerKey, normalizeCodexTriggerList } from '../../codex/codex-trigger-service'
import { proseText } from '../../editor/document-projection'
import { entityAvailableInBook } from '../../worlds/world-service'
import { resolveSceneWriting } from '../../writing/scene-writing'

export type VisualNovelSetupInput = {
  book: BookEntity
  scene: Pick<StructuralEntity, 'id' | 'planCharacterIds' | 'pov'>
  draftId: string
  /** Scene-start snapshot. The caller excludes future and inactive discoveries
   * and resolves checkpoint content before supplying Book and World entries. */
  entries: readonly (CodexEntryEntity & { aliases?: readonly string[] })[]
  previousPlayerEntryId?: string | null
  playerRecovery?: 'article' | 'inactive' | 'missing'
  playerEntryId: string | null
  playerLocked: boolean
}

function identifyingDetail(entry: CodexEntryEntity) {
  const text = proseText(entry.content ?? '').trim().replace(/\s+/gu, ' ')
  return text.length > 48 ? text.slice(0, 47) + '…' : text
}

function repeated(values: string[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value)
    seen.add(value)
  }
  return duplicates
}

const recoveryHelp = {
  article: 'Restore the original Codex entry to generate more with this character.',
  inactive: 'This character comes from an earlier ending. Check the scene order and choose Make main on the draft that introduced them.',
  missing: 'The source for this character is unavailable. Restore an earlier backup or start a new draft.',
}

/** Recheck with the current snapshot before generation. A suggestion only
 * affects ordering, including when a previously selected entry disappears. */
export function resolveVisualNovelSetup(input: VisualNovelSetupInput) {
  const { book, scene, entries, previousPlayerEntryId, playerEntryId, playerLocked } = input
  const planned = new Set(scene.planCharacterIds)
  const rank = (id: string) => id === previousPlayerEntryId ? 0 : planned.has(id) ? 1 : 2
  const characters = entries.filter(entry => entry.type === 'codexEntry' && entry.id.trim()
    && isPlannerCharacter(entry) && entityAvailableInBook(entry, book))
  const duplicateNames = repeated(characters.map(entry => codexTriggerKey(entry.title)))
  const rows = characters.sort((a, b) => rank(a.id) - rank(b.id)
    || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)).map(entry => {
    const name = codexTriggerKey(entry.title)
    const origin = entry.worldId ? 'World' : 'Book'
    const status = entry.codexStatus === 'draft' ? 'Draft' : ''
    const aliases = normalizeCodexTriggerList([...(entry.aliases ?? []), ...(entry.autoIncludeTriggers ?? [])])
      .filter(alias => codexTriggerKey(alias) !== name)
    const detail = duplicateNames.has(name) ? identifyingDetail(entry) || aliases.shift() : ''
    const label = JSON.stringify([name, origin, detail])
    return { entry, origin, status, detail, aliases, label }
  })
  const ambiguous = repeated(rows.map(row => row.label))
  const sharedSuffixes = repeated(rows.map(({ entry }) => entry.id.slice(-6)))
  const options = rows.map(({ entry, origin, status, detail, aliases, label }) => {
    const suffix = entry.id.slice(-6)
    const hint = ambiguous.has(label) || detail === undefined ? '#' + (sharedSuffixes.has(suffix) ? entry.id : suffix) : ''
    const suggestion = entry.id === previousPlayerEntryId ? 'Previous player' : planned.has(entry.id) ? 'Scene plan' : ''
    return {
      value: entry.id,
      title: entry.title,
      origin,
      subtitle: [origin, status, hint, detail, ...aliases].filter(Boolean).join(' · '),
      badges: suggestion ? [suggestion] : undefined,
    }
  })

  const selected = options.find(option => option.value === playerEntryId)
  const missingOverview = !book.overview?.trim()
  const unavailable = !selected && (playerLocked || !!playerEntryId)
  // An opaque imported ID alone proves neither an editable article nor a
  // recoverable ending. Only offer actions verified by the setup reader.
  const recovery = unavailable ? input.playerRecovery ?? 'missing' : undefined
  return {
    draft: { bookId: book.id, sceneId: scene.id, draftId: input.draftId },
    narration: resolveSceneWriting({ pov: book.pointOfView }, scene).pov.value,
    options, selected, missingOverview, unavailable,
    recoveryHelp: recovery && recoveryHelp[recovery],
    canRestoreArticle: recovery === 'article',
    canGenerate: !missingOverview && !!selected,
  }
}
