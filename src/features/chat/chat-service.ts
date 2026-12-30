import { effectiveProvider, forTextProvider, isTextProvider, roleProvider, textProviders } from '../settings/provider-profiles.ts'
import { playTables } from '../../data/visual-novel-tables.ts'
import { projectBookLore } from '../scene-drafts/continuity.ts'
import { isPlayableMain } from '../scene-drafts/scene-format'
import { activeMemory, type ChatMemory } from './chat-memory'
import { moveMentions, validMentions, type ChatMention } from './chat-mentions'
import type { DiscussionPassage } from './discussion-passage'
import { commitAttachments, copySentAttachments, type AttachmentDraft, type SentAttachments } from '../images/chat-attachments'
import { forgetConversation } from './chat-activity'
import { clearChatRecovery } from './chat-recovery'
import { clearDraft, draftKey } from './chat-drafts'
import { normalizeThinkingEffort, type ThinkingEffort } from '../../shared/ai/thinking-effort'
import type { CharacterBoundary, CharacterChatConfig } from './character-chat'
import { getEffectiveLoreTypes } from '../codex/lore-types-service'
import { entityAvailableInBook, entityAvailableInOwner } from '../worlds/world-service'
import { resolveLoreType } from '../codex/lore-types'
import { updateBrainstormDraft, type ChatBrainstorm } from './chat-brainstorm'
import { normalizeChatRoundLimit, validateChatRoundLimit } from './chat-round-limit'
import { chatHistoryPrefixMatches, chatHistorySignature } from './chat-history-guard'
import type { NormalizedAssembledRequest, NormalizedRequestPart } from '../../shared/ai/prompt-composition'
import { editProposalDraft, type EditableProposal, type EditableProposalField, type ProposalDraft } from './chat-proposal-draft'
import type { ChatImageProposal, ImageJob } from '../images/image-generation-types'
import { loadAiSettings, type AiSettings } from '../../shared/ai/ai-settings'
import { clonePromptComposition, normalizePromptComposition, type PromptComposition } from '../../shared/ai/prompt-composition'
import { NOVELAI_DEFAULT_MODEL } from '../../shared/ai/novelai.ts'
import { getCachedModelCatalog } from '../../shared/ai/model-catalog'
import { FAKE_PROVIDER_MODEL } from '../../shared/ai/fake-provider'
import { KeyedAsyncQueue } from '../../shared/utils/keyed-async-queue'
import { transitionProposalList } from './chat-proposal-transition'
import { snapshotProposalListForFork } from './chat-fork-proposals'
import { resolveCharacterProfileComposition, resolveProfileSettings } from '../settings/settings-profiles'
import {
  database,
  deleteEntityTree,
  getBookAiSettings,
  getBookProfileSelections,
  getBookContextSettings,
  getEntity,
  isCodexEntryArchived,
  listEntitiesByBook,
  updateEntityAtomically,
  writeChatHistory,
  type ArcEntity,
  type BookEntity,
  type WorldEntity,
  type GenerationContextProfile,
} from '../../data/persistence'

export type ChatEntity = ArcEntity & {
  type: 'chat'
  chatMemory?: ChatMemory
  autoCompressHistory?: boolean
  bookId: string
  parentId: string
  title: string
  provider?: AiSettings['provider']
  model: string
  modelContextLength?: number
  effectiveContextLimit: string
  promptComposition: PromptComposition
  thinking: boolean
  thinkingEffort: ThinkingEffort
  contextProfile: GenerationContextProfile
  lastMessagePreview?: string
  skillNoteIds?: string[]
  character?: CharacterChatConfig
  directImageReferenceIds?: string[]
  maxModelRounds?: number
}

