import type { PassageCitation } from './chat-passages'
import type { ChatMessageEntity } from './chat-service'

/** Resolve assistant links only against successful searches stored with this answer. */
export function answerPassageLinks(messages: ChatMessageEntity[], bookId: string) {
  const links = new Map<string, PassageCitation>()
  for (const message of messages) {
    if (message.role !== 'assistant' || message.bookId !== bookId) continue
    for (const execution of message.toolExecutions ?? []) {
      if (execution.name !== 'search_passages' || execution.ok === false) continue
      let result
      try { result = JSON.parse(execution.result) } catch { continue }
      if (result?.ok !== true || !Array.isArray(result.results)) continue
      for (const item of result.results) {
        if (item?.bookId !== bookId || typeof item.href !== 'string' || !item.href.startsWith('arc-passage:')) continue
        if (typeof item.sceneId !== 'string' || !item.sceneId || typeof item.sceneTitle !== 'string') continue
        if (typeof item.quote !== 'string' || !item.quote || !Number.isSafeInteger(item.from) || !Number.isSafeInteger(item.to)) continue
        if (item.from < 0 || item.to - item.from !== item.quote.length) continue
        links.set(item.href, item)
      }
    }
  }
  return links
}
