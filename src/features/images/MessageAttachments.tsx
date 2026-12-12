import { useEffect, useState } from 'react'
import type { ChatMessageEntity } from '../chat/chat-service'
import { readSentAttachments, referenceCount, type SentAttachments } from './chat-attachments'
import type { ChatImageAttach } from './chat-image-types'
import SentChatImages from './SentChatImages'

export default function MessageAttachments({ message, onAttach }: { message: ChatMessageEntity; onAttach: ChatImageAttach }) {
  const [selection, setSelection] = useState<SentAttachments>()
  const [error, setError] = useState('')
  const { id, bookId, parentId } = message
  useEffect(() => {
    let disposed = false
    void readSentAttachments(bookId, parentId, id).then(value => {
      if (!disposed) setSelection(value)
    }).catch(reason => { if (!disposed) setError(reason.message) })
    return () => { disposed = true }
  }, [id, bookId, parentId])
  if (!selection) return error ? <small>{error}</small> : null
  return <>
    {referenceCount(selection.references) > 0 && <small>Book references ({referenceCount(selection.references)})</small>}
    <SentChatImages sources={selection.sources} bookId={bookId} createdAt={message.createdAt} onAttach={onAttach} />
  </>
}
