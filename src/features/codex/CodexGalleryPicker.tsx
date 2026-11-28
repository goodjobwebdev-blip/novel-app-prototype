import { useState } from 'react'
import Button from '../../shared/ui/Button'
import IllustrationModal from '../images/IllustrationModal'
import type { GalleryImage } from '../images/image-generation-types'
import { useImageQuery, useImageUrl } from '../images/image-hooks'
import { listGalleryImages } from '../images/image-store'

function GalleryChoice({ asset, selected, disabled, onSelect }: {
  asset: GalleryImage; selected: boolean; disabled: boolean; onSelect: () => void
}) {
  const src = useImageUrl(asset.thumbnail)
  const label = asset.prompt.trim() || asset.bookTitle || 'Untitled illustration'
  return <Button className="codex-gallery-choice" aria-pressed={selected} disabled={disabled} onClick={onSelect} title={label}>
    {src && <img src={src} alt="" loading="lazy" />}
    <span>{label}</span>
  </Button>
}

export default function CodexGalleryPicker({ entryId, replacing, busy, error, onClose, onSave }: {
  entryId: string; replacing: boolean; busy: boolean; error: string; onClose: () => void; onSave: (asset: GalleryImage) => void
}) {
  const { data: images, error: loadError } = useImageQuery<GalleryImage[] | undefined>(
    async () => (await listGalleryImages()).filter(asset => asset.kind !== 'video' && asset.entryId !== entryId),
    [entryId], undefined,
  )
  const [selectedId, setSelectedId] = useState('')
  const [limit, setLimit] = useState(40)
  const selected = images?.find(asset => asset.id === selectedId)
  return <IllustrationModal title="Choose from gallery" onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
    <Button variant="primary" disabled={!selected || Boolean(loadError)} loading={busy} onClick={() => { if (selected) onSave(selected) }}>
      {replacing ? 'Replace image' : 'Use image'}
    </Button>
  </>}>
    {(loadError || error) && <p className="illustration-error" role="alert">{loadError || error}</p>}
    {!loadError && !images && <p role="status">Loading gallery…</p>}
    {images?.length === 0 && <p className="illustration-help">No saved images to choose from. Keep a still image in the Gallery to use it here.</p>}
    <div className="codex-gallery-choices">{images?.slice(0, limit).map(asset =>
      <GalleryChoice key={asset.id} asset={asset} selected={selectedId === asset.id} disabled={busy} onSelect={() => setSelectedId(asset.id)} />
    )}</div>
    {images && images.length > limit && <Button disabled={busy} onClick={() => setLimit(limit + 40)}>Show more images</Button>}
  </IllustrationModal>
}