export type ChatMessageStatus = 'complete' | 'stopped' | 'failed' | 'limited' | 'waiting'
export type ChatToolExecution = {
  callId: string
  name: string
  arguments: string
  result: string
  ok?: boolean
}
export type ChatStoryPosition = { sceneId: string; loreOrderFingerprint?: string }
export type ChatContinuation = { storyPosition?: ChatStoryPosition; baseHistoryIds: string[]; historySignature: string; baseRequest?: NormalizedAssembledRequest; runtimeParts: NormalizedRequestPart[]; maxRounds: number; reason?: 'round-limit' | 'approval'; responseId?: string }
export type ChatCodexCreationStatus = 'proposed' | 'applying' | 'created' | 'rejected' | 'duplicate' | 'stale'
export type ChatCodexCreationProposal = ProposalDraft & {
  id: string
  title: string
  category: string
  typeId?: string
  content: string
  summary?: string
  status: ChatCodexCreationStatus
  createdAt: number
  appliedAt?: number
  entityId?: string
}
export type ChatEntityActionProposal = ProposalDraft & {
  id: string
  action: 'create_note' | 'rename' | 'delete' | 'set_codex_category' | 'update_metadata' | 'update_dependency' | 'update_triggers' | 'create_checkpoint' | 'update_checkpoint' | 'regenerate_summary' | 'update_author_plan'
  entityId?: string
  entityType: 'book' | 'note' | 'codexEntry' | 'act' | 'chapter' | 'scene'
  operation?: import('./chat-management-schema').ChatManagementOperation
  changes?: Array<{ field: string; before: string; after: string }>
  error?: string
  entityTitle: string
  newTitle?: string
  content?: string
  contentLength?: number
  previousCategory?: string
  category?: string
  typeId?: string
  expectedUpdatedAt?: number
  summary?: string
  status: 'proposed' | 'applying' | 'applied' | 'rejected' | 'stale'
  createdAt: number
  appliedAt?: number
}
export type ChatOutlineActionProposal = ProposalDraft & {
  id: string
  action: 'create' | 'rename' | 'move' | 'delete'
  entityId?: string
  entityType: 'act' | 'chapter' | 'scene'
  entityTitle: string
  newTitle?: string
  initialContent?: string
  expectedUpdatedAt?: number
  sourceParentId?: string
  sourceOrder?: number
  targetParentId?: string
  targetParentTitle?: string
  beforeId?: string
  beforeTitle?: string
  summary?: string
  status: 'proposed' | 'applying' | 'applied' | 'rejected' | 'stale'
  createdAt: number
  appliedAt?: number
}
export type ChatTextReplacement = { oldText: string; newText: string }
export type ChatDocumentEditProposal = ProposalDraft & {
  id: string
  entityId: string
  entityType: 'scene' | 'note' | 'codexEntry'
  entityTitle: string
  expectedUpdatedAt: number
  mode: 'text_replacements' | 'replace_document'
  edits?: ChatTextReplacement[]
  newContent?: string
  summary?: string
  status: 'proposed' | 'applying' | 'applied' | 'rejected' | 'stale'
  createdAt: number
  appliedAt?: number
}
type DirectImageClaim = { messageId: string; callId: string } & (
  | { jobId: string; proposalId?: never }
  | { proposalId: string; userMessageId: string; jobId?: never }
)
export type ChatMessageEntity = ArcEntity & {
  type: 'chatMessage'
  /** Only branch heads share a set. Every inactive row names its parked head. */
  versionSetId?: string
  parkedUnder?: string
  parkedMemory?: ChatMemory
  generationModel?: string
  discussion?: DiscussionPassage
  mentions?: ChatMention[]
  bookId: string
  parentId: string
  order: number
  role: 'user' | 'assistant'
  content: string
  thoughts?: string
  status?: ChatMessageStatus
  generationError?: string
  responseId?: string
  toolActivity?: string[]
  toolExecutions?: ChatToolExecution[]
  roundNumber?: number
  continuation?: ChatContinuation
  continuedAt?: number
  characterBoundary?: CharacterBoundary
  hasChatAttachments?: boolean
  directImageRequest?: DirectImageClaim
  directImageClaim?: DirectImageClaim
  imageGenerations?: ChatImageProposal[]
  brainstorms?: ChatBrainstorm[]
  documentEdits?: ChatDocumentEditProposal[]
  codexCreations?: ChatCodexCreationProposal[]
  outlineActions?: ChatOutlineActionProposal[]
  entityActions?: ChatEntityActionProposal[]
}

export type ChatModel = {
  id: string
  name?: string
  context_length?: number
}

const chatWriteQueue = new KeyedAsyncQueue()

function makeId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function notifyChatChange(bookId: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('arc-chat-changed', { detail: { bookId } }))
}

function copyProfile(profile: GenerationContextProfile): GenerationContextProfile {
  return {
    ...(profile.loreAtCurrentScene ? { loreAtCurrentScene: true } : {}),
    includeLastScene: profile.includeLastScene,
    includePreviousSceneWhenEmpty: profile.includePreviousSceneWhenEmpty,
    structuralIds: [...profile.structuralIds],
    noteIds: [...profile.noteIds],
    codexEntryIds: [...profile.codexEntryIds],
    summaryRange: profile.summaryRange,
  }
}

function profileForNewChat(profile: GenerationContextProfile) {
  const next = copyProfile(profile)
  const legacyUntouchedDefault = !next.includeLastScene
    && !next.includePreviousSceneWhenEmpty
    && !next.structuralIds.length
    && !next.noteIds.length
    && !next.codexEntryIds.length
    && next.summaryRange === 'none'
  if (legacyUntouchedDefault) next.includeLastScene = true
  return next
}

export async function listChats(bookId: string): Promise<ChatEntity[]> {
  const db = await database()
  const table = db.table('entities')
  return db.transaction('r', table, async () => {
    // Older Book chats may lack a parentId. Intersect index keys before
    // reading values so a sidebar refresh never loads the manuscript or turns.
    const [owner, localIds, chatIds]: [BookEntity | WorldEntity | undefined, string[], string[]] = await Promise.all([
      table.get(bookId),
      table.where('bookId').equals(bookId).primaryKeys(),
      table.where('type').equals('chat').primaryKeys(),
    ])
    if (owner?.type !== 'book' && owner?.type !== 'world') return []
    const conversations = new Set(chatIds)
    const rows: ArcEntity[] = await table.bulkGet(localIds.filter(id => conversations.has(id)))
    return rows.filter((row): row is ChatEntity => row?.type === 'chat' && entityAvailableInOwner(row, owner))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  })
}

export type ChatSearchMessage = Pick<ChatMessageEntity, 'id' | 'parentId' | 'role' | 'content' | 'createdAt'>

export async function listChatSearchMessages(bookId: string, chats: readonly ChatEntity[]): Promise<ChatSearchMessage[]> {
  const requested = chats.filter(chat => chat.bookId === bookId && chat.type === 'chat').map(chat => chat.id)
  if (!requested.length) return []
  const db = await database()
  const table = db.table('entities')
  return db.transaction('r', table, async () => {
    // The sidebar may still hold a deleted chat. Check ownership and scan only
    // the surviving parents within one snapshot, retaining just searchable text.
    const owner = await table.get(bookId) as BookEntity | WorldEntity | undefined
    if (owner?.type !== 'book' && owner?.type !== 'world') return []
    const parents: ArcEntity[] = await table.bulkGet(requested)
    const ids = parents.filter(row => row?.type === 'chat' && entityAvailableInOwner(row, owner)).map(row => row.id)
    if (!ids.length) return []
    const messages: ChatSearchMessage[] = []
    await table.where('parentId').anyOf(ids).each((row: ChatMessageEntity) => {
      if (row.type !== 'chatMessage' || !entityAvailableInOwner(row, owner) || row.parkedUnder ||
          (row.role !== 'user' && row.role !== 'assistant') || !row.content) return
      const { id, parentId, role, content, createdAt } = row
      messages.push({ id, parentId, role, content, createdAt })
    })
    // The prior bookId index visited equal timestamps in primary-key order.
    return messages.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  })
}

