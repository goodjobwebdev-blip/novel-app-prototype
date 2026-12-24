import { useState } from 'react'
import { getIllustration, saveIllustration } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import SegmentedControl from '../../shared/ui/SegmentedControl'
import { changeReferences, readReferences } from '../codex/visual-reference-service'
import { visibleEntries } from './codex-media'
import { useImageQuery } from './image-hooks'
import { notifyImageStore } from './image-store'
import { checkStorageHeadroom, prepareIllustration, prepareReferenceImage } from './illustration-image'
import IllustrationModal from './IllustrationModal'
import type { GalleryImage } from './image-generation-types'

export default function SaveToCodex({ bookId, asset, name, onClose, onDone }: {
  bookId: string; asset: GalleryImage; name?: string; onClose: () => void; onDone: (message: string) => void
}) {
  const { data: entries, error: loadError } = useImageQuery(() => visibleEntries(bookId, false), [bookId], [])
  const [mode, setMode] = useState<'reference' | 'cover'>('reference')
  const [entryId, setEntryId] = useState('')
  const [slotId, setSlotId] = useState('')
  const [title, setTitle] = useState(name || asset.prompt.slice(0, 80) || 'Gallery image')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { data: state, error: slotError } = useImageQuery(async () => entryId ? readReferences(bookId, entryId) : undefined, [bookId, entryId], undefined, true)
  const reference = mode === 'reference'
  const entry = entries.find(item => item.id === entryId)
  const slot = state?.entryId === entryId && state.slots.find(item => item.slotId === slotId)
  const enabled = !!entry && (!reference || (!!slot && !!title.trim()))
  const close = () => { if (!busy) onClose() }

  async function save() {
    if (!enabled || busy || asset.kind === 'video') return
    if (entry?.worldId && !window.confirm('Save this artwork to the shared World entry for all linked Books?')) return
    setBusy(true)
    setError('')
    try {
      if (reference) {
        if (!state || !slot) return
        const pixels = await prepareReferenceImage(asset.image)
        await changeReferences(state, { action: 'save', slotId, pixels, details: { name: title, description: '', tags: [] } })
      } else {
        const previous = await getIllustration(entryId)
        if (previous && !window.confirm('Replace this Codex entry’s illustration? You can undo it from the entry.')) return
        const pixels = await prepareIllustration(asset.image)
        await checkStorageHeadroom(pixels.image.size + pixels.thumbnail.size)
        await saveIllustration(entryId, pixels, { caption: asset.prompt.slice(0, 2000), alt: '', cropX: 50, cropY: 50 }, previous?.id, bookId)
        window.dispatchEvent(new CustomEvent('arc-illustrations-changed', { detail: { entryId } }))
      }
      notifyImageStore()
      onDone(reference ? 'Saved a separate Codex reference.' : 'Primary illustration updated.')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save artwork.') }
    finally { setBusy(false) }
  }
  return <IllustrationModal title="Use in Codex" onClose={close} footer={<>
    <Button disabled={busy} onClick={close}>Cancel</Button>
    <Button variant="primary" loading={busy} disabled={!enabled} onClick={() => void save()}>{reference ? 'Add reference' : 'Set illustration'}</Button>
  </>}>
    <fieldset className="codex-media-list" disabled={busy}>
      <SegmentedControl fullWidth label="Save as" value={mode} onChange={setMode}
        options={[{ value: 'reference', label: 'Visual reference' }, { value: 'cover', label: 'Primary illustration' }]} />
      <Select label="Codex entry" value={entryId} onChange={event => { setEntryId(event.target.value); setSlotId('') }}>
        <option value="">Choose an entry</option>
        {entries.map(item => <option key={item.id} value={item.id}>{item.title}{item.worldId && ' · World'}</option>)}
      </Select>
      {!entries.length && <small>Create a Codex entry first.</small>}
      {entry?.worldId && <small>This changes the shared World entry.</small>}
      {reference && entryId && <>
        <Select label="Reference slot" value={slotId} onChange={event => setSlotId(event.target.value)}>
          <option value="">Choose a slot</option>
          {state?.entryId === entryId && state.slots.map(item => <option key={item.slotId} value={item.slotId}>{item.name}</option>)}
        </Select>
        <Input label="Reference name" maxLength={160} value={title} onChange={event => setTitle(event.target.value)} />
      </>}
      <p className="illustration-help">{reference ? 'Saves a full-resolution copy. The first image in an empty slot becomes its default. Your cover stays the same.' : 'Updates the entry cover. Existing slot images and defaults stay the same.'}</p>
      {(loadError || error || slotError) && <p role="alert">{loadError || error || slotError}</p>}
    </fieldset>
  </IllustrationModal>
}
