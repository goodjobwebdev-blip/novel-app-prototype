import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, MessageCircle, Notebook } from 'lucide-react'
import { createReplyNote, getEntity, type NoteEntity } from '../../data/persistence'
import { IconButton } from '../../shared/ui/Button'
import Toast from '../../shared/ui/Toast'
import type { ChatEntity, ChatMessageEntity } from './chat-service'
import { activateNoteReply } from './chat-versions'
import { replyNoteText, replyNoteTitle } from './reply-note'

const confirmationMs = 3000

export function useReplyNotes(chat: ChatEntity | null, onOpen: ((noteId: string) => void) | undefined, onError: (message: string) => void) {
  const [saved, setSaved] = useState<NoteEntity>()
  const dismiss = useCallback(() => setSaved(undefined), [])
  // Each response has its own guard. Keep it through the success animation,
  // even when a different response replaces the current toast.
  const locks = useRef(new Map<string, number>())
  useEffect(() => {
    setSaved(undefined)
    return () => { locks.current = new Map() }
  }, [chat?.id])

  async function save(rounds: ChatMessageEntity[]) {
    const first = rounds[0]
    const pending = locks.current
    const now = Date.now()
    for (const [id, until] of pending) if (until <= now) pending.delete(id)
    if (!chat || first.parentId !== chat.id || pending.has(first.id)) return
    pending.set(first.id, Infinity)
    try {
      const content = replyNoteText(rounds)
      const title = replyNoteTitle(content, chat.title, first.createdAt)
      const note = await createReplyNote(chat.bookId, chat.id, first.id, title, content)
      if (pending !== locks.current) return
      pending.set(first.id, Date.now() + confirmationMs)
      setSaved(note)
    } catch (error) {
      pending.delete(first.id)
      if (pending === locks.current) onError(error instanceof Error ? error.message : 'Could not save this reply to Notes.')
    }
  }

  function button(rounds: ChatMessageEntity[], hasText: boolean) {
    const success = saved?.sourceChat?.messageId === rounds[0].id
    const label = success ? 'Saved to Notes' : 'Save to Notes'
    return <IconButton className="chat-icon-action" variant="ghost" aria-label={label} title={label}
      disabled={!hasText || success} onPointerDown={event => event.preventDefault()} onClick={() => { void save(rounds) }}>
      {success ? <Check /> : <Notebook />}
    </IconButton>
  }

  const confirmation = saved && saved.sourceChat?.chatId === chat?.id &&
    <Toast key={saved.id} fixed variant="success" title="Saved to Notes" duration={confirmationMs} onDismiss={dismiss}
      action={onOpen ? { label: 'Open', onClick: () => { dismiss(); onOpen(saved.id) } } : undefined} />
  return { button, confirmation }
}

export type ReplySource = NonNullable<NoteEntity['sourceChat']>

export function NoteSourceLink({ note, onOpen }: { note: NoteEntity; onOpen: (source: ReplySource) => void }) {
  const source = note.sourceChat
  const [available, setAvailable] = useState(false)
  const [error, setError] = useState('')
  const opening = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    setError('')
    return () => {
      opening.current?.abort()
      opening.current = null
    }
  }, [note.id, source?.chatId, source?.messageId, note.bookId, note.worldId])
  useEffect(() => {
    if (!source) return
    let revision = 0
    const check = () => {
      const ticket = ++revision
      void Promise.all([getEntity(source.chatId), getEntity(source.messageId)]).then(([chat, message]) => {
        if (revision !== ticket) return
        setAvailable(chat?.type === 'chat' && chat.bookId === note.bookId && chat.worldId === note.worldId &&
          message?.type === 'chatMessage' && message.role === 'assistant' && message.parentId === chat.id &&
          message.bookId === note.bookId && message.worldId === note.worldId)
      }).catch(() => { if (revision === ticket) setAvailable(false) })
    }
    check()
    window.addEventListener('arc-chat-changed', check)
    return () => { revision++; window.removeEventListener('arc-chat-changed', check) }
  }, [source?.chatId, source?.messageId, note.bookId, note.worldId])
  async function open() {
    if (!source || opening.current) return
    const controller = new AbortController()
    opening.current = controller
    setError('')
    try {
      await activateNoteReply(note, controller.signal)
      if (!controller.signal.aborted) onOpen(source)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not open this reply.')
    } finally {
      if (opening.current === controller) opening.current = null
    }
  }

  if (!source || !available) return null
  return <>
    <button type="button" className="note-source-link" onClick={() => { void open() }}>
      <MessageCircle aria-hidden="true" /> Open original conversation
    </button>
    {error && <small role="alert">{error}</small>}
  </>
}
