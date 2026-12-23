import { useId, useRef } from 'react'
import { THINKING_EFFORT_OPTIONS, type ThinkingEffort } from '../../shared/ai/thinking-effort'
import { contextLimitInputError } from '../../shared/context/context-limit'
import { getCachedModelCatalog, type ProviderModel } from '../../shared/ai/model-catalog'
import type { AiSettings } from '../../shared/ai/ai-settings'
import { FAKE_PROVIDER_MODEL } from '../../shared/ai/fake-provider'
import SearchableSelect from '../../shared/ui/SearchableSelect'
import Select from '../../shared/ui/Select'
import Input from '../../shared/ui/Input'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import Checkbox from '../../shared/ui/Checkbox'
import Button from '../../shared/ui/Button'
import { defaultTurnPrompt, defaultImagePrompt, imageVariables, turnVariables } from '../visual-novel/live/templates'
import { illustrationModel, illustrationSizes, referenceCapacity, referenceLimit } from '../visual-novel/media/illustrationSizes'
import { templateError, type NovelTextOptions, type VisualNovelModels, type VisualNovelPromptKind } from './visual-novel-profile-schema'
import type { SettingsProfileLibrary } from './settings-profiles'
import { IllustrationTimingFields } from './IllustrationTimingFields'
import { IllustrationReferenceFields } from './IllustrationReferenceFields'
import './visual-novel-profiles.css'

function IllustrationRatioField({ library, value, onChange }: {
  library: SettingsProfileLibrary
  value: VisualNovelModels
  onChange: (value: VisualNovelModels) => void
}) {
  // The same Visual Novel profile can serve Books with different Images profiles.
  // Offer their enabled ratios, then validate against the actual Book in play.
  const choices = new Map<string, Set<string>>()
  for (const profile of library.profiles) {
    if (profile.kind !== 'image' || !profile.media) continue
    const model = illustrationModel(profile.media, value.imageAlias)
    if (!model) continue
    for (const [ratio, size] of illustrationSizes(model)) {
      const sizes = choices.get(ratio) ?? new Set<string>()
      if (!size.kind) sizes.add(`${size.width} × ${size.height}`)
      choices.set(ratio, sizes)
    }
  }
  const selected = value.illustrationRatio
  const unavailable = selected && !choices.has(selected)
  return <Select label="Illustration aspect ratio" value={selected ?? ''} disabled={!choices.size && !selected}
    description={unavailable ? 'No matching size is enabled. Choose another ratio or enable a size in Images to resume illustrations.'
      : !choices.size ? 'Set up an image model and enable sizes in Images to choose a ratio.'
      : 'Portrait suits phones. Each Book uses an enabled size from its Images profile. If none matches, illustrations pause.'}
    onChange={event => onChange({ ...value, illustrationRatio: event.target.value || undefined })}>
    <option value="">Model default</option>
    {unavailable && <option value={selected}>{selected} · Unavailable</option>}
    {Array.from(choices, ([ratio, sizes]) => {
      const [width, height] = ratio.split(':').map(Number)
      const shape = width < height ? 'Portrait' : width > height ? 'Landscape' : 'Square'
      return <option key={ratio} value={ratio}>{shape} · {ratio}{sizes.size === 1 && ' · ' + [...sizes][0]}</option>
    })}
  </Select>
}

function TextOptions({ role, models, value, onChange }: {
  role: 'Turn' | 'Summary' | 'Suggested reply'
  models: ProviderModel[]
  value: NovelTextOptions
  onChange: (patch: NovelTextOptions) => void
}) {
  const turn = role === 'Turn'
  const inherit = turn ? 'Use the Book’s Main model' : 'Use the turn model'
  const modelId = value.textModel ?? ''
  function selectModel(textModel: string) {
    const textModelContextLength = models.find(model => model.id === textModel.trim())?.context_length
    onChange({ textModel, textModelContextLength })
  }
  return <>
    <SearchableSelect label={role + ' model'} value={modelId} onChange={selectModel}
      description={turn ? 'Uses the active text connection. Refresh the catalog under Text models.' : undefined}
      options={[
        { value: '', title: inherit },
        ...(modelId && !models.some(model => model.id === modelId) ? [{ value: modelId, title: modelId }] : []),
        ...models.map(model => ({ value: model.id, title: model.name || model.id, subtitle: model.name !== model.id ? model.id : undefined })),
      ]} />
    <Input label={turn ? 'Exact model ID' : role + ' model ID'} placeholder={inherit} value={modelId} onChange={event => selectModel(event.target.value)} />
    <Select label={turn ? 'Thinking effort' : role + ' thinking effort'} value={value.thinkingEffort ?? ''}
      description={turn ? 'Lower effort can make turns faster. Inherit follows Main even with a different model. Provider default leaves the level up to the model.' : undefined}
      onChange={event => onChange({ thinkingEffort: (event.target.value || undefined) as ThinkingEffort | undefined })}>
      <option value="">{turn ? 'Inherit from Main' : 'Inherit from turn'}</option>
      {THINKING_EFFORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  </>
}

export function NovelModelFields({ library, connection, value, onChange }: {
  library: SettingsProfileLibrary
  connection: AiSettings
  value: VisualNovelModels
  onChange: (value: VisualNovelModels) => void
}) {
  const models = connection.provider === 'fake' ? [FAKE_PROVIDER_MODEL] : getCachedModelCatalog(connection)?.models ?? []
  const aliases = [...new Set(library.profiles.filter(profile => profile.kind === 'image')
    .flatMap(profile => profile.media?.favorites.map(model => model.alias) ?? []))]
  if (value.imageAlias && !aliases.includes(value.imageAlias)) aliases.push(value.imageAlias)
  const limits = new Set(library.profiles.flatMap(profile => {
    const model = profile.kind === 'image' && profile.media && illustrationModel(profile.media, value.imageAlias)
    return model ? [referenceLimit(model)] : []
  }))
  return <section className="settings-card vn-profile-fields">
    <h2>Visual Novel</h2>
    <TextOptions role="Turn" models={models} value={value} onChange={patch => onChange({ ...value, ...patch })} />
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
    <Select label="Illustration model" value={value.imageAlias} description="Choose a favorite alias available in each linked Book’s Images profile."
      onChange={event => onChange({ ...value, imageAlias: event.target.value })}>
      <option value="">Use the Book’s default image model</option>
      {aliases.map(alias => <option key={alias} value={alias}>{alias}</option>)}
    </Select>
    <IllustrationRatioField library={library} value={value} onChange={onChange} />
    <IllustrationTimingFields value={value} onChange={timing => onChange({ ...value, ...timing })} />
    <Checkbox label="Illustrate new turns automatically" checked={value.automaticIllustrations}
      description="Applies to all linked Books. Every new scene opens with an image request. Each image may cost credits."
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
