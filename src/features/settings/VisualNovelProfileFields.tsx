import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../../shared/ai/thinking-effort'
import { contextLimitInputError } from '../../shared/context/context-limit'
import { fetchTextModels, getCachedModelCatalog, saveModelCatalog, type ProviderModel } from '../../shared/ai/model-catalog'
import type { AiProvider, AiSettings } from '../../shared/ai/ai-settings'
import { forTextProvider, roleProvider, textProviders } from './provider-profiles'
import { FAKE_PROVIDER_MODEL } from '../../shared/ai/fake-provider'
import SearchableSelect from '../../shared/ui/SearchableSelect'
import Select from '../../shared/ui/Select'
import Input from '../../shared/ui/Input'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import Checkbox from '../../shared/ui/Checkbox'
import Button from '../../shared/ui/Button'
import { defaultTurnPrompt, defaultImagePrompt, imageVariables, turnVariables } from '../visual-novel/live/templates'
import { referenceCapacity, referenceLimit } from '../visual-novel/media/illustrationSizes'
import { templateError, type NovelTextOptions, type VisualNovelModels, type VisualNovelPromptKind } from './visual-novel-profile-schema'
import type { SettingsProfileUsage } from '../../data/persistence'
import type { SettingsProfileLibrary } from './settings-profiles'
import { IllustrationModelFields, illustrationPreview } from './IllustrationModelFields'
import { IllustrationTimingFields } from './IllustrationTimingFields'
import { IllustrationReferenceFields } from './IllustrationReferenceFields'
import './visual-novel-profiles.css'

function useNovelCatalog({ provider, apiKey, baseUrl }: AiSettings) {
  const [models, setModels] = useState<ProviderModel[]>([])
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState('')
  const request = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    const cached = provider === 'fake' ? [FAKE_PROVIDER_MODEL] : getCachedModelCatalog({ provider, apiKey, baseUrl })?.models
    setModels(cached ?? [])
    setLoading(false)
    setStatus('')
    return () => request.current?.abort()
  }, [provider, apiKey, baseUrl])

  async function reload() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setStatus('')
    try {
      const connection = { provider, apiKey, baseUrl }
      const list = await fetchTextModels(connection, controller.signal)
      if (controller.signal.aborted) return
      const { persisted } = saveModelCatalog(connection, list)
      setModels(list)
      setStatus(!list.length ? 'The provider returned no models.' : persisted
        ? `${list.length} models loaded.` : 'Models loaded for this session. The browser could not save the list.')
    } catch {
      if (!controller.signal.aborted) setStatus(`Could not load ${textProviders[provider]} models. Check AI → Connections or enter the model ID.`)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  return { models, loading, status, reload }
}

