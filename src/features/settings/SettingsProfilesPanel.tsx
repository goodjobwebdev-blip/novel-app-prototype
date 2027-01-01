import { THINKING_EFFORT_OPTIONS } from '../../shared/ai/thinking-effort'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { loadAiSettings, normalizeAutocompleteSettings, autocompleteDelayInputError, type AiSettings, type AiProvider } from '../../shared/ai/ai-settings'
import { generationTaskNames, loadImageSettings, resolvePrunaGatewayUrl } from '../images/image-settings'
import { saveConnections } from './connections-save'
import type { GenerationTask, ImageSettings } from '../images/image-generation-types'
import { resolveEnhancementPreset } from '../images/enhancement-presets'
import ImageSettingsPanel from '../images/ImageSettingsPanel'
import { UiSettingsPanel, type AppearanceSection } from './UiSettingsPortal'
import { defaultUiSettings } from './ui-settings'
import { allowsAutocomplete, DEFAULT_LITELLM_BASE_URL, switchProviderProfile, textProviders as providers, roleProvider, effectiveProvider } from './provider-profiles'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import Button from '../../shared/ui/Button'
import ActionMenu from '../../shared/ui/ActionMenu'
import SettingsBreadcrumbs from './SettingsBreadcrumbs'
import SettingsSectionTabs from './SettingsSectionTabs'
import {
  BOOK_PROFILE_KINDS, SETTINGS_PROFILES_EVENT, loadSettingsProfiles, saveSettingsProfile, createSettingsProfile,
  deleteSettingsProfile, setDefaultSettingsProfile, saveDefaultSettingsProfiles, resolveProfileSettings,
  type ProfileKind, type SettingsProfile, type SettingsProfileLibrary, type BookProfileSelections,
} from './settings-profiles'
import { listSettingsProfileUsage, type SettingsProfileUsage } from '../../data/persistence'
import { contextLimitInputError } from '../../shared/context/context-service'
import { promptTemplateDiagnostics } from '../../shared/ai/prompt-template'
import type { PromptCompositionScope } from '../../shared/ai/prompt-composition'
import { clearFakeProviderTrace, getFakeProviderTrace, subscribeFakeProviderTrace } from '../../shared/ai/fake-provider'
import Disclosure from '../../shared/ui/Disclosure'
import { validateNovelModels, visualNovelLabels } from './visual-novel-profile-schema'
import { bookIllustrationChoice } from './IllustrationModelFields'
import { NovelModelFields, NovelPromptFields } from './VisualNovelProfileFields'
import './settings-profiles.css'

export const bookProfileKinds = BOOK_PROFILE_KINDS
export const profileLabels: Record<ProfileKind, string> = {
  text: 'Text models', story: 'Story prompt', codex: 'Codex prompt', summary: 'Summary prompt',
  tts: 'Text to speech', stt: 'Speech to text', image: 'Images', video: 'Video', ui: 'UI',
  ...visualNovelLabels,
  chat: 'Chat prompt', character: 'Character chat prompt',
}
const globalAiSections = [
  ['connection', 'Connections'], ['writing', 'Writing'], ['chat', 'Chat'],
  ['media', 'Media'], ['speech', 'Speech'], ['novel', 'Visual Novel'],
] as const
type AiSection = typeof globalAiSections[number][0]
const taskKinds: Record<Exclude<AiSection, 'connection'>, ProfileKind[]> = {
  writing: ['text', 'story', 'codex', 'summary'],
  chat: ['text', 'chat', 'character'],
  media: ['image', 'video'],
  speech: ['tts', 'stt'],
  novel: ['visualNovel', 'vnPrompt', 'vnImagePrompt'],
}
function taskForProfile(kind: ProfileKind): AiSection {
  return globalAiSections.find(([task]) => task !== 'connection' && taskKinds[task].includes(kind))?.[0] ?? 'writing'
}
function chatPresetId(text: SettingsProfile | undefined, role: 'chat' | 'character', library: SettingsProfileLibrary) {
  return text?.settings[`${role}PromptPresetId`] ?? library.defaults[role]
}
function chatSummary(text: SettingsProfile, library: SettingsProfileLibrary, provider?: AiProvider) {
  return (['chat', 'character'] as const).map(role => {
    const model = text.settings[`${role}Model`] || text.settings.mainModel || 'not selected'
    const preset = library.profiles.find(item => item.id === chatPresetId(text, role, library) && item.kind === role)
    const connection = effectiveProvider({ ...text.settings, provider: provider ?? text.settings.provider }, role)
    return `${role === 'chat' ? 'Assistant' : 'Character'} · ${model} · ${preset?.name ?? 'Setup required'} · ${providers[connection]}`
  }).join(' / ')
}
type ConnectionProvider = AiProvider | 'leonardo'
const connectionProviders: Record<ConnectionProvider, string> = { ...providers, leonardo: 'Leonardo.AI' }
export type GlobalSettingsSection = 'ai' | 'appearance' | 'application' | 'sync'
export type SettingsProfilesPanelRef = { requestLeave: (destination: () => void) => void }
export type ProfileEditorProps = { kind: ProfileKind; settings: AiSettings; library: SettingsProfileLibrary; onChange: (settings: AiSettings) => void; chatRoles?: boolean; textProviderControl?: ReactNode }

