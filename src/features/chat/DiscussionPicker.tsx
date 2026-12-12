import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, ChevronDown, ChevronUp, MessageCircle, Plus, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import SearchField from '../../shared/ui/SearchField'
import { createChat, getChat, listChats, type ChatEntity } from './chat-service'
import type { DiscussionPassage } from './discussion-passage'
import './discussion.css'

type PickerProps = {
  bookId: string
  onClose: () => void
  onChoose: (chatId: string) => void | Promise<void>
}

export function DiscussionPicker({ bookId, onClose, onChoose }: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const choosing = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [chats, setChats] = useState<ChatEntity[]>()

  useLayoutEffect(() => {
    const node = dialog.current!
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
    }
    resize()
    if (node.showModal) node.showModal()
    else node.open = true
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      node.close?.()
    }
  }, [])

  useEffect(() => {
    let live = true
    void listChats(bookId).then(items => {
      // Character conversations have their own bounded view of the story.
      if (live) setChats(items.filter(item => !item.character && !item.worldId))
    }).catch(() => {
      if (live) { setChats([]); setError('Could not load conversations.') }
    })
    return () => { live = false }
  }, [bookId])

  async function choose(id?: string) {
    if (choosing.current) return
    choosing.current = true
    setBusy(true)
    setError('')
    try {
      const chat = id ? await getChat(id) : await createChat(bookId)
      if (!chat || chat.bookId !== bookId || chat.worldId || chat.character) throw new Error('This conversation is no longer available.')
      if (dialog.current) await onChoose(chat.id)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open this conversation.')
    } finally {
      choosing.current = false
      setBusy(false)
    }
  }

  const search = query.trim().toLocaleLowerCase()
  const matches = chats && (search ? chats.filter(chat => chat.title.toLocaleLowerCase().includes(search)) : chats.slice(0, 6))
  return createPortal(<dialog className="discussion-picker" ref={dialog} role="dialog" aria-label="Ask Chat"
    onCancel={event => { event.preventDefault(); if (!choosing.current) onClose() }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (!choosing.current && event.target === event.currentTarget) onClose() }}>
    <section aria-busy={busy}>
      <header>
        <h2>Ask Chat</h2>
        <Button size="small" leadingIcon={<Plus />} disabled={busy} onClick={() => { void choose() }}>New chat</Button>
        <IconButton aria-label="Close chat picker" disabled={busy} onClick={onClose}><X /></IconButton>
      </header>
      <SearchField value={query} onChange={event => setQuery(event.target.value)} aria-label="Search conversations" placeholder="Search conversations" />
      {error && <p role="alert">{error}</p>}
      <h3>{search ? 'Search results' : 'Recent conversations'}</h3>
      {!matches ? <p role="status">Loading conversations…</p> : !matches.length
        ? <p role="status">{search ? 'No conversations found.' : 'Start a new chat to discuss this passage.'}</p>
        : <ul>{matches.map(chat => <li key={chat.id}>
          <button type="button" className="discussion-conversation" disabled={busy} onClick={() => { void choose(chat.id) }}>
            <MessageCircle aria-hidden="true" />
            <span><strong>{chat.title}</strong>{chat.lastMessagePreview && <small>{chat.lastMessagePreview}</small>}</span>
          </button>
        </li>)}</ul>}
    </section>
  </dialog>, document.body)
}

type QuoteProps = {
  passage: DiscussionPassage
  onRemove?: () => void
  onOpen?: (passage: DiscussionPassage) => void
}

export function PassageQuote({ passage, onRemove, onOpen }: QuoteProps) {
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()
  const location = [passage.chapterTitle, passage.sceneTitle].filter(Boolean).join(' / ')
  const count = passage.wordCount
  return <div className="passage-quote">
    <button className="passage-quote__toggle" type="button" aria-label={expanded ? 'Collapse passage' : 'Expand passage'}
      aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded(!expanded)}>
      {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
      <strong title={location}>{location}</strong>
      <small>{count.toLocaleString()} {count === 1 ? 'word' : 'words'}</small>
      {!expanded && <span>{passage.text.slice(0, 140)}{passage.text.length > 140 && '…'}</span>}
    </button>
    {onRemove && <IconButton aria-label="Remove passage" onClick={onRemove}><X /></IconButton>}
    <blockquote id={contentId} hidden={!expanded} tabIndex={0}>{expanded && passage.text}</blockquote>
    {onOpen && <Button className="passage-quote__open" size="small" variant="ghost" leadingIcon={<BookOpen />} onClick={() => onOpen(passage)}>Open in manuscript</Button>}
  </div>
}