export async function getChat(chatId: string): Promise<ChatEntity | undefined> {
  const entity = await getEntity<ArcEntity>(chatId)
  if (entity?.type !== 'chat') return undefined
  const chat = entity as ChatEntity
  const compositionNeedsNormalization = !chat.promptComposition || !Array.isArray(chat.promptComposition.predefinedMessages)
  const limitNeedsMigration = typeof chat.effectiveContextLimit !== 'string'
  const roundsNeedMigration = chat.maxModelRounds !== normalizeChatRoundLimit(chat.maxModelRounds)
  const effortNeedsMigration = chat.thinkingEffort !== normalizeThinkingEffort(chat.thinkingEffort)
  if (chat.provider !== undefined && !isTextProvider(chat.provider)) throw new Error('Invalid chat provider.')
  if (chat.provider && !compositionNeedsNormalization && !limitNeedsMigration && !roundsNeedMigration && !effortNeedsMigration) return chat
  return chatWriteQueue.run(chatId, () => updateEntityAtomically<ChatEntity>(chatId, (current) => {
    if (current.type !== 'chat') throw new Error('Chat is no longer available.')
    const currentCompositionNeedsNormalization = !current.promptComposition || !Array.isArray(current.promptComposition.predefinedMessages)
    const currentLimitNeedsMigration = typeof current.effectiveContextLimit !== 'string'
    if (current.provider && !currentCompositionNeedsNormalization && !currentLimitNeedsMigration && current.maxModelRounds === normalizeChatRoundLimit(current.maxModelRounds) && current.thinkingEffort === normalizeThinkingEffort(current.thinkingEffort)) return current
    return {
      ...current,
      // Legacy chats used the device default, independent of later role choices.
      provider: current.provider ?? loadAiSettings().provider,
      maxModelRounds: normalizeChatRoundLimit(current.maxModelRounds),
      thinkingEffort: normalizeThinkingEffort(current.thinkingEffort),
      promptComposition: normalizePromptComposition(current.promptComposition),
      effectiveContextLimit: currentLimitNeedsMigration ? '' : current.effectiveContextLimit,
    }
  }))
}

type NewChatOptions = { character: CharacterChatConfig; promptComposition?: PromptComposition; contextProfile: GenerationContextProfile } | { contextSourceChatId: string }

export async function createChat(bookId: string, title = 'New chat', role: 'chat' | 'character' = 'chat', initial?: NewChatOptions): Promise<ChatEntity> {
  const { chat } = await createChatWithContextSource(bookId, title, role, initial)
  return chat
}

export async function createChatWithContextSource(bookId: string, title = 'New chat', role: 'chat' | 'character' = 'chat', initial?: NewChatOptions) {
  const initialSnapshot = initial && 'character' in initial ? structuredClone(initial) : undefined
  if (initialSnapshot && role !== 'character') throw new Error('Character configuration requires the Character role.')
  const contextSourceChatId = initial && 'contextSourceChatId' in initial ? initial.contextSourceChatId : undefined
  const defaults = loadAiSettings()
  const [catalogSettings, contextSettings, selections] = await Promise.all([
    getBookAiSettings(bookId, defaults.favorites),
    getBookContextSettings(bookId),
    getBookProfileSelections(bookId),
  ])
  // Resolve role parameters and preset content without an intervening await. Catalog metadata
  // may be book-local, but a concurrent profile save must not produce a hybrid role snapshot.
  const settings = resolveProfileSettings(selections, loadAiSettings().favorites)
  for (const modelRole of ['main', 'chat', 'character'] as const) {
    if (roleProvider(settings, modelRole) === roleProvider(catalogSettings, modelRole) && settings[`${modelRole}Model`] === catalogSettings[`${modelRole}Model`]) settings[`${modelRole}ModelContextLength`] = catalogSettings[`${modelRole}ModelContextLength`]
  }
  const model = role === 'character' ? settings.characterModel : settings.chatModel
  const provider = effectiveProvider(settings, role)
  const effort = role === 'character' ? settings.characterThinkingEffort : settings.chatThinkingEffort
  const composition = role === 'character' ? resolveCharacterProfileComposition(selections) : settings.promptCompositions.assistant
  const now = Date.now()
  const chat: ChatEntity = {
    id: makeId('chat'),
    type: 'chat',
    bookId,
    parentId: bookId,
    title,
    provider,
    model: model.trim() || settings.mainModel,
    modelContextLength: model.trim() ? (role === 'character' ? settings.characterModelContextLength : settings.chatModelContextLength) : settings.mainModelContextLength,
    effectiveContextLimit: model.trim() ? '' : settings.mainEffectiveContextLimit,
    promptComposition: clonePromptComposition(initialSnapshot?.promptComposition ?? composition),
    thinking: provider === 'deepseek' || effort !== 'default',
    thinkingEffort: effort,
    maxModelRounds: normalizeChatRoundLimit(role === 'character' ? settings.characterMaxModelRounds : settings.chatMaxModelRounds),
    skillNoteIds: [],
    contextProfile: initialSnapshot ? copyProfile(initialSnapshot.contextProfile) : profileForNewChat(contextSettings.profiles.chat),
    ...(initialSnapshot ? { character: initialSnapshot.character } : {}),
    createdAt: now,
    updatedAt: now,
  }
  const db = await database()
  const generated = chat.character?.participants.some(item => item.entryId.startsWith('vn-'))
  const tables = generated ? [db.table('entities'), ...playTables(db)] : [db.table('entities')]
  const contextSourceTitle = await db.transaction('rw', tables, async () => {
    const book = await db.table('entities').get(bookId) as BookEntity | WorldEntity | undefined
    if (!book || !['book', 'world'].includes(book.type)) throw new Error('This workspace owner no longer exists.')
    let sourceTitle: string | undefined
    if (role === 'chat') {
      // Read the source under the insertion lock so a completed Context save is
      // inherited exactly, including deliberately cleared selections.
      const rows = await db.table('entities').where('bookId').equals(bookId).toArray() as ArcEntity[]
      const previousChats = rows.filter((row): row is ChatEntity => row.type === 'chat' && !row.character)
        .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
      const source = previousChats.find(previous => previous.id === contextSourceChatId) ?? previousChats[0]
      if (source) {
        chat.contextProfile = copyProfile(source.contextProfile)
        sourceTitle = source.title
      }
    }
    if (book.type === 'world') {
      if (role === 'character' || chat.character) throw new Error('Character Chat requires a Book story position.')
      chat.worldId = bookId
      chat.contextProfile = { ...chat.contextProfile, includeLastScene: false, includePreviousSceneWhenEmpty: false, loreAtCurrentScene: false, structuralIds: [], summaryRange: 'none' }
    }
    if (chat.character) {
      // A promotion between picking a participant and saving the chat can
      // revoke that character. Resolve discoveries again under the write lock.
      const discoveries = generated ? await projectBookLore([], bookId, chat.character.cutoff.sceneId) : []
      for (const participant of chat.character.participants) {
        const entry = await db.table('entities').get(participant.entryId)
          ?? discoveries.find(row => row.id === participant.entryId)
        if (entry?.type !== 'codexEntry' || !entityAvailableInBook(entry, book.type === 'book' ? book : undefined) || entry.archivedAt || (entry.typeId !== 'lore-character' && entry.roleplayParticipant !== true)) throw new Error('A selected character is no longer available.')
      }
      const cutoff = chat.character.cutoff, scene = await db.table('entities').get(cutoff.sceneId)
      if (cutoff.bookId !== bookId || scene?.type !== 'scene' || scene.bookId !== bookId || !Number.isInteger(cutoff.position) || cutoff.position! < 0 || cutoff.position! > (isPlayableMain(scene) ? 0 : String(scene.content ?? '').length)) throw new Error('The selected character-chat position changed. Choose it again.')
    }
    await db.table('entities').add(chat)
    return sourceTitle
  })
  notifyChatChange(bookId)
  return { chat, contextSourceTitle }
}

