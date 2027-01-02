import { forTextRole, textProviders } from '../features/settings/provider-profiles.ts'
import GenerationActivityStrip, { formatGenerationTime, generationPhaseLabel } from '../shared/ui/GenerationActivityStrip'
import { entityAvailableInWorkspace, worldPromptValues, type WorkspaceOwner } from './workspace-owner'
import AuthorGoalsTasks from '../features/author-planning/AuthorGoalsTasks'
import BookPlan from '../features/book-plan/BookPlan'
import { useCharacterTimeline } from '../features/character-timeline/useCharacterTimeline'
import { matchesTimelineScene, type CharacterEvent } from '../features/character-timeline/character-timeline'
import { savePlotThread, saveThreadLinks } from '../features/plot-threads/thread-storage'
import ArticleLinks from '../features/codex/ArticleLinks'
import {
  articleRoute, canLinkArticle, captureArticlePosition, linkPlaceholder, previewArticleLink, restoreArticlePosition, sameArticle,
  visibleReference, visitArticleLink, type ArticleLinkRoute, type ArticlePosition, type ArticleTrip, type ArticleVisit, type WorkspaceReference,
} from '../features/codex/article-navigation'
import CodexEntryTitle from '../features/codex/CodexEntryTitle'
import ArticleDetails, { ArticleOwner } from '../features/codex/ArticleDetails'
import { useWorldSharing, worldArticleConfirmation } from '../features/codex/codex-ownership'
import { CharacterChatSetup, RoleplayParticipant } from '../features/chat/CharacterChatControls'
import CodexDashboard from '../features/codex/CodexDashboard'
import { ReferencePanel } from '../features/editor/ReferencePanel'
import { readReference } from '../features/editor/reference-preview'
import '../features/editor/reference-layout.css'
import CodexTimeline from '../features/codex/CodexTimeline'
import CharacterVoiceProfile from '../features/character-voice/CharacterVoiceProfile'
import CharacterVoiceSheet from '../features/character-voice/CharacterVoiceSheet'
import { ImagePlus } from 'lucide-react'
import CodexTemplates from '../features/codex/CodexTemplates'
import { LoreTypeSelect, LoreTypesManager } from '../features/codex/LoreTypesControls'
import { WorldsHomeSection, WorldWorkspacePanel } from '../features/worlds/WorldBuilding'
import { WorldArticlePicker, WorldStart } from '../features/worlds/WorldStart'
import BookWorldSelector from '../features/worlds/BookWorldSelector'
import type { LinkActions } from '../features/worlds/BookWorldReview'
import { codexTriggerConflicts, listWorldEntries } from '../features/worlds/world-service'
import NoteRoleControls from '../features/editor/NoteRoleControls'
import { useMediaWorkspaceDraft } from '../features/images/useMediaWorkspaceDraft'
import type { SceneTarget } from '../features/images/media-catalog'
import { prepareSceneDraft } from '../features/images/scene-composer'
import SynonymsDialog from '../features/writing/SynonymsDialog'
import SelectionTools from '../features/editor/SelectionTools'
import PlaceholderOutline from '../features/placeholders/PlaceholderOutline'
import { placeholderPassage } from '../features/placeholders/placeholder-book'
import type { PlaceholderOccurrence } from '../features/placeholders/placeholders'
import { usePlaceholders } from '../features/placeholders/usePlaceholders'
import QuickRewriteDialog from '../features/writing/QuickRewriteDialog'
import type { QuickTool, QuickToolCapture } from '../features/writing/quick-tools'
import type { EditorSelectionInfo } from '../features/editor/MarkdownEditor'
import { getActiveUiSettings, setActiveUiSettings, UI_SETTINGS_EVENT, type FocusModeSettings } from '../features/settings/ui-settings'
import SessionWordCount from '../features/editor/SessionWordCount'
import { countWords, createWritingSession, type EditOrigin } from '../features/editor/writing-session'
import { useManuscriptFocus } from '../features/editor/useManuscriptFocus'
import { SETTINGS_PROFILES_EVENT, defaultBookProfileSelections, resolveProfileSettings, resolveProfileUiSettings } from '../features/settings/settings-profiles'
import { loadLastBookLocation, rememberLastBookLocation, type LastBookLocation } from './last-book'
import { generationInstructionKey, useGenerationInstruction } from './useGenerationInstruction'
import ContinueWriting from './ContinueWriting'
import { compareOutlineSiblings, orderedBookOutline } from '../data/outline-order'
import { getChat } from '../features/chat/chat-service'
import { NoteSourceLink, type ReplySource } from '../features/chat/ReplyNotes'
import { useMediaNavigation } from '../features/images/useMediaNavigation'
import type { BeatMenuTrigger } from '../features/editor/EditorBlockPreview'
import { sceneBeats, prepareAutomaticBeat, beatPassage, bindBeatPassage, removeBeat, passageMarkers, passageMarker } from '../features/writing/scene-beats'
import { generateSceneBeat } from '../features/writing/scene-beat-generation'
import ProseRewriteDialog from '../features/writing/ProseRewriteDialog'
import type { EditorSelectionSnapshot } from '../features/editor/MarkdownEditor'
import { sceneLineSeparators, type LocatedBlock } from '../features/editor/document-projection.ts'
import EditorBlocks, { type BlockEditRequest } from '../features/editor/EditorBlocks'
import SceneWritingSettings from '../features/writing/SceneWritingSettings'
import MoveSceneDialog from '../features/writing/MoveSceneDialog'
import { sceneWritingValues, resolveSceneWriting } from '../features/writing/scene-writing'
import { useSceneAutocomplete } from '../features/writing/useSceneAutocomplete'
import { applyChatManagementChange } from '../data/persistence'
import ArticleComposer from '../features/codex/ArticleComposer'
import ArcDrawer, { useArcViewport } from '../features/writing/ArcDrawer'
import { startImageQueue } from '../features/images/image-queue'
import { studioCharacter } from '../features/studio/character'
import ImageWorkspace from '../features/images/ImageWorkspace'
import IllustrationModal from '../features/images/IllustrationModal'
import ActionMenu, { type ActionMenuItem } from '../shared/ui/ActionMenu'
import Button, { IconButton } from '../shared/ui/Button'
import Tabs from '../shared/ui/Tabs'
import Toast, { type ToastVariant } from '../shared/ui/Toast'
import { useImageQuery } from '../features/images/image-hooks'
import { imageJobNeedsAttention } from '../features/images/image-generation-types'
import { listImageJobs } from '../features/images/image-store'
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArchiveRestore,
  Bot,
  BookOpenText,
  Brackets,
  Check,
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  Eye,
  EyeOff,
  Feather,
  FileQuestion,
  FileText,
  Focus,
  GitFork,
  Globe2,
  Link2,
  ListTree,
  MessageCircle,
  Image as ImageIcon,
  Mic,
  Minus,
  NotebookPen,
  PanelBottomOpen,
  PanelLeftOpen,
  Palette,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Send,
  Settings2,
  Square,
  Trash2,
  Undo2,
  Volume2,
  WandSparkles,
  X,
} from 'lucide-react'
import AiSettingsScreen, { type SettingsPanelHandle } from './App'
import '../features/settings/settings-sidebar.css'
import VisualReferences from '../features/codex/VisualReferences'
import CodexIllustration from '../features/codex/CodexIllustration'
import BookStorage, { BookBackupImport } from '../data/BookStorage'
import CloudBookImport from '../features/sync/CloudBookImport'
import { resolvePendingWorldBookReferences } from '../data/world-archive'
import { listWorlds } from '../features/worlds/world-service'
import LocalBookSync from '../features/sync/LocalBookSync'
import { useWorkspaceSyncStatus } from '../features/sync/WorkspaceSyncStatus'
import { checkRemoteBook, syncBookNow, checkRemoteWorld, syncWorldNow } from '../features/sync/sync-service'
import { loadSyncSettings } from '../features/sync/sync-settings'
import { getSyncLink, getBookSyncState } from '../features/sync/sync-persistence'
import { getWorldSyncState } from '../features/sync/world-sync-service'
import { useBookLibrary } from '../data/useBookLibrary'
import { generationWordDelayMs, textProviderSupportsGeneration, loadAiSettings, textAiIsConfigured, type AiSettings } from '../shared/ai/ai-settings'
import { createBufferedWordRenderer } from '../features/writing/buffered-word-renderer'
import { applyIfStillCurrent } from '../shared/utils/async-state-guard'
import { LatestAsyncIntent, bookScopeMatches } from './book-scope-guard'
import { KeyedAsyncQueue } from '../shared/utils/keyed-async-queue'
import { runDeletionSaveBarrier } from './deletion-save-barrier'
import { navigateAfterRequiredSave, saveRequiredBeforeNavigation } from './navigation-save-guard'
import { canUnmountEditor } from '../features/editor/editor-unmount-guard'
import { summaryGenerationOwnsUi, type SummaryGenerationOwner } from '../features/writing/summary-generation-owner'
import Checkbox from '../shared/ui/Checkbox'
import Disclosure from '../shared/ui/Disclosure'
import ExpandableTextInput, { type ExpandableTextInputDictationTarget } from '../shared/ui/ExpandableTextInput'
import GenerationActions from '../shared/ui/GenerationActions'
import UiKitScreen from '../shared/ui/UiKitScreen'
import Input from '../shared/ui/Input'
import PanelHeader from '../shared/ui/PanelHeader'
import ResourceListRow from '../shared/ui/ResourceListRow'
import SearchField from '../shared/ui/SearchField'
import MarkdownEditor, { type CodexMentionClick, type GenerationContext, type GenerationResult, type MarkdownEditorHandle } from '../features/editor/MarkdownEditor'
import type { NanoGPTStreamMetadata } from '../shared/ai/nanogpt'
import { NovelAiOutputLimitError, isOutputLimit, novelAiOutputTokens } from '../shared/ai/novelai.ts'
import { fetchTextProviderModelContextLength as lookupModelContextLength, streamTextProviderCompletion, textProviderRequestText } from '../shared/ai/text-provider'
import { assertPromptTemplateValid, type BookPromptValues } from '../shared/ai/prompt-template'
import { assembleStoryGenerationRequest, STORY_CONTINUE_FALLBACK } from '../features/writing/story-request'
import { assembleCodexGenerationRequest, CODEX_CONTINUE_FALLBACK } from '../features/codex/codex-request'
import { replaceGenerationInstruction } from '../features/writing/regeneration-instruction'
import { prepareSummaryGeneration } from '../features/writing/summary-generation'
import type { NormalizedProviderMessage } from '../shared/ai/prompt-composition'
import { buildContextValues, generationContextDiagnostics } from '../shared/context/context-service'
import {
  PROTOTYPE_BOOK_ID,
  archiveCodexEntry,
  createBook,
  createCodexEntry,
  createCodexDependency,
  createNote,
  createPlannedScene,
  createSeries as createSeriesEntity,
  createSnapshot,
  createStructuralEntity,
  collectEntityTreeIds,
  deleteEntityTree,
  ensureBookAiSettings,
  getEntity,
  getOwnerWorkspaceState,
  saveOwnerWorkspaceState,
  getBookAiSettings,
  getBookProfileSelections,
  getBookContextSettings,
  getGenerationContextProfile,
  getOrCreateSummary,
  isCodexEntryArchived,
  listBooks,
  listCodexDependencies,
  listEntitiesByBook,
  listSeries,
  moveStructuralEntity,
  placeStructuralEntity,
  renameEntity,
  renameSeries as renameSeriesEntity,
  restoreCodexEntry,
  removeCodexDependency,
  saveDocumentContent,
  saveOutlinePlan,
  saveBookAiSettings,
  rememberLastOpenedScene,
  saveSummaryContent,
  updateBookMetadata,
  updateCodexCategory,
  updateCodexDependency,
  updateCodexAutoIncludeTriggers,
  updateCodexSummaryPreference,
  type ArcEntity,
  type BookEntity,
  type BookMetadata,
  type CodexDependencyEdge,
  type CodexEntryEntity,
  type EditableEntity,
  type GenerationContextType,
  type NoteEntity,
  type OutlinePlanFields,
  type SnapshotReason,
  type SeriesEntity,
  type StructuralEntity,
  type StructuralEntityType,
  type SummaryEntity,
} from '../data/persistence'
import { buildSummarySource, getSummaryStateMap, summaryStatesForEntities, type SummaryState } from '../features/writing/summary-service'
import { buildCodexMentionIndex, type CodexMentionEntry, type CodexMentionTerm } from '../features/codex/codex-trigger-service'
import { generateAutotitleSuggestion, prepareAutotitleRequest, type AutotitleEntity, type AutotitleRequest, type AutotitleTargetType } from '../features/writing/autotitle-service'
import { dismissTtsState, generateNextTtsPart, prepareSpeechPlayback, getTtsState, pauseTtsSession, replayTtsSession, resumeTtsSession, seekTtsBy, seekTtsTo, startTtsSession, stopTtsSession, subscribeTtsState, type TtsState } from '../features/speech/tts-service'
import { useVoiceMemo } from '../features/voice-memos/useVoiceMemo'
import { useSceneDrafts } from '../features/scene-drafts/useSceneDrafts'
import { draftFormat, readDrafts, saveSceneDraft, sceneDraftKey, sceneDraftPromotion, sceneDrafts, type DraftFormat, type DraftKey } from '../features/scene-drafts/drafts'
import { NewSceneButton } from '../features/scene-drafts/SceneFormat'
import { isPlayableMain, playableSpokenText, playableStatus, projectBookScenes } from '../features/scene-drafts/scene-reader'
import { usePlayableCounts } from '../features/editor/usePlayableCounts'
import VisualNovelScene from '../features/visual-novel/VisualNovelScene'
import { useContinuations } from '../features/alternatives/useContinuations'
import { useArcPress } from '../features/writing/useArcPress'
import { cancelSttSession, dismissSttState, retryMemoTranscription, getSttState, normalizeTranscriptForInsertion, startSttSession, stopSttSession, subscribeSttState, type SttState } from '../features/speech/stt-service'
import { ChatSidebar, ChatView, type ChatSidebarSearch } from '../features/chat/ChatFeature'
import type { ChatSearchTarget } from '../features/chat/ChatSearchResults'
import { ChatResponseToast, ChatWorkspaceButton } from '../features/chat/ChatActivity'
import type { PassageCitation } from '../features/chat/chat-passages'
import { captureDiscussionPassage, locateDiscussionPassage, type DiscussionPassage } from '../features/chat/discussion-passage'
import { DiscussionPicker } from '../features/chat/DiscussionPicker'
import { draftKey, setDraftPassage } from '../features/chat/chat-drafts'
import { locateCitedPassage, type EditorPassage } from '../features/chat/passage-location'
import '../shared/ui/generation-controls.css'
import '../features/codex/codex-archive.css'
import '../features/codex/codex-summary.css'
import '../features/writing/autotitle.css'
import '../features/speech/tts.css'
import '../features/codex/codex-triggers.css'
import '../features/codex/codex-mentions.css'
import '../features/codex/codex-dependencies.css'

type Screen = 'home' | 'editor' | 'chat' | 'plan' | 'images' | 'settings'
// Browser tabs and history may be visible outside the app. Use only fixed UI labels.
const screenLabels: Record<Screen, string> = {
  home: 'Library', editor: 'Editor', chat: 'Chat', plan: 'Plan', images: 'Media', settings: 'Settings',
}
const mediaTabLabels = { gallery: 'Gallery', generate: 'Create', review: 'Review' } as const
type ContentScreen = 'home' | 'editor' | 'chat'
type RightTab = 'book' | 'outline' | 'notes' | 'codex' | 'chat'
type ChatPanel = 'list' | 'settings'
type SaveState = 'loading' | 'saving' | 'saved' | 'error' | 'retrying'
const saveNeedsRecovery = (state: SaveState) => state === 'error' || state === 'retrying'
type GenerationPhase = 'sending' | 'thinking' | 'writing' | 'stopping'
type ToastMessage = { id: number; message: string; variant: ToastVariant; title: string; chatId?: string; saveFailureId?: string }
type AutotitleUiState = { targetId: string; targetType: AutotitleTargetType; targetTitle: string; status: 'loading' | 'ready' | 'error'; suggestion?: string; error?: string; request?: AutotitleRequest }
type LoreMentionPopupState = { id: number; term: CodexMentionTerm; anchor: CodexMentionClick['rect'] }
type ActiveSummaryGenerationOwner = SummaryGenerationOwner & { controller: AbortController }
type GenerationRequestSnapshot = {
  provider: AiSettings['provider']
  baseUrl: string
  model: string
  systemPrompt: string
  contextMessage: string
  userMessage: string
  messages?: NormalizedProviderMessage[]
  estimatedRequestTokens?: number
  modelContextTokens?: number
  effectiveContextLimit?: string
}
type GenerationDetails = NanoGPTStreamMetadata & {
  outputLimit?: number
  task: 'Story' | 'Codex' | 'Summary'
  action: 'Generate' | 'Regenerate' | 'Summarize' | 'Re-summarize'
  targetTitle: string
  requestedModel: string
  provider: string
  startedAt: number
  finishedAt?: number
  status: GenerationPhase | 'complete' | 'cancelled' | 'error'
  partialOutput?: boolean
  thoughts: string
  estimatedRequestTokens?: number
  modelContextTokens?: number
}

const chats = [
  ['Mara’s motivation', 'Her fear of becoming like her father…', 'Now'],
  ['Chapter 7 continuity', 'The compass first appeared in Scene 1…', 'Yesterday'],
  ['Ideas for Act II', 'Three possible costs for crossing…', 'Aug 31'],
]

function ImageActivityBadge({ active, review, attention }: { active: number; review: number; attention: number }) {
  if (attention) return <span className="image-activity-badge attention" aria-label={`${attention} image ${attention === 1 ? 'generation needs' : 'generations need'} attention`}>!</span>
  if (review) return <span className="image-activity-badge review" aria-label={`${review} awaiting review`}>{review > 9 ? '9+' : review}</span>
  if (active) return <span className="image-activity-badge active" aria-label={`${active} image ${active === 1 ? 'generation is' : 'generations are'} active`}>{active > 9 ? '9+' : active}</span>
  return null
}

const initialStoryMarkdown = `# The City Beneath the Tide

_Chapter Seven · The Cartographer's Door_

Mara found the door at low tide, where the old maps insisted there was only sea.

It stood alone in the blue hour—cedar darkened by salt, a brass handle warm beneath her palm. Behind it, something knocked **three times**.

She opened her notebook and wrote the rule exactly as her father had taught her:

> Never answer a door that remembers your name.

Then the voice on the other side whispered, _Mara Vale_, and every compass in her satchel turned toward it.`

// A navigation preference only. The playthrough and its cursor live in the
// story store. A replaced scene or a deleted draft must never inherit either.
type DraftLocation = DraftKey & { createdAt: number; format: DraftFormat }
type IllustrationPassage = DiscussionPassage & { draftId: string; createdAt: number; backward: boolean }
const draftLocationKey = (bookId: string) => 'arc.playable-draft.v1.' + bookId

function storedDraftLocation(bookId: string): DraftLocation | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(draftLocationKey(bookId)) ?? 'null') as Partial<DraftLocation> | null
    if (value?.bookId === bookId && typeof value.sceneId === 'string' && typeof value.draftId === 'string'
      && typeof value.createdAt === 'number' && (value.format === 'manuscript' || value.format === 'visualNovel')) {
      return value as DraftLocation
    }
  } catch { /* The preference is optional. */ }
}

function matchingDraft(scene: StructuralEntity, location?: DraftLocation) {
  if (scene.type === 'scene' && location?.sceneId === scene.id && location.bookId === scene.bookId
    && location.createdAt === scene.createdAt && !scene.hiddenInBook && scene.worldId === undefined) {
    return sceneDrafts(scene).find(item => item.id === location.draftId && draftFormat(item) === location.format)
  }
}

