import { database, deleteEntityTree, getEntity, isCodexEntryArchived, type ArcEntity, type BookEntity, type DocumentSnapshot } from '../../data/persistence'
import { entityAvailableInBook } from '../worlds/world-service'
import { transitionChatMessageProposal, type ChatEntityActionProposal, type ChatMessageEntity, type ChatOutlineActionProposal } from './chat-service'

export function hasOutlineWork(row: ArcEntity) {
  // Draft metadata can contain named alternatives even when the main text
  // is blank. Do not rely on tolerant display readers for destructive checks.
  return Boolean(row.content?.trim() || row.sceneDrafts !== undefined || row.planDescription
    || [row.planCharacterIds, row.planDismissedCharacterIds, row.plotThreadLinks, row.characterEventNotes]
      .some(value => value !== undefined && (!Array.isArray(value) || value.length > 0)))
}

export async function hasSavedOutlineHistory(ids: string[]) {
  const db = await database()
  return Boolean(await db.table('snapshots').where('entityId').anyOf(ids)
    .filter((snapshot: DocumentSnapshot) => Boolean(snapshot.content?.trim())).first())
}

type DeletionProposal = ChatOutlineActionProposal | ChatEntityActionProposal

/** Check the approved item, its current descendants and the proposal itself
 * in the same transaction that removes them. */
export async function deleteApprovedTree(
  message: ChatMessageEntity, field: 'outlineActions' | 'entityActions', proposal: DeletionProposal, target: ArcEntity,
) {
  try {
    const outline = field === 'outlineActions'
    const allowed = outline ? ['act', 'chapter', 'scene'] : ['note', 'codexEntry']
    if (proposal.action !== 'delete' || !allowed.includes(target.type) || target.type !== proposal.entityType) {
      throw new Error('This deletion proposal is invalid.')
    }
    const appliedAt = Date.now()
    const deletedIds = await deleteEntityTree(target.id, async (root, ids) => {
      const book = await getEntity<BookEntity>(message.bookId)
      if (!entityAvailableInBook(root, book) || isCodexEntryArchived(root) || root.type !== target.type
        || root.bookId !== target.bookId || root.createdAt !== target.createdAt
        || root.updatedAt !== proposal.expectedUpdatedAt || root.content !== target.content) {
        throw new Error('The item changed before deletion. Review the latest version in the current book.')
      }
      const db = await database()
      const rows = await db.table('entities').bulkGet(ids) as Array<ArcEntity | undefined>
      for (const row of rows) {
        if (!row || row.bookId !== root.bookId || row.worldId !== root.worldId
          || (row.id !== root.id && row.type !== 'summary' && !(outline && allowed.includes(row.type)))) {
          throw new Error('The item contains unexpected references. Nothing was deleted.')
        }
        if (outline && hasOutlineWork(row)) {
          throw new Error('This outline item contains drafts, plans, event notes or summaries. Review it in Outline before deleting.')
        }
      }
      if (outline && await hasSavedOutlineHistory(ids)) {
        throw new Error('This outline item has saved writing history. Review it in Outline before deleting.')
      }
      const result = await transitionChatMessageProposal(message.id, field, proposal.id, ['applying'], { status: 'applied', appliedAt }, false)
      const applied = result.proposal as DeletionProposal
      if (!result.changed || result.message.bookId !== message.bookId || result.message.parentId !== message.parentId
        || result.message.parkedUnder || applied.action !== 'delete' || applied.entityId !== root.id
        || applied.entityType !== root.type || applied.expectedUpdatedAt !== root.updatedAt) {
        throw new Error('This deletion is no longer pending in the active conversation.')
      }
    })
    return { deletedIds, appliedAt }
  } catch (error) {
    await transitionChatMessageProposal(message.id, field, proposal.id, ['applying'], { status: 'stale' }).catch(() => undefined)
    throw error
  }
}
