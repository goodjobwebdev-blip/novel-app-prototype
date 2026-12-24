import { useEffect, useRef, useState } from 'react'
import Button from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Checkbox from '../../shared/ui/Checkbox'
import Select from '../../shared/ui/Select'
import IllustrationModal from '../images/IllustrationModal'
import { suggestIdentity } from '../images/media-prompt'
import { codexProfileText, resolveCodexState } from '../codex/codex-timeline'
import { readTimelineWorld } from '../codex/codex-timeline-service'
import type { CodexStill } from '../images/codex-media'
import { fields, traits, type Identity, type Look, type Trait, type Position } from './character'
import { updateStudio, type StudioRecord } from './studio-service'
import { Portrait } from './Artwork'

export function newLook(source?: Look): Look {
  return { changes: {}, references: [], ...source, id: 'look-' + crypto.randomUUID(),
    name: source ? (source.name + ' copy').slice(0, 80) : '', anchor: undefined, artwork: source?.preview && source.artwork?.includes(source.preview) ? [source.preview] : undefined }
}

function TraitFields({ values, change, base }: { values: Identity; change: (next: Identity) => void; base?: Identity }) {
  const update = (key: Trait, value?: string) => {
    const next = { ...values }
    if (value === undefined) delete next[key]
    else next[key] = value
    change(next)
  }
  const input = (key: Trait) => {
    const custom = values[key] !== undefined
    const placeholder = base && !custom && base[key] ? 'Inherits · ' + base[key] : 'Optional'
    return <div key={key} className="studio-trait">
      <label>{traits[key]}
        <textarea rows={key === 'appearance' ? 3 : 1} maxLength={2000}
          value={values[key] ?? ''} placeholder={base && values[key] === '' ? 'Omitted for this Look' : placeholder}
          onChange={event => update(key, event.target.value)} />
      </label>
      {base && (custom || base[key]) && <Button variant="ghost" size="small"
        onClick={() => update(key, custom ? undefined : '')}>{custom ? 'Restore inheritance' : 'Omit for this Look'}</Button>}
    </div>
  }
  const primary: Trait[] = base ? ['clothes','style','accessories','condition'] : ['appearance']
  return <>{primary.map(input)}
    <details><summary>{base ? 'Override other traits' : 'Physical details'} · optional</summary>
      {fields.filter(key => !primary.includes(key)).map(input)}
    </details>
  </>
}

type Props = { record: StudioRecord; close: () => void }

export function IdentityEditor({ record, close, sceneId }: Props & { sceneId?: string }) {
  const [before] = useState(record)
  const { bookId, entry } = before
  const [values, change] = useState<Identity>(entry.visualIdentity ?? {})
  const [source, edit] = useState<string>()
  const [proposal, suggest] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const cancel = () => {
    if (!busy && (JSON.stringify(values) === JSON.stringify(entry.visualIdentity ?? {}) && !proposal || window.confirm('Discard unsaved identity changes?'))) close()
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true); fail('')
    try { await action() }
    catch (e) { fail(e instanceof Error ? e.message : 'Could not update identity.') }
    finally { setBusy(false) }
  }
  async function save() {
    if (entry.worldId && !window.confirm('Save these visual details to the World for all linked Books?')) return
    await updateStudio(before, { identity: values })
    close()
  }
  async function review() {
    const text = sceneId ? resolveCodexState(entry, { bookId, sceneId }, await readTimelineWorld(bookId, entry)).content : codexProfileText(entry)
    edit(text.slice(0, 4000))
  }
  async function request() {
    if (!source?.trim()) return
    controller.current = new AbortController()
    const text = await suggestIdentity(source, bookId, controller.current.signal)
    if (text.length > 2000) throw new Error('Try a shorter excerpt.')
    suggest(text)
  }
  return <IllustrationModal title="Visual identity" onClose={cancel} footer={<>
    <Button disabled={busy} onClick={cancel}>Cancel</Button>
    <Button variant="primary" loading={busy} onClick={() => void run(save)}>Save identity</Button>
  </>}>
    <fieldset disabled={busy} className="studio media-sheet-body">
      <small>{entry.title} · {entry.worldId ? 'Shared with every Book in this World' : 'This Book'}</small>
      <TraitFields values={values} change={change} />
      {source === undefined ? <Button onClick={() => void run(review)}>Suggest from Codex…</Button> : <>
        <label>{sceneId ? 'Codex text at this scene' : 'Base Codex text'}
          <textarea rows={4} value={source} maxLength={4000} onChange={e => edit(e.target.value)} />
        </label>
        <small>Only the excerpt above goes to your Support model. Remove private details first. Charges may apply.</small>
        <Button disabled={!source.trim()} onClick={() => void run(request)}>Send excerpt for suggestion</Button>
        {proposal && <>
          <label>AI suggestion · check for inferred details<textarea rows={4} value={proposal} onChange={e => suggest(e.target.value)} maxLength={2000} /></label>
          <Button onClick={() => { change({ ...values, appearance: proposal }); suggest(''); edit(undefined) }}>
            {values.appearance ? 'Replace appearance in editor' : 'Use in editor'}
          </Button>
        </>}
      </>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </IllustrationModal>
}

