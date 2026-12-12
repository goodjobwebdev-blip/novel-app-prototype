import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, Copy, Pencil, Plus, Trash2, X } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import { countWords } from '../editor/writing-session'
import { DraftComparison } from './DraftComparison'
import type { DraftAction, SceneDraft } from './drafts'
import './drafts.css'

type Props = {
  sceneTitle: string
  drafts: readonly SceneDraft[]
  activeId: string
  busy: boolean
  onSelect: (id: string) => void
  onAction: (action: DraftAction) => void
  onClose: () => void
}
type Page =
  | { kind: 'list' | 'compare' | 'create' }
  | { kind: 'rename' | 'duplicate' | 'delete'; id: string }

const headings = {
  list: 'Drafts', compare: 'Compare drafts', create: 'New draft',
  rename: 'Rename draft', duplicate: 'Duplicate draft', delete: 'Delete draft?',
}

function DraftRow({ draft, active, busy, onSelect, onAction, navigate }: {
  draft: SceneDraft
  active: boolean
  navigate: (page: Page) => void
} & Pick<Props, 'busy' | 'onSelect' | 'onAction'>) {
  const details = useId()
  const { id, name, main } = draft
  const words = useMemo(() => countWords(draft.content), [draft.content])
  return <li className="scene-draft-row">
    <button className="scene-draft-open" type="button" aria-label={`Open draft ${name}`}
      aria-describedby={details} aria-current={active} disabled={busy} onClick={() => onSelect(id)}>
      <strong>{active && <Check aria-hidden="true" />}{name}</strong>
      <span id={details}>{main && <b>Main</b>} {words} {words === 1 ? 'word' : 'words'}</span>
    </button>
    <div className="scene-draft-actions">
      <IconButton aria-label={`Rename draft ${name}`} disabled={busy} onClick={() => navigate({ kind: 'rename', id })}><Pencil /></IconButton>
      <IconButton aria-label={`Duplicate draft ${name}`} disabled={busy} onClick={() => navigate({ kind: 'duplicate', id })}><Copy /></IconButton>
      {!main && <>
        <IconButton aria-label={`Delete draft ${name}`} disabled={busy} onClick={() => navigate({ kind: 'delete', id })}><Trash2 /></IconButton>
        <Button size="small" className="scene-draft-promote" aria-label={`Make main ${name}`}
          disabled={busy} onClick={() => onAction({ type: 'promote', id })}>Make main</Button>
      </>}
    </div>
  </li>
}

function NameForm({ kind, draft, busy, onAction, back }: {
  kind: 'create' | 'duplicate' | 'rename'
  draft: SceneDraft
  back: () => void
} & Pick<Props, 'busy' | 'onAction'>) {
  const rename = kind === 'rename'
  const [name, setName] = useState(rename ? draft.name : kind === 'duplicate' ? draft.name + ' copy' : '')
  const [copy, setCopy] = useState(true)
  const label = rename ? 'Save name' : 'Create draft'
  return <form onSubmit={event => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || busy) return
    if (rename) onAction({ type: 'rename', id: draft.id, name: trimmed })
    else onAction(copy ? { type: 'create', name: trimmed, fromId: draft.id } : { type: 'create', name: trimmed })
  }}>
    <Input label="Draft name" aria-label="Draft name" autoComplete="off" required disabled={busy}
      value={name} onChange={event => setName(event.target.value)} />
    {kind === 'create' && <Select label="Start from" aria-label="Start from" disabled={busy}
      value={copy ? 'copy' : 'blank'} onChange={event => setCopy(event.target.value === 'copy')}>
      <option value="copy">Copy of {draft.name}</option>
      <option value="blank">Blank draft</option>
    </Select>}
    {kind === 'duplicate' && <p>Copy of “{draft.name}”</p>}
    <footer>
      <Button disabled={busy} onClick={back}>Cancel</Button>
      <Button type="submit" variant="primary" aria-label={label} disabled={busy || !name.trim()}>{label}</Button>
    </footer>
  </form>
}

