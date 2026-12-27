import { useEffect, useRef, useState } from 'react'
import { Eye } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Checkbox from '../../shared/ui/Checkbox'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'
import { useImageSettings } from '../images/image-hooks'
import { codexSource, type CodexStill } from '../images/codex-media'
import { changeInputs, compatibleModels, type StandaloneDraft } from '../images/media-composer'
import { outputKind, type GenerationSource } from '../images/image-generation-types'
import type { Preset } from '../images/generation-presets'
import type { SceneTarget } from '../images/media-catalog'
import { configurations, configurationName, fields, proposeReferences, role, traits,
  type Guidance, type Look, type Trait } from './character'
import type { StudioRecord } from './studio-service'
import { Inspector, Portrait } from './Artwork'

export type StudioAction = { preset?: Preset; target?: SceneTarget }
type Props = {
  record: StudioRecord; look?: Look; art: CodexStill[]; action: StudioAction
  draft: StandaloneDraft; styleIds: string[]
  close: () => void; apply: (next: StandaloneDraft, fresh: boolean) => void
}

export function Prepare({ record, look, art, action, draft, styleIds, close, apply }: Props) {
  const { entry, wardrobe, bookId } = record
  const { preset, target } = action
  const settings = useImageSettings(bookId)
  const kind = preset?.kind ?? outputKind(draft)
  const video = kind === 'video'
  const task = video ? 'animate' : preset?.id ?? draft.preset?.definition.id ?? 'scene'
  const textModels = compatibleModels(settings, 'text-to-image')
  const activeModel = settings.favorites.find(item => item.alias === draft.alias)
  const defaultText = textModels.find(item => item.alias === settings.defaultAliases?.['text-to-image']) ?? textModels[0]
  const [shortcutModel, chooseShortcut] = useState<string>()
  const selected = preset && shortcutModel !== undefined ? textModels.find(item => item.alias === shortcutModel)
    : activeModel ?? (!draft.alias || preset ? defaultText : undefined)
  const textOnly = !video && selected?.provider === 'novelai'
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
  const models = compatibleModels(settings, video ? 'image-to-video' : 'image-to-image')
  const max = (!preset && models.find(item => item.alias === draft.alias)?.maxSourceImages) || Math.max(0, ...models.map(item => item.maxSourceImages ?? 0))
  const room = Math.max(0, max - new Set([...attached, ...(video ? [] : styleIds)]).size)
  const previous = old && old.lookId === (look?.id ?? '') && draft.sources?.flatMap(source =>
    old.linked?.includes(source.id) && available.some(item => item.id === source.id) ? [source.id] : [])
  const chosen = textOnly ? [] : picked ?? (previous || proposed.slice(0, room).map(item => item.id))
  const values = { ...entry.visualIdentity, ...look?.changes }
  const problem = chosen.length > room ? 'Remove a picture or choose a model with more capacity in Create.' : ''
  async function prepare() {
    if (busy || problem) return
    if (!textOnly && old && old.linked?.some(id => !chosen.includes(id)) &&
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
      const sources = textOnly ? [...(preset ? [] : draft.sources ?? [])] : old ? (draft.sources ?? []).flatMap(source =>
        old.linked?.includes(source.id) ? prepared.splice(0, 1) : [source]) : [...kept]
      sources.push(...prepared)
      const member = { entryId: entry.id, lookId: look?.id ?? '', guidance, omit, linked: textOnly && old ? old.linked : chosen }
      const base: StandaloneDraft = preset ? {
        prompt: '', alias: textOnly ? selected.alias : '', size: textOnly ? selected.defaultSize : '1024x1024', studioSubject: entry.title.slice(0,500), preset: { definition: preset, subject: entry.title.slice(0,500) },
        sceneTarget: target, sceneContext: target ? {} : undefined, recent: [preset.id, ...(draft.recent ?? []).filter(id => id !== preset.id)].slice(0,6),
      } : draft
      const cast = old ? draft.cast!.map(row => row === old ? member : row) : [...(base.cast ?? []), member]
      const sceneContext = base.sceneContext && { ...base.sceneContext, included: base.sceneContext.included?.filter(row => row.id !== entry.id) }
      const next = { ...base, cast, sceneContext }
      apply(textOnly ? { ...next, alias: selected.alias, task: sources.length ? 'image-to-image' : 'text-to-image', sources }
        : changeInputs(next, settings, kind, sources), !!preset)
    } catch (e) { fail(e instanceof Error ? e.message : 'Could not prepare images. Try again.') }
    finally { if (active.current) setBusy(false) }
  }
  return <IllustrationModal title={preset?.name ?? 'Character controls'} onClose={() => !busy && close()}
    footer={<><Button disabled={busy} onClick={close}>Back</Button>
      <Button variant="primary" loading={busy} disabled={!!problem || settings.loading} onClick={() => void prepare()}>{preset ? 'Open in Create' : 'Apply to draft'}</Button></>}>
    <fieldset className="studio media-sheet-body" disabled={busy}>
      <strong>{entry.title} · {look?.name ?? 'Base identity'}</strong>
      {preset && !video && textModels.some(item => item.provider === 'novelai') &&
        <Select label="Character input" value={textOnly ? selected.alias : ''} onChange={e => chooseShortcut(e.target.value)}>
          <option value="">Studio references</option>
          {textModels.filter(item => item.provider === 'novelai').map(item =>
            <option key={item.alias} value={item.alias}>{item.alias} · text only</option>)}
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
      {textOnly ? <>
        <strong>NovelAI · Text only</strong>
        <small>Use the identity and selected Look as an editable character prompt. Saved artwork stays in Studio.</small>
        {(!preset && !!draft.sources?.length || !!styleIds.length) && <small role="alert">
          Existing pictures stay in the draft or Book style. Remove them or skip the style in Create before generating.
        </small>}
        {preset?.reference === 'required' && <small role="alert">This preset needs an image. Choose another preset for NovelAI.</small>}
      </> : <>
      <strong>{video ? 'Starting frame' : 'Character references'} · {chosen.length} / {room}</strong>
      {video && !!styleIds.length && <small>Only the starting frame is sent. Book style text still applies.</small>}
      {!room && <small>There’s no room for more pictures. Change the model, remove other inputs or skip style stills in Create.</small>}
      {room > 0 && proposed.length > room && <small>{proposed.length} suggestions for {room} free slots. Choose which to use or change models in Create.</small>}
      {previous && <Button onClick={() => pick(proposed.slice(0,room).map(item => item.id))}>Refresh suggestions</Button>}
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
      <small>{textOnly ? 'Review the character prompt in Create. Only Generate submits it.' : 'Review the final prompt and image order in Create. Only Generate sends them.'}</small>
    </fieldset>
    {inspect && <Inspector item={inspect} close={() => view(undefined)} />}
  </IllustrationModal>
}