export async function updateChat(chatId: string, patch: Partial<Pick<ChatEntity, 'autoCompressHistory' | 'title' | 'provider' | 'model' | 'modelContextLength' | 'effectiveContextLimit' | 'promptComposition' | 'thinking' | 'thinkingEffort' | 'contextProfile' | 'lastMessagePreview' | 'maxModelRounds' | 'skillNoteIds' | 'directImageReferenceIds'>>): Promise<ChatEntity> {
  if ('provider' in patch && (!isTextProvider(patch.provider) || !patch.model?.trim())) throw new Error('Select a chat provider and model together.')
  if (patch.maxModelRounds !== undefined) validateChatRoundLimit(patch.maxModelRounds)
  const patchSnapshot = {
    ...patch,
    ...(patch.thinkingEffort !== undefined ? { thinkingEffort: normalizeThinkingEffort(patch.thinkingEffort) } : {}),
    ...(patch.skillNoteIds ? { skillNoteIds: [...new Set(patch.skillNoteIds)] } : {}),
    ...(patch.promptComposition ? { promptComposition: clonePromptComposition(patch.promptComposition) } : {}),
    ...(patch.contextProfile ? { contextProfile: copyProfile(patch.contextProfile) } : {}),
  }
  return chatWriteQueue.run(chatId, async () => {
    const next = await updateEntityAtomically<ChatEntity>(chatId, (current) => {
      if (current.type !== 'chat') throw new Error('Chat is no longer available.')
      return {
        ...current,
        ...patchSnapshot,
        contextProfile: patchSnapshot.contextProfile ? copyProfile(patchSnapshot.contextProfile) : current.contextProfile,
        updatedAt: Date.now(),
      }
    })
    notifyChatChange(next.bookId)
    return next
  })
}

export function saveChatMemory(source: ChatEntity, memory?: ChatMemory, automatic = false) {
  return chatWriteQueue.run(source.id, async () => {
    const db = await database()
    const saved = await db.transaction('rw', db.table('entities'), async () => {
      const current = await getEntity<ChatEntity>(source.id)
      if (!current || current.type !== 'chat' || current.bookId !== source.bookId ||
        (automatic && !current.autoCompressHistory) ||
        JSON.stringify(current.chatMemory) !== JSON.stringify(source.chatMemory) ||
        (memory && !activeMemory(await listChatMessages(source.bookId, source.id), memory))) {
        throw new Error('Chat history or memory changed. Review the conversation and try again.')
      }
      return updateEntityAtomically<ChatEntity>(source.id, item => ({
        ...item, chatMemory: memory, ...(!memory ? { autoCompressHistory: false } : {}), updatedAt: Date.now(),
      }))
    })
    notifyChatChange(saved.bookId)
    return saved
  })
}

export async function setChatArticleIncluded(chatId: string, articleId: string, include: boolean): Promise<ChatEntity> {
  return chatWriteQueue.run(chatId, async () => {
    const db = await database()
    const next = await db.transaction('rw', db.table('entities'), async () => {
      const chat = await getEntity<ChatEntity>(chatId)
      if (!chat || chat.type !== 'chat' || chat.character) throw new Error('This Chat is no longer available for article context.')
      if (include) {
        const entries = await listEntitiesByBook(chat.bookId, 'codexEntry')
        if (!entries.some(entry => entry.id === articleId && entry.type === 'codexEntry' && !isCodexEntryArchived(entry))) throw new Error('This article is not available in this workspace.')
      }
      return updateEntityAtomically<ChatEntity>(chatId, current => {
        const ids = new Set(current.contextProfile.codexEntryIds)
        if (include) ids.add(articleId); else ids.delete(articleId)
        return { ...current, contextProfile: { ...current.contextProfile, codexEntryIds: [...ids] }, updatedAt: Math.max(Date.now(), current.updatedAt + 1) }
      })
    })
    notifyChatChange(next.bookId)
    return next
  })
}

