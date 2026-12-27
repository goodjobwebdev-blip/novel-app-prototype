import { useState } from 'react'
import { UserRound, Search, Plus } from 'lucide-react'
import { createCodexEntry, database } from '../../data/persistence'
import Button from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import { FullImage } from '../codex/CodexIllustration'
import { visibleEntries, type CodexStill } from '../images/codex-media'
import { useImageQuery, useImageUrl } from '../images/image-hooks'
import type { GalleryImage } from '../images/image-generation-types'
import { studioCharacter } from './character'

export function Portrait({ blob, title }: { blob?: Blob; title: string }) {
  const src = useImageUrl(blob)
  return src ? <img src={src} alt={title} decoding="async" loading="lazy" /> : <UserRound aria-hidden="true" />
}

export function Inspector({ item, close }: { item: CodexStill | GalleryImage; close: () => void }) {
  const name = 'owner' in item ? item.name : 'Saved artwork'
  return <FullImage title={name} onClose={close} image={{ image: item.image, width: item.width, height: item.height, alt: name, caption: '' }} />
}

export function CharacterPicker({ bookId, suggested, selected, pick, readOnly }: {
  bookId: string; suggested: string[]; selected: string[]; pick: (id: string) => void; readOnly?: boolean
}) {
  const [query, search] = useState('')
  const [limit, setLimit] = useState(24)
  const [adding, add] = useState(false)
  const [name, rename] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const { data: entries, error: loadError } = useImageQuery(async () =>
    (await visibleEntries(bookId, false)).filter(studioCharacter), [bookId], undefined, true)
  const results = entries?.filter(row => row.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => Number(suggested.includes(b.id)) - Number(suggested.includes(a.id)) || Number(selected.includes(b.id)) - Number(selected.includes(a.id)))
  const page = results?.slice(0, limit) ?? []
  const covers = page.flatMap(row => row.primaryImageId ?? [])
  const { data: pictures } = useImageQuery(async () => {
    const db = await database()
    const rows: import('../../data/persistence').Illustration[] = await db.table('illustrations').bulkGet(covers)
    return new Map<string, Blob>(rows.flatMap(row => row && page.some(entry => entry.id === row.entryId && entry.bookId === row.bookId && entry.primaryImageId === row.id)
      ? [[row.id, row.thumbnail]] : []))
  }, [bookId, JSON.stringify(covers)], new Map<string, Blob>(), true)
  async function create() {
    if (!name.trim() || busy) return
    setBusy(true)
    try { pick((await createCodexEntry(bookId, name.trim())).id) }
    catch (e) { fail(e instanceof Error ? e.message : 'Could not create character.') }
    finally { setBusy(false) }
  }
  return <div className="studio media-sheet-body">
    <Input type="search" aria-label="Search characters" leadingIcon={<Search />} placeholder="Search characters"
      value={query} onChange={e => { search(e.target.value); setLimit(24) }} />
    {(error || loadError) && <p role="alert">{error || loadError}</p>}
    {!entries && !loadError && <small>Loading characters…</small>}
    {results && !results.length && <p>{query ? 'No matching characters.' : 'Create your first Codex character to start a portrait or a Look.'}</p>}
    <div className="studio-grid">{page.map(row => <Button key={row.id} className="studio-tile" onClick={() => pick(row.id)}>
      <span className="studio-art"><Portrait blob={pictures.get(row.primaryImageId ?? '')} title="" /></span>
      <strong>{row.title}</strong>
      <small>{row.worldId ? 'World' : 'Book'}{selected.includes(row.id) ? ' · In draft' : suggested.includes(row.id) ? ' · In scene' : ''}</small>
    </Button>)}</div>
    {results && results.length > limit && <Button onClick={() => setLimit(limit + 24)}>Show more</Button>}
    {readOnly ? null : !adding ? <Button leadingIcon={<Plus />} onClick={() => add(true)}>New Codex character</Button> : <>
      <Input label="Character name" autoFocus maxLength={150} value={name} onChange={e => rename(e.target.value)} />
      <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void create()}>Create in this Book</Button>
    </>}
  </div>
}