export default function Workspace() {
  const [screen, setScreen] = useState<Screen>('home')
  const [planContent, setPlanContent] = useState<LoadedBookContent | null>(null)
  const [libraryTab, setLibraryTab] = useState<'books' | 'worlds'>('books')
  const [uiKitOpen, setUiKitOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<'ai' | 'profiles' | 'images' | 'sync'>('ai')
    const [settingsInitialProfileId, setSettingsInitialProfileId] = useState<string>()
    const [lastBookLocation, setLastBookLocation] = useState<LastBookLocation | undefined>(loadLastBookLocation)
  useEffect(() => startImageQueue(), [])
  const [returnScreen, setReturnScreen] = useState<Screen>('home')
  const [imageReturnScreen, setImageReturnScreen] = useState<ContentScreen>('home')
  const mediaDraft = useMediaWorkspaceDraft()
  const studioEntry = useRef<string | undefined>(undefined)
  const mediaOrigin = useRef<IllustrationPassage | undefined>(undefined)
  const [leftOpen, setLeftOpen] = useState(false)
  const settingsPanelRef = useRef<SettingsPanelHandle | null>(null)
  const workspaceRef = useRef<HTMLElement | null>(null)
  const [settingsCaret, setSettingsCaret] = useState<{ documentId: string; position: number }>()
  const [rightOpen, setRightOpen] = useState(false)
  const [rightTab, setRightTab] = useState<RightTab>('outline')
  const [chatPanel, setChatPanel] = useState<ChatPanel>('list')
  const [activeChatId, setActiveChatId] = useState('')
  const [chatSearch, setChatSearch] = useState<ChatSidebarSearch>()
  const [chatTarget, setChatTarget] = useState<ChatSearchTarget | ReplySource>()
  const activeChatIdRef = useRef(activeChatId)
  activeChatIdRef.current = activeChatId
  const [storyMarkdown, setStoryMarkdown] = useState(initialStoryMarkdown)
  const [discussion, setDiscussion] = useState<DiscussionPassage>()
  const [drawerCollapsed, setDrawerCollapsed] = useState(false)
  const [collapsedBeatPrompt, setCollapsedBeatPrompt] = useState('')
  const [codexTriggerDraft, setCodexTriggerDraft] = useState('')
  const [codexTriggerError, setCodexTriggerError] = useState('')
  const [triggerOwnerEntries, setTriggerOwnerEntries] = useState<CodexEntryEntity[]>([])
  const [chatEdit, setChatEdit] = useState(false)
  const [aiReady, setAiReady] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('loading')
  const [articleIssue, setArticleIssue] = useState<{ documentId: string; kind: 'conflict' | 'access' } | null>(null)
  const articleIssueRef = useRef<typeof articleIssue>(null)
  const [recoveredDraft, setRecoveredDraft] = useState<{ kind: string; content: string; position?: ArticlePosition } | null>(null)
  const [generationActive, setGenerationActive] = useState(false)
  const [generationPreflight, setGenerationPreflight] = useState(false)
  const generationPreflightRef = useRef<AbortController | null>(null)
  const [generationPhase, setGenerationPhase] = useState<GenerationPhase | null>(null)
  const [generationElapsedSeconds, setGenerationElapsedSeconds] = useState(0)
  const [generationDetails, setGenerationDetails] = useState<GenerationDetails | null>(null)
  const [generationDetailsOpen, setGenerationDetailsOpen] = useState(false)
  const [blockEditRequest, setBlockEditRequest] = useState<BlockEditRequest | null>(null)
  const [selectedProse, setSelectedProse] = useState<{ documentId: string; selection: EditorSelectionInfo } | null>(null)
  const [quickTool, setQuickTool] = useState<{ tool: QuickTool; capture: QuickToolCapture } | null>(null)
  const [uiSettings, setUiSettings] = useState(getActiveUiSettings)
  const { focusMode, typewriter, highlightDialogue } = uiSettings
  const [beatVisibility, setBeatVisibility] = useState<boolean>()
  const showBeats = beatVisibility ?? (uiSettings.sceneBeats !== false)
  const [beatMenu, setBeatMenu] = useState<BeatMenuTrigger & { item: LocatedBlock; selection: EditorSelectionSnapshot }>()
  const closeBeatMenu = useCallback(() => setBeatMenu(undefined), [])
  const [characterSetupEntry, setCharacterSetupEntry] = useState<string | null>(null)
  const [timelineView, setTimelineView] = useState<{ entryId: string; nonBaseline: boolean }>()
  const [imageInsertRequest, setImageInsertRequest] = useState<string | null>(null)
  const [beatRewrite, setBeatRewrite] = useState<{ documentId: string; snapshot: EditorSelectionSnapshot; instruction: string } | null>(null)
  useEffect(() => {
    const sync = () => setUiSettings(getActiveUiSettings())
    window.addEventListener(UI_SETTINGS_EVENT, sync)
    return () => window.removeEventListener(UI_SETTINGS_EVENT, sync)
  }, [])
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const toastOutsideChat = Boolean(toast?.chatId && (screen !== 'chat' || toast.chatId !== activeChatId))
  useEffect(() => {
    if (toastOutsideChat) setToast(null)
  }, [toastOutsideChat])
  const [lastGeneratedPassage, setLastGeneratedPassage] = useState('')
  const [sttState, setSttState] = useState<SttState>(() => getSttState())
  const startingDictation = useRef(false)
  const dictationOwner = useRef(0)
  const [editorHistory, setEditorHistory] = useState({ canUndo: false, canRedo: false })
  const [autotitle, setAutotitle] = useState<AutotitleUiState | null>(null)
  const [reference, setReference] = useState<WorkspaceReference | null>(null)
  const [articleBack, setArticleBack] = useState<ArticleTrip>()
  const restoreArticle = useRef<ArticleTrip | null>(null)
  const [pinned, setPinned] = useState(false)
  const referenceRequest = useRef(0)
  const manuscript = useRef<HTMLElement>(null)
  const transferScroll = useRef<number | null>(null)
  const [loreMention, setLoreMention] = useState<LoreMentionPopupState | null>(null)
  const { books: bookList, setBooks: setBookList, series: seriesList, setSeries: setSeriesList, state: libraryState, error: libraryError, slow: librarySlow, retry: retryLibrary } = useBookLibrary(initialStoryMarkdown)
  const mediaQueue = useImageQuery(listImageJobs, [], [])
  const visibleImageJobs = mediaQueue.data.filter((job) => !job.hiddenInQueue && !job.vnShot)
  const activeImageJobs = visibleImageJobs.filter((job) => job.status === 'queued' || job.status === 'running').length
  const reviewImageJobs = visibleImageJobs.filter((job) => job.status === 'completed' && Boolean(job.assetId) && !job.decision).length
  const attentionImageJobs = visibleImageJobs.filter(imageJobNeedsAttention).length
  const [creatingBook, setCreatingBook] = useState(false)
  const creatingCodexRef = useRef(false)
  const worldNameSave = useRef<() => Promise<boolean>>(null)
  const [articlePickerOwner, setArticlePickerOwner] = useState<string>()
  const [newWorldArticleId, setNewWorldArticleId] = useState<string>()
  const [currentBook, setCurrentBook] = useState<WorkspaceOwner | null>(null)
  // Quick actions affect this reading session without editing a shared UI profile.
  useEffect(() => setBeatVisibility(undefined), [currentBook?.id, uiSettings.sceneBeats])
  const sessionBookId = currentBook?.type === 'book' ? currentBook.id : undefined
  const writingSession = useMemo(() => sessionBookId ? createWritingSession(sessionBookId) : null, [sessionBookId])
  const isWorldWorkspace = currentBook?.type === 'world'
  const syncStatus = useWorkspaceSyncStatus(currentBook?.id, currentBook?.type)
  const [currentArticleId, setCurrentArticleId] = useState<string | null>(null)
  const [outlineEntities, setOutlineEntities] = useState<StructuralEntity[]>([])
  const [notes, setNotes] = useState<NoteEntity[]>([])
  const [codexEntries, setCodexEntries] = useState<CodexEntryEntity[]>([])
  const [codexDependencies, setCodexDependencies] = useState<CodexDependencyEdge[]>([])
  const [summaryStates, setSummaryStates] = useState<Record<string, SummaryState>>({})
  const [activeDocument, setActiveDocument] = useState<EditableEntity | null>(null)
  // The last revision this editor accepted, never a fresh pre-save database read.
  const documentBaselineRef = useRef<EditableEntity | null>(null)
  useEffect(() => { setTimelineView(undefined); setGenerationDetails(null); setGenerationDetailsOpen(false); setQuickTool(null); setSelectedProse(null); setBeatRewrite(null) }, [activeDocument?.id, currentBook?.id])
  const articleId = activeDocument?.type === 'codexEntry' ? activeDocument.id : undefined
  useLayoutEffect(() => {
    // Ordinary opens still start at the title and never raise the keyboard.
    if (articleId && screen === 'editor' && restoreArticle.current?.route.source.id !== articleId) {
      (document.scrollingElement ?? document.documentElement).scrollTop = 0
    }
  }, [articleId])
  useLayoutEffect(() => {
    if (articleBack && (screen !== 'editor' || currentBook?.id !== articleBack.route.owner.id ||
        currentBook?.createdAt !== articleBack.route.owner.createdAt ||
        !sameArticle(activeDocument ?? undefined, articleBack.route.target))) setArticleBack(undefined)
  }, [screen, currentBook?.id, currentBook?.createdAt, activeDocument, articleBack])
  const [editorRevision, setEditorRevision] = useState(0)
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const editorRef = useRef<MarkdownEditorHandle | null>(null)
  // CodeMirror creates its view in a passive effect. Wait for that child effect
  // and for pin/unpin scroll transfer before consuming the one-shot return.
  useEffect(() => {
    const restore = restoreArticle.current
    restoreArticle.current = null
    if (!restore || screen !== 'editor' || currentBook?.id !== restore.route.owner.id || currentBook.createdAt !== restore.route.owner.createdAt ||
        !sameArticle(activeDocument ?? undefined, restore.route.source)) return
    const request = referenceRequest.current
    const frame = requestAnimationFrame(() => {
      if (request !== referenceRequest.current || activeDocumentIdRef.current !== articleId || currentBookIdRef.current !== restore.route.owner.id) return
      if (!restoreArticlePosition(restore.position, editorRef.current, manuscript.current, pinned)) {
        showToast('The article changed. Opened its latest text without moving the cursor.')
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [articleId, screen, currentBook?.id, currentBook?.createdAt, reference, pinned])
  const storyboardJump = useRef<string | undefined>(undefined)
  const pendingPassage = useRef<(EditorPassage & { bookId: string; sceneId: string }) | DiscussionPassage | IllustrationPassage | undefined>(undefined)
  const resumeFocusScene = useRef<string | undefined>(undefined)
  useEffect(() => {
    const passage = pendingPassage.current
    pendingPassage.current = undefined
    if (screen !== 'editor' || !activeDocument) return
    const reveal = passage && passage.sceneId === activeDocument.id && passage.bookId === currentBook?.id
    if (storyboardJump.current === activeDocument.id) {
      storyboardJump.current = undefined
      // The window can still be scrolled to the previous scene. Start this
      // one at its heading and keep the way back in view without a keyboard.
      const frame = requestAnimationFrame(() => {
        const page = document.scrollingElement ?? document.documentElement
        page.scrollTop = 0
        manuscript.current?.querySelector<HTMLElement>('.storyboard-return')?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(frame)
    }
    if (!reveal && resumeFocusScene.current !== activeDocument.id) return
    const frame = requestAnimationFrame(() => {
      resumeFocusScene.current = undefined
      if (reveal) {
        if ('text' in passage) {
          const illustration = 'backward' in passage ? passage : undefined
          if (!editorRef.current?.revealDiscussion(passage, illustration)) {
            showToast(illustration ? 'The selected words changed. Opened the original scene draft without selecting a passage.'
              : 'This passage was modified. The original quotation is still in Chat.', 'warning', 'Passage changed')
          }
        } else if (!editorRef.current?.revealPassage(passage.from, passage.to, passage.quote)) {
          showToast('The scene changed before the quotation could be selected.', 'warning', 'Passage changed')
        }
      } else editorRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [screen, activeDocument?.id, currentBook?.id, editorRevision])
  const promptRef = useRef<HTMLTextAreaElement | null>(null)
  const storyRef = useRef(initialStoryMarkdown)
  // Monotonic edit epoch also detects A → B → A while a read is pending.
  const editorContentRevisionRef = useRef(0)
  const activeDocumentIdRef = useRef<string | null>(null)
  const activeSceneIdRef = useRef<string | null>(null)
  const scenePovRef = useRef('')
  const storageReadyRef = useRef(false)
  const changedSinceSnapshotRef = useRef(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const articleRetryRef = useRef<{ id: string; result: Promise<boolean> } | null>(null)
  const autoSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const documentSaveQueueRef = useRef(new KeyedAsyncQueue())
  const bookMetadataSaveQueueRef = useRef(new KeyedAsyncQueue())
  const bookSettingsSave = useRef<(() => Promise<void>) | null>(null)
  const playerSave = useRef<(() => Promise<boolean>) | null>(null)
  const [playerImportRevision, setPlayerImportRevision] = useState(0)
  const registerPlayerSave = useCallback((flush: (() => Promise<boolean>) | null) => { playerSave.current = flush }, [])
  const lastDraft = useRef<DraftLocation | undefined>(undefined)
  const deletingEntityIdsRef = useRef(new Set<string>())
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generationAbortRef = useRef<AbortController | null>(null)
  const autotitleAbortRef = useRef<AbortController | null>(null)
  const generationStartedAtRef = useRef(0)
  const latestGenerationRequestRef = useRef<GenerationRequestSnapshot | null>(null)
  const summaryGenerationSequenceRef = useRef(0)
  const summaryGenerationOwnerRef = useRef<ActiveSummaryGenerationOwner | null>(null)
  const currentBookIdRef = useRef<string | null>(currentBook?.id ?? null)
  const currentBookRef = useRef<WorkspaceOwner | null>(currentBook)
  const bookOpenIntentRef = useRef(new LatestAsyncIntent())
  const documentLoadIntentRef = useRef(new LatestAsyncIntent())
  const bookRefreshIntentRef = useRef(new LatestAsyncIntent())
  const screenRef = useRef<Screen>(screen)
  currentBookIdRef.current = currentBook?.id ?? null
  currentBookRef.current = currentBook
  screenRef.current = screen
  const codexMentionIndex = useMemo(() => buildCodexMentionIndex(codexEntries), [codexEntries])
  const lastBook = bookList.find(book => book.id === lastBookLocation?.bookId)
  const dictating = ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(sttState.status)
  const documentLabel = activeDocument?.type === 'codexEntry' ? 'article' : 'document'
  const editorBusy = generationActive || generationPreflight || Boolean(quickTool || beatRewrite || blockEditRequest || characterSetupEntry) || dictating
  const speechBusy = dictating || Boolean(sttState.canRetry)
  const memo = useVoiceMemo({
    bookId: currentBook?.type === 'book' && (screen === 'editor' || screen === 'chat') ? currentBook.id : undefined,
    starting: startingDictation, getSettings: currentSpeechSettings, report: showToast,
    onSaved: note => {
      setNotes(items => [note, ...items.filter(item => item.id !== note.id)])
      scheduleAutomaticSync()
    },
    onOpen: id => { void loadDocument(id) },
  })
  const drafts = useSceneDrafts({
    scene: activeDocument?.type === 'scene' ? activeDocument : undefined,
    bookId: sessionBookId, queue: documentSaveQueueRef.current, disabled: editorBusy, report: showToast,
    flush: saveBeforeNavigation,
    capture: captureEditorTransition,
    onOpen: async (id, draftId) => { await loadDocument(id, true, undefined, undefined, draftId) },
    onUpdate: (updated, draftChanged, content) => {
      pruneDrafts(updated)
      // Outline can delete the return draft while a Note or article is open.
      const last = lastDraft.current
      if (last?.sceneId === updated.id && last.bookId === updated.bookId && last.createdAt === updated.createdAt &&
          !matchingDraft(updated, last)) lastDraft.current = undefined
      bookRefreshIntentRef.current.invalidate()
      setOutlineEntities(items => items.map(item => item.id === updated.id ? updated : item))
      if (activeDocumentIdRef.current === updated.id) {
        documentBaselineRef.current = updated
        setActiveDocument(updated)
        if (draftChanged || storyRef.current !== content) {
          editorContentRevisionRef.current++
          storyRef.current = content
          setStoryMarkdown(content)
          setEditorRevision(value => value + 1)
          latestGenerationRequestRef.current = null
          setLastGeneratedPassage('')
        }
      }
      scheduleAutomaticSync()
      void getSummaryStateMap(updated.bookId).then(states => {
        if (currentBookIdRef.current === updated.bookId) setSummaryStates(states)
      }).catch(() => showToast('Reopen the book to refresh its summaries.'))
    },
  })
  const selectedDraft = drafts.active(activeDocument)
  const { key: instructionKey, instruction, setInstruction, forgetDeleted, pruneDrafts } =
    useGenerationInstruction(currentBook, activeDocument, selectedDraft)
  // Identical instructions in another draft have not necessarily been saved as a beat.
  useLayoutEffect(() => setCollapsedBeatPrompt(''), [instructionKey])
  const playable = selectedDraft && draftFormat(selectedDraft) === 'visualNovel' ? selectedDraft : undefined
  useLayoutEffect(() => {
    if (activeDocument?.type !== 'scene' || !selectedDraft || activeDocument.bookId !== sessionBookId) return
    const location = {
      ...sceneDraftKey(activeDocument, selectedDraft.id), createdAt: activeDocument.createdAt, format: draftFormat(selectedDraft),
    }
    lastDraft.current = location
    try {
      // Preserve the usual opening behavior of books without playable drafts.
      if (sceneDrafts(activeDocument).some(draft => draftFormat(draft) === 'visualNovel')) {
        localStorage.setItem(draftLocationKey(location.bookId), JSON.stringify(location))
      } else localStorage.removeItem(draftLocationKey(location.bookId))
    } catch { /* Return to Scene still works in this session. */ }
  }, [sessionBookId, activeDocument, selectedDraft?.id])

  const manuscriptId = screen === 'editor' && !uiKitOpen && !playable && activeDocument?.type === 'scene' ? activeDocument.id : undefined
  useArcViewport(workspaceRef, screen === 'editor' && !uiKitOpen && activeDocument?.type === 'note')
  const focus = useManuscriptFocus(dictating ? undefined : manuscriptId, focusMode)
  useEffect(closeBeatMenu, [closeBeatMenu, manuscriptId, editorRevision, storyMarkdown, showBeats, focus.active, editorBusy])
  // Keep the end of the page stable when Focus mode hides or restores controls.
  const typewriterSpace = manuscriptId && focus.mobile &&
    (typewriter.mode === 'always' || (typewriter.mode === 'focus' && focusMode.mode !== 'off'))
    ? typewriter.position : undefined
  const followTyping = !dictating && !generationActive && (typewriter.mode === 'always' || focus.active)
  const saveFailed = saveNeedsRecovery(saveState)
  const saveWarning = saveFailed || syncStatus.state === 'conflict' || syncStatus.state === 'error'
  useEffect(() => {
    if (!articleId || !saveFailed) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [articleId, saveFailed])
  const autocompleteWriting = resolveSceneWriting(currentBook ? toBookPromptValues(currentBook, seriesList) : {}, sceneWritingValues(activeDocument))
  useEffect(() => {
    if (quickTool?.tool.kind === 'voice' && (!manuscriptId || generationActive || generationPreflight || dictating)) setQuickTool(null)
  }, [quickTool, manuscriptId, generationActive, generationPreflight, dictating])
  const placeholders = usePlaceholders({
    alternateDraft: drafts.alternate,
    book: currentBook?.type === 'book' ? currentBook : null,
    scene: manuscriptId && activeDocument?.type === 'scene' ? activeDocument : null,
    promptValues: book => toBookPromptValues(book, seriesList),
    editor: editorRef, entities: outlineEntities, entries: codexEntries, disabled: editorBusy, report: showToast,
    session: uiSettings.showSessionWordCount !== false ? writingSession : null,
    flush: () => flushDocument('manual', true), queue: documentSaveQueueRef.current,
    onSaved: (active, updated) => {
      documentBaselineRef.current = active
      setActiveDocument(active)
      const byId = new Map(updated.map(item => [item.id, item]))
      // CodeMirror normalizes imported CRLF in the active document. Outline
      // positions must follow that live version while the save baseline stays raw.
      byId.set(active.id, { ...active, content: storyRef.current })
      setOutlineEntities(items => items.map(item => byId.get(item.id) ?? item))
    },
  })
  const autocomplete = useSceneAutocomplete({
    bookId: currentBook?.id,
    sceneId: manuscriptId,
    enabled: Boolean(manuscriptId),
    busy: editorBusy || placeholders.busy,
    writing: { pov: autocompleteWriting.pov.value, tense: autocompleteWriting.tense.value, style: autocompleteWriting.style.value, language: autocompleteWriting.language.value },
    editor: editorRef,
    onError: () => showToast('Autocomplete did not complete. Continue writing to try again.', 'error', 'Autocomplete'),
  })
  const continuations = useContinuations({
    sceneId: manuscriptId, revision: editorRevision, document: storyMarkdown, editor: editorRef,
    busy: editorBusy || placeholders.busy,
    hidden: focus.active || leftOpen || rightOpen || drafts.busy || autocomplete.requesting || Boolean(autocomplete.suggestion),
    setInstruction, report: showToast,
    onSelect: text => { autocomplete.cancel(); setLastGeneratedPassage(text) },
    onGenerate: () => { void runGeneration('regenerate') },
  })

  useEffect(() => {
    if (!currentBook || currentBook.type !== 'book' || (screen !== 'editor' && screen !== 'chat')) return
    if (screen === 'chat' && !activeChatId) return
    const location: LastBookLocation = { bookId: currentBook.id, screen, ...(activeDocument ? { documentId: activeDocument.id } : {}), ...(screen === 'chat' ? { chatId: activeChatId } : {}) }
    rememberLastBookLocation(location)
    setLastBookLocation(previous => JSON.stringify(previous) === JSON.stringify(location) ? previous : location)
  }, [currentBook?.id, screen, activeDocument?.id, activeChatId])

  useEffect(() => {
    if (libraryState === 'ready' && lastBookLocation && !lastBook) {
      rememberLastBookLocation()
      setLastBookLocation(undefined)
    }
  }, [libraryState, lastBook, lastBookLocation])

  useEffect(() => {
    // Settings controls their own book/global surface, including inline Edit transitions.
    if (screen === 'settings' || leftOpen) return
    let cancelled = false
    let revision = 0
    const refresh = async () => {
      const version = ++revision
      try {
        const bookId = !uiKitOpen && screen !== 'home' && !(screen === 'images' && imageReturnScreen === 'home') ? currentBook?.id : undefined
        const selections = bookId ? await getBookProfileSelections(bookId) : undefined
        if (!cancelled && version === revision) setActiveUiSettings(resolveProfileUiSettings(selections))
      } catch (error) {
        if (!cancelled && version === revision) showToast(error instanceof Error ? error.message : 'The selected UI profile could not be applied.')
      }
    }
    void refresh()
    window.addEventListener(SETTINGS_PROFILES_EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => { cancelled = true; window.removeEventListener(SETTINGS_PROFILES_EVENT, refresh); window.removeEventListener('storage', refresh) }
  }, [screen, currentBook?.id, imageReturnScreen, uiKitOpen, leftOpen])

  useEffect(() => {
    if (screen !== 'editor' && screen !== 'chat') setLeftOpen(false)
  }, [screen])

  useEffect(() => {
    if (!leftOpen || !workspaceRef.current) return
    const media = window.matchMedia?.('(max-width: 759px)')
    const workspace = workspaceRef.current
    const sidebar = workspace.querySelector<HTMLElement>('.settings-sidebar')
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousInert = new Map<HTMLElement, boolean>()
    const previousOverflow = document.body.style.overflow
    let wasMobile = false
    const update = () => {
      const mobile = media?.matches ?? window.innerWidth < 760
      for (const element of workspace.children) {
        // React owns the player's inert state, including while a draft dialog is open.
        if (!(element instanceof HTMLElement) || element === sidebar || element.classList.contains('vn-workspace')) continue
        if (!previousInert.has(element)) previousInert.set(element, element.inert === true)
        element.inert = mobile || previousInert.get(element) === true
      }
      document.body.style.overflow = mobile ? 'hidden' : previousOverflow
      if (mobile) {
        setRightOpen(false)
        if (!wasMobile) (sidebar?.querySelector<HTMLElement>('.settings-close') ?? sidebar?.querySelector<HTMLElement>('button'))?.focus()
      }
      wasMobile = mobile
    }
    // Chat can mount controls after loading while the mobile panel is already open.
    const observer = new MutationObserver(update)
    observer.observe(workspace, { childList: true })
    update()
    media?.addEventListener('change', update)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', update)
      previousInert.forEach((inert, element) => { element.inert = inert })
      document.body.style.overflow = previousOverflow
      if (wasMobile && previousFocus?.isConnected) previousFocus.focus()
    }
  }, [leftOpen, screen])

  useEffect(() => {
    const owner = currentBook
    if (!owner) return
    const check = () => { if (navigator.onLine && currentBookIdRef.current === owner.id) void (owner.type === 'world' ? checkRemoteWorld(owner.id) : checkRemoteBook(owner.id)).catch(() => undefined) }
    check()
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    return () => { window.removeEventListener('focus', check); window.removeEventListener('online', check) }
  }, [currentBook?.id])

  useEffect(() => {
    if (!currentBook?.id) return
    const events = ['arc-entity-changed', 'arc-chat-changed', 'arc-worlds-changed', 'arc-lore-types-changed', 'arc-illustrations-changed', 'arc-image-store-changed', 'arc-reading-position-changed']
    const changed = (event: Event) => {
      if (event.type === 'arc-reading-position-changed' && (event as CustomEvent).detail?.bookId !== currentBook.id) return
      scheduleAutomaticSync()
    }
    for (const event of events) window.addEventListener(event, changed)
    return () => {
      for (const event of events) window.removeEventListener(event, changed)
      if (autoSyncTimerRef.current) { window.clearTimeout(autoSyncTimerRef.current); autoSyncTimerRef.current = null }
    }
  }, [currentBook?.id])

  useEffect(() => {
    setLastGeneratedPassage('')
    setEditorHistory({ canUndo: false, canRedo: false })
    setCodexTriggerDraft(activeDocument?.type === 'codexEntry' ? (activeDocument.autoIncludeTriggers ?? []).join('\n') : '')
    setCodexTriggerError('')
  }, [activeDocument?.id])

  useLayoutEffect(() => {
    setDiscussion(undefined)
    referenceRequest.current++
    setLoreMention(null)
    setReference(null)
    setPinned(false)
    transferScroll.current = null
  }, [currentBook?.id, activeDocument?.id, drafts.editorKey, screen])

  useLayoutEffect(() => {
    if (transferScroll.current === null || !manuscript.current) return
    const target = pinned ? manuscript.current : document.scrollingElement ?? document.documentElement
    target.scrollTop = transferScroll.current
    transferScroll.current = null
  }, [pinned])

  useEffect(() => {
    let live = true, revision = 0
    const entry = activeDocument?.type === 'codexEntry' ? activeDocument : undefined
    setTriggerOwnerEntries(entry?.worldId ? [] : codexEntries.filter(item => !item.worldId))
    if (!entry?.worldId) return () => { live = false }
    const load = async () => {
      const version = ++revision
      try {
        const entries = await listWorldEntries(entry.worldId!)
        if (live && version === revision) setTriggerOwnerEntries(entries)
      } catch (cause) { if (live && version === revision) setCodexTriggerError((cause as Error).message) }
    }
    void load()
    window.addEventListener('arc-worlds-changed', load)
    return () => { live = false; window.removeEventListener('arc-worlds-changed', load) }
  }, [activeDocument?.id, activeDocument?.worldId, codexEntries])

  useEffect(() => {
    const refresh = () => {
      try { setAiReady(textAiIsConfigured(forTextRole(resolveProfileSettings(defaultBookProfileSelections()), 'main'))) }
      catch { setAiReady(false) }
    }
    refresh()
    window.addEventListener(SETTINGS_PROFILES_EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => { window.removeEventListener(SETTINGS_PROFILES_EVENT, refresh); window.removeEventListener('storage', refresh) }
  }, [])

  useEffect(() => subscribeSttState(setSttState), [])

  useEffect(() => () => {
    generationPreflightRef.current?.abort()
    generationAbortRef.current?.abort()
    autotitleAbortRef.current?.abort()
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
  }, [])

  useEffect(() => {
    const handleEntityChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId?: string; worldId?: string; entityId?: string; deletedIds?: string[] }>).detail
      if (detail?.deletedIds?.length) forgetDeleted(detail.deletedIds)
      const expectedBookId = detail?.worldId === currentBookIdRef.current ? detail.worldId : detail?.bookId
      if (!expectedBookId || !bookScopeMatches(expectedBookId, currentBookIdRef.current)) return
      if (currentBookRef.current?.type === 'world') {
        void refreshWorldCodexWorkspace().catch(() => showToast('World data could not be refreshed.'))
        return
      }
            if (!detail.entityId) {
              void refreshWorldCodexWorkspace().catch(() => showToast('Book and World data could not be refreshed.'))
              return
            }
      void (async () => {
        const intent = bookRefreshIntentRef.current.begin()
        const documentId = activeDocumentIdRef.current
        const contentRevision = editorContentRevisionRef.current
        const editorContent = storyRef.current
        const dirtyAtStart = changedSinceSnapshotRef.current
        const isCurrent = () => bookRefreshIntentRef.current.isCurrent(intent)
          && bookScopeMatches(expectedBookId, currentBookIdRef.current)
          && activeDocumentIdRef.current === documentId
          && editorContentRevisionRef.current === contentRevision && storyRef.current === editorContent
        const contentSnapshot = await readBookContent(expectedBookId)
        if (!isCurrent()) return
        applyBookContent(contentSnapshot)
        const structural = contentSnapshot.structural

        if (detail.entityId === expectedBookId) {
          const refreshedBook = await getEntity<BookEntity>(expectedBookId)
          if (!isCurrent()) return
          if (refreshedBook?.type === 'book') {
            setCurrentBook(refreshedBook)
            setBookList((books) => books.map((book) => book.id === refreshedBook.id ? refreshedBook : book))
          }
        }

        if (!isCurrent()) return
        // While illustrating, leave the editor inert. Back rechecks the exact
        // scene and draft, even if a different draft has since become main.
        if (documentId && mediaOrigin.current?.sceneId === documentId) return
        if (documentId && detail.deletedIds?.includes(documentId) && hasUnsavedDocument(documentId)) {
          reportArticleIssue(documentId, 'access')
          return
        }
        if (activeDocumentIdRef.current && detail.deletedIds?.includes(activeDocumentIdRef.current)) {
          const fallback = orderedBookOutline(expectedBookId, structural).find(entity => entity.type === 'scene')
          if (fallback) {
            await loadDocument(fallback.id, false)
          } else if (bookScopeMatches(expectedBookId, currentBookIdRef.current)) clearDeletedDocument()
          return
        }
        if (activeDocumentIdRef.current !== detail.entityId || articleIssueRef.current?.documentId === documentId || dirtyAtStart || changedSinceSnapshotRef.current || generationAbortRef.current) return
        const refreshed = await getEntity<EditableEntity>(detail.entityId)
        if (!isCurrent() || changedSinceSnapshotRef.current || generationAbortRef.current) return
        if (!refreshed || !['scene', 'note', 'codexEntry', 'summary'].includes(refreshed.type) || !entityAvailableInWorkspace(refreshed, currentBookRef.current ?? undefined)) return
        documentBaselineRef.current = refreshed
        setActiveDocument(refreshed)
        const content = drafts.active(refreshed)?.content ?? String(refreshed.content ?? '')
        storyRef.current = content
        changedSinceSnapshotRef.current = false
        setStoryMarkdown(content)
        setEditorRevision((revision) => revision + 1)
        setSaveState('saved')
      })().catch(() => {
        if (bookScopeMatches(expectedBookId, currentBookIdRef.current)) showToast('The edited document was saved, but the workspace could not refresh it.')
      })
    }
    window.addEventListener('arc-entity-changed', handleEntityChanged)
    return () => window.removeEventListener('arc-entity-changed', handleEntityChanged)
  }, [currentBook?.id])

  useEffect(() => {
    if (!generationActive) return
    const updateElapsed = () => {
      setGenerationElapsedSeconds(Math.max(0, Math.floor((Date.now() - generationStartedAtRef.current) / 1000)))
    }
    updateElapsed()
    const interval = window.setInterval(updateElapsed, 250)
    return () => window.clearInterval(interval)
  }, [generationActive])

  useEffect(() => {
    storageReadyRef.current = libraryState === 'ready'
    if (libraryState === 'ready') setSaveState('saved')
  }, [libraryState])

  function clearDeletedDocument() {
    // A surviving scene can lose just the selected draft. Its next Outline
    // visit must not keep requesting the missing draft.
    if (lastDraft.current?.sceneId === activeDocumentIdRef.current) lastDraft.current = undefined
    activeDocumentIdRef.current = null
    activeSceneIdRef.current = null
    documentBaselineRef.current = null
    setActiveSceneId(null)
    setActiveDocument(null)
    storyRef.current = ''
    changedSinceSnapshotRef.current = false
    setStoryMarkdown('')
    setEditorRevision((revision) => revision + 1)
    setSaveState('saved')
  }

  function hasUnsavedDocument(documentId: string) {
    // Snapshot bookkeeping stays dirty after autosave. Compare against the
    // selected draft, since scene.content always holds the main manuscript.
    const baseline = documentBaselineRef.current
    const saved = drafts.active(baseline)?.content ?? String(baseline?.content ?? '')
    return articleIssueRef.current?.documentId === documentId || storyRef.current !== saved
  }

  function reportArticleIssue(documentId: string, kind: 'conflict' | 'access') {
    const issue = { documentId, kind }
    // Access loss takes precedence over a prior revision conflict.
    if (articleIssueRef.current?.documentId === documentId && articleIssueRef.current.kind === 'access') return
    articleIssueRef.current = issue
    setArticleIssue(issue)
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null }
    setSaveState('error')
  }

  function acceptArticleMetadata(updated: EditableEntity) {
    const baseline = documentBaselineRef.current
    // A title edit can return another tab's newer draft metadata. Never
    // adopt it as our text baseline while the editor holds an older draft.
    if (baseline?.type === 'scene' && updated.type === 'scene' && baseline.id === updated.id) {
      const previous = drafts.active(baseline)
      const next = drafts.active(updated)
      if (previous?.id !== next?.id || previous?.content !== next?.content ||
          sceneDraftPromotion(baseline) !== sceneDraftPromotion(updated)) {
        reportArticleIssue(updated.id, 'conflict')
        return false
      }
    }
    // Local metadata can advance the revision, not silently accept body edits.
    if (!articleIssueRef.current && baseline?.id === updated.id && baseline.content === updated.content) documentBaselineRef.current = updated
  }

  async function reloadLatestArticle() {
    const documentId = activeDocumentIdRef.current, ownerId = currentBookIdRef.current
    if (!documentId || !ownerId || articleIssueRef.current?.kind === 'access') return
    const editEpoch = editorContentRevisionRef.current
    try {
      // Drain already queued attempts before accepting a new baseline.
      await documentSaveQueueRef.current.run(documentId, async () => {})
      const [latest, owner] = await Promise.all([getEntity<EditableEntity>(documentId), getEntity<WorkspaceOwner>(ownerId)])
      if (activeDocumentIdRef.current !== documentId || currentBookIdRef.current !== ownerId || editorContentRevisionRef.current !== editEpoch) return
      if (!latest || !entityAvailableInWorkspace(latest, owner)) { reportArticleIssue(documentId, 'access'); return }
      bookRefreshIntentRef.current.invalidate()
      editorContentRevisionRef.current += 1
      documentBaselineRef.current = latest
      articleIssueRef.current = null; setArticleIssue(null)
      currentBookRef.current = owner ?? null; setCurrentBook(owner ?? null)
      setActiveDocument(latest)
      storyRef.current = drafts.active(latest)?.content ?? String(latest.content ?? '')
      changedSinceSnapshotRef.current = false
      setStoryMarkdown(storyRef.current)
      setEditorRevision(value => value + 1)
      setSaveState('saved')
    } catch (error) { showToast(error instanceof Error ? error.message : 'The latest article could not be loaded.') }
  }

  async function retryArticleSave() {
    if (!articleId || articleId !== activeDocumentIdRef.current || articleRetryRef.current) return
    const result = flushDocument('manual', true)
    articleRetryRef.current = { id: articleId, result }
    try { await result } finally { articleRetryRef.current = null }
  }

  async function flushDocument(reason: SnapshotReason = 'autosave', snapshot = false): Promise<boolean> {
    const documentId = activeDocumentIdRef.current
    if (!storageReadyRef.current || !documentId || deletingEntityIdsRef.current.has(documentId)) return false
    if (articleIssueRef.current?.documentId === documentId) return false
    // A manual retry already drains newer edits and takes a snapshot. Navigation
    // and lifecycle saves must wait for its outcome, not enqueue another write.
    if (articleRetryRef.current?.id === documentId) return articleRetryRef.current.result
    const workspaceOwnerId = currentBookIdRef.current
    const draft = drafts.active(documentBaselineRef.current)
    // A playable draft has no editable content or manuscript snapshot.
    if (draft && draftFormat(draft) === 'visualNovel') return playerSave.current?.() ?? true
    const ownsEditor = () => currentBookIdRef.current === workspaceOwnerId && activeDocumentIdRef.current === documentId &&
      (!draft || (drafts.active(documentBaselineRef.current)?.id === draft.id &&
        drafts.active(documentBaselineRef.current)?.format !== 'visualNovel'))
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const article = documentBaselineRef.current?.type === 'codexEntry'
    if (ownsEditor()) setSaveState(state => article && saveNeedsRecovery(state) ? 'retrying' : 'saving')

    while (true) {
      if (deletingEntityIdsRef.current.has(documentId)) return false
      const contentSnapshot = storyRef.current
      const snapshotRequested = snapshot && changedSinceSnapshotRef.current
      let persisted: EditableEntity | undefined
      try {
        persisted = await documentSaveQueueRef.current.run(documentId, async () => {
          if (articleIssueRef.current?.documentId === documentId) throw Object.assign(new Error('Resolve the article save conflict before retrying.'), { code: articleIssueRef.current.kind === 'access' ? 'ARTICLE_ACCESS_LOST' : 'DOCUMENT_CONFLICT' })
          const current = await getEntity<EditableEntity>(documentId)
          if (!current) throw Object.assign(new Error(`Cannot save missing document ${documentId}`), { code: 'ARTICLE_ACCESS_LOST' })
          if (!ownsEditor()) return undefined
          const baseline = documentBaselineRef.current
          if (!baseline || baseline.id !== documentId || baseline.type !== current.type || baseline.bookId !== current.bookId ||
              baseline.worldId !== current.worldId || baseline.createdAt !== current.createdAt) {
            throw Object.assign(new Error('The document was replaced in another editor.'), { code: 'DOCUMENT_CONFLICT' })
          }
          if (draft && current.type === 'scene' && baseline.type === 'scene' &&
              (current.sceneDrafts || baseline.sceneDrafts)) {
            const saved = await saveSceneDraft(baseline, draft.id, contentSnapshot)
            if (ownsEditor()) documentBaselineRef.current = saved
            return saved
          }
          // Late debounce/lifecycle saves may still owe a snapshot of an already saved draft.
          // Keep that history without writing the old draft back over a newer revision.
          if (current.type !== 'codexEntry' && contentSnapshot === String(baseline.content ?? '')) {
            return String(current.content ?? '') === contentSnapshot ? current : baseline
          }
          // A prior write may have succeeded even if its snapshot failed. Do
          // not advance the revision twice, or skip the workspace access check.
          if (current.type === 'codexEntry' && workspaceOwnerId && !isCodexEntryArchived(current) &&
              current.updatedAt === baseline.updatedAt && current.content === baseline.content && current.content === contentSnapshot) {
            const owner = await getEntity<WorkspaceOwner>(workspaceOwnerId)
            if (!entityAvailableInWorkspace(current, owner)) {
              throw Object.assign(new Error('This article is no longer available.'), { code: 'ARTICLE_ACCESS_LOST' })
            }
            return current
          }
          // Compare against the editor's last accepted prose on every save. A
          // metadata-only change can be merged, but a second write after this
          // read must still fail the transaction's revision check.
          if (current.content !== baseline.content && current.content !== contentSnapshot) {
            throw Object.assign(new Error('The document changed in another editor.'), { code: 'DOCUMENT_CONFLICT' })
          }
          const expectedRow = current.type === 'codexEntry' ? baseline : current
          const expected = { bookId: expectedRow.bookId, updatedAt: expectedRow.updatedAt, content: String(expectedRow.content ?? ''), workspaceOwnerId: workspaceOwnerId ?? undefined }
          const saved = current.type === 'summary'
            ? await saveSummaryContent(current.id, contentSnapshot, (await buildSummarySource(current.sourceEntityId, workspaceOwnerId ?? undefined)).sourceRevision, current, undefined, workspaceOwnerId ?? undefined)
            : await saveDocumentContent(documentId, contentSnapshot, expected) as EditableEntity
          // Advance only on our successful commit, before a second queued save.
          if (ownsEditor()) documentBaselineRef.current = saved
          return saved
        })
      } catch (error) {
        const code = (error as { code?: string }).code
        if (ownsEditor() && (code === 'DOCUMENT_CONFLICT' || code === 'ARTICLE_ACCESS_LOST')) {
          reportArticleIssue(documentId, code === 'ARTICLE_ACCESS_LOST' ? 'access' : 'conflict')
        } else console.error('Failed to persist document', error)
        if (ownsEditor()) setSaveState('error')
        return false
      }

      if (!persisted) return true
      const savedDocument = persisted
      const editedAt = Date.now()
      if (savedDocument.type === 'note') setNotes((items) => items.map((item) => item.id === savedDocument.id ? savedDocument : item))
      if (savedDocument.type === 'codexEntry') setCodexEntries((items) => items.map((item) => item.id === savedDocument.id ? savedDocument : item))
      setCurrentBook((book) => book && book.id === savedDocument.bookId ? { ...book, updatedAt: editedAt } : book)
      setBookList((books) => books.map((book) => book.id === savedDocument.bookId ? { ...book, updatedAt: editedAt } : book))

      if (!ownsEditor()) return true
      if (storyRef.current !== contentSnapshot) {
        // A newer edit arrived while this immutable snapshot was saving. Autosave may
        // leave it for the newly scheduled debounce; navigation/snapshot saves must
        // continue until the exact current editor value is durable.
        if (!snapshot) return true
        continue
      }

      let nextSummaryStates: Record<string, SummaryState> | null = null
      try {
        if (savedDocument.bookId) nextSummaryStates = await getSummaryStateMap(savedDocument.bookId)
        // A scene snapshot can be restored into main. Alternate text lives
        // only in its own draft and must never enter that restore history.
        if (snapshotRequested && (!draft || draft.main)) {
          await documentSaveQueueRef.current.run(documentId, async () => {
            await createSnapshot(documentId, reason, contentSnapshot)
          })
        }
      } catch (error) {
        console.error('Failed to finalize document save', error)
        if (ownsEditor()) setSaveState('error')
        return false
      }

      if (!ownsEditor()) return true
      if (storyRef.current !== contentSnapshot) {
        if (!snapshot) return true
        continue
      }

      if (articleIssueRef.current?.documentId === documentId) return false
      if (snapshotRequested) {
        changedSinceSnapshotRef.current = false
        // Typing during Retry may have scheduled a debounce for the text we just saved.
        if (article && saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null }
      }
      if (article) setToast(current => current?.saveFailureId === documentId ? null : current)
      setActiveDocument(savedDocument)
      if (nextSummaryStates) setSummaryStates(nextSummaryStates)
      setSaveState('saved')
      return true
    }
  }

  useEffect(() => {
    if (!storageReadyRef.current || !changedSinceSnapshotRef.current) return
    saveTimerRef.current = setTimeout(() => { void flushDocument('autosave', false) }, 750)
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [storyMarkdown])

  useEffect(() => {
    const snapshotInterval = window.setInterval(() => {
      if (changedSinceSnapshotRef.current) void flushDocument('autosave', true)
    }, 3 * 60 * 1000)

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && changedSinceSnapshotRef.current) void flushDocument('lifecycle', true)
    }
    const handlePageHide = () => {
      if (changedSinceSnapshotRef.current) void flushDocument('lifecycle', true)
    }
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      window.clearInterval(snapshotInterval)
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('pagehide', handlePageHide)
    }
  }, [])

  function scheduleAutomaticSync() {
    const owner = currentBookRef.current
    if (autoSyncTimerRef.current) { window.clearTimeout(autoSyncTimerRef.current); autoSyncTimerRef.current = null }
    if (!owner || !loadSyncSettings().automaticUpload) return
    const isConnected = async () => owner.type === 'world'
      ? Boolean(await getWorldSyncState(owner.id))
      : Boolean(await getSyncLink(owner.id) && await getBookSyncState(owner.id))
    const reportError = (error: unknown) => showToast(error instanceof Error ? error.message : 'Automatic sync failed. Retry from workspace settings.')
    const timer = window.setTimeout(() => {
      void (async () => {
        const connected = await isConnected()
        if (autoSyncTimerRef.current !== timer) return
        autoSyncTimerRef.current = null
        if (!connected || currentBookIdRef.current !== owner.id || !loadSyncSettings().automaticUpload) return
        const result = await (owner.type === 'world' ? syncWorldNow(owner.id, prepareBookExport) : syncBookNow(owner.id, prepareBookExport))
        if (result.kind !== 'pulled' || currentBookIdRef.current !== owner.id) return
        // Keep the open Plan or illustration draft through a background pull.
        if (owner.type === 'world' || screenRef.current === 'plan' || mediaOrigin.current) return refreshWorldCodexWorkspace()
        return importedBook(owner.id)
      })().catch(error => {
        if (autoSyncTimerRef.current === timer) autoSyncTimerRef.current = null
        reportError(error)
      })
    }, 2 * 60 * 1000)
    autoSyncTimerRef.current = timer
    // Cancel local-only workspaces without letting an older lookup cancel a newer timer.
    void isConnected().then(connected => {
      if (autoSyncTimerRef.current === timer && (!connected || currentBookIdRef.current !== owner.id || !loadSyncSettings().automaticUpload)) {
        window.clearTimeout(timer); autoSyncTimerRef.current = null
      }
    }).catch(error => {
      if (autoSyncTimerRef.current !== timer) return
      window.clearTimeout(timer); autoSyncTimerRef.current = null
      reportError(error)
    })
  }

  function handleStoryChange(value: string, origin: EditOrigin = 'writer') {
    // CodeMirror callbacks can outlive their surface when switching siblings.
    const liveDraft = drafts.active(documentBaselineRef.current)
    if (activeDocumentIdRef.current !== activeDocument?.id || currentBookIdRef.current !== currentBook?.id ||
        selectedDraft?.id !== liveDraft?.id || liveDraft?.format === 'visualNovel') return
    if (articleIssueRef.current?.documentId === activeDocumentIdRef.current && articleIssueRef.current.kind === 'access') return
    if (activeDocument?.type === 'scene' && activeDocument.bookId === sessionBookId && uiSettings.showSessionWordCount !== false) {
      writingSession?.record(storyRef.current, value, origin, activeDocument.id)
    }
    editorContentRevisionRef.current += 1
    storyRef.current = value
    if (activeDocument?.type === 'scene' && !drafts.alternate) {
      setOutlineEntities((items) => items.map((item) => item.id === activeDocument.id ? { ...item, content: value } : item))
    }
    // Codex appends, like scene edits, are visible and undoable from the
    // first insertion. Stop and errors leave those edits in the document.
    changedSinceSnapshotRef.current = true
    setStoryMarkdown(value)
    if (storageReadyRef.current) {
      if (articleIssueRef.current) setSaveState('error')
      else setSaveState(state => articleId && saveNeedsRecovery(state) ? state : 'saving')
    }
    scheduleAutomaticSync()
  }

  type LoadedBookContent = {
    bookId: string
    structural: StructuralEntity[]
    notes: NoteEntity[]
    codexEntries: CodexEntryEntity[]
    codexDependencies: CodexDependencyEdge[]
    summaryStates: Record<string, SummaryState>
    sceneSummaries: SummaryEntity[]
  }

  async function readBookContent(bookId: string): Promise<LoadedBookContent> {
    const [entities, codexDependencySnapshot] = await Promise.all([
      listEntitiesByBook(bookId),
      listCodexDependencies(bookId),
    ])
    return {
      bookId,
      structural: entities.filter((entity): entity is StructuralEntity => ['act', 'chapter', 'scene'].includes(entity.type)),
      notes: entities.filter((entity): entity is NoteEntity => entity.type === 'note').sort((a, b) => b.updatedAt - a.updatedAt),
      codexEntries: entities.filter((entity): entity is CodexEntryEntity => entity.type === 'codexEntry').sort((a, b) => a.title.localeCompare(b.title)),
      codexDependencies: codexDependencySnapshot,
      summaryStates: summaryStatesForEntities(entities),
      sceneSummaries: entities.filter((entity): entity is SummaryEntity => entity.type === 'summary' && entity.sourceType === 'scene'),
    }
  }

  function applyBookContent(content: LoadedBookContent, openPlan = false) {
    setPlanContent(previous => openPlan || previous?.bookId === content.bookId ? content : null)
    setOutlineEntities(content.structural)
    setNotes(content.notes)
    setCodexEntries(content.codexEntries)
    setCodexDependencies(content.codexDependencies)
    setSummaryStates(content.summaryStates)
  }

  async function reloadBookContent(bookId: string) {
    const intent = bookRefreshIntentRef.current.begin()
    const documentId = activeDocumentIdRef.current
    const contentRevision = editorContentRevisionRef.current
    const editorContent = storyRef.current
    const [content, owner] = await Promise.all([
      readBookContent(bookId),
      screenRef.current === 'plan' ? getEntity<BookEntity>(bookId) : undefined,
    ])
    if (!bookRefreshIntentRef.current.isCurrent(intent) || !bookScopeMatches(bookId, currentBookIdRef.current)
      || activeDocumentIdRef.current !== documentId || editorContentRevisionRef.current !== contentRevision
      || storyRef.current !== editorContent) return null
    if (owner?.type === 'book') applyThreadCatalog(owner)
    applyBookContent(content)
    return content.structural
  }

  /** A save can finish before destination I/O does. Dirty is not a revision:
   * autosave can clear it, and edit→undo can restore the same text. Cancel the
   * transition on any newer edit/selection instead of replacing that draft. */
  function captureEditorTransition() {
    const documentId = activeDocumentIdRef.current
    const ownerId = currentBookIdRef.current
    const revision = editorContentRevisionRef.current
    return () => {
      if (activeDocumentIdRef.current === documentId && currentBookIdRef.current === ownerId && editorContentRevisionRef.current === revision) return true
      showToast('The editor changed while opening the destination. Your draft is retained; retry navigation.')
      return false
    }
  }

  async function saveBookSettings(): Promise<boolean> {
    const ownerId = currentBookIdRef.current
    try {
      // The Book panel owns a separate, debounced Overview edit. Draining
      // the queue alone misses an edit whose timer has not fired yet.
      await bookSettingsSave.current?.()
      if (ownerId) await bookMetadataSaveQueueRef.current.whenIdle(ownerId)
      return ownerId === currentBookIdRef.current
    } catch {
      if (ownerId === currentBookIdRef.current) showToast('Could not save Book settings. Retry before continuing.')
      return false
    }
  }

  async function saveBeforeNavigation(): Promise<boolean> {
    const ownerId = currentBookIdRef.current
    const documentId = activeDocumentIdRef.current
    const savePlayer = playerSave.current
    // Capture an in-flight cursor write before awaiting any other save.
    // The controller drops its pending promise as soon as the write settles.
    if (savePlayer) {
      try { if (!await savePlayer()) return false }
      catch { return false }
    }
    if (ownerId !== currentBookIdRef.current || !await saveBookSettings() ||
        documentId !== activeDocumentIdRef.current || playerSave.current !== savePlayer) return false
    return saveRequiredBeforeNavigation(Boolean(documentId && changedSinceSnapshotRef.current), () => flushDocument('navigation', true))
  }

  async function changeBookPanel(tab?: RightTab) {
    const ownerId = currentBookIdRef.current
    if (rightTab === 'book' && !tab && playable && screen === 'editor' && activeSceneId) {
      await loadScene(activeSceneId)
      return
    }
    if (rightTab === 'book' && (!await saveBookSettings() || ownerId !== currentBookIdRef.current)) return
    if (!tab) setRightOpen(false)
    else {
      setRightTab(tab)
      if (tab === 'chat') setChatPanel(screen === 'chat' ? 'settings' : 'list')
    }
  }

  async function saveSidebarContext(): Promise<boolean> {
    if (!leftOpen) return true
    if (await settingsPanelRef.current?.saveContext()) return true
    showToast('Context could not be saved. Retry saving in Settings before continuing.')
    return false
  }

  function leaveSidebar(destination: () => void) {
    if (leftOpen && settingsPanelRef.current) {
      settingsPanelRef.current.requestLeave(() => { setLeftOpen(false); destination() })
    } else destination()
  }

  async function loadDocument(target: string | StructuralEntity | ArticleVisit, closePanel = true, citation?: PassageCitation | DiscussionPassage,
    placeholder?: { scene: StructuralEntity; item: PlaceholderOccurrence }, draftId?: string,
    media?: 'storyboard' | IllustrationPassage): Promise<boolean> {
    const visit = typeof target !== 'string' && target.type === 'articleLink' ? target : undefined
    const planScene = typeof target !== 'string' && target.type !== 'articleLink' ? target : undefined
    const documentId = typeof target === 'string' ? target : target.type !== 'articleLink' ? target.id
      : target.returning ? target.route.source.id : target.route.target.id
    const expectedBookId = currentBookIdRef.current
    // A timeline event identifies a particular scene, even if its ID is reused.
    const matchesScene = (row?: ArcEntity) => row?.type === 'scene' && row.bookId === expectedBookId
      && row.worldId === undefined && !row.hiddenInBook && row.createdAt === planScene?.createdAt
    if (!expectedBookId) {
      showToast('Open a book before opening a document.')
      return false
    }
    if (citation && (currentBookRef.current?.type !== 'book' || citation.bookId !== expectedBookId || citation.sceneId !== documentId)) {
      showToast('That passage belongs to a different workspace.', 'warning', 'Passage unavailable', activeChatId)
      return false
    }
    if (placeholder && (placeholder.scene.bookId !== expectedBookId || placeholder.scene.id !== documentId)) return false
    const illustration = media === 'storyboard' ? undefined : media
    if (media && (currentBookRef.current?.type !== 'book' || !draftId ||
      (illustration && (illustration.bookId !== expectedBookId || illustration.sceneId !== documentId || illustration.draftId !== draftId)))) return false
    const intent = documentLoadIntentRef.current.begin()
    const isCurrent = () => documentLoadIntentRef.current.isCurrent(intent) && bookScopeMatches(expectedBookId, currentBookIdRef.current)
      && (!visit || (visit.request === referenceRequest.current && screenRef.current === 'editor'
        && activeDocumentIdRef.current === (visit.returning ? visit.route.target.id : visit.route.source.id) && visit.route.owner.id === expectedBookId))
      && (!planScene || (screenRef.current === screen && planScene.bookId === expectedBookId))
      && (!citation || (screenRef.current === 'chat' && activeChatIdRef.current === activeChatId))
      && (!media || screenRef.current === 'images')
    if (!await saveSidebarContext() || !isCurrent()) return false
    // Even the active scene may have changed or disappeared while Plan was open.
    const sameDraft = !draftId || draftId === drafts.active(documentBaselineRef.current)?.id
    if (drafts.active(documentBaselineRef.current)?.format !== 'visualNovel' && !planScene && !citation && !media && sameDraft && !(placeholder && drafts.alternate)
      && documentId === activeDocumentIdRef.current && entityAvailableInWorkspace(activeDocument ?? undefined, currentBookRef.current ?? undefined)) {
      if (!await saveBookSettings() || !isCurrent()) return false
      if (placeholder) {
        const passage = placeholderPassage(storyRef.current, placeholder.item)
        if (!passage || placeholder.scene.content !== storyRef.current) {
          showToast('This placeholder moved. Choose it again in Outline.')
          return false
        }
        if (screenRef.current !== 'editor') pendingPassage.current = { ...passage, bookId: expectedBookId, sceneId: documentId }
        else if (!editorRef.current?.revealPassage(passage.from, passage.to, passage.quote)) {
          showToast('Could not select the placeholder in this scene.')
          return false
        }
      }
      setScreen('editor')
      if (closePanel) setRightOpen(false)
      return true
    }
    if (!canUnmountEditor(Boolean(generationAbortRef.current || generationPreflightRef.current))) {
      showToast('Stop generation before switching documents.')
      return false
    }

    bookRefreshIntentRef.current.invalidate()
    const canLeaveEditor = captureEditorTransition()
    if (!await saveBeforeNavigation()) {
      if (isCurrent()) {
        // Reaching Preview may have scrolled away from the line being edited.
        if (visit && !articleIssueRef.current) editorRef.current?.focus()
        showNavigationFailure('Could not save the current document. Fix the save problem before switching documents.')
      }
      return false
    }
    if (!isCurrent()) return false

    const document = visit
      ? await visitArticleLink(visit, () => isCurrent() && canLeaveEditor())
      : await getEntity<ArcEntity>(documentId)
    if (!isCurrent()) return false
    if (visit && !document) {
      showToast('Unavailable article')
      if (visit.returning) setArticleBack(undefined)
      await reloadBookContent(expectedBookId)
      return false
    }
    if (media && (document?.type !== 'scene' || document.bookId !== expectedBookId || document.worldId || document.hiddenInBook ||
      (illustration && document.createdAt !== illustration.createdAt) ||
      !readDrafts(document as StructuralEntity)?.some(row => row.id === draftId && draftFormat(row) === 'manuscript'))) {
      // Do not let a deleted source fall through to the first scene, main
      // draft or an identically worded passage elsewhere in the manuscript.
      if (illustration && canLeaveEditor() && (!activeDocumentIdRef.current ||
        (activeDocumentIdRef.current === documentId && !hasUnsavedDocument(documentId)))) {
        if (activeDocumentIdRef.current) clearDeletedDocument()
        setScreen('editor')
      }
      showToast('This scene or manuscript draft is no longer available. Choose a scene in Outline.', 'warning', 'Passage unavailable')
      return false
    }
    if (planScene && !matchesScene(document)) return false
    if ((citation || placeholder) && (document?.type !== 'scene' || document.bookId !== expectedBookId || document.hiddenInBook)) {
      showToast('The cited scene is no longer available in this book.', 'warning', 'Passage unavailable', activeChatId)
      return false
    }
    if (!document || !['scene', 'note', 'codexEntry', 'summary'].includes(document.type)) {
      showToast('That document is no longer available.')
      return false
    }
    const editableDocument = document as EditableEntity
    if (!entityAvailableInWorkspace(editableDocument, currentBookRef.current ?? undefined)) {
      showToast('That document belongs to another book and cannot be opened here.')
      return false
    }
    const reopeningScene = planScene && documentId === activeDocumentIdRef.current && planScene.createdAt === activeDocument?.createdAt
    const requested = editableDocument.type !== 'scene' ? undefined
      : draftId ? sceneDrafts(editableDocument).find(item => item.id === draftId)
      : reopeningScene ? drafts.active(editableDocument) : sceneDrafts(editableDocument)[0]
    const prior = lastDraft.current
    if (draftId && prior?.sceneId === documentId && prior.draftId === draftId && prior.bookId === expectedBookId &&
        editableDocument.type === 'scene' && !matchingDraft(editableDocument, prior)) {
      showToast('This draft changed. Reopen it from Outline.')
      return false
    }
    if (draftId && !requested) { showToast('This draft no longer exists.'); return false }
    const openingPlayer = requested && draftFormat(requested) === 'visualNovel'
    if (openingPlayer && (citation || placeholder)) {
      showToast('This passage needs a manuscript draft.')
      return false
    }
    // Read the saved Overview only after the Book panel has flushed. An
    // authoring trip can return to the same scene ID and a different draft.
    const owner = openingPlayer ? await getEntity<BookEntity>(expectedBookId) : undefined
    if (!isCurrent()) return false
    if (openingPlayer && (owner?.type !== 'book' || owner.id !== expectedBookId ||
        owner.createdAt !== currentBookRef.current?.createdAt)) {
      showToast('Reopen the original Book to play this draft.')
      return false
    }
    const content = requested?.content ?? String(editableDocument.content ?? '')
    // User quotations always return to their scene, including edited passages.
    const passage = illustration ?? (citation
      ? 'quote' in citation ? locateCitedPassage(content, citation) : citation
      : placeholder ? placeholderPassage(content, placeholder.item) : undefined)
    if (placeholder && (!passage || placeholder.scene.content !== content)) {
      showToast('This placeholder moved. Refresh the Outline and choose it again.')
      return false
    }
    if (passage === 'missing' || passage === 'ambiguous') {
      showToast(passage === 'ambiguous' ? 'The quotation now appears more than once in this scene.' : 'The quotation is no longer present in this scene.', 'warning', 'Passage changed', activeChatId)
      return false
    }

    if (editableDocument.type === 'scene') {
      await rememberLastOpenedScene(expectedBookId, editableDocument.id)
      if (!isCurrent()) return false
      if (citation || placeholder || planScene || draftId || openingPlayer) {
        // Another tab can replace or delete the scene during the navigation preference write.
        const latest = await getEntity<StructuralEntity>(documentId)
        if (!isCurrent()) return false
        if (planScene) {
          if (!matchesScene(latest)) return false
          const draft = drafts.active(latest)
          if (requested && (!draft || draft.id !== requested.id || draft.content !== requested.content)) return false
        }
        // Alternate edits do not advance the main scene's timestamp.
        const latestDraft = requested && latest?.type === 'scene' ? sceneDrafts(latest).find(item => item.id === requested.id) : undefined
        if (latest?.type !== 'scene' || latest.bookId !== expectedBookId || latest.hiddenInBook || latest.worldId !== editableDocument.worldId
          || latest.createdAt !== editableDocument.createdAt || (requested && (!latestDraft || latestDraft.content !== content
            || draftFormat(latestDraft) !== draftFormat(requested) || latestDraft.main !== requested.main))
          || latest.updatedAt !== editableDocument.updatedAt || latest.content !== editableDocument.content) {
          if (planScene) return false
          if (!citation && !placeholder) {
            showToast('The scene or draft changed while opening. Choose it again.')
            return false
          }
          showToast('The cited scene changed while opening. Open the passage again to check its current text.', 'warning', 'Passage changed', activeChatId)
          return false
        }
      }
    }

    if (!visit && editableDocument.type === 'codexEntry') {
      try { await saveOwnerWorkspaceState(expectedBookId, { lastOpenedCodexEntryId: editableDocument.id }) }
      catch { showToast('Article navigation could not be saved. Retry before switching articles.'); return false }
      if (!isCurrent()) return false
    }
    if (!canLeaveEditor()) return false
    if (owner) { currentBookRef.current = owner; setCurrentBook(owner) }
    if (editableDocument.type === 'codexEntry') setCurrentArticleId(editableDocument.id)
    setArticleBack(visit && !visit.returning ? visit : undefined)
    if (visit?.returning) restoreArticle.current = visit
    // Opening from the toast can supersede the background refresh of the Notes list.
    if (editableDocument.type === 'note' && editableDocument.sourceChat) {
      setNotes(items => items.some(item => item.id === editableDocument.id) ? items : [editableDocument, ...items])
    }
    if (activeDocumentIdRef.current === editableDocument.id && drafts.active(documentBaselineRef.current)?.id !== requested?.id) {
      editorContentRevisionRef.current++
      setEditorRevision(value => value + 1)
      setLastGeneratedPassage('')
      setSelectedProse(null)
    }
    drafts.bind(editableDocument, requested?.id)
    activeDocumentIdRef.current = editableDocument.id
    documentBaselineRef.current = editableDocument
    articleIssueRef.current = null; setArticleIssue(null)
    setActiveDocument(editableDocument)
    if (editableDocument.type === 'scene') {
      activeSceneIdRef.current = editableDocument.id
      setActiveSceneId(editableDocument.id)
      scenePovRef.current = typeof editableDocument.pov === 'string' ? editableDocument.pov : ''
    }
    if (media === 'storyboard') storyboardJump.current = documentId
    if (passage) pendingPassage.current = { ...passage, bookId: expectedBookId, sceneId: documentId }
    storyRef.current = content
    changedSinceSnapshotRef.current = false
    latestGenerationRequestRef.current = null
    setStoryMarkdown(content)
    setSaveState('saved')
    setScreen('editor')
    if (closePanel) setRightOpen(false)
    return true
  }

  async function loadScene(sceneId: string, closePanel = true) {
    const location = lastDraft.current
    const draftId = location?.bookId === currentBookIdRef.current && location?.sceneId === sceneId
      ? location.draftId : undefined
    try { await loadDocument(sceneId, closePanel, undefined, undefined, draftId) }
    catch (error) { showToast(error instanceof Error ? error.message : 'Could not open this scene.') }
  }

  async function openPassage(citation: PassageCitation | DiscussionPassage) {
    try {
      await loadDocument(citation.sceneId, true, citation, undefined, 'text' in citation ? citation.draftId : undefined)
    } catch {
      if (currentBookIdRef.current === citation.bookId && screenRef.current === 'chat' && activeChatIdRef.current === activeChatId) {
        showToast('The cited scene could not be loaded. Try opening the passage again.', 'error', 'Passage unavailable', activeChatId)
      }
    }
  }

  async function openArticle(articleId: string) {
    const ownerId = currentBookIdRef.current
    try {
      const article = await getEntity<CodexEntryEntity>(articleId)
      if (currentBookIdRef.current !== ownerId) return
      if (article?.type !== 'codexEntry' || !entityAvailableInWorkspace(article, currentBookRef.current ?? undefined)) {
        showToast('That article is unavailable in this workspace.'); return
      }
      await loadDocument(articleId)
    } catch (error) { showToast(error instanceof Error ? error.message : 'The article could not be opened.') }
  }

  async function openWorld(worldId: string, settingsChecked = false) {
    if (leftOpen && !settingsChecked) { leaveSidebar(() => { void openWorld(worldId, true) }); return }
    const canLeaveEditor = captureEditorTransition()
    const intent = bookOpenIntentRef.current.begin()
    bookRefreshIntentRef.current.invalidate()
    if (generationAbortRef.current || generationPreflightRef.current) { showToast('Stop generation before switching workspaces.'); return }
    if (!await saveBeforeNavigation()) { showNavigationFailure('Could not save the current document. Retry before switching workspaces.'); return }
    if (!bookOpenIntentRef.current.isCurrent(intent)) return
    documentLoadIntentRef.current.invalidate()
    bookRefreshIntentRef.current.invalidate()
    const [world, content] = await Promise.all([getEntity<WorkspaceOwner>(worldId), readBookContent(worldId)])
    if (!bookOpenIntentRef.current.isCurrent(intent)) return
    if (world?.type !== 'world') { showToast('That World is no longer available.'); return }
    const navigation = await getOwnerWorkspaceState(worldId)
    if (!bookOpenIntentRef.current.isCurrent(intent) || !canLeaveEditor()) return
    const article = content.codexEntries.find(entry => entry.id === navigation.lastOpenedCodexEntryId) ?? content.codexEntries.find(entry => !isCodexEntryArchived(entry))
    setCurrentArticleId(article?.id ?? null)
    currentBookIdRef.current = world.id
    currentBookRef.current = world
    setCurrentBook(world)
    applyBookContent(content)
    activeDocumentIdRef.current = article?.id ?? null
    documentBaselineRef.current = article ?? null
    articleIssueRef.current = null; setArticleIssue(null)
    setActiveDocument(article ?? null)
    activeSceneIdRef.current = null
    setActiveSceneId(null)
    scenePovRef.current = ''
    setActiveChatId('')
    storyRef.current = article?.content ?? ''
    setStoryMarkdown(storyRef.current)
    changedSinceSnapshotRef.current = false
    latestGenerationRequestRef.current = null
    setSaveState('saved')
    setRightTab('codex')
    // With only archived articles, the dashboard already offers View archive.
    setRightOpen(!article && content.codexEntries.length > 0)
    setScreen('editor')
  }

  async function openBook(bookId: string, preferredSceneId?: string, options: { settingsChecked?: boolean; focusScene?: boolean; timelineEvent?: CharacterEvent } = {}) {
    if (leftOpen && !options.settingsChecked) { leaveSidebar(() => { void openBook(bookId, preferredSceneId, { ...options, settingsChecked: true }) }); return }
    const canLeaveEditor = captureEditorTransition()
    if (!canUnmountEditor(Boolean(generationAbortRef.current || generationPreflightRef.current))) {
      showToast('Stop generation before switching books.')
      return
    }

    const intent = bookOpenIntentRef.current.begin()
    documentLoadIntentRef.current.invalidate()
    bookRefreshIntentRef.current.invalidate()

    if (!await saveBeforeNavigation()) {
      if (bookOpenIntentRef.current.isCurrent(intent)) showNavigationFailure('Could not save the current document. Fix the save problem before switching books.')
      return
    }
    if (!bookOpenIntentRef.current.isCurrent(intent)) return

    await ensureBookAiSettings(bookId, loadAiSettings())
    if (!bookOpenIntentRef.current.isCurrent(intent)) return
    for (const world of await listWorlds()) await resolvePendingWorldBookReferences(world.id)
    if (!bookOpenIntentRef.current.isCurrent(intent)) return
    const [book, content] = await Promise.all([
      getEntity<BookEntity>(bookId),
      readBookContent(bookId),
    ])
    if (!bookOpenIntentRef.current.isCurrent(intent)) return
    if (!book || book.type !== 'book') {
      showToast('That book is no longer available.')
      return
    }

    const location = options.timelineEvent ? undefined : storedDraftLocation(book.id)
      ?? (lastDraft.current?.bookId === book.id && lastDraft.current.format === 'visualNovel' ? lastDraft.current : undefined)
    const savedScene = location && content.structural.find(entity => matchingDraft(entity, location))
    const scene = content.structural.find(entity => entity.id === preferredSceneId && entity.type === 'scene' && !entity.hiddenInBook)
      ?? (!preferredSceneId ? savedScene : undefined)
      ?? orderedBookOutline(book.id, content.structural).filter(entity => entity.type === 'scene').at(-1)
      // Preserve access to older books whose scenes have no chapter.
      ?? content.structural.filter(entity => entity.type === 'scene' && !entity.hiddenInBook).sort(compareOutlineSiblings).at(-1)
    // A timeline target must never fall back to another scene or a reused ID.
    if (options.timelineEvent && !matchesTimelineScene(scene, options.timelineEvent)) return false
    const restored = scene && matchingDraft(scene, location)
    if (scene) {
      await rememberLastOpenedScene(book.id, scene.id)
      if (options.timelineEvent) {
        const latest = await getEntity<StructuralEntity>(scene.id)
        if (!matchesTimelineScene(latest, options.timelineEvent) || latest?.updatedAt !== scene.updatedAt || latest.content !== scene.content) return false
      }
      if (restored || isPlayableMain(scene)) {
        const requested = restored ?? sceneDrafts(scene)[0]
        const latest = await getEntity<StructuralEntity>(scene.id)
        if (!bookOpenIntentRef.current.isCurrent(intent)) return
        const draft = latest && matchingDraft(latest, {
          ...sceneDraftKey(scene, requested.id), createdAt: scene.createdAt, format: draftFormat(requested),
        })
        if (!draft || draft.main !== requested.main || draft.content !== requested.content || latest?.updatedAt !== scene.updatedAt) {
          showToast('The scene changed while opening. Reopen the Book to choose a draft.')
          return false
        }
      }
      if (!bookOpenIntentRef.current.isCurrent(intent)) return
    }

    if (!canLeaveEditor()) return
    currentBookIdRef.current = book.id
    currentBookRef.current = book
    setCurrentArticleId(null)
    setActiveChatId('')
    setCurrentBook(book)
    applyBookContent(content)
    setExpandedIds(new Set(content.structural.filter((entity) => entity.type !== 'scene').map((entity) => entity.id)))
    drafts.bind(scene, restored?.id)
    activeDocumentIdRef.current = scene?.id ?? null
    documentBaselineRef.current = scene ?? null
    articleIssueRef.current = null; setArticleIssue(null)
    setActiveDocument(scene ?? null)
    activeSceneIdRef.current = scene?.id ?? null
    setActiveSceneId(scene?.id ?? null)
    scenePovRef.current = scene && typeof scene.pov === 'string' ? scene.pov : ''
    const sceneContent = drafts.active(scene)?.content ?? ''
    storyRef.current = sceneContent
    setStoryMarkdown(sceneContent)
    resumeFocusScene.current = options.focusScene && drafts.active(scene)?.format !== 'visualNovel' ? scene?.id : undefined
    changedSinceSnapshotRef.current = false
    latestGenerationRequestRef.current = null
    setSaveState('saved')
    setScreen('editor')
    setRightOpen(false)
    return true
  }

  async function importedBook(bookId: string) {
    // Cloud replacement keeps draft IDs. Reload the saved cursor and forget
    // this device’s image approval even if the same scene stays open.
    if (currentBookIdRef.current === bookId && playerSave.current) setPlayerImportRevision(value => value + 1)
    // Archives may arrive in either order. Reconcile only references whose Book
    // now exists; the archive service retains missing/conflicting links.
    for (const world of await listWorlds()) await resolvePendingWorldBookReferences(world.id)
    setBookList(await listBooks())
    setSeriesList(await listSeries())
    await openBook(bookId)
  }

  async function prepareBookExport() {
    const documentId = activeDocumentIdRef.current
    if (playerSave.current && !await saveBeforeNavigation()) throw new Error('Save the current playthrough before exporting or syncing.')
    if (documentId) await documentSaveQueueRef.current.whenIdle(documentId)
    if (generationAbortRef.current || generationPreflightRef.current) throw new Error('Stop generation before exporting or syncing.')
    if (!documentId) return
    if (activeDocumentIdRef.current !== documentId) throw new Error('The open document changed. Retry the export.')
    if (articleIssueRef.current?.documentId === documentId) throw new Error('Resolve the current document conflict before exporting.')
    const baseline = documentBaselineRef.current
    // An autosave may already have committed the draft while a periodic snapshot is still due.
    if (baseline?.id === documentId && storyRef.current === (drafts.active(baseline)?.content ?? String(baseline.content ?? ''))) return
    if (!await flushDocument('manual', true)) throw new Error('The current document could not be saved. Resolve the save issue before exporting.')
  }

  async function deleteWithSaveBarrier(rootId: string) {
    const ids = await collectEntityTreeIds(rootId)
    if (activeDocumentIdRef.current && ids.includes(activeDocumentIdRef.current) && playerSave.current &&
        !await saveBeforeNavigation()) throw new Error('Save the current playthrough before deleting this item.')
    if (activeDocumentIdRef.current && ids.includes(activeDocumentIdRef.current) && saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const removedIds = await runDeletionSaveBarrier(
      ids,
      deletingEntityIdsRef.current,
      (id) => documentSaveQueueRef.current.whenIdle(id),
      () => deleteEntityTree(rootId),
    )
    forgetDeleted(removedIds)
    return removedIds
  }

  async function makeBook() {
    if (creatingBook || libraryState !== 'ready') return
    setCreatingBook(true)
    try {
      const created = await createBook(loadAiSettings())
      setBookList(await listBooks())
      await openBook(created.book.id, created.scene.id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not create the book.')
    } finally {
      setCreatingBook(false)
    }
  }

  async function editBookTitle(book: BookEntity) {
    const title = window.prompt('Book title', book.title)
    if (title === null || !title.trim()) return
    const updated = await renameEntity(book.id, title) as BookEntity
    setBookList(await listBooks())
    if (currentBook?.id === book.id) {
      setCurrentBook(updated)
    }
  }

  async function removeBook(book: BookEntity) {
    if (!window.confirm(`Delete “${book.title}” and all of its chapters and scenes? This cannot be undone.`)) return
    await deleteWithSaveBarrier(book.id)
    const books = await listBooks()
    setBookList(books)
    if (currentBook?.id === book.id) {
      bookOpenIntentRef.current.invalidate()
      documentLoadIntentRef.current.invalidate()
      bookRefreshIntentRef.current.invalidate()
      currentBookIdRef.current = null
      currentBookRef.current = null
      setCurrentBook(null)
      setOutlineEntities([])
      setNotes([])
      setCodexEntries([])
      setCodexDependencies([])
      setSummaryStates({})
      activeDocumentIdRef.current = null
      setActiveDocument(null)
      activeSceneIdRef.current = null
      setActiveSceneId(null)
    }
  }

  useEffect(() => {
    let active = true
    const refresh = () => {
      const bookId = currentBookIdRef.current, documentId = activeDocumentIdRef.current
      if (!bookId || generationActive) return
      if (!active || currentBookIdRef.current !== bookId || activeDocumentIdRef.current !== documentId) return
      void refreshWorldCodexWorkspace().catch(() => showToast('Shared lore could not be refreshed.'))
    }
    window.addEventListener('arc-worlds-changed', refresh); window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('arc-worlds-changed', refresh); window.removeEventListener('focus', refresh) }
  }, [currentBook?.id, activeDocument?.id, activeDocument?.worldId, generationActive])

  useEffect(() => {
    let active = true
    const refreshType = () => {
      const id = activeDocumentIdRef.current, bookId = currentBookIdRef.current
      if (!id || !bookId) return
      void getEntity<EditableEntity>(id).then(entry => {
        if (!active || !entry || !entityAvailableInWorkspace(entry, currentBookRef.current ?? undefined) || activeDocumentIdRef.current !== id) return
        if (entry.type === 'codexEntry') { acceptArticleMetadata(entry); setActiveDocument(current => current?.id === id ? { ...current, typeId: entry.typeId, category: entry.category, updatedAt: entry.updatedAt, sourceRevision: entry.sourceRevision } : current) }
        if (entry.type === 'note') setActiveDocument(current => current?.id === id ? { ...current, compatibleLoreTypeIds: entry.compatibleLoreTypeIds, useAsCodexTemplate: entry.useAsCodexTemplate, useAsChatSkill: entry.useAsChatSkill } : current)
      }).catch(() => showToast('The lore type label could not be refreshed.'))
    }
    window.addEventListener('arc-lore-types-changed', refreshType)
    return () => { active = false; window.removeEventListener('arc-lore-types-changed', refreshType) }
  }, [currentBook?.id, activeDocument?.id])

  async function beforeWorldCodexChange() {
    if (generationAbortRef.current || generationPreflightRef.current) throw new Error('Stop generation before changing shared lore.')
    if (!await saveBeforeNavigation()) throw new Error('Save the current document before changing shared lore.')
  }

  async function beforeBookWorldChange() {
    if (worldNameSave.current && !await worldNameSave.current()) throw new Error('Save the World name before changing the link.')
    await beforeWorldCodexChange()
    if (!currentBook || currentBook.id !== currentBookIdRef.current || currentBook.type !== currentBookRef.current?.type) {
      throw new Error('The workspace changed. Review the link again.')
    }
  }

  async function refreshWorldCodexWorkspace() {
    const bookId = currentBookIdRef.current
    if (!bookId) return
    const documentId = activeDocumentIdRef.current
    const intent = bookRefreshIntentRef.current.begin()
    const contentRevision = editorContentRevisionRef.current
    const editorContent = storyRef.current
    const dirtyAtStart = changedSinceSnapshotRef.current
    const isCurrent = () => bookRefreshIntentRef.current.isCurrent(intent)
      && currentBookIdRef.current === bookId && activeDocumentIdRef.current === documentId
      && editorContentRevisionRef.current === contentRevision && storyRef.current === editorContent
    const [book, refreshed, books] = await Promise.all([
      getEntity<WorkspaceOwner>(bookId),
      documentId ? getEntity<EditableEntity>(documentId) : Promise.resolve(undefined),
      listBooks(),
    ])
    if (!isCurrent()) return
    setBookList(books)
    if (!book || !['book', 'world'].includes(book.type)) {
      if (documentId && hasUnsavedDocument(documentId)) { reportArticleIssue(documentId, 'access'); return }
      bookOpenIntentRef.current.invalidate(); documentLoadIntentRef.current.invalidate(); bookRefreshIntentRef.current.invalidate()
      currentBookIdRef.current = null; currentBookRef.current = null; activeDocumentIdRef.current = null; activeSceneIdRef.current = null
      setCurrentBook(null); setActiveDocument(null); setActiveSceneId(null); setCurrentArticleId(null); setActiveChatId('')
      setOutlineEntities([]); setNotes([]); setCodexEntries([]); setCodexDependencies([]); setSummaryStates({})
      storyRef.current = ''; changedSinceSnapshotRef.current = false; setStoryMarkdown(''); setRightOpen(false); setScreen('home')
      showToast('This workspace is no longer available.', 'warning')
      return
    }
    currentBookRef.current = book
    setCurrentBook(current => JSON.stringify(current) === JSON.stringify(book) ? current : book)
    if (book.type === 'book') setBookList(books => books.map(item => item.id === bookId ? book : item))
    const content = await readBookContent(bookId)
    if (!isCurrent()) return
    applyBookContent(content)
    if (documentId && mediaOrigin.current?.sceneId === documentId) return
    // Check availability even while dirty. Never silently discard that draft or
    // keep saving it through a Book that no longer has access to canonical lore.
    if (documentId && !entityAvailableInWorkspace(refreshed, book)) {
      if (hasUnsavedDocument(documentId)) {
        reportArticleIssue(documentId, 'access')
        return
      }
      if (documentBaselineRef.current?.type === 'codexEntry') {
        if (book.type === 'book' && documentBaselineRef.current.worldId) {
          showToast('This Book no longer has access to the shared article.', 'warning', 'Article closed')
        }
        setActiveDocument(null); activeDocumentIdRef.current = null; documentBaselineRef.current = null
        setStoryMarkdown(''); storyRef.current = ''; changedSinceSnapshotRef.current = false
        if (documentId === currentArticleId) setCurrentArticleId(null)
        if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null }
        setEditorRevision(value => value + 1); setSaveState('saved')
        return
      }
    }
    if (articleIssueRef.current?.documentId === documentId) return
    if (dirtyAtStart || generationAbortRef.current || changedSinceSnapshotRef.current) return
    if (currentArticleId) {
      const article = await getEntity<CodexEntryEntity>(currentArticleId)
      if (!isCurrent() || generationAbortRef.current || changedSinceSnapshotRef.current) return
      if (!article || article.type !== 'codexEntry' || !entityAvailableInWorkspace(article, book)) setCurrentArticleId(null)
    }
    if (!documentId) return
    if (!entityAvailableInWorkspace(refreshed, book)) {
      setActiveDocument(null); activeDocumentIdRef.current = null; setStoryMarkdown(''); storyRef.current = ''
      if (documentId === currentArticleId) setCurrentArticleId(null)
      setEditorRevision(value => value + 1); setSaveState('saved')
      return
    }
    if (refreshed) {
      documentBaselineRef.current = refreshed
      setActiveDocument(current => {
        if (current?.id !== documentId) return current
        if (JSON.stringify(current) === JSON.stringify(refreshed)) return current
        return refreshed
      })
      const refreshedText = drafts.active(refreshed)?.content ?? refreshed.content ?? ''
      if (storyRef.current !== refreshedText) {
        storyRef.current = refreshedText
        setStoryMarkdown(storyRef.current)
        setEditorRevision(value => value + 1)
      }
    }
  }

  async function goHome(settingsChecked = false) {
    if (leftOpen && !settingsChecked) { leaveSidebar(() => { void goHome(true) }); return }
    if (generationAbortRef.current || generationPreflightRef.current) { showToast('Stop generation before leaving the workspace.'); return }
    if (!await saveBeforeNavigation()) { showNavigationFailure('Could not save. Retry before leaving the workspace.'); return }
    bookRefreshIntentRef.current.invalidate()
    setLibraryTab(currentBook?.type === 'world' ? 'worlds' : 'books')
    setLeftOpen(false); setRightOpen(false); setScreen('home')
  }

  async function openWorldBuilding(worldId?: string, settingsChecked = false) {
    if (leftOpen && !settingsChecked) { leaveSidebar(() => { void openWorldBuilding(worldId, true) }); return }
    if (generationAbortRef.current || generationPreflightRef.current) { showToast('Stop generation before opening World Building.'); return }
    if (!await saveBeforeNavigation()) {
      showNavigationFailure('Save the current document before opening World Building.')
      return
    }
    if (worldId) {
      try { await openWorld(worldId, settingsChecked) }
      catch (error) { showToast(error instanceof Error ? error.message : 'The World could not be opened. Retry without clearing your data.') }
      return
    }
    setLibraryTab('worlds')
    setRightOpen(false)
    setScreen('home')
  }

  async function saveBookMetadata(metadata: BookMetadata, seriesLorePolicy: 'keep' | 'remove' = 'keep') {
    const sourceBookId = currentBookIdRef.current
    if (!sourceBookId || currentBook?.id !== sourceBookId) throw new Error('The active Book changed.')
    const updated = await bookMetadataSaveQueueRef.current.run(sourceBookId, () => updateBookMetadata(sourceBookId, metadata, seriesLorePolicy))
    setBookList((books) => books.map((book) => book.id === updated.id ? updated : book))
    if (bookScopeMatches(sourceBookId, currentBookIdRef.current)) { setCurrentBook(updated); currentBookRef.current = updated; await reloadBookContent(sourceBookId) }
  }

  async function addSeries(title: string) {
    const created = await createSeriesEntity(title)
    setSeriesList(await listSeries())
    return created
  }

  async function renameSeries(id: string, title: string) {
    const updated = await renameSeriesEntity(id, title)
    setSeriesList(await listSeries())
    return updated
  }

  function resetDeletedEditor() {
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null }
    if (autoSyncTimerRef.current) { clearTimeout(autoSyncTimerRef.current); autoSyncTimerRef.current = null }
    editorContentRevisionRef.current += 1
    activeDocumentIdRef.current = null
    documentBaselineRef.current = null
    articleIssueRef.current = null; setArticleIssue(null)
    changedSinceSnapshotRef.current = false
    latestGenerationRequestRef.current = null
    storyRef.current = ''; setStoryMarkdown('')
    scenePovRef.current = ''
    activeSceneIdRef.current = null; setActiveSceneId(null)
    setActiveDocument(null)
    setCurrentArticleId(null); setActiveChatId('')
    setNotes([]); setCodexEntries([]); setCodexDependencies([]); setSummaryStates({})
    setSaveState('saved')
  }

  async function removeCurrentBookFromSettings(settingsChecked = false) {
    if (leftOpen && !settingsChecked) { leaveSidebar(() => { void removeCurrentBookFromSettings(true) }); return }
    if (!currentBook) return
    const deletedBookId = currentBook.id
    await deleteWithSaveBarrier(deletedBookId)
    const books = await listBooks()
    setBookList(books)
    if (currentBookIdRef.current !== deletedBookId) return
    resetDeletedEditor()
    bookOpenIntentRef.current.invalidate()
    documentLoadIntentRef.current.invalidate()
    bookRefreshIntentRef.current.invalidate()
    currentBookIdRef.current = null
    currentBookRef.current = null
    setCurrentBook(null)
    setOutlineEntities([])
    activeSceneIdRef.current = null
    setActiveSceneId(null)
    setRightOpen(false)
    setScreen('home')
  }

  async function addOutlineEntity(type: StructuralEntityType, parentId: string, format: DraftFormat = 'manuscript') {
    if (!currentBook) return
    try {
      const stillHere = captureEditorTransition()
      if (type === 'scene') {
        if (generationAbortRef.current || generationPreflightRef.current) {
          showToast('Stop generation before adding a scene.')
          return
        }
        if (!await saveSidebarContext() || !await saveBeforeNavigation() || !stillHere()) {
          showToast('Save the current document before adding a scene.')
          return
        }
      }
      const entity = await createStructuralEntity(type, currentBook.id, parentId, undefined, type === 'scene' ? format : undefined)
      if (currentBookIdRef.current !== currentBook.id) return
      setExpandedIds((current) => new Set(current).add(parentId))
      const refreshed = await reloadBookContent(currentBook.id)
      if (!refreshed) return
      if (entity.type === 'scene' && stillHere()) await loadScene(entity.id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : `Could not create ${type}.`)
    }
  }

  async function openBookPlan(settingsChecked = false) {
    if (leftOpen && !settingsChecked) { leaveSidebar(() => { void openBookPlan(true) }); return }
    if (currentBook?.type !== 'book' || screen !== 'editor') return
    const editorIsReady = () => {
      if (generationAbortRef.current || generationPreflightRef.current) {
        showToast('Stop generation before opening the book plan.')
        return false
      }
      if (startingDictation.current || ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(getSttState().status)) {
        showToast('Finish dictation before opening the book plan.')
        return false
      }
      return true
    }
    if (!editorIsReady()) return
    const bookId = currentBook.id
    const canLeave = captureEditorTransition()
    const stillHere = () => currentBookIdRef.current === bookId && screenRef.current === screen
    try {
      if (!await saveBeforeNavigation()) {
        if (stillHere()) showNavigationFailure('Save the current draft before opening the book plan.')
        return
      }
      if (!stillHere()) return
      const intent = bookRefreshIntentRef.current.begin()
      const [content, owner] = await Promise.all([readBookContent(bookId), getEntity<BookEntity>(bookId)])
      if (!stillHere() || !bookRefreshIntentRef.current.isCurrent(intent) || !canLeave() || !editorIsReady()) return
      if (owner?.type !== 'book') { showToast('This book is no longer available.'); return }
      documentLoadIntentRef.current.invalidate()
      applyThreadCatalog(owner)
      applyBookContent(content, true)
      setRightOpen(false)
      setScreen('plan')
    } catch (error) {
      if (stillHere()) showToast(error instanceof Error ? error.message : 'The book plan could not be opened.')
    }
  }

  async function refreshAfterPlanChange(bookId: string) {
    if (currentBookIdRef.current !== bookId) return
    scheduleAutomaticSync()
    try { await reloadBookContent(bookId) }
    catch { showToast('Your change was saved. Reopen Plan to refresh the timeline.', 'warning') }
  }

  function applyThreadCatalog(updated: BookEntity) {
    const changes = { plotThreads: updated.plotThreads, updatedAt: updated.updatedAt }
    setCurrentBook(book => book?.id === updated.id ? { ...book, ...changes } : book)
    setBookList(items => items.map(item => item.id === updated.id ? { ...item, ...changes } : item))
  }

  async function savePlanChange(bookId: string, write: () => Promise<BookEntity | StructuralEntity>) {
    let updated
    try { updated = await write() }
    catch (error) {
      // Refresh the underlying plan for reopening after a conflict. The open
      // editor keeps its draft and original version so retries remain guarded.
      if (currentBookIdRef.current === bookId && screenRef.current === 'plan') {
        await reloadBookContent(bookId).catch(() => undefined)
      }
      throw error
    }
    if (currentBookIdRef.current !== bookId) return
    if (updated.type === 'book') {
      applyThreadCatalog(updated)
      scheduleAutomaticSync()
    } else await refreshAfterPlanChange(bookId)
  }

  async function savePlan(entity: StructuralEntity, changes: OutlinePlanFields) {
    await savePlanChange(entity.bookId, () => saveOutlinePlan(entity.bookId, entity.id, changes, entity))
  }

  async function editOutlineTitle(entity: StructuralEntity) {
    const title = window.prompt(`${entity.type[0].toUpperCase()}${entity.type.slice(1)} title`, entity.title)
    if (title === null || !title.trim() || !currentBook) return
    try {
      if (entity.type === 'scene') await saveDocumentTitle(entity, title)
      else await renameEntity(entity.id, title)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not rename this item.')
      return
    }
    if (currentBookIdRef.current === entity.bookId) await reloadBookContent(entity.bookId)
  }

  async function moveOutlineEntity(entity: StructuralEntity, direction: -1 | 1) {
    if (!currentBook) return
    await moveStructuralEntity(entity.id, direction)
    await reloadBookContent(currentBook.id)
  }

  async function placeOutlineScene(scene: StructuralEntity, chapter: StructuralEntity, beforeId?: string) {
    const bookId = scene.bookId
    if (currentBookIdRef.current !== bookId || chapter.bookId !== bookId) throw new Error('Open the original book to move this scene.')
    if (generationAbortRef.current || generationPreflightRef.current) throw new Error('Stop generation before moving a scene.')
    if (!await saveBeforeNavigation()) {
      throw new Error('Save the current document before moving a scene.')
    }
    if (currentBookIdRef.current !== bookId) return
    const moved = await placeStructuralEntity(scene.id, chapter.id, beforeId)
    if (currentBookIdRef.current !== bookId) return
    scheduleAutomaticSync()
    setActiveDocument(current => current?.id === moved.id ? { ...current, parentId: moved.parentId, order: moved.order } : current)
    setExpandedIds(current => new Set(current).add(chapter.id).add(chapter.parentId))
    try {
      await reloadBookContent(bookId)
    } catch {
      if (currentBookIdRef.current === bookId) showToast('Scene moved. Reopen the book to refresh its outline.', 'error')
    }
  }

  async function removeOutlineEntity(entity: StructuralEntity) {
    if (!currentBook) return
    const nested = outlineEntities.some((candidate) => candidate.parentId === entity.id)
    const warning = nested ? ' All nested content will also be deleted.' : ''
    if (!window.confirm(`Delete “${entity.title}”?${warning} This cannot be undone.`)) return
    let removedIds: string[]
    try { removedIds = await deleteWithSaveBarrier(entity.id) }
    catch (error) { showToast(error instanceof Error ? error.message : 'Could not delete the outline item.'); return }
    const entities = await reloadBookContent(currentBook.id)
    if (!entities) return
    if (activeDocumentIdRef.current && removedIds.includes(activeDocumentIdRef.current)) {
      const nextScene = orderedBookOutline(currentBook.id, entities).find(candidate => candidate.type === 'scene')
      activeDocumentIdRef.current = null
      setActiveDocument(null)
      activeSceneIdRef.current = null
      setActiveSceneId(null)
      storyRef.current = ''
      changedSinceSnapshotRef.current = false
      setStoryMarkdown('')
      latestGenerationRequestRef.current = null
      if (nextScene) await loadScene(nextScene.id, false)
    }
  }

  async function openSummary(source: StructuralEntity | CodexEntryEntity) {
    const sourceBookId = currentBookIdRef.current
    if (!sourceBookId || !entityAvailableInWorkspace(source, currentBookRef.current ?? undefined)) return
    try {
      await beforeWorldCodexChange()
      const summary = await getOrCreateSummary(source)
      if (!bookScopeMatches(sourceBookId, currentBookIdRef.current)) return
      await loadDocument(summary.id)
      if (!bookScopeMatches(sourceBookId, currentBookIdRef.current)) return
      const states = await getSummaryStateMap(sourceBookId)
      if (bookScopeMatches(sourceBookId, currentBookIdRef.current)) setSummaryStates(states)
    } catch (error) {
      if (bookScopeMatches(sourceBookId, currentBookIdRef.current)) showToast(error instanceof Error ? error.message : 'Could not open the summary.')
    }
  }

  async function addNote() {
    if (!currentBook) return
    try {
      await beforeWorldCodexChange()
      if (currentBookIdRef.current !== currentBook.id) return
      const sourceBookId = currentBook.id
      const note = await createNote(sourceBookId)
      await reloadBookContent(sourceBookId)
      if (currentBookIdRef.current !== sourceBookId) return
      await loadDocument(note.id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not create the note.')
    }
  }

  async function addCodexEntry(typeId?: string) {
    if (!currentBook || creatingCodexRef.current) return
    if (currentBook.type === 'world' && !typeId) {
      const ready = !worldNameSave.current || await worldNameSave.current()
      if (currentBookIdRef.current !== currentBook.id) return
      if (ready) setArticlePickerOwner(currentBook.id)
      else setRightOpen(false)
      return
    }
    creatingCodexRef.current = true
    try {
      await beforeWorldCodexChange()
      if (currentBookIdRef.current !== currentBook.id) return
      const sourceBookId = currentBook.id
      const existingTitles = new Set((await listEntitiesByBook(sourceBookId, 'codexEntry')).filter((item): item is CodexEntryEntity => item.type === 'codexEntry' && item.bookId === sourceBookId).flatMap(item => [item.title, ...(item.autoIncludeTriggers ?? [])]).map(value => String(value).trim().replace(/\s+/g, ' ').toLocaleLowerCase()))
      if (currentBookIdRef.current !== sourceBookId) return
      let title = 'Untitled Entry', suffix = 2
      while (existingTitles.has(title.toLocaleLowerCase())) title = `Untitled Entry ${suffix++}`
      const entry = await createCodexEntry(sourceBookId, title, typeId)
      await reloadBookContent(sourceBookId)
      if (currentBookIdRef.current !== sourceBookId) return
      if (await loadDocument(entry.id) && currentBook.type === 'world') setNewWorldArticleId(entry.id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not create the Codex entry.')
    } finally {
      creatingCodexRef.current = false
    }
  }

  async function saveDocumentTitle(entity: StructuralEntity | NoteEntity | CodexEntryEntity, title: string) {
    if (articleIssueRef.current?.documentId === entity.id) throw new Error('Resolve the article save issue before renaming.')
    if (entity.type === 'codexEntry' && isCodexEntryArchived(entity)) throw new Error('Restore this entry before renaming.')
    await documentSaveQueueRef.current.run(entity.id, async () => {
      if (articleIssueRef.current?.documentId === entity.id) throw new Error('Resolve the article save issue before renaming.')
      const updated = await renameEntity(entity.id, title) as StructuralEntity | NoteEntity | CodexEntryEntity
      if (updated.type === 'scene') setOutlineEntities(entries => entries.map(entry => entry.id === updated.id ? updated : entry))
      else if (updated.type === 'note') setNotes(entries => entries.map(entry => entry.id === updated.id ? updated : entry))
      else if (updated.type === 'codexEntry') setCodexEntries(entries => entries.map(entry => entry.id === updated.id ? updated : entry))
      applyIfStillCurrent(entity.id, () => activeDocumentIdRef.current, () => { if (acceptArticleMetadata(updated) !== false) setActiveDocument(updated) })
    })
  }

  async function renameContentEntity(entity: NoteEntity | CodexEntryEntity) {
    if (articleIssueRef.current?.documentId === entity.id) return
    const label = entity.type === 'note' ? 'Note title' : 'Codex entry name'
    const title = window.prompt(label, entity.title)
    if (title === null || !title.trim() || !currentBook) return
    const updated = await renameEntity(entity.id, title) as NoteEntity | CodexEntryEntity
    if (activeDocumentIdRef.current === updated.id) { acceptArticleMetadata(updated); setActiveDocument(updated) }
    await reloadBookContent(currentBook.id)
  }

  async function confirmWorldArticle(action: 'Archive' | 'Delete', entity: CodexEntryEntity) {
    try {
      const message = await worldArticleConfirmation(action, entity)
      return currentBookIdRef.current === currentBook?.id && window.confirm(message)
    } catch {
      showToast('Could not check World sharing. Please try again.')
      return false
    }
  }

  async function removeContentEntity(entity: NoteEntity | CodexEntryEntity) {
    if (generationAbortRef.current || generationPreflightRef.current) { showToast('Stop generation before deleting content.'); return }
    if (!currentBook) return
    if (entity.type === 'codexEntry' && entity.worldId) {
      if (!await confirmWorldArticle('Delete', entity)) return
    } else if (!window.confirm(`Delete “${entity.title}”? This cannot be undone.`)) return
    const removedIds = await deleteWithSaveBarrier(entity.id)
    await reloadBookContent(currentBook.id)
    if (activeDocumentIdRef.current && removedIds.includes(activeDocumentIdRef.current)) {
      activeDocumentIdRef.current = null
      setActiveDocument(null)
      storyRef.current = ''
      setStoryMarkdown('')
      changedSinceSnapshotRef.current = false
      if (activeSceneIdRef.current) await loadScene(activeSceneIdRef.current, false)
    }
  }

  async function changeCodexCategory(category: string) {
    if (articleIssueRef.current?.documentId === activeDocumentIdRef.current) return
    if (activeDocument?.type !== 'codexEntry' || !currentBook || isCodexEntryArchived(activeDocument)) return
    const sourceId = activeDocument.id
    const updated = await updateCodexCategory(sourceId, category)
    setCodexEntries((items) => items.map((item) => item.id === updated.id ? updated : item))
    applyIfStillCurrent(sourceId, () => activeDocumentIdRef.current, () => { acceptArticleMetadata(updated); setActiveDocument(updated) })
  }

  async function saveCodexTriggers(value = codexTriggerDraft) {
    if (articleIssueRef.current?.documentId === activeDocumentIdRef.current) return
    if (activeDocument?.type !== 'codexEntry' || isCodexEntryArchived(activeDocument)) return
    const sourceId = activeDocument.id
    const triggerSnapshot = value.split(/\r?\n/)
    const conflicts = codexTriggerConflicts(activeDocument, triggerSnapshot, triggerOwnerEntries)
    if (conflicts.length) {
      setCodexTriggerError(conflicts.map(conflict => `“${conflict.trigger}” is already used in “${conflict.title}”.`).join(' '))
      return
    }
    try {
      await documentSaveQueueRef.current.run(sourceId, async () => {
        if (articleIssueRef.current?.documentId === sourceId) throw new Error('Resolve the article save issue before changing triggers.')
        const updated = await updateCodexAutoIncludeTriggers(sourceId, triggerSnapshot)
        setCodexEntries((entries) => entries.map((entry) => entry.id === updated.id ? updated : entry))
        applyIfStillCurrent(sourceId, () => activeDocumentIdRef.current, () => {
          acceptArticleMetadata(updated)
          setActiveDocument(updated)
          setCodexTriggerDraft(current => current === value ? (updated.autoIncludeTriggers ?? []).join('\n') : current)
          setCodexTriggerError('')
        })
      })
    } catch (error) {
      applyIfStillCurrent(sourceId, () => activeDocumentIdRef.current, () => setCodexTriggerError(error instanceof Error ? error.message : 'Could not save Codex triggers.'))
    }
  }

  async function changeCodexSummaryPreference(prefer: boolean) {
    if (articleIssueRef.current?.documentId === activeDocumentIdRef.current) return
    if (activeDocument?.type !== 'codexEntry' || !currentBook || isCodexEntryArchived(activeDocument)) return
    const sourceId = activeDocument.id
    const updated = await updateCodexSummaryPreference(sourceId, prefer)
    setCodexEntries((items) => items.map((item) => item.id === updated.id ? updated : item))
    applyIfStillCurrent(sourceId, () => activeDocumentIdRef.current, () => { acceptArticleMetadata(updated); setActiveDocument(updated) })
  }

  async function addCodexDependency(sourceId: string, targetId: string) {
    if (!currentBook || sourceId !== activeDocumentIdRef.current || activeDocument?.type !== 'codexEntry' || activeDocument.id !== sourceId) return
    try {
      const edge = await createCodexDependency(currentBook.id, sourceId, targetId, '', { expectedSourceOwnerId: activeDocument.bookId })
      setCodexDependencies((items) => [...items, edge].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)))
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not add the dependency.')
    }
  }

  async function changeCodexDependency(edgeId: string, patch: { relationLabel?: string; includeWithSource?: boolean }) {
    const expected = codexDependencies.find(edge => edge.id === edgeId)
    if (!currentBook || !expected || expected.sourceId !== activeDocumentIdRef.current) return
    try {
      const updated = await updateCodexDependency(edgeId, patch, { workspaceId: currentBook.id, expected, from: 'article' })
      setCodexDependencies((items) => items.map((edge) => edge.id === updated.id ? updated : edge))
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update the dependency.')
    }
  }

  async function deleteCodexDependency(edgeId: string) {
    const expected = codexDependencies.find(edge => edge.id === edgeId)
    if (!currentBook || !expected || expected.sourceId !== activeDocumentIdRef.current) return
    try {
      await removeCodexDependency(edgeId, { workspaceId: currentBook.id, expected, from: 'article' })
      setCodexDependencies((items) => items.filter((edge) => edge.id !== edgeId))
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not remove the dependency.')
    }
  }

  function applyArchiveChange(updated: CodexEntryEntity, revision: number) {
    if (activeDocumentIdRef.current !== updated.id || currentBookIdRef.current !== currentBook?.id) return
    setActiveDocument(updated)
    // An archive operation can outlast the dashboard. The writer may have
    // resumed editing before IndexedDB finished updating the article status.
    if (articleIssueRef.current?.documentId === updated.id ||
        (editorContentRevisionRef.current !== revision && storyRef.current !== updated.content)) {
      changedSinceSnapshotRef.current = true
      reportArticleIssue(updated.id, 'conflict')
      return
    }
    documentBaselineRef.current = updated
    storyRef.current = updated.content
    setStoryMarkdown(updated.content)
    changedSinceSnapshotRef.current = false
    setEditorRevision(value => value + 1)
  }

  async function archiveCodex(entity: CodexEntryEntity) {
    if (!currentBook || isCodexEntryArchived(entity)) return
    if (entity.worldId && !await confirmWorldArticle('Archive', entity)) return
    try {
      if (activeDocumentIdRef.current === entity.id && (generationAbortRef.current || generationPreflightRef.current)) throw new Error('Stop generation before archiving the entry.')
      if (activeDocumentIdRef.current === entity.id && changedSinceSnapshotRef.current && !await flushDocument('navigation', true)) throw new Error('Save the entry before archiving it.')
      const revision = editorContentRevisionRef.current
      const updated = await archiveCodexEntry(entity.id)
      applyArchiveChange(updated, revision)
      await reloadBookContent(currentBook.id)
      showToast(`Archived “${entity.title}”.`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not archive the Codex entry.')
    }
  }

  async function restoreCodex(entity: CodexEntryEntity) {
    if (!currentBook || !isCodexEntryArchived(entity)) return
    try {
      if (articleIssueRef.current?.documentId === entity.id) throw new Error('Resolve the article save issue before restoring the entry.')
      const revision = editorContentRevisionRef.current
      const updated = await restoreCodexEntry(entity.id)
      applyArchiveChange(updated, revision)
      await reloadBookContent(currentBook.id)
      showToast(`Restored “${entity.title}”.`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not restore the Codex entry.')
    }
  }

  async function openImages(from: ContentScreen, entry: { passage?: IllustrationPassage; character?: string; prompt?: string } = {}, settingsChecked = false) {
    if (leftOpen && !settingsChecked) { leaveSidebar(() => { void openImages(from, entry, true) }); return }
    const { passage, character } = entry
    if (from === 'editor' && !canUnmountEditor(Boolean(generationAbortRef.current || generationPreflightRef.current))) {
      showToast('Stop generation before opening Media.')
      return
    }
    const expectedBookId = from === 'home' ? undefined : currentBookIdRef.current ?? undefined
    const canLeave = from === 'editor' && captureEditorTransition()
    const stillHere = () => {
      if (screenRef.current !== from || (from !== 'home' && currentBookIdRef.current !== expectedBookId) || (canLeave && !canLeave())) return false
      if (passage && (passage.bookId !== expectedBookId || passage.sceneId !== activeDocumentIdRef.current ||
        passage.createdAt !== documentBaselineRef.current?.createdAt || passage.draftId !== drafts.active(documentBaselineRef.current)?.id ||
        !locateDiscussionPassage(storyRef.current, passage).length)) {
        showToast('Select the passage again before illustrating it.', 'warning')
        return false
      }
      return true
    }
    // Save first. A failed navigation must not replace the active Media draft.
    if (!await saveRequiredBeforeNavigation(from === 'editor' || Boolean(bookSettingsSave.current), saveBeforeNavigation)) {
      showNavigationFailure('Could not save the current document. Media was not opened because its book context could be stale.')
      return
    }
    if (!stillHere()) return
    try {
      if (!await mediaDraft.open(expectedBookId, stillHere, entry)) return
    } catch {
      showToast('Could not restore the media draft. Try opening Media again.')
      return
    }
    studioEntry.current = character
    mediaOrigin.current = passage
    setImageReturnScreen(from)
    setScreen('images')
    setRightOpen(false)
  }

  async function openMediaScene(target: SceneTarget, passage?: IllustrationPassage) {
    try { await loadDocument(target.sceneId, true, undefined, undefined, target.draftId, passage ?? 'storyboard') }
    catch { showToast('Could not open this scene. Try again from Media.', 'error', 'Scene unavailable') }
  }

  async function openSettings(from: Screen, tab?: 'ai' | 'profiles' | 'images' | 'sync', mediaKind?: 'image' | 'video') {
    if (from === 'editor' || from === 'chat') {
      if (leftOpen) settingsPanelRef.current?.requestLeave(() => setLeftOpen(false))
      else {
        setSettingsInitialTab(tab ?? 'profiles')
        setSettingsInitialProfileId(undefined)
        const context = editorRef.current?.captureGenerationContext()
        setSettingsCaret(activeDocument && context ? { documentId: activeDocument.id, position: context.insertionPosition } : undefined)
        setLeftOpen(true)
      }
      return
    }
    const expectedBookId = currentBookIdRef.current
    let profileId: string | undefined
    if (mediaKind) {
      try {
        const selections = from === 'images' && imageReturnScreen !== 'home' && expectedBookId
          ? await getBookProfileSelections(expectedBookId) : defaultBookProfileSelections()
        profileId = selections[mediaKind]
      } catch { /* The global Settings error/retry surface remains accessible. */ }
    }
    if (screenRef.current !== from || currentBookIdRef.current !== expectedBookId) return
    setSettingsInitialTab(tab ?? (from === 'home' ? 'ai' : 'profiles'))
    setSettingsInitialProfileId(profileId)
    setReturnScreen(from)
    setScreen('settings')
    setRightOpen(false)
  }

  async function returnToLastBook() {
    const location = lastBookLocation
    if (!location) return
    try {
      const book = await getEntity<BookEntity>(location.bookId)
      if (!book || book.type !== 'book') {
        rememberLastBookLocation(); setLastBookLocation(undefined); setScreen('home')
        showToast('The last book is no longer available.')
        return
      }
      if (currentBookIdRef.current !== location.bookId) {
        await openBook(location.bookId, location.documentId)
        if (currentBookIdRef.current !== location.bookId) return
      }
      if (location.screen === 'chat' && location.chatId) {
        const chat = await getChat(location.chatId)
        if (currentBookIdRef.current !== location.bookId) return
        if (chat?.bookId === location.bookId) { setActiveChatId(chat.id); setScreen('chat'); return }
      }
      if (location.documentId) {
        const document = await getEntity<EditableEntity>(location.documentId)
        if (currentBookIdRef.current !== location.bookId) return
        if (document && entityAvailableInWorkspace(document, currentBookRef.current ?? undefined) && ['scene', 'note', 'codexEntry', 'summary'].includes(document.type)) {
          await loadDocument(document.id)
          return
        }
      }
      setScreen('editor')
    } catch (error) { showToast(error instanceof Error ? error.message : 'The last book could not be opened.') }
  }

  function openReadyChat(chatId: string) {
    const ownerId = currentBookIdRef.current
    const open = () => {
      if (currentBookIdRef.current !== ownerId || screenRef.current !== screen) return
      setLeftOpen(false)
      void openChat(chatId, undefined, true).catch(() => showToast('Could not open the completed conversation.'))
    }
    // Both Settings surfaces own their pending saves and leave confirmation.
    if (leftOpen || screen === 'settings') settingsPanelRef.current?.requestLeave(open)
    else open()
  }

  function selectedPassage() {
    if (currentBook?.type !== 'book' || activeDocument?.type !== 'scene' || selectedProse?.documentId !== activeDocument.id) return
    const snapshot = selectedProse.selection.snapshot
    const current = editorRef.current?.captureSelection()
    if (!current || current.editorId !== snapshot.editorId || current.revision !== snapshot.revision) {
      showToast('Select the passage again before continuing.', 'warning')
      return
    }
    const page = pinned ? manuscript.current : document.scrollingElement ?? document.documentElement
    const passage = captureDiscussionPassage({
      bookId: currentBook.id, sceneId: activeDocument.id, draftId: drafts.active(documentBaselineRef.current)?.id,
      chapterTitle: activeChapter?.title ?? '', sceneTitle: activeDocument.title,
      scrollTop: Math.max(0, page?.scrollTop ?? 0),
    }, snapshot)
    if (!passage) {
      showToast('Select manuscript prose outside private comments, beats and images.', 'warning')
      return
    }
    return passage
  }

  function askChat() {
    const passage = selectedPassage()
    if (passage) setDiscussion(passage)
  }

  function captureIllustration() {
    const passage = selectedPassage()
    if (!passage?.draftId || !selectedProse || activeDocument?.type !== 'scene') return
    const source = { ...passage, draftId: passage.draftId, createdAt: activeDocument.createdAt, backward: selectedProse.selection.backward }
    return () => { void openImages('editor', { passage: source }) }
  }

  async function openChat(chatId: string, contextSourceTitle?: string, settingsChecked = false, target?: ChatSearchTarget | ReplySource | DiscussionPassage) {
    const ownerId = currentBookIdRef.current
    const passage = target && 'sceneId' in target ? target : undefined
    const canLeave = passage && captureEditorTransition()
    const isCurrent = () => ownerId === currentBookIdRef.current && screenRef.current === screen
    const chat = await getChat(chatId)
    if (!ownerId || !isCurrent()) return
    if (!chat || chat.bookId !== ownerId) { showToast('That chat is unavailable in this workspace.'); return }
    if ((!settingsChecked && !await saveSidebarContext()) || !isCurrent()) return
    if (screen === 'editor' && !canUnmountEditor(Boolean(generationAbortRef.current || generationPreflightRef.current))) {
      showToast('Stop generation before opening Chat.')
      return
    }
    const opened = await navigateAfterRequiredSave(
      screen === 'editor' || Boolean(bookSettingsSave.current),
      saveBeforeNavigation,
      () => {
        if (!isCurrent()) return
        if (passage) {
          if (!canLeave?.() || passage.bookId !== ownerId || activeDocumentIdRef.current !== passage.sceneId ||
              chat.character || chat.worldId || !locateDiscussionPassage(storyRef.current, passage).length) {
            throw new Error('The selected passage or conversation has changed. Please select the passage again.')
          }
          setDraftPassage(draftKey(ownerId, chatId), passage)
          setDiscussion(undefined)
        }
        setActiveChatId(chatId)
        setChatTarget(target && !('sceneId' in target) ? target : undefined)
        setChatPanel('list')
        setScreen('chat')
        setRightOpen(false)
        if (contextSourceTitle?.trim()) showToast(`Selections copied from ${contextSourceTitle}`, 'success', 'Chat created', chatId)
      },
    )
    if (!opened && passage) throw new Error('Could not save the scene. The passage was not attached.')
    if (!opened) showNavigationFailure('Could not save the current document. Chat was not opened because its context could be stale.')
  }

  function showToast(message: string, variant: ToastVariant = 'error', title = variant === 'error' ? 'Something went wrong' : variant === 'warning' ? 'Check this action' : 'Done', chatId?: string) {
    displayToast({ id: Date.now(), message, variant, title, chatId })
  }

  function showNavigationFailure(message: string) {
    const active = documentBaselineRef.current
    if (active?.type !== 'codexEntry') return showToast(message)
    displayToast({ id: Date.now(), message, variant: 'error', title: 'Navigation paused', saveFailureId: active.id })
  }

  function displayToast(notification: ToastMessage) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast(notification)
    toastTimerRef.current = setTimeout(() => setToast(null), 5200)
  }

  async function startAutotitle(entity: AutotitleEntity) {
    const requestOwnerId = entity.type === 'book' ? entity.id : currentBook?.id
    if (!requestOwnerId) return
    if (autotitleAbortRef.current) {
      showToast('Finish or cancel the current autotitle request first.')
      return
    }
    if (entity.type !== 'book' && (!currentBook || !entityAvailableInWorkspace(entity, currentBook))) return
    try {
      if (activeDocumentIdRef.current === entity.id && changedSinceSnapshotRef.current && !await flushDocument('navigation', true)) throw new Error('Save the current document before generating a title.')
      const defaults = loadAiSettings()
      const settings = await getBookAiSettings(requestOwnerId, defaults.favorites)
      const controller = new AbortController()
      autotitleAbortRef.current = controller
      setAutotitle({ targetId: entity.id, targetType: entity.type as AutotitleTargetType, targetTitle: entity.title, status: 'loading' })
      const request = await prepareAutotitleRequest(requestOwnerId, entity.id, settings)
      setAutotitle((current) => current?.targetId === entity.id ? { ...current, request, targetTitle: request.targetTitle } : current)
      const suggestion = await generateAutotitleSuggestion(settings, request, controller.signal)
      setAutotitle((current) => current?.targetId === entity.id ? { ...current, request, suggestion, status: 'ready', error: undefined } : current)
    } catch (error) {
      const aborted = autotitleAbortRef.current?.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')
      setAutotitle((current) => current?.targetId === entity.id ? { ...current, status: 'error', error: aborted ? 'Autotitle stopped.' : error instanceof Error ? error.message : 'Autotitle failed.' } : current)
    } finally {
      autotitleAbortRef.current = null
    }
  }

  async function regenerateAutotitle() {
    const targetId = autotitle?.targetId
    if (!targetId || autotitleAbortRef.current) return
    const entity = await getEntity<ArcEntity>(targetId)
    if (!entity || !['book', 'act', 'chapter', 'scene', 'note', 'codexEntry'].includes(entity.type)) {
      setAutotitle((current) => current ? { ...current, status: 'error', error: 'This item no longer exists.' } : current)
      return
    }
    await startAutotitle(entity as AutotitleEntity)
  }

  function stopAutotitle() {
    autotitleAbortRef.current?.abort()
  }

  async function acceptAutotitle() {
    if (!autotitle?.request || !autotitle.suggestion) return
    try {
      const current = await getEntity<ArcEntity>(autotitle.request.targetId)
      if (!current || current.updatedAt !== autotitle.request.expectedUpdatedAt || current.title !== autotitle.request.targetTitle) {
        throw new Error('This item changed after the suggestion was generated. Regenerate before applying a title.')
      }
      const renamed = await renameEntity(current.id, autotitle.suggestion)
      if (renamed.type === 'book') {
        const book = renamed as BookEntity
        setCurrentBook((value) => value?.id === book.id ? book : value)
        setBookList((books) => books.map((item) => item.id === book.id ? book : item))
      } else if (currentBook) {
        await reloadBookContent(currentBook.id)
        if (activeDocumentIdRef.current === renamed.id) {
          const refreshed = await getEntity<EditableEntity>(renamed.id)
          if (refreshed && acceptArticleMetadata(refreshed) !== false) setActiveDocument(refreshed)
        }
      }
      showToast(`Renamed “${autotitle.request.targetTitle}” to “${autotitle.suggestion}”.`, 'success')
      setAutotitle(null)
    } catch (error) {
      setAutotitle((state) => state ? { ...state, status: 'error', error: error instanceof Error ? error.message : 'Could not apply the title.' } : state)
    }
  }

  function pinReference(next: boolean) {
    if (next === pinned) return
    const source = pinned ? manuscript.current : document.scrollingElement ?? document.documentElement
    transferScroll.current = source?.scrollTop ?? 0
    if (pinned && reference?.link) {
      // The writer may have kept typing or moved in the lower pane while pinned.
      const position = captureArticlePosition(editorRef.current, manuscript.current, true)
      setReference({ ...reference, link: { ...reference.link, position } })
    }
    setPinned(next)
  }

  async function followArticleLink(id: string, back?: ArticleTrip) {
    if (activeDocument?.type !== 'codexEntry') return openArticle(id)
    const preview = reference?.entryId === id ? reference.link : undefined
    const target = codexEntries.find(entry => entry.id === id)
    const route = back?.route ?? preview?.route ?? (currentBook && target && canLinkArticle(activeDocument, target)
      ? articleRoute(currentBook, activeDocument, target) : undefined)
    if (!route) { showToast('Unavailable article'); return }
    const position = back?.position ?? (pinned ? undefined : preview?.position)
      ?? captureArticlePosition(editorRef.current, manuscript.current, pinned)
    if (reference?.link) closeReference(false)
    const request = ++referenceRequest.current
    try {
      await loadDocument({ type: 'articleLink', route, position, returning: Boolean(back), request })
    } catch {
      if (request === referenceRequest.current) showToast('Article navigation could not be saved. Retry before switching articles.')
    }
  }

  function closeReference(restore = true) {
    referenceRequest.current++
    const link = reference?.link
    if (restore && link) {
      const position = pinned ? captureArticlePosition(editorRef.current, manuscript.current, true) : link.position
      restoreArticle.current = { route: link.route, position }
    }
    pinReference(Boolean(link?.previous))
    setReference(link?.previous ?? null)
    setLoreMention(null)
  }

  async function previewReference({ id }: { id: string }, route?: ArticleLinkRoute) {
    if (!currentBook || screen !== 'editor') return
    setRightOpen(false)
    setLoreMention(null)
    const request = ++referenceRequest.current
    try {
      if (route) {
        const position = captureArticlePosition(editorRef.current, manuscript.current, pinned)
        const previous = reference?.link ? reference.link.previous : pinned && reference ? reference : undefined
        const link = { route, position, previous }
        setReference(linkPlaceholder(link, true))
        const preview = await previewArticleLink(route, activeSceneId).catch(() => undefined)
        if (request !== referenceRequest.current) return
        setReference(preview ? { ...preview, link } : linkPlaceholder(link))
        if (!preview) await reloadBookContent(currentBook.id)
      } else {
        const preview = await readReference(currentBook, activeSceneId, id)
        if (request === referenceRequest.current) setReference(preview)
      }
    } catch (error) {
      if (request === referenceRequest.current) showToast(error instanceof Error ? error.message : 'Reference could not be loaded.')
    }
  }

  function openLoreMention(mention: CodexMentionClick) {
    if (mention.term.entries.length === 1) {
      void previewReference(mention.term.entries[0])
      return
    }
    const id = ++referenceRequest.current
    if (!pinned) setReference(null)
    setLoreMention({ id, term: mention.term, anchor: mention.rect })
  }

  async function speechSettings() {
    if (!currentBook) throw new Error('Open a book before reading aloud.')
    const defaults = loadAiSettings()
    return (await getBookAiSettings(currentBook.id, defaults.favorites)).speech
  }

  async function readText(text: string, label: string, entityId: string) {
    try {
      const speech = await speechSettings()
      await startTtsSession(speech, text, label, { bookId: currentBook!.id, entityId })
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not start text to speech.')
    }
  }

  async function readCurrentDocument() {
    if (!activeDocument) return
    if (activeDocument.type === 'scene') {
      if (!lastGeneratedPassage.trim()) { showToast('There is no identifiable latest generated passage to read in this Scene.'); return }
      await readText(lastGeneratedPassage, `Scene · ${activeDocument.title}`, activeDocument.id)
      return
    }
    if (activeDocument.type === 'codexEntry') await readText(storyMarkdown, `Codex · ${activeDocument.title}`, activeDocument.id)
  }

  async function readNote(note: NoteEntity) {
    const text = activeDocument?.id === note.id ? storyMarkdown : note.content
    await readText(text, `Note · ${note.title}`, note.id)
  }

  async function readOutline(entity: StructuralEntity) {
    if (!currentBook || !['scene', 'chapter'].includes(entity.type)) return
    try {
      const speech = await speechSettings()
      const scenes = entity.type === 'scene' ? [entity] : outlineEntities
        .filter((item) => item.type === 'scene' && item.parentId === entity.id && !item.hiddenInBook)
        .sort(compareOutlineSiblings)
      const projected = await projectBookScenes(scenes)
      if (currentBookIdRef.current !== currentBook.id) return
      if (projected.some(scene => isPlayableMain(scene) && playableStatus(scene) !== 'ready')) {
        showToast('This selection includes an unfinished or unavailable Visual Novel.')
        return
      }
      const text = projected.map(scene => isPlayableMain(scene) ? playableSpokenText(scene)
        : !drafts.alternate && activeDocument?.id === scene.id ? storyMarkdown : String(scene.content ?? ''))
        .filter(content => content.trim())
        .join('\n\n')
      if (!text.trim()) { showToast(`“${entity.title}” has no readable prose.`); return }
      const owner = { bookId: currentBook.id, entityId: entity.id, entityIds: entity.type === 'chapter' ? outlineEntities.filter(item => item.type === 'scene' && item.parentId === entity.id).map(item => item.id) : undefined }
      const plan = await prepareSpeechPlayback(speech, text, owner)
      if (plan.missingChunks) {
        const price = plan.modelInfo?.price ? `Provider rate for missing audio: ${plan.modelInfo.price}` : 'Price for missing audio: unknown'
        const confirmed = window.confirm(`Read ${entity.type === 'scene' ? 'Scene' : 'Chapter'} “${entity.title}” aloud?\n\n${plan.cachedChunks} cached parts · ${plan.missingChunks} new paid request${plan.missingChunks === 1 ? '' : 's'} (${plan.missingCharacters.toLocaleString()} characters to generate)\nModel: ${speech.model}\n${price}`)
        if (!confirmed) return
      }
      await startTtsSession(speech, text, `${entity.type === 'scene' ? 'Scene' : 'Chapter'} · ${entity.title}`, owner, plan)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not start text to speech.')
    }
  }

  function startGenerationActivity(details?: Omit<GenerationDetails, 'startedAt' | 'status' | 'thoughts'>) {
    const startedAt = Date.now()
    generationStartedAtRef.current = startedAt
    setGenerationElapsedSeconds(0)
    setGenerationPhase('sending')
    setGenerationDetails(details ? { ...details, startedAt, status: 'sending', thoughts: '' } : null)
    setGenerationDetailsOpen(false)
    setGenerationActive(true)
  }

  function setGenerationActivityPhase(phase: GenerationPhase) {
    setGenerationPhase(phase)
    setGenerationDetails((current) => current ? { ...current, status: phase } : current)
  }

  function appendGenerationThoughts(text: string) {
    setGenerationDetails((current) => current ? { ...current, thoughts: current.thoughts + text } : current)
  }

  function updateGenerationMetadata(metadata: NanoGPTStreamMetadata) {
    setGenerationDetails((current) => current ? {
      ...current,
      ...Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined)),
    } : current)
  }

  function finishGenerationActivity(status: 'complete' | 'cancelled' | 'error', partialOutput = false) {
    const finishedAt = Date.now()
    setGenerationActive(false)
    setGenerationPhase(null)
    setGenerationElapsedSeconds(Math.max(0, Math.floor((finishedAt - generationStartedAtRef.current) / 1000)))
    setGenerationDetails((current) => current ? { ...current, status, finishedAt, partialOutput } : current)
  }

  function editBlock(item: LocatedBlock) {
    const snapshot = editorRef.current?.captureSelection(item.from, item.to)
    if (activeDocument && snapshot) setBlockEditRequest({ documentId: activeDocument.id, item, snapshot })
  }

  function actOnBeat(item: LocatedBlock, action: 'generate' | 'rebind' | 'remove' | BeatMenuTrigger, captured?: EditorSelectionSnapshot) {
    const editor = editorRef.current
    const selected = captured ?? editor?.captureSelection()
    if (!editor || !selected || activeDocument?.type !== 'scene' || editorBusy) return
    if (typeof action !== 'string') {
      // Capture before menu focus dismisses a mobile selection or its keyboard.
      setBeatMenu(current => current?.trigger === action.trigger ? undefined : { ...action, item, selection: selected })
      return
    }
    try {
      if (action === 'remove' || action === 'rebind') {
        if (action === 'remove' && !window.confirm('Remove this beat? Its prose will stay in the story.')) return
        const next = action === 'remove'
          ? removeBeat(selected.document, item.block.id)
          : bindBeatPassage(selected.document, item.block.id, selected.from, selected.to)
        if (!editor.replaceRange({ ...selected, from: 0, to: selected.document.length, text: selected.document }, next, true)) throw new Error('The scene changed. Reopen the beat.')
        showToast(action === 'remove' ? 'Beat removed. Prose kept.' : 'The selected prose is now linked to this beat.')
        return
      }
      if (!item.block.text?.trim()) throw new Error('Write a scene beat before generating prose.')
      let passage = beatPassage(selected.document, item.block.id)
      if (!passage && !passageMarkers(selected.document).some((marker) => marker.beatId === item.block.id)) {
        const insertion = passageMarker(item.block.id, 'start') + passageMarker(item.block.id, 'end')
        const at = editor.captureSelection(item.to, item.to)!
        if (!editor.replaceRange(at, insertion, true)) throw new Error('The scene changed. Reopen the beat.')
        passage = beatPassage(editor.captureSelection()!.document, item.block.id)
      }
      if (!passage) throw new Error('This beat’s passage cannot be identified safely. Select its prose and use Link selected prose.')
      const snapshot = editor.captureSelection(passage.from, passage.to)!
      setBeatRewrite({ documentId: activeDocument.id, snapshot, instruction: item.block.text || '' })
    } catch (e) { showToast(e instanceof Error ? e.message : 'Could not open this beat.') }
  }

  async function runGeneration(mode: 'generate' | 'regenerate') {
    if (playable || drafts.active(documentBaselineRef.current)?.format === 'visualNovel') return
    if (generationPreflightRef.current || generationAbortRef.current) return
    const controller = new AbortController()
    generationPreflightRef.current = controller
    autocomplete.cancel()
    setGenerationPreflight(true)
    startGenerationActivity()
    try {
      if (await saveSidebarContext() && !controller.signal.aborted) await runGenerationRequest(mode, controller)
    } finally {
      if (generationPreflightRef.current === controller) {
        generationPreflightRef.current = null
        setGenerationPreflight(false)
        setGenerationActive(false)
        setGenerationPhase(null)
      }
    }
  }

  async function runGenerationRequest(mode: 'generate' | 'regenerate', controller: AbortController) {
    if (generationAbortRef.current) return

    if (!currentBook) {
      showToast('Open a book before generating.')
      return
    }
    if (activeDocument?.type !== 'scene' && activeDocument?.type !== 'codexEntry') {
      showToast('Generation is available while editing a Scene or Codex entry.')
      return
    }
    const isCodex = activeDocument.type === 'codexEntry'
    if (isCodex && isCodexEntryArchived(activeDocument)) {
      showToast('Restore this archived Codex entry before generating or revising it.')
      return
    }

    let settings: AiSettings
    let bookSettings: AiSettings
    try {
      const defaults = loadAiSettings()
      bookSettings = await getBookAiSettings(currentBook.id, defaults.favorites)
      settings = forTextRole(bookSettings, isCodex ? 'codex' : 'main')
    } catch {
      showToast('This workspace’s AI settings could not be loaded. Open workspace settings and try again.')
      return
    }
    const stillEditingTarget = () => instructionKey !== undefined &&
      activeDocumentIdRef.current === activeDocument.id && currentBookIdRef.current === currentBook.id &&
      instructionKey === generationInstructionKey(currentBookRef.current, documentBaselineRef.current, drafts.active(documentBaselineRef.current))
    if (controller.signal.aborted || !stillEditingTarget()) return
    if (!textProviderSupportsGeneration(settings.provider)) {
      showToast('Choose a text provider in AI settings.')
      return
    }
    if (settings.provider !== 'fake' && !settings.apiKey.trim()) {
      showToast(`Add your ${textProviders[settings.provider]} API key in workspace settings before generating.`)
      return
    }
    const selectedModel = isCodex ? settings.codexModel.trim() || settings.mainModel.trim() : settings.mainModel.trim()
    if (!selectedModel) {
      showToast('Choose a Main model in workspace settings before generating.')
      return
    }
    try {
      const compositionScope = isCodex ? 'lore' : 'story'
      const composition = settings.promptCompositions[compositionScope]
      assertPromptTemplateValid(composition.systemPrompt, compositionScope)
      composition.predefinedMessages.filter((message) => message.enabled).forEach((message) => assertPromptTemplateValid(message.template, compositionScope))
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Fix the invalid prompt in Book AI settings before generating.')
      return
    }

    const previousRequest = latestGenerationRequestRef.current
    if (mode === 'regenerate' && !previousRequest) {
      showToast('Generate a passage before using Regenerate.')
      return
    }
    // A replay retains its original model and context, but never stores a key.
    // Do not pair a newly configured credential with the old destination.
    if (mode === 'regenerate' && previousRequest &&
        (previousRequest.provider !== settings.provider || previousRequest.baseUrl !== settings.baseUrl)) {
      showToast('The AI connection changed. Restore the original connection to regenerate, or use Generate to start a new passage.')
      return
    }

    const editor = editorRef.current
    const { sceneGeneration, saveArcAsBeat } = getActiveUiSettings()
    const inline = !isCodex && !sceneGeneration.startOnNewLine
    const trim = isCodex ? 'off' : sceneGeneration.trim
    let capturedBeat = false
    // A new beat starts its own line and would split an inline continuation.
    if (!isCodex && !inline && mode === 'generate' && saveArcAsBeat !== false && instruction.trim() && editor) {
      const snapshot = editor.captureSelection()
      if (!snapshot) return
      try {
        const prepared = prepareAutomaticBeat(snapshot.document, snapshot.from, instruction, `beat-${crypto.randomUUID()}`)
        if (prepared) {
          if (prepared.source !== snapshot.document && !editor.replaceRange({ ...snapshot, from: 0, to: snapshot.document.length, text: snapshot.document }, prepared.source, true)) throw new Error('The scene changed before the beat could be saved.')
          editor.placeCursor(prepared.position)
          capturedBeat = true
        }
      } catch (e) { showToast(e instanceof Error ? e.message : 'Could not save this beat.'); return }
    }
    const context = editor?.beginGeneration(mode, isCodex ? 'append' : inline ? 'inline' : 'line')
    if (!editor || !context) {
      showToast(mode === 'regenerate'
        ? 'Regenerate is available only while the latest generated passage is unchanged.'
        : 'The editor is not ready for generation yet.')
      return
    }

    let requestSnapshot: GenerationRequestSnapshot
    if (mode === 'regenerate' && previousRequest) {
      try {
        requestSnapshot = {
          ...previousRequest,
          messages: replaceGenerationInstruction(
            previousRequest.messages,
            instruction,
            isCodex ? CODEX_CONTINUE_FALLBACK : STORY_CONTINUE_FALLBACK,
          ),
        }
        // Only the current instruction changes; retain the saved model and context cap.
        const diagnostics = generationContextDiagnostics(
          requestSnapshot.model,
          requestSnapshot.modelContextTokens,
          requestSnapshot.effectiveContextLimit,
          textProviderRequestText(requestSnapshot),
        )
        if (!diagnostics.fits) {
          throw new Error(`The revised instruction makes this request too large: ~${diagnostics.requestTokens.toLocaleString()} input tokens for a ${diagnostics.usableInputTokens.toLocaleString()}-token usable budget. Shorten the instruction or start a new generation with different context settings.`)
        }
        requestSnapshot.estimatedRequestTokens = diagnostics.requestTokens
      } catch (error) {
        editor.finishGeneration('error')
        showToast(error instanceof Error ? error.message : 'The regeneration instruction could not be prepared.')
        return
      }
    } else {
      try {
        const fetchTextProviderModelContextLength = (request: Parameters<typeof lookupModelContextLength>[0]) =>
          lookupModelContextLength(request, controller.signal)
        const contextSettings = await getBookContextSettings(currentBook.id)
        const contextType: GenerationContextType = isCodex ? 'codex' : 'scene'
        const profile = await getGenerationContextProfile(currentBook.id, contextType)
        const currentSceneId = currentBook.type === 'world' ? undefined : isCodex ? contextSettings.lastOpenedSceneId || undefined : activeDocument.id
        const prepared = await buildContextValues({
          bookId: currentBook.id,
          type: contextType,
          currentSceneId,
          currentSceneText: !isCodex || currentBook.type === 'world' ? context.sceneText : undefined,
          alternateDraft: !isCodex && drafts.alternate,
          currentDocumentId: activeDocument.id,
          profile,
        })
        const usesCodexModel = isCodex && Boolean(settings.codexModel.trim())
        const knownContextLength = usesCodexModel ? settings.codexModelContextLength : settings.mainModelContextLength
        const modelContextLength = knownContextLength
          ?? await fetchTextProviderModelContextLength({ provider: settings.provider, apiKey: settings.apiKey.trim(), baseUrl: settings.baseUrl, model: selectedModel }).catch(() => undefined)
        if (modelContextLength && modelContextLength !== knownContextLength) {
          // The metadata writer resolves live profiles; keep this operation's captured settings.
          await saveBookAiSettings(currentBook.id, usesCodexModel
            ? { ...bookSettings, codexModelContextLength: modelContextLength }
            : { ...bookSettings, mainModelContextLength: modelContextLength })
        }
        // A catalog failure may fall back to estimates. Stop must never do so.
        if (controller.signal.aborted) { editor.finishGeneration('cancelled'); return }
        const responseLength = isCodex ? settings.responseLengths.codex : settings.responseLengths.story
        const promptBook = { ...toBookPromptValues(currentBook, seriesList), responseLength }
        const normalizedRequest = isCodex
          ? assembleCodexGenerationRequest({
              composition: settings.promptCompositions.lore,
              book: promptBook,
              responseLength,
              entry: { id: activeDocument.id, title: activeDocument.title, category: activeDocument.category, typeId: activeDocument.typeId, content: context.sceneText },
              insertionPosition: context.insertionPosition,
              context: prepared,
              instruction,
            })
          : assembleStoryGenerationRequest({
              composition: settings.promptCompositions.story,
              inline,
              book: promptBook,
              responseLength,
              sceneText: context.sceneText,
              insertionPosition: context.insertionPosition,
              sceneOverrides: sceneWritingValues(activeDocument),
              context: prepared,
              instruction,
            })
        const systemPrompt = ''
        const contextMessage = ''
        const userMessage = ''
        const effectiveLimit = usesCodexModel ? settings.codexEffectiveContextLimit : settings.mainEffectiveContextLimit
        const messages = normalizedRequest.providerMessages
        const normalizedRequestText = textProviderRequestText({ systemPrompt, contextMessage, userMessage, messages })
        const diagnostics = generationContextDiagnostics(selectedModel, modelContextLength, effectiveLimit, normalizedRequestText)
        if (!diagnostics.limitValid) {
          editor.finishGeneration('error')
          showToast(diagnostics.limitError ?? 'The effective context cap is invalid. Check Book AI settings.')
          return
        }
        if (!diagnostics.fits) {
          editor.finishGeneration('error')
          const dependencyTitles = prepared.automaticCodex.filter((item) => item.source === 'dependency').map((item) => item.title)
          showToast(`Context is too large: ~${diagnostics.requestTokens.toLocaleString()} input tokens for a ${diagnostics.usableInputTokens.toLocaleString()}-token usable budget (${diagnostics.effectiveContextTokens.toLocaleString()} effective limit, ${diagnostics.responseReserveTokens.toLocaleString()} reserved for the response). Deselect context, summarize older material, raise the cap, or choose a larger model.${dependencyTitles.length ? ` Dependency cascade includes: ${dependencyTitles.join(', ')}.` : ''}`)
          return
        }
        if (diagnostics.warning) {
          const dependencyTitles = prepared.automaticCodex.filter((item) => item.source === 'dependency').map((item) => item.title)
          showToast(`Context is near the configured limit (${Math.round(diagnostics.usageRatio * 100)}%). Consider summarizing older material, deselecting full-text context, or raising the cap before adding more context.${dependencyTitles.length ? ` Dependency cascade includes: ${dependencyTitles.join(', ')}.` : ''}`)
        }
        requestSnapshot = {
          provider: settings.provider,
          baseUrl: settings.baseUrl,
          model: selectedModel,
          systemPrompt,
          contextMessage,
          userMessage,
          ...(messages ? { messages } : {}),
          estimatedRequestTokens: diagnostics.requestTokens,
          modelContextTokens: diagnostics.modelContextTokens,
          effectiveContextLimit: effectiveLimit,
        }
      } catch (error) {
        editor.finishGeneration('error')
        showToast(error instanceof Error ? error.message : 'Context could not be prepared.')
        return
      }
    }

    if (!stillEditingTarget()) { editor.finishGeneration('cancelled'); return }
    generationAbortRef.current = controller
    startGenerationActivity({
      task: isCodex ? 'Codex' : 'Story',
      action: mode === 'regenerate' ? 'Regenerate' : 'Generate',
      targetTitle: activeDocument.title,
      requestedModel: requestSnapshot.model,
      provider: textProviders[requestSnapshot.provider],
      outputLimit: novelAiOutputTokens(settings),
      estimatedRequestTokens: requestSnapshot.estimatedRequestTokens,
      modelContextTokens: requestSnapshot.modelContextTokens,
    })
    const runDocumentId = activeDocument.id
    const ownsRun = () => generationAbortRef.current === controller && activeDocumentIdRef.current === runDocumentId
    let status: 'complete' | 'cancelled' | 'error' = 'complete'
    let outputLimited = false
    const renderer = createBufferedWordRenderer({
      delayMs: generationWordDelayMs(settings),
      signal: controller.signal,
      onInsert: (text) => {
        if (!editor.appendGenerationChunk(text)) throw new Error('The editor could not insert generated text.')
      },
      onError: () => controller.abort(),
    })

    try {
      await streamTextProviderCompletion({
        provider: requestSnapshot.provider,
        task: isCodex ? 'codex' : 'story',
        maxTokens: novelAiOutputTokens(settings),
        thinkingEffort: isCodex ? settings.codexThinkingEffort : settings.mainThinkingEffort,
        apiKey: settings.apiKey.trim(),
        baseUrl: requestSnapshot.baseUrl,
        model: requestSnapshot.model,
        systemPrompt: requestSnapshot.systemPrompt,
        contextMessage: requestSnapshot.contextMessage,
        userMessage: requestSnapshot.userMessage,
        messages: requestSnapshot.messages,
      }, (chunk) => {
        if (!controller.signal.aborted) setGenerationActivityPhase('writing')
        renderer.push(chunk)
      }, controller.signal, {
        onResponse: () => {
          if (!controller.signal.aborted) setGenerationActivityPhase('thinking')
        },
        onThoughts: (text) => { if (ownsRun()) appendGenerationThoughts(text) },
        onMetadata: (metadata) => { if (ownsRun()) updateGenerationMetadata(metadata) },
      })
      await renderer.finish()
      if (controller.signal.aborted) status = 'cancelled'
    } catch (error) {
      await renderer.flush().catch(() => undefined)
      const renderingError = renderer.error()
      if (renderingError) {
        status = 'error'
        showToast(renderingError instanceof Error ? renderingError.message : 'Generation stopped unexpectedly.')
      } else if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        status = 'cancelled'
      } else {
        // Preserve the appended passage for undo and Regenerate. A cutoff never
        // commits a replacement summary or automatically requests a continuation.
        outputLimited = error instanceof NovelAiOutputLimitError
        if (!outputLimited) status = 'error'
        showToast(error instanceof Error ? error.message : 'Generation stopped unexpectedly.')
      }
    } finally {
      let result: GenerationResult | null = null
      try {
        result = editor.finishGeneration(status, trim)
        if (!result && status === 'complete' && trim !== 'off') {
          showToast('No complete ' + trim + ' to insert. Try a higher output cap or change trimming in UI → Editor.')
        }
        if (result?.status === 'error' && status !== 'error') {
          status = 'error'
          showToast('The scene changed while generation was in progress. Your current edits have been kept.')
        }
      } catch (error) {
        status = 'error'
        showToast(error instanceof Error ? error.message : 'The editor could not finish generation.')
      } finally {
        // Editor cleanup must never leave Stop active or release a newer run.
        if (generationAbortRef.current === controller) {
          generationAbortRef.current = null
          finishGenerationActivity(status, isCodex && status !== 'complete' && Boolean(result?.generatedText))
        }
      }
      if (result?.status === 'complete') {
        latestGenerationRequestRef.current = requestSnapshot
        if (!isCodex) {
          setLastGeneratedPassage(result.generatedText)
          continuations.record(mode, result, instruction)
          if (capturedBeat && !outputLimited && result.generatedText.trim() && stillEditingTarget()) {
            setCollapsedBeatPrompt(instruction)
          }
        }
        await flushDocument('generation', true)
        if (!outputLimited && settings.speech.readAloudAfterGeneration) {
          const textToRead = isCodex ? result.resultDocument : result.generatedText
          void startTtsSession(settings.speech, textToRead, `${isCodex ? 'Codex' : 'Story'} · ${activeDocument.title}`, { bookId: currentBook.id, entityId: activeDocument.id }).catch((error) => showToast(error instanceof Error ? error.message : 'Automatic read aloud failed.'))
        }
      } else if (isCodex && result && stillEditingTarget() && changedSinceSnapshotRef.current) {
        // Start saving now without holding the generation lock. Navigation
        // still requires a successful save of the latest editor value.
        void flushDocument('autosave', true)
      }
    }
  }

  async function runSummaryGeneration() {
    if (generationAbortRef.current || summaryGenerationOwnerRef.current || !currentBook || activeDocument?.type !== 'summary') return

    const book = currentBook
    const startingSummary = activeDocument
    const startingEditorRevision = editorContentRevisionRef.current
    const controller = new AbortController()
    const owner: ActiveSummaryGenerationOwner = {
      requestId: ++summaryGenerationSequenceRef.current,
      bookId: book.id,
      summaryId: startingSummary.id,
      controller,
    }

    // Reserve generation/navigation ownership synchronously, before any save/settings/source await.
    summaryGenerationOwnerRef.current = owner
    generationAbortRef.current = controller
    generationStartedAtRef.current = Date.now()
    setGenerationElapsedSeconds(0)
    setGenerationPhase('sending')
    setGenerationDetails(null)
    setGenerationDetailsOpen(false)
    setGenerationActive(true)

    let status: 'complete' | 'cancelled' | 'error' = 'complete'
    const cancelledDuringPreflight = () => {
      if (!controller.signal.aborted) return false
      status = 'cancelled'
      return true
    }

    try {
      if (!await saveSidebarContext()) { status = 'error'; return }
      if (cancelledDuringPreflight()) return
      if (changedSinceSnapshotRef.current) {
        if (!await flushDocument('manual', true)) throw new Error('Save the current document before generating its summary.')
        if (cancelledDuringPreflight()) return
      }

      const summary = await getEntity<SummaryEntity>(owner.summaryId)
      if (cancelledDuringPreflight()) return
      if (!summary || summary.type !== 'summary') {
        status = 'error'
        showToast('This summary is no longer available.')
        return
      }

      const baseline = documentBaselineRef.current
      if (baseline?.id !== summary.id || baseline.createdAt !== summary.createdAt || baseline.content !== summary.content) {
        reportArticleIssue(summary.id, 'conflict')
        status = 'error'
        return
      }

      const { settings, source, action, messages, diagnostics } = await prepareSummaryGeneration(book, summary, controller.signal, toBookPromptValues(book, seriesList))
      if (cancelledDuringPreflight()) return
      if (diagnostics.warning) showToast(`Summary context is near the model limit (${Math.round(diagnostics.usageRatio * 100)}%).`)

      setGenerationDetails({
        task: 'Summary',
        action: action === 'resummarize' ? 'Re-summarize' : 'Summarize',
        targetTitle: source.source.title,
        requestedModel: settings.supportModel,
        provider: textProviders[settings.provider],
        estimatedRequestTokens: diagnostics.requestTokens,
        modelContextTokens: diagnostics.modelContextTokens,
        outputLimit: novelAiOutputTokens(settings),
        startedAt: generationStartedAtRef.current,
        status: 'sending',
        thoughts: '',
      })

      let generated = ''
      await streamTextProviderCompletion({
        provider: settings.provider,
        task: 'summary',
        maxTokens: novelAiOutputTokens(settings),
        thinkingEffort: settings.supportThinkingEffort,
        apiKey: settings.apiKey.trim(),
        baseUrl: settings.baseUrl,
        model: settings.supportModel,
        systemPrompt: '',
        userMessage: '',
        messages,
      }, (chunk) => {
        if (!controller.signal.aborted) setGenerationActivityPhase('writing')
        generated += chunk
      }, controller.signal, {
        onResponse: () => {
          if (!controller.signal.aborted) setGenerationActivityPhase('thinking')
        },
        onThoughts: appendGenerationThoughts,
        onMetadata: updateGenerationMetadata,
      })
      if (controller.signal.aborted) {
        status = 'cancelled'
        return
      }

      if (!generated.trim()) throw new Error('The summary model returned no text. The previous summary was kept.')
      await createSnapshot(summary.id, 'generation', summary.content)
      if (controller.signal.aborted) {
        status = 'cancelled'
        return
      }
      const retainGeneratedDraft = async () => {
        await createSnapshot(summary.id, 'generation', generated)
        showToast('The summary was edited during generation. Your draft is retained; the generated summary was saved in a recovery snapshot.')
      }
      if (editorContentRevisionRef.current !== startingEditorRevision) {
        await retainGeneratedDraft()
        return
      }
      const saved = await documentSaveQueueRef.current.run(summary.id, async () => {
        // Autosave and generation use the same queue. Never replace a manual
        // draft that arrived while this generated result was waiting to save.
        if (editorContentRevisionRef.current !== startingEditorRevision) return null
        const committed = await saveSummaryContent(summary.id, generated, source.sourceRevision, summary, undefined, owner.bookId)
        // Manual edits queued during this write must compare against our own
        // commit, even if they prevent installing its result in the editor.
        if (activeDocumentIdRef.current === summary.id && currentBookIdRef.current === owner.bookId) documentBaselineRef.current = committed
        return committed
      })
      if (!saved || editorContentRevisionRef.current !== startingEditorRevision) {
        await retainGeneratedDraft()
        return
      }
      const nextSummaryStates = await getSummaryStateMap(owner.bookId)
      if (editorContentRevisionRef.current !== startingEditorRevision) {
        await retainGeneratedDraft()
        return
      }

      // Persistence is safely scoped to the captured Summary. Active UI is mutated only
      // if the exact request still owns the same Book/Summary/editor screen.
      if (summaryGenerationOwnsUi(owner, summaryGenerationOwnerRef.current, {
        bookId: currentBookIdRef.current,
        documentId: activeDocumentIdRef.current,
        screen: screenRef.current,
      })) {
        activeDocumentIdRef.current = saved.id
        setActiveDocument(saved)
        storyRef.current = saved.content
        setStoryMarkdown(saved.content)
        changedSinceSnapshotRef.current = false
        setEditorRevision((revision) => revision + 1)
        setSummaryStates(nextSummaryStates)
        setSaveState('saved')
      }
    } catch (error) {
      status = controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError') ? 'cancelled' : 'error'
      if (status === 'error') showToast(error instanceof Error ? error.message : 'Summary generation stopped unexpectedly.')
    } finally {
      if (summaryGenerationOwnerRef.current?.requestId === owner.requestId) summaryGenerationOwnerRef.current = null
      if (generationAbortRef.current === controller) generationAbortRef.current = null
      finishGenerationActivity(status)
    }
  }

  function generate() {
    if (activeDocument?.type === 'summary') void runSummaryGeneration()
    else void runGeneration('generate')
  }

  function regenerate() {
    if (activeDocument?.type === 'scene' && showBeats) {
      const selected = editorRef.current?.captureSelection()
      const beat = selected && sceneBeats(selected.document).find((item) => { const passage = beatPassage(selected.document, item.block.id); return passage && selected.from >= passage.from && selected.from <= passage.to })
      // Automatic beats wrap generated prose. Keep Regenerate on the latest
      // passage there, and leave the separate beat rewrite action available.
      if (beat && !continuations.belongsToBeat(beat.block.id)) { actOnBeat(beat, 'generate'); return }
    }
    if (activeDocument?.type === 'summary') void runSummaryGeneration()
    else void runGeneration('regenerate')
  }

  function stopGeneration() {
    const controller = generationAbortRef.current ?? generationPreflightRef.current
    if (!controller) return
    setGenerationActivityPhase('stopping')
    controller.abort()
  }

  async function currentSpeechSettings() {
    const defaults = loadAiSettings()
    return currentBook ? (await getBookAiSettings(currentBook.id, defaults.favorites)).speech : resolveProfileSettings(defaultBookProfileSelections()).speech
  }

  async function dictateEditor() {
    autocomplete.cancel()
    const documentId = activeDocumentIdRef.current
    const editor = editorRef.current
    if (speechBusy || startingDictation.current || !currentBook || !documentId || !editor || activeDocument?.type === 'summary' || activeCodexArchived) return
    const owner = dictationOwner.current
    const sessionId = editor.beginDictation()
    if (!sessionId) { showToast('The editor is busy and cannot start dictation right now.'); return }
    startingDictation.current = true
    try {
      const speech = await currentSpeechSettings()
      await startSttSession(speech, {
        kind: 'editor',
        label: activeDocument?.type === 'note' ? 'Dictate into note' : 'Dictate to editor',
        isValid: () => dictationOwner.current === owner && currentBookIdRef.current === currentBook.id &&
          activeDocumentIdRef.current === documentId && editorRef.current === editor,
        onProvisional: (transcript) => { if (!editorRef.current?.updateDictation(sessionId, transcript)) throw new Error('The original editor dictation target is no longer available.') },
        onFinal: (transcript) => { if (!editorRef.current?.finishDictation(sessionId, transcript)) throw new Error('The original editor dictation target is no longer available.') },
        onCancel: () => { editorRef.current?.cancelDictation(sessionId) },
      })
    } catch (error) {
      editor.cancelDictation(sessionId)
      showToast(error instanceof Error ? error.message : 'Could not start dictation.')
    } finally { startingDictation.current = false }
  }

  async function dictateInstruction(target?: ExpandableTextInputDictationTarget) {
    autocomplete.cancel()
    const input = target?.element ?? promptRef.current
    const documentId = activeDocumentIdRef.current
    if (speechBusy || startingDictation.current || !documentId || !activeDocument || activeDocument.type === 'summary' || generationActive) return false
    if (!target) promptRef.current?.focus()
    const base = target?.value ?? instruction
    const start = target?.selectionStart ?? input?.selectionStart ?? base.length
    const end = target?.selectionEnd ?? input?.selectionEnd ?? start
    const owner = dictationOwner.current
    const targetIsValid = () => dictationOwner.current === owner && activeDocumentIdRef.current === documentId &&
      (target ? target.isValid() : Boolean(input && promptRef.current === input))
    const setTargetValue = (nextValue: string) => {
      if (!targetIsValid()) return false
      if (target) return target.setValue(nextValue)
      setInstruction(nextValue)
      return true
    }
    const render = (transcript: string) => {
      const insertion = normalizeTranscriptForInsertion(transcript, base.slice(0, start), base.slice(end))
      return { value: `${base.slice(0, start)}${insertion}${base.slice(end)}`, cursor: start + insertion.length }
    }
    startingDictation.current = true
    try {
      const speech = await currentSpeechSettings()
      // A settings read can finish after the writer has edited the prompt.
      if (!targetIsValid() || input?.value !== base) return false
      await startSttSession(speech, {
        kind: 'instruction',
        presentation: target ? 'expanded' : undefined,
        label: 'Dictate instruction',
        isValid: targetIsValid,
        onProvisional: (transcript) => {
          if (!setTargetValue(render(transcript).value)) throw new Error('The original instruction input is no longer available.')
        },
        onFinal: (transcript) => {
          const next = render(transcript)
          if (!setTargetValue(next.value)) throw new Error('The original instruction input is no longer available.')
          if (target) target.focus(next.cursor)
          else requestAnimationFrame(() => { promptRef.current?.focus(); promptRef.current?.setSelectionRange(next.cursor, next.cursor) })
        },
        onCancel: () => { setTargetValue(base) },
      })
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not start instruction dictation.'
      if (target) target.reportError(message)
      else showToast(message)
      return false
    } finally { startingDictation.current = false }
  }

  const sceneArc = activeDocument?.type === 'scene'
  const arcSavedAsBeat = Boolean(collapsedBeatPrompt && collapsedBeatPrompt === instruction)
  const generationInput = <ExpandableTextInput ref={promptRef}
    value={instruction} onChange={setInstruction}
    readOnly={sttState.target === 'instruction' && dictating}
    aria-label="generation prompt" dialogTitle="Edit generation prompt" placeholder={sceneArc ? 'Arc instructions' : undefined}
    onDictate={dictateInstruction} dictationStatus={sttState.target === 'instruction' ? sttState.status : 'idle'}
    dictationError={sttState.target === 'instruction' ? sttState.error : undefined} dictationDisabled={generationActive || (speechBusy && sttState.target === 'memo')}
    onStopDictation={stopSttSession} onCancelDictation={cancelSttSession} />
  const generationControls = (collapsed: boolean, onToggleDrawer?: () => void) => <GenerateControl focusMode={focus.active ? focusMode : undefined} sceneArc={sceneArc} hasDetails={Boolean(generationDetails)}
    autocompleteReady={Boolean(autocomplete.suggestion)} onAcceptAutocomplete={autocomplete.accept} onCancelAutocomplete={autocomplete.cancel}
    drawerCollapsed={collapsed} onToggleDrawer={onToggleDrawer}
    showBeats={showBeats} onToggleBeats={manuscriptId ? () => setBeatVisibility(!showBeats) : undefined}
    onInsertImage={activeDocument ? () => setImageInsertRequest(activeDocument.id) : undefined}
    onInsertPlaceholder={manuscriptId && !editorBusy && !placeholders.busy ? () => placeholders.open() : undefined}
    isGenerating={generationActive} phase={generationPhase} elapsedSeconds={generationElapsedSeconds} sttState={sttState}
    canUndo={editorHistory.canUndo} canRedo={editorHistory.canRedo} onOpenDetails={() => setGenerationDetailsOpen(true)}
    onVoiceMemo={sceneArc ? memo.start : undefined} speechBusy={speechBusy}
    onAlternatives={sceneArc ? continuations.show : undefined}
    onGenerate={generate} onStop={stopGeneration} onMicro={() => { void dictateEditor() }}
    onMicro2={() => { void dictateInstruction() }} onUndo={() => editorRef.current?.undo()} onRedo={() => editorRef.current?.redo()}
    onRegenerate={regenerate} onReadAloud={() => { void readCurrentDocument() }}
    readAloudDisabled={sceneArc && !lastGeneratedPassage.trim()} readAloudTitle={sceneArc ? 'Read latest generated passage' : 'Read full Codex entry'} />

  const activeScene = activeDocument?.type === 'scene'
    ? activeDocument
    : outlineEntities.find((entity) => entity.id === activeSceneId && entity.type === 'scene')
  const activeChapter = activeScene ? outlineEntities.find((entity) => entity.id === activeScene.parentId && entity.type === 'chapter') : undefined
  const activeAct = activeChapter ? outlineEntities.find((entity) => entity.id === activeChapter.parentId && entity.type === 'act') : undefined
  const summarySource = activeDocument?.type === 'summary'
    ? [...outlineEntities, ...codexEntries].find((entity) => entity.id === activeDocument.sourceEntityId)
    : undefined
  const summaryCodexSource = summarySource?.type === 'codexEntry' ? summarySource : undefined
  const documentPath = activeDocument?.type === 'note'
    ? `Notes / ${activeDocument.title}`
    : activeDocument?.type === 'codexEntry'
      ? `Codex / ${activeDocument.category} / ${activeDocument.title}`
      : activeDocument?.type === 'summary'
        ? summaryCodexSource ? `Codex / ${summaryCodexSource.title} / Summary` : `${isWorldWorkspace ? 'Codex' : 'Outline'} / ${summarySource?.title ?? 'Missing source'} / Summary`
        : isWorldWorkspace ? `World / ${currentBook?.title ?? ''}` : ['Outline', activeAct?.title, activeChapter?.title, activeDocument?.title].filter(Boolean).join(' / ')
  const backSource = articleBack && codexEntries.find(entry => sameArticle(entry, articleBack.route.source) && !isCodexEntryArchived(entry))
  const panelReference = visibleReference(reference, activeDocument, codexEntries)
  const articleCheckpoint = Boolean(articleId && timelineView?.entryId === articleId && timelineView.nonBaseline)
  const articleSharing = useWorldSharing(activeDocument?.type === 'codexEntry' ? activeDocument.worldId : undefined)
  const activeCodexArchived = activeDocument?.type === 'codexEntry' && isCodexEntryArchived(activeDocument)
  const activeSummarySourceArchived = Boolean(summaryCodexSource && isCodexEntryArchived(summaryCodexSource))
  // A refresh can replace the editor without changing the scene ID. End the
  // original recording immediately, including while permission is pending.
  useLayoutEffect(() => () => {
    const target = getSttState().target
    if (target === 'editor' || target === 'instruction') cancelSttSession()
    dictationOwner.current++
  }, [screen, uiKitOpen, currentBook?.id, activeDocument?.id, editorRevision, drafts.editorKey, activeCodexArchived, articleIssue?.kind])
  const isReferenceDocument = activeDocument?.type === 'note' || activeDocument?.type === 'codexEntry'
  const pageLabel = activeDocument?.type === 'summary' ? 'Σ' : null
  const openSummaryState = summarySource ? summaryStates[summarySource.id] ?? 'missing' : 'missing'
  const summaryContextIndicator = summaryCodexSource
    ? isCodexEntryArchived(summaryCodexSource)
      ? 'AI context · Archived'
      : summaryCodexSource.preferSummaryForContext
        ? openSummaryState === 'current' ? 'AI context · Summary preferred' : `AI context · Full entry · summary ${openSummaryState === 'missing' ? 'missing' : 'outdated'}`
        : 'AI context · Full entry'
    : ''
  const triggerConflicts = activeDocument?.type === 'codexEntry' ? codexTriggerConflicts(activeDocument, codexTriggerDraft.split(/\r?\n/), triggerOwnerEntries) : []
  const triggerValidationMessage = triggerConflicts.length ? triggerConflicts.map(conflict => `“${conflict.trigger}” is already used in “${conflict.title}”.`).join(' ') : codexTriggerError
    const contextType: GenerationContextType = screen === 'chat' || (screen === 'images' && imageReturnScreen === 'chat') || (screen === 'settings' && (returnScreen === 'chat' || (returnScreen === 'images' && imageReturnScreen === 'chat'))) ? 'chat' : activeDocument?.type === 'codexEntry' ? 'codex' : activeDocument?.type === 'note' ? 'note' : 'scene'
  const autotitleOverlay = autotitle && <AutotitlePanel state={autotitle} onAccept={() => { void acceptAutotitle() }} onRegenerate={() => { void regenerateAutotitle() }} onStop={stopAutotitle} onCancel={() => { autotitleAbortRef.current?.abort(); setAutotitle(null) }} />
  const workspaceToast = toast && !toastOutsideChat && <Toast fixed key={toast.id} variant={toast.variant} title={toast.title} onDismiss={() => setToast(null)}>{toast.message}</Toast>

  const characterTimeline = useCharacterTimeline({
    bookId: currentBook?.type === 'book' ? currentBook.id : undefined, document: activeDocument, sceneId: activeSceneId,
    disabled: editorBusy || Boolean(articleIssue || (activeDocument?.type === 'codexEntry' && triggerValidationMessage)),
    prepare: async () => {
      const current = captureEditorTransition()
      await prepareBookExport()
      if (manuscript.current?.querySelector('.codex-entry-title__input')) throw new Error('Finish editing the title before opening the timeline.')
      if (!current() || screenRef.current !== 'editor') return false
      setRightOpen(false)
      return true
    },
    report: showToast, openLocal: scene => loadDocument(scene),
    openRelated: event => openBook(event.bookId, event.sceneId, { timelineEvent: event }),
  })
  const responseToast = currentBook && !focus.active &&
    <ChatResponseToast key={`chat-ready-${currentBook.id}`} bookId={currentBook.id} onOpen={openReadyChat} />

  const inMedia = screen === 'images' || (screen === 'settings' && returnScreen === 'images')
  const visit = mediaDraft.visit
  const mediaTab = inMedia && visit ? mediaTabLabels[visit.state.tab] : undefined
  const surface = leftOpen ? 'Settings' : uiKitOpen ? 'UI Kit' : screenLabels[screen]
  useLayoutEffect(() => {
    document.title = screen === 'images' && mediaTab ? `Arc · Media · ${mediaTab}` : `Arc · ${surface}`
  }, [screen, surface, mediaTab])
  useLayoutEffect(() => {
    if (!inMedia) mediaOrigin.current = undefined
  }, [inMedia])
  const exitMedia = () => {
    const passage = mediaOrigin.current
    if (passage) void openMediaScene(passage, passage)
    else setScreen(imageReturnScreen)
  }
  useMediaNavigation(inMedia, () => {
    if (screen === 'settings') {
      settingsPanelRef.current?.requestLeave(() => setScreen('images'))
      return true
    }
    if (visit?.state.fromGallery) {
      mediaDraft.update({ ...visit.state, fromGallery: false, tab: 'gallery' })
      return true
    }
    // Keep the browser entry until the async scene read has succeeded.
    if (mediaOrigin.current) { exitMedia(); return true }
    return false
  }, exitMedia)

  const settingsScreen = screen === 'settings' && <AiSettingsScreen panelRef={settingsPanelRef} initialTab={settingsInitialTab}
    initialProfileId={settingsInitialProfileId}
    mediaReturn={mediaTab}
    onLastBook={lastBook ? () => { void returnToLastBook() } : undefined}
    lastBookTitle={lastBook?.title}
    ownerKind={isWorldWorkspace ? 'world' : 'book'}
    book={returnScreen === 'home' || (returnScreen === 'images' && imageReturnScreen === 'home') || !currentBook ? undefined : { id: currentBook.id, title: currentBook.title, contextType, currentDocumentId: activeDocument?.id, currentDocumentText: storyMarkdown, alternateDraft: drafts.alternate, visualNovelDraftId: playable?.id, insertionPosition: storyMarkdown.length, promptValues: toBookPromptValues(currentBook, seriesList), chatId: contextType === 'chat' ? activeChatId || undefined : undefined, ...(activeDocument?.type === 'summary' ? { currentSummary: { id: activeDocument.id, sourceEntityId: activeDocument.sourceEntityId, sourceType: activeDocument.sourceType, content: activeDocument.content } } : {}) }}
    onHome={() => setScreen('home')}
    onBack={() => setScreen(returnScreen)}
    onSaved={(settings) => {
      if (returnScreen === 'home' || (returnScreen === 'images' && imageReturnScreen === 'home')) setAiReady(textAiIsConfigured(forTextRole(settings, 'main')))
    }}
  />
  if (settingsScreen && !inMedia) return <>{responseToast}{settingsScreen}</>

  if (uiKitOpen) return <UiKitScreen onHome={() => { setUiKitOpen(false); setRightOpen(false); setScreen('home') }} />

  // Leave the original editor or conversation mounted and inert behind Media.
  // This keeps the CodeMirror selection, scroll position and unsent Chat input.
  const mediaSurface = inMedia && visit && (settingsScreen
    ? <div className="media-profile-screen">{settingsScreen}</div>
    : <ImageWorkspace queue={mediaQueue} key={visit.bookId ?? 'library'} bookId={visit.bookId}
        initialCharacter={studioEntry.current} onStudioOpened={() => { studioEntry.current = undefined }}
        bookTitle={visit.bookId ? currentBook?.title : undefined}
        onOpenScene={sessionBookId && visit.bookId === sessionBookId ? target => { void openMediaScene(target) } : undefined}
        onCreateScene={sessionBookId && visit.bookId === sessionBookId ? target => mediaDraft.update(prepareSceneDraft(visit.state, target)) : undefined}
        onKeepBoth={visit.conflict ? mediaDraft.keepBoth : undefined}
        storageError={visit.error} state={visit.state} onStateChange={mediaDraft.update}
        onBack={exitMedia} onSettings={(kind = 'image') => { void openSettings('images', 'images', kind) }} />)

  const origin = screen === 'images' || screen === 'settings' ? imageReturnScreen : screen
  if (origin === 'home') return (
    <>{responseToast}{mediaSurface}<main inert={inMedia} className="library-screen">
      {autotitleOverlay}
      {workspaceToast}
      <header className="library-top"><div className="arc-brand"><Feather aria-hidden="true" /> ARC</div><IconButton className="ui-kit-entry" type="button" onClick={() => setUiKitOpen(true)} aria-label="Open UI Kit" title="UI Kit"><Palette aria-hidden="true" /></IconButton><IconButton className="image-destination-button" type="button" onClick={() => { void openImages('home') }} aria-label="Open Media" title="Media"><ImageIcon aria-hidden="true" /><ImageActivityBadge active={activeImageJobs} review={reviewImageJobs} attention={attentionImageJobs} /></IconButton><IconButton type="button" onClick={() => openSettings('home')} aria-label="Open default settings"><Settings2 aria-hidden="true" /></IconButton></header>
      <section className="library-content">
        <div className="library-title library-navigation">
          <h1>Library</h1>
          <Tabs label="Library" value={libraryTab} onChange={setLibraryTab} items={[
            { value: 'books', label: 'Books', icon: <BookOpenText aria-hidden="true" />, id: 'books-tab', panelId: 'books-panel' },
            { value: 'worlds', label: 'Worlds', icon: <Globe2 aria-hidden="true" />, id: 'worlds-tab', panelId: 'worlds-panel' },
          ]} />
        </div>
        {libraryState === 'loading' && <div className="library-storage-status" role="status"><p>Loading your books…</p>{librarySlow && <><p>Storage is taking longer to open. Close other tabs or windows of this app so a pending update can finish. Keep this tab open and do not clear browser data.</p><button type="button" onClick={() => window.location.reload()}>Reload app</button></>}</div>}
        {libraryError && <div className="library-storage-status" role="alert"><strong>{libraryState === 'error' ? 'Your library could not be loaded' : 'Your books loaded, but series information could not be updated'}</strong><p>{libraryError}</p><p>Keep your browser data. This error does not mean your books were deleted.</p><button type="button" onClick={retryLibrary}>Retry loading books</button><button type="button" onClick={() => window.location.reload()}>Reload app</button></div>}
        <div role="tabpanel" id="books-panel" aria-labelledby="books-tab" hidden={libraryTab !== 'books'}>
          {libraryTab === 'books' && <>
            {libraryState === 'ready' && lastBook && <ContinueWriting key={lastBook.id} book={lastBook} lastDocumentId={lastBookLocation?.documentId} onContinue={sceneId => {
              void openBook(lastBook.id, sceneId, { focusScene: true }).catch(error => showToast(error instanceof Error ? error.message : 'Could not open the last scene.'))
            }} />}
            <div className="library-primary-action"><Button variant="primary" size="large" aria-label="New book" disabled={libraryState !== 'ready' || creatingBook} onClick={() => { void makeBook() }} leadingIcon={<Plus aria-hidden="true" />}>{creatingBook ? 'Creating…' : 'New book'}</Button></div>
            {!aiReady && <div className="setup-warning"><Bot aria-hidden="true" /><div><strong>Text AI is not set up</strong><p>Choose a provider and models before using generation or chat.</p></div><button type="button" onClick={() => openSettings('home')}>Set up AI <ChevronRight aria-hidden="true" /></button></div>}
            {libraryState === 'ready' && !bookList.length && <p>No Books yet. Create a new book or import a backup.</p>}
            <div className="library-import-actions"><BookBackupImport onImported={importedBook} /><LocalBookSync books={bookList} beforeSync={prepareBookExport} onConfigure={() => openSettings('home', 'sync')} onRemoteApplied={importedBook} /><CloudBookImport onImported={importedBook} /></div>
            <div className="library-grid">{bookList.map((book, index) => <article className="library-book-card" key={book.id}>
              <button type="button" className="library-book" onClick={() => { void openBook(book.id).catch((error) => showToast(error instanceof Error ? error.message : 'Could not open the book.')) }}><i className={`mock-cover ${['tide', 'orchard', 'fires'][index % 3]}`}>{book.title.slice(0,1)}</i><span><small>{formatSeries(book, seriesList)}</small><strong>{book.title}</strong><em>{formatEdited(book.updatedAt)}</em></span></button>
              <div className="library-book-actions"><IconButton className="library-book-action autotitle-trigger" variant="ghost" onClick={() => { void startAutotitle(book) }} aria-label={`Autotitle ${book.title}`} title="Autotitle"><WandSparkles aria-hidden="true" /></IconButton><IconButton className="library-book-action" variant="ghost" onClick={() => { void editBookTitle(book) }} aria-label={`Rename ${book.title}`}><Pencil aria-hidden="true" /></IconButton><IconButton className="library-book-action" variant="danger" onClick={() => { void removeBook(book) }} aria-label={`Delete ${book.title}`}><Trash2 aria-hidden="true" /></IconButton></div>
            </article>)}</div>
          </>}
        </div>
        <div role="tabpanel" id="worlds-panel" aria-labelledby="worlds-tab" hidden={libraryTab !== 'worlds'}>
          {libraryTab === 'worlds' && libraryState === 'ready' && <WorldsHomeSection onOpen={openWorldBuilding} onConfigure={() => openSettings('home', 'sync')} />}
        </div>
      </section>
    </main></>
  )

  const editingArticle = origin === 'editor' && Boolean(articleId)
  const showArticleRecovery = editingArticle && saveFailed && !articleIssue
  function closeDraftCopy() {
    const position = recoveredDraft?.position
    setRecoveredDraft(null)
    // Let the dialog release focus before restoring the writer's selection.
    if (position && articleId) requestAnimationFrame(() => {
      if (screenRef.current === 'editor' && activeDocumentIdRef.current === articleId && !articleIssueRef.current) {
        restoreArticlePosition(position, editorRef.current, manuscript.current, pinned)
      }
    })
  }
  function revealArticleSaveIssue() {
    const issue = workspaceRef.current?.querySelector<HTMLElement>('.article-save-issue')
    issue?.focus({ preventScroll: true })
    issue?.scrollIntoView({ block: 'start' })
  }
  const saveLabel = saveState === 'loading' ? 'Loading' : saveState === 'saving' ? 'Saving' : saveFailed ? 'Save failed' : 'Saved'

  return (
    <>
    {responseToast}
    {mediaSurface}
    {characterTimeline.dialog}
    {currentBook?.type === 'book' && planContent?.bookId === currentBook.id &&
      <BookPlan key={currentBook.id} visible={origin === 'plan'} book={currentBook} entities={planContent.structural}
        entries={planContent.codexEntries} summaries={planContent.sceneSummaries} summaryStates={planContent.summaryStates}
        onBack={() => setScreen('editor')} onOpenScene={scene => loadDocument(scene)}
        onCreateChapter={async (title, parentId = currentBook.id) => {
          await createStructuralEntity('chapter', currentBook.id, parentId, title)
          await refreshAfterPlanChange(currentBook.id)
        }}
        onCreateScene={async (chapterId, description, afterSceneId) => {
          await createPlannedScene(currentBook.id, chapterId, description, afterSceneId)
          await refreshAfterPlanChange(currentBook.id)
        }}
        onSaveThread={(thread, previous) => savePlanChange(currentBook.id, () => savePlotThread(currentBook.id, thread, previous))}
        onSaveThreadLinks={(scene, links) => savePlanChange(scene.bookId, () => saveThreadLinks(scene, links))}
        onSavePlan={savePlan} onMoveScene={placeOutlineScene} />}
    {origin === 'plan' && workspaceToast}
    {origin !== 'plan' && <main inert={inMedia} ref={workspaceRef} data-article-editor={editingArticle || undefined} data-focus-mode={focus.active || undefined} className={`workspace-screen ${leftOpen ? 'settings-open' : ''} ${isWorldWorkspace ? 'world-building' : ''} ${origin === 'chat' ? 'chat-active' : ''}`}>
      <header className="floating-controls">
        <div className="floating-control-group" inert={focus.active}><IconButton type="button" onClick={() => openSettings(origin)} aria-label={isWorldWorkspace ? 'Open current World settings' : 'Open current book settings'} title={isWorldWorkspace ? 'World settings' : 'Book settings'}><PanelLeftOpen aria-hidden="true" /></IconButton><IconButton className="image-destination-button" type="button" onClick={() => { void openImages(origin) }} aria-label="Open Media" title="Media"><ImageIcon aria-hidden="true" /><ImageActivityBadge active={activeImageJobs} review={reviewImageJobs} attention={attentionImageJobs} /></IconButton>
          {origin === 'editor' && currentBook?.type === 'book' && <IconButton aria-label="Open book plan" title="Book plan" onClick={() => { void openBookPlan() }}><ListTree /></IconButton>}
          {(origin === 'chat' || activeDocument?.type === 'codexEntry') && activeSceneId &&
            lastDraft.current?.bookId === currentBook?.id && lastDraft.current?.sceneId === activeSceneId &&
            lastDraft.current.format === 'visualNovel' &&
            <IconButton aria-label="Return to Visual Novel" title="Return to Visual Novel" onClick={() => {
              if (toast?.variant === 'success') setToast(null)
              void loadScene(activeSceneId)
            }}><CornerUpLeft /></IconButton>}
          {focus.enter && <IconButton aria-label="Enter focus mode" onPointerDown={event => event.preventDefault()} onClick={() => {
            editorRef.current?.focus()
            focus.enter?.()
          }}><Focus /></IconButton>}
        </div>
        {playable && !saveWarning && origin === 'editor'
          ? <div className="vn-draft-menu" inert={leftOpen || rightOpen || Boolean(drafts.sheet)}>{drafts.selector}</div>
          : showArticleRecovery ? <div className="save-state error article-save-failure">
              <div title={syncStatus.message || 'Copy your draft before reloading if the save still fails.'}>
                <strong role="alert" aria-label="Article save failed">
                  Save failed{syncStatus.label && <small>{syncStatus.label}</small>}
                </strong>
                <Button size="small" variant="primary" disabled={saveState === 'retrying'} aria-busy={saveState === 'retrying'}
                  onPointerDown={event => event.preventDefault()} onClick={retryArticleSave}>Retry save</Button>
                <Button size="small" aria-haspopup="dialog" onPointerDown={event => event.preventDefault()}
                  onClick={() => setRecoveredDraft({ kind: 'article', content: storyRef.current,
                    position: captureArticlePosition(editorRef.current, manuscript.current, pinned) })}>Recover draft</Button>
              </div>
            </div>
          : <span inert={focus.active && !focusMode.keepSaveIndicator && !saveWarning} role={saveWarning ? 'alert' : undefined}
              className={`save-state ${saveState} ${syncStatus.state === 'conflict' ? 'sync-conflict-state' : ''}`}
              title={syncStatus.message || (saveState === 'error' ? 'Local save failed. Your current editor text remains in memory.' : undefined)}>
              <i /> {editingArticle && saveState === 'error'
                ? <button type="button" className="article-save-link" onClick={revealArticleSaveIssue}>{saveLabel}</button>
                : saveLabel}{syncStatus.label ? ` · ${syncStatus.label}` : ''}
            </span>}
        {manuscriptId && writingSession && uiSettings.showSessionWordCount !== false && (!focus.active || focusMode.keepWordCount) && !saveWarning &&
          <SessionWordCount key={manuscriptId} tracker={writingSession} includeAI={uiSettings.includeAIWords === true}
            sceneId={manuscriptId} markdown={storyMarkdown} mainMarkdown={drafts.alternate ? activeDocument?.content ?? '' : undefined} outline={outlineEntities} />}
        <ChatWorkspaceButton bookId={currentBook?.id ?? ''} world={isWorldWorkspace} focused={focus.active} onOpen={() => setRightOpen(true)} />
      </header>

      {workspaceToast}
      <TtsStatusBar />
      <SttStatusBar />
      {memo.confirmation}

      {articleIssue && articleIssue.documentId === activeDocument?.id && <section className={articleId ? 'article-save-issue' : undefined} tabIndex={articleId ? -1 : undefined} role="alert" aria-label={articleIssue.kind === 'access'
        ? documentLabel === 'article' ? 'Article access lost' : 'Document unavailable'
        : documentLabel === 'article' ? 'Article save conflict' : 'Document save conflict'}>
        <strong>This {documentLabel} {articleIssue.kind === 'access' ? 'is no longer available in this workspace.' : 'was changed by another editor.'}</strong>
        <p>Your unsaved Markdown remains here. Recover it for copying before discarding or reloading; automatic saves are paused.</p>
        <Button onClick={() => setRecoveredDraft({ kind: activeDocument.type === 'codexEntry' ? 'article' : activeDocument.type, content: storyRef.current })}>Recover draft</Button>
        {articleIssue.kind === 'conflict' ? <Button onClick={() => { void reloadLatestArticle() }}>Reload latest {documentLabel}</Button> : <Button onClick={() => {
          setRecoveredDraft({ kind: activeDocument.type === 'codexEntry' ? 'article' : activeDocument.type, content: storyRef.current })
          bookRefreshIntentRef.current.invalidate(); editorContentRevisionRef.current += 1
          activeDocumentIdRef.current = null; documentBaselineRef.current = null
          articleIssueRef.current = null; setArticleIssue(null)
          setActiveDocument(null); setCurrentArticleId(null)
          changedSinceSnapshotRef.current = false; storyRef.current = ''; setStoryMarkdown(''); setSaveState('saved')
        }}>Close unavailable {documentLabel}</Button>}
      </section>}
      {recoveredDraft && (recoveredDraft.position ?
        <IllustrationModal title="Recovered article draft" onClose={closeDraftCopy}
          footer={<Button onClick={closeDraftCopy}>Close draft recovery</Button>}>
          <label className="article-draft-copy">Copy this Markdown before reloading.
            <textarea aria-label="Unsaved article draft" readOnly value={recoveredDraft.content} />
          </label>
        </IllustrationModal>
        : <section className={recoveredDraft.kind === 'article' ? 'article-recovery' : undefined} role="dialog" aria-label={`Recovered ${recoveredDraft.kind} draft`}>
          <h2>Unsaved {recoveredDraft.kind} draft</h2><p>Copy this Markdown to keep it.</p>
          <textarea aria-label={`Unsaved ${recoveredDraft.kind} draft`} readOnly value={recoveredDraft.content} />
          <Button onClick={() => setRecoveredDraft(null)}>Close draft recovery</Button>
        </section>)}

      {generationDetailsOpen && generationDetails && <GenerationDetailsDialog details={generationDetails} elapsedSeconds={generationElapsedSeconds} onClose={() => setGenerationDetailsOpen(false)} />}
      {loreMention && <LoreMentionPopover state={loreMention} onClose={() => setLoreMention(null)} onSelect={previewReference} />}
      {autotitleOverlay}
      {origin === 'editor' && !playable && currentBook && activeDocument && ['scene', 'note', 'codexEntry'].includes(activeDocument.type) && !activeCodexArchived && !generationActive && !quickTool && !beatRewrite && !placeholders.busy && !discussion && selectedProse?.documentId === activeDocument.id && <SelectionTools
        allowVoice={Boolean(manuscriptId && !editorBusy)}
        captureIllustration={manuscriptId && sessionBookId && !editorBusy && !drafts.busy && !articleIssue && selectedProse.selection.snapshot.text.trim() ? captureIllustration : undefined}
        onAsk={manuscriptId && !editorBusy ? askChat : undefined} onConvertPlaceholder={manuscriptId && !editorBusy ? placeholders.convert : undefined} selection={selectedProse.selection} open={(tool) => setQuickTool({ tool, capture: { alternateDraft: drafts.alternate, bookId: currentBook.id, book: toBookPromptValues(currentBook, seriesList), document: { ...activeDocument }, snapshot: selectedProse.selection.snapshot } })} />}
      {placeholders.sheet}
      {discussion && manuscriptId === discussion.sceneId && currentBook?.id === discussion.bookId && <DiscussionPicker bookId={discussion.bookId}
        onChoose={id => openChat(id, undefined, false, discussion)} onClose={() => setDiscussion(undefined)} />}
      {quickTool?.tool.kind === 'voice' && manuscriptId === quickTool.capture.document.id && currentBook?.id === quickTool.capture.bookId &&
        <CharacterVoiceSheet capture={quickTool.capture} editor={editorRef} source={storyMarkdown}
          isCurrent={() => activeDocumentIdRef.current === manuscriptId && currentBookIdRef.current === quickTool.capture.bookId &&
            !generationPreflightRef.current && !generationAbortRef.current && !dictating}
          close={() => setQuickTool(null)} />}
      {quickTool?.tool.kind === 'synonyms' && activeDocument?.id === quickTool.capture.document.id && currentBook?.id === quickTool.capture.bookId && <SynonymsDialog key={`${quickTool.capture.document.id}-${quickTool.capture.snapshot.revision}`} capture={quickTool.capture} apply={(text) => Boolean(editorRef.current?.replaceRange(quickTool.capture.snapshot, text, false, 'ai'))} close={() => setQuickTool(null)} />}
      {quickTool?.tool.kind === 'rewrite' && activeDocument?.id === quickTool.capture.document.id && currentBook?.id === quickTool.capture.bookId && <QuickRewriteDialog key={`${quickTool.tool.id}-${quickTool.capture.snapshot.revision}`} tool={quickTool.tool} capture={quickTool.capture} apply={(text) => Boolean(editorRef.current?.replaceRange(quickTool.capture.snapshot, text, false, 'ai'))} close={() => setQuickTool(null)} />}
      {beatMenu && manuscriptId && showBeats && !editorBusy && !focus.active &&
        <ActionMenu title="scene beat" open externalTrigger={beatMenu.trigger} onToggle={closeBeatMenu} onClose={closeBeatMenu} actions={[
          { label: 'Edit beat', icon: <Pencil />, onSelect: () => editBlock(beatMenu.item) },
          ...(beatMenu.state === 'broken' ? [] : [{
            label: beatMenu.state === 'linked' ? 'Regenerate prose' : 'Generate prose',
            icon: beatMenu.state === 'linked' ? <RefreshCw /> : <WandSparkles />,
            onSelect: () => actOnBeat(beatMenu.item, 'generate'),
          }]),
          { label: 'Link selected prose', icon: <Link2 />, onSelect: () => actOnBeat(beatMenu.item, 'rebind', beatMenu.selection) },
          { label: 'Remove beat', icon: <Trash2 />, danger: true, onSelect: () => actOnBeat(beatMenu.item, 'remove', beatMenu.selection) },
        ]} />}
      {beatRewrite && currentBook && activeDocument?.type === 'scene' && beatRewrite.documentId === activeDocument.id && <ProseRewriteDialog key={`${activeDocument.id}-${beatRewrite.snapshot.revision}`} title={beatRewrite.snapshot.text.trim() ? 'Regenerate scene beat' : 'Generate scene beat'} original={beatRewrite.snapshot.text} instruction={beatRewrite.instruction} instructionReadOnly autoStart generate={(instruction, chunk, signal, onRequest) => generateSceneBeat({ alternateDraft: drafts.alternate, bookId: currentBook.id, book: toBookPromptValues(currentBook, seriesList), scene: activeDocument, source: beatRewrite.snapshot.document, from: beatRewrite.snapshot.from, to: beatRewrite.snapshot.to, instruction }, chunk, signal, onRequest)} apply={(text) => {
        const { snapshot } = beatRewrite
        const { beforeSeparator, afterSeparator } = sceneLineSeparators(snapshot.document, snapshot.from, snapshot.to)
        return Boolean(editorRef.current?.replaceRange(snapshot, beforeSeparator + text.trim() + afterSeparator, false, 'ai'))
      }} close={() => setBeatRewrite(null)} />}

      {origin === 'editor' && currentBook?.type === 'book' && activeDocument?.type === 'scene' && playable ?
        <section className="vn-workspace" aria-label="Visual Novel" inert={leftOpen || rightOpen || Boolean(drafts.sheet)}>
          {saveWarning && drafts.selector}
          <VisualNovelScene key={JSON.stringify([sceneDraftKey(activeDocument, playable.id), playerImportRevision])}
            book={currentBook} scene={activeDocument} draftId={playable.id} registerFlush={registerPlayerSave}
            onOpenBookSettings={() => { setRightTab('book'); setRightOpen(true) }}
            onOpenBookChat={() => { setChatPanel('list'); setRightTab('chat'); setRightOpen(true) }}
            onCreateCharacter={() => { void addCodexEntry() }}
            onOpenCodex={entryId => { setRightTab('codex'); void openArticle(entryId) }}
            onNewDraft={() => drafts.open(activeDocument, 'visualNovel')} />
        </section> :
      origin === 'editor' ? <div className={pinned ? 'writing-surfaces is-pinned' : 'writing-surfaces'}>
        {panelReference && <ReferencePanel reference={panelReference} pinned={pinned} onPinnedChange={pinReference}
          linked={Boolean(panelReference.link)} placeholder={panelReference.placeholder} onClose={closeReference}
          onOpen={() => {
            if (panelReference.link) void followArticleLink(panelReference.entryId)
            else { closeReference(); void loadDocument(panelReference.entryId) }
          }} />}
        <article ref={manuscript} data-typewriter={typewriterSpace} className={`story-editor ${isReferenceDocument ? 'story-editor--reference' : ''}`}>
        {activeDocument?.type === 'scene' && visit?.bookId === sessionBookId && visit?.state.gallery.storyboard?.anchor === activeDocument.id &&
          <Button className="storyboard-return" variant="ghost" size="large" leadingIcon={<CornerUpLeft />} onClick={() => { void openImages('editor') }}>Return to storyboard</Button>}
        {pageLabel && <small className="page-number">{pageLabel}</small>}
        {(!isWorldWorkspace || activeDocument) && <p className="document-path">{documentPath || 'No document selected'}</p>}{drafts.selector}
        {activeDocument?.type === 'scene' && currentBook && <><CodexEntryTitle key={`title-${activeDocument.id}`} kind="scene" headingClassName="scene-title" title={activeDocument.title} readOnly={false} disabled={generationActive || articleIssue?.documentId === activeDocument.id} onSave={title => saveDocumentTitle(activeDocument, title)} /><SceneWritingSettings key={activeDocument.id} scene={activeDocument} book={toBookPromptValues(currentBook, seriesList)} disabled={generationActive} onSave={async (patch, before) => {
          const id = activeDocument.id
          await applyChatManagementChange(currentBook.id, id, { kind: 'scene_metadata', patch, before })
          if (activeDocumentIdRef.current === id) setActiveDocument((current) => current?.id === id ? { ...current, ...patch } : current)
        }} /></>}
        {articleBack && backSource && sameArticle(activeDocument ?? undefined, articleBack.route.target) &&
          <Button className="codex-article-back" variant="ghost" size="small" leadingIcon={<CornerUpLeft />}
            onClick={() => { void followArticleLink(backSource.id, articleBack) }}>
            {activeDocument?.worldId && !backSource.worldId ? 'Back to previous article' : `Back to ${backSource.title}`}
          </Button>}
        {activeDocument?.type === 'codexEntry' && <div className="codex-article-context">
          <LoreTypeSelect label="Category" ownerId={activeDocument.bookId} disabled={activeCodexArchived}
            value={activeDocument.typeId ?? activeDocument.category} onChange={id => { void changeCodexCategory(id) }} />
          <ArticleOwner key={activeDocument.id} entry={activeDocument} sharing={articleSharing} archived={activeCodexArchived} />
          {activeCodexArchived ? <span>Archived</span> : activeDocument.codexStatus === 'draft' && <span>Draft</span>}
        </div>}
        {(activeDocument?.type === 'note' || activeDocument?.type === 'codexEntry') && <div className={`document-titlebar ${activeCodexArchived ? 'archived' : ''}`}>
          {activeDocument.type === 'codexEntry' ? <CodexIllustration key={activeDocument.id} entry={activeDocument} readOnly={activeCodexArchived} actions={<>
            {activeCodexArchived && <Button size="small" variant="secondary" leadingIcon={<ArchiveRestore />} onClick={() => { void restoreCodex(activeDocument) }}>Restore</Button>}
            {!activeCodexArchived && <IconButton className="document-icon-action autotitle-trigger" variant="secondary" onClick={() => { void startAutotitle(activeDocument) }} aria-label={`Rename ${activeDocument.title} with AI`} title="Rename with AI"><WandSparkles /></IconButton>}
            <SummaryIcon state={summaryStates[activeDocument.id] ?? 'missing'} kind="codex" onOpen={() => { void openSummary(activeDocument) }} />
          </>}><CodexEntryTitle key={activeDocument.id} title={activeDocument.title} readOnly={activeCodexArchived}
            disabled={generationActive || articleIssue?.documentId === activeDocument.id}
            onEditRequested={newWorldArticleId === activeDocument.id ? () => setNewWorldArticleId(undefined) : undefined}
            onEnter={isWorldWorkspace ? () => {
              if (activeDocumentIdRef.current === activeDocument.id) editorRef.current?.focus()
            } : undefined}
            onSave={title => saveDocumentTitle(activeDocument, title)} /></CodexIllustration> : <><div><small>Note</small><CodexEntryTitle key={activeDocument.id} kind="note" title={activeDocument.title} readOnly={false} disabled={generationActive || articleIssue?.documentId === activeDocument.id} onSave={title => saveDocumentTitle(activeDocument, title)} /></div><div className="document-title-actions"><IconButton className="document-icon-action autotitle-trigger" variant="secondary" onClick={() => { void startAutotitle(activeDocument) }} aria-label={`Autotitle ${activeDocument.title}`} title="Autotitle"><WandSparkles /></IconButton></div></>}
        </div>}
        {activeDocument?.type === 'note' && activeDocument.sourceChat && <NoteSourceLink key={activeDocument.id} note={activeDocument}
          onOpen={source => { void openChat(source.chatId, undefined, false, source) }} />}
        {activeDocument?.type === 'note' && <NoteRoleControls key={`note-roles-${activeDocument.id}`} note={activeDocument} onChange={updated => { setActiveDocument(current => current?.id === updated.id ? { ...current, useAsChatSkill: updated.useAsChatSkill, useAsCodexTemplate: updated.useAsCodexTemplate, compatibleLoreTypeIds: updated.compatibleLoreTypeIds } : current); void reloadBookContent(updated.bookId) }} />}
        {activeDocument?.type === 'codexEntry' && currentBook && <section className="codex-article-tools" aria-label="Article tools" key={`${currentBook.id}:${activeDocument.id}`}>
          <ArticleDetails entry={activeDocument} sharing={articleSharing} archived={activeCodexArchived} disabled={generationActive}
            checkpoint={articleCheckpoint} triggers={codexTriggerDraft} error={triggerValidationMessage}
            onChange={value => { setCodexTriggerDraft(value); setCodexTriggerError('') }} onSave={value => { void saveCodexTriggers(value) }}>
            {!activeCodexArchived && <Checkbox className="codex-summary-preference" label="Prefer summary for AI context"
              description={codexSummaryPolicyText(activeDocument, summaryStates[activeDocument.id] ?? 'missing')}
              disabled={generationActive} checked={activeDocument.preferSummaryForContext === true}
              onChange={event => { void changeCodexSummaryPreference(event.target.checked) }} />}
            <CharacterVoiceProfile ownerId={currentBook.id} entry={activeDocument} hidden={articleCheckpoint}
              disabled={generationActive || articleIssue?.documentId === activeDocument.id}
              onBeforeChange={beforeWorldCodexChange} onRefresh={refreshWorldCodexWorkspace} />
            <VisualReferences workspaceId={currentBook.id} entryId={activeDocument.id}
              readOnly={activeCodexArchived || generationActive} onBeforeChange={beforeWorldCodexChange} />
            {currentBook.type === 'book' && studioCharacter(activeDocument) &&
              <Button size="large" leadingIcon={<ImageIcon />} onClick={event => {
                event.currentTarget.closest('dialog')?.close()
                void openImages('editor', { character: activeDocument.id })
              }}>Character Studio</Button>}
            {!isWorldWorkspace && <RoleplayParticipant entry={activeDocument} bookId={currentBook.id} disabled={generationActive} onBeforeChange={beforeWorldCodexChange} onRefresh={refreshWorldCodexWorkspace} onStart={() => { void beforeWorldCodexChange().then(() => setCharacterSetupEntry(activeDocument.id)).catch(error => showToast(error.message)) }} />}
            {currentBook.type === 'book' && <CodexTimeline onShowTimeline={characterTimeline.open} timelineDisabled={characterTimeline.disabled} bookId={currentBook.id} entry={activeDocument} currentSceneId={activeSceneId || undefined} disabled={generationActive} onBeforeChange={beforeWorldCodexChange} onRefresh={refreshWorldCodexWorkspace} onViewChange={nonBaseline => setTimelineView({ entryId: activeDocument.id, nonBaseline })} />}
          </ArticleDetails>
          <ArticleLinks key={activeDocument.id} entry={activeDocument} content={storyMarkdown} entries={codexEntries} disabled={generationActive || activeCodexArchived}
            onPreview={entry => { void previewReference(entry, articleRoute(currentBook, activeDocument, entry)) }}
            onOpen={id => { void followArticleLink(id) }} onInsert={markdown => {
              const selection = editorRef.current?.captureSelection?.()
              if (selection) { editorRef.current?.replaceRange(selection, markdown); return }
              handleStoryChange(storyRef.current + markdown)
            }}>
            <CodexDependenciesMetadata source={activeDocument} entries={codexEntries} edges={codexDependencies} readOnly={activeCodexArchived} onAdd={(targetId) => addCodexDependency(activeDocument.id, targetId)} onUpdate={changeCodexDependency} onRemove={deleteCodexDependency} onOpen={(entryId) => { void loadDocument(entryId) }} />
          </ArticleLinks>
          {!activeCodexArchived && <CodexTemplates bookId={currentBook.id} targetId={activeDocument.id}
            typeId={activeDocument.typeId ?? activeDocument.category} body={storyMarkdown} editor={editorRef} disabled={generationActive} />}
        </section>}
        {activeDocument?.type === 'summary' && summaryContextIndicator && <div className="summary-context-indicator">{summaryContextIndicator}</div>}
        {activeDocument && currentBook && ['scene', 'note', 'codexEntry'].includes(activeDocument.type) && !activeCodexArchived && <EditorBlocks key={`blocks-${activeDocument.id}`} bookId={activeDocument.bookId} editor={editorRef} disabled={generationActive} onEditRequestHandled={() => setBlockEditRequest(null)} insertImage={imageInsertRequest === activeDocument.id} onInsertHandled={() => setImageInsertRequest(null)} editRequest={blockEditRequest?.documentId === activeDocument.id && blockEditRequest.snapshot.document === storyMarkdown ? blockEditRequest : null} />}
        <div {...focus.manuscriptProps} hidden={articleCheckpoint}>{activeDocument ? <MarkdownEditor article={activeDocument.type === 'codexEntry'} typewriterPosition={followTyping ? typewriterSpace : undefined} onTypingActivity={focus.onTypingActivity} key={`${activeDocument.id}-${editorRevision}`} ref={editorRef}
                onPlaceholder={manuscriptId ? placeholders.open : undefined} onPlaceholderReplay={drafts.alternate ? undefined : placeholders.replay} onPlaceholderError={showToast}
                resumeSceneId={activeDocument.type === 'scene' ? activeDocument.id : undefined} draftPositionId={drafts.editorKey}
                historyKey={`${currentBook?.id}:${drafts.editorKey ?? activeDocument.id}`} onArticleLink={id => { void followArticleLink(id) }} onAutocompleteInput={snapshot => { if (!generationPreflightRef.current && !generationAbortRef.current) void autocomplete.onInput(snapshot) }} onAutocompleteInvalidate={autocomplete.cancel} onAutocompleteAccept={autocomplete.accept} onSelectionChange={(selection) => {
                  setSelectedProse(selection ? { documentId: activeDocument.id, selection } : null)
                  if (leftOpen) {
                    const context = editorRef.current?.captureGenerationContext()
                    if (context) setSettingsCaret(current => current?.documentId === activeDocument.id && current.position === context.insertionPosition ? current : { documentId: activeDocument.id, position: context.insertionPosition })
                  }
                }} bookId={activeDocument.bookId} showBeats={showBeats} highlightDialogue={activeDocument.type === 'scene' && highlightDialogue} onBeatAction={actOnBeat} onEditBlock={editBlock} value={storyMarkdown} onChange={handleStoryChange} onHistoryChange={setEditorHistory} ariaLabel={`${activeDocument.title} Markdown editor`} readOnly={activeCodexArchived || activeSummarySourceArchived || (articleIssue?.documentId === activeDocument.id && articleIssue.kind === 'access')} mentionTerms={activeDocument.type === 'scene' ? codexMentionIndex : []} onMentionClick={activeDocument.type === 'scene' ? openLoreMention : undefined} /> :
          currentBook?.type === 'world' ? codexEntries.length === 0 ?
            <WorldStart key={currentBook.id} world={currentBook} saveRef={worldNameSave} beforeChange={beforeWorldCodexChange} onRefresh={refreshWorldCodexWorkspace}
              onCreate={() => { void addCodexEntry() }} onOpen={tab => { setRightOpen(true); void changeBookPanel(tab) }} /> :
            <div className="empty-editor"><Button onClick={() => { setRightTab('codex'); setRightOpen(true) }}>Browse Codex</Button></div> :
          <div className="empty-editor"><FileText aria-hidden="true" /><strong>No document selected</strong><p>Choose a Scene, Note, Codex entry, or Summary from the book workspace.</p><button type="button" onClick={() => setRightOpen(true)}>Open Book Workspace</button></div>}</div>
        {characterSetupEntry && currentBook && <CharacterChatSetup bookId={currentBook.id} initialEntryId={characterSetupEntry} currentSceneId={activeSceneId || undefined} onClose={() => setCharacterSetupEntry(null)} onOpen={openChat} />}
      </article></div> : currentBook ? <ChatView
        onUseAsImagePrompt={prompt => { void openImages('chat', { prompt }) }}
        onOpenNote={id => { void loadDocument(id) }}
        sourceMessageId={chatTarget && !('query' in chatTarget) && chatTarget.chatId === activeChatId ? chatTarget.messageId : undefined}
        onSourceHandled={() => setChatTarget(undefined)}
        searchTarget={chatTarget && 'query' in chatTarget ? chatTarget : undefined} onSearchHandled={() => setChatTarget(undefined)}
        visible={!inMedia && !leftOpen && !rightOpen} key={`${currentBook.type}:${currentBook.id}`} bookId={currentBook.id} chatId={activeChatId} bookPromptValues={toBookPromptValues(currentBook, seriesList)} currentSceneId={isWorldWorkspace ? null : activeSceneId} onOpenPassage={isWorldWorkspace ? undefined : openPassage} onOpenDiscussion={isWorldWorkspace ? undefined : openPassage} onOpenArticle={id => { void openArticle(id) }} onBeforeArticleAction={beforeWorldCodexChange} onBeforeGeneration={saveSidebarContext} onChatChange={openChat} onToast={showToast} /> : <section className="conversation chat-empty"><MessageCircle aria-hidden="true" /><p>Open a workspace before starting a chat.</p></section>}


      {origin === 'editor' && activeDocument?.type === 'note' && <div className="note-editor-actions">
        <IconButton variant="secondary" aria-label="Dictate into note"
          disabled={editorBusy || speechBusy || articleIssue?.documentId === activeDocument.id}
          onPointerDown={event => event.preventDefault()} onClick={() => { void dictateEditor() }}>
          <Mic aria-hidden="true" />
        </IconButton>
        <GenerationActions label="Editor actions" menuOnly onGenerate={() => {}} actions={[
          { id: 'image', label: 'Insert image', icon: <ImagePlus aria-hidden="true" />, disabled: inlineDictationActive(sttState), onSelect: () => setImageInsertRequest(activeDocument.id) },
        ]} />
      </div>}
      {origin === 'editor' && activeDocument?.type === 'summary' && !activeSummarySourceArchived && <div className="summary-generate-wrap"><button className="summary-generate" type="button" onClick={generationActive ? stopGeneration : generate}>{generationActive ? <Square aria-hidden="true" fill="currentColor" /> : <RefreshCw aria-hidden="true" />} {generationActive ? 'Stop' : openSummaryState === 'missing' ? 'Summarize' : 'Re-summarize'}</button></div>}
      {drafts.sheet}
      {continuations.controls}
      {manuscriptId && activeDocument?.type === 'scene' &&
        <ArcDrawer key={instructionKey} bookId={activeDocument.bookId} value={instruction} onChange={setInstruction}
          input={generationInput} inputRef={promptRef} collapsed={drawerCollapsed || arcSavedAsBeat}
          savedAsBeat={arcSavedAsBeat} onCollapse={collapsed => { setCollapsedBeatPrompt(''); setDrawerCollapsed(collapsed) }}
          focused={focus.active} busy={generationActive || inlineDictationActive(sttState)} requesting={autocomplete.requesting}>
          {generationControls(drawerCollapsed)}
        </ArcDrawer>}
      {origin === 'editor' && activeDocument?.type === 'codexEntry' && !activeCodexArchived &&
        !articleCheckpoint && <ArticleComposer key={instructionKey} input={generationInput} hasInstruction={Boolean(instruction.trim())}
          selection={selectedProse?.documentId === activeDocument.id ? selectedProse.selection.rect : undefined}
          desktopCollapsed={drawerCollapsed} onToggleDesktop={() => setDrawerCollapsed(value => !value)}
          busy={generationActive || inlineDictationActive(sttState)}
          result={generationDetails && generationStatusLabel(generationDetails)} onOpenDetails={() => setGenerationDetailsOpen(true)}
          controls={generationControls}>
        <details className="chat-config-strip">
          <summary><span role="status">{generationActive && generationPhase ? `${generationPhaseLabel(generationPhase)} · ${generationElapsedSeconds}s` : generationDetails ? `${generationStatusLabel(generationDetails)} · ${generationElapsedSeconds}s` : 'Ready to generate'}{autocomplete.requesting && <span className="autocomplete-request-status"> / Auto completing…</span>}</span><small>Thoughts and status</small><ChevronDown aria-hidden="true" /></summary>
          <div className="composer-status-body">
            {generationDetails ? <><p>{generationDetails.provider} · {generationDetails.requestedModel} · {generationDetails.targetTitle}</p>{generationDetails.thoughts ? <pre>{generationDetails.thoughts}</pre> : <p>No thoughts provided by this model.</p>}<button type="button" onClick={() => setGenerationDetailsOpen(true)}>Request details</button></> : <p>Start a generation to see its status and any thoughts provided by the model.</p>}
          </div>
        </details>
      </ArticleComposer>}

      {leftOpen && <aside className="settings-sidebar" aria-label="Workspace settings">
        <AiSettingsScreen embedded panelRef={settingsPanelRef} initialTab={settingsInitialTab}
          ownerKind={isWorldWorkspace ? 'world' : 'book'}
          book={currentBook ? { id: currentBook.id, title: currentBook.title, contextType, currentDocumentId: activeDocument?.id, currentDocumentText: storyMarkdown, alternateDraft: drafts.alternate, visualNovelDraftId: playable?.id, insertionPosition: settingsCaret && settingsCaret.documentId === activeDocument?.id ? Math.min(settingsCaret.position, storyMarkdown.length) : storyMarkdown.length, promptValues: toBookPromptValues(currentBook, seriesList), chatId: contextType === 'chat' ? activeChatId || undefined : undefined, ...(activeDocument?.type === 'summary' ? { currentSummary: { id: activeDocument.id, sourceEntityId: activeDocument.sourceEntityId, sourceType: activeDocument.sourceType, content: storyMarkdown } } : {}) } : undefined}
          onHome={() => { void goHome(true) }}
          onBack={() => setLeftOpen(false)}
          onLastBook={lastBook ? currentBook?.id === lastBook.id ? () => setLeftOpen(false) : () => { void returnToLastBook() } : undefined}
          lastBookTitle={lastBook?.title}
        />
      </aside>}

      {currentBook?.type === 'world' && articlePickerOwner === currentBook.id &&
        <WorldArticlePicker worldId={currentBook.id} onClose={() => setArticlePickerOwner(undefined)}
          onChoose={typeId => { setArticlePickerOwner(undefined); void addCodexEntry(typeId) }} />}
      {rightOpen && <aside className="book-panel">
        <header><div><small>{formatSeries(currentBook, seriesList)}</small><strong>{currentBook?.title ?? 'Untitled Book'}</strong></div><div className="book-panel-header-actions">{(origin === 'editor' && characterTimeline.returnAction) || (activeSceneId && <IconButton type="button" onClick={() => { void loadScene(activeSceneId) }} aria-label="Return to Scene" title="Return to Scene"><CornerUpLeft aria-hidden="true" /></IconButton>)}<IconButton type="button" onClick={() => { void changeBookPanel() }} aria-label={isWorldWorkspace ? 'Close World workspace' : 'Close book workspace'} title={isWorldWorkspace ? 'Close World workspace' : 'Close book workspace'}><X aria-hidden="true" /></IconButton></div></header>
        <nav>{([['book', Settings2], ['outline', BookOpenText], ['notes', NotebookPen], ['codex', WandSparkles], ['chat', MessageCircle]] as const).map(([tab, Icon]) => <button type="button" className={rightTab === tab ? 'active' : ''} onClick={() => { void changeBookPanel(tab) }} key={tab}><Icon aria-hidden="true" /><span>{isWorldWorkspace ? tab === 'book' ? 'World' : tab === 'outline' ? 'Books' : tab[0].toUpperCase() + tab.slice(1) : tab}</span></button>)}</nav>
        <div className="panel-content">{isWorldWorkspace && currentBook?.type === 'world' && (rightTab === 'book' || rightTab === 'outline') ? <WorldWorkspacePanel world={currentBook} tab={rightTab === 'book' ? 'world' : 'books'} beforeChange={rightTab === 'book' ? beforeWorldCodexChange : beforeBookWorldChange} onOpenBook={id => { void openBook(id) }} onRefresh={refreshWorldCodexWorkspace} onHome={() => { void goHome() }} /> :
          rightTab === 'book' ? <BookSettings saveRef={bookSettingsSave} outline={outlineEntities} planning={<AuthorGoalsTasks key={`planning-${currentBook?.id}`} bookId={currentBook?.id ?? ''} liveScene={activeDocument?.type === 'scene' && !playable && !drafts.alternate ? { id: activeDocument.id, content: storyMarkdown } : undefined} onOpen={id => { void getEntity<EditableEntity>(id).then(entity => { if (!entity) return; if (entity.type === 'chapter') void openSummary(entity as unknown as StructuralEntity); else void loadDocument(id) }) }} />} onBeforeExport={prepareBookExport} onImported={importedBook} book={currentBook?.type === 'book' ? currentBook : null} books={bookList} series={seriesList} onSave={saveBookMetadata} worldActions={{ beforeChange: beforeBookWorldChange, onRefresh: refreshWorldCodexWorkspace, queue: bookMetadataSaveQueueRef.current }} onOpenWorld={worldId => { void openWorldBuilding(worldId) }} onCreateSeries={addSeries} onRenameSeries={renameSeries} onDelete={removeCurrentBookFromSettings} /> :
          rightTab === 'outline' ? <Outline onDrafts={drafts.open} onPlaceholder={(scene, item) => {
            void loadDocument(scene.id, true, undefined, { scene, item }).catch(() => showToast('Could not open this placeholder.'))
          }} onPlan={origin === 'editor' ? () => { void openBookPlan() } : undefined} book={currentBook?.type === 'book' ? currentBook : null} entities={outlineEntities} activeSceneId={activeSceneId} summaryStates={summaryStates} expandedIds={expandedIds} onToggle={(id) => setExpandedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })} onOpenScene={(id) => { void loadScene(id) }} onOpenSummary={(entity) => { void openSummary(entity) }} onCreate={(type, parentId, format) => { void addOutlineEntity(type, parentId, format) }} onAutotitle={(entity) => { void startAutotitle(entity) }} onRead={(entity) => { void readOutline(entity) }} onRename={(entity) => { void editOutlineTitle(entity) }} onMove={(entity, direction) => { void moveOutlineEntity(entity, direction) }} onPlaceScene={placeOutlineScene} onDelete={(entity) => { void removeOutlineEntity(entity) }} /> :
          rightTab === 'notes' ? <Notes onVoiceMemo={memo.start} speechBusy={speechBusy} onPreview={origin === 'editor' ? previewReference : undefined} notes={notes} activeId={activeDocument?.type === 'note' ? activeDocument.id : null} onCreate={() => { void addNote() }} onOpen={(id) => { void loadDocument(id) }} onAutotitle={(entity) => { void startAutotitle(entity) }} onRead={(entity) => { void readNote(entity) }} onRename={(entity) => { void renameContentEntity(entity) }} onDelete={(entity) => { void removeContentEntity(entity) }} /> :
          rightTab === 'codex' ? <CodexDashboard currentSceneId={activeSceneId ?? undefined} onPreview={origin === 'editor' ? previewReference : undefined} ownerKind={isWorldWorkspace ? 'world' : 'book'} key={currentBook?.id} management={<LoreTypesManager key={currentBook?.id} bookId={currentBook?.id ?? ''} />} dependencies={codexDependencies} onBeforeChange={beforeWorldCodexChange} onRefresh={refreshWorldCodexWorkspace} bookId={currentBook?.id ?? ''} entries={codexEntries} activeId={activeDocument?.type === 'codexEntry' ? activeDocument.id : null} summaryStates={summaryStates} onCreate={() => { void addCodexEntry() }} onOpen={(id) => { void loadDocument(id) }} onAutotitle={(entity) => { void startAutotitle(entity) }} onRename={(entity) => { void renameContentEntity(entity) }} onArchive={(entity) => { void archiveCodex(entity) }} onRestore={(entity) => { void restoreCodex(entity) }} onDelete={(entity) => { void removeContentEntity(entity) }} /> : <ChatSidebar initialSearch={chatSearch} onSearchChange={setChatSearch}
            onDeleted={id => {
              // A newer selection may have opened while the deletion was committing.
              setActiveChatId(current => current === id ? '' : current)
              setChatTarget(current => current?.chatId === id ? undefined : current)
            }}
            onOpenMessage={target => { void openChat(target.chatId, undefined, false, target) }} ownerKind={isWorldWorkspace ? 'world' : 'book'} currentSceneId={activeSceneId || undefined} bookId={currentBook?.id ?? ''} activeChatId={origin === 'chat' ? activeChatId : ''} onBeforeCreate={saveSidebarContext} onOpen={openChat} />}</div>
      </aside>}
    </main>}
    </>
  )
}

function LoreMentionPopover({ state, onClose, onSelect }: {
  state: LoreMentionPopupState
  onClose: () => void
  onSelect: (entry: CodexMentionEntry) => void
}) {
  const panelRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && panelRef.current?.contains(target)) return
      if (event.target instanceof Element && event.target.closest('.cm-codex-mention')) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [onClose])

  const viewportWidth = typeof window === 'undefined' ? 420 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = Math.min(380, viewportWidth - 24)
  const left = Math.max(12, Math.min(state.anchor.left, viewportWidth - width - 12))
  const preferBelow = state.anchor.bottom + 300 < viewportHeight
  const top = preferBelow ? state.anchor.bottom + 8 : Math.max(12, state.anchor.top - 292)
  const titleId = `codex-mention-title-${state.id}`
  return createPortal(<section ref={panelRef} className="codex-mention-popover" role="dialog" aria-labelledby={titleId} style={{ left, top, width, maxHeight: Math.max(180, viewportHeight - top - 12) }}>
    <header><div><small>Codex mention</small><strong id={titleId}>{state.term.text}</strong></div><IconButton className="codex-mention-close" type="button" onClick={onClose} aria-label="Close lore preview" title="Close"><X aria-hidden="true" /></IconButton></header>
    <div className="codex-mention-choices"><p>Multiple Codex entries use this name. Choose one:</p>
      {state.term.entries.map(entry => <button key={entry.id} type="button" onClick={() => onSelect(entry)}><span><strong>{entry.title}</strong><small>{entry.category}</small></span></button>)}
    </div>
  </section>, document.body)
}

