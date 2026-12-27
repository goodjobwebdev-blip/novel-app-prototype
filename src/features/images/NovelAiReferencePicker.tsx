import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, Images, Shirt, Upload } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import { CharacterPicker, Portrait } from '../studio/Artwork'
import CodexPicker from './CodexPicker'
import GalleryPicker from './GalleryPicker'
import IllustrationModal from './IllustrationModal'
import { useImageQuery } from './image-hooks'
import type { SceneTarget } from './media-catalog'
import { lookArtwork, selectArtwork, type ArtworkChoice } from './novelai-artwork'
import type { ReferenceSource } from './novelai-reference'

type Props = {
  bookId?: string
  target?: SceneTarget
  close: () => void
  select: (source: ReferenceSource, original: Blob) => Promise<void>
}

function LookChoices({ bookId, entryId, target, choose, busy }: {
  bookId: string; entryId: string; target?: SceneTarget; choose: (choice: ArtworkChoice) => void; busy: boolean
}) {
  const { data, error } = useImageQuery(() => lookArtwork(bookId, entryId, target),
    [bookId, entryId, target?.sceneId, target?.draftId], undefined, true)
  if (error) return <p role="alert">{error}</p>
  if (!data) return <p role="status">Loading Looks…</p>
  return <fieldset className="studio media-sheet-body" disabled={busy}>
    <strong>{data.title}</strong>
    <small>{data.looks.length ? 'Choose one still to preview in Create.' : 'No Looks available here. Save artwork to a Look in this Book first.'}</small>
    {data.looks.map(look => <div key={look.id}>
      <strong>{look.name}</strong>
      {look.missing && <p>Some artwork is unavailable.</p>}
      {!look.choices.length && !look.missing && <p>No artwork linked yet.</p>}
      <div className="studio-grid">{look.choices.map(choice => <Button key={choice.item.id} className="studio-tile"
        onClick={() => choose(choice)}>
        <span className="studio-art"><Portrait blob={choice.item.thumbnail} title="" /></span>
        <small>{choice.name}</small>
      </Button>)}</div>
    </div>)}
  </fieldset>
}

export default function NovelAiReferencePicker({ bookId, target, close, select }: Props) {
  const [sheet, open] = useState<'gallery' | 'codex' | 'looks'>()
  const [entry, pick] = useState<string>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const upload = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  const active = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])

  function browse(next: NonNullable<typeof sheet>) {
    fail('')
    open(next)
  }
  function back() {
    if (pending.current) return
    fail('')
    if (entry) pick(undefined)
    else if (sheet) open(undefined)
    else close()
  }
  async function choose(choice: ArtworkChoice) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    fail('')
    try {
      const { source, original } = await selectArtwork(choice, bookId, target)
      if (!active.current) return
      await select(source, original)
      if (active.current) close()
    } catch (reason) {
      if (active.current) fail(reason instanceof Error ? reason.message : 'Could not prepare this reference.')
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }

  if (sheet === 'gallery') return <GalleryPicker generation={{ bookId, characterCoversOnly: true }} capacity={1}
    busy={busy} error={error} confirmLabel="Use selected" onConfirm={([item]) => void choose({ item })} onClose={back} />
  if (bookId && sheet === 'codex') return <CodexPicker charactersOnly bookId={bookId} capacity={1} attached={[]}
    busy={busy} error={error} confirm={([item]) => void choose({ item })} close={back} />
  if (bookId && sheet === 'looks') return <IllustrationModal title="Character Studio Looks" onClose={back}
    headerActions={<IconButton aria-label="Back" disabled={busy} onClick={back}><ArrowLeft /></IconButton>}>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Preparing preview…</p>}
    {entry ? <LookChoices bookId={bookId} target={target} entryId={entry} choose={choose} busy={busy} />
      : <CharacterPicker readOnly bookId={bookId} suggested={[]} selected={[]} pick={pick} />}
  </IllustrationModal>

  return <IllustrationModal title="Character reference" onClose={back}>
    <p className="illustration-help">Choose one still. It stays on this device until you approve generation.</p>
    <div className="image-sheet-actions">
      <Button disabled={busy} leadingIcon={<Images />} onClick={() => browse('gallery')}>Gallery</Button>
      {bookId && <>
        <Button disabled={busy} leadingIcon={<BookOpen />} onClick={() => browse('codex')}>Codex artwork</Button>
        <Button disabled={busy} leadingIcon={<Shirt />} onClick={() => browse('looks')}>Character Studio Looks</Button>
      </>}
      <Button loading={busy} leadingIcon={<Upload />} onClick={() => upload.current?.click()}>Upload</Button>
      <input hidden type="file" ref={upload} accept="image/jpeg,image/png,image/webp" onChange={event => {
        const item = event.target.files?.[0]
        event.target.value = ''
        if (item) void choose({ item })
      }} />
      <small>PNG, JPEG or WebP · up to 20 MB</small>
      {error && <p className="illustration-error" role="alert">{error}</p>}
    </div>
  </IllustrationModal>
}
