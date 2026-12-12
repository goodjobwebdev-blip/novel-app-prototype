import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { listEntitiesByBook } from '../../data/persistence'
import { IconButton } from '../../shared/ui/Button'
import { findOffsets, firstOffset } from './chat-find'
import { paginateChatList } from './chat-list-pagination'
import type { ChatEntity, ChatMessageEntity } from './chat-service'
import './chat-search-results.css'

export type ChatSearchTarget = { bookId: string; chatId: string; messageId: string; query: string }

type Props = {
  bookId: string
  chats: ChatEntity[]
  query: string
  onOpen: (target: ChatSearchTarget) => void
}

type SearchMessage = Pick<ChatMessageEntity, 'id' | 'parentId' | 'role' | 'content' | 'createdAt'>
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function Excerpt({ content, query, first }: { content: string; query: string; first: number }) {
  // Leave room for the hit even in a two-line preview on a narrow phone.
  const start = Math.max(0, first - 18)
  const text = content.slice(start, first + query.length + 100)
  let cursor = 0
  const parts = findOffsets(text, query).map(hit => {
    const before = text.slice(cursor, hit.start)
    cursor = hit.end
    return <span key={hit.start}>{before}<mark>{text.slice(hit.start, hit.end)}</mark></span>
  })
  return <span className="chat-message-excerpt">{start > 0 && '…'}{parts}{text.slice(cursor)}{start + text.length < content.length && '…'}</span>
}

export default function ChatSearchResults({ bookId, chats, query, onOpen }: Props) {
  const [history, setHistory] = useState<{ bookId: string; messages: SearchMessage[] | null }>()
  const [page, setPage] = useState(1)

  // The sidebar refreshes its chat list on each durable chat update. Load all
  // saved turns once per revision, never once per keystroke or conversation.
  useEffect(() => {
    let cancelled = false
    if (!bookId || !chats.length) return
    void listEntitiesByBook(bookId, 'chatMessage').then(rows => {
      if (cancelled) return
      const messages = rows
        .filter((row): row is ChatMessageEntity => row.bookId === bookId && row.type === 'chatMessage' && !row.parkedUnder
          && (row.role === 'user' || row.role === 'assistant') && Boolean(row.parentId) && Boolean(row.content))
        .map(({ id, parentId, role, content, createdAt }) => ({ id, parentId, role, content, createdAt }))
        .sort((a, b) => b.createdAt - a.createdAt)
      setHistory({ bookId, messages })
    }).catch(() => { if (!cancelled) setHistory({ bookId, messages: null }) })
    return () => { cancelled = true }
  }, [bookId, chats])

  const term = query.trim()
  useEffect(() => { setPage(1) }, [bookId, term])
  const matches = useMemo(() => {
    if (!term || history?.bookId !== bookId || !history.messages) return []
    const owned = new Map(chats.filter(chat => chat.bookId === bookId).map(chat => [chat.id, chat]))
    return history.messages.flatMap(message => {
      const chat = owned.get(message.parentId)
      if (!chat) return []
      const first = firstOffset(message.content, term)
      return first >= 0 ? [{ chat, message, first }] : []
    })
  }, [term, bookId, history, chats])

  if (chats.length && history?.bookId !== bookId) return <p role="status">Searching messages…</p>
  if (history?.bookId === bookId && !history.messages) return <p role="alert">Could not load messages.</p>
  if (!matches.length) return <p className="content-empty" role="status">No matching messages.</p>

  const results = paginateChatList(matches, page)
  return <>
    <div className="chat-message-results">
      {results.items.map(({ chat, message, first }) =>
        <button key={message.id} type="button" className="chat-message-result" data-message-id={message.id}
          onClick={() => onOpen({ bookId, chatId: chat.id, messageId: message.id, query: term })}>
          <strong>{chat.title}</strong>
          <span>{message.role === 'user' ? 'You' : 'AI'} · <time dateTime={new Date(message.createdAt).toISOString()}>{dateFormat.format(message.createdAt)}</time></span>
          <Excerpt content={message.content} query={term} first={first} />
        </button>)}
    </div>
    {results.totalPages > 1 && <nav className="chat-sidebar-pagination" aria-label="Message result pages">
      <IconButton aria-label="Previous message results" disabled={results.page === 1} onClick={() => setPage(results.page - 1)}><ChevronLeft /></IconButton>
      <span>Page {results.page} of {results.totalPages}<small>{results.from}–{results.to} of {results.totalItems} messages</small></span>
      <IconButton aria-label="Next message results" disabled={results.page === results.totalPages} onClick={() => setPage(results.page + 1)}><ChevronRight /></IconButton>
    </nav>}
  </>
}