function SttStatusBar() {
  const [stt, setStt] = useState<SttState>(() => getSttState())
  useEffect(() => subscribeSttState(setStt), [])
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!stt.startedAt || !['recording', 'recording-live'].includes(stt.status)) { setElapsed(0); return }
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - stt.startedAt!) / 1000)))
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [stt.status, stt.startedAt])
  if (stt.status === 'idle' || stt.presentation === 'expanded') return null
  const memo = stt.target === 'memo'
  if (memo && (stt.status === 'completed' || stt.status === 'cancelled')) return null
  const label = stt.status === 'requesting-permission' ? 'Requesting microphone permission'
    : stt.status === 'recording' ? `Recording · ${formatGenerationTime(elapsed)}`
    : stt.status === 'recording-live' ? `Recording live · ${formatGenerationTime(elapsed)}`
    : stt.status === 'stopping' ? 'Stopping recording'
    : stt.status === 'transcribing' ? 'Transcribing…'
    : stt.status === 'finalizing' ? memo ? 'Saving…' : 'Finalizing…'
    : stt.status === 'completed' ? 'Dictation inserted'
    : stt.status === 'cancelled' ? 'Dictation cancelled'
    : 'Dictation failed'
  const active = ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(stt.status)
  return <section className={`tts-status stt-status ${stt.status}`} data-voice-memo={memo || undefined} role={stt.status === 'failed' ? 'alert' : 'status'} aria-live="polite">
    <Mic aria-hidden="true" />
    <div className="tts-status-copy"><strong>{stt.label || 'Dictation'}</strong><small>{stt.error || `${label}${!memo && stt.provider ? ` · ${stt.provider === 'openai' ? 'OpenAI' : 'NanoGPT'} · ${stt.model}` : ''}`}</small></div>
    <div className="tts-status-actions">
      {stt.canRetry && <Button size="small" aria-label="Retry transcription" onClick={() => { void retryMemoTranscription() }}>Retry</Button>}
      {(stt.status === 'recording' || stt.status === 'recording-live') && <IconButton type="button" onClick={stopSttSession} aria-label={memo ? 'Stop voice memo' : 'Stop dictation'}><Square aria-hidden="true" fill="currentColor" /></IconButton>}
      {(active || stt.canRetry) && !(memo && stt.status === 'finalizing') && <IconButton type="button" onClick={cancelSttSession} aria-label={memo ? 'Cancel voice memo' : 'Cancel dictation'}><X aria-hidden="true" /></IconButton>}
      {!active && !stt.canRetry && <IconButton type="button" onClick={dismissSttState} aria-label={memo ? 'Dismiss voice memo status' : 'Dismiss dictation status'}><X aria-hidden="true" /></IconButton>}
    </div>
  </section>
}

