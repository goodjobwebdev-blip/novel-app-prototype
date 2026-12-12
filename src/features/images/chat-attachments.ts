import { database, type GenerationContextProfile } from '../../data/persistence'
import type { ChatImageMode } from './chat-image-types'
import type { ChatImageProposal, GenerationSource, ImageSettings } from './image-generation-types'
import { resolveImageSpec } from './image-settings'

export type ChatAttachment = { source: GenerationSource; mode: ChatImageMode; pinned: boolean; standby?: boolean }
export type BookReferences = Pick<GenerationContextProfile, 'structuralIds' | 'noteIds' | 'codexEntryIds'>
export type AttachmentDraft = {
  bookId: string; chatId: string; revision: string; items: ChatAttachment[]; references: BookReferences
}
export type SentAttachments = { mode?: ChatImageMode; sources: GenerationSource[]; references: BookReferences }

export const emptyReferences: BookReferences = { structuralIds: [], noteIds: [], codexEntryIds: [] }
export function referenceCount(refs: BookReferences) {
  return refs.structuralIds.length + refs.noteIds.length + refs.codexEntryIds.length
}
export function attachBookSources(profile: GenerationContextProfile, refs: BookReferences): GenerationContextProfile {
  const merge = (key: keyof BookReferences) => [...new Set([...profile[key], ...refs[key]])]
  return { ...profile, structuralIds: merge('structuralIds'), noteIds: merge('noteIds'), codexEntryIds: merge('codexEntryIds') }
}

// Drafts and original pixels are device-local. Keep them out of text history,
// localStorage, recovery journals and provider diagnostic records.
export const attachmentKey = (id: string) => 'chat-attachments:' + id
export async function readAttachmentDraft(bookId: string, chatId: string): Promise<AttachmentDraft> {
  const row = await (await database()).table('meta').get(attachmentKey(chatId))
  return attachmentDraftForChat(row, bookId, chatId)
}

export function attachmentDraftForChat(row: AttachmentDraft | undefined, bookId: string, chatId: string): AttachmentDraft {
  return row?.bookId === bookId && row.chatId === chatId ? row
    : { bookId, chatId, revision: '', items: [], references: emptyReferences }
}

export async function saveAttachmentDraft(draft: AttachmentDraft): Promise<AttachmentDraft> {
  const db = await database()
  const { bookId, chatId } = draft
  return db.transaction('rw', db.table('entities'), db.table('meta'), async () => {
    const chat = await db.table('entities').get(chatId)
    if (chat?.type !== 'chat' || chat.bookId !== bookId) throw new Error('This conversation is no longer available.')
    const row = await db.table('meta').get(attachmentKey(chatId))
    if ((row?.revision ?? '') !== draft.revision) throw new Error('The attachments changed. Please try again.')
    const next = { ...draft, revision: crypto.randomUUID(), key: attachmentKey(chatId) }
    await db.table('meta').put(next)
    return next
  })
}

export function prepareAttachments(draft: AttachmentDraft, imageRequested: boolean): SentAttachments | undefined {
  const { items, references } = draft
  const active = items.filter(item => !item.standby)
  const discuss = active.filter(item => item.mode === 'discuss')
  if (discuss.length && discuss.length !== active.length) throw new Error('Discuss images in a separate message from Reference or Modify.')
  // Pinned references are reusable for image requests, never silently included
  // in an unrelated text or vision request.
  const selected = discuss.length ? discuss : active.length || imageRequested ? items : []
  if (!selected.length && !referenceCount(references)) return
  const targets = selected.filter(item => item.mode === 'modify')
  if (targets.length > 1) throw new Error('Choose one image to modify. Set other images to Reference.')
  const mode = targets.length ? 'modify' : selected[0]?.mode
  if (mode && mode !== 'discuss' && referenceCount(references)) throw new Error('Use book references in a Chat message. Remove them before generating an image.')
  const ordered = [...targets, ...selected.filter(item => item.mode !== 'modify')]
  return { mode, sources: ordered.map(item => item.source), references }
}

export function attachmentProposal(text: string, selection: SentAttachments, settings: ImageSettings): ChatImageProposal {
  const instruction = selection.mode === 'modify'
    ? 'Edit the first image. Preserve unrelated details and use any other images as references.'
    : 'Create a new image using the attached images as visual references.'
  const spec = resolveImageSpec(instruction + '\n' + text, undefined, undefined, undefined, settings, 'image-to-image', selection.sources)
  return {
    id: crypto.randomUUID(), status: 'proposed', createdAt: Date.now(), task: 'image-to-image',
    modelAlias: spec.modelAlias, size: spec.size.value, prompt: spec.prompt,
    draft: { prompt: spec.prompt, alias: spec.modelAlias, size: spec.size.value, task: 'image-to-image', sources: spec.sources },
  }
}

// Called inside the same transaction that persists the user message and preview.
export async function commitAttachments(draft: AttachmentDraft, messageId: string, selection: SentAttachments) {
  const meta = (await database()).table('meta')
  const key = attachmentKey(draft.chatId)
  const row = await meta.get(key)
  if (row?.revision !== draft.revision || row.bookId !== draft.bookId) throw new Error('The attachments changed. Check them before sending again.')
  await meta.add({ key: attachmentKey(messageId), bookId: draft.bookId, chatId: draft.chatId, selection })
  const items = draft.items.filter(item => item.pinned).map(item => ({ ...item, standby: true }))
  if (items.length) await meta.put({ ...row, revision: crypto.randomUUID(), items, references: emptyReferences })
  else await meta.delete(key)
}

export async function readSentAttachments(bookId: string, chatId: string, messageId: string): Promise<SentAttachments> {
  const row = await (await database()).table('meta').get(attachmentKey(messageId))
  if (row?.bookId !== bookId || row.chatId !== chatId || !row.selection) throw new Error('The original attachments are unavailable on this device.')
  return row.selection
}

export async function copySentAttachments(sourceId: string, messageId: string, bookId: string, chatId: string) {
  const meta = (await database()).table('meta')
  const row = await meta.get(attachmentKey(sourceId))
  if (row?.bookId === bookId && row.selection) await meta.add({ ...row, key: attachmentKey(messageId), chatId })
}
