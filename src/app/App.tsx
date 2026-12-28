import { chatSupportsTools } from '../shared/ai/model-catalog'
import { allowsAutocomplete, forTextProvider, roleProvider, textProviders, type TextRole } from '../features/settings/provider-profiles.ts'
import { THINKING_EFFORT_OPTIONS, normalizeThinkingEffort } from '../shared/ai/thinking-effort'
import TtsCacheSettings from '../features/speech/TtsCacheSettings'
import { captureCharacterFrame, type CharacterFrame } from '../features/chat/character-chat'
import { availableChatTools } from '../features/chat/chat-tool-availability'
import { sceneWritingValues, resolveSceneWriting } from '../features/writing/scene-writing'
import { previewLiveContext } from '../features/visual-novel/live/story-context'
import SettingsSectionTabs from '../features/settings/SettingsSectionTabs'
import SettingsBreadcrumbs from '../features/settings/SettingsBreadcrumbs'
import { ContextSourcePicker, ContextSourceInventory, ContextBudget, unusedAdditionalSourceIds } from '../shared/context/ContextControls'
import '../shared/context/context-settings-ux.css'
import Input from '../shared/ui/Input'
import Select from '../shared/ui/Select'
import Checkbox from '../shared/ui/Checkbox'
import Button, { IconButton } from '../shared/ui/Button'
import Disclosure from '../shared/ui/Disclosure'
import SearchableSelect from '../shared/ui/SearchableSelect'
import RadioGroup from '../shared/ui/RadioGroup'
import Tabs from '../shared/ui/Tabs'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import {
  ArrowLeft,
  Bot,
  Check,
  CircleHelp,
  Cloud,
  Home,
  Mic,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Trash2,
  Type,

  X,
} from 'lucide-react'
import {
  initialAiSettings,
  loadAiSettings,
  autocompleteDelayInputError,
  MIN_AUTOCOMPLETE_DELAY_MS,
  MAX_AUTOCOMPLETE_DELAY_MS,
  type AutocompleteSettings,
  CODEX_RESPONSE_LENGTH_PRESETS,
  STORY_RESPONSE_LENGTH_PRESETS,
  SUMMARY_RESPONSE_LENGTH_PRESETS,
  resetPromptComposition,
  withPromptComposition,
  withPromptSystemPrompt,
  type AiPrompts,
  type AiSettings,
} from '../shared/ai/ai-settings'
import {
  getBookContextSettings,
  loadDefaultBookContextSettings,
  isCodexEntryArchived,
  listEntitiesByBook,
  saveBookContextSettings,
  saveDefaultBookContextSettings,
  defaultBookContextSettings,
  type ArcEntity,
  type BookContextSettings,
  type GenerationContextProfile,
  type GenerationContextType,
  type SummarySourceType,
} from '../data/persistence'
import { bookTemplateValues, promptTemplateDiagnostics, promptVariables, renderPromptTemplate, type BookPromptValues } from '../shared/ai/prompt-template'
import PromptTemplateEditor, { type PromptTemplateEditorHandle } from '../features/settings/PromptTemplateEditor'
import { makePredefinedMessage, likelyReusablePrefix, normalizedRequestDiagnosticText, type NormalizedAssembledRequest, type PredefinedMessage, type PromptCompositionScope } from '../shared/ai/prompt-composition'
import { assembleStoryGenerationRequest, STORY_CONTINUE_FALLBACK } from '../features/writing/story-request'
import { assembleCodexGenerationRequest, CODEX_CONTINUE_FALLBACK } from '../features/codex/codex-request'
import { assembleSummaryGenerationRequest } from '../features/writing/summary-request'
import { buildSummarySource, type SummarySource } from '../features/writing/summary-service'
import { buildContextValues, contextLimitInputError, generationContextDiagnostics, type PreparedContextValues } from '../shared/context/context-service'
import { getChat, listChatMessages, saveChatContextProfile, type ChatEntity, type ChatMessageEntity } from '../features/chat/chat-service'
import { prepareChatSkillContext } from '../features/chat/chat-skills'
import { assembleChatGenerationRequest, finalizeChatProviderRequest } from '../features/chat/chat-request'
import { getCachedModelCatalog, providerModelEndpoint, saveModelCatalog, type ProviderModel } from '../shared/ai/model-catalog'
import { NOVELAI_DEFAULT_MODEL, NOVELAI_OUTPUT_OPTIONS, novelAiError, novelAiRequest } from '../shared/ai/novelai.ts'
import { FAKE_PROVIDER_MODEL } from '../shared/ai/fake-provider'
import { saveRequiredSettingsForLeave } from '../features/settings/settings-leave-policy'
import { fetchSpeechModels, type SpeechModel } from '../features/speech/tts-service'
import { fetchTranscriptionModels, type SttModel } from '../features/speech/stt-service'
import SyncSettingsPanel from '../features/sync/SyncSettingsPanel'
import '../features/settings/response-length-settings.css'
import '../shared/context/context-limit-settings.css'
import '../features/codex/codex-archive.css'
import '../features/codex/codex-summary.css'
import '../features/speech/tts.css'
import '../features/codex/codex-triggers.css'
import '../features/settings/settings-save-recovery.css'
import SettingsProfilesPanel, { BookProfilesPanel, bookProfileKinds, type SettingsProfilesPanelRef, type ProfileEditorProps, type GlobalSettingsSection } from '../features/settings/SettingsProfilesPanel'
import { SETTINGS_PROFILES_EVENT, loadSettingsProfiles, resolveProfileSettings, resolveProfileUiSettings, type SettingsProfileLibrary, type BookProfileSelections } from '../features/settings/settings-profiles'
import { getBookProfileSelections, saveBookProfileSelections } from '../data/persistence'
import { getActiveUiSettings, setActiveUiSettings } from '../features/settings/ui-settings'
import { loadBookImageSettings } from '../features/images/book-image-settings'
import type { ImageSettings } from '../features/images/image-generation-types'

type SettingsTab = 'profiles' | 'ai' | 'context' | 'appearance' | 'application' | 'speech' | 'images' | 'sync'
type ContextSection = Exclude<GenerationContextType, 'note'>
type ModelRole = 'main' | 'support' | 'codex' | 'chat' | 'character'
type RequestPreviewMessage = {
  key: string
  role: 'system' | 'user' | 'assistant' | 'tool'
  title: string
  detail: string
  content: string
  reasoning?: string
  omitted?: boolean
  references?: string[]
  diagnostics?: string[]
}