export async function saveChatContextProfile(chatId: string, profile: GenerationContextProfile) {
  return updateChat(chatId, { contextProfile: copyProfile(profile) })
}

export async function resetChatPromptComposition(chatId: string) {
  const chat = await getChat(chatId)
  if (!chat) throw new Error('Chat is no longer available.')
  if (chat.character) {
    const selections = await getBookProfileSelections(chat.bookId)
    return updateChat(chatId, { promptComposition: resolveCharacterProfileComposition(selections) })
  }
  const settings = await getChatBookAiSettings(chat.bookId)
  return updateChat(chatId, { promptComposition: clonePromptComposition(settings.promptCompositions.assistant) })
}

export async function deleteChat(chatId: string) {
  const chat = await getChat(chatId)
  if (!chat) return
  await deleteEntityTree(chatId)
  forgetConversation(chat.bookId, chatId)
  clearChatRecovery(chat.bookId, chatId)
  clearDraft(draftKey(chat.bookId, chatId))
  notifyChatChange(chat.bookId)
}

// History guards run before saving each tool round. Read only this conversation,
// including its parked rows for pruning, without materializing the rest of the book.
async function chatRows(bookId: string, chatId: string): Promise<ChatMessageEntity[]> {
  const db = await database()
  const table = db.table('entities')
  return db.transaction('r', table, () => table.bulkGet([bookId, chatId]).then(([owner, chat]: [BookEntity | WorldEntity | undefined, ChatEntity | undefined]) => {
    if (!owner || !['book', 'world'].includes(owner.type) || chat?.type !== 'chat' || !entityAvailableInOwner(chat, owner)) return []
    return table.where('parentId').equals(chatId).toArray().then((rows: ArcEntity[]) =>
      rows.filter((row: ArcEntity): row is ChatMessageEntity => row.type === 'chatMessage' && entityAvailableInOwner(row, owner)))
  }))
}

export async function listChatMessages(bookId: string, chatId: string): Promise<ChatMessageEntity[]> {
  return (await chatRows(bookId, chatId)).filter(row => !row.parkedUnder)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
}

async function touchFromMessages(bookId: string, chatId: string) {
  await chatWriteQueue.run(chatId, async () => {
    const messages = await listChatMessages(bookId, chatId)
    const last = messages[messages.length - 1]
    const next = await updateEntityAtomically<ChatEntity>(chatId, (current) => {
      if (current.type !== 'chat' || current.bookId !== bookId) throw new Error('Chat is no longer available.')
      return withPreview(current, last?.content ?? '')
    })
    notifyChatChange(next.bookId)
  })
}

function withPreview(current: ChatEntity, content: string, autoTitle?: string): ChatEntity {
  const preview = content.trim().replace(/\s+/g, ' ').slice(0, 120)
  return {
    ...current,
    ...(autoTitle && current.title === 'New chat' ? { title: autoTitle } : {}),
    lastMessagePreview: preview,
    updatedAt: Date.now(),
  }
}

type MessageExtras = Pick<ChatMessageEntity, 'mentions' | 'discussion' | 'thoughts' | 'status' | 'generationError' | 'responseId' | 'toolActivity' | 'toolExecutions' | 'roundNumber' | 'continuation' | 'continuedAt' | 'documentEdits' | 'codexCreations' | 'outlineActions' | 'entityActions' | 'imageGenerations' | 'brainstorms' | 'characterBoundary'>

export function prepareChatMessage(chat: ChatEntity, role: ChatMessageEntity['role'], content: string, extra: MessageExtras = {}): ChatMessageEntity {
  const now = Date.now()
  const message: ChatMessageEntity = {
    id: makeId('chat-message'),
    type: 'chatMessage',
    bookId: chat.bookId,
    ...(chat.worldId ? { worldId: chat.worldId } : {}),
    parentId: chat.id,
    order: 0,
    role,
    content,
    ...(role === 'assistant' ? { generationModel: chat.model } : {}),
    ...(role === 'user' && extra.mentions?.length ? { mentions: validMentions(content, extra.mentions) } : {}),
    ...(role === 'user' && extra.discussion && !chat.worldId && !chat.character && extra.discussion.bookId === chat.bookId
      ? { discussion: structuredClone(extra.discussion) } : {}),
    thoughts: extra.thoughts,
    status: extra.status ?? 'complete',
    generationError: extra.generationError,
    responseId: extra.responseId,
    toolActivity: extra.toolActivity ? [...extra.toolActivity] : undefined,
    toolExecutions: extra.toolExecutions ? structuredClone(extra.toolExecutions) : undefined,
    roundNumber: extra.roundNumber,
    characterBoundary: extra.characterBoundary ? structuredClone(extra.characterBoundary) : undefined,
    continuation: extra.continuation ? structuredClone(extra.continuation) : undefined,
    continuedAt: extra.continuedAt,
    brainstorms: extra.brainstorms ? structuredClone(extra.brainstorms) : undefined,
    imageGenerations: extra.imageGenerations?.map((proposal) => ({ ...proposal })),
    documentEdits: extra.documentEdits?.map((proposal) => ({ ...proposal, edits: proposal.edits?.map((edit) => ({ ...edit })) })),
    codexCreations: extra.codexCreations?.map((proposal) => ({ ...proposal })),
    outlineActions: extra.outlineActions?.map((proposal) => ({ ...proposal })),
    entityActions: extra.entityActions?.map((proposal) => ({ ...proposal })),
    createdAt: now,
    updatedAt: now,
  }
  return message
}

