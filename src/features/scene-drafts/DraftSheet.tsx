import { useId, useMemo, useState } from 'react'
import { Check, Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import Button, { IconButton } from '../../shared/ui/Button'
import Input from '../../shared/ui/Input'
import Select from '../../shared/ui/Select'
import { countWords } from '../editor/writing-session'
import { DraftComparison } from './DraftComparison'
import DraftDialog from './DraftDialog'
import { SceneFormat } from './SceneFormat'
import type { DraftAction, DraftFormat, SceneDraft } from './drafts'

type Props = {
  sceneTitle: string
  initialFormat?: DraftFormat
  drafts: readonly SceneDraft[]
  activeId: string
  busy: boolean
  onSelect: (id: string) => void
  onAction: (action: DraftAction) => void
  onClose: () => void
}
type Page =
  | { kind: 'list' | 'compare' }
  | { kind: 'create'; format?: DraftFormat }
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
  const playable = draft.format === 'visualNovel'
  const words = useMemo(() => playable ? null : countWords(draft.content), [playable, draft.content])
  return <li className="scene-draft-row">
    <button className="scene-draft-open" type="button" aria-label={`Open draft ${name}`}
      aria-describedby={details} aria-current={active} disabled={busy} onClick={() => onSelect(id)}>
      <strong>{active && <Check aria-hidden="true" />}{name}</strong>
      <span id={details}>{main && <b>Main</b>}{' '}
        {playable ? 'Visual Novel' : `Manuscript · ${words} ${words === 1 ? 'word' : 'words'}`}
      </span>
    </button>
    <div className="scene-draft-actions">
      <IconButton aria-label={`Rename draft ${name}`} disabled={busy} onClick={() => navigate({ kind: 'rename', id })}><Pencil /></IconButton>
      {!playable && <IconButton aria-label={`Duplicate draft ${name}`} disabled={busy} onClick={() => navigate({ kind: 'duplicate', id })}><Copy /></IconButton>}
      {!main && <>
        <IconButton aria-label={`Delete draft ${name}`} disabled={busy} onClick={() => navigate({ kind: 'delete', id })}><Trash2 /></IconButton>
        <Button size="small" className="scene-draft-promote" aria-label={`Make main ${name}`}
          disabled={busy} onClick={() => onAction({ type: 'promote', id })}>Make main</Button>
      </>}
    </div>
  </li>
}

function NameForm({ kind, draft, initialFormat, busy, onAction, back }: {
  kind: 'create' | 'duplicate' | 'rename'
  draft: SceneDraft
  initialFormat?: DraftFormat
  back: () => void
} & Pick<Props, 'busy' | 'onAction'>) {
  const rename = kind === 'rename'
  const [name, setName] = useState(rename ? draft.name : kind === 'duplicate' ? draft.name + ' copy' : '')
  const [format, setFormat] = useState<DraftFormat>(initialFormat ?? 'manuscript')
  const [copy, setCopy] = useState(draft.format !== 'visualNovel')
  const playable = kind === 'create' && format === 'visualNovel'
  const warningId = useId()
  const label = rename ? 'Save name' : 'Create draft'
  return <form onSubmit={event => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || busy) return
    if (rename) onAction({ type: 'rename', id: draft.id, name: trimmed })
    else if (playable) onAction({ type: 'create', format, name: trimmed })
    else onAction(copy ? { type: 'create', name: trimmed, fromId: draft.id } : { type: 'create', name: trimmed })
  }}>
    <Input label="Draft name" aria-label="Draft name" autoComplete="off" required disabled={busy}
      value={name} onChange={event => setName(event.target.value)} />
    {kind === 'create' && <SceneFormat value={format} onChange={setFormat} warningId={warningId} disabled={busy} />}
    {kind === 'create' && !playable && draft.format === 'visualNovel' && <p>Start with a blank manuscript.</p>}
    {kind === 'create' && !playable && draft.format !== 'visualNovel' && <Select label="Start from" aria-label="Start from" disabled={busy}
      value={copy ? 'copy' : 'blank'} onChange={event => setCopy(event.target.value === 'copy')}>
      <option value="copy">Copy of {draft.name}</option>
      <option value="blank">Blank draft</option>
    </Select>}
    {kind === 'duplicate' && <p>Copy of “{draft.name}”</p>}
    <footer>
      <Button disabled={busy} onClick={back}>Cancel</Button>
      <Button type="submit" variant="primary" aria-label={label}
        aria-describedby={playable ? warningId : undefined} disabled={busy || !name.trim()}>{label}</Button>
    </footer>
  </form>
}

function CompareDrafts({ drafts, activeId, busy }: Pick<Props, 'drafts' | 'activeId' | 'busy'>) {
  const [first, setFirst] = useState(() => drafts.find(draft => draft.main)?.id ?? drafts[0]?.id)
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

export default function DraftSheet({ sceneTitle, drafts, activeId, initialFormat, busy, onSelect, onAction, onClose }: Props) {
  const [page, setPage] = useState<Page>(initialFormat ? { kind: 'create', format: initialFormat } : { kind: 'list' })
  const id = 'id' in page ? page.id : activeId
  const target = drafts.find(draft => draft.id === id)
  const manuscripts = drafts.filter(draft => draft.format !== 'visualNovel')

  function back() {
    if (!busy) setPage({ kind: 'list' })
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
        {manuscripts.length > 1 && <Button aria-label="Compare drafts" disabled={busy} onClick={() => setPage({ kind: 'compare' })}>Compare drafts</Button>}
        <Button aria-label="New draft" variant="primary" leadingIcon={<Plus />} disabled={busy || !target}
          onClick={() => setPage({ kind: 'create', format: target?.format })}>New draft</Button>
      </footer>
    </>
    if (page.kind === 'compare') return <CompareDrafts drafts={manuscripts} activeId={activeId} busy={busy} />
    if (!target || (page.kind === 'delete' && target.main) || (page.kind === 'duplicate' && target.format === 'visualNovel')) {
      return <p role="alert">This draft is no longer available for that action.</p>
    }
    if (page.kind === 'delete') return <>
      <p>Delete “{target.name}”? This permanently removes {target.format === 'visualNovel' ? 'its character selection and entire play history' : 'its text'}. Other drafts will stay unchanged.</p>
      <footer>
        <Button disabled={busy} onClick={back}>Cancel</Button>
        <Button variant="danger" aria-label="Delete draft" disabled={busy}
          onClick={() => submit({ type: 'delete', id: target.id })}>Delete draft</Button>
      </footer>
    </>
    return <NameForm kind={page.kind} draft={target} busy={busy} onAction={submit} back={back}
      initialFormat={page.kind === 'create' ? page.format : undefined} />
  }

  return <DraftDialog page={page.kind} title={headings[page.kind]} sceneTitle={sceneTitle}
    busy={busy} onBack={page.kind === 'list' ? undefined : back} onClose={onClose}>
    {content()}
  </DraftDialog>
}
