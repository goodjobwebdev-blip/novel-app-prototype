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
import { templateError, type VisualNovelModels, type VisualNovelPromptKind } from './visual-novel-profile-schema'
import type { SettingsProfileLibrary } from './settings-profiles'
import './visual-novel-profiles.css'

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
    <Select label="Illustration model" value={value.imageAlias} description="Choose a favorite alias available in each linked Book’s Images profile."
      onChange={event => onChange({ ...value, imageAlias: event.target.value })}>
      <option value="">Use the Book’s default image model</option>
      {aliases.map(alias => <option key={alias} value={alias}>{alias}</option>)}
    </Select>
    <Select label="Illustration frequency" value={value.illustrationFrequency} onChange={event => onChange({ ...value, illustrationFrequency: event.target.value as VisualNovelModels['illustrationFrequency'] })}>
      <option value="all">All requested shots</option><option value="first">First shot per turn</option>
    </Select>
    <Checkbox label="Illustrate new turns automatically" checked={value.automaticIllustrations}
      description="Applies to all linked Books. A new turn may request multiple images. Each can cost credits."
      onChange={event => onChange({ ...value, automaticIllustrations: event.target.checked })} />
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
