import { createWritingHistory } from './writing-history.ts'
import { readingProse } from '../placeholders/placeholders.ts'

export const pauseAfter = 5 * 60_000
export const expireAfter = 30 * 60_000

export type EditOrigin = 'writer' | 'ai' | 'external'
export type WritingSession = {
  lastEdit: number
  elapsedMs: number
  words: number
  aiWords: number
}

/** Use the same prose projection for the outline and all three writing totals. */
export function countWords(markdown: string) {
  const text = readingProse(markdown)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
  return countLiteralWords(text)
}

/** A public transcript is already plain text, including any markup-like dialogue. */
export function countLiteralWords(text: string) {
  return text.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length ?? 0
}

export function writingTime(session: WritingSession, now: number) {
  return session.elapsedMs + Math.min(pauseAfter, Math.max(0, now - session.lastEdit))
}

export function sessionWords(session: WritingSession | null, includeAI: boolean) {
  return session ? session.words + (includeAI ? session.aiWords : 0) : 0
}

function readSession(key: string, now: number) {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (data && [data.lastEdit, data.elapsedMs, data.words, data.aiWords].every(Number.isSafeInteger)
      && data.elapsedMs >= 0 && data.lastEdit <= now && now - data.lastEdit < expireAfter) {
      const { lastEdit, elapsedMs, words, aiWords } = data
      return { lastEdit, elapsedMs, words, aiWords } as WritingSession
    }
  } catch { /* Private browsing may disable storage. */ }
  return null
}

/** One tab-local session per book. Only numeric totals and a timestamp are stored. */
export function createWritingSession(bookId: string, clock = Date.now) {
  const key = 'arc.writing-session.v1.' + bookId
  const daily = createWritingHistory(bookId, pauseAfter)
  let current = readSession(key, clock())
  let previous: { text: string; words: number } | undefined
  const listeners = new Set<() => void>()
  function publish(next: WritingSession | null) {
    current = next
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next))
      else sessionStorage.removeItem(key)
    } catch { /* Keep the live counter usable even when storage is unavailable. */ }
    for (const listener of listeners) listener()
  }
  function reset() {
    daily.reset(clock())
    previous = undefined
    publish(null)
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    snapshot: () => current,
    history: daily.history,
    reset,
    expire() {
      if (current && clock() - current.lastEdit >= expireAfter) reset()
    },
    record(before: string, after: string, origin: EditOrigin, sceneId?: string) {
      if (origin === 'external' || before === after) return
      const now = clock()
      const old = current && now - current.lastEdit < expireAfter ? current : null
      const priorWords = previous?.text === before ? previous.words : countWords(before)
      previous = { text: after, words: countWords(after) }
      const delta = previous.words - priorWords
      if (sceneId) daily.record(now, sceneId, origin, delta, Boolean(old))
      publish({
        lastEdit: now,
        elapsedMs: old ? writingTime(old, now) : 0,
        words: (old?.words ?? 0) + (origin === 'writer' ? delta : 0),
        aiWords: (old?.aiWords ?? 0) + (origin === 'ai' ? delta : 0),
      })
    },
  }
}

export type SessionTracker = ReturnType<typeof createWritingSession>