function TtsStatusBar() {
  const [tts, setTts] = useState<TtsState>(() => getTtsState())
  useEffect(() => subscribeTtsState(setTts), [])
  if (tts.status === 'idle') return null
  const label = tts.status === 'preparing' ? 'Preparing text'
    : tts.status === 'awaiting' ? 'Ready to generate'
    : tts.status === 'generating' ? 'Generating audio'
      : tts.status === 'playing' ? 'Playing'
        : tts.status === 'paused' ? 'Paused'
          : tts.status === 'waiting' ? 'Waiting for next audio…'
            : tts.status === 'stopping' ? 'Stopping'
              : tts.status === 'stopped' ? 'Stopped'
                : tts.status === 'complete' ? 'Complete'
                : 'Failed'
  const playbackActive = tts.status === 'playing' || tts.status === 'paused'
  const showTimeline = playbackActive || Boolean(tts.canReplay && tts.duration)
  const currentTime = Math.max(0, tts.currentTime ?? 0)
  const duration = Math.max(0, tts.duration ?? 0)
  return <section className={`tts-status tts-player ${tts.status}`} role="region" aria-label="Text to speech player">
    <div className="tts-player-main">
      <Volume2 aria-hidden="true" />
      <div className="tts-status-copy">
        <strong>{tts.label || 'Read aloud'}</strong>
        <small aria-live="polite">{label}{tts.chunkCount ? ` · Part ${Math.max(1, tts.chunkIndex || 1)} of ${tts.chunkCount}` : ''}{tts.error ? ` · ${tts.error}` : ''}</small>{tts.cachedChunks !== undefined && <small>{tts.cachedChunks} cached parts · {tts.missingChunks ?? 0} new audio requests</small>}
      </div>
      <div className="tts-status-actions">
        {tts.status === 'awaiting' && <button className="tts-playback-toggle tts-next-part" type="button" onClick={generateNextTtsPart}>Generate next part</button>}
        {tts.status === 'playing' && <IconButton className="tts-playback-toggle" type="button" onClick={pauseTtsSession} aria-label="Pause audio" title="Pause"><Pause aria-hidden="true" /></IconButton>}
        {tts.status === 'paused' && <IconButton className="tts-playback-toggle" type="button" onClick={() => { void resumeTtsSession() }} aria-label="Resume audio" title="Resume"><Play aria-hidden="true" fill="currentColor" /></IconButton>}
        {tts.canReplay && !playbackActive && <IconButton className="tts-playback-toggle" type="button" onClick={() => { void replayTtsSession() }} aria-label="Replay generated audio" title="Replay"><RotateCcw aria-hidden="true" /></IconButton>}
        {!['complete','failed','stopped'].includes(tts.status) && <IconButton className="tts-stop" type="button" onClick={stopTtsSession} aria-label="Stop audio" title="Stop"><Square aria-hidden="true" fill="currentColor" /></IconButton>}
        {['complete','failed','stopped'].includes(tts.status) && <IconButton type="button" onClick={dismissTtsState} aria-label="Dismiss audio status" title="Dismiss"><X aria-hidden="true" /></IconButton>}
      </div>
    </div>
    {showTimeline && <div className="tts-playback-timeline">
      <button type="button" onClick={() => seekTtsBy(-10)} disabled={!playbackActive} aria-label="Go back 10 seconds" title="Back 10 seconds"><RotateCcw aria-hidden="true" /><span>10</span></button>
      <time>{formatPlaybackTime(currentTime)}</time>
      <input type="range" min="0" max={Math.max(duration, 0.1)} step="0.1" value={Math.min(currentTime, Math.max(duration, 0.1))} disabled={!playbackActive || !duration} onChange={(event) => seekTtsTo(Number(event.target.value))} aria-label={`Audio position in part ${Math.max(1, tts.chunkIndex || 1)}`} aria-valuetext={`${formatPlaybackTime(currentTime)} of ${duration ? formatPlaybackTime(duration) : 'unknown duration'}`} />
      <time>{duration ? formatPlaybackTime(duration) : '–:––'}</time>
      <button type="button" onClick={() => seekTtsBy(10)} disabled={!playbackActive} aria-label="Go forward 10 seconds" title="Forward 10 seconds"><RotateCw aria-hidden="true" /><span>10</span></button>
    </div>}
  </section>
}

function formatPlaybackTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function inlineDictationActive(sttState: SttState) {
  return sttState.presentation !== 'expanded' && (sttState.target === 'editor' || sttState.target === 'instruction') && ['requesting-permission', 'recording', 'recording-live', 'stopping', 'transcribing', 'finalizing'].includes(sttState.status)
}

function GenerateControl({ showBeats, onToggleBeats, onAlternatives, onVoiceMemo, speechBusy, onInsertPlaceholder, focusMode, autocompleteReady = false, onAcceptAutocomplete, onCancelAutocomplete, sceneArc, hasDetails, drawerCollapsed = false, onToggleDrawer, onInsertImage, isGenerating, phase, elapsedSeconds, sttState, canUndo, canRedo, onOpenDetails, onGenerate, onStop, onMicro: dictate, onMicro2, onUndo, onRedo, onRegenerate, onReadAloud, readAloudDisabled, readAloudTitle }: {
  focusMode?: FocusModeSettings
  autocompleteReady?: boolean
  onAcceptAutocomplete?: () => boolean
  onCancelAutocomplete?: () => void
  sceneArc: boolean
  hasDetails: boolean
  drawerCollapsed?: boolean
  onToggleDrawer?: () => void
  showBeats: boolean
  onToggleBeats?: () => void
  onInsertImage?: () => void
  onInsertPlaceholder?: () => void
  isGenerating: boolean
  phase: GenerationPhase | null
  elapsedSeconds: number
  sttState: SttState
  canUndo: boolean
  canRedo: boolean
  onOpenDetails: () => void
  onGenerate: () => void
  onStop: () => void
  onVoiceMemo?: () => void
  onAlternatives?: () => void
  speechBusy: boolean
  onMicro: () => void
  onMicro2: () => void
  onUndo: () => void
  onRedo: () => void
  onRegenerate: () => void
  onReadAloud: () => void
  readAloudDisabled?: boolean
  readAloudTitle?: string
}) {
  const [speechElapsed, setSpeechElapsed] = useState(0)
  const sttActive = inlineDictationActive(sttState)
  const sttRecording = sttActive && ['recording', 'recording-live'].includes(sttState.status)
  const sttPermissionPending = sttActive && sttState.status === 'requesting-permission'
  const { onClick: onMicro, ...holdGesture } = useArcPress(dictate, () => onVoiceMemo?.())
  const generationActions = [
    ...(onVoiceMemo ? [{ id: 'memo', label: 'Voice memo', icon: <Mic aria-hidden="true" />, onSelect: onVoiceMemo, disabled: speechBusy }] : []),
    ...(onInsertPlaceholder ? [{ id: 'placeholder', label: 'Insert placeholder', icon: <Brackets aria-hidden="true" />, movesFocus: true, onSelect: onInsertPlaceholder }] : []),
    ...(sceneArc && hasDetails ? [{ id: 'details', label: 'Generation details', icon: <FileText aria-hidden="true" />, onSelect: onOpenDetails }] : []),
    ...(onInsertImage ? [{ id: 'image', label: 'Insert image', icon: <ImagePlus aria-hidden="true" />, onSelect: onInsertImage }] : []),
    ...(onToggleBeats ? [{ id: 'beats', label: showBeats ? 'Hide scene beats' : 'Show scene beats', icon: showBeats ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />, onSelect: onToggleBeats }] : []),
    ...(onToggleDrawer ? [{ id: 'drawer', label: drawerCollapsed ? 'Show instruction drawer' : 'Hide instruction drawer', icon: <ChevronDown aria-hidden="true" />, onSelect: onToggleDrawer }] : []),
    { id: 'instruction', label: 'Dictate instruction', icon: <Mic aria-hidden="true" />, onSelect: onMicro2, disabled: speechBusy },
    { id: 'editor', label: 'Dictate editor', icon: <Mic aria-hidden="true" />, onSelect: dictate, disabled: speechBusy },
    { id: 'regenerate', label: 'Regenerate', icon: <RefreshCw aria-hidden="true" />, onSelect: onRegenerate },
    ...(onAlternatives ? [{ id: 'alternatives', label: 'Alternatives', icon: <GitFork aria-hidden="true" />, onSelect: onAlternatives, movesFocus: true }] : []),
    { id: 'read', label: readAloudTitle || 'Read aloud', icon: <Volume2 aria-hidden="true" />, onSelect: onReadAloud, disabled: readAloudDisabled },
    { id: 'undo', label: 'Undo', icon: <Undo2 aria-hidden="true" />, onSelect: onUndo, disabled: !canUndo },
    { id: 'redo', label: 'Redo', icon: <Redo2 aria-hidden="true" />, onSelect: onRedo, disabled: !canRedo },
  ]

  useEffect(() => {
    if (!sttActive || !sttState.startedAt || !sttRecording) { setSpeechElapsed(0); return }
    const update = () => setSpeechElapsed(Math.max(0, Math.floor((Date.now() - sttState.startedAt!) / 1000)))
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [sttActive, sttRecording, sttState.startedAt])

  if (isGenerating && phase) return <div className="generate-control-shell generation-running">
    {(sceneArc || drawerCollapsed) && <GenerationActivityStrip phase={phase} elapsedSeconds={elapsedSeconds} placement="floating" onOpenDetails={onOpenDetails} />}
    {!sceneArc && drawerCollapsed && <IconButton className="collapsed-dictation-button" type="button" disabled aria-label="Dictation unavailable during generation"><Mic aria-hidden="true" /></IconButton>}
    <IconButton className="generation-stop-circle" type="button" onClick={onStop} aria-label="Stop generation"><Square aria-hidden="true" fill="currentColor" /></IconButton>
  </div>

  if (sttActive) {
    const label = sttState.status === 'requesting-permission' ? 'Microphone permission'
      : sttState.status === 'recording' ? 'Recording'
      : sttState.status === 'recording-live' ? 'Recording · Live'
      : sttState.status === 'transcribing' ? 'Transcribing…'
      : sttState.status === 'finalizing' ? 'Finalizing…'
      : 'Stopping…'
    if (drawerCollapsed || sceneArc) return <div className="generate-control-shell collapsed-generate-control collapsed-dictation-mode">
      <div className="generation-activity-strip floating dictation-activity-strip" role="status" aria-live="polite">
        <i aria-hidden="true" /><span className="generation-phase">{label}</span>
        {sttRecording && <><span className="generation-separator" aria-hidden="true">·</span><span className="generation-time" aria-hidden="true">{formatGenerationTime(speechElapsed)}</span></>}
      </div>
      <IconButton className={`collapsed-dictation-button ${sttRecording ? 'recording' : ''}`} type="button" onClick={sttRecording ? stopSttSession : sttPermissionPending ? cancelSttSession : undefined} disabled={!sttRecording && !sttPermissionPending} aria-label={sttRecording ? 'Stop dictation' : sttPermissionPending ? 'Cancel microphone permission request' : 'Dictation in progress'}>{sttRecording ? <Square aria-hidden="true" fill="currentColor" /> : sttPermissionPending ? <X aria-hidden="true" /> : <Mic aria-hidden="true" />}</IconButton>
      <div className="generation-actions generation-actions--square"><button className="play generation-primary" type="button" disabled aria-label="Generate unavailable during dictation"><Play aria-hidden="true" fill="currentColor" /><span>Generate</span></button></div>
    </div>
    const expandedLabel = sttRecording ? `${label} · ${formatGenerationTime(speechElapsed)}` : label
    return <div className="generate-control-shell mode dictation-mode">
      <div className="generate-mode-card dictation" role="status" aria-live="polite"><Mic aria-hidden="true" /><span><strong>{sttState.label || 'Dictation'}</strong><small>{expandedLabel}</small></span><div className="generate-mode-actions">{sttRecording && <button type="button" onClick={stopSttSession}><Square aria-hidden="true" fill="currentColor" /><span>Stop</span></button>}<button type="button" className="cancel" onClick={cancelSttSession}><X aria-hidden="true" /><span>Cancel</span></button></div></div>
    </div>
  }


  const autocompleteAction = <div className="autocomplete-action" inert={Boolean(focusMode)} role="status" aria-live="polite">
    {autocompleteReady && <button className="autocomplete-accept" type="button" aria-label="Accept continuation" title="Accept continuation · Tab" aria-keyshortcuts="Tab" onPointerDown={event => event.preventDefault()} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onCancelAutocomplete?.() } }} onBlur={event => { if (!(event.relatedTarget instanceof Element && event.relatedTarget.closest('.cm-content, .autocomplete-accept'))) onCancelAutocomplete?.() }} onClick={() => onAcceptAutocomplete?.()}><Check aria-hidden="true" /></button>}
  </div>

  const hideGenerate = Boolean(focusMode && !focusMode.keepGenerate)
  if (drawerCollapsed || sceneArc) return <div className="generate-control-shell collapsed-generate-control" inert={hideGenerate}>
    {autocompleteAction}
    <IconButton className="collapsed-dictation-button" inert={Boolean(focusMode)} type="button" disabled={speechBusy}
      {...(onVoiceMemo ? holdGesture : {})} onMouseDown={event => event.preventDefault()} onClick={onMicro}
      aria-label="Dictate into editor" title={onVoiceMemo ? 'Dictate into editor · Hold for voice memo' : 'Dictate into editor'}><Mic aria-hidden="true" /></IconButton>
    <GenerationActions label="Generate" primaryOnly={Boolean(focusMode)} onGenerate={onGenerate} actions={generationActions} />
  </div>

  return <div className="generate-control-shell" inert={hideGenerate}>{autocompleteAction}<GenerationActions label="Generate" primaryOnly={Boolean(focusMode)} onGenerate={onGenerate} actions={generationActions} /></div>
}