export function LookEditor({ record, scenes, art, initial, close, done }: Props & {
  scenes: Position[]; art: CodexStill[]; initial: Look; done: (id: string) => void
}) {
  const [before] = useState(record)
  const { wardrobe, entry } = before
  const [look, set] = useState(initial)
  const [preferred, prefer] = useState(wardrobe.preferred === look.id)
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const existing = wardrobe.looks.some(item => item.id === look.id)
  const patch = (change: Partial<Look>) => set({ ...look, ...change })
  const { anchor } = look
  const scene = scenes.find(item => item.id === anchor?.sceneId)
  const cancel = () => {
    if (!busy && (look === initial && preferred === (wardrobe.preferred === look.id) || window.confirm('Discard unsaved Look changes?'))) close()
  }
  async function save(remove = false) {
    if (busy || (remove && !window.confirm('Delete this Look? Artwork and reference images will stay.'))) return
    saving(true); fail('')
    try {
      const looks = wardrobe.looks.filter(item => item.id !== look.id)
      if (!remove) looks.splice(existing ? wardrobe.looks.findIndex(item => item.id === look.id) : looks.length, 0, look)
      await updateStudio(before, { wardrobe: { ...wardrobe, looks,
        preferred: !remove && preferred && !anchor ? look.id : wardrobe.preferred === look.id ? undefined : wardrobe.preferred } })
      done(remove ? '' : look.id)
    } catch (e) { fail(e instanceof Error ? e.message : 'Could not save this Look.') }
    finally { saving(false) }
  }
  const ids = new Set(art.map(item => item.id))
  const missing = look.references.filter(id => !ids.has(id))
  const unavailable = look.preview && !ids.has(look.preview) && !look.artwork?.includes(look.preview)
  return <IllustrationModal title={existing ? 'Edit Look' : 'New Look'} onClose={cancel} footer={<>
    <Button disabled={busy} onClick={cancel}>Cancel</Button>
    <Button variant="primary" loading={busy} disabled={!look.name.trim()} onClick={() => void save()}>Save Look</Button>
  </>}>
    <fieldset className="studio media-sheet-body" disabled={busy}>
      <small>{entry.title} · Only this Book. Untouched fields inherit. Clear a value to omit it.</small>
      <Input label="Look name" value={look.name} maxLength={80} onChange={e => patch({ name: e.target.value })} />
      <label>Visual description<textarea rows={2} placeholder="What changes for this Look?" value={look.description ?? ''}
        maxLength={1000} onChange={e => patch({ description: e.target.value })} /></label>
      <Select label="Timeline" value={anchor?.scope ?? ''} onChange={e => {
        const scope = e.target.value as 'scene' | 'from' | 'draft'
        const first = scene ?? scenes[0]
        patch({ anchor: scope && first ? { scope, sceneId: first.id, draftId: scope === 'draft' ? first.drafts[0].id : undefined } : undefined })
      }}>
        <option value="">Unscheduled</option>
        <option disabled={!scenes.length} value="from">From a scene onward</option>
        <option disabled={!scenes.length} value="scene">One scene only</option>
        <option disabled={!scenes.length} value="draft">One draft only</option>
      </Select>
      {anchor ? <>
        <Select label="Story position" value={anchor.sceneId} onChange={e => {
          const next = scenes.find(row => row.id === e.target.value)!
          patch({ anchor: { ...anchor, sceneId: next.id, draftId: anchor.scope === 'draft' ? next.drafts[0].id : undefined } })
        }}>
          {!scene && <option disabled value={anchor.sceneId}>Missing scene · choose again</option>}
          {scenes.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </Select>
        {anchor.scope === 'draft' && scene && <Select label="Manuscript draft" value={anchor.draftId}
          onChange={e => patch({ anchor: { ...anchor, draftId: e.target.value } })}>
          {!scene.drafts.some(d => d.id === anchor.draftId) && <option disabled value={anchor.draftId}>Missing draft</option>}
          {scene.drafts.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>}
      </> : <Checkbox label="Default Look for this Book" checked={preferred} onChange={() => prefer(!preferred)} />}
      <Select label="Look preview" value={look.preview ?? ''} onChange={e => patch({ preview: e.target.value || undefined })}>
        <option value="">Use character portrait</option>
        {unavailable && <option disabled value={look.preview}>Missing preview</option>}
        {art.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        {look.artwork?.map((id,i) => <option key={id} value={id}>Gallery still {i+1}</option>)}
      </Select>
      {!!art.length && <div className="studio-strip" aria-label="Look references">{art.map(item => {
        const selected = look.references.includes(item.id)
        return <Button className="studio-tile" key={item.id} aria-pressed={selected} onClick={() =>
          patch({ references: selected ? look.references.filter(id => id !== item.id) : [...look.references, item.id] })}>
          <span className="studio-art"><Portrait blob={item.thumbnail} title="" /></span>{item.name.split(' · ').slice(1).join(' · ')}
        </Button>
      })}</div>}
      <small>{look.references.length} {look.references.length === 1 ? 'reference' : 'references'} selected · Preview is independent.</small>
      {!!missing.length && <Button onClick={() => patch({ references: look.references.filter(id => ids.has(id)) })}>Remove {missing.length} missing links</Button>}
      {!!look.artwork?.length && <Button onClick={() => patch({ artwork: [], preview: look.artwork?.includes(look.preview ?? '') ? undefined : look.preview })}>Unlink saved Gallery stills</Button>}
      <TraitFields values={look.changes} change={changes => patch({ changes })} base={entry.visualIdentity ?? {}} />
      {existing && <Button className="image-danger-action" onClick={() => void save(true)}>Delete Look</Button>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </IllustrationModal>
}
