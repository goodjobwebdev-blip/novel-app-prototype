import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { ClipboardCheck, LoaderCircle, PanelRightOpen, TriangleAlert } from 'lucide-react'
import { IconButton } from '../../shared/ui/Button'
import Toast from '../../shared/ui/Toast'
import { chatStatus, onResponseReady, subscribeActivity } from './chat-activity'
import './chat-activity.css'

const labels = {
  generating: 'Generating response',
  unread: 'New response',
  approval: 'Needs approval',
  failed: 'Response failed',
}

function useChatStatus(bookId: string, chatId?: string) {
  return useSyncExternalStore(subscribeActivity, () => chatStatus(bookId, chatId), () => undefined)
}

export function ChatStatus({ bookId, chatId }: { bookId: string; chatId: string }) {
  const status = useChatStatus(bookId, chatId)
  if (!status) return null
  return <span className="chat-status" data-status={status} role="img" aria-label={labels[status]} title={labels[status]}>
    {status === 'generating' && <LoaderCircle aria-hidden="true" />}
    {status === 'approval' && <ClipboardCheck aria-hidden="true" />}
    {status === 'failed' && <TriangleAlert aria-hidden="true" />}
  </span>
}

export function ChatWorkspaceButton({ bookId, world, focused, onOpen }: {
  bookId: string; world: boolean; focused: boolean; onOpen: () => void
}) {
  const status = useChatStatus(bookId)
  const title = world ? 'World workspace' : 'Book workspace'
  return <IconButton className="chat-workspace-toggle" inert={focused} type="button" onClick={onOpen}
    aria-label={world ? 'Open World workspace' : 'Open book workspace'}
    aria-description={status && labels[status]} title={status ? `${title} · ${labels[status]}` : title}>
    <PanelRightOpen aria-hidden="true" />
    {status && <span className="chat-activity-dot" data-status={status} />}
  </IconButton>
}

type Ready = { chatId: string; title: string }

export function ChatResponseToast({ bookId, onOpen }: { bookId: string; onOpen: (chatId: string) => void }) {
  const [queue, setQueue] = useState<Ready[]>([])
  // Keep the timer independent of manuscript edits. Two simultaneous replies
  // each get their own three seconds, unless already opened via the chat list.
  const dismiss = useCallback(() => setQueue(current => current.slice(1)), [])
  useLayoutEffect(() => onResponseReady(event => {
    if (event.bookId === bookId) setQueue(current => [...current, event])
  }), [bookId])
  const ready = queue[0]
  const status = useChatStatus(bookId, ready?.chatId)
  useLayoutEffect(() => {
    if (ready && status !== 'unread') dismiss()
  }, [ready, status, dismiss])
  if (!ready || status !== 'unread') return null

  return <Toast key={ready.chatId} fixed variant="success" title="Response ready" duration={3000} onDismiss={dismiss}
    action={{ label: 'Open', onClick: () => { dismiss(); onOpen(ready.chatId) } }}>
    <span className="chat-ready-title">{ready.title}</span>
  </Toast>
}
