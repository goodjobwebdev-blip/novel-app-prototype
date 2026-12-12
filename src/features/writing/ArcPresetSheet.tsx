import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, Copy, Ellipsis, Pencil, Plus, Search, Star, Trash2, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import { appendInstruction, visiblePresets, type ArcPreset, type ArcScope } from './arc-presets'
import { listArcPresets, updateArcPreset } from './arc-preset-store'
import { useArcPress } from './useArcPress'

type Props = {
  bookId: string
  value: string
  onInsert: (instruction: string) => void
  onClose: () => void
}
type Page =
  | { kind: 'list' }
  | { kind: 'choose' | 'manage' | 'delete'; item: ArcPreset }
  | { kind: 'edit'; original: ArcPreset | null; item: ArcPreset }

function PresetRow({ item, onChoose, onManage }: {
  item: ArcPreset; onChoose: () => void; onManage: () => void
}) {
  const press = useArcPress(onChoose, onManage)
  return <li>
    <button type="button" className="arc-preset-pick" {...press}>
      <strong>{item.favorite && <Star aria-label="Favorite" fill="currentColor" />}{item.title}</strong>
      <span>{item.instruction}</span>
    </button>
    <IconButton aria-label={`Actions for ${item.title}`} onClick={onManage}><Ellipsis /></IconButton>
  </li>
}