function AutotitlePanel({ state, onAccept, onRegenerate, onStop, onCancel }: { state: AutotitleUiState; onAccept: () => void; onRegenerate: () => void; onStop: () => void; onCancel: () => void }) {
  const label = state.targetType === 'codexEntry' ? 'Codex entry' : state.targetType[0].toUpperCase() + state.targetType.slice(1)
  const diagnostics = state.request?.diagnostics
  const titleId = `autotitle-title-${state.targetId}`
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [onCancel])

  return createPortal(<div className="autotitle-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
    <section className="autotitle-panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><div className="autotitle-heading-icon"><WandSparkles aria-hidden="true" /></div><div><small>AI title · {label}</small><strong id={titleId}>{state.targetTitle}</strong></div><IconButton className="autotitle-close" type="button" onClick={onCancel} aria-label="Close title generator" title="Close"><X aria-hidden="true" /></IconButton></header>
      {state.status === 'loading' ? <div className="autotitle-suggestion loading" aria-live="polite"><small>Suggested title</small><span><RefreshCw aria-hidden="true" /> Generating suggestion…</span></div> : state.suggestion ? <div className="autotitle-suggestion" aria-live="polite"><small>Suggested title</small><strong>{state.suggestion}</strong></div> : null}
      {state.error && <p className="autotitle-error" role="alert">{state.error}</p>}
      {state.request && <><div className="autotitle-meta"><span>{label}</span><span>{state.request.model}</span>{diagnostics && <span>~{diagnostics.requestTokens.toLocaleString()} tokens · {Math.round(diagnostics.usageRatio * 100)}% context</span>}</div><details className="autotitle-request"><summary>Request details</summary><pre>{`TARGET: ${state.request.targetId}\n\nSYSTEM:\n${state.request.systemPrompt}\n\nUSER:\n${state.request.userMessage}`}</pre></details></>}
      <div className="autotitle-actions">{state.status === 'loading' ? <button className="danger" type="button" onClick={onStop}><Square aria-hidden="true" fill="currentColor" /> Stop</button> : <><button type="button" onClick={onCancel}>Cancel</button><button type="button" onClick={onRegenerate}><RefreshCw aria-hidden="true" /> Regenerate</button>{state.suggestion && <button className="primary" type="button" onClick={onAccept}><Check aria-hidden="true" /> Use title</button>}</>}</div>
    </section>
  </div>, document.body)
}

