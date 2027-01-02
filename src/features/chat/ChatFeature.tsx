import { forTextProvider, textProviders } from '../settings/provider-profiles.ts'
import { chatSupportsTools } from '../../shared/ai/model-catalog'
import { ReplyVersions } from './ReplyVersions'
import { commitRegeneration, listReplyVersions, switchReplyVersion, type ReplyVersion } from './chat-versions'
import { Fragment } from 'react'
import { MemoryDivider, MemorySettings, MemorySuggestion } from './ChatMemory'
import { summarizeEarlier, useChatMemory } from './useChatMemory'
import { activeMemory, memoryCutoff, type ChatMemory } from './chat-memory'
import { mentionMarkdown, trimMentions, validMentions, type ChatMention } from './chat-mentions'
import { resolveMentionSources, type MentionSource } from './mention-sources'
import { MentionComposer, MentionPreview } from './MentionComposer'
import type { DiscussionPassage } from './discussion-passage'
import { PassageQuote } from './DiscussionPicker'
import ChatFindBar from './ChatFindBar'
import { useReplyNotes } from './ReplyNotes'
import ChatSearchResults, { type ChatSearchTarget } from './ChatSearchResults'
import { highlightMatches } from './chat-find'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { ChatStatus } from './ChatActivity'
import {
  beginReply, clearReviewStatus, finishReply, generationOwners, liveReply, onSavedTurn,
  publishTurn, subscribeActivity, updateReply, watchChat,
} from './chat-activity'
import { recoverInterruptedChat, startRecovery } from './chat-recovery'
import { THINKING_EFFORT_OPTIONS, normalizeThinkingEffort, type ThinkingEffort } from '../../shared/ai/thinking-effort'
import { loadAiSettings, type AiProvider } from '../../shared/ai/ai-settings'
import { availableChatTools } from './chat-tool-availability'
import { executePassageSearch, type PassageCitation } from './chat-passages'
import { answerPassageLinks } from './chat-passage-links'
import { captureCharacterFrame, executeCharacterRead, type CharacterFrame, type CharacterBoundary } from './character-chat'
import { explicitlyRequestsImage, queueRequestedImage } from './chat-direct-images'
import { ChatImageReferences, CharacterChatSetup, CharacterPosition } from './CharacterChatControls'
import CharacterMessage from './CharacterMessage'
import ImageJobs from '../images/ImageResults'
import { ChatAttachmentPicker, ChatAttachmentStrip } from '../images/ChatAttachmentPicker'
import MessageAttachments from '../images/MessageAttachments'
import { attachmentProposal, prepareAttachments, readSentAttachments, type SentAttachments } from '../images/chat-attachments'
import { useChatAttachments } from '../images/useChatAttachments'
import { prepareChatVision } from '../images/chat-vision'
import { sourceFromGallery } from '../images/generation-source'
import type { ChatImageAttach } from '../images/chat-image-types'
import { executeCodexCutoffRead } from './chat-codex-cutoff'
import type { LoreType } from '../codex/lore-types'
import ChatSkillsPicker from './ChatSkillsPicker'
import { prepareChatSkillContext, type CapturedChatSkill } from './chat-skills'
import BrainstormCard from './BrainstormCard'
import { executeBrainstormTool } from './chat-brainstorm'
import { boundedChatRounds, normalizeChatRoundLimit } from './chat-round-limit'
import { projectProse } from '../editor/document-projection'
import ProposalDraftEditor from './ProposalDraftEditor'
import type { ReactNode } from 'react'
import { groupChatAnswers, answerProse } from './chat-answer-groups'
import { chatListPageForIndex, paginateChatList } from './chat-list-pagination'
import { ChatDrawer } from '../writing/ArcDrawer'
import GenerationActivityStrip, { formatGenerationTime, generationPhaseLabel } from '../../shared/ui/GenerationActivityStrip'
import { executeImageProposal } from '../images/image-tools'
import { loadBookImageSettings } from '../images/book-image-settings'
import { imageModelInstructions } from '../images/image-settings'
import type { ImageSettings } from '../images/image-generation-types'
import { SETTINGS_PROFILES_EVENT } from '../settings/settings-profiles'
import ImageProposalCard from '../images/ImageProposalCard'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { copyChatText, DraftRecovery } from './DraftRecovery'
import { ChatCodeBlock, ChatCodeBlockProvider } from './ChatCodeBlock'
import {
  clearDraft, draftBase, draftKey, draftStatus, readDraft, rememberDraftPosition, restoreDraft,
  resumeDrafts, setDraftPassage, subscribeToDrafts, writeDraft,
} from './chat-drafts'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import { articleLinkTarget } from '../codex/codex-article-links'
import remarkGfm from 'remark-gfm'
import MarkdownTable from '../editor/MarkdownTable'
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Feather,
  GitFork,
  MessageCircle,
  Mic,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import { novelAiOutputTokens } from '../../shared/ai/novelai.ts'
import { streamChatCompletion, type ChatCompletionUsage } from './chat-api'
import ActionMenu, { type ActionMenuItem } from '../../shared/ui/ActionMenu'
import Button, { IconButton } from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput, { type ExpandableTextInputDictationTarget } from '../../shared/ui/ExpandableTextInput'
import GenerationActions from '../../shared/ui/GenerationActions'
import Input from '../../shared/ui/Input'
import PanelHeader from '../../shared/ui/PanelHeader'
import ResourceListRow from '../../shared/ui/ResourceListRow'
import SearchField from '../../shared/ui/SearchField'
import Select from '../../shared/ui/Select'
import type { ToastVariant } from '../../shared/ui/Toast'
import PromptTemplateEditor from '../settings/PromptTemplateEditor'
import PromptPresetControls from '../settings/PromptPresetControls'
import { chatMatchesBookSelection, onlyChatsForBook, reloadMatchesBookSelection } from './chat-book-guard'
import { chatHistoryPrefixMatches, chatHistorySignature } from './chat-history-guard'
import {
  abortChatGeneration,
  createChatGenerationOwner,
  getChatGenerationOwner,
  ownsChatGeneration,
  registerChatGeneration,
  setChatGenerationPhase,
  withChatGenerationLock,
  type ChatGenerationOwner,
} from './chat-generation-owner'
import { runChatSendPipeline } from './chat-send-pipeline'
import {
  createChatWithContextSource,
  claimChatContinuation,
  type ChatContinuation,
  ChatHistoryChangedError,
  createChatMessage,
  prepareChatMessage,
  deleteChat,
  deleteMessageAndFollowing,
  editChatMessage,
  fetchAvailableChatModels,
  forkChat,
  getChat,
  getChatBookAiSettings,
  listChatMessages,
  listChats,
  resetChatPromptComposition,
  updateChat,
  saveChatMemory,
  updateChatMessage,
  type ChatCodexCreationProposal,
  type ChatDocumentEditProposal,
  type ChatEntity,
  type ChatEntityActionProposal,
  type ChatMessageEntity,
  type ChatMessageStatus,
  type ChatModel,
  type ChatToolExecution,
  type ChatOutlineActionProposal,
} from './chat-service'
import { buildContextValues, contextLimitInputError, generationContextDiagnostics } from '../../shared/context/context-service'
import { bookTemplateValues, promptTemplateDiagnostics, promptVariables, type BookPromptValues } from '../../shared/ai/prompt-template'
import { applyChatDocumentEdit, createChatCodexEntry, executeChatWorkspaceTool, rejectChatCodexEntry, rejectChatDocumentEdit } from './chat-tools'
import { chatManagementToolNames, executeChatManagementTool } from './chat-management-tools'
import { applyChatEntityAction, chatEntityToolNames, executeChatEntityTool, rejectChatEntityAction } from './chat-entity-tools'
import { applyChatOutlineAction, chatOutlineToolNames, executeChatOutlineTool, rejectChatOutlineAction } from './chat-outline-tools'
import {
  appendChatRuntimeMessages,
  assembleChatGenerationRequest,
  chatRequestValues, emptyCharacterBook,
  chatWorkspaceInstructionsWarning,
  CHAT_TOOL_DEFINITIONS,
  finalizeChatProviderRequest,
  type FinalizedChatProviderRequest,
  type ChatRequestHistoryItem,
} from './chat-request'
import { defaultChatPromptComposition } from './chat-default-composition'
import { clonePromptComposition, likelyReusablePrefix, makePredefinedMessage, normalizeRuntimeMessagePart, type NormalizedAssembledRequest, type NormalizedRequestPart, type PredefinedMessage, type PromptComposition } from '../../shared/ai/prompt-composition'
import { startTtsSession } from '../speech/tts-service'
import { cancelSttSession, stopSttSession, getSttState, normalizeTranscriptForInsertion, startSttSession, subscribeSttState, type SttState } from '../speech/stt-service'
import './chat.css'
import '../../shared/context/context-limit-settings.css'

type GenerationPhase = 'sending' | 'thinking' | 'using-tools' | 'writing' | 'stopping'

const FindQuery = createContext('')

type ChatViewProps = {
  onUseAsImagePrompt: (text: string) => void
  onOpenDiscussion?: (passage: DiscussionPassage) => void
  onOpenNote?: (noteId: string) => void
  sourceMessageId?: string
  onSourceHandled?: () => void
  searchTarget?: ChatSearchTarget
  onSearchHandled?: () => void
  visible?: boolean
  bookId: string
  chatId: string
  bookPromptValues: BookPromptValues
  currentSceneId?: string | null
  onOpenPassage?: (citation: PassageCitation) => void
  onOpenArticle?: (articleId: string) => void
  onBeforeArticleAction?: () => Promise<boolean | void>
  onBeforeGeneration?: () => Promise<boolean>
  onChatChange: (chatId: string) => void
  onToast: (message: string, variant?: ToastVariant) => void
}

function hasPendingApproval(message: ChatMessageEntity) {
  return Boolean(
    message.documentEdits?.some(proposal => proposal.status === 'proposed')
    || message.codexCreations?.some(proposal => proposal.status === 'proposed')
    || message.outlineActions?.some(proposal => proposal.status === 'proposed')
    || message.entityActions?.some(proposal => proposal.status === 'proposed')
    || message.imageGenerations?.some(proposal => proposal.status === 'proposed'),
  )
}

function hasInteractiveToolResult(message: ChatMessageEntity) {
  return Boolean(hasPendingApproval(message) || message.imageGenerations?.length || message.brainstorms?.length)
}

function toolActivityLabel(name: string, content: string) {
  try {
    const result = JSON.parse(content) as { ok?: boolean; error?: unknown }
    if (result.ok === false) return `${name} · failed: ${typeof result.error === 'string' ? result.error : 'unknown error'}`
    if (result.ok === true) return `${name} · succeeded`
  } catch {
    // Some read tools return plain text rather than a structured result.
  }
  return `${name} · returned a result`
}

function formatToolPayload(value: string) {
  try { return JSON.stringify(JSON.parse(value), null, 2) }
  catch { return value || '[empty]' }
}

function messageToolExecutions(message: ChatMessageEntity): ChatToolExecution[] {
  if (message.toolExecutions?.length) return message.toolExecutions
  return (message.toolActivity ?? []).map((activity, index) => ({
    callId: `${message.id}-legacy-tool-${index}`,
    name: activity.split(' · ')[0] || 'Tool call',
    arguments: '',
    result: 'Arguments and results were not stored for this older response.',
    ok: activity.includes(' · failed:') ? false : activity.includes(' · succeeded') ? true : undefined,
  }))
}

function useChatDraft(key: string) {
  const revision = useSyncExternalStore(subscribeToDrafts, () => readDraft(key)?.revision, () => undefined)
  const status = useSyncExternalStore<ReturnType<typeof draftStatus>>(subscribeToDrafts, () => draftStatus(key), () => 'saved' as const)
  const data = useMemo(() => readDraft(key), [key, revision])
  return { data, status } as const
}

