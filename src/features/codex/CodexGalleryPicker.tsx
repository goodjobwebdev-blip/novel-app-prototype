import GalleryPicker from '../images/GalleryPicker'
import type { GalleryImage } from '../images/image-generation-types'

export default function CodexGalleryPicker({ entryId, replacing, busy, error, onClose, onSave }: {
  entryId: string; replacing: boolean; busy: boolean; error: string; onClose: () => void; onSave: (asset: GalleryImage) => void
}) {
  return <GalleryPicker excludeEntryId={entryId} capacity={1} busy={busy} error={error} onClose={onClose}
    confirmLabel={replacing ? 'Replace image' : 'Use image'} onConfirm={([asset]) => onSave(asset)} />
}