function generationStatusLabel(details: GenerationDetails) {
  if (details.provider === 'NovelAI' && isOutputLimit(details.finishReason)) return 'Output limit reached'
  if (details.status === 'complete') return 'Complete'
  if (details.status === 'cancelled') {
    if (details.task !== 'Codex') return 'Cancelled'
    return details.partialOutput ? 'Stopped · Partial output' : 'Stopped'
  }
  if (details.status === 'error') return details.partialOutput ? 'Failed · Partial output' : 'Failed'
  return generationPhaseLabel(details.status)
}

function GenerationDetailsDialog({ details, elapsedSeconds, onClose }: {
  details: GenerationDetails
  elapsedSeconds: number
  onClose: () => void
}) {
  const titleId = 'generation-details-title'
  const visibleElapsed = details.finishedAt
    ? Math.max(0, Math.floor((details.finishedAt - details.startedAt) / 1000))
    : elapsedSeconds
  const status = generationStatusLabel(details)
  const tokens = details.totalTokens !== undefined
    ? details.totalTokens.toLocaleString()
    : details.promptTokens !== undefined || details.completionTokens !== undefined
      ? `${(details.promptTokens ?? 0).toLocaleString()} input · ${(details.completionTokens ?? 0).toLocaleString()} output`
      : 'Not reported by provider'

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [onClose])

  return createPortal(
    <div className="generation-details-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="generation-details-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header>
          <div><small>{status} · {formatGenerationTime(visibleElapsed)}</small><h2 id={titleId}>{details.task} generation</h2></div>
          <IconButton type="button" onClick={onClose} aria-label="Close generation details"><X aria-hidden="true" /></IconButton>
        </header>
        <div className="generation-details-content">
          <section className="generation-thoughts">
            <h3>Thoughts</h3>
            {details.thoughts ? <pre>{details.thoughts}</pre> : <p>{details.status === 'sending' || details.status === 'thinking' ? 'Waiting for thoughts from the model…' : 'This model did not expose thoughts for this generation.'}</p>}
          </section>
          <section className="generation-metadata">
            <h3>Generation details</h3>
            <dl>
              <div><dt>Status</dt><dd>{status}</dd></div>
              <div><dt>Elapsed</dt><dd>{formatGenerationTime(visibleElapsed)}</dd></div>
              <div><dt>Action</dt><dd>{details.action}</dd></div>
              <div><dt>Target</dt><dd>{details.targetTitle}</dd></div>
              <div><dt>Provider</dt><dd>{details.provider}</dd></div>
              <div><dt>Requested model</dt><dd>{details.requestedModel}</dd></div>
              {details.responseModel && details.responseModel !== details.requestedModel && <div><dt>Response model</dt><dd>{details.responseModel}</dd></div>}
              <div><dt>Tokens</dt><dd>{tokens}</dd></div>
              {details.estimatedRequestTokens !== undefined && <div><dt>Estimated request</dt><dd>~{details.estimatedRequestTokens.toLocaleString()} tokens</dd></div>}
              {details.modelContextTokens !== undefined && <div><dt>Context window</dt><dd>{details.modelContextTokens.toLocaleString()} tokens</dd></div>}
              {details.outputLimit !== undefined && <div><dt>Requested output limit</dt><dd>{details.outputLimit.toLocaleString()} tokens</dd></div>}
              {details.finishReason && <div><dt>Finish reason</dt><dd>{details.finishReason}</dd></div>}
              {details.responseId && <div><dt>Response ID</dt><dd>{details.responseId}</dd></div>}
            </dl>
          </section>
        </div>
      </section>
    </div>,
    document.body,
  )
}

