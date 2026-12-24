import { useState } from 'react'
import Button from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import Checkbox from '../../shared/ui/Checkbox'
import Input from '../../shared/ui/Input'
import IllustrationModal from '../images/IllustrationModal'
import { useImageQuery, useImageUrl } from '../images/image-hooks'
import type { GalleryImage } from '../images/image-generation-types'
import { visibleEntries } from '../images/codex-media'
import { resolveLook, studioCharacter } from './character'
import { studioData, updateStudio } from './studio-service'
import { newLook } from './Editors'

export default function SaveToLook({ bookId, asset, done }: {
  bookId: string; asset: GalleryImage; done: (message: string) => void
}) {
  const [open, show] = useState(false)
  const [entryId, select] = useState('')
  const [id, choose] = useState('')
  const [name, rename] = useState('')
  const [preview, cover] = useState(true)
  const [busy, saving] = useState(false)
  const [error, fail] = useState('')
  const url = useImageUrl(asset.thumbnail)
  const entries = useImageQuery(async () => open ? (await visibleEntries(bookId, false)).filter(studioCharacter) : [], [open, bookId], [], true)
  const { data, error: issue } = useImageQuery(async () => open && entryId ? studioData(bookId, entryId) : undefined, [open, entryId, bookId], undefined, true)
  const record = data?.entry.id === entryId ? data : undefined
  const eligible = record ? resolveLook(record.wardrobe, record.scenes, undefined, undefined, record.limited).eligible : []
  const existing = eligible.find(item => item.id === id)
  async function save() {
    if (!record || busy || (!existing && !name.trim())) return
    if (preview && existing?.preview && existing.preview !== asset.id && !window.confirm('Replace this Look preview? The previous artwork stays saved.')) return
    saving(true); fail('')
    try {
      const row = existing ?? { ...newLook(), name }
      const updated = { ...row, preview: preview ? asset.id : row.preview, artwork: [...new Set([...(row.artwork ?? []), asset.id])] }
      const { wardrobe } = record
      const looks = existing ? wardrobe.looks.map(item => item === existing ? updated : item) : [...wardrobe.looks, updated]
      await updateStudio(record, { wardrobe: { ...wardrobe, looks } })
      show(false); done('Linked to ' + row.name + ' in this Book.')
    } catch (e) { fail(e instanceof Error ? e.message : 'Could not save artwork.') }
    finally { saving(false) }
  }
  return <>
    <Button onClick={() => show(true)}>Save to Look</Button>
    {open && <IllustrationModal title="Save to Look" onClose={() => !busy && show(false)}
      footer={<Button variant="primary" loading={busy} disabled={!record || (id ? !existing : !name.trim())} onClick={() => void save()}>Save to Look</Button>}>
      <fieldset className="studio media-sheet-body" disabled={busy}>
        {url && <img src={url} alt="Kept artwork" style={{ maxHeight: '22dvh', maxWidth: '100%', justifySelf: 'center' }} />}
        <Select label="Character" value={entryId} onChange={e => { select(e.target.value); choose('') }}>
          <option value="">Choose a character</option>
          {entries.data.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
        </Select>
        {record && <>
          <Select label="Look" value={id} onChange={e => choose(e.target.value)}>
            <option value="">New Look</option>
            {eligible.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
          {!id && <Input label="Look name" maxLength={80} value={name} onChange={e => rename(e.target.value)} />}
          <Checkbox label="Use as Look preview" checked={preview} onChange={() => cover(!preview)} />
        </>}
        <small>Links this Gallery still to a Look in this Book. Use in Codex makes an independent reference copy.</small>
        {(error || issue || entries.error) && <p role="alert">{error || issue || entries.error}</p>}
      </fieldset>
    </IllustrationModal>}
  </>
}