/** Credentials are injected only for catalogs; never write this effective value into a profile. */
export function profileCatalogSettings(settings: AiSettings, connection: AiSettings): AiSettings {
  return { ...settings, provider: connection.provider, apiKey: connection.apiKey, baseUrl: connection.baseUrl,
    prunaGatewayUrl: connection.prunaGatewayUrl, providerProfiles: connection.providerProfiles, favorites: connection.favorites,
    speech: { ...settings.speech,
      apiKey: connection.speech.apiKey || (connection.provider === 'nanogpt' ? connection.apiKey : connection.providerProfiles?.nanogpt?.apiKey) || '',
      openaiApiKey: connection.speech.openaiApiKey || (connection.provider === 'openai' ? connection.apiKey : connection.providerProfiles?.openai?.apiKey) || '',
    },
  }
}
export function withoutProfileCredentials(settings: AiSettings): AiSettings {
  return { ...settings, apiKey: '', baseUrl: '', prunaGatewayUrl: undefined, providerProfiles: undefined,
    speech: { ...settings.speech, apiKey: '', openaiApiKey: '', novelaiToken: undefined } }
}
function profileSummary(profile: SettingsProfile | undefined, provider?: AiProvider) {
  if (!profile) return 'Setup required — select an available profile.'
  const { settings } = profile
  if (profile.kind === 'text') {
    const autocomplete = normalizeAutocompleteSettings(settings.autocomplete)
    const active = { ...settings, provider: provider ?? settings.provider }
    const roles = (['main', 'support', 'codex'] as const).map(role => {
      const id = settings[`${role}Model`] || (role === 'codex' ? settings.mainModel : '')
      return `${role === 'main' ? 'Main' : role === 'codex' ? 'Codex' : 'Support'} · ${providers[effectiveProvider(active, role)]} · ${id || 'not selected'}`
    })
    if (active.provider === 'novelai' || Object.values(settings.roleProviders ?? {}).includes('novelai')) roles.push(`NovelAI limit · ${settings.novelaiMaxTokens.toLocaleString()} tokens`)
    const autocompleteProvider = roleProvider(active, 'autocomplete')
    if (autocompleteProvider !== 'novelai') roles.push(`Autocomplete: ${autocomplete.enabled && allowsAutocomplete(active) ? 'On' : 'Off'} · ${autocomplete.model || 'model not selected'} · ${providers[autocompleteProvider]}`)
    return roles.join(' / ')
  }
  if (profile.kind === 'visualNovel') {
    const visual = profile.visualNovel!
    const effort = THINKING_EFFORT_OPTIONS.find(option => option.value === visual.thinkingEffort)?.label ?? 'Inherit from Main'
    const connection = visual.textProvider ? providers[visual.textProvider] : 'Main provider'
    return `${connection} · ${visual.textModel || (visual.textProvider ? 'Choose a turn model' : 'Main model')} · Thinking effort: ${effort} · ${visual.imageAlias || 'Default image model'} · Automatic illustrations ${visual.automaticIllustrations ? 'on' : 'off'}`
  }
  if (profile.kind === 'tts') return `${settings.speech.provider === 'novelai' ? 'NovelAI · ' : ''}${settings.speech.model} · ${settings.speech.voice}`
  if (profile.kind === 'stt') return settings.speech.transcriptionModel
  if (profile.kind === 'image' || profile.kind === 'video') {
    const media = profile.media
    const tasks = (Object.keys(generationTaskNames) as GenerationTask[]).filter(task => task.endsWith(profile.kind))
    return tasks.flatMap(task => {
      const alias = media?.defaultAliases?.[task]
      if (!alias) return []
      const model = media?.favorites.find(item => item.alias === alias)
      const preset = profile.kind === 'image' && model ? resolveEnhancementPreset(model, media?.enhancementPresets, task) : undefined
      return [`${generationTaskNames[task]} · ${alias}${preset ? ' · Enhance with ' + preset.name : ''}`]
    }).join(' / ') || 'No default model selected'
  }
  if (profile.kind === 'chat' || profile.kind === 'character') return 'Used for new chats by text profiles linked to this preset. Existing chats keep their prompts.'
  if (profile.kind === 'ui') return `Theme: ${profile.ui?.activeThemeId || 'default'} · Reveal: ${settings.generationWordDelayMs} ms/word`
  return 'Live prompt preset · shared changes apply to the next operation'
}

function independentProfileHelp(kind: ProfileKind, bookTitle?: string) {
  if (kind === 'chat' || kind === 'character') return `Select this copy in the ${kind === 'chat' ? 'Chat' : 'Character chat'} role of a Text models profile. For book-only settings, also duplicate that Text models profile and assign it in the book’s Profiles.`
  return bookTitle ? `Return to Profiles for “${bookTitle}” and select this copy to use it for that book.` : 'Select the copy in a book’s Profiles for independent settings.'
}

function sharedProfileEffects(kind: ProfileKind, count: number) {
  const linked = `${count} linked book${count === 1 ? '' : 's'}`
  if (kind === 'ui') return `Saving updates all ${linked}. Appearance changes apply immediately on active surfaces using this profile; other linked books use them when opened.`
  if (kind === 'chat' || kind === 'character') return `Saving updates the preset for new chats in all ${linked}. Existing chats keep their model and prompt snapshots.`
  return `Saving updates all ${linked} for their next operation. Existing chats keep their model and prompt snapshots.`
}

export function BookProfilesPanel({ library, selections, textProvider, busy, error, onChange, onEdit, onRetry }: {
  library: SettingsProfileLibrary; selections: BookProfileSelections | null; textProvider?: AiProvider; busy: boolean; error: string;
  onChange: (kind: keyof BookProfileSelections, id: string) => void; onEdit: (id: string, chatRoles?: boolean) => void; onRetry: () => void;
}) {
  const text = library.profiles.find(profile => profile.id === selections?.text && profile.kind === 'text')
  function row(kind: keyof BookProfileSelections) {
    const selected = library.profiles.find(profile => profile.id === selections?.[kind] && profile.kind === kind)
    const visual = selected?.visualNovel
    const art = selections && visual && (visual.automaticIllustrations || visual.imageAlias || visual.illustrationRatio)
      ? bookIllustrationChoice(library, selections, visual.imageAlias, visual.illustrationRatio) : undefined
    return <section className="book-profile-row" key={kind}>
      <Select label={profileLabels[kind]} value={selections?.[kind] ?? ''} disabled={busy || !selections} onChange={event => onChange(kind, event.target.value)}>
        {!selected && <option value={selections?.[kind] ?? ''}>Setup required</option>}
        {library.profiles.filter(profile => profile.kind === kind).map(profile => <option key={profile.id} value={profile.id}>{profile.name}{library.defaults[kind] === profile.id ? ' · Default' : ''}</option>)}
      </Select>
      <Button disabled={!selected || busy} onClick={() => selected && onEdit(selected.id)} aria-label={`Edit ${profileLabels[kind]} profile`}>Edit</Button>
      <p>{profileSummary(selected, textProvider)}</p>
      {art && <p role="status">{art.error !== undefined ? art.error : art.label}</p>}
    </section>
  }
  return <section className="book-profiles-panel">
    <header className="page-heading"><div><p>Book settings</p><h1 id="page-title">Profiles</h1><span>These shared profiles apply to this book. Editing one also updates other books that use it.</span></div></header>
    {error && <div className="status error" role="alert">{error}<Button size="small" onClick={onRetry}>Retry</Button></div>}
    {!selections && !error && <p role="status">Loading book profiles…</p>}
    <div className="book-profile-rows">
      {globalAiSections.map(([task, label]) => task !== 'connection' && <section key={task} className="book-profile-group">
        <h2>{label}</h2>
        {task === 'chat' ? <section className="book-profile-row">
          <strong>From {text?.name ?? 'Text models'}</strong>
          <Button disabled={!text || busy} onClick={() => text && onEdit(text.id, true)} aria-label="Edit chat roles">Edit</Button>
          {text && <p>{chatSummary(text, library, textProvider)}</p>}
          <p>New chats snapshot this book’s text roles and prompts. Existing chats keep their settings.</p>
        </section> : taskKinds[task].map(kind => kind !== 'chat' && kind !== 'character' && row(kind))}
      </section>)}
      <section className="book-profile-group"><h2>Appearance</h2>{row('ui')}</section>
    </div>
    <p className="profile-help">For an independent configuration, Duplicate the shared profile in Global Settings, then select the copy here.</p>
  </section>
}

