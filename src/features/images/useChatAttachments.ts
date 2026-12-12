import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { readAttachmentDraft, saveAttachmentDraft, type AttachmentDraft, type ChatAttachment } from './chat-attachments'
import type { ChatImageMode } from './chat-image-types'
import type { GenerationSource } from './image-generation-types'

export function useChatAttachments(bookId: string, chatId: string) {
  const [loaded, setLoaded] = useState<AttachmentDraft>()
  const [error, setError] = useState('')
  useEffect(() => {
    setLoaded(undefined)
    setError('')
    if (!chatId) return
    const sub = liveQuery(() => readAttachmentDraft(bookId, chatId)).subscribe({
      next: setLoaded,
      error: () => setError('Could not load attachments. Reopen this chat to try again.'),
    })
    return () => sub.unsubscribe()
  }, [bookId, chatId])

  const draft = loaded?.bookId === bookId && loaded.chatId === chatId ? loaded : undefined
  const items = draft?.items ?? []
  async function change(patch: Partial<Pick<AttachmentDraft, 'items' | 'references'>>) {
    if (!draft) throw new Error('Wait for the attachments to load.')
    await saveAttachmentDraft({ ...draft, ...patch })
  }
  async function add(sources: GenerationSource[], mode: ChatImageMode = 'discuss') {
    const next: ChatAttachment[] = items.filter(item => !sources.some(source => source.id === item.source.id))
    for (const source of sources) next.push({ source, mode, pinned: mode === 'reference' && items.some(item => item.source.id === source.id && item.pinned) })
    await change({ items: next })
  }
  return { draft, items, error, add, change }
}