const modelRoles: ReadonlyArray<{ key: ModelRole; label: string; description: string }> = [
  { key: 'main', label: 'Main · Story writing', description: 'Writes story prose.' },
  { key: 'support', label: 'Support · Summaries & titles', description: 'Creates summaries and titles.' },
  { key: 'codex', label: 'Codex · Worldbuilding', description: 'Builds world and lore entries.' },
  { key: 'chat', label: 'Chat · Assistant', description: 'Sets the default for new chats.' },
  { key: 'character', label: 'Character chat · Roleplay', description: 'Separate model and thinking for new character chats.' },
]
function formatContext(value?: number) {
  if (!value) return 'Context unknown'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 ? 1 : 0)}m context`
  return `${Math.round(value / 1000)}k context`
}

function textModelConnectionKey(settings: Pick<AiSettings, 'provider' | 'baseUrl' | 'apiKey'>) {
  return `${settings.provider}\n${providerModelEndpoint(settings)}\n${settings.apiKey.trim()}`
}

function cachedTextModelCatalog(settings: Pick<AiSettings, 'provider' | 'baseUrl' | 'apiKey'>) {
  return settings.provider === 'fake' ? { models: [FAKE_PROVIDER_MODEL] } : getCachedModelCatalog(settings)
    ?? (settings.provider === 'novelai' ? { models: [NOVELAI_DEFAULT_MODEL] } : undefined)
}

function ttsCatalogConnectionKey(settings: AiSettings['speech']) {
  return settings.apiKey.trim()
}

function sttCatalogConnectionKey(settings: AiSettings['speech']) {
  return `${settings.apiKey.trim()}\n${settings.openaiApiKey.trim()}`
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError'
}
export type SettingsPanelHandle = {
  requestLeave(destination: () => void): void
  saveContext(): Promise<boolean>
}

type ContextDraft =
  | { kind: 'book'; bookId: string; value: BookContextSettings }
  | { kind: 'chat'; chatId: string; profile: GenerationContextProfile }
  | { kind: 'default'; value: BookContextSettings }

function contextDraftKey(draft: ContextDraft) {
  return draft.kind === 'book' ? `book:${draft.bookId}` : draft.kind === 'chat' ? `chat:${draft.chatId}` : 'default'
}

type AiSettingsProps = {
  embedded?: boolean
  panelRef?: Ref<SettingsPanelHandle>
  ownerKind?: 'world' | 'book'
  initialTab?: SettingsTab
  onGlobalSettings?: () => void
  onLastBook?: () => void
  lastBookTitle?: string
  initialProfileId?: string
  mediaReturn?: 'Gallery' | 'Create' | 'Review'
  onHome?: () => void
  onBack?: () => void
  onSaved?: (settings: AiSettings) => void
  book?: { id: string; title: string; contextType?: GenerationContextType; currentDocumentId?: string; currentDocumentText?: string; alternateDraft?: boolean; visualNovelDraftId?: string; insertionPosition?: number; promptValues?: BookPromptValues; chatId?: string; currentSummary?: { id: string; sourceEntityId: string; sourceType: SummarySourceType; content: string } }
}

function readProfileLibrary(): { library?: SettingsProfileLibrary; error?: string } {
  try { return { library: loadSettingsProfiles() } }
  catch (failure) { return { error: failure instanceof Error ? failure.message : 'Settings profiles could not be loaded. Saved data was not changed.' } }
}

export default function App(props: AiSettingsProps) {
  const [loaded, setLoaded] = useState(readProfileLibrary)
  const settingsPanelRef = useRef<SettingsPanelHandle | null>(null)
  useImperativeHandle(props.panelRef, () => ({
    requestLeave: destination => settingsPanelRef.current ? settingsPanelRef.current.requestLeave(destination) : destination(),
    saveContext: () => settingsPanelRef.current?.saveContext() ?? Promise.resolve(false),
  }))
  const Root = props.embedded ? 'section' : 'main'
  if (!loaded.library) return <Root className="app-shell ai-settings-shell">
    <section className="settings-page">
      <h1>Settings unavailable</h1>
      <p role="alert">{loaded.error}</p>
      <div className="profile-actions">
        <Button onClick={() => setLoaded(readProfileLibrary())}>Retry loading</Button>
        {props.onHome && <Button onClick={props.onHome}>Home</Button>}
        {props.onBack && <Button onClick={props.onBack} autoFocus={!!props.mediaReturn} variant={props.mediaReturn ? 'primary' : 'secondary'}>
          {props.mediaReturn ? `Back to ${props.mediaReturn}` : 'Close settings'}
        </Button>}
      </div>
    </section>
  </Root>
  return <SettingsApp {...props} panelRef={settingsPanelRef} initialLibrary={loaded.library} />
}

function SettingsApp({ embedded = false, panelRef, ownerKind = 'book', onHome, onBack, onSaved, onGlobalSettings, onLastBook, lastBookTitle, initialProfileId, mediaReturn, book, initialTab = 'ai', initialLibrary }: AiSettingsProps & { initialLibrary: SettingsProfileLibrary }) {
  const [settings, setSettings] = useState<AiSettings>(initialAiSettings)
  const [library, setLibrary] = useState(initialLibrary)
  const [selections, setSelections] = useState<BookProfileSelections | null>(null)
  const [profileError, setProfileError] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileLoadVersion, setProfileLoadVersion] = useState(0)
  const [localGlobal, setLocalGlobal] = useState(Boolean(book && initialProfileId))
  const [editChatRoles, setEditChatRoles] = useState(false)
  const [editProfileId, setEditProfileId] = useState(initialProfileId ?? (!book && initialTab === 'images' ? initialLibrary.defaults.image : !book && initialTab === 'speech' ? initialLibrary.defaults.tts : undefined))
  const profilePanelRef = useRef<SettingsProfilesPanelRef | null>(null)
  const profileSavingRef = useRef(false)
  const profileSaveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const initialKind = initialLibrary.profiles.find(profile => profile.id === initialProfileId)?.kind
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(book && !initialProfileId ? initialTab === 'context' ? 'context' : 'profiles' : initialKind === 'ui' ? 'appearance' : initialTab === 'context' ? 'application' : initialTab === 'speech' || initialTab === 'images' ? 'ai' : initialTab)
  const [contextSection, setContextSection] = useState<ContextSection>(() => book?.contextType === 'codex' || book?.contextType === 'chat' ? book.contextType : ownerKind === 'world' ? 'codex' : 'scene')
  const [contextSettings, setContextSettings] = useState<BookContextSettings>(defaultBookContextSettings)
  const [applicationContext, setApplicationContext] = useState(loadDefaultBookContextSettings)
  const [applicationContextError, setApplicationContextError] = useState('')
  const [chatContextProfile, setChatContextProfile] = useState<GenerationContextProfile | null>(null)
  const [contextSources, setContextSources] = useState<ArcEntity[]>([])
  const [contextSaved, setContextSaved] = useState(true)
  const [contextSaveError, setContextSaveError] = useState('')
  const [contextReady, setContextReady] = useState(!book)
  const [contextLoadVersion, setContextLoadVersion] = useState(0)
  const [leaveRecoveryOpen, setLeaveRecoveryOpen] = useState(false)
  const [leaveSaving, setLeaveSaving] = useState(false)
  const contextSaveVersionRef = useRef(0)
  const contextSaveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const contextLoadQueueRef = useRef<Promise<void>>(Promise.resolve())
  const contextDraftsRef = useRef(new Map<string, ContextDraft>())
  const contextDiscardingRef = useRef(false)
  const contextLatestRef = useRef({ bookId: book?.id, chatId: book?.chatId, ready: !book, saved: true, settings: contextSettings, chatProfile: chatContextProfile })
  const activeContextScopeRef = useRef({ bookId: book?.id, chatId: book?.chatId })
  activeContextScopeRef.current = { bookId: book?.id, chatId: book?.chatId }
  const pendingLeaveDestinationRef = useRef<(() => void) | null>(null)
  const leaveSavingRef = useRef(false)
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved
  const isBookSettings = Boolean(book) && !localGlobal
  const Root = embedded ? 'section' : 'main'
  useImperativeHandle(panelRef, () => ({ requestLeave: navigate, saveContext }))

  useEffect(() => {
    if (embedded) setContextSection(book?.contextType === 'codex' || book?.contextType === 'chat' ? book.contextType : ownerKind === 'world' ? 'codex' : 'scene')
  }, [embedded, book?.id, book?.contextType, ownerKind])

  useEffect(() => {
    try {
      if (!isBookSettings || selections) setActiveUiSettings(resolveProfileUiSettings(isBookSettings ? selections ?? undefined : undefined))
    } catch (failure) { setProfileError(failure instanceof Error ? failure.message : 'The selected UI profile could not be applied.') }
  }, [isBookSettings, selections, library])
  useEffect(() => {
    if (!initialProfileId || initialProfileId === editProfileId) return
    const destination = () => { const nextTab = loadSettingsProfiles().profiles.find(profile => profile.id === initialProfileId)?.kind === 'ui' ? 'appearance' : 'ai'; setEditChatRoles(false); setEditProfileId(initialProfileId); setLocalGlobal(Boolean(book)); setSettingsTab(nextTab) }
    if (!isBookSettings) profilePanelRef.current?.requestLeave(destination)
    else void leaveSettings(destination)
  }, [initialProfileId])

  useEffect(() => {
    let cancelled = false
    let reloadVersion = 0
    async function reload() {
      const version = ++reloadVersion
      try {
        const nextSelections = book ? await getBookProfileSelections(book.id) : undefined
        if (cancelled || version !== reloadVersion) return
        const nextLibrary = loadSettingsProfiles()
        const defaultSelections = Object.fromEntries(bookProfileKinds.map(kind => [kind, nextLibrary.defaults[kind]])) as BookProfileSelections
        const effective = resolveProfileSettings(nextSelections ?? defaultSelections, loadAiSettings().favorites)
        setLibrary(nextLibrary); setSelections(nextSelections ?? null); setSettings(effective); setProfileError('')
      } catch (error) {
        if (!cancelled && version === reloadVersion) setProfileError(error instanceof Error ? error.message : 'Profiles could not be loaded. No changes have been saved.')
      }
    }
    setSelections(null)
    void reload()
    window.addEventListener(SETTINGS_PROFILES_EVENT, reload)
    window.addEventListener('storage', reload)
    return () => { cancelled = true; window.removeEventListener(SETTINGS_PROFILES_EVENT, reload); window.removeEventListener('storage', reload) }
  }, [book?.id, profileLoadVersion])

  async function selectBookProfile(kind: keyof BookProfileSelections, id: string) {
    if (!book || !selections || profileSavingRef.current) return
    const next = { ...selections, [kind]: id }
    profileSavingRef.current = true; setProfileBusy(true); setProfileError('')
    const pending = (async () => {
      try {
        const saved = await saveBookProfileSelections(book.id, next, { kind, previous: selections[kind] })
        if (activeContextScopeRef.current.bookId !== book.id) return
        const effective = resolveProfileSettings(saved, loadAiSettings().favorites)
        setSelections(saved); setSettings(effective); onSavedRef.current?.(effective)
      } catch (error) {
        if (activeContextScopeRef.current.bookId === book.id) setProfileError(error instanceof Error ? error.message : 'Profile selection could not be saved. The previous selection is unchanged.')
      }
      finally { profileSavingRef.current = false; setProfileBusy(false) }
    })()
    profileSaveQueueRef.current = pending
    await pending
  }

  function updateContextSaveStatus() {
    const saved = contextLatestRef.current.ready && contextDraftsRef.current.size === 0
    contextLatestRef.current.saved = saved
    setContextSaved(saved)
    if (saved) setContextSaveError('')
  }

  useEffect(() => {
    let cancelled = false
    const bookId = book?.id
    const chatId = book?.chatId
    contextLatestRef.current = { ...contextLatestRef.current, bookId, chatId, ready: false, saved: false }
    setContextReady(false)
    setContextSaved(false)
    setContextSaveError('')
    const pending = (async () => {
      try {
        // Drain writes before reading a new scope; retained failed drafts take precedence.
        await contextSaveQueueRef.current
        const [value, entities, chat] = bookId
          ? await Promise.all([getBookContextSettings(bookId), listEntitiesByBook(bookId), chatId ? getChat(chatId) : Promise.resolve(undefined)])
          : [loadDefaultBookContextSettings(), [], undefined] as const
        if (cancelled) return
        const bookDraft = contextDraftsRef.current.get(bookId ? `book:${bookId}` : 'default')
        const chatDraft = chatId ? contextDraftsRef.current.get(`chat:${chatId}`) : undefined
        const nextSettings = bookDraft && bookDraft.kind !== 'chat' ? { ...bookDraft.value, lastOpenedSceneId: value.lastOpenedSceneId } : value
        const nextChatProfile = chatDraft?.kind === 'chat' ? chatDraft.profile : chat?.contextProfile ?? null
        contextLatestRef.current = { bookId, chatId, ready: true, saved: false, settings: nextSettings, chatProfile: nextChatProfile }
        setContextSettings(nextSettings)
        setChatContextProfile(nextChatProfile)
        setContextSources([...entities])
        setContextReady(true)
        updateContextSaveStatus()
        if (contextDraftsRef.current.size) setContextSaveError('Context could not be saved. Your selections are still here.')
      } catch {
        if (!cancelled) { setContextSaved(false); setContextSaveError('Context settings could not be loaded. Reopen settings to try again.') }
      }
    })()
    contextLoadQueueRef.current = pending
    return () => { cancelled = true }
  }, [book?.id, book?.chatId, contextLoadVersion])

  useEffect(() => {
    if (!embedded || !book) return
    let cancelled = false
    let refreshVersion = 0
    const bookId = book.id
    const chatId = book.chatId
    async function refresh(event?: Event) {
      const changedBookId = (event as CustomEvent<{ bookId?: string }> | undefined)?.detail?.bookId
      if (changedBookId && changedBookId !== bookId) return
      const version = ++refreshVersion
      try {
        await contextLoadQueueRef.current
        const [entities, persisted, chat] = await Promise.all([listEntitiesByBook(bookId), getBookContextSettings(bookId), chatId ? getChat(chatId) : Promise.resolve(undefined)])
        const latest = contextLatestRef.current
        if (cancelled || version !== refreshVersion || !latest.ready || latest.bookId !== bookId || latest.chatId !== chatId) return
        setContextSources(entities)
        // Only reference metadata follows persistence; source refreshes never replace the draft.
        if (latest.settings.lastOpenedSceneId !== persisted.lastOpenedSceneId) {
          latest.settings = { ...latest.settings, lastOpenedSceneId: persisted.lastOpenedSceneId }
          setContextSettings(latest.settings)
        }
        if (chatId && !contextDraftsRef.current.has(`chat:${chatId}`)) {
          latest.chatProfile = chat?.contextProfile ?? null
          setChatContextProfile(latest.chatProfile)
        }
      } catch {
        if (!cancelled && version === refreshVersion) setContextSaveError('Context sources could not be refreshed. Your selections are still here.')
      }
    }
    void refresh()
    const events = ['arc-entity-changed', 'arc-worlds-changed', 'arc-chat-changed']
    for (const event of events) window.addEventListener(event, refresh)
    return () => { cancelled = true; for (const event of events) window.removeEventListener(event, refresh) }
  }, [embedded, book?.id, book?.chatId, book?.currentDocumentId, book?.contextType, contextLoadVersion])

  function queueContextDraft(draft: ContextDraft): Promise<void> {
    const key = contextDraftKey(draft)
    const version = contextSaveVersionRef.current
    const pending = contextSaveQueueRef.current.then(async () => {
      // A newer edit or explicit discard supersedes queued, not-yet-started work.
      if (version !== contextSaveVersionRef.current || contextDraftsRef.current.get(key) !== draft) return
      try {
        let saved: BookContextSettings | undefined
        if (draft.kind === 'chat') await saveChatContextProfile(draft.chatId, draft.profile)
        else if (draft.kind === 'default') saved = saveDefaultBookContextSettings(draft.value)
        else saved = await saveBookContextSettings(draft.bookId, draft.value, { preserveSceneAnchor: true })
        if (version !== contextSaveVersionRef.current || contextDraftsRef.current.get(key) !== draft) return
        contextDraftsRef.current.delete(key)
        const latest = contextLatestRef.current
        if (saved && (draft.kind === 'book' ? latest.bookId === draft.bookId : !latest.bookId)) {
          latest.settings = saved
          setContextSettings(saved)
        }
        updateContextSaveStatus()
      } catch {
        if (version === contextSaveVersionRef.current && contextDraftsRef.current.get(key) === draft) {
          contextLatestRef.current.saved = false
          setContextSaved(false)
          setContextSaveError('Context could not be saved. Your selections are still here.')
        }
      }
    })
    contextSaveQueueRef.current = pending
    return pending
  }

  async function drainSettingsQueues() {
    // An edit may enqueue another write while this barrier is waiting.
    let profiles: Promise<void>
    let context: Promise<void>
    do {
      profiles = profileSaveQueueRef.current
      context = contextSaveQueueRef.current
      await Promise.all([profiles, context])
    } while (profiles !== profileSaveQueueRef.current || context !== contextSaveQueueRef.current)
  }

  async function saveContext(): Promise<boolean> {
    if (contextDiscardingRef.current) return false
    try {
      await drainSettingsQueues()
      await contextLoadQueueRef.current
      await drainSettingsQueues()
      const latest = contextLatestRef.current
      const scope = activeContextScopeRef.current
      if (contextDiscardingRef.current || !latest.ready || latest.bookId !== scope.bookId || latest.chatId !== scope.chatId) return false
      // Check synchronous dirty state only after all automatically queued saves finish.
      if (!latest.saved) {
        for (const draft of contextDraftsRef.current.values()) void queueContextDraft(draft)
        await drainSettingsQueues()
      }
      return contextLatestRef.current.saved && contextDraftsRef.current.size === 0
    } catch {
      setContextSaveError('Context could not be saved. Your selections are still here.')
      return false
    }
  }

  async function saveContextDefaults(): Promise<boolean> {
    // Leaving an unloaded panel is safe; generation requires the stricter readiness barrier.
    if (!contextLatestRef.current.ready && !contextDraftsRef.current.size) return true
    if (!(await saveContext())) return false
    return true
  }

  function updateContextDefaults(value: BookContextSettings, section: GenerationContextType = 'scene') {
    const latest = contextLatestRef.current
    if (contextDiscardingRef.current || !latest.ready || latest.bookId !== book?.id || latest.chatId !== book?.chatId) return
    setContextSaveError('')
    let draft: ContextDraft
    if (section === 'chat' && book?.chatId) {
      latest.chatProfile = value.profiles.chat
      setChatContextProfile(latest.chatProfile)
      draft = { kind: 'chat', chatId: book.chatId, profile: latest.chatProfile }
    } else {
      latest.settings = value
      setContextSettings(value)
      draft = book ? { kind: 'book', bookId: book.id, value } : { kind: 'default', value }
    }
    contextDraftsRef.current.set(contextDraftKey(draft), draft)
    updateContextSaveStatus()
    if (!book) {
      try {
        const saved = saveDefaultBookContextSettings(value)
        contextDraftsRef.current.delete(contextDraftKey(draft))
        latest.settings = saved
        setContextSettings(saved)
        updateContextSaveStatus()
      } catch {
        latest.saved = false
        setContextSaved(false)
        setContextSaveError('Context could not be saved. Your selections are still here.')
      }
      return
    }
    void queueContextDraft(draft)
  }

  function saveApplicationContext(next: BookContextSettings): boolean {
    setApplicationContext(next)
    try { setApplicationContext(saveDefaultBookContextSettings(next)); setApplicationContextError(''); return true }
    catch { setApplicationContextError('Context defaults could not be saved. Your draft is retained for retry.'); return false }
  }
  function selectSettingsTab(tab: SettingsTab) {
    if (tab === settingsTab) return
    const destination = () => setSettingsTab(tab)
    if (!isBookSettings) profilePanelRef.current?.requestLeave(destination)
    else destination()
  }
  async function leaveSettings(destination?: () => void) {
    if (!destination || leaveSavingRef.current) return
    pendingLeaveDestinationRef.current = destination
    leaveSavingRef.current = true; setLeaveSaving(true)
    await profileSaveQueueRef.current
    const saved = await saveRequiredSettingsForLeave([
          () => saveContextDefaults(),
          ...(applicationContextError ? [async () => saveApplicationContext(applicationContext)] : []),
        ])
    leaveSavingRef.current = false; setLeaveSaving(false)
    if (!saved) { setLeaveRecoveryOpen(true); return }
    setLeaveRecoveryOpen(false); pendingLeaveDestinationRef.current = null
    try { destination() } catch (failure) { setProfileError(failure instanceof Error ? failure.message : 'Settings navigation failed. Your draft is still here.') }
  }
  function navigate(destination?: () => void) {
    if (!destination) return
    if (!isBookSettings) profilePanelRef.current?.requestLeave(() => { void leaveSettings(destination) })
    else void leaveSettings(destination)
  }
  async function leaveSettingsWithoutSaving() {
    const destination = pendingLeaveDestinationRef.current
    if (!destination || leaveSavingRef.current || !window.confirm('Leave without saving Context? Unsaved changes will be lost.')) return
    const scope = activeContextScopeRef.current
    leaveSavingRef.current = true; setLeaveSaving(true)
    contextDiscardingRef.current = true
    contextSaveVersionRef.current += 1
    try {
      await contextSaveQueueRef.current.catch(() => undefined)
      await contextLoadQueueRef.current
      const [persisted, chat] = scope.bookId
        ? await Promise.all([getBookContextSettings(scope.bookId), scope.chatId ? getChat(scope.chatId) : Promise.resolve(undefined)])
        : [loadDefaultBookContextSettings(), undefined] as const
      const active = activeContextScopeRef.current
      if (active.bookId !== scope.bookId || active.chatId !== scope.chatId) throw new Error('Context scope changed while discarding.')
      // Discard only after persisted values can replace both the draft refs and the visible controls.
      contextLatestRef.current = { ...scope, ready: true, saved: false, settings: persisted, chatProfile: chat?.contextProfile ?? null }
      setContextSettings(persisted)
      setChatContextProfile(contextLatestRef.current.chatProfile)
      setContextReady(true)
      contextDraftsRef.current.clear()
      updateContextSaveStatus()
      setLeaveRecoveryOpen(false); pendingLeaveDestinationRef.current = null
      try { destination() } catch (failure) { setProfileError(failure instanceof Error ? failure.message : 'Settings navigation failed.') }
    } catch {
      contextLatestRef.current.saved = false
      setContextSaved(false)
      setContextSaveError('Context could not be reloaded. Your unsaved selections are still here.')
      setLeaveRecoveryOpen(true)
    } finally {
      contextDiscardingRef.current = false
      leaveSavingRef.current = false; setLeaveSaving(false)
    }
  }
  function openGlobalProfile(id?: string, chatRoles = false) {
    navigate(() => { const nextTab = loadSettingsProfiles().profiles.find(profile => profile.id === id)?.kind === 'ui' ? 'appearance' : 'ai'; setEditChatRoles(chatRoles); setEditProfileId(id); setSettingsTab(nextTab); setLocalGlobal(true) })
  }
  const visibleContextSettings = contextSection === 'chat' && chatContextProfile
    ? { ...contextSettings, profiles: { ...contextSettings.profiles, chat: chatContextProfile } }
    : contextSettings
  const globalSection = (settingsTab === 'appearance' || settingsTab === 'application' || settingsTab === 'sync' ? settingsTab : 'ai') as GlobalSettingsSection
  const bookReturnActions = !mediaReturn && (localGlobal && book || onLastBook || localGlobal && onBack) ? (
    <div className="global-settings-return" aria-label="Return to book">
      {localGlobal && book && <button className="settings-return-link" type="button" disabled={leaveSaving} onClick={() => navigate(() => { setLocalGlobal(false); setSettingsTab('profiles') })}>Back to Profiles · {book.title}</button>}
      {(onLastBook || localGlobal && onBack) && <button className="settings-return-link" type="button" disabled={leaveSaving} onClick={() => navigate(onLastBook ?? onBack)}>Back to last book{lastBookTitle || book?.title ? ` · ${lastBookTitle || book?.title}` : ''}</button>}
    </div>
  ) : null
  return <Root className="app-shell ai-settings-shell">
    <aside className="settings-rail" aria-label={`${isBookSettings ? 'Book' : 'Global'} settings navigation`}>
      <div className="rail-header">
        {embedded && onBack && <IconButton className="settings-close" type="button" onClick={() => navigate(onBack)} aria-label="Close settings" disabled={leaveSaving}><X aria-hidden="true" /></IconButton>}
        {mediaReturn && onBack ? <>
          <Button autoFocus variant="primary" leadingIcon={<ArrowLeft />} disabled={leaveSaving} onClick={() => navigate(onBack)}>Back to {mediaReturn}</Button>
          <IconButton aria-label="Back to library" disabled={leaveSaving} onClick={() => navigate(onHome)}><Home /></IconButton>
        </> : <button className="home-button" type="button" onClick={() => navigate(onHome)} disabled={leaveSaving} aria-label="Back to library"><Home aria-hidden="true" /><b>Home</b></button>}
        {isBookSettings && <IconButton className="global-settings-button" type="button" onClick={() => onGlobalSettings ? navigate(onGlobalSettings) : openGlobalProfile()} disabled={leaveSaving} aria-label="Global Settings" title="Global Settings"><Settings aria-hidden="true" /></IconButton>}
        {!embedded && onBack && <IconButton className="settings-close" type="button" onClick={() => navigate(onBack)} aria-label="Close settings" disabled={leaveSaving}><X aria-hidden="true" /></IconButton>}</div>
      <nav>{(isBookSettings ? ([['profiles', Bot, 'Profiles'], ['context', SlidersHorizontal, 'Context']] as const) : ([['ai', Bot, 'AI'], ['appearance', Type, 'UI'], ['application', SlidersHorizontal, 'Application'], ['sync', Cloud, 'Sync']] as const)).map(([key, Icon, label]) => <button key={key} className={settingsTab === key ? 'active' : ''} type="button" aria-current={settingsTab === key ? 'page' : undefined} onClick={() => selectSettingsTab(key)}><Icon aria-hidden="true" /><span>{label}</span></button>)}</nav>
      <p>{isBookSettings ? 'Choose shared profiles for this book. Context remains local to this book or chat.' : 'Shared profiles update linked books after Save. Connections stay local and never enter backups.'}</p>
    </aside>
    <section className="settings-page" aria-labelledby="page-title">
      {isBookSettings && book && <div className="settings-book-scope">
        <SettingsBreadcrumbs items={[ownerKind === 'world' ? 'World settings' : 'Book settings', book.title, settingsTab === 'context' ? 'Context' : 'Profiles']} />
        {settingsTab !== 'context' && <p className="profile-help">Profile assignments apply only to this book. Editing a shared profile can affect other books.</p>}
      </div>}
      {!isBookSettings && profileError && <p className="status error" role="alert">{profileError}</p>}
      {leaveRecoveryOpen && <section className="settings-save-recovery" role="alert"><div><strong>Settings weren’t saved</strong><span>Your unsaved changes are still here.</span></div><div className="profile-actions"><Button disabled={leaveSaving} onClick={() => { void leaveSettings(pendingLeaveDestinationRef.current ?? undefined) }}>Retry</Button><Button disabled={leaveSaving} onClick={() => { void leaveSettingsWithoutSaving() }}>Leave without saving</Button></div></section>}
      {isBookSettings ? settingsTab === 'context' ? <>
        {profileError && selections && <p className="status error" role="alert">{profileError}<Button size="small" onClick={() => setProfileLoadVersion(version => version + 1)}>Retry profiles</Button></p>}
        {!contextReady || !selections ? <section className="settings-card"><h1 id="page-title">Context</h1><p role="status">{contextSaveError || profileError || 'Loading context and profiles…'}</p>{(contextSaveError || profileError) && <Button onClick={() => { setContextLoadVersion(version => version + 1); setProfileLoadVersion(version => version + 1) }}>Retry loading</Button>}</section> : book && <>
          {ownerKind === 'world' && <div><button disabled aria-describedby="world-story-settings-disabled">Story</button><p id="world-story-settings-disabled">Story settings are available only in Books · Настройки истории доступны только в книгах</p></div>}
          <SettingsSectionTabs tabs={ownerKind === 'world' ? contextSections.filter(([id]) => id !== 'scene') : contextSections} active={contextSection} onChange={setContextSection} idPrefix="context" label="Context type" />
          <div role="tabpanel" id={`context-panel-${contextSection}`} aria-labelledby={`context-tab-${contextSection}`}>
            <ContextSettings embedded={embedded} ownerKind={ownerKind} bookId={book.id} bookTitle={book.title} bookPromptValues={book.promptValues} type={contextSection} visualNovelDraftId={contextSection === 'scene' && book.contextType === 'scene' ? book.visualNovelDraftId : undefined} alternateDraft={contextSection === 'scene' && book.contextType === 'scene' && book.alternateDraft} currentDocumentId={(book.contextType ?? 'scene') === contextSection ? book.currentDocumentId : undefined} currentDocumentText={(book.contextType ?? 'scene') === contextSection ? book.currentDocumentText : undefined} insertionPosition={(book.contextType ?? 'scene') === contextSection ? book.insertionPosition : undefined} chatId={contextSection === 'chat' ? book.chatId : undefined} settings={settings} value={visibleContextSettings} sources={contextSources} saved={contextSaved} saveError={contextSaveError} onRetry={() => { void saveContextDefaults() }} onChange={(value) => updateContextDefaults(value, contextSection)} />
          </div>
          {book.currentSummary && <BookSummaryPreview book={book} settings={settings} />}
        </>}
      </> : <BookProfilesPanel library={library} selections={selections} textProvider={settings.provider} busy={profileBusy} error={profileError} onRetry={() => setProfileLoadVersion(version => version + 1)} onChange={(kind, id) => { void selectBookProfile(kind, id) }} onEdit={openGlobalProfile} />
      : <SettingsProfilesPanel key={editProfileId ?? 'global'} ref={profilePanelRef} section={globalSection} initialProfileId={editProfileId} initialChatRoles={editChatRoles} bookSelections={localGlobal ? selections : undefined} bookOriginTitle={localGlobal ? book?.title : undefined} returnActions={bookReturnActions} onSaved={() => { const effective = resolveProfileSettings(selections ?? Object.fromEntries(bookProfileKinds.map(kind => [kind, loadSettingsProfiles().defaults[kind]])) as BookProfileSelections, loadAiSettings().favorites); setSettings(effective); onSavedRef.current?.(effective) }} renderEditor={props => <ProfileEditor key={`${props.kind}-${editProfileId ?? ''}`} {...props} book={book} />} application={<><TtsCacheSettings /><GlobalContextDefaults value={applicationContext} saved={!applicationContextError} saveError={applicationContextError} onRetry={() => saveApplicationContext(applicationContext)} onChange={saveApplicationContext} /></>} sync={<SyncSettingsPanel />} />}
    </section>
  </Root>
}

function ProfileEditor({ settings, onChange, kind, library, book, chatRoles = false, textProviderControl }: ProfileEditorProps & { book?: AiSettingsProps['book'] }) {
  const promptTab: keyof AiPrompts = kind === 'codex' ? 'lore' : kind === 'summary' ? 'summarize' : kind === 'chat' || kind === 'character' ? 'assistant' : 'story'


  const [defaultModels, setModels] = useState<ProviderModel[]>([])
  const [roleCatalogs, setRoleCatalogs] = useState<Partial<Record<AiSettings['provider'], ProviderModel[]>>>({})
  const [refreshRole, setRefreshRole] = useState<TextRole>()
  const [promptVariableQuery, setPromptVariableQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState('Add an API key, then reload the model list.')
  const [statusKind, setStatusKind] = useState<'quiet' | 'success' | 'error'>('quiet')
  const [summaryPreviewSource, setSummaryPreviewSource] = useState<SummarySource | null>(null)
  const [summaryPreviewError, setSummaryPreviewError] = useState('')
  const latestAiSettingsRef = useRef(settings)
  latestAiSettingsRef.current = settings
  const modelRefreshSequenceRef = useRef(0)
  const modelRefreshControllerRef = useRef<AbortController | null>(null)
  const promptEditorRef = useRef<PromptTemplateEditorHandle | null>(null)


  useEffect(() => {
    let cancelled = false
    const summary = book?.currentSummary
    setSummaryPreviewSource(null)
    setSummaryPreviewError('')
    if (!summary) return () => { cancelled = true }
    void buildSummarySource(summary.sourceEntityId).then((source) => {
      if (!cancelled) setSummaryPreviewSource(source)
    }).catch(() => {
      if (!cancelled) setSummaryPreviewError('The current Summary source could not be prepared for preview.')
    })
    return () => { cancelled = true }
  }, [book?.currentSummary?.id, book?.currentSummary?.sourceEntityId, book?.currentSummary?.content])

  useEffect(() => () => {
    modelRefreshSequenceRef.current += 1
    modelRefreshControllerRef.current?.abort()
    modelRefreshControllerRef.current = null
  }, [])

  useEffect(() => {
    invalidateModelRefresh()
    setRefreshRole(undefined)
    setRoleCatalogs({})
    const cached = cachedTextModelCatalog(settings)
    setModels(cached?.models ?? [])
    setStatus(settings.provider === 'novelai' ? 'NovelAI is text only. Choose a different connection for chat tools or automatic suggestions.' : cached ? `${cached.models.length} cached models available.` : 'Reload the global connection’s model catalog to choose a model.')
  }, [settings.provider, settings.apiKey, settings.baseUrl])
  function changeAiSettings(transform: (current: AiSettings) => AiSettings) {
    const next = transform(latestAiSettingsRef.current)
    latestAiSettingsRef.current = next
    onChange(next)
  }
  function invalidateModelRefresh() {
    modelRefreshSequenceRef.current += 1
    modelRefreshControllerRef.current?.abort()
    modelRefreshControllerRef.current = null
    setLoading(false)
  }

  function update<K extends keyof AiSettings>(key: K, value: AiSettings[K]) { changeAiSettings((current) => ({ ...current, [key]: value })) }
  function updateAutocomplete<K extends keyof AutocompleteSettings>(key: K, value: AutocompleteSettings[K]) {
    changeAiSettings(current => ({ ...current, autocomplete: { ...current.autocomplete, [key]: value } }))
  }
  function selectModel(kind: ModelRole, id: string) {
    const contextLength = modelsFor(kind).find((model) => model.id === id)?.context_length
    changeAiSettings((current) => kind === 'main'
      ? { ...current, mainModel: id, mainModelContextLength: contextLength }
      : kind === 'support' ? { ...current, supportModel: id, supportModelContextLength: contextLength } : kind === 'chat' ? { ...current, chatModel: id, chatModelContextLength: contextLength } : kind === 'character' ? { ...current, characterModel: id, characterModelContextLength: contextLength } : { ...current, codexModel: id, codexModelContextLength: contextLength })
  }
  function modelsFor(role: TextRole): ProviderModel[] {
    const provider = roleProvider(settings, role)
    if (provider === settings.provider) return defaultModels
    return roleCatalogs[provider] ?? cachedTextModelCatalog(forTextProvider(settings, provider))?.models ?? []
  }
  function chooseProvider(role: TextRole, provider: AiSettings['provider'] | '') {
    invalidateModelRefresh()
    setRefreshRole(undefined)
    setStatusKind('quiet')
    setStatus('Check the model selection and save the profile to apply changes.')
    changeAiSettings(current => {
      const roleProviders = { ...current.roleProviders }
      if (provider) roleProviders[role] = provider
      else delete roleProviders[role]
      const next = { ...current, roleProviders: Object.keys(roleProviders).length ? roleProviders : undefined }
      if (roleProvider(current, role) === roleProvider(next, role)) {
        if (role === 'autocomplete' && automaticNeedsOptIn) next.autocomplete = { ...current.autocomplete, enabled: false }
        return next
      }
      // An ID and context length from another catalog may identify a different model.
      if (role === 'autocomplete') return { ...next, autocomplete: { ...current.autocomplete, model: '', enabled: false } }
      return { ...next, [`${role}Model`]: '', [`${role}ModelContextLength`]: undefined }
    })
  }
  function roleControls(role: TextRole, label: string) {
    const provider = roleProvider(settings, role)
    const connection = forTextProvider(settings, provider)
    const override = provider !== settings.provider
    return <>
      <div className="role-provider-controls">
        <Select label={`${label} provider`} value={settings.roleProviders?.[role] ?? ''}
          onChange={event => chooseProvider(role, event.target.value as AiSettings['provider'] | '')}>
          <option value="">Use default · {textProviders[settings.provider]}</option>
          {Object.entries(textProviders).filter(([id]) => role !== 'autocomplete' || id !== 'novelai')
            .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
        {override && <Button size="small" disabled={loading} onClick={() => { void refreshModels(role) }}>{loading && refreshRole === role ? 'Loading…' : `Reload ${textProviders[provider]} models`}</Button>}
      </div>
      {override && refreshRole === role && <p className={`status ${statusKind}`} role="status">{status}</p>}
      {provider !== 'fake' && (!connection.apiKey.trim() || !connection.baseUrl.trim()) && <p className="profile-help">Set up {textProviders[provider]} in AI → Connections before generating.</p>}
    </>
  }
  async function refreshModels(role?: TextRole) {
    invalidateModelRefresh()
    setRefreshRole(role)
    const target = (current: AiSettings) => role ? forTextProvider(current, roleProvider(current, role)) : current
    const requestSettings = target(latestAiSettingsRef.current)
    const publish = (list: ProviderModel[]) => {
      if (role) setRoleCatalogs(previous => ({ ...previous, [requestSettings.provider]: list }))
      else setModels(list)
    }
    if (requestSettings.provider === 'fake') {
      invalidateModelRefresh()
      publish([FAKE_PROVIDER_MODEL])
      setStatus('1 local testing model available. No network request was made.')
      setStatusKind('success')
      return
    }
    if (!requestSettings.apiKey.trim()) { setStatus('Enter an API key before loading models.'); setStatusKind('error'); return }
    if ((requestSettings.provider === 'compatible' || requestSettings.provider === 'litellm') && !requestSettings.baseUrl.trim()) { setStatus(`Enter the ${requestSettings.provider === 'litellm' ? 'LiteLLM base URL' : 'compatible provider endpoint'} first.`); setStatusKind('error'); return }
    modelRefreshControllerRef.current?.abort()
    const requestId = ++modelRefreshSequenceRef.current
    const connectionKey = textModelConnectionKey(requestSettings)
    const controller = new AbortController()
    modelRefreshControllerRef.current = controller
    const ownsRequest = () => requestId === modelRefreshSequenceRef.current && textModelConnectionKey(target(latestAiSettingsRef.current)) === connectionKey
    setLoading(true); setStatus('Contacting the provider…'); setStatusKind('quiet')
    try {
      const options = requestSettings.provider === 'novelai'
        ? novelAiRequest(requestSettings.apiKey, 'application/json')
        : { headers: { Accept: 'application/json', Authorization: `Bearer ${requestSettings.apiKey.trim()}` } }
      const response = await fetch(providerModelEndpoint(requestSettings), { ...options, signal: controller.signal })
      if (requestSettings.provider === 'novelai' && !response.ok) throw novelAiError(response.status, 'text')
      const payload = await response.json().catch(() => ({})) as { data?: ProviderModel[]; message?: string; error?: { message?: string } }
      if (!response.ok) throw new Error(payload.error?.message || payload.message || `Provider returned ${response.status}.`)
      const nextModels = Array.isArray(payload.data) ? payload.data.filter((model) => typeof model.id === 'string' && model.id.length > 0) : []
      if (!ownsRequest()) return
      if (requestSettings.provider === 'novelai' && !nextModels.length) throw new Error('NovelAI returned an empty model catalog.')
      const cached = saveModelCatalog(requestSettings, nextModels)
      publish(nextModels)
      setStatus(nextModels.length ? (cached.persisted ? `${nextModels.length} models cached.` : `${nextModels.length} models loaded, but the browser could not persist the cache.`) : 'The provider returned no models.')
      setStatusKind(nextModels.length && cached.persisted ? 'success' : 'error')
    } catch (error) {
      if (!ownsRequest() || isAbortError(error)) return
      const cached = cachedTextModelCatalog(requestSettings)
      if (cached?.models.length) {
        publish(cached.models)
        const reason = error instanceof Error ? error.message : 'Could not refresh the model list.'
        setStatus(requestSettings.provider === 'novelai' ? `Refresh failed. Keeping the previous model list. ${reason}` : `Refresh failed; keeping ${cached.models.length} cached models. ${reason}`)
      } else {
        publish([])
        setStatus(error instanceof Error ? error.message : 'Could not load the model list.')
      }
      setStatusKind('error')
    } finally {
      if (requestId === modelRefreshSequenceRef.current) {
        if (modelRefreshControllerRef.current === controller) modelRefreshControllerRef.current = null
        setLoading(false)
      }
    }
  }
  const autocompleteProvider = roleProvider(settings, 'autocomplete')
  const automaticNeedsOptIn = !allowsAutocomplete(settings)
  const autocompleteModels = kind === 'text' && !chatRoles ? modelsFor('autocomplete') : []
  const activePrompt = settings.promptCompositions[promptTab].systemPrompt
  const responseLengthScope = promptTab === 'lore' ? 'codex' : promptTab === 'summarize' ? 'summary' : promptTab === 'story' ? 'story' : null
  const activeResponseLength = responseLengthScope ? settings.responseLengths[responseLengthScope] : ''
  const activeResponseLengthPresets = responseLengthScope === 'story'
    ? STORY_RESPONSE_LENGTH_PRESETS
    : responseLengthScope === 'codex' ? CODEX_RESPONSE_LENGTH_PRESETS : SUMMARY_RESPONSE_LENGTH_PRESETS
  const basePromptPreviewValues = book?.promptValues
    ? bookTemplateValues({ ...book.promptValues, responseLength: activeResponseLength })
    : undefined
  const promptPreviewValues = promptTab === 'summarize' && basePromptPreviewValues && book?.currentSummary && summaryPreviewSource
    ? {
        ...basePromptPreviewValues,
        'target.type': summaryPreviewSource.source.type === 'codexEntry' ? 'Codex entry' : summaryPreviewSource.source.type[0].toUpperCase() + summaryPreviewSource.source.type.slice(1),
        'target.title': summaryPreviewSource.source.title,
        'target.source': summaryPreviewSource.content,
        'target.previous_summary': summaryPreviewSource.previousSummary ?? '',
      }
    : basePromptPreviewValues
  const activePromptDiagnostics = promptTemplateDiagnostics(activePrompt, promptTab, promptPreviewValues)
  const compositionPromptDiagnostics = [activePrompt, ...settings.promptCompositions[promptTab].predefinedMessages.filter((message) => message.enabled).map((message) => message.template)]
    .flatMap((template) => promptTemplateDiagnostics(template, promptTab, promptPreviewValues))
  const activePromptErrors = compositionPromptDiagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  const activePromptWarnings = compositionPromptDiagnostics.filter((diagnostic) => diagnostic.severity === 'warning')
  const normalizedVariableQuery = promptVariableQuery.trim().toLowerCase()
  const availablePromptVariables = promptVariables.filter((variable) => variable.scopes.includes(promptTab))
    .filter((variable) => !normalizedVariableQuery || `${variable.name} ${variable.description}`.toLowerCase().includes(normalizedVariableQuery))
  const localPromptPreview = activePromptErrors.length ? '' : renderPromptTemplate(activePrompt, promptPreviewValues ?? {})
  const summaryNormalizedRequest = promptTab === 'summarize' && !activePromptErrors.length && book?.currentSummary && summaryPreviewSource && book.promptValues
    ? assembleSummaryGenerationRequest({
        composition: settings.promptCompositions.summarize,
        book: { ...book.promptValues, responseLength: settings.responseLengths.summary },
        responseLength: settings.responseLengths.summary,
        summary: { id: book.currentSummary.id, content: summaryPreviewSource.previousSummary ?? '' },
        target: { id: summaryPreviewSource.source.id, type: summaryPreviewSource.source.type, title: summaryPreviewSource.source.title, source: summaryPreviewSource.content },
        sourceDiagnostics: summaryPreviewSource.diagnostics,
      })
    : null
  if (kind === 'tts' || kind === 'stt') return <SpeechSettingsPanel kind={kind} settings={settings} onChange={speech => changeAiSettings(current => ({ ...current, speech }))} />
  return <>
        {kind === 'text' && <section className="settings-card models-card">
          <div className="card-heading"><div><span>02</span><h2>Models</h2></div><p>{chatRoles ? 'Choose the models and prompts for new conversations. Writing shares this text profile. Existing chats keep their saved choices.' : 'Main writes, Support summarizes and enhances prompts, and Codex builds your world. Choose conversation models in Chat.'}</p></div>
          <div className="text-provider-controls">
            {textProviderControl}
            <Button onClick={() => { void refreshModels() }} disabled={loading} leadingIcon={<RefreshCw aria-hidden="true" />}>{loading ? 'Loading models…' : 'Reload model list'}</Button>
          </div>
          <p className={`status ${statusKind}`} role="status">{refreshRole ? `Default · ${textProviders[settings.provider]}` : status}</p>
          {(settings.provider === 'novelai' || Object.values(settings.roleProviders ?? {}).includes('novelai')) && <Select
            label="NovelAI output limit"
            description="Maximum tokens per reply for writing, summaries and chat. This is separate from the context cap and the length requested in your prompt. NovelAI may stop sooner."
            value={settings.novelaiMaxTokens}
            onChange={event => update('novelaiMaxTokens', Number(event.target.value))}
          >
            {NOVELAI_OUTPUT_OPTIONS.map(tokens => <option key={tokens} value={tokens}>{tokens.toLocaleString()} tokens</option>)}
          </Select>}
          <div className="model-role-settings">{modelRoles.filter(({ key }) => (key === 'chat' || key === 'character') === chatRoles).map(({ key: role, label, description }) => {
            const models = modelsFor(role)
            const configuredModel = settings[`${role}Model`].trim()
            const mainModel = settings.mainModel.trim()
            const emptyTitle = role === 'codex' || role === 'chat' || role === 'character' ? `Use Main · ${textProviders[roleProvider(settings, 'main')]} · ${mainModel || 'not selected'}` : `No ${label.split(' · ')[0]} model`
            const emptySubtitle = role === 'main'
              ? 'Story generation will be unavailable'
              : role === 'support'
                ? 'Summaries and prompt enhancement will be unavailable'
                : 'No separate model for this role'
            const effectiveModel = role === 'codex' || role === 'chat' || role === 'character' ? configuredModel || mainModel : configuredModel
            const priority = role === 'main'
              ? effectiveModel ? `Effective model: ${effectiveModel}. Main has no fallback.` : 'Effective model: none. Main has no fallback, so story generation is unavailable.'
              : role === 'support'
                ? effectiveModel ? `Effective model: ${effectiveModel}. Support has priority for summaries, prompt enhancement, and automatic titles.` : mainModel ? `Effective model: none for summaries or prompt enhancement. Automatic titles alone fall back to Main: ${mainModel}.` : 'Effective model: none. Summaries, prompt enhancement, and automatic titles are unavailable.'
                : role === 'codex'
                  ? effectiveModel ? `Effective model: ${effectiveModel}. Priority: Codex, then Main.` : 'Effective model: none. Priority: Codex, then Main; Codex generation is unavailable when both are empty.'
                  : effectiveModel ? `Effective model for new ${role === 'character' ? 'character ' : ''}chats: ${effectiveModel}. Priority: ${role === 'character' ? 'Character chat' : 'Chat'}, then Main. Existing chats keep their own model.` : `Effective model for new chats: none. Priority: ${role === 'character' ? 'Character chat' : 'Chat'}, then Main. Existing chats keep their own model.`
            return <section className="model-role-setting" key={role} aria-labelledby={`${role}-model-heading`}>
              <header><h3 id={`${role}-model-heading`}>{label}</h3><p>{description}</p></header>
              {roleControls(role, label.split(' · ')[0])}
              <SearchableSelect
                label="Catalog model"
                value={settings[`${role}Model`]}
                searchPlaceholder={`Search ${label.split(' · ')[0]} models`}
                emptyText={models.length ? 'No models match that search.' : 'Reload the provider model list first.'}
                description="Choose a model returned by the provider. Favorites are listed first."
                options={[
                  { value: '', title: emptyTitle, subtitle: emptySubtitle },
                  ...(!models.some(model => model.id === settings[`${role}Model`]) && settings[`${role}Model`] ? [{ value: settings[`${role}Model`], title: settings[`${role}Model`], subtitle: 'Unlisted provider model', badges: ['Custom ID'] }] : []),
                  ...[...models].sort((a, b) => Number(settings.favorites.includes(b.id)) - Number(settings.favorites.includes(a.id))).map(model => ({ value: model.id, title: model.name || model.id, subtitle: model.name && model.name !== model.id ? model.id : undefined, meta: formatContext(model.context_length), badges: [settings.favorites.includes(model.id) ? 'Favorite' : '', model.architecture?.modality || 'Text'].filter(Boolean) })),
                ]}
                onChange={modelId => selectModel(role, modelId)}
              />
              <Input label="Exact model ID" description="This edits the same model selection as the catalog picker. Use it only when the provider supports a model that is missing from the loaded catalog." value={settings[`${role}Model`]} onChange={event => selectModel(role, event.target.value)} placeholder={(role === 'codex' || role === 'chat' || role === 'character') ? 'Leave empty to use Main' : 'Enter an unlisted model ID'} />
              <Select label="Thinking effort" description={role === 'chat' || role === 'character' ? 'Copied to new chats; each chat can change it.' : 'Used whenever this role runs, including when its model falls back to Main.'} value={settings[`${role}ThinkingEffort`]} onChange={event => update(`${role}ThinkingEffort`, normalizeThinkingEffort(event.target.value))}>{THINKING_EFFORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
              {(role === 'main' || role === 'codex') && <Input label={role === 'main' ? 'Story / Main context cap' : 'Codex model context cap'} value={role === 'main' ? settings.mainEffectiveContextLimit : settings.codexEffectiveContextLimit} onChange={event => update(role === 'main' ? 'mainEffectiveContextLimit' : 'codexEffectiveContextLimit', event.target.value)} placeholder="Model maximum" error={contextLimitInputError(role === 'main' ? settings.mainEffectiveContextLimit : settings.codexEffectiveContextLimit) || undefined} description={`${formatContext(settings[`${role}ModelContextLength`])}. The model hard maximum still wins. ${role === 'codex' && !settings.codexModel.trim() ? 'Codex falls back to Main, so the Main cap applies.' : 'Empty means no additional cap.'}`} />}
              {(role === 'chat' || role === 'character') && <Select label={role === 'chat' ? 'Chat prompt preset' : 'Character chat prompt preset'} description="Copied from the selected book text profile into new chats; existing chat overrides are unchanged." value={(role === 'chat' ? settings.chatPromptPresetId : settings.characterPromptPresetId) || library.defaults[role]} onChange={event => update(role === 'chat' ? 'chatPromptPresetId' : 'characterPromptPresetId', event.target.value)}>{library.profiles.filter(profile => profile.kind === role).map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</Select>}
              <p className="effective-model-note">{priority} {effectiveModel && `Connection · ${textProviders[roleProvider(settings, configuredModel ? role : 'main')]}`}</p>
              {(role === 'chat' || role === 'character') && <Select label="Max model rounds per response" description="Default for new chats. One assistant model request is one round; several tools in that request still count as one. Existing chats keep their own limit." value={role === 'chat' ? settings.chatMaxModelRounds : settings.characterMaxModelRounds} onChange={event => update(role === 'chat' ? 'chatMaxModelRounds' : 'characterMaxModelRounds', Number(event.target.value))}>{Array.from({ length: 32 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</Select>}
            </section>
          })}
            {!chatRoles && <section className="model-role-setting" aria-labelledby="autocomplete-model-heading">
              <header><h3 id="autocomplete-model-heading">Autocomplete</h3><p>Suggest a short continuation after a pause while writing a scene.</p></header>
              {roleControls('autocomplete', 'Autocomplete')}
              {autocompleteProvider === 'novelai' ? <p className="profile-help">NovelAI requires an explicit request. Select another provider for autocomplete.</p> : <>
              {automaticNeedsOptIn && <p className="profile-help">Select {textProviders[autocompleteProvider]} explicitly above to allow automatic requests on this connection.</p>}
              <Checkbox label="Enable autocomplete" disabled={automaticNeedsOptIn} checked={!automaticNeedsOptIn && settings.autocomplete.enabled} onChange={event => updateAutocomplete('enabled', event.target.checked)} />
              <p className="profile-linked-warning" role="note">Opt in only if you agree to automatically send manuscript excerpts while typing to {settings.roleProviders?.autocomplete ? textProviders[autocompleteProvider] : 'the active global text connection'}. After Save, this applies to every book linked to this Text profile and may incur provider costs. Cancellation may still be billed. Unsaved changes send nothing; Save itself does not start a request.</p>
              <SearchableSelect
                label="Catalog model"
                value={settings.autocomplete.model}
                searchPlaceholder="Search Autocomplete models"
                emptyText={autocompleteModels.length ? 'No models match that search.' : 'Reload the provider model list first.'}
                description="Choose an explicit autocomplete model from this connection. No fallback to Main or any other role."
                options={[
                  { value: '', title: 'No Autocomplete model', subtitle: 'Choose a model before autocomplete can run' },
                  ...(!autocompleteModels.some(model => model.id === settings.autocomplete.model) && settings.autocomplete.model ? [{ value: settings.autocomplete.model, title: settings.autocomplete.model, subtitle: 'Unlisted provider model', badges: ['Custom ID'] }] : []),
                  ...[...autocompleteModels].sort((a, b) => Number(settings.favorites.includes(b.id)) - Number(settings.favorites.includes(a.id))).map(model => ({ value: model.id, title: model.name || model.id, subtitle: model.name && model.name !== model.id ? model.id : undefined, meta: formatContext(model.context_length), badges: [settings.favorites.includes(model.id) ? 'Favorite' : '', model.architecture?.modality || 'Text'].filter(Boolean) })),
                ]}
                onChange={modelId => updateAutocomplete('model', modelId)}
              />
              <Input label="Exact model ID" description="Edits the same autocomplete selection. An unlisted ID is preserved when the global provider changes; verify its compatibility or explicitly select another model." value={settings.autocomplete.model} onChange={event => updateAutocomplete('model', event.target.value)} placeholder="Choose an explicit autocomplete model" />
              <p className="effective-model-note">{settings.autocomplete.model.trim() ? `Autocomplete model: ${settings.autocomplete.model.trim()}. No role fallback.` : 'Autocomplete is unavailable until you explicitly choose a model. Main is never substituted.'}</p>
              <Input label="Autocomplete delay (ms)" description="Pause before requesting a suggestion, 100–10000 milliseconds. Independent of Text reveal speed." type="number" min={MIN_AUTOCOMPLETE_DELAY_MS} max={MAX_AUTOCOMPLETE_DELAY_MS} step="1" value={Number.isFinite(settings.autocomplete.delayMs) ? settings.autocomplete.delayMs : ''} onChange={event => updateAutocomplete('delayMs', event.target.value === '' ? NaN : Number(event.target.value))} error={autocompleteDelayInputError(settings.autocomplete.delayMs) || undefined} />
              <Select label="Autocomplete length" description="Independent of Story, Codex, and Summary response length presets." value={settings.autocomplete.length} onChange={event => updateAutocomplete('length', event.target.value === 'sentence' ? 'sentence' : 'phrase')}><option value="phrase">Short phrase</option><option value="sentence">One sentence</option></Select>
              </>}
            </section>}
          </div>
        </section>}

        {kind !== 'text' && <section className="settings-card prompts-card">
          <div className="card-heading"><div><span>03</span><h2>Prompts</h2></div><p>System prompt, ordered predefined messages, then Arc’s current instruction.</p></div>
          <div key={promptTab}>
          {kind === 'character' && <p className="profile-help">Character chat presets preserve roleplay context. Character participants, story cutoff, and knowledge restrictions stay local to each chat and are enforced separately from this prompt.</p>}
          {responseLengthScope && <div className="response-length-setting">
            <label htmlFor={`${responseLengthScope}-response-length`}><span><strong>Response length</strong><em>{promptTab === 'story' ? 'Story' : promptTab === 'lore' ? 'Codex' : 'Summary'}</em></span><textarea id={`${responseLengthScope}-response-length`} value={activeResponseLength} onChange={(event) => changeAiSettings((current) => ({ ...current, responseLengths: { ...current.responseLengths, [responseLengthScope]: event.target.value } }))} placeholder="Leave empty to let the model decide." /></label>
            <div className="response-length-presets" aria-label={`${responseLengthScope} response length presets`}>{activeResponseLengthPresets.map((preset) => <button type="button" key={preset.label} onClick={() => changeAiSettings((current) => ({ ...current, responseLengths: { ...current.responseLengths, [responseLengthScope]: preset.value } }))}>{preset.label}</button>)}</div>
            {![activePrompt, ...settings.promptCompositions[promptTab].predefinedMessages.filter(message => message.enabled).map(message => message.template)].some(template => /{{\s*response\.length\s*}}/.test(template)) && <div className="response-length-warning" role="status"><strong>Not included in this prompt</strong><p>Response length has no effect until an enabled template includes it.</p><button type="button" onClick={() => changeAiSettings(current => withPromptSystemPrompt(current, promptTab, `${current.promptCompositions[promptTab].systemPrompt}\n\n{% if response.length %}\nResponse length: {{response.length}}\n{% endif %}`))}>Add to prompt</button></div>}
            <small>Available as <code>{'{{response.length}}'}</code> only in this generation scope. It is sent only where an enabled template references it.</small>
          </div>}
          <h3 className="prompt-section-label">System prompt</h3>
          <PromptTemplateEditor
            ref={promptEditorRef}
            value={settings.promptCompositions[promptTab].systemPrompt}
            diagnostics={activePromptDiagnostics}
            ariaLabel={`${promptTab} system prompt template`}
            onChange={(value) => changeAiSettings((current) => withPromptSystemPrompt(current, promptTab, value))}
          />
          <PredefinedMessages
            scope={promptTab}
            messages={settings.promptCompositions[promptTab].predefinedMessages}
            previewValues={promptPreviewValues}
            onChange={(messages) => changeAiSettings((current) => withPromptComposition(current, promptTab, { ...current.promptCompositions[promptTab], predefinedMessages: messages }))}
          />
          <div className={`prompt-validation-summary ${activePromptErrors.length ? 'invalid' : activePromptWarnings.length ? 'warning' : 'valid'}`} role="status">
            <strong>{activePromptErrors.length
              ? `${activePromptErrors.length} template error${activePromptErrors.length === 1 ? '' : 's'} — generation is blocked`
              : activePromptWarnings.length
                ? `${activePromptWarnings.length} preview warning${activePromptWarnings.length === 1 ? '' : 's'}`
                : 'Template is valid'}</strong>
            {compositionPromptDiagnostics.length > 0 && <ul>{compositionPromptDiagnostics.map((diagnostic, index) => <li key={`${diagnostic.code}-${diagnostic.from}-${index}`}><b>{diagnostic.severity === 'error' ? 'Error' : 'Warning'}:</b> {diagnostic.message}</li>)}</ul>}
          </div>
          <details className="prompt-local-preview">
            <summary>Rendered preview</summary>
            {activePromptErrors.length
              ? <p role="alert">Fix the template errors above to render this prompt.</p>
              : <pre>{localPromptPreview || '[This prompt renders as empty with the current preview values.]'}</pre>}
          </details>
          {promptTab === 'summarize' && <SummaryRequestPreview
            request={summaryNormalizedRequest}
            source={summaryPreviewSource}
            error={summaryPreviewError}
            hasCurrentSummary={Boolean(book?.currentSummary)}
            model={settings.supportModel}
            modelContextLength={settings.supportModelContextLength}
          />}
          <details className="prompt-reference">
            <summary><CircleHelp aria-hidden="true" /><span>Variables & syntax</span></summary>
            <div className="prompt-syntax"><span>Insert a value</span><code>{'{{book.title}}'}</code><span>Include a block only when a value exists</span><code>{'{% if book.genre %}Genre: {{book.genre}}{% endif %}'}</code></div>
            <Input className="prompt-variable-search" label="Search variables" type="search" value={promptVariableQuery} onChange={(event) => setPromptVariableQuery(event.target.value)} placeholder={`Search ${promptTab} variables`} />
            <div className="prompt-variable-list">{availablePromptVariables.map((variable) => {
              const previewName = variable.aliasFor ?? variable.name
              const previewValue = promptPreviewValues?.[previewName]
              const hasPreviewValue = Boolean(promptPreviewValues && Object.prototype.hasOwnProperty.call(promptPreviewValues, previewName))
              return <div key={variable.name}>
                <button type="button" onClick={() => promptEditorRef.current?.insert(`{{${variable.name}}}`)}><code>{`{{${variable.name}}}`}</code></button>
                <span>{variable.description}<small>{variable.stability === 'stable' ? 'Stable' : variable.stability === 'book-state' ? 'Changes with book/settings' : 'Changes each generation'}{promptPreviewValues ? ` · ${hasPreviewValue ? (previewValue?.trim() ? 'available now' : 'empty now') : 'resolved at generation time'}` : ''}</small></span>
                <button type="button" className="insert-condition" onClick={() => promptEditorRef.current?.insert(`{% if ${variable.name} %}\n{{${variable.name}}}\n{% endif %}`)}>Insert if block</button>
              </div>
            })}{!availablePromptVariables.length && <p>No variables match that search.</p>}</div>
          </details>
          <div className="prompt-footer"><button type="button" onClick={() => { if (window.confirm('Reset this prompt and all predefined messages to the Arc default?')) changeAiSettings((current) => resetPromptComposition(current, promptTab)) }}>Reset prompt composition</button></div></div>
        </section>}
  </>
}

function BookSummaryPreview({ book, settings }: { book: NonNullable<AiSettingsProps['book']>; settings: AiSettings }) {
  const [source, setSource] = useState<SummarySource | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    setSource(null); setError('')
    if (book.currentSummary) void buildSummarySource(book.currentSummary.sourceEntityId).then(value => { if (!cancelled) setSource(value) }).catch(() => { if (!cancelled) setError('The current Summary source could not be prepared for preview.') })
    return () => { cancelled = true }
  }, [book.currentSummary?.id, book.currentSummary?.sourceEntityId])
  const composition = settings.promptCompositions.summarize
  const templateError = [composition.systemPrompt, ...composition.predefinedMessages.filter(message => message.enabled).map(message => message.template)].flatMap(template => promptTemplateDiagnostics(template, 'summarize')).find(diagnostic => diagnostic.severity === 'error')
  const request = source && book.currentSummary && book.promptValues && !templateError ? assembleSummaryGenerationRequest({ composition: settings.promptCompositions.summarize, book: { ...book.promptValues, responseLength: settings.responseLengths.summary }, responseLength: settings.responseLengths.summary, summary: { id: book.currentSummary.id, content: source.previousSummary ?? '' }, target: { id: source.source.id, type: source.source.type, title: source.source.title, source: source.content }, sourceDiagnostics: source.diagnostics }) : null
  return <SummaryRequestPreview request={request} source={source} error={error || templateError?.message || ''} hasCurrentSummary={Boolean(book.currentSummary)} model={settings.supportModel} modelContextLength={settings.supportModelContextLength} />
}

const contextSections: ReadonlyArray<readonly [ContextSection, string]> = [
  ['scene', 'Story'],
  ['codex', 'Codex'],
  ['chat', 'Chat'],
]


function SummaryRequestPreview({ request, source, error, hasCurrentSummary, model, modelContextLength }: {
  request: NormalizedAssembledRequest | null
  source: SummarySource | null
  error: string
  hasCurrentSummary: boolean
  model: string
  modelContextLength?: number
}) {
  const diagnostics = request && model.trim()
    ? generationContextDiagnostics(model.trim(), modelContextLength, '', normalizedRequestDiagnosticText(request))
    : null
  const exactPreview = request?.providerMessages.map((message) => `${message.role.toUpperCase()}:\n\n${message.content || '[empty]'}`).join('\n\n---\n\n') ?? ''
  return <section className="settings-card context-preview-card summary-request-preview">
    <div className="card-heading"><div><span>04</span><h2>Summary request preview</h2></div><p>{model.trim() ? `Model: ${model.trim()}. ` : ''}Exact normalized request for the open Summary.</p></div>
    {error ? <p className="context-preview-error" role="alert">{error}</p> : !hasCurrentSummary ? <p className="context-preview-empty">Open a Scene, Chapter, Act, or Codex Summary to preview its authoritative source and complete request.</p> : !request || !source ? <p className="context-preview-empty">Preparing authoritative Summary source…</p> : <>
      {diagnostics && <div className={`context-budget ${!diagnostics.fits ? 'over' : diagnostics.warning ? 'warning' : ''}`}><strong>{diagnostics.requestTokens.toLocaleString()} estimated input tokens · {Math.round(diagnostics.usageRatio * 100)}% of usable budget</strong><span>Effective limit: {diagnostics.effectiveContextTokens.toLocaleString()} · Response reserve: {diagnostics.responseReserveTokens.toLocaleString()}</span>{!diagnostics.fits && <small>Over the usable budget. Generation will be refused; Arc will not trim authoritative source material.</small>}</div>}
      <div className="codex-context-representations"><strong>Authoritative source construction</strong>{source.diagnostics.map((item, index) => <span key={`${item.sourceId}-${index}`}><b>{item.title || item.sourceId}</b><em>{item.representation || item.type || 'Source'}{item.reason ? ` · ${item.reason}` : ''}</em></span>)}</div>
      <div className="context-budget"><strong>Likely reusable prefix: {likelyReusablePrefix(request.parts, (name) => promptVariables.find((variable) => variable.name === name)?.stability).partCount} message(s)</strong><span>Reuse stops before the first message that references turn-dynamic target data.</span></div>
      <div className="context-preview-rendered">{request.parts.map((part) => <section key={part.id} className={part.omitted ? 'omitted' : ''}><header><h3>{part.name || part.sourceId || part.id}</h3><span>{part.role?.toUpperCase() ?? 'NO ROLE'} · {part.ownership} · {part.sourceKind}{part.omitted ? ' · omitted' : ''}</span></header>{part.content ? <div className="context-preview-copy">{part.content}</div> : <p className="context-preview-empty">This message is empty.</p>}{part.referencedVariables.length ? <p className="context-preview-empty">References: {part.referencedVariables.map((reference) => `{{${reference}}}`).join(', ')}</p> : null}{part.dynamicVariables?.length ? <ul>{part.dynamicVariables.flatMap((item) => item.sources.map((value) => <li key={`${part.id}-${item.variable}-${value.sourceId}`}>{item.variable}: {value.title || value.sourceId} · {value.representation || value.type}</li>))}</ul> : null}</section>)}</div>
      <Disclosure className="context-preview-raw" title="View message stack"><pre>{exactPreview}</pre></Disclosure>
    </>}
  </section>
}

function PredefinedMessages({ scope = 'story', messages, previewValues, onChange }: { scope?: PromptCompositionScope; messages: PredefinedMessage[]; previewValues?: Record<string, string>; onChange: (messages: PredefinedMessage[]) => void }) {
  const [deletedMessage, setDeletedMessage] = useState<{ message: PredefinedMessage; index: number } | null>(null)
  const updateMessage = (id: string, patch: Partial<PredefinedMessage>) => onChange(messages.map((message) => message.id === id ? { ...message, ...patch } : message))
  const moveMessage = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= messages.length) return
    const next = [...messages]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }
  const scopeLabel = scope === 'story' ? 'Story' : scope === 'lore' ? 'Codex' : scope === 'summarize' ? 'Summary' : 'Chat'
  return <section className="story-predefined" aria-label={`${scopeLabel} predefined messages`}>
    <header><div><strong>Predefined messages</strong><span>Sent in this order between the System prompt and {scope === 'assistant' ? 'real Chat history' : 'Arc’s current instruction'}.</span></div><button type="button" onClick={() => onChange([...messages, makePredefinedMessage({ name: 'New message', role: 'user' })])}><Plus aria-hidden="true" /> Add message</button></header>
    {deletedMessage && <div className="message-undo" role="status">Message deleted<button type="button" onClick={() => { const next = [...messages]; next.splice(Math.min(deletedMessage.index, next.length), 0, deletedMessage.message); onChange(next); setDeletedMessage(null) }}>Undo</button></div>}
    {messages.map((message, index) => {
      const diagnostics = promptTemplateDiagnostics(message.template, scope, previewValues)
      const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
      return <article key={message.id} className={!message.enabled ? 'disabled' : ''}>
        <div className="story-message-toolbar">
          <label><span>Name</span><input value={message.name ?? ''} onChange={(event) => updateMessage(message.id, { name: event.target.value })} placeholder="Optional label" /></label>
          <label><span>Role</span><select value={message.role} onChange={(event) => updateMessage(message.id, { role: event.target.value as PredefinedMessage['role'] })}><option value="system">System</option><option value="user">User</option><option value="assistant">Assistant</option></select></label>
          <label className="story-message-enabled"><input type="checkbox" checked={message.enabled} onChange={(event) => updateMessage(message.id, { enabled: event.target.checked })} /><span>Enabled</span></label>
          <div className="story-message-actions"><IconButton type="button" disabled={index === 0} onClick={() => moveMessage(index, -1)} aria-label={`Move ${message.name || 'message'} up`}>↑</IconButton><IconButton type="button" disabled={index === messages.length - 1} onClick={() => moveMessage(index, 1)} aria-label={`Move ${message.name || 'message'} down`}>↓</IconButton><IconButton type="button" onClick={() => { setDeletedMessage({ message, index }); onChange(messages.filter((candidate) => candidate.id !== message.id)) }} aria-label={`Delete ${message.name || 'message'}`}><Trash2 aria-hidden="true" /></IconButton></div>
        </div>
        <PromptTemplateEditor value={message.template} diagnostics={diagnostics} ariaLabel={`${message.name || `${scopeLabel} message ${index + 1}`} template`} onChange={(template) => updateMessage(message.id, { template })} />
        <small className={errors.length ? 'story-message-error' : ''}>{errors.length ? `${errors.length} error${errors.length === 1 ? '' : 's'} — generation is blocked` : message.enabled ? `Message ${index + 1} · ${message.role}` : `Message ${index + 1} · omitted while disabled`}</small>
      </article>
    })}
    {!messages.length && <p>No predefined messages. Only the System prompt and Arc’s current instruction will be sent.</p>}
  </section>
}

function ContextSaveStatus({ saved, error, onRetry }: { saved: boolean; error: string; onRetry: () => void }) {
  return <div className={`context-save-status ${error ? 'error' : ''}`} role="status" aria-live="polite"><span>{error ? 'Save failed' : saved ? 'Saved' : 'Saving…'}</span>{error && <><small>{error}</small><Button size="small" onClick={onRetry}>Retry saving</Button></>}</div>
}



function GlobalContextDefaults({ value, saved, saveError, onRetry, onChange }: { value: BookContextSettings; saved: boolean; saveError: string; onRetry: () => void; onChange: (value: BookContextSettings) => void }) {
  return <section className="context-defaults-settings">
    <header className="page-heading"><div><p>Default Context</p><h2>Context defaults</h2><span>Copied into new books. Existing books keep their own Context settings.</span></div><ContextSaveStatus saved={saved} error={saveError} onRetry={onRetry} /></header>
    <section className="settings-card context-defaults-card"><div className="card-heading"><div><span>01</span><h2>Automatic Codex</h2></div></div>
      <Input className="context-trigger-window" label="Previous Scenes to scan for Codex triggers" description="The current Scene is included in addition to this many immediately previous Scenes. 0 means current Scene only." type="number" min="0" step="1" value={value.previousScenesForCodexTriggers} onChange={(event) => onChange({ ...value, previousScenesForCodexTriggers: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} />
    </section>
  </section>
}


function ContextSettings({ embedded = false, ownerKind, bookId, bookTitle, bookPromptValues, type, currentDocumentId, currentDocumentText, alternateDraft, visualNovelDraftId, insertionPosition, chatId, settings, value, sources, saved, saveError, onRetry, onChange }: { embedded?: boolean; ownerKind: 'book' | 'world'; bookId: string; bookTitle: string; bookPromptValues?: BookPromptValues; type: Exclude<GenerationContextType, 'note'>; currentDocumentId?: string; currentDocumentText?: string; alternateDraft?: boolean; visualNovelDraftId?: string; insertionPosition?: number; chatId?: string; settings: AiSettings; value: BookContextSettings; sources: ArcEntity[]; saved: boolean; saveError: string; onRetry: () => void; onChange: (value: BookContextSettings) => void }) {
  const [previewPending, setPreviewPending] = useState(true)
  const [preview, setPreview] = useState<PreparedContextValues | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [previewChat, setPreviewChat] = useState<ChatEntity | null>(null)
  const [previewChatOptions, setPreviewChatOptions] = useState<Pick<Awaited<ReturnType<typeof prepareChatSkillContext>>, 'skills' | 'loreTypes'>>()
  const [previewCharacter, setPreviewCharacter] = useState<CharacterFrame>()
  const [previewHistory, setPreviewHistory] = useState<ChatMessageEntity[]>([])
  const [previewMediaSettings, setPreviewMediaSettings] = useState<ImageSettings>()
  const previewScopeRef = useRef('')
  const profile = value.profiles[type]
  const updateProfile = (next: typeof profile) => onChange({ ...value, profiles: { ...value.profiles, [type]: next } })
  const toggle = (key: 'structuralIds' | 'noteIds' | 'codexEntryIds', id: string) => updateProfile({ ...profile, [key]: profile[key].includes(id) ? profile[key].filter((item) => item !== id) : [...profile[key], id] })
  const archivedSelectedCodex = sources.filter((item) => item.type === 'codexEntry' && isCodexEntryArchived(item) && profile.codexEntryIds.includes(item.id))
  const archivedSelectedIds = new Set(archivedSelectedCodex.map((item) => item.id))
  useEffect(() => {
    let cancelled = false
    const scope = JSON.stringify([bookId, type, currentDocumentId, alternateDraft, visualNovelDraftId, chatId])
    setPreviewPending(true)
    if (!embedded || previewScopeRef.current !== scope) {
      setPreview(null)
      setPreviewError('')
      setPreviewChat(null); setPreviewHistory([]); setPreviewCharacter(undefined); setPreviewMediaSettings(undefined)
    }
    previewScopeRef.current = scope
    const currentSceneId = type === 'scene' ? currentDocumentId : value.lastOpenedSceneId || undefined
    const prepare = async () => {
      try {
        if (cancelled) return
        const mediaSettings = type === 'chat' ? await loadBookImageSettings(bookId) : undefined
        if (cancelled) return
        let chat: ChatEntity | null = null
        let history: ChatMessageEntity[] = []
        if (type === 'chat' && chatId) {
          const [loadedChat, loadedHistory] = await Promise.all([getChat(chatId), listChatMessages(bookId, chatId)])
          chat = loadedChat ?? null
          history = loadedHistory
        }
        if (cancelled) return
        if (!embedded) setPreviewChat(chat)
        const character = chat?.character ? await captureCharacterFrame(chat, history, profile) : undefined
        if (cancelled) return
        const chatContext = chat && !character ? await prepareChatSkillContext({ ...chat, contextProfile: profile }, currentSceneId, chat.worldId ? history.filter(item => item.role === 'user').at(-1)?.content : undefined) : undefined
        const live = visualNovelDraftId && currentSceneId
          ? await previewLiveContext({ bookId, sceneId: currentSceneId, draftId: visualNovelDraftId }, value)
          : undefined
        const prepared = live ?? character?.context ?? chatContext?.context ?? await buildContextValues({ bookId, type, currentSceneId, alternateDraft, currentSceneText: type === 'scene' || (type === 'codex' && ownerKind === 'world') ? currentDocumentText : undefined, currentDocumentId, previousScenesForCodexTriggers: value.previousScenesForCodexTriggers, profile })
        if (!cancelled) {
          setPreviewChatOptions(chatContext ? { skills: chatContext.skills, loreTypes: chatContext.loreTypes } : undefined)
          setPreviewCharacter(character)
          setPreviewPending(false)
          setPreview(prepared)
          setPreviewChat(chat)
          setPreviewHistory(history)
          setPreviewMediaSettings(mediaSettings)
          setPreviewError(type === 'chat' && !chatId ? 'Open a chat to preview its request.' : '')
        }
      } catch (error) {
        if (!cancelled) {
          setPreviewPending(false)
          setPreview(null)
          setPreviewCharacter(undefined)
          setPreviewHistory([])
          setPreviewError(error instanceof Error ? error.message : 'Request preview could not be prepared.')
        }
      }
    }
    const timer = embedded ? window.setTimeout(() => { void prepare() }, 200) : undefined
    if (!embedded) void prepare()
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer) }
  }, [embedded, ownerKind, bookId, chatId, currentDocumentId, currentDocumentText, alternateDraft, visualNovelDraftId, profile, sources, type, value.lastOpenedSceneId, value.previousScenesForCodexTriggers, settings])

  const currentDocument = sources.find((item) => item.id === currentDocumentId)
  const anchor = sources.find(item => item.id === (type === 'scene' ? currentDocumentId : previewChat?.character?.cutoff.sceneId ?? value.lastOpenedSceneId) && item.type === 'scene')
  const anchorLabel = anchor?.title || 'No reference scene'
  const scopeLabel = type === 'chat'
    ? chatId ? 'This chat' : `Defaults for the first chat in this ${ownerKind}`
    : type === 'scene' ? 'Applies to all scenes in this book' : `Applies to all Codex entries in this ${ownerKind}`
  const targetTitle = type === 'chat' && chatId
    ? sources.find(item => item.type === 'chat' && item.id === chatId)?.title
    : currentDocument?.title
  const responseLength = type === 'codex' ? settings.responseLengths.codex : type === 'scene' ? settings.responseLengths.story : ''
  const metadata: BookPromptValues = { ...(bookPromptValues ?? { title: bookTitle, series: '', seriesOrder: '', overview: '', genre: '', style: '', pov: '', tense: '', language: '' }), responseLength }
  const typeLabel = type === 'scene' ? 'Story' : type === 'codex' ? 'Codex' : 'Chat'
  const previewPromptScope = type === 'scene' ? 'story' : type === 'codex' ? 'lore' : 'assistant'
  const previewComposition = type === 'chat' ? previewChat?.promptComposition : settings.promptCompositions[previewPromptScope]
  const previewPromptDiagnostics = previewComposition
    ? [previewComposition.systemPrompt, ...previewComposition.predefinedMessages.filter((message) => message.enabled).map((message) => message.template)]
      .flatMap((template) => promptTemplateDiagnostics(template, previewPromptScope, bookTemplateValues(metadata)))
    : []
  const previewPromptErrors = previewPromptDiagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  const requestMessages: RequestPreviewMessage[] = []
  let storyNormalizedRequest: NormalizedAssembledRequest | null = null
  let codexNormalizedRequest: NormalizedAssembledRequest | null = null
  let chatNormalizedRequest: NormalizedAssembledRequest | null = null

  if (preview && type === 'scene' && !visualNovelDraftId && !previewPromptErrors.length) {
    storyNormalizedRequest = assembleStoryGenerationRequest({
      composition: settings.promptCompositions.story,
      inline: !getActiveUiSettings().sceneGeneration.startOnNewLine,
      book: metadata,
      sceneText: currentDocumentText ?? String(currentDocument?.content ?? preview.currentSceneText),
      insertionPosition: insertionPosition ?? (currentDocumentText ?? String(currentDocument?.content ?? preview.currentSceneText)).length,
      sceneOverrides: sceneWritingValues(currentDocument),
      context: preview,
      responseLength: settings.responseLengths.story,
      instruction: '',
    })
    storyNormalizedRequest.parts.forEach((part, index) => requestMessages.push({
      key: part.id,
      role: part.role ?? 'user',
      title: part.name || (part.sourceKind === 'current-turn' ? 'Current instruction' : `Message ${index + 1}`),
      detail: `${part.role?.toUpperCase() ?? 'NO ROLE'} · ${part.sourceKind}${part.omitted ? ' · omitted' : ''}`,
      content: part.content,
      omitted: part.omitted,
      references: part.referencedVariables,
      diagnostics: part.dynamicVariables?.flatMap((item) => item.sources.map((source) => `${item.variable}: ${source.title || source.sourceId}${source.representation ? ` · ${source.representation}` : ''}${source.reason ? ` · ${source.reason}` : ''}`)),
    }))
  }

  if (preview && type === 'codex' && !previewPromptErrors.length) {
    const entryContent = currentDocumentText ?? String(currentDocument?.content ?? '')
    codexNormalizedRequest = assembleCodexGenerationRequest({
      composition: settings.promptCompositions.lore,
      book: metadata,
      responseLength: settings.responseLengths.codex,
      entry: {
        id: currentDocument?.id ?? currentDocumentId ?? 'current-codex-entry',
        title: currentDocument?.title ?? '',
        category: typeof currentDocument?.category === 'string' ? currentDocument.category : '',
        typeId: typeof currentDocument?.typeId === 'string' ? currentDocument.typeId : '',
        content: entryContent,
      },
      insertionPosition: insertionPosition ?? entryContent.length,
      context: preview,
      instruction: '',
    })
    codexNormalizedRequest.parts.forEach((part, index) => requestMessages.push({
      key: part.id,
      role: part.role ?? 'user',
      title: part.name || (part.sourceKind === 'current-turn' ? 'Current instruction' : `Message ${index + 1}`),
      detail: `${part.role?.toUpperCase() ?? 'NO ROLE'} · ${part.ownership} · ${part.sourceKind}${part.omitted ? ' · omitted' : ''}`,
      content: part.content,
      omitted: part.omitted,
      references: part.referencedVariables,
      diagnostics: part.dynamicVariables?.flatMap((item) => item.sources.map((source) => `${item.variable}: ${source.title || source.sourceId}${source.representation ? ` · ${source.representation}` : ''}${source.reason ? ` · ${source.reason}` : ''}`)),
    }))
  }

  if (preview && type === 'chat' && previewChat && !previewPromptErrors.length) {
    chatNormalizedRequest = assembleChatGenerationRequest({ ...previewChatOptions, scope: ownerKind, mediaSettings: previewMediaSettings, composition: previewChat.promptComposition, book: metadata, context: preview, history: previewHistory, restrictedInstructions: previewCharacter?.instructions, textOnly: !chatSupportsTools(forTextProvider(settings, previewChat.provider ?? settings.provider), previewChat.model), tools: availableChatTools(Boolean(previewChat.character), previewHistory, ownerKind) })
    chatNormalizedRequest.parts.forEach((part, index) => requestMessages.push({
      key: part.id,
      role: part.role ?? 'user',
      title: part.name || `Message ${index + 1}`,
      detail: `${part.role?.toUpperCase() ?? 'NO ROLE'} · ${part.ownership} · ${part.sourceKind}${part.omitted ? ' · omitted' : ''}`,
      content: part.content,
      omitted: part.omitted,
      references: part.referencedVariables,
      diagnostics: part.dynamicVariables?.flatMap((item) => item.sources.map((source) => `${item.variable}: ${source.title || source.sourceId}${source.representation ? ` · ${source.representation}` : ''}${source.reason ? ` · ${source.reason}` : ''}`)),
      reasoning: part.providerMessage?.reasoning_content,
    }))
  }

  const normalizedRequest = storyNormalizedRequest ?? codexNormalizedRequest ?? chatNormalizedRequest
  const providerPreviewMessages = normalizedRequest?.providerMessages ?? requestMessages.filter((message) => !message.omitted).map((message) => ({ role: message.role, content: message.content }))
  const exactPreview = providerPreviewMessages.map((message) => `${message.role.toUpperCase()}:\n\n${message.content || '[empty]'}`).join('\n\n---\n\n')
  const selectedModel = type === 'codex' ? settings.codexModel.trim() || settings.mainModel.trim() : type === 'chat' ? previewChat?.model.trim() : settings.mainModel.trim()
  const selectedModelContextLength = type === 'codex'
    ? (settings.codexModel.trim() ? settings.codexModelContextLength : settings.mainModelContextLength)
    : type === 'chat' ? previewChat?.modelContextLength : settings.mainModelContextLength
  const effectiveLimitInput = type === 'codex'
    ? (settings.codexModel.trim() ? settings.codexEffectiveContextLimit : settings.mainEffectiveContextLimit)
    : type === 'chat' ? previewChat?.effectiveContextLimit ?? '' : settings.mainEffectiveContextLimit
  const diagnosticMessages = normalizedRequest?.providerMessages ?? requestMessages.filter((message) => !message.omitted).map((message) => ({ role: message.role, content: message.content || null, ...(message.reasoning ? { reasoning_content: message.reasoning } : {}) }))
  const diagnostics = selectedModel && requestMessages.length && !previewPromptErrors.length
    ? generationContextDiagnostics(selectedModel, selectedModelContextLength, effectiveLimitInput, type === 'chat' && chatNormalizedRequest ? finalizeChatProviderRequest(chatNormalizedRequest).diagnosticText : JSON.stringify({ messages: diagnosticMessages }))
    : null

  const ownerScope = JSON.stringify([bookId, type, chatId, currentDocumentId, visualNovelDraftId])
  const unusedSources = previewPending || previewError ? undefined : unusedAdditionalSourceIds(preview, normalizedRequest)

  return <section className="context-defaults-settings context-editor">
    <header className="context-scope-banner">
      <div className="context-scope-heading">
        <h1 id="page-title">{type === 'chat' && targetTitle ? targetTitle : `${typeLabel} context`}</h1>
        <ContextSaveStatus saved={saved} error={saveError} onRetry={onRetry} />
      </div>
      <p>{scopeLabel}{type !== 'chat' && targetTitle && <> · {targetTitle}</>}</p>
      {type !== 'scene' && ownerKind === 'book' && anchor && <small>Reference scene · {anchorLabel}</small>}
    </header>
    {visualNovelDraftId ? <p className="context-help">Visual Novel uses saved Story selections on the next turn. Select a scene to keep its full text available after the opening. Only a finished main Visual Novel has a published transcript.</p> : (type !== 'chat' || chatId) && <ContextBudget diagnostics={diagnostics} model={selectedModel} pending={previewPending} error={previewError || (previewPromptErrors.length ? 'Fix the prompt errors before generating.' : '')} />}
    <section className="settings-card context-sources-card" aria-label="Context sources">
      <ContextSourcePicker key={ownerScope} sources={sources} currentDocumentId={type === 'chat' ? undefined : currentDocumentId}
        anchorId={anchor?.id} profile={profile} fullCodex={Boolean(previewChat?.character)} unusedSourceIds={unusedSources}
        onToggle={toggle} onSelectionsChange={selections => updateProfile({ ...profile, ...selections })} />
      {archivedSelectedCodex.length > 0 && <div className="context-inactive-source"><div><strong>{archivedSelectedCodex.length} archived Codex {archivedSelectedCodex.length === 1 ? 'selection is' : 'selections are'} inactive</strong><small>{archivedSelectedCodex.map((item) => item.title ?? 'Untitled').join(', ')}. Archived lore is skipped from requests.</small></div><Button size="small" variant="danger" onClick={() => updateProfile({ ...profile, codexEntryIds: profile.codexEntryIds.filter((id) => !archivedSelectedIds.has(id)) })}>Remove inactive</Button></div>}
    </section>
    {previewChat?.character && <p className="context-help">Each participant’s full Codex profile and your selected references are included in every reply. Additional references can reveal events beyond this chat’s story position.</p>}
    {ownerKind === 'book' && <Disclosure key={ownerScope + '-rules'} className="settings-card context-defaults-card context-rules" title="Context rules">
      {!previewChat?.character && <>
        <Input className="context-trigger-window" label="Previous Scenes to scan for Codex triggers" description={`Book-wide setting. Scan “${anchorLabel}” plus this many preceding scenes. ${type === 'chat' ? 'Change this from a Scene or Codex Context tab; it is read-only in Chat.' : 'Changes affect Story, Codex, and Chat in this book.'}`} type="number" min="0" step="1" disabled={type === 'chat'} value={value.previousScenesForCodexTriggers} onChange={(event) => onChange({ ...value, previousScenesForCodexTriggers: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} />
        <div className="context-default-locked"><Check aria-hidden="true" /><span><strong>Book metadata</strong><small>Provided through the book prompt variables.</small></span><b>Available</b></div>
        {type === 'scene' ? <><div className="context-default-locked"><Check aria-hidden="true" /><span><strong>Current Scene</strong><small>{visualNovelDraftId ? 'The accepted playthrough supplies the current scene. Older exchanges may be summarized.' : 'The active editor content is available to the Story prompt. See Sources in the request for what this template sends.'}</small></span><b>Available</b></div><Checkbox label="Previous Scene when empty" description="Use the immediately previous Scene only when the current Scene has no text." checked={profile.includePreviousSceneWhenEmpty} onChange={(event) => updateProfile({ ...profile, includePreviousSceneWhenEmpty: event.target.checked })} /><div className="context-default-locked"><Check aria-hidden="true" /><span><strong>Earlier summaries</strong><small>Uses the highest completed Act or Chapter summary without exposing later material.</small></span><b>Automatic</b></div></> : type === 'codex' ? <><div className="context-default-locked"><Check aria-hidden="true" /><span><strong>Current entry</strong><small>Title, category, full body, and the captured insertion point are available through <code>entry.*</code> variables.</small></span><b>Available</b></div><Checkbox label={`Story context from ${anchorLabel}`} description="Use the Book’s last-opened Scene and earlier story summaries as the Codex story anchor." checked={profile.includeLastScene} onChange={(event) => updateProfile({ ...profile, includeLastScene: event.target.checked })} /><Checkbox label="Previous Scene when anchor is empty" description="Use the immediately previous Scene as the full anchor without duplicating its summary." checked={profile.includePreviousSceneWhenEmpty} onChange={(event) => updateProfile({ ...profile, includePreviousSceneWhenEmpty: event.target.checked })} disabled={!profile.includeLastScene} /></> : <><div className="context-default-locked"><Check aria-hidden="true" /><span><strong>{anchorLabel} and earlier summaries</strong><small>Available through Chat composition variables from the book's last-opened Scene anchor.</small></span><b>Automatic</b></div><Checkbox label="Previous Scene when empty" description="Expose the immediately previous Scene only when the anchor Scene has no text." checked={profile.includePreviousSceneWhenEmpty} onChange={(event) => updateProfile({ ...profile, includePreviousSceneWhenEmpty: event.target.checked })} /></>}
      </>}
      {type !== 'scene' && <Checkbox label="Resolve Codex at the reference scene" description={previewChat?.character ? 'Selected Codex entries use their full body at the story position. Off uses their full baseline body. Automatic character profiles continue to follow the story position.' : 'Uses eligible checkpoint bodies and their matching summaries. Off uses baseline lore for unrestricted author planning.'} checked={profile.loreAtCurrentScene === true} onChange={event => updateProfile({ ...profile, loreAtCurrentScene: event.target.checked })} />}
      <RadioGroup label="Additional summaries" name={`summary-range-${type}`} value={profile.summaryRange} onChange={range => updateProfile({ ...profile, summaryRange: range as typeof profile.summaryRange })} options={[{ value: 'none', label: 'None' }, { value: 'all', label: 'All summaries' }, { value: 'before', label: `Before ${anchorLabel}`, disabled: !anchor }, { value: 'after', label: `After ${anchorLabel}`, disabled: !anchor }]} />
      <p className="context-help">None turns off additional summaries only. Automatic earlier-story summaries stay available. {(!anchor && (profile.summaryRange === 'before' || profile.summaryRange === 'after')) && 'Open a scene to resolve this range.'}</p>
      {(profile.summaryRange === 'all' || profile.summaryRange === 'after') && <p className="context-caution" role="status">This range can include material later than the reference scene.</p>}
    </Disclosure>}
    <ContextSourceInventory preview={preview} request={normalizedRequest} sources={sources} pending={previewPending} visualNovel={Boolean(visualNovelDraftId)} />
    {visualNovelDraftId ? <Disclosure className="settings-card context-inspector" title="Inspect Story context" description="Visual Novel">
      <p className="context-help">These references accompany the Visual Novel prompt, cast and play history. The app checks the combined size when you generate a turn.</p>
      {previewPending ? <p role="status">Updating sources…</p> : previewError ? <p role="alert">{previewError}</p> : preview && <div className="context-preview-rendered">
        {preview.summaryContext && <section><h3>Earlier summaries</h3><div className="context-preview-copy">{preview.summaryContext}</div></section>}
        {preview.previousSceneText && <section><h3>Previous scene · {preview.previousSceneTitle}</h3><div className="context-preview-copy">{preview.previousSceneText}</div></section>}
        {preview.additionalContext && <section><h3>Codex and selected sources</h3><div className="context-preview-copy">{preview.additionalContext}</div></section>}
        {!preview.summaryContext && !preview.previousSceneText && !preview.additionalContext && <p>No additional Story references.</p>}
      </div>}
    </Disclosure> : <Disclosure className="settings-card context-inspector" title="Inspect request" description={selectedModel}>
      {type !== 'chat' && <p className="context-preview-empty">The generation instruction below shows the fallback used when the generation drawer is empty. Custom drawer text replaces it when you generate.</p>}
      {type === 'scene' && <p className="context-preview-empty">Captured generation point: {(insertionPosition ?? currentDocumentText?.length ?? 0).toLocaleString()} of {(currentDocumentText?.length ?? 0).toLocaleString()} characters. Empty instruction fallback: “{STORY_CONTINUE_FALLBACK}”</p>}
      {type === 'codex' && <p className="context-preview-empty">Captured generation point: {(insertionPosition ?? currentDocumentText?.length ?? 0).toLocaleString()} of {(currentDocumentText?.length ?? 0).toLocaleString()} characters. Empty instruction fallback: “{CODEX_CONTINUE_FALLBACK}”</p>}
      {(type === 'scene' || type === 'codex') && <p className="context-preview-empty">Automatic and Additional sources are deduplicated by stable source identity; matching text is never used as identity.</p>}
      {previewError ? <p className="context-preview-error" role="alert">{previewError}</p> : preview ? <>
        {previewPromptErrors.length > 0 && <div className="context-preview-error" role="alert"><strong>Request blocked by an invalid {previewPromptScope} prompt.</strong><ul>{previewPromptErrors.map((diagnostic, index) => <li key={`${diagnostic.code}-${diagnostic.from}-${index}`}>{diagnostic.message}</li>)}</ul></div>}
        {diagnostics && <div className={`context-budget ${!diagnostics.limitValid || !diagnostics.fits ? 'over' : diagnostics.warning ? 'warning' : ''}`}><strong>{diagnostics.limitValid ? `${diagnostics.requestTokens.toLocaleString()} estimated input tokens · ${Math.round(diagnostics.usageRatio * 100)}% of usable budget` : 'Invalid effective context cap'}</strong><span>Effective limit: {diagnostics.effectiveContextTokens.toLocaleString()} · Response reserve: {diagnostics.responseReserveTokens.toLocaleString()} · {diagnostics.modelContextKnown ? `Model hard window: ${diagnostics.modelContextTokens.toLocaleString()}` : `Model window estimate: ${diagnostics.modelContextTokens.toLocaleString()}`}</span>{diagnostics.wasClamped && <small>Your configured cap is above the model hard maximum, so Arc uses the model maximum.</small>}{diagnostics.limitError && <small>{diagnostics.limitError}</small>}{diagnostics.warning && diagnostics.fits && <small>Near the limit. Consider summaries, deselecting full-text context, or raising the cap.</small>}{!diagnostics.fits && diagnostics.limitValid && <small>Over the usable budget. Generation will be refused; Arc will not trim or replace context automatically.</small>}</div>}
        {preview.automaticCodex.length > 0 && <div className="automatic-codex-preview"><strong>Automatic Codex</strong>{preview.automaticCodex.map((item) => <article key={item.entryId} className={item.source === 'dependency' ? 'dependency-cascade' : 'trigger-match'}><header><b>{item.title}</b><small>{item.source === 'dependency' ? 'Dependency cascade' : 'Direct trigger'} · {item.representation === 'Summary' ? 'Summary' : 'Full entry'}{item.fallbackReason ? ` · ${item.fallbackReason}` : ''}</small></header>{item.source === 'dependency' ? <p>Dependency path: {(item.dependencyPath ?? []).map((step) => step.title).join(' → ')}</p> : <ul>{item.matches.map((match, index) => <li key={`${item.entryId}-${match.sceneId}-${match.trigger}-${index}`}><code>{match.trigger}</code> · {match.sceneTitle}</li>)}</ul>}</article>)}</div>}
        {preview.codexRepresentations.length > 0 && <div className="codex-context-representations"><strong>Codex context representation</strong>{preview.codexRepresentations.map((item) => <span key={item.entryId}><b>{item.title}</b><em>{item.representation}{item.fallbackReason ? ` · ${item.fallbackReason}` : ''}</em></span>)}</div>}
        {normalizedRequest?.dynamicSourceDedupe.length ? <div className="codex-context-representations"><strong>Deduplicated Additional sources</strong>{normalizedRequest.dynamicSourceDedupe.map((decision) => <span key={decision.sourceId}><b>{decision.omittedAdditional.title || decision.sourceId}</b><em>Omitted because this source is already represented automatically{decision.automatic.representation ? ` as ${decision.automatic.representation}` : ''}.</em></span>)}</div> : null}
        {normalizedRequest?.dynamicSourceExclusions.length ? <div className="codex-context-representations"><strong>Excluded current target</strong>{normalizedRequest.dynamicSourceExclusions.map((decision, index) => <span key={`${decision.sourceId}-${index}`}><b>{decision.omitted.title || decision.sourceId}</b><em>Omitted because the current Codex target is represented through entry variables.</em></span>)}</div> : null}
        {normalizedRequest && <div className="context-budget"><strong>Likely reusable prefix: {likelyReusablePrefix(normalizedRequest.parts, (name) => promptVariables.find((variable) => variable.name === name)?.stability).partCount} message(s)</strong><span>Reuse stops before the first message that references turn-dynamic data.</span></div>}
        {chatNormalizedRequest?.structuredParts.map((part) => <Disclosure className="context-preview-raw" key={part.id} title={part.name || 'Structured request data'} description="App managed"><pre>{JSON.stringify(part.value, null, 2)}</pre></Disclosure>)}
        {type === 'scene' && <section className="context-preview-rendered"><h3>Effective scene writing settings</h3>{Object.entries(resolveSceneWriting(metadata, sceneWritingValues(currentDocument))).map(([key, item]) => <p key={key}>{key}: {item.value || 'Not set'} · {item.origin}</p>)}</section>}
        <div className="context-preview-rendered">{requestMessages.map((message) => <section key={message.key} className={message.omitted ? 'omitted' : ''}><header><h3>{message.title}</h3><span>{message.detail}</span></header>{message.content ? <div className="context-preview-copy">{message.content}</div> : <p className="context-preview-empty">This message is empty.</p>}{message.references?.length ? <p className="context-preview-empty">References: {message.references.map((reference) => `{{${reference}}}`).join(', ')}</p> : null}{message.diagnostics?.length ? <ul>{message.diagnostics.map((diagnostic) => <li key={diagnostic}>{diagnostic}</li>)}</ul> : null}{message.reasoning && <div className="context-preview-copy"><strong>Reasoning</strong>\n\n{message.reasoning}</div>}</section>)}</div>
        <Disclosure className="context-preview-raw" title="View message stack"><pre>{exactPreview || '[No messages would be sent yet.]'}</pre></Disclosure>
      </> : <p className="context-preview-empty">Preparing preview…</p>}
    </Disclosure>}
  </section>
}
function SpeechSettingsPanel({ kind, settings, onChange }: { kind: 'tts' | 'stt'; settings: AiSettings; onChange: (speech: AiSettings['speech']) => void }) {
  const [models, setModels] = useState<SpeechModel[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [sttModels, setSttModels] = useState<SttModel[]>([])
  const [sttLoading, setSttLoading] = useState(false)
  const [sttMessage, setSttMessage] = useState('')
  const latestSpeechRef = useRef(settings.speech)
  const ttsLoadSequenceRef = useRef(0)
  const ttsLoadControllerRef = useRef<AbortController | null>(null)
  const sttLoadSequenceRef = useRef(0)
  const sttLoadControllerRef = useRef<AbortController | null>(null)
  latestSpeechRef.current = settings.speech
  const selected = models.find((model) => model.id === settings.speech.model)
  const selectedStt = sttModels.find((model) => model.id === settings.speech.transcriptionModel)
  const voices = selected?.voices ?? []

  function invalidateTtsLoad() {
    ttsLoadSequenceRef.current += 1
    ttsLoadControllerRef.current?.abort()
    ttsLoadControllerRef.current = null
    setLoading(false)
  }

  function invalidateSttLoad() {
    sttLoadSequenceRef.current += 1
    sttLoadControllerRef.current?.abort()
    sttLoadControllerRef.current = null
    setSttLoading(false)
  }

  async function loadModels() {
    const speechSnapshot = latestSpeechRef.current
    ttsLoadControllerRef.current?.abort()
    const requestId = ++ttsLoadSequenceRef.current
    const connectionKey = ttsCatalogConnectionKey(speechSnapshot)
    const controller = new AbortController()
    ttsLoadControllerRef.current = controller
    const ownsRequest = () => requestId === ttsLoadSequenceRef.current && ttsCatalogConnectionKey(latestSpeechRef.current) === connectionKey
    setLoading(true)
    setMessage('Loading NanoGPT audio models…')
    try {
      const next = await fetchSpeechModels(speechSnapshot.apiKey, controller.signal)
      if (!ownsRequest()) return
      setModels(next)
      setMessage(next.length ? `${next.length} text-to-speech models available.` : 'NanoGPT returned no text-to-speech models.')
    } catch (error) {
      if (!ownsRequest() || isAbortError(error)) return
      setModels([])
      setMessage(error instanceof Error ? error.message : 'Could not load NanoGPT audio models.')
    } finally {
      if (requestId === ttsLoadSequenceRef.current) {
        if (ttsLoadControllerRef.current === controller) ttsLoadControllerRef.current = null
        setLoading(false)
      }
    }
  }

  async function loadSttModels() {
    const speechSnapshot = latestSpeechRef.current
    sttLoadControllerRef.current?.abort()
    const requestId = ++sttLoadSequenceRef.current
    const connectionKey = sttCatalogConnectionKey(speechSnapshot)
    const controller = new AbortController()
    sttLoadControllerRef.current = controller
    const ownsRequest = () => requestId === sttLoadSequenceRef.current && sttCatalogConnectionKey(latestSpeechRef.current) === connectionKey
    setSttLoading(true)
    setSttMessage('Loading transcription models…')
    try {
      const next = await fetchTranscriptionModels(speechSnapshot, controller.signal)
      if (!ownsRequest()) return
      setSttModels(next)
      setSttMessage(next.length ? `${next.length} transcription models available across OpenAI and NanoGPT.` : 'No transcription models were returned.')
    } catch (error) {
      if (!ownsRequest() || isAbortError(error)) return
      setSttModels([])
      setSttMessage(error instanceof Error ? error.message : 'Could not load transcription models.')
    } finally {
      if (requestId === sttLoadSequenceRef.current) {
        if (sttLoadControllerRef.current === controller) sttLoadControllerRef.current = null
        setSttLoading(false)
      }
    }
  }

  useEffect(() => {
    if (kind === 'stt') void loadSttModels()
    else if (settings.speech.provider === 'nanogpt') void loadModels()
    return () => {
      ttsLoadSequenceRef.current += 1
      ttsLoadControllerRef.current?.abort()
      ttsLoadControllerRef.current = null
      sttLoadSequenceRef.current += 1
      sttLoadControllerRef.current?.abort()
      sttLoadControllerRef.current = null
    }
  }, [kind, settings.speech.provider, settings.speech.apiKey, settings.speech.openaiApiKey])

  function updateSpeech(patch: Partial<AiSettings['speech']>) {
    const current = latestSpeechRef.current
    const next = { ...current, ...patch }
    const nanoKeyChanged = next.apiKey !== current.apiKey
    const openAiKeyChanged = next.openaiApiKey !== current.openaiApiKey
    latestSpeechRef.current = next
    if (nanoKeyChanged) {
      invalidateTtsLoad()
      invalidateSttLoad()
      setModels([])
      setMessage('NanoGPT Speech credential changed. Reload the TTS model list.')
      setSttModels([])
      setSttMessage('Speech credentials changed. Reload the transcription model list.')
    } else if (openAiKeyChanged) {
      invalidateSttLoad()
      setSttModels([])
      setSttMessage('OpenAI Speech credential changed. Reload the transcription model list.')
    }
    onChange(next)
  }

  const previousVoice = useRef<Partial<Record<AiSettings['speech']['provider'], Pick<AiSettings['speech'], 'model' | 'voice'>>>>({})
  function changeSpeechProvider(provider: AiSettings['speech']['provider']) {
    const current = settings.speech
    previousVoice.current[current.provider] = { model: current.model, voice: current.voice }
    const defaults = provider === 'novelai' ? { model: 'v2', voice: 'winter morning' } : initialAiSettings.speech
    const { model, voice } = previousVoice.current[provider] ?? defaults
    invalidateTtsLoad()
    setLoading(false)
    setModels([])
    setMessage('')
    updateSpeech({ provider, model, voice, readAloudAfterGeneration: false })
  }
  const unavailableModel = models.length > 0 && !selected
  const unavailableVoice = Boolean(selected?.voices.length && settings.speech.voice && !selected.voices.includes(settings.speech.voice))
  const unavailableStt = sttModels.length > 0 && !selectedStt
  const liveSupported = selectedStt?.supportsLive === true

  return <section className="speech-settings">
    {kind === 'tts' && <section className="settings-card">
      <div className="card-heading"><div><span>02</span><h2>Text to speech</h2></div>{settings.speech.provider === 'nanogpt' && <Button size="small" variant="ghost" onClick={() => { void loadModels() }} disabled={loading} leadingIcon={<RefreshCw className={loading ? 'spinning' : ''} aria-hidden="true" />}>{loading ? 'Loading…' : 'Reload'}</Button>}</div>
      <Select label="Narration provider" value={settings.speech.provider} onChange={event => changeSpeechProvider(event.target.value as AiSettings['speech']['provider'])}>
        <option value="nanogpt">NanoGPT</option>
        <option value="novelai">NovelAI</option>
      </Select>
      {settings.speech.provider === 'novelai' ? <>
        <div className="speech-settings-grid">
          <Select label="Voice model" value={settings.speech.model} onChange={event => updateSpeech({ model: event.target.value })}>
            <option value="v2">NovelAI v2</option><option value="v1">NovelAI v1</option>
          </Select>
          <Input label="Voice seed" description="Reuse the same words to keep a consistent narrator." value={settings.speech.voice}
            onChange={event => updateSpeech({ voice: event.target.value })} placeholder="winter morning" />
        </div>
        <p className="speech-help">Read aloud uses your saved NovelAI connection. For long passages, choose Generate next part for each additional request. Cached audio plays automatically.</p>
      </> : <>
      {message && <p className="speech-help">{message}</p>}
      {unavailableModel && <p className="speech-model-unavailable" role="alert">Saved model “{settings.speech.model}” is unavailable. Arc will not silently switch paid models.</p>}
      <SearchableSelect label="Text-to-speech model" value={settings.speech.model} searchPlaceholder="Search TTS models" emptyText={models.length ? 'No TTS models match that search.' : 'Reload to fetch TTS models.'} description={`${models.length} text-to-speech model${models.length === 1 ? '' : 's'} available.`} options={[...(!selected && settings.speech.model ? [{ value: settings.speech.model, title: settings.speech.model, subtitle: 'Saved model is unavailable', disabled: true }] : []), ...models.map(model => ({ value: model.id, title: model.name, subtitle: model.id, meta: model.price || 'Price unavailable', badges: model.voices.length ? [`${model.voices.length} voices`] : undefined }))]} onChange={modelId => { const model = models.find(candidate => candidate.id === modelId); if (model) updateSpeech({ model: model.id, voice: model.voices.includes(settings.speech.voice) ? settings.speech.voice : model.voices[0] ?? '' }) }} />
      <div className="speech-settings-grid">
        {voices.length ? <Select label="Voice" error={unavailableVoice ? 'Choose an available voice before reading aloud.' : undefined} description={unavailableVoice ? undefined : `${voices.length} voices supplied by NanoGPT for this model.`} value={settings.speech.voice} onChange={(event) => updateSpeech({ voice: event.target.value })}>{unavailableVoice && <option value={settings.speech.voice}>{settings.speech.voice} — unavailable</option>}{voices.map((voice) => <option key={voice} value={voice}>{voice}</option>)}</Select> : <Input label="Voice" description="NanoGPT supplied no voice list; enter a provider-supported voice ID manually." value={settings.speech.voice} onChange={(event) => updateSpeech({ voice: event.target.value })} placeholder="Enter provider voice ID" />}
        <Input label="Maximum parallel TTS requests" description="Default 1. Audio may generate concurrently but always plays in prose order." type="number" min="1" max="8" value={settings.speech.maxParallelRequests} onChange={(event) => updateSpeech({ maxParallelRequests: event.target.value })} />
      </div>
      <Checkbox className="speech-toggle" label="Read aloud after generation" description="Story reads only the latest generated passage; Codex reads the resulting entry; Chat reads the new visible assistant answer." checked={settings.speech.readAloudAfterGeneration} onChange={(event) => updateSpeech({ readAloudAfterGeneration: event.target.checked })} />
      </>}
    </section>}
    {kind === 'stt' && <section className="settings-card stt-settings-card">
      <div className="card-heading"><div><span>03</span><h2>Speech to text</h2></div><Button size="small" variant="ghost" onClick={() => { void loadSttModels() }} disabled={sttLoading} leadingIcon={<RefreshCw className={sttLoading ? 'spinning' : ''} aria-hidden="true" />}>{sttLoading ? 'Loading…' : 'Reload'}</Button></div>
      <p className="speech-help">Dictation sends microphone audio only to the provider named by the selected transcription model. Raw recordings are not stored by Arc.</p>
      {sttMessage && <p className="speech-help">{sttMessage}</p>}
      {unavailableStt && <p className="speech-model-unavailable" role="alert">Saved transcription model “{settings.speech.transcriptionModel}” is unavailable in the loaded catalogs. Arc will not silently substitute another paid model.</p>}
      <SearchableSelect label="Transcription model" value={settings.speech.transcriptionModel} searchPlaceholder="Search transcription models" emptyText={sttModels.length ? 'No transcription models match that search.' : 'Reload to fetch transcription models.'} description={`${sttModels.length} transcription model${sttModels.length === 1 ? '' : 's'} available.`} options={[...(!selectedStt && settings.speech.transcriptionModel ? [{ value: settings.speech.transcriptionModel, title: settings.speech.transcriptionModel, subtitle: 'Saved model is unavailable', disabled: true }] : []), ...sttModels.map(model => ({ value: model.id, title: model.name, subtitle: `${model.provider === 'openai' ? 'OpenAI' : 'NanoGPT'} · ${model.modelId}`, meta: model.price || 'Price unavailable', badges: [model.supportsLive ? 'Live' : 'File'] }))]} onChange={modelId => { const model = sttModels.find(candidate => candidate.id === modelId); if (model) updateSpeech({ transcriptionModel: model.id, streamTranscription: model.supportsLive }) }} />
      <div className="speech-settings-grid">
        <Input label="Language hint" description="Leave empty for Auto-detect. Enter a provider-supported language code/name to provide a hint." value={settings.speech.transcriptionLanguage === 'auto' ? '' : settings.speech.transcriptionLanguage} onChange={(event) => updateSpeech({ transcriptionLanguage: event.target.value.trim() || 'auto' })} placeholder="Auto-detect" />
        <Checkbox className="speech-toggle stt-live-toggle" label="Stream text while speaking" description={liveSupported ? 'Supported by this model. Partial text stays provisional until Stop/finalization.' : selectedStt ? 'This selected model does not expose live partial transcription.' : 'Load/select a model to check live-transcription capability.'} checked={settings.speech.streamTranscription && liveSupported} disabled={!liveSupported} onChange={(event) => updateSpeech({ streamTranscription: event.target.checked })} />
      </div>
      {settings.speech.transcriptionModel.startsWith('openai:') && <p className="speech-help speech-provider-note"><Mic aria-hidden="true" /><span>OpenAI live-capable models use a direct browser Realtime connection; ordinary models record locally and upload once after Stop.</span></p>}
    </section>}
  </section>
}