export function ChatView({ onUseAsImagePrompt, onOpenDiscussion, onOpenNote, sourceMessageId, onSourceHandled, searchTarget, onSearchHandled, visible = true, bookId, chatId, bookPromptValues, currentSceneId, onOpenArticle, onOpenPassage, onBeforeArticleAction, onBeforeGeneration, onChatChange, onToast }: ChatViewProps) {
  const [chat, setChat] = useState<ChatEntity | null>(null)
  const [messages, setMessages] = useState<ChatMessageEntity[]>([])
  const [versions, setVersions] = useState<ReplyVersion[]>([])
  const switchingVersion = useRef(false)
  const [switching, setSwitching] = useState(false)
  useEffect(() => {
    if (!chat || !messages.some(item => item.versionSetId)) {
      setVersions([])
      return
    }
    let live = true
    void listReplyVersions(chat).then(items => { if (live) setVersions(items) })
      .catch(() => { if (live) setVersions([]) })
    return () => { live = false }
  }, [chat?.id, messages])
  const replyNotes = useReplyNotes(chat, onOpenNote, onToast)
  const answerGroups = useMemo(() => groupChatAnswers(messages).map(group => ({
    ...group,
    passages: group.role === 'assistant' && !chat?.character && !chat?.worldId ? answerPassageLinks(group.messages, bookId) : undefined,
  })), [messages, bookId, chat?.character, chat?.worldId])
  const key = draftKey(bookId, chatId)
  const { data: draftData, status: saveStatus } = useChatDraft(key)
  useEffect(() => {
    if (!visible || !chatId) return
    const retry = () => { if (!document.hidden) resumeDrafts() }
    retry()
    window.addEventListener('focus', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('focus', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [key, visible, chatId])
  const draft = draftData?.text ?? ''
  const mentions = useMemo(() => validMentions(draft, draftData?.mentions), [draftData])
  const [previewMention, setPreviewMention] = useState<ChatMention>()
  const expandedDraft = useRef<{ key: string; opening?: ReturnType<typeof readDraft>; sent?: boolean } | null>(null)
  const passage = draftData?.discussion?.bookId === bookId && !chat?.worldId && !chat?.character ? draftData.discussion : undefined
  const attachments = useChatAttachments(bookId, chatId)
  const [mentionRequest, setMentionRequest] = useState(0)
  const attachFromChat: ChatImageAttach = async (asset, mode) => {
    if (!chat || !isCurrentChat(chat)) return
    const source = await sourceFromGallery(asset)
    if (!isCurrentChat(chat)) return
    await attachments.add([source], mode)
    if (isCurrentChat(chat)) collapse(false)
  }
  const [pendingProvider, setPendingProvider] = useState<AiProvider>()
  const [promptOpen, setPromptOpen] = useState(false)
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('arc:chat-drawer-collapsed') === 'true' } catch { return false }
  })
  useLayoutEffect(() => {
    if (passage) setCollapsed(false)
  }, [key, passage?.sceneId, passage?.from, passage?.to])
  function collapse(next: boolean) {
    setCollapsed(next)
    try { localStorage.setItem('arc:chat-drawer-collapsed', String(next)) } catch { /* Keep the choice in this view. */ }
  }
  const [compositionDraft, setCompositionDraft] = useState<PromptComposition>({ systemPrompt: '', predefinedMessages: [] })
  const [previewCharacter, setPreviewCharacter] = useState<CharacterFrame>()
  const [promptPreviewError, setPromptPreviewError] = useState('')
  const [promptPreviewTypes, setPromptPreviewTypes] = useState<LoreType[]>([])
  const [promptPreviewSkills, setPromptPreviewSkills] = useState<CapturedChatSkill[]>([])
  const [promptPreviewContext, setPromptPreviewContext] = useState<Awaited<ReturnType<typeof buildContextValues>> | null>(null)
  const [promptPreviewMedia, setPromptPreviewMedia] = useState<{ bookId: string; chatId: string; settings: ImageSettings } | null>(null)
  const [lastFinalizedRequest, setLastFinalizedRequest] = useState<FinalizedChatProviderRequest | null>(null)
  const [lastCacheUsage, setLastCacheUsage] = useState<ChatCompletionUsage | null>(null)
  const [limitDraft, setLimitDraft] = useState('')
  const [editingId, setEditingId] = useState('')
  const [editingValue, setEditingValue] = useState('')
  const [copiedMessageId, setCopiedMessageId] = useState('')
  const reply = useSyncExternalStore(subscribeActivity, () => liveReply(bookId, chatId), () => undefined)
  const generating = Boolean(reply)
  const memoryControls = useChatMemory(chat, messages, () => settingsDialog.current?.close(),
    updated => applyIfCurrentChat(updated, () => setChat(updated)), onToast)
  const [contextPercent, setContextPercent] = useState<number>()
  const phase = reply?.phase ?? null
  const roundProgress = reply?.progress ?? { round: 0, limit: 8 }
  const streamedContent = reply?.content ?? ''
  const streamedThoughts = reply?.thoughts ?? ''
  const startedAt = reply?.startedAt
  const [summaryProposalId, setSummaryProposalId] = useState('')
  const summaryProposalOwnerRef = useRef<{ id: string; controller: AbortController } | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [liveThoughtsOpen, setLiveThoughtsOpen] = useState(false)
  const [openThoughtMessageIds, setOpenThoughtMessageIds] = useState<Set<string>>(new Set())
  const [find, setFind] = useState<{ query: string; target?: ChatSearchTarget }>()
  const openedTarget = useRef<ChatSearchTarget | undefined>(undefined)
  const [followOutput, setFollowOutput] = useState(true)
  const [farFromLatest, setFarFromLatest] = useState(false)
  const [sttState, setSttState] = useState<SttState>(() => getSttState())
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const setDraft = (text: string) => {
    const initial = expandedDraft.current
    // Expanded typing uses onLiveDraftInput. Cancel may roll back to the
    // opening revision only if it hasn't been sent in the meantime.
    if (initial?.key === key && initial.opening?.text === text) {
      if (!initial.sent) restoreDraft(key, initial.opening)
      return
    }
    writeDraft(key, text, inputRef.current)
  }
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input || chat?.id !== chatId || chat.bookId !== bookId) return
    const saved = readDraft(key)
    if (!saved) return
    input.setSelectionRange(saved.start, saved.end)
    input.scrollTop = saved.scrollTop
  }, [key, chat?.id, bookId, chatId])

  const bottomRef = useRef<HTMLDivElement | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const followOutputRef = useRef(true)
  const lastScrollYRef = useRef(0)
  function startFind(target?: ChatSearchTarget) {
    followOutputRef.current = false
    setFollowOutput(false)
    setFind({ query: target?.query ?? '', target })
  }

  useLayoutEffect(() => {
    if (!searchTarget || searchTarget === openedTarget.current || searchTarget.bookId !== bookId ||
        searchTarget.chatId !== chatId || chat?.id !== chatId || chat?.bookId !== bookId) return
    openedTarget.current = searchTarget
    startFind(searchTarget)
    onSearchHandled?.()
  }, [bookId, chatId, chat?.id, chat?.bookId, searchTarget, onSearchHandled])
  const openedSource = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (!sourceMessageId) { openedSource.current = undefined; return }
    if (openedSource.current === sourceMessageId || chat?.id !== chatId || chat.bookId !== bookId) return
    openedSource.current = sourceMessageId
    const source = Array.from(messagesRef.current?.querySelectorAll<HTMLElement>('.chat-answer-round') ?? [])
      .find(row => row.dataset.messageId === sourceMessageId)
    if (source) {
      followOutputRef.current = false
      setFollowOutput(false)
      source.scrollIntoView({ block: 'start', inline: 'nearest' })
    } else onToast('The original reply is no longer available.', 'warning')
    onSourceHandled?.()
  }, [bookId, chatId, chat?.id, chat?.bookId, sourceMessageId, onSourceHandled, onToast])
  const selectedBookIdRef = useRef(bookId)
  const selectedChatIdRef = useRef(chatId)
  selectedBookIdRef.current = bookId
  selectedChatIdRef.current = chatId

  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useLayoutEffect(() => {
    if (!chatId || !visible) return
    let end: (() => void) | undefined
    const refresh = () => {
      end?.()
      end = document.visibilityState === 'hidden' ? undefined : watchChat(bookId, chatId)
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => { end?.(); document.removeEventListener('visibilitychange', refresh) }
  }, [bookId, chatId, visible])

  function isCurrentChat(candidate: Pick<ChatEntity, 'id' | 'bookId'> | null | undefined) {
    return mounted.current && chatMatchesBookSelection(candidate, selectedBookIdRef.current, selectedChatIdRef.current)
  }

  function applyIfCurrentChat(candidate: Pick<ChatEntity, 'id' | 'bookId'>, apply: () => void) {
    if (!isCurrentChat(candidate)) return false
    apply()
    return true
  }


  useEffect(() => subscribeSttState(setSttState), [])

  useEffect(() => {
    let cancelled = false
    summaryProposalOwnerRef.current?.controller.abort()
    summaryProposalOwnerRef.current = null
    setSummaryProposalId('')
    setPreviewMention(undefined)
    expandedDraft.current = null
    setFind(undefined)
    setLiveThoughtsOpen(false)
    setOpenThoughtMessageIds(new Set())
    followOutputRef.current = true
    setFollowOutput(true)
    setEditingId('')
    setChat(null)
    setMessages([])
    setLastFinalizedRequest(null)
    setLastCacheUsage(null)
    setPromptOpen(false)
    setPendingProvider(undefined)
    if (!bookId || !chatId) return () => { cancelled = true }
    // A turn can commit between the initial IndexedDB read and the view attaching.
    // Buffer those updates until we have the full history, including edited rounds.
    let loading = true
    const pending = new Map<string, ChatMessageEntity>()
    let selectedBranch: { chat: ChatEntity; messages: ChatMessageEntity[] } | undefined
    const unsubscribe = onSavedTurn((message, branch) => {
      if (message.parentId !== chatId || message.bookId !== bookId) return
      if (branch) {
        if (loading) { selectedBranch = branch; pending.clear() }
        else { setChat(branch.chat); setMessages(branch.messages) }
        return
      }
      if (loading) pending.set(message.id, message)
      else setMessages(current => current.some(item => item.id === message.id)
        ? current.map(item => item.id === message.id ? message : item) : [...current, message])
    })
    ;(async () => {
      try {
        const loadedChat = await getChat(chatId)
        if (cancelled) return
        if (!loadedChat || !chatMatchesBookSelection(loadedChat, bookId, chatId)) {
          setChat(null)
          setMessages([])
          return
        }
        if (!liveReply(bookId, chatId)) await recoverInterruptedChat(loadedChat)
        const loadedMessages = await listChatMessages(loadedChat.bookId, loadedChat.id)
        if (cancelled || !isCurrentChat(loadedChat)) return
        setChat(selectedBranch?.chat ?? loadedChat)
        setCompositionDraft(clonePromptComposition(loadedChat.promptComposition))
        setLimitDraft(loadedChat.effectiveContextLimit)
        const history = new Map((selectedBranch?.messages ?? loadedMessages).map(item => [item.id, item]))
        pending.forEach((item, id) => history.set(id, item))
        pending.clear()
        loading = false
        setMessages([...history.values()])

      } catch (error) {
        if (!cancelled) onToast(error instanceof Error ? error.message : 'Could not load this chat.')
      }
    })()
    return () => { cancelled = true; unsubscribe() }
  }, [bookId, chatId])

  useEffect(() => {
    let cancelled = false
    let revision = 0
    const refreshContext = async (event: Event) => {
      if ((event as CustomEvent<{ bookId: string }>).detail?.bookId !== bookId) return
      const version = ++revision
      const persisted = await getChat(chatId).catch(() => undefined)
      if (cancelled || version !== revision || !persisted || persisted.bookId !== bookId) return
      setChat(current => current?.id === chatId && JSON.stringify(current.contextProfile) !== JSON.stringify(persisted.contextProfile)
        ? { ...current, contextProfile: persisted.contextProfile } : current)
    }
    window.addEventListener('arc-chat-changed', refreshContext)
    return () => { cancelled = true; window.removeEventListener('arc-chat-changed', refreshContext) }
  }, [bookId, chatId])

  useEffect(() => {
    if (!startedAt) return
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [startedAt])

  useEffect(() => {
    lastScrollYRef.current = window.scrollY
    const updateFollowState = () => {
      const root = document.documentElement
      const scrollY = window.scrollY
      const scrolledUp = scrollY < lastScrollYRef.current - 1
      const distanceFromBottom = root.scrollHeight - (scrollY + window.innerHeight)
      const shouldFollow = !find && !scrolledUp && distanceFromBottom <= 120
      lastScrollYRef.current = scrollY
      if (shouldFollow === followOutputRef.current) return
      followOutputRef.current = shouldFollow
      setFollowOutput(shouldFollow)
    }
    window.addEventListener('scroll', updateFollowState, { passive: true })
    return () => window.removeEventListener('scroll', updateFollowState)
  }, [chatId, Boolean(find)])

  useEffect(() => {
    const updateJumpVisibility = () => {
      const users = messagesRef.current?.querySelectorAll<HTMLElement>('.message.user')
      // Only offer the shortcut when at least three user turns are still below the viewport.
      const thirdLatestUser = users && users.length >= 3 ? users[users.length - 3] : undefined
      setFarFromLatest(Boolean(thirdLatestUser && thirdLatestUser.getBoundingClientRect().top >= window.innerHeight))
    }
    updateJumpVisibility()
    window.addEventListener('scroll', updateJumpVisibility, { passive: true })
    window.addEventListener('resize', updateJumpVisibility)
    return () => {
      window.removeEventListener('scroll', updateJumpVisibility)
      window.removeEventListener('resize', updateJumpVisibility)
    }
  }, [chatId, messages, streamedContent, streamedThoughts])

  useEffect(() => {
    if (find || !followOutputRef.current) return
    const frame = window.requestAnimationFrame(() => {
      if (followOutputRef.current) bottomRef.current?.scrollIntoView({ block: 'end' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [messages.length, streamedContent, streamedThoughts, phase, Boolean(find)])

  useEffect(() => () => {
    summaryProposalOwnerRef.current?.controller.abort()
    if (copyResetRef.current) clearTimeout(copyResetRef.current)
  }, [])

  useEffect(() => {
    let cancelled = false, revision = 0
    setPromptPreviewContext(null)
    setPromptPreviewMedia(null)
    if (!promptOpen || !chat || !isCurrentChat(chat)) return () => { cancelled = true }
    const reload = () => {
      const captured = ++revision
      setPromptPreviewContext(null)
      setPromptPreviewMedia(null)
      setPromptPreviewError('')
      void Promise.all([
        loadBookImageSettings(chat.bookId),
        (async () => {
          if (chat.character) {
            const frame = await captureCharacterFrame(chat, messages)
            return { context: frame.context, skills: [] as CapturedChatSkill[], loreTypes: [] as LoreType[], frame }
          }
          return { ...(await prepareChatSkillContext(chat, chat.worldId ? undefined : currentSceneId || undefined, chat.worldId ? messages.filter(item => item.role === 'user').at(-1)?.content : undefined)), frame: undefined }
        })(),
      ]).then(([mediaSettings, { context, skills, loreTypes, frame }]) => {
        if (cancelled || captured !== revision || !isCurrentChat(chat)) return
        setPromptPreviewContext(context)
        setPromptPreviewMedia({ bookId: chat.bookId, chatId: chat.id, settings: mediaSettings })
        setPromptPreviewSkills(skills)
        setPromptPreviewTypes(loreTypes)
        setPreviewCharacter(frame)
      }).catch(error => {
        if (cancelled || captured !== revision || !isCurrentChat(chat)) return
        setPreviewCharacter(undefined)
        setPromptPreviewError(error instanceof Error ? error.message : 'Chat context and media profiles could not be loaded.')
      })
    }
    reload()
    const events = [SETTINGS_PROFILES_EVENT, 'storage']
    events.forEach(event => window.addEventListener(event, reload))
    return () => { cancelled = true; events.forEach(event => window.removeEventListener(event, reload)) }
  }, [promptOpen, bookId, chatId, chat?.id, chat?.updatedAt, chat?.contextProfile, currentSceneId])

  async function reloadMessages() {
    if (!chat || !isCurrentChat(chat)) return []
    const sourceChat = chat
    const next = await listChatMessages(sourceChat.bookId, sourceChat.id)
    const last = next.at(-1)
    if (!last || (!hasPendingApproval(last) && last.status !== 'failed')) clearReviewStatus(sourceChat.bookId, sourceChat.id)
    applyIfCurrentChat(sourceChat, () => setMessages(next))
    const refreshed = await getChat(sourceChat.id)
    if (refreshed?.bookId === sourceChat.bookId) applyIfCurrentChat(sourceChat, () => setChat(refreshed))
    return next
  }

  async function changeModel(provider: AiProvider, model: ChatModel) {
    if (!chat || !isCurrentChat(chat) || generating || !model.id.trim()) return
    const sourceChat = chat
    try {
      const updated = await updateChat(sourceChat.id, { provider, model: model.id, modelContextLength: model.context_length })
      if (updated.bookId === sourceChat.bookId) applyIfCurrentChat(sourceChat, () => {
        setChat(updated)
        setPendingProvider(undefined)
      })
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not save the chat model.')
    }
  }

  async function saveEffectiveContextLimit() {
    if (!chat || !isCurrentChat(chat) || limitDraft === chat.effectiveContextLimit) return
    const sourceChat = chat
    const limitSnapshot = limitDraft
    const error = contextLimitInputError(limitSnapshot)
    if (error) { onToast(error); return }
    try {
      const updated = await updateChat(sourceChat.id, { effectiveContextLimit: limitSnapshot })
      if (updated.bookId !== sourceChat.bookId) return
      applyIfCurrentChat(sourceChat, () => {
        setChat(updated)
        setLimitDraft(updated.effectiveContextLimit)
      })
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not save the Chat context cap.')
    }
  }

  async function savePrompt() {
    if (!chat || !isCurrentChat(chat)) return
    const sourceChat = chat
    const promptSnapshot = clonePromptComposition(compositionDraft)
    try {
      ;[promptSnapshot.systemPrompt, ...promptSnapshot.predefinedMessages.filter((message) => message.enabled).map((message) => message.template)]
        .forEach((template) => {
          const error = promptTemplateDiagnostics(template, 'assistant').find((diagnostic) => diagnostic.severity === 'error')
          if (error) throw new Error(error.message)
        })
      const updated = await updateChat(sourceChat.id, { promptComposition: promptSnapshot })
      if (updated.bookId !== sourceChat.bookId) return
      applyIfCurrentChat(sourceChat, () => {
        setChat(updated)
        setCompositionDraft(clonePromptComposition(updated.promptComposition))
        setPromptOpen(false)
      })
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not save the Chat composition.')
    }
  }

  async function resetPrompt() {
    if (!chat || !isCurrentChat(chat)) return
    const sourceChat = chat
    try {
      const updated = await resetChatPromptComposition(sourceChat.id)
      applyIfCurrentChat(sourceChat, () => {
        setChat(updated)
        setCompositionDraft(clonePromptComposition(updated.promptComposition))
      })
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not reset the Chat composition.')
    }
  }

  async function setThinking(value: boolean, effort?: ThinkingEffort) {
    if (!chat || !isCurrentChat(chat)) return
    const sourceChat = chat
    try {
      const updated = await updateChat(sourceChat.id, { thinking: value, ...(effort !== undefined ? { thinkingEffort: effort } : {}) })
      if (updated.bookId === sourceChat.bookId) applyIfCurrentChat(sourceChat, () => setChat(updated))
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not save the thinking setting.')
    }
  }

  async function dictateMessage(target?: ExpandableTextInputDictationTarget) {
    if (!chat || !isCurrentChat(chat)) return false
    const sourceChat = chat
    const input = target?.element ?? inputRef.current
    const base = target?.value ?? draft
    const start = target?.selectionStart ?? input?.selectionStart ?? base.length
    const end = target?.selectionEnd ?? input?.selectionEnd ?? start
    const targetIsValid = () => isCurrentChat(sourceChat) && (target ? target.isValid() : Boolean(inputRef.current))
    const setTargetValue = (nextValue: string) => {
      if (!targetIsValid()) return false
      if (target) return target.setValue(nextValue)
      setDraft(nextValue)
      return true
    }
    const render = (transcript: string) => {
      const insertion = normalizeTranscriptForInsertion(transcript, base.slice(0, start), base.slice(end))
      return { value: `${base.slice(0, start)}${insertion}${base.slice(end)}`, cursor: start + insertion.length }
    }
    try {
      const settings = await getChatBookAiSettings(sourceChat.bookId)
      if (!targetIsValid()) return false
      await startSttSession(settings.speech, {
        kind: 'chat',
        presentation: target ? 'expanded' : undefined,
        label: 'Dictate message',
        isValid: targetIsValid,
        onProvisional: (transcript) => {
          if (!setTargetValue(render(transcript).value)) throw new Error('The original Chat composer is no longer available.')
        },
        onFinal: (transcript) => {
          const next = render(transcript)
          if (!setTargetValue(next.value)) throw new Error('The original Chat composer is no longer available.')
          if (target) target.focus(next.cursor)
          else requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(next.cursor, next.cursor) })
        },
        onCancel: () => { setTargetValue(base) },
      })
      return true
    } catch (error) {
      setTargetValue(base)
      const message = error instanceof Error ? error.message : 'Could not start message dictation.'
      if (target) target.reportError(message)
      else onToast(message)
      return false
    }
  }

  type PreparedAssistantGeneration = {
    regenerating?: boolean
    chatMemory?: ChatMemory
    vision?: string[]
    mentionSources: MentionSource[]
    settings: Awaited<ReturnType<typeof getChatBookAiSettings>>
    mediaSettings: ImageSettings
    context: Awaited<ReturnType<typeof buildContextValues>>
    skills: CapturedChatSkill[]
    character?: CharacterFrame
    loreTypes: LoreType[]
  }

  function generationOwnsCurrentUi(owner: ChatGenerationOwner) {
    return mounted.current && ownsChatGeneration(generationOwners, owner)
      && selectedBookIdRef.current === owner.bookId
      && selectedChatIdRef.current === owner.chatId
  }

  function setOwnedGenerationPhase(owner: ChatGenerationOwner, nextPhase: GenerationPhase) {
    if (owner.phase === nextPhase) return ownsChatGeneration(generationOwners, owner)
    if (!setChatGenerationPhase(generationOwners, owner, nextPhase)) return false
    updateReply(owner, { phase: nextPhase })
    return true
  }

  function beginGenerationUi(owner: ChatGenerationOwner) {
    beginReply(owner)
    if (!generationOwnsCurrentUi(owner)) return
    setElapsed(0)
    setEditingId('')
    setLiveThoughtsOpen(false)
    if (!find) {
      followOutputRef.current = true
      setFollowOutput(true)
    }
  }

  function reserveGeneration(activeChat: ChatEntity) {
    if (switchingVersion.current) return null
    const owner = createChatGenerationOwner(activeChat.bookId, activeChat.id)
    if (!registerChatGeneration(generationOwners, owner)) return null
    beginGenerationUi(owner)
    return owner
  }

  function assertGenerationOwnerCurrent(owner: ChatGenerationOwner, activeChat: ChatEntity) {
    if (!ownsChatGeneration(generationOwners, owner) || owner.controller.signal.aborted
        || owner.bookId !== activeChat.bookId || owner.chatId !== activeChat.id) {
      throw new DOMException('Chat generation was cancelled.', 'AbortError')
    }
  }

  function buildNormalizedRequest(
    activeChat: ChatEntity,
    history: ChatRequestHistoryItem[],
    prepared: Omit<PreparedAssistantGeneration, 'settings'> & { settings?: PreparedAssistantGeneration['settings'] },
  ) {
    return assembleChatGenerationRequest({
      scope: activeChat.worldId ? 'world' : 'book',
      composition: activeChat.promptComposition,
      book: bookPromptValues,
      context: prepared.context,
      mentionSources: prepared.mentionSources,
      chatMemory: prepared.chatMemory,
      mediaSettings: prepared.mediaSettings,
      skills: prepared.skills,
      loreTypes: prepared.loreTypes,
      history,
      restrictedInstructions: prepared.character?.instructions,
      textOnly: !chatSupportsTools(prepared.settings ?? chatConnection(activeChat), activeChat.model),
      tools: availableChatTools(Boolean(activeChat.character), history, activeChat.worldId ? 'world' : 'book')
        .filter(tool => !prepared.regenerating || tool.function.name !== 'generate_requested_image'),
    })
  }

  // Local preview only. Use the same tool definitions, context and final payload
  // as Send, so a reopened chat can warn before the next provider request.
  useEffect(() => {
    if (!chat || !visible || !isCurrentChat(chat) || generating || !memoryControls.canCompress) {
      setContextPercent(undefined)
      return
    }
    let live = true
    const source = chat
    async function estimate() {
      const turn = { role: 'user' as const, content: draft.trim(), discussion: passage, mentions }
      const history = [...messages, turn]
      const character = source.character ? await captureCharacterFrame(source, history) : undefined
      const prepared = character ? { context: character.context, skills: [], loreTypes: [] }
        : await prepareChatSkillContext(source, source.worldId ? undefined : currentSceneId || undefined, source.worldId ? turn.content : undefined)
      if (!live) return
      const mediaSettings = await loadBookImageSettings(source.bookId)
      const mentionSources = await resolveMentionSources(source, mentions.map(item => item.entityId), currentSceneId, character, prepared.context)
      if (!live) return
      const request = buildNormalizedRequest(source, history, { ...prepared, character, mediaSettings, mentionSources, chatMemory: source.chatMemory })
      const diagnostic = generationContextDiagnostics(source.model, source.modelContextLength, source.effectiveContextLimit,
        finalizeChatProviderRequest(request).diagnosticText)
      setContextPercent(diagnostic.limitValid && diagnostic.usageRatio >= .85 && diagnostic.usableInputTokens > 0
        ? diagnostic.usageRatio * 100 : undefined)
    }
    const timer = window.setTimeout(() => { void estimate().catch(() => { if (live) setContextPercent(undefined) }) }, 350)
    return () => { live = false; window.clearTimeout(timer) }
  }, [chat, messages, draftData, visible, generating, currentSceneId, memoryControls.canCompress, bookPromptValues])

  async function prepareAssistantGeneration(
    activeChat: ChatEntity,
    history: ChatRequestHistoryItem[],
    owner: ChatGenerationOwner,
    requestSnapshot?: NormalizedAssembledRequest,
    storyPosition?: ChatContinuation['storyPosition'],
    originalMessages?: ChatMessageEntity[],
    regenerating = false,
    selection?: SentAttachments,
  ): Promise<PreparedAssistantGeneration> {
    assertGenerationOwnerCurrent(owner, activeChat)
    if (await onBeforeGeneration?.() === false) throw new Error('Save Context in Settings before generating a reply.')
    assertGenerationOwnerCurrent(owner, activeChat)
    const persistedChat = onBeforeGeneration ? await getChat(activeChat.id) : undefined
    assertGenerationOwnerCurrent(owner, activeChat)
    const contextChat = persistedChat ? { ...activeChat, contextProfile: persistedChat.contextProfile } : activeChat
    const turn = history.at(-1)
    if (!selection && turn?.role === 'user' && turn.id && turn.hasChatAttachments) {
      selection = await readSentAttachments(activeChat.bookId, activeChat.id, turn.id)
    }
    let settings: Awaited<ReturnType<typeof getChatBookAiSettings>>
    let mediaSettings: ImageSettings
    try {
      ;[settings, mediaSettings] = await Promise.all([getChatBookAiSettings(activeChat.bookId, activeChat.provider), loadBookImageSettings(activeChat.bookId)])
    } catch (error) {
      assertGenerationOwnerCurrent(owner, activeChat)
      throw new Error(error instanceof Error ? error.message : 'This book’s AI and media settings could not be loaded.')
    }
    assertGenerationOwnerCurrent(owner, activeChat)
    assertChatConnection(settings, activeChat.model)
    const templateError = [activeChat.promptComposition.systemPrompt, ...activeChat.promptComposition.predefinedMessages.filter((message) => message.enabled).map((message) => message.template)]
      .flatMap((template) => promptTemplateDiagnostics(template, 'assistant'))
      .find((diagnostic) => diagnostic.severity === 'error')
    if (templateError) throw new Error(`Fix the invalid Chat composition: ${templateError.message}`)
    if (generationOwnsCurrentUi(owner) && !activeChat.character) {
      const instructionsWarning = chatWorkspaceInstructionsWarning(activeChat.promptComposition)
      if (instructionsWarning) onToast(instructionsWarning)
    }

    let character: CharacterFrame | undefined
    let loreTypes: LoreType[]
    let skills: CapturedChatSkill[]
    let context: Awaited<ReturnType<typeof buildContextValues>>
    try {
      if (activeChat.character) { character = await captureCharacterFrame(contextChat, history); context = character.context; skills = []; loreTypes = [] }
      else {
        const anchor = storyPosition ? storyPosition.sceneId || null : currentSceneId || undefined
        const scopedChat = storyPosition?.loreOrderFingerprint !== undefined
          ? { ...contextChat, contextProfile: { ...contextChat.contextProfile, loreAtCurrentScene: true } }
          : contextChat
        ;({ context, skills, loreTypes } = await prepareChatSkillContext(scopedChat, activeChat.worldId ? undefined : anchor, activeChat.worldId ? history.filter(item => item.role === 'user').at(-1)?.content : undefined))
        if (storyPosition?.loreOrderFingerprint !== undefined) context.temporalOrderFingerprint = storyPosition.loreOrderFingerprint
      }
    } catch (error) {
      assertGenerationOwnerCurrent(owner, activeChat)
      throw new Error(error instanceof Error ? error.message : 'Chat context could not be prepared.')
    }
    assertGenerationOwnerCurrent(owner, activeChat)

    const ids = !requestSnapshot && turn?.role === 'user'
      ? validMentions(turn.content, turn.mentions).map(mention => mention.entityId) : []
    const mentionSources = ids.length ? await resolveMentionSources(contextChat, ids, currentSceneId, character, context) : []
    const vision = selection?.mode === 'discuss' ? await prepareChatVision(settings, activeChat.model, selection.sources) : undefined
    assertGenerationOwnerCurrent(owner, activeChat)
    const prepared = { settings, mediaSettings, context, skills, loreTypes, character, mentionSources, vision, chatMemory: activeChat.chatMemory, regenerating }
    const normalizedRequest = requestSnapshot ?? buildNormalizedRequest(activeChat, history, prepared)
    const finalizedRequest = finalizeChatProviderRequest(normalizedRequest)
    const diagnosticText = vision ? finalizeChatProviderRequest(normalizedRequest, vision).diagnosticText : finalizedRequest.diagnosticText
    let diagnostics = generationContextDiagnostics(activeChat.model, activeChat.modelContextLength, activeChat.effectiveContextLimit, diagnosticText)
    if (!diagnostics.limitValid) throw new Error(diagnostics.limitError ?? 'The Chat context cap is invalid.')
    // Opt-in applies to a new send only. Never change cached continuations or
    // charge for automatic compression when regenerating a partial history.
    if (settings.provider !== 'novelai' && originalMessages && activeChat.autoCompressHistory && diagnostics.usageRatio >= .85) {
      const count = memoryCutoff(originalMessages)
      if (count > (activeMemory(originalMessages, activeChat.chatMemory)?.count ?? 0)) {
        const memory = await summarizeEarlier(activeChat, originalMessages, count, owner.controller.signal, true)
        assertGenerationOwnerCurrent(owner, activeChat)
        const candidate = buildNormalizedRequest(activeChat, history, { ...prepared, chatMemory: memory })
        const reduced = generationContextDiagnostics(activeChat.model, activeChat.modelContextLength,
          activeChat.effectiveContextLimit, finalizeChatProviderRequest(candidate, vision).diagnosticText)
        if (reduced.requestTokens < diagnostics.requestTokens) {
          const updated = await saveChatMemory(activeChat, memory, true)
          prepared.chatMemory = memory
          diagnostics = reduced
          applyIfCurrentChat(updated, () => setChat(updated))
          assertGenerationOwnerCurrent(owner, activeChat)
        }
      }
    }
    if (!diagnostics.fits) {
      const dependencyTitles = context.automaticCodex.filter((item) => item.source === 'dependency').map((item) => item.title)
      throw new Error(`Context is too large: ~${diagnostics.requestTokens.toLocaleString()} input tokens for a ${diagnostics.usableInputTokens.toLocaleString()}-token usable Chat budget (${diagnostics.effectiveContextTokens.toLocaleString()} effective limit, ${diagnostics.responseReserveTokens.toLocaleString()} reserved for the response). Reduce Chat context, summarize older material, raise the cap, or choose a larger model.${dependencyTitles.length ? ` Dependency cascade includes: ${dependencyTitles.join(', ')}.` : ''}`)
    }
    if (diagnostics.warning && generationOwnsCurrentUi(owner)) {
      const dependencyTitles = context.automaticCodex.filter((item) => item.source === 'dependency').map((item) => item.title)
      onToast(`Chat context is near the configured limit (${Math.round(diagnostics.usageRatio * 100)}%). Consider reducing selected context or raising the cap.${dependencyTitles.length ? ` Dependency cascade includes: ${dependencyTitles.join(', ')}.` : ''}`)
    }
    assertGenerationOwnerCurrent(owner, activeChat)
    return prepared
  }

  async function runAssistantGeneration(
    activeChat: ChatEntity,
    history: ChatMessageEntity[],
    reservedOwner?: ChatGenerationOwner,
    preparedInputs?: PreparedAssistantGeneration,
    continuation?: ChatContinuation,
    regeneration?: { expected: ChatMessageEntity[]; firstId: string },
  ) {
    const candidateOwner = reservedOwner ?? reserveGeneration(activeChat)
    if (!candidateOwner) {
      if (isCurrentChat(activeChat)) onToast('This Chat already has a generation finishing. Try again when it completes.')
      return
    }
    const owner: ChatGenerationOwner = candidateOwner
    const controller = owner.controller
    const sourceBookId = activeChat.bookId
    const maxRounds = normalizeChatRoundLimit(activeChat.maxModelRounds)
    updateReply(owner, { progress: { round: 0, limit: maxRounds } })
    const requestHistory = continuation ? history.filter(message => continuation.baseHistoryIds.includes(message.id)) : history
    // Regeneration is provisional. Neither streamed text nor earlier tool rounds
    // enter storage or start a recovery record before the whole answer succeeds.
    const staged: ChatMessageEntity[] = []
    // Include only this request's own committed tool and image rows in the
    // history accepted for its next round. Never adopt another tab's suffix.
    const committed = [...history]
    function stageRound(...args: Parameters<typeof prepareChatMessage>) {
      const row = prepareChatMessage(...args)
      staged.push(row)
      return row
    }
    async function saveRoundState(id: string, patch: Parameters<typeof updateChatMessage>[1]) {
      if (!regeneration) return updateChatMessage(id, patch)
      const row = staged.find(item => item.id === id)
      if (!row) throw new Error('The pending reply is no longer available.')
      return Object.assign(row, patch)
    }
    let lastRoundMessage: ChatMessageEntity | null = null
    let recovery: ReturnType<typeof startRecovery> | undefined
    let awaitingApproval = false
    let completed = false
    let unexpectedFailure = false
    let generationError: string | undefined
    let historyInvalidated = false
    let activeRoundContent = ''
    let activeRoundThoughts = ''
    let activeRoundExtras: Pick<ChatMessageEntity, 'documentEdits' | 'codexCreations' | 'outlineActions' | 'entityActions' | 'imageGenerations' | 'brainstorms'> = {}
    let activeRoundPersisted = false
    let activeRoundStartedAt = Date.now()
    const responseId = continuation?.responseId ?? crypto.randomUUID()
    let roundNumber = 0
    const roundOffset = continuation ? history.filter(message => message.role === 'assistant' && message.responseId === responseId).reduce((highest, message) => Math.max(highest, message.roundNumber ?? 0), 0) : 0
    let toolActivity: string[] = []
    let toolExecutions: ChatToolExecution[] = []
    let capturedBoundary: CharacterBoundary | undefined

    async function ensureSourceHistoryStillCurrent() {
      const durableHistory = await listChatMessages(sourceBookId, activeChat.id)
      const expected = regeneration?.expected ?? committed
      if (expected.length === durableHistory.length && chatHistoryPrefixMatches(expected, durableHistory)) return
      historyInvalidated = true
      controller.abort()
      throw new Error('Chat history changed while this response was generating. The streamed reply was not saved.')
    }

    async function persistAssistantRound(
      roundContent: string,
      roundThoughts: string,
      extras: Pick<ChatMessageEntity, 'documentEdits' | 'codexCreations' | 'outlineActions' | 'entityActions' | 'imageGenerations' | 'brainstorms'> = {},
      status: ChatMessageStatus = 'complete',
    ) {
      const hasWorkspaceProposal = Boolean(extras.brainstorms?.length || extras.imageGenerations?.length || extras.documentEdits?.length || extras.codexCreations?.length || extras.outlineActions?.length || extras.entityActions?.length)
      if (regeneration) await ensureSourceHistoryStillCurrent()
      if (!roundContent && !roundThoughts && !hasWorkspaceProposal && !toolExecutions.length && !toolActivity.length && status === 'complete') return null
      const extra = {
        thoughts: roundThoughts || undefined,
        status, generationError: status === 'failed' ? generationError : undefined, responseId, roundNumber, toolActivity, toolExecutions, characterBoundary: capturedBoundary,
        imageGenerations: extras.imageGenerations,
        brainstorms: extras.brainstorms,
        documentEdits: extras.documentEdits,
        codexCreations: extras.codexCreations,
        outlineActions: extras.outlineActions,
        entityActions: extras.entityActions,
      }
      try {
        lastRoundMessage = regeneration
          ? stageRound(activeChat, 'assistant', roundContent, extra)
          : await createChatMessage(activeChat, 'assistant', roundContent, extra, undefined, committed)
        if (!regeneration) committed.push(lastRoundMessage)
        return lastRoundMessage
      } catch (error) {
        if (error instanceof ChatHistoryChangedError) {
          historyInvalidated = true
          controller.abort()
        }
        throw error
      }
    }

    function workspaceProposalIds(extras: Pick<ChatMessageEntity, 'documentEdits' | 'codexCreations' | 'outlineActions' | 'entityActions' | 'imageGenerations' | 'brainstorms'>) {
      return [
        ...(extras.brainstorms ?? []).map(item => `brainstorm:${item.id}`),
        ...(extras.imageGenerations ?? []).map((p) => `image:${p.id}`),
        ...(extras.documentEdits ?? []).map((proposal) => `document:${proposal.id}`),
        ...(extras.codexCreations ?? []).map((proposal) => `codex:${proposal.id}`),
        ...(extras.outlineActions ?? []).map((proposal) => `outline:${proposal.id}`),
        ...(extras.entityActions ?? []).map((proposal) => `entity:${proposal.id}`),
      ].sort().join('|')
    }

    async function findAlreadyPersistedRound() {
      const expectedProposalIds = workspaceProposalIds(activeRoundExtras)
      const persisted = await listChatMessages(sourceBookId, activeChat.id)
      return [...persisted].reverse().find((message) => message.role === 'assistant'
        && message.responseId === responseId && message.roundNumber === roundNumber && !message.directImageRequest
        && message.createdAt >= activeRoundStartedAt
        && message.content === activeRoundContent
        && (message.thoughts ?? '') === activeRoundThoughts
        && workspaceProposalIds(message) === expectedProposalIds) ?? null
    }

    function commitVisibleRound(saved: ChatMessageEntity | null, hadThoughts: boolean) {
      if (saved) {
        if (!regeneration) publishTurn(owner, saved)
        if (hadThoughts && liveThoughtsOpen && generationOwnsCurrentUi(owner)) {
          setOpenThoughtMessageIds(current => new Set(current).add(saved.id))
        }
      }
      updateReply(owner, { content: '', thoughts: '' })
    }

    async function persistInterruptedRound(status: Exclude<ChatMessageStatus, 'complete'>) {
      if (activeRoundPersisted) {
        const persisted = await listChatMessages(sourceBookId, activeChat.id)
        const last = persisted.find(message => message.responseId === responseId && message.roundNumber === roundNumber && !message.directImageRequest)
        if (last) {
          const saved = await updateChatMessage(last.id, { status, generationError })
          publishTurn(owner, saved)
        }
        return
      }
      const existing = await findAlreadyPersistedRound()
      if (existing) {
        activeRoundPersisted = true
        const saved = await updateChatMessage(existing.id, { status, generationError })
        commitVisibleRound(saved, Boolean(activeRoundThoughts))
        return
      }
      const saved = await persistAssistantRound(activeRoundContent, activeRoundThoughts, activeRoundExtras, status)
      activeRoundPersisted = Boolean(saved)
      commitVisibleRound(saved, Boolean(activeRoundThoughts))
    }

    try {
      const prepared = preparedInputs ?? await prepareAssistantGeneration(activeChat, requestHistory, owner, continuation?.baseRequest, continuation?.storyPosition, undefined, Boolean(regeneration))
      const storyPosition = activeChat.character || activeChat.worldId ? undefined : {
        sceneId: prepared.context.currentSceneId,
        loreOrderFingerprint: prepared.context.temporalOrderFingerprint,
      }
      assertGenerationOwnerCurrent(owner, activeChat)
      if (activeChat.character && continuation) { prepared.character = await captureCharacterFrame(activeChat, history); prepared.context = prepared.character.context }
      capturedBoundary = prepared.character?.boundary
      const { settings } = prepared
      // A resumed response must retain the exact provider prefix from its first round so
      // prompt caching remains effective even when approval changed workspace context.
      const baseRequest = continuation?.baseRequest
        ? structuredClone(continuation.baseRequest)
        : buildNormalizedRequest(activeChat, requestHistory, prepared)
      const runtimeParts: NormalizedRequestPart[] = continuation ? structuredClone(continuation.runtimeParts) : []
      const appendToolResult = (call: { id: string; function: { name: string; arguments?: string } }, content: string) => {
        const activity = toolActivityLabel(call.function.name, content)
        toolActivity.push(activity)
        toolExecutions.push({ callId: call.id, name: call.function.name, arguments: call.function.arguments || '{}', result: content, ok: activity.includes(' · failed:') ? false : activity.includes(' · succeeded') ? true : undefined })
        runtimeParts.push(normalizeRuntimeMessagePart({ id: `chat-tool-${responseId}-${call.id}`, sourceKind: 'app-managed', ownership: 'app-managed', name: call.function.name, message: { role: 'tool', tool_call_id: call.id, content } }))
      }
      if (continuation) {
        // Capture current profiles for this new operation without rewriting the cached prefix.
        if (continuation.baseRequest) runtimeParts.push(normalizeRuntimeMessagePart({
          id: `chat-media-${responseId}-${roundOffset + 1}`, sourceKind: 'app-managed', ownership: 'app-managed', name: 'Media models for this continuation',
          message: { role: 'system', content: `For this resumed assistant operation, the following media inventory supersedes earlier media inventories. It does not alter the character knowledge boundary.${imageModelInstructions(prepared.mediaSettings)}` },
        }))
        const outcomes = history.filter(message => !continuation.baseHistoryIds.includes(message.id)).flatMap(message => (['documentEdits', 'codexCreations', 'outlineActions', 'entityActions', 'imageGenerations'] as const).flatMap(field => (message[field] ?? []).map(item => {
          const { originalDraft: _original, ...outcome } = item as typeof item & { originalDraft?: unknown }
          return { kind: field, ...outcome }
        })))
        runtimeParts.push(normalizeRuntimeMessagePart({ id: `chat-continuation-${responseId}`, sourceKind: 'app-managed', ownership: 'app-managed', name: 'Continue with current proposal states', message: { role: 'user', content: `Continue the same response using the saved tool results. Do not repeat completed tool calls. Pending proposals are not applied; the following current proposal states supersede earlier tool summaries: ${projectProse(JSON.stringify(outcomes)).text}` } }))
      }
      // Keep OpenAI's opaque reasoning items out of persisted messages, drafts and previews.
      const openAIRounds = settings.provider === 'openai' ? new Map() : undefined
      for (const round of boundedChatRounds(maxRounds, controller.signal)) {
        updateReply(owner, { progress: { round: roundOffset + round + 1, limit: roundOffset + maxRounds } })
        const normalizedRequest = appendChatRuntimeMessages(baseRequest, runtimeParts)
        const finalizedRequest = finalizeChatProviderRequest(normalizedRequest, prepared.vision)
        if (generationOwnsCurrentUi(owner)) {
          if (prepared.vision) setLastFinalizedRequest({ ...finalizedRequest, messages: JSON.parse(finalizedRequest.diagnosticText).messages })
          else setLastFinalizedRequest(finalizedRequest)
        }
        const roundDiagnostics = generationContextDiagnostics(activeChat.model, activeChat.modelContextLength, activeChat.effectiveContextLimit, finalizedRequest.diagnosticText)
        if (!roundDiagnostics.limitValid) throw new Error(roundDiagnostics.limitError ?? 'The Chat context cap is invalid.')
        if (!roundDiagnostics.fits) throw new Error(`Chat context exceeded its usable budget after workspace tool results (~${roundDiagnostics.requestTokens.toLocaleString()} / ${roundDiagnostics.usableInputTokens.toLocaleString()} input tokens). Reduce context or raise the cap; Arc will not remove older turns automatically.`)
        roundNumber = roundOffset + round + 1
        toolActivity = []
        toolExecutions = []
        activeRoundContent = ''
        activeRoundThoughts = ''
        activeRoundExtras = {}
        activeRoundPersisted = false
        activeRoundStartedAt = Date.now()
        recovery?.finish()
        if (!regeneration) recovery = startRecovery(activeChat, history, responseId, roundNumber)
        const result = await streamChatCompletion({
          apiKey: settings.apiKey.trim(),
          baseUrl: settings.baseUrl,
          provider: settings.provider,
          model: activeChat.model,
          messages: finalizedRequest.messages,
          maxTokens: novelAiOutputTokens(settings),
          validateChatResponse: true,
          diagnosticRound: roundNumber,
          thinking: activeChat.thinking,
          thinkingEffort: activeChat.thinkingEffort,
          tools: finalizedRequest.tools,
          ...(openAIRounds && { openAIRounds }),
        }, (chunk) => {
          if (!ownsChatGeneration(generationOwners, owner) || controller.signal.aborted) return
          if (chunk.thoughts) {
            activeRoundThoughts += chunk.thoughts
            updateReply(owner, { thoughts: activeRoundThoughts })
            if (!activeRoundContent) setOwnedGenerationPhase(owner, 'thinking')
          }
          if (chunk.content) {
            activeRoundContent += chunk.content
            updateReply(owner, { content: activeRoundContent })
            setOwnedGenerationPhase(owner, 'writing')
          }
          recovery?.update(activeRoundContent, activeRoundThoughts)
        }, controller.signal, () => {
          if (!controller.signal.aborted) setOwnedGenerationPhase(owner, 'thinking')
        })
        if (result.usage && generationOwnsCurrentUi(owner)) setLastCacheUsage(result.usage)

        if (controller.signal.aborted || !ownsChatGeneration(generationOwners, owner)) break
        if (result.toolCalls.length) {
          setOwnedGenerationPhase(owner, 'using-tools')
          runtimeParts.push(normalizeRuntimeMessagePart({
            id: `chat-tool-round-${responseId}-${round + 1}-assistant`, sourceKind: 'app-managed', ownership: 'app-managed', name: `Tool round ${round + 1} assistant call`,
            message: { role: 'assistant', content: activeRoundContent || null, ...(activeRoundThoughts ? { reasoning_content: activeRoundThoughts } : {}), tool_calls: result.toolCalls },
          }))
          const roundProposals: ChatDocumentEditProposal[] = []
          const roundCodexCreations: ChatCodexCreationProposal[] = []
          const roundOutlineActions: ChatOutlineActionProposal[] = []
          const roundEntityActions: ChatEntityActionProposal[] = []
          for (const call of result.toolCalls) {
            controller.signal.throwIfAborted()
            const enabled = finalizedRequest.tools?.some(tool => tool.function.name === call.function.name)
            if (!enabled) { appendToolResult(call, JSON.stringify({ ok: false, error: 'This tool is unavailable for this request.' })); continue }
            if (call.function.name === 'generate_requested_image') {
              let content: string
              try {
                const args = JSON.parse(call.function.arguments || '{}')
                const user = [...requestHistory].reverse().find(message => message.role === 'user')
                if (!user?.id || typeof args.prompt !== 'string') throw new Error('The explicit originating image request is unavailable.')
                await ensureSourceHistoryStillCurrent()
                const result = await queueRequestedImage({ chat: activeChat, userMessageId: user.id, userText: user.content,
                  responseId, roundNumber, callId: call.id, prompt: args.prompt, mediaSettings: prepared.mediaSettings,
                  boundary: capturedBoundary, signal: controller.signal, expectedHistory: committed })
                const image = (await listChatMessages(sourceBookId, activeChat.id)).find(message => message.id === result.messageId)
                if (image && !result.reused) committed.push(image)
                commitVisibleRound(image ?? null, false)
                content = JSON.stringify({ ok: true, ...result, message: result.reused ? 'This turn already has one image request. No new job was queued.' : result.proposalId ? 'NovelAI proposal ready. The user must review it and press Generate. No image queued.' : 'One image queued; its status and Keep/Discard controls appear in this answer.' })
              } catch (error) {
                if (error instanceof ChatHistoryChangedError) {
                  historyInvalidated = true
                  controller.abort()
                  throw error
                }
                content = JSON.stringify({ ok: false, error: (error as Error).message })
              }
              appendToolResult(call, content); continue
            }
            if (prepared.character && call.function.name !== 'propose_image_generation') { const content = executeCharacterRead(prepared.character, call); appendToolResult(call, content); continue }
            if (call.function.name === 'search_passages') {
              // Some providers reuse call IDs in successive rounds. Scope the citation links to this round.
              const search = await executePassageSearch(sourceBookId, { ...call, id: `${roundNumber}-${call.id}` }, prepared.context.currentSceneId)
              appendToolResult(call, search.content)
              continue
            }
            const cutoffRead = await executeCodexCutoffRead(sourceBookId, call, prepared.context.temporalCodex, prepared.context.currentSceneId)
            if (cutoffRead !== undefined) {
              appendToolResult(call, cutoffRead)
            } else if (call.function.name === 'present_brainstorm') {
              const execution = executeBrainstormTool(call)
              if (execution.brainstorm) activeRoundExtras.brainstorms = [...(activeRoundExtras.brainstorms ?? []), execution.brainstorm]
              appendToolResult(call, execution.content)
            } else if (call.function.name === 'propose_image_generation') {
              const execution = executeImageProposal(call, prepared.mediaSettings)
              if (execution.imageGeneration) activeRoundExtras.imageGenerations = [...(activeRoundExtras.imageGenerations ?? []), execution.imageGeneration]
              appendToolResult(call, execution.content)
            } else if (chatManagementToolNames.has(call.function.name)) {
              const execution = await executeChatManagementTool(sourceBookId, call, prepared.context)
              if (execution.entityAction) {
                roundEntityActions.push(execution.entityAction)
                activeRoundExtras.entityActions = roundEntityActions
              }
              appendToolResult(call, execution.content)
            } else if (chatOutlineToolNames.has(call.function.name)) {
              const execution = await executeChatOutlineTool(sourceBookId, call)
              if (execution.outlineAction) {
                roundOutlineActions.push(execution.outlineAction)
                activeRoundExtras.outlineActions = roundOutlineActions
              }
              appendToolResult(call, execution.content)
            } else if (chatEntityToolNames.has(call.function.name)) {
              const execution = await executeChatEntityTool(sourceBookId, call)
              if (execution.entityAction) {
                roundEntityActions.push(execution.entityAction)
                activeRoundExtras.entityActions = roundEntityActions
              }
              appendToolResult(call, execution.content)
            } else {
              const execution = await executeChatWorkspaceTool(sourceBookId, call, prepared.context)
              if (execution.proposal) {
                roundProposals.push(execution.proposal)
                activeRoundExtras.documentEdits = roundProposals
              }
              if (execution.codexCreation) {
                roundCodexCreations.push(execution.codexCreation)
                activeRoundExtras.codexCreations = roundCodexCreations
              }
              appendToolResult(call, execution.content)
            }
          }

          let saved = await persistAssistantRound(activeRoundContent, activeRoundThoughts, activeRoundExtras)
          activeRoundPersisted = Boolean(saved)
          if (saved && hasInteractiveToolResult(saved)) {
            if (hasPendingApproval(saved)) {
              awaitingApproval = true
              const persisted = regeneration ? [...history, ...staged] : await listChatMessages(sourceBookId, activeChat.id)
              saved = await saveRoundState(saved.id, {
                status: 'waiting',
                continuation: {
                  baseHistoryIds: requestHistory.map(message => message.id),
                  historySignature: chatHistorySignature(persisted),
                  baseRequest: structuredClone(baseRequest),
                  storyPosition,
                  runtimeParts: structuredClone(runtimeParts),
                  maxRounds,
                  reason: 'approval',
                  responseId,
                },
              })
            }
            commitVisibleRound(saved, Boolean(activeRoundThoughts))
            completed = true
            break
          }
          commitVisibleRound(saved, Boolean(activeRoundThoughts))
          if (controller.signal.aborted) break
          setOwnedGenerationPhase(owner, 'thinking')
          continue
        }

        const saved = await persistAssistantRound(activeRoundContent, activeRoundThoughts)
        activeRoundPersisted = Boolean(saved)
        commitVisibleRound(saved, Boolean(activeRoundThoughts))
        if (saved?.content && settings.speech.readAloudAfterGeneration && generationOwnsCurrentUi(owner)) {
          void startTtsSession(settings.speech, saved.content, `Chat · ${activeChat.title}`, { bookId: sourceBookId, entityId: saved.id }).catch((error) => onToast(error instanceof Error ? error.message : 'Automatic read aloud failed.'))
        }
        completed = true
        break
      }
      if (!completed && !controller.signal.aborted && lastRoundMessage) {
        const persisted = regeneration ? [...history, ...staged] : await listChatMessages(sourceBookId, activeChat.id)
        const saved = await saveRoundState((lastRoundMessage as ChatMessageEntity).id, { status: 'limited', continuation: { baseHistoryIds: requestHistory.map(message => message.id), historySignature: chatHistorySignature(persisted), baseRequest: structuredClone(baseRequest), storyPosition, runtimeParts: structuredClone(runtimeParts), maxRounds, reason: 'round-limit', responseId } })
        if (!regeneration) publishTurn(owner, saved)
      }
      if (regeneration && !controller.signal.aborted) {
        const branch = await commitRegeneration(activeChat, regeneration.expected, regeneration.firstId, staged)
        publishTurn(owner, branch.messages.at(-1)!, branch)
      }
    } catch (error) {
      const aborted = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')
      if (historyInvalidated) {
        if (generationOwnsCurrentUi(owner)) onToast(error instanceof Error ? error.message : 'Chat history changed while this response was generating. The streamed reply was not saved.')
      } else if (!aborted) {
        unexpectedFailure = true
        generationError = error instanceof Error ? error.message : 'Chat generation stopped unexpectedly.'
        if (generationOwnsCurrentUi(owner)) onToast(generationError)
      }
    } finally {
      const stopped = controller.signal.aborted
      if (!regeneration && !historyInvalidated && ownsChatGeneration(generationOwners, owner) && (stopped || unexpectedFailure)) {
        try {
          await persistInterruptedRound(stopped ? 'stopped' : 'failed')
        } catch {
          // Keep the already streamed partial visible until teardown even if persistence fails.
        }
      }
      if (historyInvalidated || activeRoundPersisted || (!unexpectedFailure && !stopped)) recovery?.finish()
      else recovery?.interrupt()
      const refreshed = await getChat(activeChat.id).catch(() => undefined)
      const outcome = historyInvalidated || unexpectedFailure ? 'failed' : stopped ? 'stopped' : awaitingApproval ? 'approval' : 'ready'
      finishReply(owner, outcome, refreshed?.title ?? activeChat.title)
      if (refreshed?.bookId === sourceBookId) applyIfCurrentChat(activeChat, () => setChat(refreshed))
    }
  }

  async function continueResponse(message: ChatMessageEntity) {
    if (!chat || !isCurrentChat(chat) || generating) return
    const sourceChat = chat
    const owner = reserveGeneration(sourceChat)
    if (!owner) return
    try {
      await withChatGenerationLock(sourceChat, async () => {
        assertGenerationOwnerCurrent(owner, sourceChat)
        // Claiming consumes Continue. Leave it available if the user needs to
        // restore the connection or choose a model that can replay tool rounds.
        const connection = chatConnection(sourceChat)
        assertChatConnection(connection, sourceChat.model)
        const saved = message.continuation
        if ((saved?.baseRequest?.providerTools.length || saved?.runtimeParts.some(part => part.role === 'tool')) &&
            !chatSupportsTools(connection, sourceChat.model)) {
          throw new Error('Choose a tool-capable model in Chat settings to continue this response, or send a new message.')
        }
        const captured = await claimChatContinuation(sourceChat.bookId, sourceChat.id, message.id)
        assertGenerationOwnerCurrent(owner, sourceChat)
        await runAssistantGeneration(sourceChat, captured.history, owner, undefined, captured.continuation)
      })
      await reloadMessages()
    } catch (error) {
      finishReply(owner, owner.controller.signal.aborted ? 'stopped' : 'failed', sourceChat.title)
      onToast(error instanceof Error ? error.message : 'Could not continue this response.')
      await reloadMessages().catch(() => undefined)
    }
  }

  async function send(textOverride?: string) {
    if (!chat || generating || !isCurrentChat(chat)) return false
    // A swipe can start a database swap before React renders the busy state.
    if (switchingVersion.current || switching) {
      onToast('Wait for the reply version to open before sending.', 'warning')
      return false
    }
    if (editingId) {
      onToast('Save or cancel the message edit before sending.', 'warning')
      return false
    }
    const sourceChat = chat
    const text = (textOverride ?? draft).trim()
    if (!text) return false

    const owner = createChatGenerationOwner(sourceChat.bookId, sourceChat.id)
    if (!registerChatGeneration(generationOwners, owner)) {
      onToast('This Chat already has a generation finishing. Try again when it completes.')
      return false
    }
    beginGenerationUi(owner)
    const submitted = textOverride === undefined ? draftData : undefined
    const submittedBase = submitted && draftBase(key)
    const discussion = submitted && passage
    const mediaDraft = textOverride === undefined ? attachments.draft : undefined
    const attached = submitted && trimMentions(submitted.text, submitted.mentions)
    let persisted = false

    try {
      await withChatGenerationLock(sourceChat, () => runChatSendPipeline({
        preflight: async () => {
          const durableHistory = await listChatMessages(sourceChat.bookId, sourceChat.id)
          assertGenerationOwnerCurrent(owner, sourceChat)
          const previewHistory: ChatRequestHistoryItem[] = [...durableHistory, { role: 'user', content: text, discussion, mentions: attached }]
          if (textOverride === undefined && !mediaDraft) throw new Error(attachments.error || 'Wait for attachments to load before sending.')
          const selection = mediaDraft && prepareAttachments(mediaDraft, explicitlyRequestsImage(text))
          const media = mediaDraft && selection ? { draft: mediaDraft, selection } : undefined
          if (selection?.mode === 'reference' || selection?.mode === 'modify') {
            if (discussion || attached?.length) throw new Error('Use Discuss to send book references with images, or remove the references before generating an image.')
            if (sourceChat.worldId) throw new Error('Image generation requires a book chat.')
            const proposal = attachmentProposal(text, selection, await loadBookImageSettings(sourceChat.bookId))
            return { durableHistory, media, proposal }
          }
          const prepared = await prepareAssistantGeneration(sourceChat, previewHistory, owner, undefined, undefined, durableHistory, false, selection)
          return { durableHistory, prepared, media }
        },
        persist: async ({ durableHistory, media, proposal }) => {
          assertGenerationOwnerCurrent(owner, sourceChat)
          // Crossing book boundaries before the first write still cancels preflight.
          if (selectedBookIdRef.current !== owner.bookId) {
            owner.controller.abort()
            throw new DOMException('Book changed during send.', 'AbortError')
          }
          const userMessage = await createChatMessage(sourceChat, 'user', text, {
            discussion, mentions: attached, ...(proposal ? { imageGenerations: [proposal] } : {}),
          }, media, durableHistory)
          persisted = true
          if (submitted?.text === draft) {
            const expanded = expandedDraft.current
            if (expanded?.key === key && expanded.opening?.revision === submitted.revision) expanded.sent = true
            clearDraft(key, submitted.revision, submittedBase)
          }
          const history = [...durableHistory, userMessage]
          publishTurn(owner, userMessage)
          if (media && isCurrentChat(sourceChat)) await attachments.refresh().catch(() => onToast('Reopen the chat to refresh the attachments.'))
          return { history }
        },
        generate: async ({ prepared, proposal }, { history }) => {
          if (proposal) {
            // The generation tool previews the configured model and sources.
            // Only its Generate action may approve a paid request.
            finishReply(owner, 'ready', sourceChat.title)
            if (isCurrentChat(sourceChat)) await reloadMessages()
            return
          }
          await runAssistantGeneration(sourceChat, history, owner, prepared)
        },
        onPostPersistError: (error) => {
          finishReply(owner, owner.controller.signal.aborted ? 'stopped' : 'failed', sourceChat.title)
          if (!(error instanceof DOMException && error.name === 'AbortError')) {
            onToast(error instanceof Error ? error.message : 'Chat generation stopped unexpectedly.')
          }
        },
      }))
    } catch (error) {
      finishReply(owner, owner.controller.signal.aborted ? 'stopped' : 'failed', sourceChat.title)
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        onToast(error instanceof Error ? error.message : 'Could not send the message.')
      }
    }
    return persisted
  }

  function stop() {
    const owner = getChatGenerationOwner(generationOwners, selectedBookIdRef.current, selectedChatIdRef.current)
    if (!owner) return
    setOwnedGenerationPhase(owner, 'stopping')
    abortChatGeneration(generationOwners, owner.bookId, owner.chatId)
  }

  async function deleteFrom(message: ChatMessageEntity) {
    if (summaryProposalOwnerRef.current) { onToast('Stop summary generation before changing Chat history.'); return }
    if (generating) { onToast('Stop the current response before deleting Chat history.'); return }
    const warning = messages.some(item => item.order >= message.order && item.versionSetId)
      ? 'Delete this message and everything after it, including all versions of those answers and their discussions?'
      : 'Delete this message and everything after it in this chat?'
    if (!chat || !isCurrentChat(chat) || !window.confirm(warning)) return
    const sourceChat = chat
    try {
      await deleteMessageAndFollowing(sourceChat.bookId, sourceChat.id, message.order, messages)
      if (isCurrentChat(sourceChat)) await reloadMessages()
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not delete the message.')
    }
  }

  function beginEdit(message: ChatMessageEntity) {
    if (switchingVersion.current || switching) { onToast('Wait for the reply version to open before editing.', 'warning'); return }
    if (editingId) { onToast('Save or cancel the current message edit first.', 'warning'); return }
    if (summaryProposalOwnerRef.current) { onToast('Stop summary generation before changing Chat history.'); return }
    if (generating) { onToast('Stop the current response before editing Chat history.'); return }
    setEditingId(message.id)
    setEditingValue(message.content)
  }

  async function saveAndRegenerate(message: ChatMessageEntity) {
    if (!chat || !isCurrentChat(chat)) return
    try {
      // Refuse the edit before it can truncate history in another tab's chat.
      await withChatGenerationLock(chat, () => saveEdit(message, true))
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not start regeneration.')
    }
  }

  async function saveEdit(message: ChatMessageEntity, regenerate: boolean) {
    if (summaryProposalOwnerRef.current) { onToast('Stop summary generation before changing Chat history.'); return }
    if (generating) { onToast('Stop the current response before saving a Chat history edit.'); return }
    if (!chat || !isCurrentChat(chat) || !editingValue.trim()) return
    const sourceChat = chat
    try {
      if (regenerate && messages.some(item => item.order > message.order) &&
          !window.confirm('Save this edit and delete all following messages, including alternate replies, before regenerating?')) return
      const updated = await editChatMessage(message, messages, editingValue.trim(), regenerate)
      if (!isCurrentChat(sourceChat)) return
      setEditingId('')
      if (regenerate && message.role === 'user') {
        setChat(updated.chat)
        setMessages(updated.messages)
        await runAssistantGeneration(updated.chat, updated.messages)
      } else {
        await reloadMessages()
      }
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not edit the message.')
    }
  }

  async function chooseVersion(firstId: string, targetId: string) {
    if (!chat || !isCurrentChat(chat) || switchingVersion.current || editingId ||
        generating || liveReply(chat.bookId, chat.id) || summaryProposalOwnerRef.current) return
    switchingVersion.current = true
    setSwitching(true)
    try {
      const branch = await switchReplyVersion(chat, firstId, targetId)
      if (!isCurrentChat(chat)) return
      // Keep the chosen answer in view when restoring a long continuation.
      followOutputRef.current = false
      setFollowOutput(false)
      setEditingId('')
      setPreviewMention(undefined)
      setLastFinalizedRequest(null)
      setLastCacheUsage(null)
      setChat(branch.chat)
      setMessages(branch.messages)
      requestAnimationFrame(() => {
        if (!isCurrentChat(chat)) return
        const rows = messagesRef.current?.querySelectorAll<HTMLElement>('[data-message-id]')
        const answer = Array.from(rows ?? []).find(row => row.dataset.messageId === targetId)
        answer?.scrollIntoView?.({ block: 'nearest' })
      })
    } catch (error) {
      if (isCurrentChat(chat)) onToast(error instanceof Error ? error.message : 'Could not switch reply versions.')
    } finally {
      switchingVersion.current = false
      if (mounted.current) setSwitching(false)
    }
  }

  async function regenerate(message: ChatMessageEntity) {
    if (summaryProposalOwnerRef.current) { onToast('Stop summary generation before changing Chat history.'); return }
    if (!chat || !isCurrentChat(chat) || message.role !== 'assistant' || generating) return
    const sourceChat = chat
    try {
      await withChatGenerationLock(sourceChat, async () => {
        const expected = await listChatMessages(sourceChat.bookId, sourceChat.id)
        const index = expected.findIndex(item => item.id === message.id)
        if (index < 0 || !isCurrentChat(sourceChat)) return
        await runAssistantGeneration(sourceChat, expected.slice(0, index), undefined, undefined, undefined,
          { expected, firstId: message.id })
      })
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not regenerate the message.')
    }
  }

  async function fork(message: ChatMessageEntity) {
    if (!chat || !isCurrentChat(chat)) return
    const sourceChat = chat
    try {
      const forked = await forkChat(sourceChat, message.order)
      if (isCurrentChat(sourceChat) && forked.bookId === sourceChat.bookId) onChatChange(forked.id)
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not fork the chat.')
    }
  }

  async function reloadAndContinueAfterProposal(message: ChatMessageEntity) {
    const refreshed = await reloadMessages()
    const latest = refreshed.at(-1)
    if (latest?.id === message.id && latest.continuation?.reason === 'approval' && !latest.continuedAt && !hasPendingApproval(latest)) {
      void continueResponse(latest)
    }
    return refreshed
  }

  async function applyProposal(message: ChatMessageEntity, proposal: ChatDocumentEditProposal) {
    try {
      if (await onBeforeArticleAction?.() === false) throw new Error('The current document could not be saved. Retry saving before applying the proposal.')
      if (!isCurrentChat({ id: message.parentId, bookId: message.bookId })) return
      await applyChatDocumentEdit(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
      onToast(`Applied changes to “${proposal.entityTitle}”.`, 'success')
    } catch (error) {
      await reloadMessages().catch(() => undefined)
      onToast(error instanceof Error ? error.message : 'Could not apply the proposed edit.')
    }
  }

  async function rejectProposal(message: ChatMessageEntity, proposal: ChatDocumentEditProposal) {
    try {
      await rejectChatDocumentEdit(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not reject the proposed edit.')
    }
  }

  async function createCodexProposal(message: ChatMessageEntity, proposal: ChatCodexCreationProposal) {
    try {
      if (await onBeforeArticleAction?.() === false) throw new Error('The current document could not be saved. Retry saving before creating the article.')
      if (!isCurrentChat({ id: message.parentId, bookId: message.bookId })) return
      await createChatCodexEntry(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
      onToast(`Created Codex entry “${proposal.title}”.`, 'success')
    } catch (error) {
      await reloadMessages().catch(() => undefined)
      onToast(error instanceof Error ? error.message : 'Could not create the proposed Codex entry.')
    }
  }

  async function rejectCodexProposal(message: ChatMessageEntity, proposal: ChatCodexCreationProposal) {
    try {
      await rejectChatCodexEntry(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not reject the Codex proposal.')
    }
  }

  async function applyEntityProposal(message: ChatMessageEntity, proposal: ChatEntityActionProposal) {
    if (!isCurrentChat({ id: message.parentId, bookId: message.bookId })) return
    const owner = { id: proposal.id, controller: new AbortController() }
    const isSummary = proposal.operation?.kind === 'summary'
    if (isSummary) {
      if (summaryProposalOwnerRef.current) return
      summaryProposalOwnerRef.current = owner
      setSummaryProposalId(proposal.id)
    }
    try {
      await applyChatEntityAction(message.id, proposal.id, owner.controller.signal)
      if (!isCurrentChat({ id: message.parentId, bookId: message.bookId })) return
      await reloadAndContinueAfterProposal(message)
      const verb = isSummary ? 'Regenerated summary for' : proposal.action === 'create_note' ? 'Created' : proposal.action === 'rename' ? 'Renamed' : proposal.action === 'delete' ? 'Deleted' : 'Updated'
      onToast(`${verb} “${proposal.entityTitle}”.`, 'success')
    } catch (error) {
      if (!isCurrentChat({ id: message.parentId, bookId: message.bookId })) return
      await reloadMessages().catch(() => undefined)
      onToast(owner.controller.signal.aborted ? 'Summary generation stopped.' : error instanceof Error ? error.message : 'Could not apply the entity proposal.')
    } finally {
      if (summaryProposalOwnerRef.current === owner) {
        summaryProposalOwnerRef.current = null
        setSummaryProposalId('')
      }
    }
  }

  async function rejectEntityProposal(message: ChatMessageEntity, proposal: ChatEntityActionProposal) {
    try {
      await rejectChatEntityAction(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not reject the entity proposal.')
    }
  }

  async function copyMessage(message: ChatMessageEntity) {
    if (!message.content) return
    try {
      await copyChatText(message.content)
      setCopiedMessageId(message.id)
      if (copyResetRef.current) clearTimeout(copyResetRef.current)
      copyResetRef.current = setTimeout(() => {
        setCopiedMessageId((current) => current === message.id ? '' : current)
        copyResetRef.current = null
      }, 1600)
    } catch {
      onToast('Could not copy this message to the clipboard.')
    }
  }

  async function applyOutlineProposal(message: ChatMessageEntity, proposal: ChatOutlineActionProposal) {
    try {
      await applyChatOutlineAction(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
      onToast(`Approved ${proposal.action} for “${proposal.entityTitle}”.`, 'success')
    } catch (error) {
      await reloadMessages().catch(() => undefined)
      onToast(error instanceof Error ? error.message : 'Could not apply the outline proposal.')
    }
  }

  async function rejectOutlineProposal(message: ChatMessageEntity, proposal: ChatOutlineActionProposal) {
    try {
      await rejectChatOutlineAction(message.id, proposal.id)
      await reloadAndContinueAfterProposal(message)
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not reject the outline proposal.')
    }
  }

  function setPersistedThoughtsOpen(messageId: string, open: boolean) {
    setOpenThoughtMessageIds((current) => {
      const next = new Set(current)
      if (open) next.add(messageId)
      else next.delete(messageId)
      return next
    })
  }

  function jumpToLatest() {
    setFind(undefined)
    followOutputRef.current = true
    setFollowOutput(true)
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }

  async function readAloud(message: ChatMessageEntity) {
    if (!chat || !isCurrentChat(chat) || !message.content.trim()) return
    const sourceChat = chat
    try {
      const settings = await getChatBookAiSettings(sourceChat.bookId)
      if (!isCurrentChat(sourceChat)) return
      await startTtsSession(settings.speech, message.content, `Chat · ${sourceChat.title}`, { bookId: sourceChat.bookId, entityId: message.id, entityIds: groupChatAnswers(messages).find(group => group.messages.some(item => item.id === message.id))?.messages.map(item => item.id) })
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Could not start text to speech.')
    }
  }

  function renderUserMessage(message: ChatMessageEntity) {
    return <article className="message user" key={message.id} data-message-id={message.id}>
      {editingId === message.id ? <InlineMessageEdit value={editingValue} onChange={setEditingValue} onCancel={() => setEditingId('')} onSave={() => { void saveEdit(message, false) }} onSaveAndRegenerate={message.imageGenerations?.length ? undefined : () => { void saveAndRegenerate(message) }} /> : <>
        <div className="bubble chat-markdown-bubble">
          {message.discussion?.bookId === bookId && <PassageQuote passage={message.discussion} onOpen={onOpenDiscussion} />}
          {message.hasChatAttachments && <MessageAttachments message={message} onAttach={attachFromChat} />}
          <MarkdownMessage onArticleLink={onOpenArticle} content={message.content} mentions={message.mentions} onMention={setPreviewMention} />
          {message.imageGenerations?.map(proposal => <ImageProposalCard key={proposal.id} message={message} proposal={proposal} onAttach={attachFromChat} />)}
        </div>
        <div className="message-tools"><IconButton className="chat-icon-action" variant="ghost" aria-label={copiedMessageId === message.id ? 'Copied message' : 'Copy message'} title={copiedMessageId === message.id ? 'Copied' : 'Copy'} onClick={() => { void copyMessage(message) }}>{copiedMessageId === message.id ? <Check /> : <Copy />}</IconButton><IconButton className="chat-icon-action" variant="ghost" aria-label="Edit message" disabled={generating || Boolean(summaryProposalId)} title={summaryProposalId ? 'Stop summary generation before changing history' : generating ? 'Stop the current response before editing history' : 'Edit'} onClick={() => beginEdit(message)}><Pencil /></IconButton><IconButton className="chat-icon-action" variant="ghost" aria-label="Delete message and following messages" disabled={generating || Boolean(summaryProposalId)} title={summaryProposalId ? 'Stop summary generation before changing history' : generating ? 'Stop the current response before deleting history' : 'Delete'} onClick={() => { void deleteFrom(message) }}><Trash2 /></IconButton></div>
      </>}
    </article>
  }

  function renderWorkspaceCards(message: ChatMessageEntity) {
    return <div>
              {message.documentEdits?.length ? <div className="chat-document-edits">{message.documentEdits.map((proposal) => <DocumentEditCard key={proposal.id} editor={<ProposalDraftEditor message={message} field="documentEdits" proposal={proposal} onSaved={reloadMessages} />} proposal={proposal} onApply={() => { void applyProposal(message, proposal) }} onReject={() => { void rejectProposal(message, proposal) }} />)}</div> : null}
              {message.codexCreations?.length ? <div className="chat-document-edits">{message.codexCreations.map((proposal) => <CodexCreationCard key={proposal.id} editor={<ProposalDraftEditor message={message} field="codexCreations" proposal={proposal} onSaved={reloadMessages} />} proposal={proposal} onCreate={() => { void createCodexProposal(message, proposal) }} onReject={() => { void rejectCodexProposal(message, proposal) }} />)}</div> : null}
              {message.outlineActions?.length ? <div className="chat-document-edits">{message.outlineActions.map((proposal) => <OutlineActionCard key={proposal.id} editor={<ProposalDraftEditor message={message} field="outlineActions" proposal={proposal} onSaved={reloadMessages} />} proposal={proposal} onApply={() => { void applyOutlineProposal(message, proposal) }} onReject={() => { void rejectOutlineProposal(message, proposal) }} />)}</div> : null}
              {message.entityActions?.length ? <div className="chat-document-edits">{message.entityActions.map((proposal) => <EntityActionCard key={proposal.id} editor={<ProposalDraftEditor message={message} field="entityActions" proposal={proposal} onSaved={reloadMessages} />} proposal={proposal} running={summaryProposalId === proposal.id} summaryBusy={Boolean(summaryProposalId)} onStop={() => summaryProposalOwnerRef.current?.controller.abort()} onApply={() => { void applyEntityProposal(message, proposal) }} onReject={() => { void rejectEntityProposal(message, proposal) }} />)}</div> : null}
    </div>
  }

  function renderAssistantAnswer(answerMessages: ChatMessageEntity[], passages?: Map<string, PassageCitation>) {
    const first = answerMessages[0]
    const last = answerMessages.at(-1)!
    const prose = answerProse(answerMessages)
    const waitingForApproval = Boolean(last.continuation?.reason === 'approval' && !last.continuedAt && hasPendingApproval(last))
    const responseStillGenerating = generating && messages.at(-1)?.id === last.id
    return <article className="message assistant chat-answer-group" key={first.id} aria-label="Assistant answer">
      <div className="chat-message-stack">
        {answerMessages.map((message, index) => {
          const executions = messageToolExecutions(message)
          return <section className="chat-answer-round" key={message.id} data-message-id={message.id}>
            <header className="chat-round-heading"><strong>Round {message.roundNumber ?? index + 1}</strong><span>{executions.length ? `${executions.length} tool ${executions.length === 1 ? 'call' : 'calls'}` : message.content ? 'Response' : 'Reasoning'}</span></header>
            {editingId === message.id ? <InlineMessageEdit value={editingValue} onChange={setEditingValue} onCancel={() => setEditingId('')} onSave={() => { void saveEdit(message, false) }} /> : <>
              {message.thoughts && <Disclosure className="chat-thoughts" title="Thoughts" open={openThoughtMessageIds.has(message.id)} onToggle={(event) => setPersistedThoughtsOpen(message.id, event.currentTarget.open)}>{message.thoughts}</Disclosure>}
              {message.content && <div className="chat-assistant-body">{chat?.character ? <CharacterMessage content={message.content} participants={chat.character.participants} render={text => <MarkdownMessage onArticleLink={onOpenArticle} content={text} />} /> : <MarkdownMessage onArticleLink={onOpenArticle} passages={passages} onOpenPassage={onOpenPassage} content={message.content} />}</div>}
            </>}
            {message.status === 'failed' && message.generationError && <p className="chat-generation-error" role="alert">{message.generationError}</p>}
            {executions.length ? <div className="chat-round-tools" aria-label={`Round ${message.roundNumber ?? index + 1} tool calls`}>{executions.map(execution => <Disclosure className={`chat-tool-execution ${execution.ok === false ? 'failed' : execution.ok === true ? 'succeeded' : ''}`} title={<><code>{execution.name}</code><span>{execution.ok === false ? 'Failed' : execution.ok === true ? 'Succeeded' : 'Result'}</span></>} key={execution.callId}>
              <div>{execution.arguments ? <section><strong>Arguments</strong><pre>{formatToolPayload(execution.arguments)}</pre></section> : null}<section><strong>Result</strong><pre>{formatToolPayload(execution.result)}</pre></section></div>
            </Disclosure>)}</div> : null}
            {(message.brainstorms ?? []).map(brainstorm => <BrainstormCard key={brainstorm.id} message={message} brainstorm={brainstorm} disabled={generating} onSaved={reloadMessages} onSend={text => isCurrentChat({ id: message.parentId, bookId: message.bookId }) ? send(text) : Promise.resolve(false)} />)}
            {renderWorkspaceCards(message)}
            {message.directImageRequest?.jobId && <section className="chat-media-card image-ui"><strong>Requested image</strong><ImageJobs messageId={message.id} direct onAttach={attachFromChat} /></section>}
            {(message.imageGenerations ?? []).map(proposal => <ImageProposalCard key={proposal.id} message={message} proposal={proposal} onAttach={attachFromChat} onResolved={() => { void reloadAndContinueAfterProposal(message) }} />)}
          </section>
        })}
        {passages && passages.size > 0 && <Disclosure className="chat-passage-results" title={`Matching passages (${passages.size})`}>
          <ul>{Array.from(passages, ([href, citation]) => <li key={href}><button type="button" disabled={!onOpenPassage} onClick={() => onOpenPassage?.(citation)}>
            <strong>{citation.sceneTitle}</strong><span>{citation.quote}</span>
          </button></li>)}</ul>
        </Disclosure>}
        {!responseStillGenerating && <>
          {last.status && last.status !== 'complete' && <small className="chat-message-status">{last.status === 'waiting' ? 'Waiting for your approval' : last.status === 'limited' ? `Limit reached · ${last.continuation?.maxRounds ?? last.roundNumber ?? 8} model rounds` : last.status === 'failed' ? 'Interrupted' : 'Stopped'}</small>}
          {waitingForApproval && <p className="chat-approval-wait">The agent is paused. Approve or reject the action above; it will continue with the actual result.</p>}
          {last.continuation && !last.continuedAt && messages.at(-1)?.id === last.id && !waitingForApproval && <Button className="chat-continue" disabled={generating} onClick={() => { void continueResponse(last) }}>Continue</Button>}
          <div className="message-tools chat-answer-tools">
            <IconButton className="chat-icon-action" variant="ghost" aria-label={copiedMessageId === last.id ? 'Copied answer' : 'Copy answer'} title={copiedMessageId === last.id ? 'Copied' : 'Copy'} disabled={!prose} onClick={() => { void copyMessage({ ...last, content: prose }) }}>{copiedMessageId === last.id ? <Check /> : <Copy />}</IconButton>
            {replyNotes.button(answerMessages, Boolean(prose))}
            {answerMessages.length === 1 && <IconButton className="chat-icon-action" variant="ghost" aria-label="Edit answer" title="Edit" disabled={generating || Boolean(summaryProposalId)} onClick={() => beginEdit(last)}><Pencil /></IconButton>}
            <IconButton className="chat-icon-action" variant="ghost" aria-label="Fork from answer" title="Fork" onClick={() => { void fork(last) }}><GitFork /></IconButton>
            <IconButton className="chat-icon-action" variant="ghost" aria-label="Read answer aloud" title="Read aloud" disabled={!prose} onClick={() => { void readAloud({ ...last, content: prose }) }}><Volume2 /></IconButton>
            <IconButton className="chat-icon-action" variant="ghost" aria-label="Regenerate answer" title="Regenerate" disabled={generating || Boolean(summaryProposalId)} onClick={() => { void regenerate(first) }}><RefreshCw /></IconButton>
            <IconButton className="chat-icon-action" variant="ghost" aria-label="Delete answer and following messages" title="Delete" disabled={generating || Boolean(summaryProposalId)} onClick={() => { void deleteFrom(first) }}><Trash2 /></IconButton>
          </div>
        </>}
        {first.versionSetId && <ReplyVersions activeId={first.id}
          versions={versions.filter(item => item.setId === first.versionSetId)}
          disabled={switching || generating || Boolean(editingId || summaryProposalId)}
          onSelect={targetId => { void chooseVersion(first.id, targetId) }} />}
      </div>
    </article>
  }

  const previewMediaSettings = chat && isCurrentChat(chat) && promptPreviewMedia?.bookId === bookId && promptPreviewMedia.chatId === chatId ? promptPreviewMedia.settings : undefined
  const previewContext = previewMediaSettings ? promptPreviewContext : null
  // Only the open composer preview needs a freshly assembled request. Replaying
  // the last request here would clone and serialize its full history on each token.
  const compositionTemplates = promptOpen ? [compositionDraft.systemPrompt, ...compositionDraft.predefinedMessages.filter((message) => message.enabled).map((message) => message.template)] : []
  const safeBookPromptValues = chat?.character || chat?.worldId ? emptyCharacterBook : bookPromptValues
  const compositionDiagnostics = compositionTemplates.flatMap((template) => promptTemplateDiagnostics(template, 'assistant', previewContext ? chatRequestValues(safeBookPromptValues, previewContext, previewCharacter?.instructions, previewMediaSettings) : bookTemplateValues(safeBookPromptValues)))
  // The settings sheet is mounted even while closed. Losing storage access
  // must not unmount the composer. Send still requires the real connection.
  let displaySettings
  try { displaySettings = chat && loadAiSettings() } catch { /* Show the unavailable state below. */ }
  const previewRequest = promptOpen && chat && previewContext && displaySettings
    ? assembleChatGenerationRequest({ scope: chat.worldId ? 'world' : 'book', composition: compositionDraft, book: safeBookPromptValues, context: previewContext, mediaSettings: previewMediaSettings, skills: promptPreviewSkills, loreTypes: promptPreviewTypes, history: messages, chatMemory: chat.chatMemory, restrictedInstructions: previewCharacter?.instructions, textOnly: !chatSupportsTools(chatConnection(chat, displaySettings), chat.model), tools: availableChatTools(Boolean(chat.character), messages, chat.worldId ? 'world' : 'book') })
    : null
  const previewFinalizedRequest = previewRequest ? finalizeChatProviderRequest(previewRequest) : null
  const previewDiagnostics = chat && previewRequest
    ? generationContextDiagnostics(chat.model, chat.modelContextLength, chat.effectiveContextLimit, previewFinalizedRequest?.diagnosticText ?? '')
    : null
  const workspaceWarning = !promptOpen || chat?.character ? '' : chatWorkspaceInstructionsWarning(compositionDraft)
  const draftNotice = <DraftRecovery key={draftData?.revision} storageKey={key} status={saveStatus} text={draft} quote={passage?.text} />
  const generationContinuesAnswer = generating && messages.at(-1)?.role === 'assistant'

  if (!chatId) return <section className="conversation chat-empty"><MessageCircle aria-hidden="true" /><strong>No chat selected</strong><p>Create or open a chat from the Chat panel.</p></section>
  if (!chat || !isCurrentChat(chat)) return <section className="conversation chat-empty"><span className="chat-loading" /> <p>Loading chat…</p></section>

  return <>
    {replyNotes.confirmation}
    {memoryControls.dialog}
    {previewMention && <MentionPreview chat={chat} currentSceneId={currentSceneId} mention={previewMention} onClose={() => setPreviewMention(undefined)} />}
    <section className="conversation functional-chat">
      <header><small>{chat.character ? 'Character chat' : chat.worldId ? 'World chat' : 'Book chat'}</small><h1>{chat.title}</h1></header>
      <CharacterPosition chat={chat} disabled={generating} onOpen={onChatChange} />
      <ChatCodeBlockProvider onUseAsImagePrompt={onUseAsImagePrompt} onToast={onToast}>
        <div className="messages" ref={messagesRef}>
          {!messages.length && !generating && <div className="chat-first-message"><Feather aria-hidden="true" /><strong>Start this conversation</strong><p>The model, prompt, and context are saved independently for this chat.</p></div>}
          <FindQuery.Provider value={find?.query.trim() ?? ''}>
            {answerGroups.map(group => <Fragment key={group.id}>
              {memoryControls.memory && memoryControls.onView && group.messages[0] === messages[memoryControls.memory.count] &&
                <MemoryDivider count={memoryControls.memory.count} onView={memoryControls.onView} />}
              {group.role === 'user' ? renderUserMessage(group.messages[0]) : renderAssistantAnswer(group.messages, group.passages)}
            </Fragment>)}
          </FindQuery.Provider>
          {generating && <article className={`message assistant streaming ${generationContinuesAnswer ? 'continuing-answer' : ''}`}><div className="chat-message-stack chat-live-generation">
            <header className="chat-round-heading"><strong>Round {roundProgress.round || 1}</strong><span>{generationPhaseLabel(phase ?? 'sending')} · {formatGenerationTime(elapsed)}</span></header>
            {streamedThoughts && <Disclosure className="chat-thoughts" title="Thoughts" open={liveThoughtsOpen} onToggle={(event) => setLiveThoughtsOpen(event.currentTarget.open)}>{streamedThoughts}</Disclosure>}
            {streamedContent && <div className="chat-assistant-body">{chat.character ? <CharacterMessage content={streamedContent} participants={chat.character.participants} render={text => <MarkdownMessage onArticleLink={onOpenArticle} content={text} />} /> : <MarkdownMessage onArticleLink={onOpenArticle} passages={generationContinuesAnswer ? answerGroups.at(-1)?.passages : undefined} onOpenPassage={onOpenPassage} content={streamedContent} />}</div>}
          </div></article>}
          <div ref={bottomRef} className="chat-scroll-anchor" />
        </div>
      </ChatCodeBlockProvider>
    </section>

    {find && <ChatFindBar container={messagesRef} messages={messages} editingId={editingId} query={find.query}
      target={find.target} onQuery={query => setFind({ query, target: find.target })} onClose={() => setFind(undefined)} />}
    {!followOutput && (farFromLatest || find) && <Button className="chat-follow-output" variant="secondary" onClick={jumpToLatest}>↓ New content</Button>}

    <dialog ref={settingsDialog} className="chat-settings-sheet" aria-label="Chat settings" onClose={() => setPendingProvider(undefined)}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
      <section className="functional-chat-composer">
        <header><h2>Chat settings</h2><IconButton aria-label="Close chat settings" onClick={() => settingsDialog.current?.close()}><X /></IconButton></header>
        <div className="chat-config-row">
          {displaySettings ? <ChatConnectionFields key={`connection-${chat.id}`} defaults={displaySettings} chat={chat} pendingProvider={pendingProvider} disabled={generating}
            onProvider={setPendingProvider} onModel={(provider, model) => { void changeModel(provider, model) }} />
            : <small role="status">Can’t read connection settings while storage is blocked.</small>}
          <div className="chat-thinking-settings">
            <Checkbox className="chat-thinking-enabled" label={chat.provider === 'deepseek' ? 'Enable thinking' : 'Customize thinking'} checked={chat.thinking} onChange={event => { void setThinking(event.target.checked) }} />
            <Select label="Thinking effort" value={normalizeThinkingEffort(chat.thinkingEffort)} disabled={!chat.thinking} onChange={event => { void setThinking(true, normalizeThinkingEffort(event.target.value)) }} description="Higher effort may take longer and use more tokens. Supported levels depend on the model.">{THINKING_EFFORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
          </div>
          {!chat.character && <ChatSkillsPicker key={chat.id} chat={chat} onChange={updated => applyIfCurrentChat(chat, () => setChat(updated))} />}
          <MemorySettings auto={Boolean(chat.autoCompressHistory)} manualOnly={chat.provider === 'novelai'} onAuto={memoryControls.onAuto} disabled={generating}
            canCompress={memoryControls.canCompress} onCompress={memoryControls.onCompress} onView={memoryControls.onView} />
          <ChatImageReferences chat={chat} disabled={generating} onChange={updated => applyIfCurrentChat(chat, () => setChat(updated))} />
          <Select className="chat-round-limit" label="Max model rounds per response" value={normalizeChatRoundLimit(chat.maxModelRounds)} onChange={event => { const captured = chat; void updateChat(captured.id, { maxModelRounds: Number(event.target.value) }).then(updated => applyIfCurrentChat(captured, () => setChat(updated))).catch(error => onToast(error.message)) }} description="One model request is one round, even with several tool calls.">{Array.from({ length: 32 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</Select>
          <Input className="chat-context-limit" label="Context cap" value={limitDraft} onChange={(event) => setLimitDraft(event.target.value)} onBlur={() => { void saveEffectiveContextLimit() }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} placeholder="Model max" inputMode="text" aria-label="Chat effective context cap" error={contextLimitInputError(limitDraft) || undefined} description={contextLimitInputError(limitDraft) ? undefined : 'Empty uses the model maximum. 32k / 1m supported.'} />
          <Button className="chat-system-prompt-button" variant="secondary" leadingIcon={<Bot aria-hidden="true" />} onClick={() => { if (settingsDialog.current?.open) settingsDialog.current.close(); setCompositionDraft(clonePromptComposition(chat.promptComposition)); setPromptOpen(true) }}>Request composition</Button>
        </div>
      </section>
    </dialog>

    <ChatDrawer value={draft} collapsed={collapsed} onCollapse={collapse}
      onSettings={() => settingsDialog.current?.showModal()} inputRef={inputRef}
      attachments={<ChatAttachmentPicker key={key} bookId={bookId} items={attachments.items} disabled={!attachments.draft || generating}
        onAdd={attachments.add} onBookReferences={() => setMentionRequest(n => n + 1)} />}
      input={<>
        {contextPercent !== undefined && memoryControls.canCompress && !generating &&
          <MemorySuggestion percent={contextPercent} disabled={generating} onCompress={memoryControls.onCompress} />}
        {!collapsed && draftNotice}
        {passage && <PassageQuote passage={passage} onRemove={() => setDraftPassage(key)} />}
        {attachments.error && <small role="alert">{attachments.error}</small>}
        <ChatAttachmentStrip key={'images:' + key} bookId={bookId} items={attachments.items} disabled={generating} onChange={items => attachments.change({ items })} />
        <MentionComposer key={key} pickerRequest={mentionRequest} chat={chat} currentSceneId={currentSceneId} value={draft} mentions={mentions} inputRef={inputRef}
          onChange={(text, next, caret) => writeDraft(key, text, inputRef.current, next, caret)}>
        <ExpandableTextInput ref={inputRef} value={draft} onChange={setDraft} liveDraft expandedNotice={draftNotice}
          onLiveDraftInput={(text, field) => writeDraft(key, text, field)}
          onOpenChange={open => { expandedDraft.current = open ? { key, opening: readDraft(key) } : null }}
          onSelect={event => rememberDraftPosition(key, event.currentTarget)}
          onBlur={event => rememberDraftPosition(key, event.currentTarget)}
          onScroll={event => rememberDraftPosition(key, event.currentTarget)}
          readOnly={sttState.target === 'chat' && ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(sttState.status)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.currentTarget.readOnly && !event.shiftKey && !event.nativeEvent.isComposing && !generating) {
            event.preventDefault()
            void send()
          }
        }} placeholder="Ask about the book…" aria-label="Chat message" dialogTitle="Write chat message" onDictate={dictateMessage} dictationStatus={sttState.target === 'chat' ? sttState.status : 'idle'} dictationError={sttState.target === 'chat' ? sttState.error : undefined} onStopDictation={stopSttSession} onCancelDictation={cancelSttSession} />
        </MentionComposer></>}>
      <ChatGenerateButton onFind={() => startFind()} sttState={sttState} phase={phase} elapsed={elapsed} onLatest={jumpToLatest} thinking={chat.thinking} onGenerate={() => { void send() }} onStop={stop} onMicro={() => { void dictateMessage() }} onThinking={setThinking} />
      {collapsed && draftNotice}
    </ChatDrawer>

    {promptOpen && <div className="chat-prompt-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setPromptOpen(false) }}>
      <section className="chat-prompt-dialog" role="dialog" aria-modal="true" aria-labelledby="chat-prompt-title">
        <header><div><small>Current chat</small><h2 id="chat-prompt-title">Request composition</h2></div><IconButton className="chat-icon-action" variant="ghost" onClick={() => setPromptOpen(false)} aria-label="Close request composition"><X /></IconButton></header>
        <div className="chat-composition-editor">
          <PromptPresetControls scope="chat" composition={compositionDraft} arcDefault={defaultChatPromptComposition} onApply={setCompositionDraft} />
          <h3>System prompt</h3>
          <PromptTemplateEditor value={compositionDraft.systemPrompt} diagnostics={promptTemplateDiagnostics(compositionDraft.systemPrompt, 'assistant')} ariaLabel="Chat system prompt template" onChange={(systemPrompt) => setCompositionDraft((current) => ({ ...current, systemPrompt }))} />
          <ChatPredefinedMessages messages={compositionDraft.predefinedMessages} previewValues={previewContext ? chatRequestValues(safeBookPromptValues, previewContext, previewCharacter?.instructions, previewMediaSettings) : undefined} onChange={(predefinedMessages) => setCompositionDraft((current) => ({ ...current, predefinedMessages }))} />
          {workspaceWarning && <p className="chat-composition-warning" role="status">{workspaceWarning}</p>}
          <Disclosure className="chat-composition-reference" title="Variables & syntax"><div className="chat-composition-variables">{promptVariables.filter((variable) => variable.scopes.includes('assistant')).map((variable) => <code key={variable.name}>{`{{${variable.name}}}`}</code>)}</div></Disclosure>
          <Disclosure className="chat-request-preview" title="Request preview" open>
            {previewRequest ? <>
              <p>Likely reusable prefix: {likelyReusablePrefix(previewRequest.parts, (name) => promptVariables.find((variable) => variable.name === name)?.stability).partCount} message(s)</p>
              {previewDiagnostics && <p>{previewDiagnostics.requestTokens.toLocaleString()} estimated input tokens · {Math.round(previewDiagnostics.usageRatio * 100)}% of the usable {previewDiagnostics.usableInputTokens.toLocaleString()}-token budget.</p>}
              {lastCacheUsage && <p>Last provider cache usage: {lastCacheUsage.cachedTokens ?? lastCacheUsage.cacheReadInputTokens ?? 0} cached input tokens.</p>}
              {previewRequest.parts.map((part) => <section key={part.id} className={part.omitted ? 'omitted' : ''}><strong>{part.name || part.id}</strong><small>{part.role?.toUpperCase() || 'STRUCTURED'} · {part.ownership} · {part.sourceKind}{part.omitted ? ' · omitted' : ''}</small><pre>{part.content || '[empty]'}</pre></section>)}
              {previewRequest.structuredParts.map((part) => <section key={part.id}><strong>{part.name || part.id}</strong><small>APP MANAGED · structured tools</small><pre>{JSON.stringify(part.value, null, 2)}</pre></section>)}
              {previewRequest.dynamicSourceDedupe.map((decision) => <p key={decision.sourceId}>Omitted Additional source “{decision.omittedAdditional.title || decision.sourceId}” because it is already represented automatically.</p>)}
              {lastFinalizedRequest && <Disclosure title="Last sent provider payload"><pre>{JSON.stringify({ messages: lastFinalizedRequest.messages, tools: lastFinalizedRequest.tools }, null, 2)}</pre></Disclosure>}
            </> : <p>{promptPreviewError || 'Preparing the current Chat context…'}</p>}
          </Disclosure>
          {compositionDiagnostics.some((diagnostic) => diagnostic.severity === 'error') && <div className="chat-composition-warning" role="alert">Fix template errors before saving.<ul>{compositionDiagnostics.map((diagnostic, index) => <li key={`${diagnostic.code}-${index}`}>{diagnostic.message}</li>)}</ul></div>}
        </div>
        <footer><span>Saved only for this chat. Reset copies the current Book Chat defaults.</span><div><Button variant="ghost" onClick={() => { void resetPrompt() }}>Reset</Button><Button variant="ghost" onClick={() => { setCompositionDraft(clonePromptComposition(chat.promptComposition)); setPromptOpen(false) }}>Cancel</Button><Button variant="primary" onClick={() => { void savePrompt() }}>Save</Button></div></footer>
      </section>
    </div>}
  </>
}

function ChatPredefinedMessages({ messages, previewValues, onChange }: { messages: PredefinedMessage[]; previewValues?: Record<string, string>; onChange: (messages: PredefinedMessage[]) => void }) {
  const update = (id: string, patch: Partial<PredefinedMessage>) => onChange(messages.map((message) => message.id === id ? { ...message, ...patch } : message))
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= messages.length) return
    const next = [...messages]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }
  return <section className="story-predefined chat-predefined" aria-label="Chat predefined messages">
    <header><div><strong>Predefined messages</strong><span>Persistent configuration sent before real conversation history.</span></div><Button size="small" leadingIcon={<Plus />} onClick={() => onChange([...messages, makePredefinedMessage({ name: 'New message', role: 'user' })])}>Add message</Button></header>
    {messages.map((message, index) => {
      const diagnostics = promptTemplateDiagnostics(message.template, 'assistant', previewValues)
      return <article key={message.id} className={!message.enabled ? 'disabled' : ''}>
        <div className="story-message-toolbar">
          <Input label="Name" value={message.name ?? ''} onChange={(event) => update(message.id, { name: event.target.value })} placeholder="Optional label" />
          <Select label="Role" value={message.role} onChange={(event) => update(message.id, { role: event.target.value as PredefinedMessage['role'] })}><option value="system">System</option><option value="user">User</option><option value="assistant">Assistant</option></Select>
          <Checkbox className="story-message-enabled" label="Enabled" checked={message.enabled} onChange={(event) => update(message.id, { enabled: event.target.checked })} />
          <div className="story-message-actions"><IconButton className="chat-icon-action" variant="ghost" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move ${message.name || 'message'} up`}><ArrowUp /></IconButton><IconButton className="chat-icon-action" variant="ghost" disabled={index === messages.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${message.name || 'message'} down`}><ArrowDown /></IconButton><IconButton className="chat-icon-action" variant="ghost" onClick={() => onChange(messages.filter((candidate) => candidate.id !== message.id))} aria-label={`Delete ${message.name || 'message'}`}><Trash2 /></IconButton></div>
        </div>
        <PromptTemplateEditor value={message.template} diagnostics={diagnostics} ariaLabel={`${message.name || `Chat message ${index + 1}`} template`} onChange={(template) => update(message.id, { template })} />
        <small>{message.enabled ? `Predefined ${message.role} configuration · not conversation history` : 'Omitted while disabled'}</small>
      </article>
    })}
  </section>
}

// Generated, imported and streaming messages must not load a remote image
// automatically. Sent attachments and gallery previews have their own UI.
function ChatImageDescription({ alt }: { alt?: string }) {
  return <span>{alt?.trim() || 'Image'}</span>
}

export function MarkdownMessage({ content, mentions, onMention, onArticleLink, passages, onOpenPassage }: { content: string; mentions?: ChatMention[]; onMention?: (mention: ChatMention) => void; onArticleLink?: (articleId: string) => void; passages?: Map<string, PassageCitation>; onOpenPassage?: (citation: PassageCitation) => void }) {
  const selected = useMemo(() => validMentions(content, mentions), [content, mentions])
  const query = useContext(FindQuery)
  const plugins = useMemo(() => query ? [highlightMatches(query)] : [], [query])
  // Keep the saved message DOM (including link highlights) stable while other turns stream.
  return useMemo(() => <div className="chat-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={plugins} urlTransform={url => (selected.length && url.startsWith('arc-mention:')) || url.startsWith('arc-passage:') || articleLinkTarget(url) ? url : defaultUrlTransform(url)} components={{ pre: ChatCodeBlock, table: MarkdownTable, img: ChatImageDescription, a: ({ href, children }) => {
    if (href?.startsWith('arc-mention:')) {
      const mention = selected[Number(href.slice('arc-mention:'.length))]
      return mention && onMention ? <button type="button" className="chat-mention-link" onClick={() => onMention(mention)}>{children}</button> : <span>{children}</span>
    }
    if (href?.startsWith('arc-passage:')) {
      const citation = passages?.get(href)
      return citation ? <button type="button" className="cm-live-link" title={citation.quote} disabled={!onOpenPassage} onClick={() => onOpenPassage?.(citation)}>{children}</button> : <span>{children}</span>
    }
    const id = articleLinkTarget(href ?? '')
    return id ? <button type="button" className="cm-live-link" disabled={!onArticleLink} onClick={() => onArticleLink?.(id)}>{children}</button> : <a href={href} rel="noopener noreferrer">{children}</a>
  } }}>{mentionMarkdown(content, selected)}</ReactMarkdown></div>, [content, selected, onMention, plugins, onArticleLink, passages, onOpenPassage])
}

function chatConnection(chat: ChatEntity, defaults = loadAiSettings()) {
  return forTextProvider(defaults, chat.provider ?? defaults.provider)
}

function assertChatConnection(settings: ReturnType<typeof chatConnection>, model: string) {
  if (settings.provider !== 'fake' && !settings.apiKey.trim()) throw new Error(`Add a ${textProviders[settings.provider]} key in AI → Connections before chatting.`)
  if (settings.provider !== 'fake' && !settings.baseUrl.trim()) throw new Error(`Set the ${textProviders[settings.provider]} endpoint in AI → Connections before chatting.`)
  if (!model.trim()) throw new Error('Choose a chat model before sending.')
}

function ChatConnectionFields({ chat, defaults, pendingProvider, disabled, onProvider, onModel }: {
  defaults: ReturnType<typeof loadAiSettings>
  chat: ChatEntity; pendingProvider?: AiProvider; disabled: boolean
  onProvider: (provider: AiProvider) => void; onModel: (provider: AiProvider, model: ChatModel) => void
}) {
  const provider = pendingProvider ?? chat.provider ?? defaults.provider
  const changing = provider !== chat.provider
  const [catalog, setCatalog] = useState<{ provider: AiProvider; models: ChatModel[]; status: string }>()
  const models = catalog?.provider === provider ? catalog.models : []
  useEffect(() => {
    let current = true
    const connection = forTextProvider(defaults, provider)
    void fetchAvailableChatModels(connection).then(list => {
      if (current) setCatalog({ provider, models: list.sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id)), status: '' })
    }).catch(error => {
      if (current) setCatalog({ provider, models: [], status: error.message })
    })
    return () => { current = false }
  }, [provider])
  return <div className="chat-connection-fields">
    <Select label="Chat provider" value={provider} disabled={disabled} onChange={event => onProvider(event.target.value as AiProvider)}
      description={changing ? 'Select a model to switch this chat. Closing without a selection keeps the current provider.' : 'Only this chat uses this selection.'}>
      {Object.entries(textProviders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </Select>
    <ChatModelPicker key={provider} disabled={disabled} value={changing ? '' : chat.model} models={models} onChange={id => onModel(provider, models.find(model => model.id === id) ?? { id })} />
    {catalog?.provider === provider && catalog.status && <small className="chat-model-status">{catalog.status}</small>}
    {(provider === 'novelai' || (!changing && !chatSupportsTools(chatConnection(chat, defaults), chat.model))) && <small className="chat-model-status">Text only · Tools are unavailable for this model.</small>}
  </div>
}

function ChatModelPicker({ value, models, disabled, onChange }: { value: string; models: ChatModel[]; disabled: boolean; onChange: (modelId: string) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const normalized = query.trim().toLowerCase()
  const visible = models.filter((model) => !normalized || `${model.id} ${model.name ?? ''}`.toLowerCase().includes(normalized)).slice(0, 80)
  const selected = models.find((model) => model.id === value)
  const selectedLabel = selected?.name && selected.name !== selected.id ? selected.name : selected?.id || value || 'Choose model'

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setQuery('')
      }
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  function choose(modelId: string) {
    onChange(modelId)
    setOpen(false)
    setQuery('')
  }

  return <div className={`chat-model-picker ${open ? 'open' : ''}`} ref={rootRef}>
    <button className="chat-model-selector" type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} onClick={() => {
      setOpen((current) => !current)
      setQuery('')
    }}>
      <span>Model</span><strong title={value}>{selectedLabel}</strong><ChevronDown aria-hidden="true" />
    </button>
    {open && <section className="chat-model-menu" aria-label="Choose chat model">
      <label className="chat-model-search"><Search aria-hidden="true" /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Escape') { setOpen(false); setQuery(''); return }
        if (event.key === 'Enter' && (visible[0] || query.trim())) { event.preventDefault(); choose(visible[0]?.id ?? query.trim()) }
      }} placeholder="Search models by name or ID" aria-label="Search chat models" /></label>
      <div className="chat-model-options" role="listbox" aria-label="Available chat models">
        {value && !models.some((model) => model.id === value) && !normalized && <button type="button" className="selected" role="option" aria-selected="true" onClick={() => choose(value)}><span><strong>{value}</strong><small>Current model · not in loaded list</small></span><b>Current</b></button>}
        {visible.map((model) => {
          const isSelected = model.id === value
          return <button type="button" className={isSelected ? 'selected' : ''} role="option" aria-selected={isSelected} onClick={() => choose(model.id)} key={model.id}><span><strong>{model.name || model.id}</strong>{model.name && model.name !== model.id && <small>{model.id}</small>}</span>{isSelected && <b>Current</b>}</button>
        })}
        {query.trim() && !models.some(model => model.id === query.trim()) && <button type="button" role="option" aria-selected="false" onClick={() => choose(query.trim())}>Use exact ID · {query.trim()}</button>}
        {!visible.length && !query.trim() && <p>Enter an exact model ID or reload models in AI settings.</p>}
      </div>
    </section>}
  </div>
}

function EntityActionCard({ editor, proposal, onApply, onReject, running = false, summaryBusy = false, onStop }: { proposal: ChatEntityActionProposal; editor?: ReactNode; onApply: () => void; onReject: () => void; running?: boolean; summaryBusy?: boolean; onStop?: () => void }) {
  const actionLabels: Record<ChatEntityActionProposal['action'], string> = { create_note: 'Create', rename: 'Rename', delete: 'Delete', set_codex_category: 'Change category', update_metadata: 'Update metadata', update_dependency: 'Update dependency', update_triggers: 'Update triggers', create_checkpoint: 'Create checkpoint', update_checkpoint: 'Update checkpoint', regenerate_summary: 'Regenerate summary', update_author_plan: 'Update goals & tasks' }
  const actionLabel = actionLabels[proposal.action]
  const typeLabel = proposal.operation?.kind === 'checkpoint'
    ? (proposal.operation.before.worldId ? 'Shared World Codex' : 'Book-only Codex')
    : proposal.entityType === 'codexEntry' ? 'Codex' : proposal.entityType.charAt(0).toUpperCase() + proposal.entityType.slice(1)
  const statusLabel = running ? 'Generating summary…' : proposal.status === 'proposed' ? 'Needs approval' : proposal.status === 'applying' ? 'Applying…' : proposal.status === 'applied' ? 'Applied' : proposal.status === 'stale' ? 'Item changed' : 'Rejected'
  return <section className={`chat-document-edit chat-entity-action ${proposal.action} ${proposal.status}`}>
    <header><div><small>{actionLabel} · {typeLabel}</small><strong>{proposal.entityTitle}</strong></div><span role="status">{statusLabel}</span></header>
    {proposal.summary && <p>{proposal.summary}</p>}
    <div className="chat-entity-action-body">
      {proposal.action === 'create_note' && <><p>Create a new Note.</p>{proposal.content && <details><summary>View initial content</summary><pre>{proposal.content}</pre></details>}</>}
      {proposal.action === 'rename' && <p><span>{proposal.entityTitle}</span><b>→</b><strong>{proposal.newTitle}</strong></p>}
      {proposal.action === 'set_codex_category' && <p><span>{proposal.previousCategory || 'Other'}</span><b>→</b><strong>{proposal.category}</strong></p>}
      {proposal.action === 'delete' && <p>Delete this {typeLabel.toLowerCase()} and its stored content ({proposal.contentLength ?? 0} characters).</p>}
      {proposal.changes?.map((change) => <div className="chat-management-change" key={change.field}><strong>{change.field}</strong><div><span>Before</span><pre>{change.before || '(empty)'}</pre></div><div><span>After</span><pre>{change.after || '(empty)'}</pre></div></div>)}
      {proposal.action === 'regenerate_summary' && <p>Uses the summary prompt and Support model currently selected in Book AI settings. The previous summary is saved in version history.</p>}
      {proposal.error && <p role="alert">{proposal.error}</p>}
    </div>
    {editor}
    {running ? <footer><Button size="small" variant="danger" onClick={onStop}>Stop</Button></footer> : proposal.status === 'proposed' && <footer><Button size="small" variant="ghost" onClick={onReject}>Reject</Button><Button size="small" disabled={proposal.action === 'regenerate_summary' && summaryBusy} variant={proposal.action === 'delete' ? 'danger' : 'primary'} onClick={onApply}>{actionLabel}</Button></footer>}
  </section>
}

function OutlineActionCard({ editor, proposal, onApply, onReject }: { proposal: ChatOutlineActionProposal; editor?: ReactNode; onApply: () => void; onReject: () => void }) {
  const actionLabel = proposal.action === 'create' ? 'Create' : proposal.action === 'rename' ? 'Rename' : proposal.action === 'move' ? 'Move' : 'Delete'
  const statusLabel = proposal.status === 'proposed' ? 'Needs approval' : proposal.status === 'applying' ? 'Applying…' : proposal.status === 'applied' ? 'Applied' : proposal.status === 'stale' ? 'Outline changed' : 'Rejected'
  const typeLabel = proposal.entityType[0].toUpperCase() + proposal.entityType.slice(1)
  return <section className={`chat-document-edit chat-outline-action ${proposal.action} ${proposal.status}`}>
    <header><div><small>{actionLabel} {typeLabel}</small><strong>{proposal.entityTitle}</strong></div><span>{statusLabel}</span></header>
    {proposal.summary && <p>{proposal.summary}</p>}
    <div className="chat-outline-action-body">
      {proposal.action === 'create' && <><p>Create under <strong>{proposal.targetParentTitle || 'target parent'}</strong>.</p>{proposal.initialContent && <details><summary>View initial Scene content</summary><pre>{proposal.initialContent}</pre></details>}</>}
      {proposal.action === 'rename' && <p><span>{proposal.entityTitle}</span><b>→</b><strong>{proposal.newTitle}</strong></p>}
      {proposal.action === 'move' && <p>Move to <strong>{proposal.targetParentTitle || 'target parent'}</strong>{proposal.beforeTitle ? <> before <strong>{proposal.beforeTitle}</strong></> : <> at the end</>}.</p>}
      {proposal.action === 'delete' && <p>Delete this item and its empty descendants. Non-empty Scene content blocks deletion.</p>}
    </div>
    {editor}
    {proposal.status === 'proposed' && <footer><Button size="small" variant="ghost" onClick={onReject}>Reject</Button><Button size="small" variant={proposal.action === 'delete' ? 'danger' : 'primary'} onClick={onApply}>{actionLabel}</Button></footer>}
  </section>
}

function CodexCreationCard({ editor, proposal, onCreate, onReject }: { proposal: ChatCodexCreationProposal; editor?: ReactNode; onCreate: () => void; onReject: () => void }) {
  const statusLabel = proposal.status === 'proposed' ? 'Ready to create' : proposal.status === 'applying' ? 'Creating…' : proposal.status === 'created' ? 'Created' : proposal.status === 'duplicate' ? 'Already exists' : proposal.status === 'stale' ? 'Historical' : 'Rejected'
  return <section className={`chat-document-edit chat-codex-creation ${proposal.status}`}>
    <header><div><small>New Codex · {proposal.category}</small><strong>{proposal.title}</strong></div><span>{statusLabel}</span></header>
    {proposal.summary && <p>{proposal.summary}</p>}
    <details><summary>View entry</summary><div className="chat-document-diff"><pre className="new">{proposal.content || '[empty entry]'}</pre></div></details>
    {editor}
    {proposal.status === 'proposed' && <footer><Button size="small" variant="ghost" onClick={onReject}>Reject</Button><Button size="small" variant="primary" onClick={onCreate}>Create</Button></footer>}
  </section>
}

function DocumentEditCard({ editor, proposal, onApply, onReject }: { proposal: ChatDocumentEditProposal; editor?: ReactNode; onApply: () => void; onReject: () => void }) {
  const statusLabel = proposal.status === 'proposed' ? 'Ready to apply' : proposal.status === 'applying' ? 'Applying…' : proposal.status === 'applied' ? 'Applied' : proposal.status === 'stale' ? 'Document changed' : 'Rejected'
  return <section className={`chat-document-edit ${proposal.status}`}>
    <header><div><small>{proposal.entityType === 'codexEntry' ? 'Codex' : proposal.entityType === 'scene' ? 'Scene' : 'Note'}</small><strong>{proposal.entityTitle}</strong></div><span>{statusLabel}</span></header>
    {proposal.summary && <p>{proposal.summary}</p>}
    <details><summary>View changes</summary><div className="chat-document-diff">
      {proposal.mode === 'replace_document' ? <><small>Whole document replacement</small><pre className="new">{proposal.newContent}</pre></> : proposal.edits?.map((edit, index) => <section key={index}><small>Change {index + 1}</small><pre className="old">{edit.oldText}</pre><pre className="new">{edit.newText || '[delete]'}</pre></section>)}
    </div></details>
    {editor}
    {proposal.status === 'proposed' && <footer><Button size="small" variant="ghost" onClick={onReject}>Reject</Button><Button size="small" variant="primary" onClick={onApply}>Apply</Button></footer>}
  </section>
}

function InlineMessageEdit({ value, onChange, onCancel, onSave, onSaveAndRegenerate }: {
  value: string
  onChange: (value: string) => void
  onCancel: () => void
  onSave: () => void
  onSaveAndRegenerate?: () => void
}) {
  return <div className="inline-edit chat-inline-edit"><ExpandableTextInput value={value} onChange={onChange} autoFocus aria-label="Edit chat message" dialogTitle="Edit chat message" /><div><Button size="small" variant="ghost" onClick={onCancel}>Cancel</Button><Button size="small" onClick={onSave}>Save</Button>{onSaveAndRegenerate && <Button size="small" variant="primary" onClick={onSaveAndRegenerate}>Save & regenerate</Button>}</div></div>
}

function ChatGenerateButton({ onFind, sttState, phase, elapsed, onLatest, thinking, onGenerate, onStop, onMicro, onThinking }: {
  onFind: () => void
  sttState: SttState
  phase: GenerationPhase | null
  elapsed: number
  onLatest: () => void
  thinking: boolean
  onGenerate: () => void
  onStop: () => void
  onMicro: () => void
  onThinking: (value: boolean) => void
}) {
  const dictating = sttState.presentation !== 'expanded' && sttState.target === 'chat'
    && ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(sttState.status)
  const recording = sttState.status === 'recording' || sttState.status === 'recording-live'
  const stop = phase ? <IconButton className="generation-stop-circle" onClick={onStop} aria-label="Stop chat generation">
    <Square aria-hidden="true" fill="currentColor" />
  </IconButton> : undefined
  return <div className="generate-control-shell collapsed-generate-control">
    {phase && <GenerationActivityStrip phase={phase} elapsedSeconds={elapsed} placement="floating"
      action="Jump to latest reply" onOpenDetails={onLatest} />}
    {dictating ? <>
      <span className="chat-dictation-status" role="status">{recording ? 'Listening…' : sttState.status === 'requesting-permission' ? 'Connecting…' : 'Transcribing…'}</span>
      {recording && <IconButton className="collapsed-dictation-button recording" onClick={stopSttSession} aria-label="Finish message dictation"><Square aria-hidden="true" /></IconButton>}
      <IconButton className="collapsed-dictation-button" onClick={cancelSttSession} aria-label="Cancel message dictation"><X aria-hidden="true" /></IconButton>
      {stop}
    </> : <>
      <IconButton className="collapsed-dictation-button" aria-label="Dictate message" onClick={onMicro}><Mic aria-hidden="true" /></IconButton>
      <GenerationActions label="Send" onGenerate={onGenerate} primaryAction={stop} actions={[
        { id: 'find', label: 'Find in chat', icon: <Search aria-hidden="true" />, onSelect: onFind, movesFocus: true },
        { id: 'thinking', label: 'Thinking', icon: <Bot aria-hidden="true" />, onSelect: () => onThinking(!thinking), pressed: thinking },
      ]} />
    </>}
  </div>
}

function ChatSidebarRow({ chat, selected, onOpen, onRename, onDelete }: { chat: ChatEntity; selected: boolean; onOpen: () => void; onRename: () => void; onDelete: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const actions: ActionMenuItem[] = [
    { label: 'Rename', icon: <Pencil />, onSelect: onRename },
    { label: 'Delete', icon: <Trash2 />, onSelect: onDelete, danger: true },
  ]
  const { data, status } = useChatDraft(draftKey(chat.bookId, chat.id))
  const label = status === 'pending' || status === 'conflict' ? 'Only in this tab' : 'Draft'
  const preview = data ? <><b className="chat-draft-label">{label}</b> {data.text}</> : chat.lastMessagePreview || 'No messages yet'
  return <ResourceListRow selected={selected} icon={<MessageCircle />} title={<><ChatStatus bookId={chat.bookId} chatId={chat.id} />{chat.title}</>} meta={<>{preview} · {formatChatEdited(chat.updatedAt)}</>} onOpen={onOpen} actions={<ActionMenu title={chat.title} open={menuOpen} onToggle={() => setMenuOpen(value => !value)} onClose={() => setMenuOpen(false)} actions={actions} />} />
}

export type ChatSidebarSearch = { bookId: string; query: string; tab: 'chats' | 'messages' }

export function ChatSidebar({ initialSearch, onSearchChange, onOpenMessage, onDeleted, ownerKind = 'book', bookId, activeChatId, onOpen, onBeforeCreate, currentSceneId, caret }: {
  initialSearch?: ChatSidebarSearch
  onSearchChange?: (search: ChatSidebarSearch) => void
  onOpenMessage?: (target: ChatSearchTarget) => void
  onDeleted?: (chatId: string) => void
  ownerKind?: 'world' | 'book'; bookId: string; activeChatId: string; onOpen: (chatId: string, contextSourceTitle?: string) => void; onBeforeCreate?: () => Promise<boolean>; currentSceneId?: string; caret?: number }) {
  const [characterSetup, setCharacterSetup] = useState(false)
  const [items, setItems] = useState<ChatEntity[]>([])
  const [search, setSearch] = useState(initialSearch)
  const { query, tab } = search?.bookId === bookId ? search : { query: '', tab: 'chats' as const }
  function changeSearch(query: string, tab: ChatSidebarSearch['tab']) {
    const next = { bookId, query, tab: query.trim() ? tab : 'chats' as const }
    setSearch(next)
    onSearchChange?.(next)
    setPage(1)
  }
  const [page, setPage] = useState(1)
  const bookIdRef = useRef(bookId)
  const activeChatIdRef = useRef(activeChatId)
  const reloadVersionRef = useRef(0)
  const mountedRef = useRef(false)
  bookIdRef.current = bookId
  activeChatIdRef.current = activeChatId

  async function reload(requestBookId = bookId) {
    const requestVersion = ++reloadVersionRef.current
    if (!requestBookId) {
      if (reloadMatchesBookSelection(requestBookId, requestVersion, bookIdRef.current, reloadVersionRef.current)) setItems([])
      return []
    }
    const next = await listChats(requestBookId)
    if (!reloadMatchesBookSelection(requestBookId, requestVersion, bookIdRef.current, reloadVersionRef.current)) return []
    const owned = onlyChatsForBook(next, requestBookId)
    setItems(owned)
    return owned
  }

  useEffect(() => {
    mountedRef.current = true
    setItems([])
    setPage(1)
    void reload(bookId)
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId?: string }>).detail
      if (!detail?.bookId || detail.bookId === bookId) void reload(bookId)
    }
    window.addEventListener('arc-chat-changed', handle)
    return () => {
      mountedRef.current = false
      window.removeEventListener('arc-chat-changed', handle)
    }
  }, [bookId])

  const normalized = query.trim().toLowerCase()
  const matching = items.filter((chat) => chat.bookId === bookId && (!normalized || chat.title.toLowerCase().includes(normalized)))
  const pagination = paginateChatList(matching, page)
  const visible = pagination.items

  useEffect(() => {
    setPage(current => paginateChatList(matching, current).page)
  }, [matching.length])

  useEffect(() => {
    if (!activeChatId || normalized) return
    const index = matching.findIndex(chat => chat.id === activeChatId)
    if (index >= 0) setPage(chatListPageForIndex(index))
  }, [activeChatId, items, normalized])

  async function add() {
    const sourceBookId = bookId
    const contextSourceChatId = activeChatIdRef.current
    const isCurrent = () => mountedRef.current && bookIdRef.current === sourceBookId && activeChatIdRef.current === contextSourceChatId
    if (!sourceBookId) return
    if (onBeforeCreate && !await onBeforeCreate()) return
    if (!isCurrent()) return
    const { chat, contextSourceTitle } = await createChatWithContextSource(sourceBookId, 'New chat', 'chat', { contextSourceChatId })
    if (!isCurrent()) return
    setPage(1)
    await reload(sourceBookId)
    if (isCurrent() && chat.bookId === sourceBookId) onOpen(chat.id, contextSourceTitle)
  }

  async function rename(chat: ChatEntity) {
    const sourceBookId = chat.bookId
    if (sourceBookId !== bookIdRef.current) return
    const title = window.prompt('Chat title', chat.title)
    if (title === null || !title.trim() || sourceBookId !== bookIdRef.current) return
    await updateChat(chat.id, { title: title.trim() })
    await reload(sourceBookId)
  }

  async function remove(chat: ChatEntity) {
    const sourceBookId = chat.bookId
    if (sourceBookId !== bookIdRef.current || !window.confirm(`Delete “${chat.title}” and its messages?`)) return
    await deleteChat(chat.id)
    if (bookIdRef.current === sourceBookId) onDeleted?.(chat.id)
    await reload(sourceBookId)
  }

  return <section className="chat-sidebar"><PanelHeader eyebrow="Conversations" title="Chats" actions={<><Button size="small" variant="secondary" leadingIcon={<Plus />} onClick={() => { void add() }}>New</Button>{ownerKind === 'book' && <Button size="small" variant="secondary" leadingIcon={<MessageCircle />} aria-label="New character chat" onClick={() => setCharacterSetup(true)}>Character</Button>}</>} />
    {ownerKind === 'world' && <p>Character chats at a Story position are available only in Books. World Chat does not use Book scenes.</p>}
    {characterSetup && <CharacterChatSetup bookId={bookId} currentSceneId={currentSceneId} caret={caret} onClose={() => setCharacterSetup(false)} onOpen={onOpen} />}
    <SearchField className="chat-sidebar-search" value={query} onChange={event => changeSearch(event.target.value, tab)} placeholder="Search chats" aria-label="Search chats" />
    {normalized && <SegmentedControl fullWidth className="chat-search-tabs" label="Search results" value={tab}
      options={[{ value: 'chats', label: 'Chats' }, { value: 'messages', label: 'Messages' }]}
      onChange={next => changeSearch(query, next)} />}
    {normalized && tab === 'messages' ? <ChatSearchResults bookId={bookId} query={query.trim()} chats={items}
      onOpen={target => {
        if (target.bookId !== bookIdRef.current) return
        if (onOpenMessage) onOpenMessage(target)
        else onOpen(target.chatId)
      }} /> : <>
    <div className="chat-sidebar-list">{visible.map((chat) => <ChatSidebarRow key={chat.id} chat={chat} selected={activeChatId === chat.id} onOpen={() => { if (chat.bookId === bookIdRef.current) onOpen(chat.id) }} onRename={() => { void rename(chat) }} onDelete={() => { void remove(chat) }} />)}{!visible.length && <p className="content-empty">{query ? 'No matching chats.' : 'No chats yet.'}</p>}</div>
    {pagination.totalPages > 1 && <nav className="chat-sidebar-pagination" aria-label="Chat list pages"><IconButton className="chat-icon-action" variant="ghost" disabled={pagination.page === 1} aria-label="Previous chat page" onClick={() => setPage(current => Math.max(1, current - 1))}><ChevronLeft /></IconButton><span>Page {pagination.page} of {pagination.totalPages}<small>{pagination.from}–{pagination.to} of {pagination.totalItems} chats</small></span><IconButton className="chat-icon-action" variant="ghost" disabled={pagination.page === pagination.totalPages} aria-label="Next chat page" onClick={() => setPage(current => Math.min(pagination.totalPages, current + 1))}><ChevronRight /></IconButton></nav>}
    </>}
  </section>
}

function formatChatEdited(updatedAt: number) {
  const minutes = Math.max(0, Math.round((Date.now() - updatedAt) / 60_000))
  if (minutes < 1) return 'Now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(updatedAt)
}