export default function ArcPresetSheet({ bookId, value, onInsert, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [scope, setScope] = useState<ArcScope>('book')
  const [items, setItems] = useState<ArcPreset[] | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<Page>({ kind: 'list' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = `${viewport?.height ?? window.innerHeight}px`
      node.style.top = `${viewport?.offsetTop ?? 0}px`
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      node.close()
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
    }
  }, [])

  useEffect(() => {
    let active = true
    listArcPresets(bookId, scope).then(result => {
      if (active) setItems(result)
    }).catch(() => {
      if (active) setError('Could not read presets. Close and reopen to retry.')
    })
    return () => { active = false }
  }, [bookId, scope])

  useLayoutEffect(() => {
    const node = dialog.current!
    node.querySelector<HTMLElement>(page.kind === 'edit' ? 'input' : 'h2')?.focus({ preventScroll: true })
    node.querySelector('section')!.scrollTop = 0
  }, [page.kind])

  function navigate(next: Page) {
    setError('')
    setPage(next)
  }
  function back() {
    if (saving) return
    if (page.kind === 'list') onClose()
    else if (page.kind === 'delete') navigate({ kind: 'manage', item: page.item })
    else navigate({ kind: 'list' })
  }
  function create(instruction: string, title = '') {
    navigate({ kind: 'edit', original: null, item: { id: crypto.randomUUID(), title, instruction, favorite: false } })
  }
  async function save(before: ArcPreset | null, after: ArcPreset | null) {
    setSaving(true)
    setError('')
    try {
      setItems(await updateArcPreset(bookId, scope, before, after))
      if (page.kind === 'edit') setQuery('')
      navigate({ kind: 'list' })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this preset.')
    } finally { setSaving(false) }
  }

  const matches = visiblePresets(items ?? [], query)
  const heading = page.kind === 'list' ? 'Arc presets'
    : page.kind === 'edit' ? (page.original ? 'Edit preset' : 'New preset')
    : page.kind === 'delete' ? 'Delete preset?' : page.item.title
  const scopeLabel = scope === 'book' ? 'This book' : 'Global'
  return createPortal(<dialog ref={dialog} className="arc-preset-backdrop" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); back() }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation()
      if (event.target === event.currentTarget && !saving && page.kind === 'list') onClose()
    }}>
    <section className="arc-preset-sheet">
      <header>
        {page.kind !== 'list' && <IconButton aria-label="Back to presets" disabled={saving} onClick={back}><ChevronLeft /></IconButton>}
        <h2 tabIndex={-1} id={titleId}>{heading}</h2>
        <IconButton aria-label="Close Arc presets" disabled={saving} onClick={onClose}><X /></IconButton>
      </header>
      {error && <p role="alert">{error}</p>}
      {page.kind === 'list' && <>
        <Input type="search" aria-label="Search presets" placeholder="Search presets" leadingIcon={<Search />}
          value={query} onChange={event => setQuery(event.target.value)} />
        <div role="group" aria-label="Preset scope">
          {(['book', 'global'] as const).map(key => <Button key={key} size="small" aria-pressed={scope === key}
            onClick={() => {
              if (scope === key) return
              setItems(null)
              setError('')
              setScope(key)
            }}>{key === 'book' ? 'This book' : 'Global'}</Button>)}
        </div>
        {!items && !error && <p role="status">Loading presets…</p>}
        {items && !matches.length && <p>{query.trim() ? 'No matching presets.' :
          value.trim() ? 'Save your current Arc to use it again.' : 'Write an instruction in Arc, then come back to save it.'}</p>}
        {!!matches.length && <ul>{matches.map(item => <PresetRow key={item.id} item={item}
          onChoose={() => value.trim() ? navigate({ kind: 'choose', item }) : onInsert(item.instruction)}
          onManage={() => navigate({ kind: 'manage', item })} />)}</ul>}
        {value.trim() && <footer><Button leadingIcon={<Plus />} disabled={!items} onClick={() => create(value)}>Save current Arc</Button></footer>}
      </>}
      {page.kind === 'choose' && <>
        <div><h3>Current Arc</h3><div className="arc-preset-preview">{value}</div></div>
        <div><h3>Selected preset</h3><div className="arc-preset-preview selected">{page.item.instruction}</div></div>
        <footer>
          <Button onClick={() => onInsert(page.item.instruction)}>Replace</Button>
          <Button variant="primary" onClick={() => onInsert(appendInstruction(value, page.item.instruction))}>Append</Button>
        </footer>
      </>}
      {page.kind === 'manage' && <div className="arc-preset-options">
        <Button leadingIcon={<Star />} disabled={saving} onClick={() => save(page.item, { ...page.item, favorite: !page.item.favorite })}>
          {page.item.favorite ? 'Remove from favorites' : 'Add to favorites'}
        </Button>
        <Button leadingIcon={<Pencil />} disabled={saving} onClick={() => navigate({ kind: 'edit', original: page.item, item: page.item })}>Edit or rename</Button>
        <Button leadingIcon={<Copy />} disabled={saving} onClick={() => create(page.item.instruction, page.item.title + ' copy')}>Duplicate</Button>
        <Button leadingIcon={<Trash2 />} disabled={saving} variant="danger" onClick={() => navigate({ kind: 'delete', item: page.item })}>Delete</Button>
      </div>}
      {page.kind === 'edit' && <form onSubmit={event => { event.preventDefault(); if (!saving) void save(page.original, page.item) }}>
        <Input label="Preset name" value={page.item.title} required disabled={saving}
          onChange={event => setPage({ ...page, item: { ...page.item, title: event.target.value } })} />
        <label className="arc-field"><span className="arc-field__label">Instructions</span>
          <textarea className="arc-input" rows={5} value={page.item.instruction} required disabled={saving}
            onChange={event => setPage({ ...page, item: { ...page.item, instruction: event.target.value } })} />
        </label>
        <footer><span>{scopeLabel}</span><Button disabled={saving} onClick={back}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!page.item.title.trim() || !page.item.instruction.trim()}>Save</Button>
        </footer>
      </form>}
      {page.kind === 'delete' && <>
        <p>Delete “{page.item.title}” from {scope === 'book' ? 'this book' : 'your global presets'}? Existing Arc text will stay unchanged.</p>
        <footer><Button onClick={back} disabled={saving}>Cancel</Button>
          <Button variant="danger" loading={saving} onClick={() => save(page.item, null)}>Delete preset</Button></footer>
      </>}
    </section>
  </dialog>, document.body)
}
