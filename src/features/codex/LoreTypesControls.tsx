import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { codexOwners } from './codex-ownership'
import { createLoreType, getEffectiveLoreTypes, loreTypeUsage, moveLoreType, renameLoreType, retireLoreType } from './lore-types-service'
import ReferenceSlotsEditor from './ReferenceSlotsEditor'
import { builtInSlots } from './visual-references'
import { saveTypeSlots } from './visual-reference-service'
import type { LoreType } from './lore-types'
import IllustrationModal from '../images/IllustrationModal'
import Button, { IconButton } from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import './codex-ui-kit.css'
export function useLoreTypes(ownerId?: string) {
  const [types, setTypes] = useState<LoreType[]>([]), [error, setError] = useState('')
  useEffect(() => {
    let active = true, request = 0
    const reload = () => {
      const version = ++request
      if (ownerId) void getEffectiveLoreTypes(ownerId).then(value => { if (active && version === request) { setTypes(value); setError('') } }).catch(reason => { if (active && version === request) setError(reason.message) })
      else setTypes([])
    }
    reload(); window.addEventListener('arc-lore-types-changed', reload); window.addEventListener('arc-worlds-changed', reload)
    return () => { active = false; window.removeEventListener('arc-lore-types-changed', reload); window.removeEventListener('arc-worlds-changed', reload) }
  }, [ownerId])
  return { types, error }
}
export function LoreTypeSelect({ ownerId, value, disabled, onChange, label = 'Lore type' }: { ownerId: string; value: string; disabled?: boolean; onChange: (id: string) => void; label?: string }) {
  const { types, error } = useLoreTypes(ownerId)
  const selected = types.find(type => type.id === value || type.name === value)?.id ?? value
  return <Select className="lore-type-select" label={label} error={error || undefined} disabled={disabled || !types.length} value={selected} onChange={event => onChange(event.target.value)}>{!types.some(type => type.id === selected) && <option value={selected} disabled>{value || 'Choose type'} · unavailable</option>}{types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}</Select>
}
export function LoreTypesManager({ bookId }: { bookId: string }) {
  const [owners, setOwners] = useState<Awaited<ReturnType<typeof codexOwners>>>(), [scope, setScope] = useState<'book' | 'world'>('book'), [name, setName] = useState(''), [editing, setEditing] = useState<{ id: string; name: string }>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [slotType, setSlotType] = useState<LoreType>()
  const [retiring, setRetiring] = useState<{ type: LoreType; usage: Awaited<ReturnType<typeof loreTypeUsage>> }>(), [replacement, setReplacement] = useState('')
  useEffect(() => {
    let active = true, request = 0
    const load = async () => {
      const version = ++request
      try {
        const value = await codexOwners(bookId)
        if (active && version === request) { setOwners(value); if (!value.world) setScope('book') }
      } catch (reason) { if (active && version === request) setError((reason as Error).message) }
    }
    setScope('book'); void load()
    window.addEventListener('arc-worlds-changed', load)
    return () => { active = false; window.removeEventListener('arc-worlds-changed', load) }
  }, [bookId])
  const current = owners?.workspace.id === bookId ? owners : undefined
  const ownerId = scope === 'world' && current?.world ? current.world.id : bookId
  const { types, error: loadError } = useLoreTypes(ownerId)
  async function run(action: () => Promise<unknown>) { if (busy) return; setBusy(true); setError(''); try { await action() } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) } }
  return <Disclosure className="lore-types-manager" title="Manage lore types">
    {current && (current.workspace.type === 'book' && current.world
      ? <Select label="Scope" disabled={busy} value={scope} onChange={event => { setScope(event.target.value as 'book' | 'world'); setEditing(undefined) }}>
        <option value="book">Book-only · {current.workspace.title}</option>
        <option value="world">World · {current.world.title}</option>
      </Select>
      : <strong className="lore-types-owner">{current.workspace.type === 'world' ? 'World' : 'Book-only'} · {current.workspace.title}</strong>)}
    <p>Names are display labels. Renaming preserves entry and template type identities.</p>
    {types.map((type, index) => <article key={type.id}><span>{type.name}<small>{type.builtin ? ' · built-in' : type.ownerId !== ownerId ? ' · inherited' : ' · custom'}</small></span>{type.ownerId === ownerId && <div><IconButton className="codex-icon-action" variant="ghost" aria-label={`Move ${type.name} up`} disabled={busy || index === 0 || types[index - 1]?.ownerId !== ownerId} onClick={() => { void run(() => moveLoreType(ownerId, type.id, -1)) }}><ArrowUp /></IconButton><IconButton className="codex-icon-action" variant="ghost" aria-label={`Move ${type.name} down`} disabled={busy || index === types.length - 1} onClick={() => { void run(() => moveLoreType(ownerId, type.id, 1)) }}><ArrowDown /></IconButton>
      <Button size="small" variant="ghost" aria-label={`Reference slots for ${type.name}`} disabled={busy} onClick={() => setSlotType(type)}>Reference slots</Button>
      {!type.builtin && <><Button size="small" variant="ghost" disabled={busy} onClick={() => setEditing({ id: type.id, name: type.name })}>Rename</Button><Button size="small" variant="danger" disabled={busy} onClick={() => { void run(async () => { setRetiring({ type, usage: await loreTypeUsage(ownerId, type.id) }); setReplacement('') }) }}>Retire…</Button></>}</div>}{editing?.id === type.id && <div className="codex-inline-field"><Input label="New type name" value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })} /><Button size="small" disabled={busy || !editing.name.trim()} onClick={() => { void run(async () => { await renameLoreType(ownerId, type.id, editing.name); setEditing(undefined) }) }}>Save name</Button></div>}</article>)}
    {slotType && <ReferenceSlotsEditor title={`${slotType.name} · Reference slots`}
      initial={slotType.referenceSlots ?? []} reserved={builtInSlots(slotType.id)} onClose={() => setSlotType(undefined)}
      onSave={slots => saveTypeSlots(ownerId, slotType.id, slotType.referenceSlots ?? [], slots)} />}
    <Input label="New custom type" value={name} onChange={event => setName(event.target.value)} maxLength={80} /><Button size="small" disabled={busy || !name.trim()} onClick={() => { void run(async () => { await createLoreType(ownerId, name); setName('') }) }}>Add lore type</Button>
    {retiring && <IllustrationModal title={`Retire ${retiring.type.name}`} onClose={() => setRetiring(undefined)} footer={<><Button variant="ghost" disabled={busy} onClick={() => setRetiring(undefined)}>Cancel</Button><Button variant="danger" disabled={busy || !replacement} onClick={() => { void run(async () => { await retireLoreType(ownerId, retiring.type.id, replacement, retiring.usage.token); setRetiring(undefined) }) }}>Reassign and retire</Button></>}><p><strong>{retiring.usage.scope}</strong><br />{retiring.usage.entries.length} entries and {retiring.usage.templates.length} templates will use the replacement. Their content is preserved.</p><Select label="Replacement type" aria-label="Replacement lore type" value={replacement} onChange={event => setReplacement(event.target.value)}><option value="">Choose replacement…</option>{types.filter(type => type.id !== retiring.type.id).map(type => <option key={type.id} value={type.id}>{type.name}</option>)}</Select>{error && <p role="alert">{error}</p>}</IllustrationModal>}{(error || loadError) && <p role="alert">{error || loadError}</p>}
  </Disclosure>
}
