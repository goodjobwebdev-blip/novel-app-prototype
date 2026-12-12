import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'
import SearchField from '../../shared/ui/SearchField'
import type { ChatSearchTarget } from './ChatSearchResults'

type Props = {
  container: RefObject<HTMLDivElement | null>
  target?: ChatSearchTarget
  query: string
  onQuery: (value: string) => void
  onClose: () => void
  // Recount when saved messages change, without following streamed tokens.
  messages: readonly unknown[]
  editingId: string
}

export default function ChatFindBar({ container, target, query, onQuery, onClose, messages, editingId }: Props) {
  const field = useRef<HTMLInputElement>(null)
  const [counter, setCounter] = useState({ current: 0, total: 0 })
  const groups = useRef<HTMLElement[][]>([])
  const index = useRef(0)
  const previous = useRef<{ query: string; target?: ChatSearchTarget } | null>(null)

  function select(next: number, scroll: boolean) {
    const matches = groups.current
    const total = matches.length
    const current = total ? (next + total) % total : 0
    for (const mark of matches[index.current] ?? []) delete mark.dataset.current
    for (const mark of matches[current] ?? []) mark.dataset.current = 'true'
    index.current = current
    setCounter({ current: total ? current + 1 : 0, total })
    if (scroll) matches[current]?.[0].scrollIntoView({ block: 'center', inline: 'nearest' })
  }

  useLayoutEffect(() => {
    if (!target) field.current?.focus({ preventScroll: true })
  }, [target])

  useLayoutEffect(() => {
    const root = container.current
    if (!root) return
    const changed = !previous.current || previous.current.query !== query || previous.current.target !== target
    const jump = target && previous.current?.target !== target
    previous.current = { query, target }
    const matches: HTMLElement[][] = []
    for (const mark of root.querySelectorAll<HTMLElement>('mark.chat-find-match')) {
      delete mark.dataset.current
      if (mark.dataset.continuation && matches.length) matches[matches.length - 1].push(mark)
      else matches.push([mark])
    }
    groups.current = matches
    let next = changed ? 0 : Math.max(0, Math.min(index.current, matches.length - 1))
    if (jump) {
      const match = matches.findIndex(([mark]) => mark.closest<HTMLElement>('[data-message-id]')?.dataset.messageId === target.messageId)
      if (match >= 0) next = match
      else {
        // A match in a link destination or Markdown syntax has no visible text node.
        const row = Array.from(root.querySelectorAll<HTMLElement>('[data-message-id]')).find(el => el.dataset.messageId === target.messageId)
        row?.scrollIntoView({ block: 'center' })
        select(0, false)
        return
      }
    }
    select(next, changed)
  }, [query, container, target, messages, editingId])

  const move = (offset: number) => select(index.current + offset, true)
  return <div className="chat-find-bar" role="search" aria-label="Find in this conversation"
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      if (event.key === 'Enter' && event.target === field.current && !event.nativeEvent.isComposing) {
        event.preventDefault()
        move(event.shiftKey ? -1 : 1)
      }
    }}>
    <SearchField ref={field} aria-label="Find in chat" placeholder="Find in chat" value={query} onChange={event => onQuery(event.target.value)} />
    <output aria-live="polite">{counter.current}/{counter.total}</output>
    <IconButton aria-label="Previous match" disabled={!counter.total} onClick={() => move(-1)}><ArrowUp /></IconButton>
    <IconButton aria-label="Next match" disabled={!counter.total} onClick={() => move(1)}><ArrowDown /></IconButton>
    <IconButton aria-label="Close search" onClick={onClose}><X /></IconButton>
  </div>
}