export class ChatHistoryChangedError extends Error {
  constructor() {
    super('Chat history changed. Reload the conversation before trying again.')
  }
}

// Caller holds the entities write lock and supplies this conversation's siblings.
export function assertChatAppendHistory(expected: ChatMessageEntity[], siblings: ArcEntity[], bookId: string) {
  const active = siblings.filter((row): row is ChatMessageEntity =>
    row.type === 'chatMessage' && row.bookId === bookId && !row.parkedUnder)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  if (active.length !== expected.length || !chatHistoryPrefixMatches(expected, active)) {
    throw new ChatHistoryChangedError()
  }
}

export async function createChatMessage(chat: ChatEntity, role: ChatMessageEntity['role'], content: string, extra: MessageExtras = {},
  attachments?: { draft: AttachmentDraft; selection: SentAttachments },
  expectedHistory?: ChatMessageEntity[],
): Promise<ChatMessageEntity> {
  const message = prepareChatMessage(chat, role, content, extra)
  const db = await database()
  // The composer can acknowledge the submission only once the turn and preview
  // have both committed. A failed metadata update must roll back the insert.
  await chatWriteQueue.run(chat.id, () => db.transaction('rw', db.table('entities'), db.table('meta'), async () => {
    const current = await db.table('entities').get(chat.id) as ChatEntity | undefined
    if (current?.type !== 'chat' || current.bookId !== chat.bookId) {
      if (expectedHistory) throw new ChatHistoryChangedError()
      throw new Error('The Chat owner changed or no longer exists.')
    }
    const siblings = await db.table('entities').where('parentId').equals(chat.id).toArray() as ArcEntity[]
    // Another tab can change the active path during preflight or streaming.
    // Compare the same snapshot used for ordering before consuming any draft.
    if (expectedHistory) assertChatAppendHistory(expectedHistory, siblings, current.bookId)
    message.order = siblings.filter(row => row.type === 'chatMessage').reduce((maximum, row) => Math.max(maximum, Number(row.order ?? -1)), -1) + 1
    if (attachments) {
      if (role !== 'user' || attachments.draft.bookId !== chat.bookId || attachments.draft.chatId !== chat.id) throw new Error('These attachments belong to another conversation.')
      await commitAttachments(attachments.draft, message.id, attachments.selection)
      message.hasChatAttachments = true
    }
    await db.table('entities').add(message)
    const title = role === 'user' && chat.title === 'New chat' ? content.trim().replace(/\s+/g, ' ').slice(0, 54) : undefined
    await db.table('entities').put(withPreview(current, content, title))
  }))
  notifyChatChange(chat.bookId)
  return message
}

export async function updateChatMessage(messageId: string, patch: Partial<Pick<ChatMessageEntity, 'content' | 'thoughts' | 'status' | 'generationError' | 'responseId' | 'toolActivity' | 'toolExecutions' | 'roundNumber' | 'continuation' | 'continuedAt' | 'documentEdits' | 'codexCreations' | 'outlineActions' | 'entityActions' | 'imageGenerations' | 'brainstorms' | 'characterBoundary'>>): Promise<ChatMessageEntity> {
  const snapshot = structuredClone(patch)
  const next = await updateEntityAtomically<ChatMessageEntity>(messageId, current => {
    if (current.type !== 'chatMessage') throw new Error('Message is no longer available.')
    const updated = { ...current, ...snapshot, updatedAt: Date.now() }
    if (current.mentions && snapshot.content !== undefined) updated.mentions = moveMentions(current.content, snapshot.content, current.mentions)
    return updated
  })
  await touchFromMessages(next.bookId, next.parentId)
  return next
}

export async function saveChatBrainstormDraft(bookId: string, chatId: string, messageId: string, value: ChatBrainstorm) {
  const snapshot = structuredClone(value)
  let saved: ChatBrainstorm | undefined
  await updateEntityAtomically<ChatMessageEntity>(messageId, current => {
    if (current.type !== 'chatMessage' || current.bookId !== bookId || current.parentId !== chatId) throw new Error('The original chat is no longer available.')
    const original = current.brainstorms?.find(item => item.id === snapshot.id)
    if (!original) throw new Error('This brainstorm is no longer available.')
    saved = updateBrainstormDraft(original, snapshot)
    return { ...current, brainstorms: current.brainstorms!.map(item => item.id === saved!.id ? saved! : item), updatedAt: Date.now() }
  })
  notifyChatChange(bookId)
  return saved!
}

export async function markChatBrainstormSubmitted(bookId: string, chatId: string, messageId: string, brainstormId: string, text: string) {
  await updateEntityAtomically<ChatMessageEntity>(messageId, current => {
    if (current.type !== 'chatMessage' || current.bookId !== bookId || current.parentId !== chatId) throw new Error('The original chat is no longer available.')
    return { ...current, brainstorms: current.brainstorms?.map(item => item.id === brainstormId ? { ...item, submittedText: text } : item), updatedAt: Date.now() }
  })
}

export async function claimChatContinuation(bookId: string, chatId: string, messageId: string) {
  const db = await database()
  return db.transaction('rw', db.table('entities'), async () => {
    const message = await db.table('entities').get(messageId) as ChatMessageEntity | undefined
    if (!message || message.type !== 'chatMessage' || message.bookId !== bookId || message.parentId !== chatId || !message.continuation || message.continuedAt) throw new Error('This continuation is no longer available.')
    const history = (await listChatMessages(bookId, chatId))
    if (history.at(-1)?.id !== messageId || chatHistorySignature(history) !== message.continuation.historySignature) throw new Error('Chat history changed. Continue is available only from the unchanged latest response.')
    await db.table('entities').update(messageId, { continuedAt: Date.now(), ...(message.status === 'waiting' ? { status: 'complete' } : {}) })
    return { history, continuation: structuredClone(message.continuation) }
  })
}