const SettingsProfilesPanel = forwardRef<SettingsProfilesPanelRef, {
  section: GlobalSettingsSection; initialProfileId?: string; initialChatRoles?: boolean; bookSelections?: BookProfileSelections | null;
  renderEditor: (props: ProfileEditorProps) => ReactNode; application: ReactNode; sync: ReactNode;
  onSaved?: (settings: AiSettings) => void; bookOriginTitle?: string; returnActions?: ReactNode;
}>(function SettingsProfilesPanel({ section, initialProfileId, initialChatRoles, bookSelections, renderEditor, application, sync, onSaved, bookOriginTitle, returnActions }, ref) {
  const [library, setLibrary] = useState(loadSettingsProfiles)
  const initial = library.profiles.find(profile => profile.id === (initialProfileId ?? (section === 'ai' ? bookSelections?.text : undefined)))
  const [kind, setKind] = useState<ProfileKind>(section === 'appearance' ? 'ui' : initial?.kind ?? 'text')
  const [appearanceSection, setAppearanceSection] = useState<AppearanceSection>('theme')
  const [aiSection, setAiSection] = useState<AiSection>(initialChatRoles && initial?.kind === 'text' ? 'chat' : taskForProfile(initial?.kind ?? 'text'))
  const [textId, setTextId] = useState(initial?.kind === 'text' ? initial.id : bookSelections?.text)
  const [draft, setDraft] = useState<SettingsProfile | undefined>(section === 'appearance' ? initial?.kind === 'ui' ? initial : library.profiles.find(profile => profile.id === library.defaults.ui) : initial ?? library.profiles.find(profile => profile.id === library.defaults.text))
  const [baseline, setBaseline] = useState(() => JSON.stringify(draft))
  const [connection, setConnection] = useState(loadAiSettings)
  const [editedProvider, setEditedProvider] = useState<ConnectionProvider>(connection.provider)
  const [defaultDraft, setDefaultDraft] = useState(library.defaults)
  const [defaultBaseline, setDefaultBaseline] = useState(() => JSON.stringify(library.defaults))
  const [imageKeys, setImageKeys] = useState(() => loadImageSettings().keys)
  const [connectionBaseline, setConnectionBaseline] = useState(() => JSON.stringify({ connection, imageKeys }))
  const [usage, setUsage] = useState<SettingsProfileUsage[]>([])
  const [usageReady, setUsageReady] = useState(false)
  const [usageError, setUsageError] = useState('')
  const [error, setError] = useState(initialProfileId && !initial ? 'The requested profile is unavailable. Select an existing profile below.' : '')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<(() => void) | null>(null)
  const [newName, setNewName] = useState('')
  const [actionsOpen, setActionsOpen] = useState(false)
  const [management, setManagement] = useState<'rename' | 'create' | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  const headerRef = useRef<HTMLDivElement | null>(null)
  const managementRef = useRef<HTMLDivElement | null>(null)
  const focusProfileRef = useRef(false)
  const closeActions = useCallback(() => setActionsOpen(false), [])
  const [fakeTrace, setFakeTrace] = useState(getFakeProviderTrace)
  const [editorEpoch, setEditorEpoch] = useState(0)
  const [usageVersion, setUsageVersion] = useState(0)
  const dialogRef = useRef<HTMLElement | null>(null)

  const busyRef = useRef(false)
  const dirty = JSON.stringify(draft) !== baseline
  const connectionDirty = JSON.stringify({ connection, imageKeys }) !== connectionBaseline
  const defaultsDirty = JSON.stringify(defaultDraft) !== defaultBaseline
  const anyDirty = dirty || connectionDirty || defaultsDirty
  const latest = useRef({ anyDirty, busy, defaultsDirty })
  latest.current = { anyDirty, busy, defaultsDirty }
  const editedConnection = editedProvider === 'leonardo' || editedProvider === connection.provider ? connection : switchProviderProfile(connection, editedProvider)
  const prunaGateway = editedProvider === 'litellm' ? resolvePrunaGatewayUrl(editedConnection) : ''
  const editedMediaProvider = editedProvider === 'litellm' ? 'pruna' : editedProvider === 'nanogpt' || editedProvider === 'openai' ? editedProvider : null

  function selectActiveTextProvider(provider: AiProvider) {
    if (busyRef.current) return
    setConnection(current => {
      const switched = switchProviderProfile(current, provider)
      // A global connection change must not replace the selected profile's role models.
      return { ...current, provider: switched.provider, apiKey: switched.apiKey, baseUrl: switched.baseUrl,
        prunaGatewayUrl: switched.prunaGatewayUrl, providerProfiles: switched.providerProfiles }
    })
    setEditedProvider(provider)
  }

  function selectProviderConnection(provider: ConnectionProvider) {
    if (busyRef.current) return
    setEditedProvider(provider)
    if (provider === 'leonardo') return
    setConnection(current => {
      if (provider === current.provider) return current
      const saved = current.providerProfiles?.[provider]
      if (saved) {
        // A legacy entry can lack the displayed URL. An explicit empty string must stay empty.
        if (provider !== 'litellm' || typeof saved.baseUrl === 'string') return current
        return { ...current, providerProfiles: { ...current.providerProfiles, litellm: { ...saved, baseUrl: DEFAULT_LITELLM_BASE_URL } } }
      }
      // Persist the displayed default endpoint on Save, even when only a media key is edited.
      const edited = switchProviderProfile(current, provider)
      return { ...current, providerProfiles: switchProviderProfile(edited, current.provider).providerProfiles }
    })
  }

  function updateProviderConnection(key: 'apiKey' | 'baseUrl' | 'prunaGatewayUrl', value: string) {
    if (busyRef.current || editedProvider === 'leonardo') return
    setConnection(current => {
      if (editedProvider === current.provider) return { ...current, [key]: value }
      const edited = { ...switchProviderProfile(current, editedProvider), [key]: value }
      const restored = switchProviderProfile(edited, current.provider)
      return { ...current, providerProfiles: restored.providerProfiles }
    })
  }

  function reportError(failure: unknown) {
    setError(failure instanceof Error ? failure.message : 'Changes could not be saved. Your draft is still here.')
  }
  function perform(destination: () => void) {
    try { destination() } catch (failure) { reportError(failure) }
  }
  function requestLeave(destination: () => void) {
    if (latest.current.busy || busyRef.current) return
    if (latest.current.anyDirty) setPending(() => () => perform(destination))
    else perform(destination)
  }
  useImperativeHandle(ref, () => ({ requestLeave }))
  useLayoutEffect(() => {
    // The UI profile can be opened from the last row of a scrolled book sidebar.
    if (section !== 'appearance' || kind !== 'ui') return
    const scroller = headerRef.current?.closest('.settings-sidebar') ?? document.scrollingElement
    if (scroller) scroller.scrollTop = 0
  }, [section, kind])
  useEffect(() => {
    managementRef.current?.querySelector('input')?.focus()
  }, [management])
  useEffect(() => {
    setActionsOpen(false); setManagement(null); setNewName(''); setCopyNotice('')
  }, [section, aiSection])
  useEffect(() => {
    if (!focusProfileRef.current || busy || pending) return
    focusProfileRef.current = false
    headerRef.current?.querySelector<HTMLSelectElement>('.profile-selection select')?.focus()
  }, [busy, pending, draft?.id])
  function closeManagement() {
    setManagement(null); setNewName('')
    headerRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus()
  }
  useEffect(() => subscribeFakeProviderTrace(() => setFakeTrace(getFakeProviderTrace())), [])
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => { if (latest.current.anyDirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [])
  useEffect(() => {
    if (!pending) return
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.focus()
    const trap = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); setPending(null) }
      if (event.key !== 'Tab') return
      const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
      if (!buttons?.length) { event.preventDefault(); return }
      const first = buttons[0], last = buttons[buttons.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', trap)
    return () => { document.removeEventListener('keydown', trap); if (previous?.isConnected) previous.focus() }
  }, [pending])
  useEffect(() => {
    const reload = () => { try { setLibrary(loadSettingsProfiles()); setUsageVersion(version => version + 1) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Profile library could not be reloaded.') } }
    window.addEventListener(SETTINGS_PROFILES_EVENT, reload)
    window.addEventListener('storage', reload)
    return () => { window.removeEventListener(SETTINGS_PROFILES_EVENT, reload); window.removeEventListener('storage', reload) }
  }, [])
  useEffect(() => {
    if (!latest.current.defaultsDirty) { setDefaultDraft(library.defaults); setDefaultBaseline(JSON.stringify(library.defaults)) }
  }, [library])
  useEffect(() => {
    let cancelled = false
    setUsage([]); setUsageReady(false); setUsageError('')
    if (draft) void listSettingsProfileUsage(draft.id).then(value => { if (!cancelled) { setUsage(value); setUsageReady(true) } }).catch(() => { if (!cancelled) setUsageError('Linked books could not be checked. Reopen this profile to retry; Save and Delete are disabled.') })
    return () => { cancelled = true }
  }, [draft?.id, usageVersion])
  useEffect(() => {
    if (section === 'appearance' && kind !== 'ui') selectDefault('ui')
    if (section === 'ai' && kind === 'ui' && aiSection !== 'connection') selectTaskProfile(taskKinds[aiSection][0])
    // The host guards navigation before changing sections.
  }, [section])

  function selectProfile(id: string, nextTask?: AiSection) {
    try {
      const nextLibrary = loadSettingsProfiles()
      const next = nextLibrary.profiles.find(profile => profile.id === id)
      if (!next) { setError('This profile is no longer available.'); return }
      if (nextTask) setAiSection(nextTask)
      if (next.kind === 'text') setTextId(next.id)
      setLibrary(nextLibrary); setDraft(next); setKind(next.kind); setBaseline(JSON.stringify(next)); setError(''); setEditorEpoch(epoch => epoch + 1)
      setActionsOpen(false); setManagement(null); setNewName(''); setCopyNotice('')
      latest.current.anyDirty = connectionDirty || defaultsDirty
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Profile could not be loaded.') }
  }
  function selectDefault(next: ProfileKind) { perform(() => selectProfile(loadSettingsProfiles().defaults[next])) }
  function selectTaskProfile(next: ProfileKind, nextTask?: AiSection) {
    // Read after the leave dialog resolves. Saving can change a role’s preset.
    const saved = loadSettingsProfiles()
    const text = saved.profiles.find(item => item.kind === 'text' && item.id === (textId ?? bookSelections?.text ?? saved.defaults.text))
    const id = next === 'chat' || next === 'character' ? chatPresetId(text, next, saved)
      : next === 'text' ? text?.id : bookSelections?.[next]
    selectProfile(id ?? saved.defaults[next], nextTask)
  }
  function chooseSection(next: AiSection) {
    if (next === aiSection) return
    requestLeave(() => {
      // A trip to Connections for a key should keep the selected Images or Video profile.
      const resumeMedia = next === 'media' && aiSection === 'connection' && (kind === 'image' || kind === 'video')
      if (next === 'connection' || resumeMedia) setAiSection(next)
      else selectTaskProfile(taskKinds[next][0], next)
    })
  }
  function chooseKind(next: ProfileKind) { if (next !== kind) requestLeave(() => selectTaskProfile(next)) }
  function changeDraft(next: SettingsProfile) { if (!busyRef.current) { setDraft(next); setError('') } }
  async function run(action: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError('')
    try { await action() } catch (failure) { reportError(failure) }
    finally { busyRef.current = false; setBusy(false) }
  }
  function notifySaved() {
    const savedLibrary = loadSettingsProfiles()
    const defaults = Object.fromEntries(bookProfileKinds.map(kind => [kind, savedLibrary.defaults[kind]])) as BookProfileSelections
    onSaved?.(resolveProfileSettings(defaults, loadAiSettings().favorites))
  }
  async function persistDefaults() {
    const savedLibrary = await saveDefaultSettingsProfiles({ ...defaultDraft }, JSON.parse(defaultBaseline) as SettingsProfileLibrary['defaults'])
    setLibrary(savedLibrary)
    setDefaultDraft(savedLibrary.defaults)
    setDefaultBaseline(JSON.stringify(savedLibrary.defaults))
  }
  function makeDefault(profile: SettingsProfile) {
    requestLeave(() => { void run(async () => {
      await setDefaultSettingsProfile(profile.kind, profile.id)
      const savedLibrary = loadSettingsProfiles()
      setLibrary(savedLibrary); setDefaultDraft(savedLibrary.defaults); setDefaultBaseline(JSON.stringify(savedLibrary.defaults))
      notifySaved()
    }) })
  }
  const revealSpeed = draft?.settings.generationWordDelayMs
  const revealSpeedError = draft?.kind === 'ui' && (!revealSpeed || !/^\d+$/.test(revealSpeed) || Number(revealSpeed) < 1 || Number(revealSpeed) > 2000)
    ? 'Reveal speed must be between 1 and 2000 milliseconds per word.'
    : undefined
  async function save(): Promise<boolean> {
    if (busyRef.current) return false
    if (dirty && draft && !usageReady) { setError('Check linked books before saving this profile.'); return false }
    let succeeded = false
    await run(async () => {
      // Capture the initiating draft and accepted baseline before confirmation or
      // lock acquisition yields. A later render must not redefine this save.
      const connectionsToSave = connectionDirty ? { connection: structuredClone(connection), imageKeys: { ...imageKeys }, baseline: connectionBaseline } : null
      const assertConnectionsCurrent = () => {
        if (connectionDirty && JSON.stringify({ connection: loadAiSettings(), imageKeys: loadImageSettings().keys }) !== connectionBaseline) {
          throw new Error('Connections changed in another editor. Your draft is retained; Discard to load the latest saved connections before editing again.')
        }
      }
      assertConnectionsCurrent()
      if (dirty && draft) {
        const current = loadSettingsProfiles().profiles.find(profile => profile.id === draft.id)
        if (JSON.stringify(current) !== baseline) throw new Error('This profile changed in another editor. Your draft is retained; Discard to load the latest saved version before editing again.')
        if (draft.kind === 'visualNovel') validateNovelModels(draft.visualNovel)
        if (draft.kind === 'text') {
          const capError = contextLimitInputError(draft.settings.mainEffectiveContextLimit) || contextLimitInputError(draft.settings.codexEffectiveContextLimit)
          if (capError) throw new Error(capError)
          const delayError = autocompleteDelayInputError(draft.settings.autocomplete.delayMs)
          if (delayError) throw new Error(delayError)
        }
        if (draft.kind === 'ui' && draft.ui?.customThemes.some(theme => !theme.name.trim())) {
          setAppearanceSection('theme')
          throw new Error('Give every custom theme a name before saving the UI profile.')
        }
        if (revealSpeedError) {
          setAppearanceSection('editor')
          throw new Error(revealSpeedError)
        }
        const scope: PromptCompositionScope | undefined = draft.kind === 'story' ? 'story' : draft.kind === 'codex' ? 'lore' : draft.kind === 'summary' ? 'summarize' : draft.kind === 'chat' || draft.kind === 'character' ? 'assistant' : undefined
        if (scope) {
          const composition = draft.settings.promptCompositions[scope]
          const invalid = [composition.systemPrompt, ...composition.predefinedMessages.filter(message => message.enabled).map(message => message.template)].flatMap(template => promptTemplateDiagnostics(template, scope)).find(diagnostic => diagnostic.severity === 'error')
          if (invalid) throw new Error(`Fix the prompt template before saving: ${invalid.message}`)
        }
        const linked = await listSettingsProfileUsage(draft.id)
        setUsage(linked)
        const autocompleteWarning = draft.kind === 'text' && draft.settings.autocomplete.enabled && allowsAutocomplete({ provider: connection.provider, roleProviders: draft.settings.roleProviders }) ? ` Autocomplete will automatically send manuscript excerpts from all linked books to ${draft.settings.roleProviders?.autocomplete ? providers[draft.settings.roleProviders.autocomplete] : 'the active global text connection'} while typing and may incur costs. Saving does not send a request itself.` : ''
        if (linked.length && !window.confirm(`Save “${draft.name}”? This updates ${linked.length} linked book(s): ${linked.map(book => book.title).join(', ')}. Existing chats keep their snapshots.${autocompleteWarning}`)) return
      }
      const assertOtherChangesCurrent = () => {
        if (dirty && draft) {
          const current = loadSettingsProfiles().profiles.find(profile => profile.id === draft.id)
          if (JSON.stringify(current) !== baseline) throw new Error('This profile changed in another editor. Your draft is retained; Discard to load the latest saved version before editing again.')
          if (!draft.name.trim()) throw new Error('Give this profile a name before saving.')
        }
      }
      // Confirmation may yield, and another tab may win while this save queues.
      // Recheck inside the same cross-tab lock as BOTH credential-store writes.
      // Every entry point (Connections, profile/provider, Save and continue) uses this path.
      if (connectionsToSave) {
        const saved = await saveConnections(connectionsToSave, assertOtherChangesCurrent)
        setConnection(saved.connection); setImageKeys(saved.imageKeys); setConnectionBaseline(JSON.stringify(saved))
      } else assertOtherChangesCurrent()
      if (dirty && draft) {
        const clean = { ...draft, name: draft.name.trim(), settings: withoutProfileCredentials(draft.settings) }
        if (clean.media) {
          const { keys: _keys, ...media } = clean.media as ImageSettings
          clean.media = media
        }
        await saveSettingsProfile(clean)
        const savedLibrary = loadSettingsProfiles()
        const saved = savedLibrary.profiles.find(profile => profile.id === draft.id) ?? clean
        setLibrary(savedLibrary); setDraft(saved); setBaseline(JSON.stringify(saved)); setEditorEpoch(epoch => epoch + 1)

      }
      if (defaultsDirty) await persistDefaults()
      latest.current.anyDirty = false
      latest.current.defaultsDirty = false
      notifySaved()
      succeeded = true
    })
    return succeeded
  }
  function discard(): boolean {
    if (busyRef.current) return false
    try {
      const savedLibrary = loadSettingsProfiles()
      const savedProfile = savedLibrary.profiles.find(profile => profile.id === draft?.id)
      const savedConnection = loadAiSettings(), keys = loadImageSettings().keys
      setLibrary(savedLibrary); setDraft(savedProfile); setBaseline(JSON.stringify(savedProfile)); setEditorEpoch(epoch => epoch + 1)
      setConnection(savedConnection); setImageKeys(keys); setConnectionBaseline(JSON.stringify({ connection: savedConnection, imageKeys: keys })); setError('')
      setDefaultDraft(savedLibrary.defaults); setDefaultBaseline(JSON.stringify(savedLibrary.defaults))
      latest.current.anyDirty = false
      latest.current.defaultsDirty = false
      return true
    } catch (failure) { reportError(failure); return false }
  }
  function create(duplicate = false) {
    if (!newName.trim() && !duplicate) { setError('Enter a name for the new profile.'); return }
    requestLeave(() => { void run(async () => {
      const created = await createSettingsProfile(kind, duplicate ? `${loadSettingsProfiles().profiles.find(profile => profile.id === draft?.id)?.name || profileLabels[kind]} copy` : newName.trim(), duplicate ? draft?.id : undefined)
      selectProfile(created.id)
      focusProfileRef.current = true
      if (duplicate) setCopyNotice(`Independent copy created. ${independentProfileHelp(kind, bookOriginTitle)} No book assignments or defaults were changed.`)
    }) })
  }
  function remove() {
    if (!draft || library.defaults[draft.kind] === draft.id || !usageReady || usage.length) return
    requestLeave(() => { if (window.confirm(`Delete “${draft.name}”?`)) void run(async () => { await deleteSettingsProfile(draft.id); selectProfile(loadSettingsProfiles().defaults[draft.kind]) }) })
  }
  const activeKind = section === 'appearance' ? 'ui' : kind
  const isProfileSection = section === 'appearance' ? draft?.kind === 'ui' : section === 'ai' && aiSection !== 'connection' && kind !== 'ui'
  const effective = draft ? profileCatalogSettings(draft.settings, connection) : null
  const sectionLabel = globalAiSections.find(([task]) => task === aiSection)![1]
  const mediaKind = aiSection === 'media' && (kind === 'image' || kind === 'video') ? kind : undefined
  const chatRoles = aiSection === 'chat' && activeKind === 'text'
  const currentText = library.profiles.find(item => item.kind === 'text' && item.id === (bookSelections?.text ?? textId ?? library.defaults.text))
  const novelSettings = currentText ? profileCatalogSettings(currentText.settings, connection) : connection
  const profileTypeControl = section === 'ai' && aiSection !== 'connection' ? <Select className="settings-profile-type" label="Edit settings" value={kind} disabled={busy} onChange={event => chooseKind(event.target.value as ProfileKind)}>
    {taskKinds[aiSection].map(value => <option key={value} value={value}>{value === 'text' && aiSection === 'chat' ? 'Chat models and roles' : profileLabels[value]}</option>)}
  </Select> : null
  const assignedId = activeKind === 'chat' || activeKind === 'character'
    ? chatPresetId(library.profiles.find(item => item.id === bookSelections?.text), activeKind, library)
    : bookSelections?.[activeKind]
  const profileHeader = isProfileSection && draft && <div ref={headerRef} className="settings-card profile-library-controls">
    <div className="profile-header-main">
      {profileTypeControl}
      <Select className="profile-selection" label={activeKind === 'ui' ? 'UI profile' : 'Profile / preset'} value={draft.id} disabled={busy} onChange={event => { const id = event.target.value; requestLeave(() => selectProfile(id)) }}>{library.profiles.filter(profile => profile.kind === activeKind).map(profile => <option key={profile.id} value={profile.id}>{profile.name}{library.defaults[activeKind] === profile.id ? ' · Default' : ''}</option>)}</Select>
      <Button variant="primary" disabled={busy} onClick={() => create(true)}>Duplicate</Button>
      <ActionMenu title="profile" open={actionsOpen && !pending && !busy} onToggle={() => { if (!busyRef.current) setActionsOpen(open => !open) }} onClose={closeActions} actions={[
        { label: 'Rename', disabled: busy, onSelect: () => setManagement('rename') },
        { label: 'Create new profile', disabled: busy, onSelect: () => setManagement('create') },
        { label: 'Set as default', disabled: busy || library.defaults[draft.kind] === draft.id, onSelect: () => makeDefault(draft) },
        { label: 'Delete', danger: true, disabled: busy || !usageReady || usage.length > 0 || library.defaults[draft.kind] === draft.id, onSelect: remove },
      ]} />
    </div>
    {section === 'ai' && <p className="profile-help profile-current" aria-label="Selected configuration">
      {chatRoles ? `Shared with Writing · ${chatSummary(draft, library, connection.provider)}` : profileSummary(draft, connection.provider)}
    </p>}
    <div className="profile-header-meta">
      <span className="profile-scope-badge">Shared profile</span>
      {bookOriginTitle && bookSelections && <span className="profile-scope-badge">{assignedId === draft.id ? 'Selected for' : 'Not selected for'} “{bookOriginTitle}”</span>}
      {library.defaults[draft.kind] === draft.id && <span className="profile-default-badge">Default</span>}
      {usageError ? <p role="alert">{usageError}<Button size="small" onClick={() => setUsageVersion(version => version + 1)}>Retry linked books</Button></p> : !usageReady ? <span role="status">Checking linked books…</span> : <details className="profile-usage"><summary>Used in {usage.length} book{usage.length === 1 ? '' : 's'}</summary>{usage.length ? <ul>{usage.map(book => <li key={book.id}>{book.title}</li>)}</ul> : <p className="profile-help">No books currently use this profile.</p>}</details>}
      <details className="profile-about"><summary>About shared profiles</summary>
        {bookOriginTitle && <p className="profile-origin-note">Opened from “{bookOriginTitle}”. You are editing a shared global profile, not a book-only override.</p>}
        <p className="profile-help">This is a shared global profile. {usageReady ? usage.length > 0 ? sharedProfileEffects(draft.kind, usage.length) : 'No books currently use this profile.' : 'Linked books are being checked.'}</p>
        <p className="profile-help">Defaults apply to new books and outside a book. Changing a default does not reassign existing books. Used profiles and current defaults cannot be deleted. Duplicate copies the saved configuration. {independentProfileHelp(draft.kind)}</p>
      </details>
    </div>
    {usageReady && <p className="profile-linked-warning" hidden={!dirty || usage.length === 0} role="note">This is a shared global profile. {usage.length > 0 ? sharedProfileEffects(draft.kind, usage.length) : 'No books currently use this profile.'}</p>}
    {copyNotice && <p className="profile-copy-notice" role="status">{copyNotice}</p>}
    {management && <div ref={managementRef} className="profile-management-fields">
      {management === 'rename' ? <><Input label="Profile name" description="Renaming stays in this draft until you Save profile." value={draft.name} maxLength={100} disabled={busy} onChange={event => changeDraft({ ...draft, name: event.target.value })} /><Button disabled={busy} onClick={closeManagement}>Done</Button></> : <><Input label="New profile name" value={newName} maxLength={100} disabled={busy} onChange={event => setNewName(event.target.value)} /><Button disabled={busy || !newName.trim()} onClick={() => create()}>Create</Button><Button disabled={busy} onClick={closeManagement}>Cancel</Button></>}
    </div>}
  </div>

  return <div className="settings-profiles-panel">
    {pending && <section ref={dialogRef} className="profile-leave-dialog settings-save-recovery" role="alertdialog" aria-modal="true" aria-label="Unsaved settings" tabIndex={-1}>
      <div><strong>Unsaved settings</strong><span>Save your changes or explicitly discard them before leaving this editor.</span></div>
      <div className="profile-actions"><Button variant="primary" disabled={busy} onClick={() => { void save().then(saved => { if (saved) { const destination = pending; setPending(null); destination() } }) }}>Save and continue</Button><Button disabled={busy} onClick={() => { if (!discard()) return; const destination = pending; setPending(null); destination() }}>Discard and continue</Button><Button disabled={busy} onClick={() => setPending(null)}>Keep editing</Button></div>
    </section>}
    {error && <div className="status error" role="alert">{error}</div>}
    <div inert={pending !== null || busy}>
    <div className="settings-global-scope">
    <SettingsBreadcrumbs items={['Global Settings', ...(section === 'ai' ? ['AI', sectionLabel] : [section === 'appearance' ? 'Appearance' : section === 'application' ? 'Application' : 'Sync']), ...(isProfileSection && draft ? [...(section === 'ai' ? [profileLabels[activeKind]] : []), draft.name] : [])]} />
    {returnActions}
    </div>
    {section === 'ai' && <><header className="page-heading"><div>
      <p>Global Settings</p>
      <h1 id="page-title">{mediaKind ? mediaKind === 'image' ? 'Image setup' : 'Video setup' : 'AI'}</h1>
      <span>{mediaKind
        ? `Add a favorite ${mediaKind} model and save the profile. Manage API keys in Connections.`
        : aiSection === 'connection' ? 'Manage provider keys and endpoints on this device.'
        : 'Choose a default text connection and override it for individual roles.'}</span>
    </div></header>
      <SettingsSectionTabs tabs={globalAiSections} active={aiSection} onChange={chooseSection} idPrefix="ai" label="AI sections" />
      {!(isProfileSection && draft && effective) && profileTypeControl}
    </>}
    {section === 'ai' && aiSection === 'connection' && <section className="settings-card profile-connections-panel" role="tabpanel" id="ai-panel-connection" aria-labelledby="ai-tab-connection">
      <h2>Global Connections</h2><p>Credentials and endpoints stay on this device and are not included in backups or archive sync. Models and prompts never contain keys.</p>
      <Select label="Connection provider" description="Edit this provider’s global credentials without changing the active text provider or any profile models." value={editedProvider} disabled={busy} onChange={event => selectProviderConnection(event.target.value as ConnectionProvider)}>{Object.entries(connectionProviders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select>
      <section className="profile-connection-fields" aria-label={`${connectionProviders[editedProvider]} connection`}>
        <h3>{connectionProviders[editedProvider]} connection</h3>
        {editedProvider === 'leonardo' ? <Input label="Leonardo.AI media API key" description="Image generation only. No text-provider fallback. Stored on this device; account access and browser CORS are not verified." type="password" autoComplete="off" value={imageKeys.leonardo} onChange={event => setImageKeys({ ...imageKeys, leonardo: event.target.value })} /> : <>
        {editedProvider !== 'fake' && <Input label={`API key for ${providers[editedProvider]}`}
          description={editedProvider === 'novelai' ? 'Use Get Persistent API Token in NovelAI → User Settings → Account. Shared by writing, images and read-aloud. Stored in this browser’s local storage. Use only on a trusted device.'
            : editedProvider === 'deepseek' ? <>Use a <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">DeepSeek Platform API key</a>. Arc stores it in this browser and sends requests directly to api.deepseek.com.</> : undefined}
          aria-label={editedProvider === 'novelai' ? 'NovelAI persistent API token' : 'Text API key'} type="password" autoComplete="off" value={editedConnection.apiKey} onChange={event => updateProviderConnection('apiKey', event.target.value)} />}
        {(editedProvider === 'compatible' || editedProvider === 'litellm') && <Input label={editedProvider === 'litellm' ? 'LiteLLM base URL' : 'Endpoint URL'} value={editedConnection.baseUrl} onChange={event => updateProviderConnection('baseUrl', event.target.value)} />}
        {editedProvider === 'litellm' && <Input label="Pruna gateway URL" type="url" autoComplete="off"
          placeholder="https://gateway.example/integrations/pruna"
          value={editedConnection.prunaGatewayUrl ?? ''} onChange={event => updateProviderConnection('prunaGatewayUrl', event.target.value)}
          description={<>Optional. Leave blank to derive the route from the text endpoint.
            {prunaGateway && <> Pruna requests will send your LiteLLM key to <strong>{prunaGateway}</strong>.</>}</>}
          error={!prunaGateway && editedConnection.prunaGatewayUrl?.trim() ? 'Use an HTTPS URL without credentials, a query or a fragment.' : undefined} />}
        {editedProvider === 'nanogpt' && <Input label="NanoGPT Speech API key" description="Optional speech override; otherwise uses the global NanoGPT connection." type="password" autoComplete="off" value={connection.speech.apiKey} onChange={event => setConnection({ ...connection, speech: { ...connection.speech, apiKey: event.target.value } })} />}
        {editedProvider === 'openai' && <Input label="OpenAI Speech API key" description="Optional transcription override; otherwise uses the global OpenAI connection." type="password" autoComplete="off" value={connection.speech.openaiApiKey} onChange={event => setConnection({ ...connection, speech: { ...connection.speech, openaiApiKey: event.target.value } })} />}
        {editedMediaProvider && <Input label={`${editedMediaProvider === 'pruna' ? 'Pruna / LiteLLM' : providers[editedMediaProvider]} media API key`} description={editedMediaProvider === 'pruna' ? 'Optional restricted LiteLLM key for Pruna. Leave blank to use this connection’s API key.' : 'Optional media override; otherwise uses this provider’s global connection.'} type="password" autoComplete="off" value={imageKeys[editedMediaProvider]} onChange={event => setImageKeys({ ...imageKeys, [editedMediaProvider]: event.target.value })} />}
        {editedProvider === 'fake' && <><div className="status success" role="note">Testing provider — responses, errors, reasoning, and tool calls are generated locally and deterministically. No text-AI network request is sent.</div><Disclosure className="settings-card provider-trace" title="Request trace" description="Session only · last 20 requests." aria-label="Fake provider request trace"><p>Inspect the exact provider-boundary payload generated by Arc.</p><Button size="small" disabled={!fakeTrace.length} onClick={clearFakeProviderTrace}>Clear trace</Button><pre>{fakeTrace.length ? JSON.stringify(fakeTrace, null, 2) : 'No Fake requests yet. Fake runs locally without text-AI network calls.'}</pre></Disclosure></>}
        </>}
      </section>
      <div className="profile-actions"><Button variant="primary" disabled={busy || !connectionDirty} onClick={() => { void save() }}>Save connections</Button><Button disabled={busy || !connectionDirty} onClick={discard}>Discard</Button></div>
    </section>}
    {isProfileSection && draft && effective && <section className="profile-editor" role={section === 'ai' ? 'tabpanel' : undefined} id={section === 'ai' ? `ai-panel-${aiSection}` : undefined} aria-labelledby={section === 'ai' ? `ai-tab-${aiSection}` : undefined} aria-label={`${profileLabels[activeKind]} editor`}>
      {draft.kind !== 'ui' && profileHeader}
      <fieldset key={`${draft.id}-${editorEpoch}`} className="profile-draft-fields" disabled={busy}>
        {draft.kind === 'ui' ? <UiSettingsPanel
          value={draft.ui ?? defaultUiSettings}
          onChange={ui => changeDraft({ ...draft, ui })}
          profile={{
            header: profileHeader,
            section: appearanceSection,
            onSectionChange: setAppearanceSection,
            revealSpeed: draft.settings.generationWordDelayMs,
            revealSpeedError,
            onRevealSpeedChange: generationWordDelayMs => changeDraft({ ...draft, settings: { ...draft.settings, generationWordDelayMs } }),
          }}
        />
          : draft.kind === 'visualNovel' ? <NovelModelFields library={library} usage={usageReady ? usage : undefined} connection={novelSettings} value={draft.visualNovel!} onChange={visualNovel => changeDraft({ ...draft, visualNovel })} />
          : draft.kind === 'vnPrompt' || draft.kind === 'vnImagePrompt' ? <section className="settings-card"><NovelPromptFields kind={draft.kind} value={draft.template!} onChange={template => changeDraft({ ...draft, template })} /></section>
          : draft.kind === 'image' || draft.kind === 'video' ? <ImageSettingsPanel ai={connection} value={{ ...(draft.media ?? { favorites: [], defaultAlias: '', defaultAliases: {} }), keys: imageKeys }} hideCredentials mediaKind={draft.kind} onChange={value => { const { keys: _keys, ...media } = value; changeDraft({ ...draft, media }) }} />
          : renderEditor({ kind: draft.kind, settings: effective, library, chatRoles, onChange: settings => changeDraft({ ...draft, settings: withoutProfileCredentials(settings) }), textProviderControl: draft.kind === 'text' ? <Select label="Active text provider" description="Default for all text profiles. Roles with their own provider and existing chats keep their connections. Configure keys in Connections. Review inherited model IDs before saving." value={connection.provider} disabled={busy} onChange={event => selectActiveTextProvider(event.target.value as AiProvider)}>{Object.entries(providers).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select> : undefined })}
      </fieldset>
      <div className="profile-save-bar"><span role="status">{busy ? 'Saving…' : connectionDirty ? dirty ? 'Unsaved profile and global text provider · no changes applied' : 'Unsaved global text provider · no changes applied' : dirty ? 'Unsaved draft · no linked books changed' : 'Saved'}</span><Button disabled={busy || !(dirty || connectionDirty)} onClick={discard}>Discard</Button><Button variant="primary" disabled={busy || !(dirty || connectionDirty) || dirty && (!usageReady || !draft.name.trim())} onClick={() => { void save() }}>{connectionDirty ? dirty ? 'Save profile & provider' : 'Save text provider' : 'Save profile'}</Button></div>
    </section>}
    {section === 'application' && <><header className="page-heading"><div><p>Global Settings</p><h1 id="page-title">Application</h1><span>Defaults are assigned to new books and used outside a book.</span></div></header><section className="settings-card"><h2>Default profiles</h2>{[...globalAiSections, ['appearance', 'Appearance'] as const].map(([task, label]) => {
      if (task === 'connection') return null
      const kinds: ProfileKind[] = task === 'appearance' ? ['ui'] : taskKinds[task].filter(kind => task !== 'chat' || kind !== 'text')
      return <fieldset className="profile-default-group" key={task}>
        <legend>{label}</legend>
        {kinds.map(profileKind => <Select key={profileKind} label={`Default ${profileLabels[profileKind]}`} value={defaultDraft[profileKind]} disabled={busy} onChange={event => { const id = event.target.value; if (!busyRef.current) setDefaultDraft(current => ({ ...current, [profileKind]: id })) }}>
          {library.profiles.filter(profile => profile.kind === profileKind).map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </Select>)}
      </fieldset>
    })}<p className="profile-help">Save default selections explicitly. They apply to new books and outside a book, never to existing book assignments.</p><div className="profile-actions"><Button variant="primary" disabled={busy || !defaultsDirty} onClick={() => { void save() }}>Save defaults</Button><Button disabled={busy || !defaultsDirty} onClick={discard}>Discard defaults</Button><span role="status">{defaultsDirty ? 'Unsaved default selections' : 'Default selections saved'}</span></div></section>{application}</>}
    {section === 'sync' && sync}
    </div>
  </div>
})
export default SettingsProfilesPanel
