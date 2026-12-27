import { useState } from 'react'
import { eligibleCovers } from './codex-media'
import Input from '../../shared/ui/Input'
import { emptyOrganization, matchMedia, organization } from './gallery-organization'
import { OrganizationFilters } from './MediaOrganization'
import Button from '../../shared/ui/Button'
import IllustrationModal from './IllustrationModal'
import type { GalleryImage } from './image-generation-types'
import { useImageQuery } from './image-hooks'
import { listGalleryImages } from './image-store'
import { MediaThumbnail } from './MediaThumbnail'
import './illustrations.css'

function GalleryChoice({ asset, name, favorite, selected, disabled, previewOnly, onSelect }: {
  asset: GalleryImage; name?: string; favorite?: boolean; selected: boolean; disabled: boolean; previewOnly?: boolean; onSelect: () => void
}) {
  const label = name || asset.prompt?.trim() || asset.bookTitle || 'Untitled illustration'
  return <Button className="gallery-picker-choice" aria-pressed={selected} disabled={disabled} onClick={onSelect} title={label}>
    <span className="gallery-choice-media"><MediaThumbnail asset={asset} previewOnly={previewOnly} /></span>
    <span>{favorite && <span aria-label="Favorite">♥ </span>}{label}</span>
  </Button>
}

type GalleryPickerProps = {
  bookId?: string
  generation?: { bookId?: string; characterCoversOnly?: boolean }
  includeVideos?: boolean
  excludeEntryId?: string
  attachedIds?: string[]
  capacity: number
  confirmLabel: string
  busy?: boolean
  error?: string
  onClose: () => void
  onConfirm: (assets: (GalleryImage & { displayName?: string })[]) => void
}

export async function savedMediaChoices({ bookId, generation, excludeEntryId, includeVideos }: Pick<GalleryPickerProps, 'bookId' | 'generation' | 'excludeEntryId' | 'includeVideos'>) {
  const media = (await listGalleryImages(bookId)).filter(asset =>
    (includeVideos || asset.kind !== 'video') && (!excludeEntryId || asset.entryId !== excludeEntryId))
  if (!generation) return media
  const covers = await eligibleCovers(media.flatMap(asset => asset.entryId ? [asset.entryId] : []), generation.bookId, generation.characterCoversOnly)
  return media.filter(asset => !asset.entryId || covers.has(asset.id))
}

export default function GalleryPicker({ bookId, generation, includeVideos, excludeEntryId, attachedIds = [], capacity, confirmLabel, busy = false, error, onClose, onConfirm }: GalleryPickerProps) {
  const { data: images, error: loadError } = useImageQuery<GalleryImage[] | undefined>(
    () => savedMediaChoices({ bookId, generation, excludeEntryId, includeVideos }),
    [bookId, excludeEntryId, !!generation, generation?.bookId, generation?.characterCoversOnly, includeVideos], undefined, true,
  )
  const noun = includeVideos ? 'media' : 'images'
  const [ids, setIds] = useState<string[]>([])
  const [limit, setLimit] = useState(40)
  const { data } = useImageQuery(() => organization(bookId), [bookId], emptyOrganization, true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<{ collection?: string; favorites?: boolean }>({})
  const matches = matchMedia(images ?? [], data, query, filter.collection, filter.favorites)
  const selected = ids.flatMap(id => images?.find(asset => asset.id === id && !attachedIds.includes(id)) ?? [])
  const toggle = (id: string) => {
    if (ids.includes(id)) setIds(ids.filter(current => current !== id))
    else setIds(capacity === 1 ? [id] : [...selected.map(asset => asset.id), id])
  }
  return <IllustrationModal title="Choose from gallery" onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
    <Button variant="primary" disabled={!selected.length || selected.length > capacity || Boolean(loadError)} loading={busy} onClick={() => onConfirm(selected.map(row => ({ ...row, displayName: data.labels.get(row.id)?.name })))}>{confirmLabel}</Button>
  </>}>
    {(loadError || error) && <p className="illustration-error" role="alert">{loadError || error}</p>}
    {!loadError && !images && <p role="status">Loading gallery…</p>}
    {images?.length === 0 && <p className="illustration-help">{includeVideos ? 'Keep an image or video in this book’s Gallery to link it here.' : 'No saved images to choose from. Keep a still image in the Gallery to use it here.'}</p>}
    {Boolean(images?.length) && capacity > 1 && <p className="illustration-help" role="status">{Number.isFinite(capacity) ? `${selected.length} of ${capacity} available slots selected` : `${selected.length} selected`}</p>}
    <Input type="search" aria-label={'Search saved ' + noun} placeholder={'Search saved ' + noun} value={query} onChange={event => { setQuery(event.target.value); setLimit(40) }} />
    <div className="media-organize-bar">
      <OrganizationFilters data={data} scoped={!!bookId} filter={filter} change={patch => { setFilter({ ...filter, ...patch }); setLimit(40) }} />
    </div>
    {images?.length && !matches.length ? <p>No matching {noun}</p> : null}
    <div className="gallery-picker-grid">{matches.slice(0, limit).map(asset => {
      const attached = attachedIds.includes(asset.id)
      const chosen = ids.includes(asset.id)
      return <GalleryChoice previewOnly={includeVideos} name={data.labels.get(asset.id)?.name} favorite={data.labels.get(asset.id)?.favorite} key={asset.id} asset={asset} selected={attached || chosen}
        disabled={busy || attached || capacity === 0 || (capacity > 1 && !chosen && selected.length >= capacity)}
        onSelect={() => toggle(asset.id)} />
    })}</div>
    {matches.length > limit && <Button disabled={busy} onClick={() => setLimit(limit + 40)}>Show more {noun}</Button>}
  </IllustrationModal>
}
