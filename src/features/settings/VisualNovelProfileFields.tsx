import { useRef } from 'react'
import { getCachedModelCatalog } from '../../shared/ai/model-catalog'
import type { AiSettings } from '../../shared/ai/ai-settings'
import { FAKE_PROVIDER_MODEL } from '../../shared/ai/fake-provider'
import SearchableSelect from '../../shared/ui/SearchableSelect'
import Select from '../../shared/ui/Select'
import Input from '../../shared/ui/Input'
import Checkbox from '../../shared/ui/Checkbox'
import Button from '../../shared/ui/Button'
import { defaultTurnPrompt, defaultImagePrompt, imageVariables, turnVariables } from '../visual-novel/live/templates'
import { illustrationModel, illustrationSizes, referenceCapacity, referenceLimit } from '../visual-novel/media/illustrationSizes'
import { templateError, type VisualNovelModels, type VisualNovelPromptKind } from './visual-novel-profile-schema'
import type { SettingsProfileLibrary } from './settings-profiles'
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
      sizes.add(`${size.width} × ${size.height}`)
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
  function selectText(textModel: string) {
    const textModelContextLength = models.find(model => model.id === textModel)?.context_length
    onChange({ ...value, textModel, textModelContextLength })
  }
  return <section className="settings-card vn-profile-fields">
    <h2>Visual Novel</h2>
    <SearchableSelect label="Turn model" value={value.textModel} onChange={selectText}
      description="Uses the active text connection. Refresh the catalog under Text models."
      options={[
        { value: '', title: 'Use the Book’s Main model' },
        ...(value.textModel && !models.some(model => model.id === value.textModel) ? [{ value: value.textModel, title: value.textModel }] : []),
        ...models.map(model => ({ value: model.id, title: model.name || model.id, subtitle: model.name !== model.id ? model.id : undefined })),
      ]} />
    <Input label="Exact model ID" placeholder="Use the Book’s Main model" value={value.textModel} onChange={event => selectText(event.target.value)} />
    <Select label="Turn length" value={value.turnLength} onChange={event => onChange({ ...value, turnLength: event.target.value as VisualNovelModels['turnLength'] })}>
      <option value="short">Short</option><option value="standard">Standard</option><option value="long">Long</option>
    </Select>
    <Checkbox label="AI-suggested responses" checked={value.aiSuggestedResponses ?? false}
      description="Show Suggest replies in Live AI. Each request uses the turn model and may cost credits. You can edit before sending."
      onChange={event => onChange({ ...value, aiSuggestedResponses: event.target.checked })} />
    <Select label="Illustration model" value={value.imageAlias} description="Choose a favorite alias available in each linked Book’s Images profile."
      onChange={event => onChange({ ...value, imageAlias: event.target.value })}>
      <option value="">Use the Book’s default image model</option>
      {aliases.map(alias => <option key={alias} value={alias}>{alias}</option>)}
    </Select>
    <IllustrationRatioField library={library} value={value} onChange={onChange} />
    <Select label="Illustration frequency" value={value.illustrationFrequency} onChange={event => onChange({ ...value, illustrationFrequency: event.target.value as VisualNovelModels['illustrationFrequency'] })}>
      <option value="all">All requested shots</option><option value="first">First shot per turn</option>
    </Select>
    <Checkbox label="Illustrate new turns automatically" checked={value.automaticIllustrations}
      description="Applies to all linked Books. A new turn may request multiple images. Each can cost credits."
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
  const turn = kind === 'vnPrompt'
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
    <label className="arc-field">
      <span className="arc-field__label">{turn ? 'Turn system prompt' : 'Image prompt template'}</span>
      <textarea className="arc-input" ref={field} rows={7} value={value} aria-invalid={Boolean(error)} onChange={event => onChange(event.target.value)} />
      <span className="arc-field__description">{turn
        ? 'The app adds the response format, scene context and history automatically.'
        : 'The app adds the shot direction if omitted. Put optional details on separate lines to hide missing values.'}</span>
    </label>
    {error && <span role="alert" className="arc-field__error">{error}</span>}
    <div className="vn-template-tokens" role="group" aria-label="Insert a variable">
      {(turn ? turnVariables : imageVariables).map(token =>
        <Button size="small" key={token} onClick={() => insert(token)}>{token}</Button>)}
    </div>
    <Button size="small" variant="ghost" disabled={value === original} onClick={() => onChange(original)}>Restore original template</Button>
  </div>
}
