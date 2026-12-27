import Button from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import { builtInPresets, maxEnhancementPresets, recommendedPreset, resolveEnhancementPreset } from './enhancement-presets'
import type { EnhancementPreset, ImageSettings } from './image-generation-types'

export default function EnhancementPresetFields({ settings, index, onChange }: {
  settings: ImageSettings; index: number; onChange: (settings: ImageSettings) => void
}) {
  const model = settings.favorites[index]
  const presets = settings.enhancementPresets ?? []
  const selected = resolveEnhancementPreset(model, presets)
  const custom = presets.find(item => item.id === selected.id)
  const linked = settings.favorites.filter(item => item.enhancementPresetId === selected.id)
  const automatic = recommendedPreset(model)

  function select(id?: string, next = presets) {
    const favorites = settings.favorites.map((item, i) => i === index ? { ...item, enhancementPresetId: id } : item)
    onChange({ ...settings, favorites, enhancementPresets: next.length ? next : undefined })
  }
  function duplicate() {
    const names = new Set(presets.map(item => item.name.trim().toLowerCase()))
    const base = selected.name.slice(0, 68).trim() + ' copy'
    let name = base
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} ${i}`
    const copy = { id: crypto.randomUUID(), name, instructions: selected.instructions }
    select(copy.id, [...presets, copy])
  }
  function edit(patch: Partial<Pick<EnhancementPreset, 'name' | 'instructions'>>) {
    onChange({ ...settings, enhancementPresets: presets.map(item => item.id === selected.id ? { ...item, ...patch } : item) })
  }

  return <Disclosure className="enhancement-preset" title="Prompt enhancement"
    description={model.enhancementPresetId ? selected.name : `Automatic · ${selected.name}`}>
    <Select label="Enhancement preset" value={model.enhancementPresetId ?? ''} onChange={e => select(e.target.value || undefined)}
      description="Automatic follows the image model. Only Enhance sends these instructions to your Support model.">
      <option value="">Automatic · {automatic.name}</option>
      {builtInPresets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      {!!presets.length && <optgroup label="This image profile">
        {presets.map(item => <option key={item.id} value={item.id}>{item.name || 'Unnamed preset'}</option>)}
      </optgroup>}
    </Select>
    {custom ? <>
      <p className="image-help">Editing this preset affects {linked.length} {linked.length === 1 ? 'favorite' : 'favorites'} in this shared image profile · {linked.map(item => item.alias).join(', ')}</p>
      <Input label="Preset name" maxLength={80} value={custom.name} onChange={e => edit({ name: e.target.value })} />
      <label className="media-prompt-field">Enhancement instructions
        <ExpandableTextInput aria-label="Enhancement instructions" dialogTitle="Enhancement instructions" maxLength={8000} value={custom.instructions} onChange={instructions => edit({ instructions })} />
      </label>
    </> : <Disclosure title="View instructions" description={builtInPresets.find(item => item.id === selected.id)?.summary}>
      <p className="image-help">{selected.instructions}</p>
    </Disclosure>}
    <div className="enhancement-actions">
      <Button size="small" disabled={presets.length >= maxEnhancementPresets} onClick={duplicate}>Make editable copy</Button>
      {model.enhancementPresetId && <Button size="small" onClick={() => select()}>Reset to automatic</Button>}
      {custom && linked.length === 1 && <Button size="small" variant="danger" onClick={() => {
        if (window.confirm(`Delete “${custom.name}” from this profile and reset this favorite to automatic?`)) select(undefined, presets.filter(item => item.id !== custom.id))
      }}>Delete preset</Button>}
    </div>
  </Disclosure>
}