function TextOptions({ role, models, value, requireModel, onChange }: {
  requireModel?: boolean
  role: 'Turn' | 'Summary' | 'Suggested reply'
  models: ProviderModel[]
  value: NovelTextOptions
  onChange: (patch: NovelTextOptions) => void
}) {
  const turn = role === 'Turn'
  const placeholder = requireModel ? 'Choose a turn model' : turn ? 'Use the Book’s Main model' : 'Use the turn model'
  const modelId = value.textModel ?? ''
  function selectModel(textModel: string) {
    const textModelContextLength = models.find(model => model.id === textModel.trim())?.context_length
    onChange({ textModel, textModelContextLength })
  }
  return <>
    <SearchableSelect label={role + ' model'} value={modelId} onChange={selectModel}
      options={[
        { value: '', title: placeholder, disabled: requireModel },
        ...(modelId && !models.some(model => model.id === modelId) ? [{ value: modelId, title: modelId }] : []),
        ...models.map(model => ({ value: model.id, title: model.name || model.id, subtitle: model.name !== model.id ? model.id : undefined })),
      ]} />
    <Input label={turn ? 'Exact model ID' : role + ' model ID'} placeholder={placeholder} value={modelId}
      error={requireModel && !modelId.trim() ? 'Select a turn model or enter its ID.' : undefined}
      onChange={event => selectModel(event.target.value)} />
    <Select label={turn ? 'Thinking effort' : role + ' thinking effort'} value={value.thinkingEffort ?? ''}
      description={turn ? 'Lower effort can make turns faster. Inherit follows Main even with a different model. Provider default leaves the level up to the model.' : undefined}
      onChange={event => onChange({ thinkingEffort: (event.target.value || undefined) as ThinkingEffort | undefined })}>
      <option value="">{turn ? 'Inherit from Main' : 'Inherit from turn'}</option>
      {THINKING_EFFORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  </>
}

export function NovelModelFields({ library, usage, connection, value, onChange }: {
  usage?: SettingsProfileUsage[]
  library: SettingsProfileLibrary
  connection: AiSettings
  value: VisualNovelModels
  onChange: (value: VisualNovelModels) => void
}) {
  const mainProvider = roleProvider(connection, 'main')
  const provider = value.textProvider ?? mainProvider
  const active = forTextProvider(connection, provider)
  const { models, status, loading, reload } = useNovelCatalog(active)
  const configured = active.apiKey.trim() && active.baseUrl.trim()
  function chooseProvider(textProvider?: AiProvider) {
    // A shared profile can follow different Main connections in different Books.
    // Discard all catalog-specific choices, including hidden reply models.
    const offline = textProvider === 'fake' ? FAKE_PROVIDER_MODEL : undefined
    onChange({
      ...value, textProvider, textModel: offline?.id ?? '', textModelContextLength: offline?.context_length,
      summary: value.summary && { thinkingEffort: value.summary.thinkingEffort },
      suggestions: value.suggestions && { thinkingEffort: value.suggestions.thinkingEffort },
    })
  }
  const { imageAlias, illustrationRatio } = value
  const preview = useMemo(() => usage && illustrationPreview(library, usage, imageAlias, illustrationRatio),
    [library, usage, imageAlias, illustrationRatio])
  const limits = new Set(preview?.groups.flatMap(({ choice }) =>
    choice.model && choice.sizes ? [referenceLimit(choice.model)] : []))
  return <section className="settings-card vn-profile-fields">
    <h2>Visual Novel</h2>
    <div className="role-provider-controls">
      <Select label="Visual Novel provider" value={value.textProvider ?? ''}
        onChange={event => chooseProvider((event.target.value || undefined) as AiProvider | undefined)}>
        <option value="">Use the Book’s Main provider</option>
        {Object.entries(textProviders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
      {provider !== 'fake' && <Button size="small" disabled={loading || !configured} onClick={reload}>
        {loading ? 'Loading…' : `Reload ${textProviders[provider]} models`}
      </Button>}
    </div>
    <small>Turns, summaries and suggested replies use this connection. Writing and images keep their own settings.</small>
    {provider !== 'fake' && !configured && <small role="status">Set up {textProviders[provider]} in AI → Connections before generating.</small>}
    {status && <small role="status">{status}</small>}
    <TextOptions role="Turn" models={models} value={value} requireModel={!!value.textProvider}
      onChange={patch => onChange({ ...value, ...patch })} />
    <Select label="Turn length" description="Controls how much the model writes per turn." value={value.turnLength} onChange={event => onChange({ ...value, turnLength: event.target.value as VisualNovelModels['turnLength'] })}>
      <option value="short">Short</option><option value="standard">Standard</option><option value="long">Long</option>
    </Select>
    <Checkbox label="AI-suggested responses" checked={value.aiSuggestedResponses ?? false}
      description="Show Suggest replies in Live AI. Requests may cost credits. You can edit before sending."
      onChange={event => onChange({ ...value, aiSuggestedResponses: event.target.checked })} />
    <details className="vn-quick-profiles">
      <summary>More settings</summary>
      <div className="vn-profile-fields vn-generation-options">
        <Checkbox label="Inherit the Main context cap" checked={value.contextLimit === undefined}
          description="Applies to all Visual Novel text requests. Each model’s own limit still applies."
          onChange={event => onChange({ ...value, contextLimit: event.target.checked ? undefined : '' })} />
        {value.contextLimit !== undefined && <Input label="Visual Novel context cap" value={value.contextLimit}
          placeholder="Model maximum" error={contextLimitInputError(value.contextLimit)}
          description="Leave blank for the model maximum or enter a token count such as 32k. Smaller caps can require more summaries."
          onChange={event => onChange({ ...value, contextLimit: event.target.value })} />}
        <h3>Memory and scene endings</h3>
        <TextOptions role="Summary" models={models} value={value.summary ?? {}}
          onChange={patch => onChange({ ...value, summary: { ...value.summary, ...patch } })} />
        {value.aiSuggestedResponses && <>
          <h3>Suggested replies</h3>
          <TextOptions role="Suggested reply" models={models} value={value.suggestions ?? {}}
            onChange={patch => onChange({ ...value, suggestions: { ...value.suggestions, ...patch } })} />
        </>}
        <Checkbox label="Show turn details" checked={value.showTurnDetails ?? false}
          description="Inspect the latest turn’s prompt, response, usage and any provider reasoning in play controls. These details may reveal spoilers and stay in memory only."
          onChange={event => onChange({ ...value, showTurnDetails: event.target.checked })} />
      </div>
    </details>
    <IllustrationModelFields preview={preview} value={value} onChange={onChange} />
    <IllustrationTimingFields value={value} onChange={timing => onChange({ ...value, ...timing })} />
    <Checkbox label="Illustrate new turns automatically" checked={value.automaticIllustrations}
      description="Applies to all linked Books with a compatible model. Each new scene starts with an image request that may cost credits."
      onChange={event => onChange({ ...value, automaticIllustrations: event.target.checked })} />
    <details className="vn-quick-profiles">
      <summary>Visual references</summary>
      <small>{limits.size === 1 ? referenceCapacity([...limits][0]) : 'Check the active model and input limit in each Book’s Play settings.'}</small>
      <IllustrationReferenceFields value={value.illustrationReferences}
        onChange={illustrationReferences => onChange({ ...value, illustrationReferences })} />
    </details>
  </section>
}

export function NovelPromptFields({ kind, value, onChange }: {
  kind: VisualNovelPromptKind
  value: string
  onChange: (template: string) => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const promptId = useId()
  const turn = kind === 'vnPrompt'
  const label = turn ? 'Turn system prompt' : 'Image prompt template'
  const original = turn ? defaultTurnPrompt : defaultImagePrompt
  const error = templateError(kind, value)
  function insert(token: string) {
    const input = field.current
    if (!input) return
    const index = input.selectionStart
    onChange(value.slice(0, index) + token + value.slice(input.selectionEnd))
    input.focus()
    requestAnimationFrame(() => field.current?.setSelectionRange(index + token.length, index + token.length))
  }
  return <div className="vn-profile-fields">
    <div className="arc-field">
      <label className="arc-field__label" htmlFor={promptId}>{label}</label>
      <ExpandableTextInput className="arc-input" id={promptId} ref={field} rows={7} value={value} onChange={onChange}
        aria-label={label} dialogTitle={label} aria-invalid={Boolean(error)} aria-describedby={promptId + '-hint'} />
      <span className="arc-field__description" id={promptId + '-hint'}>{turn
        ? 'The app adds the response format, scene context and history automatically.'
        : 'The app adds the shot direction if omitted. Put optional details on separate lines to hide missing values.'}</span>
    </div>
    {error && <span role="alert" className="arc-field__error">{error}</span>}
    <div className="vn-template-tokens" role="group" aria-label="Insert a variable">
      {(turn ? turnVariables : imageVariables).map(token =>
        <Button size="small" key={token} onClick={() => insert(token)}>{token}</Button>)}
    </div>
    <Button size="small" variant="ghost" disabled={value === original} onClick={() => onChange(original)}>Restore original template</Button>
  </div>
}
