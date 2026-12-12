import {
  abortChatGeneration, chatGenerationKey, ownsChatGeneration, releaseChatGeneration,
  type ChatGenerationOwner, type ChatGenerationOwners, type ChatGenerationPhase,
} from './chat-generation-owner'
import type { ChatEntity, ChatMessageEntity } from './chat-service'

type Status = 'generating' | 'unread' | 'approval' | 'failed'
type Outcome = 'ready' | 'approval' | 'failed' | 'stopped'
type ResponseReady = { bookId: string; chatId: string; title: string }
type LiveReply = {
  startedAt: number
  phase: ChatGenerationPhase
  progress: { round: number; limit: number }
  content: string
  thoughts: string
}

// Requests belong to conversations. Mounting a view attaches a reader, never a provider.
export const generationOwners: ChatGenerationOwners = new Map()
const live = new Map<string, LiveReply>()
const readers = new Set<string>()
const listeners = new Set<() => void>()
const ready = new Set<(event: ResponseReady) => void>()
type SelectedBranch = { chat: ChatEntity; messages: ChatMessageEntity[] }
type TurnListener = (message: ChatMessageEntity, branch?: SelectedBranch) => void
const turns = new Set<TurnListener>()
const states = new Map<string, Map<string, Status>>()

function notify() {
  listeners.forEach(listener => listener())
}

export function subscribeActivity(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function onResponseReady(listener: (event: ResponseReady) => void) {
  ready.add(listener)
  return () => { ready.delete(listener) }
}

export function onSavedTurn(listener: TurnListener) {
  turns.add(listener)
  return () => { turns.delete(listener) }
}

export function publishTurn(owner: ChatGenerationOwner, message: ChatMessageEntity, branch?: SelectedBranch) {
  if (ownsChatGeneration(generationOwners, owner)) turns.forEach(listener => listener(message, branch))
}

function statuses(bookId: string) {
  let book = states.get(bookId)
  if (book) return book
  book = new Map()
  try {
    const saved = JSON.parse(localStorage.getItem('arc:chat-status:' + bookId) ?? '{}')
    for (const [id, status] of Object.entries(saved)) {
      if (status === 'failed' || status === 'approval' || status === 'unread') book.set(id, status)
    }
  } catch { /* Continue with in-memory indicators. */ }
  states.set(bookId, book)
  return book
}

function mark(bookId: string, chatId: string, status?: Status) {
  const book = statuses(bookId)
  if (status) book.set(chatId, status)
  else book.delete(chatId)
  try {
    if (book.size) localStorage.setItem('arc:chat-status:' + bookId, JSON.stringify(Object.fromEntries(book)))
    else localStorage.removeItem('arc:chat-status:' + bookId)
  } catch { /* The running app still tracks unread responses. */ }
  notify()
}

export function liveReply(bookId: string, chatId: string) {
  return live.get(chatGenerationKey(bookId, chatId))
}

export function chatStatus(bookId: string, chatId?: string): Status | undefined {
  if (chatId) return liveReply(bookId, chatId) ? 'generating' : statuses(bookId).get(chatId)
  const book = statuses(bookId)
  const flags = new Set(book.values())
  if (flags.has('failed')) return 'failed'
  if (flags.has('approval')) return 'approval'
  for (const owner of generationOwners.values()) if (owner.bookId === bookId) return 'generating'
  if (flags.has('unread')) return 'unread'
}

export function watchChat(bookId: string, chatId: string) {
  const key = chatGenerationKey(bookId, chatId)
  readers.add(key)
  if (statuses(bookId).get(chatId) === 'unread') mark(bookId, chatId)
  return () => { readers.delete(key) }
}

export function clearReviewStatus(bookId: string, chatId: string) {
  const status = statuses(bookId).get(chatId)
  if (status === 'approval' || status === 'failed') mark(bookId, chatId)
}

export function beginReply(owner: ChatGenerationOwner) {
  const { bookId, chatId } = owner
  live.set(chatGenerationKey(bookId, chatId), {
    startedAt: Date.now(), phase: owner.phase, progress: { round: 0, limit: 8 }, content: '', thoughts: '',
  })
  mark(bookId, chatId)
}

export function updateReply(owner: ChatGenerationOwner, patch: Partial<LiveReply>) {
  const key = chatGenerationKey(owner.bookId, owner.chatId)
  const current = live.get(key)
  if (!current || !ownsChatGeneration(generationOwners, owner)) return
  live.set(key, { ...current, ...patch })
  notify()
}

export function finishReply(owner: ChatGenerationOwner, outcome: Outcome, title: string) {
  if (!releaseChatGeneration(generationOwners, owner)) return
  const { bookId, chatId } = owner
  const key = chatGenerationKey(bookId, chatId)
  live.delete(key)
  const unread = outcome === 'ready' && !readers.has(key)
  mark(bookId, chatId, unread ? 'unread' : outcome === 'approval' || outcome === 'failed' ? outcome : undefined)
  if (unread) ready.forEach(listener => listener({ bookId, chatId, title }))
}

function removeLiveReply(bookId: string, chatId: string) {
  abortChatGeneration(generationOwners, bookId, chatId)
  const key = chatGenerationKey(bookId, chatId)
  generationOwners.delete(key)
  live.delete(key)
}

export function forgetConversation(bookId: string, chatId: string) {
  removeLiveReply(bookId, chatId)
  mark(bookId, chatId)
}

export function forgetBookActivity(bookId: string, chatIds: string[]) {
  for (const id of chatIds) removeLiveReply(bookId, id)
  states.delete(bookId)
  try { localStorage.removeItem('arc:chat-status:' + bookId) } catch { /* Storage is disabled. */ }
  notify()
}
