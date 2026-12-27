import { studioCharacter } from '../studio/character'
import CharacterStudio from '../studio/CharacterStudio'
import type { StandaloneDraft } from './media-composer'
import { useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import Button from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import IllustrationModal from './IllustrationModal'
import { entryArtwork, visibleEntries, type CodexStill } from './codex-media'
import { useImageQuery, useImageUrl } from './image-hooks'
import type { CodexEntryEntity } from '../../data/persistence'

type Props = {
  charactersOnly?: boolean
  studio?: { draft: StandaloneDraft; apply: (draft: StandaloneDraft) => void }
  initialEntry?: CodexEntryEntity
  bookId: string; capacity: number; attached: string[]; busy: boolean; error: string
  confirm: (items: CodexStill[]) => void; close: () => void
}

function Choice({ item, selected, disabled, pick }: {
  item: CodexStill; selected: number; disabled: boolean; pick: () => void
}) {
  const url = useImageUrl(item.thumbnail)
  return <Button className="codex-media-choice" aria-pressed={selected >= 0} disabled={disabled} onClick={pick}>
    {url && <img alt="" src={url} loading="lazy" />}
    <span>{item.name}{item.preferred && <small>Default</small>}</span>
    {selected >= 0 && <b>{selected + 1}</b>}
  </Button>
}

function Artwork({ bookId, entry, selected, attached, capacity, pick }: Pick<Props, 'bookId' | 'capacity' | 'attached'> & {
  entry: CodexEntryEntity; selected: CodexStill[]; pick: (item: CodexStill) => void
}) {
  const { data: items, error } = useImageQuery(() => entryArtwork(bookId, entry), [bookId, entry], undefined, true)
  if (error) return <p role="alert">{error}</p>
  if (!items) return <small>Loading artwork…</small>
  return <div className="codex-media-art">{items.map(item => {
    const index = selected.findIndex(row => row.id === item.id)
    return <Choice key={item.id} item={item} selected={index}
      disabled={attached.includes(item.id) || (capacity > 1 && selected.length >= capacity && index < 0)} pick={() => pick(item)} />
  })}</div>
}

export default function CodexPicker({ charactersOnly, studio, initialEntry, bookId, capacity, attached, confirm, busy, error, close }: Props) {
  const { data: entries, error: loadError } = useImageQuery(() => visibleEntries(bookId), [bookId], undefined, true)
  const [character, edit] = useState<string>()
  const [query, setQuery] = useState(initialEntry?.title ?? '')
  const [open, setOpen] = useState(initialEntry?.id ?? '')
  const [selected, setSelected] = useState<CodexStill[]>([])
  const [limit, setLimit] = useState(40)
  const matches = entries?.filter(row => (!charactersOnly || studioCharacter(row)) &&
    (row.title + ' ' + row.category).toLowerCase().includes(query.trim().toLowerCase()))
  function pick(item: CodexStill) {
    if (selected.some(row => row.id === item.id)) setSelected(selected.filter(row => row.id !== item.id))
    else setSelected(capacity === 1 ? [item] : [...selected, item])
  }
  if (character && studio) return <CharacterStudio attach bookId={bookId} initial={character} draft={studio.draft}
    close={() => edit(undefined)} apply={studio.apply} />
  return <IllustrationModal title="Codex artwork" onClose={close} footer={<>
    <span>{selected.length} of {capacity} selected</span>
    <Button variant="primary" loading={busy} disabled={!selected.length || selected.length > capacity || !!loadError}
      onClick={() => confirm(selected)}>Use selected</Button>
  </>}>
    <Input type="search" aria-label="Search Codex" placeholder="Search Codex" leadingIcon={<Search />} value={query} onChange={event => { setQuery(event.target.value); setLimit(40) }} />
    <p className="illustration-help">{charactersOnly ? 'Choose one character illustration or slot image.' : 'Choose individual stills in order.'} Only Generate sends images to the provider.</p>
    {(error || loadError) && <p role="alert">{error || loadError}</p>}
    {!matches?.length && entries && <p>{query ? 'No matching entries' : 'Add a cover or visual reference in Codex first.'}</p>}
    <fieldset className="codex-media-list" disabled={busy}>
      {matches?.slice(0, limit).map(entry => <div key={entry.id}>
        <Button aria-expanded={open === entry.id} trailingIcon={<ChevronDown />} onClick={() => setOpen(open === entry.id ? '' : entry.id)}>
          {entry.title}<small>{entry.category}{entry.worldId && ' · World'}</small>
        </Button>
        {entry.id === open && studio && studioCharacter(entry) && !selected.length && <Button onClick={() => edit(entry.id)}>Character Studio</Button>}
        {entry.id === open && <Artwork entry={entry} bookId={bookId} capacity={capacity} selected={selected} attached={attached} pick={pick} />}
      </div>)}
      {matches && matches.length > limit && <Button onClick={() => setLimit(limit + 40)}>Show more entries</Button>}
    </fieldset>
  </IllustrationModal>
}