export async function saveChatProposalDraft(bookId: string, chatId: string, messageId: string, field: EditableProposalField, proposalId: string, values: Record<string, string>, expectedRevision: number) {
  const types = await getEffectiveLoreTypes(bookId)
  const snapshot = structuredClone(values)
  const next = await updateEntityAtomically<ChatMessageEntity>(messageId, current => {
    if (current.type !== 'chatMessage' || current.bookId !== bookId || current.parentId !== chatId) throw new Error('The original chat is no longer available.')
    const proposals = current[field] as EditableProposal[] | undefined
    const selected = proposals?.find(proposal => proposal.id === proposalId)
    if (!selected) throw new Error('This proposal is no longer available.')
    const edited = editProposalDraft(field, selected, snapshot, expectedRevision, types)
    if ('category' in edited) { const type = resolveLoreType(types, edited.typeId ?? edited.category ?? ''); if (!type) throw new Error('This lore type is no longer available.'); if ('typeId' in selected && selected.typeId) edited.typeId = type.id; edited.category = type.name }
    return { ...current, [field]: proposals!.map(proposal => proposal.id === proposalId ? edited : proposal), updatedAt: Date.now() }
  })
  notifyChatChange(bookId)
  return next
}

export type ChatProposalField = 'documentEdits' | 'codexCreations' | 'outlineActions' | 'entityActions' | 'imageGenerations'
type AnyChatProposal = ChatImageProposal | ChatDocumentEditProposal | ChatCodexCreationProposal | ChatOutlineActionProposal | ChatEntityActionProposal

export async function transitionChatMessageProposal(
  messageId: string,
  field: ChatProposalField,
  proposalId: string,
  allowedStatuses: readonly string[] | null,
  patch: Partial<AnyChatProposal>,
  touchChat = true,
): Promise<{ message: ChatMessageEntity; proposal: AnyChatProposal; changed: boolean }> {
  let selected: AnyChatProposal | undefined
  let changed = false
  const next = await updateEntityAtomically<ChatMessageEntity>(messageId, (current) => {
    if (current.type !== 'chatMessage') throw new Error('Message is no longer available.')
    const proposals = (current[field] ?? []) as AnyChatProposal[]
    const result = transitionProposalList(proposals, proposalId, allowedStatuses, patch)
    selected = result.proposal
    changed = result.changed
    return result.changed
      ? { ...current, [field]: result.proposals, updatedAt: Date.now() } as ChatMessageEntity
      : current
  })
  if (!selected) throw new Error('That proposal is no longer available.')
  if (changed && touchChat) await touchFromMessages(next.bookId, next.parentId)
  return { message: next, proposal: selected, changed }
}

export async function claimChatMessageProposal(messageId: string, field: ChatProposalField, proposalId: string) {
  const result = await transitionChatMessageProposal(messageId, field, proposalId, ['proposed'], { status: 'applying' })
  if (!result.changed) throw new Error(`This proposal is already ${result.proposal.status}.`)
  return result
}

function collectRemovedMessages(rows: ChatMessageEntity[], pending: ChatMessageEntity[]) {
  // Only the active suffix is targeted. Walk sibling versions and their parked
  // descendants when their branching point itself is being removed.
  const related = new Map<string, ChatMessageEntity[]>()
  for (const row of rows) {
    for (const key of [row.versionSetId, row.parkedUnder]) {
      if (!key) continue
      const children = related.get(key) ?? []
      children.push(row)
      related.set(key, children)
    }
  }
  const removed = new Set<string>()
  while (pending.length) {
    const row = pending.pop()!
    if (removed.has(row.id)) continue
    removed.add(row.id)
    for (const key of [row.id, row.versionSetId]) {
      if (!key) continue
      for (const child of related.get(key) ?? []) pending.push(child)
      related.delete(key)
    }
  }
  return removed
}

type HistoryEdit = { id: string; content: string; regenerate: boolean }

async function changeHistory(bookId: string, chatId: string, order: number, expected?: ChatMessageEntity[], edit?: HistoryEdit) {
  const { chat, messages } = await chatWriteQueue.run(chatId, () => writeChatHistory(async db => {
    const table = db.table('entities')
    const current = await table.get(chatId) as ChatEntity | undefined
    const rows = await chatRows(bookId, chatId)
    const active = rows.filter(row => !row.parkedUnder).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    // An order is not an identity: another tab may have switched branches or
    // appended a turn since the user confirmed the cut.
    const index = active.findIndex(row => row.order === order)
    if (current?.type !== 'chat' || current.bookId !== bookId || index < 0 ||
        (edit && active[index].id !== edit.id) || active[index + 1]?.order === order ||
        (expected && (expected.length !== active.length || !chatHistoryPrefixMatches(expected, active) ||
          expected.some((row, i) => row.updatedAt !== active[i].updatedAt || row.versionSetId !== active[i].versionSetId)))) {
      throw new Error('Chat history changed. Reload the conversation and try again.')
    }
    if (edit) {
      const target = active[index]
      if (edit.regenerate && target.role !== 'user') throw new Error('Only a user message can regenerate its reply.')
      if (target.mentions) target.mentions = moveMentions(target.content, edit.content, target.mentions)
      target.content = edit.content
      target.updatedAt = Date.now()
      await table.put(target)
    }
    const keep = edit ? (edit.regenerate ? index + 1 : active.length) : index
    const messages = active.slice(0, keep)
    const removed = keep < active.length ? collectRemovedMessages(rows, active.slice(keep)) : new Set<string>()
    if (messages.some(row => removed.has(row.id))) throw new Error('Invalid branch links overlap messages that must be kept.')
    const chat = withPreview(current, messages.at(-1)?.content ?? '')
    chat.chatMemory = activeMemory(messages, current.chatMemory)
    return { chat, messages, removedIds: [...removed] }
  }))
  notifyChatChange(bookId)
  return { chat, messages }
}

