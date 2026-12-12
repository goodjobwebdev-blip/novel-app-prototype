import type Dexie from 'dexie'
import type { ArcEntity } from './persistence'
import { draftKey, readDraft } from '../features/chat/chat-drafts'
import { hasChatRecovery } from '../features/chat/chat-recovery'
import { liveReply } from '../features/chat/chat-activity'
import type { ChatImageProposal } from '../features/images/image-generation-types'
import { attachmentKey } from '../features/images/chat-attachments'

function sameOrigin(row: ArcEntity, next?: ArcEntity): next is ArcEntity {
  return next?.type === row.type && next.bookId === row.bookId && next.worldId === row.worldId &&
    next.parentId === row.parentId && next.role === row.role
}

// Proposal and draft settings are scalars apart from the draft and its
// local sources. World archives sort keys, so compare fields by name.
function sameSettings(a: Record<string, unknown>, b: Record<string, unknown>, except: string) {
  return [...Object.keys(a), ...Object.keys(b)].every(key => key === except || a[key] === b[key])
}

function restoreImageDrafts(row: ArcEntity, next?: ArcEntity) {
  if (!Array.isArray(row.imageGenerations)) return
  const local = (row.imageGenerations as ChatImageProposal[]).filter(item => item?.draft?.sources?.length)
  if (!local.length) return
  const error = 'The incoming version changes a Chat image draft with local sources. Review the draft before retrying. Nothing was replaced.'
  if (!sameOrigin(row, next) || next.content !== row.content || !Array.isArray(next.imageGenerations)) throw new Error(error)
  const proposals = [...next.imageGenerations] as ChatImageProposal[]
  const indices = new Map(proposals.map((item, index) => [item?.id, index]))
  if (indices.size !== proposals.length) throw new Error(error)
  for (const item of local) {
    const index = indices.get(item.id)
    if (index === undefined) throw new Error(error)
    const target = proposals[index]
    if (!target?.draft || !sameSettings(item, target, 'draft') || !sameSettings(item.draft!, target.draft, 'sources')) throw new Error(error)
    // Keep pixels inside the local insert. The caller's decoded archive must
    // remain portable even after a successful pull or a transaction failure.
    proposals[index] = { ...target, draft: { ...target.draft, sources: item.draft!.sources } }
    indices.delete(item.id)
  }
  return { ...next, imageGenerations: proposals }
}

// Portable hashes intentionally omit device-only work. An unchanged hash
// cannot authorize removing the last route to that work on this device.
export async function guardChatReplacement(db: Dexie, current: ArcEntity[], incoming: ReadonlyMap<string, ArcEntity>) {
  const restored = new Map<string, ArcEntity>()
  const chats: ArcEntity[] = []
  const keys: string[] = []
  for (const row of current) {
    if (row.type !== 'chat' && row.type !== 'chatMessage') continue
    const next = incoming.get(row.id)
    if (row.type === 'chatMessage') {
      const copy = restoreImageDrafts(row, next)
      if (copy) restored.set(row.id, copy)
      if (!row.hasChatAttachments) continue
    }
    if (sameOrigin(row, next) && (row.type === 'chat' || next.hasChatAttachments)) continue
    if (row.type === 'chat') chats.push(row)
    keys.push(attachmentKey(row.id))
  }

  // The caller holds entities and meta together. Browser storage can still
  // change during a long hash calculation, so recheck before committing.
  const checkDrafts = () => {
    for (const { id, bookId } of chats) {
      if (bookId && (readDraft(draftKey(bookId, id)) || liveReply(bookId, id) || hasChatRecovery(bookId, id))) {
        throw new Error('The incoming version removes a conversation with a local draft or unfinished reply. Review it in Chat before retrying. Nothing was replaced.')
      }
    }
  }
  checkDrafts()
  if (keys.length && await db.table('meta').where('key').anyOf(keys)
    .filter(row => Boolean(row.items?.length || row.selection?.sources?.length)).first()) {
    throw new Error('The incoming version removes Chat attachments stored only on this device. Save the images you need and resolve the local attachments before retrying. Nothing was replaced.')
  }
  return { checkDrafts, localRow: (row: ArcEntity) => restored.get(row.id) ?? row }
}