function CompareDrafts({ drafts, activeId, busy }: Pick<Props, 'drafts' | 'activeId' | 'busy'>) {
  const [first, setFirst] = useState(() => drafts.find(draft => draft.main)?.id)
  const [second, setSecond] = useState(() => activeId !== first ? activeId : drafts.find(draft => draft.id !== first)?.id)
  const left = drafts.find(draft => draft.id === first) ?? drafts[0]
  const right = drafts.find(draft => draft.id === second && draft !== left) ?? drafts.find(draft => draft !== left)
  if (!right) return <p>Choose two drafts to compare.</p>

  const options = drafts.map(draft => <option key={draft.id} value={draft.id}>{draft.name}</option>)
  return <>
    <div className="scene-draft-pair">
      <Select label="First draft" aria-label="First draft" disabled={busy} value={left.id} onChange={event => {
        if (event.target.value === right.id) setSecond(left.id)
        setFirst(event.target.value)
      }}>{options}</Select>
      <Select label="Second draft" aria-label="Second draft" disabled={busy} value={right.id} onChange={event => {
        if (event.target.value === left.id) setFirst(right.id)
        setSecond(event.target.value)
      }}>{options}</Select>
    </div>
    <DraftComparison left={left} right={right} />
  </>
}

export default function DraftSheet({ sceneTitle, drafts, activeId, busy, onSelect, onAction, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [page, setPage] = useState<Page>({ kind: 'list' })
  const id = 'id' in page ? page.id : activeId
  const target = drafts.find(draft => draft.id === id)

  useLayoutEffect(() => {
    const node = dialog.current!
    const viewport = window.visualViewport
    const resize = () => {
      node.style.height = (viewport?.height ?? window.innerHeight) + 'px'
      node.style.top = (viewport?.offsetTop ?? 0) + 'px'
    }
    resize()
    node.showModal()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      node.close()
    }
  }, [])

  useLayoutEffect(() => {
    const node = dialog.current!
    node.querySelector('section')!.scrollTop = 0
    const input = node.querySelector('input')
    if (input) {
      input.focus()
      input.select()
    } else node.querySelector('h2')?.focus({ preventScroll: true })
    node.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [page.kind])

  function back() {
    if (busy) return
    if (page.kind === 'list') onClose()
    else setPage({ kind: 'list' })
  }
  function submit(action: DraftAction) {
    if (busy) return
    onAction(action)
    setPage({ kind: 'list' })
  }

  function content() {
    if (page.kind === 'list') return <>
      <ul aria-label="Scene drafts">
        {drafts.map(draft => <DraftRow key={draft.id} draft={draft} active={draft.id === activeId}
          busy={busy} onSelect={onSelect} onAction={submit} navigate={setPage} />)}
      </ul>
      <footer>
        {drafts.length > 1 && <Button aria-label="Compare drafts" disabled={busy} onClick={() => setPage({ kind: 'compare' })}>Compare drafts</Button>}
        <Button aria-label="New draft" variant="primary" leadingIcon={<Plus />} disabled={busy || !target}
          onClick={() => setPage({ kind: 'create' })}>New draft</Button>
      </footer>
    </>
    if (page.kind === 'compare') return <CompareDrafts drafts={drafts} activeId={activeId} busy={busy} />
    if (!target || (page.kind === 'delete' && target.main)) {
      return <p role="alert">This draft is no longer available for that action.</p>
    }
    if (page.kind === 'delete') return <>
      <p>Delete “{target.name}”? This permanently removes its text. Other drafts will stay unchanged.</p>
      <footer>
        <Button disabled={busy} onClick={back}>Cancel</Button>
        <Button variant="danger" aria-label="Delete draft" disabled={busy}
          onClick={() => submit({ type: 'delete', id: target.id })}>Delete draft</Button>
      </footer>
    </>
    return <NameForm kind={page.kind} draft={target} busy={busy} onAction={submit} back={back} />
  }

  return createPortal(<dialog className="scene-drafts-dialog" ref={dialog} aria-labelledby={titleId}
    aria-busy={busy} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); back() }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) back() }}>
    <section className="scene-drafts-sheet" data-page={page.kind}>
      <header>
        {page.kind !== 'list' && <IconButton aria-label="Back to drafts" disabled={busy} onClick={back}><ChevronLeft /></IconButton>}
        <div><h2 id={titleId} tabIndex={-1}>{headings[page.kind]}</h2><p title={sceneTitle}>{sceneTitle}</p></div>
        <IconButton aria-label="Close drafts" disabled={busy} onClick={onClose}><X /></IconButton>
      </header>
      {content()}
    </section>
  </dialog>, document.body)
}
