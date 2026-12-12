import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { database } from '../../data/persistence'
import { attachmentDraftForChat, attachmentKey, readAttachmentDraft, saveAttachmentDraft, type AttachmentDraft, type ChatAttachment } from './chat-attachments'
import type { ChatImageMode } from './chat-image-types'
import type { GenerationSource } from './image-generation-types'

export function useChatAttachments(bookId: string, chatId: string) {
  const [loaded, setLoaded] = useState<AttachmentDraft>()
  const [error, setError] = useState('')
  const session = useRef(0)
  useEffect(() => {
    const current = ++session.current
    setLoaded(undefined)
    setError('')
    if (!chatId) return
    let unsubscribe: (() => void) | undefined
    const failed = () => {
      if (current === session.current) setError('Could not load attachments. Reopen this chat to try again.')
    }
    void database().then(db => {
      if (current !== session.current) return
      // Subscribe to the actual IndexedDB read. Resolving the connection inside
      // a nested promise can lose Dexie's dependency tracking.
      const sub = liveQuery((): Promise<AttachmentDraft | undefined> => db.table('meta').get(attachmentKey(chatId))).subscribe({
        next: row => {
          if (current === session.current) setLoaded(attachmentDraftForChat(row, bookId, chatId))
        },
        error: failed,
      })
      unsubscribe = () => sub.unsubscribe()
    }).catch(failed)
    return () => { session.current++; unsubscribe?.() }
  }, [bookId, chatId])

  const draft = loaded?.bookId === bookId && loaded.chatId === chatId ? loaded : undefined
  const items = draft?.items ?? []
  async function change(patch: Partial<Pick<AttachmentDraft, 'items' | 'references'>>) {
    if (!draft) throw new Error('Wait for the attachments to load.')
    const current = session.current
    const next = await saveAttachmentDraft({ ...draft, ...patch })
    if (session.current === current) setLoaded(next)
  }
  async function refresh() {
    const current = session.current
    const next = await readAttachmentDraft(bookId, chatId)
    if (session.current === current) setLoaded(next)
  }
  async function add(sources: GenerationSource[], mode: ChatImageMode = 'discuss') {
    const next: ChatAttachment[] = items.filter(item => !sources.some(source => source.id === item.source.id))
    for (const source of sources) next.push({ source, mode, pinned: mode === 'reference' && items.some(item => item.source.id === source.id && item.pinned) })
    await change({ items: next })
  }
  return { draft, items, error, add, change, refresh }
}
