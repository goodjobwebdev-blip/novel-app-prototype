import { useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import type { StructuralEntity } from '../../data/persistence'
import { sceneDisplayTitle } from '../../data/outline-order'
import Checkbox from '../../shared/ui/Checkbox'
import Button from '../../shared/ui/Button'
import { ThreadDialog } from './ThreadSheet'
import { readThreadLinks, type PlotThread, type ThreadLink } from './threads'
import './plan-threads.css'

function Dot({ thread }: { thread: PlotThread }) {
  return <span className="plan-thread-dot" aria-hidden="true" title={thread.name} style={{ backgroundColor: thread.color }} />
}

export function ThreadIndicators({ links, threads }: { links: ThreadLink[]; threads: Map<string, PlotThread> }) {
  const linked = links.flatMap(link => threads.get(link.threadId) ?? [])
  if (!linked.length) return null
  return <span className="plan-thread-indicators" role="img"
    aria-label={'Threads · ' + linked.map(thread => thread.name).join(', ')}>
    {linked.map(thread => <Dot key={thread.id} thread={thread} />)}
  </span>
}

export function ThreadFilters({ threads, selected, disabled, onChange }: {
  threads: PlotThread[]
  selected: string[]
  disabled: boolean
  onChange: (ids: string[]) => void
}) {
  if (!threads.length) return null
  return <fieldset className="plan-thread-filters">
    <legend>Match any thread</legend>
    {threads.map(thread => <div key={thread.id} className="plan-thread-choice">
      <Dot thread={thread} />
      <Checkbox label={thread.name} aria-label={'Filter by thread ' + thread.name}
        checked={selected.includes(thread.id)} disabled={disabled}
        onChange={event => onChange(event.target.checked ? [...selected, thread.id] : selected.filter(id => id !== thread.id))} />
    </div>)}
  </fieldset>
}

export function SceneThreads({ scene, threads, disabled, onEdit }: {
  scene: StructuralEntity
  threads: Map<string, PlotThread>
  disabled: boolean
  onEdit: () => void
}) {
  if (!threads.size) return null
  return <section className="plan-detail-section">
    <div className="plan-scene-threads">
      <h3>Threads</h3>
      <Button size="small" variant="ghost" aria-label="Edit scene threads" leadingIcon={<Pencil />}
        disabled={disabled} onClick={onEdit}>Edit</Button>
    </div>
    {readThreadLinks(scene).map(({ threadId, note }) => {
      const thread = threads.get(threadId)
      return thread && <div key={threadId} className="plan-thread-summary">
        <Dot thread={thread} /><strong>{thread.name}</strong>{note && <span>{note}</span>}
      </div>
    })}
  </section>
}

export function SceneThreadEditor({ scene, threads, onSave, onClose }: {
  scene: StructuralEntity
  threads: PlotThread[]
  onSave: (scene: StructuralEntity, links: ThreadLink[]) => Promise<void>
  onClose: () => void
}) {
  const [selected, setSelected] = useState(() => new Set(readThreadLinks(scene).map(link => link.threadId)))
  const [notes, setNotes] = useState(() => new Map(readThreadLinks(scene).map(link => [link.threadId, link.note])))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  async function save() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await onSave(scene, Array.from(selected, threadId => ({ threadId, note: notes.get(threadId)?.trim() ?? '' })))
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save these links.')
    } finally { pending.current = false; setBusy(false) }
  }
  return <ThreadDialog title="Scene threads" closeLabel="Close scene threads" busy={busy} onClose={onClose}>
    <p>{sceneDisplayTitle(scene)}</p>
    <form className="plan-thread-links" onSubmit={event => { event.preventDefault(); void save() }}>
      {threads.map(thread => <div key={thread.id}>
        <div className="plan-thread-choice">
          <Dot thread={thread} />
          <Checkbox label={thread.name} aria-label={'Link ' + thread.name} checked={selected.has(thread.id)} disabled={busy}
            onChange={event => {
              const next = new Set(selected)
              if (event.target.checked) next.add(thread.id)
              else next.delete(thread.id)
              setSelected(next)
            }} />
        </div>
        {selected.has(thread.id) && <textarea aria-label={'Note for ' + thread.name} rows={2}
          placeholder="What happens in this scene?" disabled={busy} value={notes.get(thread.id) ?? ''}
          onChange={event => setNotes(new Map(notes).set(thread.id, event.target.value))} />}
      </div>)}
      {error && <p className="plan-error" role="alert">{error}</p>}
      <footer>
        <Button size="small" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" size="small" variant="primary" loading={busy}>Save links</Button>
      </footer>
    </form>
  </ThreadDialog>
}
