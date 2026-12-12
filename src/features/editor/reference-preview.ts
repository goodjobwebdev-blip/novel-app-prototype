import { getEntity, isCodexEntryArchived, listEntitiesByBook, type CodexEntryEntity, type NoteEntity, type SummaryEntity } from '../../data/persistence'
import { entityAvailableInWorkspace, type WorkspaceOwner } from '../../app/workspace-owner'
import { resolveEntryAt } from '../codex/codex-timeline-service'
import { summaryStateForSource } from '../writing/summary-service'
import { proseText } from './document-projection'
import type { ReferencePreview } from './ReferencePanel'

function excerpt(markdown: string, limit = 700) {
  const text = markdown.trim()
  if (text.length <= limit) return text || '_No description provided._'
  const cut = text.slice(0, limit)
  const boundary = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf(' '))
  return cut.slice(0, boundary > limit * .55 ? boundary : limit).trim() + '…'
}

/** Read both views from one story state. A missing summary must never reveal a different checkpoint. */
export async function readReference(owner: WorkspaceOwner, sceneId: string | null, entryId: string): Promise<ReferencePreview> {
  const entry = await getEntity<CodexEntryEntity | NoteEntity>(entryId)
  if (!entry || !entityAvailableInWorkspace(entry, owner) ||
      (entry.type !== 'note' && (entry.type !== 'codexEntry' || isCodexEntryArchived(entry)))) {
    throw new Error('This reference is no longer available.')
  }
  const header = { entryId, title: entry.title, kind: entry.type, category: entry.type === 'note' ? 'Note' : entry.category }
  if (entry.type === 'note') {
    const content = proseText(entry.content)
    return { ...header, content, summary: excerpt(content) }
  }
  const state = owner.type === 'book' && sceneId ? await resolveEntryAt(entryId, { bookId: owner.id, sceneId }) : undefined
  const content = state?.content ?? proseText(entry.content)
  let summary = state?.summary?.trim()
  if (!state) {
    const entities = await listEntitiesByBook(owner.id)
    if (summaryStateForSource(entry, entities) === 'current') {
      summary = entities.find((item): item is SummaryEntity => item.type === 'summary' && item.sourceEntityId === entryId)?.content.trim()
    }
  }
  return { ...header, content, summary: summary || excerpt(content) }
}