function MessageActions({ user = false }: { user?: boolean }) { return <div className="message-tools"><button type="button"><Pencil aria-hidden="true" /> Edit</button>{!user && <><button type="button"><GitFork aria-hidden="true" /> Fork</button><button type="button"><Volume2 aria-hidden="true" /> Read aloud</button><button type="button"><RefreshCw aria-hidden="true" /> Regenerate</button></>}<button type="button"><Trash2 aria-hidden="true" /> Delete</button></div> }
function SummaryIcon({ state, onOpen, kind = 'outline' }: { state: SummaryState; onOpen: () => void; kind?: 'outline' | 'codex' }) { const Icon = state === 'current' ? FileText : state === 'outdated' ? RefreshCw : FileQuestion; const title = kind === 'codex' ? state === 'missing' ? 'No summary — full entry is used for AI context.' : state === 'current' ? 'Current summary.' : 'Summary outdated — full entry will be used.' : `${state[0].toUpperCase()}${state.slice(1)} summary`; return <IconButton className={`summary-status ${state} ${kind === 'codex' ? 'codex-summary-status' : ''}`} type="button" onClick={onOpen} aria-label={`Open ${state} summary`} title={title}><Icon aria-hidden="true" /></IconButton> }
function codexSummaryPolicyText(entry: CodexEntryEntity, state: SummaryState) { if (!entry.preferSummaryForContext) return 'Full entry is used for AI context.'; if (state === 'current') return 'Current summary is used for AI context.'; if (state === 'missing') return 'No summary yet — full entry is used.'; return 'Summary is outdated — full entry is used until updated.' }
function formatEdited(updatedAt: number) {
  const minutes = Math.max(0, Math.round((Date.now() - updatedAt) / 60_000))
  if (minutes < 1) return 'Edited just now'
  if (minutes < 60) return `Edited ${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Edited ${hours} hour${hours === 1 ? '' : 's'} ago`
  return `Edited ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(updatedAt)}`
}

function formatWordCount(count: number) {
  return `${count.toLocaleString()} ${Math.abs(count) === 1 ? 'word' : 'words'}`
}

function seriesForBook(book: BookEntity | null, series: SeriesEntity[]) {
  if (!book?.seriesId) return undefined
  return series.find((candidate) => candidate.id === book.seriesId)
}

function formatSeries(book: WorkspaceOwner | null, series: SeriesEntity[]) {
  if (!book) return 'Standalone'
  if (book.type === 'world') return 'World workspace'
  const selected = seriesForBook(book, series)
  if (!selected) return 'Standalone'
  return book.seriesOrder ? `${selected.title} · Book ${book.seriesOrder}` : selected.title
}

function bookMetadata(book: BookEntity): BookMetadata {
  const prototype = book.id === PROTOTYPE_BOOK_ID
  return {
    title: book.title,
    seriesId: typeof book.seriesId === 'string' ? book.seriesId : '',
    seriesOrder: typeof book.seriesOrder === 'string' ? book.seriesOrder : '',
    overview: typeof book.overview === 'string' && book.overview ? book.overview : prototype ? 'A cartographer discovers that the drowned parts of her city still exist behind doors that remember them.' : '',
    genre: typeof book.genre === 'string' && book.genre ? book.genre : prototype ? 'Fantasy' : '',
    writingStyle: typeof book.writingStyle === 'string' && book.writingStyle ? book.writingStyle : prototype ? 'Lyrical tension' : '',
    pointOfView: typeof book.pointOfView === 'string' && book.pointOfView ? book.pointOfView : prototype ? 'Third person limited' : '',
    tense: typeof book.tense === 'string' && book.tense ? book.tense : 'Past',
    language: typeof book.language === 'string' && book.language ? book.language : 'English',
  }
}

function toBookPromptValues(book: WorkspaceOwner, series: SeriesEntity[]): BookPromptValues {
  if (book.type === 'world') return worldPromptValues(book)
  const metadata = bookMetadata(book)
  const seriesTitle = series.find((candidate) => candidate.id === metadata.seriesId)?.title ?? ''
  return {
    title: metadata.title,
    series: seriesTitle,
    seriesOrder: seriesTitle ? metadata.seriesOrder : '',
    overview: metadata.overview,
    genre: metadata.genre,
    style: metadata.writingStyle,
    pov: metadata.pointOfView,
    tense: metadata.tense,
    language: metadata.language,
  }
}

function BookSettings({ saveRef, book, books, series, outline, planning, onSave, worldActions, onOpenWorld, onCreateSeries, onRenameSeries, onDelete, onBeforeExport, onImported }: {
  saveRef: Ref<() => Promise<void>>
  planning?: ReactNode
  outline: StructuralEntity[]
  onBeforeExport: () => Promise<void>
  onImported: (bookId: string) => Promise<void>
  book: BookEntity | null
  books: BookEntity[]
  series: SeriesEntity[]
  onSave: (metadata: BookMetadata, seriesLorePolicy?: 'keep' | 'remove') => Promise<void>
  worldActions: LinkActions
  onOpenWorld: (worldId?: string) => void
  onCreateSeries: (title: string) => Promise<SeriesEntity>
  onRenameSeries: (id: string, title: string) => Promise<SeriesEntity>
  onDelete: () => Promise<void>
}) {
  const [draft, setDraft] = useState<BookMetadata | null>(book ? bookMetadata(book) : null)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [seriesPickerMode, setSeriesPickerMode] = useState<'choose' | 'rename' | null>(null)
  const [seriesQuery, setSeriesQuery] = useState('')
  const seriesLorePolicyRef = useRef<'keep' | 'remove'>('keep')
  const [seriesError, setSeriesError] = useState('')
  const [seriesWorking, setSeriesWorking] = useState(false)
  const savedRef = useRef(book ? JSON.stringify(bookMetadata(book)) : '')
  const latestDraftRef = useRef(draft)
  const saveHandlerRef = useRef(onSave)
  const saveSequenceRef = useRef(0)
  const pendingMetadataSave = useRef<Promise<void> | null>(null)
  const seriesPickerRef = useRef<HTMLElement | null>(null)
  const seriesTriggerRef = useRef<HTMLButtonElement | null>(null)
  latestDraftRef.current = draft
  saveHandlerRef.current = onSave

  useEffect(() => {
    const next = book ? bookMetadata(book) : null
    saveSequenceRef.current += 1
    setDraft(next)
    savedRef.current = next ? JSON.stringify(next) : ''
    setSaveStatus('saved')
    setDeleteConfirm(false)
    setSeriesPickerMode(null)
    setSeriesQuery('')
    setSeriesError('')
    seriesLorePolicyRef.current = 'keep'
  }, [book?.id])

  useEffect(() => {
    if (!seriesPickerMode) return
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!seriesPickerRef.current?.contains(target) && !seriesTriggerRef.current?.contains(target)) setSeriesPickerMode(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSeriesPickerMode(null)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [seriesPickerMode])

  async function flushBookMetadata() {
    while (true) {
      if (pendingMetadataSave.current) {
        await pendingMetadataSave.current
        continue
      }
      const draftSnapshot = latestDraftRef.current
      if (!draftSnapshot || JSON.stringify(draftSnapshot) === savedRef.current) return
      const sequence = saveSequenceRef.current
      const operation = (async () => {
        await saveHandlerRef.current(draftSnapshot, seriesLorePolicyRef.current)
        if (sequence !== saveSequenceRef.current) return
        savedRef.current = JSON.stringify(draftSnapshot)
        if (latestDraftRef.current === draftSnapshot) setSaveStatus('saved')
      })()
      pendingMetadataSave.current = operation
      try { await operation }
      catch (error) {
        if (sequence === saveSequenceRef.current) setSaveStatus('error')
        throw error
      } finally {
        pendingMetadataSave.current = null
      }
    }
  }
  useImperativeHandle(saveRef, () => flushBookMetadata)

  useEffect(() => {
    if (!draft || JSON.stringify(draft) === savedRef.current) return
    setSaveStatus('saving')
    const timer = window.setTimeout(() => {
      void flushBookMetadata().catch(error => console.error('Failed to save book metadata', error))
    }, 650)
    return () => window.clearTimeout(timer)
  }, [draft])

  useEffect(() => {
    if (!deleteConfirm) return
    const timer = window.setTimeout(() => setDeleteConfirm(false), 6000)
    return () => window.clearTimeout(timer)
  }, [deleteConfirm])

  useEffect(() => () => {
    const latest = latestDraftRef.current
    if (latest && JSON.stringify(latest) !== savedRef.current) void flushBookMetadata().catch(error => console.error('Failed to save book metadata', error))
  }, [])

  if (!book || !draft) return <section className="outline-empty"><Settings2 aria-hidden="true" /><p>Open a book to edit its details.</p></section>

  const update = <K extends keyof BookMetadata,>(key: K, value: BookMetadata[K]) => setDraft((current) => current ? { ...current, [key]: value } : current)
  const selectedSeries = series.find((candidate) => candidate.id === draft.seriesId)
  const normalizedQuery = seriesQuery.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
  const matchingSeries = series.filter((candidate) => candidate.title.toLocaleLowerCase().includes(normalizedQuery))
  const exactMatch = series.some((candidate) => candidate.title.trim().toLocaleLowerCase() === normalizedQuery)
  const seriesUsage = (seriesId: string) => books.filter((candidate) => candidate.seriesId === seriesId).length

  const chooseSeries = (seriesId: string) => {
    setDraft((current) => current ? { ...current, seriesId, seriesOrder: current.seriesId === seriesId ? current.seriesOrder : '' } : current)
    setSeriesPickerMode(null)
    setSeriesQuery('')
    setSeriesError('')
  }

  const createAndChooseSeries = async () => {
    if (!seriesQuery.trim() || seriesWorking) return
    setSeriesWorking(true)
    setSeriesError('')
    try {
      const created = await onCreateSeries(seriesQuery)
      chooseSeries(created.id)
    } catch (error) {
      setSeriesError(error instanceof Error ? error.message : 'Could not create the series.')
    } finally {
      setSeriesWorking(false)
    }
  }

  const saveSeriesRename = async () => {
    if (!selectedSeries || !seriesQuery.trim() || seriesWorking) return
    setSeriesWorking(true)
    setSeriesError('')
    try {
      await onRenameSeries(selectedSeries.id, seriesQuery)
      setSeriesPickerMode(null)
      setSeriesQuery('')
    } catch (error) {
      setSeriesError(error instanceof Error ? error.message : 'Could not rename the series.')
    } finally {
      setSeriesWorking(false)
    }
  }

  return <section className="book-settings">
    <div className="panel-title book-settings-title"><div><small>Current book</small><h2>Identity & voice</h2></div><span className={`book-save-status ${saveStatus}`} aria-live="polite"><i />{saveStatus === 'saving' ? 'Saving' : saveStatus === 'error' ? 'Save failed' : 'Saved'}</span></div>
    <section className="book-settings-group" aria-labelledby="book-identity-title">
      <div className="book-settings-group-title"><span>01</span><h3 id="book-identity-title">Identity</h3></div>
      <Input className="book-field" label="Book title" value={draft.title} onChange={(event) => update('title', event.target.value)} onBlur={() => { if (!draft.title.trim()) update('title', book.title) }} placeholder="Untitled Book" />
      <div className="book-field series-control">
        <span>Series</span>
        <button ref={seriesTriggerRef} className="series-trigger" type="button" aria-haspopup="listbox" aria-expanded={seriesPickerMode !== null} onClick={() => { setSeriesQuery(''); setSeriesError(''); setSeriesPickerMode('choose') }}><span><strong>{selectedSeries?.title ?? 'Standalone'}</strong><small>{selectedSeries ? `${seriesUsage(selectedSeries.id)} book${seriesUsage(selectedSeries.id) === 1 ? '' : 's'}` : 'Not part of a series'}</small></span><ChevronDown aria-hidden="true" /></button>
        {selectedSeries && <button className="series-rename-trigger" type="button" onClick={() => { setSeriesQuery(selectedSeries.title); setSeriesError(''); setSeriesPickerMode('rename') }}><Pencil aria-hidden="true" /> Rename series <small>Changes all {seriesUsage(selectedSeries.id)} linked book{seriesUsage(selectedSeries.id) === 1 ? '' : 's'}</small></button>}
        {seriesPickerMode && <section ref={seriesPickerRef} className={`series-picker ${seriesPickerMode}`} aria-label={seriesPickerMode === 'choose' ? 'Choose series' : 'Rename series'}>
          <header><IconButton type="button" onClick={() => seriesPickerMode === 'rename' ? setSeriesPickerMode('choose') : setSeriesPickerMode(null)} aria-label={seriesPickerMode === 'rename' ? 'Back to series list' : 'Back to book settings'}><ArrowLeft aria-hidden="true" /></IconButton><div><small>Book identity</small><h3>{seriesPickerMode === 'choose' ? 'Choose series' : 'Rename series'}</h3></div></header>
          {seriesPickerMode === 'choose' ? <>
            <label className="series-search"><Search aria-hidden="true" /><input autoFocus type="search" value={seriesQuery} onChange={(event) => { setSeriesQuery(event.target.value); setSeriesError('') }} placeholder="Search or create a series…" aria-label="Search or create a series" /></label>
            <p>Series organize Books. Changing Series does not change this Book’s World or Codex.</p>
            <div className="series-options" role="listbox" aria-label="Available series">
              <button className={!draft.seriesId ? 'selected' : ''} type="button" role="option" aria-selected={!draft.seriesId} onClick={() => chooseSeries('')}><BookOpenText aria-hidden="true" /><span><strong>Standalone</strong><small>Not part of a series</small></span>{!draft.seriesId && <Check aria-hidden="true" />}</button>
              {matchingSeries.map((candidate) => { const count = seriesUsage(candidate.id); return <button className={draft.seriesId === candidate.id ? 'selected' : ''} type="button" role="option" aria-selected={draft.seriesId === candidate.id} onClick={() => chooseSeries(candidate.id)} key={candidate.id}><BookOpenText aria-hidden="true" /><span><strong>{candidate.title}</strong><small>{count} book{count === 1 ? '' : 's'}</small></span>{draft.seriesId === candidate.id && <Check aria-hidden="true" />}</button> })}
              {!matchingSeries.length && !seriesQuery.trim() && <p>No series yet. Type a name to create one.</p>}
            </div>
            {seriesQuery.trim() && !exactMatch && <button className="series-create" type="button" onClick={() => { void createAndChooseSeries() }} disabled={seriesWorking}><Plus aria-hidden="true" /><span><small>Create new series</small><strong>“{seriesQuery.trim()}”</strong></span></button>}
          </> : selectedSeries && <form className="series-rename-form" onSubmit={(event) => { event.preventDefault(); void saveSeriesRename() }}><label><span>Series name</span><input autoFocus value={seriesQuery} onChange={(event) => { setSeriesQuery(event.target.value); setSeriesError('') }} /></label><p>This changes the name for all <strong>{seriesUsage(selectedSeries.id)}</strong> linked book{seriesUsage(selectedSeries.id) === 1 ? '' : 's'}.</p><div><button type="button" onClick={() => setSeriesPickerMode('choose')}>Cancel</button><button className="primary" type="submit" disabled={seriesWorking || !seriesQuery.trim() || seriesQuery.trim() === selectedSeries.title}>{seriesWorking ? 'Renaming…' : 'Rename'}</button></div></form>}
          {seriesError && <p className="series-error" role="alert">{seriesError}</p>}
        </section>}
      </div>
      {draft.seriesId && <Input className="book-field compact" label="Book index in series" value={draft.seriesOrder} onChange={(event) => update('seriesOrder', event.target.value)} placeholder="1" />}
            <BookWorldSelector key={`world-${book.id}`} book={book} actions={worldActions} onOpen={onOpenWorld} />
    </section>
    <section className="book-settings-group" aria-labelledby="story-profile-title">
      <div className="book-settings-group-title"><span>02</span><h3 id="story-profile-title">Story profile</h3></div>
      <label className="book-field"><span>Book overview</span><ExpandableTextInput rows={5} value={draft.overview} onChange={(value) => update('overview', value)} aria-label="Book overview" dialogTitle="Edit book overview" placeholder="What is this book about?" /></label>
      <label className="book-field"><span>Genre</span><ExpandableTextInput value={draft.genre} onChange={(value) => update('genre', value)} aria-label="Genre" dialogTitle="Edit genre" placeholder="Fantasy, mystery, romance…" /></label>
      <label className="book-field"><span>Writing style</span><ExpandableTextInput value={draft.writingStyle} onChange={(value) => update('writingStyle', value)} aria-label="Writing style" dialogTitle="Edit writing style" placeholder="Lyrical tension, clean and cinematic…" /></label>
      <Input className="book-field" label="Point of view" value={draft.pointOfView} onChange={(event) => update('pointOfView', event.target.value)} placeholder="Third person limited" />
      <div className="book-field-pair"><Input className="book-field" label="Tense" value={draft.tense} onChange={(event) => update('tense', event.target.value)} placeholder="Past" /><Input className="book-field" label="Primary language" value={draft.language} onChange={(event) => update('language', event.target.value)} placeholder="English" /></div>
    </section>
    {planning}
    <section className="book-danger" aria-labelledby="book-danger-title">
      <div><span>Danger zone</span><h3 id="book-danger-title">Delete this book</h3><p>Removes the manuscript and all local book data from this device.</p></div>
      <div className="book-danger-actions"><Button variant="danger" leadingIcon={<Trash2 />} onClick={() => { if (!deleteConfirm) setDeleteConfirm(true); else { savedRef.current = JSON.stringify(draft); void onDelete() } }}>{deleteConfirm ? 'Confirm delete' : 'Delete book'}</Button>{deleteConfirm && <Button variant="ghost" onClick={() => setDeleteConfirm(false)}>Cancel</Button>}</div>
    </section>
    <BookStorage key={book.id} bookId={book.id} title={book.title} outline={outline} onImported={onImported} beforeExport={async () => {
      await flushBookMetadata()
      await onBeforeExport()
    }} />
  </section>
}

type OutlineProps = {
  onDrafts: (scene: StructuralEntity) => void
  onPlaceholder: (scene: StructuralEntity, item: PlaceholderOccurrence) => void
  onPlan?: () => void
  book: BookEntity | null
  entities: StructuralEntity[]
  activeSceneId: string | null
  summaryStates: Record<string, SummaryState>
  expandedIds: Set<string>
  onToggle: (id: string) => void
  onOpenScene: (id: string) => void
  onOpenSummary: (entity: StructuralEntity) => void
  onCreate: (type: StructuralEntityType, parentId: string, format?: DraftFormat) => void
  onAutotitle: (entity: StructuralEntity) => void
  onRead: (entity: StructuralEntity) => void
  onRename: (entity: StructuralEntity) => void
  onMove: (entity: StructuralEntity, direction: -1 | 1) => void
  onPlaceScene: (scene: StructuralEntity, chapter: StructuralEntity, beforeId?: string) => Promise<void>
  onDelete: (entity: StructuralEntity) => void
}

function CodexDependenciesMetadata({ source, entries, edges, readOnly, onAdd, onUpdate, onRemove, onOpen }: {
  source: CodexEntryEntity
  entries: CodexEntryEntity[]
  edges: CodexDependencyEdge[]
  readOnly: boolean
  onAdd: (targetId: string) => Promise<void>
  onUpdate: (edgeId: string, patch: { relationLabel?: string; includeWithSource?: boolean }) => Promise<void>
  onRemove: (edgeId: string) => Promise<void>
  onOpen: (entryId: string) => void
}) {
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const outgoing = edges.filter((edge) => edge.sourceId === source.id)
  const incoming = edges.filter(edge => edge.targetId === source.id && (!source.worldId || edge.bookId === source.worldId))
  const linkedIds = new Set(outgoing.map((edge) => edge.targetId))
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const candidates = entries
    .filter((entry) => entry.id !== source.id && !linkedIds.has(entry.id) && !isCodexEntryArchived(entry))
    .filter((entry) => !source.worldId || entry.worldId === source.worldId && entry.bookId === source.bookId)
    .filter((entry) => !normalizedQuery || `${entry.title} ${entry.category}`.toLocaleLowerCase().includes(normalizedQuery))
    .sort((a, b) => a.title.localeCompare(b.title))

  return <section className={`codex-dependencies-metadata ${readOnly ? 'read-only' : ''}`} aria-label="Codex dependencies">
    <Disclosure className="codex-dependency-section" title={`Dependencies · ${outgoing.length}`} description="Lore this entry may need when Arc includes it automatically." bodyClassName="codex-dependency-content">
        {outgoing.length ? outgoing.map((edge) => {
          const target = byId.get(edge.targetId)
          const archived = Boolean(target && isCodexEntryArchived(target))
          return <article className={`codex-dependency-row ${archived ? 'archived' : ''}`} key={edge.id}>
            <button type="button" className="codex-dependency-open" disabled={!target} onClick={() => target && onOpen(target.id)}><span><strong>{target?.title ?? 'Missing dependency'}</strong><small>{target ? `${target.category}${archived ? ' · Archived · inactive for AI context' : ''}` : 'Target no longer exists'}</small></span><ChevronRight aria-hidden="true" /></button>
            <Input key={edge.relationLabel} className="codex-dependency-label" label="Relation" disabled={readOnly} defaultValue={edge.relationLabel} placeholder="Optional, e.g. member of" onBlur={(event) => { if (event.target.value.trim() !== edge.relationLabel) void onUpdate(edge.id, { relationLabel: event.target.value }) }} />
            <Checkbox className="codex-dependency-include" label="Include with this entry" description={archived ? 'Inactive while target is archived' : 'Available to automatic dependency cascade'} disabled={readOnly || archived || !target} checked={edge.includeWithSource} onChange={(event) => { void onUpdate(edge.id, { includeWithSource: event.target.checked }) }} />
            {!readOnly && <Button variant="danger" size="small" leadingIcon={<Trash2 />} onClick={() => { void onRemove(edge.id) }}>Remove</Button>}
          </article>
        }) : <p className="codex-dependency-empty">No dependencies yet.</p>}
        {!readOnly && <div className="codex-dependency-add">
          <Button size="small" leadingIcon={<Plus />} onClick={() => { setAdding((value) => !value); setQuery('') }}>Add dependency</Button>
          {adding && <div className="codex-dependency-picker">
            <SearchField autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search active Codex by title or category" aria-label="Search active Codex by title or category" />
            <div>{candidates.length ? candidates.map((entry) => <button type="button" key={entry.id} onClick={() => { void onAdd(entry.id); setAdding(false); setQuery('') }}><span><strong>{entry.title}</strong><small>{entry.category}</small></span><Plus aria-hidden="true" /></button>) : <p>No available Codex entries match.</p>}</div>
          </div>}
        </div>}
    </Disclosure>
    <Disclosure className="codex-dependency-section needed-by" title={`Needed by · ${incoming.length}`} description="Entries that declare this lore as a dependency." bodyClassName="codex-dependency-content">
        {incoming.length ? incoming.map((edge) => {
          const owner = byId.get(edge.sourceId)
          return <button className="codex-needed-by-row" type="button" key={edge.id} disabled={!owner} onClick={() => owner && onOpen(owner.id)}><span><strong>{owner?.title ?? 'Missing source'}</strong><small>{owner ? `${owner.category}${edge.relationLabel ? ` · ${edge.relationLabel}` : ''}` : 'Source no longer exists'}</small></span><ChevronRight aria-hidden="true" /></button>
        }) : <p className="codex-dependency-empty">No entries currently need this one.</p>}
    </Disclosure>
  </section>
}

function Outline({ onDrafts, onPlaceholder, onPlan, book, entities, activeSceneId, summaryStates, expandedIds, onToggle, onOpenScene, onOpenSummary, onCreate, onAutotitle, onRead, onRename, onMove, onPlaceScene, onDelete }: OutlineProps) {
  const [movingSceneId, setMovingSceneId] = useState<string | null>(null)
  const playableCounts = usePlayableCounts(entities)
  const movingScene = movingSceneId && entities.find(item => item.id === movingSceneId && item.type === 'scene' && item.bookId === book?.id)
  if (!book) return <section className="outline-empty"><BookOpenText aria-hidden="true" /><p>Create or open a book to see its outline.</p></section>
  // Number every chapter, including those under collapsed Acts. Movement
  // controls still use the local sibling index within each parent.
  const chapterNumbers = new Map<string, number>()
  const byParent = new Map<string, StructuralEntity[]>()
  for (const item of orderedBookOutline(book.id, entities)) {
    if (item.type === 'chapter') chapterNumbers.set(item.id, chapterNumbers.size + 1)
    const siblings = byParent.get(item.parentId)
    if (siblings) siblings.push(item)
    else byParent.set(item.parentId, [item])
  }
  const children = (parentId: string, type: StructuralEntityType) =>
    (byParent.get(parentId) ?? []).filter(entity => entity.type === type)
  const acts = children(book.id, 'act')
  const directChapters = children(book.id, 'chapter')
  const wordCounts = new Map<string, number | string>()
  function wordCountFor(entity: StructuralEntity): number | string {
    const cached = wordCounts.get(entity.id)
    if (cached !== undefined) return cached
    let count: number | string
    if (entity.type === 'scene') {
      count = isPlayableMain(entity)
        ? playableCounts.get(entity.id) ?? 'Loading…'
        : countWords(typeof entity.content === 'string' ? entity.content : '')
    } else {
      const counts = children(entity.id, entity.type === 'act' ? 'chapter' : 'scene').map(wordCountFor)
      const total = counts.reduce<number>((sum, value) => typeof value === 'number' ? sum + value : sum, 0)
      count = counts.some(value => typeof value === 'string') ? 'Incomplete word count' : total
    }
    wordCounts.set(entity.id, count)
    return count
  }

  const renderChapter = (chapter: StructuralEntity, index: number, count: number) => {
    const scenes = children(chapter.id, 'scene')
    const open = expandedIds.has(chapter.id)
    return <li className="outline-branch" key={chapter.id}>
      <OutlineRow entity={chapter} label={`Chapter ${chapterNumbers.get(chapter.id)}`} wordCount={wordCountFor(chapter)} summaryState={summaryStates[chapter.id] ?? 'missing'} expanded={open} expandable onToggle={onToggle} onOpenScene={onOpenScene} onOpenSummary={onOpenSummary} onCreate={onCreate} onAutotitle={onAutotitle} onRead={onRead} onRename={onRename} onMove={onMove} onDelete={onDelete} first={index === 0} last={index === count - 1} />
      {open && <ul className="outline-children" role="group">{scenes.map((scene, sceneIndex) => <li key={scene.id}><OutlineRow entity={scene} onDrafts={() => onDrafts(scene)} label={`Scene ${sceneIndex + 1}`} wordCount={wordCountFor(scene)} summaryState={summaryStates[scene.id] ?? 'missing'} selected={activeSceneId === scene.id} onToggle={onToggle} onOpenScene={onOpenScene} onOpenSummary={onOpenSummary} onCreate={onCreate} onAutotitle={onAutotitle} onRead={onRead} onRename={onRename} onMove={onMove} onChooseMove={() => setMovingSceneId(scene.id)} onDelete={onDelete} first={sceneIndex === 0} last={sceneIndex === scenes.length - 1} /></li>)}{!scenes.length && <li className="outline-empty-item"><p className="tree-empty">No scenes yet</p></li>}<li className="outline-add-item"><NewSceneButton onCreate={format => onCreate('scene', chapter.id, format)} /></li></ul>}
    </li>
  }

  return <section className="outline">
    {movingScene && <MoveSceneDialog scene={movingScene} entities={entities} onMove={onPlaceScene} onClose={() => setMovingSceneId(null)} />}
    <PanelHeader eyebrow="Manuscript" title="Outline" actions={<>{onPlan && <Button size="small" leadingIcon={<ListTree />} onClick={onPlan}>Plan</Button>}<Button size="small" variant="secondary" leadingIcon={<Plus />} onClick={() => onCreate('act', book.id)}>Act</Button><Button size="small" variant="secondary" leadingIcon={<Plus />} onClick={() => onCreate('chapter', book.id)}>Chapter</Button></>} />
    <PlaceholderOutline key={book.id} bookId={book.id} entities={entities} onNavigate={onPlaceholder} />
    <ul className="outline-tree" role="tree">
      {acts.map((act, actIndex) => {
        const chapters = children(act.id, 'chapter')
        const open = expandedIds.has(act.id)
        return <li className="outline-branch" key={act.id}>
          <OutlineRow entity={act} label={`Act ${actIndex + 1}`} wordCount={wordCountFor(act)} summaryState={summaryStates[act.id] ?? 'missing'} expanded={open} expandable onToggle={onToggle} onOpenScene={onOpenScene} onOpenSummary={onOpenSummary} onCreate={onCreate} onAutotitle={onAutotitle} onRead={onRead} onRename={onRename} onMove={onMove} onDelete={onDelete} first={actIndex === 0} last={actIndex === acts.length - 1} />
          {open && (chapters.length ? <ul className="outline-children" role="group">{chapters.map((chapter, chapterIndex) => renderChapter(chapter, chapterIndex, chapters.length))}</ul> : <p className="tree-empty">No chapters yet</p>)}
        </li>
      })}
      {directChapters.length > 0 && <>{acts.length > 0 && <li className="tree-group-label">Chapters without an act</li>}{directChapters.map((chapter, chapterIndex) => renderChapter(chapter, chapterIndex, directChapters.length))}</>}
    </ul>
    {!acts.length && !directChapters.length && <div className="outline-empty"><BookOpenText aria-hidden="true" /><p>Add a chapter to start this manuscript.</p></div>}
  </section>
}

function OutlineRow({ onDrafts, entity, label, wordCount, summaryState, selected = false, expandable = false, expanded = false, first, last, onToggle, onOpenScene, onOpenSummary, onCreate, onAutotitle, onRead, onRename, onMove, onChooseMove, onDelete }: {
  entity: StructuralEntity
  label: string
  wordCount: number | string
  summaryState: SummaryState
  selected?: boolean
  expandable?: boolean
  expanded?: boolean
  first: boolean
  last: boolean
  onToggle: (id: string) => void
  onOpenScene: (id: string) => void
  onOpenSummary: (entity: StructuralEntity) => void
  onCreate: (type: StructuralEntityType, parentId: string, format?: DraftFormat) => void
  onAutotitle: (entity: StructuralEntity) => void
  onRead: (entity: StructuralEntity) => void
  onRename: (entity: StructuralEntity) => void
  onMove: (entity: StructuralEntity, direction: -1 | 1) => void
  onDrafts?: () => void
  onChooseMove?: () => void
  onDelete: (entity: StructuralEntity) => void
}) {
  return <div className={`outline-row ${selected ? 'selected' : ''}`}>
    {expandable ? <IconButton className="tree-toggle" type="button" onClick={() => onToggle(entity.id)} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${entity.title}`}>{expanded ? <Minus /> : <Plus />}</IconButton> : <span className="tree-leaf-node" aria-hidden="true" />}
    <button className="tree-label" type="button" onClick={() => entity.type === 'scene' ? onOpenScene(entity.id) : onToggle(entity.id)}><small>{label} · {entity.type === 'scene' && (isPlayableMain(entity) ? 'Visual Novel · ' : 'Manuscript · ')}{typeof wordCount === 'number' ? formatWordCount(wordCount) : wordCount}</small><strong>{entity.title}</strong></button>
    <SummaryIcon state={summaryState} onOpen={() => onOpenSummary(entity)} />
    <OutlineActionsMenu onDrafts={onDrafts} entity={entity} first={first} last={last} onCreate={onCreate} onAutotitle={onAutotitle} onRead={onRead} onRename={onRename} onMove={onMove} onChooseMove={onChooseMove} onDelete={onDelete} />
  </div>
}

function OutlineActionsMenu({ onDrafts, entity, first, last, onCreate, onAutotitle, onRead, onRename, onMove, onChooseMove, onDelete }: {
  entity: StructuralEntity
  first: boolean
  last: boolean
  onCreate: (type: StructuralEntityType, parentId: string, format?: DraftFormat) => void
  onAutotitle: (entity: StructuralEntity) => void
  onRead: (entity: StructuralEntity) => void
  onRename: (entity: StructuralEntity) => void
  onMove: (entity: StructuralEntity, direction: -1 | 1) => void
  onDrafts?: () => void
  onChooseMove?: () => void
  onDelete: (entity: StructuralEntity) => void
}) {
  const [open, setOpen] = useState(false)
  const actions: ActionMenuItem[] = [
    ...(entity.type === 'scene' && onDrafts ? [{ label: 'Drafts', onSelect: onDrafts }] : []),
    ...(entity.type === 'act' ? [{ label: 'Add chapter', onSelect: () => onCreate('chapter', entity.id) }] : []),
    { label: 'Autotitle', onSelect: () => onAutotitle(entity) },
    ...(['scene', 'chapter'].includes(entity.type) ? [{ label: 'Read aloud', onSelect: () => onRead(entity) }] : []),
    { label: 'Rename', onSelect: () => onRename(entity) },
    ...(onChooseMove ? [{ label: 'Move to…', onSelect: onChooseMove }] : []),
    { label: 'Move up', onSelect: () => onMove(entity, -1), disabled: first },
    { label: 'Move down', onSelect: () => onMove(entity, 1), disabled: last },
    { label: 'Delete', onSelect: () => onDelete(entity), danger: true },
  ]
  return <ActionMenu title={entity.title} open={open} onToggle={() => setOpen(value => !value)} onClose={() => setOpen(false)} actions={actions} />
}

function NoteActionsMenu({ note, onPreview, onAutotitle, onRead, onRename, onDelete }: {
  note: NoteEntity
  onPreview?: (note: NoteEntity) => void
  onAutotitle: (entity: NoteEntity) => void
  onRead: (entity: NoteEntity) => void
  onRename: (entity: NoteEntity) => void
  onDelete: (entity: NoteEntity) => void
}) {
  const [open, setOpen] = useState(false)
  const actions: ActionMenuItem[] = [
    ...(onPreview ? [{ label: 'Preview', icon: <BookOpenText />, onSelect: () => onPreview(note) }] : []),
    { label: 'Autotitle', icon: <WandSparkles />, onSelect: () => onAutotitle(note) },
    { label: 'Read aloud', icon: <Volume2 />, onSelect: () => onRead(note) },
    { label: 'Rename', icon: <Pencil />, onSelect: () => onRename(note) },
    { label: 'Delete', icon: <Trash2 />, onSelect: () => onDelete(note), danger: true },
  ]
  return <ActionMenu title={note.title} open={open} onToggle={() => setOpen(value => !value)} onClose={() => setOpen(false)} actions={actions} />
}

function Notes({ notes, activeId, onVoiceMemo, speechBusy, onCreate, onOpen, onPreview, onAutotitle, onRead, onRename, onDelete }: {
  notes: NoteEntity[]
  activeId: string | null
  onVoiceMemo?: () => void
  speechBusy: boolean
  onCreate: () => void
  onOpen: (id: string) => void
  onPreview?: (note: NoteEntity) => void
  onAutotitle: (entity: NoteEntity) => void
  onRead: (entity: NoteEntity) => void
  onRename: (entity: NoteEntity) => void
  onDelete: (entity: NoteEntity) => void
}) {
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const visible = notes.filter((note) => !normalizedQuery || `${note.title} ${note.content}`.toLowerCase().includes(normalizedQuery))
  return <section className="notes-panel"><PanelHeader eyebrow="Reference" title="Notes" actions={<>
    {onVoiceMemo && <IconButton aria-label="Record voice memo" disabled={speechBusy} onClick={onVoiceMemo}><Mic /></IconButton>}
    <Button size="small" variant="secondary" leadingIcon={<Plus />} onClick={onCreate}>New</Button>
  </>} /><Input className="notes-search" type="search" leadingIcon={<Search aria-hidden="true" />} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search notes" aria-label="Search notes" />{visible.length ? visible.map((note) => <ResourceListRow key={note.id} selected={activeId === note.id} title={note.title} meta={formatEdited(note.updatedAt)} onOpen={() => onOpen(note.id)} actions={<NoteActionsMenu note={note} onPreview={onPreview} onAutotitle={onAutotitle} onRead={onRead} onRename={onRename} onDelete={onDelete} />} />) : <p className="content-empty">{query ? 'No matching notes.' : 'No notes yet.'}</p>}</section>
}


function ChatList({onOpen,activeChat,onSettings}:{onOpen:(title:string)=>void;activeChat:string;onSettings:()=>void}) { return <section><div className="panel-title"><div><small>Conversations</small><h2>Chats</h2></div><IconButton className="panel-icon-action" type="button" aria-label="Start new chat"><Plus aria-hidden="true" /></IconButton></div>{activeChat && <button className="current-chat" onClick={onSettings}><Settings2 aria-hidden="true" /><span><small>Current chat</small>{activeChat} settings</span><ChevronRight aria-hidden="true" /></button>}<Input className="panel-search" type="search" leadingIcon={<Search aria-hidden="true" />} placeholder="Search chats" aria-label="Search chats" />{chats.map(([title,preview,time]) => <button className="chat-row" key={title} onClick={() => onOpen(title)}><i><MessageCircle aria-hidden="true" /></i><span><strong>{title}</strong><small>{preview}</small></span><em>{time}</em></button>)}</section> }
function ChatSettings({title,onBack}:{title:string;onBack:()=>void}) { return <section><button className="back-list" onClick={onBack}><ArrowLeft aria-hidden="true" /> All chats</button><div className="panel-title"><div><small>Current chat</small><h2>{title}</h2></div></div><label className="panel-field"><span>System prompt</span><textarea defaultValue="You are a thoughtful story collaborator. Use only selected book context."/></label><label className="panel-field"><span>Model</span><select><option>Claude 3.7 Sonnet</option><option>GPT-4.1</option></select></label><label className="thinking"><span>Thinking<small>Allow longer internal reasoning</small></span><input type="checkbox" defaultChecked/></label><label className="panel-field"><span>Context</span><div className="chips"><button>Chapter 7 <X aria-hidden="true" /></button><button>Codex <X aria-hidden="true" /></button><button><Plus aria-hidden="true" /> Add</button></div></label></section> }

