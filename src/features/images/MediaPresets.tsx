import { useState } from 'react'
import { Bookmark, Heart, Plus } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import IllustrationModal from './IllustrationModal'
import { useImageQuery } from './image-hooks'
import { visibleEntries } from './codex-media'
import { builtins, categories, reusableSetup, type Preset, type PresetInput } from './generation-presets'
import { changePresets, presetShelf } from './preset-storage'
import type { StandaloneDraft } from './media-composer'
import { outputKind } from './image-generation-types'

type Props = {
  draft: StandaloneDraft
  bookId?: string
  ratio?: string
  apply: (preset?: PresetInput) => void
}

type Row = { item: Preset; owner?: string; favorite: boolean; builtin?: boolean }
const fresh = () => 'custom-' + crypto.randomUUID()

function PresetForm({ initial, previous, bookId, owner, close }: {
  initial: Preset; previous?: Preset; bookId?: string; owner?: string; close: () => void
}) {
  const [item, set] = useState(initial)
  const [scope, setScope] = useState(owner)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const cancel = () => {
    if (!busy && (item === initial || window.confirm('Discard your changes to this preset?'))) close()
  }
  async function save(remove = false) {
    if (busy || (remove && !window.confirm('Delete this preset? Existing drafts and results will keep their settings.'))) return
    setBusy(true)
    try {
      await changePresets(scope, remove && previous ? { remove: previous } : { save: item, previous })
      close()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this preset.'); setBusy(false) }
  }
  return <IllustrationModal title={previous ? 'Edit preset' : 'New preset'} onClose={cancel}
    footer={<><Button disabled={busy} onClick={cancel}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void save()}>Save preset</Button></>}>
    <fieldset className="media-sheet-body preset-fields" disabled={busy}>
      <label>Name<input maxLength={80} value={item.name} onChange={e => set({ ...item, name: e.target.value })} /></label>
      <Select label="Available in" disabled={!!previous} value={scope ?? ''} onChange={e => setScope(e.target.value || undefined)}>
        {bookId && <option value={bookId}>This Book · included in backups</option>}
        <option value="">All Books on this device</option>
      </Select>
      <small>Only these fields are saved. Leave passages, private details and keys out of reusable instructions.</small>
      <label>Instructions<textarea rows={5} maxLength={2400} value={item.instructions} onChange={e => set({ ...item, instructions: e.target.value })} /></label>
      <label>Default lighting (optional)<input maxLength={500} value={item.defaultLighting ?? ''} onChange={e => set({ ...item, defaultLighting: e.target.value })} /></label>
      <label>{item.kind === 'video' ? 'Default camera movement' : 'Default composition'} (optional)<input maxLength={500} value={item.defaultComposition ?? ''} onChange={e => set({ ...item, defaultComposition: e.target.value })} /></label>
      <Select label="Category" value={item.category} onChange={e => set({ ...item, category: e.target.value as Preset['category'] })}>
        {categories.map(group => <option key={group}>{group}</option>)}
      </Select>
      <Select label="Output" value={item.kind} onChange={e => set({ ...item, kind: e.target.value as Preset['kind'] })}>
        <option value="image">Image</option><option value="video">Video</option>
      </Select>
      <label>Suggested ratio (optional)<input placeholder="2:3" maxLength={21} value={item.ratio ?? ''} onChange={e => set({ ...item, ratio: e.target.value || undefined })} /></label>
      <Select label="Reference" value={item.reference ?? ''} onChange={e => set({ ...item, reference: e.target.value as Preset['reference'] || undefined })}>
        <option value="">Optional</option><option value="suggested">Recommended</option><option value="required">Required</option>
      </Select>
      {previous && <Button variant="danger" onClick={() => void save(true)}>Delete preset</Button>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </IllustrationModal>
}

function Customize({ input, bookId, close, apply, save }: {
  input: PresetInput; bookId?: string; close: () => void; apply: Props['apply']; save: (item: Preset) => void
}) {
  const [value, set] = useState(input)
  const { definition: item } = value
  const entries = useImageQuery(async () => bookId ? visibleEntries(bookId, false) : [], [bookId], [], true)
  const valid = value.subject.trim() && item.instructions.trim()
  const cancel = () => { if (value === input || window.confirm('Discard unapplied preset changes?')) close() }
  return <IllustrationModal title={item.name} onClose={cancel}
    footer={<><Button onClick={cancel}>Back</Button><Button variant="primary" disabled={!valid} onClick={() => apply(value)}>Apply preset</Button></>}>
    <div className="media-sheet-body preset-fields">
      <strong>{item.kind === 'image' ? 'Image' : 'Video'}{item.ratio && ' · ' + item.ratio + ' if available'} · Reference {item.reference ?? 'optional'}</strong>
      <small>Keeps your prompt and pictures. Your framing and Book style take priority. Review the model before generating.</small>
      {!!entries.data.length && <Select label="Use a Codex name" value="" onChange={e => set({ ...value, subject: e.target.value.slice(0, 500) })}>
        <option value="" disabled>Choose an entry…</option>
        {entries.data.map(row => <option key={row.id} value={row.title}>{row.title} · {row.category}</option>)}
      </Select>}
      {entries.error && <small>{entries.error}</small>}
      <label>Subject (required)<input required maxLength={500} value={value.subject} onChange={e => set({ ...value, subject: e.target.value })} /></label>
      <label>Lighting<input placeholder="Optional" maxLength={500} value={value.lighting ?? ''} onChange={e => set({ ...value, lighting: e.target.value })} /></label>
      <label>{item.kind === 'video' ? 'Camera movement' : 'Composition'}<input placeholder="Optional" maxLength={500} value={value.composition ?? ''} onChange={e => set({ ...value, composition: e.target.value })} /></label>
      <label>Instructions (required)<textarea required rows={5} maxLength={2400} value={item.instructions} onChange={e => set({ ...value, definition: { ...item, instructions: e.target.value } })} /></label>
      <small>Choose artwork separately in References. Only Generate sends the pictures.</small>
      <Button onClick={() => save(reusableSetup(value))}>Save as custom preset</Button>
    </div>
  </IllustrationModal>
}

function Browser({ draft, bookId, ratio, apply, close }: Props & { close: () => void }) {
  const [query, search] = useState('')
  const [filter, setFilter] = useState('All')
  const [limit, setLimit] = useState(30)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<{ initial: Preset; previous?: Preset; owner?: string }>()
  const [input, setInput] = useState<PresetInput>()
  const shelf = useImageQuery(async () => {
    const device = await presetShelf()
    const book = bookId && await presetShelf(bookId)
    const rows: Row[] = builtins.map(item => ({ item, builtin: true, favorite: device.favorites.includes(item.id) }))
    for (const [owner, library] of [[bookId, book], [undefined, device]] as const) {
      if (library) rows.push(...library.custom.map(item => ({ item, owner, favorite: library.favorites.includes(item.id) })))
    }
    return rows
  }, [bookId], [] as Row[], true)
  const rows = shelf.data.filter(({ item, favorite, builtin }) =>
    (filter === 'All' || (filter === 'Recent' && draft.recent?.includes(item.id)) || (filter === 'Favorites' && favorite) || (filter === 'Custom' && !builtin) || item.category === filter) &&
    [item.name, item.instructions, item.kind].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => filter === 'Recent' && draft.recent
      ? draft.recent.indexOf(a.item.id) - draft.recent.indexOf(b.item.id) : Number(b.favorite) - Number(a.favorite))
  function copy(item: Preset) {
    setEdit({ initial: { ...item, id: fresh(), name: (item.name + ' copy').slice(0, 80) }, owner: bookId })
  }
  return <IllustrationModal title="Generation presets" onClose={close}
    footer={<><Button leadingIcon={<Plus />} onClick={() => setEdit({ initial: { id: fresh(), name: '', instructions: '', category: 'Characters', kind: outputKind(draft) }, owner: bookId })}>New preset</Button>
      <Button onClick={() => setEdit({ initial: { ...(draft.preset ? reusableSetup(draft.preset) : { category: 'Design', instructions: '' }), name: '', id: fresh(), kind: outputKind(draft), ratio }, owner: bookId })}>Save current setup</Button></>}>
    <div className="media-sheet-body preset-fields">
      {draft.preset && <div className="preset-actions">
        <Button onClick={() => setInput(draft.preset)}>Adjust preset</Button>
        <Button onClick={() => apply()}>Remove preset</Button>
      </div>}
      <div className="preset-search">
        <input type="search" aria-label="Search presets" placeholder="Search presets" value={query} onChange={e => search(e.target.value)} />
        <Select aria-label="Preset category" value={filter} onChange={e => setFilter(e.target.value)}>
          {['All', 'Favorites', 'Recent', 'Custom', ...categories].map(name => <option key={name}>{name}</option>)}
        </Select>
      </div>
      {(error || shelf.error) && <p role="alert">{error || shelf.error}</p>}
      {!rows.length && <small>No matching presets</small>}
      {rows.slice(0, limit).map(({ item, favorite, owner, builtin }) =>
        <div className="preset-row" key={(owner ?? '') + item.id}>
          <button className="arc-button" type="button" onClick={() => setInput({ definition: item, subject: draft.preset?.subject ?? '',
            lighting: draft.preset?.lighting ?? item.defaultLighting,
            composition: draft.preset?.definition.kind === item.kind ? draft.preset.composition ?? item.defaultComposition : item.defaultComposition })}>
            <strong>{item.name}</strong>
            <small>{item.kind === 'image' ? 'Image' : 'Video'} · {builtin ? item.category : owner ? 'This Book' : 'Device'}</small>
            <span>{item.instructions}</span>
          </button>
          <IconButton aria-label={'Favorite ' + item.name} aria-pressed={favorite} variant="ghost"
            onClick={() => void changePresets(owner, { favorite: item.id }).catch(e => setError(e.message))}><Heart fill={favorite ? 'currentColor' : 'none'} /></IconButton>
          {!builtin && <Button variant="ghost" onClick={() => setEdit({ initial: item, previous: item, owner })}>Edit</Button>}
        </div>)}
      {rows.length > limit && <Button onClick={() => setLimit(limit + 30)}>Show more</Button>}
    </div>
    {input && <Customize input={input} bookId={bookId} apply={apply} save={copy} close={() => setInput(undefined)} />}
    {edit && <PresetForm {...edit} bookId={bookId} close={() => setEdit(undefined)} />}
  </IllustrationModal>
}

export default function MediaPresets(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <Button className="preset-trigger" leadingIcon={<Bookmark />} onClick={() => setOpen(true)}>
      {props.draft.preset?.definition.name ?? 'Presets'}
    </Button>
    {open && <Browser {...props} apply={value => { props.apply(value); setOpen(false) }} close={() => setOpen(false)} />}
  </>
}
