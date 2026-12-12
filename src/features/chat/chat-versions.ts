import { database, type ArcEntity } from '../../data/persistence'
import { answerProse, groupChatAnswers } from './chat-answer-groups'
import { chatHistoryPrefixMatches, chatHistorySignature } from './chat-history-guard'
import { activeMemory } from './chat-memory'
import { notifyChatChange, type ChatEntity, type ChatMessageEntity } from './chat-service'

export type ReplyVersion = { id: string; setId: string; model: string; createdAt: number; preview: string }

async function conversationRows(chat: ChatEntity) {
  const db = await database()
  const siblings: ArcEntity[] = await db.table('entities').where('parentId').equals(chat.id).toArray()
  return siblings.filter((row): row is ChatMessageEntity => row.type === 'chatMessage' && row.bookId === chat.bookId)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
}

export async function listReplyVersions(chat: ChatEntity): Promise<ReplyVersion[]> {
  const rows = await conversationRows(chat)
  if (!rows.some(row => row.versionSetId)) return []
  // Group each path separately. A continued answer can have rounds added after
  // a sibling was generated, and older messages may have no response ID.
  const paths = new Map<string | undefined, ChatMessageEntity[]>()
  for (const row of rows) {
    const path = paths.get(row.parkedUnder)
    if (path) path.push(row)
    else paths.set(row.parkedUnder, [row])
  }
  const previews = new Map<string, string>()
  for (const path of paths.values()) {
    for (const { id, messages } of groupChatAnswers(path)) {
      if (!messages[0].versionSetId) continue
      const prose = answerProse(messages).replace(/\s+/g, ' ')
      const fallback = messages.some(m => m.directImageRequest || m.imageGenerations?.length) ? 'Image'
        : messages.find(m => m.toolActivity?.length)?.toolActivity?.[0] || 'Tool response'
      previews.set(id, (prose || fallback).slice(0, 160))
    }
  }
  return rows.flatMap(row => row.versionSetId && previews.has(row.id) ? [{
    id: row.id, setId: row.versionSetId, model: row.generationModel || 'Model not recorded',
    createdAt: row.createdAt, preview: previews.get(row.id)!,
  }] : [])
}

type Change = { expected: ChatMessageEntity[]; generated: ChatMessageEntity[] } | { targetId: string }

// Only the selected path has no parkedUnder marker. When an earlier answer
// changes, its entire *active* suffix moves together. Already parked, nested
// alternatives keep their own markers and become reachable again on return.
async function replaceSuffix(chat: ChatEntity, firstId: string, change: Change): Promise<{ chat: ChatEntity; messages: ChatMessageEntity[] }> {
  const db = await database()
  const table = db.table('entities')
  const selected = await db.transaction('rw', table, async () => {
    const current = await table.get(chat.id) as ChatEntity | undefined
    if (current?.type !== 'chat' || current.bookId !== chat.bookId) throw new Error('Chat is no longer available.')
    const rows = await conversationRows(current)
    const active = rows.filter(row => !row.parkedUnder)
    const index = active.findIndex(row => row.id === firstId)
    const first = active[index]
    if (first?.role !== 'assistant' || !groupChatAnswers(active).some(group => group.id === firstId)) {
      throw new Error('Chat history changed. Reload the conversation and try again.')
    }
    const prefix = active.slice(0, index)
    const setId = first.versionSetId ?? firstId
    let incoming: ChatMessageEntity[]
    if ('generated' in change) {
      const { expected, generated } = change
      if (expected.length !== active.length || !chatHistoryPrefixMatches(expected, active) ||
        expected.some((row, i) => row.updatedAt !== active[i].updatedAt)) {
        throw new Error('Chat history changed. Reload the conversation and try again.')
      }
      if (!generated.length || generated.some(row => row.type !== 'chatMessage' || row.role !== 'assistant' ||
        row.parentId !== current.id || row.bookId !== current.bookId || row.status === 'failed' || row.status === 'stopped') ||
        groupChatAnswers(generated).length !== 1) {
        throw new Error('The regenerated answer is unavailable.')
      }
      const nextOrder = (rows.at(-1)?.order ?? -1) + 1
      incoming = generated.map((row, offset) => ({
        ...row, order: nextOrder + offset, generationModel: row.generationModel || chat.model,
        versionSetId: offset === 0 ? setId : undefined, parkedUnder: undefined, parkedMemory: undefined,
      }))
      for (const [i, row] of incoming.entries()) {
        if (row.continuation) row.continuation = {
          ...row.continuation, historySignature: chatHistorySignature([...prefix, ...incoming.slice(0, i + 1)]),
        }
      }
    } else {
      if (firstId === change.targetId) return { chat: current, messages: active }
      incoming = rows.filter(row => row.parkedUnder === change.targetId)
      const target = incoming[0]
      if (!first.versionSetId || target?.id !== change.targetId || target.role !== 'assistant' || target.versionSetId !== setId) {
        throw new Error('This reply version is no longer available.')
      }
    }

    const memory = activeMemory(active, current.chatMemory)
    const next = [...prefix, ...incoming]
    const chatMemory = activeMemory(next, incoming[0].parkedMemory) ?? activeMemory(next, memory)
    const parked = active.slice(index)
    for (const row of parked) row.parkedUnder = firstId
    first.versionSetId = setId
    first.parkedMemory = memory && memory.count > index ? memory : undefined
    for (const row of incoming) delete row.parkedUnder
    delete incoming[0].parkedMemory

    // Add new IDs rather than overwriting any existing message. A collision or
    // write failure rolls back the swap, including preview and memory changes.
    if ('generated' in change) await table.bulkAdd(incoming)
    else parked.push(...incoming)
    const updated = {
      ...current, chatMemory, updatedAt: Date.now(),
      lastMessagePreview: next.at(-1)!.content.trim().replace(/\s+/g, ' ').slice(0, 120),
    }
    await table.bulkPut([...parked, updated])
    return { chat: updated, messages: next }
  })
  notifyChatChange(chat.bookId)
  return selected
}

export function commitRegeneration(chat: ChatEntity, expected: ChatMessageEntity[], firstId: string, generated: ChatMessageEntity[]) {
  return replaceSuffix(chat, firstId, { expected, generated })
}

export function switchReplyVersion(chat: ChatEntity, firstId: string, targetId: string) {
  return replaceSuffix(chat, firstId, { targetId })
}
