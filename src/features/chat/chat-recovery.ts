import { database } from '../../data/persistence'
import { chatHistorySignature } from './chat-history-guard'
import type { ChatEntity, ChatMessageEntity } from './chat-service'

type Progress = {
  responseId: string
  roundNumber: number
  historyLength: number
  historyChecksum: number
  content: string
  thoughts: string
}

const active = new Map<string, () => void>()
const recoveryKey = (bookId: string, chatId: string) => 'arc:chat-recovery:v1:' + JSON.stringify([bookId, chatId])

// Detect stale or damaged checkpoints synchronously, including during pagehide.
// Do not copy the full conversation or any provider credentials into storage.
function checksum(text: string) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash >>> 0
}

function storage() {
  // Without a Web Lock, only recover within this tab. An inactive/background
  // tab might still be streaming, so a time-based lease would be unsafe.
  try { return globalThis.navigator?.locks ? localStorage : sessionStorage } catch { return undefined }
}

function remove(key: string) {
  try { storage()?.removeItem(key) } catch { /* Browser storage is unavailable. */ }
}

export function clearChatRecovery(bookId: string, chatId: string) {
  const key = recoveryKey(bookId, chatId)
  active.get(key)?.()
  remove(key)
}

export function hasChatRecovery(bookId: string, chatId: string) {
  const key = recoveryKey(bookId, chatId)
  return active.has(key) || Boolean(read(key))
}

export function startRecovery(chat: ChatEntity, history: ChatMessageEntity[], responseId: string, roundNumber: number) {
  const key = recoveryKey(chat.bookId, chat.id)
  const progress: Progress = {
    responseId, roundNumber, historyLength: history.length,
    historyChecksum: checksum(chatHistorySignature(history)), content: '', thoughts: '',
  }
  let release: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let ownsStorage = false
  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (!ownsStorage || active.get(key) !== finish) return
    const payload = JSON.stringify(progress)
    try { storage()?.setItem(key, JSON.stringify({ payload, checksum: checksum(key + payload) })) }
    catch { /* Preserve the last successful checkpoint if quota is reached. */ }
  }
  function finish(keep = false) {
    if (keep) flush()
    clearTimeout(timer)
    globalThis.window?.removeEventListener('pagehide', flush)
    globalThis.document?.removeEventListener('visibilitychange', flush)
    if (active.get(key) === finish) {
      active.delete(key)
      if (ownsStorage && !keep) remove(key)
    }
    release?.()
  }
  active.get(key)?.()
  active.set(key, finish)
  globalThis.window?.addEventListener('pagehide', flush)
  globalThis.document?.addEventListener('visibilitychange', flush)
  if (globalThis.navigator?.locks) {
    // The browser releases the lock even on abrupt process termination.
    void navigator.locks.request(key, () => {
      if (active.get(key) !== finish) return
      ownsStorage = true
      flush()
      return new Promise<void>(resolve => { release = resolve })
    }).catch(() => { /* Storage restrictions should not interrupt generation. */ })
  } else {
    ownsStorage = true
    flush()
  }
  return {
    update(content: string, thoughts: string) {
      if (active.get(key) !== finish) return
      const first = !progress.content && !progress.thoughts
      progress.content = content
      progress.thoughts = thoughts
      if (first) flush()
      else timer ??= setTimeout(flush, 250)
    },
    finish: () => finish(),
    // Storage failure during normal completion must not leak the active lock.
    interrupt: () => finish(true),
  }
}

function read(key: string): Progress | undefined {
  try {
    const raw = storage()?.getItem(key)
    if (!raw) return
    const record = JSON.parse(raw)
    if (typeof record.payload !== 'string' || checksum(key + record.payload) !== record.checksum) return
    const data = JSON.parse(record.payload)
    if (typeof data.responseId === 'string' && Number.isSafeInteger(data.roundNumber) && data.roundNumber > 0
      && Number.isSafeInteger(data.historyLength) && data.historyLength >= 0
      && typeof data.content === 'string' && typeof data.thoughts === 'string') return data
  } catch { /* Ignore incomplete writes or unavailable storage. */ }
}

export async function recoverInterruptedChat(chat: ChatEntity): Promise<void> {
  const key = recoveryKey(chat.bookId, chat.id)
  if (active.has(key) || !read(key)) return
  async function restore() {
    const progress = read(key)
    if (!progress || active.has(key)) return
    const db = await database()
    const table = db.table('entities')
    // Verify history and insert together. A late commit or a concurrent
    // recovery must never create two copies of the interrupted turn.
    const restored = await db.transaction('rw', table, async () => {
      const current = await table.get(chat.id) as ChatEntity | undefined
      if (current?.type !== 'chat' || current.bookId !== chat.bookId) return false
      const rows = await table.where('parentId').equals(chat.id).toArray() as ChatMessageEntity[]
      const messages = rows.filter(row => row.type === 'chatMessage' && !row.parkedUnder && row.bookId === chat.bookId)
        .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
      const { historyLength, historyChecksum, responseId, roundNumber, content, thoughts } = progress
      if (messages.length < historyLength || checksum(chatHistorySignature(messages.slice(0, historyLength))) !== historyChecksum) return false
      if (messages.slice(historyLength).some(row => row.role !== 'assistant' || row.responseId !== responseId
        || !row.roundNumber || row.roundNumber >= roundNumber)) return false
      const now = Date.now()
      const reply: ChatMessageEntity = {
        id: 'chat-message-' + crypto.randomUUID(), type: 'chatMessage', parentId: current.id,
        bookId: chat.bookId, ...(current.worldId ? { worldId: current.worldId } : {}),
        role: 'assistant', order: rows.reduce((max, row) => Math.max(max, row.order ?? -1), -1) + 1, generationModel: current.model, createdAt: now, updatedAt: now,
        responseId, roundNumber, content, thoughts: thoughts || undefined, status: 'failed',
        generationError: 'The response was interrupted. Choose Regenerate answer to send a new request.',
      }
      await table.add(reply)
      await table.update(chat.id, { updatedAt: now, lastMessagePreview: content.trim().replace(/\s+/g, ' ').slice(0, 120) })
      return true
    })
    if (!active.has(key)) remove(key)
    if (restored) globalThis.window?.dispatchEvent(new CustomEvent('arc-chat-changed', { detail: { bookId: chat.bookId } }))
  }
  if (globalThis.navigator?.locks) {
    await navigator.locks.request(key, { ifAvailable: true }, lock => lock ? restore() : undefined)
  } else await restore()
}
