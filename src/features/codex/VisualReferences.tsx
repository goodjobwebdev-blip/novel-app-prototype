import { useRef, useState } from 'react'
import { Images, ImagePlus, Pencil, Star, Upload } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Disclosure from '../../shared/ui/Disclosure'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import GalleryPicker from '../images/GalleryPicker'
import IllustrationModal from '../images/IllustrationModal'
import { useImageQuery } from '../images/image-hooks'
import { notifyImageStore } from '../images/image-store'
import { formatBytes, imageStorageError, prepareReferenceImage, type ImagePixels } from '../images/illustration-image'
import { FullImage, useBlobUrl } from './CodexIllustration'
import ReferenceSlotsEditor from './ReferenceSlotsEditor'
import { changeReferences, readReferences, type ReferenceChange, type ReferenceState } from './visual-reference-service'
import type { VisualReference } from './visual-references'
import './visual-references.css'

type Props = { entryId: string; workspaceId: string; readOnly: boolean; onBeforeChange: () => Promise<void> }
type Editor = { state: ReferenceState; slotId: string; image?: VisualReference }

function ReferenceEditor({ editor, onSave, onClose }: {
  editor: Editor; onSave: (change: ReferenceChange) => Promise<void>; onClose: () => void
}) {
  const { image, state } = editor
  const [slotId, setSlotId] = useState(editor.slotId)
  const [name, setName] = useState(image?.name ?? '')
  const [description, setDescription] = useState(image?.description ?? '')
  const [tags, setTags] = useState(image?.tags.join(', ') ?? '')
  const [gallery, setGallery] = useState(false)
  const [pixels, setPixels] = useState<ImagePixels>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const preview = pixels ?? image
  const src = useBlobUrl(preview?.thumbnail)

  async function choose(blob: Blob, label: string) {
    setGallery(false)
    setBusy(true)
    setError('')
    try {
      setPixels(await prepareReferenceImage(blob))
      setName(current => current || label.slice(0, 160))
    } catch (reason) { setError(imageStorageError(reason)) } finally { setBusy(false) }
  }
  async function commit(remove = false) {
    if (!remove && image && pixels && !window.confirm('Replace this reference for all Looks that use it?')) return
    if (remove && !window.confirm(`Remove “${image?.name}” from this entry? This cannot be undone.`)) return
    setBusy(true)
    setError('')
    try {
      const values = [...new Set(tags.split(',').map(tag => tag.trim()).filter(Boolean))]
      if (!remove && (values.length > 32 || values.some(tag => tag.length > 64))) throw new Error('Use up to 32 tags of 64 characters each.')
      await onSave(remove && image ? { action: 'remove', id: image.id } : {
        action: 'save', id: image?.id, slotId, pixels, details: { name, description, tags: values },
      })
      onClose()
    } catch (reason) { setError(imageStorageError(reason)) } finally { setBusy(false) }
  }
  return <IllustrationModal title={image ? 'Edit reference' : 'Add reference'} onClose={() => { if (!busy) onClose() }} footer={<>
    {image && <Button variant="danger" disabled={busy} onClick={() => void commit(true)}>Remove</Button>}
    <Button variant="primary" loading={busy} disabled={!name.trim() || !preview} onClick={() => void commit()}>Save reference</Button>
  </>}>
    <fieldset className="reference-fields" disabled={busy}>
      <Select label="Reference slot" value={slotId} onChange={event => setSlotId(event.target.value)}>
        {state.slots.map(slot => <option value={slot.slotId} key={slot.slotId}>{slot.name}</option>)}
      </Select>
      {preview && <div className="reference-preview">
        {src && <img src={src} alt="" />}
        <small>{preview.width} × {preview.height} · {formatBytes(preview.image.size)}</small>
      </div>}
      <div className="reference-actions">
        <input ref={input} hidden type="file" aria-label="Upload reference file" accept="image/png,image/jpeg,image/webp"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void choose(file, file.name.replace(/\.[^.]+$/, ''))
          }} />
        <Button leadingIcon={<Upload />} onClick={() => input.current?.click()}>{preview ? 'Replace image' : 'Upload image'}</Button>
        <Button leadingIcon={<Images />} onClick={() => setGallery(true)}>Choose from gallery</Button>
      </div>
      <small>PNG, JPEG or WebP up to 20 MB and 40 MP. Saves a separate copy at the supplied resolution, including file metadata.</small>
      <Input label="Name" value={name} maxLength={160} onChange={event => setName(event.target.value)} />
      <label className="arc-field"><span className="arc-field__label">Description</span>
        <textarea rows={3} maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} />
      </label>
      <Input label="Tags (comma separated)" value={tags} onChange={event => setTags(event.target.value)} />
    </fieldset>
    {error && <p className="illustration-error" role="alert">{error}</p>}
    {gallery && <GalleryPicker capacity={1} confirmLabel="Use image" onClose={() => setGallery(false)}
      onConfirm={([asset]) => void choose(asset.image, asset.prompt || 'Gallery image')} />}
  </IllustrationModal>
}

