import { useEffect, useRef, useState } from 'react'
import { Eye } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'
import { chooseStyle } from '../images/art-direction'
import { hasDraftWork } from '../images/scene-composer'
import { selectedMediaPrompt } from '../images/media-prompt'
import { imageProviderNames } from '../images/image-settings'
import { useImageSettings } from '../images/image-hooks'
import { codexSource, type CodexStill } from '../images/codex-media'
import { changeInputs, compatibleModels, type StandaloneDraft } from '../images/media-composer'
import { outputKind, type GenerationSource } from '../images/image-generation-types'
import type { Preset } from '../images/generation-presets'
import type { ArtDirection, SceneTarget } from '../images/media-catalog'
import { characterPrompt, configurations, configurationName, fields, proposeReferences, role, traits,
  type Guidance, type Look, type Trait } from './character'
import type { StudioRecord } from './studio-service'
import { Inspector, Portrait } from './Artwork'

export type StudioAction = { preset?: Preset; target?: SceneTarget }
type Props = {
  record: StudioRecord; look?: Look; art: CodexStill[]; action: StudioAction
  draft: StandaloneDraft; direction?: ArtDirection
  close: () => void; apply: (next: StandaloneDraft, park: boolean) => void
}

export function Prepare({ record, look, art, action, draft, direction, close, apply }: Props) {
  const { entry, wardrobe, bookId } = record
  const { preset, target } = action
  const settings = useImageSettings(bookId)
  const kind = preset?.kind ?? outputKind(draft)
  const video = kind === 'video'
  const task = video ? 'animate' : preset?.id ?? draft.preset?.definition.id ?? 'scene'
  const textModels = compatibleModels(settings, 'text-to-image')
  const activeModel = settings.favorites.find(item => item.alias === draft.alias)
  const defaultText = textModels.find(item => item.alias === settings.defaultAliases?.['text-to-image']) ?? textModels[0]
  const models = compatibleModels(settings, video ? 'image-to-video' : 'image-to-image')
  const favorites = preset?.reference === 'required' ? models : textModels
  const [shortcutModel, chooseShortcut] = useState<string>()
  const selected = !preset ? activeModel : video ? undefined : shortcutModel
    ? favorites.find(item => item.alias === shortcutModel)
    : favorites.find(item => item.alias === draft.alias)
      ?? favorites.find(item => item.alias === defaultText?.alias) ?? favorites[0]
  const native = !video && selected?.provider === 'novelai'
  const needsBase = native && (preset ?? draft.preset?.definition)?.reference === 'required'
  const currentBase = activeModel?.provider === 'novelai' && draft.task === 'image-to-image' && draft.sources?.length === 1
    ? draft.sources[0] : undefined
  const changedModel = draft.alias && (draft.alias !== defaultText?.alias || draft.size !== defaultText.defaultSize)
  const park = !!preset && (!!changedModel || hasDraftWork(draft))
  const [confirming, confirmDraft] = useState<StandaloneDraft>()
  const [edit, setEdit] = useState<{ positive: string; sourceText: string }>()
  const styleIds = preset ? [] : direction?.stills ?? []
  const old = !preset && draft.cast?.find(item => item.entryId === entry.id)
  const [guidance, guide] = useState<Guidance>(old ? old.guidance
    : task === 'expression' ? { ...configurations['Preserve identity'], expression: 'change', style: 'preserve' }
    : configurations[task === 'outfit' ? 'Change outfit' : task === 'turnaround' ? 'Identity and outfit' : 'Preserve identity'])
  const [omit, exclude] = useState<Trait[]>(old && old.omit || [])
  const [picked, pick] = useState<string[]>()
  const [inspect, view] = useState<CodexStill>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const active = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  const kept = preset ? [] : (draft.sources ?? []).filter(source => !old || !old.linked?.includes(source.id))
  const attached = new Set(kept.map(source => source.id))
  const available = art.filter(item => !attached.has(item.id) && (video || !styleIds.includes(item.id)))
  const proposed = proposeReferences(available, wardrobe, look, task, guidance)
  const max = selected ? models.find(item => item.alias === selected.alias)?.maxSourceImages ?? 0
    : Math.max(0, ...models.map(item => item.maxSourceImages ?? 0))
  const room = Math.max(0, max - new Set([...attached, ...(video ? [] : styleIds)]).size)
  const previous = old && old.lookId === (look?.id ?? '') && draft.sources?.flatMap(source =>
    old.linked?.includes(source.id) && available.some(item => item.id === source.id) ? [source.id] : [])
  const chosen = native ? [] : picked ?? (previous || [])
  const member = { entryId: entry.id, lookId: look?.id ?? '', guidance, omit, linked: native && old ? old.linked : chosen }
  const sourceText = characterPrompt(entry, member, look, [])
  const stale = native && edit && edit.sourceText !== sourceText
  const values = { ...entry.visualIdentity, ...look?.changes }
  const problem = settings.error || (shortcutModel && !selected ? 'Choose an available favorite.'
    : native && edit && !edit.positive.trim() ? 'Enter a character description or use Studio text.'
    : stale ? 'Review your edit after changing the character details.'
    : chosen.length > room ? 'Remove a picture or choose a model with more capacity in Create.' : '')
  async function prepare(keepBase = false) {
    if (busy || problem || settings.loading) return
    if (park && confirming !== draft) return confirmDraft(draft)
    confirmDraft(undefined)
    if (!native && old && old.linked?.some(id => !chosen.includes(id)) &&
      !window.confirm('Replace this character’s previous references with the selected set? Other inputs will stay.')) return
    setBusy(true); fail('')
    try {
      const prepared: GenerationSource[] = []
      for (const id of chosen) {
        const item = available.find(row => row.id === id)
        if (!item) throw new Error('Review the selected references again.')
        const current = old && draft.sources?.find(source => source.id === id && source.codex?.updatedAt === item.updatedAt)
        prepared.push(current || await codexSource(item))
      }
      if (!active.current) return
      // Refill only this character’s positions. Manual inputs retain their relative order.
      const sources = native && !preset ? [...draft.sources ?? []] : old ? (draft.sources ?? []).flatMap(source =>
        old.linked?.includes(source.id) ? prepared.splice(0, 1) : [source]) : [...kept]
      if (keepBase && currentBase) sources.push(currentBase)
      sources.push(...prepared)
      const subject = entry.title.slice(0, 500)
      const base: StandaloneDraft = preset ? {
        prompt: '', alias: selected?.alias ?? '', size: selected?.defaultSize ?? '1024x1024',
        studioSubject: subject, preset: { definition: preset, subject },
        ...(keepBase && { novelaiVariation: draft.novelaiVariation }),
        ...(edit && { novelaiCharacters: { custom: false, cards: [
          { id: 'studio:' + entry.id, entryId: entry.id, negative: '', ...edit },
        ] } }),
        sceneTarget: target, sceneContext: target ? {} : undefined, recent: [preset.id, ...(draft.recent ?? []).filter(id => id !== preset.id)].slice(0,6),
      } : draft
      const cast = old ? draft.cast!.map(row => row === old ? member : row) : [...(base.cast ?? []), member]
      const sceneContext = base.sceneContext && { ...base.sceneContext, included: base.sceneContext.included?.filter(row => row.id !== entry.id) }
      const next = { ...base, cast, sceneContext }
      const ready = preset && direction && (direction.stills.length || direction.missing) ? chooseStyle(next, direction, 'text') : next
      apply(native ? { ...ready, task: sources.length || needsBase ? 'image-to-image' : 'text-to-image', sources }
        : changeInputs(ready, settings, kind, sources), park)
    } catch (e) { fail(e instanceof Error ? e.message : 'Could not prepare images. Try again.') }
    finally { if (active.current) setBusy(false) }
  }
  return <IllustrationModal title={preset?.name ?? 'Character controls'} onClose={() => !busy && close()}
    footer={<><Button disabled={busy} onClick={close}>Back</Button>
      <Button variant="primary" loading={busy} disabled={!!problem || settings.loading} onClick={() => void prepare()}>{preset ? 'Open in Create' : 'Apply to draft'}</Button></>}>
    <fieldset className="studio media-sheet-body" disabled={busy}>
      <strong>{entry.title} · {look?.name ?? 'Base identity'}</strong>
      {preset && !video && (!!favorites.length || shortcutModel) &&
        <Select label="Image model" value={selected?.alias ?? ''} onChange={e => chooseShortcut(e.target.value)}>
          {!selected && <option value="" disabled>Choose a favorite</option>}
          {favorites.map(item => <option key={item.alias} value={item.alias}>{item.alias} · {imageProviderNames[item.provider]}</option>)}
        </Select>}
      <Select label="Consistency" value={configurationName(guidance)} onChange={e => guide(configurations[e.target.value])}>
        {Object.keys(configurations).map(key => <option key={key}>{key}</option>)}
        <option disabled>Custom</option>
      </Select>
      <small>Guidance for this request only. Results vary by model.</small>
      <details><summary>Fine-tune consistency</summary>
        {fields.filter(key => !['appearance','notes'].includes(key)).map(key => <Select key={key} label={traits[key]}
          value={guidance[key] ?? ''} onChange={e => guide({ ...guidance, [key]: e.target.value || undefined })}>
          <option value="">Flexible</option><option value="preserve">Preserve</option><option value="change">Change</option>
        </Select>)}
      </details>
      <details><summary>Included visual details</summary>
        {look?.description && <p>{look.description}</p>}
        {fields.some(key => values[key] && guidance[key] === 'change') && <small>Details marked Change are left out of the description.</small>}
        {fields.filter(key => values[key] && guidance[key] !== 'change').map(key => <Checkbox key={key} label={traits[key] + ' · ' + values[key]} checked={!omit.includes(key)}
          onChange={() => exclude(omit.includes(key) ? omit.filter(value => key !== value) : [...omit, key])} />)}
        {!Object.values(values).some(Boolean) && <small>No physical traits defined.</small>}
      </details>
      {native ? <>
        {preset ? <>
          <label>Character description
            <textarea rows={5} value={edit?.positive ?? sourceText} maxLength={32000}
              onChange={event => setEdit({ positive: event.target.value, sourceText })} />
          </label>
          {edit && <div className="studio-actions">
            {stale && <Button onClick={() => setEdit({ ...edit, sourceText })}>Keep my edit</Button>}
            <Button onClick={() => setEdit(undefined)}>Use Studio text</Button>
          </div>}
        </> : <strong>Editable character text</strong>}
        <small>Edit this text again in Character prompts. No artwork is added automatically.</small>
        {(!currentBase || preset) && <strong>{needsBase ? 'Choose one base image in Create' : 'No base image required'}</strong>}
        <small>Select the picture to vary from Codex, Gallery or Upload. Paid Character Reference guides appearance and can’t be combined with a base.</small>
        {!preset && !!draft.sources?.length && <small>Keeping {currentBase?.name || 'the current draft pictures'}. Replace or remove in Create.</small>}
        {!!styleIds.length && <small role="alert">Choose Book style text only or skip the style in Create.</small>}
      </> : <>
      <strong>{video ? 'Starting frame' : 'Character references'} · {chosen.length} / {room}</strong>
      {video && !!styleIds.length && <small>Only the starting frame is sent. Book style text still applies.</small>}
      {!room && <small>There’s no room for more pictures. Change the model, remove other inputs or skip style stills in Create.</small>}
      {room > 0 && proposed.length > room && <small>{proposed.length} suggestions for {room} free slots. Choose which to use or change models in Create.</small>}
      {room > 0 && !!proposed.length && <Button onClick={() => pick(proposed.slice(0,room).map(item => item.id))}>Use suggested pictures</Button>}
      {look?.references.some(id => !art.some(item => item.id === id)) && <small role="alert">Some Look references are missing. Review the remaining choices.</small>}
      {kept.length > 0 && <small>Keeping {kept.length} other draft inputs in their current order.</small>}
      {available.map(item => {
        const index = chosen.indexOf(item.id)
        return <div key={item.id} className="studio-choice">
          <Button className="studio-ref" aria-pressed={index >= 0} disabled={index < 0 && !room}
            onClick={() => pick(index >= 0 ? chosen.filter(id => id !== item.id) : room === 1 ? [item.id] : [...chosen, item.id])}>
            <Portrait blob={item.thumbnail} title="" />
            <span>{index >= 0 ? index + 1 + ' · ' : ''}{item.name.split(' · ').slice(1).join(' · ')}
              <small>{role(item.slot)}{look?.references.includes(item.id) ? ' · Look' : proposed.includes(item) ? ' · Suggested' : ''}</small>
            </span>
          </Button>
          <IconButton aria-label={'Inspect ' + item.name} onClick={() => view(item)}><Eye /></IconButton>
        </div>
      })}
      {!available.length && <small>Add pictures from Codex or Gallery in Create.</small>}
      </>}
      {draft.sceneContext?.included?.some(row => row.id === entry.id) && !preset && <small>Visual details replace this character’s selected Codex description.</small>}
      {(problem || error) && <p role="alert">{problem || error}</p>}
      <small>{native ? 'Review the prompt and cost in Create before generating.' : 'Review the final prompt and image order in Create. Only Generate sends them.'}</small>
    </fieldset>
    {confirming === draft && <IllustrationModal title="Start a new draft?" onClose={() => confirmDraft(undefined)}
      footer={<Button onClick={() => confirmDraft(undefined)}>Cancel</Button>}>
      <div className="studio media-sheet-body">
        <strong>{draft.preset?.definition.name ?? 'Current draft'}{draft.alias && ' · ' + draft.alias}</strong>
        {selectedMediaPrompt(draft) && <p>{selectedMediaPrompt(draft).slice(0, 160)}</p>}
        {currentBase && <strong>Base image · {currentBase.name || 'Current picture'}</strong>}
        <p>Move the full draft, including its pictures and prompt history, to Other drafts? You can resume it there.</p>
        {currentBase && needsBase ? <>
          <small>Keep the same base, strength and noise for {preset?.name}, or choose a new picture in Create.</small>
          <Button variant="primary" disabled={!!problem} onClick={() => void prepare(true)}>Keep base and open</Button>
          <Button disabled={!!problem} onClick={() => void prepare()}>Choose a new base in Create</Button>
        </> : <Button variant="primary" disabled={!!problem} onClick={() => void prepare()}>Move draft and open</Button>}
      </div>
    </IllustrationModal>}
    {inspect && <Inspector item={inspect} close={() => view(undefined)} />}
  </IllustrationModal>
}