export function deleteMessageAndFollowing(bookId: string, chatId: string, order: number, expected?: ChatMessageEntity[]) {
  return changeHistory(bookId, chatId, order, expected)
}

export function editChatMessage(message: ChatMessageEntity, expected: ChatMessageEntity[], content: string, regenerate: boolean) {
  return changeHistory(message.bookId, message.parentId, message.order, expected, { id: message.id, content, regenerate })
}

export async function forkChat(selected: ChatEntity, throughOrder: number): Promise<ChatEntity> {
  const db = await database()
  const entities = db.table('entities')
  // Capture the active branch and its device-local images under the same lock.
  // An attachment write failure must roll back the entire fork.
  const fork = await db.transaction('rw', entities, db.table('imageJobs'), db.table('galleryImages'), db.table('meta'), async () => {
    const source = await entities.get(selected.id) as ChatEntity | undefined
    const owner = await entities.get(selected.bookId) as BookEntity | WorldEntity | undefined
    if (source?.type !== 'chat' || source.bookId !== selected.bookId || source.worldId !== selected.worldId ||
        !owner || !['book', 'world'].includes(owner.type) || !entityAvailableInOwner(source, owner)) {
      throw new Error('The original conversation is no longer available.')
    }
    const messages = (await listChatMessages(source.bookId, source.id)).filter(message => message.order <= throughOrder)
    if (throughOrder >= 0 && messages.at(-1)?.order !== throughOrder) throw new Error('The selected reply is no longer on the active branch.')
    const now = Date.now()
    const copy = withPreview({
      ...source,
      chatMemory: undefined, autoCompressHistory: false,
      id: makeId('chat'),
      title: `${source.title} — fork`,
      promptComposition: clonePromptComposition(source.promptComposition),
      contextProfile: copyProfile(source.contextProfile),
      createdAt: now,
    }, messages.at(-1)?.content ?? '')
    await entities.add(copy)
    const messageIds = new Map(messages.map(row => [row.id, makeId('chat-message')]))
    const jobIds = new Map<string, string>()
    const jobs: ImageJob[] = await db.table('imageJobs').where('chatId').equals(source.id).toArray()
    for (const job of jobs) {
      // Only link kept originals. Never clone a queued request, retry or worker ticket.
      const messageId = job.messageId && messageIds.get(job.messageId)
      if (!messageId || job.bookId !== source.bookId || job.status !== 'completed' || job.decision !== 'kept' ||
          job.hiddenInChat || !job.assetId) continue
      const directUserMessageId = job.directUserMessageId && messageIds.get(job.directUserMessageId)
      if (job.directUserMessageId && !directUserMessageId) continue
      const asset = await db.table('galleryImages').get(job.assetId)
      if (!asset?.kept || asset.bookId !== source.bookId) continue
      const { providerJobId: _p, owner: _o, heartbeat: _h, submissionId: _s, localConnectionFingerprint: _f, ...attachment } = job
      const id = makeId('image-job')
      jobIds.set(job.id, id)
      await db.table('imageJobs').add({ ...attachment, id, chatId: copy.id, messageId, directUserMessageId })
    }

    // Retain a spent claim even if its paid request was cleared or not copied.
    // Empty links cannot authorize a retry or resolve to another conversation.
    const remapClaim = (claim?: DirectImageClaim): DirectImageClaim | undefined => {
      if (!claim) return
      const messageId = messageIds.get(claim.messageId) ?? ''
      return claim.proposalId !== undefined
        ? { ...claim, messageId, userMessageId: messageIds.get(claim.userMessageId) ?? '' }
        : { callId: claim.callId, messageId, jobId: jobIds.get(claim.jobId) ?? '' }
    }
    for (const message of messages) {
      const messageId = messageIds.get(message.id)!
      await entities.add({
        ...message,
        id: messageId,
        parentId: copy.id,
        versionSetId: undefined, parkedUnder: undefined, parkedMemory: undefined,
        continuation: undefined, continuedAt: undefined,
        directImageClaim: remapClaim(message.directImageClaim),
        directImageRequest: remapClaim(message.directImageRequest),
        imageGenerations: message.imageGenerations?.map(p => ({ ...p, status: 'stale' })),
        documentEdits: snapshotProposalListForFork(message.documentEdits),
        codexCreations: snapshotProposalListForFork(message.codexCreations),
        outlineActions: snapshotProposalListForFork(message.outlineActions),
        entityActions: snapshotProposalListForFork(message.entityActions),
        createdAt: now, updatedAt: now,
      })
      if (message.hasChatAttachments) await copySentAttachments(message.id, messageId, source.bookId, source.id, copy.id)
    }
    return copy
  })
  notifyChatChange(fork.bookId)
  return fork
}

export async function fetchAvailableChatModels(settings: AiSettings): Promise<ChatModel[]> {
  if (settings.provider === 'fake') return [{ ...FAKE_PROVIDER_MODEL }]
  if (!settings.apiKey.trim()) throw new Error(`Add a ${textProviders[settings.provider]} key in AI → Connections to load models.`)
  const cached = getCachedModelCatalog(settings)
  if (!cached && settings.provider === 'novelai') return [{ ...NOVELAI_DEFAULT_MODEL }]
  if (!cached) throw new Error('No cached models. Reload this provider in AI → Chat or enter a model ID.')
  return cached.models.map((model) => ({
    id: model.id,
    name: model.name,
    context_length: Number.isFinite(model.context_length) ? model.context_length : undefined,
  }))
}

export async function getChatBookAiSettings(bookId: string, provider?: AiSettings['provider']) {
  const settings = await getBookAiSettings(bookId, loadAiSettings().favorites)
  return provider ? forTextProvider(settings, provider) : settings
}