function ReferenceCard({ image, onEdit, onPrefer, readOnly }: {
  image: VisualReference; onEdit: () => void; onPrefer: () => void; readOnly: boolean
}) {
  const src = useBlobUrl(image.thumbnail)
  const [view, setView] = useState(false)
  return <div className="reference-card">
    <button className="reference-view" type="button" onClick={() => setView(true)} aria-label={`View ${image.name}`}>
      {src && <img src={src} alt="" loading="lazy" />}
      <strong>{image.name}</strong>
    </button>
    {image.tags.length > 0 && <small>{image.tags.join(' · ')}</small>}
    <div className="reference-actions">
      {image.isDefault
        ? <span className="reference-default"><Star aria-hidden="true" size={14} fill="currentColor" /> Default</span>
        : !readOnly && <IconButton aria-label={`Set ${image.name} as default`} onClick={onPrefer}><Star /></IconButton>}
      {!readOnly && <IconButton aria-label={`Edit ${image.name}`} onClick={onEdit}><Pencil /></IconButton>}
    </div>
    {view && <FullImage title={image.name} image={{ ...image, alt: image.description || image.name, caption: image.description }}
      onClose={() => setView(false)} />}
  </div>
}

export function ReferenceList({ workspaceId, entryId, readOnly, onBeforeChange }: Props) {
  const { data: state, error } = useImageQuery<ReferenceState | undefined>(
    // Dexie tracks native awaits inside an async querier (including the database open).
    async () => readReferences(workspaceId, entryId), [workspaceId, entryId], undefined,
  )
  const [editor, setEditor] = useState<Editor>()
  const [managing, setManaging] = useState<ReferenceState>()
  const [failure, setFailure] = useState('')
  const [saving, setSaving] = useState(false)
  if (error) return <p className="illustration-error" role="alert">{error}</p>
  if (!state) return <p role="status">Loading references…</p>
  const locked = readOnly || state.archived
  const groups = state.slots.map(slot => ({
    ...slot, images: state.images.filter(image => image.slotId === slot.slotId).sort((a, b) => a.createdAt - b.createdAt),
  }))
  const shown = groups.filter(group => group.images.length)
  const firstSlot = groups.find(group => !group.images.length) ?? groups[0]
  async function save(snapshot: ReferenceState, change: ReferenceChange) {
    setFailure('')
    await onBeforeChange()
    await changeReferences(snapshot, change)
    // Re-read after the commit even if the live query did not observe a nested transaction.
    notifyImageStore()
  }
  return <>
    <div className="reference-actions">
      {!locked && firstSlot && <Button variant="primary" size="small" leadingIcon={<ImagePlus />} disabled={saving}
        onClick={() => setEditor({ state, slotId: firstSlot.slotId })}>Add reference</Button>}
      {!locked && <Button size="small" disabled={saving} onClick={() => setManaging(state)}>Manage entry slots</Button>}
    </div>
    {!shown.length && <p className="reference-hint">{locked ? 'No visual references.' : firstSlot
      ? `Choose a slot such as ${firstSlot.name} to save variations separately from the cover.`
      : 'Create a slot for this entry or add one to its type in Manage lore types.'}</p>}
    {failure && <p className="illustration-error" role="alert">{failure}</p>}
    {shown.map(group => <section key={group.slotId} className="reference-group" aria-label={group.name}>
      <div className="reference-actions">
        <strong>{group.name}</strong>
        {!locked && <IconButton disabled={saving} aria-label={`Add image to ${group.name}`}
          onClick={() => setEditor({ state, slotId: group.slotId })}><ImagePlus /></IconButton>}
      </div>
      <div className="reference-grid">{group.images.map(image =>
        <ReferenceCard key={image.id} image={image} readOnly={locked || saving}
          onEdit={() => setEditor({ state, slotId: group.slotId, image })}
          onPrefer={() => {
            setSaving(true)
            void save(state, { action: 'prefer', id: image.id })
              .catch(reason => setFailure(imageStorageError(reason))).finally(() => setSaving(false))
          }} />)}
      </div>
    </section>)}
    {editor && !locked && <ReferenceEditor editor={editor} onSave={change => save(editor.state, change)} onClose={() => setEditor(undefined)} />}
    {managing && !locked && <ReferenceSlotsEditor title="Slots for this entry" initial={managing.local}
      reserved={managing.slots.filter(slot => !managing.local.some(local => local.slotId === slot.slotId))}
      onClose={() => setManaging(undefined)} onSave={slots => save(managing, { action: 'slots', slots })} />}
  </>
}

export default function VisualReferences(props: Props) {
  const [open, setOpen] = useState(false)
  return <Disclosure title="Visual references" className="visual-references" onToggle={event => setOpen(event.currentTarget.open)}>
    {open && <ReferenceList {...props} />}
  </Disclosure>
}
