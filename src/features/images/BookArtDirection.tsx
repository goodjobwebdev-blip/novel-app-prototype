import { useState } from 'react'
import { ChevronRight, Palette, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Select from '../../shared/ui/Select'
import ExpandableTextInput from '../../shared/ui/ExpandableTextInput'
import { database } from '../../data/persistence'
import { useBookVibe } from './NovelAiVibe'
import GalleryPicker from './GalleryPicker'
import IllustrationModal from './IllustrationModal'
import { useImageQuery, useImageUrl } from './image-hooks'
import { projectArtDirection, type ArtDirection } from './media-catalog'
import { saveArtDirection } from './scene-media'
import { blankDirection, chooseStyle, requestStyle, styleStills } from './art-direction'
import type { StandaloneDraft } from './media-composer'

type Props = {
  bookId: string; title: string; defaults?: ArtDirection; draft: StandaloneDraft
  onChange: (draft: StandaloneDraft) => void
  chooseProvider?: () => void
}

function StyleImage({ image, remove, index }: { image?: Blob; remove?: () => void; index: number }) {
  const url = useImageUrl(image)
  return <div>
    {url ? <img src={url} alt={'Style still ' + (index + 1)} /> : <small>Missing still</small>}
    {remove && <IconButton aria-label={'Remove style still ' + (index + 1)} onClick={remove}><X /></IconButton>}
  </div>
}

function DirectionSheet({ bookId, title, defaults, draft, onChange, chooseProvider, close }: Props & { close: () => void }) {
  const saved = useBookVibe(bookId)
  const [mode, setMode] = useState<'book' | 'adjust'>()
  const { original, textOnly, skipped } = requestStyle(draft, defaults)
  const [value, setValue] = useState<ArtDirection>(original ?? blankDirection)
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const { data: assets, error } = useImageQuery(() => styleStills(bookId, value.stills), [bookId, JSON.stringify(value.stills)], undefined, true)
  const apply = (direction: StandaloneDraft['direction']) => {
    onChange({ ...draft, direction, heldDirection: undefined, explicitFraming: undefined })
    close()
  }
  async function save() {
    setBusy(true)
    setProblem('')
    try {
      const updated = projectArtDirection(value)
      if (mode === 'book') {
        await saveArtDirection(bookId, updated)
        apply(undefined)
      } else apply(updated ?? 'skip')
    } catch (reason) {
      setProblem(reason instanceof Error ? reason.message : 'Could not save your art direction.')
      setBusy(false)
    }
  }
  const editingBook = mode === 'book'
  const ratios = Array.from(new Set(['1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', ...(value.ratio ? [value.ratio] : [])]))
  const invalid = !!value.missing || !!error || assets?.some(row => !row)
  return <IllustrationModal title={!mode ? 'Art direction' : editingBook ? 'Book art direction' : 'Adjust this request'}
    onClose={() => { if (!busy) close() }} footer={mode && <>
      <Button disabled={busy} onClick={close}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={invalid || !!value.stills.length && !assets} onClick={() => void save()}>{editingBook ? 'Save for Book' : 'Apply once'}</Button>
    </>}>
    <fieldset className="media-sheet-body" disabled={busy}>
      <strong>{title}</strong>
      {!mode ? <>
        <small>{skipped && draft.recipe ? 'Book defaults are off. Remove old style text in Prompt before adding a new style.' : skipped ? 'Skipped this time. Saved style below.' : textOnly ? 'Text only this time. Saved style below.' : draft.direction ? 'Next generation only' : 'Book defaults'}</small>
        {saved && <div className="nai-reference">
          <strong>Book Vibe · {saved.vibe.source.name}</strong>
          <small>This device only. Select it in Vibe Transfer on V4.5 to use it.</small>
          <Button onClick={() => void database().then(db => db.table('meta').delete(saved.key))
            .catch(() => setProblem('Could not remove the Book Vibe.'))}>Forget Book Vibe</Button>
          {problem && <small role="alert">{problem}</small>}
        </div>}
        <p>{value.style || 'No style instructions'}</p>
        <small>{value.ratio || 'Model framing'} · {value.stills.length} style {value.stills.length === 1 ? 'still' : 'stills'}</small>
      </> : <>
        <small>{editingBook ? 'Saves defaults for this Book and applies them to this draft. Shared profiles stay unchanged.' : 'Applies to the next generation only. Your Book defaults stay unchanged.'}</small>
        <label className="media-prompt-field">Visual style
          <ExpandableTextInput value={value.style} maxLength={1600} onChange={style => setValue({ ...value, style })}
            aria-label="Visual style" dialogTitle="Visual style" placeholder="Palette, medium, lighting, clothing…" />
        </label>
        <Select label="Preferred aspect ratio" value={value.ratio ?? ''} onChange={event => setValue({ ...value, ratio: event.target.value || undefined })}>
          <option value="">Model framing</option>
          {ratios.map(ratio => <option key={ratio}>{ratio}</option>)}
        </Select>
      </>}
      {!!value.stills.length && <div className="style-stills">{value.stills.map((id, i) => <StyleImage key={id} index={i}
        image={assets?.find(item => item?.id === id)?.thumbnail} remove={mode ? () => setValue({ ...value, stills: value.stills.filter(item => item !== id) }) : undefined} />)}</div>}
      {invalid && <div role="alert">{error || 'A style still is missing. Remove or replace it, or skip this time.'}
        {mode && !!value.missing && <Button onClick={() => setValue({ ...value, missing: undefined })}>Remove missing stills</Button>}
      </div>}
      {mode ? <>
        <Button onClick={() => setPicker(true)} disabled={value.stills.length >= 4 || !!value.missing}>Add style stills ({value.stills.length}/4)</Button>
        <small>Saved images from this Book. Style stills follow your other references and count toward the model limit.</small>
        {picker && <GalleryPicker bookId={bookId} generation={{ bookId }} capacity={4 - value.stills.length} attachedIds={value.stills}
          confirmLabel="Add style stills" onClose={() => setPicker(false)}
          onConfirm={items => { setValue({ ...value, stills: [...value.stills, ...items.map(item => item.id)] }); setPicker(false) }} />}
        {problem && <p role="alert">{problem}</p>}
      </> : <>
        {original && <StyleActions draft={draft} original={original} change={next => { onChange(next); close() }}
          chooseProvider={chooseProvider && (() => { close(); chooseProvider() })} />}
        <Button onClick={() => { setMode('book'); setValue(defaults ?? blankDirection) }}>Edit for this Book</Button>
        <Button onClick={() => setMode('adjust')}>Adjust this request</Button>
        {(draft.direction || draft.explicitFraming) && <Button variant="primary" onClick={() => apply(undefined)}>Use Book defaults</Button>}
      </>}
    </fieldset>
  </IllustrationModal>
}

export function StyleActions({ draft, original, change, chooseProvider }: {
  draft: StandaloneDraft; original: ArtDirection; change: Props['onChange']; chooseProvider?: () => void
}) {
  const { skipped, textOnly } = requestStyle(draft, original)
  const hasPictures = !!(original.stills.length || original.missing)
  return <div className="media-style-actions">
    {hasPictures && <small>{textOnly || skipped ? 'Style stills stay local.' : 'Text only uses the style wording without pictures or framing.'}
      {!!draft.sources?.length && ' Explicit references stay attached separately.'}</small>}
    {!textOnly && !!original.style.trim() && (hasPictures || original.ratio) &&
      <Button variant="primary" onClick={() => change(chooseStyle(draft, original, 'text'))}>Use Book style text only</Button>}
    {!skipped && <Button onClick={() => change(chooseStyle(draft, original, 'skip'))}>Skip Book style this time</Button>}
    {chooseProvider && <Button onClick={chooseProvider}>Choose image-reference provider</Button>}
  </div>
}

export default function BookArtDirection(props: Props) {
  const [open, setOpen] = useState(false)
  const { draft, defaults } = props
  const { direction, skipped, textOnly } = requestStyle(draft, defaults)
  const summary = skipped && draft.recipe ? 'Book defaults off · Edit style in Prompt' : skipped ? 'Skipped this time' : textOnly ? 'Text only this time · ' + direction?.style : direction
    ? [draft.direction && 'Once', draft.explicitFraming ? 'Custom framing' : direction.ratio,
      direction.stills.length > 0 && direction.stills.length + (direction.stills.length === 1 ? ' still' : ' stills'), direction.style].filter(Boolean).join(' · ')
    : 'Set a Book style'
  return <>
    <Button className="media-context-row" leadingIcon={<Palette />} trailingIcon={<ChevronRight />} onClick={() => setOpen(true)}>
      <strong>Art direction</strong><small>{summary || 'Review style stills'}</small>
    </Button>
    {open && <DirectionSheet {...props} close={() => setOpen(false)} />}
  </>
}
