import { listEntitiesByBook, type ArcEntity, type CodexEntryEntity } from '../../data/persistence'
import { resolveTimelineEntities } from '../codex/codex-timeline'
import { readTimelineWorld } from '../codex/codex-timeline-service'
import { projectBookLore, readBookContinuity } from '../scene-drafts/continuity'
import { isPlayableMain, projectBookScenes } from '../scene-drafts/scene-reader'

export function isStoryLore(row: ArcEntity) {
  return row.type === 'codexEntry' && Boolean(row.vnDiscovery || row.vnProgressed)
}

// The scene comes from the prepared request, never from model-supplied arguments.
export async function chatLoreRows(bookId: string, sceneId?: string) {
  const raw = await listEntitiesByBook(bookId)
  const snapshot = raw.some(isPlayableMain) ? await readBookContinuity(bookId) : undefined
  const rows = snapshot ? await projectBookLore(raw, bookId, sceneId || undefined, raw, snapshot) : raw
  return { rows, snapshot }
}

export async function chatReadRows(bookId: string, sceneId?: string) {
  const { rows, snapshot } = await chatLoreRows(bookId, sceneId)
  return projectBookScenes(rows, snapshot)
}

// An earlier tool round can outlive a promotion, deletion or change of order.
// Keep the captured cutoff but never serve generated lore that is now private.
export async function checkCapturedLore(bookId: string, sceneId: string | undefined, entries: CodexEntryEntity[]) {
  const captured = entries.filter(isStoryLore)
  if (!captured.length) return
  const changed = 'The selected story changed. Start a new request to refresh the captured lore.'
  if (!sceneId) throw new Error(changed)
  const originals = await listEntitiesByBook(bookId, 'codexEntry')
  const rows = resolveTimelineEntities(originals, { bookId, sceneId }, await readTimelineWorld(bookId))
  const current = new Map((await projectBookLore(rows, bookId, sceneId, originals)).map(row => [row.id, row]))
  for (const entry of captured) {
    const row = current.get(entry.id)
    if (!row || !isStoryLore(row) || row.title !== entry.title || row.content !== entry.content) throw new Error(changed)
  }
}
