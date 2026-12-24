import { useState } from 'react'
import { Check, FolderPlus, Heart, Pencil, Trash2 } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import IllustrationModal from './IllustrationModal'
import { organize, type Change, type Collection, type Organization } from './gallery-organization'
import type { GalleryImage } from './image-generation-types'

type Filter = { collection?: string; favorites?: boolean }
export function OrganizationFilters({ data, filter, change, scoped, hideFavorites }: {
  hideFavorites?: boolean; data: Organization; filter: Filter; change: (patch: Filter) => void; scoped?: boolean
}) {
  return <>
    {!hideFavorites && <IconButton variant="ghost" aria-label="Favorites" title="Favorites" aria-pressed={!!filter.favorites}
      onClick={() => change({ favorites: !filter.favorites })}><Heart fill={filter.favorites ? 'currentColor' : 'none'} /></IconButton>}
    <select value={filter.collection ?? ''} aria-label="Filter by collection" onChange={event => change({ collection: event.target.value })}>
      <option value="">Collections</option>
      <option value="unassigned">Unassigned</option>
      {data.collections.map(list => <option key={list.id} value={list.id}>{list.name}{!scoped && ' · ' + (list.title || 'Device')}</option>)}
    </select>
  </>
}

function useOperation() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(owner: string | undefined, change: Change, done?: () => void) {
    setBusy(true)
    setError('')
    try { await organize(owner, change); done?.() }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save your changes.') }
    finally { setBusy(false) }
  }
  return { busy, error, run }
}

export function Collections({ data, assets = [], bookId, close, onDeleted }: {
  data: Organization; assets?: GalleryImage[]; bookId?: string; close: () => void; onDeleted?: (id: string) => void
}) {
  const [editing, setEditing] = useState<Collection>()
  const [name, setName] = useState('')
  const { busy, error, run } = useOperation()
  const owner = assets.length ? (assets.every(item => item.bookId === assets[0].bookId) ? assets[0].bookId : undefined) : bookId
  const lists = data.collections.filter(list => !assets.length || !list.owner || list.owner === owner)
  const finish = () => { setEditing(undefined); setName('') }
  function save() {
    if (!name.trim() || busy) return
    if (editing) void run(editing.owner, { action: 'rename', id: editing.id, name }, finish)
    else void run(owner, { action: 'create', name }, finish)
  }
  return <IllustrationModal title={assets.length ? 'Organize selection' : 'Collections'} onClose={close}
    footer={<><span>{assets.length ? assets.length + ' selected' : 'Changes save immediately'}</span><Button variant="primary" onClick={close}>Done</Button></>}>
    <p className="illustration-help">{owner ? 'New collections stay with this book.' : 'New device collections stay on this device.'} Removing a collection keeps the media.</p>
    <form className="collection-edit" onSubmit={event => { event.preventDefault(); save() }}>
      <Input aria-label="Collection name" placeholder={editing ? 'Rename collection' : 'New collection'} value={name} maxLength={100} onChange={event => setName(event.target.value)} />
      <Button type="submit" disabled={!name.trim() || busy}>{editing ? 'Save' : 'Create'}</Button>
      {editing && <Button onClick={finish}>Cancel</Button>}
    </form>
    {error && <p role="alert">{error}</p>}
    {lists.map(list => {
      const members = new Set(list.members)
      const all = assets.every(item => members.has(item.id))
      return <div key={list.id} className="collection-line">
        <div><strong>{list.name}</strong><small>{list.title || (list.owner ? 'This book' : 'Device')}</small></div>
        {!!assets.length && <Button disabled={busy} aria-label={(all ? 'Remove from ' : 'Add to ') + list.name}
          leadingIcon={all ? <Check /> : <FolderPlus />} onClick={() => void run(list.owner, { action: 'membership', assets, id: list.id, add: !all })}>
          {all ? 'Remove' : 'Add'}
        </Button>}
        {!assets.length && <>
          <IconButton aria-label={'Rename ' + list.name} disabled={busy} onClick={() => { setEditing(list); setName(list.name) }}><Pencil /></IconButton>
          <IconButton aria-label={'Delete collection ' + list.name} disabled={busy} onClick={() => {
            if (window.confirm('Delete “' + list.name + '”? All media will stay in Gallery.')) {
              void run(list.owner, { action: 'delete', id: list.id }, () => { finish(); onDeleted?.(list.id) })
            }
          }}><Trash2 /></IconButton>
        </>}
      </div>
    })}
  </IllustrationModal>
}

export function OrganizeItem({ asset, data }: { asset: GalleryImage; data: Organization }) {
  const label = data.labels.get(asset.id)
  const [name, setName] = useState(label?.name ?? '')
  const [show, setShow] = useState(false)
  const { busy, run, error } = useOperation()
  return <section className="organize-item">
    <div className="collection-edit">
      <Input placeholder="Display name" aria-label="Display name" maxLength={160} value={name} onChange={e => setName(e.target.value)} />
      <Button disabled={busy || name.trim() === (label?.name ?? '')}
        onClick={() => void run(asset.bookId, { action: 'label', asset, patch: { name } })}>Save name</Button>
    </div>
    <div className="collection-edit">
      <Button disabled={busy} aria-pressed={!!label?.favorite} leadingIcon={<Heart fill={label?.favorite ? 'currentColor' : 'none'} />}
        onClick={() => void run(asset.bookId, { action: 'label', asset, patch: { favorite: !label?.favorite } })}>Favorite</Button>
      <Button onClick={() => setShow(true)}>Collections</Button>
    </div>
    {error && <p role="alert">{error}</p>}
    {show && <Collections assets={[asset]} data={data} close={() => setShow(false)} />}
  </section>
}
